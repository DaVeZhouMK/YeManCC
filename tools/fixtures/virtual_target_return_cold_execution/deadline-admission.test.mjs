import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { claimedPeerBuildEnv } from './build-session-claim-peer.mjs';

const entry = fileURLToPath(new URL('../../virtual_target_return_cold_execution_selftest.mjs', import.meta.url));
const workspace = fileURLToPath(new URL('../../../../../../Testing/YMCC/Workspace/', import.meta.url));
// One exclusive, empty parent for negative probes. Never reuse an interrupted run.
function admissionSlot(){
  const parent=path.resolve(workspace);
  const root=path.join(parent,'vc-admission-single');
  function identity(dir){
    const st=fs.lstatSync(dir,{bigint:true});
    assert(st.isDirectory()&&!st.isSymbolicLink()&&st.ino>0n&&
      path.relative(dir,fs.realpathSync.native(dir))==='', 'Redirected admission slot');
    return [st.dev,st.ino,st.birthtimeNs];
  }
  const owner=identity(parent);
  fs.mkdirSync(root);
  const leaf=identity(root);
  assert.deepEqual(fs.readdirSync(root),[]);
  return {root,release(){
    assert.deepEqual(identity(parent),owner);
    assert.deepEqual(identity(root),leaf);
    fs.rmdirSync(root); // empty only; never erase unexpected output
  }};
}

test('admission parent refuses concurrent reuse without changing the first slot',()=>{
  const {root,release}=admissionSlot();
  try{
    assert.throws(()=>admissionSlot(),{code:'EEXIST'});
    assert.deepEqual(fs.readdirSync(root),[]);
  }finally{release();}
});

const withoutDeadline = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'YMCC_SIM_CASE_DEADLINE_EPOCH_MS'));

for (const [name, value, expected] of [
  ['empty', '', 'COLD_RETURN_INVALID_DEADLINE'],
  ['malformed', 'not-a-timestamp', 'COLD_RETURN_INVALID_DEADLINE'],
  ['expired', '1', 'COLD_RETURN_DEADLINE_EXHAUSTED:admission'],
]) {
  test(`cold return rejects ${name} deadline before preparation`, () => {
    const {root,release}=admissionSlot();
    try {
      const out = path.join(root, 'run');
      const env = withoutDeadline();
      env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS = value;
      const result = spawnSync(process.execPath, [entry, '--out', out, '--toolchain', path.join(root, 'missing-toolchain'), '--case', 'guard/visibility-unknown'], {
        env, timeout: 5000, encoding: 'utf8', windowsHide: true,
      });
      assert.ifError(result.error);
      assert.equal(result.status, 1);
      assert.match(result.stderr, new RegExp(`AssertionError.*${expected}`));
      assert.deepEqual(fs.readdirSync(root), []);
    } finally {
      release();
    }
  });
}

