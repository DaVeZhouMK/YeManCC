import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {spawnSync} from 'node:child_process';import {createRequire} from 'node:module';import {verifyExecution,displayFeedJobEnvironment} from './run.mjs';
import {displayOwnerDirectory} from '../../../boot_modes_fixture/harness.mjs';
const root=path.resolve(process.argv[2]),module='tools/ymcc_sim/global/monitor-display-feed-consumer',input=path.join(root,'input-sources'),read=file=>JSON.parse(fs.readFileSync(file,'utf8')),write=(file,value)=>fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n'),sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),need=(v,c)=>{if(!v)throw Error(c);},spec=read(path.join(input,module,'spec.json')),tool=read(path.join(input,module,'toolchain-inputs.json')),ledger=[];let compiler;
const {makePaths} = createRequire(import.meta.url)(path.join(input, path.dirname(spec.observer), "paths.cjs"));
function withCompilerJunction(mirror, run) {
 const target = fs.realpathSync.native(tool.esbuildPackageRoot);
 const modules = path.join(displayOwnerDirectory(mirror), 'node_modules');
 fs.mkdirSync(modules);
 const link = path.join(modules, 'esbuild');
 fs.symlinkSync(target, link, 'junction');
 const identity = fs.lstatSync(link, { bigint: true });
 try {
  need(identity.isSymbolicLink() && fs.realpathSync.native(link) === target, 'DISPLAY_FEED_COMPILER_LINK');
  return run();
 } finally {
  displayOwnerDirectory(modules);
  const current = fs.lstatSync(link, { bigint: true });
  need(current.isSymbolicLink() && current.dev === identity.dev && current.ino === identity.ino &&
   current.birthtimeNs === identity.birthtimeNs && fs.realpathSync.native(link) === target, 'DISPLAY_FEED_COMPILER_LINK_CHANGED');
  fs.unlinkSync(link);
 }
}
try{process.env.ESBUILD_BINARY_PATH=tool.esbuildExecutable;compiler=createRequire(import.meta.url)(tool.esbuildModule);need(compiler.version===tool.esbuildVersion,'DISPLAY_FEED_COMPILER_VERSION');
 async function execute(label,fault=null){const dir=path.join(root,label),mirror=path.join(dir,'source-repo');fs.mkdirSync(mirror,{recursive:true});for(const relative of spec.sources){const to=path.join(mirror,relative);fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(path.join(input,relative),to);}
 if(fault){const file=path.join(mirror,fault.path),before=fs.readFileSync(file,'utf8');need(before.split(fault.before).length===2,'DISPLAY_FEED_FAULT_ANCHOR_CHANGED');fs.writeFileSync(file,before.replace(fault.before,fault.after));}
 const temp=path.join(dir,'tmp');fs.mkdirSync(temp);const env={...displayFeedJobEnvironment(temp),YMCC_DISPLAY_FEED_OUT:makePaths(dir,mirror).legacy,YMCC_TDP_DISPLAY_ROOT:dir,YMCC_TDP_DISPLAY_PROFILE:path.join(input,module,'toolchain-inputs.json'),LOCALAPPDATA:path.join(dir,'local-appdata'),APPDATA:path.join(dir,'appdata')};const args=['--require',path.join(input,spec.observer),path.join(mirror,spec.script)],child=withCompilerJunction(mirror,()=>spawnSync(process.execPath,args,{cwd:mirror,env,windowsHide:true,encoding:'utf8',timeout:15000,maxBuffer:2*1024*1024}));fs.writeFileSync(path.join(dir,'stdout.log'),child.stdout??'');fs.writeFileSync(path.join(dir,'stderr.log'),child.stderr??'');const execution={label,program:process.execPath,args,exitCode:child.status,signal:child.signal,error:child.error?.code??null,pid:child.pid};ledger.push(execution);write(path.join(dir,'execution.json'),execution);
 const reportFile=path.join(dir,'private-output',spec.report),boundaryFile=path.join(dir,'boundary-observation.json'),raw={...execution,stdout:child.stdout??'',stderr:child.stderr??'',report:fs.existsSync(reportFile)?read(reportFile):null,boundary:fs.existsSync(boundaryFile)?read(boundaryFile):null},verified=verifyExecution(raw,spec,{fault});
 const buildFile=path.join(dir,'build-001.json'),build=read(buildFile),actual=Object.keys(build.metafile.inputs).filter(name=>name!=='<stdin>').map(name=>path.relative(mirror,path.resolve(mirror,name)).replaceAll('\\','/')).sort();need(JSON.stringify(actual)===JSON.stringify([...spec.buildInputs].sort())&&Object.values(build.metafile.outputs).every(row=>row.imports.length===0),'DISPLAY_FEED_UNREVIEWED_COMPILED_GRAPH');need(build.outputFiles===1,'DISPLAY_FEED_ONE_OUTPUT_REQUIRED');const program=path.join(dir,'private-output',spec.program),observed=path.join(dir,'build-001-0.mjs');need(sha(program)===sha(observed),'DISPLAY_FEED_EXECUTED_PROGRAM_CHANGED');const rebuilt=await compiler.build({...build.options,absWorkingDir:build.workingDirectory,metafile:false});need(rebuilt.outputFiles.length === 1, 'DISPLAY_FEED_ONE_REBUILD_OUTPUT_REQUIRED');
 const rebuildBytes = rebuilt.outputFiles[0].contents;
 const rebuildSha256 = crypto.createHash('sha256').update(rebuildBytes).digest('hex');
 need(rebuildBytes.length === fs.statSync(program).size && rebuildSha256 === sha(program), 'DISPLAY_FEED_METADATA_CHANGED_PROGRAM');
 for(const relative of spec.sources){const bytes=fs.readFileSync(path.join(input,relative)),expected=fault&&relative===fault.path?Buffer.from(bytes.toString('utf8').replace(fault.before,fault.after)):bytes;need(fs.readFileSync(path.join(mirror,relative)).equals(expected),'DISPLAY_FEED_PRIVATE_SOURCE_DRIFT');}
 return{...verified,program,programSha256:sha(program),report:fault?null:reportFile,metafile:buildFile,boundary:boundaryFile,actualCompilerInputs:actual,metadataEnabledAndDisabledBytesEqual:true,rebuildBytes:rebuildBytes.length,rebuildSha256,rebuildExecuted:false,originalScriptAndAssertionsUnchanged:true};
 }
 const positive=await execute('positive'),negatives=[];for(const fault of spec.faults)negatives.push(await execute('negative-'+fault.id,fault));write(path.join(root,'process-ledger.json'),ledger);write(path.join(root,'actual-faults.json'),{faults:spec.faults,originalAssertionsChanged:false,productChanges:0,historicalFailures:false});write(path.join(root,'worker-result.json'),{status:'PASS',passed:true,positive,negatives,productChanges:0});console.log(JSON.stringify({status:'PASS',checks:positive.checks,negativeFaults:negatives.map(r=>r.fault)}));
}catch(error){write(path.join(root,'worker-failure.json'),{status:'FAIL',message:error.message,stack:error.stack,ledger});console.error(error.stack);process.exitCode=2;}finally{compiler?.stop();}
