import test from 'node:test';
import assert from 'node:assert/strict';
import {cursorBatch,validateD4Config,validSchedulerClaims,validTransportPilot,d4PilotEnabled,d4OperationalEnabled} from '../lib/server/consulta-drive/d4Contracts.mjs';
import {createDriveInbox} from '../ops/consulta-drive/inbox-drive.mjs';
import {createHash} from 'node:crypto';
const cfg={enabled:true,clientId:'fixture.apps.googleusercontent.com',clientSecret:'synthetic-secret',oauthMode:'production',schedulerSubject:'1234567890123',rootId:'root-fixture',folders:{Entrada:'entry',Pendentes:'pending','Concluídas':'done'},probe:{id:'probe',sha256:'a'.repeat(64)},pilot:{packageId:'pilot-package',fileId:'pilot-file',sha256:'a'.repeat(64)}};
test('runtime configuration rejects missing probe, testing OAuth, reused IDs and scheduler subjects',()=>{
 assert.equal(validateD4Config(cfg),true);
 for(const bad of [{probe:null},{oauthMode:'testing'},{folders:{...cfg.folders,Entrada:cfg.rootId}},{schedulerSubject:'backup'},{enabled:false}])assert.equal(validateD4Config({...cfg,...bad}),false);
});
test('OIDC identity must match exact service account and subject',()=>{
 const c={email:'scheduler@example.invalid',email_verified:true,sub:'123'};
 assert.equal(validSchedulerClaims(c,c.email,'123'),true);
 for(const bad of [{sub:'456'},{email_verified:false},{email:'backup@example.invalid'}])assert.equal(validSchedulerClaims({...c,...bad},c.email,'123'),false);
});
test('persistent cursor covers stable and changing queue, without duplicate work in a slice',()=>{
 const a=['a','b','c','d','e','f'];assert.deepEqual(cursorBatch(a,'',3),['a','b','c']);assert.deepEqual(cursorBatch(a,'c',3),['d','e','f']);assert.deepEqual(cursorBatch(['a','b','g'],'f',3),['g','a','b']);assert.deepEqual(cursorBatch(['x','x'],'',5),['x']);assert.throws(()=>cursorBatch(['../bad'],'',5));
});
test('real-mode transport binds owner-only hierarchy, verifies external PDF and rejects altered bytes',async()=>{
 const pdf=Buffer.from('%PDF-'+ 'x'.repeat(600000)),digest=createHash('sha256').update(pdf).digest('hex'),mime='application/vnd.google-apps.folder';
 const owner={ownedByMe:true,trashed:false,permissions:[{type:'user',role:'owner'}]};
 const rows=new Map([[cfg.rootId,{...owner,id:cfg.rootId,name:'Integração ChatGPT–EMPROVEX',mimeType:mime}],...Object.entries(cfg.folders).map(([name,id])=>[id,{...owner,id,name,mimeType:mime,parents:[cfg.rootId]}]),['probe',{...owner,id:'probe',name:'probe.pdf',mimeType:'application/pdf',size:String(pdf.length),parents:[cfg.rootId]}]]);
 const request=async url=>{const u=new URL(url),m=rows.get(u.pathname.split('/').at(-1));return !m?new Response(null,{status:404}):u.searchParams.get('alt')==='media'?new Response(new Uint8Array(pdf)):Response.json(m);};
 const drive=createDriveInbox(request,{...cfg,binding:'fixture'});
 await drive.verifyFolders();assert.equal(await drive.verifyProbe('probe',digest),true);await assert.rejects(()=>drive.verifyProbe('probe','0'.repeat(64)));
 rows.get('entry').parents=['outside'];await assert.rejects(()=>drive.verifyFolders());rows.get('entry').parents=[cfg.rootId];rows.get('probe').permissions=[{type:'anyone',role:'reader'}];await assert.rejects(()=>drive.verifyProbe('probe',digest));
});

test('paused pilot accepts only fixed fixture, scope and hash, never a financial request',()=>{
 const p={version:1,id:'D4-HOMOLOGACAO-001',workspace:'hgesm-aprov',ug:'160416',origem:'gmail',operacao:'testar-transporte',parametros:{fileId:cfg.pilot.fileId,sha256:cfg.pilot.sha256}};
 assert.ok(validTransportPilot(p,cfg.pilot,p.workspace,p.ug));
 for(const bad of [{operacao:'pre-cadastrar-nf'},{ug:'000000'},{parametros:{...p.parametros,sha256:'f'.repeat(64)}},{origem:'drive'},{parametros:{...p.parametros,confirmar:true}}])assert.ok(!validTransportPilot({...p,...bad},cfg.pilot,p.workspace,p.ug));
 assert.equal(validateD4Config({...cfg,pilot:{...cfg.pilot,packageId:cfg.rootId}}),false);
});

test('documentary-only release cannot activate fiscal operation, even if old flags are set',()=>{
 const env={PRISMA_D4_ENABLED:'1',K_SERVICE:'emprovex-cloudrun-candidate',K_REVISION:'test',PRISMA_D4_OPERATIONAL:'0',PRISMA_FISCAL_CONFIRMATION:'1',PRISMA_PAINEL_ATIVO:'1'};
 assert.equal(d4PilotEnabled(env),true);assert.equal(d4OperationalEnabled(env),false);
 assert.equal(d4OperationalEnabled({...env,PRISMA_D4_OPERATIONAL:'1'}),true);
 for(const key of ['PRISMA_D4_ENABLED','PRISMA_FISCAL_CONFIRMATION','PRISMA_PAINEL_ATIVO'])assert.equal(d4OperationalEnabled({...env,PRISMA_D4_OPERATIONAL:'1',[key]:'0'}),false);
 assert.equal(d4PilotEnabled({...env,PRISMA_FISCAL_EMULATOR:'1'}),false);assert.equal(d4PilotEnabled({...env,K_SERVICE:'other'}),false);
});
