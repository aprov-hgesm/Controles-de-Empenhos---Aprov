import config from '../../../firebase-applet-config.json';
import { HGESM_SECTOR_EMAIL, HGESM_WORKSPACE_ID, HGESM_UG } from '../../hgesmWorkspace';
import { isFounderSignInProvider } from '../../platformIdentity';
import { FounderAuthError, verifyFirebaseRequest, type VerifiedFirebaseRequest } from '../firebaseFounderAuth';
import { readPilotPolicy, requirePilotSigner } from './domain.mjs';

// These helpers are not a public endpoint. Route integration must additionally
// check the active founder workspace and invitation/version in the transaction.
type PilotInvitation = { memberId: string; email: string; uid?: string };

async function verifyLiveIdentity(request: Request): Promise<VerifiedFirebaseRequest> {
  const identity = await verifyFirebaseRequest(request.headers.get('authorization'));
  const response = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(config.apiKey), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken: identity.idToken }),
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new FounderAuthError('Sessão não validada.', 401);
  const account = (await response.json()).users?.[0];
  const validSince = Number(account?.validSince);
  if (!account || account.localId !== identity.uid || account.email?.trim().toLowerCase() !== identity.email
      || account.emailVerified !== true || account.disabled === true || !Number.isFinite(validSince)
      || typeof identity.claims.auth_time !== 'number' || identity.claims.auth_time < validSince) {
    throw new FounderAuthError('Sessão não autorizada.', 403);
  }
  if (identity.signInProvider === 'google.com' &&
      (!Array.isArray(account.providerUserInfo) ||
      !account.providerUserInfo.some((provider: { providerId?: string; email?: string }) =>
        provider.providerId === 'google.com' && provider.email?.trim().toLowerCase() === identity.email))) {
    throw new FounderAuthError('Identidade Google não vinculada.', 403);
  }
  return identity;
}

export async function verifyReceiptPilotFounder(request: Request) {
  readPilotPolicy();
  const identity = await verifyLiveIdentity(request);
  if (identity.email !== HGESM_SECTOR_EMAIL || !isFounderSignInProvider(identity.signInProvider)
      || !process.env.PRISMA_FUNDADOR_UID || identity.uid !== process.env.PRISMA_FUNDADOR_UID
      || process.env.PRISMA_WORKSPACE !== HGESM_WORKSPACE_ID || process.env.PRISMA_UG !== HGESM_UG) {
    throw new FounderAuthError('Acesso reservado à conta fundadora.', 403);
  }
  return { uid: identity.uid, email: identity.email };
}

// Authentication is not authorization: caller must bind the verified identity to a
// live invitation and the sealed member slot, or to its own evidence record.
export async function verifyReceiptPilotGoogleIdentity(request: Request) {
  readPilotPolicy();
  const identity=await verifyLiveIdentity(request);
  if(identity.signInProvider!=='google.com')throw new FounderAuthError('Conta Google não autorizada.',403);
  return identity;
}
export async function verifyReceiptPilotGoogle(request: Request) {
  const policy = readPilotPolicy();
  const identity = await verifyLiveIdentity(request);
  if (identity.signInProvider !== 'google.com' || (!policy.emails.includes(identity.email) && !policy.designated)) throw new FounderAuthError('Conta Google não autorizada.',403);
  return identity;
}

export function bindReceiptPilotSigner(identity:VerifiedFirebaseRequest, invitation:PilotInvitation, authorizedTestEmail?:string) {
  try {
    return {...requirePilotSigner(identity, readPilotPolicy(), invitation, authorizedTestEmail),authTime:Number(identity.claims.auth_time)};
  } catch {
    throw new FounderAuthError('Convite não autorizado para esta identidade.', 403);
  }
}
