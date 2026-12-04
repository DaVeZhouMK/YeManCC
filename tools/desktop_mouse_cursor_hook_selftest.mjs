import assert from 'node:assert/strict';
import fs from 'node:fs';
import {extract} from './fixtures/legion_motion_consumer/extract_main.mjs';

const [out]=process.argv.slice(2);
assert.ok(out,'Expected output include path');
const source=fs.readFileSync(new URL('../native/main.cpp',import.meta.url),'utf8');
const get=name=>extract(source,name);
const functions=['desktopMouseCursorEvent','desktopMouseScheduleCursorHook',
  'desktopMouseSetCursorDemand','desktopMouseReconcileCursorHook','selectMouseBackendLocked'].map(get);
const message=source.match(/^#define WM_MOUSE_CURSOR_HOOK_RECONCILE \(WM_USER \+ \d+\)/m)?.[0];
assert.ok(message);
const ui=source.match(/case WM_MOUSE_CURSOR_HOOK_RECONCILE:[\s\S]+?return 0;/)?.[0];
assert.match(ui??'',/if\(h==g_desktopMouseCursorHookWindow\.load\(std::memory_order_acquire\)\)desktopMouseReconcileCursorHook\(\);/);
const start=get('mousePolicyStart'),stop=get('mousePolicyStop'),setMode=get('mousePolicySet');
assert.match(start.code,/g_desktopMouseCursorHookWindow\.store\(g_hwnd,std::memory_order_release\);\s*desktopMouseReconcileCursorHook\(\);/);
assert.match(stop.code,/g_desktopMouseCursorHookWindow\.store\(nullptr,std::memory_order_release\);\s*desktopMouseReconcileCursorHook\(\);/);
assert.match(setMode.code,/const int oldMode=g_mousePolicyMode\.exchange\(nextMode,std::memory_order_acq_rel\);\s*if\(oldMode!=nextMode\)g_desktopMouseFocusEpoch\.fetch_add\(1,std::memory_order_release\);\s*if\(\(oldMode==0\)!=\(nextMode==0\)\)desktopMouseScheduleCursorHook\(\);/);
fs.writeFileSync(out,[message,...functions.map(row=>row.code),
  `static bool route(HWND h, UINT message) { switch(message) { ${ui.replace('return 0;','return true;')} default:return false; } }`
].join('\n'),{flag:'wx'});
console.log(JSON.stringify([...functions,start,stop,setMode].map(({code,...row})=>row)));
