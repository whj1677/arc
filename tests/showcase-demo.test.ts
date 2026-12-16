import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { architectureDocumentToAnalysisResult, seedArchitectureFromExplanation } from '../src/architecture-workspace';
import { guideStepLinks } from '../src/feature-graph-guide';
import { getCodeIndex } from '../src/main/code-index';
import { ArcService } from '../src/main/service';
import { validateResult } from '../src/main/validation';
import { componentContext } from '../src/ui/architecture-context';
import { architectureColumns, architectureMap } from '../src/ui/architecture-map';
import { callStepKey } from '../src/ui/function-sequence-model';
import { readingCollaboration, readingFailureLinks } from '../src/ui/reading-diagram-model';

test('便携示例迁移时复用工程、恢复归档，原地升级时只重建一次快照与四份说明', async t => {
  const base = path.resolve('.test-data');
  await fs.mkdir(base, { recursive: true });
  const dir = await fs.mkdtemp(path.join(base, 'showcase-upgrade-'));
  const resources = path.join(dir, 'app');
  const storage = path.join(dir, 'data');
  let service = new ArcService(storage, resources);
  t.after(async () => {
    service.store.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  for (const name of ['showcase-demo', 'showcase']) {
    await fs.cp(path.resolve('examples', name), path.join(resources, 'examples', name), { recursive: true });
  }
  const original = await service.loadDemo();
  const overview = service.store.latestOverview(original)!;
  const query = service.openDiscoveredFeature(original.project_id, overview.result_id, 'feat-order-query');
  const { features, scenarios, explanations } = service.data();
  const feature = features.find(f => f.discovery?.node_id === 'feat-order-checkout')!;
  const scene = scenarios.find(s => s.feature_id === feature.feature_id)!;
  service.organize('feature', feature.feature_id, { archived: true });
  service.organize('scenario', scene.scenario_id, { archived: true });
  service.organize('scenario', query.scenario.scenario_id, { archived: true });
  service.store.close();

  const moved = path.join(dir, 'moved');
  await fs.rename(resources, moved);
  service = new ArcService(storage, moved);
  const reopened = await service.loadDemo();
  assert.equal(reopened.project_id, original.project_id);
  assert.equal(reopened.snapshot_id, original.snapshot_id);
  assert.equal(reopened.root_path, await fs.realpath(path.join(moved, 'examples', 'showcase-demo')));
  assert.deepEqual(service.data().projects, [reopened]);
  assert.deepEqual(service.data().features, features);
  assert.deepEqual(service.data().scenarios, scenarios);
  assert.equal(service.data().runs.length, 4);
  assert.ok(!(await service.checkFreshness(reopened.project_id)).workspace_missing);

  await fs.appendFile(path.join(reopened.root_path, 'README.md'), '\n升级说明\n');
  const upgraded = await service.loadDemo();
  assert.equal(upgraded.project_id, original.project_id);
  assert.notEqual(upgraded.snapshot_id, original.snapshot_id);
  assert.deepEqual(await service.loadDemo(), upgraded);
  const data = service.data();
  assert.deepEqual(data.projects, [upgraded]);
  assert.equal(data.snapshots.length, 2);
  assert.equal(data.runs.length, 8);
  const current = data.explanations.filter(e => e.result.binding.source_snapshot_id === upgraded.snapshot_id);
  assert.deepEqual(new Set(current.map(e => e.scenario_id)), new Set(explanations.map(e => e.scenario_id)));
  assert.ok(current.every(e => e.source_status === 'current'));
  assert.deepEqual(data.project_freshness?.[upgraded.project_id].changed_files, []);
});

describe('订单履约与支付回调示例', async () => {
  const base = path.resolve('.test-data');
  await fs.mkdir(base, { recursive: true });
  const dir = await fs.mkdtemp(path.join(base, 'showcase-'));
  const service = new ArcService(dir, process.cwd());
  after(async () => {
    service.store.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  const project = await service.loadDemo();
  const { snapshots, explanations, runs } = service.data();
  const snapshot = snapshots.find(s => s.source_snapshot_id === project.snapshot_id)!;
  const overview = explanations.find(e => e.scenario_id === project.overview_scenario_id)!;
  const features = explanations.filter(e => e !== overview).map(e => e.result);
  const doc = seedArchitectureFromExplanation({ projectId: project.project_id, branchKey: '', explanation: overview, snapshot });

  test('源码全部为 LF，Tree-sitter 能无歧义地跟踪跨目录调用', async () => {
    assert.equal(snapshot.files.length, 15);
    for (const file of snapshot.files) {
      const bytes = await fs.readFile(path.join(project.root_path, file.path));
      assert.ok(!bytes.includes(13), file.path);
    }
    const index = await getCodeIndex(dir, snapshot);
    assert.deepEqual(index.parse_errors, []);
    assert.equal(index.files.length, 14);
    assert.ok(index.files.every(file => file.endsWith('.ts')));
    assert.ok(index.calls.every(call => call.target_ids.length <= 1));
    const modules = new Map(doc.modules.map(m => [m.id, path.posix.dirname(m.evidence[0].path)]));
    const confirmed = doc.relations.filter(r => r.status === 'confirmed');
    assert.deepEqual(new Set(index.module_edges.map(e => [e.from, e.to])),
      new Set(confirmed.map(r => [modules.get(r.from), modules.get(r.to)])));
    for (const result of features) {
      for (const node of result.nodes.filter(n => n.kind === 'function')) {
        const info = node.function_details!;
        const def = result.evidence.find(e => e.evidence_id === info.definition_evidence_id)!;
        assert.equal(def.role, 'definition');
        assert.ok(index.symbols.some(s => s.file === def.path && s.name === info.symbol && s.has_body
          && def.line_start <= s.start_line && s.start_line <= def.line_end), info.symbol);
      }
    }
  });

  test('全貌和三份功能走读通过完整结构、引用及冻结源码锚点校验', async () => {
    assert.equal(features.length, 3);
    assert.equal(overview.result.gaps.length, 3);
    assert.equal(overview.result.coverage.unresolved_scope.length, 3);
    for (const { result } of explanations) {
      const run = runs.find(r => r.binding.run_id === result.binding.run_id)!;
      const validation = await validateResult(result, run, snapshot, dir);
      assert.deepEqual(validation.errors, []);
      assert.equal(validation.structure, 'passed');
      assert.equal(validation.anchors, 'passed');
      assert.ok(result.nodes[0].evidence_ids.length);
    }
  });

  test('17 条关系中仅超时接管为推断，1160px 下三层各占一行', () => {
    assert.deepEqual(['entry', 'core', 'foundation'].map(layer => doc.modules.filter(m => m.layer === layer).length), [3, 4, 4]);
    assert.equal(doc.relations.length, 17);
    const confirmed = doc.relations.filter(r => r.status === 'confirmed');
    assert.equal(confirmed.length, 16);
    assert.ok(confirmed.every(r => r.evidence.length && r.transfers?.length));
    assert.deepEqual(doc.relations.filter(r => r.status === 'inferred').map(r => [r.from, r.to, r.kind]),
      [['comp-checkout-orchestrator', 'comp-reconcile-worker', 'control_flow']]);
    const map = architectureMap(doc, '', architectureColumns(1160));
    assert.deepEqual(map.layers.map(layer => layer.roots.length), [3, 4, 4]);
    for (const layer of map.layers) assert.equal(new Set(layer.roots.map(id => map.boxes.get(id)!.y)).size, 1);
    assert.ok(map.height < 700);
  });

  test('11 个组件精确关联功能，支付网关不包含只读查询', () => {
    const checkout = 'feat-order-checkout', query = 'feat-order-query';
    const webhook = 'feat-payment-webhook', reconcile = 'feat-timeout-reconcile';
    const view = architectureDocumentToAnalysisResult(doc, overview.result);
    view.snapshot_paths = snapshot.files.map(f => f.path);
    const expected = {
      'comp-http-api': [checkout, query],
      'comp-webhook-ingress': [webhook],
      'comp-reconcile-scheduler': [reconcile],
      'comp-checkout-orchestrator': [checkout],
      'comp-inventory-service': [checkout, webhook, reconcile],
      'comp-callback-processor': [webhook],
      'comp-reconcile-worker': [reconcile],
      'comp-order-store': [checkout, query, webhook, reconcile],
      'comp-idempotency-ledger': [checkout, webhook],
      'comp-event-outbox': [webhook, reconcile],
      'comp-payment-gateway': [checkout, reconcile],
    };
    for (const [id, ids] of Object.entries(expected)) {
      const node = view.nodes.find(n => n.node_id === id)!;
      const related = componentContext(node, view).features.map(n => n.node_id);
      assert.deepEqual(new Set(related), new Set(ids), id);
    }
  });

  test('每个情景的业务步骤精确链接调用步骤，停止分支有来源，角色交接完整', () => {
    for (const result of features) {
      const guide = result.reading_guide!, walks = result.function_walkthroughs!;
      const functions = result.nodes.filter(n => n.kind === 'function');
      assert.ok(functions.length >= 5 && functions.length <= 7);
      assert.ok(functions.every(n => n.function_details?.parameter_io_ids?.length && n.function_details.return_io_ids?.length));
      assert.ok(result.edges.some(e => e.flow_role === 'main'));
      assert.ok(walks.length >= 2 && walks.length <= 3);
      assert.deepEqual(guide.paths.map(p => p.id), walks.map(w => w.id));
      const handoffKeys = guide.handoffs.map(({ from, to, label, send, receive }) =>
        JSON.stringify([from, to, label, send, receive]));
      assert.equal(new Set(handoffKeys).size, handoffKeys.length, '相同交接应在多个情景中复用');
      const links = guideStepLinks(result, guide);
      assert.ok(guide.paths.some(p => p.failure_ids.length));
      for (const [i, path] of guide.paths.entries()) {
        const walk = walks[i];
        assert.deepEqual(path.lanes, []);
        assert.deepEqual(path.step_ids, walk.steps.map(step => step.id));
        for (const step of walk.steps) assert.equal(links.get(step.id)?.step_key, callStepKey(walk.id, step.id));
        const failures = readingFailureLinks(result, guide, path);
        assert.deepEqual(new Set(failures.map(f => f.to)), new Set(path.failure_ids), path.id);
        const { roles, handoffs } = readingCollaboration(guide, path);
        assert.ok(roles.length >= 2 && handoffs.length > 0);
        assert.equal(handoffs.length, path.handoff_ids.length);
      }
    }
  });
});
