// Operational Firestore REST adapter. No client-selected database, path or credentials.
import config from '../../../firebase-applet-config.json';
import { getCloudRunAccessToken } from '../cloudRunServiceIdentity.mjs';
export type FiscalScope={uid:string;workspace:string;ug:string};
export type Data=Record<string,any>;
export type Stored={path:string;data:Data;updateTime:string};
export class FiscalError extends Error {readonly status:number;constructor(status:number,message:string){super(message);this.status=status;}}
class FirestoreContention extends FiscalError {
  constructor(){super(409,'Registro alterado simultaneamente. Atualize e confira novamente.');}
}
export function requireFiscal(ok:unknown,status:number,message:string):asserts ok {if(!ok)throw new FiscalError(status,message);}
export function fiscalEmulator(){
  const requested=process.env.PRISMA_FISCAL_EMULATOR==='1';
  if(!requested)return false;
  requireFiscal(process.env.NODE_ENV!=='production'&&!process.env.K_SERVICE&&!process.env.VERCEL&&
    process.env.FIRESTORE_EMULATOR_HOST==='127.0.0.1:8080'&&/^(127\.0\.0\.1|localhost):9099$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST||'')&&process.env.NEXT_PUBLIC_EMPROVEX_E2E_PROJECT_ID==='demo-emprovex-security'&&
    process.env.EMPROVEX_E2E_SERVER_AUTH==='1',503,'Emulador fiscal fora do escopo de teste.');
  return true;
}
type Wire=Record<string,any>;
function encode(v:any):Wire {
  if(v===null)return {nullValue:null};
  if(typeof v==='string')return {stringValue:v};
  if(typeof v==='boolean')return {booleanValue:v};
  if(typeof v==='number'&&Number.isFinite(v))return Number.isSafeInteger(v)?{integerValue:String(v)}:{doubleValue:v};
  if(Array.isArray(v))return {arrayValue:{values:v.map(encode)}};
  if(v&&typeof v==='object'&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null))return {mapValue:{fields:fields(v)}};
  throw new FiscalError(422,'Valor fiscal inválido.');
}
function fields(v:Data):Wire {return Object.fromEntries(Object.entries(v).filter(([,x])=>x!==undefined).map(([k,x])=>[k,encode(x)]));}
function decode(v:Wire):any {
  if('nullValue'in v)return null;
  if('stringValue'in v)return v.stringValue;
  if('timestampValue'in v)return v.timestampValue;
  if('integerValue'in v){const n=Number(v.integerValue);requireFiscal(Number.isSafeInteger(n),503,'Inteiro fora da precisão segura.');return n;}
  if('doubleValue'in v){requireFiscal(Number.isFinite(v.doubleValue),503,'Decimal inválido.');return v.doubleValue;}
  if('booleanValue'in v)return v.booleanValue;
  if('arrayValue'in v)return (v.arrayValue.values||[]).map(decode);
  if('mapValue'in v)return decoded(v.mapValue.fields||{});
  throw new FiscalError(503,'Campo do Firestore não suportado.');
}
function decoded(v:Wire):Data{return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,decode(x)]));}
function stream(s:string):Wire[]{try{const v=JSON.parse(s);return Array.isArray(v)?v:[v];}catch{return s.trim().split(/\r?\n/).filter(Boolean).map(l=>JSON.parse(l));}}
const pathId=/^[A-Za-z0-9_.%~-]{1,240}$/;
export class FiscalFirestore {
  readonly scope:FiscalScope;readonly root:string;readonly prefix:string;readonly parent:string;private token:string;
  private constructor(scope:FiscalScope,token:string,emulator:boolean){
    requireFiscal(/^[a-z0-9-]{2,48}$/.test(scope.workspace)&&/^\d{6}$/.test(scope.ug)&&!!scope.uid,403,'Escopo fiscal inválido.');
    this.scope=scope;this.token=token;this.parent='workspaces/'+scope.workspace;
    this.prefix='projects/'+(emulator?'demo-emprovex-security':config.projectId)+'/databases/'+(emulator?'(default)':config.firestoreDatabaseId)+'/documents';
    this.root=(emulator?'http://127.0.0.1:8080':'https://firestore.googleapis.com')+'/v1/'+this.prefix;
  }
  static async open(scope:FiscalScope){const emulator=fiscalEmulator();return new FiscalFirestore(scope,emulator?'owner':await getCloudRunAccessToken(),emulator);}
  path(collection:'invoices'|'empenhos'|'cronogramas'|'fiscalQueue'|'fiscalNumberLocks'|'fiscalPdfLocks'|'fiscalPdfStaging'|'integrationRequests'|'settings'|'fiscalTestPdf'|'auditEvents'|'receiptPilotBatches'|'receiptPilotPreparations'|'receiptPilotInvitations'|'receiptPilotCredentials'|'receiptPilotCredentialLocks'|'receiptPilotChallenges'|'receiptPilotEvidence'|'receiptPilotFiles'|'receiptPilotInvoiceLocks'|'receiptPilotReports'|'receiptPilotDesignations'|'receiptPilotMemberSignatures'|'receiptPilotDeclarations'|'receiptPilotPdfRevisions'|'comissoes',id:string){
    requireFiscal(pathId.test(id)&&id!=='.'&&id!=='..',422,'Identificador inválido.');
    requireFiscal(collection!=='fiscalTestPdf'||fiscalEmulator(),403,'Armazenamento de teste não permitido.');
    return this.parent+'/'+collection+'/'+id;
  }
  async request(op:string,body?:unknown):Promise<Response>{
    const res=await fetch(this.root+op,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+this.token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(25000)});
    if(!res.ok){
      const raw=await res.text();
      if(res.status===404&&body===undefined)return new Response(null,{status:404});
      let backendStatus:unknown;
      try{backendStatus=JSON.parse(raw)?.error?.status;}catch{/* non-JSON failures are not retried */}
      if(backendStatus==='ABORTED')throw new FirestoreContention();
      if([409,412].includes(res.status)||/ABORTED|FAILED_PRECONDITION|ALREADY_EXISTS/.test(raw))throw new FiscalError(409,'Registro alterado simultaneamente. Atualize e confira novamente.');
      throw new FiscalError(503,'Firestore operacional indisponível.');
    }return res;
  }
  doc(raw:Wire,name:string):Stored{
    requireFiscal(raw?.name===name&&typeof raw.updateTime==='string'&&raw.fields,503,'Resposta Firestore inválida.');
    return {path:name.slice(this.prefix.length+1),updateTime:raw.updateTime,data:decoded(raw.fields)};
  }
  async get(path:string):Promise<Stored|null>{
    requireFiscal(path.startsWith(this.parent+'/'),403,'Documento fora da UG.');
    const res=await this.request('/'+path.split('/').map(encodeURIComponent).join('/'));
    return res.status===404?null:this.doc(await res.json(),this.prefix+'/'+path);
  }
  async highestTermoNumero():Promise<number>{
    const rows=stream(await (await this.request('/'+this.parent+':runQuery',{structuredQuery:{from:[{collectionId:'invoices'}],select:{fields:[{fieldPath:'termoNumero'}]},orderBy:[{field:{fieldPath:'termoNumero'},direction:'DESCENDING'}],limit:1}})).text());
    const documents=rows.filter(r=>r.document).map(r=>r.document);requireFiscal(documents.length<=1,503,'Resposta de numeração inválida.');
    if(!documents.length)return 0;const document=documents[0];requireFiscal(document.name.startsWith(this.prefix+'/'+this.parent+'/invoices/'),503,'Numeração fora da UG.');
    const n=this.doc(document,document.name).data.termoNumero;requireFiscal(Number.isSafeInteger(n)&&n>=0,409,'Numeração histórica inválida.');return n;
  }
  async transaction<T>(fn:(tx:FiscalTransaction)=>Promise<T>,options?:{retryContention:true}):Promise<T>{
    // Only opt in with a callback that has no side effects outside Firestore.
    // Never replay business conflicts, precondition failures or an unknown commit result.
    for(let attempt=0;;attempt++){
      try{return await this.transactionAttempt(fn);}
      catch(e){
        if(!options?.retryContention||!(e instanceof FirestoreContention)||attempt>=3)throw e;
        const base=50*2**attempt;
        await new Promise(resolve=>setTimeout(resolve,base+Math.floor(Math.random()*base)));
      }
    }
  }
  private async transactionAttempt<T>(fn:(tx:FiscalTransaction)=>Promise<T>):Promise<T>{
    const {transaction}=await (await this.request(':beginTransaction',{options:{readWrite:{}}})).json();
    requireFiscal(typeof transaction==='string'&&!!transaction,503,'Transação indisponível.');
    const tx=new FiscalTransaction(this,transaction);let committed=false;
    try{const result=await fn(tx);if(tx.writes.length){await this.request(':commit',{transaction,writes:tx.writes});committed=true;}return result;}
    finally{if(!committed)await this.request(':rollback',{transaction}).catch(()=>undefined);}
  }
}
export class FiscalTransaction {
  readonly writes:Wire[]=[];private read=new Map<string,Stored|null>();private db:FiscalFirestore;private token:string;
  constructor(db:FiscalFirestore,token:string){this.db=db;this.token=token;}
  async getMany(paths:string[]){
    requireFiscal(!this.writes.length&&paths.every(p=>p.startsWith(this.db.parent+'/')),503,'Leituras fora da transação.');
    const missing=[...new Set(paths)].filter(p=>!this.read.has(p));
    if(missing.length){
      const expected=new Map(missing.map(p=>[this.db.prefix+'/'+p,p]));
      const rows=stream(await (await this.db.request(':batchGet',{documents:[...expected.keys()],transaction:this.token})).text());
      const seen=new Set<string>();
      for(const row of rows){const name=row.found?.name||row.missing;requireFiscal(expected.has(name)&&!seen.has(name),503,'Leitura incompleta.');seen.add(name);this.read.set(expected.get(name)!,row.found?this.db.doc(row.found,name):null);}
      requireFiscal(seen.size===expected.size,503,'Leitura incompleta.');
    }return paths.map(p=>this.read.get(p)||null);
  }
  async list(collection:'invoices'|'empenhos'|'fiscalQueue'|'receiptPilotBatches'|'receiptPilotReports'|'comissoes',limit=3000):Promise<Stored[]>{
    requireFiscal(!this.writes.length,503,'Consulta após gravação.');
    const prefix=this.db.prefix+'/'+this.db.parent+'/'+collection+'/';
    const result:Stored[]=[];let last='';
    for(;;){
      const size=Math.min(200,limit-result.length+1);
      const query={from:[{collectionId:collection}],orderBy:[{field:{fieldPath:'__name__'},direction:'ASCENDING'}],...(last?{startAt:{values:[{referenceValue:last}],before:false}}:{}),limit:size};
      const rows=stream(await (await this.db.request('/'+this.db.parent+':runQuery',{structuredQuery:query,transaction:this.token})).text());
      let count=0;
      for(const row of rows){if(!row.document)continue;const n=row.document.name;requireFiscal(typeof n==='string'&&n.startsWith(prefix)&&pathId.test(n.slice(prefix.length))&&n>last,503,'Consulta fora da UG.');
        const doc=this.db.doc(row.document,n);result.push(doc);this.read.set(doc.path,doc);last=n;count++;
        requireFiscal(result.length<=limit,409,'Histórico acima do limite seguro. Necessária indexação fiscal antes de cadastrar.');}
      if(count<size)return result;
    }
  }
  delete(path:string){
    const current=this.read.get(path);
    requireFiscal(current&&!this.writes.some(w=>w.update?.name===this.db.prefix+'/'+path||w.delete===this.db.prefix+'/'+path),503,'Exclusão sem leitura anterior.');
    this.writes.push({delete:this.db.prefix+'/'+path,currentDocument:{updateTime:current.updateTime}});
  }
  put(path:string,data:Data,serverTime=false){
    requireFiscal(this.read.has(path)&&!this.writes.some(w=>w.update?.name===this.db.prefix+'/'+path),503,'Gravação sem leitura anterior.');
    const current=this.read.get(path);
    this.writes.push({update:{name:this.db.prefix+'/'+path,fields:fields(data)},...(serverTime?{updateTransforms:[{fieldPath:'createdAt',setToServerValue:'REQUEST_TIME'}]}:{}),currentDocument:current?{updateTime:current.updateTime}:{exists:false}});
  }
}
