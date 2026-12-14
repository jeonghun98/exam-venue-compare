#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
(cd "$root/backend" && ./mvnw -B verify)
cd "$root/frontend"
npm run lint
npm test
node --experimental-strip-types --test "$root"/scripts/chamber-*.test.mjs
npm run build
