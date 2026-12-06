#!/usr/bin/env bash
# One-time infrastructure bootstrap, NOT an application deployment or schedule activation.
# Run as project administrator, never in public CI; input the OAuth secret only in the hidden terminal prompt.
set -euo pipefail
set +x
umask 077
PROJECT=gen-lang-client-0982077967
REGION=southamerica-east1
RUNTIME="emprovex-run-runtime@${PROJECT}.iam.gserviceaccount.com"
SCHEDULER="emprovex-backup-scheduler@${PROJECT}.iam.gserviceaccount.com"
SERVICE=emprovex-cloudrun-candidate
JOB=emprovex-backup-22h
URI=https://emprovex-cloudrun-candidate-kvcz7oikxq-rj.a.run.app/api/admin/backup-offline
ROLE=emprovexBackupSchedulerRead
CONFIG=emprovex-backup-offline-config
GRANT=emprovex-backup-offline-grant
g(){ gcloud "$@" --project="$PROJECT"; }
[[ "$(gcloud config get-value project 2>/dev/null)" == "$PROJECT" ]] || { echo 'Selecione o projeto correto no Cloud Shell.'; exit 1; }
echo "Conta ativa: $(gcloud auth list --filter=status:ACTIVE --format='value(account)')"
[[ "$(g run services describe "$SERVICE" --region="$REGION" --format='value(status.url)')/api/admin/backup-offline" == "$URI" ]] || { echo 'URL direta de produção divergente; nenhuma alteração.'; exit 1; }
[[ "$(g run services describe "$SERVICE" --region="$REGION" --format='value(spec.template.spec.serviceAccountName)')" == "$RUNTIME" ]] || { echo 'Identidade runtime divergente.'; exit 1; }
echo 'Este procedimento cria apenas dois segredos dedicados, uma identidade Scheduler sem papéis operacionais, um job pausado e permissões mínimas.'
read -rp 'Digite CONFIGURAR-BACKUP-22H para prosseguir: ' confirmation
[[ "$confirmation" == CONFIGURAR-BACKUP-22H ]] || exit 1
read -rp 'Modo confirmado na tela de consentimento OAuth (production/internal): ' MODE
[[ "$MODE" == production || "$MODE" == internal ]] || { echo 'Testing não é aceito.'; exit 1; }
read -rp 'Client ID do MESMO OAuth web usado pelo EMPROVEX: ' CLIENT
[[ "$CLIENT" =~ ^[0-9]+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$ ]] || exit 1
g services enable secretmanager.googleapis.com cloudscheduler.googleapis.com
if ! g iam service-accounts describe "$SCHEDULER" --format='value(uniqueId)' >/dev/null 2>&1; then
 g iam service-accounts create emprovex-backup-scheduler --display-name='EMPROVEX backup diário'
fi
SUBJECT="$(g iam service-accounts describe "$SCHEDULER" --format='value(uniqueId)')"
[[ "$SUBJECT" =~ ^[0-9]{10,30}$ ]] || exit 1
for name in "$CONFIG" "$GRANT"; do
 if ! g secrets describe "$name" --format='value(name)' >/dev/null 2>&1; then
  g secrets create "$name" --replication-policy=automatic
 fi
 g secrets add-iam-policy-binding "$name" --member="serviceAccount:$RUNTIME" --role=roles/secretmanager.secretAccessor --quiet >/dev/null
done
g secrets add-iam-policy-binding "$GRANT" --member="serviceAccount:$RUNTIME" --role=roles/secretmanager.secretVersionAdder --quiet >/dev/null
if ! g iam roles describe "$ROLE" --format='value(name)' >/dev/null 2>&1; then
 g iam roles create "$ROLE" --title='EMPROVEX Scheduler status read' --permissions=cloudscheduler.jobs.get,cloudscheduler.jobs.fullView --stage=GA
fi
g iam roles describe "$ROLE" --format=json | python3 -c 'import sys,json; r=json.load(sys.stdin); assert not r.get("deleted") and set(r["includedPermissions"])=={"cloudscheduler.jobs.get","cloudscheduler.jobs.fullView"}'
g projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$RUNTIME" --role="projects/$PROJECT/roles/$ROLE" --condition=None --quiet >/dev/null
if ! g scheduler jobs describe "$JOB" --location="$REGION" --format='value(name)' >/dev/null 2>&1; then
 g scheduler jobs create http "$JOB" --location="$REGION" --schedule='0 22 * * *' --time-zone=America/Sao_Paulo --uri="$URI" --http-method=POST --oidc-service-account-email="$SCHEDULER" --oidc-token-audience="$URI" --attempt-deadline=300s --max-retry-attempts=3 --min-backoff=60s --max-backoff=600s --max-retry-duration=2700s
 g scheduler jobs pause "$JOB" --location="$REGION"
fi
g scheduler jobs describe "$JOB" --location="$REGION" --format=json | python3 -c 'import sys,json; j=json.load(sys.stdin); uri,sa=sys.argv[1:]; h=j["httpTarget"]; assert j["state"]=="PAUSED" and j["schedule"]=="0 22 * * *" and j["timeZone"]=="America/Sao_Paulo" and h["uri"]==uri and h["httpMethod"]=="POST" and h["oidcToken"]["serviceAccountEmail"]==sa and h["oidcToken"]["audience"]==uri' "$URI" "$SCHEDULER"
if [[ -n "$(g secrets versions list "$CONFIG" --format='value(name)' --limit=1)" ]]; then
 echo 'Configuração existente preservada. Não sobrescreva automaticamente; confira o painel.'
 exit 0
fi
read -rsp 'Client secret OAuth (não será exibido nem enviado ao chat): ' CLIENT_SECRET; echo
[[ "${#CLIENT_SECRET}" -ge 8 ]] || exit 1
printf '%s' "$CLIENT_SECRET" | python3 -c 'import json,sys; client,mode,subject=sys.argv[1:]; print(json.dumps({"enabled":True,"clientId":client,"clientSecret":sys.stdin.read(),"oauthMode":mode,"schedulerSubject":subject}))' "$CLIENT" "$MODE" "$SUBJECT" | g secrets versions add "$CONFIG" --data-file=- --quiet >/dev/null
unset CLIENT_SECRET
echo 'Infraestrutura preparada. Job PAUSED. Abra o painel fundador e autorize o Google. Depois, feche o navegador e dispare Run now no Cloud Scheduler. Somente após confirmar o piloto, retome o job.'
