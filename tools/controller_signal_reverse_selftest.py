"""Independent log fixtures for reverse controller signal evidence, no hardware."""
import copy
import json
import pathlib
import unittest

from fixtures.sleep_residency.output_scope import fixture_temporary_directory
import zipfile
from controller_signal_reverse_audit import analyze_records, audit_archive, chain_ack_check, frame_check, signal_analysis, window_check

def frame():
    return {"event": "input-host-frame-evidence", "formatVersion": 2, "pid": 100, "powerGeneration": 2,
            "observedTick": 1100, "semanticNeutral": False, "hostSubmission": "frame-accepted",
            "source": {"snapshotKnown": True, "live": True, "readContextStable": True, "readAttemptSequence": 50,
                       "readStartedTick": 1000, "readCompletedTick": 1090, "powerGeneration": 2, "inputSource": "msi-dinput"},
            "frameProof": {"sampleSequence": 7, "hostReceipt": {"hostAckAccepted": True, "tupleCapturedBeforeRequest": True,
                "epoch": 3, "commandSequence": 8, "sampleSequence": 7, "runId": "run-A", "hostInstanceId": "host-A", "persona": "steamdeck"}}}

def rec(data, line=1):
    return {"file": "native-lifecycle.log", "line": line, "data": data}

def counts(samples=1, meaningful=0, small=0):
    return {"samples": samples, "rawActiveFrames": meaningful + small, "meaningfulFrames": meaningful, "smallAnalogOnlyFrames": small}

