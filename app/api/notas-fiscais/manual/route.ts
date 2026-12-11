import {fiscalAccess,fiscalEnabled,fiscalResponse} from '@/lib/server/consulta-drive/fiscalAccess';
import {requireFiscal} from '@/lib/server/consulta-drive/fiscalFirestore';
import {manualReceipt,manualDelete} from '@/lib/server/consulta-drive/manualLifecycle';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(request:Request){
 try{
  requireFiscal(fiscalEnabled(),409,'Confirmação fiscal bloqueada.');
  const db=await fiscalAccess(request),input=await request.json().catch(()=>null);
  requireFiscal(input&&['receipt','delete','bulk-delete'].includes(input.action)&&input.data&&typeof input.data==='object',422,'Operação manual inválida.');
  const result=input.action==='receipt'?await manualReceipt(db,input.data):await manualDelete(db,input.data,input.action==='bulk-delete');
  return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
 }catch(error){return fiscalResponse(error);}
}
