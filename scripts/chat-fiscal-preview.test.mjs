import test from 'node:test';
import assert from 'node:assert/strict';
import { compareChatFiscalPreview } from '../lib/consulta-drive/chatFiscalPreview.mjs';

const preview = Object.freeze({
  workspace: 'demo-aprov', ug: '000001', queueId: 'demo-queue-1', revision: 1,
  pdfSha256: 'a'.repeat(64), issuerCnpj: '00000000000001', invoiceNumber: '10',
  series: '1', empenhoId: '2026NE1', empenhoRevision: 2, reviewDigest: 'b'.repeat(64),
});

test('accepts identical server previews without mutating them', () => {
  assert.deepEqual(compareChatFiscalPreview(preview, { ...preview }), { status: 'same-preview' });
});
test('requires new review if identity, scope, PDF, fiscal revision or reviewed items change', () => {
  const changes = {
    workspace: 'demo-other', ug: '000002', queueId: 'demo-queue-2', revision: 2,
    pdfSha256: 'c'.repeat(64), issuerCnpj: '00000000000002', invoiceNumber: '11',
    series: '2', empenhoId: '2026NE2', empenhoRevision: 3, reviewDigest: 'd'.repeat(64),
  };
  for (const [key, value] of Object.entries(changes)) {
    assert.equal(compareChatFiscalPreview(preview, { ...preview, [key]: value }).status, 'stale-preview', key);
  }
});
test('rejects missing fields, malformed hashes and nonnumeric revisions', () => {
  for (const input of [undefined, {}, { ...preview, series: '' },
    { ...preview, pdfSha256: 'short' }, { ...preview, revision: '1' }]) {
    assert.equal(compareChatFiscalPreview(preview, input).status, 'invalid-preview');
    assert.equal(compareChatFiscalPreview(input, preview).status, 'invalid-preview');
  }
});
