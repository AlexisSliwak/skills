#!/usr/bin/env python3
"""Check an independent game brief against the proposed design and optional app observations."""
from argparse import ArgumentParser
from collections import defaultdict
from decimal import Decimal, InvalidOperation
import json
from pathlib import Path


LENSES = set('purpose actors state change time information exceptions variation'.split())


def require(condition, message):
    if not condition:
        raise ValueError(message)


def load(path):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, f'Repeated key {key!r} in {path.name}')
            result[key] = value
        return result

    def reject(value):
        raise ValueError(f'Nonfinite number {value} in {path.name}')

    # Boundary readings must survive comparison without rounding to float.
    return json.loads(path.read_text(encoding='utf-8'), object_pairs_hook=unique,
                      parse_float=Decimal, parse_constant=reject)


def key(value):
    """Hash JSON by value. Order matters in arrays and true differs from 1."""
    if isinstance(value, dict):
        return ('object', tuple(sorted((name, key(child)) for name, child in value.items())))
    if isinstance(value, list):
        return ('array', tuple(map(key, value)))
    if isinstance(value, bool):
        return ('boolean', value)
    return value


def text(value, at):
    require(isinstance(value, str) and value.strip().lower() not in ('', 'todo', 'tbd', '...', '…', '?'),
            f'{at} needs an explanation')


def registry(value, at, empty=False):
    require(isinstance(value, dict), f'{at} needs an object')
    require(empty or value, f'{at} needs a nonempty object')
    for name in value:
        require(name and name.strip() == name, f'{at} has an invalid ID {name!r}')
    return value


def fields(row, at, required, optional=()):
    require(isinstance(row, dict), f'{at} must be an object')
    missing = set(required).difference(row)
    extra = set(row).difference(required, optional)
    require(not missing, f'{at} missing {sorted(missing)}')
    require(not extra, f'{at} has unexpected {sorted(extra)}')


def ids(values, at, allowed=None, empty=False):
    require(isinstance(values, list) and (empty or values) and
            all(isinstance(v, str) and v and v.strip() == v for v in values), f'Invalid {at} list')
    result = set(values)
    require(len(result) == len(values), f'Duplicate ID in {at}')
    if allowed is not None:
        unknown = result.difference(allowed)
        require(not unknown, f'{at} references unknown IDs {sorted(unknown)}')
    return result


def human_probe(brief, probe):
    return bool(set(probe['expect']).intersection(brief.get('humanOnly', {})))


def survey(brief):
    fields(brief, 'brief', ['scope', 'questions', 'findings', 'probes'], ['humanOnly'])
    text(brief['scope'], 'scope')
    for name, question in registry(brief['questions'], 'questions').items():
        text(question, f'question {name}')
    private = registry(brief.get('humanOnly', {}), 'humanOnly', empty=True)
    require(set(private) < set(brief['questions']), 'humanOnly must leave at least one app question')
    for name, reason in private.items():
        text(reason, f'humanOnly.{name}')
    lenses = set()
    for name, finding in registry(brief['findings'], 'findings').items():
        fields(finding, f'finding {name}', ['basis', 'covers'], ['dependsOn', 'together'])
        text(finding['basis'], f'{name}.basis')
        covered = ids(finding['covers'], f'{name}.covers')
        for lens in covered:
            text(lens, f'{name}.covers')
        lenses.update(covered)
        for field in ('dependsOn', 'together'):
            if field in finding:
                others = ids(finding[field], f'{name}.{field}', brief['findings'])
                require(name not in others, f'{name}.{field} cannot refer to itself')
    require(LENSES <= lenses, f'Unsurveyed lenses {sorted(LENSES - lenses)}')
    tested = set()
    for name, probe in registry(brief['probes'], 'probes').items():
        fields(probe, f'probe {name}', ['history', 'observed', 'exercises', 'expect'], ['after'])
        text(probe['history'], f'{name}.history')
        require(isinstance(probe['observed'], dict), f'{name}.observed must be an object')
        tested.update(ids(probe['exercises'], f'{name}.exercises', brief['findings']))
        expected = registry(probe['expect'], f'{name}.expect')
        unknown = set(expected).difference(brief['questions'])
        require(not unknown, f'{name} tests unknown questions {sorted(unknown)}')
        require(not human_probe(brief, probe) or set(expected) <= set(private),
                f'{name} mixes app and human-only questions. Separate the probes.')
    missing = set(brief['findings']) - tested
    require(not missing, f'No probe for findings {sorted(missing)}')


