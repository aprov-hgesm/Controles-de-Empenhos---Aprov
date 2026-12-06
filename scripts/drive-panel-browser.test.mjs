import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from '@playwright/test';
import {readFile,mkdir} from 'node:fs/promises';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import {resolve} from 'node:path';

test('real React components: desktop/mobile panel, click outside, keyboard, navigation, success and pending recovery',async()=>{
  const root=process.cwd(), resultDir=resolve(root,'test-results/drive-panel');
  await mkdir(resultDir,{recursive:true});
  const stub={
    './OfflineBackupPanel':`export const OfflineBackupPanel=()=>null;`,
    'next/navigation':`import {useSyncExternalStore} from 'react';
      export const usePathname=()=>useSyncExternalStore(cb=>{window.addEventListener('fixture-route',cb);return()=>window.removeEventListener('fixture-route',cb)},()=>location.hash,()=> '');
    `,
    '../../hooks/useWorkspaceDriveStorage':`export function useWorkspaceDriveStorage(){return {status:'connected',settings:{workspaceId:'fixture'},session:{connectedAt:'fixture'},connect:async()=>{},disconnect:()=>{},clearError:()=>{}};}`,
    '../../lib/workspaceBackupCopy':`export const isCopyRequested=f=>f.appProperties?.emprovexConsultRequested==='1';`,
    '../../hooks/useWorkspaceBackup':`import {useState} from 'react';
      const file={id:'fixture_backup',name:'fixture.json.gz',size:93742,createdTime:'2026-12-06T21:38:06Z',appProperties:{emprovexConsultRequested:'1'}};
      export function useWorkspaceBackup(){
        const [state,setState]=useState(location.search.includes('pending')?'pending':'verified');
        const [busy,setBusy]=useState(false);
        const [status,setStatus]=useState({status:'success',lastSuccessAt:'2026-12-06T21:38:04Z',recordCount:649});
        return {status,history:[file],canCopy:true,copyChecks:{[file.id]:state},checkCopy:async()=>{},checkingCopy:null,
          backingUp:busy,copying:false,restoring:false,loadingHistory:false,error:null,copyResult:null,
          retryCopy:async()=>{window.__retry=(window.__retry||0)+1;setState('verified');},
          refreshHistory:async()=>[file],createBackup:async()=>{setBusy(true);window.__generated=(window.__generated||0)+1;await new Promise(r=>setTimeout(r,350));setState('verified');setBusy(false);return {status};},
          simulateRestore:async()=>({totalMissing:0,totalExisting:649}),restoreMissing:async()=>({totalRestored:0,totalSkippedExisting:649})};
      }`
  };
  const bundle=await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {WorkspaceDriveControl} from './components/layout/WorkspaceDriveControl';
    createRoot(document.getElementById('root')).render(<main><header style={{display:'flex',justifyContent:'flex-end',overflow:'hidden',height:64,padding:12,background:'#071225'}}>
      <WorkspaceDriveControl user={{uid:'fixture'}} workspaceContext={{workspaceId:'fixture',email:'fixture@example.test'}}/>
      </header><button id="outside" style={{position:"fixed",top:12,left:12,color:"white",zIndex:1}}>Outra área</button></main>);`,resolveDir:root,loader:'tsx'},
    plugins:[{name:'fixture-only',setup(b){b.onResolve({filter:/.*/},args=>Object.hasOwn(stub,args.path)?{path:args.path,namespace:'fixture'}:undefined);
      b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:stub[args.path],loader:'js',resolveDir:root}));}}],
    bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
  const css=(await postcss([tailwind({base:root})]).process(await readFile(resolve(root,'app/globals.css'),'utf8'),{from:resolve(root,'app/globals.css')})).css;
  const browser=await chromium.launch({headless:true});
  try{
    for(const viewport of [{width:1280,height:800},{width:375,height:680}]){
      const page=await browser.newPage({viewport});
      // Isolated document, no remote API or operational data.
      await page.route('https://fixture.invalid/**',route=>route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div></body></html>'}));
      await page.goto('https://fixture.invalid/');
      await page.addStyleTag({content:css});
      await page.addScriptTag({content:bundle.outputFiles[0].text});
      const trigger=page.getByRole('button',{name:'Drive conectado',exact:true});
      const dialog=page.getByRole('dialog',{name:'Google Drive do setor'});
      await trigger.click();
      await dialog.getByText('Cópia de consulta protegida').waitFor();
      assert.equal(await dialog.getByRole('button',{name:'Recuperar cópia'}).count(),0);
      assert.equal(await dialog.getByText('fixture.json.gz',{exact:true}).count(),0);
      const box=await dialog.boundingBox();
      assert.ok(box.x>=0&&box.x+box.width<=viewport.width+1&&box.y+box.height<=viewport.height+1,JSON.stringify(box));
      await page.screenshot({path:resolve(resultDir,`verified-${viewport.width}.png`)});
      await dialog.getByRole('button',{name:'Histórico e recuperação'}).click();
      await dialog.getByRole('button',{name:'Recuperar',exact:true}).waitFor();
      assert.equal(await dialog.isVisible(),true);
      await page.locator('#outside').click();
      await dialog.waitFor({state:'hidden'});
      await trigger.click();
      await dialog.getByText('Cópia de consulta protegida').waitFor();
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});
      assert.equal(await trigger.evaluate(el=>document.activeElement===el),true);
      await trigger.click();
      await dialog.getByText('Cópia de consulta protegida').waitFor();
      await page.evaluate(()=>{history.pushState({},'', '#other');window.dispatchEvent(new Event('fixture-route'));});
      await dialog.waitFor({state:'hidden'});
      await trigger.click();
      await dialog.getByRole('button',{name:'Gerar backup agora'}).click();
      await page.locator('#outside').click();
      await dialog.waitFor({state:'hidden'});
      await trigger.click();
      await dialog.getByRole('button',{name:'Gerar backup agora'}).waitFor();
      assert.equal(await page.evaluate(()=>window.__generated),1);
      await page.close();
    }
    const page=await browser.newPage({viewport:{width:375,height:680}});
    await page.route('https://fixture.invalid/**',route=>route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><body><div id="root"></div></body></html>'}));
    await page.goto('https://fixture.invalid/?pending');
    await page.addStyleTag({content:css});await page.addScriptTag({content:bundle.outputFiles[0].text});
    await page.getByRole('button',{name:'Drive conectado',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'Google Drive do setor'});
    await dialog.getByText('Backup salvo. Cópia de consulta pendente.').waitFor();
    await page.screenshot({path:resolve(resultDir,'pending-375.png')});
    await dialog.getByRole('button',{name:'Tentar novamente'}).click();
    await dialog.getByText('Cópia de consulta protegida').waitFor();
    assert.equal(await page.evaluate(()=>window.__retry),1);
    assert.equal(await page.evaluate(()=>window.__generated||0),0);
    await page.close();
  }finally{await browser.close();}
});

// Real offline consent UI, with OAuth and server endpoints mocked at the transport boundary.
test('offline panel is founder-only; consent sends only an authorization code and does not show active before pilot',async()=>{
 const root=process.cwd();
 const stub=`export const HGESM_SECTOR_EMAIL='founder@example.test';export const HGESM_WORKSPACE_ID='fixture-aprov';export const HGESM_UG='000001';`;
 const bundle=await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {OfflineBackupPanel} from './components/layout/OfflineBackupPanel';
 const founder={uid:'fixture',email:'founder@example.test',emailVerified:true,getIdToken:async()=> 'fixture-firebase-token'};
 const context={status:'sector',workspaceId:'fixture-aprov',ug:'000001',canLoadOperationalData:true};
 window.google={accounts:{oauth2:{initCodeClient:options=>({requestCode(){window.__oauthOptions={scope:options.scope,ux_mode:options.ux_mode,include_granted_scopes:options.include_granted_scopes};options.callback({code:'fixture-auth-code'});}})}}};
 createRoot(document.getElementById('root')).render(<OfflineBackupPanel user={location.search.includes('other')?{...founder,email:'other@example.test'}:founder} context={context} visible={true}/>);`,resolveDir:root,loader:'tsx'},
  plugins:[{name:'fixture-identity',setup(b){b.onResolve({filter:/hgesmWorkspace$/},()=>({path:'identity',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:stub,loader:'js'}));}}],
  bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:375,height:680}});
  let current={available:true,clientId:'fixture.apps.googleusercontent.com',authorized:false,pilotVerified:false,scheduleEnabled:false},posts=[];
  await page.route('https://fixture.invalid/**',route=>{
    if(route.request().url().includes('/api/admin/backup-offline')){
     if(route.request().method()==='POST'){
      posts.push(route.request().postDataJSON());
      current={...current,authorized:true,scheduleRequested:true};
      return route.fulfill({json:{ok:true}});
     }
     return route.fulfill({json:current});
    }
    return route.fulfill({contentType:'text/html',body:'<!doctype html><html><body><div id="root"></div></body></html>'});
  });
  await page.goto('https://fixture.invalid/');await page.addScriptTag({content:bundle.outputFiles[0].text});
  await page.getByRole('button',{name:'Autorizar backup diário às 22h'}).click();
  await page.getByText('Autorização do Google confirmada.').waitFor();
  assert.deepEqual(posts,[{action:'authorize',code:'fixture-auth-code'}]);
  assert.equal(await page.getByText('Desativado',{exact:true}).count(),1);
  assert.equal(await page.getByText('Ativo',{exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>window.__oauthOptions.scope),'https://www.googleapis.com/auth/drive.file');
  await page.close();
  const other=await browser.newPage();
  let apiCalls=0;await other.route('https://fixture.invalid/**',route=>{if(route.request().url().includes('/api/'))apiCalls++;return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});});
  await other.goto('https://fixture.invalid/?other');await other.addScriptTag({content:bundle.outputFiles[0].text});
  await other.waitForFunction(()=>document.getElementById('root')!==null);
  assert.equal(await other.getByRole('region',{name:'Backup automático diário'}).count(),0);assert.equal(apiCalls,0);
  await other.close();
 }finally{await browser.close();}
});
