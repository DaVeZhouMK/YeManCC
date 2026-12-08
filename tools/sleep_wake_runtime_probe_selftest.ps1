# Feed fabricated evidence to the actual acceptance probe. All logs are created
# under the shared G-drive scope, with a separate directory for each case.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'fixture_workspace_scope.ps1')
$tool = Join-Path $PSScriptRoot 'sleep_wake_runtime_probe.ps1'

$factsShort = '{"event":"user-initiated-sleep","details":{"reason":1}}'
$grace = '{"details":{"delayMs":3000,"generation":7},"event":"long-sleep-resume-grace"}'
$wake = '{"details":{"reason":7,"entryFailure":false,"reason7EntryFailure":false},"event":"s0-wake-message"}'
$evaluation = '{"details":{"resleepEnabled":true},"event":"external-device-wake-evaluated"}'
$factsLong = @($grace, $wake, $evaluation) -join "`n"
$legacy = @('{"event":"s0-wake-message","reason":7}', '{"event":"external-device-wake-evaluated","resleepEnabled":true}') -join "`n"
$capture = @('{"kind":"sensor-suspend","t":100}', '{"kind":"sensor-resume","t":200}', '{"kind":"sample","t":210}') -join "`n"
$lifecycle = @('power.resume-ready {"generation":7}', 'power.resumed {"generation":7}') -join "`n"

$cases = @(
    @{ name='short'; probe='sleep-short'; facts=$factsShort; exit=0; check='G1 short-sleep no-grace' }
    @{ name='short-forged-grace'; probe='sleep-short'; facts=$factsLong; exit=1; check='G1 short-sleep no-grace' }
    @{ name='short-missing-facts'; probe='sleep-short'; facts=$null; exit=1; check='sleep-facts evidence' }
    @{ name='short-empty-facts'; probe='sleep-short'; facts=''; exit=1; check='sleep-facts evidence' }
    @{ name='short-malformed-facts'; probe='sleep-short'; facts='{'; exit=1; check='sleep-facts evidence' }
    @{ name='long'; probe='sleep-long'; facts=$factsLong; exit=0; check='G1 long-sleep grace receipt' }
    @{ name='long-wrong-delay'; probe='sleep-long'; facts=$grace.Replace('3000','2500'); exit=1; check='G1 delay 3000ms' }
    @{ name='long-missing-grace'; probe='sleep-long'; facts=$factsShort; exit=1; check='G1 long-sleep grace receipt' }
    @{ name='long-duplicate-generation'; probe='sleep-long'; facts=($grace + "`n" + $grace); exit=1; check='G1 once-per-generation' }
    @{ name='long-distinct-generation'; probe='sleep-long'; facts=($grace + "`n" + $grace.Replace(':7}',':70}')); exit=0; check='G1 once-per-generation' }
    @{ name='controller'; probe='controller-wake'; facts=$factsLong; exit=0; check='G3 reason=7 joystick' }
    @{ name='controller-legacy'; probe='controller-wake'; facts=$legacy; exit=0; check='G3 reason=7 joystick' }
    @{ name='controller-entry-failure'; probe='controller-wake'; facts=(($wake.Replace('"entryFailure":false','"entryFailure":true'), $evaluation) -join "`n"); exit=1; check='G3 reason=7 joystick' }
    @{ name='controller-reason7-entry-failure'; probe='controller-wake'; facts=(($wake.Replace('"reason7EntryFailure":false','"reason7EntryFailure":true'), $evaluation) -join "`n"); exit=1; check='G3 reason=7 joystick' }
    @{ name='controller-no-evaluation'; probe='controller-wake'; facts=$wake; exit=1; check='G3 resleep evaluation occurred' }
    @{ name='sensor-chain'; probe='sensor-chain'; capture=$capture; exit=0; check='samples after resume' }
    @{ name='sensor-no-evidence'; probe='sensor-chain'; exit=1; check='sensor evidence' }
    @{ name='sensor-no-resume'; probe='sensor-chain'; capture=('{"kind":"sensor-suspend","t":100}' + "`n" + '{"kind":"sample","t":210}'); exit=1; check='samples after resume' }
    @{ name='all-short'; probe='all'; kind='short'; facts=($factsShort + "`n" + $legacy); capture=$capture; lifecycle=$lifecycle; exit=0; check='resumed transaction fact' }
    @{ name='all-long'; probe='all'; kind='long'; facts=$factsLong; capture=$capture; lifecycle=$lifecycle; exit=0; check='resumed transaction fact' }
    @{ name='all-no-lifecycle'; probe='all'; kind='long'; facts=$factsLong; capture=$capture; exit=1; check='resume-ready lifecycle fact' }
    @{ name='all-no-kind'; probe='all'; facts=$factsLong; capture=$capture; lifecycle=$lifecycle; exit=1; check='G1 sleep kind' }
)

Invoke-YmccWorkspaceFixture -Prefix 'sleep-runtime-probe' -ToolsDirectory $PSScriptRoot -Action {
    param($scratch)
    $failures = [Collections.Generic.List[string]]::new()
    foreach ($case in $cases) {
        $caseRoot = Join-Path $scratch $case.name
        $null = New-Item -ItemType Directory -Path $caseRoot
        $logs = @{ facts='sleep-facts.log'; capture='input-capture.jsonl'; lifecycle='native-lifecycle.log' }
        foreach ($key in $logs.Keys) {
            if ($null -ne $case[$key]) {
                [IO.File]::WriteAllText((Join-Path $caseRoot $logs[$key]), $case[$key], [Text.UTF8Encoding]::new($false))
            }
        }
        $params = @{ Probe=$case.probe; LocalAppData=$caseRoot; SleepDir=$caseRoot }
        if ($case.ContainsKey('kind')) { $params.SleepKind = $case.kind }
        try {
            $lines = & $tool @params 6>&1 3>&1 2>&1
            $actualExit = $LASTEXITCODE
            $expectedResult = if ($case.exit -eq 0) { 'PASS' } else { 'FAIL' }
            $expectedCheck = '(?m)^' + $expectedResult + ' \| ' + [regex]::Escape($case.check) + ' \| '
            if ($actualExit -ne $case.exit -or ($lines | Out-String) -notmatch $expectedCheck) {
                $failures.Add("$($case.name) expected exit $($case.exit) and '$($case.check)', got exit $actualExit")
            }
        } catch { $failures.Add("$($case.name) raised $($_.Exception.Message)") }
    }
    if ($failures.Count) {
        $failures | Write-Output
        throw "Sleep wake runtime probe failed $($failures.Count)/$($cases.Count) cases"
    }
    Write-Output "PASS sleep_wake_runtime_probe self-test ($($cases.Count)/$($cases.Count))"
}
