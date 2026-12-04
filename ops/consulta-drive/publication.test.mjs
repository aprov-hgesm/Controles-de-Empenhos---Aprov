import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { service, openJournal } from './server.mjs';
import { begin, finish } from './consent.mjs';
import { connect, scope as driveScope } from './drive.mjs';
import { hash } from './job.mjs';

const when = '2026-12-05T01:00:00Z';
async function setup(t) {
  const scope = { founder: 'founder-test', workspace: 'ws-test', ug: 'ug-test', input: 'input-test', output: 'output-test' };
  const state = { allow: true, status: 'complete', fail: false, revoked: false, seq: 0, records: new Map(), files: new Map(), puts: [] };
  const deps = { enabled: true, async load() { return {
    scope, authorize: async s => state.allow && s.founder === scope.founder,
    produce: async s => ({ projection: ['sintético'], manifest: { ...s, status: state.status, schemaVersion: 1,
      counts: { rows: 1 }, coverage: { rows: 'complete' }, readStartedAt: when, readFinishedAt: when, asOf: when, generatedAt: when } }),
    journal: { read: k => state.records.get(k), reserve(k, r) {
      if (!state.records.has(k)) state.records.set(k, r);
      return state.records.get(k);
    } },
    drive: async () => {
      if (state.revoked) return connect({ client_id: 'c', client_secret: 's', refresh_token: 'r' },
        async () => Response.json({ error: 'invalid_grant' }, { status: 400 }));
      return { folder: async (id, name) => assert.equal(id, name === 'Entrada' ? scope.input : scope.output),
        ids: () => ['data' + ++state.seq, 'manifest' + state.seq],
        async put(id, folder, name, bytes) {
          if (state.fail && name.endsWith('-manifest.json')) throw Error();
          assert.equal(folder, scope.output);
          if (state.files.has(id)) assert.equal(state.files.get(id), bytes);
          state.files.set(id, bytes);
          state.puts.push(name);
        } };
    }
  }; } };
  const server = service(deps, () => Date.parse(when) + 3600000);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return { state, deps, post: (date = when) => fetch('http://127.0.0.1:' + server.address().port + '/publish', {
    method: 'POST', headers: { 'x-cloudscheduler-scheduletime': date } }) };
}

test('POST retoma falha antes do manifesto, concorre sem duplicar e identifica atraso', async t => {
  const { state, post } = await setup(t);
  state.fail = true;
  assert.equal((await post()).status, 503);
  assert.equal(state.files.size, 1);
  state.fail = false;
  const responses = await Promise.all([post(), post()]);
  for (const r of responses) assert.deepEqual(await r.json(), { status: 'PUBLICADO_COM_ATRASO', referenceDate: '2026-12-04' });
  assert.equal(state.files.size, 2);
  assert.equal(state.records.size, 1);
  const manifest = JSON.parse(state.files.get('manifest1'));
  assert.equal(manifest.sha256, hash(state.files.get(manifest.fileId)));
  assert.ok(state.puts.at(-1).endsWith('-manifest.json'));
});
test('POST bloqueia escopo, flag, projeção parcial, horário e revogação', async t => {
  const { state, deps, post } = await setup(t);
  deps.enabled = false;
  assert.equal(await (await post()).text(), 'PILOTO_DESLIGADO');
  deps.enabled = true;
  assert.equal(await (await post('2026-12-04T22:00:00Z')).text(), 'JANELA_INVALIDA');
  state.allow = false;
  assert.equal(await (await post()).text(), 'ESCOPO_NEGADO');
  state.allow = true;
  state.status = 'partial';
  assert.equal(await (await post()).text(), 'PROJECAO_INCOMPLETA');
  state.revoked = true;
  assert.equal(await (await post()).text(), 'CONSENTIMENTO_REVOGADO_OU_EXPIRADO');
  assert.equal(state.files.size, 0);
});
test('reserva concorrente GCS relê a geração vencedora', async () => {
  let winner;
  const fetcher = async (url, opts) => {
    if (url.startsWith('http:')) return Response.json({ access_token: 'synthetic' });
    if (opts.method === 'POST') {
      assert.equal(new URL(url).searchParams.get('ifGenerationMatch'), '0');
      if (winner) return new Response(null, { status: 412 });
      winner = JSON.parse(opts.body);
    }
    return Response.json(winner);
  };
  const journal = await openJournal('test', fetcher);
  const results = await Promise.all([journal.reserve('key', { n: 1 }), journal.reserve('key', { n: 2 })]);
  assert.deepEqual(results, [{ n: 1 }, { n: 1 }]);
});
test('consentimento offline limitado, transação vinculada e segredo somente no servidor', async () => {
  const session = { uid: 'synthetic' };
  const cfg = { founder: session.uid, enabled: true, workspace: 'ws', ug: 'ug', authorize: async () => true,
    clientId: 'c', clientSecret: 's', redirectUri: 'https://example.invalid/callback' };
  const { url, transaction } = await begin(session, cfg);
  const params = new URL(url).searchParams;
  assert.equal(params.get('scope'), driveScope);
  assert.equal(params.get('access_type'), 'offline');
  let secret;
  const exchange = async () => Response.json({ scope: driveScope, refresh_token: 'synthetic' });
  await finish(session, cfg, transaction.state, 'code', async () => transaction, s => { secret = s; }, exchange);
  assert.equal(secret.refresh_token, 'synthetic');
  await assert.rejects(finish(session, cfg, 'wrong', 'code', async () => transaction, assert.fail, exchange));
  await assert.rejects(begin({ uid: 'other' }, cfg));
});

test('Drive verifica destino privado, conflito de ID, bytes e ingresso selecionado', async () => {
  let publicFolder = false;
  let content = '{}';
  let externalParent = 'in';
  const fetcher = async (url, options) => {
    if (url.includes('oauth2')) return Response.json({ access_token: 'test', scope: driveScope });
    assert.equal(options.headers.Authorization, 'Bearer test');
    if (url.includes('/upload/')) {
      assert.match(options.body, /"parents":\["out"\]/);
      return new Response(null, { status: 409 });
    }
    if (url.endsWith('alt=media')) return new Response(content);
    const id = new URL(url).pathname.split('/').at(-1);
    const permissions = [{ type: 'user', role: 'owner' }];
    if (publicFolder) permissions.push({ type: 'anyone', role: 'reader' });
    if (id === 'in') return Response.json({ id, name: 'Entrada', mimeType: 'application/vnd.google-apps.folder',
      ownedByMe: true, trashed: false, permissions, appProperties: { prismaBinding: 'binding' } });
    return Response.json({ id, name: 'synthetic.json', parents: [id === 'external' ? externalParent : 'out'],
      mimeType: 'application/json', ownedByMe: true, trashed: false, permissions });
  };
  const drive = await connect({ client_id: 'c', client_secret: 's', refresh_token: 'r' }, fetcher);
  await drive.put('file', 'out', 'synthetic.json', '{}');
  content = 'divergente';
  await assert.rejects(drive.put('file', 'out', 'synthetic.json', '{}'), /RELEITURA/);
  assert.equal((await drive.readSelectedInput('external', 'in', 'binding', 20)).toString(), content);
  await assert.rejects(drive.readSelectedInput('external', 'in', 'binding', 2), /EXCESSIVA/);
  externalParent = 'other';
  await assert.rejects(drive.readSelectedInput('external', 'in', 'binding', 20), /ENTRADA_INVALIDA/);
  publicFolder = true;
  await assert.rejects(drive.folder('in', 'Entrada', 'binding'), /DESTINO_INVALIDO/);
});
