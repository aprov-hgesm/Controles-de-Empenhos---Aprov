import {createRemoteJWKSet,jwtVerify} from 'jose';
import config from '@/firebase-applet-config.json';
import {HGESM_SECTOR_EMAIL} from '@/lib/hgesmWorkspace';
import {createRuntimeProducer} from '@/ops/consulta-drive/producer.mjs';
import {realSource} from '@/lib/server/consulta-drive/realSource.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const keys=createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
export async function GET(request:Request){
 return realSource(request,{
  env:process.env,
  verifyPublisher:async(token:string|null,audience:string)=>{
   if(!token||token.length>16000)throw Error('IDENTIDADE_NEGADA');
   const {payload}=await jwtVerify(token,keys,{issuer:['https://accounts.google.com','accounts.google.com'],audience,algorithms:['RS256'],requiredClaims:['sub','iat','exp','email','email_verified'],maxTokenAge:'1h'});
   if(payload.email_verified!==true)throw Error('IDENTIDADE_NEGADA');
   return {email:payload.email,sub:payload.sub};
  },
  createProducer:()=>createRuntimeProducer({env:{...process.env,PRISMA_DRIVE_HOMOLOG:'1'},project:config.projectId,database:config.firestoreDatabaseId,expectedEmail:HGESM_SECTOR_EMAIL}),
 });
}
