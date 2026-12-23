// Server-only WhatsApp OTP primitives. Callers must use transactional persistence.
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { canonicalJson, createSigningChallenge, assertChallengeBinding } from './domain.mjs';

export const OTP_TTL_MS = 300000;
export const OTP_METHOD = 'whatsapp_otp';
export function normalizeWhatsApp(value) {
  if (typeof value !== 'string' || !/^\+[1-9]\d{7,14}$/.test(value)) throw new Error('Informe telefone internacional no formato +DDI...');
  return value;
}

function digest(record, code, secret) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32) throw new Error('Segredo OTP não configurado.');
  return createHmac('sha256', secret).update(canonicalJson([
    OTP_METHOD, record.challenge, record.uid, record.email, record.memberId,
    record.batchId, record.version, record.manifestHash, record.declarationHash,
    record.phone, record.expiresAt, code
  ])).digest('hex');
}

// Phone MUST be read from the authorized member record on the server, never from the signer request.
export function issueWhatsAppOtp({ phone, secret, ...context }) {
  const challenge = createSigningChallenge(context);
  const code = String(randomInt(0, 1000000)).padStart(6, '0');
  const record = { ...challenge, method: OTP_METHOD, phone: normalizeWhatsApp(phone),
    expiresAt: context.now + OTP_TTL_MS, attempts: 0 };
  return { code, record: { ...record, codeDigest: digest(record, code, secret) } };
}

// Pure verification only: caller must atomically account for attempts, revoke prior
// codes, consume once and commit the per-term signatures. Do not expose as a route.
export function verifyWhatsAppOtp({ record, code, phone, secret, ...context }) {
  assertChallengeBinding({ record, ...context });
  if (record.method !== OTP_METHOD || record.phone !== normalizeWhatsApp(phone) ||
      typeof code !== 'string' || !/^\d{6}$/.test(code) ||
      !/^[a-f0-9]{64}$/.test(record.codeDigest) || !Number.isSafeInteger(record.attempts) ||
      record.attempts < 0 || record.attempts >= 5 || record.revokedAt != null) return false;
  return timingSafeEqual(Buffer.from(record.codeDigest, 'hex'), Buffer.from(digest(record, code, secret), 'hex'));
}

// Meta AUTHENTICATION template with COPY_CODE; code appears in the body and button.
// Only call from the authorized issuance flow, not with visitor-controlled phone.
export function makeMetaOtpPayload({ phone, code, templateName, language = 'pt_BR' }) {
  if (!/^\d{6}$/.test(code) || typeof code !== 'string' ||
      typeof templateName !== 'string' || !/^[a-z0-9_]{1,512}$/.test(templateName) ||
      !/^[a-z]{2}(?:_[A-Z]{2})?$/.test(language)) throw new Error('Template OTP inválido.');
  return { messaging_product: 'whatsapp', to: normalizeWhatsApp(phone).slice(1), type: 'template',
    template: { name: templateName, language: { code: language }, components: [
      { type: 'body', parameters: [{ type: 'text', text: code }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] }
    ] } };
}

export async function sendMetaOtp({ phone, code, env = process.env, transport = fetch }) {
  const version = env.EMPROVEX_META_GRAPH_VERSION;
  const senderId = env.EMPROVEX_META_PHONE_NUMBER_ID;
  const token = env.EMPROVEX_META_ACCESS_TOKEN;
  if (env.EMPROVEX_RECEIPT_PILOT_WHATSAPP_ENABLED !== '1' || !/^v\d+\.\d+$/.test(version || '') ||
      !/^\d+$/.test(senderId || '') || !token) throw new Error('Integração Meta não configurada.');
  const body = makeMetaOtpPayload({ phone, code, templateName: env.EMPROVEX_META_OTP_TEMPLATE });
  const response = await transport('https://graph.facebook.com/' + version + '/' + senderId + '/messages', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error('A Meta não aceitou o envio do código.');
  const id = (await response.json()).messages?.[0]?.id;
  if (typeof id !== 'string' || !id) throw new Error('Envio sem identificador de mensagem.');
  return { messageId: id }; // Accepted by provider, not proof of delivery.
}
