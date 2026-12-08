# Campaign-only settings guard: allow the held process to advance its startup
# lease exactly once, while retaining every other byte as workload identity.
if(!('YmccWriterSettingsSnapshot' -as [type])){
    Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Security.Cryptography;
using System.Text.Json;

public sealed class YmccWriterSettingsSnapshot {
    public string RawSha256 { get; private set; }
    public string PolicySha256 { get; private set; }
    public long Revision { get; private set; }
    public string Session { get; private set; }

    public static YmccWriterSettingsSnapshot Read(string path) {
        var bytes = File.ReadAllBytes(path);
        int bom = bytes.AsSpan().StartsWith(new byte[] { 0xef, 0xbb, 0xbf }) ? 3 : 0;
        var r = new Utf8JsonReader(bytes.AsSpan(bom));
        var result = new YmccWriterSettingsSnapshot();
        var starts = new int[2]; var ends = new int[2];
        bool input = false, inside = false;
        if (!r.Read() || r.TokenType != JsonTokenType.StartObject) throw new InvalidDataException("Settings root must be an object");
        while (r.Read()) {
            if (r.CurrentDepth == 1 && r.TokenType == JsonTokenType.EndObject) inside = false;
            if (r.TokenType != JsonTokenType.PropertyName) continue;
            if (r.CurrentDepth == 1 && r.ValueTextEquals("input")) {
                if (input || !r.Read() || r.TokenType != JsonTokenType.StartObject) throw new InvalidDataException("Expected one input settings object");
                input = inside = true;
            } else if (inside && r.CurrentDepth == 2) {
                int field = r.ValueTextEquals("revision") ? 0 : r.ValueTextEquals("startupAppliedSession") ? 1 : -1;
                if (field < 0) continue;
                if (ends[field] != 0 || !r.Read()) throw new InvalidDataException("Duplicate or missing input lease marker");
                if (field == 0) {
                    if (r.TokenType != JsonTokenType.Number || !r.TryGetInt64(out long revision) || revision < 0 || revision > 9007199254740991L)
                        throw new InvalidDataException("Invalid input revision");
                    result.Revision = revision;
                } else {
                    if (r.TokenType != JsonTokenType.String || String.IsNullOrEmpty(r.GetString()))
                        throw new InvalidDataException("Invalid input startup session");
                    result.Session = r.GetString();
                }
                starts[field] = checked(bom + (int)r.TokenStartIndex);
                ends[field] = checked(bom + (int)r.BytesConsumed);
            }
        }
        if (ends[0] == 0 || ends[1] == 0) throw new InvalidDataException("Missing input lease markers");
        int first = starts[0] < starts[1] ? 0 : 1, second = 1 - first;
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        var placeholder = new byte[] { 0x30 };
        hash.AppendData(bytes, 0, starts[first]); hash.AppendData(placeholder);
        hash.AppendData(bytes, ends[first], starts[second] - ends[first]); hash.AppendData(placeholder);
        hash.AppendData(bytes, ends[second], bytes.Length - ends[second]);
        result.RawSha256 = Convert.ToHexString(SHA256.HashData(bytes));
        result.PolicySha256 = Convert.ToHexString(hash.GetHashAndReset());
        return result;
    }
}
'@
}

function Assert-WriterStandbyStartupSettings($Before,$After,[int]$HostPid,[long]$HostBirth,[long]$ObservedAt){
    if($Before.PolicySha256 -cne $After.PolicySha256){throw 'Writer standby workload settings changed outside the startup lease.'}
    if($After.Revision -ne ($Before.Revision+1) -or $After.Session -ceq $Before.Session -or
       $After.Session -cnotmatch '^([1-9][0-9]{0,9}):([1-9][0-9]{0,18})$'){
        throw 'Writer standby startup did not advance exactly one native input lease.'
    }
    $stamp=0L
    if([long]$Matches[1] -ne $HostPid -or ![long]::TryParse($Matches[2],[ref]$stamp) -or
       $stamp -lt $HostBirth -or $stamp -gt $ObservedAt){
        throw 'Writer standby input startup lease is not bound to the held arm process.'
    }
}
