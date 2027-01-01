#!/usr/bin/env bash
# CI only: keeps built images in the private package $IMAGE, so that a run builds
# only what changed. A tag names the source commit and the build files, so a reused
# image is exactly what a build would produce.
#   images.sh start     get the images (pull, or build the ones not published)
#                       and start each service as soon as it can run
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
# Every image that is published. A run leaves out the AI server unless COMPOSE_PROFILES=ai.
services=(backend ai frontend partner)

# A hash of the files that define how a service is built.
recipe() {
  local name=$1
  if [ "$name" = partner ]; then name=frontend; fi # both use frontend.Dockerfile and its ignore file
  find compose.yaml docker -name compose.yaml -o -name "$name.*" | sort | xargs cat | git hash-object --stdin | cut -c1-8
}

source_dir() {
  case $1 in
    backend) echo "${BACKEND_DIR:-../Isajjim-Backend}" ;;
    ai) echo "${AI_DIR:-../Isajjim-AI}" ;;
    frontend) echo "${FRONTEND_DIR:-../Isajjim-Frontend}" ;;
    partner) echo "${PARTNER_DIR:-../Isajjim-Partner}" ;;
  esac
}

tag() {
  local commit
  commit=$(git -C "$(source_dir "$1")" rev-parse HEAD) || return
  echo "$1-${commit:0:12}-$(recipe "$1")"
}

# Metro does not notice changed settings (.env, Babel, dependencies), so the tag of its
# cache names all of them: every file in the app's root except the app and documents.
metro_tag() {
  local settings
  settings=$(git -C "$(source_dir "$1")" ls-tree HEAD |
    awk '$2 == "blob" && $4 !~ /^(App\.tsx|index\.js)$|\.md$/' | git hash-object --stdin) || return
  echo "$1-metro-${settings:0:12}-$(recipe "$1")"
}

is_web() { [ "$1" = frontend ] || [ "$1" = partner ]; }

report() {
  echo "$1"
  [ -z "${GITHUB_STEP_SUMMARY:-}" ] || echo "- $1" >> "$GITHUB_STEP_SUMMARY"
}

build() {
  local metro
  if is_web "$1"; then
    metro=$IMAGE:$(metro_tag "$1")
    if docker manifest inspect "$metro" > /dev/null 2>&1; then
      METRO_CACHE=$metro COMPOSE_FILE=${COMPOSE_FILE:-compose.yaml}:compose.metro.yaml docker compose build "$1"
      report "$1: Metro 캐시 사용"
      return
    fi
  fi
  docker compose build "$1"
}

prepare_one() {
  local ref reason
  ref=$IMAGE:$(tag "$1")
  if reason=$(docker pull -q "$ref" 2>&1 > /dev/null); then
    docker tag "$ref" "${COMPOSE_PROJECT_NAME:-isajjim-e2e}-$1"
    report "$1: 게시된 이미지 재사용"
  else
    echo "$ref: $reason"
    build "$1"
    report "$1: 소스에서 빌드"
  fi
}

start() {
  local i service pids=() services=(backend frontend partner)
  [ "${COMPOSE_PROFILES:-}" != ai ] || services+=(ai)
  for service in "${services[@]}"; do prepare_one "$service" & pids+=($!); done
  # Databases and storage need no image of ours, so they start while the images are built.
  docker compose up -d --quiet-pull mysql redis storage storage-init fixtures
  for i in "${!services[@]}"; do
    wait "${pids[$i]}"
    docker compose up -d --no-build "${services[$i]}"
  done
  docker logout ghcr.io # the tests need no registry access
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

push() { # service, tag, further bake options
  local service=$1 tag=$2
  shift 2
  # --allow: the sources lie next to this repository.
  docker buildx bake -f compose.yaml -f compose.ci.yaml "$service" --push --provenance=false \
    --allow=fs.read=.. --set "$service.tags=$IMAGE:$tag" "$@"
}

publish() {
  local service tag
  require_private
  for service in "${services[@]}"; do
    tag=$(tag "$service")
    if docker manifest inspect "$IMAGE:$tag" > /dev/null 2>&1; then report "$tag: 이미 있음"; continue; fi
    # Before the image: once the image exists, this is skipped.
    ! is_web "$service" || push "$service" "$(metro_tag "$service")" --set "$service.target=metro-export"
    push "$service" "$tag" \
      --set "$service.cache-to=type=registry,ref=$IMAGE:$service-cache,mode=max,image-manifest=true"
    report "$tag: 게시"
  done
}

clean() {
  local service current
  current=placeholder,$(metro_tag frontend),$(metro_tag partner)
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
  start | publish | clean) "$1" ;;
  *) sed -n '2,8p' "$0"; exit 1 ;;
esac
