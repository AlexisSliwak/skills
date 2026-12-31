# Derive the companion from the game

Use this process before choosing a template, database or screen. It applies to a single recording decision, an ongoing activity and a system of interacting games. For changes, reopen the affected decisions and everything that can influence them or depend on them. Preserve unrelated evidence and behavior.

The deliverable is a design the next author can challenge. Keep a [small independent brief, design and executable probes](design-check.md) in project QA. Use the game's terms. Work by rule family when many instances share one rule. Keep exact instance lists in the [coverage ledger](verification.md#coverage-ledger). For a tiny game the worked [single decision](../assets/design/relay/brief.json) shows the scale. Keep private notes, identities, secrets and unlicensed material out of public packs.

## 1. Discover the obligations

Begin with the player and a trace of actual play. Postpone genre examples and the starter until step 5.

1. Pin the release, rules, service conditions, owners, intended audience, goals and support boundary. Record where each fact came from, the location within the source, effective date or edition, and any conflicting interpretation. For a supplied game, use its rules and list missing rulings. Follow [research](catalog.md#scope-first) for published games.
2. Write down the decisions in the player's words. Include what they must be able to recognize, preserve, recover or keep private. Ask where they get stuck, what a wrong answer costs, who can act and when the answer is too late. Keep a request for a reference, an explanation or a record as such. A self-defined activity can have a useful next interaction without a win condition.
3. Take two independent passes. **Forward**, inventory each rules section, mode, interface, controllable verb, environmental event and reachable change. Start before first input and follow both a normal and a failed or unusual session through interruption, return and any reset. **Backward**, start from every decision, observable result, exception and failure. Find every way to produce, prevent, falsify or lose it, including indirect and outside causes. Reconcile the two lists by identity. A guide derived from the first pass is not an independent second source.
4. Freeze a finding for each distinct rule, exception, supported absence and unresolved point. Split a sentence that contains several independent conditions. Cite an independent roster or reviewed equivalence proof for a family. Keep conflicting sources visible until reconciled. Record omissions in the brief too. A missing row or an unfamiliar feature is insufficient grounds for exclusion.

Use all of these questions as starting points. Add the game's own dimensions. A negative answer needs a reason and a probe for what must stay absent. No product feature is implied by a question.

| Lens | Inspect in every scope |
| --- | --- |
| Purpose | What can the player ask, achieve, maintain, avoid, compare, create, teach or simply remember? Which outcomes can coexist? Who judges quality? |
| Actors | Who acts, observes, controls, communicates, owns, shares, inherits or can revoke a result? Include the system, chance and other participants. |
| State | Which objects, quantities, constraints, relationships, spatial or other structures and historical properties distinguish situations? What makes two instances the same? |
| Change | Which individual, joint, passive or external events change anything? Which choices, parameters, inputs, costs, enabling conditions and alternate methods exist? |
| Time | What is ordered, simultaneous, continuous, delayed or repeated? What starts, expires, persists or resets across each boundary? Can events happen while the app is closed? |
| Information | What can each participant know then, by which cue, at what cost, with what precision, delay and trust? What must stay hidden even from the companion? |
| Exceptions | How can an attempt fail, be refused, partially succeed, be bypassed, interrupted, undone, reverted or become impossible? What is actually recoverable? |
| Variation | What changes with edition, ruleset, role, equipment, conditions, generated content, settings, accessibility or an outside service? Which combinations are impossible or unverified? |

Expand from each new distinction in both directions. Revisit every [context-dependent property](contexts.md#describe-each-dimension), including text, risk and controls. Stop discovery for this revision when another pass adds no unclassified source, exception, producer, consumer, decision or interaction within the declared boundary. Record the sources scanned, gaps and next trigger for review. This is a stopping rule for the investigation. It cannot certify an unseen rulebook.

## 2. Define what can actually happen

Describe a legal history before describing a stored record. Use the smallest model that preserves the answers. A table, equations, a state machine or executable rules can all work.

- **Scope and start.** Define admissible starting histories, including resumed and imported positions. Distinguish an unknown past from a fresh start. Give each variable a type, units, identity, owner, lifetime, initial possibilities, observation method and change or reset rules. Include relations, sets and generated instances where necessary. Separate current values, one-time events, cumulative measures and player preferences.
- **Information boundary.** Separate the state needed to explain the game from what this companion may collect. For each input specify who may see it, whether it can reach this device, permitted uses and when it must disappear. Some decisions belong entirely to people. For an invariant [public rule card](design-check.md#design-without-player-data), show the conditions and let players apply them without disclosing the situation.
- **Event.** Specify who can choose it, who else can intervene, what is observable at commitment, the guard, parameters and costs. Give every allowed response and its effects, the unchanged fields, cues by audience and recovery. Include rejection, partial work and delay. For simultaneous choices, read one pre-state and resolve the joint input once. For interruptions, locate the commit boundary. Never serialize a joint choice into an opportunity to see another choice early.
- **Evolution.** Define the relation `Next(h, a)` of allowed continuations after history `h` and input `a`. Legal choices have at least one continuation. Uncontrolled changes can be separate events. Specify interleavings or continuous evolution between decisions, including threshold crossings between samples. State distributions, dependence and fairness only when evidenced. Preserve possibilities when probabilities are unknown.
- **Invariants.** Prove each required condition at every start and its preservation by each applicable transition, including external changes. A condition that can fail belongs in the outcomes and recovery plan. Check conservation, ownership, scope, bounds, order, uniqueness and resets in the game's units. Keep legal loss, illegal action, observation error and unsupported case distinct.

Follow each variable from every writer to every reader and competing writer. Include shared limits, interactions through visibility, priorities, delayed consequences and rules whose outputs enable themselves. Record independently known influences with [`dependsOn`](design-check.md#brief-from-independent-evidence). Repeatedly add the causes of every new dependency until the set stops growing. For a cycle, test entry, repetition and exit, including failure to exit. For independent components justify that changing one cannot affect any answer about the other.

Distinguish a location from the identity of its occupant. If an object can split, be consumed and later reappear at the same address, verify whether it is still the same instance. Test indistinguishable names, positions or pictures with different histories. Keep an old annotation unassigned when its intended owner cannot be proved. For unbounded depth or repetition, check the representation at its limits. A positive share repeatedly divided in half can round to zero.

## 3. Derive what the companion may say

For question `q`, specify audience, decision instant, relevant scope, inputs, acceptable outcomes, horizon, tolerated error and the exact meaning of each answer. Separate a player's preferences from claims about the game.

Let `O(h)` be the authorized observations available to that audience at that instant, including any admissible remembered inputs. Include the question's parameters and current preferences when relevant. Let `B(o)` contain **all** legal histories compatible with observation `o`, accounting for missing, stale, rounded and ambiguous readings. Never filter out a legal possibility because it is inconvenient.

On an update, consider all allowed continuations of the compatible histories, including unattended changes. Keep those consistent with the fresh observation. A blank supplies no negative evidence unless its absence is informative under the rules. If a report was mistaken, replay from before the mistake with the corrected evidence. Simply filtering the old possibilities again can never recover a history the error already removed. Check that replay and a fresh reconstruction agree. Recompute affected answers before displaying them.

| Promise | Obligation |
| --- | --- |
| A fact, current value, eligibility or a completed goal | Require a nonempty `B` and truth in every member. For uncertain values give supported bounds or alternatives. Distinguish an unidentified credit from its possible identities. Follow [evidence](evidence.md). |
| A possibility | Exhibit a compatible history and continuation. An impossible claim needs exclusion of every allowed witness. Unexplored branches stay unresolved. |
| A safe choice or a guarantee | Verify legality and preservation for every compatible history and response. For a guaranteed finish require one [executable policy](strategy.md#model-the-players-information) using each actor's information, with a progress argument under the stated limits. A safe loop need never finish. |
| Maintenance, repeated performance or optimization | Specify duration, interruption, acceptable loss, joint constraints and comparison criterion. Prove [renewal](strategy.md#prove-a-route-can-repeat) or state a horizon. Show a feasible witness and a matching bound before claiming an optimum. |
| A probability, forecast or skill judgment | Name the conditioning information, error model, assumptions and validity range. Check calibration, changes in population and sensitivity. A sample or an expected value cannot certify the next outcome. |
| A creative, social or personally judged outcome | Preserve the person's criteria, attribution, consent and revisions. Record what they reported and when. Offer a comparison, rehearsal, prompt or journal where helpful. Never manufacture an objective grade or finish. |

When evidence is inconsistent, isolate the conflict and offer correction. When answers differ across compatible histories, find a safe discriminating observation, give conditional advice or withhold the affected claim. If a missing rule can change the answer, carry the gap through all dependent decisions. Declare the verified subset and its limits. Keep useful independent work available.

For a numerical chance or expected value, derive the distribution of possible histories and how observations were selected. Update the weights as well as the support. Verify independence, replacement, correlation, censoring and changing rules wherever they affect the result. Two possible sources need not be equally likely. If several probability laws remain plausible, bound the answer over those laws or withhold it. A decision can still be justified when every law gives the same verdict. Test ties, zero-likelihood reports and a changed sampling rule.

When another participant can oppose the player, write the order of commitments and disclosures. Check whether a private random choice is available and when the opponent can adapt. For a best worst-case chance, exhibit a playable strategy that attains the bound against every opponent and show why no strategy can do better. A move that succeeds separately in each hidden situation may require knowing which situation occurred. Try changing only the moment of disclosure and recompute the verdict.

## 4. Try to disprove the design

Write the [brief's probes](design-check.md) from independent rules before implementing. Use original situations and answers. Include one ordinary decision, the closest plausible exception and the result after correction or return. Exercise each active dependency and combined guard. For a read-only claim, vary its inputs and verify the absence of unintended writes.

1. **Information.** Find histories with the same authorized observations but different hidden truths. Require the same public response, including uncertainty, action set, hints and disclosures. A different answer needs a legitimate distinguishing observation. Test two roles and a shared screen where relevant.
2. **Representation.** Find histories with different authorized observations that require different answers. If the proposed projection `P` loses the distinction, no function of `P` can be correct for both. Add the missing input or revise the promise. For every question, require `P(o₁) = P(o₂) ⇒ Answer(q,o₁) = Answer(q,o₂)`. Preserve the set of permissible outputs or a distribution for nondeterministic behavior. Compare like scopes, horizons and units.
3. **Continuation.** Equal answers now may diverge after the same next input. [Replay that update](design-check.md#brief-from-independent-evidence) from both histories. For any merged histories prove equal relevant guards, observations, costs, risks and successor classes for each action in both directions. Preserve probabilities for quantitative claims. Include retained evidence, invalidation, correction and migration. Otherwise split the model and repeat back to the starting histories. See [abstraction](strategy.md#make-a-large-or-unfamiliar-game-tractable).
4. **Interaction.** Combine every shared read, write, limit, role, deadline and reset with its consumers. Test both orders when order matters and the joint input when simultaneous. Try a case where each part works alone and together they fail. Declare multi-way conditions with [`together`](design-check.md#brief-from-independent-evidence) and test each essential input missing in turn. Include boundary ties and legal negative examples. Pair coverage alone cannot certify a multi-way rule.

Enumerate small finite domains independently. For larger ones justify partitions and test both sides of every boundary. For unbounded, procedural or continuous domains supply an invariant, induction, interval bound or other argument preserving the specific claim. Record precision and possible missed transitions. If only examples or a finite horizon were checked, bound the claim to that evidence. Never discretize away a losing outcome.

## 5. Choose the interface and implementation

For each question trace the shortest real interaction from a recognizable situation through input, useful response, consequence, interruption, resumption and correction. Name its audience and the last moment it can help. Compare two lightweight layouts on actual decisions. Choose by comprehension, input burden, recoverability, disclosure risk and time to act. In a fast or private moment, the right design may be a pre-play cue or a later debrief. A roster, route, percentage, turn log, spatial view, editor, calculator and live dashboard are all conditional.

Use [adaptation](adaptation.md), the [capability matrix](parity.md) and then [optional counterexamples](game-patterns.md). Add new capabilities for uncovered decisions. Derive every dynamic label, recommendation, total and warning from its inputs. Record which observations invalidate it. Trace each answer back to the rules and each rule forward to its surfaces, data, tests and recovery. Remove unrelated controls and effects.

Choose the implementation separately for each answer.

- **Reuse** an existing component only if its inputs, outputs, invalidation and correction preserve the contract.
- **Compose** verified components when a translation preserves identity, order, joint choices, effects, evidence and disclosure. Prove the combination on the same histories.
- **Custom** means implement the smallest missing representation, interaction or solver in trusted project code. The [continuous slider example](design-check.md#implement-a-rule-outside-the-starter) traces a proof through arithmetic and independent tests. Use the [detached starter](adapter.md#extend-the-adapter) when helpful. A companion with no checkable facts can use a dedicated model and interface from the outset. Keep the local service, save, backup and verification guarantees that apply. Never invent a step to qualify for a tool.

Run the design check **before building**. If the request is design only, deliver the decision flows, chosen model, alternatives ruled out, cases, open questions and results of this check. Label implementation and runtime verification as pending.

## 6. Validate the running design

For each projected input, show how the app obtains, refreshes, invalidates, persists or intentionally forgets it. Compare a real trace against the independent model after every action and non-action. A tracker correction changes the record only. A change in the game may require a new observation. Verify both directions, including Undo after a later independent edit.

Run the [observed results check](design-check.md#check-the-running-app), applicable specialized [verification](verification.md) and real interactions on the delivered build. Report by question what was proved under which assumptions, exhaustively checked within which bounds, sampled, directly observed or left unresolved. A structural pass alone establishes none of the underlying game facts. Reopen the affected chain after any change of rules, source, player goal or observed counterexample.

Keep one short record per supported decision. Use the same headings for a lookup, forecast, live control or ongoing activity.

| Question, audience and instant | Rules and assumptions | Answer and proof or bound | Inputs, screen and correction | Counterexample tested | Build result and open limits |
| --- | --- | --- | --- | --- | --- |
| Can I press after a miss? Solo player before pressing | Cabinet A, cards 1 and 2. An empty latch can be charging | Wait on charging, inspect if unread. Pressing during recharge voids the ticket | Current latch and dial. Ask again on return. Permit re-reading | Same empty latch, different dial. Return without a reading | [Design probes](../assets/design/relay/brief.json) only. Product rehearsal pending |

Check each column independently. A verified formula can still use a stale reading. A correct screen can display an unsupported claim. Withhold the affected answer until its evidence and implementation both support it.
