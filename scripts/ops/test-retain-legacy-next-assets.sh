#!/usr/bin/env bash
# Deterministic unit checks for the release asset transport. No cloud access.
set -euo pipefail
script="$(cd "$(dirname "$0")" && pwd)/retain-legacy-next-assets.sh"
root="$(mktemp -d)"
trap 'rm -rf -- "$root"' EXIT
mkdir -p "$root/bin" "$root/work" "$root/fixture/chunks/app/admin" "$root/fixture/css"
printf "old-js\n" > "$root/fixture/chunks/app/admin/page-90bf4e32d0dfc3aa.js"
printf "old-css\n" > "$root/fixture/css/3ebef08104e37cca.css"
printf "other-static\n" > "$root/fixture/chunks/other.js"
export TRACE="$root/trace" FIXTURE="$root/fixture"
cat > "$root/bin/gcloud" <<'EOF'
#!/usr/bin/env bash
set -eu
printf 'gcloud %s\n' "$*" >> "$TRACE"
EOF
cat > "$root/bin/docker" <<'EOF'
#!/usr/bin/env bash
set -eu
printf 'docker %s\n' "$*" >> "$TRACE"
case "$1" in
  pull|rm|image) ;;
  create) echo fake-container ;;
  cp) cp -a "$FIXTURE/." "$3/" ;;
  *) exit 9 ;;
esac
EOF
chmod +x "$root/bin/"*
export PATH="$root/bin:$PATH"
export REGION=southamerica-east1 IMAGE_BASE=example-docker.pkg.dev/project/repository/app
hash="$(printf '%064d' 1)" next="$(printf '%064d' 2)"
export ACTIVE_IMAGE="$IMAGE_BASE@sha256:$hash" IMAGE_TAG="$IMAGE_BASE:next" IMAGE_DIGEST="$IMAGE_BASE@sha256:$next"
cd "$root/work"
: > "$TRACE"
bash "$script" prepare
[[ "$(grep -c '^docker pull ' "$TRACE")" == 1 ]]
[[ -s legacy-next-static/chunks/other.js ]]
: > "$TRACE"
bash "$script" prepare
[[ ! -s "$TRACE" ]]
printf 'corruption\n' >> legacy-next-static/chunks/other.js
: > "$TRACE"
bash "$script" prepare
[[ "$(grep -c '^docker pull ' "$TRACE")" == 1 ]]
grep -qx 'other-static' legacy-next-static/chunks/other.js
: > "$TRACE"
bash "$script" snapshot
! grep -q '^docker pull ' "$TRACE"
grep -Fxq "$IMAGE_DIGEST" legacy-next-static.manifest
: > "$TRACE"
ACTIVE_IMAGE="$IMAGE_DIGEST" bash "$script" prepare
[[ ! -s "$TRACE" ]]
: > "$TRACE"
if ACTIVE_IMAGE="$IMAGE_BASE:unsafe" bash "$script" prepare; then exit 1; fi
[[ ! -s "$TRACE" ]]
rm -f "$FIXTURE/css/3ebef08104e37cca.css"
rm -rf legacy-next-static legacy-next-static.manifest
: > "$TRACE"
if bash "$script" prepare; then exit 1; fi
[[ "$(grep -c '^docker pull ' "$TRACE")" == 1 ]]
echo "PASS: exact cache hit, one-image bootstrap, corrupt cache recovery, local snapshot, invalid digest refusal, missing critical asset stops release."
