import {withFreshFixtureOutput} from '../hwinfo_fixture_output.mjs';
import {spawnSync} from 'node:child_process';
import path from 'node:path';

const [python,output,scope]=process.argv.slice(2);
if(!['late-wake','timeout','negative'].includes(scope))throw Error('unknown sleep scope');
const args=scope==='negative'?['late-wake','--mutation','late-wake-monitor-sender']:[scope];
withFreshFixtureOutput(output,(dir,env,measure,writer)=>{
 if(!Number.isInteger(writer))throw Error('missing writer');
 const child=spawnSync(python,['-B',path.resolve('tools/sleep_residency_evidence_selftest.py'),'--component-scope',...args,'--output-dir',dir],{
  cwd:process.cwd(),windowsHide:true,stdio:[writer,'inherit','inherit'],env:{...env,YMCC_RESIDENCY_RESERVED_OUTPUT:dir,PATH:path.dirname(process.execPath)+';'+env.PATH}
 });
 if(child.error)throw child.error;
 process.exitCode=child.status??1;
},{boundedOutput:true});
