// Immutable metadata only. Firestore's createDocument is atomic by document ID;
// never overwrite or delete a reservation, even if the Drive reply was lost.
import { createHash } from 'node:crypto';
export const validDriveId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{6,200}$/.test(value);
export const validDigest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
export async function claimBackupCopyReservation({ request, collectionUrl, sourceId, sha256, candidateId, uid, folderId, workspaceId }) {
  if (!validDriveId(sourceId) || !validDigest(sha256) || !validDriveId(folderId)
    || (candidateId !== undefined && (!validDriveId(candidateId) || [sourceId,folderId].includes(candidateId)))) throw new Error('INVALID_RESERVATION');
  const key = createHash('sha256').update(workspaceId+'\0'+sourceId).digest('hex');
  const docUrl = collectionUrl+'/'+key;
  const expected = { sourceId, sha256, uid, folderId, workspaceId };
  function decode(doc) {
    const f = doc?.fields;
    if (!f || Object.entries(expected).some(([k,v]) => f[k]?.stringValue !== v)
      || !validDriveId(f.copyId?.stringValue) || [sourceId,folderId].includes(f.copyId.stringValue)) throw new Error('RESERVATION_MISMATCH');
    return f.copyId.stringValue;
  }
  const existing = await request(docUrl,{method:'GET'});
  if (existing.ok) return decode(await existing.json());
  if (existing.status !== 404) throw new Error('RESERVATION_UNAVAILABLE');
  if (candidateId === undefined) return null;
  const fields = Object.fromEntries(Object.entries({...expected,copyId:candidateId}).map(([k,v])=>[k,{stringValue:v}]));
  const created = await request(collectionUrl+'?documentId='+key,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({fields})
  });
  if (created.ok) {
    const result = decode(await created.json());
    if (result !== candidateId) throw new Error('RESERVATION_MISMATCH');
    return result;
  }
  if (created.status !== 409) throw new Error('RESERVATION_UNAVAILABLE');
  // Another session won. Strongly consistent GET, never replace its choice.
  const winner = await request(docUrl,{method:'GET'});
  if (!winner.ok) throw new Error('RESERVATION_UNAVAILABLE');
  return decode(await winner.json());
}
