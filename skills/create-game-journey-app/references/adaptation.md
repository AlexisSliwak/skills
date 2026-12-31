# Design from the game outward

Use [the design process](design.md) before building, after adding a mode and whenever a patch changes a rule. Keep the [brief, model and probes](design-check.md) with project QA. Use this reference to classify the distinctions you found and choose an implementation. Players need only see decisions and uncertainty that affect them.

## Establish the domain

1. Identify the exact game, release interval, locale, edition, entitlement, platform, ruleset and service state. Look for different games with identical names, remasters, regional behavior and platform-exclusive modes. Derive only the dimensions that change a result. Support arbitrary additional dimensions.
2. Observe how a player starts, makes progress, recognizes success, fails, leaves, returns and resets. Inspect real controls, lists, save menus, event rules and alternative means of obtaining the same result. Include one ordinary play session and one plausible counterexample to the obvious order.
3. Identify **who owns each fact**. A person, profile, account, team, world, character, character slot, seed, branch, round, attempt and season may coexist. Record the smallest combination that distinguishes two facts the player must keep separate. Nest or relate owners as needed. Trace what is retained, shared, copied, merged, imported or reset at every boundary. Verify what an account award can actually establish inside one save.
4. Identify the meaningful outcomes and the smallest independent assertions. For a finite list prove its denominator. For a repeating activity, first establish what should persist, what could end the activity and how to resume it. Offer dated targets, personal bests or milestones when they answer a player's question. A missing denominator never becomes zero, infinity or a fictional percentage.
5. Define one real action from each supported starting state. Include a safe way to resolve unknown state when it affects the choice. Verify a late arrival, a wrong check, a changed condition and the return path. A record-only scope may offer an exact menu reconciliation instead of a forward route.

## Classify what can change

For each concept record its identity, owner, value type and units, observation, persistence, legal changes, proof strength, visibility and recovery. A single game can require all of these simultaneously.

| Concept | Appropriate representation | Counterexample to test |
| --- | --- | --- |
| One-time accomplishment | Durable scoped fact with independent support | Acquisition survives spending, selling or losing the item |
| Count, milestone or score | Distinct event IDs or a sourced observation with lower and upper bounds, aggregation and reset rules | A retry, duplicated receipt or shared award must not increment the same objective twice |
| Consumable, equipment, current rank or world state | Observations over time and verified transitions, with unknown balances explicit | An old purchase cannot prove today's inventory. A respec does not erase the past build |
| Events whose order matters | Partial order or event log with identity, actor, timing and witnesses | Recording events backward is compatible with playing them in order. Unordered evidence cannot prove a streak |
| Repeated or random opportunity | Template plus scoped instances, roll conditions and calibrated uncertainty | A possible drop, daily rotation or expected attempt count never proves a receipt |
| Procedural, user-generated or endless play | Rules for discovering instances, versioned observations and any chosen personal goal | Two worlds with the same labels are separate. Never invent fixed coordinates or a complete global roster |
| Co-op, competitive or shared play | Participation and role receipts, per-owner award conditions and consent boundaries | A teammate, a host or a later party can have a different result |
| Calendar, live event or external service | Authoritative clock, region, active interval, prerequisites, expiry, last verification and archive | Clock drift, offline return, changed eligibility, cancellation and a new rotation |
| Retroactive, revoked or transferable records | Distinguish earned, presently held, imported and platform-observed claims with dated provenance | Transfer cannot fabricate local prerequisites. Rollback of one source preserves other valid witnesses |
| Plan, recommendation, note, reveal or estimate | Separate preference or hypothetical state with explicit lifetime | Editing it or reloading it must leave the entire evidence set unchanged |

When a mechanic fits no row, derive its state transition and counterexample directly. Extend the schema, UI, validators, solver and tests together. Preserve the original observation and its scope before calculating a projection.

## Verify implications independently

For a declared scope, let `H` be the legal histories under the researched rules. Let `D` contain direct observations only. For each compatible history `h`, evaluate the affirmative assertions `Real(h)` in that history. The displayed checked set is the intersection of `Real(h)` over histories consistent with `D`. In particular, a blank record is unknown. If the set of histories is empty, display a conflict and help correct the observations. Never grant every check by vacuity. Follow [the full evidence contract](evidence.md).