def index_rules(brief, design):
    fields(design, 'design', ['scope', 'variables', 'rules', 'answers', 'projection'])
    require(design['scope'] == brief['scope'], 'Brief and design disagree on scope')
    variables = registry(design['variables'], 'variables', empty=True)
    for name, domain in variables.items():
        text(domain, f'variable {name}')
    fields(design['rules'], 'rules', brief['findings'])
    fields(design['answers'], 'answers', brief['questions'])
    fields(design['projection'], 'projection', brief['probes'])
    writers = defaultdict(set)
    reads = {}
    gaps = set()
    referenced = set()
    for name, rule in design['rules'].items():
        at = f'rule {name}'
        require(isinstance(rule, dict), f'{at} must be an object')
        if 'exclude' in rule:
            fields(rule, at, ['exclude'])
            text(rule['exclude'], at)
            require('together' not in brief['findings'][name], f'Cannot exclude joint finding {name}')
            require('dependsOn' not in brief['findings'][name], f'Cannot exclude dependent finding {name}')
            continue
        if 'unknown' in rule:
            fields(rule, at, ['reads', 'writes', 'unknown', 'recheck'])
            text(rule['unknown'], at)
            text(rule['recheck'], f'{at}.recheck')
            gaps.add(name)
        else:
            fields(rule, at, ['reads', 'writes', 'effect'])
            text(rule['effect'], at)
        reads[name] = ids(rule['reads'], f'{at}.reads', variables, empty=True)
        referenced.update(reads[name])
        for variable in ids(rule['writes'], f'{at}.writes', variables, empty=True):
            writers[variable].add(name)
    for name, answer in design['answers'].items():
        at = f'answer {name}'
        fields(answer, at, ['reads', 'contract', 'surface', 'fit', 'why'], ['fallback', 'constant', 'reference'])
        for field in ('contract', 'surface', 'why', 'constant'):
            if field in answer:
                text(answer[field], f'{at}.{field}')
        require(answer['fit'] in ('reuse', 'compose', 'custom'), f'Invalid implementation for {name}')
        inputs = ids(answer['reads'], f'{at}.reads', variables, empty=True)
        if 'reference' in answer:
            ids(answer['reference'], f'{at}.reference', reads)
        if not inputs:
            require('reference' in answer and 'constant' in answer,
                    f'{at} with no inputs needs reference IDs and a constant reason')
        referenced.update(inputs)
    require(set(variables) == set(writers), f'No producer for {sorted(set(variables) - set(writers))}')
    require(set(variables) == referenced, f'Unused variables {sorted(set(variables) - referenced)}')
    return writers, reads, gaps


def dependencies(inputs, writers, reads, references=()):
    """Close over influences. Each reader and its direct producers form a test group."""
    reached = set()
    pending = []
    expanded = {}

    def producers(variables):
        # A shared balance may be read and written by many rules in a cycle.
        signature = frozenset(variables)
        if signature not in expanded:
            found = frozenset(writer for variable in signature for writer in writers[variable])
            pending.extend(found - reached)
            reached.update(found)
            expanded[signature] = found
        return expanded[signature]

    direct = producers(inputs)
    pending.extend(set(references) - reached)
    reached.update(references)
    groups = {direct.union(references)}
    while pending:
        name = pending.pop()
        upstream = producers(reads[name])
        groups.add(upstream if name in upstream else upstream | {name})
    return reached, groups


