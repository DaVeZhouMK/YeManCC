"""Read only the bounded session-end evidence. Output counts without identifiers."""
import json
from pathlib import Path
import re
import runpy
import sys

reader = runpy.run_path(str(Path(__file__).with_name("log-zip-reader.py")))


class SessionReader(reader["Reader"]):
    def replay_member(self, archive, info, member):
        if member.get("format") in ("input", "sleep"):
            super().replay_member(archive, info, member)

    def normalize(self, text, kind, member, line, basename):
        try:
            record = json.loads(text, object_pairs_hook=reader["unique_object"],
                                parse_constant=lambda _: (_ for _ in ()).throw(ValueError()))
            if not isinstance(record, dict):
                raise ValueError()
        except (ValueError, RecursionError, reader["DuplicateKey"]):
            self.issue("INCOMPLETE", "RECORD_FORMAT_UNSUPPORTED", member, line)
            return None
        name = record.get("event")
        if kind == "sleep":
            if name not in ("sleep-exit-cleanup-complete", "sleep-exit-cleanup-deferred"):
                return None
            d = record.get("details")
            if not isinstance(d, dict):
                return None
            if name == "sleep-exit-cleanup-deferred":
                if d.get("reason") != "sleep-worker-busy":
                    return None
                label = "workerBusy"
            elif d.get("finalizeSession") is False and d.get("sessionClean") is False:
                label = "preliminary"
            elif d.get("finalizeSession") is True and d.get("sessionClean") is True and d.get("pendingMarkers") is False:
                label = "finalClean"
            else:
                if d.get("finalizeSession") is True and d.get("sessionClean") is False and d.get("pendingMarkers") is True:
                    label = "finalPending"
                else:
                    label = "otherCleanup"
        elif name == "input-host-exit-fence" and record.get("phase") == "raised" and record.get("trigger") == "end-session":
            label = "endSession"
        elif (name == "screen-touchpads-exit-release" and record.get("exitEntry") == "end-session"
              and record.get("verified") is True and record.get("terminalAdmissionClosed") is True):
            label = "padRelease"
        elif name == "session-clean-exit" and record.get("sessionMarkerWriteSucceeded") is True:
            label = "cleanMarker"
        elif (name == "session-clean-exit-failed" and record.get("sessionMarkerWriteSucceeded") is False
              and record.get("reason") == "session-marker-write-failed"):
            label = "writeFailed"
        elif name == "session-abnormal-termination" and record.get("note") == "previous-session-had-no-clean-exit":
            label = "previousUnclean"
        else:
            return None
        pid = record.get("writerPid" if kind == "sleep" else "pid")
        birth = record.get("writerProcessCreation100ns")
        if (type(pid) is not int or not 0 < pid <= 0xffffffff or not isinstance(birth, str)
                or not re.fullmatch("[1-9][0-9]{15,18}", birth)):
            self.issue("INCOMPLETE", "MISSING_WRITER", member, line)
            return None
        if kind == "sleep" and record.get("writerInstanceId") != f"native:{pid}:{birth}":
            self.issue("INCOMPLETE", "INCONSISTENT_WRITER", member, line)
            return None
        # Writer identity stays local. A previous-session marker lacks a birth
        # timestamp and cannot be used to attribute an exit to this writer.
        return {"domain": kind, "writer": (pid, birth), "label": label}, None


def summarize(events):
    groups = {}
    for event in events:
        groups.setdefault(event["writer"], set()).add(event["label"])
    writers = list(groups.values())
    ended = [labels for labels in writers if "endSession" in labels]
    return {
        "endSessionWriters": len(ended),
        "alsoPreliminaryCleanup": sum("preliminary" in labels for labels in ended),
        "alsoVerifiedPadRelease": sum("padRelease" in labels for labels in ended),
        "alsoFinalClean": sum("finalClean" in labels for labels in ended),
        "alsoWorkerBusy": sum("workerBusy" in labels for labels in ended),
        "alsoPending": sum("finalPending" in labels for labels in ended),
        "alsoFailedWrite": sum("writeFailed" in labels for labels in ended),
        # Rotation and independent logs cannot establish an ordering here.
        "alsoFailedAndClean": sum({"writeFailed", "cleanMarker"} <= labels for labels in ended),
        "alsoCleanMarker": sum("cleanMarker" in labels for labels in ended),
        "writersReportingPreviousUnclean": sum("previousUnclean" in labels for labels in writers),
        "processExit": "UNKNOWN", "crashCause": "UNKNOWN",
    }


