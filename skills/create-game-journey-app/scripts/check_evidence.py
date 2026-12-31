#!/usr/bin/env python3
"""Small-world correctness oracle. Python standard library, no package or game data required.

Split the game into small connected rule fixtures. Each JSON fixture accepts
facts, private facts, rules, constraints, sequences, context, exchangeable,
creditSets and cases. The default run checks the authored examples.
Add --runtime to compare the app's real resolver through
Node with these separately enumerated worlds, including randomized components.
With --guide and no fixture, check every sibling evidence-*.json file together.
Supply a fixture file to investigate its components separately. Without Node beside
Python, use --emit, run the exporter elsewhere, then --results.
"""
from argparse import ArgumentParser
from itertools import combinations, permutations, product
import json
from pathlib import Path
import random
import re
import runpy
import shutil
import subprocess


def subsets(facts):
    for n in range(len(facts) + 1):
        for group in combinations(facts, n):
            yield frozenset(group)


def threshold(rule):
    return rule.get('minimum', len(set(rule['from'])))


# A world holds facts as strings and history conditions as (axis, value) pairs.
def pairs(context):
    return frozenset((context or {}).items())


def fields(row, allowed, where):
    if not isinstance(row, dict):
        raise ValueError(f'Expected a {where} object.')
    extras = set(row) - set(allowed.split()) - {'source', 'basis', 'reason', 'metadata'}
    if extras:
        raise ValueError(f'Unknown {where} field {sorted(extras)[0]}')


def names(group):
    return (isinstance(group, list) and all(isinstance(k, str) and k.strip() for k in group)
            and len(group) == len(set(group)))


def validate_axes(axes):
    size = 1
    for axis, values in axes.items():
        if not axis or not values or not names(values):
            raise ValueError(f'Invalid history axis {axis}')
        size *= len(values)
        if size > 64:
            raise ValueError('Use at most 64 combined histories. Split independent axes.')


def histories(fixture):
    context = fixture.get('context', {})
    fields(context, 'axes latent evidence exclude', 'context')
    axes = context.get('axes', {})
    latent = context.get('latent', [])
    if not names(latent) or not set(latent) <= set(axes):
        raise ValueError('Unknown or repeated latent history axis')
    validate_axes(axes)
    supported = {(axis, value) for axis, values in axes.items() for value in values}
    rows = [*fixture.get('rules', []), *fixture.get('constraints', [])]
    conditions = [r.get('context') for r in rows + fixture.get('sequences', [])] + context.get('exclude', [])
    for r in context.get('evidence', []):
        conditions += [r['proves'], r.get('context')]
    for condition in conditions:
        if not pairs(condition) <= supported:
            raise ValueError(f'Unknown history condition {condition}')
    legal = [frozenset(zip(axes, values)) for values in product(*axes.values())]
    legal = [h for h in legal if not any(pairs(x) <= h for x in context.get('exclude', []))]
    if not legal:
        raise ValueError('Every history is excluded.')
    return legal


class Population:
    """One representative per legal (outside world, population size)."""

    def __init__(self, members, others, conditions, legal):
        if (len(members) + 1) * 2 ** len(others) * len(conditions) > 262144:
            raise ValueError('Split the population and independent conditions into smaller probes.')
        self.members = frozenset(members)
        self.states = []
        for history in conditions:
            for rest in subsets(others):
                base = history | rest
                sample = set(base)
                for size in range(len(members) + 1):
                    if legal(sample):
                        self.states.append((base, size))
                    if size < len(members):
                        sample.add(members[size])

    def matches(self, evidence):
        required = evidence - self.members
        count = len(evidence) - len(required)
        return ((base, n) for base, n in self.states if n >= count and base >= required)


def models(fixture):
    fields(fixture, 'name facts private rules constraints sequences context creditSets cases fields exchangeable',
           'fixture')
    facts = fixture['facts']
    if not names(facts) or not facts:
        raise ValueError('Use distinct facts, including all alternatives.')
    universe = set(facts)
    if not names(fixture.get('private', [])) or not set(fixture.get('private', [])) <= universe:
        raise ValueError('Unknown private fact')
    public = universe - set(fixture.get('private', []))
    members = fixture.get('exchangeable', [])
    if 'exchangeable' in fixture and (not names(members) or len(members) < 2 or not set(members) <= public):
        raise ValueError('Declare at least two distinct public exchangeable facts.')
    if len(facts) - len(members) > 12:
        raise ValueError('Decompose into at most twelve facts outside an interchangeable population.')
    groups = set()
    for group in fixture.get('creditSets', []):
        if not names(group) or not group or not set(group) <= public or frozenset(group) in groups:
            raise ValueError('A credit set needs distinct public checks.')
        groups.add(frozenset(group))
    rules = fixture.get('rules', [])
    constraints = fixture.get('constraints', [])
    witnesses = (fixture.get('context') or {}).get('evidence', [])
    for rule in rules:
        fields(rule, 'target from minimum context', 'rule')
    for rule in witnesses:
        fields(rule, 'proves from minimum context', 'history evidence')
        if not rule.get('proves'):
            raise ValueError('Missing history consequence')
    for rule in [*rules, *witnesses]:
        if ('proves' not in rule and rule['target'] not in universe) or not names(rule['from']) or not set(rule['from']) <= universe:
            raise ValueError('Unknown rule fact')
        if type(threshold(rule)) is not int or not 0 < threshold(rule) <= len(rule['from']):
            raise ValueError('Invalid distinct threshold')
    for c in constraints:
        fields(c, 'members when min max context symmetric', 'constraint')
        if not names(c['members']) or not c['members'] or not set(c['members']) <= universe or ('when' in c and c['when'] not in universe):
            raise ValueError('Unknown constraint fact')
        low, high = c.get('min', 0), c.get('max', len(c['members']))
        if type(low) is not int or type(high) is not int or not 0 <= low <= high <= len(c['members']):
            raise ValueError('Invalid cardinality constraint')
        if 'symmetric' in c and (c['symmetric'] is not True or 'when' not in c or not 0 < low < len(c['members'])):
            raise ValueError('Invalid symmetric receipt')
    # Independent reference for chronology. Test actual permutations of the
    # events present in this world, never the resolver's pair constraints.
    sequences = fixture.get('sequences', [])
    event_ids = set()
    for sequence in sequences:
        fields(sequence, 'events grants provenBy context', 'sequence')
        events = sequence['events']
        event_ids.update(events)
        affected = set(sequence.get('provenBy', [])) | set(sequence.get('grants', []))
        if (
            not names(events)
            or not names(sequence.get('grants', []))
            or not names(sequence.get('provenBy', []))
            or len(events) < 2
            or not affected
            or not (set(events) | affected) <= universe
        ):
            raise ValueError('Invalid event sequence')
    if len(event_ids) > 6:
        raise ValueError('Decompose sequences into at most six event slots per fixture')

    def ordered(order, w):
        for s in sequences:
            if not pairs(s.get('context')) <= w:
                continue
            occurred = [e for e in order if e in s['events']] == s['events']
            if w.intersection(s.get('provenBy', [])) and not occurred:
                return False
            if occurred and not set(s.get('grants', [])) <= w:
                return False
        return True

    def legal(w):
        for r in [*rules, *witnesses]:
            if not pairs(r.get('context')) <= w or len(w.intersection(r['from'])) < threshold(r):
                continue
            if not (pairs(r['proves']) if 'proves' in r else {r['target']}) <= w:
                return False
        for c in constraints:
            if ('when' in c and c['when'] not in w) or not pairs(c.get('context')) <= w:
                continue
            count = len(w.intersection(c['members']))
            if not c.get('min', 0) <= count <= c.get('max', len(c['members'])):
                return False
        return not sequences or any(ordered(order, w) for order in permutations(event_ids & w))

    conditions = histories(fixture)
    if members:
        # Prove the reference model is invariant under every permutation
        # before counting representatives. No trust in the app's optimizer.
        group = set(members)
        roles = set(event_ids)
        for sequence in sequences:
            roles.update(sequence.get('grants', []))
            roles.update(sequence.get('provenBy', []))
        roles.update(r['target'] for r in rules)
        roles.update(c.get('when') for c in constraints)
        inputs = [r['from'] for r in [*rules, *witnesses]] + [c['members'] for c in constraints]
        if group & roles or any(group.intersection(ids) and not group.issubset(ids) for ids in inputs):
            raise ValueError('An exchangeable member plays a distinct role in this model.')
        return Population(members, sorted(universe - group), conditions, legal)
    return [world for h in conditions for facts_ in subsets(facts) if legal(world := facts_ | h)]


