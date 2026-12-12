'use client';

import type { User } from 'firebase/auth';
import {
  assertWorkspacePdfIsSafeForStorage,
  MAX_WORKSPACE_PDF_UPLOAD_BYTES,
} from './pdfSecurity';
import { resolveDocumentStorageRef } from './documentStorage';
import {
  deleteWorkspaceDriveFile,
  fetchWorkspaceDrivePdf,
  uploadAndVerifyWorkspacePdf,
} from './googleDriveFiles';
import { requireWorkspaceDriveRuntime, getWorkspaceDriveRuntime } from './workspaceDriveRuntime';
import type { InvoicePdfDocument } from './types';

export const MAX_INVOICE_PDF_BYTES = MAX_WORKSPACE_PDF_UPLOAD_BYTES;

type DocumentAction = 'view' | 'print' | 'download';

async function validatePdfBeforeUpload(file: File): Promise<void> {
  await assertWorkspacePdfIsSafeForStorage(file, {
    maxBytes: MAX_INVOICE_PDF_BYTES,
    requireDeclaredPdfMime: true,
  });
}

type InvoiceStoredPdfKind = 'invoice' | 'invoice-mirror' | 'invoice-authenticity' | 'invoice-other';

function createDriveLogicalPathname(
  workspaceId: string,
  empenhoId: string,
  invoiceId: string,
  fileId: string,
  kind: InvoiceStoredPdfKind
): string {
  const directory = {
    invoice: 'notas-fiscais',
    'invoice-mirror': 'espelhos-nota-fiscal',
    'invoice-authenticity': 'certificados-autenticidade',
    'invoice-other': 'documentos-complementares',
  }[kind];
  return `google-drive/${workspaceId}/${directory}/${empenhoId.trim().toUpperCase()}/${invoiceId.trim().toUpperCase()}/${fileId}`;
}

function fileIdFromDriveLogicalPathname(pathname: string): string | null {
  if (!pathname.startsWith('google-drive/')) return null;
  const parts = pathname.split('/');
  return parts.length >= 6 ? parts[parts.length - 1] || null : null;
}

async function uploadInvoiceRelatedPdf(
  user: User,
  empenhoId: string,
  invoiceId: string,
  file: File,
  kind: InvoiceStoredPdfKind
): Promise<InvoicePdfDocument> {
  await validatePdfBeforeUpload(file);
  const runtime = requireWorkspaceDriveRuntime();

  const { file: driveFile, sha256 } = await uploadAndVerifyWorkspacePdf(
    runtime.session,
    runtime.settings.invoicesFolderId,
    file,
    file.name,
    {
      emprovexDocumentType: kind,
      emprovexEmpenhoId: empenhoId.trim().toUpperCase(),
      emprovexInvoiceId: invoiceId.trim().toUpperCase(),
    }
  );

  return {
    id: crypto.randomUUID(),
    pathname: createDriveLogicalPathname(
      runtime.session.workspaceId,
      empenhoId,
      invoiceId,
      driveFile.id,
      kind
    ),
    originalName: file.name,
    contentType: 'application/pdf',
    size: driveFile.size || file.size,
    uploadedAt: new Date().toISOString(),
    uploadedBy: user.email || user.uid,
    empenhoId,
    invoiceId,
    storage: {
      provider: 'google-drive',
      status: 'active',
      objectKey: driveFile.id,
      folderKey: runtime.settings.invoicesFolderId,
      workspaceId: runtime.session.workspaceId,
      sha256,
    },
  };
}

export async function uploadInvoicePdf(
  user: User,
  empenhoId: string,
  invoiceId: string,
  file: File
): Promise<InvoicePdfDocument> {
  return uploadInvoiceRelatedPdf(user, empenhoId, invoiceId, file, 'invoice');
}

export async function uploadInvoiceMirrorPdf(
  user: User,
  empenhoId: string,
  invoiceId: string,
  file: File
): Promise<InvoicePdfDocument> {
  return uploadInvoiceRelatedPdf(user, empenhoId, invoiceId, file, 'invoice-mirror');
}

export async function uploadInvoiceAuthenticityPdf(
  user: User,
  empenhoId: string,
  invoiceId: string,
  file: File
): Promise<InvoicePdfDocument> {
  return uploadInvoiceRelatedPdf(user, empenhoId, invoiceId, file, 'invoice-authenticity');
}

export async function uploadInvoiceOtherPdf(
  user: User,
  empenhoId: string,
  invoiceId: string,
  file: File
): Promise<InvoicePdfDocument> {
  return uploadInvoiceRelatedPdf(user, empenhoId, invoiceId, file, 'invoice-other');
}

