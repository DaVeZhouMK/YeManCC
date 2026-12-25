#pragma once
#include <windows.h>
#include <wincrypt.h>
#include <algorithm>
#include <charconv>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#pragma comment(lib, "crypt32.lib")

namespace ymcc::update_archive {
inline constexpr auto unsafe = "Update package archive entries are unsafe";
inline constexpr auto unavailable = "UPDATE_ARCHIVE_READER_UNAVAILABLE";
inline constexpr auto extractionFailed = "Failed to extract update package";
struct Plan {
    bool unicode = false;
    std::optional<uint64_t> expanded;
    const char* failure = unsafe;
    const char* reason = "tar";
    static constexpr ULONGLONG totalMs = 120000;
    ULONGLONG started = GetTickCount64();
    // Cover BOTH listings, a possible alternate reader and extraction with
    // one clock, shorter than the install IPC timeout. No full-budget replay.
    DWORD remaining(DWORD limit=totalMs) const noexcept {
        const auto elapsed=GetTickCount64()-started;
        return elapsed>=totalMs ? 0 : (std::min)(limit,static_cast<DWORD>(totalMs-elapsed));
    }
};

// A tar listing is console text, not an identity for Unicode ZIP names. When it
// is unavailable or lossy, use a single independent reader for BOTH validation
// and extraction. Never pass a managed approval back to tar. The caller keeps
// the same SHA-checked cache leaf pinned until the stage is fully populated.
// Paths are data only: no profile, shell, interpolation or writable script.
inline std::wstring pathData(const std::wstring& value) {
    if (value.empty() || value.size()>32767 || value.find(L'\0')!=value.npos) return {};
    const auto p=reinterpret_cast<const BYTE*>(value.data());
    const auto n=static_cast<DWORD>(value.size()*sizeof(wchar_t));
    constexpr DWORD flags=CRYPT_STRING_BASE64|CRYPT_STRING_NOCRLF;
    DWORD count=0;
    if(!CryptBinaryToStringW(p,n,flags,nullptr,&count)) return {};
    std::wstring encoded(count,L'\0');
    if(!CryptBinaryToStringW(p,n,flags,encoded.data(),&count)) return {};
    encoded.resize(count);
    return encoded;
}
inline std::wstring systemTool(const wchar_t* relative) {
    wchar_t dir[MAX_PATH+1]{};
    const auto count=GetSystemDirectoryW(dir,MAX_PATH+1);
    if(!count || count>MAX_PATH) return {};
    return L"\""+std::wstring(dir,count)+L"\\"+relative+L"\"";
}
inline std::wstring unicodeCommand(const std::wstring& zip,const std::wstring& stage) {
    const auto file=pathData(zip),dest=pathData(stage);
    auto cmd=systemTool(L"WindowsPowerShell\\v1.0\\powershell.exe");
    if(cmd.empty() || file.empty() || (!stage.empty() && dest.empty())) return {};
    cmd+=L" -NoLogo -NoProfile -NonInteractive -Command \"$ErrorActionPreference='Stop';";
    cmd+=L"$file=[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('"+file+L"'));";
    cmd+=L"$stage=[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('"+dest+L"'));";
    cmd+=LR"YMCC(
function Reject { [Console]::Out.WriteLine('YMCC-ZIP-REJECTED'); exit 41 }
try {
    Add-Type -AssemblyName System.IO.Compression
    $inputFile=[IO.File]::OpenRead($file)
    try {
        $zip=[IO.Compression.ZipArchive]::new($inputFile,[IO.Compression.ZipArchiveMode]::Read,$false,[Text.UTF8Encoding]::new($false,$true))
        try {
            $names=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
            $files=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
            $dirs=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
            [long]$total=0
            if(!$zip.Entries.Count -or $zip.Entries.Count -gt 8192){ Reject }
            foreach($entry in $zip.Entries){
                $path=$entry.FullName.Replace('\','/')
                $dir=$path.EndsWith('/')
                if($dir){$path=$path.Substring(0,$path.Length-1)}
                if(!$path -or $path.Length -gt 4096 -or $path -match '^[a-z]/|[\x00-\x1f\x7f\ufffd:*?<>\x22|]' -or !$names.Add($path)){ Reject }
                $parts=$path.Split('/')
                if($parts.Length -gt 46){ Reject }
                $parent=''
                foreach($part in $parts){
                    if(!$part -or $part.Length -gt 255 -or $part -match '[. ]$|^(con|prn|aux|nul|conin\$|conout\$|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])(\s*\.|$)'){ Reject }
                    if($parent){
                        if($files.Contains($parent)){ Reject }
                        [void]$dirs.Add($parent)
                        $parent+='/'
                    }
                    $parent+=$part
                }
                if($null -eq $entry.ExternalAttributes){ throw 'No attribute support' }
                $attr=$entry.ExternalAttributes
                $type=($attr -shr 16) -band 0xf000
                if(($attr -band 0x408) -or ($type -and $type -ne 0x8000 -and $type -ne 0x4000)){ Reject }
                if($dir){
                    if($entry.Length -or $type -eq 0x8000){ Reject }
                    [void]$dirs.Add($path)
                }else{
                    if($type -eq 0x4000 -or ($attr -band 16) -or $dirs.Contains($path)){ Reject }
                    [void]$files.Add($path)
                }
                if($entry.Length -lt 0 -or $entry.Length -gt (8GB - $total)){ Reject }
                $total+=$entry.Length
            }
            if(!$files.Count -or $dirs.Count+$files.Count -gt 8190){ Reject }
            if($stage){
                $root=[IO.Path]::GetFullPath($stage).TrimEnd('\')+'\'
                if(![IO.Directory]::Exists($root) -or ([IO.File]::GetAttributes($root) -band 1024) -or [IO.Directory]::GetFileSystemEntries($root).Length){ throw 'Stage is not empty' }
                $buffer=[byte[]]::new(65536)
                foreach($entry in $zip.Entries){
                    $path=$entry.FullName.Replace('/','\')
                    $target=[IO.Path]::GetFullPath([IO.Path]::Combine($root,$path))
                    if(!$target.StartsWith($root,[StringComparison]::OrdinalIgnoreCase)){ Reject }
                    $parent=$root
                    $parts=$path.Split('\')
                    for($i=0;$i -lt $parts.Length-1;$i++){
                        $parent=[IO.Path]::Combine($parent,$parts[$i])
                        [void][IO.Directory]::CreateDirectory($parent)
                        if([IO.File]::GetAttributes($parent) -band 1024){ Reject }
                    }
                    if($path.EndsWith('\')){ continue }
                    $source=$entry.Open()
                    try {
                        $out=[IO.File]::Open($target,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
                        try {
                            $left=$entry.Length
                            while(($n=$source.Read($buffer,0,$buffer.Length)) -gt 0){
                                if($n -gt $left){ Reject }
                                $out.Write($buffer,0,$n)
                                $left-=$n
                            }
                            if($left -ne 0){ Reject }
                        }finally{$out.Dispose()}
                    }finally{$source.Dispose()}
                }
            }
        }finally{$zip.Dispose()}
    }finally{$inputFile.Dispose()}
    [Console]::Out.WriteLine('YMCC-ZIP-OK '+$total.ToString([Globalization.CultureInfo]::InvariantCulture))
    exit 0
}catch [IO.InvalidDataException]{ Reject }
catch{ exit 42 }
")YMCC";
    return cmd.size()<32767 ? cmd : std::wstring{};
}
inline std::optional<uint64_t> receipt(std::string_view line) {
    constexpr std::string_view prefix="YMCC-ZIP-OK ";
    if(!line.starts_with(prefix))return std::nullopt;
    line.remove_prefix(prefix.size());
    if(line.ends_with("\r\n"))line.remove_suffix(2);
    else if(line.ends_with('\n'))line.remove_suffix(1);
    uint64_t bytes=0;
    const auto end=line.data()+line.size();
    const auto result=std::from_chars(line.data(),end,bytes);
    if(result.ec!=std::errc{}||result.ptr!=end||bytes>(8ULL<<30))return std::nullopt;
    return bytes;
}
} // namespace ymcc::update_archive