def compatible(worlds, evidence, avoid=()):
    """Minimize named overlap in each orbit, preserving every receipt."""
    if not isinstance(worlds, Population):
        yield from (w for w in worlds if w >= evidence)
        return
    named = worlds.members & evidence
    remaining = worlds.members - named
    order = sorted(remaining.difference(avoid)) + sorted(remaining.intersection(avoid))
    for base, n in worlds.matches(evidence):
        yield base.union(named, order[:n - len(named)])


def oracle(worlds, evidence):
    if isinstance(worlds, Population):
        # Every unnamed member can occupy a vacancy in any non-full world.
        matches = worlds.matches(evidence)
        common, minimum = next(matches, (None, None))
        if common is None:
            return None
        for base, size in matches:
            common &= base
            minimum = min(minimum, size)
        common |= worlds.members if minimum == len(worlds.members) else worlds.members & evidence
    else:
        possible = [w for w in worlds if w >= evidence]
        if not possible:
            return None
        common = frozenset.intersection(*possible)
    return frozenset(x for x in common if isinstance(x, str))


def floors(worlds, evidence, groups):
    """Minimize independently over full histories, never the intersection of their names."""
    if isinstance(worlds, Population):
        named = worlds.members & evidence
        result = []
        for g in groups:
            forced = len(named.intersection(g))
            other = len(worlds.members.difference(g))
            result.append(min(len(base.intersection(g)) + max(forced, size - other)
                              for base, size in worlds.matches(evidence)))
        return result
    possible = [w for w in worlds if w >= evidence]
    return [min(len(w.intersection(group)) for w in possible) for group in groups]


def closure(rules, evidence):
    known = set(evidence)
    while True:
        before = len(known)
        for r in rules:
            if len(known.intersection(r['from'])) >= threshold(r):
                known.add(r['target'])
        if len(known) == before:
            return frozenset(known)


def require(value, details):
    if not value:
        raise AssertionError(details)


def check(fixture):
    universe = set(fixture['facts'])
    worlds = models(fixture)
    rules = fixture.get('rules', [])
    cases = fixture.get('cases', [])
    checked = 0
    if (
        not fixture.get('constraints')
        and not fixture.get('context')
        and not fixture.get('sequences')
        and len(universe) <= 9
    ):
        for facts in subsets(sorted(universe)):
            actual = closure(rules, facts)
            require(actual == oracle(worlds, facts), ('closure', facts, actual))
            require(facts <= actual and actual == closure(rules, actual), ('fixed point', facts))
            for x in universe:
                require(actual <= closure(rules, facts | {x}), ('monotonicity', facts, x))
                without = facts - {x}
                require((x in closure(rules, without)) == (x in oracle(worlds, without)), ('lock', facts, x))
            checked += 1
    public = universe - set(fixture.get('private', []))
    axes = fixture.get('context', {}).get('axes', {})
    latent = set(fixture.get('context', {}).get('latent', []))
    for row in cases:
        fields(row, 'checked observed conflict must unknown result locked creditFloors', 'case')
        # Repeated direct receipts exercise idempotence. A repeated rule
        # member or predicted identity, on the other hand, is an error.
        require(isinstance(row['checked'], list) and set(row['checked']) <= public, ('invalid evidence', row))
        for key in ('must', 'unknown', 'result', 'locked'):
            group = row.get(key, [])
            require(names(group) and set(group) <= universe, ('invalid or repeated fact', key, group))
        require(all(k not in latent and v in axes.get(k, []) for k, v in row.get('observed', {}).items()),
                ('unknown or latent observation', row))
        require(isinstance(row.get('conflict', False), bool), ('invalid conflict', row))
        checks = frozenset(row['checked'])
        require(checks <= universe, ('unknown evidence', checks - universe))
        evidence = checks | pairs(row.get('observed'))
        expected = oracle(worlds, evidence)
        require((expected is None) == row.get('conflict', False), ('consistency', row))
        if expected is None:
            require(not set(row).intersection({'must', 'unknown', 'result', 'locked', 'creditFloors'}),
                    ('conflict cannot have a predicted result', row))
            checked += 1
            continue
        locked = {x for x in expected if x in oracle(worlds, evidence - {x})}
        require(set(row.get('must', [])) <= expected, ('missing', row, sorted(expected)))
        require(set(row.get('unknown', [])) <= universe - expected, ('overclaim', row, sorted(expected)))
        if 'result' in row:
            require(set(row['result']) == expected, ('app closure', row, sorted(expected)))
        if 'locked' in row:
            require(set(row['locked']) == locked, ('app locks', row, sorted(locked)))
        if 'creditFloors' in row:
            counts = floors(worlds, evidence, fixture['creditSets'])
            require(row['creditFloors'] == counts and all(type(v) is int for v in row['creditFloors']),
                    ('guaranteed counts', row, counts))
        checked += 1
    require(checked > 0, 'Provide explicit cases for large or constrained fixtures.')
    return checked


