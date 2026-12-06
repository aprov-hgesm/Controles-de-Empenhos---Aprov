type DriveRequest = (path: string, init?: RequestInit, allowedStatuses?: number[]) => Promise<Response>;
export type CopyReservationInput = {sourceId:string;sha256:string;candidateId?:string};
export type ClaimCopyReservation = (input: CopyReservationInput) => Promise<string|null>;
export const COPY_ID_PROPERTY: 'emprovexConsultCopyId';
export const COPY_REQUEST_PROPERTY: 'emprovexConsultRequested';
export function reserveBackupCopyId(request: DriveRequest): Promise<string>;
export function copyValidatedBackup(input: {
  request: DriveRequest; sourceId: string; folderId: string; backupsFolderId: string; workspaceId: string;
  validateOriginal: (bytes:ArrayBuffer)=>Promise<void>; claimReservation: ClaimCopyReservation;
}): Promise<{sourceId:string;copyId:string;sha256:string;size:number}>;

export function privateDestination(request:DriveRequest,folderId:string):Promise<void>;

export function inspectBackupCopy(input:{request:DriveRequest;sourceId:string;folderId:string;backupsFolderId:string;workspaceId:string}):Promise<'verified'|'pending'>;
