// Cryptographic integrity precheck only. Gov.br/ICP-Brasil identity/trust and
// permitted incremental changes must be independently verified in VALIDAR ITI.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {requireFiscal} from '../consulta-drive/fiscalFirestore';
const exec=promisify(execFile);
export function parsePdfsig(output:string) {
  const blocks=output.split(/^Signature #\d+:\s*$/m).slice(1);
  requireFiscal(blocks.length>0&&blocks.length<=8&&blocks.every(b=>/^\s*- Signature Validation: Signature is Valid\.\s*$/m.test(b)),422,'Assinatura criptográfica não comprovada.');
  requireFiscal(/^\s*- Total document signed\s*$/m.test(blocks[blocks.length-1]),422,'A última assinatura não cobre o documento completo.');
  return {signatureCount:blocks.length,cryptographicIntegrity:true,trustVerified:false};
}
export async function verifyArchiveIntegrity(original:Buffer,signed:Buffer) {
  requireFiscal(signed.length>original.length&&signed.subarray(0,original.length).equals(original),422,'PDF não corresponde à revisão incremental original.');
  const dir=await mkdtemp(join(tmpdir(),'receipt-pilot-'));
  try{
    const path=join(dir,'archive.pdf');await writeFile(path,signed,{mode:0o600});
    // No untrusted arguments, no network certificate lookup, no certificate validity claim.
    const {stdout}=await exec('pdfsig',['-nocert',path],{timeout:12000,maxBuffer:128000,env:{...process.env,LC_ALL:'C'}});
    return parsePdfsig(stdout);
  }finally{await rm(dir,{recursive:true,force:true});}
}
