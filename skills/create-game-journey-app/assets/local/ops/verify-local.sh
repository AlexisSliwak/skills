#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
if [[ "${JOURNEY_BROWSER:-0}" != 0 ]]; then
  node ops/browser-engines.cjs
fi
# A distinct Compose project with an ephemeral loopback port, never the player's app.
name="journey-check-$(date +%s)-$$-$RANDOM"
export APP_PORT=0 BIND_ADDRESS=127.0.0.1 LAN_HOST=""
check_project() { docker compose --env-file /dev/null -f compose.yaml -p "$name" "$@"; }
label="label=com.docker.compose.project=$name"
[[ -z "$(docker volume ls --filter "$label" -q)" && -z "$(docker ps -aq --filter "$label")" ]]
# Reject renamed, shared or host-mounted storage before running destructive fixture tests.
check_project config --format json | python3 -c '
import json, sys
p = json.load(sys.stdin)
name = sys.argv[1]
assert p["name"] == name and name.startswith("journey-check-")
assert set(p["volumes"]) == {"convex-data", "deploy-key"}
for key, spec in p["volumes"].items():
    assert spec["name"] == name + "_" + key
    assert not any(spec.get(k) for k in ("external", "driver", "driver_opts"))
for service in p["services"].values():
    for mount in service.get("volumes", []):
        assert mount["type"] == "volume" and mount["source"] in p["volumes"]
' "$name"
discard_test_project() {
  [[ "$name" == journey-check-* ]] && check_project down --volumes
}
trap discard_test_project EXIT
check_project up -d --build --wait --wait-timeout 180
check_project exec -T -e JOURNEY_TEST=isolated app node --input-type=module < ops/verify-save.mjs
check_project exec -T -e JOURNEY_TEST=isolated app node --input-type=module < ops/verify-runs.mjs
# A cold backup must resume the same services without replaying a deploy.
setup_runs() {
  docker inspect -f '{{.Id}} {{.State.StartedAt}}' "$(check_project ps -aq credentials)" "$(check_project ps -aq deploy)"
}
read_snapshot() {
  check_project exec -T app node --input-type=module - < ops/save-digest.mjs
}
before=$(setup_runs)
original=$(read_snapshot)
fixture=$(mktemp -d)
COMPOSE_PROJECT_NAME="$name" bash ops/local-volume.sh backup "$fixture/test.tgz"
[[ -s "$fixture/test.tgz" && "$before" == "$(setup_runs)" ]]
[[ "$original" == "$(read_snapshot)" ]]
rm -- "$fixture/test.tgz"
rmdir -- "$fixture"
check_project exec -T -e JOURNEY_TEST=isolated -e RESTART_TEST=yes app node --input-type=module < ops/verify-save.mjs
check_project exec -T -e JOURNEY_TEST=isolated -e RESTART_TEST=yes app node --input-type=module < ops/verify-runs.mjs
check_project stop app backend
check_project up -d --no-build --wait --wait-timeout 180
check_project exec -T -e JOURNEY_TEST=isolated -e RESTART_TEST=yes app node --input-type=module < ops/verify-save.mjs
check_project exec -T -e JOURNEY_TEST=isolated -e RESTART_TEST=yes app node --input-type=module < ops/verify-runs.mjs
[[ "$original" == "$(read_snapshot)" ]]
if [[ "${JOURNEY_BROWSER:-0}" != 0 ]]; then
  JOURNEY_TEST=isolated JOURNEY_TEST_URL="http://$(check_project port app 4173)" node --test ops/verify-ui.cjs
fi
