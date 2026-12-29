// Dedicated consented institutional Drive folder. Signers never receive the OAuth token
// or direct Drive permissions: authenticated, read-only proxy checks every request.
import {randomUUID} from 'node:crypto';
import {requireFiscal} from '../consulta-drive/fiscalFirestore';
import {HGESM_SECTOR_EMAIL} from '../../hgesmWorkspace';
import {pdfHash} from './pdf';

export type DriveRef={id:string;sha256:string;size:number;key:string};
const host='https://www.googleapis.com';
const driveRoot=host+'/drive/v3/files';
const fileLimit=20*1024*1024; // individual PDF memory/HTTP bound, not a lot-size limit
const validId=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(s);
function env(name:string){const value=process.env['EMPROVEX_RECEIPT_DRIVE_'+name];requireFiscal(value,503,'Drive privado de comissões ainda não configurado.');return value;}
export function ownerOnly(permissions:any[]) {
 return Array.isArray(permissions)&&permissions.length===1&&permissions[0]?.type==='user'&&permissions[0]?.role==='owner'&&permissions[0]?.deleted!==true&&permissions[0]?.emailAddress?.toLowerCase()===HGESM_SECTOR_EMAIL;
}
export async function receiptDrive(){
 const folder=env('FOLDER_ID');requireFiscal(validId(folder),503,'Pasta de comissões inválida.');
 const response=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:env('CLIENT_ID'),client_secret:env('CLIENT_SECRET'),refresh_token:env('REFRESH_TOKEN'),grant_type:'refresh_token'}),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
 requireFiscal(response.ok,503,'Autorização do Drive de comissões indisponível.');
 const grant=await response.json(),token=grant.access_token;requireFiscal(typeof token==='string'&&token.length>10&&(!grant.scope||grant.scope==='https://www.googleapis.com/auth/drive.file'),503,'Token ou escopo Drive indisponível.');
 const request=async(url:string,init:RequestInit={})=>{
   const u=new URL(url);requireFiscal(u.origin===host&&(u.pathname.startsWith('/drive/v3/')||u.pathname.startsWith('/upload/drive/v3/')),403,'Destino Drive inválido.');
   return fetch(url,{...init,headers:{...init.headers,Authorization:'Bearer '+token},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});
 };
 async function metadata(id:string,allowTrashed=false){
   requireFiscal(validId(id),422,'Identificador Drive inválido.');
   // Metadata and ACL are independent, read-only checks; neither is skipped.
   const [r,p]=await Promise.all([
    request(driveRoot+'/'+id+'?fields=id,mimeType,trashed,parents,size,appProperties,owners(emailAddress)'),
    request(driveRoot+'/'+id+'/permissions?fields=nextPageToken,permissions(type,role,emailAddress,deleted)&pageSize=100')
   ]);
   requireFiscal(r.ok,503,'Arquivo Drive indisponível.');
   const m=await r.json();
   requireFiscal(p.ok,503,'Permissões Drive indisponíveis.');
   const acl=await p.json();
   requireFiscal(!acl.nextPageToken&&ownerOnly(acl.permissions)&&(m.trashed===false||allowTrashed&&m.trashed===true)&&m.owners?.length===1&&m.owners[0]?.emailAddress?.toLowerCase()===HGESM_SECTOR_EMAIL,409,'Drive de comissões não é privado.');
   return m;
 }
 const [about,f]=await Promise.all([request(host+'/drive/v3/about?fields=user(emailAddress)'),metadata(folder)]);
 requireFiscal(about.ok&&(await about.json()).user?.emailAddress?.toLowerCase()===HGESM_SECTOR_EMAIL,403,'Conta institucional do Drive divergente.');
 requireFiscal(f.mimeType==='application/vnd.google-apps.folder',409,'Pasta privada de comissões inválida.');
 async function read(ref:DriveRef){
   requireFiscal(validId(ref.id)&&/^[a-f0-9]{64}$/.test(ref.sha256)&&Number.isInteger(ref.size)&&ref.size>5&&ref.size<=fileLimit,409,'Referência do PDF inválida.');
   const m=await metadata(ref.id);
   requireFiscal(m.mimeType==='application/pdf'&&m.parents?.length===1&&m.parents[0]===folder&&m.appProperties?.receiptKey===ref.key&&m.appProperties?.sha256===ref.sha256&&Number(m.size)===ref.size,409,'PDF Drive fora do vínculo privado.');
   const r=await request(driveRoot+'/'+ref.id+'?alt=media');requireFiscal(r.ok,503,'PDF Drive indisponível.');
   const bytes=Buffer.from(await r.arrayBuffer());requireFiscal(bytes.length===ref.size&&pdfHash(bytes)===ref.sha256,409,'PDF Drive adulterado.');
   return bytes;
 }
 async function write(key:string,raw:Uint8Array):Promise<DriveRef>{
   requireFiscal(/^[a-f0-9]{64}$/.test(key)&&raw.length>5&&raw.length<=fileLimit&&Buffer.from(raw.subarray(0,5)).toString()==='%PDF-',422,'PDF fora do limite técnico individual.');
   const sha256=pdfHash(raw);
   // Idempotent recovery by content and logical key. No file is ever updated in place.
   const q=new URLSearchParams({q:"'"+folder+"' in parents and trashed = false and appProperties has { key='receiptKey' and value='"+key+"' } and appProperties has { key='sha256' and value='"+sha256+"' }",fields:'files(id),nextPageToken',pageSize:'100'});
   const found=await request(driveRoot+'?'+q);requireFiscal(found.ok,503,'Consulta Drive indisponível.');
   const data=await found.json();
   if(data.files?.length){const ref={id:data.files[0].id,sha256,size:raw.length,key};await read(ref);return ref;}
   const boundary='receipt_'+randomUUID();
   const meta={name:'EMPROVEX-'+key+'.pdf',mimeType:'application/pdf',parents:[folder],appProperties:{receiptKey:key,sha256}};
   const body=Buffer.concat([Buffer.from('--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(meta)+'\r\n--'+boundary+'\r\nContent-Type: application/pdf\r\n\r\n'),Buffer.from(raw),Buffer.from('\r\n--'+boundary+'--\r\n')]);
   const created=await request(host+'/upload/drive/v3/files?uploadType=multipart&fields=id',{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body:new Uint8Array(body)});
   requireFiscal(created.ok,503,'Não foi possível arquivar PDF privado no Drive.');
   const ref={id:(await created.json()).id,sha256,size:raw.length,key};await read(ref);return ref;
 }
 // Only explicitly cancelled preparation copies may reach this method; require
 // the same private institutional folder, immutable key/hash and recorded size.
 async function trash(ref:DriveRef){
   requireFiscal(validId(ref.id)&&/^[a-f0-9]{64}$/.test(ref.sha256)&&/^[a-f0-9]{64}$/.test(ref.key)&&Number.isSafeInteger(ref.size)&&ref.size>5,409,'Referência inválida para limpeza.');
   const check=(m:any)=>requireFiscal(m.mimeType==='application/pdf'&&m.parents?.length===1&&m.parents[0]===folder&&m.appProperties?.receiptKey===ref.key&&m.appProperties?.sha256===ref.sha256&&Number(m.size)===ref.size,409,'Cópia fora do vínculo privado.');
   const m=await metadata(ref.id,true);check(m);
   if(m.trashed===true)return;
   const result=await request(driveRoot+'/'+ref.id+'?fields=id,trashed',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({trashed:true})});
   requireFiscal(result.ok,503,'Não foi possível mover a cópia para a lixeira.');
   const latest=await metadata(ref.id,true);check(latest);requireFiscal(latest.trashed===true,503,'Limpeza não confirmada.');
 }
 return {read,write,trash};
}
