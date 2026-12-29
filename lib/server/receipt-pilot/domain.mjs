// Server-side primitives only. No route, database writes, or official receipt mutation.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const DECLARATION = 'Declaro que li os termos relacionados neste lote e que minha assinatura se aplica individualmente a cada documento listado, respeitadas as ressalvas registradas.';
export const OFFICIAL_DECLARATION='Declaro que conferi os artigos e os documentos desta remessa, e que minha assinatura eletrônica se aplica individualmente a cada Nota Fiscal relacionada, conforme o resultado indicado. As divergências, ressalvas e devoluções foram registradas.';
export const GOV_DIRECT='gov-direct';
export const directGov=batch=>batch?.manifest?.signatureFlow===GOV_DIRECT;
export const OFFICIAL_PURPOSE='RECEBIMENTO_INSTITUCIONAL';
export const TEST_PURPOSE='HOMOLOGACAO_SEM_EFEITO_OFICIAL';
export function officialManifest(batch){return batch?.synthetic===false&&batch?.manifest?.purpose===OFFICIAL_PURPOSE&&!!batch.manifest.designationBinding&&!batch.manifest.realInvoiceTest&&Array.isArray(batch.manifest.members)&&batch.manifest.members.length>0&&(!directGov(batch)||batch.manifest.designationBinding.version==='gov-direct-bi')&&batch.manifest.members.every(m=>!isPilotMemberId(m.memberId)&&(directGov(batch)?m.email==='':!!m.email));}
export function validReceiptPurpose(batch){return officialManifest(batch)||(batch?.synthetic===true&&batch?.manifest?.purpose===TEST_PURPOSE&&Array.isArray(batch.manifest.members)&&batch.manifest.members.every(m=>isPilotMemberId(m.memberId)));}
export const PILOT_MEMBER_ID = 'homologacao-fundador';
export const isPilotMemberId = value => value===PILOT_MEMBER_ID || (typeof value==='string' && /^homologacao-fundador-slot-[1-9][0-9]{0,2}$/.test(value));
export function makeRealTestMembers(name,count,testEmails=[]){
 requireValue(typeof name==='string'&&name.trim()&&Number.isInteger(count)&&count>0&&count<=999,'Composição inválida.');
 requireValue(Array.isArray(testEmails)&&(testEmails.length===0||testEmails.length===count),'Informe uma conta Google de teste por campo.');
 const emails=testEmails.map(normalizedEmail);
 requireValue(emails.length===0||(emails.every(e=>e.length<=254&&/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(e))&&new Set(emails).size===count),'Use contas Google de teste distintas e completas.');
 return Array.from({length:count},(_,i)=>({memberId:PILOT_MEMBER_ID+'-slot-'+(i+1),name,legalName:name,role:'Homologador - campo de teste '+(i+1)+' de '+count,email:emails[i]||''}));
}
export function testMemberEmailAllowed(batch,member,email,policy){
 const normalized=normalizedEmail(email);
 if(batch?.synthetic!==true||!isPilotMemberId(member?.memberId)||!normalized)return false;
 // A remessa real de teste may be sealed by the founder with one of his own accounts
 // per test slot. These addresses confer NO access to another remessa or official identity.
 if(batch.manifest?.realInvoiceTest===true&&normalizedEmail(member.email))return normalized===normalizedEmail(member.email);
 return policy?.emails?.includes(normalized)===true;
}
export const PILOT_WORKSPACE_ID = 'hgesm-aprov';
export const PILOT_UG = '160416';

function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const normalizedEmail = email => typeof email === 'string' ? email.trim().toLowerCase() : '';
const id = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value);
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

// Stable serialization of strict JSON, rejecting ambiguous or unsupported values.
export function canonicalJson(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) {
    requireValue(Object.keys(value).length === value.length && Array.from({ length: value.length }, (_, index) => Object.hasOwn(value, index)).every(Boolean), 'Array inválido.');
    return '[' + value.map(canonicalJson).join(',') + ']';
  }
  requireValue(value && Object.getPrototypeOf(value) === Object.prototype, 'Valor não serializável.');
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
}

