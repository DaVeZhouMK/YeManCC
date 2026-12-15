import fs from 'node:fs';
import path from 'node:path';
import {createBootFileScratch, fixtureOutputDirectory} from '../boot_modes_fixture/harness.mjs';
import {checkContents, withStandaloneWriter} from './hwinfo_fixture_output.mjs';

// Legacy browser scripts set driver temp paths in process.env. Do not overlap
// two invocations even when both belong to the same managed run.
let running = false;
export async function withBrowserFixtureOutput(requested, run) {
  if (running) throw Error('FIXTURE_STORAGE_BUSY: browser fixture');
  const target = requested == null ? null : fixtureOutputDirectory(requested);
  const execute = async limits => {
    const scratch = target ? null : createBootFileScratch();
    const out = target ?? scratch.root;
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
        checkContents(out, limits);
        const {bavail,bsize} = fs.statfsSync(out, {bigint:true});
        if (bavail*bsize < BigInt(limits.minimumFreeBytes)) throw Error('FIXTURE_STORAGE_FREE_SPACE');
      }
    }
    try {
      for (const key of keys) process.env[key] = out;
      let result;
      try {
        result = await run(out.split(path.sep).join('/'));
        if (process.exitCode) throw Error('Browser fixture exit code: ' + process.exitCode);
      } catch (failure) {
        try {
          verifyOutput();
          // Never recursively remove failed evidence, even if a writer races the check.
          if (scratch && fs.readdirSync(out).length === 0) fs.rmdirSync(out);
        } catch (error) {
          throw new AggregateError([failure,error],'Browser fixture and output verification failed',{cause:failure});
        }
        throw failure;
      }
      verifyOutput();
      scratch?.remove();
      return result;
    } catch (error) {
      if (fs.existsSync(out)) console.error('Browser fixture retained for inspection: ' + out);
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
    return await (process.env.YMCC_SIM_MANAGED_RUN ? execute() : withStandaloneWriter(execute));
  } finally { running = false; }
}
