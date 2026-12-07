import type {User} from 'firebase/auth';
import type {ResolvedWorkspaceContext} from '@/lib/workspaceContext';
import {HGESM_SECTOR_EMAIL,HGESM_WORKSPACE_ID} from '@/lib/hgesmWorkspace';
// UI visibility only; server remains the authorization boundary. Not a rule for other modules.
export function canAccessFounderIntegration(user:User|null|undefined,context:ResolvedWorkspaceContext):boolean{
 return !!user?.emailVerified && user.email===HGESM_SECTOR_EMAIL && context.status==='sector' && context.canLoadOperationalData && context.workspaceId===HGESM_WORKSPACE_ID;
}
