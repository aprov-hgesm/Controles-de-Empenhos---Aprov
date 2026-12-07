import {test,expect} from '@playwright/test';
import {fixtureIdentity,signInFixture} from '../../scripts/prisma-w00-browser-fixture.mjs';
import {registerEmulatedBillingPortal} from './emulatedBillingPortal.mjs';
// The production legal route supports the loopback emulator. Do not intercept it with the external-sector-only mock.

const path = '/api/admin/consulta-drive';
for (const viewport of [{width:1440,height:1000},{width:390,height:844}]) {
  test('PRISMA W00 painel real Next dev + Auth Emulator '+viewport.width, async ({page,request},testInfo) => {
    test.setTimeout(120000);
    const identity = fixtureIdentity();
    const {idToken} = await signInFixture();
    const headers = {Authorization:'Bearer '+idToken};
    const list = await request.get(path,{headers,timeout:60000});
    expect(list.status()).toBe(200);
    const [item] = await list.json();
    expect(item.numero).toBe('001');
    expect((await request.get(path)).status()).toBe(401);
    const other = await signInFixture('sector-lifecycle@example.test');
    const denied = await request.get(path,{headers:{Authorization:'Bearer '+other.idToken}});
    expect(denied.status()).toBe(403);
    const payload = {acao:'confirmar',chave:item.chave,revisao:item.revisao,motivo:'Somente teste'};
    const confirmations = await Promise.all([request.post(path,{headers,data:payload}),request.post(path,{headers,data:payload})]);
    expect(confirmations.map(r=>r.status())).toEqual([409,409]);
    expect(await (await request.get(path,{headers})).json()).toEqual([item]);

    await page.setViewportSize(viewport);
    await registerEmulatedBillingPortal(page.context());
    // Use real authenticated legal API against the demo emulator, including founder scope.
    const legal=await request.get('/api/legal-acceptance?workspaceId='+identity.workspace,{headers});
    expect(legal.status(), 'Founder legal gate in emulator').toBe(200);
    if(!(await legal.json()).accepted){
      const accepted=await request.post('/api/legal-acceptance',{headers,data:{workspaceId:identity.workspace,confirm:true}});
      expect(accepted.status()).toBe(200);
      expect((await accepted.json()).accepted).toBe(true);
    }
    expect((await request.get('/api/legal-acceptance?workspaceId='+identity.workspace,{headers})).status()).toBe(200);
    await page.goto('/central-empenhos');
    await expect(page.getByTestId('sector-login-email')).toBeVisible({timeout:30000});
    await page.getByTestId('sector-login-email').fill(identity.email);
    await page.getByTestId('sector-login-password').fill(identity.password);
    await page.getByTestId('sector-login-submit').click();
    await expect(page.getByTestId('operational-active-content')).toBeVisible({timeout:45000});
    if(viewport.width<1024)await page.getByRole('button',{name:'Abrir menu principal'}).click();
    const navigation=page.getByTestId('nav-eleonor');
    await expect(navigation).toHaveText(/Integração ChatGPT/);
    await expect(navigation).toBeVisible();
    await navigation.click();
    await expect(page.getByTestId('chatgpt-integration-surface')).toBeVisible({timeout:30000});
    await expect(page.getByRole('heading',{name:'Integração ChatGPT',exact:true})).toBeVisible();
    await expect(page.getByTestId('operational-active-content')).toBeVisible();
    // Verify the canonical direct link too, without skipping the actual menu click above.
    await page.goto('/central-empenhos?tab=integracao-chatgpt',{waitUntil:'domcontentloaded'});
    await expect(page.getByTestId('chatgpt-integration-surface')).toBeVisible({timeout:30000});
    const note = page.getByRole('button',{name:/NF 001/});
    await expect(note).toBeVisible({timeout:30000});
    const search=page.getByLabel('Buscar nota, CNPJ ou empenho');
    await search.fill('NE-C');
    await expect(note).toBeVisible();
    await note.click();
    const detail=page.getByRole('region',{name:'Detalhe da nota'});
    await expect(detail.getByText('Unidade e preço divergentes.')).toBeVisible();
    await expect(detail.getByText('1 CX',{exact:true})).toBeVisible();
    await expect(detail.getByText('R$ 8,00',{exact:true})).toBeVisible();
    await expect(detail.getByText('Cadastro e baixa de saldo bloqueados')).toBeVisible();
    await expect(detail.getByRole('button',{name:'Confirmar cadastro'})).toBeDisabled();
    await expect(detail.getByRole('button',{name:'Registrar revisão manual'})).toBeDisabled();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth+1)).toBe(true);
    await page.screenshot({path:testInfo.outputPath('painel-'+viewport.width+'.png'),fullPage:true});
    await detail.getByLabel('Justificativa da decisão').fill('Revisão sintética W00 '+viewport.width);
    await detail.getByRole('button',{name:'Registrar revisão manual'}).click();
    await expect(page.getByText('Decisão registrada na fila.',{exact:true})).toBeVisible();
    await expect(detail.getByRole('button',{name:'Confirmar cadastro'})).toBeDisabled();
    const [updated]=await (await request.get(path,{headers})).json();
    expect(updated.revisao).toBe(item.revisao+1);
    expect(updated.estado).toBe('revisão manual');
  });
}
