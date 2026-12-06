import { NextResponse } from 'next/server';
import { FounderAuthError, verifyFounderFirebaseRequest } from '../../../../lib/server/firebaseFounderAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'no-store, private' };
  if (process.env.PRISMA_BACKUP_COPY_ENABLED !== '1') return NextResponse.json({ enabled:false }, { status:404, headers });
  try {
    const founder = await verifyFounderFirebaseRequest(request.headers.get('authorization'));
    const uid = process.env.PRISMA_BACKUP_COPY_FOUNDER_UID?.trim();
    const folderId = process.env.PRISMA_BACKUP_COPY_FOLDER_ID?.trim();
    if (!uid || founder.uid !== uid) return NextResponse.json({ enabled:false }, { status:403, headers });
    if (!folderId || !/^[A-Za-z0-9_-]{6,200}$/.test(folderId)) {
      return NextResponse.json({ enabled:false }, { status:503, headers });
    }
    return NextResponse.json({ enabled:true, folderId }, { headers });
  } catch (error) {
    return NextResponse.json({ enabled:false }, { status:error instanceof FounderAuthError ? error.status : 503, headers });
  }
}
