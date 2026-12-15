import fs from'node:fs';import path from'node:path';import assert from'node:assert/strict';import{pathToFileURL}from'node:url';
import{verifyPresetContract}from'./preset-contract.mjs';
export async function checkMigrationRejections(out,modelPath){
 fs.mkdirSync(out,{recursive:true});const m=await import(pathToFileURL(modelPath).href),cases=[];
 for(const[id,patch,expected]of[
  ['wrong-id-label',{HUD_DATA_PRESETS:m.HUD_DATA_PRESETS.map(p=>p.value==='minimal'?{...p,label:'简约'}:p)},'preset ID, label or order'],
  ['unreviewed-visual-order',{HUD_DATA_PRESETS:[...m.HUD_DATA_PRESETS].reverse()},'preset ID, label or order'],
  ['wrong-default-id',{HUD_DEFAULT_DATA_PRESET:'minimal'},'default preset ID'],
  ['same-size-wrong-field',{hudDataPresetFields(preset){
    const fields=m.hudDataPresetFields(preset);
    return preset==='standard'?{...fields,gpuClock:false,gpuVoltage:true}:fields;
  }},'standard HUD switches'],
 ]){
  await assert.rejects(verifyPresetContract({...m,...patch},out), error =>
    error.code==='ERR_ASSERTION' && error.message.split('\n')[0]===expected, id);
  cases.push({id,status:'PASS',expected:'REJECTED',actual:'REJECTED',message:expected,scope:'metadata guard negative control; not product behavior coverage'});
 }
 const result={schema:'ymcc.monitor-template-migration-rejections.v1',status:'PASS',ok:true,cases,productSourcesModified:false};
 fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2),{flag:'wx'});return result;
}
