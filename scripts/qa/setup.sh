set -eu
npm install --prefix scripts/qa --no-save --no-package-lock --ignore-scripts --no-audit --no-fund playwright@1.56.1
scripts/qa/node_modules/.bin/playwright install --with-deps chromium webkit