export function readPilotPolicy(env = process.env) {
  // Fail closed: personal addresses are configured privately on the server.
  requireValue(env.EMPROVEX_RECEIPT_PILOT_ENABLED === '1', 'Piloto desativado.');
  const emails = (env.EMPROVEX_RECEIPT_PILOT_GOOGLE_EMAILS || '').split(',').map(normalizedEmail);
  requireValue(emails.length === 2 && new Set(emails).size === 2 && emails.every(email => /^[^\s@,]+@gmail\.com$/.test(email)), 'Identidades de homologação não configuradas.');
  return Object.freeze({ emails: Object.freeze(emails), designated: env.EMPROVEX_RECEIPT_PILOT_DESIGNATED_ENABLED === '1' });
}

// Before institutional acceptance, even the founder may create only synthetic lots.
export function allowPilotBatch(synthetic, policy) {
  return synthetic===true ? policy?.designated!==true : synthetic===false&&policy?.designated===true;
}

// The founder's existing Gmail grant may be used for synthetic receipts only.
export function receiptGmailFrom({synthetic,policy,configured,institutional}) {
  const from = normalizedEmail(configured);
  requireValue(!!from && (from === institutional || (synthetic === true && policy?.emails?.includes(from))), 'Remetente de comprovante fora do escopo autorizado.');
  return from;
}

// Caller MUST supply a server-verified, live Firebase identity, never request JSON.
export function requirePilotSigner(identity, policy, invitation, authorizedTestEmail) {
  const email = normalizedEmail(identity?.email);
  const testAllowed=authorizedTestEmail?normalizedEmail(authorizedTestEmail)===email:policy?.emails?.includes(email);
  requireValue(identity?.signInProvider === 'google.com' && id(identity.uid) && (testAllowed || policy?.designated === true), 'Identidade Google não autorizada.');
  requireValue(id(invitation?.memberId) && (isPilotMemberId(invitation.memberId) ? testAllowed : policy?.designated === true) && normalizedEmail(invitation.email) === email, 'Convite de outra identidade.');
  requireValue(!invitation.uid || invitation.uid === identity.uid, 'Identidade do convite alterada.');
  return { uid: identity.uid, email, memberId: invitation.memberId };
}

export function sealManifest({ batchId, version, documents, members }) {
  requireValue(id(batchId) && Number.isSafeInteger(version) && version > 0, 'Lote ou versão inválida.');
  requireValue(Array.isArray(documents) && documents.length > 0, 'Quantidade de documentos inválida.');
  const seen = new Set();
  const records = documents.map(document => {
    requireValue(id(document.termId) && id(document.invoiceId) && !seen.has(document.invoiceId), 'NF duplicada ou documento inválido.');
    seen.add(document.invoiceId);
    requireValue(document.originalPdf instanceof Uint8Array && document.originalPdf.byteLength > 0, 'PDF original ausente.');
    requireValue(document.termPdf instanceof Uint8Array && document.termPdf.byteLength > 0, 'PDF do termo ausente.');
    requireValue(document.snapshot && Object.getPrototypeOf(document.snapshot) === Object.prototype, 'Dados do termo ausentes.');
    // Snapshot must be obtained by server from authorized records, not editable by signer.
    return { termId: document.termId, invoiceId: document.invoiceId,
      originalPdfHash: sha256(document.originalPdf), termPdfHash: sha256(document.termPdf),
      snapshot: JSON.parse(canonicalJson(document.snapshot)) };
  });
  return sealHashedManifest({batchId,version,records,members});
}

