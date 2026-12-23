export interface Item {
  id: string;
  name: string;
  unit: string;
  quantity: number; // total quantity committed (empenhada)
  unitPrice: number;
  received: number; // total quantity already received (liquidado/recebido)
  /** Código exibido como "Item compra" na Nota de Empenho (ex.: 00004), distinto da sequência do item. */
  itemCompraNumber?: string;
  /** Vínculo estável com o material canônico do ADM Depósito, quando já resolvido. */
  warehouseMaterialId?: string;
}

export type DocumentStorageProvider = 'google-drive';
export type DocumentStorageStatus = 'active' | 'scheduled-for-deletion' | 'deleted';

export interface DocumentStorageRef {
  provider: DocumentStorageProvider;
  status: DocumentStorageStatus;
  /** fileId físico do Google Drive. */
  objectKey: string;
  /** folderId do Google Drive. */
  folderKey?: string;
  /** Workspace proprietário do documento. */
  workspaceId?: string;
  /** Hash SHA-256 de integridade do PDF. */
  sha256?: string;
  deletedAt?: string;
  deletedBy?: string;
}

export interface EmpenhoPdfDocument {
  id: string;
  /** Identificador lógico preservado para rastreabilidade; o storage é a fonte física. */
  pathname: string;
  originalName: string;
  contentType: 'application/pdf';
  size: number;
  uploadedAt: string;
  uploadedBy: string;
  storage?: DocumentStorageRef;
}

export interface InvoicePdfDocument {
  id: string;
  /** Identificador lógico preservado para rastreabilidade; o storage é a fonte física. */
  pathname: string;
  originalName: string;
  contentType: 'application/pdf';
  size: number;
  uploadedAt: string;
  uploadedBy: string;
  empenhoId: string;
  invoiceId: string;
  storage?: DocumentStorageRef;
}

export type EmpenhoContractingModality =
  | 'PREGAO'
  | 'DISPENSA_ELETRONICA'
  | 'OUTRA';

export interface Empenho {
  id: string;
  supplier: string;
  supplierCnpj?: string; // CNPJ normalizado do fornecedor (14 dígitos)
  description: string;
  date: string;
  status: 'Ativo' | 'Encerrado' | 'Sem Movimentação' | 'Urgente';
  items: Item[];
  lastNFDaysAgo?: number;
  pregao?: string; // Compatibilidade: número do Pregão quando modalidade = PREGAO
  /** Modalidade de contratação identificada na Nota de Empenho. */
  modalidadeContratacao?: EmpenhoContractingModality;
  /** Número do Pregão, Dispensa Eletrônica ou outra contratação. */
  numeroContratacao?: string;
  /** Nota de Crédito que disponibilizou o recurso para o empenho, ex.: 2026NC412370. */
  notaCredito?: string;
  /** Contrato associado, quando indicado na Nota de Empenho. */
  contrato?: string;
  classification?: string;
  revision?: number; // Revisão otimista do documento; legado sem campo equivale à revisão 0
  updatedAt?: string;
  updatedBy?: string;
  notaEmpenhoPdf?: EmpenhoPdfDocument;
  notaEmpenhoPdfVersions?: EmpenhoPdfDocument[];
}

export interface SupplierDirectoryEntry {
  cnpj: string;
  email: string;
}

