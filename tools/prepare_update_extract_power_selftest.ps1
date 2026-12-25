[CmdletBinding(DefaultParameterSetName='File')]
param(
    [Parameter(Mandatory,ParameterSetName='File',Position=0)][string]$Output,
    [Parameter(ParameterSetName='File',Position=1)][string]$Source=(Join-Path $PSScriptRoot '../native/main.cpp'),
    [Parameter(Mandatory,ParameterSetName='Text')][string]$MainText,
    [Parameter(Mandatory,ParameterSetName='Text')][string]$TemplateText
)
$ErrorActionPreference='Stop'
# Hosted checks can reuse exactly the same projection with no local path
# assumptions. Only the original guarded file mode can read or write paths.
if($PSCmdlet.ParameterSetName -eq 'File'){
    . (Join-Path $PSScriptRoot 'fixtures/media_power_projection_io.ps1')
    $main=Read-MediaPowerProjectionInput $Source
    $template=Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot 'fixtures/update_extract_power.cpp.in')
}else{
    $main=$MainText
    $template=$TemplateText
}
function Pick([string]$Pattern){
    $hits=[regex]::Matches($main,$Pattern)
    if($hits.Count -ne 1){throw "Non-unique update fixture boundary: $Pattern"}
    $hits[0].Value
}
$helpers=Pick '(?ms)^static bool isSafeZipEntryName\(.*?^static bool unzipTar\(.*?^}'
$validation=Pick '(?ms)^        std::optional<uint64_t> expandedBytes;\r?\n.*?(?=^        // Each verified installation)'
$extraction=Pick '(?ms)^        const auto failPreparedInstall =.*?(?=^        zipPin\.reset\(\);)'
$projection=$template.Replace('/* HELPERS */',$helpers).Replace('/* VALIDATION */',$validation).Replace('/* EXTRACTION */',$extraction)
if($PSCmdlet.ParameterSetName -eq 'Text'){return $projection}
Write-MediaPowerProjection (Resolve-MediaPowerProjectionOutput $Output) $projection
