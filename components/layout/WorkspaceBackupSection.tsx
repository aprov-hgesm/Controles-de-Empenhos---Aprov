'use client';

import { useEffect, useState } from 'react';
import { isCopyRequested } from '../../lib/workspaceBackupCopy';
import type { User } from 'firebase/auth';
import {
  ArchiveRestore,
  CheckCircle2,
  DatabaseBackup,
  Loader2,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';

import { useWorkspaceBackup } from '../../hooks/useWorkspaceBackup';
import type { WorkspaceGoogleDriveSession } from '../../lib/googleDriveWorkspace';
import type { WorkspaceDriveSettings } from '../../lib/workspaceDriveSettings';
import type { ResolvedWorkspaceContext } from '../../lib/workspaceContext';

interface WorkspaceBackupSectionProps {
  user: User | null;
  workspaceContext: ResolvedWorkspaceContext;
  session: WorkspaceGoogleDriveSession | null;
  settings: WorkspaceDriveSettings | null;
  onNotify?: (message: string, type?: 'success' | 'error' | 'info') => void;
  visible?:boolean;
}

function formatDate(value?: string): string {
  if (!value) return 'Nenhum backup ainda';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? value
    : parsed.toLocaleString('pt-BR');
}

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0 KB';
  if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

export function WorkspaceBackupSection({
  user,
  workspaceContext,
  session,
  settings,
  onNotify,
  visible=true,
}: WorkspaceBackupSectionProps) {
  const notify = onNotify || (() => undefined);
  const [selectedPlan, setSelectedPlan] = useState<{
    fileId: string;
    fileName: string;
    totalMissing: number;
    totalExisting: number;
  } | null>(null);

  const backup = useWorkspaceBackup({
    user,
    workspaceContext,
    session,
    settings,
  });

  const [historyOpen,setHistoryOpen]=useState(false);
  const latestCopy=backup.canCopy?backup.history.find(isCopyRequested):undefined;
  const latestState=latestCopy?backup.copyChecks[latestCopy.id]:undefined;
  const latestId=latestCopy?.id;
  const latestCheck=backup.checkCopy;
  useEffect(()=>{
    if(visible&&latestCopy&&!latestState&&!backup.backingUp&&!backup.copying&&backup.checkingCopy!==latestId)void latestCheck(latestCopy);
  },[visible,latestCopy,latestState,backup.backingUp,backup.copying,backup.checkingCopy,latestId,latestCheck]);
  useEffect(()=>{if(!visible){setHistoryOpen(false);setSelectedPlan(null);}},[visible]);
  if (!session || !settings) {
    return null;
  }

  const handleManualBackup = async () => {
    try {
      const result = await backup.createBackup('manual');
      notify(
        `Backup concluído: ${result.status.recordCount} registros protegidos no Google Drive.`,
        'success'
      );
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Falha ao gerar backup.', 'error');
    }
  };

  const handlePlan = async (fileId: string, fileName: string) => {
    try {
      const plan = await backup.simulateRestore(fileId);
      setSelectedPlan({
        fileId,
        fileName,
        totalMissing: plan.totalMissing,
        totalExisting: plan.totalExisting,
      });
      notify(
        `Backup validado: ${plan.totalMissing} registros ausentes podem ser recuperados e ${plan.totalExisting} existentes serão preservados.`,
        'info'
      );
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Falha ao validar backup.', 'error');
    }
  };

  const handleRestore = async () => {
    if (!selectedPlan) return;
    const confirmed = window.confirm(
      `Restaurar somente os ${selectedPlan.totalMissing} registros ausentes a partir de "${selectedPlan.fileName}"?\n\nRegistros já existentes NÃO serão sobrescritos. PDFs não fazem parte desta restauração.`
    );
    if (!confirmed) return;

    try {
      const result = await backup.restoreMissing(selectedPlan.fileId);
      notify(
        `Restauração concluída: ${result.totalRestored} registros recuperados; ${result.totalSkippedExisting} existentes preservados.`,
        'success'
      );
      setSelectedPlan(null);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Falha na restauração.', 'error');
    }
  };

  const busy=backup.backingUp||backup.copying||backup.restoring;
  const shownResult=backup.copyResult;
  const currentFile=shownResult?backup.history.find(file=>file.id===shownResult.fileId):latestCopy;
  const currentId=shownResult?.fileId||currentFile?.id;
  const state=(currentId?backup.copyChecks[currentId]:undefined)??(shownResult?(shownResult.ok?'verified':'pending'):latestState);
  return (
    <section className="rounded-xl border border-slate-200 bg-slate-50/70 p-4" aria-label="Backup e recuperação">
      <div className="flex items-center justify-between gap-3">
        <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900"><DatabaseBackup className="h-4 w-4 text-[#00288e]"/>Backup e recuperação</h4>
        {backup.status?.status==='success'&&<span className="flex items-center gap-1 text-xs font-semibold text-emerald-700"><ShieldCheck className="h-4 w-4"/>Protegido</span>}
      </div>
      <div className="mt-3">
        <p className="text-xs text-slate-500">Último backup</p>
        <p className="mt-0.5 text-sm font-semibold text-slate-800">{formatDate(backup.status?.lastSuccessAt)}</p>
        <p className="mt-1 text-xs text-slate-600">{backup.status?.lastSuccessAt?`${(backup.status.recordCount||0).toLocaleString('pt-BR')} registros protegidos`:'Ainda não há backup confirmado.'}</p>
      </div>
      {backup.error&&<div role="alert" className="mt-3 flex gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-900"><TriangleAlert className="h-4 w-4 shrink-0"/>{backup.error}</div>}
      {backup.canCopy&&(shownResult||latestCopy)&&<div role="status" className="mt-3 border-t border-slate-200 pt-3 text-xs leading-relaxed">
        {state==='verified'?<div className="flex items-center gap-2 text-emerald-800"><CheckCircle2 className="h-4 w-4 shrink-0"/><span className="font-semibold">Cópia de consulta protegida</span></div>:
          state==='pending'?<><p className="font-semibold text-amber-800">Backup salvo. Cópia de consulta pendente.</p><button type="button" disabled={busy} onClick={()=>currentId&&void backup.retryCopy(currentId)} className="mt-2 min-h-9 rounded-lg border border-amber-300 bg-white px-3 font-semibold text-amber-900 disabled:opacity-50">{backup.copying?'Recuperando...':'Tentar novamente'}</button></>:
          state==='unavailable'?<><p className="text-slate-600">Não foi possível consultar a cópia de segurança.</p>{currentId&&<button type="button" disabled={busy||!!backup.checkingCopy} onClick={()=>void backup.retryCopy(currentId)} className="mt-2 min-h-9 rounded-lg border border-slate-200 bg-white px-3 font-semibold text-[#00288e]">Recuperar cópia</button>}<p className="mt-1 text-slate-500">O backup original não será gerado novamente.</p></>:
          <p className="text-slate-500">Consultando a situação da cópia...</p>}
        {state==='verified'&&<p className="ml-6 mt-0.5 text-slate-500">Consolidado de Dados · {currentFile?formatDate(currentFile.createdTime):'integridade confirmada'}</p>}
      </div>}
      <button type="button" onClick={()=>void handleManualBackup()} disabled={busy}
        className="mt-4 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#00288e] px-4 text-sm font-semibold text-white shadow-sm hover:bg-[#001e6a] disabled:opacity-50">
        {backup.backingUp?<Loader2 className="h-4 w-4 animate-spin"/>:<DatabaseBackup className="h-4 w-4"/>}{backup.backingUp?'Salvando backup...':'Gerar backup agora'}
      </button>
      <button type="button" aria-expanded={historyOpen} onClick={()=>setHistoryOpen(x=>!x)} className="mt-2 flex min-h-10 w-full items-center justify-between rounded-lg px-2 text-left text-xs font-semibold text-slate-600 hover:bg-slate-200/60">
        Histórico e recuperação <span aria-hidden="true">{historyOpen?'−':'+'}</span>
      </button>
      {historyOpen&&<div className="mt-1 border-t border-slate-200 pt-3">
        <div className="flex items-center justify-between gap-2"><p className="text-xs text-slate-500">Até 30 backups. PDFs não são duplicados.</p>
          <button type="button" disabled={backup.loadingHistory||busy} onClick={()=>void backup.refreshHistory().catch(()=>undefined)} aria-label="Atualizar histórico" title="Atualizar histórico" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-600 hover:bg-white"><RefreshCw className={`h-4 w-4 ${backup.loadingHistory?'animate-spin':''}`}/></button></div>
        {backup.history.length===0&&<p className="py-3 text-xs text-slate-500">Nenhum backup encontrado.</p>}
        <div className="divide-y divide-slate-200">
          {backup.history.map(file=>{
            const check=backup.copyChecks[file.id];
            const eligible=backup.canCopy&&isCopyRequested(file);
            return <div key={file.id} className="py-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0"><p className="text-xs font-semibold text-slate-800" title={file.name}>{formatDate(file.createdTime)}</p><p className="text-xs text-slate-500">{formatBytes(file.size)}{eligible?' · Cópia de consulta':''}</p></div>
                <button type="button" disabled={busy} onClick={()=>void handlePlan(file.id,file.name)} className="min-h-9 shrink-0 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 disabled:opacity-50">Recuperar</button>
              </div>
              {eligible&&(check==='verified'?<p className="mt-1 text-xs text-emerald-700">Cópia protegida</p>:
                check==='pending'||check==='unavailable'?<button type="button" disabled={busy} onClick={()=>void backup.retryCopy(file.id)} className="mt-1 min-h-9 text-xs font-semibold text-amber-800">Recuperar cópia</button>:
                <button type="button" disabled={busy||!!backup.checkingCopy} onClick={()=>void backup.checkCopy(file)} className="mt-1 min-h-9 text-xs text-slate-600">Consultar situação da cópia</button>)}
            </div>;
          })}
        </div>
        {selectedPlan&&<div className="mt-3 rounded-lg border border-emerald-200 bg-white p-3">
          <p className="text-sm font-semibold text-emerald-800">Backup íntegro e compatível</p>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">{selectedPlan.totalMissing} registros ausentes podem ser recuperados; {selectedPlan.totalExisting} existentes serão preservados.</p>
          <button type="button" disabled={busy||selectedPlan.totalMissing===0} onClick={()=>void handleRestore()} className="mt-2 flex min-h-10 items-center gap-2 rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white disabled:opacity-50"><ArchiveRestore className="h-4 w-4"/>Restaurar registros ausentes</button>
        </div>}
        <p className="mt-3 text-xs leading-relaxed text-slate-500">O backup automático diário continua quando o sistema está em uso e o Drive está conectado.</p>
      </div>}
    </section>
  );
}
