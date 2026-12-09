#requires -Version 7.4
[CmdletBinding(DefaultParameterSetName='Schedule')]
param(
    [Parameter(Mandatory)][string]$Etl,
    [Parameter(Mandatory)][string]$Anchors,
    [Parameter(Mandatory)][string]$ReplaySourceRoot,
    [Parameter(Mandatory)][string]$FrameworkReferenceDirectory,
    [string]$TraceEventDirectory,
    [switch]$RendererBirthPeaks,
    [Parameter(ParameterSetName='Schedule')][switch]$RequireCompleteSchedule,
    [switch]$WebViewPeakRoles,
    [switch]$SystemPeakContext,
    [Parameter(ParameterSetName='Schedule')][switch]$WithoutPowerShellProjection,
    [ValidateSet('global','before','crossing','after')][string]$ExactStackPhase,
    [Parameter(ParameterSetName='Field')][Parameter(ParameterSetName='Calibration')][switch]$FactoryScheduledCpu,
    [Parameter(Mandatory,ParameterSetName='Field')][string]$FactoryBuildReceipt,
    [Parameter(Mandatory,ParameterSetName='Calibration')][switch]$FactoryCalibration,
    [string]$TraceEventPackage,
    [string]$ReplayScratchDirectory,
    [Parameter(ParameterSetName='Schedule')][switch]$Installed0045Baseline
)
$ErrorActionPreference = 'Stop'
if ([bool]$TraceEventDirectory -eq [bool]$TraceEventPackage -or [bool]$TraceEventPackage -ne [bool]$ReplayScratchDirectory) {
    throw 'Supply -TraceEventDirectory, or -TraceEventPackage with -ReplayScratchDirectory.'
}
if ($ExactStackPhase -and $ExactStackPhase -ne 'global' -and !$RendererBirthPeaks) {
    throw 'Segmented stack replay requires -RendererBirthPeaks.'
}
if ($Installed0045Baseline -and $ExactStackPhase) { throw 'Installed baseline requires a schedule-only replay.' }
if ($WebViewPeakRoles -and $ExactStackPhase -and !$FactoryScheduledCpu) {
    throw 'Global WebView peak roles cannot be returned by a stack-only replay.'
}
if ($WithoutPowerShellProjection -and (!$RendererBirthPeaks -or $ExactStackPhase)) {
    throw 'PowerShell subtraction requires -RendererBirthPeaks and schedule output.'
}
if ($PSCmdlet.ParameterSetName -eq 'Calibration' -and !$FactoryCalibration) { throw 'Calibration must be explicitly enabled.' }
if ($FactoryScheduledCpu -and !$RendererBirthPeaks) { throw 'Factory scheduled CPU requires -RendererBirthPeaks.' }
if ($SystemPeakContext -and (!$RendererBirthPeaks -or $ExactStackPhase)) {
    throw 'System peak context requires -RendererBirthPeaks and schedule output.'
}

# This is the pinned FreshCapture projection, without the historical build template.
function Read-PinnedSource([string]$name, [string]$expected) {
    $bytes = [IO.File]::ReadAllBytes((Join-Path $ReplaySourceRoot $name))
    if ([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)) -cne $expected) {
        throw "Startup schedule replay source drift: $name"
    }
    [Text.UTF8Encoding]::new($false, $true).GetString($bytes).TrimStart([char]0xfeff)
}

