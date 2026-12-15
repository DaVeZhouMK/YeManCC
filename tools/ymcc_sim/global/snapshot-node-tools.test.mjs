import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {bindSnapshotNodeTools,verifySnapshotNodeTools,captureSnapshotNodeToolGraph,DEFAULT_SEED_PACKAGES,NODE_TOOLS_BINDING_NAME,parseSnapshotNodeToolArguments} from './snapshot-node-tools.mjs';
import {createSourceSnapshot,createCapturedSourceSnapshot,compareSourceSnapshot,SNAPSHOT_POLICY} from './source-snapshot.mjs';
import {beginCurrentCompileBatch,requireCurrentCompileBatch,finishCurrentCompileBatch} from './controller-coordinator-pipe/r3-current-compile-batch.mjs';
import {LEGACY_MANAGED_CONTRACT} from './controller-coordinator-pipe/r3-managed-input-contract.mjs';
import {readVirtualControllerSource} from '../../virtual_controller_runtime_source.mjs';
import {createFixtureCaseScratch,displayOwnerDirectory,fixturePowerShellJobEnvironment} from '../../boot_modes_fixture/harness.mjs';
import {simulationCorePath} from './release-host-environment.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const writeJson=(file,value)=>fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');
const failResult=fn=>{try{const result=fn();assert.equal(result.status,'FAIL');return result;}catch(error){if(error.code==='ERR_ASSERTION')throw error;return {status:'FAIL',failure:{code:error.code??error.message}};}};
const throwing='throw new Error("SYNTHETIC_TOOL_MUST_NEVER_BE_EXECUTED");\n';
function fixture(t,{coreOwner=false}={}){
 const temp=coreOwner?requireCoreLayoutTemp():process.env.YMCC_CORE_LAYOUT_TEST_TEMP??simulationCorePath('Workspace');
 const scratch=createFixtureCaseScratch(temp),base=scratch.root;
 const stat=file=>fs.lstatSync(file,{bigint:true,throwIfNoEntry:false});
 const owned=stat(base),links=new Map();
 const same=(a,b)=>a&&b&&a.dev===b.dev&&a.ino===b.ino&&a.birthtimeNs===b.birthtimeNs;
 function inside(file){const rel=path.relative(base,file);return rel&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);}
 function ownedParent(file){
  assert(inside(file),`Outside fixture scratch: ${file}`);
  assert(same(stat(displayOwnerDirectory(base)),owned),'Replaced fixture scratch');
  displayOwnerDirectory(path.dirname(file));
 }
 function remember(alias){const identity=stat(alias);assert(identity?.isSymbolicLink());links.set(alias,{identity,reference:fs.readlinkSync(alias)});}
 function checkLink(alias){
  ownedParent(alias);
  const row=links.get(alias),current=stat(alias);
  assert(row&&current?.isSymbolicLink()&&same(current,row.identity)&&fs.readlinkSync(alias)===row.reference,`Unowned or replaced fixture junction: ${alias}`);
 }
 function unlink(alias){checkLink(alias);fs.unlinkSync(alias);links.delete(alias);}
 function junction(target,alias){
  ownedParent(alias);assert(inside(target));displayOwnerDirectory(target);
  fs.symlinkSync(target,alias,'junction');remember(alias);
 }
 function move(from,to){
  ownedParent(from);ownedParent(to);displayOwnerDirectory(from);assert(!stat(to));
  const moved=[...links].filter(([alias])=>alias.startsWith(from+path.sep));
  for(const [alias] of moved)checkLink(alias);
  fs.renameSync(from,to);
  for(const [alias,row] of moved){links.delete(alias);links.set(path.join(to,path.relative(from,alias)),row);}
 }
 t.after(()=>{for(const alias of links.keys())checkLink(alias);for(const alias of links.keys())unlink(alias);scratch.remove();});
 const parent=path.join(base,'workspace','Mainline','YeManCC-source'),repo=path.join(parent,coreOwner?'YeManCC':'Primary'),coreWorkspace=path.join(base,'workspace','Testing','YMCC','Workspace'),owner=path.join(coreWorkspace,'owner-a','nested-run'),snapshot=coreOwner?path.join(owner,'Mainline','YeManCC-source','YeManCC'):path.join(parent,'Frozen'),nm=path.join(repo,'node_modules');fs.mkdirSync(nm,{recursive:true});if(coreOwner)fs.mkdirSync(path.dirname(snapshot),{recursive:true});
 const write=(rel,bytes)=>{const file=path.join(repo,...rel.split('/'));fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);return file;};
 write('package.json',JSON.stringify({name:'synthetic-primary',private:true,type:'module'}));write('native/main.cpp','// SYNTHETIC, uncommitted\nint entireMain=1;\n');write('src/contract.txt','controlled');
 const roots={};
 // Binding can leave partial output on failure. Only claim known seed names
 // under a previously absent output root after the synchronous producer stops.
 function trackBinding(output,run){
  const aliasRoot=path.join(output,'node_modules');ownedParent(aliasRoot);
  if(stat(aliasRoot))return run();
  try{return run();}finally{
   if(stat(aliasRoot)){
    displayOwnerDirectory(aliasRoot);
    for(const name of DEFAULT_SEED_PACKAGES){
     const alias=path.join(aliasRoot,name);if(!stat(alias))continue;
     assert(stat(alias).isSymbolicLink()&&!path.relative(roots[name],fs.realpathSync.native(alias)),`Unexpected binding junction: ${alias}`);
     remember(alias);
    }
   }
  }
 }
 function pkg(name,metadata={},files={}){
  const slug=name.replaceAll('/','+'),root=path.join(nm,'.pnpm',slug+'@1.0.0','node_modules',...name.split('/'));fs.mkdirSync(root,{recursive:true});
  writeJson(path.join(root,'package.json'),{name,version:'1.0.0',main:'index.js',...metadata});fs.writeFileSync(path.join(root,'index.js'),throwing);fs.writeFileSync(path.join(root,'NOTICE.txt'),'whole package non-entry '+name);
  for(const [rel,bytes] of Object.entries(files)){const file=path.join(root,...rel.split('/'));fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);}
  roots[name]=root;return root;
 }
 function linkAt(parentModules,name,root){const alias=path.join(parentModules,...name.split('/'));ownedParent(alias);fs.mkdirSync(path.dirname(alias),{recursive:true});junction(root,alias);return alias;}
 function dep(from,name){const root=roots[from];let modules=path.dirname(root);if(from.startsWith('@'))modules=path.dirname(modules);return linkAt(modules,name,roots[name]);}
 pkg('typescript');pkg('vue',{exports:{'.':{import:'./index.js',require:'./index.js'},'./compiler-sfc':'./compiler-sfc/index.mjs'},dependencies:{'@vue/compiler-sfc':'1.0.0'}},{'compiler-sfc/index.mjs':throwing});
 pkg('esbuild',{optionalDependencies:{'@esbuild/win32-x64':'1.0.0','@esbuild/linux-x64':'1.0.0'}});
 pkg('@vue/compiler-sfc',{exports:{'.':'./index.js'},dependencies:{codec:'1.0.0'},peerDependencies:{typescript:'*','optional-peer':'*'},peerDependenciesMeta:{'optional-peer':{optional:true}}});
 pkg('codec',{}, {'data/all-bytes.bin':Buffer.from(Array.from({length:256},(_,i)=>i))});pkg('@esbuild/win32-x64',{os:['win32'],cpu:['x64']},{'bin/tool.fake':'SYNTHETIC BINARY, NEVER RUN'});
 for(const name of DEFAULT_SEED_PACKAGES)linkAt(nm,name,roots[name]);dep('vue','@vue/compiler-sfc');dep('@vue/compiler-sfc','codec');dep('esbuild','@esbuild/win32-x64');
 const resolver=`import {createRequire} from 'node:module';\nconst specs=['typescript','vue/compiler-sfc','esbuild'];\nconsole.log(JSON.stringify({urls:specs.map(name=>import.meta.resolve(name)),cjs:createRequire(import.meta.url).resolve('esbuild')}));\n`;
 write('tools/resolve-only.mjs',resolver);
 const capture=(coreOwner?createCapturedSourceSnapshot:createSourceSnapshot)({repoRoot:repo,outDir:snapshot});assert.equal(capture.status,'PASS',JSON.stringify(capture.failure));const manifest=capture.manifestFile,manifestBytes=fs.readFileSync(manifest),manifestSha=sha(manifestBytes),bindingFile=path.join(snapshot,'.ymcc-source-snapshot',NODE_TOOLS_BINDING_NAME);
 return {base,parent,repo,snapshot,nm,roots,write,pkg,dep,linkAt,junction,unlink,move,trackBinding,manifest,manifestBytes,manifestSha,bindingFile,capture,coreWorkspace,owner,bind(options={}){return trackBinding(snapshot,()=>bindSnapshotNodeTools({manifestFile:manifest,expectedSnapshotManifestSha256:manifestSha,primaryRepo:repo,...options}));},verify(){return verifySnapshotNodeTools({bindingManifestFile:bindingFile});},mutatePackage(name,fn){const file=path.join(roots[name],'package.json'),value=read(file);fn(value);writeJson(file,value);}};
}
function bound(f){const result=f.bind();assert.equal(result.status,'PASS',JSON.stringify(result.failure));return result;}
function naturalNode(t,f,args,output){
 const run=()=>spawnSync(process.execPath,args,{env:fixturePowerShellJobEnvironment(f.base),windowsHide:true,encoding:'utf8',timeout:20000});
 const r=output?f.trackBinding(output,run):run();
 t.diagnostic(JSON.stringify({kind:'Node resolver/binding CLI over synthetic fixture only',exitCode:r.status,signal:r.signal,error:r.error?.code??null,stdout:r.stdout,stderr:r.stderr}));assert.equal(r.error,undefined);assert.equal(r.signal,null);return r;
}

