import {createRemoteJWKSet,jwtVerify} from 'jose';

export const PREFLIGHT_AUDIENCE='https://emprovex.com.br/api/ops/receipt-pilot-preflight';
export const PREFLIGHT_DEPLOYER='emprovex-github-deployer@gen-lang-client-0982077967.iam.gserviceaccount.com';
const googleKeys=createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

// Read-only deployment probe. No Firebase ID token, user token, or forged claims
// can authorize this route. The caller must not provide the verifier key.
export async function verifyReceiptDeploymentToken(authorization, keys=googleKeys){
  if(typeof authorization!=='string'||authorization.length>8192||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(authorization))throw new Error('UNAUTHENTICATED');
  const {payload}=await jwtVerify(authorization.slice(7),keys,{
    issuer:['https://accounts.google.com','accounts.google.com'],audience:PREFLIGHT_AUDIENCE,
    algorithms:['RS256'],maxTokenAge:'5m',requiredClaims:['exp','iat','sub','email','email_verified'],
  });
  if(payload.email!==PREFLIGHT_DEPLOYER||payload.email_verified!==true||typeof payload.sub!=='string'||!payload.sub)throw new Error('UNAUTHORIZED');
}
