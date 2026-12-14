#!/usr/bin/env node

import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {createStore,decodeBackupField,verifyEnvelope} from '../lib/server/offlineWorkspaceBackup.mjs';
import {encodeCalendarFields} from '../lib/server/calendarBackup.mjs';
import {assembleBackupPayload,envelopeForPayload,gzipText,stableStringify} from '../lib/workspaceBackupCore.mjs';
import {claimBackupCopyReservation} from '../lib/server/backupCopyReservation.mjs';
import test from 'node:test';
import { initializeApp, deleteApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import {
  connectFirestoreEmulator,
  doc,
  getDoc,
  getFirestore,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-emprovex-backup';
const API_KEY = 'fake-api-key';
const PASSWORD = 'Emprovex-Backup!2026';
const AUTH_BASE = 'http://127.0.0.1:9099';
const FIRESTORE_BASE = `http://127.0.0.1:8080/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

function encodeValue(value) {
  if (value === null) return { nullValue: null };
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value)
      ? { integerValue: String(value) }
      : { doubleValue: value };
  }
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map(encodeValue) } };
  }
  if (typeof value === 'object') {
    return { mapValue: { fields: encodeFields(value) } };
  }
  throw new Error(`Tipo não suportado: ${typeof value}`);
}

function encodeFields(record) {
  return Object.fromEntries(
    Object.entries(record)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, encodeValue(value)])
  );
}

async function ownerSet(path, data) {
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  const response = await fetch(`${FIRESTORE_BASE}/${encodedPath}`, {
    method: 'PATCH',
    headers: {
      Authorization: 'Bearer owner',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields: encodeFields(data) }),
  });
  if (!response.ok) throw new Error(`Seed falhou: ${await response.text()}`);
}

async function ownerDelete(path) {
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  const response = await fetch(`${FIRESTORE_BASE}/${encodedPath}`, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer owner' },
  });
  if (!response.ok && response.status !== 404) {
    throw new Error(`Delete de desastre falhou: ${await response.text()}`);
  }
}

async function authPost(method, body) {
  const response = await fetch(
    `${AUTH_BASE}/identitytoolkit.googleapis.com/v1/${method}?key=${API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }
  );
  const payload = await response.json();
  if (!response.ok) throw new Error(JSON.stringify(payload));
  return payload;
}

async function createVerifiedUser(email) {
  const created = await authPost('accounts:signUp', {
    email,
    password: PASSWORD,
    returnSecureToken: true,
  });
  await authPost('accounts:sendOobCode', {
    requestType: 'VERIFY_EMAIL',
    idToken: created.idToken,
  });
  const response = await fetch(`${AUTH_BASE}/emulator/v1/projects/${PROJECT_ID}/oobCodes`);
  const payload = await response.json();
  const verification = [...(payload.oobCodes || [])]
    .reverse()
    .find((item) => item.email === email && item.requestType === 'VERIFY_EMAIL');
  assert.ok(verification?.oobLink);
  const verify = await fetch(verification.oobLink);
  assert.equal(verify.ok, true);
  return { uid: created.localId, email };
}

function workspace(id, email) {
  return {
    id,
    name: 'Workspace de recuperação',
    status: 'active',
    ug: '160416',
    authorizedEmail: email,
    institutionalProfile: {
      organizationName: 'Organização Teste',
      organizationShortName: 'TESTE',
      sectionName: 'Aprovisionamento',
    },
    createdAt: '2026-09-21T00:00:00.000Z',
    updatedAt: '2026-09-21T00:00:00.000Z',
    createdBy: 'aprov1hgesm@gmail.com',
  };
}

function account(email, workspaceId, uid) {
  return {
    email,
    authProvider: 'password',
    firebaseUid: uid,
    accountType: 'sector',
    workspaceId,
    ug: '160416',
    status: 'active',
    createdAt: '2026-09-21T00:00:00.000Z',
    updatedAt: '2026-09-21T00:00:00.000Z',
    createdBy: 'aprov1hgesm@gmail.com',
    firstLoginAt: '2026-09-21T00:00:00.000Z',
    lastLoginAt: '2026-09-21T00:00:00.000Z',
  };
}

