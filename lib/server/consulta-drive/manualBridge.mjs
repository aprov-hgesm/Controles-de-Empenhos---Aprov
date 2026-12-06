import {enabled,dedicatedOrigin,PUBLISHER,identityToken,requestIdPattern} from './realContract.mjs';
import {approvedOrigin,readConsentService} from './consentBridge.mjs';
const headers={'Cache-Control':'private, no-store','Vary':'Authorization','X-Content-Type-Options':'nosniff'};
const reply=(status,body)=>Response.json(body,{status,headers});
export async function manualPublication(request,{env,verifyFounder,probe=readConsentService,getToken=identityToken,fetcher=fetch}){
 if(request.method!=='POST')return reply(405,{error:'METODO_NEGADO'});
 const origin=approvedOrigin(env),publisher=dedicatedOrigin(env,PUBLISHER,'PRISMA_CONSOLIDADO_PUBLISHER_ORIGIN');
 if(!enabled(env)||env.PRISMA_CONSOLIDADO_INTERFACE!=='1'||env.PRISMA_CONSOLIDADO_MANUAL!=='1'||!origin||!publisher)return reply(404,{error:'DESLIGADO'});
 let identity;
 try{identity=await verifyFounder(request.headers.get('authorization'));}
 catch(e){return reply(e?.status===401?401:403,{error:'ESCOPO_NEGADO'});}
 if(identity?.uid!==env.PRISMA_FUNDADOR_UID)return reply(403,{error:'ESCOPO_NEGADO'});
 let id;
 try{
  if(!request.body)return reply(400,{error:'PEDIDO_INVALIDO'});
  const reader=request.body.getReader();let bytes=0;const chunks=[];
  while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>1024){await reader.cancel();return reply(400,{error:'PEDIDO_INVALIDO'});}chunks.push(value);}
  const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(!body||Object.keys(body).length!==1||typeof body.requestId!=='string'||!requestIdPattern.test(body.requestId))return reply(400,{error:'PEDIDO_INVALIDO'});
  id=body.requestId;
 }catch{return reply(400,{error:'PEDIDO_INVALIDO'});}
 try{
  const consent=await probe({env,origin,founder:identity.uid});
  if(consent?.state!=='authorized')return reply(409,{error:'AUTORIZACAO_NECESSARIA'});
  const token=await getToken(publisher,{env});
  const r=await fetcher(publisher+'/publish/manual',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({requestId:id}),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(240000)});
  if(!r.ok)return reply(503,{error:'PUBLICACAO_NAO_CONFIRMADA'});
  const v=await r.json();
  if(v?.status!=='PUBLICADO'||v.requestId!==id||v.scheduleEnabled!==false||!/^\d{4}-\d{2}-\d{2}$/.test(v.referenceDate)||!Number.isFinite(Date.parse(v.asOf)))return reply(503,{error:'PUBLICACAO_NAO_CONFIRMADA'});
  return reply(200,{status:'PUBLICADO',requestId:id,referenceDate:v.referenceDate,asOf:v.asOf,scheduleEnabled:false});
 }catch{return reply(503,{error:'PUBLICACAO_NAO_CONFIRMADA'});}
}
