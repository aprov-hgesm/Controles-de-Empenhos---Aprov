'use client';
import React from 'react';
import { AlertTriangle, ArrowLeft, CheckCircle2, ChevronRight, FileDown, FileText, Loader2, LockKeyhole, RefreshCw, Search, ShieldCheck, Trash2 } from 'lucide-react';
import type { Pending, FiscalDraft } from './service';
import { FiscalDraftEditor } from './FiscalDraftEditor';
import { AssistedInvoiceForm } from './AssistedInvoiceForm';
import { dateLabel, decimal, group, keepDrafts, matches, status, type Drafts, type Group } from './presentation';

const card='min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5';
const button='inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50';
const primary='inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#00288e] px-4 py-2 text-sm font-bold text-white hover:bg-[#1e40af] disabled:cursor-not-allowed disabled:opacity-50';
const field='min-h-11 w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-[#0b1c30] focus:border-[#00288e] focus:ring-1 focus:ring-[#00288e]';
const groups: {id: Group;label:string}[]=[{id:'acao',label:'Precisa de ação'},{id:'conferencia',label:'Em conferência'},{id:'tratadas',label:'Tratadas'}];
const tone=(value:string)=>value==='success'?'border-emerald-200 bg-emerald-50 text-emerald-800':value==='warning'?'border-amber-200 bg-amber-50 text-amber-900':'border-slate-200 bg-slate-100 text-slate-700';
const Badge=({label,value}:{label:string;value:string})=><span className={'inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold '+tone(value)}>{value==='success'?<CheckCircle2 size={14} aria-hidden/>:value==='warning'?<AlertTriangle size={14} aria-hidden/>:<FileText size={14} aria-hidden/>}{label}</span>;
const Metric=({label,value}:{label:string;value:string})=><div className="min-w-0"><dt className="text-xs font-medium text-slate-600">{label}</dt><dd className="break-words text-sm font-bold tabular-nums text-slate-900">{value}</dd></div>;

