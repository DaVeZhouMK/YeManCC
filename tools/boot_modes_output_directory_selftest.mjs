import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {bootFixtureChildEnvironment, captureBootFixturePng, createBootFileScratch, displayOwnerDirectory, launchBootBrowser, outputDirectory, repo, writeBootFixtureFile} from './boot_modes_fixture/harness.mjs';

const workspace = 'G:/YeManCC-Work';
const outside = /must be inside/;
const invalid = /Invalid fixture evidence directory/;
const required = /An evidence directory is required/;
const ordinary = /must use ordinary directories/;
const cases = [
  [['--out-dir', workspace], outside],
  [[workspace + '-other/fixture'], outside],
  [['C:/YMCC-fixture-must-not-be-created'], outside],
  [[workspace + '/dir/../fixture'], invalid],
  [[workspace + '/dir./fixture'], invalid],
  [[workspace + '/file:stream'], invalid],
  [[workspace + '/NUL.txt'], invalid],
  [['G:drive-relative'], invalid],
  [[String.raw`\\?\G:\YeManCC-Work\fixture`], invalid],
  [[], required],
  [['--out-dir', '--stdout-only'], required],
  [['--out-dir', workspace + '/first', '--out-dir', workspace + '/second'], required],
];
// Negative controls must never write, even if the directory guard regresses.
function rejectsWithoutMkdir(args, error) {
  const mkdir = fs.mkdirSync;
  fs.mkdirSync = () => assert.fail('Rejected fixture arguments reached mkdir');
  try { assert.throws(() => outputDirectory(args), error); }
  finally { fs.mkdirSync = mkdir; }
}
for (const [args, error] of cases) rejectsWithoutMkdir(args, error);

const scratch = fs.mkdtempSync(displayOwnerDirectory(workspace + '/.boot-output-test-'));
const dir = path.join(scratch, 'output');
const link = path.join(scratch, 'redirect');
try {
  assert.equal(outputDirectory([dir]), dir);
  assert.equal(outputDirectory(['--out-dir', dir]), dir);
  fs.symlinkSync(dir, link, 'junction');
  rejectsWithoutMkdir([link], ordinary);
  rejectsWithoutMkdir([path.join(link, 'must-not-exist')], ordinary);
  assert.deepEqual(fs.readdirSync(dir), []);
} finally {
  // Only remove these exact entries under the directory created by mkdtemp.
  if (fs.lstatSync(link, {throwIfNoEntry:false})?.isSymbolicLink()) fs.unlinkSync(link);
  if (fs.existsSync(dir)) fs.rmdirSync(dir);
  fs.rmdirSync(scratch);
}
assert.equal(fs.existsSync(scratch), false);
console.log(`${cases.length + 6} boot fixture output checks passed; scratch removed`);

const owned = createBootFileScratch();
const redirected = path.join(owned.root, 'redirect');
const storage = path.join(owned.root, 'nested');
try {
  fs.mkdirSync(storage);
  fs.writeFileSync(path.join(storage, 'settings.json'), '{}');
  fs.symlinkSync(storage, redirected, 'junction');
  assert.throws(() => owned.remove(), /Unexpected boot file scratch entry/);
  assert.equal(fs.readFileSync(path.join(storage, 'settings.json'), 'utf8'), '{}');
} finally {
  if (fs.lstatSync(redirected, {throwIfNoEntry:false})?.isSymbolicLink()) fs.unlinkSync(redirected);
  owned.remove();
}
assert.equal(fs.existsSync(owned.root), false);
const moved = createBootFileScratch();
const original = moved.root + '-original';
fs.renameSync(moved.root, original);
try {
  fs.mkdirSync(moved.root);
  assert.throws(() => moved.remove(), /Refusing to remove replaced/);
  assert.equal(fs.existsSync(moved.root), true);
} finally {
  if (fs.existsSync(moved.root)) fs.rmdirSync(moved.root);
  fs.renameSync(original, moved.root);
  moved.remove();
}
assert.equal(fs.existsSync(moved.root), false);
console.log('6 owned scratch checks passed; no scratch remains');

