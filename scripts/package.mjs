import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { _electron as electron } from 'playwright';

if (process.platform !== 'win32') throw new Error('Package Arc on a Windows host.');

const root = await fs.realpath(new URL('..', import.meta.url));

async function generatedDirectory(name) {
  const directory = path.join(root, name);
  await fs.mkdir(directory, { recursive: true });
  assert.equal(await fs.realpath(directory), directory, `Unexpected generated directory: ${directory}`);
  return directory;
}

async function removeGenerated(directory, name) {
  const target = path.resolve(directory, name);
  assert.equal(path.dirname(target), directory, `Unexpected generated path: ${target}`);
  const stat = await fs.lstat(target).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!stat) return;
  if (stat.isSymbolicLink()) {
    await fs.unlink(target);
    return;
  }
  assert.equal(await fs.realpath(target), target, `Unexpected generated path: ${target}`);
  await fs.rm(target, { recursive: true, force: true, maxRetries: 5 });
}

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function smokePortable(zip, info) {
  console.log('Checking the extracted portable app…');
  const testData = await generatedDirectory('.test-data');
  const name = 'package-entry-check';
  const scratch = path.join(testData, name);
  const extracted = path.join(scratch, '外部安装目录', 'Arc');
  const data = path.join(scratch, 'data');
  await removeGenerated(testData, name);
  try {
    await fs.mkdir(extracted, { recursive: true });
    await fs.mkdir(data);
    execFileSync('tar.exe', ['-xf', zip, '-C', extracted], { cwd: root, stdio: 'inherit', windowsHide: true });
    assert.ok(!existsSync(path.join(extracted, 'resources', 'app', 'node_modules')), 'Packaged app contains node_modules');
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(extracted, 'BUILD-INFO.json'), 'utf8')), info);
    await fs.access(path.join(extracted, '运行说明.txt'));

    const env = { ...process.env, ARC_DATA_DIR: data };
    delete env.ELECTRON_RUN_AS_NODE;
    const app = await electron.launch({ executablePath: path.join(extracted, 'Arc.exe'), cwd: extracted, env, timeout: 30000 });
    try {
      const errors = [];
      app.context().on('weberror', error => errors.push(error.error().message));
      app.context().on('console', message => {
        if (message.type() === 'error') errors.push(message.text());
      });
      const page = await app.firstWindow();
      page.setDefaultTimeout(15000);
      await page.getByRole('button', { name: '打开本地工程', exact: true }).waitFor();
      const demo = page.getByRole('button', { name: '体验示例', exact: true });
      await demo.waitFor();
      const settings = await page.evaluate(() => window.arc.invoke('settings'));
      assert.equal(settings.version, info.version, 'Packaged entry version mismatch');

      await demo.click();
      const diagram = page.getByRole('group', { name: '系统架构图', exact: true });
      const components = diagram.locator('.architecture-node');
      await components.nth(10).waitFor();
      assert.equal(await components.count(), 11, 'Unexpected demo architecture component count');
      assert.equal(await diagram.locator('.architecture-layer').count(), 3, 'Unexpected demo layer count');

      const navigation = page.getByRole('navigation', { name: '主要导航' });
      await navigation.getByRole('button', { name: '功能走读', exact: true }).click();
      const functions = page.getByRole('region', { name: '函数走读', exact: true }).locator('.function-map-node');
      for (const [id, symbol] of [
        ['feat-order-checkout', 'handleCreateOrderRequest'],
        ['feat-payment-webhook', 'handlePaymentWebhookRequest'],
        ['feat-timeout-reconcile', 'runReconcileScheduleTick'],
      ]) {
        await page.locator(`.capability-card[data-capability-id="${id}"][data-kind="ready"]`).click();
        await functions.filter({ hasText: symbol }).waitFor();
        assert.deepEqual(await page.locator('.error-banner').allTextContents(), [], `Demo reported an error in ${id}`);
        await page.getByRole('button', { name: '← 返回功能总览', exact: true }).click();
      }
      assert.deepEqual(errors, [], 'Packaged app reported a page or console error');
    } finally {
      await app.close();
    }
  } finally {
    await removeGenerated(testData, name);
  }
}

const release = await generatedDirectory('release');
for (const name of await fs.readdir(release)) await removeGenerated(release, name);

const { version } = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const runtime = JSON.parse(await fs.readFile(path.join(root, 'node_modules/electron/package.json'), 'utf8'));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const info = {
  product: 'Arc',
  version,
  platform: 'win32',
  arch: 'x64',
  electron: runtime.version,
  signed: Boolean(process.env.CSC_LINK || process.env.WIN_CSC_LINK),
  git_head: git('rev-parse', 'HEAD'),
  working_tree_modified: Boolean(git('status', '--porcelain')),
  main_sha256: await sha256(path.join(root, 'dist/main.cjs')),
  built_at: new Date().toISOString(),
};

const installer = `Arc-Setup-${version}.exe`;
const portable = `Arc-${version}-win-x64.zip`;
const deliverables = new Set([installer, portable, 'BUILD-INFO.json', 'SHA256SUMS.txt']);
const stagingInfo = path.join(release, '.staging-build-info.json');
let complete = false;
try {
  await fs.writeFile(stagingInfo, JSON.stringify(info, null, 2) + '\n');
  execFileSync(process.execPath, [
    path.join(root, 'node_modules/electron-builder/cli.js'),
    '--win', '--x64', '--config', 'electron-builder.json', '--publish', 'never',
  ], { cwd: root, stdio: 'inherit', windowsHide: true });

  await smokePortable(path.join(release, portable), info);

  const checksums = [];
  for (const name of [installer, portable]) checksums.push(`${await sha256(path.join(release, name))}  ${name}\n`);
  await fs.rename(stagingInfo, path.join(release, 'BUILD-INFO.json'));
  await fs.writeFile(path.join(release, 'SHA256SUMS.txt'), checksums.join(''));
  complete = true;
} finally {
  for (const name of await fs.readdir(release)) {
    if (!complete || !deliverables.has(name)) await removeGenerated(release, name);
  }
}

console.log(`Release ready in ${release}`);
