// Real WebAuthn using maintained SimpleWebAuthn. No device secrets are collected.
import { createHash } from 'node:crypto';
import { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } from '@simplewebauthn/server';
import { canonicalJson, createSigningChallenge, assertChallengeBinding } from './domain.mjs';

export const RP_ID = 'emprovex.com.br';
export const RP_ORIGIN = 'https://emprovex.com.br';
export const PASSKEY_METHOD = 'webauthn';
const digest = value => createHash('sha256').update(canonicalJson(value)).digest('hex');
const requireValue = (condition, message) => { if (!condition) throw new Error(message); };

export function assertRequestOrigin(origin) {
  requireValue(origin === RP_ORIGIN, 'Origem da assinatura não autorizada.');
}

// Only normalized, bounded vector strokes, never uploaded images/SVG/HTML.
// The server hashes the exact visual data and renders it independently.
export function normalizeDrawing(value) {
  requireValue(Array.isArray(value) && value.length > 0 && value.length <= 64, 'Desenhe sua assinatura.');
  let points = 0, distance = 0;
  const strokes = value.map(stroke => {
    requireValue(Array.isArray(stroke) && stroke.length >= 2, 'Traço inválido.');
    points += stroke.length;
    requireValue(points <= 4096, 'Assinatura muito extensa.');
    return stroke.map((point, i) => {
      requireValue(Array.isArray(point) && point.length === 2 && point.every(n => Number.isInteger(n) && n >= 0 && n <= 1000), 'Coordenada inválida.');
      if (i) distance += Math.hypot(point[0]-stroke[i-1][0], point[1]-stroke[i-1][1]);
      return [point[0], point[1]];
    });
  });
  requireValue(points >= 6 && distance >= 100, 'Desenho insuficiente.');
  return { strokes, drawingHash: digest(strokes) };
}

export function normalizeDecisions(value, manifest) {
  requireValue(Array.isArray(value) && value.length === manifest.documents.length, 'Confira todos os termos.');
  const indexed=new Map(value.map(d=>[d?.termId,d]));
  requireValue(indexed.size===value.length,'Termo duplicado.');
  const decisions = manifest.documents.map(doc => {
    requireValue(indexed.has(doc.termId), 'Termo ausente.');
    const { result, note } = indexed.get(doc.termId);
    requireValue(['confirmed','reservation','returned'].includes(result) && typeof note === 'string' && note.trim().length <= 500, 'Resultado inválido.');
    requireValue(result === 'confirmed' ? note.trim() === '' : note.trim().length > 0, 'Informe a divergência.');
    return { termId: doc.termId, result, note: note.trim() };
  });
  return { decisions, decisionsHash: digest(decisions) };
}

export function registrationChallenge(context) {
  return { ...createSigningChallenge({...context, declarationAccepted:true}), method:PASSKEY_METHOD, type:'register' };
}

// Preserve the original credential and allow a bounded device registry in the founder pilot.
export function credentialsForIdentity(stored, identity) {
  if (!stored) return [];
  const all=[stored,...Object.values(stored.additionalCredentials||{})];
  requireValue(all.length<=5&&all.every(c=>c.uid===identity.uid&&c.email===identity.email&&typeof c.id==='string'&&typeof c.publicKey==='string')&&new Set(all.map(c=>c.id)).size===all.length,'Credenciais divergentes.');
  return all;
}
export function mayEnrollAdditionalDevice({synthetic,memberIsPilot,email,allowedEmails,authTime,now,credentialCount}) {
  return synthetic===true && memberIsPilot===true && allowedEmails.includes(email) && Number.isFinite(authTime) && now/1000-authTime>=0 && now/1000-authTime<300 && credentialCount>=1 && credentialCount<5;
}
export async function registrationOptions(record, existing=[]) {
  return generateRegistrationOptions({
    rpName:'EMPROVEX', rpID:RP_ID, userName:record.email,
    userID:new Uint8Array(createHash('sha256').update('receipt-pilot:' + record.uid).digest()),
    challenge:Buffer.from(record.challenge, 'base64url'), timeout:300000, attestationType:'none',
    authenticatorSelection:{ residentKey:'required', userVerification:'required' },
    excludeCredentials:existing.map(c=>({id:c.id})),
  });
}

