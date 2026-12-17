import assert from 'node:assert/strict';
import childProcess,{spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {bootFixtureChildEnvironment,createFixtureCaseScratch,displayOwnerDirectory} from '../boot_modes_fixture/harness.mjs';
import {runPublicationParser} from './monitor_native_publication.mjs';
import {readSettingsResult,replaySettings} from './monitor_settings_replay.mjs';
import {monitorMemoryTemp,monitorReportJson,resolveHwinfoOutput,withBootFixtureOutput,withFreshFixtureOutput,withHwinfoFixtureOutput} from './hwinfo_fixture_output.mjs';
import {openHudReplay} from './monitor_hud_replay.mjs';
import {replayHudArtifact} from './monitor_hud_artifact.mjs';
import {replayLayout} from './monitor_layout_replay.mjs';
import {createHash} from 'node:crypto';
import {withHudModule} from './monitor_hud_module.mjs';
import {pinBaselineBuild,pinMonitorBuild} from './baseline_build_storage.mjs';
import {verifyBootProjection} from './log_snapshot_boot.mjs';

const control={
  variable:'YMCC_PARSER_CONTROL_OUT',name:'parser-control',receipt:'rows.json',recordedRows:true,
  buildSource(){assert.fail('Rejected input reached source generation');},
  verify(){assert.fail('Rejected input reached native verification');},
};
function preserve(t,key){
  const saved=process.env[key];
  delete process.env[key];
  t.after(()=>{if(saved===undefined)delete process.env[key];else process.env[key]=saved;});
}

test('monitor report counts UTF-8 bytes including the optional final newline',()=>{
  const report={label:'监控'};
  const limit=1024*1024;
  report.label+='x'.repeat(limit-Buffer.byteLength(JSON.stringify(report,null,2)));
  const text=monitorReportJson(report);
  assert.equal(Buffer.byteLength(text),limit);
  assert.deepEqual(JSON.parse(text),report);
  assert.throws(()=>monitorReportJson(report,{trailingNewline:true}),/FILE_BYTES/);
  assert.throws(()=>monitorReportJson({label:report.label+'x'}),/FILE_BYTES/);
  assert.throws(()=>monitorReportJson(undefined),/INVALID_REPORT/);
  assert.equal(monitorReportJson({ok:true},{trailingNewline:true}),JSON.stringify({ok:true},null,2)+'\n');
});

test('monitor memory builds tolerate missing Sim but reject redirects and missing managed runs',t=>{
  preserve(t,'YMCC_SIM_MANAGED_RUN');
  const sim=path.resolve('G:/YeManCC-Work/Testing/YMCC/Evidence/Build/Sim');
  const original=fs.lstatSync;
  let redirected=false;
  t.mock.method(fs,'mkdirSync',()=>assert.fail('unexpected scratch creation'));
  t.mock.method(fs,'lstatSync',(file,options)=>{
    if(file!==sim)return original(file,options);
    assert.equal(options?.throwIfNoEntry,false);
    return redirected?{isDirectory:()=>true,isSymbolicLink:()=>true}:undefined;
  });
  assert.equal(monitorMemoryTemp(),sim);
  process.env.YMCC_SIM_MANAGED_RUN=path.join(sim,'Runs','absent-memory-test');
  assert.throws(monitorMemoryTemp,/FIXTURE_STORAGE_INVALID_RUN/);
  delete process.env.YMCC_SIM_MANAGED_RUN;
  redirected=true;
  assert.throws(monitorMemoryTemp,/ordinary directories/);
});

test('boot export projection requires every mode, exact timings and no added fields',()=>{
  const requests=[];
  for(const mode of ['global','xbox','steam','xbox-steam']){
    for(const [outcome,stage] of [['running','steam-startup'],['power-retired','steam-startup'],
      ['already-claimed','claim'],['active-marked','active-boot']]){
      requests.push({bootModeStartup:{schema:1,attempt:1,mode,sourceRevision:859,outcome,stage,
        publication:stage==='steam-startup'?27:null,claim:stage==='claim'?'none':'confirmed',elapsedMs:8,stageMs:2}});
    }
  }
  const cases=requests.map(row=>({bootModeStartup:{...row.bootModeStartup,scope:'current-renderer-last-attempt;not-proof-of-hardware-application'}}));
  const check=(rows,inputs=requests)=>verifyBootProjection(inputs,rows.map(row=>JSON.stringify(row)).join('\r\n'));
  assert.equal(check(cases).passed,16);
  assert.throws(()=>check(cases.slice(1)));
  assert.throws(()=>check([cases[0],...cases.slice(0,-1)]));
  assert.throws(()=>check([...cases].reverse(),[...requests].reverse()));
  for(const patch of [{stageMs:3},{publication:28},{unexpected:'leak'},{scope:'applied'}]){
    const changed=structuredClone(cases);
    Object.assign(changed[0].bootModeStartup,patch);
    assert.throws(()=>check(changed));
  }
});

test('monitor object release verifies both objects before deleting either and retains the linked EXE',t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const first='target.obj',second='monitor_lossless_window_selftest.obj';
  for(const drift of [true,false]){
    const dir=path.join(owned.root,drift?'changed':'original');
    fs.mkdirSync(dir);
    const file=name=>path.join(dir,name);
    for(const name of [first,second,'target.exe'])fs.writeFileSync(file(name),name,{flag:'wx'});
    assert.throws(()=>pinMonitorBuild(dir,'unrelated'),/Unsupported monitor build/);
    const build=pinMonitorBuild(dir,'target');
    if(drift){
      fs.appendFileSync(file(second),'changed');
      assert.throws(()=>build.releaseObject(),/artifact changed/);
      assert(fs.existsSync(file(first))&&fs.existsSync(file(second)));
      assert(!fs.existsSync(file('linked-artifacts.json')));
    }else{
      const removed=build.releaseObject();
      assert(!fs.existsSync(file(first))&&!fs.existsSync(file(second)));
      assert.deepEqual(removed,JSON.parse(fs.readFileSync(file('linked-artifacts.json'),'utf8')).objects);
      assert.deepEqual(removed.map(r=>path.basename(r.path)),[first,second]);
      assert.deepEqual(build.retire(true).removedObjects,removed);
    }
    assert.equal(fs.readFileSync(file('target.exe'),'utf8'),'target.exe');
  }
});

