import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

export function fixtureIdentity() {
  const project = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT;
  assert.equal(project, 'demo-emprovex-security', 'PRISMA browser requires demo project');
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8080');
  assert.match(process.env.FIREBASE_AUTH_EMULATOR_HOST || '', /^(127\.0\.0\.1|localhost):9099$/);
  assert.equal(process.env.PRISMA_W00_BROWSER, '1');
  const source = readFileSync(new URL('../lib/hgesmWorkspace.ts', import.meta.url), 'utf8');
  return {
    email: source.match(/HGESM_SECTOR_EMAIL = normalizePlatformEmail\('([^']+)'\)/)[1],
    workspace: source.match(/HGESM_WORKSPACE_ID = normalizeWorkspaceId\('([^']+)'\)/)[1],
    ug: source.match(/HGESM_UG = '(\d+)'/)[1],
    password: 'Emprovex-Teste!2026', // senha já utilizada pelas contas fictícias do emulador
  };
}
export async function signInFixture(email) {
  const identity = fixtureIdentity();
  const response = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key', {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({email:email || identity.email,password:identity.password,returnSecureToken:true}),
  });
  assert.equal(response.status, 200, 'Conta de teste não provisionada no Auth Emulator');
  const result = await response.json();
  assert.ok(result.localId && result.idToken, 'Identidade sintética incompleta');
  return result;
}
export async function prismaFixtureEnv() {
  const identity = fixtureIdentity();
  const {localId} = await signInFixture();
  const common={PRISMA_PAINEL_ATIVO:'1',PRISMA_FUNDADOR_UID:localId,PRISMA_WORKSPACE:identity.workspace,PRISMA_UG:identity.ug};
  if(process.env.PRISMA_W00_FISCAL_BROWSER==='1'){
    const {gate,scenario}=await import('./prisma-fiscal-emulator-fixtures.mjs');
    const scope={uid:localId,workspace:identity.workspace,ug:identity.ug};
    await gate(scope);
    for(const [number,label] of [['701','WEBMANUAL'],['702','WEBIMPORT'],['703','WEBMOBILE'],['704','WEBRACE']])await scenario(scope,number,label,{queue:number!=='701',staging:number!=='701'});
    return {...common,PRISMA_PAINEL_FIXTURE:'0',PRISMA_FISCAL_EMULATOR:'1',PRISMA_FISCAL_CONFIRMATION:'1'};
  }
  return {...common,PRISMA_PAINEL_FIXTURE:'1'};
}