def replay(source):
    root = Path("G:/YeManCC-Work/日志")
    path = Path(source)
    if not path.is_relative_to(root) or ".." in path.parts or path.suffix.lower() != ".zip":
        raise ValueError()
    for ancestor in [*reversed(path.parents), path]:
        if ancestor.is_symlink() or ancestor.is_junction():
            raise ValueError()
    if path.resolve(strict=True) != path:
        raise ValueError()
    result = SessionReader(reader["CAPS"], ["sleep", "input"]).run(str(path), "replay")
    selected = [m for m in result["members"] if m.get("format") in ("input", "sleep") and m.get("selectedForReplay")]
    if (result["status"] == "FAIL" or not result.get("sourceArchive", {}).get("stable")
            or not selected or any(m.get("integrity") != "CRC_VERIFIED" for m in selected)):
        return {"status": "UNVERIFIED", "members": len(selected)}
    counts = {}
    for issue in result["diagnostics"]:
        code = issue["code"]
        counts[code] = counts.get(code, 0) + issue["count"]
    return {"status": result["status"], "members": len(selected), "diagnostics": counts,
            **summarize(result["events"])}


def selftest():
    control = SessionReader(reader["CAPS"], ["sleep", "input"])
    birth = "134419000000000001"
    native = dict(pid=11, writerProcessCreation100ns=birth)
    start = dict(native, event="input-host-exit-fence", phase="raised", trigger="end-session")
    prelim = dict(writerPid=11, writerProcessCreation100ns=birth,
                  writerInstanceId=f"native:11:{birth}", event="sleep-exit-cleanup-complete",
                  details=dict(finalizeSession=False, sessionClean=False, pendingMarkers=False))

    def project(row, kind="input"):
        parsed = control.normalize(json.dumps(row), kind, "M1", 1, "")
        return parsed[0] if parsed else None

    boundary = project(start)
    staged = project(prelim, "sleep")
    prior = project(dict(native, event="session-abnormal-termination",
                         note="previous-session-had-no-clean-exit", previousSession="PRIVATE"))
    sample = summarize([staged, boundary, boundary, prior])
    assert sample["endSessionWriters"] == sample["alsoPreliminaryCleanup"] == 1
    assert sample["alsoFinalClean"] == sample["alsoCleanMarker"] == 0
    assert sample["processExit"] == sample["crashCause"] == "UNKNOWN"
    assert "PRIVATE" not in json.dumps(sample) and birth not in json.dumps(sample)
    clean = project(dict(prelim, details=dict(finalizeSession=True, sessionClean=True,
                                              pendingMarkers=False)), "sleep")
    assert summarize([boundary, clean])["alsoFinalClean"] == 1
    busy = project(dict(prelim, event="sleep-exit-cleanup-deferred", details={"reason": "sleep-worker-busy"}), "sleep")
    pending = project(dict(prelim, details=dict(finalizeSession=True, sessionClean=False, pendingMarkers=True)), "sleep")
    failed = project(dict(native, event="session-clean-exit-failed", reason="session-marker-write-failed",
                          sessionMarkerWriteSucceeded=False))
    marker = project(dict(native, event="session-clean-exit", sessionMarkerWriteSucceeded=True))
    partial = summarize([boundary, busy, pending, failed, failed, dict(marker, writer=(12, birth))])
    assert partial["alsoPending"] == partial["alsoWorkerBusy"] == partial["alsoFailedWrite"] == 1
    assert partial["alsoFailedAndClean"] == partial["alsoCleanMarker"] == partial["alsoFinalClean"] == 0
    combined = summarize([boundary, marker, failed, clean])
    assert combined["alsoFailedAndClean"] == combined["alsoFinalClean"] == 1
    assert combined["processExit"] == "UNKNOWN"
    assert not project(dict(native, event="session-clean-exit-failed", reason="session-marker-write-failed",
                            sessionMarkerWriteSucceeded=0))
    assert summarize([boundary, dict(clean, writer=(11, birth[:-1]+"2"))])["alsoFinalClean"] == 0
    assert summarize([boundary, dict(clean, writer=(12, birth))])["alsoFinalClean"] == 0
    assert not project(dict(prelim, writerInstanceId="wrong"), "sleep")
    assert not project(dict(start, pid=True))
    assert not project(dict(start, writerProcessCreation100ns=int(birth)))
    assert not project(dict(start, trigger="query-end-session"))
    assert not project(dict(start, phase="ignored"))
    assert not control.normalize('{"pid":1,"pid":2}', "input", "M1", 1, "")
    assert not project(dict(native, event="session-clean-exit", sessionMarkerWriteSucceeded=1))
    assert not project(dict(native, event="screen-touchpads-exit-release", exitEntry="end-session",
                            verified=True, terminalAdmissionClosed=False))
    return {"status": "PASS", "scope": "session writer and cleanup controls"}


if __name__ == "__main__":
    try:
        if len(sys.argv) != 2:
            raise ValueError()
        report = selftest() if sys.argv[1] == '--selftest' else replay(sys.argv[1])
    except (OSError, ValueError, RuntimeError):
        report = {"status": "INVALID_INPUT"}
    print(json.dumps(report))
    if report["status"] not in ("READY", "PASS"):
        sys.exit(2 if report["status"] == "INCOMPLETE" else 1)
