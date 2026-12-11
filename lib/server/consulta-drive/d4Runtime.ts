import {createRemoteJWKSet,jwtVerify} from 'jose';
import {randomUUID,createHash} from 'node:crypto';
import firebase from '../../../firebase-applet-config.json';
import {HGESM_UG,HGESM_WORKSPACE_ID,HGESM_SECTOR_EMAIL} from '../../hgesmWorkspace';
import {getCloudRunAccessToken} from '../cloudRunServiceIdentity.mjs';
import {createStore} from '../offlineWorkspaceBackup.mjs';
import {validateConfig,type OfflineConfig} from '../offlineBackupOAuth.mjs';
import {D4_DRIVE_ACCOUNT,D4_OWNER,d4DriveToken} from './d4ServiceIdentity.mjs';
import {createDriveInbox} from '../../../ops/consulta-drive/inbox-drive.mjs';
import {FiscalFirestore,requireFiscal} from './fiscalFirestore';
import {operationalInboxEnabled,previewInboxEnabled} from './fiscalIntake';
import {gateData} from './fiscalReceipt';
import {runAuthorizedLiveIntake} from './liveIntake';
import {runAutomaticIntake} from './automaticIntake';
import {automaticIntakePolicy} from './automaticIntakeContract.mjs';
import {runInboxCycle,reconcileInboxPending,type InboxTransport} from './inboxProcessor';
import {verifyFounderFirebaseRequest} from '../firebaseFounderAuth';
import {verifyFounderSession} from '../sectorProvisioningAdmin';
import {cursorBatch,validateD4Config,validSchedulerClaims,validTransportPilot,d4PilotEnabled,validServiceMode} from './d4Contracts.mjs';

