import { createHash } from 'node:crypto';
import type { Alert, CronogramaEmpenho, Empenho, Invoice } from '../../types';

const domains = ['empenhos', 'invoices', 'cronogramas', 'alerts', 'auditEvents'] as const;
type Domain = typeof domains[number];
type Row = Record<string, unknown>;
type Scope = { workspaceId: string; ug: string };
type Snapshot = { docs: readonly { id: string; ref: { path: string }; data(): Row }[] };
export interface ConsultaDatabase {
  collection(path: string): { get(): Promise<Snapshot> };
}
export interface ConsultaRequest extends Scope {
  referenceDate: string;
  revision: number;
  revisionReason?: string;
  previousIntegral: string | null;
}
export interface ConsultaPolicy extends Scope { enabled: boolean }

function object(value: unknown): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Registro inválido');
  return value as Row;
}
function select(data: Row, keys: readonly string[]) {
  const result: Row = {};
  for (const key of keys) {
    const value = data[key];
    if (value === undefined) continue;
    if (!(value === null || typeof value === 'string' || typeof value === 'number' && Number.isFinite(value)))
      throw Error('Campo operacional inválido');
    result[key] = value;
  }
  return result;
}
function entries(value: unknown, project: (row: Row) => Row) {
  if (!Array.isArray(value)) throw Error('Lista operacional inválida');
  return value.map(item => project(object(item)));
}
function shipment(row: Row) {
  return { ...select(row, ['messageId', 'enviadoEm']), ...(row.remessas === undefined ? {} : {
    remessas: entries(row.remessas, remessa => ({
      ...select(remessa, ['id','titulo','dataPrevista']),
      materiais: entries(remessa.materiais, item => select(item, ['itemId','nome','unidade','quantidade']))
    }))
  }) };
}
function distribution(value: unknown) {
  return Object.fromEntries(Object.entries(object(value)).map(([item, columns]) => [
    item, Object.fromEntries(Object.entries(object(columns)).map(([column, quantity]) => {
      if (typeof quantity !== 'number' || !Number.isFinite(quantity)) throw Error('Distribuição inválida');
      return [column, quantity];
    }))
  ]));
}
function project(domain: Domain, d: Row): Row | null {
  switch (domain) {
    case 'empenhos': return {
      ...select(d, ['id','supplier','supplierCnpj','date','status','revision','updatedAt','notaCredito','contrato'] satisfies (keyof Empenho)[]),
      items: d.items === undefined ? null : entries(d.items, i => ({
        ...select(i, ['id','name','unit','itemCompraNumber','warehouseMaterialId','quantity','received','unitPrice']),
        saldoQuantidade: typeof i.quantity === 'number' && typeof i.received === 'number' ? i.quantity-i.received : null
      }))
    };
    case 'invoices': return {
      ...select(d, ['id','empenhoId','supplier','supplierCnpj','issueDate','registeredAt','totalValue','localizacaoAtual',
        'termoNumero','termoEmissaoDate','comissaoDate','tesourariaDate','numeroNS','nsUg','spedNup'] satisfies (keyof Invoice)[]),
      items: d.items === undefined ? null : entries(d.items, i => select(i,['itemId','quantity','unitPrice','subtotal']))
    };
    case 'alerts': return select(d, ['id','empenhoId','type','status','source','title','subtitle','description',
      'date','createdAt','readAt','resolvedAt','archivedAt'] satisfies (keyof Alert)[]);
    case 'cronogramas': return {
      ...select(d, ['id','empenhoId','dataCriacao'] satisfies (keyof CronogramaEmpenho)[]),
      colunasEntregas: d.colunasEntregas === undefined ? null : entries(d.colunasEntregas, c => select(c,['id','titulo','dataPrevista'])),
      distribuicao: d.distribuicao === undefined ? null : distribution(d.distribuicao),
      ultimoEnvioEmail: d.ultimoEnvioEmail == null ? null : shipment(object(d.ultimoEnvioEmail)),
      historicoEnviosEmail: d.historicoEnviosEmail === undefined ? null : entries(d.historicoEnviosEmail, shipment)
    };
    case 'auditEvents': {
      if (!['invoice','invoice_batch','empenho','ns_lock'].includes(String(d.entityType))) return null;
      const timestamp = d.createdAt as {toDate?: () => Date} | undefined;
      return {...select(d,['operation','source','entityType','entityId']),
        createdAt: typeof timestamp?.toDate === 'function' ? timestamp.toDate().toISOString() : select(d,['createdAt']).createdAt ?? null};
    }
  }
}
// Canonical bytes are also the exact UTF-8 contents the publisher must upload.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    const row = object(value);
    return '{' + Object.keys(row).sort().map(k => JSON.stringify(k) + ':' + canonical(row[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}
export async function produceConsulta(db: ConsultaDatabase, policy: ConsultaPolicy, request: ConsultaRequest,
  now: () => Date = () => new Date()) {
  const { workspaceId, ug, referenceDate, revision } = request;
  if (policy.enabled !== true || workspaceId !== policy.workspaceId || ug !== policy.ug ||
      !/^[a-z0-9-]{2,48}$/.test(workspaceId) || !/^\d{6}$/.test(ug)) throw Error('Escopo de consulta não autorizado');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(referenceDate) || new Date(referenceDate).toISOString().slice(0,10) !== referenceDate ||
      !Number.isSafeInteger(revision) || revision < 1 || (revision > 1 && !request.revisionReason?.trim()))
    throw Error('Referência ou revisão inválida');
  const startedAt = now().toISOString();
  const records: Partial<Record<Domain, Row[]>> = {};
  const coverage: Partial<Record<Domain, {status: 'complete'|'unavailable'; count: number | null}>> = {};
  for (const domain of domains) {
    const path = 'workspaces/' + workspaceId + '/' + domain;
    try {
      const snapshot = await db.collection(path).get();
      const rows: Row[] = [];
      for (const doc of snapshot.docs) {
        const d = doc.data();
        if (doc.ref.path !== path + '/' + doc.id || doc.id.includes('/') ||
            d.workspaceId !== undefined && d.workspaceId !== workspaceId || d.ug !== undefined && d.ug !== ug)
          throw Error('Escopo divergente');
        const row = project(domain,d);
        if (row) rows.push({documentId: doc.id, ...row});
      }
      records[domain] = rows.sort((a,b) => String(a.documentId) < String(b.documentId) ? -1 : 1);
      coverage[domain] = {status:'complete',count:rows.length};
    } catch {
      coverage[domain] = {status:'unavailable',count:null};
    }
  }
  const endedAt = now().toISOString();
  const complete = domains.every(d => coverage[d]?.status === 'complete');
  const name = 'consulta-' + ug + '-' + referenceDate + '-r' + revision + '.json';
  const identity = {schemaVersion:1,workspaceId,ug,referenceDate,revision,timezone:'America/Sao_Paulo'};
  const content = complete ? canonical({...identity,records}) : null;
  return {content,manifest:{...identity,revisionReason:request.revisionReason ?? null,
    startedAt,endedAt,generatedAt:endedAt,coverage,status:complete ? 'complete' as const : 'incomplete' as const,
    file:complete ? name : null,lastIntegral:complete ? name : request.previousIntegral,
    sha256:content === null ? null : createHash('sha256').update(content,'utf8').digest('hex')}};
}
