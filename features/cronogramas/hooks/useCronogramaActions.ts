'use client';

import { useState } from 'react';
import type React from 'react';
import type { User } from 'firebase/auth';
import type { CronogramaEmpenho, CronogramaEmailEnvio, CronogramaEntregaColuna, Empenho } from '../../../lib/types';
import { recordCronogramaEmailSend, saveCronograma } from '../../../lib/firebaseSync';
import { snapshotCronogramaRemessas } from '../domain/cronogramaDeliveryTracking';
import { buildCronogramaPdf } from '../domain/buildCronogramaPdf';
import { fetchEmpenhoPdfBlob } from '../../../lib/empenhoDocuments';
import { resolveInstitutionalDocumentIdentity } from '../../../lib/institutionalDocumentProfile';
import type { WorkspaceInstitutionalProfile } from '../../../lib/platformIdentity';
import { resolveSupplierEmailForEmpenho, saveSupplierEmailForEmpenho } from '../../../lib/supplierEmailResolver';
import { isValidSupplierCnpj, normalizeSupplierCnpj } from '../../../lib/invoiceIdentity';
import { authorizeWorkspaceGmail, sendWorkspaceGmailMessage } from '../../../lib/googleWorkspaceMail';
import { loadWorkspaceDriveSettings } from '../../../lib/workspaceDriveSettings';
import { isOperationalSectorContext, type ResolvedWorkspaceContext } from '../../../lib/workspaceContext';

type Distribution=Record<string,Record<string,number>>;

export interface CronogramaEmailConfirmation {
  empenhoId: string;
  fornecedor: string;
  remetente: string;
  destinatarioOriginal: string;
  destinatario: string;
  fonteOriginal: 'local' | 'global' | null;
  assunto: string;
  notaEmpenhoFilename: string;
  podeSalvarContato: boolean;
}
interface CronogramaActionsContext {
  user: User|null;
  empenhos: Empenho[];
  cronogramas: CronogramaEmpenho[];
  setCronogramas: React.Dispatch<React.SetStateAction<CronogramaEmpenho[]>>;
  selectedCronogramaEmpenhoId: string|null;
  setSelectedCronogramaEmpenhoId: React.Dispatch<React.SetStateAction<string|null>>;
  cronogramaColunas: CronogramaEntregaColuna[];
  setCronogramaColunas: React.Dispatch<React.SetStateAction<CronogramaEntregaColuna[]>>;
  cronogramaDistribuicao: Distribution;
  setCronogramaDistribuicao: React.Dispatch<React.SetStateAction<Distribution>>;
  cronogramaLocalEntrega:string; setCronogramaLocalEntrega:React.Dispatch<React.SetStateAction<string>>;
  cronogramaHorarioEntrega:string; setCronogramaHorarioEntrega:React.Dispatch<React.SetStateAction<string>>;
  cronogramaObservacoes:string; setCronogramaObservacoes:React.Dispatch<React.SetStateAction<string>>;
  cronogramaResponsavelNome:string; setCronogramaResponsavelNome:React.Dispatch<React.SetStateAction<string>>;
  cronogramaResponsavelCargo:string; setCronogramaResponsavelCargo:React.Dispatch<React.SetStateAction<string>>;
  setIsSavingCronograma:React.Dispatch<React.SetStateAction<boolean>>;
  showToast:(message:string,type?:any)=>void;
  formatDateOnly:(dateStr?:string)=>string;
  institutionalProfile?: WorkspaceInstitutionalProfile | null;
  workspaceContext: ResolvedWorkspaceContext;
}

