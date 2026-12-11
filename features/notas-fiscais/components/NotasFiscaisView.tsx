'use client';

import React, { useRef, useState } from 'react';
import { EmpenhoDocumentMenu } from '../../../components/EmpenhoDocumentMenu';
import { InvoiceAuthenticityDocumentActions, InvoiceOtherDocumentsActions } from '../../../components/InvoiceSupplementalDocuments';
import { NfEmpenhoPicker } from './NfEmpenhoPicker';
import { InvoiceDocumentActions } from '../../../components/InvoiceDocumentActions';
import { InvoiceMirrorDocumentActions } from '../../../components/InvoiceMirrorDocumentActions';
import { TermoRecebimentoActions } from '../../../components/TermoRecebimentoActions';
import { MAX_INVOICE_PDF_BYTES } from '../../../lib/invoiceDocuments';
import { getInvoiceRecordKey } from '../../../lib/invoiceIdentity';
import { isValidOptionalSpedNup, normalizeSpedNup } from '../../../lib/spedNup';
import { removeComissao } from '../../../lib/firebaseSync';
import { MILITARY_RANKS } from '../../empenhos/domain/empenhoHelpers';
import { AlertTriangle, ArrowUpDown, Calendar, Check, CheckCircle2, Clock, Edit, FileDown, FileText, Loader2, Package, Save, Search, Trash2, Upload, UserCheck, Users, X } from 'lucide-react';
import { motion } from 'motion/react';
import { EmprovexBorderBeam } from '../../../components/visual/EmprovexBorderBeam';
import type { Comissao, ComissaoVistoResponsavel, Empenho, Invoice } from '../../../lib/types';
import { classRequiresTermoRecebimento, type EmpenhoClassDefinition } from '../../../lib/empenhoClasses';
import { loadAllInvoicesHistory, loadAllInvoicesHistoryForDisplay, loadInvoiceCollectionSummaryCounts } from '../../../lib/historicalInvoiceQueries';
import { mergeInvoiceCollections } from '../../../lib/invoiceHotHistory';
import { useVisualMode } from '../../../components/visual-mode/VisualModeProvider';

interface NotasFiscaisViewContext {
  comissaoAux1Nome: any;
  comissaoAux1Posto: any;
  comissaoAux2Nome: any;
  comissaoAux2Posto: any;
  comissaoAux3Nome: any;
  comissaoAux3Posto: any;
  comissaoBoletimDate: any;
  comissaoBoletimNum: any;
  comissaoMes: any;
  comissaoPresNome: any;
  comissaoPresPosto: any;
  comissoes: Comissao[];
  organizationShortName: string;
  editingInvoice: Invoice | null;
  empenhoClasses: EmpenhoClassDefinition[];
  empenhos: Empenho[];
  formatDateOnly: any;
  formatDateTime: any;
  handleDeleteAllComissoes: (...args: any[]) => any;
  handleDeleteAllInvoices: (...args: any[]) => any;
  handleDeleteInvoice: (...args: any[]) => any;
  handleDownloadTermoRecebimento: (...args: any[]) => any;
  handleTermoRecebimentoAction: (...args: any[]) => any;
  handleDownloadLiquidacaoConsolidada: (...args: any[]) => any;
  handleEditInvoice: (...args: any[]) => any;
  handleEmpenhoDocumentUploaded: (...args: any[]) => any;
  handleInvoiceDocumentUploaded: (...args: any[]) => any;
  handleInvoiceMirrorDocumentUploaded: (...args: any[]) => any;
  handleInvoiceAuthenticityUploaded: (...args: any[]) => any;
  handleInvoiceOtherDocumentUploaded: (...args: any[]) => any;
  handleInvoiceOtherDocumentRemoved: (...args: any[]) => any;
  handleMarkComissao: (...args: any[]) => any;
  handleMarkTesouraria: (...args: any[]) => any;
  handleSaveSpedNup: (...args: any[]) => any;
  handleUpdateInvoiceLocation: (...args: any[]) => any;
  handleSaveComissao: (...args: any[]) => any;
  handleSaveInvoice: (...args: any[]) => any;
  invoices: Invoice[];
  setInvoices: React.Dispatch<React.SetStateAction<Invoice[]>>;
  nfDate: any;
  nfEmpenhoFilter: any;
  nfMonthFilter: any;
  nfNumber: any;
  nfQuantities: Record<string, number>;
  nfPdfFile: File | null;
  setNfPdfFile: React.Dispatch<React.SetStateAction<File | null>>;
  nfSearch: any;
  nfSortOrder: 'recentes' | 'antigas';
  nfSubTab: 'acompanhar' | 'cadastrar' | 'comissao';
  nfTramitacaoFilter: 'EmTramitacao' | 'Todos' | 'FaltaComissao' | 'FaltaTesouraria' | 'Concluidas';
  selectedNFCommitmentId: any;
  setActiveTab: (...args: any[]) => any;
  setComissaoAux1Nome: (...args: any[]) => any;
  setComissaoAux1Posto: (...args: any[]) => any;
  setComissaoAux2Nome: (...args: any[]) => any;
  setComissaoAux2Posto: (...args: any[]) => any;
  setComissaoAux3Nome: (...args: any[]) => any;
  setComissaoAux3Posto: (...args: any[]) => any;
  setComissaoBoletimDate: (...args: any[]) => any;
  setComissaoBoletimNum: (...args: any[]) => any;
  setComissaoMes: (...args: any[]) => any;
  setComissaoPresNome: (...args: any[]) => any;
  setComissaoPresPosto: (...args: any[]) => any;
  setComissoes: (...args: any[]) => any;
  setEditingEmpenhoId: (...args: any[]) => any;
  setEditingInvoice: (...args: any[]) => any;
  setNfDate: (...args: any[]) => any;
  setNfEmpenhoFilter: (...args: any[]) => any;
  setNfMonthFilter: (...args: any[]) => any;
  setNfNumber: (...args: any[]) => any;
  setNfQuantities: (...args: any[]) => any;
  setNfSearch: (...args: any[]) => any;
  setNfSortOrder: (...args: any[]) => any;
  setNfSubTab: (...args: any[]) => any;
  setNfTramitacaoFilter: (...args: any[]) => any;
  setSelectedNFCommitmentId: (...args: any[]) => any;
  showToast: (...args: any[]) => any;
  uniqueNfMonths: string[];
  user: any;
}

interface NotasFiscaisViewProps {
  context: NotasFiscaisViewContext;
}

const getInvoiceLocation = (invoice: Invoice): NonNullable<Invoice['localizacaoAtual']> =>
  invoice.localizacaoAtual || (invoice.tesourariaDate ? 'TESOURARIA' : invoice.comissaoDate ? 'COMISSAO' : 'APROVISIONAMENTO');