const tempKeys = ['TEMP', 'TMP', 'TMPDIR'];
const tempState = () => tempKeys.map(key => process.env[key]);
const initialTemp = tempState();
let browserRoot, refuseClose = true;
const bootBrowser = await launchBootBrowser(() => ({async launch(options) {
  assert.equal(options.channel, 'msedge');
  browserRoot = options.downloadsPath;
  assert.equal(path.dirname(browserRoot), path.resolve(workspace, 'Temp'));
  assert.equal(options.tracesDir, browserRoot);
  assert.equal(os.tmpdir(), browserRoot);
  assert.deepEqual(tempState(), tempKeys.map(() => browserRoot));
  assert.deepEqual(tempKeys.map(key => options.env[key]), tempKeys.map(() => browserRoot));
  await assert.rejects(launchBootBrowser(() => assert.fail('overlapping launch')), /Concurrent/);
  fs.writeFileSync(path.join(browserRoot, 'artifact'), 'test');
  return {async close() {if (refuseClose) throw Error('cannot stop');}};
}}));
assert.deepEqual(tempState(), initialTemp);
await assert.rejects(bootBrowser.close(), /Browser close failed; retained scratch/);
assert.equal(fs.existsSync(browserRoot), true);
refuseClose = false;
await bootBrowser.close();
assert.equal(fs.existsSync(browserRoot), false);
let failedRoot;
await assert.rejects(launchBootBrowser(() => ({async launch(options) {
  failedRoot = options.downloadsPath;
  throw Error('fake launch failure');
}})), /fake launch failure/);
assert.equal(fs.existsSync(failedRoot), false);
assert.deepEqual(tempState(), initialTemp);
console.log('13 browser scratch port checks passed; no browser launched');

const processScratch = createBootFileScratch();
try {
  const inherited = {...process.env, Temp:'C:/old-temp', Node_V8_Coverage:'C:/old-coverage', nOde_optIons:'--invalid-injected-option', _cL_:'/FoC:/old-object', lINk:'/OUT:C:/old-exe', YMCC_TEST_KEEP:'kept'};
  const env = bootFixtureChildEnvironment(processScratch.root, inherited);
  assert.equal(inherited.Temp, 'C:/old-temp');
  assert.equal(inherited.Node_V8_Coverage, 'C:/old-coverage');
  assert.equal(Object.keys(env).filter(key => key.toUpperCase() === 'TEMP').length, 1);
  assert.equal(env.ESBUILD_TEMP_DIR, processScratch.root);
  assert.equal(env.NODE_DISABLE_COMPILE_CACHE, '1');
  assert.throws(() => bootFixtureChildEnvironment(path.join(processScratch.root,'missing')), /must already exist/);
  const run = spawnSync(process.execPath, ['-e', `console.log(JSON.stringify({
    dir: require('node:os').tmpdir(),coverage:process.env.NODE_V8_COVERAGE??null,
    flags:process.env._CL_??null,link:process.env.LINK??null,keep:process.env.YMCC_TEST_KEEP}))`],
    {cwd:processScratch.root,env,encoding:'utf8',timeout:5000});
  assert.equal(run.status,0,run.error?.message??run.stderr);
  assert.deepEqual(JSON.parse(run.stdout),{dir:processScratch.root,coverage:null,flags:null,link:null,keep:'kept'});
  assert.deepEqual(fs.readdirSync(processScratch.root),[]);
} finally {processScratch.remove();}
assert.equal(fs.existsSync(processScratch.root),false);
console.log('10 child environment checks passed; no child artifacts');

