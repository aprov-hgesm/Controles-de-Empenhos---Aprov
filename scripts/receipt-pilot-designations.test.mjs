import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {designationKey,designationRevision,designationHistory,readDesignationEmails,normalizeDesignationEmails,bindDesignationForTest,designationBindingMatches} from '../lib/server/receipt-pilot/designations.mjs';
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
test('official and homologation manifests use saved normalized accounts and pin metadata.',()=>{
 const source=readFileSync('lib/server/receipt-pilot/service.ts','utf8');
 assert.match(source,/pin\(metadataPath,metadata\?\.updateTime\)/);
 assert.match(source,/requireFiscal\(direct\|\|addresses.every\(Boolean\)/);
 assert.match(source,/direct\?bindDesignationForDirect\(c\):bindDesignationForInstitution\(c,metadata\)/);
 assert.match(source,/email:addresses\[i\]/);
 assert.match(source,/const bound=bindDesignationForTest\(c,metadata\)/);
 assert.match(source,/makeRealTestMembers[^;]+bound\.emails/);
 assert.doesNotMatch(source,/body\.testEmails/);
 assert.match(source,/await designationCurrent\(db,b,tx\)/);
 const ui=readFileSync('features/receipt-pilot/DesignationEmails.tsx','utf8');
 assert.match(ui,/action:'designation-save'/);assert.match(ui,/version:saved.version/);
 assert.match(ui,/loadResult\(result\)/);assert.match(ui,/role="alert"/);
 assert.match(ui,/type="button"/);assert.match(ui,/cursor-pointer/);
 const workspace=readFileSync('features/operational/components/OperationalWorkspace.tsx','utf8');
 assert.match(workspace,/renderMemberEmails=\{c=>/);
 const registry=readFileSync('features/notas-fiscais/components/CommissionRegistry.tsx','utf8');
 assert.match(registry,/renderMemberEmails\?\.\(com\)/);
});

test('a complete saved designation is the only source for a new test; edits invalidate the sealed binding',()=>{
 const emails=['a@gmail.com','b@gmail.com','c@gmail.com','d@gmail.com'];
 const record={updateTime:'2026-12-24T12:00:00Z',data:{commissionId:c.id,revision:designationRevision(c),emails}};
 const bound=bindDesignationForTest(c,record);
 const members=emails.map(email=>({email}));
 assert.deepEqual(bound.emails,emails);
 assert.equal(designationBindingMatches(bound.binding,c,record,members),true);
 assert.equal(designationBindingMatches(bound.binding,c,{...record,updateTime:'2026-12-24T12:01:00Z'},members),false);
 assert.equal(designationBindingMatches(bound.binding,c,{...record,data:{...record.data,emails:['changed@gmail.com',...emails.slice(1)]}},members),false);
 assert.equal(designationBindingMatches(bound.binding,{...c,boletimNumero:'222'},record,members),false);
 assert.equal(designationBindingMatches(bound.binding,c,record,[...members].reverse()),false);
 assert.equal(designationBindingMatches(null,c,null,members),true);
 assert.throws(()=>bindDesignationForTest(c,null),/Salve/);
 assert.throws(()=>bindDesignationForTest(c,{...record,data:{...record.data,emails:['',...emails.slice(1)]}}),/Cadastre/);
});
