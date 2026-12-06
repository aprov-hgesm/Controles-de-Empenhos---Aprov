'use client';

import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { usePathname } from 'next/navigation';
import type { User } from 'firebase/auth';
import { CheckCircle2, ChevronDown, HardDrive, Loader2, LogOut, RefreshCw, ShieldCheck, TriangleAlert, X } from 'lucide-react';
import { OfflineBackupPanel } from './OfflineBackupPanel';
import { useWorkspaceDriveStorage } from '../../hooks/useWorkspaceDriveStorage';
import type { ResolvedWorkspaceContext } from '../../lib/workspaceContext';

const WorkspaceBackupSection = lazy(() =>
  import('./WorkspaceBackupSection').then(module => ({ default: module.WorkspaceBackupSection }))
);
type ToastType = 'success' | 'error' | 'info';
interface WorkspaceDriveControlProps {
  user: User | null;
  workspaceContext: ResolvedWorkspaceContext;
  onNotify?: (message:string,type?:ToastType)=>void;
}

export function WorkspaceDriveControl({user,workspaceContext,onNotify}:WorkspaceDriveControlProps) {
  const [open,setOpen]=useState(false);
  const [mounted,setMounted]=useState(false);
  const [position,setPosition]=useState<CSSProperties>({});
  const triggerRef=useRef<HTMLButtonElement>(null);
  const panelRef=useRef<HTMLDivElement>(null);
  const pathname=usePathname();
  const {settings,session,status,loading,error,connect,disconnect,clearError}=useWorkspaceDriveStorage(user,workspaceContext);
  const notify=onNotify||(()=>undefined);
  const isConnected=status==='connected';
  const isConfigured=status==='configured-disconnected'||isConnected;
  const statusLabel=status==='loading'?'Carregando':isConnected?'Drive conectado':isConfigured?'Drive configurado':'Configurar Drive';
  const scopeKey=user?.uid+'|'+('workspaceId' in workspaceContext?workspaceContext.workspaceId:'');
  const close=()=>{setOpen(false);};
  useEffect(()=>{setOpen(false);},[pathname,scopeKey]);
  useEffect(()=>{
    if(!open)return;
    const place=()=>{
      const rect=triggerRef.current?.getBoundingClientRect();
      if(!rect)return;
      const width=Math.min(400,window.innerWidth-24);
      const left=Math.max(12,Math.min(rect.right-width,window.innerWidth-width-12));
      setPosition({left,top:rect.bottom+10,width,maxHeight:Math.max(100,window.innerHeight-rect.bottom-22)});
    };
    place();
    panelRef.current?.focus({preventScroll:true});
    const outside=(event:Event)=>{
      const target=event.target;
      if(target instanceof Node&&!triggerRef.current?.contains(target)&&!panelRef.current?.contains(target))setOpen(false);
    };
    const escape=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){setOpen(false);triggerRef.current?.focus();}
    };
    const visibility=()=>{if(document.hidden)setOpen(false);};
    const navigate=()=>setOpen(false);
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('focusin',outside,true);
    document.addEventListener('keydown',escape);
    document.addEventListener('visibilitychange',visibility);
    window.addEventListener('popstate',navigate);
    window.addEventListener('hashchange',navigate);
    window.addEventListener('resize',place);
    window.addEventListener('scroll',place,true);
    return ()=>{
      document.removeEventListener('pointerdown',outside,true);
      document.removeEventListener('focusin',outside,true);
      document.removeEventListener('keydown',escape);
      document.removeEventListener('visibilitychange',visibility);
      window.removeEventListener('popstate',navigate);
      window.removeEventListener('hashchange',navigate);
      window.removeEventListener('resize',place);
      window.removeEventListener('scroll',place,true);
    };
  },[open]);
  if(status==='unavailable')return null;

  const handleConnect=async()=>{
    try{await connect();notify(isConfigured?'Google Drive reconectado.':'Google Drive conectado.','success');}
    catch(connectionError){notify(connectionError instanceof Error?connectionError.message:'Falha ao conectar o Google Drive.','error');}
  };
  const handleDisconnect=()=>{disconnect();notify('Google Drive desconectado. Seus arquivos permanecem salvos.','info');};

  return (
    <div className="relative">
      <button ref={triggerRef} type="button" onClick={()=>{if(open)close();else{setMounted(true);setOpen(true);}}}
        className="emprovex-header-control emprovex-header-drive-control" data-drive-status={status}
        title="Armazenamento Google Drive do setor" aria-label={statusLabel}
        aria-expanded={open} aria-controls="emprovex-drive-panel" aria-haspopup="dialog">
        {status==='loading'?<Loader2 className="emprovex-header-control__icon h-4 w-4 animate-spin" aria-hidden="true"/>:<HardDrive className="emprovex-header-control__icon h-4 w-4" aria-hidden="true"/>}
        <span className="hidden xl:inline">{statusLabel}</span><span className="emprovex-header-control__dot" aria-hidden="true"/>
        <ChevronDown className={`emprovex-header-control__chevron h-3 w-3 transition-transform ${open?'rotate-180':''}`} aria-hidden="true"/>
      </button>
      {mounted&&typeof document!=='undefined'&&createPortal(
        <div ref={panelRef} id="emprovex-drive-panel" role="dialog" aria-label="Google Drive do setor" tabIndex={-1} hidden={!open}
          style={{...position,display:open?'block':'none'}}
          className="fixed z-[100] overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-[0_20px_65px_rgba(2,8,23,0.26)]">
          <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-slate-100 bg-white px-5 py-4">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-[#00288e]"><HardDrive className="h-5 w-5" aria-hidden="true"/></span>
            <div className="min-w-0 flex-1"><h3 className="text-base font-bold tracking-tight">Google Drive</h3><p className="truncate text-xs text-slate-500">{workspaceContext.email}</p></div>
            <button type="button" onClick={()=>{close();triggerRef.current?.focus();}} className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-blue-600" aria-label="Fechar painel do Google Drive"><X className="h-5 w-5"/></button>
          </div>
          <div className="space-y-4 px-5 py-4">
            <div className="flex items-start gap-2.5">
              {isConnected?<CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600"/>:<ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-slate-500"/>}
              <div className="min-w-0 flex-1">
                <p className={`text-sm font-semibold ${isConnected?'text-emerald-800':'text-slate-700'}`}>{isConnected?'Conectado e pronto':isConfigured?'Drive desconectado':status==='loading'?'Verificando conexão':'Conecte seu Drive'}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{isConnected?'Seus documentos ficam salvos no Google Drive.':isConfigured?'Reconecte para acessar os documentos e backups.':'Use a conta Google autorizada do setor. As pastas necessárias serão preparadas automaticamente.'}</p>
              </div>
            </div>
            {!isConnected&&<button type="button" onClick={handleConnect} disabled={loading||status==='loading'} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#00288e] px-4 text-sm font-semibold text-white hover:bg-[#001e6a] disabled:opacity-50">
              {loading?<Loader2 className="h-4 w-4 animate-spin"/>:<RefreshCw className="h-4 w-4"/>}{isConfigured?'Reconectar Drive':'Ativar Google Drive'}</button>}
            <Suspense fallback={<p role="status" className="text-sm text-slate-500">Carregando backup...</p>}>
              <WorkspaceBackupSection key={scopeKey} user={user} workspaceContext={workspaceContext} session={session} settings={settings} onNotify={notify} visible={open}/>
            </Suspense>
            <OfflineBackupPanel user={user} context={workspaceContext} visible={open}/>
            {error&&<div role="alert" className="flex items-start gap-2 rounded-xl bg-red-50 p-3 text-sm text-red-800"><TriangleAlert className="h-4 w-4 shrink-0"/><span className="flex-1">{error}</span><button type="button" onClick={clearError} aria-label="Dispensar aviso"><X className="h-4 w-4"/></button></div>}
            <details className="border-t border-slate-100 pt-3 text-xs text-slate-500">
              <summary className="cursor-pointer select-none font-medium text-slate-600">Sobre a conexão</summary>
              <div className="mt-2 space-y-2 leading-relaxed">
                {settings?<p>Armazenamento documental ativo: Google Drive. As Notas de Empenho e Notas Fiscais ficam no Drive do setor.</p>:<p><strong>Ativação inicial do armazenamento.</strong> O EMPROVEX prepara as pastas Notas de Empenho e Notas Fiscais na conta autorizada.</p>}
                <p>O Google só solicitará novo consentimento quando ele for realmente necessário.</p>
                <p>O token do Google Drive não é persistido. Se a autorização expirar, basta reconectar, sem sair do EMPROVEX.</p>
                <p>Conta autorizada: {workspaceContext.email}</p>
              </div>
            </details>
            {isConnected&&<button type="button" onClick={handleDisconnect} className="flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"><LogOut className="h-4 w-4"/>Desconectar Drive</button>}
          </div>
        </div>,document.body)}
    </div>
  );
}
