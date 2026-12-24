import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

const require=createRequire(import.meta.url);
const page=readFileSync('app/assinar-recebimentos/page.tsx','utf8');
const client=readFileSync('features/receipt-pilot/client.ts','utf8');
const ui=readFileSync('features/receipt-pilot/ReceiptUi.tsx','utf8');
function load(source, extra={}){
 const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}});
 const module={exports:{}};
 new Function('require','module','exports',outputText)((id)=>id in extra?extra[id]:require(id),module,module.exports);
 return module.exports;
}
const receiptUi=load(ui);
const {CompletionCard,SessionClosed}=load(page+'\nexport {CompletionCard,SessionClosed};',{
 '@/firebase-applet-config.json':{},
 '@/features/receipt-pilot/client':{},
 '@/features/receipt-pilot/declarationFlow.mjs':{},
 '@/features/receipt-pilot/ReceiptUi':receiptUi,
});
test('signer registers Google concordance once against exact manifest, declared drawing and decisions, without browser credentials',()=>{
 assert.doesNotMatch(page,/Passkey|WebAuthn|startAuthentication|startRegistration|reauthenticateWithPopup|action:'begin'|action:'finish'/);
 assert.match(page,/checked&&validDrawing\(drawing\)&&decisions.length===view.documents.length/);
 assert.match(page,/if\(!user\|\|!view\|\|!canSign\|\|commitUncertain\|\|view.signature\)return/);
 assert.match(page,/action:'sign-google',token,manifestHash:view.manifestHash,declarationAccepted:checked,drawing,decisions/);
 assert.match(page,/data-testid="receipt-operation"/);
 assert.match(page,/motion-reduce:animate-none/);
});
test('lost response reconciles against persisted signed state before another attempt',()=>{
 assert.match(page,/const latest=await refreshMember\(\)\.catch/);
 assert.match(page,/if\(latest\?\.signature\)\{await afterSigning\(latest,user\);return;\}/);
 assert.match(page,/if\(!latest\)\{setCommitUncertain\(true\)/);
 assert.match(page,/if\(!latest\?\.signature\)\{setCommitUncertain\(true\)/);
 assert.match(page,/Atualizar estado da assinatura/);
});
test('explicit clickable documents, member declaration upload and anonymous verifier use versioned links',()=>{
 assert.match(page,/cursor-pointer transition duration-150/);
 assert.match(page,/active:scale-\[\.98\]/);
 assert.match(page,/\?ui=20261223v09#verify=/);
 assert.match(page,/verifyPublicReceipt\(code\)/);
 assert.match(client,/JSON.stringify\(\{action:'verify-public',code\}\)/);
 assert.match(page,/aria-label="Enviar declaração assinada"/);
 assert.match(page,/action:'declaration-upload',token,base64:await readUpload\(file\)/);
 assert.match(client,/requestPilot\(user,body,true,false,60000\)/);
});
test('completion card suppresses premature success; archived Gov.br displays status, count, date, and explicit logout',()=>{
 const view={documents:[{},{}],signature:{time:1798032000000,govStatus:'pending'}};
 const render=v=>renderToStaticMarkup(React.createElement(CompletionCard,{view:v,busy:false,onExit(){}}));
 assert.equal(render(view),'');
 assert.equal(render({...view,signature:undefined}),'');
 assert.equal(render({...view,signature:{...view.signature,govStatus:'rejected'}}),'');
 const complete=render({...view,signature:{...view.signature,govStatus:'archived'}});
 assert.match(complete,/Processo concluído/);
 assert.match(complete,/Declaração Gov.br arquivada/);
 assert.match(complete,/Documentos desta remessa[\s\S]*?>2<\/dd>/);
 assert.match(complete,/Registro da assinatura eletrônica \(Brasília\)/);
 assert.match(complete,/Concluir e sair/);
 assert.doesNotMatch(complete,/Recebimento oficial concluído/);
 assert.match(renderToStaticMarkup(React.createElement(SessionClosed)),/Sessão encerrada/);
 assert.match(page,/await changeAccount\(\);setExited\(true\)/);
 assert.match(page,/await signOut\(getAuth\(app\)\)/);
 assert.doesNotMatch(page,/window\.close\(/);
});
