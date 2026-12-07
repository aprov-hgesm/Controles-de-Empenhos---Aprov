import type { Empenho } from '../types';

export interface LinhaFiscal {
  descricao: string;
  unidade: string;
  quantidade: string;
  precoUnitario: string;
  /** Somente código no domínio Item compra, nunca cProd do fornecedor por inferência. */
  itemCompraNumber?: string;
}

export interface NotaParaConciliacao {
  cnpj: string;
  linhas: readonly LinhaFiscal[];
}

const escala = 10;
const zero = BigInt(0);

function decimal(valor: unknown): bigint | undefined {
  if (typeof valor !== 'string' && typeof valor !== 'number') return;
  const s = String(valor);
  if (!/^\d{1,15}(\.\d{1,10})?$/.test(s)) return;
  const [inteiro, fracao = ''] = s.split('.');
  return BigInt(inteiro + fracao.padEnd(escala, '0'));
}

function formatar(valor: bigint) {
  const s = valor.toString().padStart(escala + 1, '0');
  const fracao = s.slice(-escala).replace(/0+$/, '');
  return s.slice(0, -escala) + (fracao ? '.' + fracao : '');
}

const texto = (v: unknown) => typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').toUpperCase() : '';
function cnpj(v: unknown) {
  const s = texto(v).replace(/[.\/-]/g, '');
  return /^\d{14}$/.test(s) ? s : '';
}

function avaliar(ne: Empenho, nota: NotaParaConciliacao) {
  const motivos = new Set<string>();
  const mapeamento: { linha: number; itemId: string; saldoObservado: string; precoUnitario: string }[] = [];
  const solicitado = new Map<string, bigint>();
  let insuficiente = false;
  function revisar(motivo: string) {
    insuficiente = true;
    motivos.add(motivo);
  }
  if (!cnpj(ne.supplierCnpj)) revisar('CNPJ do empenho ausente ou inválido');
  if (!['Ativo', 'Urgente', 'Sem Movimentação'].includes(ne.status)) revisar('Situação do empenho desconhecida');
  if (!Number.isSafeInteger(ne.revision) || Number(ne.revision) < 1) revisar('Revisão do empenho ausente ou inválida');
  const itens = Array.isArray(ne.items) ? ne.items : [];
  if (!itens.length) revisar('Empenho sem itens verificáveis');
  const ids = new Set<string>();
  for (const item of itens) {
    if (!item || !texto(item.id) || ids.has(item.id) || !texto(item.name) || !texto(item.unit) ||
        decimal(item.unitPrice) === undefined || decimal(item.quantity) === undefined || decimal(item.received) === undefined) {
      revisar('Cadastro de item incompleto ou duplicado');
    }
    if (item) ids.add(item.id);
  }
  for (const [indice, linha] of nota.linhas.entries()) {
    const motivo = (mensagem: string) => motivos.add('Linha ' + (indice + 1) + ': ' + mensagem);
    let opcoes = itens.filter(item => item && texto(item.name) === texto(linha.descricao));
    if (!opcoes.length) { motivo('descrição divergente'); continue; }
    if (linha.itemCompraNumber) {
      if (opcoes.some(item => !texto(item.itemCompraNumber))) revisar('Código de compra indisponível para comparação');
      opcoes = opcoes.filter(item => texto(item.itemCompraNumber) === texto(linha.itemCompraNumber));
      if (!opcoes.length) { motivo('código de compra divergente'); continue; }
    }
    opcoes = opcoes.filter(item => texto(item.unit) === texto(linha.unidade));
    if (!opcoes.length) { motivo('unidade divergente'); continue; }
    opcoes = opcoes.filter(item => decimal(item.unitPrice) === decimal(linha.precoUnitario));
    if (!opcoes.length) { motivo('preço unitário divergente'); continue; }
    if (opcoes.length !== 1) { revisar('Mapeamento ambíguo na linha ' + (indice + 1)); continue; }
    const item = opcoes[0];
    const total = decimal(item.quantity), recebido = decimal(item.received);
    if (total === undefined || recebido === undefined || recebido > total) { revisar('Saldo inválido'); continue; }
    const saldo = total - recebido;
    const acumulado = (solicitado.get(item.id) ?? zero) + decimal(linha.quantidade)!;
    solicitado.set(item.id, acumulado);
    mapeamento.push({ linha: indice + 1, itemId: item.id, saldoObservado: formatar(saldo), precoUnitario: linha.precoUnitario });
    if (acumulado > saldo) motivo('saldo insuficiente para a quantidade acumulada');
  }
  return { empenhoId: ne.id, revisao: ne.revision ?? 0, mapeamento, motivos: [...motivos],
    situacao: insuficiente ? 'revisao' : motivos.size ? 'incompativel' : 'compativel' };
}

export function conciliar(nota: NotaParaConciliacao, empenhos: readonly Empenho[]) {
  const emitente = cnpj(nota.cnpj);
  if (!emitente || !nota.linhas?.length || nota.linhas.some(l => !l || !texto(l.descricao) || !texto(l.unidade) ||
      (decimal(l.quantidade) ?? zero) <= zero || decimal(l.precoUnitario) === undefined)) {
    return { resultado: 'revisao', motivos: ['Evidência fiscal incompleta ou precisão não suportada'], candidatos: [] };
  }
  const candidatos = empenhos.filter(ne => ne.status !== 'Encerrado' &&
    (!cnpj(ne.supplierCnpj) || cnpj(ne.supplierCnpj) === emitente)).map(ne => avaliar(ne, nota))
    .sort((a, b) => a.empenhoId < b.empenhoId ? -1 : Number(a.empenhoId > b.empenhoId));
  const compativeis = candidatos.filter(c => c.situacao === 'compativel').length;
  const resultado = compativeis > 1 ? 'multiplos' : candidatos.some(c => c.situacao === 'revisao') ? 'revisao'
    : compativeis === 1 ? 'unico' : 'nenhum';
  return { resultado, candidatos, motivos: [] as string[] };
}