export async function verifyRegistration({ record, response, ...context }) {
  assertChallengeBinding({ record, ...context });
  requireValue(record.method === PASSKEY_METHOD && record.type === 'register', 'Desafio de cadastro inválido.');
  const result = await verifyRegistrationResponse({
    response, expectedChallenge:record.challenge, expectedOrigin:RP_ORIGIN, expectedRPID:RP_ID,
    requireUserVerification:true,
  });
  requireValue(result.verified && result.registrationInfo?.userVerified, 'Passkey não verificada.');
  const { credential, credentialDeviceType, credentialBackedUp } = result.registrationInfo;
  return { id:credential.id, publicKey:Buffer.from(credential.publicKey).toString('base64url'), counter:credential.counter,
    transports:credential.transports || [], deviceType:credentialDeviceType, backedUp:credentialBackedUp };
}

export function signingChallenge({ drawing, decisions, manifest, ...context }) {
  const normalized = normalizeDrawing(drawing);
  const outcomes = normalizeDecisions(decisions, manifest);
  const base=createSigningChallenge(context);
  const record={...base,nonce:base.challenge,method:PASSKEY_METHOD,type:'sign',...normalized,...outcomes};
  return {...record,challenge:boundSigningChallenge(record)};
}
function boundSigningChallenge(record){
  return createHash('sha256').update(canonicalJson([record.nonce,record.uid,record.email,record.memberId,record.batchId,
    record.version,record.manifestHash,record.declarationHash,record.drawingHash,record.decisionsHash,record.expiresAt])).digest('base64url');
}

export async function signingOptions(record, credential) {
  const list=Array.isArray(credential)?credential:[credential];
  requireValue(list.length>0 && list.every(c=>c&&c.uid===record.uid&&c.email===record.email), 'Credencial de outra identidade.');
  return generateAuthenticationOptions({
    rpID:RP_ID, challenge:Buffer.from(record.challenge,'base64url'), timeout:300000, userVerification:'required',
    // Do not restrict transport to the device used at enrollment (synced or hybrid passkeys).
    allowCredentials:list.map(c=>({id:c.id})),
  });
}

export async function verifySigning({ record, credential, response, manifest, ...context }) {
  assertChallengeBinding({ record, ...context });
  requireValue(record.method === PASSKEY_METHOD && record.type === 'sign', 'Desafio de assinatura inválido.');
  requireValue(record.challenge===boundSigningChallenge(record), 'Desafio não vinculado à evidência.');
  requireValue(digest(manifest) === record.manifestHash, 'Manifesto adulterado.');
  requireValue(normalizeDrawing(record.strokes).drawingHash === record.drawingHash &&
    normalizeDecisions(record.decisions, manifest).decisionsHash === record.decisionsHash, 'Evidência adulterada.');
  requireValue(credential.uid === record.uid && credential.email === record.email && response?.id === credential.id, 'Credencial de outra identidade.');
  const userHandle=response?.response?.userHandle;
  requireValue(userHandle == null || userHandle === createHash('sha256').update('receipt-pilot:' + record.uid).digest('base64url'), 'User handle de outra identidade.');
  const result = await verifyAuthenticationResponse({
    response, expectedChallenge:record.challenge, expectedOrigin:RP_ORIGIN, expectedRPID:RP_ID,
    credential:{id:credential.id, publicKey:new Uint8Array(Buffer.from(credential.publicKey,'base64url')), counter:credential.counter, transports:credential.transports},
    requireUserVerification:true,
  });
  requireValue(result.verified && result.authenticationInfo.userVerified, 'Confirmação da Passkey não verificada.');
  return { newCounter:result.authenticationInfo.newCounter, deviceType:result.authenticationInfo.credentialDeviceType,
    backedUp:result.authenticationInfo.credentialBackedUp };
}
