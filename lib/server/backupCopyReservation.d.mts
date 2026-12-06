export function validDriveId(value:unknown): value is string;
export function validDigest(value:unknown): value is string;
export function claimBackupCopyReservation(input:{
  request:(url:string,init:RequestInit)=>Promise<Response>; collectionUrl:string;
  sourceId:string;sha256:string;candidateId?:string;uid:string;folderId:string;workspaceId:string;
}):Promise<string|null>;
