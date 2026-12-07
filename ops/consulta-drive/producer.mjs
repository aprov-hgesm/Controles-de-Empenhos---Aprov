// Runtime bridge: reuse the existing W01 projection and W02 contract, not a new publisher.
import {readFileSync} from 'node:fs';
import {createProjectionProducer} from './projection-adapter.mjs';
import {getCloudRunAccessToken,isCloudRunRuntime} from '../../lib/server/cloudRunServiceIdentity.mjs';
import {checked} from './drive.mjs';
const readConfig=()=>JSON.parse(readFileSync(new URL('../../firebase-applet-config.json',import.meta.url),'utf8'));
const allowed=['empenhos','invoices','cronogramas','alerts','auditEvents'];
const segment=/^[A-Za-z0-9_.%~-]{1,240}$/;
function field(v){
 if('nullValue'in v)return null;
 if('stringValue'in v)return v.stringValue;
 if('timestampValue'in v)return v.timestampValue;
 if('booleanValue'in v)return v.booleanValue;
 if('integerValue'in v){const n=Number(v.integerValue);checked(Number.isSafeInteger(n),'PRECISAO_INVALIDA');return n;}
 if('doubleValue'in v){checked(Number.isFinite(v.doubleValue),'PRECISAO_INVALIDA');return v.doubleValue;}
 if('arrayValue'in v)return (v.arrayValue.values||[]).map(field);
 if('mapValue'in v)return decode(v.mapValue.fields||{});
 // Preserve unknown non-projected types as objects, never coerce them to strings.
 if('bytesValue'in v||'referenceValue'in v||'geoPointValue'in v)return v;
 throw Error('CAMPO_INVALIDO');
}
function decode(fields){return Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,field(v)]));}
// Only GET requests to configured Firestore, scoped to the independently configured founder/UG.
// The test seam replaces transport, not the authorization/collection boundaries.
export function createRuntimeProducer({env=process.env,fetcher=fetch,tokenProvider=getCloudRunAccessToken,project,database,now,expectedEmail}={}){
 if(!project||!database){const config=readConfig();project=project||config.projectId;database=database||config.firestoreDatabaseId;}
 const workspace=env.PRISMA_WORKSPACE,ug=env.PRISMA_UG,founder=env.PRISMA_FUNDADOR_UID;
 const configured=env.PRISMA_DRIVE_HOMOLOG==='1'&&typeof founder==='string'&&!!founder&&workspace==='hgesm-aprov'&&ug==='160416'&&isCloudRunRuntime(env);
 const base='https://firestore.googleapis.com/v1/projects/'+encodeURIComponent(project)+'/databases/'+encodeURIComponent(database)+'/documents';
 const root='workspaces/'+workspace;
 async function get(path,query=''){
  checked(configured,'ESCOPO_NEGADO');
  const token=await tokenProvider({env});
  const r=await fetcher(base+'/'+path.split('/').map(encodeURIComponent).join('/')+(query?'?'+query:''),{headers:{Authorization:'Bearer '+token},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(25000)});
  checked(r.ok,'FONTE_INDISPONIVEL');return r.json();
 }
 async function readPolicy(){
  if(!configured)return null;
  const doc=await get(root);
  const row=decode(doc.fields||{});
  if(doc.name!=='projects/'+project+'/databases/'+database+'/documents/'+root||row.ug!==ug||row.status!=='active'||(expectedEmail&&row.authorizedEmail!==expectedEmail))return null;
  return {enabled:true,founder,workspace,ug};
 }
 const db={collection(path){
  checked(configured&&allowed.some(c=>path===root+'/'+c),'ESCOPO_NEGADO');
  return {async get(){
   const docs=[],seen=new Set(),pages=new Set();let token;
   do{
    const query=new URLSearchParams({pageSize:'200',orderBy:'__name__ asc'});
    if(token)query.set('pageToken',token);
    const page=await get(path,query.toString());
    checked(page&&(!page.documents||Array.isArray(page.documents)),'FONTE_INVALIDA');
    for(const doc of page.documents||[]){
     const prefix='projects/'+project+'/databases/'+database+'/documents/'+path+'/';
     const id=typeof doc.name==='string'&&doc.name.startsWith(prefix)?doc.name.slice(prefix.length):'';
     checked(segment.test(id)&&id!=='.'&&id!=='..'&&!seen.has(id),'FONTE_DIVERGENTE');
     seen.add(id);
     const data=decode(doc.fields||{});
     checked((data.workspaceId===undefined||data.workspaceId===workspace)&&(data.ug===undefined||data.ug===ug)&&(data.fiscalUg===undefined||data.fiscalUg===ug),'FONTE_DIVERGENTE');
     checked(seen.size<=50000,'VOLUME_ACIMA_DO_LIMITE');
     // The real release excludes administrative/system notices without an explicit operational source.
     if(expectedEmail&&path===root+'/alerts'&&!['EMPENHO','NOTA_FISCAL'].includes(data.source)&&!(data.source===undefined&&typeof data.empenhoId==='string'&&data.empenhoId))continue;
     docs.push({id,ref:{path:path+'/'+id},data:()=>data});
    }
    token=page.nextPageToken;
    if(token){checked(typeof token==='string'&&!pages.has(token)&&pages.size<500,'PAGINACAO_INVALIDA');pages.add(token);}
   }while(token);
   return {docs};
  }};
 }};
 const p=createProjectionProducer({readPolicy,db,now});
 // Refuse forged scope before even reading policy or business collections.
 return {authorize:async s=>configured&&s?.founder===founder&&s.workspace===workspace&&s.ug===ug&&await p.authorize(s),
  async produce(s){checked(configured&&s?.founder===founder&&s.workspace===workspace&&s.ug===ug,'ESCOPO_NEGADO');return p.produce(s);}};
}
// Runtime is lazy: importing does not fetch credentials or data.
export const authorize=s=>createRuntimeProducer().authorize(s);
export const produce=s=>createRuntimeProducer().produce(s);
