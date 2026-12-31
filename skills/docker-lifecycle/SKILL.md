---
name: docker-lifecycle
description: Manage Docker and Compose resources when starting services, building images, running containerized tests, or cleaning up a task. Track ownership, release temporary resources on success or failure, and preserve shared services, caches and persistent data.
---

# Docker Lifecycle

Own the resources you create from startup through cleanup. For questions and storage audits, inspect only. This skill grants no new permissions.

## Before starting

1. Identify the target with `docker context show` and `docker info --format '{{.ID}}'`. Check for endpoint overrides. If the ID is empty or the host is unexpected, resolve that before making changes.
2. Check the project's run instructions, existing containers (including stopped ones), volumes, mounts, ports and Compose projects. Reuse a compatible service only when the task can safely share its data. Record its original state and leave it intact.
3. For new resources, choose one unique owner per independent task. Keep the owner, engine ID, Compose files and profiles, created IDs or names, and anything the user wants running in the task context. Carry them across turns. Never infer ownership from a directory name, age or stopped state.

Generate the owner once in Bash. The `dev.agent.thread` label uses this portable task key. Restore the same value in subsequent shells. If you hand the task off, include the key and retained resources in the handoff.

```bash
token=$(openssl rand -hex 16) || exit 1
export DOCKER_TASK="agent-$token"
```

## While working

- Prefer `docker run --rm` for one-off jobs. For Compose, `docker compose run --rm` removes the job container but can leave dependencies running. Use `--no-deps` when they are already available. Use ephemeral storage for disposable test data when practical.
- Give an isolated stack its own project with `docker compose -p "${DOCKER_TASK:?}"` on **every** invocation. Check the resolved configuration for fixed container names, published ports, host paths, explicit volume names and external resources. A project name cannot isolate those. Avoid printing resolved secrets.
- Label new resources at creation. Set `dev.agent.disposable=true` only for objects the task can recreate and discard. Leave it false for data or previews that must survive. Keep existing resources outside this ownership scheme.

For a temporary Compose stack, apply labels to each resource separately. This example assumes a service named `test` and a new scratch volume. Adapt it in a task-local override and use the same files for startup and cleanup.

```yaml
x-task: &task
  dev.agent.managed: "true"
  dev.agent.thread: "${DOCKER_TASK:?set the task owner}"
  dev.agent.disposable: "true"

services:
  test:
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

For standalone containers use the same keys with `--label`. If building a disposable image, use a task-specific tag and build labels. Service labels do not propagate to images, networks or volumes.

## When a resource is no longer needed

Clean up promptly, including after failed tests. Capture the failure first and preserve its exit status. Leave requested previews available until the user is finished. On resumption after interruption, reconcile the recorded inventory before doing more work.

1. Run `bash scripts/inventory.sh "$DOCKER_TASK"` relative to this skill's directory. It lists matching labels and volume holders, including stopped containers. Check the engine ID against the original. If the command fails, treat its output as incomplete.
2. For routine cleanup require a creation record, the same engine, the exact task key and both `managed` and `disposable` labels set to `true` on the object itself. Inspect image labels separately. Recheck identities, mounts and consumers immediately before removal. Image tags can move and volume names can be reused. Keep anything uncertain, persistent or still needed by another consumer.
3. Stop and remove only finished, task-owned, disposable containers by ID. For an exclusively owned disposable stack, use the original Compose options and `down` after checking the affected resources. Avoid blanket `--volumes`, `--remove-orphans` and `--rmi` flags. Remove unused task networks and individually verified scratch volumes separately. Remove only task-specific image tags once no longer needed.
4. Preserve user data, bind-mounted files, shared services, base images and reusable build caches. Never force removal or run a global prune as part of task cleanup. If Docker reports a conflict, recheck consumers and leave the resource intact.
5. Rerun the inventory and verify recorded IDs, including any unlabeled dependencies. Report what was removed, what remains and why. For storage questions, distinguish Docker's reclaimable estimate from actual disk space returned to the host.
