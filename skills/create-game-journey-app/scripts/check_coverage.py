#!/usr/bin/env python3
"""Compare a journey catalog to an independently researched coverage ledger.

The ledger is an input, never generated from the catalog under test. Run without
arguments for the small starter examples, or pass guide.json and coverage.json.
This structural guard cannot confirm real gameplay facts or prove logic soundness.
"""
from argparse import ArgumentParser
from collections import Counter
from copy import deepcopy
from datetime import date
import json
import math
from pathlib import Path
import re
from unicodedata import normalize


def require(condition, message):
    if not condition:
        raise ValueError(message)


def text(value):
    return isinstance(value, str) and bool(value.strip())


def explained(value):
    return text(value) and not re.fullmatch(r'(?:todo|tbd|fixme|\.{3}|…|\?+)[.:]?', value.strip(), re.I)


def only_fields(row, allowed, name):
    require(isinstance(row, dict), f'Expected a {name} object')
    unknown = set(row).difference(allowed.split())
    require(not unknown, f'Unknown {name} field {sorted(unknown)}')


def keyed(rows, name, field='id'):
    require(isinstance(rows, list), f'Expected a list of {name} records')
    result = {}
    for row in rows:
        require(isinstance(row, dict), f'Expected a {name} object')
        key = row.get(field)
        require(text(key) and key == key.strip() and key not in result, f'Bad or repeated {name} {key!r}')
        result[key] = row
    return result


def distinct(values, valid, label):
    require(isinstance(values, list) and all(text(v) for v in values), f'{label} needs a list of IDs')
    require(len(set(values)) == len(values), f'{label} lists the same ID twice')
    missing = set(values).difference(valid)
    require(not missing, f'{label} has unknown IDs {sorted(missing)}')


def verify_roster(guide, ledger, steps, awards):
    """Check identity and authority separately from the displayed totals."""
    roster = ledger['roster']
    only_fields(roster, 'source steps awards credits kind asOf platforms', 'roster')
    source = roster.get('source')
    require(text(source) and source in ledger['basis'], 'Missing basis for the roster')
    require(steps or awards, 'A complete roster needs at least one observable check')
    for name, rows in [('steps', steps), ('awards', awards)]:
        distinct(roster.get(name), rows, 'Expected roster ' + name)
        require(set(roster[name]) == set(rows), 'Unexpected ' + name + ' outside the roster')
    scope = guide.get('scope')
    require(isinstance(scope, dict) and scope.get('kind') in ('finite', 'bounded', 'partial')
            and text(scope.get('label')) and explained(scope.get('detail')), 'Invalid catalog scope')
    if scope['kind'] != 'finite':
        label = normalize('NFKC', scope['label']).strip()
        require(not re.fullmatch(r'everything|100\s*%|all\s+content', label, re.I),
                'Name the bounded goal honestly')
    if scope['kind'] == 'partial' or 'asOf' in scope:
        stamp = scope.get('asOf')
        require(text(stamp) and re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}', stamp), 'Invalid coverage date')
        try:
            date.fromisoformat(stamp)
        except ValueError as error:
            raise ValueError('Invalid coverage date') from error
    for field in ('kind', 'asOf'):
        if field in roster:
            require(field in scope and roster[field] == scope[field], f'Different roster scope {field}')

    platforms = keyed(guide.get('platforms', []), 'platform')
    rows = steps | awards
    step_only = {'accessCount', 'extra', 'manual', 'ranks', 'method', 'portable',
                 'world', 'worldSupport', 'counts', 'window', 'consequence',
                 'minutes', 'spend', 'payout', 'upgrade'}
    for key, row in rows.items():
        require(text(row.get('title')), f'Empty title on {key}')
        if key in awards:
            bindings = row.get('adapt', {})
            require(isinstance(bindings, dict), f'Invalid award binding on {key}')
            invalid = step_only & (row.keys() | bindings.keys())
            require(not invalid, f'Step-only field {sorted(invalid)} on award {key}')
        if 'platforms' in row:
            distinct(row['platforms'], platforms, f'Platform restriction on {key}')
            require(row['platforms'], f'Empty platform restriction on {key}')
    # Each list covers the static edition including shared records. A runtime
    # hold, branch or temporary setting never erases its identity here.
    if 'platforms' in roster:
        expected = roster['platforms']
        require(isinstance(expected, dict) and set(expected) == set(platforms), 'Different platform rosters')
        for name, members in expected.items():
            distinct(members, rows, f'Platform roster {name}')
            applicable = {key for key, row in rows.items() if 'platforms' not in row or name in row['platforms']}
            require(set(members) == applicable, f'Platform membership changed for {name}')


