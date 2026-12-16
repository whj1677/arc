import fs from 'node:fs/promises';
import path from 'node:path';
import type { AnalysisResult, Feature, Project, ProjectFreshness, Revision, Run, Scenario, Snapshot, WorkspaceData } from '../shared';
import { Store, id, now } from './store';
import { capture, readSource } from './snapshot';
import { validateResult } from './validation';

export interface ProjectIoHost {
  readonly store: Store;
  readonly directory: string;
  readonly resources: string;
  data(): WorkspaceData;
  openProject(rootPath: string, fictional?: boolean, buildConfig?: string): Promise<Project>;
  checkFreshness(projectId: string): Promise<ProjectFreshness>;
  overview(projectId: string): Scenario;
  openDiscoveredFeature(projectId: string, resultId: string, nodeId: string): { scenario: Scenario; result_id?: string };
  acceptResult(runId: string, value: unknown, semanticReview?: string, allowFollowups?: boolean): Promise<Run>;
}

export async function loadDemoProject(host: ProjectIoHost): Promise<Project> {
  const root = await fs.realpath(path.join(host.resources, 'examples', 'showcase-demo'));
  const name = '演示 · 订单履约与支付回调';
  const existing = host.store.all<Project>('project').find(p => p.fictional && (p.root_path.toLowerCase() === root.toLowerCase() || p.name === name));
  const project = existing ?? await host.openProject(root, true);
  if (project.root_path !== root) {
    // Freshness checks follow the active snapshot's path, including after a portable move.
    const snapshot = host.store.get<Snapshot>('snapshot', project.snapshot_id);
    project.root_path = root;
    host.store.transaction(() => {
      host.store.put('project', project.project_id, project);
      host.store.put('snapshot', project.snapshot_id, { ...snapshot, root_path: root });
    });
  }
  if (existing && (await host.checkFreshness(project.project_id)).changed_files.length) {
    const snapshot = await capture(root, project.project_id, host.directory, project.build_config);
    project.snapshot_id = snapshot.source_snapshot_id;
    host.store.transaction(() => {
      host.store.put('snapshot', project.snapshot_id, snapshot);
      host.store.put('project', project.project_id, project);
    });
  }
  if (project.name !== name) {
    project.name = name;
    host.store.put('project', project.project_id, project);
  }
  const overview = host.overview(project.project_id);
  project.overview_scenario_id = overview.scenario_id;
  const cached = host.store.latestOverview(project);
  const overviewResultId = cached?.result.binding.source_snapshot_id === project.snapshot_id
    ? cached.result_id
    : await acceptDemoResult(host, project, overview, 'overview.json');
  const scenes = host.store.all<Scenario>('scenario').filter(s => s.project_id === project.project_id && s.archived);
  for (const feature of host.store.all<Feature>('feature')) {
    if (feature.project_id !== project.project_id || (!feature.discovery && feature.feature_id !== overview.feature_id)) continue;
    if (feature.archived) host.store.put('feature', feature.feature_id, { ...feature, archived: false });
    const scene = scenes.find(s => s.feature_id === feature.feature_id && (s.scenario_id === overview.scenario_id || s.kind === 'feature_overview'));
    if (scene) host.store.put('scenario', scene.scenario_id, { ...scene, archived: false });
  }
  for (const key of ['order-checkout', 'payment-webhook', 'timeout-reconcile']) {
    const feature = host.openDiscoveredFeature(project.project_id, overviewResultId, `feat-${key}`);
    if (!feature.result_id) await acceptDemoResult(host, project, feature.scenario, `feature-${key}.json`);
  }
  return project;
}

async function acceptDemoResult(host: ProjectIoHost, project: Project, scenario: Scenario, file: string): Promise<string> {
  let result: AnalysisResult;
  try {
    result = JSON.parse(await fs.readFile(path.join(host.resources, 'examples', 'showcase', file), 'utf8'));
  } catch (error) {
    throw new Error(`内置演示结果校验失败：结果校验失败，无法读取 ${file}：${(error as Error).message}`);
  }
  const runId = id('demo-run');
  const run: Run = {
    binding: {
      project_id: project.project_id,
      feature_id: scenario.feature_id,
      scenario_id: scenario.scenario_id,
      question_revision_id: scenario.question_revision_id,
      source_snapshot_id: project.snapshot_id,
      run_id: runId,
    },
    provider_id: 'demo',
    status: 'running',
    question: scenario.question,
    title: scenario.title,
    created_at: now(),
    submission_key: runId,
    output_path: '',
  };
  const rebound: AnalysisResult = {
    ...result,
    result_id: id('demo-result'),
    binding: run.binding,
    provider: { provider_id: 'demo', connection_id: 'local-demo', adapter_version: '0.1.0' },
    evidence: result.evidence.map(e => ({ ...e, source_snapshot_id: project.snapshot_id })),
  };
  host.store.put('run', runId, run);
  const accepted = await host.acceptResult(runId, rebound);
  if (accepted.status !== 'completed') {
    throw new Error(`内置演示结果校验失败：${accepted.error || accepted.status}`);
  }
  return rebound.result_id;
}

