param([Parameter(Mandatory)][string]$Output,[string]$Source=(Join-Path $PSScriptRoot '../native/main.cpp'))
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'fixtures/media_power_projection_io.ps1')
$main=Read-MediaPowerProjectionInput $Source
function Pick([string]$Pattern){
    $hits=[regex]::Matches($main,$Pattern)
    if($hits.Count -ne 1){throw "Non-unique update fixture boundary: $Pattern"}
    $hits[0].Value
}
$helpers=Pick '(?ms)^static bool isSafeZipEntryName\(.*?^static bool unzipTar\(.*?^}'
$validation=Pick '(?ms)^        std::optional<uint64_t> expandedBytes;\r?\n.*?(?=^        // Each verified installation)'
$extraction=Pick '(?ms)^        const auto failPreparedInstall =.*?(?=^        zipPin\.reset\(\);)'
$template=Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot 'fixtures/update_extract_power.cpp.in')
Write-MediaPowerProjection (Resolve-MediaPowerProjectionOutput $Output) ($template.Replace('/* HELPERS */',$helpers).Replace('/* VALIDATION */',$validation).Replace('/* EXTRACTION */',$extraction))
