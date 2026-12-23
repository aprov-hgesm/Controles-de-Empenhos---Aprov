import {verifyReceiptDeploymentToken} from '@/lib/server/receipt-pilot/preflight-auth.mjs';
import {receiptPilotPreflight} from '@/lib/server/receipt-pilot/service';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
export async function GET(req:Request){
  try { await verifyReceiptDeploymentToken(req.headers.get('authorization')); }
  catch { return Response.json({ready:false},{status:401,headers}); }
  if(process.env.K_SERVICE!=='emprovex-cloudrun-candidate'||!process.env.K_REVISION)return Response.json({ready:false},{status:503,headers});
  try { return Response.json(await receiptPilotPreflight(),{headers}); }
  catch { return Response.json({ready:false},{status:503,headers}); }
}
