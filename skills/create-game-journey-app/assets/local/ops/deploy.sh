#!/usr/bin/env bash
set -euo pipefail
# Only this one-shot container has a deploy credential. Never select a cloud deployment.
[[ "$CONVEX_SELF_HOSTED_URL" == http://backend:3210 && -s /deploy/key ]]
export CONVEX_SELF_HOSTED_ADMIN_KEY="$(cat /deploy/key)"
exec ./node_modules/.bin/convex deploy --yes --typecheck disable --codegen disable
