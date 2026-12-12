// Verify the actual ACL, including paginated responses. No permission grants.
import {D4_DRIVE_ACCOUNT,D4_OWNER} from './d4ServiceIdentity.mjs';
import {requireFiscal} from './fiscalFirestore';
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
