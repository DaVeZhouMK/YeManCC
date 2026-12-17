#requires -Version 7.4
# Exercise the project's registered cases without invoking its disk receipt writer.
$ErrorActionPreference = 'Stop'
$program = Get-Content -Raw -LiteralPath "$PSScriptRoot/Program.cs"
$path = "$PSScriptRoot/../../InputHost/MsiCostWindowDispatcher.cs"
$hash = (Get-FileHash -LiteralPath $path).Hash
$dispatcher = Get-Content -Raw -LiteralPath $path
$namespace = 'namespace YeManInputHost.Diagnostics;'
$offset = $dispatcher.IndexOf($namespace, [StringComparison]::Ordinal)
if ($offset -lt 0 -or $dispatcher.Substring(0, $offset) -notmatch '^\s*using System;\s*using System.Threading;\s*$') {
    throw 'Unexpected dispatcher namespace or imports'
}
$cases = [regex]::Matches($program, 'Run\("([^"]+)", (\w+)\);')
if ($cases.Count -lt 8 -or $cases.Count -ne [regex]::Matches($program, '(?m)^\s*Run\s*\(').Count) {
    throw 'Check registered dispatcher cases'
}
$imports = 'using System; using System.Threading; using System.Collections.Generic; using System.IO; using System.Linq; using System.Threading.Tasks;'
$body = $dispatcher.Substring($offset).Replace($namespace, 'namespace YeManInputHost.Diagnostics {')
$source = "#nullable enable`n$imports`n$program`n$body`n}"
$types = Add-Type -TypeDefinition $source -PassThru
$test = $types | Where-Object FullName -eq 'Program'
$flags = [Reflection.BindingFlags]'NonPublic, Static'
$counter = $test.GetField('_checks', $flags)
if ($counter.GetValue($null) -ne 0) { throw 'Use a fresh pwsh process for each run' }
foreach ($case in $cases) {
    $before = $counter.GetValue($null)
    $test.GetMethod($case.Groups[2].Value, $flags).Invoke($null, @())
    if ($counter.GetValue($null) -le $before) { throw "No assertions for $case" }
}
if ($hash -ne (Get-FileHash -LiteralPath $path).Hash -or
    $program -cne (Get-Content -Raw -LiteralPath "$PSScriptRoot/Program.cs")) {
    throw 'Source changed during dispatcher tests'
}
[pscustomobject]@{ Cases = $cases.Count; Assertions = $counter.GetValue($null); DispatcherSHA256 = $hash }