test('bind creates exactly three seed junctions inside an ordinary fresh root and never rewrites the snapshot manifest',t=>{
 const f=fixture(t),r=bound(f),root=path.join(f.snapshot,'node_modules');assert(fs.lstatSync(root).isDirectory());assert(!fs.lstatSync(root).isSymbolicLink());assert.deepEqual(fs.readdirSync(root).sort(),[...DEFAULT_SEED_PACKAGES].sort());
 for(const name of DEFAULT_SEED_PACKAGES){assert(fs.lstatSync(path.join(root,name)).isSymbolicLink());assert.equal(fs.realpathSync(path.join(root,name)),f.roots[name]);}
 assert(fs.readFileSync(f.manifest).equals(f.manifestBytes));assert.equal(r.expectedSnapshotManifestSha256,f.manifestSha);assert.equal(r.graphBeforeSha256,r.graphAfterSha256);assert.equal(r.packageCodeExecuted,false);assert.equal(r.sourceApprovalGranted,false);assert.equal(f.verify().status,'PASS');
});
test('actual ESM resolves all seed aliases and vue compiler-sfc; CJS resolves esbuild without executing packages',t=>{
 const f=fixture(t);bound(f);const r=naturalNode(t,f,[path.join(f.snapshot,'tools/resolve-only.mjs')]);assert.equal(r.status,0);const value=JSON.parse(r.stdout);assert.equal(value.urls.length,3);for(const url of value.urls)assert(url.startsWith('file:'));assert(value.urls[1].includes('compiler-sfc'));assert.equal(value.cjs,path.join(f.roots.esbuild,'index.js'));
});
test('full pnpm-style recursive graph includes exports fallback, binary bytes, required peers and distinct unresolved optional entries',t=>{
 const f=fixture(t),r=bound(f);assert.equal(r.graph.packageCount,6);assert.equal(r.graph.unresolvedOptional.length,2);assert.deepEqual(r.graph.unresolvedOptional.map(row=>row.name).sort(),['@esbuild/linux-x64','optional-peer']);
 for(const name of ['vue','@vue/compiler-sfc']){const entry=r.graph.seeds.find(row=>row.name===name)??r.graph.edges.find(row=>row.name===name);assert.equal(entry.resolution.via,'entry-upward-name-match');assert.equal(entry.resolution.metadataResolutionError,'ERR_PACKAGE_PATH_NOT_EXPORTED');}
 const codec=r.graph.packages.find(row=>row.name==='codec'),binary=codec.files.find(row=>row.path==='data/all-bytes.bin');assert.equal(binary.size,256);assert.equal(binary.sha256,sha(Buffer.from(Array.from({length:256},(_,i)=>i))));assert(codec.files.some(row=>row.path==='NOTICE.txt'));assert(codec.metadata.dependencies===undefined);assert(r.graph.edges.some(row=>row.name==='typescript'&&row.required&&row.resolved));
});
test('declared dependency cycles close by real package root without skipping package files',t=>{
 const f=fixture(t);f.mutatePackage('codec',m=>m.dependencies={vue:'*'});const r=bound(f);assert.equal(r.graph.packageCount,6);assert(r.graph.edges.some(row=>row.from===f.roots.codec&&row.name==='vue'));assert.equal(f.verify().status,'PASS');
});
test('optionalDependencies override a matching dependency while required peers remain required',t=>{
 const f=fixture(t);f.mutatePackage('codec',m=>{m.dependencies={absent:'*'};m.optionalDependencies={absent:'*'};});const r=bound(f),row=r.graph.unresolvedOptional.find(row=>row.name==='absent');assert(row);assert.equal(row.required,false);assert.equal(row.declarations.length,2);assert(row.declarations.every(row=>row.optional));
});
for(const [name,mutate] of [
 ['required dependency',f=>f.mutatePackage('codec',m=>m.dependencies={'required-not-installed':'*'})],
 ['required peer',f=>f.mutatePackage('codec',m=>m.peerDependencies={'required-peer-not-installed':'*'})],
 ['seed',f=>f.unlink(path.join(f.nm,'typescript'))],
])test('missing '+name+' fails with a retained FAIL receipt and cannot be retried',t=>{
 const f=fixture(t);mutate(f);const r=f.bind();assert.equal(r.status,'FAIL');assert.equal(r.failure.code,'NODE_TOOLS_REQUIRED_PACKAGE_MISSING');assert.equal(read(f.bindingFile).status,'FAIL');assert(fs.lstatSync(path.join(f.snapshot,'node_modules')).isDirectory());assert.equal(f.verify().status,'FAIL');assert.throws(()=>f.bind(),/FRESH_BINDING_REQUIRED/);
});
test('installed but unresolvable optional package fails rather than being reported as uninstalled',t=>{
 const f=fixture(t);f.pkg('broken-optional',{exports:{'./only':'./index.js'}});f.dep('esbuild','broken-optional');f.mutatePackage('esbuild',m=>m.optionalDependencies['broken-optional']='*');const r=f.bind();assert.equal(r.status,'FAIL');assert.equal(r.failure.code,'NODE_TOOLS_INSTALLED_PACKAGE_UNRESOLVABLE');
});
for(const [name,mutate] of [
 ['non-entry file bytes',f=>fs.appendFileSync(path.join(f.roots.codec,'NOTICE.txt'),'changed')],
 ['new package file',f=>fs.writeFileSync(path.join(f.roots.codec,'new-data.bin'),'new')],
 ['deleted package file',f=>fs.unlinkSync(path.join(f.roots.codec,'NOTICE.txt'))],
 ['new declared dependency',f=>{f.pkg('new-dependency');f.dep('codec','new-dependency');f.mutatePackage('codec',m=>m.dependencies={'new-dependency':'*'});}],
 ['previously missing optional now installed',f=>{f.pkg('@esbuild/linux-x64');f.dep('esbuild','@esbuild/linux-x64');}],
 ['primary package metadata',f=>f.write('package.json',JSON.stringify({name:'synthetic-primary',type:'module',description:'changed primary declaration'}))],
])test('verify rejects '+name+' even when all seed entry bytes remain identical',t=>{
 const f=fixture(t);bound(f);const before=DEFAULT_SEED_PACKAGES.map(name=>sha(fs.readFileSync(path.join(f.roots[name],'index.js'))));mutate(f);assert.deepEqual(DEFAULT_SEED_PACKAGES.map(name=>sha(fs.readFileSync(path.join(f.roots[name],'index.js')))),before);const r=f.verify();assert.equal(r.status,'FAIL');assert.equal(r.failure.code,'NODE_TOOLS_GRAPH_CHANGED');assert.equal(read(f.bindingFile).status,'PASS');
});
for(const [name,mutate] of [
 ['extra alias',f=>f.junction(f.roots.codec,path.join(f.snapshot,'node_modules/unexpected'))],
 ['missing alias',f=>f.unlink(path.join(f.snapshot,'node_modules/vue'))],
 ['different target',f=>{f.unlink(path.join(f.snapshot,'node_modules/vue'));f.junction(f.roots.codec,path.join(f.snapshot,'node_modules/vue'));}],
 ['ordinary directory instead of junction',f=>{f.unlink(path.join(f.snapshot,'node_modules/vue'));fs.mkdirSync(path.join(f.snapshot,'node_modules/vue'));}],
 ['junction root instead of ordinary directory',f=>{f.move(path.join(f.snapshot,'node_modules'),path.join(f.snapshot,'old-aliases'));f.junction(path.join(f.snapshot,'old-aliases'),path.join(f.snapshot,'node_modules'));}],
])test('verify rejects '+name+' without changing any receipt',t=>{
 const f=fixture(t);bound(f);const bytes=fs.readFileSync(f.bindingFile);mutate(f);assert.equal(f.verify().status,'FAIL');assert(fs.readFileSync(f.bindingFile).equals(bytes));
});
test('primary seed alias retargeting cannot be hidden by Node resolver caches',t=>{
 const f=fixture(t);bound(f);const clone=path.join(f.nm,'.pnpm/vue-clone/node_modules/vue');fs.mkdirSync(path.dirname(clone),{recursive:true});fs.cpSync(f.roots.vue,clone,{recursive:true});f.unlink(path.join(f.nm,'vue'));f.junction(clone,path.join(f.nm,'vue'));assert.equal(f.verify().status,'FAIL');
});
test('snapshot manifest byte changes reject verification even if its parsed JSON is identical',t=>{
 const f=fixture(t);bound(f);fs.appendFileSync(f.manifest,'\n');const r=f.verify();assert.equal(r.status,'FAIL');assert.equal(r.failure.code,'NODE_TOOLS_SNAPSHOT_SHA_CHANGED');
});
test('wrong caller expected snapshot SHA fails before creating aliases or a binding receipt',t=>{
 const f=fixture(t);assert.throws(()=>f.bind({expectedSnapshotManifestSha256:'0'.repeat(64)}),/SNAPSHOT_SHA_CHANGED/);assert(!fs.existsSync(path.join(f.snapshot,'node_modules')));assert(!fs.existsSync(f.bindingFile));
});
for(const [name,mutate,code] of [
 ['non-PASS snapshot',m=>m.status='FAIL','SUCCESSFUL_SNAPSHOT_REQUIRED'],
 ['wrong snapshot root',m=>m.snapshotRoot=path.dirname(m.snapshotRoot),'SNAPSHOT_ROOT_DIFFERS'],
 ['wrong original root',m=>m.sourceRoot=path.dirname(m.sourceRoot),'SNAPSHOT_ROOT_DIFFERS'],
])test('rejects '+name+' even with caller pin for those bytes',t=>{
 const f=fixture(t),m=read(f.manifest);mutate(m);writeJson(f.manifest,m);const pin=sha(fs.readFileSync(f.manifest));assert.throws(()=>f.bind({expectedSnapshotManifestSha256:pin}),new RegExp(code));assert(!fs.existsSync(path.join(f.snapshot,'node_modules')));
});
test('binding path cannot be moved to another location and reused',t=>{
 const f=fixture(t);bound(f);const relocated=path.join(f.base,'relocated-binding.json');fs.copyFileSync(f.bindingFile,relocated);assert.equal(verifySnapshotNodeTools({bindingManifestFile:relocated}).status,'FAIL');
});
test('fresh root rejects a preexisting node_modules and preserves its bytes',t=>{
 const f=fixture(t),root=path.join(f.snapshot,'node_modules');fs.mkdirSync(root);fs.writeFileSync(path.join(root,'owned.txt'),'existing');assert.throws(()=>f.bind(),/FRESH_NODE_MODULES_REQUIRED/);assert.equal(fs.readFileSync(path.join(root,'owned.txt'),'utf8'),'existing');assert(!fs.existsSync(f.bindingFile));
});
test('wx binding evidence refuses a preexisting receipt without rewriting it',t=>{
 const f=fixture(t);fs.writeFileSync(f.bindingFile,'preexisting receipt');assert.throws(()=>f.bind(),/FRESH_BINDING_REQUIRED/);assert.equal(fs.readFileSync(f.bindingFile,'utf8'),'preexisting receipt');assert(!fs.existsSync(path.join(f.snapshot,'node_modules')));
});
test('whole graph drift during bind leaves junctions and a FAIL receipt without deleting or retrying',t=>{
 const f=fixture(t),r=f.bind({onProgress:e=>{if(e.phase==='graph-before')fs.appendFileSync(path.join(f.roots.codec,'NOTICE.txt'),'concurrent change');}});assert.equal(r.status,'FAIL');assert.equal(r.failure.code,'NODE_TOOLS_GRAPH_DRIFT');assert.notEqual(r.graphBeforeSha256,r.graphAfterSha256);assert(fs.lstatSync(path.join(f.snapshot,'node_modules/vue')).isSymbolicLink());assert.equal(read(f.bindingFile).status,'FAIL');
});
test('snapshot manifest drift during bind leaves a FAIL receipt and never rewrites that manifest',t=>{
 const f=fixture(t),r=f.bind({onProgress:e=>{if(e.phase==='aliases-created')fs.appendFileSync(f.manifest,'\n');}});assert.equal(r.status,'FAIL');assert.equal(r.failure.code,'NODE_TOOLS_SNAPSHOT_SHA_CHANGED');assert(fs.readFileSync(f.manifest).equals(Buffer.concat([f.manifestBytes,Buffer.from('\n')])));
});
test('alias name injection during bind fails with all created evidence retained',t=>{
 const f=fixture(t),r=f.bind({onProgress:e=>{if(e.phase==='aliases-created')fs.writeFileSync(path.join(f.snapshot,'node_modules/unknown'),'unknown');}});assert.equal(r.status,'FAIL');assert.equal(r.failure.code,'NODE_TOOLS_ALIAS_NAMES_CHANGED');assert(fs.existsSync(path.join(f.snapshot,'node_modules/unknown')));
});
test('tool PASS cannot approve changed original main; separate source compare remains STALE',t=>{
 const f=fixture(t);bound(f);f.write('native/main.cpp','// same hypothetical tested functions\nint unrelatedChanged=77;\n');const tools=f.verify(),source=compareSourceSnapshot({manifestFile:f.manifest,repoRoot:f.repo});assert.equal(tools.status,'PASS');assert.equal(tools.sourceCurrentnessChecked,false);assert.equal(tools.sourceApprovalGranted,false);assert.equal(tools.requiresSeparateSourceCurrentComparison,true);assert.equal(source.status,'STALE');assert(source.sourceDiff.changed.some(row=>row.path==='native/main.cpp'));assert.equal(source.snapshotDiff.equal,true);
});
test('binding receipt cannot promote tool PASS into source approval',t=>{
 const f=fixture(t);bound(f);const saved=read(f.bindingFile);saved.sourceApprovalGranted=true;writeJson(f.bindingFile,saved);const r=f.verify();assert.equal(r.status,'FAIL');assert.equal(r.failure.code,'NODE_TOOLS_SCOPE_CHANGED');
});
test('saved graph hash cannot omit a recorded package file',t=>{
 const f=fixture(t);bound(f);const saved=read(f.bindingFile);saved.graph.packages[0].files.pop();writeJson(f.bindingFile,saved);assert.equal(f.verify().failure.code,'NODE_TOOLS_SAVED_GRAPH_INVALID');
});
test('changed original capture receipt rejects binding before node_modules creation',t=>{
 const f=fixture(t);fs.appendFileSync(path.join(f.snapshot,'.ymcc-source-snapshot/source-before.json'),'\n');assert.throws(()=>f.bind(),/CAPTURE_REFERENCE_CHANGED/);assert(!fs.existsSync(path.join(f.snapshot,'node_modules')));
});
test('primary seed roots outside the primary node_modules realroot are rejected',t=>{
 const f=fixture(t),outside=path.join(f.base,'external-package');fs.mkdirSync(outside);writeJson(path.join(outside,'package.json'),{name:'typescript',version:'1.0.0',main:'index.js'});fs.writeFileSync(path.join(outside,'index.js'),throwing);f.unlink(path.join(f.nm,'typescript'));f.junction(outside,path.join(f.nm,'typescript'));const r=f.bind();assert.equal(r.status,'FAIL');assert.equal(r.failure.code,'NODE_TOOLS_PACKAGE_OUTSIDE_PRIMARY');
});
test('package junction escaping the primary tool root is rejected; none of its bytes are authorized',t=>{
 const f=fixture(t),outside=path.join(f.base,'outside-package-tree');fs.mkdirSync(outside);fs.writeFileSync(path.join(outside,'opaque.fake'),'SYNTHETIC NOT A TOOL');f.junction(outside,path.join(f.roots.codec,'escape'));const r=f.bind();assert.equal(r.status,'FAIL');assert.equal(r.failure.code,'NODE_TOOLS_PACKAGE_OUTSIDE_PRIMARY');
});
test('in-root package directory links record ordered paths and full target file hashes',t=>{
 const f=fixture(t);f.junction(path.join(f.roots.codec,'data'),path.join(f.roots.codec,'linked-data'));const r=bound(f),p=r.graph.packages.find(row=>row.name==='codec');assert.equal(p.links.length,1);assert.equal(p.links[0].path,'linked-data');assert(p.files.some(row=>row.path==='linked-data/all-bytes.bin'));assert.equal(f.verify().status,'PASS');
});
test('package directory link cycles fail closed instead of silently omitting content',t=>{
 const f=fixture(t);f.junction(f.roots.codec,path.join(f.roots.codec,'cycle'));const r=f.bind();assert.equal(r.status,'FAIL');assert.equal(r.failure.code,'NODE_TOOLS_PACKAGE_LINK_CYCLE');
});
test('CLI parse rejects mixed, duplicate and incomplete authority arguments',()=>{
 assert.equal(parseSnapshotNodeToolArguments(['--help']).mode,'help');assert.equal(parseSnapshotNodeToolArguments(['--verify','B']).mode,'verify');assert.equal(parseSnapshotNodeToolArguments(['--bind','M','--repo','R','--expected-sha','S']).mode,'bind');
 for(const args of [[],['--verify'],['--bind','M','--repo','R'],['--verify','B','--repo','R'],['--verify','B','--verify','C'],['--bind','M','--expected-sha','S','--repo','R','--verify','B'],['--execute','tool']])assert.throws(()=>parseSnapshotNodeToolArguments(args));
});
test('actual Node binding CLI exits naturally for bind and verify; stale tool files give exit 2',t=>{
 const f=fixture(t),cli=path.join(path.dirname(fileURLToPath(import.meta.url)),'snapshot-node-tools.mjs');let r=naturalNode(t,f,[cli,'--bind',f.manifest,'--expected-sha',f.manifestSha,'--repo',f.repo],f.snapshot);assert.equal(r.status,0);assert.equal(JSON.parse(r.stdout).sourceApprovalGranted,false);r=naturalNode(t,f,[cli,'--verify',f.bindingFile]);assert.equal(r.status,0);fs.appendFileSync(path.join(f.roots.codec,'NOTICE.txt'),'tool drift');r=naturalNode(t,f,[cli,'--verify',f.bindingFile]);assert.equal(r.status,2);assert.equal(JSON.parse(r.stdout).status,'FAIL');
});