// This server-only primitive accepts hashes obtained by trusted PDF preparation.
// A request may never supply these records; createBatch computes them from actual bytes.
/** @param {{batchId:any,version:any,records:any,members:any,realInvoiceTest?:boolean,official?:boolean,designationBinding?:{commissionId:string,revision:string,version:string},signatureFlow?:string}} params */
export function sealHashedManifest({batchId,version,records,members,realInvoiceTest=false,official=false,designationBinding,signatureFlow}){
  requireValue(id(batchId)&&Number.isSafeInteger(version)&&version>0&&Array.isArray(records)&&records.length>0,'Lote inválido.');
  const sorted=records.map(d=>{
    requireValue(id(d.termId)&&id(d.invoiceId)&&hash(d.originalPdfHash)&&hash(d.termPdfHash)&&d.snapshot&&Object.getPrototypeOf(d.snapshot)===Object.prototype,'Registro de termo inválido.');
    return {termId:d.termId,invoiceId:d.invoiceId,originalPdfHash:d.originalPdfHash,termPdfHash:d.termPdfHash,snapshot:JSON.parse(canonicalJson(d.snapshot))};
  }).sort((a,b)=>a.invoiceId<b.invoiceId?-1:a.invoiceId>b.invoiceId?1:0);
  requireValue(new Set(sorted.map(d=>d.invoiceId)).size===sorted.length&&new Set(sorted.map(d=>d.termId)).size===sorted.length,'Documento duplicado.');
  requireValue(signatureFlow===undefined||official&&signatureFlow===GOV_DIRECT&&designationBinding?.version==='gov-direct-bi','Fluxo de assinatura inválido.');
  if(official)requireValue(!realInvoiceTest&&designationBinding&&Array.isArray(members)&&members.every(m=>!isPilotMemberId(m.memberId)&&(signatureFlow===GOV_DIRECT?m.email==='':!!m.email)),'Composição institucional inválida.');
  if(designationBinding)requireValue((realInvoiceTest===true||official===true)&&id(designationBinding.commissionId)&&hash(designationBinding.revision)&&typeof designationBinding.version==='string'&&designationBinding.version.length>0,'Vínculo de designação inválido.');
  const manifest={workspaceId:PILOT_WORKSPACE_ID,ug:PILOT_UG,purpose:official===true?OFFICIAL_PURPOSE:TEST_PURPOSE,batchId,version,declaration:official===true?OFFICIAL_DECLARATION:DECLARATION,documents:sorted,...(realInvoiceTest===true?{realInvoiceTest:true}:{}),...(designationBinding?{designationBinding}:{}),...(signatureFlow?{signatureFlow}:{}),...(members?{members:sealMembers(members)}:{})};
  return {manifest,manifestHash:sha256(canonicalJson(manifest))};
}

export function createInvitationSecret() {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: sha256(token) };
}

export function assertInvitation({ token, invitation, batchId, version, manifestHash, now }) {
  requireValue(typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token) && hash(invitation?.tokenHash), 'Convite inválido.');
  requireValue(timingSafeEqual(Buffer.from(sha256(token), 'hex'), Buffer.from(invitation.tokenHash, 'hex')), 'Convite inválido.');
  requireValue(Number.isFinite(now) && Number.isFinite(invitation.expiresAt) && now < invitation.expiresAt && invitation.revokedAt == null, 'Convite expirado ou revogado.');
  requireValue(invitation.batchId === batchId && invitation.version === version && hash(manifestHash) && invitation.manifestHash === manifestHash, 'Convite de outra versão.');
}

export function createSigningChallenge({ signer, batchId, version, manifestHash, declarationAccepted, now }) {
  requireValue(declarationAccepted === true && id(signer?.memberId) && id(signer.uid) && normalizedEmail(signer.email), 'Declaração ou identidade ausente.');
  requireValue(id(batchId) && Number.isSafeInteger(version) && version > 0 && hash(manifestHash) && Number.isFinite(now), 'Contexto inválido.');
  const challenge = randomBytes(32).toString('base64url');
  return { challenge, uid: signer.uid, email: normalizedEmail(signer.email), memberId: signer.memberId, batchId, version, manifestHash,
    declarationHash: sha256(DECLARATION), expiresAt: now + 5 * 60 * 1000 };
}

// Check binding immediately before WebAuthn verification and atomic consumption.
// This is NOT a WebAuthn verifier, signature, or permission to persist one.
export function assertChallengeBinding({ record, signer, batchId, version, manifestHash, now }) {
  requireValue(record && Number.isFinite(now) && Number.isFinite(record.expiresAt) && now < record.expiresAt && record.consumedAt == null, 'Desafio expirado ou consumido.');
  requireValue(record.uid === signer?.uid && record.email === normalizedEmail(signer?.email) && record.memberId === signer?.memberId && id(signer?.memberId), 'Desafio de outra identidade.');
  requireValue(record.batchId === batchId && record.version === version && record.manifestHash === manifestHash && record.declarationHash === sha256(DECLARATION), 'Desafio de outro conteúdo.');
}

