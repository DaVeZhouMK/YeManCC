import hashlib
import json
import unittest
import warnings
import zipfile
from pathlib import Path

from check_log_field_inputs import NATIVE_BUILD_MARKER, RUNNING_NATIVE_SCOPE
from check_rog_fan_field import check_field
from fixtures.sleep_residency.output_scope import fixture_temporary_directory


class RogFieldTest(unittest.TestCase):
    def test_real_zip_identity_and_low_lane_projection(self):
        source = Path(__file__).resolve().parents[1] / 'native/main.cpp'
        digest = lambda data: hashlib.sha256(data).hexdigest()
        build = 'd' * 64
        mvid = 'a' * 32
        marker = NATIVE_BUILD_MARKER + build
        native = marker.encode() + b'\0'
        operation = dict(schema=1, id='37-400-1', writerPid=37, writerProcessCreation100ns='10',
                         ordinal='1', startedTickMs='400', scope='admitted-ordinary-log-export;diagnostic-correlation-only')
        with fixture_temporary_directory(source.parents[1], prefix='ymcc-rog-field-', single_slot=True) as tmp:
            folder = Path(tmp)
            package = folder / 'YeManCC.zip'
            members = {'fanHostSha256': 'YeManFanHost.dll', 'fanBackendSha256': 'YeManFanBackend.dll',
                       'fanPayloadManifestSha256': 'YeManFanHost.payload.json'}
            with zipfile.ZipFile(package, 'w') as z:
                z.writestr('YeManCC/YeManCC.exe', native)
                for name in members.values():
                    z.writestr('PowerControl/fan-host-v2/' + name, name.encode())
            receipt = dict(nativeBuildId=build, nativeSha256=digest(native), zipSha256=digest(package.read_bytes()),
                           expectedFanHostMvidGuidBytesHexV1=mvid,
                           **{key: digest(name.encode()) for key, name in members.items()})
            (folder / 'DELIVERY-VERIFIED.json').write_text(json.dumps(receipt), encoding='utf-8')
            archive = folder / 'SYNTHETIC-NEVER-FIELD.zip'

            def lines(host_mvid):
                instance = '1' * 32
                writer = dict(schemaVersion=2, diagnosticSchemaVersion=1, processId=25,
                              hostInstanceId=instance, runId=f'fan-host:25:{instance}')
                return [dict(writer, eventName='host.instance-started', timestampUtc='2026-12-08T15:00:00Z',
                             details={'loadedHostMvidGuidBytesHexV1': host_mvid}),
                        dict(writer, eventName='hc.initialization.failure', timestampUtc='2026-12-08T15:00:01.0000000+00:00',
                             details=dict(stage='validation', formalSessionAclFailure='file-not-private'))]

            cases = [(marker, mvid, False, 'review-retained-branch-evidence'),
                     (marker, 'b' * 32, False, 'branch-not-qualified-for-expected-host'),
                     (marker, mvid, True, 'fault-ledger-unavailable-or-ambiguous'),
                     (NATIVE_BUILD_MARKER + 'e' * 64, mvid, False, 'field-build-unqualified')]
            for reported, host, duplicate, expected in cases:
                with self.subTest(expected=expected), warnings.catch_warnings():
                    warnings.filterwarnings('ignore', message='Duplicate name:.*', category=UserWarning)
                    running = dict(schemaVersion=1, markerKnown=True, compiledMarker=reported,
                                   evidenceScope=RUNNING_NATIVE_SCOPE, writerPid=37, writerProcessCreation100ns='10')
                    with zipfile.ZipFile(archive, 'w') as z:
                        z.writestr('YeManCC-export-manifest.txt', 'processId=37\nnativeSha256=' + digest(native) +
                                   '\nexportOperation=' + json.dumps(operation) + '\n')
                        z.writestr('log-export-availability.json', json.dumps(dict(exportOperation=operation, runningNativeBuild=running)))
                        z.writestr('fan-host-fault.log', '\n'.join(map(json.dumps, lines(host))) + '\n')
                        z.writestr('yeman-fan-host-runtime.log', '\n'.join(map(json.dumps, lines(mvid))) + '\n')
                        if duplicate:
                            z.writestr('fan-host-fault.log', '')
                    result = check_field(folder, archive, source)
                    self.assertEqual(result['state'], expected)
                    self.assertEqual(result['highFrequency'], 'keep-off')
                    self.assertFalse(result['physicalOutcomeProven'])
                    if expected == 'review-retained-branch-evidence':
                        self.assertEqual(result['retainedMatchingHostBranchCounts'], {'file-not-private': 1})
                        with zipfile.ZipFile(archive, 'w') as z:
                            z.writestr('YeManCC-export-manifest.txt', 'processId=37\nnativeSha256=' + digest(native) +
                                       '\nexportOperation=' + json.dumps(operation) + '\n')
                            z.writestr('log-export-availability.json', json.dumps(dict(exportOperation=operation, runningNativeBuild=running)))
                            records = lines(host)
                            records.extend(dict(records[1], timestampUtc=stamp) for stamp in (
                                '2026-12-08T15:00:00.9999999Z', '2026-12-08T15:00:02Z', '2026-12-08T15:00:01'))
                            z.writestr('fan-host-fault.log', '\n'.join(map(json.dumps, records)) + '\n')
                        result = check_field(folder, archive, source, attempt_window=(
                            '2026-12-08T23:00:01+08:00', '2026-12-08T23:00:02+08:00'))
                        self.assertEqual(result['retainedMatchingHostBranchCounts'], {'file-not-private': 1})
                        evidence = result['retainedFailureEvidenceV1']
                        self.assertEqual(evidence['lastWitnesses'][0]['startLine'], 1)
                        self.assertEqual(evidence['failureWindowV1']['retainedFailureRowsByRelation'], {
                            'in-window': 1, 'outside-window': 2, 'unqualified-time': 1})
                        self.assertEqual(result['state'], 'review-retained-branch-evidence')
                        self.assertEqual(result['failureTimeReviewV1']['unqualifiedTimeRows'], 1)
                        empty = check_field(folder, archive, source, attempt_window=(
                            '2026-12-08T23:00:03+08:00', '2026-12-08T23:00:04+08:00'))
                        self.assertEqual(empty['state'], 'review-retained-failure-time-before-window-conclusion')
                        self.assertEqual(empty['retainedFailureEvidenceV1']['rows'], 0)
                        self.assertEqual(empty['failureTimeReviewV1']['unqualifiedTimeRows'], 1)
                        self.assertNotIn('retainedMatchingHostBranchCounts', empty)
                        historical = []
                        for number in range(2, 20):
                            instance = f'{number:032x}'
                            historical.extend(dict(row, hostInstanceId=instance, runId=f'fan-host:25:{instance}')
                                              for row in lines(instance))
                        raw = [(json.dumps(row) + '\r\n').encode() for row in historical + lines(host)]
                        with zipfile.ZipFile(archive, 'w') as z:
                            z.writestr('YeManCC-export-manifest.txt', 'processId=37\nnativeSha256=' + digest(native) +
                                       '\nexportOperation=' + json.dumps(operation) + '\n')
                            z.writestr('log-export-availability.json', json.dumps(dict(exportOperation=operation, runningNativeBuild=running)))
                            z.writestr('fan-host-fault.log', b''.join(raw))
                        crowded = check_field(folder, archive, source)
                        outside_only = check_field(folder, archive, source, attempt_window=(
                            '2026-12-08T23:00:03+08:00', '2026-12-08T23:00:04+08:00'))
                        self.assertEqual(outside_only['state'], 'no-qualifying-retained-failure-observed')
                        self.assertNotIn('failureTimeReviewV1', outside_only)
                        self.assertEqual(crowded['retainedMatchingHostBranchCounts'], {'file-not-private': 1})
                        evidence = crowded['retainedFailureEvidenceV1']
                        self.assertNotIn(mvid, evidence['aclBranchByLoadedIdentityV1']['byReportedPriorMvid'])
                        witness, = evidence['expectedHostEvidenceV1']['lastWitnesses']
                        for index, key in ((len(raw)-2, 'startRawLineLocationV1'), (len(raw)-1, 'failureRawLineLocationV1')):
                            location = witness[key]
                            self.assertEqual(location['archiveSha256'], digest(archive.read_bytes()))
                            self.assertEqual(location['byteOffset'], sum(map(len, raw[:index])))
                            self.assertEqual(location['rawLineSha256'], digest(raw[index]))
                        with zipfile.ZipFile(archive) as z:
                            manifest = z.read('YeManCC-export-manifest.txt')
                            availability = z.read('log-export-availability.json')
                        bad = b'{"incomplete":\n'
                        for root_bytes, expected_count in ((bad, 0), (raw[-2] + bad + raw[-1], 1),
                                                           (raw[-2] + raw[-1], 1)):
                            with zipfile.ZipFile(archive, 'w') as z:
                                z.writestr('YeManCC-export-manifest.txt', manifest)
                                z.writestr('log-export-availability.json', availability)
                                z.writestr('fan-host-fault.log', root_bytes)
                                z.writestr('yeman-fan-host-runtime.log', bad)
                            damaged = check_field(folder, archive, source)
                            self.assertEqual(damaged['highFrequency'], 'keep-off')
                            self.assertEqual(damaged.get('retainedMatchingHostBranchCounts', {}).get('file-not-private', 0),
                                             expected_count)
                            if bad not in root_bytes:
                                self.assertEqual(damaged['state'], 'review-retained-branch-evidence')
                                self.assertNotIn('rootFaultLedgerParseWarningsV1', damaged)
                                continue
                            self.assertEqual(damaged['state'], 'review-root-fault-ledger-parse-warnings')
                            warning, = damaged['rootFaultLedgerParseWarningsV1']
                            location, = warning['examples']
                            self.assertEqual(warning['archiveSha256'], digest(archive.read_bytes()))
                            self.assertEqual(location['byteOffset'], root_bytes.index(bad))
                            self.assertEqual(location['rawLineSha256'], digest(bad[:-1]))
                    elif expected == 'branch-not-qualified-for-expected-host':
                        self.assertEqual(result['retainedMatchingHostBranchCounts'], {})
                    else:
                        self.assertNotIn('retainedMatchingHostBranchCounts', result)


if __name__ == '__main__':
    unittest.main()
