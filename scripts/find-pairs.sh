#!/usr/bin/env bash
# Prints name=commit for every repository with an open PR from the branch $BRANCH,
# and an empty value (= default branch) for the others.
#   OWNER=FitTruck BRANCH=fix/example bash scripts/find-pairs.sh
# Fails if GitHub cannot be reached, or if REQUIRE_PAIR is set and no PR is found.
set -euo pipefail

find_commit() {
  local attempt
  for attempt in 1 2 3; do
    gh api --method GET "repos/$OWNER/$1/pulls" -f state=open -f head="$OWNER:$BRANCH" --jq '.[0].head.sha // ""' && return
    [ "$attempt" = 3 ] || sleep "${RETRY_DELAY:-5}"
  done
  return 1
}

found=
for pair in backend=Isajjim-Backend ai=Isajjim-AI frontend=Isajjim-Frontend partner=Isajjim-Partner e2e=isajjim-e2e; do
  commit=$(find_commit "${pair#*=}")
  found+=$commit
  echo "${pair%%=*}=$commit"
  echo "${pair#*=}: ${commit:-default branch}" >&2
done

if [ -n "${REQUIRE_PAIR:-}" ] && [ -z "$found" ]; then
  echo "No open PR from the branch '$BRANCH'" >&2
  exit 1
fi
