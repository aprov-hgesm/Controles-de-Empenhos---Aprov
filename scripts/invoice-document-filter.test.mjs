import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync('features/notas-fiscais/domain/invoiceDocumentFilter.ts', 'utf8');
const exports = {};
new Function('exports', ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(exports);
const { matchesInvoiceDocumentFilter: matches } = exports;
const mirror = { id: 'mirror' };
const fixtures = [
  { id: 'both', requires: true, invoice: {} },
  { id: 'term', requires: true, invoice: { espelhoNotaFiscalPdf: mirror } },
  { id: 'mirror', requires: true, invoice: { termoNumero: 123 } },
  { id: 'complete', requires: true, invoice: { termoNumero: 124, espelhoNotaFiscalPdf: mirror } },
  { id: 'exempt', requires: false, invoice: {} },
  { id: 'exempt-complete', requires: false, invoice: { espelhoNotaFiscalPdf: mirror } },
];
const select = filter => fixtures.filter(f => matches(f.invoice, f.requires, filter)).map(f => f.id);
test('all filters correspond to individual, simultaneous and inclusive missing documents', () => {
  assert.deepEqual(select('all'), fixtures.map(f => f.id));
  assert.deepEqual(select('missing-term'), ['both', 'term']);
  assert.deepEqual(select('missing-mirror'), ['both', 'mirror', 'exempt']);
  assert.deepEqual(select('missing-both'), ['both']);
  assert.deepEqual(select('missing-any'), ['both', 'term', 'mirror', 'exempt']);
});
test('a term generation date alone and historical mirror versions do not satisfy current document record', () => {
  assert.equal(matches({ termoEmissaoDate: '2026-12-30', espelhoNotaFiscalPdfVersions: [mirror] }, true, 'missing-both'), true);
  assert.equal(matches({termoNumero: 5, espelhoNotaFiscalPdf: mirror}, true, 'missing-any'), false);
});
test('view combines filters rather than modifying workflow, stays scoped and resets pagination', () => {
  const view = readFileSync('features/notas-fiscais/components/NotasFiscaisView.tsx', 'utf8');
  assert.match(view, /activeDocumentFilter = founderOdEnabled \? documentFilter : 'all'/);
  assert.match(view, /matchesSearch && matchesMonth && matchesEmpenho && matchesTramitacao\s*&& matchesInvoiceDocumentFilter/);
  assert.match(view, /nfSortOrder, mode, activeDocumentFilter\]/);
  assert.match(view, /aria-pressed=\{activeDocumentFilter === value\}/);
  assert.match(view, /historyRequired && historyTruncated/);
  assert.doesNotMatch(source, /firebase|fetch\(/);
});
