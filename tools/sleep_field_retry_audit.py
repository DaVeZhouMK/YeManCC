"""Offline triage of automatic sleep calls and long screen-off in a YMCC diagnostic ZIP.

No extraction, power actions, or inference of Windows residency. A conflict
requires corroboration with the original Windows event and installed build.
"""
import argparse
import hashlib
import json
import os
import re
from contextlib import nullcontext
from pathlib import Path
from zipfile import BadZipFile, ZipFile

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


def candidate_native(path):
    """Check actual candidate ZIP bytes and the two relevant export identities.

    This is not a package signature or validation of unrelated payload parts.
    version.json can describe a different export; it is not used as authority.
    """
    with archive_source(path) as file:
        file.seek(0)
        _, archive_hash, _ = bounded_hash(file, MAX_ZIP_BYTES)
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
    return {"zipSha256": archive_hash, "nativeSha256": digest, "nativeBuildId": build_id,
            "exportBuildId": sha256(export["buildId"]), "compiledMarkerInPackagedExe": has_marker}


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


def running_comparison(receipt, operation, pid, birth, candidate):
    error, payload = receipt
    if error:
        return {"state": error}
    if "runningNativeBuild" not in payload:
        return {"state": "NO_RUNNING_MARKER_REPORT"}
    # Bind the same export, not merely any receipt from this process. Mirror the
    # exporter operation id and retain the exact JSON types on both sides.
    started = u64(operation.get("startedTickMs"), string=True)
    ordinal = u64(operation.get("ordinal"), string=True)
    if (u64(operation.get("schema")) != 1 or operation.get("scope") != EXPORT_OPERATION_SCOPE or
            started is None or not ordinal or operation.get("id") != f"{pid}-{started}-{ordinal}" or
            json.dumps(payload.get("exportOperation"), sort_keys=True) != json.dumps(operation, sort_keys=True)):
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
    return {"fact": ref, "reason": expected, "eventFileTime100ns": str(when),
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


def audit(path, *, candidate_path=None):
    with archive_source(path) as file:
        file.seek(0)
        _, archive_hash, _ = bounded_hash(file, MAX_ZIP_BYTES)
        file.seek(0)
        with ZipFile(file) as archive:
            manifest = member(archive, "YeManCC-export-manifest.txt").decode("utf-8-sig")
            logs = [(name, member(archive, name, optional=name.endswith(".previous")))
                    for name in ("sleep-facts.log.previous", "sleep-facts.log")]
            auxiliary_report, selected_evidence = report_receipt(archive)
            running_receipt = read_running_receipt(archive)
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
    candidate = candidate_native(candidate_path) if candidate_path is not None else None
    build = build_comparison(fields, disputed_native_fields, candidate)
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
    wakes, calls, seen = {}, {}, {}
    ambiguous_serials = set()
    long_sessions, journal_sequences, sequence_conflicts = {}, {}, set()
    broadcasts, receipt_vetoes, admission_vetoes = {}, {}, {}
    admission_unsequenced = 0
    handoff_rejections, handoff_unsequenced, handoff_other_writer = {}, 0, 0
    ac_segments, ac_unsequenced, ac_other_writer = {}, 0, 0
    idle_exits, idle_unsequenced, idle_other_writer = {}, 0, 0
    late_idle_exits, late_idle_unsequenced, late_idle_other_writer = {}, 0, 0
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
                continue
            counts["writerRows"] += 1
            seq = u64(row.get("writerSequence"))
            if seq and journal_sequences.setdefault(seq, line) != line:
                sequence_conflicts.add(seq)
            ref = {"member": name, "line": number, "writerSequence": seq}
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
                    calls[serial] = (generation, intent if staged is False else None, pre, returned, ref)
    # Rotation may repeat identical rows, but neither side of a disputed
    # writer sequence (or a multiply claimed call serial) can anchor a finding.
    counts["retryJournalSequenceConflicts"] = len(sequence_conflicts.intersection(seen))
    counts["ambiguousCallSerials"] = len(ambiguous_serials)
    findings, late_journal = [], []
    for serial, (generation, intent, pre, returned, ref) in sorted(calls.items()):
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
    verified_long_sessions = []
    selected_row = json.dumps(selected_evidence, sort_keys=True) if isinstance(selected_evidence, dict) else None
    for seq, (session, row) in sorted(long_sessions.items()):
        if seq in sequence_conflicts:
            counts["longScreenOffSequenceConflicts"] += 1
            continue
        verified_long_sessions.append(session)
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
            "buildComparison": build,
            "writer": {"pid": pid, "creation100ns": str(birth)}, "counts": counts,
            "timedWakeRows": sum(map(len, wakes.values())), "findings": findings,
            "lateJournalCorrelations": late_journal,
            "longScreenOffSessions": verified_long_sessions, "auxiliaryPowerReport": auxiliary_report,
            "status": ("CANDIDATE_CONFLICT" if findings else
                       "LATE_JOURNAL_CORRELATION" if late_journal else "NO_CONFLICT_ESTABLISHED"),
            "claims": {"installedBuildProven": False, "windowsEventCorroborated": False,
                       "physicalSleepTypeProven": False, "absenceOfCallsProven": False}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("zip", type=Path, help="original YMCC diagnostic log ZIP")
    parser.add_argument("--candidate-package", type=Path, help="compare export disk hash and running marker with this packaged EXE")
    args = parser.parse_args()
    try:
        print(json.dumps(audit(args.zip, candidate_path=args.candidate_package), indent=2))
    except (OSError, BadZipFile, ValueError, RuntimeError, RecursionError) as error:
        parser.exit(2, f"sleep field audit: {error}\n")


if __name__ == "__main__":
    main()
