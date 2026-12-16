import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { architectureDocId, type ArchitectureDocument, type ArchitectureModule } from '../src/architecture-workspace';
import { exportEngineeringProject, restoreEngineeringProject } from '../src/main/engineering-transfer';
import { exportProjectBundle, loadDemoProject } from '../src/main/project-io';
import { ArcService } from '../src/main/service';
import { Store } from '../src/main/store';

const at = '2026-01-01T00:00:00.000Z';
const sourceText = 'export const count = 42;\n';

function initSourceRepo(root: string) {
  execFileSync('git', ['init', '--quiet', root], { windowsHide: true });
}

async function fixture(t: TestContext) {
  const parent = path.resolve('.test-data');
  await fs.mkdir(parent, { recursive: true });
  const directory = await fs.mkdtemp(path.join(parent, 'batch2-transfer-'));
  const service = new ArcService(path.join(directory, 'data'), directory);
  const root = path.join(directory, 'source');
  t.after(async () => {
    try { await service.shutdown(); }
    finally {
      service.store.close();
      await fs.rm(directory, { recursive: true, force: true });
    }
  });
  await fs.mkdir(root);
  await fs.writeFile(path.join(root, 'count.js'), sourceText);
  return { directory, root, service, store: service.store };
}

function backupValue(file: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  try { return db.prepare("SELECT json FROM objects WHERE kind='reading' AND id='bookmark'").get()?.json; }
  finally { db.close(); }
}

test('SQLite backup creates and overwrites a readable copy while protecting the live database', async t => {
  const { directory, store } = await fixture(t);
  const target = path.join(directory, 'backup.sqlite');
  store.put('reading', 'bookmark', { page: 1 });
  store.backup(target);
  assert.equal(backupValue(target), '{"page":1}');

  store.put('reading', 'bookmark', { page: 2 });
  store.backup(target);
  assert.equal(backupValue(target), '{"page":2}');

  assert.throws(() => store.backup(path.relative(process.cwd(), path.join(store.directory, 'arc.sqlite'))), /正在使用的 ARC 数据库/);
  if (process.platform === 'win32') {
    assert.throws(() => store.backup(path.join(store.directory, 'ARC.SQLITE')), /正在使用的 ARC 数据库/);
  }
  assert.deepEqual(store.get('reading', 'bookmark'), { page: 2 });
});

test('project bundle export creates a file and replaces it with the latest project data', async t => {
  const { directory, root, service, store } = await fixture(t);
  initSourceRepo(root);
  const project = await service.openProject(root, true);
  const target = path.join(directory, 'project.json');
  assert.equal(await exportProjectBundle(service, project.project_id, target), target);
  const first = JSON.parse(await fs.readFile(target, 'utf8'));
  assert.equal(first.project.name, project.name);
  assert.equal(first.contents[project.snapshot_id]['count.js'], sourceText);

  const updated = { ...project, name: 'Updated project' };
  store.put('project', project.project_id, updated);
  assert.equal(await exportProjectBundle(service, project.project_id, target), target);
  const second = JSON.parse(await fs.readFile(target, 'utf8'));
  assert.deepEqual(second.project, updated);
  assert.deepEqual(second.contents, first.contents);
});

test('loading the built-in demo reports a failed result validation', async t => {
  const { directory, service } = await fixture(t);
  const examples = path.join(directory, 'examples');
  await fs.mkdir(path.join(examples, 'showcase'), { recursive: true });
  const root = path.join(examples, 'showcase-demo');
  await fs.cp(path.resolve('examples', 'showcase-demo'), root, { recursive: true });
  initSourceRepo(root);
  const result = JSON.parse(await fs.readFile(path.resolve('examples', 'showcase', 'overview.json'), 'utf8'));
  delete result.summary;
  await fs.writeFile(path.join(examples, 'showcase', 'overview.json'), JSON.stringify(result));

  await assert.rejects(loadDemoProject(service), /内置演示结果校验失败：结果校验失败：.*summary/);
});

