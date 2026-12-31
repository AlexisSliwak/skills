# Game rules that depend on context

Read this before designing a schema, route or estimator. Use it again whenever a patch, setting, story flag or player decision changes what the guide can say. The goal is to answer “what is true here, what would change over there and what can I still do?” with a single consistent interpretation of the game.

## Find the dimensions of this game

Work from the game’s own language. Start with one observed playthrough, settings screens, the current rules and evidence from [catalog research](catalog.md). Compare deliberately different saves, official changes and independent guides. Ask **what else has to be true for this sentence, screenshot, counter, number or instruction to hold?** Record contradictions as candidate missing conditions. A missing row in a list does not establish absence.

1. Enumerate game identities and time periods. Check installment, release, SKU, region, localization, store, platform, generation, content ownership, version, hotfix, legacy state, service availability, rotation and season.
2. Check the run itself. Look for mode, difficulty at start, minimum difficulty maintained, current difficulty, assist flags, progress transfer, branching origin, character, class, party, faction, world type, seed, mutators, challenge, accessibility settings, mods, custom rules and save restrictions.
3. Trace changing state. Look for chapter, cycle, world phase, schedule, weather, hour, quest stage, reputation, hidden counters, possession, allocation, NPC, location, loadout, previous uses, pity, cooldown, streak, losses, reset and respawn. A condition may be history-dependent even when two current screens match.
4. Check multiplayer roles. Account, server, character, squad, leader, host, guest, match, region, queue, difficulty scaling, contribution, shared or personal loot, rank restrictions, cross-play, private lobbies and participation requirements may each matter.
5. Separate the player’s objectives, ability, equipment confidence, aversion to risk, spare time, play style, preferred ending, reading device and privacy preferences. These change the advice or display. They acquire game significance only through separately verified game rules.
6. Follow surprises beyond this list. For each command, item, outcome, clock or statistic, look upstream for its conditions and downstream for consumers. Add a dimension or an aspect when a difference is still unexplained. Track dependencies in both directions. Repeat until every relevant exception has a record, an exclusion with evidence, or an explicit unresolved question and safe behavior.

Avoid a setup questionnaire. Detect supported information only from authorized inputs. Ask the smallest discriminating question when a real difference matters. Supply a quick way to identify the answer in the game and an “unsure” path. A visible default can support an estimate. It cannot certify an award condition or grant access.

## Describe each dimension

Persist a typed ID, supported values or intervals, legal transitions, what fixes or resets it, actor, scope, time domain, effective interval, provenance, observation status and rules version. Distinguish a correction to an existing fact, a new event, a changed game setting from now on, a separate save and a planning preview. Identify sticky consequences such as “ever lowered difficulty”, “first eligible kill this week” or “never used assist”. Store start, transition and evidence of continuous compliance separately. Unknown history stays unknown.

For every affected entity audit **all** columns. Supply a concrete rule, scoped invariant, evidenced exclusion or unresolved status with a fallback. Repeat for any game-specific columns you add. Probe the reverse question too. Given a changed output, which inputs or histories might explain it?

| Aspect | Questions to resolve |
| --- | --- |
| Presence | Can it exist, disappear, return, transform or move into a different mode? Does it count once, per copy, per cycle or infinitely? |
| Identity | Is this the same object, another version, a title alias, an upgrade, a replacement or a new action? Can a prior receipt be credited? |
| Mechanics | What changes in effects, caps, enemy behavior, AI, controls, success rules, scaling, breakpoints or hidden interactions? |
| Sources | Which spawn, shop, recipe, drop, dialogue, map layer, transport edge, alternate recovery and destination apply now? |
| Resources | What is earned, available, consumed, reserved, refunded or carried over? Include currencies, time, slots, quantities, shared stock and random yield. |
| Access | What is required to start, sustain, finish or collect? Which alternatives exist? What conditions prohibit it? |
| Risks | What closes, degrades, repeats, resets or becomes uncertain? When is the last safe action and what recovery exists? |
| Evidence | Which checks, witnesses, exclusions, counters, awards, negative conditions or temporal proofs change? Scope account, run and participant separately. |
| Goals | Which denominators, mutually exclusive completions, category credits, alternate runs and finish conditions change? |
| Routing | Which action, prerequisite, build, sequence, return, route comparison and eligibility threshold should move? |
| Timing | Which rate, duration, retry law, queue, overlap, clock, cooldown, calendar or sample cohort changes? |
| Presentation | Which instructions, labels, translations, prompts, cues, maps, media, protected information, search results and explanations need a different version? |

