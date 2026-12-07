// Pure checks shared by the server and the offline contract tests.
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v);
export function validateD4Config(v){
 const keys=['Entrada','Pendentes','Concluídas'];
 return !!(v?.enabled===true&&typeof v.clientId==='string'&&v.clientId.endsWith('.apps.googleusercontent.com')&&typeof v.clientSecret==='string'&&v.clientSecret.length>=8&&['production','internal'].includes(v.oauthMode)&&/^\d{10,30}$/.test(v.schedulerSubject)&&id(v.rootId)&&v.folders&&Object.keys(v.folders).length===3&&keys.every(k=>id(v.folders[k]))&&new Set([v.rootId,...keys.map(k=>v.folders[k])]).size===4&&id(v.probe?.id)&&!([v.rootId,...keys.map(k=>v.folders[k])].includes(v.probe.id))&&/^[a-f0-9]{64}$/.test(v.probe.sha256)&&id(v.pilot?.packageId)&&id(v.pilot?.fileId)&&new Set([v.rootId,...keys.map(k=>v.folders[k]),v.probe.id,v.pilot.packageId,v.pilot.fileId]).size===7&&/^[a-f0-9]{64}$/.test(v.pilot.sha256));
}
export function validServiceMode(v){return validateD4Config(v)&&v.accessMode==='service-account-v1';}
export function validSchedulerClaims(claims,email,subject){return claims?.email===email&&claims.email_verified===true&&claims.sub===subject;}
export function cursorBatch(ids,cursor,limit=5){
 if(!Array.isArray(ids)||ids.some(x=>!id(x))||!Number.isInteger(limit)||limit<1||limit>30)throw Error('Lista inválida');
 const sorted=[...new Set(ids)].sort(),start=sorted.findIndex(x=>x>cursor);
 const i=start<0?0:start;
 return [...sorted.slice(i),...sorted.slice(0,i)].slice(0,limit);
}

export function validTransportPilot(raw,pilot,workspace,ug){
 const p=raw?.parametros;
 return raw?.version===1&&raw.id==='D4-HOMOLOGACAO-001'&&raw.workspace===workspace&&raw.ug===ug&&raw.origem==='gmail'&&raw.operacao==='testar-transporte'&&p&&Object.keys(p).length===2&&p.fileId===pilot.fileId&&p.sha256===pilot.sha256;
}

// Publishing a connection/pilot must never implicitly enable financial processing.
export function d4PilotEnabled(env){return env.PRISMA_D4_ENABLED==='1'&&env.K_SERVICE==='emprovex-cloudrun-candidate'&&!!env.K_REVISION&&env.PRISMA_FISCAL_EMULATOR!=='1';}
export function d4OperationalEnabled(env){return d4PilotEnabled(env)&&env.PRISMA_D4_OPERATIONAL==='1'&&env.PRISMA_FISCAL_CONFIRMATION==='1'&&env.PRISMA_PAINEL_ATIVO==='1';}

// Read-only business pilot: never enables the existing confirmation gate.
export function d4PreviewEnabled(env){return d4PilotEnabled(env)&&env.PRISMA_D4_PREVIEW==='1'&&env.PRISMA_D4_OPERATIONAL==='0'&&env.PRISMA_FISCAL_CONFIRMATION!=='1';}
