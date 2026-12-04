'use client';
import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth } from '@/lib/firebase';
import type { Pending } from '@/features/consulta-drive/painel/service';

export default function FounderPanel() {
  const [user, setUser] = useState<User | null | undefined>();
  useEffect(() => onAuthStateChanged(auth, setUser), []);
  return <main className="mx-auto max-w-4xl space-y-5 p-6">
    <h1 className="text-2xl font-bold">Conferência de NF-e</h1>
    {user ? <Queue key={user.uid} user={user}/> : <p>{user === undefined ? 'Verificando sessão…' : 'Entre com a conta fundadora para consultar a fila.'}</p>}
  </main>;
}

function Queue({ user }: { user: User }) {
  const [rows, setRows] = useState<Pending[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(true);
  const [reason, setReason] = useState('');
  const [selected, select] = useState('');
  const row = rows.find(item => item.chave === selected);
  const request = useCallback(async (suffix = '', body?: object) => {
    if (auth.currentUser !== user) throw new Error('Sessão alterada. Entre novamente.');
    const response = await fetch('/api/admin/consulta-drive' + suffix, {
      method: body ? 'POST' : 'GET', cache: 'no-store',
      headers: { Authorization: 'Bearer ' + await user.getIdToken(), 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    });
    if (!response.ok) throw new Error((await response.json()).erro);
    return response;
  }, [user]);
  const reload = useCallback(async () => {
    const response = await request();
    setRows(await response.json());
    setReason('');
  }, [request]);
  const run = useCallback(async (operation: () => Promise<void>) => {
    setBusy(true);
    setMessage('');
    try { await operation(); }
    catch (err) { setRows([]); setMessage(err instanceof Error ? err.message : 'Falha ao consultar o painel.'); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { void run(reload); }, [run, reload]);
  function decide(acao: string) {
    if (!row) return;
    void run(async () => {
      const response = await request('', { acao, chave: row.chave, revisao: row.revisao, motivo: reason });
      const result = await response.json();
      await reload(); setReason(''); setMessage(result.mensagem);
    });
  }
  function download(format: string) {
    if (!row) return;
    void run(async () => {
      const result = await request('?' + new URLSearchParams({ formato: format, chave: row.chave }));
      const url = URL.createObjectURL(await result.blob());
      const link = document.createElement('a');
      link.href = url; link.download = format === 'xml' ? 'evidencia.xml' : 'danfe.pdf'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }
  const button = 'rounded border px-3 py-2 disabled:opacity-50';
  return <>
    <button className={button} disabled={busy} onClick={() => void run(reload)}>Atualizar fila</button>
    <p aria-live="polite">{busy ? 'Consultando…' : message || (!rows.length ? 'Fila vazia.' : '')}</p>
    <ul>{rows.map(r => <li key={r.chave}><button className={button} onClick={() => { select(r.chave); setReason(''); }}>NF {r.numero} · {r.estado}</button></li>)}</ul>
    {row && <section className="space-y-3 rounded border p-4">
      <h2 className="text-xl font-semibold">Evidência da NF {row.numero}</h2>
      <p className="break-all">Chave {row.chave}<br/>Origem {row.origem}<br/>SHA-256 {row.digest}<br/>Dados verificados em {row.corte}</p>
      <button className={button} disabled={busy} onClick={() => download('xml')}>Baixar XML</button>{' '}
      {row.danfe ? <button className={button} disabled={busy} onClick={() => download('danfe')}>Baixar DANFE</button> : 'DANFE ausente'}
      <ul>{row.itens.map((item, index) => <li key={index}>{item.descricao} · {item.quantidade} {item.unidade} · R$ {item.preco} por unidade</li>)}</ul>
      <h3 className="font-semibold">Conciliação por empenho</h3>
      <p>Resultado: {row.resultado === 'unico' ? 'Um empenho compatível (sugestão)' : row.resultado === 'multiplos' ? 'Múltiplos empenhos compatíveis' : row.resultado === 'nenhum' ? 'Nenhum empenho compatível' : 'Revisão manual necessária'}</p>
      <p>Revisão da pendência: {row.revisao}. A leitura é uma sugestão, não uma reserva de saldo. Assinatura e situação fiscal não verificadas.</p>
      {row.candidatos.map((c, index) => <p key={index}><strong>{c.empenho} · {c.situacao === 'compativel' ? 'Compatível' : c.situacao === 'incompativel' ? 'Excluído' : 'Revisão'} · revisão {c.revisao}</strong><br/>{c.item} · saldo {c.saldo} {c.unidade} · R$ {c.preco} por unidade<br/>{c.motivo}</p>)}
      {row.conflitos.map(conflict => <p key={conflict}>{conflict}</p>)}
      {row.justificativa && <p>Última justificativa · {row.justificativa}</p>}
      <label className="block">Justificativa da decisão<textarea className="block w-full rounded border p-2" value={reason} maxLength={500} onChange={e => setReason(e.target.value)}/></label>
      <div className="flex flex-wrap gap-2">{(['revisar','rejeitar'] as const).map(a => <button className={button} key={a} disabled={busy || row.estado === 'rejeitada' || !reason.trim()} onClick={() => decide(a)}>{a === 'revisar' ? 'Registrar revisão manual' : 'Rejeitar pendência'}</button>)}
      <button className={button} disabled>Confirmar cadastro</button></div>
      <p>Confirmação bloqueada até a validação transacional da chave, da pendência e do saldo.</p>
    </section>}
  </>;
}
