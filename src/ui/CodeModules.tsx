import React, { useEffect, useState } from 'react';
import type { CodeIndexSummary } from '../shared';
import type { getCallGraph, listSymbols } from '../main/code-index-query';

type OpenFile = (path: string, line?: number) => void;
type BrowserOptions = { openFile?: OpenFile; search?: string };
type IndexView = { snapshotId: string; openFile: OpenFile };
type Graph = ReturnType<typeof getCallGraph>;
type Symbols = ReturnType<typeof listSymbols>;
const pageSize = 40;

function PageNav({ page, offset, change }: { page: Graph | Symbols; offset: number; change: (offset: number) => void }) {
  if (page.total <= pageSize) return null;
  return <div className="row code-index-pagination">
    <button disabled={!offset} onClick={() => change(offset - pageSize)}>上一页</button>
    <small>{offset + 1}–{page.next_offset ?? page.total} / {page.total}</small>
    <button disabled={page.next_offset === null} onClick={() => change(offset + pageSize)}>下一页</button>
  </div>;
}

function CallGraph({ snapshotId, symbol, openFile }: IndexView & { symbol: string }) {
  const [rootId, setRootId] = useState(symbol);
  const [offset, setOffset] = useState(0);
  const [graph, setGraph] = useState<Graph>();
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    setGraph(undefined);
    setError('');
    window.arc.invoke<Graph>('code_index_call_graph', {
      source_snapshot_id: snapshotId, symbol: rootId, depth: 1, direction: 'both', offset, limit: pageSize,
    }).then(
      value => { if (current) setGraph(value); },
      reason => { if (current) setError(reason.message); },
    );
    return () => { current = false; };
  }, [snapshotId, rootId, offset]);
  if (error) return <p role="alert">{error}</p>;
  if (!graph) return <p role="status">正在查询调用关系…</p>;
  const root = graph.roots[0];
  if (!root) return <p>未找到对应的符号。</p>;
  if (graph.ambiguous) return <div className="code-call-graph">
    <strong>找到 {graph.match_count} 个同名符号，选择定义查看调用关系</strong>
    {graph.roots.map(s => <button key={s.id} onClick={() => setRootId(s.id)}>{s.qualified_name} · {s.file}:{s.start_line}</button>)}
  </div>;
  return <section className="code-call-graph" aria-label="一跳调用关系">
    <button onClick={() => openFile(root.file, root.start_line)}>
      <strong>{root.qualified_name}</strong> · {root.file}:{root.start_line}
    </button>
    {[true, false].map(incoming => {
      const edges = graph.edges.filter(e => incoming ? e.targets.some(t => t.id === root.id) : e.caller.id === root.id);
      return <div key={String(incoming)}>
        <h4>{incoming ? '调用者' : '被调用者'}</h4>
        {!edges.length && <small>{graph.total > pageSize ? '本页无记录' : '未发现直接引用'}</small>}
        {edges.map((edge, i) => <button key={i} onClick={() => openFile(edge.file, edge.line)}>
          {incoming ? edge.caller.qualified_name : edge.targets.map(t => t.qualified_name).join('、') || edge.callee_name}
          <small className={edge.targets.length === 1 ? '' : 'warning'}>
            {edge.targets.length === 1 ? '已解析' : edge.targets.length ? '多个候选目标' : '未解析引用'} · {edge.file}:{edge.line}
          </small>
        </button>)}
      </div>;
    })}
    <PageNav page={graph} offset={offset} change={setOffset}/>
  </section>;
}

