// Source-level guard for the two shipped legacy scheduler entry points. This
// does not query or change Task Scheduler or start RTSS. The explicit manual
// PowerShell compatibility entry is intentionally not executed by this check.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const read=name=>fs.readFileSync(resolve(root,name),'utf8').replace(/^\uFEFF/,'');
const release=read('tools/package-release.ps1');
const requiredPowerControl=release.match(/\$requiredPowerControl\s*=\s*@\(([\s\S]*?)^\)/m)?.[1];
assert.ok(requiredPowerControl,'Expected release PowerControl required-file list');
for(const side of ['AC','DC']){
  for(const extension of ['bat','vbs']){
    const name=`RTSS-FPS-${side}.${extension}`;
    assert.ok(requiredPowerControl.includes(`'${name}'`),`Upgrade must carry ${name}`);
  }
  const vbs=read(`PowerControl/RTSS-FPS-${side}.vbs`);
  assert.match(vbs,new RegExp(`PowerControl\\\\RTSS-FPS-${side}\\.bat`, 'i'));
  const batch=read(`PowerControl/RTSS-FPS-${side}.bat`);
  const commands=batch.split(/\r?\n/).map(line=>line.trim()).filter(line=>line&&!/^rem(?:\s|$)/i.test(line));
  // Permit the inherited interpreter-only setup in the DC stub, not other
  // executable lines, chained commands, environment writes or a fallback.
  assert.deepEqual(commands.map(line=>line.toLowerCase()), side==='DC' ?
    ['@echo off','@chcp 65001 >nul','setlocal enabledelayedexpansion','exit /b 0'] : ['@echo off','exit /b 0'],
    `${side} legacy task must not touch RTSS profiles, launch helpers or elevate`);
  console.log(`${side}: shipped VBS ends at a no-write compatibility stub`);
}
const taskFiles=fs.readdirSync(resolve(root,'PowerControl')).filter(name=>/\.xml$/i.test(name));
for(const file of taskFiles){
  const raw=fs.readFileSync(resolve(root,'PowerControl',file));
  const utf16=raw[0]===0xff&&raw[1]===0xfe;
  assert.doesNotMatch(raw.toString(utf16?'utf16le':'utf8'),/RTSS-FPS(?:-(?:AC|DC))?\.(?:bat|ps1|vbs)/i,`FPS task must not be shipped: ${file}`);
}
const yeman=read('src/bridge/yeman.ts');
assert.match(yeman,/const allowed = new Set\(TASKS\.map\(\(t\) => t\.xml\)/);
const frames=read('src/bridge/frameRateLimits.ts');
assert.match(frames,/const powerScope\s*=\s*sharedPowerWriteScope\(confirmed\)/,
  'Resident writer must derive the scope from the confirmed power snapshot');
assert.match(frames,/confirmedPublication\s*=\s*confirmed\.publicationRevision/);
assert.match(frames,/await reconcileRtssFrameLimit\(value\.fps,\s*current,\s*retiredRead,\s*powerScope,\s*confirmedPublication,\s*!!submittedEdit\s*\|\|\s*reloadAfterWake\)/,
  'Resident writer must forward the original scope and publication, forcing dispatch for edits and wake');
assert.match(yeman,/export function reconcileRtssFrameLimit\([\s\S]*?\)\s*:\s*Promise<RtssLimitResult>\s*\{\s*return queueRtssFrameLimit\(fps,\s*current,\s*retired,\s*scope,\s*true,\s*publication,\s*true,\s*\{\s*forceDispatch\s*\}\)/,
  'Reconciliation must pass the captured permit to the running-host write queue');
console.log(`RTSS_LEGACY_SCHEDULED_FPS_PASS: ${taskFiles.length} shipped XML checked; resident writer keeps original power permit`);
