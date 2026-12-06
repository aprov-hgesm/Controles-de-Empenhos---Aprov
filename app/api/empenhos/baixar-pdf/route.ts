import {fiscalAccess,fiscalResponse} from '@/lib/server/consulta-drive/fiscalAccess';
import {fiscalEmulator,requireFiscal} from '@/lib/server/consulta-drive/fiscalFirestore';
import {registeredEmpenhoPdf} from '@/lib/server/consulta-drive/empenhoPdfDownload';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(request:Request){
  try{requireFiscal(fiscalEmulator(),409,'Consulta de NE restrita à homologação.');return await registeredEmpenhoPdf(await fiscalAccess(request),request);}
  catch(error){return fiscalResponse(error);}
}
