#!/usr/bin/env python3
"""Check a standalone skill offline. Only --browser builds disposable Docker projects."""
import argparse
import json
import os
import re
import runpy
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[1]
PACKS = ('tiles', 'league', 'registry', 'lanterns', 'signal', 'switchboard', 'passport', 'ferry',
         'ink', 'broadcast', 'kestrel', 'pulse', 'loom', 'glyphs', 'press')
CATALOGS = (*PACKS, 'longlist')
BROWSER_CASES = (*CATALOGS, 'calibration')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def local_links(base):
    for document in base.rglob('*.md'):
        text = document.read_text(encoding='utf-8')
        for link in re.findall(r'\[[^]\n]*\]\(([^)\n]+)\)', text):
            if link.startswith(('https://', 'http://')):
                continue
            path, _, anchor = link.partition('#')
            relative = Path(unquote(path))
            require(not relative.is_absolute(), f'Link must be relative in {document}: {link}')
            target = (document.parent / relative).resolve() if path else document
            require(base in target.parents and target.is_file(), f'Missing or external file: {link}')
            if anchor:
                headings = re.findall(r'^#+ +(.+)$', target.read_text(encoding='utf-8'), re.M)
                names = [re.sub(r'[^\w -]', '', h.lower()).replace(' ', '-') for h in headings]
                require(unquote(anchor) in names, f'Missing heading: {link}')
    for item in base.rglob('*'):
        require(not item.is_symlink(), f'Package real files instead of links: {item}')


def verify_explanations(scripts):
    from random import Random

    # A correct closure with invented or circular witnesses must fail, too.
    engine = runpy.run_path(str(scripts / 'check_evidence.py'))
    compare = engine['compare']
    base = {'checked': ['root'], 'observed': {}}
    fixture = {
        'facts': ['root', 'mid', 'next'],
        'cases': [base],
        'context': {'axes': {'phase': ['early', 'late']}},
        'rules': [
            {'target': 'mid', 'from': ['root']},
            {'target': 'next', 'from': ['mid']},
            {'target': 'mid', 'from': ['next']},
        ],
    }

    def row(source, **ctx):
        return {
            **base,
            'result': fixture['facts'],
            'locked': ['mid', 'next'],
            'conflict': False,
            'proofs': {
                'mid': {'sources': [source], 'context': ctx},
                'next': {'sources': ['mid'], 'context': {}},
            },
        }

    require(compare(fixture, [row('root')]) == 1, 'Valid proof rejected')
    # Private projections must still test the public cut. A single combined
    # world or two overlapping projections work. Disjoint IDs do not.
    verify = engine['verify_components']
    projected = {
        'steps': [{'id': k} for k in fixture['facts']],
        'facts': ['first', 'second'],
        'rules': [{'from': ['root'], 'target': 'first'}, {'from': ['first'], 'target': 'second'},
                  {'from': ['second', 'mid'], 'target': 'next'}],
    }
    verify(projected, [fixture])
    verify(projected, [{'facts': ['root', 'mid']}, {'facts': ['mid', 'next']}])
    try:
        verify(projected, [{'facts': ['root']}, {'facts': ['mid', 'next']}])
    except ValueError as exc:
        require('Disconnected evidence' in str(exc), 'Wrong reason for rejecting a disconnected projection')
    else:
        raise ValueError('Untested hidden bridge between separate projections')
    crossed = {'facts':['root'], 'context': {
        'axes': {'machine':['left', 'right'], 'mark':['light','dark'], 'hidden':['a','b']},
        'latent':['hidden'], 'exclude':[{'machine':'right','mark':'dark'}],
    }}
    expanded = engine['with_cases'](crossed, 400, None)
    observed = [case['observed'] for case in expanded['cases']]
    require({'machine':'right','mark':'dark'} in observed and not any('hidden' in row for row in observed),
            'Lost a forbidden combination or asked for an invisible condition')
    # A full assignment and a lone answer both miss the case where two
    # observations interact while a third remains unknown.
    binary = {axis: ['yes', 'no'] for axis in ('link', 'region', 'season')}
    trio = {'facts': ['root'], 'context': {'axes': binary}}
    probes = engine['with_cases'](trio, 400, None)['cases']
    require(len(probes) == 54 and len({tuple(sorted(p['observed'].items())) for p in probes}) == 27,
            'Missing a partial three-axis observation')
    # Sampling limits the Cartesian product. Every whole assignment,
    # singleton and empty history remains tested without any direct checks.
    near = {**trio, 'facts': ['a', 'b', 'c', 'd']}
    expanded = engine['with_cases'](near, 400, Random(1))['cases']
    original = [p for p in expanded if len(p['observed']) != 2]
    require(len(original) == 16 * 15 and len(expanded) == 400, 'Partial probes displaced exhaustive cases')
    axes = {str(i): ['yes', 'no'] for i in range(6)}
    many = {'facts': ['root'], 'context': {'axes': axes}}
    capped = engine['with_cases'](many, 60, Random(1))['cases']
    mandatory = [p for p in capped if not p['checked'] and len(p['observed']) in (0, 1, 6)]
    require(len(mandatory) == 77 and len(capped) <= 77 + 60, 'Lost mandatory probes or exceeded the sample')
    excessive = {**many, 'context': {'axes': {**axes, 'extra': ['yes', 'no']}}}
    try:
        engine['with_cases'](excessive, 60, Random(1))
    except ValueError as error:
        require('64 combined histories' in str(error), 'Wrong history limit')
    else:
        raise ValueError('Generated probes for an oversized history product')
    receipts = {**trio, 'facts': ['a', 'b', 'log', 'photo'], 'sequences': [
        {'events': ['a', 'b'], 'provenBy': ['log', 'photo'], 'context': {'link': 'yes'}},
    ]}
    samples = engine['with_cases'](receipts, 1, Random(1))['cases']
    for witness in ['log', 'photo']:
        for observation in [{}, {'link': 'yes'}]:
            require({'checked': [witness], 'observed': observation} in samples, 'Untested ordered receipt')
    squad = ['captain', 'a', 'b', 'c', 'd']
    roster = {'constraints': [{'when': 'captain', 'members': squad, 'min': 3, 'max': 3}]}
    sizes = {len(p['checked']) for p in engine['boundaries'](roster, set(squad), set())}
    require({2, 3, 4} <= sizes, 'Count the captain when probing both sides of a squad threshold')
    for key, change in {
        'condition typo': {'rules': [{'target': 'mid', 'from': ['root', 'next'], 'min': 1}]},
        'missing qualifier': {'constraints': [{'members': ['mid', 'next'], 'max': 1, 'unless': 'root'}]},
        'boolean threshold': {'rules': [{'target': 'mid', 'from': ['root'], 'minimum': True}]},
        'unknown observation': {'cases': [{**base, 'observed': {'phase': 'invalid'}, 'conflict': True}]},
        'rule member repeated': {'rules': [{'target': 'mid', 'from': ['root', 'root']}]},
        'case typo': {'cases': [{**base, 'musts': ['absent']}]},
        'conflict and reward': {'constraints': [{'members': ['root'], 'max': 0}],
                                'cases': [{**base, 'conflict': True, 'must': ['mid']}]},
        'boolean count': {'creditSets': [['root']], 'cases': [{**base, 'creditFloors': [True]}]},
        'private assertion': {'private': ['root']},
        'repeating a group': {'creditSets': [['root', 'mid'], ['mid', 'root']]},
        'missing outcome': {'cases': [{**base, 'unknown': ['bad-id']}]},
        'unknown hidden axis': {'context': {'latent': ['missing']}},
        'invisible observation': {'context': {'axes': {'phase': ['early', 'late']}, 'latent': ['phase']},
                                  'cases': [{**base, 'observed': {'phase': 'early'}}]},
        'distinguished member': {'exchangeable': ['root', 'mid']},
    }.items():
        try:
            engine['check']({**fixture, **change})
        except (ValueError, AssertionError):
            continue
        raise ValueError('Accepted invalid evidence fixture. ' + key)
    generated = engine['with_cases'](fixture, 400, None, True)
    tests = [(frozenset(c['checked']), frozenset(c['observed'].items())) for c in generated['cases']]
    require(len(set(tests)) == len(tests), 'Counted a repeated observation as a new test')
    groups = [frozenset(g) for g in generated['creditSets']]
    require(len(groups) == len(set(groups)), 'Counted a repeated credit set as a new test')
    repeats = {**fixture, 'cases': [{'checked': ['root', 'root'], 'must': ['next']}]}
    engine['check'](repeats)
    probes = [c['checked'] for c in engine['with_cases'](repeats, 400, None)['cases']]
    require(['root', 'root'] in probes and ['root'] in probes, 'Lost the repeated-receipt test')
    counts = {**fixture, 'creditSets': [['root', 'mid']]}
    for bad in ([], [1], [3], [True, True], [2.0]):
        try:
            compare(counts, [{**row('root'), 'creditFloors': bad}])
        except AssertionError as error:
            require('guaranteed counts' in str(error), 'Unexpected reason for rejecting counts')
            continue
        raise ValueError('Accepted wrong guaranteed counts')
    inferred = {**fixture, 'context': {
        **fixture['context'], 'latent': ['phase'], 'evidence': [{'from': ['root'], 'proves': {'phase': 'early'}}],
    }}
    try:
        compare({**fixture, 'private': ['mid']}, [row('root')])
    except AssertionError as error:
        require('Private' in str(error), 'Wrong reason for rejecting a leaked intermediate')
    else:
        raise ValueError('Accepted a private fact as a public check')
    repeated = row('root')
    repeated['proofs']['mid']['sources'].append('root')
    for model, bad in [(fixture, row('next')), (fixture, row('root', phase='early')), (fixture, row('unknown')),
                       (inferred, row('root', phase='early')), (fixture, repeated),
                       (fixture, {**row('root'), 'locked': ['mid', 'mid', 'next']})]:
        try:
            compare(model, [bad])
        except AssertionError:
            continue
        raise ValueError('Accepted an unsupported explanation')

    # A count representation must equal explicit enumeration on a small
    # population for every named subset, observation and credit question.
    tiles = ['a', 'b', 'c', 'd']
    roster = [*tiles, 'ticket', 'prize']
    small = {
        'facts': roster,
        'rules': [{'from': tiles, 'minimum': 3, 'target': 'prize'}],
        'constraints': [{'members': tiles, 'min': 2, 'max': 3, 'when': 'ticket'},
                        {'members': tiles, 'min': 3, 'when': 'prize', 'context': {'mode': 'live'}}],
        'context': {'axes': {'mode': ['live', 'old']}},
    }
    plain = engine['models'](small)
    groups = list(engine['subsets'](roster))
    for order in (tiles, list(reversed(tiles))):
        compact = engine['models']({**small, 'exchangeable': order})
        for receipts in groups:
            for at in ({}, {'mode': 'live'}, {'mode': 'old'}):
                evidence = receipts | engine['pairs'](at)
                expected = engine['oracle'](plain, evidence)
                require(engine['oracle'](compact, evidence) == expected, 'Wrong compressed identities')
                if expected is None:
                    continue
                require(engine['floors'](compact, evidence, groups) == engine['floors'](plain, evidence, groups),
                        'Wrong compressed credit subsets')
                for x in set(roster) - expected:
                    example = next(w for w in engine['compatible'](compact, evidence, {x}) if x not in w)
                    require(example in plain and example >= evidence, 'Invalid reconstructed counterexample')


