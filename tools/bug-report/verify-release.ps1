[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$ReleaseZip,
  [Parameter(Mandatory)][string]$RelayEndpoint,
  [Parameter(Mandatory)][string]$BuildVersion
)
$ErrorActionPreference = 'Stop'

# Read the actual entry point in the core package, not an unrelated asset or staging directory.
function Read-PackageText($Archive, [string]$Path, [long]$MaxBytes) {
  $entries = @($Archive.Entries | Where-Object { $_.FullName.Replace('\','/') -ieq $Path })
  if ($entries.Count -ne 1 -or $entries[0].Length -le 0 -or $entries[0].Length -gt $MaxBytes) {
    throw "Invalid packaged bug report input: $Path"
  }
  $reader = [IO.StreamReader]::new($entries[0].Open(), [Text.UTF8Encoding]::new($false, $true))
  try { $reader.ReadToEnd() } finally { $reader.Dispose() }
}

$zip = [IO.Compression.ZipFile]::OpenRead([IO.Path]::GetFullPath($ReleaseZip))
try {
  $html = Read-PackageText $zip 'YeManCC/index.html' 256KB
  $entry = [regex]::Matches($html, '<script\s+type="module"\s+crossorigin\s+src="\./(assets/main-[A-Za-z0-9_-]+\.js)"\s*>\s*</script>')
  if ($entry.Count -ne 1) { throw 'Expected one packaged Vite main entry for bug report verification.' }
  $js = Read-PackageText $zip ('YeManCC/' + $entry[0].Groups[1].Value) 24MB
  $endpointLiteral = ConvertTo-Json -InputObject $RelayEndpoint -Compress
  if (-not $js.Contains($endpointLiteral, [StringComparison]::Ordinal)) {
    throw 'Packaged YMCC entry does not contain the configured bug report endpoint.'
  }
} finally { $zip.Dispose() }

& node (Join-Path $PSScriptRoot 'check-deployment.mjs') $RelayEndpoint --require-build $BuildVersion
if ($LASTEXITCODE -ne 0) { throw 'Bug report relay release probe failed.' }
