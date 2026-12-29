import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {declarationArchived,declarationPublicStatus,publicDeclarationRef,publicVerificationRecord} from '../lib/server/receipt-pilot/domain.mjs';
const hash='a'.repeat(64);
const archive={status:'archived',archive:{sha256:hash,id:'private-drive-id'},verification:{cryptographicIntegrity:true,trustVerified:false},validationMethod:'local-cryptographic-integrity',email:'synthetic@example.invalid'};
test('one upload completes operational archiving without inventing ITI certification, including prior uploads',()=>{
 assert.equal(declarationArchived(archive),true);
 assert.equal(declarationPublicStatus(archive),'archived');
 assert.equal(declarationPublicStatus({...archive,status:'pending-review'}),'archived');
 assert.equal(declarationPublicStatus({...archive,status:'validated'}),'archived');
 assert.equal(declarationPublicStatus({...archive,status:'validated',validationMethod:'founder-independent-ITI-review'}),'validated');
 assert.equal(declarationPublicStatus(archive,true),'pending');
 assert.equal(declarationArchived({...archive,verification:{cryptographicIntegrity:false}}),false);
 assert.equal(declarationArchived({...archive,status:'pending'}),false);
 assert.equal(declarationArchived({...archive,archive:{sha256:'invalid'}}),false);
});
test('public verifier exposes a narrow projection by individual code, not the private document or identity credentials',()=>{
 const evidence={key:hash,version:1,termPdfHash:hash,name:'Synthetic',role:'Member',time:123,outcome:{result:'confirmed',note:'private note'},uid:'private uid',email:'private email',drawing:'private drawing',token:'private token',batchId:'private batch'};
 const pub=publicVerificationRecord(evidence,{synthetic:true,documents:[{pdf:'private'}]},{},archive);
 assert.deepEqual(Object.keys(pub).sort(),['archiveHash','code','govStatus','method','name','outcome','revoked','role','superseded','synthetic','termHash','time','validationMethod','version'].sort());
 assert.equal(pub.archiveHash,hash);
 assert.equal(pub.govStatus,'archived');
 assert.equal(pub.synthetic,true);
 assert.doesNotMatch(JSON.stringify(pub),/private|example.invalid|drawing|token|email|uid|note/);
 const revoked=publicVerificationRecord(evidence,{synthetic:true,supersededBy:'other'},{revokedAt:1},archive);
 assert.equal(revoked.revoked,true);assert.equal(revoked.superseded,true);assert.equal(revoked.archiveHash,null);
});
test('member upload rechecks its own live invitation; operator independently uploads; anonymous access is scoped to code and bound signed declaration',()=>{
 const service=readFileSync('lib/server/receipt-pilot/service.ts','utf8');
 const page=readFileSync('app/assinar-recebimentos/page.tsx','utf8');
 const ui=readFileSync('features/receipt-pilot/ReceiptAdmin.tsx','utf8');
 const client=readFileSync('features/receipt-pilot/client.ts','utf8');
 const route=readFileSync('app/api/comissoes-recebimento/route.ts','utf8');
 assert.match(service,/requireFiscal\(!body.token\|\|body.action==='declaration-upload'/);
 assert.match(service,/if\(checked\)await checked\(tx\)/);
 assert.match(service,/uploadOrigin:body.token\?'member':'operator',status:'archived'/);
 const legacy=service.slice(service.indexOf('async function declarations(req'),service.indexOf('async function finalizePdfs'));
 assert.ok(legacy.indexOf('await verifyArchiveIntegrity(original,signed)')<legacy.indexOf("status:'archived'"));
 assert.match(service,/if\(body.action==='verify-public'\)return publicVerificationRecord/);
 assert.match(service,/if\(body.action==='verify-public-declaration'\)/);
 assert.ok(service.indexOf('const ref=publicDeclarationRef(e,b,state,d)')<service.indexOf('const bytes=await (await receiptDrive()).read(ref)'));
 assert.match(service,/current&&canonicalJson\(current\)===canonicalJson\(ref\)/);
 assert.match(route,/body.action==='verify-public'\|\|body.action==='verify-public-declaration'/);
 assert.match(route,/Object.keys\(body\).length!==2/);
 assert.match(client,/JSON.stringify\(\{action:'verify-public-declaration',code\}\)/);
 assert.match(page,/Visualizar declaração assinada/);
 assert.match(page,/Baixar declaração assinada/);
 assert.match(service,/if\(body.action==='verify-declaration'\)/);
 assert.match(route,/enforceBestEffortBurstLimit\(context,context.clientKey,30\)/);
 assert.match(client,/JSON.stringify\(\{action:'verify-public',code\}\)/);
 assert.match(page,/action:'declaration-upload',token,base64:await readUpload\(file\)/);
 assert.match(ui,/action:'declaration-upload',\.\.\.base,base64:await readUpload\(file\)/);
 assert.doesNotMatch(ui,/VALIDAR ITI|declaration-validate/);
 assert.match(page,/Verificação de assinatura/);
});

test('public declaration is the exact archive of the active member, version, signature and manifest; invalid or withdrawn declarations fail closed',()=>{
 const evidence={batchId:'batch',version:1,memberId:'member',key:'a'.repeat(64),declarationId:'b'.repeat(64),signatureHash:'c'.repeat(64),manifestHash:'d'.repeat(64)};
 const batch={manifest:{batchId:'batch',version:1},manifestHash:evidence.manifestHash,synthetic:true};
 const state={signatureHash:evidence.signatureHash,archiveHash:hash};
 const signedRef={id:'private-drive-id',key:createHash('sha256').update(evidence.declarationId+':returned').digest('hex'),sha256:hash,size:100};
 const declaration={...archive,...evidence,id:evidence.declarationId,keys:[evidence.key],archive:signedRef};
 assert.equal(publicDeclarationRef(evidence,batch,state,declaration),signedRef);
 for(const altered of [null,{...declaration,status:'pending'},{...declaration,status:'rejected'},{...declaration,memberId:'other'},{...declaration,batchId:'other'},{...declaration,version:2},{...declaration,id:'other'},{...declaration,manifestHash:'other'},{...declaration,signatureHash:'other'},{...declaration,keys:[hash.replaceAll('a','f')]},{...declaration,archive:{...signedRef,key:hash}},{...declaration,archive:{...signedRef,sha256:'f'.repeat(64)}},{...declaration,verification:{cryptographicIntegrity:false}}]){
  assert.equal(publicDeclarationRef(evidence,batch,state,altered),null);
 }
 for(const altered of [{...batch,supersededBy:'other'},{...batch,cancelledAt:1},{...batch,manifestHash:'other'}])assert.equal(publicDeclarationRef(evidence,altered,state,declaration),null);
 for(const altered of [{...state,revokedAt:1},{...state,signatureHash:'other'},{...state,archiveHash:null}])assert.equal(publicDeclarationRef(evidence,batch,altered,declaration),null);
});
