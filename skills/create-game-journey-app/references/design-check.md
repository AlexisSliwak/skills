# Check a game design

Use [the design process](design.md) first. The checker works before there is a catalog, solver or app. It compares a frozen account of the game and the player's needs with the proposed design. It can then compare the same probes with the running implementation.

Keep both files in an authoring directory outside the installation and public catalog. Use UTF-8 JSON, stable IDs and synthetic observations. Write the brief independently, then the design. Keep the original brief when testing a revision. Change expectations only to correct a documented source error or reflect a verified change in scope. A released game can supply several scoped pairs of files. Include a combined check wherever their effects interact.

## Worked designs

| Player decision | Read first | Then compare |
| --- | --- | --- |
| Press now or wait on a repeatable ticket | [Cabinet cards and 6 probes](../assets/design/relay/brief.json) | [Two inputs](../assets/design/relay/design.json). Remove the dial from the answer and projection. The same ticket now needs two different answers. |
| Keep a continuous motion safe while co-creating an unscored drawing | [Table rules and 13 probes](../assets/design/drift/brief.json) | [Interval reasoning](../assets/design/drift/design.json) and [working solver](#implement-a-rule-outside-the-starter). The hidden partner choice stays private. An unknown expansion affects the range through another rule. The drawing's title remains usable. |
| Inspect an unfamiliar board before a one-shot move | [Wiring and 8 probes](../assets/design/switchboard/brief.json) | [Finite design](../assets/design/switchboard/design.json) and [results exporter](../assets/design/switchboard/observe.mjs) for a [generated board](../assets/cases/switchboard/guide.json). |

Try the first example anywhere with Python 3.10 or newer. Replace `qa` with the absolute directory of the game's own brief and design when authoring.

```bash
qa="$skill_dir/assets/design/relay"
python3 -I "$skill_dir/scripts/check_design.py" "$qa/brief.json" "$qa/design.json" --explain
```

The output lists the findings that influence each decision. A design pass checks the stated model and examples. It makes no claim about a running application.

Try `drift` next. The cases `narrow`, `single` and `beyond` all round to the same pair of ordinary floating-point values. Their correct answers are an interval, one point and no safe setting. Preserve precision through input, storage, display and calculation. A reversed reading in `conflict` requires a correction. It supplies no evidence about which settings are safe.

## Implement a rule outside the starter

For Drift Studio the player needs **every** safe slider position for this beat. A list of sampled positions can miss the only legal setting. The [custom solver](../assets/design/drift/slider.py) accepts the shared reading alone. The [test driver](../scripts/test_design.py) selects the fields to check after the solver has answered.

1. Derive the rule independently. With the fan off, the smallest final position is `L + slider − 1` and the largest is `H + slider + 1`. Both are attainable. Linear motion stays between the initial and final positions. For a band inside the board the complete answer is the intersection of `[−2,2]` and `[−3−L,3−H]`. A shared endpoint is safe. Disjoint intervals leave no safe choice.
2. Preserve what the proof needs. Only `L < −1` or `H > 1` can tighten the slider limits. Each such input has an integer digit, and subtracting from either bound needs at most one integer digit. Keep all its fractional places during arithmetic. Even an exactly parsed decimal can round during subtraction.
3. Withhold the range when the fan rule is unknown. Leave the agreed title available. After a move or interruption, discard the old reading and ask for a fresh one. Neither the true coordinate nor the partner's intention is an input.
4. Test against independently enumerated extremes. Reflect the limits, perturb a single digit on each side of a boundary and deliberately report a safe position when there is none. Repeat with the actual controls, input precision, invalidation and persistence during a build.

```bash
python3 -I "$skill_dir/scripts/test_design.py" DrawingConsole -v
```

This exercises the decision code only. No catalog, checklist, database or running service is needed for this check. Apply the same procedure to the game's own rule and prove its own assumptions.

## Brief from independent evidence

Create `brief.json` with four required fields. Use nonempty maps keyed by ID. A single decision can be enough.

- `scope` names the ruleset, revision, owner and relevant boundaries. Give changed rules a new scope.
- `questions` maps each decision ID to the player's question. Include recovery and disclosure needs when these change the design. For decisions applied entirely by people, also supply the optional [`humanOnly` map](#design-without-player-data).
- `findings` maps each independently discovered obligation to `basis` and `covers`. In `basis`, identify the source, locator and fact or gap. In `covers`, list the [survey lenses](design.md#1-discover-the-obligations) addressed. Across all findings cover `purpose`, `actors`, `state`, `change`, `time`, `information`, `exceptions` and `variation`. Add any other lenses you need. Include verified absences as findings. Review each against the actual sources. A tag alone is no evidence.
- For each known causal dependency, list the upstream findings under `dependsOn` on the affected finding. Use this for changes to inputs, guards, effects or what can be known. The [ticket](../assets/design/relay/brief.json) has both directions. A failed print starts recharge and recharge changes whether a press is safe. Each cause must reach the affected rule through the model's writes and reads, possibly through another rule. Listing both in a final answer alone is insufficient. For a static reference describing independent rules, use the answer's `reference` list instead.
- When a finding depends on a particular combination, include `together` on that finding. List the other finding IDs that must contribute to the same decision and be exercised in one probe. For example, [Drift's motion](../assets/design/drift/brief.json) specifies `"together": ["band", "fan"]`. This requires a motion probe that tests the reading and the fan together. Split independent obligations when only some outputs depend on that combination.
- `probes` maps a case ID to the fields below. Group interchangeable instances only with a reason. Reference a separate roster for exact membership. Never derive the independent inventory or the answers from the program being checked.

| Probe field | Meaning |
| --- | --- |
| `history` | Describe an independently possible situation or an intentionally conflicting report. Include hidden truth here only for synthetic tests. |
| `observed` | Object of authorized inputs to this decision. Include role, version, earlier evidence, time, goal and preferences only as relevant. Use the same canonical representation for equivalent records. Never give the program the hidden history, probe ID as a feature, expected result or an undeclared source of truth. |
| `exercises` | Nonempty list of finding IDs specifically tested, including negative tests. Mentioning another rule in the setup does not test it. |
| `expect` | One or more question IDs mapped to the independently derived public answers. Include the actions offered, uncertainty, withheld information, scope, effects and absence of unwanted features where relevant. Compare canonical facts or allowed sets for variable presentation. |
| `after` | For a transition probe, give `{"probe":"earlier-id","via":["rule-id"]}`. List the exercised rules that can update inputs, including indirect effects, observations and invalidations. Check at least one common question. Other shared projected values must stay unchanged. |

**Test what must be remembered.** When earlier observations matter later, take two different histories that need the same answer now. Follow both with the same publicly observed update. Add `input` inside each `after` object with the new command, observed response and any data the app can actually reacquire. Compare starting projections with the same set of fields. Keep hidden outcomes and old observations the app has to remember out of `input`. The same projected state and same update must yield the same next projected values on their common fields. For uncertainty model the updated set of possibilities.

In the [board probes](../assets/design/switchboard/brief.json), both `blank` and `first` ask about the lamp. Only one player has already seen the low stripe. The identical update `{"ctx-pilot":"dark"}` must lead to a stripe question in `dark` and a bottom plug in `low-first`. Forgetting the stripe passes the immediate question and fails the continuation.

Include information twins, different answers behind similar records, off-order play, boundary conditions, adverse responses, resets and reversal as applicable. A partial observation must retain every compatible outcome. When all the evidence supports is a constant reference or explicit hold, use that honest scope.

**When alternatives cannot occur together**, check the contrast. For a signal count with different actions at zero, one and many, test each actual count. At one, check which action is available and explicitly check that the actions for zero and many are absent. This exercises all three alternatives without inventing a simultaneous count. A reference chart can test all three rulings side by side. Keep separate tests of each playable branch. Split independent decisions and require evidence of interaction before grouping them. Avoid tagging every probe with every finding.

## Design from rules and decisions

Create `design.json` with the matching `scope` and four keyed maps.

1. `variables` describes the owner, domain, unit, lifetime and observation of each relevant variable. Include external inputs, relationships, history and sets of possible values. Its entries are descriptions. The actual observations in probes may be structured data.
2. `rules` assigns **every** finding exactly one treatment. A verified rule has `reads`, `writes` and `effect`. List all variable IDs that can influence it, then all whose values or known bounds it can change. Use empty reads for an external input. For a rule that informs the player without changing any value, use empty writes and name it in the answer's `reference` list. Include initial, automatic and outside changes. Write the actor, guard, outcomes, visibility and recovery in `effect` or link to the detailed model. For a gap, replace `effect` with `unknown` and `recheck`, identifying the missing rule, possible impact and trigger for another investigation. For a verified exclusion use only `exclude` with its reason. Include its ID in a probe's `exercises` to test the absence.
3. `answers` maps every question to `reads` (the exact decision inputs), `contract` (promise, limits and justification), `surface` (where and how the player acts, verifies or corrects), `fit` (`reuse`, `compose` or `custom`) and `why` (why this representation suffices). Include a `fallback` map for every influencing gap, keyed by its finding ID, with the exact safe answer in a probe exercising that gap. Test other affected combinations as well. Require contrasting answers unless `constant` explains why the answer is invariant within scope.
4. `projection` maps each probe ID to the values of exactly the variables read by its tested answers. Use what the model preserves or can reacquire **at that instant**. Include explicit unknowns. Avoid copies of the expected answer, private truth and case identifiers. Use the projected input after reload, expiry or correction in those cases.

Use JSON objects, arrays or scalars for values. Object key order is immaterial. Array order matters. Sort an unordered set canonically before comparison. Booleans differ from numbers. Use explicit units, exact decimals or scaled integers at boundaries. When several outputs are acceptable, specify the allowed set, interval or invariant independently and test membership in the domain's own harness. Report the checked property alongside the actual result in QA.

## Design without player data

An invariant reference can explain a decision without observing it. Model the actual human situations in the independent brief. A public card can say “When a hand is raised, pause” for both a raised hand and a lowered hand. It cannot announce “Pause now” without a legitimate signal. Test the human interpretation of each branch separately.

Use `observed: {}` and a projection of `{}` per probe when the companion has no inputs. Omit `after.input` or leave it empty too. Allow `variables: {}` for a design with no tracked state. A reference rule can use `reads: []` and `writes: []` with its actual effect in the game. Give the answer `reads: []`, a `constant` reason and a nonempty `reference` list of the applicable finding IDs. These rules still need probes and any applicable gap handling. A dynamic answer may also cite fixed rules through `reference`. Check the [no-input example](../scripts/test_design.py) and verify [absence of records](save-safety.md#respect-the-collection-boundary) in the product.

For a separate decision made **off device**, use a top-level brief field such as `"humanOnly": {"pause": "Only performers see the hand signal."}`. Keep at least one app question. Give human decisions their own synthetic probes. Their observations mean what the person can know. Never mix app and human questions in one probe. Check both layers during design. The checker omits human-only probes from `--inputs` and rejects them in `--results`. Rehearse those decisions independently with the reference visible. Record the test outcome separately without collecting private choices. Every claim the app itself makes belongs in the app probes.

## What a pass establishes

The checker matches IDs in both directions. Every variable needs a producer and a consumer. Every included rule must reach a question. For each question it follows writers of its inputs, then writers of those rules' inputs, until reaching a fixed point. Each `dependsOn` entry needs a path to the named rule. A gap anywhere along a question's path needs a tested fallback. Every contributing finding needs a probe for that question. At each join, each pair of producers and each producer and reader must be tested together. Explicit `together` groups require a shared probe for the whole group. Keep rules at the level of mechanics and separately test all distinct instances.

It checks that the same observations never yield different values for a common projected variable and that identical inputs to a question never require different answers. A declared transition cannot change a shared projected variable outside its listed writes. These are necessary conditions on the supplied cases. The checker does not parse rule prose, infer missing sources, validate an exclusion's truth, prove all continuations, check the math inside a custom rule or guarantee that a named test truly exercises it. Use [counterexamples and proofs](design.md#4-try-to-disprove-the-design), larger interaction tests, specialized oracles and real player workflows as well.

## Check the running app

Repeat the probes using the delivered implementation with synthetic data. Keep expected answers outside the implementation. Run the checker with `--inputs` to emit only app probe IDs and their observed inputs. It copies IDs verbatim. Use neutral IDs, keep them in the driver and repeat in another order with renamed cases. Review the inputs before use. The checker cannot recognize undeclared private data inside them. Feed only the observations through actual entry points. Exercise transitions in sequence, including reload and correction. Capture the actual decision inputs and responses. Use a trusted local test driver for the game, never executable code from a data pack.

For a runnable example, work inside a project generated from the [board pack](../assets/cases/switchboard/guide.json). Use the absolute `skill_dir`. The [board exporter](../assets/design/switchboard/observe.mjs) checks the generated runtime's settings, resolved facts, guidance and completion. It accepts each board's snapshot or an array of updates. The [bundle test](../scripts/check_bundle.py) with `--node` replays the public `after.input` changes and compares them with the same expectations. Separate interactive tests must exercise the actual controls and persistence.

```bash
case_dir="$skill_dir/assets/design/switchboard"
out=$(mktemp -d)
python3 -I ops/check_design.py "$case_dir/brief.json" "$case_dir/design.json" --inputs > "$out/inputs.json"
node "$case_dir/observe.mjs" < "$out/inputs.json" > "$out/results.json"
python3 -I ops/check_design.py "$case_dir/brief.json" "$case_dir/design.json" --results "$out/results.json"
```

Write a results object with exactly the app probe IDs. Each entry contains `projection` and `answers` matching the shape of that probe's design inputs and expected answers. For example, one entry from the ticket is `"miss": {"projection":{"ticket":"empty","dial":"charging"},"answers":{"now":"wait"}}`. Keep probe IDs in the test driver. If the product returns more fields than the case tests, select the required fields from the captured response in the driver. Check for unexpected disclosures and side effects separately. Record failures and unexpected outputs. Never copy the expected data as observed results.

```bash
python3 -I "$skill_dir/scripts/check_design.py" "$qa/brief.json" "$qa/design.json" --results "$qa/results.json"
```

The generator also copies the checker to `ops/check_design.py` for later verification. A mismatch fails with the probe and field. Review [domain tests and real interactions](verification.md) before release. A matching export covers only the named results and fields.
