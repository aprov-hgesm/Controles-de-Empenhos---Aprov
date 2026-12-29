import type {PanelSource,Pending,Scope,Candidate} from '../../../features/consulta-drive/painel/service';
import type {Empenho,InvoicePdfDocument} from '../../types';
import {previewSuggestions} from '../../consulta-drive/previewSuggestions';
import {conciliar,conciliarEntradaFiscal} from '../../consulta-drive/conciliacao';
import {fiscalIdentity} from '../../danfeIdentity';
import {FiscalFirestore,fiscalEmulator,requireFiscal} from './fiscalFirestore';
import {confirmFiscalReceipt,gateData,fiscalMeta} from './fiscalReceipt';
import {verifyDefinitivePdf,fiscalStorage} from './fiscalPdf';
import {draftReady,draftBytes,confirmDraft,correctDraft,operationalInboxEnabled,type OriginalReader} from './fiscalIntake';
import {discardPending} from './pendingReset';
import {normalizeSupplierCnpj} from '../../invoiceIdentity';
import {fiscalLineTotalCents,fiscalTotalMatches,fiscalBalanceString} from '../../consulta-drive/fiscalMoney.mjs';
function exact(v:unknown){const s=String(v);requireFiscal(/^\d{1,15}(?:\.\d{1,10})?$/.test(s),422,'Quantidade ou preço inválido.');const [a,b='']=s.split('.');return BigInt(a+b.padEnd(10,'0'));}
export function firestoreFiscalPanel(db:FiscalFirestore,request:Request,openOriginals?:()=>Promise<OriginalReader>,preview=false):PanelSource{
  const check=(scope:Scope)=>requireFiscal(scope.uid===db.scope.uid&&scope.workspace===db.scope.workspace&&scope.ug===db.scope.ug,403,'Acesso fora da UG.');
  const originalReader=async()=>fiscalEmulator()?undefined:openOriginals?await openOriginals():undefined;
  const readyMode=!preview&&(fiscalEmulator()||operationalInboxEnabled()&&!!openOriginals);
  const gatePath=db.path('settings','fiscalReceiptV2');
  const str=(x:unknown)=>x==null?'':String(x);
  return {
    async list(scope){
      check(scope);
      return db.transaction(async tx=>{
        const gate=preview?null:gateData((await tx.getMany([gatePath]))[0]?.data,scope.ug);
        const queue=await tx.list('fiscalQueue'),empenhos=(await tx.list('empenhos')).map(d=>d.data as Empenho);
        return queue.filter(q=>q.data.ug===scope.ug&&(!preview||q.data.previewOnly===true)).map(q=>{
          const m=q.data.metadata||{},itens:Pending['itens']=(Array.isArray(m.itens)?m.itens:[]).map((i:any)=>({descricao:str(i.description),unidade:str(i.unit),quantidade:str(i.quantity),preco:str(i.price)}));
          const nota={cnpj:str(m.emitente),linhas:itens.map((i,n)=>({descricao:i.descricao,unidade:i.unidade,quantidade:i.quantidade,precoUnitario:i.preco,...(q.data.automaticException===true&&q.data.lastCorrection&&m.itens[n]?.itemId?{itemId:str(m.itens[n].itemId)}:{})}))};
          const referencias=(preview||q.data.automaticException===true)&&Array.isArray(q.data.provenance?.referenciasNe)?q.data.provenance.referenciasNe as string[]:[];
          const result=(preview||q.data.automaticException===true)&&m.operacaoLeitura==='revisar'
            ? {resultado:'revisao' as const,motivos:[],candidatos:[]}
            : preview||q.data.automaticException===true?conciliarEntradaFiscal(nota,empenhos,referencias):conciliar(nota,empenhos);
          const threadId=q.data.provenance?.gmailThreadId;
          const gmailThreadId=(preview||q.data.automaticException===true)&&q.data.origin==='gmail-pdf'&&typeof threadId==='string'&&/^[a-f0-9]{16,32}$/i.test(threadId)?threadId:undefined;
          const conflitos=[...new Set<string>([...(Array.isArray(m.warnings)?m.warnings:[]),...result.motivos,...(typeof q.data.automaticReason==='string'?[q.data.automaticReason]:[])])];
          const ready=!preview&&(q.data.draft===true?readyMode&&!!gate&&draftReady(m,gate)&&(fiscalEmulator()||m.reviewed===true&&m.seriesVerified===true):m.reviewed===true&&m.seriesVerified===true&&!!fiscalIdentity(m));
          const confirmavel=q.data.state==='recebida'&&ready&&(result.resultado==='unico'||q.data.automaticException===true&&result.candidatos.some(c=>c.situacao==='compativel'));
          if(q.data.draft===true&&!q.data.automaticException)conflitos.push('Pré-cadastro: confira o PDF original e a série antes da confirmação.');
          if(!confirmavel&&q.data.state!=='confirmada'&&q.data.state!=='rejeitada')conflitos.push('Conferir identidade, evidência e saldo antes de cadastrar.');
          const empenhosRevisao=!preview&&readyMode&&q.data.automaticException===true&&q.data.draft===true&&!['confirmada','rejeitada'].includes(q.data.state)?empenhos.filter(e=>!!m.emitente&&normalizeSupplierCnpj(e.supplierCnpj)===normalizeSupplierCnpj(m.emitente)&&['Ativo','Urgente','Sem Movimentação'].includes(e.status)&&Number.isSafeInteger(e.revision)&&Array.isArray(e.items)).map(e=>({id:e.id,supplier:e.supplier,revision:e.revision!,items:e.items.map(i=>({id:i.id,name:i.name,unit:i.unit,price:str(i.unitPrice),balance:fiscalBalanceString(i.quantity,i.received)}))})):undefined;
          return {empenhosRevisao,excluivel:!preview&&q.data.state!=='confirmada'&&!q.data.recordKey,reabrivel:readyMode&&q.data.automaticException===true&&q.data.state==='rejeitada'&&q.data.draft===true&&q.data.inputProvider==='drive-private-package'&&typeof q.data.definitiveFileId==='string',automaticException:q.data.automaticException===true,chave:q.path.split('/').at(-1)!,numero:str(m.numero)||'Não identificado',serie:str(m.serie),emitente:str(m.emitente),emissao:str(m.data),total:str(m.total),
            correcao:q.data.draft===true&&readyMode&&!['confirmada','rejeitada'].includes(q.data.state)?{emitente:str(m.emitente),destinatario:str(m.destinatario),serie:str(m.serie),numero:str(m.numero),data:str(m.data),total:str(m.total),itens:itens.map(i=>({description:i.descricao,unit:i.unidade,quantity:i.quantidade,price:i.preco}))}:undefined,
            origem:str(q.data.origin),gmailThreadId,neInformada:referencias.join(', ')||undefined,digest:str(q.data.inputSha||q.data.pdf?.storage?.sha256),corte:new Date().toISOString(),itens,resultado:preview?result.resultado:confirmavel?result.resultado:'revisao',
            estado:q.data.state,revisao:q.data.revision,conflitos,danfe:!!q.data.pdf||q.data.draft===true,xml:false,confirmavel,justificativa:q.data.reason,
            candidatos:preview&&result.resultado!=='unico'?[...(referencias.length||m.operacaoLeitura==='revisar'?[]:previewSuggestions(nota.linhas,nota.cnpj,empenhos)),...result.candidatos.flatMap<Candidate>(c=>c.mapeamento.length?[]:[{empenho:c.empenhoId,item:'Sem mapeamento exato',unidade:'—',saldo:'—',preco:'—',motivo:c.motivos.join(' · '),situacao:c.situacao,revisao:c.revisao}])]:result.candidatos.flatMap<Candidate>(c=>c.mapeamento.length?c.mapeamento.map(i=>({empenho:c.empenhoId,item:i.itemId,linha:i.linha,unidade:itens[i.linha-1]?.unidade||'—',saldo:i.saldoObservado,preco:i.precoUnitario,motivo:c.motivos.join(' · ')||'Itens, unidade, preço e saldo compatíveis.',situacao:c.situacao,revisao:c.revisao})):
              [{empenho:c.empenhoId,item:'Sem mapeamento',unidade:'—',saldo:'—',preco:'—',motivo:c.motivos.join(' · '),situacao:c.situacao,revisao:c.revisao}])} as Pending;
        });
      });
    },
    async evidence(scope,id,format){
      check(scope);if(format!=='danfe')return null;
      if(!preview)gateData((await db.get(gatePath))?.data,scope.ug);
      const q=await db.get(db.path('fiscalQueue',id));if(!q||q.data.ug!==scope.ug||preview&&q.data.previewOnly!==true)return null;
      if(q.data.draft===true)return draftBytes(db,q.data,await originalReader());
      if(q.data.automaticException===true&&q.data.inputProvider==='drive-private-package')return draftBytes(db,q.data,await originalReader());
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
    async discard(scope,id,revision){check(scope);requireFiscal(!preview,409,'Exclusão bloqueada durante o piloto.');return discardPending(db,id,revision);},
    async decide(scope,id,revision,action,reason){
      check(scope);requireFiscal(!preview,409,'Decisões bloqueadas durante o piloto.');const path=db.path('fiscalQueue',id);
      return db.transaction(async tx=>{
        const [gate,q]=await tx.getMany([gatePath,path]);gateData(gate?.data,scope.ug);
        if(!q||q.data.ug!==scope.ug||q.data.revision!==revision||['confirmada','rejeitada'].includes(q.data.state))return false;
        tx.put(path,{...q.data,state:action==='rejeitar'?'rejeitada':'revisão manual',reason,revision:revision+1});return true;
      });
    },
    async reopen(scope,id,revision){
      check(scope);requireFiscal(readyMode&&!preview,409,'Reabertura indisponível.');
      const path=db.path('fiscalQueue',id),observed=await db.get(path);
      if(!observed||observed.data.ug!==scope.ug||observed.data.revision!==revision||observed.data.state!=='rejeitada'||observed.data.automaticException!==true||observed.data.draft!==true||observed.data.inputProvider!=='drive-private-package'||typeof observed.data.definitiveFileId!=='string')return false;
      await draftBytes(db,observed.data,await originalReader());
      return db.transaction(async tx=>{
        const [g,current]=await tx.getMany([gatePath,path]);gateData(g?.data,scope.ug);
        if(!current||current.updateTime!==observed.updateTime||current.data.revision!==revision||current.data.state!=='rejeitada')return false;
        tx.put(path,{...current.data,state:'revisão manual',revision:revision+1,reopenedBy:scope.uid,reopenedAt:new Date().toISOString(),reopenedRevision:revision+1,previousRejection:current.data.reason||'Pendência rejeitada.',reason:'Reaberta pelo usuário; conferir o PDF antes do cadastro.',metadata:{...current.data.metadata,reviewed:false,seriesVerified:false}});
        return true;
      });
    },
    async correct(scope,id,revision,metadata,reason){check(scope);requireFiscal(!preview,409,'Correções bloqueadas durante o piloto.');return correctDraft(db,id,revision,metadata,reason,await originalReader());},
    async resolve(scope,id,revision,empenho,empenhoRevision,quantities){
      check(scope);requireFiscal(!preview&&readyMode,409,'Cadastro assistido indisponível.');
      const [row,emp,g]=await Promise.all([db.get(db.path('fiscalQueue',id)),db.get(db.path('empenhos',empenho)),db.get(gatePath)]);
      const gate=gateData(g?.data,scope.ug);
      requireFiscal(row?.data.ug===scope.ug&&row.data.automaticException===true&&row.data.draft===true&&row.data.revision===revision&&!['confirmada','rejeitada'].includes(row.data.state),409,'Pendência alterada ou encerrada. Atualize a fila.');
      const meta=fiscalMeta({...row.data.metadata,reviewed:true,seriesVerified:true},gate);
      const ne=emp?.data as Empenho|undefined;
      requireFiscal(ne&&ne.id===empenho&&ne.revision===empenhoRevision&&['Ativo','Urgente','Sem Movimentação'].includes(ne.status)&&normalizeSupplierCnpj(ne.supplierCnpj)===meta.emitente&&Array.isArray(ne.items),409,'Empenho ou fornecedor divergente.');
      requireFiscal(Array.isArray(quantities)&&quantities.length>0&&quantities.length<=100,422,'Informe as quantidades.');
      const ids=new Set<string>();
      const lines=quantities.map((q:any)=>{requireFiscal(q&&typeof q.itemId==='string'&&typeof q.quantity==='string'&&!ids.has(q.itemId),422,'Item inválido ou repetido.');ids.add(q.itemId);const item=ne.items.find(i=>i.id===q.itemId);requireFiscal(item,422,'Item não pertence ao empenho.');const amount=exact(q.quantity);requireFiscal(amount>BigInt(0)&&amount+exact(item.received)<=exact(item.quantity),409,'Quantidade superior ao saldo do item.');return {itemId:item.id,description:item.name,unit:item.unit,quantity:q.quantity,price:str(item.unitPrice)};});
      // The authenticated operator allocates quantities against the canonical NE.
      // Supplier units and labels remain in extractedMetadata for audit, not as
      // a veto over manual allocation. Exact NF total and NE balance remain mandatory.
      const total=fiscalLineTotalCents(lines);
      requireFiscal(fiscalTotalMatches(total,meta.total),422,'O total dos itens deve conferir com o valor da NF.');
      const originals=await originalReader();
      await correctDraft(db,id,revision,{...meta,itens:lines,reviewed:true,seriesVerified:true},'Itens e quantidades vinculados pelo usuário conforme o empenho.',originals,true);
      const result=await confirmDraft(db,request,id,revision+1,empenho,empenhoRevision,originals);
      return {state:result.state,recordKey:result.invoice.recordKey!};
    },
    async confirm(scope,id,revision,empenho,empenhoRevision){
      check(scope);requireFiscal(!preview,409,'Confirmação fiscal bloqueada durante o piloto.');
      const row=await db.get(db.path('fiscalQueue',id));
      const result=row?.data.draft===true?await confirmDraft(db,request,id,revision,empenho,empenhoRevision,await originalReader()):await confirmFiscalReceipt(db,{channel:'import',queueId:id,revision,empenho,empenhoRevision},pdf=>verifyDefinitivePdf(db,request,pdf));
      return {state:result.state,recordKey:result.invoice.recordKey!};
    }
  };
}