export interface SupplierContact {
  id: string;
  legalName: string;
  cnpj: string;
  email: string;
  phone: string;
  whatsapp: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

export interface InvoiceItem {
  itemId: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  /** Material canônico que recebeu a entrada logística deste item. */
  warehouseMaterialId?: string;
  /** Histórico dos movimentos do ledger produzidos por este item de NF. */
  warehouseMovementIds?: string[];
}

export interface WarehouseInvoiceIntegrationState {
  schemaVersion: 'warehouse_invoice_link_v1';
  status: 'integrated';
  workspaceId: string;
  cutoffAt: string;
  revision: number;
  lastMovementIds: string[];
}

export interface Invoice {
  id: string;
  empenhoId: string;
  issueDate: string;
  items: InvoiceItem[];
  totalValue: number;
  supplier: string;
  supplierCnpj?: string; // CNPJ normalizado herdado do empenho
  recordKey?: string; // Chave interna do documento Firestore; id continua sendo o número exibido da NF
  fiscalSeries?: string;
  fiscalSeriesVerified?: boolean;
  fiscalUg?: string;
  fiscalFingerprint?: string;
  fiscalChannel?: 'manual' | 'import';
  fiscalDriveService?: true; // PDF reservado pelo fluxo servidor na pasta fiscal privada
  fiscalOrigin?: 'gmail' | 'chat';
  registeredAt?: string; // Data de cadastramento da nota fiscal
  termoEmissaoDate?: string; // Data de emissão do termo de recebimento
  comissaoDate?: string; // Data de envio para a comissão de recebimento
  ordenadorDate?: string; // Data de encaminhamento ao Ordenador de Despesas
  tesourariaDate?: string; // Data de envio para a tesouraria
  termoNumero?: number; // Número do termo de recebimento QR
  numeroNS?: string; // Número identificador do comprovante de liquidação (Nota de Sistema)
  nsUg?: string; // UG emitente da NS, normalizada em 6 dígitos; compõe a identidade canônica da NS
  spedNup?: string; // NUP opcional do processo digital no SPED, ex.: 64594.015046/2026-11
  localizacaoAtual?: 'APROVISIONAMENTO' | 'COMISSAO' | 'ORDENADOR_DESPESAS' | 'TESOURARIA'; // Localização operacional atual da NF; datas históricas são preservadas
  notaFiscalPdf?: InvoicePdfDocument;
  notaFiscalPdfVersions?: InvoicePdfDocument[];
  /** Espelho da Nota Fiscal: anexo opcional usado no consolidado de liquidação. */
  espelhoNotaFiscalPdf?: InvoicePdfDocument;
  espelhoNotaFiscalPdfVersions?: InvoicePdfDocument[];
  /** Certificado opcional de autenticidade da NF. A versão atual entra no consolidado. */
  certificadoAutenticidadePdf?: InvoicePdfDocument;
  certificadoAutenticidadePdfVersions?: InvoicePdfDocument[];
  /** Outros PDFs opcionais, em ordem de inclusão. Cada arquivo mantém identidade própria. */
  outrosDocumentosPdf?: InvoicePdfDocument[];
  /** Estado da fatia NF → estoque; ausente para NFs anteriores ao cutoff ou tenants sem o piloto. */
  warehouseIntegration?: WarehouseInvoiceIntegrationState;
}

export interface MembroComissao {
  postoGraduacao: string;
  nomeCompleto: string;
}

export type ComissaoVistoResponsavel = 'FISCAL_ADMINISTRATIVO' | 'ORDENADOR_DESPESAS';

export interface Comissao {
  id: string;
  mesReferencia: string; // 'YYYY-MM'
  boletimNumero: string;
  boletimData: string;
  presidente: MembroComissao;
  auxiliares: MembroComissao[]; // De zero a três auxiliares (registros legados continuam válidos)
  vistoResponsavel?: ComissaoVistoResponsavel; // Ausente em registros antigos = Fiscal Administrativo
  /** Cada alteração conserva a composição anterior para segundas vias dos TRs já emitidos. */
  historicoAlteracoes?: Array<{
    substituidaEm: string;
    substituidaPorUid: string;
    dados: {
      boletimNumero: string;
      boletimData: string;
      presidente: MembroComissao;
      auxiliares: MembroComissao[];
      vistoResponsavel?: ComissaoVistoResponsavel;
    };
  }>;
}

export type AlertType = 'INFORMATIVO' | 'CRÍTICO' | 'ATENÇÃO' | 'ESTOQUE ZERADO';
export type AlertStatus = 'NOVO' | 'LIDO' | 'RESOLVIDO' | 'ARQUIVADO';
export type AlertSource = 'EMPENHO' | 'NOTA_FISCAL' | 'SISTEMA';

export interface Alert {
  id: string;
  empenhoId?: string;
  type: AlertType;
  status?: AlertStatus;
  source?: AlertSource;
  title: string;
  subtitle: string;
  description: string;
  date: string;
  createdAt?: string;
  readAt?: string;
  resolvedAt?: string;
  archivedAt?: string;
}

export interface CronogramaEntregaColuna {
  id: string; // e.g. 'remessa_1', 'remessa_2'
  titulo: string; // e.g. '1ª Remessa', '2ª Remessa'
  dataPrevista: string; // 'YYYY-MM-DD'
  observacao?: string;
}

/** Materiais e quantidades congelados no momento do envio confirmado pelo Gmail. */
export interface CronogramaEmailMaterialSolicitado {
  itemId: string;
  nome: string;
  unidade: string;
  quantidade: number;
}

export interface CronogramaEmailRemessaEnviada {
  id: string;
  titulo: string;
  dataPrevista: string;
  materiais: CronogramaEmailMaterialSolicitado[];
}

export interface CronogramaEmailEnvio {
  /** Para registros anteriores ao acompanhamento, o retrato pode não existir. */
  fornecedor?: string;
  remessas?: CronogramaEmailRemessaEnviada[];
  enviadoEm: string;
  remetente: string;
  destinatario: string;
  assunto: string;
  messageId: string;
  fonteEmailFornecedor: 'local' | 'global' | 'manual';
}

export interface CronogramaEmpenho {
  id: string; // Usually matches the empenhoId
  empenhoId: string;
  dataCriacao: string;
  localEntrega?: string;
  horarioEntrega?: string;
  observacoes?: string;
  responsavelNome?: string;
  responsavelCargo?: string;
  colunasEntregas: CronogramaEntregaColuna[];
  distribuicao: {
    [itemId: string]: {
      [colunaId: string]: number;
    };
  };
  ultimoEnvioEmail?: CronogramaEmailEnvio;
  historicoEnviosEmail?: CronogramaEmailEnvio[];
}
