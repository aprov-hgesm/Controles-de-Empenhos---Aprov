import {test,expect} from '@playwright/test';
import {fixtureIdentity,signInFixture} from '../../scripts/prisma-w00-browser-fixture.mjs';
import {registerEmulatedBillingPortal} from './emulatedBillingPortal.mjs';
const statusPath='/api/admin/consulta-drive/consolidado-status';
const title='Autorizar consolidado diário às 22h';

test('server checks real emulator identity and exposes no link or write method',async({request})=>{
 const founder=await signInFixture(),other=await signInFixture('sector-lifecycle@example.test');
 const headers={Authorization:'Bearer '+founder.idToken};
 const response=await request.get(statusPath,{headers});
 expect(response.status()).toBe(200);expect(response.headers()['cache-control']).toBe('private, no-store');
 expect(await response.json()).toEqual({available:true,state:'configuration-pending',scheduleEnabled:false,lastConfirmedPublication:null});
 expect((await request.get(statusPath,{headers:{Authorization:'Bearer '+other.idToken}})).status()).toBe(403);
 expect((await request.get(statusPath)).status()).toBe(401);
 expect((await request.post(statusPath,{headers,data:{enabled:true}})).status()).toBe(405);
});
async function login(page,email,password){
 await registerEmulatedBillingPortal(page.context());
 await page.goto('/central-empenhos');
 await expect(page.getByTestId('sector-login-email')).toBeVisible({timeout:30000});
 await page.getByTestId('sector-login-email').fill(email);
 await page.getByTestId('sector-login-password').fill(password);
 await page.getByTestId('sector-login-submit').click();
 const legal=page.getByRole('heading',{name:'Termos e Privacidade'});
 const drive=page.locator('button[aria-controls="emprovex-drive-panel"]');
 await expect(legal.or(drive).first()).toBeVisible({timeout:45000});
 if(await legal.isVisible().catch(()=>false)){
  await page.getByRole('checkbox',{name:'Li e aceito os Termos de Serviço e a Política de Privacidade.'}).check();
  await page.getByRole('button',{name:'Aceitar e continuar'}).click();
 }
 await expect(drive).toBeVisible({timeout:30000});
 await drive.click();
 const panel=page.getByRole('dialog',{name:'Google Drive do setor'});
 await expect(panel).toBeVisible();
 return panel;
}
for(const width of [1440,390]){
 test('founder sees disabled pending action in existing Drive panel '+width,async({page},info)=>{
  test.setTimeout(120000);await page.setViewportSize({width,height:900});
  const id=fixtureIdentity(),panel=await login(page,id.email,id.password);
  const section=panel.getByTestId('daily-consolidated-drive');
  await expect(section.getByText('Configuração pendente',{exact:true})).toBeVisible({timeout:30000});
  await expect(section.getByRole('button',{name:title})).toBeDisabled();
  await expect(section.locator('a')).toHaveCount(0);
  await expect(section.getByText(/Agendamento: desativado/)).toBeVisible();
  await expect(panel.getByRole('button',{name:/Ativar Google Drive|Reconectar Drive|Desconectar sessão/})).toBeVisible();
  await page.screenshot({path:info.outputPath('fiscal-consolidado-'+width+'.png'),fullPage:true});
 });
}
test('other sector does not see action or request founder status',async({page})=>{
 test.setTimeout(120000);
 let requests=0;page.on('request',r=>{if(r.url().includes(statusPath))requests++;});
 const id=fixtureIdentity(),panel=await login(page,'sector-lifecycle@example.test',id.password);
 await expect(panel.getByRole('button',{name:/Ativar Google Drive|Reconectar Drive|Desconectar sessão/})).toBeVisible();
 await expect(panel.getByRole('button',{name:title})).toHaveCount(0);
 await expect(panel.getByTestId('daily-consolidated-drive')).toHaveCount(0);
 expect(requests).toBe(0);
});

