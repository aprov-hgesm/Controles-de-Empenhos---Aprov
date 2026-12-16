export type Scope = { uid: string; workspace: string; ug: string };
export type Candidate = { empenho: string; item: string; unidade: string; saldo: string; preco: string; motivo: string; situacao: string; revisao: number; linha?: number };
export type FiscalDraft={emitente:string;destinatario:string;serie:string;numero:string;data:string;total:string;itens:{description:string;unit:string;quantity:string;price:string}[]};
export type ReviewCommitment={id:string;supplier:string;revision:number;items:{id:string;name:string;unit:string;price:string;balance:string}[]};
export type Pending = {
  empenhosRevisao?:ReviewCommitment[];
  automaticException?: boolean;
  reabrivel?: boolean;
  excluivel?: boolean;
  correcao?:FiscalDraft;
  gmailThreadId?: string; neInformada?: string;
  emitente?: string; emissao?: string; total?: string;
  serie?: string; accessKey?: string; xml?: boolean; confirmavel?: boolean;
  // chave é o identificador opaco da pendência; 44 dígitos mantêm a compatibilidade XML legada.
  chave: string; numero: string; origem: string; digest: string; corte: string;
  itens: { descricao: string; unidade: string; quantidade: string; preco: string }[];
  resultado: string; estado: string; revisao: number; conflitos: string[]; candidatos: Candidate[];
  danfe: boolean; justificativa?: string;
};
export interface PanelSource {
  list(scope: Scope): Promise<Pending[]>;
  evidence(scope: Scope, chave: string, format: 'xml' | 'danfe'): Promise<Uint8Array | null>;
  discard?(scope:Scope,id:string,revision:number):Promise<boolean>;
  reopen?(scope:Scope,id:string,revision:number):Promise<boolean>;
  correct?(scope:Scope,id:string,revision:number,metadata:unknown,reason:string):Promise<boolean>;
  resolve?(scope:Scope,id:string,revision:number,empenho:string,empenhoRevision:number,quantities:unknown):Promise<{state:string;recordKey:string}>;
  confirm?(scope:Scope,id:string,revision:number,empenho:string,empenhoRevision:number):Promise<{state:string;recordKey:string}>;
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
  if(body?.acao==='excluir'){
    if(!source.discard)return json({erro:'Exclusão indisponível.'},409);
    if(typeof body.chave!=='string'||!pendingId.test(body.chave)||!Number.isSafeInteger(body.revisao)||body.revisao<1)return json({erro:'Pendência ou revisão inválida.'},400);
    return await source.discard(who,body.chave,body.revisao)?json({mensagem:'Pendência excluída. Você pode cadastrar a NF novamente. Nenhum saldo foi alterado.'}):json({erro:'Pendência alterada ou já cadastrada. Atualize a fila.'},409);
  }
  if(body?.acao==='reabrir'){
    if(!source.reopen)return json({erro:'Reabertura indisponível.'},409);
    if(typeof body.chave!=='string'||!pendingId.test(body.chave)||!Number.isSafeInteger(body.revisao)||body.revisao<1)return json({erro:'Pendência ou revisão inválida.'},400);
    return await source.reopen(who,body.chave,body.revisao)?json({mensagem:'Pendência reaberta para conferência humana; nenhuma baixa efetuada.'}):json({erro:'Pendência alterada ou sem original verificável.'},409);
  }
  if(body?.acao==='resolver'){
    if(!source.resolve)return json({erro:'Cadastro assistido indisponível.'},409);
    if(typeof body.chave!=='string'||!pendingId.test(body.chave)||!Number.isSafeInteger(body.revisao)||body.revisao<1||typeof body.empenho!=='string'||!Number.isSafeInteger(body.empenhoRevision)||body.empenhoRevision<1||!Array.isArray(body.quantities)||!body.quantities.length||body.quantities.length>100)return json({erro:'Confira o empenho e as quantidades.'},400);
    const result=await source.resolve(who,body.chave,body.revisao,body.empenho,body.empenhoRevision,body.quantities);
    return json({mensagem:result.state==='existente'?'NF já registrada. Nenhuma nova baixa.':'Nota Fiscal cadastrada com PDF.',...result});
  }
  if(body?.acao==='corrigir'){
    if(!source.correct)return json({erro:'Correção indisponível.'},409);
    if(typeof body.chave!=='string'||!pendingId.test(body.chave)||!Number.isSafeInteger(body.revisao)||body.revisao<1||
      (body.motivo!==undefined&&(typeof body.motivo!=='string'||body.motivo.length>500))||!body.metadata||body.metadata.reviewed!==true||body.metadata.seriesVerified!==true)
      return json({erro:'Confira os dados e a série no original.'},400);
    const changed=await source.correct(who,body.chave,body.revisao,body.metadata,typeof body.motivo==='string'?body.motivo.trim():'Dados conferidos pelo usuário.');
    return changed?json({mensagem:'Dados corrigidos. Confira a conciliação antes de confirmar o cadastro.'}):json({erro:'Pendência alterada.'},409);
  }
  if (body?.acao === 'confirmar') {
    if(!source.confirm)return json({ erro: 'Confirmação bloqueada até a validação transacional da chave, da pendência e do saldo.' }, 409);
    if(typeof body.chave!=='string'||!pendingId.test(body.chave)||!Number.isSafeInteger(body.revisao)||body.revisao<1||typeof body.empenho!=='string'||!Number.isSafeInteger(body.empenhoRevision)||body.empenhoRevision<0)
      return json({erro:'Selecione a pendência e a revisão do empenho conferido.'},400);
    const result=await source.confirm(who,body.chave,body.revisao,body.empenho,body.empenhoRevision);
    return json({mensagem:result.state==='existente'?'NF já registrada. Nenhuma nova baixa.':'Nota Fiscal registrada com PDF.',...result});
  }
  if (!body || !['rejeitar','revisar'].includes(body.acao) || typeof body.chave !== 'string' || !pendingId.test(body.chave) || !Number.isSafeInteger(body.revisao) || body.revisao < 1
    || (body.motivo!==undefined&&(typeof body.motivo!=='string'||body.motivo.length>500)))
    return json({ erro: 'Informe a pendência e sua revisão.' }, 400);
  const changed = await source.decide(who, body.chave, body.revisao, body.acao, typeof body.motivo==='string'&&body.motivo.trim()?body.motivo.trim():body.acao==='rejeitar'?'Pendência rejeitada pelo usuário.':'Revisão solicitada pelo usuário.');
  return changed ? json({ mensagem: 'Decisão registrada na fila.' }) : json({ erro: 'Pendência alterada ou encerrada. Atualize a fila.' }, 409);
}
