import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { checked, connect, JobError } from './drive.mjs';
import { run } from './job.mjs';

export async function openJournal(bucket, fetcher = fetch) {
  const token = await fetcher('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
    { headers: { 'Metadata-Flavor': 'Google' }, redirect: 'error' });
  checked(token.ok, 'IDENTIDADE_INDISPONIVEL');
  const { access_token } = await token.json();
  const headers = { Authorization: 'Bearer ' + access_token };
  const objects = '/storage/v1/b/' + encodeURIComponent(bucket) + '/o';
  async function read(key) {
    const r = await fetcher('https://storage.googleapis.com' + objects + '/' + encodeURIComponent(key) + '?alt=media', { headers });
    if (r.status === 404) return null;
    checked(r.ok, 'JORNAL_INDISPONIVEL');
    return r.json();
  }
  return { read, async reserve(key, record) {
    const url = 'https://storage.googleapis.com/upload' + objects + '?uploadType=media&ifGenerationMatch=0&name=' + encodeURIComponent(key);
    const r = await fetcher(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(record) });
    if (r.status === 412) {
      const winner = await read(key);
      checked(winner, 'RESERVA_INDISPONIVEL');
      return winner;
    }
    checked(r.ok, 'RESERVA_INDISPONIVEL');
    return record;
  } };
}

export function runtime({env=process.env,loadGrant=async()=>JSON.parse(await readFile('/secrets/prisma/grant.json','utf8')),openDrive=connect,journal=openJournal}={}) {
  // The packaged publisher is restricted to synthetic-only homologation. No fallback to operational data.
  return { enabled: env.PRISMA_DRIVE_HOMOLOG === '1', publicationOnly:true, async load() {
    const {pilotScope,validatePilotGrant,createSyntheticProducer}=await import('./pilot.mjs');
    pilotScope(env);
    let grant;
    try { grant=await loadGrant(); } catch { throw new JobError('CONSENTIMENTO_AUSENTE'); }
    const config=validatePilotGrant(grant,env);
    const producer=await createSyntheticProducer(config.scope);
    return { scope: config.scope, ...producer, drive: async()=>{
      const drive=await openDrive(config.oauth);
      checked(await drive.accountEmail()===config.accountEmail,'CONTA_DRIVE_DIVERGENTE');
      return drive;
    }, journal:await journal(config.journalBucket) };
  } };
}
export function service(deps = runtime(), clock = Date.now) {
  return createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/publish') {
      res.writeHead(404).end();
      return;
    }
    try {
      const result = await run(req.headers['x-cloudscheduler-scheduletime'], deps, clock());
      console.info(JSON.stringify(result));
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
    } catch (error) {
      const code = error instanceof JobError ? error.message : 'DEPENDENCIA_INDISPONIVEL';
      console.error(JSON.stringify({ status: 'FALHA', code }));
      res.writeHead(503).end(code);
    }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  service().listen(Number(process.env.PORT || 8080));
}
