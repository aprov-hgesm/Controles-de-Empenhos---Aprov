'use client';

import type React from 'react';
import { getDoc } from 'firebase/firestore';
import { operationalSettingsDocRef } from '../../../lib/operationalPaths';
import type { User } from 'firebase/auth';
import type { Alert, Comissao, ComissaoVistoResponsavel, Empenho, Invoice, InvoiceItem, InvoicePdfDocument } from '../../../lib/types';
import { commitAllComissoesDeletion, commitAllInvoicesDeletion, commitInvoiceDeletion, commitInvoiceReceiptChanges, saveAlert, saveInvoice, removeComissao, saveComissao } from '../../../lib/firebaseSync';
import { deleteInvoicePdfUpload, uploadInvoicePdf } from '../../../lib/invoiceDocuments';
import { isValidNsUg, normalizeNsNumber, normalizeNsUg } from '../../../lib/nsIntegrity';
import { isValidOptionalSpedNup, normalizeSpedNup } from '../../../lib/spedNup';
import { commitNsIntegrityMutations } from '../../../lib/nsIntegrityService';
import { getCurrentOperationalScope } from '../../../lib/operationalPaths';
import { loadAllInvoicesHistory } from '../../../lib/historicalInvoiceQueries';
import { mergeInvoiceCollections } from '../../../lib/invoiceHotHistory';
import {
  buildInvoiceRecordKey,
  findInvoiceIdentityConflict,
  getInvoiceRecordKey,
  isValidSupplierCnpj,
  normalizeSupplierCnpj,
} from '../../../lib/invoiceIdentity';

type ToastType = 'success' | 'error' | 'info';
type NfSubTab = 'acompanhar' | 'cadastrar' | 'comissao';
interface NotasActionsContext {
  user: User | null;
  founderOdEnabled?: boolean;
  empenhos: Empenho[]; setEmpenhos: React.Dispatch<React.SetStateAction<Empenho[]>>;
  alerts: Alert[]; setAlerts: React.Dispatch<React.SetStateAction<Alert[]>>;
  invoices: Invoice[]; setInvoices: React.Dispatch<React.SetStateAction<Invoice[]>>;
  comissoes: Comissao[]; setComissoes: React.Dispatch<React.SetStateAction<Comissao[]>>;
  showToast: (message: string, type?: ToastType) => void;
  selectedNFCommitmentId: string; setSelectedNFCommitmentId: React.Dispatch<React.SetStateAction<string>>;
  nfNumber: string; setNfNumber: React.Dispatch<React.SetStateAction<string>>;
  nfDate: string; setNfDate: React.Dispatch<React.SetStateAction<string>>;
  nfQuantities: Record<string, number>; setNfQuantities: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  nfSubTab: NfSubTab; setNfSubTab: React.Dispatch<React.SetStateAction<NfSubTab>>;
  editingInvoice: Invoice | null; setEditingInvoice: React.Dispatch<React.SetStateAction<Invoice | null>>;
  setEditingNSId: React.Dispatch<React.SetStateAction<string | null>>; setTempNSValue: React.Dispatch<React.SetStateAction<string>>;
  comissaoMes: string; comissaoBoletimNum: string; setComissaoBoletimNum: React.Dispatch<React.SetStateAction<string>>;
  comissaoBoletimDate: string; setComissaoBoletimDate: React.Dispatch<React.SetStateAction<string>>;
  comissaoPresPosto: string; comissaoPresNome: string; setComissaoPresNome: React.Dispatch<React.SetStateAction<string>>;
  comissaoAux1Posto: string; comissaoAux1Nome: string; setComissaoAux1Nome: React.Dispatch<React.SetStateAction<string>>;
  comissaoAux2Posto: string; comissaoAux2Nome: string; setComissaoAux2Nome: React.Dispatch<React.SetStateAction<string>>;
  comissaoAux3Posto: string; comissaoAux3Nome: string; setComissaoAux3Nome: React.Dispatch<React.SetStateAction<string>>;
}