test('settings baseline retires only the unchanged pair after success',t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const pair=label=>{
    const dir=path.join(owned.root,label);
    fs.mkdirSync(dir);
    const obj=path.join(dir,'settings-baseline-native.obj'),exe=path.join(dir,'settings-baseline-native.exe');
    fs.writeFileSync(obj,'object',{flag:'wx'});
    fs.writeFileSync(exe,'program',{flag:'wx'});
    return {obj,exe,build:pinBaselineBuild(dir)};
  };
  for(const keep of [false,true]){
    const {obj,exe,build}=pair('retire-'+keep);
    build.releaseObject();
    assert(!fs.existsSync(obj)&&fs.existsSync(exe));
    const receipt=build.retire(keep);
    assert(!fs.existsSync(obj));
    assert.equal(fs.existsSync(exe),keep);
    assert.equal(receipt.executable.retained,keep);
    assert.equal(receipt.executable.sha256,createHash('sha256').update('program').digest('hex'));
    assert.equal(receipt.removedObject.bytes,6);
  }
  const replaced=pair('replaced');
  fs.renameSync(replaced.exe,replaced.exe+'.prior');
  fs.writeFileSync(replaced.exe,'program',{flag:'wx'});
  assert.throws(()=>replaced.build.releaseObject(),/artifact changed/);
  assert(fs.existsSync(replaced.obj)&&fs.existsSync(replaced.exe));
  const changed=pair('changed');
  fs.writeFileSync(changed.obj,'tamper');
  assert.throws(()=>changed.build.releaseObject(),/artifact changed/);
  assert(fs.existsSync(changed.obj)&&fs.existsSync(changed.exe));
  const linked=pair('linked');
  fs.linkSync(linked.exe,linked.exe+'.alias');
  try{
    assert.throws(()=>linked.build.releaseObject(),/shared output file/);
    assert(fs.existsSync(linked.obj)&&fs.existsSync(linked.exe));
  }finally{fs.unlinkSync(linked.exe+'.alias');}
  const late=pair('late-change');
  late.build.releaseObject();
  fs.writeFileSync(late.exe,'changed');
  assert.throws(()=>late.build.retire(false),/artifact changed/);
  assert.equal(fs.readFileSync(late.exe,'utf8'),'changed');
  const foreign=pair('late-object');
  foreign.build.releaseObject();
  fs.writeFileSync(foreign.obj,'other',{flag:'wx'});
  assert.throws(()=>foreign.build.retire(false),/replacement object/);
  assert(fs.existsSync(foreign.exe));
});

test('settings baseline preparation and execution refuse output outside Sim before compilation',t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const env=bootFixtureChildEnvironment(owned.root);
  delete env.YMCC_BASELINE_KEEP_EXE;
  const preload='--import=data:text/javascript;base64,'+Buffer.from('import fs from "node:fs";fs.mkdirSync=fs.writeFileSync=()=>{throw Error("unexpected write")}').toString('base64');
  for(const entry of ['prepare','selftest']){
    for(const suffix of ['Temp/legacy','Testing/YMCC/Evidence/Build/Sim/Cache/invalid']){
      const result=spawnSync(process.execPath,[preload,'tools/settings_baseline_native_'+entry+'.mjs'],{
        windowsHide:true,timeout:5000,encoding:'utf8',env:{...env,YMCC_BASELINE_EVIDENCE:'G:/YeManCC-Work/'+suffix},
      });
      assert.ifError(result.error);
      assert.equal(result.status,1);
      assert.match(result.stderr,/Error: FIXTURE_STORAGE_OUTPUT_ESCAPE/);
    }
  }
});

test('HUD module storage preserves exact bytes only on request and protects prior reports',async t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const source=Buffer.from('export const check=()=>42;');
  const sha256=createHash('sha256').update(source).digest('hex');
  const name='host-under-test.mjs',report='HOST-STARTUP-SELFTEST.json';
  const run=async ({loadModule,emitArtifact})=>{
    const m=await loadModule(source);
    assert.equal(m.check(),42);
    emitArtifact(report,'{"ok":true}');
  };
  const original=process.argv;
  try{
    process.argv=original.slice(0,2);
    await withHudModule('host',undefined,run);
    assert.deepEqual(fs.readdirSync(owned.root),[]);
    await assert.rejects(withHudModule('host','G:/YeManCC-Work/Temp/old',run),/OUTPUT_ESCAPE/);
    const compact=path.join(owned.root,'compact');
    await withHudModule('host',compact,run);
    const receipt=dir=>JSON.parse(fs.readFileSync(path.join(dir,'host-bundle.json'),'utf8'));
    assert.deepEqual(receipt(compact),{name,bytes:source.length,sha256,retained:false});
    assert(!fs.existsSync(path.join(compact,name)));
    await assert.rejects(withHudModule('host',compact,run),/already exists/);
    assert.equal(fs.readFileSync(path.join(compact,report),'utf8'),'{"ok":true}');
    const oversized=path.join(owned.root,'oversized');
    await assert.rejects(withHudModule('host',oversized,({emitArtifact})=>emitArtifact(report,'x'.repeat(1024*1024+1))),/FILE_BYTES/);
    assert.deepEqual(fs.readdirSync(oversized),[]);
    process.argv.push('--keep-bundle');
    await assert.rejects(withHudModule('host',undefined,run),/explicit HUD output/);
    const kept=path.join(owned.root,'kept');
    await withHudModule('host',kept,run);
    assert.deepEqual(receipt(kept),{name,bytes:source.length,sha256,retained:true});
    assert.deepEqual(fs.readFileSync(path.join(kept,name)),source);
  }finally{process.argv=original;}
});

