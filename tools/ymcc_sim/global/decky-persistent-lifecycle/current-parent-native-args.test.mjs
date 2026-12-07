import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {simulationCorePath} from '../release-host-environment.mjs';

const entry=fileURLToPath(new URL('./current-parent-native.mjs',import.meta.url));
const output=path.join(simulationCorePath('Evidence'),'DeckyParentMigration-20261023','argv-control-never-created');
const work=path.join(simulationCorePath('Workspace'),'DeckyParentMigration-20261023','argv-control-never-created');
const receipt=path.join(output,'unread-native.json');
const native=['--evidence-dir',output,'--workspace-dir',work];
const consumer=['--consumer-native',receipt,'--consumer-native-sha256','a'.repeat(64),'--consumer-output',path.join(output,'consumer.json')];
const ready='native.committed-ready-executes-original-rebind-consumer';
const stop='native.job-stop-failure-falls-back-to-owned-job-close';
const off='native.explicit-off-and-fatal-off-veto-late-wakes';
const lateExit='native.late-actual-recovery-callback-after-exit';
const exitPair='native.exit-off-and-late-callback-pair';
const lifecycleBatch='native.exit-and-ready-batch';
const crashBudget='native.crash-budget-cannot-renew-on-recovery-or-unknown';
const jsReady='consumer.sleep-rejects-write-and-automatically-publishes-current-ready';

// Stop the actual entry at its first owned-output check or receipt read.
const preload='data:text/javascript,'+encodeURIComponent(`
 import fs from 'node:fs';
 const exists=fs.existsSync, read=fs.readFileSync;
 fs.existsSync=function(file,...args){if(file===${JSON.stringify(output)})throw Error('NATIVE_OUTPUT_BOUNDARY');return exists.call(this,file,...args);};
 fs.readFileSync=function(file,...args){if(file===${JSON.stringify(receipt)})throw Error('CONSUMER_READ_BOUNDARY');return read.call(this,file,...args);};
`);
function check(args,reason){
 const result=spawnSync(process.execPath,['--import',preload,entry,...args],{encoding:'utf8',windowsHide:true,timeout:5000,maxBuffer:256*1024});
 assert.equal(result.error,undefined);
 assert.equal(result.status,1,result.stderr);
 assert.match(result.stderr,reason);
 if(!reason.source.endsWith('BOUNDARY'))assert.doesNotMatch(result.stderr,/NATIVE_OUTPUT_BOUNDARY|CONSUMER_READ_BOUNDARY/);
}

for(const [title,args,expected] of [
 ['misspelled native selector cannot run the whole native sequence',[...native,'--native-csae',ready],/DIRECTED_ARGUMENT/],
 ['duplicate unselected native option is rejected',[...native,'--workspace-dir',work],/DIRECTED_ARGUMENT/],
 ['stray consumer option cannot admit native execution',[...native,'--consumer-output',output],/DIRECTED_ARGUMENT/],
 ['misspelled consumer selector cannot run all consumers',[...consumer,'--consumer-csae',jsReady],/DIRECTED_ARGUMENT/],
 ['native and consumer arguments are mutually exclusive',[...native,...consumer],/DIRECTED_ARGUMENT/],
 ['unknown native case is rejected',[...native,'--native-case','other'],/NATIVE_CASE_UNKNOWN/],
 ['unknown consumer case is rejected',[...consumer,'--consumer-case','other'],/CONSUMER_CASE_UNKNOWN/],
 ['duplicate directed option retains original refusal',[...native,'--native-case',ready,'--native-case',stop],/DIRECTED_ARGUMENTS_REQUIRED/],
 ['missing digest is rejected before native receipt read',[...consumer.slice(0,2),'--consumer-output',output],/DIRECTED_ARGUMENT/],
 ['registered native parent arguments still reach the native boundary',native,/NATIVE_OUTPUT_BOUNDARY/],
 ['explicit Ready mode still reaches the native boundary',[...native,'--native-case',ready],/NATIVE_OUTPUT_BOUNDARY/],
 ['explicit Stop mode still reaches the native boundary',[...native,'--native-case',stop],/NATIVE_OUTPUT_BOUNDARY/],
 ['explicit OFF mode reaches the native boundary',[...native,'--native-case',off],/NATIVE_OUTPUT_BOUNDARY/],
 ['explicit late exit callback mode reaches the native boundary',[...native,'--native-case',lateExit],/NATIVE_OUTPUT_BOUNDARY/],
 ['explicit exit pair reaches the native boundary',[...native,'--native-case',exitPair],/NATIVE_OUTPUT_BOUNDARY/],
 ['partial exit pair is rejected before native preparation',[...native,'--native-case',exitPair.slice(0,-1)],/NATIVE_CASE_UNKNOWN/],
 ['exit pair cannot be mixed with a second native selection',[...native,'--native-case',exitPair,'--native-case',off],/DIRECTED_ARGUMENTS_REQUIRED/],
 ['explicit lifecycle batch reaches the native boundary',[...native,'--native-case',lifecycleBatch],/NATIVE_OUTPUT_BOUNDARY/],
 ['partial lifecycle batch is rejected before preparation',[...native,'--native-case',lifecycleBatch.slice(0,-1)],/NATIVE_CASE_UNKNOWN/],
 ['lifecycle batch cannot be combined with another selection',[...native,'--native-case',lifecycleBatch,'--native-case',ready],/DIRECTED_ARGUMENTS_REQUIRED/],
 ['explicit crash budget mode reaches the native boundary',[...native,'--native-case',crashBudget],/NATIVE_OUTPUT_BOUNDARY/],
 ['registered consumer arguments still reach the receipt boundary',consumer,/CONSUMER_READ_BOUNDARY/],
 ['explicit consumer mode still reaches the receipt boundary',[...consumer,'--consumer-case',jsReady],/CONSUMER_READ_BOUNDARY/],
])test(title,{timeout:7000},()=>check(args,expected));