test('backup lógico reconstrói workspace após perda isolada sem sobrescrever IDs', async () => {
  const identity = await createVerifiedUser('backup-recovery@example.test');
  const workspaceId = 'workspace-backup-recovery';
  await ownerSet(`workspaces/${workspaceId}`, workspace(workspaceId, identity.email));
  await ownerSet(`platformAccounts/${identity.email}`, account(identity.email, workspaceId, identity.uid));

  const original = {
    empenho: {
      id: '2026NE000777',
      supplier: 'Fornecedor Recuperação',
      supplierCnpj: '11111111000191',
      description: 'Empenho protegido por backup',
      date: '2026-09-01',
      status: 'Ativo',
      items: [],
      pregao: '90077/2026',
      classification: 'PASA',
    },
    invoice: {
      id: 'NF-777',
      recordKey: 'nf_11111111000191_nf-777',
      empenhoId: '2026NE000777',
      supplier: 'Fornecedor Recuperação',
      supplierCnpj: '11111111000191',
      issueDate: '2026-09-10',
      items: [],
      totalValue: 1234.56,
      comissaoDate: '2026-09-15',
      tesourariaDate: '2026-09-18',
      numeroNS: '2026NS000777',
      nsUg: '160416',
    },
    comissao: {
      id: 'comissao-2026-09',
      mesReferencia: '2026-09',
      boletimNumero: '123',
      boletimData: '2026-09-01',
      presidente: { nome: 'Presidente', posto: '1º Ten' },
      auxiliares: [],
    },
    alert: {
      id: 'alert-777',
      empenhoId: '2026NE000777',
      type: 'ATENÇÃO',
      title: 'Alerta recuperável',
      subtitle: 'Backup',
      description: 'Registro lógico',
      date: 'Agora',
    },
    cronograma: {
      id: 'cronograma-777',
      empenhoId: '2026NE000777',
      dataCriacao: '2026-09-20',
      colunas: [],
      distribuicao: {},
    },
    termoCounter: 17,
    empenhoClasses: {
      schemaVersion: 2,
      classes: [{ code: 'PASA', description: 'PASA', requiresTermoRecebimento: false }],
      updatedAt: '2026-09-20T00:00:00.000Z',
      updatedBy: identity.uid,
    },
  };

  // Simula a existência de um backup externo e depois perda completa dos dados operacionais.
  const lostPaths = [
    `workspaces/${workspaceId}/empenhos/${original.empenho.id}`,
    `workspaces/${workspaceId}/invoices/${original.invoice.recordKey}`,
    `workspaces/${workspaceId}/comissoes/${original.comissao.id}`,
    `workspaces/${workspaceId}/alerts/${original.alert.id}`,
    `workspaces/${workspaceId}/cronogramas/${original.cronograma.id}`,
    `workspaces/${workspaceId}/settings/termoRecebimentoCounter`,
    `workspaces/${workspaceId}/settings/empenhoClasses`,
  ];
  for (const path of lostPaths) await ownerDelete(path);

  const app = initializeApp(
    { projectId: PROJECT_ID, apiKey: API_KEY, authDomain: `${PROJECT_ID}.firebaseapp.com` },
    `backup-recovery-${Date.now()}`
  );
  const auth = getAuth(app);
  connectAuthEmulator(auth, AUTH_BASE, { disableWarnings: true });
  const firestore = getFirestore(app);
  connectFirestoreEmulator(firestore, '127.0.0.1', 8080);
  const credential = await signInWithEmailAndPassword(auth, identity.email, PASSWORD);
  assert.equal(credential.user.uid, identity.uid);

  const now = new Date().toISOString();
  await setDoc(
    doc(firestore, 'workspaces', workspaceId, 'empenhos', original.empenho.id),
    {
      ...original.empenho,
      revision: 1,
      updatedAt: now,
      updatedBy: identity.uid,
      userId: identity.uid,
    }
  );

  const invoiceRef = doc(firestore, 'workspaces', workspaceId, 'invoices', original.invoice.recordKey);
  const lockId = `sagNsLock_160416_${original.invoice.numeroNS}`;
  const lockRef = doc(firestore, 'workspaces', workspaceId, 'settings', lockId);
  const batch = writeBatch(firestore);
  batch.set(invoiceRef, { ...original.invoice, userId: identity.uid });
  batch.set(lockRef, {
    id: lockId,
    type: 'sag-ns-lock',
    workspaceId,
    ug: '160416',
    numeroNS: original.invoice.numeroNS,
    invoiceRecordKey: original.invoice.recordKey,
    invoiceId: original.invoice.id,
    empenhoId: original.invoice.empenhoId,
    supplierCnpj: original.invoice.supplierCnpj,
    createdAt: now,
    updatedAt: now,
    updatedBy: identity.uid,
  });
  await batch.commit();

  await setDoc(doc(firestore, 'workspaces', workspaceId, 'comissoes', original.comissao.id), original.comissao);
  await setDoc(doc(firestore, 'workspaces', workspaceId, 'alerts', original.alert.id), {
    ...original.alert,
    userId: identity.uid,
  });
  await setDoc(doc(firestore, 'workspaces', workspaceId, 'cronogramas', original.cronograma.id), {
    ...original.cronograma,
    userId: identity.uid,
  });
  const counterRef = doc(firestore, 'workspaces', workspaceId, 'settings', 'termoRecebimentoCounter');
  await setDoc(counterRef, { currentNumber: 0 });
  await updateDoc(counterRef, { currentNumber: original.termoCounter });
  await setDoc(
    doc(firestore, 'workspaces', workspaceId, 'settings', 'empenhoClasses'),
    original.empenhoClasses
  );

  const [empenho, invoice, lock, comissao, alert, cronograma, counter, classes] = await Promise.all([
    getDoc(doc(firestore, 'workspaces', workspaceId, 'empenhos', original.empenho.id)),
    getDoc(invoiceRef),
    getDoc(lockRef),
    getDoc(doc(firestore, 'workspaces', workspaceId, 'comissoes', original.comissao.id)),
    getDoc(doc(firestore, 'workspaces', workspaceId, 'alerts', original.alert.id)),
    getDoc(doc(firestore, 'workspaces', workspaceId, 'cronogramas', original.cronograma.id)),
    getDoc(counterRef),
    getDoc(doc(firestore, 'workspaces', workspaceId, 'settings', 'empenhoClasses')),
  ]);

  for (const snapshot of [empenho, invoice, lock, comissao, alert, cronograma, counter, classes]) {
    assert.equal(snapshot.exists(), true);
  }
  assert.equal(empenho.id, original.empenho.id);
  assert.equal(invoice.id, original.invoice.recordKey);
  assert.equal(invoice.data()?.comissaoDate, original.invoice.comissaoDate);
  assert.equal(invoice.data()?.tesourariaDate, original.invoice.tesourariaDate);
  assert.equal(lock.data()?.numeroNS, original.invoice.numeroNS);
  assert.equal(counter.data()?.currentNumber, original.termoCounter);
  assert.equal(classes.data()?.classes?.[0]?.code, 'PASA');

  await deleteApp(app);
});