def check_causes(brief, writers, reads):
    # Most required influences have a direct edge. Walking the full history
    # of each such rule would copy every prefix of a long dependency chain.
    indirect = defaultdict(list)
    for rule, inputs in reads.items():
        causes = brief['findings'][rule].get('dependsOn', ())
        pending = {cause for cause in causes if not any(cause in writers[v] for v in inputs)}
        if pending:
            indirect[frozenset(inputs)].append((rule, pending))
    for inputs, claims in indirect.items():
        upstream, _ = dependencies(inputs, writers, reads)
        for rule, pending in claims:
            missing = pending - upstream
            require(not missing, f'{rule} has no path from required causes {sorted(missing)}')


def check_coverage(brief, design, explain):
    writers, reads, gaps = index_rules(brief, design)
    check_causes(brief, writers, reads)
    tests = {p: set(probe['exercises']) for p, probe in brief['probes'].items()}
    used = set()
    for q, answer in design['answers'].items():
        reached, groups = dependencies(answer['reads'], writers, reads, answer.get('reference', ()))
        used.update(reached)
        if explain:
            print(f'{q} depends on {", ".join(sorted(reached))}')
            if reached & gaps:
                print(f'  Requires fallback for {", ".join(sorted(reached & gaps))}')
        fallback = answer.get('fallback', {})
        fields(fallback, f'{q}.fallback', reached & gaps)
        exercised = defaultdict(set)
        outcomes = set()
        for p, probe in brief['probes'].items():
            if q in probe['expect']:
                outcomes.add(key(probe['expect'][q]))
                for name in probe['exercises']:
                    exercised[name].add(p)
        missing = reached.difference(exercised)
        require(not missing, f'{q} lacks probes exercising {sorted(missing)}')
        for name, expected in fallback.items():
            require(any(key(brief['probes'][p]['expect'][q]) == key(expected) for p in exercised[name]),
                    f'{q} needs a probe showing the fallback for {name}')
        if 'constant' in answer:
            require(len(outcomes) == 1, f'{q} was marked constant but its answers differ')
        else:
            require(len(outcomes) >= 2, f'{q} needs contrasting answers or a reason it is constant')
        for name in sorted(reached):
            companions = set(brief['findings'][name].get('together', []))
            if companions:
                require(companions <= reached, f'{q} omits dependencies of {name}: {sorted(companions - reached)}')
                require(any(companions <= tests[p] for p in exercised[name]),
                        f'{q} needs one probe exercising {name} together with {sorted(companions)}')
        # Check pair coverage even if the brief did not anticipate a join.
        for group in groups:
            if len(group) < 2:
                continue
            # One complete case covers all pairs, including in large cycles.
            first = min(group, key=lambda rule: len(exercised[rule]))
            if any(group <= tests[p] for p in exercised[first]):
                continue
            for name in sorted(group):
                together = set().union(*(tests[p] for p in exercised[name]))
                missing = group - together
                require(not missing, f'{q} needs a joint probe for {name} with {sorted(missing)}')
    missing = set(reads) - used
    require(not missing, f'Rules with no path to a question {sorted(missing)}')


def remember(index, inputs, value, name, message):
    previous, expected = index.setdefault(inputs, (name, key(value)))
    require(expected == key(value), f'{message} in probes {previous} and {name}')