def verify_prices(steps, declared):
    """Every ranked price leads to a known item or an explicit currency."""
    ranked = {k: row['ranks'] for k, row in steps.items() if row.get('ranks') is not None}
    if declared is None and not ranked:
        return
    only_fields(declared, 'ranked prices units', 'recipe ledger')
    require(type(declared.get('ranked')) is int and declared['ranked'] == len(ranked), 'Ranked item count changed')
    require(type(declared.get('prices')) is int and declared['prices'] >= 0, 'Expected an integer price count')
    units = declared['units']
    require(isinstance(units, list) and all(text(k) and k not in steps for k in units)
            and len(units) == len(set(units)),
            'List currencies separately from tracked items')
    prices = 0
    for key, row in ranked.items():
        breakdown = row['recipes']
        levels = {}
        require(type(row.get('base')) in (int, float) and math.isfinite(row['base'])
                and isinstance(row.get('costs'), list) and isinstance(breakdown, dict),
                f'Bad rank specification on {key}')
        for n, label in row['costs']:
            require(type(n) in (int, float) and math.isfinite(n) and n >= row['base']
                    and (not levels or next(reversed(levels)) < n) and text(label),
                    f'Invalid price order on {key}')
            # JSON 2.0 indexes "2" in the finite app. Other adapters may
            # preserve the decimal spelling of a rank in their recipe keys.
            price = str(n)
            if price not in breakdown and isinstance(n, float) and n.is_integer():
                price = str(int(n))
            levels[n] = price
            ingredients = breakdown.get(price)
            require(isinstance(ingredients, list) and ingredients, f'Missing ingredients on {key} rank {n}')
            ids = set()
            for name, amount in ingredients:
                require((name in steps or name in units) and key != name and name not in ids,
                        f'Unknown or duplicate ingredient on {key} rank {n}')
                require(type(amount) in (int, float) and math.isfinite(amount) and amount > 0,
                        f'Bad amount on {key} rank {n}')
                ids.add(name)
            prices += 1
        require(levels and set(breakdown) == set(levels.values()), f'Price rows differ on {key}')
        for item, level in row.get('requires', {}).items():
            require(item in steps and type(level) in (int, float) and level in levels
                    and any(k == item for k, _ in breakdown[levels[level]]),
                    f'Ingredient proof lacks a matching price on {key}')
        for link in ('previous', 'upgrade'):
            if link in row:
                other = row[link]
                inverse = 'previous' if link == 'upgrade' else 'upgrade'
                require(other != key and other in ranked and ranked[other].get(inverse) == key,
                        f'Unpaired tier link on {key}')
    require(prices == declared['prices'], f'Expected {declared["prices"]} prices, found {prices}')


def visit_ranks(key, w, schedule, basis, default, facts):
    """The guide's display order need not be a timeline for every branch."""
    if key not in schedule:
        return default
    row = schedule[key]
    require(isinstance(row, dict) and set(row) == {'source', 'events'}
            and isinstance(row['source'], str) and basis.get(row['source'], '').strip(),
            f'Missing independent visit schedule on {key}')
    groups = row['events']
    require(isinstance(groups, list) and len(groups) > 1 and groups[0] == [key]
            and groups[-1] == [w['until']] and all(isinstance(g, list) and g for g in groups),
            f'Invalid first opportunity or last exit on {key}')
    events = [name for g in groups for name in g]
    require(all(isinstance(name, str) for name in events), f'Invalid event ID on {key}')
    distinct(events, facts, f'Visit schedule on {key}')
    expected = {key, w['until'], *w.get('passes', {})}
    if 'pause' in w:
        expected.update([w['pause']['from'], w['pause']['until']])
    for signs in w.get('reached', {}).values():
        expected.update(signs)
    require(set(events) == expected, f'Incomplete or unrelated visit schedule on {key}')
    return {name: i for i, group in enumerate(groups) for name in group}


