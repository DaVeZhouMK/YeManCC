import assert from 'node:assert/strict';
import {createOriginalLosslessMemoryOwner} from './fixtures/decky_lossless_memory_owner.mjs';

const target={pid:101,processCreated:'123456789',path:'C:\\Games\\Game.exe'};
const fields=xml=>Array.from(xml.matchAll(/<HdrSupport>(true|false)<\/HdrSupport>/g),m=>m[1]);
const gameBlock=xml=>xml.slice(xml.lastIndexOf('<Profile>'));
function fixture(value,{existing,backup,race}={}){
  const calls=[],writes=[],opens=[];
  const f=createOriginalLosslessMemoryOwner({initialization({api,file,files,exe}){
    files.delete(exe);
    files.set('S:\\Steam\\steamapps\\common\\Lossless Scaling\\LosslessScaling.exe','fixture');
    if(existing===undefined) files.delete(file); else files.set(file,existing);
    if(backup) files.set(file+'.ymccbak',backup);
    api.steamInformation={installationRoots:async()=>['S:\\Steam']};
    api.fs.mkdir=async()=>true;
    api.shell.open=async url=>{opens.push(url);return true;};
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
const added=fixture(true,{existing:defaults});
await added.enable();
const full=added.readMemoryXml();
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
await concurrent.enable();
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
