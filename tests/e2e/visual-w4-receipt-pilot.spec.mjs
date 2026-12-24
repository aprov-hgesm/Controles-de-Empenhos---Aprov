import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
const time=1798032000000,code='a'.repeat(64),legacyCode='d'.repeat(64),pendingCode='e'.repeat(64),revokedCode='f'.repeat(64),supersededCode='1'.repeat(64);
const mockPdf=Buffer.from('%PDF-1.7\nmock immutable declaration bytes\n%%EOF');
for(const width of [390,1280])test('receipt screens are responsive and public code does not require login · '+width,async({page})=>{
 await page.setViewportSize({width,height:900});
 await page.route('**/api/comissoes-recebimento',async route=>{
  const request=route.request(),body=request.postDataJSON();
  if(body.action==='verify-public'){
   expect(request.headers().authorization).toBeUndefined();
   expect([code,legacyCode,pendingCode,revokedCode,supersededCode]).toContain(body.code);
   expect(body).toEqual({action:'verify-public',code:body.code});
   await route.fulfill({json:{code:body.code,version:1,termHash:'b'.repeat(64),name:'Membro de demonstração',role:'Presidente',time,method:body.code===legacyCode?'Google + WebAuthn (Passkey)':'Assinatura eletrônica por conta Google verificada',outcome:'confirmed',synthetic:true,superseded:body.code===supersededCode,revoked:body.code===revokedCode,govStatus:[pendingCode,revokedCode].includes(body.code)?'pending':'archived',archiveHash:[pendingCode,revokedCode].includes(body.code)?null:'c'.repeat(64)}});
  }else if(body.action==='verify-public-declaration'){
   expect(request.headers().authorization).toBeUndefined();
   expect(body).toEqual({action:'verify-public-declaration',code});
   await route.fulfill({status:200,body:mockPdf,contentType:'application/pdf',headers:{'Cache-Control':'private, no-store','Content-Disposition':'inline; filename="Declaracao_Gov_br_assinada.pdf"'}});
  }else if(body.action==='admin-list'){
   await route.fulfill({json:{batches:[{id:'fixture',version:1,createdAt:time,synthetic:true,documents:[{termId:'a',snapshot:{nf:'TESTE',ne:'TESTE',supplier:'Fornecedor fictício'}}],members:[{memberId:'1',name:'Membro de demonstração',role:'Presidente',time,govStatus:'archived',declarationReady:true}],pdfStatus:'ready'}],emails:['fixture@example.invalid'],designatedEnabled:false}});
  }else if(body.action==='report-list')await route.fulfill({json:[]});
  else if(body.action==='create')await route.fulfill({status:409,json:{erro:'NF 3072 · NE 2026NE139 — PDF da NF: Documento privado indisponível.'}});
  else throw Error('Unexpected call '+body.action);
 });
 await page.goto('/dev/receipt-v05-preview');
 await expect(page.getByRole('button',{name:/Ativas/})).toHaveAttribute('aria-pressed','true');
 await expect(page.getByText('Nenhuma remessa ativa. As NFs elegíveis estão disponíveis para uma nova remessa.',{exact:true})).toBeVisible();
 await expect(page.getByText('Declaração assinada arquivada',{exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:/Testes fictícios/}).click();
 await expect(page.getByText('Declaração assinada arquivada',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Excluir teste fictício'})).toBeVisible();
 await expect(page.getByText('VALIDAR ITI',{exact:true})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Criar remessa fictícia'})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
 // Trigger a preparation error and verify the shared floating alert stays visible without scrolling.
 await page.getByRole('button',{name:'Criar remessa fictícia'}).click();
 const alert=page.locator('[data-toast-type="error"]');
 await expect(alert).toContainText('NF 3072 · NE 2026NE139');
 await expect(alert).toBeInViewport();
 await page.waitForTimeout(4100);
 await expect(alert).toBeVisible();
 await expect(alert).toHaveCount(0,{timeout:2500});
 await page.goto('/assinar-recebimentos?ui=20261223v09#verify='+code);
 await expect(page.getByTestId('public-receipt-verification')).toBeVisible();
 await expect(page.getByText('Membro de demonstração',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Entrar com Google'})).toHaveCount(0);
 await expect(page.getByText('Homologação sem efeito oficial',{exact:true})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
 await expect(page.getByRole('button',{name:'Verificar'})).toBeEnabled();
 await expect(page.getByRole('button',{name:'Visualizar declaração assinada'})).toBeVisible();
 const downloadPromise=page.waitForEvent('download');
 await page.getByRole('button',{name:'Baixar declaração assinada'}).click();
 const download=await downloadPromise;
 expect(download.suggestedFilename()).toBe('Declaracao_Gov_br_assinada.pdf');
 expect(await readFile(await download.path())).toEqual(mockPdf);
 expect(await page.getByRole('button',{name:'Verificar'}).evaluate(el=>getComputedStyle(el).cursor)).toBe('pointer');
 // Existing PDFs with the original URL must work anonymously as well after the HTML no-store fix.
 await expect(page.getByText('Assinatura eletrônica por conta Google verificada',{exact:true})).toBeVisible();
 await page.goto('/assinar-recebimentos#verify='+legacyCode);
 await expect(page.getByTestId('public-receipt-verification')).toBeVisible();
 await expect(page.getByRole('button',{name:'Entrar com Google'})).toHaveCount(0);
 await expect(page.getByText('Google + WebAuthn (Passkey)',{exact:true})).toBeVisible();
 for(const unavailable of [pendingCode,revokedCode,supersededCode]){
  await page.goto('/assinar-recebimentos#verify='+unavailable);
  await expect(page.getByTestId('public-receipt-verification')).toBeVisible();
  await expect(page.getByRole('button',{name:'Visualizar declaração assinada'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Baixar declaração assinada'})).toHaveCount(0);
 }
});
