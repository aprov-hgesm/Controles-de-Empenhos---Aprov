// Executar na integração ou em staging isolado com entrada.py (W03) e conciliacao.ts (W04).
// SQLite e decisões em memória são somente evidências sintéticas, não a persistência final.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { conciliar } from '../lib/consulta-drive/conciliacao.ts';
import { fiscalForComparison, projectPending } from '../features/consulta-drive/painel/contracts.ts';
import { panelRequest } from '../features/consulta-drive/painel/service.ts';

const founder = {uid:'ator-sintetico',workspace:'teste',ug:'ug-teste'};
const python = String.raw`
import base64, json, sqlite3, sys
from entrada import dv, sincronizar
config = dict(habilitado=True, workspace='teste', ug='ug-teste', fundador='ator-sintetico', destinatario='22222222000191')
actor = ('ator-sintetico','teste','ug-teste')
base = '4326011111111100019155001000000001100000001'
key = base + dv(base, [2+i%8 for i in reversed(range(43))])
xml = f'''<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe><infNFe Id="NFe{key}" versao="4.00"><ide><cUF>43</cUF><dhEmi>2026-01-01T08:00:00-03:00</dhEmi><mod>55</mod><serie>1</serie><nNF>1</nNF><tpEmis>1</tpEmis><tpAmb>2</tpAmb><cNF>00000001</cNF><cDV>{key[-1]}</cDV></ide><emit><CNPJ>11111111000191</CNPJ></emit><dest><CNPJ>22222222000191</CNPJ></dest><det><prod><cProd>A</cProd><xProd>Item teste</xProd><uCom>UN</uCom><qCom>1.0000</qCom><vUnCom>2.5000000000</vUnCom><vProd>2.50</vProd></prod></det><total><ICMSTot><vNF>2.50</vNF></ICMSTot></total><infAdic><infCpl>NE-ERRADA</infCpl></infAdic></infNFe></NFe><protNFe><infProt><chNFe>{key}</chNFe><cStat>100</cStat><tpAmb>2</tpAmb><nProt>100000000000001</nProt></infProt></protNFe></nfeProc>'''.encode()
file = dict(ref='xml-sintetico', tipo='application/xml', dados=xml)
def sync(files): return sincronizar(config, actor, lambda: files, sys.argv[1])
try:
    sincronizar(config, (actor[0], actor[1], 'outra'), lambda: (_ for _ in ()).throw(AssertionError('leitura indevida')), sys.argv[1])
    raise AssertionError('acesso indevido')
except PermissionError: pass
assert sync([file]) == ['XML recebido']
assert sync([file]) == ['XML recebido']
def snapshot():
    with sqlite3.connect(sys.argv[1]) as db:
        db.row_factory = sqlite3.Row
        rows = [dict(row) for row in db.execute('SELECT * FROM fila')]
        assert len(rows) == 1
        rows[0]['nota'] = json.loads(rows[0]['nota'])
        return dict(entry=rows[0], evidence=[dict(row) for row in db.execute('SELECT * FROM evidencias')])
first = snapshot()
assert sync([dict(file, dados=xml.replace(b'Item teste', b'Outro item'))]) == ['Conflito de conteúdo']
print(json.dumps(dict(first=first, conflict=snapshot(), xml=base64.b64encode(xml).decode())))
`;

test('XML W03 → fila única SQLite → motor W04 → painel W05 e decisões fail-closed', async () => {
  const dir=mkdtempSync(join(tmpdir(),'prisma-w05-'));
  try {
    const {first,conflict,xml}=JSON.parse(execFileSync('python3',['-B','-c',python,join(dir,'fila.sqlite')],{cwd:fileURLToPath(new URL('../ops/consulta_drive_entrada/',import.meta.url)),encoding:'utf8'}));
    const bytes=Buffer.from(xml,'base64');
    assert.equal(createHash('sha256').update(bytes).digest('hex'),first.entry.hash);
    const nota=fiscalForComparison(first.entry.nota);
    const ne={id:'NE-CERTA',supplierCnpj:nota.cnpj,status:'Ativo',revision:1,items:[{id:'item-a',name:'Item teste',unit:'UN',quantity:3,received:1,unitPrice:2.5}]};
    const wrong={...ne,id:'NE-ERRADA',items:[{...ne.items[0],unit:'CX'}]};
    const operational=JSON.stringify([ne,wrong]);
    const project=(snapshot,empenhos,revisao=1)=>projectPending(founder,snapshot.entry,snapshot.evidence,{...conciliar(fiscalForComparison(snapshot.entry.nota),empenhos),workspaceId:founder.workspace,ug:founder.ug,chave:snapshot.entry.nota.chave,hash:snapshot.entry.hash,pendenciaRevisao:revisao,lidoEm:new Date().toISOString()},{revisao});
    const unique=project(first,[ne,wrong]);
    assert.equal(unique.resultado,'unico');
    assert.equal(unique.candidatos.find(c=>c.situacao==='compativel').empenho,'NE-CERTA');
    assert.equal(unique.candidatos.find(c=>c.empenho==='NE-CERTA').saldo,'2');
    assert.equal(unique.candidatos.find(c=>c.empenho==='NE-ERRADA').situacao,'incompativel');
    assert.equal(project(first,[wrong]).resultado,'nenhum');
    assert.equal(project(first,[{...ne,revision:2,items:[{...ne.items[0],received:3}]}],2).resultado,'nenhum');
    assert.equal(project(first,[ne,{...ne,id:'NE-B'}]).resultado,'multiplos');
    assert.equal(conflict.entry.hash,first.entry.hash);
    assert.equal(project(conflict,[ne],2).resultado,'revisao');
    let current=unique;
    const source={async list(){return [structuredClone(current)];},async evidence(_,key,format){return key===current.chave&&format==='xml'?bytes:null;},async decide(_,key,rev,action,reason){if(key!==current.chave||rev!==current.revisao||current.estado==='rejeitada')return false; current={...current,revisao:rev+1,estado:action==='rejeitar'?'rejeitada':'revisão manual',justificativa:reason};return true;}};
    const call=(path='',body,who=founder)=>panelRequest(new Request('http://localhost/api/admin/consulta-drive'+path,body?{method:'POST',body:JSON.stringify(body)}:undefined),{enabled:true,allowed:founder,identify:async()=>who,source});
    assert.deepEqual(await (await call()).json(),JSON.parse(JSON.stringify([unique])));
    assert.equal((await call('',undefined,{...founder,ug:'outra'})).status,403);
    assert.equal((await call('',undefined,{...founder,uid:'outro'})).status,403);
    assert.deepEqual(Buffer.from(await (await call('?formato=xml&chave='+unique.chave)).arrayBuffer()),bytes);
    const decision={chave:unique.chave,revisao:1,motivo:'Conferência de teste',acao:'confirmar'};
    assert.deepEqual((await Promise.all([call('',decision),call('',decision)])).map(r=>r.status),[409,409]);
    current=project(conflict,[ne],2);
    decision.acao='revisar';
    assert.equal((await call('',decision)).status,409);
    decision.revisao=2;
    assert.deepEqual((await Promise.all([call('',decision),call('',decision)])).map(r=>r.status).sort(),[200,409]);
    assert.equal(JSON.stringify([ne,wrong]),operational);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
