import type { Invoice } from '../../../lib/types';

export type InvoiceDocumentFilter = 'all' | 'missing-term' | 'missing-mirror' | 'missing-both' | 'missing-any';

/**
 * Filtro de visualização: usa os mesmos dados já carregados pelos cartões.
 * Termo dispensado pela classe não é pendência; versões antigas de um
 * espelho não substituem o anexo atual. Não consulta Drive nem Firestore.
 */
export function matchesInvoiceDocumentFilter(
  invoice: Pick<Invoice, 'termoNumero' | 'espelhoNotaFiscalPdf'>,
  requiresTerm: boolean,
  filter: InvoiceDocumentFilter,
): boolean {
  const missingTerm = requiresTerm && !invoice.termoNumero;
  const missingMirror = !invoice.espelhoNotaFiscalPdf;
  switch (filter) {
    case 'missing-term': return missingTerm;
    case 'missing-mirror': return missingMirror;
    case 'missing-both': return missingTerm && missingMirror;
    case 'missing-any': return missingTerm || missingMirror;
    default: return true;
  }
}
