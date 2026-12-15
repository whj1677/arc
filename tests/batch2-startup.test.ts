import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ArcService } from '../src/main/service';
import { ArcMcpBridge } from '../src/main/mcp-bridge';

async function fixture(t: TestContext, emit?: (event: any) => void) {
  await fs.mkdir('.test-data', {recursive: true});
  const directory = await fs.mkdtemp(path.resolve('.test-data', 'batch2-startup-'));
  const service = new ArcService(directory, process.cwd(), emit);
  const bridge = new ArcMcpBridge(service, process.cwd());
  t.after(async () => {
    await bridge.close();
    await service.shutdown();
    service.store.close();
    await fs.rm(directory, {recursive: true});
  });
  return {service, bridge};
}

test('MCP bind errors are redacted, block dispatch and allow clean shutdown', async t => {
  const {service, bridge} = await fixture(t);
  t.mock.method(http.Server.prototype, 'listen', () => { throw Error('bind denied Bearer secret'); });
  service.store.put('setting', 'mcp-access', {enabled: true, project_id: 'p'});
  void bridge.start();
  const [status] = await Promise.all([
    bridge.status(),
    assert.rejects(bridge.enable('p'), /bind denied/),
    assert.rejects(bridge.queueDevelopment({project_id: 'p'}), /bind denied/),
  ]);
  assert.equal(status.enabled, false);
  assert.match(status.error!, /bind denied \[REDACTED\]/);
  assert.equal(service.store.all('external_dispatch').length, 0);
});

test('revoking one project preserves unrelated MCP permissions and requests', async t => {
  const {service, bridge} = await fixture(t);
  const store = service.store;
  store.put('setting', 'mcp-access', {enabled: true, registered: true, project_id: 'second'});
  store.put('setting', 'mcp-requested-analysis', {project_id: 'second'});
  store.put('setting', 'mcp-development-access', ['first', 'second']);
  store.transaction(() => bridge.revokeProject('first'));
  assert.deepEqual((await bridge.status()).development_projects, ['second']);
  assert.equal((await bridge.status()).enabled, true);
  assert.equal(store.get('setting', 'mcp-requested-analysis').project_id, 'second');
  store.transaction(() => bridge.revokeProject('second'));
  const status = await bridge.status();
  assert.equal(status.enabled, false);
  assert.equal(status.project_id, undefined);
  assert.equal(status.registered, true);
  assert.deepEqual(status.development_projects, []);
  assert.equal(store.get('setting', 'mcp-requested-analysis'), null);
});

test('Codex login shares one CLI, streams URLs and probes only on success', async t => {
  const urls: string[] = [];
  const {service} = await fixture(t, event => {
    if (event.type === 'codex_login_url') {
      urls.push(event.url);
      if (event.url.endsWith('/cancel')) service.cancelCodexLogin();
    }
  });
  const probe = t.mock.method(service, 'probe', async () => []);
  const previous = process.env.NODE_OPTIONS;
  t.after(() => {
    if (previous === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = previous;
  });
  // Run Node as a short-lived standalone login CLI without contacting a provider.
  const file = path.join(service.directory, 'login.mjs');
  process.env.NODE_OPTIONS = `--import=${pathToFileURL(file)}`;
  await fs.writeFile(file, `
    import path from 'node:path';
    if (path.basename(process.argv[1]) !== 'login') process.exit(2);
    console.error('Starting on http://localhost:1455.');
    console.log('https://example.test/login?state=test');
    process.exit(0);
  `);
  const login = service.launchCodexLogin(process.execPath);
  assert.equal(service.launchCodexLogin(process.execPath), login);
  assert.deepEqual(await login, {url: 'https://example.test/login?state=test'});
  assert.deepEqual(urls, ['https://example.test/login?state=test']);
  assert.equal(probe.mock.callCount(), 1);
  assert.equal(probe.mock.calls[0].arguments[1], 'codex');
  await fs.writeFile(file, `
    console.error('https://example.test/cancel');
    await new Promise(resolve => setTimeout(resolve, 5000));
    process.exit(1);
  `);
  await assert.rejects(service.launchCodexLogin(process.execPath), /取消/);
  assert.equal(probe.mock.callCount(), 1);
  assert.equal(service.cancelCodexLogin(), false);
});
