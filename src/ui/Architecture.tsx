import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { AnalysisResult, SourceEvidence } from '../shared';
import type { ReviewItem } from '../architecture-workspace';
import { ARCHITECTURE_MIN_SCALE, architectureColumns, architectureMap, moveArchitectureModule } from './architecture-map';
import { componentContext } from './architecture-context';
import { CodeModules } from './CodeModules';
import type { TaskArchitectureOverlay } from './DevelopmentHud';
import { edgeNames } from './Graph';
import { edgeSelection } from './reading-target';

import type { ArchitectureEditor } from './useArchitectureDocument';
import { ArchitectureToolbar } from './ArchitectureToolbar';
import { DiagramExportDialog } from './DiagramExportDialog';

interface Props {
  projectName?: string;
  fictional?: boolean;
  featureNames?: Record<string, string>;
  editor?: ArchitectureEditor;
  result: AnalysisResult;
  selected: string;
  select: (id: string) => void;
  inspect: (id: string) => void;
  modules: () => void;
  openFile?: (path: string, snapshotId: string, line?: number) => void;
  openEvidence?: (item: SourceEvidence) => void;
  onReviewResolved?: (item: ReviewItem) => void;
  zoom: number;
  search: string;
  taskOverlay?: (TaskArchitectureOverlay & { onClear: () => void; onReturnTask: () => void }) | null;
  onZoomableChange?: (zoomable: boolean) => void;
}
type Node = AnalysisResult['nodes'][number];
type Edge = AnalysisResult['edges'][number];
const layerLabels = { entry: '入口层', core: '核心层', foundation: '底层' };

function RelationTable({ edges, byId, search, selected, select }: Pick<Props, 'search' | 'selected' | 'select'> & {
  edges: Edge[]; byId: Map<string, Node>;
}) {
  const query = search.trim().toLowerCase();
  const rows = edges.flatMap(edge => {
    const from = byId.get(edge.source_node_id)!;
    const to = byId.get(edge.target_node_id)!;
    const transfers = edge.transfers?.map(transfer => {
      const output = from.outputs.find(io => io.io_id === transfer.source_output_id)?.name;
      const input = to.inputs.find(io => io.io_id === transfer.target_input_id)?.name;
      return { label: transfer.label, output, input };
    }) ?? [];
    const words = [from.label, to.label, edgeNames[edge.kind], edge.label, ...transfers.flatMap(t => [t.label, t.output, t.input])];
    return !query || words.some(word => word?.toLowerCase().includes(query)) ? [{ edge, from, to, transfers }] : [];
  });
  return <section className="architecture-relations" aria-label="组件协作关系表">
    {rows.length ? <div className="architecture-table-scroll"><table>
      <thead><tr><th scope="col">来源 → 目标</th><th scope="col">关系类型</th><th scope="col">协作与传递内容</th></tr></thead>
      <tbody>{rows.map(({ edge, from, to, transfers }) => {
        const id = edgeSelection(edge.edge_id);
        return <tr key={id} data-edge-id={edge.edge_id} onClick={() => select(id)} className={selected === id ? 'is-selected' : undefined}>
          <td>{from.label} → {to.label}</td>
          <td>{edgeNames[edge.kind]}</td>
          <td><button aria-pressed={selected === id}>{edge.label}</button>
            {transfers.length ? transfers.map((t, index) => <small key={index}>{t.label}
              {t.output && ' · 交出 ' + t.output}{t.input && ' · 接收 ' + t.input}</small>) : <small>传递内容待确认</small>}
          </td>
        </tr>;
      })}</tbody>
    </table></div> : <p>{query ? '没有匹配的协作关系。' : '当前视图没有已分析的组件关系。'}</p>}
  </section>;
}

