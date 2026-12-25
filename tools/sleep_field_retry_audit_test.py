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
                                     audit, bounded_hash, candidate_native, bind_candidate_receipt)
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


def route(seq=2, pre=BASE + 3, generation=8, intent=BASE + 1, *, staged=False, real=True, returned=BASE + 20):
    call = dict(callSerial=1, preflightFileTime=pre, returnedFileTime=returned,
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


def static_wake_chains():
    def fact(seq, index, **detail):
        return dict(row(seq, field_audit.STATIC_WAKE_EVENTS[index], detail), writerThreadId=30,
                    writerPowerGeneration=8)

    error = "restore-read: device-label-not-found"
    scan = (fact(10, 0, trigger="delayed-boot-or-confirmed-wake", delayMs=60000, generation=8),
            fact(11, 1, ok=False, status=dict(enabled=False, phase="restore-pending", restorePending=1585,
                                             lastError=field_audit.LEGACY_SCAN_BLOCKER),
                 operationEvidence=dict(action="scan", softwareSnapshot=dict(loadAttempts=0),
                                        collectionReadPacing=dict(admittedReads=0))))
    restore = (fact(20, 2, trigger="scan-prerequisite", generation=8, restorePrerequisiteOrdinal=2),
               fact(21, 3, trigger="automatic-scan-prerequisite", ok=False, restorePrerequisiteOrdinal=2,
                    status=dict(lastError=error, restorePending=1),
                    operationEvidence=dict(action="restore", workTimingV1=dict(write=dict(calls=0)))),
               fact(22, 4, reason="restore-prerequisite-failed", generation=8, restorePrerequisiteOrdinal=2,
                    retry=False, restoreReportedOk=False, lastError=error))
    return scan, restore


class FieldAudit(unittest.TestCase):
    def test_current_wake_separate_from_previous_writer(self):
        current = dict(writerPid=20, writerProcessCreation100ns=str(BASE), generation=9364,
                       currentPowerGeneration=9364, observations=[], phase="wake-proof-wait",
                       reason="steam-confirmed-user-wake-not-observed", reportState="waiting-confirmed-wake")
        def read(**changes):
            def rejected(seq, gen):
                return dict(row(seq, "sleep-steam-boundary-preparation-rejected",
                                dict(generation=gen, originGeneration=gen-1, boundaryFileTime100ns=BASE+seq,
                                     reason="original-target-unavailable")), writerPowerGeneration=gen)
            return self.run_audit(rejected(1,9363), rejected(2,9364), receipts=[("wake-recovery-current.json", current | changes),
                ("wake-recovery-last.json", current | dict(writerPid=21, generation=9363))])
        self.assertEqual(read()["controllerVisibilityDiagnostics"]["state"], "other-or-unknown-writer")
        item = read()["currentControllerVisibilityDiagnostics"]
        self.assertEqual(item["phase"], "wake-proof-wait")
        self.assertEqual(item["currentSteamList"], "unknown")
        self.assertEqual(item["recentSameGenerationHandoff"], [
            dict(stage="preparation-rejected", reason="original-target-unavailable", writerSequence=2)])
        self.assertNotIn("finalSteamList", item)
        self.assertEqual(item["steamSamples"], {})
        self.assertEqual(read(currentPowerGeneration=9365)["currentControllerVisibilityDiagnostics"]["state"],
                         "other-or-unknown-generation")
        self.assertEqual(read(writerProcessCreation100ns=str(BASE+1))["currentControllerVisibilityDiagnostics"]["state"],
                         "other-or-unknown-writer")

    def test_overlay_observation_requires_exact_game_and_writer(self):
        report = dict(writerPid=20, writerProcessCreation100ns=str(BASE), generation=8, observations=[],
                      after=dict(generation=8, game=dict(pid=9, created=str(BASE+1), identityMatches=True)))
        owner = dict(targetPid=9, targetBirth=BASE+1, session=5, power=8, originalUiInput=True)
        row = dict(pid=20, writerProcessCreation100ns=str(BASE), powerGeneration=8, time="2026-12-15T09:10:39.184",
                   event="game-overlay-surface", phase="presented", controllerReady=True)
        def edges(overlay=owner, **changes):
            item = row | dict(presentation=dict(overlay=overlay)) | changes
            result = self.run_audit(receipts=[("wake-recovery-last.json", report), ("native-lifecycle.log", item)])
            return result["controllerVisibilityDiagnostics"]["lastOriginalGameOverlayEdges"]
        self.assertEqual(edges(), [dict(line=1, phase="presented", controllerReady=True, session=5, localLabel=row["time"])])
        self.assertEqual(edges(phase="hidden", controllerReady=False)[0]["controllerReady"], False)
        for changes in (dict(targetPid=8), dict(targetBirth=BASE), dict(power=7), dict(originalUiInput=False)):
            self.assertEqual(edges(owner | changes), [])
        for changes in (dict(pid=21), dict(writerProcessCreation100ns=str(BASE+1)), dict(powerGeneration=7)):
            self.assertEqual(edges(**changes), [])

    def test_neptune_independent_of_slots_and_idle_is_not_a_wake(self):
        report = dict(writerPid=20, writerProcessCreation100ns=str(BASE), generation=8,
                      currentPowerGeneration=8, observations=[])
        source = dict(event="virtual-ui-output", pid=20, writerProcessCreation100ns=str(BASE),
                      powerGeneration=8, powerLifecycle="ready", inputSource="neptune-hid", sourceLive=True)
        def read(**changes):
            return self.run_audit(receipts=[("wake-recovery-current.json", report),
                ("native-lifecycle.log", source | changes),
                ("virtual-gamepad.log", dict(writerPid=20, writerProcessCreation100ns=str(BASE),
                 generation=8, event="wake-truth-snapshot", connectedMask=0))])["currentControllerVisibilityDiagnostics"]
        self.assertEqual(read()["xinputSnapshots"], {"empty": 1})
        self.assertEqual(read()["neptuneUiSamples"], {"live": 1})
        self.assertEqual(read(sourceLive=1)["neptuneUiSamples"], {"unknown": 1})
        for changes in (dict(pid=21), dict(writerProcessCreation100ns=str(BASE+1)), dict(powerGeneration=7),
                        dict(powerLifecycle="suspended"), dict(inputSource="xinput"), dict(event="ps5-ui-output")):
            self.assertEqual(read(**changes)["neptuneUiSamples"], {})
        report.update(generation=0, phase="idle")
        result = read()
        self.assertEqual(result["idleNeptuneUiSamples"], {"live": 1})
        self.assertEqual(result["state"], "unavailable")
        self.assertFalse(result["gameInputProven"])
        self.assertNotIn("neptuneUiSamples", result)

    def test_neptune_read_needs_matching_commit_and_stable_window(self):
        gate = dict(row(3, "shared-ready-gate-committed", dict(generation=8, suspendSerial=2, fanOnly=False)),
                    writerPowerGeneration=8)
        owner = dict(pid=20, writerProcessCreation100ns=str(BASE), powerGeneration=8, powerLifecycle="ready")
        settled = dict(owner, event="power-input-recovery-settled", generation=8, suspendSerial=2,
                       resumeCommitTickMs=100, clock="windows-boot-tick-ms", retainedWriter=True,
                       inputReady=True, rawRegistrationSucceeded=False)
        source = dict(powerGeneration=8, inputSource="neptune-hid", readContextStable=True,
                      snapshotKnown=True, live=True, readStartedTick=110)
        frame = dict(owner, event="input-host-frame-evidence", family="valve-steam-deck",
                     observedTick=115, source=source)
        def audit_rows(*events, gates=(gate,)):
            return self.run_audit(*gates, receipts=[("native-lifecycle.log", list(events))])["neptuneReadySourceReads"]
        record, = audit_rows(frame, settled)
        self.assertEqual(record["earliestRecordedReadMs"], 10)
        self.assertFalse(record["rawRegistrationSucceeded"])
        self.assertFalse(record["gameInputProven"])
        self.assertEqual(audit_rows(frame, settled, gates=()), [])
        self.assertEqual(audit_rows(frame, settled, gates=(gate, dict(gate, writerSequence=4))), [])
        self.assertEqual(audit_rows(frame, settled, dict(settled, resumeCommitTickMs=105)), [])
        self.assertEqual(audit_rows(frame, dict(settled, suspendSerial=3)), [])
        for change in (dict(pid=21), dict(writerProcessCreation100ns=str(BASE+1)), dict(powerGeneration=9),
                       dict(observedTick=30101), dict(observedTick=109), dict(powerLifecycle="suspended")):
            self.assertEqual(audit_rows(settled, frame | change), [])
        for change in (dict(powerGeneration=9), dict(readStartedTick=100), dict(readContextStable=False),
                       dict(snapshotKnown=False), dict(inputSource="xinput"), dict(live=1)):
            self.assertEqual(audit_rows(settled, dict(frame, source=source | change)), [])

    def test_controller_visibility_same_writer_generation(self):
        report = dict(writerPid=20, writerProcessCreation100ns=str(BASE), generation=8,
                      observations=[dict(controllerCount=0, inputControllers=[], controllerListValid=True),
                                    dict(controllerCount=0, inputControllers=[]),
                                    dict(controllerCount=0, inputControllers=[], controllerListValid=False),
                                    dict(controllerCount=1, inputControllers=[]),
                                    dict(controllerCount=1, inputControllers=[dict(index=0)], controllerListValid=True)])
        snapshot = dict(writerPid=20, writerProcessCreation100ns=str(BASE), generation=8,
                        event="wake-truth-snapshot", connectedMask=1)
        def visibility(**changes):
            return self.run_audit(receipts=[("wake-recovery-last.json", report),
                ("virtual-gamepad.log", snapshot | changes)])["controllerVisibilityDiagnostics"]
        result = visibility()
        self.assertEqual(result["steamSamples"], {"empty": 1, "unknown": 1, "unverifiedEmpty": 2, "nonempty": 1})
        self.assertEqual(result["xinputSnapshots"], {"connected": 1})
        self.assertFalse(result["gameInputProven"])
        self.assertEqual(result["finalSteamList"], "unknown")
        report["after"] = dict(generation=8, steam=dict(inputContext=dict(controllerListValid=True, controllers=[])))
        self.assertEqual(visibility()["finalSteamList"], "empty")
        report["after"]["generation"] = 9
        self.assertEqual(visibility()["finalSteamList"], "unknown")
        for changes in (dict(writerPid=21), dict(writerProcessCreation100ns=str(BASE+1)),
                        dict(generation=9), dict(connectedMask=True)):
            self.assertEqual(visibility(**changes)["state"], "incomplete")
        report["writerProcessCreation100ns"] = str(BASE-1)
        self.assertEqual(visibility()["state"], "other-or-unknown-writer")
        self.assertEqual(self.run_audit()["controllerVisibilityDiagnostics"]["state"], "unavailable")

    def test_steam_handoff_separates_missing_capture_revocation_and_rejoin(self):
        def fact(seq, event, gen=8, **details):
            return dict(row(seq, event, dict(generation=gen, **details)), writerPowerGeneration=gen)

        missing = fact(1, "sleep-steam-wake-await-kernel", gen=7, configEpoch=1,
                       observationArmed=False, repairTriggered=False,
                       wakeAdmission=dict(originalBoundaryStatus="missing", boundaryFileTime="0",
                                          boundaryGeneration=0, status="waiting-confirmed-kernel-wake"))
        capture = fact(2, "sleep-steam-original-captured", pid=101, created=str(BASE-1), identityAvailable=True)
        armed = fact(3, "sleep-recovery-automatic-armed", observationArmed=True, repairTriggered=False,
                     configEpoch=1, wakeAdmission=dict(source="kernel-power-107-target-5", status="admitted",
                     kernelWakeConfirmed=True, proofFresh=True, latestEntryFileTime=str(BASE+1),
                     originalBoundaryStatus="current", boundaryGeneration=7,
                     boundaryFileTime=str(BASE+1), eventFileTime=str(BASE+2)))
        revoked = fact(4, "sleep-steam-wake-proof-revoked-before-action", repairTriggered=False,
                       actionReplayAllowed=False, awaitingFreshFinalWake=True)
        ready = fact(5, "shared-ready-gate-committed", suspendSerial=9)
        joined = fact(6, "sleep-retry-original-wake-rejoined", suspendSequence=11, suspendSerial=9,
                      entryFileTime100ns=str(BASE+3), exitFileTime100ns=str(BASE+4))
        out = self.run_audit(joined, ready, revoked, previous=[missing, capture, armed, revoked])
        diag = out["steamWakeHandoffDiagnostics"]
        self.assertFalse(diag["gameRecoveryProven"])
        self.assertEqual([(r["generation"], r["stage"]) for r in diag["recent"]],
                         [(7, "missing-at-wait"), (8, "target-captured"), (8, "kernel-107-armed"),
                          (8, "proof-revoked"), (8, "retry-507-rejoined")])
        self.assertEqual(diag["recent"][1]["member"], "sleep-facts.log.previous")
        self.assertNotIn("boundaryFileTime100ns", diag["recent"][1])
        self.assertEqual(diag["recent"][-1]["exitFileTime100ns"], str(BASE+4))
        self.assertEqual(diag["recent"][-1]["suspendSerial"], 9)

    def test_steam_handoff_reports_exact_boundary_and_rejects_contradictory_witnesses(self):
        def fact(seq, event, **details):
            return dict(row(seq, event, dict(generation=8, **details)), writerPowerGeneration=8)
        rejected = fact(1, "sleep-steam-boundary-preparation-rejected", originGeneration=7,
                        boundaryFileTime100ns=BASE+3, reason="original-target-unavailable",
                        identityAvailable=False, targetSelection={"private": "not-exported"})
        capture = fact(2, "sleep-steam-original-captured", pid=101, created=str(BASE+1),
                       boundaryGeneration=7, boundaryFileTime100ns=BASE+3, identityAvailable=True)
        admission = dict(source="kernel-power-507-reason-1", status="admitted", originalBoundaryStatus="current",
                         kernelWakeConfirmed=True, proofFresh=True, boundaryGeneration=7, boundaryFileTime=str(BASE+3),
                         eventFileTime=str(BASE+5), latestEntryFileTime=str(BASE+2))
        def arm(seq, **changes):
            return fact(seq, "sleep-recovery-automatic-armed", observationArmed=True, repairTriggered=False,
                        configEpoch=1, wakeAdmission=admission | changes)
        rows = [rejected, capture, arm(3), arm(4, latestEntryFileTime=str(BASE+5)),
                arm(5, kernelWakeConfirmed=False), arm(6, eventFileTime=str(BASE+3)),
                arm(7, boundaryGeneration=9), arm(8, proofFresh=False),
                dict(capture, writerSequence=9, details=capture["details"] | {"created": str(BASE+4)}),
                dict(rejected, writerSequence=10, details=rejected["details"] | {"reason": "unknown"}),
                arm(11), arm(12)]
        del rows[-2]["details"]["wakeAdmission"]["proofFresh"]
        del rows[-1]["details"]["wakeAdmission"]["latestEntryFileTime"]
        diag = self.run_audit(*rows)["steamWakeHandoffDiagnostics"]
        self.assertEqual(diag["counts"], {"preparation-rejected": 1, "target-captured": 1, "kernel-507-armed": 1})
        self.assertEqual(diag["invalidRows"], 9)
        self.assertEqual(diag["recent"][0]["reason"], "original-target-unavailable")
        self.assertEqual(diag["recent"][1]["boundaryFileTime100ns"], str(BASE+3))
        self.assertNotIn("not-exported", json.dumps(diag))
        absent = self.run_audit(arm(13, latestEntryFileTime=None))["steamWakeHandoffDiagnostics"]
        self.assertEqual(absent["counts"], {"kernel-armed-entry-unavailable": 1})
        self.assertEqual(absent["recent"][0]["source"], "kernel-power-507-reason-1")

    def test_three_tracked_processes_do_not_imply_a_held_group_or_a_wake(self):
        primary = dict(nativePrimaryVerified=True, originalAllowed=False, expectedPid=10888,
                       nativePrimaryPid=8840, trackedMemberCount=3, status="different-instance", label="private")
        def read(**changes):
            selection = dict(reason="steam-capture-held-original-not-bound", jointBindingVerified=False,
                             preferredPid=10888, preferredCreated=str(BASE+1), preferredTrackerStatus="tracked",
                             preferredNativePrimary=primary) | changes
            record = dict(row(1, "sleep-steam-boundary-preparation-rejected",
                          dict(generation=8, originGeneration=7, boundaryFileTime100ns=BASE+3,
                               reason="original-target-unavailable", identityAvailable=False,
                               targetSelection=selection)), writerPowerGeneration=8)
            return self.run_audit(record)["steamWakeHandoffDiagnostics"]["recent"][0]
        first = read()["heldOriginal"]
        self.assertEqual(first, dict(preferredPid=10888, preferredCreated=str(BASE+1),
                                     nativePrimaryPid=8840, trackedMemberCount=3))
        self.assertNotIn("heldOriginal", read(preferredCreated=str(BASE+4)))
        self.assertNotIn("nativePrimaryPid", read(preferredNativePrimary=primary | dict(expectedPid=1))["heldOriginal"])
        self.assertEqual(read(heldOriginalBlockerV1="group-size", heldGroupCount=3)["heldOriginal"]["heldGroupCount"], 3)
        self.assertNotIn("private", json.dumps(read(heldOriginalBlockerV1="private")))

    def test_steam_handoff_retry_arm_requires_same_original_pair(self):
        def fact(seq, event, **details):
            return dict(row(seq, event, dict(generation=8, **details)), writerPowerGeneration=8)

        join = fact(10, "sleep-retry-original-wake-rejoined", suspendSequence=28, suspendSerial=8,
                    entryFileTime100ns=str(BASE+3), exitFileTime100ns=str(BASE+5))
        admission = dict(source="kernel-power-507-reason-1", status="admitted", originalBoundaryStatus="current",
                         kernelWakeConfirmed=True, proofFresh=True, proofObservedGeneration=8,
                         proofFollowedPreparedBoundary=False, boundaryGeneration=7, boundaryFileTime=str(BASE+1),
                         latestEntryFileTime=str(BASE+3), eventFileTime=str(BASE+5))

        def arm(**changes):
            return fact(12, "sleep-recovery-automatic-armed", observationArmed=True, repairTriggered=False,
                        configEpoch=1, wakeAdmission=admission | changes)

        def matches(*rows, previous=()):
            diag = self.run_audit(*rows, previous=previous)["steamWakeHandoffDiagnostics"]
            self.assertFalse(diag["gameRecoveryProven"])
            return [r["matchingRetrySequence"] for r in diag["recent"] if "matchingRetrySequence" in r]

        self.assertEqual(matches(arm(), previous=[join]), [10])
        self.assertEqual(matches(join), [])
        self.assertEqual(matches(arm()), [])
        for changes in (dict(eventFileTime=str(BASE+6)), dict(latestEntryFileTime=str(BASE+2)),
                        dict(proofObservedGeneration=7), dict(proofFollowedPreparedBoundary=True),
                        dict(boundaryFileTime=str(BASE+4)), dict(source="kernel-power-107-target-5")):
            self.assertEqual(matches(join, arm(**changes)), [])
        self.assertEqual(matches(dict(join, writerSequence=13), arm()), [])
        self.assertEqual(matches(dict(join, writerProcessCreation100ns=str(BASE-1)), arm()), [])
        self.assertEqual(matches(dict(join, writerPowerGeneration=7, details=join["details"] | {"generation": 7}), arm()), [])
        self.assertEqual(matches(join, arm(), previous=[row(10, "other", {})]), [])
        self.assertEqual(matches(join, fact(11, "sleep-steam-wake-proof-revoked-before-action",
                                 repairTriggered=False, actionReplayAllowed=False, awaitingFreshFinalWake=True), arm()), [])

    def test_steam_handoff_interactive_pair_requires_matching_times(self):
        admission = dict(source="interactive-resume-committed-ready", status="admitted",
                         originalBoundaryStatus="current", boundaryGeneration=7, boundaryFileTime=str(BASE+1),
                         latestEntryFileTime=str(BASE+2), eventFileTime=str(BASE+3),
                         completedEventId=507, completedEventFileTime=str(BASE+4),
                         interactiveWakeConfirmed=True, readyCommitMatched=True, kernelWakeConfirmed=False)

        def arm(seq, **changes):
            details = dict(generation=8, configEpoch=1, observationArmed=True, repairTriggered=False,
                           wakeAdmission=admission | changes)
            return dict(row(seq, "sleep-recovery-automatic-armed", details), writerPowerGeneration=8)

        gap = BASE+3+5000*10000
        rows = [arm(1, completedEventFileTime=str(gap)), arm(2, completedEventId=107,
                latestEntryFileTime=None, eventFileTime=str(BASE+160000*10000)),
                arm(3, completedEventFileTime=str(gap+1)), arm(4, completedEventId=506),
                arm(5, completedEventFileTime=str(BASE+1)), arm(6, eventFileTime=str(BASE+2)),
                arm(7, latestEntryFileTime="broken"), arm(8, completedEventFileTime=str(BASE+2)),
                arm(9, kernelWakeConfirmed=True), arm(10), arm(11), arm(12)]
        for entry, key in zip(rows[-3:], ("eventFileTime", "completedEventFileTime", "latestEntryFileTime")):
            del entry["details"]["wakeAdmission"][key]
        diag = self.run_audit(*rows)["steamWakeHandoffDiagnostics"]
        self.assertEqual(diag["counts"], {"interactive-resume-committed-ready": 2})
        self.assertEqual(diag["invalidRows"], 10)
        self.assertEqual([r["completedEventId"] for r in diag["recent"]], [507, 107])
        self.assertEqual(diag["recent"][0]["interactiveFileTime100ns"], str(BASE+3))
        self.assertEqual(diag["recent"][0]["completedFileTime100ns"], str(gap))
        self.assertFalse(diag["gameRecoveryProven"])

    def test_steam_handoff_rejects_mixed_or_disputed_identity_and_caps_output(self):
        def revoke(seq):
            return dict(row(seq, "sleep-steam-wake-proof-revoked-before-action", dict(
                generation=8, repairTriggered=False, actionReplayAllowed=False, awaitingFreshFinalWake=True)),
                writerPowerGeneration=8)
        rows = [revoke(i) for i in range(1, 37)]
        out = self.run_audit(*rows, dict(revoke(37), writerPowerGeneration=9),
                             dict(revoke(38), writerProcessCreation100ns=str(BASE-1)),
                             dict(revoke(39), details={"generation": True}), revoke(0),
                             dict(revoke(40), details={"generation": 8, "repairTriggered": True}),
                             dict(revoke(41), event="sleep-retry-original-wake-rejoined",
                                  details=dict(generation=8, suspendSerial=9, suspendSequence=11,
                                               entryFileTime100ns=BASE+3, exitFileTime100ns=BASE+2)),
                             previous=[row(36, "other", {})])
        diag = out["steamWakeHandoffDiagnostics"]
        self.assertEqual(diag["counts"], {"proof-revoked": 35})
        self.assertEqual([r["writerSequence"] for r in diag["recent"]], list(range(4, 36)))
        self.assertEqual((diag["conflictingSequences"], diag["unsequencedRows"], diag["invalidRows"]), (1, 1, 4))
        self.assertEqual(diag["otherWriterRows"], 1)
        self.assertEqual(diag["historicalWriters"][0]["writerProcessCreation100ns"], str(BASE-1))
        self.assertEqual(diag["historicalWriters"][0]["recent"][0]["writerSequence"], 38)

    def test_static_wake_delay_uses_bound_export_start_and_latest_same_writer_arm(self):
        arm = dict(row(4, "static-wake-delay-armed", dict(trigger="startup", delayMs=60000,
                   periodic=False, generation=8, suspendSerial=0)), writerPowerGeneration=8,
                   factSchemaVersion=2, observedTickMs=1000,
                   clockScope=("timestampUtc/utcEpochMs=record-creation-wall-clock;observedTickMs=Windows-boot-monotonic;"
                               "time=legacy-local-label;details-time-is-original-event-evidence"))
        for elapsed, early in ((0, True), (4125, True), (59999, True), (60000, False), (60001, False)):
            with self.subTest(elapsed=elapsed):
                start = 1000 + elapsed
                operation = dict(OPERATION, id=f"20-{start}-1", startedTickMs=str(start))
                report = self.run_audit(arm, operation=operation, receipts=(availability(operation=operation),))
                status = report["staticWakeDelayAtExport"]
                self.assertEqual(status["elapsedAtExportStartMs"], elapsed)
                self.assertIs(status["exportStartedBeforeRecordedDelayElapsed"], early)
                self.assertIs(status["scanOutcomeProven"], False)
        operation = dict(OPERATION, id="20-5125-1", startedTickMs="5125")
        for rows, receipt in (
            ((arm,), ()), ((arm,), (availability(),)),
            ((dict(arm, writerProcessCreation100ns=str(BASE + 1)),), (availability(operation=operation),)),
            ((dict(arm, clockScope="wall-clock"),), (availability(operation=operation),)),
            ((dict(arm, observedTickMs=5126),), (availability(operation=operation),)),
            ((dict(arm, writerPowerGeneration=9),), (availability(operation=operation),)),
            ((arm, row(4, "different", {})), (availability(operation=operation),)),
            ((arm, row(5, "later", {})), (availability(operation=operation),)),
        ):
            with self.subTest(rows=rows, receipt=receipt):
                report = self.run_audit(*rows, operation=operation, receipts=receipt)
                self.assertIsNone(report["staticWakeDelayAtExport"])

    def test_override_journal_without_current_scan_cannot_claim_a_write_or_writer(self):
        failure = dict(scope="global-software-snapshot", kind="software", phase="scan-observe",
                       error="global-software-snapshot: override-name-evidence-ambiguous-or-mismatched",
                       coverage="UNKNOWN", planned=768, visited=1, unvisited=767, affected=768,
                       queryAttempts=1, writeFailuresClaimed=False, firstAffectedKey="private")
        journal = dict(owner="ymcc.static-wake.v1", schema=1, enabled=True, scanInProgress=False,
                       lastScanEpoch=1797485427, scanErrors=[failure])
        def read(**changes):
            return self.run_audit(receipts=[("journal-v1.json", journal | changes)])
        result = read()
        self.assertEqual(result["staticWakeScanDiagnostics"]["recorded"], 0)
        summary = result["staticWakeOverrideJournal"]
        self.assertEqual(summary["affected"], 768)
        self.assertFalse(summary["writeFailuresClaimed"])
        self.assertNotIn("firstAffectedKey", summary)
        retained = read(scanErrors=[dict(failure, phase="scan-retained-software")])
        self.assertEqual(retained["staticWakeOverrideJournal"]["phase"], "scan-retained-software")
        self.assertIsNone(read(scanErrors=[dict(failure, phase="unused")])["staticWakeOverrideJournal"])
        safe = dict(section="DRIVER", reason="duplicate-caller", line=3, nonAscii=True,
                    registryNames=1, matchedRows=1)
        failure["nameMismatchV1"] = dict(safe, caller="private")
        self.assertEqual(read()["staticWakeOverrideJournal"]["nameMismatchV1"], safe)
        for changes in (dict(scanErrors=[failure, failure]), dict(scanInProgress=True),
                        dict(scanErrors=[dict(failure, affected=767)]), dict(schema=True),
                        dict(scanErrors=[dict(failure, visited=True)])):
            self.assertIsNone(read(**changes)["staticWakeOverrideJournal"])

    def test_partial_override_scan_requires_global_failure_and_filters_private_data(self):
        (start, legacy), _ = static_wake_chains()
        reason = "override-name-evidence-ambiguous-or-mismatched"
        status = dict(enabled=True, phase="partial", failed=1, restorePending=0,
                      lastError="global-software-snapshot: " + reason)
        loads = dict(stoppedOnGlobalFailure=True, firstFailure=reason, loadAttempts=1)
        snapshot = {}
        detail = dict(ok=False, status=status, operationEvidence=dict(action="scan", softwareSnapshot=loads,
                      workTimingV1=dict(softwareSnapshot=snapshot)))
        def read():
            return self.run_audit(start, dict(legacy, details=detail))["staticWakeScanDiagnostics"]["recent"]
        self.assertEqual(read()[0]["outcome"], "scan-partial-override-name-mismatch")
        self.assertNotIn("nameMismatchV1", read()[0])
        safe = dict(section="PROCESS", reason="no-registry-match", line=2, nonAscii=False,
                    registryNames=0, matchedRows=0)
        snapshot["nameMismatchV1"] = dict(safe, caller="private.exe")
        self.assertEqual(read()[0]["nameMismatchV1"], safe)
        snapshot["nameMismatchV1"]["line"] = True
        self.assertNotIn("nameMismatchV1", read()[0])
        loads["stoppedOnGlobalFailure"] = False
        self.assertEqual(read(), [])

    def test_static_wake_reports_applied_without_treating_retained_counts_as_writes(self):
        (start, legacy), _ = static_wake_chains()
        for software, devices, timers, calls in ((902, 2, 2, 24), (0, 0, 0, 0)):
            with self.subTest(software=software):
                status = dict(enabled=True, phase="applied", restorePending=0, failed=0,
                              lastError="", software=software, devices=devices, timers=timers)
                detail = dict(ok=True, status=status, operationEvidence=dict(
                    action="scan", elapsedMs=55891, workTimingV1=dict(write=dict(calls=calls))))
                result = dict(legacy, details=detail)
                report = self.run_audit(start, result)["staticWakeScanDiagnostics"]
                self.assertEqual(report["outcomeCounts"], {"scan-reported-applied": 1})
                receipt, = report["recent"]
                self.assertEqual(receipt["reportedRetainedCounts"], dict(software=software, devices=devices, timers=timers))
                self.assertEqual(receipt["recordedWriteCalls"], calls)
                self.assertEqual(receipt["reportedElapsedMs"], 55891)
                for rows in ((start, dict(result, writerThreadId=33)), (result,),
                             (start, dict(result, writerSequence=12)),
                             (start, result, row(10, "other", {})),
                             (start, dict(result, details=dict(detail, status=dict(status, restorePending=1))))):
                    rejected = self.run_audit(*rows)["staticWakeScanDiagnostics"]
                    self.assertEqual(rejected["recorded"], 0)
                    self.assertEqual(rejected["unqualifiedTerminalRows"], 1)

    def test_static_wake_reports_qualified_read_pacing_as_requested_wait(self):
        (start, legacy), _ = static_wake_chains()
        pacing = dict(admittedReads=2852, minimumGapMs=16, requestedWaitMs=44930,
                      scope="discovery-collection-and-between-observations-only;snapshot-loads-unpaced;"
                            "not-CPU-time;strict-readback-and-restore-unpaced")
        phases = dict(discovery=dict(admittedReads=2000, requestedWaitMs=32000),
                      betweenObservations=dict(admittedReads=852, requestedWaitMs=12930))
        inconsistent = phases | dict(discovery=dict(admittedReads=2000, requestedWaitMs=32001))
        for reads, expected in ((pacing, pacing), (dict(pacing, phases=phases), dict(pacing, phases=phases)),
                                (dict(pacing, phases=inconsistent), pacing), (dict(pacing, requestedWaitMs=True), None),
                                (dict(pacing, scope="wall-clock"), None), (None, None)):
            with self.subTest(reads=reads):
                detail = dict(ok=True, status=dict(enabled=True, phase="applied", failed=0, restorePending=0,
                                                   lastError="", software=928, devices=2, timers=2),
                              operationEvidence=dict(action="scan", elapsedMs=58172, collectionReadPacing=reads))
                report = self.run_audit(start, dict(legacy, details=detail))["staticWakeScanDiagnostics"]
                receipt, = report["recent"]
                self.assertEqual(receipt["reportedElapsedMs"], 58172)
                self.assertEqual(receipt.get("reportedCollectionReadPacing"), expected)

    def test_static_wake_retains_valid_work_timing_without_changing_legacy_call_count(self):
        (start, terminal), _ = static_wake_chains()
        status = dict(enabled=True, phase="applied", failed=0, restorePending=0,
                      lastError="", software=928, devices=2, timers=2)
        timing = dict(scope="disjoint-call-uptime;may-include-suspension;not-CPU-time",
                      softwareSnapshot=dict(calls=2, elapsedMs=30), write=dict(calls=3, elapsedMs=20),
                      journalPersist=dict(calls=3, elapsedMs=10))
        for elapsed, expected in ((60, timing), (59, None)):
            with self.subTest(elapsed=elapsed):
                evidence = dict(action="scan", elapsedMs=elapsed, workTimingV1=timing,
                                elapsedScope="operation-uptime;may-include-suspension;not-CPU-time")
                result = dict(terminal, details=dict(ok=True, status=status, operationEvidence=evidence))
                receipt, = self.run_audit(start, result)["staticWakeScanDiagnostics"]["recent"]
                self.assertEqual(receipt.get("reportedWorkTimingV1"), expected)
                self.assertEqual(receipt["recordedWriteCalls"], 3)

    def test_static_wake_distinguishes_scan_entry_from_prerequisite_skip(self):
        scan, restore = static_wake_chains()
        report = self.run_audit(*scan, *restore, previous=(scan[0],))["staticWakeScanDiagnostics"]
        self.assertEqual(report["outcomeCounts"], {"scan-entered-restore-pending": 1,
                                                  "scan-skipped-restore-prerequisite-failed": 1})
        self.assertEqual([(x["restorePending"], x["recordedWriteCalls"]) for x in report["recent"]],
                         [(1585, None), (1, 0)])
        self.assertEqual([x["result"]["writerSequence"] for x in report["recent"]], [11, 21])

    def test_historical_static_wake_keeps_reused_pid_and_exporter_separate(self):
        (start, result), _ = static_wake_chains()
        old_start, old_result = (dict(item, writerProcessCreation100ns=str(BASE - 1))
                                 for item in (start, result))
        orphan = dict(result, writerProcessCreation100ns=str(BASE - 2))
        report = self.run_audit(result, old_start, old_result, orphan, previous=(old_start,))
        self.assertEqual(report["staticWakeScanDiagnostics"]["recorded"], 0)
        self.assertEqual(report["staticWakeScanDiagnostics"]["otherWriterRows"], 4)
        unmatched, matched = report["historicalStaticWakeScanDiagnostics"]
        self.assertEqual(unmatched["writerProcessCreation100ns"], str(BASE - 2))
        self.assertEqual(unmatched["unqualifiedTerminalRows"], 1)
        self.assertEqual(matched["writerProcessCreation100ns"], str(BASE - 1))
        self.assertEqual(matched["outcomeCounts"], {"scan-entered-restore-pending": 1})
        self.assertEqual(matched["recent"][0]["start"]["member"], "sleep-facts.log.previous")
        self.assertEqual(matched["recent"][0]["result"]["member"], "sleep-facts.log")

    def test_historical_static_wake_rejects_disputed_slots_and_unproven_writers(self):
        (start, result), _ = static_wake_chains()
        earlier = str(BASE - 1)
        start, result = (dict(item, writerProcessCreation100ns=earlier) for item in (start, result))
        conflict = row(10, "unrelated-event", {}, birth=BASE - 1)
        report = self.run_audit(start, result, conflict,
                                dict(start, writerSequence=None),
                                dict(result, writerProcessCreation100ns="unknown"))
        only, = report["historicalStaticWakeScanDiagnostics"]
        self.assertEqual(only["recorded"], 0)
        self.assertEqual(only["unqualifiedTerminalRows"], 1)
        self.assertEqual(only["conflictingSequences"], 1)
        self.assertEqual(only["unsequencedRows"], 1)

    def test_static_wake_restore_stage_counts_are_per_operation(self):
        _, (start, failed, skip) = static_wake_chains()
        stages = dict(observeRead=1, prewriteRead=0, write=0, readback=0, readbackMismatch=0,
                      softwareSkippedAfterSnapshotFailure=0, stop="none")
        for before in (1, 666):
            start["details"]["restorePending"] = before
            failed["details"]["restoreFailureStages"] = stages
            receipt, = self.run_audit(start, failed, skip)["staticWakeScanDiagnostics"]["recent"]
            self.assertEqual(receipt["restoreFailureStages"], stages)
            self.assertEqual(receipt["restorePendingBefore"], before)
            self.assertEqual(receipt["pendingCountDecrease"], before-1)
            self.assertEqual(receipt["recordedWriteCalls"], 0)
        stages["write"] = False
        start["details"]["restorePending"] = 0
        receipt, = self.run_audit(start, failed, skip)["staticWakeScanDiagnostics"]["recent"]
        self.assertNotIn("restoreFailureStages", receipt)
        self.assertNotIn("pendingCountDecrease", receipt)

    def test_static_wake_does_not_bridge_incomplete_or_disputed_receipts(self):
        (start, result), (restore, failed, skip) = static_wake_chains()
        for rows, counter, expected in (
            ((start, dict(result, writerThreadId=33)), "unqualifiedTerminalRows", 1),
            ((start, dict(result, writerPowerGeneration=9)), "unqualifiedTerminalRows", 1),
            ((start, dict(result, details=dict(result["details"], generation=9))), "unqualifiedTerminalRows", 1),
            ((start, dict(result, details=dict(result["details"], generation=None))), "unqualifiedTerminalRows", 1),
            ((start, dict(result, writerSequence=12)), "unqualifiedTerminalRows", 1),
            ((start, result, row(10, "other", {})), "conflictingSequences", 1),
            ((dict(start, writerProcessCreation100ns=str(BASE + 1)), result), "otherWriterRows", 1),
            ((dict(start, writerSequence=None), result), "unsequencedRows", 1),
            ((dict(start, details=dict(start["details"], trigger="manual")), result), "unqualifiedTerminalRows", 1),
            ((restore, skip), "unqualifiedTerminalRows", 1),
            ((restore, dict(failed, details=dict(failed["details"], generation=9)), skip),
             "unqualifiedTerminalRows", 1),
            ((restore, failed, dict(skip, details=dict(skip["details"], restorePrerequisiteOrdinal=3))),
             "unqualifiedTerminalRows", 1),
            ((restore, failed, dict(skip, details=dict(skip["details"], reason="restore-prerequisite-retired"))),
             "unqualifiedTerminalRows", 0),
        ):
            with self.subTest(rows=rows):
                report = self.run_audit(*rows)["staticWakeScanDiagnostics"]
                self.assertEqual(report["recorded"], 0)
                self.assertEqual(report[counter], expected)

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
                  manifest_extra="", with_candidate=False, candidate_build_id="c" * 64, delivery=None,
                  operation=OPERATION):
        def content(items):
            return "".join(json.dumps(item) + "\n" for item in items)
        with BytesIO() as source, BytesIO() as candidate:
            with ZipFile(source, "w") as zip:
                op = json.dumps(operation)
                zip.writestr("YeManCC-export-manifest.txt", f"processId={process}\nexportOperation={op}\nappVersion=0.0.46.0\n" + manifest_extra)
                zip.writestr("sleep-facts.log", content(rows) + ("{" if malformed_tail else ""))
                if previous:
                    zip.writestr("sleep-facts.log.previous", content(previous))
                for member, report in receipts:
                    zip.writestr(member, content(report) if member == "native-lifecycle.log" and
                                 isinstance(report, list) else json.dumps(report))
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

    def test_quick_export_binds_both_receipts_and_exact_native(self):
        archive = BytesIO()
        make_candidate(archive, identity_build_id="c" * 64)
        candidate = candidate_native(archive)
        common = dict(formalReleaseAccepted=False, deployed=False, gitPublished=False,
                      snapshotSha256="e" * 64, buildId=candidate["exportBuildId"])
        receipt = dict(common, status="MAINLINE_QUICK_TEST_PACKAGE_READY",
                       sha256=candidate["zipSha256"], packageBytes=candidate["zipBytes"],
                       sourceTreeSha256=candidate["sourceTreeSha256"], nativeSha256=candidate["nativeSha256"])
        package = dict(bytes=candidate["zipBytes"], sha256=candidate["zipSha256"])
        final = dict(common, status="MAINLINE_FAST_TEST_EXPORT_COMPLETE", stamp="20261215-114410",
                     package=package, nativeBuildId="c" * 64, compiledMarker=NATIVE_BUILD_PREFIX + "c" * 64)
        def stream(row):
            return BytesIO(json.dumps(row).encode())
        bound = bind_candidate_receipt(candidate, stream(receipt), stream(final))
        self.assertEqual(bound["state"], "VERIFIED_LOCAL_PACKAGE_MATCH")
        self.assertEqual(bound["candidate"], final["stamp"])
        for key, bad in (("snapshotSha256", "f"*64), ("compiledMarker", None), ("stamp", 123),
                         ("buildId", "a"*64), ("nativeBuildId", "a"*64), ("deployed", True),
                         ("package", package | dict(bytes=True)), ("package", package | dict(sha256="f"*64))):
            with self.subTest(key=key), self.assertRaises(ValueError):
                bind_candidate_receipt(candidate, stream(receipt), stream(final | {key: bad}))
        for key in ("nativeSha256", "sha256", "sourceTreeSha256", "packageBytes", "gitPublished"):
            with self.subTest(key=key), self.assertRaises(ValueError):
                bind_candidate_receipt(candidate, stream(receipt | {key: None}), stream(final))
        with self.assertRaises(ValueError):
            bind_candidate_receipt(candidate, stream(receipt))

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

    def test_final_no_sleep_veto_keeps_original_times_and_independent_calls(self):
        def veto(seq, **changes):
            detail = dict(generation=8, originalHumanIntent100ns=BASE,
                          originalWakeFileTime100ns=BASE + 10, apiCalled=False,
                          mandatoryEvidence=True, detailLogsRequired=False)
            return row(seq, "sleep-request-no-sleep-accounting-veto", detail | changes)

        result = self.run_audit(veto(1), route(2), veto(3), row(3, "conflict", {}),
                                veto(4, apiCalled=0), veto(5, originalWakeFileTime100ns=BASE - 1),
                                veto(6, detailLogsRequired=True), veto(0),
                                dict(veto(7), writerProcessCreation100ns=str(BASE + 1)), previous=[veto(1)])
        summary = result["finalNoSleepAccountingVetoDiagnostics"]
        self.assertEqual((summary["recorded"], summary["invalidRows"], summary["otherWriterRows"],
                          summary["conflictingSequences"]), (1, 4, 1, 1))
        receipt, = summary["recent"]
        self.assertEqual(receipt["originalHumanIntent100ns"], str(BASE))
        self.assertEqual(receipt["originalWakeFileTime100ns"], str(BASE + 10))
        self.assertEqual(result["counts"]["calls"], 1)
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
        self.assertEqual(matched["confirmedBatchElapsedMs"], 300)
        self.assertEqual(matched["earlierMatchingAcceptedAttempts"], [])
        self.assertFalse(any(result["claims"].values()))

    def test_game_pause_basis_distinguishes_new_suspend_from_reused_lease(self):
        pause, attempt, confirm = self.game_rows()
        cases = (
            ({"existingLeaseReused": False, "ntApiAccepted": True}, "new-suspend-api-accepted"),
            ({"existingLeaseReused": True, "ntApiAccepted": False}, "reused-existing-lease"),
            ({"ntApiAccepted": True}, "pause-reported-basis-unconfirmed"),
            ({"existingLeaseReused": False}, "pause-reported-basis-unconfirmed"),
        )
        for details, expected in cases:
            with self.subTest(details=details):
                result = self.run_audit(pause | {"details": pause["details"] | details}, attempt, confirm)
                chain, = result["gameRecoveryDiagnostics"]["recent"]
                self.assertEqual(chain["pauseBasis"], expected)
        result = self.run_audit(attempt, confirm)
        chain, = result["gameRecoveryDiagnostics"]["recent"]
        self.assertEqual(chain["pauseBasis"], "no-verified-pause-receipt")

    def test_game_pause_thread_snapshot_requires_current_context_and_identity(self):
        pause, attempt, confirm = self.game_rows()
        snapshot = dict(attempted=True, known=True, identityMatches=True, contextMatches=True,
                        snapshotKnown=True, snapshotAllSuspended=True, threads=74, suspendedThreads=74,
                        allSuspended=True)
        for overrides, expected in (
            ({}, {"threads": 74, "suspendedThreads": 74, "allSuspended": True}),
            ({"suspendedThreads": 73, "allSuspended": False, "snapshotAllSuspended": False},
             {"threads": 74, "suspendedThreads": 73, "allSuspended": False}),
            ({"contextMatches": False, "known": False}, None),
            ({"identityMatches": False}, None),
            ({"suspendedThreads": 75}, None),
            ({"allSuspended": False}, None),
        ):
            with self.subTest(overrides=overrides):
                paused = pause | {"details": pause["details"] | {"threadVerification": snapshot | overrides}}
                result = self.run_audit(paused, attempt, confirm)
                chain, = result["gameRecoveryDiagnostics"]["recent"]
                self.assertEqual(chain["pauseThreadVerification"], expected)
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

    def test_resume_classification_does_not_count_as_game_recovery(self):
        event = "resume-classification-complete"
        detail = dict(generation=8, gameReadyOnly=True, confirmedUserWake=False, powerActionDispatched=False)
        report = self.run_audit(
            row(1, event, detail), row(2, event, detail | {"gameReadyOnly": False}),
            row(3, event, {"generation": 8}), row(4, event, detail | {"confirmedUserWake": True}),
            row(5, event, detail | {"gameReadyOnly": 1}), row(6, event, detail),
            row(6, "other", {}), row(0, event, detail), row(7, event, detail, birth=BASE + 1),
        )["gameRecoveryDiagnostics"]
        classification = report["resumeClassification"]
        self.assertEqual(classification["modeCounts"], {"ready-only": 1, "not-ready-only": 1, "legacy-unknown": 1})
        self.assertEqual([classification[k] for k in ("invalidRows", "conflictingSequences", "unsequencedRows", "otherWriterRows")],
                         [2, 1, 1, 1])
        self.assertEqual([r["fact"]["writerSequence"] for r in classification["recent"]], [1, 2, 3])
        self.assertEqual(sum(report["batchTerminals"]["basisCounts"].values()), 0)

    def test_game_recovery_empty_queue_distinguished_from_targets_and_terminals(self):
        event = "sleep-game-recovery-queued"
        def queue(seq, generation=9, **changes):
            return dict(row(seq, event, dict(generation=generation, targets=0, inheritedSleepTargets=0) | changes),
                        writerPowerGeneration=generation)
        empty = queue(13)
        targets = queue(14, generation=10, targets=2, inheritedSleepTargets=1)
        result = self.run_audit(empty, targets, queue(15, targets=False), queue(16, inheritedSleepTargets=1),
                                queue(17) | {"writerPowerGeneration": 10}, queue(0),
                                queue(18) | {"writerPid": 21}, queue(19), row(19, "different", {}),
                                previous=[empty])["gameRecoveryDiagnostics"]
        batch = result["batchQueues"]
        self.assertEqual(batch["targetCounts"], {"empty": 1, "withTargets": 1})
        self.assertEqual([(x["generation"], x["targets"]) for x in batch["recent"]], [(9, 0), (10, 2)])
        self.assertEqual(batch["invalidRows"], 3)
        self.assertEqual(batch["conflictingSequences"], 1)
        self.assertEqual(batch["unsequencedRows"], 1)
        self.assertEqual(batch["otherWriterRows"], 1)
        self.assertEqual(result["batchTerminals"]["recent"], [])

    def test_game_batch_terminal_keeps_exhaustion_separate_from_exact_target_confirmation(self):
        pause, attempt, confirm = self.game_rows()
        done = dict(generation=9, attempt=2, elapsedMs=300, final=False, basis="all-targets-done",
                    confirmedThisAttempt=1, pendingTargets=0, retainedTargets=0, healthVerified=False)
        exhausted = dict(done, generation=10, attempt=4, elapsedMs=8000, final=True,
                         basis="attempt-window-exhausted", confirmedThisAttempt=0, pendingTargets=2, retainedTargets=2)
        result = self.run_audit(pause, attempt, confirm, row(33, "sleep-game-recovery-complete", done),
                                row(34, "sleep-game-recovery-complete", exhausted))
        game = result["gameRecoveryDiagnostics"]
        self.assertEqual(game["correlatedSleepLeaseConfirmations"], 1)
        batch = game["batchTerminals"]
        self.assertEqual(batch["basisCounts"], {"all-targets-done": 1, "attempt-window-exhausted": 1})
        self.assertEqual([item["pendingTargets"] for item in batch["recent"]], [0, 2])
        self.assertEqual([item["fact"]["writerSequence"] for item in batch["recent"]], [33, 34])
        self.assertFalse(any(result["claims"].values()))

    def test_game_batch_terminals_reject_inconsistent_and_conflicting_receipts(self):
        done = dict(generation=9, attempt=2, elapsedMs=0, final=False, basis="all-targets-done",
                    confirmedThisAttempt=0, pendingTargets=0, retainedTargets=0, healthVerified=False)
        event = "sleep-game-recovery-complete"
        variants = ({"retainedTargets": 1}, {"pendingTargets": 1}, {"healthVerified": True},
                    {"confirmedThisAttempt": False}, {"basis": "attempt-window-exhausted"},
                    {"basis": "attempt-window-exhausted", "pendingTargets": 1, "retainedTargets": 1})
        invalid = [row(i, event, done | delta) for i, delta in enumerate(variants, 1)]
        other = row(20, event, done) | {"writerPid": 9999}
        conflict = row(21, event, done)
        batch = self.run_audit(*invalid, other, conflict, row(21, "different-event", {}),
                               row(0, event, done))["gameRecoveryDiagnostics"]["batchTerminals"]
        self.assertEqual(batch["invalidRows"], len(variants))
        self.assertEqual(batch["conflictingSequences"], 1)
        self.assertEqual(batch["otherWriterRows"], 1)
        self.assertEqual(batch["unsequencedRows"], 1)
        self.assertEqual(batch["recent"], [])

    def test_game_wake_supersession_is_stage_local_and_same_writer(self):
        event = "sleep-game-recovery-wake-superseded"
        detail = dict(generation=9, stage="batch-admission", wakeQueuedFileTime100ns=BASE + 2,
                      laterQualified506FileTime100ns=BASE + 3)
        variants = ({"stage": "unknown"}, {"generation": True}, {"generation": (1 << 64) - 1},
                    {"wakeQueuedFileTime100ns": BASE - 1}, {"laterQualified506FileTime100ns": BASE + 2},
                    {"laterQualified506FileTime100ns": str(BASE + 3)},
                    {"wakeOriginal507FileTime100ns": BASE + 3, "laterQualified506FileTime100ns": BASE + 4},
                    {"wakeOriginal507FileTime100ns": None}, {"wakeOriginal507FileTime100ns": BASE - 1})
        invalid = [row(i, event, detail | delta) for i, delta in enumerate(variants, 10)]
        first = row(1, event, detail)
        result = self.run_audit(first, row(2, event, detail | {"stage": "batch-dispatch",
                                "wakeOriginal507FileTime100ns": BASE + 1, "wakeQueuedFileTime100ns": BASE + 4}),
                                *invalid, row(30, event, detail, birth=BASE + 1),
                                row(31, event, detail), row(31, "different-event", {}),
                                row(0, event, detail), previous=(first,))
        game = result["gameRecoveryDiagnostics"]
        report = game["wakeSupersessions"]
        self.assertEqual(report["recorded"], 2)
        self.assertEqual(report["stageCounts"], {"batch-admission": 1, "batch-dispatch": 1})
        self.assertEqual(report["invalidRows"], len(variants))
        self.assertEqual(report["otherWriterRows"], 1)
        self.assertEqual(report["conflictingSequences"], 1)
        self.assertEqual(report["unsequencedRows"], 1)
        self.assertEqual([item["fact"]["writerSequence"] for item in report["recent"]], [1, 2])
        self.assertEqual(report["recent"][0]["laterQualified506FileTime100ns"], str(BASE + 3))
        self.assertIsNone(report["recent"][0]["wakeOriginal507FileTime100ns"])
        self.assertEqual(report["recent"][1]["comparisonFileTime100ns"], str(BASE + 1))
        self.assertEqual(report["recent"][1]["wakeQueuedFileTime100ns"], str(BASE + 4))
        self.assertEqual(game["correlatedSleepLeaseConfirmations"], 0)
        self.assertFalse(any(result["claims"].values()))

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

    def test_game_confirmation_cannot_borrow_another_sleep_owner(self):
        pause, attempt, confirm = self.game_rows()
        for owner, expected in ((8, 1), (7, 0), (None, 0), (True, 0)):
            with self.subTest(owner=owner):
                observed = confirm | {"details": confirm["details"] | {"sleepOwnerGeneration": owner}}
                report = self.run_audit(pause, attempt, observed)["gameRecoveryDiagnostics"]
                self.assertEqual(report["correlatedSleepLeaseConfirmations"], expected)
        future_owner = attempt | {"details": attempt["details"] | {"sleepOwnerGeneration": 10}}
        report = self.run_audit(pause, future_owner, confirm)["gameRecoveryDiagnostics"]
        self.assertEqual(report["correlatedSleepLeaseConfirmations"], 0)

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

    def test_game_delayed_confirmation_shows_only_consistent_earlier_batch_timing(self):
        pause, attempt, confirm = self.game_rows()
        earlier = attempt["details"] | dict(attempt=1, elapsedMs=15, threadStateKnown=False)
        attempt["details"].update(apiAccepted=False, confirmationOnly=True)
        confirm["details"]["basis"] = "prior-action-zero-suspend-counts"
        record = row(29, "sleep-game-recovery-attempt", earlier)
        key = "earlierMatchingAcceptedAttempts"
        def read(*prior):
            return self.run_audit(pause, *prior, attempt, confirm)["gameRecoveryDiagnostics"]["recent"][0]
        self.assertEqual(read()["confirmedBatchElapsedMs"], 300)
        self.assertEqual(read()[key], [])
        observed = read(record | {"writerSequence": 28}, record)
        self.assertEqual(observed[key], [])  # Duplicate ordinal is ambiguous.
        # The original pause must precede the candidate acceptance when it is present.
        self.assertEqual(read(record)[key], [])
        pause["writerSequence"] = 27
        accepted, = read(record)[key]
        self.assertEqual((accepted["attempt"], accepted["batchElapsedMs"], accepted["receipt"]["writerSequence"]), (1, 15, 29))
        for change in (dict(generation=10), dict(pid=56), dict(processCreated=str(BASE + 99)),
                       dict(sleepOwnerGeneration=7), dict(elapsedMs=301), dict(final=True), dict(ready=False)):
            with self.subTest(change=change):
                self.assertEqual(read(record | {"details": earlier | change})[key], [])
        self.assertEqual(read(record | {"writerPid": 21})[key], [])

    def test_timeout_deadline_blocks_separate_legacy_and_current_writer(self):
        details = dict(originalHumanIntent100ns=BASE, mandatoryEvidence=True, powerActionAuthorized=False,
                       newerOriginalEntry=True, originalEntryHadSleep=True, systemWakeAfterIntent=False,
                       hardVeto="new-native-suspend")

        def blocked(seq, **changes):
            return row(seq, "sleep-timeout-deadline-blocked", details | changes)

        legacy = blocked(1) | dict(writerProcessCreation100ns=str(BASE - 1))
        historical_conflict = blocked(2) | dict(writerProcessCreation100ns=str(BASE - 1))
        result = self.run_audit(
            blocked(1, buttonActionAtDeadline=None), blocked(2, buttonActionAtDeadline="hibernate",
                                                            observedAt100ns=BASE + 2399990000, elapsedMs=239999),
            blocked(3, buttonActionAtDeadline="invalid"), blocked(4, powerActionAuthorized=0),
            blocked(5, originalEntryHadSleep=1), blocked(6, originalHumanIntent100ns=BASE - 1),
            blocked(7), row(7, "unrelated", {}), blocked(0), blocked(8) | {"writerPid": None},
            blocked(9, observedAt100ns=BASE, elapsedMs=1), blocked(10, elapsedMs=0),
            blocked(11, observedAt100ns=BASE - 1, elapsedMs=None),
            legacy, historical_conflict, historical_conflict | {"event": "unrelated"},
            previous=(legacy, blocked(1, buttonActionAtDeadline=None)))
        report = result["timeoutDeadlineBlockDiagnostics"]
        self.assertEqual([report[key] for key in ("recorded", "invalidRows", "conflictingSequences", "unboundWriterRows")],
                         [3, 7, 1, 1])
        self.assertEqual([item["buttonActionEvidence"] for item in report["recent"]],
                         ["not-read", "recorded", "not-recorded"])
        self.assertEqual(report["recent"][1]["buttonActionAtDeadline"], "hibernate")
        self.assertEqual(report["recent"][1]["elapsedMs"], 239999)
        self.assertEqual(report["recent"][2]["timingEvidence"], "clock-precedes-intent")
        history, = report["historicalWriters"]
        self.assertEqual((history["writerPid"], history["writerProcessCreation100ns"]), (20, str(BASE - 1)))
        self.assertEqual((history["recorded"], history["conflictingSequences"]), (1, 1))
        self.assertEqual(history["recent"][0]["buttonActionEvidence"], "not-recorded")
        self.assertEqual(history["recent"][0]["timingEvidence"], "not-recorded")
        self.assertEqual(result["counts"]["calls"], 0)
        self.assertFalse(result["claims"]["absenceOfCallsProven"])

    def test_timeout_deadline_button_action_retains_legacy_and_exact_reasons(self):
        actions = ("unknown-or-non-sleep", "unknown", "button-policy-unconfirmed", "button-action-not-sleep")
        result = self.run_audit(*(row(seq, "sleep-timeout-deadline-blocked", dict(
            originalHumanIntent100ns=BASE, mandatoryEvidence=True, powerActionAuthorized=False,
            newerOriginalEntry=False, originalEntryHadSleep=False, systemWakeAfterIntent=False,
            hardVeto=None, buttonActionAtDeadline=action)) for seq, action in enumerate(actions, 1)))
        report = result["timeoutDeadlineBlockDiagnostics"]
        self.assertEqual((report["recorded"], report["invalidRows"]), (4, 0))
        self.assertEqual([item["buttonActionAtDeadline"] for item in report["recent"]], list(actions))
        self.assertEqual(result["counts"]["calls"], 0)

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
                         "classified-wake-or-windows-success": 1, "early-timer-veto": 0,
                         "final-handoff-veto": 1, "other": 1})
        self.assertEqual([x["fact"]["writerSequence"] for x in report["recent"]], [2, 3, 4, 5, 6])
        self.assertEqual(report["recent"][0]["originalHumanIntent100ns"], str(BASE))
        self.assertNotIn("windowsCallSerial", report["recent"][3])
        self.assertEqual(result["counts"]["calls"], 1)
        self.assertFalse(result["claims"]["absenceOfCallsProven"])

    def test_timeout_stop_retains_qualified_optional_witnesses(self):
        evidence = dict(originGeneration=7, currentGeneration=8,
                        buttonWake100ns=BASE + 1, systemCompletion100ns=None)
        def stop(sequence, payload):
            return row(sequence, "sleep-timeout-stopped", dict(
                reason="early-timer-intent-veto", originalHumanIntent100ns=BASE,
                mandatoryEvidence=True, detailLogsRequired=False, retirementEvidence=payload))
        report = self.run_audit(stop(1, evidence), stop(2, evidence | {"buttonWake100ns": BASE - 1}),
                                stop(3, evidence | {"originGeneration": True}))["timeoutStopDiagnostics"]
        self.assertEqual(report["reasonGroups"]["early-timer-veto"], 3)
        good, older_wake, invalid_generation = report["recent"]
        self.assertEqual(good["retirementEvidence"], evidence | {"buttonWake100ns": str(BASE + 1)})
        self.assertNotIn("retirementEvidence", older_wake)
        self.assertNotIn("retirementEvidence", invalid_generation)

    def test_handoff_stop_retains_only_known_veto_evidence(self):
        def stop(sequence, reason, veto):
            return row(sequence, "sleep-timeout-stopped", dict(
                reason=reason, handoffVetoAtStop=veto, originalHumanIntent100ns=BASE,
                mandatoryEvidence=True, detailLogsRequired=False))
        report = self.run_audit(stop(1, "final-deadline-veto", "manual-wake"),
                                stop(2, "final-deadline-veto", "unrecognized"),
                                stop(3, "early-timer-intent-veto", "manual-wake"))
        known, unknown, other_stage = report["timeoutStopDiagnostics"]["recent"]
        self.assertEqual(known["handoffVetoAtStop"], "manual-wake")
        self.assertNotIn("handoffVetoAtStop", unknown)
        self.assertNotIn("handoffVetoAtStop", other_stage)

    def test_timeout_stop_windows_pair_requires_unique_exact_button_entry_time(self):
        stamp = "2026-12-10T06:24:48.0882161Z"
        intent = field_audit.utc_100ns(stamp)
        pair = {"entry": {"reason": 1, "timeUtc": stamp}, "reportedFirstDripsEntryUs": "65189713"}
        unrelated = {"entry": {"reason": 12, "timeUtc": stamp}}
        records = {1: (dict(reason="power-button-wake", originalHumanIntent100ns=intent,
                            mandatoryEvidence=True, detailLogsRequired=False), {"writerSequence": 1})}
        for extra, count in ((unrelated, 1), (pair | {"windowsSleepStage": "unknown"}, 2)):
            index = field_audit.button_s0_pairs_by_entry_time({
                "modernStandbyPairs": [pair], "unclassifiedModernStandbyPairs": [extra]})
            report = field_audit.timeout_stop_diagnostics(records, set(), 0, intent - 1, index)
            self.assertEqual(report["recent"][0]["windowsS0ExactEntryTime"],
                             {"candidateCount": count, "pair": pair if count == 1 else None})
        report = field_audit.timeout_stop_diagnostics(records, set(), 0, intent - 1, {intent + 1: [pair]})
        self.assertEqual(report["recent"][0]["windowsS0ExactEntryTime"], {"candidateCount": 0, "pair": None})

    def test_historical_timeout_stops_keep_writer_birth_and_reject_disputed_slots(self):
        def stop(seq, birth, intent):
            return row(seq, "sleep-timeout-stopped", dict(
                reason="power-button-wake", originalHumanIntent100ns=intent,
                mandatoryEvidence=True, detailLogsRequired=False), birth=birth)

        earlier = stop(2, BASE - 10, BASE - 5)
        disputed = stop(3, BASE - 10, BASE - 4)
        same_pid_new_birth = stop(2, BASE + 10, BASE + 15)
        missing_writer = dict(earlier, writerProcessCreation100ns=None)
        report = self.run_audit(earlier, disputed, row(3, "other", {}, birth=BASE - 10),
                                same_pid_new_birth, stop(4, BASE + 10, BASE + 9), missing_writer,
                                previous=[earlier])["timeoutStopDiagnostics"]
        self.assertEqual((report["recorded"], report["unboundWriterRows"]), (0, 1))
        first, second = report["historicalWriters"]
        self.assertEqual((first["recorded"], first["conflictingSequences"]), (1, 1))
        self.assertEqual(first["recent"][0]["originalHumanIntent100ns"], str(BASE - 5))
        self.assertEqual(first["recent"][0]["fact"]["member"], "sleep-facts.log.previous")
        self.assertEqual((second["recorded"], second["invalidRows"]), (1, 1))
        self.assertEqual(second["recent"][0]["originalHumanIntent100ns"], str(BASE + 15))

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
                     eventFileTime100ns=BASE, windowGeneration=9, kernelExitReason=1, actionPermitted=False))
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
                 eventFileTime100ns=str(BASE), windowGeneration=9, kernelExitReason=1, actionPermitted=False)])
        for key in ("findings", "status", "claims", "idleDisplayExitDiagnostics", "sleepReceiptDiagnostics"):
            self.assertEqual(result[key], baseline[key])
        self.assertEqual(result["counts"]["calls"], baseline["counts"]["calls"])
        self.assertEqual(baseline["lateIdleDisplayExitDiagnostics"]["recorded"], 0)

    def test_late_idle_window_fields_are_an_optional_validated_pair(self):
        window = dict(reason="idle-display-506-before-window-delivery",
                      eventFileTime100ns=BASE, actionPermitted=False)
        controls = [dict(windowGeneration=8), dict(kernelExitReason=0),
                    dict(windowGeneration=True, kernelExitReason=0),
                    dict(windowGeneration=(1 << 64) - 1, kernelExitReason=0),
                    dict(windowGeneration=8, kernelExitReason=-1),
                    dict(windowGeneration=8, kernelExitReason=20),
                    dict(windowGeneration=8, kernelExitReason=1 << 31)]
        valid = dict(windowGeneration=8, kernelExitReason=0)
        rows = [row(i, "s0-wake-ignored", window | change)
                for i, change in enumerate([{}, valid, *controls], 3)]
        block = self.run_audit(*rows)["lateIdleDisplayExitDiagnostics"]
        self.assertEqual((block["recorded"], block["invalidRows"]), (2, len(controls)))
        self.assertNotIn("windowGeneration", block["recent"][0])
        self.assertEqual(block["recent"][1]["windowGeneration"], 8)
        self.assertEqual(block["recent"][1]["kernelExitReason"], 0)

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

    def test_equal_wake_and_retry_preflight_preserves_unordered_evidence(self):
        times = dict(intent=BASE + 100, pre=BASE + 900, returned=BASE + 902)
        for wake_seq, route_seq in ((2, 3), (3, 2)):
            with self.subTest(wake_seq=wake_seq):
                hit = self.run_audit(self.button_activity(), wake(wake_seq, BASE + 900),
                                     route(route_seq, **times), receipts=self.button_episode_availability())
                self.assertEqual(hit["status"], "NO_CONFLICT_ESTABLISHED")
                self.assertEqual(hit["findings"], [])
                tie, = hit["equalWakePreflightCorrelations"]
                self.assertEqual(tie["wake100ns"], tie["preflight100ns"])
                self.assertEqual(tie["wake"]["writerSequence"], wake_seq)
                episode, = hit["sameWriterS0PowerButtonReview"]["episodes"]
                follow = episode["observedAfterAcceptedWake"]
                self.assertEqual(follow["retryCallCorrelations"], [tie])
                self.assertFalse(follow["automaticResleepAttributionProven"])
        for kwargs in ({"generation": 9}, {"staged": True}, {"intent": BASE + 900}):
            with self.subTest(kwargs=kwargs):
                result = self.run_audit(wake(2, BASE + 900), route(3, **(times | kwargs)))
                self.assertEqual(result["equalWakePreflightCorrelations"], [])

    def test_wake_inside_retry_window_stays_separate_from_resleep_findings(self):
        times = dict(intent=BASE + 100, pre=BASE + 898, returned=BASE + 902)
        for wake_seq, route_seq in ((2, 3), (3, 2)):
            with self.subTest(wake_seq=wake_seq):
                result = self.run_audit(self.button_activity(), wake(wake_seq, BASE + 900),
                                        route(route_seq, **times), receipts=self.button_episode_availability())
                match, = result["wakeDuringRetryCallWindowCorrelations"]
                self.assertEqual(match["wake100ns"], str(BASE + 900))
                self.assertEqual(match["returned100ns"], str(BASE + 902))
                self.assertEqual(result["findings"], [])
                episode, = result["sameWriterS0PowerButtonReview"]["episodes"]
                follow = episode["observedAfterAcceptedWake"]
                self.assertEqual(follow["retryCallCorrelations"], [match])
                self.assertFalse(follow["automaticResleepAttributionProven"])
        for facts in ((wake(2, BASE + 902), route(3, **times)),
                      (wake(2, BASE + 900, generation=9), route(3, **times)),
                      (wake(2, BASE + 900), wake(4, BASE + 900), route(3, **times)),
                      (wake(2, BASE + 900), route(3, staged=True, **times))):
            with self.subTest(facts=facts):
                result = self.run_audit(*facts)
                self.assertEqual(result["wakeDuringRetryCallWindowCorrelations"], [])

    def test_sender_clock_orders_wake_only_with_valid_receipt(self):
        for stamp, relation in ((BASE+6, "before"), (BASE+5, "equal"), (BASE+4, "after"),
                                (BASE+2, None), (BASE+21, None), (True, None), (None, None)):
            with self.subTest(stamp=stamp):
                sender = route()
                sender["details"]["attempts"][0]["apiCall"]["beforeCallFileTime"] = stamp
                result = self.run_audit(wake(1, BASE+5), sender)
                match, = result["wakeDuringRetryCallWindowCorrelations"]
                self.assertEqual(match.get("wakeRelativeToBeforeCallSample"), relation)
                self.assertEqual(match.get("beforeCall100ns"), str(stamp) if relation else None)
                self.assertEqual(result["findings"], [])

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

    def test_retry_ownership_requires_matching_receipt(self):
        for owned, generation, dispatch, expected in (
                (True, 8, BASE + 2, True), (False, 8, BASE + 2, False),
                (True, 9, BASE + 2, None), (True, 8, BASE + 4, None),
                (1, 8, BASE + 2, None), (True, 8, 0, None)):
            with self.subTest(owned=owned, generation=generation, dispatch=dispatch):
                receipt = row(3, "sleep-retry-request", dict(
                    windowsCallOutcome="accepted-pending-confirmation", windowsCallSerial=1,
                    requestGeneration=generation, requestDispatchFileTime100ns=dispatch,
                    coordinatorStillOwnsAcceptedRetry=owned))
                recent = self.run_audit(route(), receipt)["retryWindowsCallDiagnostics"]["recent"]
                self.assertIs(recent[0]["coordinatorStillOwnsAcceptedRetry"], expected)
        missing = row(3, "sleep-retry-request", dict(
            windowsCallOutcome="accepted-pending-confirmation", windowsCallSerial=1,
            requestGeneration=8, requestDispatchFileTime100ns=BASE + 2,
            coordinatorStillOwnsAcceptedRetry=True))
        recent = self.run_audit(route(intent=None), missing)["retryWindowsCallDiagnostics"]["recent"]
        self.assertIsNone(recent[0]["coordinatorStillOwnsAcceptedRetry"])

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
        self.assertEqual(report["summaryRowsWithCallFields"], 6)
        self.assertEqual(report["summaryRowsWithoutCallFields"], 1)
        self.assertEqual(report["unverifiedReasons"], {
            "no-usable-route-receipt": 1, "route-receipt-disagrees-or-conflicts": 1,
        })
        repeated = self.run_audit(
            accepted, rejected, summary(4, "accepted-pending-confirmation", 1),
            summary(5, "accepted-pending-confirmation", 1), summary(6, "rejected", 2))
        repeated_report = repeated["retryWindowsCallDiagnostics"]
        self.assertEqual(repeated_report["outcomes"],
                         {"not-called": 0, "accepted-pending-confirmation": 0, "rejected": 1})
        self.assertEqual(repeated_report["unverifiedReasons"], {"multiple-summaries-claim-call-serial": 2})
        self.assertEqual([item["summary"]["writerSequence"] for item in repeated_report["recent"]], [6])
        self.assertEqual(repeated["counts"]["calls"], 2)
        empty = self.run_audit()["retryWindowsCallDiagnostics"]
        self.assertEqual(empty["summaryRowsWithCallFields"], 0)
        self.assertEqual(empty["outcomes"]["not-called"], 0)
        self.assertEqual([item["summary"]["writerSequence"] for item in report["recent"]], [4, 5, 6])
        self.assertEqual(report["recent"][2]["route"]["writerSequence"], 3)
        self.assertIsNone(report["recent"][1]["coordinatorStillOwnsAcceptedRetry"])
        self.assertEqual(result["counts"]["calls"], 2)
        self.assertFalse(result["claims"]["absenceOfCallsProven"])
        disputed = route(seq=12)
        conflict = self.run_audit(accepted, disputed, summary(13, "accepted-pending-confirmation", 1))
        self.assertEqual(conflict["retryWindowsCallDiagnostics"]["unverifiedRows"], 1)
        self.assertEqual(conflict["retryWindowsCallDiagnostics"]["unverifiedReasons"],
                         {"ambiguous-call-serial": 1})
        self.assertEqual(conflict["retryWindowsCallDiagnostics"]["recent"], [])

    def test_resleep_disabled_before_budget_requires_its_own_writer_and_reason(self):
        def cancellation(seq, **changes):
            detail = dict(kind="unexpected-wake", reason="unexpected-wake-setting-disabled-before-budget",
                          generation=8, requestPending=False, recoveryDeferredForEntry=True)
            return row(seq, "sleep-retry-canceled", detail | changes)

        receipt = cancellation(2)
        result = self.run_audit(
            route(1), receipt, cancellation(3), row(3, "conflict", {}), cancellation(4, requestPending=0),
            cancellation(5, kind="sleep-timeout"), cancellation(0), cancellation(6, generation=0),
            cancellation(7, reason="unexpected-wake-setting-disabled"),
            dict(cancellation(8), writerProcessCreation100ns=str(BASE + 1)), previous=[receipt])
        report = result["resleepDisabledBeforeBudgetDiagnostics"]
        self.assertEqual((report["recorded"], report["invalidRows"], report["otherWriterRows"],
                          report["conflictingSequences"]), (1, 4, 1, 1))
        actual, = report["recent"]
        self.assertEqual((actual["fact"]["writerSequence"], actual["generation"]), (2, 8))
        self.assertEqual(result["counts"]["calls"], 1)
        self.assertFalse(result["claims"]["absenceOfCallsProven"])

    def test_retry_summary_preserves_resleep_veto_only_for_its_own_unsent_request(self):
        def summary(seq, reason, **changes):
            details = dict(kind="unexpected-wake", windowsCallOutcome="not-called",
                           windowsCallSerial=None, finalResleepVeto=reason)
            return row(seq, "sleep-retry-request", details | changes)

        result = self.run_audit(
            route(1), summary(2, "automatic-resleep-disabled"), summary(3, "sleep-guard-disabled"),
            summary(4, "shutdown"), summary(5, "future-reason"), summary(6, "shutdown", kind="sleep-timeout"),
            summary(7, "shutdown", windowsCallOutcome="accepted-pending-confirmation", windowsCallSerial=1),
            summary(8, "shutdown"), row(8, "conflict", {}), summary(9, None))
        report = result["retryWindowsCallDiagnostics"]
        self.assertEqual(report["invalidRows"], 3)
        self.assertEqual(report["conflictingSequences"], 1)
        self.assertEqual([item.get("finalResleepVeto") for item in report["recent"]],
                         ["automatic-resleep-disabled", "sleep-guard-disabled", "shutdown", None])
        self.assertTrue(all(item["route"] is None and item["callSerial"] is None for item in report["recent"]))
        self.assertEqual(result["counts"]["calls"], 1)
        self.assertFalse(result["claims"]["absenceOfCallsProven"])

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

    def test_s3_completion_receipts_require_exact_writer_and_windows_pair(self):
        event = 'sleep-classic-completion-evidence'
        detail = dict(eventId=107, sleepMode='S3', callbackGeneration=8,
                      originalFileTime100ns=str(BASE + 2), admissionSource='original-readback',
                      powerActionAuthorized=False, userWakeProven=False,
                      mandatoryEvidence=True, detailLogsRequired=False)
        completion = dict(row(10, event, detail), writerPowerGeneration=8)

        def history(mode):
            payload = availability()[1]
            states = [('TargetState', mode), ('EffectiveState', mode)]
            payload['windowsKernelPowerHistory'] = dict(
                schemaVersion=1, channel='System', provider=PROVIDER, status='events-collected',
                queryExhausted=True, elapsedMs=500, events=[
                    {'xml': xml(42, 1, states, time=self.event_stamp(BASE + 1))},
                    {'xml': xml(107, 2, states, time=self.event_stamp(BASE + 2))},
                ])
            return [(AVAILABILITY, payload)]

        for mode, expected in ((None, 'NATIVE_RECEIPT_ONLY'), ('4', 'MATCHED_WINDOWS_S3_PAIR'),
                               ('5', 'WINDOWS_MODE_MISMATCH')):
            with self.subTest(mode=mode):
                review = self.run_audit(completion, previous=(completion,), receipts=history(mode) if mode else ())[
                    'sameWriterS3CompletionReview']
                self.assertEqual(review['outcomes'], {expected: 1})
                self.assertFalse(review['userWakeProven'])
                self.assertFalse(review['absenceOfCallsProven'])
                self.assertEqual(review['recent'][0]['receipt']['admissionSource'], 'original-readback')
        review = self.run_audit(completion, dict(completion, writerSequence=11), receipts=history('4'))[
            'sameWriterS3CompletionReview']
        self.assertEqual(review['outcomes'], {'AMBIGUOUS': 1})
        review = self.run_audit(completion, row(10, 'other', {}), row(0, event, detail),
                                row(11, event, detail | {'userWakeProven': True}),
                                row(12, event, detail, birth=BASE - 1), receipts=history('4'))[
            'sameWriterS3CompletionReview']
        self.assertEqual(review['outcomes'], {})
        self.assertEqual(review['conflictingSequences'], 1)
        self.assertEqual(review['invalidRows'], 2)
        self.assertEqual(review['otherWriterRows'], 1)
        for changed in (row(10, event, detail), dict(completion, writerPowerGeneration=9),
                        dict(completion, writerPowerGeneration='8'), dict(completion, writerPowerGeneration=True)):
            with self.subTest(writerGeneration=changed.get('writerPowerGeneration')):
                review = self.run_audit(changed, receipts=history('4'))['sameWriterS3CompletionReview']
                self.assertEqual(review['outcomes'], {})
                self.assertEqual(review['invalidRows'], 1)

    def test_s4_game_lease_return_binds_original_wake_and_game_identity(self):
        payload = availability()[1]
        states = [('TargetState', '5'), ('EffectiveState', '5')]
        payload['windowsKernelPowerHistory'] = dict(
            schemaVersion=1, channel='System', provider=PROVIDER, status='events-collected',
            queryExhausted=True, elapsedMs=500, events=[
                {'xml': xml(42, 1, states, time=self.event_stamp(BASE + 10))},
                {'xml': xml(107, 2, states, time=self.event_stamp(BASE + 20))},
            ])
        wake = dict(row(10, 's4-wake-message', dict(callbackGeneration=8, eventFileTime100ns=BASE + 20)),
                    writerPowerGeneration=8)
        pause = row(9, 'sleep-game-pause-receipt', dict(schemaVersion=1, generation=7,
                    pid=41, candidatePid=41, processCreated=str(BASE - 1), paused=True))
        detail = dict(generation=8, sleepOwnerGeneration=7, pid=41, processCreated=str(BASE - 1),
                      originalWakeFileTime100ns=str(BASE + 20), basis='zero-suspend-counts-and-marker-removed',
                      mandatoryEvidence=True, detailLogsRequired=False)
        returned = dict(row(11, 'sleep-game-s4-lease-returned', detail), writerPowerGeneration=8)

        def episode(*facts):
            review = self.run_audit(*facts, receipts=[(AVAILABILITY, payload)])['sameWriterS4ReadyReview']
            self.assertFalse(review['gameRecoveryProven'])
            self.assertFalse(review['inputRecoveryProven'])
            item, = review['episodes']
            self.assertNotEqual(item['state'], 'NATIVE_READY_RECORDED')
            return item['gameLeaseReturn']

        exact = episode(pause, wake, returned)
        self.assertEqual(exact['state'], 'NATIVE_LEASE_RETURN_RECORDED')
        self.assertEqual(exact['receipt']['writerSequence'], 11)
        self.assertEqual(exact['earlierExactPause']['writerSequence'], 9)
        for creation, state in ((BASE + 10, 'NATIVE_LEASE_RETURN_RECORDED'),
                                (BASE + 11, 'PROCESS_CREATED_AFTER_S4_ENTRY')):
            with self.subTest(creation=creation):
                changed = dict(returned, details=detail | {'processCreated': str(creation)})
                result = episode(wake, changed)
                self.assertEqual(result['state'], state)
                self.assertEqual(result['receipt']['writerSequence'], 11)
                self.assertNotIn('earlierExactPause', result)
        reused_pid = dict(pause, details=pause['details'] | {'processCreated': str(BASE - 2)})
        self.assertNotIn('earlierExactPause', episode(reused_pid, wake, returned))
        self.assertEqual(episode(wake, returned, dict(returned, writerSequence=12))['state'], 'AMBIGUOUS')
        for facts in ((returned,), (wake, dict(returned, writerSequence=9)),
                      (wake, dict(returned, writerProcessCreation100ns=str(BASE - 1))),
                      (wake, dict(returned, writerPowerGeneration=9)),
                      (wake, dict(returned, details=detail | {'originalWakeFileTime100ns': str(BASE + 19)})),
                      (wake, returned, row(11, 'unrelated', {}))):
            with self.subTest(facts=facts):
                self.assertEqual(episode(*facts)['state'], 'NOT_ESTABLISHED')

    def test_controller_episode_counts_keep_independent_writer_and_generation(self):
        counts = dict(empty=3, nonempty=2, unknown=1, emptyWhileYmccForeground=2, emptyWhileGameForeground=1)
        def sample(**changes):
            return dict(row(8, "sleep-recovery-automatic-result", dict(generation=7,
                        controllerObservationsV1=counts | changes)), writerPowerGeneration=7)
        def episodes(*items):
            return self.run_audit(*items)["controllerEpisodeDiagnostics"]
        old = dict(sample(), writerPid=21)
        result = episodes(sample(), old, old)
        self.assertEqual({r["writerPid"] for r in result}, {20, 21})
        self.assertEqual(len(result), 2)
        self.assertTrue(all(r["observations"] == counts and not r["gameInputProven"] for r in result))
        self.assertEqual(episodes(sample(), row(8, "conflict", {})), [])
        self.assertEqual(episodes(old, row(8, "conflict", {}, pid=21)), [])
        self.assertEqual(episodes(dict(sample(), writerPowerGeneration=8)), [])
        for invalid in (dict(empty=True), dict(nonempty=49), dict(unknown=-1), dict(emptyWhileGameForeground=2)):
            self.assertEqual(episodes(sample(**invalid)), [])

    def test_three_wakes_survive_rotation_and_pid_reuse(self):
        def episode(seq, gen, count, born=BASE):
            counts = dict(empty=count, nonempty=4-count, unknown=0,
                          emptyWhileYmccForeground=count, emptyWhileGameForeground=0)
            return dict(row(seq, "sleep-recovery-automatic-result", dict(
                generation=gen, controllerObservationsV1=counts), birth=born), writerPowerGeneration=gen)
        first, second, third = [episode(100+n, 7+n, n) for n in range(3)]
        previous_owner = episode(101, 8, 4, BASE-1)
        result = self.run_audit(second, third, previous=(previous_owner, first, second))
        rows = result["controllerEpisodeDiagnostics"]
        self.assertEqual(len(rows), 4)
        self.assertEqual({(r["writerProcessCreation100ns"], r["generation"]): r["observations"]["empty"]
                          for r in rows}, {(str(BASE), 7): 0, (str(BASE), 8): 1,
                                           (str(BASE), 9): 2, (str(BASE-1), 8): 4})
        disputed = self.run_audit(second, third, previous=(previous_owner, first, episode(101, 8, 3)))
        self.assertEqual({(r["writerProcessCreation100ns"], r["generation"])
                          for r in disputed["controllerEpisodeDiagnostics"]},
                         {(str(BASE), 7), (str(BASE), 9), (str(BASE-1), 8)})

    @staticmethod
    def display_edge(**window):
        return dict(pid=20, writerProcessCreation100ns=str(BASE), powerGeneration=8,
                    source="GUID_SESSION_DISPLAY_STATUS", event="display-idle-state", state=0, meaning="off",
                    actionScope="sensors-only", displaySensorWindowV1=dict(
                        clock="precise-utc", previousState=1, startFileTime100ns=str(BASE + 10),
                        returnFileTime100ns=str(BASE + 50),
                        generationBefore=8, generationAfter=8, boundaryBefore=6, boundaryAfter=7) | window)

    def test_display_sensor_timing_matches_exact_boundary_not_nearest_time(self):
        event = self.display_edge()
        old = dict(event)
        old.pop("displaySensorWindowV1")
        result = self.run_audit(
            dict(broadcast(11, receipt=6, time=BASE + 11), writerPowerGeneration=8),
            dict(broadcast(12, receipt=7, time=BASE + 49), writerPowerGeneration=8),
            receipts=[("native-lifecycle.log", [old, event, self.display_edge(boundaryBefore=7),
                                                dict(event, source="notification-registration")])])
        block = result["sameWriterDisplaySensorTiming"]
        self.assertEqual(block["counts"], {"off": 2, "boundaryAdvanced": 1, "noTiming": 1})
        first, stable = block["recent"]
        self.assertEqual((first["line"], first["wall100ns"]), (2, "40"))
        self.assertEqual(first["lastBoundaryReceipt"], dict(writerSequence=12, writerGeneration=8, code=4,
                         source="callback", fileTime100ns=str(BASE + 49), relativeToStart100ns="39",
                         timestampPosition="within-or-equal"))
        self.assertNotIn("lastBoundaryReceipt", stable)
        self.assertEqual(result["status"], self.run_audit()["status"])

    def test_display_sensor_timing_excludes_ambiguous_or_unbound_receipts(self):
        good = dict(broadcast(11, time=BASE + 9), writerPowerGeneration=8)
        def report(*facts):
            return self.run_audit(*facts, receipts=[("native-lifecycle.log", self.display_edge())])[
                "sameWriterDisplaySensorTiming"]
        for facts in [(), (good, dict(good, writerSequence=12)), (good, row(11, "other", {})),
                      (dict(good, writerPid=21),), (dict(good, writerPowerGeneration=9),),
                      (dict(good, writerProcessCreation100ns=str(BASE - 1)),),
                      (dict(broadcast(11, source="??"), writerPowerGeneration=8),),
                      (dict(broadcast(11, time=BASE - 1), writerPowerGeneration=8),),
                      (dict(broadcast(11, code=7), writerPowerGeneration=8),)]:
            block = report(*facts)
            self.assertEqual(block["counts"]["unresolvedBoundary"], 1)
            self.assertNotIn("lastBoundaryReceipt", block["recent"][0])
        self.assertEqual(report(good)["recent"][0]["lastBoundaryReceipt"]["relativeToStart100ns"], "-1")
        after = report(dict(broadcast(11, time=BASE + 51, source="window", code=0), writerPowerGeneration=8))
        self.assertEqual(after["recent"][0]["lastBoundaryReceipt"]["timestampPosition"], "after")
        self.assertEqual(after["recent"][0]["lastBoundaryReceipt"]["code"], 0)

    def test_display_sensor_timing_limits_and_invalid_fields(self):
        edge = self.display_edge
        bad = [edge(clock="unknown"), edge(previousState=True), edge(previousState=0), edge(generationAfter=9),
               edge(startFileTime100ns=str(BASE - 1)), edge(returnFileTime100ns=str(BASE + 9)),
               edge(boundaryBefore=8), edge(boundaryAfter=2**64), edge(boundaryAfter=2**64 - 1),
               edge(boundaryBefore=False), dict(edge(), state=True), dict(edge(), meaning="on"),
               dict(edge(), displaySensorWindowV1=None), dict(edge(), actionScope="other")]
        newer = dict(edge(previousState=-1, generationBefore=7, boundaryBefore=0, boundaryAfter=0),
                     state=2, meaning="dim")
        stable = dict(edge(previousState=0, boundaryBefore=7), state=1, meaning="on")
        logs = bad + [dict(stable, pid=1), dict(stable, writerProcessCreation100ns=str(BASE + 1)),
                      newer] + [stable] * 37
        b = self.run_audit(receipts=[("native-lifecycle.log", logs)])["sameWriterDisplaySensorTiming"]
        self.assertEqual(b["counts"], {"invalid": len(bad), "otherOrUnknownWriter": 2, "dim": 1,
                                       "initialPublication": 1, "generationChanged": 1, "on": 37})
        self.assertEqual([v["line"] for v in b["recent"]], list(range(len(logs) - 31, len(logs) + 1)))
        self.assertEqual(self.run_audit()["sameWriterDisplaySensorTiming"]["recent"], [])

    def test_s0_ingress_separates_delivery_parse_and_original_readback(self):
        def ingress(seq, event_id, source, **changes):
            detail = dict(eventId=event_id, reason=1, callbackGeneration=8, consumerSource=source,
                          originalFileTime100ns=str(BASE + 1), consumerEnteredFileTime100ns=str(BASE + 10020001),
                          parsedFileTime100ns=str(BASE + 10020123))
            return dict(row(seq, "kernel-power", detail | changes), writerPowerGeneration=8)
        live = ingress(3, 506, "live-subscription")
        readback = ingress(4, 507, "original-readback", reason=7)
        legacy = dict(row(2, "kernel-power", dict(eventId=506, reason=1)), writerPowerGeneration=8)
        result = self.run_audit(live, readback, ingress(5, 107, "live-subscription"),
                                dict(live, writerPid=91), previous=(legacy, live))
        block = result["sameWriterS0IngressTiming"]
        self.assertEqual(block["counts"], {"live-subscription": 1, "original-readback": 1, "noIngressFields": 1})
        first, second = block["recent"]
        self.assertEqual((first["eventId"], first["writerSequence"], first["consumerSource"]), (506, 3, "live-subscription"))
        self.assertEqual((first["eventToConsumer100ns"], first["consumerToParsed100ns"]), ("10020000", "122"))
        self.assertEqual((second["eventId"], second["reason"], second["consumerSource"]), (507, 7, "original-readback"))
        self.assertEqual(result["status"], self.run_audit(legacy)["status"])

    def test_s0_ingress_rejects_unbound_or_unordered_and_retains_latest_32(self):
        def fact(seq, **changes):
            detail = dict(eventId=507, reason=7, originalFileTime100ns=str(BASE + 1),
                          consumerEnteredFileTime100ns=str(BASE + 2), parsedFileTime100ns=str(BASE + 2),
                          callbackGeneration=8, consumerSource="live-subscription")
            return dict(row(seq, "kernel-power", detail | changes), writerPowerGeneration=8)
        bad = [fact(1, originalFileTime100ns=str(BASE - 1)), fact(2, consumerEnteredFileTime100ns=str(BASE)),
               fact(3, parsedFileTime100ns=str(BASE + 1)), fact(4, consumerSource="unknown"),
               fact(5, parsedFileTime100ns=None), fact(6, consumerEnteredFileTime100ns=True),
               fact(7, parsedFileTime100ns=str(2**64)), fact(8, reason=False), fact(9, callbackGeneration=9),
               fact(10), row(10, "unrelated", {}), dict(fact(11), writerProcessCreation100ns=str(BASE + 1)),
               fact(0), fact(2**64 - 1)]
        block = self.run_audit(*bad)["sameWriterS0IngressTiming"]
        self.assertEqual(block["counts"], {"conflictingSequence": 1, "invalidOrUnordered": 8, "generationMismatch": 1})
        self.assertEqual(block["recent"], [])
        block = self.run_audit(*(fact(i) for i in range(40, 0, -1)))["sameWriterS0IngressTiming"]
        self.assertEqual(block["counts"], {"live-subscription": 40})
        self.assertEqual([x["writerSequence"] for x in block["recent"]], list(range(9, 41)))
        self.assertEqual(block["recent"][0]["consumerToParsed100ns"], "0")

    def test_s4_tail_requires_matching_control_and_residency(self):
        def fact(seq, event, **detail):
            return dict(row(seq, event, detail), writerPowerGeneration=8)
        stamp = "2026-12-15 22:08:05.626"
        facts = [
            fact(1, "s4-wake-message", callbackGeneration=8, eventFileTime100ns=BASE+1, sleepRetryActive=False),
            fact(2, "shared-ready-gate-committed", generation=8, originalWakeFileTime100ns=BASE+1,
                 readyReceiptOrigin="kernel-s4-107", fanOnly=False, source="native.resume-ready", mandatoryEvidence=True),
            fact(3, "kernel-power-506", originalFileTime100ns=str(BASE+2), bootId=1,
                 scenarioInstanceIdV2=17, reason=20, entryAdmission="control-suspend"),
            fact(4, "kernel-power", eventId=506, callbackGeneration=8, originalFileTime100ns=str(BASE+2), reason=20),
            fact(5, "kernel-power", eventId=507, callbackGeneration=8, originalFileTime100ns=str(BASE+3),
                 fileTime=stamp, reason=1, continuingTransition=False, residencyParsed=True),
            fact(6, "s0-low-power-residency", generation=8, fileTime=stamp,
                 raw=dict(BootId="1", ScenarioInstanceIdV2="17", SleepDurationInUs="0",
                          DurationInUs="170274", IsCsSessionInProgressOnExit="false"))]
        def review(rows):
            return self.run_audit(*rows)["postS4NoSleepPairs"]
        self.assertEqual(review(facts)[0]["scenarioInstanceIdV2"], "17")
        for i, change in [(1, dict(fanOnly=True)), (2, dict(bootId=2)), (2, dict(scenarioInstanceIdV2=None)),
                          (2, dict(entryAdmission="display-only")), (3, dict(originalFileTime100ns=str(BASE+1))),
                          (4, dict(continuingTransition=True)), (5, dict(fileTime="unrelated")),
                          (5, dict(raw=dict(facts[5]["details"]["raw"], SleepDurationInUs="1")))]:
            altered = facts.copy()
            altered[i] = dict(facts[i], details=facts[i]["details"] | change)
            self.assertEqual(review(altered), [])
        for change in (dict(writerPid=21), dict(writerPowerGeneration=9), dict(writerProcessCreation100ns=str(BASE-1))):
            self.assertEqual(review(facts[:2]+[dict(facts[2], **change)]+facts[3:]), [])
        self.assertEqual(review(facts+[fact(3, "conflict")]), [])
        self.assertEqual(review(facts+[dict(facts[5], writerSequence=7)]), [])
        later = fact(7, "kernel-power-506", entryAdmission="display-only", reason=12)
        self.assertEqual(review(facts+[later]), review(facts))
        self.assertEqual(review(facts[:-1]+[later, dict(facts[5], writerSequence=8)]), [])

    def test_s4_ready_requires_original_wake_and_same_writer_generation(self):
        payload = availability()[1]
        states = [('TargetState', '5'), ('EffectiveState', '5')]
        payload['windowsKernelPowerHistory'] = dict(
            schemaVersion=1, channel='System', provider=PROVIDER, status='events-collected',
            queryExhausted=True, elapsedMs=500, events=[
                {'xml': xml(42, 1, states, time=self.event_stamp(BASE + 1))},
                {'xml': xml(107, 2, states, time=self.event_stamp(BASE + 2))},
            ])
        wake = dict(row(10, 's4-wake-message', dict(callbackGeneration=8, eventFileTime100ns=BASE + 2)),
                    writerPowerGeneration=8)
        commit = dict(row(11, 'shared-ready-gate-committed', dict(
            originalWakeFileTime100ns=BASE + 2, generation=8, fanOnly=False, mandatoryEvidence=True,
            source='native.resume-ready', readyTicket=1, sleepBoundarySequence=2)), writerPowerGeneration=8)
        for facts, expected in (
            ((wake, commit), 'NATIVE_READY_RECORDED'),
            ((commit,), 'WAKE_NOT_ESTABLISHED'),
            ((wake, dict(commit, writerPid=21)), 'READY_NOT_ESTABLISHED'),
            ((wake, dict(commit, writerProcessCreation100ns=str(BASE - 1))), 'READY_NOT_ESTABLISHED'),
            ((wake, dict(commit, writerPowerGeneration=9)), 'READY_NOT_ESTABLISHED'),
            ((wake, dict(commit, writerSequence=9)), 'READY_NOT_ESTABLISHED'),
            ((wake, commit, row(11, 'unrelated-fact', {})), 'READY_NOT_ESTABLISHED'),
            ((wake, commit, dict(commit, writerSequence=12)), 'AMBIGUOUS_READY'),
            ((wake, dict(wake, writerSequence=12), commit), 'AMBIGUOUS_WAKE'),
            ((wake, dict(commit, details=commit['details'] | {'fanOnly': True})), 'READY_NOT_ESTABLISHED'),
            ((wake, dict(commit, details=commit['details'] | {'originalWakeFileTime100ns': BASE + 3})),
             'READY_NOT_ESTABLISHED'),
        ):
            with self.subTest(expected=expected, facts=facts):
                result = self.run_audit(*facts, receipts=[(AVAILABILITY, payload)])['sameWriterS4ReadyReview']
                episode, = result['episodes']
                self.assertEqual(episode['state'], expected)
                self.assertFalse(result['gameRecoveryProven'])
                self.assertFalse(result['inputRecoveryProven'])
                if expected == 'NATIVE_READY_RECORDED':
                    self.assertEqual(episode['wakeFact']['writerSequence'], 10)
                    self.assertEqual(episode['readyFact']['writerSequence'], 11)

        timing_detail = dict(eventId=107, targetState=5, callbackGeneration=8,
                             originalFileTime100ns=str(BASE + 2), consumerEnteredFileTime100ns=str(BASE + 30),
                             parsedFileTime100ns=str(BASE + 45), consumerSource='live-subscription')
        timing = dict(row(8, 'kernel-power-107', timing_detail), writerPowerGeneration=8)

        ignored = dict(row(9, 's4-wake-ignored', dict(
            eventFileTime100ns=BASE + 2, callbackGeneration=8, generation=8,
            reason='newer-original-kernel-sleep-entry', mandatoryEvidence=True, detailLogsRequired=False,
            sleepReceiptSequence=28, sleepReceiptFileTime100ns=BASE + 3)), writerPowerGeneration=8)

        def review_rejection(*facts):
            report = self.run_audit(*facts, receipts=[(AVAILABILITY, payload)])
            episode, = report['sameWriterS4ReadyReview']['episodes']
            return episode

        episode = review_rejection(timing, ignored)
        self.assertEqual(episode['state'], 'WAKE_REJECTION_RECORDED')
        rejection, = episode['wakeRejections']
        self.assertEqual(rejection['reason'], 'newer-original-kernel-sleep-entry')
        self.assertEqual(rejection['receipt']['writerSequence'], 9)
        self.assertEqual(rejection['ingressReceipt']['writerSequence'], 8)
        self.assertEqual(rejection['sleepReceiptSequence'], 28)

        late_ingress = dict(timing, writerSequence=12)
        later_rejection = dict(ignored, writerSequence=13)
        for facts in ((timing, ignored, late_ingress, later_rejection),
                      (late_ingress, later_rejection, ignored, timing)):
            with self.subTest(ingress_order=facts):
                episode = review_rejection(*facts)
                self.assertEqual(episode['state'], 'WAKE_REJECTION_RECORDED')
                self.assertEqual([item['receipt']['writerSequence']
                                  for item in episode['wakeRejections']], [9])

        for facts in (
                (ignored,), (dict(timing, writerSequence=12), ignored),
                (timing, dict(ignored, writerPid=21)),
                (timing, dict(ignored, writerProcessCreation100ns=str(BASE - 1))),
                (timing, dict(ignored, writerPowerGeneration=9)),
                (timing, dict(ignored, details=ignored['details'] | {'callbackGeneration': 7})),
                (timing, dict(ignored, details=ignored['details'] | {'eventFileTime100ns': BASE + 3})),
                (timing, ignored, row(9, 'unrelated', {}))):
            with self.subTest(rejection_facts=facts):
                episode = review_rejection(*facts)
                self.assertEqual(episode['state'], 'WAKE_NOT_ESTABLISHED')
                self.assertEqual(episode.get('wakeRejections', []), [])

        retired = dict(ignored, writerPowerGeneration=9, details=ignored['details'] | {
            'generation': 9, 'reason': 'retired-native-generation'})
        episode = review_rejection(timing, retired)
        self.assertEqual(episode['state'], 'WAKE_REJECTION_RECORDED')
        self.assertEqual(episode['wakeRejections'][0]['generation'], 9)

        episode = review_rejection(timing, ignored, wake, commit, dict(ignored, writerSequence=13), ignored)
        self.assertEqual(episode['state'], 'NATIVE_READY_RECORDED')
        self.assertEqual([item['receipt']['writerSequence'] for item in episode['wakeRejections']], [9, 13])

        def consumer_timing(*facts):
            report = self.run_audit(*facts, wake, commit, receipts=[(AVAILABILITY, payload)])
            episode, = report['sameWriterS4ReadyReview']['episodes']
            self.assertEqual(episode['state'], 'NATIVE_READY_RECORDED')
            return episode['consumerTiming']

        for source in ('live-subscription', 'original-readback'):
            observed = dict(timing, details=timing_detail | {'consumerSource': source})
            self.assertEqual(consumer_timing(observed), dict(
                state='RECORDED', source=source, clock='utc-filetime-wall-clock', eventToConsumer100ns=28,
                consumerToParsed100ns=15, receipt=dict(member='sleep-facts.log', line=1, writerSequence=8)))
        rejected = [dict(timing, details={}), dict(timing, writerPid=21),
                    dict(timing, writerProcessCreation100ns=str(BASE - 1)),
                    dict(timing, writerPowerGeneration=9), dict(timing, writerSequence=12)]
        for key, value in (('callbackGeneration', 9), ('originalFileTime100ns', str(BASE + 3)),
                           ('consumerEnteredFileTime100ns', str(BASE + 1)),
                           ('parsedFileTime100ns', str(BASE + 29)), ('consumerSource', 'unknown')):
            rejected.append(dict(timing, details=timing_detail | {key: value}))
        for rejected_fact in rejected:
            with self.subTest(rejected_fact=rejected_fact):
                self.assertEqual(consumer_timing(rejected_fact), {'state': 'NOT_ESTABLISHED'})
        self.assertEqual(consumer_timing(timing, row(8, 'unrelated', {})), {'state': 'NOT_ESTABLISHED'})
        self.assertEqual(consumer_timing(timing, dict(timing, writerSequence=9)), {'state': 'AMBIGUOUS'})

        for value, expected in ((True, True), (False, False), (1, None), ('false', None), (None, None)):
            with self.subTest(retryActive=value):
                observed = dict(wake, details=wake['details'] | {'sleepRetryActive': value})
                report = self.run_audit(observed, commit, receipts=[(AVAILABILITY, payload)])
                episode, = report['sameWriterS4ReadyReview']['episodes']
                self.assertEqual(episode['state'], 'NATIVE_READY_RECORDED')
                self.assertIs(episode['retryActiveAtWakeMessage'], expected)


    def test_trailing_windows_entry_is_dated_without_counting_as_a_sleep_pair(self):
        identity = [('BootId', '1'), ('ScenarioInstanceIdV2', '2'), ('Reason', '12')]
        for timestamp, event_id, relation in (
                (BASE - 1, 506, 'before-creation'),
                (BASE, 506, 'at-or-after-creation'),
                (BASE + 1, 42, 'at-or-after-creation')):
            with self.subTest(timestamp=timestamp, event_id=event_id):
                payload = availability()[1]
                entry = xml(event_id, 1, identity, time=self.event_stamp(timestamp))
                payload['windowsKernelPowerHistory'] = dict(
                    schemaVersion=1, channel='System', provider=PROVIDER, status='events-collected',
                    queryExhausted=True, elapsedMs=500, events=[{'xml': entry}])
                report = self.run_audit(receipts=[(AVAILABILITY, payload)], with_candidate=True)
                summary = report['windowsPairCreationSummary']
                trailing = summary['trailingCapturedEntryWithoutExit']
                self.assertEqual(trailing['eventId'], event_id)
                self.assertEqual(trailing['recordId'], '1')
                self.assertEqual(trailing['xmlSha256'], hashlib.sha256(entry.encode()).hexdigest())
                self.assertEqual(trailing['exporterCreationRelation'], relation)
                self.assertEqual(summary['countsByMode'], {'S0': {}, 'S3': {}, 'S4': {}})
                self.assertEqual(report['candidateEpisodeScreening']['pairsStartingAtOrAfterCreationByMode'],
                                 {'S0': 0, 'S3': 0, 'S4': 0})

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
        self.assertIsNone(summary['trailingCapturedEntryWithoutExit'])
        self.assertEqual(summary['countsByMode'], {'S0': {'ends-before-creation': 1},
                         'S3': {'crosses-creation': 1}, 'S4': {'starts-at-or-after-creation': 1}})
        self.assertEqual(summary['s0CountsByReportedSleepStage'],
                         {'entered': {}, 'not-entered': {'ends-before-creation': 1}})
        review = summary['classicRecordReview']
        self.assertRegex(review['eventHistoryMemberSha256'], r'^[0-9a-f]{64}$')
        self.assertEqual(review['omittedOlderPairs'], 0)
        self.assertFalse(review['requestAttributionProven'])
        self.assertEqual([(pair['reportedMode'], pair['entry']['recordId'], pair['resume']['recordId'],
                           pair['windowsEventInterval100ns'], pair['exporterCreationRelation']) for pair in review['recent']],
                         [('S3', '3', '4', '1', 'crosses-creation'),
                          ('S4', '5', '6', '1', 'starts-at-or-after-creation')])
        self.assertEqual(review['recent'][1]['entry']['xmlSha256'],
                         hashlib.sha256(events[4]['xml'].encode()).hexdigest())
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
        for entered in (False, True, None):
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
                expected = {True: 'MANUAL_EPISODE_REVIEW_REQUIRED',
                            False: 'ONLY_S0_NOT_ENTERED_PAIRS_AFTER_EXPORTER_CREATION',
                            None: 'S0_SLEEP_STAGE_UNCONFIRMED_AFTER_EXPORTER_CREATION'}
                self.assertEqual(screening['state'], expected[entered])
                self.assertEqual(screening['pairsStartingAtOrAfterCreationByMode']['S0'], int(entered is not None))
                self.assertEqual(screening['sleepEvidencePairsStartingAtOrAfterCreationByMode']['S0'], int(entered is True))
                self.assertEqual(screening['s0ReportedNotEnteredPairsStartingAtOrAfterCreation'], int(entered is False))
                self.assertEqual(screening['s0UnclassifiedPairsStartingAtOrAfterCreation'], int(entered is None))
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
        self.assertEqual(item['receiptChainState'], 'EXACT_SAME_GENERATION_IN_WRITE_ORDER')
        self.assertEqual(item['windowsSleepStage'], 'entered')
        self.assertEqual(item['windowsEventInterval100ns'], '800')
        self.assertEqual(item['reportedFirstDripsEntryUs'], '250')
        drips = r['windowsPairCreationSummary']['s0PowerButtonFirstDripsReview']
        relation = 'starts-at-or-after-creation'
        self.assertEqual(drips['countsByCreationRelation'], {relation: 1})
        longest = drips['longestByCreationRelation'][relation]
        self.assertEqual(longest['entry'], item['entry'])
        self.assertEqual(longest['exit'], item['exit'])
        self.assertEqual(longest['reportedFirstDripsEntryUs'], '250')
        self.assertFalse(drips['physicalButtonToSleepLatencyProven'])
        self.assertFalse(review['fieldAcceptanceProven'])
        self.assertFalse(review['physicalButtonToSleepLatencyProven'])
        self.assertFalse(r['claims']['absenceOfCallsProven'])

    def test_button_review_joins_only_exact_same_writer_idle_display_exit(self):
        exit_at = BASE + 900
        availability = self.button_episode_availability(entry_reason=12, entered=False)
        exact = idle_display_exit(4, originalFileTime100ns=str(exit_at))
        for rows, expected in (
            ([exact], "EXACT"),
            ([exact, idle_display_exit(5, originalFileTime100ns=str(exit_at))], "AMBIGUOUS"),
            ([idle_display_exit(4)], "NOT_ESTABLISHED"),
            ([idle_display_exit(4, originalFileTime100ns=str(exit_at + 1))], "NOT_ESTABLISHED"),
            ([idle_display_exit(4, originalFileTime100ns=str(exit_at), reason=0, reason1Accepted=False)], "NOT_ESTABLISHED"),
            ([dict(exact, writerPid=19)], "NOT_ESTABLISHED"),
            ([exact, row(4, "conflicting-event", {})], "NOT_ESTABLISHED"),
        ):
            with self.subTest(rows=rows):
                result = self.run_audit(*rows, receipts=availability)
                episode, = result["sameWriterS0PowerButtonReview"]["episodes"]
                self.assertEqual(episode["sameWriterIdleDisplayExitReceipt"]["state"], expected)
                self.assertEqual(episode["sameWriterAcceptedWakeReceipt"]["state"], "NOT_ESTABLISHED")
                self.assertFalse(result["sameWriterS0PowerButtonReview"]["fieldAcceptanceProven"])

    def test_button_review_reports_classification_pair_without_claiming_entry_activity(self):
        detail = dict(generation=8, originalHumanIntent100ns=BASE + 100, powerButtonWake100ns=BASE + 900,
                      observedPowerButtonWake100ns=BASE + 900, confirmedUserWake=True,
                      reason='power-button-wake', powerActionDispatched=False)
        event = 'resume-classification-complete'
        for name, facts, overrides, expected in (
            ('exact', [row(3, event, detail)], {}, 'EXACT'),
            ('foreign writer', [row(3, event, detail, pid=21)], {}, 'NOT_ESTABLISHED'),
            ('wrong generation', [row(3, event, detail | dict(generation=9))], {}, 'NOT_ESTABLISHED'),
            ('wrong origin', [row(3, event, detail | dict(originalHumanIntent100ns=BASE + 101))], {}, 'NOT_ESTABLISHED'),
            ('not an observed power-key exit', [row(3, event, detail | dict(observedPowerButtonWake100ns=0))], {}, 'NOT_ESTABLISHED'),
            ('classified first', [row(1, event, detail)], {}, 'NOT_ESTABLISHED'),
            ('ambiguous', [row(3, event, detail), row(4, event, detail)], {}, 'AMBIGUOUS'),
            ('sequence conflict', [row(3, event, detail), row(3, 'unrelated', {})], {}, 'NOT_ESTABLISHED'),
            ('not entered', [row(3, event, detail)], dict(entered=False), 'NOT_ESTABLISHED'),
            ('display-only entry', [row(3, event, detail)], dict(entry_reason=12), 'NOT_ESTABLISHED'),
        ):
            with self.subTest(case=name):
                review = self.run_audit(wake(2, BASE + 900), *facts,
                    receipts=self.button_episode_availability(**overrides))['sameWriterS0PowerButtonReview']
                item, = review['episodes']
                self.assertEqual(item['sameWriterClassificationTimePair']['state'], expected)
                self.assertEqual(item['sameWriterEntryActivityReceipt']['state'], 'NOT_ESTABLISHED')
                self.assertEqual(item['receiptChainState'], 'NOT_ESTABLISHED')
                self.assertFalse(review['fieldAcceptanceProven'])

    def test_button_review_distinguishes_late_entry_and_different_generations(self):
        receipts = self.button_episode_availability()
        for entry_seq, exit_seq, generation, expected in (
            (2, 1, 8, 'WAKE_WRITTEN_BEFORE_ENTRY'),
            (1, 2, 9, 'DIFFERENT_GENERATIONS'),
        ):
            with self.subTest(expected=expected):
                # Archive member/line order is not the writer's creation order.
                result = self.run_audit(wake(exit_seq, BASE + 900, generation=generation),
                                        previous=(self.button_activity(entry_seq),), receipts=receipts)
                item, = result['sameWriterS0PowerButtonReview']['episodes']
                self.assertEqual(item['sameWriterEntryActivityReceipt']['state'], 'EXACT')
                self.assertEqual(item['sameWriterAcceptedWakeReceipt']['state'], 'EXACT')
                self.assertEqual(item['receiptChainState'], expected)
                self.assertFalse(result['sameWriterS0PowerButtonReview']['fieldAcceptanceProven'])

    def test_button_review_next_captured_transition_is_not_resleep_proof(self):
        for event, reason, kind in ((506, 12, 's0-entry-record'),
                                    (506, 1, 's0-entry-record'), (42, None, 'classic-entry-record'),
                                    (107, None, 'classic-resume-record'), (None, None, None)):
            with self.subTest(event=event, reason=reason):
                receipts = self.button_episode_availability()
                history = receipts[0][1]['windowsKernelPowerHistory']['events']
                if event is not None:
                    fields = [('BootId', '1'), ('ScenarioInstanceIdV2', '3'), ('Reason', str(reason))] if event == 506 else []
                    history.append({'xml': xml(event, 3, fields, time=self.event_stamp(BASE + 1000))})
                    history.append({'xml': xml(506, 4, [('Reason', '1')], time=self.event_stamp(BASE + 1100))})
                    history.reverse()
                result = self.run_audit(self.button_activity(), wake(2, BASE + 900), receipts=receipts)
                item, = result['sameWriterS0PowerButtonReview']['episodes']
                follow = item['observedAfterAcceptedWake']
                self.assertEqual(follow['state'], 'NEXT_CAPTURED_TRANSITION' if event else 'NO_LATER_CAPTURED_TRANSITION')
                if event:
                    self.assertEqual(follow['next']['recordId'], '3')
                    self.assertEqual(follow['next']['kind'], kind)
                    self.assertEqual(follow['next']['eventId'], event)
                    self.assertEqual(follow['eventInterval100ns'], '100')
                self.assertFalse(follow['automaticResleepAttributionProven'])
                self.assertFalse(follow['absenceOfResleepProven'])
                uncertain = self.run_audit(self.button_activity(), wake(2, BASE + 899), receipts=receipts)
                unmatched, = uncertain['sameWriterS0PowerButtonReview']['episodes']
                self.assertEqual(unmatched['observedAfterAcceptedWake']['state'], 'ACCEPTED_WAKE_RECEIPT_NOT_ESTABLISHED')

    def test_button_review_uses_paired_exit_for_successor_sleep_stage(self):
        for entered in (True, False, None):
            with self.subTest(entered=entered):
                receipts = self.button_episode_availability()
                history = receipts[0][1]['windowsKernelPowerHistory']['events']
                identity = [('BootId', '1'), ('ScenarioInstanceIdV2', '3'), ('Reason', '12')]
                history.append({'xml': xml(506, 3, identity, time=self.event_stamp(BASE + 1000))})
                if entered is not None:
                    fields = identity + [('IsCsSessionInProgressOnExit', 'false'), ('DurationInUs', '50'),
                                         ('SleepEntered', str(entered).lower()),
                                         ('SleepDurationInUs', '10' if entered else '0')]
                    history.append({'xml': xml(507, 4, fields, time=self.event_stamp(BASE + 1500))})
                result = self.run_audit(self.button_activity(), wake(2, BASE + 900), receipts=receipts)
                item, = result['sameWriterS0PowerButtonReview']['episodes']
                follow = item['observedAfterAcceptedWake']
                self.assertEqual(follow['next']['kind'], 's0-entry-record')
                self.assertEqual(follow['next']['reason'], 12)
                expected = 'unknown' if entered is None else 'entered' if entered else 'not-entered'
                self.assertEqual(follow['next']['windowsSleepStage'], expected)
                self.assertFalse(follow['automaticResleepAttributionProven'])

    def test_button_review_links_retry_to_the_exact_accepted_wake(self):
        call_times = dict(intent=BASE + 100, pre=BASE + 901, returned=BASE + 902)
        for route_seq, wake_seq, bucket in ((3, 2, "findings"), (2, 3, "lateJournalCorrelations")):
            with self.subTest(bucket=bucket):
                result = self.run_audit(self.button_activity(), wake(wake_seq, BASE + 900),
                                        route(route_seq, **call_times), receipts=self.button_episode_availability())
                episode, = result["sameWriterS0PowerButtonReview"]["episodes"]
                follow = episode["observedAfterAcceptedWake"]
                self.assertEqual(follow["retryCallCorrelations"], result[bucket])
                self.assertEqual(len(follow["retryCallCorrelations"]), 1)
                self.assertFalse(follow["automaticResleepAttributionProven"])
                self.assertFalse(follow["absenceOfResleepProven"])
        other_wake = self.run_audit(self.button_activity(), wake(2, BASE + 899), wake(3, BASE + 900, generation=9),
                                    route(4, **call_times), receipts=self.button_episode_availability())
        self.assertEqual(len(other_wake["findings"]), 1)
        episode, = other_wake["sameWriterS0PowerButtonReview"]["episodes"]
        self.assertEqual(episode["observedAfterAcceptedWake"]["retryCallCorrelations"], [])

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
                self.assertEqual(item['receiptChainState'], 'NOT_ESTABLISHED')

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
        self.assertEqual(hit["pairs"][0]["buttonEvidence"], "exit-only")
        self.assertEqual(hit["pairs"][0]["windowsSleepStage"], "not-entered")
        self.assertFalse(hit["physicalButtonToSleepLatencyProven"])
        self.assertEqual(hit["longPairButtonEvidenceByCreationRelation"],
                         {"starts-at-or-after-creation": {"exit-only": 1}})
        self.assertEqual(hit["pairs"][0]["journalFact"]["writerSequence"], 10)
        self.assertIsNone(hit["pairs"][0]["journalWindowsAudio"])
        for entry_reason, exit_reason, expected in ((1, 1, "entry-and-exit"), (1, 5, "entry-only"), (28, 5, "neither")):
            with self.subTest(entry_reason=entry_reason, exit_reason=exit_reason):
                pair = result_for(entry_reason=entry_reason, exit_reason=exit_reason)["pairs"][0]
                self.assertEqual(pair["buttonEvidence"], expected)
        for audio, expected in (
                ({"playing": True, "playbackUs": 293_000_000}, {"playing": True, "playbackUs": 293_000_000}),
                ({"playing": False, "playbackUs": 0}, {"playing": False, "playbackUs": 0}),
                ({"playing": True, "playbackUs": 293_000_001}, {"playing": True}),
                ({"playing": "true", "playbackUs": True}, None)):
            with self.subTest(audio=audio):
                audio_fact = long_session(windowsAudio=audio)
                self.assertEqual(result_for(audio_fact)["pairs"][0]["journalWindowsAudio"], expected)
                self.assertIsNone(result_for(audio_fact, off=292_999_998)["pairs"][0]["journalWindowsAudio"])
                self.assertIsNone(result_for(audio_fact, fact | {"writerSequence": 11})["pairs"][0]["journalWindowsAudio"])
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

    def test_bound_availability_preserves_no_launch_reason_without_a_standalone_receipt(self):
        session = long_session()
        name, bound = availability()
        suppressed = receipt(session, reason="recent-query-deadline", querySuppressed=True, queryAttempts=0)
        del suppressed["query"]
        canceled = receipt(session, reason="export-context-changed", queryAttempts=1)
        del canceled["query"]
        for payload, state in ((suppressed, "QUERY_SUPPRESSED_AFTER_DEADLINE"),
                               (canceled, "EXPORT_POWER_CONTEXT_UNAVAILABLE")):
            with self.subTest(state=state):
                out = self.run_audit(session, receipts=[(name, dict(bound, windowsSleepDiagnostics=payload))])
                block = out["auxiliaryPowerReport"]
                self.assertEqual(block["state"], state)
                self.assertEqual(block["availabilityMember"], name)
                self.assertFalse(block["selectedSessionInReportVerified"])
                self.assertNotIn("queryElapsedMs", block)
        for payload in (receipt(session), receipt(session, status="AVAILABLE", reportAvailable=True),
                        dict(suppressed, queryAttempts=1), dict(suppressed, diagnosticOnly=False)):
            ival = (name, dict(bound, windowsSleepDiagnostics=payload))
            self.assertEqual(self.run_audit(receipts=[ival])["auxiliaryPowerReport"]["state"], "NO_RECEIPT")
        mismatched = dict(bound, exportOperation=dict(OPERATION, ordinal="2"), windowsSleepDiagnostics=suppressed)
        self.assertEqual(self.run_audit(receipts=[(name, mismatched)])["auxiliaryPowerReport"]["state"], "NO_RECEIPT")
        ival = (name, dict(bound, windowsSleepDiagnostics=suppressed))
        self.assertEqual(self.run_audit(receipts=[ival, (REPORT, receipt(session))])
                         ["auxiliaryPowerReport"]["state"], "QUERY_DEADLINE")
        self.assertEqual(self.run_audit(receipts=[ival, (REPORT, None)])
                         ["auxiliaryPowerReport"]["state"], "INVALID_RECEIPT")

    def test_invalid_or_suppressed_report_cannot_supply_current_query_deadline(self):
        session = long_session()
        invalid = receipt(session, diagnosticOnly=False)
        suppressed = receipt(session, reason="recent-query-deadline", querySuppressed=True, queryAttempts=0)
        del suppressed["query"]
        canceled = receipt(session, reason="export-context-changed", queryAttempts=1)
        del canceled["query"]
        malformed = []
        for field, value in (("exitCode", 5), ("win32Error", False), ("win32Error", 5),
                             ("elapsedMs", -1), ("elapsedMs", 10031.0), ("readError", "file-failed")):
            query = {**receipt(session)["query"], field: value}
            malformed.append((receipt(session, query=query), "REPORT_UNAVAILABLE"))
        malformed.append((receipt(session, querySuppressed=True), "REPORT_UNAVAILABLE"))
        for payload, expected in ((invalid, "INVALID_RECEIPT"),
                                  (suppressed, "QUERY_SUPPRESSED_AFTER_DEADLINE"),
                                  (canceled, "EXPORT_POWER_CONTEXT_UNAVAILABLE"), *malformed):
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

        claimed = dict(delivery, status="claimed", completedTickMs=None, handlerElapsedMs=None)
        stalled = report([claimed])
        self.assertEqual(stalled["state"], "NO_COMPLETED_SUSPEND_TIMING")
        self.assertEqual(stalled["queueOnly"], [dict(receiptSequence=1, source="callback",
            dispatchWaitMs=12, handlerState="CLAIMED")])
        for row in (dict(delivery, completedTickMs=None, handlerElapsedMs=None),
                    dict(delivery, handlerElapsedMs=68)):
            with self.subTest(row=row):
                result = report([row])
                self.assertEqual(result["recent"], [])
                self.assertEqual(result["queueOnly"], [dict(receiptSequence=1, source="callback",
                    dispatchWaitMs=12, handlerState="COMPLETION_TIMING_UNAVAILABLE")])
        for row in (dict(claimed, dispatchWaitMs=13), dict(claimed, receiptTickMs=113),
                    dict(claimed, completedTickMs=179), dict(claimed, handlerElapsedMs=67),
                    dict(claimed, status="received"), dict(claimed, queryObserveOnly=True), dict(claimed, type=18)):
            with self.subTest(row=row):
                self.assertEqual(report([row])["queueOnly"], [])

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

    def test_suspend_s0_timing_requires_exact_unambiguous_same_writer_receipts(self):
        receipt = BASE + 150
        delivery = dict(receiptSequence=7, type=4, source="callback", status="completed", queryObserveOnly=False,
                        receiptTickMs=100, receiptFileTime100ns=receipt, dispatchStartedTickMs=112,
                        completedTickMs=179, dispatchWaitMs=12, handlerElapsedMs=67,
                        suspendStageTicksMs=dict(beforePrivateConsumers=114, beforeSharedSuspendBranch=120,
                                                 beforeFanSuspendCall=121, afterFanSuspendCall=169,
                                                 afterSuspendDiagnostics=176))
        receipts = self.button_episode_availability(exit_reason=1)
        receipts[0][1]["sleepPowerDispatch"] = dict(
            schemaVersion=1, issued=7, retainedDeliveryLimit=8, diagnosticHistoryOwnsAuthority=False,
            clockScope="process-receipt-order-not-original-Windows-event-time",
            elapsedScope="caller-boot-tick;may-include-suspension;not-CPU-time-or-physical-sleep-proof",
            recentDeliveries=[delivery])
        notice = broadcast(time=receipt)
        notice["writerPowerGeneration"] = 9
        notice["details"]["receiptTickMs"] = 100
        entry = dict(row(13, "kernel-power-506", dict(originalFileTime100ns=str(BASE + 100),
                     entryAdmission="control-suspend", bootId=1, scenarioInstanceIdV2=2, reason=1)),
                     writerPowerGeneration=9)

        def report(*rows):
            return self.run_audit(*rows, receipts=receipts)["suspendS0TimingReview"]

        matched = report(notice, entry)
        self.assertFalse(matched["physicalButtonToSleepLatencyProven"])
        item, = matched["recent"]
        self.assertEqual((item["windowsEntryRecordId"], item["windowsExitRecordId"]), ("1", "2"))
        self.assertEqual(item["receiptMinusWindowsEntry100ns"], "50")
        self.assertEqual(item["writerPowerGeneration"], 9)  # broadcast detail carries the earlier generation
        self.assertEqual(item["reportedFirstDripsEntryUs"], "250")
        deliveries = receipts[0][1]["sleepPowerDispatch"]["recentDeliveries"]
        for stages in (None, {"beforePrivateConsumers": 114},
                       delivery["suspendStageTicksMs"] | {"afterFanSuspendCall": 120}):
            with self.subTest(stages=stages):
                deliveries[0] = dict(delivery, suspendStageTicksMs=stages)
                correlated, = report(notice, entry)["recent"]
                self.assertEqual(correlated, dict(item, checkpointElapsedMs=None))
                self.assertEqual(report(notice, dict(entry, writerPowerGeneration=8))["recent"], [])
        deliveries[0] = dict(delivery, suspendStageTicksMs=None)
        deliveries[0].pop("suspendStageTicksMs")
        self.assertEqual(report(notice, entry)["recent"], [dict(item, checkpointElapsedMs=None)])
        deliveries[0] = dict(delivery, handlerElapsedMs=66)
        self.assertEqual(report(notice, entry)["recent"], [])
        deliveries[0] = delivery
        self.assertFalse(item["firstDripsOffsetFitsEventWindow"])  # 250 us exceeds this 80 us fixture window.
        self.assertEqual(item["dispatchWaitMs"], 12)
        self.assertEqual(item["handlerElapsedMs"], 67)
        self.assertEqual(item["reportedSessionDurationUs"], "1000")
        self.assertEqual(item["reportedSleepDurationUs"], "500")
        self.assertIsNone(item["reportedScreenOffDurationUs"])
        self.assertEqual(item["checkpointElapsedMs"]["fanCallMs"], 48)

        for change in (dict(receiptTickMs=101), dict(receiptFileTime100ns=receipt + 1),
                       dict(receiptSource="window"), dict(code=0)):
            self.assertEqual(report(dict(notice, details=notice["details"] | change), entry)["recent"], [])
        for change in (dict(originalFileTime100ns=str(BASE + 101)), dict(bootId=2), dict(scenarioInstanceIdV2=3),
                       dict(reason=3), dict(entryAdmission="display-only")):
            self.assertEqual(report(notice, dict(entry, details=entry["details"] | change))["recent"], [])
        for rows in ((notice, dict(entry, writerPid=21)), (notice, dict(entry, writerPowerGeneration=8)),
                     (notice, entry, row(13, "conflict", {})), (notice, entry, dict(entry, writerSequence=14)),
                     (notice, entry, dict(notice, writerSequence=15))):
            self.assertEqual(report(*rows)["recent"], [])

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