test('HUD audit rejects a changed authority before starting the compiler',t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const dir=path.join(owned.root,'host'),config=path.join(dir,'config.json');
  fs.mkdirSync(dir);
  const authoritySha256=createHash('sha256').update('{}').digest('hex');
  fs.writeFileSync(path.join(owned.root,'tools.before.json'),'{"changed":true}',{flag:'wx'});
  fs.writeFileSync(config,JSON.stringify({authoritySha256,traceFile:path.join(dir,'runtime.json')}),{flag:'wx'});
  const child=spawnSync(process.execPath,['tools/ymcc_sim/global/monitor-owned-close-consumer/runtime.mjs'],{
    windowsHide:true,timeout:5000,encoding:'utf8',
    env:{...bootFixtureChildEnvironment(owned.root),YMCC_MONITOR_CLOSE_CONFIG:config},
  });
  assert.ifError(child.error);
  assert.equal(child.status,1);
  assert.match(child.stderr,/Error: HUD_TOOL_AUTHORITY_CHANGED/);
  assert.deepEqual(fs.readdirSync(dir),['config.json']);
});

test('parser rejects unbounded or malformed archive rows before compilation',t=>{
  preserve(t,control.variable);
  preserve(t,'YMCC_MONITOR_MACHINE_ROWS');
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  t.mock.method(childProcess,'spawnSync',()=>assert.fail('Invalid input requested storage or compilation'));
  const valid={name:'CPU',unit:'W',value:12,sensorIndex:1};
  const input=[
    ['oversized',' '.repeat(1024*1024+1),/exceeds 1 MiB/],
    ['empty',JSON.stringify({rows:[]}),/unavailable or out of bounds/],
    ['too-many',JSON.stringify({rows:Array(4097).fill(valid)}),/unavailable or out of bounds/],
    ...Object.entries({name:'x'.repeat(256),unit:'x'.repeat(16),sensorIndex:32,value:'unknown'})
      .map(([field,value])=>[field,JSON.stringify({rows:[{...valid,[field]:value}]}),/row invalid/]),
  ];
  for(const [name,text,error] of input){
    const file=path.join(owned.root,name+'.json');
    fs.writeFileSync(file,text,{flag:'wx'});
    process.env.YMCC_MONITOR_MACHINE_ROWS=file;
    assert.throws(()=>runPublicationParser(control),error);
    assert.equal(fs.readFileSync(file,'utf8'),text);
  }
});

test('parser rejects conflicting destinations and never replaces an existing receipt',t=>{
  preserve(t,control.variable);
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  process.env[control.variable]='G:/YeManCC-Work/Build/Tasks/old-parser';
  assert.throws(()=>runPublicationParser(control),/FIXTURE_STORAGE_OUTPUT_ESCAPE/);
  process.env[control.variable]=owned.root;
  const file=path.join(owned.root,control.receipt);
  fs.writeFileSync(file,'preserve',{flag:'wx'});
  assert.throws(()=>runPublicationParser({...control,report:'../outer.json'}),/Invalid or duplicate/);
  assert.throws(()=>runPublicationParser({...control,report:'ROWS.JSON'}),/Invalid or duplicate/);
  assert.throws(()=>runPublicationParser(control),/Report already exists/);
  assert.deepEqual(fs.readdirSync(owned.root),[control.receipt]);
  assert.equal(fs.readFileSync(file,'utf8'),'preserve');
});

test('parser returns scratch and does not hide the original error when log publication fails',t=>{
  preserve(t,control.variable);
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  process.env[control.variable]=owned.root;
  const failure=Error('controlled generation failure');
  const logFile='parser.log',log=path.join(owned.root,logFile);
  const fail={...control,recordedRows:false,logFile,buildSource(){
    fs.writeFileSync(log,'preserve',{flag:'wx'});
    throw failure;
  }};
  assert.throws(()=>runPublicationParser(fail),error=>error instanceof AggregateError&&
    error.cause===failure&&error.errors[1]?.code==='EEXIST');
  assert.deepEqual(fs.readdirSync(owned.root),[logFile]);
  assert.equal(fs.readFileSync(log,'utf8'),'preserve');
});

test('oversized parser diagnostics keep a labelled, bounded tail and return compiler scratch',t=>{
  preserve(t,control.variable);
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  process.env[control.variable]=owned.root;
  const logFile='large.log';
  const failure=Error('x'.repeat(1024*1024)+'last diagnostic');
  assert.throws(()=>runPublicationParser({...control,recordedRows:false,logFile,
    buildSource(){throw failure;}}),error=>error===failure);
  assert.deepEqual(fs.readdirSync(owned.root),[logFile]);
  const bytes=fs.readFileSync(path.join(owned.root,logFile));
  assert.equal(bytes.length,1024*1024);
  assert(bytes.toString().startsWith('[log truncated:'));
  assert(bytes.toString().endsWith('last diagnostic\n'));
});

