import {HGESM_WORKSPACE_ID,HGESM_UG} from '@/lib/hgesmWorkspace';
import {verifyFounderFirebaseRequest} from '@/lib/server/firebaseFounderAuth';
import {consolidatedInterfaceStatus} from '@/lib/server/consulta-drive/consolidadoInterface.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function GET(request:Request){
  return consolidatedInterfaceStatus(request,{
    env:process.env,verifyFounder:verifyFounderFirebaseRequest,workspace:HGESM_WORKSPACE_ID,ug:HGESM_UG,
  });
}
