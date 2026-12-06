'use client';

import type { User } from 'firebase/auth';
import type { ClaimCopyReservation } from './backupConsultCopy.mjs';
import { inspectWorkspaceBackupCopy, type WorkspaceBackupDriveFile } from './workspaceBackupDrive';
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
  session: WorkspaceGoogleDriveSession, settings: WorkspaceDriveSettings, allowSetup = true): Promise<string | null> {
  if (!isFounderBackupCopyScope(user,context,session,settings)) return null;
  const response = await fetch('/api/admin/backup-consult-copy', {
    headers:{ Authorization:'Bearer ' + await user.getIdToken() }, cache:'no-store'
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Configuração da cópia privada não autorizada ou indisponível.');
  const result = await response.json();
  if (result.enabled !== true) throw new Error('Destino de consulta inválido.');
  let folderId:unknown=result.folderId;
  if(result.setupRequired===true){
    if(!allowSetup)throw new Error('Destino privado será configurado após validar o backup.');
    // Same short-lived Drive session; sent only for first setup, never stored.
    const setup=await fetch('/api/admin/backup-consult-copy',{
      method:'POST',headers:{Authorization:'Bearer '+await user.getIdToken(),'Content-Type':'application/json'},
      body:JSON.stringify({action:'setup',driveAccessToken:session.accessToken}),cache:'no-store'
    });
    if(!setup.ok)throw new Error('Configuração da pasta privada não confirmada. Repita somente a cópia.');
    const data=await setup.json();
    if(data.ok!==true)throw new Error('Configuração da pasta privada não confirmada.');
    folderId=data.folderId;
  }
  if (typeof folderId !== 'string' || !/^[A-Za-z0-9_-]{6,200}$/.test(folderId)
    || [settings.rootFolderId,settings.empenhosFolderId,settings.invoicesFolderId].includes(folderId)) {
    throw new Error('Destino de consulta inválido.');
  }
  return folderId;
}

export function founderCopyReservation(user:User): ClaimCopyReservation {
  return async (input) => {
    const response=await fetch('/api/admin/backup-consult-copy',{
      method:'POST',headers:{Authorization:'Bearer '+await user.getIdToken(),'Content-Type':'application/json'},
      body:JSON.stringify(input),cache:'no-store'
    });
    if (!response.ok) throw new Error('Reserva da cópia não confirmada. Repita somente a cópia.');
    const data=await response.json();
    if (data.ok!==true || (data.copyId!==null && (typeof data.copyId!=='string' || !/^[A-Za-z0-9_-]{6,200}$/.test(data.copyId)))) throw new Error('Reserva da cópia inválida.');
    return data.copyId;
  };
}

export function isCopyRequested(file:WorkspaceBackupDriveFile):boolean {
  return file.appProperties?.emprovexConsultRequested==='1'||!!file.appProperties?.emprovexConsultCopyId;
}
export async function readFounderCopyState(user:User,context:ResolvedWorkspaceContext,session:WorkspaceGoogleDriveSession,settings:WorkspaceDriveSettings,file:WorkspaceBackupDriveFile):Promise<'verified'|'pending'|'unavailable'> {
  if(!isFounderBackupCopyScope(user,context,session,settings)||!isCopyRequested(file))return 'unavailable';
  try {
    const folderId=await getFounderBackupCopyDestination(user,context,session,settings,false);
    if(!folderId)return 'unavailable';
    return await inspectWorkspaceBackupCopy(session,file.id,folderId,settings.rootFolderId);
  }catch{return 'unavailable';}
}
