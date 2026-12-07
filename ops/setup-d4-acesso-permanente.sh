#!/usr/bin/env bash
# Dedicated service principal only. No keys, no project role, no backup changes.
set +x
set -euo pipefail
P=gen-lang-client-0982077967
R=southamerica-east1
SA="emprovex-entrada-drive@$P.iam.gserviceaccount.com"
RUNTIME="emprovex-run-runtime@$P.iam.gserviceaccount.com"
g(){ gcloud "$@" --project="$P"; }
test "$(g scheduler jobs describe emprovex-entrada-2min --location="$R" --format='value(state)')" = PAUSED
test "$(g run services describe emprovex-cloudrun-candidate --region="$R" --format='value(spec.template.spec.serviceAccountName)')" = "$RUNTIME"
g services enable iamcredentials.googleapis.com drive.googleapis.com
if ! g iam service-accounts describe "$SA" >/dev/null 2>&1; then
 g iam service-accounts create emprovex-entrada-drive --display-name='EMPROVEX Entrada Drive'
fi
g iam service-accounts add-iam-policy-binding "$SA" --member="serviceAccount:$RUNTIME" --role=roles/iam.serviceAccountTokenCreator --quiet >/dev/null
# Do not print the existing OAuth config or modify the backup secrets.
g secrets versions access latest --secret=emprovex-entrada-config |
python3 -c 'import json,sys; v=json.load(sys.stdin); assert v["enabled"] is True and v["rootId"]; v["accessMode"]="service-account-v1"; print(json.dumps(v))' |
g secrets versions add emprovex-entrada-config --data-file=- --quiet >/dev/null
printf 'Identidade preparada: %s\nAgendador permanece PAUSADO.\n' "$SA"
