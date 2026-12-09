import json
import os
from pathlib import Path
import subprocess
import sys
import unittest

from compare_display_field_snapshots import compare
from fixtures.sleep_residency.output_scope import bind_output_environment, fixture_temporary_directory


class DisplaySnapshotTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(fixture_temporary_directory(Path(__file__).absolute().parents[1],
                                                                  prefix='ymcc-display-field-'))
        self.before, self.after = (Path(directory) / name for name in ('before.json', 'after.json'))
        self.before.write_text(json.dumps(self.snapshot('before', '04:00:00', '04:00:01.0000001')))
        self.after.write_text(json.dumps(self.snapshot('after', '04:00:04', '04:00:05')))

    @staticmethod
    def snapshot(phase, start, end):
        return dict(schemaVersion=1, phase=phase, startedLocal=f'2026-12-07T{start}+08:00',
                    finishedLocal=f'2026-12-07T{end}+08:00', state='no-desktop-displays-reported', displays=[])

    def test_bracketing_accepts_equal_bounds_across_offsets(self):
        result = compare(self.before, self.after, action_window=(
            '2026-12-06T20:00:01.0000001Z', '2026-12-06T20:00:04Z'))
        self.assertEqual(result['actionWindowCheckV1']['state'], 'snapshots-bracket-window')
        self.assertEqual(result['activePaths']['state'], 'not-comparable')

    def test_overlap_keeps_differences_and_exact_fraction(self):
        result = compare(self.before, self.after, action_window=(
            '2026-12-07T04:00:01+08:00', '2026-12-07T04:00:04.0000001+08:00'))
        self.assertEqual(result['actionWindowCheckV1']['warnings'], [
            'before-snapshot-finished-after-window-start', 'after-snapshot-started-before-window-end'])
        self.assertEqual(result['desktop']['state'], 'unchanged-reported-observation')

    def test_invalid_action_bounds(self):
        with self.assertRaisesRegex(ValueError, 'end must follow'):
            compare(self.before, self.after, action_window=(
                '2026-12-07T04:00:03+08:00', '2026-12-07T04:00:02+08:00'))
        with self.assertRaisesRegex(ValueError, 'requires a date, time and UTC offset'):
            compare(self.before, self.after, action_window=(
                '2026-12-07T04:00:02', '2026-12-07T04:00:03+08:00'))

    def test_bad_active_path_keeps_desktop_difference_and_original_refs(self):
        after = json.loads(self.after.read_bytes())
        after.update(state='reported-desktop-layout', displays=[dict(deviceName='DISPLAY1', primary=True,
            bounds=dict(x=0, y=0, width=1920, height=1080))], activePathReadbackV1=dict(
                state='reported-active-paths', win32Result=0, paths=[{}]))
        self.after.write_text(json.dumps(after))
        result = compare(self.before, self.after)
        self.assertEqual(result['activePaths']['issues'], [dict(phase='after', error='malformed active path row')])
        self.assertEqual(result['activePaths']['state'], 'not-comparable')
        self.assertNotIn('added', result['activePaths'])
        self.assertEqual(result['desktop']['added'][0]['deviceName'], 'DISPLAY1')
        self.assertEqual(result['after']['finishedLocal'], after['finishedLocal'])
        env = os.environ.copy()
        bind_output_environment(self.before.parent, env)
        run = subprocess.run([sys.executable, '-B', str(Path(__file__).with_name('compare_display_field_snapshots.py')),
                              str(self.before), str(self.after)], capture_output=True, text=True, env=env)
        self.assertEqual(run.returncode, 2, run.stderr)
        self.assertEqual(json.loads(run.stdout), result)

    def test_bad_desktop_keeps_active_path_comparison(self):
        view = dict(state='no-active-paths-reported', win32Result=0, paths=[])
        for path in (self.before, self.after):
            row = dict(json.loads(path.read_bytes()), activePathReadbackV1=view)
            if path == self.before:
                row.update(state='reported-desktop-layout', displays=[{}])
            path.write_text(json.dumps(row))
        result = compare(self.before, self.after)
        self.assertEqual(result['desktop']['state'], 'not-comparable')
        self.assertEqual(result['desktop']['issues'], [dict(phase='before', error='malformed desktop display row')])
        self.assertEqual(result['activePaths']['state'], 'unchanged-reported-observation')

    def test_whole_pair_rejects_overlap_even_when_a_query_is_invalid(self):
        after = dict(json.loads(self.after.read_bytes()), startedLocal='2026-12-07T04:00:01+08:00',
                     activePathReadbackV1=[])
        self.after.write_text(json.dumps(after))
        with self.assertRaisesRegex(ValueError, 'overlap'):
            compare(self.before, self.after)
