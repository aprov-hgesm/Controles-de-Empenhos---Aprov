import type { ParsedEmpenhoPdfResult } from './empenhoPdfParser';

// Only the public purchase ID goes to the fixed government hostname.
const officialUrl = 'https://comprasnet.gov.br/ConsultaLicitacoes/download/download_editais_detalhe.asp';
const maxHtmlBytes = 1_500_000;
const unresolvedWarning = 'Unidade de fornecimento não localizada para um ou mais itens. Confira no edital/ata da compra antes de salvar; não use a unidade da NF como padrão.';

function fold(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
}

export function readPublishedSupplyUnits(html: string, uasg: string, purchase: string): Map<number, string> {
  const text = html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(?:nbsp|#160);/gi, ' ')
    .replace(/&([a-z])(acute|grave|circ|tilde|cedil|uml);/gi, '$1')
    .replace(/&#(?:186|176);|&ordm;|&deg;/gi, 'º')
    .replace(/\s+/g, ' ');
  const normalized = fold(text);
  if (!/^\d{6}$/.test(uasg) || !/^\d{5}20\d{2}$/.test(purchase)) return new Map();
  if (!new RegExp('CODIGO DA UASG\\s*:\\s*' + uasg + '\\b').test(normalized)
    || !new RegExp('PREGAO ELETR.NICO\\s+N[^0-9]{0,5}' + purchase.slice(0, 5) + '/' + purchase.slice(5) + '\\b').test(normalized)) {
    return new Map();
  }
  // Each listing entry begins with item number/title, not the CATMAT description.
  const headers = [...normalized.matchAll(/(?:^|\s)(\d{1,5})\s+-\s+(?=[A-Z][A-Z -])/g)];
  const units = new Map<number, string>();
  const seen = new Set<number>();
  for (let i = 0; i < headers.length; i++) {
    const id = Number(headers[i][1]);
    const start = headers[i].index! + headers[i][0].length;
    const block = normalized.slice(start, headers[i + 1]?.index ?? normalized.length);
    const m = /QUANTIDADE\s*:\s*[\d.,]+\s+UNIDADE DE FORNECIMENTO\s*:\s*([A-Z][A-Z0-9.,/() -]{0,47}?)(?=\s+(?:ITENS DE MATERIAL|VOLTAR|FECHAR|DOWNLOAD|EDITAL|RESULTADO)\b|\s*$)/.exec(block);
    if (seen.has(id)) units.delete(id);
    else if (m) units.set(id, m[1].trim());
    seen.add(id);
  }
  return units;
}

async function boundedDocument(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > maxHtmlBytes) return '';
      chunks.push(next.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const bytes = Buffer.concat(chunks);
  try { return new TextDecoder('utf-8', {fatal: true}).decode(bytes); }
  catch { return new TextDecoder('windows-1252').decode(bytes); }
}

export async function resolveEmpenhoSupplyUnits(result: ParsedEmpenhoPdfResult, request = fetch): Promise<ParsedEmpenhoPdfResult> {
  if (result.items.every(item => item.unit.trim())) return result;
  let published = new Map<number, string>();
  const ref = /^(\d{6})(05)(\d{5})(20\d{2})$/.exec(result.codigoCompraPublica ?? '');
  if (ref && result.modalidadeContratacao === 'PREGAO' && result.pregao === ref[3] + '/' + ref[4]) {
    const [, uasg, , number, year] = ref;
    const url = new URL(officialUrl);
    url.search = new URLSearchParams({coduasg: uasg, modprp: '5', numprp: number + year}).toString();
    try {
      const response = await request(url, {redirect: 'error', signal: AbortSignal.timeout(3500)});
      if (response.ok) published = readPublishedSupplyUnits(await boundedDocument(response), uasg, number + year);
    } catch { /* Official page unavailable: leave the unit for documented review. */ }
  }
  const items = result.items.map(item => ({
    ...item,
    unit: item.unit.trim() || (/^\d{1,5}$/.test(item.itemCompraNumber) ? published.get(Number(item.itemCompraNumber)) : '') || '',
  }));
  return {
    ...result,
    items,
    warnings: [
      ...result.warnings,
      ...(items.some(item => !item.unit) ? [unresolvedWarning] : []),
    ],
  };
}
