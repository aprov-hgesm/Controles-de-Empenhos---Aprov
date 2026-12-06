// No Firebase dependency: copies a previously validated binary Drive file.
const FIELDS = 'id,name,mimeType,parents,trashed,ownedByMe,driveId,appProperties,capabilities(canAddChildren)';
const folderMime = 'application/vnd.google-apps.folder';
const pendingType = 'workspace-backup-copy-pending';
const verifiedType = 'workspace-backup-copy';
export const COPY_ID_PROPERTY = 'emprovexConsultCopyId';

function id(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{6,200}$/.test(value)) {
    throw new Error('Identificador do Drive inválido.');
  }
  return value;
}
const filePath = (value) => 'files/' + encodeURIComponent(id(value));
const metadataPath = (value) => filePath(value) + '?fields=' + encodeURIComponent(FIELDS);
const json = (value) => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
const sameParent = (file, parent) => Array.isArray(file.parents) && file.parents.length === 1 && file.parents[0] === parent;

async function privatePermissions(request, fileId) {
  let pageToken = '';
  do {
    const params = new URLSearchParams({ fields: 'nextPageToken,permissions(type,role,deleted)', pageSize: '100' });
    if (pageToken) params.set('pageToken', pageToken);
    const data = await (await request(filePath(fileId) + '/permissions?' + params)).json();
    if (!Array.isArray(data.permissions) || data.permissions.some(p => !p.deleted && p.type !== 'user')) {
      throw new Error('Destino não é privado: compartilhamento amplo ou não verificável.');
    }
    pageToken = data.nextPageToken || '';
  } while (pageToken);
}
async function privateDestination(request, folderId) {
  const folder = await (await request(metadataPath(folderId))).json();
  if (folder.id !== folderId || folder.name !== 'Consolidado de Dados' || folder.mimeType !== folderMime
    || folder.trashed !== false || folder.ownedByMe !== true || folder.driveId || folder.capabilities?.canAddChildren !== true) {
    throw new Error('Pasta privada Consolidado de Dados inválida ou não autorizada.');
  }
  await privatePermissions(request, folderId);
}
async function readMetadata(request, fileId) {
  const response = await request(metadataPath(fileId), {}, [404]);
  return response.status === 404 ? null : response.json();
}
async function digest(request, fileId) {
  const bytes = await (await request(filePath(fileId) + '?alt=media')).arrayBuffer();
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return { size: bytes.byteLength, sha256: Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2,'0')).join('') };
}
export async function reserveBackupCopyId(request) {
  const result = await (await request('files/generateIds?count=1&space=drive&type=files')).json();
  return id(result.ids?.[0]);
}
function assertCopy(copy, sourceId, copyId, folderId, workspaceId) {
  if (!copy || copy.id !== copyId || copy.trashed !== false || copy.ownedByMe !== true || copy.driveId
    || !sameParent(copy, folderId) || copy.appProperties?.ownerApp !== 'EMPROVEX'
    || copy.appProperties?.emprovexWorkspaceId !== workspaceId
    || copy.appProperties?.emprovexOriginalBackupId !== sourceId
    || ![pendingType, verifiedType].includes(copy.appProperties?.emprovexFileType)) {
    throw new Error('Identidade da cópia não corresponde ao backup; nenhuma alteração realizada.');
  }
}
export async function copyValidatedBackup({ request, sourceId, folderId, backupsFolderId, workspaceId }) {
  id(sourceId); id(folderId); id(backupsFolderId);
  if (folderId === backupsFolderId) throw new Error('O destino precisa ser separado de Backups.');
  const source = await readMetadata(request, sourceId);
  if (!source || source.id !== sourceId || source.trashed !== false || source.ownedByMe !== true || source.driveId
    || !sameParent(source, backupsFolderId) || source.appProperties?.ownerApp !== 'EMPROVEX'
    || source.appProperties?.emprovexWorkspaceId !== workspaceId
    || source.appProperties?.emprovexFileType !== 'workspace-backup'
    || !['application/json','application/gzip'].includes(source.mimeType)) {
    throw new Error('O arquivo não é um backup operacional autorizado.');
  }
  const copyId = id(source.appProperties[COPY_ID_PROPERTY]);
  if ([sourceId,folderId,backupsFolderId].includes(copyId)) throw new Error('Reserva de cópia inválida.');
  await privateDestination(request, folderId);
  const original = await digest(request, sourceId);
  let copy = await readMetadata(request, copyId);
  if (!copy) {
    const appProperties = { ownerApp:'EMPROVEX', emprovexWorkspaceId:workspaceId,
      emprovexFileType:pendingType, emprovexOriginalBackupId:sourceId };
    const response = await request(filePath(sourceId) + '/copy?ignoreDefaultVisibility=true&fields=' + encodeURIComponent(FIELDS), {
      method:'POST', ...json({ id:copyId, name:'.pendente-' + source.name, parents:[folderId], appProperties })
    }, [409]);
    copy = response.status === 409 ? await readMetadata(request, copyId) : await response.json();
  }
  assertCopy(copy, sourceId, copyId, folderId, workspaceId);
  await privatePermissions(request, copyId);
  const copied = await digest(request, copyId);
  if (original.sha256 !== copied.sha256 || original.size !== copied.size) {
    throw new Error('SHA-256 dos arquivos diverge; a cópia não foi publicada.');
  }
  // Recheck destination immediately before marking a pending file as published.
  await privateDestination(request, folderId);
  if (copy.appProperties.emprovexFileType === pendingType) {
    const finalized = await (await request(metadataPath(copyId), {
      method:'PATCH', ...json({ name:source.name, appProperties:{
        ...copy.appProperties, emprovexFileType:verifiedType, emprovexBinarySha256:original.sha256
      } })
    })).json();
    assertCopy(finalized, sourceId, copyId, folderId, workspaceId);
    if (finalized.appProperties.emprovexFileType !== verifiedType || finalized.name !== source.name) {
      throw new Error('Não foi possível confirmar a publicação da cópia.');
    }
  }
  return { sourceId, copyId, sha256:original.sha256, size:original.size };
}
