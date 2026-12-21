import assert from 'node:assert/strict';
import {createOriginalLosslessMemoryOwner} from './fixtures/decky_lossless_memory_owner.mjs';

const target={pid:101,processCreated:'123456789',path:'C:\\Games\\Game.exe'};
const fields=xml=>Array.from(xml.matchAll(/<HdrSupport>(true|false)<\/HdrSupport>/g),m=>m[1]);
const gameBlock=xml=>xml.slice(xml.lastIndexOf('<Profile>'));
const preferences={frame:'LSFG4',multiplier:2,flow:75,scaling:'SGSR',hdr:'auto',captureApi:'WGC'};
const saved=(changes={})=>Object.assign(()=>{},{yOptions:{...preferences,...changes}});
function fixture(value,{existing,backup,race,version}={}){
  const calls=[],writes=[],opens=[];
  const f=createOriginalLosslessMemoryOwner({initialization({api,file,files,exe}){
    files.delete(exe);
    files.set('S:\\Steam\\steamapps\\common\\Lossless Scaling\\LosslessScaling.exe','fixture');
    if(existing===undefined) files.delete(file); else files.set(file,existing);
    if(backup) files.set(file+'.ymccbak',backup);
    api.steamInformation={installationRoots:async()=>['S:\\Steam']};
    api.fs.mkdir=async()=>true;
    api.shell.open=async url=>{opens.push(url);return true;};
    if(version) api.losslessRuntime.supportsLsfg4=version;
    api.losslessRuntime.initialHdr=async game=>{
      calls.push(game);
      if(value instanceof Error) throw value;
      if(typeof value==='function') return value(files,file);
      return value;
    };
    const write=api.fs.writeTextFileAtomic;
    api.fs.writeTextFileAtomic=async(p,text,timeout,opts)=>{
      writes.push(p);
      if(race && p===file)files.set(file,race);
      if(p===file && existing===undefined){
        assert.equal(opts.losslessCreateOnly,true);
        if(files.has(file)) throw Error('competing creator');
      }
      return write(p,text,timeout,opts);
    };
  }});
  return {...f,calls,writes,opens,enable:(game=target,check=()=>{})=>f.owner.ensureLsProfile(target.path,check,game)};
}

for(const value of [true,false,null,undefined,1,'true',new Error('timeout')]){
  const f=fixture(value);
  assert.equal((await f.owner.getLosslessGameState(target.path)).controlAvailable,true);
  assert.equal(f.calls.length,0);
  await f.enable();
  assert.deepEqual(f.calls,[target]);
  const flags=fields(f.readMemoryXml());
  assert.equal(flags.length,8);
  assert.equal(flags[0],String(value===true));
  assert.equal(flags.at(-1),flags[0]);
  assert.equal(f.writes.length,1);
  const standalone=fixture(value);
  await standalone.owner.launchStandaloneLossless(()=>{});
  assert.deepEqual(standalone.calls,[undefined]);
  assert.equal(fields(standalone.readMemoryXml())[0],flags[0]);
  assert.deepEqual(standalone.opens,['steam://run/993090']);
}
const seed=fixture(false);
await seed.owner.launchStandaloneLossless(()=>{});
const defaults=seed.readMemoryXml();
const capturePairs=xml=>Array.from(xml.matchAll(/<CaptureApi>(\w+)<\/CaptureApi>\s*<QueueTarget>(\d+)<\/QueueTarget>/g),m=>m[1]+':'+m[2]);
const legacyPairs=['DXGI:2','DXGI:0','DXGI:2','DXGI:2','DXGI:0','DXGI:0','DXGI:0'];
assert.deepEqual(capturePairs(defaults),legacyPairs);
const versions=xml=>Array.from(xml.matchAll(/<FrameGeneration>([^<]+)<\/FrameGeneration>/g),m=>m[1]);
const manuallyEdited=defaults.replace('</GameProfiles>',()=>gameBlock(defaults).split('</Profile>')[0]
  .replace(/<Title>.*<\/Title>/,'<Title>Game</Title>').replace(/<Path\s*\/>/,()=>'<Path>'+target.path+'</Path>')
  .replace('<AutoScale>false','<AutoScale>true').replace('<LSFG3Multiplier>1','<LSFG3Multiplier>4')+
  '<Custom>keep</Custom></Profile></GameProfiles>');
