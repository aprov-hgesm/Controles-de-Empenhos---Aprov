import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('founder has no ChatGPT tab, preserving administrative document access and other tenants',()=>{const s=read('app/login/page.tsx'),n=read('components/layout/AppSidebar.tsx');assert.match(s,/founderIntegration = canAccessFounderIntegration\(user, workspaceContext\)/);const access=read('features/consulta-drive/painel/access.ts');assert.match(access,/user\?\.emailVerified/);assert.match(access,/context\.workspaceId===HGESM_WORKSPACE_ID/);assert.match(access,/context\.canLoadOperationalData/);assert.match(n,/\{!founderIntegration && <div[^\n]*data-nav-group="assistant"/);assert.doesNotMatch(n,/Integração ChatGPT/);assert.doesNotMatch(s,/ChatGptIntegration/);assert.match(s,/!founderIntegration && <Suspense/);assert.match(s,/tab === 'integracao-chatgpt'\) setActiveTab\('painel'\)/);assert.match(s,/founderIntegration && activeTab === 'eleonor'\) setActiveTab\('painel'\)/);assert.match(read('app/admin/consulta-drive/page.tsx'),/IntegrationSurface/);assert.match(read('features/consulta-drive/painel/IntegrationSurface.tsx'),/EmprovexBorderBeam/);});
test('connection stage is not authorization failure or fiscal permission; no picker or browser OAuth',()=>{const q=read('features/consulta-drive/painel/FounderQueue.tsx'),c=read('features/consulta-drive/painel/D4Connection.tsx'),s=read('lib/server/consulta-drive/d4Runtime.ts');assert.match(q,/Fila aguardando a liberação da integração/);assert.match(q,/\[401,403\]\.includes/);assert.doesNotMatch(c,/PickerBuilder|initTokenClient|initCodeClient/);assert.match(c,/connect-service/);assert.match(s,/serviceVersion\(cfg\)/);assert.match(s,/await transport\.verifyProbe/);assert.match(s,/requireFiscal\(operationalInboxEnabled\(\),409/);assert.doesNotMatch(s,/renewGrant|exchangeCode|addVersion/);});


test('Central de Avisos inclui pendencias legadas abertas e preserva a regra de reabertura',()=>{
 const source=read('features/consulta-drive/painel/FounderQueue.tsx');
 const filter=source.match(/const rows=this\.props\.exceptionsOnly\?all\.filter\(r=>([^\n]+)\):all;/);
 assert.ok(filter,'Filtro da fila fiscal ausente');
 const group=r=>['confirmada','rejeitada'].includes(r.estado)?'tratadas':'acao';
 const visible=new Function('r','group','return '+filter[1]);
 const rows=[
  {estado:'revisão manual',automaticException:false,excluivel:true},
  {estado:'recebida',excluivel:true},
  {estado:'revisão manual',automaticException:true,excluivel:true},
  {estado:'confirmada',automaticException:false},
  {estado:'rejeitada',automaticException:false},
  {estado:'rejeitada',automaticException:true,reabrivel:true},
  {estado:'rejeitada',automaticException:true,reabrivel:false},
 ];
 assert.deepEqual(rows.map(r=>!!visible(r,group)),[true,true,true,false,false,true,false]);
 assert.match(source,/row\.excluivel\?\s*<button/);
 const panel=read('lib/server/consulta-drive/fiscalPanel.ts');
 assert.match(panel,/excluivel:!preview&&q\.data\.state!=='confirmada'&&!q\.data\.recordKey/);
});
