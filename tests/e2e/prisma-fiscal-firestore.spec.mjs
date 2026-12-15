import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {jsPDF} from 'jspdf';
import {fixtureIdentity,signInFixture} from '../../scripts/prisma-w00-browser-fixture.mjs';
import {registerEmulatedBillingPortal} from './emulatedBillingPortal.mjs';
import {read,remove,supplier,recipient,metadata,scenario,seed} from '../../scripts/prisma-fiscal-emulator-fixtures.mjs';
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
for(const [viewport,number,origin] of [[{width:1440,height:1000},'702','Chat'],[{width:390,height:844},'703','Gmail']]){
 test('W05/Danuzio 5: cadastro, origem '+origin+' e PDF original em '+viewport.width,async({page,request},testInfo)=>{
  test.setTimeout(120000);
  const s=await setup(), qid=queueId(number);
  const prepared=decode(await read(s.scope,'fiscalQueue',qid));
  await seed(s.scope,'fiscalQueue',qid,{...prepared,inputProvider:'drive-private-package',origin:origin.toLowerCase()+'-pdf'});
  const original=decode(await read(s.scope,'fiscalTestPdf',prepared.pdf.storage.objectKey));
  const originalBytes=Buffer.from(original.base64,'base64');
  await page.setViewportSize(viewport);
  await registerEmulatedBillingPortal(page.context()); // legal endpoint real, with the existing local emulator guard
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
  expect(doc.fiscalOrigin).toBe(origin.toLowerCase());
  await remove(s.scope,'fiscalQueue',qid);
  const dl=await request.post(pdfPath,{headers:s.headers,data:{recordKey:key(number)}});expect(dl.status()).toBe(200);
  const bytes=await dl.body();expect(bytes).toEqual(originalBytes);
  await openRegistered(page,number);
  const card=page.getByTestId('invoice-record-'+key(number));
  await expect(card).toBeVisible();
  await expect(card.getByTestId('nf-origem-integracao')).toContainText('Origem: '+origin+' · Cadastrada em');
  await expect(card.getByRole('paragraph').filter({hasText:/^R\$\s*10,00$/})).toBeVisible();
  await expect(card.getByTitle('Editar Nota Fiscal')).toBeVisible();
  await expect(card.getByRole('button',{name:'Confirmar cadastro',exact:true})).toHaveCount(0);
  const download=page.waitForEvent('download');
  await page.getByTestId('invoice-record-'+key(number)).getByRole('button',{name:'Baixar PDF',exact:true}).click();
  const file=await download;expect(file.suggestedFilename()).toMatch(/\.pdf$/);
  expect(await readFile(await file.path())).toEqual(originalBytes);
  await page.screenshot({path:testInfo.outputPath('fiscal-'+viewport.width+'-registered.png'),fullPage:true});
 });
}