const generated = createBootFileScratch();
const originalOutput = path.join(generated.root,'original');
const ordinaryOutput = path.join(generated.root,'boot-runtime.mjs');
const linkOutput = path.join(generated.root,'boot-browser.css');
const redirectOutput = path.join(generated.root,'index.html');
try {
  assert.equal(writeBootFixtureFile(generated.root,'boot-runtime.mjs','first'),ordinaryOutput);
  writeBootFixtureFile(generated.root,'boot-runtime.mjs','second');
  assert.equal(fs.readFileSync(ordinaryOutput,'utf8'),'second');
  fs.writeFileSync(originalOutput,'keep');
  fs.linkSync(originalOutput,linkOutput);
  assert.throws(()=>writeBootFixtureFile(generated.root,'boot-browser.css','bad'),/redirected or shared/);
  assert.equal(fs.readFileSync(originalOutput,'utf8'),'keep');
  fs.symlinkSync(generated.root,redirectOutput,'junction');
  assert.throws(()=>writeBootFixtureFile(generated.root,'index.html','bad'),/redirected or shared/);
  for(const name of ['../file','file:stream','NUL.txt','file.'])assert.throws(()=>writeBootFixtureFile(generated.root,name,'bad'),/ordinary single leaf/);
  const rename=fs.renameSync;
  fs.renameSync=()=>{throw Error('test publication failure');};
  try {assert.throws(()=>writeBootFixtureFile(generated.root,'boot-runtime.mjs','failed'),/test publication failure/);} finally {fs.renameSync=rename;}
  assert.equal(fs.readFileSync(ordinaryOutput,'utf8'),'second');
  assert(!fs.readdirSync(generated.root).some(name=>name.startsWith('.boot-write-')));
} finally {
  if(fs.lstatSync(linkOutput,{throwIfNoEntry:false})?.isFile())fs.unlinkSync(linkOutput);
  if(fs.lstatSync(redirectOutput,{throwIfNoEntry:false})?.isSymbolicLink())fs.unlinkSync(redirectOutput);
  generated.remove();
}
assert.equal(fs.existsSync(generated.root),false);
console.log('13 generated output checks passed; scratch removed');

const startupEvidence = createBootFileScratch();
const stage = path.join(startupEvidence.root,'kernel-session');
const priorResult = path.join(startupEvidence.root,'boot-mode-startup-native.json');
function invokeStartup() {
  return spawnSync(process.execPath,['tools/boot_mode_startup_selftest.mjs',startupEvidence.root],
    {cwd:repo,env:bootFixtureChildEnvironment(startupEvidence.root),encoding:'utf8',timeout:5000});
}
try {
  fs.symlinkSync(startupEvidence.root,stage,'junction');
  const redirected = invokeStartup();
  assert.equal(redirected.status,1,redirected.error?.message);
  assert.match(redirected.stderr,/Startup fixture requires fresh evidence/);
  assert.deepEqual(fs.readdirSync(startupEvidence.root),['kernel-session']);
  fs.unlinkSync(stage);
  fs.writeFileSync(priorResult,'old receipt');
  const existing = invokeStartup();
  assert.equal(existing.status,1,existing.error?.message);
  assert.match(existing.stderr,/Startup fixture requires fresh evidence/);
  assert.equal(fs.readFileSync(priorResult,'utf8'),'old receipt');
  assert.deepEqual(fs.readdirSync(startupEvidence.root),['boot-mode-startup-native.json']);
} finally {
  if (fs.lstatSync(stage,{throwIfNoEntry:false})?.isSymbolicLink()) fs.unlinkSync(stage);
  startupEvidence.remove();
}
assert.equal(fs.existsSync(startupEvidence.root),false);
console.log('8 native startup admission checks passed; compiler and registry not reached');


