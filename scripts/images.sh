#!/usr/bin/env bash
# CI only: keeps built images in the private package $IMAGE, so that a run builds
# only what changed. A tag names the source commit and the build files, so a reused
# image is exactly what a build would produce.
#   images.sh prepare   get the three images: pull them, or build the ones not published
#   images.sh publish   build and push the images that are not published yet
#   images.sh clean     delete images that are neither current nor recent
set -euo pipefail
cd "$(dirname "$0")/.."
export E2E_DIR="$PWD"

OWNER=FitTruck
PACKAGE=isajjim-e2e
IMAGE=ghcr.io/fittruck/$PACKAGE
VERSIONS=orgs/$OWNER/packages/container/$PACKAGE
KEEP_DAYS=3 # longer than any run that may still pull an old image
services=(backend ai frontend)

tag() {
  local dir commit recipe
  case $1 in
    backend) dir=${BACKEND_DIR:-../Isajjim-Backend} ;;
    ai) dir=${AI_DIR:-../boxer-Isajjim} ;;
    frontend) dir=${FRONTEND_DIR:-../Isajjim-Frontend} ;;
  esac
  commit=$(git -C "$dir" rev-parse HEAD) || return
  recipe=$(find compose.yaml docker -name compose.yaml -o -name "$1.*" | sort | xargs cat | git hash-object --stdin)
  echo "$1-${commit:0:12}-${recipe:0:8}"
}

report() {
  echo "$1"
  [ -z "${GITHUB_STEP_SUMMARY:-}" ] || echo "- $1" >> "$GITHUB_STEP_SUMMARY"
}

prepare_one() {
  local ref reason
  ref=$IMAGE:$(tag "$1")
  if reason=$(docker pull -q "$ref" 2>&1 > /dev/null); then
    docker tag "$ref" "${COMPOSE_PROJECT_NAME:-isajjim-e2e}-$1"
    report "$1: 게시된 이미지 재사용"
  else
    echo "$ref: $reason"
    docker compose build "$1"
    report "$1: 소스에서 빌드"
  fi
}

prepare() {
  local service pids=() pid failed=0
  for service in "${services[@]}"; do prepare_one "$service" & pids+=($!); done
  for pid in "${pids[@]}"; do wait "$pid" || failed=1; done
  return "$failed"
}

# The images hold source code, so nothing is pushed unless the package is private.
require_private() {
  local visibility
  if ! gh api "$VERSIONS" > /dev/null 2>&1; then
    # A new package gets its visibility on the first push. Find out with an empty image.
    docker pull -q busybox:stable && docker tag busybox:stable "$IMAGE:placeholder" && docker push -q "$IMAGE:placeholder"
  fi
  visibility=$(gh api "$VERSIONS" --jq .visibility)
  [ "$visibility" = private ] || { echo "::error::$IMAGE is $visibility, not private. Nothing was published."; exit 1; }
}

publish() {
  local service tag
  require_private
  for service in "${services[@]}"; do
    tag=$(tag "$service")
    if docker manifest inspect "$IMAGE:$tag" > /dev/null 2>&1; then report "$tag: 이미 있음"; continue; fi
    # --allow: the sources lie next to this repository.
    docker buildx bake -f compose.yaml -f compose.ci.yaml "$service" --push --provenance=false \
      --allow=fs.read=.. \
      --set "$service.tags=$IMAGE:$tag" \
      --set "$service.cache-to=type=registry,ref=$IMAGE:$service-cache,mode=max,image-manifest=true"
    report "$tag: 게시"
  done
}

clean() {
  local service current=placeholder
  for service in "${services[@]}"; do current="$current,$(tag "$service"),$service-cache"; done
  gh api --paginate "$VERSIONS/versions?per_page=100" |
    jq -r --arg current "$current" --argjson days "$KEEP_DAYS" '.[]
      | select((.updated_at | fromdate) < now - $days * 86400)
      | select(.metadata.container.tags - ($current | split(",")) == .metadata.container.tags)
      | "\(.id) \(.metadata.container.tags | join(","))"' |
    while read -r id tags; do
      gh api --method DELETE "$VERSIONS/versions/$id" < /dev/null
      report "삭제: ${tags:-태그 없음($id)}"
    done
}

node scripts/setup.mjs > /dev/null # compose reads the env files even to build
case ${1:-} in
  prepare | publish | clean) "$1" ;;
  *) sed -n '2,7p' "$0"; exit 1 ;;
esac
