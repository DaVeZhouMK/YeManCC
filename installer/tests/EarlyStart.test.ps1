# Run only against a locally built installer. The actual PrepareCore runs with
# memory-backed file and service ports. Never invoke Prepare or Register here.
param([Parameter(Mandatory)][string]$Installer)
$ErrorActionPreference='Stop'
$assembly=[Reflection.Assembly]::LoadFile((Resolve-Path -LiteralPath $Installer).Path)
$type=$assembly.GetType('YeMan.Setup.EarlyStart',$true)
$core=$type.GetMethod('PrepareCore',[Reflection.BindingFlags]'Static,NonPublic')
if(!$core){throw 'Missing preparation method'}
$exe='C:\EarlyStart\EarlyStart.exe'
$dll='C:\EarlyStart\Cassia.dll'
$utility=Join-Path $env:windir 'Microsoft.NET\Framework\v4.0.30319\InstallUtil.exe'
$resources=@($assembly.GetManifestResourceNames() | Where-Object { $_ -like 'early.*' })
if($resources.Count -ne 2 -or 'early.EarlyStart.exe' -notin $resources -or 'early.Cassia.dll' -notin $resources){throw 'Wrong installer resources'}

function Test-EarlyStartCase([string]$CaseName,[bool]$Installed,[string[]]$Files,[string[]]$Expected,[bool]$Failure=$false){
 $state=@{installed=$Installed;files=@{};queries=0;commandChecked=$false;events=[Collections.Generic.List[string]]::new()}
 foreach($file in $Files){$state.files[$file]=$true}
 $registered=[Func[bool]]{
  $state.queries++
  if($CaseName -eq 'unknown'){throw 'unknown service'}
  if($CaseName -eq 'peer' -and $state.queries -eq 2){$state.installed=$true}
  if($CaseName -eq 'gone' -and $state.queries -eq 2){$state.installed=$false}
  if($CaseName -eq 'lost-before-register' -and $state.queries -eq 2){$state.files.Remove($dll)}
  return $state.installed
 }
 $matches=[Func[string,bool]]{param($path)
  if($CaseName -eq 'conflict' -and $path -eq $dll){throw 'foreign file'}
  return $state.files.ContainsKey($path)
 }
 $directory=[Action]{ $state.events.Add('dir') }
 if($CaseName -eq 'legacy-permissions'){
  # A PowerShell throw adds a RuntimeException wrapper. Supply the CLR error directly.
  $body=[Linq.Expressions.Expression]::Throw([Linq.Expressions.Expression]::Constant([IO.IOException]::new('unsafe legacy directory')))
  $deny=[Linq.Expressions.Expression]::Lambda[Action]($body).Compile()
  $directory=[Delegate]::Combine($directory,$deny)
 }
 $copy=[Action[string]]{param($path)
  $state.events.Add($path)
  if($CaseName -eq 'interrupted' -and $path -eq $exe){throw 'copy interrupted'}
  if($CaseName -ne 'lost-copy'){$state.files[$path]=$true}
 }
 $check=[Action[string]]{param($path)
  if($CaseName -eq 'unsafe'){throw 'unsafe path'}
 }
 $register=[Action[Diagnostics.ProcessStartInfo]]{param($command)
  $state.events.Add('register')
  if($command.FileName -ne $utility -or $command.Arguments -cne '".\EarlyStart.exe"' -or
     $command.WorkingDirectory -ne 'C:\EarlyStart' -or $command.UseShellExecute -or !$command.CreateNoWindow -or
     !$state.files.ContainsKey($exe) -or !$state.files.ContainsKey($dll)){throw 'unexpected command or missing file'}
  $state.commandChecked=$true
  if($CaseName -eq 'exit-failure'){throw 'nonzero exit'}
  if($CaseName -ne 'unconfirmed'){$state.installed=$true}
  if($CaseName -eq 'disappeared'){$state.files.Remove($dll)}
 }
 $failed=$false
 try{$receipt=$core.Invoke($null,@($registered,$matches,$directory,$copy,$check,$register))}
 catch{
  $failed=$true
  if(!$Failure){throw}
  if($CaseName -eq 'legacy-permissions' -and
     ($_.Exception.ToString() -notmatch 'Cassia\.dll' -or $_.Exception.ToString() -notmatch 'C:\\EarlyStart')){throw}
 }
 if($failed -ne $Failure -or ($state.events -join '|') -ne ($Expected -join '|')){throw "Unexpected outcome for $CaseName ($failed) $($state.events)"}
 # A command validation error is not evidence of the intended registration failure.
 if(('register' -in $Expected) -ne $state.commandChecked){throw "Registration command not confirmed: $CaseName"}
 if(!$failed -and ([string]::IsNullOrWhiteSpace($receipt) -or !$state.installed -or
    !$state.files.ContainsKey($exe) -or !$state.files.ContainsKey($dll))){throw "Incomplete final state: $CaseName"}
 Write-Output "PASS $CaseName"
}
Test-EarlyStartCase fresh $false @() @('dir',$dll,$exe,'register')
Test-EarlyStartCase existing $true @($exe,$dll) @()
Test-EarlyStartCase missing-library $true @($exe) @('dir',$dll)
Test-EarlyStartCase missing-image $true @($dll) @('dir',$exe)
Test-EarlyStartCase missing-both $true @() @('dir',$dll,$exe)
Test-EarlyStartCase resume-after-library $false @($dll) @('dir',$exe,'register')
Test-EarlyStartCase resume-after-image $false @($exe) @('dir',$dll,'register')
Test-EarlyStartCase retry $false @($exe,$dll) @('dir','register')
Test-EarlyStartCase unknown $false @() @() $true
Test-EarlyStartCase conflict $false @($dll) @() $true
Test-EarlyStartCase unsafe $false @($exe) @('dir') $true
Test-EarlyStartCase legacy-permissions $true @($exe) @('dir') $true
Test-EarlyStartCase interrupted $false @() @('dir',$dll,$exe) $true
Test-EarlyStartCase lost-copy $false @() @('dir',$dll,$exe) $true
Test-EarlyStartCase peer $false @($exe,$dll) @('dir')
Test-EarlyStartCase gone $true @($exe) @('dir',$dll) $true
Test-EarlyStartCase lost-before-register $false @() @('dir',$dll,$exe) $true
foreach($fault in 'exit-failure','unconfirmed','disappeared'){
 Test-EarlyStartCase $fault $false @($exe,$dll) @('dir','register') $true
}
