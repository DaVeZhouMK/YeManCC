"""Offline triage of automatic sleep calls and long screen-off in a YMCC diagnostic ZIP.

No extraction, power actions, or inference of Windows residency. A conflict
requires corroboration with the original Windows event and installed build.
"""
import argparse
import hashlib
import json
import os
import re
import sys
from collections import Counter, defaultdict
from contextlib import nullcontext
from pathlib import Path
from zipfile import BadZipFile, ZipFile

# The bundled isolated Python does not put the script directory on sys.path.
# Keep the standalone archive reader read-only even when invoked without -B.
if __name__ == '__main__':
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).absolute().parent))

from sleep_kernel_history_reader import read_archive as read_kernel_history, utc_100ns

AVAILABILITY = "log-export-availability.json"
NATIVE_BUILD_PREFIX = "YMCC-NATIVE-BUILD:v1:"
NATIVE_RUNNING_SCOPE = "executing-main-compiled-marker-at-export;not-disk-identity-or-historical-writers"
EXPORT_OPERATION_SCOPE = "admitted-ordinary-log-export;diagnostic-correlation-only"
MAX_MEMBER_BYTES = 8 * 1024 * 1024
MAX_LINE_BYTES = 65536
MAX_ZIP_BYTES = 512 * 1024 * 1024
MAX_NATIVE_BYTES = 64 * 1024 * 1024
NATIVE_DISK_SCOPE = "export-time-disk;not-loaded-image-proof;not-atomic-with-logs"
NATIVE_IDENTITY_FIELDS = {"nativeSha256", "nativeSha256Scope"}
MAX_U64 = (1 << 64) - 1
LONG_SCREEN_OFF = "s0-long-screen-off-not-entered"
LONG_SCREEN_OFF_AC_SEGMENT = "s0-long-screen-off-ac-segment-not-entered"
MAX_AC_SEGMENT_FACTS = 32
SLEEP_RECEIPT_VETO = "newer-or-unknown-native-sleep-ingress"
MAX_RECEIPT_CORRELATIONS = 32
RETRY_ADMISSION_VETO = "sleep-retry-admission-veto"
MAX_ADMISSION_VETOES = 32
HIBERNATE_HANDOFF_REJECTED = "sleep-hibernate-handoff-ignored"
MAX_HANDOFF_REJECTIONS = 32
MAX_IDLE_DISPLAY_EXITS = 32
MAX_S0_WINDOW_VETOES = 32
FINAL_S0_CAPABILITY_VETO = "sleep-request-s0-capability-veto"
FINAL_CLASSIC_CAPABILITY_VETO = "sleep-request-classic-capability-veto"
FINAL_CAPABILITY_VETO_FIELDS = {
    FINAL_S0_CAPABILITY_VETO: ("aoAc", "s0-not-supported"),
    FINAL_CLASSIC_CAPABILITY_VETO: ("traditionalSleepAvailable", "classic-sleep-not-supported"),
}
MAX_FINAL_CAPABILITY_VETOES = 32
BUTTON_ACTION_VETO = "sleep-request-button-action-veto"
FINAL_BUTTON_ACTION_STAGE = "final-before-system-sleep"
MAX_FINAL_BUTTON_ACTION_VETOES = 32
TIMEOUT_STOP = "sleep-timeout-stopped"
MAX_TIMEOUT_STOPS = 32
GAME_PAUSE = "sleep-game-pause-receipt"
GAME_ATTEMPT = "sleep-game-recovery-attempt"
GAME_CONFIRMED = "sleep-game-recovery-confirmed"
GAME_RECOVERY_EVENTS = (GAME_PAUSE, GAME_ATTEMPT, GAME_CONFIRMED)
MAX_GAME_RECOVERY_CHAINS = 32
TIMEOUT_STOP_GROUPS = {
    "dispatch-window-expired": ("timeout-dispatch-window-expired", "observed-original-dispatch-window-expired",
                                "observation-dispatch-window-expired", "continuation-evidence-window-expired"),
    "power-button-wake": ("power-button-wake",),
    "classified-wake-or-windows-success": ("classified-wake-or-windows-success", "classified-windows-success",
                                           "windows-suspend-confirmed", "interactive-or-critical-resume"),
    "final-handoff-veto": ("final-deadline-veto", "public-sleep-boundary-before-timeout-handoff"),
}
MAX_RESUME_BOUNDARY_STOPS = 32
MANUAL_WAKE_DELIVERY_STOP = "s0-user-wake-delivery-superseded"
MANUAL_WAKE_STOP_STAGES = ("before-manual-commit", "before-intent-retirement", "before-wake-recovery", "before-retry-abort",
                           "after-retry-abort", "after-classification", "after-modern-wake")
RESUME_STOP_STAGES = {
    "resume-classification-consumer-superseded": (
        "after-classification-stop", "before-steam-close", "after-steam-close",
        "after-steam-interactive", "before-common-recovery", "before-shared-publication"),
    "power-resume-consumer-superseded": (
        "before-steam-close", "after-steam-close", "after-interactive-receipt",
        "after-power-journal", "before-resume-switch"),
}
INVALID_MANUAL_507_REASON = "missing-or-future-original-event-time"
STALE_S0_WINDOW_EXIT = "kernel-power-wake-before-latest-entry"
LATE_IDLE_DISPLAY_REASONS = {"late-idle-display-506": "before-callback-publication",
                             "idle-display-506-before-window-delivery": "before-window-work",
                             "idle-display-506-during-window-delivery": "before-window-wake-delivery"}
ADMISSION_TICKET_REASONS = ("application-exit", "generation-replaced", "original-intent-retired",
                            "physical-wake-veto", "newer-original-entry", "newer-windows-success")
REPORT_NAME = re.compile(r"windows-systempowerreport-\{[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\}\.json", re.IGNORECASE)


def u64(value, *, string=False):
    if string and isinstance(value, str) and re.fullmatch(r"[0-9]{1,20}", value):
        value = int(value)
    return value if type(value) is int and 0 <= value <= MAX_U64 else None


