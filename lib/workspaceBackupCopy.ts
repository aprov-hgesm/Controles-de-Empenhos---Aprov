'use client';

import type { User } from 'firebase/auth';
import { HGESM_SECTOR_EMAIL, HGESM_UG, HGESM_WORKSPACE_ID } from './hgesmWorkspace';
import { normalizePlatformEmail } from './platformIdentity';
import type { ResolvedWorkspaceContext } from './workspaceContext';
import type { WorkspaceGoogleDriveSession } from './googleDriveWorkspace';
import type { WorkspaceDriveSettings } from './workspaceDriveSettings';

export function isFounderBackupCopyScope(user: User | null, context: ResolvedWorkspaceContext,
  session: WorkspaceGoogleDriveSession | null, settings: WorkspaceDriveSettings | null): boolean {
  return !!user && !!session && !!settings && context.status === 'sector' && context.canLoadOperationalData
    && user.emailVerified && normalizePlatformEmail(user.email || '') === HGESM_SECTOR_EMAIL
    && normalizePlatformEmail(context.email) === HGESM_SECTOR_EMAIL
    && context.workspaceId === HGESM_WORKSPACE_ID && context.ug === HGESM_UG
    && session.workspaceId === HGESM_WORKSPACE_ID && settings.workspaceId === HGESM_WORKSPACE_ID
    && normalizePlatformEmail(session.email) === HGESM_SECTOR_EMAIL
    && normalizePlatformEmail(settings.accountEmail) === HGESM_SECTOR_EMAIL;
}
export async function getFounderBackupCopyDestination(user: User, context: ResolvedWorkspaceContext,
  session: WorkspaceGoogleDriveSession, settings: WorkspaceDriveSettings): Promise<string | null> {
  if (!isFounderBackupCopyScope(user,context,session,settings)) return null;
  const response = await fetch('/api/admin/backup-consult-copy', {
    headers:{ Authorization:'Bearer ' + await user.getIdToken() }, cache:'no-store'
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Configuração da cópia privada não autorizada ou indisponível.');
  const result = await response.json();
  if (result.enabled !== true || typeof result.folderId !== 'string'
    || [settings.rootFolderId,settings.empenhosFolderId,settings.invoicesFolderId].includes(result.folderId)) {
    throw new Error('Destino de consulta inválido.');
  }
  return result.folderId;
}
