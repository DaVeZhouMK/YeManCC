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
from bisect import bisect_right
from collections import Counter, defaultdict, deque
from contextlib import nullcontext
from heapq import nsmallest
from pathlib import Path
from zipfile import BadZipFile, ZipFile

# The bundled isolated Python does not put the script directory on sys.path.
# Keep the standalone archive reader read-only even when invoked without -B.
if __name__ == '__main__':
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).absolute().parent))

from sleep_kernel_history_reader import captured_transition_order, read_archive as read_kernel_history, utc_100ns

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
DISABLED_BEFORE_BUDGET = "unexpected-wake-setting-disabled-before-budget"
FINAL_NO_SLEEP_VETO = "sleep-request-no-sleep-accounting-veto"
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
TIMEOUT_DEADLINE_BLOCK = "sleep-timeout-deadline-blocked"
MAX_TIMEOUT_DEADLINE_BLOCKS = 32
GAME_PAUSE = "sleep-game-pause-receipt"
GAME_ATTEMPT = "sleep-game-recovery-attempt"
GAME_CONFIRMED = "sleep-game-recovery-confirmed"
GAME_BATCH_QUEUED = "sleep-game-recovery-queued"
GAME_BATCH_TERMINAL = "sleep-game-recovery-complete"
RESUME_CLASSIFICATION_COMPLETE = "resume-classification-complete"
GAME_WAKE_SUPERSEDED = "sleep-game-recovery-wake-superseded"
GAME_RECOVERY_EVENTS = (GAME_PAUSE, GAME_ATTEMPT, GAME_CONFIRMED)
MAX_GAME_RECOVERY_CHAINS = 32
MAX_STEAM_HANDOFF_ROWS = 32
STEAM_HANDOFF_EVENTS = (
    "sleep-steam-boundary-preparation-rejected",
    "sleep-steam-boundary-prepared", "sleep-steam-original-captured",
    "sleep-steam-wake-await-kernel", "sleep-recovery-automatic-armed",
    "sleep-steam-wake-proof-revoked-before-action", "sleep-retry-original-wake-rejoined",
)
STATIC_WAKE_EVENTS = (
    "static-wake-scan-start", "static-wake-scan-result", "static-wake-auto-restore-start",
    "static-wake-restore-result", "static-wake-auto-skipped",
)
LEGACY_SCAN_BLOCKER = "restore-pending: retry OFF before new scan"
TIMEOUT_STOP_GROUPS = {
    "dispatch-window-expired": ("timeout-dispatch-window-expired", "observed-original-dispatch-window-expired",
                                "observation-dispatch-window-expired", "continuation-evidence-window-expired"),
    "power-button-wake": ("power-button-wake",),
    "classified-wake-or-windows-success": ("classified-wake-or-windows-success", "classified-windows-success",
                                           "windows-suspend-confirmed", "interactive-or-critical-resume"),
    "early-timer-veto": ("early-timer-intent-veto",),
    "final-handoff-veto": ("final-deadline-veto", "public-sleep-boundary-before-timeout-handoff",
                           "retry-already-issued-before-timeout-handoff"),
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
    except (BadZipFile, RuntimeError, ValueError, RecursionError):
        return {"state": "INVALID_RECEIPT", "member": names[0]}, None
    return classify_report_receipt(receipt, {"member": names[0]})


def classify_report_receipt(receipt, source):
    if (not isinstance(receipt, dict) or receipt.get("schema") != "ymcc.sleep-export-diagnostics.v1" or
            receipt.get("diagnostic") != "WindowsSystemPowerReport" or receipt.get("diagnosticOnly") is not True or
            receipt.get("powerActionAuthorized") is not False):
        return dict(source, state="INVALID_RECEIPT"), None
    state = dict(source, selectedSessionInReportVerified=False)
    if receipt.get("reportAvailable") is True and receipt.get("status") == "AVAILABLE":
        state["state"] = "RECEIPT_REPORTS_AVAILABLE"
    elif receipt.get("reportAvailable") is False and receipt.get("status") == "UNKNOWN":
        state["state"] = "REPORT_UNAVAILABLE"
        reason = receipt.get("reason")
        query = receipt.get("query")
        if reason == "query-not-completed-successfully" and isinstance(query, dict):
            elapsed = u64(query.get("elapsedMs"))
            if (query.get("ran") is True and query.get("completion") == "deadline" and
                    u64(query.get("exitCode")) == 1460 and u64(query.get("win32Error", 0)) == 0 and
                    query.get("readError", "") == "" and elapsed is not None and elapsed < MAX_U64 and
                    receipt.get("querySuppressed", False) is False and u64(receipt.get("queryAttempts", 1)) == 1):
                state.update(state="QUERY_DEADLINE", queryElapsedMs=elapsed, queryExitCode=1460)
        elif (reason == "recent-query-deadline" and receipt.get("querySuppressed") is True and
              u64(receipt.get("queryAttempts")) == 0 and "query" not in receipt):
            state["state"] = "QUERY_SUPPRESSED_AFTER_DEADLINE"
        elif reason in ("export-context-not-current", "export-context-changed") and "query" not in receipt:
            state["state"] = "EXPORT_POWER_CONTEXT_UNAVAILABLE"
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


def read_candidate_receipt(receipt_path):
    with archive_source(receipt_path) as receipt:
        receipt.seek(0)
        raw = receipt.read(64 * 1024 + 1)
    if len(raw) > 64 * 1024:
        raise ValueError("candidate receipt exceeds audit size limit")
    verified = load_json(raw.decode("utf-8-sig"))
    if not isinstance(verified, dict):
        raise ValueError("invalid candidate receipt object")
    return verified, hashlib.sha256(raw).hexdigest()


def bind_candidate_receipt(candidate, receipt_path, final_readback=None):
    verified, receipt_hash = read_candidate_receipt(receipt_path)
    if final_readback is not None:
        final, final_hash = read_candidate_receipt(final_readback)
        package = final.get("package")
        if (verified.get("status") != "MAINLINE_QUICK_TEST_PACKAGE_READY" or
                final.get("status") != "MAINLINE_FAST_TEST_EXPORT_COMPLETE" or
                not isinstance(package, dict) or not isinstance(final.get("stamp"), str) or
                not re.fullmatch(r"[0-9]{8}-[0-9]{6}", final["stamp"]) or
                any(r.get(k) is not False for r in (verified, final)
                    for k in ("formalReleaseAccepted", "gitPublished", "deployed")) or
                not sha256(verified.get("snapshotSha256")) or
                sha256(verified["snapshotSha256"]) != sha256(final.get("snapshotSha256")) or
                not candidate["compiledMarkerInPackagedExe"] or
                final.get("compiledMarker") != NATIVE_BUILD_PREFIX + candidate["nativeBuildId"] or
                sha256(final.get("nativeBuildId")) != candidate["nativeBuildId"] or
                not candidate["sourceTreeSha256"] or
                sha256(verified.get("sourceTreeSha256")) != candidate["sourceTreeSha256"] or
                sha256(verified.get("nativeSha256")) != candidate["nativeSha256"] or
                any(sha256(r.get("buildId")) != candidate["exportBuildId"] for r in (verified, final)) or
                any(sha256(r.get("sha256")) != candidate["zipSha256"] for r in (verified, package)) or
                u64(verified.get("packageBytes")) != candidate["zipBytes"] or
                u64(package.get("bytes")) != candidate["zipBytes"]):
            raise ValueError("quick export receipts do not match candidate package")
        return {"state": "VERIFIED_LOCAL_PACKAGE_MATCH", "candidate": final["stamp"],
                "receiptSha256": receipt_hash, "finalReadbackSha256": final_hash}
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
            "receiptSha256": receipt_hash}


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


def suspend_checkpoint_spans(row, started, ended):
    """Subdivide an independently validated handler, not the dispatch queue."""
    keys = ("beforePrivateConsumers", "beforeSharedSuspendBranch", "beforeFanSuspendCall",
            "afterFanSuspendCall", "afterSuspendDiagnostics")
    labels = ("beforePrivateMs", "privateToSharedMs", "sharedToFanMs", "fanCallMs",
              "postFanDiagnosticsMs", "afterDiagnosticsMs")
    stages = row.get("suspendStageTicksMs")
    points = [started, *(u64(stages.get(key)) for key in keys), ended] if isinstance(stages, dict) else []
    # Partial or contradictory stages do not affect the separately checked
    # handler/queue spans, but must never be turned into zero or inferred.
    checkpoints = None
    if points and all(points) and all(before <= after for before, after in zip(points, points[1:])):
        checkpoints = dict(zip(labels, (after - before for before, after in zip(points, points[1:]))))
    return checkpoints


def suspend_dispatch_timing(receipt, operation, pid):
    """Report independently verified queue and handler spans in boot ticks."""
    state, payload = receipt
    result = {"scope": "export-bound-dispatcher-boot-tick;may-include-suspension;not-CPU-time",
              "physicalButtonToSleepLatencyProven": False, "recent": [], "queueOnly": []}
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
    for seq, row in zip(sequences, rows):
        status = row.get("status")
        if (u64(row.get("type")) != 4 or status not in ("claimed", "completed") or
                row.get("queryObserveOnly") is not False or row.get("source") not in ("callback", "window")):
            continue
        received, started, wait = (u64(row.get(key)) for key in
            ("receiptTickMs", "dispatchStartedTickMs", "dispatchWaitMs"))
        if not (received and started and received <= started and wait == started - received):
            continue
        queue = {"receiptSequence": seq, "source": row["source"], "dispatchWaitMs": wait}
        receipt_stamp = u64(row.get("receiptFileTime100ns"))
        if receipt_stamp:
            queue.update(receiptFileTime100ns=str(receipt_stamp), receiptTickMs=received)
        if status == "claimed":
            if row.get("completedTickMs") is None and row.get("handlerElapsedMs") is None:
                result["queueOnly"].append(dict(queue, handlerState="CLAIMED"))
            continue
        ended, elapsed = (u64(row.get(key)) for key in ("completedTickMs", "handlerElapsedMs"))
        if not (ended and started <= ended and elapsed == ended - started):
            result["queueOnly"].append(dict(queue, handlerState="COMPLETION_TIMING_UNAVAILABLE"))
            continue
        checkpoints = suspend_checkpoint_spans(row, started, ended)
        result["recent"].append(dict(queue, handlerElapsedMs=elapsed, checkpointElapsedMs=checkpoints))
    return dict(result, state="REPORTED" if result["recent"] else "NO_COMPLETED_SUSPEND_TIMING")


def suspend_s0_timing_review(dispatch, broadcasts, entries, conflicts, history, birth):
    """Keep boot-tick durations and Windows event timing separate."""
    result = {"scope": "same-writer-broadcast-and-control-506-identity;diagnostic-only",
              "physicalButtonToSleepLatencyProven": False, "recent": []}
    by_identity = defaultdict(list)
    for pair in history.get("modernStandbyPairs", ()):
        entry = pair["entry"]
        stamp = utc_100ns(entry["timeUtc"])
        if stamp >= birth:
            by_identity[stamp, pair["bootId"], pair["scenarioInstanceIdV2"], entry["reason"]].append(pair)
    suspend_by_generation = Counter(generation for rows in broadcasts.values()
                                    for detail, _, generation in rows.values()
                                    if u64(detail.get("code")) == 4)
    for timing in dispatch["recent"]:
        seq = timing["receiptSequence"]
        rows = broadcasts.get(seq, {})
        # Optional checkpoints refine the handler duration and do not identify the delivery.
        if len(rows) != 1 or conflicts.intersection(rows):
            continue
        detail, ref, generation = next(iter(rows.values()))
        stamp = u64(detail.get("receiptFileTime100ns"))
        if (not generation or suspend_by_generation[generation] != 1 or u64(detail.get("code")) != 4 or
                not stamp or stamp < birth or str(stamp) != timing["receiptFileTime100ns"] or
                detail.get("receiptSource") != timing["source"] or
                u64(detail.get("receiptTickMs")) != timing["receiptTickMs"]):
            continue
        candidates = entries.get(generation, {})
        if len(candidates) != 1 or conflicts.intersection(candidates):
            continue
        entry, entry_ref = next(iter(candidates.values()))
        original = u64(entry.get("originalFileTime100ns"), string=True)
        boot = u64(entry.get("bootId"))
        scenario = u64(entry.get("scenarioInstanceIdV2"))
        reason = u64(entry.get("reason"))
        if not original or boot is None or scenario is None or reason is None:
            continue
        pairs = by_identity[original, str(boot), str(scenario), reason]
        if len(pairs) != 1:
            continue
        pair = pairs[0]
        result["recent"].append({"receiptSequence": seq, "writerPowerGeneration": generation,
                                 "broadcast": ref, "controlEntry": entry_ref,
                                 "windowsEntryRecordId": pair["entry"]["recordId"],
                                 "windowsExitRecordId": pair["exit"]["recordId"],
                                 "receiptMinusWindowsEntry100ns": str(stamp - original),
                                 "windowsSleepStage": pair["windowsSleepStage"],
                                 "dispatchWaitMs": timing["dispatchWaitMs"],
                                 "handlerElapsedMs": timing["handlerElapsedMs"],
                                 "checkpointElapsedMs": timing["checkpointElapsedMs"],
                                 "reportedSessionDurationUs": pair["reportedSessionDurationUs"],
                                 "reportedScreenOffDurationUs": pair["reportedScreenOffDurationUs"],
                                 "reportedSleepDurationUs": pair["reportedSleepDurationUs"],
                                 "reportedFirstDripsEntryUs": pair["reportedFirstDripsEntryUs"],
                                 "firstDripsOffsetFitsEventWindow": pair["firstDripsOffsetFitsEventWindow"]})
    return result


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
        broadcast, reference, _ = next(iter(rows.values()))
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
    elif "windowGeneration" in detail or "kernelExitReason" in detail:
        generation = u64(detail.get("windowGeneration"))
        exit_reason = u64(detail.get("kernelExitReason"))
        if (not generation or generation == MAX_U64 or exit_reason is None or
                exit_reason > 0x7FFFFFFF or exit_reason == 20):
            return None
        item.update(windowGeneration=generation, kernelExitReason=exit_reason)
    # A window observation never supplies the callback generation or proves
    # that earlier publication was prevented. Legacy rows lack both fields.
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


def final_no_sleep_veto_report(facts, invalid, other_writer, conflicts):
    recorded = conflicting = 0
    recent = []
    for seq, (detail, ref) in sorted(facts.items(), reverse=True):
        if seq in conflicts:
            conflicting += 1
            continue
        if (not isinstance(detail, dict) or detail.get("apiCalled") is not False or
                detail.get("mandatoryEvidence") is not True or detail.get("detailLogsRequired") is not False):
            invalid += 1
            continue
        generation = u64(detail.get("generation"))
        intent = u64(detail.get("originalHumanIntent100ns"))
        wake = u64(detail.get("originalWakeFileTime100ns"))
        if (not generation or generation == MAX_U64 or intent is None or wake is None or
                not 0 < intent <= wake < MAX_U64):
            invalid += 1
            continue
        recorded += 1
        if len(recent) < MAX_FINAL_CAPABILITY_VETOES:
            recent.append({"fact": ref, "generation": generation,
                           "originalHumanIntent100ns": str(intent), "originalWakeFileTime100ns": str(wake),
                           "apiCalled": False})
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
    result = {"fact": ref, "reason": reason, "reasonGroup": group, "originalHumanIntent100ns": str(intent)}
    veto = detail.get("handoffVetoAtStop")
    if reason == "final-deadline-veto" and veto in (
            "settings-or-exit", "s0-capability-unconfirmed", "new-native-suspend", "manual-wake",
            "windows-classic-resume-or-hibernate", "unclassified-classic-resume", "unclassified-kernel-exit",
            "new-or-closed-human-intent", "final-kernel-exit"):
        result["handoffVetoAtStop"] = veto
    evidence = detail.get("retirementEvidence")
    if isinstance(evidence, dict):
        generations = {key: u64(evidence.get(key)) for key in ("originGeneration", "currentGeneration")}
        timestamps = {}
        for key in ("buttonWake100ns", "systemCompletion100ns"):
            if key not in evidence:
                continue
            at = u64(evidence[key])
            if evidence[key] is None or (at is not None and intent <= at < MAX_U64):
                timestamps[key] = None if at is None else str(at)
        if all(0 < (value or 0) < MAX_U64 for value in generations.values()) and len(timestamps) == 2:
            result["retirementEvidence"] = {**generations, **timestamps}
    return result


