import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {calibrationToolchainPreamble} from '../hc_reviewed_calibration/toolchain.mjs';
import {displayOwnerDirectory,fixtureScratchParent} from '../../boot_modes_fixture/harness.mjs';

// Called by the existing foreground-shield adapter. Actual cold consumer and
// durable Session/store run; only OS/device effect ports in fixture.cpp are inert.
export function runNativeVisibilityCold({repo,workspace,output,execute,selection='candidate-selected'}) {
    const emptyTail=selection!=='candidate-selected';
    if(emptyTail)validateColdEmptyTailSelection(selection);
    // Keep the original native limit for every selection, including negatives.
    const needsShortPath=path.join(workspace,'cold','s0').length>120;
    const parent=needsShortPath?fixtureScratchParent():null;
    if(parent)assert(path.join(parent,'c-state','s0').length<=120,'Cold scratch path exceeds native limit');
    const {directory,receipt,finish}=buildColdConsumer({repo,workspace,execute,emptyTail});
    const stateRoot=parent?path.join(parent,'c-state'):directory;
    const finalRoot=parent?path.join(directory,'states'):directory;
    const identity=dir=>fs.lstatSync(displayOwnerDirectory(dir),{bigint:true});
    const destIdentity=identity(directory);
    if(parent)fs.mkdirSync(stateRoot);
    const stateIdentity=identity(stateRoot);
    receipt.stateRoot=finalRoot;
    let terminal=true;
    const run=(...args)=>{
        terminal=false;
        const child=execute(...args);
        terminal=Number.isInteger(child.status)&&!child.error&&!child.signal;
        return child;
    };
    try{
        return runColdCases({output,execute:run,selection,directory,receipt,finish,stateRoot,emptyTail});
    }finally{
        if(parent&&terminal){
            for(const [dir,prior] of [[directory,destIdentity],[stateRoot,stateIdentity]]){
                const current=identity(dir);
                assert(prior.ino>0n&&current.isDirectory()&&['dev','ino','birthtimeNs'].every(k=>prior[k]===current[k]),
                    'Cold directory identity changed');
            }
            assert(path.dirname(stateRoot)===parent&&path.dirname(finalRoot)===directory&&!fs.existsSync(finalRoot));
            fs.renameSync(stateRoot,finalRoot);
        }else if(parent)console.error('Cold state retained pending child exit: '+stateRoot);
    }
}

