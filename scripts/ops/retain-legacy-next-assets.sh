#!/usr/bin/env bash
# PRISMA: retain immutable public Next.js assets, not eight whole Docker images.
# Cache identity is the exact deployed image digest. Only cache public static bytes.
set -euo pipefail
: "${REGION:?REGION required}" "${IMAGE_BASE:?IMAGE_BASE required}"
target_dir="legacy-next-static"
manifest="legacy-next-static.manifest"
mode="${1:-prepare}"

valid_image() {
  [[ "$1" == "${IMAGE_BASE}@sha256:"* && "${1##*@sha256:}" =~ ^[0-9a-f]{64}$ ]]
}
validate_tree() {
  [[ -d "$target_dir" && ! -L "$target_dir" ]] || return 1
  [[ -s "$target_dir/chunks/app/admin/page-90bf4e32d0dfc3aa.js" ]] || return 1
  [[ -s "$target_dir/css/3ebef08104e37cca.css" ]] || return 1
  [[ -z "$(find "$target_dir" ! -type d ! -type f -print -quit)" ]] || return 1
  local bytes
  bytes="$(du -sb "$target_dir" | cut -f1)"
  (( bytes <= 350000000 ))
}
fingerprint() {
  printf '%s\n' "$1"
  (cd "$target_dir" && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum)
}
extract_local() {
  local image="$1"
  rm -rf -- "$target_dir" "$manifest"
  mkdir -p -- "$target_dir"
  local cid
  cid="$(docker create "$image")"
  if ! docker cp "${cid}:/app/.next/static/." "$target_dir/" >/dev/null; then
    docker rm "$cid" >/dev/null
    return 1
  fi
  docker rm "$cid" >/dev/null
  validate_tree
}

case "$mode" in
  prepare)
    : "${ACTIVE_IMAGE:?Exact active production image required}"
    valid_image "$ACTIVE_IMAGE" || { echo "::error::Invalid production image digest."; exit 1; }
    if validate_tree && [[ -f "$manifest" && ! -L "$manifest" ]] && cmp -s "$manifest" <(fingerprint "$ACTIVE_IMAGE"); then
      echo "Static compatibility cache hit: full Docker downloads=0"
    else
      echo "Static compatibility cache missing or invalid: bootstrap from active production image only."
      gcloud auth configure-docker "${REGION}-docker.pkg.dev" --quiet
      docker pull "$ACTIVE_IMAGE" >/dev/null
      extract_local "$ACTIVE_IMAGE" || { echo "::error::Active production static assets unavailable; refusing release."; exit 1; }
      fingerprint "$ACTIVE_IMAGE" > "$manifest"
      echo "Static compatibility bootstrap: full Docker downloads=1"
    fi
    ;;
  snapshot)
    : "${IMAGE_TAG:?Local candidate image required}" "${IMAGE_DIGEST:?Candidate digest required}"
    valid_image "$IMAGE_DIGEST" || { echo "::error::Invalid candidate digest."; exit 1; }
    [[ "$IMAGE_TAG" == "${IMAGE_BASE}:"* ]] || exit 1
    # The candidate was just built locally, and the same digest was pushed and validated.
    # Refuse to pull absent local images; do not cause extra Artifact Registry egress.
    docker image inspect "$IMAGE_TAG" >/dev/null
    extract_local "$IMAGE_TAG" || { echo "::error::Candidate static assets unavailable."; exit 1; }
    fingerprint "$IMAGE_DIGEST" > "$manifest"
    echo "Static compatibility cache prepared from local candidate; full Docker downloads=0"
    ;;
  *) echo "::error::Unknown static compatibility operation."; exit 1 ;;
esac

echo "Static compatibility bytes: $(du -sb "$target_dir" | cut -f1)"
