import {d4Authorize,d4Status} from '@/lib/server/consulta-drive/d4Runtime';
import {fiscalResponse} from '@/lib/server/consulta-drive/fiscalAccess';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(req:Request){try{return Response.json(await d4Status(req),{headers:{'Cache-Control':'private, no-store'}});}catch(e){return fiscalResponse(e);}}
export async function POST(req:Request){try{return Response.json(await d4Authorize(req),{headers:{'Cache-Control':'private, no-store'}});}catch(e){return fiscalResponse(e);}}
