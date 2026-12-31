# Completion is a set of known facts

[Disclosure preferences](spoilers.md#logic-and-safety) are outside this model. A reveal never establishes a fact. A proof never permits disclosure of an unknown event. Display the same diff with protected labels, actionable anonymous finish conditions and independent controls for names and reasons. Keep settings revisions, retry queues and storage separate from evidence. Switching devices, showing the map, changing levels or restoring a progress snapshot cannot add or drop a fact through a display choice.

## Meaning

Fix the title, platform, patch, edition, DLC license, mode, run and account scope first.

- **FullGame** contains every possible accomplishment and award in scope, even those the UI has yet to expose. Model relevant hidden alternatives explicitly.
- **Real** is the actual set the player has accomplished. It is unknown. **C** contains checked facts only. Always maintain **C ⊆ Real ⊆ FullGame**. Equality is possible and must never be assumed. Unchecked means unknown. Unchecking retracts evidence. A correction does not assert a negative fact.
- **E** contains the player's independent, positive assertions. At a check of x, start from C ∪ {x} and retain x in E. The existing C was already implied by E, so recomputing from E ∪ {x} is equivalent. On correction recompute from the *remaining* E. Never feed a previous inferred closure back as independent evidence.
- Let K be verified facts about the game's rules and scope. Consider all legal worlds W = {R ⊆ FullGame | R satisfies K and E ⊆ R}. The result is **C = ⋂ W** restricted to representable facts. Check x iff K ∧ E ∧ ¬x is impossible. When W is empty, block and explain the conflicting assertions. Never infer everything from a contradiction. Keep scope changes explicit, validated and reversible.
- Keep immutable "ever done" achievements separate from present gear, spendable balances, current availability, preferences, pins, skipped tasks, forecasts, notes and unknowns. Time played, proximity, a recommendation, sequence position, estimated level or map comparison alone proves no completion. Exact in-game counters are evidence only when verified, unique in scope and explicitly confirmed as such.
- Scope matters. A lifetime trophy from another run may prove a lifetime fact without proving it in this save. Distinguish current run, account, party, character and seasonal facts. Account import, co-op skips, chapter replays, alternate acquisitions, platform transfers, retroactive fixes and New Game Plus can defeat an otherwise tempting inference. Use scopes or narrow assertions. Do not assume perfect trophy synchronization where the game permits exceptions. Distinguish meeting criteria from observing a platform unlock when necessary.

## Plans, settings and historical rules

Use the [context contract](contexts.md#resolve-the-active-rules) when the outcome depends on when or how something was done. Intersect the conclusions across all compatible histories in the same scope. Never close over a hypothetical route and then save its results. A preference to choose a branch, an assumed default setting, a time budget, the end of a timer and a projected finish are all insufficient evidence. Updating the displayed difficulty today cannot prove an entire playthrough at that difficulty. An independently verified historical setting can matter when a sourced rule requires it. Re-evaluate affected witnesses, preview genuinely new implications, preserve independent records and retain edit history.

## Rule construction

Treat [opportunity windows](deadlines.md) as a second calculation over known facts. A late meeting can prove a prior visit ended. It cannot by itself prove that an optional event there happened or failed. Expose an incompatibility when two independent checks have no legal shared history. Cancel the proposed edit and give both witnesses.

1. Inventory each check and award with an ID, plain statement, scope, evidence source, gates, alternatives, counts, exceptions and coverage tests. Review *both* directions independently. Logical prerequisites belong here only if they must already be true. Planning edges, preferred order and difficulty gates live separately.
2. Use an indexed, deterministic least fixed point for positive Horn rules. Seed E, fire conjunctions only after all inputs, count distinct qualifying facts once, propagate to convergence. This is exact for the modeled definite clauses. Keep a finite witness chain and independent alternatives. Trace an independent proof in the derivation that excludes the fact’s own assertion. Follow it to real input records so that a proof can never loop back to the checkbox being explained. Do not treat cycles as evidence. A derived check is locked while another support entails it. A manual check that also has a proof stays independently recorded. To decide whether it is forced, test entailment with its own assertion removed.
3. For an award for **all** of a closed set, encode each guaranteed member in the reverse direction and the complete conjunction forward. A hand-in can require all acquisitions while acquisition alone may be insufficient. For **any 3 of 5** a checked award does not identify which three. Preserve the lower bound, allow any legal choice and prove none individually until necessary. A larger guaranteed threshold can prove a smaller one. A reward for A or B proves a common prerequisite P if every feasible alternative requires P. It never proves both choices. Include hidden legal options. For overlapping alternatives, exact counts, exclusions or path constraints use a complete finite-domain solver or compiled equivalent. Test consistency first, then test countermodels for each candidate. Do not enumerate an entire large catalog. Partition independent components, cache results and check against enumerated small cases.
4. Split mixed tasks such as "kill enemy and equip recommended drop". A kill may guarantee a drop. Pickup, possession, use and equipping it can require four more distinct actions. A drop that also appears later in a lost-items chest is still waiting for confirmation. A workshop visit proves no purchase. A later quest does not prove optional pickups passed along the way. Multiple routes through one area require evidence from every possible path before inferring a visit. Preserve evidence provenance even if a checked fact later becomes independently proven.
5. Compute the entire change using the same engine on both sides. Use the [new checks rule](#new-checks-rule) for ordinary actions, counters, upgrades, awards and corrections, including Undo. Require approval before adding any unrequested fact. Separately review true [deadline risks](deadlines.md), incompatible or stale edits and destructive replacements such as a restore. Cancel must leave the save, clocks and history untouched. Mask future names, art and reasons consistently when spoilers are hidden. Offer intentional reveal.
6. Apply the confirmed diff atomically. Recompute on the server with the current revision. Deduplicate by request identifier. Retry a disjoint edit only if its preview still holds and it does not overwrite newer evidence. If any checked fact, loss, risk or proposed write changed, require fresh review. A change to witness metadata alone is harmless when the expected fields and entire visible change set still match. Log the server’s actual derivation. Never auto-approve a different implication set. Offline edits stay visibly pending. A conflicting queue must offer re-review and cancellation.
7. Persist E and necessary metadata. Seed this version of the graph only with known, validated public records. An obsolete ID cannot become a private proposition, event slot or historical condition. Isolate cached explanations, context and conflict lists from callers. Derive C for every consumer including completion counts, recommendations, maps, search, timers and backups. Never manufacture acquisition times or location anchors for inferred events. A locked row names its evidence and allows the player to find and correct the cause. Preserve explicit manual support until separately withdrawn.
8. Append an immutable history entry in the same transaction. Include revision, timestamp, actor or device if available, event type, direct before/after values, implied delta and ruleset. Show a brief Undo action for edits and a permanently reachable, paginated history. Reverse only intended fields. Offer selective compensation or restore a prior revision with an exact preview. Preserve intervening work unless explicitly restoring that snapshot. History never truncates with the session journal. Undoing a correction is itself an event. Migration starts a labeled baseline when prior history is unavailable.

## Declare choices for the starter engine

Make independent evidence reachable from the proof itself. With A proving B, inspect B, explicitly record B and withdraw A. Check that B still has the same personal receipt. Restore A, withdraw the separate B record and check that B stays supported without an invented date. Repeat after reload, with the name covered and with the original check arriving from another device. Only offer a direct check for a public, applicable fact that the player can independently verify.

[The rule engine](../assets/local/server/logic.js) computes the positive fixed point. [The case analysis](../assets/local/server/possible-worlds.js) then intersects every minimal legal world of each small choice component. `resolveProgress(guide, direct)` returns the closure, independent locks, witnesses and conflicts from both. Put sourced facts in `data/guide.json`.

```json
{
  "facts": ["private-tunnel"],
  "rules": [
    {"target": "key", "from": ["branch-a"], "reason": "This route passes the key."},
    {"target": "key", "from": ["branch-b"], "reason": "This route also passes the key."}
  ],
  "constraints": [
    {"when": "reward", "members": ["branch-a", "branch-b"], "min": 1, "max": 1, "reason": "One finished route gives the reward."}
  ],
  "exclusive": [["branch-a", "branch-b"]]
}
```

- Here the reward alone proves the key and neither branch. `min` and `max` count distinct `members` once the fact in `when` holds. A `max` without `when` always applies. A `min` needs `when`, because a fresh save has no accomplishments. `exclusive` is shorthand for at most one. `context` limits a rule or constraint to a [verified history](contexts.md#scope-rules-to-verified-history).
- List **every** legal alternative, including hidden ones. A missing alternative makes the engine certain of something false, and no solver can detect that. If the list may be incomplete, omit the constraint.
- `facts` names private intermediates. They take part in proofs and never appear as checks. A proof follows them back to real records.
- A proof found by cases has `cases: true` and a minimal set of records that forces it. Other independent witnesses can exist. Use the reason for that conclusion. If several relevant choices give different reasons, explain that every compatible history requires the result. A second consequence of the same receipt can have a different explanation.
- `conflicts` holds groups of catalog IDs that cannot coexist. `conflictDetails` adds the responsible `assertions`, history or settings, and the reason. An array can be empty when only settings disagree. During a conflict `known` keeps traceable consequences of positive rules for explanation and drops every conclusion drawn by cases. Block the write.
- Choices are analyzed together only when their consequences can interact. One joint component is limited to 4,096 search states and fails at startup beyond that. If the trigger also belongs to the roster, count it once toward the threshold before estimating the remaining choices. For a three-person squad that includes its captain, choose two more players. Test totals of two, three and four. For large interchangeable populations use the [verified symmetry contract](#counts-and-observations). Otherwise decompose with a proof or extend the solver. Never drop a constraint to make the catalog pass.
- Protect writes and corrections with the [save contract](save-safety.md). No planner, timer or prediction may introduce evidence. Use separate arithmetic for quantities, clock windows, cumulative attempts and spending.

## Ordered events

Use [sequences](../assets/local/server/chronology.js) only for different, non-simultaneous occurrences on one timeline. Give repeated visits separate IDs such as `meet-first` and `meet-after-return`. Never interpret the order in which the player filled the tracker, the recommended order, a timestamp or a session boundary as game order.

```json
{
  "sequences": [
    {
      "events": ["meet", "bell"],
      "provenBy": ["dated-letter"],
      "grants": ["ring"],
      "reason": "The letter is issued only for a meeting before the bell. In that order the ring is granted."
    }
  ]
}
```

Each `provenBy` entry independently proves that all these events occurred in the specified order. A player may record such a witness like any other check. Every `grants` entry follows when that order is unavoidable. Neither direction is implicit. Omit a direction when its guarantee does not hold. Use an intermediate conjunction for a multi-fact witness. Use an optional `context` on a sequence to scope both directions to a historical condition. List simultaneous or repeated outcomes explicitly in a separate model.

Each grant respects its own platform list, just like a rule target. A shared race log can prove that two gates were passed in order on every platform. A medal available on only one platform stays unknown until the evidence establishes eligibility. Changing the platform can withdraw the inferred medal while preserving the log and both gates. A direct medal from an incompatible platform still conflicts. If the log itself requires a particular platform, restrict that record. Use a sequence condition when the order rule itself varies.

The finite engine considers either possible order when both endpoints are known. A witnessed A before B and B before C entails A before C. It rejects cyclic records. Opposite orderings that give the same reward prove the reward without identifying the order. One direction alone does not. Anonymous order facts never become checklist rows. The compiler rejects groups with more than 32 event slots before materializing transitive relations. The joint search limit above still applies. Split only provably independent segments. For timed challenges model the actual clock, pause rules, resets and failure state using [timing](timing.md) and [deadlines](deadlines.md). For repeated indistinguishable events use a tested state machine or bounded trace solver.

### Plan for required orders

A correct proof graph does not tell the player which action to try first. Distinguish **necessary order** from **sufficient method**. A receipt in `provenBy` requires the specified order. An outcome in `grants` follows from it. Check both directions separately. Never restrict a different valid method solely because one known method uses a particular order.

The [finite planner](../assets/local/server/chronology.js) can plan a required award sequence of individually identified step occurrences when the same award also follows from that sequence, or its author explicitly lists the events as supporting work. With applicable historical conditions, advance the open prefix. A newly recorded later event with an earlier gap triggers an order review. If the player has passed a required event or all events are checked without proof of order, ask them to verify the actual result. An earlier action can still count for an independent scorecard. Never fill in a gap or declare an award missed from missing evidence. The notice uses `ready`, `verify` or `conditions` and disappears on a confirmed result. Re-evaluate on correction and after a scope change.

Test receipt first, reverse entry, an unrelated edit, a condition that removes the rule, missed prerequisites and two sufficient orders. [Lanterns](../assets/cases/lanterns/planning.json) shows the predictions. For overlapping optional recipes, repeated rounds, simultaneous events or private intermediate identities, implement the actual route and verification logic before shipping. Preserve alternatives, give a sourced recovery path and check feasibility against the original proof graph.

Validate with [the scenario tests](../assets/local/tests/game-patterns.test.js) and independent event permutations. Include a witness entered after both events, a cycle, withdrawal of one witness, a changed patch and the same steps on different runs.

## New checks rule

All facts in **C** have exactly the same checked state. Use one check style, one count per ID and one earned list. Keep evidence and editability in the data. Never give a second proof its own completion type, badge, notification or confirmation row.

1. Compute **C₀** and **C₁** independently from the original and proposed evidence in the same scope. Let **D** be the set of facts explicitly checked in this action. A reported rank is direct input. A different item that rank necessarily grants is outside D.
2. The **only** additional checks are **G = (C₁ ∖ C₀) ∖ D**. This includes trophies, ordinary items and all transitive consequences. Compare membership by stable scoped ID, never by proof count, input order, timestamp or editability. When a catalog upgrade adds rules or facts, compare to the previously accepted version.
3. When G is nonempty, preview the requested edits, every member of G once, and any actual losses, with short reasons, scope and links. Distinguish awards and other checks by subject. Require confirmation before writing. If a second proof and a new fact arrive together, list only the new fact among additions.
4. If G is empty, save ordinary edits without a review. A change to the explanation, a remaining witness, a reopened route or removal of the last support is never itself a reason to prompt. Show the count of any related checks cleared alongside Undo. Retain the full effect log, including evidence-only changes. An actual risk or a save conflict has its own review, independent of G.
5. Tapping a supported check opens its explanation and links to editable evidence. If the player also supplied that check directly, offer to withdraw their assertion and explain that it stays checked as long as other evidence proves it. Withdrawing the other proof instead preserves the original entry and date.

Suppose a boss award proves a boss defeat and a granted ability. A collectible past the boss independently proves the same defeat. With the award already checked, record the collectible immediately. With the collectible first, show all three new checks before saving. Undo returns to the original state with no repeated award. A different acquisition path for that collectible would invalidate the premise and must be modeled.

## Counts and observations

For nonempty compatible histories `H`, let `T` be a set of distinct credits in the same scope. Compute `named = |T ∩ C|` and `floor = min_{h∈H} |T ∩ Real(h)|`. Only named members have checkmarks. The guaranteed unnamed contribution is `floor − named`. A threshold can finish even when it is impossible to identify which members qualified. Test one of A or B together with one of B or C. B alone meets both, so only **one** credit is certain. If B is ruled out, A and C are both certain. Missing evidence about B cannot rule it out.

The starter's [credit query](../assets/local/server/credits.js) minimizes the union of distinct credits across compatible choices. `creditMinimum(known, targets)` returns the additional `unnamed` count, candidate IDs needing verification and an `exact` flag. Use the original scoped `known` from `resolveProgress`. A limited result keeps the uncertain total pending. `creditWitness` can trace the minimum to direct sources and context on demand. Its 128-probe reduction budget may omit an expensive explanation. Do not present an incomplete witness as proof. Test ordinary, overlapping and corrected receipts against [independent worlds](verification.md#inference-oracle).

Use the [large-roster tests](verification.md#large-rosters-and-invisible-factors) for independent grouped and enumerated results. Separate historical variables that cannot be asked from answers the player simply has not supplied.

For a large interchangeable population, a `constraints` row may set `symmetric: true` with a verified `when` receipt, distinct `members` and a partial `min`, optionally a `max`. See [Passport](../assets/cases/passport/guide.json). The compiler checks the full proof graph. A named observation can force a particular stamp. A downstream test on just one stamp, an overlapping different population, a member as a guard or an asymmetric exclusion invalidates the optimization. Use the general solver or a proved alternative. For a subset, first allow all qualifying members outside it. If 30 of 35 are certain, at least 5 of a chosen 10 must be present. Repeating the same receipt never adds another 30.

An ordinary choice can identify candidates within a larger interchangeable list. Suppose a ticket proves an inspection at one of two farms. Only those farms need verification. A separate counter for any inspection adds no uncertainty once the ticket accounts for it. A counter for two inspections can require another unidentified site. Test that withdrawing the second counter restores normal timing and recommendations for unrelated sites.

- A reported in-game counter is a scoped positive lower bound when it describes unique, irreversible acquisitions in the current playthrough. For a complete verified row with one-to-one membership, list every member for confirmation and lock each justified check. For a partial row, infer only shared consequences. If an observation is from a different run, a snapshot comparison without verified scope or an estimate, keep it separate.
- For disjoint areas in a 30-of-35 target, area i with n identified checks and m confirmed finds contributes max(n, m). One implementation emits each ordinal k only once if either source proves at least k. Count the distinct slots and attach real supporting checks to the proof. A full row plus an individually marked item cannot double-count. Audit the partition. If rows overlap, model the overlap explicitly and test the minimum union across legal assignments. Never add totals across nested categories.
- If a later reward needs G total finds, the whole world has at least G. Unknown locations could overlap every reported find. The lower bound for a disjoint partition is `max(G, Σᵢ max(identifiedᵢ, reportedᵢ))`. Count thresholds only within the same save, mode, patch and item pool. Claiming a tier proves the earlier tiers are reachable when other access conditions hold. It does not prove the player opened earlier chests. Show both the established minimum and individually matched count, with a link to the first unresolved group.
- Keep a single-attempt record separate from cumulative progress and distinct identities separate from repetition counts. A best result above 15,000 in one run starts at 15,001 for integer scores. A reverse award proves a bound, never an invented exact score or time. A reported rank from inventory may force lower ranks and unavoidable source actions. An estimated build tier is planning context.
- When a selector contributes evidence, compute its lower limit from all *other* direct assertions. Players must be able to lower a mistaken checkpoint. If an entry and its source both have independent checks, keep a way to remove one manual confirmation even while another proof keeps the row checked.

## Inventory and partial observations

- Distinguish a source opened, a guaranteed reward granted, confirmed ownership, a purchase, a rank reached, a selected effect and its mastery count. A shop visit cannot prove a purchase. A known rank above the starting value can establish an upgrade. The base rank by itself proves only acquisition. A tier on a later cycle must stay within its own scope.
- For a skill tree use separate positive witnesses for a free node, paid move, observed uses, threshold, paid slot and selected perk. Confirm only the paid events that actually qualify for an award. Fold synonymous entries into one logical record or link them with documented equivalence. Recording an old purchase leaves today's balance alone. One newly recorded purchase and its currency debit form one undoable command.
- Evaluate a multi-part condition over the distinct compatible facts for that specific tier, character, item family, difficulty, encounter or run. A complete matching set requires all pieces from the same set. For anonymous quantities and named slots count overlap once. Use the greater guaranteed lower bound when overlap is unrestricted. Union evidence on disjoint subsets only after proving disjointness.
- Queue transitions are computed separately. A correction can move an objective into reach again, and a later visit may recover an item while leaving a past source unresolved. Recompute all consequences server-side before saving. If a browser reviewed different additions, losses or decisions, it must preview the new effects even if its direct key did not conflict.

## Required tests

Check empty state, chains, diamonds, unsupported cycles, all-of, alternative with common consequence, threshold without identity, alternate routes, explicit plus implied, overlapping supports, conflicting scoped facts, correction, rechecking, bulk import, platform changes, stale revision and replay. Positive evidence yields an extensive, monotone, idempotent closure within fixed scope. For every inferred check show why. For every deliberately unknown candidate exhibit a valid world where it is absent. Maintain a per-award truth table with at least one counterexample for any weaker condition.

In the skill directory, `python3 scripts/check_evidence.py` checks the reference worlds in Python. Add `--runtime` to send these examples, generated evidence and random components through the real `resolveProgress` with Node. [The exporter](../assets/local/ops/export-evidence.mjs) returns checks, locks, witnesses and conflicts. Python enumerates the legal worlds separately and prints a counterexample for any overclaim. Repeat a random failure with its `--seed`.

In a generated project, run both checks after editing game rules or evidence.

```bash
python3 ops/check_evidence.py --runtime
python3 ops/check_evidence.py --runtime --guide data/guide.json
```

The first command checks the engine. The second reads every `evidence-*.json` beside the guide and compares the app with the independent cases. It applies the same coverage checks as generation. Cover every public check involved in a rule. Test interacting facts together or connect their components through shared public observations. Include the relevant history axes. In the [calibration example](../assets/local/data/evidence-valley.json), a calibrated compass proves entry into the valley while leaving the bronze case unknown.

To rerun one file in the calibration app, use `python3 ops/check_evidence.py --runtime data/evidence-valley.json --guide data/guide.json`. This compares only that file’s facts. Run the full guide check before release. Derive expectations independently from the game’s rules so a mistake in the guide cannot supply its own expected answer.

The checker tests each public order witness independently with its observable conditions and again with those conditions unknown. It includes partially observed combinations of varying historical axes. When the product with check subsets exceeds the sample budget, it draws a seeded sample and keeps the empty record for every single observation and every full observable combination, including impossible ones. Authored cases and threshold boundaries remain separate from that budget. Split fixtures exceeding 64 combined histories, including hidden axes. A witness may cite only recorded conditions. When a check proves a historical value, trace it back to the check.

If Python and Node run on separate machines, use `--emit` in place of `--runtime`, save the output as `cases.json` and run `node ops/export-evidence.mjs cases.json --guide data/guide.json > results.json` with the same guide. On the Python side use `--results results.json` with the original guide, fixtures and seed. For the engine-only run, omit `--guide` throughout. [The Node tests](../assets/local/tests/entailment.test.js) also include an independent enumerator.
