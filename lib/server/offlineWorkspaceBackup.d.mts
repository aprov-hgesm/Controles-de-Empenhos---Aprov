type Scope={workspace:string;ug:string;email:string;uid:string;rootId:string;folderId:string;grantVersion?:string};
type Requester=(path:string,init?:RequestInit,allowed?:number[])=>Promise<Response>;
export type CalendarArchiveRow={id:string;data:Record<string,any>;readiness:{at:string;basis:string};history:{id:string;data:Record<string,any>}[]};
type Store={readCalendar:()=>Promise<CalendarArchiveRow[]>;calendarPlan:(rows:CalendarArchiveRow[])=>Promise<{backup:number;existing:number;missing:number}>;restoreCalendar:(rows:CalendarArchiveRow[])=>Promise<{restored:number;skipped:number}>;read:(path:string)=>Promise<{data:Record<string,any>;updateTime:string}|null>;cas:(path:string,value:Record<string,any>,previous:{data:Record<string,any>;updateTime:string}|null)=>Promise<boolean>;authorize:()=>Promise<void>};
export const COLLECTIONS:readonly string[];
export const SETTINGS:readonly string[];
export function localDay(date?:Date):string;
export function scheduledWindow(date?:Date):boolean;
export function decodeBackupField(value:unknown):unknown;
export function createStore(input:{request:(url:string,init:RequestInit)=>Promise<Response>;root:string;documentPrefix:string;workspace:string;ug:string;email:string;uid:string}):Store;
export function verifyFolders(request:Requester,scope:Scope):Promise<string>;
export function runOfflineBackup(input:{store:Store;request:Requester;scope:Scope;day:string;deadline?:number}):Promise<{state:'success';sourceId:string;copyId:string;replayed:boolean}>;

export function readCalendarBackupSource(request:Requester,scope:Scope,fileId:string,expectedSha256:string):Promise<CalendarArchiveRow[]>;
