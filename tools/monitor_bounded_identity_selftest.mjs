import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {pathToFileURL} from 'node:url';
const root=process.cwd();
const {importMonitorBundle,monitorReportJson,withMonitorModelOutput,resolveHwinfoOutput}=await import(pathToFileURL(path.join(root,'tools/fixtures/hwinfo_fixture_output.mjs')).href);
const requested=process.env.YMCC_BOUNDED_IDENTITY_OUT;
const run=async task=>{
const {build}=createRequire(path.join(root,'package.json'))('esbuild');
const bundle=await build({stdin:{resolveDir:root,loader:'ts',contents:`export * from './src/bridge/monitorHudModel.ts';`},bundle:true,write:false,platform:'node',format:'esm'});const m=await importMonitorBundle(bundle,'bounded-identity');
let checks=0;const check=(v,n)=>{assert(v,n);++checks};
const raw=m.makeHudFixture(),owned=m.boundedHudData(raw);check(m.boundedHudData(owned)===owned,'owned packet bypasses a second bounds copy');const stale=m.boundedHudData(owned,true);check(stale!==owned&&stale.stale===true,'stale override forces a fresh bounded packet');raw.values.fps=999;raw.frameTimes[0]=999;const changed=m.boundedHudData(raw);check(changed!==owned&&changed.values.fps===999&&changed.frameTimes[0]===999,'mutating the original raw object is still observed');const cloned=m.boundedHudData(structuredClone(owned));check(cloned!==owned&&m.sameHudData(cloned,owned),'distinct raw/structured data remains isolated and equivalent');
const result={ok:true,checks,scope:'Actual production boundedHudData identity path; no I/O, sensors, timers or CPU percentage measurement'};if(task)fs.writeFileSync(path.join(task,'BOUNDED-IDENTITY-RESULT.json'),monitorReportJson(result),{flag:"wx"});console.log(JSON.stringify(result));
};
// The reviewed worker owns a pre-created case directory and injects the source plugin.
if(typeof __sourcePlugin!=='undefined')await run(resolveHwinfoOutput(requested));
else await withMonitorModelOutput(requested,'bounded-identity',run);
