// IAP-authenticated consent-only service. Publisher remains a separate private IAM service.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {createHash,randomBytes,randomUUID,verify} from 'node:crypto';
import {begin,finish} from './consent.mjs';
import {checked,connect,JobError} from './drive.mjs';
import {openJournal} from './server.mjs';
import {getCloudRunAccessToken,isCloudRunRuntime} from '../../lib/server/cloudRunServiceIdentity.mjs';
import {pilotScope,validBucket,PILOT_PROJECT,validatePilotGrant} from './pilot.mjs';
import {approvedOrigin,statusReader} from '../../lib/server/consulta-drive/consentBridge.mjs';
const digest=v=>createHash('sha256').update(v).digest('hex');
const statePattern=/^[A-Za-z0-9_-]{43}$/;
const cookieName='__Host-emprovex-consent';
const headers={'Cache-Control':'no-store, private','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'",'Content-Type':'text/plain; charset=utf-8'};
function safeResponse(res,status,body='',extra={}){res.writeHead(status,{...headers,...extra});res.end(body);}
function validHttps(value){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname==='/consent/callback';}catch{return false;}}
const syntheticProfile={source:'synthetic-only',service:'emprovex-drive-homolog-consent',grantSecret:'projects/'+PILOT_PROJECT+'/secrets/emprovex-drive-homolog-grant',validBucket,scope:pilotScope,validateGrant:validatePilotGrant};
export function validateConfig(c,env=process.env,profile=syntheticProfile){
 const scope=profile.scope(env);
 checked(env.PRISMA_CONSENT_ENABLED==='1'&&c?.schemaVersion===1&&c.source===profile.source&&
   Object.keys(c.scope||{}).length===3&&Object.entries(scope).every(([k,v])=>c.scope?.[k]===v)&&
   typeof c.accountEmail==='string'&&c.accountEmail===env.PRISMA_DRIVE_ACCOUNT_EMAIL?.trim().toLowerCase()&&c.accountEmail.includes('@')&&
   typeof c.iapAudience==='string'&&new RegExp('^/projects/\\d+/locations/southamerica-east1/services/'+profile.service+'$').test(c.iapAudience)&&
   validHttps(c.redirectUri)&&
   typeof c.clientId==='string'&&c.clientId.endsWith('.apps.googleusercontent.com')&&typeof c.clientSecret==='string'&&c.clientSecret.length>0&&
   ['testing','production','internal'].includes(c.oauthMode)&&
   profile.validBucket(c.consentBucket)&&profile.validBucket(c.journalBucket)&&c.consentBucket!==c.journalBucket&&
   c.grantSecret===profile.grantSecret,'CONFIG_CONSENTIMENTO_INVALIDA');
 return c;
}
export async function verifyIapAssertion(assertion,config,{fetcher=fetch,now=Date.now}={}){
 checked(typeof assertion==='string'&&assertion.length<=16000,'IDENTIDADE_NEGADA');
 const parts=assertion.split('.');
 checked(parts.length===3&&parts.every(v=>/^[A-Za-z0-9_-]+$/.test(v)),'IDENTIDADE_NEGADA');
 const h=JSON.parse(Buffer.from(parts[0],'base64url').toString()),p=JSON.parse(Buffer.from(parts[1],'base64url').toString());
 const seconds=now()/1000;
 checked(h.alg==='ES256'&&typeof h.kid==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(h.kid)&&p.iss==='https://cloud.google.com/iap'&&
   p.aud===config.iapAudience&&Number.isFinite(p.iat)&&Number.isFinite(p.exp)&&p.iat<=seconds+30&&p.exp>seconds-30&&p.exp>p.iat&&p.exp-p.iat<=660&&
   typeof p.sub==='string'&&p.sub.length>0&&p.sub.length<=200&&p.email===config.accountEmail,'IDENTIDADE_NEGADA');
 const keyResponse=await fetcher('https://www.gstatic.com/iap/verify/public_key',{redirect:'error',signal:AbortSignal.timeout(5000)});
 checked(keyResponse.ok,'IDENTIDADE_NEGADA');
 const keys=await keyResponse.json(),key=Object.hasOwn(keys,h.kid)?keys[h.kid]:null;
 const sig=Buffer.from(parts[2],'base64url');
 checked(typeof key==='string'&&sig.length===64&&verify('sha256',Buffer.from(parts[0]+'.'+parts[1]),{key,dsaEncoding:'ieee-p1363'},sig),'IDENTIDADE_NEGADA');
 return {uid:config.scope.founder,subject:p.sub,email:p.email};
}
function browserCookie(req){
 const matches=String(req.headers.cookie||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(cookieName+'='));
 return matches.length===1?matches[0].slice(cookieName.length+1):'';
}
const setCookie=(value,age)=>cookieName+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+age;
export async function saveGrant(config,grant,{fetcher=fetch,tokenProvider=getCloudRunAccessToken}={}){
 const token=await tokenProvider();
 const response=await fetcher('https://secretmanager.googleapis.com/v1/'+config.grantSecret+':addVersion',{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
   headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
   body:JSON.stringify({payload:{data:Buffer.from(JSON.stringify(grant)).toString('base64')}})
 });
 checked(response.ok,'ARMAZENAMENTO_INDISPONIVEL');
}
// Secret metadata and grant are read only by the dedicated consent identity.
export async function readStoredGrant(config,{fetcher=fetch,tokenProvider=getCloudRunAccessToken}={}){
 const token=await tokenProvider(),url='https://secretmanager.googleapis.com/v1/'+config.grantSecret;
 const opts={headers:{Authorization:'Bearer '+token},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)};
 const meta=await fetcher(url,opts);
 checked(meta.ok&&(await meta.json()).name===config.grantSecret,'ARMAZENAMENTO_INDISPONIVEL');
 const r=await fetcher(url+'/versions/latest:access',{...opts,signal:AbortSignal.timeout(5000)});
 if(r.status===404)return null;
 checked(r.ok,'ARMAZENAMENTO_INDISPONIVEL');
 const data=(await r.json()).payload?.data;
 checked(typeof data==='string'&&data.length>0&&data.length<64000,'CONCESSAO_PILOTO_INVALIDA');
 return JSON.parse(Buffer.from(data,'base64').toString('utf8'));
}
async function readProtectedStatus(c,env,{readGrant,journal,openDrive,profile}){
 const origin=approvedOrigin(env);
 checked(origin&&c.redirectUri===origin+'/consent/callback'&&
   c.iapAudience==='/projects/'+env.PRISMA_CONSOLIDADO_PROJECT_NUMBER+'/locations/southamerica-east1/services/'+profile.service,'CONFIG_CONSENTIMENTO_INVALIDA');
 const binding=digest(JSON.stringify([c.scope.founder,c.scope.workspace,c.scope.ug]));
 const storage=await journal(c.consentBucket);
 const reservation=await storage.read('consent/folder/'+binding);
 const grant=await readGrant(c);
 let state='authorization-pending';
 if(grant!==null){
   const valid=profile.validateGrant(grant,{...env,PRISMA_PUBLISHER_JOURNAL_BUCKET:c.journalBucket});
   checked(valid.scope.output===reservation?.output&&valid.oauth.client_id===c.clientId&&valid.oauth.client_secret===c.clientSecret&&valid.oauthMode===c.oauthMode,'CONCESSAO_PILOTO_INVALIDA');
   try{
     const drive=await openDrive(valid.oauth);
     checked(await drive.accountEmail()===c.accountEmail,'CONTA_DRIVE_DIVERGENTE');
     await drive.folder(valid.scope.output,'Consulta',binding);
     state='authorized';
   }catch(e){
     if(!(e instanceof JobError)||!['CONSENTIMENTO_REVOGADO_OU_EXPIRADO','CONSENTIMENTO_INVALIDO'].includes(e.message))throw e;
     state='needs-reconnect';
   }
 }
 return {schemaVersion:1,source:profile.source,founder:c.scope.founder,workspace:c.scope.workspace,ug:c.scope.ug,callback:c.redirectUri,state,oauthMode:c.oauthMode,scheduleEnabled:false};
}
// Server-side, durable state with atomic one-time claim (GCS generation precondition).
export function consentService({env=process.env,loadConfig=async()=>JSON.parse(await readFile('/secrets/prisma/pilot-config.json','utf8')),
  identify=verifyIapAssertion,journal=openJournal,openDrive=connect,exchange=fetch,store=saveGrant,readGrant=readStoredGrant,now=Date.now,profile=syntheticProfile}={}){
 return createServer(async(req,res)=>{
  let clear=false;
  try{
   const u=new URL(req.url,'http://localhost');
   if(req.method!=='GET'||!['/consent/start','/consent/callback','/consent/done','/consent/status'].includes(u.pathname))return safeResponse(res,404,'Não encontrado.');
   checked(isCloudRunRuntime(env),'CONFIG_CONSENTIMENTO_INVALIDA');
   const c=validateConfig(await loadConfig(),env,profile);
   if(u.pathname==='/consent/status'){
     checked(!u.search&&approvedOrigin(env),'CONFIG_CONSENTIMENTO_INVALIDA');
     const reader=await identify(req.headers['x-goog-iap-jwt-assertion'],{...c,accountEmail:statusReader},{now});
     checked(reader?.email===statusReader&&typeof reader.subject==='string'&&reader.subject.length>0,'IDENTIDADE_NEGADA');
     const value=await readProtectedStatus(c,env,{readGrant,journal,openDrive,profile});
     return safeResponse(res,200,JSON.stringify(value),{'Content-Type':'application/json; charset=utf-8'});
   }
   const session=await identify(req.headers['x-goog-iap-jwt-assertion'],c,{now});
   checked(session?.uid===c.scope.founder&&session.email===c.accountEmail&&typeof session.subject==='string'&&session.subject.length>0,'IDENTIDADE_NEGADA');
   if(u.pathname==='/consent/done')return safeResponse(res,200,'Retorno do consentimento. Feche esta aba e volte à janela do EMPROVEX: o servidor verificará a autorização. A publicação de teste ainda é necessária. '+(c.oauthMode==='testing'?'Modo Testing: acesso offline ao Drive pode expirar em sete dias.':'O acesso permanece válido enquanto a autorização do Google estiver ativa.'));
   const storage=await journal(c.consentBucket);
   const cfg={...c.scope,enabled:true,clientId:c.clientId,clientSecret:c.clientSecret,redirectUri:c.redirectUri,
     authorize:async s=>Object.entries(c.scope).every(([k,v])=>s[k]===v)};
   if(u.pathname==='/consent/start'){
    checked(!u.search,'CONSENTIMENTO_INVALIDO');
    const {url,transaction}=await begin(session,cfg);
    const nonce=randomBytes(32).toString('base64url');
    const record={...transaction,subject:session.subject,browserHash:digest(nonce)};
    const reserved=await storage.reserve('consent/tx/'+digest(transaction.state),record);
    checked(reserved?.state===transaction.state&&reserved.browserHash===record.browserHash,'CONSENTIMENTO_INVALIDO');
    const google=new URL(url);google.searchParams.set('login_hint',c.accountEmail);
    return safeResponse(res,303,'',{'Location':google.href,'Set-Cookie':setCookie(nonce,600)});
   }
   clear=true;
   const state=u.searchParams.get('state'),code=u.searchParams.get('code'),nonce=browserCookie(req);
   checked(statePattern.test(state||'')&&statePattern.test(nonce)&&u.searchParams.getAll('state').length===1&&u.searchParams.getAll('code').length===1&&
     typeof code==='string'&&code.length>0&&code.length<=4096&&!u.searchParams.has('error'),'CONSENTIMENTO_INVALIDO');
   const consume=async s=>{
     const tx=await storage.read('consent/tx/'+digest(s));
     checked(tx?.state===s&&tx.until>now()&&tx.uid===session.uid&&tx.workspace===c.scope.workspace&&tx.ug===c.scope.ug&&
       tx.subject===session.subject&&tx.browserHash===digest(nonce),'CONSENTIMENTO_INVALIDO');
     const claim={nonce:randomUUID()};
     const winner=await storage.reserve('consent/used/'+digest(s),claim);
     checked(winner?.nonce===claim.nonce,'CONSENTIMENTO_REUTILIZADO');
     return tx;
   };
   await finish(session,cfg,state,code,consume,async oauth=>{
     // A different account selected in the Google consent screen must not be accepted.
     const drive=await openDrive(oauth);
     checked(await drive.accountEmail()===c.accountEmail,'CONTA_DRIVE_DIVERGENTE');
     const binding=digest(JSON.stringify([c.scope.founder,c.scope.workspace,c.scope.ug]));
     const key='consent/folder/'+binding;
     let reservation=await storage.read(key);
     if(!reservation){const [output]=await drive.ids();reservation=await storage.reserve(key,{output});}
     checked(typeof reservation?.output==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(reservation.output),'DESTINO_INVALIDO');
     await drive.createFolder(reservation.output,'Consulta',binding);
     // Commit only after verifying the grant, account and private destination. No token in state/journal.
     await store(c,{schemaVersion:1,source:profile.source,scope:{...c.scope,output:reservation.output},
       oauth,accountEmail:c.accountEmail,oauthMode:c.oauthMode,journalBucket:c.journalBucket});
   },exchange);
   return safeResponse(res,303,'',{'Location':'/consent/done','Set-Cookie':setCookie('',0)});
  }catch(e){
   // Never include request URLs, OAuth errors, state, codes, assertions or secret values in logs/responses.
   const denied=e instanceof JobError&&e.message==='IDENTIDADE_NEGADA';
   return safeResponse(res,denied?403:400,denied?'Acesso reservado ao fundador autorizado.':'Não foi possível concluir a autorização. Inicie novamente pelo link seguro.',clear?{'Set-Cookie':setCookie('',0)}:{});
  }
 });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)consentService().listen(Number(process.env.PORT||8080));
).test(c.iapAudience)&&
   validHttps(c.redirectUri)&&
   typeof c.clientId==='string'&&c.clientId.endsWith('.apps.googleusercontent.com')&&typeof c.clientSecret==='string'&&c.clientSecret.length>0&&
   ['testing','production','internal'].includes(c.oauthMode)&&
   validBucket(c.consentBucket)&&validBucket(c.journalBucket)&&c.consentBucket!==c.journalBucket&&
   c.grantSecret==='projects/'+PILOT_PROJECT+'/secrets/emprovex-drive-homolog-grant','CONFIG_CONSENTIMENTO_INVALIDA');
 return c;
}
export async function verifyIapAssertion(assertion,config,{fetcher=fetch,now=Date.now}={}){
 checked(typeof assertion==='string'&&assertion.length<=16000,'IDENTIDADE_NEGADA');
 const parts=assertion.split('.');
 checked(parts.length===3&&parts.every(v=>/^[A-Za-z0-9_-]+$/.test(v)),'IDENTIDADE_NEGADA');
 const h=JSON.parse(Buffer.from(parts[0],'base64url').toString()),p=JSON.parse(Buffer.from(parts[1],'base64url').toString());
 const seconds=now()/1000;
 checked(h.alg==='ES256'&&typeof h.kid==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(h.kid)&&p.iss==='https://cloud.google.com/iap'&&
   p.aud===config.iapAudience&&Number.isFinite(p.iat)&&Number.isFinite(p.exp)&&p.iat<=seconds+30&&p.exp>seconds-30&&p.exp>p.iat&&p.exp-p.iat<=660&&
   typeof p.sub==='string'&&p.sub.length>0&&p.sub.length<=200&&p.email===config.accountEmail,'IDENTIDADE_NEGADA');
 const keyResponse=await fetcher('https://www.gstatic.com/iap/verify/public_key',{redirect:'error',signal:AbortSignal.timeout(5000)});
 checked(keyResponse.ok,'IDENTIDADE_NEGADA');
 const keys=await keyResponse.json(),key=Object.hasOwn(keys,h.kid)?keys[h.kid]:null;
 const sig=Buffer.from(parts[2],'base64url');
 checked(typeof key==='string'&&sig.length===64&&verify('sha256',Buffer.from(parts[0]+'.'+parts[1]),{key,dsaEncoding:'ieee-p1363'},sig),'IDENTIDADE_NEGADA');
 return {uid:config.scope.founder,subject:p.sub,email:p.email};
}
function browserCookie(req){
 const matches=String(req.headers.cookie||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(cookieName+'='));
 return matches.length===1?matches[0].slice(cookieName.length+1):'';
}
const setCookie=(value,age)=>cookieName+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+age;
export async function saveGrant(config,grant,{fetcher=fetch,tokenProvider=getCloudRunAccessToken}={}){
 const token=await tokenProvider();
 const response=await fetcher('https://secretmanager.googleapis.com/v1/'+config.grantSecret+':addVersion',{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
   headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
   body:JSON.stringify({payload:{data:Buffer.from(JSON.stringify(grant)).toString('base64')}})
 });
 checked(response.ok,'ARMAZENAMENTO_INDISPONIVEL');
}
// Secret metadata and grant are read only by the dedicated consent identity.
export async function readStoredGrant(config,{fetcher=fetch,tokenProvider=getCloudRunAccessToken}={}){
 const token=await tokenProvider(),url='https://secretmanager.googleapis.com/v1/'+config.grantSecret;
 const opts={headers:{Authorization:'Bearer '+token},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)};
 const meta=await fetcher(url,opts);
 checked(meta.ok&&(await meta.json()).name===config.grantSecret,'ARMAZENAMENTO_INDISPONIVEL');
 const r=await fetcher(url+'/versions/latest:access',{...opts,signal:AbortSignal.timeout(5000)});
 if(r.status===404)return null;
 checked(r.ok,'ARMAZENAMENTO_INDISPONIVEL');
 const data=(await r.json()).payload?.data;
 checked(typeof data==='string'&&data.length>0&&data.length<64000,'CONCESSAO_PILOTO_INVALIDA');
 return JSON.parse(Buffer.from(data,'base64').toString('utf8'));
}
async function readProtectedStatus(c,env,{readGrant,journal,openDrive}){
 const origin=approvedOrigin(env);
 checked(origin&&c.redirectUri===origin+'/consent/callback'&&
   c.iapAudience==='/projects/'+env.PRISMA_CONSOLIDADO_PROJECT_NUMBER+'/locations/southamerica-east1/services/emprovex-drive-homolog-consent','CONFIG_CONSENTIMENTO_INVALIDA');
 const binding=digest(JSON.stringify([c.scope.founder,c.scope.workspace,c.scope.ug]));
 const storage=await journal(c.consentBucket);
 const reservation=await storage.read('consent/folder/'+binding);
 const grant=await readGrant(c);
 let state='authorization-pending';
 if(grant!==null){
   const valid=validatePilotGrant(grant,{...env,PRISMA_PUBLISHER_JOURNAL_BUCKET:c.journalBucket});
   checked(valid.scope.output===reservation?.output&&valid.oauth.client_id===c.clientId&&valid.oauth.client_secret===c.clientSecret&&valid.oauthMode===c.oauthMode,'CONCESSAO_PILOTO_INVALIDA');
   try{
     const drive=await openDrive(valid.oauth);
     checked(await drive.accountEmail()===c.accountEmail,'CONTA_DRIVE_DIVERGENTE');
     await drive.folder(valid.scope.output,'Consulta',binding);
     state='authorized';
   }catch(e){
     if(!(e instanceof JobError)||!['CONSENTIMENTO_REVOGADO_OU_EXPIRADO','CONSENTIMENTO_INVALIDO'].includes(e.message))throw e;
     state='needs-reconnect';
   }
 }
 return {schemaVersion:1,source:'synthetic-only',founder:c.scope.founder,workspace:c.scope.workspace,ug:c.scope.ug,callback:c.redirectUri,state,oauthMode:c.oauthMode,scheduleEnabled:false};
}
// Server-side, durable state with atomic one-time claim (GCS generation precondition).
export function consentService({env=process.env,loadConfig=async()=>JSON.parse(await readFile('/secrets/prisma/pilot-config.json','utf8')),
  identify=verifyIapAssertion,journal=openJournal,openDrive=connect,exchange=fetch,store=saveGrant,readGrant=readStoredGrant,now=Date.now}={}){
 return createServer(async(req,res)=>{
  let clear=false;
  try{
   const u=new URL(req.url,'http://localhost');
   if(req.method!=='GET'||!['/consent/start','/consent/callback','/consent/done','/consent/status'].includes(u.pathname))return safeResponse(res,404,'Não encontrado.');
   checked(isCloudRunRuntime(env),'CONFIG_CONSENTIMENTO_INVALIDA');
   const c=validateConfig(await loadConfig(),env);
   if(u.pathname==='/consent/status'){
     checked(!u.search&&approvedOrigin(env),'CONFIG_CONSENTIMENTO_INVALIDA');
     const reader=await identify(req.headers['x-goog-iap-jwt-assertion'],{...c,accountEmail:statusReader},{now});
     checked(reader?.email===statusReader&&typeof reader.subject==='string'&&reader.subject.length>0,'IDENTIDADE_NEGADA');
     const value=await readProtectedStatus(c,env,{readGrant,journal,openDrive});
     return safeResponse(res,200,JSON.stringify(value),{'Content-Type':'application/json; charset=utf-8'});
   }
   const session=await identify(req.headers['x-goog-iap-jwt-assertion'],c,{now});
   checked(session?.uid===c.scope.founder&&session.email===c.accountEmail&&typeof session.subject==='string'&&session.subject.length>0,'IDENTIDADE_NEGADA');
   if(u.pathname==='/consent/done')return safeResponse(res,200,'Retorno do consentimento. Feche esta aba e volte à janela do EMPROVEX: o servidor verificará a autorização. A publicação de teste ainda é necessária. '+(c.oauthMode==='testing'?'Modo Testing: acesso offline ao Drive pode expirar em sete dias.':'O acesso permanece válido enquanto a autorização do Google estiver ativa.'));
   const storage=await journal(c.consentBucket);
   const cfg={...c.scope,enabled:true,clientId:c.clientId,clientSecret:c.clientSecret,redirectUri:c.redirectUri,
     authorize:async s=>Object.entries(c.scope).every(([k,v])=>s[k]===v)};
   if(u.pathname==='/consent/start'){
    checked(!u.search,'CONSENTIMENTO_INVALIDO');
    const {url,transaction}=await begin(session,cfg);
    const nonce=randomBytes(32).toString('base64url');
    const record={...transaction,subject:session.subject,browserHash:digest(nonce)};
    const reserved=await storage.reserve('consent/tx/'+digest(transaction.state),record);
    checked(reserved?.state===transaction.state&&reserved.browserHash===record.browserHash,'CONSENTIMENTO_INVALIDO');
    const google=new URL(url);google.searchParams.set('login_hint',c.accountEmail);
    return safeResponse(res,303,'',{'Location':google.href,'Set-Cookie':setCookie(nonce,600)});
   }
   clear=true;
   const state=u.searchParams.get('state'),code=u.searchParams.get('code'),nonce=browserCookie(req);
   checked(statePattern.test(state||'')&&statePattern.test(nonce)&&u.searchParams.getAll('state').length===1&&u.searchParams.getAll('code').length===1&&
     typeof code==='string'&&code.length>0&&code.length<=4096&&!u.searchParams.has('error'),'CONSENTIMENTO_INVALIDO');
   const consume=async s=>{
     const tx=await storage.read('consent/tx/'+digest(s));
     checked(tx?.state===s&&tx.until>now()&&tx.uid===session.uid&&tx.workspace===c.scope.workspace&&tx.ug===c.scope.ug&&
       tx.subject===session.subject&&tx.browserHash===digest(nonce),'CONSENTIMENTO_INVALIDO');
     const claim={nonce:randomUUID()};
     const winner=await storage.reserve('consent/used/'+digest(s),claim);
     checked(winner?.nonce===claim.nonce,'CONSENTIMENTO_REUTILIZADO');
     return tx;
   };
   await finish(session,cfg,state,code,consume,async oauth=>{
     // A different account selected in the Google consent screen must not be accepted.
     const drive=await openDrive(oauth);
     checked(await drive.accountEmail()===c.accountEmail,'CONTA_DRIVE_DIVERGENTE');
     const binding=digest(JSON.stringify([c.scope.founder,c.scope.workspace,c.scope.ug]));
     const key='consent/folder/'+binding;
     let reservation=await storage.read(key);
     if(!reservation){const [output]=await drive.ids();reservation=await storage.reserve(key,{output});}
     checked(typeof reservation?.output==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(reservation.output),'DESTINO_INVALIDO');
     await drive.createFolder(reservation.output,'Consulta',binding);
     // Commit only after verifying the grant, account and private destination. No token in state/journal.
     await store(c,{schemaVersion:1,source:'synthetic-only',scope:{...c.scope,output:reservation.output},
       oauth,accountEmail:c.accountEmail,oauthMode:c.oauthMode,journalBucket:c.journalBucket});
   },exchange);
   return safeResponse(res,303,'',{'Location':'/consent/done','Set-Cookie':setCookie('',0)});
  }catch(e){
   // Never include request URLs, OAuth errors, state, codes, assertions or secret values in logs/responses.
   const denied=e instanceof JobError&&e.message==='IDENTIDADE_NEGADA';
   return safeResponse(res,denied?403:400,denied?'Acesso reservado ao fundador autorizado.':'Não foi possível concluir a autorização. Inicie novamente pelo link seguro.',clear?{'Set-Cookie':setCookie('',0)}:{});
  }
 });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)consentService().listen(Number(process.env.PORT||8080));
