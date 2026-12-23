import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {designationKey,designationRevision,designationHistory,readDesignationEmails,normalizeDesignationEmails} from '../lib/server/receipt-pilot/designations.mjs';
const member=n=>({nomeCompleto:n,postoGraduacao:'Sgt'});
const c={id:'com-1',mesReferencia:'2026-12',boletimNumero:'220',boletimData:'2026-11-30',presidente:member('A'),auxiliares:[member('B'),member('C'),member('D')]};
test('optional exact member slots are normalized and unique',()=>{
 assert.deepEqual(normalizeDesignationEmails([' A@GMAIL.COM ','','c@gmail.com','d@gmail.com'],4),['a@gmail.com','','c@gmail.com','d@gmail.com']);
 assert.throws(()=>normalizeDesignationEmails(['a@gmail.com','A@gmail.com','',''],4),/individual/);
 assert.throws(()=>normalizeDesignationEmails(['invalid','','',''],4),/inválido/);
 assert.throws(()=>normalizeDesignationEmails([''],4),/composição/);
 assert.deepEqual(readDesignationEmails(c),['','','','']);
});
test('edition never transfers a removed member address to a new name; preserves current saved blanks',()=>{
 const old={commission:c,record:{emails:['a@gmail.com','b@gmail.com','c@gmail.com','d@gmail.com']}};
 const next={...c,boletimNumero:'222',auxiliares:[member('D'),member('X'),member('B')]};
 assert.notEqual(designationKey(c),designationKey(next));
 assert.equal(designationKey(c),designationKey({...c,vistoResponsavel:'ORDENADOR_DESPESAS'}));
 assert.deepEqual(readDesignationEmails(next,null,[old]),['a@gmail.com','d@gmail.com','','b@gmail.com']);
 assert.deepEqual(readDesignationEmails(next,{emails:['','','','']},[old]),['','','','']);
 assert.equal(designationRevision(designationHistory({...next,historicoAlteracoes:[{dados:c}]})[0]),designationRevision(c));
});
test('official manifest uses saved normalized accounts and pins metadata. Test remains separate.',()=>{
 const source=readFileSync('lib/server/receipt-pilot/service.ts','utf8');
 assert.match(source,/pin\(metadataPath,metadata\?\.updateTime\)/);
 assert.match(source,/requireFiscal\(addresses.every\(Boolean\)/);
 assert.match(source,/email:addresses\[i\]/);
 assert.match(source,/makeRealTestMembers[\s\S]*body\.testEmails/);
 const ui=readFileSync('features/receipt-pilot/DesignationEmails.tsx','utf8');
 assert.match(ui,/action:'designation-save'/);assert.match(ui,/version:saved.version/);
 assert.match(ui,/loadResult\(result\)/);assert.match(ui,/role="alert"/);
 assert.match(ui,/type="button"/);assert.match(ui,/cursor-pointer/);
 const workspace=readFileSync('features/operational/components/OperationalWorkspace.tsx','utf8');
 assert.match(workspace,/renderMemberEmails=\{c=>/);
 const registry=readFileSync('features/notas-fiscais/components/CommissionRegistry.tsx','utf8');
 assert.match(registry,/renderMemberEmails\?\.\(com\)/);
});