def examples():
    yield dict(
        name='support cycles',
        facts=['door', 'left', 'right', 'bonus', 'pass', 'award'],
        rules=[
            {'target': 'door', 'from': ['pass']},
            {'target': 'pass', 'from': ['door']},
            {'target': 'door', 'from': ['left']},
            {'target': 'door', 'from': ['right']},
            {'target': 'award', 'from': ['left', 'right', 'bonus'], 'minimum': 2},
            {'target': 'pass', 'from': ['award']},
        ],
        cases=[
            dict(checked=[], result=[], locked=[]),
            dict(
                checked=['award'],
                result=['pass', 'door', 'award'],
                unknown=['left', 'right', 'bonus'],
                locked=['door', 'pass'],
            ),
            dict(checked=['left', 'right', 'award'], must=['award'], locked=['door', 'pass', 'award']),
            dict(checked=['left', 'right'], must=['award', 'door'], unknown=['bonus']),
        ],
    )
    # A single visit, a fallback shop and a replay are different facts.
    yield dict(
        name='two sources',
        facts=['site', 'shop', 'passed', 'item', 'upgrade', 'replay'],
        rules=[
            {'target': 'item', 'from': ['site']},
            {'target': 'item', 'from': ['shop']},
            {'target': 'passed', 'from': ['shop']},
            {'target': 'item', 'from': ['upgrade']},
        ],
        cases=[
            dict(checked=['passed'], result=['passed'], locked=[]),
            dict(checked=['passed', 'item'], result=['passed', 'item'], locked=[]),
            dict(checked=['site'], result=['site', 'item'], locked=['item']),
            dict(checked=['upgrade'], result=['item', 'upgrade'], locked=['item']),
            dict(checked=['site', 'shop', 'item'], unknown=['replay', 'upgrade'], locked=['passed', 'item']),
            dict(checked=['shop', 'item'], unknown=['site'], locked=['passed', 'item']),
            dict(checked=['item'], result=['item'], locked=[]),
            dict(checked=['replay'], result=['replay'], locked=[]),
        ],
    )
    # A world counter can include a location with a different reward.
    yield dict(
        name='world counter',
        facts=['A', 'B', 'C', 'fixed', 'award', 'world'],
        rules=[
            {'target': 'award', 'from': ['A', 'B', 'C'], 'minimum': 2},
            {'target': 'world', 'from': ['A', 'B', 'C', 'fixed']},
            *[{'target': site, 'from': ['world']} for site in ['A', 'B', 'C', 'fixed']],
        ],
        cases=[
            dict(checked=['A', 'fixed'], unknown=['award', 'world']),
            dict(checked=['A', 'C'], must=['award'], unknown=['world', 'B', 'fixed']),
            dict(checked=['world'], must=['A', 'B', 'C', 'fixed', 'award']),
            dict(checked=['award'], result=['award'], locked=[]),
        ],
    )
    # Finite alternatives can entail facts that positive implication alone misses.
    yield dict(
        name='exclusive branches',
        facts=['branch-A', 'branch-B', 'key', 'reward', 'route-A-only'],
        rules=[
            {'target': 'key', 'from': ['branch-A']},
            {'target': 'key', 'from': ['branch-B']},
            {'target': 'branch-A', 'from': ['route-A-only']},
            {'target': 'reward', 'from': ['branch-A', 'branch-B'], 'minimum': 1},
        ],
        constraints=[{'when': 'reward', 'members': ['branch-A', 'branch-B'], 'min': 1, 'max': 1}],
        cases=[
            dict(
                checked=['reward'], result=['key', 'reward'], unknown=['branch-A', 'branch-B'], locked=['key']
            ),
            dict(checked=['branch-A', 'branch-B'], conflict=True),
            dict(
                checked=['reward', 'route-A-only'],
                result=['key', 'reward', 'branch-A', 'route-A-only'],
                locked=['key', 'reward', 'branch-A'],
            ),
        ],
    )
    yield dict(
        name='granted collection',
        facts=['found-A', 'found-B', 'collected', 'award', 'pickup', 'equip'],
        rules=[
            {'target': 'award', 'from': ['collected']},
            {'target': 'collected', 'from': ['award']},
            {'target': 'collected', 'from': ['found-A', 'found-B']},
            {'target': 'found-A', 'from': ['collected']},
            {'target': 'found-B', 'from': ['collected']},
            {'target': 'pickup', 'from': ['equip']},
            {'target': 'award', 'from': ['pickup']},
        ],
        cases=[
            dict(checked=['award'], unknown=['pickup', 'equip'], locked=['collected', 'found-A', 'found-B']),
            dict(checked=['pickup'], unknown=['equip'], must=['award']),
            dict(checked=['found-A'], unknown=['award', 'found-B']),
        ],
    )
    yield dict(
        name='ordered visits',
        facts=['a', 'b', 'c', 'ab', 'bc', 'ca', 'award', 'consolation', 'visit'],
        rules=[{'target': 'visit', 'from': ['award', 'consolation'], 'minimum': 1}],
        sequences=[
            {'events': ['a', 'b'], 'provenBy': ['ab']},
            {'events': ['b', 'c'], 'provenBy': ['bc']},
            {'events': ['a', 'c'], 'grants': ['award']},
            {'events': ['c', 'a'], 'grants': ['consolation'], 'provenBy': ['ca']},
        ],
        cases=[
            dict(checked=['a', 'c'], must=['visit'], unknown=['award', 'consolation']),
            dict(checked=['ab', 'bc'], must=['a', 'b', 'c', 'award', 'visit']),
            dict(checked=['ab', 'bc', 'ca'], conflict=True),
            dict(checked=['ca', 'a', 'b'], must=['consolation', 'visit'], unknown=['award']),
        ],
    )
    # The period of the acquisition decides the source. Today's setting does not.
    yield dict(
        name='acquisition period',
        facts=['receipt', 'shop', 'chest', 'visit', 'old-badge'],
        rules=[
            {'target': 'shop', 'from': ['receipt'], 'context': {'period': 'before'}},
            {'target': 'chest', 'from': ['receipt'], 'context': {'period': 'after'}},
            {'target': 'visit', 'from': ['shop']},
            {'target': 'visit', 'from': ['chest']},
        ],
        context={
            'axes': {'period': ['before', 'after']},
            'evidence': [{'from': ['old-badge'], 'proves': {'period': 'before'}}],
        },
        cases=[
            dict(checked=[], result=[], locked=[]),
            dict(checked=[], observed={'period': 'after'}, result=[], locked=[]),
            dict(
                checked=['receipt'], result=['receipt', 'visit'], unknown=['shop', 'chest'], locked=['visit']
            ),
            dict(
                checked=['receipt'],
                observed={'period': 'after'},
                result=['receipt', 'chest', 'visit'],
                locked=['chest', 'visit'],
            ),
            dict(
                checked=['receipt', 'old-badge'],
                result=['receipt', 'old-badge', 'shop', 'visit'],
                locked=['shop', 'visit'],
            ),
            dict(checked=['old-badge'], observed={'period': 'after'}, conflict=True),
        ],
    )
    # An account award proves the local fight only if it was earned on this run.
    yield dict(
        name='award scope',
        facts=['award', 'boss-here', 'boss-ever'],
        rules=[
            {'target': 'boss-ever', 'from': ['award']},
            {'target': 'boss-ever', 'from': ['boss-here']},
            {'target': 'boss-here', 'from': ['award'], 'context': {'origin': 'this-run'}},
        ],
        context={'axes': {'origin': ['this-run', 'another-run']}},
        cases=[
            dict(
                checked=['award'], result=['award', 'boss-ever'], unknown=['boss-here'], locked=['boss-ever']
            ),
            dict(
                checked=['award'],
                observed={'origin': 'this-run'},
                must=['boss-here'],
                locked=['boss-here', 'boss-ever'],
            ),
        ],
    )
    yield dict(
        name='private route',
        facts=['gem', 'bridge', 'cave', 'tunnel', 'map'],
        private=['tunnel'],
        rules=[
            {'target': 'tunnel', 'from': ['cave']},
            {'target': 'map', 'from': ['tunnel']},
            {'target': 'map', 'from': ['bridge']},
        ],
        constraints=[{'when': 'gem', 'members': ['bridge', 'cave'], 'min': 1}],
        cases=[
            dict(
                checked=['gem'], result=['gem', 'map'], unknown=['bridge', 'cave', 'tunnel'], locked=['map']
            ),
            dict(checked=['cave'], result=['cave', 'tunnel', 'map'], locked=['tunnel', 'map']),
        ],
    )

    # A random drop has an unknown identity. A granted drop is still not collected.
    yield dict(
        name='random drop',
        facts=['win', 'sword', 'shield', 'charm', 'dust', 'collected', 'forge'],
        rules=[
            *[{'target': 'win', 'from': [drop]} for drop in ['sword', 'shield', 'charm']],
            {'target': 'dust', 'from': ['sword']},
            {'target': 'dust', 'from': ['shield']},
            {'target': 'dust', 'from': ['charm']},
            {'target': 'forge', 'from': ['sword', 'shield']},
        ],
        constraints=[{'when': 'win', 'members': ['sword', 'shield', 'charm'], 'min': 1}],
        cases=[
            dict(
                checked=['win'],
                result=['win', 'dust'],
                unknown=['sword', 'shield', 'charm', 'collected', 'forge'],
                locked=['dust'],
            ),
            dict(checked=['sword'], result=['win', 'sword', 'dust'], locked=['win', 'dust']),
            dict(checked=['sword', 'shield'], must=['forge'], unknown=['charm', 'collected']),
        ],
    )
    # Neither choice settles x alone. Their joint worlds do, for three reasons.
    forks = [{'when': 't1', 'members': ['a', 'b'], 'min': 1}, {'when': 't2', 'members': ['c', 'd'], 'min': 1}]
    joint = [
        dict(checked=['t1'], unknown=['x']),
        dict(checked=['t2'], unknown=['x']),
        dict(checked=['t1', 't2'], must=['x'], unknown=['a', 'b', 'c', 'd'], locked=['x']),
    ]
    yield dict(
        name='choices joined by rules',
        facts=['t1', 't2', 'a', 'b', 'c', 'd', 'x'],
        rules=[{'target': 'x', 'from': [p, q]} for p in 'ab' for q in 'cd'],
        constraints=forks,
        cases=joint,
    )
    yield dict(
        name='choices joined by a limit',
        facts=['t1', 't2', 'a', 'b', 'c', 'd', 'x'],
        rules=[{'target': 'x', 'from': ['b']}, {'target': 'x', 'from': ['d']}],
        constraints=[*forks, {'members': ['a', 'c'], 'max': 1}],
        cases=joint,
    )
    yield dict(
        name='choices joined by members',
        facts=['t1', 't2', 'a', 'b', 'c', 'd', 'f', 'g', 'x'],
        rules=[
            {'target': 'x', 'from': ['b']},
            {'target': 'x', 'from': ['d']},
            {'target': 'c', 'from': ['a']},
            {'target': 'g', 'from': ['f']},
            {'target': 'f', 'from': ['g']},
        ],
        constraints=[forks[0], {'when': 't2', 'members': ['c', 'd', 'f', 'g'], 'min': 2, 'max': 2}],
        cases=joint,
    )


    stamps = ['a', 'b', 'c', 'd']
    yield dict(
        name='anonymous credit, common reward and limited capacity',
        facts=[*stamps, 'pass', 'archive', 'badge'],
        constraints=[
            {'members': stamps, 'when': 'pass', 'min': 3, 'symmetric': True},
            {'members': stamps, 'when': 'archive', 'min': 2, 'max': 2, 'symmetric': True},
        ],
        rules=[{'from': stamps, 'minimum': 2, 'target': 'badge'}],
        creditSets=[stamps, stamps[:2], ['c', 'badge']],
        cases=[
            dict(checked=['pass'], result=['pass', 'badge'], creditFloors=[3, 1, 1]),
            dict(checked=['b', 'archive'], result=['b', 'archive', 'badge'], creditFloors=[2, 1, 1]),
            dict(checked=['pass', 'archive'], conflict=True),
        ],
    )
    yield dict(
        name='two receipts may refer to the same run',
        facts=['a', 'b', 'c', 'first', 'second'],
        constraints=[{'when': 'first', 'members': ['a', 'b'], 'min': 1},
                     {'when': 'second', 'members': ['b', 'c'], 'min': 1}],
        creditSets=[['a', 'b', 'c'], ['a', 'c']],
        cases=[
            dict(checked=['first', 'second'], result=['first', 'second'], creditFloors=[1, 0]),
            dict(checked=['a', 'first', 'second'], unknown=['b', 'c'], creditFloors=[2, 1]),
        ],
    )
    # The ticket identifies one of two sites. Only the larger seasonal
    # threshold can require a visit outside that pair. The side is latent.
    marks = ['02', 'award:visit', '7', '3']
    limits = {'old': 2, 'new': 3}
    yield dict(
        name='two circuits with an unidentified starting site',
        facts=[*marks, 'ticket', 'ribbon'],
        context={'axes': {'season': list(limits), 'side': ['left', 'right']}, 'latent': ['side']},
        rules=[
            {'from': ['ticket'], 'target': marks[0], 'context': {'side': 'left'}},
            {'from': ['ticket'], 'target': marks[-1], 'context': {'side': 'right'}},
            *[{'from': marks, 'target': 'ribbon', 'minimum': n, 'context': {'season': season}}
              for season, n in limits.items()],
        ],
        constraints=[
            {'members': marks, 'when': 'ribbon', 'min': n, 'max': n, 'symmetric': True,
             'context': {'season': season}} for season, n in limits.items()
        ],
        creditSets=[marks, [marks[0], marks[-1]], marks[1:3]],
        cases=[
            dict(checked=['ticket'], result=['ticket'], creditFloors=[1, 1, 0]),
            dict(checked=['ribbon', 'ticket'], result=['ribbon', 'ticket'], creditFloors=[2, 1, 0]),
            dict(checked=['ticket', 'ribbon'], observed={'season': 'new'}, creditFloors=[3, 1, 1]),
            dict(checked=['ticket', 'award:visit', '7'], observed={'season': 'old'}, conflict=True),
            dict(checked=['ticket', 'award:visit', '7'], must=['ribbon'], unknown=['02', '3'],
                 creditFloors=[3, 1, 2]),
            dict(checked=['02', '3', 'ribbon'], observed={'season': 'old'}, locked=['ribbon'],
                 creditFloors=[2, 2, 0]),
        ],
    )


