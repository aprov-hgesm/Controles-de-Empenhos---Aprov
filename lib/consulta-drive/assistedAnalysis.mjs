// Untrusted auxiliary analysis. Never grants authorization, creates a fiscal record or writes a balance.
const norm=v=>typeof v==='string'?v.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().replace(/\s+/g,' ').toUpperCase():'';
const digits=v=>typeof v==='string'?v.replace(/[.\/-]/g,''):'';
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_.~-]{1,100}$/.test(v);
const amount=v=>{
 if(typeof v!=='string'&&typeof v!=='number')return null;
 const s=String(v).replace(',','.');
 if(!/^\d{1,15}(?:\.\d{1,10})?$/.test(s))return null;
 const [a,b='']=s.split('.');return BigInt(a+b.padEnd(10,'0'));
};
const formatted=v=>{const s=v.toString().padStart(11,'0');return s.slice(0,-10)+(s.slice(-10).replace(/0+$/,'')?'.'+s.slice(-10).replace(/0+$/,''):'');};
const eq=(a,b)=>amount(a)!==null&&amount(a)===amount(b);
const allowedStatus=new Set(['Ativo','Urgente','Sem Movimentação']);
export function validateAssistedAnalysis(raw,sha,metadata,empenhos){
 const empty=()=>[];
 if(!raw||typeof raw!=='object'||raw.version!==1||raw.sha256!==sha||!/^[a-f0-9]{64}$/.test(sha||'')||!metadata||
   !/^\d{14}$/.test(digits(metadata.emitente))||digits(raw.emitente)!==digits(metadata.emitente)||
   !/^\d{1,9}$/.test(String(metadata.numero))||!eq(raw.numero,metadata.numero)||!/^\d{1,3}$/.test(String(metadata.serie))||!eq(raw.serie,metadata.serie)||
   raw.emissao!==metadata.data||!eq(raw.total,metadata.total)||!Array.isArray(metadata.itens)||!metadata.itens.length||metadata.itens.length>100||
   !Array.isArray(raw.candidatos)||raw.candidatos.length>10||!Array.isArray(empenhos))return empty();
 const out=[],seen=new Set();
 for(const proposed of raw.candidatos){
  if(!proposed||!id(proposed.empenho)||seen.has(proposed.empenho)||!Array.isArray(proposed.itens)||proposed.itens.length!==metadata.itens.length)continue;
  seen.add(proposed.empenho);
  const ne=empenhos.find(e=>e.id===proposed.empenho);
  if(!ne||digits(ne.supplierCnpj)!==digits(metadata.emitente)||!allowedStatus.has(ne.status)||!Number.isSafeInteger(ne.revision)||ne.revision<1||!Array.isArray(ne.items))continue;
  const used=new Set(),lines=new Set(),mapped=[];
  for(const link of proposed.itens){
   if(!link||!Number.isSafeInteger(link.linha)||link.linha<1||link.linha>metadata.itens.length||lines.has(link.linha)||!id(link.itemId)||used.has(link.itemId))break;
   const line=metadata.itens[link.linha-1],matches=ne.items.filter(i=>i.id===link.itemId);
   if(!line||matches.length!==1)break;
   const item=matches[0],q=amount(line.quantity),price=amount(line.price),ordered=amount(item.quantity),received=amount(item.received);
   if(!norm(line.description)||norm(link.descricaoOriginal)!==norm(line.description)||!norm(item.name)||!norm(line.unit)||norm(link.unidade)!==norm(line.unit)||norm(item.unit)!==norm(line.unit)||
     !eq(link.quantidade,line.quantity)||!eq(link.preco,line.price)||price===null||!eq(item.unitPrice,line.price)||q===null||q<=0n||ordered===null||received===null||ordered-received<q)break;
   lines.add(link.linha);used.add(item.id);
   mapped.push({empenho:ne.id,item:item.id,linha:link.linha,unidade:String(item.unit),saldo:formatted(ordered-received),preco:formatted(price),descricaoOficial:String(item.name),motivo:'Vínculo assistido; CNPJ, unidade, preço e saldo conferidos no servidor.',situacao:'revisao',revisao:ne.revision,assistida:true,fornecedor:String(ne.supplier||'')});
  }
  if(mapped.length===metadata.itens.length)out.push(...mapped.sort((a,b)=>a.linha-b.linha));
 }
 return out;
}
export function normalizeReviewedMetadata(metadata,mapping){
 if(!Array.isArray(metadata?.itens)||!Array.isArray(mapping)||metadata.itens.length!==mapping.length)return null;
 const sorted=[...mapping].sort((a,b)=>a.linha-b.linha);
 if(sorted.some((m,i)=>m.linha!==i+1||!norm(m.descricaoOficial)||!id(m.item)))return null;
 // Preserve the source quantities/prices; canonical text and IDs are taken only from the live NE.
 return {...metadata,reviewed:false,seriesVerified:false,itens:metadata.itens.map((line,i)=>({...line,description:sorted[i].descricaoOficial,itemId:sorted[i].item}))};
}