export async function exportProjectBundle(host: ProjectIoHost, projectId: string, file: string): Promise<string> {
  const data = host.data();
  const project = host.store.get<Project>('project', projectId);
  const snapshots = data.snapshots.filter(s => s.project_id === projectId);
  const contents: Record<string, Record<string, string>> = {};
  for (const snapshot of snapshots) {
    contents[snapshot.source_snapshot_id] = {};
    for (const f of snapshot.files) {
      const source = await readSource(host.directory, snapshot, f.path);
      contents[snapshot.source_snapshot_id][f.path] = source.text;
    }
  }
  const runs = data.runs
    .filter(r => r.binding.project_id === projectId)
    .map(r => ({ ...r, output_path: '', pid: undefined }));
  const bundle = {
    format: 'arc-export-v1',
    exported_at: now(),
    project,
    features: data.features.filter(x => x.project_id === projectId),
    scenarios: data.scenarios.filter(x => x.project_id === projectId),
    revisions: data.revisions.filter(x => data.scenarios.some(s => s.project_id === projectId && s.scenario_id === x.scenario_id)),
    annotations: data.annotations.filter(x => x.project_id === projectId),
    explanations: data.explanations.filter(x => x.result.binding.project_id === projectId),
    questions: (data.questions || []).filter(x => x.project_id === projectId),
    runs,
    snapshots,
    contents,
  };
  const target = path.resolve(file);
  const temp = `${target}.${id('pending')}`;
  try {
    await fs.writeFile(temp, JSON.stringify(bundle, null, 2), { flag: 'wx' });
    await fs.rename(temp, target);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
  return file;
}

export async function importAnalysisResult(host: ProjectIoHost, scenarioId: string, file: string): Promise<Run> {
  const stat = await fs.stat(file);
  if (stat.size > 2 * 1024 * 1024) throw new Error('导入结果超过 2 MiB');
  const raw = await fs.readFile(file, 'utf8');
  const value = JSON.parse(raw) as AnalysisResult;
  const scene = host.store.get<Scenario>('scenario', scenarioId);
  const project = host.store.get<Project>('project', scene.project_id);
  const binding = value.binding;
  if (!binding || binding.project_id !== project.project_id || binding.feature_id !== scene.feature_id || binding.scenario_id !== scene.scenario_id) {
    throw new Error('导入结果不属于所选工程与场景，未按名称猜测或重绑');
  }
  const revision = host.store.get<Revision>('revision', binding.question_revision_id);
  const snapshot = host.store.get<Snapshot>('snapshot', binding.source_snapshot_id);
  if (revision.scenario_id !== scenarioId || snapshot.project_id !== project.project_id) {
    throw new Error('导入问题/来源归属不一致');
  }

  const original: Run = {
    binding,
    provider_id: value.provider?.provider_id,
    status: 'running',
    question: revision.question,
    title: scene.title,
    created_at: now(),
    submission_key: id('import'),
    output_path: '',
    origin: 'manual_import',
  };
  const report = await validateResult(value, original, snapshot, host.directory);
  if (report.errors.length) {
    throw new Error(`导入校验失败：${report.errors.slice(0, 5).join('；')}`);
  }

  const runId = id('import-run');
  const run: Run = {
    ...original,
    binding: { ...binding, run_id: runId },
    imported_binding: binding,
    output_path: path.join(host.directory, 'runs', runId, 'imported-original.json'),
  };
  await fs.mkdir(path.dirname(run.output_path), { recursive: true });
  await fs.writeFile(run.output_path, raw, { flag: 'wx' });
  const rebound: AnalysisResult = { ...value, result_id: id('import-result'), binding: run.binding };
  host.store.put('run', runId, run);
  await host.acceptResult(runId, rebound);
  return host.store.get<Run>('run', runId);
}
