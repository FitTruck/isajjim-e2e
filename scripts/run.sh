#!/usr/bin/env bash
# One command: build and start the stack, run the tests, keep logs on failure.
#   bash scripts/run.sh            # run and tear down
#   KEEP=1 bash scripts/run.sh     # leave the stack running for debugging
set -euo pipefail
cd "$(dirname "$0")/.."
export E2E_DIR="$PWD"

node scripts/setup.mjs
docker compose up --build -d

status=0
npx playwright test "$@" || status=$?

if [ "$status" -ne 0 ]; then
  mkdir -p test-results
  docker compose ps -a > test-results/compose-ps.txt
  for service in backend ai storage-init frontend; do
    docker compose logs --no-color "$service" > "test-results/$service.log" 2>&1 || true
  done
  echo "E2E failed. Service logs: test-results/*.log, report: npx playwright show-report"
fi

if [ "${KEEP:-0}" != "1" ]; then
  docker compose down -v --remove-orphans
fi
exit "$status"
