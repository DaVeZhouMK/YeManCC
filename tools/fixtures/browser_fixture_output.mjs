import fs from 'node:fs';
import * as budget from './fixture_failure_budget.mjs';
import path from 'node:path';
import {createFixtureCaseScratch,createBootFileScratch, fixtureOutputDirectory,withBootBrowserScratch} from '../boot_modes_fixture/harness.mjs';
import {archiveBrowserFailure,checkContents, withStandaloneOutputWriter, withBrowserScratchWriter} from './hwinfo_fixture_output.mjs';

// Legacy browser scripts set driver temp paths in process.env. Do not overlap
// two invocations even when both belong to the same managed run.
const archives=new WeakMap();
export const browserFailureArchive=error=>archives.get(error);
let running = false;
export async function withBrowserFixtureOutput(requested, run) {
  if (running) throw Error('FIXTURE_STORAGE_BUSY: browser fixture');
  const target = requested == null ? null : fixtureOutputDirectory(requested);
  const execute = async limits => {
    // Standalone policy admission can precede a browser launch by several
    // builds. Recheck actual free space without crediting visible profile bytes.
    const beforeLaunch=()=>{
      if(!limits)return; // managed runs use the outer reservation
      const {bavail,bsize}=fs.statfsSync(limits.root,{bigint:true});
      const floor=BigInt(limits.minimumFreeBytes);
      const needed=BigInt(limits.runBytes)+BigInt(limits.runEntries)*(bsize-1n);
      if(bsize<=0n||bavail*bsize<floor+needed)throw Error('FIXTURE_STORAGE_FREE_SPACE');
    };
    beforeLaunch();
    const scratch = target ? null : createBootFileScratch();
    let work,settled=false;
    if (scratch) {
      try {
        budget.checkScratchBudget(scratch.root,'browser');
        work=createFixtureCaseScratch(scratch.root);
      } catch (error) {
        fs.rmdirSync(scratch.root);
        throw error;
      }
    }
    const out = target ?? work.root;
    const owner = target ?? scratch.root;
    if (target) fs.mkdirSync(target);
    const created = fs.lstatSync(out, {bigint:true});
    const keys = ['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'];
    const prior = keys.map(key => process.env[key]);
    function verifyOutput() {
      const current = fs.lstatSync(fixtureOutputDirectory(out), {bigint:true});
      if (created.dev !== current.dev || created.ino !== current.ino || created.birthtimeNs !== current.birthtimeNs) {
        throw Error('Browser fixture output replaced');
      }
      if (limits) {
        checkContents(owner, limits);
        const {bavail,bsize} = fs.statfsSync(out, {bigint:true});
        if (bavail*bsize < BigInt(limits.minimumFreeBytes)) throw Error('FIXTURE_STORAGE_FREE_SPACE');
      }
    }
    function verifyRetirement(){
      try { verifyOutput(); }
      catch (error) {
        if (!scratch || !limits) throw error;
        // Low space is reported only after a complete bounded walk. It
        // must block new writes, not cleanup of a confirmed closed profile.
        if (error.message==='FIXTURE_STORAGE_FREE_SPACE') return error;
        if (error.message!=='FIXTURE_STORAGE_RUN_BYTES') throw error;
        try {
          checkContents(owner,{...limits,runBytes:Number.MAX_SAFE_INTEGER});
        } catch (unsafe) {
          throw new AggregateError([error,unsafe],'Oversized browser profile could not be verified',{cause:error});
        }
        return error;
      }
    }
    try {
      for (const key of keys) process.env[key] = out;
      let result;
      try {
        const invoke=()=>run(out.split(path.sep).join('/'));
        result = await withBootBrowserScratch(out,verifyOutput,invoke,()=>{settled=true;},beforeLaunch,verifyRetirement);
        if (process.exitCode) throw Error('Browser fixture exit code: ' + process.exitCode);
      } catch (failure) {
        try {
          const breach=scratch&&settled?verifyRetirement():verifyOutput();
          // Retain unsettled sessions. Archive only verified, completed assertion failures.
          if (scratch && settled) {
            if (!fs.readdirSync(out).length) {
              fs.rmdirSync(out);
              fs.rmdirSync(owner);
            } else if (!breach && limits && failure?.code==='ERR_ASSERTION') {
              const usage=checkContents(owner,limits);
              const {bavail,bsize}=fs.statfsSync(owner,{bigint:true});
              const reserve=16*1024*1024;
              if (usage.files>0 && usage.entries<=130 && usage.bytes<=64*1024*1024 &&
                  (usage.entries<limits.runEntries && usage.bytes+reserve<=limits.runBytes &&
                   bavail*bsize>=BigInt(limits.minimumFreeBytes)+BigInt(reserve))) {
                const archive=archiveBrowserFailure(work,owner,budget,failure);
                if(path.dirname(archive)!==owner){
                  fs.rmdirSync(owner);
                  archives.set(failure,archive);
                  console.error('Browser assertion archive: '+archive);
                }
              }
            }
          }
          if (breach && breach.message!==failure?.message) throw breach;
        } catch (error) {
          throw new AggregateError([failure,error],'Browser fixture and output verification failed',{cause:failure});
        }
        throw failure;
      }
      const breach=verifyRetirement();
      if (scratch) {
        work.remove();
        fs.rmdirSync(owner);
      }
      if(breach)throw breach;
      return result;
    } catch (error) {
      if (fs.existsSync(owner)) console.error('Browser fixture retained for inspection: ' + owner);
      throw error;
    } finally {
      keys.forEach((key,i) => {
        if (prior[i] === undefined) delete process.env[key];
        else process.env[key] = prior[i];
      });
    }
  };
  running = true;
  try {
    const writer=target?withStandaloneOutputWriter:withBrowserScratchWriter;
    if(process.env.YMCC_SIM_MANAGED_RUN)return await execute();
    if(target||process.env.YMCC_DECKY_DAILY_WAIT!=='1')return await writer(execute);
    // Retry only exclusive creation conflicts, never an admitted producer.
    const deadline=performance.now()+30000;
    let admitted=false;
    for(;;){
      try{return await writer(limits=>{admitted=true;return execute(limits);});}
      catch(error){
        const left=deadline-performance.now();
        if(admitted||left<=0||error.message!=='FIXTURE_STORAGE_BUSY: standalone monitor writer'||
           error.cause?.code!=='EEXIST')throw error;
        await new Promise(resolve=>setTimeout(resolve,Math.min(250,left)));
      }
    }
  } finally { running = false; }
}
