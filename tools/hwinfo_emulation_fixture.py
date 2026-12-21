"""Bounded optional results for the offline HWiNFO emulation fixtures."""
import argparse
import json
import os
from pathlib import Path
import subprocess

REPO = Path(__file__).resolve().parents[1]
WORK = REPO.parents[2]


def emulation_output(variable=None):
    parser = argparse.ArgumentParser()
    parser.add_argument('--out', type=Path, default=os.getenv(variable) if variable else None)
    options = parser.parse_args()
    image = WORK / 'Build/Tasks/YMCC-Steam-HUD-Probe/hwinfo-producer-budget-20261016/HWiNFO64-static-inspection.exe'
    if not image.is_file():
        parser.error(f'Missing historical fixture input {image}')
    return options.out


def save_receipt(directory, name, data):
    if directory is None:
        return
    if not name.isascii() or not name.endswith('.json') or not name[:-5].replace('-', '').isalnum():
        raise ValueError('Invalid fixture receipt name')
    raw = (json.dumps(data, indent=2) + '\n').encode('utf8')
    if len(raw) > 1024**2:
        raise ValueError('HWiNFO receipt exceeds 1 MiB')
    script = """
import fs from 'node:fs';
import path from 'node:path';
import {withFreshFixtureOutput} from './tools/fixtures/hwinfo_fixture_output.mjs';
const data=fs.readFileSync(0);
await withFreshFixtureOutput(process.argv[1],dir=>{
  fs.writeFileSync(path.join(dir,process.argv[2]),data,{flag:'wx'});
},{boundedOutput:true});
"""
    node = WORK / 'Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe'
    subprocess.run([node, '--input-type=module', '-e', script, directory.absolute(), name],
                   input=raw, cwd=REPO, check=True, timeout=30)
