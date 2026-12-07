import {fiscalAccess,fiscalEnabled,fiscalResponse} from '@/lib/server/consulta-drive/fiscalAccess';
import {stageFiscalPdf} from '@/lib/server/consulta-drive/fiscalStage';
import {enqueueReviewedFiscal} from '@/lib/server/consulta-drive/fiscalReceipt';
import {verifyDefinitivePdf} from '@/lib/server/consulta-drive/fiscalPdf';
import {requireFiscal} from '@/lib/server/consulta-drive/fiscalFirestore';
export const runtime='nodejs';export const dynamic='force-dynamic';
// Reviewed handoff from the private PDF/photo input worker; never an automatic financial confirmation.
export async function POST(request:Request){
  try{
    if(!fiscalEnabled())return Response.json({erro:'Entrada fiscal bloqueada.'},{status:409,headers:{'Cache-Control':'private, no-store'}});
    const db=await fiscalAccess(request);
    const length=Number(request.headers.get('content-length')||0);
    requireFiscal(Number.isFinite(length)&&length<=11*1024*1024,413,'Arquivo acima do limite.');
    const form=await request.formData();
    const origin=form.get('origin'),empenho=String(form.get('empenho')||'');
    requireFiscal(origin==='gmail-pdf'||origin==='foto-pdf',422,'Origem inválida.');
    const metadata=JSON.parse(String(form.get('metadata')||'null'));
    requireFiscal(metadata?.seriesVerified===true&&metadata?.reviewed===true,422,'Documento precisa de conferência antes de ser encaminhado ao registro definitivo.');
    form.set('emitente',String(metadata.emitente||''));form.set('serie',String(metadata.serie||''));form.set('numero',String(metadata.numero||''));
    const pdf=await stageFiscalPdf(db,request,form);
    const xml=form.get('xmlMetadata');
    const result=await enqueueReviewedFiscal(db,{metadata,pdf,empenho,origin,...(typeof xml==='string'?{xml:JSON.parse(xml)}:{})},p=>verifyDefinitivePdf(db,request,p));
    return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
  }catch(error){return fiscalResponse(error);}
}