for(const check of [()=>{},saved()]){
  const f=createOriginalLosslessMemoryOwner({initialRunning:true,settingsXml:manuallyEdited,initialization({api}){
    api.losslessRuntime.supportsLsfg4=async()=>true;
  }});
  assert.equal(f.stats().profileEnabled,true);
  await f.owner.oneClickFrameGen(target.path,check,target);
  assert.deepEqual({writes:f.stats().memoryProfileWrites,closed:f.stats().events.includes('original-normal-close')},
    {writes:0,closed:false});
  assert.equal(f.readMemoryXml(),manuallyEdited);
}
console.log('PASS: existing custom DXGI EXE is reused without close or rewrite, with and without saved defaults');
for(const result of [true,false,undefined,'true',new Error('unavailable')]){
  const probes=[];
  const version=async exe=>{
    probes.push(exe);
    if(result instanceof Error)throw result;
    return result;
  };
  const expected=result===true?'LSFG4':'LSFG3';
  const standalone=fixture(false,{version});
  await standalone.owner.launchStandaloneLossless(()=>{});
  assert.deepEqual(versions(standalone.readMemoryXml()),Array(7).fill(expected));
  const pair=result===true?'WGC:0':'WGC:2';
  const seedPairs=result===true?Array(7).fill('DXGI:0'):legacyPairs;
  assert.deepEqual(capturePairs(standalone.readMemoryXml()),seedPairs);
  const fresh=fixture(true,{version});
  await fresh.enable();
  assert.deepEqual(versions(fresh.readMemoryXml()),Array(8).fill(expected));
  assert.deepEqual(capturePairs(fresh.readMemoryXml()),[...seedPairs,pair]);
  const append=fixture(true,{version,existing:defaults});
  await append.enable();
  assert.deepEqual(versions(append.readMemoryXml()),[...Array(7).fill('LSFG3'),expected]);
  assert.deepEqual(capturePairs(append.readMemoryXml()),[...legacyPairs,pair]);
  const prior=append.readMemoryXml();
  await append.enable();
  assert.equal(append.readMemoryXml(),prior);
  assert.deepEqual(probes,Array(3).fill('S:\\Steam\\steamapps\\common\\Lossless Scaling\\LosslessScaling.exe'));
}
const primary=createOriginalLosslessMemoryOwner({withProfile:false,initialization({api,exe}){
  api.losslessRuntime.supportsLsfg4=async selected=>selected===exe;
}});
await primary.owner.ensureLsProfile(target.path);
assert.deepEqual(versions(primary.readMemoryXml()),['LSFG4']);
assert.deepEqual(capturePairs(primary.readMemoryXml()),['WGC:0']);
console.log('PASS: LSFG4 primary and Steam, standalone, new profiles, version fallback and existing overrides');
for(const existing of [undefined,defaults]){
  const f=fixture(false,{existing,version:async()=>true});
  await f.enable(target,saved({captureApi:'DXGI',hdr:'on',flow:60,multiplier:4,scaling:'LS1'}));
  const first=f.readMemoryXml(),profile=gameBlock(first),writes=f.writes.length;
  assert.equal(capturePairs(profile)[0],'DXGI:0');
  assert.equal(fields(profile)[0],'true');
  assert.match(profile,/<LSFGFlowScale>60</);
  assert.match(profile,/<LSFG3Multiplier>4</);
  assert.match(profile,/<ScalingType>LS1</);
  await f.enable(target,saved());
  assert.equal(f.readMemoryXml(),first);
  assert.equal(f.writes.length,writes);
  assert.equal(f.calls.length,1);
}
const freshWgc=fixture(true,{existing:defaults,version:async()=>true});
await freshWgc.enable(target,saved());
assert.equal(capturePairs(gameBlock(freshWgc.readMemoryXml()))[0],'WGC:0');
const bad=fixture(false,{existing:defaults});
await assert.rejects(bad.enable(target,saved({captureApi:'invalid'})),/设置无效/);
assert.equal(bad.writes.length,0);
console.log('PASS: saved WGC/DXGI templates only seed new EXEs, including first Settings.xml');
for(const running of [true,false]){
  for(const supported of [true,false]){
    const existing=createOriginalLosslessMemoryOwner({initialRunning:running,initialization({api}){
      api.losslessRuntime.supportsLsfg4=async()=>supported;
    }});
    const before=existing.readMemoryXml();
    await existing.owner.oneClickFrameGen(target.path,()=>{},target);
    const after=existing.readMemoryXml();
    assert.equal(after,before);
    assert.equal(existing.stats().memoryProfileWrites,0);
    await existing.owner.oneClickFrameGen(target.path,()=>{},target);
    assert.equal(existing.stats().memoryProfileWrites,0);
    assert.ok(!existing.stats().events.includes('original-normal-close'));
  }
}
console.log('PASS: enabled EXEs keep their selected generation on repeated launches, idle or running');
const added=fixture(true,{existing:defaults});
await added.enable();
const full=added.readMemoryXml();
const previousDxgi=full.replace(gameBlock(full),()=>gameBlock(full).replace('<CaptureApi>WGC','<CaptureApi>DXGI'));
assert.notEqual(previousDxgi,full);
const preserveDxgi=fixture(true,{existing:previousDxgi,version:async()=>true});
await preserveDxgi.enable();
assert.equal(preserveDxgi.readMemoryXml(),previousDxgi);
assert.equal(preserveDxgi.writes.length,0);
console.log('PASS: existing EXE keeps its capture selection and frame generation');
for(const enabled of [true,false]){
  const oldBlock=gameBlock(full).replace('<LSFG3Multiplier>2','<LSFG3Multiplier>4')
    .replace('<AutoScale>true','<AutoScale>'+enabled)
    .replace('LSFG3</FrameGeneration>', ' LSFG3 </FrameGeneration>');
  const old=full.replace(gameBlock(full),()=>oldBlock);
  const reuse=fixture(false,{existing:old,version:async()=>true});
  await reuse.enable(target,saved({captureApi:'DXGI',hdr:'off'}));
  assert.equal(reuse.readMemoryXml(),old.replace(oldBlock,()=>oldBlock.replace('<AutoScale>false','<AutoScale>true')));
  assert.equal(reuse.calls.length,0);
}
for(const value of ['NONE','LSFG2','LSFG4','LSFG4-custom','<Custom>LSFG3</Custom>']){
  const prior=full.replace(gameBlock(full),()=>gameBlock(full).replace('LSFG3</FrameGeneration>',value+'</FrameGeneration>'));
  const preserved=fixture(true,{existing:prior,version:async()=>true});
  await preserved.enable();
  assert.equal(preserved.readMemoryXml(),prior);
}
console.log('PASS: existing EXE preserves HDR, multipliers, other profiles and explicit non-LSFG3 choices');
assert.equal(fields(gameBlock(full))[0],'true');
assert.deepEqual(fields(full).slice(0,-1),fields(defaults));
for(const field of ['<HdrSupport>false</HdrSupport>','<HdrSupport>true</HdrSupport>','']){
  const custom=full.replace(gameBlock(full),()=>gameBlock(full).replace('<HdrSupport>true</HdrSupport>',field));
  const f=fixture(!field.includes('true'),{existing:custom});
  await f.enable();
  await f.owner.launchStandaloneLossless(()=>{});
  assert.equal(f.readMemoryXml(),custom);
  assert.equal(f.calls.length+f.writes.length,0);
  const disabled=custom.replace(gameBlock(custom),()=>gameBlock(custom).replace('<AutoScale>true','<AutoScale>false'));
  const retry=fixture(false,{existing:disabled});
  await retry.enable();
  assert.equal(retry.readMemoryXml(),custom);
  assert.equal(retry.calls.length,0);
}
for(const game of [{...target,pid:0},{...target,path:'D:\\Other.exe'},{...target,processCreated:'unknown'}]){
  const f=fixture(true);
  await f.enable(game);
  assert.equal(f.calls.length,0);
  assert.equal(fields(gameBlock(f.readMemoryXml()))[0],'false');
}
const backup=fixture(true,{backup:defaults});
await assert.rejects(backup.enable());
await assert.rejects(backup.owner.launchStandaloneLossless(()=>{}));
assert.equal(backup.calls.length+backup.opens.length+backup.writes.length,0);
const race=fixture(true,{race:defaults});
await assert.rejects(race.enable());
assert.equal(race.readMemoryXml(),defaults);
const userXml=full.replace(gameBlock(full),()=>gameBlock(full).replace('<HdrSupport>true','<HdrSupport>false'));
const concurrent=fixture((files,file)=>{files.set(file,userXml);return true;},{existing:defaults});
await concurrent.enable(target,saved({captureApi:'DXGI',hdr:'on'}));
assert.equal(concurrent.readMemoryXml(),userXml);
assert.equal(concurrent.calls.length,1);
assert.equal(concurrent.writes.length,0);
const standaloneRace=fixture(true,{race:userXml});
await assert.rejects(standaloneRace.owner.launchStandaloneLossless(()=>{}));
assert.equal(standaloneRace.readMemoryXml(),userXml);
assert.equal(standaloneRace.opens.length,0);
let retired=false;
const cancelled=fixture(()=>{retired=true;throw Error('timeout');});
await assert.rejects(cancelled.enable(target,()=>{if(retired)throw Error('retired');}),/retired/);
assert.equal(cancelled.writes.length,0);
console.log('PASS: first-use HDR, existing preferences, fallback, backup, concurrent creation, cancellation');
