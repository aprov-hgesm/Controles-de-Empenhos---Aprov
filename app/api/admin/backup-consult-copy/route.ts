import { NextResponse } from 'next/server';
import { FounderAuthError, verifyFounderFirebaseRequest } from '../../../../lib/server/firebaseFounderAuth';
import { getGoogleAccessToken } from '../../../../lib/server/sectorProvisioningAdmin';
import { HGESM_WORKSPACE_ID } from '../../../../lib/hgesmWorkspace';
import firebaseConfig from '../../../../firebase-applet-config.json';
import { claimBackupCopyReservation, validDigest, validDriveId } from '../../../../lib/server/backupCopyReservation.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store, private' };
const reply = (body:object,status=200) => NextResponse.json(body,{status,headers});

async function authorized(request:Request) {
  if (process.env.PRISMA_BACKUP_COPY_ENABLED !== '1') return {error:404} as const;
  const founder = await verifyFounderFirebaseRequest(request.headers.get('authorization'));
  const uid = process.env.PRISMA_BACKUP_COPY_FOUNDER_UID?.trim();
  const folderId = process.env.PRISMA_BACKUP_COPY_FOLDER_ID?.trim();
  if (!uid || founder.uid !== uid) return {error:403} as const;
  if (!validDriveId(folderId)) return {error:503} as const;
  return {uid,folderId} as const;
}
export async function GET(request:Request) {
  try {
    const auth = await authorized(request);
    if ('error' in auth) return reply({enabled:false},auth.error);
    return reply({enabled:true,folderId:auth.folderId});
  } catch(error) { return reply({enabled:false},error instanceof FounderAuthError?error.status:503); }
}
export async function POST(request:Request) {
  try {
    const auth = await authorized(request);
    if ('error' in auth) return reply({enabled:false},auth.error);
    const raw = await request.text();
    if (raw.length > 2048) return reply({ok:false},400);
    let data:unknown;
    try { data=JSON.parse(raw); } catch { return reply({ok:false},400); }
    if (!data || typeof data!=='object' || Array.isArray(data)) return reply({ok:false},400);
    const {sourceId,sha256,candidateId}=data as Record<string,unknown>;
    if (Object.keys(data).some(k=>!['sourceId','sha256','candidateId'].includes(k))
      || !validDriveId(sourceId) || !validDigest(sha256)
      || (candidateId!==undefined && !validDriveId(candidateId))) return reply({ok:false},400);
    const token = await getGoogleAccessToken();
    // A single server-only collection, no operational collection queries or writes.
    const collectionUrl='https://firestore.googleapis.com/v1/projects/'+encodeURIComponent(firebaseConfig.projectId)
      +'/databases/'+encodeURIComponent(firebaseConfig.firestoreDatabaseId)+'/documents/backupConsultCopyReservations';
    const copyId=await claimBackupCopyReservation({
      request:(url,init)=>fetch(url,{...init,headers:{...init.headers,Authorization:'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(15000)}),
      collectionUrl,sourceId,sha256,candidateId,uid:auth.uid,folderId:auth.folderId,workspaceId:HGESM_WORKSPACE_ID
    });
    return reply({ok:true,copyId});
  } catch(error) { return reply({ok:false},error instanceof FounderAuthError?error.status:503); }
}
