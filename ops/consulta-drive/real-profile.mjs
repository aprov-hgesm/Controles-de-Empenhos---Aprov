import {checked} from './drive.mjs';
import {enabled,WORKSPACE,UG,SOURCE,CONSENT,PROJECT} from '../../lib/server/consulta-drive/realContract.mjs';
const validBucket=v=>typeof v==='string'&&/^emprovex-drive-aprov-[a-z0-9-]{3,42}$/.test(v);
export const realProfile={
 source:SOURCE,service:CONSENT,grantSecret:'projects/'+PROJECT+'/secrets/emprovex-drive-aprov-grant',validBucket,
 scope(env){
  checked(enabled(env),'ESCOPO_PILOTO_INVALIDO');
  return {founder:env.PRISMA_FUNDADOR_UID,workspace:WORKSPACE,ug:UG};
 },
 validateGrant(grant,env){
  const scope=this.scope(env);
  checked(grant?.schemaVersion===1&&grant.source===SOURCE&&Object.entries(scope).every(([k,v])=>grant.scope?.[k]===v)&&
    typeof grant.scope?.output==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(grant.scope.output)&&!grant.scope.input&&!grant.scope.correction&&
    validBucket(grant.journalBucket)&&grant.journalBucket===env.PRISMA_PUBLISHER_JOURNAL_BUCKET&&
    typeof grant.accountEmail==='string'&&grant.accountEmail===env.PRISMA_DRIVE_ACCOUNT_EMAIL?.trim().toLowerCase()&&
    ['testing','production','internal'].includes(grant.oauthMode)&&['client_id','client_secret','refresh_token'].every(k=>typeof grant.oauth?.[k]==='string'&&grant.oauth[k].length>0),
    'CONCESSAO_PILOTO_INVALIDA');
  return grant;
 }
};
