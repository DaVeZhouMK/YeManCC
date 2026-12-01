[CmdletBinding()]
param([Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference = 'Stop'

$target = [IO.Path]::GetFullPath($Destination)
if ([IO.Path]::GetExtension($target) -ine '.zip') { throw 'Destination must be a ZIP file.' }
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$names = @(
  'src/bug-report/endpoint.mjs',
  'src/bug-report/rules.json',
  'src/bug-report/wire-values.json',
  'tools/bug-report/Caddyfile.example',
  'tools/bug-report/check-deployment.mjs',
  'tools/bug-report/read-issue.mjs',
  'tools/bug-report/relay.mjs',
  'tools/bug-report/serve.mjs',
  'tools/bug-report/deploy/README.md',
  'tools/bug-report/deploy/relay.env.example',
  'tools/bug-report/deploy/yemancc-bug-relay.service'
)
$payloads = @{}
foreach ($name in $names) { $payloads[$name] = [IO.File]::ReadAllBytes((Join-Path $repo $name)) }

$file = [IO.File]::Open($target, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
try {
  $archive = [IO.Compression.ZipArchive]::new($file, [IO.Compression.ZipArchiveMode]::Create, $true)
  try {
    foreach ($name in $names) {
      $entry = $archive.CreateEntry($name, [IO.Compression.CompressionLevel]::Optimal)
      $stream = $entry.Open()
      try { $stream.Write($payloads[$name], 0, $payloads[$name].Length) } finally { $stream.Dispose() }
    }
  } finally { $archive.Dispose() }
} finally { $file.Dispose() }

$readback = [IO.Compression.ZipFile]::OpenRead($target)
try {
  if ($readback.Entries.Count -ne $names.Count) { throw 'Packaged file count does not match the deployment allowlist.' }
  foreach ($name in $names) {
    $entry = $readback.GetEntry($name)
    if (!$entry -or $entry.Length -ne $payloads[$name].Length) { throw "Packaged file missing or changed: $name" }
    $sourceHash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([byte[]]$payloads[$name]))
    $stream = $entry.Open()
    try { $archiveHash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream)) } finally { $stream.Dispose() }
    if ($archiveHash -cne $sourceHash) { throw "Packaged bytes changed: $name" }
  }
} finally { $readback.Dispose() }

[pscustomobject]@{ path = $target; files = $names.Count; sha256 = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant() }
