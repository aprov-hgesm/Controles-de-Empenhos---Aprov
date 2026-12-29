import { createHash, randomUUID } from 'node:crypto';
import { FiscalFirestore,FiscalTransaction,FiscalError,requireFiscal,type Data,type Stored } from '../consulta-drive/fiscalFirestore';
import { verifyReceiptPilotFounder,verifyReceiptPilotGoogleIdentity,bindReceiptPilotSigner } from './identity';
import { readPilotPolicy, sealHashedManifest, createInvitationSecret, assertInvitation, termSignatureKey, PILOT_MEMBER_ID, isPilotMemberId, makeRealTestMembers, testMemberEmailAllowed, PILOT_WORKSPACE_ID, PILOT_UG, canonicalJson, declarationKey, sealMembers, allowPilotBatch, receiptGmailFrom, declarationArchived, publicDeclarationRef, publicVerificationRecord, validReceiptPurpose, officialManifest, directGov, GOV_DIRECT } from './domain.mjs';
import { assertRequestOrigin, normalizeDrawing, normalizeDecisions } from './passkey.mjs';
import { generateTerm,consolidateTerm,buildTestConsolidatedBase,generateDeclaration,generateReport,pdfHash,type Snapshot,type ReportRow,type TermEvidence } from './pdf';
import { receiptDrive,type DriveRef } from './drive';
import {CONSOLIDATED_RENDERER_VERSION,receiptPdfRevision} from './pdfRevision.mjs';
import type { Invoice, Empenho, Comissao, InvoicePdfDocument } from '../../types';
import { getInvoiceOperationalLocation } from '../../invoiceHotHistory';
import { classRequiresTermoRecebimento, mergeEmpenhoClassDefinitions } from '../../empenhoClasses';
import { registeredEmpenhoPdf } from '../consulta-drive/empenhoPdfDownload';
import { fiscalStorage } from '../consulta-drive/fiscalPdf';
import {invoicePdfDownload} from '../consulta-drive/invoicePdfDownload';
import {receiptPdfDiagnostic} from './sourcePdfDiagnostic.mjs';
import { POST as downloadInvoice } from '../../../app/api/notas-fiscais/baixar-pdf/route';
import { HGESM_SECTOR_EMAIL } from '../../hgesmWorkspace';
import { receiptSourceFingerprint, deriveInvoiceReceiptStatus } from './invoiceDocumentIdentity.mjs';
import { receiptLinksIssued, receiptDispatched, planReceiptDispatch, mayCancelUnissuedReceipt } from './dispatch.mjs';
import {DISCARDED_FICTIONAL,discardFictionalRecord} from './discardFictional.mjs';
import {designationRevision,designationKey,designationMembers,readDesignationEmails,bindDesignationForTest,bindDesignationForInstitution,bindDesignationForDirect,designationBindingMatches} from './designations.mjs';
import {designationStore} from './designationStore';
import {projectReceiptProgress} from './backupProgress.mjs';
import { verifyArchiveIntegrity, verifyDirectGovArchive, directGovPreflight, matchesCertificateName } from './govArchive';
import { sendAdminDigestViaGmail, verifyAdminDigestGmailSender } from '../adminDigestGmail';

const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const safeId=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(v);
const text=(v:unknown,max=300):string=>{requireFiscal(typeof v==='string'&&v.trim().length>0&&v.trim().length<=max,422,'Informação inválida.');return v.trim();};
const number=(v:unknown):number=>{requireFiscal(typeof v==='number'&&Number.isFinite(v)&&v>=0,422,'Valor fiscal inválido.');return v;};
const names=(c:Comissao)=>[c.presidente,...c.auxiliares].map(m=>m.postoGraduacao+' '+m.nomeCompleto).join('; ');
const isEligible=(n:Invoice)=>['APROVISIONAMENTO','COMISSAO'].includes(getInvoiceOperationalLocation(n));
const scope=(uid:string)=>({uid,workspace:PILOT_WORKSPACE_ID,ug:PILOT_UG});
const lookup=(db:FiscalFirestore,collection:Parameters<FiscalFirestore['path']>[0],id:unknown)=>{requireFiscal(safeId(id),422,'Identificador inválido.');return db.path(collection,id);};
const shaManifest=(manifest:Data)=>hash(canonicalJson(manifest));
const membersOf=(b:Data):Data[]=>b.manifest.members||[];
const memberState=(b:Data,id:string):Data=>b.memberStates?.[id]||{};
const memberPath=(db:FiscalFirestore,b:Data,id:string)=>db.path('receiptPilotMemberSignatures',declarationKey({batchId:b.manifest.batchId,version:b.manifest.version,memberId:id}));
const declarationPath=(db:FiscalFirestore,b:Data,id:string)=>db.path('receiptPilotDeclarations',declarationKey({batchId:b.manifest.batchId,version:b.manifest.version,memberId:id}));
const signatureSet=(b:Data)=>receiptPdfRevision(membersOf(b),b.memberStates||{},{rendererVersion:b.pdfRendererVersion,synthetic:b.synthetic===true,official:officialManifest(b),closed:!!b.supersededBy});
const completePdfs=(b:Data)=>b.manifest.documents.every((d:Data)=>b.fileRefs[d.termId]?.revision===signatureSet(b));
const publicBatch=(b:Data,memberId?:string)=>({id:b.manifest.batchId,supersededBy:b.supersededBy||null,supersedes:b.supersedes||null,commissionId:b.commissionId||null,version:b.manifest.version,createdAt:b.createdAt,manifestHash:b.manifestHash,linksIssued:receiptLinksIssued(b),signatureFlow:directGov(b)?GOV_DIRECT:'google-link',dispatched:receiptDispatched(b),
  documents:b.manifest.documents.map((d:Data)=>({termId:d.termId,invoiceId:d.invoiceId,snapshot:d.snapshot})),declaration:b.manifest.declaration,
  members:membersOf(b).map(m=>{const state=memberState(b,m.memberId);return {memberId:m.memberId,name:m.name,role:m.role,...(!memberId?{email:m.email,inviteEmail:state.inviteEmail,inviteExpiresAt:state.inviteExpiresAt}:{}),time:state.time,govStatus:state.govStatus,receiptStatus:state.receiptStatus,declarationReady:state.declarationReady,archiveHash:!memberId?state.archiveHash:undefined,nup:!memberId?state.nup:undefined,joinedAt:!memberId?state.joinedAt:undefined,revokedAt:state.revokedAt};}),
  ...(memberId?{memberId,signature:memberState(b,memberId).time?{time:memberState(b,memberId).time,govStatus:memberState(b,memberId).govStatus,receiptStatus:memberState(b,memberId).receiptStatus,declarationReady:memberState(b,memberId).declarationReady,pdfStatus:completePdfs(b)?'ready':'pending'}:null}:{}),
  pdfStatus:completePdfs(b)?'ready':'pending',synthetic:b.synthetic,realInvoiceTest:b.manifest.realInvoiceTest===true,cancelledAt:b.cancelledAt||null,...(b.supersededBy==='remessa-cancelada-sem-envio'?{copyCleanup:{done:(b.discardedReceiptTerms||[]).length,total:b.manifest.documents.length}}:{})});