const runtimeEvidence = createBootFileScratch();
const receipt = 'boot-modes-runtime.json';
const bundle = 'boot-runtime.mjs';
const memoryCase = 'global mouse defaults to automatic YMCC and explicit scene overrides remain independent';
function invokeRuntime(out, ...args) {
  const result = spawnSync(process.execPath, ['tools/boot_modes_selftest.mjs', '--out-dir', out, '--case', memoryCase, ...args],
    {cwd:repo,env:bootFixtureChildEnvironment(runtimeEvidence.root),encoding:'utf8',timeout:10000});
  assert.ifError(result.error);
  return result;
}
function rejectRuntimeReuse(out) {
  const snapshot = () => Object.fromEntries(fs.readdirSync(out).sort().map(name => [name,fs.readFileSync(path.join(out,name))]));
  const before = snapshot();
  const result = invokeRuntime(out);
  assert.equal(result.status,1);
  assert.match(result.stderr,/Boot Modes runtime requires fresh evidence/);
  assert.deepEqual(snapshot(),before);
}
try {
  const prior = path.join(runtimeEvidence.root,'prior');
  fs.mkdirSync(prior);
  fs.writeFileSync(path.join(prior,receipt),'{"pass":false,"sentinel":"original failure"}\n');
  rejectRuntimeReuse(prior);
  const oldPartial = path.join(runtimeEvidence.root,'old-partial');
  fs.mkdirSync(oldPartial);
  fs.writeFileSync(path.join(oldPartial,bundle),'original partial bundle');
  rejectRuntimeReuse(oldPartial);
  const interrupted = path.join(runtimeEvidence.root,'interrupted');
  const failure = invokeRuntime(interrupted,'--controller-input',path.join(runtimeEvidence.root,'missing-input.json'));
  assert.equal(failure.status,1);
  assert.match(failure.stderr,/Missing actual editor receipt/);
  const incomplete = JSON.parse(fs.readFileSync(path.join(interrupted,receipt),'utf8'));
  assert.equal(incomplete.status,'INCOMPLETE');
  assert.equal(incomplete.pass,false);
  rejectRuntimeReuse(interrupted);
  const completed = path.join(runtimeEvidence.root,'completed');
  const success = invokeRuntime(completed);
  assert.equal(success.status,0,success.stderr||success.stdout);
  const result = JSON.parse(fs.readFileSync(path.join(completed,receipt),'utf8'));
  assert.equal(result.pass,true);
  assert.deepEqual(result.counts,{passed:1,failed:0});
  assert.deepEqual(fs.readdirSync(completed).sort(),[receipt,bundle]);
  rejectRuntimeReuse(completed);
  const compact = path.join(runtimeEvidence.root,'compact');
  const compactRun = invokeRuntime(compact,'--runtime-receipt-only');
  assert.equal(compactRun.status,0,compactRun.stderr||compactRun.stdout);
  const compactResult = JSON.parse(fs.readFileSync(path.join(compact,receipt),'utf8'));
  assert.deepEqual(compactResult,result);
  assert.deepEqual(fs.readdirSync(compact),[receipt]);
  rejectRuntimeReuse(compact);
  const rejected = path.join(runtimeEvidence.root,'rejected-compact');
  const unrelated = invokeRuntime(rejected,'--runtime-receipt-only','--case','not a compact case');
  assert.equal(unrelated.status,1);
  assert.match(unrelated.stderr,/receipt-only supports only/);
  assert.equal(fs.existsSync(rejected),false);
} finally {runtimeEvidence.remove();}
assert.equal(fs.existsSync(runtimeEvidence.root),false);
console.log('6 runtime evidence scenarios passed; all scratch removed');


