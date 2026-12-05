import {test,expect} from '@playwright/test';
import {fixtureIdentity,signInFixture} from '../../scripts/prisma-w00-browser-fixture.mjs';
import {registerEmulatedBillingPortal} from './emulatedBillingPortal.mjs';
import {registerEmulatedLegalAcceptance} from './emulatedLegalAcceptance.mjs';
import {read,remove,supplier} from '../../scripts/prisma-fiscal-emulator-fixtures.mjs';
const path='/api/admin/consulta-drive',manualPath='/api/notas-fiscais/confirmar',pdfPath='/api/notas-fiscais/baixar-pdf';
const get=(value)=>'mapValue'in value?Object.fromEntries(Object.entries(value.mapValue.fields||{}).map(([k,v])=>[k,get(v)])):'arrayValue'in value?(value.arrayValue.values||[]).map(get):'integerValue'in value?Number(value.integerValue):'doubleValue'in value?value.doubleValue:'booleanValue'in value?value.booleanValue:'nullValue'in value?null:value.stringValue;
const decode=doc=>Object.fromEntries(Object.entries(doc.fields).map(([k,v])=>[k,get(v)]));
const queueId=n=>'00000000-0000-4000-8000-'+n.padStart(12,'0');
const key=n=>'nf_'+supplier+'_1_'+n;
async function setup(){
 const identity=fixtureIdentity(),founder=await signInFixture(),other=await signInFixture('sector-lifecycle@example.test');
 return {identity,scope:{uid:founder.localId,workspace:identity.workspace,ug:identity.ug},headers:{Authorization:'Bearer '+founder.idToken},other:{Authorization:'Bearer '+other.idToken}};
}
function input(q,number,label){return {channel:'manual',metadata:q.metadata,pdf:q.pdf,empenho:'2026NEPRISMA'+label,empenhoRevision:1};}
test('canais HTTP oficiais: concorrência, Rules antigas bloqueadas e download do registro',async({request})=>{
 test.setTimeout(120000);
 const s=await setup(),q=decode(await read(s.scope,'fiscalQueue',queueId('704')));
 const payload=input(q,'704','WEBRACE');
 const list=await request.get(path,{headers:s.headers,timeout:60000});expect(list.status()).toBe(200);
 const row=(await list.json()).find(r=>r.numero==='704');expect(row.confirmavel).toBe(true);
 const imp={acao:'confirmar',chave:row.chave,revisao:row.revisao,empenho:payload.empenho,empenhoRevision:1};
 const results=await Promise.all([request.post(manualPath,{headers:s.headers,data:payload}),request.post(path,{headers:s.headers,data:imp})]);
 expect(results.some(r=>r.status()===200)).toBe(true);
 expect(results.every(r=>[200,409].includes(r.status()))).toBe(true);
 const invoice=decode(await read(s.scope,'invoices',key('704')));
 expect(invoice.recordKey).toBe(key('704'));
 const empenho=decode(await read(s.scope,'empenhos',payload.empenho));expect(empenho.items[0].received).toBe(2);
 expect((await request.post(manualPath,{headers:s.headers,data:payload})).status()).toBe(200);
 const base='http://127.0.0.1:8080/v1/projects/demo-emprovex-security/databases/(default)/documents/workspaces/'+s.scope.workspace;
 const token=s.headers.Authorization;
 const legacy=await request.patch(base+'/invoices/nf_legacy_bypass',{headers:{Authorization:token},data:{fields:{id:{stringValue:'999'},empenhoId:{stringValue:payload.empenho}}}});
 expect(legacy.status()).toBe(403);
 const gateWrite=await request.patch(base+'/settings/fiscalReceiptV2',{headers:{Authorization:token},data:{fields:{enabled:{booleanValue:false}}}});expect(gateWrite.status()).toBe(403);
 const empWrite=await request.patch(base+'/empenhos/'+payload.empenho+'?updateMask.fieldPaths=items&updateMask.fieldPaths=revision&updateMask.fieldPaths=updatedBy',{headers:{Authorization:token},data:{fields:{items:{arrayValue:{values:[]}},revision:{integerValue:'3'},updatedBy:{stringValue:s.scope.uid}}}});expect(empWrite.status()).toBe(403);
 await remove(s.scope,'fiscalQueue',queueId('704'));
 const dl=await request.post(pdfPath,{headers:s.headers,data:{recordKey:key('704')}});expect(dl.status()).toBe(200);expect(dl.headers()['cache-control']).toBe('private, no-store');expect((await dl.body()).subarray(0,5).toString()).toBe('%PDF-');
 expect((await request.post(pdfPath,{headers:s.other,data:{recordKey:key('704')}})).status()).toBe(403);
 expect((await request.post(pdfPath,{data:{recordKey:key('704')}})).status()).toBe(401);
 expect((await request.post(manualPath,{headers:s.other,data:payload})).status()).toBe(403);
});
for(const [viewport,number,label] of [[{width:1440,height:1000},'702','WEBIMPORT'],[{width:390,height:844},'703','WEBMOBILE']]){
 test('W05 Firestore e PDF retido '+viewport.width,async({page,request},testInfo)=>{
  test.setTimeout(120000);
  const s=await setup();
  await page.setViewportSize(viewport);
  await registerEmulatedBillingPortal(page.context());await registerEmulatedLegalAcceptance(page.context());
  await page.goto('/central-empenhos');
  await expect(page.getByTestId('sector-login-email')).toBeVisible({timeout:30000});
  await page.getByTestId('sector-login-email').fill(s.identity.email);
  await page.getByTestId('sector-login-password').fill(s.identity.password);
  await page.getByTestId('sector-login-submit').click();
  await page.waitForTimeout(2500);
  await page.goto('/admin/consulta-drive',{waitUntil:'domcontentloaded'});
  const note=page.getByRole('button',{name:new RegExp('NF '+number)});
  await expect(note).toBeVisible({timeout:30000});await note.click();
  const detail=page.getByRole('region',{name:'Detalhe da nota'});
  await expect(detail.getByRole('button',{name:'Baixar PDF'})).toBeVisible();
  await expect(detail.getByRole('button',{name:'Baixar XML'})).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
  await page.screenshot({path:testInfo.outputPath('fiscal-'+viewport.width+'-queue.png'),fullPage:true});
  page.once('dialog',d=>d.accept());
  await detail.getByRole('button',{name:'Confirmar cadastro'}).click();
  await expect(page.getByText('Nota Fiscal registrada com PDF.',{exact:true})).toBeVisible({timeout:30000});
  const doc=decode(await read(s.scope,'invoices',key(number)));expect(doc.notaFiscalPdf.storage.sha256).toMatch(/^[a-f0-9]{64}$/);
  await remove(s.scope,'fiscalQueue',queueId(number));
  const dl=await request.post(pdfPath,{headers:s.headers,data:{recordKey:key(number)}});expect(dl.status()).toBe(200);
  const bytes=await dl.body();expect(bytes.subarray(0,5).toString()).toBe('%PDF-');
  await page.screenshot({path:testInfo.outputPath('fiscal-'+viewport.width+'-registered.png'),fullPage:true});
 });
}
