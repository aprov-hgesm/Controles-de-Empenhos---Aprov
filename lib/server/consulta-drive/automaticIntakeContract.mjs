import {createHmac, timingSafeEqual} from 'node:crypto';
import {intakeManifestDigest} from './liveIntakePermit.mjs';

const fileId=/^[A-Za-z0-9_-]{1,100}$/;
const sha=/^[a-f0-9]{64}$/;
const ne=/^20\d{2}NE\d{1,6}$/i;
const stringMatch=(v,pattern)=>typeof v==='string'&&pattern.test(v);
const exactly=(v,names)=>!!(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===names.length&&names.every(k=>Object.hasOwn(v,k)));
export function automaticIntakePolicy(input) {
 return exactly(input,['enabled','key','maxPerRun'])&&input.enabled===true&&stringMatch(input.key,sha)&&
   Number.isInteger(input.maxPerRun)&&input.maxPerRun>=1&&input.maxPerRun<=5?input:null;
}
const signature=(key,packageId,envelope)=>createHmac('sha256',Buffer.from(key,'hex'))
 .update('EMPROVEX-AUTOMATIC-INVOICE-V1\n'+packageId+'\n'+intakeManifestDigest(envelope)).digest();
export function signAutomaticManifest({packageId,envelope,key}) {
 if(!stringMatch(packageId,fileId)||!stringMatch(key,sha))throw Error('Integração automática inválida.');
 return {...envelope,assinatura:signature(key,packageId,envelope).toString('hex')};
}
export function verifyAutomaticManifest(input,policy,packageId,scope) {
 if(!automaticIntakePolicy(policy)||!stringMatch(packageId,fileId)||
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
