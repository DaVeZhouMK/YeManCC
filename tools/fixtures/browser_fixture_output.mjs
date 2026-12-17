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
    try {
      for (const key of keys) process.env[key] = out;
      let result;
      try {
        const invoke=()=>run(out.split(path.sep).join('/'));
        result = await withBootBrowserScratch(out,verifyOutput,invoke,()=>{settled=true;});
        if (process.exitCode) throw Error('Browser fixture exit code: ' + process.exitCode);
      } catch (failure) {
        try {
          verifyOutput();
          // Retain unsettled sessions. Archive only verified, completed assertion failures.
          if (scratch && settled) {
            if (!fs.readdirSync(out).length) {
              fs.rmdirSync(out);
              fs.rmdirSync(owner);
            } else if (limits && failure?.code==='ERR_ASSERTION') {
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
        } catch (error) {
          throw new AggregateError([failure,error],'Browser fixture and output verification failed',{cause:failure});
        }
        throw failure;
      }
      verifyOutput();
      if (scratch) {
        work.remove();
        fs.rmdirSync(owner);
      }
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
    return await (process.env.YMCC_SIM_MANAGED_RUN ? execute() : writer(execute));
  } finally { running = false; }
}
