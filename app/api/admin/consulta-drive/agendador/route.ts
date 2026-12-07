import {d4Schedule} from '@/lib/server/consulta-drive/d4Runtime';
import {fiscalResponse} from '@/lib/server/consulta-drive/fiscalAccess';
export const runtime='nodejs';export const dynamic='force-dynamic';export const maxDuration=300;
export async function POST(req:Request){try{return Response.json(await d4Schedule(req),{headers:{'Cache-Control':'private, no-store'}});}catch(e){return fiscalResponse(e);}}
