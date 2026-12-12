import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { conciliar, conciliarEntradaFiscal, extrairReferenciasNe } from '../lib/consulta-drive/conciliacao.ts';

const cnpj = '00000000000000';
const linha = { descricao: 'Item sintético', unidade: 'KG', quantidade: '0.1000', precoUnitario: '1.2000000000' };
const nota = { cnpj, linhas: [linha], observacao: 'NE inexistente' };
const item = { id: 'a', name: linha.descricao, unit: 'KG', quantity: 0.3, received: 0.1, unitPrice: 1.2 };
const ne = { id: 'teste', status: 'Ativo', supplierCnpj: cnpj, revision: 1, items: [item] };
const comparar = (alteracoes, fiscal = nota) => conciliar(fiscal, [{ ...ne, items: [{ ...item, ...alteracoes }] }]);
test('NE na observação não restringe a busca e o saldo decimal é exato', () => {
  for (const observacao of [undefined, 'NE inexistente', 'outra NE']) {
    const r = conciliar({ ...nota, observacao }, [ne]);
    assert.equal(r.resultado, 'unico');
    assert.equal(r.candidatos[0].mapeamento[0].saldoObservado, '0.2');
  }
});
for (const [campo, valor, motivo] of [
  ['name', 'Outro', 'descrição'], ['unitPrice', 1.2000000001, 'preço'],
  ['unit', 'G', 'unidade'], ['received', 0.3, 'saldo'],
]) test('Divergência de ' + campo, () => {
  const r = comparar({ [campo]: valor });
  assert.equal(r.resultado, 'nenhum');
  assert.match(r.candidatos[0].motivos[0], new RegExp(motivo));
});
test('Agrega linhas repetidas antes de aceitar saldo', () => {
  for (const [n, esperado] of [[2, 'unico'], [3, 'nenhum']]) {
    assert.equal(comparar({}, { ...nota, linhas: Array(n).fill(linha) }).resultado, esperado);
  }
});
test('Código comparável, legado e mapeamento ambíguo', () => {
  const fiscal = { ...nota, linhas: [{ ...linha, itemCompraNumber: '001' }] };
  assert.equal(comparar({ itemCompraNumber: '002' }, fiscal).resultado, 'nenhum');
  assert.equal(comparar({}, fiscal).resultado, 'revisao');
  assert.equal(comparar({ itemCompraNumber: '001' }, fiscal).resultado, 'unico');
  assert.equal(conciliar(nota, [{ ...ne, items: [item, { ...item, id: 'b' }] }]).resultado, 'revisao');
  assert.equal(conciliar(nota, [ne, { ...ne, id: 'legado', supplierCnpj: undefined }]).resultado, 'revisao');
});
test('Múltiplos, divisão entre empenhos e evidência fiscal incompleta', () => {
  assert.equal(conciliar(nota, [ne, { ...ne, id: 'b' }]).resultado, 'multiplos');
  const outra = { ...linha, descricao: 'Outro' };
  assert.equal(conciliar({ ...nota, linhas: [linha, outra] }, [ne,
    { ...ne, id: 'b', items: [{ ...item, name: outra.descricao }] }]).resultado, 'nenhum');
  assert.equal(comparar({}, { ...nota, linhas: [{ ...linha, quantidade: '' }] }).resultado, 'revisao');
});
test('Entrada do servidor verifica o escopo e relê revisão e saldo atuais', async () => {
  const mockUrl = 'data:text/javascript,' + encodeURIComponent(
    'export const collection=(db,...path)=>({db,path});export const getDocsFromServer=({db,path})=>db.ler(path);');
  const hooks = registerHooks({ resolve(id, ctx, next) {
    if (id === 'firebase/firestore') return { url: mockUrl, shortCircuit: true };
    return next(id.endsWith('/consulta-drive/conciliacao') ? id + '.ts' : id, ctx);
  } });
  try {
    const { consultarConciliacao } = await import('../lib/server/consultaDriveConciliacao.ts');
    let atual = ne, leituras = 0, autorizacoes = 0;
    const escopo = { workspaceId: 'workspace-teste', ug: 'ug-teste' };
    const autorizar = async () => ({ ...escopo, numero: ++autorizacoes, db: { ler(path) {
      leituras++;
      assert.deepEqual(path, ['workspaces', escopo.workspaceId, 'empenhos']);
      return { docs: [{ id: ne.id, data: () => atual }] };
    } } });
    const pendencia = { ...escopo, nota };
    for (const campo of ['workspaceId', 'ug']) {
      await assert.rejects(consultarConciliacao(autorizar, { ...pendencia, [campo]: 'outra' }), /escopo/);
    }
    assert.equal(leituras, 0);
    const antes = await consultarConciliacao(autorizar, pendencia);
    atual = { ...ne, revision: 2, items: [{ ...item, received: 0.3 }] };
    const depois = await consultarConciliacao(autorizar, pendencia);
    assert.equal(antes.resultado, 'unico');
    assert.equal(depois.resultado, 'nenhum');
    assert.equal(depois.candidatos[0].revisao, 2);
    assert.equal(leituras, 2);
    assert.equal(autorizacoes, 4);
    assert.ok(Number.isFinite(Date.parse(depois.lidoEm)));
  } finally { hooks.deregister(); }
});

