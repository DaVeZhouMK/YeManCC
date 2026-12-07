param([Parameter(Mandatory)][string]$Candidate,[Parameter(Mandatory)][string]$Evidence)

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
$names=@('Get-BootSettingsPath','Assert-BootSteamConfigKeys','Assert-BootSteamSettingsVersion','Get-BootSteamAdmission','Read-BootSteamSettingsText','Read-BootSteamAdmission','Get-BootSteamRequestKey')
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
                    $value=if($phase -eq 'capture'){Read-BootSteamAdmission -CaptureRequest}else{Read-BootSteamAdmission -ExpectedRequest $request}
                    $allowed=$value.Allowed -eq $true
                }catch{$errorText=$_.Exception.Message}
                $rows.Add([pscustomobject]@{mode=$mode;case=$case.Name;phase=$phase;expected=$case.Allowed;allowed=$allowed;error=$errorText})
                if((Get-FileHash -LiteralPath $file).Hash -cne $before){throw 'Admission rewrote settings'}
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
$failed=@($rows|Where-Object {$_.allowed -ne $_.expected})
$result=[ordered]@{sourceSha256=(Get-FileHash -LiteralPath $Candidate).Hash;cases=$rows.Count;failures=$failed.Count;rows=$rows.ToArray();processDispatch='NOT_RUN'}
$result|ConvertTo-Json -Depth 6|Set-Content -LiteralPath (Join-Path $root 'result.json') -Encoding UTF8
Write-Output ("BAT configuration admission: {0} cases, {1} mismatches" -f $rows.Count,$failed.Count)
if($failed.Count){exit 1}