export async function deleteInvoicePdfUpload(
  user: User,
  empenhoId: string,
  invoiceId: string,
  pathnameOrDocument: string | InvoicePdfDocument
): Promise<void> {
  void user;
  void empenhoId;
  void invoiceId;

  if (typeof pathnameOrDocument !== 'string') {
    const storage = resolveDocumentStorageRef(pathnameOrDocument);
    const runtime = requireWorkspaceDriveRuntime(storage.workspaceId);
    await deleteWorkspaceDriveFile(runtime.session, storage.objectKey);
    return;
  }

  const driveFileId = fileIdFromDriveLogicalPathname(pathnameOrDocument);
  if (!driveFileId) {
    throw new Error('Documento sem referência válida do Google Drive.');
  }
  const runtime = requireWorkspaceDriveRuntime();
  await deleteWorkspaceDriveFile(runtime.session, driveFileId);
}

export async function fetchInvoicePdfBlob(user: User, document: InvoicePdfDocument): Promise<Blob> {
  void user;
  const storage = resolveDocumentStorageRef(document);
  if (storage.status !== 'active') {
    throw new Error('O documento não está mais disponível no armazenamento ativo.');
  }
  const runtime = requireWorkspaceDriveRuntime(storage.workspaceId);
  return fetchWorkspaceDrivePdf(runtime.session, storage.objectKey);
}

function showLoadingMessage(
  target: Window,
  action: DocumentAction,
  documentLabel: string
): void {
  const label = action === 'print' ? 'Preparando impressão segura…' : 'Abrindo documento seguro…';
  target.document.open();
  target.document.write(`<!doctype html><html lang="pt-BR"><head><title>${documentLabel}</title></head><body style="font-family:Arial,sans-serif;background:#f8fafc;color:#0b1c30;display:grid;place-items:center;height:100vh;margin:0"><p>${label}</p></body></html>`);
  target.document.close();
}

export async function runInvoicePdfAction(
  user: User,
  document: InvoicePdfDocument,
  action: DocumentAction,
  documentLabel = 'Nota Fiscal',
  recordKey?: string
): Promise<void> {
  let targetWindow: Window | null = null;
  if (action !== 'download') {
    targetWindow = window.open('', '_blank');
    if (!targetWindow) throw new Error('O navegador bloqueou a nova janela. Autorize pop-ups para o EMPROVEX.');
    targetWindow.opener = null;
    showLoadingMessage(targetWindow, action, documentLabel);
  }

  try {
    const pdf = recordKey
      ? await fetchRegisteredInvoicePdfBlob(user, recordKey, document)
      : await fetchInvoicePdfBlob(user, document);
    const objectUrl = URL.createObjectURL(pdf);
    if (action === 'download') {
      const link = window.document.createElement('a');
      link.href = objectUrl;
      link.download = document.originalName;
      window.document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
      return;
    }

    if (!targetWindow || targetWindow.closed) {
      URL.revokeObjectURL(objectUrl);
      throw new Error('A janela do documento foi fechada antes do carregamento.');
    }

    targetWindow.location.replace(objectUrl);
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 5 * 60_000);
    if (action === 'print') {
      window.setTimeout(() => {
        try {
          targetWindow?.focus();
          targetWindow?.print();
        } catch {
          // A visualização permanece aberta para impressão pelo controle nativo do navegador.
        }
      }, 1_500);
    }
  } catch (error) {
    targetWindow?.close();
    throw error;
  }
}

/** PDF principal registrado: fonte comum para download, visualização, impressão e consolidação. */
export async function fetchRegisteredInvoicePdfBlob(user: User, recordKey: string, document: InvoicePdfDocument): Promise<Blob> {
  const storage=resolveDocumentStorageRef(document);
  const runtime=getWorkspaceDriveRuntime();
  if(runtime&&runtime.session.workspaceId!==storage.workspaceId)throw Error('Drive pertence a outra UG.');
  const token=await user.getIdToken();
  const response=await fetch('/api/notas-fiscais/baixar-pdf',{method:'POST',cache:'no-store',headers:{
    Authorization:'Bearer '+token,'Content-Type':'application/json',...(runtime?{'X-Emprovex-Drive-Token':runtime.session.accessToken}:{})
  },body:JSON.stringify({recordKey})});
  if(!response.ok){const body=await response.json().catch(()=>null);throw Error(body?.erro||'PDF indisponível.');}
  const pdf=await response.blob();
  await assertWorkspacePdfIsSafeForStorage(pdf);
  return pdf;
}

export async function downloadRegisteredInvoicePdf(user: User, recordKey: string, document: InvoicePdfDocument): Promise<void> {
  return runInvoicePdfAction(user, document, 'download', 'Nota Fiscal', recordKey);
}