def verify_deadlines(steps, facts, exclusive, expected, basis):
    """A schedule is a separate contract. It never supplies completion evidence."""
    timed = {key: s['window'] for key, s in steps.items() if s.get('window')}
    decisions = [key for key, step in steps.items() if step.get('consequence')]
    if not (timed or decisions or exclusive or expected):
        return
    require(isinstance(expected, dict) and type(expected.get('total')) is int
            and expected['total'] == len(timed), 'Wrong or missing opportunity count')
    display = {key: i for i, key in enumerate(steps)}
    schedule = expected.get('visitSchedule', {})
    require(isinstance(schedule, dict) and set(schedule) <= set(timed),
            'Visit schedule for an unknown opportunity')
    for key in decisions:
        change = steps[key]['consequence']
        require(all(change.get(k, '').strip() for k in ('title', 'cue', 'action', 'effect')),
                f'Explain the decision, point of commitment and safe next action on {key}')
    distinct(expected.get('consequences', []), steps, 'Decision list')
    require(set(expected.get('consequences', [])) == set(decisions), 'Decision list changed')
    for key, end in expected.get('deadlines', {}).items():
        require(key in timed and end == timed[key]['until'], f'Wrong final deadline on {key}')
    for groups in (exclusive, expected.get('exclusive', [])):
        require(isinstance(groups, list), 'Expected a list of exclusive groups')
        for group in groups:
            distinct(group, facts, 'Exclusive choices')
            require(len(group) > 1, 'Incomplete exclusive choice')
    require(sorted(sorted(g) for g in exclusive) == sorted(sorted(g) for g in expected.get('exclusive', [])),
            'Exclusive choices changed')
    sets = {kind: {} for kind in ('stops', 'verify', 'returns', 'pauses', 'affects', 'reached')}
    for key, w in timed.items():
        end = w['until']
        order = visit_ranks(key, w, schedule, basis, display, facts)
        require(end in steps and order[key] < order[end], f'{key} must open before {end}')
        require(w.get('priority', 'optional') in ('critical', 'optional'), f'Unknown priority on {key}')
        require(type(w.get('advisory', False)) is bool, f'Invalid timing hint on {key}')
        require(w.get('type', '').strip(), f'Name the type of risk on {key}')
        if w.get('priority') == 'critical':
            require(not w.get('advisory') and w.get('impact', '').strip()
                    and w.get('when', '').strip(), f'Unexplained critical event on {key}')
        step = steps[key]
        gates = {step.get('after'), *step.get('access', []), *step.get('before', [])}
        require(end not in gates, f'{key} requires its own cutoff {end}')
        for kind in ('stops', 'verify'):
            groups = []
            for entry in w.get(kind, []):
                group = entry['all']
                distinct(group, facts, f'{kind} on {key}')
                require(group and key not in group and end not in group and entry.get('label', '').strip(),
                        f'Empty, duplicate or self-referential trigger on {key}')
                require(not set(group).issubset(gates), f'{key} requires a closed window')
                require(not any(len(set(group).intersection(g)) > 1 for g in exclusive),
                        f'Trigger needs mutually exclusive facts on {key}')
                require(not any(set(group) <= set(g) or set(g) <= set(group) for g in groups),
                        f'Redundant condition on {key}')
                groups.append(group)
            if groups:
                sets[kind][key] = groups
        if w.get('subject'):
            require([w['subject']] in sets['stops'].get(key, []) and w['subject'] in steps,
                    f'Unlinked choice on {key}')
        require('passes' in w or 'visitOrder' not in w, f'Unlabelled visits on {key}')
        visits = [end]
        if 'passes' in w:
            labels = w['passes']
            visits = w.get('visitOrder', list(labels))
            distinct(visits, steps, f'Visit order on {key}')
            require(len(visits) > 1 and set(visits) == set(labels) and visits[-1] == end
                    and all(order[a] < order[b] for a, b in zip([key, *visits[:-1]], visits)),
                    f'Unordered or incomplete returns on {key}')
            # JavaScript moves array-index object keys ahead of other keys.
            # Require the explicit sequence for these even if one order works.
            if any(k.isascii() and k.isdecimal() and len(k) <= 10
                   and k == str(int(k)) and int(k) < 4294967295 for k in labels):
                require('visitOrder' in w, f'Declare visitOrder for numeric exits on {key}')
            sets['returns'][key] = visits
        if 'reached' in w:
            witnesses = w['reached']
            exits = visits
            require(isinstance(witnesses, dict) and witnesses and set(witnesses) <= set(exits),
                    f'No matching departure on {key}')
            for event, ids in witnesses.items():
                distinct(ids, facts, 'Early departure evidence on ' + key)
                require(all(i in order for i in ids), f'Supply a visit schedule for departure evidence on {key}')
                index = exits.index(event)
                start = exits[index - 1] if index else key
                require(ids and not set(ids).intersection(gates)
                        and all(order[start] < order[i] < order[event] for i in ids),
                        f'Invalid early departure on {key}')
            sets['reached'][key] = witnesses
        if 'pause' in w:
            pause = w['pause']
            start, resume = pause['from'], pause['until']
            require(start in steps and resume in steps and order[start] < order[resume] < order[end]
                    and pause.get('reason', '').strip(), f'Invalid temporary pause on {key}')
            sets['pauses'][key] = [start, resume]
        if w.get('affects'):
            distinct(w['affects'], facts, 'Impacts of ' + key)
            require(key not in w['affects'], f'{key} is its own downstream consequence')
            sets['affects'][key] = w['affects']
    for kind, groups in sets.items():
        declared = expected.get(kind, {})
        require(isinstance(declared, dict), f'Expected a map of {kind}')
        if kind in ('stops', 'verify'):
            def canonical(rows):
                ordered = {}
                for k, alternatives in rows.items():
                    require(isinstance(alternatives, list), f'Expected trigger list for {kind} on {k}')
                    for group in alternatives:
                        distinct(group, facts, f'{kind} on {k}')
                    ordered[k] = sorted(sorted(group) for group in alternatives)
                return ordered
            groups, declared = canonical(groups), canonical(declared)
        elif kind in ('affects', 'reached'):
            # The order of independent witnesses or affected goals has no
            # effect. Preserve order for the visits and pause endpoints.
            def unordered(rows):
                canonical = {}
                for k, value in rows.items():
                    by_exit = value if kind == 'reached' else {k: value}
                    require(isinstance(by_exit, dict), f'Expected departure map on {k}')
                    canonical[k] = {}
                    for event, ids in by_exit.items():
                        distinct(ids, facts, f'{kind} on {k}')
                        canonical[k][event] = set(ids)
                return canonical
            groups, declared = unordered(groups), unordered(declared)
        require(groups == declared, f'Unreviewed change to {kind}')
    for kind, matches in [('critical', lambda w: w.get('priority') == 'critical'),
                          ('advisory', lambda w: w.get('advisory'))]:
        distinct(expected.get(kind, []), timed, kind + ' risk list')
        require(sorted(expected.get(kind, [])) == sorted(k for k, w in timed.items() if matches(w)),
                f'Wrong {kind} risk list')


