import {createHmac, timingSafeEqual} from 'node:crypto';
import {intakeManifestDigest} from './liveIntakePermit.mjs';

const fileId=/^[A-Za-z0-9_-]{1,100}$/;
const sha=/^[a-f0-9]{64}$/;
const ne=/^20\d{2}NE\d{1,6}$/i;
const stringMatch=(v,pattern)=>typeof v==='string'&&pattern.test(v);
const exactly=(v,names)=>!!(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===names.length&&names.every(k=>Object.hasOwn(v,k)));
const iso=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const privatePolicy=input=>exactly(input,['enabled','admission','cutoff','acceptancePackageIds','maxPerRun'])&&input.enabled===true&&input.admission==='private-drive'&&iso(input.cutoff)&&Array.isArray(input.acceptancePackageIds)&&input.acceptancePackageIds.length<=20&&input.acceptancePackageIds.every(v=>stringMatch(v,fileId))&&Number.isInteger(input.maxPerRun)&&input.maxPerRun>=1&&input.maxPerRun<=5;
export function automaticIntakePolicy(input) {
 if(privatePolicy(input))return input;
 return exactly(input,['enabled','key','maxPerRun'])&&input.enabled===true&&stringMatch(input.key,sha)&&
   Number.isInteger(input.maxPerRun)&&input.maxPerRun>=1&&input.maxPerRun<=5?input:null;
}
const signature=(key,packageId,envelope)=>createHmac('sha256',Buffer.from(key,'hex'))
 .update('EMPROVEX-AUTOMATIC-INVOICE-V1\n'+packageId+'\n'+intakeManifestDigest(envelope)).digest();
export function signAutomaticManifest({packageId,envelope,key}) {
 if(!stringMatch(packageId,fileId)||!stringMatch(key,sha))throw Error('Integração automática inválida.');
 return {...envelope,assinatura:signature(key,packageId,envelope).toString('hex')};
}
// The private-drive mode is only admitted by the server after the existing
// D4 service session has verified the institutional root and every package/file ACL.
// It must never be called from a public upload or browser request.
export function verifyPrivateDriveManifest(input,policy,packageId,scope,now=Date.now()) {
 if(!privatePolicy(policy)||!stringMatch(packageId,fileId)||
    !exactly(input,['version','id','workspace','ug','origem','operacao','source','parametros'])||input.version!==2||
    !stringMatch(input.id,fileId)||input.workspace!==scope.workspace||input.ug!==scope.ug||
    !['gmail','chat'].includes(input.origem)||!['cadastrar-nf-automaticamente','registrar-pendencia-fiscal'].includes(input.operacao))return null;
 const s=input.source;
 if(!exactly(s,['id','receivedAt'])||!stringMatch(s.id,input.origem==='gmail'?/^[a-f0-9]{16,32}$/i:fileId)||!iso(s.receivedAt)||Date.parse(s.receivedAt)>now)return null;
 // The institutional producer selects which emails to submit. The original
 // receivedAt remains mandatory provenance, never a lower-bound admission gate.
 // Keep legacy secret fields compatible; they do not authorize or reject a package.
 const p=input.parametros;
 if(input.operacao==='registrar-pendencia-fiscal')return exactly(p,['numero','motivo'])&&typeof p.numero==='string'&&/^\d{0,9}$/.test(p.numero)&&typeof p.motivo==='string'&&p.motivo.length>0&&p.motivo.length<=240?input:null;
 if(!exactly(p,['fileId','sha256','definitiveFileId','referenciasNe','notaPreparada'])||
    !stringMatch(p.fileId,fileId)||!stringMatch(p.definitiveFileId,fileId)||p.fileId===p.definitiveFileId||
    !stringMatch(p.sha256,sha)||!Array.isArray(p.referenciasNe)||p.referenciasNe.length>8||
    !p.referenciasNe.every(v=>stringMatch(v,ne))||p.notaPreparada?.versao!==2)return null;
 return input;
}
export function verifyAutomaticManifest(input,policy,packageId,scope) {
 if(!automaticIntakePolicy(policy)||policy.admission==='private-drive'||!stringMatch(packageId,fileId)||
    !exactly(input,['version','id','workspace','ug','origem','operacao','parametros','assinatura'])||input.version!==1||
    !stringMatch(input.id,fileId)||input.workspace!==scope.workspace||input.ug!==scope.ug||
    !['gmail','chat'].includes(input.origem)||input.operacao!=='cadastrar-nf-automaticamente'||!stringMatch(input.assinatura,sha))return null;
 const p=input.parametros;
 if(!exactly(p,['fileId','sha256','definitiveFileId','referenciasNe','notaPreparada'])||
    !stringMatch(p.fileId,fileId)||!stringMatch(p.definitiveFileId,fileId)||p.fileId===p.definitiveFileId||
    !stringMatch(p.sha256,sha)||!Array.isArray(p.referenciasNe)||p.referenciasNe.length>8||
    !p.referenciasNe.every(v=>stringMatch(v,ne))||p.notaPreparada?.versao!==2)return null;
 const {assinatura,...envelope}=input;
 return timingSafeEqual(Buffer.from(assinatura,'hex'),signature(policy.key,packageId,envelope))?envelope:null;
}