const browserEvidence = createBootFileScratch();
try {
  for (const [entry,reportName,partial,label,args,expectedError] of [
    ['browser','boot-modes-browser.json','boot-browser.css','browser',[],/requires a local browser/],
    ['file_ui','boot-modes-file-ui.json','file-ui-progress.jsonl','file UI',['--owned-native-reuse'],/requires the owned native provider/],
  ]) {
    const invoke = out => {
      const result = spawnSync(process.execPath,['tools/boot_modes_'+entry+'_selftest.mjs','--out-dir',out,...args],
        {cwd:repo,env:{...bootFixtureChildEnvironment(browserEvidence.root),SELENIUM_REMOTE_URL:'blocked-for-fixture-test'},encoding:'utf8',timeout:20000});
      assert.ifError(result.error);
      assert.equal(result.status,1,result.stderr||result.stdout);
      return result;
    };
    const snapshot = dir => Object.fromEntries(fs.readdirSync(dir).sort().map(name=>[name,fs.readFileSync(path.join(dir,name))]));
    const rejectReuse = dir => {
      const before = snapshot(dir);
      assert(invoke(dir).stderr.includes('Boot Modes '+label+' requires fresh evidence'));
      assert.deepEqual(snapshot(dir),before);
    };
    for (const [kind,leaf] of [['prior',reportName],['partial',partial],['old-screenshot','orphan.PNG']]) {
      const out = path.join(browserEvidence.root,entry+'-'+kind);
      fs.mkdirSync(out);
      fs.writeFileSync(path.join(out,leaf),'original evidence\n');
      rejectReuse(out);
    }
    const fresh = path.join(browserEvidence.root,entry+'-fresh');
    invoke(fresh);
    const result = JSON.parse(fs.readFileSync(path.join(fresh,reportName),'utf8'));
    assert.equal(result.pass,false);
    assert.notEqual(result.status,'INCOMPLETE');
    assert.match(result.assertions[0].error,expectedError);
    assert(!fs.readdirSync(fresh).some(name=>name.startsWith('.boot-write-')));
    rejectReuse(fresh);
  }
} finally {browserEvidence.remove();}
assert.equal(fs.existsSync(browserEvidence.root),false);
console.log('8 browser/file UI evidence scenarios passed; no browser or native helper launched');


const screenshotScratch = createBootFileScratch();
const screenshotPath = path.join(screenshotScratch.root,'fixture.png');
const linkedFile = path.join(screenshotScratch.root,'shared.png');
const pngBytes = Buffer.from('png test port bytes');
let captures=0;
const page = {async screenshot(options){assert.deepEqual(options,{type:'png'});captures++;return pngBytes;}};
try {
  fs.writeFileSync(linkedFile,'original evidence');
  fs.linkSync(linkedFile,screenshotPath);
  await assert.rejects(captureBootFixturePng(page,screenshotScratch.root,'fixture.png'),/redirected or shared/);
  await assert.rejects(captureBootFixturePng(page,screenshotScratch.root,'../fixture.png'),/ordinary single leaf/);
  assert.equal(captures,0);
  fs.unlinkSync(screenshotPath);
  await assert.rejects(captureBootFixturePng({async screenshot(options){
    assert.deepEqual(options,{type:'png'});
    fs.linkSync(linkedFile,screenshotPath);
    return pngBytes;
  }},screenshotScratch.root,'fixture.png'),/redirected or shared/);
  assert.equal(fs.readFileSync(linkedFile,'utf8'),'original evidence');
  fs.unlinkSync(screenshotPath);
  assert.equal(await captureBootFixturePng(page,screenshotScratch.root,'fixture.png'),screenshotPath);
  assert.deepEqual(fs.readFileSync(screenshotPath),pngBytes);
  assert.equal(await captureBootFixturePng(page,screenshotScratch.root,'fixture.png'),screenshotPath);
  assert.equal(captures,2);
  assert.equal(await captureBootFixturePng({async screenshot(options){
    assert.deepEqual(options,{type:'png',animations:'disabled'});
    return pngBytes;
  }},screenshotScratch.root,'fixture.png',{animations:'disabled'}),screenshotPath);
  assert.deepEqual(fs.readdirSync(screenshotScratch.root).sort(),['fixture.png','shared.png']);
} finally {
  if(fs.lstatSync(screenshotPath,{throwIfNoEntry:false})?.nlink>1)fs.unlinkSync(screenshotPath);
  screenshotScratch.remove();
}
assert.equal(fs.existsSync(screenshotScratch.root),false);
console.log('6 screenshot publication scenarios passed; no browser launched');

