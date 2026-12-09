import assert from 'node:assert/strict';
import fs from 'node:fs';
import { extract } from './fixtures/legion_motion_consumer/extract_main.mjs';

const [output, source = new URL('../native/main.cpp', import.meta.url)] = process.argv.slice(2);
assert.ok(output, 'Expected generated include path');
const text = fs.readFileSync(source, 'utf8');
const definitions = ['desktopMousePhysicalFrame', 'desktopMouseRetireExcludedXbox',
  'desktopMouseSourceCurrent', 'desktopMousePump']
  .map(name => ({ name, ...extract(text, name) }));
fs.writeFileSync(output, definitions.map(fn => fn.code).join('\n'), { flag: 'wx' });
console.log(JSON.stringify(definitions.map(({ name, sha256 }) => ({ name, sha256 }))));