const project=firebase.projectId;
const endpoint='https://emprovex-cloudrun-candidate-kvcz7oikxq-rj.a.run.app/api/admin/consulta-drive/agendador';
const schedulerEmail='emprovex-entrada-scheduler@'+project+'.iam.gserviceaccount.com';
const jwks=createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const origin='https://emprovex.com.br';
const prefix='projects/'+project+'/databases/'+firebase.firestoreDatabaseId+'/documents';
const secrets='https://secretmanager.googleapis.com/v1/projects/'+project+'/secrets/';
const configName='emprovex-entrada-config';
type Config=OfflineConfig&{serviceMode:boolean;schedulerSubject:string;rootId:string;folders:Record<'Entrada'|'Pendentes'|'Concluídas',string>;probe:{id:string;sha256:string};pilot:{packageId:string;fileId:string;sha256:string};liveIntakePermit?:unknown;automaticIntake?:unknown;};
function scope(){
 const uid=process.env.PRISMA_D4_FOUNDER_UID||'';
 requireFiscal(d4PilotEnabled(process.env)&&/^[A-Za-z0-9_-]{6,128}$/.test(uid),409,'Integração desativada.');
 return {uid,workspace:HGESM_WORKSPACE_ID,ug:HGESM_UG};
}
async function cloud(){
 const s=scope(),token=await getCloudRunAccessToken();
 const request=(url:string,init:RequestInit={})=>fetch(url,{...init,headers:{...init.headers,Authorization:'Bearer '+token},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
 const store=createStore({request,root:'https://firestore.googleapis.com/v1/'+prefix,documentPrefix:prefix,...s,email:HGESM_SECTOR_EMAIL});
 await store.authorize();
 const lookup=await request('https://identitytoolkit.googleapis.com/v1/projects/'+project+'/accounts:lookup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({localId:[s.uid]})});
 requireFiscal(lookup.ok,403,'Identidade do fundador indisponível.');
 const u=(await lookup.json()).users?.[0];requireFiscal(u?.localId===s.uid&&u.email===HGESM_SECTOR_EMAIL&&u.emailVerified===true&&u.disabled!==true,403,'Identidade do fundador não autorizada.');
 const db=await FiscalFirestore.open(s);
 return {s,db,request};
}
type Cloud=Awaited<ReturnType<typeof cloud>>;
async function secret(c:Cloud,name:string,version:string){
 requireFiscal(name===configName&&version==='latest',403,'Segredo não autorizado.');
 const r=await c.request(secrets+name+'/versions/'+version+':access');requireFiscal(r.ok,503,'Configuração segura pendente.');
 const raw=(await r.json()).payload?.data;requireFiscal(typeof raw==='string'&&raw.length<=32000,503,'Configuração segura inválida.');
 return JSON.parse(Buffer.from(raw,'base64').toString('utf8'));
}
async function config(c:Cloud):Promise<Config>{
 const v=await secret(c,configName,'latest');
 requireFiscal(validateD4Config(v),503,'Configuração de Entrada pendente.');
 return {...validateConfig({clientId:v.clientId,clientSecret:v.clientSecret,origin,oauthMode:v.oauthMode,...c.s}),serviceMode:validServiceMode(v),schedulerSubject:v.schedulerSubject,rootId:v.rootId,folders:v.folders,probe:v.probe,pilot:v.pilot,liveIntakePermit:v.liveIntakePermit,automaticIntake:v.automaticIntake};
}
const statePath=(c:Cloud)=>c.db.path('integrationRequests','d4-authorization');
async function connect(cfg:Config,token:string){
 requireFiscal(cfg.serviceMode,409,'Configuração do acesso permanente pendente.');
 const request=(url:string,init:RequestInit={})=>{
  const u=new URL(url);requireFiscal(u.origin==='https://www.googleapis.com'&&(u.pathname.startsWith('/drive/v3/')||u.pathname.startsWith('/upload/drive/v3/')),403,'Destino Drive não autorizado.');
  return fetch(url,{...init,headers:{...init.headers,Authorization:'Bearer '+token},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
 };
 const about=await request('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)');
 requireFiscal(about.ok&&(await about.json()).user?.emailAddress?.toLowerCase()===D4_DRIVE_ACCOUNT,403,'Identidade de serviço do Drive divergente.');
 const transport=createDriveInbox(request,{rootId:cfg.rootId,folders:cfg.folders,binding:'d4-configured-root',serviceAccess:{owner:D4_OWNER,account:D4_DRIVE_ACCOUNT}});
 await transport.verifyFolders();
 return transport;
}
async function authorizeFounder(req:Request){
 const auth=req.headers.get('authorization');
 const user=await verifyFounderFirebaseRequest(auth),s=scope();requireFiscal(user.uid===s.uid,403,'Acesso exclusivo do fundador.');
 const live=await verifyFounderSession(auth!.slice(7));requireFiscal(live.uid===s.uid,403,'Sessão alterada.');
}
// Pin the authorization to this exact root, principal and pilot. Old OAuth
// state can never authorize the new transport or inherit an operational flag.
function serviceVersion(cfg:Config){return 'service-v1:'+createHash('sha256').update(JSON.stringify([D4_DRIVE_ACCOUNT,cfg.rootId,cfg.folders,cfg.probe,cfg.pilot])).digest('hex');}
async function checkService(c:Cloud,cfg:Config){
 requireFiscal(cfg.serviceMode,409,'Acesso permanente ainda não configurado no Cloud.');
 const token=await d4DriveToken(c.request);
 const transport=await connect(cfg,token);
 await transport.verifyProbe(cfg.probe.id,cfg.probe.sha256);
 return {transport,token};
}
async function session(c:Cloud,cfg:Config){
 const state=(await c.db.get(statePath(c)))?.data;
 requireFiscal(cfg.serviceMode&&state?.uid===c.s.uid&&state.authorized===true&&state.version===serviceVersion(cfg),409,'Verifique a conexão permanente da Entrada.');
 const {transport,token}=await checkService(c,cfg);
 return {transport,token,state};
}
export async function openD4Session(){
 const c=await cloud(),cfg=await config(c);return session(c,cfg);
}
export async function d4PreviewAccess(req:Request){
 requireFiscal(previewInboxEnabled(),409,'Pré-cadastro piloto desativado.');
 await authorizeFounder(req);const c=await cloud(),cfg=await config(c);const state=(await c.db.get(statePath(c)))?.data;
 requireFiscal(state?.authorized===true&&state.version===serviceVersion(cfg)&&state.pilotVersion===state.version,409,'Piloto documental ainda pendente.');
 return c.db;
}
export async function openD4PreviewOriginals():Promise<InboxTransport>{
 requireFiscal(previewInboxEnabled(),409,'Pré-cadastro piloto desativado.');
 const {transport,state}=await openD4Session();requireFiscal(state.pilotVersion===state.version,409,'Piloto documental ainda pendente.');return transport;
}
export async function openD4Originals():Promise<InboxTransport>{
 requireFiscal(operationalInboxEnabled(),409,'Operação fiscal ainda bloqueada.');
 return (await openD4Session()).transport;
}
export async function d4Status(req:Request){
 await authorizeFounder(req);
 const c=await cloud(),cfg=await config(c),state=(await c.db.get(statePath(c)))?.data;
 let verified=false,connectionIssue='';
 const connected=cfg.serviceMode&&state?.uid===c.s.uid&&state.authorized===true&&state.version===serviceVersion(cfg);
 if(!cfg.serviceMode)connectionIssue='setup';
 else if(connected){try{await checkService(c,cfg);verified=true;}catch{connectionIssue='folders';}}
 const cycle=(await c.db.get(c.db.path('integrationRequests',cfg.automaticIntake?'d4-automatic-cycle':'d4-cycle')))?.data;
 return {available:true,serviceMode:cfg.serviceMode,connected,connectionIssue,authorized:verified,enabled:verified&&operationalInboxEnabled()&&state?.runEnabled===true&&(!cfg.automaticIntake||!!automaticIntakePolicy(cfg.automaticIntake)),operationalAllowed:operationalInboxEnabled(),previewAllowed:previewInboxEnabled(),pilotVerified:verified&&state?.pilotVersion===state?.version,lastAt:cycle?.lastAt??null,lastState:cycle?.lastState??null};
}
export async function d4Authorize(req:Request){
 requireFiscal(req.headers.get('origin')===origin&&req.headers.get('x-requested-with')==='XMLHttpRequest',403,'Origem não autorizada.');
 await authorizeFounder(req);
 const raw=await req.text();requireFiscal(raw.length<=6000,400,'Pedido inválido.');
 const v=JSON.parse(raw);const c=await cloud(),cfg=await config(c),path=statePath(c);
 const old=await c.db.get(path);
 if(v?.action==='connect-service'&&Object.keys(v).length===1){
  const {transport}=await checkService(c,cfg),version=serviceVersion(cfg);
  const manifest=await transport.read(cfg.pilot.packageId);
  requireFiscal(validTransportPilot(manifest,cfg.pilot,c.s.workspace,c.s.ug),409,'Pacote de teste externo divergente.');
  const input=await transport.readPdf(cfg.pilot.packageId,cfg.pilot.fileId);
  requireFiscal(createHash('sha256').update(input.bytes).digest('hex')===cfg.pilot.sha256,409,'PDF de teste divergente.');
  // An explicit connection test is idempotent, does not clear a valid pilot
  // or enable operation, and never stores a Google user refresh token.
  if(old?.data.uid===c.s.uid&&old.data.version===version&&old.data.authorized===true)return {ok:true};
  await c.db.transaction(async tx=>{const [current]=await tx.getMany([path]);requireFiscal((current?.updateTime??null)===(old?.updateTime??null),409,'Autorização alterada.');tx.put(path,{uid:c.s.uid,version,authorized:true,runEnabled:false,authorizedAt:new Date().toISOString()});});
 }else if(v?.action==='preview'&&Object.keys(v).length===1){
  requireFiscal(previewInboxEnabled(),409,'Pré-cadastro piloto desativado.');
  const {transport,state}=await session(c,cfg);
  requireFiscal(state.pilotVersion===state.version,409,'Piloto documental ainda pendente.');
  const result=await runPreview(c,transport,state.version);
  return {ok:true,...result};
 }else if(v?.action==='enable'&&Object.keys(v).length===1){
  requireFiscal(operationalInboxEnabled(),409,'Somente o piloto documental foi liberado; operação fiscal bloqueada.');
  await session(c,cfg);gateData((await c.db.get(c.db.path('settings','fiscalReceiptV2')))?.data,c.s.ug);
  requireFiscal(old?.data.pilotVersion===old?.data.version&&typeof old?.data.version==='string',409,'Primeiro teste autônomo ainda não comprovado.');
  await c.db.transaction(async tx=>{const [current]=await tx.getMany([path]);requireFiscal(current&&current.updateTime===old?.updateTime&&current.data.authorized===true,409,'Autorização alterada.');tx.put(path,{...current.data,runEnabled:true});});
 }else if(v?.action==='disable'&&Object.keys(v).length===1){
  if(old)await c.db.transaction(async tx=>{const [current]=await tx.getMany([path]);requireFiscal(current&&current.updateTime===old.updateTime,409,'Autorização alterada.');tx.put(path,{...current.data,runEnabled:false});});
 }else requireFiscal(false,400,'Ação inválida.');
 return {ok:true};
}
// Shared lease for bounded preview; no financial confirmation or gate change.
async function runPreview(c:Cloud,transport:InboxTransport,version:string){
 requireFiscal(previewInboxEnabled(),409,'Pré-cadastro piloto desativado.');
 const path=c.db.path('integrationRequests','d4-preview-cycle'),lease=randomUUID(),start=Date.now();
 const acquired=await c.db.transaction(async tx=>{
  const [old,auth]=await tx.getMany([path,statePath(c)]);
  if(auth?.data.version!==version||auth.data.pilotVersion!==version||auth.data.authorized!==true||Number(old?.data.leaseUntil)>start)return null;
  const data=old?.data||{};tx.put(path,{...data,lease,leaseUntil:start+300000});return data;
 });
 if(!acquired)return {state:'busy',processed:0};
 let lastState='success',cursor=String(acquired.cursor||'');
 try{
  const input=cursorBatch(await transport.list('Entrada'),cursor,5);
  const result=await runInboxCycle(c.db,new Request('http://localhost/d4-preview',{method:'POST'}),transport,{previewOnly:true,packageIds:input,deadline:start+85000});
  for(const item of result.resultados)cursor=item.packageId;
  if(result.resultados.some(x=>x.state==='retomar'))lastState='retry';
  return {state:lastState,processed:result.verificados};
 }catch(e){lastState='failed';throw e;}finally{
  await c.db.transaction(async tx=>{const [current]=await tx.getMany([path]);if(current?.data.lease===lease)tx.put(path,{...current.data,cursor,lastState,lastAt:new Date().toISOString(),leaseUntil:0});});
 }
}
export async function d4Schedule(req:Request){
 const auth=req.headers.get('authorization')||'';
 requireFiscal(!req.headers.get('origin')&&auth.startsWith('Bearer '),401,'Agendador não autorizado.');
 let claims;try{({payload:claims}=await jwtVerify(auth.slice(7),jwks,{issuer:['https://accounts.google.com','accounts.google.com'],audience:endpoint,algorithms:['RS256']}));}catch{requireFiscal(false,401,'Agendador não autorizado.');}
 requireFiscal(claims.email===schedulerEmail&&claims.email_verified===true,403,'Agendador não autorizado.');
 const c=await cloud(),cfg=await config(c);
 requireFiscal(validSchedulerClaims(claims,schedulerEmail,cfg.schedulerSubject),403,'Identidade do agendador divergente.');
 const state=(await c.db.get(statePath(c)))?.data;
 if(!cfg.serviceMode||state?.authorized!==true||state.version!==serviceVersion(cfg))return {state:'disabled'};
 const {transport,token}=await session(c,cfg);
 if(cfg.automaticIntake!==undefined){
  if(state.uid!==c.s.uid||state.pilotVersion!==state.version||state.runEnabled!==true||!operationalInboxEnabled())return {state:'disabled'};
  const result=await runAutomaticIntake(c.db,transport,token,cfg.automaticIntake,state.version);
  // Keep the established read-only integration available; never run historical fiscal packages.
  if(result.state==='success')await runInboxCycle(c.db,new Request('http://localhost/d4-documents',{method:'POST',headers:{'x-emprovex-drive-token':token}}),transport,{operational:true,documentOnly:true,deadline:Date.now()+10000});
  return result;
 }
 // A single exact, time-bounded server permit does not enable the general queue.
 if(state.uid===c.s.uid&&state.pilotVersion===state.version&&cfg.liveIntakePermit){
  const live=await runAuthorizedLiveIntake(c.db,transport,token,cfg.liveIntakePermit);
  if(live.state==='live-completed')return live;
 }
 // Before activation, scheduler invocations perform only the isolated external-file pilot.
 if(state.runEnabled!==true||!operationalInboxEnabled()){
  if(state.pilotVersion===state.version)return previewInboxEnabled()?runPreview(c,transport,state.version):{state:'disabled'};
  await transport.verifyProbe(cfg.probe.id,cfg.probe.sha256);
  const manifest=await transport.read(cfg.pilot.packageId);
  requireFiscal(validTransportPilot(manifest,cfg.pilot,c.s.workspace,c.s.ug),409,'Pacote de teste externo divergente.');
  const original=await transport.readPdf(cfg.pilot.packageId,cfg.pilot.fileId),digest=createHash('sha256').update(original.bytes).digest('hex');
  requireFiscal(digest===cfg.pilot.sha256,409,'Integridade do piloto divergente.');
  await transport.writeResult(cfg.pilot.packageId,{id:'D4-HOMOLOGACAO-001',operacao:'testar-transporte',estado:'concluida',motivo:'Teste de transporte sem valor fiscal; nenhuma leitura de negócio ou baixa.',data:new Date().toISOString(),anexos:[{nome:'FICTICIO-SEM-VALOR-FISCAL.pdf',sha256:digest,base64:original.bytes.toString('base64')}]});
  await transport.move(cfg.pilot.packageId,'Entrada','Concluídas');
  const p=statePath(c);await c.db.transaction(async tx=>{const [current]=await tx.getMany([p]);requireFiscal(current&&current.data.authorized===true&&current.data.version===state.version,409,'Autorização alterada.');tx.put(p,{...current.data,pilotVersion:state.version,pilotAt:new Date().toISOString()});});
  return {state:'pilot-verified'};
 }
 // No fiscal collection reads when the input is empty; only the isolated cursor/control records.
 const path=c.db.path('integrationRequests','d4-cycle'),lease=randomUUID(),start=Date.now(),deadline=start+85000;
 const acquired=await c.db.transaction(async tx=>{
  const [old,authorization]=await tx.getMany([path,statePath(c)]);
  if(authorization?.data.runEnabled!==true||authorization.data.version!==state.version||Number(old?.data.leaseUntil)>start)return null;
  const data=old?.data||{};tx.put(path,{...data,lease,leaseUntil:start+300000});return data;
 });
 if(!acquired)return {state:'busy'};
 let entryCursor=String(acquired.entryCursor||''),pendingCursor=String(acquired.pendingCursor||''),lastReconcile=Number(acquired.lastReconcile||0),lastState='success';
 try{
  // This token only grants the integration tree, never the official NF/NE folders.
  const internal=new Request('http://localhost/integration',{method:'POST',headers:{'x-emprovex-drive-token':token}});
  await transport.prepareLoosePdfs(c.s.workspace,c.s.ug);
  const input=cursorBatch(await transport.list('Entrada'),entryCursor,5);
  const result=await runInboxCycle(c.db,internal,transport,{operational:true,packageIds:input,deadline});
  for(const item of result.resultados)entryCursor=item.packageId;
  if(result.resultados.some(x=>x.state==='retomar'))lastState='retry';
  if(Date.now()<deadline&&start-lastReconcile>=1200000){
   const pending=cursorBatch(await transport.list('Pendentes'),pendingCursor,5);
   const p=await reconcileInboxPending(c.db,transport,{operational:true,packageIds:pending,deadline},internal);
   // Advance only if the slice completed before deadline; reread is safe.
   if(Date.now()<deadline){pendingCursor=pending.at(-1)||'';lastReconcile=start;}
   if(p.resultados.some(x=>x.state==='retomar'))lastState='retry';
  }
  return {state:lastState,processed:result.verificados};
 }catch(e){lastState='failed';throw e;}finally{
  await c.db.transaction(async tx=>{const [current]=await tx.getMany([path]);if(current?.data.lease===lease)tx.put(path,{...current.data,entryCursor,pendingCursor,lastReconcile,lastState,lastAt:new Date().toISOString(),leaseUntil:0});});
 }
}