test('settings reject missing archives, unsupported selectors and duplicate sweeps before writes',t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const output=path.join(owned.root,'reports');
  const env={...bootFixtureChildEnvironment(owned.root),YMCC_HWINFO_BUFFER_OUT:output,
    YMCC_HWINFO_PROJECTION_OUT:output,YMCC_HWINFO_BUFFER_BEFORE:path.join(owned.root,'missing.h')};
  for(const [entry,args,expected] of [
    ['buffer',[],/Historical HWiNFO input is missing/],
    ['projection',['--unknown'],/Unknown or duplicate/],
    ['projection',Array(2).fill('--fixture-policy-final-readback'),/Unknown or duplicate/],
    ['projection',['--fixture-policy-write-boundaries','--fixture-policy-receipt-boundaries'],/already included/],
  ]){
    const result=spawnSync(process.execPath,['tools/monitor_hwinfo_settings_'+entry+'_selftest.mjs',...args],
      {env,encoding:'utf8',windowsHide:true,timeout:5000});
    assert.ifError(result.error);
    assert.equal(result.status,1);
    assert.match(result.stderr,expected);
    assert.deepEqual(fs.readdirSync(owned.root),[]);
  }
});

test('settings refuse stale outputs and record a bounded failure without overwriting',t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const explicit=path.join(owned.root,'new');
  const fail={name:'controlled',inputs:[],explicit,source(){throw Error('x'.repeat(10000)+'end');}};
  assert.throws(()=>replaySettings({...fail,explicit:'G:/YeManCC-Work/Build/Tasks/stale'}),/FIXTURE_STORAGE_OUTPUT_ESCAPE/);
  assert.throws(()=>replaySettings(fail),/end$/);
  const file=path.join(explicit,'FAILURE.json');
  const saved=readSettingsResult(file);
  assert.equal(saved.reason.length,4096);
  assert(saved.reason.endsWith('end'));
  assert.throws(()=>replaySettings(fail),/receipt already exists/);
  assert.deepEqual(readSettingsResult(file),saved);
  assert.deepEqual(fs.readdirSync(explicit),['FAILURE.json']);
  const existing=path.join(owned.root,'RESULT.json');
  fs.writeFileSync(existing,' '.repeat(1024*1024+1),{flag:'wx'});
  assert.throws(()=>readSettingsResult(existing),/exceeds 1 MiB/);
  assert.throws(()=>replaySettings({...fail,explicit:owned.root}),/receipt already exists/);
  assert.equal(fs.statSync(existing).size,1024*1024+1);
});

test('settings do not publish failure receipts to a replaced directory',t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const explicit=path.join(owned.root,'new');
  const failure=Error('controlled replacement');
  assert.throws(()=>replaySettings({name:'controlled',inputs:[],explicit,source(){
    const original=displayOwnerDirectory(explicit);
    const saved=displayOwnerDirectory(path.join(owned.root,'original'));
    assert.equal(path.dirname(original),owned.root);
    assert.equal(path.dirname(saved),owned.root);
    fs.renameSync(original,saved);
    fs.mkdirSync(original);
    throw failure;
  }}),error=>error instanceof AggregateError&&error.cause===error.errors[0]&&
    error.cause.cause===failure&&/replaced settings output/.test(error.cause.errors[1].message)&&
    /refuses replaced output/.test(error.errors[1].message));
  assert.deepEqual(fs.readdirSync(explicit),[]);
});

