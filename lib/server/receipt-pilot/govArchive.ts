// Cryptographic integrity precheck only. Gov.br/ICP-Brasil identity/trust and
// permitted incremental changes are not a certification of trust. Archive status
// confirms receipt and this local check, not a claim of validation by ITI.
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
  const signerNames=blocks.map(b=>b.match(/^\s*- Signer Certificate Common Name:\s*(.+)$/m)?.[1]?.trim()||'');
  requireFiscal(signerNames.every(Boolean),422,'Identidade do certificado não identificada.');
  return {signatureCount:blocks.length,signerNames,cryptographicIntegrity:true,trustVerified:false};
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

// Exact normalized name, allowing only a trailing CPF commonly encoded in a
// Brazilian certificate CN. This is a name correspondence check, not identity/trust certification.
export function matchesCertificateName(cert:string,expected:string){
 const normalized=(v:string)=>v.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/\s+/g,' ').trim();
 const received=normalized(cert).replace(/[: ]+\d{3}\.?\d{3}\.?\d{3}-?\d{2}$/,'').trim();
 return !!received&&received===normalized(expected);
}

// The direct route is stricter than the legacy Google-evidence upload: trust
// only the official Gov.br root. An uploaded/self-signed certificate must
// never become a trust anchor. All processing is local; no document is sent
// to the ITI or another external API. OCSP is intentionally not represented
// as verified; the public original remains available for independent VALIDAR.
import {GOV_CHAIN} from './govTrust.mjs';
import {PDFDocument,PDFRef,PDFDict,PDFArray,PDFRawStream,PDFName,PDFNumber,PDFHexString} from 'pdf-lib';
import {createHash} from 'node:crypto';

export function directGovSignature(output:string){
 const result=parsePdfsig(output);
 requireFiscal(result.signatureCount===1,422,'É necessária uma única assinatura digital.');
 const stamp=output.match(/^\s*- Signing Time:\s*(.+)$/m)?.[1]?.trim();
 const signingTime=stamp?Date.parse(stamp+' UTC'):NaN;
 requireFiscal(Number.isFinite(signingTime),422,'Data da assinatura digital indisponível.');
 return {...result,signingTime,revocationVerified:false};
}

