import { createHash } from 'node:crypto';
import { checked } from './drive.mjs';

export const timezone = 'America/Sao_Paulo';
const local = new Intl.DateTimeFormat('sv-SE', {
  timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
});
export const hash = value => createHash('sha256').update(value).digest('hex');

// load() lê somente configuração de servidor. Cloud Run autentica o invocador antes do processo.
export async function run(scheduledAt, deps, now = Date.now()) {
  checked(deps.enabled === true, 'PILOTO_DESLIGADO');
  const when = Date.parse(scheduledAt);
  checked(Number.isFinite(when) && when <= now, 'HORARIO_INVALIDO');
  const [day, clock] = local.format(when).split(' ');
  checked(clock === '22:00:00', 'JANELA_INVALIDA');
  const { scope, authorize, produce, drive, journal } = await deps.load();
  const { founder, workspace, ug, output, input } = scope;
  checked([founder, workspace, ug, output].every(v => typeof v === 'string' && v.length) &&
    (deps.publicationOnly === true || (typeof input === 'string' && input.length && output !== input)) &&
    await authorize({ founder, workspace, ug }) === true, 'ESCOPO_NEGADO');
  const binding = hash(JSON.stringify([founder, workspace, ug]));
  const destination = await drive();
  await destination.folder(output, 'Consulta', binding);
  if (deps.publicationOnly !== true) await destination.folder(input, 'Entrada', binding);
  const override = scope.correction?.referenceDate === day ? scope.correction : undefined;
  const revision = override ? override.revision : 1;
  checked(!override || (Number.isSafeInteger(revision) && revision > 1 && typeof override.reason === 'string' &&
    override.reason.trim().length > 0), 'REVISAO_INVALIDA');
  const root = binding + '/' + day + '/r';
  if (override) checked(await journal.read(root + (revision - 1)), 'REVISAO_ANTERIOR_AUSENTE');
  const key = root + revision;
  let record = await journal.read(key);
  if (!record) {
    const { projection, manifest, canonicalContent } = await produce({ founder, workspace, ug, referenceDate: day, timezone, revision, revisionReason: override?.reason });
    checked(manifest?.status === 'complete' && manifest.workspace === workspace && manifest.ug === ug &&
      manifest.referenceDate === day && manifest.timezone === timezone && manifest.schemaVersion === 1 &&
      manifest.coverage && manifest.counts && manifest.readStartedAt && manifest.readFinishedAt &&
      manifest.generatedAt && manifest.asOf && projection != null, 'PROJECAO_INCOMPLETA');
    const content = canonicalContent === undefined ? JSON.stringify(projection) : canonicalContent;
    if (canonicalContent !== undefined) {
      checked(typeof content === 'string' && manifest.sha256 === hash(content), 'DIGEST_DIVERGENTE');
      const decoded = JSON.parse(content);
      checked(decoded.workspaceId === workspace && decoded.ug === ug && decoded.referenceDate === day &&
        decoded.revision === revision && decoded.timezone === timezone, 'PROJECAO_DIVERGENTE');
    }
    const [fileId, manifestId] = await destination.ids();
    const file = binding.slice(0, 12) + '-' + day + '-r' + revision + '.json';
    record = await journal.reserve(key, { output, fileId, manifestId, content,
      manifest: JSON.stringify({ ...manifest, revision, ...(override && { revisionReason: override.reason }), file, lastIntegral: file, fileId, lastCompleteFileId: fileId, sha256: hash(content) }) });
  }
  checked(record.output === output, 'DESTINO_ALTERADO');
  const prefix = binding.slice(0, 12) + '-' + day + '-r' + revision;
  await destination.put(record.fileId, output, prefix + '.json', record.content);
  await destination.put(record.manifestId, output, prefix + '-manifest.json', record.manifest);
  return { status: now - when > 15 * 60_000 ? 'PUBLICADO_COM_ATRASO' : 'PUBLICADO', referenceDate: day };
}