function checkFirestoreSize(value:Data){requireFiscal(Buffer.byteLength(canonicalJson(value))<850000,422,'Metadados excedem a capacidade de um documento Firestore; reduza o volume de dados ou solicite particionamento.');}
function verifyBatch(b:Data|null|undefined){
  requireFiscal(b&&b.manifest?.workspaceId===PILOT_WORKSPACE_ID&&b.manifest.ug===PILOT_UG&&validReceiptPurpose(b)&&
    Array.isArray(b.manifest.members)&&b.manifest.members.length>0&&b.manifestHash===shaManifest(b.manifest),409,'Lote indisponível ou divergente.');
  requireFiscal(!b.manifest.realInvoiceTest||(b.synthetic===true&&membersOf(b).every(m=>isPilotMemberId(m.memberId))),409,'Homologação divergente.');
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
// Deployment-only readiness proof. The caller must first authenticate the pinned
// Google deployment service account. This function never accepts scope or IDs
// from the request and never writes to Firestore, Drive or Gmail.
export async function receiptPilotPreflight(){
  const policy=readPilotPolicy(),uid=process.env.PRISMA_FUNDADOR_UID;
  requireFiscal(!!uid&&['0','1'].includes(process.env.EMPROVEX_RECEIPT_PILOT_DESIGNATED_ENABLED||'')&&
    process.env.EMPROVEX_RECEIPT_PILOT_WHATSAPP_ENABLED==='0'&&
    process.env.PRISMA_WORKSPACE===PILOT_WORKSPACE_ID&&process.env.PRISMA_UG===PILOT_UG,403,'Escopo de homologação inválido.');
  text(process.env.EMPROVEX_RECEIPT_PILOT_SIGNER_NAME,120);
  await activeScope(await FiscalFirestore.open(scope(uid)));
  await receiptDrive();
  if(policy.designated)await directGovPreflight();
  requireFiscal(process.env.EMPROVEX_RECEIPT_PILOT_GMAIL_ENABLED==='1',503,'Comprovante Gmail não habilitado.');
  const gmail=await receiptMailAvailability(policy);
  return {ready:true,scope:policy.designated?'founder-institutional':'founder-synthetic-only',drive:'private',gmail,revision:process.env.K_REVISION};
}
async function receiptMailAvailability(policy=readPilotPolicy()){
 if(policy.designated&&process.env.EMPROVEX_ADMIN_DIGEST_GMAIL_FROM?.trim().toLowerCase()!==HGESM_SECTOR_EMAIL)return 'institutional-not-configured';
 await verifyAdminDigestGmailSender(receiptGmailFrom({synthetic:!policy.designated,policy,configured:process.env.EMPROVEX_ADMIN_DIGEST_GMAIL_FROM,institutional:HGESM_SECTOR_EMAIL}));return 'verified';
}
const receiptMailConfigured=(b:Data)=>process.env.EMPROVEX_RECEIPT_PILOT_GMAIL_ENABLED==='1'&&(b.synthetic===true||process.env.EMPROVEX_ADMIN_DIGEST_GMAIL_FROM?.trim().toLowerCase()===HGESM_SECTOR_EMAIL);
async function admin(req:Request){
  const identity=await verifyReceiptPilotFounder(req);
  const db=await FiscalFirestore.open(scope(identity.uid));await activeScope(db);return {identity,db};
}
// Recheck the exact saved composition/version on every invitation and signer
// request, including inside transactions that register signatures/declarations.
// Editing designations never rewrites previously signed evidence.
async function designationCurrent(db:FiscalFirestore,b:Data,tx?:FiscalTransaction){
 const binding=b.manifest.designationBinding;
 if(!binding)return true;
 const read=async(path:string)=>tx?(await tx.getMany([path]))[0]:await db.get(path);
 const commission=await read(lookup(db,'comissoes',binding.commissionId));
 if(!commission)return false;
 const c=commission.data as Comissao;
 const metadata=directGov(b)?null:await read(db.path('receiptPilotDesignations',designationKey(c)));
 return designationBindingMatches(binding,c,metadata,membersOf(b),officialManifest(b));
}
const changedDesignation='As contas em Designações foram alteradas. Prepare uma nova versão da remessa com os dados atualizados.';
async function signer(req:Request,token:unknown) {
  requireFiscal(typeof token==='string'&&/^[A-Za-z0-9_-]{43}$/.test(token),403,'Convite inválido.');
  // Only hashes are persisted/used as lookup keys; the invitation alone never authorizes access.
  const google=await verifyReceiptPilotGoogleIdentity(req);
  const tokenHash=hash(token),db=await FiscalFirestore.open(scope(google.uid));
  await activeScope(db);
  const invPath=db.path('receiptPilotInvitations',tokenHash);
  const invitation=(await db.get(invPath))?.data;
  requireFiscal(invitation,403,'Convite inválido.');
  const batchPath=lookup(db,'receiptPilotBatches',invitation.batchId);
  const batch=verifyBatch((await db.get(batchPath))?.data);
  const target=membersOf(batch).find(m=>m.memberId===invitation.memberId);
  requireFiscal(target,403,'Membro indisponível.');
  const testEmail=batch.synthetic===true&&batch.manifest.realInvoiceTest===true&&isPilotMemberId(target.memberId)&&target.email?target.email:undefined;
  const identity=bindReceiptPilotSigner(google,invitation as any,testEmail);
  requireFiscal(allowPilotBatch(batch.synthetic,readPilotPolicy()),403,'Convite de versão anterior indisponível.');
  const check=(i:Data,b:Data)=>{
    requireFiscal(allowPilotBatch(b.synthetic,readPilotPolicy()),403,'Convite indisponível.');
    assertInvitation({token,invitation:i,batchId:b.manifest.batchId,version:b.manifest.version,manifestHash:b.manifestHash,now:Date.now()});
    requireFiscal(!b.supersededBy&&memberState(b,identity.memberId).inviteHash===tokenHash&&!memberState(b,identity.memberId).revokedAt&&membersOf(b).some(m=>m.memberId===identity.memberId)&&i.email===identity.email&&(!i.uid||i.uid===identity.uid)&&(!b.synthetic||testMemberEmailAllowed(b,membersOf(b).find(m=>m.memberId===identity.memberId),identity.email,readPilotPolicy())),403,'Convite substituído ou não autorizado.');
  };
  check(invitation,batch);
  requireFiscal(await designationCurrent(db,batch),403,changedDesignation);
  const checked=async(tx:FiscalTransaction)=>{
    const [currentInv,currentBatch]=await tx.getMany([invPath,batchPath]);
    const b=verifyBatch(currentBatch?.data);
    requireFiscal(currentInv,403,'Convite inválido.');check(currentInv.data,b);
    requireFiscal(await designationCurrent(db,b,tx),403,changedDesignation);
    return {inv:currentInv.data,b};
  };
  requireFiscal(!directGov(batch),403,'Remessa assinada diretamente pelo Gov.br.');
  return {db,identity,invPath,batchPath,batch,tokenHash,checked};
}
async function sourcePdf(db:FiscalFirestore,req:Request,key:string,invoice:Invoice){
  // createBatch has already verified founder identity, active institutional scope,
  // exact record key, UG and eligibility. Both branches use the canonical PDF
  // validator (private ACL, folder, metadata, size and SHA-256). Service-imported
  // notes must retain the D4 reservation/staging proof and server Drive grant.
  const request=new Request('https://emprovex.com.br/api/notas-fiscais/baixar-pdf',{
    method:'POST',headers:req.headers,body:JSON.stringify({recordKey:key})
  });
  try{
    const response=invoice.fiscalDriveService===true
      ?await downloadInvoice(request)
      :await invoicePdfDownload(request,{
       authorize:async()=>db.scope,
       readInvoice:async(scope,requestedKey)=>scope.workspace===PILOT_WORKSPACE_ID&&scope.ug===PILOT_UG&&requestedKey===key&&
         (invoice.recordKey||invoice.id)===key&&(!invoice.fiscalUg||invoice.fiscalUg===scope.ug)?invoice:null,
       ...fiscalStorage(db,req)
      });
    if(!response.ok){
      const error=await response.json().catch(()=>null);
      throw new FiscalError(response.status,typeof error?.erro==='string'?error.erro:'');
    }
    return new Uint8Array(await response.arrayBuffer());
  }catch(error){
    const status=error instanceof FiscalError?error.status:503;
    throw new FiscalError(status,receiptPdfDiagnostic({nf:invoice.id,ne:invoice.empenhoId,kind:'PDF da NF',status,reason:error instanceof FiscalError?error.message:undefined}));
  }
}
async function supportingPdf(db:FiscalFirestore,req:Request,doc:InvoicePdfDocument,invoice:Invoice,kind:string){
 const storage=doc.storage;
 requireFiscal(storage?.provider==='google-drive'&&storage.status==='active'&&storage.workspaceId===PILOT_WORKSPACE_ID&&
   typeof storage.objectKey==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(storage.objectKey)&&typeof storage.folderKey==='string'&&/^[a-f0-9]{64}$/.test(storage.sha256||'')&&Number.isSafeInteger(doc.size)&&doc.size>5&&doc.size<=10*1024*1024,409,'Anexo sem vínculo privado verificável.');
 const provider=fiscalStorage(db,req),m=await provider.metadata(storage.objectKey);
 requireFiscal(m?.id===storage.objectKey&&m.mimeType==='application/pdf'&&m.trashed===false&&Number(m.size)===doc.size&&m.parents?.length===1&&m.parents[0]===storage.folderKey&&m.appProperties?.ownerApp==='EMPROVEX'&&
   m.appProperties.emprovexWorkspaceId===PILOT_WORKSPACE_ID&&m.appProperties.emprovexDocumentType===kind&&m.appProperties.emprovexEmpenhoId===invoice.empenhoId.trim().toUpperCase()&&m.appProperties.emprovexInvoiceId===invoice.id.trim().toUpperCase()&&Array.isArray(m.permissions)&&m.permissions.length>0&&m.permissions.every((p:Data)=>p.type==='user'),403,'Anexo fora do vínculo privado.');
 const response=await provider.bytes(storage.objectKey);
 requireFiscal(response.ok&&response.body,409,'Anexo indisponível.');
 const reader=response.body.getReader(),chunks:Uint8Array[]=[];let length=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.length;requireFiscal(length<=doc.size,409,'Tamanho divergente.');chunks.push(value);}}finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
 const bytes=Buffer.concat(chunks);
 requireFiscal(length===doc.size&&bytes.subarray(0,5).toString()==='%PDF-'&&pdfHash(bytes)===storage.sha256,409,'Integridade do anexo não confirmada.');
 return bytes;
}
async function realTestBase(db:FiscalFirestore,req:Request,invoice:Invoice,original:Uint8Array,term:Uint8Array,nePdf:()=>Promise<Uint8Array>,official=false){
 const sources=[await nePdf(),original];
 if(invoice.espelhoNotaFiscalPdf)sources.push(await supportingPdf(db,req,invoice.espelhoNotaFiscalPdf,invoice,'invoice-mirror'));
 if(invoice.certificadoAutenticidadePdf)sources.push(await supportingPdf(db,req,invoice.certificadoAutenticidadePdf,invoice,'invoice-authenticity'));
 for(const d of invoice.outrosDocumentosPdf||[])sources.push(await supportingPdf(db,req,d,invoice,'invoice-other'));
 return buildTestConsolidatedBase(term,sources,official);
}
// Preparation artifacts are private; fiscal locks and numbering are committed only
// after all documents have been verified. A staged request builds one NF at a time
// to stay beneath Firebase Hosting's fixed request deadline.
async function archivePreparedReceipt(drive:Awaited<ReturnType<typeof receiptDrive>>,batchId:string,version:number,termId:string,invoiceId:string,snapshot:Snapshot,originalPdf:Uint8Array,termPdf:Uint8Array,members:Data[],synthetic:boolean){
 const initialRevision=receiptPdfRevision(members,{}, {rendererVersion:CONSOLIDATED_RENDERER_VERSION,official:!synthetic});
 const [original,term]=await Promise.all([drive.write(hash(batchId+':'+termId+':original'),originalPdf),drive.write(hash(batchId+':'+termId+':base'),termPdf)]);
 const rendered=await consolidateTerm(termPdf,{batchId,version,termId,termHash:term.sha256,vistoResponsavel:snapshot.vistoResponsavel,official:!synthetic,termBasePages:snapshot.termPageCount},members as any,{});
 const current=await drive.write(hash(batchId+':'+termId+':'+initialRevision),rendered);
 return {record:{termId,invoiceId,originalPdfHash:original.sha256,termPdfHash:term.sha256,snapshot},refs:{original,term,current,revision:initialRevision}};
}
const preparationId=(id:unknown):string=>{requireFiscal(typeof id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id),422,'Identificador de preparação inválido.');return id;};
const prepProgress=(p:Data)=>({id:p.id,processed:p.records.length,total:p.documents.length,state:'preparing'});
export async function createBatch(req:Request,body:Data) {
  const {db,identity}=await admin(req);
  const staged=body.action==='create-plan',batchId=staged?preparationId(body.operationId):randomUUID(),synthetic=body.synthetic===true,realInvoiceTest=synthetic&&body.realInvoiceTest===true;
  requireFiscal(!staged||!synthetic,422,'Preparação em etapas é exclusiva de remessas oficiais.');
  requireFiscal(allowPilotBatch(synthetic,readPilotPolicy()),403,'Criação indisponível no modo atual.');
  const stagePath=staged?db.path('receiptPilotPreparations',batchId):null;
  requireFiscal(body.signatureFlow===undefined||body.signatureFlow==='google-link'||staged&&body.signatureFlow===GOV_DIRECT,422,'Fluxo inválido.');
  const requestHash=staged?hash(canonicalJson({commissionId:body.commissionId||null,invoiceIds:body.invoiceIds||null,supersedes:body.supersedes||null,...(body.signatureFlow?{signatureFlow:body.signatureFlow}:{})})):'';
  if(stagePath){
    const [existing,batch]=await Promise.all([db.get(stagePath),db.get(db.path('receiptPilotBatches',batchId))]);
    if(batch){const b=verifyBatch(batch.data);requireFiscal(b.preparationRequestHash===requestHash&&!b.synthetic,409,'Esta preparação pertence a outro pedido.');return {id:batchId,state:'complete',processed:b.manifest.documents.length,total:b.manifest.documents.length};}
    if(existing){requireFiscal(existing.data.requestHash===requestHash,409,'Esta preparação pertence a outro pedido.');return prepProgress(existing.data);}
  }
  const previousPath=body.supersedes?lookup(db,'receiptPilotBatches',body.supersedes):null;
  const previous=previousPath?verifyBatch((await db.get(previousPath))?.data):null;
  requireFiscal(!previous||(!previous.supersededBy&&!previous.synthetic&&!synthetic),409,'Versão anterior indisponível para substituição.');
  const version=previous?previous.manifest.version+1:1;
  const direct=staged&&(body.signatureFlow?body.signatureFlow===GOV_DIRECT:!!previous&&directGov(previous));
  requireFiscal(!previous||!body.signatureFlow||direct===directGov(previous)||membersOf(previous).every(m=>!memberState(previous,m.memberId).time),409,'Já existem assinaturas nesta remessa; preserve a modalidade atual.');
  let members:Data[]=[];
  let designationBinding:ReturnType<typeof bindDesignationForTest>['binding']|undefined;
  const input=previous?previous.manifest.documents.map((d:Data)=>d.invoiceId):body.invoiceIds;
  const commissionId=previous?previous.commissionId:body.commissionId;
  requireFiscal((synthetic&&!realInvoiceTest) || (Array.isArray(input)&&input.length>=1&&input.every(safeId)&&new Set(input).size===input.length),422,'Selecione as NFs do lote, sem duplicatas.');
  const sourceVersions=new Map<string,string|undefined>(),locks:string[]=[];
  const assignedTerms=new Map<string,Invoice>();let termCounterPath:string|undefined,termCounter=0,counterData:Data={};
  // Request-local single-flight for a shared NE; no persistent cache or extra reads.
  const empenhoRows=new Map<string,Promise<Stored|null>>();
  const nePdfs=new Map<string,Promise<Uint8Array>>();
  function reusedEmpenho(path:string){
   let found=empenhoRows.get(path);if(!found){found=db.get(path);empenhoRows.set(path,found);}return found;
  }
  function reusedNePdf(invoice:Invoice,pinned:Stored){
   const key=pinned.path+':'+pinned.updateTime;
   let found=nePdfs.get(key);
   if(found){nePdfs.delete(key);nePdfs.set(key,found);return found;}
   // Bound memory to four source PDFs (the existing preparation concurrency).
   if(nePdfs.size>=4){const oldest=nePdfs.keys().next().value;if(oldest)nePdfs.delete(oldest);}
   found=(async()=>{
    const res=await registeredEmpenhoPdf(db,new Request(req.url,{method:'POST',headers:req.headers,body:JSON.stringify({empenho:invoice.empenhoId})}),pinned);
    requireFiscal(res.ok,409,'PDF da NE indisponível para o consolidado de teste.');
    return new Uint8Array(await res.arrayBuffer());
   })();
   nePdfs.set(key,found);return found;
  }
  function pin(path:string,version:string|undefined){requireFiscal(!sourceVersions.has(path)||sourceVersions.get(path)===version,409,'Fonte alterada durante a preparação; reabra o lote.');sourceVersions.set(path,version);}
  const records:{termId:string;invoiceId:string;originalPdfHash:string;termPdfHash:string;snapshot:Snapshot}[]=[],fileRefs:Data={};
  const pendingDocs:{termId:string;invoiceId:string;snapshot:Snapshot}[]=[];
  const drive=staged?null:await receiptDrive();
  async function prepare(termId:string,invoiceId:string,snapshot:Snapshot,originalPdf:Uint8Array,termPdf:Uint8Array){
    const prepared=await archivePreparedReceipt(drive!,batchId,version,termId,invoiceId,snapshot,originalPdf,termPdf,members,synthetic);
    fileRefs[termId]=prepared.refs;records.push(prepared.record);
  }
  if(synthetic&&!realInvoiceTest){
    members=[{memberId:PILOT_MEMBER_ID,name:text(process.env.EMPROVEX_RECEIPT_PILOT_SIGNER_NAME,120),role:'Homologador — sem efeito oficial',email:''}];
    const snapshot:Snapshot={nf:'TESTE-001',ne:'TESTE-NE',supplier:'Fornecedor fictício — somente homologação',date:new Date().toISOString().slice(0,10),total:12,commission:'Comissão de homologação',bi:'SEM BI OFICIAL',items:[{description:'Gênero fictício',unit:'UN',quantity:2,unitPrice:6,total:12}]};
    const termId=randomUUID(),termPdf=generateTerm(snapshot,batchId,termId,version);
    await prepare(termId,randomUUID(),snapshot,generateTerm(snapshot,batchId,termId,version),termPdf);
  }else{
    const commissionPath=lookup(db,'comissoes',commissionId);
    const commission=await db.get(commissionPath);requireFiscal(commission,422,'Comissão não localizada.');
    const c=commission.data as Comissao;
    pin(commissionPath,commission.updateTime);
    const revision=designationRevision(c);
    const metadataPath=db.path('receiptPilotDesignations',designationKey(c));
    const metadata=direct?null:await db.get(metadataPath);if(!direct)pin(metadataPath,metadata?.updateTime);
    if(realInvoiceTest){
      try{
        const bound=bindDesignationForTest(c,metadata);
        designationBinding=bound.binding;
        members=makeRealTestMembers(text(process.env.EMPROVEX_RECEIPT_PILOT_SIGNER_NAME,120),1+c.auxiliares.length,bound.emails);
      }catch(e){requireFiscal(false,422,e instanceof Error?e.message:'Contas de teste inválidas.');}
    }
    else {
      let addresses:string[]=[];try{const bound=direct?bindDesignationForDirect(c):bindDesignationForInstitution(c,metadata);addresses=bound.emails;designationBinding=bound.binding;}catch(e){requireFiscal(false,422,e instanceof Error?e.message:'Contas da designação inválidas.');}
      requireFiscal(direct||addresses.every(Boolean),422,'Salve o e-mail Google individual de todos os membros em Designações antes de preparar a remessa oficial.');
      members=sealMembers(designationMembers(c).map((m:any,i:number)=>({memberId:hash(c.id+':'+revision+':'+i),name:text(m.postoGraduacao+' '+m.nomeCompleto,120),legalName:text(m.nomeCompleto,120),role:i===0?'Presidente':i+'º Auxiliar',email:addresses[i]})));
      requireFiscal(members.every(m=>!m.email||!readPilotPolicy().emails.includes(m.email)),422,'Contas pessoais de homologação não podem representar designações oficiais.');
    }
    const classesPath=db.path('settings','empenhoClasses'),classConfig=await db.get(classesPath);
    pin(classesPath,classConfig?.updateTime);
    const classDefinitions=mergeEmpenhoClassDefinitions(classConfig?.data.classes||[]);
    const sendDate=new Date().toISOString();
    const invoiceRows=new Map<string,Stored|null>();
    for(let offset=0;offset<input.length;offset+=4){const rows=await Promise.all((input.slice(offset,offset+4) as string[]).map(async id=>[id,await db.get(db.path('invoices',id))] as const));for(const [id,row] of rows)invoiceRows.set(id,row);}
    if(!synthetic&&[...invoiceRows.values()].some(row=>!row?.data.termoNumero)){
      termCounterPath=db.path('settings','termoRecebimentoCounter');const counter=await db.get(termCounterPath);
      requireFiscal(counter&&Number.isSafeInteger(counter.data.currentNumber)&&counter.data.currentNumber>=0,409,'Contador de Termos indisponível.');pin(termCounterPath,counter.updateTime);counterData=counter.data;
      const highest=await db.highestTermoNumero();termCounter=Math.max(counter.data.currentNumber,highest);
    }

    for(let offset=0;offset<input.length;offset+=4)await Promise.all(input.slice(offset,offset+4).map(async(id:string)=>{
      const invoicePath=db.path('invoices',id),n=invoiceRows.get(id);
      requireFiscal(n,404,'NF indisponível.');
      let invoice=n.data as Invoice;
      if(!synthetic&&(!invoice.termoNumero||!invoice.termoEmissaoDate)){
        requireFiscal(invoice.termoNumero||termCounterPath,409,'Contador indisponível.');
        invoice={...invoice,termoNumero:invoice.termoNumero||++termCounter,termoEmissaoDate:invoice.termoEmissaoDate||sendDate};assignedTerms.set(invoicePath,invoice);
      }
      requireFiscal((invoice.recordKey||invoice.id)===id&&isEligible(invoice)&&(!invoice.fiscalUg||invoice.fiscalUg===PILOT_UG),409,'NF não está apta à comissão.');
      const ep=lookup(db,'empenhos',invoice.empenhoId),ne=await reusedEmpenho(ep);requireFiscal(ne,409,'Empenho indisponível.');
      const empenho=ne.data as Empenho;
      requireFiscal(empenho.id===invoice.empenhoId&&Array.isArray(invoice.items)&&invoice.items.length>0&&classRequiresTermoRecebimento(empenho.classification,classDefinitions),409,'Itens inválidos ou comissão dispensada.');
      const location=getInvoiceOperationalLocation(invoice);
      if(realInvoiceTest)requireFiscal(location==='APROVISIONAMENTO',409,'Homologação: selecione NFs ainda no Aprovisionamento.');
      const snapshot:Snapshot={sourceFingerprint:receiptSourceFingerprint(invoice,empenho),nf:text(invoice.id)+(invoice.fiscalSeries?' / '+invoice.fiscalSeries:''),ne:text(empenho.id),supplier:text(empenho.supplier),
        date:text(invoice.issueDate),total:number(invoice.totalValue),...(empenho.date?{neDate:text(empenho.date)}:{}),neTotal:empenho.items.reduce((sum,item)=>sum+number(item.quantity)*number(item.unitPrice),0),invoiceSupplier:text(invoice.supplier||empenho.supplier),...(invoice.termoNumero?{receiptNumber:invoice.termoNumero}:{}),...(invoice.termoEmissaoDate&&/^\d{4}/.test(invoice.termoEmissaoDate)?{receiptYear:Number(invoice.termoEmissaoDate.slice(0,4))}:{}),commission:realInvoiceTest?'Homologação de '+members.length+' campos — nenhuma representação oficial':text(names(c),800),bi:realInvoiceTest?'SEM ATESTE OFICIAL':text(c.boletimNumero+' — '+c.boletimData),vistoResponsavel:c.vistoResponsavel==='ORDENADOR_DESPESAS'?'ORDENADOR_DESPESAS':'FISCAL_ADMINISTRATIVO',
        items:invoice.items.map(i=>{const item=empenho.items.find(x=>x.id===i.itemId);requireFiscal(item,409,'Item sem vínculo no empenho.');
          return {description:text(item.name),unit:text(item.unit),quantity:number(i.quantity),unitPrice:number(item.unitPrice),total:number(i.subtotal),code:item.itemCompraNumber||item.id};})};
      requireFiscal(realInvoiceTest||c.mesReferencia===(location==='APROVISIONAMENTO'?sendDate:invoice.comissaoDate||sendDate).slice(0,7),409,'Comissão de outro período.');
      const termId=randomUUID();
      pin(invoicePath,n.updateTime);pin(ep,ne.updateTime);locks.push(db.path('receiptPilotInvoiceLocks',hash(id)));
      if(staged){pendingDocs.push({termId,invoiceId:id,snapshot});return;}
      const originalPdf=await sourcePdf(db,req,id,invoice),termPdf=generateTerm(snapshot,batchId,termId,version,!synthetic,pages=>{if(!synthetic)snapshot.termPageCount=pages;});
      let consolidated:Uint8Array=termPdf;
      if(realInvoiceTest||!synthetic){
        try{consolidated=await realTestBase(db,req,invoice,originalPdf,termPdf,()=>reusedNePdf(invoice,ne),!synthetic); }
        catch(error){const status=error instanceof FiscalError?error.status:503;throw new FiscalError(status,receiptPdfDiagnostic({nf:invoice.id,ne:invoice.empenhoId,kind:'PDF da NE ou anexos',status,reason:error instanceof FiscalError?error.message:undefined}));}
      }
      await prepare(termId,id,snapshot,originalPdf,consolidated);
    }));
  }
  if(stagePath){
    requireFiscal(designationBinding,409,'Designação indisponível.');
    // Stable user selection order, with no private PDF data in Firestore.
    const documents=(input as string[]).map(id=>pendingDocs.find(d=>d.invoiceId===id)!);
    const plan={id:batchId,requestHash,createdAt:Date.now(),createdBy:identity.uid,version,commissionId,members,designationBinding,...(direct?{signatureFlow:GOV_DIRECT}:{}),documents,records:[],fileRefs:{},
      sourceVersions:[...sourceVersions].map(([path,v])=>({path,version:v??null})),locks,previousPath,previousManifestHash:previous?.manifestHash||null,supersedes:previous?.manifest.batchId||null,
      termCounterPath:termCounterPath||null,termCounter,counterData,assignedTerms:[...assignedTerms].map(([path,n])=>({path,termoNumero:n.termoNumero,termoEmissaoDate:n.termoEmissaoDate})),lease:null};
    checkFirestoreSize(plan);
    return db.transaction(async tx=>{
      const [existing,batch,...lockDocs]=await tx.getMany([stagePath,db.path('receiptPilotBatches',batchId),...locks]);
      if(batch){const b=verifyBatch(batch.data);requireFiscal(b.preparationRequestHash===requestHash,409,'Preparação divergente.');return {id:batchId,state:'complete',processed:b.manifest.documents.length,total:b.manifest.documents.length};}
      if(existing){requireFiscal(existing.data.requestHash===requestHash,409,'Preparação divergente.');return prepProgress(existing.data);}
      requireFiscal(lockDocs.every(d=>previous?d?.data.batchId===previous.manifest.batchId:!d),409,'NF já tem outra remessa.');
      tx.put(stagePath,plan);return prepProgress(plan);
    },{retryContention:true});
  }
  // Metadata only; no aggregate PDF bytes retained or fixed number of selected NFs.
  const sealed=sealHashedManifest({batchId,version,records,members,realInvoiceTest,official:!synthetic,...(designationBinding?{designationBinding}:{})});
  checkFirestoreSize(sealed);
  const path=db.path('receiptPilotBatches',batchId);
  await db.transaction(async tx=>{
    const versions=await tx.getMany([...sourceVersions.keys()]);requireFiscal(versions.every((d,i)=>d?.updateTime===[...sourceVersions.values()][i]),409,'Dados alterados; confira novamente.');
    const [newBatch,...lockDocs]=await tx.getMany([path,...locks]);
    requireFiscal(!newBatch&&lockDocs.every(d=>previous?d?.data.batchId===previous.manifest.batchId:!d),409,'NF já tem outro lote piloto.');
    const old=previousPath?(await tx.getMany([previousPath]))[0]:null;
    requireFiscal(!previous||!!old&&old.data.manifestHash===previous.manifestHash&&!old.data.supersededBy,409,'Versão já substituída.');
    if(termCounterPath)tx.put(termCounterPath,{...counterData,currentNumber:termCounter});
    for(const [invoicePath,invoice] of assignedTerms)tx.put(invoicePath,invoice);
    for(const lock of locks)tx.put(lock,{batchId,version});
    // Preparation reserves documents; location is untouched until a link is issued.
    if(previousPath&&old)tx.put(previousPath,{...old.data,supersededBy:batchId,supersededAt:Date.now()});
    const batch={...sealed,pdfRendererVersion:CONSOLIDATED_RENDERER_VERSION,createdAt:Date.now(),createdBy:identity.uid,synthetic,fileRefs,memberStates:{},commissionId:synthetic&&!realInvoiceTest?null:commissionId,supersedes:previous?.manifest.batchId||null};
    checkFirestoreSize(batch);tx.put(path,batch);requireFiscal(Buffer.byteLength(JSON.stringify(tx.writes))<10*1024*1024,422,'Solicitação excede a capacidade em bytes da transação Firestore.');
  });
  return {id:batchId};
}
async function prepareNextReceipt(req:Request,body:Data){
 const {db}=await admin(req),id=preparationId(body.operationId),path=db.path('receiptPilotPreparations',id),batchPath=db.path('receiptPilotBatches',id);
 requireFiscal(readPilotPolicy().designated,403,'Preparação institucional indisponível.');
 const leaseId=randomUUID();
 const claimed=await db.transaction(async tx=>{
   const [row,batch]=await tx.getMany([path,batchPath]);
   if(batch){const b=verifyBatch(batch.data);requireFiscal(!b.synthetic,409,'Remessa divergente.');return {complete:true,progress:{id,state:'complete',processed:b.manifest.documents.length,total:b.manifest.documents.length}};}
   requireFiscal(row&&row.data.id===id,404,'Preparação não localizada.');
   const plan=row.data;
   requireFiscal(plan.createdAt+24*60*60*1000>Date.now(),409,'Preparação expirada. Atualize a seleção.');
   if(plan.records.length===plan.documents.length)return {complete:true,progress:prepProgress(plan)};
   requireFiscal(!plan.lease||plan.lease.expiresAt<=Date.now(),409,'Uma nota ainda está sendo preparada. Aguarde e tente continuar a mesma remessa.');
   const next=plan.documents[plan.records.length];
   requireFiscal(next&&safeId(next.invoiceId),409,'Preparação divergente.');
   const current=await tx.getMany([db.path('invoices',next.invoiceId),db.path('empenhos',next.snapshot.ne)]);
   const pinned=new Map(plan.sourceVersions.map((v:Data)=>[v.path,v.version]));
   requireFiscal(current.every(r=>r&&pinned.get(r.path)===r.updateTime),409,'NF ou empenho alterado. Atualize a seleção.');
   tx.put(path,{...plan,lease:{id:leaseId,expiresAt:Date.now()+120000}});
   return {complete:false,plan,next,invoice:current[0]!.data as Invoice,ne:current[1]!};
 },{retryContention:true});
 if(claimed.complete)return claimed.progress;
 const {plan,next,invoice,ne}=claimed as {plan:Data;next:Data;invoice:Invoice;ne:Stored};
 try{
   const assignment=plan.assignedTerms.find((v:Data)=>v.path===db.path('invoices',next.invoiceId));
   const assigned=assignment?{...invoice,termoNumero:assignment.termoNumero,termoEmissaoDate:assignment.termoEmissaoDate}:invoice;
   const snapshot={...next.snapshot} as Snapshot;
   requireFiscal(receiptSourceFingerprint(assigned,ne.data)===snapshot.sourceFingerprint,409,'NF ou empenho alterado.');
   const original=await sourcePdf(db,req,next.invoiceId,assigned);
   const term=generateTerm(snapshot,id,next.termId,plan.version,true,pages=>{snapshot.termPageCount=pages;});
   let base:Uint8Array;
   try{
     base=await realTestBase(db,req,assigned,original,term,async()=>{
       const response=await registeredEmpenhoPdf(db,new Request(req.url,{method:'POST',headers:req.headers,body:JSON.stringify({empenho:assigned.empenhoId})}),ne);
       requireFiscal(response.ok,409,'PDF da NE indisponível para o consolidado.');
       return new Uint8Array(await response.arrayBuffer());
     },true);
   }catch(error){const status=error instanceof FiscalError?error.status:503;throw new FiscalError(status,receiptPdfDiagnostic({nf:assigned.id,ne:assigned.empenhoId,kind:'PDF da NE ou anexos',status,reason:error instanceof FiscalError?error.message:undefined}));}
   const prepared=await archivePreparedReceipt(await receiptDrive(),id,plan.version,next.termId,next.invoiceId,snapshot,original,base,plan.members,false);
   return db.transaction(async tx=>{
     const [row]=await tx.getMany([path]);requireFiscal(row&&row.data.lease?.id===leaseId&&row.data.records.length===plan.records.length,409,'Preparação alterada. Atualize antes de continuar.');
     const {snapshot:_,...record}=prepared.record;
     const updated={...row.data,records:[...row.data.records,{...record,termPageCount:snapshot.termPageCount??null}],fileRefs:{...row.data.fileRefs,[next.termId]:prepared.refs},lease:null};
     checkFirestoreSize(updated);tx.put(path,updated);return prepProgress(updated);
   },{retryContention:true});
 }catch(error){
   await db.transaction(async tx=>{const [row]=await tx.getMany([path]);if(row?.data.lease?.id===leaseId)tx.put(path,{...row.data,lease:null});},{retryContention:true}).catch(()=>undefined);
   throw error;
 }
}
async function receiptDispatchPaths(db:FiscalFirestore,tx:FiscalTransaction,b:Data,alreadyIssued:boolean,issuedAt:number){
 const sendPaths=new Map<string,Invoice>();
 if(!alreadyIssued&&(!b.synthetic||b.manifest.realInvoiceTest)){
      const docs:Data[]=b.manifest.documents;
      const lockPaths=docs.map(d=>db.path('receiptPilotInvoiceLocks',hash(d.invoiceId)));
      const invoicePaths=docs.map(d=>lookup(db,'invoices',d.invoiceId));
      const nePaths=docs.map(d=>lookup(db,'empenhos',d.snapshot.ne));
      const locks=await tx.getMany(lockPaths),rows=await tx.getMany(invoicePaths),nes=await tx.getMany(nePaths);
      requireFiscal(locks.every(l=>l?.data.batchId===b.manifest.batchId&&l?.data.version===b.manifest.version),409,'Vínculo da remessa alterado.');
      for(let i=0;i<docs.length;i++){
        const invoice=rows[i]?.data as Invoice|undefined,ne=nes[i]?.data as Empenho|undefined;
        requireFiscal(invoice&&ne&&(invoice.recordKey||invoice.id)===docs[i].invoiceId&&invoice.empenhoId===ne.id&&(!invoice.fiscalUg||invoice.fiscalUg===PILOT_UG),409,'NF ou empenho indisponível.');
        requireFiscal(!docs[i].snapshot.sourceFingerprint||receiptSourceFingerprint(invoice,ne)===docs[i].snapshot.sourceFingerprint,409,'Documentos alterados. Prepare uma nova remessa.');
        const dispatch=planReceiptDispatch({synthetic:b.synthetic,realInvoiceTest:b.manifest.realInvoiceTest,alreadyIssued,location:getInvoiceOperationalLocation(invoice)});
        requireFiscal(dispatch!=='invalid',409,'NF não está mais apta à Comissão.');
        if(dispatch==='move')sendPaths.set(invoicePaths[i],invoice);
      }
      if(sendPaths.size){
        const [c]=await tx.getMany([lookup(db,'comissoes',b.commissionId)]);
        requireFiscal(c?.data.mesReferencia===new Date(issuedAt).toISOString().slice(0,7),409,'Comissão de outro período. Prepare nova remessa.');
      }
    }
 return sendPaths;
}
async function finishPreparedReceipt(req:Request,body:Data){
 const {db,identity}=await admin(req),id=preparationId(body.operationId),path=db.path('receiptPilotPreparations',id),batchPath=db.path('receiptPilotBatches',id);
 requireFiscal(readPilotPolicy().designated,403,'Preparação institucional indisponível.');
 return db.transaction(async tx=>{
   const [existing,row]=await tx.getMany([batchPath,path]);
   if(existing){const b=verifyBatch(existing.data);requireFiscal(!b.synthetic,409,'Remessa divergente.');return {id,state:'complete',processed:b.manifest.documents.length,total:b.manifest.documents.length};}
   requireFiscal(row&&row.data.id===id,404,'Preparação não localizada.');
   const p=row.data;
   requireFiscal(p.createdAt+24*60*60*1000>Date.now()&&!p.lease&&p.records.length===p.documents.length&&p.documents.length>0,409,'Preparação ainda não concluída.');
   const versions=await tx.getMany(p.sourceVersions.map((v:Data)=>v.path));
   requireFiscal(versions.every((v,i)=>(v?.updateTime??null)===p.sourceVersions[i].version),409,'Dados ou designação alterados. Atualize a seleção.');
   const byPath=new Map(p.sourceVersions.map((v:Data,i:number)=>[v.path,versions[i]]));
   const locks=await tx.getMany(p.locks);
   requireFiscal(locks.every(l=>p.supersedes?l?.data.batchId===p.supersedes:!l),409,'NF já tem outra remessa.');
   const previous=p.previousPath?(await tx.getMany([p.previousPath]))[0]:null;
   requireFiscal(!p.supersedes||previous&&previous.data.manifestHash===p.previousManifestHash&&!previous.data.supersededBy,409,'Versão já substituída.');
   if(previous&&(p.signatureFlow===GOV_DIRECT)!==directGov(previous.data))requireFiscal(membersOf(previous.data).every(m=>!memberState(previous.data,m.memberId).time),409,'Uma assinatura chegou na modalidade anterior. Preserve o registro.');
   const records=p.records.map((r:Data,i:number)=>{
     const planned=p.documents[i];requireFiscal(planned.termId===r.termId&&planned.invoiceId===r.invoiceId&&p.fileRefs[r.termId]?.original.sha256===r.originalPdfHash&&p.fileRefs[r.termId]?.term.sha256===r.termPdfHash,409,'Documento preparado divergente.');
     return {termId:r.termId,invoiceId:r.invoiceId,originalPdfHash:r.originalPdfHash,termPdfHash:r.termPdfHash,snapshot:{...planned.snapshot,...(r.termPageCount?{termPageCount:r.termPageCount}:{})}};
   });
   const sealed=sealHashedManifest({batchId:id,version:p.version,records,members:p.members,official:true,designationBinding:p.designationBinding,...(p.signatureFlow===GOV_DIRECT?{signatureFlow:GOV_DIRECT}:{})});
   const batch={...sealed,pdfRendererVersion:CONSOLIDATED_RENDERER_VERSION,createdAt:Date.now(),createdBy:identity.uid,synthetic:false,fileRefs:p.fileRefs,memberStates:{},commissionId:p.commissionId,supersedes:p.supersedes,preparationRequestHash:p.requestHash};
   checkFirestoreSize(batch);
   if(p.termCounterPath)tx.put(p.termCounterPath,{...p.counterData,currentNumber:p.termCounter});
   for(const assigned of p.assignedTerms){const live=byPath.get(assigned.path) as Stored|undefined;requireFiscal(live,409,'NF alterada.');tx.put(assigned.path,{...live.data,termoNumero:assigned.termoNumero,termoEmissaoDate:assigned.termoEmissaoDate});}
   for(const lock of p.locks)tx.put(lock,{batchId:id,version:p.version});
   if(p.previousPath&&previous)tx.put(p.previousPath,{...previous.data,supersededBy:id,supersededAt:Date.now()});
   tx.put(batchPath,batch);tx.delete(path);
   requireFiscal(Buffer.byteLength(JSON.stringify(tx.writes))<10*1024*1024,422,'Solicitação excede a capacidade em bytes da transação Firestore.');
   return {id,state:'complete',processed:records.length,total:records.length};
 },{retryContention:true});
}
// A remessa can issue all requested invitations atomically. No plaintext
// invitation token is stored, and no existing signature or revocation is reset.
export async function issueInvite(req:Request,body:Data){
  const {db}=await admin(req),batchPath=lookup(db,'receiptPilotBatches',body.batchId);
  const bulk=body.action==='invite-all',policy=readPilotPolicy();
  const entries:Data[]=bulk?body.members:[{memberId:body.memberId,email:body.email}];
  requireFiscal(Array.isArray(entries)&&entries.length>0&&entries.length<=100,422,'Selecione os membros da remessa.');
  const expiresAt=Date.now()+7*86400000;
  const invites=entries.map((entry:Data)=>{
    requireFiscal(safeId(entry?.memberId),422,'Membro inválido.');
    const email=text(entry.email).toLowerCase(),{token,tokenHash}=createInvitationSecret();
    return {memberId:entry.memberId,email,token,tokenHash,path:db.path('receiptPilotInvitations',tokenHash)};
  });
  requireFiscal(new Set(invites.map(i=>i.memberId)).size===invites.length,422,'Membro repetido.');
  await db.transaction(async tx=>{
    const [batch,...existing]=await tx.getMany([batchPath,...invites.map(i=>i.path)]);
    const b=verifyBatch(batch?.data);
    requireFiscal(!directGov(b)&&!b.supersededBy&&existing.every(d=>!d)&&allowPilotBatch(b.synthetic,policy),409,'Remessa indisponível.');
    requireFiscal(await designationCurrent(db,b,tx),409,changedDesignation);
    // All reads precede all writes. The first successful invitation and the
    // official dispatch (or synthetic overlay marker) commit atomically.
    const alreadyIssued=receiptLinksIssued(b),issuedAt=Date.now();
    const sendPaths=await receiptDispatchPaths(db,tx,b,alreadyIssued,issuedAt);
    const nextStates={...b.memberStates};
    for(const i of invites){
      const m=membersOf(b).find(m=>m.memberId===i.memberId),state=memberState(b,i.memberId),email=i.email;
      requireFiscal(m&&!state.time&&!state.revokedAt,409,'Membro indisponível.');
      requireFiscal(b.synthetic?testMemberEmailAllowed(b,m,email,policy):policy.designated&&m.email===email,403,'Convite fora da fase autorizada ou e-mail divergente.');
      tx.put(i.path,{tokenHash:i.tokenHash,expiresAt,batchId:b.manifest.batchId,version:b.manifest.version,manifestHash:b.manifestHash,memberId:m.memberId,email:i.email});
      nextStates[m.memberId]={...state,inviteHash:i.tokenHash,inviteEmail:i.email,inviteExpiresAt:expiresAt,revokedAt:null};
    }
    // Synthetic tests never write the fiscal records. Reissuing links does not
    // rewrite the original dispatch date or change a later OD/Tesouraria status.
    for(const [invoicePath,invoice] of sendPaths)tx.put(invoicePath,{...invoice,localizacaoAtual:'COMISSAO',comissaoDate:new Date(issuedAt).toISOString()});
    const nextBatch={...b,memberStates:nextStates,...(!alreadyIssued?{firstInvitedAt:issuedAt}:{})};
    checkFirestoreSize(nextBatch);tx.put(batchPath,nextBatch);
    requireFiscal(Buffer.byteLength(JSON.stringify(tx.writes))<10*1024*1024,422,'Solicitação excede capacidade da transação.');
  });
  const results=invites.map(i=>({memberId:i.memberId,email:i.email,url:'https://emprovex.com.br/assinar-recebimentos?ui=20261223v09#'+i.token,expiresAt}));
  return bulk?{links:results}:{url:results[0].url,expiresAt};
}
// The founder chose Google identity + explicit consent/drawing in homologation.
// Gov.br confirmation is a separate subsequent document. No device credential,
// biometric claim or WebAuthn verification is fabricated for this method.
export async function signGoogle(req:Request,body:Data){
 const s=await signer(req,body.token),{db,identity}=s;
 requireFiscal(body.declarationAccepted===true&&typeof body.manifestHash==='string',422,'Confirme a declaração e confira os documentos.');
 return db.transaction(async tx=>{
  const {b,inv}=await s.checked(tx);
  const policy=readPilotPolicy(),slot=membersOf(b).find(m=>m.memberId===identity.memberId);
  requireFiscal(b.synthetic===true?(!policy.designated&&testMemberEmailAllowed(b,slot,identity.email,policy)):(policy.designated&&officialManifest(b)&&slot?.email===identity.email),403,'Conta Google não vinculada ao membro designado.');
  requireFiscal(body.manifestHash===b.manifestHash,409,'A remessa mudou. Reabra e confira os documentos.');
  const context={batchId:b.manifest.batchId,version:b.manifest.version,manifestHash:b.manifestHash};
  const member=membersOf(b).find(m=>m.memberId===identity.memberId);
  requireFiscal(member,403,'Membro indisponível.');
  const state=memberState(b,identity.memberId),sigPath=memberPath(db,b,identity.memberId);
  const declarationId=declarationKey({...context,memberId:identity.memberId});
  const keys=b.manifest.documents.map((d:Data)=>termSignatureKey({...context,memberId:identity.memberId,termId:d.termId}));
  const evidencePaths=keys.map((key:string)=>db.path('receiptPilotEvidence',key));
  let drawing,outcomes;
  try{drawing=normalizeDrawing(body.drawing);outcomes=normalizeDecisions(body.decisions,b.manifest);}
  catch(e){requireFiscal(false,422,e instanceof Error?e.message:'Desenho ou assinatura eletrônica inválidos.');}
  const [existing,...existingEvidence]=await tx.getMany([sigPath,...evidencePaths]);
  if(state.time){
   // The exact same authenticated request after an uncertain network response is idempotent.
   requireFiscal(existing&&state.signatureHash===hash(canonicalJson(existing.data))&&existing.data.uid===identity.uid&&existing.data.email===identity.email&&existing.data.manifestHash===b.manifestHash,409,'Registro de assinatura divergente.');
   requireFiscal(existing.data.method==='google-declaration'&&existing.data.drawingHash===drawing.drawingHash&&existing.data.decisionsHash===outcomes.decisionsHash,409,'Este membro já assinou. Consulte o registro existente.');
   requireFiscal(existingEvidence.every((r,i)=>r?.data.key===keys[i]&&r?.data.signatureHash===state.signatureHash),409,'Evidências de assinatura divergentes.');
   return {kind:'signed',time:state.time,alreadyRegistered:true};
  }
  requireFiscal(!existing&&existingEvidence.every(r=>!r),409,'Assinatura duplicada.');
  const time=Date.now(),declarationHash=hash(b.manifest.declaration);
  const signature={time,uid:identity.uid,email:identity.email,name:member.name,role:member.role,memberId:identity.memberId,
   drawingJson:canonicalJson(drawing.strokes),drawingHash:drawing.drawingHash,decisions:outcomes.decisions,keys,manifestHash:b.manifestHash,declarationId,
   declarationHash,decisionsHash:outcomes.decisionsHash,method:'google-declaration',googleVerified:true,googleAuthTime:identity.authTime,userVerified:false};
  checkFirestoreSize(signature);
  const signatureHash=hash(canonicalJson(signature));
  for(let i=0;i<keys.length;i++){
   const d=b.manifest.documents[i];
   tx.put(evidencePaths[i],{key:keys[i],batchId:context.batchId,version:context.version,termId:d.termId,invoiceId:d.invoiceId,uid:identity.uid,memberId:identity.memberId,email:identity.email,
    name:member.name,role:member.role,declarationId,time,manifestHash:b.manifestHash,originalPdfHash:d.originalPdfHash,termPdfHash:d.termPdfHash,declarationHash,
    drawingHash:drawing.drawingHash,decisionsHash:outcomes.decisionsHash,outcome:outcomes.decisions[i],signatureHash,method:'google-declaration',googleVerified:true,userVerified:false});
  }
  tx.put(sigPath,signature);
  tx.put(s.invPath,{...inv,uid:identity.uid});
  tx.put(s.batchPath,{...b,memberStates:{...b.memberStates,[identity.memberId]:{...state,uid:identity.uid,time,signatureHash,receiptStatus:receiptMailConfigured(b)?'pending':'unavailable',govStatus:'pending',declarationId}}});
  requireFiscal(Buffer.byteLength(JSON.stringify(tx.writes))<10*1024*1024,422,'Solicitação excede a capacidade em bytes da transação Firestore.');
  return {kind:'signed',time};
 },{retryContention:true});
}
// One immutable declaration per member, independent of other members' completion.
async function accessBatch(req:Request,body:Data){
 if(body.token){const s=await signer(req,body.token);return {db:s.db,b:s.batch,path:s.batchPath,memberId:s.identity.memberId,actor:s.identity,checked:s.checked};}
 const {db,identity}=await admin(req),path=lookup(db,'receiptPilotBatches',body.batchId);
 return {db,b:verifyBatch((await db.get(path))?.data),path,memberId:typeof body.memberId==='string'?body.memberId:undefined,actor:identity,checked:undefined};
}
async function loadSignature(db:FiscalFirestore,b:Data,id:string){
 const sig=(await db.get(memberPath(db,b,id)))?.data;
 requireFiscal(sig&&memberState(b,id).signatureHash===hash(canonicalJson(sig))&&sig.manifestHash===b.manifestHash,409,'Registro de assinatura indisponível ou divergente.');
 return sig;
}
// Never persist PDF bytes on Firestore. The single, local generation consumes
// the sealed manifest and one signature; Drive preserves the exact issued copy.
// Timing telemetry contains no document, user, token or workspace identifiers.
type DeclarationPreparation={record:Data;generatedBytes?:Uint8Array;drive?:Awaited<ReturnType<typeof receiptDrive>>};
function assertDeclarationBinding(d:Data,b:Data,memberId:string){
 requireFiscal(d.batchId===b.manifest.batchId&&d.version===b.manifest.version&&d.memberId===memberId&&d.id===declarationKey({batchId:b.manifest.batchId,version:b.manifest.version,memberId})&&d.manifestHash===b.manifestHash&&(d.signatureHash??null)===(memberState(b,memberId).signatureHash??null),409,'Declaração divergente.');
}
async function makeDeclaration(db:FiscalFirestore,b:Data,path:string,memberId:string,checked?:(tx:FiscalTransaction)=>Promise<unknown>,knownMissing=false):Promise<DeclarationPreparation>{
 const start=performance.now();let phase='lookup',renderMs=0,driveMs=0,commitMs=0;
 try{
  const member=membersOf(b).find(m=>m.memberId===memberId);requireFiscal(member&&!memberState(b,memberId).revokedAt&&!b.supersededBy,409,'Membro ou versão indisponível.');
  const dp=declarationPath(db,b,memberId);
  const existing=knownMissing?null:await db.get(dp);
  if(existing){assertDeclarationBinding(existing.data,b,memberId);return {record:existing.data};}
  const sig=await loadSignature(db,b,memberId),id=sig.declarationId;
  requireFiscal(id===declarationKey({batchId:b.manifest.batchId,version:b.manifest.version,memberId}),409,'Identificação da declaração divergente.');
  const renderAt=performance.now();phase='render';
  const rows=b.manifest.documents.map((d:Data,i:number)=>({termId:d.termId,nf:d.snapshot.nf,ne:d.snapshot.ne,supplier:d.snapshot.supplier,termHash:d.termPdfHash,key:sig.keys[i],outcome:sig.decisions[i]}));
  const generatedBytes=generateDeclaration({batchId:b.manifest.batchId,version:b.manifest.version,id,member:member as any,time:sig.time,manifestHash:b.manifestHash,official:officialManifest(b),rows});
  renderMs=performance.now()-renderAt;
  const driveAt=performance.now();phase='drive';
  const drive=await receiptDrive(),file=await drive.write(hash(id+':issued'),generatedBytes);
  driveMs=performance.now()-driveAt;
  const value={id,batchId:b.manifest.batchId,version:b.manifest.version,memberId,uid:sig.uid,email:sig.email,memberName:member.name,legalName:member.legalName||member.name,manifestHash:b.manifestHash,signatureHash:memberState(b,memberId).signatureHash,file,keys:sig.keys,issuedAt:Date.now(),status:'pending'};
  const commitAt=performance.now();phase='commit';
  const record=await db.transaction(async tx=>{
   const [current,prior]=await tx.getMany([path,dp]);const latest=verifyBatch(current?.data);
   if(checked)await checked(tx);
   requireFiscal(!latest.supersededBy&&!memberState(latest,memberId).revokedAt&&memberState(latest,memberId).signatureHash===value.signatureHash,409,'Registro alterado.');
   if(prior){assertDeclarationBinding(prior.data,latest,memberId);return prior.data;}
   tx.put(dp,value);tx.put(path,{...latest,memberStates:{...latest.memberStates,[memberId]:{...memberState(latest,memberId),govStatus:'pending',declarationReady:true}}});return value;
  },{retryContention:true});
  commitMs=performance.now()-commitAt;
  // Return only the exact bytes whose SHA, size and immutable reference were
  // verified by Drive.write and committed. A concurrent winning record with a
  // different reference is read instead, never replaced.
  return {record,drive,...(canonicalJson(record.file)===canonicalJson(file)&&file.sha256===pdfHash(generatedBytes)?{generatedBytes}:{})};
 }finally{
  console.info(JSON.stringify({event:'receipt-declaration-performance',phase,renderMs:Math.round(renderMs),driveMs:Math.round(driveMs),commitMs:Math.round(commitMs),totalMs:Math.round(performance.now()-start)}));
 }
}
// Direct flow: issue a truthful declaration before any signature, then record
// evidence atomically ONLY after the signed PDF has passed the pinned Gov.br
// chain, identity and content checks. The operator never impersonates a signer.
async function directDeclarations(req:Request,body:Data){
 const {db,identity}=await admin(req),path=lookup(db,'receiptPilotBatches',body.batchId);
 const b=verifyBatch((await db.get(path))?.data),memberId=body.memberId;
 requireFiscal(directGov(b)&&officialManifest(b)&&readPilotPolicy().designated&&!b.supersededBy&&safeId(memberId),409,'Remessa direta indisponível.');
 const member=membersOf(b).find(m=>m.memberId===memberId),state=memberState(b,memberId);
 requireFiscal(member&&!state.revokedAt&&await designationCurrent(db,b),409,'Designação alterada ou membro indisponível.');
 const dp=declarationPath(db,b,memberId),record=await db.get(dp);
 const id=declarationKey({batchId:b.manifest.batchId,version:b.manifest.version,memberId});
 const context={batchId:b.manifest.batchId,version:b.manifest.version,memberId};
 const keys=b.manifest.documents.map((d:Data)=>termSignatureKey({...context,termId:d.termId}));
 const decisions=b.manifest.documents.map((d:Data)=>({termId:d.termId,result:'confirmed',note:''}));
 if(body.action==='direct-declaration-download'){
   requireFiscal(!state.time||!!record,409,'Assinatura já registrada.');
   if(record){assertDeclarationBinding(record.data,b,memberId);return pdfResponse(await (await receiptDrive()).read(record.data.file),'Declaracao_'+id+'.pdf');}
   const rows=b.manifest.documents.map((d:Data,i:number)=>({termId:d.termId,nf:d.snapshot.nf,ne:d.snapshot.ne,supplier:d.snapshot.supplier,termHash:d.termPdfHash,key:keys[i],outcome:decisions[i],items:d.snapshot.items,total:d.snapshot.total,bi:d.snapshot.bi}));
   const bytes=generateDeclaration({...context,id,member:member as any,time:b.createdAt,manifestHash:b.manifestHash,official:true,direct:true,rows});
   const drive=await receiptDrive(),file=await drive.write(hash(id+':issued'),bytes);
   const value={...context,id,memberName:member.name,legalName:member.legalName,manifestHash:b.manifestHash,signatureHash:null,file,keys,issuedAt:Date.now(),status:'pending',method:GOV_DIRECT};
   const saved=await db.transaction(async tx=>{
     const [live,prior]=await tx.getMany([path,dp]),latest=verifyBatch(live?.data);
     requireFiscal(directGov(latest)&&!latest.supersededBy&&latest.manifestHash===b.manifestHash&&!memberState(latest,memberId).time&&!memberState(latest,memberId).revokedAt&&await designationCurrent(db,latest,tx),409,'Remessa ou designação alterada.');
     if(prior){assertDeclarationBinding(prior.data,latest,memberId);return prior.data;}
     const issuedAt=Date.now(),sendPaths=await receiptDispatchPaths(db,tx,latest,receiptDispatched(latest),issuedAt);
     for(const [invoicePath,invoice] of sendPaths)tx.put(invoicePath,{...invoice,localizacaoAtual:'COMISSAO',comissaoDate:new Date(issuedAt).toISOString()});
     tx.put(dp,value);tx.put(path,{...latest,directDispatchedAt:latest.directDispatchedAt||issuedAt,memberStates:{...latest.memberStates,[memberId]:{...memberState(latest,memberId),declarationReady:true,govStatus:'pending'}}});
     return value;
   },{retryContention:true});
   return pdfResponse(saved.file.sha256===file.sha256?bytes:await drive.read(saved.file),'Declaracao_'+id+'.pdf');
 }
 requireFiscal(body.action==='direct-declaration-upload'&&record,409,'Gere a declaração individual primeiro.');
 const d=record.data;assertDeclarationBinding(d,b,memberId);
 if(d.method===GOV_DIRECT&&d.status==='archived'&&state.signatureHash&&typeof body.base64==='string'&&pdfHash(Buffer.from(body.base64,'base64'))===d.archive?.sha256)return {status:'archived',alreadyRegistered:true};
 requireFiscal(d.method===GOV_DIRECT&&d.status==='pending'&&!d.archive&&!state.time,409,'Declaração já devolvida ou indisponível.');
 requireFiscal(typeof body.base64==='string'&&/^[A-Za-z0-9+/]+={0,2}$/.test(body.base64),422,'Arquivo inválido.');
 const signed=Buffer.from(body.base64,'base64');
 requireFiscal(signed.length<=20*1024*1024&&signed.subarray(0,5).toString()==='%PDF-',422,'Envie um PDF de até 20 MiB.');
 const drive=await receiptDrive(),original=await drive.read(d.file);
 let verification;try{verification=await verifyDirectGovArchive(original,signed);}catch(error){if(error instanceof FiscalError)throw error;throw new FiscalError(422,'Não foi possível conferir a assinatura Gov.br. Envie o PDF original assinado, sem imprimir ou converter.');}
 requireFiscal(verification.signatureCount===1&&verification.trustVerified&&matchesCertificateName(verification.signerNames[0],d.legalName),422,'Certificado Gov.br não corresponde ao membro designado.');
 requireFiscal(verification.signingTime>=b.createdAt-1000&&verification.signingTime<=Date.now()+300000,422,'Data da assinatura não corresponde à remessa.');
 const archive=await drive.write(hash(id+':returned'),signed),time=verification.signingTime;
 const signature={...context,time,name:member.name,role:member.role,declarationId:id,keys,decisions,manifestHash:b.manifestHash,
   declarationHash:d.file.sha256,drawingHash:hash(''),drawingJson:'[]',decisionsHash:hash(canonicalJson(decisions)),method:GOV_DIRECT,googleVerified:false,userVerified:false,archiveHash:archive.sha256,registeredBy:identity.uid};
 const signatureHash=hash(canonicalJson(signature)),sp=memberPath(db,b,memberId),evidencePaths=keys.map((key:string)=>db.path('receiptPilotEvidence',key));
 await db.transaction(async tx=>{
   const [live,prior,existing,...evidence]=await tx.getMany([path,dp,sp,...evidencePaths]),latest=verifyBatch(live?.data);
   requireFiscal(directGov(latest)&&latest.manifestHash===b.manifestHash&&!latest.supersededBy&&!memberState(latest,memberId).revokedAt&&await designationCurrent(db,latest,tx),409,'Remessa ou designação alterada.');
   requireFiscal(prior?.updateTime===record.updateTime&&!existing&&evidence.every(r=>!r)&&!memberState(latest,memberId).time,409,'Declaração já registrada ou alterada.');
   // A returned signature cannot attest to a changed fiscal snapshot.
   const docs:Data[]=latest.manifest.documents;
   const locks=await tx.getMany(docs.map(doc=>db.path('receiptPilotInvoiceLocks',hash(doc.invoiceId))));
   const ns=await tx.getMany(docs.map(doc=>lookup(db,'invoices',doc.invoiceId)));
   const nes=await tx.getMany(docs.map(doc=>lookup(db,'empenhos',doc.snapshot.ne)));
   requireFiscal(locks.every(l=>l?.data.batchId===latest.manifest.batchId&&l?.data.version===latest.manifest.version)&&docs.every((doc,i)=>ns[i]&&nes[i]&&receiptSourceFingerprint(ns[i]!.data as Invoice,nes[i]!.data)===doc.snapshot.sourceFingerprint),409,'Documentos alterados. Prepare nova versão.');
   checkFirestoreSize(signature);
   for(let i=0;i<keys.length;i++){const doc=docs[i];tx.put(evidencePaths[i],{...context,termId:doc.termId,invoiceId:doc.invoiceId,key:keys[i],name:member.name,role:member.role,declarationId:id,time,manifestHash:b.manifestHash,originalPdfHash:doc.originalPdfHash,termPdfHash:doc.termPdfHash,declarationHash:signature.declarationHash,drawingHash:signature.drawingHash,decisionsHash:signature.decisionsHash,outcome:decisions[i],signatureHash,method:GOV_DIRECT,googleVerified:false,userVerified:false});}
   tx.put(sp,signature);
   tx.put(dp,{...d,signatureHash,archive,verification,uploadedAt:Date.now(),uploadedBy:identity.uid,uploadOrigin:'operator',status:'archived',validationMethod:'gov-direct-chain-integrity'});
   tx.put(path,{...latest,memberStates:{...latest.memberStates,[memberId]:{...memberState(latest,memberId),time,signatureHash,govStatus:'archived',archiveHash:archive.sha256,declarationId:id,receiptStatus:'unavailable'}}});
   requireFiscal(Buffer.byteLength(JSON.stringify(tx.writes))<10*1024*1024,422,'Solicitação excede capacidade da transação.');
 },{retryContention:true});
 return {status:'archived'};
}
async function declarations(req:Request,body:Data){
 const {db,b,path,memberId,actor,checked}=await accessBatch(req,body);
 requireFiscal(memberId&&membersOf(b).some(m=>m.memberId===memberId),404,'Membro indisponível.');
 const dp=declarationPath(db,b,memberId);
 requireFiscal(!directGov(b)||(!body.token&&['declaration-download','declaration-sped'].includes(body.action)&&body.prepare!==true),403,'Use o fluxo direto da declaração Gov.br.');
 if(body.action==='declaration-generate'){await makeDeclaration(db,b,path,memberId,checked);return {ready:true};}
 const record=await db.get(dp);
 // One authenticated request prepares, persists and downloads the declaration.
 // Only unsigned, active declarations can be created on demand.
 if(body.action==='declaration-download'&&!body.archived&&!body.candidate&&!record&&body.prepare===true){
   const prepared=await makeDeclaration(db,b,path,memberId,checked,true);
   assertDeclarationBinding(prepared.record,b,memberId);
   if(prepared.generatedBytes)return pdfResponse(prepared.generatedBytes,'Declaracao_'+prepared.record.id+'.pdf');
   const winningBytes=await prepared.drive!.read(prepared.record.file);
   if(checked)await db.transaction(checked);
   return pdfResponse(winningBytes,'Declaracao_'+prepared.record.id+'.pdf');
 }
 requireFiscal(record,404,'Gere a declaração individual primeiro.');
 const d=record.data;
 assertDeclarationBinding(d,b,memberId);
 if(body.action==='declaration-download'){
   // The signed bytes are immutable and available to the member or founder.
   const ref=body.candidate===true&&!body.token?d.archive:body.archived===true?declarationArchived(d)&&d.archive:d.file;
   requireFiscal(ref,404,'Arquivo não disponível.');
   const fileBytes=await (await receiptDrive()).read(ref);
   if(checked)await db.transaction(checked);
   return pdfResponse(fileBytes,'Declaracao_'+d.id+(body.archived||body.candidate?'_assinada':'')+'.pdf');
 }
 requireFiscal(!b.supersededBy&&!memberState(b,memberId).revokedAt,403,'Declaração ativa indisponível.');
 requireFiscal(!body.token||body.action==='declaration-upload',403,'Ação reservada ao operador.');
 const identity=actor;
 if(body.action==='declaration-sped'){
   const nup=text(body.nup,30),joinedAt=text(body.joinedAt,10);
   requireFiscal(!b.synthetic&&declarationArchived(d)&&!d.nup&&/^\d{5}\.\d{6}\/\d{4}-\d{2}$/.test(nup)&&/^\d{4}-\d{2}-\d{2}$/.test(joinedAt)&&!Number.isNaN(Date.parse(joinedAt)),422,'Referência ou declaração inválida.');
   await db.transaction(async tx=>{const [live,prior]=await tx.getMany([path,dp]);const latest=verifyBatch(live?.data);requireFiscal(prior?.updateTime===record.updateTime&&!latest.supersededBy&&!memberState(latest,memberId).revokedAt,409,'Declaração alterada.');tx.put(dp,{...d,nup,joinedAt,spedRecordedBy:identity.uid,spedRecordedAt:Date.now()});tx.put(path,{...latest,memberStates:{...latest.memberStates,[memberId]:{...memberState(latest,memberId),nup,joinedAt}}});});
   return {recorded:true};
 }
 if(body.action==='declaration-upload'){
   requireFiscal(d.status==='pending'&&!d.archive,409,'Declaração já devolvida.');
   requireFiscal(typeof body.base64==='string'&&/^[A-Za-z0-9+/]+={0,2}$/.test(body.base64),422,'Arquivo inválido.');
   const signed=Buffer.from(body.base64,'base64');
   requireFiscal(signed.length<=20*1024*1024&&signed.subarray(0,5).toString()==='%PDF-',422,'Envie um PDF de até 20 MiB.');
   const drive=await receiptDrive(),original=await drive.read(d.file);
   const verification=await verifyArchiveIntegrity(original,signed);
   requireFiscal(verification.signatureCount===1,422,'A declaração requer uma única assinatura Gov.br do membro.');
   requireFiscal(matchesCertificateName(verification.signerNames[0],d.legalName),422,'Nome do certificado não corresponde ao membro da declaração. Confira a identidade antes de reenviar.');
   const archive=await drive.write(hash(d.id+':returned'),signed);
   await db.transaction(async tx=>{
     if(checked)await checked(tx);
     const [live,prior]=await tx.getMany([path,dp]);const latest=verifyBatch(live?.data);
     requireFiscal(prior?.updateTime===record.updateTime&&!latest.supersededBy&&!memberState(latest,memberId).revokedAt&&memberState(latest,memberId).signatureHash===d.signatureHash,409,'Declaração alterada.');
     tx.put(dp,{...d,archive,verification,uploadedAt:Date.now(),uploadedBy:identity.uid,uploadOrigin:body.token?'member':'operator',status:'archived',validationMethod:'local-cryptographic-integrity'});
     tx.put(path,{...latest,memberStates:{...latest.memberStates,[memberId]:{...memberState(latest,memberId),govStatus:'archived',archiveHash:archive.sha256}}});
   });return {status:'archived'};
 }
 if(body.action==='declaration-reject'){
   const reason=text(body.reason,300);requireFiscal(['pending-review','archived'].includes(d.status)&&declarationArchived(d)&&!d.nup,409,'PDF não pode ser substituído.');
   await db.transaction(async tx=>{const [live,prior]=await tx.getMany([path,dp]);const latest=verifyBatch(live?.data);
     requireFiscal(prior?.updateTime===record.updateTime&&!latest.supersededBy&&!memberState(latest,memberId).revokedAt,409,'Declaração alterada.');
     const {archive,verification,uploadedAt,uploadedBy,uploadOrigin,validationMethod,...rest}=d;
     tx.put(dp,{...rest,status:'pending',rejectedArchives:[...(d.rejectedArchives||[]),{archive,verification,uploadedAt,uploadedBy:uploadedBy||null,uploadOrigin:uploadOrigin||null,validationMethod:validationMethod||null,reason,rejectedAt:Date.now(),rejectedBy:identity.uid}]});
     tx.put(path,{...latest,memberStates:{...latest.memberStates,[memberId]:{...memberState(latest,memberId),govStatus:'pending',archiveHash:null}}});
   });return {status:'pending'};
 }
 requireFiscal(body.action==='declaration-validate'&&d.status==='pending-review'&&d.archive&&d.verification?.cryptographicIntegrity===true,409,'PDF ainda não conferido.');
 // No Gov.br API or fabricated trust result: require independent ITI validation of the
 // exact returned bytes, identity, coverage and absence of content changes.
 requireFiscal(body.independentValidation===true&&body.archiveHash===d.archive.sha256,422,'Confirme a conferência ITI do arquivo exato e a identidade do membro.');
 await db.transaction(async tx=>{
   const [live,prior]=await tx.getMany([path,dp]);const latest=verifyBatch(live?.data);
   requireFiscal(prior?.updateTime===record.updateTime&&!latest.supersededBy&&!memberState(latest,memberId).revokedAt,409,'Declaração alterada.');
   tx.put(dp,{...d,status:'validated',validatedAt:Date.now(),validatedBy:identity.uid,validationMethod:'founder-independent-ITI-review'});
   tx.put(path,{...latest,memberStates:{...latest.memberStates,[memberId]:{...memberState(latest,memberId),govStatus:'validated'}}});
 });return {status:'validated'};
}
// Recoverable, one consolidated document per operation; a large lot never triggers
// one massive file transaction. All member slots are rendered against the same snapshot.
async function finalizePdfs(req:Request,body:Data){
 const {db,b,path,checked}=await accessBatch(req,body);
 requireFiscal(!b.supersededBy&&membersOf(b).some(m=>memberState(b,m.memberId).time),409,'Remessa encerrada ou nenhuma assinatura registrada.');
 const revision=signatureSet(b);
 const target=b.manifest.documents.find((d:Data)=>(!body.termId||d.termId===body.termId)&&b.fileRefs[d.termId]?.revision!==revision);
 if(!target)return {ready:true};
 const drive=await receiptDrive(),refs=b.fileRefs[target.termId];
 requireFiscal(refs.term.sha256===target.termPdfHash,409,'Termo base divergente.');
 const evidence:Record<string,TermEvidence>={};
 const signedMembers=membersOf(b).filter(m=>memberState(b,m.memberId).time),i=b.manifest.documents.findIndex((d:Data)=>d.termId===target.termId);
 const signatures=await Promise.all(signedMembers.map(member=>loadSignature(db,b,member.memberId)));
 signedMembers.forEach((member,j)=>{const s=signatures[j];
   evidence[member.memberId]={name:s.name,role:s.role,time:s.time,key:s.keys[i],strokes:JSON.parse(s.drawingJson),outcome:s.decisions[i],manifestHash:b.manifestHash,drawingHash:s.drawingHash,method:s.method,revoked:!!memberState(b,member.memberId).revokedAt};
 });
 const bytes=await consolidateTerm(await drive.read(refs.term),{batchId:b.manifest.batchId,version:b.manifest.version,termId:target.termId,termHash:target.termPdfHash,vistoResponsavel:target.snapshot.vistoResponsavel,official:officialManifest(b),termBasePages:target.snapshot.termPageCount,officialComplete:membersOf(b).every(m=>['archived','pending-review','validated'].includes(memberState(b,m.memberId).govStatus)&&!memberState(b,m.memberId).revokedAt)},membersOf(b) as any,evidence);
 const file=await drive.write(hash(b.manifest.batchId+':'+target.termId+':'+revision),bytes),rp=db.path('receiptPilotPdfRevisions',hash(b.manifest.batchId+':'+target.termId+':'+revision));
 return db.transaction(async tx=>{
   const [current,prior]=await tx.getMany([path,rp]),latest=verifyBatch(current?.data);
   if(checked)await checked(tx);
   requireFiscal(!latest.supersededBy&&signatureSet(latest)===revision,409,'Remessa encerrada ou nova assinatura recebida; atualize as vias.');
   if(latest.fileRefs[target.termId].revision===revision)return {ready:completePdfs(latest)};
   requireFiscal(!prior,409,'Revisão divergente.');
   tx.put(rp,{batchId:b.manifest.batchId,version:b.manifest.version,termId:target.termId,revision,file,previous:latest.fileRefs[target.termId].current,createdAt:Date.now()});
   const next={...latest,...(latest.synthetic===true?{pdfRendererVersion:CONSOLIDATED_RENDERER_VERSION}:{}),fileRefs:{...latest.fileRefs,[target.termId]:{...latest.fileRefs[target.termId],current:file,revision}}};
   checkFirestoreSize(next);tx.put(path,next);
   return {ready:completePdfs(next),termId:target.termId};
 },{retryContention:true});
}
async function sendReceipt(req:Request,body:Data){
 const s=await signer(req,body.token),b=s.batch,id=s.identity.memberId,sig=await loadSignature(s.db,b,id);
 // The email is a receipt of the already committed signature, not of derivative PDF availability.
 requireFiscal(receiptMailConfigured(b),503,'Comprovante disponível no sistema; envio pelo e-mail institucional não configurado.');
 const lines=[b.synthetic?'HOMOLOGAÇÃO — SEM EFEITO OFICIAL':'COMPROVANTE DE ASSINATURA ELETRÔNICA','Remessa: '+b.manifest.batchId,'Versão: '+b.manifest.version,'Data/hora Brasília: '+new Date(sig.time).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}),...(b.manifest.realInvoiceTest?[b.manifest.documents.length+' documentos de teste — consulte a remessa no link autenticado.']:b.manifest.documents.map((d:Data,i:number)=>'NF '+d.snapshot.nf+' | NE '+d.snapshot.ne+' | '+sig.decisions[i].result+' | '+sig.keys[i]))];
 // Gmail adapter's message ceiling is not a batch limit: exceptionally large
 // manifests are downloadable in the declaration, with a summary in email.
 const all=lines.join('\n'),message=all.length<=20000?all:lines.slice(0,4).join('\n')+'\n'+b.manifest.documents.length+' NFs; consulte a declaração individual para a relação completa.';
 const from=receiptGmailFrom({synthetic:b.synthetic===true,policy:readPilotPolicy(),configured:process.env.EMPROVEX_ADMIN_DIGEST_GMAIL_FROM,institutional:HGESM_SECTOR_EMAIL});
 await s.db.transaction(async tx=>{const {b:current}=await s.checked(tx),state=memberState(current,id);requireFiscal(state.receiptStatus==='pending',409,'Envio já solicitado.');tx.put(s.batchPath,{...current,memberStates:{...current.memberStates,[id]:{...state,receiptStatus:'sending'}}});});
 try{
   const messageId=await sendAdminDigestViaGmail({from,to:s.identity.email,subject:b.synthetic?'EMPROVEX — comprovante de homologação':'EMPROVEX — comprovante de assinatura eletrônica',text:message});
   await s.db.transaction(async tx=>{const {b:current}=await s.checked(tx);const state=memberState(current,id);requireFiscal(state.receiptStatus==='sending',409,'Estado alterado.');tx.put(s.batchPath,{...current,memberStates:{...current.memberStates,[id]:{...state,receiptStatus:'sent',messageId}}});});return {sent:true};
 }catch{
   await s.db.transaction(async tx=>{const {b:current}=await s.checked(tx),state=memberState(current,id);if(state.receiptStatus==='sending')tx.put(s.batchPath,{...current,memberStates:{...current.memberStates,[id]:{...state,receiptStatus:'review'}}});}).catch(()=>undefined);throw new Error('Envio não confirmado.');
 }
}
function pdfResponse(bytes:Uint8Array,filename:string){return new Response(new Uint8Array(bytes),{headers:{'Content-Type':'application/pdf','Content-Disposition':'inline; filename="'+filename+'"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});}
async function getPdf(req:Request,body:Data,attempt=0):Promise<Response>{
 const {db,b,checked}=await accessBatch(req,body),doc=b.manifest.documents.find((d:Data)=>d.termId===body.termId);
 requireFiscal(doc&&b.supersededBy!=='remessa-cancelada-sem-envio',404,'Termo indisponível.');
 const files=b.fileRefs[doc.termId],kind=body.kind;
 requireFiscal(kind==='original'||kind==='term'||kind==='signed',422,'PDF inválido.');
 const ref:DriveRef=kind==='original'?files.original:files.current;
 requireFiscal(files.term.sha256===doc.termPdfHash&&files.original.sha256===doc.originalPdfHash,409,'Referência divergente.');
 if((kind==='signed'||kind==='term'&&officialManifest(b))&&files.revision!==signatureSet(b)){
   requireFiscal(attempt===0&&!b.supersededBy,409,'Via atual pendente de geração. Atualize e tente novamente.');
   // Only this requested term needs rendering, not every other NF in the remessa.
   await finalizePdfs(req,{...body,termId:doc.termId});
   return getPdf(req,body,attempt+1);
 }
 const fileBytes=await (await receiptDrive()).read(ref);
 if(checked)await db.transaction(checked);
 return pdfResponse(fileBytes,kind==='original'?'original.pdf':'consolidado.pdf');
}
async function verifyEvidence(req:Request,body:Data){
 requireFiscal(typeof body.code==='string'&&/^[a-f0-9]{64}$/.test(body.code),404,'Código indisponível.');
 const publicOnly=body.action==='verify-public'||body.action==='verify-public-declaration';
 let db:FiscalFirestore,authorizedFounder=false,google:any;
 if(publicOnly){db=await FiscalFirestore.open(scope(process.env.PRISMA_FUNDADOR_UID!));await activeScope(db);}
 else {try{({db}=await admin(req));authorizedFounder=true;}
 catch{google=await verifyReceiptPilotGoogleIdentity(req);db=await FiscalFirestore.open(scope(google.uid));await activeScope(db);}}
 const record=await db.get(db.path('receiptPilotEvidence',body.code)),e=record?.data;
 requireFiscal(e&&e.key===body.code,404,'Registro indisponível.');
 const b=verifyBatch((await db.get(lookup(db,'receiptPilotBatches',e.batchId)))?.data),state=memberState(b,e.memberId);
 requireFiscal(publicOnly||authorizedFounder||(!state.revokedAt&&e.uid===google.uid&&e.email===google.email),404,'Registro indisponível.');
 requireFiscal(e.version===b.manifest.version&&e.manifestHash===b.manifestHash&&e.key===termSignatureKey({batchId:e.batchId,version:e.version,memberId:e.memberId,termId:e.termId})&&e.declarationId===declarationKey({batchId:e.batchId,version:e.version,memberId:e.memberId}),409,'Registro divergente.');
 const term=b.manifest.documents.find((d:Data)=>d.termId===e.termId);requireFiscal(term?.termPdfHash===e.termPdfHash&&term.originalPdfHash===e.originalPdfHash,409,'Termo divergente.');
 const sig=await loadSignature(db,b,e.memberId),d=(await db.get(declarationPath(db,b,e.memberId)))?.data;
 const termIndex=b.manifest.documents.findIndex((doc:Data)=>doc.termId===e.termId);
 requireFiscal(e.signatureHash===state.signatureHash&&sig.keys[termIndex]===e.key&&canonicalJson(sig.decisions[termIndex])===canonicalJson(e.outcome)&&sig.name===e.name&&sig.role===e.role&&sig.time===e.time&&sig.method===e.method&&sig.declarationHash===e.declarationHash&&sig.drawingHash===e.drawingHash&&sig.decisionsHash===e.decisionsHash&&(!d||d.id===e.declarationId&&d.keys.includes(e.key)&&d.signatureHash===state.signatureHash),409,'Vínculo da declaração divergente.');
 if(directGov(b))requireFiscal(e.method===GOV_DIRECT&&d?.verification?.trustVerified===true&&d?.validationMethod==='gov-direct-chain-integrity',409,'Declaração direta sem cadeia de confiança confirmada.');
 if(declarationArchived(d))requireFiscal(d?.archive?.sha256===state.archiveHash,409,'Declaração arquivada divergente.');
 if(body.action==='verify-public')return publicVerificationRecord(e,b,state,d);
 if(body.action==='verify-public-declaration'){
   const ref=publicDeclarationRef(e,b,state,d);
   requireFiscal(ref,404,'Declaração assinada indisponível, pendente ou revogada.');
   const bytes=await (await receiptDrive()).read(ref);
   // A withdrawal, replacement or revocation during Drive delivery must not disclose the old PDF.
   const [latestRecord,latestDeclaration]=await Promise.all([db.get(lookup(db,'receiptPilotBatches',e.batchId)),db.get(declarationPath(db,b,e.memberId))]);
   const latest=verifyBatch(latestRecord?.data),current=publicDeclarationRef(e,latest,memberState(latest,e.memberId),latestDeclaration?.data);
   requireFiscal(current&&canonicalJson(current)===canonicalJson(ref),404,'Declaração assinada indisponível, pendente ou revogada.');
   return pdfResponse(bytes,'Declaracao_Gov_br_assinada.pdf');
 }
 const archived=declarationArchived(d)&&!state.revokedAt;
 if(body.action==='verify-declaration'){
   requireFiscal(archived&&d?.archive,404,'Declaração pendente ou revogada.');
   return pdfResponse(await (await receiptDrive()).read(d.archive),'Declaracao_'+d.id+'_assinada.pdf');
 }
 return {...publicVerificationRecord(e,b,state,d),batchId:e.batchId,termId:e.termId,manifestHash:e.manifestHash,declarationId:e.declarationId};
}
async function revokeMember(req:Request,body:Data){
 const {db,b,path,memberId}=await accessBatch(req,body);
 requireFiscal(!body.token&&memberId&&membersOf(b).some(m=>m.memberId===memberId),403,'Membro indisponível.');
 const reason=text(body.reason,300);
 await db.transaction(async tx=>{const [live]=await tx.getMany([path]),latest=verifyBatch(live?.data),state=memberState(latest,memberId);requireFiscal(!state.revokedAt,409,'Acesso já revogado.');tx.put(path,{...latest,memberStates:{...latest.memberStates,[memberId]:{...state,revokedAt:Date.now(),revocationReason:reason}}});});
 return {revoked:true};
}
async function reports(req:Request,body:Data){
 const {db}=await admin(req);
 if(body.action==='report-list')return db.transaction(async tx=>(await tx.list('receiptPilotReports')).filter(r=>!readPilotPolicy().designated||r.data.official===true).map(r=>({id:r.data.id,period:r.data.period,createdAt:r.data.createdAt,sha256:r.data.file.sha256})));
 if(body.action==='report-download'){
   const r=await db.get(lookup(db,'receiptPilotReports',body.reportId));requireFiscal(r,404,'Relatório indisponível.');
   return pdfResponse(await (await receiptDrive()).read(r.data.file),'Relatorio_Gerencial_'+r.data.period.from+'_'+r.data.period.to+'.pdf');
 }
 const {from,to,kind}=body.period||{};
 requireFiscal(typeof from==='string'&&typeof to==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(from)&&/^\d{4}-\d{2}-\d{2}$/.test(to)&&['weekly','fortnightly','monthly'].includes(kind),422,'Período inválido.');
 const start=Date.parse(from+'T00:00:00-03:00'),end=Date.parse(to+'T23:59:59-03:00');
 const maxDays=kind==='weekly'?7:kind==='fortnightly'?15:31;
 requireFiscal(Number.isFinite(start)&&Number.isFinite(end)&&end>=start&&end-start<maxDays*86400000,422,'Período inválido.');
 const batches=await db.transaction(tx=>tx.list('receiptPilotBatches')),rows:ReportRow[]=[];
 for(const entry of batches){
   const b=verifyBatch(entry.data);if(b.supersededBy||b.createdAt<start||b.createdAt>end||(readPilotPolicy().designated&&!officialManifest(b)))continue;
   const signatures=await Promise.all(membersOf(b).map(async m=>memberState(b,m.memberId).time?loadSignature(db,b,m.memberId):null));
   b.manifest.documents.forEach((d:Data,i:number)=>{
     const decisions=signatures.map(s=>s?.decisions[i]?.result||'pending');
     const result=decisions.includes('returned')?'returned':decisions.includes('reservation')?'reservation':decisions.includes('pending')?'pending':'confirmed';
     const note=membersOf(b).map((m,j)=>m.name+' — '+decisions[j]+' / Gov.br '+(memberState(b,m.memberId).govStatus==='validated'?'validada': ['archived','pending-review'].includes(memberState(b,m.memberId).govStatus)?'declaração recebida':'pendente')).join('\n');
     rows.push({batchId:b.manifest.batchId,version:b.manifest.version,termId:d.termId,snapshot:d.snapshot,outcome:{termId:d.termId,result,note}});
   });
 }
 requireFiscal(rows.length>0,422,'Nenhum termo no período.');
 const id=hash(canonicalJson({from,to,kind,rows,official:readPilotPolicy().designated})),path=db.path('receiptPilotReports',id);
 if(await db.get(path))return {id};
 const file=await (await receiptDrive()).write(hash(id+':report'),generateReport({from,to,kind},rows,id,readPilotPolicy().designated));
 await db.transaction(async tx=>{if(!(await tx.getMany([path]))[0])tx.put(path,{id,period:{from,to,kind},createdAt:Date.now(),file,official:readPilotPolicy().designated});});return {id};
}

async function designationEmails(req:Request,body:Data){
  const {db}=await admin(req);
  return designationStore(db,body);
}

async function cancelRealInvoiceTest(req:Request,body:Data){
 const {db,identity}=await admin(req),path=lookup(db,'receiptPilotBatches',body.batchId);
 return db.transaction(async tx=>{
   const [record]=await tx.getMany([path]),b=verifyBatch(record?.data);
   requireFiscal(b.synthetic===true&&b.manifest.realInvoiceTest===true&&!b.supersededBy,409,'Somente homologação ativa com NFs reais pode ser encerrada.');
   const locks=b.manifest.documents.map((d:Data)=>db.path('receiptPilotInvoiceLocks',hash(d.invoiceId)));
   const current=await tx.getMany(locks);
   requireFiscal(current.every(l=>l!==null&&l.data.batchId===b.manifest.batchId&&l.data.version===b.manifest.version),409,'Vínculo da remessa alterado.');
   const time=Date.now(),memberStates={...b.memberStates};
   for(const m of membersOf(b))memberStates[m.memberId]={...memberState(b,m.memberId),revokedAt:time,revocationReason:'Homologação encerrada pelo fundador'};
   for(const lock of locks)tx.delete(lock);
   tx.put(path,{...b,memberStates,cancelledAt:time,cancelledBy:identity.uid,supersededBy:'homologacao-encerrada'});
   return {cancelled:true};
 });
}
// Unlike homologation, a real remessa with any link or signature must never
// be reset. Cancellation is one transaction and does not touch fiscal locality,
 // invoice numbers, source documents or previous signature evidence.
async function cancelUnissuedReceipt(req:Request,body:Data){
 const {db,identity}=await admin(req),path=lookup(db,'receiptPilotBatches',body.batchId);
 return db.transaction(async tx=>{
   const [row]=await tx.getMany([path]),b=verifyBatch(row?.data);
   requireFiscal(!b.synthetic&&officialManifest(b),409,'Remessa institucional inválida.');
   if(b.supersededBy==='remessa-cancelada-sem-envio')return {cancelled:true,released:b.manifest.documents.length};
   requireFiscal(mayCancelUnissuedReceipt(b),409,'Somente remessas sem links emitidos e sem assinaturas podem ser canceladas.');
   const locks=b.manifest.documents.map((d:Data)=>db.path('receiptPilotInvoiceLocks',hash(d.invoiceId)));
   const current=await tx.getMany(locks);
   requireFiscal(current.every(l=>l&&l.data.batchId===b.manifest.batchId&&l.data.version===b.manifest.version),409,'Vínculo da remessa alterado.');
   for(const lock of locks)tx.delete(lock);
   tx.put(path,{...b,cancelledAt:Date.now(),cancelledBy:identity.uid,supersededBy:'remessa-cancelada-sem-envio'});
   return {cancelled:true,released:locks.length};
 },{retryContention:true});
}
// Explicit cleanup of at most two cancelled terms per request. Never delete
// source fiscal PDFs, signed archives, or PDFs still referenced by an active batch.
async function cleanupCancelledReceipt(req:Request,body:Data){
 const {db}=await admin(req),path=lookup(db,'receiptPilotBatches',body.batchId);
 const b=verifyBatch((await db.get(path))?.data);
 requireFiscal(!b.synthetic&&b.supersededBy==='remessa-cancelada-sem-envio'&&!receiptLinksIssued(b)&&!receiptDispatched(b),409,'Somente cópias de remessa cancelada sem envio podem ser limpas.');
 const done=new Set<string>(b.discardedReceiptTerms||[]);
 const target=b.manifest.documents.filter((d:Data)=>!done.has(d.termId)).slice(0,2);
 if(!target.length)return {done:done.size,total:b.manifest.documents.length};
 const drive=await receiptDrive();
 await Promise.all(target.map(async(d:Data)=>{
   const refs=b.fileRefs[d.termId];
   requireFiscal(refs?.original?.sha256===d.originalPdfHash&&refs?.term?.sha256===d.termPdfHash&&refs?.original?.key===hash(b.manifest.batchId+':'+d.termId+':original')&&refs?.term?.key===hash(b.manifest.batchId+':'+d.termId+':base')&&refs?.current?.key===hash(b.manifest.batchId+':'+d.termId+':'+refs.revision),409,'Cópias divergentes; limpeza interrompida.');
   await Promise.all([refs.original,refs.term,refs.current].map(ref=>drive.trash(ref)));
 }));
 return db.transaction(async tx=>{
   const [row]=await tx.getMany([path]),latest=verifyBatch(row?.data);
   requireFiscal(latest.supersededBy==='remessa-cancelada-sem-envio'&&!receiptLinksIssued(latest)&&!receiptDispatched(latest)&&latest.manifestHash===b.manifestHash,409,'Remessa alterada; limpeza interrompida.');
   const discardedReceiptTerms=[...new Set([...(latest.discardedReceiptTerms||[]),...target.map((d:Data)=>d.termId)])];
   tx.put(path,{...latest,discardedReceiptTerms});return {done:discardedReceiptTerms.length,total:latest.manifest.documents.length};
 },{retryContention:true});
}
// Explicit founder action; no delete of files, invoice records, or evidence.
async function discardFictionalTest(req:Request,body:Data){
 const {db,identity}=await admin(req),path=lookup(db,'receiptPilotBatches',body.batchId);
 return db.transaction(async tx=>{
   const [record]=await tx.getMany([path]),b=verifyBatch(record?.data);
   if(b.supersededBy===DISCARDED_FICTIONAL&&b.synthetic===true&&b.manifest.realInvoiceTest!==true)return {discarded:true};
   const next=discardFictionalRecord(b,identity.uid,Date.now());
   requireFiscal(next,409,'Somente testes inteiramente fictícios podem ser excluídos da lista.');
   const locks=await tx.getMany(b.manifest.documents.map((d:Data)=>db.path('receiptPilotInvoiceLocks',hash(d.invoiceId))));
   requireFiscal(locks.every(l=>!l),409,'Teste com reserva de NF não pode ser excluído.');
   tx.put(path,next);
   return {discarded:true};
 });
}
async function activeInvoiceReceipt(db:FiscalFirestore,id:unknown){
 requireFiscal(safeId(id),422,'NF inválida.');
 const lock=await db.get(db.path('receiptPilotInvoiceLocks',hash(id)));
 if(!lock)return null;
 const b=verifyBatch((await db.get(lookup(db,'receiptPilotBatches',lock.data.batchId)))?.data);
 requireFiscal(!b.supersededBy&&lock.data.version===b.manifest.version,409,'Vínculo da remessa divergente.');
 const term=b.manifest.documents.find((d:Data)=>d.invoiceId===id);
 requireFiscal(term&&(!b.synthetic||b.manifest.realInvoiceTest===true),409,'NF não vinculada à remessa.');
 return {b,term};
}
async function invoiceReceiptIndex(req:Request){
 const {db}=await admin(req);
 const batches=await db.transaction(tx=>tx.list('receiptPilotBatches'));
 const groups=await Promise.all(batches.map(async entry=>{
  const b=verifyBatch(entry.data);
  if(b.supersededBy||(b.synthetic&&(readPilotPolicy().designated||!b.manifest.realInvoiceTest)))return [];
  const states=membersOf(b).map(m=>memberState(b,m.memberId));
  const signatures=await Promise.all(membersOf(b).map((m,i)=>states[i].time&&!states[i].revokedAt?loadSignature(db,b,m.memberId):null));
  const revision=signatureSet(b);
  return b.manifest.documents.map((d:Data,i:number)=>({invoiceId:d.invoiceId,batchId:b.manifest.batchId,termId:d.termId,linksIssued:receiptDispatched(b),signatureFlow:directGov(b)?GOV_DIRECT:'google-link',...deriveInvoiceReceiptStatus(states,signatures.map(s=>s?.decisions[i]?.result||null),b.fileRefs[d.termId]?.revision===revision,b.synthetic===true)}));
 }));
 return groups.flat();
}
async function assertReceiptSourceCurrent(db:FiscalFirestore,id:string,term:Data){
 if(!term.snapshot.sourceFingerprint)return;
 const row=await db.get(db.path('invoices',id)),ne=await db.get(lookup(db,'empenhos',term.snapshot.ne));
 requireFiscal(row&&ne&&receiptSourceFingerprint(row.data,ne.data)===term.snapshot.sourceFingerprint,409,'A NF ou os documentos mudaram após o fechamento da remessa. Prepare uma nova versão da remessa antes de usar o consolidado.');
}
async function currentInvoicePdf(req:Request,body:Data){
 const {db}=await admin(req),id=body.invoiceId;
 for(let attempt=0;attempt<2;attempt++){
  const current=await activeInvoiceReceipt(db,id);
  requireFiscal(current,404,'Nenhuma remessa ativa para esta NF.');
  const {b,term}=current;
  requireFiscal(allowPilotBatch(b.synthetic,readPilotPolicy()),403,'Exportação indisponível para esta remessa.');
  // New remessas bind source fields. Old homologation snapshots remain historical test copies.
  await assertReceiptSourceCurrent(db,id,term);
  const revision=signatureSet(b);
  if(b.fileRefs[term.termId]?.revision!==revision){
   try{await finalizePdfs(req,{batchId:b.manifest.batchId,termId:term.termId});}
   catch(e){if(attempt===0)continue;throw e;}
  }
  const latest=await activeInvoiceReceipt(db,id);
  requireFiscal(latest&&latest.b.manifest.batchId===b.manifest.batchId&&latest.term.termId===term.termId,409,'Remessa alterada. Atualize a NF.');
  const currentRevision=signatureSet(latest.b),files=latest.b.fileRefs[term.termId];
  if(files?.revision!==currentRevision)continue;
  requireFiscal(files.term.sha256===term.termPdfHash&&files.original.sha256===term.originalPdfHash,409,'Referência divergente.');
  const bytes=await (await receiptDrive()).read(files.current);
  // Never return a previous signature set if a new signature or revocation was recorded during download.
  await assertReceiptSourceCurrent(db,id,term);
  const confirmed=await activeInvoiceReceipt(db,id);
  if(!confirmed||confirmed.b.manifest.batchId!==b.manifest.batchId||signatureSet(confirmed.b)!==currentRevision||confirmed.b.fileRefs[term.termId]?.revision!==currentRevision)continue;
  return pdfResponse(bytes,(b.synthetic?'HOMOLOGACAO_NF_':'Consolidado_NF_')+term.snapshot.nf.replace(/[^A-Za-z0-9_-]/g,'_')+'.pdf');
 }
 requireFiscal(false,409,'Uma assinatura nova chegou. Atualize e baixe novamente.');
}
export async function execute(req:Request,body:Data){
  readPilotPolicy();requireFiscal(!!process.env.PRISMA_FUNDADOR_UID&&process.env.PRISMA_WORKSPACE===PILOT_WORKSPACE_ID&&process.env.PRISMA_UG===PILOT_UG,403,'Escopo do piloto não configurado.');assertRequestOrigin(req.headers.get('origin'));
  switch(body.action){
    case 'status': {await admin(req);return {enabled:true};}
    case 'admin-list': {const {db}=await admin(req);return {emails:readPilotPolicy().designated?[]:readPilotPolicy().emails,designatedEnabled:readPilotPolicy().designated,batches:await db.transaction(async tx=>{const rows=await tx.list('receiptPilotBatches');const batches=[];for(const r of rows){const b=verifyBatch(r.data);batches.push({...publicBatch(b),designationStale:!b.supersededBy&&!(await designationCurrent(db,b,tx))});}return batches;})};}
    case 'backup-progress': {
      const {db}=await admin(req);
      return db.transaction(async tx=>{
        const rows=await tx.list('receiptPilotBatches');
        return projectReceiptProgress(rows.map(r=>({id:r.path.split('/').pop(),data:r.data})),async (relative:string)=>(await tx.getMany([db.parent+'/'+relative]))[0]);
      });
    }
    case 'designation-emails':case 'designation-save':return designationEmails(req,body);
    case 'create':requireFiscal(body.synthetic===true||!readPilotPolicy().designated,409,'Atualize a página para preparar a remessa em etapas.');return createBatch(req,body);
    case 'create-plan': return createBatch(req,body);
    case 'create-next':return prepareNextReceipt(req,body);
    case 'create-finish':return finishPreparedReceipt(req,body);
    case 'cancel-real-test':return cancelRealInvoiceTest(req,body);
    case 'cancel-unissued':return cancelUnissuedReceipt(req,body);
    case 'cleanup-cancelled':return cleanupCancelledReceipt(req,body);
    case 'discard-fictional-test':return discardFictionalTest(req,body);
    case 'invoice-index':return invoiceReceiptIndex(req);
    case 'invoice-lock-status':{const {db}=await admin(req);return {active:!!await activeInvoiceReceipt(db,body.invoiceId)};}
    case 'invoice-current-pdf':return currentInvoicePdf(req,body);
    case 'invite': case 'invite-all': return issueInvite(req,body);
    case 'view':{const s=await signer(req,body.token),view=publicBatch(s.batch,s.identity.memberId);if(view.signature){const sig=await loadSignature(s.db,s.batch,s.identity.memberId);Object.assign(view.signature,{decisions:sig.decisions,keys:sig.keys,method:sig.method});}return {...view,signingMethod:'google-declaration'};}
    case 'begin': case 'finish':requireFiscal(false,409,'O método de assinatura foi atualizado. Reabra o link atualizado da remessa.');
    case 'sign-google':return signGoogle(req,body);
    case 'finalize-pdfs':return finalizePdfs(req,body);
    case 'send-receipt':return sendReceipt(req,body);
    case 'pdf':return getPdf(req,body);
    case 'report-list':case 'report-create':case 'report-download':return reports(req,body);
    case 'declaration-generate':case 'declaration-download': {
      const start=performance.now();let ok=false;
      try{const result=await declarations(req,body);ok=true;return result;}
      finally{console.info(JSON.stringify({event:'receipt-declaration-request',action:body.action,ok,totalMs:Math.round(performance.now()-start)}));}
    }
    case 'direct-declaration-download':case 'direct-declaration-upload':return directDeclarations(req,body);
    case 'declaration-upload':case 'declaration-validate':case 'declaration-reject':case 'declaration-sped':return declarations(req,body);
    case 'verify-public':case 'verify-public-declaration':case 'verify':case 'verify-declaration':return verifyEvidence(req,body);
    case 'revoke':return revokeMember(req,body);
    default:requireFiscal(false,400,'Ação desconhecida.');
  }
}
