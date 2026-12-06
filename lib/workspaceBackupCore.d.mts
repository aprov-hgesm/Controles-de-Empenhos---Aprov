export function stableStringify(value:unknown):string;
export function sha256Text(value:string):Promise<string>;
export function gzipText(value:string):Promise<Blob>;
export function blobToText(blob:Blob):Promise<string>;
export function assembleBackupPayload<N extends string,D,F extends string,V extends number>(input:{
 user:{uid:string;email:string|null};context:{workspaceId:string;ug:string|null;email:string};
 collectionNames:readonly N[];readCollection:(name:N)=>Promise<D[]>;readSettings:()=>Promise<D[]>;
 createdAt?:string;format:F;schemaVersion:V;
}):Promise<{format:F;schemaVersion:V;createdAt:string;appVersion:'commercial-readiness-v1';workspace:{id:string;ug:string;accountEmail:string};createdBy:{uid:string;email:string};collections:Record<N,D[]>;settings:D[];statistics:{recordCount:number;collectionCounts:Record<string,number>;pdfBytesIncluded:false}}>;
export function envelopeForPayload<P>(payload:P):Promise<{payload:P;integrity:{algorithm:'SHA-256';sha256:string}}>;