// Snapshot-only additions: the preceding original 42 tests remain byte-identical.
import {validateCaptureVerification} from './snapshot-node-tools.mjs';
import {verifyCapturedSourceSnapshot} from './source-snapshot.mjs';
function historicalFixture(t,{partial=false}={}){
 const f=fixture(t),historicalRoot=path.join(f.parent,'Historical');let changed=false;
 const capture=createSourceSnapshot({repoRoot:f.repo,outDir:historicalRoot,onProgress:event=>{
  if(partial&&event.phase==='after-copy-file')throw Object.assign(Error('SYNTHETIC_PARTIAL_CAPTURE'),{code:'SYNTHETIC_PARTIAL_CAPTURE'});
  if(!partial&&event.phase==='before-source-after'){changed=true;f.write('src/contract.txt','UI SOURCE MOVED AFTER COMPLETE COPY');}
 }});
 assert.equal(capture.status,'FAIL');assert.equal(capture.isCurrent,false);if(!partial){assert(changed);assert.equal(capture.failure.code,'SNAPSHOT_SOURCE_OR_COPY_DRIFT');assert.equal(capture.snapshotDiff.equal,true);assert.equal(capture.copyVerifiedFiles,capture.files.length);}
 const historicalManifest=capture.manifestFile,pin=sha(fs.readFileSync(historicalManifest)),bindingFile=path.join(historicalRoot,'.ymcc-source-snapshot',NODE_TOOLS_BINDING_NAME);
 return {...f,historicalRoot,historicalManifest,pin,historicalCapture:capture,historicalBindingFile:bindingFile,bindHistorical(options={}){return f.trackBinding(historicalRoot,()=>bindSnapshotNodeTools({manifestFile:historicalManifest,expectedSnapshotManifestSha256:pin,primaryRepo:f.repo,allowHistoricalSnapshot:true,...options}));},verifyHistorical(){return verifySnapshotNodeTools({bindingManifestFile:bindingFile});}};
}
function rejectsHistoricalBeforeWrite(f,options={}){
 const r=failResult(()=>f.bindHistorical(options));assert(!fs.existsSync(path.join(f.historicalRoot,'node_modules')));assert(!fs.existsSync(f.historicalBindingFile));return r;
}
test('snapshot-only complete historical FAIL may bind tools while source remains unapproved and original FAIL bytes remain intact',t=>{
 const f=historicalFixture(t),before=fs.readFileSync(f.historicalManifest),r=f.bindHistorical();assert.equal(r.status,'PASS',JSON.stringify(r.failure));assert.equal(r.allowHistoricalSnapshot,true);assert.equal(r.creationStatus,'FAIL');assert.equal(r.isCurrent,false);assert.equal(r.sourceCurrentAtBind,false);assert.equal(r.sourceApprovalGranted,false);assert.equal(r.sourceCurrentnessChecked,true);assert.equal(r.wholeCaptureVerification.status,'FROZEN_SOURCE_VERIFIED');assert.equal(r.wholeCaptureVerification.snapshotIntegrityVerified,true);assert.equal(r.wholeCaptureVerification.manifestSha256,f.pin);assert.deepEqual(r.wholeCaptureVerification,r.captureVerification);assert.equal(r.captureVerificationBefore.snapshotIntegrityVerified,true);assert.equal(r.verifierCodeSha256,sha(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),'source-snapshot.mjs'))));assert.equal(r.verifierSource.sha256,r.verifierCodeSha256);
 const v=f.verifyHistorical();assert.equal(v.status,'PASS',JSON.stringify(v.failure));assert.equal(v.creationStatus,'FAIL');assert.equal(v.sourceCurrentAtBind,false);assert.equal(v.sourceCurrentAtVerify,false);assert.equal(v.isCurrent,false);assert.equal(v.sourceApprovalGranted,false);assert.equal(v.wholeCaptureVerification.sourceDiff.equal,false);assert.equal(v.wholeCaptureVerification.snapshotDiff.equal,true);assert(fs.readFileSync(f.historicalManifest).equals(before));assert.equal(read(f.historicalManifest).status,'FAIL');assert.throws(()=>compareSourceSnapshot({manifestFile:f.historicalManifest,repoRoot:f.repo}),/SUCCESSFUL_MANIFEST_REQUIRED/);
});
test('snapshot-only historical FAIL is still refused by unspecified or explicitly false default authority',t=>{
 const f=historicalFixture(t);for(const options of [{manifestFile:f.historicalManifest,expectedSnapshotManifestSha256:f.pin,primaryRepo:f.repo},{manifestFile:f.historicalManifest,expectedSnapshotManifestSha256:f.pin,primaryRepo:f.repo,allowHistoricalSnapshot:false}])assert.throws(()=>bindSnapshotNodeTools(options),/SUCCESSFUL_SNAPSHOT_REQUIRED/);assert(!fs.existsSync(path.join(f.historicalRoot,'node_modules')));
});
test('snapshot-only flag must be a real boolean and caller SHA must bind the original FAIL manifest',t=>{
 const f=historicalFixture(t);assert.equal(rejectsHistoricalBeforeWrite(f,{allowHistoricalSnapshot:'true'}).failure.code,'NODE_TOOLS_HISTORICAL_FLAG_INVALID');assert.equal(rejectsHistoricalBeforeWrite(f,{expectedSnapshotManifestSha256:'0'.repeat(64)}).failure.code,'NODE_TOOLS_SNAPSHOT_SHA_CHANGED');
});
test('snapshot-only also accepts a complete PASS capture through the same real verifier without granting source approval',t=>{
 const f=fixture(t),r=f.bind({allowHistoricalSnapshot:true});assert.equal(r.status,'PASS',JSON.stringify(r.failure));assert.equal(r.creationStatus,'PASS');assert.equal(r.isCurrent,true);assert.equal(r.sourceCurrentAtBind,true);assert.equal(r.sourceApprovalGranted,false);assert.equal(r.wholeCaptureVerification.snapshotIntegrityVerified,true);assert.equal(f.verify().status,'PASS');
});
for(const [name,mutate] of [
 ['changed included file',f=>fs.appendFileSync(path.join(f.historicalRoot,'src/contract.txt'),'tampered copy')],
 ['changed full main outside hypothetical tested functions',f=>fs.writeFileSync(path.join(f.historicalRoot,'native/main.cpp'),'// tested method unchanged\nint unrelatedMain=999;\n')],
 ['new included file',f=>fs.writeFileSync(path.join(f.historicalRoot,'extra-source.mjs'),'new copy member')],
 ['deleted included file',f=>fs.unlinkSync(path.join(f.historicalRoot,'src/contract.txt'))],
])test('snapshot-only refuses '+name+' before any tool aliases are created',t=>{
 const f=historicalFixture(t);mutate(f);const r=rejectsHistoricalBeforeWrite(f);assert.equal(r.failure.code,'SNAPSHOT_CAPTURED_VERSION_CHANGED');
});
test('snapshot-only partial copy cannot be bound even with its exact caller-pinned FAIL manifest',t=>{
 const f=historicalFixture(t,{partial:true}),r=rejectsHistoricalBeforeWrite(f);assert.equal(r.failure.code,'SNAPSHOT_COMPLETE_CAPTURE_MANIFEST_REQUIRED');
});
test('snapshot-only forged drift label cannot turn partial copy into a complete captured source',t=>{
 const f=historicalFixture(t,{partial:true}),m=read(f.historicalManifest);m.failure.code='SNAPSHOT_SOURCE_OR_COPY_DRIFT';writeJson(f.historicalManifest,m);const pin=sha(fs.readFileSync(f.historicalManifest));const r=rejectsHistoricalBeforeWrite(f,{expectedSnapshotManifestSha256:pin});assert.notEqual(r.status,'PASS');
});
test('snapshot-only forged copy count is rejected by parent verifier even with a newly matching caller SHA',t=>{
 const f=historicalFixture(t),m=read(f.historicalManifest);m.copyVerifiedFiles--;writeJson(f.historicalManifest,m);const r=rejectsHistoricalBeforeWrite(f,{expectedSnapshotManifestSha256:sha(fs.readFileSync(f.historicalManifest))});assert.equal(r.failure.code,'SNAPSHOT_CAPTURE_IDENTITY_DIFFERS');
});
test('snapshot-only changed saved capture reference is not excused by source drift',t=>{
 const f=historicalFixture(t);fs.appendFileSync(path.join(f.historicalRoot,'.ymcc-source-snapshot/source-before.json'),'\n');const r=rejectsHistoricalBeforeWrite(f);assert.equal(r.failure.code,'SNAPSHOT_EVIDENCE_HASH_CHANGED');
});
test('snapshot-only read-only verification rejects copy corruption introduced after successful tool bind',t=>{
 const f=historicalFixture(t),r=f.bindHistorical();assert.equal(r.status,'PASS');const bytes=fs.readFileSync(f.historicalBindingFile);fs.appendFileSync(path.join(f.historicalRoot,'src/contract.txt'),'late copy corruption');const v=f.verifyHistorical();assert.equal(v.status,'FAIL');assert.equal(v.failure.code,'SNAPSHOT_CAPTURED_VERSION_CHANGED');assert(fs.readFileSync(f.historicalBindingFile).equals(bytes));assert.equal(read(f.historicalManifest).status,'FAIL');
});
test('snapshot-only copy corruption during binding yields retained tool FAIL evidence and never rewrites creation FAIL',t=>{
 const f=historicalFixture(t),r=f.bindHistorical({onProgress:event=>{if(event.phase==='aliases-created')fs.appendFileSync(path.join(f.historicalRoot,'src/contract.txt'),'during tool bind');}});assert.equal(r.status,'FAIL');assert.equal(r.failure.code,'SNAPSHOT_CAPTURED_VERSION_CHANGED');assert.equal(read(f.historicalBindingFile).status,'FAIL');assert(fs.lstatSync(path.join(f.historicalRoot,'node_modules/vue')).isSymbolicLink());assert.equal(read(f.historicalManifest).status,'FAIL');assert.equal(sha(fs.readFileSync(f.historicalManifest)),f.pin);
});
test('snapshot-only verify recomputes strict current source status independently of captured creation FAIL and tool status',t=>{
 const f=historicalFixture(t),r=f.bindHistorical();assert.equal(r.status,'PASS');assert.equal(r.sourceCurrentAtBind,false);f.write('src/contract.txt','controlled');const v=f.verifyHistorical();assert.equal(v.status,'PASS',JSON.stringify(v.failure));assert.equal(v.creationStatus,'FAIL');assert.equal(v.sourceCurrentAtBind,false);assert.equal(v.sourceCurrentAtVerify,true);assert.equal(v.isCurrent,true);assert.equal(v.sourceApprovalGranted,false);assert.equal(v.wholeCaptureVerification.isCurrent,true);assert.equal(read(f.historicalManifest).status,'FAIL');
});
test('snapshot-only guard schema samples are contract counterexamples only, never evidence of executing a verifier',()=>{
 const pin='a'.repeat(64),sample={status:'FROZEN_SOURCE_VERIFIED',snapshotIntegrityVerified:true,creationStatus:'FAIL',isCurrent:false,sourceApprovalGranted:false,manifestSha256:pin,sourceDiff:{equal:false}};const options={creationStatus:'FAIL',expectedManifestSha256:pin};assert.equal(validateCaptureVerification(sample,options),sample);
 for(const mutate of [p=>p.status='PASS',p=>p.snapshotIntegrityVerified=false,p=>p.snapshotIntegrityVerified='true',p=>p.creationStatus='PASS',p=>p.isCurrent='false',p=>p.sourceApprovalGranted=true,p=>p.manifestSha256='b'.repeat(64),p=>p.isCurrent=true]){const p=structuredClone(sample);mutate(p);assert.throws(()=>validateCaptureVerification(p,options));}
});
for(const [name,mutate] of [
 ['whole verification receipt',m=>m.wholeCaptureVerification.snapshotIntegrityVerified=false],
 ['source current at bind',m=>m.isCurrent=true],
 ['verifier code SHA',m=>m.verifierCodeSha256='0'.repeat(64)],
])test('snapshot-only rejects tampered '+name+' on read-only verify',t=>{
 const f=historicalFixture(t),r=f.bindHistorical();assert.equal(r.status,'PASS');const m=read(f.historicalBindingFile);mutate(m);writeJson(f.historicalBindingFile,m);assert.equal(f.verifyHistorical().status,'FAIL');
});
test('snapshot-only CLI flag is explicit, unique and forbidden on verify',()=>{
 for(const args of [['--snapshot-only','--bind','M','--expected-sha','S','--repo','R'],['--bind','M','--expected-sha','S','--repo','R','--snapshot-only']])assert.equal(parseSnapshotNodeToolArguments(args).allowHistoricalSnapshot,true);
 assert.equal(parseSnapshotNodeToolArguments(['--bind','M','--expected-sha','S','--repo','R']).allowHistoricalSnapshot,undefined);
 for(const args of [['--snapshot-only'],['--snapshot-only','true'],['--verify','B','--snapshot-only'],['--bind','M','--expected-sha','S','--repo','R','--snapshot-only','--snapshot-only']])assert.throws(()=>parseSnapshotNodeToolArguments(args));
});
test('snapshot-only actual CLI refuses default FAIL then binds and verifies complete historical capture naturally',t=>{
 const f=historicalFixture(t),cli=path.join(path.dirname(fileURLToPath(import.meta.url)),'snapshot-node-tools.mjs'),args=[cli,'--bind',f.historicalManifest,'--expected-sha',f.pin,'--repo',f.repo];let r=naturalNode(t,f,args,f.historicalRoot);assert.equal(r.status,3);assert.equal(JSON.parse(r.stderr).failure.code,'NODE_TOOLS_SUCCESSFUL_SNAPSHOT_REQUIRED');r=naturalNode(t,f,[...args,'--snapshot-only'],f.historicalRoot);assert.equal(r.status,0);const value=JSON.parse(r.stdout);assert.equal(value.creationStatus,'FAIL');assert.equal(value.isCurrent,false);assert.equal(value.snapshotIntegrityVerified,true);assert.equal(value.sourceApprovalGranted,false);r=naturalNode(t,f,[cli,'--verify',f.historicalBindingFile]);assert.equal(r.status,0);assert.equal(JSON.parse(r.stdout).sourceApprovalGranted,false);assert.equal(read(f.historicalManifest).status,'FAIL');
});