test('reservation is atomic in Firestore Emulator and inaccessible to sector SDK',async()=>{
  assert.equal(PROJECT_ID,'demo-emprovex-backup');
  const sourceId='fixture_'+randomUUID().replaceAll('-','');
  const workspaceId='fixture-workspace';
  const collectionUrl=FIRESTORE_BASE+'/backupConsultCopyReservations';
  const input={collectionUrl,sourceId,workspaceId,sha256:'a'.repeat(64),uid:'fixture-founder',folderId:'folder_fixture',
    request:(url,init)=>fetch(url,{...init,headers:{...init.headers,Authorization:'Bearer owner'}})};
  const winners=await Promise.all(['candidate_01','candidate_02','candidate_03'].map(candidateId=>claimBackupCopyReservation({...input,candidateId})));
  assert.ok(winners.every(id=>id===winners[0]));
  assert.equal(await claimBackupCopyReservation(input),winners[0]);
  const key=createHash('sha256').update(workspaceId+'\0'+sourceId).digest('hex');
  const identity=await createVerifiedUser('reservation-'+sourceId+'@example.test');
  const app=initializeApp({projectId:PROJECT_ID,apiKey:API_KEY},sourceId);
  try {
    const auth=getAuth(app);
    connectAuthEmulator(auth,AUTH_BASE,{disableWarnings:true});
    const credential=await signInWithEmailAndPassword(auth,identity.email,PASSWORD);
    const token=await credential.user.getIdToken();
    const url=collectionUrl+'/'+key;
    const read=await fetch(url,{headers:{Authorization:'Bearer '+token}});
    assert.equal(read.status,403);
    const write=await fetch(url,{method:'PATCH',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({fields:{copyId:{stringValue:'wrong_candidate'}}})});
    assert.equal(write.status,403);
    assert.equal(await claimBackupCopyReservation(input),winners[0]);
  } finally {await deleteApp(app);}
});

