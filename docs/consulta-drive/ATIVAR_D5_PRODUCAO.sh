#!/usr/bin/env bash
# Single administrative activation, run as the authorized project administrator.
# No credentials persisted, no IAM grants, no unrelated database/scheduler changes.
set -Eeuo pipefail
set +x
umask 077
P=gen-lang-client-0982077967
R=southamerica-east1
S=emprovex-cloudrun-candidate
DB=ai-studio-logsticahospital-3eeee498-faa1-4326-8f4f-95d34b382ec1
UG=160416
WS=hgesm-aprov
REPO=aprov-hgesm/Controles-de-Empenhos---Aprov
SOURCE=3f297b6cdf307d2af30a0033314419d645503600
RULE_BLOB=06b302ed0a090b0a293a9581f845696aaf30047f
BASE_REV=$S-g3f297b6cdf30-71
TARGET=$S-d5-operacional-71
J=emprovex-entrada-2min
BACKUP=emprovex-backup-22h
SECRET=emprovex-entrada-config
CNPJ=09605231000101
CUTOFF=2026-12-11T22:21:10.000Z
FOLDER="${1:?Informe o ID da pasta privada Notas Fiscais conferida}"
[[ "$FOLDER" =~ ^[A-Za-z0-9_-]{6,200}$ ]]
D=$(mktemp -d)
ARMED=0
g(){ gcloud "$@" --project="$P"; }
api(){ curl -fsS --max-time 45 -H "Authorization: Bearer $(g auth print-access-token)" "$@"; }
fail(){ echo "BLOQUEIO: $*" >&2; exit 1; }
cleanup(){
 rc=$?
 if ((rc!=0)); then
  if ((ARMED)); then g scheduler jobs pause "$J" --location="$R" --quiet >/dev/null 2>&1 || echo "ATENÇÃO: confirme manualmente a pausa de $J." >&2; fi
  echo "Ativação não confirmada. Não reverta o registro fiscal nem a revisão por conta própria. Nenhum outro job foi modificado." >&2
 fi
 rm -rf "$D"
 exit "$rc"
}
trap cleanup EXIT
trap 'echo "Falha na etapa da linha $LINENO (sem exibir credenciais)." >&2' ERR
command -v jq >/dev/null
command -v gh >/dev/null
command -v git >/dev/null
gh auth status --hostname github.com >/dev/null 2>&1 || fail 'Autenticação GitHub necessária: gh auth login --hostname github.com'
echo '1/6 — conferindo versão, autorização e configuração existente'
g run services describe "$S" --region="$R" --format=json > "$D/service.json"
LIVE=$(jq -er '[.status.traffic[]|select(.percent==100)|.revisionName] | if length==1 then .[0] else error("tráfego dividido") end' "$D/service.json")
[[ "$LIVE" == "$BASE_REV" || "$LIVE" == "$TARGET" ]] || fail 'A revisão servida não é a revisão 71 esperada nem sua ativação.'
g run revisions describe "$BASE_REV" --region="$R" --format=json > "$D/base.json"
IMAGE=$(jq -er '.spec.containers[0].image' "$D/base.json")
[[ "$IMAGE" == southamerica-east1-docker.pkg.dev/"$P"/emprovex/emprovex@sha256:* ]] || fail 'Imagem divergente.'
DIGEST=$(g artifacts docker images describe "southamerica-east1-docker.pkg.dev/$P/emprovex/emprovex:$SOURCE" --format='value(image_summary.digest)')
[[ "$IMAGE" == *"@$DIGEST" && "$DIGEST" =~ ^sha256:[a-f0-9]{64}$ ]] || fail 'Imagem não corresponde ao código publicado.'
UID_FOUNDER=$(jq -er '.spec.containers[0].env[]|select(.name=="PRISMA_D4_FOUNDER_UID")|.value' "$D/base.json")
[[ "$UID_FOUNDER" =~ ^[A-Za-z0-9_-]{6,128}$ ]]
SA="emprovex-run-runtime@$P.iam.gserviceaccount.com"
jq -e --arg sa "$SA" '.spec.serviceAccountName==$sa and ([.spec.containers[0].env[]|select(.name=="PRISMA_BACKUP_COPY_ENABLED" and .value=="1")]|length)==1' "$D/base.json" >/dev/null
g scheduler jobs describe "$J" --location="$R" --format=json > "$D/job.json"
g scheduler jobs describe "$BACKUP" --location="$R" --format=json > "$D/backup.json"
jq -e --arg sa "emprovex-entrada-scheduler@$P.iam.gserviceaccount.com" '
 .schedule=="*/2 * * * *" and .timeZone=="America/Sao_Paulo" and (.state=="PAUSED" or .state=="ENABLED") and
 .httpTarget.httpMethod=="POST" and .httpTarget.uri=="https://emprovex-cloudrun-candidate-kvcz7oikxq-rj.a.run.app/api/admin/consulta-drive/agendador" and
 .httpTarget.oidcToken.serviceAccountEmail==$sa and .httpTarget.oidcToken.audience==.httpTarget.uri
