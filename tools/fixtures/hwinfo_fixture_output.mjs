import crypto from 'node:crypto';
import {AsyncLocalStorage} from 'node:async_hooks';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {createFixtureCaseScratch,displayOwnerDirectory,fixtureScratchParent,requestedBootOutput} from '../boot_modes_fixture/harness.mjs';

const workspace = 'G:\\YeManCC-Work';
const mainline = path.join(workspace, 'Mainline', 'YeManCC-source', 'YeManCC');
const storage = path.join(workspace, 'Testing', 'YMCC', 'Evidence', 'Build', 'Sim');
const admitted = ['Runs','Temp'].map(name => path.join(storage,name));

function isChild(parent, candidate) {
    const relative = path.relative(parent, candidate);
    return relative !== '' && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`);
}

function checkEntry(entry, directory) {
    const info = fs.lstatSync(entry);
    // Windows can report a zero-link regular file during removal. Only
    // an actual ENOENT on a second lookup qualifies as a vanished entry.
    // Never accept a replacement, a hard link, or a redirected path.
    if (!directory && info.isFile() && !info.isSymbolicLink() && info.nlink === 0)
        fs.lstatSync(entry);
    const reason = info.isSymbolicLink() ? 'symlink'
        : (directory ? !info.isDirectory() : !info.isFile()) ? 'kind'
        : !directory && info.nlink !== 1 ? 'links=' + info.nlink
        : path.relative(entry, fs.realpathSync.native(entry)) !== '' ? 'resolved-path' : '';
    if (reason) {
        throw new Error(`HWiNFO fixture refuses redirected or unexpected output: [${reason}] ${entry}`);
    }
    return info;
}

function checkDirectory(dir) {
    const parent = path.dirname(dir);
    if (parent !== dir) checkDirectory(parent);
    checkEntry(dir, true);
}

export function checkContents(root, limits) {
    let bytes = 0, entries = 1, files = 0;
    const pending = [root];
    while (pending.length) {
        const dir = pending.pop();
        checkEntry(dir, true);
        let handle;
        try { handle = fs.opendirSync(dir); }
        catch (error) {
            // Some Windows opendir failures omit error.path. Supply only
            // the exact directory passed above so the sampler can distinguish
            // a disappearing child from loss of its own slot.
            if (error.code === 'ENOENT' && !error.path && path.isAbsolute(dir)) error.path = dir;
            throw error;
        }
        try {
            for (let entry; (entry = handle.readSync());) {
                entries++;
                if (limits && entries > limits.runEntries) throw Error('FIXTURE_STORAGE_RUN_ENTRIES');
                const filename = path.join(dir, entry.name);
                const info = checkEntry(filename, entry.isDirectory());
                if (entry.isDirectory()) pending.push(filename);
                else {
                    files++;
                    bytes += info.size;
                    if (limits && bytes > limits.runBytes) throw Error('FIXTURE_STORAGE_RUN_BYTES');
                }
            }
        } finally {
            handle.closeSync();
        }
    }
    return {bytes,files,entries};
}

// Standalone writers share the managed storage reservation policy.
// Run.ps1 already reserves space and watches its managed descendants.
function standaloneLimits(temp,profile) {
    const powershell=path.join(workspace,'Environment/Toolchains/PowerShell/7.4.6/pwsh.exe');
    const query = childProcess.spawnSync(powershell, [
        '-NoLogo','-NoProfile','-NonInteractive','-Command',
        "$ErrorActionPreference='Stop'\n. ./tools/ymcc_sim/optimization/fixture-storage.ps1\nGet-FixtureStorageStatus -CheckWriters"+
        (['committed-delivery','boot','browser','monitor-native','monitor-report','hud-module','standalone-output','native-scratch','snapshot'].includes(profile)?' -ScratchProfile '+profile:'')+
        ' | ConvertTo-Json -Compress -Depth 4',
    ], {
        cwd: mainline, windowsHide: true, timeout: 15000, maxBuffer: 65536, encoding: 'utf8',
        env: {...process.env, TEMP: temp, TMP: temp, TMPDIR: temp, PSModuleAnalysisCachePath: 'NUL', POWERSHELL_TELEMETRY_OPTOUT: '1'},
    });
    if (query.error) throw query.error;
    if (query.status !== 0) throw Error('FIXTURE_STORAGE_QUERY_FAILED: ' + query.stderr.slice(-500));
    const {policy, canReserveRun, blockedBy, writerMutex, standaloneWriter} = JSON.parse(query.stdout);
    if (writerMutex !== 'absent') throw Error('FIXTURE_STORAGE_BUSY: managed writer');
    if (standaloneWriter !== 'present') throw Error('FIXTURE_STORAGE_WRITER_NOT_VISIBLE');
    if (canReserveRun !== true) throw Error('FIXTURE_STORAGE_RESERVATION_DENIED: ' + blockedBy);
    if (policy?.root !== storage || ![policy.runBytes,policy.runEntries,policy.minimumFreeBytes].every(n => Number.isSafeInteger(n) && n > 0)) {
        throw Error('FIXTURE_STORAGE_INVALID_POLICY');
    }
    return policy;
}

const standaloneScope = new AsyncLocalStorage();
export function withStandaloneWriter(action) {
    return reserveStandaloneWriter(action,'default');
}
export function withStandaloneOutputWriter(action,{nativeScratch=false}={}) {
    if(process.env.YMCC_SIM_MANAGED_RUN) {
        fixtureScratchParent();
        return action();
    }
    return reserveStandaloneWriter(action,nativeScratch?'native-scratch':'standalone-output');
}
export function withRetentionSnapshotWriter(action) {
    if(process.env.YMCC_SIM_MANAGED_RUN) throw Error('Standalone retention check only');
    return reserveStandaloneWriter(action,'snapshot');
}
export function withBrowserScratchWriter(action) {
    return reserveStandaloneWriter(action,'browser');
}
function reserveStandaloneWriter(action,profile) {
    const temp = fixtureScratchParent();
    const file = path.join(storage,'.monitor-writer.lock');
    // Same tested Windows _O_TEMPORARY and UV_FS_O_EXLOCK ABI as openCacheLock.
    const owned = process.platform === 'win32' && process.version === 'v22.14.0' && process.versions.uv === '1.49.2';
    const flags = owned ? fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | 0x40 | 0x10000000 : 'wx';
    let fd;
    try { fd = fs.openSync(file,flags); }
    catch (cause) {
        if (['EEXIST','EPERM','EACCES','EBUSY'].includes(cause.code)) throw Error('FIXTURE_STORAGE_BUSY: standalone monitor writer',{cause});
        throw cause;
    }
    let identity, reservation;
    function release() {
        if (reservation) reservation.active = false;
        fs.closeSync(fd);
        if (owned || !identity) return;
        checkDirectory(storage);
        const current = fs.lstatSync(file,{bigint:true});
        if (!current.isFile() || current.nlink !== 1n || current.dev !== identity.dev ||
            current.ino !== identity.ino || current.birthtimeNs !== identity.birthtimeNs || current.size !== 0n) {
            throw Error('FIXTURE_STORAGE_WRITER_CHANGED');
        }
        fs.unlinkSync(file);
    }
    return withFinalCheck(() => {
        identity = fs.fstatSync(fd,{bigint:true});
        reservation = {limits:standaloneLimits(temp,profile), active:true};
        return standaloneScope.run(reservation, action, reservation.limits, fd);
    },release);
}

export function resolveHwinfoOutput(explicit) {
    const output = displayOwnerDirectory(explicit);
    // Generated PowerShell uses these paths in single-quoted literals.
    if (output.includes("'") || !admitted.some(base => isChild(base, output))) throw Error('FIXTURE_STORAGE_OUTPUT_ESCAPE');
    if (process.env.YMCC_SIM_MANAGED_RUN) {
        const parent = fixtureScratchParent();
        if (!isChild(parent, output)) throw Error('FIXTURE_STORAGE_OUTPUT_ESCAPE');
        checkDirectory(parent);
    }
    return output;
}

export function fixtureBrowserExecutable(override) {
    let roots = ['monitor-historical-browser-20261213-intake/browsers','WakePasswordPw-20261207']
        .map(folder=>path.join(workspace,'Temp',folder,'chromium_headless_shell-1194/chrome-win'));
    if (override) {
        if (!path.isAbsolute(override)) throw Error('Expected absolute browser path');
        displayOwnerDirectory(path.dirname(override));
        const requested = resolveHwinfoInput(override);
        const known = roots.find(base=>path.relative(base,path.dirname(requested))==='');
        if (!known) return requested; // Other workspace browsers have their own version.
        if (path.basename(requested).toLowerCase()!=='headless_shell.exe')
            throw Error('Expected pinned Chromium 1194 executable');
        roots = [known]; // Explicit selection must never silently switch to the other copy.
    }
    // Match the recovery check's local Chromium 1194 baseline. Ignore mutable debug.log.
    const files = [
        ['headless_command_resources.pak',2923,'30492fa7b28eb3a646b91a00d060741c58052900ec783fbd178660a39c3b77a2'],
        ['headless_lib_data.pak',745878,'602f801db3b57f890a50ab1cf736699b6a8e52ad335c69ca25cdc3ef3070c269'],
        ['headless_lib_strings.pak',3796557,'2edcc6e5565f8cd2e65accac9e15ad5368c8f1c5329b2726f0708963afa720fe'],
        ['headless_shell.exe',181659136,'ed19d88b4486c39c0265b0c07cbf1d6835d06069e600bede1adb09db0df46c8e'],
        ['icudtl.dat',10467680,'5070de99fbd8a48378543511fb7a072f85bf36f94b4f4e1d420d54be1435d6f1'],
        ['libEGL.dll',503296,'2e23d408855c6fcc645b33dccc632bc480aef7bbaaaef56c6f55d6150d71c663'],
        ['libGLESv2.dll',7996416,'244a76b36d621bd9ab5c92845714bf130e32b4701637b9ab54dcdc111d204c6d'],
        ['v8_context_snapshot.bin',712401,'b2597ec3602a9ce48e00dad39d046757a79c63064afcbfac8bf35427f985ac4d'],
        ['vk_swiftshader_icd.json',106,'32d83ff113fef532a9f97e0d2831f8656628ab1c99e9060f0332b1532839afd9'],
        ['vk_swiftshader.dll',5403648,'8287a96d447fc1554ee023cd4b46452dfe54d71ee9f5a1ca55325fc765e6e4b1'],
        ['vulkan-1.dll',923648,'894c53b7e71b1d3e34a702ed40aafc5a753f979371f6c5dac7782d1a5ec5fb90'],
        ['resources/inspector_overlay/inspector_overlay_resources.grd',496,'5bbd199200f04f0d8d5866ca4faf215cdd49376b8698ac18183ae50046b79f30'],
        ['resources/inspector_overlay/main.js',77307,'9a50e923362fc9aa3bcdbb23a1a7a18655af33f44dafc85ec81be53b6101f5f4'],
    ];
    const buffer = Buffer.allocUnsafe(256*1024);
    const errors = [];
    for (const base of roots) {
        try {
            checkDirectory(base);
            checkDirectory(path.join(base,'resources/inspector_overlay'));
            for (const [leaf,size,digest] of files) {
                const file = path.join(base,leaf);
                checkEntry(file,false); const before=fs.lstatSync(file,{bigint:true});
                const matches = st => st.size===BigInt(size) && st.ino===before.ino && st.birthtimeNs===before.birthtimeNs &&
                    st.mtimeNs===before.mtimeNs && st.ctimeNs===before.ctimeNs && st.nlink===1n;
                if (!matches(before)) throw Error('Browser file size mismatch: '+file);
                const hash = crypto.createHash('sha256');
                const fd = fs.openSync(file,'r');
                try {
                    if (!matches(fs.fstatSync(fd,{bigint:true}))) throw Error('Browser file replaced: '+file);
                    for (let left=size; left>0;) {
                        const n=fs.readSync(fd,buffer,0,Math.min(buffer.length,left),null);
                        if (!n) throw Error('Truncated browser file: '+file);
                        hash.update(buffer.subarray(0,n));
                        left-=n;
                    }
                    if (!matches(fs.fstatSync(fd,{bigint:true}))) throw Error('Browser file changed: '+file);
                } finally { fs.closeSync(fd); }
                if (!matches(fs.lstatSync(file,{bigint:true})) || hash.digest('hex')!==digest)
                    throw Error('Browser baseline mismatch: '+file);
            }
            return path.join(base,'headless_shell.exe');
        } catch (error) { errors.push(error); }
    }
    throw new AggregateError(errors,'No complete local fixture browser');
}

export function resolveHwinfoInput(source) {
    const baseline = path.resolve(source);
    if (!isChild(workspace, baseline)) throw new Error('Historical HWiNFO input must be inside the workspace');
    if (!fs.existsSync(baseline)) throw new Error(`Historical HWiNFO input is missing: ${baseline}`);
    checkDirectory(path.dirname(baseline));
    checkEntry(baseline, false);
    return baseline;
}

// Parse the same bytes that passed verification. No second open of a mutable path.
export function readPinnedMonitorJson(source, size, digest) {
    const file = resolveHwinfoInput(source);
    if (!Number.isSafeInteger(size) || size <= 0 || size > 1024 * 1024 ||
        fs.statSync(file).size !== size) throw Error('MONITOR_INPUT_SIZE: ' + file);
    const bytes = Buffer.alloc(size + 1);
    const fd = fs.openSync(file, 'r');
    try {
        let used = 0;
        while (used < bytes.length) {
            const count = fs.readSync(fd, bytes, used, bytes.length - used, null);
            if (!count) break;
            used += count;
        }
        if (used !== size) throw Error('MONITOR_INPUT_SIZE: ' + file);
    } finally {
        fs.closeSync(fd);
    }
    const data = bytes.subarray(0, size);
    if (crypto.createHash('sha256').update(data).digest('hex') !== digest)
        throw Error('MONITOR_INPUT_SHA256: ' + file);
    return JSON.parse(data.toString('utf8'));
}

export function resolveHwinfoBaseline(source, expectedSha256) {
    const baseline = resolveHwinfoInput(source);
    const actualSha256 = crypto.createHash('sha256').update(fs.readFileSync(baseline)).digest('hex');
    if (actualSha256 !== expectedSha256) {
        throw new Error(`Historical HWiNFO SHA-256 mismatch: ${baseline} (expected ${expectedSha256}, got ${actualSha256})`);
    }
    return baseline;
}

function archiveBootFailure(scratch,owner,budget) {
    // A fixed ZIP timestamp alone would conflate different invocations.
    const key=crypto.createHash('sha256').update(JSON.stringify(['boot',process.argv.slice(1)])).digest('hex');
    return archiveScratchFailure(scratch,owner,budget,false,key);
}

export function archiveBrowserFailure(scratch,owner,budget,failure) {
    if (path.dirname(scratch.root)!==owner || !/^scratch-[a-z0-9]{6}$/i.test(path.basename(scratch.root)) ||
        !/^boot-file-ui-[a-z0-9]{6}$/i.test(path.basename(owner))) throw Error('Invalid browser scratch');
    const key=crypto.createHash('sha256').update(JSON.stringify([process.argv.slice(1),failure?.code,failure?.message])).digest('hex');
    return archiveScratchFailure(scratch,owner,budget,true,key);
}

// Call under the standalone writer reservation. Never rewrite prior evidence.
export function matchingBootArchive(owner,data) {
    const parent=path.dirname(owner);
    checkDirectory(parent);
    for(const name of fs.readdirSync(parent)){
        if(!/^hwinfo-boot-[a-z0-9]{6}$/i.test(name)||name===path.basename(owner))continue;
        const dir=path.join(parent,name),candidate=path.join(dir,'failure.zip');
        checkDirectory(dir);
        if(!fs.lstatSync(candidate,{throwIfNoEntry:false}))continue;
        if(checkEntry(candidate,false).size===data.length&&fs.readFileSync(candidate).equals(data))return candidate;
    }
    return null;
}

function archiveScratchFailure(scratch,owner,{writeFailureArchive,archivePowerShell,archiveEnvironment},browser,key) {
    const remaining=Number(process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS??Infinity)-Date.now();
    if(!(remaining>3000))throw Error('Insufficient archive time');
    const work=scratch.root;
    const packer=path.join(mainline,'tools/ymcc_sim/global/decky-update-recovery/pack-failure.ps1');
    const child=childProcess.spawnSync(archivePowerShell,['-NoProfile','-NonInteractive','-File',packer,'-Run',work,'-Boot',...(key?['-FailureKey',key]:[])],
        {cwd:owner,env:archiveEnvironment(owner),encoding:'utf8',windowsHide:true,timeout:Math.min(15000,remaining-2000),maxBuffer:24*1024*1024});
    if(child.error||child.status!==0)throw Error('Fixture failure packer unavailable');
    const {archive,files,sha256}=JSON.parse(child.stdout);
    const data=Buffer.from(archive,'base64');
    const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex').toUpperCase();
    if(data.length>16*1024*1024||hash(data)!==sha256||!(browser?Object.keys(files).length:files['boot-modes-runtime.json']))throw Error('Invalid fixture archive');
    let dest=path.join(owner,'failure.zip');
    checkDirectory(owner);
    // Only a byte-identical assertion archive with the same entry point and
    // failure key is reusable. Original evidence is never replaced.
    if(browser&&key&&!process.env.YMCC_SIM_MANAGED_RUN){
        const parent=path.dirname(owner);
        const store=path.join(parent,'browser-failures');
        const fixed=path.join(store,sha256+'.zip');
        const existing=fs.lstatSync(store,{throwIfNoEntry:false});
        if(existing)checkDirectory(store);
        if(existing&&fs.lstatSync(fixed,{throwIfNoEntry:false})){
            const stat=checkEntry(fixed,false);
            if(stat.size!==data.length||!fs.readFileSync(fixed).equals(data))throw Error('Browser archive digest mismatch');
            dest=fixed;
        }
        // Retain compatibility with evidence written before the shared directory.
        if(dest!==fixed)for(const name of fs.readdirSync(parent)){
            if(!/^boot-file-ui-[a-z0-9]{6}$/i.test(name)||name===path.basename(owner))continue;
            const candidate=path.join(parent,name,'failure.zip');
            checkDirectory(path.dirname(candidate));
            const stat=fs.lstatSync(candidate,{throwIfNoEntry:false});
            if(!stat||stat.size!==data.length||!stat.isFile()||stat.nlink!==1)continue;
            checkEntry(candidate,false);
            if(fs.readFileSync(candidate).equals(data)){dest=candidate;break;}
        }
        if(path.dirname(dest)===owner){
            if(!existing)fs.mkdirSync(store);
            checkDirectory(store);
            writeFailureArchive(fixed,data);
            dest=fixed;
        }
    }
    if(!browser&&key&&!process.env.YMCC_SIM_MANAGED_RUN)
        dest=matchingBootArchive(owner,data)??dest;
    if(path.dirname(dest)===owner)writeFailureArchive(dest,data);
    const identity=file=>{
        const stat=fs.lstatSync(file,{bigint:true});
        return [stat.dev,stat.ino,stat.birthtimeNs,stat.ctimeNs,stat.mtimeNs,stat.size,stat.nlink].join(':');
    };
    const saved=identity(dest);
    const verified=new Map();
    const verify=(dir,prefix='')=>{
        checkDirectory(dir);
        verified.set(dir,identity(dir));
        let count=0;
        for(const name of fs.readdirSync(dir)){
            const file=path.join(dir,name);
            const stat=fs.lstatSync(file);
            if(stat.isDirectory()&&!stat.isSymbolicLink())count+=verify(file,prefix+name+'/');
            else {
                checkEntry(file,false);
                const id=identity(file);
                if(!files[prefix+name]||stat.size>64*1024*1024||hash(fs.readFileSync(file))!==files[prefix+name])
                    throw Error('Boot evidence changed');
                verified.set(file,id);
                count++;
            }
        }
        return count;
    };
    if(verify(work)!==Object.keys(files).length)throw Error('Boot member count changed');
    checkEntry(dest,false);
    if(hash(fs.readFileSync(dest))!==sha256)throw Error('Boot archive readback failed');
    scratch.remove(()=>{
        for(const [file,id] of verified){
            if(identity(file)!==id)throw Error('Boot evidence replaced before cleanup');
        }
        if(identity(dest)!==saved)throw Error('Boot archive replaced before cleanup');
    });
    return dest;
}

// Parse first, without creating the requested directory. Keep the native
// Windows spelling used by the original boot receipts and child arguments.
export function withBootFixtureOutput(args,run,{ephemeral=false}={}) {
    const requested=ephemeral?null:requestedBootOutput(args);
    let retain=false;
    return withHwinfoFixtureOutput(requested,'boot',async (dir,_env,_measure,writer) => {
        const owner=requested??path.resolve(dir);
        let scratch,budget,reused=false;
        if(ephemeral){
            budget=await import('./fixture_failure_budget.mjs');
            budget.checkScratchBudget(owner,'boot');
            scratch=createFixtureCaseScratch(owner);
            retain=true;
        }
        const output=scratch?.root??owner;
        const keys=['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'];
        const prior=keys.map(key=>process.env[key]);
        try {
            for(const key of keys) process.env[key]=output;
            const result=await run(output,writer,ephemeral?()=>{
                _measure(output);
                const saved=archiveBootFailure(scratch,owner,budget);
                reused=path.dirname(saved)!==owner;
                return saved;
            }:undefined);
            retain=ephemeral&&result!==true&&!(reused&&fs.readdirSync(owner).length===0);
            return result;
        } finally {
            keys.forEach((key,i)=>{
                if(prior[i]===undefined) delete process.env[key];
                else process.env[key]=prior[i];
            });
        }
    },{retainScratch:()=>retain});
}

export function monitorReportJson(report, {trailingNewline = false} = {}) {
    const json = JSON.stringify(report, null, 2);
    if (json === undefined) throw Error('FIXTURE_STORAGE_INVALID_REPORT');
    const text = trailingNewline ? json + '\n' : json;
    if (Buffer.byteLength(text, 'utf8') > 1024 * 1024) throw Error('FIXTURE_STORAGE_FILE_BYTES: monitor report');
    return text;
}

// Keep a data URL's entire encoded bundle out of Node error stacks.
export function importMonitorBundle(result, name) {
    if (!/^[a-z0-9-]{1,64}$/.test(name)) throw Error('Invalid monitor bundle name');
    const source = result.outputFiles[0].text + '\n//# sourceURL=' + name + '.mjs\n';
    return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}

// For write:false builds with in-memory imports only. Never allocate a scratch
// directory or silently recreate a deleted managed run for a read-only check.
let modelRunning=false;
// One fresh directory and one size-checked JSON report. Existing directories
// can hold other evidence and retain the normal standalone accounting.
const singleReportModels=new Set([
    'monitor-templates','read-metadata','fast-gate','global-adapter','read-stop-race','read-session-retirement',
    'read-source-reuse','owned-arrays','immutable-packets','invalid-payload-cache',
    'feed-subscription-identity','parse-reuse-consumer','memory-sparse-consumer',
]);
export async function withMonitorModelOutput(explicit,prefix,run) {
    // The esbuild service inherits process.env on startup, including when
    // the caller explicitly keeps a report. Do not race environment restores.
    if(modelRunning)throw Error('FIXTURE_STORAGE_BUSY: monitor model');
    const execute=async (out,...args)=>{
        const dir=out?path.resolve(out):monitorMemoryTemp();
        const keys=['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'];
        const old=keys.map(key=>process.env[key]);
        try {
            for(const key of keys)process.env[key]=dir;
            return await run(out,...args);
        } finally {
            keys.forEach((key,i)=>{if(old[i]===undefined)delete process.env[key];else process.env[key]=old[i]});
        }
    };
    modelRunning=true;
    try {
        if(!explicit)return await execute(null);
        const target=resolveHwinfoOutput(explicit);
        if(!fs.existsSync(target)){
            checkDirectory(path.dirname(target));
            return await freshOutput(target,execute,singleReportModels.has(prefix)?'monitor-report':'standalone-output');
        }
        return await withHwinfoFixtureOutput(target,prefix,execute);
    } finally {
        modelRunning=false;
    }
}

export function monitorMemoryTemp() {
    if (path.relative(mainline, process.cwd()) !== '') throw new Error('Run from the sole workspace mainline');
    checkDirectory(mainline);
    // A standalone memory build only needs the path, not an existing Sim tree.
    // Managed builds must still validate their live run before importing code.
    return process.env.YMCC_SIM_MANAGED_RUN ? fixtureScratchParent() : displayOwnerDirectory(storage);
}

// Shared text-only cache. Never cache a VM, its dependencies or exports.
// Account for the loader, JSX mode and exact input, including fault variants.
const compiledText=new Map();
const maxTextUnits=4*1024*1024;
let textUnits=0;
export function compileFixtureText(transform,text,loader,jsx){
    const dir=monitorMemoryTemp();
    if(typeof loader!=='string'||typeof jsx!=='boolean')throw TypeError('Invalid fixture compiler options');
    const prefix=JSON.stringify([loader,jsx])+':';
    const key=typeof text==='string' && text.length+prefix.length<=maxTextUnits ? prefix+text : null;
    if(key && compiledText.get(key)?.transform===transform)return compiledText.get(key).code;
    const keys=['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'];
    const saved=keys.map(k=>process.env[k]);
    let code;
    try {
        for(const k of keys)process.env[k]=dir;
        code=transform(text,{loader,format:'cjs',...(jsx?{jsxFactory:'SP_REACT.createElement',jsxFragment:'SP_REACT.Fragment'}:{})}).code;
    } finally {
        keys.forEach((k,i)=>{if(saved[i]===undefined)delete process.env[k];else process.env[k]=saved[i];});
    }
    if(typeof code!=='string')throw TypeError('Invalid fixture compiler output');
    if(!key || key.length+code.length>maxTextUnits)return code;
    const retire=k=>{
        textUnits-=k.length+compiledText.get(k).code.length;
        compiledText.delete(k);
    };
    if(compiledText.has(key))retire(key);
    while(compiledText.size>=128 || textUnits+key.length+code.length>maxTextUnits)
        retire(compiledText.keys().next().value);
    // A slice can retain an entire source file. Copy only on insertion;
    // UTF-16 preserves even unpaired surrogates in negative fixtures.
    const detach=value=>Buffer.from(value,'utf16le').toString('utf16le');
    compiledText.set(detach(key),{transform,code:detach(code)});
    textUnits+=key.length+code.length;
    return code;
}

const compactMonitorNative=new Set(['top-string','top-payload','detail-backpressure','parse-reuse-after','parse-reuse-before','amd-csv-after','amd-csv-before','amd-d3d-used','text-routing-bounds','gpu-active-copy','gpu-active-slots','fold-length','fold-search','sensor-classification','gpu-family-routing','cpu-unit-gates']);

// Keep profile admission and fixed scratch ownership on the same list.
const monitorNativeSlots=new Set([...compactMonitorNative,...['voltage','gpu','memory','gpu-memory-evidence','game-lifetime','hud-continuity-native','fps1-bound','fps1-proof','fps-publisher','battery-publisher','session-cleanup','detail-bounds','process-exclusions','snapshot-envelope','sleep-api','health-relay','detail-routing','control-feed','underlay-reader']]);

export function retireMonitorScratch(scratch,measure){
    return withFinalCheck(()=>measure(scratch.root),()=>scratch.remove());
}

export function withHwinfoFixtureOutput(explicit, prefix, run, { logCleanup = console.log, retainScratch } = {}) {
    if (path.relative(mainline, process.cwd()) !== '') throw new Error('Run the HWiNFO fixture from the sole workspace mainline');
    checkDirectory(mainline);
    if (explicit) {
        const output = resolveHwinfoOutput(explicit);
        if (!process.env.YMCC_SIM_MANAGED_RUN) {
            const profile=compactMonitorNative.has(prefix)?'monitor-native':['hud-host','hud-carrier'].includes(prefix)?'hud-module':'standalone-output';
            return reserveStandaloneWriter((limits,writer) => runFixture(output,prefix,run,logCleanup,limits,writer),profile);
        }
        return runFixture(output,prefix,run,logCleanup);
    }
    if (process.env.YMCC_SIM_MANAGED_RUN) return runFixture(null,prefix,run,logCleanup,undefined,undefined,retainScratch);
    // Receipt writers may await an inner scratch build. Do not reacquire their
    // lock or let a deferred callback reuse an already released reservation.
    const owner = standaloneScope.getStore();
    const scratch = (limits,writer) => runFixture(null,prefix,run,logCleanup,limits,writer,retainScratch);
    const profile=monitorNativeSlots.has(prefix.toLowerCase())?'monitor-native':
        ['cold-return','settings-monitor','native-scratch'].includes(prefix.toLowerCase())?'native-scratch':prefix;
    return owner?.active ? scratch(owner.limits) : reserveStandaloneWriter(scratch,profile);
}

function protectEmptyReport(output,action){
    const created=fs.lstatSync(output,{bigint:true});
    const failed=error=>{
        try {
            checkDirectory(output);
            const current=fs.lstatSync(output,{bigint:true});
            if(current.dev!==created.dev||current.ino!==created.ino||current.birthtimeNs!==created.birthtimeNs)
                throw Error('Refusing to retire replaced report directory');
            // Only this call's empty leaf. Never remove partial evidence or parent paths.
            if(!fs.readdirSync(output).length)fs.rmdirSync(output);
        } catch(cleanup) {
            throw new AggregateError([error,cleanup],'Report run and cleanup failed: '+error.message,{cause:error});
        }
        throw error;
    };
    let result;
    try { result=action(); }
    catch(error){return failed(error);}
    return result&&typeof result.then==='function'?Promise.resolve(result).catch(failed):result;
}

export function withFreshFixtureOutput(explicit,run,{boundedOutput=false}={}) {
    return freshOutput(explicit,run,boundedOutput?'standalone-output':'default');
}

function freshOutput(explicit,run,profile) {
    const output=resolveHwinfoOutput(explicit);
    const start=(limits,writer)=>{
        checkDirectory(mainline);
        resolveHwinfoOutput(explicit);
        fs.mkdirSync(path.dirname(output),{recursive:true});
        checkDirectory(path.dirname(output));
        fs.mkdirSync(output);
        return protectEmptyReport(output,()=>runFixture(output,null,run,null,limits,writer));
    };
    if (process.env.YMCC_SIM_MANAGED_RUN) return start();
    return reserveStandaloneWriter(start,profile);
}

export function withFrameOutput(output,run,leaf='frame') {
    if (!['frame','pipe','power','msi-read','motion'].includes(leaf)) throw Error('Unknown controller output');
    const dir=resolveHwinfoOutput(output);
    if (fs.existsSync(dir)) throw Error('FIXTURE_STORAGE_FRESH_FRAME_REQUIRED');
    if (!process.env.YMCC_SIM_MANAGED_RUN && path.basename(dir)===leaf && inheritedWriter()) {
        // The controller consumer owns this reservation and measures the tree.
        checkDirectory(path.dirname(dir));
        fs.mkdirSync(dir);
        return protectEmptyReport(dir,()=>runFixture(dir,leaf,run));
    }
    return withFreshFixtureOutput(dir,run,{boundedOutput:true});
}

export function withPerformanceOutput(output,run) {
    const dir=resolveHwinfoOutput(output);
    if (!process.env.YMCC_SIM_MANAGED_RUN && path.basename(dir)==='performance-preferences-owner' && inheritedWriter()) {
        return runFixture(dir,'performance',run);
    }
    return withHwinfoFixtureOutput(output,'performance',run);
}

function inheritedWriter() {
        const lock=fs.lstatSync(path.join(storage,'.monitor-writer.lock'),{bigint:true,throwIfNoEntry:false});
        if (lock) {
            const input=fs.fstatSync(0,{bigint:true});
            // Windows can return dev=0 for path metadata on the exclusively open lock.
            const reference=fs.openSync(new URL(import.meta.url),'r');
            let volume;
            try { volume=fs.fstatSync(reference,{bigint:true}).dev; }
            finally { fs.closeSync(reference); }
            if (!lock.isFile() || !input.isFile() || !input.ino || input.ino!==lock.ino || input.dev!==volume ||
                input.birthtimeNs!==lock.birthtimeNs) throw Error('FIXTURE_STORAGE_BUSY: unrelated writer');
            return true;
        }
        return false;
}

function runFixture(explicit,prefix,run,logCleanup,limits,writer,retainScratch) {
    let output, tempRoot;
    if (explicit) {
        output = explicit;
        if (!fs.existsSync(output)) {
            checkDirectory(path.dirname(output));
            fs.mkdirSync(output);
        }
        checkDirectory(output);
        if (compactMonitorNative.has(prefix) && fs.readdirSync(output).length) {
            throw Error('FIXTURE_STORAGE_NONEMPTY_OUTPUT: '+output);
        }
        checkContents(output, limits);
    } else {
        if (!/^[a-z0-9_.-]+$/i.test(prefix)) throw new Error('Invalid HWiNFO scratch prefix');
        tempRoot = fixtureScratchParent();
        checkDirectory(tempRoot);
        const stem=`hwinfo-${prefix}-`;
        // A stopped publisher may still have a compiler or consumer using
        // its files. Under the writer lock, refuse another slot of that kind.
        // Only the two history publishers have a separate bounded rotation
        // contract. All other transient prefixes reuse one exclusive slot.
        const fixed=!['boot','committed-delivery'].includes(prefix.toLowerCase());
        if (retainScratch||fixed) {
            const prior=fs.readdirSync(tempRoot).find(name=>name.toLowerCase().startsWith(stem.toLowerCase()) &&
                /^[a-z0-9]{6}$/i.test(name.slice(stem.length)));
            if(prior)throw Error('FIXTURE_STORAGE_PENDING_SCRATCH: '+path.join(tempRoot,prior));
        }
        if(fixed){
            // The legacy six-character scan above also catches this fixed
            // slot. Exclusive creation closes the race between scan and use.
            output=path.join(tempRoot,stem+'single');
            try { fs.mkdirSync(output); }
            catch(error){
                if(error?.code==='EEXIST')throw Error('FIXTURE_STORAGE_PENDING_SCRATCH: '+output);
                throw error;
            }
            checkDirectory(output);
        }else{
            output = fs.mkdtempSync(path.join(tempRoot, stem));
        }
    }
    const created = fs.lstatSync(output, {bigint:true});
    const childEnv = { ...process.env, TEMP: output, TMP: output, TMPDIR: output };
    const verifyOwner = () => {
        checkDirectory(output);
        const current = fs.lstatSync(output, {bigint:true});
        if (current.ino !== created.ino || current.dev !== created.dev || current.birthtimeNs !== created.birthtimeNs ||
            (!explicit && path.relative(tempRoot, path.dirname(output)) !== '')) {
            throw new Error('HWiNFO fixture refuses replaced output: ' + output);
        }
    };
    const finish = () => {
        verifyOwner();
        let breach;
        try { checkContents(output, limits); }
        catch (error) {
            // Byte overflow used to abort the walk and strand the largest
            // native files. Never retire partial scans or uncertain children.
            if (explicit || !limits || error.message!=='FIXTURE_STORAGE_RUN_BYTES' ||
                !retainScratch || retainScratch()!==false) throw error;
            try {
                checkContents(output,{...limits,runBytes:Number.MAX_SAFE_INTEGER});
                verifyOwner();
            } catch (unsafe) {
                throw new AggregateError([error,unsafe],'Oversized scratch could not be verified',{cause:error});
            }
            breach=error;
        }
        if (!explicit && !breach && retainScratch?.() === true) {
            console.error('YMCC_FIXTURE_FAILURE_RETAINED: ' + output);
        } else if (!explicit) {
            fs.rmSync(output, { recursive: true });
            if (fs.existsSync(output)) throw new Error(`HWiNFO fixture scratch remains: ${output}`);
            logCleanup(`YMCC_FIXTURE_CLEANUP_OK: ${output}`);
            if (breach) throw breach;
        } else if (limits) {
            const {bavail,bsize} = fs.statfsSync(storage,{bigint:true});
            if (bavail*bsize < BigInt(limits.minimumFreeBytes)) throw Error('FIXTURE_STORAGE_FREE_SPACE');
        }
    };
    const measure = directory => {
        const dir = displayOwnerDirectory(directory);
        if (!isChild(output,dir)) throw Error('FIXTURE_STORAGE_OUTPUT_ESCAPE');
        return checkContents(dir,limits);
    };
    return withFinalCheck(() => run(output.split(path.sep).join('/'), childEnv, measure,writer), finish);
}

export function withFinalCheck(action, finish) {
    const failed = error => {
        try { finish(); }
        catch (finalError) {
            throw new AggregateError([error, finalError], 'Fixture and output verification failed', {cause:error});
        }
        throw error;
    };
    let result;
    try {
        result = action();
        if (result && typeof result.then === 'function') {
            return Promise.resolve(result).then(value => { finish(); return value; }, failed);
        }
    } catch (error) {
        return failed(error);
    }
    finish();
    return result;
}
