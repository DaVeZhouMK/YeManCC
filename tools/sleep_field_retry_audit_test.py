import hashlib
import json
import unittest
from unittest.mock import patch
from datetime import timedelta
from io import BytesIO
from zipfile import ZipFile

import sleep_field_retry_audit as field_audit
from sleep_field_retry_audit import (AVAILABILITY, EXPORT_OPERATION_SCOPE, LONG_SCREEN_OFF,
                                     LONG_SCREEN_OFF_AC_SEGMENT,
                                     NATIVE_BUILD_PREFIX, NATIVE_DISK_SCOPE, NATIVE_RUNNING_SCOPE,
                                     audit, bounded_hash, candidate_native)
from sleep_kernel_history_reader import PROVIDER, WINDOWS_EPOCH
from sleep_kernel_history_reader_selftest import xml


BASE = 134410836275894937
REPORT = "windows-systempowerreport-{11111111-2222-3333-4444-555555555555}.json"


def row(seq, event, details, *, pid=20, birth=BASE):
    return dict(writerPid=pid, writerProcessCreation100ns=str(birth), writerSequence=seq,
                event=event, details=details)


def idle_display_exit(seq, **overrides):
    details = dict(eventId=507, reason=1, reason1Accepted=True, targetState=-1,
                   callbackGeneration=8, idleDisplayExit=True, residencyParsed=True,
                   continuingTransition=False, fileTime="2026-12-08 10:04:05.678")
    return row(seq, "kernel-power", details | overrides)


def wake(seq=1, when=BASE + 2, generation=8, **writer):
    return row(seq, "s0-user-wake-accepted", dict(generation=generation, eventFileTime100ns=when), **writer)


def route(seq=2, pre=BASE + 3, generation=8, intent=BASE + 1, *, staged=False, real=True):
    call = dict(callSerial=1, preflightFileTime=pre, returnedFileTime=BASE + 20,
                generation=generation, accepted=True, notificationSequence=7, win32Error=0) if real else None
    return row(seq, "sleep-request-route-result", dict(generation=generation, hibernate=False,
               retryIntentFileTime100ns=intent, staged=staged, attempts=[dict(invoked=True, apiCall=call)]))


def broadcast(seq=12, *, receipt=7, time=BASE + 8, source="callback", code=4, **writer):
    return row(seq, "power-broadcast", dict(receiptSequence=receipt, receiptFileTime100ns=time,
               receiptSource=source, code=code, generation=8), **writer)


def receipt_veto(seq=13, *, receipt=7, time=BASE + 8, source="callback", **writer):
    return row(seq, "s0-wake-ignored", dict(reason="newer-or-unknown-native-sleep-ingress",
               eventFileTime100ns=BASE + 7, sleepReceiptSequence=receipt,
               sleepReceiptFileTime100ns=time, sleepReceiptSource=source), **writer)


def long_session(**changes):
    details = dict(generation=8, source="Microsoft-Windows-Kernel-Power/506+507", entryReason=12, exitReason=1,
                   entryFileTime100ns=BASE, exitFileTime100ns=BASE + 2_930_000_001,
                   screenOffUs=292_999_999, sessionUs=293_000_000,
                   windowsSleepEntered=False, powerActionAuthorized=False)
    details.update(changes)
    return dict(row(10, LONG_SCREEN_OFF, details), writerPowerGeneration=8)


def ac_segment(seq=10, **changes):
    details = dict(exitReason=28, sessionContinues=True, windowsPowerStateAc=True)
    details.update(changes)
    return dict(long_session(**details), event=LONG_SCREEN_OFF_AC_SEGMENT, writerSequence=seq)


def receipt(selected, **changes):
    return dict({"schema": "ymcc.sleep-export-diagnostics.v1", "diagnostic": "WindowsSystemPowerReport",
                 "diagnosticOnly": True, "powerActionAuthorized": False, "status": "UNKNOWN",
                 "reason": "query-not-completed-successfully", "reportAvailable": False,
                 "query": {"ran": True, "completion": "deadline", "elapsedMs": 10031, "exitCode": 1460},
                 "selectedEvidence": selected}, **changes)


EXE = "YeManCC/YeManCC.exe"
IDENTITY = "YeManCC/native-build-identity.json"
CANDIDATE_MARKER = NATIVE_BUILD_PREFIX + "c" * 64
CANDIDATE_EXE = b"unit-test packaged native bytes\0" + CANDIDATE_MARKER.encode() + b"\0"
CANDIDATE_HASH = hashlib.sha256(CANDIDATE_EXE).hexdigest()


def make_candidate(path, *, bytes_to_package=CANDIDATE_EXE, alter_index=None, identity_build_id="c" * 64):
    native = json.dumps(dict(schema="ymcc.native-build-identity.v1", nativeBuildId=identity_build_id,
                            nativeBytes=len(CANDIDATE_EXE), nativeSha256=CANDIDATE_HASH)).encode()
    payload = [dict(path=EXE, bytes=len(CANDIDATE_EXE), sha256=CANDIDATE_HASH),
               dict(path=IDENTITY, bytes=len(native), sha256=hashlib.sha256(native).hexdigest())]
    if alter_index:
        alter_index(payload)
    with ZipFile(path, "w") as archive:
        archive.writestr(EXE, bytes_to_package)
        archive.writestr(IDENTITY, native)
        archive.writestr("YeManCC/export-identity.json", json.dumps(dict(
            schema=1, packageId="YeManCC", buildId="b" * 64, sourceTreeSha256="d" * 64, payload=payload)))
        archive.writestr("YeManCC/version.json", json.dumps(dict(version="0.0.46", nativeSha256="a" * 64)))


def disk_metadata(digest=CANDIDATE_HASH, scope=NATIVE_DISK_SCOPE):
    return f"nativeSha256={digest}\nnativeSha256Scope={scope}\n"


OPERATION = dict(schema=1, id="20-192-1", writerPid=20, writerProcessCreation100ns=str(BASE),
                 startedTickMs="192", ordinal="1", scope=EXPORT_OPERATION_SCOPE)


def availability(*, operation=OPERATION, **marker_overrides):
    marker = dict(schemaVersion=1, markerKnown=True, compiledMarker=CANDIDATE_MARKER,
                  evidenceScope=NATIVE_RUNNING_SCOPE, writerPid=20, writerProcessCreation100ns=str(BASE),
                  detailLogsRequired=False, powerActionAuthorized=False)
    marker.update(marker_overrides)
    return AVAILABILITY, dict(exportOperation=operation, runningNativeBuild=marker)


