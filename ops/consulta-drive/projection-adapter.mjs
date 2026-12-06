// Bridge W01 -> W02. No Google credentials or network in this adapter.
import { produceConsulta } from '../../lib/server/consulta-drive/projection.ts';
import { checked } from './drive.mjs';
import { timezone } from './job.mjs';

export function createProjectionProducer({ readPolicy, db, now }) {
  async function authorized(scope) {
    const policy = await readPolicy();
    return policy?.enabled === true && typeof scope.founder === 'string' && !!scope.founder &&
      policy.founder === scope.founder && policy.workspace === scope.workspace && policy.ug === scope.ug;
  }
  return {
    authorize: authorized,
    async produce(request) {
      checked(await authorized(request), 'ESCOPO_NEGADO');
      checked(request.timezone === timezone, 'FUSO_INVALIDO');
      const {workspace, ug, referenceDate, revision = 1, revisionReason} = request;
      const {content, manifest} = await produceConsulta(db,
        {enabled:true, workspaceId:workspace, ug},
        {workspaceId:workspace, ug, referenceDate, revision, revisionReason, previousIntegral:null}, now);
      const counts = Object.fromEntries(Object.entries(manifest.coverage).map(([key,value]) => [key,value.count]));
      return {
        projection: content === null ? null : JSON.parse(content),
        canonicalContent: content ?? undefined,
        manifest: {...manifest, workspace, counts, readStartedAt:manifest.startedAt,
          readFinishedAt:manifest.endedAt, asOf:{from:manifest.startedAt,to:manifest.endedAt}},
      };
    }
  };
}