// Both test emails represent the same person. Enforce this key uniquely in
// the transaction that persists all per-term records, after real verification.
export function termSignatureKey({ batchId, version, termId, memberId = PILOT_MEMBER_ID }) {
  requireValue(id(batchId) && id(termId) && id(memberId) && Number.isSafeInteger(version) && version > 0, 'Chave de termo inválida.');
  return sha256(canonicalJson([PILOT_WORKSPACE_ID, batchId, version, memberId, termId]));
}

// Membership is immutable within a batch version; the source composition is not a fixed count.
export function sealMembers(members) {
  requireValue(Array.isArray(members) && members.length > 0, 'Composição ausente.');
  const ids = new Set(), emails = new Set();
  return members.map(m => {
    requireValue(id(m.memberId) && !ids.has(m.memberId) && typeof m.name === 'string' && m.name.trim() && typeof m.role === 'string' && m.role.trim(), 'Membro inválido.');
    const email=normalizedEmail(m.email);
    requireValue(!email || (/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(email) && !emails.has(email)), 'E-mail duplicado ou inválido.');
    ids.add(m.memberId); if(email) emails.add(email);
    return {memberId:m.memberId,name:m.name,legalName:typeof m.legalName==='string'&&m.legalName.trim()?m.legalName.trim():m.name,role:m.role,email};
  });
}
export function declarationKey({batchId,version,memberId}) {
  requireValue(id(batchId) && id(memberId) && Number.isSafeInteger(version) && version>0, 'Declaração inválida.');
  return sha256(canonicalJson([PILOT_WORKSPACE_ID,batchId,version,memberId,'gov-confirmation']));
}


// Upload is the only operational step. A successful local integrity/name check
// is not an ITI trust-chain certification, and must never be marketed as one.
export function declarationArchived(d) {
  return !!d?.archive && hash(d.archive.sha256) &&
    d.verification?.cryptographicIntegrity === true &&
    (d.method!==GOV_DIRECT||d.verification?.trustVerified===true&&d.validationMethod==='gov-direct-chain-integrity') &&
    ['archived','pending-review','validated'].includes(d.status);
}
export function declarationPublicStatus(d, revoked = false) {
  if (revoked || !declarationArchived(d)) return 'pending';
  return d.status === 'validated' && d.validationMethod === 'founder-independent-ITI-review'
    ? 'validated' : 'archived';
}
// Resolve only the original signed declaration bound to this exact active evidence.
// The public action must never select a Drive ID, batch, member or file kind from the caller.
export function publicDeclarationRef(e, b, state, d) {
  if (!e || !b || !state || b.supersededBy || b.cancelledAt || state.revokedAt || !declarationArchived(d)) return null;
  if (e.batchId !== b.manifest?.batchId || e.version !== b.manifest.version || e.manifestHash !== b.manifestHash ||
      d.id !== e.declarationId || d.batchId !== e.batchId || d.version !== e.version || d.memberId !== e.memberId ||
      d.manifestHash !== e.manifestHash || d.signatureHash !== e.signatureHash || d.signatureHash !== state.signatureHash ||
      !Array.isArray(d.keys) || !d.keys.includes(e.key) || d.archive.sha256 !== state.archiveHash ||
      d.archive.key !== sha256(d.id+':returned')) return null;
  return d.archive;
}
// Whitelist the public verification response. In particular no emails, CPF,
// UID, document contents, Drive references, signatures or invitation tokens.
export function publicVerificationRecord(e, b, state, d) {
  const govStatus = declarationPublicStatus(d, !!state.revokedAt);
  return {
    code:e.key, version:e.version, termHash:e.termPdfHash,
    name:e.name, role:e.role, time:e.time, method:e.method===GOV_DIRECT?'Declaração de recebimento assinada via Gov.br':e.method==='google-declaration'?'Assinatura eletrônica por conta Google verificada':e.method==='webauthn'?'Google + WebAuthn (Passkey)':'Registro eletrônico histórico',
    outcome:e.outcome.result, synthetic:b.synthetic === true,
    superseded:!!b.supersededBy, revoked:!!state.revokedAt, govStatus,
    archiveHash:govStatus !== 'pending' ? d.archive.sha256 : null,
    validationMethod:govStatus === 'validated' ? 'founder-independent-ITI-review' :
      govStatus === 'archived' ? (d.validationMethod==='gov-direct-chain-integrity'?'gov-direct-chain-integrity':'local-cryptographic-integrity') : null,
  };
}
