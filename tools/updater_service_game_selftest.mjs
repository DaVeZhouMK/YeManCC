import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const require=createRequire(path.join(root,'package.json')),{build}=require('esbuild');
const outputArgument = process.argv[2];
const stdoutOnly = outputArgument === undefined || outputArgument === '--stdout-only';
const output = stdoutOnly ? null : path.resolve(outputArgument);
if(output)fs.mkdirSync(path.dirname(output),{recursive:true});
else{
 const workspace=path.resolve(fs.realpathSync(root),'..','..','..');
 const temp=fs.realpathSync(path.join(workspace,'Temp'));
 const relative=path.relative(workspace,temp);
 if(!relative||relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw Error('Fixture Temp must be inside the workspace');
 for(const key of ['TMP','TEMP','TMPDIR','ESBUILD_TEMP_DIR'])process.env[key]=temp;
}
const bundle=await build({entryPoints:[path.join(root,'tools/updater_service_game_selftest.ts')],bundle:true,platform:'node',format:'esm',...(output?{outfile:output}:{write:false}),alias:{'@':path.join(root,'src')},plugins:[{name:'shared-game-memory-evidence',setup(b){
 b.onResolve({filter:/gamePolicyTarget$/},()=>({path:'gamePolicyTarget',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:`const f=globalThis.__updaterGameFixture;export const getPolicyGame=()=>f.game;export const isPolicyGameInitialized=()=>f.known;export const isPolicyGameCurrent=isPolicyGameInitialized;export const subscribePolicyGameReadiness=fn=>{fn(f.known);return()=>{};};export const subscribePolicyGameStatus=fn=>{f.listeners.add(fn);if(f.known)fn(f.game);return()=>f.listeners.delete(fn);};export const isPolicyTargetCurrent=()=>false;export const refreshPolicyGameStrict=async()=>{f.refreshes=(f.refreshes||0)+1;return f.game;};export const detectPolicyGame=async()=>f.game;export const gamePolicyKey=()=>'';export const samePolicyGame=(a,b)=>a===b;`,loader:'js'}));
}}]});
const args=process.argv.slice(3);
const result=output?spawnSync(process.execPath,[output,...args],{cwd:root,stdio:'inherit'}):
 spawnSync(process.execPath,['--input-type=module','-',...args],{cwd:root,input:bundle.outputFiles[0].contents,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:4*1024*1024});
if(stdoutOnly){
 process.stdout.write(result.stdout??'');
 process.stderr.write(result.stderr??'');
}
if(result.error)throw result.error;
if(stdoutOnly&&result.status===0){
 const lines=result.stdout.split(/\r?\n/).filter(Boolean);
 const terminal=lines.at(-1)?.match(/^UPDATER_SERVICE_GAME_SELFTEST_OK checks=([1-9]\d*) \(/);
 if(!terminal||Number(terminal[1])!==lines.filter(line=>line.startsWith('PASS ')).length)throw Error('Missing or incomplete updater service completion report');
}
process.exitCode=result.status??1;