' "$D/job.json" >/dev/null || fail 'Agendador Entrada divergente.'
jq -e '.state=="ENABLED" and .schedule=="0 22 * * *" and .timeZone=="America/Sao_Paulo"' "$D/backup.json" >/dev/null || fail 'Backup existente não está no estado esperado.'
BASE="https://firestore.googleapis.com/v1/projects/$P/databases/$DB/documents"
SCOPE="projects/$P/databases/$DB/documents/workspaces/$WS"
AUTH="$BASE/workspaces/$WS/integrationRequests/d4-authorization"
GATE="$BASE/workspaces/$WS/settings/fiscalReceiptV2"
api "$AUTH" > "$D/auth.json"
jq -e --arg uid "$UID_FOUNDER" '.fields.authorized.booleanValue==true and .fields.uid.stringValue==$uid and (.fields.version.stringValue|startswith("service-v1:")) and .fields.pilotVersion.stringValue==.fields.version.stringValue' "$D/auth.json" >/dev/null || fail 'Autorização permanente não corresponde ao fundador.'
api "$BASE/workspaces/$WS/settings/documentStorage" > "$D/storage.json"
jq -e --arg folder "$FOLDER" --arg ws "$WS" '.fields.provider.stringValue=="google-drive" and .fields.status.stringValue=="configured" and .fields.workspaceId.stringValue==$ws and .fields.accountEmail.stringValue=="aprov1hgesm@gmail.com" and .fields.invoicesFolderId.stringValue==$folder' "$D/storage.json" >/dev/null || fail 'Pasta fiscal não corresponde ao armazenamento oficial.'
jq -n --arg ug "$UG" --arg cnpj "$CNPJ" --arg folder "$FOLDER" '{fields:{enabled:{booleanValue:true},ug:{stringValue:$ug},recipientCnpj:{stringValue:$cnpj},invoicesFolderId:{stringValue:$folder}}}' > "$D/gate-new.json"
code=$(curl -sS --max-time 45 -o "$D/gate-old.json" -w '%{http_code}' -H "Authorization: Bearer $(g auth print-access-token)" "$GATE")
if [[ "$code" == 200 ]]; then
 jq -e --slurpfile want "$D/gate-new.json" '.fields==$want[0].fields' "$D/gate-old.json" >/dev/null || fail 'Registro fiscal pré-existente divergente; não sobrescrever.'
 [[ "$LIVE" == "$TARGET" ]] || fail 'Registro fiscal existe, mas revisão operacional não está ativa.'
elif [[ "$code" != 404 ]]; then fail "Consulta fiscal HTTP $code"; fi
if [[ $(jq -r .state "$D/job.json") == ENABLED ]]; then
 [[ "$code" == 200 && $(jq -r .fields.runEnabled.booleanValue "$D/auth.json") == true ]] || fail 'Agendador já habilitado sem configuração esperada; interromper.'
fi