$index = Read-PinnedSource 'Replay.cs' 'BFA0450968B8F1B9A85F1C14F451A81A81247CA26284993B4ABC6B12B4B4E90F'
$fragment = Read-PinnedSource 'FreshCapture.inc' '5C6DE6EF500E0446574BF85DFE6BC412738072CFFEAD4AE2FA14154F082A48D1'
$mark = '    static int Main(string[] args) {'
$offset = $index.IndexOf($mark, [StringComparison]::Ordinal)
if ($offset -lt 0 -or $offset -ne $index.LastIndexOf($mark, [StringComparison]::Ordinal)) { throw 'Replay projection anchor differs.' }
$source = "#nullable enable`n" + $index.Substring(0, $offset) + $fragment
$source = $source.Replace('static class Replay {', 'static class YmccStartupScheduleReplay {')
function Replace-Exact([string]$text, [string]$match, [string]$replacement) {
    $at = $text.IndexOf($match, [StringComparison]::Ordinal)
    if ($at -lt 0 -or $at -ne $text.LastIndexOf($match, [StringComparison]::Ordinal)) { throw "Replay projection anchor differs: $match" }
    $text.Replace($match, $replacement, [StringComparison]::Ordinal)
}
$source = Replace-Exact $source 'readerSchedule.Sum(t=>t.slices.Sum(s=>s.to-s.from))' 'readerSchedule.SelectMany(t=>t.slices).Sum(s=>s.to-s.from)'
if ($RequireCompleteSchedule) {
    # The default only rejects gaps that touch an admitted PID. For this gate,
    # unresolved slices cannot be ruled out of the tree.
    $switchRun = '                    } else if(old.Pid>0) runs.Add(new(old.Pid,old.Tid,a,b));'
    $source = Replace-Exact $source $switchRun ($switchRun + "`n" + '                    else Need(old.Pid==0,"Unresolved schedule owner in strict window");')
    $gapBind = '        foreach(var g in gaps)Bind(g,true);'
    $source = Replace-Exact $source $gapBind ('        Need(gaps.Count==0,"Discontinuous schedule in strict window");' + "`n" + $gapBind)
}
if ($WebViewPeakRoles) {
    $source = Replace-Exact $source 'if(!peakRoles||!b.Name.Equals' 'if(!b.Name.Equals'
    $roleOutput = @'
        void AddWebViewPeakRoles(System.Text.Json.Nodes.JsonObject output) {
            var tree = output["scopes"]!.AsArray().Single(s => s!["label"]!.GetValue<string>() == "dynamic-tree")!;
            var byIdentity = owned.Keys.Where(b => b.Name.Equals("msedgewebview2.exe", StringComparison.OrdinalIgnoreCase))
                .ToDictionary(b => (b.Pid, b.At, b.Key.ToString("x")));
            var summary = tree["windows"]!.AsArray().Select(node => {
                var w = node!;
                var web = w["parts"]!.AsArray().Where(p => p!["Name"]!.GetValue<string>()
                    .Equals("msedgewebview2.exe", StringComparison.OrdinalIgnoreCase)).Select(p => new {
                        Pid = p!["Pid"]!.GetValue<int>(), birthQpc = p["birthQpc"]!.GetValue<long>(),
                        key = p["key"]!.GetValue<string>(), ticks = p["ticks"]!.GetValue<long>()
                    }).ToArray();
                var roles = web.GroupBy(p => {
                    var b = byIdentity[(p.Pid, p.birthQpc, p.key)];
                    var observed = webRoles.GetValueOrDefault(b);
                    string role = observed.Role switch {
                        "no-type-switch" when b.Parent == root.Pid => "direct-browser",
                        null or "no-type-switch" => "unknown",
                        _ => observed.Role
                    };
                    return (role, utilitySubtype: observed.UtilitySubtype);
                }).Select(g => new { g.Key.role, g.Key.utilitySubtype, ticks = g.Sum(p => p.ticks) })
                  .OrderByDescending(g => g.ticks).ThenBy(g => g.role, StringComparer.Ordinal)
                  .ThenBy(g => g.utilitySubtype, StringComparer.Ordinal).ToArray();
                long webViewTicks = web.Sum(p => p.ticks);
                Need(roles.Sum(r => r.ticks) == webViewTicks, "WebView role ticks do not reconcile");
                return new { widthMs = w["widthMs"]!.GetValue<int>(), start = w["start"]!.GetValue<long>(),
                    end = w["end"]!.GetValue<long>(), cpuTicks = w["cpuTicks"]!.GetValue<long>(), webViewTicks, roles };
            });
            output["webViewPeakRoles"] = JsonSerializer.SerializeToNode(summary);
        }
'@
    $anchor = '        var options=new JsonSerializerOptions{WriteIndented=true};'
    $source = Replace-Exact $source $anchor ($anchor + "`n" + $roleOutput)
    if (!$RendererBirthPeaks) {
        $tail = @'
        } else if (kind == "startup") {
            var output = JsonSerializer.SerializeToNode(result)!.AsObject();
            AddWebViewPeakRoles(output);
            Console.WriteLine(output.ToJsonString(options));
        } else Console.WriteLine(JsonSerializer.Serialize(result,options));
'@
        $source = Replace-Exact $source '        } else Console.WriteLine(JsonSerializer.Serialize(result,options));' $tail
        $source = Replace-Exact $source 'static class YmccStartupScheduleReplay {' 'static class YmccStartupWebViewPeakRolesReplay {'
    }
}
if ($RendererBirthPeaks) {
    if (!$WebViewPeakRoles) { $source = Replace-Exact $source 'if(!peakRoles||!b.Name.Equals' 'if(!b.Name.Equals' }
    $phase = @'
        if (kind == "startup") {
            var browsers = owned.Keys.Where(b => b.At >= lo && b.Parent == root.Pid &&
                webRoles.GetValueOrDefault(b).Role == "no-type-switch").ToArray();
            Need(browsers.Length == 1, "Expected one fresh direct WebView2 browser");
            var browser = browsers[0];
            var renderer = owned.Keys.Where(b => b.At > browser.At && b.At < hi && b.Parent == browser.Pid &&
                webRoles.GetValueOrDefault(b).Role == "renderer" &&
                generations[b.Parent].LastOrDefault(p => p.At < b.At) == browser)
                .OrderBy(b => b.At).ThenBy(b => b.Pid).FirstOrDefault();
            Need(renderer != null && renderer.At > lo && renderer.Key != 0, "No bound renderer birth inside the window");
            long cut = renderer!.At;
            var schedule = attributed.Select(x => x.r).ToArray();
            object? Window(int widthMs, long from, long to) {
                long width = freq * widthMs / 1000;
                if (to - from < width) return null;
                var p = Peak(schedule, from, to, width);
                long end = p.At + width;
                var active = attributed.Where(x => x.r.From < end && p.At < x.r.To).ToArray();
                var parts = active
                    .GroupBy(x => x.b!).Select(g => new {
                        g.Key.Pid, birthQpc = g.Key.At, key = g.Key.Key.ToString("x"), g.Key.Name,
                        ticks = g.Sum(x => Overlap(x.r, p.At, end))
                    }).OrderByDescending(x => x.ticks).ThenBy(x => x.Pid).ThenBy(x => x.birthQpc).ToArray();
                Need(parts.Sum(x => x.ticks) == p.Ticks, "Renderer phase attribution does not sum");
                var threadParts = active.GroupBy(x => (process: x.b!, x.r.Tid, birth: ThreadBirth(x.r, x.b!)))
                    .Select(g => new { g.Key.process.Pid, processBirthQpc = g.Key.process.At,
                        key = g.Key.process.Key.ToString("x"), g.Key.Tid, threadBirthQpc = g.Key.birth,
                        ticks = g.Sum(x => Overlap(x.r, p.At, end)) })
                    .OrderByDescending(x => x.ticks).ThenBy(x => x.Pid).ThenBy(x => x.processBirthQpc)
                    .ThenBy(x => x.Tid).ThenBy(x => x.threadBirthQpc).ToArray();
                var byProcess = threadParts.ToLookup(x => (x.Pid, x.processBirthQpc, x.key));
                Need(threadParts.Sum(x => x.ticks) == p.Ticks &&
                    parts.All(x => byProcess[(x.Pid, x.birthQpc, x.key)].Sum(t => t.ticks) == x.ticks),
                    "Renderer phase threads do not reconcile with processes");
                return new { widthMs, from, to, start = p.At, end, cpuTicks = p.Ticks, parts, threadParts,
                    unresolvedThreadTicks = threadParts.Where(x => !x.threadBirthQpc.HasValue).Sum(x => x.ticks) };
            }
            var widths = new[] {10, 25, 100};
            var output = JsonSerializer.SerializeToNode(result)!.AsObject();
            output["rendererBirthPeaks"] = JsonSerializer.SerializeToNode(new {
                pid = renderer.Pid, birthQpc = cut, processKey = renderer.Key.ToString("x"),
                browser = new { pid = browser.Pid, birthQpc = browser.At, processKey = browser.Key.ToString("x") },
                before = widths.Select(w => Window(w, lo, cut)),
                crossing = widths.Select(w => Window(w, Math.Max(lo, cut - freq*w/1000 + 1), Math.Min(hi, cut + freq*w/1000 - 1))),
                after = widths.Select(w => Window(w, cut, hi))
            });
            Console.WriteLine(output.ToJsonString(options));
        } else
'@
    if ($WebViewPeakRoles) {
        $phase = Replace-Exact $phase '            output["rendererBirthPeaks"]' ('            AddWebViewPeakRoles(output);' + "`n" + '            output["rendererBirthPeaks"]')
    }
    $source = Replace-Exact $source '        if(response is long split) {' ($phase + "`n        if(response is long split) {")
    $source = Replace-Exact $source 'static class YmccStartupScheduleReplay {' 'static class YmccStartupRendererPeaksReplay {'
    if ($WithoutPowerShellProjection) {
        $projection = @'
            bool IsPowerShell(Birth b) => b != root && (b.Name.Equals("powershell.exe", StringComparison.OrdinalIgnoreCase) ||
                b.Name.Equals("pwsh.exe", StringComparison.OrdinalIgnoreCase));
            var excluded = owned.Keys.Where(IsPowerShell).ToHashSet();
            var kept = attributed.Where(x => !excluded.Contains(x.b!)).Select(x => x.r).ToArray();
            var removed = attributed.Where(x => excluded.Contains(x.b!)).Select(x => x.r).ToArray();
            output["withoutPowerShellProjection"] = JsonSerializer.SerializeToNode(new {
                interpretation = "Subtract recorded PowerShell scheduling only; not a prediction or a candidate",
                excluded = excluded.OrderBy(b => b.At).ThenBy(b => b.Pid).Select(b => new {
                    b.Pid, birthQpc = b.At, key = b.Key.ToString("x"), b.Name
                }),
                removedTicks = removed.Sum(r => Overlap(r, lo, hi)),
                windows = widths.Select(widthMs => {
                    var width = freq * widthMs / 1000;
                    var original = Peak(schedule, lo, hi, width);
                    var projected = Peak(kept, lo, hi, width);
                    long removedAtOriginal = removed.Sum(r => Overlap(r, original.At, original.At + width));
                    long keptAtOriginal = kept.Sum(r => Overlap(r, original.At, original.At + width));
                    Need(removedAtOriginal + keptAtOriginal == original.Ticks &&
                        projected.Ticks >= keptAtOriginal && projected.Ticks <= original.Ticks,
                        "PowerShell subtraction failed to reconcile");
                    long end = projected.At + width;
                    long split = Math.Clamp(cut, projected.At, end);
                    var parts = attributed.Where(x => !excluded.Contains(x.b!))
                        .GroupBy(x => x.b!).Select(g => {
                            bool knownWebView = webRoles.TryGetValue(g.Key, out var web);
                            long before = g.Sum(x => Overlap(x.r, projected.At, split));
                            long after = g.Sum(x => Overlap(x.r, split, end));
                            return new {
                                g.Key.Pid, birthQpc = g.Key.At, key = g.Key.Key.ToString("x"), g.Key.Name,
                                ticks = before + after,
                                role = g.Key == root ? "host" : g.Key == browser ? "main-browser" :
                                    knownWebView ? "other-webview" : "other",
                                webViewRole = knownWebView ? web.Role : null,
                                utilitySubtype = knownWebView ? web.UtilitySubtype : null,
                                beforeRendererBirthTicks = before, atOrAfterRendererBirthTicks = after
                            };
                        }).Where(p => p.ticks > 0).OrderByDescending(p => p.ticks)
                        .ThenBy(p => p.Pid).ThenBy(p => p.birthQpc).ToArray();
                    Need(parts.Sum(p => p.ticks) == projected.Ticks, "Projected peak parts do not reconcile");
                    return new { widthMs, originalStart = original.At, originalTicks = original.Ticks,
                        removedAtOriginal, keptAtOriginal, projectedStart = projected.At, projectedTicks = projected.Ticks,
                        phase = projected.At >= cut ? "after" : projected.At + width <= cut ? "before" : "crossing", parts };
                })
            });
'@
        $anchor = '            Console.WriteLine(output.ToJsonString(options));
        } else
        if(response is long split) {'
        $source = Replace-Exact $source $anchor ($projection + "`n" + $anchor)
        $source = Replace-Exact $source 'static class YmccStartupRendererPeaksReplay {' 'static class YmccStartupPowerShellProjectionReplay {'
    }
}
if ($FactoryScheduledCpu) {
    $source = Replace-Exact $source 'static class YmccStartupRendererPeaksReplay {' 'static class YmccStartupFactoryScheduledCpuReplay {'
    $source = Replace-Exact $source 'static int Main(string[] args)' 'static int Main(string[] args, string factoryJson)'
    $projection = @'
            using var factory = JsonDocument.Parse(factoryJson);
            var markerCuts = factory.RootElement.GetProperty("marks").EnumerateArray()
                .Select(m => m.GetProperty("qpc").GetInt64()).Where(q => lo <= q && q < hi).Distinct().Order().ToArray();
            Need(markerCuts.Length > 0 && markerCuts.Length <= 256, "Missing or excessive factory schedule boundaries");
            object ReadCells(System.Text.Json.Nodes.JsonNode window) {
                long start = window["start"]!.GetValue<long>(), end = window["end"]!.GetValue<long>();
                var cuts = markerCuts.Where(q => start < q && q < end).Prepend(start).Append(end).ToArray();
                var active = attributed.Where(x => x.r.From < end && start < x.r.To).ToLookup(x => x.b!);
                return new { widthMs = window["widthMs"]!.GetValue<int>(), start, end, cuts,
                    processes = active.Select(g => new { g.Key.Pid, birthQpc = g.Key.At, key = g.Key.Key.ToString("x"),
                        ticks = cuts.Zip(cuts.Skip(1), (a,b) => g.Sum(x => Overlap(x.r,a,b))).ToArray() }).ToArray() };
            }
            var phases = new[]{ "global", "before", "crossing", "after" };
            output["factoryScheduleCells"] = JsonSerializer.SerializeToNode(phases.ToDictionary(p => p, p =>
                (p == "global" ? output["scopes"]![1]!["windows"]! : output["rendererBirthPeaks"]![p]!).AsArray()
                    .Select(w => w == null ? null : ReadCells(w)).ToArray()));
'@
    $source = Replace-Exact $source '            Console.WriteLine(output.ToJsonString(options));
        } else
        if(response is long split) {' ($projection + "`n" + '            Console.WriteLine(output.ToJsonString(options));
        } else
        if(response is long split) {')
}