def unique_object(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError("duplicate JSON key")
        obj[key] = value
    return obj


def load_json(text):
    return json.loads(text, object_pairs_hook=unique_object)


def member(archive, name, *, optional=False):
    matches = [entry for entry in archive.infolist() if entry.filename == name]
    if not matches and optional:
        return b""
    if len(matches) != 1 or matches[0].file_size > MAX_MEMBER_BYTES:
        raise ValueError(f"missing, duplicated or oversized member: {name}")
    with archive.open(matches[0]) as stream:
        data = stream.read(MAX_MEMBER_BYTES + 1)
    if len(data) > MAX_MEMBER_BYTES:
        raise ValueError(f"oversized member: {name}")
    return data


def long_screen_off(row, detail, generation, ref, *, continuing_ac_segment=False):
    # Match the Native 506/507 validation and require the journal writer generation.
    if continuing_ac_segment:
        if (not generation or generation == MAX_U64 or
                detail.get("sessionContinues") is not True or detail.get("windowsPowerStateAc") is not True or
                u64(detail.get("exitReason")) != 28):
            return None
        allowed_entry_reasons = (5, 12)
    else:
        if detail.get("sessionContinues", False) is not False:
            return None
        allowed_entry_reasons = (5, 12, 28)
    entry, exit, session, off, reason = (u64(detail.get(key)) for key in (
        "entryFileTime100ns", "exitFileTime100ns", "sessionUs", "screenOffUs", "exitReason"))
    if (detail.get("source") != "Microsoft-Windows-Kernel-Power/506+507" or
            detail.get("windowsSleepEntered") is not False or detail.get("powerActionAuthorized") is not False or
            u64(row.get("writerPowerGeneration")) != generation or
            u64(detail.get("entryReason")) not in allowed_entry_reasons or
            reason is None or reason > 0x7FFFFFFF or reason == 20 or
            not entry or not exit or not entry < exit < MAX_U64 or
            session is None or off is None or not 240_000_000 <= off <= session < MAX_U64 or
            session - off > 5_000_000 or abs((exit - entry) // 10 - session) > 5_000_000):
        return None
    return {"generation": generation, "entry100ns": str(entry), "exit100ns": str(exit),
            "screenOffUs": off, "sessionUs": session, "windowsSleepEntered": False,
            "powerActionAuthorized": False, "fact": ref}


def report_receipt(archive):
    names = [entry.filename for entry in archive.infolist() if REPORT_NAME.fullmatch(entry.filename)]
    if len(names) != 1:
        return {"state": "AMBIGUOUS_RECEIPT" if names else "NO_RECEIPT"}, None
    try:
        receipt = load_json(member(archive, names[0]).decode("utf-8-sig"))
        if (not isinstance(receipt, dict) or receipt.get("schema") != "ymcc.sleep-export-diagnostics.v1" or
                receipt.get("diagnostic") != "WindowsSystemPowerReport" or receipt.get("diagnosticOnly") is not True or
                receipt.get("powerActionAuthorized") is not False):
            raise ValueError("unrecognized diagnostic receipt")
    except (BadZipFile, RuntimeError, ValueError, RecursionError):
        return {"state": "INVALID_RECEIPT", "member": names[0]}, None
    state = {"member": names[0], "selectedSessionInReportVerified": False}
    if receipt.get("reportAvailable") is True and receipt.get("status") == "AVAILABLE":
        state["state"] = "RECEIPT_REPORTS_AVAILABLE"
    elif receipt.get("reportAvailable") is False and receipt.get("status") == "UNKNOWN":
        state["state"] = "REPORT_UNAVAILABLE"
        query = receipt.get("query")
        if (receipt.get("reason") == "query-not-completed-successfully" and isinstance(query, dict) and
                query.get("ran") is True and query.get("completion") == "deadline"):
            state["state"] = "QUERY_DEADLINE"
            state["queryElapsedMs"] = u64(query.get("elapsedMs"))
            state["queryExitCode"] = u64(query.get("exitCode"))
    else:
        state["state"] = "INVALID_RECEIPT"
        return state, None
    return state, receipt.get("selectedEvidence")


def sha256(value):
    return value.lower() if isinstance(value, str) and re.fullmatch(r"[0-9a-fA-F]{64}", value) else None


def bounded_hash(stream, limit, *, marker=b""):
    digest = hashlib.sha256()
    total = 0
    found, tail = False, b""
    while chunk := stream.read(1024 * 1024):
        total += len(chunk)
        if total > limit:
            raise ValueError("hashed data exceeds audit size limit")
        digest.update(chunk)
        if marker and not found:
            scan = tail + chunk
            found = marker in scan
            tail = scan[-(len(marker) - 1):] if len(marker) > 1 else b""
    return total, digest.hexdigest(), found


def archive_source(source):
    """Accept a path (owned handle) or a caller-owned seekable binary stream."""
    if isinstance(source, (str, os.PathLike)):
        return Path(source).open("rb")
    return nullcontext(source)


def verify_archive_unchanged(file, expected_size, expected_hash, label):
    # Bind the parsed evidence to the same bytes as the reported fingerprint.
    file.seek(0)
    size, digest, _ = bounded_hash(file, MAX_ZIP_BYTES)
    if (size, digest) != (expected_size, expected_hash):
        raise ValueError(f"{label} ZIP changed during audit")


def candidate_native(path):
    """Check actual candidate ZIP bytes and the two relevant export identities.

    This is not a package signature or validation of unrelated payload parts.
    version.json can describe a different export; it is not used as authority.
    """
    with archive_source(path) as file:
        file.seek(0)
        archive_size, archive_hash, _ = bounded_hash(file, MAX_ZIP_BYTES)
        file.seek(0)
        with ZipFile(file) as archive:
            native_path = "YeManCC/YeManCC.exe"
            identity_path = "YeManCC/native-build-identity.json"
            identity_bytes = member(archive, identity_path)
            native = load_json(identity_bytes.decode("utf-8-sig"))
            export = load_json(member(archive, "YeManCC/export-identity.json").decode("utf-8-sig"))
            if (not isinstance(native, dict) or native.get("schema") != "ymcc.native-build-identity.v1" or
                    not sha256(native.get("nativeBuildId")) or not isinstance(export, dict) or
                    type(export.get("schema")) is not int or export["schema"] != 1 or
                    export.get("packageId") != "YeManCC" or not sha256(export.get("buildId")) or
                    not isinstance(export.get("payload"), list)):
                raise ValueError("invalid candidate native/export identity")
            entries = [entry for entry in archive.infolist() if entry.filename == native_path]
            if len(entries) != 1 or not 0 < entries[0].file_size <= MAX_NATIVE_BYTES:
                raise ValueError("missing, duplicated or oversized candidate executable")
            build_id = sha256(native["nativeBuildId"])
            marker = (NATIVE_BUILD_PREFIX + build_id).encode("ascii") + b"\0"
            with archive.open(entries[0]) as stream:
                size, digest, has_marker = bounded_hash(stream, MAX_NATIVE_BYTES, marker=marker)
            if u64(native.get("nativeBytes")) != size or sha256(native.get("nativeSha256")) != digest:
                raise ValueError("candidate executable contradicts native identity")
            for name, expected_size, expected_hash in (
                    (native_path, size, digest),
                    (identity_path, len(identity_bytes), hashlib.sha256(identity_bytes).hexdigest())):
                matches = [row for row in export["payload"] if isinstance(row, dict) and row.get("path") == name]
                if (len(matches) != 1 or u64(matches[0].get("bytes")) != expected_size or
                        sha256(matches[0].get("sha256")) != expected_hash):
                    raise ValueError(f"candidate export identity contradicts {name}")
        verify_archive_unchanged(file, archive_size, archive_hash, "candidate")
    return {"zipBytes": archive_size, "zipSha256": archive_hash, "nativeSha256": digest, "nativeBuildId": build_id,
            "sourceTreeSha256": sha256(export.get("sourceTreeSha256")),
            "exportBuildId": sha256(export["buildId"]), "compiledMarkerInPackagedExe": has_marker}


def bind_candidate_receipt(candidate, receipt_path):
    with archive_source(receipt_path) as receipt:
        receipt.seek(0)
        raw = receipt.read(64 * 1024 + 1)
    if len(raw) > 64 * 1024:
        raise ValueError("candidate receipt exceeds audit size limit")
    verified = load_json(raw.decode("utf-8-sig"))
    if (not isinstance(verified, dict) or verified.get("status") != "LOCAL_TESTEXPORT_VERIFIED" or
            not u64(verified.get("candidate")) or verified.get("formalRelease") is not False):
        raise ValueError("invalid local candidate verification receipt")
    hashes = (("zipSha256", "zipSha256"), ("nativeExeSha256", "nativeSha256"),
              ("nativeBuildId", "nativeBuildId"), ("exportBuildId", "exportBuildId"),
              ("sourceTreeSha256", "sourceTreeSha256"))
    if (not candidate["compiledMarkerInPackagedExe"] or u64(verified.get("zipBytes")) != candidate["zipBytes"] or
            any(not sha256(verified.get(pin)) or sha256(verified[pin]) != candidate[field] for pin, field in hashes)):
        raise ValueError("candidate package does not match verification receipt")
    return {"state": "VERIFIED_LOCAL_PACKAGE_MATCH", "candidate": verified["candidate"],
            "receiptSha256": hashlib.sha256(raw).hexdigest()}


def build_comparison(fields, disputed, candidate):
    observed = sha256(fields.get("nativeSha256"))
    scope = fields.get("nativeSha256Scope")
    if disputed:
        state = "AMBIGUOUS_EXPORT_NATIVE_METADATA"
    elif not observed or scope != NATIVE_DISK_SCOPE:
        state = "EXPORT_NATIVE_DISK_IDENTITY_UNKNOWN"
    elif candidate is None:
        state = "NO_CANDIDATE_SPECIFIED"
    else:
        state = "EXPORT_DISK_MATCH" if observed == candidate["nativeSha256"] else "EXPORT_DISK_MISMATCH"
    return {"state": state, "exportDiskNativeSha256": observed if scope == NATIVE_DISK_SCOPE and not disputed else None,
            "candidate": candidate, "loadedImageProven": False}


def read_running_receipt(archive):
    entries = [entry for entry in archive.infolist() if entry.filename == AVAILABILITY]
    if len(entries) != 1:
        return "AMBIGUOUS_RECEIPT" if entries else "NO_RECEIPT", None
    try:
        payload = load_json(member(archive, AVAILABILITY).decode("utf-8-sig"))
    except (BadZipFile, RuntimeError, ValueError, RecursionError):
        return "INVALID_RECEIPT", None
    return (None, payload) if isinstance(payload, dict) else ("INVALID_RECEIPT", None)


def export_operation_bound(payload, operation, pid):
    started = u64(operation.get("startedTickMs"), string=True)
    ordinal = u64(operation.get("ordinal"), string=True)
    return (u64(operation.get("schema")) == 1 and operation.get("scope") == EXPORT_OPERATION_SCOPE and
            started is not None and bool(ordinal) and operation.get("id") == f"{pid}-{started}-{ordinal}" and
            json.dumps(payload.get("exportOperation"), sort_keys=True) == json.dumps(operation, sort_keys=True))


def suspend_dispatch_timing(receipt, operation, pid):
    """Partition only closed, internally consistent boot-tick intervals."""
    state, payload = receipt
    result = {"scope": "export-bound-dispatcher-boot-tick;may-include-suspension;not-CPU-time",
              "physicalButtonToSleepLatencyProven": False, "recent": []}
    if state:
        return dict(result, state=state)
    if not export_operation_bound(payload, operation, pid):
        return dict(result, state="EXPORT_OPERATION_NOT_BOUND")
    if "sleepPowerDispatch" not in payload:
        return dict(result, state="NO_DISPATCH_SNAPSHOT")
    snapshot = payload["sleepPowerDispatch"]
    if (not isinstance(snapshot, dict) or u64(snapshot.get("schemaVersion")) != 1 or
            u64(snapshot.get("retainedDeliveryLimit")) != 8 or snapshot.get("diagnosticHistoryOwnsAuthority") is not False or
            snapshot.get("clockScope") != "process-receipt-order-not-original-Windows-event-time" or
            snapshot.get("elapsedScope") != "caller-boot-tick;may-include-suspension;not-CPU-time-or-physical-sleep-proof"):
        return dict(result, state="INVALID_DISPATCH_SNAPSHOT")
    rows, issued = snapshot.get("recentDeliveries"), u64(snapshot.get("issued"))
    if not isinstance(rows, list) or len(rows) > 8 or issued is None:
        return dict(result, state="INVALID_DISPATCH_SNAPSHOT")
    # An invalid sequence envelope would allow one delivery to count twice.
    sequences = [u64(row.get("receiptSequence")) if isinstance(row, dict) else None for row in rows]
    if (any(seq is None or not max(1, issued - 7) <= seq <= issued for seq in sequences) or
            any(before >= after for before, after in zip(sequences, sequences[1:]))):
        return dict(result, state="INVALID_DISPATCH_SNAPSHOT")
    keys = ("beforePrivateConsumers", "beforeSharedSuspendBranch", "beforeFanSuspendCall",
            "afterFanSuspendCall", "afterSuspendDiagnostics")
    labels = ("beforePrivateMs", "privateToSharedMs", "sharedToFanMs", "fanCallMs",
              "postFanDiagnosticsMs", "afterDiagnosticsMs")
    for seq, row in zip(sequences, rows):
        if (u64(row.get("type")) != 4 or row.get("status") != "completed" or row.get("queryObserveOnly") is not False or
                row.get("source") not in ("callback", "window")):
            continue
        received, started, ended, wait, elapsed = (u64(row.get(key)) for key in
            ("receiptTickMs", "dispatchStartedTickMs", "completedTickMs", "dispatchWaitMs", "handlerElapsedMs"))
        if not (received and started and ended and received <= started <= ended and
                wait == started - received and elapsed == ended - started):
            continue
        stages = row.get("suspendStageTicksMs")
        points = [started, *(u64(stages.get(key)) for key in keys), ended] if isinstance(stages, dict) else []
        # Partial or contradictory stages do not affect the separately checked
        # handler/queue spans, but must never be turned into zero or inferred.
        checkpoints = None
        if points and all(points) and all(before <= after for before, after in zip(points, points[1:])):
            checkpoints = dict(zip(labels, (after - before for before, after in zip(points, points[1:]))))
        result["recent"].append({"receiptSequence": seq, "source": row["source"], "dispatchWaitMs": wait,
                                 "handlerElapsedMs": elapsed, "checkpointElapsedMs": checkpoints})
    return dict(result, state="REPORTED" if result["recent"] else "NO_COMPLETED_SUSPEND_TIMING")


def running_comparison(receipt, operation, pid, birth, candidate):
    error, payload = receipt
    if error:
        return {"state": error}
    if "runningNativeBuild" not in payload:
        return {"state": "NO_RUNNING_MARKER_REPORT"}
    # Bind the same export, not merely any receipt from this process. Mirror the
    # exporter operation id and retain the exact JSON types on both sides.
    if not export_operation_bound(payload, operation, pid):
        return {"state": "EXPORT_OPERATION_NOT_BOUND"}
    value = payload["runningNativeBuild"]
    if (not isinstance(value, dict) or u64(value.get("schemaVersion")) != 1 or
            value.get("evidenceScope") != NATIVE_RUNNING_SCOPE or value.get("powerActionAuthorized") is not False):
        return {"state": "INVALID_RUNNING_MARKER_REPORT"}
    if u64(value.get("writerPid")) != pid or u64(value.get("writerProcessCreation100ns"), string=True) != birth:
        return {"state": "RUNNING_MARKER_WRITER_MISMATCH"}
    marker = value.get("compiledMarker")
    if value.get("markerKnown") is False and marker is None:
        return {"state": "RUNNING_MARKER_UNKNOWN"}
    if (value.get("markerKnown") is not True or not isinstance(marker, str) or
            not re.fullmatch(NATIVE_BUILD_PREFIX + r"[0-9a-f]{64}", marker)):
        return {"state": "INVALID_RUNNING_MARKER_REPORT"}
    build_id = marker[len(NATIVE_BUILD_PREFIX):]
    if candidate is None:
        state = "NO_CANDIDATE_SPECIFIED"
    elif not candidate["compiledMarkerInPackagedExe"]:
        state = "CANDIDATE_COMPILED_MARKER_NOT_FOUND"
    else:
        state = "RUNNING_MARKER_MATCH" if build_id == candidate["nativeBuildId"] else "RUNNING_MARKER_MISMATCH"
    return {"state": state, "reportedBuildId": build_id, "scope": NATIVE_RUNNING_SCOPE}


def receipt_correlation(veto, broadcasts, conflicts):
    detail, veto_ref = veto
    seq = u64(detail.get("sleepReceiptSequence"))
    event_time = u64(detail.get("eventFileTime100ns"))
    time = u64(detail.get("sleepReceiptFileTime100ns"))
    source = detail.get("sleepReceiptSource")
    result = {"state": "INCOMPLETE_VETO", "receiptSequence": seq, "veto": veto_ref,
              "eventFileTime100ns": str(event_time) if event_time is not None else None,
              "receiptFileTime100ns": str(time) if time is not None else None,
              "receiptSource": source if source in ("callback", "window") else None}
    rows = broadcasts.get(seq, {})
    if veto_ref["writerSequence"] in conflicts or conflicts.intersection(rows):
        result["state"] = "CONFLICTING_WRITER_SEQUENCE"
    elif not seq or not event_time or time is None or result["receiptSource"] is None:
        pass  # Historical rows cannot be refreshed from their log timestamps.
    elif not rows:
        result["state"] = "NO_MATCHING_BROADCAST"
    elif len(rows) != 1:
        result["state"] = "AMBIGUOUS_BROADCAST"
    else:
        broadcast, reference = next(iter(rows.values()))
        receipt_time = u64(broadcast.get("receiptFileTime100ns"))
        if receipt_time is None or broadcast.get("receiptSource") not in ("callback", "window"):
            result["state"] = "INCOMPLETE_BROADCAST"
        elif (u64(broadcast.get("code")) not in (0, 4) or broadcast["receiptSource"] != source or
              receipt_time != time or (time and time <= event_time)):
            result["state"] = "RECEIPT_MISMATCH"
        else:
            result["state"] = "MATCHED" if time else "MATCHED_UNKNOWN_TIME"
            result["broadcast"] = reference
    return result


def retry_admission_diagnostic(detail, ref):
    if not isinstance(detail, dict) or detail.get("powerActionDispatched") is not False:
        return None
    generation = u64(detail.get("generation"))
    origin = u64(detail.get("originalHumanIntent100ns"))
    previous = u64(detail.get("previousEntry100ns"))
    observed = u64(detail.get("observedEntry100ns"))
    kind, stage, reason = (detail.get(key) for key in ("kind", "stage", "reason"))
    if not generation or not origin or previous is None or observed is None or kind not in ("sleep-timeout", "unexpected-wake"):
        return None
    allowed = ((stage in ("before-power-read", "after-power-read") and reason in ADMISSION_TICKET_REASONS) or
               (stage == "power-read" and reason == "power-observation-unavailable") or
               (stage == "after-power-read" and reason == "power-boundary-changed"))
    if not allowed or (reason == "newer-original-entry" and observed <= previous):
        return None
    # This is the Native report for a single ticket, not a sender receipt,
    # OS proof, or evidence of no calls across the episode. In particular a
    # previous high-water mark of zero is distinct from the physical origin.
    return {"fact": ref, "generation": generation, "kind": kind, "stage": stage, "reason": reason,
            "originalHumanIntent100ns": str(origin), "previousEntry100ns": str(previous),
            "observedEntry100ns": str(observed), "powerActionDispatched": False}


def hibernate_handoff_diagnostic(detail, ref):
    if not isinstance(detail, dict):
        return None
    when = u64(detail.get("eventFileTime100ns"))
    latest = u64(detail.get("latestEntryFileTime100ns"))
    ingress = u64(detail.get("callbackGeneration"))
    current = u64(detail.get("generation"))
    if not when or latest is None or not ingress or not current:
        return None
    # Match the producer's priority, and do not order unlike clocks by log time.
    expected = ("retired-native-generation" if ingress != current else
                "newer-original-kernel-sleep-entry" if when < latest else None)
    if expected is None or detail.get("reason") != expected:
        return None
    stage = detail.get("stage", "legacy-stage-unrecorded")
    if "stage" in detail and stage not in ("before-commit", "before-consumer-delivery", "before-window-post"):
        return None
    return {"fact": ref, "reason": expected, "stage": stage, "eventFileTime100ns": str(when),
            "latestEntryFileTime100ns": str(latest), "callbackGeneration": ingress, "generation": current}


def has_idle_display_marker(event, detail):
    # False or absent is normal (including pre-marker archives). Do not reconstruct
    # the Native decision from neighboring 506/507 or residency rows.
    return (event == "kernel-power" and isinstance(detail, dict) and
            "idleDisplayExit" in detail and detail["idleDisplayExit"] is not False)


def idle_display_exit_diagnostic(detail, ref):
    reason = u64(detail.get("reason"))
    generation = u64(detail.get("callbackGeneration"))
    when = detail.get("fileTime")
    if (detail["idleDisplayExit"] is not True or u64(detail.get("eventId")) != 507 or
            reason is None or reason > 0x7FFFFFFF or reason == 20 or
            detail.get("reason1Accepted") is not (reason == 1) or
            detail.get("residencyParsed") is not True or detail.get("continuingTransition") is not False or
            not generation or not isinstance(when, str) or
            not re.fullmatch(r"[0-9]{4,5}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}", when)):
        return None
    # Native formats this as local time with milliseconds; preserve it as display
    # evidence only, never as a precise timestamp or as a correlation key.
    return {"fact": ref, "reason": reason, "callbackGeneration": generation,
            "fileTime": when, "reason1Accepted": reason == 1}


def late_idle_display_diagnostic(detail, ref):
    reason = detail["reason"]
    when = u64(detail.get("eventFileTime100ns"))
    if not when or when == MAX_U64 or detail.get("actionPermitted") is not False:
        return None
    item = {"fact": ref, "reason": reason, "stage": LATE_IDLE_DISPLAY_REASONS[reason],
            "eventFileTime100ns": str(when), "actionPermitted": False}
    if reason == "late-idle-display-506":
        generation = u64(detail.get("callbackGeneration"))
        if not generation:
            return None
        item["callbackGeneration"] = generation
    # A window row does not identify a callback generation or prove that
    # earlier publication was prevented. Never join it with another marker.
    return item


def s0_window_veto_kind(event, detail):
    if event == STALE_S0_WINDOW_EXIT:
        return "superseded-by-kernel-entry"
    if event == "s0-user-wake-ignored" and isinstance(detail, dict) and (
            "manualVetoOnly" in detail or detail.get("reason") == INVALID_MANUAL_507_REASON):
        return "manual-veto-only"
    return None


def s0_window_veto_diagnostic(kind, detail, ref):
    if not isinstance(detail, dict) or detail.get("actionPermitted") is not False:
        return None
    when = u64(detail.get("eventFileTime100ns"))
    if when is None or when == MAX_U64:
        return None
    item = {"fact": ref, "kind": kind, "eventFileTime100ns": str(when), "actionPermitted": False}
    if kind == "manual-veto-only":
        if detail.get("reason") != INVALID_MANUAL_507_REASON or detail.get("manualVetoOnly") is not True:
            return None
        # The window's original validity decision is authoritative for this row.
        # Its clock is not exported here; do not infer how far in the future.
        item["timestampEvidence"] = "rejected-nonzero" if when else "missing"
    else:
        later = u64(detail.get("laterEntryFileTime100ns"))
        generation = u64(detail.get("generation"))
        if (not when or later is None or not when < later < MAX_U64 or not generation or generation == MAX_U64 or
                detail.get("successorWake") is not False):
            return None
        item.update(laterEntryFileTime100ns=str(later), generation=generation)
    # Never use either diagnostic as a wake, sender outcome or Windows event.
    return item


def final_capability_veto_report(event, facts, invalid, other_writer, conflicts):
    field, unavailable_reason = FINAL_CAPABILITY_VETO_FIELDS[event]
    recorded = conflicting = 0
    recent = []
    for seq, (detail, ref) in sorted(facts.items(), reverse=True):
        if seq in conflicts:
            conflicting += 1
            continue
        if not isinstance(detail, dict) or detail.get("apiCalled") is not False or field not in detail:
            invalid += 1
            continue
        generation = u64(detail.get("generation"))
        known, available = detail.get("capabilitiesKnown"), detail[field]
        if not generation or generation == MAX_U64:
            invalid += 1
            continue
        if known is True and available is False:
            reason = unavailable_reason
        elif known is False and available is None:
            reason = "capability-read-failed"
        else:
            invalid += 1
            continue
        recorded += 1
        if len(recent) < MAX_FINAL_CAPABILITY_VETOES:
            recent.append({"fact": ref, "generation": generation, "reason": reason,
                           "capabilitiesKnown": known, field: available, "apiCalled": False})
    # A classic veto may occur after an actual S0 call. Neither the logged
    # generation nor nearby sequence identifies an attempt or a Windows call.
    return {"scope": "same-writer-journal;sender-local-veto-not-attempt-correlation-or-Windows-evidence",
            "recorded": recorded, "invalidRows": invalid, "otherWriterRows": other_writer,
            "conflictingSequences": conflicting, "recent": recent[::-1]}


def final_button_action_veto_diagnostic(detail, ref):
    if (not isinstance(detail, dict) or detail.get("stage") != FINAL_BUTTON_ACTION_STAGE or
            ("apiCalled" in detail and detail["apiCalled"] is not False)):
        return None
    generation = u64(detail.get("generation"))
    action = detail.get("buttonAction")
    if not generation or generation == MAX_U64 or action not in ("hibernate", "non-sleep-or-unknown"):
        return None
    # This is a local denial, not a Windows call receipt. No matching attempt
    # identity exists in the fact; never join by generation, time or adjacency.
    return {"fact": ref, "generation": generation, "buttonAction": action, "stage": FINAL_BUTTON_ACTION_STAGE}


def timeout_stop_diagnostic(detail, ref, birth):
    if (not isinstance(detail, dict) or detail.get("mandatoryEvidence") is not True or
            detail.get("detailLogsRequired") is not False):
        return None
    reason = detail.get("reason")
    intent = u64(detail.get("originalHumanIntent100ns"))
    if (not isinstance(reason, str) or not re.fullmatch(r"[a-z][a-z0-9-]{0,79}", reason) or
            intent is None or not birth <= intent < MAX_U64):
        return None
    group = next((group for group, reasons in TIMEOUT_STOP_GROUPS.items() if reason in reasons), "other")
    # Native window retirement is neither acceptance of a physical wake nor a
    # Windows sender result. Do not join it to either on timestamp or adjacency.
    return {"fact": ref, "reason": reason, "reasonGroup": group, "originalHumanIntent100ns": str(intent)}


def resume_boundary_stop_kind(event, detail):
    if event == "s0-intent-ignored":
        if isinstance(detail, dict) and detail.get("reason") == "superseded-by-wake":
            return "s0-entry-delivery"
    elif event == "power-resume-ignored":
        if isinstance(detail, dict) and detail.get("reason") == "receipt-before-kernel-entry":
            return "broadcast-admission"
    elif event == "resume-classification-superseded":
        return "held-classification"
    elif event == "resume-classification-consumer-superseded":
        return "classification-delivery"
    elif event == "power-resume-consumer-superseded":
        return "broadcast-delivery"
    elif event == MANUAL_WAKE_DELIVERY_STOP:
        return "manual-s0-delivery"
    return None


def manual_wake_delivery_stop(detail, ref):
    if (not isinstance(detail, dict) or detail.get("mandatoryEvidence") is not True or
            detail.get("automaticReplay") is not False or detail.get("stage") not in MANUAL_WAKE_STOP_STAGES):
        return None
    generation, wake, entry, original, observed = (u64(detail.get(key)) for key in (
        "generation", "eventFileTime100ns", "latestControlEntryFileTime100ns",
        "originalSleepSequence", "observedSleepSequence"))
    if (any(value is None or value == MAX_U64 for value in (generation, wake, entry, original, observed)) or
            not generation or not wake or observed < original):
        return None
    # Other native vetoes (generation, suspend serial or shutdown) may not be
    # identifiable in this marker. Zero entry/sequence is not a missing row.
    return {"fact": ref, "kind": "manual-s0-delivery", "stage": detail["stage"], "generation": generation,
            "eventFileTime100ns": str(wake), "latestControlEntryFileTime100ns": str(entry),
            "originalSleepSequence": original, "observedSleepSequence": observed,
            "laterControlEntryObserved": entry > wake, "nativeSleepSequenceAdvanced": observed > original}


def resume_boundary_stop(event, kind, detail, ref):
    if event == MANUAL_WAKE_DELIVERY_STOP:
        return manual_wake_delivery_stop(detail, ref)
    if kind == "s0-entry-delivery":
        stage = detail.get("stage")
        original = u64(detail.get("eventFileTime100ns"))
        if stage not in ("before-original-intent", "before-lifecycle", "before-publication", "before-pause",
                         "before-follow-up") or not original or original == MAX_U64:
            return None
        # Before-pause can occur after publication. Do not infer rollback or classify the wake.
        return {"fact": ref, "kind": kind, "stage": stage, "eventFileTime100ns": str(original)}
    if (not isinstance(detail, dict) or detail.get("mandatoryEvidence") is not True or
            detail.get("detailLogsRequired") is not False):
        return None
    generation = u64(detail.get("generation"))
    receipt = u64(detail.get("receiptFileTime100ns"))
    entry = u64(detail.get("laterKernelEntryFileTime100ns"))
    if not generation or generation == MAX_U64 or not receipt or entry is None or not receipt < entry < MAX_U64:
        return None
    item = {"fact": ref, "kind": kind, "generation": generation,
            "receiptFileTime100ns": str(receipt), "laterKernelEntryFileTime100ns": str(entry)}
    if kind in ("broadcast-admission", "broadcast-delivery"):
        sequence = u64(detail.get("receiptSequence"))
        if not sequence or sequence == MAX_U64:
            return None
        item["receiptSequence"] = sequence
    if event in RESUME_STOP_STAGES:
        stage = detail.get("stage")
        if stage not in RESUME_STOP_STAGES[event] or detail.get("automaticReplay") is not False:
            return None
        item["stage"] = stage
    # The marker proves only this stop decision in the journal. Earlier
    # consumers, physical button intent, residency and sender are independent.
    return item


def pair_creation_relation(pair, birth):
    start = utc_100ns(pair['entry']['timeUtc'])
    end = utc_100ns(pair.get('exit', pair.get('resume'))['timeUtc'])
    if end < birth:
        return 'ends-before-creation'
    if start < birth:
        return 'crosses-creation'
    return 'starts-at-or-after-creation'


def windows_pair_creation_summary(history, birth):
    counts = {mode: Counter() for mode in ('S0', 'S3', 'S4')}
    s0_stages = {'entered': Counter(), 'not-entered': Counter()}
    for pair in history.get('modernStandbyPairs', ()):
        relation = pair_creation_relation(pair, birth)
        counts['S0'][relation] += 1
        s0_stages[pair['windowsSleepStage']][relation] += 1
    for pair in history.get('classicSleepPairs', ()):
        counts[pair['reportedMode']][pair_creation_relation(pair, birth)] += 1
    return {'scope': 'captured-pairs-compared-to-reported-process-creation-wall-time-only',
            'rawHistoryStatus': history['status'], 'rawCaptureStatus': history.get('captureStatus'),
            'transitionTimeline': history.get('transitionTimeline'),
            # Export and capture timers are monotonic; event XML uses UTC.
            'exportWindowRelation': 'not-established',
            'countsByMode': {mode: dict(bucket) for mode, bucket in counts.items()},
            's0CountsByReportedSleepStage': {stage: dict(bucket) for stage, bucket in s0_stages.items()},
            'versionAttributionProven': False, 'physicalButtonToSleepLatencyProven': False}


def candidate_episode_screening(build, summary):
    package = build.get('candidatePackageBinding', {})
    running = build['runningMarker']['state']
    disk = build['state']
    timeline = (summary['transitionTimeline'] or {}).get('state')
    counts = {mode: bucket.get('starts-at-or-after-creation', 0)
              for mode, bucket in summary['countsByMode'].items()}
    s0 = summary['s0CountsByReportedSleepStage']
    relation = 'starts-at-or-after-creation'
    entered = counts | {'S0': s0['entered'].get(relation, 0)}
    if package.get('state') != 'VERIFIED_LOCAL_PACKAGE_MATCH':
        state = 'NO_VERIFIED_CANDIDATE_PACKAGE'
    elif running == 'RUNNING_MARKER_MISMATCH' or disk == 'EXPORT_DISK_MISMATCH':
        state = 'EXPORT_BUILD_MISMATCH'
    elif running != 'RUNNING_MARKER_MATCH' or disk != 'EXPORT_DISK_MATCH':
        state = 'EXPORT_BUILD_UNCONFIRMED'
    elif timeline != 'ordered-captured-transitions':
        state = 'NO_ORDERED_WINDOWS_TIMELINE'
    elif not any(counts.values()):
        state = 'NO_PAIR_STARTING_AT_OR_AFTER_EXPORTER_CREATION'
    elif not any(entered.values()):
        state = 'ONLY_S0_NOT_ENTERED_PAIRS_AFTER_EXPORTER_CREATION'
    else:
        state = 'MANUAL_EPISODE_REVIEW_REQUIRED'
    return {'state': state, 'candidate': package.get('candidate'),
            'pairsStartingAtOrAfterCreationByMode': counts,
            'sleepEvidencePairsStartingAtOrAfterCreationByMode': entered,
            's0ReportedNotEnteredPairsStartingAtOrAfterCreation': s0['not-entered'].get(relation, 0),
            'exportWindowRelation': summary['exportWindowRelation'],
            'scope': 'offline-triage;wall-time-comparison-only',
            'fieldAcceptanceProven': False}


def s0_button_episode_review(history, beginnings, wakes, conflicts, birth):
    """Join exact original-time receipts; never reconstruct a press or a hardware sleep time."""
    def match(rows):
        if len(rows) == 1:
            generation, ref = rows[0]
            return {"state": "EXACT", "generation": generation, "fact": ref}
        return {"state": "AMBIGUOUS" if rows else "NOT_ESTABLISHED"}

    begins_by_time, wakes_by_time = defaultdict(list), defaultdict(list)
    for seq, (when, generation, ref) in beginnings.items():
        if seq not in conflicts:
            begins_by_time[when].append((generation, ref))
    for generation, rows in wakes.items():
        for when, ref in rows:
            seq = ref["writerSequence"]
            if seq != MAX_U64 and seq not in conflicts:
                wakes_by_time[when].append((generation, ref))

    episodes, earlier = [], 0
    for pair in history.get("modernStandbyPairs", ()):
        entry, exit = pair["entry"], pair["exit"]
        if entry["reason"] != 1 and exit["reason"] != 1:
            continue
        if pair_creation_relation(pair, birth) != "starts-at-or-after-creation":
            earlier += 1
            continue
        began = match(begins_by_time[utc_100ns(entry["timeUtc"])] if entry["reason"] == 1 else ())
        woke = match(wakes_by_time[utc_100ns(exit["timeUtc"])] if exit["reason"] == 1 else ())
        episodes.append({
            "entry": entry, "exit": exit, "windowsSleepStage": pair["windowsSleepStage"],
            "windowsEventInterval100ns": pair["windowsEventInterval100ns"],
            "reportedSleepDurationUs": pair["reportedSleepDurationUs"],
            "reportedFirstDripsEntryUs": pair["reportedFirstDripsEntryUs"],
            "sameWriterEntryActivityReceipt": began, "sameWriterAcceptedWakeReceipt": woke,
            "receiptGenerationsAgree": (began["generation"] == woke["generation"]
                                        if began["state"] == woke["state"] == "EXACT" else None),
        })
    return {"scope": "closed Windows S0 pairs with reason 1 on either endpoint; exact original-time "
                     "same-writer receipts; not physical key-to-sleep latency or proof of no resleep",
            "fieldAcceptanceProven": False, "physicalButtonToSleepLatencyProven": False,
            "earlierOrCrossingPairCount": earlier, "episodes": episodes}


def screen_off_windows_correlation(history, journal, birth):
    # 507 counters alone have no entry reason. Use only the existing proven
    # captured pair, and only exact timestamps, reasons and accounting for the join.
    # Neither side identifies an operator or proves which power action was sent.
    def key(entry, exit, entry_reason, exit_reason, screen_off, duration):
        return (entry, exit, entry_reason, exit_reason, screen_off, duration)

    facts = defaultdict(list)
    for session, row in journal:
        detail = row["details"]
        facts[key(int(session["entry100ns"]), int(session["exit100ns"]), detail["entryReason"],
                  detail["exitReason"], session["screenOffUs"], session["sessionUs"])].append(session["fact"])
    long_exits = {row["recordId"]: row for row in history.get("longScreenOffWithoutSleepExits", ())}
    stages = defaultdict(Counter)
    pairs = []
    for pair in history.get("modernStandbyPairs", ()):
        entry, exit = pair["entry"], pair["exit"]
        stage = pair["windowsSleepStage"]
        stages[stage][str(entry["reason"]) if entry["reason"] is not None else "unknown"] += 1
        raw_exit = long_exits.get(exit["recordId"])
        if stage != "not-entered" or raw_exit is None:
            continue
        screen_off, duration = raw_exit["screenOffDurationUs"], raw_exit["sessionDurationUs"]
        match_key = key(utc_100ns(entry["timeUtc"]), utc_100ns(exit["timeUtc"]),
                        entry["reason"], exit["reason"], screen_off, duration)
        relation = pair_creation_relation(pair, birth)
        # A matching journal row written after startup can describe old events.
        matches = facts.get(match_key, ()) if relation == 'starts-at-or-after-creation' else ()
        pairs.append({"entry": entry, "exit": exit, "screenOffUs": screen_off, "sessionUs": duration,
                      "exporterCreationRelation": relation,
                      "journalMatch": ("EXACT" if len(matches) == 1 else
                                       "AMBIGUOUS" if matches else "NOT_ESTABLISHED"),
                      "journalFact": matches[0] if len(matches) == 1 else None})
    return {"scope": "captured-closed-s0-windows-pairs-and-export-writer;not-button-intent-residency-latency-or-absence-of-calls",
            "rawHistoryStatus": history["status"], "rawCaptureStatus": history.get("captureStatus"),
            "entryReasonsByStage": {stage: dict(reasons) for stage, reasons in stages.items()},
            "rawLongExitCount": len(long_exits), "pairedLongExitCount": len(pairs),
            "verifiedJournalSessionCount": len(journal),
            "exactMatches": sum(pair["journalMatch"] == "EXACT" for pair in pairs), "pairs": pairs}


def game_recovery_diagnostic(records, conflicts, other_writer, unsequenced):
    """Correlate only exact, unambiguous logged targets. Never infer gameplay or entry."""
    groups = {event: defaultdict(list) for event in GAME_RECOVERY_EVENTS}
    counts = Counter()
    for sequence, (event, detail, ref) in records.items():
        if sequence in conflicts:
            counts["conflictingSequences"] += 1
            continue
        if not isinstance(detail, dict):
            counts["invalidRows"] += 1
            continue
        generation = u64(detail.get("generation"))
        pid = u64(detail.get("pid"))
        birth = u64(detail.get("processCreated"), string=True)
        attempt = u64(detail.get("attempt"))
        if not generation or not pid or pid > 0xffffffff or not birth or (event != GAME_PAUSE and not attempt):
            counts["invalidRows"] += 1
            continue
        key = (generation, pid, birth)
        if event != GAME_PAUSE:
            key += (attempt,)
        groups[event][key].append((sequence, detail, ref))
        counts[event] += 1

    chains = []
    for key, confirmations in groups[GAME_CONFIRMED].items():
        attempts = groups[GAME_ATTEMPT].get(key, ())
        if len(confirmations) != 1 or len(attempts) > 1:
            counts["ambiguousConfirmationKeys"] += 1
            continue
        if not attempts:
            counts["unpairedConfirmations"] += 1
            continue
        at, attempt, attempt_ref = attempts[0]
        done, confirmation, confirmation_ref = confirmations[0]
        owner = u64(attempt.get("sleepOwnerGeneration"))
        elapsed = u64(attempt.get("elapsedMs"))
        same_observation = (at < done and elapsed is not None and elapsed == u64(confirmation.get("elapsedMs")) and
                            type(attempt.get("final")) is bool and attempt["final"] is confirmation.get("final"))
        positive_basis = ((confirmation.get("basis") == "current-attempt-zero-suspend-counts" and
                           attempt.get("apiAccepted") is True and attempt.get("confirmationOnly") is False) or
                          (confirmation.get("basis") == "prior-action-zero-suspend-counts" and
                           attempt.get("apiAccepted") is False and attempt.get("confirmationOnly") is True))
        if not (same_observation and owner and attempt.get("owner") == "sleep" and positive_basis and
                attempt.get("ready") is True and attempt.get("sameSession") is True and
                attempt.get("threadStateKnown") is True and u64(attempt.get("threads")) and
                u64(attempt.get("suspendedThreads")) == 0 and confirmation.get("markerRemoved") is True):
            counts["notConfirmedSleepLeasePairs"] += 1
            continue
        counts["correlatedSleepLeaseConfirmations"] += 1
        pauses = groups[GAME_PAUSE].get((owner, key[1], key[2]), ())
        pause_ref = None
        if len(pauses) == 1 and pauses[0][0] < at:
            _, pause, ref = pauses[0]
            if (u64(pause.get("schemaVersion")) == 1 and pause.get("paused") is True and
                    u64(pause.get("candidatePid")) == key[1]):
                pause_ref = ref
                counts["withEarlierExactPauseReceipt"] += 1
        chains.append((done, {"generation": key[0], "pid": key[1], "processCreated100ns": str(key[2]),
                              "attempt": key[3], "sleepOwnerGeneration": owner,
                              "basis": confirmation["basis"], "apiAcceptedThisAttempt": attempt["apiAccepted"],
                              "pauseReceipt": pause_ref, "attemptReceipt": attempt_ref,
                              "confirmReceipt": confirmation_ref}))
    names = ("invalidRows", "conflictingSequences", "ambiguousConfirmationKeys", "unpairedConfirmations",
             "notConfirmedSleepLeasePairs", "correlatedSleepLeaseConfirmations", "withEarlierExactPauseReceipt")
    return {"scope": "same-writer;exact-game-birth;logged-native-leases-not-physical-sleep-or-usable-gameplay",
            "recorded": {event: counts[event] for event in GAME_RECOVERY_EVENTS},
            **{name: counts[name] for name in names}, "otherWriterRows": other_writer,
            "unsequencedRows": unsequenced,
            "recent": [chain for _, chain in sorted(chains)[-MAX_GAME_RECOVERY_CHAINS:]]}


def audit(path, *, candidate_path=None, candidate_receipt_path=None):
    if candidate_receipt_path is not None and candidate_path is None:
        raise ValueError("candidate receipt requires a candidate package")
    candidate = candidate_native(candidate_path) if candidate_path is not None else None
    receipt_binding = bind_candidate_receipt(candidate, candidate_receipt_path) if candidate_receipt_path is not None else None
    with archive_source(path) as file:
        file.seek(0)
        archive_size, archive_hash, _ = bounded_hash(file, MAX_ZIP_BYTES)
        file.seek(0)
        with ZipFile(file) as archive:
            manifest = member(archive, "YeManCC-export-manifest.txt").decode("utf-8-sig")
            logs = [(name, member(archive, name, optional=name.endswith(".previous")))
                    for name in ("sleep-facts.log.previous", "sleep-facts.log")]
            auxiliary_report, selected_evidence = report_receipt(archive)
            running_receipt = read_running_receipt(archive)
        kernel_history = read_kernel_history(file)
        verify_archive_unchanged(file, archive_size, archive_hash, "source")
    fields, disputed_native_fields = {}, set()
    for line in manifest.splitlines():
        key, sep, value = line.partition("=")
        if sep and key in {"appVersion", "processId", "exportOperation"}:
            if key in fields:
                raise ValueError("duplicated exporter identity field")
            fields[key] = value
        elif sep and key in NATIVE_IDENTITY_FIELDS:
            if key in fields:
                disputed_native_fields.add(key)
            else:
                fields[key] = value
    build = build_comparison(fields, disputed_native_fields, candidate)
    if receipt_binding is not None:
        build["candidatePackageBinding"] = receipt_binding
    operation = load_json(fields.get("exportOperation", "{}"))
    if not isinstance(operation, dict):
        raise ValueError("export operation is not an object")
    pid = u64(operation.get("writerPid"))
    birth = u64(operation.get("writerProcessCreation100ns"), string=True)
    if not pid or not birth or u64(fields.get("processId"), string=True) != pid:
        raise ValueError("exporter PID and process creation identity not proven")
    build["runningMarker"] = running_comparison(running_receipt, operation, pid, birth, candidate)
    counts = dict(writerRows=0, otherWriterRows=0, malformedRows=0, duplicateRows=0,
                  invalidRows=0, untimedWakes=0, dispatchOnlyRows=0, routeRows=0,
                  calls=0, callsWithoutIntentAnchor=0, stagedCalls=0, longScreenOffSequenceConflicts=0)
    wakes, calls, seen, s0_button_beginnings = {}, {}, {}, {}
    retry_summaries = {}
    timeout_due_rows = {}
    timeout_stops, timeout_stop_unsequenced, timeout_stop_other_writer = {}, 0, 0
    game_recovery_rows, game_recovery_unsequenced, game_recovery_other_writer = {}, 0, 0
    retry_summary_unsequenced = 0
    ambiguous_serials = set()
    long_sessions, journal_sequences, sequence_conflicts = {}, {}, set()
    broadcasts, receipt_vetoes, admission_vetoes = {}, {}, {}
    admission_unsequenced = 0
    final_capability_vetoes = {event: {} for event in FINAL_CAPABILITY_VETO_FIELDS}
    final_capability_unsequenced = dict.fromkeys(FINAL_CAPABILITY_VETO_FIELDS, 0)
    final_capability_other_writer = dict.fromkeys(FINAL_CAPABILITY_VETO_FIELDS, 0)
    button_vetoes, button_veto_unsequenced, button_veto_other_writer = {}, 0, 0
    handoff_rejections, handoff_unsequenced, handoff_other_writer = {}, 0, 0
    ac_segments, ac_unsequenced, ac_other_writer = {}, 0, 0
    idle_exits, idle_unsequenced, idle_other_writer = {}, 0, 0
    late_idle_exits, late_idle_unsequenced, late_idle_other_writer = {}, 0, 0
    window_vetoes, window_veto_unsequenced, window_veto_other_writer = {}, 0, 0
    resume_stops, resume_stop_unsequenced, resume_stop_other_writer = {}, 0, 0
    events = {"s0-user-wake-accepted", "sleep-request-dispatch", "sleep-request-route-result", LONG_SCREEN_OFF}
    for name, data in logs:
        for number, line in enumerate(data.splitlines(), 1):
            if not line.strip():
                continue
            try:
                row = load_json(line.decode("utf-8-sig")) if len(line) <= MAX_LINE_BYTES else None
                if not isinstance(row, dict):
                    raise ValueError("not a bounded JSON object")
            except (ValueError, RecursionError):
                counts["malformedRows"] += 1
                continue
            event, detail = row.get("event"), row.get("details")
            window_veto_kind = s0_window_veto_kind(event, detail)
            resume_stop_kind = resume_boundary_stop_kind(event, detail)
            idle_marker = has_idle_display_marker(event, detail)
            late_reason = detail.get("reason") if event == "s0-wake-ignored" and isinstance(detail, dict) else None
            late_idle_marker = isinstance(late_reason, str) and late_reason in LATE_IDLE_DISPLAY_REASONS
            if (u64(row.get("writerPid")), u64(row.get("writerProcessCreation100ns"), string=True)) != (pid, birth):
                counts["otherWriterRows"] += 1
                if row.get("event") == LONG_SCREEN_OFF_AC_SEGMENT:
                    ac_other_writer += 1
                elif row.get("event") == HIBERNATE_HANDOFF_REJECTED:
                    handoff_other_writer += 1
                elif idle_marker:
                    idle_other_writer += 1
                elif late_idle_marker:
                    late_idle_other_writer += 1
                if isinstance(event, str) and event in FINAL_CAPABILITY_VETO_FIELDS:
                    final_capability_other_writer[event] += 1
                if event == BUTTON_ACTION_VETO:
                    button_veto_other_writer += 1
                if event == TIMEOUT_STOP:
                    timeout_stop_other_writer += 1
                if event in GAME_RECOVERY_EVENTS:
                    game_recovery_other_writer += 1
                if window_veto_kind:
                    window_veto_other_writer += 1
                if resume_stop_kind:
                    resume_stop_other_writer += 1
                continue
            counts["writerRows"] += 1
            seq = u64(row.get("writerSequence"))
            if seq and journal_sequences.setdefault(seq, line) != line:
                sequence_conflicts.add(seq)
            ref = {"member": name, "line": number, "writerSequence": seq}
            if (event == "sleep-activity-evidence" and seq and seq != MAX_U64 and isinstance(detail, dict) and
                    u64(detail.get("schemaVersion")) == 1 and detail.get("boundary") == "begin" and
                    detail.get("source") == "power-button-506" and u64(detail.get("eventReason")) == 1 and
                    detail.get("physicalPowerAssessment") == "UNKNOWN" and detail.get("powerActionAuthorized") is False):
                when, generation = u64(detail.get("originalHumanIntent100ns")), u64(detail.get("generation"))
                observed = detail.get("observed")
                observed_at = u64(observed.get("observedFileTime100ns")) if isinstance(observed, dict) else None
                if when and generation and generation == u64(detail.get("currentGeneration")) and observed_at and observed_at >= when >= birth:
                    s0_button_beginnings.setdefault(seq, (when, generation, ref))
            if event in GAME_RECOVERY_EVENTS:
                if seq and seq != MAX_U64:
                    game_recovery_rows.setdefault(seq, (event, detail, ref))
                else:
                    game_recovery_unsequenced += 1
            if event == TIMEOUT_STOP:
                if seq and seq != MAX_U64:
                    timeout_stops.setdefault(seq, (detail, ref))
                else:
                    timeout_stop_unsequenced += 1
            if event == "sleep-timeout-due" and seq and seq != MAX_U64 and isinstance(detail, dict):
                generation = u64(detail.get("generation"))
                origin = u64(detail.get("originalHumanIntent100ns"))
                observed = u64(detail.get("observedAt100ns"))
                elapsed = u64(detail.get("elapsedMs"))
                if (generation and origin and observed and observed > origin and
                        elapsed == (observed - origin) // 10000 and 240000 <= elapsed < 270000 and
                        detail.get("physicalPowerAssessment") == "UNKNOWN"):
                    timeout_due_rows.setdefault(seq, (generation, origin, observed, ref))
            if (event == "sleep-retry-request" and isinstance(detail, dict) and
                    ("windowsCallOutcome" in detail or "windowsCallSerial" in detail)):
                if seq and seq != MAX_U64:
                    retry_summaries.setdefault(seq, (detail, ref))
                else:
                    retry_summary_unsequenced += 1
            if isinstance(event, str) and event in FINAL_CAPABILITY_VETO_FIELDS:
                if seq and seq != MAX_U64:
                    final_capability_vetoes[event].setdefault(seq, (detail, ref))
                else:
                    final_capability_unsequenced[event] += 1
            if event == BUTTON_ACTION_VETO:
                if seq and seq != MAX_U64:
                    button_vetoes.setdefault(seq, (detail, ref))
                else:
                    button_veto_unsequenced += 1
            if window_veto_kind:
                if seq and seq != MAX_U64:
                    window_vetoes.setdefault(seq, (window_veto_kind, detail, ref))
                else:
                    window_veto_unsequenced += 1
            if resume_stop_kind:
                if seq and seq != MAX_U64:
                    resume_stops.setdefault(seq, (event, resume_stop_kind, detail, ref))
                else:
                    resume_stop_unsequenced += 1
            if idle_marker:
                if seq and seq != MAX_U64:
                    idle_exits.setdefault(seq, (detail, ref))
                else:
                    idle_unsequenced += 1
            if late_idle_marker:
                if seq and seq != MAX_U64:
                    late_idle_exits.setdefault(seq, (detail, ref))
                else:
                    late_idle_unsequenced += 1
            if event == LONG_SCREEN_OFF_AC_SEGMENT:
                if seq and seq != MAX_U64:
                    ac_segments.setdefault(seq, (row, ref))
                else:
                    ac_unsequenced += 1
                continue
            if event == RETRY_ADMISSION_VETO:
                if seq:
                    admission_vetoes.setdefault(seq, (detail, ref))
                else:
                    admission_unsequenced += 1
            if event == HIBERNATE_HANDOFF_REJECTED:
                if seq and seq != MAX_U64:
                    handoff_rejections.setdefault(seq, (detail, ref))
                else:
                    handoff_unsequenced += 1
            if seq and isinstance(detail, dict):
                if event == "power-broadcast" and (receipt_seq := u64(detail.get("receiptSequence"))):
                    broadcasts.setdefault(receipt_seq, {}).setdefault(seq, (detail, ref))
                elif event == "s0-wake-ignored" and detail.get("reason") == SLEEP_RECEIPT_VETO:
                    receipt_vetoes.setdefault(seq, (detail, ref))
            if not isinstance(event, str) or event not in events:
                continue
            generation = u64(detail.get("generation")) if isinstance(detail, dict) else None
            if not seq or not generation:
                counts["invalidRows"] += 1
                continue
            if event == LONG_SCREEN_OFF:
                if journal_sequences[seq] != line or seq in long_sessions:
                    counts["duplicateRows" if journal_sequences[seq] == line else "invalidRows"] += 1
                    continue
                session = long_screen_off(row, detail, generation, ref)
                if session is None:
                    counts["invalidRows"] += 1
                else:
                    long_sessions[seq] = (session, row)
                continue
            if seq in seen:
                counts["duplicateRows" if seen[seq] == line else "invalidRows"] += 1
                continue
            seen[seq] = line
            if event == "s0-user-wake-accepted":
                when = u64(detail.get("eventFileTime100ns"))
                if when is None:
                    counts["invalidRows"] += 1
                elif not when:
                    counts["untimedWakes"] += 1
                else:
                    wakes.setdefault(generation, []).append((when, ref))
            elif event == "sleep-request-dispatch":
                counts["dispatchOnlyRows"] += 1
            else:
                attempts = detail.get("attempts")
                if detail.get("hibernate") is not False or not isinstance(attempts, list) or len(attempts) > 2:
                    counts["invalidRows"] += 1
                    continue
                counts["routeRows"] += 1
                intent = u64(detail.get("retryIntentFileTime100ns"))
                staged = detail.get("staged")
                for step in attempts:
                    if isinstance(step, dict) and "apiCall" in step and step["apiCall"] is None:
                        continue
                    call = step.get("apiCall") if isinstance(step, dict) else None
                    if not isinstance(call, dict) or step.get("invoked") is not True:
                        counts["invalidRows"] += 1
                        continue
                    serial = u64(call.get("callSerial"))
                    pre = u64(call.get("preflightFileTime"))
                    returned = u64(call.get("returnedFileTime"))
                    error = u64(call.get("win32Error"))
                    if (not serial or not pre or not returned or u64(call.get("generation")) != generation or
                            u64(call.get("notificationSequence")) is None or error is None or error > 0xFFFFFFFF or
                            type(call.get("accepted")) is not bool or (call["accepted"] and error != 0)):
                        counts["invalidRows"] += 1
                        continue
                    if serial in calls:
                        ambiguous_serials.add(serial)
                        counts["invalidRows"] += 1
                        continue
                    counts["calls"] += 1
                    if staged is True:
                        counts["stagedCalls"] += 1
                    elif staged is not False or not intent:
                        counts["callsWithoutIntentAnchor"] += 1
                    calls[serial] = (generation, intent if staged is False else None, pre, returned, ref,
                                     call["accepted"], staged)
    # Rotation may repeat identical rows, but neither side of a disputed
    # writer sequence (or a multiply claimed call serial) can anchor a finding.
    counts["retryJournalSequenceConflicts"] = len(sequence_conflicts.intersection(seen))
    counts["ambiguousCallSerials"] = len(ambiguous_serials)
    findings, late_journal = [], []
    for serial, (generation, intent, pre, returned, ref, _, _) in sorted(calls.items()):
        if serial in ambiguous_serials or ref["writerSequence"] in sequence_conflicts or not intent or not intent < pre <= returned:
            continue
        late_match = None
        for when, wake_ref in wakes.get(generation, []):
            if wake_ref["writerSequence"] in sequence_conflicts or not intent < when < pre:
                continue
            match = {"kind": "possible-old-retry-after-manual-wake", "generation": generation,
                     "callSerial": serial, "retryIntent100ns": str(intent), "wake100ns": str(when),
                     "preflight100ns": str(pre), "wake": wake_ref, "route": ref}
            if wake_ref["writerSequence"] < ref["writerSequence"]:
                findings.append(match)
                break
            # The route is logged after the API returns, while the accepted
            # wake is logged by the window consumer. Neither journal sequence
            # tells us when the callback published the manual veto.
            if late_match is None:
                late_match = dict(match, kind="possible-old-retry-after-manual-wake-late-journal")
        else:
            if late_match is not None:
                late_journal.append(late_match)
    retry_outcomes = dict.fromkeys(("not-called", "accepted-pending-confirmation", "rejected"), 0)
    timeout_due_by_intent = defaultdict(list)
    for generation, origin, observed, ref in timeout_due_rows.values():
        timeout_due_by_intent[generation, origin].append((observed, ref))
    retry_invalid, retry_unverified, retry_conflicts = retry_summary_unsequenced, 0, 0
    recent_retry_summaries = []
    for seq, (detail, ref) in sorted(retry_summaries.items(), reverse=True):
        if seq in sequence_conflicts:
            retry_conflicts += 1
            continue
        outcome = detail.get("windowsCallOutcome")
        serial = u64(detail.get("windowsCallSerial"))
        if (not isinstance(outcome, str) or outcome not in retry_outcomes or
                (outcome == "not-called" and ("windowsCallSerial" not in detail or
                                             detail["windowsCallSerial"] is not None)) or
                (outcome != "not-called" and (not serial or serial == MAX_U64))):
            retry_invalid += 1
            continue
        route_ref = None
        timing = None
        if outcome != "not-called":
            call = calls.get(serial)
            if call is None or serial in ambiguous_serials:
                retry_unverified += 1
                continue
            generation, intent, pre, returned, route_ref, accepted, staged = call
            route_seq = route_ref["writerSequence"]
            if (route_seq in sequence_conflicts or route_seq >= seq or pre > returned or staged is not False or
                    accepted != (outcome == "accepted-pending-confirmation")):
                retry_unverified += 1
                continue
            if detail.get("kind") == "sleep-timeout":
                due = timeout_due_by_intent.get((generation, intent), ())
                if len(due) == 1:
                    observed, due_ref = due[0]
                    due_seq = due_ref["writerSequence"]
                    if due_seq not in sequence_conflicts and due_seq < route_seq and observed <= pre:
                        timing = {"due": due_ref, "dueObserved100ns": str(observed),
                                  "preflight100ns": str(pre), "dueToPreflightMs": (pre - observed) // 10000}
        retry_outcomes[outcome] += 1
        if len(recent_retry_summaries) < 32:
            recent_retry_summaries.append({"outcome": outcome, "callSerial": serial,
                                           "summary": ref, "route": route_ref, "timeoutDueToPreflight": timing})
    verified_long_sessions, long_session_rows = [], []
    selected_row = json.dumps(selected_evidence, sort_keys=True) if isinstance(selected_evidence, dict) else None
    for seq, (session, row) in sorted(long_sessions.items()):
        if seq in sequence_conflicts:
            counts["longScreenOffSequenceConflicts"] += 1
            continue
        verified_long_sessions.append(session)
        long_session_rows.append((session, row))
        # The receipt embeds a journal row, not the Windows event or its report
        # coverage. Compare the whole row with type-preserving JSON serialization.
        if selected_row is not None and json.dumps(row, sort_keys=True) == selected_row:
            auxiliary_report["selectedJournalFact"] = session["fact"]
    receipt_matches = [receipt_correlation(receipt_vetoes[seq], broadcasts, sequence_conflicts)
                       for seq in sorted(receipt_vetoes)[-MAX_RECEIPT_CORRELATIONS:]]
    admission_count = admission_conflicts = 0
    admission_invalid = admission_unsequenced
    recent_admissions = []
    for seq, (detail, ref) in sorted(admission_vetoes.items(), reverse=True):
        if seq in sequence_conflicts:
            admission_conflicts += 1
            continue
        item = retry_admission_diagnostic(detail, ref)
        if item is None:
            admission_invalid += 1
        else:
            admission_count += 1
            if len(recent_admissions) < MAX_ADMISSION_VETOES:
                recent_admissions.append(item)
    final_capability_reports = {
        event: final_capability_veto_report(event, facts, final_capability_unsequenced[event],
                                            final_capability_other_writer[event], sequence_conflicts)
        for event, facts in final_capability_vetoes.items()
    }
    button_veto_count = button_veto_conflicts = button_veto_unstaged = 0
    button_veto_invalid = button_veto_unsequenced
    recent_button_vetoes = []
    for seq, (detail, ref) in sorted(button_vetoes.items(), reverse=True):
        if seq in sequence_conflicts:
            button_veto_conflicts += 1
            continue
        if isinstance(detail, dict) and "stage" not in detail:
            # Earlier sender vetoes have no stage. Do not promote these to final.
            button_veto_unstaged += 1
            continue
        item = final_button_action_veto_diagnostic(detail, ref)
        if item is None:
            button_veto_invalid += 1
            continue
        button_veto_count += 1
        if len(recent_button_vetoes) < MAX_FINAL_BUTTON_ACTION_VETOES:
            recent_button_vetoes.append(item)
    timeout_stop_groups = dict.fromkeys((*TIMEOUT_STOP_GROUPS, "other"), 0)
    timeout_stop_conflicts, timeout_stop_invalid = 0, timeout_stop_unsequenced
    recent_timeout_stops = []
    for seq, (detail, ref) in sorted(timeout_stops.items(), reverse=True):
        if seq in sequence_conflicts:
            timeout_stop_conflicts += 1
            continue
        item = timeout_stop_diagnostic(detail, ref, birth)
        if item is None:
            timeout_stop_invalid += 1
            continue
        timeout_stop_groups[item["reasonGroup"]] += 1
        if len(recent_timeout_stops) < MAX_TIMEOUT_STOPS:
            recent_timeout_stops.append(item)
    window_veto_count = window_veto_conflicts = 0
    window_veto_invalid = window_veto_unsequenced
    recent_window_vetoes = []
    for seq, (kind, detail, ref) in sorted(window_vetoes.items(), reverse=True):
        if seq in sequence_conflicts:
            window_veto_conflicts += 1
            continue
        item = s0_window_veto_diagnostic(kind, detail, ref)
        if item is None:
            window_veto_invalid += 1
            continue
        window_veto_count += 1
        if len(recent_window_vetoes) < MAX_S0_WINDOW_VETOES:
            recent_window_vetoes.append(item)
    resume_stop_count = resume_stop_conflicts = 0
    resume_stop_invalid = resume_stop_unsequenced
    recent_resume_stops = []
    for seq, (event, kind, detail, ref) in sorted(resume_stops.items(), reverse=True):
        if seq in sequence_conflicts:
            resume_stop_conflicts += 1
            continue
        item = resume_boundary_stop(event, kind, detail, ref)
        if item is None:
            resume_stop_invalid += 1
            continue
        resume_stop_count += 1
        if len(recent_resume_stops) < MAX_RESUME_BOUNDARY_STOPS:
            recent_resume_stops.append(item)
    # Match retained acceptance records by the original FILETIME and generation,
    # never by log adjacency. Retain at most two earlier witnesses per identity
    # (uniqueness is already disproven at two), without scanning per stop.
    manual_items = [item for item in recent_resume_stops if item["kind"] == "manual-s0-delivery"]
    if manual_items:
        manual_keys = set((item["generation"], int(item["eventFileTime100ns"])) for item in manual_items)
        accepted = defaultdict(list)
        for generation in {key[0] for key in manual_keys}:
            for when, ref in wakes.get(generation, ()):
                key = (generation, when)
                seq = ref["writerSequence"]
                if key in manual_keys and seq not in sequence_conflicts and seq != MAX_U64:
                    earliest = accepted[key]
                    earliest[:] = sorted((*earliest, ref), key=lambda r: r["writerSequence"])[:2]
        for item in manual_items:
            matches = [ref for ref in accepted[(item["generation"], int(item["eventFileTime100ns"]))]
                       if ref["writerSequence"] < item["fact"]["writerSequence"]]
            item["earlierAcceptedWake"] = ("NOT_APPLICABLE_BEFORE_COMMIT" if item["stage"] in ("before-manual-commit", "before-intent-retirement") else
                                           "EXACT_RETAINED" if len(matches) == 1 else
                                           "AMBIGUOUS" if matches else "NOT_ESTABLISHED")
            if item["earlierAcceptedWake"] == "EXACT_RETAINED":
                item["acceptedWakeFact"] = matches[0]
    handoff_count = handoff_conflicts = 0
    handoff_invalid = handoff_unsequenced
    recent_handoffs = []
    for seq, (detail, ref) in sorted(handoff_rejections.items(), reverse=True):
        if seq in sequence_conflicts:
            handoff_conflicts += 1
            continue
        item = hibernate_handoff_diagnostic(detail, ref)
        if item is None:
            handoff_invalid += 1
            continue
        handoff_count += 1
        if len(recent_handoffs) < MAX_HANDOFF_REJECTIONS:
            recent_handoffs.append(item)
    ac_count = ac_conflicts = 0
    ac_invalid = ac_unsequenced
    recent_ac_segments = []
    for seq, (row, ref) in sorted(ac_segments.items(), reverse=True):
        if seq in sequence_conflicts:
            ac_conflicts += 1
            continue
        detail = row.get("details")
        item = None
        if isinstance(detail, dict):
            generation = u64(detail.get("generation"))
            item = long_screen_off(row, detail, generation, ref, continuing_ac_segment=True)
        if item is None:
            ac_invalid += 1
            continue
        ac_count += 1
        if len(recent_ac_segments) < MAX_AC_SEGMENT_FACTS:
            item.update(entryReason=detail["entryReason"], exitReason=28, sessionContinues=True,
                        windowsPowerStateAc=True)
            recent_ac_segments.append(item)
    idle_count = idle_conflicts = 0
    idle_invalid = idle_unsequenced
    recent_idle_exits = []
    for seq, (detail, ref) in sorted(idle_exits.items(), reverse=True):
        if seq in sequence_conflicts:
            idle_conflicts += 1
            continue
        item = idle_display_exit_diagnostic(detail, ref)
        if item is None:
            idle_invalid += 1
            continue
        idle_count += 1
        if len(recent_idle_exits) < MAX_IDLE_DISPLAY_EXITS:
            recent_idle_exits.append(item)
    late_idle_count = late_idle_conflicts = 0
    late_idle_invalid = late_idle_unsequenced
    recent_late_idle = []
    for seq, (detail, ref) in sorted(late_idle_exits.items(), reverse=True):
        if seq in sequence_conflicts:
            late_idle_conflicts += 1
            continue
        item = late_idle_display_diagnostic(detail, ref)
        if item is None:
            late_idle_invalid += 1
            continue
        late_idle_count += 1
        if len(recent_late_idle) < MAX_IDLE_DISPLAY_EXITS:
            recent_late_idle.append(item)
    pair_summary = windows_pair_creation_summary(kernel_history, birth)
    return {"schema": 1, "zipSha256": archive_hash, "exporterVersion": fields.get("appVersion"),
            "retryAdmissionDiagnostics": {
                "scope": "same-writer-journal;ticket-local-veto-not-sender-or-Windows-evidence",
                "recorded": admission_count, "invalidRows": admission_invalid,
                "conflictingSequences": admission_conflicts, "recent": recent_admissions[::-1]},
            "idleDisplayExitDiagnostics": {
                "scope": "same-writer-journal;native-display-only-denial-not-physical-sleep-or-sender-evidence",
                "recorded": idle_count, "invalidRows": idle_invalid, "otherWriterRows": idle_other_writer,
                "conflictingSequences": idle_conflicts, "recent": recent_idle_exits[::-1]},
            "lateIdleDisplayExitDiagnostics": {
                "scope": "same-writer-journal;stage-local-denial-not-publication-rollback-or-physical-sleep-evidence",
                "recorded": late_idle_count, "invalidRows": late_idle_invalid, "otherWriterRows": late_idle_other_writer,
                "conflictingSequences": late_idle_conflicts, "recent": recent_late_idle[::-1]},
            "finalS0CapabilityVetoDiagnostics": final_capability_reports[FINAL_S0_CAPABILITY_VETO],
            "finalClassicCapabilityVetoDiagnostics": final_capability_reports[FINAL_CLASSIC_CAPABILITY_VETO],
            "finalButtonActionVetoDiagnostics": {
                "scope": "same-writer-journal;exact-final-stage-local-veto-not-attempt-correlation-or-Windows-evidence",
                "recorded": button_veto_count, "invalidRows": button_veto_invalid, "unstagedRows": button_veto_unstaged,
                "otherWriterRows": button_veto_other_writer, "conflictingSequences": button_veto_conflicts,
                "recent": recent_button_vetoes[::-1]},
            "gameRecoveryDiagnostics": game_recovery_diagnostic(
                game_recovery_rows, sequence_conflicts, game_recovery_other_writer, game_recovery_unsequenced),
            "timeoutStopDiagnostics": {
                "scope": "same-writer-journal;window-retirement-not-proof-of-wake-sleep-or-Windows-call",
                "recorded": sum(timeout_stop_groups.values()), "reasonGroups": timeout_stop_groups,
                "invalidRows": timeout_stop_invalid, "otherWriterRows": timeout_stop_other_writer,
                "conflictingSequences": timeout_stop_conflicts, "recent": recent_timeout_stops[::-1]},
            "s0WindowVetoDiagnostics": {
                "scope": "same-writer-journal;window-denial-not-original-wake-or-sender-proof",
                "recorded": window_veto_count, "invalidRows": window_veto_invalid,
                "otherWriterRows": window_veto_other_writer, "conflictingSequences": window_veto_conflicts,
                "recent": recent_window_vetoes[::-1]},
            "resumeBoundaryStopDiagnostics": {
                "scope": "same-writer-journal;stage-local-entry-or-resume-stop-not-rollback-wake-residency-or-sender-proof",
                "recorded": resume_stop_count, "invalidRows": resume_stop_invalid,
                "otherWriterRows": resume_stop_other_writer, "conflictingSequences": resume_stop_conflicts,
                "recent": recent_resume_stops[::-1]},
            "hibernateHandoffDiagnostics": {
                "scope": "same-writer-journal;rejected-callback-only-not-s4-completion-or-sender-evidence",
                "recorded": handoff_count, "invalidRows": handoff_invalid, "otherWriterRows": handoff_other_writer,
                "conflictingSequences": handoff_conflicts, "recent": recent_handoffs[::-1]},
            "longScreenOffAcSegments": {
                "scope": "same-writer-journal;continuing-ac-segment-only",
                "recorded": ac_count, "invalidRows": ac_invalid, "otherWriterRows": ac_other_writer,
                "conflictingSequences": ac_conflicts, "recent": recent_ac_segments[::-1]},
            "sleepReceiptDiagnostics": {"scope": "same-writer-journal;process-receipt-not-original-Windows-event",
                                        "vetoRows": len(receipt_vetoes), "recent": receipt_matches},
            "suspendDispatchTiming": suspend_dispatch_timing(running_receipt, operation, pid),
            "retryWindowsCallDiagnostics": {
                "scope": "same-writer-retry-summary;not-called-is-reported-only;no-sleep-confirmation",
                "outcomes": retry_outcomes, "invalidRows": retry_invalid, "unverifiedRows": retry_unverified,
                "conflictingSequences": retry_conflicts, "recent": recent_retry_summaries[::-1]},
            "buildComparison": build,
            "writer": {"pid": pid, "creation100ns": str(birth)}, "counts": counts,
            "timedWakeRows": sum(map(len, wakes.values())), "findings": findings,
            "lateJournalCorrelations": late_journal,
            "longScreenOffSessions": verified_long_sessions, "auxiliaryPowerReport": auxiliary_report,
            "windowsPairCreationSummary": pair_summary,
            "candidateEpisodeScreening": candidate_episode_screening(build, pair_summary),
            "sameWriterS0PowerButtonReview": s0_button_episode_review(
                kernel_history, s0_button_beginnings, wakes, sequence_conflicts, birth),
            "longScreenOffWindowsCorrelation": screen_off_windows_correlation(kernel_history, long_session_rows, birth),
            "status": ("CANDIDATE_CONFLICT" if findings else
                       "LATE_JOURNAL_CORRELATION" if late_journal else "NO_CONFLICT_ESTABLISHED"),
            "claims": {"installedBuildProven": False, "windowsEventCorroborated": False,
                       "physicalSleepTypeProven": False, "absenceOfCallsProven": False}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("zip", type=Path, help="original YMCC diagnostic log ZIP")
    parser.add_argument("--candidate-package", type=Path, help="compare export disk hash and running marker with this packaged EXE")
    parser.add_argument("--candidate-receipt", type=Path, help="require the package to match the supplied local TestExport verification receipt")
    args = parser.parse_args()
    try:
        print(json.dumps(audit(args.zip, candidate_path=args.candidate_package, candidate_receipt_path=args.candidate_receipt), indent=2))
    except (OSError, BadZipFile, ValueError, RuntimeError, RecursionError) as error:
        parser.exit(2, f"sleep field audit: {error}\n")


if __name__ == "__main__":
    main()
