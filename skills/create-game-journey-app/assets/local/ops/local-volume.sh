#!/usr/bin/env bash
# Back up the entire local save, including history and instance credentials.
# Recover only our own trusted archives, always into a new Compose project.
set -euo pipefail
umask 077
root=$(cd -- "$(dirname -- "$0")/.." && pwd)
helper=node:24.18.0-bookworm-slim
project() { docker compose --project-directory "$root" -f "$root/compose.yaml" "$@"; }
mount_name() {
  docker inspect -f '{{range .Mounts}}{{if eq .Destination "/convex/data"}}{{.Name}}{{end}}{{end}}' "$1"
}
usage() {
  echo "Use 'bash ops/local-volume.sh backup FILE' or 'bash ops/local-volume.sh recover FILE NEW_NAME PORT'." >&2
  exit 2
}
[[ $# -ge 2 ]] || usage
file=$2
case "$1" in
  backup)
    [[ $# == 2 && ! -e "$file" && ! -L "$file" && -d "$(dirname -- "$file")" ]] || usage
    backend=$(project ps -q backend)
    app=$(project ps -q app)
    [[ -n "$backend" && -n "$app" && "$backend$app" != *$'\n'* ]] || {
      echo 'Start one backend and one app before backing up.' >&2
      exit 1
    }
    volume=$(mount_name "$backend")
    [[ "$volume" == *_convex-data ]] || exit 1
    docker image inspect "$helper" >/dev/null 2>&1 || docker pull "$helper" >/dev/null
    # Compose can restart completed dependencies, including a stale deploy job.
    # Bring back only the two exact containers that were running before the copy.
    restart_services() {
      local limit=$((SECONDS + 120)) health
      docker container start "$backend" "$app" >/dev/null
      while (( SECONDS < limit )); do
        health=$(docker inspect -f '{{.State.Health.Status}}' "$backend" "$app")
        if [[ "$health" == $'healthy\nhealthy' ]]; then return 0; fi
        sleep 1
      done
      echo 'Check app and backend health. Restart did not finish in two minutes.' >&2
      return 1
    }
    trap restart_services EXIT
    project stop app backend
    set -C
    docker run --rm --network none --mount "type=volume,source=$volume,target=/source,readonly" \
      "$helper" tar -czf - -C /source . > "$file"
    tar -tzf "$file" >/dev/null
    trap - EXIT
    restart_services
    echo "Backup verified. Store privately. $file"
    ;;
  recover)
    [[ $# == 4 && -f "$file" && -s "$file" ]] || usage
    name=$3
    port=$4
    [[ "$name" =~ ^[a-z0-9][a-z0-9-]{2,60}$ && "$port" =~ ^[1-9][0-9]{3,4}$ && "$port" -le 65535 ]] || usage
    export COMPOSE_PROJECT_NAME="$name" BIND_ADDRESS=127.0.0.1 APP_PORT="$port" LAN_HOST=""
    if [[ -n "$(project ps --all --quiet)" || -n "$(docker volume ls -q --filter "label=com.docker.compose.project=$name")" ]] || docker volume inspect "$name"_convex-data >/dev/null 2>&1; then
      echo 'That project already exists. Choose a new name. Nothing was replaced.' >&2
      exit 1
    fi
    tar -tzf "$file" >/dev/null
    project create --no-build backend
    volume=$(mount_name "$(project ps --all --quiet backend)")
    [[ "$volume" == "$name"_convex-data ]] || exit 1
    docker run --rm -i --network none --mount "type=volume,source=$volume,target=/restore" \
      "$helper" bash -ec '[[ -z "$(ls -A /restore)" ]] && tar -xzf - -C /restore' < "$file"
    project up -d --build --wait --wait-timeout 150
    echo "Restored a separate copy at http://127.0.0.1:$port"
    ;;
  *) usage ;;
esac
