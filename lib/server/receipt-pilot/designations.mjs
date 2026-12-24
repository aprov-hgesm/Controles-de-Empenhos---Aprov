import {createHash} from 'node:crypto';
import {canonicalJson} from './domain.mjs';
const sha=v=>createHash('sha256').update(v).digest('hex');
export function designationRevision(c){
 return sha(canonicalJson({mes:c.mesReferencia,bi:c.boletimNumero,data:c.boletimData,presidente:c.presidente,auxiliares:c.auxiliares}));
}
export function designationKey(c){return sha(c.id+':'+designationRevision(c));}
export function designationMembers(c){return [c.presidente,...(c.auxiliares||[])];}
const identity=m=>canonicalJson([m.postoGraduacao,m.nomeCompleto]);
export function normalizeDesignationEmails(emails,count){
 if(!Array.isArray(emails)||emails.length!==count)throw new Error('A composição da comissão mudou. Abra os e-mails novamente.');
 const result=Array.from({length:count},(_,i)=>{
  const email=emails[i];
  if(typeof email!=='string'||email.length>254)throw new Error('E-mail inválido no membro '+(i+1)+'.');
  const value=email.trim().toLowerCase();
  if(value&&!/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(value))throw new Error('E-mail inválido no membro '+(i+1)+'.');
  return value;
 });
 if(new Set(result.filter(Boolean)).size!==result.filter(Boolean).length)throw new Error('Cada membro deve ter uma conta Google individual. Não repita o mesmo e-mail.');
 return result;
}
export function readDesignationEmails(c,current,previous=[]){
 const count=designationMembers(c).length;
 if(current)return normalizeDesignationEmails(current.emails,count);
 // Recover only unchanged, uniquely identified members from the latest saved prior
 // composition. Never inherit a replaced member's address by array position.
 for(const {commission,record} of previous){
  if(!record)continue;
  const old=designationMembers(commission),next=designationMembers(c);
  const emails=normalizeDesignationEmails(record.emails,old.length);
  const res=next.map(m=>{
   const key=identity(m),matches=old.map((o,i)=>identity(o)===key?i:-1).filter(i=>i>=0);
   return matches.length===1&&next.filter(n=>identity(n)===key).length===1?emails[matches[0]]:'';
  });
  return normalizeDesignationEmails(res,count);
 }
 return Array(count).fill('');
}
export function designationHistory(c){
 return [...(c.historicoAlteracoes||[])].reverse().map(h=>({...h.dados,id:c.id,mesReferencia:c.mesReferencia}));
}

// A test remessa consumes the saved designations, not email strings provided
// by the invite/create request. The binding itself is sealed in its manifest.
export function bindDesignationForTest(c, stored){
 if(!stored?.updateTime||stored.data?.commissionId!==c.id||stored.data?.revision!==designationRevision(c))throw new Error('Salve as contas Google em Designações antes de preparar a remessa.');
 const emails=readDesignationEmails(c,stored.data);
 if(!emails.every(Boolean))throw new Error('Cadastre uma conta Google individual para cada membro em Designações.');
 return {emails,binding:{commissionId:c.id,revision:designationRevision(c),version:stored.updateTime}};
}
export function bindDesignationForInstitution(c,stored){
 if(stored?.data?.institutional!==true)throw new Error('Confirme e salve as contas Google reais dos membros em Designações.');
 return bindDesignationForTest(c,stored);
}
export function designationBindingMatches(binding,commission,stored,members,official=false){
 if(!binding)return true; // historical remessas keep their original sealed accounts
 try{
  const current=official?bindDesignationForInstitution(commission,stored):bindDesignationForTest(commission,stored);
  return canonicalJson(current.binding)===canonicalJson(binding)&&
    canonicalJson(current.emails)===canonicalJson(members.map(m=>m.email));
 }catch{return false;}
}
