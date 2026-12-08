// Read-only guard for the chat confirmation candidate. Not an authorization or a write path.
const fields = ['workspace', 'ug', 'queueId', 'revision', 'pdfSha256', 'issuerCnpj',
  'invoiceNumber', 'series', 'empenhoId', 'empenhoRevision', 'reviewDigest'];

function valid(view) {
  if (!view || typeof view !== 'object' || Array.isArray(view)) return false;
  return fields.every(key => {
    const value = view[key];
    if (key === 'revision' || key === 'empenhoRevision') {
      return Number.isSafeInteger(value) && value >= 0;
    }
    if (typeof value !== 'string' || !value || value.trim() !== value || value.length > 200) return false;
    if (key === 'pdfSha256' || key === 'reviewDigest') return /^[0-9a-f]{64}$/.test(value);
    if (key === 'issuerCnpj') return /^\d{14}$/.test(value);
    if (key === 'invoiceNumber' || key === 'series') return /^\d+$/.test(value);
    return true;
  });
}

// Both views must be constructed server-side: the first from the saved preview,
// the second from current fiscal state. reviewDigest covers the displayed item
// mapping, units, quantities and prices; it is never accepted from a Drive writer.
export function compareChatFiscalPreview(saved, current) {
  if (!valid(saved) || !valid(current)) return { status: 'invalid-preview' };
  if (fields.some(key => saved[key] !== current[key])) return { status: 'stale-preview' };
  return { status: 'same-preview' };
}
