# Shared file boundary for Native media power fixture projection scripts.
function Assert-MediaPowerProjectionPath([string]$Path,[bool]$Directory){
    $workspace='G:\YeManCC-Work'
    for($part=$Path;;$part=Split-Path -Parent $part){
        if($part -ine $workspace -and !$part.StartsWith($workspace+'\',[StringComparison]::OrdinalIgnoreCase)){
            throw "Path must stay inside $workspace"
        }
        $item=Get-Item -LiteralPath $part -Force -ErrorAction Stop
        if($item.PSIsContainer -ne $Directory -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){
            throw "Unexpected file type or redirected path: $part"
        }
        if($part -ieq $workspace){break}
        $Directory=$true
    }
}
function Get-MediaPowerProjectionAbsolutePath([string]$Path){
    # Validate before Win32/.NET can normalize an alias to a different name.
    $name=$Path.Replace('/','\')
    if($name -match '^[A-Za-z]:\\'){$name=$name.Substring(3)}
    elseif($name.StartsWith('\') -or $name.Contains(':')){throw 'Use a drive-qualified or relative fixture path'}
    if($name.Contains(':')){throw 'Alternate streams are not fixture paths'}
    foreach($component in $name.Split('\')){
        if($component -in @('.','..','')){continue}
        if($component -match '[. ]$' -or $component -match '^(?:CON|PRN|AUX|NUL|COM[0-9\u00B9\u00B2\u00B3]|LPT[0-9\u00B9\u00B2\u00B3]|CONIN\$|CONOUT\$)(?:\s*\.|$)'){
            throw "Ambiguous Windows fixture path component: $component"
        }
    }
    [IO.Path]::GetFullPath($Path,(Get-Location).ProviderPath)
}
function Read-MediaPowerProjectionInput([string]$Path){
    $inputPath=Get-MediaPowerProjectionAbsolutePath $Path
    Assert-MediaPowerProjectionPath $inputPath $false
    [IO.File]::ReadAllText($inputPath)
}
function Resolve-MediaPowerProjectionOutput([string]$Path){
    $target=Get-MediaPowerProjectionAbsolutePath $Path
    $name=[IO.Path]::GetFileName($target)
    if($name -notmatch '^[a-zA-Z0-9][a-zA-Z0-9._-]*\.cpp$' -or $name -match '^(?:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])\.'){
        throw 'Use a regular .cpp output filename'
    }
    Assert-MediaPowerProjectionPath (Split-Path -Parent $target) $true
    if(Test-Path -LiteralPath $target){throw 'Output fixture already exists'}
    $target
}
function Write-MediaPowerProjection([string]$Target,[string]$Text){
    if(!$Target){Write-Output $Text;return}
    Assert-MediaPowerProjectionPath (Split-Path -Parent $Target) $true
    $bytes=[Text.UTF8Encoding]::new($false).GetBytes($Text)
    $stream=[IO.File]::Open($Target,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    try{$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}
}