const storage=path.resolve('G:/YeManCC-Work/Testing/YMCC/Evidence/Build/Sim');
test('layout replay refuses oversized HTML, stale outputs and unowned artifacts before browser launch',async t=>{
  const variable='YMCC_LAYOUT_CONTROL_OUT';
  preserve(t,variable);
  const saved=process.argv;
  process.argv=saved.slice(0,2);
  t.after(()=>{process.argv=saved;});
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const options={variable,name:'layout-control',html:'<body>test</body>',receipt:'RESULT.json'};
  const reject=()=>assert.fail('Invalid output reached the browser');
  await assert.rejects(replayLayout({...options,html:'x'.repeat(8*1024*1024+1)},reject),/exceeds 8 MiB/);
  await assert.rejects(replayLayout({...options,folder:'../other'},reject),/Invalid layout output/);
  process.argv.push('--keep-artifacts');
  await assert.rejects(replayLayout(options,reject),/only with an explicit/);
  process.env[variable]='G:/YeManCC-Work/Build/Tasks/old-layout';
  await assert.rejects(replayLayout(options,reject),/FIXTURE_STORAGE_OUTPUT_ESCAPE/);
  process.env[variable]=owned.root;
  const original=path.join(owned.root,'RESULT.json');
  fs.writeFileSync(original,'preserve',{flag:'wx'});
  await assert.rejects(replayLayout(options,reject),/fresh output directory/);
  assert.deepEqual(fs.readdirSync(owned.root),['RESULT.json']);
  assert.equal(fs.readFileSync(original,'utf8'),'preserve');
});
test('HUD build retains only served assets, rejects stale evidence, and returns temporary builds after failure',async t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  let builds=0, web, fail=false;
  t.mock.method(childProcess,'spawnSync',(exe,args,options)=>{
    if(exe!==process.execPath)return spawnSync(exe,args,options);
    builds++;
    assert.equal(args[1],'build');
    web=displayOwnerDirectory(args[args.indexOf('--outDir')+1]);
    assert.equal(path.dirname(web),options.env.TEMP);
    assert.equal(path.dirname(path.dirname(path.dirname(web))),owned.root);
    fs.mkdirSync(web);
    fs.mkdirSync(path.join(web,'assets'));
    fs.writeFileSync(path.join(web,'hud-output.html'),'page',{flag:'wx'});
    fs.writeFileSync(path.join(web,'assets/main.js'),'code',{flag:'wx'});
    fs.writeFileSync(path.join(web,'unused.bin'),'not requested',{flag:'wx'});
    return {status:fail?1:0,stdout:'',stderr:fail?'controlled build failure':''};
  });
  const read=({read,entry,checks})=>{
    assert.equal(read(entry).toString(),'page');
    assert.equal(read('assets/main.js').toString(),'code');
    assert.equal(read('assets/main.js').toString(),'code');
    assert.throws(()=>read('../other.js'),/Unexpected HUD asset/);
    checks.push('loaded');
  };
  const output=name=>path.join(owned.root,name);
  const record=name=>JSON.parse(fs.readFileSync(path.join(output(name),'HUD-OUTPUT-ARTIFACT.json')));
  const first=await replayHudArtifact('--build',output('built'),read);
  assert.equal(first.retainedBytes,8);
  assert(!fs.existsSync(web));
  const saved=record('built');
  assert.equal(saved.storage.buildUsage.files,3);
  assert.equal(saved.storage.buildUsage.bytes,21);
  assert(!fs.existsSync(path.join(saved.dist,'unused.bin')));
  await assert.rejects(replayHudArtifact('--build',output('built'),read),/already exists/);
  assert.equal(builds,1);
  assert.deepEqual(record('built'),saved);
  assert.throws(()=>replayHudArtifact(saved.dist,path.join(saved.dist,'output'),read),/must not modify/);
  await replayHudArtifact(saved.dist,output('replay'),read);
  assert.equal(record('replay').storage.retainedBytes,0);
  assert.deepEqual(record('replay').artifactHashes,saved.artifactHashes);
  await assert.rejects(replayHudArtifact('--build',output('drift'),context=>{
    read(context);
    fs.appendFileSync(path.join(web,'assets/main.js'),'changed');
  }),/Changed HUD build resource/);
  assert(!record('drift').ok);
  assert(!fs.existsSync(web));
  await assert.rejects(replayHudArtifact('--build',output('oversize'),({read})=>{
    fs.truncateSync(path.join(web,'assets/main.js'),8*1024*1024+1);
    read('assets/main.js');
  }),/asset budget exceeded/);
  assert(!record('oversize').ok);
  assert.deepEqual(fs.readdirSync(output('oversize')),['HUD-OUTPUT-ARTIFACT.json']);
  fail=true;
  await assert.rejects(replayHudArtifact('--build',output('failed'),()=>assert.fail()),/controlled build failure/);
  assert(!record('failed').ok);
  assert.deepEqual(fs.readdirSync(output('failed')),['HUD-OUTPUT-ARTIFACT.json']);
});
test('HUD replay keeps the archive read-only, checks for input changes and does not replace a report',t=>{
  const variable='YMCC_CONTROL_HUD_OUT',input='YMCC_CONTROL_HUD_INPUT';
  preserve(t,variable);
  preserve(t,input);
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const archive=path.join(owned.root,'archive.json'),dir=path.join(owned.root,'proof');
  const open=()=>openHudReplay(variable,'frames.json','result.json');
  fs.writeFileSync(archive,'[1]',{flag:'wx'});
  process.env[input]=archive;
  open().write({ok:true});
  assert.deepEqual(fs.readdirSync(owned.root),['archive.json']);
  process.env[variable]=dir;
  const pending=open();
  fs.writeFileSync(archive,'[2]');
  assert.throws(()=>pending.write({ok:true}),/input changed/);
  assert(!fs.existsSync(path.join(dir,'result.json')));
  const current=open();
  assert.deepEqual(current.data,[2]);
  current.write({ok:true});
  assert.throws(open,/requires a fresh receipt/);
  const result=JSON.parse(fs.readFileSync(path.join(dir,'result.json')));
  assert.equal(result.input.bytes,3);
  assert.equal(result.input.name,'archive.json');
  assert.equal(fs.readFileSync(archive,'utf8'),'[2]');
});
test('shared monitor output refuses old roots, area roots and managed escapes',t=>{
  preserve(t,'YMCC_SIM_MANAGED_RUN');
  for(const dir of ['G:/YeManCC-Work/Build/Tasks/old','G:/YeManCC-Work/Temp/old',
    storage,...['Runs','Temp','Cache/sample','Runs-other/test'].map(file=>path.join(storage,file))]){
    assert.throws(()=>resolveHwinfoOutput(dir),/FIXTURE_STORAGE_OUTPUT_ESCAPE/);
  }
  const owned=createFixtureCaseScratch(path.join(storage,'Runs'));
  t.after(()=>owned.remove());
  process.env.YMCC_SIM_MANAGED_RUN=owned.root;
  t.mock.method(childProcess,'spawnSync',()=>assert.fail('Managed output queried admission twice'));
  assert.throws(()=>resolveHwinfoOutput(path.join(storage,'Temp','other')),/OUTPUT_ESCAPE/);
  assert.throws(()=>resolveHwinfoOutput(path.join(storage,'Runs','other')),/OUTPUT_ESCAPE/);
  const dir=path.join(owned.root,'result');
  assert.equal(withHwinfoFixtureOutput(dir,'owned',out=>path.resolve(out)),dir);
});

