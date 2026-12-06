// Dedicated synthetic source. The pilot must never open the operational Firestore.
import {readFile} from 'node:fs/promises';
import {createProjectionProducer} from './projection-adapter.mjs';
import {checked} from './drive.mjs';
export const PILOT_WORKSPACE='emprovex-drive-homolog';
export const PILOT_UG='000001';
export const PILOT_PROJECT='gen-lang-client-0982077967';
const safeId=/^[A-Za-z0-9_-]{1,200}$/;
export function pilotScope(env=process.env){
  checked(env.PRISMA_DRIVE_PILOT==='synthetic-only'&&
    env.PRISMA_WORKSPACE===PILOT_WORKSPACE&&env.PRISMA_UG===PILOT_UG&&
    typeof env.PRISMA_FUNDADOR_UID==='string'&&safeId.test(env.PRISMA_FUNDADOR_UID),
    'ESCOPO_PILOTO_INVALIDO');
  return {founder:env.PRISMA_FUNDADOR_UID,workspace:PILOT_WORKSPACE,ug:PILOT_UG};
}
export const validBucket=v=>typeof v==='string'&&/^emprovex-drive-homolog-[a-z0-9-]{3,38}$/.test(v);
export function validatePilotGrant(grant,env=process.env){
  const scope=pilotScope(env);
  checked(grant?.schemaVersion===1&&grant.source==='synthetic-only'&&
    Object.entries(scope).every(([k,v])=>grant.scope?.[k]===v)&&
    safeId.test(grant.scope?.output||'')&&!grant.scope.input&&!grant.scope.correction&&
    validBucket(grant.journalBucket)&&
    grant.journalBucket===env.PRISMA_PUBLISHER_JOURNAL_BUCKET&&
    typeof grant.accountEmail==='string'&&grant.accountEmail===env.PRISMA_DRIVE_ACCOUNT_EMAIL?.trim().toLowerCase()&&
    ['testing','production','internal'].includes(grant.oauthMode)&&
    ['client_id','client_secret','refresh_token'].every(k=>typeof grant.oauth?.[k]==='string'&&grant.oauth[k].length>0),
    'CONCESSAO_PILOTO_INVALIDA');
  return grant;
}
export async function createSyntheticProducer(scope){
  checked(scope?.workspace===PILOT_WORKSPACE&&scope.ug===PILOT_UG&&safeId.test(scope.founder),'ESCOPO_PILOTO_INVALIDO');
  const fixture=JSON.parse(await readFile(new URL('../../tests/consulta-drive/w01-v1.json',import.meta.url),'utf8'));
  const root='workspaces/'+PILOT_WORKSPACE+'/';
  const db={collection(path){
    const domain=path.startsWith(root)?path.slice(root.length):'';
    checked(Object.hasOwn(fixture,domain),'FONTE_PILOTO_INVALIDA');
    return {async get(){return {docs:Object.entries(fixture[domain]).map(([id,row])=>({id,ref:{path:path+'/'+id},data:()=>structuredClone(row)}))};}};
  }};
  return createProjectionProducer({db,readPolicy:async()=>({...scope,enabled:true})});
}
