import {fiscalAccess,fiscalResponse} from '@/lib/server/consulta-drive/fiscalAccess';
import {fiscalEmulator,requireFiscal} from '@/lib/server/consulta-drive/fiscalFirestore';
import {readCronogramaContext,prepareCronogramaPreview} from '@/lib/server/consulta-drive/cronogramaPreview';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store'};
export async function GET(req:Request){
  try{
    requireFiscal(fiscalEmulator(),409,'Consulta de cronogramas restrita à homologação.');
    const db=await fiscalAccess(req);
    const {emp,stored,sent}=await readCronogramaContext(db,new URL(req.url).searchParams.get('empenho'));
    return Response.json({empenho:emp.id,fornecedor:emp.supplier,revisao:emp.revision??0,items:emp.items.map(i=>({id:i.id,nome:i.name,unidade:i.unit,quantidade:i.quantity,recebido:i.received,saldo:i.quantity-i.received,precoUnitario:i.unitPrice})),cronograma:stored??null,envios:sent,observadoEm:new Date().toISOString(),aviso:'Envio registrado não comprova recebimento pelo fornecedor.'},{headers});
  }catch(error){return fiscalResponse(error);}
}
export async function POST(req:Request){
  try{
    requireFiscal(fiscalEmulator(),409,'Preparação restrita à homologação.');
    const db=await fiscalAccess(req),body=await req.json().catch(()=>null);
    return Response.json(await prepareCronogramaPreview(db,req,body),{headers});
  }catch(error){return fiscalResponse(error);}
}
