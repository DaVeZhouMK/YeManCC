<# Unified source inventory, reviewed desktop simulations, sleep replay and result differences.
   Reuses the existing ymcc_sim environment; no OS sleep or installed-product control. #>
[CmdletBinding()]
param(
 [ValidateSet('inventory','plan','run','replay','compare','corpus','replay-plan','log-check','signal-check','audit')][string]$Mode='inventory',
 [ValidateSet('desktop','full','sleep')][string]$Profile='desktop',
 [string]$Domains='',
 [string]$Tests='',
 [ValidateScript({ $_.Length -le 1024 -and $_ -cmatch '^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*(?:,[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*)*$' })][string[]]$Capabilities,
 [string]$EvidenceDir='',
 [string]$PayloadRoot='',
 [string]$CompleteHostContract='',
 [string]$RuntimeRoot='',
 [string]$SharedRuntimeRoot='',
 [string]$LightingPayloadRoot='',
 [string]$ExpectedHelperSha256='',
 [string]$HcProfile='',
 [string]$HcVersion='',
 [string]$LegacyHostRoot='',
 [string]$FanToolLoadPlan='',
 [string]$FanToolLoadPlanSha256='',
 [string]$MonitorFieldLogInput='',
 [string]$LogPath='',
 [string]$Baseline='',
 [string]$Candidate='',
 [string]$LogRoot='',
 [string]$MaxArchives='',
 [string]$Archive='',
 [string]$Python='',
 [switch]$StdoutOnly,
 [string]$Receipts='',
 [switch]$AuditRegistered,
 [switch]$RequireAll,
 [switch]$SingleCase,
 [switch]$CommonHidRuntimeOnly,
 [string]$CommonHidRuntimeCase='',
 [string]$MainFile='',
 [string]$HeaderRoot=''
)
$ErrorActionPreference='Stop'
if($PSBoundParameters.ContainsKey('CommonHidRuntimeOnly') -and -not $CommonHidRuntimeOnly){throw 'COMMON_HID_RUNTIME_ONLY_MUST_BE_ENABLED'}
foreach($commonHidInput in @('CommonHidRuntimeCase','MainFile','HeaderRoot')){
 if($PSBoundParameters.ContainsKey($commonHidInput) -and [string]::IsNullOrWhiteSpace([string]$PSBoundParameters[$commonHidInput])){throw ('COMMON_HID_INPUT_MUST_NOT_BE_EMPTY_'+$commonHidInput)}
}
if($PSBoundParameters.ContainsKey('Capabilities')){
 if(@($Capabilities).Count -eq 0 -or @($Capabilities).Count -gt 64){throw 'CAPABILITY_INVALID_ARGUMENT'}
 if($Mode -notin @('inventory','plan','run')){throw 'CAPABILITY_UNSUPPORTED_MODE'}
}
$simRoot=Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$entry=Join-Path $simRoot 'global\cli.mjs'
$arguments=@($entry,'--mode',$Mode,'--profile',$Profile)
if($PSBoundParameters.ContainsKey('MaxArchives')){
 if([string]::IsNullOrWhiteSpace($MaxArchives)){throw 'INVALID_MAX_ARCHIVES'}
 $arguments+=@('--max-archives',$MaxArchives)
}
if($CommonHidRuntimeOnly){$arguments+='--common-hid-runtime-only'}
foreach($commonHidPair in @(@('--common-hid-runtime-case',$CommonHidRuntimeCase),@('--MainFile',$MainFile),@('--HeaderRoot',$HeaderRoot))){
 if(-not [string]::IsNullOrWhiteSpace([string]$commonHidPair[1])){$arguments+=@([string]$commonHidPair[0],[string]$commonHidPair[1])}
}
foreach($capabilityValue in $Capabilities){$arguments+=@('--capability',$capabilityValue)}
foreach($pair in @(
 @('--domain',$Domains),@('--test',$Tests),@('--out-dir',$EvidenceDir),
 @('--payload-root',$PayloadRoot),@('--complete-host-contract',$CompleteHostContract),@('--runtime-root',$RuntimeRoot),@('--shared-runtime-root',$SharedRuntimeRoot),@('--lighting-payload-root',$LightingPayloadRoot),@('--expected-helper-sha256',$ExpectedHelperSha256),@('--hc-profile',$HcProfile),@('--hc-version',$HcVersion),@('--legacy-host-root',$LegacyHostRoot),@('--fan-tool-load-plan',$FanToolLoadPlan),@('--fan-tool-load-plan-sha256',$FanToolLoadPlanSha256),@('--monitor-field-log-input',$MonitorFieldLogInput),@('--log-path',$LogPath),@('--baseline',$Baseline),@('--candidate',$Candidate),@('--log-root',$LogRoot),@('--archive',$Archive),@('--python',$Python)
)) {if(-not [string]::IsNullOrWhiteSpace([string]$pair[1])){$arguments+=@([string]$pair[0],[string]$pair[1])}}
foreach($receipt in ($Receipts -split ',')){if(-not [string]::IsNullOrWhiteSpace($receipt)){$arguments+=@('--receipt',$receipt.Trim())}}
$pwsh=Join-Path $PSHOME 'pwsh.exe'
if(-not(Test-Path -LiteralPath $pwsh)){
 $command=Get-Command pwsh.exe -ErrorAction SilentlyContinue
 if($command){$pwsh=$command.Source}else{$pwsh=Join-Path $PSHOME 'powershell.exe'}
}
$arguments+=@('--powershell',$pwsh)
if($AuditRegistered){$arguments+='--audit-registered'}
if($RequireAll){$arguments+='--require-all'}
if($SingleCase){$arguments+='--single-case'}
if($StdoutOnly){$arguments+='--stdout-only'}
$workspace='G:\YeManCC-Work'
$workspacePrefix=$workspace+'\'
if(-not [IO.Path]::GetFullPath($simRoot).StartsWith($workspacePrefix,[StringComparison]::OrdinalIgnoreCase)){
 $node=Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1
 & $node.Source @arguments
 exit $LASTEXITCODE
}
. (Join-Path $simRoot 'lib\sim_core.ps1')
$null=Resolve-SimEvidenceDirectory $simRoot
$nodeDir=Resolve-SimEvidenceDirectory (Join-Path $workspace 'Environment\Toolchains\nodejs\node-v22.14.0-win-x64')
$node=Get-Item -LiteralPath (Join-Path $nodeDir 'node.exe') -Force
if($node.PSIsContainer -or ($node.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'GLOBAL_WORKSPACE_NODE_MUST_BE_ORDINARY_FILE'}
$temp=Resolve-SimEvidenceDirectory $(if($env:YMCC_SIM_MANAGED_RUN){$env:TEMP}else{Join-Path $workspace 'Testing\YMCC\Evidence\Build\Sim\Temp'})
if(!$StdoutOnly -and !(Test-Path -LiteralPath $temp -PathType Container)){
 if($env:YMCC_SIM_MANAGED_RUN){throw 'GLOBAL_WORKSPACE_TEMP_MISSING'}
 [void][IO.Directory]::CreateDirectory($temp)
}
$overrides=@{TEMP=$temp;TMP=$temp;TMPDIR=$temp;ESBUILD_TEMP_DIR=$temp;NODE_DISABLE_COMPILE_CACHE='1';
 NODE_OPTIONS=$null;NODE_PATH=$null;NODE_V8_COVERAGE=$null;NODE_COMPILE_CACHE=$null}
$saved=@{}
try{
 foreach($name in $overrides.Keys){
  $saved[$name]=[Environment]::GetEnvironmentVariable($name,'Process')
 }
 Restore-SimProcessEnvironment $overrides
 & $node.FullName @arguments
 $code=$LASTEXITCODE
}finally{
 Restore-SimProcessEnvironment $saved
}
exit $code