const startUrl='https://emprovex-drive-homolog-consent-123.southamerica-east1.run.app/consent/start';
for(const width of [1440,390]){
 test('ready founder opens exact protected consent and rechecks server on return '+width,async({page,context})=>{
  test.setTimeout(120000);await page.setViewportSize({width,height:900});
  let state='authorization-pending',requests=0;
  // The real server route first validates the Firebase session; only the external IAP
  // readiness response is simulated for browser acceptance. No real Google login.
  await page.route('**'+statusPath,async route=>{
   const real=await route.fetch();if(!real.ok())return route.fulfill({response:real});
   requests++;
   await route.fulfill({response:real,json:{available:true,state,scope:'homologacao',oauthMode:'testing',scheduleEnabled:false,lastConfirmedPublication:null,...(state!=='authorized'?{consentUrl:startUrl}:{})}});
  });
  await context.route(startUrl,route=>route.fulfill({status:200,contentType:'text/plain',body:'Synthetic IAP consent endpoint'}));
  const id=fixtureIdentity(),panel=await login(page,id.email,id.password);
  const section=panel.getByTestId('daily-consolidated-drive'),action=section.getByRole('button',{name:title});
  await expect(section.getByText('Autorização pendente',{exact:true})).toBeVisible({timeout:30000});await expect(action).toBeEnabled();
  const opened=context.waitForEvent('page');await action.click();const consent=await opened;
  await consent.waitForURL(startUrl);expect(consent.url()).toBe(startUrl);
  const before=requests;state='authorized';await consent.close();await page.bringToFront();
  await section.getByRole('button',{name:'Verificar autorização'}).click();
  await expect(section.getByText('Autorizada',{exact:true})).toBeVisible({timeout:30000});expect(requests).toBeGreaterThan(before);
  await expect(action).toHaveCount(0);await expect(section.getByText(/Agendamento: desativado/)).toBeVisible();
  state='needs-reconnect';await section.getByRole('button',{name:'Verificar autorização'}).click();
  await expect(section.getByText('Precisa reconectar',{exact:true})).toBeVisible();await expect(action).toBeEnabled();
  await expect(panel.getByRole('button',{name:/Ativar Google Drive|Reconectar Drive|Desconectar sessão/})).toBeVisible();
 });
}

test('founder real-mode UI sends only manual request ID and retries it after failure',async({page})=>{
 test.setTimeout(120000);await page.setViewportSize({width:390,height:900});
 const ids=[];
 await page.route('**'+statusPath,async route=>{
  const real=await route.fetch();if(!real.ok())return route.fulfill({response:real});
  await route.fulfill({response:real,json:{available:true,state:'authorized',scope:'aprov',oauthMode:'production',manualEnabled:true,scheduleEnabled:false,lastConfirmedPublication:null}});
 });
 await page.route('**/api/admin/consulta-drive/consolidado-manual',async route=>{
  const data=route.request().postDataJSON();
  expect(Object.keys(data)).toEqual(['requestId']);expect(route.request().method()).toBe('POST');
  ids.push(data.requestId);
  if(ids.length===1)return route.fulfill({status:503,json:{error:'PUBLICACAO_NAO_CONFIRMADA'}});
  return route.fulfill({status:200,json:{status:'PUBLICADO',requestId:data.requestId,referenceDate:'2026-06-01',asOf:'2026-06-01T21:23:45Z',scheduleEnabled:false}});
 });
 const id=fixtureIdentity(),panel=await login(page,id.email,id.password);
 const section=panel.getByTestId('daily-consolidated-drive');
 await expect(section.getByText('Autorizada',{exact:true})).toBeVisible({timeout:30000});
 await section.getByRole('button',{name:'Gerar consolidado agora'}).click();
 await expect(section.getByRole('alert')).toContainText('Publicação não confirmada');
 await section.getByRole('button',{name:'Verificar / repetir solicitação'}).click();
 await expect(section.getByText(/Publicado e relido/)).toBeVisible();
 expect(ids.length).toBe(2);expect(ids[0]).toBe(ids[1]);
 await expect(section.getByText(/Agendamento: desativado/)).toBeVisible();
});