function architectureDocument(projectId: string, snapshotId: string): ArchitectureDocument {
  const branch = 'feature/config';
  const baseline = {
    snapshot_id: snapshotId, fingerprint: 'code', branch, dirty: false,
    workspace_fingerprint: 'workspace', file_hashes: {}, captured_at: at,
  };
  const module = (id: string, name: string): ArchitectureModule => ({
    id, name, kind: 'stage', layer: 'core', summary: '', origin: 'manual',
    implementation_status: 'planned', code_links: [], evidence: [], updated_at: at,
  });
  return {
    id: architectureDocId(projectId, branch), project_id: projectId, branch_key: branch, version: 0,
    title: 'Manual architecture', summary: '', created_at: at, updated_at: at,
    baseline, update_status: 'up_to_date',
    modules: [module('input', 'Input'), module('storage', 'Storage')],
    relations: [{ id: 'writes', from: 'input', to: 'storage', kind: 'dependency', label: 'Writes',
      evidence: [], origin: 'manual', status: 'manual', updated_at: at }],
    layout: { positions: {}, manual_positions: [] }, exclusions: [], review_items: [],
    last_update: {
      id: 'update-1', started_at: at, base_doc_version: 0, read_baseline: baseline, post_check_consistent: true,
      detection_summary: { changed_files: [], detection_reliable: true },
      impact_summary: { mode: 'none', reason: '', affected_module_ids: [], affected_feature_ids: [],
        reused_module_ids: [], unmapped_files: [] },
      model_calls: 0, auto_updates: [], review_item_ids: [], module_outcomes: {}, overall_status: 'up_to_date',
    },
  };
}

test('engineering transfer round-trips branch architecture, history and project reading entries', async t => {
  const { directory, root, service, store } = await fixture(t);
  initSourceRepo(root);
  const project = await service.openProject(root);
  const projectId = project.project_id;
  await service.engineering.connect(projectId);
  const context = await service.engineering.context({ project_id: projectId });
  const bookmark = { projectId, label: 'Read from here' };
  const material = { entry_id: context.entries[0].entry_id };
  store.put('reading', `home-bookmark/${projectId}`, bookmark);
  store.put('reading', `engineering-material/${projectId}`, material);
  store.put('reading', 'home-bookmark/other-project', { projectId: 'other-project' });

  const first = store.saveArchitectureDoc(architectureDocument(projectId, project.snapshot_id));
  const second = store.saveArchitectureDoc({ ...first, title: 'Revised architecture' }, first.version);
  const plan = store.saveArchitectureDoc({ ...first, id: architectureDocId(projectId, 'plan'), branch_key: 'plan',
    baseline: undefined, last_update: undefined });
  const foreign = store.saveArchitectureDoc(architectureDocument('other-project', 'other-snapshot'));
  assert.equal(first.id, `architecture:${projectId}:feature%2Fconfig`);

  const output = path.join(directory, 'engineering.json');
  await exportEngineeringProject(store, projectId, output);
  const restored = new Store(path.join(directory, 'restored'));
  try {
    const raw = await fs.readFile(output, 'utf8');
    const alteredPath = path.join(directory, 'tampered.json');
    const rejectAlteredDoc = async (section: 'objects' | 'versions', change: (row: { id: string; value: ArchitectureDocument }) => void, error: RegExp) => {
      const altered = JSON.parse(raw);
      const row = altered[section].find((row: { kind: string; id: string }) => row.kind === 'architecture_doc' && row.id === first.id);
      change(row);
      await fs.writeFile(alteredPath, JSON.stringify(altered));
      await assert.rejects(restoreEngineeringProject(restored, alteredPath), error);
      assert.deepEqual(restored.all('project'), []);
    };

    await rejectAlteredDoc('objects', row => { row.id = row.value.id = `${first.id}:tampered`; }, /架构文档标识/);
    await rejectAlteredDoc('versions', row => { row.value.id = 'wrong-id'; }, /记录标识与内容不一致/);
    for (const section of ['objects', 'versions'] as const) {
      await rejectAlteredDoc(section, row => { row.value.baseline!.snapshot_id = 'missing'; }, /架构文档基线快照缺失/);
      await rejectAlteredDoc(section, row => { row.value.last_update!.read_baseline.snapshot_id = 'missing'; }, /架构文档基线快照缺失/);
    }

    await restoreEngineeringProject(restored, output);
    assert.deepEqual(restored.getArchitectureDocById(first.id), second);
    assert.deepEqual(restored.versions('architecture_doc', first.id), [first, second]);
    assert.deepEqual(restored.getArchitectureDocById(plan.id), plan);
    assert.equal(restored.getArchitectureDocById(foreign.id), undefined);
    assert.deepEqual(restored.get('reading', `home-bookmark/${projectId}`), bookmark);
    assert.deepEqual(restored.get('reading', `engineering-material/${projectId}`), material);
    assert.equal(restored.maybe('reading', 'home-bookmark/other-project'), null);
  } finally {
    restored.close();
  }
});
