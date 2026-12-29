import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {existsSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {initializeApp,deleteApp} from 'firebase/app';
import {getAuth,connectAuthEmulator,signInAnonymously} from 'firebase/auth';
import {getFirestore,connectFirestoreEmulator,doc,getDoc,setDoc,terminate} from 'firebase/firestore';
import {randomUUID} from 'node:crypto';
assert.equal(process.env.GCLOUD_PROJECT||process.env.GOOGLE_CLOUD_PROJECT,'demo-emprovex-security');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
assert.equal(process.env.PRISMA_FISCAL_EMULATOR,'1');
// Explicit fixture-only policy after the isolated project and emulator assertions.
process.env.EMPROVEX_RECEIPT_PILOT_ENABLED='1';
process.env.EMPROVEX_RECEIPT_PILOT_GOOGLE_EMAILS='fixture1@gmail.com,fixture2@gmail.com';
process.env.EMPROVEX_RECEIPT_PILOT_DESIGNATED_ENABLED='0';
registerHooks({
 resolve(id,ctx,next){
  if(id.startsWith('.')&&ctx.parentURL?.startsWith('file:')){
   const u=new URL(id,ctx.parentURL);
   if(!/\.(?:ts|mjs|js|json)$/.test(u.pathname)&&existsSync(fileURLToPath(u)+'.ts'))return next(u.href+'.ts',ctx);
   if(id.endsWith('firebase-applet-config.json'))return {url:u.href,shortCircuit:true,format:'module'};
  }return next(id,ctx);
 },
 load(url,ctx,next){if(url.endsWith('/firebase-applet-config.json'))return {format:'module',shortCircuit:true,source:'export default '+readFileSync(fileURLToPath(url),'utf8')};return next(url,ctx);}
});
const {FiscalFirestore}=await import('../lib/server/consulta-drive/fiscalFirestore.ts');
const {prepareFile,checkNewFiles,writeFiles,readFile}=await import('../lib/server/receipt-pilot/storage.ts');
const {generateTerm,signedTerm,generateReport,consolidateTerm,generateDeclaration}=await import('../lib/server/receipt-pilot/pdf.ts');
const {verifyArchiveIntegrity,matchesCertificateName,parsePdfsig,directGovSignature,declarationContentFingerprint,verifyDirectGovArchive}=await import('../lib/server/receipt-pilot/govArchive.ts');
const {ownerOnly}=await import('../lib/server/receipt-pilot/drive.ts');
assert(ownerOnly([{type:'user',role:'owner',emailAddress:'aprov1hgesm@gmail.com'}]));
assert(!ownerOnly([{type:'user',role:'owner',emailAddress:'aprov1hgesm@gmail.com'},{type:'anyone',role:'reader'}]));
assert(matchesCertificateName('TESTE FICTICIO:12345678900','Teste Fictício'));
assert(!matchesCertificateName('OUTRO TESTE','Teste Fictício'));
assert.equal(parsePdfsig('Signature #1:\n - Signer Certificate Common Name: TESTE FICTICIO\n - Signature Validation: Signature is Valid.\n - Total document signed\n').signatureCount,1);
// Direct Gov.br parsing is not a trust claim. Only the actual pinned chain
// verifier may promote trustVerified to true and register evidence.
const directParsed=directGovSignature('Signature #1:\n - Signer Certificate Common Name: TESTE FICTICIO\n - Signing Time: Dec 29 2026 15:00:00\n - Signature Validation: Signature is Valid.\n - Total document signed\n');
assert.equal(directParsed.trustVerified,false);assert.equal(directParsed.signingTime,Date.parse('2026-12-29T15:00:00Z'));
assert.throws(()=>directGovSignature('Signature #1:\n - Signature Validation: Signature is Invalid.\n'));
const db=await FiscalFirestore.open({uid:'synthetic-owner',workspace:'receipt-pilot-demo',ug:'000001'});
// Real Firestore adapter: save and reload using the same designation store as the API.
const {designationStore}=await import('../lib/server/receipt-pilot/designationStore.ts');
const {designationKey,bindDesignationForInstitution,designationBindingMatches}=await import('../lib/server/receipt-pilot/designations.mjs');
const commission={id:'com-'+randomUUID(),mesReferencia:'2026-12',boletimNumero:'BI 220',boletimData:'2026-11-30',presidente:{postoGraduacao:'Tenente',nomeCompleto:'Pessoa Um'},auxiliares:[{postoGraduacao:'Sargento',nomeCompleto:'Pessoa Dois'},{postoGraduacao:'Sargento',nomeCompleto:'Pessoa Três'}]};
const cp=db.path('comissoes',commission.id);
await db.transaction(async tx=>{await tx.getMany([cp]);tx.put(cp,commission);});
const get=()=>designationStore(db,{action:'designation-emails',commissionId:commission.id});
const save=(state,emails)=>designationStore(db,{action:'designation-save',commissionId:commission.id,revision:state.revision,version:state.version,emails});
const initial=await get();assert.deepEqual(initial.emails,['','','']);
const complete=await save(initial,[' PERSON1@example.com ','','person3@example.com']);
assert.deepEqual(complete.emails,['person1@example.com','','person3@example.com']);assert.equal(complete.saved,true);
assert.deepEqual((await get()).emails,complete.emails);
await assert.rejects(save(initial,['new@example.com','','']),/outra sessão/);
await assert.rejects(save(complete,['same@example.com','same@example.com','']),/individual/);
const modified={...commission,boletimNumero:'BI 221',auxiliares:[commission.auxiliares[1],{postoGraduacao:'Sargento',nomeCompleto:'Pessoa Quatro'}],historicoAlteracoes:[{dados:{boletimNumero:commission.boletimNumero,boletimData:commission.boletimData,presidente:commission.presidente,auxiliares:commission.auxiliares}}]};
await db.transaction(async tx=>{await tx.getMany([cp]);tx.put(cp,modified);});
const recovered=await get();assert.equal(recovered.needsSave,true);assert.deepEqual(recovered.emails,['person1@example.com','person3@example.com','']);
const final=await save(recovered,['person1@example.com','person3@example.com','person4@example.com']);
assert.deepEqual((await get()).emails,final.emails);assert.deepEqual((await db.get(db.path('receiptPilotDesignations',designationKey(commission)))).data.emails,complete.emails);
// Transition is tested using the actual store and isolated DB, never real accounts.
process.env.EMPROVEX_RECEIPT_PILOT_DESIGNATED_ENABLED='1';
const newMode=await get();assert.equal(newMode.official,true);assert.equal(newMode.needsSave,true);assert.deepEqual(newMode.emails,['','','']);
const beforeOfficial=await db.get(db.path('receiptPilotDesignations',designationKey(modified)));
assert.throws(()=>bindDesignationForInstitution(modified,beforeOfficial),/Confirme/);
const official=await save(newMode,['real1@example.test','real2@example.test','real3@example.test']);
const officialRow=await db.get(db.path('receiptPilotDesignations',designationKey(modified)));
assert.equal(officialRow.data.institutional,true);assert.deepEqual((await get()).emails,official.emails);
const bound=bindDesignationForInstitution(modified,officialRow);
assert.equal(designationBindingMatches(bound.binding,modified,officialRow,official.emails.map(email=>({email})),true),true);
await save(official,['real1@example.test','changed@example.test','real3@example.test']);
assert.equal(designationBindingMatches(bound.binding,modified,await db.get(db.path('receiptPilotDesignations',designationKey(modified))),official.emails.map(email=>({email})),true),false);
assert.deepEqual((await db.get(db.path('receiptPilotDesignations',designationKey(commission)))).data.emails,complete.emails);
process.env.EMPROVEX_RECEIPT_PILOT_DESIGNATED_ENABLED='0';
// Verify the real server-side one-document max query used by the existing TR counter.
assert.equal(await db.highestTermoNumero(),0);
const term1=db.path('invoices','fixture-term-1'),term2=db.path('invoices','fixture-term-2');
await db.transaction(async tx=>{await tx.getMany([term1,term2]);tx.put(term1,{termoNumero:7});tx.put(term2,{termoNumero:17});});
assert.equal(await db.highestTermoNumero(),17);
const id=randomUUID(),p=db.path('receiptPilotBatches',id),e=db.path('receiptPilotEvidence',id),c=db.path('receiptPilotChallenges',id);
const fixture={nf:'FAKE',ne:'FAKE-NE',supplier:'Synthetic only',date:'2026-12-22',total:12,commission:'Test',bi:'No BI',items:[{description:'Synthetic',unit:'UN',quantity:2,unitPrice:6,total:12}]};
const pdf=generateTerm(fixture,id,id,1),file=prepareFile(db,id+'-term',pdf);
await db.transaction(async tx=>{await tx.getMany([p,c]);await checkNewFiles(tx,[file]);writeFiles(tx,[file]);tx.put(p,{file:file.ref});tx.put(c,{challenge:'fixture'});});
assert.deepEqual(await readFile(db,file.ref),Buffer.from(pdf));
const consume=()=>db.transaction(async tx=>{const [challenge,evidence]=await tx.getMany([c,e]);assert(!challenge.data.consumedAt&&!evidence);tx.put(c,{...challenge.data,consumedAt:1});tx.put(e,{fixture:true});},{retryContention:true});
const results=await Promise.allSettled([consume(),consume()]);
assert.equal(results.filter(x=>x.status==='fulfilled').length,1, results.map(x=>x.status==='rejected'?String(x.reason):x.status).join(' | '));
assert.equal(results.filter(x=>x.status==='rejected').length,1);
assert.equal((await db.get(c)).data.consumedAt,1);
assert.equal((await db.get(e)).data.fixture,true);
assert.throws(()=>prepareFile(db,id,Buffer.from('invalid')));
await assert.rejects(readFile(db,{...file.ref,sha256:'a'.repeat(64)}));
const output=await signedTerm(pdf,{name:'Synthetic test',role:'Test only',time:Date.now(),key:'fixture',strokes:[[[0,0],[100,100]]],outcome:{termId:id,result:'reservation',note:'synthetic'},manifestHash:'a'.repeat(64),drawingHash:'b'.repeat(64)});
const {PDFDocument}=await import('pdf-lib');
assert.equal((await PDFDocument.load(output)).getPageCount(),(await PDFDocument.load(pdf)).getPageCount()+1);
const members=[{memberId:'one',name:'Synthetic One',role:'Test'},{memberId:'two',name:'Synthetic Two',role:'Test'}];
const consolidated=await consolidateTerm(pdf,{batchId:id,version:1,termId:id,termHash:'a'.repeat(64)},members,{one:{name:'Synthetic One',role:'Test',key:'b'.repeat(64),time:Date.now(),strokes:[[[0,0],[100,100]]],outcome:{termId:id,result:'confirmed',note:''},manifestHash:'c'.repeat(64),drawingHash:'d'.repeat(64)}});
assert.equal((await PDFDocument.load(consolidated)).getPageCount(),(await PDFDocument.load(pdf)).getPageCount()+1);
const decl=generateDeclaration({batchId:id,version:1,id:'a'.repeat(64),member:members[0],time:Date.now(),manifestHash:'a'.repeat(64),rows:[{termId:id,nf:'FAKE',ne:'FAKE',supplier:'Fixture',termHash:'a'.repeat(64),key:'b'.repeat(64),outcome:{termId:id,result:'confirmed',note:''}}]});
assert.equal(Buffer.from(decl.slice(0,5)).toString(),'%PDF-');
assert.equal(await declarationContentFingerprint(Buffer.from(decl),false),await declarationContentFingerprint(Buffer.from(decl),false));
await assert.rejects(verifyDirectGovArchive(Buffer.from(decl),Buffer.from(decl)));
const report=generateReport({from:'2026-12-20',to:'2026-12-26',kind:'weekly'},[{batchId:id,version:1,termId:id,snapshot:fixture,outcome:{termId:id,result:'reservation',note:'test'}}],id);
assert.equal(Buffer.from(report.slice(0,5)).toString(),'%PDF-');
await assert.rejects(verifyArchiveIntegrity(Buffer.from(report),Buffer.concat([Buffer.from(report),Buffer.from('/ByteRange [0 1]')])));
const app=initializeApp({projectId:'demo-emprovex-security',apiKey:'fake-key',authDomain:'demo-emprovex-security.firebaseapp.com'},'receipt-security-test');
const auth=getAuth(app);connectAuthEmulator(auth,'http://127.0.0.1:9099',{disableWarnings:true});await signInAnonymously(auth);
const client=getFirestore(app);connectFirestoreEmulator(client,'127.0.0.1',8080);
try{
 for(const path of [p,e,c,file.chunks[0].path,db.path('receiptPilotMemberSignatures',id),db.path('receiptPilotDeclarations',id),db.path('receiptPilotPdfRevisions',id),db.path('receiptPilotDesignations',designationKey(modified)),db.path('receiptPilotPreparations',id)]){
  await assert.rejects(getDoc(doc(client,path)),error=>error.code==='permission-denied');
  await assert.rejects(setDoc(doc(client,path),{forged:true}),error=>error.code==='permission-denied');
 }
}finally{await terminate(client);await deleteApp(app);}
console.log('PASS: private storage, PDF generation, forged archive rejection, atomic competition, direct-client denial.');
