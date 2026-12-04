import { HGESM_UG, HGESM_WORKSPACE_ID } from '@/lib/hgesmWorkspace';
import { FounderAuthError, verifyFounderFirebaseRequest } from '@/lib/server/firebaseFounderAuth';
import { panelRequest } from '@/features/consulta-drive/painel/service';
import { syntheticPanel } from '@/features/consulta-drive/painel/synthetic';

const source = process.env.NODE_ENV === 'development' && process.env.PRISMA_PAINEL_FIXTURE === '1' ? syntheticPanel() : undefined;
async function handle(req: Request) {
  try {
    return await panelRequest(req, {
      enabled: process.env.PRISMA_PAINEL_ATIVO === '1',
      allowed: { uid: process.env.PRISMA_FUNDADOR_UID || '', workspace: process.env.PRISMA_WORKSPACE || '', ug: process.env.PRISMA_UG || '' },
      async identify(request) {
        const { uid } = await verifyFounderFirebaseRequest(request.headers.get('authorization'));
        return { uid, workspace: HGESM_WORKSPACE_ID, ug: HGESM_UG };
      },
      source
    });
  } catch (error) {
    return Response.json({ erro: error instanceof FounderAuthError ? error.message : 'Não foi possível consultar a fila.' },
      { status: error instanceof FounderAuthError ? error.status : 503, headers: { 'Cache-Control': 'private, no-store' } });
  }
}
export { handle as GET, handle as POST };