if(!process.env.YMCC_SIM_MANAGED_RUN)test('boot output checks capacity before mkdir and restores temp on every exit',async t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const target=path.join(owned.root,'attempt');
  const keys=['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'];
  const previous=keys.map(key=>process.env[key]);
  const status={policy:{root:storage,runBytes:4,runEntries:3,minimumFreeBytes:1},
    canReserveRun:false,blockedBy:'TOTAL_BYTES',writerMutex:'absent',standaloneWriter:'present'};
  t.mock.method(childProcess,'spawnSync',()=>({status:0,stdout:JSON.stringify(status)}));
  const run=action=>withBootFixtureOutput(['--out-dir',target],action);
  assert.throws(()=>run(()=>assert.fail()),/RESERVATION_DENIED: TOTAL_BYTES/);
  assert(!fs.existsSync(target));
  status.canReserveRun=true;
  const failure=Error('controlled boot failure');
  await assert.rejects(run(async out=>{
    await Promise.resolve();
    assert.equal(out,target);
    for(const name of keys)assert.equal(process.env[name],target);
    fs.writeFileSync(path.join(out,'prior'),'1234',{flag:'wx'});
    throw failure;
  }),e=>e===failure);
  assert.deepEqual(keys.map(key=>process.env[key]),previous);
  await assert.rejects(run(async out=>{
    await Promise.resolve();
    fs.writeFileSync(path.join(out,'extra'),'5',{flag:'wx'});
  }),/RUN_BYTES/);
  assert.deepEqual(keys.map(key=>process.env[key]),previous);
  assert.equal(fs.readFileSync(path.join(target,'prior'),'utf8'),'1234');
  assert(!fs.existsSync(path.join(storage,'.monitor-writer.lock')));
});
if(!process.env.YMCC_SIM_MANAGED_RUN)test('boot CLI writers refuse a competing writer before building or creating evidence',async t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const env=bootFixtureChildEnvironment(owned.root);
  env.SELENIUM_REMOTE_URL='blocked-for-fixture-test';
  await withBootFixtureOutput([path.join(owned.root,'first')],async()=>{
    await Promise.resolve();
    for(const [entry,flags] of [
      ['boot_modes',['--case','global mouse defaults to automatic YMCC and explicit scene overrides remain independent']],
      ['boot_modes_browser',['--editor-memory-only']],
      ['boot_modes_file_ui',['--owned-native-reuse']],
      ['boot_mode_startup',[]],
      ['gyro_steam_boot_modes',[]],
      ['input_startup_policy_browser',[]],
    ]){
      const out=path.join(owned.root,entry);
      const result=spawnSync(process.execPath,['tools/'+entry+'_selftest.mjs','--out-dir',out,...flags],
        {env,encoding:'utf8',windowsHide:true,timeout:10000});
      assert.ifError(result.error);
      assert.equal(result.status,1);
      assert.match(result.stderr,/Error: FIXTURE_STORAGE_BUSY: standalone/);
      assert(!fs.existsSync(out));
    }
  });
  assert(!fs.existsSync(path.join(storage,'.monitor-writer.lock')));
});

test('Steam-only scratch is temporary and explicit evidence stays separate',async t=>{
  preserve(t,'YMCC_SIM_MANAGED_RUN');
  const {syncBuiltinESMExports}=await import('node:module');
  const previous=process.argv, exitCode=process.exitCode, cwd=process.cwd();
  const owned=createFixtureCaseScratch();
  t.after(owned.remove);
  const explicit=path.join(owned.root,'explicit');
  const invoked=[];
  let profile;
  const stub=t.mock.method(childProcess,'spawnSync',(cmd,args,options)=>{
    if(cmd.endsWith('pwsh.exe')){
      profile=args.at(-1).match(/-ScratchProfile ([a-z-]+)/)[1];
      return {status:0,stdout:JSON.stringify({writerMutex:'absent',standaloneWriter:'present',
        policy:{root:storage,runBytes:1024,runEntries:10,minimumFreeBytes:1},canReserveRun:true})};
    }
    assert.equal(cmd,'fixture-python');
    assert.equal(args[0],'-B');
    assert.equal(path.basename(args[1]),'sleep_steam_only_selftest.py');
    const target=args.at(-1);
    assert.equal(args.at(-2),'--output');
    assert.equal(options.env.YMCC_RESIDENCY_RESERVED_OUTPUT,target);
    assert.equal(options.env.YMCC_STEAM_ONLY_SCRATCH,profile==='native-scratch'?target:'');
    assert(Number.isInteger(options.stdio[0]));
    fs.writeFileSync(path.join(target,'marker'),'control',{flag:'wx'});
    invoked.push({profile,target});
    return {status:0};
  });
  const invoke=(mode,out,...args)=>{
    process.argv=[process.execPath,'standalone.mjs','sleep_steam_only_selftest.py',mode,out,'fixture-python',...args];
    return import('./sleep_residency/standalone.mjs?control='+mode+args.length);
  };
  try{
    syncBuiltinESMExports();
    await assert.rejects(invoke('scratch','-','--prepare-only'),/INVALID_SLEEP_ENTRY/);
    await invoke('scratch','-');
    assert.equal(invoked[0].profile,'native-scratch');
    assert(!fs.existsSync(invoked[0].target));
    await invoke('fresh',explicit,'--output',explicit);
    assert.deepEqual(invoked[1],{profile:'standalone-output',target:explicit});
    assert.equal(fs.readFileSync(path.join(explicit,'marker'),'utf8'),'control');
    assert.equal(invoked.length,2);
  }finally{
    stub.mock.restore();syncBuiltinESMExports();
    process.argv=previous;process.exitCode=exitCode;process.chdir(cwd);
  }
});
test('calibration scratch bounds startup failure, changed owner and output overflow',async t=>{
  preserve(t,'YMCC_SIM_MANAGED_RUN');
  const {withCalibrationRun,reclaimOwnedFixtureScratch}=await import('./hc_reviewed_calibration/toolchain.mjs');
  const workspace=path.resolve('../../..');
  const status={policy:{root:storage,runBytes:4,runEntries:3,minimumFreeBytes:1},
    canReserveRun:false,blockedBy:'TOTAL_ENTRIES',writerMutex:'absent',standaloneWriter:'present'};
  t.mock.method(childProcess,'spawnSync',(_exe,args)=>{
    assert.match(args.at(-1),/-ScratchProfile native-scratch /);
    return {status:0,stdout:JSON.stringify(status)};
  });
  const run=fn=>withCalibrationRun(workspace,true,fn);
  const vars=['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR','DOTNET_CLI_HOME','NUGET_PACKAGES','NUGET_HTTP_CACHE_PATH'];
  const previous=vars.map(key=>process.env[key]);
  await assert.rejects(run(()=>assert.fail()),/RESERVATION_DENIED/);
  status.canReserveRun=true;
  let dir;
  await assert.rejects(run(out=>{
    dir=out;
    assert.equal(path.dirname(out),path.join(storage,'Temp'));
    for(const key of vars)assert.equal(process.env[key],key.startsWith('NUGET_')?path.join(dir,key):dir);
    throw Error('injected setup failure');
  }),/injected setup failure/);
  assert.deepEqual(vars.map(key=>process.env[key]),previous);
  await run(async out=>{
    await Promise.resolve();
    assert.equal(process.env.TEMP,out);
  });
  assert.deepEqual(vars.map(key=>process.env[key]),previous);
  assert(!fs.existsSync(dir));
  await assert.rejects(run(out=>{
    dir=out;
    fs.writeFileSync(path.join(out,'size'),'12345');
  }),/FIXTURE_STORAGE_RUN_BYTES/);
  assert(!fs.existsSync(dir));
  await run((out,retire)=>{
    const original=fs.lstatSync(out,{bigint:true});
    const moved=out+'-moved';
    assert(!fs.existsSync(moved));
    fs.renameSync(out,moved);
    try{
      fs.mkdirSync(out);
      const replacement=fs.lstatSync(out,{bigint:true});
      try{
        const marker=path.join(out,'marker');
        fs.writeFileSync(marker,'test');
        assert.throws(retire,/replaced calibration scratch/);
        assert.equal(fs.readFileSync(marker,'utf8'),'test');
      }finally{reclaimOwnedFixtureScratch(workspace,out,replacement);}
    }finally{reclaimOwnedFixtureScratch(workspace,moved,original);}
  });
  assert(!fs.existsSync(path.join(storage,'.monitor-writer.lock')));
});

