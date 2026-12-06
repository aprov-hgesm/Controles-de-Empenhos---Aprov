import { createHash } from 'node:crypto';
import type { PanelSource, Pending, Scope } from './service';

export function syntheticPanel(): PanelSource {
  const chave = '0'.repeat(43) + '1';
  const xml = new TextEncoder().encode('<ExemploSintetico><numero>001</numero><item unidade="UN" quantidade="2" preco="5.00">Item A</item></ExemploSintetico>');
  const example: Pending = {
    chave, numero: '001', emitente: '11111111000191', emissao: '2026-01-10T08:00:00-03:00', total: '10.00', origem: 'Entrada simulada / exemplo.xml', digest: createHash('sha256').update(xml).digest('hex'),
    corte: '2026-01-10T12:00:00Z', itens: [{ descricao: 'Item A', unidade: 'UN', quantidade: '2', preco: '5,00' }],
    resultado: 'multiplos', estado: 'revisão manual', revisao: 1, danfe: false, conflitos: ['Dois empenhos compatíveis. Identifique a evidência adicional antes do cadastro.'],
    candidatos: [
      ...['NE-A','NE-B'].map(empenho => ({ empenho, item: 'Item A', linha: 1, unidade: 'UN', saldo: '4', preco: '5,00', situacao: 'compativel', revisao: 1, motivo: 'Item, unidade, preço e saldo compatíveis.' })),
      { empenho: 'NE-C', item: 'Item A', unidade: 'CX', saldo: '1', preco: '8,00', situacao: 'incompativel', revisao: 1, motivo: 'Unidade e preço divergentes.' }
    ]
  };
  const rows = new Map<string, Pending>();
  function row(scope: Scope) {
    const key = JSON.stringify([scope.uid, scope.workspace, scope.ug]);
    if (!rows.has(key)) rows.set(key, structuredClone(example));
    return rows.get(key)!;
  }
  return {
    async list(scope) { return [structuredClone(row(scope))]; },
    async evidence(scope, key, format) { return row(scope).chave === key && format === 'xml' ? xml : null; },
    async decide(scope, key, revision, action, reason) {
      const current = row(scope);
      if (current.chave !== key || current.revisao !== revision || current.estado === 'rejeitada') return false;
      current.estado = action === 'rejeitar' ? 'rejeitada' : 'revisão manual';
      current.justificativa = reason;
      current.revisao++;
      return true;
    }
  };
}
