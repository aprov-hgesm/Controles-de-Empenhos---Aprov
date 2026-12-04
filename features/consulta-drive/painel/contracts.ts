import type { Pending, Scope } from './service';

type Fiscal = { chave: string; emitente: string; numero: string; itens: {
  xProd: string; uCom: string; qCom: string; vUnCom: string;
}[] };
type Ingress = { workspace: string; ug: string; nota: Fiscal; hash: string; estado: string };
type Evidence = { workspace: string; ug: string; chave: string; origem: string; hash: string; resultado: string };
type Reconciliation = { workspaceId: string; ug: string; lidoEm: string; resultado: string; motivos: string[]; candidatos: {
  empenhoId: string; revisao: number; situacao: string; motivos: string[];
  mapeamento: { linha: number; itemId: string; saldoObservado: string; precoUnitario: string }[];
}[] };

export function fiscalForComparison(nota: Fiscal) {
  return { cnpj: nota.emitente, linhas: nota.itens.map(i => ({
    descricao: i.xProd, unidade: i.uCom, quantidade: i.qCom, precoUnitario: i.vUnCom
  })) };
}

// O chamador obtém revisão e justificativa do armazenamento de decisões da fila.
export function projectPending(scope: Scope, entry: Ingress, evidence: Evidence[], comparison: Reconciliation,
  decision: { revisao: number; justificativa?: string }): Pending {
  if (scope.workspace !== entry.workspace || scope.ug !== entry.ug ||
      scope.workspace !== comparison.workspaceId || scope.ug !== comparison.ug)
    throw new Error('Pendência ou conciliação fora da UG autorizada.');
  const { nota } = entry;
  const refs = evidence.filter(e => e.workspace === scope.workspace && e.ug === scope.ug && e.chave === nota.chave);
  const origin = refs.find(e => e.hash === entry.hash && e.resultado === 'XML recebido');
  const conflitos = [...comparison.motivos, ...refs.filter(e => e.resultado === 'Conflito de conteúdo').map(e => e.resultado + ' · ' + e.origem)];
  if (comparison.resultado === 'multiplos') conflitos.push('Múltiplos empenhos compatíveis.');
  if (comparison.resultado === 'nenhum') conflitos.push('Nenhum empenho compatível.');
  if (comparison.resultado === 'revisao') conflitos.push('Conciliação exige revisão manual.');
  return {
    chave: nota.chave, numero: nota.numero, origem: origin?.origem || 'Origem indisponível', digest: entry.hash,
    corte: comparison.lidoEm, estado: entry.estado, ...decision, conflitos,
    danfe: refs.some(e => e.resultado === 'PDF vinculado'),
    itens: nota.itens.map(i => ({ descricao: i.xProd, unidade: i.uCom, quantidade: i.qCom, preco: i.vUnCom })),
    candidatos: comparison.candidatos.flatMap(c => {
      const shared = { empenho: c.empenhoId, situacao: c.situacao, revisao: c.revisao,
        motivo: c.motivos.join(' · ') || 'Item, unidade, preço e saldo compatíveis.' };
      return c.mapeamento.length ? c.mapeamento.map(m => ({ ...shared, item: m.itemId,
        unidade: nota.itens[m.linha - 1]?.uCom || 'indisponível', saldo: m.saldoObservado, preco: m.precoUnitario }))
        : [{ ...shared, item: 'Sem mapeamento', unidade: '—', saldo: '—', preco: '—' }];
    })
  };
}
