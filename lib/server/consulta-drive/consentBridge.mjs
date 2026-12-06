// The app reads status through IAP, using a dedicated status-only service identity.
import {getCloudRunAccessToken} from '../cloudRunServiceIdentity.mjs';
import {SOURCE,WORKSPACE,UG,CONSENT,dedicatedOrigin,enabled} from './realContract.mjs';
export const statusReader='emprovex-dh-status@gen-lang-client-0982077967.iam.gserviceaccount.com';
export function approvedOrigin(env){
  if(env.PRISMA_CONSOLIDADO_SERVICE_APPROVED!=='1'||typeof env.PRISMA_CONSOLIDADO_PROJECT_NUMBER!=='string'||!/^\d{1,20}$/.test(env.PRISMA_CONSOLIDADO_PROJECT_NUMBER))return null;
  if(env.PRISMA_CONSOLIDADO_SOURCE===SOURCE)return enabled(env)?dedicatedOrigin(env,CONSENT,'PRISMA_CONSOLIDADO_CONSENT_ORIGIN'):null;
  const exact='https://emprovex-drive-homolog-consent-'+env.PRISMA_CONSOLIDADO_PROJECT_NUMBER+'.southamerica-east1.run.app';
  // Copy the exact verified deployment URL into server config; never derive a link from user input.
  return env.PRISMA_CONSOLIDADO_CONSENT_ORIGIN===exact?exact:null;
}
export async function readConsentService({env,origin,founder,fetcher=fetch,tokenProvider=getCloudRunAccessToken,now=Date.now}){
  if(!origin||approvedOrigin(env)!==origin)return null;
  const endpoint=origin+'/consent/status',iat=Math.floor(now()/1000);
  const token=await tokenProvider({env});
  const signed=await fetcher('https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/'+statusReader+':signJwt',{
    method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000),
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({payload:JSON.stringify({iss:statusReader,sub:statusReader,aud:endpoint,iat,exp:iat+120})}),
  });
  if(!signed.ok)return null;
  const {signedJwt}=await signed.json();
  if(typeof signedJwt!=='string'||signedJwt.length>16000||!/^[-\w]+\.[-\w]+\.[-\w]+$/.test(signedJwt))return null;
  const r=await fetcher(endpoint,{method:'GET',redirect:'error',cache:'no-store',headers:{Authorization:'Bearer '+signedJwt,Accept:'application/json'},signal:AbortSignal.timeout(20000)});
  if(!r.ok||!r.headers.get('content-type')?.includes('application/json'))return null;
  const v=await r.json();
  const real=env.PRISMA_CONSOLIDADO_SOURCE===SOURCE;
  if(v?.schemaVersion!==1||v.source!==(real?SOURCE:'synthetic-only')||v.founder!==founder||v.workspace!==(real?WORKSPACE:'emprovex-drive-homolog')||v.ug!==(real?UG:'000001')||
    v.callback!==origin+'/consent/callback'||v.scheduleEnabled!==false||
    !['authorization-pending','authorized','needs-reconnect'].includes(v.state)||!['testing','production','internal'].includes(v.oauthMode))return null;
  return {state:v.state,oauthMode:v.oauthMode};
}
