export function stableStringify(value) {
  const normalize = (candidate) => {
    if (Array.isArray(candidate)) return candidate.map(normalize);
    if (candidate && typeof candidate === 'object') {
      return Object.fromEntries(
        Object.entries(candidate as Record<string, unknown>)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, item]) => [key, normalize(item)])
      );
    }
    return candidate;
  };
  return JSON.stringify(normalize(value));
}

export async function sha256Text(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export async function gzipText(value) {
  if (typeof CompressionStream === 'undefined') {
    return new Blob([value], { type: 'application/json' });
  }
  const stream = new Blob([value], { type: 'application/json' })
    .stream()
    .pipeThrough(new CompressionStream('gzip'));
  return new Blob([await new Response(stream).arrayBuffer()], { type: 'application/gzip' });
}

export async function blobToText(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const looksGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;

  if (!looksGzip) return new TextDecoder().decode(bytes);
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Este navegador não suporta descompactação gzip necessária para restaurar o backup.');
  }

  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}


export async function assembleBackupPayload({user,context,collectionNames,readCollection,readSettings,createdAt=new Date().toISOString(),format,schemaVersion}) {
 const entries=await Promise.all(collectionNames.map(async name=>[name,await readCollection(name)]));
 const settings=await readSettings();
 const collections=Object.fromEntries(entries);
 const collectionCounts=Object.fromEntries(entries.map(([name,docs])=>[name,docs.length]));
 const recordCount=Object.values(collections).reduce((total,docs)=>total+docs.length,0)+settings.length;
 return {format,schemaVersion,createdAt,appVersion:'commercial-readiness-v1',
 workspace:{id:context.workspaceId,ug:String(context.ug||''),accountEmail:context.email},
 createdBy:{uid:user.uid,email:user.email||context.email},collections,settings,
 statistics:{recordCount,collectionCounts,pdfBytesIncluded:false}};
}
export async function envelopeForPayload(payload){
 return {payload,integrity:{algorithm:'SHA-256',sha256:await sha256Text(stableStringify(payload))}};
}