def test_observations(scripts, work, execute):
    """Probe independently supplied thresholds and a hidden game condition."""
    question = work / 'question.json'
    guide = work / 'answers.json'
    run = [scripts / 'check_evidence.py', '--runtime', question, '--guide', guide]

    def check(data, game, error=None):
        question.write_text(json.dumps(data), encoding='utf-8')
        guide.write_text(json.dumps(game), encoding='utf-8')
        output = execute(run, error is None)
        if error:
            require(error in output, 'Unexpected evidence error: ' + output[-300:])

    facts = ['seal', 'north', 'south']
    rules = [{'from': ['seal'], 'target': slot, 'context': {'box': variant}}
             for slot, variant in zip(facts[1:], ['a', 'b'])]
    hidden = {
        'facts': facts, 'creditSets': [facts[1:]], 'rules': rules,
        'context': {'axes': {'box': ['a', 'b']}, 'latent': ['box']},
        'cases': [{'checked': ['seal'], 'result': ['seal'], 'creditFloors': [1]}],
    }
    sealed = {'steps': [{'id': k} for k in facts],
              'rules': [dict(r, reason='Each seal is minted by a different machine.') for r in rules],
              'context': {'axes': {'box': {'values': ['a', 'b']}}}}
    check(hidden, sealed)
    sealed['context']['axes']['box']['values'].append('c')
    check(hidden, sealed, 'history options')
    sealed['context']['axes']['box']['values'].pop()
    sealed['context']['axes']['box']['key'] = 'history:box'
    check(hidden, sealed, 'latent')

    for size, threshold in [(10, 8), (35, 30)]:
        names = ['square-' + str(i) for i in range(size)]
        rule = {'from': names, 'target': 'win', 'minimum': threshold}
        roster = [*names, 'win']
        expected = {'facts': roster, 'rules': [rule], 'cases': [{'checked': [], 'result': []}]}
        shipped = {'steps': [{'id': k} for k in roster],
                   'rules': [dict(rule, reason='Enough distinct squares.')]}
        if size == 35:
            bound = {'when': 'win', 'members': names, 'min': threshold}
            expected.update(exchangeable=names, constraints=[bound], creditSets=[names, names[:10]])
            expected['cases'].append({'checked': ['win'], 'result': ['win'], 'creditFloors': [30, 5]})
            shipped['constraints'] = [dict(bound, symmetric=True, reason='The win requires thirty squares.')]
        check(expected, shipped)
        # The premature win already proves a thirtieth unnamed square.
        early = 'Expected [29, 10], got [30, 10]' if size == 35 else 'Overclaimed'
        for shift, error in [(1, 'Missing'), (-1, early)]:
            shipped['rules'][0]['minimum'] = threshold + shift
            check(expected, shipped, error)


