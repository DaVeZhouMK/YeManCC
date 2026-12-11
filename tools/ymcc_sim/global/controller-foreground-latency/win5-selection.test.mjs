import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {parseOptions,selectCases} from '../../optimization/cli.mjs';
import {getControllerForegroundLatencyAdapters} from './adapter.mjs';
import {PREHOST_ID,verifyPreHostCacheReference} from './prehost-cache-contract.mjs';
import {assertPreHostBatchSelection} from './prehost-output-provenance.mjs';
import {makeFreshCalibrationFixtureOutput,reclaimWin5ForegroundFixtureScratch} from '../../../fixtures/hc_reviewed_calibration/toolchain.mjs';

const win5='win5-return-exit2', flag='--'+win5, envKey='YMCC_FOREGROUND_SHIELD_MODE';
const expectedArgs=['--output','{outDir}/foreground-field',flag];
function withMode(mode,body){
    const old=process.env[envKey];process.env[envKey]=mode;
    return Promise.resolve().then(body).finally(()=>{if(old===undefined)delete process.env[envKey];else process.env[envKey]=old;});
}

test('Win5 plan and run materialize one original ID and identical exact arguments',()=>withMode(win5,async()=>{
    for(const args of [['--mode','plan'],['--mode','run','--rerun']]){
        const selected=await selectCases(parseOptions([...args,'--test',PREHOST_ID]));
        assert.deepEqual(selected.selectedIds,[PREHOST_ID]);
        assert.deepEqual(selected.deferred,[]);
        assert.deepEqual(selected.adapters[0].args,expectedArgs);
    }
}));
test('Win5 refuses mixed, module, release-bug and Full selection',()=>withMode(win5,async()=>{
    for(const args of [[],['--test',PREHOST_ID+',fan.curve'],['--test',PREHOST_ID,'--module','controller'],
        ['--mode','full','--full-acceptance','--test',PREHOST_ID],['--bug-plan','not-read.json']]){
        await assert.rejects(selectCases(parseOptions(args)),/WIN5_RETURN_EXIT2_REQUIRES_ONE_EXPLICIT_ORIGINAL_TEST/);
    }
}));
test('existing nine-case descriptor does not change its arguments',()=>withMode('prehost-writer',()=>{
    assert.deepEqual(getControllerForegroundLatencyAdapters().find(a=>a.id===PREHOST_ID).args,['--output','{outDir}/foreground-field','--prehost-writer']);
}));
test('Win5 rejects missing output, duplicate flag and old-batch flag before preparation',()=>{
    const worker=fileURLToPath(new URL('../../../shield_foreground_field_selftest.mjs',import.meta.url));
    for(const args of [[flag],['--output','unused',flag,flag],['--output','unused',flag,'--prehost-writer']]){
        const r=spawnSync(process.execPath,[worker,...args],{encoding:'utf8',timeout:4000,windowsHide:true});
        assert.ifError(r.error);
        assert.equal(r.status,1);
        assert.match(r.stderr,/Win5 selection requires its own explicit output and no other scope/);
    }
});
test('nested receipt requires exact selection and refuses missing or extra execution',()=>{
    const names=[win5], batch={passed:true,error:null,notRun:[],incompleteStartedCases:[],selectedCases:names,startedCases:names,cases:[{selection:win5}]};
    assert.doesNotThrow(()=>assertPreHostBatchSelection(batch,names,true));
    for(const altered of [{...batch,notRun:names},{...batch,startedCases:[]},{...batch,selectedCases:[win5,'off']},{...batch,cases:[...batch.cases,{selection:'off'}]}]){
        assert.throws(()=>assertPreHostBatchSelection(altered,names,true),/Incomplete pre-Host batch|Pre-Host .* differ/);
    }
    assert.throws(()=>assertPreHostBatchSelection(batch,names,false),/Exact original nine selections required/);
});
test('cache receipt cannot borrow the identity of the other selection',()=>{
    const descriptors=getControllerForegroundLatencyAdapters({win5ReturnExit2:true});
    const a=descriptors.find(a=>a.id===PREHOST_ID);
    for(const [args,selection] of [[expectedArgs,'prehost-writer'],[['--output','{outDir}/foreground-field','--prehost-writer'],win5]]){
        assert.throws(()=>verifyPreHostCacheReference({manifest:{adapter:{...a,args},options:{preHostFixedContract:{kind:'ymcc-prehost-native-reference-v1',selection}}},raw:{id:PREHOST_ID}}),/PREHOST_CACHE_FIXED_CONTRACT_MISSING/);
    }
});

test('field-veto scope cannot mix with exit2 or borrow its receipt',()=>{
    const veto='win5-return-veto', names=[veto];
    const worker=fileURLToPath(new URL('../../../shield_foreground_field_selftest.mjs',import.meta.url));
    for(const args of [['--'+veto],['--output','unused','--'+veto,flag]]){
        const r=spawnSync(process.execPath,[worker,...args],{encoding:'utf8',timeout:4000,windowsHide:true});
        assert.ifError(r.error);assert.equal(r.status,1);
        assert.match(r.stderr,/Win5 selection requires its own explicit output and no other scope/);
    }
    const batch={passed:true,error:null,notRun:[],incompleteStartedCases:[],selectedCases:names,startedCases:names,cases:[{selection:veto}]};
    assert.doesNotThrow(()=>assertPreHostBatchSelection(batch,names,true));
    assert.throws(()=>assertPreHostBatchSelection(batch,[win5],true),/Pre-Host .* differ/);
    assert.throws(()=>assertPreHostBatchSelection(batch,[veto,win5],true),/Exact directed Win5 selection required/);
});

