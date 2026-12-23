import {test,expect} from '@playwright/test';
const time=1798032000000,code='a'.repeat(64),legacyCode='d'.repeat(64);
for(const width of [390,1280])test('receipt screens are responsive and public code does not require login · '+width,async({page})=>{
 await page.setViewportSize({width,height:900});
 await page.route('**/api/comissoes-recebimento',async route=>{
  const request=route.request(),body=request.postDataJSON();
  if(body.action==='verify-public'){
   expect(request.headers().authorization).toBeUndefined();
   expect([code,legacyCode]).toContain(body.code);
   expect(body).toEqual({action:'verify-public',code:body.code});
   await route.fulfill({json:{code:body.code,version:1,termHash:'b'.repeat(64),name:'Membro de demonstração',role:'Presidente',time,method:body.code===legacyCode?'Google + WebAuthn (Passkey)':'Google autenticado + declaração de concordância',outcome:'confirmed',synthetic:true,superseded:false,revoked:false,govStatus:'archived',archiveHash:'c'.repeat(64)}});
  }else if(body.action==='admin-list'){
   await route.fulfill({json:{batches:[{id:'fixture',version:1,createdAt:time,synthetic:true,documents:[{termId:'a',snapshot:{nf:'TESTE',ne:'TESTE',supplier:'Fornecedor fictício'}}],members:[{memberId:'1',name:'Membro de demonstração',role:'Presidente',time,govStatus:'archived',declarationReady:true}],pdfStatus:'ready'}],emails:['fixture@example.invalid'],designatedEnabled:false}});
  }else if(body.action==='report-list')await route.fulfill({json:[]});
  else throw Error('Unexpected call '+body.action);
 });
 await page.goto('/dev/receipt-v05-preview');
 await expect(page.getByText('Declaração assinada arquivada',{exact:true})).toBeVisible();
 await expect(page.getByText('VALIDAR ITI',{exact:true})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Criar remessa fictícia'})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
 await page.goto('/assinar-recebimentos?ui=20261223v09#verify='+code);
 await expect(page.getByTestId('public-receipt-verification')).toBeVisible();
 await expect(page.getByText('Membro de demonstração',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Entrar com Google'})).toHaveCount(0);
 await expect(page.getByText('Homologação sem efeito oficial',{exact:true})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
 await expect(page.getByRole('button',{name:'Verificar'})).toBeEnabled();
 expect(await page.getByRole('button',{name:'Verificar'}).evaluate(el=>getComputedStyle(el).cursor)).toBe('pointer');
 // Existing PDFs with the original URL must work anonymously as well after the HTML no-store fix.
 await expect(page.getByText('Google autenticado + declaração de concordância',{exact:true})).toBeVisible();
 await page.goto('/assinar-recebimentos#verify='+legacyCode);
 await expect(page.getByTestId('public-receipt-verification')).toBeVisible();
 await expect(page.getByRole('button',{name:'Entrar com Google'})).toHaveCount(0);
 await expect(page.getByText('Google + WebAuthn (Passkey)',{exact:true})).toBeVisible();
});
