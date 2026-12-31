#!/usr/bin/env python3
"""Copy the portable stack into a new workspace directory without touching an existing save."""
import argparse
import html
import json
import re
import runpy
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / 'scripts'
SOURCE = ROOT / 'assets' / 'local'
TOOLS = ('check_coverage.py', 'check_design.py', 'check_evidence.py', 'check_planning.py', 'check_timing.py')
CONFIG = (
    'compose.yaml',
    'package.json',
    'package-lock.json',
    'src/save.js',
    'data/guide.json',
    '.env.example',
)


# Ship only the known scaffold. A global installation can be read-only and
# can contain machine-specific files that must never follow it into a project.
SCAFFOLD = (
    *CONFIG,
    'Dockerfile',
    'index.html',
    'vite.config.js',
    '.dockerignore',
    '.gitignore',
    '.prettierrc.json',
    'convex/journey.js',
    'convex/schema.js',
    'data/coverage.json',
    'data/evidence-markers.json',
    'data/evidence-fork.json',
    'data/evidence-valley.json',
    'public/.gitkeep',
    'ops/deploy.sh',
    'ops/local-volume.sh',
    'ops/verify-local.sh',
    'ops/browser.cjs',
    'ops/browser-engines.cjs',
    'ops/save-digest.mjs',
    'ops/verify-ui.cjs',
    'ops/verify-example.cjs',
    'ops/check-catalog.mjs',
    'ops/interactions.mjs',
    'ops/strategy.mjs',
    'tests/strategy.test.js',
    'tests/retry-policies.test.js',
    'tests/example.js',
    'tests/catalog.test.js',
    'tests/browser-engines.test.js',
    'tests/authoring.test.js',
    'tests/guidance.test.js',
    'tests/help.test.js',
    'src/guidance.js',
    'src/lookup.js',
    'src/lookup.jsx',
    'src/lookup.css',
    'src/duration.js',
    'src/records-view.js',
    'src/records-ui.jsx',
    'src/records.css',
    'tests/records-view.test.js',
    'tests/lookup.test.js',
    'tests/phone.test.js',
    'src/guide-cards.jsx',
    'tests/portable.test.js',
    'tests/route-safety.test.js',
    'tests/generated-routes.test.js',
    'src/routes.js',
    'server/credits.js',
    'tests/credits.test.js',
    'server/catalog.js',
    'ops/verify-save.mjs',
    'server/backend.js',
    'server/paged-reads.js',
    'server/journal.js',
    'server/deadlines.js',
    'server/events.js',
    'server/index.js',
    'src/recovery.js',
    'src/backup-panel.jsx',
    'src/playthroughs.jsx',
    'src/sync.css',
    'src/outbox.js',
    'src/scope.js',
    'src/sync-ui.jsx',
    'server/changes.js',
    'server/playthroughs.js',
    'server/possible-worlds.js',
    'ops/export-evidence.mjs',
    'ops/verify-runs.mjs',
    'tests/entailment.test.js',
    'tests/outbox.test.js',
    'tests/journal-undo.test.js',
    'server/scenarios.js',
    'tests/scenarios.test.js',
    'src/map-pins.js',
    'tests/map-pins.test.js',
    'server/contexts.js',
    'server/chronology.js',
    'src/fieldwork.js',
    'src/fieldwork.jsx',
    'src/fieldwork.css',
    'src/focus.js',
    'tests/fieldwork.test.js',
    'tests/game-patterns.test.js',
    'src/decisions.jsx',
    'tests/routes.test.js',
    'data/planning.json',
    'server/visibility.js',
    'src/visibility-store.js',
    'tests/visibility.test.js',
    'server/logic.js',
    'server/progress.js',
    'server/store.js',
    'src/app.jsx',
    'src/media.jsx',
    'src/deadlines.jsx',
    'src/disclosure.js',
    'src/spoilers.js',
    'src/planner.js',
    'src/style.css',
    'tests/contracts.test.js',
    'tests/deadlines.test.js',
    'tests/elapsed-decisions.test.js',
    'tests/save-transport.test.js',
    'tests/spoilers.test.js',
)