test('switch-veto scope requires its exact selector and separate receipt',()=>{
    const mode='win5-switch-veto', restore='win5-return-veto';
    const worker=fileURLToPath(new URL('../../../shield_foreground_field_selftest.mjs',import.meta.url));
    for(const args of [['--'+mode],['--output','unused','--'+mode,'--'+restore],
        ['--output','unused','--'+mode,'--'+mode]]){
        const r=spawnSync(process.execPath,[worker,...args],{encoding:'utf8',timeout:4000,windowsHide:true});
        assert.ifError(r.error);assert.equal(r.status,1);
        assert.match(r.stderr,/Win5 selection requires its own explicit output and no other scope/);
    }
    const names=[mode],batch={passed:true,error:null,notRun:[],incompleteStartedCases:[],selectedCases:names,startedCases:names,cases:[{selection:mode}]};
    assert.doesNotThrow(()=>assertPreHostBatchSelection(batch,names,true));
    assert.throws(()=>assertPreHostBatchSelection(batch,[restore],true),/Pre-Host .* differ/);
    assert.throws(()=>assertPreHostBatchSelection(batch,names,false),/Exact original nine selections required/);
});

test('Win5 scratch refuses explicit output and mixed selectors before preparation',()=>{
    const worker=fileURLToPath(new URL('../../../shield_foreground_field_selftest.mjs',import.meta.url));
    const scratch='--scratch', veto='--win5-return-veto';
    for(const args of [[scratch],[scratch,veto,veto],[scratch,veto,flag],
        [scratch,'--output','unused',veto],[scratch,'--prehost-writer']]){
        const r=spawnSync(process.execPath,[worker,...args],{encoding:'utf8',timeout:4000,windowsHide:true});
        assert.ifError(r.error);
        assert.equal(r.status,1);
        assert.match(r.stderr,/Win5 scratch requires exactly one directed Win5 selection/);
    }
});

test('explicit Win5 evidence cannot escape G, use the scratch slot, or reuse a leaf',()=>{
    const worker=fileURLToPath(new URL('../../../shield_foreground_field_selftest.mjs',import.meta.url));
    const root='G:/YeManCC-Work';
    const build=root+'/Testing/YMCC/Evidence/Build';
    const scratch=build+'/S30-win5rv';
    for(const [output,reason] of [
        ['C:/',/Win5 evidence output must stay under G/],
        ['G:/',/Win5 evidence output must stay under G/],
        [root+'/../',/Win5 evidence output must stay under G/],
        [root,/Win5 evidence output must stay under G/],
        [scratch,/Win5 evidence cannot overlap the reserved scratch slot/],
        [scratch+'/test',/Win5 evidence cannot overlap the reserved scratch slot/],
        [build,/Win5 evidence cannot overlap the reserved scratch slot/],
        [root+'/Mainline',/Fresh fixture output required/],
    ]){
        const r=spawnSync(process.execPath,[worker,'--output',output,flag],{encoding:'utf8',timeout:4000,windowsHide:true});
        assert.ifError(r.error);assert.equal(r.status,1,output);assert.match(r.stderr,reason,output);
    }
});

test('Win5 cleanup refuses a replaced slot and reclaims the original slot',()=>{
    const parentRoot=path.resolve('G:/YeManCC-Work/Testing/YMCC/Workspace');
    for(let dir=parentRoot;;dir=path.dirname(dir)){
        const stat=fs.lstatSync(dir);
        assert(stat.isDirectory() && !stat.isSymbolicLink() && path.relative(dir,fs.realpathSync.native(dir))==='');
        if(path.dirname(dir)===dir)break;
    }
    const workspace=fs.mkdtempSync(path.join(parentRoot,'win5-reclaim-test-'));
    const slot=path.join(workspace,'Testing/YMCC/Evidence/Build/S30-win5rv');
    const moved=slot+'-original';
    const leaf='marker';
    try {
        makeFreshCalibrationFixtureOutput(workspace,slot);
        const identity=fs.lstatSync(slot,{bigint:true});
        fs.writeFileSync(path.join(slot,leaf),'original');
        fs.renameSync(slot,moved);
        fs.mkdirSync(slot);
        fs.writeFileSync(path.join(slot,leaf),'replacement');
        assert.throws(()=>reclaimWin5ForegroundFixtureScratch(workspace,slot,identity),/replaced Win5 scratch slot/);
        assert.equal(fs.readFileSync(path.join(slot,leaf),'utf8'),'replacement');
        fs.unlinkSync(path.join(slot,leaf));
        fs.rmdirSync(slot);
        fs.renameSync(moved,slot);
        assert.deepEqual(reclaimWin5ForegroundFixtureScratch(workspace,slot,identity),{files:1,bytes:8});
        assert(!fs.existsSync(slot));
    } finally {
        for(const directory of [slot,moved]){
            if(fs.existsSync(path.join(directory,leaf)))fs.unlinkSync(path.join(directory,leaf));
            if(fs.existsSync(directory))fs.rmdirSync(directory);
        }
        for(let parent=path.dirname(slot);parent!==workspace;parent=path.dirname(parent)){
            if(fs.existsSync(parent))fs.rmdirSync(parent);
        }
        fs.rmdirSync(workspace);
    }
});
