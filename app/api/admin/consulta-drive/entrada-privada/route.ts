import {fiscalAccess,fiscalEnabled,fiscalResponse} from '@/lib/server/consulta-drive/fiscalAccess';
import {fiscalEmulator,requireFiscal} from '@/lib/server/consulta-drive/fiscalFirestore';
import {ingestPrivateDemoInput} from '@/lib/server/consulta-drive/fiscalIntake';
export const runtime='nodejs';
export const dynamic='force-dynamic';
// Explicitly isolated until the external Drive grant and test identity are homologated.
export async function POST(req:Request){
  try{
    requireFiscal(fiscalEnabled()&&fiscalEmulator(),409,'Entrada privada indisponível fora da homologação.');
    const db=await fiscalAccess(req),body=await req.json().catch(()=>null);
    requireFiscal(typeof body?.fileId==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(body.fileId),422,'Identificador de arquivo inválido.');
    return Response.json(await ingestPrivateDemoInput(db,body.fileId),{headers:{'Cache-Control':'private, no-store'}});
  }catch(error){return fiscalResponse(error);}
}
