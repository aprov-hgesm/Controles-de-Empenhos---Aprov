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
function parseColumnDanfe(text){
 const lines=plain(text).split(/\r?\n/);
 const distinct=values=>[...new Set(values.filter(Boolean))];
 const field=(regex)=>{const a=distinct(lines.map(l=>regex.exec(l)?.[1]));return a.length===1?a[0]:undefined;};
 const formatted=/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/;
 const recipientAt=lines.findIndex(l=>/DESTINATARIO\s*\/\s*REMETENTE/.test(l));
 const taxAt=lines.findIndex(l=>/CALCULO DO IMPOSTO/.test(l));
 const productAt=lines.findIndex(l=>/NCM\/SH\s+CST\s+CFOP\s+UNI\s+QTDE\s+V\. UNIT\./.test(l));
 if(recipientAt<0||taxAt<=recipientAt||productAt<=taxAt)return null;
 const issuerIds=distinct(lines.slice(0,recipientAt).filter(l=>!l.includes('CNPJ')).map(l=>formatted.exec(l)?.[0]));
 const recipientLine=lines.slice(recipientAt,taxAt).find(l=>formatted.test(l)&&/\d{2}\/\d{2}\/\d{4}/.test(l));
 const totalAt=lines.slice(taxAt,productAt).findIndex(l=>l.includes('VALOR TOTAL DA NOTA'));
 const totalLine=totalAt>=0?lines[taxAt+totalAt+1]:'';
 const total=/([0-9]+,[0-9]{2})\s*$/.exec(totalLine||'')?.[1];
 const result={itens:[],warnings:[],seriesVerified:false,reviewed:false};
 const values={emitente:issuerIds.length===1?issuerIds[0].replace(/[.\/-]/g,''):undefined,destinatario:recipientLine?formatted.exec(recipientLine)?.[0].replace(/[.\/-]/g,''):undefined,numero:field(/\bN[º°O.]?\s+(\d{1,9})\s*$/),serie:field(/SERIE NF-E\s+(\d{1,3})\s*$/),data:recipientLine?/\b(\d{2}\/\d{2}\/\d{4})\b/.exec(recipientLine)?.[1].split('/').reverse().join('-'):undefined,total:total?decimal(total):undefined};
 for(const [k,v] of Object.entries(values)){if(v)result[k]=v;else result.warnings.push(k+': ilegível, ausente ou divergente');}
 const keys=distinct(lines.slice(0,recipientAt).map(l=>/\b(\d{44})\b/.exec(l)?.[1]));
 if(keys.length!==1||!result.emitente||keys[0].slice(6,20)!==result.emitente||Number(keys[0].slice(22,25))!==Number(result.serie)||Number(keys[0].slice(25,34))!==Number(result.numero))result.warnings.push('Identidade da chave de acesso exige revisão');
 for(const l of lines.slice(productAt+1)){
  const m=/^\s*\d+\s{2,}(.+?)\s{2,}\d{8}\s+\d{2,3}\s+\d{4}\s+([A-Z0-9]{1,8})\s+(\d+[,.]\d+)\s+(\d+[,.]\d+)\s+(\d+[,.]\d+)\s+/.exec(l);
  if(!m)continue;
  const [quantity,price,subtotal]=m.slice(3).map(decimal);
  if(!quantity||!price||!subtotal){result.warnings.push('Item com valor ilegível');continue;}
  result.itens.push({description:m[1],unit:m[2],quantity,price,subtotal});
 }
 if(!result.itens.length)result.warnings.push('Itens não reconhecidos: conferir documento');
 const cents=v=>{if(!/^\d+\.\d{2}$/.test(v||''))return null;return BigInt(v.replace('.',''));};
 if(!result.itens.length||result.itens.some(i=>cents(i.subtotal)===null)||cents(result.total)===null||result.itens.reduce((sum,i)=>sum+(cents(i.subtotal)??0n),0n)!==cents(result.total))result.warnings.push('Soma dos itens difere do total ou não pôde ser verificada');
 return result;
}
export function parseDanfeText(text){
 const column=parseColumnDanfe(text);if(column)return column;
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