if ($SystemPeakContext) {
    $source = Replace-Exact $source 'var runs=new List<Run>(); var gaps=new List<Run>(); int switches=0;' 'var runs=new List<Run>(); var gaps=new List<Run>(); var unknownRuns=new List<Run>(); int switches=0;'
    $source = Replace-Exact $source 'else if(old.Pid>0) runs.Add(new(old.Pid,old.Tid,a,b));' ('else if(old.Pid>0) runs.Add(new(old.Pid,old.Tid,a,b));' + "`n" + '                    else if(old.Pid<0) unknownRuns.Add(new(old.Pid,old.Tid,a,b));')
    $systemContext = @'
            // The base scheduler stores each disputed interval twice (one row per endpoint).
            Need(gaps.Count % 2 == 0, "Unpaired schedule discontinuity");
            var gapRuns = new List<Run>(gaps.Count / 2);
            for (int i = 0; i < gaps.Count; i += 2) {
                Need(gaps[i].From == gaps[i+1].From && gaps[i].To == gaps[i+1].To, "Schedule discontinuity endpoints differ");
                gapRuns.Add(gaps[i]);
            }
            object SummarizeSystemWindow(System.Text.Json.Nodes.JsonNode window) {
                long start = window["start"]!.GetValue<long>(), end = window["end"]!.GetValue<long>();
                long treeTicks = window["cpuTicks"]!.GetValue<long>();
                var switchesInWindow = new Dictionary<long,int>();
                long totalBusy = 0;
                foreach (var r in runs) {
                    long a = Math.Max(start, r.From), b = Math.Min(end, r.To);
                    if (a >= b) continue;
                    totalBusy += b - a;
                    switchesInWindow[a] = switchesInWindow.GetValueOrDefault(a) + 1;
                    switchesInWindow[b] = switchesInWindow.GetValueOrDefault(b) - 1;
                }
                long allLogicalCpusBusyTicks = 0, previous = start, integratedBusy = 0;
                int busy = 0, maxLogicalCpusBusy = 0;
                foreach (var change in switchesInWindow.OrderBy(p => p.Key)) {
                    long duration = change.Key - previous;
                    if (duration > 0) {
                        maxLogicalCpusBusy = Math.Max(maxLogicalCpusBusy, busy);
                        integratedBusy += duration * busy;
                        if (busy == first.Count) allLogicalCpusBusyTicks += duration;
                    }
                    busy += change.Value;
                    Need(busy >= 0 && busy <= first.Count, "Invalid simultaneous CPU count");
                    previous = change.Key;
                }
                Need(busy == 0 && integratedBusy == totalBusy, "System concurrency does not reconcile with scheduled ticks");
                long otherBusyTicks = totalBusy - treeTicks;
                long gapTicks = gapRuns.Sum(r => Overlap(r, start, end));
                long unknownPidTicks = unknownRuns.Sum(r => Overlap(r, start, end));
                long capacityTicks = checked((end - start) * first.Count);
                long idleTicks = capacityTicks - totalBusy - gapTicks - unknownPidTicks;
                Need(treeTicks >= 0 && otherBusyTicks >= 0 && idleTicks >= 0, "System window does not reconcile with the tree or logical CPU capacity");
                return new { widthMs = window["widthMs"]!.GetValue<int>(), start, end, treeTicks, otherBusyTicks,
                    idleTicks, gapTicks, unknownPidTicks, capacityTicks, maxLogicalCpusBusy, allLogicalCpusBusyTicks };
            }
            output["systemPeakContext"] = JsonSerializer.SerializeToNode(new[]{ "global", "before", "crossing", "after" }.ToDictionary(p => p, p =>
                (p == "global" ? output["scopes"]![1]!["windows"]! : output["rendererBirthPeaks"]![p]!).AsArray()
                    .Select(w => w == null ? null : SummarizeSystemWindow(w)).ToArray()));
'@
    $anchorLine = '            Console.WriteLine(output.ToJsonString(options));
        } else
        if(response is long split) {'
    $source = Replace-Exact $source $anchorLine ($systemContext + "`n" + $anchorLine)
}

