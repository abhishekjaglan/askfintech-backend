#!/bin/bash
# =============================================================================
# push-to-jfrog.sh
#
# Builds and pushes backend / frontend / nginx Docker images to JFrog Artifactory.
# Tags auto-increment by querying live tags from JFrog (e.g. fin-rag-be-dev:4).
#
# Usage:
#   ./scripts/push-to-jfrog.sh backend              # build & push backend only
#   ./scripts/push-to-jfrog.sh frontend             # build & push frontend only
#   ./scripts/push-to-jfrog.sh nginx                # build & push nginx gateway only
#   ./scripts/push-to-jfrog.sh both                 # build & push backend + frontend
#   ./scripts/push-to-jfrog.sh all                  # build & push backend + frontend + nginx
#   ./scripts/push-to-jfrog.sh backend --no-build   # skip build, re-tag & push existing local image
#
# Required env vars (export these before running — never commit):
#   JFROG_USER    Your JFrog username  (e.g. aj385009@ncratleos.com)
#   JFROG_TOKEN   Your JFrog identity token
#
# Optional env vars:
#   FRONTEND_DIR  Absolute path to the frontend repo  (default: ../frontend)
#   PLATFORM      Docker build platform                (default: linux/amd64)
# =============================================================================

set -euo pipefail

# ── Registry & image names ────────────────────────────────────────────────────
JFROG_REGISTRY="ncratleos.jfrog.io"
JFROG_REPO="pfa-docker-snapshots"
BE_IMAGE_NAME="fin-rag-be-dev"
FE_IMAGE_NAME="fin-rag-fe-dev"
NGINX_IMAGE_NAME="fin-rag-nginx-dev"

PLATFORM="${PLATFORM:-linux/amd64}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
FRONTEND_DIR="${FRONTEND_DIR:-${REPO_ROOT}/../frontend}"

# ── Parse args ────────────────────────────────────────────────────────────────
TARGET="${1:-both}"   # backend | frontend | nginx | both | all
BUILD=true
for arg in "$@"; do
  [[ "$arg" == "--no-build" ]] && BUILD=false
done

# ── Validate credentials ──────────────────────────────────────────────────────
if [[ -z "${JFROG_USER:-}" || -z "${JFROG_TOKEN:-}" ]]; then
  echo ""
  echo "❌  Missing JFrog credentials."
  echo ""
  echo "    Set these environment variables before running:"
  echo "      export JFROG_USER=<your-jfrog-email>"
  echo "      export JFROG_TOKEN=<your-jfrog-api-key>"
  echo ""
  echo "    Get your API Key at: https://ncratleos.jfrog.io/ui/user_profile"
  echo "    (Profile → API Key → Generate/Copy)"
  echo ""
  exit 1
fi

# Guard: Reference tokens (reftkn:) cannot authenticate with Docker.
# Use python3 for base64 decoding to avoid macOS `cut` multibyte issues.
_decoded_prefix="$(python3 -c "
import base64
try:
    print(base64.b64decode('${JFROG_TOKEN}').decode('utf-8', errors='replace')[:7])
except Exception:
    print('')
" 2>/dev/null || true)"
if [[ "${_decoded_prefix}" == "reftkn:" ]]; then
  echo ""
  echo "❌  JFROG_TOKEN looks like a Reference Token (reftkn:...) which"
  echo "    cannot be used for Docker login."
  echo ""
  echo "    Use your JFrog API Key instead:"
  echo "      1. Go to https://ncratleos.jfrog.io/ui/user_profile"
  echo "      2. Scroll to 'API Key' → Generate / Copy"
  echo "      3. export JFROG_TOKEN=<api-key>"
  echo ""
  exit 1
fi

# ── Helpers ───────────────────────────────────────────────────────────────────
log()  { echo "   $*"; }
ok()   { echo "✅  $*"; }
hdr()  { echo ""; echo "━━━ $* ━━━"; }
err()  { echo "❌  $*"; exit 1; }