def button_s0_pairs_by_entry_time(history):
    pairs_by_entry_time = {}
    for key in ("modernStandbyPairs", "unclassifiedModernStandbyPairs"):
        for pair in history.get(key, ()):
            entry = pair["entry"]
            if entry["reason"] == 1:
                stamp = utc_100ns(entry["timeUtc"])
                pairs_by_entry_time.setdefault(stamp, []).append(pair)
    return pairs_by_entry_time


def timeout_stop_diagnostics(records, conflicts, unsequenced, birth, button_pairs):
    groups = dict.fromkeys((*TIMEOUT_STOP_GROUPS, "other"), 0)
    invalid, disputed, recent = unsequenced, 0, []
    for seq, (detail, ref) in sorted(records.items(), reverse=True):
        if seq in conflicts:
            disputed += 1
            continue
        item = timeout_stop_diagnostic(detail, ref, birth)
        if item is None:
            invalid += 1
            continue
        groups[item["reasonGroup"]] += 1
        if len(recent) < MAX_TIMEOUT_STOPS:
            matches = button_pairs.get(int(item["originalHumanIntent100ns"]), ())
            item["windowsS0ExactEntryTime"] = {
                "candidateCount": len(matches),
                "pair": matches[0] if len(matches) == 1 else None,
            }
            recent.append(item)
    return {"recorded": sum(groups.values()), "reasonGroups": groups, "invalidRows": invalid,
            "conflictingSequences": disputed, "recent": recent[::-1]}


