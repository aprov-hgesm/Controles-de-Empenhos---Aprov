import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(path,'utf8');
test('Comissões reuses the global notification with five seconds and visible error severity',()=>{
 const ui=read('features/receipt-pilot/ReceiptAdmin.tsx');
 const workspace=read('features/operational/components/OperationalWorkspace.tsx');
 assert.match(workspace,/<ReceiptPilot key=\{user.uid\} user=\{user\} showToast=\{showToast\}/);
 assert.match(ui,/showToast\(message,type,5000\)/);
 assert.match(ui,/catch\(e\)\{notify\(e instanceof Error\?e.message:'Falha na operação\.',\s*'error'\)/);
 assert.doesNotMatch(ui,/\{message&&<p role="status"/);
 assert.match(ui,/finishConsolidatedPdfs\(user,\{batchId:b.id\},b.documents.length,setProgress\)/);
 assert.match(ui,/notify\('Consolidados atualizados\.'\)/);
 assert.match(read('features/receipt-pilot/DesignationEmails.tsx'),/showToast\(message,'error',5000\)/);
});
test('global toast timer and animation agree; other areas retain four seconds and repeated messages restart',()=>{
 const app=read('app/login/page.tsx'),toast=read('components/layout/ToastNotification.tsx');
 assert.match(app,/durationMs = 4000/);
 assert.match(app,/clearTimeout\(toastTimerRef.current\)/);
 assert.match(app,/setToast\(\{ message, type, durationMs, sequence: \+\+toastSequenceRef.current \}\)/);
 assert.match(app,/\}, durationMs\)/);
 assert.match(toast,/key=\{toast.sequence \?\?/);
 assert.match(toast,/toast.durationMs === undefined \? TOAST_DURATION_SECONDS : toast.durationMs \/ 1000/);
 assert.match(toast,/const TOAST_DURATION_SECONDS = 4/);
 assert.match(toast,/fixed left-3 right-3 top-3 z-\[100\]/);
 assert.match(toast,/role=\{toast.type === 'error' \? 'alert' : 'status'\}/);
});