These are review prompts. Generate only features that enable an actual decision, reliable tracking or recovery for this title.

## Resolve the active rules

Represent a rule as a stable ID, output key, condition on the current or historical context, effective version, result, supporting sources, confidence and verification test. Store rates with units, typed relations and conditions rather than fragments of localized prose. Retain explicit values for unavailable, zero, unknown, not applicable and unchanged. Keep sources for invariant claims too. If the rule moves a drop, replace the old source and every obsolete edge. Merging lists by concatenation can quietly create a false second source.

For raw scoped observations `D` and candidate context `x` let `H(D,x)` contain every legal history consistent with the observations, compatible rules and time. Apply the [completion contract](evidence.md) separately to each history. A check belongs to the certain set only if all histories imply it. A guaranteed next action must be safe in every still-plausible state to which its advice applies. A conditional suggestion must identify its guard and how to verify it. When histories disagree about a route, a cost or timing, show alternatives, bounds or an explicit unknown. If there is **no** compatible history, stop that inference, isolate the contradiction and offer correction. An empty set can never prove everything.

1. Build a dependency graph. Partition genuinely independent components. Connect axes when they affect the same field, predicate, resource, state transition, cumulative threshold or derived output. Compose the resolved results before computing downstream facts. Never assume separability from the absence of a reported exception.
2. Resolve directly from an immutable baseline. For an applicable field, an explicitly verified narrower rule can override a broad one only where its condition implies the broad condition. Two maximal rules that disagree require an explicit intersection rule, a supported exclusion or an unresolved result. File order has no meaning. Detect shadows, cycles, gaps and invalid references before shipping.
3. Enumerate every legal row of a small component. For continuous or huge domains, derive behaviorally equivalent classes, boundary values and interactions from the actual formulas. Check equality, just below and above, saturation, integer rounding order and threshold crossings. Use symbolic constraints, small exact oracles or state-machine traversal for history and procedural cases. Pairwise tests can discover defects. They cannot certify an untested higher-order interaction.
4. Compute one versioned projection. Evaluate membership and identity, mechanics, prices, sources and directional map edges, transitions, [evidence](evidence.md), [deadlines](deadlines.md), [goals](focus.md), readiness, [time](timing.md), [decisions](decisions.md), recommendations and session budgets. Apply [spoiler protection](spoilers.md) last. All callers use the same projection or a clearly named historical one. Test UI, backend, deep links, search, pin, menu, export, import and restored snapshots.
5. On any input change, invalidate dependent results transitively, including costs for later purchases, map pins, availability of other quests, guidance, travel, retry estimates and counterfactuals. Include rules version, run, evidence revision, preferences, explicit clock boundary and mode in relevant cache keys. Recompute pure projections from inputs. A→B→A must restore the same output when no intervening event matters. A real irreversible transition must retain its history.
6. Preview a material change before writing. Identify removed or uncertain checks, blocked goals, newly available work, deadlines, estimates, assumptions and the next safe action. A reversible preference needs no achievement prompt. Commit one validated revision through the usual conflict checks. Keep omitted rows, original receipts, unknowns, timers, old rule IDs and independent evidence. Show out-of-scope entries separately and support correction, undo and migration. Never relabel yesterday’s clear using today’s difficulty.