const ne207 = { ...ne, id: '2026NE000207' };
const ne208 = { ...ne, id: '2026NE208' };
const curta = { ...linha, descricao: 'Rótulo curto do fornecedor', unidade: 'quilo' };

test('Entrada: referencia a NE do e-mail e do PDF com a mesma identidade canônica', () => {
  assert.deepEqual(extrairReferenciasNe('Segue NF, referente à 2026 NE 000207. Cotação 2026NE000207.'), ['2026NE000207']);
  const r = conciliarEntradaFiscal({...nota, linhas: [curta]}, [ne207, ne208], ['2026NE207', '2026NE000207']);
  assert.equal(r.resultado,'unico');
  assert.equal(r.candidatos[0].empenhoId,ne207.id);
  assert.equal(r.candidatos[0].mapeamento[0].itemId,item.id);
});

test('Entrada: NE inexistente, de outro fornecedor, encerrada ou conflitante não cai em outro empenho', () => {
  for (const [empenhos, referencias, motivo] of [
    [[ne207], ['2026NE208'], /não encontrada/],
    [[ne207,ne208], ['2026NE207','2026NE208'], /divergem/],
    [[{ ...ne207, supplierCnpj: '12345678900000' },ne208], ['2026NE207'], /CNPJ/],
    [[{ ...ne207, status:'Encerrado' },ne208], ['2026NE207'], /encerrada/],
    [[ne207,{...ne207,id:'2026NE207'}], ['2026NE207'], /Mais de um/],
  ]) {
    const r = conciliarEntradaFiscal(nota,empenhos,referencias);
    assert.equal(r.resultado,'revisao'); assert.match(r.motivos[0],motivo);
  }
});

test('Entrada: preço exato e unidade, com saldo acumulado antes de sugerir a NF', () => {
  for(const [linhas,motivo] of [
    [[{...curta,precoUnitario:'1.200001'}],/preço/],
    [[{...curta,unidade:'G'}],/unidade/],
    [[curta,curta,curta],/saldo/],
  ]){
    const r=conciliarEntradaFiscal({...nota,linhas},[ne207],['2026NE207']);
    assert.equal(r.resultado,'revisao');assert.match(r.motivos[0],motivo);
  }
});

test('Entrada: empate não se resolve por saldo; descrição exata e código equivalente podem distinguir', () => {
  const b={...item,id:'b',name:'Outro item',quantity:0.1,received:0.1,itemCompraNumber:'00002'};
  const a={...item,itemCompraNumber:'00001'};
  const ns=[{...ne207,items:[a,b]}];
  assert.equal(conciliarEntradaFiscal({...nota,linhas:[curta]},ns,['2026NE207']).resultado,'revisao');
  assert.equal(conciliarEntradaFiscal(nota,ns,['2026NE207']).resultado,'unico');
  assert.equal(conciliarEntradaFiscal({...nota,linhas:[{...curta,itemCompraNumber:'1'}]},ns,['2026NE207']).resultado,'unico');
  assert.match(conciliarEntradaFiscal({...nota,linhas:[{...curta,descricao:'Outro item',itemCompraNumber:'1'}]},ns,['2026NE207']).motivos[0], /outro item/);
});