const screen = createBootFileScratch();
const screenLink = path.join(screen.root,'redirect');
const screenReport = 'browser-verification.json';
const screenOutputEnv = 'YEMAN_SCREEN_TOUCHPADS_POLISH_VALIDATION';
const screenDefault = path.resolve(repo,'../../Build/Validation/ScreenTouchpads-Polish');
const snapshotLegacy = () => fs.existsSync(screenDefault) ? fs.readdirSync(screenDefault).sort().map(name=>{
  const info=fs.lstatSync(path.join(screenDefault,name));
  return [name,info.size,info.mtimeMs];
}) : null;
try {
  const env=bootFixtureChildEnvironment(screen.root);
  for (const key of Object.keys(env)) if ([screenOutputEnv,'SELENIUM_REMOTE_URL','YMCC_UI_BROWSER_MODULE_DIR','YMCC_UI_BROWSER_EXE'].includes(key.toUpperCase())) delete env[key];
  const invoke=(out,args,error,extra={SELENIUM_REMOTE_URL:'blocked-for-fixture-test'})=>{
    const childEnv={...env,...extra,...(out===null?{}:{[screenOutputEnv]:out})};
    const run=spawnSync(process.execPath,['tools/screen_touchpads_polish_browser_selftest.mjs',...args],
      {cwd:repo,env:childEnv,encoding:'utf8',timeout:20000});
    assert.ifError(run.error);
    assert.equal(run.status,1,run.stderr||run.stdout);
    assert.match(run.stderr,error);
    assert.doesNotMatch(run.stdout,/SCREEN_TOUCHPADS_BROWSER_RECEIPT /);
    return run;
  };
  const before=snapshotLegacy();
  invoke(null,[],/requires a local browser/);
  assert.deepEqual(snapshotLegacy(),before);
  const invalidScope=path.join(screen.root,'invalid-scope');
  invoke(invalidScope,['--unknown-screen-scope'],/Unknown screen touchpad case selection/);
  assert.equal(fs.existsSync(invalidScope),false);
  for(const [name,file] of [['prior',screenReport],['orphan','orphan.PNG']]){
    const dir=path.join(screen.root,name);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir,file),'original evidence\n');
    invoke(dir,[],/requires fresh evidence/);
    assert.deepEqual(fs.readdirSync(dir),[file]);
    assert.equal(fs.readFileSync(path.join(dir,file),'utf8'),'original evidence\n');
  }
  const linkTarget=path.join(screen.root,'link-target');
  fs.mkdirSync(linkTarget);
  fs.symlinkSync(linkTarget,screenLink,'junction');
  invoke(screenLink,[],ordinary);
  assert.deepEqual(fs.readdirSync(linkTarget),[]);
  const fresh=path.join(screen.root,'fresh');
  invoke(fresh,[],/requires a local browser/);
  const incomplete=fs.readFileSync(path.join(fresh,screenReport),'utf8');
  assert.deepEqual(JSON.parse(incomplete),{suite:'screen-touchpads-browser',status:'INCOMPLETE',pass:false});
  invoke(fresh,[],/requires fresh evidence/);
  assert.deepEqual(fs.readdirSync(fresh),[screenReport]);
  assert.equal(fs.readFileSync(path.join(fresh,screenReport),'utf8'),incomplete);

  // Actual fixture entry and in-memory Vue/esbuild bundle; the only launch port is a local test double.
  const modules=path.join(screen.root,'node_modules');
  const playwright=path.join(modules,'playwright');
  fs.mkdirSync(playwright,{recursive:true});
  fs.writeFileSync(path.join(playwright,'index.js'),`
    exports.chromium={async launch(o){
      const a=require('node:assert/strict'),p=require('node:path');
      a.equal(o.executablePath,process.env.YMCC_UI_BROWSER_EXE);
      a.equal(o.channel,undefined);
      a.equal(p.dirname(o.downloadsPath),p.dirname(process.env.ESBUILD_TEMP_DIR));
      a.equal(o.downloadsPath,o.tracesDir);
      for(const k of ['TEMP','TMP','TMPDIR'])a.equal(o.env[k],o.downloadsPath);
      require('node:fs').writeFileSync(p.join(o.downloadsPath,'probe'),'test');
      throw Error('controlled screen launch failure at '+o.downloadsPath);
    }};`);
  const tempRoot=path.dirname(screen.root);
  const launchOut=path.join(screen.root,'launch-failure');
  const failed=invoke(launchOut,['--wake-readback-only'],/controlled screen launch failure/,{
    YMCC_UI_BROWSER_MODULE_DIR:modules,YMCC_UI_BROWSER_EXE:path.join(screen.root,'not-executed.exe')
  });
  const scratchLeaf=/^Error: controlled screen launch failure at (.+)$/m.exec(failed.stderr)?.[1].trim();
  assert(scratchLeaf);
  assert.equal(path.dirname(scratchLeaf),tempRoot);
  assert.match(path.basename(scratchLeaf),/^boot-browser-/);
  assert.equal(fs.existsSync(scratchLeaf),false);
  assert.deepEqual(fs.readdirSync(launchOut),[screenReport]);
  assert.equal(fs.readFileSync(path.join(launchOut,screenReport),'utf8'),incomplete);
} finally {
  if(fs.lstatSync(screenLink,{throwIfNoEntry:false})?.isSymbolicLink())fs.unlinkSync(screenLink);
  screen.remove();
}
assert.equal(fs.existsSync(screen.root),false);
console.log('8 screen touchpad browser entry scenarios passed; no browser launched and all scratch removed');