const getInvoiceSortTimestamp = (invoice: Invoice): number => {
  const raw = invoice.registeredAt || invoice.issueDate;
  if (!raw) return 0;
  if (raw.includes('/') && raw.split('/').length === 3) {
    const parts = raw.split('/');
    return new Date(`${parts[2]}-${parts[1]}-${parts[0]}`).getTime() || 0;
  }
  const timestamp = new Date(raw).getTime();
  return Number.isNaN(timestamp) ? 0 : timestamp;
};
/** Tela de Notas Fiscais extraída sem alterar regras de negócio ou persistência. */
export function NotasFiscaisView({ context }: NotasFiscaisViewProps) {
  const { comissaoAux1Nome, comissaoAux1Posto, comissaoAux2Nome, comissaoAux2Posto, comissaoAux3Nome, comissaoAux3Posto, comissaoBoletimDate, comissaoBoletimNum, comissaoMes, comissaoPresNome, comissaoPresPosto, comissoes, organizationShortName, editingInvoice, empenhoClasses, empenhos, formatDateOnly, formatDateTime, handleDeleteAllComissoes, handleDeleteAllInvoices, handleDeleteInvoice, handleDownloadTermoRecebimento, handleTermoRecebimentoAction, handleDownloadLiquidacaoConsolidada, handleEditInvoice, handleEmpenhoDocumentUploaded, handleInvoiceDocumentUploaded, handleInvoiceMirrorDocumentUploaded, handleInvoiceAuthenticityUploaded, handleInvoiceOtherDocumentUploaded, handleInvoiceOtherDocumentRemoved, handleMarkComissao, handleMarkTesouraria, handleSaveSpedNup, handleUpdateInvoiceLocation, handleSaveComissao, handleSaveInvoice, invoices, setInvoices, nfDate, nfEmpenhoFilter, nfMonthFilter, nfNumber, nfQuantities, nfPdfFile, setNfPdfFile, nfSearch, nfSortOrder, nfSubTab, nfTramitacaoFilter, selectedNFCommitmentId, setActiveTab, setComissaoAux1Nome, setComissaoAux1Posto, setComissaoAux2Nome, setComissaoAux2Posto, setComissaoAux3Nome, setComissaoAux3Posto, setComissaoBoletimDate, setComissaoBoletimNum, setComissaoMes, setComissaoPresNome, setComissaoPresPosto, setComissoes, setEditingEmpenhoId, setEditingInvoice, setNfDate, setNfEmpenhoFilter, setNfMonthFilter, setNfNumber, setNfQuantities, setNfSearch, setNfSortOrder, setNfSubTab, setNfTramitacaoFilter, setSelectedNFCommitmentId, showToast, uniqueNfMonths, user } = context;
  const { mode } = useVisualMode();
  const nfPdfInputRef = useRef<HTMLInputElement>(null);
  const [fiscal,setFiscal]=useState({emitente:'',serie:'',destinatario:'',total:'',reviewed:false});
  const [fiscalMode,setFiscalMode]=useState(false);
  React.useEffect(()=>{
    let alive=true;
    if(!user)return;
    void import('../../../lib/operationalPaths').then(async p=>{
      const {getDoc}=await import('firebase/firestore');
      const gate=await getDoc(p.operationalSettingsDocRef(p.getCurrentOperationalScope(user.uid),'fiscalReceiptV2'));
      if(alive)setFiscalMode(gate.exists());
    }).catch(()=>{if(alive)setFiscalMode(false);});
    return()=>{alive=false;};
  },[user]);
  const [visibleInvoiceCount, setVisibleInvoiceCount] = useState(24);
  // O PDF em rascunho pertence à sessão operacional, não à aba montada.
  const [isSavingInvoice, setIsSavingInvoice] = useState(false);
  const [isSavingComissao, setIsSavingComissao] = useState(false);
  const [editingComissaoId, setEditingComissaoId] = useState<string | null>(null);
  const [comissaoVistoResponsavel, setComissaoVistoResponsavel] = useState<ComissaoVistoResponsavel>('FISCAL_ADMINISTRATIVO');
  const [processingInvoiceId, setProcessingInvoiceId] = useState<string | null>(null);
  const [consolidatingInvoiceId, setConsolidatingInvoiceId] = useState<string | null>(null);
  const [spedNupDrafts, setSpedNupDrafts] = useState<Record<string, string>>({});
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [historyTruncated, setHistoryTruncated] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [summaryCounts, setSummaryCounts] = useState<{ total: number; completed: number | null; hotHistoryReady: boolean } | null>(null);

  const loadCompleteHistory = React.useCallback(async () => {
    if (historyLoaded || historyLoading) return;
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const result = mode === 'essencial'
        ? await loadAllInvoicesHistoryForDisplay()
        : await loadAllInvoicesHistory();
      setInvoices((current) => mergeInvoiceCollections(current, result.invoices));
      setHistoryLoaded(true);
      setHistoryTruncated(result.truncated);
    } catch (error) {
      setHistoryError(
        error instanceof Error
          ? error.message
          : 'Não foi possível carregar o histórico completo de Notas Fiscais.'
      );
    } finally {
      setHistoryLoading(false);
    }
  }, [historyLoaded, historyLoading, mode, setInvoices]);

  React.useEffect(() => {
    if (nfSubTab !== 'acompanhar') return;
    let active = true;
    void loadInvoiceCollectionSummaryCounts()
      .then((counts) => {
        if (active) setSummaryCounts(counts);
      })
      .catch((error) => {
        console.warn('PERF-X: não foi possível carregar os totais agregados de NFs.', error);
      });
    return () => {
      active = false;
    };
  }, [nfSubTab]);

  React.useEffect(() => {
    if (
      nfSubTab === 'acompanhar'
      && (nfTramitacaoFilter === 'Todos' || nfTramitacaoFilter === 'Concluidas')
    ) {
      void loadCompleteHistory();
    }
  }, [loadCompleteHistory, nfSubTab, nfTramitacaoFilter]);


  const deferredNfSearch = React.useDeferredValue(nfSearch);

  const empenhosById = React.useMemo(
    () => new Map(empenhos.map((emp) => [emp.id, emp] as const)),
    [empenhos]
  );

  const invoiceDerived = React.useMemo(() => {
    const byKey = new Map<string, {
      currentLocation: NonNullable<Invoice['localizacaoAtual']>;
      requiresTR: boolean;
      timestamp: number;
    }>();
    let faltaComissao = 0;
    let faltaTesouraria = 0;
    let concluidas = 0;

    for (const invoice of invoices) {
      const targetEmpenho = empenhosById.get(invoice.empenhoId);
      const requiresTR = classRequiresTermoRecebimento(
        targetEmpenho?.classification,
        empenhoClasses
      );
      const currentLocation = getInvoiceLocation(invoice);

      byKey.set(getInvoiceRecordKey(invoice), {
        currentLocation,
        requiresTR,
        timestamp: getInvoiceSortTimestamp(invoice),
      });

      if (requiresTR && currentLocation === 'APROVISIONAMENTO') faltaComissao += 1;
      if (requiresTR ? currentLocation === 'COMISSAO' : currentLocation !== 'TESOURARIA') {
        faltaTesouraria += 1;
      }
      if (currentLocation === 'TESOURARIA') concluidas += 1;
    }

    return { byKey, faltaComissao, faltaTesouraria, concluidas };
  }, [empenhoClasses, empenhosById, invoices]);

  const totalInvoiceCount = summaryCounts?.total
    ?? (historyLoaded && !historyTruncated ? invoices.length : null);
  const completedInvoiceCount = summaryCounts
    ? (summaryCounts.hotHistoryReady
        ? summaryCounts.completed
        : invoiceDerived.concluidas)
    : (historyLoaded && !historyTruncated ? invoiceDerived.concluidas : null);
  const availableNfMonths = React.useMemo(
    () => Array.from(new Set(
      invoices
        .map((invoice) => invoice.issueDate?.slice(0, 7) || '')
        .filter(Boolean)
    )).sort((left, right) => right.localeCompare(left)),
    [invoices]
  );
  const historyRequired =
    nfTramitacaoFilter === 'Todos' || nfTramitacaoFilter === 'Concluidas';

  const nfEmpenhoOptions = React.useMemo(
    () => Array.from(new Set(
      [...empenhos.map((emp) => emp.id), ...invoices.map((invoice) => invoice.empenhoId)].filter(Boolean)
    )),
    [empenhos, invoices]
  );

  // No Essencial, somente os cartões visíveis são montados. Filtros e totais
  // seguem calculados sobre o conjunto integral para evitar perda de dados.
  React.useEffect(() => {
    setVisibleInvoiceCount(24);
  }, [nfSubTab, nfSearch, nfMonthFilter, nfEmpenhoFilter, nfTramitacaoFilter, nfSortOrder, mode]);

  const filteredInvoices = React.useMemo(() => {
    const term = deferredNfSearch.toLowerCase();

    return invoices
      .filter((invoice) => {
        const matchesSearch =
          invoice.id.toLowerCase().includes(term)
          || invoice.supplier.toLowerCase().includes(term)
          || invoice.empenhoId.toLowerCase().includes(term);
        const matchesMonth = nfMonthFilter === 'Todos'
          || (invoice.issueDate && invoice.issueDate.startsWith(nfMonthFilter));
        const matchesEmpenho = nfEmpenhoFilter === 'Todos'
          || invoice.empenhoId === nfEmpenhoFilter;
        const meta = invoiceDerived.byKey.get(getInvoiceRecordKey(invoice));
        const currentLocation = meta?.currentLocation ?? getInvoiceLocation(invoice);
        const requiresTR = meta?.requiresTR ?? classRequiresTermoRecebimento(
          empenhosById.get(invoice.empenhoId)?.classification,
          empenhoClasses
        );

        let matchesTramitacao = true;
        if (nfTramitacaoFilter === 'EmTramitacao') {
          matchesTramitacao = currentLocation !== 'TESOURARIA';
        } else if (nfTramitacaoFilter === 'FaltaComissao') {
          matchesTramitacao = requiresTR && currentLocation === 'APROVISIONAMENTO';
        } else if (nfTramitacaoFilter === 'FaltaTesouraria') {
          matchesTramitacao = requiresTR
            ? currentLocation === 'COMISSAO'
            : currentLocation !== 'TESOURARIA';
        } else if (nfTramitacaoFilter === 'Concluidas') {
          matchesTramitacao = currentLocation === 'TESOURARIA';
        }

        return matchesSearch && matchesMonth && matchesEmpenho && matchesTramitacao;
      })
      .sort((a, b) => {
        const timeA = invoiceDerived.byKey.get(getInvoiceRecordKey(a))?.timestamp
          ?? getInvoiceSortTimestamp(a);
        const timeB = invoiceDerived.byKey.get(getInvoiceRecordKey(b))?.timestamp
          ?? getInvoiceSortTimestamp(b);
        if (timeA !== timeB) {
          return nfSortOrder === 'recentes' ? timeB - timeA : timeA - timeB;
        }
        return nfSortOrder === 'recentes'
          ? b.id.localeCompare(a.id, undefined, { numeric: true })
          : a.id.localeCompare(b.id, undefined, { numeric: true });
      });
  }, [
    deferredNfSearch,
    empenhoClasses,
    empenhosById,
    invoiceDerived,
    invoices,
    nfEmpenhoFilter,
    nfMonthFilter,
    nfSortOrder,
    nfTramitacaoFilter,
  ]);
  const visibleInvoices = mode === 'essencial'
    ? filteredInvoices.slice(0, visibleInvoiceCount)
    : filteredInvoices;

  const runInvoiceTransition = async (invoiceId: string, action: () => Promise<unknown> | unknown) => {
    if (processingInvoiceId !== null) return;
    setProcessingInvoiceId(invoiceId);
    try {
      await action();
    } finally {
      setProcessingInvoiceId(null);
    }
  };

  const cancelComissaoEditing = () => {
    setEditingComissaoId(null);
    setComissaoVistoResponsavel('FISCAL_ADMINISTRATIVO');
    setComissaoBoletimNum('');
    setComissaoBoletimDate('');
    setComissaoPresNome('');
    setComissaoAux1Nome('');
    setComissaoAux2Nome('');
    setComissaoAux3Nome('');
  };

  const startComissaoEditing = (comissao: Comissao) => {
    setEditingComissaoId(comissao.id);
    setComissaoMes(comissao.mesReferencia);
    setComissaoBoletimNum(comissao.boletimNumero);
    setComissaoBoletimDate(comissao.boletimData);
    setComissaoPresPosto(comissao.presidente.postoGraduacao);
    setComissaoPresNome(comissao.presidente.nomeCompleto);
    const auxiliaries = (comissao.auxiliares || []).filter((aux) => aux?.nomeCompleto?.trim());
    setComissaoAux1Posto(auxiliaries[0]?.postoGraduacao || 'Tenente');
    setComissaoAux1Nome(auxiliaries[0]?.nomeCompleto || '');
    setComissaoAux2Posto(auxiliaries[1]?.postoGraduacao || 'Sargento');
    setComissaoAux2Nome(auxiliaries[1]?.nomeCompleto || '');
    setComissaoAux3Posto(auxiliaries[2]?.postoGraduacao || 'Cabo');
    setComissaoAux3Nome(auxiliaries[2]?.nomeCompleto || '');
    setComissaoVistoResponsavel(comissao.vistoResponsavel === 'ORDENADOR_DESPESAS'
      ? 'ORDENADOR_DESPESAS'
      : 'FISCAL_ADMINISTRATIVO');
  };

  const saveComissaoWithFeedback = async () => {
    if (isSavingComissao) return;
    setIsSavingComissao(true);
    try {
      const saved = await handleSaveComissao({
        editingId: editingComissaoId,
        vistoResponsavel: comissaoVistoResponsavel,
      });
      if (saved) {
        setEditingComissaoId(null);
        setComissaoVistoResponsavel('FISCAL_ADMINISTRATIVO');
      }
    } finally {
      setIsSavingComissao(false);
    }
  };

  const handleNfPdfSelection = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.type !== 'application/pdf' || !file.name.toLocaleLowerCase('pt-BR').endsWith('.pdf')) {
      showToast('Selecione um arquivo PDF válido para a Nota Fiscal.', 'error');
      return;
    }
    if (file.size <= 0 || file.size > MAX_INVOICE_PDF_BYTES) {
      showToast('O PDF da Nota Fiscal deve possuir no máximo 10 MB.', 'error');
      return;
    }
    setNfPdfFile(file);
  };

  return (
            <div className="space-y-6" data-testid="invoices-surface">
              
              {/* Screen Header */}
              <div>
                <h2 className="text-2xl font-bold tracking-tight text-[#00288e]">Notas Fiscais</h2>
                <p className="text-sm text-gray-500 font-medium font-semibold">Cadastre novas Notas Fiscais ou acompanhe a tramitação das notas já cadastradas</p>
              </div>

              {/* Sub-Tabs Toggle */}
              <EmprovexBorderBeam theme="light" variant="focus" intensity="low" borderRadius={12} testId="invoices-tabs-border-beam">
              <div className="flex border-b border-gray-200 gap-6 flex-wrap">
                <button
                  onClick={() => setNfSubTab('acompanhar')}
                  className={`pb-3 font-bold text-sm transition-all relative ${
                    nfSubTab === 'acompanhar' 
                      ? 'text-[#00288e]' 
                      : 'text-gray-400 hover:text-gray-600'
                  }`}
                >
                  Acompanhar Notas Cadastradas
                  {nfSubTab === 'acompanhar' && (
                    <motion.div layoutId="nfActiveSubTabBorder" className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#00288e]" />
                  )}
                </button>
                <button
                  onClick={() => { setNfPdfFile(null); setNfSubTab('cadastrar'); }}
                  className={`pb-3 font-bold text-sm transition-all relative ${
                    nfSubTab === 'cadastrar' 
                      ? 'text-[#00288e]' 
                      : 'text-gray-400 hover:text-gray-600'
                  }`}
                >
                  Cadastrar Nova Nota Fiscal
                  {nfSubTab === 'cadastrar' && (
                    <motion.div layoutId="nfActiveSubTabBorder" className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#00288e]" />
                  )}
                </button>
                <button
                  onClick={() => setNfSubTab('comissao')}
                  className={`pb-3 font-bold text-sm transition-all relative ${
                    nfSubTab === 'comissao' 
                      ? 'text-[#00288e]' 
                      : 'text-gray-400 hover:text-gray-600'
                  }`}
                >
                  Comissões de Recebimento
                  {nfSubTab === 'comissao' && (
                    <motion.div layoutId="nfActiveSubTabBorder" className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#00288e]" />
                  )}
                </button>
              </div>
              </EmprovexBorderBeam>

              {/* Sub-Tab 1: Acompanhar Notas Cadastradas */}
              {nfSubTab === 'acompanhar' && (
                <div className="space-y-4">
                  {/* Search / Filter for Invoices */}
                  <div className="bg-white p-4 rounded-2xl border border-gray-100 shadow-sm space-y-4">
                    {/* Row 1: Search, Empenho, Mês, Apagar */}
                    <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center">
                      <div className="relative flex-1">
                        <Search className="w-5 h-5 absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" />
                        <input 
                          type="text" 
                          placeholder="Buscar Nota Fiscal por nº, fornecedor ou empenho..."
                          value={nfSearch}
                          onChange={(e) => setNfSearch(e.target.value)}
                          className="w-full pl-12 pr-4 h-11 rounded-xl border border-gray-200 bg-gray-50/50 focus:bg-white focus:border-[#00288e] focus:ring-1 focus:ring-[#00288e] transition-all font-medium text-sm text-[#0b1c30] placeholder-gray-400 outline-none"
                        />
                      </div>

                      <div className="flex flex-wrap sm:flex-nowrap items-center gap-3">
                        {/* Empenho Filter */}
                        <div className="flex-1 sm:flex-initial">
                          <select
                            value={nfEmpenhoFilter}
                            onChange={(e) => setNfEmpenhoFilter(e.target.value)}
                            className="w-full sm:w-auto h-11 px-3.5 rounded-xl border border-gray-200 bg-gray-50/50 focus:bg-white focus:border-[#00288e] focus:ring-1 focus:ring-[#00288e] outline-none font-bold text-xs sm:text-sm text-[#0b1c30] shadow-sm min-w-[150px]"
                          >
                            <option value="Todos">Todos os Empenhos</option>
                            {nfEmpenhoOptions.map(empId => (
                              <option key={empId} value={empId}>
                                NE {empId}
                              </option>
                            ))}
                          </select>
                        </div>

                        {/* Month Filter */}
                        <div className="flex-1 sm:flex-initial">
                          <select
                            value={nfMonthFilter}
                            onChange={(e) => setNfMonthFilter(e.target.value)}
                            className="w-full sm:w-auto h-11 px-3.5 rounded-xl border border-gray-200 bg-gray-50/50 focus:bg-white focus:border-[#00288e] focus:ring-1 focus:ring-[#00288e] outline-none font-bold text-xs sm:text-sm text-[#0b1c30] shadow-sm min-w-[150px]"
                          >
                            <option value="Todos">Todos os Meses</option>
                            {availableNfMonths.map(monthStr => {
                              const [year, month] = monthStr.split('-');
                              const monthNames = [
                                'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
                                'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
                              ];
                              const monthIdx = parseInt(month, 10) - 1;
                              const label = `${monthNames[monthIdx]} / ${year}`;
                              return (
                                <option key={monthStr} value={monthStr}>
                                  {label}
                                </option>
                              );
                            })}
                          </select>
                        </div>

                        {(totalInvoiceCount ?? invoices.length) > 0 && (
                          <button
                            onClick={handleDeleteAllInvoices}
                            className="h-11 px-3.5 bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-700 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 active:scale-95 transition-all shadow-sm whitespace-nowrap"
                            title="Apagar todas as notas fiscais cadastradas"
                          >
                            <Trash2 className="w-4 h-4" />
                            <span className="hidden xl:inline">Apagar Todas</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Row 2: Status Tramitação (Pills) + Ordenação */}
                    <div className="pt-3 border-t border-gray-100 flex flex-col md:flex-row justify-between items-stretch md:items-center gap-3">
                      {/* Tramitação Status Pills */}
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[10px] font-extrabold text-gray-400 uppercase tracking-wider mr-1 hidden sm:inline">Tramitação:</span>
                        
                        <button
                          type="button"
                          onClick={() => setNfTramitacaoFilter('EmTramitacao')}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                            nfTramitacaoFilter === 'EmTramitacao'
                              ? 'bg-[#00288e] text-white shadow-sm'
                              : 'bg-blue-50 hover:bg-blue-100 text-[#00288e] border border-blue-200/60'
                          }`}
                        >
                          <Clock className="w-3.5 h-3.5" />
                          <span>Em tramitação</span>
                          <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                            nfTramitacaoFilter === 'EmTramitacao' ? 'bg-white/20 text-white' : 'bg-blue-100 text-[#00288e]'
                          }`}>
                            {invoiceDerived.faltaComissao + invoiceDerived.faltaTesouraria}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setNfTramitacaoFilter('Todos')}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                            nfTramitacaoFilter === 'Todos'
                              ? 'bg-[#00288e] text-white shadow-sm'
                              : 'bg-gray-100 hover:bg-gray-200 text-gray-600'
                          }`}
                        >
                          <span>Todas</span>
                          <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                            nfTramitacaoFilter === 'Todos' ? 'bg-white/20 text-white' : 'bg-gray-200 text-gray-700'
                          }`}>
                            {totalInvoiceCount ?? '…'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setNfTramitacaoFilter('FaltaComissao')}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                            nfTramitacaoFilter === 'FaltaComissao'
                              ? 'bg-amber-500 text-white shadow-sm ring-2 ring-amber-200'
                              : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200/60'
                          }`}
                        >
                          <Clock className="w-3.5 h-3.5" />
                          <span>Falta Enviar p/ Comissão</span>
                          <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                            nfTramitacaoFilter === 'FaltaComissao' ? 'bg-white/30 text-white' : 'bg-amber-200 text-amber-900'
                          }`}>
                            {invoiceDerived.faltaComissao}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setNfTramitacaoFilter('FaltaTesouraria')}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                            nfTramitacaoFilter === 'FaltaTesouraria'
                              ? 'bg-indigo-600 text-white shadow-sm ring-2 ring-indigo-200'
                              : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200/60'
                          }`}
                        >
                          <Clock className="w-3.5 h-3.5" />
                          <span>Falta Enviar p/ Tesouraria</span>
                          <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                            nfTramitacaoFilter === 'FaltaTesouraria' ? 'bg-white/30 text-white' : 'bg-indigo-200 text-indigo-900'
                          }`}>
                            {invoiceDerived.faltaTesouraria}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setNfTramitacaoFilter('Concluidas')}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                            nfTramitacaoFilter === 'Concluidas'
                              ? 'bg-emerald-600 text-white shadow-sm ring-2 ring-emerald-200'
                              : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200/60'
                          }`}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Concluídas / Tesouraria</span>
                          <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                            nfTramitacaoFilter === 'Concluidas' ? 'bg-white/30 text-white' : 'bg-emerald-200 text-emerald-900'
                          }`}>
                            {completedInvoiceCount ?? '…'}
                          </span>
                        </button>
                      </div>

                      {/* Ordenação Filter */}
                      <div className="flex items-center gap-2 self-end md:self-auto flex-shrink-0">
                        <span className="text-[10px] font-extrabold text-gray-400 uppercase tracking-wider whitespace-nowrap flex items-center gap-1">
                          <ArrowUpDown className="w-3.5 h-3.5 text-gray-500" />
                          Ordenar:
                        </span>
                        <select
                          value={nfSortOrder}
                          onChange={(e) => setNfSortOrder(e.target.value as 'recentes' | 'antigas')}
                          className="h-9 px-3 rounded-xl border border-gray-200 bg-gray-50 hover:bg-white focus:bg-white focus:border-[#00288e] focus:ring-1 focus:ring-[#00288e] outline-none font-bold text-xs text-[#0b1c30] shadow-xs cursor-pointer"
                        >
                          <option value="recentes">Mais Recentes Primeiro (Mais novas)</option>
                          <option value="antigas">Mais Antigas Primeiro (Mais antigas)</option>
                        </select>
                      </div>
                    </div>
                  </div>

                  {historyLoaded && historyTruncated && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-800">
                      O histórico atingiu o limite de segurança da consulta. Operações em lote permanecem protegidas.
                    </div>
                  )}

                  {/* List of Invoices */}
                  <div className="space-y-4">
                    {(() => {
                      if (historyRequired && historyLoading && !historyLoaded) {
                        return (
                          <div className="bg-white p-8 rounded-2xl border border-gray-100 shadow-sm text-center">
                            <Loader2 className="w-9 h-9 text-[#00288e] mx-auto mb-2 animate-spin" />
                            <p className="text-sm font-semibold text-gray-500">
                              Carregando histórico completo de Notas Fiscais…
                            </p>
                          </div>
                        );
                      }

                      if (historyRequired && historyError && !historyLoaded) {
                        return (
                          <div className="bg-rose-50 p-8 rounded-2xl border border-rose-200 shadow-sm text-center">
                            <AlertTriangle className="w-9 h-9 text-rose-500 mx-auto mb-2" />
                            <p className="text-sm font-bold text-rose-700">
                              Não foi possível carregar o histórico solicitado.
                            </p>
                            <p className="mt-1 text-xs font-medium text-rose-600">{historyError}</p>
                            <button
                              type="button"
                              onClick={() => void loadCompleteHistory()}
                              className="mt-3 px-4 py-2 rounded-xl bg-white border border-rose-200 text-xs font-bold text-rose-700 hover:bg-rose-100 transition-all"
                            >
                              Tentar novamente
                            </button>
                          </div>
                        );
                      }

                      if (filteredInvoices.length === 0) {
                        return (
                          <div className="bg-white p-8 rounded-2xl border border-gray-100 shadow-sm text-center">
                            <FileText className="w-10 h-10 text-gray-300 mx-auto mb-2" />
                            <p className="text-sm font-semibold text-gray-400">Nenhuma Nota Fiscal encontrada.</p>
                            <button 
                              onClick={() => { setNfPdfFile(null); setNfSubTab('cadastrar'); }}
                              className="mt-3 text-[#00288e] text-xs font-bold hover:underline animate-pulse"
                            >
                              Lançar nova nota fiscal agora
                            </button>
                          </div>
                        );
                      }

                      return visibleInvoices.map((inv) => {
                        const targetEmpenho = empenhosById.get(inv.empenhoId);
                        const invoiceMeta = invoiceDerived.byKey.get(getInvoiceRecordKey(inv));
                        const requiresTR = invoiceMeta?.requiresTR ?? classRequiresTermoRecebimento(
                          targetEmpenho?.classification,
                          empenhoClasses
                        );
                        const currentLocation = invoiceMeta?.currentLocation ?? getInvoiceLocation(inv);

                        return (
                        <div key={getInvoiceRecordKey(inv)} data-testid={'invoice-record-'+getInvoiceRecordKey(inv)} className="bg-white rounded-2xl border border-gray-100 p-5 shadow-sm space-y-4 hover:border-blue-100 transition-all">
                          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 pb-3 border-b border-gray-50">
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="bg-blue-50 text-[#00288e] text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full">
                                  NF-e #{inv.id}{inv.fiscalSeries!==undefined?' · Série '+inv.fiscalSeries:''}
                                </span>
                                {inv.termoNumero && (
                                  <span className="bg-emerald-50 text-emerald-700 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border border-emerald-100 flex items-center gap-1">
                                    <Check className="w-3 h-3" /> Termo Nº {inv.termoNumero} ({formatDateOnly(inv.termoEmissaoDate || inv.registeredAt || inv.issueDate)})
                                  </span>
                                )}
                                <EmpenhoDocumentMenu
                                  empenho={targetEmpenho}
                                  empenhoId={inv.empenhoId}
                                  user={user}
                                  onNotify={showToast}
                                />
                              </div>
                              <h4 className="text-base font-bold text-[#0b1c30] mt-1">{inv.supplier}</h4>
                              {inv.fiscalOrigin && inv.registeredAt && (
                                <p className="mt-1 text-xs text-slate-500" data-testid="nf-origem-integracao">
                                  Origem: {inv.fiscalOrigin === 'gmail' ? 'Gmail' : 'Chat'} · Cadastrada em {formatDateTime(inv.registeredAt)}
                                </p>
                              )}
                            </div>
                            <div className="flex items-center justify-between w-full sm:w-auto gap-4">
                              <div className="text-left sm:text-right">
                                <p className="text-[10px] text-gray-400 font-bold uppercase tracking-wider">Valor Total</p>
                                <p className="text-lg font-extrabold text-[#00288e]">
                                  R$ {inv.totalValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                                </p>
                              </div>
                              <div className="flex items-center gap-1.5 border-l pl-3 border-gray-100">
                                <button
                                  onClick={() => { setNfPdfFile(null); handleEditInvoice(inv); }}
                                  className="p-2 text-[#00288e] hover:bg-blue-50 rounded-xl transition-all active:scale-95 border border-blue-50 hover:border-blue-100"
                                  title="Editar Nota Fiscal"
                                >
                                  <Edit className="w-4 h-4" />
                                </button>
                                <button
                                  onClick={() => handleDeleteInvoice(inv)}
                                  className="p-2 text-rose-600 hover:bg-rose-50 rounded-xl transition-all active:scale-95 border border-rose-50 hover:border-rose-100"
                                  title="Excluir Nota Fiscal"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 xl:grid-cols-2 2xl:grid-cols-4 gap-3">
                            <InvoiceDocumentActions
                              invoice={inv}
                              user={user}
                              onDocumentUploaded={handleInvoiceDocumentUploaded}
                              onNotify={showToast}
                            />
                            <InvoiceMirrorDocumentActions
                              invoice={inv}
                              user={user}
                              onDocumentUploaded={handleInvoiceMirrorDocumentUploaded}
                              onNotify={showToast}
                            />
                            <InvoiceAuthenticityDocumentActions
                              invoice={inv}
                              user={user}
                              onDocumentUploaded={handleInvoiceAuthenticityUploaded}
                              onNotify={showToast}
                            />
                            {requiresTR ? (
                              <TermoRecebimentoActions
                                invoice={inv}
                                onAction={handleTermoRecebimentoAction}
                              />
                            ) : (
                              <section className="bg-white/80 backdrop-blur-md p-5 rounded-2xl border border-emerald-100 shadow-sm">
                                <div className="flex items-start gap-3">
                                  <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center flex-shrink-0">
                                    <CheckCircle2 className="w-5 h-5" />
                                  </div>
                                  <div>
                                    <h4 className="text-sm font-black text-[#0b1c30]">Termo de Recebimento dispensado</h4>
                                    <p className="text-xs font-semibold text-gray-600 mt-0.5">
                                      A classe {targetEmpenho?.classification || 'QR'} está configurada sem exigência de TR ou Comissão de Recebimento.
                                    </p>
                                  </div>
                                </div>
                              </section>
                            )}
                          </div>

                          <InvoiceOtherDocumentsActions
                            invoice={inv}
                            user={user}
                            onDocumentUploaded={handleInvoiceOtherDocumentUploaded}
                            onDocumentRemoved={handleInvoiceOtherDocumentRemoved}
                            onNotify={showToast}
                          />

                          <div className="rounded-xl border border-sky-100 bg-sky-50/50 p-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
                            <div>
                              <span className="text-[10px] font-extrabold uppercase tracking-wider text-sky-700 block">Localização atual da Nota Fiscal</span>
                              <p className="text-xs text-gray-500 font-medium mt-0.5">
                                {requiresTR
                                  ? 'Altere este campo quando a NF retornar da Comissão ou Tesouraria para correção. O histórico de datas permanece preservado.'
                                  : 'Esta classe dispensa Comissão de Recebimento. A NF tramita diretamente entre Aprovisionamento e Tesouraria.'}
                              </p>
                            </div>
                            <select
                              value={getInvoiceLocation(inv)}
                              onChange={(event) => runInvoiceTransition(getInvoiceRecordKey(inv), () => handleUpdateInvoiceLocation(getInvoiceRecordKey(inv), event.target.value))}
                              disabled={processingInvoiceId !== null}
                              aria-busy={processingInvoiceId === getInvoiceRecordKey(inv)}
                              className="h-10 px-3 rounded-xl border border-sky-200 bg-white text-xs font-extrabold text-sky-900 outline-none focus:ring-1 focus:ring-sky-500 min-w-[220px] disabled:opacity-60 disabled:cursor-wait"
                            >
                              <option value="APROVISIONAMENTO">Aprovisionamento</option>
                              {(requiresTR || currentLocation === 'COMISSAO') && (
                                <option value="COMISSAO">
                                  {requiresTR ? 'Comissão de Recebimento' : 'Comissão de Recebimento (histórico)'}
                                </option>
                              )}
                              <option value="TESOURARIA">Tesouraria</option>
                            </select>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
                            {/* 1. DATA DE CADASTRAMENTO */}
                            <div className="bg-gray-50/50 p-3 rounded-xl border border-gray-100 flex items-center gap-3">
                              <div className="p-2 bg-blue-50 text-blue-600 rounded-lg">
                                <Calendar className="w-5 h-5" />
                              </div>
                              <div>
                                <span className="text-[10px] text-gray-400 font-bold uppercase block">Cadastramento</span>
                                <span className="text-xs font-bold text-gray-700">
                                  {inv.registeredAt ? formatDateTime(inv.registeredAt) : formatDateTime(inv.issueDate)}
                                </span>
                              </div>
                            </div>

                            {/* 2. COMISSÃO DE RECEBIMENTO */}
                            <div className="bg-gray-50/50 p-3 rounded-xl border border-gray-100 flex flex-col justify-between gap-2">
                              <div className="flex items-center gap-3">
                                <div className={`p-2 rounded-lg ${
                                  requiresTR
                                    ? (inv.comissaoDate ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600')
                                    : 'bg-emerald-50 text-emerald-600'
                                }`}>
                                  <CheckCircle2 className="w-5 h-5" />
                                </div>
                                <div>
                                  <span className="text-[10px] text-gray-400 font-bold uppercase block">Comissão de Recebimento</span>
                                  {!requiresTR ? (
                                    <span className="text-xs font-bold text-emerald-700">
                                      Dispensada — classe {targetEmpenho?.classification || 'QR'}
                                    </span>
                                  ) : inv.comissaoDate ? (
                                    <span className="text-xs font-bold text-emerald-700">
                                      Recebido: {formatDateTime(inv.comissaoDate)}
                                    </span>
                                  ) : (
                                    <span className="text-xs font-semibold text-amber-600">Aguardando Envio</span>
                                  )}
                                </div>
                              </div>
                              
                              {requiresTR && currentLocation === 'APROVISIONAMENTO' && (
                                <button
                                  onClick={() => runInvoiceTransition(getInvoiceRecordKey(inv), () => handleMarkComissao(getInvoiceRecordKey(inv)))}
                                  disabled={processingInvoiceId !== null}
                                  aria-busy={processingInvoiceId === getInvoiceRecordKey(inv)}
                                  className="mt-1 w-full py-1.5 bg-[#dde1ff] hover:bg-[#00288e] text-[#001453] hover:text-white rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 disabled:opacity-60 disabled:cursor-wait"
                                >
                                  {processingInvoiceId === getInvoiceRecordKey(inv) ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                                  {processingInvoiceId === getInvoiceRecordKey(inv) ? 'Enviando…' : 'Enviar p/ Comissão'}
                                </button>
                              )}
                            </div>

                            {/* 3. SETOR DE TESOURARIA */}
                            <div className="bg-gray-50/50 p-3 rounded-xl border border-gray-100 flex flex-col justify-between gap-2">
                              <div className="flex items-center gap-3">
                                <div className={`p-2 rounded-lg ${inv.tesourariaDate ? 'bg-purple-50 text-purple-600' : 'bg-gray-100 text-gray-400'}`}>
                                  <Clock className="w-5 h-5" />
                                </div>
                                <div className="min-w-0">
                                  <span className="text-[10px] text-gray-400 font-bold uppercase block">Setor de Tesouraria (Fim)</span>
                                  {inv.tesourariaDate ? (
                                    <span className="text-xs font-bold text-purple-700">
                                      Pago/Finalizado: {formatDateTime(inv.tesourariaDate)}
                                    </span>
                                  ) : (
                                    <span className="text-xs font-semibold text-gray-400 font-medium">Pendente</span>
                                  )}
                                  {inv.spedNup && (
                                    <span className="mt-0.5 block truncate font-mono text-[10px] font-bold text-indigo-700" title={inv.spedNup}>
                                      NUP: {inv.spedNup}
                                    </span>
                                  )}
                                </div>
                              </div>

                              {(currentLocation === 'COMISSAO' || (!requiresTR && currentLocation === 'APROVISIONAMENTO') || currentLocation === 'TESOURARIA') && (() => {
                                const recordKey = getInvoiceRecordKey(inv);
                                const draftValue = spedNupDrafts[recordKey] ?? inv.spedNup ?? '';
                                const normalizedDraft = normalizeSpedNup(draftValue);
                                const nupValid = isValidOptionalSpedNup(draftValue);
                                const nupChanged = normalizedDraft !== (inv.spedNup || '');

                                return (
                                  <div className="mt-1 space-y-2">
                                    <label className="block">
                                      <span className="mb-1 block text-[9px] font-extrabold uppercase tracking-wider text-gray-400">
                                        NUP do SPED · opcional
                                      </span>
                                      <input
                                        type="text"
                                        value={draftValue}
                                        onChange={(event) =>
                                          setSpedNupDrafts((current) => ({
                                            ...current,
                                            [recordKey]: event.target.value,
                                          }))
                                        }
                                        onBlur={() => {
                                          if (!draftValue.trim() || nupValid) {
                                            setSpedNupDrafts((current) => ({
                                              ...current,
                                              [recordKey]: normalizedDraft,
                                            }));
                                          }
                                        }}
                                        placeholder="64594.015046/2026-11"
                                        maxLength={22}
                                        aria-label={`NUP do SPED da Nota Fiscal ${inv.id}`}
                                        className={`w-full rounded-lg border bg-white px-2.5 py-2 font-mono text-[11px] font-bold text-gray-700 outline-none transition focus:ring-1 ${nupValid ? 'border-gray-200 focus:border-[#00288e] focus:ring-[#00288e]/20' : 'border-rose-300 focus:border-rose-500 focus:ring-rose-200'}`}
                                      />
                                      {!nupValid && (
                                        <span className="mt-1 block text-[9px] font-semibold text-rose-600">
                                          Use 00000.000000/0000-00 ou deixe em branco.
                                        </span>
                                      )}
                                    </label>

                                    {currentLocation === 'TESOURARIA' ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          runInvoiceTransition(recordKey, async () => {
                                            const updated = await handleSaveSpedNup(recordKey, draftValue);
                                            if (updated) {
                                              setSpedNupDrafts((current) => ({
                                                ...current,
                                                [recordKey]: updated.spedNup || '',
                                              }));
                                            }
                                          })
                                        }
                                        disabled={processingInvoiceId !== null || !nupValid || !nupChanged}
                                        aria-busy={processingInvoiceId === recordKey}
                                        className="w-full py-1.5 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 disabled:opacity-45 disabled:cursor-not-allowed"
                                        title="Salvar ou corrigir o NUP do processo SPED desta Nota Fiscal"
                                      >
                                        {processingInvoiceId === recordKey ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                                        {processingInvoiceId === recordKey ? 'Salvando…' : 'Salvar NUP'}
                                      </button>
                                    ) : (
                                      <button
                                        onClick={() =>
                                          runInvoiceTransition(recordKey, async () => {
                                            const updated = await handleMarkTesouraria(recordKey, draftValue);
                                            if (updated) {
                                              setSpedNupDrafts((current) => ({
                                                ...current,
                                                [recordKey]: updated.spedNup || '',
                                              }));
                                            }
                                          })
                                        }
                                        disabled={processingInvoiceId !== null || !nupValid}
                                        aria-busy={processingInvoiceId === recordKey}
                                        className="w-full py-1.5 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 bg-[#00288e] hover:bg-[#1e40af] text-white shadow-sm disabled:opacity-60 disabled:cursor-wait"
                                        title={requiresTR ? 'Enviar NF recebida pela Comissão para a Tesouraria; NUP do SPED é opcional' : 'Enviar diretamente para a Tesouraria — TR dispensado; NUP do SPED é opcional'}
                                      >
                                        {processingInvoiceId === recordKey ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                                        {processingInvoiceId === recordKey ? 'Enviando…' : 'Enviar p/ Tesouraria'}
                                      </button>
                                    )}
                                  </div>
                                );
                              })()}
                            </div>
                          </div>
                          
                          {/* Show invoice items inside for full details */}
                          <div className="bg-gray-50/30 rounded-xl p-3 border border-gray-100/50 mt-2">
                            <p className="text-[10px] text-gray-400 font-bold uppercase tracking-wider mb-2">Itens Conciliados</p>
                            <div className="space-y-1.5">
                              {inv.items.map((it, idx) => {
                                const targetEmp = empenhosById.get(inv.empenhoId);
                                const targetItem = targetEmp?.items.find(i => i.id === it.itemId);
                                return (
                                  <div key={idx} className="flex justify-between text-xs text-gray-600 font-semibold">
                                    <span>{targetItem ? targetItem.name : `Item ID: ${it.itemId}`} × {it.quantity}</span>
                                    <span className="font-extrabold text-gray-700">R$ {it.subtotal.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          <div className="mt-3 rounded-2xl border border-indigo-100 bg-gradient-to-r from-indigo-50/80 to-blue-50/80 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                            <div>
                              <p className="text-xs font-black text-[#001453] uppercase tracking-wider">Documento de Liquidação Consolidada</p>
                              <p className="text-xs text-gray-600 font-medium mt-1">
                                {requiresTR
                                  ? 'Une, nesta ordem, Nota de Empenho + Nota Fiscal (quando houver) + Espelho da Nota Fiscal (quando anexado) + Certificado de Autenticidade (opcional) + Outros Documentos (quando anexados) + Termo de Recebimento em um único PDF.'
                                  : `Une Nota de Empenho + Nota Fiscal (quando houver) + Espelho da Nota Fiscal (quando anexado) + Certificado de Autenticidade (opcional) + Outros Documentos (quando anexados) em um único PDF. O TR é dispensado pela classe ${targetEmpenho?.classification || 'QR'}.`}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={consolidatingInvoiceId !== null}
                              onClick={async () => {
                                if (consolidatingInvoiceId) return;
                                setConsolidatingInvoiceId(inv.id);
                                try {
                                  await handleDownloadLiquidacaoConsolidada(inv);
                                } finally {
                                  setConsolidatingInvoiceId(null);
                                }
                              }}
                              className="h-11 px-5 bg-[#00288e] hover:bg-[#001e6a] text-white rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 shadow-sm disabled:opacity-60 disabled:cursor-wait whitespace-nowrap"
                            >
                              {consolidatingInvoiceId === inv.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />}
                              {consolidatingInvoiceId === inv.id ? 'Consolidando PDFs…' : 'Gerar e Baixar Consolidado'}
                            </button>
                          </div>
                        </div>
                        );
                      });
                    })()}
                    {mode === 'essencial' && visibleInvoices.length < filteredInvoices.length && !historyLoading && (
                      <div className="flex flex-col items-center gap-2 py-4">
                        <p className="text-xs text-gray-500 font-medium">
                          Exibindo {visibleInvoices.length} de {filteredInvoices.length} notas filtradas
                        </p>
                        <button
                          type="button"
                          onClick={() => setVisibleInvoiceCount((count) => count + 24)}
                          className="rounded-xl border border-blue-200 bg-white px-5 py-2.5 text-xs font-bold text-[#00288e] hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
                        >
                          Mostrar mais 24 notas fiscais
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Sub-Tab 2: Cadastrar Nova Nota Fiscal */}
              {nfSubTab === 'cadastrar' && (
                <div className="space-y-6">
                  {editingInvoice && (
                    <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row gap-4 items-start sm:items-center justify-between shadow-sm">
                      <div className="flex gap-3">
                        <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
                        <div>
                          <p className="text-sm font-bold text-amber-900">Modo de Edição de Nota Fiscal</p>
                          <p className="text-xs font-semibold text-amber-700">Você está alterando os dados da Nota Fiscal nº {editingInvoice.id}.</p>
                        </div>
                      </div>
                      <button
                        onClick={() => {
                          setEditingInvoice(null);
                          setNfPdfFile(null);
                          setNfNumber('');
                          setNfQuantities({});
                          setNfSubTab('acompanhar');
                          showToast('Edição cancelada.', 'info');
                        }}
                        className="px-4 py-2 bg-white hover:bg-amber-100 border border-amber-200 text-amber-800 rounded-xl text-xs font-bold transition-all active:scale-95 shadow-sm"
                      >
                        Cancelar Edição
                      </button>
                    </div>
                  )}

                  {/* Step 1: Select Active Commitment */}
                  <section className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm space-y-4">
                    <h3 className="font-bold text-sm text-[#00288e] uppercase tracking-wider flex items-center gap-1.5">
                      <Search className="w-4 h-4" /> 1. VINCULAR AO EMPENHO ATIVO
                    </h3>
                    
                    <div>
                      <NfEmpenhoPicker
                        empenhos={empenhos}
                        selectedId={selectedNFCommitmentId}
                        onSelect={setSelectedNFCommitmentId}
                      />
                    </div>
                  </section>

                  {/* Step 2: Invoice Metadata details */}
                  <section className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm space-y-4">
                    <h3 className="font-bold text-sm text-[#00288e] uppercase tracking-wider flex items-center gap-1.5">
                      <FileText className="w-4 h-4" /> 2. DADOS DA NOTA FISCAL
                    </h3>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1.5">Número da Nota Fiscal (NF-e)</label>
                        <input 
                          type="number" 
                          placeholder="Ex: 102938"
                          value={nfNumber}
                          onChange={(e) => setNfNumber(e.target.value)}
                          className="w-full h-12 px-4 bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-[#00288e] outline-none font-semibold text-sm text-[#0b1c30] transition-colors shadow-inner"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1.5">Data de Emissão da NF</label>
                        <input 
                          type="date" aria-label="Data de Emissão da NF"
                          value={nfDate}
                          onChange={(e) => setNfDate(e.target.value)}
                          className="w-full h-12 px-4 bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-[#00288e] outline-none font-semibold text-sm text-[#0b1c30] transition-colors shadow-inner"
                        />
                      </div>
                    </div>

                    {fiscalMode&&!editingInvoice&&<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {([['emitente','CNPJ do emitente'],['serie','Série da NF-e'],['destinatario','CNPJ do destinatário'],['total','Total do DANFE (R$)']] as const).map(([key,label])=><label key={key} className="text-xs font-bold text-gray-600">{label}<input value={fiscal[key]} onChange={e=>setFiscal(old=>({...old,[key]:e.target.value,reviewed:false}))} className="mt-1 w-full rounded-xl border p-3 text-sm" inputMode={key==='serie'?'numeric':key==='total'?'decimal':'text'}/></label>)}
                      <label className="sm:col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={fiscal.reviewed} onChange={e=>setFiscal(old=>({...old,reviewed:e.target.checked}))}/> Conferi a série, o destinatário, os itens e os valores no PDF.</label>
                    </div>}
                    <div className="rounded-xl border border-emerald-100 bg-emerald-50/40 p-4">
                      <input ref={nfPdfInputRef} type="file" accept="application/pdf,.pdf" className="hidden" onChange={handleNfPdfSelection} />
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-extrabold text-emerald-800 uppercase tracking-wider flex items-center gap-1.5"><FileText className="w-4 h-4" /> Documento — Nota Fiscal</p>
                          {nfPdfFile ? (
                            <p className="text-xs font-semibold text-gray-700 truncate mt-1">{nfPdfFile.name} • {(nfPdfFile.size / (1024 * 1024)).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB</p>
                          ) : editingInvoice?.notaFiscalPdf ? (
                            <p className="text-xs font-semibold text-gray-600 truncate mt-1">Atual: {editingInvoice.notaFiscalPdf.originalName}. Selecione outro PDF somente para substituir.</p>
                          ) : (
                            <p className="text-xs text-gray-500 font-medium mt-1">{fiscalMode?'Obrigatório para o cadastro fiscal: DANFE em PDF, inclusive PDF de foto.':'Opcional. Anexe o PDF digitalizado da NF; o arquivo ficará em armazenamento privado.'}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          {nfPdfFile && (
                            <button type="button" onClick={() => setNfPdfFile(null)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-100 bg-white text-rose-600 hover:bg-rose-50 text-xs font-bold">
                              <X className="w-3.5 h-3.5" /> Remover
                            </button>
                          )}
                          <button type="button" onClick={() => nfPdfInputRef.current?.click()} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 text-xs font-bold">
                            <Upload className="w-3.5 h-3.5" /> {nfPdfFile || editingInvoice?.notaFiscalPdf ? 'Selecionar outro PDF' : 'Anexar PDF'}
                          </button>
                        </div>
                      </div>
                    </div>
                  </section>

                  {/* Step 3: Items reconciliation table */}
                  <section className="space-y-4">
                    <div className="flex justify-between items-center px-1">
                      <h3 className="font-bold text-xs text-gray-400 uppercase tracking-wider">
                        ITENS DO EMPENHO #{selectedNFCommitmentId}
                      </h3>
                      <span className="bg-amber-100 text-amber-800 px-3 py-1 rounded-full font-bold text-xs">Pendente</span>
                    </div>

                    {/* Grid checklist of items */}
                    {(() => {
                      const targetEmpenho = empenhosById.get(selectedNFCommitmentId);
                      if (!targetEmpenho || targetEmpenho.items.length === 0) {
                        return (
                          <div className="bg-white p-8 rounded-2xl border border-gray-100 shadow-sm text-center">
                            <Package className="w-10 h-10 text-gray-300 mx-auto mb-2" />
                            <p className="text-sm font-semibold text-gray-400">Nenhum item cadastrado neste empenho.</p>
                            <button 
                              onClick={() => { setEditingEmpenhoId(selectedNFCommitmentId); setActiveTab('itens_empenho'); }}
                              className="mt-3 text-[#00288e] text-xs font-bold hover:underline"
                            >
                              Ir cadastrar itens no empenho
                            </button>
                          </div>
                        );
                      }

                      let grandTotal = 0;

                      return (
                        <div className="space-y-4 pb-32">
                          {targetEmpenho.items.map((item) => {
                            const oldItemQty = editingInvoice 
                              ? (editingInvoice.items.find(it => it.itemId === item.id)?.quantity || 0)
                              : 0;
                            const balance = item.quantity - item.received + oldItemQty;
                            const inputVal = nfQuantities[item.id] || 0;
                            const subtotal = inputVal * item.unitPrice;
                            grandTotal += subtotal;

                            return (
                              <div key={item.id} className="bg-white rounded-2xl border border-gray-100 p-4 sm:p-5 shadow-sm space-y-4 transition-all hover:border-blue-100">
                                <div className="flex justify-between items-start gap-4">
                                  <span className="font-bold text-sm text-gray-800 leading-tight line-clamp-2">{item.name}</span>
                                  <span className="text-[10px] text-gray-400 font-mono flex-shrink-0">ID: {item.id}</span>
                                </div>

                                <div className="flex items-center gap-6 flex-wrap sm:flex-nowrap">
                                  <div className="flex flex-col min-w-[100px]">
                                    <span className="text-[10px] text-gray-400 font-bold uppercase tracking-wider">Saldo do Empenho</span>
                                    <span className="text-lg font-extrabold text-[#0058be]">
                                      {balance.toLocaleString('pt-BR')} <span className="text-xs font-semibold text-gray-400">{item.unit}</span>
                                    </span>
                                  </div>

                                  <div className="flex-1 min-w-[150px]">
                                    <label className="text-[10px] text-gray-400 font-bold uppercase tracking-wider block mb-1">Qtd nesta NF</label>
                                    <input 
                                      type="number"
                                      min="0"
                                      placeholder="0"
                                      value={nfQuantities[item.id] === undefined || nfQuantities[item.id] === 0 ? '' : nfQuantities[item.id]}
                                      onChange={(e) => {
                                        const val = Math.max(0, parseFloat(e.target.value) || 0);
                                        setNfQuantities({
                                          ...nfQuantities,
                                          [item.id]: val,
                                        });
                                      }}
                                      onKeyDown={(e) => {
                                        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                                          e.preventDefault();
                                        }
                                      }}
                                      onWheel={(e) => e.currentTarget.blur()}
                                      className={`w-full h-11 text-center font-bold text-lg rounded-xl focus:ring-2 outline-none transition-all ${
                                        inputVal > balance
                                          ? 'bg-rose-50 text-rose-700 border-rose-300 focus:ring-rose-200 focus:border-rose-500 border'
                                          : inputVal > 0 
                                            ? 'bg-[#dde1ff] text-[#001453] border-transparent focus:ring-[#00288e]' 
                                            : 'bg-gray-50 text-gray-700 border border-gray-100 focus:ring-blue-200'
                                      }`}
                                    />
                                    {inputVal > balance && (
                                      <p className="text-[10px] text-rose-600 font-bold mt-1 text-center animate-pulse">
                                        Excede o saldo disponível ({balance})
                                      </p>
                                    )}
                                  </div>
                                </div>

                                <div className="flex justify-between items-center pt-3 border-t border-gray-100 text-xs">
                                  <span className="text-gray-400 font-medium">Vlr. Unit: R$ {item.unitPrice.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
                                  <div className="text-right">
                                    <span className="text-[10px] text-gray-400 font-bold block">Subtotal</span>
                                    <span className="font-bold text-sm text-[#00288e]">
                                      R$ {subtotal.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            );
                          })}

                          {/* Floating bottom footer specifically for the NF totals */}
                          <footer className="fixed bottom-0 left-0 lg:left-72 right-0 bg-white border-t border-gray-100 shadow-[0_-4px_16px_rgba(0,0,0,0.05)] p-4 z-40">
                            <div className="max-w-4xl mx-auto flex items-center justify-between gap-4">
                              <div className="flex flex-col">
                                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Valor Total da NF</span>
                                <span className="text-xl sm:text-2xl font-extrabold text-[#00288e]">
                                  R$ {grandTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                                </span>
                              </div>
                              <button 
                                onClick={async () => {
                                  if (isSavingInvoice) return;
                                  setIsSavingInvoice(true);
                                  try {
                                    const saved = await handleSaveInvoice(nfPdfFile,fiscal);
                                    if (saved) {setNfPdfFile(null);setFiscal({emitente:'',serie:'',destinatario:'',total:'',reviewed:false});}
                                  } finally {
                                    setIsSavingInvoice(false);
                                  }
                                }}
                                disabled={isSavingInvoice}
                                aria-busy={isSavingInvoice}
                                className="h-12 px-6 sm:px-8 bg-[#00288e] text-white rounded-full font-bold text-xs sm:text-sm shadow-md active:scale-95 transition-all duration-100 hover:bg-[#1e40af] flex items-center gap-2 disabled:opacity-60 disabled:cursor-wait"
                              >
                                {isSavingInvoice ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} {isSavingInvoice ? 'Salvando recebimento…' : 'Salvar Recebimento'}
                              </button>
                            </div>
                          </footer>

                        </div>
                      );
                    })()}
                  </section>
                </div>
              )}

              {/* Sub-Tab 3: Comissões de Recebimento */}
              {nfSubTab === 'comissao' && (
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 pb-24">
                  {/* Left Column: Register New Committee */}
                  <div className="xl:col-span-6 bg-white p-5 sm:p-6 rounded-2xl border border-gray-100 shadow-sm space-y-6">
                    <div>
                      <h3 className="text-lg font-bold text-[#0b1c30] tracking-tight flex items-center gap-2">
                        <Users className="w-5 h-5 text-[#00288e]" /> {editingComissaoId ? 'Editar Comissão de Recebimento' : 'Cadastrar Comissão de Recebimento'}
                      </h3>
                      <p className="text-xs text-gray-500 font-medium font-semibold">As comissões são nomeadas mensalmente por Boletim da OM: {organizationShortName}</p>
                    </div>

                    <div className="space-y-4">
                      {/* Month of reference */}
                      <div>
                        <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Mês da Comissão</label>
                        <input 
                          type="month"
                          value={comissaoMes}
                          onChange={(e) => setComissaoMes(e.target.value)}
                          disabled={!!editingComissaoId}
                          className="w-full h-11 px-3 bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-[#00288e] outline-none font-semibold text-sm text-[#0b1c30] transition-colors shadow-inner"
                        />
                      </div>

                      {/* Bulletin details */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Boletim Interno nº</label>
                          <input 
                            type="text"
                            placeholder="Ex: 145"
                            value={comissaoBoletimNum}
                            onChange={(e) => setComissaoBoletimNum(e.target.value)}
                            className="w-full h-11 px-3 bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-[#00288e] outline-none font-semibold text-sm text-[#0b1c30] transition-colors shadow-inner"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Data do Boletim</label>
                          <input 
                            type="date"
                            value={comissaoBoletimDate}
                            onChange={(e) => setComissaoBoletimDate(e.target.value)}
                            className="w-full h-11 px-3 bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-[#00288e] outline-none font-semibold text-sm text-[#0b1c30] transition-colors shadow-inner"
                          />
                        </div>
                      </div>

                      {/* President */}
                      <div className="p-4 bg-blue-50/50 rounded-xl border border-blue-100/50 space-y-3">
                        <div className="flex items-center gap-2 pb-2 border-b border-blue-100/30">
                          <UserCheck className="w-4 h-4 text-[#00288e]" />
                          <span className="text-xs font-extrabold text-[#00288e] uppercase tracking-wider">Presidente da Comissão</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div className="sm:col-span-1">
                            <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1">Posto/Grad.</label>
                            <select
                              value={comissaoPresPosto}
                              onChange={(e) => setComissaoPresPosto(e.target.value)}
                              className="w-full h-10 px-2 rounded-lg border border-gray-200 bg-white focus:border-[#00288e] outline-none font-bold text-xs text-[#0b1c30]"
                            >
                              {MILITARY_RANKS.map(rank => (
                                <option key={rank} value={rank}>{rank}</option>
                              ))}
                            </select>
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1">Nome Completo</label>
                            <input 
                              type="text"
                              placeholder="Ex: Carlos Eduardo Souza Silva"
                              value={comissaoPresNome}
                              onChange={(e) => setComissaoPresNome(e.target.value)}
                              className="w-full h-10 px-3 bg-white border border-gray-200 rounded-lg focus:border-[#00288e] outline-none font-semibold text-xs text-[#0b1c30] shadow-sm"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Auxiliaries */}
                      <div className="p-4 bg-gray-50/70 rounded-xl border border-gray-100 space-y-4">
                        <span className="text-xs font-extrabold text-gray-500 uppercase tracking-wider block border-b border-gray-200/50 pb-2">
                          Membros Auxiliares (até 3, opcionais)
                        </span>

                        {/* Auxiliary 1 */}
                        <div className="space-y-1">
                          <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">1º Auxiliar</span>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="sm:col-span-1">
                              <select
                                value={comissaoAux1Posto}
                                onChange={(e) => setComissaoAux1Posto(e.target.value)}
                                className="w-full h-10 px-2 rounded-lg border border-gray-200 bg-white focus:border-[#00288e] outline-none font-bold text-xs text-[#0b1c30]"
                              >
                                {MILITARY_RANKS.map(rank => (
                                  <option key={rank} value={rank}>{rank}</option>
                                ))}
                              </select>
                            </div>
                            <div className="sm:col-span-2">
                              <input 
                                type="text"
                                placeholder="Nome completo do 1º auxiliar"
                                value={comissaoAux1Nome}
                                onChange={(e) => setComissaoAux1Nome(e.target.value)}
                                className="w-full h-10 px-3 bg-white border border-gray-200 rounded-lg focus:border-[#00288e] outline-none font-semibold text-xs text-[#0b1c30] shadow-sm"
                              />
                            </div>
                          </div>
                        </div>

                        {/* Auxiliary 2 */}
                        <div className="space-y-1 pt-2 border-t border-gray-200/30">
                          <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">2º Auxiliar</span>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="sm:col-span-1">
                              <select
                                value={comissaoAux2Posto}
                                onChange={(e) => setComissaoAux2Posto(e.target.value)}
                                className="w-full h-10 px-2 rounded-lg border border-gray-200 bg-white focus:border-[#00288e] outline-none font-bold text-xs text-[#0b1c30]"
                              >
                                {MILITARY_RANKS.map(rank => (
                                  <option key={rank} value={rank}>{rank}</option>
                                ))}
                              </select>
                            </div>
                            <div className="sm:col-span-2">
                              <input 
                                type="text"
                                placeholder="Nome completo do 2º auxiliar"
                                value={comissaoAux2Nome}
                                onChange={(e) => setComissaoAux2Nome(e.target.value)}
                                className="w-full h-10 px-3 bg-white border border-gray-200 rounded-lg focus:border-[#00288e] outline-none font-semibold text-xs text-[#0b1c30] shadow-sm"
                              />
                            </div>
                          </div>
                        </div>

                        {/* Auxiliary 3 */}
                        <div className="space-y-1 pt-2 border-t border-gray-200/30">
                          <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">3º Auxiliar</span>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="sm:col-span-1">
                              <select
                                value={comissaoAux3Posto}
                                onChange={(e) => setComissaoAux3Posto(e.target.value)}
                                className="w-full h-10 px-2 rounded-lg border border-gray-200 bg-white focus:border-[#00288e] outline-none font-bold text-xs text-[#0b1c30]"
                              >
                                {MILITARY_RANKS.map(rank => (
                                  <option key={rank} value={rank}>{rank}</option>
                                ))}
                              </select>
                            </div>
                            <div className="sm:col-span-2">
                              <input 
                                type="text"
                                placeholder="Nome completo do 3º auxiliar"
                                value={comissaoAux3Nome}
                                onChange={(e) => setComissaoAux3Nome(e.target.value)}
                                className="w-full h-10 px-3 bg-white border border-gray-200 rounded-lg focus:border-[#00288e] outline-none font-semibold text-xs text-[#0b1c30] shadow-sm"
                              />
                            </div>
                          </div>
                        </div>

                      </div>

                      <div className="p-4 bg-slate-50 rounded-xl border border-gray-100 space-y-2">
                        <label htmlFor="comissao-visto" className="block text-xs font-extrabold text-gray-600 uppercase tracking-wider">
                          Autoridade responsável pelo visto no Termo
                        </label>
                        <select
                          id="comissao-visto"
                          value={comissaoVistoResponsavel}
                          onChange={(event) => setComissaoVistoResponsavel(event.target.value as ComissaoVistoResponsavel)}
                          className="w-full h-11 px-3 rounded-xl border border-gray-200 bg-white font-semibold text-sm text-[#0b1c30] focus:border-[#00288e] outline-none"
                        >
                          <option value="FISCAL_ADMINISTRATIVO">Fiscal Administrativo</option>
                          <option value="ORDENADOR_DESPESAS">Ordenador de Despesas</option>
                        </select>
                      </div>

                      {editingComissaoId && (
                        <button
                          type="button"
                          onClick={cancelComissaoEditing}
                          disabled={isSavingComissao}
                          className="w-full h-10 rounded-xl border border-gray-200 bg-white text-gray-600 font-bold text-xs hover:bg-gray-50 disabled:opacity-60"
                        >
                          Cancelar edição
                        </button>
                      )}

                      <button
                        onClick={saveComissaoWithFeedback}
                        disabled={isSavingComissao}
                        aria-busy={isSavingComissao}
                        className="w-full h-11 bg-[#00288e] text-white rounded-xl font-bold text-xs hover:bg-[#1e40af] transition-all flex items-center justify-center gap-2 shadow-md active:scale-95 disabled:opacity-60 disabled:cursor-wait"
                      >
                        {isSavingComissao ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                        {isSavingComissao ? 'Salvando Comissão…' : editingComissaoId ? 'Salvar Alterações da Comissão' : 'Salvar Comissão de Recebimento'}
                      </button>

                    </div>
                  </div>

                  {/* Right Column: List Existing Committees */}
                  <div className="xl:col-span-6 space-y-4">
                    <div className="flex justify-between items-center px-1">
                      <div>
                        <h3 className="text-lg font-bold text-[#0b1c30] tracking-tight">Comissões Nomeadas</h3>
                        <p className="text-xs text-gray-500 font-medium">Histórico mensal de comissões ativas na {organizationShortName}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        {comissoes.length > 0 && (
                          <button
                            onClick={handleDeleteAllComissoes}
                            className="px-3 py-1.5 bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-700 rounded-lg font-bold text-[11px] flex items-center gap-1.5 active:scale-95 transition-all shadow-sm cursor-pointer"
                            title="Apagar todas as comissões cadastradas"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Apagar Todas
                          </button>
                        )}
                        <span className="bg-blue-50 text-[#00288e] text-xs font-bold px-3 py-1 rounded-full border border-blue-100">
                          {comissoes.length} {comissoes.length === 1 ? 'comissão' : 'comissões'}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-4 overflow-y-auto max-h-[700px] pr-1">
                      {comissoes.length === 0 ? (
                        <div className="bg-white p-8 rounded-2xl border border-gray-100 shadow-sm text-center">
                          <Users className="w-10 h-10 text-gray-300 mx-auto mb-2" />
                          <p className="text-sm font-semibold text-gray-400">Nenhuma comissão cadastrada.</p>
                        </div>
                      ) : (
                        comissoes.map((com) => {
                          const [year, month] = com.mesReferencia.split('-');
                          const monthNames = [
                            'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
                            'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
                          ];
                          const monthName = monthNames[parseInt(month, 10) - 1] || com.mesReferencia;

                          return (
                            <div key={com.id} className="bg-white rounded-2xl border border-gray-100 p-5 shadow-sm space-y-4 hover:border-blue-100 transition-all relative group">
                              <div className="flex justify-between items-start gap-4">
                                <div>
                                  <h4 className="text-base font-extrabold text-[#00288e]">
                                    {monthName} de {year}
                                  </h4>
                                  <p className="text-xs text-gray-400 font-semibold mt-0.5">
                                    Mês de Referência: <span className="font-bold text-gray-600">{com.mesReferencia}</span>
                                  </p>
                                </div>
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => startComissaoEditing(com)}
                                    disabled={isSavingComissao}
                                    className="text-gray-500 hover:text-blue-700 p-1.5 rounded-lg hover:bg-blue-50 transition-all disabled:opacity-50"
                                    title="Editar Comissão"
                                  >
                                    <Edit className="w-4 h-4" />
                                  </button>
                                <button
                                  onClick={async () => {
                                    if (confirm('Tem certeza que deseja excluir esta comissão?')) {
                                      if (user) {
                                        try {
                                          await removeComissao(user.uid, com.id);
                                        } catch (error) {
                                          showToast('Erro ao remover no Firebase. A comissão foi mantida.', 'error');
                                          return;
                                        }
                                      }
                                      const updated = comissoes.filter(c => c.id !== com.id);
                                      setComissoes(updated);
                                      showToast('Comissão excluída com sucesso!', 'info');
                                    }
                                  }}
                                  className="text-gray-400 hover:text-red-500 p-1.5 rounded-lg hover:bg-red-50 transition-all duration-200"
                                  title="Excluir Comissão"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                                </div>
                              </div>

                              <div className="bg-gray-50 p-3 rounded-xl border border-gray-100 text-xs text-gray-600 space-y-1">
                                <p className="font-bold text-[#0b1c30]">Nomeação por Boletim Interno</p>
                                <p className="font-medium text-gray-500">
                                  Boletim Interno nº <span className="font-bold text-gray-700">{com.boletimNumero}</span> da {organizationShortName} de <span className="font-bold text-gray-700">
                                    {(() => {
                                      try {
                                        const [y, m, d] = com.boletimData.split('-');
                                        return `${d}/${m}/${y}`;
                                      } catch {
                                        return com.boletimData;
                                      }
                                    })()}
                                  </span>
                                </p>
                              </div>

                              <p className="text-xs font-medium text-gray-500">
                                Visto no TR: {com.vistoResponsavel === 'ORDENADOR_DESPESAS' ? 'Ordenador de Despesas' : 'Fiscal Administrativo'}
                              </p>
                              <div className="space-y-2">
                                <div className="text-[10px] text-gray-400 font-bold uppercase tracking-wider">Membros Constituintes</div>
                                
                                {/* President item */}
                                <div className="flex items-center gap-3 bg-blue-50/40 p-2.5 rounded-lg border border-blue-50/80 text-xs">
                                  <div className="w-6 h-6 rounded-full bg-blue-100 text-[#00288e] flex items-center justify-center font-bold text-[10px] flex-shrink-0">
                                    P
                                  </div>
                                  <div>
                                    <span className="font-bold text-gray-400 block text-[9px] uppercase tracking-wider">Presidente</span>
                                    <span className="font-extrabold text-[#00288e]">{com.presidente.postoGraduacao}</span> {com.presidente.nomeCompleto}
                                  </div>
                                </div>

                                {/* Auxiliaries list */}
                                <div className="grid grid-cols-1 gap-2">
                                  {(com.auxiliares || []).filter((aux) => aux?.nomeCompleto?.trim()).map((aux, idx) => (
                                    <div key={idx} className="flex items-center gap-3 bg-gray-50/40 p-2.5 rounded-lg border border-gray-100 text-xs">
                                      <div className="w-6 h-6 rounded-full bg-gray-100 text-gray-500 flex items-center justify-center font-bold text-[10px] flex-shrink-0">
                                        A{idx + 1}
                                      </div>
                                      <div>
                                        <span className="font-bold text-gray-400 block text-[9px] uppercase tracking-wider">{idx + 1}º Auxiliar</span>
                                        <span className="font-extrabold text-gray-700">{aux.postoGraduacao}</span> {aux.nomeCompleto}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>

                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </div>
              )}

            </div>
          );
}