test('Entrada sem NE: usa semelhança, CNPJ, vigência e saldo integral para selecionar um candidato', () => {
  const a={...item,name:'Arroz parboilizado tipo 1 pacote 5 kg'};
  const nf={...nota,linhas:[{...linha,descricao:'Arroz parboilizado 5 kg'}]};
  const es=[{...ne207,items:[a]}, {...ne208,items:[{...a,received:0.3}]}, {...ne208,id:'2026NE00999',items:[a],status:'Encerrado'}];
  const r=conciliarEntradaFiscal(nf,es);
  assert.equal(r.resultado,'unico');
  assert.equal(r.candidatos.find(c=>c.situacao==='compativel').empenhoId,ne207.id);
  assert.equal(conciliarEntradaFiscal(nf,[es[0],{...ne208,items:[a]}]).resultado,'multiplos');
  assert.equal(conciliar(nf,[es[0]]).resultado,'nenhum');
});

test('Entrada sem NE: mesmo preço não basta para outro produto ou tamanho de embalagem', () => {
  const a={...item,name:'Arroz parboilizado tipo 1 pacote 5 kg'};
  for (const descricao of ['Arroz branco tipo 1 pacote 5 kg','Arroz parboilizado 1 kg','Rótulo curto do fornecedor']) {
    const nf={...nota,linhas:[{...linha,descricao}]};
    assert.notEqual(conciliarEntradaFiscal(nf,[{...ne207,items:[a]}]).resultado,'unico');
  }
});

test('Entrada sem NE harmoniza grafia de capacidade, não converte medidas físicas', () => {
  const p={...item,name:'Garrafa térmica de Inox 1,80 L com pressão'};
  const nf={...nota,linhas:[{...linha,descricao:'Garrafa térmica inox 1,8L pressão'}]};
  assert.equal(conciliarEntradaFiscal(nf,[{...ne207,items:[p]}]).resultado,'unico');
  for(const forma of ['1,08 L','1800 mL','2 L']){
    const x={...nf,linhas:[{...nf.linhas[0],descricao:'Garrafa térmica inox '+forma+' pressão'}]};
    assert.notEqual(conciliarEntradaFiscal(x,[{...ne207,items:[p]}]).resultado,'unico');
  }
});


test('NE explícita: UN genérica da DANFE não veta produto inequívoco do empenho',()=>{
 const uva={...item,id:'uva',name:'FRUTA, TIPO UVA NIAGARA ROSADA, APRESENTACAO NATURAL',unit:'kg',quantity:250,received:0,unitPrice:9.48};
 const manjerona={...item,id:'manjerona',name:'CONDIMENTO, TIPO MANJERONA, APRESENTACAO NATURAL',unit:'kg',quantity:250,received:0,unitPrice:3.9};
 const compromisso={...ne207,items:[uva,manjerona]};
 const nf={cnpj,linhas:[{descricao:'uva',unidade:'KG',quantidade:'40',precoUnitario:'9.48'},{descricao:'MANJERONA',unidade:'UN',quantidade:'91',precoUnitario:'3.90'}]};
 const r=conciliarEntradaFiscal(nf,[compromisso],['2026NE207']);
 assert.equal(r.resultado,'unico');assert.deepEqual(r.candidatos[0].mapeamento.map(x=>x.itemId),['uva','manjerona']);
 assert.notEqual(conciliarEntradaFiscal(nf,[compromisso]).resultado,'unico');
 assert.notEqual(conciliarEntradaFiscal({...nf,linhas:[nf.linhas[0],{...nf.linhas[1],descricao:'PRODUTO'}]},[compromisso],['2026NE207']).resultado,'unico');
 assert.notEqual(conciliarEntradaFiscal(nf,[{...compromisso,items:[uva,manjerona,{...manjerona,id:'outra'}]}],['2026NE207']).resultado,'unico');
 assert.notEqual(conciliarEntradaFiscal(nf,[{...compromisso,items:[uva,{...manjerona,received:200}]}],['2026NE207']).resultado,'unico');
 assert.notEqual(conciliarEntradaFiscal({...nf,linhas:[nf.linhas[0],{...nf.linhas[1],unidade:'G'}]},[compromisso],['2026NE207']).resultado,'unico');
});
