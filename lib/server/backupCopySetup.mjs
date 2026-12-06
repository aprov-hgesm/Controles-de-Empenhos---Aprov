// Founder-only setup: one immutable folder identity, no token persisted.
import { privateDestination, reserveBackupCopyId } from '../backupConsultCopy.mjs';
import { validDriveId } from './backupCopyReservation.mjs';
const folderMime='application/vnd.google-apps.folder';
const fields='id,name,mimeType,parents,trashed,ownedByMe,driveId,appProperties,capabilities(canAddChildren)';
const json=value=>({headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});
function parse(doc,uid,workspaceId) {
  const f=doc?.fields;
  if(!f || f.uid?.stringValue!==uid || f.workspaceId?.stringValue!==workspaceId
    || !validDriveId(f.folderId?.stringValue) || typeof f.create?.booleanValue!=='boolean'
    || typeof f.ready?.booleanValue!=='boolean') throw Error('SETUP_MISMATCH');
  return {folderId:f.folderId.stringValue,create:f.create.booleanValue,ready:f.ready.booleanValue};
}
export async function readBackupCopySetup({store,settingsUrl,uid,workspaceId}) {
  const response=await store(settingsUrl+'/'+workspaceId,{method:'GET'});
  if(response.status===404)return null;
  if(!response.ok)throw Error('SETUP_UNAVAILABLE');
  return parse(await response.json(),uid,workspaceId);
}
async function findExisting(request) {
  let token='',found=null;
  const seen=new Set();
  do{
    if(seen.has(token))throw Error('FOLDER_LIST_INCONCLUSIVE');
    seen.add(token);
    const p=new URLSearchParams({q:"trashed = false and mimeType = '"+folderMime+"' and name = 'Consolidado de Dados'",
      spaces:'drive',pageSize:'100',fields:'nextPageToken,incompleteSearch,files('+fields+')'});
    if(token)p.set('pageToken',token);
    const data=await (await request('files?'+p)).json();
    if(data.incompleteSearch || !Array.isArray(data.files))throw Error('FOLDER_LIST_INCONCLUSIVE');
    for(const file of data.files){
      if(found || !validDriveId(file.id))throw Error('AMBIGUOUS_FOLDER');
      await privateDestination(request,file.id);
      found=file.id;
    }
    token=data.nextPageToken||'';
  }while(token);
  return found;
}
export async function ensureBackupCopySetup(input) {
  const {store,settingsUrl,uid,workspaceId,request,email}=input;
  const about=await (await request('about?fields=user(emailAddress)')).json();
  if(typeof about.user?.emailAddress!=='string' || about.user.emailAddress.trim().toLowerCase()!==email.trim().toLowerCase())throw Error('WRONG_DRIVE_ACCOUNT');
  const docUrl=settingsUrl+'/'+workspaceId;
  let config=await readBackupCopySetup(input);
  if(!config){
    const existing=await findExisting(request);
    const folderId=existing||await reserveBackupCopyId(request);
    const body={fields:{uid:{stringValue:uid},workspaceId:{stringValue:workspaceId},folderId:{stringValue:folderId},
      create:{booleanValue:!existing},ready:{booleanValue:false}}};
    const created=await store(settingsUrl+'?documentId='+encodeURIComponent(workspaceId),{method:'POST',...json(body)});
    if(created.ok)config=parse(await created.json(),uid,workspaceId);
    else if(created.status===409)config=await readBackupCopySetup(input);
    if(!config)throw Error('SETUP_UNAVAILABLE');
  }
  if(config.create&&!config.ready){
    const response=await request('files/'+encodeURIComponent(config.folderId)+'?fields='+encodeURIComponent(fields),{},[404]);
    if(response.status===404){
      // Reserve the folder ID before writing; concurrent retries use the same ID.
      const made=await request('files?ignoreDefaultVisibility=true&fields='+encodeURIComponent(fields),{
        method:'POST',...json({id:config.folderId,name:'Consolidado de Dados',mimeType:folderMime,
          appProperties:{ownerApp:'EMPROVEX',emprovexWorkspaceId:workspaceId,emprovexFolderRole:'backup-consult'}})
      },[409]);
      if(made.status!==409){
        const result=await made.json();
        if(result.id!==config.folderId)throw Error('FOLDER_ID_MISMATCH');
      }
    }
  }
  await privateDestination(request,config.folderId);
  if(!config.ready){
    // Only the ready bit changes, never the pinned identity.
    const ready=await store(docUrl+'?updateMask.fieldPaths=ready&currentDocument.exists=true',{
      method:'PATCH',...json({fields:{ready:{booleanValue:true}}})
    });
    if(!ready.ok)throw Error('SETUP_UNAVAILABLE');
    config=parse(await ready.json(),uid,workspaceId);
    if(!config.ready)throw Error('SETUP_UNAVAILABLE');
  }
  return config.folderId;
}