def replay_relabelled_ferry(pack, work, generator, execute, node):
    """A step shaped like an award, integer-like exits and a non-Latin ID."""
    # These five tokens refer only to facts in this fixture. Preserve all
    # descriptions, the opening priority tie and the real visit order.
    names = {'ticket': 'award:seat', 'board': '47', 'back': '逆:北', 'stamp': 'seal-2', 'close': '0'}

    def rename(value):
        if isinstance(value, dict):
            return {names.get(k, k): rename(v) for k, v in value.items()}
        if isinstance(value, list):
            return [rename(v) for v in value]
        return names.get(value, value)

    source = work / 'another index'
    source.mkdir()
    for file in pack.glob('*.json'):
        body = rename(json.loads(file.read_text(encoding='utf-8')))
        if file.name == 'guide.json':
            steps = {row['id']: row for row in body['steps']}
            order = ['notice', 'ticket', 'back', 'board', 'close', 'stamp']
            body['steps'] = [steps[rename(key)] for key in order]
        (source / file.name).write_text(json.dumps(body, ensure_ascii=False, sort_keys=True), encoding='utf-8')
    target = work / 'relabelled'
    execute([generator, target, '--slug', 'other-index', '--port', '4369', '--catalog', source])
    subprocess.run([node, 'ops/check-catalog.mjs', '--release'], cwd=target, check=True)
    execute([target / 'ops/check_evidence.py', '--runtime', target / 'data/evidence-sailing.json',
             '--guide', target / 'data/guide.json'])


