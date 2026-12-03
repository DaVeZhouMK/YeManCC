import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { extract } from './fixtures/legion_motion_consumer/extract_main.mjs';

const [out,source=path.join(import.meta.dirname,'../native/main.cpp')]=process.argv.slice(2);
assert.ok(out,'Expected generated include path');
const text=fs.readFileSync(source,'utf8');
const functions=['desktopMouseBoundary','nativeValveStoreObservation','desktopMousePhysicalFrame','desktopMouseOfferInput','desktopMouseDisarm',
  'desktopMouseGameClear','desktopMouseSourceKnownAbsent','desktopMouseRefreshGameProof','desktopMouseForegroundCurrent','desktopMouseCurrent','desktopMouseWindowPermitted','desktopMouseMenuApproach',
  'desktopMouseSourceCurrent','desktopMouseCursorVisible','desktopMousePopup','desktopMouseDispatch','desktopMouseSilenceRemainingMs','desktopMouseDeadline','desktopMousePump'];
const definitions=functions.map(name=>extract(text,name));
fs.writeFileSync(out,definitions.map(fn=>fn.code).join('\n'),{flag:'wx'});
console.log(JSON.stringify(definitions.map(({symbol,sha256})=>({symbol,sha256}))));
