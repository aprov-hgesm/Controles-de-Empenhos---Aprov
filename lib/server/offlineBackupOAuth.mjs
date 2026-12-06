// Minimal authorization-code and refresh flow from PR #575; never persist browser access tokens.
export const DRIVE_SCOPE='https://www.googleapis.com/auth/drive.file';
const tokenUrl='https://oauth2.googleapis.com/token';
const check=(x,code)=>{if(!x)throw Error(code)};
export function validateConfig(c){
 check(c&&typeof c.clientId==='string'&&c.clientId.endsWith('.apps.googleusercontent.com')&&typeof c.clientSecret==='string'&&c.clientSecret.length>=8
  &&c.origin==='https://emprovex.com.br'&&['production','internal'].includes(c.oauthMode)&&typeof c.uid==='string'&&c.uid&&c.workspace==='hgesm-aprov'&&c.ug==='160416','CONFIG_PENDING');
 return c;
}
async function token(config,params,fetcher){
 const r=await fetcher(tokenUrl,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000),
  body:new URLSearchParams({client_id:config.clientId,client_secret:config.clientSecret,...params})});
 const v=await r.json();
 check(v.error!=='invalid_grant','NEEDS_RECONNECT');
 check(v.error!=='invalid_client'&&v.error!=='unauthorized_client','OAUTH_CLIENT_REJECTED');
 check(v.error!=='redirect_uri_mismatch','OAUTH_REDIRECT_MISMATCH');
 check(r.ok&&typeof v.access_token==='string'&&v.access_token.length>10,'OAUTH_UNAVAILABLE');
 return v;
}
export async function exchangeCode(config,code,fetcher=fetch){
 validateConfig(config);check(typeof code==='string'&&code.length>10&&code.length<=4096,'CODE_INVALID');
 const v=await token(config,{grant_type:'authorization_code',code,redirect_uri:config.origin},fetcher);
 check(v.scope===DRIVE_SCOPE,'OAUTH_SCOPE_MISMATCH');
 check(typeof v.refresh_token==='string'&&v.refresh_token.length>10,'OAUTH_REFRESH_MISSING');
 // Do not return access token to the browser or store it.
 return {refreshToken:v.refresh_token,scope:v.scope};
}
export async function renewGrant(config,grant,fetcher=fetch){
 validateConfig(config);check(grant?.scope===DRIVE_SCOPE&&grant.uid===config.uid&&grant.workspace===config.workspace&&grant.ug===config.ug&&typeof grant.refreshToken==='string','CONSENT_INCOMPLETE');
 const v=await token(config,{grant_type:'refresh_token',refresh_token:grant.refreshToken},fetcher);
 check(!v.scope||v.scope===DRIVE_SCOPE,'CONSENT_INCOMPLETE');
 check(!v.refresh_token||v.refresh_token===grant.refreshToken,'ROTATION_REQUIRES_RECONNECT');
 return v.access_token;
}
export function secretStore({project,request}){
 check(/^[a-z][a-z0-9-]{5,62}$/.test(project),'CONFIG_PENDING');
 const base='https://secretmanager.googleapis.com/v1/projects/'+project+'/secrets/emprovex-backup-offline-grant';
 const validVersion=v=>typeof v==='string'&&/^\d+$/.test(v);
 return {
  async add(grant){
   const r=await request(base+':addVersion',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({payload:{data:Buffer.from(JSON.stringify(grant)).toString('base64')}})});
   check(r.ok,'SECRET_WRITE_FAILED');
   const n=(await r.json()).name;const version=typeof n==='string'&&n.startsWith('projects/')&&n.includes('/secrets/emprovex-backup-offline-grant/versions/')?n.split('/').at(-1):null;
   check(validVersion(version),'SECRET_WRITE_FAILED');return version;
  },
  async read(version){
   check(validVersion(version),'CONSENT_INCOMPLETE');
   const r=await request(base+'/versions/'+version+':access',{method:'GET'});
   check(r.ok,'SECRET_UNAVAILABLE');
   const v=(await r.json()).payload?.data;
   check(typeof v==='string'&&v.length<32000,'SECRET_INVALID');return JSON.parse(Buffer.from(v,'base64').toString('utf8'));
  }
 };
}