/** Ações de Notas Fiscais e Comissão, com dependências operacionais injetadas. */
export function useNotasFiscaisActions(context: NotasActionsContext) {
  const { user, empenhos, setEmpenhos, alerts, setAlerts, invoices, setInvoices, comissoes, setComissoes, showToast, selectedNFCommitmentId, setSelectedNFCommitmentId, nfNumber, setNfNumber, nfDate, setNfDate, nfQuantities, setNfQuantities, nfSubTab, setNfSubTab, editingInvoice, setEditingInvoice, setEditingNSId, setTempNSValue, comissaoMes, comissaoBoletimNum, setComissaoBoletimNum, comissaoBoletimDate, setComissaoBoletimDate, comissaoPresPosto, comissaoPresNome, setComissaoPresNome, comissaoAux1Posto, comissaoAux1Nome, setComissaoAux1Nome, comissaoAux2Posto, comissaoAux2Nome, setComissaoAux2Nome, comissaoAux3Posto, comissaoAux3Nome, setComissaoAux3Nome } = context;

  const loadCompleteInvoiceSource = async (
    purpose: string
  ): Promise<Invoice[] | null> => {
    try {
      const historical = await loadAllInvoicesHistory();
      if (historical.truncated) {
        showToast(
          `O histórico de Notas Fiscais atingiu o limite de segurança. ${purpose} foi bloqueada para evitar uma operação parcial.`,
          'error'
        );
        return null;
      }
      return mergeInvoiceCollections(invoices, historical.invoices);
    } catch (error) {
      console.error(`Erro ao carregar histórico de NFs para ${purpose}:`, error);
      showToast(
        `Não foi possível validar o histórico completo de Notas Fiscais. ${purpose} não foi executada.`,
        'error'
      );
      return null;
    }
  };

  // Save or Edit registered Invoice ("Salvar Recebimento")
  const handleSaveInvoice = async (invoicePdfFile?: File | null, series?: string): Promise<boolean> => {
    // The IAM-only gate is read before any legacy receipt. Failure never falls back.
    if(!user){showToast('Sessão indisponível.','error');return false;}
    try{
      const scope=getCurrentOperationalScope(user.uid);
      const gate=await getDoc(operationalSettingsDocRef(scope,'fiscalReceiptV2'));
      if(gate.exists()){
        if(editingInvoice?.fiscalFingerprint&&invoicePdfFile)throw Error('O PDF fiscal original é preservado. Anexe documentos complementares em Acompanhar NFs.');
        if(gate.data().enabled!==true)throw Error('Confirmação fiscal bloqueada nesta UG.');
      }
    }catch(error){showToast(error instanceof Error?error.message:'Não foi possível validar a confirmação fiscal.','error');return false;}

    // 1. Revert effect of editingInvoice on empenhos first if in edit mode
    let baseEmpenhos = empenhos;
    if (editingInvoice) {
      baseEmpenhos = empenhos.map(emp => {
        if (emp.id === editingInvoice.empenhoId) {
          const revertedItems = emp.items.map(item => {
            const oldQty = editingInvoice.items.find(it => it.itemId === item.id)?.quantity || 0;
            return {
              ...item,
              received: Math.max(0, item.received - oldQty),
            };
          });
          const allFullyReceived = revertedItems.every(i => i.received >= i.quantity);
          return {
            ...emp,
            items: revertedItems,
            status: (allFullyReceived ? 'Encerrado' : 'Ativo') as any,
          };
        }
        return emp;
      });
    }
     const targetEmpenho = baseEmpenhos.find(e => e.id === selectedNFCommitmentId);
    if (!targetEmpenho) {
      showToast('Selecione um empenho válido.', 'error');
      return false;
    }
     if (!nfNumber.trim()) {
      showToast('Por favor, insira o número da Nota Fiscal.', 'error');
      return false;
    }
     const cleanNfNum = nfNumber.trim();
    const enteredSeries = typeof series === 'string' ? series.trim() : '';
    if (!editingInvoice && enteredSeries && !/^\d{1,3}$/.test(enteredSeries)) {
      showToast('Série da NF-e inválida. Informe até três dígitos ou deixe em branco.', 'error');
      return false;
    }
    const supplierCnpj = normalizeSupplierCnpj(targetEmpenho.supplierCnpj);
    if (targetEmpenho.supplierCnpj && (!supplierCnpj || !isValidSupplierCnpj(supplierCnpj))) {
      showToast('O CNPJ do empenho possui formato ou dígitos verificadores inválidos. Corrija o fornecedor antes de cadastrar a Nota Fiscal.', 'error');
      return false;
    }
    const previousRecordKey = editingInvoice ? getInvoiceRecordKey(editingInvoice) : undefined;
    const invoiceSource = await loadCompleteInvoiceSource('O cadastro da Nota Fiscal');
    if (!invoiceSource) return false;
    const identityConflict = findInvoiceIdentityConflict(
      editingInvoice?.fiscalSeriesVerified ? invoiceSource.filter(inv=>!inv.fiscalSeriesVerified||inv.fiscalSeries===editingInvoice.fiscalSeries) : invoiceSource,
      supplierCnpj,
      cleanNfNum,
      previousRecordKey
    );
    if (identityConflict) {
      const conflictSupplier = identityConflict.supplierCnpj
        ? 'para este mesmo CNPJ'
        : 'em um registro legado ainda sem CNPJ';
      showToast(
        `A Nota Fiscal nº ${cleanNfNum} já está cadastrada ${conflictSupplier}. Revise o fornecedor ou edite a NF existente.`,
        'error'
      );
      return false;
    }

    const generatedRecordKey = buildInvoiceRecordKey(supplierCnpj, cleanNfNum);
    const nextRecordKey = editingInvoice?.fiscalFingerprint&&previousRecordKey ? previousRecordKey : generatedRecordKey || previousRecordKey || cleanNfNum;
     // Validate quantities entered
    const enteredItems: InvoiceItem[] = [];
    let isAnyQtyEntered = false;
    let isExceeded = false;
    let exceededItemName = '';
     targetEmpenho.items.forEach(item => {
      const qtyEntered = nfQuantities[item.id] || 0;
      if (qtyEntered > 0) {
        isAnyQtyEntered = true;
        const availableBalance = item.quantity - item.received;
        if (qtyEntered > availableBalance) {
          isExceeded = true;
          exceededItemName = item.name;
        }
         enteredItems.push({
          itemId: item.id,
          quantity: qtyEntered,
          unitPrice: item.unitPrice,
          subtotal: qtyEntered * item.unitPrice,
        });
      }
    });
     if (!isAnyQtyEntered) {
      showToast('Por favor, insira a quantidade para pelo menos um item da NF.', 'error');
      return false;
    }
     if (isExceeded) {
      showToast(`A quantidade inserida para "${exceededItemName}" excede o saldo disponível do empenho!`, 'error');
      return false;
    }
     // Process & update database state
    const invoiceTotal = enteredItems.reduce((sum, item) => sum + item.subtotal, 0);

     const invoiceToSave: Invoice = {
      id: cleanNfNum,
      recordKey: nextRecordKey,
      empenhoId: selectedNFCommitmentId,
      supplier: targetEmpenho.supplier,
      supplierCnpj: supplierCnpj || undefined,
      ...(editingInvoice?.fiscalSeries !== undefined ? { fiscalSeries: editingInvoice.fiscalSeries, fiscalSeriesVerified: editingInvoice.fiscalSeriesVerified === true } : !editingInvoice && enteredSeries ? { fiscalSeries: String(Number(enteredSeries)), fiscalSeriesVerified: false } : {}),
      issueDate: nfDate,
      items: enteredItems,
      totalValue: invoiceTotal,
      registeredAt: editingInvoice?.registeredAt || new Date().toISOString(),
      ...(editingInvoice?.fiscalOrigin ? { fiscalOrigin: editingInvoice.fiscalOrigin } : {}),
      localizacaoAtual: editingInvoice?.localizacaoAtual || (editingInvoice?.tesourariaDate ? 'TESOURARIA' : editingInvoice?.comissaoDate ? 'COMISSAO' : 'APROVISIONAMENTO'),
      ...(editingInvoice?.termoEmissaoDate ? { termoEmissaoDate: editingInvoice.termoEmissaoDate } : {}),
      ...(editingInvoice?.comissaoDate ? { comissaoDate: editingInvoice.comissaoDate } : {}),
      ...(editingInvoice?.ordenadorDate ? { ordenadorDate: editingInvoice.ordenadorDate } : {}),
      ...(editingInvoice?.tesourariaDate ? { tesourariaDate: editingInvoice.tesourariaDate } : {}),
      ...(editingInvoice?.termoNumero ? { termoNumero: editingInvoice.termoNumero } : {}),
      ...(editingInvoice?.numeroNS ? { numeroNS: editingInvoice.numeroNS } : {}),
      ...(editingInvoice?.nsUg ? { nsUg: editingInvoice.nsUg } : {}),
      ...(editingInvoice?.spedNup ? { spedNup: editingInvoice.spedNup } : {}),
      ...(editingInvoice?.notaFiscalPdf ? { notaFiscalPdf: editingInvoice.notaFiscalPdf } : {}),
      ...(editingInvoice?.notaFiscalPdfVersions?.length
        ? { notaFiscalPdfVersions: editingInvoice.notaFiscalPdfVersions }
        : {}),
      ...(editingInvoice?.espelhoNotaFiscalPdf
        ? { espelhoNotaFiscalPdf: editingInvoice.espelhoNotaFiscalPdf }
        : {}),
      ...(editingInvoice?.espelhoNotaFiscalPdfVersions?.length
        ? { espelhoNotaFiscalPdfVersions: editingInvoice.espelhoNotaFiscalPdfVersions }
        : {}),
      ...(editingInvoice?.certificadoAutenticidadePdf
        ? { certificadoAutenticidadePdf: editingInvoice.certificadoAutenticidadePdf }
        : {}),
      ...(editingInvoice?.certificadoAutenticidadePdfVersions?.length
        ? { certificadoAutenticidadePdfVersions: editingInvoice.certificadoAutenticidadePdfVersions }
        : {}),
      ...(editingInvoice?.outrosDocumentosPdf?.length
        ? { outrosDocumentosPdf: editingInvoice.outrosDocumentosPdf }
        : {}),
    };
     // Update received quantities in empenhos (applying the new invoice quantities)
    let updatedTargetEmpenho: Empenho | null = null;
    const updatedEmpenhos = baseEmpenhos.map(emp => {
      if (emp.id === selectedNFCommitmentId) {
        const updatedItems = emp.items.map(item => {
          const qtyEntered = nfQuantities[item.id] || 0;
          return {
            ...item,
            received: item.received + qtyEntered,
          };
        });
         // Determine if all items are fully received
        const allFullyReceived = updatedItems.every(i => i.received >= i.quantity);
        updatedTargetEmpenho = {
          ...emp,
          items: updatedItems,
          status: (allFullyReceived ? 'Encerrado' : 'Ativo') as any,
          lastNFDaysAgo: 0,
        };
        return updatedTargetEmpenho;
      }
      return emp;
    });
     // Create a warning/success notification alert
    const newAlert: Alert = {
      id: `alt-${Date.now()}`,
      type: 'INFORMATIVO',
      status: 'NOVO',
      source: 'NOTA_FISCAL',
      title: editingInvoice
        ? `NF ${nfNumber} editada com sucesso!`
        : `NF ${nfNumber} recebida com sucesso!`,
      subtitle: `Fornecedor: ${targetEmpenho.supplier}`,
      description: `Conciliação realizada para o Empenho ${selectedNFCommitmentId}. Valor: R$ ${invoiceTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}.`,
      date: 'Agora',
      createdAt: new Date().toISOString(),
    };
     // Update invoices array
    let updatedInvoices: Invoice[];
    if (editingInvoice) {
      if (previousRecordKey !== nextRecordKey) {
        updatedInvoices = [invoiceToSave, ...invoiceSource.filter(inv => getInvoiceRecordKey(inv) !== previousRecordKey)];
      } else {
        updatedInvoices = invoiceSource.map(inv => getInvoiceRecordKey(inv) === previousRecordKey ? invoiceToSave : inv);
      }
    } else {
      updatedInvoices = [invoiceToSave, ...invoiceSource];
    }
     const updatedAlerts = [newAlert, ...alerts];
    const oldEmpenhoAdjusted = editingInvoice && editingInvoice.empenhoId !== selectedNFCommitmentId
      ? updatedEmpenhos.find(e => e.id === editingInvoice.empenhoId)
      : undefined;

    if (!updatedTargetEmpenho) {
      showToast('Não foi possível consolidar o saldo do empenho selecionado.', 'error');
      return false;
    }

    let committedEmpenhos = updatedEmpenhos;
    if (user) {
      try {
        const result = await commitInvoiceReceiptChanges(user.uid, {
          targetEmpenho: updatedTargetEmpenho,
          previousEmpenho: oldEmpenhoAdjusted,
          invoice: invoiceToSave,
          previousInvoiceRecordKey:
            editingInvoice ? previousRecordKey : undefined,
        });
        const committedById = new Map<string, Empenho>([
          [result.updatedTargetEmpenho.id, result.updatedTargetEmpenho],
          ...(result.updatedPreviousEmpenho
            ? [[result.updatedPreviousEmpenho.id, result.updatedPreviousEmpenho] as [string, Empenho]]
            : []),
        ]);
        committedEmpenhos = updatedEmpenhos.map((empenho) =>
          committedById.get(empenho.id) || empenho
        );
        updatedInvoices = updatedInvoices.map((invoice) =>
          getInvoiceRecordKey(invoice) === nextRecordKey
            ? result.updatedInvoice
            : invoice
        );
      } catch (error) {
        console.error('Erro ao salvar recebimento de NF atomicamente:', error);
        showToast(
          error instanceof Error
            ? error.message
            : 'Erro ao sincronizar o recebimento com o Firebase. Nenhuma alteração local foi confirmada.',
          'error'
        );
        return false;
      }
    }

    setEmpenhos(committedEmpenhos);
    setInvoices(updatedInvoices);
    setAlerts(updatedAlerts);
    showToast(editingInvoice
      ? `Recebimento da NF nº ${nfNumber} editado com sucesso!`
      : `Recebimento da NF nº ${nfNumber} salvo com sucesso!`
    );

    // Efeitos auxiliares nunca podem bloquear o recebimento já confirmado.
    if (user) {
      void saveAlert(user.uid, newAlert).catch((error) => {
        console.warn('NF confirmada; alerta informativo não pôde ser persistido.', error);
      });
    }

    if (invoicePdfFile && user) {
      const committedInvoice = updatedInvoices.find(
        (invoice) => getInvoiceRecordKey(invoice) === nextRecordKey
      );

      if (committedInvoice) {
        void (async () => {
          let uploadedDocument: InvoicePdfDocument | undefined;
          try {
            uploadedDocument = await uploadInvoicePdf(
              user,
              selectedNFCommitmentId,
              cleanNfNum,
              invoicePdfFile
            );
            const priorVersions = committedInvoice.notaFiscalPdfVersions ||
              (committedInvoice.notaFiscalPdf ? [committedInvoice.notaFiscalPdf] : []);
            const versions = [...priorVersions, uploadedDocument]
              .filter(
                (document, index, all) =>
                  all.findIndex((item) => item.pathname === document.pathname) === index
              )
              .slice(-25);
            const invoiceWithDocument: Invoice = {
              ...committedInvoice,
              notaFiscalPdf: uploadedDocument,
              notaFiscalPdfVersions: versions,
            };

            await saveInvoice(user.uid, invoiceWithDocument);
            setInvoices((current) =>
              current.map((invoice) =>
                getInvoiceRecordKey(invoice) === nextRecordKey
                  ? invoiceWithDocument
                  : invoice
              )
            );
            showToast('Nota Fiscal confirmada e PDF anexado com segurança.', 'success');
          } catch (error) {
            if (uploadedDocument) {
              await deleteInvoicePdfUpload(
                user,
                selectedNFCommitmentId,
                cleanNfNum,
                uploadedDocument.pathname
              ).catch(() => undefined);
            }
            console.warn('NF confirmada; o PDF não pôde ser anexado.', error);
            showToast(
              'A Nota Fiscal foi salva, mas o PDF não pôde ser anexado. Você pode anexá-lo depois em Acompanhar NFs.',
              'info'
            );
          }
        })();
      }
    }

    // Reset form fields and editing status
    setNfNumber('');
    setNfQuantities({});
    setEditingInvoice(null);

    // Redirect to accompanying subtab of Notas Fiscais
    setNfSubTab('acompanhar');
    return true;
  };

  const handleInvoiceDocumentUploaded = async (invoiceRecordKey: string, document: InvoicePdfDocument) => {
    const targetInvoice = invoices.find((invoice) => getInvoiceRecordKey(invoice) === invoiceRecordKey);
    if (!targetInvoice) {
      throw new Error('Nota Fiscal não encontrada para vincular o documento.');
    }

    const priorVersions = targetInvoice.notaFiscalPdfVersions ||
      (targetInvoice.notaFiscalPdf ? [targetInvoice.notaFiscalPdf] : []);
    const versions = [...priorVersions, document]
      .filter((item, index, all) => all.findIndex((candidate) => candidate.pathname === item.pathname) === index)
      .slice(-25);
    const updatedInvoice: Invoice = {
      ...targetInvoice,
      notaFiscalPdf: document,
      notaFiscalPdfVersions: versions,
    };

    setInvoices((current) => current.map((invoice) => getInvoiceRecordKey(invoice) === invoiceRecordKey ? updatedInvoice : invoice));
    if (user) await saveInvoice(user.uid, updatedInvoice);
  };

  const handleInvoiceMirrorDocumentUploaded = async (
    invoiceRecordKey: string,
    document: InvoicePdfDocument
  ) => {
    const targetInvoice = invoices.find(
      (invoice) => getInvoiceRecordKey(invoice) === invoiceRecordKey
    );
    if (!targetInvoice) {
      throw new Error('Nota Fiscal não encontrada para vincular o Espelho.');
    }

    const priorVersions = targetInvoice.espelhoNotaFiscalPdfVersions ||
      (targetInvoice.espelhoNotaFiscalPdf ? [targetInvoice.espelhoNotaFiscalPdf] : []);
    const versions = [...priorVersions, document]
      .filter(
        (item, index, all) =>
          all.findIndex((candidate) => candidate.pathname === item.pathname) === index
      )
      .slice(-25);

    const updatedInvoice: Invoice = {
      ...targetInvoice,
      espelhoNotaFiscalPdf: document,
      espelhoNotaFiscalPdfVersions: versions,
    };

    setInvoices((current) =>
      current.map((invoice) =>
        getInvoiceRecordKey(invoice) === invoiceRecordKey ? updatedInvoice : invoice
      )
    );
    if (user) await saveInvoice(user.uid, updatedInvoice);
  };

  const handleInvoiceAuthenticityUploaded = async (
    invoiceRecordKey: string,
    document: InvoicePdfDocument
  ): Promise<void> => {
    const targetInvoice = invoices.find(
      (invoice) => getInvoiceRecordKey(invoice) === invoiceRecordKey
    );
    if (!targetInvoice || !user) throw new Error('Nota Fiscal não encontrada para vincular o certificado.');
    const prior = targetInvoice.certificadoAutenticidadePdfVersions ||
      (targetInvoice.certificadoAutenticidadePdf ? [targetInvoice.certificadoAutenticidadePdf] : []);
    const versions = [...prior, document]
      .filter((item, index, all) => all.findIndex((candidate) => candidate.pathname === item.pathname) === index)
      .slice(-25);
    const updatedInvoice: Invoice = {
      ...targetInvoice,
      certificadoAutenticidadePdf: document,
      certificadoAutenticidadePdfVersions: versions,
    };
    await saveInvoice(user.uid, updatedInvoice);
    setInvoices((current) => current.map((invoice) =>
      getInvoiceRecordKey(invoice) === invoiceRecordKey ? updatedInvoice : invoice
    ));
  };

  const handleInvoiceOtherDocumentUploaded = async (
    invoiceRecordKey: string,
    document: InvoicePdfDocument
  ): Promise<void> => {
    const targetInvoice = invoices.find(
      (invoice) => getInvoiceRecordKey(invoice) === invoiceRecordKey
    );
    if (!targetInvoice || !user) throw new Error('Nota Fiscal não encontrada para vincular o documento.');
    const prior = targetInvoice.outrosDocumentosPdf || [];
    if (prior.length >= 12) throw new Error('Limite de 12 PDFs complementares por Nota Fiscal.');
    const updatedInvoice: Invoice = {
      ...targetInvoice,
      outrosDocumentosPdf: [...prior, document]
        .filter((item, index, all) => all.findIndex((candidate) => candidate.pathname === item.pathname) === index),
    };
    await saveInvoice(user.uid, updatedInvoice);
    setInvoices((current) => current.map((invoice) =>
      getInvoiceRecordKey(invoice) === invoiceRecordKey ? updatedInvoice : invoice
    ));
  };

  const handleInvoiceOtherDocumentRemoved = async (
    invoiceRecordKey: string,
    documentId: string
  ): Promise<void> => {
    const targetInvoice = invoices.find(
      (invoice) => getInvoiceRecordKey(invoice) === invoiceRecordKey
    );
    if (!targetInvoice || !user) throw new Error('Nota Fiscal não encontrada para remover o anexo.');
    const updatedInvoice: Invoice = {
      ...targetInvoice,
      outrosDocumentosPdf: (targetInvoice.outrosDocumentosPdf || []).filter((doc) => doc.id !== documentId),
    };
    await saveInvoice(user.uid, updatedInvoice);
    setInvoices((current) => current.map((invoice) =>
      getInvoiceRecordKey(invoice) === invoiceRecordKey ? updatedInvoice : invoice
    ));
  };

  const handleEditInvoice = (invoice: Invoice) => {
    setEditingInvoice(invoice);
    setSelectedNFCommitmentId(invoice.empenhoId);
    setNfNumber(invoice.id);
    if (invoice.issueDate) {
      setNfDate(invoice.issueDate);
    }

    // Populate quantities
    const initialQuantities: { [itemId: string]: number } = {};
    invoice.items.forEach(item => {
      initialQuantities[item.itemId] = item.quantity;
    });
    setNfQuantities(initialQuantities);

    // Redirect to register subtab
    setNfSubTab('cadastrar');
    showToast(`Editando Nota Fiscal nº ${invoice.id}. Insira as novas quantidades e salve.`, 'info');
  };

  const handleDeleteInvoice = async (invoice: Invoice) => {
    if (!confirm(`Tem certeza que deseja excluir a Nota Fiscal nº ${invoice.id}? Esta ação reverterá as quantidades recebidas no empenho.`)) {
      return;
    }
     // Undone/revert the invoice's quantities in the related empenho
    let updatedTargetEmpenho: Empenho | null = null;
    const updatedEmpenhos = empenhos.map(emp => {
      if (emp.id === invoice.empenhoId) {
        const updatedItems = emp.items.map(item => {
          const oldQty = invoice.items.find(it => it.itemId === item.id)?.quantity || 0;
          return {
            ...item,
            received: Math.max(0, item.received - oldQty),
          };
        });
        const allFullyReceived = updatedItems.every(i => i.received >= i.quantity);
        updatedTargetEmpenho = {
          ...emp,
          items: updatedItems,
          status: (allFullyReceived ? 'Encerrado' : 'Ativo') as any,
          lastNFDaysAgo: 1,
        };
        return updatedTargetEmpenho;
      }
      return emp;
    });
     const invoiceRecordKey = getInvoiceRecordKey(invoice);
    const updatedInvoices = invoices.filter(inv => getInvoiceRecordKey(inv) !== invoiceRecordKey);
    if (!updatedTargetEmpenho) {
      showToast('Não foi possível localizar o empenho vinculado para reverter o recebimento.', 'error');
      return;
    }
    const targetEmpenhoToCommit = updatedTargetEmpenho as Empenho;
    let committedTargetEmpenho: Empenho = targetEmpenhoToCommit;
    if (user) {
      try {
        const result = await commitInvoiceDeletion(user.uid, targetEmpenhoToCommit, invoiceRecordKey);
        committedTargetEmpenho = result.updatedEmpenho;
      } catch (error) {
        console.error('Erro ao excluir NF atomicamente:', error);
        showToast(
          error instanceof Error
            ? error.message
            : 'Erro ao remover no Firebase. A Nota Fiscal foi mantida na interface.',
          'error'
        );
        return;
      }
    }
    setEmpenhos(updatedEmpenhos.map((empenho) =>
      empenho.id === committedTargetEmpenho.id ? committedTargetEmpenho : empenho
    ));
    setInvoices(updatedInvoices);
    showToast(`Nota Fiscal nº ${invoice.id} excluída com sucesso!`, 'info');
  };

  const handleDeleteAllInvoices = async () => {
    const invoiceSource = await loadCompleteInvoiceSource('A exclusão de todas as Notas Fiscais');
    if (!invoiceSource) return;
    if (invoiceSource.length === 0) {
      showToast('Não há Notas Fiscais para apagar.', 'info');
      return;
    }
    if (!confirm('Deseja realmente apagar TODAS as Notas Fiscais cadastradas? Esta ação reverterá as quantidades recebidas em todos os empenhos.')) {
      return;
    }
     // Revert received quantities for all invoices we are deleting
    let updatedEmpenhos = [...empenhos];
    for (const invoice of invoiceSource) {
      updatedEmpenhos = updatedEmpenhos.map(emp => {
        if (emp.id === invoice.empenhoId) {
          const updatedItems = emp.items.map(item => {
            const oldQty = invoice.items.find(it => it.itemId === item.id)?.quantity || 0;
            return {
              ...item,
              received: Math.max(0, item.received - oldQty),
            };
          });
          const allFullyReceived = updatedItems.every(i => i.received >= i.quantity);
          return {
            ...emp,
            items: updatedItems,
            status: (allFullyReceived ? 'Encerrado' : 'Ativo') as any,
          };
        }
        return emp;
      });
    }
     let committedEmpenhos = updatedEmpenhos;
    if (user) {
      try {
        const result = await commitAllInvoicesDeletion(
          user.uid,
          updatedEmpenhos,
          invoiceSource.map(getInvoiceRecordKey)
        );
        const committedById = new Map(
          result.updatedEmpenhos.map((empenho) => [empenho.id, empenho] as const)
        );
        committedEmpenhos = updatedEmpenhos.map((empenho) =>
          committedById.get(empenho.id) || empenho
        );
      } catch (error) {
        console.error('Erro ao excluir NFs em lote:', error);
        showToast(
          error instanceof Error
            ? error.message
            : 'Erro ao remover no Firebase. As Notas Fiscais foram mantidas na interface.',
          'error'
        );
        return;
      }
    }
    setEmpenhos(committedEmpenhos);
    setInvoices([]);
    showToast('Todas as Notas Fiscais foram apagadas com sucesso!', 'info');
  };

  const handleDeleteAllComissoes = async () => {
    if (comissoes.length === 0) {
      showToast('Não há Comissões para apagar.', 'info');
      return;
    }
    if (!confirm('Deseja realmente apagar TODAS as Comissões de Recebimento cadastradas?')) {
      return;
    }
     if (user) {
      try {
        await commitAllComissoesDeletion(user.uid, comissoes.map(com => com.id));
      } catch (error) {
        console.error('Erro ao excluir comissões em lote:', error);
        showToast('Erro ao remover no Firebase. As Comissões foram mantidas na interface.', 'error');
        return;
      }
    }
    setComissoes([]);
    showToast('Todas as Comissões foram apagadas com sucesso!', 'info');
  };

  const handleMarkComissao = async (invoiceRecordKey: string) => {
    const invoiceLabel = invoices.find((invoice) => getInvoiceRecordKey(invoice) === invoiceRecordKey)?.id || invoiceRecordKey;
    let updatedTargetInvoice: Invoice | null = null;
    const updatedInvoices = invoices.map(inv => {
      if (getInvoiceRecordKey(inv) === invoiceRecordKey) {
        updatedTargetInvoice = {
          ...inv,
          comissaoDate: new Date().toISOString(),
          localizacaoAtual: 'COMISSAO',
        };
        return updatedTargetInvoice;
      }
      return inv;
    });
     if (user && updatedTargetInvoice) {
      try {
        await saveInvoice(user.uid, updatedTargetInvoice);
      } catch (error) {
        showToast('Erro ao salvar no Firebase. A tramitação não foi alterada.', 'error');
        return;
      }
    }
    setInvoices(updatedInvoices);
    showToast(`Nota Fiscal ${invoiceLabel} enviada para a Comissão de Recebimento!`);
  };

  const handleMarkDestination = async (
    invoiceRecordKey: string,
    spedNupValue: string,
    destination: 'ORDENADOR_DESPESAS' | 'TESOURARIA'
  ): Promise<Invoice | null> => {
    const targetInvoice = invoices.find(
      (invoice) => getInvoiceRecordKey(invoice) === invoiceRecordKey
    );
    const invoiceLabel = targetInvoice?.id || invoiceRecordKey;
    const toOd = destination === 'ORDENADOR_DESPESAS';
    const label = toOd ? 'Ordenador de Despesas' : 'Tesouraria';
    if (toOd && !context.founderOdEnabled) {
      showToast('Etapa disponível somente na conta fundadora.', 'error');
      return null;
    }

    if (!targetInvoice) {
      showToast(`Nota Fiscal não encontrada para envio ao setor: ${label}.`, 'error');
      return null;
    }

    if (!isValidOptionalSpedNup(spedNupValue)) {
      showToast(
        'NUP do SPED inválido. Use o padrão 00000.000000/0000-00 ou deixe o campo vazio.',
        'error'
      );
      return null;
    }

    const normalizedSpedNup = normalizeSpedNup(spedNupValue);
    const updatedTargetInvoice: Invoice = {
      ...targetInvoice,
      ...(toOd ? { ordenadorDate: new Date().toISOString() } : { tesourariaDate: new Date().toISOString() }),
      localizacaoAtual: destination,
      ...(normalizedSpedNup
        ? { spedNup: normalizedSpedNup }
        : targetInvoice.spedNup
          ? { spedNup: targetInvoice.spedNup }
          : {}),
    };

    if (user) {
      try {
        await saveInvoice(user.uid, updatedTargetInvoice);
      } catch (error) {
        showToast('Erro ao salvar no Firebase. A tramitação não foi alterada.', 'error');
        return null;
      }
    }

    setInvoices((current) =>
      current.map((invoice) =>
        getInvoiceRecordKey(invoice) === invoiceRecordKey
          ? updatedTargetInvoice
          : invoice
      )
    );
    showToast(
      context.founderOdEnabled ? (normalizedSpedNup
        ? `Nota Fiscal ${invoiceLabel} encaminhada: ${label}, NUP ${normalizedSpedNup}.`
        : `Nota Fiscal ${invoiceLabel} encaminhada: ${label}.`) : (normalizedSpedNup
        ? `Nota Fiscal ${invoiceLabel} enviada para a Tesouraria com NUP ${normalizedSpedNup}.`
        : `Nota Fiscal ${invoiceLabel} finalizada e enviada para o Setor de Tesouraria!`)
    );
    return updatedTargetInvoice;
  };

  const handleMarkTesouraria = async (invoiceRecordKey: string, spedNupValue = '') =>
    handleMarkDestination(invoiceRecordKey, spedNupValue, 'TESOURARIA');
  const handleMarkOrdenador = async (invoiceRecordKey: string, spedNupValue = '') =>
    handleMarkDestination(invoiceRecordKey, spedNupValue, 'ORDENADOR_DESPESAS');

  const handleSaveSpedNup = async (
    invoiceRecordKey: string,
    spedNupValue: string
  ): Promise<Invoice | null> => {
    const targetInvoice = invoices.find(
      (invoice) => getInvoiceRecordKey(invoice) === invoiceRecordKey
    );
    if (!targetInvoice) {
      showToast('Nota Fiscal não encontrada para atualização do NUP.', 'error');
      return null;
    }

    if (!isValidOptionalSpedNup(spedNupValue)) {
      showToast(
        'NUP do SPED inválido. Use o padrão 00000.000000/0000-00 ou deixe o campo vazio.',
        'error'
      );
      return null;
    }

    const normalizedSpedNup = normalizeSpedNup(spedNupValue);
    const updatedInvoice: Invoice = {
      ...targetInvoice,
      spedNup: normalizedSpedNup,
    };

    try {
      if (user) await saveInvoice(user.uid, updatedInvoice);
      setInvoices((current) =>
        current.map((invoice) =>
          getInvoiceRecordKey(invoice) === invoiceRecordKey
            ? updatedInvoice
            : invoice
        )
      );
      showToast(
        normalizedSpedNup
          ? `NUP ${normalizedSpedNup} salvo na Nota Fiscal ${targetInvoice.id}.`
          : `NUP removido da Nota Fiscal ${targetInvoice.id}.`,
        'success'
      );
      return updatedInvoice;
    } catch (error) {
      console.error('Erro ao atualizar NUP do SPED:', error);
      showToast('Não foi possível atualizar o NUP do SPED.', 'error');
      return null;
    }
  };

  const handleUpdateInvoiceLocation = async (
    invoiceRecordKey: string,
    localizacaoAtual: NonNullable<Invoice['localizacaoAtual']>
  ): Promise<void> => {
    const targetInvoice = invoices.find((invoice) => getInvoiceRecordKey(invoice) === invoiceRecordKey);
    if (!targetInvoice) {
      showToast('Nota Fiscal não encontrada para alteração de localização.', 'error');
      return;
    }

    if (localizacaoAtual === 'ORDENADOR_DESPESAS' && !context.founderOdEnabled) {
      showToast('Etapa disponível somente na conta fundadora.', 'error');
      return;
    }
    const updatedInvoice: Invoice = { ...targetInvoice, localizacaoAtual,
      ...(localizacaoAtual === 'ORDENADOR_DESPESAS' && !targetInvoice.ordenadorDate ? { ordenadorDate: new Date().toISOString() } : {}) };
    try {
      if (user) await saveInvoice(user.uid, updatedInvoice);
      setInvoices((current) => current.map((invoice) => getInvoiceRecordKey(invoice) === invoiceRecordKey ? updatedInvoice : invoice));
      const labels = {
        APROVISIONAMENTO: 'Setor de Aprovisionamento',
        COMISSAO: 'Comissão de Recebimento',
        ORDENADOR_DESPESAS: 'Ordenador de Despesas',
        TESOURARIA: 'Tesouraria',
      } as const;
      showToast(`Localização da NF ${targetInvoice.id} alterada para ${labels[localizacaoAtual]}.`, 'success');
    } catch (error) {
      console.error('Erro ao alterar localização da Nota Fiscal:', error);
      showToast('Não foi possível atualizar a localização da Nota Fiscal.', 'error');
      throw error;
    }
  };

  const handleSaveNumeroNS = async (
    invoiceRecordKey: string,
    value: string,
    invoiceSource: Invoice[] = invoices
  ): Promise<Invoice | null> => {
    const targetInvoice = invoiceSource.find(
      (invoice) => getInvoiceRecordKey(invoice) === invoiceRecordKey
    );
    if (!targetInvoice) {
      showToast('Nota Fiscal não encontrada para alteração da NS.', 'error');
      return null;
    }

    if (!user) {
      showToast('Faça login novamente antes de alterar a NS.', 'error');
      return null;
    }

    const targetEmpenho = empenhos.find((empenho) => empenho.id === targetInvoice.empenhoId);
    if (!targetEmpenho) {
      showToast('Empenho vinculado à Nota Fiscal não foi encontrado.', 'error');
      return null;
    }

    const supplierCnpj = normalizeSupplierCnpj(
      targetInvoice.supplierCnpj || targetEmpenho.supplierCnpj
    );
    if (!supplierCnpj || !isValidSupplierCnpj(supplierCnpj)) {
      showToast('A Nota Fiscal não possui um CNPJ oficial válido para controlar a NS. Corrija formato e dígitos verificadores.', 'error');
      return null;
    }

    const currentNs = normalizeNsNumber(targetInvoice.numeroNS);
    const currentUg = normalizeNsUg(targetInvoice.nsUg);
    const proposedNs = normalizeNsNumber(value);
    const scope = getCurrentOperationalScope(user.uid);
    const proposedUg = proposedNs ? normalizeNsUg(scope.ug) : '';

    if (proposedNs && !isValidNsUg(proposedUg)) {
      showToast(
        'A UG da Organização Militar não está configurada para este usuário. Solicite ao administrador que vincule a UG ao cadastro do setor.',
        'error'
      );
      return null;
    }

    const knownNsOwnerRecordKeys = proposedNs
      ? invoiceSource
          .filter((invoice) => {
            if (getInvoiceRecordKey(invoice) === invoiceRecordKey) return false;
            if (normalizeNsNumber(invoice.numeroNS) !== proposedNs) return false;
            const ownerUg = normalizeNsUg(invoice.nsUg);
            return !ownerUg || ownerUg === proposedUg;
          })
          .map(getInvoiceRecordKey)
      : [];

    try {
      const result = await commitNsIntegrityMutations(user.uid, {
        mutations: [
          {
            invoiceRecordKey,
            invoiceId: targetInvoice.id,
            empenhoId: targetInvoice.empenhoId,
            supplierCnpj,
            expectedCurrentUg: currentUg || null,
            expectedCurrentNs: currentNs || null,
            proposedUg: proposedUg || null,
            proposedNs: proposedNs || null,
            source: 'manual',
          },
        ],
        knownNsOwnerRecordKeys,
      });

      const updatedInvoice = result.updatedInvoices.find(
        (invoice) => getInvoiceRecordKey(invoice) === invoiceRecordKey
      );

      if (updatedInvoice) {
        setInvoices((current) =>
          current.map((invoice) =>
            getInvoiceRecordKey(invoice) === invoiceRecordKey
              ? updatedInvoice
              : invoice
          )
        );
      }

      setEditingNSId(null);
      setTempNSValue('');
      showToast(
        proposedNs
          ? `NS ${proposedNs} salva para a NF ${targetInvoice.id} com a UG ${proposedUg} da unidade.`
          : `Número da NS removido da NF ${targetInvoice.id}!`,
        'success'
      );
      return updatedInvoice || null;
    } catch (error) {
      console.error('Erro ao salvar Número da NS com integridade transacional:', error);
      showToast(
        error instanceof Error
          ? error.message
          : 'Erro ao salvar Número da NS no Firebase.',
        'error'
      );
      return null;
    }
  };

  const handleSaveComissao = async (options?: {
    editingId?: string | null;
    vistoResponsavel?: ComissaoVistoResponsavel;
  }): Promise<boolean> => {
    if (!user) {
      showToast('Faça login novamente antes de salvar a comissão.', 'error');
      return false;
    }
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(comissaoMes)) {
      showToast('Informe um mês de referência válido.', 'error');
      return false;
    }
    if (!comissaoBoletimNum.trim()) {
      showToast('Por favor, informe o número do Boletim Interno.', 'error');
      return false;
    }
    if (!comissaoBoletimDate) {
      showToast('Por favor, informe a data do Boletim Interno.', 'error');
      return false;
    }
    if (!comissaoPresNome.trim()) {
      showToast('Por favor, preencha o nome do Presidente.', 'error');
      return false;
    }
    const editing = options?.editingId
      ? comissoes.find((commission) => commission.id === options.editingId)
      : null;
    if (options?.editingId && !editing) {
      showToast('A comissão a ser editada não foi encontrada. Atualize a tela antes de continuar.', 'error');
      return false;
    }
    if (editing && editing.mesReferencia !== comissaoMes) {
      showToast('O mês de referência de uma comissão já salva não pode ser alterado, para preservar o histórico dos Termos.', 'error');
      return false;
    }
    if (comissoes.some((commission) => commission.id !== editing?.id && commission.mesReferencia === comissaoMes)) {
      showToast(`Já existe uma comissão cadastrada para o mês ${comissaoMes}.`, 'error');
      return false;
    }
    const auxiliares = [
      { postoGraduacao: comissaoAux1Posto, nomeCompleto: comissaoAux1Nome.trim() },
      { postoGraduacao: comissaoAux2Posto, nomeCompleto: comissaoAux2Nome.trim() },
      { postoGraduacao: comissaoAux3Posto, nomeCompleto: comissaoAux3Nome.trim() },
    ].filter((auxiliar) => auxiliar.nomeCompleto.length > 0);
    const newComissao: Comissao = {
      ...(editing || {}),
      id: editing?.id || `com-${Date.now()}`,
      mesReferencia: comissaoMes,
      boletimNumero: comissaoBoletimNum.trim(),
      boletimData: comissaoBoletimDate,
      presidente: { postoGraduacao: comissaoPresPosto, nomeCompleto: comissaoPresNome.trim() },
      auxiliares,
      // A composição anterior permanece disponível para termos emitidos antes da substituição.
      ...(editing ? { historicoAlteracoes: [
        ...(editing.historicoAlteracoes || []),
        {
          substituidaEm: new Date().toISOString(),
          substituidaPorUid: user.uid,
          dados: {
            boletimNumero: editing.boletimNumero,
            boletimData: editing.boletimData,
            presidente: editing.presidente,
            auxiliares: editing.auxiliares || [],
            ...(editing.vistoResponsavel ? { vistoResponsavel: editing.vistoResponsavel } : {}),
          },
        },
      ] } : {}),
      vistoResponsavel: options?.vistoResponsavel === 'ORDENADOR_DESPESAS'
        ? 'ORDENADOR_DESPESAS'
        : 'FISCAL_ADMINISTRATIVO',
    };
    try {
      // Atualizar usando a mesma ID preserva o mês e não afeta outras comissões.
      await saveComissao(user.uid, newComissao);
    } catch (error) {
      console.error('Erro ao salvar comissão no Firebase:', error);
      showToast('Erro ao salvar comissão no Firebase. Os dados anteriores foram preservados.', 'error');
      return false;
    }
    setComissoes((current) => editing
      ? current.map((commission) => commission.id === editing.id ? newComissao : commission)
      : [newComissao, ...current]);
    showToast(`Comissão de Recebimento de ${comissaoMes} ${editing ? 'atualizada' : 'cadastrada'} com sucesso!`);
    setComissaoBoletimNum('');
    setComissaoBoletimDate('');
    setComissaoPresNome('');
    setComissaoAux1Nome('');
    setComissaoAux2Nome('');
    setComissaoAux3Nome('');
    return true;
  };

  return {
    handleSaveInvoice,
    handleInvoiceDocumentUploaded,
    handleInvoiceMirrorDocumentUploaded,
    handleInvoiceAuthenticityUploaded,
    handleInvoiceOtherDocumentUploaded,
    handleInvoiceOtherDocumentRemoved,
    handleEditInvoice,
    handleDeleteInvoice,
    handleDeleteAllInvoices,
    handleDeleteAllComissoes,
    handleMarkComissao,
    handleMarkOrdenador,
    handleMarkTesouraria,
    handleSaveSpedNup,
    handleUpdateInvoiceLocation,
    handleSaveNumeroNS,
    handleSaveComissao
  };
}
