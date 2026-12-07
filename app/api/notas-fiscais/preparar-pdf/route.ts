import {fiscalAccess,fiscalEnabled,fiscalResponse} from '@/lib/server/consulta-drive/fiscalAccess';
import {stageFiscalPdf} from '@/lib/server/consulta-drive/fiscalStage';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function POST(request:Request){
 try{
  if(!fiscalEnabled())return Response.json({erro:'Confirmação fiscal bloqueada.'},{status:409,headers:{'Cache-Control':'private, no-store'}});
  const db=await fiscalAccess(request);
  const length=Number(request.headers.get('content-length')||0);
  if(!Number.isFinite(length)||length>11*1024*1024)return Response.json({erro:'Arquivo acima do limite.'},{status:413});
  const pdf=await stageFiscalPdf(db,request,await request.formData());
  return Response.json({pdf},{headers:{'Cache-Control':'private, no-store'}});
 }catch(e){return fiscalResponse(e);}
}