echo '2/6 — reconciliar somente o delta fiscal com as regras ativas e preparar política privada'
gh api "repos/$REPO/git/blobs/$RULE_BLOB" --jq .content | base64 -d > "$D/firestore.rules"
[[ $(git hash-object "$D/firestore.rules") == "$RULE_BLOB" ]] || fail 'Integridade das Rules divergente.'
RULES="https://firebaserules.googleapis.com/v1"
RELEASE="projects/$P/releases/cloud.firestore/$DB"
api "$RULES/$RELEASE" > "$D/release-before.json"
OLD_RULESET=$(jq -er .rulesetName "$D/release-before.json")
api "$RULES/$OLD_RULESET" > "$D/old-ruleset.json"
jq -e '.source.files|length==1' "$D/old-ruleset.json" >/dev/null || fail 'Release atual contém múltiplos arquivos de regras; não substituir automaticamente.'
jq -erj '.source.files[0].content | select(type=="string" and length>0)' "$D/old-ruleset.json" > "$D/rules-old.txt"
BASE_RULE_BLOB=d7d0053852d7da2cc7f2388ed6fc4bd436d59a65
gh api "repos/$REPO/git/blobs/$BASE_RULE_BLOB" --jq .content | base64 -d > "$D/rules-base.txt"
[[ $(git hash-object "$D/rules-base.txt") == "$BASE_RULE_BLOB" ]] || fail 'Integridade da base de Rules divergente.'
# The exact active ruleset was inspected on the administrator's Cloud Shell.
# It predates the billing/telemetry changes in GitHub. Apply ONLY the D5
# fiscal delta to those existing rules, not the entire GitHub candidate.
REVIEWED_RULESET="projects/$P/rulesets/1724f79b-bd5e-4f2f-8f05-3a589cad24d3"
REVIEWED_BLOB=51f98bc307acdeafd4ae9c377393f3d9793c601e
api "$RULES/$REVIEWED_RULESET" > "$D/reviewed.json"
jq -e '.source.files|length==1' "$D/reviewed.json" >/dev/null
jq -erj '.source.files[0].content | select(type=="string" and length>0)' "$D/reviewed.json" > "$D/reviewed.rules"
[[ $(git hash-object "$D/reviewed.rules") == "$REVIEWED_BLOB" ]] || fail 'Ruleset analisado não corresponde ao hash confirmado.'
# Reconcile the five approved changes using unique text anchors, not line offsets.
# Pin the live bytes, normalize line endings, preserve all other content.
python3 - "$D" <<'D5_RECONCILE'
import json, pathlib, sys
d = pathlib.Path(sys.argv[1])
changes = json.loads("[[\"    match /workspaces/{workspaceId}/empenhos/{id} {\\n\",\"    // Fiscal activation is IAM-only. Before it exists, the legacy flow is unchanged.\\n    function fiscalServerRequired(workspaceId) {\\n      return workspaceId == 'hgesm-aprov' && exists(/databases/$(database)/documents/workspaces/$(workspaceId)/settings/fiscalReceiptV2);\\n    }\\n    function preservesFiscalReceipt() {\\n      return !request.resource.data.diff(resource.data).affectedKeys().hasAny([\\n        'id','recordKey','supplier','supplierCnpj','empenhoId','issueDate','items','totalValue','registeredAt',\\n        'fiscalSeries','fiscalSeriesVerified','fiscalUg','fiscalFingerprint','fiscalChannel','fiscalDriveService','fiscalOrigin'\\n      ]) && (!('fiscalFingerprint' in resource.data) ||\\n        !request.resource.data.diff(resource.data).affectedKeys().hasAny(['notaFiscalPdf','notaFiscalPdfVersions']));\\n    }\\n    match /workspaces/{workspaceId}/integrationRequests/{id} { allow read, write: if false; }\\n    match /workspaces/{workspaceId}/fiscalQueue/{id} { allow read, write: if false; }\\n    match /workspaces/{workspaceId}/fiscalNumberLocks/{id} { allow read, write: if false; }\\n    match /workspaces/{workspaceId}/fiscalPdfLocks/{id} { allow read, write: if false; }\\n    match /workspaces/{workspaceId}/fiscalPdfStaging/{id} { allow read, write: if false; }\\n\\n    match /workspaces/{workspaceId}/empenhos/{id} {\\n\"],[\"    match /workspaces/{workspaceId}/invoices/{id} {\\n      allow read: if canAccessWorkspace(workspaceId);\\n      allow create: if canAccessWorkspace(workspaceId)\\n        && validInvoiceCreate(workspaceId, id);\\n      allow update: if canAccessWorkspace(workspaceId)\\n        && validInvoiceUpdate(workspaceId, id);\\n      allow delete: if canAccessWorkspace(workspaceId)\\n        && validInvoiceDelete(workspaceId, id);\\n    }\\n\",\"    match /workspaces/{workspaceId}/invoices/{id} {\\n      allow read: if canAccessWorkspace(workspaceId);\\n      allow create: if canAccessWorkspace(workspaceId)\\n        && !fiscalServerRequired(workspaceId)\\n        && validInvoiceCreate(workspaceId, id);\\n      allow update: if canAccessWorkspace(workspaceId)\\n        && (!fiscalServerRequired(workspaceId) || preservesFiscalReceipt())\\n        && validInvoiceUpdate(workspaceId, id);\\n      allow delete: if canAccessWorkspace(workspaceId)\\n        && !fiscalServerRequired(workspaceId)\\n        && validInvoiceDelete(workspaceId, id);\\n    }\\n\"],[\"      allow create: if id != 'termoRecebimentoCounter'\\n\",\"      allow create: if id != 'fiscalReceiptV2' && id != 'termoRecebimentoCounter'\\n\"],[\"      allow update: if id != 'termoRecebimentoCounter'\\n\",\"      allow update: if id != 'fiscalReceiptV2' && id != 'termoRecebimentoCounter'\\n\"],[\"      allow delete: if id != 'termoRecebimentoCounter'\\n\",\"      allow delete: if id != 'fiscalReceiptV2' && id != 'termoRecebimentoCounter'\\n\"]]")
changes = [(a.encode(), b.encode()) for a, b in changes]
# Universal newlines: the hash-pinned deployed file can have CRLF or mixed
# endings even when the normalized diff shown in the terminal is identical.
def normalized(source):
    return source.replace(b"\r\n", b"\n").replace(b"\r", b"\n")
