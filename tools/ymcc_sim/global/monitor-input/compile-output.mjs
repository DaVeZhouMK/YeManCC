import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {bootFixtureChildEnvironment,createFixtureCaseScratch,displayOwnerDirectory} from '../../../boot_modes_fixture/harness.mjs';
import {makeFreshCalibrationFixtureOutput} from '../../../fixtures/hc_reviewed_calibration/toolchain.mjs';

const workspace=path.resolve('G:/YeManCC-Work');
export function freshMonitorOutput(args) {
  const i=args.indexOf('--evidence-dir'), managed=process.env.YMCC_SIM_MANAGED_RUN;
  if(i!==args.lastIndexOf('--evidence-dir'))throw Error('DUPLICATE_MONITOR_EVIDENCE_DIR');
  if(i<0&&!managed)throw Error('MONITOR_EVIDENCE_DIR_REQUIRED');
  const raw=i<0?path.join(managed,'native-monitor-input'):args[i+1];
  if(!raw||raw.startsWith('--'))throw Error('MONITOR_EVIDENCE_DIR_REQUIRED');
  const out=displayOwnerDirectory(raw);
  if(managed){
    const run=displayOwnerDirectory(managed);
    if(path.relative(path.join(workspace,'Testing/YMCC/Evidence/Build/Sim/Runs'),path.dirname(run))||
       !fs.lstatSync(run,{throwIfNoEntry:false})?.isDirectory()||
       !out.toLowerCase().startsWith(run.toLowerCase()+path.sep))throw Error('MONITOR_OUTPUT_OUTSIDE_MANAGED_RUN');
  }
  return makeFreshCalibrationFixtureOutput(workspace,out);
}

function plainArtifact(file) {
  const st=fs.lstatSync(file,{bigint:true});
  assert(st.isFile()&&st.nlink===1n&&st.size>0n&&!path.relative(file,fs.realpathSync.native(file)),
    'MONITOR_COMPILE_ARTIFACT_INVALID');
  return st;
}

// A successful link consumes the object. Keep the executable, sources and
// logs. An incomplete compile or an unexpected scratch tree stays for review.
export function compileMonitorObject(output,stem,compile) {
  const out=displayOwnerDirectory(output);
  assert(['consumer','routing','evidence'].includes(stem));
  const exe=path.join(out,stem+'.exe');
  assert(!fs.lstatSync(exe,{throwIfNoEntry:false}),'MONITOR_EXECUTABLE_EXISTS');
  const scratch=createFixtureCaseScratch(out);
  const file=path.join(scratch.root,stem+'.obj');
  const env=bootFixtureChildEnvironment(scratch.root);
  env.VSCMD_SKIP_SENDTELEMETRY='1';
  const result=compile(file.replaceAll('\\','/'),env);
  assert(result.status===0&&!result.signal&&!result.error,'MONITOR_LINK_NOT_COMPLETE');
  plainArtifact(exe);
  const before=plainArtifact(file);
  const sha256=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const after=plainArtifact(file);
  for(const key of ['dev','ino','birthtimeNs','size','mtimeNs'])assert.equal(after[key],before[key],'MONITOR_OBJECT_CHANGED');
  assert.deepEqual(fs.readdirSync(scratch.root),[path.basename(file)],'MONITOR_UNEXPECTED_COMPILE_OUTPUT');
  scratch.remove();
  assert(!fs.lstatSync(scratch.root,{throwIfNoEntry:false}),'MONITOR_OBJECT_CLEANUP_FAILED');
  return {name:path.basename(file),bytes:Number(before.size),sha256,retained:false};
}
