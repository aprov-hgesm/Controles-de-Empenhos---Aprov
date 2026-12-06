// Fixed Aprov deployment boundary; no caller-selected workspace, UG, database or destination.
export const PROJECT='gen-lang-client-0982077967',PROJECT_NUMBER='943599311487',REGION='southamerica-east1';
export const WORKSPACE='hgesm-aprov',UG='160416',SOURCE='aprov-readonly';
export const PUBLISHER='emprovex-drive-aprov-publisher',CONSENT='emprovex-drive-aprov-consent';
export const PUBLISHER_EMAIL='emprovex-dh-publisher@'+PROJECT+'.iam.gserviceaccount.com';
export const sourcePath='/api/admin/consulta-drive/consolidado-source',manualPath='/api/admin/consulta-drive/consolidado-manual';
export const requestIdPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export function dedicatedOrigin(env,name,key){
 const exact='https://'+name+'-'+PROJECT_NUMBER+'.'+REGION+'.run.app';
 return env.PRISMA_CONSOLIDADO_PROJECT_NUMBER===PROJECT_NUMBER&&env[key]===exact?exact:null;
}
export function appOrigin(env){
 const value=env.PRISMA_CONSOLIDADO_APP_ORIGIN;
 return typeof value==='string'&&/^https:\/\/[a-z][a-z0-9-]{1,62}-943599311487\.southamerica-east1\.run\.app$/.test(value)&&!value.includes('emprovex-drive-')?value:null;
}
export function enabled(env){
 return env.PRISMA_CONSOLIDADO_REAL==='1'&&env.PRISMA_CONSOLIDADO_SOURCE===SOURCE&&env.PRISMA_WORKSPACE===WORKSPACE&&env.PRISMA_UG===UG&&typeof env.PRISMA_FUNDADOR_UID==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(env.PRISMA_FUNDADOR_UID);
}
export function localDay(ms=Date.now()){
 return new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(ms));
}
export async function identityToken(audience,{env=process.env,fetcher=fetch}={}){
 if(!env.K_SERVICE||!env.K_REVISION)throw Error('IDENTIDADE_INDISPONIVEL');
 const r=await fetcher('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?'+new URLSearchParams({audience,format:'full'}),{headers:{'Metadata-Flavor':'Google'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)});
 if(!r.ok)throw Error('IDENTIDADE_INDISPONIVEL');
 const token=await r.text();if(token.length>16000||!/^[-\w]+\.[-\w]+\.[-\w]+$/.test(token))throw Error('IDENTIDADE_INDISPONIVEL');
 return token;
}
