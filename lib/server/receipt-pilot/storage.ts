// Bounded, immutable, server-only pilot artefacts; no public Drive link or client upload trust.
import { FiscalFirestore, FiscalTransaction, requireFiscal } from '../consulta-drive/fiscalFirestore';
import { pdfHash } from './pdf';
const CHUNK = 180_000;
export const MAX_BATCH_PDF_BYTES = 2_500_000;
export type FileRef = {id:string; sha256:string; size:number; parts:number};
export type PreparedFile = {ref:FileRef; chunks:{path:string;data:{index:number;data:string}}[]};
export function prepareFile(db:FiscalFirestore,id:string,bytes:Uint8Array):PreparedFile {
  requireFiscal(bytes.length>5 && bytes.length<=MAX_BATCH_PDF_BYTES && Buffer.from(bytes.subarray(0,5)).toString()==='%PDF-',422,'PDF fora do limite seguro do piloto.');
  const chunks:PreparedFile['chunks']=[];
  for(let offset=0;offset<bytes.length;offset+=CHUNK){
    const index=chunks.length;
    chunks.push({path:db.path('receiptPilotFiles',id+'-'+index),data:{index,data:Buffer.from(bytes.subarray(offset,offset+CHUNK)).toString('base64')}});
  }
  return {ref:{id,sha256:pdfHash(bytes),size:bytes.length,parts:chunks.length},chunks};
}
export async function checkNewFiles(tx:FiscalTransaction,files:PreparedFile[]) {
  const paths=files.flatMap(f=>f.chunks.map(c=>c.path));
  requireFiscal(new Set(paths).size===paths.length && (await tx.getMany(paths)).every(x=>!x),409,'Arquivo já existe.');
}
export function writeFiles(tx:FiscalTransaction,files:PreparedFile[]){
  for(const file of files)for(const chunk of file.chunks)tx.put(chunk.path,chunk.data);
}
export async function readFile(db:FiscalFirestore,ref:FileRef) {
  requireFiscal(ref && Number.isInteger(ref.parts)&&ref.parts>=1&&ref.parts<=Math.ceil(MAX_BATCH_PDF_BYTES/CHUNK)&&ref.size<=MAX_BATCH_PDF_BYTES,503,'Referência inválida.');
  const chunks=await Promise.all(Array.from({length:ref.parts},(_,i)=>db.get(db.path('receiptPilotFiles',ref.id+'-'+i))));
  const bytes=Buffer.concat(chunks.map((c,i)=>{
    requireFiscal(c?.data.index===i && typeof c.data.data==='string',503,'Arquivo incompleto.');
    return Buffer.from(c.data.data,'base64');
  }));
  requireFiscal(bytes.length===ref.size && pdfHash(bytes)===ref.sha256,409,'Integridade do arquivo divergente.');
  return bytes;
}
