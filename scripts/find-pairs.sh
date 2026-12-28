#!/usr/bin/env bash
# Prints name=commit for every repository with an open PR from the branch $BRANCH,
# and an empty value (= default branch) for the others.
#   OWNER=FitTruck BRANCH=fix/example bash scripts/find-pairs.sh
set -euo pipefail

find_commit() {
  gh api --method GET "repos/$OWNER/$1/pulls" -f state=open -f head="$OWNER:$BRANCH" --jq '.[0].head.sha // ""'
}

for pair in backend=Isajjim-Backend ai=Isajjim-AI frontend=Isajjim-Frontend partner=Isajjim-Partner; do
  commit=$(find_commit "${pair#*=}")
  echo "${pair%%=*}=$commit"
  echo "${pair#*=}: ${commit:-default branch}" >&2
done
