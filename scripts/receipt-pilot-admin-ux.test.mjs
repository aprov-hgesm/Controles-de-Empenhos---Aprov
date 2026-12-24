import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
const ui=readFileSync('features/receipt-pilot/ReceiptAdmin.tsx','utf8');
const css=readFileSync('features/receipt-pilot/ReceiptAdmin.module.css','utf8');
test('founder admin visual treatment is scoped and includes accessible selectable NF cards',()=>{
 assert.match(ui,/data-testid="receipt-admin"/);
 assert.match(ui,/styles\.invoiceList/);
 assert.match(ui,/aria-label="Buscar notas por NF, NE ou fornecedor"/);
 assert.match(ui,/disabled=\{!enabled\|\|busy\}/);
 assert.match(ui,/selected\.includes\(id\)/);
 assert.match(ui,/selectedValid=selected\.length>0&&selected\.every/);
 assert.match(css,/data-selected="true"/);
 assert.match(css,/prefers-reduced-motion: reduce/);
 assert.match(css,/focus-visible/);
 assert.match(css,/cursor: not-allowed/);
});
test('select all respects current filter, skips unavailable PDFs, preserves hidden selection and removes duplicates',()=>{
 assert.match(ui,/visibleSelectable=visibleInvoices\.filter\(n=>selectableIds\.has/);
 assert.match(ui,/allVisibleSelected=visibleSelectable\.length>0&&visibleSelectable\.every/);
 assert.match(ui,/old\.filter\(id=>!visibleSelectable\.includes\(id\)\)/);
 assert.match(ui,/new Set\(\[\.\.\.old,\.\.\.visibleSelectable\]\)/);
 assert.match(ui,/selectedTotal=selectable\.filter/);
});
test('rename keeps the existing founder-only navigation key and progress indicators',()=>{
 const nav=readFileSync('components/layout/AppSidebar.tsx','utf8');
 const transition=readFileSync('components/layout/OperationalSurfaceTransition.tsx','utf8');
 assert.match(nav,/receiptsEnabled && <button type="button" data-testid="nav-comissoes-recebimento"/);
 assert.match(nav,/<span>Comissões<\/span>/);
 assert.match(transition,/comissoes_recebimento: 'COMISSÕES'/);
 assert.match(ui,/>Comissões<\/h1>/);
 assert.match(ui,/aria-busy=\{busy\|\|initialLoading\}/);
 assert.match(ui,/busyRef\.current/);
});
