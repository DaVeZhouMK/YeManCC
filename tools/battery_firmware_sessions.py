"""Project current-process, time-bounded identities into battery-field-firmware-audit input.

Usage: python tools/battery_firmware_sessions.py OUTPUT.json LOG_DIRECTORY [ARCHIVE.zip ...]
Only identity fields are exported. No member is extracted or executed.
"""
import argparse
import collections
import datetime as dt
import hashlib
import json
from pathlib import Path
from zipfile import BadZipFile, ZipFile

FIELDS = ("manufacturer", "boardProduct", "systemProduct", "processor", "bios", "ecMajor", "ecMinor")


class Exclude(Exception):
    pass


def read(z, name):
    if z.namelist().count(name) != 1 or z.getinfo(name).file_size > 4 * 1024 * 1024:
        raise Exclude("missing-duplicate-or-oversize-" + name)
    return z.read(name)


def field(text, name):
    hits = [v for line in text.splitlines() for k, sep, v in [line.partition("=")] if sep and k == name]
    if len(hits) != 1:
        raise Exclude("no-unique-" + name)
    return hits[0]


def session(path):
    with ZipFile(path) as z:
        manifest = read(z, "YeManCC-export-manifest.txt").decode("utf-8-sig")
        operation = json.loads(field(manifest, "exportOperation"))
        pid, birth = operation["writerPid"], operation["writerProcessCreation100ns"]
        if type(pid) is not int or pid <= 0 or pid != int(field(manifest, "processId")):
            raise Exclude("pid-mismatch")
        if not isinstance(birth, str) or not birth.isascii() or not birth.isdigit() or not 1 <= len(birth) <= 19 or int(birth) <= 0:
            raise Exclude("missing-birth")
        start = dt.datetime(1601, 1, 1, tzinfo=dt.timezone.utc) + dt.timedelta(microseconds=int(birth) // 10)
        zone = dt.timezone(-dt.timedelta(minutes=int(field(manifest, "timeZoneBiasMinutes"))))
        end = dt.datetime.fromisoformat(field(manifest, "exportedAtLocal")).replace(tzinfo=zone) + dt.timedelta(seconds=1)
        member = "battery-charge-host.log"
        starts = []
        for line, raw in enumerate(read(z, member).splitlines(), 1):
            if b"in-process-start" not in raw:
                continue
            row = json.loads(raw)
            if row.get("event") != "in-process-start" or row.get("pid") != pid:
                continue
            instant = dt.datetime.fromisoformat(row["time"])
            if start <= instant < end:
                starts.append((line, raw, row))
        if len(starts) != 1:
            raise Exclude("no-unique-current-host")
        line, raw, row = starts[0]
        identity = {name: row["detail"].get(name) for name in FIELDS}
        if not all(isinstance(identity[k], str) for k in FIELDS[:4]):
            raise Exclude("invalid-model-fields")
        link = dict(line=line, eventLineSha256=hashlib.sha256(raw).hexdigest())
        sample = dict(archive=path.name, member=member, pid=pid, birth=birth, time=row["time"],
                      identityEvidence=link, **link)
        return (pid, int(birth)), dict(identity=identity, event=row["event"], sample=sample, fact={}, count=1)


def collect(paths):
    groups, conflicts = {}, set()
    skipped = collections.Counter()
    for path in paths:
        try:
            key, group = session(path)
        except Exclude as e:
            skipped[str(e)] += 1
            continue
        except (OSError, BadZipFile, ValueError, TypeError, RuntimeError, AttributeError, KeyError, OverflowError) as e:
            skipped[type(e).__name__] += 1
            continue
        if key in conflicts:
            skipped["session-conflict"] += 1
        elif key not in groups:
            groups[key] = group
        elif groups[key]["sample"]["eventLineSha256"] == group["sample"]["eventLineSha256"]:
            skipped["repeat-export"] += 1
        else:
            del groups[key]
            conflicts.add(key)
            skipped["session-conflict"] += 2
    return dict(schemaVersion=1, scope="selected-export-process-identities", exclusions=skipped,
                errors=[], groups=list(groups.values()))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("inputs", type=Path, nargs="+")
    args = parser.parse_args()
    archives = [file for entry in args.inputs for file in
                (sorted(entry.rglob("YeManCC-logs*.zip")) if entry.is_dir() else [entry])]
    report = collect(archives)
    with args.output.open("x", encoding="utf-8") as stream:
        json.dump(report, stream, ensure_ascii=False, indent=2)
    print(len(archives), "archives,", len(report["groups"]), "sessions. Excluded", dict(report["exclusions"]))