export function SymbolList({ snapshotId, path, query, openFile }: IndexView & { path?: string; query?: string }) {
  const [page, setPage] = useState<Symbols>();
  const [offset, setOffset] = useState(0);
  const [active, setActive] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    setPage(undefined);
    setError('');
    const timer = window.setTimeout(() => {
      window.arc.invoke<Symbols>('code_index_symbols', {
        source_snapshot_id: snapshotId, path, query, offset, limit: pageSize,
      }).then(
        value => { if (current) setPage(value); },
        reason => { if (current) setError(reason.message); },
      );
    }, query && !offset ? 220 : 0);
    return () => { current = false; window.clearTimeout(timer); };
  }, [snapshotId, path, query, offset]);
  if (error) return <p role="alert">{error}</p>;
  if (!page) return <p role="status">正在查找符号…</p>;
  if (!page.total) return <p>静态索引中没有匹配的符号。</p>;
  return <section className="code-symbol-list">
    {page.symbols.map(s => <div key={s.id}>
      <div className="code-symbol-row">
        <button onClick={() => openFile(s.file, s.start_line)}>
          <code>{s.qualified_name}</code>
          <small>{s.kind} · {path ? '第 ' + s.start_line + ' 行' : s.file + ':' + s.start_line}</small>
        </button>
        <button aria-expanded={active === s.id} onClick={() => setActive(active === s.id ? '' : s.id)}>调用关系</button>
      </div>
      {active === s.id && <CallGraph snapshotId={snapshotId} symbol={s.id} openFile={openFile}/>}
    </div>)}
    <PageNav page={page} offset={offset} change={setOffset}/>
  </section>;
}

function commonDirectoryDepth(modules: CodeIndexSummary['modules']) {
  const paths = modules.map(module => module.dir.split('/'));
  const first = paths[0] ?? [];
  const different = first.findIndex((part, depth) => paths.some(parts => parts[depth] !== part));
  return different < 0 ? first.length : different;
}

export function CodeModules({ snapshotId, openFile, search }: { snapshotId: string } & BrowserOptions) {
  const [summary, setSummary] = useState<CodeIndexSummary>();
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    setSummary(undefined);
    setError('');
    window.arc.invoke<CodeIndexSummary>('code_index_summary', {source_snapshot_id: snapshotId}).then(
      value => { if (current) setSummary(value); },
      reason => { if (current) setError(reason.message); },
    );
    return () => { current = false; };
  }, [snapshotId]);
  if (error) return <p role="alert">读取冻结快照的代码索引失败：{error}</p>;
  if (!summary) return <p role="status">正在读取冻结快照的代码索引…</p>;
  return <CodeModuleBrowser key={snapshotId} snapshotId={snapshotId} summary={summary} openFile={openFile} search={search}/>;
}