## Scope rules to verified history

Use a history axis when the same receipt means different things depending on the version, period, run or origin at the time. An axis is separate from the current display settings.

```json
{
  "context": {
    "axes": {"period": {"values": ["before", "after"], "key": "history:period"}},
    "exclude": [],
    "evidence": [{"from": ["old-badge"], "proves": {"period": "before"}, "reason": "Only the old version awarded this badge."}]
  },
  "rules": [
    {"target": "shop", "from": ["receipt"], "context": {"period": "before"}, "reason": "The shop was the only source."},
    {"target": "chest", "from": ["receipt"], "context": {"period": "after"}, "reason": "The chest replaced the shop."}
  ]
}
```

- While the axis is unknown, the engine keeps only what every supported history implies. If both sources require a visit, the receipt proves the visit and neither source.
- `key` names the saved observation. Leave it out if the player cannot verify the value. Use `history:` keys, or `ctx-platform` for the platform of this run. A current setting such as `ctx-difficulty` is rejected. Add `...historyFields(guide)` to the accepted profile options and offer an “unsure” choice that clears the entry.
- `evidence` lets a check prove a value. `exclude` lists combinations that cannot occur. An observation that contradicts either one is a conflict. An observed value that a later catalog no longer lists counts as unknown.
- An axis has one value for the whole save. If separate items can have different origins, give each its own axis. Keep account and current-run accomplishments as different facts, and link them only with a rule for the origin.
- Recorded timestamps say when a box was checked, never when the event happened. They are not evidence for an axis.

