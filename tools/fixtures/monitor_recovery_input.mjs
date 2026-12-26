import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {monitorMemoryTemp,resolveHwinfoInput} from './hwinfo_fixture_output.mjs';
import {archivePowerShell,archiveEnvironment} from './fixture_failure_budget.mjs';
import {fixtureOutputDirectory} from '../boot_modes_fixture/harness.mjs';

const inputs=new Map([
  ['global',['Build/Tasks/YMCC-Steam-HUD-Probe/fps-limit-log-audit-20261012/CURRENT-GLOBAL-NATIVE.json',908,'2AEB53B14FB691643019A512328874DEBBACA6D08C9300B312BDBA76BACFD7BA']],
  ['limit', ['Build/Tasks/YMCC-Steam-HUD-Probe/fps-limit-log-audit-20261012/native-fps-payloads.json',7519,'116A498289E684026236BC0B1717259979834890037AF70872701D9078680B8A']],
  ['low', ['Build/Tasks/YMCC-Steam-HUD-Probe/fps1-cause-20261013/native-hw-before.jsonl',66408,'C2A8D085EA2A0A7DF0B2EE4D15160A25417C01C7B6F9DEE979538DC9D5C5B6E6']],
]);
const recovery='G:/YeManCC-Work/模拟夹具-唯一保留/恢复.zip';

// Extract only the fixed member to memory, even if all historical reports are gone.
export function readMonitorRecoveryInput(key,out){
  const [name,length,digest]=inputs.get(key);
  const archive=resolveHwinfoInput(recovery);
  if(fs.statSync(archive).size>16*1024*1024)throw Error('Recovery archive exceeds 16 MiB');
  const cwd=out===undefined?process.cwd():fixtureOutputDirectory(out);
  const temp=out===undefined?monitorMemoryTemp():cwd;
  const script=`
    $ErrorActionPreference='Stop'
    $zip=& $env:YMCC_REPLAY_READER $env:YMCC_REPLAY_ARCHIVE
    try {
      $matchesFound=@($zip.Entries | Where-Object FullName -CEQ $env:YMCC_REPLAY_NAME)
      if($matchesFound.Count -ne 1 -or $matchesFound[0].Length -ne [int]$env:YMCC_REPLAY_SIZE){throw 'Invalid replay member'}
      $s=$matchesFound[0].Open()
      try {
        $bytes=[byte[]]::new($matchesFound[0].Length)
        $s.ReadExactly($bytes,0,$bytes.Length)
        if($s.ReadByte() -ne -1){throw 'Invalid replay size'}
        [Console]::OpenStandardOutput().Write($bytes,0,$bytes.Length)
      } finally {$s.Dispose()}
    } finally {$zip.Dispose()}
  `;
  const data=execFileSync(archivePowerShell,['-NoProfile','-NonInteractive','-Command',script],{
    cwd,windowsHide:true,timeout:15000,maxBuffer:128*1024,
    env:{...archiveEnvironment(temp),YMCC_REPLAY_NAME:name,YMCC_REPLAY_READER:resolveHwinfoInput(path.resolve(import.meta.dirname,'./open_recovery_zip.ps1')),YMCC_REPLAY_ARCHIVE:archive,YMCC_REPLAY_SIZE:String(length)}
  });
  if(data.length!==length||createHash('sha256').update(data).digest('hex').toUpperCase()!==digest)
    throw Error('Recovery input hash mismatch: '+name);
  return data;
}

export function monitorReplay(key,out,override){
  const [name,length,digest]=inputs.get(key);
  const source=path.join('G:/YeManCC-Work',name);
  if(override)return resolveHwinfoInput(override);
  if(process.env.YMCC_SIM_RECOVERY_ONLY!=='1' && fs.existsSync(source)){
    const file=resolveHwinfoInput(source);
    if(fs.statSync(file).size!==length||createHash('sha256').update(fs.readFileSync(file)).digest('hex').toUpperCase()!==digest)
      throw Error('Historical replay changed: '+name);
    return file;
  }
  if(key==='low'&&process.env.YMCC_SIM_RECOVERY_ONLY!=='1'&&!fs.existsSync(recovery))return null;
  if(key==='limit')return readMonitorRecoveryInput(key,out);
  const dest=path.join(fixtureOutputDirectory(out),path.basename(name));
  fs.writeFileSync(dest,readMonitorRecoveryInput(key,out),{flag:'wx'});
  return dest;
}
