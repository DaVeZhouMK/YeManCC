# The 0.0.50 / 0.0.54 tar listing reader compares raw bytes (std::set<string>).
# A lossy code page replaces unrelated CJK characters with '?' before that
# comparison. Preserve the exact Win32 path identity and all script bytes,
# including the retired sleep stubs that overwrite legacy commands. Apply
# before computing staging/ZIP identities, never patch an already-built ZIP.
function Get-YmccLegacyZipSpelling([string]$Relative) {
    switch -CaseSensitive -Exact ($Relative) {
        '睡眠优化.vbs' { return '睡眠优化.VBS' }
        '睡眠还原.vbs' { return '睡眠还原.Vbs' }
        '还原成非平板模式.vbs' { return '还原成非平板模式.VBS' }
        default { return $Relative }
    }
}

function Assert-YmccLegacyZipNames([string[]]$Names) {
    # Real Windows names must still be unique ignoring case. Only the old
    # lossy tar comparison is ordinal; never accept two spellings of one file.
    $windows = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    $legacy = [Collections.Generic.Dictionary[string,string]]::new([StringComparer]::Ordinal)
    foreach ($leaf in $Names) {
        $name = $leaf.Replace('\','/').TrimEnd('/')
        if (!$name -or !$windows.Add($name)) { throw "YMCC_ZIP_WINDOWS_NAME_CONFLICT: $leaf" }
        $key = [regex]::Replace($name,'[^\x00-\x7F]','?')
        if ($legacy.ContainsKey($key)) {
            throw "YMCC_ZIP_LEGACY_LISTING_COLLISION: $($legacy[$key]) / $name"
        }
        $legacy.Add($key,$name)
    }
}

function Test-YmccLegacyZipInputs([string]$ProjectRoot) {
    $source = Join-Path $ProjectRoot 'PowerControl'
    $names = foreach ($script in Get-ChildItem -LiteralPath $source -File -Filter '*.vbs') {
        $alias = Get-YmccLegacyZipSpelling $script.Name
        if (![string]::Equals($alias,$script.Name,[StringComparison]::OrdinalIgnoreCase)) {
            throw "YMCC_ZIP_SCRIPT_IDENTITY_CHANGED: $($script.Name)"
        }
        "PowerControl/$alias"
    }
    Assert-YmccLegacyZipNames $names
}