def case_catalog(source, name, project):
    """Build the long register on demand, outside the read-only skill."""
    if name != 'longlist':
        return source / 'assets/cases' / name
    folder = project.with_name(project.name + ' catalog')
    folder.mkdir()

    def write(file, value):
        (folder / file).write_text(json.dumps(value, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')

    # The same two titles recur on every screen. The receipt and row number
    # distinguish the checks, including after jumping to the end of the list.
    count = 2800
    ids = [f'leaf-{n:04d}' for n in range(1, count + 1)]
    first, second, middle, last = ids[0], ids[1], ids[count // 2], ids[-1]
    write('guide.json', {
        'title': 'La feuille · 銅版紙',
        'scope': {'kind': 'finite', 'label': 'Full register',
                  'detail': f'File the entire numbered rack of {count} leaves, in any order.'},
        'steps': [
            {'id': key, 'title': 'Copper matrix' if n % 2 else 'Brass matrix',
             'description': f'Press the matching leaf {n:04d} flat, then file its signed receipt.',
             'safe': {'display': 'open', 'finish': f'本 {n:04d} · receipt {n:04d} in the rack.'}}
            for n, key in enumerate(ids, 1)
        ],
    })
    write('coverage.json', {
        'scope': f'{count} leaves in one letterpress register.',
        'basis': {'ledger': 'Count the printed rows. Each leaf has one reversible check and no shared effects.'},
        'roster': {'source': 'ledger', 'steps': ids, 'awards': []},
        'noFamilies': 'The register contains only independent tasks. No other points, sets or awards exist.',
    })
    sample = [first, second, middle, last]
    write('evidence-register.json', {
        'facts': sample, 'rules': [],
        'cases': [{'checked': keys} for keys in ([], [first], [middle, last], sample)],
    })
    write('planning.json', {
        'version': 1, 'scope': 'Filing long sheets in any order, defaulting to the printed sequence.',
        'components': [], 'clocks': [], 'decisions': [],
        'omitted': {'components': 'One edition.', 'clocks': 'No clock or deadline.',
                    'decisions': 'Every mark is independent.'},
        'walkthroughs': [{
            'name': 'Take the offered slip, then catch up and correct the final slip.', 'goal': 'everything',
            'checkpoints': [
                {'count': [0, count], 'next': first, 'unknown': [first, middle, last], 'finished': False},
                {'play': first, 'count': [1, count], 'next': second, 'review': False,
                 'known': [first], 'unknown': [last]},
                {'set': {key: 'done' for key in ids[1:]}, 'count': [count, count], 'next': None,
                 'review': False, 'known': [first, middle, last], 'finished': True},
                {'set': {last: 'todo'}, 'count': [count - 1, count], 'next': last,
                 'unknown': [last], 'known': [first, middle], 'review': False, 'finished': False},
                {'play': last, 'count': [count, count], 'next': None, 'finished': True, 'review': False},
            ],
        }],
    })
    return folder


def check_installed_evidence(target, execute, node):
    """Keep a focused check useful, but reject omissions across a whole game."""
    data = target / 'data'
    source = data / 'evidence-season.json'
    extra = data / 'evidence-platform.json'
    original = source.read_bytes()
    choices, platform = json.loads(original)['fixtures']
    run = [target / 'ops/check_evidence.py', '--runtime', '--guide', data / 'guide.json']

    def reject(reason, command=run):
        output = execute(command, False)
        require(reason in output, 'Unexpected installed evidence failure: ' + output[-500:])

    try:
        source.unlink()
        reject('Supply independent evidence-*.json')
        source.write_text(json.dumps(choices), encoding='utf-8')
        execute([*run, source])  # An author can still investigate only one component.
        reject('Missing evidence components')
        extra.write_text(json.dumps(platform), encoding='utf-8')
        require('across 2 components' in execute(run), 'Missed a component in another file')

        # The split workflow must enforce the same boundary even with saved answers.
        guide = data / 'guide.json'
        results = target.parent / 'league-results.json'
        questions = subprocess.check_output(
            [sys.executable, '-I', '-B', run[0], '--emit', '--guide', guide], cwd=target.parent)
        results.write_bytes(subprocess.check_output(
            [node, target / 'ops/export-evidence.mjs', '-', '--guide', guide], input=questions, cwd=target.parent))
        compare = [run[0], '--results', results, '--guide', guide]
        execute(compare)
        source.write_text(json.dumps({'fixtures': [
            {'facts': [key], 'cases': [{'checked': [key], 'result': [key]}]}
            for key in choices['facts']
        ]}), encoding='utf-8')
        reject('Disconnected evidence')
        reject('Disconnected evidence', compare)
        source.write_text('{"facts":["rally"],"cases":[]}', encoding='utf-8')
        reject('No independent cases')
        source.write_text('{"facts":[],"facts":[]}', encoding='utf-8')
        reject('Repeated JSON key')
    finally:
        source.write_bytes(original)
        extra.unlink(missing_ok=True)


def check_observed_design(source, target, work, execute, node):
    """Only pass public inputs to the implementation. Keep the expected answers separate."""
    case = source / 'assets/design/switchboard'
    checker = [target / 'ops/check_design.py', case / 'brief.json', case / 'design.json']
    observations = subprocess.run([sys.executable, '-I', '-B', *checker, '--inputs'], cwd=target,
                                  text=True, capture_output=True, check=True)
    def observe(inputs):
        reply = subprocess.run([node, case / 'observe.mjs'], cwd=target, input=json.dumps(inputs),
                               text=True, capture_output=True)
        require(reply.returncode == 0, reply.stderr)
        return json.loads(reply.stdout)

    inputs = json.loads(observations.stdout)
    snapshots = observe(inputs)
    output = work / 'observed inputs and answers.json'
    output.write_text(json.dumps(snapshots), encoding='utf-8')
    command = [*checker, '--results', output]
    execute(command)
    # Replay every independent board trace, including low stripe before
    # lamp and correction after lamp. Change the order and hide case names.
    probes = json.loads((case / 'brief.json').read_text(encoding='utf-8'))['probes']

    def trace(name):
        edge = probes[name].get('after')
        if not edge:
            return [inputs[name]]
        return [*trace(edge['probe']), edge['input']]

    aliases = {str(i): name for i, name in enumerate(reversed(inputs))}
    recorded = observe({alias: trace(name) for alias, name in aliases.items()})
    require(set(aliases) == set(recorded), 'Missing or extra board replay')
    changed = {name: recorded[alias] for alias, name in aliases.items()}
    output.write_text(json.dumps(changed), encoding='utf-8')
    execute(command)
    # Same number of actions, wrong socket after a correction.
    changed['low']['answers']['play']['offer'] = ['top']
    output.write_text(json.dumps(changed), encoding='utf-8')
    require('low.answers.play' in execute(command, False), 'Missed incorrect socket in observed results')


def catalog_checks(source, work, execute, node):
    """Replace every active input, then test that exact application in isolation."""
    scripts = source / 'scripts'
    generator = scripts / 'create_project.py'
    cases = source / 'assets/cases'
    require({p.name for p in cases.iterdir() if p.is_dir()} == set(PACKS),
            'Exercise each included game in the standalone tests')
    test_observations(scripts, work, execute)
    replay_relabelled_ferry(cases / 'ferry', work, generator, execute, node)
    for number, name in enumerate(CATALOGS):
        target = work / ('game ' + name)
        pack = case_catalog(source, name, target)
        project = 'journey-verify-' + name
        port = str(4351 + number)
        execute([generator, target, '--slug', 'verify-' + name, '--port', port, '--catalog', pack])
        data = target / 'data'
        load = lambda p: json.loads(p.read_text(encoding='utf-8'))
        guide = load(data / 'guide.json')
        require(guide == {**load(pack / 'guide.json'), 'slug': project, 'fixture': False},
                'Changed game data or inherited a fixture default')
        expected = {p.name for p in pack.glob('*.json')}
        require({p.name for p in data.iterdir()} == expected, 'Unexpected data file')
        for p in data.iterdir():
            if p.name != 'guide.json':
                require(p.read_bytes() == (pack / p.name).read_bytes(), 'Different game ledger')
        require('Journey starter' not in (target / 'index.html').read_text(encoding='utf-8'),
                'Fictional page title')
        require('APP_PORT:-' + port in (target / 'compose.yaml').read_text(encoding='utf-8'),
                'Game project port ignored')
        for file in ('ops/check_coverage.py', 'ops/check_planning.py'):
            execute([target / file])
        execute([target / 'ops/check_evidence.py', '--runtime', '--guide', data / 'guide.json'])
        if name == 'league':
            check_installed_evidence(target, execute, node)
        if name == 'switchboard':
            check_observed_design(source, target, work, execute, node)
        subprocess.run([node, 'ops/check-catalog.mjs', '--release'], cwd=target, check=True)
        if name == 'ink':
            # Drafts can be incomplete. A release cannot silently drop an independent estimate.
            path = data / 'planning.json'
            original = path.read_bytes()
            trial = load(path)
            for walk in trial['walkthroughs']:
                walk['checkpoints'][0]['minutes'].pop('ば')
            path.write_text(json.dumps(trial, ensure_ascii=False), encoding='utf-8')
            try:
                failure = subprocess.run([node, 'ops/check-catalog.mjs', '--release'],
                                         cwd=target, capture_output=True, text=True)
                require(failure.returncode and 'Missing checkpoint minutes' in failure.stderr
                        and 'ば' in failure.stderr, 'Untested duration passed release or failed for another reason')
            finally:
                path.write_bytes(original)
        subprocess.run([node, '--test'], cwd=target, check=True)
    example = cases / 'league'
    scratch = work / 'damaged copy'
    scratch.mkdir()
    for file in example.glob('*.json'):
        shutil.copyfile(file, scratch / file.name)
    unused = work / 'should stay absent'
    args = [generator, unused, '--catalog', scratch, '--slug', 'scratch']
    failures = 0

    def reject(message):
        nonlocal failures
        try:
            detail = execute(args, False)
        except ValueError as error:
            raise ValueError(f'Expected rejection for {message}. {error}') from error
        require(message.lower() in detail.lower(), f'Wrong rejection for {message}: {detail[-800:]}')
        require(not unused.exists(), 'Invalid catalog left a partial project')
        failures += 1

    def mutate(name, edit, message):
        p = scratch / (name + '.json')
        payload = load(p)
        before = json.dumps(payload, sort_keys=True)
        edit(payload)
        # Python considers True equal to 1. JSON booleans must stay distinct.
        require(json.dumps(payload, sort_keys=True) != before, f'Test did not change {p.name} for {message}')
        p.write_text(json.dumps(payload, ensure_ascii=False), encoding='utf-8')
        try:
            reject(message)
        finally:
            shutil.copyfile(example / p.name, p)

    mutate('guide', lambda d: d.update(fixture=True), 'calibration')
    mutate('guide', lambda d: d.update(researchOnlyMechanic=['qualify']), 'Unsupported catalog field')
    mutate('guide', lambda d: d.update(sequences=[{
        'events': ['west', 'draft'], 'grants': ['qualify'], 'reason': 'A separately witnessed training sequence.'
    }]), 'Missing evidence components')
    mutate('guide', lambda d: d.update(slug='different-namespace'), 'slug')
    mutate('guide', lambda d: d['scope'].update(label='100%'), 'bounded goal')
    mutate('guide', lambda d: d['steps'][0].update(access=['final']), 'prerequisite cycle')
    mutate('guide', lambda d: d['decisions'][1].update(planKey='ctx-crew'), 'save setting')
    mutate('guide', lambda d: d['steps'][3]['adapt']['hold'].update(by='missing'), 'binding')
    mutate('guide', lambda d: d['steps'][2].update(access=['not-in-game']), 'unknown IDs')
    mutate('guide', lambda d: d['steps'][2]['safe'].pop('finish'), 'safe')
    mutate('guide', lambda d: d['steps'][2]['safe'].update(spoils='champion'), 'Unsupported field')
    mutate('guide', lambda d: d['rules'][0].update(until='finish'), 'Unsupported field')
    mutate('guide', lambda d: d['decisions'][0]['options'][0].update(block='world'), 'Unsupported field')
    mutate('guide', lambda d: d['steps'][2].update(minutes=float('inf')), 'finite number')
    mutate('coverage', lambda d: d['roster']['steps'].pop(), 'roster')
    mutate('coverage', lambda d: d['goals']['warmup'].update(minimum=1), 'Goal changed')
    mutate('coverage', lambda d: d['goals']['warmup'].update(perPath=True), 'Goal changed')
    mutate('coverage', lambda d: d['roster'].update(credits={'world': ['west']}), 'counter rosters')
    mutate('planning', lambda d: d['components'][0]['cases'][0]['expect'].update(reason='Wrong'), 'context mismatch')
    mutate('planning', lambda d: d['decisions'][0]['criteria'].pop('grade'), 'Different criteria')
    mutate('planning', lambda d: d['walkthroughs'][0]['checkpoints'][0].update(next='sprint'), 'Wrong next')
    mutate('planning', lambda d: d['walkthroughs'][1]['checkpoints'][4].update(blocked=False), 'eligibility')
    mutate('planning', lambda d: d['walkthroughs'][0]['checkpoints'][-1].update(count=[2, 2]), 'Wrong count')
    mutate('planning', lambda d: d['walkthroughs'].clear(), 'walkthroughs')
    mutate('evidence-season', lambda d: d['fixtures'].pop(), 'Missing evidence components')
    def split_choices(d):
        d['fixtures'][:1] = [{'facts': [k], 'cases': [{'checked': [k], 'result': [k]}]}
                              for k in ('rally', 'drift', 'sprint')]

    mutate('evidence-season', split_choices, 'Disconnected evidence')

    def omit_platform(d):
        # Correct totals and even the correct unknowns when no platform is
        # selected. This model cannot detect swapped edition entitlements.
        pair = ['podium', 'badge-home']
        d['fixtures'][1] = {
            'facts': ['final', *pair],
            'constraints': [{'members': pair, 'max': 1}, {'members': pair, 'min': 1, 'when': 'final'}],
            'cases': [{'checked': ['final'], 'unknown': pair}],
        }
    mutate('evidence-season', omit_platform, 'Test history axes together')
    mutate('evidence-season', lambda d: d['fixtures'][0]['cases'][1].update(unknown=['rally']), 'overclaim')
    p = scratch / 'guide.json'
    p.write_text('{"title":1,"title":2}', encoding='utf-8')
    reject('Repeated JSON key')
    p.unlink()
    p.symlink_to(example / 'guide.json')
    reject('unsafe catalog')
    p.unlink()
    # Presentation order and completion credit are independent. Exercise an
    # optional drill that counts, including a same-size roster substitution.
    alternate = load(example / 'guide.json')
    alternate['steps'][0].update(extra=True, world=True)
    p.write_text(json.dumps(alternate), encoding='utf-8')
    ledger = load(example / 'coverage.json')
    ledger['world'] = {'world': 1}
    ledger['roster']['credits'] = {'world': ['draft']}
    counter_path = scratch / 'coverage.json'
    counter_path.write_text(json.dumps(ledger), encoding='utf-8')
    reject('Credit membership changed')
    ledger['roster']['credits'] = {'world': ['qualify']}
    counter_path.write_text(json.dumps(ledger), encoding='utf-8')
    (scratch / '.env').write_text('SYNTHETIC_TEST_ONLY=1', encoding='utf-8')
    (scratch / 'private.txt').write_text('Personal notes', encoding='utf-8')
    execute(args)
    require(not (unused / '.env').exists() and not (unused / 'data/private.txt').exists(),
            'Leaked non-catalog inputs')
    media = work / 'author media'
    media.mkdir()
    images = media / 'media'
    images.mkdir()
    source = cases / 'tiles'
    for file in source.glob('*.json'):
        shutil.copyfile(file, media / file.name)
    for file in (source / 'media').iterdir():
        shutil.copyfile(file, images / file.name)
    unused = work / 'asset game'
    args = [generator, unused, '--catalog', media, '--slug', 'asset-review']
    photo = images / 'arrow.webp'
    photo.write_bytes(b'wrong media format')
    reject('Wrong media format')
    photo.unlink()
    reject('no such file')
    photo.symlink_to(source / 'media/arrow.webp')
    reject('media link')
    photo.unlink()
    shutil.copyfile(source / 'media/arrow.webp', photo)
    shutil.copyfile(photo, images / 'unrelated.webp')
    execute(args)
    copied = unused / 'public/media'
    require({p.name for p in copied.iterdir()} == {'arrow.webp', 'swap.webp', 'swap.webm'},
            'Failed to isolate the referenced media files')
    for p in copied.iterdir():
        require(p.read_bytes() == (source / 'media' / p.name).read_bytes(), 'Different media bytes')
    for pack in ('switchboard', 'passport', 'ferry', 'ink', 'broadcast', 'pulse', 'press'):
        example = cases / pack
        scratch = work / ('damaged ' + pack)
        scratch.mkdir()
        for file in example.glob('*.json'):
            shutil.copyfile(file, scratch / file.name)
        unused = work / ('invalid ' + pack)
        args = [generator, unused, '--catalog', scratch, '--slug', 'invalid-' + pack]
        if pack == 'press':
            # Changing a qualifying name need not change the first playable pair.
            mutate('guide', lambda d: next(step for step in d['steps'] if step['id'] == 'r')[
                'accessCount'].update({'from': ['a', 'b', 's']}), 'Wrong access count')
            mutate('planning', lambda d: d['walkthroughs'][0]['checkpoints'][0]['accessCounts']['r'].update(
                minimum=1), 'Wrong access count')
            mutate('planning', lambda d: d['walkthroughs'][0]['checkpoints'][0]['accessCounts']['r'].update(
                confirmed=1), 'Wrong access count')
        elif pack == 'ink':
            mutate('guide', lambda d: d['scope'].pop('asOf'), 'Invalid coverage date')
            mutate('coverage', lambda d: d['roster'].update(asOf='2026-12-26'), 'Different roster scope')
            mutate('guide', lambda d: d['steps'][0].update(minutes=120), 'Wrong minutes')
            mutate('planning', lambda d: d.update(
                clocks=[], omitted={**d['omitted'], 'clocks': 'There is no timer.'}),
                'Timed actions need a planning clock')
            mutate('planning', lambda d: d['walkthroughs'][0]['checkpoints'][0]['minutes'].update(
                {'は': True}), 'Invalid checkpoint minutes')
            mutate('planning', lambda d: d['walkthroughs'][0]['checkpoints'][0].update(
                knownn=['は']), 'knownn')
            mutate('guide', lambda d: d['steps'][0]['safe'].update(explicitReveal=True), 'explicitReveal')
            mutate('guide', lambda d: d['steps'][0].update(counter={
                'goal': 99, 'consecutive': True, 'resetOn': 'failed insertion'}), 'Unsupported field')
            mutate('guide', lambda d: d['steps'][1].update(before=['は']), 'Unsupported field')
            mutate('guide', lambda d: d['steps'][0]['help'][0]['steps'][0].update(
                nextIfFailed='repeat'), 'Unsupported field')
            mutate('guide', lambda d: d.update(testSetup={'ctx-grip': 'unknown'}), 'Invalid testSetup')
        elif pack == 'pulse':
            mutate('planning', lambda d: d['strategies'][0].update(expected=1), 'reference outcome')
            mutate('planning', lambda d: d['strategies'][0]['states']['ready']['moves'].update(
                {'stamp-12': ['success']}), 'reference outcome')
        elif pack == 'broadcast':
            def swap_receipts(d):
                d['awards'][1]['platforms'], d['awards'][2]['platforms'] = (
                    d['awards'][2]['platforms'], d['awards'][1]['platforms'])

            mutate('guide', swap_receipts, 'Platform membership changed')
            mutate('coverage', lambda d: d['roster']['platforms'].pop('classroom'),
                   'Different platform rosters')
            mutate('coverage', lambda d: d['roster']['platforms']['classroom'].append('carrier'),
                   'Platform membership changed')
        elif pack == 'switchboard':
            mutate('planning', lambda d: d['strategies'][0].update(expected=2), 'reference outcome')
            mutate('planning', lambda d: d['strategies'][0]['views'].pop('above'), 'public record')
            mutate('planning', lambda d: d['strategies'][0]['views'].update(above=[]), 'hidden information')
            mutate('planning', lambda d: d['strategies'][0]['views']['above'][1].update(
                middle='done'), 'Unobserved change')
            mutate('planning', lambda d: d['walkthroughs'][0]['checkpoints'][0].update(
                question='ctx-stripe'), 'Wrong question')
            mutate('planning', lambda d: d.update(strategiez=d.pop('strategies')), 'planning field')
        elif pack == 'ferry':
            mutate('planning', lambda d: d['strategies'][0]['budgets'][0].update(limit=1), 'within the budget')
            mutate('planning', lambda d: d['strategies'][0]['budgets'][0].update(limit=3), 'cheaper guarantee')
            mutate('planning', lambda d: d['strategies'][0]['budgets'][0]['charges']['quay'].pop('board'),
                   'Incomplete or extra charges')
            mutate('planning', lambda d: d['strategies'][0]['budgets'][1].update(limit=3), 'within the budget')
            mutate('planning', lambda d: d['strategies'][0]['budgets'][1].update(limit=5), 'cheaper guarantee')
            mutate('planning', lambda d: d['strategies'][0]['budgets'][1].update(perMove=True), 'perMove')
            mutate('planning', lambda d: d['strategies'][0]['budgets'][1].update(unit='boat crossings'),
                   'distinct budget units')
            mutate('planning', lambda d: d['strategies'][0].update(budget={}), 'never both')
            mutate('coverage', lambda d: d['deadlines']['deadlines'].pop('ticket'), 'Missing final exit')
            mutate('coverage', lambda d: d['deadlines'].update(neverAfter={'notice': 'ticket'}),
                   'Unknown deadline field')
            mutate('coverage', lambda d: d['roster'].update(nightOnly=['stamp']), 'Unknown roster field')
            mutate('coverage', lambda d: d.update(perMode={'twoTrips': ['stamp']}), 'Unknown coverage field')
            mutate('coverage', lambda d: d['world'].update(world=True), 'Integer counter totals')
            mutate('coverage', lambda d: d['deadlines']['visitSchedule']['stamp'].update(
                events=[['stamp'], ['board', 'back'], ['close']]), 'temporary pause')
            mutate('coverage', lambda d: d['deadlines'].pop('visitSchedule'), 'Unordered or incomplete')
            mutate('coverage', lambda d: d['deadlines']['visitSchedule']['stamp'].update(
                source='missing'), 'independent visit schedule')
            mutate('coverage', lambda d: d['deadlines']['visitSchedule']['stamp']['events'].pop(2),
                   'incomplete or unrelated')
            mutate('coverage', lambda d: d['deadlines']['visitSchedule']['stamp'].update(
                events=[['stamp'], ['back'], ['board'], ['close']]), 'temporary pause')
            mutate('guide', lambda d: d['steps'][4]['window']['visitOrder'].reverse(), 'Unordered or incomplete')
            mutate('guide', lambda d: d['steps'][0]['window'].pop('advisory'), 'advisory')
            mutate('planning', lambda d: d['walkthroughs'][0]['checkpoints'][2].update(
                warnings={'closing': ['stamp'], 'verify': ['notice']}), 'wrong warning groups')
            mutate('planning', lambda d: d['walkthroughs'][0]['checkpoints'][2].update(
                warnings={'pausing': ['stamp', 'stamp']}), 'invalid warning group')
        else:
            mutate('guide', lambda d: d['awards'][0].update(ranks={
                'base': 0, 'costs': [[1, 'One stamp']], 'recipes': {'1': [['fern', 1]]}}), 'Step-only field')
            mutate('guide', lambda d: d['awards'][0].update(adapt={'portable': {'by': 'edition'}}),
                   'Step-only field')
            mutate('coverage', lambda d: d.update(roster=None), 'roster')
            mutate('coverage', lambda d: d['goals']['admission'].update(noRepeats=True),
                   'Unknown goal roster field')
            mutate('coverage', lambda d: d['goals']['admission'].update(minimum=3.0), 'Integer minimum')
            mutate('planning', lambda d: d['strategies'][0]['states']['a']['real'].remove('moon'),
                   'guaranteed counts')
            mutate('planning', lambda d: d['walkthroughs'][1]['checkpoints'][1].update(play='shell'),
                   'primary action')
            mutate('planning', lambda d: d['strategies'][0]['states']['a']['real'].append('fern'),
                   'implied checks')
            mutate('planning', lambda d: d['strategies'][0]['projection']['facts'].append('unlisted'),
                   'public fact')
            mutate('evidence-card', lambda d: d['creditSets'][0].append('kite'), 'distinct public checks')
            mutate('evidence-card', lambda d: d['cases'][1].update(
                creditFloors=[3, True, 1]), 'guaranteed counts')
            mutate('evidence-card', lambda d: d['rules'][0].update(unless='unknown'), 'unknown rule field')
            mutate('evidence-card', lambda d: d['cases'][1].update(creditFloors=[2, 1, 1]), 'guaranteed counts')
            mutate('guide', lambda d: d['constraints'][0].update(min=2), 'Wrong count')
            mutate('planning', lambda d: d['walkthroughs'][0]['checkpoints'][1].update(
                verifyCredit=False), 'verification advice')
    print(f'Generated {len(PACKS)} distinct games, a long register and a relabelled journey. '
          f'Rejected {failures} broken inputs before writing.')


def browser_checks(source, work, execute, selected, engine):
    """Run each generated app through its own storage, restart and UI checks."""
    for tool in ('node', 'bash', 'docker'):
        require(shutil.which(tool), f'--browser needs {tool} on PATH')
    subprocess.run(['docker', 'compose', 'version'], cwd=work, check=True)
    playwright = subprocess.run(['node', '-p', 'require.resolve("playwright-core")'],
                                cwd=work, capture_output=True)
    require(not playwright.returncode,
            'Make playwright-core available to generated apps outside the checkout using NODE_PATH.')
    browser_env = {**os.environ, 'JOURNEY_BROWSER': engine}
    names = BROWSER_CASES if 'all' in selected else tuple(dict.fromkeys(selected))
    # Check only the capabilities the selected cases need, before building any stacks.
    preflight = ['node', source / 'assets/local/ops/browser-engines.cjs']
    if 'tiles' in names:
        preflight.append(source / 'assets/cases/tiles/media/swap.webm')
    subprocess.run(preflight, cwd=work, env=browser_env, check=True)
    failed = []
    for number, name in enumerate(names, 1):
        print(f'Browser check {number} of {len(names)} · {name}', flush=True)
        target = work / ('browser ' + name)
        catalog = ['--example'] if name == 'calibration' else ['--catalog', case_catalog(source, name, target)]
        execute([source / 'scripts/create_project.py', target, '--slug', 'check-' + name, *catalog])
        command = ['node', 'ops/check-catalog.mjs']
        if name != 'calibration':
            command.append('--release')
        subprocess.run(command, cwd=target, check=True)
        result = subprocess.run(['bash', 'ops/verify-local.sh'], cwd=target, env=browser_env)
        if result.returncode:
            failed.append(name)
        print(f'{name} browser check {"failed" if result.returncode else "passed"}', flush=True)
    require(not failed, 'Failed browser cases. Rerun with --browser ' + ' '.join(failed) + ' --engine ' + engine)


def check(source, work, run_node, browser=(), engine='chromium'):
    def execute(args, succeeds=True, cwd=work):
        command = [sys.executable, '-I', '-B', *map(str, args)]
        result = subprocess.run(command, cwd=cwd, capture_output=True, text=True)
        if succeeds:
            require(result.returncode == 0, result.stderr or str(args))
            print(result.stdout.strip())
        else:
            require(result.returncode != 0, f'Unsafe generator arguments accepted: {args[1:]}')

        return result.stderr + result.stdout

    local_links(source)
    scripts = source / 'scripts'
    execute([scripts / 'test_design.py'])
    examples = source / 'assets/design'
    for case in ('relay', 'drift', 'switchboard'):
        execute([scripts / 'check_design.py', examples / case / 'brief.json', examples / case / 'design.json'])
    for name in ('check_coverage.py', 'check_evidence.py', 'check_planning.py', 'check_timing.py'):
        execute([scripts / name])
    verify_explanations(scripts)
    generator = scripts / 'create_project.py'
    original = {p.relative_to(source): p.read_bytes() for p in source.rglob('*') if p.is_file()}
    output = work / 'project with spaces'
    options = ['--example', '--slug', 'sample-valley', '--port', '4297']
    starter = source / 'assets' / 'local'
    # Reproduce a global, read-only skill installation using the temporary copy.
    paths = [*source.rglob('*'), source]
    try:
        for p in paths:
            p.chmod(0o555 if p.is_dir() else 0o444)
        execute([generator, output, *options])
        execute([generator, work / 'implicit demo', '--slug', 'unintended'], False)
        # Unsupported mechanics have to be implemented before preflight.
        # A writable copy must stand on its own, even if the skill is global.
        adapter = work / 'trusted game adapter'
        execute([generator, adapter, '--prepare-adapter'])
        execute([generator, adapter, '--prepare-adapter'], False)
        execute([generator, source / 'attempt', '--prepare-adapter'], False)
        execute([generator, work / 'mixed', '--prepare-adapter', *options], False)
        execute([generator, work / 'config', '--prepare-adapter', '--slug', 'unexpected'], False)
        expected = {'scripts/' + name for name in (
            'create_project.py', 'check_coverage.py', 'check_design.py', 'check_evidence.py', 'check_planning.py',
            'check_timing.py'
        )} | {p.relative_to(source).as_posix() for p in starter.rglob('*') if p.is_file()}
        copied = {p.relative_to(adapter).as_posix() for p in adapter.rglob('*') if p.is_file()}
        require(copied == expected, 'Incomplete or excessive adapter workspace')
        for name in expected:
            path = adapter / name
            require(path.stat().st_mode & 0o200 and not path.is_symlink(), 'Uneditable adapter: ' + name)
            require(path.read_bytes() == (source / name).read_bytes(), 'Changed adapter: ' + name)
        local = adapter / 'scripts/create_project.py'
        execute([adapter / 'scripts/check_design.py', examples / 'drift/brief.json', examples / 'drift/design.json'])
        entry = 'assets/local/src/guidance.js'
        with (adapter / entry).open('a', encoding='utf-8') as f:
            f.write('\nexport const gameSpecific = true\n')
        detached = work / 'derived application'
        mode = ['--catalog', source / 'assets/cases/signal'] if run_node else ['--example']
        execute([local, detached, '--slug', 'custom-game', *mode])
        require((detached / 'src/guidance.js').read_bytes() == (adapter / entry).read_bytes(),
                'Project did not use the local adapter')
        if run_node:
            node = shutil.which('node')
            require(node, 'Install Node or run the Python-only checks without --node.')
            catalog_checks(source, work, execute, node)
        if browser:
            browser_checks(source, work, execute, browser, engine)
    finally:
        for p in paths:
            p.chmod(0o755 if p.is_dir() else 0o644)
    for file in starter.rglob('*'):
        if file.is_file():
            result = output / file.relative_to(starter)
            require(result.is_file(), f'Starter file missing from generated project: {file}')
            require(result.stat().st_mode & 0o200, f'Read-only output: {result}')
    execute([generator, source / 'output', *options], False)
    execute([generator, work / 'unsafe', '--example', '--slug', '../escape'], False)
    execute([generator, work / 'unsafe', '--example', '--slug', 'safe', '--port', '80'], False)
    marker = output / 'untouched.txt'
    marker.write_text('preserve user work', encoding='utf-8')
    execute([generator, output, *options], False)
    require(marker.read_text(encoding='utf-8') == 'preserve user work', 'Overwrote a user file')
    require(
        original == {p.relative_to(source): p.read_bytes() for p in source.rglob('*') if p.is_file()},
        'The generator wrote inside the installation',
    )
    require(not any(p.is_symlink() for p in output.rglob('*')), 'Generated project uses a link')
    require(not (output / '.env').exists(), 'A live configuration was copied')
    for name in ('compose.yaml', 'package.json', 'package-lock.json', 'data/guide.json', 'src/save.js'):
        raw = (output / name).read_text(encoding='utf-8')
        require(
            'journey-sample-valley' in raw and 'journey-starter' not in raw,
            f'Wrong deployment namespace in {name}',
        )
    for name, token in [('compose.yaml', 'APP_PORT:-4297'), ('.env.example', 'APP_PORT=4297')]:
        require(token in (output / name).read_text(encoding='utf-8'), f'Port mismatch in {name}')
    require(
        json.loads((output / 'data' / 'guide.json').read_text(encoding='utf-8'))['fixture'],
        'Starter must disclose its fictional catalog',
    )
    for name in ('check_coverage.py', 'check_evidence.py', 'check_planning.py', 'check_timing.py'):
        execute([output / 'ops' / name], cwd=work)
    execute([output / 'ops/check_design.py', examples / 'relay/brief.json', examples / 'relay/design.json'])
    # An incomplete package must fail up front. Nothing from another checkout
    # or a personal configuration should be used as a replacement.
    isolated = work / 'incomplete'
    shutil.copytree(source, isolated, ignore=shutil.ignore_patterns('schema.js'))
    unsafe = work / 'partial'
    execute([isolated / 'scripts/create_project.py', unsafe, *options], False)
    require(not unsafe.exists(), 'Incomplete input left a partial project')
    copy = isolated / 'assets' / 'local'
    shutil.copyfile(starter / 'convex/schema.js', copy / 'convex/schema.js')
    (copy / '.env.local').write_text('PRIVATE_EXAMPLE=isolated', encoding='utf-8')
    clean = work / 'clean'
    execute([isolated / 'scripts/create_project.py', clean, *options])
    require(not (clean / '.env.local').exists(), 'Copied a private local override')
    if run_node:
        node = shutil.which('node')
        require(node, 'Install Node or repeat without --node and run the suite in a Node container.')
        subprocess.run([node, '--test'], cwd=output, check=True)
        execute([output / 'ops/check_evidence.py', '--runtime'], cwd=work)
        execute([output / 'ops/check_evidence.py', '--runtime', '--guide', output / 'data/guide.json'], cwd=work)
        # These two deliberately broken catalogs must fail the *unchanged*
        # independent fixture. A purely self-referential oracle would pass.
        for target, source_id in [('award:pair', 'east'), ('summit', 'award:peak')]:
            broken = json.loads((output / 'data/guide.json').read_text(encoding='utf-8'))
            rule = next(r for r in broken['rules'] if r['target'] == target and source_id in r['from'])
            if target == 'award:pair':
                rule['minimum'] = 1
            else:
                broken['rules'].remove(rule)
            copy = work / 'broken.json'
            copy.write_text(json.dumps(broken), encoding='utf-8')
            execute(
                [
                    output / 'ops/check_evidence.py',
                    '--runtime',
                    output / 'data/evidence-markers.json',
                    '--guide',
                    copy,
                ],
                False,
                cwd=work,
            )
    print('Standalone checks passed. Installation unchanged, independent output verified.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--node', action='store_true', help='Also execute the generated Node tests')
    parser.add_argument('--browser', metavar='CASE', nargs='+', choices=(*BROWSER_CASES, 'all'),
                        help='Use Docker and Playwright for all or selected cases. '
                             'Choose from ' + ', '.join((*BROWSER_CASES, 'all')))
    parser.add_argument('--engine', choices=('chromium', 'webkit', 'firefox', 'all'),
                        help='Browser for --browser checks. Defaults to chromium.')
    args = parser.parse_args()
    if args.engine and not args.browser:
        parser.error('--engine requires --browser and at least one case.')
    if args.browser and 'all' in args.browser and len(args.browser) > 1:
        parser.error('Use --browser all by itself or give one or more case names.')
    try:
        local_links(ROOT)
        with tempfile.TemporaryDirectory(prefix='journey-portable-') as tmp:
            base = Path(tmp).resolve()
            source = base / 'installed skills' / ROOT.name
            shutil.copytree(ROOT, source, ignore=shutil.ignore_patterns('__pycache__', '*.pyc'))
            work = base / 'workspace'
            work.mkdir()
            check(source, work, args.node, args.browser, args.engine or 'chromium')
    except (KeyError, OSError, ValueError, subprocess.CalledProcessError) as exc:
        parser.error(str(exc))


if __name__ == '__main__':
    main()
