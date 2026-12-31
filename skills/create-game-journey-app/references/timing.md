# Timing from first observation to a tested forecast

Use this process for any game. The question is what the player can finish safely in the time available, what that estimate includes, and what could move the finish date. Keep the game’s rules, the player’s logged time, the guide’s estimates and the player’s deadline as separate records. Link to [changing rules](contexts.md), [decisions](decisions.md), [sessions](planning.md) and [risk windows](deadlines.md).

## 1. Define clocks and observable boundaries

Inventory each time or turn system. Name its unit, origin, source of truth, resolution, time zone, reset and pause behavior. Check menus, loading, fast travel, sleep, host changes, offline accrual, idle disconnect, server ticks, slow motion and save reload. Record whether changes take effect at encounter start, reward claim, reset or immediately. Test boundaries on the supported build. Leave unknown behavior conditional.

| Quantity | Meaning and use |
| --- | --- |
| Active effort | Time the player actually spends doing the work, including required retries, prep or unskippable sequences according to the stated policy. Use for personal budgets. |
| Occupied time | Time the player or another scarce resource must be available. A queue that cannot be left can consume a whole session. A background craft might need no attention. |
| Elapsed time | Difference between start and result, including waits and parallel work. Use the critical path and real resource constraints. |
| Game clock | Ticks, turns, game days, cycles, steps or rounds. Convert only with verified rate rules. A turn deadline need not correspond to real minutes. |
| Calendar time | Real dates and scheduled eligibility such as resets, appointments, season ends or a weekly play pattern. Display the governing zone and local equivalent. |
| Tracker time | Stopwatch, session balance, historic totals, sync timestamps and edits. A tracker timestamp cannot establish when the player did something in the game. |

Define the start and finish of each independently timed unit with an in-game observation. For a detour include and label a return to the common route if necessary. Separate “reach the location”, “ready to attempt”, “first clear”, “receipt collected” and “back on route”. Distinguish first visit, cleanup, farm loop and replay. A saved completion lacks duration unless there is a separate measurement.

Keep integer ticks internally in the smallest useful unit. Use half-open occupied intervals `[start, finish)`. Specify inclusive or exclusive completion deadlines according to the game. Round once for display. Round up for hard capacity checks, express small positive amounts as less than one display unit, and never round an overrun into a fit. Say when the only available evidence is in coarse minutes.

## 2. Construct a baseline

1. For each task identify the relevant platform, version, actor count, experience, kit, mode, difficulty, route variant, skip policy, source, date, unit and boundaries. Use a small number of comparable task families. Never assign a single “hard mode multiplier” to travel, dialogue, puzzles, combat and drops together.
2. Prefer matched observations with known boundaries. Record raw elapsed and pauses, optional diversions, failures and outcome. Time representative early, middle, late, optional, repeat and worst-access cases. Collect successful and abandoned attempts. Compare like-for-like activities across any suspected dimension, including edge settings. A speedrun and an exploration walkthrough describe different players. Report the sample count and cohort.
3. When only walkthroughs are available, identify cuts, loading, skips, accelerated footage, optimized paths and spoilers before using timestamps. A guide’s chapter time and independent player medians can check scale. Neither identifies the time of a single pickup. Keep broad totals independent for validation.
4. Use a robust central estimate and a clearly labeled planning range. Record each value as observed, calculated, borrowed from a compatible class, authored assumption, bounded or unknown. Preserve the rationale, version, uncertainty, refresh triggers and fallback. A gameplay percentage, recommended gear, advertised average or rarity cannot itself determine time. When no defensible prior exists show “time unknown” with the next verifiable step.
5. Split compound tasks where the cost boundary differs. Give overlapping achievements one underlying work ID. Store a cost per actual occurrence, with repeat index or quantity where required. A shared kill can serve two awards. Two runs of the same mission to make incompatible decisions remain two real costs.

## 3. Evaluate the chosen branch

For a feasible transition `i` in projected state `x`, estimate its distribution or named scenarios conditional on `x` and prior events. One useful decomposition is

`active_i = inbound_i + preparation_i + execution_i + failed_work_i + recovery_i + handoff_i`.

