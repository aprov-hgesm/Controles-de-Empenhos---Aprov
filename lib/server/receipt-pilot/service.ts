import { createHash, randomUUID } from 'node:crypto';
import { FiscalFirestore,FiscalTransaction,requireFiscal,type Data } from '../consulta-drive/fiscalFirestore';
import { verifyReceiptPilotFounder,verifyReceiptPilotGoogle,bindReceiptPilotSigner } from './identity';
import { readPilotPolicy, sealManifest, createInvitationSecret, assertInvitation, assertChallengeBinding, termSignatureKey, PILOT_MEMBER_ID, PILOT_WORKSPACE_ID, PILOT_UG, canonicalJson } from './domain.mjs';
import { assertRequestOrigin, registrationChallenge, registrationOptions, verifyRegistration, signingChallenge, signingOptions, verifySigning } from './passkey.mjs';
import { generateTerm,signedTerm,generateReport,pdfHash,type Snapshot,type ReportRow } from './pdf';
import { prepareFile,checkNewFiles,writeFiles,readFile,MAX_BATCH_PDF_BYTES,type FileRef } from './storage';
import type { Invoice, Empenho, Comissao } from '../../types';
import { POST as downloadInvoice } from '../../../app/api/notas-fiscais/baixar-pdf/route';
import { HGESM_SECTOR_EMAIL } from '../../hgesmWorkspace';
import { verifyArchiveIntegrity } from './govArchive';
import { sendAdminDigestViaGmail } from '../adminDigestGmail';

const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const safeId=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(v);
const text=(v:unknown,max=300):string=>{requireFiscal(typeof v==='string'&&v.trim().length>0&&v.trim().length<=max,422,'Informação inválida.');return v.trim();};
const number=(v:unknown):number=>{requireFiscal(typeof v==='number'&&Number.isFinite(v)&&v>=0,422,'Valor fiscal inválido.');return v;};
const names=(c:Comissao)=>[c.presidente,...c.auxiliares].map(m=>m.postoGraduacao+' '+m.nomeCompleto).join('; ');
const isEligible=(n:Invoice)=>n.localizacaoAtual==='COMISSAO'||(!n.localizacaoAtual&&!!n.comissaoDate&&!n.tesourariaDate);
const scope=(uid:string)=>({uid,workspace:PILOT_WORKSPACE_ID,ug:PILOT_UG});
const lookup=(db:FiscalFirestore,collection:Parameters<FiscalFirestore['path']>[0],id:unknown)=>{requireFiscal(safeId(id),422,'Identificador inválido.');return db.path(collection,id);};
const shaManifest=(manifest:Data)=>hash(canonicalJson(manifest));
const publicBatch=(b:Data)=>({id:b.manifest.batchId,supersededBy:b.supersededBy||null,supersedes:b.supersedes||null,commissionId:b.commissionId||null,version:b.manifest.version,createdAt:b.createdAt,manifestHash:b.manifestHash,
  documents:b.manifest.documents.map((d:Data)=>({termId:d.termId,invoiceId:d.invoiceId,snapshot:d.snapshot})),declaration:b.manifest.declaration,
  signature:b.signature?{time:b.signature.time,name:b.signature.name,role:b.signature.role,decisions:b.signature.decisions,receiptStatus:b.signature.receiptStatus,pdfStatus:b.signature.pdfStatus}:null,
  inviteEmail:b.inviteEmail,inviteExpiresAt:b.inviteExpiresAt,synthetic:b.synthetic});
