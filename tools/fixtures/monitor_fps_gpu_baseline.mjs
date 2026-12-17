import fs from 'node:fs';
import path from 'node:path';
import {resolveHwinfoBaseline} from './hwinfo_fixture_output.mjs';

export function fpsGpuInputs(args=process.argv.slice(2)) {
  if (args.length===1 && args[0]==='--current-only') return {baseline:null,sides:['after']};
  if (args.length) throw Error('Expected no flags or --current-only');
  const archive=path.resolve(process.env.YMCC_FPS_GPU_SOURCE_OUT||'../../../Build/Tasks/YMCC-Steam-HUD-Probe/monitor-fps-gpu-source-20261016');
  const pin='3d4eee16d54e4d642c32a2d7e7dc965c49df8fd673c6c5f67297f5ebab5725d5';
  const manifest=resolveHwinfoBaseline(path.join(archive,'BASELINE.json'),pin);
  const baseline=path.join(archive,'before');
  for(const [name,sha] of Object.entries(JSON.parse(fs.readFileSync(manifest,'utf8')).files)){
    resolveHwinfoBaseline(path.join(baseline,name),sha);
  }
  return {baseline,sides:['before','after']};
}