test('standalone scratch checks capacity and shares only a live writer reservation',async t=>{
  preserve(t,'YMCC_SIM_MANAGED_RUN');
  const {withStandaloneWriter}=await import('./hwinfo_fixture_output.mjs');
  const status={policy:{root:storage,runBytes:4096,runEntries:8,minimumFreeBytes:1},
    canReserveRun:false,blockedBy:'TOTAL_ENTRIES',writerMutex:'absent',standaloneWriter:'present'};
  let queries=0,attempts=0;
  t.mock.method(childProcess,'spawnSync',()=>{
    queries++;
    return {status:0,stdout:JSON.stringify(status)};
  });
  t.mock.method(fs,'mkdtempSync',()=>{
    attempts++;
    throw Error('scratch creation reached');
  });
  const scratch=()=>withHwinfoFixtureOutput(null,'capacity-check',()=>assert.fail());
  const query=childProcess.spawnSync;
  for(const prefix of ['sleep-api','session-cleanup','snapshot-envelope']){
    assert.throws(()=>withHwinfoFixtureOutput(null,prefix,()=>assert.fail()),/RESERVATION_DENIED: TOTAL_ENTRIES/);
    assert.match(query.mock.calls.at(-1).arguments[1].at(-1),/-ScratchProfile monitor-native /);
  }
  assert.equal(queries,3);
  queries=0;
  assert.throws(scratch,/RESERVATION_DENIED: TOTAL_ENTRIES/);
  assert.equal(attempts,0);
  status.canReserveRun=true;
  let resume,later;
  await withStandaloneWriter(async()=>{
    await Promise.resolve();
    assert.throws(scratch,/scratch creation reached/);
    assert.equal(queries,2);
    later=new Promise(resolve=>{resume=resolve;}).then(scratch);
  });
  status.canReserveRun=false;
  resume();
  await assert.rejects(later,/RESERVATION_DENIED: TOTAL_ENTRIES/);
  assert.equal(queries,3);
  assert.equal(attempts,1);
});

test('standalone storage refuses unavailable space before creating reports and checks async output',async t=>{
  preserve(t,'YMCC_SIM_MANAGED_RUN');
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const dir=path.join(owned.root,'reports');
  const status={policy:{root:storage,runBytes:4,runEntries:3,minimumFreeBytes:1},canReserveRun:false,blockedBy:'TOTAL_ENTRIES',
    writerMutex:'absent',standaloneWriter:'present'};
  t.mock.method(childProcess,'spawnSync',()=>({status:0,stdout:JSON.stringify(status)}));
  const output=run=>withHwinfoFixtureOutput(dir,'control',run);
  const fresh=path.join(owned.root,'sleep','selected');
  assert.throws(()=>withFreshFixtureOutput(fresh,()=>assert.fail()),/RESERVATION_DENIED: TOTAL_ENTRIES/);
  assert(!fs.existsSync(path.dirname(fresh)));
  assert.throws(()=>output(()=>assert.fail()),/RESERVATION_DENIED: TOTAL_ENTRIES/);
  assert(!fs.existsSync(dir));
  status.canReserveRun=true;
  status.writerMutex='unknown';
  assert.throws(()=>output(()=>assert.fail()),/FIXTURE_STORAGE_BUSY/);
  status.writerMutex='absent';
  status.standaloneWriter='absent';
  assert.throws(()=>output(()=>assert.fail()),/WRITER_NOT_VISIBLE/);
  status.standaloneWriter='present';
  assert(!fs.existsSync(dir));
  await assert.rejects(withFreshFixtureOutput(fresh,async (target,env)=>{
    assert.equal(path.relative(target,fresh),'');
    for(const key of ['TEMP','TMP','TMPDIR'])assert.equal(env[key],fresh);
    fs.writeFileSync(path.join(target,'report'),'12345',{flag:'wx'});
  }),/RUN_BYTES/);
  assert.throws(()=>withFreshFixtureOutput(fresh,()=>assert.fail()),/EEXIST/);
  assert.equal(fs.readFileSync(path.join(fresh,'report'),'utf8'),'12345');
  const file=path.join(dir,'nested','test');
  await output(async out=>{
    await Promise.resolve();
    fs.mkdirSync(path.join(out,'nested'));
    fs.writeFileSync(file,'1234',{flag:'wx'});
  });
  await assert.rejects(output(async()=>{await Promise.resolve();fs.appendFileSync(file,'5');}),/RUN_BYTES/);
  assert.throws(()=>output(()=>assert.fail()),/RUN_BYTES/);
  assert.equal(fs.readFileSync(file,'utf8'),'12345');
  status.policy.runBytes=6;
  assert.throws(()=>output(()=>fs.mkdirSync(path.join(dir,'extra'))),/RUN_ENTRIES/);
  status.policy.runEntries=5;
  t.mock.method(fs,'statfsSync',()=>({bsize:4096n,bavail:0n}));
  assert.throws(()=>output(()=>{}),/FREE_SPACE/);
});

