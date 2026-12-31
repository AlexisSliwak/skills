#!/usr/bin/env python3
"""Behavioral checks for the portable design procedure. No app or package dependencies."""
from copy import deepcopy
from decimal import Decimal, localcontext
from fractions import Fraction
from itertools import combinations_with_replacement, product
import json
from pathlib import Path
import runpy
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
ENGINE = runpy.run_path(str(ROOT / 'scripts/check_design.py'))
check, load = ENGINE['check'], ENGINE['load']


def example(name):
    directory = ROOT / 'assets/design' / name
    return load(directory / 'brief.json'), load(directory / 'design.json')


class DesignChecks(unittest.TestCase):
    def test_starter_independence(self):
        for name in ('relay', 'drift', 'switchboard'):
            brief, design = example(name)
            check(brief, design)
            # Change the setting and all names. Keep only the structure.
            old_ids = [*brief['questions'], *brief['findings'], *brief['probes'], *design['variables']]
            renamed = {name: f'台 {i} ⚙' for i, name in enumerate(old_ids)}

            def reskin(item):
                if isinstance(item, dict):
                    return {renamed.get(k, k): reskin(v) for k, v in reversed(item.items())}
                if isinstance(item, list):
                    return [reskin(x) for x in item]
                return renamed.get(item, item)

            brief['scope'] = design['scope'] = 'A different art and setting'
            check(reskin(brief), reskin(design))

    def test_input_boundary(self):
        with tempfile.TemporaryDirectory() as path:
            file = Path(path) / 'test.json'
            for invalid in ('{"nested":{"x":2,"x":3}}', 'NaN', '[Infinity]', '-Infinity', '{'):
                file.write_text(invalid, encoding='utf-8')
                with self.assertRaises(ValueError):
                    load(file)
            file.write_text('[0.1,0.100000000000000001,false,0,true,1,1.0,[],{}]', encoding='utf-8')
            self.assertEqual(len(set(map(ENGINE['key'], load(file)))), 8)
            data = {'é\n"': load(file)}
            file.write_text(ENGINE['payload'](data), encoding='utf-8')
            self.assertEqual(ENGINE['key'](data), ENGINE['key'](load(file)))

    def test_inventory(self):
        brief, design = example('relay')
        del design['rules']['recharge']
        with self.assertRaisesRegex(ValueError, 'rules missing.*recharge'):
            check(brief, design)
        brief, design = example('relay')
        brief['findings']['recharge']['covers'].remove('time')
        with self.assertRaisesRegex(ValueError, 'Unsurveyed.*time'):
            check(brief, design)
        brief, design = example('relay')
        brief['questions']['resign'] = 'Can I stop?'
        with self.assertRaisesRegex(ValueError, 'answers missing.*resign'):
            check(brief, design)
        brief, design = example('drift')
        brief['probes']['left']['exercises'].remove('score')
        with self.assertRaisesRegex(ValueError, 'No probe.*score'):
            check(brief, design)

    def test_lens_extensions_name_a_real_dimension(self):
        brief, design = example('drift')
        brief['findings']['motion']['covers'].append('TBD')
        with self.assertRaisesRegex(ValueError, 'motion.covers'):
            check(brief, design)

    def test_reject_unsupported_fields_and_dangling_references(self):
        brief, design = example('relay')
        for obj, field, value, reason in [
            (design, 'scope', 'another cabinet', 'scope'),
            (design['rules']['print'], 'phase', 'morning', 'unexpected'),
            (design['answers']['now'], 'fit', 'paper over', 'implementation'),
            (design['answers']['now'], 'constant', 'Always press.', 'constant'),
            (design['answers']['now'], 'reads', ['dial', 'dial'], 'Duplicate'),
            (design['answers']['now'], 'reads', ['other'], 'unknown'),
            (design['variables'], 'wind', 'Velocity', 'producer'),
            (design['rules']['print'], 'writes', None, 'Invalid'),
            (design['projection']['miss'], 'secret', 1, 'unexpected'),
            (brief['probes']['ready'], 'exercises', ['missing'], 'unknown'),
            (brief['probes']['ready'], 'after', {'probe': 'bad', 'via': ['print']}, 'different existing'),
            (brief['probes']['ready'], 'expect', {'bad': 0}, 'unknown'),
        ]:
            old = obj.copy()
            obj[field] = value
            with self.subTest(field=field, value=value), self.assertRaisesRegex(ValueError, reason):
                check(brief, design)
            obj.clear()
            obj.update(old)

    def test_lost_distinction(self):
        brief, design = example('relay')
        design['answers']['now']['reads'].remove('dial')
        for row in design['projection'].values():
            del row['dial']
        with self.assertRaisesRegex(ValueError, 'Indistinguishable.*ready and miss'):
            check(brief, design)

    def test_dependencies_of_a_rule_not_just_its_answer(self):
        for case, rule, upstream in [('relay', 'print', 'recharge'), ('relay', 'recharge', 'print'),
                                     ('switchboard', 'plug', 'light'), ('drift', 'motion', 'band')]:
            brief, design = example(case)
            if case == 'drift':
                design['rules'][rule]['reads'].remove('position')
            else:
                design['rules'][rule]['reads'] = []
            with self.subTest(rule=rule), self.assertRaisesRegex(ValueError, f'{rule}.*no path.*{upstream}'):
                check(brief, design)

    def test_required_cause_can_be_indirect(self):
        brief, design = example('switchboard')
        brief['findings']['selector'] = {'basis': 'A reading controls the selector.', 'covers': ['state']}
        design['variables']['choice'] = 'Safe socket, if determined'
        design['rules']['selector'] = {'reads': ['cues'], 'writes': ['choice'], 'effect': 'Resolve the socket.'}
        design['rules']['plug']['reads'] = ['choice']
        for row in brief['probes'].values():
            row['exercises'].append('selector')
        check(brief, design)
        design['rules']['selector']['reads'] = []
        with self.assertRaisesRegex(ValueError, 'plug.*no path.*stripe'):
            check(brief, design)

    def test_invalid_cause(self):
        brief, design = example('drift')
        for invalid, why in [(['score'], 'no path'), (['motion'], 'itself'), (['other'], 'unknown'),
                             (['band', 'band'], 'Duplicate')]:
            brief['findings']['motion']['dependsOn'] = invalid
            with self.subTest(invalid=invalid), self.assertRaisesRegex(ValueError, why):
                check(brief, design)
        del brief['findings']['motion']['dependsOn']
        brief['findings']['score']['dependsOn'] = ['title']
        with self.assertRaisesRegex(ValueError, 'exclude.*score'):
            check(brief, design)

    def test_delayed_distinction(self):
        brief, design = example('switchboard')
        # Forgetting the stripe still yields the correct first question.
        # A dark lamp later needs either a second question or immediate action.
        design['projection']['first']['cues'] = {}
        with self.assertRaisesRegex(ValueError, 'Same state and update.*dark and low-first'):
            check(brief, design)

    def test_invalid_update(self):
        brief, design = example('switchboard')
        brief['probes']['dark']['after']['input'] = ['a hidden draw']
        with self.assertRaisesRegex(ValueError, 'dark.after.input'):
            check(brief, design)

    def test_private_information(self):
        brief, design = example('drift')
        design['projection']['right']['position'] = [1, 1]
        with self.assertRaisesRegex(ValueError, 'Identical observations.*left and right'):
            check(brief, design)
        brief, design = example('drift')
        # Title differs but it is outside the allowed inputs of the slider.
        brief['probes']['named']['expect']['control']['range'] = [0, 1]
        with self.assertRaisesRegex(ValueError, 'Indistinguishable.*edge and named'):
            check(brief, design)

    def test_transitive_uncertainty(self):
        brief, design = example('drift')
        control = design['answers']['control']
        del control['fallback']
        with self.assertRaisesRegex(ValueError, 'control.fallback.*fan'):
            check(brief, design)
        control['fallback'] = {'fan': 'unverified'}
        with self.assertRaisesRegex(ValueError, 'probe showing the fallback'):
            check(brief, design)
        control['fallback']['fan'] = brief['probes']['variant']['expect']['control']
        design['answers']['caption']['fallback'] = {'fan': 'not available'}
        with self.assertRaisesRegex(ValueError, 'caption.fallback.*fan'):
            check(brief, design)

    def test_effects_and_interactions(self):
        brief, design = example('relay')
        brief['probes']['miss']['after']['via'] = ['print']
        with self.assertRaisesRegex(ValueError, 'changes dial'):
            check(brief, design)
        brief['probes']['miss']['exercises'] = ['print']
        with self.assertRaisesRegex(ValueError, 'joint probe'):
            check(brief, design)
        brief, design = example('drift')
        design['rules']['motion']['reads'].remove('mode')
        with self.assertRaisesRegex(ValueError, 'Unused variables.*mode'):
            check(brief, design)

    def test_constant_reference(self):
        brief, design = example('relay')
        for row in brief['probes'].values():
            row['expect']['now'] = 'See card two'
        with self.assertRaisesRegex(ValueError, 'contrasting'):
            check(brief, design)
        design['answers']['now']['constant'] = 'Same reference in all states of cabinet A.'
        check(brief, design)

    def test_no_phone_inputs(self):
        # The people apply the rule. A shared reference may never collect their signals.
        cue = 'If a hand is raised, pause. Otherwise continue.'
        brief = {
            'scope': 'Silent rehearsal 1',
            'questions': {'signal': 'How do we read the silent signal?'},
            'findings': {'pause': {'basis': 'Only rule on the rehearsal card. ' + cue,
                                   'covers': sorted(ENGINE['LENSES'])}},
            'probes': {p: {'observed': {}, 'history': 'A hand is ' + p, 'exercises': ['pause'],
                           'expect': {'signal': cue}} for p in ('raised', 'lowered')},
        }
        design = {
            'scope': brief['scope'], 'variables': {}, 'projection': {'raised': {}, 'lowered': {}},
            'rules': {'pause': {'reads': [], 'writes': [], 'effect': cue}},
            'answers': {'signal': {'reads': [], 'reference': ['pause'], 'contract': 'Explain both cases.',
                                   'constant': 'Only players see the signals.', 'surface': 'Shared card.',
                                   'fit': 'custom', 'why': 'No input, recording or personal state allowed.'}},
        }
        check(brief, design)
        brief['probes']['raised']['observed'] = {'hand': True}
        with self.assertRaisesRegex(ValueError, 'input-free'):
            check(brief, design)
        brief['probes']['raised']['observed'] = {}
        brief['probes']['raised']['after'] = {'probe': 'lowered', 'via': ['pause'], 'input': {}}
        check(brief, design)
        brief['probes']['raised']['after']['input'] = {'hand': True}
        with self.assertRaisesRegex(ValueError, 'input-free'):
            check(brief, design)
        del brief['probes']['raised']['after']
        brief['probes']['raised']['expect']['signal'] = 'Pause now'
        with self.assertRaisesRegex(ValueError, 'constant'):
            check(brief, design)
        del design['answers']['signal']['reference']
        with self.assertRaisesRegex(ValueError, 'reference'):
            check(brief, design)

    def test_human_only_probes_do_not_reach_the_app(self):
        brief, design = example('relay')
        brief['humanOnly'] = {'now': 'Apply the rule beside the cabinet without entering a ticket.'}
        with self.assertRaisesRegex(ValueError, 'at least one app question'):
            check(brief, design)
        brief['questions']['card'] = 'Which card explains recharge?'
        brief['probes']['read'] = {'history': 'Private notes are never exported.', 'observed': {},
                                   'exercises': ['print', 'recharge'], 'expect': {'card': 'two'}}
        design['projection']['read'] = {}
        design['answers']['card'] = {
            'reads': [], 'reference': ['recharge'], 'constant': 'Cabinet A has one service flap.',
            'contract': 'Show the card number.', 'fit': 'custom', 'surface': 'Desk card',
            'why': 'No ticket information can go on the shared phone.',
        }
        results = {'read': {'projection': {}, 'answers': {'card': 'two'}}}
        check(brief, design, results)
        payload = ENGINE['payload'](ENGINE['app_inputs'](brief))
        self.assertEqual(json.loads(payload), {'read': {}})
        with self.assertRaisesRegex(ValueError, 'unexpected'):
            check(brief, design, dict(results, ready={}))
        brief['probes']['read']['expect']['now'] = 'wait'
        with self.assertRaisesRegex(ValueError, 'mixes app and human-only'):
            check(brief, design)

    def test_rule_without_a_write(self):
        brief, design = example('relay')
        brief['findings']['warning'] = {'basis': 'Card 2 explains a void ticket.', 'covers': ['exceptions']}
        design['rules']['warning'] = {'reads': ['ticket'], 'writes': [], 'effect': 'Explain a void ticket.'}
        design['answers']['now']['reference'] = ['warning']
        for probe in brief['probes'].values():
            if 'recharge' in probe['exercises'] and 'print' in probe['exercises']:
                probe['exercises'].append('warning')
        check(brief, design)
        del design['answers']['now']['reference']
        with self.assertRaisesRegex(ValueError, 'no path to a question.*warning'):
            check(brief, design)

    def test_three_way_guard(self):
        brief, design = example('drift')
        # Preserve all three pairs while removing every full joint test.
        del brief['probes']['new']['after']
        for probe in brief['probes'].values():
            if set(probe['exercises']) >= {'band', 'motion', 'fan'}:
                probe['exercises'].remove('band' if 'after' in probe else 'motion')
        with self.assertRaisesRegex(ValueError, 'motion together with'):
            check(brief, design)
        del brief['findings']['motion']['together']
        check(brief, design)

    def test_declared_dependency_cannot_disappear(self):
        brief, design = example('drift')
        brief['findings']['title']['together'] = ['fan']
        with self.assertRaisesRegex(ValueError, 'caption omits dependencies'):
            check(brief, design)
        brief['findings']['title']['together'] = ['title']
        with self.assertRaisesRegex(ValueError, 'refer to itself'):
            check(brief, design)
        brief['findings']['score']['together'] = ['band']
        del brief['findings']['title']['together']
        with self.assertRaisesRegex(ValueError, 'exclude joint finding'):
            check(brief, design)

    def test_shared_resource_cycle(self):
        names = set(range(2800))
        reached, groups = ENGINE['dependencies']({'charge'}, {'charge': names},
                                                 {name: {'charge'} for name in names})
        self.assertEqual(reached, names)
        self.assertEqual(groups, {frozenset(names)})

    def test_long_chain_with_an_indirect_requirement(self):
        nodes = range(2800)
        findings = {n: {'dependsOn': [n - 1]} if n else {} for n in nodes}
        writers = {n: {n} for n in nodes}
        reads = {n: {n - 1} if n else set() for n in nodes}
        findings[2799]['dependsOn'].append(0)
        ENGINE['check_causes']({'findings': findings}, writers, reads)
        reads[1432].clear()
        with self.assertRaisesRegex(ValueError, '1432.*no path.*1431'):
            ENGINE['check_causes']({'findings': findings}, writers, reads)

    def test_results(self):
        brief, design = example('drift')
        results = {p: {'projection': design['projection'][p], 'answers': row['expect']}
                   for p, row in brief['probes'].items()}
        check(brief, design, results)
        for field, value in [('answers', {'control': 'guess'}), ('projection', {}), ('extra', {})]:
            bad = deepcopy(results)
            bad['edge'][field] = value
            with self.assertRaisesRegex(ValueError, 'edge'):
                check(brief, design, bad)
        for bad in ({}, dict(results, unexpected={}), [], {'edge': 1}):
            with self.assertRaises(ValueError):
                check(brief, design, bad)
        bad = deepcopy(results)
        bad['left']['answers']['control']['scoreShown'] = 0
        with self.assertRaisesRegex(ValueError, 'left.answers.control'):
            check(brief, design, bad)

    def test_all_three_rule_dependency_graphs(self):
        # Independent reachability by paths of length 0, 1 and 2.
        # Every reachable node in a three-vertex graph has such a simple path.
        nodes = range(3)
        edges = list(product(nodes, repeat=2))
        for mask in range(1 << len(edges)):
            graph = {e for i, e in enumerate(edges) if mask & (1 << i)}
            writers = {n: {n} for n in nodes}
            reads = {n: {a for a, b in graph if b == n} for n in nodes}
            for target in nodes:
                expected = {a for a in nodes if a == target or (a, target) in graph or
                            any((a, b) in graph and (b, target) in graph for b in nodes)}
                actual, groups = ENGINE['dependencies']({target}, writers, reads)
                self.assertEqual(actual, expected)
                for a, b in graph:
                    if b in expected:
                        self.assertTrue(any({a, b} <= group for group in groups))

    def test_required_paths_when_every_rule_reaches_the_answer(self):
        # The final view reads everything, so question coverage alone would
        # accept all 512 graphs. Only a real path can justify A influencing C.
        names = 'ABC'
        brief = {
            'scope': 'Indirect effects', 'questions': {'look': 'Which readings are visible?'},
            'findings': {n: {'basis': 'Reading ' + n, 'covers': sorted(ENGINE['LENSES'])} for n in names},
            'probes': {'all': {'history': 'All live.', 'observed': dict.fromkeys(names, 1),
                               'exercises': list(names), 'expect': {'look': list(names)}}},
        }
        brief['findings']['C']['dependsOn'] = ['A']
        design = {
            'scope': brief['scope'], 'variables': {n: 'Public ' + n for n in names},
            'projection': {'all': dict.fromkeys(names, 1)},
            'answers': {'look': {'reads': list(names), 'surface': 'Panel', 'fit': 'custom',
                                 'contract': 'Show readings.', 'why': 'All are public.',
                                 'constant': 'Same labels for all values.'}},
        }
        edges = list(product(names, repeat=2))
        for mask in range(1 << len(edges)):
            graph = {e for i, e in enumerate(edges) if mask & (1 << i)}
            design['rules'] = {n: {'reads': [a for a, b in graph if b == n], 'writes': [n],
                                   'effect': 'Update ' + n} for n in names}
            if ('A', 'C') in graph or {('A', 'B'), ('B', 'C')} <= graph:
                check(brief, design)
            else:
                with self.assertRaisesRegex(ValueError, 'C.*no path.*A'):
                    check(brief, design)

    def test_continuous_bounds(self):
        # Linear constraints bind at slider or board edges. Enumerate every
        # candidate vertex exactly, including when the safe set is one point.
        brief, design = example('drift')
        for name, probe in brief['probes'].items():
            control = probe['expect'].get('control', {})
            if 'range' not in control:
                continue
            band = list(map(Fraction, probe['observed']['band']))
            extremes = list(product(band, [-1, 1]))
            candidates = {-2, 2} | {edge - x - v for x, v in extremes for edge in (-4, 4)}
            safe = [u for u in candidates if -2 <= u <= 2 and
                    all(-4 <= x + u + v <= 4 for x, v in extremes)]
            self.assertEqual([min(safe), max(safe)] if safe else [], control['range'], name)
            self.assertEqual(design['projection'][name]['position'], band)

    def test_lost_precision_changes_safety(self):
        brief, design = example('drift')
        for p in ('narrow', 'single', 'beyond'):
            self.assertEqual(float(brief['probes'][p]['observed']['band'][1]), 2.75)
        design['projection']['beyond']['position'] = design['projection']['single']['position']
        with self.assertRaisesRegex(ValueError, 'Indistinguishable.*single and beyond'):
            check(brief, design)