async function openInvoices(page){
 const legal=page.getByRole('heading',{name:'Termos e Privacidade'});
 const viewport=page.viewportSize();
 const nav=page.getByRole('navigation',{name:viewport.width<1024?'Navegação rápida':'Navegação principal'}).getByRole('button',{name:'Notas Fiscais',exact:true});
 await expect(nav.or(legal).first()).toBeVisible({timeout:30000});
 if(await legal.isVisible().catch(()=>false)){
  await page.getByRole('checkbox',{name:'Li e aceito os Termos de Serviço e a Política de Privacidade.'}).check();
  await page.getByRole('button',{name:'Aceitar e continuar'}).click();
 }
 await nav.click();
 await expect(page.getByTestId('invoices-surface')).toBeVisible({timeout:30000});
}
async function openRegistered(page,number){
 await page.goto('/central-empenhos',{waitUntil:'domcontentloaded'});
 await openInvoices(page);
 await page.getByPlaceholder('Buscar Nota Fiscal por nº, fornecedor ou empenho...').fill(number);
}
test('formulário manual oficial, série opcional e PDF não obrigatório',async({page},testInfo)=>{
 test.setTimeout(120000);
 const s=await setup();
 await page.setViewportSize({width:1440,height:1000});
 await registerEmulatedBillingPortal(page.context()); // legal endpoint real, with the existing local emulator guard
 await page.goto('/central-empenhos');
 await expect(page.getByTestId('sector-login-email')).toBeVisible({timeout:30000});
 await page.getByTestId('sector-login-email').fill(s.identity.email);
 await page.getByTestId('sector-login-password').fill(s.identity.password);
 await page.getByTestId('sector-login-submit').click();
 await openInvoices(page);
 await page.getByRole('button',{name:'Cadastrar Nova Nota Fiscal'}).click();
 await page.getByTestId('nf-empenho-picker').getByRole('button').click();
 await page.getByRole('combobox',{name:'Buscar Nota de Empenho'}).fill('2026NEPRISMAWEBMANUAL');
 await page.getByRole('option',{name:/2026NEPRISMAWEBMANUAL/}).click();
 await page.getByPlaceholder('Ex: 102938').fill('701');
 await page.getByLabel('Data de Emissão da NF').fill('2026-01-01');
 await expect(page.getByLabel('CNPJ do emitente',{exact:true})).toHaveCount(0);
 await expect(page.getByLabel('CNPJ do destinatário',{exact:true})).toHaveCount(0);
 await expect(page.getByLabel('Total do DANFE (R$)',{exact:true})).toHaveCount(0);
 await expect(page.getByRole('checkbox',{name:/Cadastro com série verificada/})).toHaveCount(0);
 await expect(page.getByLabel('Série da NF-e (opcional)')).toHaveValue('');
 await page.getByLabel('Série da NF-e (opcional)').fill('1');
 await page.getByPlaceholder('0',{exact:true}).fill('2');
 await page.screenshot({path:testInfo.outputPath('fiscal-manual-form.png'),fullPage:true});
 await page.getByRole('button',{name:'Salvar Recebimento'}).click();
 await expect(page.getByText('Recebimento da NF nº 701 salvo com sucesso!',{exact:true})).toBeVisible({timeout:30000});
 const manualKey='nf_'+supplier+'_701';
 const invoice=decode(await read(s.scope,'invoices',manualKey));
 expect(invoice.fiscalSeries).toBe('1');
 expect(invoice.fiscalSeriesVerified).toBe(false);
 expect(invoice.notaFiscalPdf).toBeUndefined();
 expect(invoice.totalValue).toBe(10);
 const registered=page.getByTestId('invoice-record-'+manualKey);
 await page.getByPlaceholder('Buscar Nota Fiscal por nº, fornecedor ou empenho...').fill('701');
 await expect(registered).toBeVisible({timeout:30000});
 await page.screenshot({path:testInfo.outputPath('fiscal-manual-registered.png'),fullPage:true});
});