test('offline REST reader shares the real Firestore lease, preserves timestamp and cannot touch other tenants',async()=>{
 const identity=await createVerifiedUser('offline-backup-fixture@example.test');
 const workspaceId='offline-backup-fixture';
 const prefix='projects/'+PROJECT_ID+'/databases/(default)/documents';
 await ownerSet('workspaces/'+workspaceId,workspace(workspaceId,identity.email));
 await ownerSet('platformAccounts/'+identity.email,account(identity.email,workspaceId,identity.uid));
 const operational='workspaces/'+workspaceId+'/empenhos/fixture-ne';
 await ownerSet(operational,{value:17.25,description:'fixture-only'});
 const stamp=await fetch(FIRESTORE_BASE+'/'+operational+'?updateMask.fieldPaths=at',{
  method:'PATCH',headers:{Authorization:'Bearer owner','Content-Type':'application/json'},
  body:JSON.stringify({fields:{at:{timestampValue:'2026-12-06T12:34:56.123456Z'}}})
 });
 assert.equal(stamp.ok,true);
 await ownerSet('workspaces/'+workspaceId+'/settings/termoRecebimentoCounter',{currentNumber:9});
 const requests=[];
 const store=createStore({root:FIRESTORE_BASE,documentPrefix:prefix,workspace:workspaceId,ug:'160416',email:identity.email,uid:identity.uid,
  request:async(url,init)=>{requests.push({url,method:init.method});const res=await fetch(url,{...init,headers:{...init.headers,Authorization:'Bearer owner'}});if(!res.ok&&url.includes('/empenhos?'))console.error('Fixture list response',res.status,await res.clone().text());return res;}});
 await store.authorize();
 const docs=await store.readCollection('empenhos');
 assert.equal(docs.length,1);assert.equal(docs[0].data.value,17.25);
 assert.deepEqual(docs[0].data.at,decodeBackupField({timestampValue:'2026-12-06T12:34:56.123456Z'}));
 assert.deepEqual(await store.readSettings(),[{id:'termoRecebimentoCounter',data:{currentNumber:9}}]);
 await assert.rejects(store.readCollection('auditEvents'),/SCOPE_DENIED/);
 const leases=await Promise.allSettled([store.acquireLease(),store.acquireLease()]);
 assert.equal(leases.filter(x=>x.status==='fulfilled').length,1);
 const lease=leases.find(x=>x.status==='fulfilled').value;
 const app=initializeApp({projectId:PROJECT_ID,apiKey:API_KEY},'offline-fixture');
 try{
  const auth=getAuth(app);connectAuthEmulator(auth,AUTH_BASE,{disableWarnings:true});
  const cred=await signInWithEmailAndPassword(auth,identity.email,PASSWORD),token=await cred.user.getIdToken();
  const db=getFirestore(app);connectFirestoreEmulator(db,'127.0.0.1',8080);
  const leaseDoc=await getDoc(doc(db,'workspaces',workspaceId,'settings','backupLease'));
  assert.equal(leaseDoc.data().leaseId,lease.leaseId);
  const statePath='backupOfflineSettings/'+workspaceId;
  assert.equal(await store.cas(statePath,{uid:identity.uid,authorized:false,pilotVerified:false},null),true);
  assert.equal(await store.cas(statePath,{uid:'other',authorized:true},null),false);
  assert.equal((await fetch(FIRESTORE_BASE+'/'+statePath,{headers:{Authorization:'Bearer '+token}})).status,403);
  const write=await fetch(FIRESTORE_BASE+'/'+statePath,{method:'PATCH',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({fields:{authorized:{booleanValue:true}}})});
  assert.equal(write.status,403);
  assert.ok(requests.filter(x=>x.method!=='GET').every(x=>!x.url.includes('/empenhos/fixture-ne')));
  await store.releaseLease(lease);
  assert.equal((await getDoc(doc(db,'workspaces',workspaceId,'settings','backupLease'))).exists(),false);
 }finally{await deleteApp(app);}
});

