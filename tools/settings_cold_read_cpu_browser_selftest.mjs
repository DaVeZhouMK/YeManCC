import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [ref, output] = process.argv.slice(2);
assert(ref && output && path.isAbsolute(output), 'Pass the baseline ref and an absolute, unused JSON output path');
const root = fileURLToPath(new URL('../', import.meta.url));
const { build } = createRequire(path.join(root, 'package.json'))('esbuild');
const runtime = process.env.YMCC_UI_BROWSER_MODULE_DIR || 'C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const { chromium } = createRequire(path.join(runtime, '_settings-cold-read.cjs'))('playwright');
const hash = data => createHash('sha256').update(data).digest('hex');
const snapshot = 'src/bridge/settingsSnapshot.ts';
const candidateInput = readFileSync(path.join(root,snapshot));
const baselineInput = execFileSync('git',['show',`${ref}:${snapshot}`],{cwd:root});
assert.notEqual(hash(candidateInput),hash(baselineInput));
const contract = JSON.parse(readFileSync(path.join(root,'PowerControl/settings-baseline.json'),'utf8'));
const defaults = readFileSync(path.join(root,'PowerControl',contract.defaultsFile),'utf8');
const api = `let reads=0;export const count=()=>reads;
export const fs={};
export const settingsStore={async read(target,stamp){if(!target.endsWith('yeman-settings.json')||stamp!==null)throw Error('Unexpected read');reads++;return {stamp:'fixture',content:${JSON.stringify(defaults)}}},
async write(){throw Error('Cold read must not write')}};`;
const entry = `
import {count} from './src/bridge/api';
import {clearSettingsCache, getSettingsRecoveryState, loadSettings, readSettingsSection, readPerformanceScheduleSettings} from './src/bridge/settingsRepository';
export async function run(cycles) {
  const before=count(); let last;
  for(let i=0;i<cycles;i++){
    clearSettingsCache();
    last=await Promise.all([loadSettings(),readSettingsSection('startupDesired'),readSettingsSection('ui'),
      readSettingsSection('input'),readPerformanceScheduleSettings()]);
    const state=getSettingsRecoveryState();
    if(state.status!=='ready'||state.source!=='main'||state.persisted!==true)throw Error(JSON.stringify(state));
  }
  if(count()-before!==cycles)throw Error('Cold reads did not coalesce');
  return {cycles,reads:count()-before,last};
}`;
async function arm(source) {
  let apiLoads=0, snapshotLoads=0;
  const result=await build({stdin:{contents:entry,resolveDir:root,loader:'ts'},bundle:true,write:false,format:'esm',platform:'browser',
    define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'memory-settings',setup(b){
      b.onLoad({filter:/[\\/]api\.ts$/},file=>{
        if(path.relative(root,file.path).replaceAll('\\','/')!=='src/bridge/api.ts')return;
        apiLoads++; return {contents:api,loader:'ts'};
      });
      b.onLoad({filter:/[\\/]settingsSnapshot\.ts$/},file=>{
        if(path.relative(root,file.path).replaceAll('\\','/')!==snapshot)return;
        snapshotLoads++;return {contents:source.toString('utf8'),loader:'ts',resolveDir:path.dirname(file.path)};
      });
    }}]});
  assert.deepEqual([apiLoads,snapshotLoads],[1,1]);
  return result.outputFiles[0].text;
}
const baseline=await arm(baselineInput), candidate=await arm(candidateInput);
assert.deepEqual(readFileSync(path.join(root,snapshot)),candidateInput);
const server=createServer((req,res)=>{
  if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Isolated settings CPU fixture</title>');return;}
  if(req.url==='/baseline.js'||req.url==='/candidate.js'){
    res.setHeader('Content-Type','text/javascript');res.end(req.url==='/baseline.js'?baseline:candidate);return;
  }
  res.writeHead(404).end();
});
await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
let browser;
try {
  browser=await chromium.launch({headless:true,channel:'msedge'});
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.evaluate(async()=>{window.arms={baseline:await import('/baseline.js'),candidate:await import('/candidate.js')};});
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Performance.enable',{timeDomain:'threadTicks'});
  const readTicks=async()=>{
    const metrics=new Map((await cdp.send('Performance.getMetrics')).metrics.map(({name,value})=>[name,value]));
    const ticks=metrics.get('ThreadTime');
    assert(Number.isFinite(ticks),'CDP did not report renderer ThreadTime');
    return ticks;
  };
  const execute=(name,cycles)=>page.evaluate(({name,cycles})=>window.arms[name].run(cycles),{name,cycles});
  const warmBaseline=await execute('baseline',80), warmCandidate=await execute('candidate',80);
  assert.deepEqual(warmBaseline,warmCandidate);
  const cycles=150;
  async function measure(name){
    const start=await readTicks();
    const receipt=await execute(name,cycles);
    const ms=1000*((await readTicks())-start);
    assert(ms>0);
    assert.deepEqual(receipt,{cycles,reads:cycles,last:warmBaseline.last});
    return ms;
  }
  const pairs=[];
  for(let i=0;i<11;i++){
    const order=i%2?['candidate','baseline']:['baseline','candidate'];
    const row={order};
    for(const name of order)row[name]=await measure(name);
    pairs.push(row);
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual(readFileSync(path.join(root,snapshot)),candidateInput);
  const ratios=pairs.map(x=>x.candidate/x.baseline).sort((a,b)=>a-b);
  const result={scope:'headless Edge renderer ThreadTime; warm JS, cold repository cache, in-memory settings',
    edge:browser.version(),ref,cyclesPerArm:cycles,pairs,medianRatio:ratios[5],wins:ratios.filter(x=>x<1).length,
    sourceSha256:{baseline:hash(baselineInput),candidate:hash(candidateInput)},bundlesSha256:{baseline:hash(baseline),candidate:hash(candidate)},
    defaultsSha256:hash(defaults),receiptSha256:hash(JSON.stringify(warmBaseline.last))};
  writeFileSync(output,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify(result));
} finally {
  if(browser)await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
