import {normalizeInvoiceNumber,normalizeSupplierCnpj} from '../../invoiceIdentity';
import type {Data} from './fiscalFirestore';

export const legacyServiceReason='Ficha ou operação fiscal exige conferência.';
export const pendingIdentityReason='Outra pendência com identidade divergente ou ambígua exige revisão.';
export type RecoverySource={origin:'chat'|'gmail';references:string[];packageId?:string;fileId?:string};
const text=(v:unknown)=>typeof v==='string'?v.trim().replace(/\s+/g,' ').toUpperCase():'';
const decimal=(v:unknown)=>{const s=String(v);if(!/^\d{1,15}(?:\.\d{1,10})?$/.test(s))return null;const [a,b='']=s.split('.');return BigInt(a+b.padEnd(10,'0'));};
const eq=(a:unknown,b:unknown)=>decimal(a)!==null&&decimal(a)===decimal(b);
const absent=(v:unknown)=>v===undefined||v===null||v==='';
/** Only the same immutable private package, never a different note or human decision. */
export function recoverableServiceDraft(q:Data,source:RecoverySource,meta:Data,sha:string,definitiveFileId:string,ug:string){
 if(meta.serie!=='NFSE'||q.ug!==ug||q.state!=='revisão manual'||q.draft!==true||q.automaticException!==true||
    q.inputProvider!=='drive-private-package'||!source.packageId||!source.fileId||q.inputPackageId!==source.packageId||
    q.inputFileId!==source.fileId||q.inputSha!==sha||q.definitiveFileId!==definitiveFileId||
    q.origin!==source.origin+'-pdf'||q.reason||q.lastCorrection||q.reopenedBy||q.previousRejection||
    ![legacyServiceReason,pendingIdentityReason].includes(q.automaticReason)||source.references.length!==1||
    JSON.stringify(q.provenance?.referenciasNe)!==JSON.stringify(source.references))return false;
 const old=q.metadata||{};
 if(old.reviewed===true||old.seriesVerified===true||
    normalizeInvoiceNumber(old.numero)!==normalizeInvoiceNumber(meta.numero)||
    ![undefined,null,'','NFSE'].includes(old.serie)||
    ![undefined,null,'','revisar','servico-indicado'].includes(old.operacaoLeitura))return false;
 for(const k of ['emitente','destinatario'])if(!absent(old[k])&&normalizeSupplierCnpj(old[k])!==normalizeSupplierCnpj(meta[k]))return false;
 if(!absent(old.data)&&old.data!==meta.data||!absent(old.total)&&!eq(old.total,meta.total))return false;
 const lines=old.itens;
 if(!absent(lines)&&(!Array.isArray(lines)||lines.length>1))return false;
 if(Array.isArray(lines)&&lines.length){
  const a=lines[0],b=meta.itens?.[0];
  if(!a||!b||!Array.isArray(meta.itens)||meta.itens.length!==1||a.itemId&&a.itemId!==b.itemId||
    !absent(a.description)&&text(a.description)!==text(b.description)||
    !absent(a.unit)&&text(a.unit)!==text(b.unit)||
    !absent(a.quantity)&&!eq(a.quantity,b.quantity)||!absent(a.price)&&!eq(a.price,b.price))return false;
 }
 return true;
}