const mediaProbe=createBootFileScratch();
const mediaRedirect=path.join(mediaProbe.root,'redirected');
try{
  const modules=path.join(mediaProbe.root,'node_modules');
  fs.mkdirSync(path.join(modules,'playwright'),{recursive:true});
  fs.writeFileSync(path.join(modules,'playwright','index.js'),`
    exports.chromium={async launch(o){
      const a=require('node:assert/strict'),fs=require('node:fs'),p=require('node:path');
      a.equal(p.dirname(o.downloadsPath),p.dirname(process.env.ESBUILD_TEMP_DIR));
      a.equal(o.tracesDir,o.downloadsPath);
      fs.writeFileSync(p.join(o.downloadsPath,'probe'),'test');
      process.stderr.write('owned-media-browser:'+o.downloadsPath+'\\n');
      if(process.env.YMCC_MEDIA_FAKE_FAIL==='1')throw Error('controlled media launch failure');
      let closed=0;
      return {async newBrowserCDPSession(){return {async send(name){return name==='SystemInfo.getInfo'?{fake:true}:{processInfo:[]};}};},
        async newPage(){let checks=0;return {
          async goto(url){
            a.equal(new URL(url).hostname,'127.0.0.1');
            a.equal((await fetch(url)).status,200);
            const read=await fetch(new URL('/asset/real.mp4',url),{headers:{Range:'bytes=1-3'}});
            a.equal(read.status,206);a.equal(read.headers.get('content-range'),'bytes 1-3/6');a.equal(await read.text(),'bcd');
            const head=await fetch(new URL('/asset/real.mp4',url),{method:'HEAD'});
            a.equal(head.status,200);a.equal(head.headers.get('content-length'),'6');
            const miss=await fetch(new URL('/asset/not-fixture.mp4',url));a.equal(miss.status,404);await miss.arrayBuffer();checks++;
          },
          context(){return {async newCDPSession(){return {on(){},async send(){}};}};},
          async addScriptTag(args){a.deepEqual(Object.keys(args),['content']);a.match(args.content,/WallpaperPlayers/);checks++;},
          async evaluate(fn,args){if(args)a.equal(args.appId,123);},
          async waitForFunction(fn,params,opts){a.equal(params,undefined);a.equal(opts.timeout,20000);},
          async waitForTimeout(){},
          locator(){return {async evaluate(){return {frames:2,dropped:0};}};},
          async close(){a.equal(checks,2);closed++;}
        };},async close(){a.equal(closed,2);}
      };
    }};`);
  const env=bootFixtureChildEnvironment(mediaProbe.root);
  for(const key of Object.keys(env))if(['SELENIUM_REMOTE_URL','YMCC_UI_BROWSER_MODULE_DIR','YMCC_UI_BROWSER_EXE','YMCC_MEDIA_FAKE_FAIL'].includes(key.toUpperCase()))delete env[key];
  const invoke=(args,extra={})=>{
    const child=spawnSync(process.execPath,['tools/shared_game_media_playback_power_browser_probe.mjs',...args],{
      cwd:repo,env:{...env,YMCC_UI_BROWSER_MODULE_DIR:modules,...extra},encoding:'utf8',timeout:20000});
    assert.ifError(child.error);
    return child;
  };
  function failed(child,expected){assert.equal(child.status,1,child.stderr||child.stdout);assert.match(child.stderr,expected);assert.equal(child.stdout,'');}
  failed(invoke([]),/explicit --media-root/);
  failed(invoke(['--media-root','D:/ymcc-probe-must-not-be-read']),/must be inside/);
  const inputDir=path.join(mediaProbe.root,'input');
  fs.mkdirSync(path.join(inputDir,'config'),{recursive:true});
  fs.mkdirSync(path.join(inputDir,'artwork','video'),{recursive:true});
  fs.symlinkSync(inputDir,mediaRedirect,'junction');
  failed(invoke(['--media-root',mediaRedirect]),ordinary);
  const input=path.join(inputDir,'artwork','video','asset.mp4'),manifest=path.join(inputDir,'config','game-media.json');
  const setAsset=id=>fs.writeFileSync(manifest,JSON.stringify({entries:{'steam-123':{assets:{dynamic:{id,extension:'mp4'}}}}}));
  fs.writeFileSync(input,'abcdef');
  const args=['--media-root',inputDir,'--app-id','123','--quick'];
  setAsset('../asset');
  failed(invoke(args),/ordinary MP4 fixture asset/);
  setAsset('asset');
  failed(invoke(args,{SELENIUM_REMOTE_URL:'blocked-for-fixture-test'}),/requires a local browser/);
  const ownedScratchIsGone=child=>{
    const leaf=/^owned-media-browser:(.+)$/m.exec(child.stderr)?.[1].trim();
    assert(leaf);
    assert.equal(path.dirname(leaf),path.dirname(mediaProbe.root));
    assert.match(path.basename(leaf),/^boot-browser-/);
    assert.equal(fs.existsSync(leaf),false);
  };
  const launchFailure=invoke(args,{YMCC_MEDIA_FAKE_FAIL:'1'});
  failed(launchFailure,/controlled media launch failure/);
  ownedScratchIsGone(launchFailure);
  const complete=invoke(args);
  assert.equal(complete.status,0,complete.stderr||complete.stdout);
  ownedScratchIsGone(complete);
  const result=JSON.parse(complete.stdout);
  assert.equal(result.ok,true);
  assert.deepEqual(result.source,{bytes:6,appId:123});
  assert.deepEqual(result.rows.map(row=>row.viewport),[[1920,1080],[3840,2160]]);
  assert.deepEqual(fs.readdirSync(mediaProbe.root).sort(),['input','node_modules','redirected']);
  assert.equal(fs.readFileSync(input,'utf8'),'abcdef');
}finally{
  if(fs.lstatSync(mediaRedirect,{throwIfNoEntry:false})?.isSymbolicLink())fs.unlinkSync(mediaRedirect);
  mediaProbe.remove();
}
assert.equal(fs.existsSync(mediaProbe.root),false);
console.log('7 wallpaper probe scenarios passed; actual loopback HTTP, browser port doubled, no retained output');
