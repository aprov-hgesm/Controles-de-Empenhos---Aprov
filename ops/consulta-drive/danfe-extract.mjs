// Executar somente em worker isolado, com Poppler/Tesseract disponíveis. Nunca executar scripts do PDF.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const command=(name,args)=>execFileSync(name,args,{encoding:'utf8',timeout:15000,maxBuffer:1024*1024,stdio:['ignore','pipe','pipe']});
const plain=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase();
const decimal=s=>{
  if(!/^[0-9]+(?:[,.][0-9]+)?$/.test(s))return null;
  return s.replace(',','.');
};
export function parseDanfeText(text){
  const lines=plain(text).split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  const result={itens:[],warnings:[],seriesVerified:false,reviewed:false};
  const fields={
    emitente:/^(?:EMITENTE\s+CNPJ|CNPJ\s+(?:DO\s+)?EMITENTE)\s*:?\s*([0-9A-Z.\/-]{14,18})$/,
    destinatario:/^(?:DESTINATARIO\s+CNPJ|CNPJ\s+(?:DO\s+)?DESTINATARIO)\s*:?\s*([0-9A-Z.\/-]{14,18})$/,
    serie:/^SERIE(?:\s+DA\s+NF-E)?\s*:?\s*(\d{1,3})$/,
    numero:/^(?:NUMERO(?: DA NF-E)?|NF-E\s+NUMERO|N[º°O.]?)\s*:?\s*(\d{1,9})$/,
    data:/^(?:DATA DE EMISSAO|DATA DA EMISSAO|EMISSAO)\s*:?\s*(\d{2}\/\d{2}\/\d{4}|\d{4}-\d{2}-\d{2})$/,
    total:/^(?:VALOR TOTAL DA NOTA|VALOR TOTAL DA NF-E|TOTAL DA NF-E)\s*:?\s*([0-9]+[,.]\d{2})$/,
  };
  for(const [field,re] of Object.entries(fields)){
    const hits=[...new Set(lines.map(l=>re.exec(l)?.[1]).filter(Boolean))];
    if(hits.length!==1){result.warnings.push(field+': ilegível, ausente ou divergente');continue;}
    let value=hits[0];
    if(field==='emitente'||field==='destinatario')value=value.replace(/[.\/-]/g,'');
    if(field==='data'&&value.includes('/'))value=value.split('/').reverse().join('-');
    if(field==='total')value=decimal(value);
    result[field]=value;
  }
  // Perfil textual conservador. Outros layouts seguem para conferência, sem inventar linhas.
  for(const line of lines){
    const match=/^ITEM\s*:\s*(.+?)\s+\|\s+([A-Z0-9]{1,8})\s+\|\s+([0-9,.]+)\s+\|\s+([0-9,.]+)\s+\|\s+([0-9,.]+)$/.exec(line)||/^PRODUTO\s*:\s*(.+?)\s+UNIDADE\s*:\s*([A-Z0-9]{1,8})\s+QTD\s*:\s*([0-9,.]+)\s+UNITARIO\s*:\s*([0-9,.]+)\s+TOTAL\s*:\s*([0-9,.]+)$/.exec(line);
    if(!match)continue;
    const [quantity,price,subtotal]=match.slice(3).map(decimal);
    if(quantity===null||price===null||subtotal===null){result.warnings.push('Item com valor ilegível');continue;}
    result.itens.push({description:match[1],unit:match[2],quantity,price,subtotal});
  }
  if(!result.itens.length)result.warnings.push('Itens não reconhecidos: conferir documento');
  return result;
}
export function extractDanfe(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.length<6||bytes.length>10*1024*1024||Buffer.from(bytes.subarray(0,5)).toString()!=='%PDF-')throw Error('PDF inválido');
  const dir=mkdtempSync(join(tmpdir(),'prisma-danfe-')), pdf=join(dir,'document.pdf');
  try{
    writeFileSync(pdf,bytes,{mode:0o600});
    const info=command('pdfinfo',[pdf]);
    const pages=Number(/^Pages:\s+(\d+)$/m.exec(info)?.[1]);
    if(!Number.isSafeInteger(pages)||pages<1||pages>4) return {method:'review',metadata:{itens:[],warnings:['Número de páginas exige revisão'],seriesVerified:false,reviewed:false}};
    const output=command('pdftotext',['-layout','-f','1','-l',String(pages),pdf,'-']);
    if(output.trim().length>=60)return {method:'text',metadata:parseDanfeText(output)};
    let scanned='';
    for(let p=1;p<=pages;p++){
      const base=join(dir,'page');
      command('pdftoppm',['-f',String(p),'-l',String(p),'-singlefile','-scale-to','2000','-png',pdf,base]);
      scanned+=command('tesseract',[base+'.png','stdout','-l','eng','--psm','6'])+'\n';
    }
    return {method:'ocr',metadata:parseDanfeText(scanned)};
  }catch{
    return {method:'review',metadata:{itens:[],warnings:['Extração indisponível; conferir PDF original'],seriesVerified:false,reviewed:false}};
  }finally{rmSync(dir,{recursive:true,force:true});}
}
