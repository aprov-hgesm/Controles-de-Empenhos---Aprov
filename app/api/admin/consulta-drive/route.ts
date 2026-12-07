import { HGESM_UG, HGESM_WORKSPACE_ID } from '@/lib/hgesmWorkspace';
import { FounderAuthError, verifyFounderFirebaseRequest } from '@/lib/server/firebaseFounderAuth';
import { panelRequest } from '@/features/consulta-drive/painel/service';
import { syntheticPanel } from '@/features/consulta-drive/painel/synthetic';
import {fiscalAccess,fiscalEnabled,fiscalResponse} from '@/lib/server/consulta-drive/fiscalAccess';
import {firestoreFiscalPanel} from '@/lib/server/consulta-drive/fiscalPanel';
import {openD4Originals,d4PreviewAccess,openD4PreviewOriginals} from '@/lib/server/consulta-drive/d4Runtime';
import {previewInboxEnabled} from '@/lib/server/consulta-drive/fiscalIntake';
import {FiscalError} from '@/lib/server/consulta-drive/fiscalFirestore';

const source = process.env.NODE_ENV === 'development' && process.env.PRISMA_PAINEL_FIXTURE === '1' ? syntheticPanel() : undefined;
async function handle(req: Request) {
  try {
    if(previewInboxEnabled()&&!source){
      const db=await d4PreviewAccess(req);
      if(req.method!=='GET'&&(req.method!=='POST'||(await req.clone().json().catch(()=>null))?.acao!=='conferir'))return Response.json({erro:'Confirmação e decisões bloqueadas durante o piloto.'},{status:409,headers:{'Cache-Control':'private, no-store'}});
      return await panelRequest(req,{enabled:true,allowed:db.scope,identify:async()=>db.scope,source:firestoreFiscalPanel(db,req,openD4PreviewOriginals,true)});
    }
    const operational=process.env.PRISMA_PAINEL_ATIVO==='1'&&!source&&fiscalEnabled()?firestoreFiscalPanel(await fiscalAccess(req),req,openD4Originals):source;
    return await panelRequest(req, {
      enabled: process.env.PRISMA_PAINEL_ATIVO === '1',
      allowed: { uid: process.env.PRISMA_FUNDADOR_UID || '', workspace: process.env.PRISMA_WORKSPACE || '', ug: process.env.PRISMA_UG || '' },
      async identify(request) {
        const { uid } = await verifyFounderFirebaseRequest(request.headers.get('authorization'));
        return { uid, workspace: HGESM_WORKSPACE_ID, ug: HGESM_UG };
      },
      source:operational
    });
  } catch (error) {
    if(error instanceof FiscalError)return fiscalResponse(error);
    return Response.json({ erro: error instanceof FounderAuthError ? error.message : 'Não foi possível consultar a fila.' },
      { status: error instanceof FounderAuthError ? error.status : 503, headers: { 'Cache-Control': 'private, no-store' } });
  }
}
export { handle as GET, handle as POST };