/** Ações e geração de PDF dos cronogramas de entrega. */
export function useCronogramaActions(context:CronogramaActionsContext){
  const { user, empenhos, cronogramas, setCronogramas, selectedCronogramaEmpenhoId, setSelectedCronogramaEmpenhoId, cronogramaColunas, setCronogramaColunas, cronogramaDistribuicao, setCronogramaDistribuicao, cronogramaLocalEntrega, setCronogramaLocalEntrega, cronogramaHorarioEntrega, setCronogramaHorarioEntrega, cronogramaObservacoes, setCronogramaObservacoes, cronogramaResponsavelNome, setCronogramaResponsavelNome, cronogramaResponsavelCargo, setCronogramaResponsavelCargo, setIsSavingCronograma, showToast, formatDateOnly, institutionalProfile, workspaceContext }=context;
  const institutionalIdentity = resolveInstitutionalDocumentIdentity(institutionalProfile);
  const { organizationName, defaultDeliveryLocation, defaultResponsibleRole } = institutionalIdentity;
  const [isSendingCronogramaEmail, setIsSendingCronogramaEmail] = useState(false);
  const [isPreparingCronogramaEmail, setIsPreparingCronogramaEmail] = useState(false);
  const [cronogramaEmailConfirmation, setCronogramaEmailConfirmation] = useState<CronogramaEmailConfirmation | null>(null);
  const [saveEmailInSupplierRecord, setSaveEmailInSupplierRecord] = useState(false);

  // Helper date calculator for schedule simulation
  const getFutureDate = (daysAhead: number): string => {
    const d = new Date();
    d.setDate(d.getDate() + daysAhead);
    return d.toISOString().split('T')[0];
  };

  // Open & Initialize Cronograma for a specific empenho
  const handleSelectEmpenhoForCronograma = (empId: string) => {
    setSelectedCronogramaEmpenhoId(empId);
    const emp = empenhos.find(e => e.id === empId);
    if (!emp) return;
     const saved = cronogramas.find(c => c.empenhoId === empId);
    if (saved && saved.colunasEntregas && saved.colunasEntregas.length > 0) {
      setCronogramaColunas(saved.colunasEntregas);
      setCronogramaDistribuicao(saved.distribuicao || {});
      setCronogramaLocalEntrega(saved.localEntrega || defaultDeliveryLocation);
      setCronogramaHorarioEntrega(saved.horarioEntrega || 'Segunda a Quinta: 08:00 às 11:30 e 13:30 às 16:30 | Sexta: 08:00 às 11:30');
      setCronogramaObservacoes(
        saved.observacoes ||
        '1. As entregas deverão ser efetuadas nas datas previstas acompanhadas das respectivas Notas Fiscais.\n2. Os produtos perecíveis deverão atender rigorosamente aos padrões de qualidade e temperatura estabelecidos no Edital.\n3. Qualquer impossibilidade de entrega deverá ser comunicada formalmente com antecedência mínima de 48 horas.'
      );
      setCronogramaResponsavelNome(saved.responsavelNome || (user?.displayName || ''));
      setCronogramaResponsavelCargo(saved.responsavelCargo || defaultResponsibleRole);
    } else {
      // Default: 2 remessas quinzenais
      const initialCols: CronogramaEntregaColuna[] = [
        { id: 'remessa_1', titulo: '1ª Remessa', dataPrevista: getFutureDate(15) },
        { id: 'remessa_2', titulo: '2ª Remessa', dataPrevista: getFutureDate(30) }
      ];
      setCronogramaColunas(initialCols);
       // Distribute balance equally between the 2 remessas
      const initialDist: { [itemId: string]: { [colunaId: string]: number } } = {};
      emp.items.forEach(it => {
        const saldo = Math.max(0, it.quantity - it.received);
        const half = Math.floor(saldo / 2);
        initialDist[it.id] = {
          'remessa_1': saldo - half,
          'remessa_2': half
        };
      });
      setCronogramaDistribuicao(initialDist);
      setCronogramaLocalEntrega(defaultDeliveryLocation);
      setCronogramaHorarioEntrega('Segunda a Quinta: 08:00 às 11:30 e 13:30 às 16:30 | Sexta: 08:00 às 11:30');
      setCronogramaObservacoes(
        '1. As entregas deverão ser efetuadas nas datas previstas acompanhadas das respectivas Notas Fiscais.\n2. Os produtos perecíveis deverão atender rigorosamente aos padrões de qualidade e temperatura estabelecidos no Edital.\n3. Qualquer impossibilidade de entrega deverá ser comunicada formalmente com antecedência mínima de 48 horas.'
      );
      setCronogramaResponsavelNome(user?.displayName || '');
      setCronogramaResponsavelCargo(defaultResponsibleRole);
    }
  };

  const applyCronogramaPreset = (numParcelas: number, intervaloDias: number = 30) => {
    const emp = empenhos.find(e => e.id === selectedCronogramaEmpenhoId);
    if (!emp) return;
     const newCols: CronogramaEntregaColuna[] = [];
    for (let i = 1; i <= numParcelas; i++) {
      newCols.push({
        id: `remessa_${i}`,
        titulo: `${i}ª Remessa`,
        dataPrevista: getFutureDate(15 + ((i - 1) * intervaloDias))
      });
    }
    setCronogramaColunas(newCols);
     const newDist: { [itemId: string]: { [colunaId: string]: number } } = {};
    emp.items.forEach(it => {
      const saldo = Math.max(0, it.quantity - it.received);
      const basePart = Math.floor(saldo / numParcelas);
      const remainder = saldo % numParcelas;
       newDist[it.id] = {};
      newCols.forEach((col, idx) => {
        newDist[it.id][col.id] = idx === 0 ? basePart + remainder : basePart;
      });
    });
    setCronogramaDistribuicao(newDist);
    showToast(`Cronograma reconfigurado para ${numParcelas} remessas proporcionais.`, 'info');
  };

  const applyAllToFirstRemessa = () => {
    const emp = empenhos.find(e => e.id === selectedCronogramaEmpenhoId);
    if (!emp || cronogramaColunas.length === 0) return;
     const firstColId = cronogramaColunas[0].id;
    const newDist: { [itemId: string]: { [colunaId: string]: number } } = {};
    emp.items.forEach(it => {
      const saldo = Math.max(0, it.quantity - it.received);
      newDist[it.id] = {};
      cronogramaColunas.forEach(col => {
        newDist[it.id][col.id] = col.id === firstColId ? saldo : 0;
      });
    });
    setCronogramaDistribuicao(newDist);
    showToast('100% do saldo atual alocado na 1ª remessa.', 'info');
  };

  const clearCronogramaDistribuicao = () => {
    const emp = empenhos.find(e => e.id === selectedCronogramaEmpenhoId);
    if (!emp) return;
     const newDist: { [itemId: string]: { [colunaId: string]: number } } = {};
    emp.items.forEach(it => {
      newDist[it.id] = {};
      cronogramaColunas.forEach(col => {
        newDist[it.id][col.id] = 0;
      });
    });
    setCronogramaDistribuicao(newDist);
    showToast('Quantidades do cronograma zeradas para preenchimento manual.', 'info');
  };

  const handleAddRemessa = () => {
    const nextNum = cronogramaColunas.length + 1;
    const newCol: CronogramaEntregaColuna = {
      id: `remessa_${Date.now()}`,
      titulo: `${nextNum}ª Remessa`,
      dataPrevista: getFutureDate(15 * nextNum)
    };
    setCronogramaColunas([...cronogramaColunas, newCol]);
  };

  const handleRemoveRemessa = (colId: string) => {
    if (cronogramaColunas.length <= 1) {
      showToast('O cronograma deve conter pelo menos 1 remessa de entrega.', 'warning');
      return;
    }
    setCronogramaColunas(cronogramaColunas.filter(c => c.id !== colId));
  };

  const buildCronogramaObject = (
    emp: Empenho,
    previous?: CronogramaEmpenho | null
  ): CronogramaEmpenho => ({
    id: `crono_${emp.id}`,
    empenhoId: emp.id,
    dataCriacao: previous?.dataCriacao || new Date().toISOString(),
    localEntrega: cronogramaLocalEntrega,
    horarioEntrega: cronogramaHorarioEntrega,
    observacoes: cronogramaObservacoes,
    responsavelNome: cronogramaResponsavelNome,
    responsavelCargo: cronogramaResponsavelCargo,
    colunasEntregas: cronogramaColunas,
    distribuicao: cronogramaDistribuicao,
    ...(previous?.ultimoEnvioEmail ? { ultimoEnvioEmail: previous.ultimoEnvioEmail } : {}),
    ...(previous?.historicoEnviosEmail ? { historicoEnviosEmail: previous.historicoEnviosEmail } : {}),
  });

  const handleSaveCronograma = async () => {
    if (!selectedCronogramaEmpenhoId) return;
    const emp = empenhos.find(e => e.id === selectedCronogramaEmpenhoId);
    if (!emp) return;
     setIsSavingCronograma(true);
    try {
      const previous = cronogramas.find((item) => item.empenhoId === emp.id) || null;
      const cronogramaObj = buildCronogramaObject(emp, previous);
       setCronogramas(prev => {
        const filtered = prev.filter(c => c.empenhoId !== emp.id);
        return [...filtered, cronogramaObj];
      });
       if (user) {
        await saveCronograma(user.uid, cronogramaObj);
      }
       showToast(`Cronograma do Empenho ${emp.id} salvo com sucesso!`, 'success');
    } catch (err) {
      console.error('Erro ao salvar cronograma:', err);
      showToast('Erro ao salvar cronograma. Tente novamente.', 'error');
    } finally {
      setIsSavingCronograma(false);
    }
  };

  // PDF Generator for Cronograma
  const handleGenerateCronogramaPDF = async (emp: Empenho, action: 'download' | 'print' | 'blob' = 'download') => {
    const {doc,filename}=await buildCronogramaPdf({emp,identity:institutionalIdentity,cronogramaColunas,cronogramaDistribuicao,cronogramaLocalEntrega,cronogramaHorarioEntrega,cronogramaObservacoes,cronogramaResponsavelNome,cronogramaResponsavelCargo,formatDateOnly});
    if (action === 'blob') {
      return {
        blob: doc.output('blob'),
        filename,
      };
    }
    if (action === 'download') {
      doc.save(filename);
      showToast(`Download do Cronograma PDF concluído: ${filename}`, 'success');
      return null;
    }

    const blobUrl = doc.output('bloburl');
    const win = window.open(blobUrl, '_blank');
    if (win) {
      win.focus();
      showToast('Cronograma em PDF aberto para impressão.', 'success');
    } else {
      doc.save(filename);
      showToast('Pop-up bloqueado pelo navegador. O cronograma foi baixado diretamente.', 'info');
    }
    return null;
  };

  // Primeiro prepara o envio e abre uma confirmação nativa da interface do EMPROVEX.
  const handleSendCronogramaEmail = async (emp: Empenho) => {
    if (isPreparingCronogramaEmail || isSendingCronogramaEmail) return;
    if (!user) {
      showToast('Usuário não autenticado para enviar o cronograma.', 'error');
      return;
    }
    if (!isOperationalSectorContext(workspaceContext)) {
      showToast('Não existe um workspace operacional ativo para este envio.', 'error');
      return;
    }

    if (!emp.notaEmpenhoPdf || emp.notaEmpenhoPdf.storage?.status !== 'active') {
      showToast(
        'A Nota de Empenho em PDF não está anexada ou disponível. Anexe a NE em Empenhos antes de enviar o cronograma.',
        'error'
      );
      return;
    }

    setIsPreparingCronogramaEmail(true);
    try {
      const [supplierEmail, driveSettings] = await Promise.all([
        resolveSupplierEmailForEmpenho(user.uid, emp),
        loadWorkspaceDriveSettings(workspaceContext),
      ]);
      if (!driveSettings?.accountEmail) {
        throw new Error(
          'O Google Drive deste setor ainda não está configurado. Configure a Conta Google antes de enviar cronogramas.'
        );
      }

      setSaveEmailInSupplierRecord(false);
      setCronogramaEmailConfirmation({
        empenhoId: emp.id,
        fornecedor: emp.supplier,
        remetente: driveSettings.accountEmail,
        destinatarioOriginal: supplierEmail?.email || '',
        destinatario: supplierEmail?.email || '',
        fonteOriginal: supplierEmail?.source || null,
        assunto: `Cronograma de Entrega - NE ${emp.id}`,
        notaEmpenhoFilename: `Nota_Empenho_NE_${emp.id.replace(/[^a-zA-Z0-9]/g, '_')}.pdf`,
        podeSalvarContato: isValidSupplierCnpj(normalizeSupplierCnpj(emp.supplierCnpj)),
      });
    } catch (error) {
      console.error('Erro ao preparar envio do cronograma:', error);
      showToast(
        error instanceof Error ? error.message : 'Não foi possível preparar o envio por e-mail.',
        'error'
      );
    } finally {
      setIsPreparingCronogramaEmail(false);
    }
  };

  const updateCronogramaEmailRecipient = (email: string) => {
    if (isSendingCronogramaEmail) return;
    setCronogramaEmailConfirmation((draft) => draft ? { ...draft, destinatario: email } : null);
    // Opt-in nunca é herdado automaticamente após outra edição do endereço.
    setSaveEmailInSupplierRecord(false);
  };

  const cancelCronogramaEmail = () => {
    if (isSendingCronogramaEmail) return;
    setCronogramaEmailConfirmation(null);
    setSaveEmailInSupplierRecord(false);
  };

  // A autorização OAuth começa no clique de confirmação (gesto do usuário).
  const confirmCronogramaEmail = async () => {
    const draft = cronogramaEmailConfirmation;
    if (!draft || isSendingCronogramaEmail || isPreparingCronogramaEmail) return;
    if (!user || !isOperationalSectorContext(workspaceContext)) {
      showToast('Sessão operacional indisponível. Abra o envio novamente.', 'error');
      return;
    }
    const emp = empenhos.find((item) => item.id === draft.empenhoId);
    if (!emp || selectedCronogramaEmpenhoId !== draft.empenhoId) {
      showToast('O empenho selecionado mudou. Abra novamente a confirmação de envio.', 'error');
      cancelCronogramaEmail();
      return;
    }

    if (!emp.notaEmpenhoPdf || emp.notaEmpenhoPdf.storage?.status !== 'active') {
      showToast(
        'A Nota de Empenho não está mais disponível para anexar. Verifique o cadastro antes do envio.',
        'error'
      );
      return;
    }

    const recipient = draft.destinatario.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
      showToast('Informe um endereço de e-mail válido para o fornecedor.', 'error');
      return;
    }
    const changedEmail = recipient !== draft.destinatarioOriginal;
    const shouldSaveContact = changedEmail && saveEmailInSupplierRecord;
    if (shouldSaveContact && !draft.podeSalvarContato) {
      showToast('O fornecedor precisa ter um CNPJ válido para atualizar seu cadastro.', 'error');
      return;
    }

    setIsSendingCronogramaEmail(true);
    let gmailSent = false;
    try {
      await authorizeWorkspaceGmail(workspaceContext.workspaceId, draft.remetente);

      // Os dois PDFs precisam estar disponíveis ANTES de chamar a API de envio.
      // Recupera a versão atual da NE do Google Drive autorizado para este workspace.
      let notaEmpenhoPdf: Blob;
      try {
        notaEmpenhoPdf = await fetchEmpenhoPdfBlob(user, emp.id, emp.notaEmpenhoPdf);
      } catch (error) {
        console.error('Falha ao recuperar a Nota de Empenho para o envio:', error);
        throw new Error(
          'Não foi possível recuperar a Nota de Empenho no Google Drive do setor. '
          + 'Confira a conexão com o Drive e o PDF cadastrado. Nenhum e-mail foi enviado.'
        );
      }

      const pdf = await handleGenerateCronogramaPDF(emp, 'blob');
      if (!pdf) throw new Error('Não foi possível gerar o PDF do cronograma para anexar ao e-mail.');

      const previous = cronogramas.find((item) => item.empenhoId === emp.id) || null;
      const cronogramaBeforeSend = buildCronogramaObject(emp, previous);
      await saveCronograma(user.uid, cronogramaBeforeSend);

      const bodyLines = [
        'Prezados,',
        '',
        'Encaminhamos, em anexo, o Cronograma de Entrega e a Nota de Empenho ' + emp.id + '.',
        'Solicitamos a ciência e a observância das datas, quantidades e condições de entrega previstas no documento.',
        '',
        'Fornecedor: ' + emp.supplier,
        'Local de entrega: ' + (cronogramaLocalEntrega || defaultDeliveryLocation),
        '',
        'Atenciosamente,',
        cronogramaResponsavelNome || user.displayName || 'Setor de Aprovisionamento',
        cronogramaResponsavelCargo || defaultResponsibleRole,
        organizationName,
        '',
        'Mensagem enviada pelo EMPROVEX.',
      ];

      const sent = await sendWorkspaceGmailMessage({
        workspaceId: workspaceContext.workspaceId,
        expectedSenderEmail: draft.remetente,
        to: recipient,
        subject: draft.assunto,
        bodyText: bodyLines.join('\n'),
        attachment: pdf.blob,
        attachmentName: pdf.filename,
        additionalAttachments: [
          { blob: notaEmpenhoPdf, name: draft.notaEmpenhoFilename },
        ],
      });
      gmailSent = true;

      // A alteração cadastral só acontece com opt-in e depois de um envio confirmado.
      let contactSaved = false;
      let contactSaveFailed = false;
      if (shouldSaveContact) {
        try {
          await saveSupplierEmailForEmpenho(user.uid, emp, recipient);
          contactSaved = true;
        } catch (contactError) {
          contactSaveFailed = true;
          console.error('E-mail enviado, mas a atualização do fornecedor falhou:', contactError);
        }
      }

      const emailSendRecord: CronogramaEmailEnvio = {
        enviadoEm: new Date().toISOString(),
        remetente: sent.senderEmail,
        destinatario: recipient,
        assunto: draft.assunto,
        messageId: sent.messageId,
        fonteEmailFornecedor: changedEmail
          ? (contactSaved ? 'local' : 'manual')
          : (draft.fonteOriginal || 'manual'),
        fornecedor: emp.supplier,
        remessas: snapshotCronogramaRemessas(emp, cronogramaColunas, cronogramaDistribuicao),
      };

      let auditPersisted = true;
      let history = [...(cronogramaBeforeSend.historicoEnviosEmail || [])];
      try {
        history = await recordCronogramaEmailSend(user.uid, emp.id, emailSendRecord);
      } catch (auditError) {
        auditPersisted = false;
        console.error('Cronograma enviado, mas o registro de auditoria falhou:', auditError);
        if (!history.some((entry) => entry.messageId === emailSendRecord.messageId)) {
          history.push(emailSendRecord);
        }
      }

      const cronogramaAfterSend: CronogramaEmpenho = {
        ...cronogramaBeforeSend,
        ultimoEnvioEmail: emailSendRecord,
        historicoEnviosEmail: history,
      };

      setCronogramas((previousItems) => [
        ...previousItems.filter((item) => item.empenhoId !== emp.id),
        cronogramaAfterSend,
      ]);
      setCronogramaEmailConfirmation(null);
      setSaveEmailInSupplierRecord(false);

      if (!auditPersisted || contactSaveFailed) {
        const warning = [
          `Cronograma e Nota de Empenho enviados para ${recipient}.`,
          !auditPersisted ? 'O histórico do envio não pôde ser gravado.' : '',
          contactSaveFailed ? 'O novo e-mail não pôde ser salvo em Fornecedores.' : '',
          'Confira a pasta Enviados antes de tentar novamente.',
        ].filter(Boolean).join(' ');
        showToast(warning, 'info');
      } else {
        showToast(
          `Cronograma e Nota de Empenho enviados para ${recipient} pela conta ${sent.senderEmail}.`
          + (contactSaved ? ' E-mail atualizado na Central de Fornecedores.' : ''),
          'success'
        );
      }
    } catch (error) {
      console.error('Erro ao enviar cronograma por e-mail:', error);
      showToast(
        gmailSent
          ? 'O Gmail confirmou o envio, mas houve falha ao concluir o processamento. Confira a pasta Enviados antes de reenviar.'
          : error instanceof Error
            ? error.message
            : 'Não foi possível enviar o cronograma por e-mail.',
        'error'
      );
    } finally {
      setIsSendingCronogramaEmail(false);
    }
  };

  return {
    handleSelectEmpenhoForCronograma,
    applyCronogramaPreset,
    applyAllToFirstRemessa,
    clearCronogramaDistribuicao,
    handleAddRemessa,
    handleRemoveRemessa,
    handleSaveCronograma,
    handleGenerateCronogramaPDF,
    handleSendCronogramaEmail,
    confirmCronogramaEmail,
    cancelCronogramaEmail,
    updateCronogramaEmailRecipient,
    cronogramaEmailConfirmation,
    isPreparingCronogramaEmail,
    saveEmailInSupplierRecord,
    setSaveEmailInSupplierRecord,
    isSendingCronogramaEmail
  };
}
