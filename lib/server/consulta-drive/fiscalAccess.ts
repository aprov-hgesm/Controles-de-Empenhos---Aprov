import { HGESM_WORKSPACE_ID,HGESM_UG } from '../../hgesmWorkspace';
import {verifyFounderSession} from '../sectorProvisioningAdmin';
import {verifyFounderFirebaseRequest} from '../firebaseFounderAuth';
import {FiscalFirestore,FiscalError,requireFiscal,fiscalEmulator} from './fiscalFirestore';
export async function fiscalAccess(req:Request){
  const {uid}=await verifyFounderFirebaseRequest(req.headers.get('authorization'));
  requireFiscal(!!process.env.PRISMA_FUNDADOR_UID&&uid===process.env.PRISMA_FUNDADOR_UID&&process.env.PRISMA_WORKSPACE===HGESM_WORKSPACE_ID&&process.env.PRISMA_UG===HGESM_UG,403,'Acesso fiscal restrito ao fundador e à UG autorizada.');
  if(!fiscalEmulator()){const live=await verifyFounderSession(req.headers.get('authorization')!.slice(7));requireFiscal(live.uid===uid,403,'Sessão alterada.');}
  return FiscalFirestore.open({uid,workspace:HGESM_WORKSPACE_ID,ug:HGESM_UG});
}
export function fiscalEnabled(){
  // Even a test flag cannot direct calls to a real project from an emulator process.
  if(process.env.PRISMA_FISCAL_EMULATOR==='1')fiscalEmulator();
  return process.env.PRISMA_FISCAL_CONFIRMATION==='1';
}
export function fiscalResponse(e:unknown){
  const status=e instanceof FiscalError?e.status:typeof e==='object'&&e&&'status'in e&&[401,403].includes(Number(e.status))?Number(e.status):503;
  return Response.json({erro:e instanceof FiscalError?e.message:status===401||status===403?'Acesso fiscal não autorizado.':'Operação fiscal indisponível.'},{status,headers:{'Cache-Control':'private, no-store'}});
}