for(const [origin,number,label,available,qty] of [['chat-pdf','900001','CHATINPUT',100,20],['gmail-pdf','900002','GMAILINPUT',50,10]]){
 test('private input '+origin+' -> queue -> human browser confirmation -> original PDF',async({page,request},testInfo)=>{
  test.setTimeout(120000);
  const s=await setup(),source=await scenario(s.scope,number,label,{available,qty:String(qty),price:'5',total:(qty*5).toFixed(2),queue:false,staging:false});
  const fileId='private-'+number,entryPath=path+'/entrada-privada';
  // The folder contains only generated bytes, no extracted metadata and no NE link.
  await seed(s.scope,'fiscalTestPdf',fileId,{base64:source.bytes.toString('base64'),metadata:{
    id:fileId,name:'danfe-'+number+'.pdf',mimeType:'application/pdf',trashed:false,size:String(source.bytes.length),parents:['prisma-private-input-demo'],
    workspace:s.scope.workspace,ug:s.scope.ug,origin,permissions:[{type:'user',role:'owner'}]}});
  expect((await request.post(entryPath,{headers:s.other,data:{fileId}})).status()).toBe(403);
  const intake=await request.post(entryPath,{headers:s.headers,data:{fileId}});expect(intake.status()).toBe(200);
  const first=await intake.json();expect(first.state).toBe('recebida');
  const raw=decode(await read(s.scope,'fiscalQueue',first.id));expect(raw.draft).toBe(true);expect(raw.metadata.reviewed).toBe(false);expect(raw.pdf).toBeUndefined();
  expect(await read(s.scope,'invoices',source.key)).toBeNull();
  expect(decode(await read(s.scope,'empenhos',source.empenho)).items[0].received).toBe(0);
  const list=await request.get(path,{headers:s.headers});expect(list.status()).toBe(200);
  const row=(await list.json()).find(r=>r.chave===first.id);expect(row.origem).toBe(origin);expect(row.confirmavel).toBe(true);
  expect([...new Set(row.candidatos.filter(c=>c.situacao==='compativel').map(c=>c.empenho))]).toEqual([source.empenho]);
  const evidence=await request.get(path+'?formato=danfe&chave='+first.id,{headers:s.headers});expect(evidence.status()).toBe(200);expect(await evidence.body()).toEqual(source.bytes);
  await page.setViewportSize({width:1440,height:1000});
  await registerEmulatedBillingPortal(page.context());await page.goto('/central-empenhos');
  await expect(page.getByTestId('sector-login-email')).toBeVisible({timeout:30000});
  await page.getByTestId('sector-login-email').fill(s.identity.email);
  await page.getByTestId('sector-login-password').fill(s.identity.password);
  await page.getByTestId('sector-login-submit').click();await page.waitForTimeout(2500);
  await page.goto('/admin/consulta-drive',{waitUntil:'domcontentloaded'});
  const note=page.getByRole('button',{name:new RegExp('NF '+number)});
  await expect(note).toBeVisible({timeout:30000});await note.click();
  const detail=page.getByRole('region',{name:'Detalhe da nota'});
  await expect(detail.getByRole('button',{name:'Confirmar cadastro'})).toBeEnabled();
  await page.screenshot({path:testInfo.outputPath('fiscal-intake-'+origin+'-before.png'),fullPage:true});
  page.once('dialog',d=>d.accept());await detail.getByRole('button',{name:'Confirmar cadastro'}).click();
  await expect(page.getByText('Nota Fiscal registrada com PDF.',{exact:true})).toBeVisible({timeout:30000});
  const after=decode(await read(s.scope,'empenhos',source.empenho));expect(after.items[0].quantity-after.items[0].received).toBe(available-qty);
  const invoice=decode(await read(s.scope,'invoices',source.key));expect(invoice.notaFiscalPdf.storage.sha256).toBe(source.pdf.storage.sha256);
  const replay=await request.post(entryPath,{headers:s.headers,data:{fileId}});expect(replay.status()).toBe(200);expect((await replay.json()).duplicate).toBe(true);
  expect(decode(await read(s.scope,'empenhos',source.empenho)).items[0].received).toBe(qty);
  await remove(s.scope,'fiscalQueue',first.id);
  const replayAfter=await request.post(entryPath,{headers:s.headers,data:{fileId}});expect(replayAfter.status()).toBe(200);expect((await replayAfter.json()).state).toBe('existente');
  const dl=await request.post(pdfPath,{headers:s.headers,data:{recordKey:source.key}});expect(dl.status()).toBe(200);expect(await dl.body()).toEqual(source.bytes);
  await openRegistered(page,number);
  const registered=page.getByTestId('invoice-record-'+source.key);await expect(registered).toBeVisible();
  const event=page.waitForEvent('download');await registered.getByRole('button',{name:'Baixar PDF',exact:true}).click();
  const downloaded=await event;expect(downloaded.suggestedFilename()).toMatch(/\.pdf$/);
  expect(await readFile(await downloaded.path())).toEqual(source.bytes);
  await page.screenshot({path:testInfo.outputPath('fiscal-intake-'+origin+'-registered.png'),fullPage:true});
 });
}
test('excluir pendência pelo navegador, reenviar PDF e bloquear revisão antiga',async({page,request},testInfo)=>{
 test.setTimeout(120000);
 const s=await setup(),source=await scenario(s.scope,'900005','DISCARDWEB',{queue:false,staging:false,available:10});
 const fileId='private-discard-900005',entryPath=path+'/entrada-privada';
 await seed(s.scope,'fiscalTestPdf',fileId,{base64:source.bytes.toString('base64'),metadata:{id:fileId,name:'danfe-900005.pdf',mimeType:'application/pdf',trashed:false,size:String(source.bytes.length),parents:['prisma-private-input-demo'],workspace:s.scope.workspace,ug:s.scope.ug,origin:'chat-pdf',permissions:[{type:'user',role:'owner'}]}});
 const intake=await request.post(entryPath,{headers:s.headers,data:{fileId}});expect(intake.status()).toBe(200);
 const first=await intake.json(),before=decode(await read(s.scope,'fiscalQueue',first.id));
 const action={acao:'excluir',chave:first.id,revisao:before.revision};
 expect((await request.post(path,{headers:s.other,data:action})).status()).toBe(403);
 await page.setViewportSize({width:1440,height:1000});await registerEmulatedBillingPortal(page.context());await page.goto('/central-empenhos');
 await expect(page.getByTestId('sector-login-email')).toBeVisible({timeout:30000});
 await page.getByTestId('sector-login-email').fill(s.identity.email);await page.getByTestId('sector-login-password').fill(s.identity.password);
 await page.getByTestId('sector-login-submit').click();await page.waitForTimeout(2500);
 await page.goto('/admin/consulta-drive',{waitUntil:'domcontentloaded'});
 const note=page.getByRole('button',{name:/NF 900005/});
 await expect(note).toBeVisible({timeout:30000});await note.click();
 const removeButton=page.getByRole('button',{name:'Excluir pendência',exact:true});
 await expect(removeButton).toBeEnabled();
 await page.screenshot({path:testInfo.outputPath('fiscal-pending-discard.png'),fullPage:true});
 page.once('dialog',d=>d.accept());await removeButton.click();
 await expect(page.getByText('Pendência excluída. Você pode cadastrar a NF novamente. Nenhum saldo foi alterado.',{exact:true})).toBeVisible({timeout:30000});
 await expect(note).toHaveCount(0);
 expect(await read(s.scope,'fiscalQueue',first.id)).toBeNull();
 expect(await read(s.scope,'invoices',source.key)).toBeNull();
 expect(decode(await read(s.scope,'empenhos',source.empenho)).items[0].received).toBe(0);
 expect(await read(s.scope,'fiscalTestPdf',fileId)).not.toBeNull();
 const repeat=await request.post(entryPath,{headers:s.headers,data:{fileId}});expect(repeat.status()).toBe(200);expect((await repeat.json()).duplicate).toBe(false);
 const recreated=decode(await read(s.scope,'fiscalQueue',first.id));expect(recreated.revision).toBeGreaterThan(before.revision);
 expect((await request.post(path,{headers:s.headers,data:action})).status()).toBe(409);
 expect(decode(await read(s.scope,'fiscalQueue',first.id)).revision).toBe(recreated.revision);
});
test('independent lookup returns original NE and NF, not generated reports',async({request})=>{
 const s=await setup(),source=await scenario(s.scope,'900003','DOCUMENTLOOKUP',{queue:false,staging:false});
 const ne=new jsPDF();ne.text('NOTA DE EMPENHO FICTICIA '+source.empenho,20,20);
 const bytes=Buffer.from(ne.output('arraybuffer')),sha=createHash('sha256').update(bytes).digest('hex'),objectKey='ne-original-900003',folder='ne-private-demo';
 const emp=decode(await read(s.scope,'empenhos',source.empenho));
 await seed(s.scope,'empenhos',source.empenho,{...emp,notaEmpenhoPdf:{id:'ne-original',originalName:'ne-original.pdf',size:bytes.length,storage:{provider:'google-drive',status:'active',workspaceId:s.scope.workspace,objectKey,folderKey:folder,sha256:sha}}});
 await seed(s.scope,'fiscalTestPdf',objectKey,{base64:bytes.toString('base64'),metadata:{id:objectKey,mimeType:'application/pdf',size:String(bytes.length),trashed:false,parents:[folder],permissions:[{type:'user'}],appProperties:{ownerApp:'EMPROVEX',emprovexWorkspaceId:s.scope.workspace,emprovexDocumentType:'empenho',emprovexEmpenhoId:source.empenho}}});
 const nePath='/api/empenhos/baixar-pdf';
 const result=await request.post(nePath,{headers:s.headers,data:{empenho:source.empenho}});expect(result.status()).toBe(200);expect(await result.body()).toEqual(bytes);
 expect((await request.post(nePath,{headers:s.other,data:{empenho:source.empenho}})).status()).toBe(403);
 // Independent pre-existing NF record; no intake or publication prerequisite.
 await seed(s.scope,'invoices',source.key,{id:'900003',recordKey:source.key,empenhoId:source.empenho,fiscalUg:s.scope.ug,notaFiscalPdf:source.pdf});
 const nf=await request.post(pdfPath,{headers:s.headers,data:{recordKey:source.key}});expect(nf.status()).toBe(200);expect(await nf.body()).toEqual(source.bytes);
 expect((await request.post(pdfPath,{headers:s.other,data:{recordKey:source.key}})).status()).toBe(403);
});


