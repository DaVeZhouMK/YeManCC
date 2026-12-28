import hashlib
import json
from pathlib import Path
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from check_win5_isolation_field import action_window, check_field, validate_operator_cycle
from convert_win5_operator_note import load_paired_template, read_template
from fixtures.sleep_residency.output_scope import fixture_temporary_directory


FULL = '''```text
设备日期 / UTC 偏移：2026-12-08 / +08:00
游戏 / 显示模式：Example / 全屏
是否同一游戏进程：是
普通隔离：开
虚拟手柄：关
高频日志：关
测试按键：右
打开前按键时间：12:20:21       游戏：有响应
发出打开动作时间：12:20:23
浮层打开时按键时间：12:20:23   YMCC：无响应；游戏：有响应
发出关闭动作时间：12:20:29
关闭后按键时间：12:20:33.002   游戏：无响应
按下导出时间：12:20:42
未复现或其他现象：不用于推断结构化值
```'''


class TemplateTests(unittest.TestCase):
    def parsed(self, text):
        return read_template(text, zip_sha256='a'*64)

    def test_identity_only_keeps_archive_result_when_optional_note_is_rejected(self):
        from check_win5_isolation_field import check_field_identity

        with fixture_temporary_directory(Path(__file__).absolute().parents[1], prefix='win5-note-preflight-', single_slot=True) as scratch:
            root = Path(scratch)
            archive, text = root / 'export.zip', root / 'note.txt'
            with ZipFile(archive, 'w') as output:
                output.writestr('fixture.txt', 'original')
            sha = hashlib.sha256(archive.read_bytes()).hexdigest()
            identities = ('running-marker-mismatch', 'matching-same-writer-executing-marker')
            for running in identities:
                def identity(_delivery, _archive):
                    return dict(state='field-build-unqualified', fieldIdentity=dict(
                        zipSha256=sha, runningNativeBuildV1=dict(state=running)))

                for note in (root / 'missing.txt', text):
                    text.write_text('原始回传 ZIP SHA-256：' + '0'*64 + '\n' + FULL, encoding='utf-8')
                    with self.subTest(running=running, note=note.name), patch(
                            'check_win5_isolation_field._identity_report', side_effect=identity):
                        baseline = check_field_identity(root, archive)
                        report = check_field_identity(root, archive, operator_note=note)
                        self.assertEqual(report.pop('operatorNoteWithoutWindowV1'), dict(
                            state='note-unreadable-or-unqualified', retainedOverlayJoinV1='not-evaluated'))
                        self.assertEqual(report, baseline)

    def test_retired_delivery_identity_labels_do_not_replace_archive_identity(self):
        legacy = (f'测试包 ZIP SHA-256（应为 `{"b"*64}`）：{"c"*64}\n'
                  f'导出 `runningNativeBuild.compiledMarker`（应为 `YMCC-NATIVE-BUILD:v1:{"d"*64}`）：claimed\n'
                  'marker writer PID / birth 与 exportOperation PID / birth 一致：是\n'
                  '原始回传 ZIP SHA-256：')
        for claimed in ('', '未记录', 'A'*64):
            with self.subTest(claimed=claimed):
                self.assertEqual(self.parsed(legacy + claimed + '\n' + FULL), self.parsed(FULL))
        for claimed in ('b'*64, 'not-a-hash'):
            with self.subTest(claimed=claimed), self.assertRaisesRegex(ValueError, 'SHA-256'):
                self.parsed(legacy + claimed + '\n' + FULL)
        with self.assertRaisesRegex(ValueError, '重复'):
            self.parsed(legacy + '\n原始回传 ZIP SHA-256：\n' + FULL)
        with self.assertRaises(ValueError):
            self.parsed('任意身份声明：approved\n' + FULL)

    def test_current_personas_stay_distinct_across_models_and_display_modes(self):
        for model in ('Win5', 'ROG Ally X', 'Xbox ROG Ally X', '\u58f9\u53f7\u672c X2'):
            for mode in ('\u666e\u901a\u524d\u53f0', 'Xbox \u5168\u5c4f'):
                for label, expected in (('\u5173\u95ed', 'disabled'), ('SteamDeck', 'steamdeck'),
                                        ('PS5', 'dualsense-edge'), ('Xbox', 'elite')):
                    with self.subTest(model=model, mode=mode, persona=label):
                        switch = '\u5173' if expected == 'disabled' else '\u5f00'
                        note = self.parsed(f'\u673a\u578b\uff1a{model}\n\u6e38\u620f / \u663e\u793a\u6a21\u5f0f\uff1aExample / {mode}\n'
                                           f'\u865a\u62df\u624b\u67c4\uff1a{switch}\n\u865a\u62df\u624b\u67c4\u7c7b\u578b\uff1a{label}')
                        context, _ = validate_operator_cycle(note)
                        self.assertEqual(context['reportedDeviceModelV1'], model)
                        self.assertEqual(context['reportedVirtualControllerTypeV1'], expected)
                        self.assertEqual(context['displayMode'], mode)
                        self.assertIn('operator-reported', context['scope'])

    def test_persona_never_infers_switch_or_accepts_contradictory_selection(self):
        old, _ = validate_operator_cycle(self.parsed(FULL))
        self.assertNotIn('reportedDeviceModelV1', old)
        self.assertNotIn('reportedVirtualControllerTypeV1', old)
        unknown, _ = validate_operator_cycle(self.parsed('\u673a\u578b\uff1a\u672a\u8bb0\u5f55\n\u865a\u62df\u624b\u67c4\u7c7b\u578b\uff1a\u4e0d\u786e\u5b9a'))
        self.assertNotIn('reportedDeviceModelV1', unknown)
        self.assertNotIn('reportedVirtualControllerTypeV1', unknown)
        only_type, _ = validate_operator_cycle(self.parsed('\u865a\u62df\u624b\u67c4\u7c7b\u578b\uff1aXbox Elite'))
        self.assertEqual(only_type['reportedVirtualControllerTypeV1'], 'elite')
        self.assertEqual(only_type['reportedSettings']['virtualController'], 'unknown')
        for switch, label in (('\u5173', 'PS5'), ('\u5f00', '\u5173\u95ed')):
            note = self.parsed(f'\u865a\u62df\u624b\u67c4\uff1a{switch}\n\u865a\u62df\u624b\u67c4\u7c7b\u578b\uff1a{label}')
            with self.subTest(switch=switch, label=label), self.assertRaisesRegex(ValueError, 'contradicts'):
                validate_operator_cycle(note)
        for label in ('Xbox 360', 'SteamDeck / PS5'):
            with self.subTest(label=label), self.assertRaises(ValueError):
                self.parsed(f'\u865a\u62df\u624b\u67c4\u7c7b\u578b\uff1a{label}')
        raw = self.parsed(FULL)
        for key, value in (('deviceModel', ''), ('deviceModel', 'a'*161), ('deviceModel', 3),
                           ('virtualControllerType', []), ('virtualControllerType', 'xbox360')):
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                validate_operator_cycle(dict(raw, **{key:value}))

    def test_complete_template_preserves_precision_and_ties(self):
        n = self.parsed(FULL)
        self.assertEqual(n['times']['overlayOpen'], '2026-12-08T12:20:23+08:00')
        self.assertEqual(n['times']['returnPress'], '2026-12-08T12:20:33.002+08:00')
        self.assertEqual(n['responses'], dict(baselineGame='responded',overlayYmcc='no-response',overlayGame='responded',returnGame='no-response'))
        self.assertEqual(n['settings'],dict(ordinaryIsolation='on', virtualController='off', highFrequencyLogs='off'))
        context, times = validate_operator_cycle(n, *action_window('2026-12-08T12:20:20+08:00','2026-12-08T12:20:42+08:00'))
        self.assertEqual(context['reportedClockTiesV1'],[['overlayOpen','overlayPress']])
        self.assertEqual(context['reportedTestButtonV1'], '右')
        self.assertEqual(context['reportedOtherObservationV1'],
                         dict(state='retained', text='不用于推断结构化值'))
        self.assertEqual(times['returnPress'].microsecond,2000)
        self.assertTrue(n['sameGameInstance'])

    def test_other_observation_is_bounded_and_never_fills_responses(self):
        bounds = action_window('2026-12-08T12:20:20+08:00','2026-12-08T12:20:42+08:00')
        n = self.parsed('未复现或其他现象：' + '现' * 513)
        context, _ = validate_operator_cycle(n, *bounds)
        self.assertEqual(context['reportedOtherObservationV1'], dict(state='truncated', text='现' * 512))
        self.assertEqual(set(context['reportedResponses'].values()), {'unknown'})
        for value in ('未记录', ''):
            n = self.parsed('未复现或其他现象：' + value)
            self.assertNotIn('reportedOtherObservationV1', validate_operator_cycle(n, *bounds)[0])

    def test_test_button_is_optional_context_not_a_label_to_infer(self):
        bounds = action_window('2026-12-08T12:20:20+08:00','2026-12-08T12:20:42+08:00')
        converted = self.parsed(FULL.replace('测试按键：右', '测试按键：未记录'))
        self.assertIsNone(converted['testButton'])
        self.assertNotIn('reportedTestButtonV1', validate_operator_cycle(converted, *bounds)[0])
        converted.pop('testButton')
        self.assertNotIn('reportedTestButtonV1', validate_operator_cycle(converted, *bounds)[0])
        for value in (False, ' ', 'a'*161, 'left\nright'):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, 'testButton'):
                validate_operator_cycle(dict(converted, testButton=value), *bounds)

    def test_missing_times_and_partial_responses_are_independent(self):
        n = self.parsed('是否同一游戏进程：不确定\n浮层打开时按键时间：未记录 YMCC：无响应；游戏：没观察\n关闭后按键时间：游戏：有响应')
        self.assertEqual(set(n['times'].values()),{None})
        self.assertEqual(n['responses'],dict(baselineGame='unknown',overlayYmcc='no-response',overlayGame='unknown',returnGame='responded'))
        self.assertEqual(set(n['settings'].values()),{'unknown'})
        self.assertIsNone(n['sameGameInstance'])

    def test_coarse_or_unbound_times_do_not_erase_responses(self):
        n = self.parsed('打开前按键时间：12:20:21 游戏：有响应\n发出关闭动作时间：12:21')
        self.assertIsNone(n['times']['baselinePress'])
        self.assertIsNone(n['times']['overlayClose'])
        self.assertEqual(n['responses']['baselineGame'],'responded')
        self.assertEqual(n['conversionV1']['unjoinedClockLabels'],{
            '打开前按键时间':dict(rawLabel='12:20:21',reason='missing-device-date-or-offset'),
            '发出关闭动作时间':dict(rawLabel='12:21',reason='minute-precision-only')})
        bounds = action_window('2026-12-08T12:20:20+08:00','2026-12-08T12:20:42+08:00')
        context, times = validate_operator_cycle(n, *bounds)
        self.assertIsNone(times['baselinePress'])
        self.assertIsNone(times['overlayClose'])
        self.assertEqual(context['reportedUnjoinedClockLabelsV1'], {
            'baselinePress': dict(rawLabel='12:20:21', reason='missing-device-date-or-offset'),
            'overlayClose': dict(rawLabel='12:21', reason='minute-precision-only')})
        n['times']['baselinePress'] = '2026-12-08T12:20:21+08:00'
        n['conversionV1']['unjoinedClockLabels']['发出关闭动作时间']['rawLabel'] = '25:61'
        context, times = validate_operator_cycle(n, *bounds)
        self.assertIsNotNone(times['baselinePress'])
        self.assertIsNone(times['overlayClose'])
        self.assertNotIn('reportedUnjoinedClockLabelsV1', context)

    def test_explicit_full_time_without_header(self):
        n = self.parsed('发出打开动作时间：2026-12-09T00:03:02.001-08:00')
        self.assertEqual(n['times']['overlayOpen'],'2026-12-09T00:03:02.001-08:00')

    def test_no_offset_inference_and_invalid_or_conflicting_labels_reject(self):
        for note in ('发出打开动作时间：25:20:23', '设备日期 / UTC 偏移：2026-12-08 / -00:00',
                     '设备日期 / UTC 偏移：2026-02-31 / +08:00',
                     '设备日期 / UTC 偏移：2026-12-08 / +08:00\n发出打开动作时间：2026-12-08T12:20:23+09:00',
                     '设备日期 / UTC 偏移：2026-12-08 / +08:00\n发出打开动作时间：12:60',
                     '普通隔离：开 / 关 / 不确定','虚拟手柄：关\n虚拟手柄：开',
                     '打开前按键时间：游戏：有响应；游戏：无响应','请随意填写'):
            with self.subTest(note=note), self.assertRaises(ValueError):
                self.parsed(note)

    def test_unchanged_validator_rejects_inconsistent_action_window(self):
        n = self.parsed(FULL)
        with self.assertRaisesRegex(ValueError,'contain all'):
            validate_operator_cycle(n, *action_window('2026-12-08T12:20:24+08:00','2026-12-08T12:20:42+08:00'))

    def test_tied_return_and_export_keep_observation_without_inventing_window(self):
        from check_win5_isolation_field import check_field_identity

        with fixture_temporary_directory(Path(__file__).absolute().parents[1], prefix='win5-tied-note-', single_slot=True) as scratch:
            root = Path(scratch)
            archive, text = root / 'export.zip', root / 'note.txt'
            with ZipFile(archive, 'w') as output:
                output.writestr('fixture.txt', 'original')
            text.write_text(FULL.replace('12:20:33.002', '12:20:42'), encoding='utf-8')
            note = load_paired_template(archive, text)
            for end in ('12:20:42', '12:20:43'):
                with self.subTest(end=end), self.assertRaisesRegex(ValueError, 'exclude the reported export'):
                    validate_operator_cycle(note, *action_window('2026-12-08T12:20:20+08:00',
                                                                 f'2026-12-08T{end}+08:00'))
            identity = dict(fieldIdentity=dict(zipSha256=note['fieldZipSha256'], runningNativeBuildV1=dict(
                state='matching-same-writer-executing-marker')))
            with patch('check_win5_isolation_field._identity_report', return_value=identity):
                report = check_field_identity(root, archive, operator_note=text)
            retained = report['operatorNoteWithoutWindowV1']
            self.assertEqual(retained['state'], 'retained-without-window')
            self.assertIn(['returnPress', 'exportRequested'], retained['reportedClockTiesV1'])
            self.assertEqual(retained['reportedResponses']['returnGame'], 'no-response')
            self.assertEqual(retained['retainedOverlayJoinV1'], 'not-evaluated')
            self.assertNotIn('operatorWindow', report)
            self.assertEqual(report['nextEvidenceDecisionV1']['highFrequency'], 'keep-off')

    def test_direct_note_matches_json_and_withholds_payload_on_archive_drift(self):
        bounds = ('2026-12-08T12:20:20+08:00', '2026-12-08T12:20:42+08:00')
        with fixture_temporary_directory(Path(__file__).absolute().parents[1], prefix='win5-text-intake-', single_slot=True) as scratch:
            root = Path(scratch)
            archive, text, sidecar = (root / name for name in ('export.zip', 'note.txt', 'note.json'))
            with ZipFile(archive, 'w') as output:
                output.writestr('fixture.txt', 'original')
            raw = FULL.replace('虚拟手柄：关', '机型：ROG Ally X\n虚拟手柄：关\n虚拟手柄类型：关闭').encode('utf-8-sig')
            text.write_bytes(raw)
            converted = load_paired_template(archive, text)
            sidecar.write_text(json.dumps(converted), encoding='utf-8')
            original_sha = hashlib.sha256(archive.read_bytes()).hexdigest()
            self.assertEqual(converted['fieldZipSha256'], original_sha)

            def identity(_delivery, field):
                return dict(state='field-build-unqualified', fieldIdentity=dict(
                    zipSha256=hashlib.sha256(field.read_bytes()).hexdigest(), state='native-digest-mismatch'))

            with patch('check_win5_isolation_field._identity_report', side_effect=identity):
                direct = check_field(root, archive, None, *bounds, operator_note=text)
                legacy = check_field(root, archive, None, *bounds, operator_cycle=sidecar)
            from check_win5_isolation_field import check_field_identity
            text.write_text('浮层打开时按键时间：未记录 YMCC：无响应；游戏：没观察', encoding='utf-8')
            with patch('check_win5_isolation_field._identity_report', side_effect=identity):
                no_window = check_field_identity(root, archive, operator_note=text)
            retained = no_window['operatorNoteWithoutWindowV1']
            self.assertEqual(retained['state'], 'retained-without-window')
            self.assertEqual(retained['reportedResponses']['overlayYmcc'], 'no-response')
            self.assertEqual(retained['reportedResponses']['overlayGame'], 'unknown')
            self.assertEqual(set(retained['reportedTimes'].values()), {None})
            self.assertEqual(retained['retainedOverlayJoinV1'], 'not-evaluated')
            self.assertNotIn('operatorWindow', no_window)
            self.assertEqual(no_window['nextEvidenceDecisionV1']['highFrequency'], 'keep-off')
            text.write_bytes(raw)
            provenance = direct['operatorCycleV1'].pop('operatorNoteBindingV1')
            self.assertEqual(provenance['noteSha256'], hashlib.sha256(raw).hexdigest())
            self.assertEqual(direct, legacy)
            self.assertEqual(direct['operatorCycleV1']['reportedDeviceModelV1'], 'ROG Ally X')
            self.assertEqual(direct['operatorCycleV1']['reportedVirtualControllerTypeV1'], 'disabled')
            self.assertEqual(direct['nextEvidenceDecisionV1']['highFrequency'], 'keep-off')

            def replace(delivery, field):
                with ZipFile(field, 'w') as output:
                    output.writestr('fixture.txt', 'replacement')
                return identity(delivery, field)

            with patch('check_win5_isolation_field._identity_report', side_effect=replace):
                drifted = check_field(root, archive, None, *bounds, operator_note=text)
            cycle = drifted['operatorCycleV1']
            self.assertEqual(cycle['state'], 'field-zip-sha-mismatch')
            self.assertTrue({'operatorNoteBindingV1', 'reportedResponses', 'reportedTimes', 'reportedOtherObservationV1',
                             'reportedDeviceModelV1', 'reportedVirtualControllerTypeV1'}.isdisjoint(cycle))
            def swap_again(delivery, field):
                with ZipFile(field, 'w') as output:
                    output.writestr('fixture.txt', 'second replacement')
                return identity(delivery, field)

            with patch('check_win5_isolation_field._identity_report', side_effect=swap_again):
                no_window = check_field_identity(root, archive, operator_note=text)
            self.assertEqual(no_window['operatorNoteWithoutWindowV1'], dict(
                state='field-zip-sha-mismatch', retainedOverlayJoinV1='not-evaluated'))
            with self.assertRaisesRegex(ValueError, 'only one'):
                check_field(root, archive, None, *bounds, operator_note=text, operator_cycle=sidecar)


if __name__ == '__main__':
    unittest.main()
