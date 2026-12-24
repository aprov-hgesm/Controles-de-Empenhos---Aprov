import {FiscalFirestore,requireFiscal,type Data} from '../consulta-drive/fiscalFirestore';
import type {Comissao} from '../../types';
import {canonicalJson,readPilotPolicy} from './domain.mjs';
import {designationRevision,designationKey,designationMembers,designationHistory,readDesignationEmails,normalizeDesignationEmails} from './designations.mjs';

export async function designationStore(db:FiscalFirestore,body:Data){
  requireFiscal(typeof body.commissionId==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(body.commissionId),422,'Identificador inválido.');
  requireFiscal(body.action==='designation-emails'||body.action==='designation-save',422,'Operação inválida.');
  const path=db.path('comissoes',body.commissionId),commission=await db.get(path);
  requireFiscal(commission,404,'Designação não localizada.');
  const c=commission.data as Comissao, count=designationMembers(c).length;
  const revision=designationRevision(c),official=readPilotPolicy().designated;
  const metadata=db.path('receiptPilotDesignations',designationKey(c));
  const current=await db.get(metadata);
  if(body.action==='designation-emails'){
    const previous=[];
    if(!current){
      for(const old of designationHistory(c)){
        if(designationRevision(old)===revision)continue;
        const record=await db.get(db.path('receiptPilotDesignations',designationKey(old)));
        if(record){previous.push({commission:old,record:record.data});break;}
      }
    }
    return {revision,version:current?.updateTime||null,emails:official&&current?.data.institutional!==true?Array(count).fill(''):readDesignationEmails(c,current?.data,previous),needsSave:official?current?.data.institutional!==true:!current&&previous.length>0,official};
  }
  requireFiscal(body.revision===revision,409,'Designação alterada. Atualize os e-mails antes de salvar.');
  let emails:string[]=[];
  try{emails=normalizeDesignationEmails(body.emails,count);}catch(e){requireFiscal(false,422,e instanceof Error?e.message:'E-mails inválidos.');}
  await db.transaction(async tx=>{
    const [live,existing]=await tx.getMany([path,metadata]);
    requireFiscal(live&&designationRevision(live.data)===revision,409,'Designação alterada. Atualize os e-mails antes de salvar.');
    requireFiscal((existing?.updateTime||null)===(body.version??null),409,'Os e-mails foram alterados em outra sessão. Atualize antes de salvar.');
    if(existing&&canonicalJson(existing.data.emails)===canonicalJson(emails)&&(!official||existing.data.institutional===true))return;
    tx.put(metadata,{commissionId:c.id,revision,emails,updatedAt:Date.now(),...(official?{institutional:true}:{})});
  });
  const saved=await db.get(metadata);
  requireFiscal(saved&&canonicalJson(saved.data.emails)===canonicalJson(emails),409,'Não foi possível confirmar a gravação. Atualize os e-mails.');
  return {saved:true,revision,version:saved.updateTime,emails,needsSave:false,official};
}
