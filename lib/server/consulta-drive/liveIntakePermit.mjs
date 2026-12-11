import {createHash} from 'node:crypto';

const id = /^[A-Za-z0-9_-]{1,100}$/;
const sha = /^[a-f0-9]{64}$/;
const ne = /^20\d{2}NE\d{1,6}$/;
const keys = (v, list) => v && typeof v === 'object' && !Array.isArray(v) &&
 Object.keys(v).length === list.length && list.every(k => Object.hasOwn(v,k));
const match = (v, pattern) => typeof v === 'string' && pattern.test(v);
function canonical(value) {
 if (value === null || ['string','boolean','number'].includes(typeof value)) return JSON.stringify(value);
 if (Array.isArray(value)) return '['+value.map(canonical).join(',')+']';
 if (typeof value === 'object') return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
 throw new Error('Manifesto não serializável.');
}
export function intakeManifestDigest(value) {
 return createHash('sha256').update(canonical(value)).digest('hex');
}
export function readLivePermit(value, now = Date.now()) {
 if (!keys(value,['packageId','manifestSha256','definitiveFileId','expiresAt']) ||
     !match(value.packageId,id) || !match(value.manifestSha256,sha) || !match(value.definitiveFileId,id) ||
     typeof value.expiresAt !== 'string' || !Number.isFinite(Date.parse(value.expiresAt)) ||
     Date.parse(value.expiresAt) <= now || Date.parse(value.expiresAt) > now+86400000) return null;
 return value;
}
export function authorizedLiveManifest(value, permit, scope) {
 if (!keys(value,['version','id','workspace','ug','origem','operacao','parametros']) || value.version !== 1 ||
     !match(value.id,id) || value.workspace !== scope.workspace || value.ug !== scope.ug ||
     value.origem !== 'gmail' || value.operacao !== 'confirmar-entrada-fiscal') return null;
 const p=value.parametros;
 if (!keys(p,['fileId','sha256','empenho','notaPreparada']) || !match(p.fileId,id) ||
     p.fileId===permit.definitiveFileId || !match(p.sha256,sha) || !match(p.empenho,ne) ||
     p.notaPreparada?.versao !== 2 || intakeManifestDigest(value)!==permit.manifestSha256) return null;
 return value;
}
