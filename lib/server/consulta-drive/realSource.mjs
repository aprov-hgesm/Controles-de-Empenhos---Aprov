import {enabled,appOrigin,sourcePath,PUBLISHER_EMAIL,WORKSPACE,UG,localDay} from './realContract.mjs';
const headers={'Cache-Control':'private, no-store','Vary':'Authorization, X-Emprovex-Publisher-Identity','X-Content-Type-Options':'nosniff'};
const reply=(status,body)=>Response.json(body,{status,headers});
export async function realSource(request,{env,verifyPublisher,createProducer,now=Date.now}){
 if(request.method!=='GET')return reply(405,{error:'METODO_NEGADO'});
 const origin=appOrigin(env),url=new URL(request.url);
 if(!enabled(env)||!origin||!env.PRISMA_CONSOLIDADO_PUBLISHER_SUB)return reply(404,{error:'DESLIGADO'});
 if(url.search||url.pathname!==sourcePath)return reply(400,{error:'PEDIDO_INVALIDO'});
 try{
  const identity=await verifyPublisher(request.headers.get('x-emprovex-publisher-identity'),origin+sourcePath);
  if(identity?.email!==PUBLISHER_EMAIL||identity.sub!==env.PRISMA_CONSOLIDADO_PUBLISHER_SUB)return reply(403,{error:'ESCOPO_NEGADO'});
 }catch{return reply(403,{error:'ESCOPO_NEGADO'});}
 try{
  const producer=createProducer(),scope={founder:env.PRISMA_FUNDADOR_UID,workspace:WORKSPACE,ug:UG};
  if(!await producer.authorize(scope))return reply(403,{error:'ESCOPO_NEGADO'});
  const result=await producer.produce({...scope,referenceDate:localDay(now()),timezone:'America/Sao_Paulo',revision:1});
  if(result.manifest?.status!=='complete'||typeof result.canonicalContent!=='string')return reply(503,{error:'PROJECAO_INCOMPLETA'});
  if(Buffer.byteLength(result.canonicalContent)>16*1024*1024)return reply(503,{error:'LIMITE_PROJECAO'});
  return reply(200,{canonicalContent:result.canonicalContent,manifest:result.manifest});
 }catch{return reply(503,{error:'FONTE_INDISPONIVEL'});}
}
