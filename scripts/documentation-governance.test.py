"""Behavior tests for source-preservation and candidate-scoped document review."""
import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent

def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, HERE / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

sync = load('doc_sync', 'check-docs-sync.py')
docs = load('doc_checks', 'check-documentation.py')
adr = load('adr_checks', 'check-adr-router.py')


def link_or_skip(link, target):
    try:
        link.symlink_to(target, target_is_directory=target.is_dir())
    except OSError as exc:
        if isinstance(exc, PermissionError) or getattr(exc, 'winerror', None) == 1314:
            raise unittest.SkipTest('Creating symlinks requires privileges on this host') from exc
        raise


class ContextCommands(unittest.TestCase):
    def test_both_entry_points_run_through_symlinks_and_import_silently(self):
        with tempfile.TemporaryDirectory() as tmp:
            alias = Path(tmp) / 'linked scripts'
            link_or_skip(alias, HERE)
            for name in ['adr-context.mjs', 'agent-context-router.mjs']:
                script = HERE / name
                link = Path(tmp) / name
                link_or_skip(link, script)
                real = subprocess.run(['node', script, 'check', '--json'], capture_output=True, check=True)
                for entry in [alias / name, link]:
                    with self.subTest(entry=entry):
                        ok = subprocess.run(['node', entry, 'check', '--json'], capture_output=True, check=True)
                        self.assertTrue(ok.stdout, 'A zero exit without a report is not success')
                        self.assertEqual(json.loads(ok.stdout), json.loads(real.stdout))
                        self.assertIs(json.loads(ok.stdout)['ok'], True)
                        bad = subprocess.run(['node', entry, '--bad', '--json'], capture_output=True)
                        self.assertNotEqual(bad.returncode, 0)
                        self.assertIs(json.loads(bad.stdout or bad.stderr)['ok'], False)
                        code = f"await import({json.dumps(entry.as_uri())})"
                        imported = subprocess.run(['node', '--input-type=module', '-e', code], capture_output=True, check=True)
                        self.assertEqual(imported.stdout + imported.stderr, b'')

    def test_legacy_names_keep_positional_queries_and_error_status(self):
        for args, status in [(['素材', '检索'], 0), (['--bad'], 1)]:
            results = []
            for script in ['agent-context-pack.py', 'ai-context-pack.py']:
                r = subprocess.run([sys.executable, HERE / script, *args, '--json'], capture_output=True)
                self.assertEqual(r.returncode, status)
                self.assertIn(b'Deprecated:', r.stderr)
                self.assertIs(json.loads(r.stdout)['ok'], status == 0)
                results.append((r.stdout, r.stderr))
            self.assertEqual(*results)