Use only disjoint terms. If a measured clear already includes retries or setup, leave those terms empty. Price an actual directed journey from the previous exit with the available tools, travel unlocks and map conditions. Unknown origin needs a stated assumption. A menu receipt cannot move the player. Recompute after each transition, including resource consumption, time of day, gear swaps, previously opened shortcuts and changing drop pools.

1. Expand required work into AND, OR, threshold, quantity and alternate-source requirements. Remove only proven credits. Pick a feasible alternative or present distinct branches. Merge identical occurrences by stable ID and reconcile original site with alternate recovery. Respect named versus anonymous credit and reservations. Never subtract a single completion twice.
2. For serial work sum the remaining unique durations. For simultaneous work specify prerequisite edges, opening times and occupied actors, locations or equipment. Earliest start is the latest of predecessor finishes, applicable opening times and resource availability. Finish is start plus duration within a valid window. Add precedence for activities that cannot run together. For a feasible fixed order, elapsed time is the latest terminal finish minus the origin. Active effort per actor is the length of that actor’s occupied intervals. Distinguish team person-minutes from completion time.
3. If a task can pause, split at valid checkpoints and include resume overhead. Otherwise find a contiguous slot, or say that it will not fit. Include expected travel out, final save and the last safe exit if required. A set of spare ten-minute slots cannot contain a thirty-minute uninterruptible attempt.
4. Compute minimum feasibility separately from typical and cautious forecasts. When comparing paths use the same snapshot, goal and finishing state. Describe assumptions such as “includes returning to the hub”. Two previews containing different numbers of stops indicate how a session starts. They cannot establish the faster overall path.
5. Distinguish known work, conditional work, missed windows, untimed tasks and unbounded play. Report their counts and exclusions. A visible partial subtotal cannot certify a finish date. For optional work show the marginal difference `cost(goal ∪ option) − cost(goal)` after re-planning both paths, including displaced resources and reusable unlocks. Use this formula only when both routes can still achieve the same goal.