test('PRISMA cronograma: consulta de saldo e histórico, prévia dos dois PDFs, sem envio e sem alteração',async({request})=>{
 const s=await setup(),source=await scenario(s.scope,'900004','CRONOGRAMAPREVIEW',{available:100,queue:false,staging:false});
 const ne=new jsPDF();ne.text('NE FICTICIA '+source.empenho,20,20);
 const bytes=Buffer.from(ne.output('arraybuffer')),sha=createHash('sha256').update(bytes).digest('hex'),objectKey='ne-cronograma-900004',folder='ne-private-demo';
 const emp=decode(await read(s.scope,'empenhos',source.empenho));
 await seed(s.scope,'empenhos',source.empenho,{...emp,items:[{...emp.items[0],received:20}],notaEmpenhoPdf:{id:'ne-original',originalName:'ne-cronograma.pdf',size:bytes.length,storage:{provider:'google-drive',status:'active',workspaceId:s.scope.workspace,objectKey,folderKey:folder,sha256:sha}}});
 await seed(s.scope,'fiscalTestPdf',objectKey,{base64:bytes.toString('base64'),metadata:{id:objectKey,mimeType:'application/pdf',size:String(bytes.length),trashed:false,parents:[folder],permissions:[{type:'user'}],appProperties:{ownerApp:'EMPROVEX',emprovexWorkspaceId:s.scope.workspace,emprovexDocumentType:'empenho',emprovexEmpenhoId:source.empenho}}});
 const colunas=[{id:'remessa_1',titulo:'1a Remessa',dataPrevista:'2026-12-15'},{id:'remessa_2',titulo:'2a Remessa',dataPrevista:'2027-01-15'}];
 const distribuicao={A:{remessa_1:40,remessa_2:40}};
 const envio={enviadoEm:'2026-12-01T12:00:00Z',remetente:'setor@example.test',destinatario:'fornecedor@example.test',assunto:'Envio ficticio',messageId:'simulated-history-1',fonteEmailFornecedor:'local'};
 await seed(s.scope,'cronogramas',source.empenho,{id:source.empenho,empenhoId:source.empenho,dataCriacao:'2026-12-01',colunasEntregas:colunas,distribuicao,ultimoEnvioEmail:envio,historicoEnviosEmail:[envio]});
 const api='/api/admin/consulta-drive/cronogramas',query=api+'?empenho='+source.empenho;
 const beforeEmp=await read(s.scope,'empenhos',source.empenho),beforeCron=await read(s.scope,'cronogramas',source.empenho);
 expect((await request.get(query,{headers:s.other})).status()).toBe(403);
 const res=await request.get(query,{headers:s.headers});expect(res.status()).toBe(200);
 const context=await res.json();expect(context.items[0].saldo).toBe(80);expect(context.envios).toHaveLength(1);
 const payload={empenho:source.empenho,empenhoRevision:1,colunas,distribuicao};
 expect((await request.post(api,{headers:s.other,data:payload})).status()).toBe(403);
 const preview=await request.post(api,{headers:s.headers,data:payload});expect(preview.status()).toBe(200);
 const draft=await preview.json();expect(draft.estado).toBe('preparado');expect(draft.enviado).toBe(false);expect(draft.anexos).toHaveLength(2);
 expect(draft.remessas.map(r=>r.materiais[0].quantidade)).toEqual([40,40]);
 for(const attachment of draft.anexos){
  const actual=Buffer.from(attachment.base64,'base64');expect(actual.subarray(0,5).toString()).toBe('%PDF-');
  expect(createHash('sha256').update(actual).digest('hex')).toBe(attachment.sha256);
 }
 expect(Buffer.from(draft.anexos[1].base64,'base64')).toEqual(bytes);
 const saved=await request.post(api,{headers:s.headers,data:{empenho:source.empenho,empenhoRevision:1,usarSalvo:true}});expect(saved.status()).toBe(200);expect((await saved.json()).remessas).toEqual(draft.remessas);
 expect((await request.post(api,{headers:s.headers,data:{...payload,empenhoRevision:0}})).status()).toBe(409);
 expect((await request.post(api,{headers:s.headers,data:{...payload,distribuicao:{A:{remessa_1:41,remessa_2:40}}}})).status()).toBe(409);
 expect((await request.post(api,{headers:s.headers,data:{...payload,colunas:[{...colunas[0],dataPrevista:'2026-02-30'}]}})).status()).toBe(422);
 expect((await request.post(api,{headers:s.headers,data:{...payload,distribuicao:{A:{remessa_1:-1}}}})).status()).toBe(422);
 expect(await read(s.scope,'empenhos',source.empenho)).toEqual(beforeEmp);
 expect(await read(s.scope,'cronogramas',source.empenho)).toEqual(beforeCron);
});