For changing state, include the event, interval or applicable version in the assertion. Constraints on a current value and historical milestones can coexist. A correction withdraws the mistaken evidence, recomputes from the remaining observations and preserves independent reasons. Keep the version log append-only. Never copy a projection to another owner as direct evidence.

Compare two histories with the same recorded facts but different unobserved outcomes. If either outcome is legal, a forced check distinguishing them is unsound. Test the converse too. If all legal alternatives imply the same consequence through different witnesses, show that consequence. Verify unknown settings, disjoint alternatives, act order, thresholds, actual negative observations, contradictory records and inverse operations. Use [small independent worlds](verification.md#inference-oracle), then prove that cross-component links cannot change the answer. Adapt the solver for interacting state or arithmetic beyond its finite contract.

## Decide which capabilities to build

For every row of the [matrix](parity.md) mark **use**, **adapt**, **omit** or **unresolved**. For use or adapt, identify the player decision, the exact input, what invalidates it, supported scopes, how to correct it, the implementation and a passing test. For omission, give the verified reason and test the absence of stray controls, writes, false dependencies and incorrect totals. For unresolved behavior, name the missing evidence, safe fallback and refresh condition. Keep this record in project QA, outside normal navigation.

- A useful map can be a level diagram, a floor switcher, a seed-relative navigator or a location index. In abstract play, consider a board, dependency list, move library or search. Omit unnecessary geography, travel and proximity.
- A build can instead be a deck, opening, loadout, setup, strategy, team or practice routine. Use this module only when the game rewards such planning. Never manufacture currencies, stats, upgrades, levelling, inventory or optimal equipment.
- A linear game may need one goal and one ordered list. A rotating game may need a version switch, archived lists and an eligible-today view. A list with no meaningful choice needs no ranking panel. An uncertain decision may need a comparison of known trade-offs without any numerical winner.
- A check may describe a menu result, a score, an event, a performance, an interaction or an object. Choose an identifying image, illustration, safe diagram, short demonstration or precise text as appropriate. A protected cue must let the player recognize success without revealing the surprise. Follow [media](media.md) and [spoilers](spoilers.md).
- Never assume multiple save slots, rollback, chapter select, grinding, pausing, private play or connectivity. Name recovery options only when verified. The tracker's Undo always changes the record alone.

## Choose the implementation boundary

Use the [finite adapter](adapter.md) where facts have stable identities and the supported projections express the game exactly. Its settings, award lists, decisions, resources, timings, geography and deadlines are optional. It is one implementation of the contract.

For a novel mechanic, [test the smallest pair of histories that forces a different answer](strategy.md#make-a-large-or-unfamiliar-game-tractable). Determine which distinction must survive storage, which may stay hidden and what the player can observe. Record the effective owner and interval, a forward transition with all outcomes, interruption, correction and recovery. Identify what stays invariant when the rule changes. A constraint of the template is never evidence about the game.

For a new project, [extend a detached adapter](adapter.md#extend-the-adapter) before generating with the real data. For an existing app, implement the missing domain model in the project. Replace the active data, bindings, storage and tests for any behavior the starter cannot express. Preserve stable public IDs when semantics are unchanged. Keep extension code in trusted source, separate from data packs. Update the independent ledger, proof exporter, fixture cases and browser journeys. Verify the actual upgraded app, including migration, unsupported inputs and reverse operations. Never ship a slice as the full game.

Test at least one outcome from a different structure after every change to shared code. Reorder or rename stable test inputs coherently. A change unrelated to a game must leave its counts, proofs, eligibility, disclosures and timing invariant. Cross a real rule boundary and require the opposite, targeted change. Test omitted modules, mixed mechanics and the least predictable interaction separately. The [pattern library](game-patterns.md) is a source of counterexamples, not an exhaustive classification.

## When facts are missing

A verified activity with no completion checks can still support a full companion. Design its actual interactions directly. Use the fallback below only for missing evidence about how the game works.

Research first. Distinguish unknown, unavailable, expired, excluded and not yet released. If only a subset is verifiable, name, date and limit that subset, preserve prior history and withhold unsupported estimates, counts, awards and instructions. If there are no verified actions or awards, provide a clearly dated research/status page and runnable empty-state shell with source links and the path to load verified content. Suppress progress, completion claims and phantom steps. Use a separate implementation of that empty state instead of fabricating a first record to satisfy the finite adapter. Explain what still prevents a complete guide. Revalidate the affected version when credible data becomes available.
