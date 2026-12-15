import {test, type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {ArcService} from '../src/main/service';
import {ArcMcpBridge} from '../src/main/mcp-bridge';
import {detectWorkspaceGitState} from '../src/main/architecture-change-detector';
import {setDefaultExecutableOverrides} from '../src/main/executables';
import {sha, workspacePaths} from '../src/main/snapshot';
import type {Snapshot} from '../src/shared';

async function fixture(t: TestContext, runner?: ConstructorParameters<typeof ArcService>[3]) {
  await fs.mkdir('.test-data', {recursive:true});
  const dir = await fs.mkdtemp(path.resolve('.test-data','batch2-life-'));
  const root = path.join(dir, 'src');
  await fs.mkdir(root);
  await fs.writeFile(path.join(root, 'main.c'), 'int target(void) {return 42;}\nint caller(void) {return target();}\n');
  const service = new ArcService(path.join(dir, 'data'), process.cwd(), undefined, runner);
  t.after(async () => {
    await service.shutdown();
    service.store.close();
    await fs.rm(dir, {recursive:true, force:true});
  });
  env(t, 'GIT_CEILING_DIRECTORIES', dir);
  return {service, store:service.store, dir, root};
}

function env(t: TestContext, name: string, value: string) {
  const before = process.env[name];
  process.env[name] = value;
  t.after(() => {
    if (before === undefined) delete process.env[name];
    else process.env[name] = before;
  });
}

test('Git-less open, verification, engineering, freshness and radar honor ordered root and nested rules', async t => {
  const {service, store, dir, root} = await fixture(t);
  for (const name of ['PATH','ProgramFiles','ProgramFiles(x86)','LOCALAPPDATA','USERPROFILE']) env(t, name, dir);
  setDefaultExecutableOverrides({git:path.join(dir, 'missing')});
  setDefaultExecutableOverrides({});
  if (process.platform !== 'win32') t.mock.method(fs, 'access', async () => {throw Object.assign(Error('missing'), {code:'ENOENT'});});
  for (const folder of ['.git','private','nested/deep']) await fs.mkdir(path.join(root,folder), {recursive:true});
  await fs.writeFile(path.join(root,'.gitignore'), '# excluded\n\nprivate/\n/top.c\n**/token?.c\n*.secret.c\n!public.secret.c\n');
  await fs.writeFile(path.join(root,'nested/.gitignore'), '!local.secret.c\ndeep/hidden*.c\n');
  const hidden = ['private/x.c','top.c','token1.c','nested/deep/token2.c','nested/deep/hidden.c','nested/key.secret.c'];
  const visible = ['nested/top.c','nested/local.secret.c','public.secret.c'];
  for (const file of [...hidden, ...visible]) await fs.writeFile(path.join(root,file), 'int x;');
  const project = await service.openProject(root);
  assert.deepEqual(store.all('engineering_workspace'), []);
  const snapshot = store.get<Snapshot>('snapshot',project.snapshot_id);
  assert.equal(snapshot.git_ignore_fallback,true);
  const files = snapshot.files.map(f => f.path);
  for (const file of hidden) assert.ok(!files.includes(file), file);
  for (const file of visible) assert.ok(files.includes(file), file);
  const paths = [];
  for await (const file of workspacePaths(root)) paths.push(file);
  assert.deepEqual(paths.sort(),files.sort());
  assert.equal((await detectWorkspaceGitState(root)).isGit,false);
  assert.equal((await service.engineering.connect(project.project_id)).git_common_dir,null);
  await fs.writeFile(path.join(root,'private/y.c'),'int y;');
  assert.deepEqual((await service.checkFreshness(project.project_id)).changed_files,[]);
  assert.deepEqual((await service.liveRadar(project.project_id, {})).changed_files,[]);
});

test('read-only and restored unbound projects rebind explicitly, with frozen architecture available offline', async t => {
  const {service, store, root, dir} = await fixture(t);
  const {project_id:id, snapshot_id:snapshot} = await service.openProject(root);
  await assert.rejects(service.engineering.resolve({workspace_path:root}), /尚未绑定/);
  store.put('explanation','saved',{result_id:'saved',source_status:'current',
    result:{binding:{project_id:id,source_snapshot_id:snapshot},summary:{text:'saved analysis'}}});
  const next = path.join(dir,'moved');
  await fs.rename(root,next);
  const missing = await service.checkFreshness(id);
  assert.equal(missing.workspace_missing,true);
  assert.deepEqual(missing.changed_files,[]);
  assert.ok(missing.reason && !missing.reason.includes('ENOENT'));
  assert.equal(store.get('explanation','saved').source_status,'needs_review');
  const binding = await service.engineering.rebindWorkspace(id,next);
  assert.equal(store.get('project',id).root_path,await fs.realpath(next));
  const doc = service.saveArchitectureDocument(id, await service.getArchitectureDocument(id,{branchKey:'saved'}));
  store.put('engineering_workspace',binding.workspace_id,{...binding,status:'unbound'});
  await service.engineering.ensureConnectedForProject(id);
  assert.equal(store.get('engineering_workspace',binding.workspace_id).status,'unbound');
  assert.equal(await service.getActiveArchitectureBranch(id),'saved');
  assert.deepEqual(await service.getArchitectureDocument(id),doc);
  assert.equal((await service.checkFreshness(id)).workspace_missing,true);
  await assert.rejects(service.refresh(id), /重新绑定/);
  await assert.rejects(service.checkArchitectureUpdates(id), /重新绑定/);
  await assert.rejects(service.updateAffectedArchitecture(id), /重新绑定/);
  const rebound = await service.engineering.rebindWorkspace(id,next);
  assert.equal(rebound.workspace_id,binding.workspace_id);
  assert.equal(rebound.status,'bound');
  assert.equal((await service.checkFreshness(id)).workspace_missing,undefined);
});

test('static index IPC queries preserve parse diagnostics, symbol locations and call targets', async t => {
  const {service, root} = await fixture(t);
  await fs.writeFile(path.join(root,'broken.c'),'int broken( {');
  const {snapshot_id:id} = await service.openProject(root);
  const summary = await service.codeIndexSummary(id);
  assert.equal(summary.parse_error_count,1);
  assert.equal(summary.parse_errors?.[0].file,'broken.c');
  assert.equal(summary.shared_state_count,0);
  const page = await service.codeIndexSymbols(id,{path:'main.c',limit:0});
  assert.equal(page.symbols.length,1);
  assert.equal(page.next_offset,1);
  const [symbol] = (await service.codeIndexSymbols(id,{query:'caller'})).symbols;
  assert.equal(symbol.start_line,2);
  const graph = await service.codeIndexCallGraph(id,{symbol:symbol.id,direction:'outgoing',limit:500});
  assert.equal(graph.edges[0].caller.id,symbol.id);
  assert.equal(graph.edges[0].targets[0].qualified_name,'target');
});

test('project removal is atomic, respects activity and deletes only the selected project and internal caches', async t => {
  const {service, store, root, dir} = await fixture(t);
  const {project_id:id,snapshot_id:snapshot} = await service.openProject(root);
  const otherRoot = path.join(dir,'other');
  await fs.cp(root,otherRoot,{recursive:true});
  const other = await service.openProject(otherRoot);
  const {scenario_id:scene} = service.overview(id);
  await service.engineering.connect(id);
  const bridge = new ArcMcpBridge(service,process.cwd());
  await bridge.enable(other.project_id);
  await bridge.enable(id);
  store.put('setting','mcp-requested-analysis',{project_id:id});
  const remove = () => service.removeProject(id, () => bridge.revokeProject(id));
  service.indexing.set(id,new AbortController());
  await assert.rejects(remove(),/运行中/);
  service.indexing.delete(id);
  const run = {binding:{project_id:id,run_id:'run-1'}};
  store.put('run','run-1',{...run,status:'queued'});
  await assert.rejects(remove(),/运行中/);
  store.put('run','run-1',{...run,status:'completed'});
  const task = {task_id:'task-1',project_id:id};
  store.putVersion('engineering_task','task-1',1,{...task,status:'running'});
  await assert.rejects(remove(),/运行中/);
  store.putVersion('engineering_task','task-1',2,{...task,status:'completed'});
  store.put('development_attempt','attempt-1',{...task,attempt_id:'attempt-1'});
  store.put('development_submission','submission',{task_id:'task-1'});
  for (const key of ['run-1','attempt-1']) store.event(key,'event',1,{});
  for (const key of [scene,id+'/x','project-session/'+id,'home-bookmark/'+id,'engineering-material/'+id,'engineering-section-drafts/'+id+'/task-1']) {
    store.put('reading',key,{});
  }
  store.put('reading','last-session',{project_id:id});
  store.put('reading','home-bookmark/'+other.project_id,{keep:true});
  const caches = ['runs/run-1','logs/task-1','development/task-1','rollback-assets/'+sha(id)];
  for (const name of caches) await fs.mkdir(path.join(service.directory,name),{recursive:true});
  const index = service.codeIndexSummary(snapshot);
  await assert.rejects(remove(),/运行中/);
  await index;
  await assert.rejects(service.removeProject(id,() => {bridge.revokeProject(id); throw Error('rollback');}),/rollback/);
  assert.equal((await bridge.status()).project_id,id);
  await remove();
  assert.deepEqual((await bridge.status()).development_projects,[other.project_id]);
  assert.equal(store.maybe('setting','mcp-requested-analysis'),null);
  assert.deepEqual(store.all('reading'),[{keep:true}]);
  assert.deepEqual(store.all('project'),[other]);
  assert.deepEqual(store.all('engineering_state'),[]);
  for (const kind of ['run','revision','feature','scenario','engineering_task','development_submission','engineering_context','development_attempt']) {
    assert.deepEqual(store.all(kind),[],kind);
  }
  assert.deepEqual(store.db.prepare('SELECT * FROM engineering_versions').all(),[]);
  assert.deepEqual(store.db.prepare('SELECT * FROM events').all(),[]);
  assert.equal(store.maybe('snapshot',snapshot),null);
  for (const name of [...caches,'snapshots/'+snapshot,'indexes/'+snapshot+'.json']) {
    await assert.rejects(fs.stat(path.join(service.directory,name)), {code:'ENOENT'});
  }
  assert.ok((await fs.stat(path.join(service.directory,'snapshots',other.snapshot_id))).isDirectory());
  assert.equal(await fs.readFile(path.join(root,'main.c'),'utf8'),await fs.readFile(path.join(otherRoot,'main.c'),'utf8'));
  await bridge.close();
});

test('removing a project never follows a linked cache directory into source', async t => {
  const {service, store, root} = await fixture(t);
  const {project_id:id} = await service.openProject(root);
  await fs.symlink(root,path.join(service.directory,'runs'),'junction');
  await fs.mkdir(path.join(root,'run-user'));
  await fs.writeFile(path.join(root,'run-user','keep.txt'),'user data');
  store.put('run','run-user',{binding:{project_id:id, run_id:'run-user'},status:'completed'});
  await service.removeProject(id);
  assert.equal(await fs.readFile(path.join(root,'run-user','keep.txt'),'utf8'),'user data');
});

test('feature breakdown prevents removal until cancellation finishes', async t => {
  let start!: () => void;
  const started = new Promise<void>(resolve => { start = resolve; });
  const {service,store,root} = await fixture(t,async options => {
    await new Promise<void>(resolve => {
      options.started({cancel:async () => resolve()} as import('../src/main/providers').ActiveProcess);
      start();
    });
    return {code:1,raw:'',stderr:''};
  });
  const project = await service.openProject(root);
  const {feature} = service.addFeature(project.project_id,'caller');
  store.put('provider','codex',{status:'available',checked_at:new Date().toISOString()});
  const job = service.breakdownFeature(feature.feature_id);
  await Promise.race([started,job]);
  await assert.rejects(service.removeProject(project.project_id),/运行中/);
  assert.ok(service.cancelBreakdown(feature.feature_id));
  await assert.rejects(job,{name:'AbortError'});
  assert.equal(service.cancelBreakdown(feature.feature_id),false);
});
