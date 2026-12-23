import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalJson, readPilotPolicy, requirePilotSigner, sealManifest, createInvitationSecret, assertInvitation, createSigningChallenge, assertChallengeBinding, termSignatureKey, PILOT_MEMBER_ID } from '../lib/server/receipt-pilot/domain.mjs';

const emails = ['test-a@gmail.com','test-b@gmail.com'];
const env = { EMPROVEX_RECEIPT_PILOT_ENABLED: '1', EMPROVEX_RECEIPT_PILOT_GOOGLE_EMAILS: emails.join(',') };
const policy = readPilotPolicy(env);
const identity = { uid: 'firebase-user-a', email: emails[0], signInProvider: 'google.com' };
const member = { memberId: PILOT_MEMBER_ID, email: emails[0] };
const signer = requirePilotSigner(identity, policy, member);
const document = (invoiceId, text = 'original') => ({ invoiceId, termId: 'term-' + invoiceId, originalPdf: Buffer.from(text), termPdf: Buffer.from('term'), snapshot: { nf: invoiceId, status: 'partial', quantity: 2 } });
const seal = (documents, version = 1) => sealManifest({ batchId: 'batch-1', version, documents });
const { manifestHash } = seal([document('nf-1')]);
const context = { batchId: 'batch-1', version: 1, manifestHash };
const now = 1700000000000;

test('pilot fails closed and requires two different Google identities', () => {
  assert.throws(() => readPilotPolicy({}));
  assert.throws(() => readPilotPolicy({ ...env, EMPROVEX_RECEIPT_PILOT_GOOGLE_EMAILS: emails[0] + ',' + emails[0] }));
  assert.throws(() => requirePilotSigner({ ...identity, email: 'other@gmail.com' }, policy, member));
  assert.throws(() => requirePilotSigner({ ...identity, signInProvider: 'password' }, policy, member));
  assert.throws(() => requirePilotSigner({ ...identity, email: emails[1] }, policy, member));
  assert.throws(() => requirePilotSigner(identity, policy, { ...member, uid: 'different-user' }));
  const second = requirePilotSigner({ ...identity, uid: 'firebase-user-b', email: emails[1] }, policy, { ...member, email: emails[1] });
  assert.equal(second.memberId, signer.memberId);
});

test('manifest binds original, term, snapshot and version; order is stable', () => {
  assert.equal(seal([document('nf-2'),document('nf-1')]).manifestHash, seal([document('nf-1'),document('nf-2')]).manifestHash);
  assert.notEqual(seal([document('nf-1','changed')]).manifestHash, manifestHash);
  assert.notEqual(seal([{ ...document('nf-1'), termPdf: Buffer.from('changed') }]).manifestHash, manifestHash);
  assert.notEqual(seal([{ ...document('nf-1'), snapshot: { nf:'nf-1', status:'received' } }]).manifestHash, manifestHash);
  assert.notEqual(seal([document('nf-1')], 2).manifestHash, manifestHash);
  assert.throws(() => seal([document('nf-1'),document('nf-1')]));
  assert.throws(() => seal([{ ...document('nf-1'), termPdf: Buffer.alloc(0) }]));
  assert.equal(seal([document('nf-1')]).manifest.documents[0].snapshot.status, 'partial');
  assert.equal(canonicalJson({z:2,a:1}), '{"a":1,"z":2}');
  assert.throws(() => canonicalJson({a: undefined}));
  assert.throws(() => canonicalJson(new Array(1)));
});

test('invitation secret is bound to version, expiry and revocation', () => {
  const { token, tokenHash } = createInvitationSecret();
  const invitation = { ...context, tokenHash, expiresAt: now + 1000, ...member };
  const args = { token, invitation, ...context, now };
  assert.notEqual(token, tokenHash);
  assert.doesNotThrow(() => assertInvitation(args));
  assert.throws(() => assertInvitation({ ...args, token: createInvitationSecret().token }));
  assert.throws(() => assertInvitation({ ...args, now: now + 1000 }));
  assert.throws(() => assertInvitation({ ...args, version: 2 }));
  assert.throws(() => assertInvitation({ ...args, invitation: { ...invitation, revokedAt: now } }));
});

test('challenge requires consent and binds identity, document version and consumption', () => {
  const args = { signer, ...context, now, declarationAccepted: true };
  assert.throws(() => createSigningChallenge({ ...args, declarationAccepted: false }));
  const record = createSigningChallenge(args);
  assert.notEqual(record.challenge, createSigningChallenge(args).challenge);
  const verify = { ...args, record };
  assert.doesNotThrow(() => assertChallengeBinding(verify));
  assert.throws(() => assertChallengeBinding({ ...verify, signer: { ...signer, email: emails[1] } }));
  assert.throws(() => assertChallengeBinding({ ...verify, manifestHash: 'a'.repeat(64) }));
  assert.throws(() => assertChallengeBinding({ ...verify, now: record.expiresAt }));
  assert.throws(() => assertChallengeBinding({ ...verify, record: { ...record, consumedAt: now } }));
});

test('per-term idempotency key has one logical pilot member', () => {
  const key = termSignatureKey({ ...context, termId: 'term-1' });
  assert.equal(key, termSignatureKey({ ...context, termId: 'term-1', email: emails[1] }));
  assert.notEqual(key, termSignatureKey({ ...context, termId: 'term-2' }));
  assert.notEqual(key, termSignatureKey({ ...context, version: 2, termId: 'term-1' }));
});
