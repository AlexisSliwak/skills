# Skills

A collection of [Agent Skills](https://agentskills.io/) for coding agents. Each skill lives in its own folder under [skills](skills).

| Skill | Use it to |
| --- | --- |
| [Create Game Journey App](#create-game-journey-app) | Design, build or test a game companion. In Codex, invoke it explicitly. |
| [Docker Lifecycle](#docker-lifecycle) | Track task-owned resources and protect shared Docker data. |

## Install or refresh the collection

Use Git and a current Node.js LTS release with npm and npx. These commands were tested with Node.js 24 and the [Skills CLI](https://github.com/vercel-labs/skills) 1.13.1.

```bash
npx --yes skills@latest add AlexisSliwak/skills -g -s '*' -y
```

`npx` runs Vercel’s Skills CLI. It downloads the skills from [AlexisSliwak/skills](https://github.com/AlexisSliwak/skills) and installs them globally for the selected or detected agents without prompts. Run it again to include new skills. Quote `'*'` so Bash passes the wildcard to the CLI. Save local edits first because refreshing a skill can overwrite them.

To install only Docker Lifecycle for Codex, use this instead.

```bash
npx --yes skills@latest add AlexisSliwak/skills -g -a codex -s docker-lifecycle -y
```

To install only the game companion skill for Codex, run this command.

```bash
npx --yes skills@latest add AlexisSliwak/skills -g -a codex -s create-game-journey-app -y
```

Check the global list and update the skills you already selected from this repository.

```bash
npx --yes skills@latest list -g
npx --yes skills@latest update -g --source AlexisSliwak/skills -y
```

Updates run when you invoke the command. No background service is installed.

### Switching from the old game skill installer

If you previously used `create-game-journey-app` or `@alexissliwak/agent-skills` from npm, check `~/.agents/skills` and `$CODEX_HOME/skills` (normally `~/.codex/skills`) for an existing `create-game-journey-app` directory. Preserve the previous copy and any edits outside those directories before installing from GitHub. Keep one active copy. The Skills CLI tracks its source for updates. Your game projects and saves stay separate.

## Create Game Journey App

[Create Game Journey App](skills/create-game-journey-app/SKILL.md) starts from the player’s decisions and the rules of the game. It can adapt an existing app, build a local companion or stop after designing one. Progress and hints should follow what the player actually did, even when they complete objectives in a different order.

**Use it manually in Codex.** Select the skill or include `$create-game-journey-app` in your request. Restart Codex if the skill does not appear. Open a separate workspace for the game and try one of these prompts.

> Use $create-game-journey-app to design a companion for my tabletop game. I’ll supply the rules. Keep simultaneous choices private and stop after the design.

> Use $create-game-journey-app to build a local companion for [game, edition and platform]. Help me resume after a break, find remaining objectives in any order and correct mistakes without losing independent progress.

For a worked example, follow the [design check](skills/create-game-journey-app/references/design-check.md). For a new build, see the [catalog and custom adapter guide](skills/create-game-journey-app/references/adapter.md) and [local Docker setup](skills/create-game-journey-app/references/docker.md). Keep private records outside the skill.

## Docker Lifecycle

[Docker Lifecycle](skills/docker-lifecycle/SKILL.md) lets an agent clean up verified, disposable resources it created for a task without prompting for each one. It preserves requested previews and shared data. If ownership or impact is unclear, the agent asks for explicit approval before proceeding with the affected resources. An earlier approval for the same action and consequences still counts.

The inventory script is read-only. The skill guides the agent while it works. It cannot enforce Docker permissions or trigger cleanup after a session closes.

Use a working Docker CLI and engine, Bash, OpenSSL for generating task IDs, and Docker Compose for multi-service stacks. In a new Codex session, try the following prompt.

> Use $docker-lifecycle to run the integration tests in an isolated stack. Remove temporary resources afterward and tell me what you kept.

## Add a skill

Create `skills/<name>/SKILL.md` with a matching lowercase, hyphenated name and a description that says when to use it. Keep any scripts or references inside that skill's directory.

```markdown
---
name: example-skill
description: Explain the task this skill handles and when the agent should use it.
---

# Example skill

Write the instructions here.
```

## Verify the collection

From the repository root, list the skills without installing them and test a named install and refresh in a temporary project. A local path is useful for testing but has no upstream for updates.

```bash
npx --yes skills@latest add . --list
python3 -B tests/test_game_journey_install.py -v
```

Use Python 3.10+ and Node.js 24 for the game skill’s design and generated-project checks. Run these from the repository root. The full suite uses temporary symbolic links and multilingual text. If Windows denies link creation, use the Linux filesystem in WSL. For encoding errors on Windows, use Python 3.15 or newer.

```bash
skill=skills/create-game-journey-app
python3 -I "$skill/scripts/test_design.py"
python3 -I "$skill/scripts/check_bundle.py" --node
```

See [the verification guide](skills/create-game-journey-app/references/verification.md) for browser checks and tests with unfamiliar game rules.

Run the Docker Lifecycle tests on Linux or WSL with Python 3, Bash, the Docker CLI and the Compose plugin. They use a temporary Unix socket and synthetic Docker data. A running Docker daemon is unnecessary.

```bash
python3 -B tests/test_docker_lifecycle.py -v
```