export function PanelFrame({children}:{children:React.ReactNode}) {
  return <div className="min-h-screen bg-[#f8f9ff] text-[#0b1c30]">
    <div className="border-b border-white/10 bg-[#020817] text-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-8">
        <div className="flex min-w-0 items-center gap-3"><span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-blue-300/20 bg-blue-500/10"><FileText className="text-blue-200" aria-hidden/></span><div><p className="font-mono text-xs font-bold tracking-wider text-blue-200">EMPROVEX // ADMIN</p><h1 className="font-montserrat text-lg font-extrabold sm:text-xl">Conferência de NF-e</h1></div></div>
        <a href="/admin" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/20 px-3 text-sm font-bold text-slate-200 hover:bg-white/10"><ArrowLeft size={16} aria-hidden/> Administração</a>
      </div>
    </div>
    <main className="mx-auto max-w-7xl space-y-4 px-4 py-5 sm:px-8 sm:py-7">{children}</main>
  </div>;
}
export class PanelError extends Error { constructor(public statusCode:number,message:string){super(message);} }
const accessError=(error:unknown)=>error instanceof PanelError&&[401,403].includes(error.statusCode);
const pilotPending=(error:unknown)=>error instanceof PanelError&&error.statusCode===404&&error.message==='Painel desativado.';
export type Transport=(suffix?:string,body?:object)=>Promise<Response>;
type State={rows:Pending[]; selected:string; query:string; filter:Group|'todas'; drafts:Drafts; busy:boolean; loading:boolean; error:string; restricted:boolean; notice:string; actionError?:string; reject:boolean};
export class FounderQueue extends React.Component<{request:Transport;exceptionsOnly?:boolean},State> {
  state:State={rows:[],selected:'',query:'',filter:'todas',drafts:{},busy:false,loading:true,error:'',restricted:false,notice:'',reject:false};
  private alive=false;
  private running=false;
  private detail=React.createRef<HTMLHeadingElement>();
  componentDidMount(){this.alive=true;void this.run(()=>this.reload());}
  componentWillUnmount(){this.alive=false;}
  private async reload(){
    const response=await this.props.request();
    const all:Pending[]=await response.json();
    const rows=this.props.exceptionsOnly?all.filter(r=>group(r)!=='tratadas'||(r.automaticException&&r.reabrivel)):all;
    if(this.alive)this.setState(previous=>({rows,selected:rows.some(r=>r.chave===previous.selected)?previous.selected:'',drafts:keepDrafts(previous.drafts,rows),loading:false,restricted:false,reject:false}));
  }
  private async run(operation:()=>Promise<void>){
    if(this.running)return;
    this.running=true;
    this.setState({busy:true,error:'',notice:'',actionError:'',reject:false});
    try{await operation();}
    catch(error){
      const restricted=accessError(error);
      if(this.alive)this.setState(previous=>({rows:[],drafts:restricted?{}:previous.drafts,selected:restricted?'':previous.selected,restricted,loading:false,error:restricted?'Acesso exclusivo da conta fundadora.':pilotPending(error)?'Fila aguardando a liberação da integração.':error instanceof Error?error.message:'Não foi possível concluir a operação.'}));
    }finally{this.running=false;if(this.alive)this.setState({busy:false});}
  }
  private choose(row:Pending){
    this.setState({selected:row.chave,reject:false},()=>{this.detail.current?.focus({preventScroll:true});if(window.matchMedia('(max-width: 1023px)').matches)this.detail.current?.scrollIntoView({block:'start'});});
  }
  private decide(row:Pending,acao:'revisar'|'rejeitar'){
    if(group(row)==='tratadas')return;
    void this.run(async()=>{
      const response=await this.props.request('',{acao,chave:row.chave,revisao:row.revisao,motivo:acao==='rejeitar'?'Pendência rejeitada pelo usuário.':'Revisão solicitada pelo usuário.'});
      const result=await response.json();
      if(this.alive)this.setState(previous=>({drafts:Object.fromEntries(Object.entries(previous.drafts).filter(([key])=>key!==row.chave))}));
      try{await this.reload();}catch(error){if(accessError(error))throw error;throw new Error('Decisão registrada. Atualize a fila para verificar o resultado. '+(error instanceof Error?error.message:''));}
      if(this.alive)this.setState({notice:result.mensagem});
    });
  }
  private discard(row:Pending){
    if(!row.excluivel||!window.confirm('Excluir esta pendência? O PDF será preservado e você poderá cadastrar a nota do zero. Nenhum saldo será alterado.'))return;
    void this.run(async()=>{const response=await this.props.request('',{acao:'excluir',chave:row.chave,revisao:row.revisao});const result=await response.json();await this.reload();if(this.alive)this.setState({notice:result.mensagem});});
  }
  private reopen(row:Pending){
    if(!row.reabrivel||!window.confirm('Reabrir esta pendência para conferência? Nenhuma baixa será efetuada até o cadastro confirmado.'))return;
    void this.run(async()=>{const response=await this.props.request('',{acao:'reabrir',chave:row.chave,revisao:row.revisao});const result=await response.json();await this.reload();if(this.alive)this.setState({notice:result.mensagem,filter:'todas'});});
  }
  private correct(row:Pending,metadata:FiscalDraft & {reviewed:true;seriesVerified:true},motivo:string){
    void this.run(async()=>{
      const response=await this.props.request('',{acao:'corrigir',chave:row.chave,revisao:row.revisao,metadata,motivo});
      const result=await response.json();await this.reload();if(this.alive)this.setState({notice:result.mensagem});
    });
  }
  private resolve(row:Pending,empenho:string,empenhoRevision:number,quantities:{itemId:string;quantity:string}[]){
    void this.run(async()=>{try{const response=await this.props.request('',{acao:'resolver',chave:row.chave,revisao:row.revisao,empenho,empenhoRevision,quantities});const result=await response.json();await this.reload();if(this.alive)this.setState({notice:result.mensagem});}catch(error){if(accessError(error))throw error;const message=error instanceof Error?error.message:'Não foi possível cadastrar a NF.';await this.reload();if(this.alive)this.setState({actionError:message});}});
  }
  private discardButton(row:Pending,busy:boolean){
    return row.excluivel?<button type="button" className={button+' border-rose-200 text-rose-800 w-full sm:w-auto'} disabled={busy} onClick={()=>this.discard(row)}><Trash2 size={16} aria-hidden/> Excluir pendência</button>:null;
  }
  private viewPdf(row:Pending){
    const target=window.open('','_blank');if(!target){this.setState({error:'Autorize pop-ups para visualizar o PDF.'});return;}target.opener=null;
    void this.run(async()=>{try{const response=await this.props.request('?'+new URLSearchParams({formato:'danfe',chave:row.chave}));const blob=new Blob([await response.arrayBuffer()],{type:'application/pdf'});const url=URL.createObjectURL(blob);if(target.closed){URL.revokeObjectURL(url);return;}target.location.replace(url);setTimeout(()=>URL.revokeObjectURL(url),5*60_000);}catch(e){target.close();throw e;}});
  }
  private confirm(row:Pending,selectedEmpenho?:string){
    const candidates=row.candidatos.filter(c=>c.situacao==='compativel'&&(!selectedEmpenho||c.empenho===selectedEmpenho));
    const ids=[...new Set(candidates.map(c=>c.empenho))];
    if(!row.confirmavel||ids.length!==1||!candidates.length)return;
    if(!window.confirm('Confirmar o cadastro desta Nota Fiscal e a baixa dos itens conferidos?'))return;
    void this.run(async()=>{
      const response=await this.props.request('',{acao:'confirmar',chave:row.chave,revisao:row.revisao,empenho:ids[0],empenhoRevision:candidates[0].revisao});
      const result=await response.json();await this.reload();if(this.alive)this.setState({notice:result.mensagem});
    });
  }
  private download(row:Pending,format:'xml'|'danfe'){
    void this.run(async()=>{
      const response=await this.props.request('?'+new URLSearchParams({formato:format,chave:row.chave}));
      const blob=await response.blob();
      if(!this.alive)return;
      const url=URL.createObjectURL(blob);
      const link=document.createElement('a');link.href=url;link.download=format==='xml'?'evidencia.xml':'danfe.pdf';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    });
  }
  render(){
    const {rows,query,filter,selected,busy,loading,error,restricted,notice,reject}=this.state;
    if(this.props.exceptionsOnly&&!loading&&(restricted||(!rows.length&&!error&&!notice)||error==='Fila aguardando a liberação da integração.'))return null;
    const visible=rows.filter(r=>matches(r,query)&&(filter==='todas'||group(r)===filter));
    const row=visible.find(r=>r.chave===selected);
    const actionDisabled=busy||!row||group(row)==='tratadas';
    return <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><p className="flex items-center gap-2 text-xs font-bold text-slate-600"><ShieldCheck size={16} aria-hidden/> Área exclusiva do fundador</p><h2 className="mt-1 text-xl font-extrabold">{this.props.exceptionsOnly?"Notas fiscais que precisam de atenção":"Fila de pré-cadastro"}</h2><p className="mt-1 text-sm text-slate-600">Confira a nota, compare o empenho e registre a análise.</p></div>
        <button className={button} disabled={busy} onClick={()=>void this.run(()=>this.reload())}><RefreshCw size={16} aria-hidden/> Atualizar fila</button>
      </div>
      {busy&&<p role="status" className="flex items-center gap-2 text-sm font-medium text-slate-600"><Loader2 size={16} className="motion-safe:animate-spin" aria-hidden/>{loading?'Carregando fila…':'Atualizando dados…'}</p>}
      {error&&<section role={error==='Fila aguardando a liberação da integração.'?'status':'alert'} className={card+(error==='Fila aguardando a liberação da integração.'?' border-blue-100 bg-blue-50':' border-rose-200 bg-rose-50')}><p className={'flex items-center gap-2 font-bold '+(error==='Fila aguardando a liberação da integração.'?'text-[#00288e]':'text-rose-900')}><AlertTriangle size={18} aria-hidden/>{error}</p><p className="mt-2 text-sm text-slate-700">{restricted?'Entre com a conta fundadora autorizada. Nenhum documento foi exibido.':error==='Fila aguardando a liberação da integração.'?'A conexão e o primeiro teste do servidor precisam ser concluídos. Nenhuma nota ou saldo será alterado nesta etapa.':'Nenhum dado antigo será usado para decidir. Tente atualizar a fila.'}</p><button className={button+' mt-3'} disabled={busy} onClick={()=>{this.setState({restricted:false});void this.run(()=>this.reload());}}>Tentar novamente</button></section>}
      {notice&&<p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-bold text-emerald-800">{notice}</p>}
      {!loading&&!error&&!restricted&&<>
        <div className="grid grid-cols-3 gap-2 sm:gap-3">{groups.map(g=><button key={g.id} aria-pressed={filter===g.id} onClick={()=>this.setState({filter:filter===g.id?'todas':g.id})} className={card+' flex flex-col items-start justify-between gap-1 text-left sm:flex-row sm:items-center sm:gap-3 '+(filter===g.id?'ring-2 ring-[#00288e]':'hover:border-blue-300')}><span className="text-xs font-bold sm:text-sm">{g.label}</span><span className="text-xl font-extrabold tabular-nums text-[#00288e]">{rows.filter(r=>group(r)===g.id).length}</span></button>)}</div>
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(280px,340px)_minmax(0,1fr)]">
          <section className={card+' scroll-mt-4'} id="nf-lista" aria-label="Lista de notas">
            <div className="mb-3 flex items-center justify-between gap-2"><h2 className="font-extrabold">Notas fiscais</h2><span className="text-xs text-slate-600">{visible.length} de {rows.length}</span></div>
            <label htmlFor="nf-search" className="text-xs font-bold text-slate-700">Buscar nota, CNPJ ou empenho</label>
            <div className="relative mt-1"><Search size={18} className="pointer-events-none absolute left-3 top-3.5 text-slate-500" aria-hidden/><input id="nf-search" className={field+' pl-10'} value={query} onChange={e=>this.setState({query:e.target.value})} placeholder="Ex.: 123 ou NE-001"/></div>
            {filter!=='todas'&&<button className={button+' mt-2 w-full'} onClick={()=>this.setState({filter:'todas'})}>Mostrar todas</button>}
            {!visible.length&&<p className="py-8 text-center text-sm text-slate-600">{rows.length?'Nenhuma nota corresponde à busca.':'Nenhuma nota na fila.'}</p>}
            {groups.map(g=>{const items=visible.filter(r=>group(r)===g.id);return items.length>0&&<div key={g.id} className="mt-4 space-y-2"><h3 className="text-xs font-bold text-slate-600">{g.label}</h3>{items.map(r=>{const st=status(r);return <button key={r.chave} aria-pressed={r.chave===selected} onClick={()=>this.choose(r)} className={'w-full min-w-0 rounded-xl border p-3 text-left '+(r.chave===selected?'border-[#00288e] bg-blue-50 ring-1 ring-[#00288e]':'border-slate-200 hover:bg-slate-50')}><div className="flex items-center justify-between gap-2"><strong className="break-all text-base text-[#00288e]">NF {r.numero}</strong><ChevronRight size={17} className="shrink-0 text-slate-500" aria-hidden/></div><p className="mt-1 break-all text-xs text-slate-700">Fornecedor: {r.emitente||'Não informado'}</p><p className="mb-2 text-xs text-slate-600">Emissão: {dateLabel(r.emissao)}</p><Badge label={st.label} value={st.tone}/><p className="mt-2 text-xs leading-relaxed text-slate-600">{st.next}</p></button>;})}</div>;})}
          </section>
          {row&&row.automaticException&&row.correcao&&group(row)!=='tratadas'?<section className="min-w-0 space-y-3" aria-label="Cadastro assistido"><h2 ref={this.detail} tabIndex={-1} className="sr-only">NF {row.numero}</h2>{this.state.actionError&&<p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-bold text-rose-800">{this.state.actionError}</p>}<AssistedInvoiceForm key={row.chave+':'+row.revisao} row={row} busy={busy} onSave={(ne,rev,qs)=>this.resolve(row,ne,rev,qs)} onView={()=>this.viewPdf(row)} onDownload={()=>this.download(row,'danfe')} onReject={()=>this.setState({reject:true})}/>{this.discardButton(row,busy)}{reject&&<div className={card}><p className="text-sm font-bold">Encerrar esta pendência sem cadastrar a NF?</p><div className="mt-2 flex gap-2"><button className={button+' text-rose-800'} disabled={busy} onClick={()=>this.decide(row,'rejeitar')}>Sim, rejeitar</button><button className={button} onClick={()=>this.setState({reject:false})}>Cancelar</button></div></div>}<FiscalDraftEditor key={'corr-'+row.chave+':'+row.revisao} draft={row.correcao} busy={busy} save={(metadata,motivo)=>this.correct(row,metadata,motivo)}/></section>:row?<section className="min-w-0 space-y-4" aria-label="Detalhe da nota">
            <div className={card}><a href="#nf-lista" className="mb-2 inline-flex min-h-11 items-center gap-2 text-sm font-bold text-[#00288e] lg:hidden"><ArrowLeft size={16} aria-hidden/> Voltar à lista</a><h2 ref={this.detail} tabIndex={-1} className="scroll-mt-4 break-all text-xl font-extrabold">NF {row.numero} <span className="text-sm font-medium text-slate-600">· {row.itens.length} {row.itens.length===1?'item':'itens'}</span></h2><div className="mt-2"><Badge label={status(row).label} value={status(row).tone}/></div><dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3"><Metric label="Fornecedor (CNPJ)" value={row.emitente||'Não informado'}/>{row.serie!==undefined&&<Metric label="Documento / série" value={row.serie==='NFSE'?'NFS-e (sem série NF-e)':row.serie||'Não identificada'}/>}<Metric label="Emissão" value={dateLabel(row.emissao)}/><Metric label="Total da NF" value={decimal(row.total,true)}/></dl><div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm"><p className="flex items-center gap-2 font-bold text-[#00288e]"><LockKeyhole size={16} aria-hidden/> {row.confirmavel?'Cadastro condicionado à confirmação':'Cadastro e baixa de saldo bloqueados'}</p><p className="mt-1 text-slate-700">{status(row).next} {row.confirmavel?'A confirmação revalida a identidade, a revisão e o saldo no servidor.':'Confira e corrija a evidência para liberar a confirmação.'}</p><a href="#nf-decisao" className="mt-2 inline-flex min-h-11 items-center font-bold text-[#00288e] underline">Ir à decisão</a></div></div>
            <div className={card}><h3 className="font-extrabold">Itens da nota</h3><div className="mt-3 space-y-3">{row.itens.map((i,n)=><div key={n} className="rounded-xl border border-slate-200 p-3"><p className="break-words text-sm font-bold">{n+1}. {i.descricao}</p><dl className="mt-2 grid grid-cols-2 gap-3"><Metric label="Quantidade da NF" value={decimal(i.quantidade)+' '+i.unidade}/><Metric label="Preço unitário da NF" value={decimal(i.preco,true)}/></dl></div>)}</div></div>
            <div className={card}><h3 className="font-extrabold">Comparação com empenhos</h3><p className="mt-1 text-sm text-slate-600">Saldo observado em {dateLabel(row.corte,true)} (Brasília). Não é uma reserva de saldo.</p>{row.conflitos.map((c,n)=><p key={n} className="mt-2 break-words rounded-lg border border-amber-200 bg-amber-50 p-2 text-sm text-amber-900">{c}</p>)}{!row.candidatos.length&&<p className="mt-3 text-sm text-slate-600">Nenhum candidato disponível para comparar.</p>}{[...new Set(row.candidatos.map(c=>c.empenho))].sort((a,b)=>Number(!row.candidatos.some(c=>c.empenho===a&&c.situacao==='compativel'))-Number(!row.candidatos.some(c=>c.empenho===b&&c.situacao==='compativel'))).map(id=>{const candidates=row.candidatos.filter(c=>c.empenho===id);const first=candidates[0];return <div key={id} className="mt-3 rounded-xl border border-slate-200 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><strong className="break-all text-sm text-[#00288e]">{id}</strong><Badge label={first.situacao==='compativel'?'Compatível':first.situacao==='incompativel'?'Incompatível':'Revisão'} value={first.situacao==='compativel'?'success':'warning'}/></div>{candidates.map((c,n)=>{const i=c.linha?row.itens[c.linha-1]:undefined;return <div key={n} className="mt-3 border-t border-slate-200 pt-3"><p className="break-words text-sm font-bold">{i?c.linha+'. '+i.descricao:c.item}</p><dl className="mt-2 grid grid-cols-2 gap-3"><Metric label="Quantidade da NF" value={i?decimal(i.quantidade)+' '+i.unidade:'Não mapeada'}/><Metric label="Saldo observado" value={c.saldo==='—'?'Não informado':decimal(c.saldo)+' '+c.unidade}/><Metric label="Preço unitário da NF" value={decimal(i?.preco,true)}/><Metric label="Preço comparado" value={decimal(c.preco,true)}/></dl><p className="mt-2 break-words text-sm text-slate-700">{c.motivo}</p></div>;})}<p className="mt-2 text-xs text-slate-600">Revisão do empenho: {first.revisao}</p></div>;})}<p className="mt-3 text-xs text-slate-600">O número escrito na nota não comprova o vínculo com um empenho. Campos não mapeados não são inferidos.</p></div>
            <div className={card}><h3 className="font-extrabold">Documentos e procedência</h3><p className="mt-2 break-words text-sm text-slate-700">Origem: {row.origem}</p>{row.neInformada&&<p className="mt-1 text-sm text-slate-700">NE informada: {row.neInformada}</p>}{row.gmailThreadId&&<a className="mt-2 inline-block text-sm font-semibold text-blue-700 underline" target="_blank" rel="noopener noreferrer" href={'https://mail.google.com/mail/u/?authuser=aprov1hgesm%40gmail.com#all/'+encodeURIComponent(row.gmailThreadId)}>Abrir e-mail no Gmail</a>}<div className="mt-3 flex flex-wrap gap-2">{row.danfe?<button className={button} disabled={busy} onClick={()=>this.download(row,'danfe')}><FileDown size={16} aria-hidden/> Baixar PDF</button>:<span className="self-center text-sm text-slate-600">DANFE não disponível</span>}{row.xml!==false&&<button className={button} disabled={busy} onClick={()=>this.download(row,'xml')}><FileDown size={16} aria-hidden/> Baixar XML</button>}</div><details className="mt-3 rounded-xl border border-slate-200 p-3"><summary className="min-h-8 cursor-pointer rounded font-bold text-sm focus-visible:outline-2 focus-visible:outline-blue-600">Dados técnicos da evidência</summary><p className="mt-2 break-all text-xs text-slate-700">Chave de acesso: {row.accessKey||(/^\d{44}$/.test(row.chave)?row.chave:'Não informada (opcional)')}</p><p className="mt-2 break-all text-xs text-slate-700">SHA-256: {row.digest}</p><p className="mt-2 text-xs text-slate-700">Revisão da pendência: {row.revisao}. Assinatura e situação fiscal não verificadas.</p></details></div>
            {row.correcao&&<FiscalDraftEditor key={row.chave+':'+row.revisao} draft={row.correcao} busy={busy} save={(metadata,motivo)=>this.correct(row,metadata,motivo)}/>}
            <div id="nf-decisao" className={card+' scroll-mt-4'}><h3 className="font-extrabold">Próximo passo</h3><div className="mt-3">{this.discardButton(row,busy)}</div>{row.reabrivel&&<button className={primary+' mt-3 w-full'} disabled={busy} onClick={()=>this.reopen(row)}>Reabrir pendência para cadastrar</button>}<p className="mt-1 text-sm text-slate-600">Registrar revisão mantém a nota na fila. Rejeitar encerra a pendência. Somente confirmar cadastro efetiva a baixa.</p>{group(row)!=='tratadas'&&<><div className="mt-3 grid gap-2 sm:grid-cols-2"><button className={primary} disabled={actionDisabled} onClick={()=>this.decide(row,'revisar')}>Registrar revisão manual</button><button className={button+' text-rose-800'} disabled={actionDisabled} onClick={()=>this.setState({reject:true})}>Rejeitar pendência</button></div>{reject&&<div role="group" aria-label="Confirmar rejeição" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3"><p className="text-sm font-bold text-rose-900">Encerrar esta pendência?</p><div className="mt-2 flex flex-wrap gap-2"><button className={button} disabled={actionDisabled} onClick={()=>this.decide(row,'rejeitar')}>Sim, rejeitar</button><button className={button} onClick={()=>this.setState({reject:false})}>Cancelar</button></div></div>}</>}<button className={button+' mt-3 w-full'} disabled={busy||!row.confirmavel||group(row)==='tratadas'||new Set(row.candidatos.filter(c=>c.situacao==='compativel').map(c=>c.empenho)).size!==1} onClick={()=>this.confirm(row)} aria-describedby="nf-block"><LockKeyhole size={16} aria-hidden/> Confirmar cadastro</button>{row.automaticException&&row.confirmavel&&[...new Set(row.candidatos.filter(c=>c.situacao==="compativel").map(c=>c.empenho))].length>1&&<div className="mt-2 space-y-2">{[...new Set(row.candidatos.filter(c=>c.situacao==="compativel").map(c=>c.empenho))].map(ne=><button key={ne} className={button+" w-full"} disabled={busy} onClick={()=>this.confirm(row,ne)}>Cadastrar na NE {ne}</button>)}</div>}<p id="nf-block" className="mt-2 text-xs text-slate-600">{row.confirmavel?'Confirmação humana; o servidor revalida todos os dados.':'Indisponível até validação transacional da chave, da pendência e do saldo.'}</p></div>
          </section>:<section className={card+' text-center'}><FileText className="mx-auto mb-2 text-slate-400" aria-hidden/><h2 className="font-extrabold">Selecione uma nota</h2><p className="mt-1 text-sm text-slate-600">Os itens, a conciliação e as ações aparecem aqui.</p></section>}
        </div>
      </>}
    </>;
  }
}
