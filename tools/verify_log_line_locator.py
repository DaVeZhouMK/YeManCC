"""Verify a single byte locator against an original log ZIP, without exposing the row."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sys
import zipfile

if __name__ == '__main__':
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from ai_log_reader import ZIP_READ_ERRORS
from measure_log_zip_delta import verified_zip_stream

LOCATOR_ERRORS = (ValueError,) + ZIP_READ_ERRORS
WARNING_KINDS = ('invalid-utf8-row', 'invalid-json-row', 'partial-or-invalid-tail', 'invalid-json-evidence')


def verify_line(path, archive_sha, member, occurrence, line, offset, length, line_sha, *,
                member_name_sha=None, warning_kind=None):
    digests = (archive_sha, line_sha) if member_name_sha is None else (archive_sha, line_sha, member_name_sha)
    if (not all(re.fullmatch(r'[0-9a-f]{64}', digest) for digest in digests) or
            not member or occurrence < 0 or line < 1 or offset < 0 or not 0 < length <= 16 * 1024**2 or
            offset + length > 64 * 1024**2 or (warning_kind is not None and warning_kind not in WARNING_KINDS)):
        raise ValueError('invalid locator or byte budget exceeded')
    with verified_zip_stream(path) as (source, digest):
        if digest != archive_sha:
            raise ValueError('ZIP SHA-256 mismatch')
        with zipfile.ZipFile(source) as archive:
            if member_name_sha is None:
                infos = [info for info in archive.infolist() if info.filename == member]
            else:
                infos = [info for info in archive.infolist() if info.filename.startswith(member) and
                         hashlib.sha256(info.filename.encode('utf-8')).hexdigest() == member_name_sha]
                if len({info.filename for info in infos}) > 1:
                    raise ValueError('member name digest is ambiguous')
            if occurrence >= len(infos) or infos[occurrence].is_dir():
                raise ValueError('member occurrence not found')
            info = infos[occurrence]
            if offset + length > info.file_size:
                raise ValueError('range outside member')
            with archive.open(info) as stream:
                remaining, preceding_lf, last = offset, 0, b''
                while remaining:
                    block = stream.read(min(remaining, 1024**2))
                    if not block:
                        raise ValueError('member ended before offset')
                    remaining -= len(block)
                    preceding_lf += block.count(b'\n')
                    last = block[-1:]
                if preceding_lf + 1 != line or (offset and last != b'\n'):
                    raise ValueError('line or start boundary mismatch')
                raw = stream.read(length)
                if len(raw) != length or hashlib.sha256(raw).hexdigest() != line_sha:
                    raise ValueError('row byte count or SHA-256 mismatch')
                includes_lf = raw.endswith(b'\n')
                next_byte = b'' if includes_lf else stream.read(1)
                if b'\n' in raw[:len(raw) - includes_lf] or next_byte not in (b'\n', b''):
                    raise ValueError('end boundary mismatch')
    result = dict(state='verified-line-bytes', archiveSha256=archive_sha, member=member,
                archiveEntryOccurrence=occurrence, line=line, byteOffset=offset, byteLength=length,
                rawLineSha256=line_sha, spanIncludesLf=includes_lf,
                terminatedByLf=includes_lf or next_byte == b'\n')
    if member_name_sha is not None:
        result['fullMemberNameSha256'] = member_name_sha
    if warning_kind is not None:
        from log_lane_audit import load_rows

        _, quality = load_rows(raw + next_byte, compact_quality=True, allow_initial_bom=(offset == 0),
                               retain_rows=False)
        errors = quality['invalidRows']
        if len(errors) != 1 or errors[0]['kind'] != warning_kind:
            raise ValueError('warning line kind mismatch')
        result['warningKindReplayV1'] = dict(state='verified', kind=warning_kind)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--zip', required=True, type=Path)
    parser.add_argument('--archive-sha256', required=True)
    parser.add_argument('--member', required=True)
    parser.add_argument('--member-name-sha256', help='bind a displayed member-name prefix to the full UTF-8 name')
    parser.add_argument('--occurrence', required=True, type=int)
    parser.add_argument('--line', required=True, type=int)
    parser.add_argument('--offset', required=True, type=int)
    parser.add_argument('--length', required=True, type=int)
    parser.add_argument('--line-sha256', required=True)
    parser.add_argument('--warning-kind', choices=WARNING_KINDS, help='also replay the expected audit parser warning')
    args = parser.parse_args()
    try:
        result = verify_line(args.zip, args.archive_sha256, args.member, args.occurrence, args.line,
                             args.offset, args.length, args.line_sha256, member_name_sha=args.member_name_sha256,
                             warning_kind=args.warning_kind)
    except LOCATOR_ERRORS as exc:
        parser.error(str(exc))
    print(json.dumps(result, ensure_ascii=True))


if __name__ == '__main__':
    main()