def random_fixtures(count, seed):
    rng = random.Random(seed)
    made = 0
    while made < count:
        facts = [f'f{i}' for i in range(rng.randint(4, 7))]
        axes = {
            f'x{i}': [f'v{j}' for j in range(rng.randint(2, 3))] for i in range(rng.choice([0, 0, 1, 1, 2]))
        }

        def scope(chance):
            return (
                {'context': {a: rng.choice(vs) for a, vs in axes.items() if rng.random() < 0.7}}
                if axes and rng.random() < chance
                else {}
            )

        def group(most):
            return rng.sample(facts, rng.randint(1, min(most, len(facts))))

        rules = []
        for _ in range(rng.randint(2, 8)):
            source = group(3)
            rules.append(
                {
                    'target': rng.choice(facts),
                    'from': source,
                    'minimum': rng.randint(1, len(source)),
                    **scope(0.5),
                }
            )
        constraints = []
        for _ in range(rng.randint(0, 3)):
            members = rng.sample(facts, rng.randint(2, min(4, len(facts))))
            low, high = sorted(rng.sample(range(len(members) + 1), 2))
            # A fresh save has no checks, so a requirement needs its cause.
            row = {'members': members, 'min': low, 'max': high, **scope(0.3)}
            if low or rng.random() < 0.4:
                row['when'] = rng.choice(facts)
            if low or high < len(members):
                constraints.append(row)
        context = {}
        if axes:
            context = {'axes': axes}
            if len(axes) > 1 and rng.random() < 0.5:
                context['exclude'] = [{a: rng.choice(vs) for a, vs in axes.items()}]
            if rng.random() < 0.5:
                axis = rng.choice(list(axes))
                context['evidence'] = [{'from': group(2), 'proves': {axis: rng.choice(axes[axis])}}]
        fixture = dict(name=f'random {seed}/{made+1}', facts=facts, rules=rules, constraints=constraints)
        if axes:
            fixture['context'] = context
        if made % 4 == 0 and len(constraints) <= 1:
            # Mix real event order, partial knowledge, rule cycles and release
            # conditions. Leave unrelated generated cases unchanged.
            order_rng = random.Random(f'{seed} order {made}')
            events = order_rng.sample(facts, 3)
            fixture['sequences'] = [
                {'events': events[:2], 'provenBy': [order_rng.choice(facts)]},
                {'events': events[1:], 'provenBy': [order_rng.choice(facts)]},
                {'events': [events[0], events[2]], 'grants': [order_rng.choice(facts)]},
                {'events': [events[2], events[0]], 'grants': [order_rng.choice(facts)]},
            ]
            if axes:
                axis = next(iter(axes))
                fixture['sequences'][0]['context'] = {axis: axes[axis][0]}
        if rng.random() < 0.3:
            fixture['private'] = [rng.choice(facts)]
        made += 1
        yield fixture


