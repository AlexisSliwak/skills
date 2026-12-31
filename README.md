# Skills

A collection of [Agent Skills](https://agentskills.io/) for coding agents. Each skill lives in its own folder under [skills](skills).

## Install or refresh the collection

Use Git and a current Node.js LTS release with npm and npx. These commands were tested with Node.js 24 and the [Skills CLI](https://github.com/vercel-labs/skills) 1.13.1.

```bash
npx --yes skills@latest add AlexisSliwak/skills -g -s '*' -y
```

`npx` runs the version of Vercel's `skills` CLI tagged [`latest` on npm](https://docs.npmjs.com/cli/v11/commands/npm-dist-tag/). `AlexisSliwak/skills` is the GitHub repository the CLI downloads from.

This installs every skill globally for the selected or detected agents without prompts. Run it again to refresh the collection, including new skills. Keep the quotes around `'*'` so Bash passes the wildcard to the CLI. Installation can replace local edits to skills with the same name.

To install only Docker Lifecycle for Codex, use this instead.

```bash
npx --yes skills@latest add AlexisSliwak/skills -g -a codex -s docker-lifecycle -y
```

Check the global list for `docker-lifecycle`. Once installed from GitHub, you can update the skills you already selected from this repository.

```bash
npx --yes skills@latest list -g
npx --yes skills@latest update -g --source AlexisSliwak/skills -y
```

Updates run when you invoke the command. No background service is installed.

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

From the repository root, check discovery before publishing. A local path is useful for testing but has no upstream for updates.

```bash
npx --yes skills@latest add . --list
```

Run the Docker Lifecycle tests on Linux or WSL with Python 3, Bash, the Docker CLI and the Compose plugin. They use a temporary Unix socket and synthetic Docker data. A running Docker daemon is unnecessary.

```bash
python3 -B tests/test_docker_lifecycle.py -v
```
