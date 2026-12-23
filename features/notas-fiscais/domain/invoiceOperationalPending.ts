import type { Empenho, Invoice } from '../../../lib/types';
import {
  classRequiresTermoRecebimento,
  mergeEmpenhoClassDefinitions,
  type EmpenhoClassDefinition,
} from '../../../lib/empenhoClasses';

export type InvoiceOperationalPendingStage = 'none' | 'commission' | 'ordenador' | 'treasury';

export interface EmpenhoInvoicePendingSummary {
  stage: InvoiceOperationalPendingStage;
  count: number;
  commissionCount: number;
  treasuryCount: number;
  ordenadorCount: number;
  invoiceIds: string[];
  commissionInvoiceIds: string[];
  treasuryInvoiceIds: string[];
  ordenadorInvoiceIds: string[];
  message: string;
}

export function getInvoiceOperationalPendingStage(
  invoice: Invoice,
  empenho: Empenho,
  classDefinitions: EmpenhoClassDefinition[]
): InvoiceOperationalPendingStage {
  const requiresCommission = classRequiresTermoRecebimento(
    empenho.classification,
    classDefinitions
  );

  // localizacaoAtual é a fonte operacional quando existe; as datas permanecem
  // como histórico e servem apenas de fallback para registros legados.
  if (invoice.localizacaoAtual === 'TESOURARIA') {
    return 'none';
  }

  if (invoice.localizacaoAtual === 'ORDENADOR_DESPESAS') {
    return 'ordenador';
  }

  if (invoice.localizacaoAtual === 'COMISSAO') {
    return 'treasury';
  }

  if (invoice.localizacaoAtual === 'APROVISIONAMENTO') {
    return requiresCommission ? 'commission' : 'treasury';
  }

  if (invoice.tesourariaDate) {
    return 'none';
  }

  if (!requiresCommission) {
    return 'treasury';
  }

  return invoice.comissaoDate ? 'treasury' : 'commission';
}

function formatInvoiceReference(invoiceIds: string[]): string {
  const visible = invoiceIds.slice(0, 3).map((id) => `NF #${id}`);
  const extra = Math.max(0, invoiceIds.length - visible.length);
  return `${visible.join(', ')}${extra > 0 ? ` +${extra}` : ''}`;
}

export function summarizeEmpenhoInvoicePending(
  empenho: Empenho,
  invoices: Invoice[],
  classDefinitions: EmpenhoClassDefinition[],
  founderOdEnabled = false
): EmpenhoInvoicePendingSummary {
  const commissionIds: string[] = [];
  const treasuryIds: string[] = [];
  const ordenadorIds: string[] = [];
  for (const invoice of invoices) {
    if (invoice.empenhoId !== empenho.id) continue;
    const stage = getInvoiceOperationalPendingStage(invoice, empenho, classDefinitions);
    if (stage === 'commission') commissionIds.push(invoice.id);
    if (stage === 'treasury') treasuryIds.push(invoice.id);
    if (stage === 'ordenador') ordenadorIds.push(invoice.id);
  }
  const invoiceIds = [...commissionIds, ...ordenadorIds, ...treasuryIds];
  const messages = [
    commissionIds.length && `${formatInvoiceReference(commissionIds)} ${commissionIds.length === 1 ? 'precisa' : 'precisam'} ser enviada${commissionIds.length === 1 ? '' : 's'} à Comissão de Recebimento.`,
    ordenadorIds.length && `${formatInvoiceReference(ordenadorIds)} ${ordenadorIds.length === 1 ? 'está' : 'estão'} no Ordenador de Despesas, aguardando despacho e envio à Tesouraria.`,
    treasuryIds.length && `${formatInvoiceReference(treasuryIds)} ${treasuryIds.length === 1 ? 'aguarda' : 'aguardam'} envio ${founderOdEnabled ? 'ao Ordenador de Despesas' : 'à Tesouraria'}.`,
  ].filter(Boolean);
  return {
    stage: commissionIds.length ? 'commission' : ordenadorIds.length ? 'ordenador' : treasuryIds.length ? 'treasury' : 'none',
    count: invoiceIds.length,
    commissionCount: commissionIds.length,
    ordenadorCount: ordenadorIds.length,
    treasuryCount: treasuryIds.length,
    invoiceIds,
    commissionInvoiceIds: commissionIds,
    ordenadorInvoiceIds: ordenadorIds,
    treasuryInvoiceIds: treasuryIds,
    message: messages.join(' ') || 'Nenhuma Nota Fiscal com pendência de tramitação.',
  };
}

export function buildDefaultInvoicePendingClassDefinitions(
  empenhos: Empenho[]
): EmpenhoClassDefinition[] {
  return mergeEmpenhoClassDefinitions([], empenhos);
}
