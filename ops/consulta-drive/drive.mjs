import { randomUUID,createHash } from 'node:crypto';
import {createDriveInbox} from './inbox-drive.mjs';

export const scope = 'https://www.googleapis.com/auth/drive.file';
const files = 'https://www.googleapis.com/drive/v3/files';
export class JobError extends Error {}

export function checked(condition, code) {
  if (!condition) throw new JobError(code);
}

export async function connect(secret, fetcher = fetch) {
  const { client_id, client_secret, refresh_token } = secret;
  checked(client_id && client_secret && refresh_token, 'CONSENTIMENTO_AUSENTE');
  const renewed = await fetcher('https://oauth2.googleapis.com/token', {
    method: 'POST', redirect: 'error',
    body: new URLSearchParams({ client_id, client_secret, refresh_token, grant_type: 'refresh_token' })
  });
  const grant = await renewed.json();
  checked(grant.error !== 'invalid_grant', 'CONSENTIMENTO_REVOGADO_OU_EXPIRADO');
  checked(renewed.ok && grant.access_token && grant.scope === scope, 'CONSENTIMENTO_INVALIDO');

  function request(url, options = {}) {
    return fetcher(url, { ...options, redirect: 'error', headers: {
      ...options.headers, Authorization: 'Bearer ' + grant.access_token
    } });
  }
  async function metadata(id) {
    const fields = 'id,name,mimeType,parents,trashed,ownedByMe,permissions(type,role),appProperties';
    const response = await request(files + '/' + encodeURIComponent(id) + '?fields=' + encodeURIComponent(fields));
    checked(response.ok, 'ARQUIVO_INACESSIVEL');
    return response.json();
  }
  function privateOwned(file) {
    return file.ownedByMe === true && file.trashed === false && file.permissions?.length === 1 &&
      file.permissions[0].type === 'user' && file.permissions[0].role === 'owner';
  }
  return {
    inbox(config) { return createDriveInbox(request, config); },
    async accountEmail() {
      const response = await request('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)');
      checked(response.ok, 'CONTA_DRIVE_INDISPONIVEL');
      const email = (await response.json()).user?.emailAddress;
      checked(typeof email === 'string' && email.includes('@'), 'CONTA_DRIVE_INDISPONIVEL');
      return email.trim().toLowerCase();
    },
    async createFolder(id, name, binding) {
      checked(['Consulta', 'Entrada', 'Concluídas', 'Pendentes'].includes(name), 'DESTINO_INVALIDO');
      const r = await request(files, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, name, mimeType: 'application/vnd.google-apps.folder', appProperties: { prismaBinding: binding } }) });
      checked(r.ok || r.status === 409, 'CRIACAO_PASTA_FALHOU');
      await this.folder(id, name, binding);
    },
    async readSelectedInput(id, input, binding, maxBytes) {
      await this.folder(input, 'Entrada', binding);
      const item = await metadata(id);
      checked(item.trashed === false && item.parents?.length === 1 && item.parents[0] === input &&
        !item.mimeType.startsWith('application/vnd.google-apps.') && Number.isSafeInteger(maxBytes) &&
        maxBytes > 0 && maxBytes <= 32 * 1024 * 1024, 'ENTRADA_INVALIDA');
      const r = await request(files + '/' + encodeURIComponent(id) + '?alt=media', { headers: { Range: 'bytes=0-' + maxBytes } });
      checked(r.ok && r.body, 'ENTRADA_INACESSIVEL');
      const chunks = [];
      let size = 0;
      for await (const chunk of r.body) {
        size += chunk.length;
        checked(size <= maxBytes, 'ENTRADA_EXCESSIVA');
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    },
    async folder(id, name, binding) {
      const folder = await metadata(id);
      checked(privateOwned(folder) && folder.id === id && folder.name === name &&
        folder.mimeType === 'application/vnd.google-apps.folder' &&
        folder.appProperties?.prismaBinding === binding, 'DESTINO_INVALIDO');
    },
    async ids() {
      const response = await request(files + '/generateIds?count=2&space=drive');
      checked(response.ok, 'RESERVA_IDS_FALHOU');
      const { ids } = await response.json();
      checked(ids?.length === 2 && ids.every(id => typeof id === 'string' && id) && ids[0] !== ids[1], 'IDS_INVALIDOS');
      return ids;
    },
    async readVerified(id,folder,name,digest) {
      const fields='id,name,mimeType,parents,trashed,ownedByMe,permissions(type,role)';
      const response=await request(files+'/'+encodeURIComponent(id)+'?fields='+encodeURIComponent(fields));
      if(response.status===404)return null;
      checked(response.ok,'ARQUIVO_INACESSIVEL');
      const file=await response.json();
      checked(privateOwned(file)&&file.id===id&&file.mimeType==='application/json'&&file.parents?.length===1&&file.parents[0]===folder&&file.name===name,'ARQUIVO_DIVERGENTE');
      const read=await request(files+'/'+encodeURIComponent(id)+'?alt=media');
      checked(read.ok&&read.body,'RELEITURA_DIVERGENTE');
      let size=0;const chunks=[];
      for await(const chunk of read.body){size+=chunk.length;checked(size<=16*1024*1024,'LIMITE_PROJECAO');chunks.push(chunk);}
      const bytes=Buffer.concat(chunks);
      checked(createHash('sha256').update(bytes).digest('hex')===digest,'DIGEST_DIVERGENTE');
      return bytes.toString('utf8');
    },
    async put(id, folder, name, content) {
      const boundary = randomUUID();
      const meta = JSON.stringify({ id, name, parents: [folder], mimeType: 'application/json' });
      const body = ['--' + boundary, 'Content-Type: application/json', '', meta, '--' + boundary,
        'Content-Type: application/json', '', content, '--' + boundary + '--', ''].join('\r\n');
      const uploaded = await request('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
        method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body
      });
      checked(uploaded.ok || uploaded.status === 409, 'PUBLICACAO_FALHOU');
      const stored = await metadata(id);
      checked(privateOwned(stored) && stored.parents?.length === 1 && stored.parents[0] === folder &&
        stored.name === name, 'ARQUIVO_DIVERGENTE');
      const read = await request(files + '/' + encodeURIComponent(id) + '?alt=media');
      checked(read.ok && Buffer.from(await read.arrayBuffer()).equals(Buffer.from(content)), 'RELEITURA_DIVERGENTE');
    }
  };
}