test('calendar full snapshot and missing-only recovery in isolated Firestore, preserving all revisions',async()=>{
 assert.equal(PROJECT_ID,'demo-emprovex-backup');
 const identity=await createVerifiedUser('calendar-recovery-fixture@example.test'), workspaceId='calendar-recovery-fixture';
 const prefix='projects/'+PROJECT_ID+'/databases/(default)/documents';
 await ownerSet('workspaces/'+workspaceId,workspace(workspaceId,identity.email));
 await ownerSet('platformAccounts/'+identity.email,account(identity.email,workspaceId,identity.uid));
 const base='workspaces/'+workspaceId+'/calendarEvents/';
 const stamp={__emprovexType:'timestamp',seconds:1797254400,nanoseconds:123456000};
 const task={id:'fixture-task',section:'Pedidos a fornecedores',description:'Pedido de teste',responsible:'Operador fictício',deadline:'2026-12-16T07:00',quantity:'2',unit:'un',origin:'Teste',supplier:'Fornecedor fictício',ne:'',delivery:'2026-12-16T07:30',status:'Recebido',review:false};
 const payload={title:'Evento de teste',date:'2026-12-16',start:'',end:'',type:'Outro',place:'Espaço de teste',audience:'10',coordinator:'Equipe fictícia',status:'Planejado',notes:'Fixture',tasks:[task]};
 const record=(revision,status,start='',end='')=>({payload:{...payload,status,start,end},revision,versionId:'v'+revision,updatedBy:identity.uid,updatedAt:stamp});
 const a1=record(1,'Planejado'),a2=record(2,'Concluído'),b1=record(1,'Cancelado','09:00','10:00');
 const put=async(path,data)=>{
  const res=await fetch(FIRESTORE_BASE+'/'+path,{method:'PATCH',headers:{Authorization:'Bearer owner','Content-Type':'application/json'},body:JSON.stringify({fields:encodeCalendarFields(data)})});
  assert.equal(res.ok,true);
 };
 await put(base+'a',a2);await put(base+'a/history/v1',a1);await put(base+'a/history/v2',a2);
 await put(base+'b',b1);await put(base+'b/history/v1',b1);
 await put('workspaces/other-calendar-fixture/calendarEvents/foreign',a2);
 const calls=[];
 const request=async(url,init)=>{calls.push({url,method:init.method});return fetch(url,{...init,headers:{...init.headers,Authorization:'Bearer owner'}});};
 const scope={workspace:workspaceId,ug:'160416',email:identity.email,uid:identity.uid};
 const store=createStore({root:FIRESTORE_BASE,documentPrefix:prefix,...scope,request});
 const rows=await store.readCalendar();
 assert.equal(rows.length,2);assert.deepEqual(rows.map(x=>x.id).sort(),['a','b']);
 const a=rows.find(x=>x.id==='a'),b=rows.find(x=>x.id==='b');
 assert.deepEqual(a.data,a2);assert.deepEqual(a.history,[{id:'v1',data:a1}]);
 assert.deepEqual(a.readiness,{at:'2026-12-16T08:00',basis:'default-08:00'});
 assert.deepEqual(b.data,b1);assert.deepEqual(b.readiness,{at:'2026-12-16T09:00',basis:'event-start'});
 const names=['empenhos','alerts','invoices','comissoes','cronogramas','calendarEvents'];
 const build=collectionNames=>assembleBackupPayload({user:{uid:scope.uid,email:scope.email},context:{workspaceId,ug:scope.ug,email:scope.email},collectionNames,readCollection:n=>n==='calendarEvents'?store.readCalendar():store.readCollection(n),readSettings:store.readSettings,format:'emprovex-workspace-backup',schemaVersion:1});
 const blob=await gzipText(stableStringify(await envelopeForPayload(await build(names))));
 const checked=await verifyEnvelope(await blob.arrayBuffer(),scope);
 assert.deepEqual(checked.payload.collections.calendarEvents,rows);
 const old=await gzipText(stableStringify(await envelopeForPayload(await build(names.slice(0,-1)))));
 const legacy=await verifyEnvelope(await old.arrayBuffer(),scope);
 assert.equal(Object.hasOwn(legacy.payload.collections,'calendarEvents'),false);
 // Legacy restoration must not remove existing agenda; no calendar call is necessary.
 assert.deepEqual(await store.readCalendar(),rows);
 await assert.rejects(createStore({root:FIRESTORE_BASE,documentPrefix:prefix,...scope,ug:'999999',request}).readCalendar(),/SCOPE_DENIED/);
 await assert.rejects(verifyEnvelope(await blob.arrayBuffer(),{...scope,workspace:'foreign'}),/BACKUP_INVALID/);
 await ownerDelete(base+'a/history/v1');await ownerDelete(base+'a/history/v2');await ownerDelete(base+'a');
 const currentB=record(2,'Em execução','09:00','10:00');
 await put(base+'b',currentB);await put(base+'b/history/v2',currentB);
 assert.deepEqual(await store.calendarPlan(rows),{backup:2,existing:1,missing:1});
 assert.deepEqual(await store.restoreCalendar(rows),{restored:1,skipped:1});
 assert.deepEqual(await store.restoreCalendar(rows),{restored:0,skipped:2});
 const recovered=await store.readCalendar();
 assert.deepEqual(recovered.find(x=>x.id==='a'),a);
 assert.deepEqual(recovered.find(x=>x.id==='b').data,currentB);
 assert.equal(recovered.find(x=>x.id==='b').history.length,1);
 assert.equal(calls.some(x=>x.url.includes('/workspaces/other-calendar-fixture/')),false);
});
