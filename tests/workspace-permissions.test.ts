import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { architectureDocId, type ArchitectureDocument } from '../src/architecture-workspace';
import { collectInScopeFileHashes, detectArchitectureChanges } from '../src/main/architecture-change-detector';
import { worktreeDirectories } from '../src/main/live-radar-git';
import { snapshotChanges } from '../src/main/live-radar-snapshot';
import { capture, freshness, workspaceFiles, workspacePaths } from '../src/main/snapshot';

const windows = process.platform === 'win32';
const permissionTest = { skip: !windows && process.getuid?.() === 0 && 'root bypasses POSIX file permissions' };
const permissionError = { code: /^(?:EPERM|EACCES)$/ };

async function withDeniedRead(target: string, probe: () => Promise<unknown>, run: () => Promise<void>) {
  // The numeric Everyone SID works on localized Windows. RD denies listing or reading data while preserving ACL access.
  const sid = '*S-1-1-0';
  const icacls = (...args: string[]) => execFileSync('icacls.exe', [target, ...args], { windowsHide: true });
  const mode = windows ? 0 : (await fs.stat(target)).mode & 0o777;
  try {
    if (windows) icacls('/deny', `${sid}:(RD)`);
    else await fs.chmod(target, 0o000);
    await assert.rejects(probe, permissionError);
    await run();
  } finally {
    if (windows) icacls('/remove:d', sid);
    else await fs.chmod(target, mode);
  }
}

async function workspace(t: TestContext) {
  const base = await fs.realpath(os.tmpdir());
  const directory = await fs.mkdtemp(path.join(base, 'arc-workspace-permissions-'));
  t.after(async () => {
    assert.equal(path.dirname(directory), base);
    await fs.rm(directory, { recursive: true });
  });
  const root = path.join(directory, 'repo');
  const storage = path.join(directory, 'storage');
  await fs.mkdir(root);
  await fs.writeFile(path.join(root, 'main.ts'), 'export const main = true;\n');
  return { root, captureSnapshot: () => capture(root, 'project', storage, '') };
}

async function listPaths(root: string) {
  const files: string[] = [];
  for await (const file of workspacePaths(root)) files.push(file);
  return files;
}

test('workspace scanners skip an unreadable subdirectory and report its previously captured files', permissionTest, async t => {
  const { root, captureSnapshot } = await workspace(t);
  const subdirectory = '.pytest-workflow-codex';
  const restricted = path.join(root, subdirectory);
  const lockedFile = `${subdirectory}/locked.ts`;
  await fs.mkdir(restricted);
  await fs.writeFile(path.join(root, lockedFile), 'export const locked = true;\n');
  const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=ARC',
    '-c', 'user.email=arc@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { windowsHide: true });
  git('init', '-b', 'main');
  git('add', 'main.ts');
  git('commit', '-m', 'Initial source');
  const before = await captureSnapshot();
  assert.ok(before.commit);
  assert.ok(before.files.some(file => file.path === lockedFile));
  const doc: ArchitectureDocument = {
    id: architectureDocId('project', 'main'), project_id: 'project', branch_key: 'main', version: 1,
    title: 'Test architecture', summary: '', modules: [], relations: [], exclusions: [], review_items: [],
    layout: { positions: {}, manual_positions: [] }, update_status: 'up_to_date',
    created_at: before.captured_at, updated_at: before.captured_at,
    baseline: {
      ...await collectInScopeFileHashes(root, before), snapshot_id: before.source_snapshot_id, fingerprint: before.fingerprint,
      branch: 'main', commit: before.commit, dirty: Boolean(before.dirty), captured_at: before.captured_at,
    },
  };

  await withDeniedRead(restricted, () => fs.readdir(restricted), async () => {
    const after = await captureSnapshot();
    assert.deepEqual(after.files.map(file => file.path), ['main.ts']);
    assert.ok(after.excluded.some(item => item.path === subdirectory && item.reason === '无权限读取目录，已跳过'));
    assert.deepEqual(await freshness(after), []);
    assert.deepEqual(await freshness(before), [lockedFile]);
    assert.deepEqual(await listPaths(root), ['main.ts']);
    const detection = await detectArchitectureChanges(root, doc);
    assert.equal(detection.detection_summary.detection_reliable, true, detection.detection_summary.detection_error);
    assert.deepEqual(Object.keys(detection.live_hashes), ['main.ts']);
    assert.deepEqual(detection.detection_summary.changed_files.map(({ path, status }) => ({ path, status })),
      [{ path: lockedFile, status: 'deleted' }]);
    const { changes } = await snapshotChanges(root, before);
    assert.deepEqual(changes.map(({ path, status }) => ({ path, status })), [{ path: lockedFile, status: 'removed' }]);
    const eligible = worktreeDirectories(root);
    assert.equal(await eligible('.'), true);
    assert.equal(await eligible(subdirectory), false);
  });
});

test('workspace scans skip an unreadable file and preserve the integrity of a captured text manifest', permissionTest, async t => {
  const { root, captureSnapshot } = await workspace(t);
  const before = await captureSnapshot();
  const workspaceBefore = await workspaceFiles(root, before);
  const lockedFile = 'locked.ts';
  const restricted = path.join(root, lockedFile);
  await fs.writeFile(restricted, 'export const locked = true;\n');
  const withFile = await captureSnapshot();

  await withDeniedRead(restricted, () => fs.readFile(restricted), async () => {
    const after = await captureSnapshot();
    assert.deepEqual(after.files.map(file => file.path), ['main.ts']);
    assert.deepEqual(after.excluded, [{ path: lockedFile, reason: '无权限读取文件，已跳过' }]);
    assert.deepEqual(await freshness(before), []);
    assert.deepEqual(await freshness(withFile), [lockedFile]);
    assert.deepEqual(await workspaceFiles(root, before), workspaceBefore);
    await assert.rejects(() => workspaceFiles(root, withFile), permissionError);
    assert.deepEqual(await collectInScopeFileHashes(root), await collectInScopeFileHashes(root, before));
    assert.deepEqual((await snapshotChanges(root, after)).changes, []);
    await assert.rejects(() => snapshotChanges(root, withFile), permissionError);
  });
});

test('workspace scanners still reject an unreadable project root', permissionTest, async t => {
  const { root, captureSnapshot } = await workspace(t);
  const before = await captureSnapshot();
  await withDeniedRead(root, () => fs.readdir(root), async () => {
    await assert.rejects(captureSnapshot, permissionError);
    await assert.rejects(() => freshness(before), permissionError);
    await assert.rejects(() => listPaths(root), permissionError);
    await assert.rejects(() => collectInScopeFileHashes(root), permissionError);
    await assert.rejects(() => snapshotChanges(root, before), permissionError);
    await assert.rejects(() => worktreeDirectories(root)('.'), permissionError);
  });
});