// Compare the effective page content and its referenced resources, not only
// the original byte prefix (an incremental update can replace page objects).
// Signature widgets may be added; other alterations/annotations fail closed.
export async function declarationContentFingerprint(bytes:Buffer,allowSignature:boolean){
 const doc=await PDFDocument.load(bytes,{updateMetadata:false,throwOnInvalidObject:true});
 const digest=createHash('sha256');
 const visited=new Set<string>();
 const encode=(obj:any,depth:number)=>{
   requireFiscal(depth<80,422,'Estrutura PDF inválida.');
   if(obj==null){digest.update('null');return;}
   if(obj instanceof PDFRef){
     const key=obj.toString();digest.update(key);
     if(visited.has(key))return;
     visited.add(key);encode(doc.context.lookup(obj),depth+1);return;
   }
   if(obj instanceof PDFRawStream){digest.update('stream');encode(obj.dict,depth+1);digest.update(obj.getContents());return;}
   if(obj instanceof PDFDict){digest.update('dict');for(const key of obj.keys().sort((a,b)=>a.toString().localeCompare(b.toString()))){digest.update(key.toString());encode(obj.get(key),depth+1);}return;}
   if(obj instanceof PDFArray){digest.update('array');for(const v of obj.asArray())encode(v,depth+1);return;}
   digest.update(obj.toString());
 };
 // Reject catalog-level replacement/JavaScript or optional-content changes.
 const catalog=doc.catalog;
 for(const key of catalog.keys().sort((a,b)=>a.toString().localeCompare(b.toString()))){
   if(['/Pages','/AcroForm','/Perms','/Extensions','/Version'].includes(key.toString()))continue;
   digest.update(key.toString());
   if(key.toString()==='/OpenAction'){const action=catalog.get(key);requireFiscal(action instanceof PDFArray,422,'Ação de abertura inesperada.');digest.update(action.toString());}
   else if(key.toString()==='/StructTreeRoot')digest.update(catalog.get(key)?.toString()||'');
   else encode(catalog.get(key),0);
 }
 const acro=catalog.get(PDFName.of('AcroForm'));
 if(acro){const fields=doc.context.lookup(acro,PDFDict);requireFiscal(!fields.get(PDFName.of('XFA'))&&!fields.get(PDFName.of('AA')),422,'Formulário eletrônico inesperado.');}
 const pages=doc.getPages();digest.update(String(pages.length));
 let widgets=0;
 for(const page of pages){
   // Include all effective page properties, excluding signature annotations
   // and parent pointer (whose inherited boxes/resources are included below).
   const node=page.node;
   for(const key of node.keys().sort((a,b)=>a.toString().localeCompare(b.toString()))){
     if(['/Annots','/Parent'].includes(key.toString()))continue;
     digest.update(key.toString());encode(node.get(key),0);
   }
   encode(node.Resources(),0);encode(node.MediaBox(),0);encode(node.CropBox(),0);encode(node.Rotate(),0);
   const annots=node.Annots();
   if(annots)for(const ref of annots.asArray()){
     const a=doc.context.lookup(ref,PDFDict);
     const type=a.get(PDFName.of('Subtype'))?.toString();
     const parent=a.get(PDFName.of('Parent'));
     const fieldType=a.get(PDFName.of('FT'))?.toString()||(parent?doc.context.lookup(parent,PDFDict).get(PDFName.of('FT'))?.toString():undefined);
     requireFiscal(allowSignature&&type==='/Widget'&&fieldType==='/Sig'&&!a.get(PDFName.of('A'))&&!a.get(PDFName.of('AA')),422,'PDF inclui anotações ou alterações não autorizadas.');
     widgets++;
   }
 }
 requireFiscal(allowSignature?widgets>=1:widgets===0,422,'Campo de assinatura não reconhecido.');
 return digest.digest('hex');
}
// Exactly one signature widget and exact ByteRange: extract the detached CMS
// plus precisely the bytes it covered. PDFsig independently validates the
// same signature; OpenSSL then verifies its chain against ONLY the pinned root.
export async function extractDeclarationCms(bytes:Buffer){
 const doc=await PDFDocument.load(bytes,{updateMetadata:false,throwOnInvalidObject:true});
 const signatures:PDFDict[]=[];
 for(const page of doc.getPages())for(const ref of page.node.Annots()?.asArray()||[]){
  const a=doc.context.lookup(ref,PDFDict),parent=a.get(PDFName.of('Parent'));
  const field=a.get(PDFName.of('V'))?a:parent?doc.context.lookup(parent,PDFDict):a;
  const v=field.get(PDFName.of('V'));
  if(v&&field.get(PDFName.of('FT'))?.toString()==='/Sig')signatures.push(doc.context.lookup(v,PDFDict));
 }
 requireFiscal(signatures.length===1,422,'Campo de assinatura digital não identificado.');
 const sig=signatures[0],range=sig.lookup(PDFName.of('ByteRange'),PDFArray),contents=sig.lookup(PDFName.of('Contents'),PDFHexString);
 const r=range.asArray().map(x=>x instanceof PDFNumber?x.asNumber():NaN);
 requireFiscal(r.length===4&&r.every(Number.isSafeInteger)&&r[0]===0&&r[1]>0&&r[2]>r[1]&&r[3]>0&&r[2]+r[3]===bytes.length,422,'A assinatura não cobre integralmente a declaração.');
 const gap=bytes.subarray(r[1],r[2]).toString('ascii');
 requireFiscal(/^<[a-fA-F0-9\s]+>$/.test(gap)&&Buffer.from(gap.slice(1,-1).replace(/\s/g,''),'hex').equals(Buffer.from(contents.asBytes())),422,'Intervalo criptográfico incompatível.');
 return {cms:Buffer.from(contents.asBytes()),content:Buffer.concat([bytes.subarray(0,r[1]),bytes.subarray(r[2])])};
}
async function initGovTrust(dir:string){
 await writeFile(join(dir,'root.pem'),GOV_CHAIN[0],{mode:0o600});
 await writeFile(join(dir,'intermediates.pem'),GOV_CHAIN.slice(1).join('\n'),{mode:0o600});
 // The self-signed root and intermediates must form the exact bundled chain.
 await exec('openssl',['verify','-CAfile',join(dir,'root.pem'),'-no-CApath','-no-CAstore','-untrusted',join(dir,'intermediates.pem'),join(dir,'intermediates.pem')],{timeout:5000});
}
export async function directGovPreflight(){
 const dir=await mkdtemp(join(tmpdir(),'receipt-gov-trust-'));
 try{await initGovTrust(dir);await exec('pdfsig',['-v'],{timeout:5000});}
 finally{await rm(dir,{recursive:true,force:true});}
}
export async function verifyDirectGovArchive(original:Buffer,signed:Buffer){
 requireFiscal(signed.length>original.length&&signed.subarray(0,original.length).equals(original),422,'PDF não corresponde à declaração original.');
 const dir=await mkdtemp(join(tmpdir(),'receipt-gov-direct-'));
 try{
  const path=join(dir,'signed.pdf');
  await writeFile(path,signed,{mode:0o600});
  const {stdout}=await exec('pdfsig',['-nocert',path],{timeout:12000,maxBuffer:128000,env:{...process.env,LC_ALL:'C',TZ:'UTC'}});
  const result=directGovSignature(stdout);
  const extracted=await extractDeclarationCms(signed);
  await initGovTrust(dir);
  const cms=join(dir,'signature.der'),content=join(dir,'content.bin');
  await Promise.all([writeFile(cms,extracted.cms,{mode:0o600}),writeFile(content,extracted.content,{mode:0o600})]);
  try{
   await exec('openssl',['cms','-verify','-binary','-inform','DER','-in',cms,'-content',content,'-CAfile',join(dir,'root.pem'),'-no-CApath','-no-CAstore','-certfile',join(dir,'intermediates.pem'),'-purpose','any','-attime',String(Math.floor(result.signingTime/1000)),'-out','/dev/null'],{timeout:12000,maxBuffer:128000});
  }catch{requireFiscal(false,422,'Não foi possível comprovar a cadeia de confiança Gov.br.');}
  requireFiscal(await declarationContentFingerprint(original,false)===await declarationContentFingerprint(signed,true),422,'Conteúdo da declaração alterado durante a assinatura.');
  return {...result,trustVerified:true};
 }finally{await rm(dir,{recursive:true,force:true});}
}
