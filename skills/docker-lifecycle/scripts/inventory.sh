#!/usr/bin/env bash
# List resources for one task. This script never changes Docker state.
set -euo pipefail

if [[ $# != 1 || ! ${1-} =~ ^agent-[0-9a-f]{32}$ ]]; then
  echo "Usage: bash inventory.sh agent-<32 lowercase hex digits>" >&2
  exit 2
fi

filter="label=dev.agent.thread=$1"
flags='managed={{.Label "dev.agent.managed"}} disposable={{.Label "dev.agent.disposable"}}'

# Some Docker versions return success with an empty ID on an API error.
engine=$(docker info --format '{{.ID}}')
if [[ -z $engine ]]; then
  echo "Could not identify the Docker engine." >&2
  exit 1
fi
printf 'Engine %s\n' "$engine"

docker container ls --all --no-trunc --filter "$filter" \
  --format "container {{.ID}} {{.Names}} {{.State}} $flags"
docker network ls --no-trunc --filter "$filter" \
  --format "network {{.ID}} {{.Name}} $flags"
docker image ls --all --no-trunc --filter "$filter" \
  --format 'image {{.ID}} {{.Repository}}:{{.Tag}}'

# Even a stopped container outside this task can hold a named volume.
docker volume ls --filter "$filter" --format "{{.Name}} $flags" |
  while read -r volume labels; do
    printf 'volume %s %s\n' "$volume" "$labels"
    docker container ls --all --no-trunc --filter "volume=$volume" \
      --format '  holder {{.ID}} {{.Names}} {{.State}}'
  done
