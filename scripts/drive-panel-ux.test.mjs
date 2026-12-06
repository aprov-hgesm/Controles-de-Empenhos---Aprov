import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import * as icons from 'lucide-react';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
function load(path,mocks){
  const source=read(path),code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022}}).outputText;
  const module={exports:{}};
  new Function('require','module','exports','React',code)(name=>{if(!(name in mocks))throw Error('Unexpected dependency '+name);return mocks[name]},module,module.exports,React);
  return module.exports;
}
const file={id:'fixture_original',name:'fixture.json.gz',createdTime:'2026-12-06T21:38:06Z',size:93742,appProperties:{emprovexConsultRequested:'1'}};
const fixture={status:{status:'success',lastSuccessAt:'2026-12-06T21:38:04Z',recordCount:649},history:[file],canCopy:true,copyChecks:{[file.id]:'verified'},checkingCopy:null,checkCopy:()=>{},copyResult:null};
function render(override={},historyOpen=false){
  let stateCount=0;
  const react={...React,useState:initial=>React.useState(stateCount++===1?historyOpen:initial)};
  const {WorkspaceBackupSection}=load('components/layout/WorkspaceBackupSection.tsx',{
    react,'lucide-react':icons,'../../lib/workspaceBackupCopy':{isCopyRequested:f=>f.appProperties?.emprovexConsultRequested==='1'},
    '../../hooks/useWorkspaceBackup':{useWorkspaceBackup:()=>({...fixture,...override})}
  });
  return renderToStaticMarkup(React.createElement(WorkspaceBackupSection,{session:{},settings:{},workspaceContext:{},user:{}}));
}
test('verified result is compact, history closed, no redundant verification/copy action',()=>{
  const html=render();
  assert.match(html,/Cópia de consulta protegida/);
  assert.match(html,/649 registros protegidos/);
  assert.match(html,/Gerar backup agora/);
  assert.match(html,/Histórico e recuperação/);
  assert.doesNotMatch(html,/Verificar\/copiar|Recuperar cópia|Tentar novamente|fixture.json.gz|SHA-256/);
});
test('only a pending copy exposes recovery; original remains reported protected',()=>{
  const html=render({copyChecks:{[file.id]:'pending'}});
  assert.match(html,/Backup salvo. Cópia de consulta pendente/);
  assert.match(html,/Tentar novamente/);
  assert.match(html,/Protegido/);
  assert.doesNotMatch(html,/Cópia de consulta protegida/);
});
test('non-founder never sees consultation copy and recovery remains in collapsed history',()=>{
  assert.doesNotMatch(render({canCopy:false}),/Cópia de consulta|Tentar novamente/);
  const html=render({},true);
  assert.match(html,/fixture.json.gz/);
  assert.match(html,/Recuperar/);
  assert.doesNotMatch(html,/Recuperar cópia|Consultar situação da cópia/);
});
test('unknown result is not labelled protected and can be recovered in advanced history',()=>{
  const html=render({copyChecks:{[file.id]:'unavailable'}},true);
  assert.match(html,/Não foi possível consultar/);
  assert.match(html,/Recuperar cópia/);
  assert.doesNotMatch(html,/Cópia de consulta protegida/);
});
test('popover is a portal outside clipped mobile header and closes without cancelling backup',()=>{
  const control=read('components/layout/WorkspaceDriveControl.tsx');
  assert.match(control,/createPortal\(/);
  assert.match(control,/document.body/);
  assert.match(control,/document.addEventListener\('pointerdown',outside,true\)/);
  assert.match(control,/document.removeEventListener\('pointerdown',outside,true\)/);
  assert.match(control,/document.addEventListener\('focusin',outside,true\)/);
  assert.match(control,/event.key==='Escape'/);
  assert.match(control,/\[pathname,scopeKey\]/);
  assert.match(control,/visibilitychange/);
  assert.match(control,/hidden=\{!open\}/);
  assert.match(control,/mounted&&typeof document/);
  assert.match(control,/!triggerRef.current\?\.contains\(target\)&&!panelRef.current\?\.contains\(target\)/);
  assert.match(control,/visible=\{open\}/);
  assert.doesNotMatch(control,/setMounted\(false\)/);
});
