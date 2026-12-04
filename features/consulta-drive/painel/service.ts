export type Scope = { uid: string; workspace: string; ug: string };
export type Candidate = { empenho: string; item: string; unidade: string; saldo: string; preco: string; motivo: string; situacao: string; revisao: number; linha?: number };
export type Pending = {
  emitente?: string; emissao?: string; total?: string;
  serie?: string; accessKey?: string; xml?: boolean;
  // chave é o identificador opaco da pendência; 44 dígitos mantêm a compatibilidade XML legada.
  chave: string; numero: string; origem: string; digest: string; corte: string;
  itens: { descricao: string; unidade: string; quantidade: string; preco: string }[];
  resultado: string; estado: string; revisao: number; conflitos: string[]; candidatos: Candidate[];
  danfe: boolean; justificativa?: string;
};
export interface PanelSource {
  list(scope: Scope): Promise<Pending[]>;
  evidence(scope: Scope, chave: string, format: 'xml' | 'danfe'): Promise<Uint8Array | null>;
  // CAS da revisão da fila (inclui alterações de evidência/sugestão); jamais grava NF ou saldo.
  decide(scope: Scope, chave: string, revision: number, action: 'revisar' | 'rejeitar', reason: string): Promise<boolean>;
}
const pendingId = /^(?:\d{44}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
export async function panelRequest(req: Request, config: {
  enabled: boolean; allowed: Scope; identify: (req: Request) => Promise<Scope>; source?: PanelSource
}) {
  const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
  if (!config.enabled) return json({ erro: 'Painel desativado.' }, 404);
  const who = await config.identify(req);
  const allowed = config.allowed;
  if (!allowed.uid || !allowed.workspace || !allowed.ug || who.uid !== allowed.uid || who.workspace !== allowed.workspace || who.ug !== allowed.ug)
    return json({ erro: 'Acesso restrito ao fundador e à UG autorizada.' }, 403);
  const source = config.source;
  if (!source) return json({ erro: 'Fila de entrada indisponível.' }, 503);
  if (req.method === 'GET') {
    const query = new URL(req.url).searchParams;
    const format = query.get('formato');
    if (!format) return json(await source.list(who));
    if (format !== 'xml' && format !== 'danfe') return json({ erro: 'Formato inválido.' }, 400);
    const chave = query.get('chave') || '';
    if (!pendingId.test(chave)) return json({ erro: 'Chave inválida.' }, 400);
    const bytes = await source.evidence(who, chave, format);
    if (!bytes) return json({ erro: 'Documento indisponível.' }, 404);
    return new Response(new Uint8Array(bytes), { headers: {
      'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="evidencia.' + (format === 'xml' ? 'xml' : 'pdf') + '"',
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'
    } });
  }
  if (req.method !== 'POST') return json({ erro: 'Método inválido.' }, 405);
  const body = await req.json().catch(() => null);
  if (body?.acao === 'confirmar') return json({ erro: 'Confirmação bloqueada até a validação transacional da chave, da pendência e do saldo.' }, 409);
  if (!body || !['rejeitar','revisar'].includes(body.acao) || typeof body.chave !== 'string' || !pendingId.test(body.chave) || !Number.isSafeInteger(body.revisao) || body.revisao < 1
    || typeof body.motivo !== 'string' || !body.motivo.trim() || body.motivo.length > 500)
    return json({ erro: 'Informe a pendência, sua revisão e uma justificativa de até 500 caracteres.' }, 400);
  const changed = await source.decide(who, body.chave, body.revisao, body.acao, body.motivo.trim());
  return changed ? json({ mensagem: 'Decisão registrada na fila.' }) : json({ erro: 'Pendência alterada ou encerrada. Atualize a fila.' }, 409);
}