test('cold return rejects a missing toolchain receipt before writing output', () => {
  const {root,release}=admissionSlot();
  try {
    const out = path.join(root, 'run');
    const result = spawnSync(process.execPath, [entry, '--out', out, '--toolchain', path.join(root, 'missing-toolchain'), '--case', 'win4/ps-edge-present-after-writer-exit'], {
      env: withoutDeadline(), timeout: 5000, encoding: 'utf8', windowsHide: true,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /ENOENT.*build-environment\.json/);
    assert.deepEqual(fs.readdirSync(root), []);
  } finally {
    release();
  }
});

for (const [name, sdk, reason] of [
  ['outside', () => 'C:/unusable-ymcc-sdk', /COLD_RETURN_OUTSIDE_WORKSPACE/],
  ['missing', root => path.join(root, 'missing-sdk'), /COLD_RETURN_MANAGED_SDK_HOST_MISSING_OR_REDIRECTED/],
]) {
  test(`cold return rejects managed SDK (${name}) before writing output`, () => {
    const {root,release}=admissionSlot();
    try {
      const result = spawnSync(process.execPath, [entry, '--out', path.join(root, 'run'), '--toolchain', path.join(root, 'missing-toolchain'), '--session-claimed-offer', sdk(root)], {
        env: withoutDeadline(), timeout: 5000, encoding: 'utf8', windowsHide: true,
      });
      assert.ifError(result.error);
      assert.equal(result.status, 1);
      assert.match(result.stderr, reason);
      assert.deepEqual(fs.readdirSync(root), []);
    } finally {
      release();
    }
  });
}

test('managed peer replaces inherited output and cache paths regardless of case', () => {
  const dir = path.join(workspace, 'output', 'managed-peer');
  const sdk = path.join(workspace, 'sdk');
  const paths = {TEMP:dir,TMP:dir,TMPDIR:dir,DOTNET_CLI_HOME:dir,NUGET_PACKAGES:path.join(dir,'packages'),
    NUGET_HTTP_CACHE_PATH:path.join(dir,'nuget-http'),NUGET_SCRATCH:path.join(dir,'nuget-scratch'),
    NUGET_PLUGINS_CACHE_PATH:path.join(dir,'nuget-plugins'),DOTNET_ROOT:sdk};
  const inherited = Object.fromEntries(Object.keys(paths).flatMap(key => [[key,'C:/outside'],[key.toLowerCase(),'C:/outside']]));
  Object.assign(inherited, {SystemRoot:'C:/Windows', msbuildsdkspath:'C:/outside', dotnet_host_path:'C:/outside'});
  const redirects = ['OutDir','baseoutputpath','OUTPUTPATH','intermediateoutputpath','BaseIntermediateOutputPath',
    'MSBuildProjectExtensionsPath','ArtifactsPath','UseArtifactsOutput','RestorePackagesPath','RestoreOutputPath',
    'PublishDir','PackageOutputPath','CompilerGeneratedFilesOutputPath','MSBuildDebugPath','MSBUILDLOGTASKINPUTS',
    'DOTNET_BUNDLE_EXTRACT_BASE_DIR','NUGET_FALLBACK_PACKAGES'];
  for(const key of redirects)inherited[key]='C:/outside';
  const env = claimedPeerBuildEnv(dir, sdk, inherited);
  for(const key of redirects)assert.equal(env[key], undefined);
  for (const [key, expected] of Object.entries(paths)) {
    assert.deepEqual(Object.keys(env).filter(candidate => candidate.toUpperCase() === key), [key]);
    assert.equal(env[key], expected);
  }
  assert.equal(env.SystemRoot, inherited.SystemRoot);
  assert.equal(env.msbuildsdkspath, undefined);
  assert.equal(env.dotnet_host_path, undefined);
  assert.equal(env.DOTNET_CLI_USE_MSBUILD_SERVER, '0');
});

test('transient managed entry cleans its private scratch on admission failure', () => {
  const result = spawnSync(process.execPath, [entry, '--toolchain', path.join(workspace, 'missing-toolchain'), '--session-claimed-offer', 'C:/unusable-ymcc-sdk'], {
    env: withoutDeadline(), timeout: 5000, encoding: 'utf8', windowsHide: true,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /COLD_RETURN_OUTSIDE_WORKSPACE/);
  assert.match(result.stdout, /YMCC_FIXTURE_CLEANUP_OK: [^\r\n]*[\\/]hwinfo-cold-return-single\r?\n/);
  assert.match(result.stdout, /\{"scratchCleaned":true\}/);
});

test('workspace MSVC mode rejects non-offline selections before scratch admission', () => {
  for (const args of [['--case','win5/ps-live-quarantine-offer'],['--session-claimed-offer',workspace],
                      ['--case','unknown'],['--case','guard/visibility-unknown','--out',workspace]]) {
    const result=spawnSync(process.execPath,[entry,'--workspace-msvc',...args],{
      env:withoutDeadline(),timeout:5000,encoding:'utf8',windowsHide:true,
    });
    assert.ifError(result.error);
    assert.equal(result.status,1);
    assert.match(result.stderr,/AssertionError.*COLD_RETURN_WORKSPACE_OFFLINE_ONLY/);
    assert.equal(result.stdout,'');
  }
});

test('workspace SDK inventory catches additions, replacements and mid-hash deadlines',async ()=>{
  const {workspaceSdkInventory}=await import('../monitor_workspace_msvc.mjs');
  const {withHwinfoFixtureOutput}=await import('../hwinfo_fixture_output.mjs');
  const {createHash}=await import('node:crypto');
  await withHwinfoFixtureOutput(null,'cold-return',out=>{
    const root=path.resolve(out),dir=path.join(root,'include'),file=path.join(dir,'fixture.h');
    fs.mkdirSync(dir);
    const data=Buffer.alloc(256*1024+1,17);
    fs.writeFileSync(file,data,{flag:'wx'});
    const inventory=workspaceSdkInventory(root,[dir],()=>{});
    assert.equal(inventory.files.get(file.toLowerCase()).sha256,createHash('sha256').update(data).digest('hex'));
    inventory.verify();
    let blocks=0;
    assert.throws(()=>workspaceSdkInventory(root,[dir],(_,stage)=>{
      if(stage==='sdk-hash'&&++blocks===2)throw Error('deadline at second block');
    }),/deadline at second block/);
    data[data.length-1]++;
    fs.writeFileSync(file,data);
    assert.throws(()=>inventory.verify(),/Workspace SDK drift/);
    data[data.length-1]--;
    fs.writeFileSync(file,data);
    inventory.verify();
    fs.writeFileSync(path.join(dir,'added.h'),'x',{flag:'wx'});
    assert.throws(()=>inventory.verify(),/file count drift/);
    fs.mkdirSync(path.join(dir,'newdir'));
    assert.throws(()=>inventory.verify(),/directory drift/);
  });
});

test('record replay rejects expired, missing and overlapping inputs before writing',()=>{
  const record=path.join(path.dirname(entry),'virtual_target_return_record_selftest.mjs');
  const {root,release}=admissionSlot();
  const out=path.join(root,'out'),missing=path.join(root,'missing');
  try{
    for(const [args,reason,deadline] of [
      [['--out',out,'--toolchain',missing],/RECORD_DEADLINE_EXHAUSTED/,'1'],
      [['--out',out,'--toolchain',missing],/RECORD_DEADLINE_INVALID/,'invalid'],
      [['--workspace-msvc'],/RECORD_DEADLINE_EXHAUSTED/,'1'],
      [['--workspace-msvc','--out',out],/RECORD_OFFLINE_ARGUMENTS/],
      [['--out',out,'--toolchain',missing],/ENOENT.*build-environment/],
      [['--out',out,'--toolchain',root],/RECORD_OUTPUT_OVERLAP/],
      [['--out',root,'--toolchain',missing],/Existing evidence must never be overwritten/],
      [['--out',path.join(path.dirname(entry),'record-test'),'--toolchain',missing],/RECORD_OUTPUT_OVERLAP/],
    ]){
      const env=withoutDeadline();
      if(deadline)env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS=deadline;
      const result=spawnSync(process.execPath,[record,...args],{env,timeout:5000,encoding:'utf8',windowsHide:true});
      assert.ifError(result.error);
      assert.equal(result.status,1);
      assert.match(result.stderr,reason);
      assert.deepEqual(fs.readdirSync(root),[]);
    }
  }finally{release();}
});

test('session replay never admits baseline overrides or record storm in the automatic slot',()=>{
  const session=path.join(path.dirname(entry),'virtual_target_return_session_selftest.mjs');
  for(const flags of [['--storm'],['--baseline-session',entry],['--out',workspace]]){
    const r=spawnSync(process.execPath,[session,'--workspace-msvc',...flags],{
      env:withoutDeadline(),timeout:5000,encoding:'utf8',windowsHide:true,
    });
    assert.ifError(r.error);
    assert.equal(r.status,1);
    assert.match(r.stderr,/AssertionError.*RECORD_OFFLINE_ARGUMENTS/);
    assert.equal(r.stdout,'');
  }
});

test('prelaunch deadline retires scratch but unknown children and incomplete reports retain it',async ()=>{
  const {returnLaunchGate}=await import('../virtual_return_replay.mjs');
  const call=gate=>gate.run('simulation',[],{timeout:1000},true);
  const report={fixturePid:42,ownedFixtureProcesses:13,terminalFixtureProcesses:13,
    terminalRows:Array.from({length:13},(_,i)=>({ordinal:i+1,pid:100,birth100ns:String(134420000000000000n+BigInt(i)),exitCode:0,forcedCleanup:false}))};
  let launched=false;
  const expired=returnLaunchGate(1,()=>{launched=true;});
  assert.throws(()=>call(expired),/DEADLINE_EXHAUSTED/);
  assert.equal(launched,false);
  assert.equal(expired.retainScratch(),false);
  for(const launch of [()=>{throw Error('launch exception');},()=>({status:null}),
      ()=>({status:0,error:Error('timeout')}),()=>({status:0,signal:'SIGTERM'})]){
    const gate=returnLaunchGate(Infinity,launch);
    assert.throws(()=>call(gate));
    assert.throws(()=>gate.confirm(report),/OUT_OF_ORDER/);
    assert.throws(()=>call(gate),/CHILD_UNCONFIRMED/);
    assert.equal(gate.retainScratch(),true);
  }
  const large=returnLaunchGate(Infinity,()=>({status:0,stdout:'x'.repeat(1024**2),stderr:'!'}));
  const limited=call(large);
  assert.equal(limited.outputLimitExceeded,true);
  assert.equal(limited.stdout+limited.stderr,'');
  assert.throws(()=>large.confirm({}),/SESSION_CHILD_UNCONFIRMED/);
  assert(large.retainScratch());
  assert.throws(()=>large.confirm(report),/RECORD_CHILD_OUTPUT_LIMIT/);
  assert(!large.retainScratch());
  assert.throws(()=>call(large),/RECORD_CHILD_OUTPUT_LIMIT/);
  const gate=returnLaunchGate(Infinity,()=>({status:1}));
  call(gate);
  assert.throws(()=>call(gate),/CHILD_UNCONFIRMED/);
  for(const bad of [null,{}, {...report,terminalFixtureProcesses:12},
    {...report,terminalRows:undefined},{...report,terminalRows:report.terminalRows.slice(1)},
    ...[{ordinal:2},{pid:0},{pid:42},{birth100ns:undefined},{birth100ns:123},{birth100ns:'0'},
        {birth100ns:'18446744073709551616'},{birth100ns:report.terminalRows[1].birth100ns},{exitCode:-1},{forcedCleanup:0}].map(change=>({
      ...report,terminalRows:[{...report.terminalRows[0],...change},...report.terminalRows.slice(1)]})),
    {ownedFixtureProcesses:-1,terminalFixtureProcesses:-1},{ownedFixtureProcesses:true,terminalFixtureProcesses:true}]){
    assert.throws(()=>gate.confirm(bad),/SESSION_CHILD_UNCONFIRMED/);
    assert.equal(gate.retainScratch(),true);
  }
  gate.confirm(report);
  assert.equal(gate.retainScratch(),false);
  assert.throws(()=>gate.confirm(report),/OUT_OF_ORDER/);
});

test('managed cold replay requires each peer exit after the outer process exits',async ()=>{
  const {returnLaunchGate}=await import('../virtual_return_replay.mjs');
  const gate=returnLaunchGate(Infinity,()=>({status:0}));
  const launch=()=>gate.run('simulation',[],{timeout:500},'managed');
  const rows=[1,2,3].map(epoch=>({epoch,realPeerExit:true,terminalPeer:{
    pid:1234,birth100ns:String(134420000000000000n+BigInt(epoch)),exitCode:0,requestEpoch:epoch}}));
  const report=claimedManagedOffers=>({caseCount:1,cases:[{claimedManagedOffers}]});
  const noisy=returnLaunchGate(Infinity,()=>({status:0,stdout:'x'.repeat(1024**2),stderr:'!'}));
  const result=noisy.run('simulation',[],{timeout:500},'managed');
  assert.equal(result.outputLimitExceeded,true);
  assert.equal(result.stdout+result.stderr,'');
  assert.throws(()=>noisy.confirm(report(rows.slice(0,2))),/COLD_RETURN_PEERS_UNCONFIRMED/);
  assert(noisy.retainScratch());
  assert.throws(()=>noisy.confirm(report(rows)),/RECORD_CHILD_OUTPUT_LIMIT/);
  assert(!noisy.retainScratch());
  assert.throws(()=>noisy.run('simulation',[],{timeout:500}),/RECORD_CHILD_OUTPUT_LIMIT/);
  launch();
  for(const bad of [null,{ownedFixtureProcesses:3,terminalFixtureProcesses:3},
    ...[{pid:0},{requestEpoch:1},{exitCode:1},{birth100ns:123},{birth100ns:'18446744073709551616'},
        {birth100ns:rows[0].terminalPeer.birth100ns}].map(change=>report([rows[0],
          {...rows[1],terminalPeer:{...rows[1].terminalPeer,...change}},rows[2]])),
    report(rows.slice(0,2)),report([...rows,rows[2]]),report([rows[0],rows[0],rows[2]]),
    report([...rows].reverse()),report([rows[0],{epoch:2,realPeerExit:1},rows[2]]),
    report([rows[0],{epoch:2,realPeerExit:false},rows[2]]),report(new Array(3))]){
    assert.throws(()=>gate.confirm(bad),/COLD_RETURN_PEERS_UNCONFIRMED/);
    assert.equal(gate.retainScratch(),true);
    assert.throws(launch,/CHILD_UNCONFIRMED/);
  }
  gate.confirm(report(rows));
  assert.equal(gate.retainScratch(),false);
  assert.throws(()=>gate.confirm(report(rows)),/OUT_OF_ORDER/);
});

test('fixed managed replay rejects output, SDK and scenario overrides before admission',()=>{
  for(const args of [['--out',workspace],['--session-claimed-offer',workspace],
                     ['--case','win5/ps-live-quarantine-offer'],['--toolchain',workspace]]){
    const r=spawnSync(process.execPath,[entry,'--workspace-managed-claim',...args],{
      env:withoutDeadline(),timeout:5000,encoding:'utf8',windowsHide:true,
    });
    assert.ifError(r.error);
    assert.equal(r.status,1);
    assert.match(r.stderr,/AssertionError.*COLD_RETURN_FIXED_MANAGED_ARGUMENTS/);
    assert.equal(r.stdout,'');
  }
});

test('managed fingerprint confines reads, notices tail changes and closes on timeout',async ()=>{
  const {managedFingerprint}=await import('./build-session-claim-peer.mjs');
  const {withHwinfoFixtureOutput}=await import('../hwinfo_fixture_output.mjs');
  const {createHash}=await import('node:crypto');
  await withHwinfoFixtureOutput(null,'cold-return',out=>{
    const root=path.resolve(out),file=path.join(root,'probe.bin');
    const data=Buffer.alloc(256*1024+1,23);
    fs.writeFileSync(file,data,{flag:'wx'});
    const pin=managedFingerprint([root]);
    const original=pin(file);
    const captured=pin.capture(file,data.length);
    assert.deepEqual(captured.identity,original);
    assert.deepEqual(captured.data,data);
    assert.throws(()=>pin.capture(file,data.length-1),/MANAGED_CAPTURE_LIMIT/);
    assert.throws(()=>pin.capture(file,2*1024**2+1),/MANAGED_CAPTURE_LIMIT/);
    assert.throws(()=>pin.capture(file,0),/MANAGED_CAPTURE_LIMIT/);
    assert.equal(original.sha256,createHash('sha256').update(data).digest('hex'));
    assert.throws(()=>pin(path.join(root+'-other','probe.bin')),/OUTSIDE_ROOT/);
    let chunks=0;
    const interrupted=managedFingerprint([root],()=>{if(++chunks===2)throw Error('deadline');});
    assert.throws(()=>interrupted(file),/deadline/);
    data[data.length-1]++;
    fs.writeFileSync(file,data);
    assert.notEqual(pin(file).sha256,original.sha256);
    assert.equal(createHash('sha256').update(captured.data).digest('hex'),original.sha256);
    assert.notDeepEqual(captured.data,data);
    const moved=path.join(root,'moved.bin');
    fs.renameSync(file,moved);
    assert.equal(pin(moved).bytes,data.length);
  });
});

test('return slot rechecks free space before each launch without retaining an unstarted child',async ()=>{
  const {returnLaunchGate,returnStorageCheckpoint}=await import('../virtual_return_replay.mjs');
  let free=20n*1024n**3n+512n*1024n**2n,calls=0,inspections=0;
  const storage=returnStorageCheckpoint('slot',(slot,limits)=>{
    assert.equal(slot,'slot');
    assert.deepEqual(limits,{runBytes:512*1024**2,runEntries:2048});
    if(++inspections===3)throw Error('FIXTURE_STORAGE_RUN_ENTRIES');
    return {bytes:123,entries:6};
  },()=>({bavail:free,bsize:1n}));
  const gate=returnLaunchGate(Infinity,()=>{calls++;return {status:0};},storage.check);
  const run=()=>gate.run('simulation',[],{timeout:1000});
  run();free--;
  assert.throws(run,/RECORD_STORAGE_RESERVE/);
  assert.throws(run,/FIXTURE_STORAGE_RUN_ENTRIES/);
  assert.equal(calls,1);
  assert.equal(gate.retainScratch(),false);
  assert.deepEqual(storage.summary(),{checks:1,maxBytes:123,maxEntries:6});
});

test('return sampler latches a temporary breach during synchronous child execution',async ()=>{
  const {withReturnSampler}=await import('../virtual_return_replay.mjs');
  const {withHwinfoFixtureOutput}=await import('../hwinfo_fixture_output.mjs');
  await withHwinfoFixtureOutput(null,'cold-return',async out=>{
    const slot=path.resolve(out);
    const script="const fs=require('fs');fs.writeFileSync('brief.bin',Buffer.alloc(128),{flag:'wx'});"+
      "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,1000);fs.truncateSync('brief.bin',0)";
    await assert.rejects(withReturnSampler(slot,async check=>{
      const r=spawnSync(process.execPath,['-e',script],{cwd:slot,windowsHide:true,timeout:5000,
        env:{...process.env,TEMP:slot,TMP:slot,TMPDIR:slot,NODE_OPTIONS:'',NODE_V8_COVERAGE:'',NODE_DISABLE_COMPILE_CACHE:'1'}});
      assert.ifError(r.error);
      assert.equal(r.status,0);
      assert.equal(fs.statSync(path.join(slot,'brief.bin')).size,0);
      assert.throws(check,/FIXTURE_STORAGE_RUN_BYTES/);
    },{runBytes:64,runEntries:10}),/FIXTURE_STORAGE_RUN_BYTES/);
    const fresh=await withReturnSampler(slot,async check=>check());
    assert.equal(fresh.maxBytes,0);
  });
});

test('return sampler requires both boundary scans and preserves a simultaneous fixture error',async ()=>{
  const {withReturnSampler}=await import('../virtual_return_replay.mjs');
  const {withHwinfoFixtureOutput}=await import('../hwinfo_fixture_output.mjs');
  await withHwinfoFixtureOutput(null,'cold-return',async out=>{
    const slot=path.resolve(out),file=path.join(slot,'last.bin');
    const limits={runBytes:32,runEntries:4};
    let entered=false;
    await assert.rejects(withReturnSampler(path.join(slot,'missing'),()=>{entered=true;}),/RETURN_SAMPLER_SCAN/);
    assert.equal(entered,false);
    const normal=await withReturnSampler(slot,()=>fs.writeFileSync(file,Buffer.alloc(32),{flag:'wx'}),limits);
    assert.ok(normal.checks>=2);
    assert.equal(normal.maxBytes,32);
    await assert.rejects(withReturnSampler(slot,()=>fs.appendFileSync(file,'x'),limits),/FIXTURE_STORAGE_RUN_BYTES/);
    fs.truncateSync(file,0);
    const primary=Error('fixture failed');
    await assert.rejects(withReturnSampler(slot,()=>{
      fs.appendFileSync(file,Buffer.alloc(33));
      throw primary;
    },limits),error=>error instanceof AggregateError&&error.cause===primary&&
      error.errors[0]===primary&&error.errors[1].message==='FIXTURE_STORAGE_RUN_BYTES');
  });
});

test('leaf verification reads each occurrence once and refuses changed, unknown or overlapping inputs',async ()=>{
  const {leafInputVerifier}=await import('../virtual_return_replay.mjs');
  const file=path.resolve(workspace,'simulated.lib'),key=file.toLowerCase();
  const byTool=new Map([[key,{sha256:'a'.repeat(64)}]]),observed=new Map();
  let reads=0;
  const verifier=leafInputVerifier(path=>{
    reads++;
    return {path,bytes:17,sha256:(reads>2?'b':'a').repeat(64)};
  },byTool,observed);
  const first=verifier.verify(file,new Map());
  assert.equal(observed.get(key),first);
  const second=verifier.verify(file);
  assert.equal(observed.get(key),second);
  assert.deepEqual(verifier.summary(),{checks:2,avoidedReads:3,avoidedBytes:51});
  assert.throws(()=>verifier.verify(file,byTool),/Overlapping/);
  assert.throws(()=>verifier.verify(file+'.missing'),/Unbound/);
  assert.equal(reads,2);
  assert.throws(()=>verifier.verify(file),/Changed leaf input/);
  assert.equal(reads,3);
  assert.equal(observed.get(key),second);
});

test('record accounting failure retires only pinned terminal success before any reader',async ()=>{
  const {verifyRecordBeforeReader:check,recordReceiptVerifier}=await import('../virtual_return_replay.mjs');
  const cases=[['consume/exact-origin-revision',8],['decode/duplicate-nested-origin',3],
    ['IO/failure-flush',7],['carry/sd-two-path-owner-change',7],
    ...Array.from({length:172},(_,i)=>['test-'+i,5])].map(([name,assertions])=>({name,assertions,failures:0}));
  const good={pass:true,failures:[],realPrivateFileIo:true,productMainRun:false,deviceApiCalls:0,
    cases,caseCount:176,assertions:885};
  const verify=recordReceiptVerifier(false);
  const denied=new Error('ownership changed');
  let failure;
  try{verify(good);}catch(e){failure=e;}
  assert.match(failure.message,/885 !== 899/);
  let retired=0;
  const retire=()=>{retired++;};
  const reject=()=>{throw failure;};
  const run=(patch={},process={},control=undefined,cleanup=retire)=>
    check(reject,{...good,...patch},control,{status:0,...process},cleanup);
  check(()=>{},good,undefined,{status:0},retire);
  const terminal={status:0};
  assert.throws(()=>check(()=>{throw denied;},good,undefined,terminal,retire),e=>e===denied);
  for(const patch of [{cases:null},{assertions:884},{cases:[cases[1],...cases.slice(1)]},
      {cases:cases.map((r,i)=>i===3?{...r,name:'missing-control'}:r)}])
    assert.throws(()=>check(verify,{...good,...patch},undefined,terminal,retire));
  for(const patch of [{pass:false},{failures:[{}]},{failures:null},{deviceApiCalls:1},
                      {productMainRun:true},{realPrivateFileIo:false}])
    assert.throws(()=>run(patch),e=>e===failure);
  for(const state of [{status:1},{status:null},{error:denied},{signal:'SIGTERM'},{outputLimitExceeded:true}])
    assert.throws(()=>run({},state),e=>e===failure);
  assert.throws(()=>run({},{},'negative'),e=>e===failure);
  assert.throws(()=>run({},{},undefined,null),e=>e===failure);
  assert.equal(retired,0);
  assert.throws(()=>check(verify,good,undefined,terminal,retire),/885 !== 899/);
  assert.equal(retired,1);
  assert.throws(()=>run({},{},undefined,()=>{throw denied;}),
    e=>e instanceof AggregateError&&e.errors[0]===failure&&e.errors[1]===denied);
});

test('record receipts reject duplicate IDs, unrelated failures and incomplete cross-process proofs',async ()=>{
  const {recordReceiptVerifier,verifyRecordChild}=await import('../virtual_return_replay.mjs');
  const name='IO/failure-flush';
  const row={name,assertions:7,failures:1};
  const report={pass:false,realPrivateFileIo:true,deviceApiCalls:0,productMainRun:false,
    caseCount:1,assertions:7,cases:[row],failures:[{case:name,assertion:'failed write not published'}]};
  const verify=recordReceiptVerifier(false);
  verify(report,name);
  const extra=assertion=>({...report,cases:[{...row,failures:2}],
    failures:[...report.failures,{case:name,assertion}]});
  verify(extra('old disk responsibility retained'),name);
  for(const assertion of ['failed write not published','baseline committed','old caller responsibility retained'])
    assert.throws(()=>verify(extra(assertion),name),/Duplicate or unrelated/);
  assert.throws(()=>verify({...report,assertions:6,cases:[{...row,assertions:6}]},name),/coverage drift/);
  assert.throws(()=>verify({...report,caseCount:2,cases:[row,row]},name),/Duplicate/);
  for(const assertion of ['unexpected exception: IO','other assertion','all store handles released after every scenario'])
    assert.throws(()=>verify({...report,failures:[{case:name,assertion}]},name));
  const child={mode:'independent-process-read',pass:true,historicalOnly:true,readerPid:123,
    loads:Array.from({length:3},()=>({state:'valid',error:0,matched:true})),
    obligationCount:2,targetWitnessRoundtrip:true,nativeOwnedSetRoundtrip:true};
  verifyRecordChild(child,123);
  assert.throws(()=>verifyRecordChild(child,124));
  for(let i=0;i<3;i++)for(const change of [{error:32},{state:'missing'},{matched:false}]){
    const loads=child.loads.map((row,j)=>i===j?{...row,...change}:row);
    assert.throws(()=>verifyRecordChild({...child,loads},123));
  }
  for(const key of Object.keys(child))assert.throws(()=>verifyRecordChild({...child,[key]:undefined},123));
});

test('slot scan retries only vanished children and never skips free space or a subsequent breach',async ()=>{
  const {sampleNativeSlot}=await import('../native_slot_sampler.mjs');
  const slot=path.resolve(workspace,'synthetic-slot'),limits={runBytes:128,runEntries:10};
  const reserve=20n*1024n**3n;
  let bytes=reserve+128n,misses=0,reads=0;
  const scan=(inspect,boundary=false)=>sampleNativeSlot(slot,limits,inspect,boundary,()=>misses++,
    ()=>({bavail:bytes,bsize:1n}));
  const fail=(file=path.join(slot,'retired.obj'),code='ENOENT')=>{
    reads++;
    throw Object.assign(Error(code),{path:file,code});
  };
  assert.throws(()=>scan(()=>fail(slot)),/ENOENT/);
  assert.throws(()=>scan(()=>fail(slot+'-other')),/ENOENT/);
  assert.throws(()=>scan(()=>fail(undefined,'EACCES')),/EACCES/);
  assert.throws(()=>scan(()=>fail(),true),/ENOENT/);
  assert.equal(misses,0);
  const ok={bytes:17,entries:2};
  assert.equal(scan(()=>misses?ok:fail()),ok);
  assert.equal(misses,1);
  assert.throws(()=>scan(()=>{if(misses===1)fail();throw Error('FIXTURE_STORAGE_RUN_BYTES');}),/RUN_BYTES/);
  assert.equal(scan(()=>fail()),null);
  assert.equal(misses,5);
  bytes--;
  assert.throws(()=>scan(()=>fail()),/RECORD_STORAGE_RESERVE/);
  bytes=reserve-1n;
  const before=reads;
  assert.throws(()=>scan(()=>fail()),/RECORD_STORAGE_RESERVE/);
  assert.equal(reads,before);
});

test('native scratch never credits visible bytes toward a replacement or final-block padding',async()=>{
 const {nativeSlotCheckpoint,sampleNativeSlot}=await import('../native_slot_sampler.mjs');
 const limits={runBytes:8192,runEntries:4}, floor=20n*1024n**3n;
 const usage={bytes:8192,entries:4};
 for(const block of [1n,4096n,65536n]){
  const need=floor+8192n+4n*(block-1n);
  let blocks=(need+block-1n)/block;
  const stats=()=>({bavail:blocks,bsize:block});
  const gate=nativeSlotCheckpoint('slot',()=>usage,stats,limits);
  const sample=inspect=>sampleNativeSlot('slot',limits,inspect,false,()=>{},stats);
  gate.check();assert.equal(sample(()=>usage),usage);
  assert.throws(()=>sample(()=>{blocks--;return usage;}),/RECORD_STORAGE_RESERVE/);
  assert.throws(gate.check,/RECORD_STORAGE_RESERVE/);
  assert.throws(()=>sample(()=>usage),/RECORD_STORAGE_RESERVE/);
  assert.equal(gate.summary().checks,1);
 }
});

test('captured replay checks retained output before launch and at completion',async()=>{
 const {runReturnReplay}=await import('../virtual_return_replay.mjs');
 const {withHwinfoFixtureOutput}=await import('../hwinfo_fixture_output.mjs');
 await withHwinfoFixtureOutput(null,'cold-return',async dir=>{
  const out=path.join(dir,'out'),args=['--out',out,'--toolchain',path.join(dir,'offline')];
  const replay=fn=>runReturnReplay(path.dirname(entry),args,true,fn);
  const launch=run=>run(process.execPath,['-e','process.exit(0)'],{cwd:out,timeout:5000,windowsHide:true});
  await assert.rejects(replay(run=>launch(run)),/ENOENT/);
  assert(!fs.existsSync(out));
  fs.mkdirSync(out);
  await replay(run=>assert.equal(launch(run).status,0));
  await assert.rejects(replay(run=>{
   assert.equal(launch(run).status,0);
   fs.renameSync(out,out+'-first');
   fs.mkdirSync(out);
  }),/RECORD_OUTPUT_REPLACED/);
  assert(fs.existsSync(out)&&fs.existsSync(out+'-first'));
  await assert.rejects(replay(run=>{
   run(process.execPath,['-e','process.exit(0)'],{cwd:out,timeout:5000,windowsHide:true},true);
  }),/RECORD_CHILD_UNCONFIRMED/);
 });
});

test('return replay caps merged child diagnostics and cumulative run bytes before writes',async()=>{
 const {returnLaunchGate}=await import('../virtual_return_replay.mjs');
 const run=gate=>gate.run('offline',[],{timeout:100});
 let calls=0;
 const exact={status:0,stdout:'界'.repeat(349525),stderr:'x'};
 const gate=returnLaunchGate(Infinity,()=>{calls++;return calls<=8?exact:{status:0,stdout:'x'};});
 for(let n=0;n<8;n++)assert.equal(run(gate),exact);
 assert.throws(()=>run(gate),/RECORD_CHILD_OUTPUT_LIMIT/);
 assert.throws(()=>run(gate),/RECORD_CHILD_OUTPUT_LIMIT/);
 assert.equal(calls,9);
 assert(!gate.retainScratch());
 for(const stderr of ['xx',Buffer.alloc(2)]){
  const tooLarge=returnLaunchGate(Infinity,()=>({...exact,stderr}));
  assert.throws(()=>run(tooLarge),/RECORD_CHILD_OUTPUT_LIMIT/);
  assert(!tooLarge.retainScratch());
 }
});

test('return JSON bounds UTF-8 bytes and refuses replacement or malformed input',async()=>{
 const {readReturnJson:read,saveReturnJson:save}=await import('../virtual_return_replay.mjs');
 const {withHwinfoFixtureOutput}=await import('../hwinfo_fixture_output.mjs');
 await withHwinfoFixtureOutput(null,'cold-return',async dir=>{
  const file=path.join(dir,'report.json'),cap=4*1024**2;
  const exact='界'.repeat((cap-4)/3)+'!';
  assert.throws(()=>save(file,exact+'!'),/RECORD_JSON_SIZE/);
  assert(!fs.existsSync(file));
  save(file,exact);
  assert.equal(fs.statSync(file).size,cap);
  assert.throws(()=>save(file,'another'),{code:'EEXIST'});
  assert.equal(read(file),exact);
  fs.appendFileSync(file,' ');
  assert.throws(()=>read(file),/RECORD_JSON_SIZE/);
  const manifest=path.join(dir,'toolchain-manifest.json');
  fs.renameSync(file,manifest);
  assert.equal(read(manifest),exact);
  fs.writeFileSync(file,Buffer.from([34,255,34]));
  assert.throws(()=>read(file),/encoded data/);
  fs.writeFileSync(file,'\ufeff{"ok":true}');
  assert.deepEqual(read(file),{ok:true});
  const original=fs.readSync;
  try{
   fs.readSync=()=>0;
   assert.throws(()=>read(file),/RECORD_JSON_TRUNCATED/);
   fs.readSync=(...args)=>{const n=original(...args);fs.appendFileSync(file,' ');return n;};
   assert.throws(()=>read(file),/RECORD_JSON_CHANGED/);
  }finally{fs.readSync=original;}
 });
});

test('managed input list bounds rows before resolving files and rejects partial records',async()=>{
 const {managedInputRows}=await import('./build-session-claim-peer.mjs');
 const line='Compile\t'+entry+'\r\n';
 const rows=managedInputRows(Buffer.from('\ufeff'+line.repeat(4096)));
 assert.equal(rows.length,4096);
 assert.deepEqual(rows[0],{kind:'Compile',filename:entry});
 assert.throws(()=>managedInputRows(Buffer.from(line.repeat(4097))),/ROW_LIMIT/);
 for(const bad of ['Compile\tfoo','Reference\t'+entry+'\textra','Other\t'+entry,'Compile\t'+entry+'\rjunk'])
  assert.throws(()=>managedInputRows(Buffer.from(bad)),/ROW_INVALID/);
 assert.throws(()=>managedInputRows(Buffer.from([255])),/encoded data/);
});

test('return source budget includes every staged variant and refuses changed snapshots',async()=>{
 const {returnSourceCopier,returnSourceHash}=await import('../virtual_return_replay.mjs');
 const {withHwinfoFixtureOutput}=await import('../hwinfo_fixture_output.mjs');
 await withHwinfoFixtureOutput(null,'cold-return',dir=>{
  const root=path.resolve(dir),out=path.join(root,'staged'),source=path.join(root,'data.bin');
  fs.mkdirSync(out);
  const a=path.join(out,'a'),b=path.join(out,'b'),c=path.join(out,'c');
  fs.writeFileSync(source,Buffer.from([255,0,1,2]),{flag:'wx'});
  const copy=returnSourceCopier(out,8),pin=returnSourceHash(source);
  assert.throws(()=>copy(source,path.join(root,'outside')),/RETURN_COPY_DESTINATION/);
  assert.throws(()=>copy(source,a,'stale'),/RETURN_SOURCE_DRIFT/);
  assert(!fs.existsSync(a));
  assert.equal(copy(source,a,pin),pin);
  assert.throws(()=>copy(source,a,pin),{code:'EEXIST'});
  assert.equal(copy(a,b,pin),pin);
  assert.deepEqual(fs.readFileSync(b),fs.readFileSync(source));
  assert.throws(()=>copy(source,c,pin),/RETURN_SOURCE_LIMIT/);
  assert(!fs.existsSync(c));
  assert.throws(()=>returnSourceCopier(out,128*1024**2+1),/RETURN_SOURCE_BUDGET/);
  assert.throws(()=>returnSourceHash('D:/outside.bin'),/RETURN_SOURCE_OUTSIDE_WORKSPACE/);
  const saved=fs.readSync;
  try{
   fs.readSync=(...args)=>{const n=saved(...args);fs.appendFileSync(source,'!');return n;};
   assert.throws(()=>returnSourceCopier(out)(source,c),/RETURN_SOURCE_CHANGED/);
  }finally{fs.readSync=saved;}
  assert(!fs.existsSync(c));
 });
});

test('PnP artifact hashing bounds chunk reads and rejects changes before parsing',async()=>{
 const {verifyArtifact}=await import('../virtual_target_return_pnp_absence/verify.mjs');
 const {withHwinfoFixtureOutput}=await import('../hwinfo_fixture_output.mjs');
 const {createHash}=await import('node:crypto');
 await withHwinfoFixtureOutput(null,'cold-return',dir=>{
  const file=path.join(dir,'receipt.json'),data=Buffer.alloc(512*1024+3,65);
  data[data.length-1]=66;
  fs.writeFileSync(file,data,{flag:'wx'});
  const row={path:file,bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')};
  const read=fs.readSync;
  let calls=0;
  try{
   fs.readSync=(fd,b,start,length,pos)=>{
    assert(length<=256*1024);
    calls++;
    return read(fd,b,start,Math.min(65536,length),pos);
   };
   assert.equal(verifyArtifact(row,file),undefined);
   assert.equal(calls,9);
   assert.deepEqual(verifyArtifact(row,file,true),data);
   assert.equal(calls,18);
   for(const [receipt,bytes] of [[true,4194305],[false,134217729],[false,-1]])
    assert.throws(()=>verifyArtifact({...row,bytes},file,receipt),/artifact limit/);
   assert.throws(()=>verifyArtifact({...row,bytes:1},file),/artifact size/);
   assert.equal(calls,18);
   fs.readSync=()=>0;
   assert.throws(()=>verifyArtifact(row,file),/artifact truncated/);
   fs.readSync=(...args)=>{const n=read(...args);fs.appendFileSync(file,'x');return n;};
   assert.throws(()=>verifyArtifact(row,file,true),/artifact changed/);
  }finally{fs.readSync=read;}
 });
});

test('return compiler identity streams short reads, refuses mutation and closes descriptors',async()=>{
 const {returnFileIdentity:pin}=await import('../virtual_return_replay.mjs');
 const {withHwinfoFixtureOutput}=await import('../hwinfo_fixture_output.mjs');
 const {createHash}=await import('node:crypto');
 assert.throws(()=>pin('D:/other.dll'),/OUTSIDE_WORKSPACE/);
 await withHwinfoFixtureOutput(null,'cold-return',dir=>{
  const file=path.join(dir,'sample.bin'),data=Buffer.alloc(512*1024+1,34);
  data[data.length-1]=77;
  fs.writeFileSync(file,data,{flag:'wx'});
  const original=fs.readSync;
  let calls=0;
  try{
   fs.readSync=(fd,buffer,start,length,pos)=>{
    assert(buffer.length<=256*1024);
    calls++;
    return original(fd,buffer,start,Math.min(65536,length),pos);
   };
   assert.deepEqual(pin(file),{path:file,bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')});
   assert.equal(calls,9);
   fs.readSync=()=>0;
   assert.throws(()=>pin(file),/LEAF_INPUT_TRUNCATED/);
   fs.readSync=(...args)=>{const n=original(...args);fs.appendFileSync(file,'!');return n;};
   assert.throws(()=>pin(file),/LEAF_INPUT_CHANGED/);
  }finally{fs.readSync=original;}
  fs.renameSync(file,file+'.closed');
 });
});

test('native sampler refuses an ordinary directory replaced under the same slot name',async()=>{
 const {withReturnSampler}=await import('../virtual_return_replay.mjs');
 const {withHwinfoFixtureOutput}=await import('../hwinfo_fixture_output.mjs');
 await withHwinfoFixtureOutput(null,'cold-return',async out=>{
  const slot=path.resolve(out,'subslot');
  fs.mkdirSync(slot);
  fs.writeFileSync(path.join(slot,'marker'),'first',{flag:'wx'});
  await assert.rejects(withReturnSampler(slot,()=>{
   fs.renameSync(slot,slot+'.original');
   fs.mkdirSync(slot);
   fs.writeFileSync(path.join(slot,'marker'),'other',{flag:'wx'});
  }),/RETURN_SLOT_REPLACED/);
  assert.equal(fs.readFileSync(path.join(slot+'.original','marker'),'utf8'),'first');
  assert.equal(fs.readFileSync(path.join(slot,'marker'),'utf8'),'other');
  await assert.rejects(withReturnSampler(slot,check=>{
   fs.renameSync(slot,slot+'.second');
   fs.mkdirSync(slot);
   try{check();}finally{
    fs.renameSync(slot,slot+'.empty');
    fs.renameSync(slot+'.second',slot);
   }
  }),/RETURN_SLOT_REPLACED/);
 });
});

test('return evidence rejects log collisions, oversized UTF-8 and foreign paths before writing',async()=>{
 const {saveReturnLog:write,saveReturnJson:save}=await import('../virtual_return_replay.mjs');
 const {withHwinfoFixtureOutput}=await import('../hwinfo_fixture_output.mjs');
 await withHwinfoFixtureOutput(null,'cold-return',dir=>{
  const log=path.join(dir,'run.log'),max='界'.repeat(349525)+'!';
  assert.throws(()=>write(log,max+'!'),/RECORD_CHILD_OUTPUT_LIMIT/);
  assert.throws(()=>write(log+':other.log','x'),/RECORD_OUTPUT_PATH/);
  assert.throws(()=>write(log+'.json','x'),/RECORD_LOG_TYPE/);
  assert(!fs.existsSync(log));
  write(log,max);
  assert.throws(()=>write(log,'replacement'),{code:'EEXIST'});
  assert.equal(fs.readFileSync(log,'utf8'),max);
  assert.throws(()=>save('relative.json',{}),/RECORD_OUTPUT_PATH/);
  assert.throws(()=>write('relative.log',''),/RECORD_OUTPUT_PATH/);
 });
});

test('pathless opendir ENOENT is retried only on a sampled descendant',async t=>{
 const {checkContents,withHwinfoFixtureOutput}=await import('../hwinfo_fixture_output.mjs');
 const {sampleNativeSlot}=await import('../native_slot_sampler.mjs');
 await withHwinfoFixtureOutput(null,'cold-return',slot=>{
  const root=path.resolve(slot),child=path.join(root,'disappearing');
  fs.mkdirSync(child);
  const open=fs.opendirSync;
  let target=child,code='ENOENT',misses=0;
  const stub=t.mock.method(fs,'opendirSync',(dir,...args)=>{
   if(dir===target){
    target=null;
    throw Object.assign(Error(code),{code});
   }
   return open(dir,...args);
  });
  try{
   const scan=boundary=>sampleNativeSlot(root,{runBytes:1024,runEntries:8},checkContents,boundary,()=>misses++);
   assert.equal(scan(false).entries,2);
   target=root;
   assert.throws(()=>scan(false),/ENOENT/);
   target=child;
   assert.throws(()=>scan(true),/ENOENT/);
   target=child;code='EACCES';
   assert.throws(()=>scan(false),/EACCES/);
   assert.equal(misses,1);
  }finally{stub.mock.restore();}
 });
});

test('zero-link observations require genuine disappearance; never accept replacement',async t=>{
 const {checkContents,withHwinfoFixtureOutput}=await import('../hwinfo_fixture_output.mjs');
 await withHwinfoFixtureOutput(null,'cold-return',slot=>{
  const file=path.join(slot,'pending.json');
  fs.writeFileSync(file,'seed',{flag:'wx'});
  const original=fs.lstatSync;
  let count=0,links=0,code='';
  const stub=t.mock.method(fs,'lstatSync',(p,...args)=>{
   const info=original(p,...args);
   if(p!==file)return info;
   if(++count===1){info.nlink=links;return info;}
   if(code)throw Object.assign(Error(code),{code,path:file});
   return info;
  });
  try{
   for(code of ['ENOENT','EACCES','']){
    count=0;
    assert.throws(()=>checkContents(slot),e=>code?e.code===code:/links=0/.test(e.message));
    assert.equal(count,2);
   }
   count=0;links=2;
   assert.throws(()=>checkContents(slot),/links=2/);
   assert.equal(count,1);
  }finally{stub.mock.restore();}
 });
});

test('private cleanup refusal survives child completion and blocks enclosing slot retirement',async()=>{
 const {withHwinfoFixtureOutput}=await import('../hwinfo_fixture_output.mjs');
 const {pinReturnFiles,returnRetirementGuard}=await import('../virtual_return_replay.mjs');
 // Synthetic files belong to the test, not a real failed worker slot.
 await withHwinfoFixtureOutput(null,'cold-return',slot=>{
  for(const mode of ['preexisting','unknown','checkpoint','ok']){
   const dir=path.join(slot,'r','latch-'+mode),leaf=path.join(dir,'files');
   fs.mkdirSync(leaf,{recursive:true});
   const latch=returnRetirementGuard();
   const checkpoint=latch.checkpoint(()=>{if(mode==='checkpoint')throw Error('unconfirmed');});
   const seed=path.join(leaf,'record.json');
   if(mode==='preexisting'){
    fs.writeFileSync(seed,'prior',{flag:'wx'});
    assert.throws(()=>pinReturnFiles(dir,checkpoint,'record'));
   }else{
    const retire=pinReturnFiles(dir,checkpoint,'record');
    fs.writeFileSync(seed,'private',{flag:'wx'});
    if(mode==='unknown')fs.writeFileSync(path.join(leaf,'storm-foreign.json'),'foreign',{flag:'wx'});
    if(mode==='ok')assert.equal(retire(),1);
    else assert.throws(retire);
   }
   assert.equal(latch.refused(),mode!=='ok');
   assert.equal(fs.existsSync(seed),mode!=='ok');
   if(mode!=='ok')assert.throws(latch.checkpoint(()=>{}),/already refused/);
  }
 });
});

test('slot retirement checks earlier leaves again, even after a later variant succeeds',async()=>{
 const {withHwinfoFixtureOutput}=await import('../hwinfo_fixture_output.mjs');
 const {pinReturnFiles,returnRetirementGuard}=await import('../virtual_return_replay.mjs');
 await withHwinfoFixtureOutput(null,'cold-return',slot=>{
  for(const mode of ['late','skipped','empty','normal']){
   const guard=returnRetirementGuard();
   const prepare=tag=>{
    const dir=path.join(slot,'r',mode+tag);
    fs.mkdirSync(path.join(dir,'files'),{recursive:true});
    return [pinReturnFiles(dir,guard.checkpoint(()=>{}),'record'),path.join(dir,'files','record.json')];
   };
   const [first,seed]=prepare('-first');
   if(mode!=='empty')fs.writeFileSync(seed,'first',{flag:'wx'});
   if(mode==='late'||mode==='normal')assert.equal(first(),1);
   const [second,next]=prepare('-second');
   fs.writeFileSync(next,'second',{flag:'wx'});
   assert.equal(second(),1);
   if(mode==='late')fs.writeFileSync(seed,'successor',{flag:'wx'});
   if(mode==='normal'||mode==='empty'){
    assert.equal(guard.retainScratch(),false);
   }else{
    assert.throws(()=>guard.retainScratch(),/Nonempty return leaf/);
    assert.equal(guard.retainScratch(),true);
    assert.equal(fs.readFileSync(seed,'utf8'),mode==='late'?'successor':'first');
   }
  }
 });
});

test('private return data cleanup refuses an unsafe set before retiring any file',async()=>{
 const {withHwinfoFixtureOutput}=await import('../hwinfo_fixture_output.mjs');
 const {pinReturnFiles}=await import('../virtual_return_replay.mjs');
 await withHwinfoFixtureOutput(null,'cold-return',slot=>{
  for(const [i,foreign] of ['other.json','probe-unregistered.json.owner','unknown-owner-3.json','record.json'].entries()){
   const dir=path.join(slot,'r','guard-'+i),root=path.join(dir,'files');
   fs.mkdirSync(root,{recursive:true});
   const retire=pinReturnFiles(dir,()=>{},'session');
   fs.writeFileSync(path.join(root,'clean-release.json'),'private',{flag:'wx'});
   fs.writeFileSync(path.join(root,foreign),'unknown',{flag:'wx'});
   assert.throws(retire,/Unexpected session leaf/);
   assert.throws(retire,/already attempted/);
   assert.equal(fs.readdirSync(root).length,2);
  }
  const once=path.join(slot,'r','once'),leaf=path.join(once,'files','clean-release.json');
  fs.mkdirSync(path.dirname(leaf),{recursive:true});
  const consume=pinReturnFiles(once,()=>{},'session');
  fs.writeFileSync(leaf,'first',{flag:'wx'});
  assert.equal(consume(),1);
  fs.writeFileSync(leaf,'successor',{flag:'wx'});
  assert.throws(consume,/already attempted/);
  assert.equal(fs.readFileSync(leaf,'utf8'),'successor');
  for(const reason of ['foreign','checkpoint','directory','nonempty']){
   const dir=path.join(slot,'r',reason),root=path.join(dir,'files');
   fs.mkdirSync(root,{recursive:true});
   const seed=path.join(root,'record.json');
   if(reason==='nonempty'){
    fs.writeFileSync(seed,'seed',{flag:'wx'});
    assert.throws(()=>pinReturnFiles(dir,()=>{},'record'));
    continue;
   }
   const retire=pinReturnFiles(dir,()=>{if(reason==='checkpoint')throw Error('not terminal');},'record');
   fs.writeFileSync(seed,'seed',{flag:'wx'});
   if(reason==='foreign')fs.writeFileSync(path.join(root,'unknown.json'),'foreign',{flag:'wx'});
   if(reason==='directory')fs.mkdirSync(path.join(root,'writer-protocol-one.json'));
   assert.throws(retire);
   assert.equal(fs.readFileSync(seed,'utf8'),'seed');
  }
 });
});

for(const [label,script,budget] of [
 ['Deck',path.join(path.dirname(entry),'fixtures','virtual_target_return_cold_execution','deck-quarantine.mjs'),512],
 ['Return export',path.join(path.dirname(entry),'virtual_return_export_selftest.mjs'),64]
])test(label+' source preflight cannot replace managed execution',()=>{
 const env={...process.env};
 delete env.YMCC_SIM_MANAGED_RUN;
 const check=changes=>spawnSync(process.execPath,[script,'--check-projection'],{
  env:{...env,...changes},encoding:'utf8',timeout:10000,windowsHide:true});
 const standalone=check({});
 assert.equal(standalone.status,0,standalone.stderr);
 const r=JSON.parse(standalone.stdout);
 assert.equal(r.nativeExecuted,false);
 assert.equal(label==='Deck'?r.generatedFiles:r.inputs,8);
 assert(r.projectedBytes>0&&r.projectedBytes<=budget*1024);
 const managed=check({YMCC_SIM_MANAGED_RUN:'1'});
 assert.equal(managed.status,1);
 assert.match(managed.stderr,/Standalone projection only/);
});

test('return export requires explicit isolated workspace mode and a live deadline',()=>{
 const script=path.join(path.dirname(entry),'virtual_return_export_selftest.mjs');
 for(const [args,error] of [
  [['--workspace-msvc'],/Use --workspace-export-replay/],
  [['--workspace-export-replay','--storm'],/Use --workspace-export-replay/],
  [['--workspace-export-replay'],/DEADLINE_EXHAUSTED/]
 ]){
  const r=spawnSync(process.execPath,[script,...args],{encoding:'utf8',windowsHide:true,timeout:5000,
   env:{...process.env,YMCC_SIM_CASE_DEADLINE_EPOCH_MS:'1'}});
  assert.ifError(r.error);
  assert.equal(r.status,1);
  assert.match(r.stderr,error);
 }
});

test('process identity replay refuses bad capture and deadline before creating evidence',async()=>{
 const {withHwinfoFixtureOutput}=await import('../hwinfo_fixture_output.mjs');
 const script=path.join(path.dirname(entry),'virtual_target_return_process_selftest.mjs');
 await withHwinfoFixtureOutput(null,'cold-return',(base,env)=>{
  const out=path.join(base,'out'),capture=path.join(base,'capture');
  const args=['--out',out,'--toolchain',capture];
  const refuse=(argv,expected,limit)=>{
   const clean={...env};
   delete clean.YMCC_SIM_CASE_DEADLINE_EPOCH_MS;
   if(limit)clean.YMCC_SIM_CASE_DEADLINE_EPOCH_MS=limit;
   const r=spawnSync(process.execPath,[script,...argv],{env:clean,encoding:'utf8',timeout:5000,windowsHide:true});
   assert.ifError(r.error);
   assert.equal(r.status,1);
   assert.match(r.stderr,expected);
   assert(!fs.existsSync(out));
  };
  refuse(['--workspace-msvc'],/Use --out/);
  refuse(['--workspace-process-replay','--out',out],/Use --out/);
  refuse(args,/DEADLINE_INVALID/,'bad');
  refuse(args,/DEADLINE_EXHAUSTED/,'1');
  refuse(args,/ENOENT.*build-environment/);
  fs.mkdirSync(capture);
  fs.writeFileSync(path.join(capture,'build-environment.json'),'{}',{flag:'wx'});
  fs.writeFileSync(path.join(capture,'toolchain-manifest.json'),'{"roots":[],"tools":[]}',{flag:'wx'});
  refuse(['--out',path.join(capture,'out'),'--toolchain',capture],/Output must be fresh/);
  assert(!fs.existsSync(path.join(capture,'out')));
 });
});

test('private process replay retains scratch until three exact terminal identities are verified',async()=>{
 const {returnLaunchGate}=await import('../virtual_return_replay.mjs');
 const gate=returnLaunchGate(Infinity,()=>({pid:70,status:1}));
 const terminalRows=['parent','worker','child'].map((role,i)=>({role,pid:80+i,birth100ns:String(100+i),exitCode:i?17:0}));
 const valid={fixturePid:70,terminalRows};
 const start=()=>gate.run('simulation',[],{timeout:500},'process');
 start();
 for(const report of [{}, {...valid,fixturePid:71},{...valid,terminalRows:terminalRows.slice(1)},
   ...[{role:'parent'},{pid:70},{pid:80,birth100ns:'100'},{birth100ns:101},{birth100ns:'0'},{exitCode:0}].map(change=>
    ({...valid,terminalRows:[terminalRows[0],{...terminalRows[1],...change},terminalRows[2]]}))]){
  assert.throws(()=>gate.confirm(report),/RETURN_PROCESS_UNCONFIRMED/);
  assert(gate.retainScratch());
  assert.throws(start,/CHILD_UNCONFIRMED/);
 }
 gate.confirm(valid);
 assert(!gate.retainScratch());
 assert.throws(()=>gate.confirm(valid),/OUT_OF_ORDER/);
});