def verify(guide, ledger):
    require(isinstance(guide, dict) and isinstance(ledger, dict), 'Expected a catalog and coverage object')
    require(explained(ledger.get('scope')), 'Name the game, edition and playthrough scope')
    basis = ledger.get('basis')
    require(isinstance(basis, dict) and basis and all(text(k) and explained(v) for k, v in basis.items()),
            'Supply named, non-placeholder sources in basis')
    require(not ('awards' in guide and 'trophies' in guide), 'Ambiguous award lists')
    steps = keyed(guide['steps'], 'step')
    awards = keyed(guide.get('awards', guide.get('trophies', [])), 'award')
    require(not set(awards).intersection(steps), 'An award reuses a step ID')
    facts = set(steps).union(awards)
    order = {key: i for i, key in enumerate(steps)}
    verify_prices(steps, ledger.get('recipes'))
    groups = keyed(guide.get('discoveryGroups', []), 'family', 'key')
    families = ledger.get('families', [])
    require(isinstance(families, list), 'Expected a list of families')
    roster = ledger.get('roster')
    # A puzzle, a training plan or a finite goal in an endless game may
    # have no collection families. Still verify every intended check.
    if 'roster' in ledger:
        # Complete rosters must account for every exit. Legacy family audits
        # can only establish the particular windows named in their ledgers.
        only_fields(ledger, 'scope basis roster noFamilies families anchors chains illustrated goals '
                    'opportunities repeatViews recipes deadlines limits world metadata', 'coverage')
        verify_roster(guide, ledger, steps, awards)
        require(type(ledger.get('illustrated', False)) is bool, 'Expected a boolean illustrated flag')
        require(isinstance(ledger.get('limits', []), list) and all(explained(v) for v in ledger.get('limits', [])),
                'Describe each coverage limit')
        for field in ('goals', 'anchors', 'opportunities', 'repeatViews'):
            require(isinstance(ledger.get(field, {}), dict), f'Expected a map of {field}')
        require(isinstance(ledger.get('chains', []), list), 'Expected a list of route chains')
        risks = ledger.get('deadlines', {})
        only_fields(risks, 'total deadlines consequences critical advisory exclusive stops verify '
                    'returns reached pauses affects visitSchedule', 'deadline')
        exits = risks.get('deadlines', {})
        require(isinstance(exits, dict), 'Map final exits to their event IDs')
        missing = {key for key, row in steps.items() if row.get('window')}
        missing.difference_update(exits)
        # Independently listed reward sites carry their own checked exit below.
        missing.difference_update(ledger.get('opportunities', {}))
        require(not missing, f'Missing final exit for {sorted(missing)}')
        goals = keyed(guide.get('goals', []), 'goal')
        expected_goals = ledger.get('goals', {})
        require(set(goals) == set(expected_goals), 'Different finish lines')
        scoped = {key for key, row in (steps | awards).items() if row.get('platforms') or row.get('outside')
                  or (isinstance(row.get('adapt'), dict) and 'outside' in row['adapt'])}
        for key, goal in goals.items():
            actual = goal['targets']
            distinct(actual, facts, 'Goal ' + key)
            goal_spec = expected_goals[key]
            only_fields(goal_spec, 'targets minimum perPath', 'goal roster')
            for entry in (goal, goal_spec):
                if 'minimum' in entry:
                    threshold = entry['minimum']
                    require(type(threshold) is int and 1 <= threshold <= len(actual),
                            'Integer minimum in range required on ' + key)
                require(type(entry.get('perPath', False)) is bool, 'Boolean perPath required on ' + key)
            distinct(goal_spec['targets'], facts, 'Goal roster ' + key)
            # An omitted minimum means all active members. It equals a fixed
            # number only when a smaller edition or branch cannot change it.
            dynamic = scoped.intersection(actual) or (goal.get('perPath') and guide.get('exclusive'))
            default = None if dynamic else len(actual)
            require(actual and set(actual) == set(goal_spec['targets'])
                    and goal.get('minimum', default) == goal_spec.get('minimum', default)
                    and goal.get('perPath', False) is goal_spec.get('perPath', False), 'Goal changed: ' + key)
        if groups:
            require('noFamilies' not in ledger, 'Cannot declare noFamilies for a catalog with collections')
        else:
            require(explained(ledger.get('noFamilies')), 'Explain why this scope has no collections')
    require(bool(groups) == bool(families) and (groups or roster),
            'Supply researched checklist families or a sourced complete roster')
    expected = set()
    covered = set(steps) if roster else set()
    for section in families:
        if roster:
            only_fields(section, 'source mode sizes', 'family ledger')
        source = section['source']
        require(text(source) and source in basis, f'Missing basis for {source}')
        require(text(section.get('mode')) and isinstance(section.get('sizes'), dict) and section['sizes'],
                'Name each family mode and its sizes')
        for key, total in section['sizes'].items():
            require(key not in expected and key in groups, f'Repeated or missing family {key}')
            expected.add(key)
            group = groups[key]
            require(group['mode'] == section['mode'], f'{key} moved outside {section["mode"]}')
            members = group['ids']
            distinct(members, steps, key)
            require(type(total) is int and total > 0 and len(members) == total,
                    f'{key} expected {total} distinct IDs, found {len(members)}')
            covered.update(members)
    require(set(groups) == expected, f'Families without a declared scope {sorted(set(groups) - expected)}')
    for key, sentinels in ledger.get('anchors', {}).items():
        require(key in groups and sentinels, 'Empty or unknown family anchors for ' + key)
        distinct(sentinels, groups[key]['ids'], 'Required members of ' + key)
    for chain in ledger.get('chains', []):
        distinct(chain, steps, 'Route chain')
        require(len(chain) > 1 and sorted(chain, key=order.get) == chain, f'Incorrect route order {chain}')

    counts = Counter()
    members = {}
    windows = 0
    for key, s in steps.items():
        require(text(s.get('title')) and text(s.get('description')), f'Empty guide for {key}')
        if roster:
            require(all(type(s.get(field, False)) is bool for field in ('world', 'worldSupport', 'extra')),
                    f'Invalid credit or grouping flag on {key}')
            named = s.get('counts', {})
            require(isinstance(named, dict) and 'world' not in named and all(
                text(k) and (text(v) or v is True or (type(v) in (int, float) and v == 1)) for k, v in named.items()
            ), f'Invalid native counter on {key}. Use world: true for the world checklist.')
        if s.get('extra'):
            require(key in covered, f'Unlisted additional find {key}')
            # Older collection-only ledgers use extra specifically for uncounted
            # entries. A catalog with an independent roster verifies each ID below.
            if not roster:
                require(not (s.get('world') or s.get('counts')), f'Extra find leaked into game counters {key}')
        credits = list(s.get('counts', {}))
        if s.get('world'):
            credits.append('world')
        require(len(credits) == len(set(credits)), f'Duplicate credit on {key}')
        counts.update(credits)
        for counter in credits:
            members.setdefault(counter, set()).add(key)
        for field in ('replay', 'related', 'after'):
            if s.get(field):
                require(s[field] in steps and key != s[field], f'Bad {field} link on {key}')
        for field in ('access', 'accessAny', 'before', 'grants', 'checklist', 'options'):
            domain = facts if field in ('before', 'access', 'accessAny') else steps
            distinct(s.get(field, []), domain, f'{field} on {key}')
        if 'accessCount' in s:
            access = s['accessCount']
            require(isinstance(access, dict), f'Invalid accessCount on {key}')
            choices = access.get('from', [])
            distinct(choices, facts - {key}, f'accessCount on {key}')
            minimum = access.get('minimum')
            require(type(minimum) is int and 1 <= minimum <= len(choices), f'Invalid accessCount on {key}')
        if s.get('counter'):
            counter = s['counter']
            require(type(counter['goal']) is int and counter['goal'] > 0, f'Invalid goal on {key}')
            distinct(counter.get('sources', []), steps, f'Counter evidence on {key}')
        if s.get('window'):
            windows += 1
            w = s['window']
            end = w['until']
            require(end in steps and key != end, f'Unknown or self-referential exit on {key}')
            require(w['landmark'].strip() and w['recovery'].strip(), f'Missing cutoff or recovery on {key}')
            if 'passes' in w:
                visits = w['passes']
                require(end in visits and all(k in steps and k != key and label.strip()
                        for k, label in visits.items()), f'Invalid return windows on {key}')
        if s.get('method'):
            method = s['method']
            site = steps[method['site']]
            require(method['site'] != key and site.get('window') and key in site.get('grants', []),
                    f'Alternate method for {key} lacks its own source visit')
            require(method['after'] in steps and method['after'] != key
                    and method['place'].strip() and method['detail'].strip(),
                    f'Incomplete alternate method on {key}')
        if ledger.get('illustrated'):
            require(s.get('media') and s['source'].startswith('https://'), f'Missing image or citation for {key}')

    verify_deadlines(steps, facts, guide.get('exclusive', []), ledger.get('deadlines'), basis)
    for key, spec in ledger.get('repeatViews', {}).items():
        if roster:
            only_fields(spec, 'counter also', 'repeat view')
            require(key in groups and text(spec.get('counter')) and spec['counter'] in ledger.get('world', {}),
                    f'Unknown replay view or counter for {key}')
        expected_sites = {k for k, row in steps.items() if spec['counter'] in row.get('counts', {})}
        distinct(spec.get('also', []), steps, 'Extra replay sites')
        expected_sites.update(spec.get('also', []))
        repeats = groups[key]['ids']
        originals = [steps[k]['replay'] for k in repeats]
        distinct(originals, steps, 'Replay links on ' + key)
        require(set(originals) == expected_sites, f'Wrong replay roster on {key}')
        require(not expected_sites.intersection(repeats), f'Reused original actions on {key}')
    for key, expected_site in ledger.get('opportunities', {}).items():
        if roster:
            only_fields(expected_site, 'until grants', 'opportunity')
            distinct(expected_site.get('grants', []), steps, f'Expected grants on {key}')
            require(key in steps and steps[key].get('window'), f'Unknown opportunity {key}')
        s = steps[key]
        require(s.get('window', {}).get('until') == expected_site['until'], f'Incorrect last visit for {key}')
        require(sorted(expected_site.get('grants', [])) == sorted(s.get('grants', [])),
                f'Incorrect list of guaranteed rewards for {key}')
        for reward in expected_site.get('grants', []):
            require(steps[reward].get('method', {}).get('site') == key,
                    f'Missing independent recovery for {reward}')
    world = ledger.get('world', {})
    require(isinstance(world, dict) and all(text(k) and type(n) is int and n >= 0 for k, n in world.items()),
            'Integer counter totals required')
    if roster is not None:
        declared = roster.get('credits', {})
        require(isinstance(declared, dict) and set(declared) == set(world) and set(members) <= set(declared),
                'Different counter rosters')
        for name, ids in declared.items():
            distinct(ids, steps, 'Counter roster ' + name)
            require(set(ids) == members.get(name, set()), 'Credit membership changed for ' + name)
            counts.setdefault(name, 0)
    require(dict(counts) == world, f'In-game totals changed {dict(counts)}')

    def total(n, name, plural=None):
        return f'{n} {name if n == 1 else plural or name + "s"}'

    return ', '.join((total(len(steps), 'step'), total(len(awards), 'award'),
                      total(len(groups), 'family', 'families'), total(windows, 'window'),
                      total(sum(counts.values()), 'counter credit')))


