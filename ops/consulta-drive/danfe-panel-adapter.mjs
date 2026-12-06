// W00: fonte persistente de homologação. O endpoint operacional permanece fail-closed.
import { conciliar } from '../../lib/consulta-drive/conciliacao.ts';
import { extractDanfe } from './danfe-extract.mjs';
export function ingestPdf(store,actor,scope,bytes,origin,xml){
  const extracted=extractDanfe(bytes);
  return {...store.ingest(actor,scope,{bytes,origin,metadata:extracted.metadata,xml}),extraction:extracted.method};
}
const str=v=>v===undefined||v===null?'':String(v);
const price=(item)=>typeof item.price==='number'?String(item.price/100):str(item.price);
export function persistentDanfePanel(store,readEmpenhos){
  return {
    async list(scope){
      const snapshot=store.inspect(scope.uid,scope);
      const empenhos=await readEmpenhos(scope);
      return snapshot.queue.map(row=>{
        const m=JSON.parse(row.metadata);
        const itens=(m.itens||[]).map(i=>({descricao:str(i.description),unidade:str(i.unit),quantidade:str(i.quantity),preco:price(i)}));
        const result=conciliar({cnpj:str(m.emitente),linhas:itens.map(i=>({descricao:i.descricao,unidade:i.unidade,quantidade:i.quantidade,precoUnitario:i.preco}))},empenhos);
        const evidence=snapshot.evidence.filter(e=>e.queue_id===row.id);
        const conflicts=[...(m.warnings||[]),...result.motivos];
        if(row.state==='revisão manual')conflicts.push('Identidade, evidências ou campos fiscais exigem conferência.');
        if(evidence.length>1)conflicts.push('Há mais de uma evidência de origem: conferir antes de cadastrar.');
        return {chave:row.id,numero:m.numero||'Não identificado',serie:m.serie||'',emitente:m.emitente,emissao:m.data,total:m.total,
          origem:[...new Set(evidence.map(e=>e.origin))].join(' · '),digest:row.hash,corte:new Date().toISOString(),itens,
          resultado:row.state==='revisão manual'||!m.reviewed?'revisao':result.resultado,estado:row.state,revisao:row.revision,
          conflitos:conflicts,danfe:true,xml:false,justificativa:row.reason||undefined,
          candidatos:result.candidatos.flatMap(c=>c.mapeamento.length?c.mapeamento.map(i=>({empenho:c.empenhoId,item:i.itemId,linha:i.linha,unidade:itens[i.linha-1]?.unidade||'—',saldo:i.saldoObservado,preco:i.precoUnitario,motivo:c.motivos.join(' · ')||'Item, unidade, preço e saldo compatíveis.',situacao:c.situacao,revisao:c.revisao})):
          [{empenho:c.empenhoId,item:'Sem mapeamento',unidade:'—',saldo:'—',preco:'—',motivo:c.motivos.join(' · '),situacao:c.situacao,revisao:c.revisao}])};
      });
    },
    async evidence(scope,id,format){return format==='danfe'?store.pendingPdf(scope.uid,scope,id):null;},
    async decide(scope,id,revision,action,reason){return store.decide(scope.uid,scope,id,revision,action,reason);}
  };
}
