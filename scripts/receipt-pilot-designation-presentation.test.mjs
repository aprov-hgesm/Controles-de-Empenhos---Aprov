import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {referenceMonth,groupCommissionDesignations,nextUnregisteredMonth} from '../features/notas-fiscais/components/commissionPresentation.mjs';
const make=(id,mesReferencia)=>({id,mesReferencia,boletimData:mesReferencia+'-01'});
test('designation ordering: Brazil timezone, current month distinct from future and history, records stay immutable',()=>{
 assert.equal(referenceMonth(new Date('2027-01-01T01:30:00Z')),'2026-12');
 const data=[make('older','2026-05'),make('last','2026-11'),make('future','2027-01'),make('current','2026-12'),make('middle','2026-09'),make('later','2027-02')];
 const before=data.map(c=>c.id);
 const groups=groupCommissionDesignations(data,'2026-12');
 assert.deepEqual(groups.current.map(c=>c.id),['current']);
 assert.deepEqual(groups.upcoming.map(c=>c.id),['later','future']);
 assert.deepEqual(groups.history.map(c=>c.id),['last','middle','older']);
 assert.deepEqual(data.map(c=>c.id),before);
 assert.deepEqual(groupCommissionDesignations(data,'2027-03').current,[]);
 assert.deepEqual(groupCommissionDesignations([],'2026-12'),{current:[],upcoming:[],history:[]});
 assert.equal(nextUnregisteredMonth(data,'2026-12'),'2027-03');
});
test('founder designations present a single visible editor, current first, expandable historical rows and original legacy route',()=>{
 const ui=readFileSync('features/notas-fiscais/components/CommissionRegistry.tsx','utf8');
 assert.match(ui,/if\(founderView\)return/);
 assert.match(ui,/Nova designação/);
 assert.match(ui,/\{formOpen&&registrationForm\}/);
 assert.match(ui,/isCurrent\|\|!!expanded\[com.id\]/);
 assert.ok(ui.indexOf('data-testid="designation-current"')<ui.indexOf('data-testid="designation-history"'));
 assert.match(ui,/aria-expanded=\{open\}/);
 assert.match(ui,/\{renderMemberEmails\?\.\(com\)\}/);
 assert.match(ui,/if \(saved\) \{[\s\S]*setFormOpen\(false\)/);
 assert.match(ui,/\{registrationForm\}/); // original non-founder registry
 const email=readFileSync('features/receipt-pilot/DesignationEmails.tsx','utf8');
 assert.match(email,/useEffect\(\(\)=>/);
 assert.match(email,/action:'designation-emails'/);
 assert.match(email,/action:'designation-save'/);
});
