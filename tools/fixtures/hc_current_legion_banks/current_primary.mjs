// Fixed current HC source oracle; no constructor, device, mode or HC DLL use.
import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';
import {closeBrace} from '../hc_remaining_model_capabilities/expectations.mjs';
import {resolveHwinfoInput} from '../hwinfo_fixture_output.mjs';
const required=new Map([
 ['LegionController.cs','681bf4fe6e46de22694e2aa6eacc274686eb2c85'],
 ['LegionControllerBase.cs','75aa88aa4d62b501c4391cfb4fe35b187abb5d71'],
 ['LegionControllerS.cs','cae895846f2d4d09adb70681c1f1b7276069ff07'],
].map(([name,blob])=>['HandheldCompanion/Controllers/Lenovo/'+name,blob]));
export function currentLegionPrimary(workspace){
 const root=path.join(workspace,'Build/Validation/HC-ModelCapabilities-20261017/ControllerMotion/CurrentLegionBanks-20261018');
 const manifest=path.join(root,'REFERENCE.json');
 const commit='a250b19a4b7e29dac3b383f2d1ac517d1af43e4e';
 // Never mask a corrupt legacy manifest. Without one, use the independently
 // pinned, unmodified upstream text (including its original line endings).
 const bundled=!fs.existsSync(manifest);
 const bundlePath=path.join(import.meta.dirname,'hc-a250b19a.json');
 let reference,bundle;
 if(bundled){
  const input=resolveHwinfoInput(bundlePath);
  if(fs.statSync(input).size>100000)throw Error('Oversize Legion reference');
  bundle=JSON.parse(fs.readFileSync(input,'utf8'));
  if(bundle.repository!=='Valkirie/HandheldCompanion'||bundle.commit!==commit||
    createHash('sha256').update(bundle.license).digest('hex')!=='d1b536a4e61f3c1f6ccc2db283186a70f4ce94083bc65c0a5f3f00a42ff21f30')
   throw Error('Fixed Legion reference mismatch');
  const digests=['c55fe8c35cfde035526933302f2c5256a887aa867ee314c05839b0e475e826da',
   '981979093a16d56f40e392934f59c5321c3be82b17c2198b990357a94444d908',
   'd33706e01a16a6c5eb33927c99d06f62015a5756c70e3fe49bbd2b9d058dd234'];
  reference={commit,files:[...required].map(([file,gitBlob],i)=>({
   path:file,gitBlob,sha256:digests[i],bundle:input
  }))};
 }else reference=JSON.parse(fs.readFileSync(resolveHwinfoInput(manifest),'utf8'));
 if(!Array.isArray(reference.files))throw Error('Invalid Legion primary manifest');
 for(const [name,blob] of required){
  const matches=reference.files.filter(row=>row.path===name);
  if(matches.length!==1||matches[0].gitBlob!==blob)throw Error('Missing or ambiguous fixed primary: '+name);
 }
 const tree=bundled?null:JSON.parse(fs.readFileSync(path.join(workspace,'Docs/Research/PcCapabilities-HC-CTW-20261014/upstream/hc-tree.json'),'utf8'));
 if(reference.commit!==commit||(!bundled&&tree.sha!==commit))throw Error('Fixed current reference mismatch');
 const files=reference.files.map(p=>{const b=bundled?Buffer.from(bundle.sources[path.basename(p.path)]):fs.readFileSync(resolveHwinfoInput(p.destination)),blob=createHash('sha1').update(Buffer.concat([Buffer.from('blob '+b.length+'\0'),b])).digest('hex'),sha256=createHash('sha256').update(b).digest('hex');if(blob!==p.gitBlob||sha256!==p.sha256||(!bundled&&tree.tree.find(x=>x.path===p.path)?.sha!==blob))throw Error('Primary content/blob mismatch '+p.path);return{...p,text:b.toString('utf8')};});
 const tablet=files.find(x=>x.path==='HandheldCompanion/Controllers/Lenovo/LegionController.cs').text,gos=files.find(x=>x.path==='HandheldCompanion/Controllers/Lenovo/LegionControllerS.cs').text,base=files.find(x=>x.path==='HandheldCompanion/Controllers/Lenovo/LegionControllerBase.cs').text;
 const constants={};for(const [name,expected]of Object.entries({LCONTROLLER_ACCE_IDX:35,LCONTROLLER_GYRO_IDX:41,RCONTROLLER_ACCE_IDX:48,RCONTROLLER_GYRO_IDX:54})){const m=tablet.match(new RegExp('private byte '+name+' = (\\d+);'));if(!m||Number(m[1])!==expected)throw Error('Current constant '+name);constants[name]=expected;}
 const start=tablet.indexOf('switch (idx)'),open=tablet.indexOf('{',start),tabletSwitch=tablet.slice(start,closeBrace(tablet,open)+1);if(start<0||!tabletSwitch.includes('case 0:')||!tabletSwitch.includes('case 1:'))throw Error('Current actual two-bank switch absent');
 const single=[...gos.matchAll(/^\s*([ag][XYZ]\s*=\s*[^;]+;)/gm)].map(m=>m[1]);if(single.length!==6)throw Error('Six current GoS source assignments required');
 const loop=/for\s*\(byte idx = 0; idx <= 1; \+\+idx\)/.test(tablet);if(!loop||!tablet.includes('Inputs.GyroState.SetGyroscope(gX, gY, gZ);')||!tablet.includes('gamepadMotion.ProcessMotion(gX, gY, gZ, aX, aY, aZ, delta);'))throw Error('Current actual dual processing/readout call contract changed');
 const attachStart=tablet.indexOf('public override void AttachDetails(PnPDetails details)'),attachOpen=tablet.indexOf('{',attachStart);if(attachStart<0||attachOpen<0)throw Error('Actual current AttachDetails absent');const attach=tablet.slice(attachStart,closeBrace(tablet,attachOpen)+1);
 if(!attach.includes('if (IsHidReportMisaligned())')||/CONTROLLER_(ACCE|GYRO)_IDX\s*[-+]?=/.test(attach))throw Error('Current AttachDetails IMU boundary changed');
 return{constants,tabletSwitch,single,attachment:attach,files,reference,minOffsets:{tabletLeft:47,tabletRight:60,goS:26},dualSourceLoop:true,perBankProcessingInHc:true,secondGenerationGzTodo:tablet.includes('todo: invert gZ on LGO2')};
}