def apply(source, edits):
    for old, new in edits:
        if source.count(old) != 1:
            raise SystemExit("BLOQUEIO: trecho fiscal ausente ou duplicado após normalização: " + old.splitlines()[0].decode())
        source = source.replace(old, new, 1)
    return source
base = (d / "rules-base.txt").read_bytes()
approved = (d / "firestore.rules").read_bytes()
if apply(base, changes) != approved:
    raise SystemExit("BLOQUEIO: delta não reproduz exatamente o PR aprovado.")
live_raw = (d / "reviewed.rules").read_bytes()
live = normalized(live_raw)
result = apply(live, changes)
if apply(result, [(b, a) for a, b in reversed(changes)]) != live:
    raise SystemExit("BLOQUEIO: reversão do delta não reproduz o conteúdo da base ativa.")
# The only permissible non-fiscal difference is the encoding of line endings.
(d / "firestore.rules").write_bytes(result)
print("Cinco alterações fiscais verificadas; demais regras preservadas.")
D5_RECONCILE
if cmp -s "$D/firestore.rules" "$D/rules-old.txt"; then
 NEW_RULESET="$OLD_RULESET"
elif [[ "$OLD_RULESET" == "$REVIEWED_RULESET" ]] && cmp -s "$D/reviewed.rules" "$D/rules-old.txt"; then
 echo "Rules ativas verificadas. Aplicando exclusivamente o delta fiscal do PR #589."
 jq -n --rawfile rules "$D/firestore.rules" '{source:{files:[{name:"firestore.rules",content:$rules}]}}' > "$D/rules-request.json"
 api -X POST -H 'Content-Type: application/json' --data-binary @"$D/rules-request.json" "$RULES/projects/$P/rulesets" > "$D/rules-new.json"
 NEW_RULESET=$(jq -er .name "$D/rules-new.json")
else
 fail 'Rules ativas foram alteradas desde a análise; não substituir.'
fi
g secrets versions access latest --secret="$SECRET" > "$D/secret-old.json"
jq -e '.enabled==true and .accessMode=="service-account-v1" and (.folders|keys)==["Concluídas","Entrada","Pendentes"] and (.schedulerSubject|type)=="string"' "$D/secret-old.json" >/dev/null
# No historic exceptions at activation. A real acceptance package must be
# explicitly selected later, after checking the actual balance and receipt.
jq --arg cutoff "$CUTOFF" 'del(.liveIntakePermit) | .automaticIntake={enabled:true,admission:"private-drive",cutoff:$cutoff,acceptancePackageIds:[],maxPerRun:5}' "$D/secret-old.json" > "$D/secret-new.json"
if jq -e '.automaticIntake!=null' "$D/secret-old.json" >/dev/null; then
 jq -e --slurpfile want "$D/secret-new.json" '.automaticIntake==$want[0].automaticIntake' "$D/secret-old.json" >/dev/null || fail 'Política já existente diverge do corte; não sobrescrever.'
fi
if ! cmp -s <(jq -Sc . "$D/secret-old.json") <(jq -Sc . "$D/secret-new.json"); then
 g secrets versions add "$SECRET" --data-file="$D/secret-new.json" --quiet --format='value(name)' >/dev/null
fi
g secrets versions access latest --secret="$SECRET" > "$D/secret-check.json"
cmp -s <(jq -Sc . "$D/secret-new.json") <(jq -Sc . "$D/secret-check.json") || fail 'Política não persistida.'

