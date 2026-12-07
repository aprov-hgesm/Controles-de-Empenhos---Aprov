#!/usr/bin/env bash
# D4 only: separate Scheduler + secret resources. Does NOT deploy, enable or touch backup.
set -euo pipefail
set +x
umask 077
P=gen-lang-client-0982077967
R=southamerica-east1
SERVICE=emprovex-cloudrun-candidate
SA="emprovex-entrada-scheduler@$P.iam.gserviceaccount.com"
RUNTIME="emprovex-run-runtime@$P.iam.gserviceaccount.com"
JOB=emprovex-entrada-2min
URI=https://emprovex-cloudrun-candidate-kvcz7oikxq-rj.a.run.app/api/admin/consulta-drive/agendador
g(){ gcloud "$@" --project="$P"; }
test "$(g run services describe "$SERVICE" --region="$R" --format='value(status.url)')/api/admin/consulta-drive/agendador" = "$URI"
test "$(g run services describe "$SERVICE" --region="$R" --format='value(spec.template.spec.serviceAccountName)')" = "$RUNTIME"
# No changes to the old scheduler or old OAuth secrets.
if ! g iam service-accounts describe "$SA" >/dev/null 2>&1; then
 g iam service-accounts create emprovex-entrada-scheduler --display-name='EMPROVEX Entrada D4'
fi
SUB="$(g iam service-accounts describe "$SA" --format='value(uniqueId)')"
[[ "$SUB" =~ ^[0-9]{10,30}$ ]]
for s in emprovex-entrada-config emprovex-entrada-grant; do
 if ! g secrets describe "$s" >/dev/null 2>&1; then g secrets create "$s" --replication-policy=automatic; fi
 g secrets add-iam-policy-binding "$s" --member="serviceAccount:$RUNTIME" --role=roles/secretmanager.secretAccessor --quiet >/dev/null
done
g secrets add-iam-policy-binding emprovex-entrada-grant --member="serviceAccount:$RUNTIME" --role=roles/secretmanager.secretVersionAdder --quiet >/dev/null
if ! g scheduler jobs describe "$JOB" --location="$R" >/dev/null 2>&1; then
 g scheduler jobs create http "$JOB" --location="$R" --schedule='*/2 * * * *' --time-zone=America/Sao_Paulo --uri="$URI" --http-method=POST --oidc-service-account-email="$SA" --oidc-token-audience="$URI" --attempt-deadline=300s --max-retry-attempts=0
 g scheduler jobs pause "$JOB" --location="$R"
fi
g scheduler jobs describe "$JOB" --location="$R" --format=json | python3 -c 'import sys,json; j=json.load(sys.stdin); uri,sa=sys.argv[1:]; h=j["httpTarget"]; assert j["state"]=="PAUSED" and j["schedule"]=="*/2 * * * *" and j["timeZone"]=="America/Sao_Paulo" and h["uri"]==uri and h["httpMethod"]=="POST" and h["oidcToken"]["serviceAccountEmail"]==sa and h["oidcToken"]["audience"]==uri' "$URI" "$SA"
if [[ -n "$(g secrets versions list emprovex-entrada-config --format='value(name)' --limit=1)" ]]; then
 echo 'Configuração existente preservada.'; exit 0
fi
# All folder IDs and the external probe hash are supplied locally; never commit them.
CLIENT="${D4_CLIENT:-}"; MODE="${D4_MODE:-}"
[[ -n "$CLIENT" ]] || read -rp 'Client ID OAuth web (produção/interno): ' CLIENT
[[ -n "$MODE" ]] || read -rp 'Modo (production/internal): ' MODE
[[ "$MODE" == production || "$MODE" == internal ]]
[[ "$CLIENT" =~ ^[0-9]+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$ ]]
ROOT="${D4_ROOT:-}"; ENTRY="${D4_ENTRY:-}"; PENDING="${D4_PENDING:-}"; DONE="${D4_DONE:-}"; PROBE="${D4_PROBE:-}"; HASH="${D4_HASH:-}"; PACKAGE="${D4_PACKAGE:-}"; PDF="${D4_PDF:-}"
for v in ROOT ENTRY PENDING DONE PROBE HASH PACKAGE PDF; do [[ -n "${!v}" ]] || read -rp "$v: " "$v"; done
[[ "$HASH" =~ ^[a-f0-9]{64}$ ]]
read -rsp 'Client secret OAuth (não cole no chat): ' SECRET; echo
[[ "${#SECRET}" -ge 8 ]]
printf '%s' "$SECRET" | python3 -c 'import sys,re,json; client,mode,sub,root,entry,pending,done,probe,digest,package,pdf=sys.argv[1:]; ids=[root,entry,pending,done,probe,package,pdf]; assert len(set(ids))==7 and all(re.fullmatch(r"[A-Za-z0-9_-]{1,200}",x) for x in ids); print(json.dumps(dict(enabled=True,clientId=client,clientSecret=sys.stdin.read(),oauthMode=mode,schedulerSubject=sub,rootId=root,folders={"Entrada":entry,"Pendentes":pending,"Concluídas":done},probe=dict(id=probe,sha256=digest),pilot=dict(packageId=package,fileId=pdf,sha256=digest))))' "$CLIENT" "$MODE" "$SUB" "$ROOT" "$ENTRY" "$PENDING" "$DONE" "$PROBE" "$HASH" "$PACKAGE" "$PDF" | g secrets versions add emprovex-entrada-config --data-file=- --quiet >/dev/null
unset SECRET
echo 'Entrada preparada e PAUSED. Não altera backup ou tráfego. Flags e gate devem ser ativados somente após revisão e piloto.'