def timeout_deadline_block_diagnostics(records, conflicts, unsequenced, birth):
    recorded = invalid = disputed = 0
    recent = []
    observations = ("newerOriginalEntry", "originalEntryHadSleep", "systemWakeAfterIntent")
    for seq, (detail, ref) in sorted(records.items(), reverse=True):
        if seq in conflicts:
            disputed += 1
            continue
        if not isinstance(detail, dict):
            invalid += 1
            continue
        intent = u64(detail.get("originalHumanIntent100ns"))
        veto = detail.get("hardVeto")
        has_action = "buttonActionAtDeadline" in detail
        action = detail.get("buttonActionAtDeadline")
        has_timing = "observedAt100ns" in detail or "elapsedMs" in detail
        observed = u64(detail.get("observedAt100ns"))
        elapsed = detail.get("elapsedMs")
        if (intent is None or not birth <= intent < MAX_U64 or
                detail.get("mandatoryEvidence") is not True or detail.get("powerActionAuthorized") is not False or
                any(type(detail.get(key)) is not bool for key in observations) or
                "hardVeto" not in detail or
                (veto is not None and (not isinstance(veto, str) or not re.fullmatch(r"[a-z][a-z0-9-]{0,79}", veto))) or
                action not in (None, "sleep", "hibernate", "unknown-or-non-sleep", "unknown",
                               "button-policy-unconfirmed", "button-action-not-sleep")):
            invalid += 1
            continue
        if has_timing and (not observed or "elapsedMs" not in detail or
                (elapsed is not None if observed < intent else u64(elapsed) != (observed - intent) // 10000)):
            invalid += 1
            continue
        recorded += 1
        if len(recent) < MAX_TIMEOUT_DEADLINE_BLOCKS:
            recent.append({"fact": ref, "originalHumanIntent100ns": str(intent),
                           "hardVeto": veto, "buttonActionAtDeadline": action,
                           "buttonActionEvidence": ("not-recorded" if not has_action else
                                                    "not-read" if action is None else "recorded"),
                           "observedAt100ns": str(observed) if has_timing else None, "elapsedMs": elapsed,
                           "timingEvidence": ("not-recorded" if not has_timing else
                                              "clock-precedes-intent" if elapsed is None else "recorded"),
                           **{key: detail[key] for key in observations}})
    # An early veto can reach this branch without proving 240 seconds elapsed.
    return {"scope": "deadline-check-denial;not-proof-of-elapsed-deadline-wake-sleep-or-Windows-call",
            "recorded": recorded, "invalidRows": invalid + unsequenced,
            "conflictingSequences": disputed, "recent": recent[::-1]}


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
    button_drips_counts = Counter()
    longest_button_drips = {}
    for pair in history.get('modernStandbyPairs', ()):
        relation = pair_creation_relation(pair, birth)
        counts['S0'][relation] += 1
        s0_stages[pair['windowsSleepStage']][relation] += 1
        first_drips = pair['reportedFirstDripsEntryUs']
        if pair['entry']['reason'] == 1 and first_drips is not None:
            button_drips_counts[relation] += 1
            previous = longest_button_drips.get(relation)
            if previous is None or int(first_drips) > int(previous['reportedFirstDripsEntryUs']):
                longest_button_drips[relation] = pair
    unclassified = Counter(pair_creation_relation(pair, birth)
                           for pair in history.get('unclassifiedModernStandbyPairs', ()))
    classic_pairs = history.get('classicSleepPairs', ())
    for pair in classic_pairs:
        counts[pair['reportedMode']][pair_creation_relation(pair, birth)] += 1
    _, ordered = captured_transition_order(history.get('events', ()))
    trailing_entry = None
    if ordered:
        tail, at = ordered[-1]
        if tail['eventId'] in (42, 506):
            trailing_entry = {key: tail[key] for key in ('eventId', 'recordId', 'timeUtc', 'xmlSha256', 'reason')}
            trailing_entry['exporterCreationRelation'] = (
                'before-creation' if at < birth else 'at-or-after-creation')
    return {'scope': 'captured-pairs-compared-to-reported-process-creation-wall-time-only',
            'rawHistoryStatus': history['status'], 'rawCaptureStatus': history.get('captureStatus'),
            'trailingCapturedEntryWithoutExit': trailing_entry,
            'transitionTimeline': history.get('transitionTimeline'),
            # Export and capture timers are monotonic; event XML uses UTC.
            'exportWindowRelation': 'not-established',
            'countsByMode': {mode: dict(bucket) for mode, bucket in counts.items()},
            's0CountsByReportedSleepStage': {stage: dict(bucket) for stage, bucket in s0_stages.items()},
            's0UnclassifiedCountsByCreationRelation': dict(unclassified),
            's0PowerButtonFirstDripsReview': {
                'scope': 'captured-506-reason-1-and-closed-507;windows-reported-FirstDripsEntryInUs',
                'countsByCreationRelation': dict(button_drips_counts),
                'longestByCreationRelation': longest_button_drips,
                'physicalButtonToSleepLatencyProven': False,
            },
            'classicRecordReview': {
                'scope': 'captured-42-and-107-records;interval-is-not-residency-or-button-latency',
                'eventHistoryMemberSha256': history.get('memberSha256'),
                'omittedOlderPairs': max(0, len(classic_pairs) - 32),
                'recent': [{**pair, 'exporterCreationRelation': pair_creation_relation(pair, birth)}
                           for pair in classic_pairs[-32:]],
                'requestAttributionProven': False,
            },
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
    unclassified = summary.get('s0UnclassifiedCountsByCreationRelation', {}).get(relation, 0)
    if package.get('state') != 'VERIFIED_LOCAL_PACKAGE_MATCH':
        state = 'NO_VERIFIED_CANDIDATE_PACKAGE'
    elif running == 'RUNNING_MARKER_MISMATCH' or disk == 'EXPORT_DISK_MISMATCH':
        state = 'EXPORT_BUILD_MISMATCH'
    elif running != 'RUNNING_MARKER_MATCH' or disk != 'EXPORT_DISK_MATCH':
        state = 'EXPORT_BUILD_UNCONFIRMED'
    elif timeline != 'ordered-captured-transitions':
        state = 'NO_ORDERED_WINDOWS_TIMELINE'
    elif not any(entered.values()) and unclassified:
        state = 'S0_SLEEP_STAGE_UNCONFIRMED_AFTER_EXPORTER_CREATION'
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
            's0UnclassifiedPairsStartingAtOrAfterCreation': unclassified,
            'exportWindowRelation': summary['exportWindowRelation'],
            'scope': 'offline-triage;wall-time-comparison-only',
            'fieldAcceptanceProven': False}


def s0_button_episode_review(history, beginnings, wakes, conflicts, birth, classifications, retry_correlations,
                             idle_exits_by_event):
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

    classified_by_pair = defaultdict(list)
    for seq, (detail, ref) in classifications.items():
        if seq in conflicts or not isinstance(detail, dict):
            continue
        origin = u64(detail.get("originalHumanIntent100ns"))
        exit_at = u64(detail.get("powerButtonWake100ns"))
        generation = u64(detail.get("generation"))
        if (origin and exit_at and birth <= origin < exit_at and generation and
                detail.get("confirmedUserWake") is True and detail.get("reason") == "power-button-wake" and
                detail.get("powerActionDispatched") is False and
                u64(detail.get("observedPowerButtonWake100ns")) == exit_at):
            classified_by_pair[origin, exit_at, generation].append((generation, ref))

    retry_by_wake = defaultdict(list)
    for correlation in retry_correlations:
        retry_by_wake[correlation["generation"], correlation["wake"]["writerSequence"]].append(correlation)

    pairs = history.get("modernStandbyPairs", ())
    sleep_stage_by_entry = {pair["entry"]["recordId"]: pair["windowsSleepStage"] for pair in pairs}
    _, ordered = captured_transition_order(history["events"]) if pairs else (None, None)
    following = {previous[0]["recordId"]: successor for previous, successor in zip(ordered or (), (ordered or ())[1:])}
    accounting_by_record = {row["recordId"]: row["displayOnlyAccounting"]["state"]
                            for row, _ in (ordered or ()) if "displayOnlyAccounting" in row}

    def review_after_wake(exit, woke):
        result = {"automaticResleepAttributionProven": False, "absenceOfResleepProven": False}
        if woke["state"] != "EXACT":
            return {**result, "state": "ACCEPTED_WAKE_RECEIPT_NOT_ESTABLISHED"}
        result["retryCallCorrelations"] = retry_by_wake.get((woke["generation"], woke["fact"]["writerSequence"]), [])
        successor = following.get(exit["recordId"])
        if successor is None:
            return {**result, "state": "NO_LATER_CAPTURED_TRANSITION"}
        row, at = successor
        event = row["eventId"]
        kind = {42: "classic-entry-record", 107: "classic-resume-record",
                506: "s0-entry-record", 507: "s0-exit-record"}.get(event)
        next_ref = {key: row[key] for key in ("recordId", "timeUtc", "xmlSha256", "eventId")}
        next_ref.update(kind=kind or "other-transition-record", reason=row.get("reason"))
        if event == 506:
            next_ref["windowsSleepStage"] = sleep_stage_by_entry.get(row["recordId"], "unknown")
        return {**result, "state": "NEXT_CAPTURED_TRANSITION", "next": next_ref,
                "eventInterval100ns": str(at - utc_100ns(exit["timeUtc"]))}

    episodes, earlier = [], 0
    for pair in pairs:
        entry, exit = pair["entry"], pair["exit"]
        if entry["reason"] != 1 and exit["reason"] != 1:
            continue
        if pair_creation_relation(pair, birth) != "starts-at-or-after-creation":
            earlier += 1
            continue
        entry_at, exit_at = utc_100ns(entry["timeUtc"]), utc_100ns(exit["timeUtc"])
        began = match(begins_by_time[entry_at] if entry["reason"] == 1 else ())
        woke = match(wakes_by_time[exit_at] if exit["reason"] == 1 else ())
        classified = match(())
        if (entry["reason"] == exit["reason"] == 1 and pair["windowsSleepStage"] == "entered" and
                woke["state"] == "EXACT"):
            classified = match([row for row in classified_by_pair.get((entry_at, exit_at, woke["generation"]), ())
                                if row[1]["writerSequence"] > woke["fact"]["writerSequence"]])
        generations_agree = None
        chain = "NOT_ESTABLISHED"
        if began["state"] == woke["state"] == "EXACT":
            generations_agree = began["generation"] == woke["generation"]
            if not generations_agree:
                chain = "DIFFERENT_GENERATIONS"
            elif woke["fact"]["writerSequence"] < began["fact"]["writerSequence"]:
                chain = "WAKE_WRITTEN_BEFORE_ENTRY"
            else:
                # Sequence conflicts were excluded; creation order is not dispatch order.
                chain = "EXACT_SAME_GENERATION_IN_WRITE_ORDER"
        episodes.append({
            "entry": entry, "exit": exit, "windowsSleepStage": pair["windowsSleepStage"],
            "windowsEventInterval100ns": pair["windowsEventInterval100ns"],
            "reportedSleepDurationUs": pair["reportedSleepDurationUs"],
            "reportedFirstDripsEntryUs": pair["reportedFirstDripsEntryUs"],
            "firstDripsOffsetFitsEventWindow": pair["firstDripsOffsetFitsEventWindow"],
            "sameWriterEntryActivityReceipt": began, "sameWriterAcceptedWakeReceipt": woke,
            "sameWriterClassificationTimePair": classified,
            "windowsDisplayOnlyAccounting": accounting_by_record.get(exit["recordId"]),
            "sameWriterIdleDisplayExitReceipt": match(idle_exits_by_event.get((exit_at, exit["reason"]), ())),
            "receiptGenerationsAgree": generations_agree, "receiptChainState": chain,
            "observedAfterAcceptedWake": review_after_wake(exit, woke),
        })
    return {"scope": "closed Windows S0 pairs with reason 1 on either endpoint; exact original-time "
                     "same-writer receipts in journal creation order; not dispatch order, physical key-to-sleep latency or proof of no resleep",
            "fieldAcceptanceProven": False, "physicalButtonToSleepLatencyProven": False,
            "earlierOrCrossingPairCount": earlier, "episodes": episodes}


def s3_completion_review(history, journal, conflicts, birth, other_writer, unsequenced):
    pairs = defaultdict(list)
    for pair in history.get("classicSleepPairs", ()):
        stamp = utc_100ns(pair["resume"]["timeUtc"])
        pairs[stamp].append(pair)
    receipts = defaultdict(list)
    invalid = conflicting = 0
    for seq, (detail, ref, writer_generation) in journal.items():
        if seq in conflicts:
            conflicting += 1
            continue
        if not isinstance(detail, dict):
            invalid += 1
            continue
        raw_stamp = detail.get("originalFileTime100ns")
        stamp = u64(raw_stamp, string=True) if isinstance(raw_stamp, str) else None
        generation = u64(detail.get("callbackGeneration"))
        source = detail.get("admissionSource")
        if (not stamp or stamp < birth or not generation or generation != writer_generation or
                u64(detail.get("eventId")) != 107 or
                detail.get("sleepMode") != "S3" or source not in ("live", "original-readback") or
                detail.get("powerActionAuthorized") is not False or detail.get("userWakeProven") is not False or
                detail.get("mandatoryEvidence") is not True or detail.get("detailLogsRequired") is not False):
            invalid += 1
            continue
        receipts[stamp].append(dict(ref, originalFileTime100ns=str(stamp), callbackGeneration=generation,
                                    admissionSource=source))
    recent = []
    outcomes = Counter()
    for stamp, matches in sorted(receipts.items(), reverse=True):
        windows = pairs.get(stamp, ())
        if len(matches) != 1 or len(windows) > 1:
            state = "AMBIGUOUS"
        elif windows and windows[0]["reportedMode"] == "S3" and pair_creation_relation(windows[0], birth) == "starts-at-or-after-creation":
            state = "MATCHED_WINDOWS_S3_PAIR"
        elif windows and windows[0]["reportedMode"] != "S3":
            state = "WINDOWS_MODE_MISMATCH"
        else:
            state = "NATIVE_RECEIPT_ONLY"
        outcomes[state] += 1
        if len(recent) < MAX_IDLE_DISPLAY_EXITS:
            item = {"originalFileTime100ns": str(stamp), "state": state, "receiptCount": len(matches)}
            if len(matches) == 1:
                item["receipt"] = matches[0]
            if state == "MATCHED_WINDOWS_S3_PAIR":
                item["windowsResumeRecordId"] = windows[0]["resume"]["recordId"]
            recent.append(item)
    return {"scope": "same-writer-107-completion-evidence", "outcomes": dict(outcomes),
            "invalidRows": invalid + unsequenced, "conflictingSequences": conflicting,
            "otherWriterRows": other_writer, "userWakeProven": False, "absenceOfCallsProven": False,
            "recent": recent[::-1]}


def display_sensor_windows(lifecycle, pid, birth, broadcasts, conflicts):
    """The current Native roll only. Ordered samples, NOT an atomic power-state snapshot."""
    recent, counts = deque(maxlen=32), Counter()
    for number, line in enumerate(lifecycle.splitlines(), 1):
        if b'display-idle-state' not in line:
            continue
        try:
            row = load_json(line.decode("utf-8-sig"))
        except (ValueError, RecursionError):
            counts["malformed"] += 1
            continue
        if (not isinstance(row, dict) or row.get("event") != "display-idle-state" or
                row.get("source") != "GUID_SESSION_DISPLAY_STATUS"):
            continue
        if (not pid or not birth or u64(row.get("pid")) != pid or
                u64(row.get("writerProcessCreation100ns"), string=True) != birth):
            counts["otherOrUnknownWriter"] += 1
            continue
        if "displaySensorWindowV1" not in row:
            counts["noTiming"] += 1
            continue
        window = row["displaySensorWindowV1"]
        state = u64(row.get("state"))
        if (not isinstance(window, dict) or window.get("clock") != "precise-utc" or state not in (0, 1, 2) or
                row.get("meaning") != ("off", "on", "dim")[state] or
                row.get("actionScope") != "sensors-only"):
            counts["invalid"] += 1
            continue
        previous = window.get("previousState")
        start = u64(window.get("startFileTime100ns"), string=True)
        end = u64(window.get("returnFileTime100ns"), string=True)
        g0, g1 = (u64(window.get(k)) for k in ("generationBefore", "generationAfter"))
        b0, b1 = (u64(window.get(k)) for k in ("boundaryBefore", "boundaryAfter"))
        if (type(previous) is not int or previous not in (-1, 0, 1, 2) or previous == state or
                not start or not end or not birth <= start <= end or not g0 or not g1 or
                g0 > g1 or g1 != u64(row.get("powerGeneration")) or
                b0 is None or b1 is None or b0 > b1 or b1 == MAX_U64):
            counts["invalid"] += 1
            continue
        # A changed watermark is not necessarily PBT_APMSUSPEND: a suspend query
        # can advance it too. Never pick a nearby receipt by time alone.
        # Receipt timestamps may be coarser: numeric order is not causal order.
        item = dict(line=number, previousState=previous, state=state, generationBefore=g0, generationAfter=g1,
                    clock="precise-utc",
                    startFileTime100ns=str(start), returnFileTime100ns=str(end), wall100ns=str(end - start),
                    boundaryBefore=b0, boundaryAfter=b1)
        if previous == -1:
            counts["initialPublication"] += 1
        if g0 != g1:
            counts["generationChanged"] += 1
        if b0 != b1:
            candidates = broadcasts.get(b1, {})
            counts["boundaryAdvanced"] += 1
            if len(candidates) == 1 and not conflicts.intersection(candidates):
                seq, (detail, _, writer_gen) = next(iter(candidates.items()))
                code, source = u64(detail.get("code")), detail.get("receiptSource")
                at = u64(detail.get("receiptFileTime100ns"))
                if (code in (0, 4) and source in ("callback", "window") and at and birth <= at and
                        writer_gen and writer_gen == u64(detail.get("generation")) and
                        g0 <= writer_gen <= g1 + 1):
                    item["lastBoundaryReceipt"] = dict(
                        writerSequence=seq, writerGeneration=writer_gen, code=code, source=source,
                        fileTime100ns=str(at), relativeToStart100ns=str(at - start),
                        timestampPosition="before" if at < start else "after" if at > end else "within-or-equal")
            if "lastBoundaryReceipt" not in item:
                counts["unresolvedBoundary"] += 1
        counts[row["meaning"]] += 1
        recent.append(item)
    return {"scope": "current-native-roll-same-writer-sensor-branch-wall-time-not-intent-or-hardware-completion",
            "counts": dict(counts), "recent": list(recent)}

def s0_ingress_timing(rows, conflicts, birth):
    """Wall-clock observations only. Readback is not live subscription latency."""
    recent = deque(maxlen=32)
    counts = Counter()
    for seq, (event, generation, detail) in sorted(rows.items()):
        if event != "kernel-power" or u64(detail.get("eventId")) not in (506, 507):
            continue
        if seq in conflicts:
            counts["conflictingSequence"] += 1
            continue
        if not any(key in detail for key in ("consumerEnteredFileTime100ns", "parsedFileTime100ns", "consumerSource")):
            counts["noIngressFields"] += 1
            continue
        source = detail.get("consumerSource")
        original = u64(detail.get("originalFileTime100ns"), string=True)
        entered = u64(detail.get("consumerEnteredFileTime100ns"), string=True)
        parsed = u64(detail.get("parsedFileTime100ns"), string=True)
        reason = u64(detail.get("reason"))
        if (source not in ("live-subscription", "original-readback") or
                reason is None or reason > 0x7fffffff or not birth or
                not original or not entered or not parsed or not birth <= original <= entered <= parsed):
            counts["invalidOrUnordered"] += 1
            continue
        if u64(detail.get("callbackGeneration")) != generation:
            counts["generationMismatch"] += 1
            continue
        counts[source] += 1
        recent.append(dict(writerSequence=seq, generation=generation, eventId=detail["eventId"],
                           reason=reason, consumerSource=source, originalFileTime100ns=str(original),
                           eventToConsumer100ns=str(entered - original), consumerToParsed100ns=str(parsed - entered)))
    return {"scope": "same-writer-sequenced-506-507-wall-clock-not-power-authority",
            "counts": dict(counts), "recent": list(recent)}


def post_s4_no_sleep_pairs(rows, conflicts):
    """Same-writer evidence only. No inference of Fan delivery or hardware state."""
    groups = defaultdict(list)
    for seq, (event, generation, detail) in sorted(rows.items()):
        if seq not in conflicts:
            groups[generation].append((seq, event, detail))
    pairs = []
    for generation, records in groups.items():
        # Later display-only sessions may reuse this generation. Stop at the
        # next entry and reject duplicate residency rows inside the first pair.
        if len(records) > 6:
            if records[6][1] != "kernel-power-506":
                continue
            records = records[:6]
        if [e for _, e, _ in records] != [
                "s4-wake-message", "shared-ready-gate-committed", "kernel-power-506",
                "kernel-power", "kernel-power", "s0-low-power-residency"]:
            continue
        wake, ready, control, entry, leave, evidence = [d for _, _, d in records]
        original = u64(wake.get("eventFileTime100ns"))
        start = u64(control.get("originalFileTime100ns"), string=True)
        end = u64(leave.get("originalFileTime100ns"), string=True)
        boot, session = u64(control.get("bootId")), u64(control.get("scenarioInstanceIdV2"))
        raw = evidence.get("raw")
        if not (isinstance(raw, dict) and boot and session and original and start and end and
                original < start < end and wake.get("sleepRetryActive") is False and
                all(u64(d.get("callbackGeneration")) == generation for d in (wake, entry, leave)) and
                all(u64(d.get("generation")) == generation for d in (ready, evidence)) and
                ready.get("readyReceiptOrigin") == "kernel-s4-107" and ready.get("fanOnly") is False and
                ready.get("source") == "native.resume-ready" and ready.get("mandatoryEvidence") is True and
                u64(ready.get("originalWakeFileTime100ns")) == original and
                control.get("entryAdmission") == "control-suspend" and
                u64(control.get("reason")) == u64(entry.get("reason")) == 20 and
                u64(entry.get("eventId")) == 506 and u64(entry.get("originalFileTime100ns"), string=True) == start and
                u64(leave.get("eventId")) == 507 and u64(leave.get("reason")) == 1 and
                leave.get("continuingTransition") is False and leave.get("residencyParsed") is True and
                isinstance(leave.get("fileTime"), str) and leave["fileTime"] and
                leave["fileTime"] == evidence.get("fileTime") and
                u64(raw.get("BootId"), string=True) == boot and u64(raw.get("ScenarioInstanceIdV2"), string=True) == session and
                raw.get("IsCsSessionInProgressOnExit") == "false" and u64(raw.get("SleepDurationInUs"), string=True) == 0 and
                u64(raw.get("DurationInUs"), string=True)):
            continue
        pairs.append(dict(generation=generation, bootId=str(boot), scenarioInstanceIdV2=str(session),
                          original107=str(original), entry506=str(start), exit507=str(end),
                          writerSequences=[seq for seq, _, _ in records], fanRecoveryProven=False))
    return pairs


def s4_ready_review(history, journal, conflicts, birth):
    """Join original Windows 107 timestamps to S4 delivery, rejection and native Ready."""
    wakes, ready = defaultdict(list), defaultdict(list)
    rejections = defaultdict(list)
    game_returns, pauses = defaultdict(list), defaultdict(list)
    ingress = defaultdict(list)
    for sequence, (event, row, detail, ref) in journal.items():
        if sequence in conflicts or not isinstance(detail, dict):
            continue
        if event == GAME_PAUSE:
            generation = u64(detail.get("generation"))
            pid = u64(detail.get("pid"))
            created = u64(detail.get("processCreated"), string=True)
            if (generation and pid and pid <= 0xffffffff and created and u64(detail.get("schemaVersion")) == 1 and
                    detail.get("paused") is True and u64(detail.get("candidatePid")) == pid):
                pauses[generation, pid, created].append(ref)
            continue
        generation = u64(row.get("writerPowerGeneration"))
        if not generation:
            continue
        if event == "kernel-power-107":
            stamp = u64(detail.get("originalFileTime100ns"), string=True)
            entered = u64(detail.get("consumerEnteredFileTime100ns"), string=True)
            parsed = u64(detail.get("parsedFileTime100ns"), string=True)
            source = detail.get("consumerSource")
            if (u64(detail.get("eventId")) == 107 and u64(detail.get("targetState")) == 5 and
                    u64(detail.get("callbackGeneration")) == generation and
                    source in ("live-subscription", "original-readback") and
                    stamp and entered and parsed and stamp <= entered <= parsed):
                ingress[stamp, generation].append((source, entered, parsed, ref))
        elif event == "s4-wake-message":
            stamp = u64(detail.get("eventFileTime100ns"))
            if stamp and u64(detail.get("callbackGeneration")) == generation:
                retry_active = detail.get("sleepRetryActive")
                wakes[stamp].append((generation, ref, retry_active if type(retry_active) is bool else None))
        elif event == "s4-wake-ignored":
            stamp = u64(detail.get("eventFileTime100ns"))
            callback = u64(detail.get("callbackGeneration"))
            reason = detail.get("reason")
            if (stamp and callback and u64(detail.get("generation")) == generation and
                    isinstance(reason, str) and reason.strip() and
                    (callback == generation or reason == "retired-native-generation") and
                    detail.get("mandatoryEvidence") is True and detail.get("detailLogsRequired") is False):
                rejections[stamp].append({
                    "reason": reason, "generation": generation, "callbackGeneration": callback,
                    "sleepReceiptSequence": u64(detail.get("sleepReceiptSequence")),
                    "sleepReceiptFileTime100ns": u64(detail.get("sleepReceiptFileTime100ns")),
                    "receipt": ref,
                })
        elif event == "sleep-game-s4-lease-returned":
            stamp = u64(detail.get("originalWakeFileTime100ns"), string=True)
            owner = u64(detail.get("sleepOwnerGeneration"))
            pid = u64(detail.get("pid"))
            created = u64(detail.get("processCreated"), string=True)
            if (stamp and u64(detail.get("generation")) == generation and owner and owner <= generation and
                    pid and pid <= 0xffffffff and created and created < stamp and
                    detail.get("basis") == "zero-suspend-counts-and-marker-removed" and
                    detail.get("mandatoryEvidence") is True and detail.get("detailLogsRequired") is False):
                game_returns[stamp, generation].append((owner, pid, created, ref))
        else:
            stamp = u64(detail.get("originalWakeFileTime100ns"))
            if (stamp and u64(detail.get("generation")) == generation and detail.get("fanOnly") is False and
                    detail.get("mandatoryEvidence") is True and detail.get("source") == "native.resume-ready" and
                    all(u64(detail.get(key)) for key in ("readyTicket", "sleepBoundarySequence"))):
                ready[stamp, generation].append(ref)
    # The earliest two cover all strict sequence cutoffs: zero, one, or ambiguous.
    for key, records in ingress.items():
        ingress[key] = nsmallest(2, records, key=lambda item: item[3]["writerSequence"])
    pairs = history.get("classicSleepPairs", ())
    original_times = Counter(utc_100ns(pair["resume"]["timeUtc"]) for pair in pairs)
    episodes = []
    for pair in pairs:
        if pair["reportedMode"] != "S4" or pair_creation_relation(pair, birth) != "starts-at-or-after-creation":
            continue
        stamp = utc_100ns(pair["resume"]["timeUtc"])
        episode = {"entryRecordId": pair["entry"]["recordId"], "resume": pair["resume"], "state": "WAKE_NOT_ESTABLISHED"}
        episode["gameLeaseReturn"] = {"state": "NOT_ESTABLISHED"}
        episode["consumerTiming"] = {"state": "NOT_ESTABLISHED"}
        matches = wakes[stamp]
        if original_times[stamp] == 1:
            # A receipt describes one admission or recheck, and can coexist with accepted work.
            linked_rejections = []
            for rejection in sorted(rejections[stamp], key=lambda item: item["receipt"]["writerSequence"]):
                preceding = [item[3] for item in ingress[stamp, rejection["callbackGeneration"]]
                             if item[3]["writerSequence"] < rejection["receipt"]["writerSequence"]]
                if len(preceding) == 1:
                    linked_rejections.append(dict(rejection, ingressReceipt=preceding[0]))
            if linked_rejections:
                episode["wakeRejections"] = linked_rejections
                episode["state"] = "WAKE_REJECTION_RECORDED"
        if original_times[stamp] != 1 or len(matches) > 1:
            episode["state"] = "AMBIGUOUS_WAKE"
        elif matches:
            generation, wake_ref, retry_active = matches[0]
            commits = ready[stamp, generation]
            episode.update(generation=generation, wakeFact=wake_ref, retryActiveAtWakeMessage=retry_active,
                           state="READY_NOT_ESTABLISHED")
            earlier_ingress = [item for item in ingress[stamp, generation]
                               if item[3]["writerSequence"] < wake_ref["writerSequence"]]
            if len(earlier_ingress) > 1:
                episode["consumerTiming"] = {"state": "AMBIGUOUS"}
            elif earlier_ingress:
                source, entered, parsed, receipt = earlier_ingress[0]
                episode["consumerTiming"] = {
                    "state": "RECORDED", "source": source, "clock": "utc-filetime-wall-clock",
                    "eventToConsumer100ns": entered - stamp, "consumerToParsed100ns": parsed - entered,
                    "receipt": receipt,
                }
            if len(commits) > 1:
                episode["state"] = "AMBIGUOUS_READY"
            elif commits and wake_ref["writerSequence"] < commits[0]["writerSequence"]:
                episode.update(state="NATIVE_READY_RECORDED", readyFact=commits[0])
            returns = game_returns[stamp, generation]
            if len(returns) > 1:
                episode["gameLeaseReturn"] = {"state": "AMBIGUOUS"}
            elif returns and wake_ref["writerSequence"] < returns[0][3]["writerSequence"]:
                owner, pid, created, receipt = returns[0]
                entry_at = utc_100ns(pair["entry"]["timeUtc"])
                if created > entry_at:
                    episode["gameLeaseReturn"] = {
                        "state": "PROCESS_CREATED_AFTER_S4_ENTRY", "receipt": receipt,
                        "sleepOwnerGeneration": owner, "pid": pid, "processCreated": str(created),
                    }
                    episodes.append(episode)
                    continue
                result = {"state": "NATIVE_LEASE_RETURN_RECORDED", "receipt": receipt,
                          "sleepOwnerGeneration": owner, "pid": pid, "processCreated": str(created)}
                earlier = [ref for ref in pauses[owner, pid, created]
                           if ref["writerSequence"] < wake_ref["writerSequence"]]
                if len(earlier) == 1:
                    result["earlierExactPause"] = earlier[0]
                episode["gameLeaseReturn"] = result
        episodes.append(episode)
    return {"scope": "exact-windows-107-and-same-writer-native-ready",
            "gameRecoveryProven": False, "inputRecoveryProven": False, "episodes": episodes}


def screen_off_windows_correlation(history, journal, birth):
    # 507 counters alone have no entry reason. Use only the existing proven
    # captured pair, and only exact timestamps, reasons and accounting for the join.
    # Neither side identifies an operator or proves which power action was sent.
    def key(entry, exit, entry_reason, exit_reason, screen_off, duration):
        return (entry, exit, entry_reason, exit_reason, screen_off, duration)

    facts = defaultdict(list)
    for session, row in journal:
        detail = row["details"]
        audio = detail.get("windowsAudio")
        reported_audio = {}
        if isinstance(audio, dict):
            if type(audio.get("playing")) is bool:
                reported_audio["playing"] = audio["playing"]
            playback = u64(audio.get("playbackUs"))
            if playback is not None and playback <= session["sessionUs"]:
                reported_audio["playbackUs"] = playback
        facts[key(int(session["entry100ns"]), int(session["exit100ns"]), detail["entryReason"],
                  detail["exitReason"], session["screenOffUs"], session["sessionUs"])].append(
                      (session["fact"], reported_audio or None))
    long_exits = {row["recordId"]: row for row in history.get("longScreenOffWithoutSleepExits", ())}
    stages = defaultdict(Counter)
    long_button_counts_by_creation = defaultdict(Counter)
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
        fact, audio = matches[0] if len(matches) == 1 else (None, None)
        # Classify observed Reason=1 endpoints, not physical input or retry authority.
        button_evidence = ("neither", "exit-only", "entry-only", "entry-and-exit")[
            2 * (entry["reason"] == 1) + (exit["reason"] == 1)]
        long_button_counts_by_creation[relation][button_evidence] += 1
        pairs.append({"entry": entry, "exit": exit, "screenOffUs": screen_off, "sessionUs": duration,
                      "windowsSleepStage": stage, "buttonEvidence": button_evidence,
                      "exporterCreationRelation": relation,
                      "journalMatch": ("EXACT" if len(matches) == 1 else
                                       "AMBIGUOUS" if matches else "NOT_ESTABLISHED"),
                      "journalFact": fact, "journalWindowsAudio": audio})
    return {"scope": "captured-closed-s0-windows-pairs-and-export-writer;not-button-intent-residency-latency-or-absence-of-calls",
            "rawHistoryStatus": history["status"], "rawCaptureStatus": history.get("captureStatus"),
            "entryReasonsByStage": {stage: dict(reasons) for stage, reasons in stages.items()},
            "rawLongExitCount": len(long_exits), "pairedLongExitCount": len(pairs),
            "longPairButtonEvidenceByCreationRelation": {
                relation: dict(counts) for relation, counts in long_button_counts_by_creation.items()
            },
            "physicalButtonToSleepLatencyProven": False,
            "verifiedJournalSessionCount": len(journal),
            "exactMatches": sum(pair["journalMatch"] == "EXACT" for pair in pairs), "pairs": pairs}


def held_original_rejection(detail, boundary):
    selection = detail.get("targetSelection")
    if (detail.get("identityAvailable") is not False or not isinstance(selection, dict) or
            selection.get("reason") != "steam-capture-held-original-not-bound" or
            selection.get("jointBindingVerified") is not False):
        return {}
    pid = u64(selection.get("preferredPid"))
    created = u64(selection.get("preferredCreated"), string=True)
    if not pid or pid > 0xffffffff or not created or created > boundary:
        return {}
    result = dict(preferredPid=pid, preferredCreated=str(created))
    blocker = selection.get("heldOriginalBlockerV1")
    if blocker in ("not-tracked", "path-not-exact", "group-unobserved", "group-unavailable",
                   "group-size", "full-game-id-unknown"):
        result["blocker"] = blocker
        count = u64(selection.get("heldGroupCount"))
        if count and count <= 32 and (blocker != "group-size" or count != 2):
            result["heldGroupCount"] = count
        code = u64(selection.get("groupRejectionCode"))
        if blocker == "group-unavailable" and code and code <= 10:
            result["groupRejectionCode"] = code
    primary = selection.get("preferredNativePrimary")
    if (isinstance(primary, dict) and selection.get("preferredTrackerStatus") == "tracked" and
            primary.get("status") == "different-instance" and primary.get("nativePrimaryVerified") is True and
            primary.get("originalAllowed") is False and u64(primary.get("expectedPid")) == pid):
        other, members = u64(primary.get("nativePrimaryPid")), u64(primary.get("trackedMemberCount"))
        if other and other != pid and other <= 0xffffffff and members:
            result.update(nativePrimaryPid=other, trackedMemberCount=members)
    return {"heldOriginal": result}


def steam_handoff_stage(event, detail, generation, birth):
    """One writer statement, never an inference that Steam consumed it."""
    if not generation or not isinstance(detail, dict):
        return
    owner = u64(detail.get("generation"))
    adjacent = (generation, generation-1) if generation > 1 else (generation,)
    prepared = event == "sleep-steam-boundary-prepared"
    if prepared:
        if owner not in adjacent or u64(detail.get("admittedGeneration", generation)) != generation:
            return
    elif owner != generation:
        return
    if event == "sleep-steam-boundary-preparation-rejected":
        reason = detail.get("reason")
        origin = u64(detail.get("originGeneration"))
        when = u64(detail.get("boundaryFileTime100ns"), string=True)
        if origin and when and reason in ("boundary-after-current-clock", "origin-generation-retired",
                                        "adjacent-generation-not-suspending", "original-rule-lease-rejected",
                                        "original-target-unavailable"):
            extra = held_original_rejection(detail, when) if reason == "original-target-unavailable" else {}
            return dict(stage="preparation-rejected", reason=reason, boundaryGeneration=origin,
                        boundaryFileTime100ns=str(when), **extra)
        return
    if prepared or event == "sleep-steam-original-captured":
        pid, created = u64(detail.get("pid")), u64(detail.get("created"), string=True)
        if detail.get("identityAvailable") is not True or not pid or not created:
            return
        result = dict(stage="target-prepared" if prepared else "target-captured",
                      gamePid=pid, gameCreated100ns=str(created))
        # Older captures report the game but omit the ingress time and generation.
        if prepared or "boundaryGeneration" in detail:
            origin = owner if prepared else u64(detail["boundaryGeneration"])
            if not origin or origin > generation:
                return
            result["boundaryGeneration"] = origin
        if "boundaryFileTime100ns" in detail:
            when = u64(detail["boundaryFileTime100ns"], string=True)
            if not when or when < max(birth, created):
                return
            result["boundaryFileTime100ns"] = str(when)
        return result
    if event == "sleep-retry-original-wake-rejoined":
        entry = u64(detail.get("entryFileTime100ns"), string=True)
        exit_at = u64(detail.get("exitFileTime100ns"), string=True)
        seq, serial = u64(detail.get("suspendSequence")), u64(detail.get("suspendSerial"))
        if entry and exit_at and birth <= entry < exit_at and seq and serial:
            return dict(stage="retry-507-rejoined", entryFileTime100ns=str(entry),
                        exitFileTime100ns=str(exit_at), suspendSequence=seq, suspendSerial=serial)
        return
    if detail.get("repairTriggered") is not False:
        return
    if event == "sleep-steam-wake-proof-revoked-before-action":
        if detail.get("actionReplayAllowed") is False and detail.get("awaitingFreshFinalWake") is True:
            return dict(stage="proof-revoked")
        return
    admission = detail.get("wakeAdmission")
    epoch = u64(detail.get("configEpoch"))
    if not epoch or not isinstance(admission, dict):
        return
    boundary = u64(admission.get("boundaryFileTime"), string=True)
    origin = u64(admission.get("boundaryGeneration"))
    status = admission.get("originalBoundaryStatus")
    waiting = event == "sleep-steam-wake-await-kernel"
    armed = detail.get("observationArmed")
    if type(armed) is not bool or armed == waiting:
        return
    if waiting:
        if admission.get("status") != "waiting-confirmed-kernel-wake":
            return
        if status == "missing" and boundary == 0 and origin == 0:
            return dict(stage="missing-at-wait", configEpoch=epoch)
    elif admission.get("status") != "admitted":
        return
    if status != "current" or not boundary or boundary < birth or not origin or origin > generation:
        return
    result = dict(configEpoch=epoch, boundaryGeneration=origin, boundaryFileTime100ns=str(boundary))
    if waiting:
        return dict(result, stage="waiting-with-target")
    source = admission.get("source")
    if source in ("kernel-power-107-target-5", "kernel-power-507-reason-1"):
        when = u64(admission.get("eventFileTime"), string=True)
        if (admission.get("kernelWakeConfirmed") is not True or admission.get("proofFresh") is not True
                or not when or when <= boundary or "latestEntryFileTime" not in admission):
            return
        # Explicit null is emitted when no entry belongs to the current config epoch.
        if admission["latestEntryFileTime"] is None:
            return dict(result, stage="kernel-armed-entry-unavailable", source=source, eventFileTime100ns=str(when))
        entry = u64(admission.get("latestEntryFileTime"), string=True)
        if entry and when > entry:
            return dict(result, stage="kernel-107-armed" if source == "kernel-power-107-target-5"
                        else "kernel-507-armed", entryFileTime100ns=str(entry), eventFileTime100ns=str(when))
    elif source == "interactive-resume-committed-ready":
        interactive = u64(admission.get("eventFileTime"), string=True)
        completed = u64(admission.get("completedEventFileTime"), string=True)
        event_id = u64(admission.get("completedEventId"))
        if (admission.get("interactiveWakeConfirmed") is not True or admission.get("readyCommitMatched") is not True
                or admission.get("kernelWakeConfirmed") is not False or event_id not in (507, 107)
                or not interactive or not completed or "latestEntryFileTime" not in admission):
            return
        raw_entry = admission["latestEntryFileTime"]
        entry = 0 if raw_entry is None else u64(raw_entry, string=True)
        if entry is None or min(interactive, completed) <= max(boundary, entry):
            return
        # Only 507 limits how far the exit can follow the interactive PBT.
        if event_id == 507 and completed - interactive > 5000 * 10000:
            return
        return dict(result, stage=source, completedEventId=event_id,
                    interactiveFileTime100ns=str(interactive), completedFileTime100ns=str(completed))
    elif source == "pbt-resume-suspend-s3" and admission.get("modernStandby") is False:
        return dict(result, stage=source)


def steam_handoff_diagnostic(records, conflicts, unsequenced, birth):
    counts, recent = Counter(), deque(maxlen=MAX_STEAM_HANDOFF_ROWS)
    invalid = disputed = 0
    pending_retry = None
    for seq, (event, detail, generation, ref) in sorted(records.items()):
        retry, pending_retry = pending_retry, None
        if seq in conflicts:
            disputed += 1
            continue
        stage = steam_handoff_stage(event, detail, generation, birth)
        if not stage:
            invalid += 1
            continue
        counts[stage["stage"]] += 1
        record = dict(ref, generation=generation, **stage)
        # Only adjacent handoff statements by this writer. Matching original
        # times identify the pair, not delivery to the Steam engine.
        if stage["stage"] == "retry-507-rejoined":
            pending_retry = record
        elif retry and stage["stage"] == "kernel-507-armed":
            admission = detail["wakeAdmission"]
            if (retry["generation"] == generation == u64(admission.get("proofObservedGeneration"))
                    and admission.get("proofFollowedPreparedBoundary") is False
                    and retry["entryFileTime100ns"] == stage["entryFileTime100ns"]
                    and retry["exitFileTime100ns"] == stage["eventFileTime100ns"]
                    and int(stage["boundaryFileTime100ns"]) < int(stage["entryFileTime100ns"])):
                record["matchingRetrySequence"] = retry["writerSequence"]
        recent.append(record)
    return dict(counts=dict(counts), recent=list(recent), invalidRows=invalid,
                conflictingSequences=disputed, unsequencedRows=unsequenced, gameRecoveryProven=False)


def game_batch_queue_diagnostic(records, conflicts, other_writer, unsequenced):
    counts = {"empty": 0, "withTargets": 0}
    recent, invalid, conflicting = [], 0, 0
    for seq, (detail, writer_generation, ref) in sorted(records.items()):
        if seq in conflicts:
            conflicting += 1
            continue
        if not isinstance(detail, dict):
            invalid += 1
            continue
        generation = u64(detail.get("generation"))
        targets = u64(detail.get("targets"))
        inherited = u64(detail.get("inheritedSleepTargets"))
        if (not generation or generation != writer_generation or targets is None or
                inherited is None or inherited > targets):
            invalid += 1
            continue
        counts["withTargets" if targets else "empty"] += 1
        recent.append({"generation": generation, "targets": targets,
                       "inheritedSleepTargets": inherited, "fact": ref})
    return {"scope": "same-writer-and-generation;queue-target-count-only", "targetCounts": counts,
            "invalidRows": invalid, "conflictingSequences": conflicting, "otherWriterRows": other_writer,
            "unsequencedRows": unsequenced, "recent": recent[-MAX_GAME_RECOVERY_CHAINS:]}


def game_batch_terminal_diagnostic(records, conflicts, other_writer, unsequenced):
    bases = dict.fromkeys(("all-targets-done", "attempt-window-exhausted"), 0)
    recent, invalid, conflicting = [], 0, 0
    for seq, (detail, ref) in sorted(records.items()):
        if seq in conflicts:
            conflicting += 1
            continue
        if not isinstance(detail, dict):
            invalid += 1
            continue
        generation, attempt, elapsed, confirmed, pending, retained = (
            u64(detail.get(key)) for key in ("generation", "attempt", "elapsedMs", "confirmedThisAttempt",
                                             "pendingTargets", "retainedTargets"))
        final, basis = detail.get("final"), detail.get("basis")
        if (not generation or not attempt or elapsed is None or confirmed is None or pending is None or
                retained != pending or type(final) is not bool or detail.get("healthVerified") is not False or
                not ((basis == "all-targets-done" and pending == 0) or
                     (basis == "attempt-window-exhausted" and pending > 0 and final))):
            invalid += 1
            continue
        bases[basis] += 1
        recent.append({"generation": generation, "attempt": attempt, "elapsedMs": elapsed, "final": final,
                       "basis": basis, "confirmedThisAttempt": confirmed, "pendingTargets": pending, "fact": ref})
    return {"scope": "same-writer;batch-terminal-only;no-target-identity-or-gameplay-proof", "basisCounts": bases,
            "invalidRows": invalid, "conflictingSequences": conflicting, "otherWriterRows": other_writer,
            "unsequencedRows": unsequenced, "recent": recent[-MAX_GAME_RECOVERY_CHAINS:]}


def game_resume_classification_diagnostic(records, conflicts, other_writer, unsequenced):
    modes = dict.fromkeys(("ready-only", "not-ready-only", "legacy-unknown"), 0)
    recent, invalid, conflicting = [], 0, 0
    for seq, (detail, ref) in sorted(records.items()):
        if seq in conflicts:
            conflicting += 1
            continue
        if not isinstance(detail, dict) or not (generation := u64(detail.get("generation"))):
            invalid += 1
            continue
        if "gameReadyOnly" not in detail:
            mode = "legacy-unknown"
        else:
            ready_only, manual = detail["gameReadyOnly"], detail.get("confirmedUserWake")
            if (type(ready_only) is not bool or type(manual) is not bool or
                    (ready_only and manual) or detail.get("powerActionDispatched") is not False):
                invalid += 1
                continue
            mode = "ready-only" if ready_only else "not-ready-only"
        modes[mode] += 1
        recent.append({"generation": generation, "mode": mode, "fact": ref})
    return {"scope": "same-writer;classification-only;not-ready-publication-or-game-recovery-proof",
            "modeCounts": modes, "invalidRows": invalid, "conflictingSequences": conflicting,
            "otherWriterRows": other_writer, "unsequencedRows": unsequenced,
            "recent": recent[-MAX_GAME_RECOVERY_CHAINS:]}


def game_wake_supersession_diagnostic(records, conflicts, other_writer, unsequenced, birth):
    stages = dict.fromkeys(("batch-admission", "batch-dispatch"), 0)
    recent, invalid, conflicting = [], 0, 0
    for seq, (detail, ref) in sorted(records.items(), reverse=True):
        if seq in conflicts:
            conflicting += 1
            continue
        if not isinstance(detail, dict):
            invalid += 1
            continue
        stage = detail.get("stage")
        generation, queued, entry = (u64(detail.get(key)) for key in (
            "generation", "wakeQueuedFileTime100ns", "laterQualified506FileTime100ns"))
        original = u64(detail.get("wakeOriginal507FileTime100ns", 0))
        cutoff = original or queued
        if (not isinstance(stage, str) or stage not in stages or not generation or generation == MAX_U64 or
                queued is None or original is None or entry is None or not birth <= queued < MAX_U64 or
                not birth <= cutoff < entry < MAX_U64 or cutoff > queued):
            invalid += 1
            continue
        stages[stage] += 1
        if len(recent) < MAX_GAME_RECOVERY_CHAINS:
            recent.append({"fact": ref, "stage": stage, "generation": generation,
                           "wakeQueuedFileTime100ns": str(queued), "laterQualified506FileTime100ns": str(entry),
                           "wakeOriginal507FileTime100ns": str(original) if original else None,
                           "comparisonFileTime100ns": str(cutoff)})
    return {"scope": "same-writer;stage-local-veto;not-kernel-entry-or-gameplay-proof",
            "recorded": sum(stages.values()), "stageCounts": stages, "invalidRows": invalid,
            "conflictingSequences": conflicting, "otherWriterRows": other_writer,
            "unsequencedRows": unsequenced, "recent": recent[::-1]}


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

    accepted_by_target = defaultdict(list)
    for (generation, pid, birth, ordinal), attempts in groups[GAME_ATTEMPT].items():
        if len(attempts) != 1:
            continue
        seq, detail, ref = attempts[0]
        owner = u64(detail.get("sleepOwnerGeneration"))
        elapsed = u64(detail.get("elapsedMs"))
        if (owner and owner <= generation and elapsed is not None and detail.get("owner") == "sleep" and
                detail.get("apiAccepted") is True and detail.get("confirmationOnly") is False and
                detail.get("ready") is True and detail.get("sameSession") is True and detail.get("final") is False):
            accepted_by_target[generation, pid, birth, owner].append((seq, ordinal, elapsed, ref))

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
        # Historical confirmations lack this field. When present, the two receipts
        # must describe the same lease owner as well as the same process.
        matching_owner = ("sleepOwnerGeneration" not in confirmation or
                          u64(confirmation["sleepOwnerGeneration"]) == owner)
        if not (same_observation and owner and owner <= key[0] and matching_owner and
                attempt.get("owner") == "sleep" and positive_basis and
                attempt.get("ready") is True and attempt.get("sameSession") is True and
                attempt.get("threadStateKnown") is True and u64(attempt.get("threads")) and
                u64(attempt.get("suspendedThreads")) == 0 and confirmation.get("markerRemoved") is True):
            counts["notConfirmedSleepLeasePairs"] += 1
            continue
        counts["correlatedSleepLeaseConfirmations"] += 1
        pauses = groups[GAME_PAUSE].get((owner, key[1], key[2]), ())
        pause_ref, pause_sequence = None, 0
        pause_basis = "no-verified-pause-receipt"
        pause_threads = None
        if len(pauses) == 1 and pauses[0][0] < at:
            _, pause, ref = pauses[0]
            if (u64(pause.get("schemaVersion")) == 1 and pause.get("paused") is True and
                    u64(pause.get("candidatePid")) == key[1]):
                pause_ref = ref
                pause_sequence = pauses[0][0]
                counts["withEarlierExactPauseReceipt"] += 1
                reused = pause.get("existingLeaseReused")
                if reused is True:
                    pause_basis = "reused-existing-lease"
                elif reused is False and pause.get("ntApiAccepted") is True:
                    pause_basis = "new-suspend-api-accepted"
                else:
                    pause_basis = "pause-reported-basis-unconfirmed"
                verification = pause.get("threadVerification")
                if isinstance(verification, dict) and all(verification.get(flag) is True for flag in
                        ("attempted", "known", "identityMatches", "contextMatches")):
                    total = u64(verification.get("threads"))
                    suspended = u64(verification.get("suspendedThreads"))
                    if total and suspended is not None and suspended <= total:
                        all_suspended = suspended == total
                        if verification.get("allSuspended") is all_suspended:
                            pause_threads = {"threads": total, "suspendedThreads": suspended,
                                             "allSuspended": all_suspended}
        # Elapsed values are batch-relative. Older facts lack a unique batch
        # ID, so matching earlier attempts are not causal proof.
        earlier = []
        if attempt.get("confirmationOnly") is True:
            candidates = accepted_by_target.get((*key[:3], owner), ())
            earlier = [{"attempt": ordinal, "batchElapsedMs": prior_elapsed, "receipt": ref}
                       for seq, ordinal, prior_elapsed, ref in sorted(candidates)
                       if pause_sequence < seq < at and ordinal < key[3] and prior_elapsed <= elapsed]
        chains.append((done, {"generation": key[0], "pid": key[1], "processCreated100ns": str(key[2]),
                              "attempt": key[3], "sleepOwnerGeneration": owner,
                              "basis": confirmation["basis"], "apiAcceptedThisAttempt": attempt["apiAccepted"],
                              "confirmedBatchElapsedMs": elapsed,
                              "earlierMatchingAcceptedAttempts": earlier[-MAX_GAME_RECOVERY_CHAINS:],
                              "pauseBasis": pause_basis, "pauseThreadVerification": pause_threads,
                              "pauseReceipt": pause_ref, "attemptReceipt": attempt_ref,
                              "confirmReceipt": confirmation_ref}))
    names = ("invalidRows", "conflictingSequences", "ambiguousConfirmationKeys", "unpairedConfirmations",
             "notConfirmedSleepLeasePairs", "correlatedSleepLeaseConfirmations", "withEarlierExactPauseReceipt")
    return {"scope": "same-writer;exact-game-birth;logged-native-leases-not-physical-sleep-or-usable-gameplay",
            "recorded": {event: counts[event] for event in GAME_RECOVERY_EVENTS},
            **{name: counts[name] for name in names}, "otherWriterRows": other_writer,
            "unsequencedRows": unsequenced,
            "recent": [chain for _, chain in sorted(chains)[-MAX_GAME_RECOVERY_CHAINS:]]}


def collection_read_pacing(reads):
    scope = ("discovery-collection-and-between-observations-only;snapshot-loads-unpaced;"
             "not-CPU-time;strict-readback-and-restore-unpaced")
    if not isinstance(reads, dict) or reads.get("scope") != scope:
        return None
    keys = ("admittedReads", "requestedWaitMs")
    totals = {key: u64(reads.get(key)) for key in (*keys, "minimumGapMs")}
    if None in totals.values() or not totals["minimumGapMs"]:
        return None
    result = {**totals, "scope": scope}
    phases = reads.get("phases")
    names = ("discovery", "betweenObservations")
    if isinstance(phases, dict) and all(isinstance(phases.get(name), dict) for name in names):
        split = {name: {key: u64(phases[name].get(key)) for key in keys} for name in names}
        valid_counts = all(None not in phase.values() for phase in split.values())
        if valid_counts and all(sum(phase[key] for phase in split.values()) == totals[key] for key in keys):
            result["phases"] = split
    return result


def static_wake_work_timing(evidence):
    elapsed = u64(evidence.get("elapsedMs"))
    timing = evidence.get("workTimingV1")
    if (elapsed is None or evidence.get("elapsedScope") != "operation-uptime;may-include-suspension;not-CPU-time" or
            not isinstance(timing, dict) or timing.get("scope") != "disjoint-call-uptime;may-include-suspension;not-CPU-time"):
        return None
    stages = {}
    for name in ("softwareSnapshot", "write", "journalPersist"):
        stage = timing.get(name)
        if not isinstance(stage, dict):
            return None
        calls, duration = u64(stage.get("calls")), u64(stage.get("elapsedMs"))
        if calls is None or duration is None or (calls == 0 and duration):
            return None
        stages[name] = {"calls": calls, "elapsedMs": duration}
    if sum(stage["elapsedMs"] for stage in stages.values()) > elapsed:
        return None
    # Legacy totals remain useful even when the optional phase breakdown
    # is missing or invalid. Never add these nested times to the outer sum.
    snapshot = stages["softwareSnapshot"]
    purposes = timing["softwareSnapshot"].get("byPurpose")
    if isinstance(purposes, dict) and set(purposes) == {"planning", "strict"}:
        split = {}
        for name, part in purposes.items():
            if not isinstance(part, dict):
                break
            calls, ms = u64(part.get("calls")), u64(part.get("elapsedMs"))
            if calls is None or ms is None or (not calls and ms):
                break
            split[name] = {"calls": calls, "elapsedMs": ms}
        else:
            if all(sum(part[key] for part in split.values()) == snapshot[key] for key in ("calls", "elapsedMs")):
                snapshot["byPurpose"] = split
    phases = timing["softwareSnapshot"].get("phases")
    if isinstance(phases, dict):
        parts = {}
        previous = snapshot["calls"]
        for name in ("callerNames", "command", "parse"):
            part = phases.get(name)
            if not isinstance(part, dict):
                break
            count, ms = u64(part.get("calls")), u64(part.get("elapsedMs"))
            if (count is None or ms is None or count > previous or (not count and ms) or
                    (name == "callerNames" and count != previous)):
                break
            parts[name] = {"calls": count, "elapsedMs": ms}
            previous = count
        else:
            if sum(part["elapsedMs"] for part in parts.values()) <= snapshot["elapsedMs"]:
                snapshot["phases"] = parts
    return {"scope": timing["scope"], **stages}


OVERRIDE_NAME_FAILURE = "override-name-evidence-ambiguous-or-mismatched"
OVERRIDE_SCAN_ERROR = "global-software-snapshot: " + OVERRIDE_NAME_FAILURE


def override_mismatch_detail(row):
    if (isinstance(row, dict) and row.get("section") in ("PROCESS", "SERVICE", "DRIVER") and
            row.get("reason") in ("no-registry-match", "multiple-prefixes", "duplicate-caller",
                                  "no-recognized-flag") and type(row.get("nonAscii")) is bool and
            u64(row.get("line")) and u64(row.get("registryNames")) is not None and
            u64(row.get("matchedRows")) is not None and row["matchedRows"] <= row["registryNames"] and
            row["matchedRows"] < row["line"]):
        return {"nameMismatchV1": {k: row[k] for k in (
            "section", "reason", "nonAscii", "line", "registryNames", "matchedRows")}}
    return {}


def override_journal_coverage(raw):
    # A journal can survive several Native launches. Do not join it to the exporter.
    if not raw:
        return None
    try:
        journal = load_json(raw.decode("utf-8-sig"))
    except (ValueError, RecursionError):
        return None
    if (not isinstance(journal, dict) or journal.get("owner") != "ymcc.static-wake.v1" or
            u64(journal.get("schema")) != 1 or journal.get("enabled") is not True or
            journal.get("scanInProgress") is not False or not u64(journal.get("lastScanEpoch")) or
            not isinstance(journal.get("scanErrors"), list)):
        return None
    failures = [e for e in journal["scanErrors"] if isinstance(e, dict) and
                e.get("scope") == "global-software-snapshot"]
    if len(failures) != 1:
        return None
    failure = failures[0]
    if (failure.get("kind") != "software" or failure.get("phase") not in ("scan-observe", "scan-retained-software") or
            failure.get("coverage") != "UNKNOWN" or failure.get("error") != OVERRIDE_SCAN_ERROR or
            failure.get("writeFailuresClaimed") is not False):
        return None
    counts = {k: u64(failure.get(k)) for k in ("planned", "visited", "unvisited", "affected", "queryAttempts")}
    if (None in counts.values() or not counts["visited"] or not counts["queryAttempts"] or
            counts["visited"] + counts["unvisited"] != counts["planned"] or
            counts["affected"] != counts["unvisited"] + 1):
        return None
    return dict(scope="archived-journal-only", lastScanEpoch=journal["lastScanEpoch"], phase=failure["phase"],
                coverage="UNKNOWN", writeFailuresClaimed=False, **counts,
                **override_mismatch_detail(failure.get("nameMismatchV1")))


def static_wake_outcome(chain):
    events, details, refs, scopes = zip(*chain)
    scope = scopes[0]
    if scope is None or any(item != scope for item in scopes) or not all(isinstance(item, dict) for item in details):
        return None
    start, result = details[:2]
    status, evidence = result.get("status"), result.get("operationEvidence")
    if (not isinstance(status, dict) or not isinstance(evidence, dict) or
            u64(start.get("generation")) != scope[1] or
            ("generation" in result and u64(result["generation"]) != scope[1])):
        return None
    pending = u64(status.get("restorePending"))
    error = status.get("lastError")
    extra = {}
    if events == STATIC_WAKE_EVENTS[:2]:
        if not (start.get("trigger") == "delayed-boot-or-confirmed-wake" and u64(start.get("delayMs")) == 60000 and
                evidence.get("action") == "scan"):
            return None
        loads, reads = evidence.get("softwareSnapshot"), evidence.get("collectionReadPacing")
        if result.get("ok") is True:
            retained = {key: u64(status.get(key)) for key in ("software", "devices", "timers")}
            if not (status.get("enabled") is True and status.get("phase") == "applied" and
                    pending == 0 and u64(status.get("failed")) == 0 and error == "" and
                    None not in retained.values()):
                return None
            outcome = "scan-reported-applied"
            extra = {"reportedRetainedCounts": retained, "reportedElapsedMs": u64(evidence.get("elapsedMs"))}
            pacing = collection_read_pacing(reads)
            if pacing is not None:
                extra["reportedCollectionReadPacing"] = pacing
        elif (result.get("ok") is False and status.get("phase") == "partial" and
              status.get("enabled") is True and u64(status.get("failed")) and
              error == OVERRIDE_SCAN_ERROR and
              isinstance(loads, dict) and loads.get("stoppedOnGlobalFailure") is True and
              loads.get("firstFailure") == OVERRIDE_NAME_FAILURE and
              u64(loads.get("loadAttempts"))):
            outcome = "scan-partial-override-name-mismatch"
            extra["reportedElapsedMs"] = u64(evidence.get("elapsedMs"))
            timing = evidence.get("workTimingV1")
            snapshot = timing.get("softwareSnapshot") if isinstance(timing, dict) else None
            row = snapshot.get("nameMismatchV1") if isinstance(snapshot, dict) else None
            extra.update(override_mismatch_detail(row))
        elif (result.get("ok") is False and pending and status.get("enabled") is False and
              status.get("phase") == "restore-pending" and error == LEGACY_SCAN_BLOCKER and
              isinstance(loads, dict) and u64(loads.get("loadAttempts")) == 0 and
              isinstance(reads, dict) and u64(reads.get("admittedReads")) == 0):
            outcome = "scan-entered-restore-pending"
        else:
            return None
    elif events == STATIC_WAKE_EVENTS[2:]:
        skip = details[2]
        ordinal = u64(start.get("restorePrerequisiteOrdinal"))
        if not (result.get("ok") is False and pending and
                ordinal not in (None, 0, MAX_U64) and u64(result.get("restorePrerequisiteOrdinal")) == ordinal ==
                u64(skip.get("restorePrerequisiteOrdinal")) and u64(skip.get("generation")) == scope[1] and
                start.get("trigger") == "scan-prerequisite" and result.get("trigger") == "automatic-scan-prerequisite" and
                evidence.get("action") == "restore" and skip.get("reason") == "restore-prerequisite-failed" and
                skip.get("restoreReportedOk") is False and skip.get("retry") is False and
                isinstance(error, str) and 0 < len(error) <= 256 and skip.get("lastError") == error):
            return None
        outcome = "scan-skipped-restore-prerequisite-failed"
        stages = result.get("restoreFailureStages")
        counters = ("observeRead", "prewriteRead", "write", "readback", "readbackMismatch",
                    "softwareSkippedAfterSnapshotFailure")
        if (isinstance(stages, dict) and all(u64(stages.get(k)) is not None for k in counters)
                and stages.get("stop") in ("none", "journal-update-stopped", "journal-unavailable",
                                           "canceled-or-deadline")):
            extra["restoreFailureStages"] = {k: stages[k] for k in (*counters, "stop")}
        initial = u64(start.get("restorePending"))
        if initial and initial >= pending:
            extra["restorePendingBefore"] = initial
            extra["pendingCountDecrease"] = initial - pending
    else:
        return None
    qualified_timing = static_wake_work_timing(evidence)
    if qualified_timing is not None:
        extra["reportedWorkTimingV1"] = qualified_timing
    timing = evidence.get("workTimingV1")
    writes = timing.get("write") if isinstance(timing, dict) else None
    return {"outcome": outcome, "start": refs[0], "result": refs[1], "skip": refs[2] if len(refs) == 3 else None,
            "restorePending": pending, "reportedLastError": error,
            "recordedWriteCalls": u64(writes.get("calls")) if isinstance(writes, dict) else None, **extra}


def static_wake_record(row, event, detail, ref):
    thread = u64(row.get("writerThreadId"))
    generation = u64(row.get("writerPowerGeneration"))
    return event, detail, ref, (thread, generation) if thread and generation else None


def static_wake_diagnostic(records, conflicts, other_writer, unsequenced, *, historical=False):
    groups, recent, unqualified = Counter(), [], 0
    for seq, (event, detail, _, _) in sorted(records.items(), reverse=True):
        if not isinstance(detail, dict):
            continue
        status = detail.get("status")
        if event == "static-wake-scan-result" and (detail.get("ok") is True or
                (isinstance(status, dict) and status.get("lastError") in (LEGACY_SCAN_BLOCKER, OVERRIDE_SCAN_ERROR))):
            length = 2
        elif event == "static-wake-auto-skipped" and detail.get("reason") == "restore-prerequisite-failed":
            length = 3
        else:
            continue
        # Legacy scan has no operation ID. Do not bridge gaps or conflicting journal rows.
        chain = [records.get(i) if i not in conflicts else None for i in range(seq - length + 1, seq + 1)]
        outcome = static_wake_outcome(chain) if all(chain) else None
        if outcome is None:
            unqualified += 1
            continue
        groups[outcome["outcome"]] += 1
        if len(recent) < 32:
            recent.append(outcome)
    writer_scope = "same-non-exporter-writer" if historical else "same-exporter-writer"
    return {"scope": writer_scope + ";contiguous-journal-receipts;not-device-identity-or-power-evidence",
            "recorded": sum(groups.values()), "outcomeCounts": dict(groups), "unqualifiedTerminalRows": unqualified,
            "otherWriterRows": other_writer, "unsequencedRows": unsequenced,
            "conflictingSequences": len(records.keys() & conflicts), "recent": recent[::-1]}


def static_wake_delay_at_export(receipt, operation, pid, arm, sequences, conflicts):
    state, payload = receipt
    if not arm or state or not export_operation_bound(payload, operation, pid):
        return None
    row, detail, ref = arm
    seq = ref["writerSequence"]
    if not isinstance(detail, dict) or seq in conflicts or seq != max(sequences, default=0):
        return None
    tick = u64(row.get("observedTickMs"))
    start = u64(operation["startedTickMs"], string=True)
    delay = u64(detail.get("delayMs"))
    generation = u64(detail.get("generation"))
    clock = ("timestampUtc/utcEpochMs=record-creation-wall-clock;observedTickMs=Windows-boot-monotonic;"
             "time=legacy-local-label;details-time-is-original-event-evidence")
    if (u64(row.get("factSchemaVersion")) != 2 or row.get("clockScope") != clock
            or not tick or start < tick or delay != 60000 or detail.get("periodic") is not False
            or not generation or generation != u64(row.get("writerPowerGeneration"))
            or u64(detail.get("suspendSerial")) is None or detail.get("trigger") not in
            ("startup", "confirmed-wake-or-enable", "restore-completed")):
        return None
    elapsed = start - tick
    return {"scope": "same-writer-boot-tick;export-start-not-snapshot-cutoff-or-timer-execution",
            "arm": ref, "trigger": detail["trigger"], "armedRecordTickMs": tick, "exportStartedTickMs": start,
            "delayMs": delay, "elapsedAtExportStartMs": elapsed,
            "exportStartedBeforeRecordedDelayElapsed": elapsed < delay, "scanOutcomeProven": False}


def overlay_observations(raw, pid, birth, generation, game):
    """Local labels for the exact original game. No inference of continuous isolation."""
    if not raw or not isinstance(game, dict) or game.get("identityMatches") is not True:
        return []
    target = u64(game.get("pid")), u64(game.get("created"), string=True)
    if not all(target):
        return []
    edges = []
    for line_no, line in enumerate(raw.splitlines(), 1):
        if b"game-overlay-surface" not in line:
            continue
        try:
            row = load_json(line.decode("utf-8-sig"))
        except (ValueError, RecursionError):
            continue
        if (not isinstance(row, dict) or row.get("event") != "game-overlay-surface" or
                row.get("phase") not in ("presented", "hidden") or
                u64(row.get("pid")) != pid or u64(row.get("writerProcessCreation100ns"), string=True) != birth or
                u64(row.get("powerGeneration")) != generation):
            continue
        presentation = row.get("presentation")
        overlay = presentation.get("overlay") if isinstance(presentation, dict) else None
        if (not isinstance(overlay, dict) or u64(overlay.get("power")) != generation or
                (u64(overlay.get("targetPid")), u64(overlay.get("targetBirth"), string=True)) != target or
                not u64(overlay.get("session")) or overlay.get("originalUiInput") is not True or
                not isinstance(row.get("time"), str) or not re.fullmatch(
                    r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}", row["time"])):
            continue
        edges.append(dict(line=line_no, localLabel=row["time"], phase=row["phase"], session=overlay["session"],
                          controllerReady=row.get("controllerReady") if type(row.get("controllerReady")) is bool else None))
        if len(edges) > 16:
            edges.pop(0)
    return edges


def controller_episode_counts(detail, generation):
    if not generation or not isinstance(detail, dict) or u64(detail.get("generation")) != generation:
        return None
    data = detail.get("controllerObservationsV1")
    if not isinstance(data, dict):
        return None
    keys = ("empty", "nonempty", "unknown", "emptyWhileYmccForeground", "emptyWhileGameForeground")
    counts = {k: u64(data.get(k)) for k in keys}
    if (None in counts.values() or sum(counts[k] for k in keys[:3]) > 48 or
            counts[keys[3]] + counts[keys[4]] > counts["empty"]):
        return None
    return counts


def neptune_ui_samples(lifecycle, pid, birth, generation):
    """One UI event stream only. Neither a slot count nor proof of delivery."""
    counts = Counter()
    for line in lifecycle.splitlines():
        if b'neptune-hid' not in line or b'virtual-ui-output' not in line:
            continue
        try:
            row = load_json(line.decode("utf-8-sig"))
        except (ValueError, RecursionError):
            continue
        if (not isinstance(row, dict) or row.get("event") != "virtual-ui-output" or
                row.get("inputSource") != "neptune-hid" or row.get("powerLifecycle") != "ready" or
                u64(row.get("pid")) != pid or u64(row.get("powerGeneration")) != generation or
                u64(row.get("writerProcessCreation100ns"), string=True) != birth):
            continue
        live = row.get("sourceLive")
        counts["live" if live is True else "notLive" if live is False else "unknown"] += 1
    return dict(counts)


def neptune_resume_reads(lifecycle, pid, birth, ready_rows, conflicts):
    """Report local source observations only for an unambiguous Ready commit."""
    if b'neptune-hid' not in lifecycle or b'power-input-recovery-settled' not in lifecycle:
        return []
    commits, excluded = {}, set()
    for seq, (event, generation, detail) in ready_rows.items():
        if event != "shared-ready-gate-committed":
            continue
        serial = u64(detail.get("suspendSerial"))
        if (generation in commits or seq in conflicts or serial is None or
                u64(detail.get("generation")) != generation or detail.get("fanOnly") is not False):
            excluded.add(generation)
        else:
            commits[generation] = (seq, serial)
    if not commits:
        return []
    settled, reads = {}, defaultdict(list)
    for line in lifecycle.splitlines():
        if b'power-input-recovery-settled' not in line and not (
                b'input-host-frame-evidence' in line and b'neptune-hid' in line):
            continue
        try:
            row = load_json(line.decode("utf-8-sig"))
        except (ValueError, RecursionError):
            continue
        if (not isinstance(row, dict) or u64(row.get("pid")) != pid or
                u64(row.get("writerProcessCreation100ns"), string=True) != birth or
                row.get("powerLifecycle") != "ready"):
            continue
        gen = u64(row.get("powerGeneration"))
        if gen not in commits or gen in excluded:
            continue
        if row.get("event") == "power-input-recovery-settled":
            tick = u64(row.get("resumeCommitTickMs"))
            flags = tuple(row.get(k) for k in ("retainedWriter", "inputReady", "rawRegistrationSucceeded"))
            if (not tick or row.get("clock") != "windows-boot-tick-ms" or
                    u64(row.get("generation")) != gen or u64(row.get("suspendSerial")) != commits[gen][1] or
                    not all(type(v) is bool for v in flags) or
                    settled.setdefault(gen, (tick, flags)) != (tick, flags)):
                excluded.add(gen)
            continue
        source = row.get("source")
        if (row.get("event") != "input-host-frame-evidence" or row.get("family") != "valve-steam-deck" or
                not isinstance(source, dict) or source.get("inputSource") != "neptune-hid" or
                u64(source.get("powerGeneration")) != gen or source.get("readContextStable") is not True or
                source.get("snapshotKnown") is not True or source.get("live") is not True):
            continue
        start, observed = u64(source.get("readStartedTick")), u64(row.get("observedTick"))
        if start and observed and start <= observed:
            reads[gen].append((start, observed))
    result = []
    for gen in sorted((reads.keys() & settled.keys()) - excluded, key=lambda g: commits[g][0]):
        tick, (kept, ready, registered) = settled[gen]
        delay = min((start-tick for start, end in reads[gen] if tick < start and end <= tick+30000), default=None)
        if delay is not None:
            result.append(dict(generation=gen, readySequence=commits[gen][0], suspendSerial=commits[gen][1],
                               retainedWriter=kept, inputReady=ready, rawRegistrationSucceeded=registered,
                               earliestRecordedReadMs=delay, gameInputProven=False, hardwarePacketAgeKnown=False))
    return result[-16:]


def controller_visibility(raw, snapshots, pid, birth, lifecycle=b"", *, current=False):
    """Compare independent observations in one process generation without inferring delivery."""
    result = {"scope": "same-writer-generation-independent-samples", "gameInputProven": False,
              "state": "unavailable"}
    try:
        if not raw:
            return result
        report = load_json(raw.decode("utf-8-sig"))
        if not isinstance(report, dict):
            return result
        if (u64(report.get("writerPid")) != pid or
                u64(report.get("writerProcessCreation100ns"), string=True) != birth):
            return dict(result, state="other-or-unknown-writer")
        generation = u64(report.get("generation"))
        observations = report.get("observations")
        if current and generation == 0 and report.get("phase") == "idle":
            power = u64(report.get("currentPowerGeneration"))
            if power:
                result["idlePowerGeneration"] = power
                result["idleNeptuneUiSamples"] = neptune_ui_samples(lifecycle, pid, birth, power)
            return result
        if not generation or not isinstance(observations, list):
            return result
        if current:
            if u64(report.get("currentPowerGeneration")) != generation:
                return dict(result, state="other-or-unknown-generation")
            for key in ("phase", "reason", "reportState"):
                value = report.get(key)
                if isinstance(value, str) and re.fullmatch(r"[a-z0-9-]{1,128}", value):
                    result[key] = value
        counts = Counter()
        for sample in observations:
            count = u64(sample.get("controllerCount")) if isinstance(sample, dict) else None
            devices = sample.get("inputControllers") if isinstance(sample, dict) else None
            if count is None or not isinstance(devices, list) or len(devices) != count:
                counts["unknown"] += 1
            elif sample.get("controllerListValid") is not True:
                counts["unverifiedEmpty" if count == 0 else "unverifiedNonempty"] += 1
            else:
                counts["nonempty" if count else "empty"] += 1
        samples = Counter()
        for line in snapshots.splitlines():
            if b'wake-truth-snapshot' not in line:
                continue
            try:
                row = load_json(line.decode("utf-8-sig"))
            except (ValueError, RecursionError):
                continue
            if (not isinstance(row, dict) or row.get("event") != "wake-truth-snapshot" or
                    u64(row.get("writerPid")) != pid or
                    u64(row.get("writerProcessCreation100ns"), string=True) != birth or
                    u64(row.get("generation")) != generation):
                continue
            mask = u64(row.get("connectedMask"))
            samples["unknown" if mask is None or mask > 15 else "connected" if mask else "empty"] += 1
        final = "unknown"
        after = report.get("after")
        if isinstance(after, dict) and u64(after.get("generation")) == generation:
            steam = after.get("steam")
            context = steam.get("inputContext") if isinstance(steam, dict) else None
            if isinstance(context, dict) and context.get("controllerListValid") is True:
                devices = context.get("controllers")
                if isinstance(devices, list):
                    final = "nonempty" if devices else "empty"
        if isinstance(after, dict) and u64(after.get("generation")) == generation:
            result["lastOriginalGameOverlayEdges"] = overlay_observations(lifecycle, pid, birth, generation, after.get("game"))
        result["currentSteamList" if current else "finalSteamList"] = final
        return dict(result, generation=generation, steamSamples=dict(counts),
                    neptuneUiSamples=neptune_ui_samples(lifecycle, pid, birth, generation),
                    xinputSnapshots=dict(samples),
                    state="observed" if counts["empty"] + counts["nonempty"] and
                    samples["connected"] + samples["empty"] else "incomplete")
    except (BadZipFile, ValueError, RecursionError, RuntimeError, OSError):
        return result


def audit(path, *, candidate_path=None, candidate_receipt_path=None, final_readback=None):
    if final_readback is not None and candidate_receipt_path is None:
        raise ValueError("final readback requires a candidate receipt")
    if candidate_receipt_path is not None and candidate_path is None:
        raise ValueError("candidate receipt requires a candidate package")
    candidate = candidate_native(candidate_path) if candidate_path is not None else None
    receipt_binding = bind_candidate_receipt(candidate, candidate_receipt_path, final_readback) if candidate_receipt_path is not None else None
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
            def optional_observation(name):
                try:
                    return member(archive, name, optional=True)
                except (BadZipFile, ValueError, RuntimeError, OSError):
                    return b""
            recovery_raw = optional_observation("wake-recovery-last.json")
            current_raw = optional_observation("wake-recovery-current.json")
            journal_coverage = override_journal_coverage(optional_observation("journal-v1.json"))
            lifecycle = optional_observation("native-lifecycle.log")
            snapshots = b""
            if recovery_raw or current_raw:
                snapshots = optional_observation("virtual-gamepad.log")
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
    visibility = controller_visibility(recovery_raw, snapshots, pid, birth, lifecycle)
    current_visibility = controller_visibility(current_raw, snapshots, pid, birth, lifecycle, current=True)
    del recovery_raw, current_raw, snapshots
    build["runningMarker"] = running_comparison(running_receipt, operation, pid, birth, candidate)
    availability_error, availability_payload = running_receipt
    if (auxiliary_report["state"] == "NO_RECEIPT" and not availability_error and
            export_operation_bound(availability_payload, operation, pid)):
        # A suppressed query has no owned report path. Its decision can still
        # be retained in the availability member for this export operation.
        availability_report, availability_selected = classify_report_receipt(
            availability_payload.get("windowsSleepDiagnostics"), {"availabilityMember": AVAILABILITY})
        if availability_report["state"] in ("QUERY_SUPPRESSED_AFTER_DEADLINE", "EXPORT_POWER_CONTEXT_UNAVAILABLE"):
            auxiliary_report, selected_evidence = availability_report, availability_selected
    counts = dict(writerRows=0, otherWriterRows=0, malformedRows=0, duplicateRows=0,
                  invalidRows=0, untimedWakes=0, dispatchOnlyRows=0, routeRows=0,
                  calls=0, callsWithoutIntentAnchor=0, stagedCalls=0, longScreenOffSequenceConflicts=0)
    wakes, calls, seen, s0_button_beginnings = {}, {}, {}, {}
    retry_summaries = {}
    timeout_due_rows = {}
    timeout_stops, timeout_stop_unsequenced = {}, Counter()
    timeout_stop_other_writer = unbound_timeout_stops = 0
    deadline_blocks, deadline_block_unsequenced, unbound_deadline_blocks = {}, Counter(), 0
    game_recovery_rows, game_recovery_unsequenced, game_recovery_other_writer = {}, 0, 0
    steam_rows, steam_unsequenced, steam_other_writer, steam_unbound = {}, Counter(), 0, 0
    game_queue_rows, game_queue_unsequenced, game_queue_other_writer = {}, 0, 0
    game_batch_rows, game_batch_unsequenced, game_batch_other_writer = {}, 0, 0
    game_classification_rows, game_classification_unsequenced, game_classification_other_writer = {}, 0, 0
    game_superseded_rows, game_superseded_unsequenced, game_superseded_other_writer = {}, 0, 0
    static_wake_rows, static_wake_unsequenced, static_wake_other_writer = {}, 0, 0
    latest_static_wake_arm = None
    historical_wake_rows, historical_wake_unsequenced = {}, Counter()
    historical_sequences, historical_conflicts = {}, set()
    retry_summary_unsequenced = retry_summary_without_call_fields = 0
    ambiguous_serials = set()
    long_sessions, journal_sequences, sequence_conflicts = {}, {}, set()
    broadcasts, receipt_vetoes, admission_vetoes = {}, {}, {}
    admission_unsequenced = 0
    final_capability_vetoes = {event: {} for event in FINAL_CAPABILITY_VETO_FIELDS}
    final_capability_unsequenced = dict.fromkeys(FINAL_CAPABILITY_VETO_FIELDS, 0)
    final_capability_other_writer = dict.fromkeys(FINAL_CAPABILITY_VETO_FIELDS, 0)
    no_sleep_vetoes, no_sleep_unsequenced, no_sleep_other_writer = {}, 0, 0
    before_budget_rows, before_budget_invalid, before_budget_other_writer = {}, 0, 0
    button_vetoes, button_veto_unsequenced, button_veto_other_writer = {}, 0, 0
    handoff_rejections, handoff_unsequenced, handoff_other_writer = {}, 0, 0
    ac_segments, ac_unsequenced, ac_other_writer = {}, 0, 0
    idle_exits, idle_unsequenced, idle_other_writer = {}, 0, 0
    late_idle_exits, late_idle_unsequenced, late_idle_other_writer = {}, 0, 0
    window_vetoes, window_veto_unsequenced, window_veto_other_writer = {}, 0, 0
    resume_stops, resume_stop_unsequenced, resume_stop_other_writer = {}, 0, 0
    s3_completion_rows, s3_completion_unsequenced, s3_completion_other_writer = {}, 0, 0
    s4_ready_rows = {}
    controller_episodes = {}
    post_s4_rows = {}
    s0_control_entries = defaultdict(dict)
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
            before_budget = (event == "sleep-retry-canceled" and isinstance(detail, dict) and
                             detail.get("reason") == DISABLED_BEFORE_BUDGET)
            window_veto_kind = s0_window_veto_kind(event, detail)
            resume_stop_kind = resume_boundary_stop_kind(event, detail)
            idle_marker = has_idle_display_marker(event, detail)
            late_reason = detail.get("reason") if event == "s0-wake-ignored" and isinstance(detail, dict) else None
            late_idle_marker = isinstance(late_reason, str) and late_reason in LATE_IDLE_DISPLAY_REASONS
            writer = u64(row.get("writerPid")), u64(row.get("writerProcessCreation100ns"), string=True)
            seq = u64(row.get("writerSequence"))
            ref = {"member": name, "line": number, "writerSequence": seq}
            if event == "sleep-recovery-automatic-result" and all(writer) and seq and seq != MAX_U64:
                gen = u64(row.get("writerPowerGeneration"))
                observed = controller_episode_counts(detail, gen)
                if observed is not None:
                    controller_episodes.setdefault((writer, seq), dict(
                        writerPid=writer[0], writerProcessCreation100ns=str(writer[1]), generation=gen,
                        receipt=ref, observations=observed, gameInputProven=False))
            if event in STEAM_HANDOFF_EVENTS:
                if writer != (pid, birth):
                    steam_other_writer += 1
                if not all(writer):
                    steam_unbound += 1
                elif seq and seq != MAX_U64:
                    steam_rows.setdefault(writer, {}).setdefault(
                        seq, (event, detail, u64(row.get("writerPowerGeneration")), ref))
                else:
                    steam_unsequenced[writer] += 1
            if event == TIMEOUT_STOP:
                if writer != (pid, birth):
                    timeout_stop_other_writer += 1
                if not all(writer):
                    unbound_timeout_stops += 1
                elif seq and seq != MAX_U64:
                    timeout_stops.setdefault(writer, {}).setdefault(seq, (detail, ref))
                else:
                    timeout_stop_unsequenced[writer] += 1
            if event == TIMEOUT_DEADLINE_BLOCK:
                if not all(writer):
                    unbound_deadline_blocks += 1
                elif seq and seq != MAX_U64:
                    deadline_blocks.setdefault(writer, {}).setdefault(seq, (detail, ref))
                else:
                    deadline_block_unsequenced[writer] += 1
            if writer != (pid, birth):
                counts["otherWriterRows"] += 1
                # Unrelated events also dispute a sequence when they claim the same writer and slot.
                if all(writer) and seq and seq != MAX_U64:
                    key = writer, seq
                    if historical_sequences.setdefault(key, line) != line:
                        historical_conflicts.add(key)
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
                if before_budget:
                    before_budget_other_writer += 1
                if event == FINAL_NO_SLEEP_VETO:
                    no_sleep_other_writer += 1
                if event == BUTTON_ACTION_VETO:
                    button_veto_other_writer += 1
                if event == "sleep-classic-completion-evidence":
                    s3_completion_other_writer += 1
                if event in GAME_RECOVERY_EVENTS:
                    game_recovery_other_writer += 1
                if event == GAME_BATCH_QUEUED:
                    game_queue_other_writer += 1
                if event == GAME_BATCH_TERMINAL:
                    game_batch_other_writer += 1
                if event == RESUME_CLASSIFICATION_COMPLETE:
                    game_classification_other_writer += 1
                if event == GAME_WAKE_SUPERSEDED:
                    game_superseded_other_writer += 1
                if event in STATIC_WAKE_EVENTS:
                    static_wake_other_writer += 1
                    if all(writer):
                        if seq and seq != MAX_U64:
                            historical_wake_rows.setdefault(writer, {}).setdefault(
                                seq, static_wake_record(row, event, detail, ref))
                        else:
                            historical_wake_unsequenced[writer] += 1
                if window_veto_kind:
                    window_veto_other_writer += 1
                if resume_stop_kind:
                    resume_stop_other_writer += 1
                continue
            counts["writerRows"] += 1
            if seq and journal_sequences.setdefault(seq, line) != line:
                sequence_conflicts.add(seq)
            if event == "sleep-classic-completion-evidence":
                if seq and seq != MAX_U64:
                    s3_completion_rows.setdefault(seq, (detail, ref, u64(row.get("writerPowerGeneration"))))
                else:
                    s3_completion_unsequenced += 1
            if (event in ("kernel-power-107", "s4-wake-message", "s4-wake-ignored",
                          "shared-ready-gate-committed", "sleep-game-s4-lease-returned", GAME_PAUSE)
                    and seq and seq != MAX_U64):
                s4_ready_rows.setdefault(seq, (event, row, detail, ref))
            if (event == "static-wake-delay-armed" and name == "sleep-facts.log" and seq and seq != MAX_U64
                    and (not latest_static_wake_arm or seq > latest_static_wake_arm[2]["writerSequence"])):
                latest_static_wake_arm = row, detail, ref
            if event in STATIC_WAKE_EVENTS:
                if seq and seq != MAX_U64:
                    static_wake_rows.setdefault(seq, static_wake_record(row, event, detail, ref))
                else:
                    static_wake_unsequenced += 1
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
            if event == GAME_BATCH_QUEUED:
                if seq and seq != MAX_U64:
                    game_queue_rows.setdefault(seq, (detail, u64(row.get("writerPowerGeneration")), ref))
                else:
                    game_queue_unsequenced += 1
            if event == GAME_BATCH_TERMINAL:
                if seq and seq != MAX_U64:
                    game_batch_rows.setdefault(seq, (detail, ref))
                else:
                    game_batch_unsequenced += 1
            if event == RESUME_CLASSIFICATION_COMPLETE:
                if seq and seq != MAX_U64:
                    game_classification_rows.setdefault(seq, (detail, ref))
                else:
                    game_classification_unsequenced += 1
            if event == GAME_WAKE_SUPERSEDED:
                if seq and seq != MAX_U64:
                    game_superseded_rows.setdefault(seq, (detail, ref))
                else:
                    game_superseded_unsequenced += 1
            if event == "sleep-timeout-due" and seq and seq != MAX_U64 and isinstance(detail, dict):
                generation = u64(detail.get("generation"))
                origin = u64(detail.get("originalHumanIntent100ns"))
                observed = u64(detail.get("observedAt100ns"))
                elapsed = u64(detail.get("elapsedMs"))
                if (generation and origin and observed and observed > origin and
                        elapsed == (observed - origin) // 10000 and 240000 <= elapsed < 270000 and
                        detail.get("physicalPowerAssessment") == "UNKNOWN"):
                    timeout_due_rows.setdefault(seq, (generation, origin, observed, ref))
            if event == "sleep-retry-request" and isinstance(detail, dict):
                if "windowsCallOutcome" not in detail and "windowsCallSerial" not in detail:
                    retry_summary_without_call_fields += 1
                elif seq and seq != MAX_U64:
                    retry_summaries.setdefault(seq, (detail, ref))
                else:
                    retry_summary_unsequenced += 1
            if isinstance(event, str) and event in FINAL_CAPABILITY_VETO_FIELDS:
                if seq and seq != MAX_U64:
                    final_capability_vetoes[event].setdefault(seq, (detail, ref))
                else:
                    final_capability_unsequenced[event] += 1
            if before_budget:
                if seq and seq != MAX_U64:
                    before_budget_rows.setdefault(seq, (detail, ref))
                else:
                    before_budget_invalid += 1
            if event == FINAL_NO_SLEEP_VETO:
                if seq and seq != MAX_U64:
                    no_sleep_vetoes.setdefault(seq, (detail, ref))
                else:
                    no_sleep_unsequenced += 1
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
            if seq and seq != MAX_U64 and isinstance(detail, dict):
                writer_generation = u64(row.get("writerPowerGeneration"))
                if writer_generation and (event in ("s4-wake-message", "shared-ready-gate-committed") or
                        event == "kernel-power-506" or
                        (event == "kernel-power" and detail.get("eventId") in (506, 507)) or
                        event == "s0-low-power-residency"):
                    post_s4_rows.setdefault(seq, (event, writer_generation, detail))
                if event == "power-broadcast" and (receipt_seq := u64(detail.get("receiptSequence"))):
                    broadcasts.setdefault(receipt_seq, {}).setdefault(seq, (detail, ref, writer_generation))
                elif event == "kernel-power-506" and writer_generation and detail.get("entryAdmission") == "control-suspend":
                    s0_control_entries[writer_generation].setdefault(seq, (detail, ref))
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
                                     call["accepted"], staged, u64(call.get("beforeCallFileTime")))
    # Rotation may repeat identical rows, but neither side of a disputed
    # writer sequence (or a multiply claimed call serial) can anchor a finding.
    counts["retryJournalSequenceConflicts"] = len(sequence_conflicts.intersection(seen))
    counts["ambiguousCallSerials"] = len(ambiguous_serials)
    findings, late_journal, equal_preflight, call_window_wakes = [], [], [], []
    wakes_by_time = defaultdict(list)
    wake_times_by_generation = defaultdict(list)
    for generation, rows in wakes.items():
        for when, wake_ref in rows:
            seq = wake_ref["writerSequence"]
            if seq != MAX_U64 and seq not in sequence_conflicts:
                wakes_by_time[generation, when].append(wake_ref)
        wake_times_by_generation[generation] = sorted({when for when, ref in rows
            if ref["writerSequence"] != MAX_U64 and ref["writerSequence"] not in sequence_conflicts})
    for serial, (generation, intent, pre, returned, ref, _, _, before_call) in sorted(calls.items()):
        if serial in ambiguous_serials or ref["writerSequence"] in sequence_conflicts or not intent or not intent < pre <= returned:
            continue
        # A matching FILETIME does not order a callback against API preflight.
        for wake_ref in wakes_by_time.get((generation, pre), ()):
            equal_preflight.append({"kind": "manual-wake-and-retry-preflight-same-time", "generation": generation,
                                    "callSerial": serial, "retryIntent100ns": str(intent), "wake100ns": str(pre),
                                    "preflight100ns": str(pre), "wake": wake_ref, "route": ref})
        # Keep the first retained wake strictly inside the time window. Neither
        # endpoint establishes the instant at which the OS acted on the request.
        wake_times = wake_times_by_generation[generation]
        index = bisect_right(wake_times, pre)
        if index < len(wake_times) and wake_times[index] < returned:
            when = wake_times[index]
            matching_wakes = wakes_by_time[generation, when]
            if len(matching_wakes) == 1:
                match = {"kind": "manual-wake-in-retry-preflight-return-window",
                    "generation": generation, "callSerial": serial, "retryIntent100ns": str(intent),
                    "wake100ns": str(when), "preflight100ns": str(pre), "returned100ns": str(returned),
                    "wake": matching_wakes[0], "route": ref}
                # Order the two original timestamps only. Even a later button
                # does not establish whether the Windows call entered sleep.
                if before_call is not None and pre <= before_call <= returned:
                    match["beforeCall100ns"] = str(before_call)
                    match["wakeRelativeToBeforeCallSample"] = (
                        "before" if when < before_call else "after" if when > before_call else "equal")
                call_window_wakes.append(match)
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
    retry_invalid, retry_conflicts = retry_summary_unsequenced, 0
    retry_unverified = Counter()
    validated_retry_summaries = []
    summary_claims_by_serial = Counter()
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
        veto = detail.get("finalResleepVeto")
        if veto is not None and (outcome != "not-called" or detail.get("kind") != "unexpected-wake" or
                                 veto not in ("automatic-resleep-disabled", "sleep-guard-disabled", "shutdown")):
            retry_invalid += 1
            continue
        route_ref = None
        timing = None
        if outcome != "not-called":
            call = calls.get(serial)
            if serial in ambiguous_serials:
                retry_unverified["ambiguous-call-serial"] += 1
                continue
            if call is None:
                retry_unverified["no-usable-route-receipt"] += 1
                continue
            generation, intent, pre, returned, route_ref, accepted, staged, _ = call
            route_seq = route_ref["writerSequence"]
            if (route_seq in sequence_conflicts or route_seq >= seq or pre > returned or staged is not False or
                    accepted != (outcome == "accepted-pending-confirmation")):
                retry_unverified["route-receipt-disagrees-or-conflicts"] += 1
                continue
            if detail.get("kind") == "sleep-timeout":
                due = timeout_due_by_intent.get((generation, intent), ())
                if len(due) == 1:
                    observed, due_ref = due[0]
                    due_seq = due_ref["writerSequence"]
                    if due_seq not in sequence_conflicts and due_seq < route_seq and observed <= pre:
                        timing = {"due": due_ref, "dueObserved100ns": str(observed),
                                  "preflight100ns": str(pre), "dueToPreflightMs": (pre - observed) // 10000}
        # This is ownership at summary creation, not confirmation of sleep or wake.
        ownership = None
        if outcome == "accepted-pending-confirmation":
            owned = detail.get("coordinatorStillOwnsAcceptedRetry")
            dispatch = u64(detail.get("requestDispatchFileTime100ns"))
            if (isinstance(owned, bool) and u64(detail.get("requestGeneration")) == generation
                    and dispatch and intent and intent <= dispatch <= pre):
                ownership = owned
        summary = {"outcome": outcome, "callSerial": serial, "summary": ref,
                   "coordinatorStillOwnsAcceptedRetry": ownership,
                   "route": route_ref, "timeoutDueToPreflight": timing}
        if veto is not None:
            summary["finalResleepVeto"] = veto
        if serial is not None:
            summary_claims_by_serial[serial] += 1
        validated_retry_summaries.append(summary)

    recent_retry_summaries = []
    for summary in validated_retry_summaries:
        if summary_claims_by_serial[summary["callSerial"]] > 1:
            retry_unverified["multiple-summaries-claim-call-serial"] += 1
            continue
        retry_outcomes[summary["outcome"]] += 1
        if len(recent_retry_summaries) < 32:
            recent_retry_summaries.append(summary)
    before_budget_recorded = before_budget_conflicts = 0
    before_budget_recent = []
    for seq, (detail, ref) in sorted(before_budget_rows.items(), reverse=True):
        if seq in sequence_conflicts:
            before_budget_conflicts += 1
            continue
        generation = u64(detail.get("generation"))
        if (not generation or generation == MAX_U64 or detail.get("kind") != "unexpected-wake" or
                detail.get("requestPending") is not False or detail.get("recoveryDeferredForEntry") is not True):
            before_budget_invalid += 1
            continue
        before_budget_recorded += 1
        if len(before_budget_recent) < 32:
            before_budget_recent.append({"fact": ref, "generation": generation, "reason": DISABLED_BEFORE_BUDGET})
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
    dispatch_timing = suspend_dispatch_timing(running_receipt, operation, pid)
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
    idle_exits_by_event = defaultdict(list)
    for seq, (detail, ref) in sorted(idle_exits.items(), reverse=True):
        if seq in sequence_conflicts:
            idle_conflicts += 1
            continue
        item = idle_display_exit_diagnostic(detail, ref)
        if item is None:
            idle_invalid += 1
            continue
        idle_count += 1
        original_stamp = detail.get("originalFileTime100ns")
        original_time = u64(original_stamp, string=True) if isinstance(original_stamp, str) else None
        if original_time and birth <= original_time < MAX_U64:
            idle_exits_by_event[original_time, item["reason"]].append((item["callbackGeneration"], ref))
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
    button_pairs = button_s0_pairs_by_entry_time(kernel_history)
    handoff = steam_handoff_diagnostic(steam_rows.get((pid, birth), {}), sequence_conflicts,
                                       steam_unsequenced[pid, birth], birth)
    if current_visibility.get("phase") == "wake-proof-wait":
        current_visibility["recentSameGenerationHandoff"] = [
            {key: row[key] for key in ("stage", "reason", "writerSequence") if key in row}
            for row in handoff["recent"] if row["generation"] == current_visibility["generation"]]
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
            "finalNoSleepAccountingVetoDiagnostics": final_no_sleep_veto_report(
                no_sleep_vetoes, no_sleep_unsequenced, no_sleep_other_writer, sequence_conflicts),
            "finalS0CapabilityVetoDiagnostics": final_capability_reports[FINAL_S0_CAPABILITY_VETO],
            "finalClassicCapabilityVetoDiagnostics": final_capability_reports[FINAL_CLASSIC_CAPABILITY_VETO],
            "finalButtonActionVetoDiagnostics": {
                "scope": "same-writer-journal;exact-final-stage-local-veto-not-attempt-correlation-or-Windows-evidence",
                "recorded": button_veto_count, "invalidRows": button_veto_invalid, "unstagedRows": button_veto_unstaged,
                "otherWriterRows": button_veto_other_writer, "conflictingSequences": button_veto_conflicts,
                "recent": recent_button_vetoes[::-1]},
            "steamWakeHandoffDiagnostics": {
                "scope": "writer-sequence-only;no-inferred-delivery-or-game-recovery",
                **handoff,
                "otherWriterRows": steam_other_writer, "unboundWriterRows": steam_unbound,
                "historicalWriters": [
                    {"writerPid": writer[0], "writerProcessCreation100ns": str(writer[1]),
                     **steam_handoff_diagnostic(rows, {seq for seq in rows if (writer, seq) in historical_conflicts},
                                                steam_unsequenced[writer], writer[1])}
                    for writer in sorted((steam_rows.keys() | steam_unsequenced.keys()) - {(pid, birth)},
                                         key=lambda writer: (writer[1], writer[0]))
                    for rows in (steam_rows.get(writer, {}),)]},
            "gameRecoveryDiagnostics": {
                **game_recovery_diagnostic(game_recovery_rows, sequence_conflicts, game_recovery_other_writer,
                                           game_recovery_unsequenced),
                "batchQueues": game_batch_queue_diagnostic(
                    game_queue_rows, sequence_conflicts, game_queue_other_writer, game_queue_unsequenced),
                "batchTerminals": game_batch_terminal_diagnostic(
                    game_batch_rows, sequence_conflicts, game_batch_other_writer, game_batch_unsequenced),
                "resumeClassification": game_resume_classification_diagnostic(
                    game_classification_rows, sequence_conflicts, game_classification_other_writer,
                    game_classification_unsequenced),
                "wakeSupersessions": game_wake_supersession_diagnostic(
                    game_superseded_rows, sequence_conflicts, game_superseded_other_writer,
                    game_superseded_unsequenced, birth)},
            "staticWakeOverrideJournal": journal_coverage,
            "staticWakeScanDiagnostics": static_wake_diagnostic(
                static_wake_rows, sequence_conflicts, static_wake_other_writer, static_wake_unsequenced),
            "staticWakeDelayAtExport": static_wake_delay_at_export(
                running_receipt, operation, pid, latest_static_wake_arm, journal_sequences, sequence_conflicts),
            "historicalStaticWakeScanDiagnostics": [
                {"writerPid": writer[0], "writerProcessCreation100ns": str(writer[1]),
                 **static_wake_diagnostic(rows, {seq for seq in rows if (writer, seq) in historical_conflicts},
                                          0, historical_wake_unsequenced[writer], historical=True)}
                for writer in sorted(historical_wake_rows.keys() | historical_wake_unsequenced.keys(),
                                     key=lambda writer: (writer[1], writer[0]))
                for rows in (historical_wake_rows.get(writer, {}),)],
            "timeoutStopDiagnostics": {
                "scope": "same-writer-journal;window-retirement-not-proof-of-wake-sleep-or-Windows-call",
                "windowsS0MatchBasis": "captured-closed-Windows-506-reason-1;exact-original-entry-time-only",
                **timeout_stop_diagnostics(timeout_stops.get((pid, birth), {}), sequence_conflicts,
                                           timeout_stop_unsequenced[pid, birth], birth, button_pairs),
                "otherWriterRows": timeout_stop_other_writer, "unboundWriterRows": unbound_timeout_stops,
                "historicalWriters": [
                    {"writerPid": writer[0], "writerProcessCreation100ns": str(writer[1]),
                     **timeout_stop_diagnostics(rows, {seq for seq in rows if (writer, seq) in historical_conflicts},
                                               timeout_stop_unsequenced[writer], writer[1], button_pairs)}
                    for writer in sorted((timeout_stops.keys() | timeout_stop_unsequenced.keys()) - {(pid, birth)},
                                         key=lambda writer: (writer[1], writer[0]))
                    for rows in (timeout_stops.get(writer, {}),)]},
            "timeoutDeadlineBlockDiagnostics": {
                **timeout_deadline_block_diagnostics(deadline_blocks.get((pid, birth), {}), sequence_conflicts,
                                                     deadline_block_unsequenced[pid, birth], birth),
                "unboundWriterRows": unbound_deadline_blocks,
                "historicalWriters": [
                    {"writerPid": writer[0], "writerProcessCreation100ns": str(writer[1]),
                     **timeout_deadline_block_diagnostics(rows, {seq for seq in rows if (writer, seq) in historical_conflicts},
                                                          deadline_block_unsequenced[writer], writer[1])}
                    for writer in sorted((deadline_blocks.keys() | deadline_block_unsequenced.keys()) - {(pid, birth)},
                                         key=lambda writer: (writer[1], writer[0]))
                    for rows in (deadline_blocks.get(writer, {}),)]},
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
            "windowsContinuingAcScreenOffSegments": {
                "scope": "captured-windows-segments;wall-time-compared-to-exporter-birth;not-writer-attribution-or-wake",
                "segments": [{**segment, "exporterCreationRelation": pair_creation_relation(segment, birth)}
                             for segment in kernel_history.get("continuingAcScreenOffSegments", ())]},
            "sleepReceiptDiagnostics": {"scope": "same-writer-journal;process-receipt-not-original-Windows-event",
                                        "vetoRows": len(receipt_vetoes), "recent": receipt_matches},
            "suspendDispatchTiming": dispatch_timing,
            "controllerVisibilityDiagnostics": visibility,
            "neptuneReadySourceReads": neptune_resume_reads(lifecycle, pid, birth, post_s4_rows, sequence_conflicts),
            "controllerEpisodeDiagnostics": [
                episode for (writer, seq), episode in controller_episodes.items()
                if not (seq in sequence_conflicts if writer == (pid, birth) else
                        (writer, seq) in historical_conflicts)],
            "currentControllerVisibilityDiagnostics": current_visibility,
            "suspendS0TimingReview": suspend_s0_timing_review(
                dispatch_timing, broadcasts, s0_control_entries, sequence_conflicts, kernel_history, birth),
            "resleepDisabledBeforeBudgetDiagnostics": {
                "scope": "same-writer-journal;reported-cancellation-before-budget",
                "recorded": before_budget_recorded, "invalidRows": before_budget_invalid,
                "otherWriterRows": before_budget_other_writer, "conflictingSequences": before_budget_conflicts,
                "recent": before_budget_recent[::-1]},
            "retryWindowsCallDiagnostics": {
                "scope": "same-writer-retry-summary;not-called-is-reported-only;no-sleep-confirmation",
                "summaryRowsWithCallFields": len(retry_summaries) + retry_summary_unsequenced,
                "summaryRowsWithoutCallFields": retry_summary_without_call_fields,
                "outcomes": retry_outcomes, "invalidRows": retry_invalid,
                "unverifiedRows": sum(retry_unverified.values()), "unverifiedReasons": dict(retry_unverified),
                "conflictingSequences": retry_conflicts, "recent": recent_retry_summaries[::-1]},
            "buildComparison": build,
            "writer": {"pid": pid, "creation100ns": str(birth)}, "counts": counts,
            "timedWakeRows": sum(map(len, wakes.values())), "findings": findings,
            "lateJournalCorrelations": late_journal,
            "equalWakePreflightCorrelations": equal_preflight,
            "wakeDuringRetryCallWindowCorrelations": call_window_wakes,
            "longScreenOffSessions": verified_long_sessions, "auxiliaryPowerReport": auxiliary_report,
            "windowsPairCreationSummary": pair_summary,
            "candidateEpisodeScreening": candidate_episode_screening(build, pair_summary),
            "sameWriterS0PowerButtonReview": s0_button_episode_review(
                kernel_history, s0_button_beginnings, wakes, sequence_conflicts, birth, game_classification_rows,
                [*findings, *late_journal, *equal_preflight, *call_window_wakes], idle_exits_by_event),
            "sameWriterS3CompletionReview": s3_completion_review(
                kernel_history, s3_completion_rows, sequence_conflicts, birth,
                s3_completion_other_writer, s3_completion_unsequenced),
            "sameWriterS4ReadyReview": s4_ready_review(kernel_history, s4_ready_rows, sequence_conflicts, birth),
            "sameWriterS0IngressTiming": s0_ingress_timing(post_s4_rows, sequence_conflicts, birth),
            "sameWriterDisplaySensorTiming": display_sensor_windows(lifecycle, pid, birth, broadcasts, sequence_conflicts),
            "postS4NoSleepPairs": post_s4_no_sleep_pairs(post_s4_rows, sequence_conflicts),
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
    parser.add_argument("--final-readback", type=Path, help="for quick exports, check FINAL-READBACK.json together with EXPORT-RECEIPT.json")
    args = parser.parse_args()
    try:
        print(json.dumps(audit(args.zip, candidate_path=args.candidate_package, candidate_receipt_path=args.candidate_receipt,
                               final_readback=args.final_readback), indent=2))
    except (OSError, BadZipFile, ValueError, RuntimeError, RecursionError) as error:
        parser.exit(2, f"sleep field audit: {error}\n")


if __name__ == "__main__":
    main()