def boundaries(fixture, public, latent):
    """Always include the actual cut points, even when pairs cannot reach them."""
    context = fixture.get('context', {})
    for row in [*fixture.get('rules', []), *context.get('evidence', []),
                *fixture.get('constraints', []), *fixture.get('sequences', [])]:
        test = {k: v for k, v in row.get('context', {}).items() if k not in latent}
        observed = [test, {}] if test else [{}]
        when = [row['when']] if row.get('when') in public else []
        if 'from' in row:
            population = row['from']
            cuts = [threshold(row)]
        elif 'members' in row:
            population = row['members']
            cuts = ([row['min']] if 'min' in row else []) + ([row['max'] + 1] if 'max' in row else [])
        else:
            population = row['events']
            cuts = [len(population)]
            # An order witness can settle the whole sequence on its own.
            for receipt in row.get('provenBy', []):
                if receipt in public:
                    for at in observed:
                        yield dict(checked=[receipt], observed=at)
        ids = [k for k in population if k in public and k not in when]
        # The trigger may be a qualifying member. Include the true lower
        # neighbor as well as all existing boundary probes in that case.
        fixed = len(set(when).intersection(population))
        for cut in cuts:
            for n in range(cut - fixed - 1, cut + 2):
                if not 0 <= n <= len(ids):
                    continue
                for group in (ids[:n], ids[len(ids) - n:]):
                    for at in observed:
                        yield dict(checked=when + group, observed=at)


