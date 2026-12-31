---
name: create-game-journey-app
description: Use only when the user explicitly selects or names this skill. Design, build, adapt or test a local game companion from a title or supplied rules. Model guidance, progress and planning around player decisions and observed mechanics. Also use for explicit requests to test or extend this skill.
---

# Create a game journey app

Run only when the user invokes `$create-game-journey-app` or explicitly selects this skill. Installation and updates never start a game project. Choose the workflow from the request.

- **New companion.** When invoked with just a title, deliver a researched app, editable source, installable local package and verification report. For a supplied original ruleset, use that material as the authority. Mark gaps and preserve the author's terminology.
- **Design only.** Follow [the design process](references/design.md) through the pre-build check. Deliver the model, player flows, decisions, probes, uncertainties and verification plan. Leave implementation and deployment for a build request.
- **Existing companion.** Read its setup and data contract first. Reproduce the affected behavior on an isolated copy. Reopen the [design](references/design.md) for affected mechanics and their dependencies. Trace the change through the [capability matrix](references/parity.md), including old saves, disclosure, offline edits, correction and packaging. Keep existing identities and data.
- **Test or extend this skill.** Start with [testing generality](references/verification.md#test-generality). Use independent cases and a detached copy, reproduce failures, correct the shared cause and rerun the generated apps. Keep private experiments outside the installable package.
- **Question or assessment.** Answer the question at the requested scope. A mention of a game in an unrelated conversation needs no project.

Start with the player's actual question and the game's rules. A title supplies **no** evidence that a particular mechanic, platform, outcome or finite completion percentage exists. Apply the same standard of evidence and usability across games. A reference, collaborative tool, rehearsal aid or ongoing activity may need no checklist, next move or finish.

The directory containing this file is `skill_dir`. Resolve links from their containing files. The directory may be read-only and installed globally. No reference repository, sibling skill, private data or pre-existing save is needed. Research and the first container build normally require network access. Keep all runtime services local.

## Design before building

For every new game, follow [the design process](references/design.md) before selecting features or a template. First identify the game, rules, audience and scope. Walk forward from the game's actions and backward from the player's questions. Reconcile both against independent sources. Include failures, hidden information, external effects, transitions and interactions. Extend the vocabulary for anything the existing examples miss.

Keep the independent brief and the proposed model in a separate QA directory `qa`. Write expected cases before implementation. Run the [design check](references/design-check.md) and resolve missing coverage, unsupported conclusions and lost distinctions. If two histories look identical to the player, advice cannot depend on the hidden difference. If two observations need different answers, the app must preserve the distinction.

```bash
python3 -I "$skill_dir/scripts/check_design.py" "$qa/brief.json" "$qa/design.json" --explain
```

Choose each interface and implementation by the verified decision it supports. Decide what the companion may observe and retain. A [read-only reference](references/design-check.md#design-without-player-data) can leave the entire decision to the players. Prove the relevant behavior for the stated scope or narrow the promise explicitly. For an extension, update the affected cases and rerun them.

Use the same acceptance standard for every question. Trace it to its sources, model, interface, tests and remaining limits. Reopen that chain whenever later research or testing uncovers another mechanic. No number of correctly modeled features compensates for an unsupported answer elsewhere.

## Build a new companion

1. **Identify the game.** Start the [design process](#design-before-building) with [research](references/catalog.md#scope-first). Verify title, releases, patches and modes. Research the common ground first. Resolve material ambiguity with a selector or one targeted question. Record uncertainties and scope. For an unreleased or inaccessible game, follow [the evidence boundary](references/adaptation.md#when-facts-are-missing).
2. **Research outcomes and interactions.** Apply [context resolution](references/contexts.md), [coverage](references/collection-scope.md) and [focus](references/focus.md) where relevant. Reconcile independent sources. Inventory each checkable unit, route, alternative and completion cue that exists. Audit interactions that change goals, content, labels, sources, prices, timing or history. Consider independent runs, local and account-wide progress. Give each [tracker its own labels](references/playthroughs.md#label-each-record-in-its-own-scope), including when different editions coexist. Preserve incompatible results separately.
3. **Check the proposed design.** Complete the [model and independent probes](references/design.md#2-define-what-can-actually-happen). Use [adaptation](references/adaptation.md) and the [capability matrix](references/parity.md) to trace every decision to its implementation and tests. Consult [patterns](references/game-patterns.md) afterward to challenge assumptions. Add missing capabilities and omit irrelevant ones. Run the [design check](references/design-check.md). Apply the following steps only to the mechanics and data the design calls for.
4. **Audit risk in every game.** Follow [deadlines](references/deadlines.md). Identify the last safe action, alternative triggers, consequence, recovery and uncertainty. Warn before the act that closes a path. Test the [route back](references/deadlines.md#keep-four-kinds-of-order-separate) even for an optional visit. Distinguish a suggested pause from temporary and final exits. If no deadlines exist, document that finding and omit the timeline.
5. **Define evidence before scoring.** Respect the [collection boundary](references/save-safety.md#respect-the-collection-boundary). For checkable facts follow [the completion contract](references/evidence.md). Compute exactly the unavoidable additional facts in all compatible histories, including awards. Missing checks are unknown. Keep one visible check state with separate direct evidence and witnesses. Prove [numeric credit](references/evidence.md#counts-and-observations) separately from names. Three wins can be certain while every opponent is still unknown. Show the player [new implied checks](references/evidence.md#new-checks-rule) before saving. A second proof alone needs no confirmation. Handle contradictions, deadline risks and destructive replacements explicitly. For durable edits provide immediate Undo and permanent searchable History. Reverse [the recorded event](references/save-safety.md#invert-the-actual-write) with its full dependencies. Preserve independent evidence across corrections, imports, concurrent and offline writes, and upgrades.
6. **Prove the player can follow the plan.** Use [strategy](references/strategy.md) and [planning](references/planning.md). Test common legal moves, joint feasibility, every response and eventual progress before ranking. For teams, [test each role’s view](references/strategy.md#check-who-can-act-on-a-cue) at the moment of choice. If several observations are needed, [ask one useful question](references/strategy.md#ask-only-what-changes-the-next-action) at a time. Preserve real opportunities on detours. Compare [decisions](references/decisions.md) with transparent criteria and a reversible preview. For a goal spanning runs, [prove how many more starts](references/playthroughs.md#prove-a-minimum-across-runs) it needs. Model [time](references/timing.md) only where supported. Verify [hard limits together](references/strategy.md#meet-all-limits-with-one-plan) on one playable route. Separate best times and prices may be incompatible. For ongoing goals, check [what allows another cycle](references/strategy.md#prove-a-route-can-repeat). Keep plans, previews, proximity and elapsed time separate from proof.
7. **Build for this player.** Write [playable instructions](references/catalog.md#write-one-playable-step) with a recognition cue, action, result and recovery. Derive [progress and next actions](references/catalog.md#write-for-a-changing-save) from current evidence. [Test the wording](references/verification.md#test-live-directions) before and after a detour, correction and sync. Follow [experience](references/experience.md), [cross-screen workflows](references/player-workflows.md) and [spoiler protection](references/spoilers.md). Trace a real decision through lookup, play, interruption, correction and return. Reuse the same feasibility and disclosure rules at every entry point. Keep ordinary facts and safe finish cues usable. Let players request one hint without disclosing an answer. Persist each disclosure independently. Use [visuals](references/media.md) that identify the subject or action. Use an [interactive map](references/map.md) only for useful navigation. In Auto and Merge, [show remaining stops](references/map.md#count-remaining-stops) without zooming. Otherwise choose the game's natural lookup tool.
8. **Implement and ship.** Follow [deployment](references/docker.md). Run React and a same-origin service locally through Docker Compose. Use a distinct namespace and free port. For saved data use private self-hosted Convex and persistent storage. Keep media local except explicit external watch and source links. Use the [finite adapter](references/adapter.md) only where it preserves the design. Implement the missing model, presentation and tests directly where needed.
9. **Prove it.** Follow [verification](references/verification.md), including the [whole graph](references/verification.md#verify-the-whole-graph-and-its-explanations) and [real interactions](references/verification.md#exercise-real-interactions). Rehearse real goals from fresh, returning, off-route, conflicting and restored states. Test actual primary actions separately from catch-up edits. Mutate a threshold, a platform rule and a recommended action where applicable. Demonstrate that the tests catch each mistake. Test negative cases for every omitted feature. Verify the extracted package and report scope, limits, tested versions, URL, phone setup and recovery.

Compare [actual inputs and answers](references/design-check.md#check-the-running-app) with the frozen probes on the delivered build. Also test complete workflows and recovery. Report proof, bounded checks, samples and gaps separately for each player question.

```bash
python3 -I "$skill_dir/scripts/check_design.py" "$qa/brief.json" "$qa/design.json" --results "$qa/results.json"
```

## Bootstrap outside the installation

For a new app using the starter, author the public JSON pack described in [the adapter contract](references/adapter.md#author-the-input-directory) in a separate directory. Choose `catalog`, a new `destination`, a unique `slug` and a free `port` in the user's workspace. Use Bash, Python 3.10+, Node and Docker with Compose for development checks. Nothing is installed on the player's game system. Integrate existing apps directly without running the generator over them. For a dedicated model, retain the applicable service, verification and recovery checks and supply equivalent tests for the replaced components.

If any essential rule does not fit the finite adapter, [extend a private copy first](references/adapter.md#extend-the-adapter) and set `adapter` to that directory. Otherwise leave `adapter` unset. Keep the original skill unchanged during game development.

```bash
python3 -I "$skill_dir/scripts/check_bundle.py" --node
generator="${adapter:-$skill_dir}/scripts/create_project.py"
python3 -I "$generator" "$destination" \
  --slug "$slug" --port "$port" --catalog "$catalog"
cd "$destination"
node ops/check-catalog.mjs --release
python3 ops/check_coverage.py
python3 ops/check_planning.py
python3 ops/check_timing.py
python3 ops/check_evidence.py --runtime
python3 ops/check_evidence.py --runtime --guide data/guide.json
docker run --rm --volume "$PWD:/work:ro" --workdir /work node:24.18.0-bookworm-slim node --test
JOURNEY_BROWSER=1 bash ops/verify-local.sh
```

The [browser prerequisites](references/verification.md#exercise-real-interactions) and [split oracle procedure](references/verification.md#inference-oracle) are included. The isolated stack uses disposable storage and loopback. To launch a requested installation, verify the intended target and preserve any existing save before running `docker compose up -d --build --wait`. Keep package-only work separate from live services.

Use `--example` in place of `--catalog "$catalog"` only for a disposable calibration project. The [fictional branching example](assets/local/data/guide.json) and [contrasting cases](references/adapter.md#exercise-the-boundaries) test the tools. A passing example cannot establish coverage of a different game. Never deliver a renamed fixture.

## Maintain portability

After each change trace the affected [capabilities](references/parity.md#maintain-after-each-change) through guides, code, data, reverse operations and tests. Keep the starter manifest in `scripts/create_project.py` synchronized with `assets/local`. Run package checks from another directory. For changes to shared behavior, [retest generated apps](references/verification.md#retest-the-supplied-games) with `check_bundle.py --browser all`. Add `--engine all` for Chromium, WebKit and Firefox. To isolate large lists, use `--browser longlist`. It generates 2,800 entries on demand. Ship this entire directory including hidden files. Keep real player evidence, credentials and machine-specific paths outside the skill.
