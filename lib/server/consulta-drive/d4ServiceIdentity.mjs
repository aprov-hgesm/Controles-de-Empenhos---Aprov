// A dedicated Drive-only principal, with no key and no project role. The
// Cloud Run runtime may mint a short-lived token only for this principal.
export const D4_DRIVE_ACCOUNT='emprovex-entrada-drive@gen-lang-client-0982077967.iam.gserviceaccount.com';
export const D4_OWNER='aprov1hgesm@gmail.com';
const scope='https://www.googleapis.com/auth/drive';
export async function d4DriveToken(cloudRequest){
 const url='https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/'+encodeURIComponent(D4_DRIVE_ACCOUNT)+':generateAccessToken';
 const r=await cloudRequest(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({scope:[scope],lifetime:'900s'})});
 if(!r.ok)throw Error('D4_SERVICE_IDENTITY_UNAVAILABLE');
 const v=await r.json();
 if(typeof v.accessToken!=='string'||v.accessToken.length<20||!Number.isFinite(Date.parse(v.expireTime))||Date.parse(v.expireTime)<=Date.now())throw Error('D4_SERVICE_TOKEN_INVALID');
 return v.accessToken;
}
// No user-provided principal, URI, scope or key.