function Invoke-MemoryDecoder($type, [object[]]$arguments, [string]$method = 'Main') {
    $entry = $type.GetMethod($method, [Reflection.BindingFlags]'Public,NonPublic,Static')
    $stdout = [Console]::Out
    $writer = [IO.StringWriter]::new()
    try {
        [Console]::SetOut($writer)
        $code = $entry.Invoke($null, $arguments)
        if ($code -ne 0) { throw "Startup decoder exit $code" }
        $writer.ToString().TrimEnd()
    } finally {
        [Console]::SetOut($stdout)
        $writer.Dispose()
    }
}

$etlPath = (Get-Item -LiteralPath $Etl).FullName
$anchorPath = (Get-Item -LiteralPath $Anchors).FullName
$factoryMode = $PSCmdlet.ParameterSetName
$inputLeases = [Collections.Generic.List[IO.FileStream]]::new()
function Open-ReplayInput([string]$path) {
    $lease = [IO.File]::OpenRead((Get-Item -LiteralPath $path).FullName)
    $inputLeases.Add($lease)
    $lease
}
function Read-ReplayJson($lease) {
    $reader = [IO.StreamReader]::new($lease, [Text.Encoding]::UTF8, $true, 4096, $true)
    try { $reader.ReadToEnd() | ConvertFrom-Json -AsHashtable } finally { $reader.Dispose() }
}
function Get-ReplayInputHash($lease) {
    $lease.Position = 0
    $hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($lease))
    $lease.Position = 0
    $hash
}
function Read-InstalledBaseline($anchor, $anchorLease, [string]$etlSha) {
    $capture = Split-Path -Parent $etlPath
    $runId = Split-Path -Leaf $capture
    if ($runId -cnotmatch '^StartupTrace-[a-f0-9]{12}$' -or (Split-Path -Leaf $etlPath) -ine 'RUNTIME.etl' -or
        $anchorPath -ine (Join-Path $capture 'ANCHORS.json')) { throw 'Installed baseline replay requires the original run layout.' }
    $sceneLease = Open-ReplayInput (Join-Path $capture 'BASELINE-SCENE.json')
    $sceneHash = Get-ReplayInputHash $sceneLease
    $scene = Read-ReplayJson $sceneLease
    $imageSha = '9C919BEFBEA3650E298535F5615B651E2EDE15DF836847EDE5E2C542CB23945E'
    $foregroundGameImages = @('D:\Game\xkfyz\wuxia.exe','D:\Game\CK3\binaries\ck3.exe')
    if ($scene.status -cne 'INSTALLED_BASELINE_PENDING_REPLAY' -or $scene.runId -cne $runId -or
        $scene.installedSha256 -cne $imageSha -or $scene.runtimeEtl.Hash -cne $etlSha -or
        $scene.gameIdentityCheckedAtBothEnds -isnot [bool] -or !$scene.gameIdentityCheckedAtBothEnds -or
        $scene.productImprovementProven -isnot [bool] -or $scene.productImprovementProven -or
        $scene.gamePid -le 0 -or $scene.gameBirth -isnot [string] -or $scene.gameBirth -cnotmatch '^[1-9][0-9]{16,17}$' -or
        ($scene.gameImage -ine 'D:\Game\Red Dead Redemption 2\RDR2.exe' -and $scene.gameImage -notin $foregroundGameImages) -or
        $null -eq $scene.session -or $scene.session -lt 0) {
        throw 'Installed baseline scene receipt does not match this capture.'
    }
    $pinCount = @($scene.checkedFiles).Count
    $legacyScene = $pinCount -eq 3 -and $scene.gameImage -ieq 'D:\Game\Red Dead Redemption 2\RDR2.exe'
    if (!$legacyScene -and $pinCount -ne 4) { throw 'Installed baseline must pin the game launch handoff.' }
    $recordingLease = Open-ReplayInput (Join-Path $capture 'RESULT.json')
    $launchLease = Open-ReplayInput (Join-Path $capture 'LAUNCH.json')
    $sidecars = [ordered]@{'RESULT.json'=$recordingLease; 'ANCHORS.json'=$anchorLease; 'LAUNCH.json'=$launchLease}
    if (!$legacyScene) { $sidecars['GAME-LAUNCH.json'] = Open-ReplayInput (Join-Path $capture 'GAME-LAUNCH.json') }
    foreach ($name in $sidecars.Keys) {
        $pins = @($scene.checkedFiles | Where-Object { $_.Path -and [IO.Path]::GetFileName($_.Path) -ieq $name })
        if ($pins.Count -ne 1 -or $pins[0].Hash -cne (Get-ReplayInputHash $sidecars[$name])) {
            throw "Installed baseline sidecar hash mismatch: $name"
        }
    }
    $recording = Read-ReplayJson $recordingLease
    $launch = Read-ReplayJson $launchLease
    if (!$legacyScene) {
        $gameLaunch = Read-ReplayJson $sidecars['GAME-LAUNCH.json']
        if ($gameLaunch.runId -cne $runId -or $gameLaunch.gameImage -ine $scene.gameImage -or
            $gameLaunch.gamePid -ne $scene.gamePid -or $gameLaunch.gameBirth -cne $scene.gameBirth -or
            $gameLaunch.session -ne $scene.session -or $gameLaunch.launchSha256 -cne (Get-ReplayInputHash $launchLease)) {
            throw 'Installed baseline game launch handoff differs from the scene or launch receipt.'
        }
    }
    if ($recording.status -cne 'RECORDED_PENDING_REPLAY' -or $recording.runId -cne $runId -or
        $recording.etl.Hash -cne $etlSha -or $recording.image.Hash -cne $imageSha -or
        $recording.profileName -cne 'ControllerReplacement' -or
        $recording.profile.Hash -cne '45370614D9AE8DC8A2FD3C4CB71D7EA1A78FE7329143E261F3494BE1E9F180A7' -or
        $recording.scheduleOnly -isnot [bool] -or !$recording.scheduleOnly -or
        $recording.factoryTimeline -isnot [bool] -or $recording.factoryTimeline -or
        $recording.tempCleaned -isnot [bool] -or !$recording.tempCleaned -or $recording.windowSeconds -ne 5 -or
        $recording.wprStart.exit -ne 0 -or $recording.wprStop.exit -ne 0) { throw 'Installed baseline recording receipt is not qualified.' }
    if ($launch.runId -cne $runId -or $launch.imageSha -cne $imageSha -or $launch.pid -le 0 -or
        $launch.birth -isnot [string] -or $launch.birth -cnotmatch '^[1-9][0-9]{16,17}$' -or
        $anchor.image -cne 'YeManCC.exe' -or $anchor.pid -ne $launch.pid -or
        $anchor.frequency -le 0 -or $anchor.frequency -ne $launch.frequency -or $anchor.frequency -ne $recording.frequency -or
        $anchor.lo -ne $launch.rootStartMin -or $anchor.rootStartMin -ne $launch.rootStartMin -or
        $anchor.rootStartMax -ne $launch.rootStartMax -or $anchor.hi -ne $launch.hi -or
        $anchor.rootStartMax -lt $anchor.lo -or $anchor.rootStartMax -ge $anchor.hi -or
        $anchor.hi - $anchor.lo -ne 5 * $anchor.frequency) { throw 'Installed baseline launch and startup anchors do not agree.' }
    $result = [ordered]@{runId=$runId; sceneReceiptSha256=$sceneHash; installedSha256=$imageSha;
        gamePid=$scene.gamePid; gameBirth=$scene.gameBirth; gameIdentityCheckedAtBothEnds=$true;
        gameImage=$scene.gameImage; session=$scene.session;
        profileName=$recording.profileName; profileSha256=$recording.profile.Hash; productImprovementProven=$false}
    if (!$legacyScene) { $result.gameLaunchSha256 = Get-ReplayInputHash $sidecars['GAME-LAUNCH.json'] }
    if ($scene.gameImage -in $foregroundGameImages) {
        $foreground = $gameLaunch.gameForegroundQpc
        if (($foreground -isnot [long] -and $foreground -isnot [int]) -or $foreground -le 0 -or
            $foreground -gt $anchor.lo -or $anchor.lo - $foreground -gt 2*$anchor.frequency) {
            throw 'Missing or stale game foreground observation before launch.'
        }
        $result.gameForegroundQpc = $foreground
    }
    $result
}
function Get-LocalReplayItem([string]$path) {
    $item = Get-Item -LiteralPath $path -Force
    for ($p = $item; $p; $p = if ($p -is [IO.FileInfo]) { $p.Directory } else { $p.Parent }) {
        if ($p.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) { throw "Linked replay dependency or scratch path: $path" }
    }
    $item
}