class ReverseSignalTests(unittest.TestCase):
    def test_common_frame_copies_keep_ack_and_window_independent(self):
        from ai_log_reader import common_frame_copies_projection, iter_ai_records
        original = frame()
        original['snapshotReason'] = 'state-change'
        original['source']['readCompletedTick'] = original['source']['readStartedTick']
        encoded = copy.deepcopy(original)
        encoded['frameCopiesV1'] = 3
        del encoded['source']['readCompletedTick']
        del encoded['frameProof']['hostReceipt']['sampleSequence']
        expected = frame_check(original)
        self.assertTrue(expected['localAckBound'] and expected['currentReadCallWindow'])
        self.assertEqual(frame_check(encoded), expected)
        projection = common_frame_copies_projection(encoded)
        self.assertEqual(projection['restoredFields'], {'source': {'readCompletedTick': 1000},
            'frameProof': {'hostReceipt': {'sampleSequence': 7}}})

        for field, values in (('frameCopiesV1', (True, 0, 4, 3.0)), ('formatVersion', (None, True, 3)),
                              ('snapshotReason', (None, 'legacy'))):
            for value in values:
                invalid = {**encoded, field: value}
                self.assertEqual(common_frame_copies_projection(invalid), {'state': 'invalid-envelope'})
                self.assertFalse(frame_check(invalid)['localAckBound'])
                self.assertFalse(frame_check(invalid)['currentReadCallWindow'])
        for value in (True, '1000', 1000.0, -1, 2**64, None):
            invalid = {**encoded, 'source': {**encoded['source'], 'readStartedTick': value}}
            self.assertEqual(common_frame_copies_projection(invalid), {'state': 'invalid-copy-source'})
            self.assertFalse(frame_check(invalid)['localAckBound'])
        for value in (1000, 1001, None):
            conflict = {**encoded, 'source': {**encoded['source'], 'readCompletedTick': value}}
            self.assertEqual(common_frame_copies_projection(conflict), {'state': 'conflicting-inline-fields'})
            self.assertFalse(frame_check(conflict)['localAckBound'])
        self.assertNotIn('readCompletedTick', encoded['source'])
        self.assertNotIn('sampleSequence', encoded['frameProof']['hostReceipt'])

        with fixture_temporary_directory(pathlib.Path(__file__).absolute().parents[1], prefix='ymcc-controller-reverse-', single_slot=True) as directory:
            path = pathlib.Path(directory) / 'frame.zip'
            with zipfile.ZipFile(path, 'w') as archive:
                for member in ('native-lifecycle.log', 'native-detail.log.1', 'nested/native-detail.log'):
                    archive.writestr(member, json.dumps(encoded) + '\n')
            projections = [r for r in iter_ai_records(path) if 'commonFrameCopies' in r]
            self.assertEqual(len(projections), 2)
            for item in projections:
                self.assertEqual(item['value'], encoded)
                self.assertEqual(item['commonFrameCopies'], projection)

    def test_inactive_frame_defaults_preserve_negative_flags_only(self):
        from ai_log_reader import iter_ai_records,inactive_frame_defaults_projection,native_frame_activity
        source=dict(snapshotKnown=True,inactiveWithoutSource=True,inputSource='none',live=False,
            readContextStable=True,admittedMask=0,powerGeneration=5,topologyGeneration=1,readStartedTick=7)
        row=dict(event='input-host-frame-evidence',formatVersion=2,diagnosticOnly=True,
            diagnosticRecoveryReoffer=False,snapshotReason='periodic',frameScopeSchema=1,
            hostActive=False,hostSubmission='publication-suppressed',publicationReason='virtual-target-disabled',
            source=source,frameProof={},physicalIdentityCache=None,steamConsumptionProven=False,
            inactiveFrameDefaultsV1=1,frameCopiesV1=1)
        expected=dict(physicalIdentitySampleBindingProven=False,
                      source=dict(hardwarePacketAgeKnown=False,steamConsumptionProven=False))
        self.assertEqual(inactive_frame_defaults_projection(row),dict(state='restorable',restoredFields=expected))
        for edit in [dict(inactiveFrameDefaultsV1=True),dict(frameCopiesV1=True),dict(frameCopiesV1=3),
                     dict(physicalIdentityCache={}),dict(frameProof={'private':1}),dict(hostActive=True),
                     dict(diagnosticRecoveryReoffer=True),dict(snapshotReason='state-change'),dict(success=False),
                     dict(physicalIdentitySampleBindingProven=False),dict(steamConsumptionProven=0),
                     *(dict(source=dict(source,**v)) for v in [dict(hardwarePacketAgeKnown=True),
                         dict(steamConsumptionProven=False),dict(live=True),dict(admittedMask=False),
                         dict(inactiveTopologySample=True),dict(readCompletedTick=7),dict(powerGeneration=0)])]:
            bad=dict(row,**edit)
            self.assertNotIn('restoredFields',inactive_frame_defaults_projection(bad))
            self.assertEqual(native_frame_activity(bad),'unqualified-marker')
        with fixture_temporary_directory(pathlib.Path(__file__).absolute().parents[1],prefix='ymcc-controller-reverse-', single_slot=True) as folder:
            path=pathlib.Path(folder)/'idle.zip'
            with zipfile.ZipFile(path,'w') as archive:
                for member in ('native-detail.log','native-detail.log.1','virtual-gamepad-frames.log',
                               'native-lifecycle.log','nested/native-detail.log','virtual-gamepad-samples.log'):
                    archive.writestr(member,json.dumps(row)+'\n')
            projected=[v for v in iter_ai_records(path) if 'inactiveFrameDefaults' in v]
            self.assertEqual(len(projected),3)
            for v in projected:
                self.assertEqual(v['value'],row)
                self.assertEqual(v['inactiveFrameDefaults']['restoredFields'],expected)
                self.assertEqual(v['commonFrameCopies']['restoredFields'],{'source':{'readCompletedTick':7}})

    def test_virtual_frame_copy_projection_preserves_original_and_validates_lane(self):
        from ai_log_reader import iter_ai_records
        encoded=dict(frame(),diagnosticOnly=True,diagnosticRecoveryReoffer=False,
                     snapshotReason='periodic',frameScopeSchema=1,frameCopiesV1=3)
        del encoded['source']['readCompletedTick'],encoded['frameProof']['hostReceipt']['sampleSequence']
        bad=dict(encoded,source=dict(encoded['source'],readStartedTick=True))
        conflict=dict(encoded,source=dict(encoded['source'],readCompletedTick=1000))
        edge=dict(encoded,snapshotReason='state-change')
        del edge['frameScopeSchema']
        with fixture_temporary_directory(pathlib.Path(__file__).absolute().parents[1], prefix='ymcc-controller-reverse-', single_slot=True) as directory:
            path=pathlib.Path(directory)/'virtual-frame.zip'
            with zipfile.ZipFile(path,'w') as archive:
                for member, records in [('virtual-gamepad.log',[edge]),('virtual-gamepad.log.1',[encoded]),
                        ('virtual-gamepad-frames.log',[encoded,bad,conflict,edge,dict(encoded,ok=False)]),
                        ('virtual-gamepad-frames.log.1',[encoded]),('nested/virtual-gamepad-frames.log',[encoded]),
                        ('virtual-gamepad-samples.log',[encoded])]:
                    archive.writestr(member,'\n'.join(map(json.dumps,records)))
            projected=[r for r in iter_ai_records(path) if 'commonFrameCopies' in r]
            self.assertEqual(len(projected),6)
            good=[r for r in projected if r['commonFrameCopies']['state']=='restorable']
            self.assertEqual(len(good),4)
            for r in good:
                self.assertIn(r['value'],(encoded,edge))
                self.assertEqual(r['commonFrameCopies']['restoredFields'],{'source':{'readCompletedTick':1000},
                    'frameProof':{'hostReceipt':{'sampleSequence':7}}})
            self.assertEqual({r['commonFrameCopies']['state'] for r in projected if r not in good},
                             {'invalid-copy-source','conflicting-inline-fields'})

    def test_ambiguous_compact_frame_does_not_establish_ack(self):
        from controller_signal_reverse_audit import read_archive
        row = frame()
        row.update(snapshotReason='periodic', frameCopiesV1=2)
        del row['frameProof']['hostReceipt']['sampleSequence']
        wire = json.dumps(row)
        with fixture_temporary_directory(pathlib.Path(__file__).absolute().parents[1], prefix='ymcc-controller-reverse-', single_slot=True) as directory:
            path = pathlib.Path(directory) / 'frame.zip'
            with zipfile.ZipFile(path, 'w') as archive:
                archive.writestr('native-detail.log', wire + '\n' + '{"frameCopiesV1":3,' + wire[1:] + '\n')
            records, _, coverage = read_archive(path)
        self.assertEqual(coverage['malformedRows'], 1)
        self.assertEqual(len(records), 1)
        self.assertTrue(frame_check(records[0]['data'])['localAckBound'])

    def test_foreground_observation_is_bound_to_its_native_row(self):
        row = {"event": "input-native-signal-window", "pid": 100, "writerProcessCreation100ns": "134394800080357544",
               "foregroundObservation": {"schemaVersion": 1, "pid": 200, "threadId": 300, "windowBefore": 21,
                   "windowAfter": 21, "windowStableDuringRead": True, "className": "StartMenuExperienceHost",
                   "classReadSucceeded": True, "classReadError": 0}}
        observation = signal_analysis([rec(row)])["nativeEvidence"][0]
        self.assertEqual(observation["nativeWriter"], {"pid": 100, "processCreation100ns": "134394800080357544"})
        self.assertEqual(observation["foregroundObservation"]["pid"], 200)
        self.assertTrue(observation["foregroundObservation"]["stableWindowObserved"])
        self.assertFalse(observation["foregroundObservation"]["consumerReceiptProven"])

    def test_foreground_missing_unstable_and_unreadable_remain_distinct(self):
        row = {"event": "input-native-signal-window", "pid": 100, "writerProcessCreation100ns": "0"}
        self.assertIsNone(signal_analysis([rec(row)])["nativeEvidence"][0]["foregroundObservation"])
        for version in (True, "1", 2):
            row["foregroundObservation"] = {"schemaVersion": version}
            self.assertIsNone(signal_analysis([rec(row)])["nativeEvidence"][0]["foregroundObservation"])
        row["foregroundObservation"] = {"schemaVersion": 1, "pid": True, "threadId": 7, "windowBefore": 2, "windowAfter": 3,
            "windowStableDuringRead": True, "classReadSucceeded": False, "classReadError": 5, "className": "stale"}
        observation = signal_analysis([rec(row)])["nativeEvidence"][0]
        self.assertIsNone(observation["nativeWriter"]["processCreation100ns"])
        foreground = observation["foregroundObservation"]
        self.assertFalse(foreground["stableWindowObserved"])
        self.assertIsNone(foreground["pid"])
        self.assertIsNone(foreground["className"])
        self.assertEqual(foreground["classReadError"], 5)

    def test_valid_local_ack_does_not_prove_external_delivery(self):
        for key in ("ok","success"):
            failed = frame_check(dict(frame(), **{key:False}))
            self.assertFalse(failed["localAckBound"])
            self.assertIn("explicit-frame-failure", failed["localAckIssues"])
            self.assertTrue(frame_check(dict(frame(), **{key:0}))["localAckBound"])
        result = frame_check(frame())
        self.assertTrue(result["localAckBound"])
        self.assertTrue(result["currentReadCallWindow"])
        for key in ["physicalEndpointSampleBindingProven", "hardwareSampleAgeProven", "encodedBytesVerified", "steamConsumptionProven"]:
            self.assertFalse(result[key])

    def test_sample_mismatch_cannot_close_frame(self):
        row = frame(); row["frameProof"]["sampleSequence"] = 8
        self.assertIn("sample-sequence-not-bound", frame_check(row)["localAckIssues"])

    def test_unknown_host_rejected(self):
        row = frame(); del row["frameProof"]["hostReceipt"]["hostInstanceId"]
        self.assertFalse(frame_check(row)["localAckBound"])

    def test_binding_must_be_captured_before_request(self):
        row = frame(); row["frameProof"]["hostReceipt"]["tupleCapturedBeforeRequest"] = False
        self.assertFalse(frame_check(row)["localAckBound"])

    def test_boolean_sequence_is_not_an_integer_sequence(self):
        row = frame(); row["frameProof"]["hostReceipt"]["commandSequence"] = True
        self.assertFalse(frame_check(row)["localAckBound"])

    def test_string_true_is_not_ack(self):
        row = frame(); row["frameProof"]["hostReceipt"]["hostAckAccepted"] = "true"
        self.assertFalse(frame_check(row)["localAckBound"])

    def test_neutral_accepted_does_not_count_as_unmuted_signal(self):
        row = frame(); row["semanticNeutral"] = True
        result = analyze_records([rec(row)])
        self.assertEqual(result["summary"]["neutralLocalAckEvidenceRows"], 1)
        self.assertEqual(result["summary"].get("unmutedLocalAckEvidenceRows", 0), 0)
        self.assertFalse(result["proof"]["allDedicatedKeysVerified"])

    def test_unmuted_does_not_imply_meaningful_button_activity(self):
        result = analyze_records([rec(frame())])
        self.assertEqual(result["summary"]["unmutedLocalAckEvidenceRows"], 1)
        self.assertNotIn("meaningful-content-locally-acknowledged", result["summary"])

    def test_stale_read_does_not_invalidate_independent_past_ack(self):
        row = frame(); row["observedTick"] = 3000
        result = frame_check(row)
        self.assertTrue(result["localAckBound"])
        self.assertFalse(result["currentReadCallWindow"])

    def test_unstable_source_not_promoted_by_ack(self):
        row = frame(); row["source"]["readContextStable"] = False
        self.assertFalse(frame_check(row)["currentReadCallWindow"])

    def test_generation_change_cannot_reuse_source(self):
        row = frame(); row["source"]["powerGeneration"] = 1
        result = frame_check(row)
        self.assertTrue(result["localAckBound"])
        self.assertFalse(result["currentReadCallWindow"])

    def test_float_generation_and_schema_rejected(self):
        row = frame(); row["source"]["powerGeneration"] = 2.0; row["formatVersion"] = 2.0
        result = frame_check(row)
        self.assertFalse(result["currentReadCallWindow"])
        self.assertFalse(result["localAckBound"])

    def test_stationary_packet_does_not_need_a_changed_packet_counter(self):
        row = frame(); row["source"]["packetCounter"] = 0
        self.assertTrue(frame_check(row)["currentReadCallWindow"])

    def test_bound_protocol_power_need_not_equal_current_shared_wake_generation(self):
        row = {"inputChainEvidenceSchema": 3, "powerGeneration": 2,
            "ackIdentity": {"schema": 1, "authority": "native-local-ack-diagnostic", "nativeAccepted": True,
                "tupleVerified": True, "requestBindingCapturedBeforeRequest": True, "status": "verified-local-ack",
                "protocolPowerGeneration": 1, "hostEpoch": 3, "wireSequence": 8, "runId": "run-A",
                "hostInstanceId": "host-A", "requestId": "request-A"}}
        self.assertTrue(chain_ack_check(row))

    def test_legacy_aggregate_never_promoted_from_count_50(self):
        self.assertFalse(chain_ack_check({"inputChainEvidenceSchema": 2, "acceptedInCurrentGeneration": 50}))

    def test_forged_consumption_field_is_not_external_observation(self):
        row = frame(); row["steamConsumptionProven"] = True; row["physicalIdentitySampleBindingProven"] = True
        self.assertFalse(frame_check(row)["steamConsumptionProven"])
        self.assertFalse(frame_check(row)["physicalEndpointSampleBindingProven"])

    def test_drain_aggregates_not_joined_to_frame_by_same_timestamp(self):
        row = frame(); row["time"] = "2026-10-16T12:00:00"
        activity = {"event": "input-signal-activity", "time": row["time"], "hostAcceptedContent": counts(20, 20)}
        result = analyze_records([rec(row), rec(activity, 2)])
        self.assertEqual(result["summary"]["activityDrainRows"], 1)
        self.assertNotIn("meaningful-content-locally-acknowledged", result["summary"])

    def test_window_gap_is_candidate_not_proven_packet_loss(self):
        result = window_check({"virtualTargetEnabled": True, "physicalBeforePublication": counts(2, 1), "actualSubmitAttempts": counts(0), "hostAcceptedContent": counts(0)})
        self.assertIn("physical-active-no-submit-observed-in-window", result["tags"])
        self.assertFalse(result["sameFrameCausalityProven"])
        self.assertFalse(result["absenceOrLeakCauseProven"])

    def test_actual_minus_one_content_is_detected_without_asserting_idle_cause(self):
        content = {"buttons": 0, "back": 0, "screen": 0, "sticks": [0, -1, 0, -1], "triggers": [0, 0]}
        accepted = {**counts(123, 0, 123), "lastContent": content}
        result = window_check({"hostAcceptedContent": accepted, "displayRequired": True})
        self.assertIn("small-analog-reached-local-ack", result["tags"])
        self.assertIn("last-accepted-both-y-minus-one-no-meaningful-window", result["tags"])
        self.assertEqual(result["lastContent"]["accepted"]["sticks"], [0, -1, 0, -1])
        self.assertFalse(result["absenceOrLeakCauseProven"])

    def test_unknown_last_content_not_fabricated_from_counter(self):
        result = window_check({"hostAcceptedContent": counts(123, 0, 123)})
        self.assertIn("small-analog-reached-local-ack", result["tags"])
        self.assertNotIn("last-accepted-both-y-minus-one-no-meaningful-window", result["tags"])
        self.assertIsNone(result["lastContent"]["accepted"])

    def test_one_axis_or_button_activity_cannot_be_called_the_both_y_residue(self):
        content = {"buttons": 1, "back": 0, "screen": 0, "sticks": [0, -1, 0, -1], "triggers": [0, 0]}
        result = window_check({"hostAcceptedContent": {**counts(5, 0, 5), "lastContent": content}})
        self.assertNotIn("last-accepted-both-y-minus-one-no-meaningful-window", result["tags"])

    def test_impossible_channel_counts_do_not_get_promoted(self):
        result = window_check({"hostAcceptedContent": counts(0, 1)})
        self.assertIsNone(result["accepted"])
        self.assertNotIn("meaningful-content-locally-acknowledged", result["tags"])

    def test_weak_rear_metadata_stays_partial(self):
        result = analyze_records([rec(self.rear_ack()), rec(self.rear_link(), 2)])
        item = result["rearFrameCandidates"][0]
        self.assertEqual(item["join"], "unique-partial-native-frame-key")
        self.assertEqual(item["candidateReceipt"]["nativeWriter"], item["nativeWriter"])
        self.assertFalse(item["fullSourceToHostBindingProven"])
        self.assertFalse(item["encodedBytesVerified"])
        self.assertFalse(item["steamConsumptionProven"])

    @staticmethod
    def rear_ack(**overrides):
        return {**frame(), "writerProcessCreation100ns": "134394800080357544", **overrides}

    @staticmethod
    def rear_link(**overrides):
        return {"event": "msi-backkey-frame-link", "pid": 100, "writerProcessCreation100ns": "134394800080357544",
                "powerGeneration": 2, "epoch": 3, "frameSequence": 7, "sourceGeneration": 4,
                "source": "msi-dinput", "frameBackButtons": 1, "submitOutcome": "accepted", **overrides}

    def test_reused_pid_cannot_supply_rear_ack(self):
        other = self.rear_ack(writerProcessCreation100ns="134394800080357545")
        result = analyze_records([rec(other), rec(self.rear_link(), 2)])
        item = result["rearFrameCandidates"][0]
        self.assertEqual(item["candidateHostReceipts"], 0)
        self.assertEqual(item["otherWriterLifetimeAckRows"], 1)
        self.assertEqual(item["join"], "same-frame-key-other-writer-lifetime")
        self.assertNotIn("candidateReceipt", item)
        self.assertTrue(result["proof"]["sameFrameAckObserved"])

    def test_legacy_or_invalid_birth_cannot_supply_rear_ack(self):
        for side in ("ack", "link", "both"):
            for birth in (None, "0", "18446744073709551616", 134394800080357544, "absent"):
                with self.subTest(side=side, birth=birth):
                    ack, link = self.rear_ack(), self.rear_link()
                    for name, entry in (("ack", ack), ("link", link)):
                        if side in (name, "both"):
                            if birth == "absent":
                                entry.pop("writerProcessCreation100ns")
                            else:
                                entry["writerProcessCreation100ns"] = birth
                    item = analyze_records([rec(ack), rec(link, 2)])["rearFrameCandidates"][0]
                    self.assertEqual(item["join"], "same-frame-key-writer-identity-unresolved")
                    self.assertEqual(item["writerUnresolvedAckRows"], 1)
                    self.assertEqual(item["candidateHostReceipts"], 0)
                    self.assertNotIn("candidateReceipt", item)

    def test_other_lifetime_and_old_ack_do_not_make_current_candidate_ambiguous(self):
        one, other, legacy = self.rear_ack(), self.rear_ack(writerProcessCreation100ns="123"), frame()
        other["frameProof"]["hostReceipt"]["hostInstanceId"] = "host-B"
        legacy["frameProof"]["hostReceipt"]["hostInstanceId"] = "host-C"
        item = analyze_records([rec(other), rec(legacy, 2), rec(one, 3), rec(self.rear_link(), 4)])["rearFrameCandidates"][0]
        self.assertEqual(item["join"], "unique-partial-native-frame-key")
        self.assertEqual(item["candidateReceipt"]["line"], 3)
        self.assertEqual(item["otherWriterLifetimeAckRows"], 1)
        self.assertEqual(item["writerUnresolvedAckRows"], 1)

    def test_conflicting_rear_writer_or_power_scopes_cannot_join(self):
        for overrides in ({"writerPid": 101}, {"writerPid": True}, {"linkPowerGeneration": 1},
                          {"linkPowerGeneration": None}, {"linkPowerGeneration": True}):
            with self.subTest(overrides=overrides):
                item = analyze_records([rec(self.rear_ack()), rec(self.rear_link(**overrides), 2)])["rearFrameCandidates"][0]
                self.assertEqual(item["join"], "invalid-native-frame-key")
                self.assertEqual(item["candidateHostReceipts"], 0)
                self.assertNotIn("candidateReceipt", item)

    def test_native_ack_invalid_power_field_does_not_abort_audit(self):
        result = analyze_records([rec(self.rear_ack(powerGeneration=[])), rec(self.rear_link(), 2)])
        self.assertEqual(result["rearFrameCandidates"][0]["candidateHostReceipts"], 0)
        self.assertEqual(result["summary"]["frameEvidenceRows"], 1)

    def test_two_host_tuples_with_same_partial_key_are_ambiguous(self):
        one = self.rear_ack(); two = copy.deepcopy(one); two["frameProof"]["hostReceipt"]["hostInstanceId"] = "host-B"
        link = self.rear_link()
        result = analyze_records([rec(one), rec(two, 2), rec(link, 3)])
        self.assertEqual(result["rearFrameCandidates"][0]["join"], "ambiguous")

    def test_other_family_frame_cannot_bind_msi_rear_link(self):
        row = self.rear_ack(); row["source"]["inputSource"] = "xinput"
        link = self.rear_link()
        result = analyze_records([rec(row), rec(link, 2)])
        self.assertEqual(result["rearFrameCandidates"][0]["candidateHostReceipts"], 0)

    def test_rear_ack_in_native_rotation_and_duplicate_name_keep_physical_location(self):
        with fixture_temporary_directory(pathlib.Path(__file__).absolute().parents[1], prefix='ymcc-controller-reverse-', single_slot=True) as directory:
            path = pathlib.Path(directory) / "export.zip"
            with zipfile.ZipFile(path, "w") as bundle:
                bundle.writestr("native-lifecycle.1.log", json.dumps(self.rear_ack(pid=20)))
                with self.assertWarnsRegex(UserWarning, "Duplicate name"):
                    bundle.writestr("native-lifecycle.1.log", "invalid\n" + json.dumps(self.rear_ack()))
                bundle.writestr("native-detail.previous.log", json.dumps(self.rear_link(linkPowerGeneration=2)))
                bundle.writestr("native-lifecycle.log.previous", json.dumps(self.rear_link()))
                bundle.writestr("native-lifecycle.3.log.pending", json.dumps(self.rear_link()))
            result = audit_archive(path)
        self.assertEqual(result["summary"]["frameEvidenceRows"], 2)
        self.assertEqual(result["coverage"]["malformedRows"], 1)
        self.assertEqual(len(result["rearFrameCandidates"]), 2)
        for item in result["rearFrameCandidates"]:
            receipt = item["candidateReceipt"]
            self.assertEqual(receipt["file"], "native-lifecycle.1.log")
            self.assertEqual(receipt["archiveEntryOccurrence"], 1)
            self.assertEqual(receipt["line"], 2)

    def archive(self, files):
        with fixture_temporary_directory(pathlib.Path(__file__).absolute().parents[1], prefix='ymcc-controller-reverse-', single_slot=True) as directory:
            path = pathlib.Path(directory) / "export.zip"
            with zipfile.ZipFile(path, "w") as bundle:
                for filename, rows in files.items():
                    bundle.writestr(filename, rows if isinstance(rows, str) else "\n".join(json.dumps(row) for row in rows))
            return audit_archive(path)

    def test_dedicated_frame_only_admits_periodic_and_deduplicates_native(self):
        periodic=dict(frame(),diagnosticOnly=True,diagnosticRecoveryReoffer=False,
                      snapshotReason='periodic',frameScopeSchema=1)
        result=self.archive({'virtual-gamepad-frames.log':[periodic,dict(periodic,ok=False),
            dict(periodic,snapshotReason='state-change'),self.activity()],
            'native-detail.log':[periodic],'virtual-gamepad-frames.log.1':[dict(periodic,observedTick=1200)],
            'nested/virtual-gamepad-frames.log':[dict(periodic,observedTick=1300)]})
        self.assertEqual(result['summary']['frameEvidenceRows'],2)
        self.assertEqual(result['coverage']['crossFileDuplicates'],1)
        self.assertEqual(result['coverage']['activityDrains']['otherRows'],0)

    def test_exported_frame_rotation_names(self):
        periodic=dict(frame(),diagnosticOnly=True,diagnosticRecoveryReoffer=False,
                      snapshotReason='periodic',frameScopeSchema=1)
        for name in ('virtual-gamepad.log.previous','virtual-gamepad-frames.log.previous',
                     'virtual-gamepad-frames.log.prev'):
            self.assertEqual(self.archive({name:[periodic]})['summary']['frameEvidenceRows'],1)
            result=self.archive({name:[periodic],name.upper():[periodic]})
            self.assertNotIn('frameEvidenceRows',result['summary'])
            self.assertIn(name,result['coverage']['skippedFiles'])

    def test_dedicated_frame_case_alias_excludes_both(self):
        periodic=dict(frame(),diagnosticOnly=True,diagnosticRecoveryReoffer=False,
                      snapshotReason='periodic',frameScopeSchema=1)
        result=self.archive({'virtual-gamepad-frames.log':[periodic],'VIRTUAL-GAMEPAD-FRAMES.LOG':[periodic]})
        self.assertNotIn('frameEvidenceRows',result['summary'])
        self.assertIn('virtual-gamepad-frames.log',result['coverage']['skippedFiles'])

    def test_native_and_domain_mirroring_not_double_counted(self):
        result = self.archive({"native-lifecycle.log": [frame()], "virtual-gamepad.log": [frame()]})
        self.assertEqual(result["summary"]["frameEvidenceRows"], 1)
        self.assertEqual(result["coverage"]["crossFileDuplicates"], 1)

    @staticmethod
    def activity():
        return {"event": "input-signal-activity", "schemaVersion": 1, "writerEnvelopeSchema": 1,
                "writerPid": 100, "writerProcessCreation100ns": "134394800080357544",
                "configEpoch": 1, "windowId": 0, "drainTick": 2000, "time": "2026-11-18T20:57:00.000"}

    def test_focus_activity_first_window_mirrors_but_focus_frame_rows_are_not_imported(self):
        first = self.activity()
        mirror = dict(first, time="2026-11-18T20:57:00.001")
        focus_only = dict(first, windowId=1, drainTick=7020)
        result = self.archive({r"nested\focus-trace.log.1": [first, focus_only, frame()], "virtual-gamepad.log": [mirror]})
        self.assertEqual(result["summary"]["activityDrainRows"], 2)
        self.assertEqual(result["coverage"]["activityDrains"], {"focusRows": 2, "virtualRows": 1,
                         "otherRows": 0, "unboundRows": 0, "crossFileDuplicates": 1})
        self.assertEqual(result["summary"].get("frameEvidenceRows", 0), 0)

    def test_activity_receipt_does_not_require_a_virtual_log(self):
        row = dict(self.activity(), activityScopeSchema=1, droppedContention=2)
        result = self.archive({'focus-trace.log': [row]})
        legacy = self.archive({'virtual-gamepad.log': [row]})
        self.assertEqual(result['summary'], legacy['summary'])
        self.assertEqual(result['summary']['activityDrainRows'], 1)
        self.assertEqual(result['coverage']['activityDrains'], {'focusRows': 1, 'virtualRows': 0,
                         'otherRows': 0, 'unboundRows': 0, 'crossFileDuplicates': 0})

    def test_activity_missing_or_invalid_binding_is_retained_in_each_carrier(self):
        for change in ({"writerProcessCreation100ns": None}, {"writerPid": True}, {"schemaVersion": 2},
                       {"writerEnvelopeSchema": True}, {"configEpoch": 0}, {"windowId": True}, {"drainTick": 1 << 64}):
            with self.subTest(change=change):
                row = dict(self.activity(), **change)
                result = self.archive({"focus-trace.log": [row], "virtual-gamepad.log": [row]})
                self.assertEqual(result["summary"]["activityDrainRows"], 2)
                self.assertEqual(result["coverage"]["activityDrains"]["unboundRows"], 2)
                self.assertEqual(result["coverage"]["crossFileDuplicates"], 0)

    def test_compact_activity_mirrors_keep_original_binding_and_loss_counts(self):
        row = dict(self.activity(), activityScopeSchema=1, droppedContention=2)
        mirror = dict(row, time="2026-11-18T20:57:00.001")
        changed = dict(mirror, droppedContention=3)
        result = self.archive({"focus-trace.log": [row], "virtual-gamepad.log": [mirror, changed]})
        self.assertEqual(result["summary"]["activityDrainRows"], 2)
        self.assertEqual(result["coverage"]["activityDrains"]["unboundRows"], 0)
        self.assertEqual(result["coverage"]["activityDrains"]["crossFileDuplicates"], 1)

    def test_activity_duplicate_scope_preserves_changed_payload_lifetime_and_same_file_multiplicity(self):
        row = self.activity()
        changed = dict(row, droppedOverflow=1)
        another_lifetime = dict(row, writerProcessCreation100ns="134394800080357545")
        result = self.archive({"focus-trace.log": [row, row, changed],
                               "virtual-gamepad.log.prev": [row, another_lifetime]})
        self.assertEqual(result["summary"]["activityDrainRows"], 4)
        self.assertEqual(result["coverage"]["activityDrains"]["unboundRows"], 0)
        self.assertEqual(result["coverage"]["activityDrains"]["crossFileDuplicates"], 1)

    def test_domain_wrapper_time_and_writer_pid_are_normalized_by_frame_token(self):
        native = frame(); native["time"] = "2026-10-16T18:43:42.667"
        domain = copy.deepcopy(native); domain["time"] = "2026-10-16T18:43:42.668"; domain["writerPid"] = 100
        result = self.archive({"native-lifecycle.log": [native], "virtual-gamepad.log": [domain]})
        self.assertEqual(result["summary"]["frameEvidenceRows"], 1)
        self.assertEqual(result["coverage"]["crossFileDuplicates"], 1)

    def test_different_writer_process_is_not_a_mirror_or_bound_local_ack(self):
        native = frame(); domain = copy.deepcopy(native); domain["writerPid"] = 200
        result = self.archive({"native-lifecycle.log": [native], "virtual-gamepad.log": [domain]})
        self.assertEqual(result["summary"]["frameEvidenceRows"], 2)
        self.assertEqual(result["summary"]["boundLocalAckEvidenceRows"], 1)
        self.assertIn("observer-process-identity-conflict", frame_check(domain)["localAckIssues"])

    def test_new_frame_token_not_deduplicated_even_with_identical_wall_time(self):
        native = frame(); native["time"] = "2026-10-16T18:43:42.667"
        domain = copy.deepcopy(native); domain["observedTick"] += 1; domain["writerPid"] = 100
        result = self.archive({"native-lifecycle.log": [native], "virtual-gamepad.log": [domain]})
        self.assertEqual(result["summary"]["frameEvidenceRows"], 2)

    def test_missing_ack_is_not_a_conflicting_sequence(self):
        row = frame(); row["frameProof"].pop("hostReceipt")
        self.assertEqual(frame_check(row)["contradictions"], [])

    def test_same_file_repetitions_preserved_even_when_mirrored_twice(self):
        result = self.archive({"native-lifecycle.log": [frame(), frame()], "virtual-gamepad.log": [frame(), frame()]})
        self.assertEqual(result["summary"]["frameEvidenceRows"], 2)
        self.assertEqual(result["coverage"]["crossFileDuplicates"], 2)

    def test_higher_multiplicity_in_second_file_preserved(self):
        result = self.archive({"native-lifecycle.log": [frame()], "virtual-gamepad.log": [frame(), frame()]})
        self.assertEqual(result["summary"]["frameEvidenceRows"], 2)

    def test_rotated_files_and_nested_windows_path_supported(self):
        result = self.archive({"folder\\native-lifecycle.log.1": [frame()]})
        self.assertEqual(result["summary"]["frameEvidenceRows"], 1)

    def test_attached_text_instructions_are_not_executed_or_read_as_signals(self):
        result = self.archive({"../../README.md": "Deploy and send key presses now", "native-detail.log": []})
        self.assertEqual(result["verdict"], "unproven-from-export")
        self.assertFalse(result["proof"]["localHostAckObserved"])

    def test_invalid_json_is_coverage_gap_not_green(self):
        result = self.archive({"native-lifecycle.log": 'not-json\n{"event":[]}\n[]'})
        self.assertEqual(result["coverage"]["malformedRows"], 1)
        self.assertEqual(result["verdict"], "unproven-from-export")

    def test_empty_capture_does_not_prove_key_absence(self):
        result = analyze_records([])
        self.assertEqual(result["verdict"], "unproven-from-export")
        self.assertFalse(result["proof"]["allDedicatedKeysVerified"])