Test a receipt on every relevant edition, including one without that award. Start with no edition selected. Record the receipt, identify the platform and then correct it. Compare the exact award IDs, numeric credit and confirmation at each change. A platform can prove one qualifying result without revealing its identity. A switch that only changes which tasks are displayed supplies no such proof. When an award itself establishes an early departure, put that receipt between the applicable visits in the [independent schedule](verification.md#coverage-ledger). Undo must reopen the opportunity if the receipt was its only witness.

Use the optional `roster.platforms` in [coverage](adapter.md#write-independent-acceptance-cases) to check each static platform list against an independent source. Include shared IDs on every applicable list and use an empty list for an edition with no records. An award-only edition and an edition without awards can belong to the same catalog. Exercise an equal-size swap of two IDs. Check the roster again after a settings change that hides a member but leaves its saved evidence intact.

An omitted `minimum` requires all applicable members. For a fixed roster of two checks this is equivalent to specifying two. If a platform, setting or branch can remove a member, keep the distinction in the independent goal ledger. A player on the smaller edition could finish the applicable list and still fall short of a fixed target of two.

Use [ordered event witnesses](evidence.md#ordered-events) if the history of a decision matters. Validate all relevant context combinations against the same baseline for the live state, every simulated step, commit, conflict, inverse and restored version. If the active rules change availability, compare each side under its own projected windows. If the evidence itself is historical, keep the original context, or intersect every remaining history when unknown.

## Runnable contract

Test the combination at the **consumer**. A setting moving a source and another closing the only entrance can jointly invalidate the route even when no individual output conflicts. The [interaction checker](../assets/local/ops/interactions.mjs) exercises legal products up to 4,096 combinations. For larger products it varies the factors together for each supported structural dependency, including possible prerequisite cycles, recovery links, ranks and timing comparisons, with legal values elsewhere. It rejects oversized connected checks. Extend this analysis for new consumers. Verify one genuinely joint counterexample and one pair of independent changes. Distinct typed outputs with the same JSON object key cannot be looked up safely through `cases`.

If uncertainty remains, [ask for a discriminating observation](strategy.md#ask-only-what-changes-the-next-action) only when useful. Withhold only affected details. An unresolved optional hint or photo cannot suppress an otherwise safe action. Unresolved eligibility, requirements or consequences can.

Define only axes that the actual game needs. The [data adapter](adapter.md#bind-variants-and-decisions) accepts zero components, multiple independent components and components with interacting settings. Test the unknown state as well as every listed value. Use a shared component for restrictions that otherwise yield incompatible results under partial inputs. If the same setting controls multiple subsystems, bind all of them or implement a domain adapter and independent tests. Current settings may influence advice, never retroactively establish historical choices.

For one calibration case, consult [the example ledger](../assets/local/data/planning.json), [the finite resolver](../assets/local/server/scenarios.js), [world projection](../assets/local/server/contexts.js) and [runtime checks](../assets/local/tests/routes.test.js). The fixture’s normal dry world has a jetty marker, tool strength 3, a two-token upgrade, an eight-coin sale and a two-minute signal. Expert changes strength, price, payout and effort. Flooding moves the marker and recovery shop. Only their intersection removes the upgrade. Previous upgrade evidence remains valid because the example’s ownership proof is invariant. If that implication varies in your game, [scope the rule to a verified history](#scope-rules-to-verified-history). [The two-source test](../assets/local/tests/scenarios.test.js) demonstrates why to close each supported state first and only then intersect the results. A receipt can prove a visit by different witnesses without identifying which source the player used.

- Use `projectGuide(original, direct)` for every screen, preview, commit, restore and undo. It always starts from the original catalog and memoizes recent settings. A→B→A restores the same values, including after eviction. `applyScenario(original, context)` is the same projection for a hypothetical choice. Treat both results as read-only.
- Pass the original catalog to `resolveProgress` and `examine`. Proof rules never come from a projection. When a setting moves a cutoff, the change preview judges the earlier state by the earlier guide and the new state by the new one.
- An unsupported combination makes `projectGuide` throw. `resolveProgress` reports it as a conflict, so check `supportedScenario(original, direct)` before projecting imported data.
- In `data/planning.json` give each component its own finite axes, provenance, named outputs annotated with affected aspects, and independently authored cases. Each `at` combination needs either a complete `expect` or an evidenced `excluded` reason. Each axis audit partitions aspects into `varies`, `fixed`, `outside` and `unknown`. Include a scope note and a `fallback` for unknowns. Treat coupled values that cannot differ independently as one legal axis. Use `extraAspects` to extend the vocabulary. For a constant domain document the omission.
- The checker compares matched rows differing on only one axis and rejects unreviewed effects or claims without a witness. It also checks the clock and decision specifications. Run `python3 ops/check_planning.py`. The finite helper caps one component at 4,096 combinations. Split by proven independence or extend the checker with a valid domain-specific oracle. Never silently truncate.
- Give every component, decision and clock its own ID within that list. Explain each empty section in `omitted`. A populated section cannot be listed as omitted. If only one edition ships, a `platform` axis can contain that single value. Mark its effects fixed and test that row. Other selectable settings require at least two choices. Number spellings such as `1` and `1.0` represent the same value. A boolean, a numeric zero and an unavailable result are three different predictions.
- For a timed guide, check each active step's base duration with `minutes` on a [walkthrough checkpoint](adapter.md#write-independent-acceptance-cases). For example, `{"minutes":{"印":0.25,"inspect":null}}` predicts a 15-second mark and an explicitly untimed inspection after the checkpoint's edits. Resolve the relevant settings first. An excluded step or an uncertain estimate cannot satisfy a prediction of no timing. Vary the platform, presence and duration together. The [release check](../assets/local/ops/check-catalog.mjs) requires a prediction for each distinct active numeric duration per step, before travel, retries or rounding. This also checks that the right step uses each output from the context table.
- Compare every expected result against the actual app in automated tests. Derive expected outcomes independently of production functions. Test combined consumers, missing context, different legal histories with the same current settings, exclusions, inverse changes, stale clients and a patch that invalidates an old assumption. Inject a missing interaction and confirm the check fails. Record remaining coverage gaps. A structural pass cannot establish that the original game facts are complete.
