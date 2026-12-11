#!/usr/bin/env node
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');
const parser = read('lib/server/empenhoPdfParser.ts');
const compiled = ts.transpileModule(parser, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const api = {};
runInNewContext(compiled, {exports: api, require, Buffer, TextDecoder});
const extract = api.extractPregaoNumberFromText;

test('6ª Bda Inf Bld: identifica PE NR mesmo no meio da observação', () => {
  assert.equal(extract('APROV_CMDO6BDA/CMDO 6ª BDA, PE NR 90049/2025 UASG 160413 UGG, FINALIDADE AQUISICAO DE GENEROS ALIMENTICIOS'), '90049/2025');
  assert.equal(extract('PE   NR 90049 / 2025 - processo 2026.0001'), '90049/2025');
});
test('HGeSM: mantém leitura de PREGÃO ELETRÔNICO, SRP e números do padrão anterior', () => {
  assert.equal(extract('PREGÃO ELETRÔNICO Nº 90013/2025'), '90013/2025');
  assert.equal(extract('Pregao Eletronico 90049/2025'), '90049/2025');
  assert.equal(extract('SRP 90049/2025'), '90049/2025');
  assert.equal(extract('PE Nº 90049/2025 UASG 160413'), '90049/2025');
});
test('não atribui pregão a processo, UASG, NC, contrato ou dispensa sem vínculo', () => {
  assert.equal(extract('PROCESSO 90049/2025 UASG 160413 2026NC412337'), null);
  assert.equal(extract('DISPENSA ELETRONICA NR 90049/2025 CONTRATO 09/2025'), null);
  assert.equal(extract('CONTRATO Nº 90049/2025'), null);
});

test('seletor da NF: busca textual, opções compactas, suporte a teclado e limite visível', () => {
  const picker=read('features/notas-fiscais/components/NfEmpenhoPicker.tsx');
  const view=read('features/notas-fiscais/components/NotasFiscaisView.tsx');
  assert.match(view, /<NfEmpenhoPicker/);
  assert.match(picker, /role="combobox"/);
  assert.match(picker, /role="listbox"/);
  assert.match(picker, /role="option"/);
  assert.match(picker, /ArrowDown|ArrowUp/);
  assert.match(picker, /event.key === 'Escape'/);
  assert.match(picker, /event.key === 'Enter'/);
  assert.match(picker, /matches\.slice\(0, 35\)/);
  assert.match(picker, /emp\.supplierCnpj/);
  assert.match(picker, /emp\.pregao/);
  assert.doesNotMatch(picker, /emp\.description/);
  assert.doesNotMatch(view, /\{emp\.id\} - \{emp\.supplier\} \(\{emp\.description\}\)/);
});

test('observação: editável durante importação PDF e após o registro; persistência pela mesma transação do empenho', () => {
  const view=read('features/empenhos/components/EmpenhosView.tsx');
  const actions=read('features/empenhos/hooks/useEmpenhoActions.ts');
  const host=read('features/operational/components/OperationalWorkspace.tsx');
  assert.match(view, /Editar observação da NE/);
  assert.match(view, /Salvar observação/);
  assert.match(view, /Observação \/ descrição da Nota de Empenho/);
  assert.match(actions, /const handleUpdateEmpenhoDescription = async/);
  assert.match(actions, /await saveEmpenho\(user\.uid, \{ \.\.\.currentEmpenho, description \}\)/);
  assert.match(host, /handleUpdateEmpenhoDescription/);
});

// Exercise the entry used by POST /api/empenhos/parse-ne, without storing real NEs.
function syntheticNe(rows, total = '50,00') {
  const summary = [
    'Nota de Empenho', '160000', '2026', 'NE', '900001',
    'Célula Orçamentária', '1', '123456', '1000000000', '339030', '160000', 'EXEMPLOQR',
    'Data de Emissão', '01/12/2026', 'Ordinário', '00000.000000/2026-00', 'BRL', total,
    '00.000.000/0001-00', 'Fornecedor Fictício', 'Teste 2026NC123456', 'Artigo', '1 de 2',
  ];
  const page = ['Nota de Empenho', 'Lista de Itens', '339030 - MATERIAL DE CONSUMO',
    'Subelemento', '07', '- ALIMENTACAO', ...rows.flat(), '2 de 2'];
  const object = (id, fields) => {
    const stream = fields.map(field => '(' + field + ') Tj').join('\n');
    return id + ' 0 obj\n<< >>\nstream\nBT\n' + stream + '\nET\nendstream\nendobj\n';
  };
  return Buffer.from('%PDF-1.4\n' + object(1, summary) + object(2, page) + '%%EOF', 'latin1');
}

const itemRow = (name, {
  sequence = '001', operation = 'Inclusão', subtotal = '25,00', rowTotal = subtotal,
} = {}) => [
  sequence, subtotal, name, 'Descrição complementar',
  'Data', 'Operação', 'Quantidade', 'Valor Unitário', 'Valor Total',
  '01/12/2026', operation, '2,00000', '12,5000', rowTotal, 'Seq.', 'Descrição', 'Valor do Item',
];

test('PDF SIAFI: lê itens sem prefixo e preserva códigos, sequência e descrição', () => {
  const parsed = api.parseEmpenhoPdfBytes(syntheticNe([
    itemRow('51 - Alimento A'), itemRow('00042 - Alimento B', {sequence: '002'}),
  ]));
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[0].itemCompraNumber, '00051');
  assert.equal(parsed.items[0].name, 'Alimento A Descrição complementar');
  assert.equal(parsed.items[1].itemCompraNumber, '00042');
  assert.equal(parsed.items[1].sequence, '002');
  assert.equal(parsed.items[1].quantity, 2);
  assert.equal(parsed.items[1].unitPrice, 12.5);
  assert.equal(parsed.items[1].declaredTotal, 25);
  assert.equal(parsed.valorTotal, 50);
  assert.equal(parsed.warnings.some(w => /diverge/i.test(w)), false);
});

test('PDF SIAFI: preserva a leitura de Item compra no formato anterior', () => {
  const parsed = api.parseEmpenhoPdfBytes(syntheticNe([itemRow('Item compra: 007 - Material de teste')], '25,00'));
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].id, '00007');
  assert.equal(parsed.items[0].declaredTotal, 25);
});

test('PDF SIAFI: não aceita operação de ajuste ou totais divergentes como item sem prefixo', () => {
  assert.throws(() => api.parseEmpenhoPdfBytes(syntheticNe([
    itemRow('51 - Alimento A', {operation: 'Anulação'}),
  ], '25,00')), /movimentação/);
  assert.throws(() => api.parseEmpenhoPdfBytes(syntheticNe([
    itemRow('51 - Alimento A', {rowTotal: '26,00'}),
  ], '25,00')), /diverge/);
});
