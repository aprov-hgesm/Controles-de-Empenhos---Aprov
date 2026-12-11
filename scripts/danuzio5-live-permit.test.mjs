import {test} from 'node:test';
import assert from 'node:assert/strict';
import {authorizedLiveManifest,intakeManifestDigest,readLivePermit} from '../lib/server/consulta-drive/liveIntakePermit.mjs';
const now=Date.parse('2026-12-11T18:00:00Z');
const scope={workspace:'workspace-teste',ug:'123456'};
const request={version:1,id:'permit-unit-test',...scope,origem:'gmail',operacao:'confirmar-entrada-fiscal',
 parametros:{fileId:'original-pdf',sha256:'a'.repeat(64),empenho:'2026NE123',notaPreparada:{versao:2,total:'1.23'}}};
const permit={packageId:'private-package',manifestSha256:intakeManifestDigest(request),definitiveFileId:'final-pdf',expiresAt:new Date(now+20_000).toISOString()};
test('only trusted, live, one-package permits are admitted',()=>{
 assert.deepEqual(readLivePermit(permit,now),permit);
 for(const unset of [undefined,{...permit,expiresAt:new Date(now).toISOString()},{...permit,expiresAt:new Date(now+86_400_001).toISOString()},{...permit,workspace:scope.workspace},{...permit,definitiveFileId:'../other'}])
  assert.equal(readLivePermit(unset,now),null);
});
test('manifest binding pins operation, UG, PDF, fiscal evidence and NE',()=>{
 assert.deepEqual(authorizedLiveManifest(request,permit,scope),request);
 assert.equal(intakeManifestDigest(Object.fromEntries(Object.entries(request).reverse())),permit.manifestSha256);
 for(const altered of [
  {...request,operacao:'simular-entrada-fiscal'},
  {...request,ug:'654321'},
  {...request,parametros:{...request.parametros,empenho:'2026NE456'}},
  {...request,parametros:{...request.parametros,fileId:permit.definitiveFileId}},
  {...request,parametros:{...request.parametros,notaPreparada:{...request.parametros.notaPreparada,total:'9.99'}}}
 ])assert.equal(authorizedLiveManifest(altered,permit,scope),null);
});
