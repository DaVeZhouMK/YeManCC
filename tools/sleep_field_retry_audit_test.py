import hashlib
import json
import unittest
from io import BytesIO
from zipfile import ZipFile

from sleep_field_retry_audit import (AVAILABILITY, EXPORT_OPERATION_SCOPE, LONG_SCREEN_OFF,
                                     LONG_SCREEN_OFF_AC_SEGMENT,
                                     NATIVE_BUILD_PREFIX, NATIVE_DISK_SCOPE, NATIVE_RUNNING_SCOPE,
                                     audit, bounded_hash, candidate_native)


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
            schema=1, packageId="YeManCC", buildId="b" * 64, payload=payload)))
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
    def run_audit(self, *rows, previous=(), process="20", malformed_tail=False, receipts=(),
                  manifest_extra="", with_candidate=False, candidate_build_id="c" * 64):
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
            result = audit(source, candidate_path=candidate if with_candidate else None)
            self.assertEqual(result["zipSha256"], hashlib.sha256(source.getbuffer()).hexdigest())
            if with_candidate:
                self.assertEqual(result["buildComparison"]["candidate"]["zipSha256"],
                                 hashlib.sha256(candidate.getbuffer()).hexdigest())
            return result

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


if __name__ == "__main__":
    unittest.main()
