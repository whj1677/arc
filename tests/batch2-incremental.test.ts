import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import type { Snapshot } from '../src/shared';
import { frozenManifest } from '../src/main/architecture-change-detector';
import { architectureIpc } from '../src/main/architecture-ipc';
import { createIncrementalSemanticAnalyzer, type IncrementalSemanticAnalyzer } from '../src/main/architecture-semantic';
import type { runDshWeb } from '../src/main/dsh-web';
import type { ActiveProcess } from '../src/main/providers';
import { ArcService } from '../src/main/service';
import { now } from '../src/main/store';

async function fixture(t: TestContext, analyzer?: IncrementalSemanticAnalyzer, dsh?: typeof runDshWeb) {
  const base = path.resolve('.test-data');
  await fs.mkdir(base, {recursive: true});
  const dir = await fs.mkdtemp(path.join(base, 'batch2-architecture-'));
  const root = path.join(dir, 'workspace');
  const ceiling = process.env.GIT_CEILING_DIRECTORIES;
  process.env.GIT_CEILING_DIRECTORIES = dir;
  let codexCalls = 0;
  const service = new ArcService(path.join(dir, 'data'), process.cwd(), undefined, async () => {
    codexCalls++;
    throw Error('unexpected Codex dispatch');
  }, dsh, analyzer);
  const store = service.store;
  t.after(async () => {
    await service.shutdown();
    store.close();
    if (ceiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
    else process.env.GIT_CEILING_DIRECTORIES = ceiling;
    await fs.rm(dir, {recursive: true, force: true});
  });
  await fs.mkdir(root);
  await fs.writeFile(path.join(root,'other.c'), 'int other(void) { return 0; }\n');
  const project = await service.openProject(root);
  const id = project.project_id;
  const draft = await service.getArchitectureDocument(id);
  const snapshot = store.get<Snapshot>('snapshot', project.snapshot_id);
  async function seed() {
    const doc = service.saveArchitectureDocument(id, {...draft, baseline: {
      ...frozenManifest(snapshot), snapshot_id: project.snapshot_id, fingerprint: snapshot.fingerprint,
      captured_at: snapshot.captured_at, dirty: false,
    }});
    await fs.writeFile(path.join(root, 'new.c'), 'int added(void) { return 42; }\n');
    return doc;
  }
  return {id, service, store, draft, project, seed, codexCalls: () => codexCalls};
}

test('incremental updates require real projects and a baseline even after manual v1', async t => {
  const {id, service, store, draft, project} = await fixture(t);
  await assert.rejects(service.updateAffectedArchitecture(id), /尚无分析基线/);
  assert.equal(service.saveArchitectureDocument(id, draft).version, 1);
  await assert.rejects(service.updateAffectedArchitecture(id), /尚无分析基线/);
  store.put('project', id, {...project, fictional: true});
  await assert.rejects(service.updateAffectedArchitecture(id), /演示工程不支持/);
});

test('cancellation aborts the current unit without recording a failed outcome and protects active jobs from removal', async t => {
  let started!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const {id, service, seed, store} = await fixture(t, {analyze: async ({signal}) => {
    assert.ok(signal);
    started();
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error('child exited')), {once:true}));
  }});
  const doc = await seed();
  const pending = service.updateAffectedArchitecture(id);
  await Promise.race([ready, pending]);
  await assert.rejects(service.removeProject(id), /运行中/);
  assert.equal(service.cancelArchitectureUpdate(id, 'other-branch'), false);
  const cancelled = await architectureIpc(service, 'architecture_update_cancel', {project_id:id, branch_key:doc.branch_key});
  assert.deepEqual(cancelled, {cancelled:true});
  await assert.rejects(pending, /已取消/);
  assert.deepEqual(store.getArchitectureDocById(doc.id), doc);
  assert.equal(service.cancelArchitectureUpdate(id), false);
});

test('DSH incremental analysis scopes sources, parses fenced results and never falls back to Codex', async t => {
  let calls = 0;
  const {id, store, service, seed, codexCalls} = await fixture(t, undefined, async options => {
    assert.ok(!options.toolFree);
    assert.deepEqual(options.sourcePaths, ['new.c']);
    calls++;
    options.started({} as ActiveProcess);
    return {code:0, raw:'```json\n{"proposals":[]}\n```', stderr:''};
  });
  const profile = {provider_id:'dsh', status:'available', transport:'dsh web', checked_at:now()};
  store.put('settings','default_engine','dsh');
  store.put('provider','dsh',{...profile, status:'auth_required', reason:'请登录 DSH'});
  await seed();
  const failed = await service.updateAffectedArchitecture(id);
  assert.equal(failed.update_run.model_calls, 0);
  assert.match(JSON.stringify(failed.update_run.unit_outcomes), /请登录 DSH/);
  store.put('provider','dsh',profile);
  const result = await service.updateAffectedArchitecture(id);
  assert.equal(result.update_run.model_calls, 1);
  assert.match(JSON.stringify(result.update_run.unit_outcomes), /succeeded/);
  assert.equal(calls, 1);
  assert.equal(codexCalls(), 0);
});

test('aborting semantic analysis stops the active DSH process and discards late output', async t => {
  const {store, project, draft} = await fixture(t);
  store.put('settings','default_engine','dsh');
  store.put('provider','dsh',{provider_id:'dsh', status:'available', transport:'dsh web', checked_at:now()});
  const controller = new AbortController();
  let stopped = 0;
  const analyzer = createIncrementalSemanticAnalyzer(store, process.cwd(), async () => assert.fail(), async options => {
    options.started({cancel:async () => { stopped++; }} as ActiveProcess);
    controller.abort();
    return {code:0, raw:'{"proposals":[]}', stderr:''};
  });
  const snapshot = store.get<Snapshot>('snapshot', project.snapshot_id);
  await assert.rejects(analyzer.analyze({signal:controller.signal, doc:draft, snapshot,
    unit:{kind:'unmapped',id:'other.c',paths:['other.c']}}), {name:'AbortError'});
  assert.equal(stopped, 1);
});
