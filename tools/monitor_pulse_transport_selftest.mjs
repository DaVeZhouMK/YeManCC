// Actual HUD pulse transport compared with the original main-view-only envelope.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import crypto from 'node:crypto';import {runSmallMonitor} from './fixtures/monitor_small_native.mjs';import {resolveHwinfoInput} from './fixtures/hwinfo_fixture_output.mjs';import {fileURLToPath} from 'node:url';
const root=process.cwd().replaceAll('\\','/'),source=path.resolve(process.env.YMCC_PULSE_TRANSPORT_SOURCE||root).replaceAll('\\','/');const dir=path.dirname(fileURLToPath(import.meta.url));
const text=fs.readFileSync(resolveHwinfoInput(source+'/native/main.cpp'),'utf8').replaceAll('\r\n','\n');
const cut=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i);assert(i>=0&&j>i,a);return s.slice(i,j)};
const utf8=cut(text,'static std::wstring U2W(const std::string& s) {','// 控制台子进程'),sender=cut(text,'static void ipc_emit_monitor_hud_pulse(json data','// C15a');
const pulse=cut(text,'static std::string g_monitorHudPulseNonce;','#include "radial_touch_hold.h"');assert(pulse.includes('ipc_emit_monitor_hud_pulse(std::move(event)'));assert(!pulse.includes('ipc_emit("monitor.hudPulse"'));
const serialize='serializer.dump(data, false, false, 0);';
assert.equal(sender.split(serialize).length,2,'expected one HUD pulse payload serialization');
const converted="if (count) buffer[count] = L'\\0';";
if(sender.includes('MultiByteToWideChar('))assert.equal(sender.split(converted).length,2,'expected one completed bounded conversion');
const instrumentedSender=sender.replace(serialize,'++dumpCalls; '+serialize)
 .replace(converted,"if (count) { buffer[count] = L'\\0'; ++conversionCalls; if (conversionHook) conversionHook(); }");
const u=utf8.replace('if (s.empty()) return {};','++conversionCalls; if (conversionHook) conversionHook();\n    if (s.empty()) return {};');
const fixture=fs.readFileSync(dir+'/monitor_pulse_transport_selftest.cpp','utf8');const code=fixture.replaceAll('__ROOT__',root).replace('__UTF8__',u).replace('__AFTER__',instrumentedSender).replace('__PULSE__',pulse);
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const result=runSmallMonitor({
 source:code,flags:['/MT','/O2'],output:process.env.YMCC_PULSE_TRANSPORT_OUT,timeout:60000,
 verify(data){
  assert(data.checks>0&&data.eventComparisons>0);
  data.sourcePins={source,sender:sha(sender),pulse:sha(pulse),utf8:sha(utf8),test:sha(fs.readFileSync(new URL(import.meta.url))),fixture:sha(fixture)};
 }
});
console.log(JSON.stringify(result));
