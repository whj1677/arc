import type { AnalysisResult } from '../shared';
import type { ArchitectureModule, ArchitectureView } from '../architecture-workspace';

type Component = AnalysisResult['nodes'][number];

export function objectEvidence(object: Pick<Component, 'evidence_ids'>, result: AnalysisResult) {
  const ids = new Set(object.evidence_ids);
  return result.evidence.filter(e => ids.has(e.evidence_id) && e.source_snapshot_id === result.binding.source_snapshot_id);
}

function directory(file: string) {
  const slash = file.lastIndexOf('/');
  return slash < 0 ? '' : file.slice(0, slash);
}

const broadDirectories = new Set(['', '.', 'src', 'src/main', 'src/ui', 'lib', 'app']);
const leafCache = new WeakMap<ArchitectureView, Set<string>>();

// Index the snapshot once for all cards. Frozen results without a manifest only know evidence paths.
function smallLeaves(result: ArchitectureView) {
  const cached = leafCache.get(result);
  if (cached) return cached;
  const paths = new Set(result.snapshot_paths);
  for (const e of result.evidence) if (e.source_snapshot_id === result.binding.source_snapshot_id) paths.add(e.path);
  const counts = new Map<string, number>();
  const parents = new Set<string>();
  for (const path of paths) {
    const dir = directory(path);
    counts.set(dir, (counts.get(dir) ?? 0) + 1);
    for (let parent = directory(dir); parent && !parents.has(parent); parent = directory(parent)) parents.add(parent);
  }
  const leaves = new Set<string>();
  for (const [dir, count] of counts)
    if (count <= 12 && !broadDirectories.has(dir) && !parents.has(dir)) leaves.add(dir);
  leafCache.set(result, leaves);
  return leaves;
}

export function componentContext(component: Component, result: ArchitectureView, module?: Pick<ArchitectureModule, 'code_links'>) {
  const evidence = objectEvidence(component, result);
  const files = [...new Set(evidence.map(e => e.path))];
  const exact = new Set(files);
  const bindings: string[] = [];
  for (const link of module?.code_links ?? result.module_code_links?.[component.node_id] ?? []) {
    if (link.source_snapshot_id && link.source_snapshot_id !== result.binding.source_snapshot_id) continue;
    if (link.kind === 'directory') bindings.push(link.path.replace(/\/$/, ''));
    else exact.add(link.path);
  }
  const leaves = smallLeaves(result);
  const directories = new Set(files.map(directory).filter(dir => leaves.has(dir)));
  const relatedIds = new Set(result.evidence.filter(e => e.source_snapshot_id === result.binding.source_snapshot_id
    && (exact.has(e.path) || bindings.some(dir => dir === '.' || e.path.startsWith(dir + '/'))
      || directories.has(directory(e.path)))).map(e => e.evidence_id));
  const catalog = result.feature_catalog;
  const catalogIds = new Set(catalog?.groups.flatMap(group => group.node_ids));
  const relatedReadings = catalog?.readings?.filter(reading =>
    reading.steps.some(step => step.evidence_ids.some(id => relatedIds.has(id))));
  const readingIds = new Set(relatedReadings?.map(reading => reading.node_id));
  const features = result.nodes.filter(n => catalogIds.has(n.node_id) && n.node_id !== component.node_id &&
    (readingIds.has(n.node_id) || n.evidence_ids.some(id => relatedIds.has(id))));
  return { evidence, files, features, children: result.nodes.filter(n => n.parent_node_id === component.node_id) };
}
