type DriveRequest = (path: string, init?: RequestInit, allowedStatuses?: number[]) => Promise<Response>;
export const COPY_ID_PROPERTY: 'emprovexConsultCopyId';
export function reserveBackupCopyId(request: DriveRequest): Promise<string>;
export function copyValidatedBackup(input: {
  request: DriveRequest; sourceId: string; folderId: string; backupsFolderId: string; workspaceId: string;
}): Promise<{sourceId:string;copyId:string;sha256:string;size:number}>;