class FieldAudit(unittest.TestCase):
    def test_log_changed_during_read_is_not_bound_to_old_hash(self):
        read_history = field_audit.read_kernel_history

        def read_and_append(source):
            history = read_history(source)
            source.seek(0, 2)
            source.write(b"changed after history read")
            return history

        with patch.object(field_audit, "read_kernel_history", side_effect=read_and_append):
            with self.assertRaisesRegex(ValueError, "source ZIP changed during audit"):
                self.run_audit(wake(), route())

    def test_candidate_changed_during_read_is_not_bound_to_old_hash(self):
        read_member = field_audit.member
        with BytesIO() as candidate:
            make_candidate(candidate)

            def read_and_append(archive, name, **kwargs):
                found = read_member(archive, name, **kwargs)
                if name == IDENTITY:
                    candidate.seek(0, 2)
                    candidate.write(b"changed after identity read")
                return found

            with patch.object(field_audit, "member", side_effect=read_and_append):
                with self.assertRaisesRegex(ValueError, "candidate ZIP changed during audit"):
                    candidate_native(candidate)

    def run_audit(self, *rows, previous=(), process="20", malformed_tail=False, receipts=(),
                  manifest_extra="", with_candidate=False, candidate_build_id="c" * 64, delivery=None):
        def content(items):
            return "".join(json.dumps(item) + "\n" for item in items)
        with BytesIO() as source, BytesIO() as candidate:
            with ZipFile(source, "w") as zip:
                op = json.dumps(OPERATION)
                zip.writestr("YeManCC-export-manifest.txt", f"processId={process}\nexportOperation={op}\nappVersion=0.0.46.0\n" + manifest_extra)
                zip.writestr("sleep-facts.log", content(rows) + ("{" if malformed_tail else ""))
                if previous:
                    zip.writestr("sleep-facts.log.previous", content(previous))
                for member, report in receipts:
                    zip.writestr(member, json.dumps(report))
            if with_candidate:
                make_candidate(candidate, identity_build_id=candidate_build_id)
            # Both streams start at the end, as left by ZipFile's writer.
            result = audit(source, candidate_path=candidate if with_candidate else None,
                           candidate_receipt_path=delivery(candidate) if delivery else None)
            self.assertEqual(result["zipSha256"], hashlib.sha256(source.getbuffer()).hexdigest())
            if with_candidate:
                self.assertEqual(result["buildComparison"]["candidate"]["zipSha256"],
                                 hashlib.sha256(candidate.getbuffer()).hexdigest())
            return result

    @staticmethod
    def candidate_delivery(candidate, **overrides):
        receipt = dict(status="LOCAL_TESTEXPORT_VERIFIED", candidate=55, formalRelease=False,
                       zipBytes=len(candidate.getbuffer()), zipSha256=hashlib.sha256(candidate.getbuffer()).hexdigest(),
                       nativeExeSha256=CANDIDATE_HASH, nativeBuildId="c" * 64, exportBuildId="b" * 64,
                       sourceTreeSha256="d" * 64)
        return BytesIO(json.dumps(receipt | overrides).encode())

    def test_candidate_receipt_binds_files_but_not_historical_sleep(self):
        delivery = self.candidate_delivery
        result = self.run_audit(with_candidate=True, delivery=delivery,
                                receipts=[availability(compiledMarker=NATIVE_BUILD_PREFIX + "a" * 64)])
        build = result["buildComparison"]
        self.assertEqual(build["candidatePackageBinding"]["state"], "VERIFIED_LOCAL_PACKAGE_MATCH")
        self.assertEqual(build["candidatePackageBinding"]["candidate"], 55)
        self.assertEqual(build["runningMarker"]["state"], "RUNNING_MARKER_MISMATCH")
        self.assertEqual(result['candidateEpisodeScreening']['state'], 'EXPORT_BUILD_MISMATCH')
        self.assertFalse(any(result["claims"].values()))
        for key, value in (("zipBytes", 1), ("zipSha256", "a" * 64), ("nativeExeSha256", "a" * 64),
                           ("nativeBuildId", "a" * 64), ("exportBuildId", "a" * 64), ("sourceTreeSha256", None)):
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, "does not match verification receipt"):
                self.run_audit(with_candidate=True, delivery=lambda candidate: delivery(candidate, **{key: value}))
        with self.assertRaisesRegex(ValueError, "requires a candidate package"):
            self.run_audit(delivery=delivery)

    def test_sleep_receipt_exact_identity_rotation_and_unknown_bound(self):
        known = broadcast()
        result = self.run_audit(known, receipt_veto(), previous=[known])
        hit = result["sleepReceiptDiagnostics"]["recent"][0]
        self.assertEqual(hit["state"], "MATCHED")
        self.assertEqual(int(hit["receiptFileTime100ns"]) - int(hit["eventFileTime100ns"]), 1)
        self.assertEqual(hit["broadcast"]["member"], "sleep-facts.log.previous")
        self.assertFalse(any(result["claims"].values()))
        unknown = self.run_audit(broadcast(time=0, code=0), receipt_veto(time=0))
        self.assertEqual(unknown["sleepReceiptDiagnostics"]["recent"][0]["state"], "MATCHED_UNKNOWN_TIME")

    def test_sleep_receipt_no_cross_writer_source_or_ambiguous_binding(self):
        legacy = broadcast()
        del legacy["details"]["receiptFileTime100ns"]
        for rows, expected in (
            ([broadcast(birth=BASE+1), receipt_veto()], "NO_MATCHING_BROADCAST"),
            ([broadcast(source="window"), receipt_veto()], "RECEIPT_MISMATCH"),
            ([broadcast(time=BASE+9), receipt_veto()], "RECEIPT_MISMATCH"),
            ([broadcast(code=7), receipt_veto()], "RECEIPT_MISMATCH"),
            ([broadcast(), broadcast(seq=14), receipt_veto()], "AMBIGUOUS_BROADCAST"),
            ([broadcast(), broadcast(time=BASE+9), receipt_veto()], "CONFLICTING_WRITER_SEQUENCE"),
            ([broadcast(), receipt_veto(), row(13, "unrelated", {})], "CONFLICTING_WRITER_SEQUENCE"),
            ([legacy, receipt_veto()], "INCOMPLETE_BROADCAST"),
            ([broadcast(), receipt_veto(source=None)], "INCOMPLETE_VETO"),
        ):
            with self.subTest(expected=expected):
                result = self.run_audit(*rows)
                self.assertEqual(result["sleepReceiptDiagnostics"]["recent"][0]["state"], expected)
                self.assertEqual(result["status"], "NO_CONFLICT_ESTABLISHED")

    def test_sleep_receipt_reports_bounded_recent_vetoes(self):
        result = self.run_audit(broadcast(), *(receipt_veto(seq=n) for n in range(20, 70)))
        block = result["sleepReceiptDiagnostics"]
        self.assertEqual(block["vetoRows"], 50)
        self.assertEqual(len(block["recent"]), 32)
        self.assertEqual(block["recent"][0]["veto"]["writerSequence"], 38)
        self.assertEqual(block["recent"][-1]["veto"]["writerSequence"], 69)

    def test_ready_veto_summary_keeps_its_own_scope_and_raw_sequence(self):
        def veto(seq, **details):
            content = dict(generation=8, kind="sleep-timeout", originalHumanIntent100ns=BASE+1,
                           previousEntry100ns=0, observedEntry100ns=BASE+3, stage="after-power-read",
                           reason="newer-original-entry", powerActionDispatched=False)
            return row(seq, "sleep-retry-admission-veto", content | details)

        p = veto(12)
        other = veto(15)
        other["writerProcessCreation100ns"] = str(BASE+1)
        missing_seq = veto(0)
        result = self.run_audit(p, veto(13), row(13, "other", {}),
                                veto(14, powerActionDispatched=0), other, missing_seq, previous=[p])
        summary = result["retryAdmissionDiagnostics"]
        self.assertEqual(summary["recorded"], 1)
        self.assertEqual(summary["conflictingSequences"], 1)
        self.assertEqual(summary["invalidRows"], 2)
        self.assertEqual(summary["recent"][0]["fact"],
                         dict(member="sleep-facts.log.previous", line=1, writerSequence=12))
        self.assertEqual(summary["recent"][0]["previousEntry100ns"], "0")
        self.assertEqual(summary["recent"][0]["observedEntry100ns"], str(BASE+3))
        self.assertEqual(summary["recent"][0]["stage"], "after-power-read")
        self.assertEqual(result["counts"]["calls"], 0)
        self.assertFalse(any(result["claims"].values()))
        self.assertEqual(result["status"], "NO_CONFLICT_ESTABLISHED")

    def test_ready_veto_rejects_bad_evidence_and_keeps_recent_rows_bounded(self):
        def veto(seq, **overrides):
            details = dict(generation=8, kind="unexpected-wake", originalHumanIntent100ns=BASE+1,
                           previousEntry100ns=BASE+1, observedEntry100ns=BASE+2,
                           stage="after-power-read", reason="newer-original-entry", powerActionDispatched=False)
            return row(seq, "sleep-retry-admission-veto", details | overrides)

        result = self.run_audit(veto(1, observedEntry100ns=BASE+1), veto(2, generation=True),
                                veto(3, reason="power-boundary-changed", stage="before-power-read"),
                                veto(4, kind=[]), veto(5, originalHumanIntent100ns=0),
                                veto(6, reason="power-observation-unavailable", stage="power-read"),
                                *(veto(n) for n in range(10, 55)))
        summary = result["retryAdmissionDiagnostics"]
        self.assertEqual(summary["recorded"], 46)
        self.assertEqual(summary["invalidRows"], 5)
        self.assertEqual(len(summary["recent"]), 32)
        self.assertEqual(summary["recent"][0]["fact"]["writerSequence"], 23)
        self.assertEqual(summary["recent"][-1]["fact"]["writerSequence"], 54)
        self.assertEqual(self.run_audit(row(1, "legacy", {}))["retryAdmissionDiagnostics"]["recorded"], 0)

    def test_final_s0_veto_distinguishes_unsupported_and_unreadable_without_claiming_no_call(self):
        def veto(seq, known=True, aoac=False, **extra):
            return row(seq, "sleep-request-s0-capability-veto",
                       dict(generation=8, capabilitiesKnown=known, aoAc=aoac, apiCalled=False) | extra)

        duplicate = veto(2)
        foreign = dict(veto(13), writerProcessCreation100ns=str(BASE + 1))
        result = self.run_audit(
            duplicate, veto(3, False, None), veto(4), row(4, "conflict", {}),
            veto(5, True, 0), veto(6, False, False), veto(7, True, None),
            veto(8, 1, False), veto(9, apiCalled=0), veto(10, generation=True),
            veto(11, apiCalled=True), veto(12, generation=0), foreign,
            veto(0), veto((1 << 64) - 1), previous=[duplicate])
        summary = result["finalS0CapabilityVetoDiagnostics"]
        self.assertEqual((summary["recorded"], summary["invalidRows"],
                          summary["otherWriterRows"], summary["conflictingSequences"]), (2, 10, 1, 1))
        self.assertEqual([item["reason"] for item in summary["recent"]],
                         ["s0-not-supported", "capability-read-failed"])
        self.assertEqual(summary["recent"][0]["fact"]["writerSequence"], 2)
        self.assertEqual(result["counts"]["calls"], 0)
        self.assertEqual(result["status"], "NO_CONFLICT_ESTABLISHED")
        self.assertFalse(any(result["claims"].values()))
        # A different call in the same generation is real evidence, not negated
        # or assigned to the veto solely by adjacent sequence or generation.
        result = self.run_audit(veto(1), route(2))
        self.assertEqual(result["counts"]["calls"], 1)
        self.assertEqual(result["finalS0CapabilityVetoDiagnostics"]["recorded"], 1)
        self.assertFalse(result["claims"]["absenceOfCallsProven"])

    def test_final_s0_veto_recent_rows_are_bounded(self):
        summary = self.run_audit(*(row(seq, "sleep-request-s0-capability-veto", dict(
            generation=8, capabilitiesKnown=True, aoAc=False, apiCalled=False))
            for seq in range(1, 41)))["finalS0CapabilityVetoDiagnostics"]
        self.assertEqual(summary["recorded"], 40)
        self.assertEqual([item["fact"]["writerSequence"] for item in summary["recent"]], list(range(9, 41)))

    def test_final_classic_veto_does_not_erase_a_real_s0_call_or_borrow_its_identity(self):
        def veto(seq, **extra):
            return row(seq, "sleep-request-classic-capability-veto", dict(
                generation=8, capabilitiesKnown=True, traditionalSleepAvailable=False, apiCalled=False) | extra)

        earlier_call = route(1)
        duplicate = veto(2)
        foreign = dict(veto(11), writerProcessCreation100ns=str(BASE + 1))
        wrong_mode = row(10, "sleep-request-classic-capability-veto", dict(
            generation=8, capabilitiesKnown=True, aoAc=False, apiCalled=False))
        result = self.run_audit(earlier_call, duplicate, veto(3, capabilitiesKnown=False, traditionalSleepAvailable=None),
                                veto(4, traditionalSleepAvailable=0), veto(5, traditionalSleepAvailable=True),
                                veto(6, apiCalled=True), veto(7), row(7, "other", {}), veto(0), veto((1 << 64) - 1),
                                wrong_mode, foreign, previous=[duplicate])
        summary = result["finalClassicCapabilityVetoDiagnostics"]
        self.assertEqual((summary["recorded"], summary["invalidRows"], summary["otherWriterRows"],
                          summary["conflictingSequences"]), (2, 6, 1, 1))
        self.assertEqual([(item["fact"]["writerSequence"], item["reason"]) for item in summary["recent"]],
                         [(2, "classic-sleep-not-supported"), (3, "capability-read-failed")])
        self.assertNotIn("windowsCallSerial", summary["recent"][0])
        self.assertEqual(result["finalS0CapabilityVetoDiagnostics"]["recorded"], 0)
        self.assertEqual(result["counts"]["calls"], 1)
        self.assertFalse(result["claims"]["absenceOfCallsProven"])

    def test_final_classic_veto_retains_latest_distinct_rows_only(self):
        summary = self.run_audit(*(row(seq, "sleep-request-classic-capability-veto", dict(
            generation=8, capabilitiesKnown=True, traditionalSleepAvailable=False, apiCalled=False))
            for seq in range(1, 41)))["finalClassicCapabilityVetoDiagnostics"]
        self.assertEqual(summary["recorded"], 40)
        self.assertEqual([x["fact"]["writerSequence"] for x in summary["recent"]], list(range(9, 41)))

    def test_final_button_veto_keeps_same_writer_and_exact_stage_without_assigning_a_call(self):
        def veto(seq, **extra):
            return row(seq, "sleep-request-button-action-veto",
                       dict(generation=8, stage="final-before-system-sleep", buttonAction="hibernate") | extra)

        duplicate = veto(2)
        legacy = row(4, "sleep-request-button-action-veto", dict(generation=8, buttonAction="hibernate"))
        foreign = dict(veto(12), writerProcessCreation100ns=str(BASE + 1))
        result = self.run_audit(route(1), duplicate, veto(3, buttonAction="non-sleep-or-unknown"), legacy,
                                veto(5, generation=True), veto(6, buttonAction="sleep"),
                                veto(7, stage="earlier"), veto(8, stage=None), veto(9, apiCalled=True),
                                veto(10), row(10, "conflict", {}), veto(0), veto((1 << 64) - 1), foreign,
                                previous=[duplicate])
        summary = result["finalButtonActionVetoDiagnostics"]
        self.assertEqual((summary["recorded"], summary["invalidRows"], summary["unstagedRows"],
                          summary["otherWriterRows"], summary["conflictingSequences"]), (2, 7, 1, 1, 1))
        self.assertEqual([(x["fact"]["writerSequence"], x["buttonAction"]) for x in summary["recent"]],
                         [(2, "hibernate"), (3, "non-sleep-or-unknown")])
        self.assertEqual(summary["recent"][0]["generation"], 8)
        self.assertNotIn("windowsCallSerial", summary["recent"][0])
        self.assertEqual(result["counts"]["calls"], 1)
        self.assertFalse(result["claims"]["absenceOfCallsProven"])
        self.assertEqual(self.run_audit(row(1, "legacy", {}))["finalButtonActionVetoDiagnostics"]["recorded"], 0)

    def test_final_button_veto_retains_only_latest_distinct_valid_rows(self):
        summary = self.run_audit(*(row(seq, "sleep-request-button-action-veto", dict(
            generation=8, stage="final-before-system-sleep", buttonAction="hibernate"))
            for seq in range(1, 41)))["finalButtonActionVetoDiagnostics"]
        self.assertEqual(summary["recorded"], 40)
        self.assertEqual([item["fact"]["writerSequence"] for item in summary["recent"]], list(range(9, 41)))

    @staticmethod
    def game_rows(pid=55, created=BASE + 10):
        identity = dict(pid=pid, processCreated=str(created))
        attempt = dict(identity, generation=9, attempt=2, elapsedMs=300, final=False)
        return (
            row(30, "sleep-game-pause-receipt", dict(identity, schemaVersion=1, generation=8, candidatePid=pid, paused=True)),
            row(31, "sleep-game-recovery-attempt", dict(attempt, owner="sleep", sleepOwnerGeneration=8,
                apiAccepted=True, confirmationOnly=False, ready=True, sameSession=True,
                threadStateKnown=True, threads=4, suspendedThreads=0)),
            row(32, "sleep-game-recovery-confirmed", dict(attempt, basis="current-attempt-zero-suspend-counts", markerRemoved=True)),
        )

    def test_exact_native_game_lease_pair_has_separate_pause_and_no_physical_claim(self):
        pause, attempt, confirm = self.game_rows()
        result = self.run_audit(confirm, previous=(pause, attempt, attempt))
        game = result["gameRecoveryDiagnostics"]
        self.assertEqual(game["correlatedSleepLeaseConfirmations"], 1)
        self.assertEqual(game["withEarlierExactPauseReceipt"], 1)
        matched, = game["recent"]
        self.assertEqual([matched[role]["writerSequence"] for role in
                          ("pauseReceipt", "attemptReceipt", "confirmReceipt")], [30, 31, 32])
        self.assertEqual(matched["processCreated100ns"], str(BASE + 10))
        self.assertFalse(any(result["claims"].values()))

    def test_game_attempts_do_not_borrow_a_different_process_or_writer(self):
        pause, attempt, confirm = self.game_rows()
        for changed in ({"processCreated": str(BASE + 11)}, {"pid": 56}, {"generation": 10}, {"attempt": 3}):
            with self.subTest(changed=changed):
                result = self.run_audit(pause, attempt, confirm | {"details": confirm["details"] | changed})
                game = result["gameRecoveryDiagnostics"]
                self.assertEqual(game["correlatedSleepLeaseConfirmations"], 0)
                self.assertEqual(game["unpairedConfirmations"], 1)
        result = self.run_audit(pause, attempt | {"writerPid": 21}, confirm)
        game = result["gameRecoveryDiagnostics"]
        self.assertEqual(game["otherWriterRows"], 1)
        self.assertEqual(game["unpairedConfirmations"], 1)

    def test_game_readback_rejects_non_sleep_unconfirmed_and_reordered_pairs(self):
        pause, attempt, confirm = self.game_rows()
        for changed in ({"owner": "manual"}, {"owner": "orphan-fallback"}, {"threadStateKnown": False},
                        {"suspendedThreads": 1}, {"threads": 0}, {"apiAccepted": False},
                        {"elapsedMs": 301}, {"final": True}):
            with self.subTest(changed=changed):
                game = self.run_audit(pause, attempt | {"details": attempt["details"] | changed}, confirm)["gameRecoveryDiagnostics"]
                self.assertEqual(game["correlatedSleepLeaseConfirmations"], 0)
                self.assertEqual(game["notConfirmedSleepLeasePairs"], 1)
        without_removal = confirm | {"details": confirm["details"] | {"markerRemoved": False}}
        for invalid in (without_removal, confirm | {"writerSequence": 29}):
            game = self.run_audit(pause, attempt, invalid)["gameRecoveryDiagnostics"]
            self.assertEqual(game["correlatedSleepLeaseConfirmations"], 0)
        game = self.run_audit(pause, attempt)["gameRecoveryDiagnostics"]
        self.assertEqual(game["correlatedSleepLeaseConfirmations"], 0)

    def test_ambiguous_game_keys_or_sequence_conflicts_do_not_correlate(self):
        pause, attempt, confirm = self.game_rows()
        repeated = attempt | {"writerSequence": 33}
        game = self.run_audit(pause, attempt, confirm, repeated)["gameRecoveryDiagnostics"]
        self.assertEqual(game["ambiguousConfirmationKeys"], 1)
        self.assertEqual(game["recent"], [])
        conflicting = row(31, "other-event", {})
        game = self.run_audit(pause, conflicting, attempt, confirm)["gameRecoveryDiagnostics"]
        self.assertEqual(game["conflictingSequences"], 1)
        self.assertEqual(game["recent"], [])

    def test_game_confirmation_only_does_not_claim_a_new_resume_call_or_old_pause(self):
        pause, attempt, confirm = self.game_rows()
        attempt["details"].update(apiAccepted=False, confirmationOnly=True)
        confirm["details"]["basis"] = "prior-action-zero-suspend-counts"
        pause["details"]["processCreated"] = str(BASE + 9)
        game = self.run_audit(pause, attempt, confirm)["gameRecoveryDiagnostics"]
        self.assertEqual(game["correlatedSleepLeaseConfirmations"], 1)
        self.assertEqual(game["withEarlierExactPauseReceipt"], 0)
        self.assertIsNone(game["recent"][0]["pauseReceipt"])
        self.assertEqual(game["recent"][0]["basis"], "prior-action-zero-suspend-counts")
        self.assertFalse(game["recent"][0]["apiAcceptedThisAttempt"])

    def test_game_recent_is_bounded_but_exact_owned_total_is_not_truncated(self):
        records = []
        for i in range(40):
            for j, original in enumerate(self.game_rows(pid=55 + i)):
                records.append(original | {"writerSequence": 40 + 3 * i + j})
        game = self.run_audit(*records)["gameRecoveryDiagnostics"]
        self.assertEqual(game["correlatedSleepLeaseConfirmations"], 40)
        self.assertEqual(game["withEarlierExactPauseReceipt"], 40)
        self.assertEqual(len(game["recent"]), 32)
        self.assertEqual(game["recent"][0]["pid"], 63)
        self.assertEqual(game["recent"][-1]["pid"], 94)

    def test_timeout_stops_report_reasons_without_inventing_windows_calls_or_sleep(self):
        def stop(seq, reason="timeout-dispatch-window-expired", **extra):
            return row(seq, "sleep-timeout-stopped", dict(
                reason=reason, originalHumanIntent100ns=BASE, mandatoryEvidence=True, detailLogsRequired=False) | extra)

        dup = stop(2)
        result = self.run_audit(route(1), dup, stop(3, "power-button-wake"),
                                stop(4, "classified-wake-or-windows-success"), stop(5, "final-deadline-veto"),
                                stop(6, "unknown-future-native-reason"), stop(7, originalHumanIntent100ns=BASE - 1),
                                stop(8, mandatoryEvidence=False), stop(9, ""), stop(10, "s" * 100),
                                stop(11), row(11, "unrelated", {}), stop(0), stop((1 << 64) - 1),
                                dict(stop(13), writerProcessCreation100ns=str(BASE + 1)), previous=[dup])
        report = result["timeoutStopDiagnostics"]
        self.assertEqual((report["recorded"], report["invalidRows"], report["otherWriterRows"],
                          report["conflictingSequences"]), (5, 6, 1, 1))
        self.assertEqual(report["reasonGroups"], {"dispatch-window-expired": 1, "power-button-wake": 1,
                         "classified-wake-or-windows-success": 1, "final-handoff-veto": 1, "other": 1})
        self.assertEqual([x["fact"]["writerSequence"] for x in report["recent"]], [2, 3, 4, 5, 6])
        self.assertEqual(report["recent"][0]["originalHumanIntent100ns"], str(BASE))
        self.assertNotIn("windowsCallSerial", report["recent"][3])
        self.assertEqual(result["counts"]["calls"], 1)
        self.assertFalse(result["claims"]["absenceOfCallsProven"])

    def test_timeout_stop_recent_is_bounded_and_counts_all_owned_facts(self):
        report = self.run_audit(*(row(seq, "sleep-timeout-stopped", dict(
            reason="observed-original-dispatch-window-expired", originalHumanIntent100ns=BASE,
            mandatoryEvidence=True, detailLogsRequired=False)) for seq in range(1, 41)))["timeoutStopDiagnostics"]
        self.assertEqual(report["reasonGroups"]["dispatch-window-expired"], 40)
        self.assertEqual([x["fact"]["writerSequence"] for x in report["recent"]], list(range(9, 41)))

    def test_handoff_rejection_diagnostics_keep_writer_and_timing_scope(self):
        def handoff(seq, **overrides):
            return row(seq, "sleep-hibernate-handoff-ignored",
                       dict(reason="newer-original-kernel-sleep-entry", eventFileTime100ns=BASE,
                            latestEntryFileTime100ns=BASE + 1, callbackGeneration=8, generation=8) | overrides)

        first = handoff(2)
        other = dict(handoff(3), writerProcessCreation100ns=str(BASE + 1))
        result = self.run_audit(first, other, handoff(4), row(4, "unknown", {}), handoff(0),
                                handoff(5, latestEntryFileTime100ns=BASE), handoff(6, generation=True),
                                handoff(7, generation=9, reason="retired-native-generation", latestEntryFileTime100ns=0),
                                handoff(8, generation=9), handoff(9, reason="retired-native-generation"),
                                previous=[first])
        block = result["hibernateHandoffDiagnostics"]
        self.assertEqual((block["recorded"], block["invalidRows"], block["conflictingSequences"],
                          block["otherWriterRows"]), (2, 5, 1, 1))
        self.assertEqual(block["recent"][0]["fact"],
                         dict(member="sleep-facts.log.previous", line=1, writerSequence=2))
        self.assertEqual(block["recent"][0]["eventFileTime100ns"], str(BASE))
        self.assertEqual(block["recent"][1]["latestEntryFileTime100ns"], "0")
        self.assertEqual(block["recent"][1]["reason"], "retired-native-generation")
        self.assertEqual(result["counts"]["calls"], 0)
        self.assertEqual(result["status"], "NO_CONFLICT_ESTABLISHED")
        self.assertFalse(any(result["claims"].values()))

    def test_handoff_stage_distinguishes_commit_from_late_delivery(self):
        payload = dict(reason="newer-original-kernel-sleep-entry", eventFileTime100ns=BASE,
                       latestEntryFileTime100ns=BASE + 1, callbackGeneration=8, generation=8)
        stages = ("before-commit", "before-consumer-delivery", "before-window-post")
        event = "sleep-hibernate-handoff-ignored"
        result = self.run_audit(row(1, event, payload),
                                *(row(seq, event, dict(payload, stage=stage))
                                  for seq, stage in enumerate(stages, 2)),
                                row(5, event, dict(payload, stage="completed-s4")))
        block = result["hibernateHandoffDiagnostics"]
        self.assertEqual((block["recorded"], block["invalidRows"]), (4, 1))
        self.assertEqual([r["stage"] for r in block["recent"]], ["legacy-stage-unrecorded", *stages])
        self.assertFalse(any(result["claims"].values()))

    def test_handoff_recent_rows_are_bounded_but_recorded_count_is_not(self):
        result = self.run_audit(*(row(seq, "sleep-hibernate-handoff-ignored",
                                     dict(reason="newer-original-kernel-sleep-entry", eventFileTime100ns=BASE,
                                          latestEntryFileTime100ns=BASE + 1, callbackGeneration=1, generation=1))
                                  for seq in range(1, 51)))
        block = result["hibernateHandoffDiagnostics"]
        self.assertEqual(block["recorded"], 50)
        self.assertEqual(len(block["recent"]), 32)
        self.assertEqual(block["recent"][0]["fact"]["writerSequence"], 19)
        self.assertEqual(block["recent"][-1]["fact"]["writerSequence"], 50)
        self.assertEqual(self.run_audit()["hibernateHandoffDiagnostics"]["recorded"], 0)

    def test_idle_display_marker_binds_writer_sequence_and_does_not_change_route_verdict(self):
        first = idle_display_exit(3)
        legacy = idle_display_exit(4)
        del legacy["details"]["idleDisplayExit"]
        conflict = idle_display_exit(5)
        other_birth = dict(idle_display_exit(6), writerProcessCreation100ns=str(BASE + 1))
        other_pid = dict(idle_display_exit(7), writerPid=19)
        original = self.run_audit(wake(), route())
        result = self.run_audit(wake(), route(), first, legacy, conflict, row(5, "unknown", {}),
                                other_birth, other_pid, idle_display_exit(8, idleDisplayExit=False),
                                idle_display_exit(9, reason=0, reason1Accepted=False),
                                previous=[first])
        block = result["idleDisplayExitDiagnostics"]
        self.assertEqual((block["recorded"], block["invalidRows"], block["conflictingSequences"],
                          block["otherWriterRows"]), (2, 0, 1, 2))
        self.assertEqual(block["recent"][0], dict(fact=dict(member="sleep-facts.log.previous",
                              line=1, writerSequence=3), callbackGeneration=8, reason=1,
                              reason1Accepted=True, fileTime="2026-12-08 10:04:05.678"))
        self.assertFalse(block["recent"][1]["reason1Accepted"])
        for key in ("findings", "status", "claims", "lateJournalCorrelations", "timedWakeRows"):
            self.assertEqual(result[key], original[key])
        self.assertEqual(result["counts"]["calls"], original["counts"]["calls"])
        self.assertEqual(self.run_audit(legacy)["idleDisplayExitDiagnostics"]["recorded"], 0)

    def test_idle_display_marker_rejects_contradictory_rows_and_invalid_sequences(self):
        details = (dict(eventId=506), dict(reason=20), dict(reason=-1), dict(reason=True),
                   dict(reason1Accepted=False), dict(residencyParsed=1), dict(continuingTransition=True),
                   dict(callbackGeneration=0), dict(fileTime="invalid"), dict(fileTime="not-recorded"),
                   dict(idleDisplayExit=1), dict(idleDisplayExit=None))
        rows = [idle_display_exit(seq, **override) for seq, override in enumerate(details, 1)]
        block = self.run_audit(*rows, idle_display_exit(0), idle_display_exit((1 << 64) - 1),
                               idle_display_exit(True))["idleDisplayExitDiagnostics"]
        self.assertEqual(block["recorded"], 0)
        self.assertEqual(block["invalidRows"], len(rows) + 3)
        self.assertFalse(block["recent"])

    def test_idle_display_marker_recent_is_bounded_independently_of_total(self):
        result = self.run_audit(*(idle_display_exit(i) for i in range(50, 0, -1)))
        block = result["idleDisplayExitDiagnostics"]
        self.assertEqual(block["recorded"], 50)
        self.assertEqual([x["fact"]["writerSequence"] for x in block["recent"]], list(range(19, 51)))
        self.assertEqual(result["counts"]["calls"], 0)
        self.assertEqual(result["status"], "NO_CONFLICT_ESTABLISHED")

    def test_late_idle_markers_report_only_their_own_stage(self):
        first = row(3, "s0-wake-ignored", dict(reason="late-idle-display-506",
                    callbackGeneration=8, eventFileTime100ns=BASE, actionPermitted=False))
        window = row(4, "s0-wake-ignored", dict(reason="idle-display-506-before-window-delivery",
                     eventFileTime100ns=BASE, actionPermitted=False))
        early_false = idle_display_exit(5, idleDisplayExit=False)
        during = row(6, "s0-wake-ignored", dict(reason="idle-display-506-during-window-delivery",
                     eventFileTime100ns=BASE, actionPermitted=False))
        baseline = self.run_audit(wake(), route(), early_false)
        result = self.run_audit(wake(), route(), first, window, early_false, during, previous=[first])
        block = result["lateIdleDisplayExitDiagnostics"]
        self.assertEqual(block["recorded"], 3)
        self.assertEqual(block["recent"], [
            dict(fact=dict(member="sleep-facts.log.previous", line=1, writerSequence=3),
                 reason="late-idle-display-506", stage="before-callback-publication",
                 eventFileTime100ns=str(BASE), callbackGeneration=8, actionPermitted=False),
            dict(fact=dict(member="sleep-facts.log", line=4, writerSequence=4),
                 reason="idle-display-506-before-window-delivery", stage="before-window-work",
                 eventFileTime100ns=str(BASE), actionPermitted=False),
            dict(fact=dict(member="sleep-facts.log", line=6, writerSequence=6),
                 reason="idle-display-506-during-window-delivery", stage="before-window-wake-delivery",
                 eventFileTime100ns=str(BASE), actionPermitted=False)])
        for key in ("findings", "status", "claims", "idleDisplayExitDiagnostics", "sleepReceiptDiagnostics"):
            self.assertEqual(result[key], baseline[key])
        self.assertEqual(result["counts"]["calls"], baseline["counts"]["calls"])
        self.assertEqual(baseline["lateIdleDisplayExitDiagnostics"]["recorded"], 0)

    def test_late_idle_markers_reject_invalid_or_conflicting_rows_and_bound_recent(self):
        late = dict(reason="late-idle-display-506", callbackGeneration=8,
                    eventFileTime100ns=BASE, actionPermitted=False)
        def fact(seq, **change):
            return row(seq, "s0-wake-ignored", late | change)
        controls = [fact(0), fact((1 << 64) - 1), fact(2, callbackGeneration=True),
                    fact(3, callbackGeneration=None), fact(4, eventFileTime100ns=str(BASE)),
                    fact(5, actionPermitted=0), fact(6, actionPermitted=True),
                    fact(7, eventFileTime100ns=(1 << 64) - 1), fact(8), row(8, "unrelated", {}),
                    dict(fact(9), writerProcessCreation100ns=str(BASE + 1)),
                    fact(10, reason=["late-idle-display-506"])]
        block = self.run_audit(*controls, *(fact(seq) for seq in range(20, 70)))["lateIdleDisplayExitDiagnostics"]
        self.assertEqual((block["recorded"], block["invalidRows"], block["conflictingSequences"],
                          block["otherWriterRows"]), (50, 8, 1, 1))
        self.assertEqual([item["fact"]["writerSequence"] for item in block["recent"]], list(range(38, 70)))

    def test_window_veto_diagnostics_never_count_as_wake_or_call_evidence(self):
        missing = row(3, "s0-user-wake-ignored", dict(reason="missing-or-future-original-event-time",
                      eventFileTime100ns=0, manualVetoOnly=True, actionPermitted=False))
        nonzero = row(4, "s0-user-wake-ignored", dict(reason="missing-or-future-original-event-time",
                      eventFileTime100ns=BASE + 1, manualVetoOnly=True, actionPermitted=False))
        successor = row(5, "kernel-power-wake-before-latest-entry", dict(eventFileTime100ns=BASE,
                        laterEntryFileTime100ns=BASE + 1, generation=8, successorWake=False, actionPermitted=False))
        baseline = self.run_audit(wake(), route())
        result = self.run_audit(wake(), route(), missing, nonzero, successor, previous=[missing])
        block = result["s0WindowVetoDiagnostics"]
        self.assertEqual(block["recorded"], 3)
        self.assertEqual(block["recent"], [
            dict(fact=dict(member="sleep-facts.log.previous", line=1, writerSequence=3), kind="manual-veto-only",
                 eventFileTime100ns="0", timestampEvidence="missing", actionPermitted=False),
            dict(fact=dict(member="sleep-facts.log", line=4, writerSequence=4), kind="manual-veto-only",
                 eventFileTime100ns=str(BASE + 1), timestampEvidence="rejected-nonzero", actionPermitted=False),
            dict(fact=dict(member="sleep-facts.log", line=5, writerSequence=5), kind="superseded-by-kernel-entry",
                 eventFileTime100ns=str(BASE), laterEntryFileTime100ns=str(BASE + 1), generation=8,
                 actionPermitted=False)])
        for key in ("findings", "status", "claims", "timedWakeRows", "lateJournalCorrelations"):
            self.assertEqual(result[key], baseline[key])
        self.assertEqual(result["counts"]["calls"], baseline["counts"]["calls"])
        self.assertEqual(baseline["s0WindowVetoDiagnostics"]["recorded"], 0)

    def test_window_veto_diagnostics_validate_exact_writer_flags_order_and_bound(self):
        def veto(seq, **overrides):
            detail = dict(reason="missing-or-future-original-event-time", eventFileTime100ns=0,
                          manualVetoOnly=True, actionPermitted=False) | overrides
            return row(seq, "s0-user-wake-ignored", detail)
        def entry(seq, **overrides):
            detail = dict(eventFileTime100ns=BASE, laterEntryFileTime100ns=BASE + 1, generation=8,
                          successorWake=False, actionPermitted=False) | overrides
            return row(seq, "kernel-power-wake-before-latest-entry", detail)
        controls = [veto(0), veto(1, manualVetoOnly=1), veto(2, actionPermitted=0),
                    veto(3, eventFileTime100ns=str(BASE)), veto(4, reason="older-than-current-sleep-intent"),
                    entry(5, laterEntryFileTime100ns=BASE), entry(6, successorWake=0),
                    entry(7, generation=True), entry(8, eventFileTime100ns=0), entry(9, actionPermitted=True),
                    veto(10), row(10, "unrelated", {}), dict(veto(11), writerProcessCreation100ns=str(BASE + 1)),
                    entry((1 << 64) - 1)]
        block = self.run_audit(*controls, *(veto(i) for i in range(20, 70)))["s0WindowVetoDiagnostics"]
        self.assertEqual((block["recorded"], block["invalidRows"], block["conflictingSequences"],
                          block["otherWriterRows"]), (50, 11, 1, 1))
        self.assertEqual([x["fact"]["writerSequence"] for x in block["recent"]], list(range(38, 70)))

    def test_exact_single_filetime_tick_and_log_rotation(self):
        hit = self.run_audit(route(), previous=[wake()])
        self.assertEqual(hit["status"], "CANDIDATE_CONFLICT")
        finding = hit["findings"][0]
        self.assertEqual(int(finding["preflight100ns"]) - int(finding["wake100ns"]), 1)
        self.assertEqual(finding["wake"]["member"], "sleep-facts.log.previous")
        self.assertFalse(any(hit["claims"].values()))

    def test_no_cross_writer_birth_or_generation_join(self):
        for accept in (wake(pid=19), wake(birth=BASE + 1), wake(generation=9)):
            with self.subTest(accept=accept):
                self.assertEqual(self.run_audit(accept, route())["findings"], [])

    def test_preflight_not_api_return_or_line_order(self):
        for suspect in (route(pre=BASE + 1), route(pre=BASE + 2)):
            with self.subTest(suspect=suspect):
                self.assertFalse(self.run_audit(wake(), suspect)["findings"])
        self.assertFalse(self.run_audit(route(seq=1), wake(seq=3))["findings"])
        self.assertFalse(self.run_audit(wake(when=BASE + 4), route())["findings"])

    def test_late_journal_wake_keeps_original_event_order_separate(self):
        hit = self.run_audit(wake(seq=3), previous=[route()])
        self.assertEqual(hit["findings"], [])
        self.assertEqual(hit["status"], "LATE_JOURNAL_CORRELATION")
        match, = hit["lateJournalCorrelations"]
        self.assertEqual(match["kind"], "possible-old-retry-after-manual-wake-late-journal")
        self.assertEqual(match["wake"]["writerSequence"], 3)
        self.assertEqual(match["route"]["writerSequence"], 2)
        self.assertEqual(int(match["preflight100ns"]) - int(match["wake100ns"]), 1)
        self.assertFalse(any(hit["claims"].values()))

    def test_late_journal_wake_requires_unambiguous_same_intent_call(self):
        late = wake(seq=3)
        for evidence in ((wake(seq=3, when=BASE + 3), route()),
                         (wake(seq=3, when=BASE + 4), route()),
                         (wake(seq=3, generation=9), route()),
                         (wake(seq=3, birth=BASE + 1), route()),
                         (late, route(staged=True)), (late, route(real=False)),
                         (late, route(intent=BASE + 2)), (late, route(), route(seq=4)),
                         (late, route(), dict(late, event="unrelated"))):
            with self.subTest(evidence=evidence):
                hit = self.run_audit(*evidence)
                self.assertEqual(hit["lateJournalCorrelations"], [])
                self.assertEqual(hit["status"], "NO_CONFLICT_ESTABLISHED")

    def test_preceding_journal_match_takes_priority_per_call(self):
        hit = self.run_audit(wake(), route(), wake(seq=3))
        self.assertEqual(len(hit["findings"]), 1)
        self.assertEqual(hit["lateJournalCorrelations"], [])

    def test_retry_rejects_conflicting_wake_or_route_sequence(self):
        accept, call = wake(), route()
        for disputed in (accept, call):
            with self.subTest(event=disputed["event"]):
                conflicting = dict(disputed, event="unrelated")
                for previous, current in (([accept, call], [conflicting]),
                                          ([conflicting], [accept, call])):
                    result = self.run_audit(*current, previous=previous)
                    self.assertEqual(result["findings"], [])
        # An exact rollover copy is not a conflict.
        self.assertEqual(len(self.run_audit(accept, call, previous=[accept, call])["findings"]), 1)

    def test_retry_rejects_ambiguous_call_serial_but_keeps_other_calls(self):
        first, conflicting, independent = route(), route(seq=3), route(seq=4)
        conflicting["details"]["attempts"][0]["apiCall"]["returnedFileTime"] += 1
        independent["details"]["attempts"][0]["apiCall"]["callSerial"] = 2
        for current in ((first, conflicting, independent), (conflicting, first, independent)):
            with self.subTest(order=[item["writerSequence"] for item in current]):
                result = self.run_audit(*current, previous=[wake()])
                self.assertEqual([finding["callSerial"] for finding in result["findings"]], [2])

    def test_legacy_untimed_and_staged_are_not_evidence(self):
        legacy = route()
        for key in ("retryIntentFileTime100ns", "staged"):
            del legacy["details"][key]
        self.assertEqual(self.run_audit(wake(), legacy)["counts"]["callsWithoutIntentAnchor"], 1)
        self.assertFalse(self.run_audit(wake(), route(staged=True))["findings"])
        self.assertEqual(self.run_audit(wake(when=0), route())["counts"]["untimedWakes"], 1)

    def test_preflight_diagnostic_or_null_is_not_call(self):
        pre = row(3, "sleep-request-dispatch", {"generation": 8})
        result = self.run_audit(wake(), route(real=False), pre, malformed_tail=True)
        self.assertEqual(result["counts"]["calls"], 0)
        self.assertEqual(result["counts"]["dispatchOnlyRows"], 1)
        self.assertEqual(result["counts"]["malformedRows"], 1)

    def test_retry_windows_summary_links_only_to_unambiguous_sender_receipt(self):
        def summary(seq, outcome, serial, **writer):
            return row(seq, "sleep-retry-request", dict(windowsCallOutcome=outcome, windowsCallSerial=serial), **writer)
        accepted = route(seq=2)
        rejected = route(seq=3)
        rejected["details"]["attempts"][0]["apiCall"].update(callSerial=2, accepted=False, win32Error=50)
        result = self.run_audit(
            accepted, rejected, summary(4, "not-called", None),
            summary(5, "accepted-pending-confirmation", 1), summary(6, "rejected", 2),
            summary(7, "rejected", 1), summary(8, "rejected", 3),
            summary(9, "not-called", 4), summary(10, "rejected", 2, pid=21),
            row(11, "sleep-retry-request", dict(accepted=False)),
            previous=[summary(5, "accepted-pending-confirmation", 1)])
        report = result["retryWindowsCallDiagnostics"]
        self.assertEqual(report["outcomes"], {"not-called": 1, "accepted-pending-confirmation": 1, "rejected": 1})
        self.assertEqual((report["unverifiedRows"], report["invalidRows"]), (2, 1))
        self.assertEqual([item["summary"]["writerSequence"] for item in report["recent"]], [4, 5, 6])
        self.assertEqual(report["recent"][2]["route"]["writerSequence"], 3)
        self.assertEqual(result["counts"]["calls"], 2)
        self.assertFalse(result["claims"]["absenceOfCallsProven"])
        disputed = route(seq=12)
        conflict = self.run_audit(accepted, disputed, summary(13, "accepted-pending-confirmation", 1))
        self.assertEqual(conflict["retryWindowsCallDiagnostics"]["unverifiedRows"], 1)
        self.assertEqual(conflict["retryWindowsCallDiagnostics"]["recent"], [])

    def test_timeout_due_to_preflight_requires_same_unambiguous_timing(self):
        due_time = BASE + 240000 * 10000
        due = row(2, "sleep-timeout-due", dict(generation=8, originalHumanIntent100ns=BASE,
                  observedAt100ns=due_time, elapsedMs=240000, physicalPowerAssessment="UNKNOWN"))
        summary = row(5, "sleep-retry-request", dict(kind="sleep-timeout",
                      windowsCallOutcome="accepted-pending-confirmation", windowsCallSerial=1))
        dispatch = route(seq=4, pre=due_time + 170000, intent=BASE)
        dispatch["details"]["attempts"][0]["apiCall"]["returnedFileTime"] = due_time + 180000
        def timing(*entries, retry=summary):
            report = self.run_audit(*entries, dispatch, retry)["retryWindowsCallDiagnostics"]
            return report["recent"][0]["timeoutDueToPreflight"]
        result = timing(due)
        self.assertEqual(result["dueToPreflightMs"], 17)
        self.assertEqual(result["due"]["writerSequence"], 2)
        for wrong in (dict(generation=9), dict(elapsedMs=240001), dict(observedAt100ns=None),
                      dict(observedAt100ns=due_time + 200000, elapsedMs=240020)):
            self.assertIsNone(timing(dict(due, details=due["details"] | wrong)))
        self.assertIsNone(timing(due, dict(due, writerSequence=3)))
        self.assertIsNone(timing(due, row(2, "other-event", {})))
        self.assertIsNone(timing(dict(due, writerSequence=6)))
        self.assertIsNone(timing(due, retry=dict(summary, details=summary["details"] | {"kind": "unexpected-wake"})))

    def test_invalid_call_receipt_is_not_used(self):
        malformed = route()
        del malformed["details"]["attempts"][0]["apiCall"]["notificationSequence"]
        result = self.run_audit(wake(), malformed)
        self.assertEqual(result["counts"]["invalidRows"], 1)
        self.assertEqual(result["counts"]["calls"], 0)
        self.assertFalse(result["findings"])

    def test_repeated_rows_count_once(self):
        result = self.run_audit(wake(), route(), previous=[wake(), route()])
        self.assertEqual(result["counts"]["duplicateRows"], 2)
        self.assertEqual(result["counts"]["calls"], 1)
        self.assertEqual(len(result["findings"]), 1)

    def test_reject_missing_writer_match(self):
        with self.assertRaisesRegex(ValueError, "identity not proven"):
            self.run_audit(wake(), process="21")


    def test_completed_screen_off_and_auxiliary_deadline_are_separate(self):
        session = long_session()
        result = self.run_audit(session, receipts=[(REPORT, receipt(session))])
        finding, = result["longScreenOffSessions"]
        report = result["auxiliaryPowerReport"]
        self.assertEqual(finding["entry100ns"], str(BASE))
        self.assertEqual(finding["exit100ns"], str(BASE + 2_930_000_001))
        self.assertEqual(finding["screenOffUs"], 292_999_999)
        self.assertIs(finding["windowsSleepEntered"], False)
        self.assertIs(finding["powerActionAuthorized"], False)
        self.assertEqual(report["state"], "QUERY_DEADLINE")
        self.assertEqual(report["queryElapsedMs"], 10031)
        self.assertEqual(report["queryExitCode"], 1460)
        self.assertEqual(report["selectedJournalFact"], finding["fact"])
        self.assertFalse(report["selectedSessionInReportVerified"])
        self.assertFalse(any(result["claims"].values()))
        self.assertEqual(result["findings"], [])

    @staticmethod
    def event_stamp(value):
        seconds, fraction = divmod(value, 10_000_000)
        return (WINDOWS_EPOCH + timedelta(seconds=seconds)).strftime("%Y-%m-%dT%H:%M:%S") + f".{fraction:07}Z"

    def test_windows_pairs_remain_separate_from_export_version_attribution(self):
        payload = availability()[1]
        payload['windowsKernelPowerHistory'] = dict(schemaVersion=1, channel='System', provider=PROVIDER,
                                                     status='events-collected', queryExhausted=True, elapsedMs=500,
                                                     events=[])
        events = payload['windowsKernelPowerHistory']['events']
        s0 = [('BootId', '1'), ('ScenarioInstanceIdV2', '2'), ('Reason', '1')]
        s0_exit = s0 + [('SleepEntered', 'false'), ('IsCsSessionInProgressOnExit', 'false'),
                        ('SleepDurationInUs', '0'), ('DurationInUs', '1000')]
        s3 = [('TargetState', '4'), ('EffectiveState', '4')]
        s4 = [('TargetState', '5'), ('EffectiveState', '5')]
        for record, (event, time, fields) in enumerate([
            (506, BASE - 100, s0), (507, BASE - 10, s0_exit),
            (42, BASE - 1, s3), (107, BASE, s3),
            (42, BASE + 1, s4), (107, BASE + 2, s4),
        ], 1):
            events.append({'xml': xml(event, record, fields, time=self.event_stamp(time))})
        result = self.run_audit(receipts=[(AVAILABILITY, payload)], with_candidate=True)
        self.assertEqual(result['buildComparison']['runningMarker']['state'], 'RUNNING_MARKER_MATCH')
        summary = result['windowsPairCreationSummary']
        self.assertEqual(summary['transitionTimeline'], {'state': 'ordered-captured-transitions', 'orderedTransitions': 6})
        self.assertEqual(summary['countsByMode'], {'S0': {'ends-before-creation': 1},
                         'S3': {'crosses-creation': 1}, 'S4': {'starts-at-or-after-creation': 1}})
        self.assertEqual(summary['s0CountsByReportedSleepStage'],
                         {'entered': {}, 'not-entered': {'ends-before-creation': 1}})
        self.assertEqual(summary['exportWindowRelation'], 'not-established')
        self.assertEqual(result['candidateEpisodeScreening']['exportWindowRelation'], 'not-established')
        self.assertFalse(summary['versionAttributionProven'])
        self.assertFalse(summary['physicalButtonToSleepLatencyProven'])

    def test_episode_screening_never_grants_field_acceptance(self):
        verified = {'state': 'VERIFIED_LOCAL_PACKAGE_MATCH', 'candidate': 61}
        build = {'candidatePackageBinding': verified, 'state': 'EXPORT_DISK_MATCH',
                 'runningMarker': {'state': 'RUNNING_MARKER_MATCH'}}
        summary = {'transitionTimeline': {'state': 'ordered-captured-transitions'},
                   'exportWindowRelation': 'not-established',
                   's0CountsByReportedSleepStage': {'entered': {}, 'not-entered': {'ends-before-creation': 7}},
                   'countsByMode': {'S0': {'ends-before-creation': 7}, 'S3': {'crosses-creation': 1},
                                    'S4': {'starts-at-or-after-creation': 1}}}
        for reviewed_build, reviewed_summary, expected in (
            (build, summary, 'MANUAL_EPISODE_REVIEW_REQUIRED'),
            (build | {'candidatePackageBinding': {}}, summary, 'NO_VERIFIED_CANDIDATE_PACKAGE'),
            (build | {'state': 'EXPORT_DISK_MISMATCH'}, summary, 'EXPORT_BUILD_MISMATCH'),
            (build | {'state': 'EXPORT_NATIVE_DISK_IDENTITY_UNKNOWN'}, summary, 'EXPORT_BUILD_UNCONFIRMED'),
            (build | {'runningMarker': {'state': 'RUNNING_MARKER_UNKNOWN'}}, summary, 'EXPORT_BUILD_UNCONFIRMED'),
            (build, summary | {'transitionTimeline': {'state': 'record-time-reversal'}}, 'NO_ORDERED_WINDOWS_TIMELINE'),
            (build, summary | {'countsByMode': summary['countsByMode'] | {'S4': {}}},
             'NO_PAIR_STARTING_AT_OR_AFTER_EXPORTER_CREATION'),
        ):
            with self.subTest(expected=expected):
                screening = field_audit.candidate_episode_screening(reviewed_build, reviewed_summary)
                self.assertEqual(screening['state'], expected)
                self.assertFalse(screening['fieldAcceptanceProven'])
                self.assertEqual(screening['pairsStartingAtOrAfterCreationByMode']['S0'], 0)
                self.assertEqual(screening['pairsStartingAtOrAfterCreationByMode']['S3'], 0)

    def test_s0_not_entered_does_not_qualify_as_an_entered_episode(self):
        payload = availability()[1]
        fields = [('BootId', '1'), ('ScenarioInstanceIdV2', '2'), ('Reason', '1')]
        for entered in (False, True):
            with self.subTest(entered=entered):
                terminal = fields + [('SleepEntered', str(entered).lower()), ('IsCsSessionInProgressOnExit', 'false'),
                                     ('SleepDurationInUs', '500' if entered else '0'), ('DurationInUs', '1000')]
                payload['windowsKernelPowerHistory'] = dict(schemaVersion=1, channel='System', provider=PROVIDER,
                    status='events-collected', queryExhausted=True, events=[
                        {'xml': xml(506, 1, fields, time=self.event_stamp(BASE + 1))},
                        {'xml': xml(507, 2, terminal, time=self.event_stamp(BASE + 2))},
                    ])
                result = self.run_audit(receipts=[(AVAILABILITY, payload)], with_candidate=True,
                                        manifest_extra=disk_metadata(), delivery=self.candidate_delivery)
                screening = result['candidateEpisodeScreening']
                self.assertEqual(screening['state'], 'MANUAL_EPISODE_REVIEW_REQUIRED' if entered else
                                 'ONLY_S0_NOT_ENTERED_PAIRS_AFTER_EXPORTER_CREATION')
                self.assertEqual(screening['pairsStartingAtOrAfterCreationByMode']['S0'], 1)
                self.assertEqual(screening['sleepEvidencePairsStartingAtOrAfterCreationByMode']['S0'], int(entered))
                self.assertEqual(screening['s0ReportedNotEnteredPairsStartingAtOrAfterCreation'], int(not entered))
                self.assertFalse(screening['fieldAcceptanceProven'])

    def button_episode_availability(self, *, start=BASE + 100, end=BASE + 900,
                                    entry_reason=1, exit_reason=1, entered=True):
        payload = availability()[1]
        identity = [('BootId', '1'), ('ScenarioInstanceIdV2', '2')]
        terminal = identity + [('Reason', str(exit_reason)), ('SleepEntered', str(entered).lower()),
                               ('IsCsSessionInProgressOnExit', 'false'), ('DurationInUs', '1000'),
                               ('SleepDurationInUs', '500' if entered else '0'), ('FirstDripsEntryInUs', '250')]
        payload['windowsKernelPowerHistory'] = dict(schemaVersion=1, channel='System', provider=PROVIDER,
            status='events-collected', queryExhausted=True, events=[
                {'xml': xml(506, 1, identity + [('Reason', str(entry_reason))], time=self.event_stamp(start))},
                {'xml': xml(507, 2, terminal, time=self.event_stamp(end))},
            ])
        return [(AVAILABILITY, payload)]

    @staticmethod
    def button_activity(seq=1, when=BASE + 100, **changes):
        return row(seq, 'sleep-activity-evidence', dict(schemaVersion=1, boundary='begin', source='power-button-506',
            eventReason=1, originalHumanIntent100ns=when, generation=8, currentGeneration=8,
            observed={'observedFileTime100ns': when + 3}, physicalPowerAssessment='UNKNOWN',
            powerActionAuthorized=False) | changes)

    def test_button_review_matches_exact_same_writer_anchors_but_never_claims_latency(self):
        a = self.button_activity()
        r = self.run_audit(a, wake(2, BASE + 900), previous=(a,), receipts=self.button_episode_availability())
        review = r['sameWriterS0PowerButtonReview']
        item, = review['episodes']
        self.assertEqual(item['sameWriterEntryActivityReceipt']['state'], 'EXACT')
        self.assertEqual(item['sameWriterAcceptedWakeReceipt']['state'], 'EXACT')
        self.assertTrue(item['receiptGenerationsAgree'])
        self.assertEqual(item['windowsSleepStage'], 'entered')
        self.assertEqual(item['windowsEventInterval100ns'], '800')
        self.assertEqual(item['reportedFirstDripsEntryUs'], '250')
        self.assertFalse(review['fieldAcceptanceProven'])
        self.assertFalse(review['physicalButtonToSleepLatencyProven'])
        self.assertFalse(r['claims']['absenceOfCallsProven'])

    def test_button_review_rejects_nonexact_or_disputed_receipts(self):
        receipts = self.button_episode_availability()
        for facts, expected in (
            ([self.button_activity(when=BASE + 101), wake(2, BASE + 899)], ('NOT_ESTABLISHED', 'NOT_ESTABLISHED')),
            ([self.button_activity(currentGeneration=9), wake(2, BASE + 900, pid=21)], ('NOT_ESTABLISHED', 'NOT_ESTABLISHED')),
            ([self.button_activity(1), self.button_activity(1, when=BASE + 103), wake(2, BASE + 900),
              row(2, 'different-event', {})], ('NOT_ESTABLISHED', 'NOT_ESTABLISHED')),
            ([self.button_activity(1), self.button_activity(3), wake(2, BASE + 900), wake(4, BASE + 900)],
             ('AMBIGUOUS', 'AMBIGUOUS')),
        ):
            with self.subTest(expected=expected):
                item, = self.run_audit(*facts, receipts=receipts)['sameWriterS0PowerButtonReview']['episodes']
                self.assertEqual((item['sameWriterEntryActivityReceipt']['state'],
                                  item['sameWriterAcceptedWakeReceipt']['state']), expected)
                self.assertIsNone(item['receiptGenerationsAgree'])

    def test_button_review_separates_old_or_nonbutton_pairs_and_untouched_not_entered_status(self):
        for start, end in ((BASE - 10, BASE - 1), (BASE - 10, BASE + 900)):
            review = self.run_audit(wake(2, end), receipts=self.button_episode_availability(start=start, end=end)
                                    )['sameWriterS0PowerButtonReview']
            self.assertEqual((review['earlierOrCrossingPairCount'], review['episodes']), (1, []))
        for entry_reason, exit_reason, expected in ((12, 12, []), (1, 12, ['NOT_ESTABLISHED'])):
            review = self.run_audit(self.button_activity(), wake(2, BASE + 900), receipts=
                self.button_episode_availability(entry_reason=entry_reason, exit_reason=exit_reason, entered=False)
            )['sameWriterS0PowerButtonReview']
            self.assertEqual([e['sameWriterAcceptedWakeReceipt']['state'] for e in review['episodes']], expected)
            for e in review['episodes']:
                self.assertEqual(e['windowsSleepStage'], 'not-entered')
                self.assertIsNone(e['reportedFirstDripsEntryUs'])

    def test_invalid_transition_order_flows_to_candidate_bound_field_summary(self):
        payload = availability()[1]
        fields = [('TargetState', '5'), ('EffectiveState', '5')]
        payload['windowsKernelPowerHistory'] = dict(schemaVersion=1, channel='System', provider=PROVIDER,
            status='events-collected', queryExhausted=True, events=[
                {'xml': xml(42, 1, fields, time=self.event_stamp(BASE + 2))},
                {'xml': xml(107, 2, fields, time=self.event_stamp(BASE + 1))},
            ])
        result = self.run_audit(receipts=[(AVAILABILITY, payload)], with_candidate=True)
        self.assertEqual(result['buildComparison']['runningMarker']['state'], 'RUNNING_MARKER_MATCH')
        summary = result['windowsPairCreationSummary']
        self.assertEqual(summary['transitionTimeline'], {'state': 'record-time-reversal', 'orderedTransitions': None})
        self.assertEqual(summary['countsByMode'], {'S0': {}, 'S3': {}, 'S4': {}})
        self.assertFalse(summary['versionAttributionProven'])
        self.assertFalse(summary['physicalButtonToSleepLatencyProven'])

    def test_long_screen_off_exact_windows_pair_and_writer(self):
        stamp = self.event_stamp

        fact = long_session()
        def result_for(*facts, entry_reason=12, exit_reason=1, off=292_999_999,
                       boot=1, at=BASE, extra=(), include_entry=True):
            identity = [("BootId", "1"), ("ScenarioInstanceIdV2", "2")]
            start = xml(506, 40, identity + [("Reason", str(entry_reason))], time=stamp(at))
            end = xml(507, 42, [("BootId", str(boot)), ("ScenarioInstanceIdV2", "2"),
                               ("Reason", str(exit_reason)), ("SleepEntered", "false"),
                               ("IsCsSessionInProgressOnExit", "false"), ("SleepDurationInUs", "0"),
                               ("DurationInUs", "293000000"), ("ScreenOffDurationInUs", str(off)),
                               *extra], time=stamp(BASE + 2_930_000_001))
            availability = {"windowsKernelPowerHistory": {"schemaVersion": 1, "channel": "System",
                "provider": PROVIDER, "status": "events-collected", "queryExhausted": True,
                "events": [{"xml": record} for record in ([start, end] if include_entry else [end])]}}
            return self.run_audit(*facts, receipts=[(AVAILABILITY, availability)])["longScreenOffWindowsCorrelation"]

        hit = result_for(fact)
        self.assertEqual(hit["entryReasonsByStage"], {"not-entered": {"12": 1}})
        self.assertEqual(hit["exactMatches"], 1)
        self.assertEqual(hit["pairs"][0]["exit"]["recordId"], "42")
        self.assertEqual(hit["pairs"][0]["journalFact"]["writerSequence"], 10)
        crosses = result_for(long_session(entryFileTime100ns=BASE-1), at=BASE-1)
        self.assertEqual(crosses['verifiedJournalSessionCount'], 1)
        self.assertEqual(crosses['exactMatches'], 0)
        self.assertEqual(crosses['pairs'][0]['exporterCreationRelation'], 'crosses-creation')
        for changes in ({"entry_reason": 28}, {"exit_reason": 5}, {"off": 292_999_998}, {"at": BASE+1}):
            with self.subTest(changes=changes):
                mismatch = result_for(fact, **changes)
                self.assertEqual(mismatch["rawLongExitCount"], 1)
                self.assertEqual(mismatch["pairs"][0]["journalMatch"], "NOT_ESTABLISHED")
        for changes in ({"boot": 2}, {"include_entry": False}, {"exit_reason": 20}):
            with self.subTest(changes=changes):
                rejected = result_for(fact, **changes)
                self.assertEqual(rejected["rawLongExitCount"], 1)
                self.assertEqual(rejected["pairs"], [])
        duplicate_counter = result_for(fact, extra=[("ScreenOffDurationInUs", "292999999")])
        self.assertEqual(duplicate_counter["rawLongExitCount"], 0)
        self.assertEqual(duplicate_counter["pairs"], [])
        for rows in ([dict(fact, writerPid=99)], [fact, row(10, "other", {})]):
            with self.subTest(rows=rows):
                no_join = result_for(*rows)
                self.assertEqual(no_join["verifiedJournalSessionCount"], 0)
                self.assertEqual(no_join["pairs"][0]["journalMatch"], "NOT_ESTABLISHED")
        ambiguous = result_for(fact, dict(fact, writerSequence=11))
        self.assertEqual(ambiguous["pairs"][0]["journalMatch"], "AMBIGUOUS")
        self.assertIsNone(ambiguous["pairs"][0]["journalFact"])

    def test_screen_off_requires_writer_generation_and_full_completed_session(self):
        for change in (dict(generation=9), dict(source="Microsoft-Windows-Kernel-Power/507"),
                       dict(screenOffUs=239_999_999), dict(screenOffUs=293_000_001),
                       dict(sessionUs=298_000_000), dict(exitFileTime100ns=BASE),
                       dict(exitFileTime100ns=BASE + 3_000_000_000), dict(windowsSleepEntered=0),
                       dict(powerActionAuthorized=True), dict(sessionContinues=True),
                       dict(entryReason=1), dict(exitReason=20)):
            with self.subTest(change=change):
                self.assertFalse(self.run_audit(long_session(**change))["longScreenOffSessions"])
        for mismatch in (dict(writerPid=21), dict(writerProcessCreation100ns=str(BASE + 1))):
            with self.subTest(mismatch=mismatch):
                self.assertFalse(self.run_audit(dict(long_session(), **mismatch))["longScreenOffSessions"])
        segment = dict(long_session(), event="s0-long-screen-off-ac-segment-not-entered")
        self.assertEqual(self.run_audit(segment)["longScreenOffSessions"], [])

    def test_continuing_ac_segment_is_separate_from_completed_session(self):
        segment = ac_segment()
        completed = dict(long_session(), writerSequence=11)
        result = self.run_audit(segment, completed, previous=[segment], receipts=[(REPORT, receipt(segment))])
        diagnostics = result.pop("longScreenOffAcSegments")
        baseline = self.run_audit(dict(segment, event="unrelated"), completed,
                                  previous=[dict(segment, event="unrelated")], receipts=[(REPORT, receipt(segment))])
        del baseline["longScreenOffAcSegments"]
        del baseline["zipSha256"]
        del result["zipSha256"]
        self.assertEqual(result, baseline)
        self.assertEqual(diagnostics["recorded"], 1)
        self.assertEqual(diagnostics["invalidRows"], 0)
        self.assertEqual(diagnostics["conflictingSequences"], 0)
        item, = diagnostics["recent"]
        self.assertEqual(item["fact"], dict(member="sleep-facts.log.previous", line=1, writerSequence=10))
        self.assertEqual((item["entryReason"], item["exitReason"]), (12, 28))
        self.assertEqual(item["screenOffUs"], 292_999_999)
        self.assertIs(item["sessionContinues"], True)
        self.assertIs(item["windowsPowerStateAc"], True)
        self.assertIs(item["windowsSleepEntered"], False)

    def test_continuing_ac_segment_rejects_bad_evidence(self):
        for change in (dict(entryReason=28), dict(exitReason=1), dict(exitReason=28.0),
                       dict(sessionContinues=False), dict(windowsPowerStateAc=1),
                       dict(windowsPowerStateAc=None), dict(generation=9),
                       dict(screenOffUs=239_999_999), dict(exitFileTime100ns=BASE + 3_000_000_000),
                       dict(windowsSleepEntered=True), dict(powerActionAuthorized=True)):
            with self.subTest(change=change):
                diagnostics = self.run_audit(ac_segment(**change))["longScreenOffAcSegments"]
                self.assertEqual(diagnostics["invalidRows"], 1)
                self.assertEqual(diagnostics["recent"], [])
        segment = ac_segment()
        for change in (dict(writerPid=21), dict(writerProcessCreation100ns=str(BASE + 1))):
            with self.subTest(change=change):
                diagnostics = self.run_audit(dict(segment, **change))["longScreenOffAcSegments"]
                self.assertEqual(diagnostics["recorded"], 0)
                self.assertEqual(diagnostics["invalidRows"], 0)
                self.assertEqual(diagnostics["otherWriterRows"], 1)

    def test_continuing_ac_segment_checks_sequence_and_caps_recent_rows(self):
        segment = ac_segment()
        unrelated = dict(segment, event="unrelated")
        for earlier, later in ((segment, unrelated), (unrelated, segment)):
            with self.subTest(earlier=earlier["event"]):
                diagnostics = self.run_audit(later, previous=[earlier])["longScreenOffAcSegments"]
                self.assertEqual(diagnostics["conflictingSequences"], 1)
                self.assertEqual(diagnostics["recent"], [])
        diagnostics = self.run_audit(*(ac_segment(seq) for seq in range(36, -1, -1)))["longScreenOffAcSegments"]
        self.assertEqual(diagnostics["invalidRows"], 1)
        self.assertEqual(diagnostics["recorded"], 36)
        self.assertEqual([item["fact"]["writerSequence"] for item in diagnostics["recent"]], list(range(5, 37)))

    def test_screen_off_log_overlap_and_conflicting_sequence(self):
        session = long_session()
        result = self.run_audit(session, previous=[session])
        self.assertEqual(len(result["longScreenOffSessions"]), 1)
        self.assertEqual(result["counts"]["duplicateRows"], 1)
        self.assertEqual(result["auxiliaryPowerReport"]["state"], "NO_RECEIPT")
        result = self.run_audit(dict(session, event="unrelated"), previous=[session])
        self.assertFalse(result["longScreenOffSessions"])
        self.assertEqual(result["counts"]["longScreenOffSequenceConflicts"], 1)

    def test_report_availability_is_not_session_coverage(self):
        session = long_session()
        selected = dict(session, writerProcessCreation100ns=str(BASE + 1))
        report = self.run_audit(session, receipts=[(REPORT, receipt(selected, status="AVAILABLE", reportAvailable=True,
            selectedSessionInReportVerified=True))])["auxiliaryPowerReport"]
        self.assertEqual(report["state"], "RECEIPT_REPORTS_AVAILABLE")
        self.assertFalse(report["selectedSessionInReportVerified"])
        self.assertNotIn("selectedJournalFact", report)
        ambiguous = self.run_audit(session, receipts=[(REPORT, receipt(session)),
            (REPORT.replace("11111111", "22222222"), receipt(session))])
        self.assertEqual(ambiguous["auxiliaryPowerReport"]["state"], "AMBIGUOUS_RECEIPT")
        self.assertEqual(len(ambiguous["longScreenOffSessions"]), 1)
        missing = self.run_audit(receipts=[(REPORT, receipt(session))])
        self.assertEqual(missing["longScreenOffSessions"], [])
        self.assertNotIn("selectedJournalFact", missing["auxiliaryPowerReport"])

    def test_invalid_or_suppressed_report_cannot_supply_current_query_deadline(self):
        session = long_session()
        invalid = receipt(session, diagnosticOnly=False)
        suppressed = receipt(session, reason="recent-query-deadline", querySuppressed=True)
        for payload, expected in ((invalid, "INVALID_RECEIPT"), (suppressed, "REPORT_UNAVAILABLE")):
            with self.subTest(expected=expected):
                result = self.run_audit(session, receipts=[(REPORT, payload)])
                self.assertEqual(len(result["longScreenOffSessions"]), 1)
                self.assertEqual(result["auxiliaryPowerReport"]["state"], expected)
                self.assertNotIn("queryElapsedMs", result["auxiliaryPowerReport"])


    def test_candidate_actual_executable_and_export_disk_match_do_not_prove_loaded_image(self):
        hit = self.run_audit(wake(), route(), with_candidate=True, manifest_extra=disk_metadata(CANDIDATE_HASH.upper()))
        build = hit["buildComparison"]
        self.assertEqual(build["state"], "EXPORT_DISK_MATCH")
        self.assertEqual(build["candidate"]["nativeSha256"], CANDIDATE_HASH)
        self.assertEqual(build["candidate"]["nativeBuildId"], "c" * 64)
        self.assertEqual(build["candidate"]["exportBuildId"], "b" * 64)
        self.assertFalse(build["loadedImageProven"])
        self.assertFalse(any(hit["claims"].values()))
        self.assertEqual(hit["status"], "CANDIDATE_CONFLICT")

    def test_same_version_cannot_hide_mismatched_export_disk_hash(self):
        report = self.run_audit(wake(), route(), with_candidate=True, manifest_extra=disk_metadata("a" * 64))
        self.assertEqual(report["exporterVersion"], "0.0.46.0")
        self.assertEqual(report["buildComparison"]["state"], "EXPORT_DISK_MISMATCH")
        self.assertEqual(len(report["findings"]), 1)

    def test_bad_missing_or_repeated_export_identity_is_inconclusive(self):
        for extra, expected in (("", "EXPORT_NATIVE_DISK_IDENTITY_UNKNOWN"),
                                (disk_metadata("z" * 64), "EXPORT_NATIVE_DISK_IDENTITY_UNKNOWN"),
                                (disk_metadata(scope="loaded-image"), "EXPORT_NATIVE_DISK_IDENTITY_UNKNOWN"),
                                (disk_metadata() * 2, "AMBIGUOUS_EXPORT_NATIVE_METADATA")):
            with self.subTest(extra=extra):
                build = self.run_audit(with_candidate=True, manifest_extra=extra)["buildComparison"]
                self.assertEqual(build["state"], expected)
                self.assertIsNone(build["exportDiskNativeSha256"])
        self.assertEqual(self.run_audit(manifest_extra=disk_metadata())["buildComparison"]["state"],
                         "NO_CANDIDATE_SPECIFIED")

    def test_suspend_dispatch_timing_separates_queue_handler_and_checkpoints(self):
        delivery = dict(receiptSequence=1, type=4, source="callback", status="completed", queryObserveOnly=False,
                        receiptTickMs=100, dispatchStartedTickMs=112, completedTickMs=179,
                        dispatchWaitMs=12, handlerElapsedMs=67,
                        suspendStageTicksMs=dict(beforePrivateConsumers=114, beforeSharedSuspendBranch=120,
                                                 beforeFanSuspendCall=121, afterFanSuspendCall=169,
                                                 afterSuspendDiagnostics=176))

        def report(rows, *, operation=OPERATION, **snapshot_override):
            member, payload = availability(operation=operation)
            payload["sleepPowerDispatch"] = dict(
                schemaVersion=1, issued=len(rows), retainedDeliveryLimit=8, diagnosticHistoryOwnsAuthority=False,
                clockScope="process-receipt-order-not-original-Windows-event-time",
                elapsedScope="caller-boot-tick;may-include-suspension;not-CPU-time-or-physical-sleep-proof",
                recentDeliveries=rows)
            payload["sleepPowerDispatch"].update(snapshot_override)
            return self.run_audit(receipts=[(member, payload)])["suspendDispatchTiming"]

        full = report([delivery])
        self.assertEqual(full["state"], "REPORTED")
        self.assertFalse(full["physicalButtonToSleepLatencyProven"])
        self.assertEqual(full["recent"], [dict(receiptSequence=1, source="callback", dispatchWaitMs=12,
            handlerElapsedMs=67, checkpointElapsedMs=dict(beforePrivateMs=2, privateToSharedMs=6,
                sharedToFanMs=1, fanCallMs=48, postFanDiagnosticsMs=7, afterDiagnosticsMs=3))])
        for stages in ({}, dict(delivery["suspendStageTicksMs"], afterFanSuspendCall=119),
                       dict(delivery["suspendStageTicksMs"], afterSuspendDiagnostics=None)):
            with self.subTest(stages=stages):
                item, = report([dict(delivery, suspendStageTicksMs=stages)])["recent"]
                self.assertEqual(item["dispatchWaitMs"], 12)
                self.assertIsNone(item["checkpointElapsedMs"])
        for row in (dict(delivery, dispatchWaitMs=13), dict(delivery, handlerElapsedMs=True),
                    dict(delivery, status="claimed"), dict(delivery, type=18)):
            self.assertEqual(report([row])["recent"], [])
        self.assertEqual(report([delivery], operation=dict(OPERATION, ordinal="2"))["state"],
                         "EXPORT_OPERATION_NOT_BOUND")
        self.assertEqual(report([delivery, delivery])["state"], "INVALID_DISPATCH_SNAPSHOT")
        self.assertEqual(report([delivery] * 9)["state"], "INVALID_DISPATCH_SNAPSHOT")
        self.assertEqual(report([delivery], clockScope="unknown")["state"], "INVALID_DISPATCH_SNAPSHOT")
        self.assertEqual(self.run_audit()["suspendDispatchTiming"]["state"], "NO_RECEIPT")

    def test_running_marker_and_disk_are_independent(self):
        for disk, expected_disk, reported, expected_running in (
                ("a" * 64, "EXPORT_DISK_MISMATCH", CANDIDATE_MARKER, "RUNNING_MARKER_MATCH"),
                (CANDIDATE_HASH, "EXPORT_DISK_MATCH", NATIVE_BUILD_PREFIX + "d" * 64, "RUNNING_MARKER_MISMATCH")):
            result = self.run_audit(wake(), route(), with_candidate=True, manifest_extra=disk_metadata(disk),
                                    receipts=[availability(compiledMarker=reported)])
            self.assertEqual(result["buildComparison"]["state"], expected_disk)
            self.assertEqual(result["buildComparison"]["runningMarker"]["state"], expected_running)
            self.assertFalse(result["buildComparison"]["loadedImageProven"])
            self.assertEqual(len(result["findings"]), 1)

    def test_running_marker_requires_exact_export_and_pid_birth(self):
        for receipt, expected in (
                (availability(operation=dict(OPERATION, ordinal="2", id="20-192-2")), "EXPORT_OPERATION_NOT_BOUND"),
                (availability(operation=dict(OPERATION, schema=True)), "EXPORT_OPERATION_NOT_BOUND"),
                (availability(writerPid=21), "RUNNING_MARKER_WRITER_MISMATCH"),
                (availability(writerProcessCreation100ns=str(BASE + 1)), "RUNNING_MARKER_WRITER_MISMATCH")):
            with self.subTest(expected=expected, receipt=receipt):
                result = self.run_audit(with_candidate=True, receipts=[receipt])
                self.assertEqual(result["buildComparison"]["runningMarker"]["state"], expected)

    def test_running_marker_unavailable_invalid_or_ambiguous(self):
        for receipts, expected in (
                ([], "NO_RECEIPT"), ([(AVAILABILITY, [])], "INVALID_RECEIPT"),
                ([(AVAILABILITY, {})], "NO_RUNNING_MARKER_REPORT"),
                ([availability(markerKnown=False, compiledMarker=None)], "RUNNING_MARKER_UNKNOWN"),
                ([availability(compiledMarker=CANDIDATE_MARKER + "X")], "INVALID_RUNNING_MARKER_REPORT"),
                ([availability(powerActionAuthorized=True)], "INVALID_RUNNING_MARKER_REPORT"),
                ([availability(), availability()], "AMBIGUOUS_RECEIPT")):
            with self.subTest(expected=expected):
                import warnings
                with warnings.catch_warnings():
                    warnings.filterwarnings("ignore", message="Duplicate name:", category=UserWarning)
                    result = self.run_audit(with_candidate=True, receipts=receipts)
                self.assertEqual(result["buildComparison"]["runningMarker"]["state"], expected)

    def test_candidate_sidecar_id_without_exe_marker_not_a_runtime_match(self):
        result = self.run_audit(with_candidate=True, candidate_build_id="d" * 64,
                                receipts=[availability(compiledMarker=NATIVE_BUILD_PREFIX + "d" * 64)])
        build = result["buildComparison"]
        self.assertFalse(build["candidate"]["compiledMarkerInPackagedExe"])
        self.assertEqual(build["runningMarker"]["state"], "CANDIDATE_COMPILED_MARKER_NOT_FOUND")

    def test_marker_crosses_hash_chunk_and_requires_terminator(self):
        marker = CANDIDATE_MARKER.encode() + b"\0"
        body = b"x" * ((1024 * 1024) - 1) + marker
        self.assertEqual(bounded_hash(BytesIO(body), len(body), marker=marker),
                         (len(body), hashlib.sha256(body).hexdigest(), True))
        self.assertFalse(bounded_hash(BytesIO(body[:-1] + b"X"), len(body), marker=marker)[2])

    def test_bad_candidate_exe_or_wrong_payload_entries_are_rejected(self):
        with BytesIO() as source:
            make_candidate(source, bytes_to_package=b"x" * len(CANDIDATE_EXE))
            with self.assertRaisesRegex(ValueError, "executable contradicts native identity"):
                candidate_native(source)
            self.assertFalse(source.closed)
        for alter in (lambda rows: rows.append(rows[0]), lambda rows: rows[1].update(sha256="0" * 64)):
            with BytesIO() as source:
                make_candidate(source, alter_index=alter)
                with self.assertRaisesRegex(ValueError, "export identity contradicts"):
                    candidate_native(source)
                self.assertFalse(source.closed)


    def test_resume_boundary_stops_are_separate_from_wakes_and_calls(self):
        evidence = dict(generation=8, receiptFileTime100ns=BASE + 10,
                        laterKernelEntryFileTime100ns=BASE + 11,
                        mandatoryEvidence=True, detailLogsRequired=False)
        stage = dict(evidence, automaticReplay=False)
        admission = row(1, "power-resume-ignored", dict(evidence,
                        reason="receipt-before-kernel-entry", receiptSequence=7))
        result = self.run_audit(admission,
            row(2, "resume-classification-superseded", evidence),
            row(3, "resume-classification-consumer-superseded", dict(stage, stage="before-common-recovery")),
            row(4, "power-resume-consumer-superseded", dict(stage, stage="after-power-journal", receiptSequence=9)),
            row(5, "power-resume-ignored", dict(evidence, reason="receipt-before-current-original-entry", receiptSequence=12)),
            previous=[admission])
        block = result["resumeBoundaryStopDiagnostics"]
        self.assertEqual(block["recorded"], 4)
        self.assertEqual([x["kind"] for x in block["recent"]],
                         ["broadcast-admission", "held-classification", "classification-delivery", "broadcast-delivery"])
        self.assertEqual(block["recent"][0]["fact"]["member"], "sleep-facts.log.previous")
        self.assertEqual(block["recent"][-1]["receiptSequence"], 9)
        self.assertNotIn("receiptSequence", block["recent"][2])
        self.assertEqual(block["recent"][-1]["laterKernelEntryFileTime100ns"], str(BASE + 11))
        self.assertEqual(result["timedWakeRows"], 0)
        self.assertEqual(result["counts"]["calls"], 0)
        self.assertEqual(result["status"], "NO_CONFLICT_ESTABLISHED")
        self.assertEqual(result["findings"], [])
        self.assertFalse(any(result["claims"].values()))

    def test_late_s0_entry_stops_are_stage_local_and_do_not_prove_any_wake(self):
        def stopped(seq, stage, **changes):
            return row(seq, "s0-intent-ignored", dict({"reason": "superseded-by-wake", "stage": stage,
                       "eventFileTime100ns": BASE + 10}, **changes))
        early = stopped(1, "before-lifecycle")
        conflict = stopped(8, "before-pause")
        result = self.run_audit(early, stopped(2, "before-publication"), stopped(3, "before-pause"),
            stopped(4, "unrecognized"), stopped(5, "before-pause", eventFileTime100ns=0),
            stopped(6, "before-pause", reason="guard-disabled"),
            conflict, stopped(8, "before-pause", eventFileTime100ns=BASE + 11),
            stopped(9, "before-original-intent"), stopped(10, "before-follow-up"), previous=[early])
        block = result["resumeBoundaryStopDiagnostics"]
        self.assertEqual(block["recorded"], 5)
        self.assertEqual(block["invalidRows"], 2)
        self.assertEqual(block["conflictingSequences"], 1)
        self.assertEqual([item["stage"] for item in block["recent"]],
                         ["before-lifecycle", "before-publication", "before-pause", "before-original-intent", "before-follow-up"])
        self.assertTrue(all(item["kind"] == "s0-entry-delivery" and
                            item["eventFileTime100ns"] == str(BASE + 10) for item in block["recent"]))
        self.assertEqual(result["timedWakeRows"], 0)
        self.assertEqual(result["counts"]["calls"], 0)
        self.assertFalse(any(result["claims"].values()))

    def test_resume_boundary_stops_reject_wrong_writer_order_and_stage(self):
        payload = dict(generation=8, receiptFileTime100ns=BASE + 10, laterKernelEntryFileTime100ns=BASE + 11,
                       mandatoryEvidence=True, detailLogsRequired=False, stage="after-power-journal",
                       automaticReplay=False, receiptSequence=7)
        def stop(seq, **values):
            return row(seq, "power-resume-consumer-superseded", dict(payload, **values))
        conflict = stop(10)
        result = self.run_audit(stop(0), stop(1, laterKernelEntryFileTime100ns=BASE + 10),
            stop(2, stage="before-shared-publication"), stop(3, automaticReplay=0),
            stop(4, generation=True), stop(5, receiptSequence=0),
            stop(6, receiptFileTime100ns=str(BASE + 10)), stop(7, laterKernelEntryFileTime100ns=(1 << 64) - 1),
            stop(8, mandatoryEvidence=1), stop(9, detailLogsRequired=0), conflict,
            dict(stop(11), writerProcessCreation100ns=str(BASE + 1)),
            row(10, "unrelated", {}), previous=[conflict])
        block = result["resumeBoundaryStopDiagnostics"]
        self.assertEqual((block["invalidRows"], block["otherWriterRows"], block["conflictingSequences"]), (10, 1, 1))
        self.assertEqual(block["recorded"], 0)

    def test_manual_s0_stop_stages_distinguish_retained_acceptance_and_raw_boundaries(self):
        details = dict(generation=8, eventFileTime100ns=BASE+2, latestControlEntryFileTime100ns=BASE+3,
                       originalSleepSequence=4, observedSleepSequence=4,
                       automaticReplay=False, mandatoryEvidence=True)
        stages = ("before-manual-commit", "before-intent-retirement", "before-wake-recovery", "before-retry-abort",
                  "after-retry-abort", "after-classification", "after-modern-wake")
        event = "s0-user-wake-delivery-superseded"
        logged_wake = wake(2)
        rows = [row(seq, event, dict(details, stage=stage)) for seq, stage in enumerate(stages, 5)]
        history = self.run_audit(logged_wake, *rows, previous=[logged_wake, rows[0]])
        block = history["resumeBoundaryStopDiagnostics"]
        self.assertEqual(block["recorded"], len(stages))
        self.assertEqual([x["stage"] for x in block["recent"]], list(stages))
        for item in block["recent"][:2]:
            self.assertEqual(item["earlierAcceptedWake"], "NOT_APPLICABLE_BEFORE_COMMIT")
            self.assertNotIn("acceptedWakeFact", item)
        for item in block["recent"][2:]:
            self.assertEqual(item["kind"], "manual-s0-delivery")
            self.assertEqual(item["earlierAcceptedWake"], "EXACT_RETAINED")
            self.assertEqual(item["acceptedWakeFact"], {"member": "sleep-facts.log.previous", "line": 1, "writerSequence": 2})
            self.assertTrue(item["laterControlEntryObserved"])
            self.assertFalse(item["nativeSleepSequenceAdvanced"])
        for entry, sequence in ((0, 0), (BASE+2, 1)):
            revised = dict(details, stage="before-wake-recovery", latestControlEntryFileTime100ns=entry,
                           originalSleepSequence=0, observedSleepSequence=sequence)
            item, = self.run_audit(row(4, event, revised))["resumeBoundaryStopDiagnostics"]["recent"]
            self.assertFalse(item["laterControlEntryObserved"])
            self.assertEqual(item["nativeSleepSequenceAdvanced"], bool(sequence))
            self.assertEqual(item["earlierAcceptedWake"], "NOT_ESTABLISHED")
        self.assertEqual(history["timedWakeRows"], 1)
        self.assertEqual(history["counts"]["calls"], 0)
        self.assertFalse(any(history["claims"].values()))

    def test_manual_s0_stop_cannot_borrow_wrong_late_or_conflicted_acceptance(self):
        event = "s0-user-wake-delivery-superseded"
        details = dict(stage="before-retry-abort", generation=8, eventFileTime100ns=BASE+2,
                       latestControlEntryFileTime100ns=0, originalSleepSequence=0, observedSleepSequence=0,
                       automaticReplay=False, mandatoryEvidence=True)
        stop = row(10, event, details)
        for unrelated in ([wake(1, generation=9)], [wake(1, when=BASE+1)], [wake(11)],
                          [wake(1, birth=BASE+1)], [wake(1), row(1, "other", {})]):
            with self.subTest(unrelated=unrelated):
                item, = self.run_audit(stop, *unrelated)["resumeBoundaryStopDiagnostics"]["recent"]
                self.assertEqual(item["earlierAcceptedWake"], "NOT_ESTABLISHED")
                self.assertNotIn("acceptedWakeFact", item)
        ambiguous, = self.run_audit(wake(1), wake(2), stop)["resumeBoundaryStopDiagnostics"]["recent"]
        self.assertEqual(ambiguous["earlierAcceptedWake"], "AMBIGUOUS")
        for change in ({"stage": "after-shared-publication"}, {"generation": True}, {"eventFileTime100ns": 0},
                       {"latestControlEntryFileTime100ns": -1}, {"originalSleepSequence": 1},
                       {"automaticReplay": 0}, {"mandatoryEvidence": False}):
            with self.subTest(change=change):
                invalid = self.run_audit(row(10, event, details | change))["resumeBoundaryStopDiagnostics"]
                self.assertEqual(invalid["invalidRows"], 1)
        for incoming, counter in (([stop, row(10, "other", {})], "conflictingSequences"),
                                  ([row(0, event, details)], "invalidRows"),
                                  ([row(10, event, details, pid=21)], "otherWriterRows")):
            block = self.run_audit(*incoming)["resumeBoundaryStopDiagnostics"]
            self.assertEqual(block[counter], 1)
            self.assertEqual(block["recent"], [])

    def test_resume_boundary_stop_recent_is_bounded(self):
        details = dict(generation=8, receiptFileTime100ns=BASE + 10, laterKernelEntryFileTime100ns=BASE + 11,
                       mandatoryEvidence=True, detailLogsRequired=False)
        result = self.run_audit(*(row(n, "resume-classification-superseded", details) for n in range(1, 50)))
        block = result["resumeBoundaryStopDiagnostics"]
        self.assertEqual(block["recorded"], 49)
        self.assertEqual([x["fact"]["writerSequence"] for x in block["recent"]], list(range(18, 50)))


if __name__ == "__main__":
    unittest.main()
