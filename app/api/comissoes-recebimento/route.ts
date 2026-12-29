import { execute } from '@/lib/server/receipt-pilot/service';
import { FiscalError } from '@/lib/server/consulta-drive/fiscalFirestore';
import { FounderAuthError } from '@/lib/server/firebaseFounderAuth';
import { ApiSecurityError, createRequestSecurityContext, enforceBestEffortBurstLimit } from '@/lib/server/requestSecurity';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
async function boundedJson(req:Request){
  const limit=28_000_000,reader=req.body?.getReader();
  if(!reader)throw new FiscalError(400,'Corpo ausente.');
  const chunks:Uint8Array[]=[];let count=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;count+=value.length;if(count>limit)throw new FiscalError(413,'Solicitação muito grande.');chunks.push(value);}}
  finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
  const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(!body||typeof body!=='object'||Array.isArray(body))throw new FiscalError(400,'Solicitação inválida.');
  if(!['declaration-upload','direct-declaration-upload'].includes(body.action)&&count>1_000_000)throw new FiscalError(413,'Solicitação muito grande.');
  return body;
}
export async function POST(req:Request){
  try{
    const body=await boundedJson(req);
    if(body.action==='verify-public'||body.action==='verify-public-declaration'){
      if(Object.keys(body).length!==2||typeof body.code!=='string'||!/^[a-f0-9]{64}$/.test(body.code))throw new FiscalError(404,'Registro indisponível.');
      const context=createRequestSecurityContext(req,'receipt-public-verification');
      enforceBestEffortBurstLimit(context,context.clientKey,30);
    }
    const result=await execute(req,body);
    return result instanceof Response?result:Response.json(result,{headers});
  }catch(e){
    const status=e instanceof ApiSecurityError?e.httpStatus:e instanceof FiscalError||e instanceof FounderAuthError?e.status:400;
    return Response.json({erro:e instanceof FiscalError||e instanceof ApiSecurityError||e instanceof FounderAuthError?e.message:'Operação não autorizada ou não concluída.'},{status,headers});
  }
}
