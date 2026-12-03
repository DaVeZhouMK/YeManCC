"""Read one legacy Steam tail from a ZIP or extracted directory without writing files."""
from __future__ import annotations

import argparse
import hashlib
from pathlib import Path
import re
import stat
import sys
import zipfile

from ai_log_reader import ZIP_READ_ERRORS, evidence_json_loads

TAIL_LIMIT = 2 * 1024 * 1024
RECEIPT = 'log-export-snapshot.json'
RECEIPT_LIMIT = 8 * 1024 * 1024
PAIRS = (
    ('steam-gameprocess.log', 'gameprocess_log.txt'),
    ('steam-controller.log', 'controller.txt'),
    ('steam-controller-ui.log', 'controller_ui.txt'),
    ('steam-gameoverlay-renderer.log', 'gameoverlay_renderer.txt'),
    ('steam-gameoverlay-ui.log', 'gameoverlay_ui.txt'),
    ('steam-gameoverlay-renderer.previous.log', 'gameoverlay_renderer.previous.txt'),
    ('steam-gameoverlay-ui.previous.log', 'gameoverlay_ui.previous.txt'),
)
TARGETS = {tail: 'steam/logs/' + source for tail, source in PAIRS}
CONTROLLER_TAIL = 'steam-controller.log'
SUFFIX_RECEIPT_KEY = 'steamControllerTailSuffix'
SUFFIX_CANONICAL_LIMIT = 8 * 1024 * 1024


class TailUnavailable(ValueError):
    """No physical tail or alias was supplied."""


def alias_claims(value):
    """Validate the entire fixed, bounded mapping; exact member bytes are checked separately."""
    if (not isinstance(value, dict) or type(value.get('schema')) is not int or value['schema'] != 1 or
            not isinstance(value.get('entries'), list) or not 1 <= len(value['entries']) <= len(PAIRS)):
        raise ValueError('invalid Steam tail alias receipt')
    claims = {}
    for row in value['entries']:
        if not isinstance(row, dict):
            raise ValueError('invalid Steam tail alias entry')
        tail, size, sha = row.get('tail'), row.get('bytes'), row.get('sha256')
        if (not isinstance(tail, str) or tail not in TARGETS or tail in claims or
                row.get('canonical') != TARGETS[tail] or type(size) is not int or not 0 <= size <= TAIL_LIMIT or
                not isinstance(sha, str) or re.fullmatch('[0-9a-f]{64}', sha) is None):
            raise ValueError('invalid Steam tail alias entry')
        claims[tail] = {'canonical': TARGETS[tail], 'bytes': size, 'sha256': sha}
    return claims


def verify_alias_bytes(claim, data):
    return len(data) == claim['bytes'] and hashlib.sha256(data).hexdigest() == claim['sha256']


def controller_suffix_claim(value):
    """Validate the bounded suffix of the one fixed controller log."""
    if not isinstance(value, dict):
        raise ValueError('invalid Steam controller suffix receipt')
    schema, size, offset, canonical_size, sha = (value.get(key) for key in
        ('schema', 'bytes', 'canonicalOffsetBytes', 'canonicalBytes', 'sha256'))
    if (type(schema) is not int or schema != 1 or value.get('canonical') != TARGETS[CONTROLLER_TAIL] or
            type(size) is not int or size != TAIL_LIMIT or type(offset) is not int or offset <= 0 or
            type(canonical_size) is not int or canonical_size != offset + size or canonical_size > SUFFIX_CANONICAL_LIMIT or
            not isinstance(sha, str) or re.fullmatch('[0-9a-f]{64}', sha) is None):
        raise ValueError('invalid Steam controller suffix receipt')
    return value


def _resolve_tail(tail, contains, read_unique):
    """Return the physical tail or reconstruct it from a verified receipt."""
    if tail not in TARGETS:
        raise ValueError('unknown Steam tail name')

    if contains(tail):
        return read_unique(tail, TAIL_LIMIT)
    if not contains(RECEIPT):
        raise TailUnavailable('Steam tail has no snapshot receipt: ' + tail)
    receipt = evidence_json_loads(read_unique(RECEIPT, RECEIPT_LIMIT))
    if not isinstance(receipt, dict):
        raise ValueError('invalid snapshot receipt')
    claims = alias_claims(receipt['steamTailAliases']) if 'steamTailAliases' in receipt else {}
    if tail == CONTROLLER_TAIL and SUFFIX_RECEIPT_KEY in receipt:
        if tail in claims:
            raise ValueError('conflicting Steam controller tail receipts')
        claim = controller_suffix_claim(receipt[SUFFIX_RECEIPT_KEY])
        # Reading the bounded member to EOF exercises the ZIP CRC before returning any bytes.
        canonical = read_unique(claim['canonical'], claim['canonicalBytes'])
        if len(canonical) == claim['canonicalBytes']:
            data = canonical[claim['canonicalOffsetBytes']:]
            if verify_alias_bytes(claim, data):
                return data
        raise ValueError('Steam controller suffix does not match the retained bytes')
    claim = claims.get(tail)
    if claim is None:
        raise TailUnavailable('Steam tail has no verified alias: ' + tail)
    data = read_unique(claim['canonical'], claim['bytes'])
    if not verify_alias_bytes(claim, data):
        raise ValueError('Steam tail alias does not match the retained bytes: ' + tail)
    return data


def read_steam_tail(archive, tail):
    def read_unique(name, cap):
        items = [item for item in archive.infolist() if item.filename == name]
        if len(items) != 1 or items[0].is_dir() or items[0].file_size > cap:
            raise ValueError('missing, ambiguous, or oversized ZIP member: ' + name)
        return archive.read(items[0])

    return _resolve_tail(tail, archive.namelist().__contains__, read_unique)


def read_extracted_steam_tail(directory, tail):
    root = Path(directory).resolve(strict=True)
    if not root.is_dir():
        raise ValueError('expected an extracted log directory')

    def read_unique(name, cap):
        path = (root / name).resolve(strict=True)
        if not path.is_relative_to(root):
            raise ValueError('extracted member escapes the input directory: ' + name)
        info = path.stat()
        if not stat.S_ISREG(info.st_mode) or info.st_size > cap:
            raise ValueError('non-file or oversized extracted member: ' + name)
        with path.open('rb') as stream:
            data = stream.read(cap + 1)
        if len(data) != info.st_size:
            raise ValueError('extracted member length changed while reading: ' + name)
        return data

    return _resolve_tail(tail, lambda name: (root / name).exists(), read_unique)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source')
    parser.add_argument('tail', choices=TARGETS)
    parser.add_argument('--directory', action='store_true', help='read an extracted directory instead of a ZIP')
    parser.add_argument('--optional', action='store_true', help='exit 3 for an unrecorded tail')
    args = parser.parse_args()
    try:
        if args.directory:
            data = read_extracted_steam_tail(args.source, args.tail)
        else:
            with zipfile.ZipFile(args.source) as archive:
                data = read_steam_tail(archive, args.tail)
        sys.stdout.buffer.write(data)
    except TailUnavailable as exc:
        parser.exit(3 if args.optional else 2, str(exc) + '\n')
    except ZIP_READ_ERRORS + (ValueError, UnicodeError) as exc:
        parser.exit(2, str(exc) + '\n')


if __name__ == '__main__':
    main()