def load(path):
    def no_duplicates(pairs):
        obj = {}
        for key, value in pairs:
            require(key not in obj, f'Repeated JSON key {key}')
            obj[key] = value
        return obj
    def finite(value):
        number = float(value)
        require(math.isfinite(number), 'Use a finite number or explicit unknown instead of ' + value)
        return number

    return json.loads(path.read_text(encoding='utf-8'), object_pairs_hook=no_duplicates,
                      parse_float=finite, parse_constant=finite)


def self_test(guide, ledger):
    cases = 0

    def reject(change):
        nonlocal cases
        cases += 1
        copy = deepcopy(guide)
        change(copy)
        try:
            verify(copy, ledger)
        except ValueError:
            return
        raise ValueError('A damaged demo catalog passed the audit')
    reject(lambda g: g['discoveryGroups'].pop())
    reject(lambda g: g['discoveryGroups'][1]['ids'].pop())
    reject(lambda g: g['discoveryGroups'][1]['ids'].__setitem__(0, 'north'))
    reject(lambda g: g['discoveryGroups'][1]['ids'].__setitem__(0, 'compass'))
    reject(lambda g: g['steps'][1].update(world=True))
    reject(lambda g: g['steps'][1]['window'].update(until='start'))
    reject(lambda g: g['steps'][2].pop('method'))
    reject(lambda g: g['steps'][2]['method'].update(after='compass'))
    reject(lambda g: g['steps'][1].update(grants=[]))
    reject(lambda g: g['steps'].reverse())
    reject(lambda g: g['steps'][2]['ranks']['recipes']['2'][0].__setitem__(0, 'unknown'))
    reject(lambda g: g['steps'][2]['ranks']['recipes']['2'][0].__setitem__(1, 0))
    reject(lambda g: g['steps'][2]['ranks']['recipes'].clear())
    reject(lambda g: g['steps'][2]['ranks'].update(requires={'north': 2}))
    numeric = deepcopy(guide)
    numeric['steps'][2]['ranks']['costs'][0][0] = 2.0
    verify(numeric, ledger)

    def event(g, key='delivery'):
        return next(s for s in g['steps'] if s['id'] == key)

    reject(lambda g: event(g)['window'].pop('stops'))
    reject(lambda g: event(g)['window']['stops'][1].update(all=[]))
    reject(lambda g: event(g)['window']['stops'][0].update(all=['delivery']))
    reject(lambda g: event(g)['window']['stops'][0].update(all=['summit']))
    reject(lambda g: event(g)['window']['stops'][1].update(all=['unknown']))
    reject(lambda g: event(g)['window']['stops'][1].update(label=' '))
    reject(lambda g: event(g)['window']['stops'][1].update(all=['pass']))
    reject(lambda g: event(g)['window']['stops'][1].update(all=['trade','north']))
    reject(lambda g: event(g)['window']['verify'].clear())
    reject(lambda g: event(g)['window'].update(impact=''))
    reject(lambda g: event(g)['window'].update(priority='optional'))
    reject(lambda g: event(g)['window'].update(advisory=True))
    reject(lambda g: event(g, 'lookout')['window']['pause'].update(until='start'))
    reject(lambda g: event(g, 'lookout')['window'].update(reached={'pass': ['pass']}))
    reject(lambda g: event(g, 'lookout')['window'].update(reached={'east': ['west']}))
    reject(lambda g: event(g, 'lookout')['window'].update(reached={'pass': ['unknown']}))
    reject(lambda g: event(g, 'lookout')['window'].update(reached={'summit': []}))
    reject(lambda g: event(g, 'lookout')['window'].update(reached={'summit': ['east']}))
    reject(lambda g: event(g, 'lookout')['window']['passes'].pop('pass'))
    reject(lambda g: event(g, 'lookout')['window']['passes'].pop('summit'))
    reject(lambda g: event(g, 'trade')['consequence'].update(action=' '))
    reject(lambda g: event(g, 'courier')['window']['affects'].pop())
    reject(lambda g: event(g, 'signal')['window'].update(until='delivery'))
    reject(lambda g: g['exclusive'].clear())
    return cases + test_rosters()


