// Verify the actual ACL, including paginated responses. No permission grants.
import {D4_DRIVE_ACCOUNT,D4_OWNER} from './d4ServiceIdentity.mjs';
import {FiscalError,requireFiscal} from './fiscalFirestore';
type DriveRequest=(url:string,init?:RequestInit)=>Promise<Response>;
const root='https://www.googleapis.com/drive/v3/files/';
type Permission={type?:string;role?:string;emailAddress?:string;deleted?:boolean};
export function exactPrivateAcl(rows:unknown):boolean {
 if(!Array.isArray(rows)||rows.length!==2)return false;
 const expected=new Map([[D4_OWNER,'owner'],[D4_DRIVE_ACCOUNT,'writer']]);
 return rows.every((p:Permission)=>{
  const email=typeof p?.emailAddress==='string'?p.emailAddress.toLowerCase():'';
  if(p?.type!=='user'||p.deleted===true||!expected.has(email)||expected.get(email)!==p.role)return false;
  expected.delete(email);return true;
 })&&expected.size===0;
}
export async function privatePdfAcl(drive:DriveRequest,id:string,embedded:unknown){
 // files.get includes the full permissions only when the caller can share.
 // The list endpoint is authoritative if that projection is absent.
 if(exactPrivateAcl(embedded))return;
 // A visible public/group/third-party grant is never ignored.
 if(Array.isArray(embedded))requireFiscal(embedded.every((p:Permission)=>p?.type==='user'&&
   (p.emailAddress===undefined||[D4_OWNER,D4_DRIVE_ACCOUNT].includes(p.emailAddress.toLowerCase()))&&p.deleted!==true),
   409,'PDF definitivo: acesso privado divergente.');
 const rows:Permission[]=[];let pageToken='';const seen=new Set<string>();
 do{
  const q=new URLSearchParams({fields:'nextPageToken,permissions(type,role,emailAddress,deleted)',pageSize:'100'});
  if(pageToken)q.set('pageToken',pageToken);
  const response=await drive(root+encodeURIComponent(id)+'/permissions?'+q);
  requireFiscal(response.ok,503,'PDF definitivo: não foi possível conferir permissões.');
  const data=await response.json();
  requireFiscal(Array.isArray(data.permissions),503,'PDF definitivo: lista de permissões indisponível.');
  rows.push(...data.permissions);
  requireFiscal(rows.length<=2,409,'PDF definitivo: acesso privado divergente.');
  pageToken=data.nextPageToken||'';
  requireFiscal(!pageToken||typeof pageToken==='string'&&!seen.has(pageToken)&&seen.size<5,503,'PDF definitivo: paginação inválida.');
  if(pageToken)seen.add(pageToken);
 }while(pageToken);
 requireFiscal(exactPrivateAcl(rows),409,'PDF definitivo: acesso privado divergente.');
}

// A file shared individually can be readable while files.get omits its parent.
// Prove membership via a provider-side query; never accept an absent parent
// merely because the producer supplied an ID or because the bytes match.
export async function proveFiscalParent(drive:DriveRequest,id:string,folder:string,meta:{name?:unknown;parents?:unknown}):Promise<string[]>{
 const validId=/^[A-Za-z0-9_-]{1,200}$/;
 requireFiscal(validId.test(id)&&validId.test(folder),409,'PDF definitivo: referência de pasta inválida.');
 if(Array.isArray(meta.parents)&&meta.parents.length>0){
  requireFiscal(meta.parents.length===1&&meta.parents[0]===folder,409,'PDF definitivo: pasta fiscal divergente.');
  return [folder];
 }
 requireFiscal(meta.parents===undefined||meta.parents===null||Array.isArray(meta.parents),409,'PDF definitivo: metadados da pasta inválidos.');
 // Query only the exact name in the configured folder, not unrelated documents.
 const name=meta.name;
 requireFiscal(typeof name==='string'&&name.length>0&&name.length<=1024,409,'PDF definitivo: nome indisponível para conferir a pasta.');
 const quote=(value:string)=>value.replace(/\\/g,'\\\\').replace(/'/g,"\\'");
 const q=new URLSearchParams({q:"'"+folder+"' in parents and trashed = false and mimeType = 'application/pdf' and name = '"+quote(name)+"'",fields:'nextPageToken,incompleteSearch,files(id,parents)',spaces:'drive',corpora:'user',pageSize:'100'});
 const seen=new Set<string>();
 do{
  const response=await drive(root.slice(0,-1)+'?'+q.toString());
  requireFiscal(response.ok, response.status===403||response.status===404?409:503,'PDF definitivo: não foi possível consultar a pasta fiscal com a conta de serviço.');
  const data=await response.json();
  requireFiscal(Array.isArray(data.files)&&data.incompleteSearch!==true,503,'PDF definitivo: consulta da pasta incompleta.');
  const found=data.files.find((f:{id?:string})=>f.id===id);
  if(found){
   requireFiscal(found.parents===undefined||found.parents===null||Array.isArray(found.parents)&&(found.parents.length===0||found.parents.length===1&&found.parents[0]===folder),409,'PDF definitivo: pasta fiscal divergente.');
   return [folder];
  }
  const next=data.nextPageToken;
  if(!next)break;
  requireFiscal(typeof next==='string'&&!seen.has(next)&&seen.size<5,503,'PDF definitivo: paginação da pasta inválida.');
  seen.add(next);q.set('pageToken',next);
 }while(true);
 throw new FiscalError(409,'PDF definitivo: pasta fiscal não visível à conta de serviço; conferir acesso de leitura à pasta.');
}
