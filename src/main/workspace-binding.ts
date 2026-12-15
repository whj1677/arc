import type { WorkspaceBinding } from '../engineering';
import type { Store } from './store';

export function isWorkspaceUnbound(store: Store, projectId: string) {
  return store.all<WorkspaceBinding>('engineering_workspace').some(w => w.project_id === projectId && w.status === 'unbound');
}
