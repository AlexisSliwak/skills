---
name: docker-lifecycle
description: Manage Docker and Compose resources for builds, tests, previews and cleanup. Track task ownership, remove verified temporary resources, and ask before uncertain or disruptive actions.
---

# Docker Lifecycle

For questions and storage audits, inspect only. Apply the user's permissions and the rules below **before** any operation that can stop, replace, delete or automatically discard a resource.

## Decide what needs approval

- **Clean up quietly** after the ownership checks below when this task created the resource for its own use, the work is finished, all affected data is disposable and nobody else depends on it. This includes failed test jobs and scratch databases made entirely from reproducible fixtures.
- **Leave unrelated resources alone.** Keep requested previews running. Preserve pre-existing or shared services, bind-mounted files, real databases, reusable caches and base images. There is no need to ask about resources just because they appear in an inventory.
- **If in doubt, ask before acting.** Inspect first. Get explicit user approval for any proposed action whose ownership, scope, data loss or disruption remains uncertain. Watch for changed targets, missing records and unexpected consumers. Age, stopped state, labels and Docker's reclaimable estimate cannot establish consent.

An explicit instruction covering the same targets, action and consequences counts as approval. A general request to free space does not authorize deleting an uncertain database. Permission to stop a service does not cover deleting its data.

Group related decisions in one question. Name the engine or project, exact targets, proposed action, reason for doubt and likely impact. Offer a safe option. For example, “The stopped `orders-db` container still uses `orders-data` on the local engine. Removing the volume would erase the database. Should I keep both, remove only the container, or remove both?”

Wait for a clear answer on those targets. Continue independent work and safe cleanup. If the user declines, cannot respond or gives an ambiguous answer, preserve the resources and report what remains. Recheck identity and impact before acting on approval. Ask again only if the scope or risk changed. If you cannot identify the target, resolve that first.

## Start isolated work

Check the intended Docker context and endpoint overrides. Inspect existing services, mounts, volumes and ports. Reuse a service only if safe for its data and other users. Record its original state.

Generate one key per independent task. Record it with the engine ID, Compose files and profiles, each new object's identity and purpose, and anything to keep. Restore those values on resumption or handoff. Never generate a new key to claim older resources.

```bash
DOCKER_TASK_ENGINE=$(docker info --format '{{.ID}}') || exit 1
: "${DOCKER_TASK_ENGINE:?Cannot identify the Docker engine}"
token=$(openssl rand -hex 16) || exit 1
export DOCKER_TASK_ENGINE DOCKER_TASK="agent-$token"
```

Apply the labels below at creation to each new disposable resource. For retained resources set `dev.agent.disposable` to `false`. Use `--label` for standalone containers and separate build labels and a unique tag for temporary images. Service labels do not propagate to volumes, networks or images.

Use `docker run --rm` or `docker compose run --rm` only if the writable layer and any auto-removed anonymous volumes can be discarded even on failure. Write deliverables to a dedicated output path or omit `--rm` and copy and verify them before cleanup. Check mounts before launch. Compose can start dependencies that outlive the job. Use `--no-deps` when they are unnecessary.

### Compose

Use the same unique project name (`-p`), explicit files (`-f`) and profiles throughout. Inspect the resolved configuration without exposing secrets. Fixed names, shared paths, external resources and published ports can cross project boundaries. `up` can replace existing containers. Prefer a fresh stack over disrupting one already in use.

For a standalone test image, set `TEST_IMAGE` and use this as a separate `task.yaml`. Validate with `docker compose -p "${DOCKER_TASK:?}" -f task.yaml config --quiet`. Do not merge these labels onto an existing project's default network or volumes.

```yaml
x-task: &task
  dev.agent.managed: "true"
  dev.agent.thread: "${DOCKER_TASK:?set the task owner}"
  dev.agent.disposable: "true"

services:
  test:
    image: "${TEST_IMAGE:?set the test image}"
    labels: *task
    volumes:
      - scratch:/scratch
volumes:
  scratch:
    labels: *task
networks:
  default:
    labels: *task
```

## Finish and verify

1. Clean up when the task no longer needs a resource. Preserve failure evidence and exit status. After interruptions, reconcile the records before resuming.
2. Run `bash scripts/inventory.sh "$DOCKER_TASK"` from the skill directory with the recorded `DOCKER_TASK_ENGINE` exported. This read-only helper lists matching resources and possible consumers, including stopped containers. On failure, pause affected cleanup and resolve the uncertainty. An empty list does not prove ownership or safety.
3. For cleanup without asking, match each target against the creation record, original engine, exact `dev.agent.thread` key, `dev.agent.managed=true` and `dev.agent.disposable=true`. Inspect image labels separately. Recheck IDs, volume creation details, tags, mounts and consumers immediately before acting. Tags can move and volume names can be reused.
4. Stop and remove only verified or explicitly approved containers by ID. Use Compose `down` only if every affected service and network passes the same checks. Handle mixed stacks individually. Recheck consumers before removing scratch volumes, networks or task-specific image tags. On conflict, leave the resource intact and investigate. Never force removal, prune globally or add blanket `--volumes`, `--remove-orphans` or `--rmi` flags during routine cleanup.
5. Rerun the inventory and check recorded IDs, including any unlabeled dependencies. Report removals, unresolved conflicts and anything deliberately retained. Distinguish estimated reclaimable space from storage actually returned to the host.
