import type {PanelSource,Pending,Scope,Candidate} from '../../../features/consulta-drive/painel/service';
import type {Empenho,InvoicePdfDocument} from '../../types';
import {validateAssistedAnalysis,normalizeReviewedMetadata} from '../../consulta-drive/assistedAnalysis.mjs';
import {previewSuggestions} from '../../consulta-drive/previewSuggestions';
import {conciliar} from '../../consulta-drive/conciliacao';
import {fiscalIdentity} from '../../danfeIdentity';
import {FiscalFirestore,fiscalEmulator,requireFiscal} from './fiscalFirestore';
import {confirmFiscalReceipt,gateData} from './fiscalReceipt';
import {verifyDefinitivePdf,fiscalStorage} from './fiscalPdf';
import {draftReady,draftBytes,confirmDraft,correctDraft,operationalInboxEnabled,type OriginalReader} from './fiscalIntake';
export function firestoreFiscalPanel(db:FiscalFirestore,request:Request,openOriginals?:()=>Promise<OriginalReader>,preview=false):PanelSource{
  const check=(scope:Scope)=>requireFiscal(scope.uid===db.scope.uid&&scope.workspace===db.scope.workspace&&scope.ug===db.scope.ug,403,'Acesso fora da UG.');
  const originalReader=async()=>fiscalEmulator()?undefined:openOriginals?await openOriginals():undefined;
  const readyMode=!preview&&(fiscalEmulator()||operationalInboxEnabled()&&!!openOriginals);
  const gatePath=db.path('settings','fiscalReceiptV2');
  const str=(x:unknown)=>x==null?'':String(x);
  return {
    async list(scope){
      check(scope);
      const {gate,queue,empenhos}=await db.transaction(async tx=>{
        const gate=preview?null:gateData((await tx.getMany([gatePath]))[0]?.data,scope.ug);
        const queue=(await tx.list('fiscalQueue')).filter(q=>q.data.ug===scope.ug&&(!preview||q.data.previewOnly===true)),empenhos=(await tx.list('empenhos')).map(d=>d.data as Empenho);
        return {gate,queue,empenhos};
      });
      const originals=preview&&queue.some(q=>q.data.inputPackageId)?await originalReader().catch(()=>undefined):undefined;
      // Bounded concurrent reads of only referenced private sidecars; never rescan Drive.
      const resultRows:Pending[]=[];
      for(let offset=0;offset<queue.length;offset+=5){
        const batch=await Promise.all(queue.slice(offset,offset+5).map(async q=>{
          const m=(preview?q.data.extractedMetadata||q.data.metadata:q.data.metadata)||{},itens:Pending['itens']=(Array.isArray(m.itens)?m.itens:[]).map((i:any)=>({descricao:str(i.description),unidade:str(i.unit),quantidade:str(i.quantity),preco:str(i.price)}));
          const result=conciliar({cnpj:str(m.emitente),linhas:itens.map(i=>({descricao:i.descricao,unidade:i.unidade,quantidade:i.quantidade,precoUnitario:i.preco}))},empenhos);
          let assist:Candidate[]=[];let assistIssue=false;
          if(preview&&originals?.readAnalysis&&typeof q.data.inputPackageId==='string'){
            try{
              const raw=await originals.readAnalysis(q.data.inputPackageId);
              assist=validateAssistedAnalysis(raw,q.data.inputSha,m,empenhos) as Candidate[];
              assistIssue=!!raw&&!assist.length;
            }catch{assistIssue=true;}
          }
          const assistIds=[...new Set(assist.map(c=>c.empenho))];
          const review=q.data.assistedReview;
          const reviewed=!!review&&assist.some(c=>c.empenho===review.empenho&&c.revisao===review.empenhoRevision)&&
            JSON.stringify(assist.filter(c=>c.empenho===review.empenho).map(c=>[c.linha,c.item,c.descricaoOficial]))===JSON.stringify(review.mapping);
          const conflitos=[...(Array.isArray(m.warnings)?m.warnings:[]),...result.motivos,...(assistIssue?['Análise auxiliar não pôde ser validada; confira o original e os dados correntes.']:[])];
          const ready=!preview&&(q.data.draft===true?readyMode&&!!gate&&draftReady(m,gate)&&(fiscalEmulator()||m.reviewed===true&&m.seriesVerified===true):m.reviewed===true&&m.seriesVerified===true&&!!fiscalIdentity(m));
          const confirmavel=q.data.state==='recebida'&&ready&&result.resultado==='unico';
          if(q.data.draft===true)conflitos.push('Pré-cadastro: confira o PDF original e a série antes da confirmação.');
          if(!confirmavel&&q.data.state!=='confirmada'&&q.data.state!=='rejeitada')conflitos.push('Conferir identidade, evidência e saldo antes de cadastrar.');
          return {previewOnly:preview,assistida:assist.length>0,conferida:preview&&reviewed,empenhoConferido:reviewed?review.empenho:undefined,fornecedor:assist[0]?.fornecedor||empenhos.find(e=>str(e.supplierCnpj).replace(/\D/g,'')===str(m.emitente).replace(/\D/g,''))?.supplier,chave:q.path.split('/').at(-1)!,numero:str(m.numero)||'Não identificado',serie:str(m.serie),emitente:str(m.emitente),emissao:str(m.data),total:str(m.total),
            correcao:q.data.draft===true&&readyMode&&!['confirmada','rejeitada'].includes(q.data.state)?{emitente:str(m.emitente),destinatario:str(m.destinatario),serie:str(m.serie),numero:str(m.numero),data:str(m.data),total:str(m.total),itens:itens.map(i=>({description:i.descricao,unit:i.unidade,quantity:i.quantidade,price:i.preco}))}:undefined,
            origem:str(q.data.origin),digest:str(q.data.inputSha||q.data.pdf?.storage?.sha256),corte:new Date().toISOString(),itens,resultado:preview?(assistIds.length===1?'unico':assistIds.length>1?'multiplos':result.resultado):confirmavel?result.resultado:'revisao',
            estado:preview&&q.data.state==='em conferência'&&!reviewed?'revisão manual':q.data.state,revisao:q.data.revision,conflitos,danfe:!!q.data.pdf||q.data.draft===true,xml:false,confirmavel,justificativa:q.data.reason,
            candidatos:preview&&assist.length?assist:preview&&result.resultado!=='unico'?[...previewSuggestions(itens.map(i=>({descricao:i.descricao,unidade:i.unidade,quantidade:i.quantidade,precoUnitario:i.preco})),str(m.emitente),empenhos),...result.candidatos.flatMap<Candidate>(c=>c.mapeamento.length?[]:[{empenho:c.empenhoId,item:'Sem mapeamento exato',unidade:'—',saldo:'—',preco:'—',motivo:c.motivos.join(' · '),situacao:c.situacao,revisao:c.revisao}])]:result.candidatos.flatMap<Candidate>(c=>c.mapeamento.length?c.mapeamento.map(i=>({empenho:c.empenhoId,item:i.itemId,linha:i.linha,unidade:itens[i.linha-1]?.unidade||'—',saldo:i.saldoObservado,preco:i.precoUnitario,motivo:c.motivos.join(' · ')||'Itens, unidade, preço e saldo compatíveis.',situacao:c.situacao,revisao:c.revisao})):
              [{empenho:c.empenhoId,item:'Sem mapeamento',unidade:'—',saldo:'—',preco:'—',motivo:c.motivos.join(' · '),situacao:c.situacao,revisao:c.revisao}])} as Pending;
        }));resultRows.push(...batch);
      }
      return resultRows;
    },
    async reviewAssisted(scope,id,revision,empenho,empenhoRevision){
      check(scope);requireFiscal(preview,409,'Conferência piloto indisponível.');
      const path=db.path('fiscalQueue',id),row=await db.get(path),originals=await originalReader();
      requireFiscal(row?.data.previewOnly===true&&row.data.ug===scope.ug&&row.data.revision===revision&&row.data.draft===true&&!['confirmada','rejeitada'].includes(row.data.state)&&originals?.readAnalysis&&typeof row.data.inputPackageId==='string',409,'Pré-cadastro alterado ou sem análise auxiliar.');
      await draftBytes(db,row.data,originals);
      const raw=await originals.readAnalysis(row.data.inputPackageId);
      return db.transaction(async tx=>{
        const [current]=await tx.getMany([path]);
        requireFiscal(current&&current.updateTime===row.updateTime&&current.data.revision===revision&&current.data.ug===scope.ug&&current.data.previewOnly===true,409,'Pré-cadastro alterado.');
        const emps=(await tx.list('empenhos')).map(d=>d.data as Empenho),meta=current.data.extractedMetadata||current.data.metadata;
        const candidates=validateAssistedAnalysis(raw,current.data.inputSha,meta,emps) as Candidate[];
        const mapping=candidates.filter(c=>c.empenho===empenho&&c.revisao===empenhoRevision);
        const normalized=normalizeReviewedMetadata(meta,mapping);
        requireFiscal(normalized&&mapping.length>0,409,'Vínculo, preço, unidade ou saldo mudou. Atualize a fila.');
        tx.put(path,{...current.data,extractedMetadata:meta,metadata:normalized,state:'em conferência',revision:revision+1,assistedReview:{uid:scope.uid,at:new Date().toISOString(),inputSha:current.data.inputSha,empenho,empenhoRevision,mapping:mapping.map(c=>[c.linha,c.item,c.descricaoOficial])}});
        return true;
      });
    },
    async evidence(scope,id,format){
      check(scope);if(format!=='danfe')return null;
      if(!preview)gateData((await db.get(gatePath))?.data,scope.ug);
      const q=await db.get(db.path('fiscalQueue',id));if(!q||q.data.ug!==scope.ug||preview&&q.data.previewOnly!==true)return null;
      if(q.data.draft===true)return draftBytes(db,q.data,await originalReader());
      if(!q.data.pdf)return null;
      const pdf=q.data.pdf as InvoicePdfDocument;
      await verifyDefinitivePdf(db,request,pdf);
      const res=await fiscalStorage(db,request).bytes(pdf.storage!.objectKey);if(!res.ok)return null;
      const bytes=new Uint8Array(await res.arrayBuffer());
      // Return only the verified immutable content, not a new unverified read.
      const {createHash}=await import('node:crypto');
      requireFiscal(bytes.length===pdf.size&&createHash('sha256').update(bytes).digest('hex')===pdf.storage!.sha256,409,'PDF alterado.');
      return bytes;
    },
    async decide(scope,id,revision,action,reason){
      check(scope);requireFiscal(!preview,409,'Decisões bloqueadas durante o piloto.');const path=db.path('fiscalQueue',id);
      return db.transaction(async tx=>{
        const [gate,q]=await tx.getMany([gatePath,path]);gateData(gate?.data,scope.ug);
        if(!q||q.data.ug!==scope.ug||q.data.revision!==revision||['confirmada','rejeitada'].includes(q.data.state))return false;
        tx.put(path,{...q.data,state:action==='rejeitar'?'rejeitada':'revisão manual',reason,revision:revision+1});return true;
      });
    },
    async correct(scope,id,revision,metadata,reason){check(scope);requireFiscal(!preview,409,'Correções bloqueadas durante o piloto.');return correctDraft(db,id,revision,metadata,reason,await originalReader());},
    async confirm(scope,id,revision,empenho,empenhoRevision){
      check(scope);requireFiscal(!preview,409,'Confirmação fiscal bloqueada durante o piloto.');
      const row=await db.get(db.path('fiscalQueue',id));
      const result=row?.data.draft===true?await confirmDraft(db,request,id,revision,empenho,empenhoRevision,await originalReader()):await confirmFiscalReceipt(db,{channel:'import',queueId:id,revision,empenho,empenhoRevision},pdf=>verifyDefinitivePdf(db,request,pdf));
      return {state:result.state,recordKey:result.invoice.recordKey!};
    }
  };
}