def test_rosters():
    """Same totals can hide a different edition, counter, category or award."""
    game = {
        'scope': {'kind': 'partial', 'label': '印', 'detail': '公開分のみ', 'asOf': '2024-02-29'},
        'platforms': [{'id': name} for name in ('旧', '新', '紙')],
        'steps': [],
        'awards': [{'id': '印:1', 'title': '印', 'platforms': ['旧']},
                   {'id': '印:2', 'title': '印', 'platforms': ['新']}],
    }
    coverage = {
        'scope': 'Published scorecards in the archive',
        'basis': {'記録': 'Dated register of printed results.'},
        'roster': {'source': '記録', 'steps': [], 'awards': ['印:2', '印:1'], 'kind': 'partial',
                   'asOf': '2024-02-29', 'platforms': {'旧': ['印:1'], '新': ['印:2'], '紙': []}},
        'noFamilies': 'The archive lists outcomes only.',
    }
    verify(game, coverage)
    cases = 0

    def reject(change):
        nonlocal cases
        g, c = deepcopy(game), deepcopy(coverage)
        change(g, c)
        try:
            verify(g, c)
        except ValueError:
            cases += 1
            return
        raise ValueError(f'A damaged roster passed case {cases + 1}')

    def swap(g, _):
        a, b = g['awards']
        a['platforms'], b['platforms'] = b['platforms'], a['platforms']

    reject(swap)
    reject(lambda g, c: c['roster']['platforms'].pop('紙'))
    reject(lambda g, c: c['roster']['platforms'].update(紙=['印:1']))
    reject(lambda g, c: c['roster']['platforms']['新'].append('印:2'))
    reject(lambda g, c: g['scope'].update(kind='finite'))
    reject(lambda g, c: g['scope'].update(label='１００％'))
    reject(lambda g, c: c['roster'].update(asOf='2024-02-28'))
    reject(lambda g, c: g['awards'][0].update(title=' '))
    for field in ('ranks', 'method', 'portable', 'manual', 'extra', 'minutes', 'accessCount', 'spend',
                  'payout', 'upgrade', 'world', 'worldSupport', 'counts', 'window', 'consequence'):
        reject(lambda g, c: g['awards'][0].update({field: True}))
        reject(lambda g, c: g['awards'][0].update(adapt={field: {'by': 'variant'}}))
    reject(lambda g, c: g['awards'][0].update(adapt=[]))
    reject(lambda g, c: c['basis'].update(記録='TBD'))
    reject(lambda g, c: c.update(noFamilies='...'))
    reject(lambda g, c: c['roster'].update(source=' '))
    reject(lambda g, c: (g.update(awards=[]), c['roster'].update(awards=[], platforms={'旧': [], '新': [], '紙': []})))

    # A zero on a real counter needs an explicitly empty reference list.
    # The three editions all include the two new, independent actions.
    game.update(steps=[{'id': 'award:0', 'title': '印', 'description': 'Press the seal.', 'world': True},
                       {'id': '0', 'title': '印', 'description': 'Read the stamp.'}])
    coverage['roster'].update(steps=['0', 'award:0'], credits={'world': ['award:0'], 'silver': []})
    for ids in coverage['roster']['platforms'].values():
        ids.extend(['0', 'award:0'])
    coverage.update(world={'world': 1, 'silver': 0})
    game['goals'] = [{'id': 'read', 'targets': ['0']}]
    coverage['goals'] = {'read': {'targets': ['0'], 'minimum': 1}}
    verify(game, coverage)
    reject(lambda g, c: g['steps'][1].update(outside=True))
    reject(lambda g, c: g['steps'][1].update(adapt={'outside': {'by': 'hidden'}}))
    reject(lambda g, c: c['goals']['read'].update(minimum=True))
    reject(lambda g, c: c['goals']['read'].update(perPath=True))
    reject(lambda g, c: (g['goals'][0].update(targets=['印:1']), c['goals']['read'].update(targets=['印:1'])))
    reject(lambda g, c: c['world'].update(silver=False))
    reject(lambda g, c: c['roster']['credits'].pop('silver'))
    reject(lambda g, c: c['roster']['credits'].update(world=['0']))
    reject(lambda g, c: g['steps'][0].update(world='false'))
    reject(lambda g, c: g['steps'][0].update(world=False, counts={'world': 1}))
    reject(lambda g, c: c.update(recipes={'ranked': False, 'prices': False, 'units': []}))
    reject(lambda g, c: c.update(recipes={'ranked': 0, 'prices': 0, 'units': [], 'cost': 0}))
    reject(lambda g, c: c['roster']['platforms']['新'].remove('0'))
    game.update(discoveryGroups=[{'key': '印', 'mode': '紙', 'ids': ['0']}])
    coverage.pop('noFamilies')
    coverage.update(families=[{'source': '記録', 'mode': '紙', 'sizes': {'印': 1}}], anchors={'印': ['0']})
    verify(game, coverage)
    reject(lambda g, c: c['families'][0].update(memebers=['0']))
    reject(lambda g, c: c.update(noFamilies='None found.'))
    reject(lambda g, c: g['discoveryGroups'][0].update(ids=['award:0']))
    game['exclusive'] = [['印:1', '印:2']]
    game['steps'][0]['window'] = {
        'type': 'visit', 'until': '0', 'landmark': 'Gate', 'recovery': 'Next round.',
        'reached': {'0': ['印:1', '印:2']},
    }
    coverage['deadlines'] = {
        'total': 1, 'exclusive': [['印:2', '印:1']], 'deadlines': {'award:0': '0'},
        'reached': {'award:0': {'0': ['印:2', '印:1']}},
        'visitSchedule': {'award:0': {'source': '記録', 'events': [['award:0'], ['印:1', '印:2'], ['0']]}},
    }
    verify(game, coverage)
    reject(lambda g, c: c['deadlines'].pop('visitSchedule'))
    reject(lambda g, c: c['deadlines']['reached']['award:0'].update({'0': ['印:1', '印:1']}))
    reject(lambda g, c: c['deadlines'].update(exclusive=[{'印:1': True, '印:2': True}]))
    return cases


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('guide', type=Path, nargs='?')
    parser.add_argument('coverage', type=Path, nargs='?')
    args = parser.parse_args()
    if bool(args.guide) != bool(args.coverage):
        parser.error('Supply both the catalog and the independent coverage ledger.')
    root = Path(__file__).resolve().parents[1]
    bundled = Path(__file__).parent.name == 'scripts'
    catalog = root / 'assets' / 'local' / 'data' if bundled else root / 'data'
    try:
        data = load(args.guide or catalog / 'guide.json')
        expected = load(args.coverage or catalog / 'coverage.json')
        summary = verify(data, expected)
        if not args.guide and bundled:
            print(f'Rejected {self_test(data, expected)} damaged starter catalogs.')
    except (KeyError, ValueError, TypeError, OSError, AttributeError, OverflowError) as exc:
        parser.error(f'Coverage check failed. {exc}')
    print('Coverage passed.', summary)


if __name__ == '__main__':
    main()
