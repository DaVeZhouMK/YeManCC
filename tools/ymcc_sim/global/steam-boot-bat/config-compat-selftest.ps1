param([Parameter(Mandatory)][string]$Candidate,[Parameter(Mandatory)][string]$Evidence,[switch]$IncludeModeTransitions)

$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath($Evidence)
if([IO.Directory]::Exists($root)){throw 'Expected a fresh fixture directory'}
[IO.Directory]::CreateDirectory($root)|Out-Null
$text=[IO.File]::ReadAllText($Candidate,[Text.Encoding]::UTF8)
$marker='### YEMAN_SINGLE_BAT_POWERSHELL ###'
$offset=$text.LastIndexOf($marker)
if($offset -lt 0){throw 'Expected the original PowerShell section'}
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseInput($text.Substring($offset+$marker.Length),[ref]$tokens,[ref]$errors)
if($errors.Count){throw ($errors.Message -join '; ')}
$names=@('Get-BootSettingsPath','Assert-BootSteamConfigKeys','Assert-BootSteamSettingsVersion','Get-BootSteamAdmission','Read-BootSteamSettingsText','Read-BootSteamAdmission','Get-BootSteamRequestKey','Get-BootNetworkMode')
foreach($fn in $ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$false)){
    if($fn.Name -cin $names){. ([scriptblock]::Create($fn.Extent.Text))}
}
$rows=[Collections.Generic.List[object]]::new()
$file=Join-Path $root 'yeman-settings.json'
$oldSource=$env:YEMAN_STARTUP_SOURCE
try {
    $env:YEMAN_STARTUP_SOURCE=Join-Path $root 'YeManSteam.bat'
    $contract=Get-Content -LiteralPath (Join-Path (Split-Path -Parent $Candidate) 'settings-baseline.json') -Raw|ConvertFrom-Json
    $limit=[int]$contract.document.maxBytes
    $utf8=[Text.UTF8Encoding]::new($false)
    foreach($mode in @('steam','xbox-steam')) {
        $valid='{"extensions":{"bootModes":{"schema":1,"boot":"'+$mode+'","bootEnabled":true,"current":"global","revision":7}}}'
        [IO.File]::WriteAllText($file,$valid)
        $request=(Read-BootSteamAdmission -CaptureRequest).Request
        if($null -eq $request){throw 'Expected initial launch authority'}
        $explicitNull=$valid.Replace('"revision":7','"revision":7,"preparation":{"schema":1,"mode":"'+$mode+'","enabled":true,"revision":6,"observedBoot":null}')
        [IO.File]::WriteAllText($file,$explicitNull,$utf8)
        $explicitNullRequest=(Read-BootSteamAdmission -CaptureRequest).Request
        if($null -eq $explicitNullRequest){throw 'An explicit null boot identity must remain valid'}
        foreach($case in @(
            @{Name='legacy';Json=$valid;Allowed=$true},
            @{Name='current schema';Json='{"schemaVersion":1,'+$valid.Substring(1);Allowed=$true},
            @{Name='current baseline';Json='{"configurationBaseline":{"id":"ymcc-settings","revision":1,"legacyImported":true},'+$valid.Substring(1);Allowed=$true},
            @{Name='future root schema';Json='{"schemaVersion":2,'+$valid.Substring(1);Allowed=$false},
            @{Name='string root schema';Json='{"schemaVersion":"1",'+$valid.Substring(1);Allowed=$false},
            @{Name='future baseline';Json='{"configurationBaseline":{"id":"ymcc-settings","revision":2,"legacyImported":true},'+$valid.Substring(1);Allowed=$false},
            @{Name='wrong baseline id';Json='{"configurationBaseline":{"id":"YMCC-settings","revision":1,"legacyImported":true},'+$valid.Substring(1);Allowed=$false},
            @{Name='bad migration flag';Json='{"configurationBaseline":{"id":"ymcc-settings","revision":1,"legacyImported":"true"},'+$valid.Substring(1);Allowed=$false},
            @{Name='null baseline';Json='{"configurationBaseline":null,'+$valid.Substring(1);Allowed=$false},
            @{Name='bad current mode';Json=$valid.Replace('"current":"global"','"current":"Steam"');Allowed=$false},
            @{Name='negative revision';Json=$valid.Replace('"revision":7','"revision":-1');Allowed=$false},
            @{Name='fractional revision';Json=$valid.Replace('"revision":7','"revision":0.5');Allowed=$false},
            @{Name='unsafe revision';Json=$valid.Replace('"revision":7','"revision":9007199254740992');Allowed=$false},
            @{Name='missing legacy revision';Json=$valid.Replace(',"revision":7','');Allowed=$true},
            @{Name='mis-cased extensions';Json=$valid.Replace('"extensions"','"Extensions"');Allowed=$false},
            @{Name='mis-cased boot bank';Json=$valid.Replace('"bootModes"','"BootModes"');Allowed=$false},
            @{Name='mis-cased mode schema';Json=$valid.Replace('"schema"','"Schema"');Allowed=$false},
            @{Name='mis-cased mode selection';Json=$valid.Replace('"boot"','"Boot"');Allowed=$false},
            @{Name='mis-cased enable flag';Json=$valid.Replace('"bootEnabled"','"BootEnabled"');Allowed=$false},
            @{Name='mis-cased mode revision';Json=$valid.Replace('"revision"','"Revision"');Allowed=$false},
            @{Name='mis-cased baseline member';Json='{"configurationBaseline":{"Id":"ymcc-settings","revision":1,"legacyImported":true},'+$valid.Substring(1);Allowed=$false},
            @{Name='mis-cased root schema';Json='{"SchemaVersion":1,'+$valid.Substring(1);Allowed=$false},
            @{Name='mis-cased prepare bank';Json=$valid.Replace('"revision":7','"revision":7,"Preparation":{"schema":1,"mode":"'+$mode+'","enabled":true,"revision":6,"observedBoot":null}');Allowed=$false},
            @{Name='mis-cased prepare identity';Json=$valid.Replace('"revision":7','"revision":7,"preparation":{"schema":1,"mode":"'+$mode+'","enabled":true,"Revision":6,"observedBoot":null}');Allowed=$false},
            @{Name='missing preparation boot identity';Json=$valid.Replace('"revision":7','"revision":7,"preparation":{"schema":1,"mode":"'+$mode+'","enabled":true,"revision":6}');Allowed=$false},
            @{Name='unrelated uppercase key';Json='{"UnrelatedExtension":true,'+$valid.Substring(1);Allowed=$true},
            @{Name='one byte below limit';Json=$valid.PadRight($limit-1);Allowed=$true},
            @{Name='exact byte limit';Json=$valid.PadRight($limit);Allowed=$true},
            @{Name='one byte above limit';Json=$valid.PadRight($limit+1);Allowed=$false},
            @{Name='UTF-8 BOM';Bytes=[byte[]](@(239,187,191)+$utf8.GetBytes($valid));Allowed=$true},
            @{Name='invalid UTF-8 in an unrelated field';Bytes=[byte[]]($utf8.GetBytes('{"peer":"')+@(255)+$utf8.GetBytes('",'+$valid.Substring(1)));Allowed=$false},
            @{Name='UTF-16 with BOM';Bytes=[byte[]]([Text.Encoding]::Unicode.GetPreamble()+[Text.Encoding]::Unicode.GetBytes($valid));Allowed=$false}
        )) {
            $bytes=if($case.ContainsKey('Bytes')){,$case.Bytes}else{,$utf8.GetBytes($case.Json)}
            [IO.File]::WriteAllBytes($file,$bytes)
            $before=(Get-FileHash -LiteralPath $file).Hash
            foreach($phase in @('capture','revalidate')) {
                $allowed=$false;$errorText=''
                try {
                    $expectedRequest=if($case.Name -ceq 'missing preparation boot identity'){$explicitNullRequest}else{$request}
                    $value=if($phase -eq 'capture'){Read-BootSteamAdmission -CaptureRequest}else{Read-BootSteamAdmission -ExpectedRequest $expectedRequest}
                    $allowed=$value.Allowed -eq $true
                }catch{$errorText=$_.Exception.Message}
                $rows.Add([pscustomobject]@{mode=$mode;case=$case.Name;phase=$phase;expected=$case.Allowed;allowed=$allowed;error=$errorText})
                if((Get-FileHash -LiteralPath $file).Hash -cne $before){throw 'Admission rewrote settings'}
            }
        }
        if ($IncludeModeTransitions) {
            $other=if ($mode -ceq 'steam') {'xbox-steam'}else{'steam'}
            $origin=ConvertFrom-Json -InputObject $valid
            $origin.extensions.bootModes | Add-Member -NotePropertyName preparation -NotePropertyValue ([pscustomobject]@{schema=1;mode=$mode;enabled=$true;revision=7;observedBoot='first-boot'})
            $serialized=$origin | ConvertTo-Json -Depth 10 -Compress
            [IO.File]::WriteAllText($file,$serialized,$utf8)
            $existing=(Read-BootSteamAdmission -CaptureRequest).Request
            if ($null -eq $existing) {throw 'Expected initial prepared request'}
            # Re-read the same Steam selection after a network-only save. The
            # launch identity must survive, but the old opt-in must not.
            $optedIn=ConvertFrom-Json -InputObject $serialized
            $optedIn | Add-Member NoteProperty startupDesired ([pscustomobject]@{networkAccelerationOnBoot=$true})
            [IO.File]::WriteAllText($file,($optedIn | ConvertTo-Json -Depth 10 -Compress),$utf8)
            $captured=Read-BootSteamAdmission -CaptureRequest
            if(!$captured.Allowed -or $captured.Acceleration -cne 'on' -or !$captured.Request){throw 'Expected an explicit network opt-in'}
            foreach($edit in @(
                @{Name='on';Flag='{"networkAccelerationOnBoot":true}';Expected='on'},
                @{Name='off';Flag='{"networkAccelerationOnBoot":false}';Expected='off'},
                @{Name='legacy only';Flag='{"steamCommunity":true}';Expected='unknown'},
                @{Name='wrong case';Flag='{"NetworkAccelerationOnBoot":true}';Expected='unknown'},
                @{Name='string';Flag='{"networkAccelerationOnBoot":"true"}';Expected='unknown'},
                @{Name='number';Flag='{"networkAccelerationOnBoot":1}';Expected='unknown'},
                @{Name='null';Flag='{"networkAccelerationOnBoot":null}';Expected='unknown'}
            )){
                $updated=ConvertFrom-Json -InputObject $serialized
                $updated.extensions.bootModes.revision++
                $updated | Add-Member NoteProperty startupDesired (ConvertFrom-Json -InputObject $edit.Flag)
                [IO.File]::WriteAllText($file,($updated | ConvertTo-Json -Depth 10 -Compress),$utf8)
                $before=(Get-FileHash -LiteralPath $file).Hash
                foreach($phase in 'capture','revalidate'){
                    $value=if($phase -ceq 'capture'){Read-BootSteamAdmission -CaptureRequest}else{Read-BootSteamAdmission -ExpectedRequest $captured.Request -ObserveNetwork}
                    $rows.Add([pscustomobject]@{mode=$mode;case='network '+$edit.Name;phase=$phase;expected=$true;allowed=($value.Allowed -eq $true);networkExpected=$edit.Expected;network=$value.Acceleration})
                }
                if((Get-FileHash -LiteralPath $file).Hash -cne $before){throw 'Network observation changed settings'}
            }
            foreach ($transition in @(
                @{Name='global';Mode='global';Enabled=$true;Capture=$false;Revalidate=$false},
                @{Name='xbox';Mode='xbox';Enabled=$true;Capture=$false;Revalidate=$false},
                @{Name='disabled';Mode=$mode;Enabled=$false;Capture=$false;Revalidate=$false},
                @{Name='other Steam mode';Mode=$other;Enabled=$true;Capture=$true;Revalidate=$false},
                @{Name='same revision replaced boot identity';Mode=$mode;Enabled=$true;Capture=$true;Revalidate=$false},
                @{Name='unrelated mouse save';Mode=$mode;Enabled=$true;Capture=$true;Revalidate=$true}
            )) {
                $updated=ConvertFrom-Json -InputObject $serialized
                $bank=$updated.extensions.bootModes
                $bank.boot=$transition.Mode
                $bank.bootEnabled=$transition.Enabled
                if ($transition.Name -ceq 'other Steam mode') {$bank.preparation.mode=$other}
                if ($transition.Name -ceq 'same revision replaced boot identity') {$bank.preparation.observedBoot='replacement-boot'}
                if ($transition.Name -ceq 'unrelated mouse save') {
                    $bank.revision++
                    $updated | Add-Member -NotePropertyName gamepad -NotePropertyValue @{mouseMode='auto';mouseBackend='ymcc'}
                }
                [IO.File]::WriteAllText($file,($updated | ConvertTo-Json -Depth 10 -Compress),$utf8)
                $before=(Get-FileHash -LiteralPath $file).Hash
                foreach ($phase in 'capture','revalidate') {
                    $value=if ($phase -ceq 'capture') {Read-BootSteamAdmission -CaptureRequest}else{Read-BootSteamAdmission -ExpectedRequest $existing}
                    $expected=if ($phase -ceq 'capture') {$transition.Capture}else{$transition.Revalidate}
                    $allowed=$value.Allowed -eq $true
                    $rows.Add([pscustomobject]@{mode=$mode;case=$transition.Name;phase=$phase;expected=$expected;allowed=$allowed;reason=$value.Reason})
                    if ((Get-FileHash -LiteralPath $file).Hash -cne $before) {throw 'Admission rewrote settings after mode transition'}
                }
                $updated | Add-Member NoteProperty startupDesired ([pscustomobject]@{networkAccelerationOnBoot=$true})
                [IO.File]::WriteAllText($file,($updated | ConvertTo-Json -Depth 10 -Compress),$utf8)
                $before=(Get-FileHash -LiteralPath $file).Hash
                $fresh=Read-BootSteamAdmission -ExpectedRequest $captured.Request -ObserveNetwork
                $rows.Add([pscustomobject]@{mode=$mode;case=$transition.Name;phase='network-revalidate';expected=$transition.Revalidate;allowed=($fresh.Allowed -eq $true);networkExpected=$(if($transition.Revalidate){'on'});network=$fresh.Acceleration})
                if ((Get-FileHash -LiteralPath $file).Hash -cne $before) {throw 'Network revalidation rewrote settings'}
            }
        }
        # Revalidate the same preparation key while only the document revision changes.
        foreach($prepRevision in @(0,7)) {
            $preparation=',"preparation":{"schema":1,"mode":"'+$mode+'","enabled":true,"revision":'+$prepRevision+',"observedBoot":null}'
            $prepared=$valid.Replace('"revision":7','"revision":7'+$preparation)
            [IO.File]::WriteAllText($file,$prepared,$utf8)
            $preparedRequest=(Read-BootSteamAdmission -CaptureRequest).Request
            if($null -eq $preparedRequest){throw 'Expected matching preparation authority'}
            foreach($docRevision in @(6,7,8,$null)) {
                $fixture=if($null -eq $docRevision){$prepared.Replace(',"revision":7,"preparation"',',"preparation"')}
                         else{$prepared.Replace('"revision":7,"preparation"','"revision":'+$docRevision+',"preparation"')}
                [IO.File]::WriteAllText($file,$fixture,$utf8)
                $before=(Get-FileHash -LiteralPath $file).Hash
                $expected=$prepRevision -le [long]$docRevision
                foreach($phase in @('capture','revalidate')) {
                    $allowed=$false;$errorText=''
                    try {
                        $value=if($phase -eq 'capture'){Read-BootSteamAdmission -CaptureRequest}else{Read-BootSteamAdmission -ExpectedRequest $preparedRequest}
                        $allowed=$value.Allowed -eq $true
                    }catch{$errorText=$_.Exception.Message}
                    $rows.Add([pscustomobject]@{mode=$mode;case='preparation revision bound';phase=$phase;documentRevision=$docRevision;preparationRevision=$prepRevision;expected=$expected;allowed=$allowed;error=$errorText})
                    if((Get-FileHash -LiteralPath $file).Hash -cne $before){throw 'Admission rewrote settings'}
                }
            }
        }
    }
} finally {$env:YEMAN_STARTUP_SOURCE=$oldSource}
$failed=@($rows|Where-Object {$_.allowed -ne $_.expected -or $_.network -cne $_.networkExpected})
$result=[ordered]@{sourceSha256=(Get-FileHash -LiteralPath $Candidate).Hash;cases=$rows.Count;failures=$failed.Count;rows=$rows.ToArray();processDispatch='NOT_RUN'}
$result|ConvertTo-Json -Depth 6|Set-Content -LiteralPath (Join-Path $root 'result.json') -Encoding UTF8
Write-Output ("BAT configuration admission: {0} cases, {1} mismatches" -f $rows.Count,$failed.Count)
if($failed.Count){exit 1}