class DocumentationGovernance(unittest.TestCase):
    def setUp(self):
        self.topic = {'id': 'search', 'reference': 'docs/subsystems/search.md',
                      'sources': ['src/main/search/query.ts', 'src/main/search/README.md'],
                      'source_roots': ['src/main/search/']}

    def test_unrelated_docs_or_scripts_cannot_make_source_sync_green(self):
        result = sync.assess(['src/main/search/query.ts', 'README.md', '.codeindex/module-map.json', 'docs/subsystems/other.md'], [self.topic])
        self.assertFalse(result['ok'])
        self.assertEqual(result['affected']['search'], ['src/main/search/query.ts'])

    def test_explicit_sources_win_outside_conventional_code_directories(self):
        docmap = json.loads((HERE.parent / '.codeindex/documentation-map.json').read_text())
        expected = {
            'engineering': ['.codeindex/module-map.json', '.codex/skills/verify-dam/verify.mjs'],
            'platform-release': ['.codex/skills/verify-dam/verify.mjs', '.github/workflows/cross-platform-governance.yml',
                                 'package-lock.json', 'package.json'],
            'asset-discovery': ['src/main/asset-search/asset-search-index.ts', 'src/shared/contracts/asset-search.contract.ts'],
            'library-lifecycle': ['src/shared/contracts/active-library.contract.ts', 'src/shared/contracts/work-set.contract.ts'],
        }
        paths = sorted({p for group in expected.values() for p in group})
        topics = docmap['topics'] + docmap['guides']
        result = sync.assess(paths + ['TASK.md'], topics)
        self.assertFalse(result['ok'])
        self.assertEqual(result['affected'], expected)
        verifier = '.codex/skills/verify-dam/verify.mjs'
        for owner in ('engineering', 'platform-release'):
            reference = next(t['reference'] for t in topics if t['id'] == owner)
            self.assertFalse(sync.assess([verifier, reference], topics)['ok'])
        self.assertTrue(sync.assess(paths + [t['reference'] for t in topics if t['id'] in expected], topics)['ok'])

    def test_malformed_paths_cannot_hide_changes(self):
        for path in ['', '.', './package.json', '../src', 'a//b', 'a/./b', 'a/../b', 'a/', '/src', 'C:/src', 'x\\y', 'x\0y']:
            with self.subTest(path=path), self.assertRaises(ValueError):
                sync.assess([path], [self.topic])

    def test_source_roots_and_curated_routes_must_reach_their_actual_owner(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root/'src').mkdir()
            (root/'src/test.ts').touch()
            entry = dict(self.topic, sources=['src/test.ts'], source_roots=['src/'], routes=['search'], test_profiles=[])
            routes = {'search': {'documentation': [entry['reference']]},
                      'adjacent': {'documentation': [entry['reference']]},
                      'other': {'documentation': ['docs/subsystems/other.md']}}
            self.assertEqual(docs.mapping_errors(root, entry, routes), [])
            for change in [dict(routes=['other']), dict(routes=['missing']), dict(sources=['src']),
                           dict(routes=None), dict(source_roots=''), dict(sources=[{}]), dict(test_profiles=None),
                           dict(source_roots=['gone/']), dict(source_roots=['../']),
                           dict(source_roots=['src/test.ts/']), dict(source_roots=['src'])]:
                with self.subTest(change=change):
                    self.assertTrue(docs.mapping_errors(root, {**entry, **change}, routes))
            link_or_skip(root/'alias', root/'src')
            self.assertTrue(docs.mapping_errors(root, dict(entry, sources=['alias/test.ts']), routes))

    def test_adr_indexes_reject_crossed_topics_and_ambiguous_specifications(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            index = {'topics': [{'id': 'images', 'label': 'Images'}],
                     'taskTypes': [{'id': 'review', 'label': 'Review', 'focus': 'Scope'}]}
            (root/'tasks.md').write_text('| `review` | Review | Scope |\n')
            row = '| `images` | [Images](topics/images.md) |\n'
            topics = root/'topics.md'
            topics.write_text(row)
            self.assertEqual(adr.check_navigation(root, index), [])
            topics.write_text(row.replace('images.md', 'other.md'))
            self.assertTrue(adr.check_navigation(root, index))
            specs = root/'docs/product/specs'
            specs.mkdir(parents=True)
            marker = '<a id="adr-0012"></a>'
            (specs/'images.md').write_text(marker)
            self.assertEqual(adr.detail_locations(root), {'0012': 'docs/product/specs/images.md#adr-0012'})
            (specs/'other.md').write_text(marker)
            with self.assertRaisesRegex(ValueError, 'adr-0012'):
                adr.detail_locations(root)

    def test_adr_topic_projection_preserves_prose_and_detects_wrong_rows(self):
        entry = dict(id='0001', path='docs/adr/0001-one.md', title='One',
                     classification='Core', status='not-declared', topics=['library'])
        heading = 'Human introduction\n\n| 决定 | 性质 | 声明状态 |\n| --- | --- | --- |\n'
        row = '| [0001 · One](../../0001-one.md) | Core | 原文未显式标状态 |\n'
        original = heading + row
        for before in [original, original + row, heading, original.replace('One', 'Two'),
                       original.replace('one.md', 'other.md'), original.replace('Core', 'Historical'),
                       original.replace('原文未显式标状态', 'accepted')]:
            self.assertEqual(adr.project_topic(before, 'library', [entry]), original)
        self.assertEqual(adr.project_topic(original, 'other', [entry]), heading)
        crlf = original.replace('\n', '\r\n')
        self.assertEqual(adr.project_topic(crlf.replace('One', 'Two'), 'library', [entry]), crlf)
        with self.assertRaises(ValueError):
            adr.project_topic(original + '\nKeep this note\n', 'library', [entry])

    def test_empty_candidate_is_not_assessed_but_docs_only_is(self):
        with tempfile.TemporaryDirectory() as tmp:
            paths = Path(tmp) / 'candidate.json'
            for files, mode, expected_status in [
                    ([], 'release', 1), ([], 'advisory', 0), (['TASK.md'], 'release', 0)]:
                with self.subTest(files=files, mode=mode):
                    paths.write_text(json.dumps(files))
                    result = subprocess.run([sys.executable, HERE / 'check-docs-sync.py',
                                             '--paths-file', paths, '--mode', mode, '--json'], capture_output=True)
                    self.assertEqual(result.returncode, expected_status)
                    report = json.loads(result.stdout)
                    self.assertIs(report['assessed'], bool(files))
                    self.assertIs(report['ok'], bool(files))

    def test_owning_reference_or_reasoned_unchanged_contract_is_explicit(self):
        self.assertTrue(sync.assess(['src/main/search/query.ts', 'docs/subsystems/search.md'], [self.topic])['ok'])
        result = sync.assess(['src/main/search/query.ts'], [self.topic],
                             {'search': {'contracts': 'unchanged', 'reason': 'Internal loop rewrite preserves query outcomes and authority.'}})
        self.assertTrue(result['ok'])
        self.assertFalse(sync.assess(['src/main/search/query.ts'], [self.topic], {'search': {'contracts': 'unchanged', 'reason': 'ok'}})['ok'])

    def test_new_siblings_are_scoped_and_unmapped_sources_are_observable(self):
        self.assertIn('search', sync.assess(['src/main/search/sibling.ts'], [self.topic])['affected'])
        self.assertEqual(sync.assess(['src/main/unknown/new.ts'], [self.topic])['unmapped'], ['src/main/unknown/new.ts'])
        with self.assertRaises(ValueError):
            sync.assess(['../../private/file'], [self.topic])

    def test_most_specific_owner_prevents_broad_parent_from_hiding_affected_module(self):
        parent = {'id':'host','reference':'docs/subsystems/host.md','sources':[],'source_roots':['src/main/']}
        result = sync.assess(['src/main/search/query.ts', 'docs/subsystems/host.md'], [parent, self.topic])
        self.assertEqual(set(result['affected']), {'search'})
        self.assertFalse(result['ok'])

    def test_broken_current_link_or_anchor_fails_but_literal_fenced_example_is_ignored(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root/'target.md').write_text('# Current\n\n<a id="stable"></a>\n')
            (root/'entry.md').write_text('[a](target.md#stable)\n\n```md\n[x](missing.md)\n```\n')
            self.assertEqual(docs.local_links(root, 'entry.md'), [])
            (root/'entry.md').write_text('[a](target.md#gone)\n[b](missing.md)\n')
            self.assertEqual(len(docs.local_links(root, 'entry.md')), 2)

    def test_numeric_boundaries_exceptions_and_whole_source_paragraph_survive_relocation(self):
        source = 'At most 50 items; cancellation retains committed results. [Owner](../old.md)'
        target = '<a id="p-001"></a>\n\nAt most 50 items; cancellation retains committed results. [Owner](../../new.md)\n'
        self.assertTrue(docs.paragraph_preserved(source, target, 'p-001'))
        self.assertFalse(docs.paragraph_preserved(source, target.replace('50', '500'), 'p-001'))
        self.assertFalse(docs.paragraph_preserved(source, target.replace('cancellation retains committed results.', ''), 'p-001'))
        self.assertFalse(docs.paragraph_preserved(source, target, 'p-002'))

    def test_links_cannot_read_external_markdown_through_traversal(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / 'repo'
            root.mkdir()
            (Path(tmp) / 'outside.md').write_text('# Private')
            (root / 'entry.md').write_text('[x](../outside.md#private)')
            self.assertIn('leaves owned repository scope', docs.local_links(root, 'entry.md')[0])

    def test_software_topics_and_guides_use_their_own_indexes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'docs/subsystems').mkdir(parents=True)
            (root / 'docs/agents').mkdir(parents=True)
            (root / 'docs/subsystems/README.md').write_text('[GUI](gui-shell.md)\n')
            (root / 'docs/subsystems/gui-shell.md').write_text('# GUI\n')
            (root / 'docs/agents/engineering.md').write_text('# Engineering\n')
            (root / 'CONTRIBUTING.md').write_text('[Methods](docs/agents/engineering.md)\n')
            runtime = {'id': 'gui-shell', 'reference': 'docs/subsystems/gui-shell.md'}
            guide = {'id': 'engineering', 'reference': 'docs/agents/engineering.md',
                     'index': 'CONTRIBUTING.md'}
            self.assertEqual(docs.entry_navigation_errors(root, runtime, 'subsystem'), [])
            self.assertEqual(docs.entry_navigation_errors(root, guide, 'guide'), [])
            self.assertTrue(docs.entry_navigation_errors(root, guide, 'subsystem'))
            self.assertTrue(docs.entry_navigation_errors(root, runtime, 'guide'))
            (root / 'CONTRIBUTING.md').write_text('# No guide entry\n')
            self.assertTrue(docs.entry_navigation_errors(root, guide, 'guide'))
            guide['index'] = '../private.md'
            self.assertTrue(docs.entry_navigation_errors(root, guide, 'guide'))

    def test_delivery_guide_stays_a_real_sync_consumer_outside_software_topics(self):
        guide = {'id': 'delivery', 'reference': 'docs/platform/BUILD-AND-RELEASE.md',
                 'sources': ['scripts/package.mjs'], 'source_roots': []}
        missing = sync.assess(['scripts/package.mjs', 'docs/subsystems/gui-shell.md'], [guide])
        self.assertFalse(missing['ok'])
        self.assertEqual(missing['affected'], {'delivery': ['scripts/package.mjs']})
        self.assertTrue(sync.assess(['scripts/package.mjs', guide['reference']], [guide])['ok'])

    def test_planned_subsystem_needs_visible_state_and_cannot_count_as_current(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'docs/subsystems').mkdir(parents=True)
            (root / 'docs/subsystems/README.md').write_text('[Plugin](plugin-system.md)\n')
            target = root / 'docs/subsystems/plugin-system.md'
            entry = {'id':'plugin-system','reference':'docs/subsystems/plugin-system.md',
                     'status':'target-only'}
            target.write_text('状态：目标架构／尚未交付\n')
            self.assertEqual(docs.entry_navigation_errors(root, entry, 'planned-subsystem'), [])
            self.assertTrue(docs.entry_navigation_errors(root, entry, 'subsystem'))
            target.write_text('# Plugin\n')
            self.assertTrue(docs.entry_navigation_errors(root, entry, 'planned-subsystem'))
            entry.pop('status')
            self.assertTrue(docs.entry_navigation_errors(root, entry, 'planned-subsystem'))

if __name__ == '__main__':
    unittest.main()
