// W00 homologação isolada: persistência SQLite transacional; nunca aponta ao Firestore produtivo.
// Manual e importação usam o MESMO limite transacional, sem liberar o endpoint operacional.
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';
const hooks=registerHooks({resolve(id,ctx,next){return next(id==='./invoiceIdentity'&&ctx.parentURL?.endsWith('/danfeIdentity.ts')?id+'.ts':id,ctx);}});
const {fiscalIdentity,fiscalKey,classifyFiscalCollision}=await import('../../lib/danfeIdentity.ts').finally(()=>hooks.deregister());
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const maxBytes = 10 * 1024 * 1024;
const scoped = s => typeof s?.workspace === 'string' && /^[a-z0-9-]{2,48}$/.test(s.workspace) && /^\d{6}$/.test(s.ug);
function check(ok, message) { if (!ok) throw Error(message); }
export function openDanfeStore(path, authorize, expectedRecipient) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout=10000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS danfe_documents(workspace TEXT, ug TEXT, hash TEXT, bytes BLOB NOT NULL, PRIMARY KEY(workspace,ug,hash));
    CREATE TABLE IF NOT EXISTS danfe_queue(workspace TEXT, ug TEXT, id TEXT, identity TEXT, metadata TEXT NOT NULL, hash TEXT NOT NULL, origin TEXT NOT NULL, state TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, reason TEXT, PRIMARY KEY(workspace,ug,id), UNIQUE(workspace,ug,hash));
    CREATE TABLE IF NOT EXISTS danfe_evidence(workspace TEXT, ug TEXT, queue_id TEXT, hash TEXT, origin TEXT, metadata TEXT, PRIMARY KEY(workspace,ug,hash,origin));
    CREATE TABLE IF NOT EXISTS danfe_receipts(workspace TEXT, ug TEXT, identity TEXT, metadata TEXT NOT NULL, hash TEXT, PRIMARY KEY(workspace,ug,identity));
    CREATE TABLE IF NOT EXISTS danfe_balance(workspace TEXT, ug TEXT, empenho TEXT, item TEXT, unit TEXT, price INTEGER, supplier TEXT NOT NULL, description TEXT NOT NULL, available INTEGER NOT NULL CHECK(available>=0), PRIMARY KEY(workspace,ug,empenho,item));
  `);
  const transaction = fn => { db.exec('BEGIN IMMEDIATE'); try {const out=fn();db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;} };
  function guard(actor, scope, action) {check(scoped(scope) && authorize(actor,scope,action)===true,'Acesso negado');}
  const rows = (table,s) => db.prepare('SELECT * FROM '+table+' WHERE workspace=? AND ug=?').all(s.workspace,s.ug);
  function readDoc(s, hash) {return db.prepare('SELECT bytes FROM danfe_documents WHERE workspace=? AND ug=? AND hash=?').get(s.workspace,s.ug,hash);}
  function saveDoc(s, bytes) {
    check(bytes instanceof Uint8Array && bytes.length>5 && bytes.length<=maxBytes && Buffer.from(bytes.subarray(0,5)).toString()==='%PDF-','PDF inválido');
    const hash=digest(bytes);
    db.prepare('INSERT OR IGNORE INTO danfe_documents VALUES(?,?,?,?)').run(s.workspace,s.ug,hash,bytes);return hash;
  }
  function colliding(s, identity, verified) {
    return rows('danfe_receipts',s).map(row=>({row,kind:classifyFiscalCollision(identity,JSON.parse(row.metadata),verified)})).filter(x=>x.kind!=='distinct');
  }
  function assertFiscal(meta) {
    const identity=fiscalIdentity(meta);
    check(identity && meta.seriesVerified===true && typeof meta.destinatario==='string' && fiscalIdentity({emitente:meta.destinatario,serie:'0',numero:'1'}) && meta.reviewed===true && meta.destinatario===expectedRecipient &&
      typeof meta.data==='string' && /^\d{4}-\d{2}-\d{2}$/.test(meta.data) && Array.isArray(meta.itens) && meta.itens.length>0,
      'Revisão documental obrigatória');
    return identity;
  }
  function ingest(actor,s,{bytes,origin,metadata={},xml}) {
    guard(actor,s,'import');
    check(['gmail-pdf','foto-pdf'].includes(origin),'Origem inválida');
    return transaction(()=>{
      const hash=saveDoc(s,bytes), old=db.prepare('SELECT * FROM danfe_queue WHERE workspace=? AND ug=? AND hash=?').get(s.workspace,s.ug,hash);
      const seen=db.prepare('SELECT queue_id FROM danfe_evidence WHERE workspace=? AND ug=? AND hash=? LIMIT 1').get(s.workspace,s.ug,hash);
      if(old||seen){
        const id=old?.id||seen.queue_id;
        db.prepare('INSERT OR IGNORE INTO danfe_evidence VALUES(?,?,?,?,?,?)').run(s.workspace,s.ug,id,hash,origin,JSON.stringify(metadata));
        const current=db.prepare('SELECT state,metadata FROM danfe_queue WHERE workspace=? AND ug=? AND id=?').get(s.workspace,s.ug,id);
        const original=JSON.parse(current.metadata);
        const changed=['emitente','serie','numero','destinatario','data','total'].some(k=>metadata[k]!==undefined&&original[k]!==undefined&&metadata[k]!==original[k])||
          metadata.itens&&original.itens&&JSON.stringify(metadata.itens)!==JSON.stringify(original.itens);
        if(changed&&current.state!=='confirmada')db.prepare("UPDATE danfe_queue SET state='revisão manual',revision=revision+1 WHERE workspace=? AND ug=? AND id=?").run(s.workspace,s.ug,id);
        return {id,state:changed?'revisão manual':current.state,duplicate:true};
      }
      const idn=fiscalIdentity(metadata), key=idn?fiscalKey(idn):null;
      const collisions=idn?colliding(s,idn,metadata.seriesVerified===true):[];
      const peers=idn?rows('danfe_queue',s).filter(row=>classifyFiscalCollision(idn,JSON.parse(row.metadata),metadata.seriesVerified===true)!=='distinct'):[];
      const xmlConflict=xml && (!idn || !fiscalIdentity(xml) || fiscalKey(fiscalIdentity(xml))!==key || ['destinatario','data','total'].some(k=>xml[k]!==undefined && metadata[k]!==undefined && xml[k]!==metadata[k]) || xml.itens && JSON.stringify(xml.itens)!==JSON.stringify(metadata.itens));
      // PDF original é imutável. Conteúdo distinto não substitui prova nem confirma automaticamente.
      const state=!key||!metadata.seriesVerified||!metadata.reviewed||metadata.destinatario!==expectedRecipient||xmlConflict||collisions.length||peers.length?'revisão manual':'recebida';
      const same=key&&peers.find(row=>row.identity===key);
      if(same){
        db.prepare('INSERT OR IGNORE INTO danfe_evidence VALUES(?,?,?,?,?,?)').run(s.workspace,s.ug,same.id,hash,origin,JSON.stringify(metadata));
        if(same.state!=='confirmada')db.prepare("UPDATE danfe_queue SET state='revisão manual',revision=revision+1 WHERE workspace=? AND ug=? AND id=?").run(s.workspace,s.ug,same.id);
        return {id:same.id,state:'revisão manual',duplicate:true,existing:collisions.map(c=>c.row.identity)};
      }
      const id=randomUUID();
      db.prepare('INSERT INTO danfe_queue(workspace,ug,id,identity,metadata,hash,origin,state) VALUES(?,?,?,?,?,?,?,?)').run(s.workspace,s.ug,id,key,JSON.stringify(metadata),hash,origin,state);
      db.prepare('INSERT INTO danfe_evidence VALUES(?,?,?,?,?,?)').run(s.workspace,s.ug,id,hash,origin,JSON.stringify(metadata));
      for(const peer of peers)if(peer.state!=='confirmada')db.prepare("UPDATE danfe_queue SET state='revisão manual',revision=revision+1 WHERE workspace=? AND ug=? AND id=?").run(s.workspace,s.ug,peer.id);
      return {id,state,existing:collisions.map(c=>c.row.identity),duplicate:false};
    });
  }
  function register(actor,s,{channel,metadata,empenho,items,queueId,revision,pdf},failAt) {
    guard(actor,s,'register');
    check(channel==='manual'||channel==='import','Canal inválido');
    return transaction(()=>{
      let queued, hash=null;
      if(channel==='import'){
        queued=db.prepare('SELECT * FROM danfe_queue WHERE workspace=? AND ug=? AND id=?').get(s.workspace,s.ug,queueId);
        check(queued && queued.revision===revision && queued.state==='recebida','Pendência alterada ou exige revisão');
        metadata=JSON.parse(queued.metadata);hash=queued.hash;
      }
      const identity=assertFiscal(metadata), key=fiscalKey(identity);
      const prior=colliding(s,identity,true);
      if(prior.length)return {state:'revisão manual',existing:prior.map(x=>x.row.identity)};
      if(channel==='manual'){
        const pending=rows('danfe_queue',s).filter(row=>row.state!=='confirmada' && classifyFiscalCollision(identity,JSON.parse(row.metadata),true)!=='distinct');
        if(pending.length)return {state:'revisão manual',existing:pending.map(row=>row.id)};
        if(pdf)hash=saveDoc(s,pdf);
      }
      check(!hash || readDoc(s,hash),'PDF indisponível');
      check(typeof empenho==='string' && Array.isArray(items) && items.length===metadata.itens.length,'Mapeamento incompleto');
      check(typeof metadata.total==='string'&&/^\d{1,12}\.\d{2}$/.test(metadata.total),'Total exige revisão');
      const requested=new Map();let totalCents=0;
      for(let i=0;i<items.length;i++){
        const item=items[i], fiscal=metadata.itens[i];
        check(item && fiscal && item.description===fiscal.description && item.unit===fiscal.unit && item.price===fiscal.price && item.quantity===fiscal.quantity &&
          Number.isSafeInteger(item.quantity)&&item.quantity>0&&Number.isSafeInteger(item.price)&&item.price>=0,'Divergência fiscal por item');
        totalCents+=item.quantity*item.price;check(Number.isSafeInteger(totalCents),'Total inválido');
        const current=requested.get(item.id);
        check(!current || current.unit===item.unit&&current.price===item.price&&current.description===item.description,'Mapeamento ambíguo');
        const quantity=(current?.quantity||0)+item.quantity;check(Number.isSafeInteger(quantity),'Quantidade inválida');
        requested.set(item.id,{...item,quantity});
      }
      check(String(totalCents)===String(Number(metadata.total.replace('.',''))),'Total divergente');
      for(const [id,item] of requested){
        const row=db.prepare('SELECT * FROM danfe_balance WHERE workspace=? AND ug=? AND empenho=? AND item=?').get(s.workspace,s.ug,empenho,id);
        check(row && row.supplier===identity.emitente && row.description===metadata.itens[items.findIndex(v=>v.id===id)].description && row.unit===item.unit && row.price===item.price && row.available>=item.quantity,'Saldo, unidade ou preço divergente');
      }
      if(failAt==='before-write')throw Error('Falha injetada');
      for(const [id,item] of requested)db.prepare('UPDATE danfe_balance SET available=available-? WHERE workspace=? AND ug=? AND empenho=? AND item=?').run(item.quantity,s.workspace,s.ug,empenho,id);
      if(failAt==='after-balance')throw Error('Falha injetada');
      db.prepare('INSERT INTO danfe_receipts VALUES(?,?,?,?,?)').run(s.workspace,s.ug,key,JSON.stringify(metadata),hash);
      if(failAt==='after-receipt')throw Error('Falha injetada');
      if(queued)db.prepare("UPDATE danfe_queue SET state='confirmada',revision=revision+1 WHERE workspace=? AND ug=? AND id=?").run(s.workspace,s.ug,queueId);
      if(failAt==='after-queue')throw Error('Falha injetada');
      return {state:'confirmada',identity:key};
    });
  }
  function review(actor,s,id,revision,metadata){
    guard(actor,s,'review');
    return transaction(()=>{
      const row=db.prepare('SELECT * FROM danfe_queue WHERE workspace=? AND ug=? AND id=?').get(s.workspace,s.ug,id);
      check(row&&row.revision===revision&&row.state!=='confirmada','Pendência alterada');
      const identity=assertFiscal(metadata), key=fiscalKey(identity);
      const prior=colliding(s,identity,true);
      check(!prior.length,'Nota já registrada ou identidade em conflito');
      const peer=rows('danfe_queue',s).find(other=>other.id!==id&&other.state!=='confirmada'&&classifyFiscalCollision(identity,JSON.parse(other.metadata),true)!=='distinct');
      check(!peer,'Outra pendência exige conferência conjunta');
      db.prepare("UPDATE danfe_queue SET identity=?,metadata=?,state='recebida',revision=revision+1 WHERE workspace=? AND ug=? AND id=?").run(key,JSON.stringify(metadata),s.workspace,s.ug,id);
      return revision+1;
    });
  }
  function decide(actor,s,id,revision,action,reason){
    guard(actor,s,'review');check(['revisar','rejeitar'].includes(action)&&typeof reason==='string'&&reason.trim()&&reason.length<=500,'Decisão inválida');
    return transaction(()=>db.prepare("UPDATE danfe_queue SET state=?,reason=?,revision=revision+1 WHERE workspace=? AND ug=? AND id=? AND revision=? AND state NOT IN ('confirmada','rejeitada')").run(action==='rejeitar'?'rejeitada':'revisão manual',reason.trim(),s.workspace,s.ug,id,revision).changes===1);
  }
  function pendingPdf(actor,s,id){
    guard(actor,s,'download');const row=db.prepare('SELECT hash FROM danfe_queue WHERE workspace=? AND ug=? AND id=?').get(s.workspace,s.ug,id);
    const document=row&&readDoc(s,row.hash);return document&&digest(document.bytes)===row.hash?Buffer.from(document.bytes):null;
  }
  return {ingest,register,review,decide,pendingPdf,close:()=>db.close(),
    seedBalance(actor,s,{empenho,item,unit,price,supplier,description,available}){guard(actor,s,'seed');db.prepare('INSERT INTO danfe_balance VALUES(?,?,?,?,?,?,?,?,?)').run(s.workspace,s.ug,empenho,item,unit,price,supplier,description,available);},
    inspect(actor,s){guard(actor,s,'read');return {queue:rows('danfe_queue',s),evidence:rows('danfe_evidence',s),receipts:rows('danfe_receipts',s),balances:rows('danfe_balance',s)};},
    download(actor,s,identity){guard(actor,s,'download');const row=db.prepare('SELECT hash FROM danfe_receipts WHERE workspace=? AND ug=? AND identity=?').get(s.workspace,s.ug,identity);const doc=row?.hash&&readDoc(s,row.hash);check(doc&&digest(doc.bytes)===row.hash,'PDF indisponível');return Buffer.from(doc.bytes);}
  };
}
