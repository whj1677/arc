import type {Project} from '../shared';

export const demoWorkspaceLabel = '内置示例工作区（只读）';
export const demoPreviewHint = '内置示例已提供首轮阅读步骤与源码依据；打开本机工程后可按需生成任意功能的函数调用链与时间图。';

// Source-only imports often share generic names. Keep their parent visible
// without changing the stored project identity or assuming product semantics.
export function projectLabel(project:Pick<Project,'name'|'root_path'>){
 const parts=project.root_path.replace(/\\/g,'/').replace(/\/+$/,'').split('/').filter(Boolean);
 return /^(src|app|source|server|web)$/i.test(project.name)&&parts.length>1
  ?`${parts.at(-2)} · ${project.name}`:project.name;
}
