import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {withFreshFixtureOutput,withHwinfoFixtureOutput} from '../hwinfo_fixture_output.mjs';

const [name,mode,output,python,...args]=process.argv.slice(2);
const steamOnly=name==='sleep_steam_only_selftest.py';
const mutation=name==='inputhost_shared_gate_mutation_selftest.py';
const tdp=name==='tdp_parent_static_selftest.py';
const supported=tdp||mutation||steamOnly||['sleep_residency_evidence_selftest.py','sleep_non_user_wake_selftest.py',
 'sleep_request_fallback_selftest.py','sleep_recovery_api_selftest.py'].includes(name);
const largeScratch=mode==='scratch'&&output==='-'&&
 ((tdp&&!args.some(arg=>arg.startsWith('--out')))||(mutation&&args.length===3&&args[1]==='--build-manifest'));
const scratch=largeScratch||mode==='scratch'&&(steamOnly||name==='sleep_recovery_api_selftest.py')&&
 output==='-'&&!args.some(arg=>arg.startsWith('--out'))&&
 (steamOnly?!args.includes('--prepare-only'):args.includes('--api-only')||args.includes('--identity-compatibility-only'));
if(!supported||
   !(scratch||mode==='fresh'||mode==='empty'&&name==='sleep_non_user_wake_selftest.py'))throw Error('INVALID_SLEEP_ENTRY');
const script=path.resolve(import.meta.dirname,'../..',name);
const cwd=process.cwd();
if(scratch)process.chdir(path.dirname(path.dirname(script)));
function run(_dir,env,_measure,writer){
 if(!Number.isInteger(writer))throw Error('FIXTURE_STORAGE_WRITER_REQUIRED');
 const target=scratch?_dir:output;
 const childArgs=largeScratch?(tdp?[...args,'--output-dir',target]:[args[0],target,...args.slice(1)]):
  [...args,...(scratch?['--output',target]:[])];
 const child=spawnSync(python,['-B',script,...childArgs],{
  env:{...env,YMCC_RESIDENCY_RESERVED_OUTPUT:target,YMCC_STEAM_ONLY_SCRATCH:steamOnly&&scratch?target:'',PATH:path.dirname(process.execPath)+';'+env.PATH},
  cwd,stdio:[writer,'inherit','inherit'],windowsHide:true
 });
 if(child.error)throw child.error;
 process.exitCode=child.status??1;
}
if(largeScratch)withHwinfoFixtureOutput(null,'standalone-output',run,{logCleanup:()=>{}});
else if(scratch)withHwinfoFixtureOutput(null,steamOnly?'native-scratch':'sleep-api',run);
else if(mode==='empty')withHwinfoFixtureOutput(output,'sleep-wake',run);
else withFreshFixtureOutput(output,run,{boundedOutput:steamOnly||mutation||tdp});
