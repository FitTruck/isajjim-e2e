#!/usr/bin/env bash
# One command: build and start the stack, run the tests, save service logs.
#   bash scripts/run.sh            # run and tear down
#   KEEP=1 bash scripts/run.sh     # leave the stack running for debugging
#   COMPOSE_PROFILES=ai bash scripts/run.sh   # also start the AI server
set -euo pipefail
cd "$(dirname "$0")/.."
export E2E_DIR="$PWD"
# Playwright empties test-results/ when it starts, so logs live apart from it.
logs=logs

collect_logs() {
  mkdir -p "$logs"
  docker compose ps -a > "$logs/compose-ps.txt" 2>&1 || true
  for service in $(docker compose config --services); do
    docker compose logs --no-color --timestamps "$service" > "$logs/$service.log" 2>&1 || true
  done
}

cleanup() {
  collect_logs
  if [ "${KEEP:-0}" != "1" ]; then
    # Every profile: an AI server kept by an earlier run must go too.
    docker compose --profile '*' down -v --remove-orphans > /dev/null 2>&1 || true
  fi
}
# Logs are kept whether the build, the startup or a test fails.
trap cleanup EXIT

node scripts/setup.mjs
rm -rf "$logs" && mkdir -p "$logs"
if [ "${REUSE_IMAGES:-0}" = 1 ]; then # CI
  bash scripts/tools.sh > "$logs/tools.log" 2>&1 & tools=$!
  bash scripts/images.sh start 2>&1 | tee "$logs/images.log"
  wait "$tools" || { cat "$logs/tools.log"; exit 1; }
else
  docker compose up --build -d 2>&1 | tee "$logs/compose-up.log"
fi

# Wait until Hibernate has finished adding indexes and foreign keys, not just tables.
docker compose exec -T fixtures sh -eu -c '
  deadline=$(($(date +%s)+240))
  until wget -q -T 2 -O /dev/null http://127.0.0.1:8080/api/health; do
    if [ "$(date +%s)" -ge "$deadline" ]; then echo "Backend did not become ready" >&2; exit 1; fi
    sleep 0.5
  done
'
docker compose exec -T mysql sh -eu -c '
  export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"
  mysql --default-character-set=utf8mb4 -uroot "$MYSQL_DATABASE"
' < fixtures/partner.sql

status=0
npx playwright test "$@" || status=$?
if [ "$status" -ne 0 ]; then
  echo "E2E failed. Service logs: $logs/*.log, report: npx playwright show-report"
fi
exit "$status"