export function CodeModuleBrowser({ snapshotId, summary, openFile, search = '' }: { snapshotId?: string; summary: CodeIndexSummary } & BrowserOptions) {
  const [selectedDir, selectDir] = useState('');
  const [symbolQuery, setSymbolQuery] = useState('');
  const [symbol, setSymbol] = useState('');
  const keyword = symbolQuery.trim();
  const query = search.trim().toLowerCase();
  const modules = query ? summary.modules.filter(module =>
    [module.dir, ...module.files, ...module.key_symbols].some(text => text.toLowerCase().includes(query))
  ) : summary.modules;
  const selected = modules.find(module => module.dir === selectedDir);
  const visibleDirs = new Set(modules.map(module => module.dir));
  const edges = summary.module_edges.filter(edge => selected
    ? edge.from === selected.dir || edge.to === selected.dir : visibleDirs.has(edge.from) || visibleDirs.has(edge.to));
  const prefixDepth = commonDirectoryDepth(summary.modules);
  const groups = new Map<string, CodeIndexSummary['modules']>();
  for (const module of [...modules].sort((a, b) => a.dir.localeCompare(b.dir))) {
    const parts = module.dir.split('/').slice(prefixDepth);
    const root = parts[0] === 'src' && parts.length > 1 ? parts.slice(0, 2).join('/') : parts[0] ?? module.dir;
    const group = groups.get(root);
    if (group) group.push(module);
    else groups.set(root, [module]);
  }
  const sourceGroupsFirst = [...groups].sort(([a], [b]) => Number(b.startsWith('src/')) - Number(a.startsWith('src/')));
  const displayDir = (dir: string) => dir === '.' ? '工程根目录' : dir;
  return <section className="code-module-browser" aria-label="代码模块依赖（静态索引）">
    <p className="code-module-totals">已索引 <b>{summary.modules.length}</b> 个目录 · <b>{summary.total_files}</b> 个文件 · <b>{summary.total_symbols}</b> 个符号 · <b>{summary.total_calls}</b> 处调用或函数引用</p>
    {!!summary.parse_error_count && <p className="warning">有 {summary.parse_error_count} 个文件未能完整静态解析</p>}
    {snapshotId && openFile && <label className="code-symbol-search">符号搜索
      <input type="search" value={symbolQuery} onChange={e => setSymbolQuery(e.target.value)} placeholder="搜索函数、类或方法…"/>
      {keyword && <button onClick={() => setSymbolQuery('')}>返回模块目录</button>}
    </label>}
    {keyword && snapshotId && openFile ? <SymbolList key={keyword} snapshotId={snapshotId} query={keyword} openFile={openFile}/>
      : !groups.size ? <p>{summary.modules.length ? '没有匹配的目录、文件或符号。' : '此快照中没有可索引的源码文件。'}</p> :
      <div className="code-module-layout">
        <section className="code-module-directory" aria-label="源码目录">
          <h3>源码目录</h3>
          {sourceGroupsFirst.map(([root, modules]) => <details className="code-module-group" open key={root}>
            <summary>{displayDir(root)} <small>{modules.length} 个目录</small></summary>
            {modules.map(module => <button type="button" key={module.dir} data-module-dir={module.dir} data-zoom-anchor
              aria-pressed={module.dir === selectedDir} className="code-module-choice"
              onClick={() => { selectDir(module.dir === selectedDir ? '' : module.dir); setSymbol(''); }}>
              <strong>{displayDir(module.dir)}</strong>
              <small>{module.file_count} 个文件 · {module.symbol_count} 个符号</small>
              {module.key_symbols.length > 0 && <code>{module.key_symbols.slice(0, 3).join(' · ')}</code>}
            </button>)}
          </details>)}
        </section>
        <section className="code-module-dependencies" aria-label="模块引用和源码文件">
          <div className="code-module-title"><h3>{selected ? displayDir(selected.dir) : '跨目录调用与引用'}</h3>
            {selected && <button type="button" onClick={() => selectDir('')}>显示全部关系</button>}
          </div>
          {selected && <div className="code-module-source">
            {selected.key_symbols.length > 0 && <><h4>主要符号</h4><p>{[...new Set(selected.key_symbols)].map(name => snapshotId && openFile
              ? <button key={name} aria-expanded={symbol === name} title="查看调用关系" onClick={() => setSymbol(symbol === name ? '' : name)}>{name}</button>
              : <code key={name}>{name}</code>)}</p></>}
            {snapshotId && openFile && symbol && <CallGraph key={symbol} snapshotId={snapshotId} symbol={symbol} openFile={openFile}/>}
            <h4>源码文件</h4>
            <ul>{selected.files.map(file => <li key={file}>{openFile ?
              <button type="button" data-zoom-anchor title={'打开冻结源码 ' + file} onClick={() => openFile(file)}>{file}</button> : file}</li>)}</ul>
          </div>}
          {selected && <h4>关联的跨目录调用与引用</h4>}
          <p className="code-module-note">按静态解析到目标的调用和函数引用计数，包括回调注册。</p>
          {edges.length > 0 ? <table className="code-module-edges">
            <thead><tr><th scope="col">引用目录</th><th scope="col">目标目录</th><th scope="col">位置数</th></tr></thead>
            <tbody>{edges.map(edge => <tr key={JSON.stringify([edge.from, edge.to])} data-module-from={edge.from} data-module-to={edge.to}>
              {[edge.from, edge.to].map(dir => <td key={dir}>{visibleDirs.has(dir) ?
                <button type="button" aria-pressed={dir === selected?.dir} onClick={() => { selectDir(dir); setSymbol(''); }}>{displayDir(dir)}</button>
                : displayDir(dir)}</td>)}
              <td>{edge.count}</td>
            </tr>)}</tbody>
          </table> : <p>索引未解析到{selected ? '与此目录相关的' : ''}跨目录调用或函数引用。</p>}
        </section>
      </div>}
  </section>;
}