function verifyBatch(b:Data|null|undefined){
  requireFiscal(b&&b.manifest?.workspaceId===PILOT_WORKSPACE_ID&&b.manifest.ug===PILOT_UG&&b.manifest.purpose==='HOMOLOGACAO_SEM_EFEITO_OFICIAL'&&
    b.manifestHash===shaManifest(b.manifest),409,'Lote indisponível ou divergente.');
  return b;
}
async function activeScope(db:FiscalFirestore){
  const [wr,ar]=await Promise.all([db.request('/workspaces/'+PILOT_WORKSPACE_ID),db.request('/platformAccounts/'+encodeURIComponent(HGESM_SECTOR_EMAIL))]);
  requireFiscal(wr.ok&&ar.ok,403,'Escopo institucional indisponível.');
  const w=db.doc(await wr.json(),db.prefix+'/workspaces/'+PILOT_WORKSPACE_ID).data;
  const a=db.doc(await ar.json(),db.prefix+'/platformAccounts/'+HGESM_SECTOR_EMAIL).data;
  requireFiscal(w.id===PILOT_WORKSPACE_ID&&w.ug===PILOT_UG&&w.status==='active'&&w.authorizedEmail===HGESM_SECTOR_EMAIL&&
    a.email===HGESM_SECTOR_EMAIL&&a.workspaceId===PILOT_WORKSPACE_ID&&a.ug===PILOT_UG&&a.status==='active'&&a.firebaseUid===process.env.PRISMA_FUNDADOR_UID,403,'Escopo institucional inativo ou divergente.');
}
async function admin(req:Request){
  const identity=await verifyReceiptPilotFounder(req);
  const db=await FiscalFirestore.open(scope(identity.uid));await activeScope(db);return {identity,db};
}
async function signer(req:Request,token:unknown) {
  requireFiscal(typeof token==='string'&&/^[A-Za-z0-9_-]{43}$/.test(token),403,'Convite inválido.');
  // Only hashes are persisted/used as lookup keys; the invitation alone never authorizes access.
  const google=await verifyReceiptPilotGoogle(req);
  const tokenHash=hash(token),db=await FiscalFirestore.open(scope(google.uid));
  await activeScope(db);
  const invPath=db.path('receiptPilotInvitations',tokenHash);
  const invitation=(await db.get(invPath))?.data;
  requireFiscal(invitation,403,'Convite inválido.');
  const identity=bindReceiptPilotSigner(google,invitation as any);
  const batchPath=lookup(db,'receiptPilotBatches',invitation.batchId);
  const batch=verifyBatch((await db.get(batchPath))?.data);
  const check=(i:Data,b:Data)=>{
    assertInvitation({token,invitation:i,batchId:b.manifest.batchId,version:b.manifest.version,manifestHash:b.manifestHash,now:Date.now()});
    requireFiscal(!b.supersededBy&&b.inviteHash===tokenHash&&i.email===identity.email&&(!i.uid||i.uid===identity.uid),403,'Convite substituído ou não autorizado.');
  };
  check(invitation,batch);
  const checked=async(tx:FiscalTransaction)=>{
    const [currentInv,currentBatch]=await tx.getMany([invPath,batchPath]);
    const b=verifyBatch(currentBatch?.data);
    requireFiscal(currentInv,403,'Convite inválido.');check(currentInv.data,b);
    return {inv:currentInv.data,b};
  };
  return {db,identity,invPath,batchPath,batch,tokenHash,checked};
}
async function sourcePdf(req:Request,key:string){
  // Reuse the canonical download policy, including private storage and original hash.
  const response=await downloadInvoice(new Request('https://emprovex.com.br/api/notas-fiscais/baixar-pdf',{
    method:'POST',headers:req.headers,body:JSON.stringify({recordKey:key})
  }));
  requireFiscal(response.ok,409,'PDF fiscal privado indisponível; conecte o Drive e confira o vínculo.');
  const result=new Uint8Array(await response.arrayBuffer());
  requireFiscal(result.length<=MAX_BATCH_PDF_BYTES,422,'PDF excede o limite deste piloto.');
  return result;
}
export async function createBatch(req:Request,body:Data) {
  const {db,identity}=await admin(req);
  const batchId=randomUUID(),synthetic=body.synthetic===true;
  const previousPath=body.supersedes?lookup(db,'receiptPilotBatches',body.supersedes):null;
  const previous=previousPath?verifyBatch((await db.get(previousPath))?.data):null;
  requireFiscal(!previous||(!previous.supersededBy&&!previous.synthetic&&!synthetic),409,'Versão anterior indisponível para substituição.');
  const version=previous?previous.manifest.version+1:1;
  const signerName=text(process.env.EMPROVEX_RECEIPT_PILOT_SIGNER_NAME,120);
  const role='Homologador — sem efeito oficial';
  const input=previous?previous.manifest.documents.map((d:Data)=>d.invoiceId):body.invoiceIds;
  const commissionId=previous?previous.commissionId:body.commissionId;
  requireFiscal(synthetic || (Array.isArray(input)&&input.length>=1&&input.length<=8&&input.every(safeId)&&new Set(input).size===input.length),422,'Selecione de 1 a 8 NFs.');
  const sourceVersions=new Map<string,string>(),locks:string[]=[];
  let documents:{termId:string;invoiceId:string;originalPdf:Uint8Array;termPdf:Uint8Array;snapshot:Snapshot}[]=[];
  if(synthetic){
    const snapshot:Snapshot={nf:'TESTE-001',ne:'TESTE-NE',supplier:'Fornecedor fictício — somente homologação',date:new Date().toISOString().slice(0,10),total:12,commission:'Comissão de homologação',bi:'SEM BI OFICIAL',items:[{description:'Gênero fictício',unit:'UN',quantity:2,unitPrice:6,total:12}]};
    const termId=randomUUID(),termPdf=generateTerm(snapshot,batchId,termId,version);
    documents.push({termId,invoiceId:randomUUID(),snapshot,originalPdf:generateTerm(snapshot,batchId,termId,version),termPdf});
  }else{
    const commissionPath=lookup(db,'comissoes',commissionId);
    const commission=await db.get(commissionPath);requireFiscal(commission,422,'Comissão não localizada.');
    const c=commission.data as Comissao;
    sourceVersions.set(commissionPath,commission.updateTime);
    for(const id of input){
      const invoicePath=db.path('invoices',id),n=await db.get(invoicePath);
      requireFiscal(n,404,'NF indisponível.');
      const invoice=n.data as Invoice;
      requireFiscal((invoice.recordKey||invoice.id)===id&&isEligible(invoice)&&(!invoice.fiscalUg||invoice.fiscalUg===PILOT_UG),409,'NF não está apta à comissão.');
      const ep=lookup(db,'empenhos',invoice.empenhoId),ne=await db.get(ep);requireFiscal(ne,409,'Empenho indisponível.');
      const empenho=ne.data as Empenho;
      requireFiscal(empenho.id===invoice.empenhoId&&Array.isArray(invoice.items)&&invoice.items.length>0&&invoice.items.length<=100,409,'Itens inválidos.');
      const snapshot:Snapshot={nf:text(invoice.id)+(invoice.fiscalSeries?' / '+invoice.fiscalSeries:''),ne:text(empenho.id),supplier:text(empenho.supplier),
        date:text(invoice.comissaoDate||invoice.issueDate),total:number(invoice.totalValue),commission:text(names(c),800),bi:text(c.boletimNumero+' — '+c.boletimData),
        items:invoice.items.map(i=>{const item=empenho.items.find(x=>x.id===i.itemId);requireFiscal(item,409,'Item sem vínculo no empenho.');
          return {description:text(item.name),unit:text(item.unit),quantity:number(i.quantity),unitPrice:number(item.unitPrice),total:number(i.subtotal)};})};
      requireFiscal(!invoice.comissaoDate||c.mesReferencia===invoice.comissaoDate.slice(0,7),409,'Comissão de outro período.');
      const termId=randomUUID(),originalPdf=await sourcePdf(req,id),termPdf=generateTerm(snapshot,batchId,termId,version);
      documents.push({termId,invoiceId:id,originalPdf,termPdf,snapshot});
      sourceVersions.set(invoicePath,n.updateTime);sourceVersions.set(ep,ne.updateTime);locks.push(db.path('receiptPilotInvoiceLocks',hash(id)));
    }
  }
  requireFiscal(documents.reduce((n,d)=>n+d.originalPdf.length+d.termPdf.length,0)<=MAX_BATCH_PDF_BYTES,422,'Lote acima do limite do piloto; divida-o.');
  const sealed=sealManifest({batchId,version,documents});
  const prepared=documents.flatMap(d=>[prepareFile(db,batchId+'-'+d.termId+'-original',d.originalPdf),prepareFile(db,batchId+'-'+d.termId+'-term',d.termPdf)]);
  const fileRefs=Object.fromEntries(documents.map((d,i)=>[d.termId,{original:prepared[2*i].ref,term:prepared[2*i+1].ref}]));
  const path=db.path('receiptPilotBatches',batchId);
  await db.transaction(async tx=>{
    const versions=await tx.getMany([...sourceVersions.keys()]);requireFiscal(versions.every((d,i)=>d?.updateTime===[...sourceVersions.values()][i]),409,'Dados alterados; confira novamente.');
    const [newBatch,...lockDocs]=await tx.getMany([path,...locks]);
    requireFiscal(!newBatch&&lockDocs.every(d=>previous?d?.data.batchId===previous.manifest.batchId:!d),409,'NF já tem outro lote piloto.');
    const old=previousPath?(await tx.getMany([previousPath]))[0]:null;
    requireFiscal(!previous||!!old&&old.data.manifestHash===previous.manifestHash&&!old.data.supersededBy,409,'Versão já substituída.');
    await checkNewFiles(tx,prepared);
    writeFiles(tx,prepared);
    for(const lock of locks)tx.put(lock,{batchId,version});
    if(previousPath&&old)tx.put(previousPath,{...old.data,supersededBy:batchId,supersededAt:Date.now()});
    tx.put(path,{...sealed,createdAt:Date.now(),createdBy:identity.uid,synthetic,signerName,role,fileRefs,commissionId:synthetic?null:commissionId,supersedes:previous?.manifest.batchId||null});
  });
  return {id:batchId};
}
export async function issueInvite(req:Request,body:Data){
  const {db}=await admin(req),batchPath=lookup(db,'receiptPilotBatches',body.batchId);
  const email=text(body.email).toLowerCase();requireFiscal(readPilotPolicy().emails.includes(email),403,'Somente as duas contas de homologação.');
  const {token,tokenHash}=createInvitationSecret(),newPath=db.path('receiptPilotInvitations',tokenHash),expiresAt=Date.now()+7*86400000;
  await db.transaction(async tx=>{
    const [batch,existing]=await tx.getMany([batchPath,newPath]);const b=verifyBatch(batch?.data);
    requireFiscal(!b.supersededBy&&!b.signature&&!existing,409,'Lote já assinado ou convite duplicado.');
    // Only one active invitation; previous hashes remain as historical but no longer authorize.
    tx.put(newPath,{tokenHash,expiresAt,batchId:b.manifest.batchId,version:b.manifest.version,manifestHash:b.manifestHash,memberId:PILOT_MEMBER_ID,email});
    tx.put(batchPath,{...b,inviteHash:tokenHash,inviteEmail:email,inviteExpiresAt:expiresAt});
  });
  return {url:'https://emprovex.com.br/assinar-recebimentos#'+token,expiresAt};
}
function credentials(db:FiscalFirestore,uid:string){return db.path('receiptPilotCredentials',hash(uid));}
function challenges(db:FiscalFirestore,batchId:string,uid:string){return db.path('receiptPilotChallenges',hash(batchId+':'+uid));}
export async function beginPasskey(req:Request,body:Data){
  const s=await signer(req,body.token),{db,identity,batch}=s;
  const credPath=credentials(db,identity.uid),chPath=challenges(db,batch.manifest.batchId,identity.uid);
  const result=await db.transaction(async tx=>{
    const {b}=await s.checked(tx);
    requireFiscal(!b.signature,409,'Este lote já foi assinado.');
    const [cred,prev]=await tx.getMany([credPath,chPath]);
    requireFiscal(!prev||Date.now()-prev.data.issuedAt>=1500,429,'Aguarde um instante.');
    const context={signer:identity,batchId:b.manifest.batchId,version:b.manifest.version,manifestHash:b.manifestHash,now:Date.now()};
    if(!cred)requireFiscal(Date.now()/1000-identity.authTime<300,403,'Entre novamente com Google para cadastrar a Passkey.');
    const record=cred?signingChallenge({...context,manifest:b.manifest,declarationAccepted:body.declarationAccepted,drawing:body.drawing,decisions:body.decisions}):registrationChallenge(context);
    const options=cred?await signingOptions(record,cred.data):await registrationOptions(record);
    // Firestore forbids nested arrays; canonical JSON preserves the exact normalized strokes.
    const {strokes,...stored}=record as any;
    tx.put(chPath,{...stored,...(strokes?{drawingJson:canonicalJson(strokes)}:{}),inviteHash:s.tokenHash,issuedAt:Date.now()});
    return {kind:cred?'sign':'register',options};
  });
  return result;
}
export async function finishPasskey(req:Request,body:Data){
  const s=await signer(req,body.token),{db,identity,batch}=s;
  const credPath=credentials(db,identity.uid),chPath=challenges(db,batch.manifest.batchId,identity.uid);
  // Persist the verified response and all per-term records in one transaction.
  // No success or e-mail before the commit is confirmed.
  const result=await db.transaction(async tx=>{
    const {b,inv}=await s.checked(tx);
    requireFiscal(!b.signature,409,'Este lote já foi assinado.');
    const [cred,ch]=await tx.getMany([credPath,chPath]);
    requireFiscal(ch?.data.inviteHash===s.tokenHash,409,'Desafio indisponível.');
    const record={...ch.data,...(ch.data.drawingJson?{strokes:JSON.parse(ch.data.drawingJson)}:{})} as any, context={signer:identity,batchId:b.manifest.batchId,version:b.manifest.version,manifestHash:b.manifestHash,now:Date.now()};
    assertChallengeBinding({record,...context});
    if(record.type==='register'){
      requireFiscal(!cred&&Date.now()/1000-identity.authTime<300,409,'Entre novamente com Google para cadastrar uma passkey.');
      let credential;
      try{credential=await verifyRegistration({record,response:body.response,...context});}
      catch{tx.put(chPath,{...ch.data,consumedAt:Date.now(),rejected:true});return {kind:'rejected'};}
      const lock=db.path('receiptPilotCredentialLocks',hash(credential.id));
      requireFiscal(!(await tx.getMany([lock]))[0],409,'Passkey já vinculada.');
      tx.put(lock,{uid:identity.uid});
      tx.put(credPath,{...credential,uid:identity.uid,email:identity.email,createdAt:Date.now()});
      tx.put(chPath,{...ch.data,consumedAt:Date.now()});
      tx.put(s.invPath,{...inv,uid:identity.uid});
      return {kind:'registered'};
    }
    requireFiscal(cred,403,'Passkey ausente.');
    let verified;
    try{verified=await verifySigning({record,credential:cred.data,response:body.response,manifest:b.manifest,...context});}
    catch{tx.put(chPath,{...ch.data,consumedAt:Date.now(),rejected:true});return {kind:'rejected'};}
    const time=Date.now(),keys=b.manifest.documents.map((d:Data)=>termSignatureKey({...context,termId:d.termId}));
    const evidencePaths=keys.map((key:string)=>db.path('receiptPilotEvidence',key));
    requireFiscal((await tx.getMany(evidencePaths)).every(x=>!x),409,'Assinatura duplicada.');
    tx.put(credPath,{...cred.data,counter:verified.newCounter,backedUp:verified.backedUp,deviceType:verified.deviceType,lastUsedAt:time});
    tx.put(chPath,{...ch.data,consumedAt:time});
    tx.put(s.invPath,{...inv,uid:identity.uid});
    for(let i=0;i<keys.length;i++){
      const d=b.manifest.documents[i];
      tx.put(evidencePaths[i],{key:keys[i],batchId:context.batchId,version:context.version,termId:d.termId,invoiceId:d.invoiceId,uid:identity.uid,memberId:identity.memberId,email:identity.email,
        name:b.signerName,role:b.role,time,manifestHash:b.manifestHash,originalPdfHash:d.originalPdfHash,termPdfHash:d.termPdfHash,declarationHash:record.declarationHash,
        drawingHash:record.drawingHash,decisionsHash:record.decisionsHash,outcome:record.decisions[i],credentialId:cred.data.id,credentialPublicKey:cred.data.publicKey,priorCounter:cred.data.counter,newCounter:verified.newCounter,challenge:record.challenge,nonce:record.nonce,challengeExpiresAt:record.expiresAt,authResponse:body.response,method:'webauthn',userVerified:true});
    }
    tx.put(s.batchPath,{...b,signature:{time,uid:identity.uid,email:identity.email,name:b.signerName,role:b.role,drawingJson:record.drawingJson,drawingHash:record.drawingHash,decisions:record.decisions,keys,receiptStatus:'pending',pdfStatus:'pending'}});
    return {kind:'signed',time};
  });
  requireFiscal(result.kind!=='rejected',403,'Passkey não verificada. Solicite nova confirmação.');
  return result;
}
// Generate after atomic signature commit. Failure preserves the signature and allows safe recovery.
async function finalizePdfs(req:Request,body:Data){
  let db:FiscalFirestore,b:Data,path:string;
  if(body.token){const s=await signer(req,body.token);db=s.db;b=s.batch;path=s.batchPath;requireFiscal(b.signature?.uid===s.identity.uid,403,'Assinatura não localizada.');}
  else{({db}=await admin(req));path=lookup(db,'receiptPilotBatches',body.batchId);b=verifyBatch((await db.get(path))?.data);}
  const signature=b.signature;requireFiscal(signature,409,'Lote ainda não assinado.');
  if(signature.pdfStatus==='ready')return {ready:true};
  const prepared=await Promise.all(b.manifest.documents.map(async(d:Data,i:number)=>{
    const ref=b.fileRefs[d.termId].term;
    requireFiscal(ref.sha256===d.termPdfHash,409,'Termo divergente.');
    const raw=await readFile(db,ref);
    const bytes=await signedTerm(raw,{name:signature.name,role:signature.role,time:signature.time,key:signature.keys[i],strokes:JSON.parse(signature.drawingJson),outcome:signature.decisions[i],manifestHash:b.manifestHash,drawingHash:signature.drawingHash});
    return {termId:d.termId,file:prepareFile(db,b.manifest.batchId+'-'+d.termId+'-signed',bytes)};
  }));
  requireFiscal(prepared.reduce((n,p)=>n+p.file.ref.size,0)<=MAX_BATCH_PDF_BYTES,422,'Vias acima do limite do piloto.');
  await db.transaction(async tx=>{
    const [current]=await tx.getMany([path]),latest=verifyBatch(current?.data);
    requireFiscal(latest.signature?.time===signature.time&&latest.manifestHash===b.manifestHash,409,'Lote alterado.');
    if(latest.signature.pdfStatus==='ready')return;
    await checkNewFiles(tx,prepared.map(p=>p.file));
    const fileRefs={...latest.fileRefs};for(const p of prepared)fileRefs[p.termId]={...fileRefs[p.termId],signed:p.file.ref};
    writeFiles(tx,prepared.map(p=>p.file));
    tx.put(path,{...latest,fileRefs,signature:{...latest.signature,pdfStatus:'ready'}});
  });
  return {ready:true};
}
async function sendReceipt(req:Request,body:Data){
  const s=await signer(req,body.token),b=s.batch;
  requireFiscal(b.signature?.uid===s.identity.uid&&b.signature.pdfStatus==='ready',403,'Conclua as vias antes de enviar o comprovante.');
  // The preexisting Gmail authorization is not silently repurposed; the owner must explicitly enable it for receipt pilot.
  requireFiscal(process.env.EMPROVEX_RECEIPT_PILOT_GMAIL_ENABLED==='1',503,'Comprovante disponível no sistema; envio por e-mail não configurado.');
  await s.db.transaction(async tx=>{
    const {b:current}=await s.checked(tx);
    requireFiscal(current.signature?.uid===s.identity.uid&&current.signature.receiptStatus==='pending',409,'O envio já foi solicitado.');
    tx.put(s.batchPath,{...current,signature:{...current.signature,receiptStatus:'sending'}});
  });
  try{
    const id=await sendAdminDigestViaGmail({from:HGESM_SECTOR_EMAIL,to:s.identity.email,subject:'EMPROVEX — comprovante de homologação',text:
      ['HOMOLOGAÇÃO — SEM EFEITO OFICIAL','Lote: '+b.manifest.batchId,'Versão: '+b.manifest.version,'Data/hora: '+new Date(b.signature.time).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}),
      ...b.manifest.documents.map((d:Data,i:number)=>'NF '+d.snapshot.nf+' | NE '+d.snapshot.ne+' | '+d.snapshot.supplier+' | '+b.signature.decisions[i].result+' | '+b.signature.keys[i])].join('\n')});
    await s.db.transaction(async tx=>{const {b:current}=await s.checked(tx);requireFiscal(current.signature?.receiptStatus==='sending',409,'Estado alterado.');tx.put(s.batchPath,{...current,signature:{...current.signature,receiptStatus:'sent',messageId:id}});});
    return {sent:true};
  }catch{
    // Uncertain external result is not blindly retried.
    await s.db.transaction(async tx=>{const {b:current}=await s.checked(tx);if(current.signature?.receiptStatus==='sending')tx.put(s.batchPath,{...current,signature:{...current.signature,receiptStatus:'review'}});}).catch(()=>undefined);
    throw new Error('Envio não confirmado.');
  }
}
function pdfResponse(bytes:Uint8Array,filename:string){return new Response(new Uint8Array(bytes),{headers:{'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="'+filename+'"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});}
async function getPdf(req:Request,body:Data){
  let db:FiscalFirestore,b:Data;
  if(body.token){const s=await signer(req,body.token);db=s.db;b=s.batch;}
  else{({db}=await admin(req));b=verifyBatch((await db.get(lookup(db,'receiptPilotBatches',body.batchId)))?.data);}
  const doc=b.manifest.documents.find((d:Data)=>d.termId===body.termId);requireFiscal(doc,404,'Termo indisponível.');
  const files=b.fileRefs[doc.termId],kind=body.kind;
  requireFiscal(kind==='original'||kind==='term'||kind==='signed',422,'PDF inválido.');
  const ref:FileRef=files[kind==='signed'?'term':kind];
  requireFiscal(ref.sha256===(kind==='original'?doc.originalPdfHash:doc.termPdfHash),409,'Referência divergente.');
  if(kind!=='signed')return pdfResponse(await readFile(db,ref),kind+'.pdf');
  const sig=b.signature;requireFiscal(sig?.pdfStatus==='ready'&&files.signed,409,'Vias ainda não prontas.');
  return pdfResponse(await readFile(db,files.signed),'termo-registro.pdf');
}
async function reports(req:Request,body:Data){
  const {db}=await admin(req);
  if(body.action==='report-list')return db.transaction(async tx=>(await tx.list('receiptPilotReports',100)).map(r=>({id:r.data.id,period:r.data.period,createdAt:r.data.createdAt,sha256:r.data.file.sha256,archive:r.data.archive?{sha256:r.data.archive.sha256,state:r.data.validationStatus==='founder-declared-independent-review'?'Conferência independente declarada pelo fundador':'Pendente de validação independente ITI',nup:r.data.nup||'',joinedAt:r.data.joinedAt||''}:null})));
  if(body.action==='report-download'){
    const r=await db.get(lookup(db,'receiptPilotReports',body.reportId));requireFiscal(r,404,'Relatório indisponível.');
    const ref=body.archived===true?r.data.archive:r.data.file;requireFiscal(ref,404,'Arquivo indisponível.');
    const period=r.data.period;const name={weekly:'Semanal',fortnightly:'Quinzenal',monthly:'Mensal'}[period.kind as 'weekly'|'fortnightly'|'monthly'];
    return pdfResponse(await readFile(db,ref),'Relatorio_'+name+'_Comissao_Recebimento_Generos_'+period.from+'_'+period.to+'.pdf');
  }
  if(body.action==='report-archive'){
    const path=lookup(db,'receiptPilotReports',body.reportId),r=await db.get(path);
    requireFiscal(r&&!r.data.archive,409,'Relatório indisponível ou já arquivado.');
    requireFiscal(typeof body.base64==='string'&&/^[A-Za-z0-9+/]+={0,2}$/.test(body.base64),422,'Arquivo inválido.');
    const signed=Buffer.from(body.base64,'base64'),original=await readFile(db,r.data.file);
    // Fail closed: only demonstrably incremental revisions of the exact issued PDF.
    // ITI validation of identity, signatures and later revisions is still required before any official use.
    const verification=await verifyArchiveIntegrity(original,signed);
    const file=prepareFile(db,r.data.id+'-archive',signed);
    await db.transaction(async tx=>{const [current]=await tx.getMany([path]);requireFiscal(current?.updateTime===r.updateTime&&!current.data.archive,409,'Relatório alterado.');
      await checkNewFiles(tx,[file]);writeFiles(tx,[file]);tx.put(path,{...current.data,archive:file.ref,archivedAt:Date.now(),validationStatus:'pending-independent-ITI',verification,nup:'',joinedAt:''});});
    return {archived:true,validationStatus:'pending-independent-ITI'};
  }
  if(body.action==='report-sped'){
    const path=lookup(db,'receiptPilotReports',body.reportId);
    const nup=text(body.nup,30),joinedAt=text(body.joinedAt,10);
    requireFiscal(/^\d{5}\.\d{6}\/\d{4}-\d{2}$/.test(nup)&&/^\d{4}-\d{2}-\d{2}$/.test(joinedAt)&&!Number.isNaN(Date.parse(joinedAt)),422,'Referência SPED inválida.');
    requireFiscal(body.independentValidation===true,422,'Confirme que verificou o PDF assinado e o conteúdo no ITI.');
    await db.transaction(async tx=>{const [current]=await tx.getMany([path]);requireFiscal(current?.data.archive&&current.data.verification?.cryptographicIntegrity===true,409,'Arquivo ainda não conferido.');
      requireFiscal(!current.data.nup,409,'Referência já arquivada.');tx.put(path,{...current.data,nup,joinedAt,independentValidationDeclaredAt:Date.now(),validationStatus:'founder-declared-independent-review'});});
    return {recorded:true};
  }
  const {from,to,kind}=body.period||{};
  requireFiscal(typeof from==='string'&&typeof to==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(from)&&/^\d{4}-\d{2}-\d{2}$/.test(to)&&['weekly','fortnightly','monthly'].includes(kind),422,'Período inválido.');
  const start=Date.parse(from+'T00:00:00-03:00'),end=Date.parse(to+'T23:59:59-03:00');
  const maxDays=kind==='weekly'?7:kind==='fortnightly'?15:31;
  requireFiscal(Number.isFinite(start)&&Number.isFinite(end)&&new Date(start+10800000).toISOString().slice(0,10)===from&&new Date(Date.parse(to+'T00:00:00Z')).toISOString().slice(0,10)===to&&end>=start&&end-start<maxDays*86400000,422,'Período inválido.');
  const batches=await db.transaction(tx=>tx.list('receiptPilotBatches',100));
  const rows:ReportRow[]=batches.flatMap(entry=>{
    const b=verifyBatch(entry.data),time=b.signature?.time||b.createdAt;
    if(b.supersededBy||time<start||time>end)return [];
    return b.manifest.documents.map((d:Data,i:number)=>({batchId:b.manifest.batchId,version:b.manifest.version,termId:d.termId,snapshot:d.snapshot,
      outcome:b.signature?.pdfStatus==='ready'?b.signature.decisions[i]:{termId:d.termId,result:'pending',note:b.signature?'Vias pendentes de conclusão':''},time:b.signature?.time,key:b.signature?.keys[i],name:b.signerName,role:b.role}));
  });
  requireFiscal(rows.length>0&&rows.length<=100,422,'Nenhum termo ou período acima do limite do piloto.');
  const id=hash(canonicalJson(JSON.parse(JSON.stringify({from,to,kind,rows})))),file=prepareFile(db,id+'-weekly',generateReport({from,to,kind},rows,id)),path=db.path('receiptPilotReports',id);
  await db.transaction(async tx=>{if((await tx.getMany([path]))[0])return;await checkNewFiles(tx,[file]);writeFiles(tx,[file]);tx.put(path,{id,period:{from,to,kind},createdAt:Date.now(),file:file.ref});});
  return {id};
}

async function designationEmails(req:Request,body:Data){
  const {db}=await admin(req);
  const path=lookup(db,'comissoes',body.commissionId),commission=await db.get(path);
  requireFiscal(commission,404,'Designação não localizada.');
  const c=commission.data as Comissao, count=1+c.auxiliares.length;
  // Snapshot hash intentionally excludes unrelated operational data.
  const revision=hash(canonicalJson({mes:c.mesReferencia,bi:c.boletimNumero,data:c.boletimData,presidente:c.presidente,auxiliares:c.auxiliares}));
  const metadata=db.path('receiptPilotDesignations',hash(c.id+':'+revision));
  if(body.action==='designation-emails')return {revision,emails:(await db.get(metadata))?.data.emails||Array(count).fill('')};
  requireFiscal(body.revision===revision&&Array.isArray(body.emails)&&body.emails.length===count,409,'Designação alterada.');
  const emails=body.emails.map((email:unknown)=>{requireFiscal(typeof email==='string'&&email.length<=254,422,'E-mail inválido.');const normalized=email.trim().toLowerCase();requireFiscal(!normalized||/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(normalized),422,'E-mail inválido.');return normalized;});
  requireFiscal(new Set(emails.filter(Boolean)).size===emails.filter(Boolean).length,422,'Cada membro deve ter uma conta individual.');
  await db.transaction(async tx=>{const [live]=await tx.getMany([path,metadata]);requireFiscal(live?.updateTime===commission.updateTime,409,'Designação alterada.');tx.put(metadata,{commissionId:c.id,revision,emails,updatedAt:Date.now()});});
  return {saved:true};
}

export async function execute(req:Request,body:Data){
  readPilotPolicy();requireFiscal(!!process.env.PRISMA_FUNDADOR_UID&&process.env.PRISMA_WORKSPACE===PILOT_WORKSPACE_ID&&process.env.PRISMA_UG===PILOT_UG,403,'Escopo do piloto não configurado.');assertRequestOrigin(req.headers.get('origin'));
  switch(body.action){
    case 'status': {await admin(req);return {enabled:true};}
    case 'admin-list': {const {db}=await admin(req);return {emails:readPilotPolicy().emails,batches:await db.transaction(async tx=>(await tx.list('receiptPilotBatches',100)).map(r=>publicBatch(verifyBatch(r.data))))};}
    case 'designation-emails':case 'designation-save':return designationEmails(req,body);
    case 'create': return createBatch(req,body);
    case 'invite': return issueInvite(req,body);
    case 'view':{const s=await signer(req,body.token);return {...publicBatch(s.batch),hasPasskey:!!await s.db.get(credentials(s.db,s.identity.uid))};}
    case 'begin': return beginPasskey(req,body);
    case 'finish': return finishPasskey(req,body);
    case 'finalize-pdfs':return finalizePdfs(req,body);
    case 'send-receipt':return sendReceipt(req,body);
    case 'pdf':return getPdf(req,body);
    case 'report-list':case 'report-create':case 'report-download':case 'report-archive':case 'report-sped':return reports(req,body);
    default:requireFiscal(false,400,'Ação desconhecida.');
  }
}