class DrawingConsole(unittest.TestCase):
    """Exercise a custom decision directly, without generating a finite catalog."""

    @classmethod
    def setUpClass(cls):
        module = runpy.run_path(str(ROOT / 'assets/design/drift/slider.py'))
        cls.read = staticmethod(module['read_console'])

    def test_public_readings(self):
        brief, design = example('drift')
        raw = ENGINE['payload'](ENGINE['app_inputs'](brief))
        # The solver receives one public reading at a time, without the case
        # name, private history, question list or expected answers.
        public = json.loads(raw, parse_float=Decimal)
        results = {name: self.read(public[name]) for name in reversed(public)}
        self.assertEqual(results['left'], results['right'])
        for name, row in results.items():
            if 'caption' not in brief['probes'][name]['expect']:
                del row['projection']['name']
                del row['answers']['caption']
        check(brief, design, json.loads(ENGINE['payload'](results), parse_float=Decimal))
        results['beyond']['answers']['control']['range'] = [Decimal('0.25')] * 2
        with self.assertRaisesRegex(ValueError, 'beyond.answers.control'):
            check(brief, design, results)

    def test_precision_survives_arithmetic(self):
        # Even exact parsing can be followed by rounding during subtraction.
        for places in (3, 17, 53, 1200):
            for delta in (-1, 0, 1):
                units = 275 * 10 ** (places - 2) + delta
                high = Decimal(f'{units}e-{places}')
                upper = 3 - Fraction(high)
                expected = [] if delta > 0 else [Fraction(1, 4), upper]
                for band, safe in (([Decimal('-3.25'), high], expected),
                                   ([high.copy_negate(), Decimal('3.25')], [-x for x in reversed(expected)])):
                    with localcontext() as context:
                        context.prec = 2
                        result = self.read({'band': band, 'fan': False})
                    self.assertEqual(result['answers']['control']['range'], safe)

    def test_all_quarter_unit_bands(self):
        # In quarters every binding endpoint is integral. Try every setting
        # against both extremes of both hidden quantities independently.
        for low, high in combinations_with_replacement(range(-16, 17), 2):
            possible = product([low, high], [-4, 4])
            offsets = {x + v for x, v in possible}
            safe = [u for u in range(-8, 9) if all(-16 <= i + u <= 16 for i in offsets)]
            expected = [Fraction(min(safe), 4), Fraction(max(safe), 4)] if safe else []
            band = [Decimal(low) / 4, Decimal(high) / 4]
            result = self.read({'band': band, 'fan': False})
            self.assertEqual(result['answers']['control']['range'], expected, band)

    def test_input_boundary(self):
        for data in ([], {'band': [False, 1]}, {'band': [-1.0, 1]}, {'band': [0]},
                     {'band': [-5, 0]}, {'band': [0, Decimal('NaN')]}, {'fan': 0},
                     {'title': ['draft']}, {'privateOffset': 1}):
            with self.assertRaises(ValueError):
                self.read(data)
        self.assertEqual(self.read({})['answers']['control']['hold'], 'read-band')
        self.assertEqual(self.read({'band': [0, 0]})['answers']['control']['hold'], 'verify-fan')


if __name__ == '__main__':
    unittest.main()