# Query JFrog for existing numeric tags, return max+1
get_next_tag() {
  local image="$1"
  local api_url="https://${JFROG_REGISTRY}/artifactory/api/docker/${JFROG_REPO}/v2/${image}/tags/list"

  local response
  response=$(curl -sf \
    -u "${JFROG_USER}:${JFROG_TOKEN}" \
    "${api_url}" 2>/dev/null || echo '{}')

  local max_tag
  max_tag=$(echo "${response}" | python3 -c "
import json, sys
try:
    data = json.load(sys.stdin)
    tags = data.get('tags') or []
    nums = [int(t) for t in tags if str(t).isdigit()]
    print(max(nums) if nums else 0)
except Exception:
    print(0)
")
  echo $(( max_tag + 1 ))
}

# Push with retry — retries up to 3 times with a 10 s back-off.
# Uses `timeout` (GNU coreutils) when available; falls back to plain docker push.
push_with_retry() {
  local ref="$1"
  local max_attempts=3
  local attempt=1
  local push_cmd="docker push ${ref}"

  # Use gtimeout (Homebrew coreutils on macOS) or timeout (Linux) if present
  if command -v gtimeout &>/dev/null; then
    push_cmd="gtimeout 300 docker push ${ref}"
  elif command -v timeout &>/dev/null; then
    push_cmd="timeout 300 docker push ${ref}"
  fi

  while (( attempt <= max_attempts )); do
    if eval "${push_cmd}"; then
      return 0
    fi
    echo "   ⚠️  Push failed (attempt ${attempt}/${max_attempts}). Retrying in 10 s…"
    (( attempt++ ))
    sleep 10
  done
  err "Push failed after ${max_attempts} attempts: ${ref}"
}

# Build (unless --no-build) and push a single image
# Optional 5th+ args are passed straight through to `docker build` (e.g. --build-arg KEY=VALUE)
push_image() {
  local image_name="$1"
  local build_context="$2"
  local dockerfile="$3"
  local local_compose_name="$4"   # rag-backend:new / rag-frontend:new / rag-nginx:new (used with --no-build)
  shift 4
  local extra_build_args=("$@")

  hdr "${image_name}"

  local tag
  tag=$(get_next_tag "${image_name}")

  local full_tag="${JFROG_REGISTRY}/${JFROG_REPO}/${image_name}:${tag}"
  local latest_tag="${JFROG_REGISTRY}/${JFROG_REPO}/${image_name}:latest"

  if [[ "$BUILD" == true ]]; then
    log "Building  → :${tag}  (platform: ${PLATFORM})"
    local -a build_cmd=(
      docker build
      --platform "${PLATFORM}"
      -f "${dockerfile}"
      -t "${full_tag}"
      -t "${latest_tag}"
    )
    if (( ${#extra_build_args[@]} > 0 )); then
      build_cmd+=("${extra_build_args[@]}")
    fi
    build_cmd+=("${build_context}")
    "${build_cmd[@]}"
    ok "Build complete"
  else
    log "--no-build: tagging local image  ${local_compose_name}  → :${tag}"
    docker image inspect "${local_compose_name}" &>/dev/null \
      || err "Local image '${local_compose_name}' not found. Build it first or omit --no-build."
    docker tag "${local_compose_name}" "${full_tag}"
    docker tag "${local_compose_name}" "${latest_tag}"
    ok "Tagged"
  fi

  log "Pushing   ${full_tag}"
  push_with_retry "${full_tag}"

  log "Pushing   ${latest_tag}"
  push_with_retry "${latest_tag}"

  echo ""
  ok "Published:  ${full_tag}"
  ok "Published:  ${latest_tag}"
  echo ""
  log "🔗  https://${JFROG_REGISTRY}/ui/repos/tree/General/${JFROG_REPO}/${image_name}"
}

# ── Docker login ──────────────────────────────────────────────────────────────
hdr "JFrog Login"
echo "${JFROG_TOKEN}" | docker login "${JFROG_REGISTRY}" \
  --username "${JFROG_USER}" \
  --password-stdin
ok "Logged in to ${JFROG_REGISTRY}"

# ── Dispatch ──────────────────────────────────────────────────────────────────
case "$TARGET" in
  backend)
    push_image \
      "${BE_IMAGE_NAME}" \
      "${REPO_ROOT}" \
      "${REPO_ROOT}/Dockerfile" \
      "rag-backend:new"
    ;;

  frontend)
    FRONTEND_DIR="$(cd "${FRONTEND_DIR}" 2>/dev/null && pwd)" \
      || err "Frontend directory not found: ${FRONTEND_DIR}. Set FRONTEND_DIR env var."
    push_image \
      "${FE_IMAGE_NAME}" \
      "${FRONTEND_DIR}" \
      "${FRONTEND_DIR}/Dockerfile" \
      "rag-frontend:new" \
      --build-arg "VITE_API_URL=${VITE_API_URL:-}" \
      --build-arg "VITE_API_URL=${VITE_API_URL:-}"
    ;;

  nginx)
    push_image \
      "${NGINX_IMAGE_NAME}" \
      "${REPO_ROOT}/deploy/nginx" \
      "${REPO_ROOT}/deploy/nginx/Dockerfile" \
      "rag-nginx:new"
    ;;

  both)
    push_image \
      "${BE_IMAGE_NAME}" \
      "${REPO_ROOT}" \
      "${REPO_ROOT}/Dockerfile" \
      "rag-backend:new"
    FRONTEND_DIR="$(cd "${FRONTEND_DIR}" 2>/dev/null && pwd)" \
      || err "Frontend directory not found: ${FRONTEND_DIR}. Set FRONTEND_DIR env var."
    push_image \
      "${FE_IMAGE_NAME}" \
      "${FRONTEND_DIR}" \
      "${FRONTEND_DIR}/Dockerfile" \
      "rag-frontend:new"
    ;;

  all)
    push_image \
      "${BE_IMAGE_NAME}" \
      "${REPO_ROOT}" \
      "${REPO_ROOT}/Dockerfile" \
      "rag-backend:new"
    FRONTEND_DIR="$(cd "${FRONTEND_DIR}" 2>/dev/null && pwd)" \
      || err "Frontend directory not found: ${FRONTEND_DIR}. Set FRONTEND_DIR env var."
    push_image \
      "${FE_IMAGE_NAME}" \
      "${FRONTEND_DIR}" \
      "${FRONTEND_DIR}/Dockerfile" \
      "rag-frontend:new" \
      --build-arg "VITE_API_URL=${VITE_API_URL:-}"
    push_image \
      "${NGINX_IMAGE_NAME}" \
      "${REPO_ROOT}/deploy/nginx" \
      "${REPO_ROOT}/deploy/nginx/Dockerfile" \
      "rag-nginx:new"
    ;;

  *)
    err "Unknown target '${TARGET}'. Use:  backend | frontend | nginx | both | all"
    ;;
esac

# ── Logout ────────────────────────────────────────────────────────────────────
docker logout "${JFROG_REGISTRY}" &>/dev/null || true
ok "Logged out"
echo ""
