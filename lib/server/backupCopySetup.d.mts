type SetupStore=(url:string,init:RequestInit)=>Promise<Response>;
type DriveRequest=(path:string,init?:RequestInit,allowedStatuses?:number[])=>Promise<Response>;
type ConfigInput={store:SetupStore;settingsUrl:string;uid:string;workspaceId:string};
export function readBackupCopySetup(input:ConfigInput):Promise<{folderId:string;create:boolean;ready:boolean}|null>;
export function ensureBackupCopySetup(input:ConfigInput&{request:DriveRequest;email:string}):Promise<string>;
