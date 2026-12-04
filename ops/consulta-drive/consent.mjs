import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { checked, scope } from './drive.mjs';

async function authorize(session, config) {
  checked(config.enabled === true && session && session.uid === config.founder &&
    await config.authorize({ founder: session.uid, workspace: config.workspace, ug: config.ug }) === true, 'ESCOPO_NEGADO');
}
// O chamador persiste a transação apenas no servidor e a consome atomicamente no callback.
export async function begin(session, config) {
  await authorize(session, config);
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(48).toString('base64url');
  const params = new URLSearchParams({ client_id: config.clientId, redirect_uri: config.redirectUri,
    response_type: 'code', access_type: 'offline', prompt: 'consent select_account',
    scope, state, code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url') });
  return { url: 'https://accounts.google.com/o/oauth2/v2/auth?' + params,
    transaction: { state, verifier, uid: session.uid, workspace: config.workspace, ug: config.ug, until: Date.now() + 600000 } };
}

export async function finish(session, config, state, code, consume, storeSecret, fetcher = fetch) {
  await authorize(session, config);
  const tx = await consume(state);
  checked(tx && tx.uid === session.uid && tx.workspace === config.workspace && tx.ug === config.ug &&
    tx.until > Date.now() && typeof state === 'string' && Buffer.byteLength(tx.state) === Buffer.byteLength(state) &&
    timingSafeEqual(Buffer.from(tx.state), Buffer.from(state)) && code, 'CONSENTIMENTO_INVALIDO');
  const r = await fetcher('https://oauth2.googleapis.com/token', { method: 'POST', redirect: 'error',
    body: new URLSearchParams({ grant_type: 'authorization_code', client_id: config.clientId,
      client_secret: config.clientSecret, code, code_verifier: tx.verifier, redirect_uri: config.redirectUri }) });
  const grant = await r.json();
  checked(r.ok && grant.scope === scope && grant.refresh_token, 'CONSENTIMENTO_INVALIDO');
  await storeSecret({ client_id: config.clientId, client_secret: config.clientSecret, refresh_token: grant.refresh_token });
}
