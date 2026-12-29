// A request only advances one confirmed stage. The operator can retry the same
// operation ID after a lost response, without making another remessa.
/** @param {{operationId:string,input:Record<string,unknown>,request:(body:Record<string,unknown>,drive:boolean)=>Promise<any>,progress?:(message:string)=>void}} options */
export async function runReceiptPreparation({operationId,input,request,progress=()=>{}}){
 progress('Conferindo designação, notas e documentos...');
 let result=await request({action:'create-plan',synthetic:false,operationId,...input},true);
 const valid=value=>value?.id===operationId&&Number.isInteger(value.processed)&&Number.isInteger(value.total)&&value.total>0&&value.processed>=0&&value.processed<=value.total&&['preparing','complete'].includes(value.state);
 if(!valid(result))throw new Error('Preparação não confirmada. Atualize antes de continuar.');
 const total=result.total;
 while(result.state!=='complete'&&result.processed<total){
   progress('Preparando documento '+(result.processed+1)+' de '+total+'...');
   const next=await request({action:'create-next',operationId},true);
   if(!valid(next)||next.total!==total||next.processed<=result.processed)throw new Error('Preparação não confirmada. Atualize antes de continuar.');
   result=next;
 }
 if(result.state!=='complete'){
   progress('Finalizando e reservando todas as NFs...');
   result=await request({action:'create-finish',operationId},false);
 }
 if(!valid(result)||result.state!=='complete'||result.processed!==total||result.total!==total)throw new Error('Remessa não confirmada. Atualize antes de continuar.');
 return result;
}
