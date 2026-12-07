// Drive REST transport. Authenticated request is injected by the existing consent client.
// No token, credentials, scheduler or real account is configured by this module.
import {createHash,randomUUID} from 'node:crypto';
const files='https://www.googleapis.com/drive/v3/files';
const upload='https://www.googleapis.com/upload/drive/v3/files';
const folderMime='application/vnd.google-apps.folder';
const legacyFields='id,name,mimeType,parents,trashed,ownedByMe,permissions(type,role),appProperties,size';
const serviceFields='id,name,mimeType,parents,trashed,ownedByMe,permissions(id,type,role,emailAddress,deleted),owners(emailAddress),appProperties,size,capabilities(canEdit,canModifyContent,canMoveItemWithinDrive),writersCanShare';
const idPattern={test:v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v)};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const check=(ok,message)=>{if(!ok)throw Error(message);};
function checkResponse(r,message){
  if(!r.ok){const e=new Error(message);e.retryable=r.status===408||r.status===429||r.status>=500;throw e;}
}

const privateOwned=m=>m?.ownedByMe===true&&m.trashed===false&&m.permissions?.length===1&&m.permissions[0].type==='user'&&m.permissions[0].role==='owner';
export function servicePrivate(m,access){
 const p=m?.permissions;
 return !!(m?.trashed===false&&m.ownedByMe===false&&Array.isArray(m.owners)&&m.owners.length===1&&m.owners[0].emailAddress?.toLowerCase()===access.owner&&Array.isArray(p)&&p.length===2&&p.every(x=>x.type==='user'&&!x.deleted)&&p.some(x=>x.role==='owner'&&x.emailAddress?.toLowerCase()===access.owner)&&p.some(x=>x.role==='writer'&&x.emailAddress?.toLowerCase()===access.account));
}
export const reservation=(packageId,slot)=>JSON.stringify({version:1,purpose:'emprovex-d4-reservation',packageId,slot});
const jsonHeaders={'Content-Type':'application/json'};
export function createDriveInbox(request,config){
  const folders=config.folders,binding=config.binding,rootId=config.rootId,maxPdf=config.rootId?10*1024*1024:500000,service=config.serviceAccess;
  const fields=service?serviceFields:legacyFields;
  const permitted=m=>service?servicePrivate(m,service):privateOwned(m);
  const child=(m,id)=>permitted(m)&&m.parents?.length===1&&m.parents[0]===id;
  check(!service||(rootId&&service.owner&&service.account&&service.owner!==service.account),'Acesso de serviço inválido');
  check(!rootId||idPattern.test(rootId)&&!Object.values(folders).includes(rootId),'Raiz inválida');
  check(typeof binding==='string'&&binding.length>0&&['Entrada','Pendentes','Concluídas'].every(n=>idPattern.test(folders?.[n]))&&new Set(Object.values(folders)).size===3,'Diretórios de integração inválidos');
  const api=(id,query='')=>files+'/'+encodeURIComponent(id)+(query?'?'+query:'');
  async function meta(id){
    check(idPattern.test(id),'ID inválido');
    const r=await request(api(id,'fields='+encodeURIComponent(fields)));
    checkResponse(r,'Metadados indisponíveis');return r.json();
  }
  async function folder(name){
    const m=await meta(folders[name]);
    check(permitted(m)&&m.id===folders[name]&&m.name===name&&m.mimeType===folderMime&&(rootId?child(m,rootId):m.appProperties?.prismaBinding===binding),'Pasta privada não autorizada');
    return m.id;
  }
  async function children(parent){
    const rows=[];let pageToken;const tokens=new Set();
    do{
      const q=new URLSearchParams({q:"'"+parent+"' in parents and trashed = false",fields:'nextPageToken,incompleteSearch,files('+fields+')',pageSize:'100',orderBy:'createdTime'});
      if(pageToken)q.set('pageToken',pageToken);
      const r=await request(files+'?'+q);checkResponse(r,'Listagem indisponível');
      const data=await r.json();check(Array.isArray(data.files)&&data.incompleteSearch!==true,'Listagem inválida ou incompleta');
      for(const m of data.files){check(child(m,parent)&&idPattern.test(m.id),'Arquivo fora da pasta privada');rows.push(m);}
      pageToken=data.nextPageToken;
      if(pageToken){check(typeof pageToken==='string'&&!tokens.has(pageToken)&&tokens.size<50,'Paginação inválida');tokens.add(pageToken);}
      check(rows.length<=1000,'Limite de itens da pasta excedido');
    }while(pageToken);
    return rows;
  }
  async function packageMeta(id){
    const m=await meta(id);
    check((m.mimeType===folderMime||service&&m.mimeType==='application/pdf')&&permitted(m)&&m.parents?.length===1&&Object.values(folders).includes(m.parents[0]),'Pacote fora do diretório autorizado');
    const name=Object.keys(folders).find(n=>folders[n]===m.parents[0]);await folder(name);
    return m;
  }
  async function bytes(m,max){
    check(Number(m.size)>0&&Number(m.size)<=max,'Tamanho inválido');
    const r=await request(api(m.id,'alt=media'));checkResponse(r,'Arquivo indisponível');check(r.body,'Arquivo indisponível');
    let size=0;const chunks=[];
    for await(const chunk of r.body){size+=chunk.length;check(size<=max,'Arquivo acima do limite');chunks.push(chunk);}
    check(size===Number(m.size),'Arquivo alterado durante leitura');return Buffer.concat(chunks);
  }
  async function output(parent,name,mime,content,role,replace=false,slot='receipt'){
    const digest=hash(content);
    const matches=(await children(parent)).filter(x=>x.name===name);
    check(matches.length<=1,'Nome de resultado duplicado');
    let old=matches[0];
    let reserved=false;
    if(service&&!old){
      const reservedName=slot==='receipt'?'reserva-resultado.json':'reserva-'+slot+'.json';
      const candidates=(await children(parent)).filter(x=>x.name===reservedName);
      check(candidates.length===1,'Reserva de resultado ausente ou duplicada; publicar pelo remetente.');
      old=candidates[0];
      check(old.mimeType==='application/json'&&Buffer.from(await bytes(old,1000)).toString('utf8')===reservation(parent,slot),'Reserva de resultado divergente');
      reserved=true;
    }
    if(old&&!reserved){
      check(old.mimeType===mime&&old.appProperties?.integrationRole===role&&old.appProperties?.integrationPackage===parent,'Arquivo de resultado não pertence ao executor');
      if(old.appProperties.integrationDigest===digest&&Buffer.from(await bytes(old,Math.max(content.length,1))).equals(content))return old.id;
      check(replace,'Resultado documental divergente');
    }
    let id=old?.id;
    if(!id){
      check(!service,'Conta de serviço não cria arquivos no Meu Drive');
      const reserved=await request(files+'/generateIds?count=1&space=drive');check(reserved.ok,'Reserva de ID falhou');
      id=(await reserved.json()).ids?.[0];check(idPattern.test(id),'ID de resultado inválido');
    }
    const props={integrationRole:role,integrationPackage:parent,integrationDigest:digest};
    const metadata=old?{...(reserved?{name,mimeType:mime}:{}),appProperties:props}:{id,name,parents:[parent],mimeType:mime,appProperties:props};
    const boundary='emprovex-'+randomUUID();
    const body=Buffer.concat([Buffer.from('--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(metadata)+'\r\n--'+boundary+'\r\nContent-Type: '+mime+'\r\n\r\n'),content,Buffer.from('\r\n--'+boundary+'--\r\n')]);
    const res=await request(upload+(old?'/'+encodeURIComponent(id):'')+'?uploadType=multipart',{method:old?'PATCH':'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body});
    check(res.ok,'Resultado não gravado');
    const stored=await meta(id);check(child(stored,parent)&&stored.name===name&&stored.mimeType===mime&&stored.appProperties?.integrationDigest===digest&&Buffer.from(await bytes(stored,content.length)).equals(content),'Releitura do resultado divergente');
    return id;
  }
  return {
    async verifyFolders(){
      check(rootId,'Raiz obrigatória');const root=await meta(rootId);
      check(permitted(root)&&root.id===rootId&&root.name==='Integração ChatGPT–EMPROVEX'&&root.mimeType===folderMime,'Raiz privada divergente');
      for(const name of Object.keys(folders))await folder(name);
    },
    async verifyProbe(id,digest){
      check(rootId&&/^[a-f0-9]{64}$/.test(digest),'Prova externa inválida');
      const m=await meta(id);check(child(m,rootId)&&m.id===id&&m.mimeType==='application/pdf','Prova externa fora da raiz');
      check(hash(await bytes(m,maxPdf))===digest,'Prova externa divergente');return true;
    },
    async prepareLoosePdfs(workspace,ug){
      check(rootId&&workspace==='hgesm-aprov'&&ug==='160416','Escopo de entrada inválido');
      if(service)return; // Service mode reads loose PDFs directly, without creating folders.
      const parent=await folder('Entrada'),rows=await children(parent);
      // Normalize only privately owned PDFs. Incomplete uploads are never executed.
      const loose=rows.filter(m=>m.mimeType==='application/pdf'&&Number(m.size)>5&&Number(m.size)<=maxPdf).slice(0,5);
      for(const m of loose){
        check(Number(m.size)>5&&Number(m.size)<=maxPdf,'PDF avulso acima do limite');
        const name='NF-'+m.id,existing=rows.filter(x=>x.name===name);
        check(existing.length<=1,'Pacote duplicado');let id=existing[0]?.id;
        if(id){check(existing[0].mimeType===folderMime&&existing[0].appProperties?.looseSource===m.id,'Pacote avulso divergente');}
        else{
          const reserve=await request(files+'/generateIds?count=1&space=drive');checkResponse(reserve,'Reserva indisponível');id=(await reserve.json()).ids?.[0];check(idPattern.test(id),'Reserva inválida');
          const made=await request(files,{method:'POST',headers:jsonHeaders,body:JSON.stringify({id,name,parents:[parent],mimeType:folderMime,appProperties:{looseSource:m.id}})});checkResponse(made,'Criação de pacote indisponível');
        }
        const target=await packageMeta(id);check(target.appProperties?.looseSource===m.id&&target.parents[0]===parent,'Pacote avulso divergente');
        const q=new URLSearchParams({addParents:id,removeParents:parent,fields});
        const moved=await request(api(m.id,q.toString()),{method:'PATCH',headers:jsonHeaders,body:'{}'});checkResponse(moved,'Movimentação do PDF indisponível');
      }
      // Recover a crash between moving the PDF and committing the manifest.
      const fresh=await children(parent);
      for(const pack of fresh.filter(m=>m.mimeType===folderMime&&idPattern.test(m.appProperties?.looseSource)).slice(0,5)){
        const filesIn=await children(pack.id);if(filesIn.some(m=>m.name==='solicitacao.json'))continue;
        const src=filesIn.find(m=>m.id===pack.appProperties.looseSource&&m.mimeType==='application/pdf');if(!src)continue;
        const content=await bytes(src,maxPdf),digest=hash(content);
        const manifest={version:1,id:'drive-'+hash(Buffer.from(src.id)),workspace,ug,origem:'drive',operacao:'pre-cadastrar-nf',parametros:{fileId:src.id,sha256:digest,documentoOrigem:'pdf'}};
        await output(pack.id,'solicitacao.json','application/json',Buffer.from(JSON.stringify(manifest)),'manifest');
      }
    },
    async list(name){
      const parent=await folder(name);
      // Only a package containing solicitacao.json is eligible. Incomplete uploads stay untouched.
      const rows=await children(parent);
      return rows.filter(m=>m.mimeType===folderMime||service&&m.mimeType==='application/pdf'&&Number(m.size)>5&&Number(m.size)<=maxPdf).map(m=>m.id);
    },
    async read(id){
      const pack=await packageMeta(id);
      if(service&&pack.mimeType==='application/pdf'){
        const content=await bytes(pack,maxPdf);
        return {version:1,id:'drive-'+hash(Buffer.from(id)),workspace:'hgesm-aprov',ug:'160416',origem:'drive',operacao:'pre-cadastrar-nf',parametros:{fileId:id,sha256:hash(content),documentoOrigem:'pdf'}};
      }
      const matches=(await children(id)).filter(x=>x.name==='solicitacao.json');
      if(matches.length>1)return null;
      check(matches.length===1,'Pacote ainda sem solicitacao.json');
      if(matches[0].mimeType!=='application/json')return null;
      const raw=await bytes(matches[0],64000);
      try{return JSON.parse(raw.toString('utf8'));}catch{return null;}
    },
    async readAnalysis(id){
      const pack=await packageMeta(id);
      if(pack.mimeType!==folderMime)return null;
      const matches=(await children(id)).filter(x=>x.name==='analise.json');
      if(!matches.length)return null;
      check(matches.length===1&&matches[0].mimeType==='application/json','Análise auxiliar inválida ou duplicada');
      const raw=await bytes(matches[0],64000);
      try{return JSON.parse(raw.toString('utf8'));}catch{return null;}
    },
    async readPdf(id,fileId){
      const pack=await packageMeta(id);const m=await meta(fileId);
      check((service&&pack.mimeType==='application/pdf'?fileId===id&&permitted(m)&&m.parents?.length===1&&Object.values(folders).includes(m.parents[0]):child(m,id))&&m.mimeType==='application/pdf'&&typeof m.name==='string'&&m.name.length<=180,'PDF fora do pacote privado');
      return {bytes:await bytes(m,maxPdf),name:m.name};
    },
    async writeResult(id,result){
      const pack=await packageMeta(id);
      if(service&&pack.mimeType==='application/pdf'){
        check(!(result.anexos||[]).length&&result.operacao==='pre-cadastrar-nf','Resultado avulso inválido');
        // A loose PDF is unchanged; its result is the durable Firestore receipt.
        return;
      }
      const attachments=[];
      for(const [index,a] of (result.anexos||[]).entries()){
        check(typeof a.nome==='string'&&a.nome.endsWith('.pdf')&&typeof a.base64==='string'&&a.base64.length<=Math.ceil(maxPdf/3)*4,'Anexo de resultado inválido');
        const content=Buffer.from(a.base64,'base64');check(content.length<=maxPdf&&hash(content)===a.sha256,'Hash de resultado divergente');
        // Stable name includes digest: replay cannot silently replace previously generated bytes.
        const name='resultado-'+(index+1)+'-'+a.sha256.slice(0,16)+'.pdf';
        const fileId=await output(id,name,'application/pdf',content,'pdf',false,'anexo-'+(index+1));
        attachments.push({nome:a.nome,arquivo:name,fileId,sha256:a.sha256});
      }
      const {anexos,...plain}=result;
      const json=Buffer.from(JSON.stringify({...plain,anexos:attachments},null,2));
      check(json.length<=500000,'Resultado acima do limite');
      await output(id,'resultado.json','application/json',json,'receipt',true);
    },
    async move(id,from,to){
      const [source,target]=await Promise.all([folder(from),folder(to)]),m=await packageMeta(id);
      if(m.parents[0]===target)return;
      check(m.parents[0]===source,'Pacote não pertence à origem');
      const q=new URLSearchParams({addParents:target,removeParents:source,fields});
      const r=await request(api(id,q.toString()),{method:'PATCH',headers:jsonHeaders,body:'{}'});
      check(r.ok,'Movimentação indisponível');
      const moved=await meta(id);check(child(moved,target),'Movimentação não confirmada');
    }
  };
}