echo '3/6 — criar revisão com flags operacionais, sem trocar o código'
if ! g run revisions describe "$TARGET" --region="$R" --format=json > "$D/target.json" 2>/dev/null; then
 [[ "$LIVE" == "$BASE_REV" ]] || fail 'Revisão de base divergente.'
 jq -e --arg rev "$BASE_REV" '.status.latestCreatedRevisionName==$rev' "$D/service.json" >/dev/null || fail 'Outra revisão foi criada simultaneamente.'
 g run deploy "$S" --region="$R" --image="$IMAGE" --service-account="$SA" \
   --revision-suffix=d5-operacional-71 --tag=d5-operacional --no-traffic --quiet \
   --update-env-vars="PRISMA_D4_ENABLED=1,PRISMA_D4_OPERATIONAL=1,PRISMA_D4_PREVIEW=0,PRISMA_FISCAL_CONFIRMATION=1,PRISMA_PAINEL_ATIVO=1,PRISMA_FUNDADOR_UID=$UID_FOUNDER,PRISMA_D4_FOUNDER_UID=$UID_FOUNDER,PRISMA_WORKSPACE=$WS,PRISMA_UG=$UG" >/dev/null
 g run revisions describe "$TARGET" --region="$R" --format=json > "$D/target.json"
fi
jq -e --arg image "$IMAGE" --arg sa "$SA" --arg uid "$UID_FOUNDER" --arg ug "$UG" --arg ws "$WS" '
 .spec.serviceAccountName==$sa and .spec.containers[0].image==$image and
 any(.status.conditions[]; .type=="Ready" and .status=="True") and
 ((.spec.containers[0].env|map({key:.name,value:(.value//"")})|from_entries) as $e |
 $e.PRISMA_D4_ENABLED=="1" and $e.PRISMA_D4_OPERATIONAL=="1" and $e.PRISMA_D4_PREVIEW=="0" and
 $e.PRISMA_FISCAL_CONFIRMATION=="1" and $e.PRISMA_PAINEL_ATIVO=="1" and
 $e.PRISMA_FUNDADOR_UID==$uid and $e.PRISMA_D4_FOUNDER_UID==$uid and
 $e.PRISMA_WORKSPACE==$ws and $e.PRISMA_UG==$ug and $e.PRISMA_BACKUP_COPY_ENABLED=="1")
' "$D/target.json" >/dev/null || fail 'Revisão operacional divergente.'
FILTER='(.spec.containers[0].env // []) | map(select(.name|IN("PRISMA_D4_ENABLED","PRISMA_D4_OPERATIONAL","PRISMA_D4_PREVIEW","PRISMA_FISCAL_CONFIRMATION","PRISMA_PAINEL_ATIVO","PRISMA_FUNDADOR_UID","PRISMA_D4_FOUNDER_UID","PRISMA_WORKSPACE","PRISMA_UG")|not)) | sort_by(.name)'
cmp -s <(jq -Sc "$FILTER" "$D/base.json") <(jq -Sc "$FILTER" "$D/target.json") || fail 'Outras variáveis do serviço foram alteradas.'
g run services describe "$S" --region="$R" --format=json > "$D/service-now.json"
TAG=$(jq -er '.status.traffic[]|select(.tag=="d5-operacional")|.url' "$D/service-now.json")
curl -fsS --retry 3 --max-time 20 "$TAG/api/health" >/dev/null
[[ $(curl -sS --max-time 20 -X POST -o /dev/null -w '%{http_code}' "$TAG/api/admin/consulta-drive/agendador") == 401 ]] || fail 'Proteção do agendador divergente.'

echo '4/6 — publicar Rules no banco operacional e promover a revisão'
api "$RULES/$RELEASE" > "$D/release-now.json"
[[ $(jq -r .rulesetName "$D/release-now.json") == "$OLD_RULESET" ]] || fail 'Rules alteradas por outra sessão.'
if [[ "$NEW_RULESET" != "$OLD_RULESET" ]]; then
 jq -n --arg name "$RELEASE" --arg rules "$NEW_RULESET" '{release:{name:$name,rulesetName:$rules},updateMask:"rulesetName"}' > "$D/release-request.json"
 api -X PATCH -H 'Content-Type: application/json' --data-binary @"$D/release-request.json" "$RULES/$RELEASE" > "$D/release-result.json"
fi
[[ $(api "$RULES/$RELEASE" | jq -r .rulesetName) == "$NEW_RULESET" ]] || fail 'Rules não confirmadas.'
if [[ "$LIVE" != "$TARGET" ]]; then
 g run services update-traffic "$S" --region="$R" --to-revisions="$TARGET=100" --quiet >/dev/null
fi
g run services describe "$S" --region="$R" --format=json | jq -e --arg rev "$TARGET" 'any(.status.traffic[]; .revisionName==$rev and .percent==100)' >/dev/null
curl -fsS --retry 3 --max-time 20 https://emprovex.com.br/api/health >/dev/null
[[ $(curl -sS -o /dev/null -w '%{http_code}' --max-time 20 -X POST https://emprovex.com.br/api/notas-fiscais/manual) == 401 ]] || fail 'Endpoint manual não protegido ou indisponível.'
echo "Revisão operacional: $TARGET (100%); Rules: $NEW_RULESET"

echo '5/6 — registrar configuração fiscal e habilitar autorização existente'
# Both changes in one Firestore commit. No NF, empenho, or historic data is written.
api "$AUTH" > "$D/auth-current.json"
jq -e --slurpfile old "$D/auth.json" '.fields.uid==$old[0].fields.uid and .fields.version==$old[0].fields.version and .fields.authorized.booleanValue==true and .fields.pilotVersion==.fields.version' "$D/auth-current.json" >/dev/null
AUTH_TIME=$(jq -er .updateTime "$D/auth-current.json")
if [[ "$code" == 404 ]]; then
 jq -n --slurpfile gate "$D/gate-new.json" --arg scope "$SCOPE" --arg at "$AUTH_TIME" '{writes:[{update:($gate[0]+{name:($scope+"/settings/fiscalReceiptV2")}),currentDocument:{exists:false}},{update:{name:($scope+"/integrationRequests/d4-authorization"),fields:{runEnabled:{booleanValue:true}}},updateMask:{fieldPaths:["runEnabled"]},currentDocument:{updateTime:$at}}]}' > "$D/commit.json"
else
 jq -n --arg scope "$SCOPE" --arg at "$AUTH_TIME" '{writes:[{update:{name:($scope+"/integrationRequests/d4-authorization"),fields:{runEnabled:{booleanValue:true}}},updateMask:{fieldPaths:["runEnabled"]},currentDocument:{updateTime:$at}}]}' > "$D/commit.json"
fi
api -X POST -H 'Content-Type: application/json' --data-binary @"$D/commit.json" "$BASE:commit" > "$D/commit-result.json"
api "$GATE" | jq -e --slurpfile want "$D/gate-new.json" '.fields==$want[0].fields' >/dev/null
api "$AUTH" | jq -e '.fields.runEnabled.booleanValue==true and .fields.authorized.booleanValue==true and .fields.pilotVersion==.fields.version' >/dev/null

echo '6/6 — reativar job existente e comprovar ciclo operacional'
ARMED=1
START=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)
if [[ $(g scheduler jobs describe "$J" --location="$R" --format='value(state)') == PAUSED ]]; then
 g scheduler jobs resume "$J" --location="$R" --quiet >/dev/null
fi
g scheduler jobs run "$J" --location="$R" --quiet >/dev/null
CYCLE="$BASE/workspaces/$WS/integrationRequests/d4-automatic-cycle"
OK=0
for i in $(seq 1 30); do
 if api "$CYCLE" > "$D/cycle.json" 2>/dev/null; then
  if jq -e --arg start "$START" '.fields.lastState.stringValue=="success" and (.fields.lastAt.stringValue >= $start) and .fields.leaseUntil.integerValue=="0"' "$D/cycle.json" >/dev/null; then OK=1; break; fi
 fi
 sleep 5
done
((OK)) || fail 'Ciclo automático ainda não comprovado; job será pausado por segurança.'
g scheduler jobs describe "$J" --location="$R" --format='yaml(state,schedule,timeZone,lastAttemptTime,status)'
g scheduler jobs describe "$BACKUP" --location="$R" --format=json > "$D/backup-after.json"
cmp -s <(jq -Sc '{state,schedule,timeZone,httpTarget}' "$D/backup.json") <(jq -Sc '{state,schedule,timeZone,httpTarget}' "$D/backup-after.json") || fail 'Configuração do backup mudou durante a ativação.'
jq '{lastAt:.fields.lastAt.stringValue,lastState:.fields.lastState.stringValue}' "$D/cycle.json"
echo "Backup 22h preservado. Corte: $CUTOFF. Histórico não autorizado: nenhuma exceção ao corte."
echo 'ATIVAÇÃO OPERACIONAL CONFIRMADA — aceite com NFs reais ainda separado.'
ARMED=0
