import { test } from 'node:test';
import assert from 'node:assert/strict';
import { issueWhatsAppOtp, verifyWhatsAppOtp, makeMetaOtpPayload, sendMetaOtp, OTP_TTL_MS } from '../lib/server/receipt-pilot/whatsappOtp.mjs';
import { PILOT_MEMBER_ID } from '../lib/server/receipt-pilot/domain.mjs';

const phone = '+5555999990000';
const secret = 'test-only-secret-that-is-longer-than-32-bytes';
const context = { signer: { uid: 'user-1', email: 'test@gmail.com', memberId: PILOT_MEMBER_ID }, batchId: 'batch-1', version: 1, manifestHash: 'a'.repeat(64), declarationAccepted: true, now: 1700000000000 };

test('OTP has six digits, expires at five minutes and is not persisted in plaintext', () => {
  const { code, record } = issueWhatsAppOtp({ ...context, phone, secret });
  assert.match(code, /^\d{6}$/);
  assert.equal(record.expiresAt, context.now + OTP_TTL_MS);
  assert.equal(record.expiresAt - context.now, 300000);
  assert.equal(Object.hasOwn(record, 'code'), false);
  assert.match(record.codeDigest, /^[a-f0-9]{64}$/);
  assert.equal(verifyWhatsAppOtp({ ...context, code, record, phone, secret }), true);
  assert.throws(() => verifyWhatsAppOtp({ ...context, code, record, phone, secret, now: record.expiresAt }));
  assert.throws(() => issueWhatsAppOtp({ ...context, phone, secret: 'short' }));
});

test('OTP rejects wrong code, other phone, revoked code and exhausted attempts', () => {
  const { code, record } = issueWhatsAppOtp({ ...context, phone, secret });
  const args = { ...context, code, record, phone, secret };
  assert.equal(verifyWhatsAppOtp({ ...args, code: code === '000000' ? '000001' : '000000' }), false);
  assert.equal(verifyWhatsAppOtp({ ...args, phone: '+5555999990001' }), false);
  assert.equal(verifyWhatsAppOtp({ ...args, record: { ...record, revokedAt: context.now } }), false);
  assert.equal(verifyWhatsAppOtp({ ...args, record: { ...record, attempts: 5 } }), false);
  assert.throws(() => verifyWhatsAppOtp({ ...args, version: 2 }));
  assert.throws(() => verifyWhatsAppOtp({ ...args, record: { ...record, consumedAt: context.now } }));
});

test('Meta payload contains only the authentication template and OTP', () => {
  const p = makeMetaOtpPayload({ phone, code: '012345', templateName: 'emprovex_otp' });
  assert.equal(p.to, phone.slice(1));
  assert.equal(p.template.language.code, 'pt_BR');
  assert.equal(p.template.components[0].parameters[0].text, '012345');
  assert.equal(p.template.components[1].parameters[0].text, '012345');
  assert.throws(() => makeMetaOtpPayload({ phone, code: '12345', templateName: 'emprovex_otp' }));
});

test('Meta transport requires configuration and confirms acceptance, not delivery', async () => {
  const env = { EMPROVEX_RECEIPT_PILOT_WHATSAPP_ENABLED: '1', EMPROVEX_META_GRAPH_VERSION: 'v27.0', EMPROVEX_META_PHONE_NUMBER_ID: '123', EMPROVEX_META_ACCESS_TOKEN: 'fake-token', EMPROVEX_META_OTP_TEMPLATE: 'emprovex_otp' };
  let called = false;
  const result = await sendMetaOtp({ phone, code: '012345', env, transport: async (url, init) => {
    called = true;
    assert.equal(url, 'https://graph.facebook.com/v27.0/123/messages');
    assert.equal(init.headers.Authorization, 'Bearer fake-token');
    return { ok: true, json: async () => ({ messages: [{ id: 'wamid.test' }] }) };
  } });
  assert.equal(called, true);
  assert.deepEqual(result, { messageId: 'wamid.test' });
  await assert.rejects(() => sendMetaOtp({ phone, code: '012345', env: {}, transport: async () => { throw new Error('unexpected call'); } }));
  await assert.rejects(() => sendMetaOtp({ phone, code: '012345', env, transport: async () => ({ ok: false }) }), /Meta não aceitou/);
});
