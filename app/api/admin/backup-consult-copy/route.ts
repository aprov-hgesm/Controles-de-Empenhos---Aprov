import { NextResponse } from 'next/server';
import { FounderAuthError, verifyFounderFirebaseRequest } from '../../../../lib/server/firebaseFounderAuth';
import { getGoogleAccessToken, verifyFounderSession } from '../../../../lib/server/sectorProvisioningAdmin';
import { HGESM_WORKSPACE_ID, HGESM_SECTOR_EMAIL } from '../../../../lib/hgesmWorkspace';
import firebaseConfig from '../../../../firebase-applet-config.json';
import { claimBackupCopyReservation, validDigest, validDriveId } from '../../../../lib/server/backupCopyReservation.mjs';
import { readBackupCopySetup, ensureBackupCopySetup } from '../../../../lib/server/backupCopySetup.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store, private' };
const reply = (body:object,status=200) => NextResponse.json(body,{status,headers});
const root='https://firestore.googleapis.com/v1/projects/'+encodeURIComponent(firebaseConfig.projectId)
  +'/databases/'+encodeURIComponent(firebaseConfig.firestoreDatabaseId)+'/documents';

async function authorized(request:Request) {
  if (process.env.PRISMA_BACKUP_COPY_ENABLED !== '1') return {error:404} as const;
  const founder = await verifyFounderFirebaseRequest(request.headers.get('authorization'));
  const uid = process.env.PRISMA_BACKUP_COPY_FOUNDER_UID?.trim();
  const folderId = process.env.PRISMA_BACKUP_COPY_FOLDER_ID?.trim();
  if (!uid || founder.uid !== uid) return {error:403} as const;
  if (folderId && !validDriveId(folderId)) return {error:503} as const;
  return {uid,folderId} as const;
}
async function storeContext(uid:string) {
  const token=await getGoogleAccessToken();
  return {store:(url:string,init:RequestInit)=>fetch(url,{...init,headers:{...init.headers,Authorization:'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(15000)}),
    settingsUrl:root+'/backupConsultCopySettings',uid,workspaceId:HGESM_WORKSPACE_ID};
}
export async function GET(request:Request) {
  try {
    const auth = await authorized(request);
    if ('error' in auth) return reply({enabled:false},auth.error);
    if (auth.folderId) return reply({enabled:true,folderId:auth.folderId});
    const config=await readBackupCopySetup(await storeContext(auth.uid));
    return config?.ready?reply({enabled:true,folderId:config.folderId}):reply({enabled:true,setupRequired:true});
  } catch(error) { return reply({enabled:false},error instanceof FounderAuthError?error.status:503); }
}
export async function POST(request:Request) {
  try {
    const auth = await authorized(request);
    if ('error' in auth) return reply({enabled:false},auth.error);
    const raw = await request.text();
    if (raw.length > 8192) return reply({ok:false},400);
    let data:unknown;
    try { data=JSON.parse(raw); } catch { return reply({ok:false},400); }
    if (!data || typeof data!=='object' || Array.isArray(data)) return reply({ok:false},400);
    const body=data as Record<string,unknown>;
    if(body.action==='setup'){
      if(auth.folderId || Object.keys(body).some(k=>!['action','driveAccessToken'].includes(k))
        || typeof body.driveAccessToken!=='string' || !/^[A-Za-z0-9._~+\/=-]{20,4096}$/.test(body.driveAccessToken))return reply({ok:false},400);
      // Recheck current account in Identity Toolkit, not just the signed session.
      const founder=await verifyFounderSession(request.headers.get('authorization')!.slice(7));
      if(founder.uid!==auth.uid)return reply({ok:false},403);
      const driveToken=body.driveAccessToken;
      const context=await storeContext(auth.uid);
      const folderId=await ensureBackupCopySetup({...context,email:HGESM_SECTOR_EMAIL,
        request:async(path,init={},allowed=[])=>{
          const response=await fetch('https://www.googleapis.com/drive/v3/'+path,{...init,headers:{...init.headers,Authorization:'Bearer '+driveToken},cache:'no-store',signal:AbortSignal.timeout(15000)});
          if(!response.ok&&!allowed.includes(response.status))throw Error('DRIVE_SETUP_UNAVAILABLE');
          return response;
        }});
      return reply({ok:true,folderId});
    }
    const {sourceId,sha256,candidateId}=body;
    if (Object.keys(body).some(k=>!['sourceId','sha256','candidateId'].includes(k))
      || !validDriveId(sourceId) || !validDigest(sha256)
      || (candidateId!==undefined && !validDriveId(candidateId))) return reply({ok:false},400);
    const context=await storeContext(auth.uid);
    const config=auth.folderId?null:await readBackupCopySetup(context);
    const folderId=auth.folderId||(config?.ready?config.folderId:null);
    if(!folderId)return reply({ok:false},409);
    const copyId=await claimBackupCopyReservation({
      request:context.store,collectionUrl:root+'/backupConsultCopyReservations',sourceId,sha256,candidateId,uid:auth.uid,folderId,workspaceId:HGESM_WORKSPACE_ID
    });
    return reply({ok:true,copyId});
  } catch(error) { return reply({ok:false},error instanceof FounderAuthError?error.status:503); }
}