def with_cases(fixture, limit, rng, probe_counts=False):
    """Add generated evidence beside every authored case."""
    private = set(fixture.get('private', []))
    facts = [x for x in fixture['facts'] if x not in private]
    if probe_counts and facts:
        if fixture.get('exchangeable'):
            groups = [fixture['exchangeable']]
        elif len(facts) <= 6:
            groups = [sorted(g) for g in subsets(facts) if g]
        else:
            groups = [sorted(g) for g in combinations(facts, 2)]
        unique = {}
        for ids in [*fixture.get('creditSets', []), facts, *groups]:
            unique.setdefault(frozenset(ids), ids)
        fixture = {**fixture, 'creditSets': list(unique.values())}
    if len(facts) <= 8:
        groups = [sorted(g) for g in subsets(facts)]
    elif len(facts) > 32:
        # Directed cut points below exercise the whole list without the
        # quadratic product of unrelated pairs and historical settings.
        groups = [[], *([id_] for id_ in facts[:limit])]
    else:
        groups = [list(g) for n in range(3) for g in combinations(facts, n)]
    context = fixture.get('context', {})
    latent = set(context.get('latent', []))
    validate_axes(context.get('axes', {}))
    axes = {k: v for k, v in context.get('axes', {}).items() if k not in latent}
    observed = [{}, *({a: v} for a, vs in axes.items() for v in vs)]
    if len(axes) > 1:
        # Include excluded combinations. Their correct result may be a conflict.
        observed += [dict(zip(axes, values)) for values in product(*axes.values())]
    # The 64-history bound allows at most six nonconstant axes. Include
    # intermediate knowledge too, without multiplying one-value axes. Keep
    # empty, single and full observations mandatory even when sampling.
    mandatory = len(observed)
    varying = [k for k, vs in axes.items() if len(vs) > 1]
    for n in range(2, min(len(axes) - 1, len(varying)) + 1):
        for keys in combinations(varying, n):
            observed.extend(dict(zip(keys, values)) for values in product(*(axes[k] for k in keys)))

    def sample(options, budget):
        if not options or not budget:
            return []
        size = len(groups) * len(options)
        indices = range(size) if size <= budget else rng.sample(range(size), budget)
        return [dict(checked=groups[i // len(options)], observed=options[i % len(options)]) for i in indices]

    if len(groups) * mandatory <= limit:
        # Adding partial histories must preserve formerly exhaustive cases.
        extra = sample(observed[:mandatory], limit)
        extra.extend(sample(observed[mandatory:], limit - len(extra)))
    else:
        extra = sample(observed, limit)
        extra.extend(dict(checked=[], observed=at) for at in observed[:mandatory])
    extra.extend(boundaries(fixture, set(facts), latent))
    authored = [
        {'checked': c['checked'], 'observed': c.get('observed', {})} for c in fixture.get('cases', [])
    ]

    def key(row):
        return tuple(sorted(row['checked'])), pairs(row['observed'])

    # Keep all authored sequences, even deliberately repeated input and
    # reverse order. Avoid generating a redundant probe for the same history.
    seen = {key(row) for row in authored}
    for row in extra:
        signature = key(row)
        if signature not in seen:
            seen.add(signature)
            authored.append(row)
    return {**fixture, 'cases': authored}


def compare(fixture, returned):
    """Compare actual resolver output, its explanations and conflicts with every legal world."""
    worlds = models(fixture)
    private = set(fixture.get('private', []))
    universe = set(fixture['facts'])
    name = fixture.get('name', 'component')
    require(len(returned) == len(fixture['cases']), (name, 'the export omitted cases'))
    for asked, row in zip(fixture['cases'], returned):
        where = f"{name}, checked {asked['checked']}, observed {asked['observed']}"
        require(
            row.get('checked') == asked['checked'] and row.get('observed') == asked['observed'],
            where + '. The export is for other cases.',
        )
        observed = pairs(asked['observed'])
        evidence = frozenset(asked['checked']) | observed
        expected = oracle(worlds, evidence)
        require(type(row.get('conflict')) is bool, where + '. Expected an explicit conflict flag.')
        if expected is None:
            require(row['conflict'], where + '. No legal world exists, but the app accepted it.')
            require(row.get('conflicts'), where + '. The conflict needs at least one witness.')
            for c in row['conflicts']:
                require(names(c['assertions']) and isinstance(c['context'], dict), where + '. Invalid conflict witness.')
                core = frozenset(c['assertions']) | pairs(c['context'])
                require(
                    core <= evidence and oracle(worlds, core) is None,
                    where + f'. The app blames records that can coexist: {sorted(map(str,core))}',
                )
            continue
        require(
            not row['conflict'],
            where + f'. A legal world exists, but the app reports a conflict: {row.get("conflicts")}',
        )
        visible = expected - private
        if fixture.get('creditSets'):
            counts = floors(worlds, evidence, fixture['creditSets'])
            actual = row.get('creditFloors')
            require(isinstance(actual, list) and all(type(n) is int for n in actual) and actual == counts,
                    where + f'. Wrong guaranteed counts. Expected {counts}, got {actual}.')
            for i, (group, floor) in enumerate(zip(fixture['creditSets'], counts)):
                if floor <= len(visible.intersection(group)):
                    continue
                proof = row.get('creditProofs', {}).get(str(i))
                require(proof and names(proof['sources']) and isinstance(proof['context'], dict),
                        where + f'. Missing or invalid proof of {floor} among {group}.')
                core = frozenset(proof['sources']) | pairs(proof['context'])
                require(core <= evidence and floors(worlds, core, [group]) == [floor],
                        where + f'. The supplied records do not prove {floor} among {group}.')
        require(names(row['result']) and names(row['locked']), where + '. Invalid or repeated check or lock.')
        actual = set(row['result'])
        leaked = actual & private
        require(not leaked, where + f'. Private facts exposed as checks: {sorted(leaked)}.')
        extra = actual - visible
        if extra:
            x = min(extra)
            world = next(w for w in compatible(worlds, evidence, {x}) if x not in w)
            raise AssertionError(
                where
                + f'. Overclaimed {sorted(extra)}. {x} is absent from this legal world: {sorted(map(str,world))}'
            )
        require(
            actual == visible,
            where + f'. Missing {sorted(visible-actual)}. These facts hold in every legal world.',
        )
        locked = {x for x in visible if x in oracle(worlds, evidence - {x})}
        require(
            set(row['locked']) == locked,
            where + f'. Expected locks {sorted(locked)}, got {sorted(row["locked"])}',
        )
        require(set(row['proofs']) == locked, where + '. Every locked fact needs a proof.')
        for x, proof in row['proofs'].items():
            require(names(proof['sources']) and isinstance(proof['context'], dict),
                    where + f'. Invalid or repeated witness for {x}.')
            sources = set(proof['sources'])
            require(
                sources <= universe,
                where + f'. Trace {x} through any out-of-component witnesses to the recorded evidence first.',
            )
            context = pairs(proof['context'])
            # An inferred condition is not a recorded observation. Its proof
            # must lead back to the actual receipts, including for latent axes.
            require(context <= observed, where + f'. The witness for {x} cites an unrecorded condition.')
            require(
                (sources or context)
                and x not in sources
                and sources <= visible
                and x in (oracle(worlds, frozenset(sources) | context) or ()),
                where + f'. The witnesses {sorted(sources)} {proof["context"]} do not prove {x}.',
            )
        # A pair of true facts that cite each other can still leave the
        # player with no explanation. Require a path to original evidence.
        for target in locked:

            def trace(fact, path):
                require(fact not in path, where + '. Circular explanation for ' + target)
                if fact in evidence and fact != target:
                    return
                for source in row['proofs'][fact]['sources']:
                    trace(source, path | {fact})

            trace(target, set())
    return len(returned)


def catalog_files(source, *required):
    """Validate the same public files at generation and during in-place checks."""
    evidence = sorted(source.glob('evidence-*.json'))
    if not evidence:
        raise ValueError('Supply independent evidence-*.json cases, including unknowns.')
    inputs = [source / name for name in required] + evidence
    for p in inputs:
        if p.is_symlink() or not p.is_file() or p.resolve().parent != source or not re.fullmatch(
            r'[a-zA-Z0-9_-]+[.]json', p.name
        ):
            raise ValueError(f'Missing or unsafe catalog file: {p.name}')
    if len({p.name.casefold() for p in inputs}) != len(inputs):
        raise ValueError('Ambiguous catalog filenames')
    return inputs


def components(document):
    if not isinstance(document, dict):
        raise ValueError('Provide a fixture or an object containing a fixtures array.')
    if 'fixtures' in document:
        fields(document, 'name fixtures', 'collection')
    fixtures = document.get('fixtures', [document])
    if not isinstance(fixtures, list) or not fixtures or not all(isinstance(f, dict) for f in fixtures):
        raise ValueError('Use one or more named component fixtures.')
    return fixtures


def catalog_fixtures(guide):
    # Load only the bundled parser. The catalog directory supplies data, never code.
    load = runpy.run_path(str(Path(__file__).resolve().with_name('check_coverage.py')))['load']
    guide, *files = catalog_files(guide.parent.resolve(), guide.name)
    batches = []
    for path in files:
        cases = components(load(path))
        if not all(row.get('facts') and row.get('cases') for row in cases):
            raise ValueError(f'No independent cases in {path.name}.')
        batches.append(cases)
    return load(guide), batches


def verify_components(game, cases):
    """No interaction may be split across independent, disjoint projections."""
    rows = [*game['steps'], *game.get('awards', [])]
    exposed = {row['id'] for row in rows}
    restricted = {row['id'] for row in rows if row.get('platforms')}
    context = game.get('context', {})
    platform = next((k for k, v in context.get('axes', {}).items() if v.get('key') == 'ctx-platform'), 'platform')
    groups, conditions = [], []

    def relation(ids, row):
        group = set(ids)
        groups.append(group)
        axes = set(row.get('context', {})) | set(row.get('proves', {}))
        if group & restricted:
            axes.add(platform)
        if axes:
            conditions.append((group & exposed, axes))

    for key in restricted:
        relation([key], {})
    for ids in game.get('exclusive', []):
        relation(ids, {})
    for rule in [*game.get('rules', []), *context.get('evidence', [])]:
        relation(set(rule['from']) | ({rule['target']} if 'target' in rule else set()), rule)
    for sequence in game.get('sequences', []):
        relation({k for field in ('events', 'grants', 'provenBy') for k in sequence.get(field, [])}, sequence)
    for bound in game.get('constraints', []):
        relation(set(bound['members']) | ({bound['when']} if 'when' in bound else set()), bound)
    for exclusion in context.get('exclude', []):
        conditions.append((set(), set(exclusion)))

    # A private intermediate is never an observation. Join the public
    # endpoints on each side so a hidden bridge cannot mask an untested link.
    hidden, joined = {}, set()
    for i, group in enumerate(groups):
        for key in group - exposed:
            hidden.setdefault(key, []).append(i)
    while hidden:
        key = next(iter(hidden))
        boundary, visit = set(), [key]
        for key in visit:
            for i in hidden.pop(key, []):
                if i in joined:
                    continue
                joined.add(i)
                group = groups[i]
                boundary.update(group & exposed)
                visit.extend(group - exposed)
        groups.append(boundary)

    covered, projections = {}, []
    for case in cases:
        observed = set(case['facts']) - set(case.get('private', []))
        projections.append((observed, set(case.get('context', {}).get('axes', {}))))
        for key in observed:
            covered.setdefault(key, []).append(observed)
    required = {k for group in groups for k in group & exposed}
    untested = sorted(required - covered.keys())
    if untested:
        raise ValueError('Missing evidence components for ' + ', '.join(untested[:10]))
    tested = {}
    for targets, axes in conditions:
        key = frozenset(axes)
        if key not in tested:
            tested[key] = {k for scope, names in projections if key <= names for k in scope}
        if not tested[key] or not targets.issubset(tested[key]):
            scope = ', '.join(sorted(targets)[:5]) or 'the history boundary'
            raise ValueError(f'Test history axes together ({", ".join(sorted(axes))}) with {scope}.')
    for group in groups:
        remaining = group & exposed
        if len(remaining) < 2:
            continue
        visit = [min(remaining)]
        remaining.remove(visit[0])
        for key in visit:
            for scope in covered[key]:
                visit.extend(remaining & scope)
                remaining.difference_update(scope)
            if not remaining:
                break
        if remaining:
            raise ValueError(f'Disconnected evidence for {visit[0]} and {min(remaining)}. '
                             'Test the interaction together or use overlapping components.')


def run_exporter(payload, guide, adapter=None):
    here = Path(__file__).resolve().parent
    places = [here / 'export-evidence.mjs', here.parent / 'assets/local/ops/export-evidence.mjs']
    exporter = adapter.resolve() if adapter else next((p for p in places if p.is_file()), None)
    if not exporter:
        raise ValueError('Missing export-evidence.mjs beside this script or in the packaged starter.')
    node = shutil.which('node')
    if not node:
        raise ValueError(
            'Node is required for --runtime. Use --emit and --results to run the exporter elsewhere.'
        )
    command = [node, str(exporter), '-', *(['--guide', str(guide.resolve())] if guide else [])]
    result = subprocess.run(command, input=payload, capture_output=True, text=True, encoding='utf8')
    if result.returncode:
        raise ValueError(result.stderr.strip() or 'The exporter failed.')
    return result.stdout


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('fixture', nargs='?', type=Path)
    parser.add_argument(
        '--runtime', action='store_true', help='run the app resolver with Node and compare it'
    )
    parser.add_argument(
        '--exporter',
        type=Path,
        help='an explicitly trusted Node resolver adapter for a different game schema',
    )
    parser.add_argument(
        '--guide', type=Path, help='test the shipped catalog against all sibling evidence-*.json files '
                                  'or just the specified fixture'
    )
    parser.add_argument(
        '--random', type=int, default=80, metavar='N', help='random components for the built-in suite'
    )
    parser.add_argument('--seed', type=int, default=1, help='repeat a random failure')
    parser.add_argument('--emit', action='store_true', help='print the runtime cases for the exporter')
    parser.add_argument(
        '--results', type=Path, help='compare a saved exporter result, using the same other options'
    )
    arg = parser.parse_args()
    runtime = arg.runtime or arg.emit or arg.results
    if arg.exporter and not (arg.runtime and arg.guide and arg.exporter.is_file()):
        parser.error('--exporter requires an existing adapter and --runtime with --guide.')
    if arg.guide and not runtime:
        parser.error('--guide needs --runtime, --emit or --results.')
    if sum(map(bool, [arg.runtime, arg.emit, arg.results])) > 1:
        parser.error('Choose one of --runtime, --emit and --results.')
    try:
        builtin = not arg.fixture and not arg.guide
        if arg.fixture:
            batches = [components(json.loads(arg.fixture.read_text(encoding='utf8')))]
        elif arg.guide:
            game, batches = catalog_fixtures(arg.guide)
        else:
            batches = [list(examples())]
        authored = sum(check(f) for batch in batches for f in batch)
        if not runtime:
            print('Evidence oracle passed', authored, 'cases across', len(batches[0]), 'fixtures.')
            print('This checked authored worlds only. Add --runtime to compare the app resolver.')
            return
        if arg.guide and not arg.fixture:
            verify_components(game, (f for batch in batches for f in batch))
        if builtin:
            batches[0] += random_fixtures(arg.random, arg.seed)
        fixtures = []
        for batch in batches:
            # A focused rerun should draw the same probes as the whole catalog.
            rng = random.Random(arg.seed)
            fixtures.extend(with_cases(f, 400 if not builtin or f.get('cases') else 60, rng, builtin)
                            for f in batch)
        payload = json.dumps({'fixtures': fixtures})
        if arg.emit:
            print(payload)
            return
        raw = (
            arg.results.read_text(encoding='utf8')
            if arg.results
            else run_exporter(payload, arg.guide, arg.exporter)
        )
        output = json.loads(raw)
        require(
            output.get('resolver') == 'resolveProgress' and len(output['fixtures']) == len(fixtures),
            'The export does not match these fixtures.',
        )
        total = sum(compare(f, r['cases']) for f, r in zip(fixtures, output['fixtures']))
        print(
            'App resolver matched',
            total,
            'cases across',
            len(fixtures),
            'components, including locks, witnesses and conflicts.',
            sum(len(f.get('creditSets', [])) * sum(not c['conflict'] for c in batch['cases'])
                for f, batch in zip(fixtures, output['fixtures'])), 'guaranteed totals tested.',
        )
    except (AssertionError, KeyError, OSError, ValueError, TypeError, AttributeError) as error:
        parser.exit(1, f'Evidence check failed. {error}\n')


if __name__ == '__main__':
    main()
