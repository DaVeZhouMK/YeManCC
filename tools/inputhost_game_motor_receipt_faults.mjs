// Compile each product source fault and require its designated business assertion.
import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';import {createHash} from 'node:crypto';
const definitions=[
['motor-side-swapped','HostGameOutputObservation.cs','motors = new(data[3], data[2],','motors = new(data[2], data[3],','MOTOR_SIDE_MAPPING'],
['long-packet-admitted','HostGameOutputObservation.cs','if (data.Length != 63)','if (data.Length < 63)','UNPROVEN_PACKET_BECAME_MOTORS'],
['haptics-mode-unchecked','HostGameOutputObservation.cs','if ((flags0 & 0x02) == 0) return Result.UnsupportedHapticMode;','/* private source fault: haptic selection ignored */','UNPROVEN_PACKET_BECAME_MOTORS'],
['motor-delivery-omitted','HostGameOutputObservation.cs','if (includeMotors && (_pending & MotorPending) != 0)','if (false && includeMotors && (_pending & MotorPending) != 0)','GAME_MOTOR_REPLY_MISSING'],
['motor-selection-omitted','HostGameOutputObservation.cs','if ((Volatile.Read(ref _pending) & selected) == 0) return response;','includeMotors=false; selected &= RawPending; if ((Volatile.Read(ref _pending) & selected) == 0) return response;','GAME_MOTOR_REPLY_MISSING'],
['neutral-ack-drains-motor','Program.cs','var includeMotors = envelope?.Command == "SUBMIT_FRAME";','var includeMotors = envelope?.Command is "SUBMIT_FRAME" or "SUBMIT_NEUTRAL";','NEUTRAL_ACK_CONSUMED_MOTORS']];
const sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sony='actual Sony callback decodes distinct motors into accepted frame response';
const designated=new Map([
 ['motor-side-swapped',sony],
 ['long-packet-admitted','long is not a classic motor update'],
 ['haptics-mode-unchecked','audio-haptics is not a classic motor update'],
 // The late branch fault can also throw during motor-only assembly. Only
 // the combined lighting/stop assertion proves this specific omission.
 ['motor-delivery-omitted','lighting after zero cannot erase pending motor stop'],
 ['motor-selection-omitted',sony],
 ['neutral-ack-drains-motor','neutral ACK cannot drain pending motors'],
]);
export function matchesMotorFailure(id,exit,result){
 const test=designated.get(id),expected=definitions.find(row=>row[0]===id)?.[4];
 const mutation=result?.mutation,profile=result?.profiles?.[0],failed=profile?.failed;
 const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
 return !!test&&exit===1&&result?.status==='FAIL'&&result.fault===id&&result.stable===true&&
  mutation?.id===id&&hash(mutation.before)&&hash(mutation.after)&&mutation.before!==mutation.after&&
  Array.isArray(result.profiles)&&result.profiles.length===1&&profile?.config==='Release'&&
  profile.build===0&&profile.exit===1&&profile.cases===21&&profile.complete===true&&
  Array.isArray(failed)&&failed.length<=profile.cases&&new Set(failed.map(c=>c?.name)).size===failed.length&&
  failed.some(c=>c?.name===test&&c.error==='System.Exception: '+expected);
}
export function motorFault(id){
 const selected=definitions.find(row=>row[0]===id);
 if(!selected)throw Error('Unknown motor fault');
 const [,name,anchor,replacement]=selected;
 return (source,compiled)=>{
  const original=fs.readFileSync(path.join(source,name),'utf8');
  if(original.split(anchor).length!==2||compiled.split(anchor).length!==2)
   throw Error('Fault anchor drift: '+id);
  return compiled.replace(anchor,replacement);
 };
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
async function main(){

const args=process.argv.slice(2),opt=(key,fallback)=>{const i=args.indexOf(key);return i<0?fallback:args[i+1];};
const repo=path.resolve(opt('--repo',path.join(path.dirname(fileURLToPath(import.meta.url)),'..'))),source=path.resolve(opt('--source-root',path.join(repo,'InputHost')));
const producer=path.resolve(opt('--producer',path.join(repo,'tools/inputhost_game_motor_receipt_selftest.mjs'))),generator=path.resolve(opt('--generator',path.join(repo,'tools/msi_steamdeck_release_fence_1726_selftest.mjs'))),catalog=path.resolve(opt('--game-catalog',path.join(repo,'capabilities/HcControllerGameFeedbackCapabilityCatalog.generated.cs'))),observation=path.resolve(opt('--observation-producer',path.join(repo,'tools/inputhost_game_output_observation_selftest.mjs')));
const inputs=[...fs.readdirSync(source).filter(n=>n.endsWith('.cs')).map(n=>path.join(source,n)),producer,generator,catalog,observation,fileURLToPath(import.meta.url)].map(file=>({file,sha256:sha(file)}));
const requested=opt('--out');
if(args.includes('--out')&&(!requested||requested.startsWith('--')))throw Error('Missing --out directory');
const out=requested&&path.resolve(requested);
const {withFreshFixtureOutput,withStandaloneOutputWriter,checkContents}=await import('./fixtures/hwinfo_fixture_output.mjs');
const {publishFreshFixtureReport}=await import('./fixtures/single_fixture_file.mjs');
let identity;
if(out)await withFreshFixtureOutput(out,()=>{identity=fs.lstatSync(out,{bigint:true});},{boundedOutput:true});
function verifyOwner(){
 const current=fs.lstatSync(out,{bigint:true});
 if(!current.isDirectory()||current.dev!==identity.dev||current.ino!==identity.ino||current.birthtimeNs!==identity.birthtimeNs)
  throw Error('Motor evidence directory replaced');
}
for(const [id,name,anchor] of definitions){
 if(!designated.has(id)||fs.readFileSync(path.join(source,name),'utf8').split(anchor).length!==2)
  throw Error('Fault preflight failed: '+id);
}
const cases=[];
for(const [id,,,,expected] of definitions){
 if(out)verifyOwner();
 const execution=spawnSync(process.execPath,[producer,'--repo',repo,'--source-root',source,'--game-catalog',catalog,
  '--generator',generator,'--observation-producer',observation,'--configs','Release','--fault-case',id,
  ...(out?['--out',path.join(out,id,'evidence')]:[])],{encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:1024*1024});
 if(execution.error)throw execution.error;
 let result;
 try{result=JSON.parse(execution.stdout.trim().split(/\r?\n/).at(-1));}catch{
  throw Error('Missing motor fault receipt: '+id+' '+(execution.stderr.match(/^Error: .+$/m)?.[0]??execution.stderr).slice(0,800));
 }
 const profile=result.profiles?.[0],failed=profile?.failed??[];
 const pass=matchesMotorFailure(id,execution.status,result);
 cases.push({id,expected,designatedCase:designated.get(id),mutation:result.mutation,producerExit:execution.status,buildExit:profile?.build,executionExit:profile?.exit,failed,pass});
 const unexpected=failed.filter(c=>c.error!=='System.Exception: '+expected).length;
 console.log(JSON.stringify({id,pass,designatedCase:designated.get(id),otherErrors:unexpected,failed:pass?undefined:failed}));
}
const stable=inputs.every(i=>sha(i.file)===i.sha256);
const result={status:stable&&cases.every(c=>c.pass)?'PASS':'FAIL',stable,inputs,cases,sourceFaultsCompiled:cases.every(c=>c.buildExit===0),hostStarted:false,physicalAcceptance:false};
if(out)await withStandaloneOutputWriter(limits=>{
 verifyOwner();
 checkContents(out,limits);
 publishFreshFixtureReport(out,'result.json',JSON.stringify(result,null,2)+'\n');
 checkContents(out,limits);
});
if(result.status!=='PASS')process.exitCode=1;
}
