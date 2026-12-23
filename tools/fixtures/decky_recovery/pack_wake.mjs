import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {withRetentionSnapshotWriter} from '../hwinfo_fixture_output.mjs';

const [key]=process.argv.slice(2);
if(!/^D4-\d{8}-\d{6}-[0-9a-f]{8}$/.test(key)||process.argv.length!==3)
 throw Error('Invalid Decky wake receipt');
const workspace=path.resolve(import.meta.dirname,'../../../../../..');
const python=path.join(workspace,'Environment/Toolchains/python-embed/3.13.17/python.exe');
withRetentionSnapshotWriter((_limits,writer)=>{
 if(_limits.runEntries<2||_limits.runBytes<16*1024*1024)throw Error('Insufficient wake snapshot reservation');
 if(!Number.isInteger(writer))throw Error('Expected exclusive storage writer');
 const child=spawnSync(python,['-I','-B',path.join(import.meta.dirname,'pack_wake.py'),key],{
  cwd:process.cwd(),stdio:[writer,'inherit','inherit'],windowsHide:true
 });
 if(child.error)throw child.error;
 process.exitCode=child.status??1;
});
