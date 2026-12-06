export const DRIVE_SCOPE:string;
export type OfflineConfig={clientId:string;clientSecret:string;origin:string;oauthMode:string;uid:string;workspace:string;ug:string};
export function validateConfig(c:OfflineConfig):OfflineConfig;
export function exchangeCode(config:OfflineConfig,code:string,fetcher?:typeof fetch):Promise<{refreshToken:string;scope:string}>;
export function renewGrant(config:OfflineConfig,grant:unknown,fetcher?:typeof fetch):Promise<string>;
export function secretStore(input:{project:string;request:(url:string,init:RequestInit)=>Promise<Response>}):{add:(grant:unknown)=>Promise<string>;read:(version:string)=>Promise<unknown>};