function runColdCases({output,execute,selection,directory,receipt,finish,stateRoot,emptyTail}){
    if(emptyTail)return runEmptyTailSelected({output,execute,selection,directory,receipt,finish,stateRoot});
    const positive=execute('cold-positive',path.join(directory,'Fixture.exe'),['candidate-selected',path.join(stateRoot,'s0')],directory,30000);
    assert.equal(positive.status,0,'Actual cold cases: '+path.join(output,'cold-positive.log'));
    const cases=[...(positive.stdout??'').matchAll(/^CASE (.+)$/gm)].map(match=>match[1].trim());
    assert.deepEqual(cases,['empty-schema2-host-live','durable-parent-alive','durable-unhide-fail','durable-returned','boot-owned-root','boot-root-already-unhidden','boot-unhide-not-proven','boot-virtual-on','manual-off','boot-record-before-enumeration','boot-interrupted-after-root','boot-empty-marked-tail','boot-continuation-same-intent','boot-continuation-new-intent','family-msi-excluded','family-rog-excluded','family-onex-excluded','family-aya-excluded']);
    const summary=/RESULT selectedCases=(\d+) checks=(\d+) failed=0/.exec(positive.stdout??'');
    assert(summary);assert.equal(Number(summary[1]),cases.length);assert.equal(Number(summary[2]),44);
    const negative=execute('cold-false-pending-negative',path.join(directory,'Fixture.exe'),['baseline-hostlive',path.join(stateRoot,'s1')],directory,30000);
    assert.equal(negative.status,23,'Original false-pending counterexample must fail semantically');
    assert.deepEqual([...(negative.stdout??'').matchAll(/^FAIL (.+)$/gm)].map(match=>match[1].trim()),['empty-schema2-host-live-must-not-create-pending']);
    // Separate from the fixed historical GPD set. Reuse the same inert
    // binary, but never reuse a writer directory or its previous receipts.
    const ally=execute('cold-ally-x',path.join(directory,'Fixture.exe'),['candidate-ally-x',path.join(stateRoot,'s2')],directory,30000);
    assert.equal(ally.status,0,'RC72LA cold return: '+path.join(output,'cold-ally-x.log'));
    const legacyCases=['end-session','abnormal','no-cli','old-returned','wrong-birth','no-issued','foreign-ledger',
        'revision-changed','unrelated-leaf','already-modern','no-end','live-owner','dirty-tail','wrong-port','inverse',
        'unknown-ancestry','foreign-root-hide','target-present','held-writer','late-leaf','retry-unhide','lost-ack','sleep-gap','visible-again','retry-budget'];
    const allyNames=run=>{
        assert.match(run.stdout,/RESULT legacyAllyCases=25 checks=41 failed=0/);
        const names=[...run.stdout.matchAll(/^CASE (.+)$/gm)].map(match=>match[1].trim());
        assert.deepEqual(names.slice(25),legacyCases);
        return names.slice(0,25);
    };
    const allyCases=allyNames(ally);
    assert.deepEqual(allyCases,['wrong-root','root-key','other-key','second-key','legacy','refresh','gpd-key',
        'prehidden','reserved','issued','already-clear','live','writer-busy','fail-unhide','fail-readback',
        'intent-changed','power-changed','wrong-board','gpd-board','sd-start','mismatch','wrong-history','record-locked','session-locked','boot-hold']);
    assert.match(ally.stdout,/RESULT allyXCases=25 checks=102 failed=0/);
    const xbox=execute('cold-xbox-ally-x',path.join(directory,'Fixture.exe'),['candidate-xbox-ally-x',path.join(stateRoot,'s3')],directory,30000);
    assert.equal(xbox.status,0,'RC73XA cold return: '+path.join(output,'cold-xbox-ally-x.log'));
    assert.deepEqual(allyNames(xbox),allyCases);
    assert.match(xbox.stdout,/RESULT allyXCases=25 checks=102 failed=0/);
    const sourceCopyCleanup=finish();
    const result={passed:true,cases,checks:Number(summary[2]),allyX:{cases:allyCases,checks:102},xboxAllyX:{cases:allyCases,checks:102},legacyAlly:{cases:legacyCases,checksPerBoard:41,boards:['RC72LA','RC73XA']},negative:{expectedExit:23,actualExit:negative.status,assertion:'empty-schema2-host-live-must-not-create-pending'},
        ...receipt,sourcePins:receipt.sourcePins.map(row=>({...row,path:path.relative(receipt.sourceSnapshot,row.path)})),sourceCopyCleanup};
    fs.writeFileSync(path.join(output,'cold-result.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
    return result;
}


export const coldEmptyTailCases=Object.freeze([
 'empty-tail-off-no-location','empty-tail-steamdeck-changed-location',
 'empty-tail-live-parent','empty-tail-unknown-parent','empty-tail-writers-busy',
 'empty-tail-owner-lock-held','empty-tail-machine-mismatch',
 'empty-tail-probe-power-change','empty-tail-probe-intent-change',
 'issued-tail-changed-location','issued-tail-same-location','family-msi-excluded']);
export function validateColdEmptyTailSelection(selection){
    assert(selection==='empty-tail'||selection==='baseline-empty-tail'||selection==='mutation-current-empty-tail'||
        (typeof selection==='string'&&selection.startsWith('empty-tail:')&&coldEmptyTailCases.includes(selection.slice('empty-tail:'.length))),
        'Unknown/empty cold empty-tail selector');
    return selection;
}
function buildColdConsumer({repo,workspace,execute,emptyTail}){
    const directory=path.join(workspace,'cold'),snapshot=path.join(directory,'source');
    const nativeCopy=displayOwnerDirectory(path.join(snapshot,'native'));
    const headerName='native_visibility_cold_runtime.h';
    const nativeSource=displayOwnerDirectory(path.join(repo,'native'));
    const headerSource=ordinarySource(path.join(nativeSource,headerName),'file');
    const jsonSource=ordinarySource(path.join(repo,'deps/json/json.hpp'),'file');
    const fixtureSource=ordinarySource(path.join(repo,'tools/fixtures/native_visibility_cold/fixture.cpp'),'file');
    const fullHeader=fs.readFileSync(headerSource,'utf8').replaceAll('\r\n','\n');
    const bootEntry='\nstruct InputHostBootConfigAttempt {\n';
    assert.equal(fullHeader.split(bootEntry).length,2,'Unique boot retry boundary');
    const header=fullHeader.slice(0,fullHeader.indexOf(bootEntry));
    assert(header.endsWith('    return ymcc::inputHost::nativeVisibilityReturn::pending;\n}\n'));
    const branchStart='    if(!migration && duty.paths.empty()){\n';
    const branchEnd='    const auto validScope=[&](){\n';
    const context='    const Context context=bootContext?*bootContext:Context{currentPowerGeneration(),g_inputHostVirtualIntentRevision.load(std::memory_order_acquire),';
    const guard='if(!currentScope(recordedStartup) || !ymcc::inputHost::targetReturnRuntime::physicalWritersQuiescent())';
    assert.equal(header.split(context).length,2,'Unique actual cold Context anchor');
    const bodies={
        'candidate_cold.h':header,
        'baseline_cold.h':header.replace(context,'    pending=true; // historical false debt before live-context rejection\n'+context),
    };
    if(emptyTail){
        assert.equal(header.split(branchStart).length,2);assert.equal(header.split(branchEnd).length,2);
        assert.equal(header.split(guard).length,2);
        const begin=header.indexOf(branchStart),end=header.indexOf(branchEnd,begin);
        assert(end>begin&&header.slice(begin,end).includes(guard));
        bodies['before_empty_tail_cold.h']=header.slice(0,begin)+header.slice(end);
        bodies['current_removed_empty_tail_cold.h']=header.replace(guard,'if(!ymcc::inputHost::targetReturnRuntime::physicalWritersQuiescent())');
    }
    fs.mkdirSync(snapshot,{recursive:true});
    fs.cpSync(nativeSource,nativeCopy,{recursive:true,errorOnExist:true,force:false,filter:source=>Boolean(ordinarySource(source))});
    const copiedDirectories=inventorySourceCopies(nativeCopy);
    fs.mkdirSync(path.join(snapshot,'deps/json'),{recursive:true});
    fs.copyFileSync(jsonSource,path.join(snapshot,'deps/json/json.hpp'));
    fs.copyFileSync(fixtureSource,path.join(snapshot,'fixture.cpp'));
    assert.equal(fs.readFileSync(path.join(nativeCopy,headerName),'utf8').replaceAll('\r\n','\n'),fullHeader,
        'Cold source changed during snapshot');
    for(const [name,body] of Object.entries(bodies))fs.writeFileSync(path.join(snapshot,name),body,{flag:'wx'});
    const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    const sourcePins=[...Object.keys(bodies),'fixture.cpp',path.join('native',headerName)]
        .map(name=>({path:path.join(snapshot,name),sha256:hash(path.join(snapshot,name))}));
    const argumentsList=['/nologo','/std:c++20','/EHsc','/utf-8','/W4','/Od','/MD',...(emptyTail?['/DYMCC_NATIVE_VISIBILITY_EMPTY_TAIL_TEST']:[]),
        '/I'+snapshot,'/I'+path.join(snapshot,'native'),'/I'+path.join(snapshot,'deps/json'),path.join(snapshot,'fixture.cpp'),
        '/Fo'+path.join(directory,'fixture.obj'),'/Fe'+path.join(directory,'Fixture.exe'),'/sourceDependencies',path.join(directory,'dependencies.json')];
    const command=calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat')+
        'where cl.exe > toolpaths.txt\r\nwhere link.exe >> toolpaths.txt\r\ncl '+argumentsList.map(value=>'"'+value+'"').join(' ')+'\r\nexit /b %errorlevel%\r\n';
    fs.writeFileSync(path.join(directory,'build.cmd'),command,{flag:'wx'});
    const build=execute(emptyTail?'cold-empty-tail-build':'cold-build','cmd.exe',['/d','/c',path.join(directory,'build.cmd')],directory,120000);
    assert.equal(build.status,0,'Actual selected cold consumer compile');
    const deps=JSON.parse(fs.readFileSync(path.join(directory,'dependencies.json'),'utf8').replace(/^\uFEFF/,''));
    const inputs=[...new Set([deps.Data.Source,...deps.Data.Includes])].map(file=>({path:file,sha256:hash(file)}));
    const tools=fs.readFileSync(path.join(directory,'toolpaths.txt'),'utf8').trim().split(/\r?\n/).map(file=>({path:file,sha256:hash(file)}));
    const exe=path.join(directory,'Fixture.exe');
    const executable={path:exe,sha256:hash(exe)};
    const pins=[...sourcePins,...inputs,...tools,executable];
    return {directory,receipt:{sourcePins,actualCompilerInputs:inputs,tools,arguments:argumentsList,sourceSnapshot:snapshot,
        executable,bootRetryEntryCompiled:false,realDeviceIo:false,hardwarePassed:false,productMainExecuted:false},finish(){
        for(const row of pins)assert.equal(hash(row.path),row.sha256,'Cold input changed: '+row.path);
        return pruneUnusedCopies(copiedDirectories,pins);
    }};
}

function ordinarySource(file,kind){
    const entry=fs.lstatSync(file);
    assert((entry.isFile()||(!kind&&entry.isDirectory()))&&!entry.isSymbolicLink()&&
        path.relative(file,fs.realpathSync.native(file))==='', 'Cold fixture source is redirected or not an ordinary input: '+file);
    return file;
}

function runEmptyTailSelected({output,execute,selection,directory,receipt,finish,stateRoot}){
    const scopes=selection==='empty-tail'?['empty-tail','baseline-empty-tail','mutation-current-empty-tail']:[selection];
    const executions=[];
    for(const scope of scopes){
        const run=execute('cold-'+scope.replaceAll(':','-'),path.join(directory,'Fixture.exe'),[scope,path.join(stateRoot,'s'+executions.length)],directory,30000);
        const expectedExit=scope==='baseline-empty-tail'||scope==='mutation-current-empty-tail'?23:0;
        assert.equal(run.status,expectedExit,'Selected original cold consumer semantics');
        const cases=[...(run.stdout??'').matchAll(/^CASE (.+)$/gm)].map(row=>row[1].trim());
        const pass=[...(run.stdout??'').matchAll(/^PASS (.+)$/gm)].map(row=>row[1].trim());
        const fail=[...(run.stdout??'').matchAll(/^FAIL (.+)$/gm)].map(row=>row[1].trim());
        const expectedCases=scope==='empty-tail'?coldEmptyTailCases:scope==='baseline-empty-tail'?[coldEmptyTailCases[0]]:
            scope==='mutation-current-empty-tail'?['empty-tail-probe-power-change']:[scope.slice('empty-tail:'.length)];
        assert.deepEqual(cases,expectedCases);
        if(expectedExit)assert.deepEqual(fail,[scope==='baseline-empty-tail'?'current-empty-or-issued-tail-must-complete':'unsafe-empty-or-issued-tail-must-refuse']);
        else{
            assert.deepEqual(fail,[]);
            const summary=/RESULT selectedCases=(\d+) checks=(\d+) failed=0/.exec(run.stdout??'');
            assert(summary);assert.equal(Number(summary[1]),cases.length);assert.equal(Number(summary[2]),pass.length);
            if(scope==='empty-tail')assert.equal(pass.length,50);
        }
        executions.push({selection:scope,expectedExit,actualExit:run.status,cases,checks:pass,failed:fail});
    }
    const sourceCopyCleanup=finish();
    const result={passed:true,selection,cases:executions[0].cases,checks:executions[0].checks.length,executions,
        ...receipt,sourceCopyCleanup,beforeGeneratedFromNewBranchOnly:true};
    fs.writeFileSync(path.join(output,'cold-empty-tail-result.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
    return result;
}

function inventorySourceCopies(root){
    const directories=[];
    function visit(dir){
        const identity=fs.lstatSync(displayOwnerDirectory(dir),{bigint:true});
        const files=[];
        for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
            const file=path.join(dir,entry.name);
            if(entry.isDirectory())visit(file);
            else if(entry.isFile())files.push({file,identity:fs.lstatSync(file,{bigint:true})});
        }
        directories.push({dir,identity,files});
    }
    visit(root);
    return directories;
}

function pruneUnusedCopies(directories,pins){
    // Keep compiler inputs and explicit pins; unlink only unchanged files recorded in this run's copy.
    const retained=new Set(pins.map(row=>fs.realpathSync.native(row.path).toLowerCase()));
    const sourceCopyCleanup={files:0,bytes:0};
    const sameIdentity=(a,b)=>['dev','ino','birthtimeNs','mtimeNs','size'].every(key=>a[key]===b[key]);
    const unused=[];
    for(const {dir,identity,files} of directories){
        const owner=fs.lstatSync(displayOwnerDirectory(dir),{bigint:true});
        assert(sameIdentity(identity,owner),'Cold source copy changed before cleanup: '+dir);
        for(const {file,identity:copied} of files){
            if(retained.has(file.toLowerCase()))continue;
            const current=fs.lstatSync(file,{bigint:true});
            assert(current.isFile()&&current.nlink===1n&&sameIdentity(copied,current),'Cold copied input changed: '+file);
            unused.push({dir,file,identity:current});
        }
    }
    for(const {dir,file,identity} of unused){
        displayOwnerDirectory(dir);
        const current=fs.lstatSync(file,{bigint:true});
        assert(current.isFile()&&current.nlink===1n&&sameIdentity(identity,current),'Cold copied input changed: '+file);
        fs.unlinkSync(file);
        sourceCopyCleanup.files++;
        sourceCopyCleanup.bytes+=Number(current.size);
    }
    return sourceCopyCleanup;
}
