// Read-only visibility contract. No OAuth URL, grant, Drive token, scheduler or business data.
const headers={'Cache-Control':'private, no-store','Vary':'Authorization','X-Content-Type-Options':'nosniff'};
const reply=(status,body)=>Response.json(body,{status,headers});
export async function consolidatedInterfaceStatus(request,{env,verifyFounder,workspace,ug}){
  if(request.method!=='GET')return reply(405,{available:false});
  if(env.PRISMA_CONSOLIDADO_INTERFACE!=='1'||!env.PRISMA_FUNDADOR_UID||
    env.PRISMA_WORKSPACE!==workspace||env.PRISMA_UG!==ug)return reply(404,{available:false});
  try{
    const identity=await verifyFounder(request.headers.get('authorization'));
    if(identity?.uid!==env.PRISMA_FUNDADOR_UID)return reply(403,{available:false});
    // Release 1 is deliberately fail-closed. A ready URL requires a separately
    // homologated and explicitly approved consent service; no env URL bypass.
    return reply(200,{available:true,state:'configuration-pending',scheduleEnabled:false,lastConfirmedPublication:null});
  }catch(error){
    const status=error?.status===401?401:error?.status===403?403:503;
    return reply(status,{available:false});
  }
}
