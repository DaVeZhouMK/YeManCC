#Requires -Version 7.0
# Pure GitHub Contents API contract. No network, branch edits or baseline writes here.
function Read-YmccMainFile($File) {
    if ($File.type -cne 'file' -or $File.encoding -cne 'base64' -or $File.sha -cnotmatch '^[a-f0-9]{40}\z' -or
        $File.content -isnot [string] -or !$File.content) { throw 'MAIN_FILE_IDENTITY_INVALID' }
    $bytes = [Convert]::FromBase64String($File.content)
    $json = [Text.UTF8Encoding]::new($false,$true).GetString($bytes).TrimStart([char]0xFEFF) | ConvertFrom-Json
    if ($json.version -isnot [string] -or $json.version -cnotmatch '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\z') {
        throw 'MAIN_FILE_VERSION_INVALID'
    }
    [void][version]$json.version
    $json
}

function New-YmccMainManifestWrite {
    param(
        [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}\z')][string]$ExpectedCommit,
        [Parameter(Mandatory)][string]$CurrentCommit,
        [Parameter(Mandatory)][string]$Tag,
        [Parameter(Mandatory)][string]$ManifestPath,
        [Parameter(Mandatory)]$MainManifest,
        [Parameter(Mandatory)]$MainPackage
    )
    if ($CurrentCommit -cne $ExpectedCommit) { throw 'MAIN_CHANGED_BEFORE_ADVERTISEMENT' }
    $bytes = [IO.File]::ReadAllBytes($ManifestPath)
    $generated = [Text.UTF8Encoding]::new($false,$true).GetString($bytes).TrimStart([char]0xFEFF) | ConvertFrom-Json
    $current = Read-YmccMainFile $MainManifest
    $package = Read-YmccMainFile $MainPackage
    if ($generated.version -isnot [string] -or "v$($generated.version)" -cne $Tag -or
        $generated.sha256 -isnot [string] -or $generated.sha256 -notmatch '^[a-fA-F0-9]{64}\z') {
        throw 'MAIN_MANIFEST_TAG_OR_HASH_INVALID'
    }
    if ([version]$generated.version -lt [version]$current.version) {
        throw "Refusing to replace main/version.json $($current.version) with older $($generated.version)"
    }
    if ($package.version -cne $generated.version -or $current.version -cne $generated.version) {
        throw 'MAIN_VERSION_DRIFT_BEFORE_ADVERTISEMENT'
    }
    [ordered]@{
        message = "chore: update version manifest ($Tag)"
        content = [Convert]::ToBase64String($bytes)
        sha = $MainManifest.sha
        branch = 'main'
    }
}

function Confirm-YmccMainManifestWrite {
    param(
        [Parameter(Mandatory)]$Payload,
        [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}\z')][string]$WrittenCommit,
        [Parameter(Mandatory)][string]$CurrentCommit,
        [Parameter(Mandatory)]$MainManifest,
        [Parameter(Mandatory)]$MainPackage,
        [Parameter(Mandatory)][string]$PackageBlob
    )
    if ($CurrentCommit -cne $WrittenCommit) { throw 'MAIN_CHANGED_AFTER_ADVERTISEMENT' }
    $current = Read-YmccMainFile $MainManifest
    $package = Read-YmccMainFile $MainPackage
    if (($MainManifest.content -replace '\s','') -cne $Payload.content -or
        $MainPackage.sha -cne $PackageBlob -or $package.version -cne $current.version) {
        throw 'MAIN_READBACK_DRIFT'
    }
    $bytes = [Convert]::FromBase64String($Payload.content)
    [ordered]@{
        version = $current.version
        mainCommit = $CurrentCommit
        manifestSha256 = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()
        zipSha256 = $current.sha256.ToLowerInvariant()
    }
}