Before promising a deadline, [prove all applicable limits together](strategy.md#meet-all-limits-with-one-plan) from the player's actual information. Carry the remaining allowance forward after each result. A quicker response may leave room for a cheaper route. Starting the original timer over at each step can manufacture extra time. Price each complete path on the right clock. Opposite winds on two legs of one trip can make adding their independent worst times impossible in the game. If the bounds, available inputs or starting state are uncertain, give a conditional estimate and the next safe stopping point.

## 4. Model uncertainty and repeated play

For one success in at most `N` eligible attempts, let `p_i` be the verified conditional success probability on attempt `i` given all earlier attempts failed. Let `S_0 = 1` and `S_i = S_(i−1) × (1 − p_i)`. Then

- Chance by attempt `n` is `1 − S_n`. The expected number of attempts actually played before success or the cap is `Σ S_(i−1)` for `i = 1…N`.
- Expected active effort through the cap is `Σ S_(i−1) × (p_i × win_i + (1 − p_i) × fail_i) + Σ S_i × retry_i`. The second sum stops at `N−1`. Apply the same reach weights to non-overlapping waits. Never charge a restart after stopping.
- For independent fixed `0 < p < 1`, the smallest count reaching target `0 < q < 1` is `ceil(log(1−q) / log(1−p))`. A target beyond the cap is unattained. With `p = 0` the opportunity is impossible. With `p = 1` the first eligible attempt succeeds. No finite number of ordinary random attempts proves success. Numeric rounding to 100% is never evidence.
- Example with two attempts, 50% each, six minutes on success, four on failure, one active minute and eight waiting minutes between attempts. Chance by two is 75%, expected attempts 1.5, active effort eight minutes and waiting four minutes. One quarter of players still lack the reward. This is expected expenditure through the cap, **not** a guaranteed twelve-minute completion.

For a pity system, conditional pool, duplicate protection, several required drops, shared loot or changing rates, track the actual transition state. Use an exact small recurrence or a reproducible simulation validated against tractable cases. Include failures and end-at-cap outcomes. Check reset, carry-over and eligibility per character or account. Document the seed, number of trials, stopping rule, convergence and data version. Use observed ranges or conditional alternatives when rates are unavailable. Never turn a planning sample into a check.

Distinguish optimistic, typical and cautious scenarios from calibrated probability intervals. Avoid adding per-action percentiles or assuming independent mistakes. Shared route speed, unfamiliar mechanics, difficult sections, co-op availability, resets and patch changes can affect many actions together. Use common scenarios or simulate the whole route with correlated factors. For “fit before 10 pm” use a validated probability of finishing or a conservative scenario, not a fake confidence percentage.

## 5. Fit the session and calendar

For each proposed action, prove its cost fits each relevant spendable balance at that point. Apply known gains and costs once in order. A price-free comparison or an unknown wallet can justify a verification prompt. Neither can fund a reservation. Stop adding time at the unverified expense and its dependents. Keep independent objectives and playable earlier prerequisites. Test the same case through the short list, map, cleanup, active session, pinned objective and hypothetical preview. Label a partial forecast with what it omits.

Use one observation instant for the itinerary, duration labels, end range and warning. Let `R` be the exact remaining allowance in ticks, `D_i` the cost of stop i under the chosen estimate including inbound travel and `E_i` the ticks already spent on that same stop. For a serial plan without waits or further restrictions, admit a prefix only when `sum(max(0, D_i - E_i)) <= R`. Add waits, travel dependencies and other clocks using the schedule model above. Credit an in-progress stop only for components that have started. Omit an inbound leg already finished. An estimate already exceeded needs a new observation or an explicit overrun, never a zero-cost jump through a gate. The countdown may round up while a whole new stop must fit in full. Rehearse one tick below, at and above the boundary with the session and task clocks running together and separately.

Use the [interruption rehearsal](player-workflows.md#rehearse-across-boundaries). A finish-by preview is temporary. Carry its exact deadline into the session editor, recompute on open, local date rollover, resume and submit, and show the actual duration before commitment. Preserve past elapsed time, session identity and independent timer state when retiming. Show the last conservative stopping point on the same ordered sequence as the typical estimate. Price cumulative resources and travel along that sequence. A paused session can still have a running independent stopwatch. Refresh any dependent visible estimate without billing paused time. Hidden views need no polling for a countdown, and the clock alone cannot mark a fact complete.

- Start from the current reading of each relevant clock. Resolve the next reset using the game’s real zone, exception dates and rollover. Distinguish server time, local day, active game time, turn limits, real-world events and narrative cutoffs. Store unambiguous instants alongside calendar rules. Check repeated and missing local hours, midnight, leap days, offset changes and incorrect client time. An unknown server clock calls for verification.
- For each eligible task compute the latest safe start by working backward from the deadline through its remaining prerequisite chain, availability windows and competing work. Slack is the latest safe start minus the earliest feasible start in the same units. Warn before the last viable slot. Show a range or a need to verify if a clock may pause. Do not imply failure just because a tracker clock ran out.
- Start a live shortlist with the remaining budget, selected safety margin, explicit targets and any ongoing activity. Respect [eligibility and priorities](planning.md). In a private branch, apply each stop and its actual proof closure. Re-evaluate positions, eligibility, affordability and deadlines in sequence. Compare adjacent states, so a pickup already on the itinerary removes its own alert. Carry separate hints for soft timing, temporary absences, decisions and final exits through the short list, map and endgame plan. Stop at real uncertainty. If the present step is over budget, offer a safe stop and re-estimate. Never let negative residual time add capacity.
- For a weekly plan, iterate real local play dates from today. Subtract used capacity once. Allocate feasible work to valid intervals, skip unavailable days, process waits and resets, and propagate unfinished work. For divisible work with no other constraints the earliest finish is the first date whose cumulative free minutes cover the required minutes. Validate the inverse calculation for a target date. If the schedule has no usable slot or repeats without progress, return the blocking constraint and the smallest useful adjustment.
- Keep the schedule private to a preview until the player applies it. Show typical versus cautious sessions, expected finish window, remaining shortfall, optional detours and exclusions. Separate “nothing left”, “nothing fits”, “cannot be achieved on this path” and “unknown duration”. Keep an end-of-session summary and a useful next starting point.

### Rehearse a session from the journal

When a player can choose a target, search the currently visible steps and public references. Exclude closed or record-only work and show the reason to verify a held step. Selecting a target for a new session must work without pinning it. Recompute the real plan, including deferred work and affordability. Keep duration, focus and safety margin in preview until Start. If changing a live session applies immediately, say so. Detect a concurrent change to a shared preference before applying an old preview.

Show estimated finish times along the same ordered shortlist used for its total. Retain sub-minute work and travel when calculating each stop. A stopwatch beyond its estimate needs a new observation. Extending an overdue session should give it a future finish when allowed, preserve the original identity and keep all elapsed time. Test a long overrun, a paused session and the upper bound. If several panels show one running stopwatch, use a single visible update source. On return refresh immediately from the recorded clock. If pausing the session also pauses the step, a later edit of that paused session must leave an independently restarted stopwatch running. Resuming the session alone must leave a paused step alone.

Where recaps are available, filter the full journal by the local start date and the protected focus label before paginating. Keep aggregate minutes separate from weekly plans and independent step times. Reusing a past focus opens a fresh preview with current access and evidence. Carry over only a supported target and an admissible duration. Use neutral form values and require a choice or cancellation before starting from the middle of a search. Ask for a new duration when a past time is outside today's limits. Keep an archived goal readable without suggesting it is complete or starting it again. When correcting the time, keep the draft and original observation available if someone else updates the journal. Ask before removing a recap and test the reversal. Never replace a live timer, replay prior checks or copy the old session's counts.

## 6. Measure and calibrate

Maintain one active stopwatch per intended scope, independent of any session clock. Persist the task occurrence, elapsed ticks, running start, baseline and rule versions, context at observation, actor, attempt scope, result, pause policy and corrections. Elapsed while running is `accumulated + max(0, now − start)`, bounded with a warning for suspect clocks. A paused watch has no running start. Use monotonic time for a continuous reading and reconcile persisted timestamps after disconnects. Handle duplicate stops, a second device, crash, reset, sleep, offline replay and delayed writes idempotently. Persist transitions, never every displayed tick. A restored watch returns paused. No elapsed interval can itself prove completion.

1. Preserve raw observations. An unsupported historical difficulty stays unclassified. Pausing or finishing an unrelated session cannot turn a retired timer into a new sample. Follow the [older data rules](save-safety.md#older-data-beside-current-data). Distinguish a whole clear including retries, an attempt, a partial time, a paused task and a manually entered duration. A failed or unfinished attempt supplies information about effort but cannot train the distribution of successful clear durations without handling censoring. Count a matched sample once. Never train from estimates, automatic checks, synchronized batches or generated fallback times.
2. Group by causal factors such as type of work, mode, ruleset, actor count, difficulty and loadout. If a relevant setting changes mid-task split it where observable, otherwise mark it mixed. Keep old or untagged samples in the journal. Exclude uncertain or incompatible samples from calibration. Pool across contexts only after validating the invariant.
3. One defensible sparse-data estimator uses `r_i = observed_i / matched_baseline_i` after removing separately charged costs. With `n` comparable samples, prior multiplier `m` and positive prior strength `k`, use `(k × m + n × median(r)) / (k + n)`. Choose and test plausible bounds for each class. Apply the rate exactly once. Expose sample count, exclusions and a switch back to guide estimates. If no matched samples exist, keep the documented prior. Follow [the worked personal estimate](#7-turn-saved-times-into-a-personal-range).
4. Validate chronologically on held-out clears. Store the prediction **before** seeing the outcome. Report sample count, median absolute error, mean signed error and fraction inside the stated range by group. Check underestimates near deadlines separately. Compare against untouched defaults. If personalized estimates are worse, keep the baseline and diagnose population mismatch, selection bias, double-counted retries or a rules change. Avoid a claim of calibration without data. Retain an honest “planning estimate” label.
5. Re-test with stale clocks, very short logs, long idle time, mixed difficulty, a mistaken time, undo, changed pace, fallbacks, and a completed task reopened later. Keep logged time and historical outcomes recoverable.

Make the exclusions in a forecast inspectable. Link to the corresponding logs, show why each time was excluded and let the player correct a recorded duration or attempt count privately. A correction keeps the original context and must share the same draft and stale-write checks as the full editor. Preserve access to the editor if a correction moves its row or removes the last match. Test sorting before pagination, a hidden label, a wrong difficulty, a pending edit on a second device, an Undo and a correction that still leaves a step unchecked.

## 7. Turn saved times into a personal range

Give a useful answer on the first run, then let matched times change it. Start with four separate records for each estimate.

| Part | What supports it | Learning rule |
| --- | --- | --- |
| Travel | An authored or measured allowance for the actual inbound leg | Learn only from a timer that starts at departure and stops at arrival. A timer for the whole activity cannot reveal it. |
| Combat | A baseline for the encounter type in one mode and difficulty | Learn from clears with the same type and rules. Each difficulty keeps its own history and returns when selected again. |
| Retries | Ordinary failures inside a whole-clear baseline, or a separate charge | Choose one boundary. If observed clears include all retries, the baseline must too. Charge extra only for this encounter’s logged attempts. Never derive minutes per attempt from a total and a counter. |
| Exploration and other activities | A baseline by activity type | Learn separately from combat. A small nudge between similar activities is an assumption. Bound it, label it and count no samples for it. |

1. **Choose the context.** Match on every factor that changes the work. If difficulty changes during a timer, keep the time as mixed. Do not split it by guesswork. Keep mixed, untagged, unfinished, implausible and separate-mode times in the journal, each with a visible reason.
2. **Remove separate charges.** Subtract travel or waiting only when it was measured. Then divide by the matched baseline with the difficulty allowance already applied, so that allowance is not learned twice.
3. **Estimate the center.** Use the median and prior in [Measure and calibrate](#6-measure-and-calibrate). A strength of four behaves like four typical clears.
4. **Estimate the range.** Start from the class’s documented spread. After a few clears, find each ratio’s distance from the median as a share of that median. Take the 80th percentile by nearest rank, then blend it with the prior spread. Set a floor so that history never removes all uncertainty and a ceiling so that a few odd clears stay usable.
5. **Replay the record.** For each clear in saved order, rebuild the range from strictly earlier clears and count whether the result fell inside. Treat clears saved at the same moment as one batch. This reconstruction is weaker than a prediction stored before play, because entries can be corrected or saved late. Show “4 of 6 landed inside”, not “67% confidence”.
6. **Name the evidence.** Set thresholds in one place and test both sides of each.

| Level | Suggested rule | Tell the player |
| --- | --- | --- |
| Starting estimate | No matched clears | The guide baseline, assumed settings and which activity to time next |
| Learning | Fewer than six matched clears, under half of replayed clears inside, or a guide baseline that has been closer | Sample count, how many more would help and why it is provisional |
| Personal | At least six matched clears and neither warning | Type, context and replay record |
| Tested | At least 12 matched clears with 75% or more inside | The same facts. It is still not a guarantee. |
| Fixed | The player selected a set pace | Saved times are not applied |

Lower a personal label when travel is at least half of the estimate or the player already has failed attempts on this encounter. For a total, weight levels by minutes instead of steps and count travel and unlearned modes as guide time. Six timed pickups say little about a route made mostly of boss fights. Suggest timing the activity with the widest remaining range, as long as several of them remain.

### Worked example

A game’s hard bosses have a 10-minute whole-clear baseline. The prior multiplier is 1 with strength 4. The prior spread is 0.4 with strength 6, bounded from 0.24 to 0.6 and adjusted from the third clear. The next boss has a 20-minute baseline.

**First run.** With no clears the task takes 20 minutes, from 12 to 28. A measured four-minute approach is a separate line, making the typical total 24. The label is “Starting estimate” and the page suggests timing a few hard bosses.

**After three clears** of 15, 12 and 18 minutes:

- Ratios are 1.5, 1.2 and 1.8. Their median is 1.5.
- The multiplier is `(4 × 1 + 3 × 1.5) / 7 = 1.214`, so the next task is about 24.3 minutes.
- Distances from the median are 0, 0.2 and 0.2. The third of three sorted values is the 80th percentile, 0.2.
- The spread is `(6 × 0.4 + 3 × 0.2) / 9 = 0.333`, for a range of about 16.2 to 32.4 minutes.
- In replay the first estimate was 6 to 14, which missed 15. The second was 6.6 to 15.4, which contained 12. The third was about 6.7 to 15.6, which missed 18. One of three landed inside, so the label stays at “Learning”.

An easy clear of 5 minutes, a 40-minute clear where difficulty changed, an untagged time and an unfinished hour change none of these figures. They remain in the journal with their reasons.

**Round last.** Round the lower limit down and the upper limit up. If the app rounds the central task first, state that and test it. Results can differ by a minute from the exact oracle.

## 8. Test independently

Use [the small schedule and attempt oracle](../scripts/check_timing.py) with `python3 ops/check_timing.py`. It checks a 10-minute background process overlapping six minutes of player work, three minutes of approach and a final one-minute pickup. Elapsed is 14 minutes, active is 10. It also verifies the capped attempt example, certain and impossible outcomes, deadline boundaries, rejected overbooking and the personal estimate above. In [the starter](../assets/local/tests/routes.test.js) test the two approaches from the same fork and how a location change affects the inbound leg.

Pass an optional JSON array to `python3 ops/check_timing.py path/to/cases.json`. Each case has a unique `name`, `unit`, `expect` and one of the following shapes. Use independently checked values, then assert your app’s calculation against those same cases.

- `jobs` is an array of `id`, `duration`, `uses` resource names, optional `after` IDs, `opens` and inclusive `latestFinish` in integer ticks. Empty `uses` describes an unattended wait. Expect `elapsed`, `busy` by resource, `finish` by ID and sorted `missed` IDs. Give shared work one ID. A cycle or two simultaneous claims on one resource is a modeling error. This oracle checks an explicit order. It cannot optimize resource allocation for you.
- `trials` contains explicit conditional `chance`, `win`, `fail` and optional `retryWork` and `wait` in integer ticks. Supply a target probability in `target`. Expect `chance`, `meanAttempts`, `meanActive`, `meanWait`, `firstAtTarget` or null, and boolean `guaranteed`. Use this for one success with a finite cap. The oracle compares cumulative probabilities as exact fractions of the parsed decimal inputs. Read `guaranteed` separately because display rounding can turn a very high probability into 100%. Extend it for multiple outcomes or concurrent waits.
- `clears` contains `id`, saved order `at`, `context`, matched `baseline`, `observed`, boolean `finished` and optional measured `separate` time. Add the target `context`, its `planned` baseline and a `model` with `prior`, `strength`, `spread`, `spreadStrength`, `spreadAfter`, `minFactor`, `maxFactor`, `minSpread` and `maxSpread`. Expect `used` IDs in saved order, `skipped` reasons by ID, `factor`, `spread`, unrounded `low`, `typical` and `high`, and the replay counts `checked` and `inside`. Exclude implausible times before supplying a case. The oracle checks one activity in one context and leaves cross-activity nudges, retry charges, labels and rounding to your app’s tests.

```json
[{ "name": "first hard boss", "unit": "min", "context": "boss, hard", "planned": 20,
   "clears": [{ "id": "a", "at": 1, "context": "boss, hard", "baseline": 10, "observed": 15, "finished": true }],
   "model": { "prior": 1, "strength": 4, "spread": 0.4, "spreadStrength": 6, "spreadAfter": 3,
              "minFactor": 0.45, "maxFactor": 2.5, "minSpread": 0.24, "maxSpread": 0.6 },
   "expect": { "used": ["a"], "skipped": {}, "factor": 1.1, "spread": 0.4,
               "low": 13.2, "typical": 22, "high": 30.8, "checked": 1, "inside": 0 } }]
```

Keep [the clock records](../assets/local/data/planning.json) and the production tests aligned. The [starter estimate](../assets/local/server/scenarios.js) provides a small named-scenario example. Replace the example’s spread, rates, travel costs, units and rounding with the game’s measured or documented policy.
