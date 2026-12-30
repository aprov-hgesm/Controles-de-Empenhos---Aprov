import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const types = read('lib/types.ts');
const actions = read('features/notas-fiscais/hooks/useNotasFiscaisActions.ts');
const view = read('features/notas-fiscais/components/NotasFiscaisView.tsx');
const registry = read('features/notas-fiscais/components/CommissionRegistry.tsx');
const workspace = read('features/operational/components/OperationalWorkspace.tsx');
const documents = read('features/relatorios/hooks/useDocumentActions.ts');
const firebase = read('lib/firebaseSync.ts');

test('identidade institucional é obtida do workspace atual, não de HGeSM fixo', () => {
  assert.doesNotMatch(view, /HGeSM/);
  assert.match(workspace, /organizationShortName: workspaceContext\.status === 'sector'/);
  assert.match(registry, /da \{organizationShortName\}/);
  assert.match(registry, /na \{organizationShortName\}/);
});

test('contrato legado da comissão é compatível com zero a três auxiliares e visto ausente', () => {
  assert.match(types, /auxiliares: MembroComissao\[\]/);
  assert.match(types, /vistoResponsavel\?: ComissaoVistoResponsavel/);
  assert.match(actions, /\.filter\(\(auxiliar\) => auxiliar\.nomeCompleto\.length > 0\)/);
  assert.doesNotMatch(actions, /!comissaoAux1Nome\s*\|\|\s*!comissaoAux2Nome/);
});

test('edição atualiza a mesma ID sem duplicar o mês e preserva dados se falhar', () => {
  assert.match(actions, /id: editing\?\.id \|\|/);
  assert.match(actions, /commission\.id !== editing\?\.id && commission\.mesReferencia === comissaoMes/);
  assert.match(actions, /await saveComissao\(user\.uid, newComissao\)/);
  assert.match(actions, /current\.map\(\(commission\) => commission\.id === editing\.id/);
  assert.match(firebase, /operationalDocRef\(scope, 'comissoes', comissao\.id\)/);
  assert.match(registry, /startComissaoEditing\(com\)/);
  assert.match(registry, /Cancelar edição/);
});

test('visto é selecionável e o legado usa Fiscal Administrativo', () => {
  assert.match(registry, /<option value="FISCAL_ADMINISTRATIVO">Fiscal Administrativo<\/option>/);
  assert.match(registry, /<option value="ORDENADOR_DESPESAS">Ordenador de Despesas<\/option>/);
  assert.match(documents, /matchingComissao\.vistoResponsavel === 'ORDENADOR_DESPESAS'/);
  assert.match(documents, /'Visto do FISCAL ADMINISTRATIVO'/);
});

test('PDF e histórico omitem auxiliares vazios, mantendo as três assinaturas do legado', () => {
  assert.match(documents, /\.filter\(\(aux\) => aux\?\.nomeCompleto\?\.trim\(\)\)/);
  assert.match(documents, /\.slice\(0, 3\)/);
  assert.doesNotMatch(documents, /const aux3 = matchingComissao\.auxiliares\[2\]/);
  assert.match(registry, /\(com\.auxiliares \|\| \[\]\)\.filter/);
});

test('substituições preservam a composição e o visto de TRs antigos', () => {
  assert.match(types, /historicoAlteracoes\?: Array/);
  assert.match(actions, /historicoAlteracoes: \[/);
  assert.match(actions, /substituidaEm: new Date\(\)\.toISOString\(\)/);
  assert.match(actions, /editing\.mesReferencia !== comissaoMes/);
  assert.match(documents, /const archivedVersion = currentComissao\?\.historicoAlteracoes\?\.find/);
  assert.match(documents, /validTermoReferenceDate\.getTime\(\) < replacedAt/);
  assert.match(documents, /archivedVersion\.dados\.vistoResponsavel \|\| 'FISCAL_ADMINISTRATIVO'/);
  assert.match(registry, /disabled=\{!!editingComissaoId\}/);
});

// Exercise the isolated pilot invariants in the existing commission CI gate.
import './receipt-pilot-domain.test.mjs';

import './receipt-pilot-whatsapp-otp.test.mjs';

import './receipt-pilot-passkey.test.mjs';

test('Acompanhar NFs: snapshot autorizado OD, remessa e filtros documentais; Cadastrar permanece idêntico ao HEAD 600cf70',()=>{
 const extract=(from,to)=>view.slice(view.indexOf(from),view.indexOf(to));
 const digest=s=>createHash('sha256').update(s).digest('hex');
 assert.equal(digest(extract('              {/* Sub-Tab 1:','              {/* Sub-Tab 2:')),'2e96160d9dd9f616956e86fbb0fda3c12ba5093422ad75c0c29b4683e756f1d9');
 assert.equal(digest(extract('              {/* Sub-Tab 2:','              {/* Sub-Tab 3:')),'6e09914814cf4ad6f67210c0a0c061c254224a6712f33afb7c53a206b96498b1');
 assert.match(view,/!commissionMigrated && nfSubTab === 'comissao'/);
 assert.match(workspace,/commissionMigrated=\{receiptsEnabled\}/);
 assert.match(workspace,/commissionRegistry=\{<CommissionRegistry/);
 assert.match(registry,/await handleSaveComissao/);
});
import './receipt-pilot-lot-members.test.mjs';

import './receipt-pilot-release.test.mjs';

import './receipt-pilot-simplified-flow.test.mjs';

import './invoice-od-flow.test.mjs';
import './invoice-document-filter.test.mjs';

import './receipt-pilot-real-documents.test.mjs';

import './receipt-pilot-mobile-release.test.mjs';

import './receipt-pilot-pdf-layout.test.mjs';

import './receipt-pilot-signer-ui.test.mjs';

import './receipt-pilot-invoice-card.test.mjs';

import './receipt-pilot-google-concordance.test.mjs';
import './receipt-pilot-designations.test.mjs';

import "./receipt-pilot-designation-presentation.test.mjs";

import "./receipt-pilot-declaration-speed.test.mjs";

import "./receipt-pilot-backup-progress.test.mjs";

import "./receipt-pilot-institutional.test.mjs";

import "./receipt-pilot-gov-direct.test.mjs";
