import {
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  runTransaction,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { HGESM_SECTOR_EMAIL, HGESM_UG, HGESM_WORKSPACE_ID } from './hgesmWorkspace';
import { getInvoiceRecordKey } from './invoiceIdentity';
import { invalidateInvoiceDisplayHistoryCache } from './historicalInvoiceQueries';
import { Empenho, Alert, Invoice, Comissao, CronogramaEmpenho, CronogramaEmailEnvio, SupplierContact } from './types';
import {
  commitAllInvoicesDeletionLifecycle,
  commitInvoiceDeletionLifecycle,
  commitInvoiceReceiptLifecycle,
  type CommitAllInvoicesDeletionLifecycleResult,
  type CommitInvoiceDeletionLifecycleResult,
  type CommitInvoiceReceiptLifecycleResult,
} from './nsIntegrityService';
import {
  commitEmpenhoDeletionLifecycle,
  type CommitEmpenhoDeletionResult,
} from './empenhoDeletionService';
import {
  commitEmpenhoCreate,
  commitEmpenhoUpdate,
} from './empenhoConcurrencyService';
import {
  getCurrentOperationalScope,
  getOperationalCollectionPath,
  getOperationalDocumentPath,
  getOperationalSettingsDocumentPath,
  operationalCollectionRef,
  operationalDocRef,
  operationalSettingsDocRef,
} from './operationalPaths';
import {
  recordWorkspaceDocumentDeletes,
  recordWorkspaceDocumentReads,
  recordWorkspaceDocumentWrites,
} from './workspaceUsageTelemetry';

// Seeding function (no-op as data is now fully persistent and shared on Firestore)
export async function seedInitialDataIfNecessary(userId: string) {
  const scope = getCurrentOperationalScope(userId);
  const path = getOperationalCollectionPath(scope, 'empenhos');
  try {
    const snapshot = await getDocs(operationalCollectionRef(scope, 'empenhos'));
    recordWorkspaceDocumentReads(scope, snapshot.size, 'empenhos');
    if (snapshot.empty) {
      console.log(`No empenhos found in Firestore at ${path}. Ready to receive data.`);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${path}/seeding`);
  }
}

export async function getEmpenhos(userId: string): Promise<Empenho[]> {
  const scope = getCurrentOperationalScope(userId);
  const path = getOperationalCollectionPath(scope, 'empenhos');
  try {
    const snapshot = await getDocs(operationalCollectionRef(scope, 'empenhos'));
    recordWorkspaceDocumentReads(scope, snapshot.size, 'empenhos');
    return snapshot.docs.map(item => item.data() as Empenho);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

export async function createEmpenho(userId: string, empenho: Empenho): Promise<Empenho> {
  return commitEmpenhoCreate(userId, empenho);
}

export async function saveEmpenho(userId: string, empenho: Empenho): Promise<Empenho> {
  return commitEmpenhoUpdate(userId, empenho);
}

export async function getSupplierContacts(userId: string): Promise<SupplierContact[]> {
  const scope = getCurrentOperationalScope(userId);
  const path = getOperationalCollectionPath(scope, 'suppliers');
  try {
    const snapshot = await getDocs(operationalCollectionRef(scope, 'suppliers'));
    recordWorkspaceDocumentReads(scope, snapshot.size, 'outros');
    return snapshot.docs.map((item) => ({
      ...(item.data() as SupplierContact),
      id: item.id,
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    throw error;
  }
}

export async function saveSupplierContact(
  userId: string,
  supplier: SupplierContact
): Promise<void> {
  const scope = getCurrentOperationalScope(userId);
  const path = getOperationalDocumentPath(scope, 'suppliers', supplier.id);
  try {
    await setDoc(operationalDocRef(scope, 'suppliers', supplier.id), supplier);
    recordWorkspaceDocumentWrites(scope, 1, 'outros');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

export async function removeEmpenho(
  userId: string,
  id: string,
  expectedRevision?: number
): Promise<CommitEmpenhoDeletionResult> {
  return commitEmpenhoDeletionLifecycle(userId, id, expectedRevision);
}

// Alerts operations
export async function getAlerts(userId: string): Promise<Alert[]> {
  const scope = getCurrentOperationalScope(userId);
  const path = getOperationalCollectionPath(scope, 'alerts');
  try {
    const snapshot = await getDocs(operationalCollectionRef(scope, 'alerts'));
    recordWorkspaceDocumentReads(scope, snapshot.size, 'outros');
    return snapshot.docs.map(item => item.data() as Alert);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

export async function saveAlert(userId: string, alert: Alert): Promise<void> {
  const scope = getCurrentOperationalScope(userId);
  const path = getOperationalDocumentPath(scope, 'alerts', alert.id);
  try {
    await setDoc(operationalDocRef(scope, 'alerts', alert.id), { ...alert, userId });
    recordWorkspaceDocumentWrites(scope, 1, 'outros');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function removeAlert(userId: string, id: string): Promise<void> {
  const scope = getCurrentOperationalScope(userId);
  const path = getOperationalDocumentPath(scope, 'alerts', id);
  try {
    await deleteDoc(operationalDocRef(scope, 'alerts', id));
    recordWorkspaceDocumentDeletes(scope, 1, 'outros');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// Invoices operations
export async function getInvoices(userId: string): Promise<Invoice[]> {
  const scope = getCurrentOperationalScope(userId);
  const path = getOperationalCollectionPath(scope, 'invoices');
  try {
    const snapshot = await getDocs(operationalCollectionRef(scope, 'invoices'));
    recordWorkspaceDocumentReads(scope, snapshot.size, 'notas');
    return snapshot.docs.map((item) => {
      const data = item.data() as Invoice;
      return { ...data, recordKey: data.recordKey || item.id };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

export async function saveInvoice(userId: string, invoice: Invoice): Promise<void> {
  const scope = getCurrentOperationalScope(userId);
  if (invoice.localizacaoAtual === 'ORDENADOR_DESPESAS' && (scope.workspaceId !== HGESM_WORKSPACE_ID || scope.ug !== HGESM_UG || !auth.currentUser?.emailVerified || auth.currentUser.email !== HGESM_SECTOR_EMAIL)) {
    throw new Error('Etapa do Ordenador de Despesas restrita à conta fundadora.');
  }
  const recordKey = getInvoiceRecordKey(invoice);
  const path = getOperationalDocumentPath(scope, 'invoices', recordKey);
  try {
    await setDoc(operationalDocRef(scope, 'invoices', recordKey), { ...invoice, recordKey, userId });
    invalidateInvoiceDisplayHistoryCache();
    recordWorkspaceDocumentWrites(scope, 1, 'notas');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function removeInvoice(userId: string, recordKey: string): Promise<void> {
  const scope = getCurrentOperationalScope(userId);
  const path = getOperationalDocumentPath(scope, 'invoices', recordKey);
  try {
    await deleteDoc(operationalDocRef(scope, 'invoices', recordKey));
    invalidateInvoiceDisplayHistoryCache();
    recordWorkspaceDocumentDeletes(scope, 1, 'notas');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

interface CommitInvoiceReceiptChangesInput {
  targetEmpenho: Empenho;
  previousEmpenho?: Empenho;
  invoice: Invoice;
  previousInvoiceRecordKey?: string;
}

async function fiscalManualLifecycle<T>(userId:string,action:string,data:object):Promise<T|null>{
  const scope=getCurrentOperationalScope(userId);
  if(scope.workspaceId!=='hgesm-aprov')return null;
  const gate=await getDoc(operationalSettingsDocRef(scope,'fiscalReceiptV2'));
  if(!gate.exists())return null;
  if(gate.data().enabled!==true)throw Error('Confirmação fiscal bloqueada nesta UG.');
  const user=auth.currentUser;if(!user||user.uid!==userId)throw Error('Sessão alterada.');
  const token=await user.getIdToken();
  if(auth.currentUser!==user)throw Error('Sessão alterada.');
  const response=await fetch('/api/notas-fiscais/manual',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({action,data})});
  const result=await response.json();if(!response.ok)throw Error(result.erro||'Não foi possível concluir a operação fiscal.');
  return result as T;
}

export async function commitInvoiceReceiptChanges(
  userId: string,
  changes: CommitInvoiceReceiptChangesInput
): Promise<CommitInvoiceReceiptLifecycleResult> {
  const result = await fiscalManualLifecycle<CommitInvoiceReceiptLifecycleResult>(userId,'receipt',changes) ?? await commitInvoiceReceiptLifecycle(userId, changes);
  invalidateInvoiceDisplayHistoryCache();
  return result;
}

export async function commitInvoiceDeletion(
  userId: string,
  updatedEmpenho: Empenho,
  invoiceRecordKey: string
): Promise<CommitInvoiceDeletionLifecycleResult> {
  const result = await fiscalManualLifecycle<CommitInvoiceDeletionLifecycleResult>(userId,'delete',{updatedEmpenho,invoiceRecordKey}) ?? await commitInvoiceDeletionLifecycle(userId, {
    updatedEmpenho,
    invoiceRecordKey,
  });
  invalidateInvoiceDisplayHistoryCache();
  return result;
}

export async function commitAllInvoicesDeletion(
  userId: string,
  updatedEmpenhos: Empenho[],
  invoiceRecordKeys: string[]
): Promise<CommitAllInvoicesDeletionLifecycleResult> {
  const result = await fiscalManualLifecycle<CommitAllInvoicesDeletionLifecycleResult>(userId,'bulk-delete',{updatedEmpenhos,invoiceRecordKeys}) ?? await commitAllInvoicesDeletionLifecycle(userId, {
    updatedEmpenhos,
    invoiceRecordKeys,
  });
  invalidateInvoiceDisplayHistoryCache();
  return result;
}

export async function commitAllComissoesDeletion(userId: string, ids: string[]): Promise<void> {
  const scope = getCurrentOperationalScope(userId);
  try {
    if (ids.length > 450) {
      throw new Error('Quantidade de comissões excede o limite seguro para exclusão em lote.');
    }
    const batch = writeBatch(db);
    ids.forEach((id) => batch.delete(operationalDocRef(scope, 'comissoes', id)));
    await batch.commit();
    recordWorkspaceDocumentDeletes(scope, ids.length, 'outros');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${getOperationalCollectionPath(scope, 'comissoes')}/bulk`);
  }
}

export async function ensureTermoRecebimentoAssignment(
  userId: string,
  invoiceRecordKey: string,
  observedMaxTermoNumero: number,
  preferredEmissionDate: string
): Promise<Invoice> {
  const scope = getCurrentOperationalScope(userId);
  const invoiceRef = operationalDocRef(scope, 'invoices', invoiceRecordKey);
  const counterRef = operationalSettingsDocRef(scope, 'termoRecebimentoCounter');

  try {
    const result = await runTransaction(db, async (transaction) => {
      const invoiceSnapshot = await transaction.get(invoiceRef);
      const counterSnapshot = await transaction.get(counterRef);
      if (!invoiceSnapshot.exists()) {
        throw new Error(`Nota Fiscal ${invoiceRecordKey} não encontrada para numeração do Termo.`);
      }

      const storedInvoiceData = invoiceSnapshot.data() as Invoice;
      const storedInvoice: Invoice = {
        ...storedInvoiceData,
        recordKey: storedInvoiceData.recordKey || invoiceRecordKey,
      };
      if (storedInvoice.termoNumero) {
        const shouldRefreshEmissionDate = Boolean(preferredEmissionDate) &&
          preferredEmissionDate !== storedInvoice.termoEmissaoDate;
        const existingInvoice: Invoice = {
          ...storedInvoice,
          termoEmissaoDate: shouldRefreshEmissionDate
            ? preferredEmissionDate
            : storedInvoice.termoEmissaoDate || preferredEmissionDate,
        };
        if (!storedInvoice.termoEmissaoDate || shouldRefreshEmissionDate) {
          transaction.set(invoiceRef, { ...existingInvoice, userId }, { merge: true });
        }
        return existingInvoice;
      }

      const currentCounter = Number(counterSnapshot.data()?.currentNumber || 0);
      const nextNumber = Math.max(currentCounter + 1, observedMaxTermoNumero + 1);
      const updatedInvoice: Invoice = {
        ...storedInvoice,
        termoNumero: nextNumber,
        termoEmissaoDate: storedInvoice.termoEmissaoDate || preferredEmissionDate,
      };

      // As Rules do contador permitem alterar somente currentNumber. Metadados
      // adicionais fariam a transação falhar para workspaces de setor.
      transaction.set(counterRef, {
        currentNumber: nextNumber,
      }, { merge: true });
      transaction.set(invoiceRef, { ...updatedInvoice, userId }, { merge: true });
      return updatedInvoice;
    });
    invalidateInvoiceDisplayHistoryCache();
    return result;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${getOperationalDocumentPath(scope, 'invoices', invoiceRecordKey)}/termo`);
    throw error;
  }
}

// Comissoes operations
export async function getComissoes(userId: string): Promise<Comissao[]> {
  const scope = getCurrentOperationalScope(userId);
  const path = getOperationalCollectionPath(scope, 'comissoes');
  try {
    const snapshot = await getDocs(operationalCollectionRef(scope, 'comissoes'));
    recordWorkspaceDocumentReads(scope, snapshot.size, 'outros');
    return snapshot.docs.map(item => item.data() as Comissao);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

export async function saveComissao(userId: string, comissao: Comissao): Promise<void> {
  const scope = getCurrentOperationalScope(userId);
  const path = getOperationalDocumentPath(scope, 'comissoes', comissao.id);
  try {
    await setDoc(operationalDocRef(scope, 'comissoes', comissao.id), { ...comissao, userId });
    recordWorkspaceDocumentWrites(scope, 1, 'outros');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function removeComissao(userId: string, id: string): Promise<void> {
  const scope = getCurrentOperationalScope(userId);
  const path = getOperationalDocumentPath(scope, 'comissoes', id);
  try {
    await deleteDoc(operationalDocRef(scope, 'comissoes', id));
    recordWorkspaceDocumentDeletes(scope, 1, 'outros');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// Cronogramas operations
export async function getCronogramas(userId: string): Promise<CronogramaEmpenho[]> {
  const scope = getCurrentOperationalScope(userId);
  const path = getOperationalCollectionPath(scope, 'cronogramas');
  try {
    const snapshot = await getDocs(operationalCollectionRef(scope, 'cronogramas'));
    recordWorkspaceDocumentReads(scope, snapshot.size, 'outros');
    return snapshot.docs.map(item => item.data() as CronogramaEmpenho);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

export async function saveCronograma(userId: string, cronograma: CronogramaEmpenho): Promise<void> {
  const scope = getCurrentOperationalScope(userId);
  const path = getOperationalDocumentPath(scope, 'cronogramas', cronograma.id);
  try {
    // Salvar o planejamento não pode sobrescrever o histórico de envios.
    // Último envio e histórico são registrados exclusivamente pela transação pós-Gmail.
    const { ultimoEnvioEmail: _lastEmail, historicoEnviosEmail: _sentHistory, ...planning } = cronograma;
    await setDoc(operationalDocRef(scope, 'cronogramas', cronograma.id), { ...planning, userId }, { merge: true });
    recordWorkspaceDocumentWrites(scope, 1, 'outros');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}


/**
 * Registra apenas um envio já confirmado pela Gmail API.
 * A transação preserva envios simultâneos e mantém o histórico anterior.
 * Não cria uma coleção nova nem altera as Firestore Rules.
 */
export async function recordCronogramaEmailSend(
  userId: string,
  empenhoId: string,
  envio: CronogramaEmailEnvio
): Promise<CronogramaEmailEnvio[]> {
  const scope = getCurrentOperationalScope(userId);
  const cronogramaId = 'crono_' + empenhoId;
  const ref = operationalDocRef(scope, 'cronogramas', cronogramaId);
  const path = getOperationalDocumentPath(scope, 'cronogramas', cronogramaId);
  try {
    const entries = await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists()) {
        throw new Error('O cronograma precisa estar salvo antes de registrar o envio.');
      }
      const saved = snapshot.data() as CronogramaEmpenho;
      const history = [...(saved.historicoEnviosEmail || [])];
      const existingIds = new Set(history.map((item) => item.messageId));
      if (saved.ultimoEnvioEmail?.messageId && !existingIds.has(saved.ultimoEnvioEmail.messageId)) {
        history.push(saved.ultimoEnvioEmail);
        existingIds.add(saved.ultimoEnvioEmail.messageId);
      }
      if (!existingIds.has(envio.messageId)) history.push(envio);

      transaction.update(ref, {
        ultimoEnvioEmail: envio,
        historicoEnviosEmail: history,
      });
      return history;
    });
    recordWorkspaceDocumentReads(scope, 1, 'outros');
    recordWorkspaceDocumentWrites(scope, 1, 'outros');
    return entries;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

export async function removeCronograma(userId: string, id: string): Promise<void> {
  const scope = getCurrentOperationalScope(userId);
  const path = getOperationalDocumentPath(scope, 'cronogramas', id);
  try {
    await deleteDoc(operationalDocRef(scope, 'cronogramas', id));
    recordWorkspaceDocumentDeletes(scope, 1, 'outros');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