def game_input(directory, deployment, folder):
    """Accept only the declared public catalog inputs. Never load game code."""
    coverage = runpy.run_path(str(SCRIPTS / 'check_coverage.py'))
    load, verify = coverage['load'], coverage['verify']
    check = runpy.run_path(str(SCRIPTS / 'check_planning.py'))['check']

    directory = directory.expanduser()
    if directory.is_symlink():
        raise ValueError('Supply a directory, not a link to another catalog.')
    source = directory.resolve(strict=True)
    if not source.is_dir():
        raise ValueError('--catalog needs a directory with guide.json and its ledgers.')
    catalog_files = runpy.run_path(str(SCRIPTS / 'check_evidence.py'))['catalog_files']
    inputs = catalog_files(source, 'guide.json', 'coverage.json', 'planning.json')
    # Preflight and copy the same snapshot, even if an author keeps editing.
    for file in inputs:
        shutil.copyfile(file, folder / file.name)
    inputs = [folder / p.name for p in inputs]
    game, ledger, planning = [load(p) for p in inputs[:3]]
    if game.get('fixture', False) is not False or game.get('title') == 'Journey starter':
        raise ValueError('The calibration example is not a game catalog.')
    if game.get('slug', deployment) != deployment:
        raise ValueError('The catalog slug must match the requested deployment or be omitted.')
    if 'roster' not in ledger:
        raise ValueError('Supply an independent coverage.roster for every step and award.')
    if 'trophies' in game:
        raise ValueError('Use awards for the roster and each platform’s native award label.')
    verify(game, ledger)
    check(planning)
    game.update(slug=deployment, fixture=False)
    node = shutil.which('node')
    if not node:
        raise ValueError('The catalog preflight needs Node. Run generation in a development environment with Node.')
    def run(*command):
        result = subprocess.run(command, cwd=SOURCE, capture_output=True, text=True)
        if result.returncode:
            raise ValueError(result.stderr or result.stdout or 'The game failed a preflight check.')
        return result.stdout

    media = {}
    for name in json.loads(run(node, SOURCE / 'ops/check-catalog.mjs', folder, source, '--list-media')):
        relative = Path(name.removeprefix('/'))
        asset = source / relative
        if (relative.is_absolute() or relative.parts[0] != 'media' or asset.resolve() != asset
                or not asset.is_file() or not asset.is_relative_to(source)):
            raise ValueError(f'Invalid media reference: {name}')
        media['public/' + relative.as_posix()] = asset
    run(sys.executable, '-I', '-B', SCRIPTS / 'check_evidence.py', '--runtime', '--guide', folder / 'guide.json')
    return game, {f'data/{p.name}': p.read_bytes() for p in inputs[1:]}, media


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('destination', type=Path)
    parser.add_argument('--slug', help='unique game and edition, required for an application')
    parser.add_argument('--port', type=int, help='host port for an application (default 4173)')
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument('--catalog', type=Path, help='authored game directory with guide, coverage, planning and evidence JSON')
    modes.add_argument('--example', action='store_true', help='isolated fictional calibration project')
    modes.add_argument('--prepare-adapter', action='store_true',
                       help='editable generator and starter for a game needing a new mechanic')
    args = parser.parse_args()
    if args.prepare_adapter and (args.slug is not None or args.port is not None):
        parser.error('Choose the deployment slug and port when generating the final app.')
    if not args.prepare_adapter and (
        not args.slug or
        not re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*', args.slug)
        or len(args.slug) > 48
        or args.slug == 'starter'
    ):
        parser.error('Use a short, lowercase, hyphenated deployment slug.')
    if args.port is None:
        args.port = 4173
    if not 1024 <= args.port <= 65535:
        parser.error('Choose an unprivileged host port.')
    path = args.destination.expanduser()
    target = path.resolve()
    if path.is_symlink() or target.exists() or ROOT in target.parents:
        parser.error('Choose a new path outside the skill. Upgrade existing projects in place.')

    if args.prepare_adapter:
        files = {'assets/local/' + name: SOURCE / name for name in SCAFFOLD}
        files.update({'scripts/' + name: SCRIPTS / name for name in (*TOOLS, 'create_project.py')})
    else:
        files = {name: SOURCE / name for name in SCAFFOLD}
        files.update({'ops/' + name: SCRIPTS / name for name in TOOLS})
    for file in files.values():
        if not file.is_file() or file.resolve() != file:
            parser.error(f'Incomplete skill installation. Restore {file.relative_to(ROOT)}.')
    for file in SOURCE.rglob('*'):
        if file.is_symlink() or file.name in {'.env', '.git', '.convex', 'dist', 'node_modules'}:
            parser.error(f'Use a clean packaged starter. Unexpected {file.relative_to(ROOT)}.')
    deployment = None if args.prepare_adapter else 'journey-' + args.slug
    game = None
    if args.catalog:
        try:
            with tempfile.TemporaryDirectory(prefix='journey-input-') as tmp:
                game, inputs, media = game_input(args.catalog, deployment, Path(tmp).resolve())
        except (KeyError, IndexError, TypeError, ValueError, OSError, OverflowError, AttributeError) as exc:
            parser.error(f'Game preflight failed. {exc}')
        for name in list(files):
            if name.startswith('data/'):
                files.pop(name)
        for name in ('guide.json', 'planning.json'):
            files['tests/fictional/' + name] = SOURCE / 'data' / name
        files.update(media)
    target.mkdir(parents=True)
    for name, file in files.items():
        destination = target / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        # Do not copy directory or file permissions from the installation.
        shutil.copyfile(file, destination)
        if file.suffix in {'.sh', '.py'}:
            destination.chmod(destination.stat().st_mode | 0o100)
    if args.prepare_adapter:
        print('Prepared an editable generator in', target)
        print('Extend the model, interfaces and checks here. Generate the app separately with this copy’s '
              'scripts/create_project.py and the real --catalog.')
        return
    (target / 'data').mkdir(exist_ok=True)
    if game:
        for name, contents in inputs.items():
            (target / name).write_bytes(contents)
        catalog = target / 'data/guide.json'
        catalog.write_text(json.dumps(game, ensure_ascii=False, indent=2, allow_nan=False) + '\n', encoding='utf-8')
        page = target / 'index.html'
        page.write_text(page.read_text(encoding='utf-8').replace('Journey starter', html.escape(game['title'])), encoding='utf-8')
    for name in CONFIG:
        if game and name == 'data/guide.json':
            continue
        file = target / name
        raw = file.read_text(encoding='utf-8')
        if name == 'compose.yaml':
            raw = raw.replace('APP_PORT:-4173', 'APP_PORT:-' + str(args.port))
        if name == '.env.example':
            raw = raw.replace('APP_PORT=4173', 'APP_PORT=' + str(args.port))
        file.write_text(raw.replace('journey-starter', deployment), encoding='utf-8')
    print('Created', target, 'for', deployment, 'on port', args.port)
    mode = ' --release' if game else ''
    print(
        f'Verify the output with node ops/check-catalog.mjs{mode}, python3 ops/check_coverage.py, '
        'python3 ops/check_planning.py, python3 ops/check_timing.py, python3 ops/check_evidence.py --runtime, '
        'python3 ops/check_evidence.py --runtime --guide data/guide.json and JOURNEY_BROWSER=1 bash ops/verify-local.sh.'
    )
    if game:
        print('Verified', game['title'], 'against its submitted ledgers and evidence cases.')
        print('Check the independent game design with python3 ops/check_design.py BRIEF DESIGN --results RESULTS.')
        print('Catalog checks cover the submitted rules only. Verify the real game flows in the isolated app.')
    else:
        print('Calibration only. This is a fictional example. Generate the real project with --catalog.')


if __name__ == '__main__':
    main()
