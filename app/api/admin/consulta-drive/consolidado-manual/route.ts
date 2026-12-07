import {verifyFounderFirebaseRequest} from '@/lib/server/firebaseFounderAuth';
import {manualPublication} from '@/lib/server/consulta-drive/manualBridge.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=300;
export async function POST(request:Request){
 return manualPublication(request,{env:process.env,verifyFounder:verifyFounderFirebaseRequest});
}
