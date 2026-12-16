import React from 'react';
import type {Project} from '../shared';
import {demoWorkspaceLabel,projectLabel} from './project-label';
import {closePopovers} from './workbench-primitives';

export type WorkbenchView='overview'|'walk'|'materials'|'engineering';
type IconName=WorkbenchView|'open'|'settings'|'collapse'|'expand';
type Props={
  projects:Project[];
  projectId:string;
  active:WorkbenchView;
  collapsed?:boolean;
  onToggleCollapse?:()=>void;
  onProject:(id:string)=>void;
  onHome:()=>void;
  onOpen:()=>void;
  onDemo:()=>void;
  pending?:boolean;
  onRebind:()=>void;
  onBuildConfig:()=>void;
  onRemove:()=>void;
  engineStatus:string;
  onSettings:()=>void;
  onNavigate:(view:WorkbenchView)=>void;
};
const navigationGroups=[
  {label:'理解工程',items:[{view:'overview',label:'工程全貌',icon:'overview'},{view:'walk',label:'功能走读',icon:'walk'},{view:'materials',label:'工程资料',icon:'materials'}]},
  {label:'协作开发',items:[{view:'engineering',label:'需求与开发',icon:'engineering'}]}
] as const;

function NavIcon({name}:{name:IconName}){
  return <svg className="workbench-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name==='overview'&&<><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/></>}
    {name==='walk'&&<><circle cx="5" cy="6" r="2"/><circle cx="19" cy="6" r="2"/><circle cx="12" cy="18" r="2"/><path d="M7 6h10M6.5 7.8l4.2 8.3M17.5 7.8l-4.2 8.3"/></>}
    {name==='materials'&&<><path d="M6 3.5h8l4 4v13H6z"/><path d="M14 3.5v4h4M9 12h6M9 16h6"/></>}
    {name==='engineering'&&<><rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="m8 12 2.5 2.5L16.5 8"/></>}
    {name==='open'&&<><path d="M3.5 7.5h6l2 2h9v10h-17z"/><path d="M3.5 7.5v-3h6l2 3M12 13v5M9.5 15.5h5"/></>}
    {name==='settings'&&<><circle cx="12" cy="12" r="3"/><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.4 1.4M16.6 16.6 18 18M18 6l-1.4 1.4M7.4 16.6 6 18"/></>}
    {name==='collapse'&&<path d="m14.5 7-5 5 5 5M9.5 7l-5 5 5 5"/>}
    {name==='expand'&&<path d="m9.5 7 5 5-5 5M14.5 7l5 5-5 5"/>}
  </svg>;
}

export function WorkbenchNavigation({projects,projectId,active,collapsed,onToggleCollapse,onProject,onHome,onOpen,onDemo,pending,onRebind,onBuildConfig,onRemove,engineStatus,onSettings,onNavigate}:Props){
  const current=projects.find(project=>project.project_id===projectId);
  const [confirmRemove,setConfirmRemove]=React.useState(false);
  function projectAction(action:()=>void){
    closePopovers();
    action();
  }
  return <aside className="workbench-navigation" aria-label="ARC 工程工作台导航">
    <button type="button" className="workbench-brand" aria-label="返回欢迎页" title="返回欢迎页" onClick={onHome}>
      <span className="workbench-brand-mark" aria-hidden="true">A</span>
      <span className="workbench-brand-copy"><strong>ARC</strong><small>工程理解与开发</small></span>
    </button>
    <div className="workbench-project-block">
      <div className="workbench-section-label"><span>当前工程</span><span>{projects.length}</span></div>
      <div className="workbench-project-row">
      <label className="workbench-project">
        <select aria-label="当前工程" title={current?.fictional?demoWorkspaceLabel:current?.root_path||'选择本地工程'} value={projectId} disabled={!projects.length} onChange={event=>onProject(event.target.value)}>
          {!current&&<option value="" disabled hidden>选择工程</option>}
          {projects.map(project=><option key={project.project_id} value={project.project_id} title={project.fictional?demoWorkspaceLabel:project.root_path}>{projectLabel(project)}</option>)}
        </select>
        <svg className="workbench-project-caret" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4.5 6.2 8 9.7l3.5-3.5"/>
        </svg>
      </label>
      <details key={projectId} className="workbench-project-menu" onToggle={e=>{if(!e.currentTarget.open)setConfirmRemove(false);}}>
        <summary aria-label="工程操作" title="工程操作">⋯</summary>
        <div className="workbench-menu-content">
          <button onClick={()=>projectAction(onOpen)}>打开本地工程…</button>
          <button disabled={pending} onClick={()=>projectAction(onDemo)}>体验示例</button>
          {current&&<>
            <button disabled={current.fictional} onClick={()=>projectAction(onRebind)}>重新绑定工程目录…</button>
            <button disabled={current.fictional} onClick={()=>projectAction(onBuildConfig)}>构建条件 / 宏</button>
            {confirmRemove?<section className="workbench-remove-confirm">
              <strong>移除「{projectLabel(current)}」？</strong>
              <p>仅清除 ARC 本机记录与快照，不会修改或删除源码目录</p>
              <div className="row">
                <button onClick={()=>setConfirmRemove(false)}>取消</button>
                <button className="workbench-remove" onClick={()=>projectAction(onRemove)}>确认移除</button>
              </div>
            </section>:<button className="workbench-remove" onClick={()=>setConfirmRemove(true)}>从工作台移除工程</button>}
          </>}
        </div>
      </details>
      </div>
      <small className="workbench-project-meta"><i aria-hidden="true"/>{current?current.fictional?demoWorkspaceLabel:'本机工作区':'尚未选择工程'}</small>
    </div>
    <nav className="workbench-primary-nav" aria-label="主要导航">
      {navigationGroups.map(group=><section className="workbench-nav-group" key={group.label}><h2>{group.label}{group.label==='协作开发'&&<span className="workbench-beta">Beta</span>}</h2>{group.items.map(item=><button type="button" key={item.view} title={item.label} aria-label={item.label} aria-current={active===item.view?'page':undefined} onClick={()=>onNavigate(item.view)}>
        <NavIcon name={item.icon}/><span className="workbench-nav-label">{item.label}</span>
      </button>)}</section>)}
    </nav>
    <div className="workbench-side-actions">
      <button type="button" title="打开工程" aria-label="打开工程" onClick={onOpen}><NavIcon name="open"/><span className="workbench-nav-label">打开工程</span></button>
      <button type="button" title={`设置与 AI 引擎 · ${engineStatus}`} aria-label="设置与 AI 引擎" aria-description={engineStatus} onClick={onSettings}>
        <span className="workbench-settings-icon"><NavIcon name="settings"/><i data-status={engineStatus} aria-hidden="true"/></span>
        <span className="workbench-nav-label">设置与 AI 引擎</span>
      </button>
      {onToggleCollapse&&<button type="button" title={collapsed?'展开侧边导航':'收起侧边导航（留出更多画布）'} aria-label={collapsed?'展开侧边导航':'收起侧边导航'} onClick={onToggleCollapse}>
        <NavIcon name={collapsed?'expand':'collapse'}/><span className="workbench-nav-label">{collapsed?'展开导航':'收起导航'}</span>
      </button>}
    </div>
    <div className="workbench-local-status"><i aria-hidden="true"/><span>数据保存在本机</span></div>
  </aside>;
}