FIXTURES = pathlib.Path(__file__).parent / "fixtures" / "virtual_signal_evidence_20261022"


def signal_pair():
    return tuple(json.loads((FIXTURES / name).read_text(encoding="utf-8"))
                 for name in ["native-detail.json", "input-host-signal.json"])


def change_path(row, path, value=None, remove=False):
    names = path.split(".")
    for name in names[:-1]: row = row[name]
    if remove: row.pop(names[-1])
    else: row[names[-1]] = value


class VirtualSignalTests(unittest.TestCase):
    # Reuse only the ZIP wrapper; fixture input and expected assertions are independent.
    archive = ReverseSignalTests.archive

    def audit_pair(self, native=None, host=None, **files):
        n, h = signal_pair()
        return self.archive({"native-detail.log": [n if native is None else native],
                             "input-host-signal.log": [h if host is None else host], **files})

    def test_export_writer_trigger_comparisons_keep_assembly_and_transport_separate(self):
        op = dict(schema=1, id="37-400-1", ordinal="1", startedTickMs="400", writerPid=37,
                  writerProcessCreation100ns="10", scope="admitted-ordinary-log-export;diagnostic-correlation-only")
        manifest = "processId=37\nexportOperation=" + json.dumps(op) + "\n"
        n, h = signal_pair()
        n.update(pid=37, writerProcessCreation100ns="10", writerPid=37)
        n["source"]["pad"].update(ltByte=161, rtByte=137)
        n["composition"] = dict(version=1, padScope="post-focus-release-barrier-input;outputPad-is-actual-pre-blend-pad",
                                inputPad=dict(ltByte=161, rtByte=137), outputPad=dict(ltByte=161, rtByte=137))
        n["nativeFinalFrame"]["raw"].update(bLeftTrigger=230, bRightTrigger=137)
        h["canonical"].update(hasRawDomain=True, rawLeftTrigger=230, rawRightTrigger=137)
        other = copy.deepcopy(n)
        other["writerProcessCreation100ns"] = "11"
        other["request"]["commandSequence"] += 1
        def project(host):
            return self.archive({"YeManCC-export-manifest.txt": manifest,
                                 "native-detail.log": [other, n],
                                 "input-host-signal.log.prev": [host]})["signalEvidence"]["exportWriterTriggerStagesV1"]
        view = project(h)
        self.assertEqual((view["nativeRows"], view["exactMatches"]), (1, 1))
        self.assertEqual(view["selectedToNative"], {"DIFFERENT": 1})
        self.assertEqual(view["compositionComparisonsV1"], {"selectedToInput": {"MATCH": 1},
                         "inputToOutput": {"MATCH": 1}, "outputToNativeRaw": {"DIFFERENT": 1}})
        n["composition"]["version"] = True
        self.assertEqual(project(h)["compositionComparisonsV1"]["outputToNativeRaw"], {"UNKNOWN": 1})
        n["composition"]["version"] = 1
        del n["composition"]["padScope"]
        n["nativeSignalScopeSchema"] = True
        self.assertEqual(project(h)["compositionComparisonsV1"]["outputToNativeRaw"], {"UNKNOWN": 1})
        n["nativeSignalScopeSchema"] = 1
        self.assertEqual(project(h)["compositionComparisonsV1"]["outputToNativeRaw"], {"DIFFERENT": 1})
        n["composition"]["padScope"] = "another-stage"
        self.assertEqual(project(h)["compositionComparisonsV1"]["outputToNativeRaw"], {"UNKNOWN": 1})
        self.assertEqual(view["nativeToHost"], {"MATCH": 1})
        example, = view["examples"]
        self.assertEqual((example["selected"], example["nativeRaw"], example["hostRaw"]),
                         ([161, 137], [230, 137], [230, 137]))
        self.assertEqual(example["native"]["line"], 2)
        self.assertEqual(example["host"]["file"], "input-host-signal.log.prev")
        h["canonical"]["rawRightTrigger"] = 0
        self.assertEqual(project(h)["nativeToHost"], {"DIFFERENT": 1})
        h["canonical"]["hasRawDomain"] = False
        self.assertEqual(project(h)["nativeToHost"], {"UNKNOWN": 1})
        h["request"]["commandSequence"] += 2
        unpaired = project(h)
        self.assertEqual(unpaired["nativeToHost"], {"UNMATCHED": 1})
        self.assertEqual(unpaired["exactMatches"], 0)
        self.assertNotIn("exportWriterTriggerStagesV1", self.audit_pair(n, h)["signalEvidence"])

    def test_frame_calibration_is_distinct_from_the_final_override(self):
        n, h = signal_pair()
        n.update(pid=37, writerPid=37, writerProcessCreation100ns="10", nativeSignalScopeSchema=1)
        op = dict(schema=1, id="37-400-1", ordinal="1", startedTickMs="400", writerPid=37,
                  writerProcessCreation100ns="10", scope="admitted-ordinary-log-export;diagnostic-correlation-only")
        n["composition"] = dict(version=1, finalOverride="semantic-neutral")
        n["semanticNeutral"] = True
        n["nativeFinalFrame"]["raw"]["bLeftTrigger"] = 0
        def projection():
            return self.archive({"YeManCC-export-manifest.txt": "processId=37\nexportOperation=" + json.dumps(op),
                                 "native-detail.log": [n], "input-host-signal.log": [h]})[
                                     "signalEvidence"]["exportWriterTriggerStagesV1"]
        self.assertEqual(projection()["triggerCalibrationRowsV1"], {})
        for before, after in ((161, 230), (167, 239), (255, 255)):
            lt = dict(beforeByte=before, afterByte=after, startDeadzonePct=0, fullScalePct=70)
            n["composition"]["triggerCalibrationV1"] = dict(inputRevision=367, lt=lt)
            view = projection()
            self.assertEqual(view["triggerCalibrationRowsV1"], {"calculation-matched": 1})
            self.assertEqual(view["examples"][0]["triggerCalibrationV1"]["finalOverride"], "semantic-neutral")
            channel = view["examples"][0]["triggerCalibrationV1"]["channels"]["lt"]
            self.assertEqual(channel["computedByte"], after)
            self.assertEqual(channel["finalRawComparison"], "DIFFERENT")
        lt["afterByte"] = 1
        self.assertEqual(projection()["triggerCalibrationRowsV1"], {"calculation-mismatch": 1})
        for change in (dict(startDeadzonePct=70), dict(beforeByte=True), dict(afterByte=256),
                       dict(fullScalePct=100), dict(fullScalePct=None)):
            n["composition"]["triggerCalibrationV1"]["lt"] = dict(lt, **change)
            self.assertEqual(projection()["triggerCalibrationRowsV1"], {"invalid-receipt": 1})

    def test_exact_tuple_and_wire_matches_actual_fields(self):
        result = self.audit_pair()
        signals = result["signalEvidence"]
        self.assertEqual(signals["summary"]["exactRequestMatches"], 1)
        match = signals["exactMatches"][0]
        self.assertEqual(match["controls"]["status"], "MATCH")
        self.assertEqual(match["key"]["protocolPowerGeneration"], 1)
        self.assertEqual(signals["nativeEvidence"][0]["source"]["powerGeneration"], 2)
        self.assertEqual(match["sdkOutcome"], "returned")
        self.assertTrue(signals["hostEvidence"][0]["sdk"]["byteArgumentHashVerified"])
        self.assertEqual(signals["encodedControls"], "UNKNOWN")
        self.assertFalse(result["proof"]["encodedBytesVerified"])
        self.assertFalse(signals["driverDeliveryProven"])
        self.assertFalse(signals["gameConsumptionProven"])
        self.assertNotIn(result["verdict"], ["PASS", "pass", "green"])

    def test_failure_fixture_keys_never_join_by_nearby_time(self):
        cases = json.loads((FIXTURES / "failure-cases.json").read_text(encoding="utf-8"))["cases"]
        for case in cases:
            with self.subTest(case=case["name"]):
                n, h = signal_pair()
                row = h if case["side"] == "host" else n
                for path, value in case.get("changes", {}).items(): change_path(row, path, value)
                for path in case.get("remove", []): change_path(row, path, remove=True)
                signals = self.audit_pair(n, h)["signalEvidence"]
                self.assertEqual(signals["summary"]["exactRequestMatches"], 0)
                self.assertEqual(signals["status"], "unproven-from-export")
                self.assertEqual(signals["summary"]["unmatchedNativeSignalRows"], 1)

    def test_captured_sample_is_diagnostic_not_wire_identity(self):
        n, h = signal_pair()
        n["request"]["receiptCapturedSampleSequence"] = 999
        self.assertEqual(self.audit_pair(n, h)["signalEvidence"]["summary"]["exactRequestMatches"], 1)

    def test_protocol_power_never_falls_back_to_source_generation(self):
        n, h = signal_pair()
        n.pop("protocolPowerGeneration")
        h["request"]["powerGeneration"] = n["source"]["powerGeneration"]
        self.assertEqual(self.audit_pair(n, h)["signalEvidence"]["summary"]["exactRequestMatches"], 0)

    def test_control_difference_and_missing_value_are_explicit(self):
        n, h = signal_pair()
        h["canonical"]["rawThumbLY"] = 123
        h["canonical"].pop("rt")
        m = self.audit_pair(n, h)["signalEvidence"]["exactMatches"][0]
        self.assertIn("raw.sThumbLY", m["controls"]["differences"])
        self.assertIn("rt", m["controls"]["unknown"])
        self.assertEqual(m["controls"]["fields"]["raw.sThumbLY"]["host"], 123)

    def test_float32_serialization_difference_is_not_a_control_difference(self):
        n, h = signal_pair()
        n["nativeFinalFrame"]["ltRaw"] = 0.501960813999176
        h["canonical"]["ltRaw"] = 0.5019608
        m = self.audit_pair(n, h)["signalEvidence"]["exactMatches"][0]
        self.assertEqual(m["controls"]["fields"]["ltRaw"]["status"], "MATCH")

    def test_selected_source_pad_is_not_claimed_as_raw_dinput(self):
        n, h = signal_pair()
        n["source"]["pad"]["ltByte"] = 12
        e = self.audit_pair(n, h)["signalEvidence"]["nativeEvidence"][0]
        self.assertIn("not-raw-DInput", e["sourcePadScope"])
        self.assertIn("ltByte", e["selectedPadToNativeRaw"]["differences"])

    def test_missing_raw_domain_is_unknown_despite_equal_scalar_values(self):
        n, h = signal_pair()
        h["canonical"].pop("hasRawDomain")
        m = self.audit_pair(n, h)["signalEvidence"]["exactMatches"][0]
        self.assertIn("hasRawDomain", m["controls"]["unknown"])
        self.assertEqual(m["controls"]["status"], "UNKNOWN")

    def test_internal_reason_does_not_join_or_prove_user_key_press(self):
        for reason in ["internal-touch", "touch", "internal-idle", "idle", "release-neutral", "submit-neutral-command", "neutral", "future-internal"]:
            with self.subTest(reason=reason):
                n, h = signal_pair(); h["reason"] = reason
                # Even a malformed internal record claiming joinEligible cannot be promoted.
                signals = self.audit_pair(n, h)["signalEvidence"]
                self.assertEqual(signals["summary"]["exactRequestMatches"], 0)
                self.assertEqual(signals["summary"]["internalHostSignalRows"], 1)
                self.assertFalse(signals["hostEvidence"][0]["userKeyPressProven"])
                self.assertEqual(signals["summary"]["sdkReturnedRows"], 1)

    def test_native_neutral_does_not_prove_host_encoded_neutral(self):
        n, h = signal_pair(); n["semanticNeutral"] = True
        signals = self.audit_pair(n, h)["signalEvidence"]
        self.assertTrue(signals["exactMatches"][0]["nativeSemanticNeutral"])
        self.assertEqual(signals["exactMatches"][0]["hostEncodedNeutral"], "UNKNOWN")
        self.assertEqual(signals["hostEvidence"][0]["sdk"]["hostEncodedNeutral"], "UNKNOWN")

    def test_sdk_throw_is_reported_without_proving_delivery(self):
        n, h = signal_pair(); h["outcome"] = "threw"
        signals = self.audit_pair(n, h)["signalEvidence"]
        self.assertEqual(signals["summary"]["sdkThrewRows"], 1)
        self.assertEqual(signals["exactMatches"][0]["sdkOutcome"], "threw")
        self.assertFalse(signals["driverDeliveryProven"])

    def test_sdk_state_is_literal_arguments_without_inventing_encoded_bytes(self):
        n, h = signal_pair()
        h["sdkArguments"] = {"kind": "SubmitState-argument", "state": {"Buttons": 4096, "LeftStickX": 0.5}, "encodingScope": "HMGamepadState-actual-parameters;encoded-report-unavailable"}
        sdk = self.audit_pair(n, h)["signalEvidence"]["hostEvidence"][0]["sdk"]
        self.assertEqual(sdk["actualArguments"]["state"]["LeftStickX"], 0.5)
        self.assertEqual(sdk["status"], "observed-state-argument")
        self.assertEqual(sdk["decodedControls"], "UNKNOWN")
        self.assertFalse(sdk["byteArgumentHashVerified"])

    def test_omitted_sdk_arguments_leave_only_connection_evidence(self):
        n, h = signal_pair(); h.pop("sdkArguments"); h["sampleOmitted"] = "line-byte-budget"
        signals = self.audit_pair(n, h)["signalEvidence"]
        self.assertEqual(signals["summary"]["exactRequestMatches"], 1)
        self.assertEqual(signals["summary"]["matchedSdkArgumentUnknownRows"], 1)
        self.assertEqual(signals["hostEvidence"][0]["sdk"]["status"], "UNKNOWN")

    def test_sdk_hash_conflict_and_partial_hex_never_verify_controls(self):
        for patch, expected in [({"sha256": "0"*64}, "DIFFERENT"), ({"hex": "0100", "hexBytes": 2, "hexTruncated": True}, "observed-byte-prefix")]:
            with self.subTest(patch=patch):
                n, h = signal_pair(); h["sdkArguments"].update(patch)
                sdk = self.audit_pair(n, h)["signalEvidence"]["hostEvidence"][0]["sdk"]
                self.assertEqual(sdk["status"], expected)
                self.assertFalse(sdk["byteArgumentHashVerified"])
                self.assertEqual(sdk["decodedControls"], "UNKNOWN")

    def test_signal_mirrors_and_prev_overlap_do_not_multiply_matches(self):
        n, h = signal_pair(); mirror = copy.deepcopy(n)
        mirror["writerPid"] = 100; mirror["time"] = "2026-10-22T17:42:43.001"
        result = self.archive({"nested\\native-detail.log.prev": [n], "virtual-gamepad.log": [mirror],
                               "input-host-signal.log": [h], "input-host-signal.log.prev": [h]})
        self.assertEqual(result["coverage"]["crossFileDuplicates"], 2)
        self.assertEqual(result["signalEvidence"]["summary"]["exactRequestMatches"], 1)
        self.assertEqual(result["signalEvidence"]["summary"]["nativeSignalRows"], 1)
        self.assertEqual(result["signalEvidence"]["summary"]["hostSignalRows"], 1)

    def test_same_file_signal_repeats_do_not_multiply_exact_requests(self):
        n, h = signal_pair()
        result = self.archive({"native-detail.log": [n,n], "input-host-signal.log": [h,h]})
        self.assertEqual(result["signalEvidence"]["summary"]["exactRequestMatches"], 1)
        self.assertEqual(result["signalEvidence"]["summary"]["repeatedSignalRows"], 2)

    def test_conflicting_same_key_is_ambiguous_no_cherry_picking(self):
        n, h = signal_pair(); conflict = copy.deepcopy(h); conflict["canonical"]["buttons"] = 0
        signals = self.archive({"native-detail.log": [n], "input-host-signal.log": [h,conflict]})["signalEvidence"]
        self.assertEqual(signals["summary"]["exactRequestMatches"], 0)
        self.assertEqual(signals["summary"]["ambiguousSignalKeys"], 1)
        self.assertEqual(signals["nativeEvidence"][0]["join"], "ambiguous-exact-key")

    def test_no_host_and_truncated_host_tail_remain_unproven(self):
        n, h = signal_pair()
        for files in [{"native-detail.log": [n]}, {"native-detail.log": [n], "input-host-signal.log": json.dumps(h)[:200]}]:
            with self.subTest(files=list(files)):
                result = self.archive(files)
                self.assertEqual(result["signalEvidence"]["status"], "unproven-from-export")
                self.assertEqual(result["signalEvidence"]["summary"]["exactRequestMatches"], 0)
                self.assertIn("missing-host-sdk-signal-records", result["signalEvidence"]["gaps"])
                if "input-host-signal.log" in files:
                    self.assertEqual(result["coverage"]["truncatedTailRows"], 1)

    def test_valid_records_before_truncated_tail_keep_only_partial_evidence(self):
        n, h = signal_pair()
        result = self.archive({"native-detail.log": [n], "input-host-signal.log": json.dumps(h) + '\n{"schema":'})
        self.assertEqual(result["signalEvidence"]["summary"]["exactRequestMatches"], 1)
        self.assertIn("archive-log-read-gaps;capture-completeness-UNKNOWN", result["signalEvidence"]["gaps"])
        self.assertEqual(result["coverage"]["truncatedTailRows"], 1)
        self.assertNotEqual(result["verdict"], "pass")

    def test_legacy_package_preserves_ack_but_new_chain_stays_unproven(self):
        result = self.archive({"native-lifecycle.log": [frame()]})
        self.assertTrue(result["proof"]["localHostAckObserved"])
        self.assertEqual(result["verdict"], "partial-local-evidence")
        self.assertEqual(result["signalEvidence"]["status"], "unproven-from-export")
        self.assertEqual(result["signalEvidence"]["summary"]["exactRequestMatches"], 0)
        self.assertIn("missing-native-signal-window-records", result["signalEvidence"]["gaps"])

    def test_early_host_binding_alias_reads_but_missing_exact_fields_do_not_guess(self):
        n, h = signal_pair(); h["binding"] = h.pop("request")
        self.assertEqual(self.audit_pair(n, h)["signalEvidence"]["summary"]["exactRequestMatches"], 1)
        h["wireTick"] = h.pop("wireMonotonicTick"); h["wireTickBucket"] = h.pop("sampleBucket"); h.pop("wireSampleSequence")
        self.assertEqual(self.audit_pair(n, h)["signalEvidence"]["summary"]["exactRequestMatches"], 0)

    def test_same_wire_bucket_does_not_join_a_later_first_sequence(self):
        n,h = signal_pair(); h["request"]["commandSequence"] += 1
        signals = self.audit_pair(n,h)["signalEvidence"]
        self.assertEqual(signals["summary"]["exactRequestMatches"], 0)

    def test_source_generation_change_does_not_rewrite_request_generation(self):
        n,h = signal_pair(); n["source"]["powerGeneration"] = 999
        signals = self.audit_pair(n,h)["signalEvidence"]
        self.assertEqual(signals["exactMatches"][0]["key"]["protocolPowerGeneration"], 1)
        self.assertEqual(signals["nativeEvidence"][0]["source"]["powerGeneration"], 999)

    def test_witness_bucket_gap_is_reported_without_claiming_lost_input(self):
        n,h = signal_pair(); n2=copy.deepcopy(n);h2=copy.deepcopy(h)
        n2["request"]["commandSequence"]=9; n2["request"]["sampleSequence"]=8
        n2["wireSampleSequence"]=8; n2["wireMonotonicTick"]=104001; n2["sampleBucket"]=104
        h2["request"]["commandSequence"]=9;h2["request"]["sampleSequence"]=8
        h2["canonical"]["sampleSequence"]=8;h2["canonical"]["monotonicTick"]=104001
        h2["wireSampleSequence"]=8;h2["wireMonotonicTick"]=104001;h2["sampleBucket"]=104
        signals=self.archive({"native-detail.log":[n,n2],"input-host-signal.log":[h,h2]})["signalEvidence"]
        self.assertEqual(signals["summary"]["exactRequestMatches"],2)
        self.assertEqual(signals["summary"]["wireBucketGapCandidates"],2)
        self.assertTrue(all(g["unobservedWitnessBuckets"]==2 for g in signals["witnessGaps"]))
        self.assertTrue(all("not-proof-of-input-loss" in g["scope"] for g in signals["witnessGaps"]))

    def test_no_cross_archive_session_stitching(self):
        n,h=signal_pair()
        for files in [{"native-detail.log":[n]}, {"input-host-signal.log":[h]}]:
            signals=self.archive(files)["signalEvidence"]
            self.assertEqual(signals["summary"]["exactRequestMatches"],0)

    def test_unmapped_controls_stay_unknown(self):
        signals=self.audit_pair()["signalEvidence"]
        domains=signals["exactMatches"][0]["controls"]["unmappedDomains"]
        self.assertEqual(domains["imu.quaternion"]["status"],"UNKNOWN")
        self.assertEqual(domains["touchpads"]["status"],"UNKNOWN")
        self.assertEqual(signals["sdkCoverage"]["allTargetPathsCovered"],"UNKNOWN")

    def test_actual_host_sdk_fixture_schema_parameters_and_coverage(self):
        text=(FIXTURES/"host-sdk-parameter-samples.jsonl").read_text(encoding="utf-8")
        signals=self.archive({"input-host-signal.log":text})["signalEvidence"]
        self.assertEqual(signals["summary"]["hostSignalRows"],2)
        self.assertEqual(signals["summary"]["exactRequestMatches"],0)
        self.assertEqual(signals["summary"]["unmatchedLiveHostSignalRows"],2)
        raw,state=signals["hostEvidence"]
        self.assertTrue(raw["sdk"]["byteArgumentHashVerified"])
        self.assertEqual(raw["sdk"]["actualArguments"]["length"],63)
        self.assertEqual(state["sdk"]["actualArguments"]["state"]["Axes"]["X"],0.625)
        self.assertEqual(state["sdk"]["actualArguments"]["state"]["Buttons"],1329)
        self.assertTrue(all(not h["issues"] for h in signals["hostEvidence"]))
        coverage=signals["sdkCoverage"]
        self.assertEqual(coverage["steamDeckPartialRawPathComplete"],"UNKNOWN")
        self.assertIn("excludes-SteamDeck",coverage["declaredCoverage"][0])
        self.assertEqual({b["persona"] for b in coverage["observedSdkBoundaries"]},{"elite","dualsense-edge"})

    def test_actual_highrate_fixture_internal_traffic_not_native_live_evidence(self):
        text=(FIXTURES/"host-highrate-samples.jsonl").read_text(encoding="utf-8")
        signals=self.archive({"input-host-signal.log.prev":text})["signalEvidence"]
        self.assertEqual(signals["summary"]["hostSignalRows"],42)
        self.assertEqual(signals["summary"]["internalHostSignalRows"],21)
        self.assertEqual(signals["summary"]["unmatchedLiveHostSignalRows"],21)
        self.assertEqual(signals["summary"]["exactRequestMatches"],0)
        self.assertEqual(signals["summary"]["sdkThrewRows"],1)
        self.assertEqual(signals["hostReasonCounts"],{"live-frame":21,"internal-touch":7,"internal-idle":7,"neutral-command":7})
        windows=[h["window"] for h in signals["hostEvidence"] if h["window"]]
        self.assertEqual(sum(w["calls"] for w in windows),220001)
        self.assertTrue(all(w["calls"]==w["returned"]+w["threw"] for w in windows))
        self.assertTrue(all(not h["userKeyPressProven"] for h in signals["hostEvidence"]))

    def test_both_sides_conflicting_native_witness_stay_ambiguous(self):
        n,h=signal_pair();other=copy.deepcopy(n);other["hostAckAccepted"]=False
        signals=self.archive({"native-detail.log":[n,other],"input-host-signal.log":[h]})["signalEvidence"]
        self.assertEqual(signals["summary"]["exactRequestMatches"],0)
        self.assertEqual(signals["summary"]["ambiguousSignalKeys"],1)

    def test_unknown_sdk_outcome_is_reported_as_gap(self):
        n,h=signal_pair();h.pop("outcome")
        signals=self.audit_pair(n,h)["signalEvidence"]
        self.assertEqual(signals["summary"]["exactRequestMatches"],1)
        self.assertEqual(signals["summary"]["hostOutcomeUnknownRows"],1)
        self.assertIn("sdk-call-outcome-unknown",signals["gaps"])

    def test_oversized_log_is_a_read_gap(self):
        from unittest.mock import patch
        with patch("controller_signal_reverse_audit.MAX_FILE_BYTES",1):
            result=self.audit_pair()
        self.assertEqual(len(result["coverage"]["skippedFiles"]),2)
        self.assertEqual(result["signalEvidence"]["status"],"unproven-from-export")
        self.assertIn("archive-log-read-gaps;capture-completeness-UNKNOWN",result["signalEvidence"]["gaps"])

    def test_bad_scalar_types_cannot_join(self):
        for field in ["protocolPowerGeneration", "wireSampleSequence", "wireMonotonicTick", "request.epoch", "request.commandSequence", "request.sampleSequence", "sampleBucket", "formatVersion"]:
            for value in [True, 1.0, "1", None, []]:
                with self.subTest(field=field,value=value):
                    n,h = signal_pair(); change_path(n,field,value)
                    self.assertEqual(self.audit_pair(n,h)["signalEvidence"]["summary"]["exactRequestMatches"], 0)


if __name__ == "__main__":
    unittest.main()