$cache = $null
$extractedReferences = [Collections.Generic.List[string]]::new()
$decoderAssemblies = 'Microsoft.Diagnostics.FastSerialization.dll','Microsoft.Diagnostics.Tracing.TraceEvent.dll'
$etlLease = [IO.File]::OpenRead($etlPath)
try {
    $anchorLease = [IO.File]::OpenRead($anchorPath)
    try {
        $anchor = Read-ReplayJson $anchorLease
        $sha = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($etlLease))
        if ($anchor.etlSha -cne $sha -or $anchor.windowKind -cne 'startup' -or $anchor.startupWidePeak -isnot [bool] -or !$anchor.startupWidePeak) {
            throw 'Expected matching anchors for a wide startup capture.'
        }
        if ($Installed0045Baseline) { $baseline = Read-InstalledBaseline $anchor $anchorLease $sha }
        if ($factoryMode -ne 'Schedule') {
            $capture = Split-Path -Parent $etlPath
            if ((Split-Path -Leaf $etlPath) -ine 'RUNTIME.etl' -or $anchorPath -ine (Join-Path $capture 'ANCHORS.json')) {
                throw 'Factory replay requires RUNTIME.etl and adjacent ANCHORS.json.'
            }
            $launchName = if ($factoryMode -eq 'Field') { 'FACTORY-LAUNCH.json' } else { 'LAUNCH.json' }
            $launch = Read-ReplayJson (Open-ReplayInput (Join-Path $capture $launchName))
            if ($factoryMode -eq 'Field') {
                if ($launch.etlSha -cne $sha) { throw 'Factory launch ETL SHA mismatch.' }
                $receipt = Open-ReplayInput $FactoryBuildReceipt
                if ($launch.buildReceiptSha256 -cne [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($receipt))) {
                    throw 'Factory launch build receipt SHA mismatch.'
                }
                if ($anchor.image -cne 'YeManCC.exe') { throw 'Expected field YMCC anchor.' }
            } else {
                $recording = Read-ReplayJson (Open-ReplayInput (Join-Path $capture 'RESULT.json'))
                if ($recording.etl.Hash -cne $sha -or $recording.status -cne 'RECORDED_PENDING_REPLAY' -or $anchor.image -cne 'probe.exe') {
                    throw 'Expected pinned calibration fixture.'
                }
            }
            if ($anchor.pid -ne $launch.pid -or $anchor.frequency -ne $launch.frequency -or
                $anchor.lo -ne $launch.rootStartMin -or $anchor.rootStartMin -ne $launch.rootStartMin -or
                $anchor.rootStartMax -ne $launch.rootStartMax -or $anchor.hi -ne $launch.hi -or
                $launch.pid -le 0 -or $launch.birth -isnot [string] -or $launch.birth -cnotmatch '^[1-9][0-9]{16,17}$') {
                throw 'Factory launch identity and startup anchor mismatch.'
            }
        }
        $framework = (Get-Item -LiteralPath $FrameworkReferenceDirectory).FullName
        $loader = [System.Runtime.Loader.AssemblyLoadContext]::Default
        $version = '3.2.3.0'
        if ($TraceEventPackage) {
            $version = '3.2.8.0'
            $package = Get-LocalReplayItem $TraceEventPackage
            $scratch = Get-LocalReplayItem $ReplayScratchDirectory
            if ($package -isnot [IO.FileInfo] -or $scratch -isnot [IO.DirectoryInfo]) { throw 'Expected a package file and a scratch directory.' }
            foreach ($name in $decoderAssemblies) {
                $simpleName = [IO.Path]::GetFileNameWithoutExtension($name)
                if ($loader.Assemblies | Where-Object { $_.GetName().Name -ieq $simpleName }) { throw "Use a fresh PowerShell process; already loaded: $name" }
            }
            $packageStream = [IO.File]::OpenRead($package.FullName)
            try {
                if ([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($packageStream)) -cne
                    '37284F885E75326BBD1858BF19F20C9DA2818FEC7A3BD49803209209BE5FD38D') { throw 'Expected the pinned TraceEvent 3.2.8 package SHA-256.' }
                $packageStream.Position = 0
                $archive = [IO.Compression.ZipArchive]::new($packageStream, [IO.Compression.ZipArchiveMode]::Read, $true)
                try {
                    $cache = [IO.Directory]::CreateDirectory((Join-Path $scratch.FullName ('YmccReplay-' + [guid]::NewGuid().ToString('N')))).FullName
                    foreach ($name in $decoderAssemblies + @('Dia2Lib.dll','TraceReloggerLib.dll')) {
                        $entry = $archive.GetEntry("lib/netstandard2.0/$name")
                        if ($null -eq $entry) { throw "Missing pinned TraceEvent package entry: $name" }
                        $path = Join-Path $cache $name
                        $inputStream = $entry.Open()
                        try {
                            $outputStream = [IO.File]::Open($path, [IO.FileMode]::CreateNew)
                            $extractedReferences.Add($path)
                            try { $inputStream.CopyTo($outputStream) } finally { $outputStream.Dispose() }
                        } finally { $inputStream.Dispose() }
                    }
                } finally { $archive.Dispose() }
            } finally { $packageStream.Dispose() }
            $directory = $cache
        } else {
            $directory = (Get-Item -LiteralPath $TraceEventDirectory).FullName
        }
        $tracePath = Join-Path $directory $decoderAssemblies[1]
        $pin = [Reflection.AssemblyName]::GetAssemblyName($tracePath)
        if ($pin.Version.ToString() -cne $version) { throw "Expected TraceEvent assembly version $version." }
        foreach ($name in $decoderAssemblies) {
            $assemblyPath = Join-Path $directory $name
            if ($TraceEventPackage) {
                # Avoid runtime locks on the temporary compiler reference files.
                $stream = [IO.File]::OpenRead($assemblyPath)
                try { $null = $loader.LoadFromStream($stream) } finally { $stream.Dispose() }
            } else {
                $assembly = $loader.LoadFromAssemblyPath($assemblyPath)
                if ($assembly.Location -ine $assemblyPath) { throw "Unexpected loaded assembly: $name" }
            }
        }
        $refs = @(Get-ChildItem -LiteralPath $framework -File -Filter '*.dll' | Select-Object -ExpandProperty FullName)
        $refs += if ($TraceEventPackage) { $extractedReferences.ToArray() } else {
            Get-ChildItem -LiteralPath $directory -File -Filter '*.dll' | Select-Object -ExpandProperty FullName
        }
        if ($factoryMode -ne 'Schedule') {
            $factorySource = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'PreciseCpu/StartupFactoryTimeline.cs') -Raw
            $includes = 'using System; using System.IO; using System.Collections.Generic; using System.Linq;'
            $factoryType = Add-Type -TypeDefinition ("#nullable enable`n$includes`n$factorySource") -ReferencedAssemblies $refs -PassThru |
                Where-Object FullName -eq 'StartupFactoryTimeline'
            $pidText = ([int]$launch.pid).ToString([Globalization.CultureInfo]::InvariantCulture)
            $factoryJson = Invoke-MemoryDecoder $factoryType (,[string[]]@($etlPath, $pidText, $launch.birth)) 'Run'
        }
        $replayType = if ($FactoryScheduledCpu) { 'YmccStartupFactoryScheduledCpuReplay' } elseif ($WithoutPowerShellProjection) { 'YmccStartupPowerShellProjectionReplay' } elseif ($RendererBirthPeaks) { 'YmccStartupRendererPeaksReplay' } elseif ($WebViewPeakRoles) { 'YmccStartupWebViewPeakRolesReplay' } else { 'YmccStartupScheduleReplay' }
        $type = Add-Type -TypeDefinition $source -ReferencedAssemblies $refs -CompilerOptions '/nowarn:0618' -PassThru |
            Where-Object FullName -eq $replayType
        $scheduleArgs = ,([string[]]@($etlPath, $anchorPath))
        if ($FactoryScheduledCpu) { $scheduleArgs += $factoryJson.PSObject.BaseObject }
        $scheduleJson = Invoke-MemoryDecoder $type $scheduleArgs
        $json = $scheduleJson
        if ($Installed0045Baseline) {
            $replay = $scheduleJson | ConvertFrom-Json -AsHashtable
            $replay.installedBaseline = $baseline
            $json = $replay | ConvertTo-Json -Depth 50
        }
        if ($ExactStackPhase) {
            $stackSource = Read-PinnedSource 'Read-PeakSignals.cs' '85A2B2FE1062D440086F4C379C2CD9E27765738B4012EC4E17E36319311C0F09'
            $stackSource = Replace-Exact $stackSource 'static int Main(string[] args)' 'static int Main(string[] args, string replayJson)'
            $stackSource = Replace-Exact $stackSource 'JsonDocument.Parse(File.ReadAllText(args[1]))' 'JsonDocument.Parse(replayJson)'
            $stackType = Add-Type -TypeDefinition ("#nullable enable`n" + $stackSource) -ReferencedAssemblies $refs -CompilerOptions '/nowarn:0618' -PassThru |
                Where-Object FullName -eq 'ReadPeakSignals'
            $replay = $json | ConvertFrom-Json -AsHashtable
            if ($ExactStackPhase -ne 'global') {
                $windows = $replay.rendererBirthPeaks[$ExactStackPhase.ToLowerInvariant()]
                if ($windows.Count -ne 3 -or $null -in $windows) { throw 'The requested segment does not have all three complete peak widths.' }
                ($replay.scopes | Where-Object label -eq 'dynamic-tree').windows = $windows
            }
            $projectedReplay = $replay | ConvertTo-Json -Depth 30 -Compress
            $signals = Invoke-MemoryDecoder $stackType @([string[]]@($etlPath, '', '--exact-stack-frames'), $projectedReplay.PSObject.BaseObject) |
                ConvertFrom-Json -AsHashtable
            if ($signals.exactStackFrames.Count -eq 0) { throw 'No exact stacks bound to the requested windows; coverage is unavailable.' }
            $stackReport = [ordered]@{phase=$ExactStackPhase.ToLowerInvariant(); signals=$signals}
            if ($factoryMode -eq 'Schedule') { $json = $stackReport | ConvertTo-Json -Depth 30 }
        }
        if ($factoryMode -ne 'Schedule') {
            $payload = [ordered]@{
                replay = $scheduleJson | ConvertFrom-Json -AsHashtable
                factory = $factoryJson | ConvertFrom-Json -AsHashtable
                launch = $launch
                stacks = if ($ExactStackPhase) { $stackReport }
            } | ConvertTo-Json -Depth 30 -Compress
            $node = (Get-Command node -CommandType Application | Select-Object -First 1).Source
            $OutputEncoding = [Text.UTF8Encoding]::new($false)
            $json = $payload | & $node (Join-Path $PSScriptRoot 'Join-StartupFactoryTimeline.mjs') --stdin
            if ($LASTEXITCODE -ne 0) { throw "Factory join exit $LASTEXITCODE" }
            $json = $json -join "`n"
        }
    } finally { $anchorLease.Dispose() }
} finally {
    foreach ($lease in $inputLeases) { $lease.Dispose() }
    $etlLease.Dispose()
    foreach ($reference in $extractedReferences) { [IO.File]::Delete($reference) }
    if ($cache) {
        [IO.Directory]::Delete($cache, $false)
        if (Test-Path -LiteralPath $cache) { throw "Replay dependency cleanup failed: $cache" }
    }
}
$json
