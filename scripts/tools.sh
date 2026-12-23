#!/usr/bin/env bash
# CI only: installs what the tests need on a GitHub runner.
set -euo pipefail
cd "$(dirname "$0")/.."

npm ci --no-audit --no-fund
# The runner already has the libraries Chromium needs. --with-deps would also fetch fonts
# through apt, which sometimes takes minutes, so install them only if Chromium does not start.
npx playwright install chromium
node -e 'require("@playwright/test").chromium.launch().then((browser) => browser.close())' ||
  npx playwright install-deps chromium
# The runner has no Korean font. Use the app's own, or failure screenshots show boxes.
mkdir -p ~/.local/share/fonts
cp ../Isajjim-Frontend/assets/fonts/*.otf ~/.local/share/fonts/ ||
  echo "앱 글꼴 없음: 실패 화면의 한글이 깨질 수 있다"
