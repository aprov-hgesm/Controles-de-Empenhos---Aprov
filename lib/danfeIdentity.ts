// Identidade fiscal v2. Não altera chaves históricas nem presume série ausente.
import { isValidSupplierCnpj, normalizeSupplierCnpj } from './invoiceIdentity';
export type FiscalIdentity = { emitente: string; serie: string; numero: string };
function digits(value: unknown, max: number, nonzero: boolean): string | null {
  if (typeof value !== 'string' || !new RegExp('^\\d{1,' + max + '}$').test(value.trim())) return null;
  const n = value.trim().replace(/^0+(?=\d)/, '');
  return nonzero && n === '0' ? null : n;
}
export function fiscalIdentity(input: {emitente?: string | null; serie?: string | null; numero?: string | null}): FiscalIdentity | null {
  const emitente = normalizeSupplierCnpj(input.emitente);
  const serie = digits(input.serie,3,false), numero = digits(input.numero,9,true);
  return emitente && isValidSupplierCnpj(emitente) && serie !== null && numero !== null ? {emitente,serie,numero} : null;
}
export function fiscalKey(identity: FiscalIdentity): string {
  const valid = fiscalIdentity(identity);
  if (!valid) throw Error('Identidade fiscal incompleta.');
  return 'nf_' + valid.emitente + '_' + valid.serie + '_' + valid.numero;
}
export function fiscalNumberGroup(identity: FiscalIdentity): string {
  return identity.emitente + '_' + identity.numero;
}
export function classifyFiscalCollision(candidate: FiscalIdentity, existing: {emitente?: string | null; serie?: string | null; numero?: string | null; seriesVerified?: boolean}, seriesVerified: boolean): 'distinct'|'same'|'review' {
  const cnpj = normalizeSupplierCnpj(existing.emitente);
  const number = digits(existing.numero,9,true);
  if (number !== candidate.numero) return 'distinct';
  if (!cnpj) return 'review';
  if (cnpj !== candidate.emitente) return 'distinct';
  const old = fiscalIdentity(existing);
  if (!old) return 'review';
  if (old.serie === candidate.serie) return 'same';
  return seriesVerified && existing.seriesVerified === true ? 'distinct' : 'review';
}