function requireCoreLayoutTemp(){
 const requested=process.env.YMCC_CORE_LAYOUT_TEST_TEMP;
 const core=simulationCorePath('Workspace');
 assert(requested===undefined||path.isAbsolute(requested),'Explicit core-layout test temp must be absolute');
 const temp=displayOwnerDirectory(requested??core),rel=path.relative(core,temp);
 if(requested!==undefined)assert(rel&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep),'Core-layout test temp must be a strict child of the G-core workspace');
 return temp;
}

function coreOwnerFixture(t){return fixture(t,{coreOwner:true});}
test('node binding scratch refuses foreign and redirected caller roots before allocating',t=>{
 const f=fixture(t),target=path.join(f.base,'temp-target'),alias=path.join(f.base,'temp-alias');
 fs.mkdirSync(target);f.junction(target,alias);
 const old=process.env.YMCC_CORE_LAYOUT_TEST_TEMP;
 const allocate=t.mock.method(fs,'mkdtempSync',()=>{throw Error('Unexpected scratch allocation');});
 try{
  for(const [root,error] of [['C:/never-allocate-node-tools-scratch',/inside G:/],[alias,/ordinary directories/]]){
   process.env.YMCC_CORE_LAYOUT_TEST_TEMP=root;
   assert.throws(()=>fixture(t),error);
   assert.throws(()=>coreOwnerFixture(t),error);
  }
  assert.equal(allocate.mock.callCount(),0);
  assert.deepEqual(fs.readdirSync(target),[]);
 }finally{
  if(old===undefined)delete process.env.YMCC_CORE_LAYOUT_TEST_TEMP;
  else process.env.YMCC_CORE_LAYOUT_TEST_TEMP=old;
 }
});
function verifyCoreCapture(f){
 const proof=verifyCapturedSourceSnapshot({manifestFile:f.manifest,repoRoot:f.repo,expectedManifestSha256:f.manifestSha});
 assert.equal(proof.status,'FROZEN_SOURCE_VERIFIED');assert.equal(proof.snapshotIntegrityVerified,true);assert.equal(proof.isCurrent,true);assert.equal(proof.sourceApprovalGranted,false);return proof;
}
test('core owner layout: node bind and verify retain real capture identity without executing packages',t=>{
 const f=coreOwnerFixture(t),marker=path.join(f.base,'package-entry-executed.txt');
 for(const root of Object.values(f.roots))fs.writeFileSync(path.join(root,'index.js'),'require("node:fs").writeFileSync('+JSON.stringify(marker)+',"EXECUTED");\n'+throwing);
 assert.equal(f.capture.captureMode,'same-descriptor-capture');assert.equal(f.capture.snapshotWorkspaceRoot,f.owner);verifyCoreCapture(f);
 const result=bound(f);assert.equal(result.packageCodeExecuted,false);assert.equal(result.sourceApprovalGranted,false);assert.equal(result.graph.packageCount,6);assert.equal(result.graphBeforeSha256,result.graphAfterSha256);assert(!fs.existsSync(marker));
 for(const name of DEFAULT_SEED_PACKAGES){const alias=path.join(f.snapshot,'node_modules',name);assert(fs.lstatSync(alias).isSymbolicLink());assert.equal(fs.realpathSync(alias),f.roots[name]);}
 const bytes=fs.readFileSync(f.bindingFile),verified=f.verify();assert.equal(verified.status,'PASS',JSON.stringify(verified.failure));assert.equal(verified.packageCodeExecuted,false);assert.equal(verified.sourceApprovalGranted,false);assert(!fs.existsSync(marker));assert(fs.readFileSync(f.bindingFile).equals(bytes));assert(fs.readFileSync(f.manifest).equals(f.manifestBytes));verifyCoreCapture(f);
});
for(const [name,target]of[
 ['unrelated non-sibling',f=>path.join(f.base,'unrelated','Mainline','YeManCC-source','YeManCC')],
 ['core root used as owner',f=>path.join(f.coreWorkspace,'Mainline','YeManCC-source','YeManCC')],
 ['escaped core owner',f=>path.resolve(f.coreWorkspace,'owner-a','..','..','escaped-owner','Mainline','YeManCC-source','YeManCC')],
 ['noncanonical repository leaf',f=>path.join(f.owner,'Mainline','YeManCC-source','Unexpected')],
])test('core owner layout: node binding rejects '+name+' with caller-pinned relocated metadata',t=>{
 const f=coreOwnerFixture(t),out=target(f);fs.mkdirSync(path.dirname(out),{recursive:true});
 // Both move endpoints are computed inside this fixture's unique G-core temp tree.
 const relative=path.relative(f.base,out);assert(relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep));f.move(f.snapshot,out);
 const manifest=path.join(out,'.ymcc-source-snapshot','manifest.json'),value=read(manifest);value.snapshotRoot=out;value.snapshotWorkspaceRoot=path.resolve(out,'../../..');writeJson(manifest,value);const bytes=fs.readFileSync(manifest);
 assert.throws(()=>bindSnapshotNodeTools({manifestFile:manifest,expectedSnapshotManifestSha256:sha(bytes),primaryRepo:f.repo}),/SNAPSHOT_SIBLING_DESTINATION_REQUIRED/);assert(!fs.existsSync(path.join(out,'node_modules')));assert(!fs.existsSync(path.join(out,'.ymcc-source-snapshot',NODE_TOOLS_BINDING_NAME)));assert(fs.readFileSync(manifest).equals(bytes));
});
test('core owner layout: node bind and verify reject reparse owner aliases without rewriting receipts',t=>{
 const f=coreOwnerFixture(t);bound(f);const binding=fs.readFileSync(f.bindingFile),real=path.join(f.coreWorkspace,'actual-owner');
 assert.equal(path.dirname(f.owner),path.join(f.coreWorkspace,'owner-a'));f.move(f.owner,real);f.junction(real,f.owner);
 const actualBinding=path.join(real,'Mainline','YeManCC-source','YeManCC','.ymcc-source-snapshot',NODE_TOOLS_BINDING_NAME);
 assert.throws(()=>bindSnapshotNodeTools({manifestFile:f.manifest,expectedSnapshotManifestSha256:f.manifestSha,primaryRepo:f.repo}),/REPARSE/);assert.match(failResult(()=>f.verify()).failure.code,/REPARSE/);assert(fs.readFileSync(actualBinding).equals(binding));assert(fs.readFileSync(path.join(real,'Mainline','YeManCC-source','YeManCC','.ymcc-source-snapshot','manifest.json')).equals(f.manifestBytes));
});
test('core owner layout: node verify rejects a changed package graph and preserves its receipt',t=>{
 const f=coreOwnerFixture(t);bound(f);const bytes=fs.readFileSync(f.bindingFile);fs.appendFileSync(path.join(f.roots.codec,'NOTICE.txt'),'changed after binding');
 const result=f.verify();assert.equal(result.status,'FAIL');assert.equal(result.failure.code,'NODE_TOOLS_GRAPH_CHANGED');assert(fs.readFileSync(f.bindingFile).equals(bytes));assert(fs.readFileSync(f.manifest).equals(f.manifestBytes));
});
test('core owner layout: real capture and node binding enter only the current compile batch',t=>{
 const f=coreOwnerFixture(t);verifyCoreCapture(f);const binding=bound(f),here=path.dirname(fileURLToPath(import.meta.url)),module=path.join(here,'controller-coordinator-pipe');
 const verifierFile=path.join(here,'source-snapshot.mjs'),expectationsFile=path.join(module,'r3-current105-expectations.json'),toolchainFile=path.join(here,'inputhost-protocol','toolchain-inputs.json');
 const expectations=read(expectationsFile);assert.equal(expectations.managedSources.length,21,'Use the original reviewed legacy21 declaration for compile-only admission');const dotnet=read(toolchainFile).pinned.find(row=>path.basename(row.path).toLowerCase()==='dotnet.exe');assert(dotnet,'Original declared dotnet.exe pin is required; never substitute a fake tool');assert.equal(sha(fs.readFileSync(dotnet.path)),dotnet.sha256);
 const build=path.join(f.owner,'Build','Validation','CoreLayoutAdmission');fs.mkdirSync(build,{recursive:true});
 const layout={schemaVersion:1,sourceAuthority:{mode:'EXPLICIT_CURRENT_CAPTURE_COMPILE_ONLY'},sourceRoot:f.snapshot,primaryRoot:f.repo,workspaceRoot:f.owner,authorizedBuildRoot:build,productMainSha256:f.capture.main.snapshot.sha256,manifestSha256:f.manifestSha,nodeBindingSha256:sha(fs.readFileSync(f.bindingFile)),expandedSourceSha256:sha(readVirtualControllerSource(path.join(f.snapshot,'native/main.cpp')).source),verifierCodeSha256:sha(fs.readFileSync(verifierFile)),expectationsSha256:sha(fs.readFileSync(expectationsFile)),managedInputContract:LEGACY_MANAGED_CONTRACT,expectedManagedSources:expectations.managedSources,dotnet};
 const actualToolFiles=[fileURLToPath(import.meta.url),verifierFile,path.join(here,'snapshot-node-tools.mjs'),path.join(module,'r3-current-compile-batch.mjs'),path.join(module,'r3-managed-input-contract.mjs'),path.resolve(here,'../../virtual_controller_runtime_source.mjs'),expectationsFile,toolchainFile];
 assert.equal(f.capture.policy.version,SNAPSHOT_POLICY.version);assert.notEqual(f.capture.policy.version,7,'The real current capture must exercise the former hardcoded7 rejection');assert.equal(binding.status,'PASS');assert.equal(binding.packageCodeExecuted,false);
 const unowned=path.join(f.owner,'Build','Validation','AnotherOwner','authority');assert.throws(()=>beginCurrentCompileBatch({layout,actualToolFiles,receiptDirectory:unowned}),/OWNED_OUTPUT_REQUIRED/);assert(!fs.existsSync(unowned));
 const wrong=read(f.manifest);wrong.policy.version=SNAPSHOT_POLICY.version+1;writeJson(f.manifest,wrong);const wrongReceipts=path.join(build,'wrong-policy-authority');
 try{assert.throws(()=>beginCurrentCompileBatch({layout:{...layout,manifestSha256:sha(fs.readFileSync(f.manifest))},actualToolFiles,receiptDirectory:wrongReceipts}),/FULL_CREATION_PASS_V7_REQUIRED/);assert(!fs.existsSync(wrongReceipts));}finally{fs.writeFileSync(f.manifest,f.manifestBytes);}
 const receiptDirectory=path.join(build,'authority'),token=beginCurrentCompileBatch({layout,actualToolFiles,receiptDirectory});assert.equal(token.kind,'CURRENT_CAPTURE_COMPILE_ONLY_IN_PROCESS_CAPABILITY');assert.equal(requireCurrentCompileBatch(token,{sourceRoot:f.snapshot,output:path.join(build,'not-built')}).managedInputContract,LEGACY_MANAGED_CONTRACT);
 const result=finishCurrentCompileBatch(token);assert.equal(result.status,'AUTHORITY_STABLE');assert.equal(result.fullSourceVerificationCalls,2);assert.equal(result.sourceApprovalGranted,false);assert.equal(result.currentConsumerAccepted,false);assert.equal(result.memberAdmissions,0);assert.equal(result.nodeTools.packageCodeExecuted,false);assert.equal(result.source.snapshotIntegrityVerified,true);assert.equal(result.source.creationStatus,'PASS');assert.equal(result.nodeTools.graphSha256,binding.graphAfterSha256);assert.throws(()=>requireCurrentCompileBatch(token),/LIVE_BRANDED_BATCH/);
 assert(!fs.existsSync(path.join(build,'not-built')));assert(fs.readFileSync(f.manifest).equals(f.manifestBytes));assert.equal(read(path.join(receiptDirectory,'authority-before.json')).sourceApprovalGranted,false);assert.equal(read(path.join(receiptDirectory,'authority-after.json')).currentConsumerAccepted,false);

 const strict=(name)=>beginCurrentCompileBatch({layout,actualToolFiles,receiptDirectory:path.join(build,name),requireCurrentSource:true});
 const current=finishCurrentCompileBatch(strict('strict-current'));
 assert.equal(current.status,'AUTHORITY_STABLE');assert.equal(current.source.isCurrent,true);assert.equal(current.fullSourceVerificationCalls,2);
 const openBeforeDrift=strict('strict-drift-at-close');
 f.write('src/contract.txt','changed after successful capture and authority admission');
 assert.throws(()=>strict('strict-drift-at-open'),/CURRENT_COMPILE_BATCH_PRIMARY_DRIFT_BEFORE_COMPILE/);
 const rejectedOpen=read(path.join(build,'strict-drift-at-open','authority-before.json'));
 assert.equal(rejectedOpen.status,'CURRENT_SOURCE_DRIFT_BEFORE_COMPILE');assert.equal(rejectedOpen.source.isCurrent,false);
 assert.deepEqual(rejectedOpen.source.sourceDiff.changed.map(row=>row.path),['src/contract.txt']);
 assert(!fs.existsSync(path.join(build,'strict-drift-at-open','authority-after.json')));
 assert.throws(()=>finishCurrentCompileBatch(openBeforeDrift),/CURRENT_COMPILE_BATCH_PRIMARY_DRIFT_AFTER_COMPILE/);
 const rejectedClose=read(path.join(build,'strict-drift-at-close','authority-after.json'));
 assert.equal(rejectedClose.status,'CURRENT_SOURCE_DRIFT_AFTER_COMPILE');assert.equal(rejectedClose.currentConsumerAccepted,false);
 assert.deepEqual(rejectedClose.source.sourceDiff.changed.map(row=>row.path),['src/contract.txt']);
 assert.throws(()=>requireCurrentCompileBatch(openBeforeDrift),/LIVE_BRANDED_BATCH/);
 const frozen=finishCurrentCompileBatch(beginCurrentCompileBatch({layout,actualToolFiles,receiptDirectory:path.join(build,'frozen-authority')}));
 assert.equal(frozen.status,'AUTHORITY_STABLE');assert.equal(frozen.source.isCurrent,false);assert.equal(frozen.currentConsumerAccepted,false);
 assert(fs.readFileSync(f.manifest).equals(f.manifestBytes));
});
