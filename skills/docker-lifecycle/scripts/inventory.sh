#!/usr/bin/env bash
# List resources for one task. This script never changes Docker state.
set -euo pipefail

if [[ $# != 1 || ! ${1-} =~ ^agent-[0-9a-f]{32}$ ]]; then
  echo "Usage: bash inventory.sh agent-<32 lowercase hex digits>" >&2
  exit 2
fi

filter="label=dev.agent.thread=$1"
flags='managed={{eq (.Label "dev.agent.managed") "true"}} disposable={{eq (.Label "dev.agent.disposable") "true"}}'

# Check all consumers, including stopped containers and unrelated tasks.
list_holders() {
  docker container ls --all --no-trunc --filter "$1" \
    --format '  holder {{.ID}} {{.Names}} {{.State}}'
}

# Some Docker versions return success with an empty ID on an API error.
engine=$(docker info --format '{{.ID}}')
if [[ -z $engine ]]; then
  echo "Could not identify the Docker engine." >&2
  exit 1
fi
if [[ ${DOCKER_TASK_ENGINE-$engine} != "$engine" ]]; then
  echo "Docker engine differs from the recorded task engine." >&2
  exit 1
fi

# Withhold partial results. Bash normally clears errexit in command substitutions.
inventory=$(
  set -e
  docker container ls --all --no-trunc --filter "$filter" \
    --format "container {{.ID}} {{.Names}} {{.State}} $flags"

  docker network ls --no-trunc --filter "$filter" --format "{{.ID}} {{.Name}} $flags" |
    while read -r id details; do
      printf 'network %s %s\n' "$id" "$details"
      list_holders "network=$id"
    done

  docker image ls --all --no-trunc --filter "$filter" --format '{{.ID}} {{.Repository}}:{{.Tag}}' |
    while read -r id tag; do
      printf 'image %s %s\n' "$id" "$tag"
      list_holders "ancestor=$id"
    done

  docker volume ls --filter "$filter" --format "{{.Name}} $flags" |
    while read -r volume labels; do
      printf 'volume %s %s\n' "$volume" "$labels"
      list_holders "volume=$volume"
    done
)

current=$(docker info --format '{{.ID}}')
if [[ $current != "$engine" ]]; then
  echo "Docker engine changed during inventory. Discarding results." >&2
  exit 1
fi
printf 'Engine %s\n' "$engine"
if [[ -n $inventory ]]; then
  printf '%s\n' "$inventory"
fi
