import type { Invoice } from './types';
import { getInvoiceRecordKey } from './invoiceIdentity';

export const INVOICE_HOT_HISTORY_MARKER_ID = 'perf-r3-invoice-hot-history';
export const INVOICE_HOT_HISTORY_SCHEMA_VERSION = 'perf_r3_invoice_hot_history_v1';
export const INVOICE_OPERATIONAL_LOCATIONS = ['APROVISIONAMENTO', 'COMISSAO', 'ORDENADOR_DESPESAS'] as const;

export type InvoiceOperationalLocation = NonNullable<Invoice['localizacaoAtual']>;

export function getInvoiceOperationalLocation(
  invoice: Pick<Invoice, 'localizacaoAtual' | 'comissaoDate' | 'tesourariaDate'>
): InvoiceOperationalLocation {
  if (invoice.localizacaoAtual) return invoice.localizacaoAtual;
  if (invoice.tesourariaDate) return 'TESOURARIA';
  if (invoice.comissaoDate) return 'COMISSAO';
  return 'APROVISIONAMENTO';
}

/**
 * A posição na Tesouraria comprova a conclusão lógica da etapa de tramitação
 * anterior, não a data ou assinatura do despacho. A data histórica disponível
 * é apenas referência e nunca é escrita como ordenadorDate.
 */
export function getInvoiceOdHistory(invoice: Pick<Invoice, 'localizacaoAtual' | 'comissaoDate' | 'tesourariaDate' | 'ordenadorDate'>): {
  completed: boolean;
  date?: string;
  source: 'recorded' | 'treasury-reference' | 'treasury-location' | 'unrecorded';
} {
  const completed = getInvoiceOperationalLocation(invoice) === 'TESOURARIA';
  if (invoice.ordenadorDate) return { completed, date: invoice.ordenadorDate, source: 'recorded' };
  if (completed && invoice.tesourariaDate) return { completed, date: invoice.tesourariaDate, source: 'treasury-reference' };
  if (completed) return { completed, source: 'treasury-location' };
  return { completed, source: 'unrecorded' };
}

export type InvoiceSpedAction = 'send-od' | 'send-treasury' | 'save';

/** Each action stays in the operational card where it belongs. */
export function getInvoiceSpedPlacement(
  location: InvoiceOperationalLocation, requiresTR: boolean, founderOdEnabled: boolean
): { od: InvoiceSpedAction | null; treasury: InvoiceSpedAction | null; treasuryNup: boolean } {
  const readyToForward = location === 'COMISSAO' || (!requiresTR && location === 'APROVISIONAMENTO');
  if (founderOdEnabled) {
    if (readyToForward) return { od: 'send-od', treasury: null, treasuryNup: false };
    if (location === 'ORDENADOR_DESPESAS') return { od: 'save', treasury: 'send-treasury', treasuryNup: false };
    if (location === 'TESOURARIA') return { od: 'save', treasury: null, treasuryNup: false };
    return { od: null, treasury: null, treasuryNup: false };
  }
  return { od: null, treasury: location === 'TESOURARIA' ? 'save' : readyToForward ? 'send-treasury' : null, treasuryNup: true };
}

export function isInvoiceOperationalRealtime(
  invoice: Pick<Invoice, 'localizacaoAtual' | 'comissaoDate' | 'tesourariaDate'>
): boolean {
  return getInvoiceOperationalLocation(invoice) !== 'TESOURARIA';
}

export function mergeInvoiceCollections(
  primary: Invoice[],
  secondary: Invoice[]
): Invoice[] {
  const byKey = new Map<string, Invoice>();

  for (const invoice of secondary) {
    byKey.set(getInvoiceRecordKey(invoice), invoice);
  }
  for (const invoice of primary) {
    byKey.set(getInvoiceRecordKey(invoice), invoice);
  }

  return [...byKey.values()];
}

export interface InvoiceHotHistoryMarker {
  schemaVersion: typeof INVOICE_HOT_HISTORY_SCHEMA_VERSION;
  workspaceId: string;
  status: 'ready';
}

export function isInvoiceHotHistoryMarker(
  value: unknown,
  workspaceId: string
): value is InvoiceHotHistoryMarker {
  if (!value || typeof value !== 'object') return false;
  const marker = value as Partial<InvoiceHotHistoryMarker>;
  return marker.schemaVersion === INVOICE_HOT_HISTORY_SCHEMA_VERSION
    && marker.workspaceId === workspaceId
    && marker.status === 'ready';
}