function RoleIcon({ kind }: { kind: Node['kind'] }) {
  return <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {kind === 'resource' ? <><ellipse cx="12" cy="5" rx="7" ry="3"/><path d="M5 5v7c0 1.7 3.1 3 7 3s7-1.3 7-3V5M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/></> : kind === 'execution_boundary' ? <><rect x="3" y="4" width="18" height="16" rx="3"/><path d="m8 9 3 3-3 3m5 0h3"/></> : <><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/></>}
  </svg>;
}

export function Architecture({ result, editor, projectName, fictional, featureNames, selected, select, inspect, modules, openFile, openEvidence, onReviewResolved, zoom, search, taskOverlay, onZoomableChange }: Props) {
  const root = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(820);
  const [availableHeight, setAvailableHeight] = useState(0);
  const [exportOpen, setExportOpen] = useState(false);
  const [view, setView] = useState<'layers' | 'relations' | 'code'>('layers');
  useEffect(() => { onZoomableChange?.(view === 'layers'); }, [view, onZoomableChange]);
  const [hover, setHover] = useState('');
  const [focusOnly, setFocusOnly] = useState(false);
  const marker = 'arch-' + useId().replace(/:/g, '');
  const columns = architectureColumns(width);
  const diagramSearch = view === 'layers' ? search : '';
  const doc = editor?.doc;
  const codeSnapshotId = doc?.baseline?.snapshot_id ?? result.binding.source_snapshot_id;
  const modulesById = useMemo(() => new Map(doc?.modules.map(m => [m.id, m])), [doc?.modules]);
  const model = useMemo(() => architectureMap(doc ? { ...result, module_layout: doc.layout } : result, diagramSearch, columns),
    [result, diagramSearch, columns, doc?.layout]);
  const drag = useRef<{ id: string; pointer: number; clientX: number; clientY: number; x: number; y: number; scale: number; moved: boolean } | null>(null);
  const ignoreClick = useRef(false);
  const draggable = editor?.editMode && !editor.maintenanceBusy;
  function startDrag(e: React.PointerEvent<HTMLButtonElement>, id: string) {
    ignoreClick.current = false;
    if (!draggable || e.button !== 0 || !e.isPrimary) return;
    const { x, y } = model.boxes.get(id)!;
    const svg = e.currentTarget.closest<SVGSVGElement>('svg.architecture-map-canvas')!;
    drag.current = { id, pointer: e.pointerId, clientX: e.clientX, clientY: e.clientY, x, y, scale: svg.getScreenCTM()!.a, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function moveDrag(e: React.PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId || !draggable) return;
    const dx = e.clientX - d.clientX, dy = e.clientY - d.clientY;
    if (!d.moved && Math.hypot(dx, dy) <= 4) return;
    d.moved = true;
    const point = { x: Math.round(d.x + dx / d.scale), y: Math.round(d.y + dy / d.scale) };
    editor.updateDraft(doc => moveArchitectureModule(doc, d.id, point));
  }
  function finishDrag(e: React.PointerEvent<HTMLButtonElement>) {
    if (drag.current?.pointer !== e.pointerId) return;
    ignoreClick.current = drag.current.moved;
    drag.current = null;
  }
  const contexts = useMemo(() => new Map(model.nodes.map(node =>
    [node.node_id, componentContext(node, result, modulesById.get(node.node_id))])), [model.nodes, result, modulesById]);
  const byId = useMemo(() => new Map(model.nodes.map(node => [node.node_id, node])), [model.nodes]);
  useEffect(() => {
    const map = root.current!;
    const panel = map.closest('.panel-scroll');
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) if (entry.target === map) setWidth(entry.contentRect.width);
      if (panel) {
        const svg = map.querySelector('.architecture-map-canvas');
        if (!svg) return;
        const top = svg.getBoundingClientRect().top - panel.getBoundingClientRect().top + panel.scrollTop;
        // Leave the bottom row clear of the floating zoom controls.
        setAvailableHeight(panel.clientHeight - top - 40);
      }
    });
    observer.observe(map);
    if (panel) observer.observe(panel);
    return () => observer.disconnect();
  }, []);

  const heightRatio = availableHeight / model.height;
  // Compact diagrams close to viewport height settle at minScale rather than magnifying to 1.15x;
  // genuinely tall multi-row architectures (> ~1.5x viewport) stay full-width and scroll vertically.
  const heightScale = availableHeight > 0 && heightRatio >= 0.65 ? heightRatio : Infinity;
  const scale = Math.max(ARCHITECTURE_MIN_SCALE, Math.min(1.15, (width - 4) / model.layoutWidth, heightScale)) * zoom;
  const isInDiagram = (id: string) => byId.has(id) || model.edges.some(e => edgeSelection(e.edge_id) === id);
  const focusId = hover && isInDiagram(hover) ? hover : isInDiagram(selected) ? selected : '';
  const focusedNode = byId.get(focusId);
  const activeLinks = model.links.filter(({ edge }) =>
    [edge.source_node_id, edge.target_node_id, edgeSelection(edge.edge_id)].includes(focusId));
  const captions = activeLinks.filter(({ edge, singleEdgeLabel }) => !singleEdgeLabel || focusId === edgeSelection(edge.edge_id));
  const overflowCount = activeLinks.length - captions.length;
  const resting = focusOnly ? 'hidden-resting' : model.edges.length > 16 ? 'quiet' : '';
  const activeNodes = new Set([focusId, ...activeLinks.flatMap(({ edge }) => [edge.source_node_id, edge.target_node_id])]);
  const focusLabel = focusedNode ? focusedNode.label + '（' + activeLinks.length + ' 条关联）' : activeLinks[0]?.edge.label;
  const chooseView = (next: typeof view) => { setView(next); setHover(''); };
  const reset = () => { setHover(''); select(''); };

  return <section ref={root} className="architecture-map" aria-label="系统协作导图">
    {taskOverlay && view === 'layers' && (
      <div className="architecture-task-hud-banner" role="status">
        <span>
          <strong>开发任务影响叠加</strong> · {taskOverlay.goal.length > 48 ? taskOverlay.goal.slice(0, 48) + '…' : taskOverlay.goal}
          {' '}（实框直改 / 虚线波及）
        </span>
        <span className="row">
          <button type="button" className="hud-mini-btn" onClick={taskOverlay.onReturnTask}>返回任务</button>
          <button type="button" className="hud-mini-btn" onClick={taskOverlay.onClear}>关闭叠加</button>
        </span>
      </div>
    )}
    <header className="architecture-map-heading">
      {editor && doc && <ArchitectureToolbar key={doc.id} editor={editor} doc={doc} width={width} select={select}
        fictional={fictional} featureNames={featureNames}
        openEvidence={openEvidence} onReviewResolved={onReviewResolved} openExport={() => setExportOpen(true)}/>}
      {exportOpen && editor?.savedDoc && <DiagramExportDialog mode="architecture" editor={editor}
        projectName={projectName ?? editor.savedDoc.project_id} selected={selected} search={search} columns={columns} close={() => setExportOpen(false)}/>}
      <div className="architecture-view-switch" role="group" aria-label="架构视图">
        <button aria-pressed={view === 'layers'} onClick={() => chooseView('layers')}>分层架构图</button>
        <button aria-pressed={view === 'relations'} onClick={() => chooseView('relations')}>协作关系表 ({result.architecture?.edge_ids.length ?? 0})</button>
        <button aria-pressed={view === 'code'} onClick={() => chooseView('code')}>代码模块依赖（静态索引）</button>
      </div>
      {view === 'layers' && <div className="architecture-map-status">
        <span className="architecture-map-stat">{model.nodes.length} 个组件 · {model.edges.length} 条关系</span>
        <div className="architecture-edge-switch" role="group" aria-label="连线显示方式">
          <button aria-pressed={!focusOnly} onClick={() => setFocusOnly(false)}>自动连线</button>
          <button aria-pressed={focusOnly} onClick={() => setFocusOnly(true)}>仅聚焦显线</button>
        </div>
        {focusLabel && <span className="architecture-focus-chip"><span>已聚焦：{focusLabel}</span><button onClick={reset}>显示全部</button></span>}
        {overflowCount > 0 && <span>还有 {overflowCount} 条关联，详见右侧</span>}
      </div>}
    </header>
    {view === 'code' ? <CodeModules key={codeSnapshotId} snapshotId={codeSnapshotId}
      openFile={openFile && ((path, line) => openFile(path, codeSnapshotId, line))} search={search} />
      : !result.architecture ? <div className="empty compact">
          <h2>系统协作尚未分析</h2><button onClick={modules}>查看已有模块说明</button>
        </div>
      : view === 'relations' ? <RelationTable edges={model.edges} byId={byId} search={search} selected={selected} select={select}/>
      : !model.nodes.length ? <div className="empty compact"><h2>{search.trim() ? '没有匹配组件' : doc?.modules.length ? '当前没有可见模块' : '尚无架构模块'}</h2>
          <p>{search.trim() ? '清除搜索查看完整系统。' : doc?.modules.length ? '可在“已隐藏”中恢复显示。' : editor?.editMode ? '点击“新增模块”创建第一个模块。' : editor ? '点击“编辑架构”后可新增模块。' : '当前视图没有已分析的组件。'}</p></div>
      : <>
        <div className={"architecture-viewport" + (focusOnly ? " focus-only" : "")} data-zoom-surface tabIndex={0} role="region" aria-label="系统架构图，可横向滚动">
          <svg className="architecture-map-canvas" data-zoom-content width={model.width * scale} height={model.height * scale}
            viewBox={`${model.minX} ${model.minY} ${model.width} ${model.height}`} role="group" aria-label="系统架构图" onClick={event => {
              if ((selected || hover) && !(event.target as Element).closest('[data-component-id], [data-edge-id]')) reset();
            }}>
            <defs><marker id={marker} markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="9" refX="8" refY="4.5" orient="auto">
              <path d="M0 0 L9 4.5 L0 9 Z" fill="context-stroke" />
            </marker></defs>
            {model.layers.map(layer => <rect key={layer.id} className={'architecture-layer tier-' + layer.id}
              x={layer.x} y={layer.y} width={layer.width} height={layer.height} rx="8"/>)}
            {model.boundaries.map(b => <rect key={b.id} className="architecture-container" x={b.x} y={b.y} width={b.width} height={b.height} rx="8">
              <title>{byId.get(b.id)!.label + '及内部模块'}</title>
            </rect>)}
            {model.links.map(({ edge, path }) => {
              const id = edgeSelection(edge.edge_id);
              const state = !focusId ? resting : id === focusId ? 'selected' : edge.source_node_id === focusId ? 'outgoing'
                : edge.target_node_id === focusId ? 'incoming' : 'dimmed';
              const provenance = edge.status === 'source_supported' ? 'confirmed' : edge.status === 'user_clue' ? 'manual' : 'uncertain';
              const hidden = state === 'hidden-resting' || state === 'dimmed';
              const label = `${byId.get(edge.source_node_id)!.label} → ${byId.get(edge.target_node_id)!.label}：${edge.label}`;
              return <g key={id} className={`architecture-link ${provenance} ${state}`}
                data-edge-id={edge.edge_id} role="button" tabIndex={hidden ? -1 : 0} aria-hidden={hidden || undefined} aria-label={label} aria-pressed={selected === id}
                onMouseEnter={() => setHover(id)} onMouseLeave={() => setHover('')} onFocus={() => setHover(id)} onBlur={() => setHover('')}
                onClick={() => select(id)} onKeyDown={event => {
                  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(id); }
                }}>
                <title>{label}</title>
                <path className="architecture-link-hit" d={path}/>
                <path className="architecture-link-line" d={path} markerEnd={`url(#${marker})`}/>
              </g>;
            })}
            {captions.map(({ edge, labelPos, labelAnchor }) => <line key={edge.edge_id}
              className={'architecture-caption-leader' + (edge.target_node_id === focusId ? ' incoming' : '')}
              x1={labelAnchor.x} y1={labelAnchor.y} x2={labelPos.x} y2={labelPos.y}/>)}
            {model.layers.map(layer => <text key={layer.id} className={'architecture-layer-title tier-' + layer.id}
              x={layer.x + 15} y={layer.y + 25}>●  {layer.title}<tspan dx="8">· {layer.roots.length}</tspan></text>)}
            {model.nodes.map(node => {
              const context = contexts.get(node.node_id)!;
              const module = modulesById.get(node.node_id);
              const layer = module?.layer ?? model.nodeLayers.get(node.node_id)!;
              const { crossTier, ...box } = model.boxes.get(node.node_id)!;
              const overlayRole = taskOverlay?.nodes.get(node.node_id);
              return <foreignObject key={node.node_id} {...box} data-component-id={node.node_id} data-zoom-anchor
                className={focusId && !activeNodes.has(node.node_id) ? 'architecture-node-dimmed' : undefined}>
                <button className={'architecture-card architecture-node layer-' + layer + (draggable ? ' is-draggable' : '') + (module?.implementation_status === 'planned' ? ' is-planned' : '') + (model.hubs.has(node.node_id) ? ' is-hub' : '') + (overlayRole ? ' hud-' + overlayRole : '')} aria-pressed={selected === node.node_id}
                  onMouseEnter={() => setHover(node.node_id)} onMouseLeave={() => setHover('')}
                  onFocus={() => setHover(node.node_id)} onBlur={() => setHover('')} onPointerDown={e => startDrag(e, node.node_id)} onPointerMove={moveDrag}
                  onPointerUp={finishDrag} onLostPointerCapture={finishDrag} onPointerCancel={finishDrag}
                  onClick={e => { if (!ignoreClick.current || !e.detail) select(node.node_id); ignoreClick.current = false; }}>
                  <span className="architecture-card-header">
                    <span className="architecture-card-icon" aria-hidden="true"><RoleIcon kind={node.kind}/></span>
                    <strong className="architecture-card-title" title={node.label}>{node.label}</strong>
                    {overlayRole ? <span className={'architecture-hud-badge ' + overlayRole}>{overlayRole === 'direct' ? '直改' : '波及'}</span> : model.hubs.has(node.node_id) && <span className="architecture-hub-badge">核心</span>}
                  </span>
                  <span className="architecture-card-copy">{node.description}</span>
                  <span className="architecture-card-meta">
                    {crossTier && <span className="layer-badge">归属：{layerLabels[layer]}</span>}
                    {module?.analysis_status && module.analysis_status !== 'current' &&
                      <span className={'analysis-' + module.analysis_status}>
                        {{ failed: '更新失败', needs_review: '待复核', updated: '已更新' }[module.analysis_status]}
                      </span>}
                    {module?.implementation_status === 'planned' && <span className="planned-badge">规划中</span>}
                    {(module?.origin === 'manual' || module?.origin === 'manual_override') &&
                      <span className="manual-badge">{module.origin === 'manual_override' ? '人工修订' : '人工补充'}</span>}
                    {(module?.implementation_status === 'needs_verification' || module?.origin === 'needs_verification') && <span className="verification-badge">待核实</span>}
                    <span>{model.degrees.get(node.node_id) ?? 0} 关系</span>
                    {context.children.length > 0 ? <span>{context.children.length} 子模块</span> : context.features.length > 0 && <span>{context.features.length} 功能</span>}
                  </span>
                </button>
              </foreignObject>;
            })}
            {captions.map(({ edge, labelPos, labelWidth }) => <foreignObject key={edge.edge_id}
              className={'architecture-edge-caption' + (edge.target_node_id === focusId ? ' incoming' : '')} aria-hidden="true"
              x={labelPos.x - labelWidth / 2} y={labelPos.y - 10} width={labelWidth} height={20}>
              <span>{edge.label}</span>
            </foreignObject>)}
          </svg>
        </div>
        <div className="architecture-legend" aria-label="架构图图例">
          <span className="legend-blue">● 入口交互</span><span className="legend-green">● 核心控制</span><span className="legend-amber">● 存储底层</span>
          <span className="legend-line legend-green">绿线 流出</span><span className="legend-line legend-blue">蓝线 流入</span>
          <span className="legend-line legend-amber">虚线 待核实/推断</span><span className="legend-line legend-manual">点线 人工补充</span>
          <span>点击组件聚焦上下游调用链</span><span className="architecture-zoom-hint">点击右下角缩放比例恢复 100%</span>
        </div>
        {!!contexts.get(selected)?.children.length && <button className="architecture-inspect" onClick={() => inspect(selected)}>展开所选组件的内部模块</button>}
      </>}
    <details className="architecture-scope">
      <summary>覆盖边界 · {result.coverage.covered_scope.length} 项已覆盖，{result.coverage.unresolved_scope.length} 项未覆盖</summary>
      <p>{result.summary.text}</p>
      {([['已覆盖', result.coverage.covered_scope], ['待查证', result.coverage.unresolved_scope]] as const).map(([label, items]) =>
        items.length > 0 && <div key={label}><strong>{label}</strong><ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul></div>)}
    </details>
  </section>;
}
