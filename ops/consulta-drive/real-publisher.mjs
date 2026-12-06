// Manual-only first release. No scheduler endpoint, database credentials or source fallback.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {checked,connect,JobError} from './drive.mjs';
import {hash,timezone} from './job.mjs';
import {openJournal} from './server.mjs';
import {realProfile} from './real-profile.mjs';
import {appOrigin,enabled,identityToken,sourcePath,requestIdPattern,localDay,WORKSPACE,UG} from '../../lib/server/consulta-drive/realContract.mjs';

export async function fetchProjection(env,{fetcher=fetch,getToken=identityToken}={}){
 const origin=appOrigin(env);checked(enabled(env)&&origin,'ESCOPO_NEGADO');
 const url=origin+sourcePath,token=await getToken(url,{env});
 const r=await fetcher(url,{method:'GET',headers:{'X-Emprovex-Publisher-Identity':token,Accept:'application/json'},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(120000)});
 checked(r.ok&&r.headers.get('content-type')?.includes('application/json')&&r.body,'FONTE_INDISPONIVEL');
 let size=0;const chunks=[];
 for await(const chunk of r.body){size+=chunk.length;checked(size<=36*1024*1024,'LIMITE_PROJECAO');chunks.push(chunk);}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function validateProjection(p,now){
 const m=p?.manifest,content=p?.canonicalContent;
 checked(typeof content==='string'&&Buffer.byteLength(content)<=16*1024*1024&&m?.status==='complete'&&m.schemaVersion===1&&m.workspace===WORKSPACE&&m.ug===UG&&m.timezone===timezone&&m.revision===1&&m.sha256===hash(content),'PROJECAO_INCOMPLETA');
 const d=JSON.parse(content),from=Date.parse(m.readStartedAt),to=Date.parse(m.readFinishedAt);
 checked(d.workspaceId===WORKSPACE&&d.ug===UG&&d.schemaVersion===1&&d.timezone===timezone&&d.revision===1&&d.referenceDate===m.referenceDate&&m.referenceDate===localDay(from)&&Number.isFinite(from)&&Number.isFinite(to)&&from<=to&&to<=now+30000&&from>=now-300000,'PROJECAO_DIVERGENTE');
 const domains=['empenhos','invoices','cronogramas','alerts','auditEvents'];
 checked(Object.keys(d.records||{}).length===domains.length&&domains.every(k=>Array.isArray(d.records[k])&&m.coverage?.[k]?.status==='complete'&&m.coverage[k].count===d.records[k].length),'PROJECAO_INCOMPLETA');
 // Rebuild the manifest with allowlisted metadata. Never store projection bytes in GCS.
 return {content,meta:{schemaVersion:1,workspaceId:WORKSPACE,ug:UG,timezone,referenceDate:m.referenceDate,revision:1,origin:'manual',startedAt:m.readStartedAt,endedAt:m.readFinishedAt,generatedAt:m.readFinishedAt,asOf:{from:m.readStartedAt,to:m.readFinishedAt},status:'complete',coverage:Object.fromEntries(domains.map(k=>[k,{status:'complete',count:d.records[k].length}])),sha256:hash(content)}};
}
export async function runManual(requestId,deps,clock=Date.now){
 checked(requestIdPattern.test(requestId)&&deps.enabled===true,'PEDIDO_INVALIDO');
 const {scope,drive,journal,produce}=await deps.load();
 checked(scope.workspace===WORKSPACE&&scope.ug===UG&&scope.founder&&scope.output,'ESCOPO_NEGADO');
 const binding=hash(JSON.stringify([scope.founder,scope.workspace,scope.ug])),key=binding+'/manual/'+requestId;
 const destination=await drive();await destination.folder(scope.output,'Consulta',binding);
 let record=await journal.read(key),content;
 if(!record){
  const projection=validateProjection(await produce(),clock());
  const [fileId,manifestId]=await destination.ids();
  const prefix='consulta-'+UG+'-manual-'+projection.meta.endedAt.replace(/[:.]/g,'-')+'-'+requestId;
  const file=prefix+'.json',manifestName=prefix+'-manifest.json';
  const proposed={output:scope.output,requestId,fileId,manifestId,file,manifestName,sha256:projection.meta.sha256,
    manifest:JSON.stringify({...projection.meta,requestId,file,lastIntegral:file,fileId,lastCompleteFileId:fileId})};
  record=await journal.reserve(key,proposed);
  if(record.sha256===projection.meta.sha256)content=projection.content;
 }
 checked(record.output===scope.output&&record.requestId===requestId&&typeof record.file==='string'&&typeof record.manifestName==='string'&&/^[a-f0-9]{64}$/.test(record.sha256),'DESTINO_ALTERADO');
 const manifest=JSON.parse(record.manifest);
 checked(manifest.workspaceId===WORKSPACE&&manifest.ug===UG&&manifest.requestId===requestId&&manifest.sha256===record.sha256&&manifest.file===record.file&&manifest.fileId===record.fileId,'REGISTRO_DIVERGENTE');
 if(content===undefined)content=await destination.readVerified(record.fileId,scope.output,record.file,record.sha256);
 // If interrupted before the first write and exact bytes no longer exist, never regenerate
 // a different snapshot under the same ID. Fail safely; a deliberate new request may retry.
 checked(typeof content==='string'&&hash(content)===record.sha256,'REPETICAO_SEM_ARQUIVO');
 await destination.put(record.fileId,scope.output,record.file,content);
 await destination.put(record.manifestId,scope.output,record.manifestName,record.manifest);
 return {status:'PUBLICADO',requestId,referenceDate:manifest.referenceDate,asOf:manifest.endedAt,scheduleEnabled:false};
}
export function realRuntime({env=process.env,loadGrant=async()=>JSON.parse(await readFile('/secrets/prisma/aprov-grant.json','utf8')),openDrive=connect,journal=openJournal,produce=()=>fetchProjection(env)}={}){
 return {enabled:enabled(env)&&env.PRISMA_CONSOLIDADO_MANUAL==='1',async load(){
   realProfile.scope(env);
   let grant;try{grant=realProfile.validateGrant(await loadGrant(),env);}catch{throw new JobError('CONSENTIMENTO_AUSENTE');}
   return {scope:grant.scope,produce,journal:await journal(grant.journalBucket),drive:async()=>{
     const d=await openDrive(grant.oauth);checked(await d.accountEmail()===grant.accountEmail,'CONTA_DRIVE_DIVERGENTE');return d;
   }};
 }};
}
export function realPublisher(deps=realRuntime(),clock=Date.now){
 return createServer(async(req,res)=>{
  const send=(status,value)=>res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'private, no-store'}).end(JSON.stringify(value));
  if(req.method!=='POST'||req.url!=='/publish/manual')return send(404,{error:'METODO_NEGADO'});
  try{
   let bytes=0;const chunks=[];
   for await(const chunk of req){bytes+=chunk.length;checked(bytes<=1024,'PEDIDO_INVALIDO');chunks.push(chunk);}
   const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   checked(body&&Object.keys(body).length===1&&typeof body.requestId==='string'&&requestIdPattern.test(body.requestId),'PEDIDO_INVALIDO');
   return send(200,await runManual(body.requestId,deps,clock));
  }catch(e){
   // Never echo source payload, credentials, Drive IDs or upstream error bodies.
   const code=e instanceof JobError&&/^[A-Z_]+$/.test(e.message)?e.message:'DEPENDENCIA_INDISPONIVEL';
   return send(503,{error:code});
  }
 });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)realPublisher().listen(Number(process.env.PORT||8080));
