import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readPublishedSupplyUnits, resolveEmpenhoSupplyUnits } from '../lib/server/empenhoSupplyUnits.ts';
import { parseEmpenhoPdfBytes } from '../lib/server/empenhoPdfParser.ts';

const header = '<h3>Código da UASG: 160413</h3><b>Pregão Eletrônico Nº 90049/2025</b>';
const row = (id, unit) => `<b>${id} - ALIMENTO</b><br>Detalhes<br>Quantidade: 250<br>Unidade de fornecimento: ${unit}<br>`;
const result = {
  codigoCompraPublica: '16041305900492025', modalidadeContratacao:'PREGAO', pregao:'90049/2025',
  warnings:[], items:[
    {itemCompraNumber:'00049', name:'Uva Niágara', unit:'Quilograma', quantity:250},
    {itemCompraNumber:'00063', name:'Manjerona', unit:'', quantity:250},
    {itemCompraNumber:'00066', name:'Cebolinha e salsa', unit:'', quantity:500},
  ],
};

test('obtém unidades por item da contratação certa, sem inferir pelo nome', () => {
  const html = header + row(49, 'Quilograma') + row(63, 'Unidade') + row(66, 'Molho') + '<footer>Voltar</footer>';
  assert.deepEqual([...readPublishedSupplyUnits(html, '160413', '900492025')], [[49,'QUILOGRAMA'],[63,'UNIDADE'],[66,'MOLHO']]);
  assert.equal(readPublishedSupplyUnits(html, '160416', '900492025').size, 0);
  assert.equal(readPublishedSupplyUnits(html, '160413', '900502025').size, 0);
  assert.equal(readPublishedSupplyUnits(header + row(63,'Unidade') + row(63,'Molho'), '160413', '900492025').has(63), false);
});

test('unidade impressa prevalece; consulta só preenche faltantes, sem alterar descritivo ou saldos', async () => {
  const out = await resolveEmpenhoSupplyUnits(result, async (url, options) => {
    assert.equal(url.hostname,'comprasnet.gov.br');
    assert.equal(url.searchParams.get('numprp'),'900492025');
    assert.equal(options.redirect, 'error');
    return new Response(header + row(49,'UN') + row(63,'Unidade') + row(66,'Molho'));
  });
  assert.deepEqual(out.items.map(i=>i.unit), ['Quilograma','UNIDADE','MOLHO']);
  assert.deepEqual(out.items.map(({unit,...rest})=>rest), result.items.map(({unit,...rest})=>rest));
  assert.deepEqual(out.warnings, []);
});

test('indisponibilidade e referência incompleta não atribuem unidade padrão', async () => {
  const out = await resolveEmpenhoSupplyUnits(result, async () => { throw new Error('indisponível'); });
  assert.deepEqual(out.items.map(i=>i.unit), ['Quilograma','','']);
  assert.match(out.warnings[0], /não localizada/);
  let called = false;
  await resolveEmpenhoSupplyUnits({...result, pregao:'90049/2026'}, async () => { called = true; });
  assert.equal(called,false);
});

test('parser mantém a validação do arquivo de origem', () => {
  assert.throws(() => parseEmpenhoPdfBytes(Buffer.from('sem PDF e sem empenho')), /PDF válido/);
});
