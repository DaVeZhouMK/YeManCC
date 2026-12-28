// Production RTSS profile runner, helper and IPC against one owned mock SDK.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {bootFixtureChildEnvironment,displayOwnerDirectory} from './boot_modes_fixture/harness.mjs';
import {withHwinfoFixtureOutput,withFreshFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
const args=process.argv.slice(2),options=new Map();
const ephemeral=args[0]==='--ephemeral';
if(ephemeral)args.shift();
const verifyReader=args[0]==='--verify-reader';
if(verifyReader)args.shift();
for(let i=0;i<args.length;i+=2){
  assert(['--out','--sdk-root','--baseline-dir'].includes(args[i])&&args[i+1]&&!options.has(args[i]));
  options.set(args[i],displayOwnerDirectory(args[i+1]));
}
const explicitOut=options.get('--out'),sdk=options.get('--sdk-root'),before=options.get('--baseline-dir');
assert(sdk&&ephemeral!==Boolean(explicitOut),'Pass --sdk-root and either --out or leading --ephemeral');
assert(!verifyReader||!before,'Reader verification requires current exports');
const mainFile=before?path.join(before,'before-main.cpp'):'native/main.cpp';
const clientFile=before?path.join(before,'before-client.h'):'native/rtss_client.h';
const helper=before?path.join(before,'before-helper.cpp'):'native/rtss/profile_helper.cpp';
// Hash the actual extraction bytes, not a later read of a changing worktree.
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const extracted=new Map();
const read=file=>{
  const bytes=fs.readFileSync(file);
  extracted.set(file,digest(bytes));
  return bytes.toString('utf8').replaceAll('\r\n','\n');
};
const main=read(mainFile),client=read(clientFile);
const part=(s,start,end,include=0)=>{const a=s.indexOf(start),b=s.indexOf(end,a+start.length);assert(a>=0&&b>a,start);return s.slice(a,b+include);};
const fixture=read('tools/fixtures/rtss_profile_power.cpp.in');
// Extract the reload owner only. The legacy bridge may have its own #ifdef.
const clientEnd=client.includes('#ifdef YMCC_RTSS_LEGACY_BRIDGE_FIXTURE\nstruct RtssBridgeSearch')
  ? '#ifdef YMCC_RTSS_LEGACY_BRIDGE_FIXTURE\nstruct RtssBridgeSearch' : 'struct RtssBridgeSearch';
const source='#define FIXTURE_SCOPED '+Number(!before)+'\n'+fixture
  .replace('// ACTUAL_POLICY',part(main,'class PowerPolicyWriteScope {','static PowerPolicyWriteScope requireMediaReadPermit('))
  .replace('// ACTUAL_ATOMIC_WRITE',before?'':part(main,'bool sgWriteFileAtomicFlags(const std::wstring& path, const std::string& content, bool durable,','static bool sgWriteFileAtomic(const'))
  .replace('// ACTUAL_CONFIG_TEXT',before?'':part(main,'static std::string decodeWindowsConfigText(','static void reg_fs() {'))
  .replace('// ACTUAL_FILE_INGRESS',before?'':part(main,'    ipc_on("fs.writeTextFileAtomic",','    // Frontend must discover the same effective root'))
  .replace('// ACTUAL_RUNNER',part(main,'static bool sgRunExeSync(','\n}\n',2))
  .replace('// ACTUAL_CLIENT',part(client,'static std::mutex g_rtssBridgeMx;',clientEnd))
  .replace('// ACTUAL_INGRESS',before?'':part(main,'static json rtssReloadRequest(','enum class RtssOverlayOperation'))
  .replace('// BASELINE_REGISTRATION',before?part(main,'    ipc_on("rtss.reloadProfiles",','    const auto withRtssOverlayPower='):'');
const files=[mainFile,clientFile,helper,'native/rtss/profile_power.h','native/monitor_rtss_config_evidence.h','tools/fixtures/rtss_profile_power.cpp.in','tools/fixtures/rtss_profile_power_fake_sdk.cpp'];
if(verifyReader)files.push('tools/log_lane_audit.py','tools/steamdeck_field_fixture.py','tools/ai_log_reader.py');
const inputHashes=Object.fromEntries(files.map(file=>[file,extracted.get(file)??digest(fs.readFileSync(file))]));
function verifyInputs(){
  for(const file of files)assert.equal(digest(fs.readFileSync(file)),inputHashes[file],'RTSS fixture input changed: '+file);
}
function verifyProfile(p){
  assert.equal(p.schemaVersion,2);
  assert.equal(p.status,'observed');
  for(const key of ['configurationWrites','sdkCalls','discoveryPerformed','activeProcessMatchChecked'])assert.equal(p[key],false,key);
  const [retired,global,config]=p.files;
  assert.equal(p.files.length,3);
  assert.deepEqual(retired,{entry:'Plugins/Client/OverlayEditor.cfg',status:'retired',capturedBytes:0});
  const bytes=Buffer.from('[Framerate]\r\nLimit=120\r\nLimitDenominator=1\r\n');
  assert.equal(global.entry,'Profiles/Global');
  assert.equal(global.encoding,'base64-original-bytes');
  assert.equal(global.bytesBase64,bytes.toString('base64'));
  for(const [row,length] of [[global,bytes.length],[config,Buffer.byteLength('\uFEFF[Shared]\r\nFlags=1\r\nPrivate=fixture-private-marker\r\n')]]){
    assert.equal(row.status,'captured');
    assert.equal(row.captureComplete,true);
    assert.equal(row.metadataStable,true);
    for(const key of ['capturedBytes','sourceBytesBefore','sourceBytesAfter'])assert.equal(row[key],length,key);
  }
  assert.equal(config.entry,'Profiles/Config');
  assert.equal(config.encoding,'redacted-shared-visibility-only');
  assert.equal(config.sharedOsdVisibility,'enabled');
  assert(!Object.hasOwn(config,'bytesBase64'));
  assert(!JSON.stringify(p).includes('fixture-private-marker'));
  // The failed request is not the captured file's active frame limit.
  assert.equal(p.frameLimitReplyCacheV1,1);
  const reply=p.latestFrameLimitReply;
  assert.deepEqual(p.nativeReplies,[reply]);
  assert.equal(reply.stage,'profile-reload');
  assert.equal(reply.profileReloadRequest,'frame-limit-explicit');
  assert.equal(reply.requestedFrameLimitFps,65);
  assert.equal(reply.ok,false);
  assert.equal(reply.win32Error,1223);
  assert(Number.isSafeInteger(reply.observedAtMonotonicMs)&&reply.observedAtMonotonicMs>=0&&
         Number.isSafeInteger(p.observedAtMonotonicMs)&&reply.observedAtMonotonicMs<=p.observedAtMonotonicMs);
}

function verifyExportReader(result,env){
  // No retained ZIP, raw profile dump or installed RTSS access. Exercise the
  // actual audit reader against five snapshots from this same native run.
  const code=String.raw`
import json,sys
sys.path.insert(0,sys.argv[1])
from log_lane_audit import rtss_config_export_evidence as project
data=json.load(sys.stdin)
first,retained,failed=[project(p) for p in data[:3]]
for r in (first,retained,failed):
    assert r['frameLimitObservation']['effectiveLimit']=='not-verified'
assert 'latestFrameLimitReply' not in first
assert first['frameLimitObservation']['dedicatedDispatch']=='not-observed'
limit=retained['latestFrameLimitReply']
assert limit['ok'] is True and limit['requestedFrameLimitFps']==80 and limit['frameLimitUiRefreshed'] is False
assert retained['frameLimitObservation']['dedicatedDispatch']=='reported-completed'
assert failed['latestFrameLimitReply']['ok'] is False
assert failed['frameLimitObservation']['dedicatedDispatch']=='reply-without-dispatch-flag'
c=failed['frameLimitSavedRequestComparisonV1']
assert (c['state'],c['savedLimit'],c['savedDenominator'],c['requestedFps'])==('numeric-labels-differ',120,1,65)
for key,value in [('configurationWrites',True),('sdkCalls',True),('discoveryPerformed',True)]:
    assert project(dict(data[2],**{key:value}))['state']=='unverified-envelope'
bad=dict(data[2],latestFrameLimitReply=dict(data[2]['latestFrameLimitReply'],requestedFrameLimitFps=120))
assert 'latestFrameLimitReply' not in project(bad)
import io,zipfile
from steamdeck_field_fixture import rtss_field_snapshot
def replay(value,saved=None):
    with zipfile.ZipFile(io.BytesIO(),'w') as archive:
        archive.writestr('rtss-config-export.json',json.dumps(value))
        op=dict(startedTickMs=value['observedAtMonotonicMs'])
        if saved is not None:
            archive.writestr('log-export-availability.json',json.dumps(dict(exportOperation=op,
                rtssConfigurationEvidence=dict(file='rtss-config-export.json',saved=saved))))
        return rtss_field_snapshot(archive,op)
empty,retired,snapshot,ordinary,slow=map(replay,data)
for item in (ordinary,slow):
    assert item['dispatch']=='reported-completed' and item['request']['ok'] is True
    assert item['request']['requestedFrameLimitFps']==80 and item['effectiveLimit']=='not-verified'
    assert 'frameLimitUiRefreshed' not in item['request']
    assert item['replyVsCapture'] in ('before-capture-tick','equal-capture-tick')
    assert item['exportStartMinusReplyMs']>=0
assert 'frameLimitUiNotificationCompleted' not in ordinary['request']
assert slow['request']['frameLimitUiNotificationCompleted'] is False
assert retired['request']['frameLimitUiRefreshed'] is False
assert 'frameLimitUiNotificationCompleted' not in retired['request']
for delta,state in [(-1,'after-export-start'),(0,'shares-export-start-tick'),(1,'before-export-start')]:
    adjusted=dict(data[4],observedAtMonotonicMs=data[4]['latestFrameLimitReply']['observedAtMonotonicMs']+delta)
    view=replay(adjusted)
    assert view['exportStartMinusReplyMs']==delta and view['replyVsExportStart']==state
    assert view['effectiveLimit']=='not-verified'
assert 'request' not in empty and retired['request']['requestedFrameLimitFps']==80
assert snapshot['saved']=={'limit':120,'limitDenominator':1} and snapshot['sharedVisibility']=='enabled'
assert snapshot['request']=={'ok':False,'requestedFrameLimitFps':65}
assert snapshot['effectiveLimit']=='not-verified' and snapshot['comparison']=='numeric-labels-differ'
assert 'request' not in replay(bad)
assert replay(data[2],True)['request']==snapshot['request']
conflict=replay(data[2],False)
assert conflict['state']=='receiptConflict' and 'request' not in conflict and 'saved' not in conflict
assert all(marker not in json.dumps(snapshot) for marker in ('bytesBase64','fixture-private-marker','Profiles/'))
print('RTSS_READER_OK')
`;
  const {ordinaryReload,retainedFrameLimit}=result.frameLimitExportSnapshots;
  const child=spawnSync(path.resolve('../../../Environment/Toolchains/python-embed/3.13.17/python.exe'),
    ['-I','-B','-X','utf8','-c',code,path.resolve('tools')],{env,windowsHide:true,timeout:15000,
    input:JSON.stringify([ordinaryReload,retainedFrameLimit,result.syntheticProfile,result.windowSnapshots.ordinary,result.windowSnapshots.slow]),encoding:'utf8'});
  assert.equal(child.status,0,child.stderr||String(child.error));
  assert.equal(child.stdout.trim(),'RTSS_READER_OK');
  verifyInputs();
}

function runFixture(out){
verifyInputs();
try { fs.mkdirSync(out); } catch (error) { if(error.code!=='EEXIST')throw error; }
displayOwnerDirectory(out);
assert(fs.lstatSync(out).isDirectory()&&fs.readdirSync(out).length===0,'Fixture output must be an empty ordinary directory');
// The first exclusive write also prevents two runs from sharing an empty slot.
fs.writeFileSync(path.join(out,'fixture.cpp'),source,{flag:'wx'});
fs.writeFileSync(path.join(out,'INPUT.json'),JSON.stringify(inputHashes,null,2),{flag:'wx'});
const bin=path.join(sdk,'vc/bin/Hostx64/x64'),version='10.0.26100.0';
const inherited=Object.fromEntries(Object.entries(process.env).filter(([name])=>!['PATH','INCLUDE','LIB','LIBPATH'].includes(name.toUpperCase())));
const env={...bootFixtureChildEnvironment(out,inherited),Path:bin+';'+path.join(process.env.SystemRoot,'System32'),VSCMD_SKIP_SENDTELEMETRY:'1',
  INCLUDE:path.join(sdk,'vc/include')+';'+['ucrt','shared','um','winrt','cppwinrt'].map(s=>path.join(sdk,'sdk/Include',version,s)).join(';'),
  LIB:['vc/lib/x64','sdk/Lib/'+version+'/ucrt/x64','sdk/Lib/'+version+'/um/x64'].map(s=>path.join(sdk,s)).join(';')};
const build=(name,input,target,options=[])=>{
  const built=spawnSync(path.join(bin,'cl.exe'),['/nologo','/std:c++20','/EHsc','/utf-8','/MT','/O2','/I'+path.resolve('native'),'/I'+path.resolve('native/rtss'),'/I'+path.resolve('deps/json'),...options,path.resolve(input),'/Fo'+path.join(out,name+'.obj'),'/Fe'+path.join(out,target),'/sourceDependencies',path.join(out,name+'-dependencies.json'),'/link','advapi32.lib','user32.lib','shell32.lib','ole32.lib'],{env,cwd:out,windowsHide:true,encoding:'utf8',timeout:60000});
  const log=(built.stdout??'')+(built.stderr??'')+String(built.error??'');
  fs.writeFileSync(path.join(out,name+'-compile.log'),log);
  assert.equal(built.status,0,log);
};
build('fake','tools/fixtures/rtss_profile_power_fake_sdk.cpp','RTSSHooks64.dll',['/LD']);
build('helper',helper,'YMCCRtssProfileHelper.exe');
const resources=[];
if(!before){
  const rc=path.join(out,'mock-version.rc'),res=path.join(out,'mock-version.res');
  fs.writeFileSync(rc,'1 VERSIONINFO\nFILEVERSION 7,3,8,28315\nBEGIN\nEND\n');
  const built=spawnSync(path.join(sdk,'sdk/bin',version,'x64/rc.exe'),['/nologo','/fo',res,rc],{env,cwd:out,windowsHide:true,encoding:'utf8',timeout:10000});
  assert.equal(built.status,0,(built.stdout??'')+(built.stderr??'')+String(built.error??''));
  resources.push(res);
}
build('fixture',path.join(out,'fixture.cpp'),'fixture.exe',resources);
fs.writeFileSync(path.join(out,'RTSS.exe'),'Fixture identity sentinel, never an executable.');
const origin=path.join(out,'RESULT.json');
const run=spawnSync(path.join(out,'fixture.exe'),[out,origin],{env,cwd:out,windowsHide:true,encoding:'utf8',timeout:20000});
fs.writeFileSync(path.join(out,'run.log'),(run.stdout??'')+(run.stderr??'')+String(run.error??''));
assert(fs.existsSync(origin),'Fixture produced no result: '+(run.stderr??'')+String(run.error??'')+' (exit '+run.status+')');
verifyInputs();
assert.equal(digest(fs.readFileSync(path.join(out,'fixture.cpp'))),digest(source),'RTSS fixture translation unit changed');
const result=JSON.parse(fs.readFileSync(origin,'utf8'));
assert.equal(result.ok,!before);
for(const check of result.checks){
  assert.equal(typeof check.ok,'boolean');
  assert(typeof check.name==='string'&&check.name.trim().length>0);
}
assert.equal(new Set(result.checks.map(c=>c.name)).size,result.checks.length,'duplicate native check');
let rejectedControls=0;
if(!before){
  verifyProfile(result.syntheticProfile);
  if(verifyReader)verifyExportReader(result,env);
  for(const corrupt of [
    p=>p.files[1].bytesBase64=p.files[1].bytesBase64.slice(4),
    p=>p.files[1].sourceBytesAfter++,
    p=>p.files[2].bytesBase64='',
    p=>p.files[2].sharedOsdVisibility='disabled',
    p=>p.files[2].metadataStable=1,
    p=>p.configurationWrites=true,
    p=>p.nativeReplies=[],
    p=>p.latestFrameLimitReply.ok=true,
    p=>{for(const r of [p.latestFrameLimitReply,...p.nativeReplies])r.requestedFrameLimitFps=120;},
    p=>{for(const r of [p.latestFrameLimitReply,...p.nativeReplies])r.observedAtMonotonicMs=p.observedAtMonotonicMs+1;},
  ]){
    const altered=structuredClone(result.syntheticProfile);
    corrupt(altered);
    assert.throws(()=>verifyProfile(altered),assert.AssertionError);
    ++rejectedControls;
  }
}
const failed=result.checks.filter(c=>!c.ok).map(c=>c.name);
assert.equal(run.status,before?1:0,JSON.stringify({status:run.status,failed}));
assert.equal(result.checks.length,before?8:38);
assert.deepEqual(failed,before?result.checks.filter((_,i)=>![3,4,6].includes(i)).map(c=>c.name):[]);
return {out,before:!!before,checks:result.checks.length,failed,rejectedControls,readerVerified:verifyReader,syntheticProfile:result.syntheticProfile};
}

function cleanOwnedSlot(out,owner){
  displayOwnerDirectory(out);
  const current=fs.lstatSync(out,{bigint:true});
  assert(current.isDirectory()&&current.dev===owner.dev&&current.ino===owner.ino&&current.birthtimeNs===owner.birthtimeNs,'Fixture slot was replaced');
  const items=fs.readdirSync(out,{withFileTypes:true});
  assert(items.every(item=>item.isFile()),'Unexpected non-file in fixture slot; refusing to delete');
  let bytes=0;
  const ownedFiles=items.map(item=>{
    const file=path.join(out,item.name);
    const stat=fs.lstatSync(file);
    assert(stat.isFile()&&stat.nlink===1&&!path.relative(file,fs.realpathSync.native(file)),'Fixture file was redirected or shared');
    bytes+=stat.size;
    return file;
  });
  for(const file of ownedFiles)fs.unlinkSync(file);
  fs.rmdirSync(out);
  return {files:items.length,bytes};
}

if(ephemeral){
  const summary=await withHwinfoFixtureOutput(null,'standalone-output',scratch=>{
  const out=path.join(scratch,'rtss-profile-single');
  fs.mkdirSync(out);
  const owner=fs.lstatSync(out,{bigint:true});
  let result,cleanup;
  try { result=runFixture(out); }
  finally {
    cleanup=cleanOwnedSlot(out,owner);
    if(!result)console.error(JSON.stringify({out,cleanup}));
  }
  return {...result,out:null,cleanup};
  },{logCleanup:console.error});
  console.log(JSON.stringify(summary));
}else{
  console.log(JSON.stringify(await withFreshFixtureOutput(explicitOut,runFixture,{boundedOutput:true})));
}