def check_projections(brief, design):
    # O -> P and P restricted to the declared inputs of q -> answer(q).
    seen, outputs = {}, {}
    projections = design['projection']
    for name, probe in brief['probes'].items():
        private = human_probe(brief, probe)
        observation = (private, key(probe['observed']))
        state = projections[name]
        variables = {v for q in probe['expect'] for v in design['answers'][q]['reads']}
        fields(state, f'projection {name}', variables)
        if not variables and not private:
            require(not probe['observed'], f'{name} supplies data to an input-free reference')
        for variable, value in state.items():
            remember(seen, (observation, variable), value, name,
                     f'Identical observations give different {variable} values')
        for q, answer in probe['expect'].items():
            inputs = {v: state[v] for v in design['answers'][q]['reads']}
            remember(outputs, (q, key(inputs)), answer, name, f'Indistinguishable inputs require different {q} answers')

    updates = {}
    for name, probe in brief['probes'].items():
        if 'after' not in probe:
            continue
        edge = probe['after']
        fields(edge, f'{name}.after', ['probe', 'via'], ['input'])
        prior = edge['probe']
        require(isinstance(prior, str) and prior in projections and prior != name,
                f'{name}.after needs a different existing probe')
        require(set(probe['expect']).intersection(brief['probes'][prior]['expect']),
                f'{prior} and {name} need a common question')
        via = ids(edge['via'], f'{name}.after.via', probe['exercises'])
        permitted = set()
        for rule in via:
            require('writes' in design['rules'][rule], f'{name} cannot apply excluded rule {rule}')
            permitted.update(design['rules'][rule]['writes'])
        before, after = projections[prior], projections[name]
        for v in set(before).intersection(after) - permitted:
            require(key(before[v]) == key(after[v]), f'{prior} to {name} changes {v} without a declared writer')
        if 'input' in edge:
            # The update includes observable outcomes. A hidden event or the
            # name of a test must never supply a missing piece of memory.
            require(isinstance(edge['input'], dict), f'{name}.after.input must be an object')
            if not before and not after and not human_probe(brief, probe):
                require(not edge['input'], f'{name}.after supplies data to an input-free reference')
            event = (human_probe(brief, probe), key(before), key(edge['input']))
            for variable, value in after.items():
                remember(updates, (event, variable), value, name,
                         f'Same state and update require different {variable} values')


def app_inputs(brief):
    return {name: probe['observed'] for name, probe in brief['probes'].items() if not human_probe(brief, probe)}


def payload(value):
    """Serialize already validated observations without converting exact decimals to floats."""
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, dict):
        return '{' + ','.join(json.dumps(k) + ':' + payload(v) for k, v in value.items()) + '}'
    if isinstance(value, list):
        return '[' + ','.join(map(payload, value)) + ']'
    return json.dumps(value, allow_nan=False)


def compare(brief, design, results):
    inputs = app_inputs(brief)
    fields(results, 'observed results', inputs)
    for name in inputs:
        probe = brief['probes'][name]
        row = results[name]
        fields(row, f'result {name}', ['projection', 'answers'])
        for part, expected in [('projection', design['projection'][name]), ('answers', probe['expect'])]:
            fields(row[part], f'{name}.{part}', expected)
            for field, value in expected.items():
                require(key(row[part][field]) == key(value), f'App disagrees at {name}.{part}.{field}')


def check(brief, design, results=None, explain=False):
    survey(brief)
    check_coverage(brief, design, explain)
    check_projections(brief, design)
    if results is not None:
        compare(brief, design, results)


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('brief', type=Path, help='independent source findings, questions and expected probes')
    parser.add_argument('design', type=Path, help='mechanics, answer contracts and retained distinctions')
    parser.add_argument('--results', type=Path, help='compare actual projected inputs and answers for every app probe')
    parser.add_argument('--inputs', action='store_true', help='emit only app probe IDs and their public inputs as JSON')
    parser.add_argument('--explain', action='store_true', help='list all findings that influence each question')
    args = parser.parse_args()
    if args.inputs and (args.results or args.explain):
        parser.error('Use --inputs on its own to emit just the app inputs.')
    try:
        brief, design = load(args.brief), load(args.design)
        results = load(args.results) if args.results else None
        require(not args.results or results is not None, 'Expected an object of observed results')
        check(brief, design, results, args.explain)
        if args.inputs:
            print(payload(app_inputs(brief)))
            return
    except (OSError, ValueError, InvalidOperation, RecursionError) as exc:
        parser.error(str(exc))
    def count(noun, n):
        return f'{n} {noun}' if n == 1 else f'{n} {noun}s'

    print(f'Checked {count("finding", len(brief["findings"]))}, {count("question", len(brief["questions"]))} '
          f'and {count("probe", len(brief["probes"]))}.')
    print('Submitted app results agree on the app probes.' if args.results else
          'Design only. No app results compared.')
    if brief.get('humanOnly'):
        people = len(brief['probes']) - len(app_inputs(brief))
        print(f'Checked {count("human-only probe", people)} for design consistency. Rehearse separately off device.')
    print('Review source coverage, model validity and untested situations separately.')


if __name__ == '__main__':
    main()