if(!process.env.YMCC_SIM_MANAGED_RUN)test('standalone writer excludes a second writer and managed admission through asynchronous failure',async t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const env=bootFixtureChildEnvironment(owned.root);
  env.PSModuleAnalysisCachePath='NUL';
  env.POWERSHELL_TELEMETRY_OPTOUT='1';
  const lock=path.join(storage,'.monitor-writer.lock');
  const second=path.join(owned.root,'other');
  const failure=Error('controlled rejected replay');
  const attempt=withHwinfoFixtureOutput(owned.root,'first',async()=>{
    await Promise.resolve();
    assert.throws(()=>withHwinfoFixtureOutput(second,'second',()=>assert.fail()),/FIXTURE_STORAGE_BUSY/);
    assert(!fs.existsSync(second));
    const probe=spawnSync('pwsh.exe',['-NoProfile','-NonInteractive','-Command',String.raw`
      $ErrorActionPreference='Stop'
      . ./tools/ymcc_sim/optimization/fixture-storage.ps1
      $status=Get-FixtureStorageStatus -Details
      if($status.standaloneWriter -ne 'present'){throw 'standalone writer was invisible'}
      $out=Join-Path $status.policy.root ('Runs\lock-probe-'+[guid]::NewGuid().ToString('N'))
      try{Invoke-FixtureStorageRun $out {throw 'unexpected managed admission'}}
      catch{if($_.Exception.Message -notlike 'FIXTURE_STORAGE_BUSY: standalone*'){throw}}
      if(Test-Path -LiteralPath $out){throw 'busy writer created output'}
    `],{env,windowsHide:true,encoding:'utf8',timeout:15000});
    assert.equal(probe.status,0,probe.error?.message??probe.stderr);
    assert(fs.existsSync(lock));
    throw failure;
  });
  await assert.rejects(attempt,error=>error===failure);
  assert(!fs.existsSync(lock));
  assert.deepEqual(fs.readdirSync(owned.root),[]);
});

if(!process.env.YMCC_SIM_MANAGED_RUN)test('managed writer blocks standalone output before creation and abrupt exit releases the pinned runtime lock',t=>{
  const owned=createFixtureCaseScratch();
  t.after(()=>owned.remove());
  const env=bootFixtureChildEnvironment(owned.root);
  env.PSModuleAnalysisCachePath='NUL';
  env.POWERSHELL_TELEMETRY_OPTOUT='1';
  env.YMCC_TEST_NODE=process.execPath;
  const lock=path.join(storage,'.monitor-writer.lock');
  const options={env,encoding:'utf8',windowsHide:true,timeout:25000};
  const entry="import {withHwinfoFixtureOutput as write} from './tools/fixtures/hwinfo_fixture_output.mjs';";
  env.YMCC_TEST_MONITOR_SCRIPT=entry+`
    import assert from 'node:assert/strict';
    assert.throws(()=>write(process.env.TEMP+'/unwanted','second',()=>assert.fail()),
      /FIXTURE_STORAGE_BUSY: managed writer/);
  `;
  const probe=spawnSync('pwsh.exe',['-NoProfile','-NonInteractive','-Command',`
    $ErrorActionPreference='Stop'
    . ./tools/ymcc_sim/optimization/fixture-storage.ps1
    $out=Join-Path (Get-FixtureStoragePolicy).root ('Runs/lock-probe-'+[guid]::NewGuid().ToString('N'))
    # Exercise the real managed mutex in a plan-sized empty run.
    Invoke-FixtureStorageRun $out -PlanOnly -Action {
      & $env:YMCC_TEST_NODE --input-type=module -e $env:YMCC_TEST_MONITOR_SCRIPT
      if($LASTEXITCODE -ne 0){throw 'missing standalone denial'}
    }
    if(Test-Path -LiteralPath $out){throw 'empty managed probe not returned'}
  `],options);
  assert.equal(probe.status,0,probe.error?.message??probe.stderr);
  assert(!fs.existsSync(lock));
  assert.deepEqual(fs.readdirSync(owned.root),[]);
  if(process.version==='v22.14.0'&&process.versions.uv==='1.49.2'){
    const abrupt=spawnSync(process.execPath,['--input-type=module','-e',entry+
      "write(process.env.TEMP,'abrupt',()=>process.exit(83));"],options);
    assert.equal(abrupt.status,83,abrupt.error?.message??abrupt.stderr);
    assert(!fs.existsSync(lock));
    assert.equal(withHwinfoFixtureOutput(owned.root,'successor',()=>42),42);
    assert(!fs.existsSync(lock));
  }
});
