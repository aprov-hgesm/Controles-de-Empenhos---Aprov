// Read-only visibility and protected live status. No grants, Drive tokens or business data.
import {approvedOrigin,readConsentService} from './consentBridge.mjs';
import {SOURCE,enabled,dedicatedOrigin,PUBLISHER} from './realContract.mjs';
const headers={'Cache-Control':'private, no-store','Vary':'Authorization','X-Content-Type-Options':'nosniff'};
const reply=(status,body)=>Response.json(body,{status,headers});
export async function consolidatedInterfaceStatus(request,{env,verifyFounder,workspace,ug,probe=readConsentService}){
  if(request.method!=='GET')return reply(405,{available:false});
  if(env.PRISMA_CONSOLIDADO_INTERFACE!=='1'||!env.PRISMA_FUNDADOR_UID||
    env.PRISMA_WORKSPACE!==workspace||env.PRISMA_UG!==ug)return reply(404,{available:false});
  try{
    const identity=await verifyFounder(request.headers.get('authorization'));
    if(identity?.uid!==env.PRISMA_FUNDADOR_UID)return reply(403,{available:false});
    const pending={available:true,state:'configuration-pending',scheduleEnabled:false,lastConfirmedPublication:null};
    const origin=approvedOrigin(env);
    if(!origin)return reply(200,pending);
    let status;
    try{status=await probe({env,origin,founder:identity.uid});}catch{return reply(200,pending);}
    if(!status||!['authorization-pending','authorized','needs-reconnect'].includes(status.state)||
      !['testing','production','internal'].includes(status.oauthMode))return reply(200,pending);
    return reply(200,{...pending,state:status.state,scope:env.PRISMA_CONSOLIDADO_SOURCE===SOURCE?'aprov':'homologacao',oauthMode:status.oauthMode,
      ...(env.PRISMA_CONSOLIDADO_SOURCE===SOURCE&&enabled(env)&&env.PRISMA_CONSOLIDADO_MANUAL==='1'&&dedicatedOrigin(env,PUBLISHER,'PRISMA_CONSOLIDADO_PUBLISHER_ORIGIN')?{manualEnabled:true}:{}),
      ...(status.state!=='authorized'?{consentUrl:origin+'/consent/start'}:{})});
  }catch(error){
    const status=error?.status===401?401:error?.status===403?403:503;
    return reply(status,{available:false});
  }
}
