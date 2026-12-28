# CPU optimization — developer-only external tools

For future source-matched native captures, explicitly set the process-only
`YEMAN_NATIVE_SYMBOLS=1` before the existing `native/build_native.bat` build.
This keeps `/O2`, `/MT`, and `NDEBUG`, adds `/Z7` to the three YeManCC translation
units, and links a full `Build/App/Native/YeManCC.pdb` with release reference/code
folding and incremental linking disabled. The EXE records only `YeManCC.pdb` as
its symbol lookup name. The default build is unchanged. Existing packaging
selects the product binaries and excludes PDB files; keep the exact EXE/PDB and
source/dependency epoch together in development evidence. This option neither
deploys nor starts YMCC. It cannot resolve a different, already-installed EXE.

Canonical development source consolidated from already-tested observation evidence. These are **external, manually invoked developer processes**, not a feature of the application. `module.json` is descriptive only (`developmentOnly=true`, `runtimeEntryPoints=[]`, `shipping=false`); it creates no permission, gate, fixture ID or default suite.

## Access and ownership boundary

For the historical C010 startup corpus, run
`node tools/cpu-optimization/Index-C010StartupPeaks.mjs <evidence-directory>`.
It reads the original capture receipts and qualified replay JSON, deduplicates
by trace hash, separates natural five-second startup from diagnostic scenes,
and prints the index to stdout without creating a scratch directory. It does
not reread raw ETL bytes or qualify a different build.
If the retained desktop renderer-phase receipt is available, the index also
reports the four A/A runs' observed spread by peak width and renderer phase.
The current in-memory schedule reader reproduced all 48 global and segmented
windows on those four ETLs, including their bounds and CPU ticks. For 100 ms,
the observed spread was 18.0890 CPU-ms globally and across renderer birth,
47.5884 before birth, and 94.5501 after birth. These desktop ranges describe
four original runs, not an RDR2 acceptance threshold or a confidence interval.

`node tools/cpu-optimization/Measure-WebViewPeakResources.mjs <browser-trace.json> <role-stacks.json> [<role-stacks.json> ...]`
reads one WIN_QPC browser trace and peak-role reports from that recording.
It verifies trace hashes and common recording identity, binds local asset
requests to a unique top-level commit, and reports requests and parser
intervals intersecting each peak. Multiple renderer generations parsing an
asset in the same peak window are listed separately from whole-run sharing.
This is not a CPU cost per resource. The report goes to stdout without scratch.

Capture mode checks available space on the output volume before selecting a
process or creating a run, and again before WPR starts. The minimum defaults
to 3 GiB and can be raised with `-MinimumFreeGiB`. File-mode scratch stays in
the run directory. During capture the script polls free space about once per
second and checks again before merging. Under pressure it cancels only the
named recording without saving an ETL. After a successful save or confirmed
cancellation, it clears that run's scratch while preserving final evidence.
Failed stop/cancel preserves scratch for recovery. Polling is not a hard quota.

- Explicit source execution by a developer only, during development/production of optimized builds. Nothing is installed or embedded in YMCC. No product IPC, UI/menu/tray action, startup integration, service or autorun exists for this module. The explicitly requested portable ROG field kit adds a manual external launcher only; it is kept outside product payloads and never runs automatically.
- Existing publisher/deployer assemble built Web assets, explicitly selected Native binaries and declared payloads; they do not copy this source `tools/cpu-optimization` directory. No build/package/deploy configuration was changed. This is source inspection, **not installation acceptance** or inspection of a newly built R8 package.
- The scripts never launch, stop, restart, configure or control YMCC, Steam, games or devices. The developer/user owns application state, sleep and hardware. A read-only target query is not permission to change anything. Capture starts/stops only its own explicitly requested WPR recording, not the application. It does not elevate itself.
- Only the selected native `YeManCC.exe` root contributes target CPU counters. Observer discovery requires exactly one same-name native root. Capture supports an explicit PID, so the developer must supply the correct native root; its native image/birth/hash checks remain intact. The counter observer excludes child processes and WebView CPU; the separate short-peak mode uses ETW to measure the observed process tree.

## Explicit interface contract

Use named PowerShell parameters. `ExpectedIdentityPath` and `EvidenceRoot` are mandatory nonempty strings for **both** scripts. Identity JSON must contain the full expected `exeSha256`; there is no historical default. Supply the current candidate's identity explicitly; a historical R7 identity is not acceptance of R8.

`EvidenceRoot` is an existing development evidence directory, preferably an absolute path. `OutputRoot` is optional, resolved to a full path, and must remain lexically within that explicit root. Defaults are computed from the supplied root only:

| Source | Manual interface and unchanged limits | Output |
| --- | --- | --- |
| `Observe-CandidateCpu.ps1` | `-ExpectedIdentityPath <json> -EvidenceRoot <dir> [-OutputRoot <dir>] [-DurationSeconds 360] [-ExpectedImagePath <exe>] [-MinimumBirthUtc <UTC>]`; duration 2–86400 s | Default `<EvidenceRoot>/CandidateCpu/<unique UTC+GUID run>/`; `IDENTITY.json`, `SAMPLES.jsonl`, `SUMMARY.json` |
| `Capture-YmccCpuStacks.ps1` | `-ExpectedIdentityPath <json> -EvidenceRoot <dir> [-OutputRoot <dir>] [-Mode Preflight\|Capture] [-TargetProcessId 0] [-ExpectedBirthFileTime <native birth>] [-ExpectedImagePath <exe>] [-TriggerPercent 0.30] [-MaximumSeconds 360] [-TailSeconds 1] [-WarmupSeconds 0] [-FileMode]`; trigger 0.01–100%, maximum 10–600 s, tail 1–10 s, warmup 0–600 s | Default `<EvidenceRoot>/StackCapture/<unique UTC+GUID run>/` in **both** modes; Preflight writes `WPR-PREFLIGHT.json`. Capture writes identity/start/CPU/capture/stop evidence, optional trigger and saved ETL; failure can leave partial evidence. |
| `analyze-candidate-cpu.mjs` | `--runDirectory <recorded run> --evidenceRoot <existing absolute dir> [--outputDirectory <fresh dir within evidenceRoot>]`; kebab-case aliases `--run-directory`, `--evidence-root`, `--output-directory`, or positional run directory accepted | Default `<evidenceRoot>/<run basename>/`; exclusively creates `ANALYSIS.json` and `ANALYSIS.md`, refuses overwrite. Original lexical and realpath/junction output guard retained with the supplied root. |

Output directories are development workspace boundaries, not an OS sandbox. Do not point them at product/source/configuration directories or link PowerShell outputs through junctions. The analyzer's guard API is now `assertOutputDirectory(outputDirectory, evidenceRoot)`; lossless parsing and analysis APIs are unchanged. Analyzer exit codes: 0 = descriptive analysis (even above CPU target), 2 = raw validation errors, 1 = refused/error. No code means product acceptance. PowerShell 5.1/7 syntax is checked, not live execution revalidated by this consolidation. Node uses only built-in modules; PowerShell uses the original small native query declarations, not a new compiled helper project.

## Measurement facts and caveats

- Observer retains the one-shot CIM discovery, query-limited held process handle, native PID/birth/image/hash binding and final checks. Original 250 ms schedule, monotonic Stopwatch denominator, nearest-1000 ms windows with startup minimum 875 ms, 0.1% comparison and missed-slot accounting are unchanged.
- Machine CPU percent is `100 * delta CPU ms / actual monotonic wall ms / machine logical processors`, not percent of one core. Root and sampler CPU are separate; sampler cost is never subtracted. Counter granularity, startup/final hashing, compiler-child exclusion and observation overhead remain visible. Overlapping windows are not independent spikes; no measured zero proves zero cost.
- Capture retains its original ~250 ms counter reads, five-point windows, trigger/warmup/tail/deadline limits and own-instance stop semantics. Only after successful WPR start does `finally` stop `-instancename YMCC-CPU-<unique run>`; failed start never authorizes foreign stop/cancel. No generic WPR cancellation is added. WPR must already be available; Capture requires an already elevated developer shell.
- `YmccCpu.wprp` is byte-identical and still loaded from `$PSScriptRoot`. Its SampledProfile stacks/ProcessThread/Loader CPU ETW profile is system-wide: ETL may contain other processes even though trigger counters and later target attribution are root-scoped. The requested memory ring is 64 MiB; retention/lost events must be inspected. File mode is time-bounded, not a fixed disk-size cap. ETW kernel/stack-walking and WPR start/stop costs are not covered by the collector's self CPU. ETL alone proves neither source attribution nor improvement; check PID/birth, module/PDB identity and retained frames. This profile does not add context-switch stack capture.
- Offline analysis preserves exact integer tokens and BigInt deltas, UTC birth-age segmentation (<120 s startup), monotonic CPU denominators, original sliding/window/cluster arithmetic, raw identity/liveness/summary validation, and all FAIL/UNKNOWN blockers. Requested duration is not actual stable coverage. Root background visibility, inactive fan/virtual controller and live-now state cannot be inferred. `candidateCpuAcceptance=false` and the inherited `completeR6Acceptance=false` remain unchanged; the latter is a preserved schema field, not a historical source dependency.

## Minimal explicit commands (examples only; not autorun)

These paths exist in this workspace. They reference **historical R7** for reproduction, not the current installed candidate. Before a future manual live operation, independently choose the correct current identity/root and obtain that operation's authorization. No live operation, preflight or capture was run during source consolidation. Preflight is not a pure offline syntax check: it queries the target, WPR status/profile and privileges.

```powershell
# Future manual observer example ONLY; do not use an old identity to accept a new export.
powershell.exe -NoProfile -File 'G:\YeManCC-Work\Mainline\YeManCC-source\YeManCC\tools\cpu-optimization\Observe-CandidateCpu.ps1' -ExpectedIdentityPath 'G:\YeManCC-Work\Testing\YMCC\Evidence\BackgroundIdleOptimization-20261101\ExportR7\CANDIDATE-IDENTITY.json' -EvidenceRoot 'G:\YeManCC-Work\Testing\YMCC\Evidence\BackgroundIdleOptimization-20261101\CpuDeveloperModule' -DurationSeconds 360

# Future explicit preflight example ONLY; Capture is a separate -Mode Capture request.
powershell.exe -NoProfile -File 'G:\YeManCC-Work\Mainline\YeManCC-source\YeManCC\tools\cpu-optimization\Capture-YmccCpuStacks.ps1' -Mode Preflight -ExpectedIdentityPath 'G:\YeManCC-Work\Testing\YMCC\Evidence\BackgroundIdleOptimization-20261101\ExportR7\CANDIDATE-IDENTITY.json' -EvidenceRoot 'G:\YeManCC-Work\Testing\YMCC\Evidence\BackgroundIdleOptimization-20261101\CpuDeveloperModule'

# Offline reproduction; choose a fresh output directory, never overwrite validation evidence.
node 'G:\YeManCC-Work\Mainline\YeManCC-source\YeManCC\tools\cpu-optimization\analyze-candidate-cpu.mjs' --runDirectory 'G:\YeManCC-Work\Testing\YMCC\Evidence\BackgroundIdleOptimization-20261101\RuntimeObservation\CandidateCpu\20261101T233413245Z-0d0461c1' --evidenceRoot 'G:\YeManCC-Work\Testing\YMCC\Evidence\BackgroundIdleOptimization-20261101\CpuDeveloperModule' --outputDirectory 'G:\YeManCC-Work\Testing\YMCC\Evidence\BackgroundIdleOptimization-20261101\CpuDeveloperModule\Manual-R7-fresh'
```

## Provenance and bounded validation

Original evidence remains read-only under `G:/YeManCC-Work/Testing/YMCC/Evidence/BackgroundIdleOptimization-20261101/RuntimeObservation`: `CandidateCpuTools/Observe-CandidateCpu.ps1`, `StackCapture/Capture-YmccCpuStacks.ps1`, `StackCapture/YmccCpu.wprp`, `CandidateCpuAnalysis/analyze-candidate-cpu.mjs`. There is no import/runtime dependency on those paths.

Source pins, exact reversible transformations, unchanged-region SHA256 witnesses, syntax-only receipts, publisher/deployer inspection and one existing R7 offline comparison are recorded only at `G:/YeManCC-Work/Testing/YMCC/Evidence/BackgroundIdleOptimization-20261101/CpuDeveloperModule`. No sampling, WPR/preflight, 480 s run, application lifecycle operation, installation, export, heavy compile or new fixture/default gate is part of this validation. Prior CPU failures and scenario UNKNOWNs are preserved, not promoted to installation or CPU optimization acceptance.

## Bounded compatibility-file observation

`Observe-MonitorRelay.mjs` runs only as an explicitly invoked external development process. Supply absolute `--directory`, `--identity`, `--evidenceRoot` and a new `--outputDirectory`; `--durationSeconds` defaults to15 and is limited to5–60. It watches the four monitor relay files plus `game-target.json`, records directory change notifications and start/end file metadata, then closes automatically. It does not read file contents or call product IPC, change settings, control an app/device or run from product startup. Caller binds the same native PID/birth/path/EXE before and after; this tool only retains that supplied reference. Notifications can coalesce, do not identify a writer PID and are not write/Flush counts or CPU acceptance. Run separately from sensitive numeric sampling and preserve the original evidence.


<!-- SCHEDULING-METHOD-UPGRADE-20261102 -->
## CPU scheduling attribution (2026-11-02)

Use the canonical external capture with `-ProfileMode Scheduling` to select `YmccCpuScheduling.wprp`. The default `Samples` mode remains available. Both modes preserve held-handle PID/birth/path/EXE checks and only stop the owned WPR instance. Scheduling adds CSwitch/DPC/Interrupt events and keeps SampledProfile execution stacks; it does not walk a stack for each context switch. Source remains development-only with no product UI, IPC, startup or shipping entry.

Run a short bounded Memory capture first. Scheduling requests a 256 MiB system ring; Samples remains 64 MiB. Neither has a guaranteed history duration: inspect actual per-CPU switch coverage and event loss before accepting a peak interval. Keep the existing one-second tail for brief CPU peaks; increasing it can overwrite the triggering window. Use a bounded File recording if actual retention is insufficient. Whole-system tracing changes workload; diagnostic captures are not idle-CPU acceptance runs.

The offline PreciseCpu analyzer selects the exact last-five-counter-row window, ranks whole-machine processes and target threads by scheduled runtime, and retains interrupt-adjusted estimates separately. Missing CSwitch edges, PID/TID ambiguity, unknown ownership, time inconsistencies and reported loss must remain visible. Sample counts locate execution paths and are not CPU duration or function call counts. Exact source/PDB identity is still required for code attribution.

The offline interface also accepts an explicit saved row:

`PreciseCpu <captureRoot> <freshOutputRoot> --target-pid PID --warmup-seconds 180 --sample 905`.
Without `--sample`, the existing actual-trigger/maximum-counter selection is unchanged.
With it, the analyzer uses exactly that row and sample-minus-four, checks all five
row identities and clocks, and requires the whole explicit window to start after
the requested warmup. Missing/bad rows never fall back to another window. An
explicit result is labelled `explicit saved sample (not runtime trigger)`, even
when the original recording has a different runtime trigger. Input recordings
remain read-only; output must be fresh.

This can inspect a window suggested by saved process-cycle counters as well as
the highest CPU-time-counter window. Cycles are an additional selection signal,
not CPU milliseconds or percent; scheduling coverage, raw/converted sample
agreement and matching EXE/PDB/source must be verified for the selected window.
`--self-test-saved-sample` runs only the 11 saved-row selection checks in a fresh
retained input namespace per command invocation. Original `--self-test` and
`--self-test-liveness` selections remain separate. None is a default product gate.


Official Microsoft CPU Analysis and SystemProvider pages were retrieved and archived in the MethodUpgrade-20261102 evidence directory, including CPU Usage(Precise) details. Existing sampled-only traces cannot gain missing scheduling events by changing the parser.

## Short CPU peaks in the YMCC process tree

Use this mode for a bounded diagnostic reproduction. It uses the existing Scheduling file profile, with sampled stacks and context-switch events, and does not wait for a host-only CPU threshold. No CPU polling loop runs while recording. The default observation is 20 seconds, with an explicit range of 10-60 seconds. Start from an administrator PowerShell with no active WPR session:

```powershell
./Capture-YmccCpuStacks.ps1 -Mode Capture -PeakSweep -MaximumSeconds 20 `
  -TargetProcessId <pid> -ExpectedIdentityPath <json-with-exeSha256> -EvidenceRoot <existing-evidence-directory>
```

To qualify a game scene, also pass `-ExpectedForegroundProcessId` and
`-ExpectedForegroundBirthFileTime` and keep the window at 30 seconds or
less. This holds the expected game instance and checks foreground about
every 250 ms, without polling host CPU. A mismatch cancels only the owned
recording. The comparison requires the same game PID and birth in all
qualified inputs and rejects sample gaps above 600 ms. This checks sampled
foreground only; it cannot exclude short switches between observations.

With the .NET 10 SDK, analyze the returned capture directory, using a fresh output path:

```powershell
dotnet run -c Release --project ./PreciseCpu -- --peak-sweep <capture-directory> <fresh-output-directory>
```

Append `--include-1s` as the last argument to also search independent 1000 ms windows and report the corresponding host bounds. As with shorter durations, a ranked peak requires continuous coverage and positive scheduled time. Missing peaks do not imply zero load. This option does not change trace collection or the 25 ms focus burst rule.

`PEAKS.json` ranks host, WebView and observed process-tree residency separately over sliding 10, 25, 100 and 250 ms windows. Each duration searches the entire verified interval: the 10 ms peak need not fall inside a wider peak. It keeps up to three non-overlapping peaks per scope and duration, with roles, threads and same-window sampled stacks. Scheduled milliseconds include possible interrupts. `percentOfOneLogicalCpu` may exceed 100 when work runs in parallel; `percentOfAllLogicalCpus` has a separate denominator. Module offsets and PDB identity provide a lookup key for later symbol resolution. Samples without a matching running thread instance are counted separately, and sample weights are never used to rank windows.

For a producer such as HWiNFO that can restart outside the YMCC tree, append `--focus <verified-process-receipt.json>`. Use one receipt per trace: `pid`, `birthFileTime`, `imagePath`, `beforeUtc`, `afterUtc`, and `sameInstance` must describe the verified process spanning the recording window. The focus report keeps the best covered 25 ms window in each burst (at least 15 scheduled CPU-ms, 1 ms scan step, candidates merged within 250 ms), with that process's threads and matched stacks. Compare its cadence and CPU time independently of ancestry. A subthreshold or uncovered cycle can be absent, so a long gap alone does not establish a cadence change.

Append `--focus-all-stacks` after the receipt to write `FOCUS-STACKS.json` without changing `PEAKS.json`. Use its whole-interval stack weights to check whether a sampled call path moved out of the burst windows. Match module path, image size and nonzero checksum before comparing RVAs; the logged PE build stamp is not proof of a build date. `bestCovered25ms` measures the exact best covered positive window even below the burst threshold. A null window supplies no positive estimate; it does not prove absence of CPU work in an uncovered interval.

The parser refuses lost events, missing scheduling data and inconsistent root identity. It excludes windows that intersect a scheduling gap or unbound running owner, and reports an incomplete capture even when some peak windows are usable. Pre-existing child ownership comes from ETW rundown; detached services and unrelated WebViews are outside this tree. The capture does not prove why a task fired and is not a product CPU acceptance test. ETL may include machine-wide activity; retain it as local diagnostic evidence. The analysis removes its temporary index and retains the original trace unchanged.

### Evidence cycle

1. Capture two or more bounded windows for one named scene. Record the version, scene, child roles and the question each capture is intended to answer.
2. Run `Compare-YmccCpuPeaks.ps1 -PeakReport @(<PEAKS-A.json>, <PEAKS-B.json>) -OutputPath <fresh-replay.json>`. It verifies independent traces, the same installed instance and collector profile, and highlights repeated owners without treating them as a common cause. Compare tree membership before comparing total CPU.
3. Locate a repeated operation and its trigger with matching symbols and a controlled reproduction. If evidence is missing, name the missing field and add only that observation (for example an event when entering a fallback, rather than a periodic log); verify the observer on a positive and a negative control. If no next observation can distinguish the possibilities, stop that branch.
4. Change behavior only after the trigger and work are bound. Re-run the same scene with a matched control, include correctness checks, and report any unmeasured paths. Preserve original traces, loss/coverage, build identity and outcomes. Clean up only the temporary files owned by the round.

For a **final** comparison of throwaway experiments, capture the arms under a
dedicated `-OutputRoot` and pass that same directory as
`-DisposableCaptureRoot` to `Compare-YmccCpuPeaks.ps1`. Use it only after any
stack, navigation or resource joins that still need the raw ETLs. The default
preserves every ETL. Disposable mode requires complete scheduler coverage and
successful, identity-matched captures; it writes and reads back the comparison
JSON with the intended paths, SHA-256 digests and lengths before deleting only
the compared `YMCC-CPU.etl` files. Reports and other files stay in place. Use a
private directory without concurrent writers. Windows can refuse an individual
delete (for example, if the file is locked); the command then fails, retaining
the comparison and any not-yet-deleted files. The plan in the comparison is
not a deletion receipt; a successful command reports the count and bytes on
stdout. The comparison cannot be rerun from its reports alone after disposal.

Run `Test-CompareYmccCpuPeakDisposal.ps1 -ScratchRoot <existing-directory>` for
small synthetic retention and cleanup checks. It removes its own fixture files.

### Startup factory markers

Decode a saved ETL from an opt-in WebView startup factory diagnostic build:

```powershell
dotnet run -c Release --project ./PreciseCpu -- --startup-factory <etl> <root-pid> <birth-filetime>
```

The decoder binds the marker provider to the exact root PID and birth FILETIME,
and prints JSON with the ETL hash, raw QPC, request IDs and stage annotations.
It creates no ETLX or output directory. An accepted SDK return is not a
successful callback; a missing stage stays missing. Join this output to a
separate scheduler replay from the same ETL before attributing a CPU peak.

`Read-StartupSchedule.ps1` replays a five-second wide-startup ETL in memory
with matching `-Anchors`, the pinned `Replay.cs` and `FreshCapture.inc` in
`-ReplaySourceRoot`, the .NET 10 `-FrameworkReferenceDirectory`, and the
TraceEvent 3.2.3 `-TraceEventDirectory`. Alternatively, start a fresh `pwsh`
and use `-TraceEventPackage <3.2.8.nupkg> -ReplayScratchDirectory <existing G: scratch>`
instead of `-TraceEventDirectory`. This path checks the pinned package SHA-256,
extracts only four reference DLLs, and removes its private directory before
emitting the report, including cleanup on decode failures. The local package is
`microsoft.diagnostics.tracing.traceevent.3.2.8.nupkg` in
`TraceEventValidation-e0dfff3e9dc34960a02a40b3ba74197c` beneath the peak evidence root.
The reader does not need the old replay build template and writes its report to
stdout. Pass the schedule report, factory
decode and original launch JSON to `Join-StartupFactoryTimeline.mjs` in that
order. The join rejects different ETL identities, unmatched root births and
inconsistent window bounds. A timing overlap is not CPU causation.

For a factory-enabled field capture, add `-FactoryBuildReceipt <RESULT.json>`
to the schedule command and pass the capture's `RUNTIME.etl` and adjacent
`ANCHORS.json`. The reader requires adjacent `FACTORY-LAUNCH.json`, checks the
ETL and build receipt hashes, and checks the startup anchor against the
launch identity before opening any decoder. The known calibration fixture
uses `-FactoryCalibration` instead and requires adjacent `LAUNCH.json` and
the calibration recording `RESULT.json`. Those modes print the joined
diagnostic JSON to stdout, including the selected stack phase if requested.
They create no build, replay, or ETLX files. A factory-enabled trace is still
required; the joined report does not replace the separate page-role replay.

Add `-RendererBirthPeaks` to the schedule reader to search separately before,
across, and after the first identified renderer birth. It requires one fresh
direct WebView2 browser and binds the renderer to that browser generation.
The join annotates these additional windows without changing the global maxima.
Renderer birth is a process boundary, not page commit or first paint.
Each non-null segmented schedule window includes per-process ticks keyed by
PID, birth QPC and process key. Their sum must equal the exact peak integral.
The schedule output also includes per-thread ticks, reconciled to each process;
ticks without a verified thread birth are counted separately.
The segmented join carries the matching main browser and renderer identities
and preserves this breakdown. If a segment contains the global maximum, its
window and each process's ticks must match the independent global breakdown.
The default join without segmented replay remains unchanged.

Add `-SystemPeakContext` with `-RendererBirthPeaks` to account for logical
CPU capacity at the existing global and segmented tree peaks. It splits
capacity into verified YMCC tree, other scheduled non-idle work, scheduled
idle, discontinuities, and unknown PID. It also reports the maximum count
of simultaneously observed busy logical CPUs and wall-clock ticks with all
logical CPUs observed busy. This neither changes the winning windows nor
identifies the game inside the other-work bucket. It is not a measure of
ready-queue delay, per-core contention, interrupts, or rendered frames.

Add `-ExactStackPhase global`, or use `-RendererBirthPeaks` with
`-ExactStackPhase before`, `crossing`, or `after`, to replay exact CPU stacks
for the selected three windows. This binds samples, stack frames, thread
births and loaded images to the same ETL via the pinned `Read-PeakSignals.cs`.
The selected windows and stack report stay in memory; this mode prints the
stack report instead of the scheduler JSON. A capture with no exact stacks
in the requested windows is refused. Counts are samples, not CPU time, and
missing image bindings do not identify a module.

Pass the segmented schedule JSON to the factory join and append
`--stacks <stack-report.json>` to add `browserStackTiming`. It checks the
recording, window bounds and CPU ticks, then counts exact samples on verified
peak thread generations during observed SDK call and accepted-to-callback
intervals. Overlapping intervals may count the same sample; these are not
exclusive CPU totals. In the SDK calibration trace, all 19/37/88 browser
samples in the three pre-birth windows matched scheduled threads and fell
between acceptance and callback for controller request 2. This result applies
only to the calibration trace, not to either RDR2 recording.

With the same stack input, `treeStackTiming` shows every contributing
process generation, its independently scheduled ticks, and exact samples
matched to a peak thread and SDK interval. Samples without a scheduled
process are reported separately. The desktop calibration reproduced the
browser counts at all 12 global and segmented peaks. Before renderer birth,
the three peak widths had 42/96/179 exact tree samples, of which 23/59/91
belonged to other processes and matched a thread during an observed SDK
interval. The scheduled ticks are for the entire peak window, not an
estimate of CPU within those SDK intervals.

Add `-FactoryScheduledCpu -RendererBirthPeaks` in field or calibration mode
to integrate scheduling ticks at the SDK boundaries independently of stacks.
`scheduledFactoryTiming` reports each peak's per-request overlap and the
union of observed SDK call and accepted-to-callback intervals; the union
never counts a tick twice. It excludes work after the observed intervals,
does not infer causal ownership, and does not export raw scheduling slices.
In the calibration trace, the global 100 ms window contained 489.5594 CPU-ms,
with 262.9204 inside the interval union and 226.6390 outside it. The pre-birth
100 ms peak was entirely inside the observed interval union (338.2947 CPU-ms).
These are diagnostic timing results from the calibration trace only.

`native/webview_process_efficiency.h` now reuses the `Environment8` interface
already obtained by `attachWebViewEfficiency` for its initial process scan;
the old path queried the same interface a second time. The notification path
still receives the sender and performs the same inventory scan. The bounded
`Test-WebViewEfficiencyAttach.cpp` fixture covers successful attach and
notification, unsupported `Environment8`, and registration failure; all four
cases passed on December 6, 2026. This removes one COM interface query per
environment attach and does not claim a WebView2 CPU-peak reduction.

Main composition-controller preflight also reuses the `Environment3`
interface already queried by its caller. The generic preflight still queries
the interface when one was not supplied, and the windowed fallback decisions
are unchanged. The composition host header passed MSVC `/W4 /WX /Zs`; this
removes one host COM query on that path, not a browser factory request. The
full native build, actual controller attach, and whole-tree peak remain untested.
`Test-WebViewCompositionPreflight.cpp` exercises the product preflight with a
counted COM stub and an injected device failure. It covers the reused and
generic paths, missing `Environment3`, invalid window style, and reference
release on failure. The fixture passed MSVC `/W4 /WX /Zs`; its link and
execution were not run. To run it, compile in an owned scratch directory
with the native and WebView2 header directories on the include path and link
`user32.lib` using the x64 MSVC toolchain. It does not launch YMCC or WebView2.

The composition completion callback also hands its already queried base
controller to `CompositionHost::attach`. The host takes its own reference;
callers without a controller still use the original query. No factory request,
visual commit, cursor registration, or Close path is removed. The callback
source binding passed, and the existing preflight fixture linked and ran under
MSVC `/W4 /WX /O2` with `user32.lib` and `ole32.lib`. That fixture exercises
preflight rather than a real composition attach. This removes one redundant
COM query on the main composition path; no installed or browser CPU benefit
has been measured.

The SDK join also emits `observedFactoryOverlaps` on each peak. It clips
intersections of distinct requests to the peak and identifies overlap inside
the same role, generation and API family separately from cross-role or
cross-generation overlap. It includes an observed SDK call even when that
call is rejected; asynchronous waiting needs both a successful return and
an observed later callback. A missing endpoint is not stretched to the end
of the peak. Pair durations can intersect each other: do not sum them as a
union, CPU cost, or proof of redundant requests. Run
`node tools/cpu-optimization/Test-StartupFactoryPeakOverlap.mjs` for the
modeled boundaries. The retained `StartupFactoryCalibration-b010bd1e9e04`
global peaks had no observed pairwise overlap at any width. Removing the new
field reproduced the prior joined calibration report exactly. This does not
establish what overlaps in an RDR2 startup.

`Test-WebViewStartupRuntimeReuse.mjs <existing-scratch-directory>` compiles
the native version logger with counted SDK test ports and checks its startup
caller wiring in source. It checks successful reuse, empty-result retry and
fallback logging. The test removes its own compiler outputs on exit and
does not start YMCC or measure startup CPU.

Startup now distinguishes a GPU-state read that did not query the runtime
from one that queried it and received an empty version. The latter avoids an
immediate second version lookup before the first environment request. A
successful callback with no startup version can still query again, and the
software fallback callback is unchanged. The eight-case native fixture covers
the extracted startup probe, persisted mode and version logger, including a
successful callback retry after an empty result. This removes one lookup on
that branch, not on the normal successful startup path; no peak or product
launch was measured. The fixture removed its build cache on exit.

Add `--measure-loader` to link the product's static WebView2 loader and compare
one versus two version lookups per batch in alternating pairs of standalone
processes. On the retained 2026-12-06 run (runtime `152.0.4191.66`, 12 pairs,
256 batches per process), median one/two ratios were 0.5016 for thread cycles and
0.5020 for elapsed time; both won 12/12 pairs. The mean elapsed difference was
11.91 ms per 256 batches, about 47 microseconds per omitted lookup in this
loop. This establishes the cost of repeated lookup only, with no browser
environment, product launch or cold-start estimate. It does not explain the
early whole-tree peaks or qualify the startup change as a peak reduction.

#### Startup peak checkpoint (2026-12-06)

In the retained RDR2 trace `StartupTrace-1e0b7274997c`, the dynamic-tree
maxima are 102.3195 CPU-ms over 10 ms after renderer birth, 191.1685 CPU-ms
over 25 ms before it, and 535.1184 CPU-ms over 100 ms crossing it. All nine
segmented windows match the retained role replay. The separate SDK calibration
trace `StartupFactoryCalibration-b010bd1e9e04` passed the segmented join without
changing its previous global output. Do not attribute the RDR2 peaks using
markers or stacks from a different run.

On the second retained RDR2 trace `StartupTrace-be2b1cafa0d0`, the 100 ms
global peak is 575.4367 CPU-ms after birth, including 534.0495 CPU-ms from
two PowerShell children. Its separate 100 ms crossing peak is 524.9789
CPU-ms, led by the main browser (257.2561 CPU-ms). The first RDR2 trace's
crossing peak is also led by the main browser (225.5712 of 535.1184 CPU-ms).
Both traces' 25 ms global peaks are before renderer birth and led by the
main browser. Removing a late helper would not address these earlier windows;
measure both peak families instead of treating the late peak as the only gate.

`Read-StartupSchedule.ps1 -RendererBirthPeaks -WithoutPowerShellProjection`
removes recorded CPU slices of owned PowerShell process generations only and
re-searches the whole five seconds. It reports excluded PID, birth and process
key, and reconciles the original window before reporting the projected one.
Both historical RDR2 traces replayed without event loss:

| Trace | 10 ms original to projected | 25 ms original to projected | 100 ms original to projected |
| --- | ---: | ---: | ---: |
| `1e0b7274997c` | 102.3195 to 92.3215 | 191.1685 to 191.1685 | 535.1184 to 535.1184 |
| `be2b1cafa0d0` | 93.0288 to 93.0288 | 204.8006 to 204.8006 | 575.4367 to 524.9789 |

Values are scheduled CPU-ms. In the second trace the old 100 ms window
retains just 41.3872 CPU-ms after subtraction; the global maximum instead
moves to the earlier window crossing renderer birth. In the first trace the
100 ms maximum already crosses renderer birth and is unchanged. This assumes
the rest of the recorded schedule is fixed. It excludes only the named
processes, not all downstream work, and makes no claim about what a real
candidate would schedule. The original report fields matched in the `1e0`
control after removing both opt-in fields. No new ETL was recorded.

The projection also reports exact process-generation parts at its own winning
windows. Each part is integrated from the retained schedule and must reconcile
to the projected peak. Do not borrow parts from the raw segmented windows:
the 10 ms projected winner on `1e0b7274997c` did not match the raw after-birth
winner. The other five projected windows had identical raw segment parts.

| Trace | Window | Tree CPU-ms | YMCC host | Main browser | Other WebView2 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `1e0b7274997c` | 25 ms | 191.1685 | 6.9462 | 111.1537 | 73.0686 |
| `1e0b7274997c` | 100 ms | 535.1184 | 16.1526 | 225.5712 | 293.3946 |
| `be2b1cafa0d0` | 25 ms | 204.8006 | 10.0119 | 119.3783 | 75.4104 |
| `be2b1cafa0d0` | 100 ms | 524.9789 | 18.9193 | 257.2561 | 248.8035 |

These two historical replays reported no event loss. The host accounted for
only 3.0-4.9% of the listed peak windows. A host-only change such as removing a
mouse image read cannot remove the WebView2 ticks under a fixed schedule.
This is not a bound on indirect changes that alter browser scheduling, a
mouse CPU measurement, or a current installed-build A/B result.

Each projected part now includes its command-line WebView2 role and utility
subtype, and splits its scheduled ticks at the first renderer birth. Both
captures retained the same six winning windows and reconciled all parts. The
100 ms crossing windows split into 242.3375 / 292.7809 CPU-ms before and at
or after birth in `1e0b7274997c`, and 353.2056 / 171.7733 CPU-ms in
`be2b1cafa0d0`.

| Scheduled role | `1e0b7274997c` crossing 100 ms | `be2b1cafa0d0` crossing 100 ms |
| --- | ---: | ---: |
| Main browser | 225.5712 | 257.2561 |
| GPU | 98.7138 | 82.9885 |
| Network service | 63.8939 | 79.8594 |
| Storage service | 42.7953 | 43.1694 |
| Renderer | 87.8784 | 42.5557 |

Values are CPU-ms. The two 25 ms winners have no renderer ticks, and the
renderer accounts for 16.4% and 8.1% of the corresponding 100 ms windows.
That puts main-browser, GPU and utility initialization ahead of page work
for investigating these specific startup peaks. Scheduled process roles are
not an attribution to an SDK request, network operation, or product change.

Same-window stack replay for the `be2b1cafa0d0` crossing 100 ms winner
matched the same ETL, QPC bounds and 5,249,789 tree ticks. GPU PID 77172
had 45 exact stacks on five threads; 15 included a contained Edge symbol
and 26 leaves were unbound. Eight stacks included
`gpu::GpuInit::InitializeAndStartSandbox`, four included
`gpu::CollectDriverInfoD3D`, and three included `viz::Display::DrawAndSwap`.
The samples show both graphics discovery/initialization and drawing.

Network service PID 79432 had 41 exact stacks on five threads; 14 included
a contained Edge symbol and 24 leaves were unbound. Seven included
`net::NetworkChangeNotifierWin::NetworkChangeNotifierWin` and eight included
Mojo frames. No contained Edge frames matched the selected URL loader,
HTTP transaction, DNS or TLS paths. This does not exclude request work in
unbound or unsampled execution. Three sampled leaves bound to
`RTSSHooks64.dll`; this is a reason to record or hold overlay state constant
in a future A/A or A/B, not proof of its CPU share or effect. These overlapping
sample counts neither apportion the scheduled ticks nor identify a removable
host action. No new ETL or symbol cache was produced.

The same global 25 ms windows on the 32-logical-CPU machine contain
191.1685 / 204.8006 tree CPU-ms, 110.4234 / 129.1921 other busy CPU-ms,
and 498.4081 / 466.0073 scheduled idle CPU-ms, respectively. Neither has
unknown or discontinuity ticks. At peak concurrency the first observes
32 busy logical CPUs for about 0.01 ms total; the second reaches only 31.
Neither window indicates sustained machine-wide CPU saturation. The original
global and segmented replay results match exactly with and without system
context in both traces. This does not establish a current game baseline or
rule out contention on particular cores.
Both RDR2 replays and the SDK calibration preserved their prior base results,
and matching global and segmented windows agreed down to per-process ticks.
In the two RDR2 runs, the pre-birth 25 ms global peak had 33 and 37 browser
threads contributing 111.1537 and 119.3783 CPU-ms, respectively. The largest
single-thread shares were 23.2788 and 21.4740 CPU-ms. The crossing 100 ms
windows likewise had 37 and 49 contributing browser threads. All 18 segmented
windows reconciled with zero unbound thread ticks; those matching global
windows had identical per-thread accounting. Prioritize identifying the
operation behind the parallel work, not optimizing one hot thread in isolation.

A fresh replay of the same ETLs also checks the competing late 25 ms windows:

| Historical game trace | Global 25 ms, before renderer birth | Strongest 25 ms after birth | Gap |
| --- | ---: | ---: | ---: |
| `1e0b7274997c` | 191.1685 | 185.6862 | 5.4823 |
| `be2b1cafa0d0` | 204.8006 | 187.0204 | 17.7802 |

Values are scheduled CPU-ms, not wall time. The first late window starts
1134.9763 ms after birth and is led by the browser (84.9627 CPU-ms); the
second starts 2955.6604 ms after birth and is led by the Trainer helper
(114.7066 CPU-ms). When only the earlier work changes and later scheduling
stays fixed, these late maxima bound how far the global 25 ms peak can fall.
They are not a prediction of an actual candidate's scheduling. Keep both
late and early windows in the full five-second comparison; these historical
recordings use different profiles and are not an A/B pair.

Two live process-counter checks on installed 0.0.45 (PID 11032, birth
FILETIME 134410109142202854) did not reproduce the game startup peak.
The first, 15.24 s, recorded 93.75 CPU-ms in this process, at most
15.625 CPU-ms in a roughly one-second bucket, but did not obtain usable
thread counters. The second, 12.16 s, used read-only thread handles and
bound 32 threads by owner and birth with no read failures. Neither the
process nor its matched thread counters advanced in that second window.
Do not combine the two windows or infer no work below counter resolution.
Neither check measures descendants, short scheduling peaks, or a candidate.

With Tale of Wuxia running, a later 12.642 s counter-only observation held
read/synchronize handles for 13 members of the installed YMCC tree plus
the game. The two observed tree boundaries agreed by PID and birth; short-lived
children between those boundaries are not covered. Known YMCC tree members
advanced by 1687.500 CPU-ms: 1000.000 in YeManCC (11032), 609.375 in Joyxoff
(40620), and 78.125 across WebView2. The largest of 48 nonoverlapping
approximately 250 ms buckets was 62.500 tree CPU-ms in 263.911 ms wall time;
the separate game process advanced by 109.375 CPU-ms in that bucket.

A separate 12.019 s held-thread observation of YeManCC and Joyxoff covered
46 live threads without a handle or terminal read failure. YeManCC thread
22512 (birth FILETIME 134410109142202876) advanced by 781.250 CPU-ms, including
671.875 kernel CPU-ms. A subsequent read-only window ownership check identified
22512 as an owner of the YMCC top-level windows. That check did not find the
game in the foreground; neither CPU interval tracked foreground transitions.
The leading Joyxoff thread was 28196 at 390.625 CPU-ms. Do not add these thread
values to the separate process-counter interval or assign a call path from
kernel/user counters. The live follow-up is an on-window-thread stack sample
with a verified foreground interval; this does not replace the five-second
startup measurement. No input/backend settings were changed and no trace or
replay cache was written for these observations.

### YMCC mouse backend follow-up (2026-12-06)

After the user switched to YMCC mouse (`on`; Joyxoff no longer observed),
a 12.662 s held-thread read on the same installed YeManCC PID 11032 / birth
134410109142202854 matched 39 threads with zero handle/read failures. The
matched threads used 781.250 CPU-ms. The same top-level window owner, TID
22512 / birth 134410109142202876, used 703.125 CPU-ms (515.625 kernel,
187.500 user), about 90% of matched CPU time and 5.55% of one logical CPU.
The next thread used 78.125 CPU-ms. All 48 approximately 250 ms foreground
samples matched ChatGPT PID 19352 / HWND 1115410; transitions between samples
are not covered. Tale of Wuxia was running but was not observed in the
foreground in this interval. This is not a paired backend comparison or an
instantaneous peak measurement. An earlier attempt with managed thread
properties yielded no usable counters and was not included.

Current source: `desktopMouseObserveIdentity` returns cached successful
identity for matching epoch, boundary, HWND, PID, backend and mode. Cold and
eligible retry reads dispatch through `g_mouseFocusReads`; those calls, not
ordinary input frames, run `ForegroundObserver::observe` and can reach
`OpenProcess` / `QueryFullProcessImageNameW`. Auto has additional retry
rules; no installed call rate was measured. Separately, explicit `mouseMode.get`
and some state/apply readbacks can enumerate Joyxoff even with YMCC selected;
that is not foreground EXE classification, and its installed rate is unknown.
Neither the per-thread counters nor `mouse-mode-context` receipts attribute
CPU to either query. Next: bounded elevated CPU-stack capture, first in a
stable non-YMCC foreground and then with the game visibly foreground; bind
TID 22512 and check sampled execution before changing query cadence or input
policy. This non-elevated pass left WPR idle, did not change settings, and
kept no trace, binary, or test fixture.

**Installed v0.0.46 scheduling follow-up (2026-12-07).** One elevated
10.007 s capture matched 42 GameViewer foreground observations. YMCC was
in manual `on` / `ymcc` mouse mode; this was neither CK3 nor Auto, and
no A/B was run. Replay reported zero lost events but 31.8369 CPU-ms
unbound (`PARTIAL_INTERVAL_OBSERVED_PEAKS_ONLY`). Observed host peak
lower bounds at 10 / 25 / 100 / 250 ms were 3.6754 / 3.8996 / 7.1081 /
14.4486 CPU-ms. TID 53588 led the short windows; TID 44904 led the longer
ones and owned the main and Raw Input sink windows in post-replay
readback. That is not in-window stack attribution. The installed EXE
had no matching private symbols, so these data do not attribute CPU to
foreground EXE queries or mouse callbacks. The 112,721,920-byte ETL and
replay scratch were removed; the compact receipt is
`G:\YeManCC-Work\Testing\YMCC\Evidence\YmccPeakIndex-20261201\V46ManualScheduling-566ddbf8.json`.

**Installed v0.0.46 manual role counters (2026-12-07).** A separate
12.010 s observation bound the main process, its same-image Decky
binding worker, and its recovery child by held identities. Across 48
process-counter intervals (~231–265 ms), the main process accumulated
234.375 CPU-ms / 1,228,605,030 cycles; the worker and recovery child
showed 297,560 and 728,850 cycles respectively (both below the CPU-time
counter resolution in this window). This was manual `on` / `ymcc`,
non-CK3, and foreground observations were mixed. It narrows the observed
work to the host among these three processes in this scene only; it is
not stack attribution, scheduler-peak evidence, or a candidate result.
No ETL was created. Compact receipt:
`G:\YeManCC-Work\Testing\YMCC\Evidence\YmccPeakIndex-20261201\V46ManualRoleCounters-5201339f.json`.

A later scheduling attempt on that live host was canceled on a foreground
PID change. It yielded no ETL or peak report; WPR returned idle. Keep the
known-foreground gate rather than interpreting a mixed window as stable.

**Installed v0.0.46 CK3 foreground, manual On.** Restoring the verified
Steam-started CK3 window in the capture process qualified a 10-second
manual `on`/`ymcc` sweep with 42 matching foreground samples. The in-game
scene was not independently verified. Replay lost zero events but left
98.9581 CPU-ms unbound; report coverage is partial. Host peak bounds at
10/25/100/250 ms were 10.5963/18.7593/36.3926/52.3978 CPU-ms, with equal
reported lower and upper limits at those widths. This does not establish
an Auto baseline, EXE-query attribution, or a comparison across scenes.
The 148,373,504-byte ETL and replay scratch were removed. Compact record:
`G:\YeManCC-Work\Testing\YMCC\Evidence\YmccPeakIndex-20261201\V46-CK3Manual-e52b35ab.json`.


The mouse foreground image query and the JoyXoff exact-path check no
longer pre-clear their 64 KiB path buffers. Both consume only the character
range returned after a successful Win32 query. Capacity, query count,
failure handling, session/liveness guards and path matching are unchanged.
The existing MSVC `/O2` process fixture passed 901 isolated-Win32 checks
and 14 queued-foreground checks. Its stable synthetic foreground still made
one image query across 120 observations. Temporary build outputs were
removed. This was not an installed mouse benchmark or a peak acceptance.

The frontend has no periodic `mouseMode.get` call at these source sites:
App startup synchronizes once, settings loads on entry/refresh, and boot
modes read for their transactions. The native status reply still returns
`joyxoffOn` independently of the selected backend. Do not skip that fresh
query or collapse provider transition readbacks based on backend selection
alone; their observed execution cost is still unknown.

`Measure-YmccThreadBuckets.ps1 -TargetProcessId 11032 -Seconds 9` is a
PowerShell 7, stdout-only follow-up for a live host. It holds read/synchronize
thread handles, separates short counter buckets from their foreground boundary
samples, and excludes buckets missing held-thread reads from the peak ranking.
It does not count newly created threads or descendants. Counter granularity
and sequential reads mean these are not exact ETW scheduling windows.

The report includes `qpcAnchor`, `qpcFrequency`, and four QPC bounds per
reported bucket: `previousReadBeginQpc`, `previousReadEndQpc`,
`currentReadBeginQpc`, and `currentReadEndQpc`. These are decimal strings.
Use the outer interval from the previous read's beginning to the current
read's end to check possible overlap with same-machine, same-boot native
spans at the same frequency. Require matching process and thread births
for thread attribution. Overlap alone does not identify the executed work;
the four marks bracket a sequential read batch, not scheduling events.

`node tools/cpu-optimization/Join-YmccThreadPeakSpans.mjs <cycle-report.json> <lifecycle.jsonl> [...]`
compares the reported leading threads with `ipc-worker-peak-span` and
`private-inventory-fallback` rows, matching PID, process birth, TID, thread
birth and QPC frequency. Use `-` in place of the cycle report path to pipe
the sampler's `-IncludeCycles` JSON directly, with no intermediate file.
Supply only same-machine, same-boot inputs; the
tool cannot independently verify that provenance. It writes to stdout only,
separates outer-bound overlap from overlap between the two read batches,
and leaves the cause unknown when no span matches or several spans overlap.

In an initial 8.050 s check of the same host, 38 threads yielded 73 buckets
and 875.000 matched CPU-ms. Both top buckets were 46.875 CPU-ms entirely in
TID 22512. One lasted 108.067 ms with QQ sampled at both ends; the other
lasted 108.357 ms and straddled the sampled QQ-to-Explorer focus change.
The final collector passed its wrong-image rejection control and a separate
9.057 s live run: 38 held threads, 82 complete buckets, zero admission or
read failures, and 562.500 matched CPU-ms. Every reported foreground bucket
ended at Edge PID 8840 / HWND 9045974; the 108.132 ms top bucket had the same
foreground at both ends and 46.875 CPU-ms (31.250 in TID 22512 and 15.625 in
TID 16656, both kernel). These are independent observations, not an A/B.
Neither run sampled Tale of Wuxia in the foreground or identified the caller
of an EXE query. Treat the recurring window-thread peak as the stack-capture
target, not as grounds to change query frequency. No ETL or experiment cache
was produced by either run.

A follow-up bracketed a 12.094 s counter run with reads of the installed
native lifecycle log extent. The same host had 38 held threads, 110 complete
buckets, zero read/admission failures, and 765.625 matched CPU-ms. All 110
reported foreground samples were QQ PID 11116 / HWND 68224. In one top
bucket (107.633 ms) all 31.250 CPU-ms were user time in TID 22512. The
lifecycle log gained zero bytes during the wider 12.397 s bracket, so no
newly written mouse-context receipt is needed for this observed peak.
This does not exclude an unlogged API call or a delayed/flushed publication.

Separately, the bounded lifecycle tail (last 1,800 lines; YMCC backend,
manual On, after the backend switch) showed 740 `backend_started` receipts
with `backendReadbackFresh=false`, plus three fresh starts and three fresh
stops. The trailing sequence 2822-2841 all reused the same backend readback
timestamp while foreground PID changed. The policy's `retain` branch can
publish this old reason without calling `apply`; an explicit `mouseMode.get`
can also read the provider outside those publication counts. Neither count
is a rate of EXE resolution or process inventory calls. The newest available
`input-capture-ui-cost` row belonged to an older writer (PID 114288, birth
134404872564049766); it was not joined. No controller configuration was
changed to collect the bracket, and it left no ETL or cache.

For a short game-foreground capture on the pinned installed instance, run
the following in an elevated PowerShell, then switch to Tale of Wuxia when
prompted. Refresh both process identities if either process has restarted.
The receipt pins the installed disk image only, not private symbols.

```powershell
$root = 'G:\YeManCC-Work\Testing\YMCC\Evidence'
& 'G:\YeManCC-Work\Mainline\YeManCC-source\YeManCC\tools\cpu-optimization\Capture-YmccCpuStacks.ps1' `
  -Mode Capture -FullDuration -MaximumSeconds 10 -TargetProcessId 11032 `
  -ExpectedBirthFileTime '134410109142202854' `
  -ExpectedIdentityPath (Join-Path $root 'CPU-MouseFocus-Installed-20261207.json') `
  -EvidenceRoot $root -ExpectedForegroundProcessId 44312 `
  -ExpectedForegroundBirthFileTime '134410398330882629'
```

This optional mode holds the expected game process by PID and birth, waits
up to 15 seconds for its foreground sample before WPR starts, and checks
foreground during recording and at the end. A mismatch after start cancels
the owned WPR instance without saving an ETL; short switches between samples
are not ruled out. It uses the existing 64 MiB requested Samples memory ring,
not a size guarantee for a saved ETL, and requires WPR to report idle.
Live wrong-birth and non-elevated controls both refused before output
creation. Mode-guard and owned cancellation argument checks passed; no
elevated recording or real post-start cancellation has been tested yet.

Mouse rule matching no longer copies the foreground path or each custom
blacklist/whitelist entry just to compare names. The matcher uses basename
views, preserves CRT case folding and blacklist precedence, and changes no
foreground read, retry, or provider authority. `Test-MouseAutoOverrideCost.cpp`
passed 97,344 comparisons with the original under the C and UTF-8 locales.
The MSVC x64 `/O2` test ran six alternating pairs of 6,000 matches with
32 blacklist and 33 whitelist entries: old 44.704-45.312 ms versus new
11.492-11.701 ms wall time per arm. This is an isolated synthetic mix,
not installed CPU, query-count, startup, or window-thread peak evidence.
The local build outputs were temporary; no package or deployment was made.

The queued foreground read now passes the admitted HWND and PID to the
observer on both the initial observation and the immediate Auto retry.
When the observer sees a different window or PID after the outer admission,
it skips OpenProcess, image-name and birth reads for that unrelated process.
An unsuccessful window-owner API call is not treated as a valid PID.
The same outer and final identity checks and retry deadlines remain in
place. This does not remove queries for genuinely new foreground owners or
prove that the live window-thread peak is caused by EXE detection.

The focused fake-WinAPI suite passed 7 checks, including zero process opens
for mismatch and rejection if the matching held process dies. The extracted
production handoff suite passed 1,330 checks each in Checked and Optimized.
The broader observer fixture first rejected a stale warm-call assertion
(one final held PID query, not two); after correcting that assertion it
still failed `foreground-manual-on-denies-unknown-after-known-desktop`.
That failure was not suppressed. Installed query frequency and peak change
remain unmeasured, and no product was deployed for this test.

The later full observer rerun corrected the manual-On test boundary, not
product behavior. Once the foreground vanishes, the observer must clear all
identity and release its process handle. Auto rejects that empty context;
manual On remains an explicit policy choice, not an identity grant. The
full `--foreground-only` fake-WinAPI suite passed 765 checks; the isolated
queued-race mode passed 7. The stable 120-read model made one OpenProcess,
one image-name query and one birth read, but retained per-window and held
object checks. Those counts are for one observer instance in the fixture,
not the installed application or its queued-task rate.

Manual On also compares the foreground executable with the game-library
catalog without copying its full path into a temporary basename string.
Literal catalog semantics are unchanged; this does not use Auto's wildcard
matching. The differential fixture matched all 142 cases and the extracted
production handoff suite passed 1,330 checks each in Checked and Optimized.
In six alternating MSVC x64 `/O2` pairs of 60,000 literal lookups, old wall
time was 9.225-9.472 ms and new wall time was 4.559-4.799 ms. This narrower
cost excludes UTF-8 conversion, policy dispatch, Windows reads and startup;
it is not evidence of an installed peak reduction. No package was produced.

The non-elevated thread collector also supports `-IncludeCycles`. It ranks
only complete held-thread cycle buckets and reports raw cycles independently
of the user/kernel CPU-time counters. In a 10.005 s run (same host birth, 38
threads, 90 complete buckets, zero read failures), all foreground samples
were Edge PID 8840 / HWND 9045974. The leading cycle bucket spanned 107.99 ms
and reported 62,866,860 cycles, including 29,220,220 from TID 22512, while
the coarse time counter reported zero for that bucket. TID 22512 led all
five highest cycle buckets. The distinct highest CPU-time bucket was
31.25 CPU-ms over 108.89 ms, also led by 22512. Zero time-counter delta is
not evidence of no work. Cycle counts are not converted to CPU-ms. The
final collector passed both opt-in and default live shape checks. This
locates the thread to sample, not its call path; no game-foreground capture,
ETL, or experimental cache was produced.

A second 10.002 s check of the same host birth held 38 threads for 90
complete counter buckets with no admission or CPU-time read failures. The
foreground changed and never sampled Wuxia PID 44312. In the highest
CPU-time bucket (129.255 ms, Edge at both boundaries), the held threads
reported 46.875 CPU-ms, led by TID 16656 at 31.250 kernel CPU-ms. TID 22512
instead led that bucket's cycle ranking with 28,862,890 cycles, with zero
CPU-time delta. In a separate 108.375 ms transition bucket it reported
55,529,770 of 67,857,870 cycles. Keep both thread identities when inspecting
the future stack trace; neither observation measures foreground EXE reads.

For a counter-only game run without elevation, use PowerShell 7:

```powershell
& 'G:/YeManCC-Work/Mainline/YeManCC-source/YeManCC/tools/cpu-optimization/Measure-YmccThreadBuckets.ps1' `
  -TargetProcessId 11032 -Seconds 10 -IncludeCycles `
  -ExpectedForegroundProcessId 44312 -ExpectedForegroundBirthFileTime 134410398330882629
```

Refresh PID and birth values if either executable restarts. The opt-in gate
waits at most 15 seconds for the pinned foreground process, holds a read-only
process handle, and checks foreground before and after each thread read batch.
A mismatch produces no peak summary. Switches between samples are not ruled
out. The default ungated output is unchanged. This tool writes only to stdout;
use the separate elevated capture for stack attribution.

The live default and gated desktop controls each returned 18 complete buckets
on host PID 11032. Missing paired arguments and a wrong foreground birth were
rejected. Wuxia PID 44312 qualified by birth but never appeared in a foreground
sample during the 15-second admission wait, so that attempt produced no
in-game CPU data. No process, window or settings were changed.

The built-in YMCC mouse runs in `YeManCC.exe`; `g_mouseFocusReads` uses a
Windows thread-pool work item in that process, not a separate mouse executable.
The live process snapshot showed no JoyXoff or dedicated mouse child. The
game owner publishes a selected game, not the identity of arbitrary foreground
applications, so it does not replace the foreground observer.

New queued observations within the same boundary can reuse the last image
after opening the current PID and confirming its birth on that handle. This
skips the duplicate image query on a new window or mode of the same process;
it does not reuse window classification, retain a process handle across
work items, or change the retry deadlines. New process births still use the
normal image query. The native fake-WinAPI tests passed 13 queued and 771
foreground checks; two same-process observations opened twice and queried
the image once, then a recycled PID made another image query. The extracted
production handoff passed 1,333 checks each in Checked and Optimized,
including no image reuse across a changed boundary. Not deployed; installed
query rate and CPU peak impact remain unmeasured.

In `be2b1cafa0d0`, the pre-birth 25 ms window retained 55 exact main-browser
stacks on 16 of the 37 scheduled browser threads. Forty-one stacks included
`msedge.dll`; 29 mapped to it at the leaf, 17 mapped to `ntdll.dll`, 3 to
other modules, and 6 leaves were unbound. This locates the sampled work but
does not identify a removable startup operation. The separate scheduling-only
game trace `1e0b7274997c` was correctly refused in exact-stack mode.

The same `be2b1cafa0d0` pre-birth 100 ms window (391.3883 tree and
235.9179 main-browser CPU-ms) contained all 55 browser stacks from the 25 ms
window plus 46 more. With the pinned resolver, DIA, Edge image and PDB,
760 RVAs were resolved: 650 inside function extents and 110 nearest-public
only. The 46 additional stacks included 10 profile-initialization and six
browser message-loop hits, with no additional matches for `leveldb::DB::Open`,
`sqlite3RunParser` or `HistoryBackend::Init`. The 10/25 ms RVA totals and the
25 ms function counts matched the retained symbol receipts. Do not generalize
the narrow database cluster to the whole 100 ms peak or equate sampled hits
with exclusive CPU time. Check configuration initialization against the
same-run SDK request/callback sequence before changing its host trigger.

The same trace's 100 ms peak after fixed-schedule PowerShell subtraction
crossed renderer birth (524.9789 tree CPU-ms, QPC interval
`[2102953767020, 2102954767020)`, birth `2102954352387`). The replay bound
111 exact main-browser stacks across 20 threads, 94 before birth; 86 had an
Edge frame. The pinned symbols resolved 882 RVAs, 767 within function
extents. Whole-window/before-birth stack hits were 27/24 for profile work,
7/7 for LevelDB, 6/6 for SQLite, 4/4 for History, 42/31 for message loops,
and 6/6 for component initialization. These categories overlap. The narrow
database cluster was sampled before birth even in this crossing window;
the samples do not assign exclusive CPU, identify an SDK trigger, or
establish a savings estimate. No new ETL was recorded.

Next, collect scheduling, CPU stacks, SDK stages, page commit and resource
requests in the same RDR2 startup capture, tied to the build and process
birth identities. Evaluate candidates without stacks using AB/BA and A/A
controls. Re-search the entire five-second interval at all three widths so
moving a peak does not count as lowering it. Also check total CPU, first
frame and first usable input.

#### Installed baseline changed (2026-12-06)

`AutomaticFieldSmoke-r13` is a C010-only diagnostic. Its installed-image
guard expects `C010CA7131D342473C51EC87C73EB0AEF5C74ACB0DAF11E6F9458478BB80EBE1`.
The current on-disk installation instead matches export `YMCC-TestPackage-20261206-123626`
(0.0.45): EXE `9C919BEFBEA3650E298535F5615B651E2EDE15DF836847EDE5E2C542CB23945E`.
The export ZIP matched its receipt. Its EXE, `index.html`, and referenced
`assets/main-CpT0LLcs.js` matched the installed files byte-for-byte by SHA-256
without unpacking. The frozen export source and installed main bundle contain
the Lossless `env.get` route; this is on-disk verification, not a process-load
check or a measurement of avoided work. Do not run r13 on this installation,
relax its guard, or restore C010 solely to collect a current baseline. A new
field diagnostic must bind the intended export, assets, instrumentation and
original-instance restoration before collecting in the game scene.

The live installed host's existing diagnostic log, filtered by writer PID
11032 and birth FILETIME 134410109142202854, contains one generation-1
`environment-init`, one `environment-version`, one composition
`controller-presentation`, and one navigation start/complete pair. These
were written on December 6, 2026 at 14:08:36 local time. The log reports
default GPU mode and browser version `152.0.4191.66`; the historical stacked
RDR2 recording used software mode. The live log provides neither a complete
SDK request count nor same-run scheduling or game-scene evidence. Do not use
it to infer that optional views did not create controllers, or to justify
changing the fallback path. Keep GPU mode matched when comparing new runs.

The same log has one hard post-show refresh at 14:08:37.031 and five soft
refreshes hours later. They are not evidence of duplicate startup work.
The timer callback now checks the pending refresh flag before visible-window
COM work and logging. Source checks confirmed that all five arms set or
require the flag and that the callback consumes it before the refresh.
Real window transitions and CPU savings from stale callbacks were not measured.

The existing r3 browser-role and SDK projectors were tested in memory against
the 0.0.45 export's frozen native sources, without writing a source copy. The
seven browser-role edits reversed to the original `main.cpp` and HUD header.
On top of the role edits, the main SDK projection applied 28 edits for 10
role/API coverage entries; enabling auxiliary SDK coverage applied 38 edits
for 16 entries. Both SDK projections reversed byte-for-byte to their inputs.
`Test-StartupDiagnostic0045Build.ps1` then compiled and linked the combined
16-entry projection against that frozen export. It verified projected header
selection, embedded the original manifest, and sealed and reread the
30,282,752-byte x64 executable (SHA-256
`92a768dd37ce2b61589426a6b7a67a0b2299a8714e8af1e682e52b3e356376db`).
The test prints a receipt and removes its entire private Scratch directory,
including the test EXE. It does not produce a deployable artifact, start an
application or record CPU. The remaining field step is to bind a fresh
diagnostic build and matching assets to a verified launch/restoration path
without reusing r13.

`Read-StartupDiagnostic0045Preflight.ps1` streams the pinned ZIP and checks
each packaged file against the installed path, without extraction or writes.
On this installation 676 files matched and one differed: Decky sidebar
`PowerControl/decky/plugins/ymcc-sidebar/dist/index.js` (installed SHA-256
`88A4DABAE9D6139BB82473FCF383A6D6BD854CCD9221D723D80C4C22A3CE9048`,
export `42CB65704786E16892968607F9419AFEC97BDC682B96DAD40316A0267EDDC312`).
An unchanged export copy would change more than the diagnostic EXE. Before
field launch, explicitly bind the confirmed installed plugin bytes to the
private stage (or use a separately qualified baseline); do not replace live
files to satisfy the check. Extra installed files, live settings, held process
identity and original-instance restoration are outside this preflight's scope.

`Test-StartupDiagnostic0045Build.ps1 -VerifyPrivateStage` now tests that
staging path. It checks the installed inventory before build and again around
staging, creates a private copy of the pinned 677-file payload, substitutes
the exact installed Decky JS, and binds the newly built EXE and its native
identity receipt. All 677 staged files passed SHA-256 readback. No live
settings were copied, no process was launched, and the entire stage and
build scratch were removed. This verifies file staging, not field admission;
runtime settings and original-instance restoration still need validation.

`Test-StartupDiagnostic0045Settings.ps1` separately validated byte-exact
copies of the installed `yeman-settings.json` and its backup in G: Scratch,
reread the unchanged source set, and removed the copies. `window-state.json`,
`summon.json`, `autoclose.json`, and `music_player.json` were absent, not
replaced with defaults. The 0.0.45 frozen host still assigns a fixed C: path
to `g_stateFile` and has fixed legacy settings paths. Its `app_data_dir()`
and `yemancc_data_dir()` also use the real known LocalAppData folder.
`YEMAN_POWER_CONTROL_DIR` and `YEMAN_WEBVIEW_DATA_DIR` alone do not isolate
those paths. The build test now applies six diagnostic-only edits: an early
entry check binds the staged executable, PowerControl, WebView and temp paths
to the build's exact G: run root and rejects missing or linked directories;
it also initializes the two native LocalAppData-backed roots inside the run.
Five specific fixed C: paths (window state, summon, autoclose, UI background,
and music config) now use the staged PowerControl directory in this projection.
The projection reversed byte-for-byte, compiled, linked, and passed the
677-file stage readback. The test did not launch the EXE or populate runtime
settings. This is not a machine-wide write fence: direct known-folder and
other external paths, child processes, and shutdown/restoration still need
verification before field launch.

To measure the installed 0.0.45 baseline without waiting for the private
diagnostic launcher, use `Record-Installed0045GameBaseline.ps1`. It pins the
installed EXE and the existing ordinary recorder. `-Mode Check` writes
nothing, confirms the fixed file-mode scheduler profile and idle WPR in a
non-elevated shell, and shows the expected game PID/birth and YMCC process
slot. It lists inherited launch override names (not values); the launcher
refuses product trace/pool/path overrides and `WEBVIEW2_*` overrides. On
this host, use `-Game TaleOfWuxia` to select the installed
`D:\Game\xkfyz\wuxia.exe`, or `-Game CK3` for `D:\Game\CK3\binaries\ck3.exe`.
The default remains `-Game RDR2`. The check
requires one process with the expected full image path in the current session;
a Steam window title alone is not sufficient.

The check reports explicit `blockers`, and keeps the recorder preflight error
in `profileCheckError` rather than losing the other scene evidence. The
recorder's existing disk-reserve and confirmed-idle requirements are not
relaxed. A live Tale of Wuxia check returned only `installed-slot-occupied`
(YMCC PID 11032 and recovery PID 12784), with the pinned game PID 44312 and
WPR idle. The extracted check branch also rejected an explicit non-idle
profile, a WPR preflight error, and an insufficient-space error. This does
not start WPR, close YMCC, or certify the eventual recording.

With the selected game already running in the intended scene, close YMCC normally and
wait for its recovery process to exit. In both shells use the same fresh
`StartupTrace-<12 lowercase hex digits>` run ID and the same `-Game`,
`-GameId` and `-GameBirth` from the check. Start `-Mode Record -RunId ...
-Game TaleOfWuxia -GameId ... -GameBirth ...` in the elevated shell for
Tale of Wuxia. When ready, it prints the wrapper's
`-Mode Launch` command with those same arguments for the normal shell. The
launcher checks the recorder's temporary game handoff, including the game
path, PID, birth and session, before starting YMCC. Record removes that
temporary handoff when the recorder exits. For Tale of Wuxia, switch back
to the game when the normal shell prompts (also applies to CK3): it waits up to 45 seconds
within the recorder deadline, without forcing focus. Replay requires a
game-window owner observation no more than two seconds before the startup
anchor. It is a prelaunch sample, not continuous foreground coverage. There is no
forced restart, deployment, private WebView or active game control. This
collects the baseline whole-tree peak and cumulative CPU after replay; it
does not include SDK markers or establish a candidate improvement.
The record command writes `BASELINE-SCENE.json` only after the game PID and
birth recheck and after the recording, ETL, launch and anchor identities
agree. Keep that small receipt alongside the original ETL. It binds the
game instance at both ends and pins the normal-user `GAME-LAUNCH.json`
handoff, not what happened inside the game during the run.
Replay that run with `Read-StartupSchedule.ps1 -Installed0045Baseline` and
its adjacent `RUNTIME.etl` and `ANCHORS.json`, using either dependency input
described above. This mode checks the scene receipt and the sidecar
hashes, the no-stack profile, and the five-second launch bounds before
replaying. It adds `installedBaseline` to the normal schedule JSON only
after replay succeeds. This labels a single baseline, not a measured win.

The CK3 run `StartupTrace-95df2e854226` bound the foreground before YMCC
launch and replayed with zero reported lost events. Its full-tree 10/25/100 ms
peaks were 89.9392/209.5363/606.5423 CPU-ms; five-second cumulative CPU was
5999.7359 CPU-ms. WebView2 accounted for 199.3628 CPU-ms of the 25 ms peak.
The optional single-browser renderer-phase replay rejected this run because
two direct WebView2 browsers appeared in the recording. Keep the ordinary
schedule replay separate: this trace has no CPU call stacks and does not
attribute simulated-mouse cost or establish a candidate improvement.

The same CK3 instance also qualified a separate installed-process Samples
recording, `StartupTrace-95df2e854226/StackCapture/20261206T173300281Z-8d744ca6`
under the peak evidence root. WPR saved the 28,573,696-byte ETL and returned
to idle. All 38 periodic rows and the final foreground check matched CK3.
The installed host consumed 500 CPU-ms between the first and last periodic
counter reads (9744.7351 ms apart). The largest rolling counter reading was
0.27844 percent of machine CPU over 1052.1755 ms. This is a separate
steady-state sample, not the startup peak or an EXE-query count.

Offline replay of that Samples ETL reported zero lost events. The sample
provider did not resolve the target PID; exact thread ID and QPC joins to
PID-2268 StackWalk records bound 669 unique samples in the periodic-counter
span. The highest rolling counter window had 64 joined samples, 57 on thread
40572. Repeated user stacks led through installed-image RVAs `0x791EA0`,
`0x10C0BDB`, `0x10C92F9`, and file-reader return sites in `0x10C5760`.
Disassembly of the pinned EXE binds the caller arguments to `ui` and
`floatingSummonEnabled` and the reader to open, size, read and close work.
This identifies the background-controller UI eligibility settings read as a
hot path. It does not count reads, establish total CPU attribution from
sample counts, or exclude separate foreground-EXE work.

Full native address follow-up on the same ETL (`7276ca57441e`): the replay
now accepts `-MaxNativeRvas` up to 4096 and reports `uniqueNativeRvas`.
Default remains 48, with the same ordered prefix and sample counts as the
expanded replay. The pinned installed EXE and adjacent PDB (`d315cad1b491`)
resolved all 438 native addresses in the same 669 matched samples, with
zero reported event loss. `eligible` and `gameOverlayEnabled` each
appeared in 280 samples at their reported addresses, and `ymSettingsField`
in 273; these counts overlap. Mouse frames included input offer, Deck
proof and provider lock, at one sample per reported address. No resolved
native symbol showed a foreground image query in this sample. This cannot
exclude missed or inlined work or establish the query count. Do not merge
mouse and game identity proofs based on this trace. No new trace was
recorded; the temporary expanded report was removed.

The background-controller lane now skips the settings read only when its
existing platform cache explicitly observed inactive FSE within its original
1,000 ms window and no game overlay is active. This observation can only
deny the lane; expiry, unknown platform and overlay-active cases keep the
original settings-first path. The native runtime fixture passed 339 checks
each with MSVC `/Od` and `/O2`, including 32 cached denials with no repeated
settings or platform read, expiry, unknown state and live overlay settings.
No candidate was installed and no field CPU reduction has been measured.

Build-only check against the frozen `20261206-123626-mainline-fast` export:
both arms compiled the full native main with the release `/O2 /Z7` flags,
linked the same frozen objects, resources and WebView2 loader, and embedded
the same admin manifest. Both compiler include sequences contained 1,810
records and selected the same private header path; only that header's bytes
changed between arms. Both final EXEs were 30,272,000 bytes. SHA-256:

- A (frozen header): `8957E6F1DBF7306FF8A40A458F57538EA0A56EE587F9A1C98EA0BF6172432E8F`
- B (mainline header): `1AE7400D18B661838AE25D11DDE14F28F127F9C1496F3E7A2D5E4743A7A72EBD`

Both build-only EXEs reused the frozen marker to isolate the code change.
Neither was run or retained. Before field use, prepare and seal a distinct
native build identity for each arm, and verify rollback of the installed EXE
and identity together. The rebuilt A is not byte-identical to the installed
export. A read-only host query reported known inactive FSE, but CK3 was not
running in this pass; no matched gameplay performance comparison was made.

The December 7 sealed build-only follow-up verified both EXE hashes,
distinct native build IDs and both PDBs; the include sequences contained
1,810 records per arm. Neither arm was deployed or launched. The scratch
tree was removed; build a fresh pair for use during the field callback.

After the Steam relaunch, CK3 PID 38160 (birth FILETIME 134410534803091920)
owned the foreground and displayed the game map. The installed preflight
found idle WPR, no launch overrides and an EXE matching its native seal.
YMCC and its recovery process still occupied the install slot. Qualify
paired backup and rollback of the EXE and seal before stopping them, and
verify both processes are gone before swapping either file. Recheck the
CK3 instance and scene at capture time. Run A/A for repeatability, then
A/B and B/A without mixing in the simulated-mouse change.
No matched field CPU result was collected in this follow-up.

`Test-OverlaySettings0045Rollback.ps1` rehearses paired replacement on C:
using the exact installed EXE and seal as a read-only source. In a private
slot it verifies a complete replacement and injects a failure after replacing
only the EXE. The mixed slot must be rejected and both cases must restore the
original EXE and identity hashes. Both cases passed and the successful drill
removed its temporary directory. This does not test process quiescence,
permissions on the actual install slot or rollback after shell termination.

The drill and `Invoke-OverlaySettings0045Slot.ps1` now share the same slot
transaction. The drill also checks rollback after a failed capture callback
and refusal when the slot becomes busy before replacement. The installed
entry point has a read-only `-CheckOnly` mode. Its elevated run mode borrows
the live sealed pair, invokes its caller's recorder in A/A, A/B and B/A
order, and verifies original hashes before discarding backups. The recorder
must close its YMCC and recovery instances even on failure; a failed restore
leaves the original backup next to the install. The entry point does not
start a recorder or stop applications by itself. Only read-only preflight
and the private transaction have been exercised so far.

The December 7 installed-image A/A calibration used the pinned ordinary
recorder with the same five-second schedule profile and verified the same
CK3 instance before launch and after capture. The sampled foreground matched
CK3 in all 45 checks per arm; this is not a continuous window hook. Both
schedule replays reported zero lost events. Run IDs and results (CPU-ms):

| Run | Tree 10 ms | Tree 25 ms | Tree 100 ms | Tree total | Host total |
| --- | ---: | ---: | ---: | ---: | ---: |
| StartupTrace-612aa79d32e7 | 85.6505 | 194.9110 | 514.5789 | 3636.3309 | 908.8177 |
| StartupTrace-b0a3d8519b97 | 94.1119 | 222.8575 | 583.9968 | 5565.5886 | 1134.4763 |

The second run had two direct WebView2 process births, versus one in the
first. Its second birth at 4235.96 ms preceded the 25 ms tree peak at
4333.16 ms; WebView2 contributed 220.407 of 222.8575 CPU-ms at that peak.
Same-image 25 ms peak and cumulative tree CPU differed by 14.34% and 53.06%,
respectively. This is one A/A pair, not a confidence bound and not an A/B
result. Keep the whole-tree result as observed; do not subtract WebView2
to claim a win. For candidate validation, also capture a separately bounded
steady-state host window in CK3, targeting the settings-read thread, and
report startup process topology alongside any startup comparison. The
compact `AA-SCENE.json`, `AA-REPLAY.json` and recorder receipts retain this
calibration under the peak evidence root.

`Measure-OverlaySettings0045Steady.ps1` uses the sealed swap transaction and
the existing 10-second foreground Samples recorder. Each arm gets a new
YMCC process, launched by the same elevated runner, with a 20-second wait
before sampling. `Read-OverlaySettings0045Steady.ps1` validates held host
counters and reports A/A, A/B and B/A rates; `Read-OverlaySteadyStacks.ps1`
reports exact thread/QPC joins and module RVAs, not symbol names or CPU time.
The stack reader reproduced 669 exact matches from the earlier installed
CK3 trace. The first sealed field attempt (`OverlaySteady-865f2ad3ba7c`)
stopped before quiescing YMCC: CK3 PID 38160 exited during the build and
the new PID 43144 was not substituted. Both compile arms finished, their
scratch was removed, no arm was deployed, and no new trace was recorded.

The subsequent field run `OverlaySteady-a87462218766` used CK3 PID 43144
in the in-game Military Lifestyle panel, separate from the earlier map
startup runs. All six arm launches finished, and the installed EXE and seal
were restored. All six Samples replays reported zero lost events and the
global sampled envelope contained each periodic counter interval. This is
not proof of per-CPU coverage. The held-counter comparison was partial:

- A/A (01/02): 36.70 and 78.33 host CPU-ms/s; cycles ratio 1.1153. Other
  compiler processes were observed in both windows.
- A/B (03/04): 60.86 to 43.84 host CPU-ms/s; CPU and cycle rate ratios
  B/A 0.7203 and 0.7177. Rolling roughly one-second machine CPU peaks
  were approximately 0.37% and 0.28%. No compiler was seen in the five
  periodic overlap observations per arm; this does not rule out short
  activity between observations.
- B/A (05/06): rejected. Arm 05 recorded 30 rows over 7.61 seconds, below
  the unchanged 35-row and nine-second gates. The reader preserves the
  failed arm and emits no ratio for that pair.

Local matching PDBs resolved 48 reported RVAs per arm in 01 through 05.
The A-side `gameOverlayEnabled` frame appeared in 258, 294 and 246 matched
stacks, respectively, alongside the eligibility and settings-reader
frames. It was not among either B arm's 48 reported RVAs; that does not
prove zero calls. These are sample occurrences, not settings-read counts.
Arm 06 was decoded without source symbols. The result supports the targeted
deduplication in one matched direction; it is not a repeated or whole-tree
startup peak win and does not attribute foreground EXE work to the mouse.

The next attempt (`OverlaySteady-4ea4d10a1096`) used the same CK3 process
but a different in-game map panel, so it was kept separate. A built; B
failed with MSVC C1001 in the optimizer (`xtree(1393)`, process exit
`-1073741819`). The callback never ran: no YMCC stop, file swap or WPR
capture, and both installed hashes still matched. Keep the original
compiler flags in both arms; this failure does not invalidate the prior
completed pair. The compiler diagnostic is retained in `CAMPAIGN.json` and
the owned build scratch was removed.

After a completed steady run, `Complete-OverlaySettings0045Steady.ps1`
validates the counters, replays missing stack summaries and removes raw
ETLs only after checking the replay/arm/ETL identity and trace coverage.
It keeps raw data if replay reports loss, an incomplete sampled envelope,
or no matched stacks. It does not require a counter-qualified pair to
remove a successfully decoded diagnostic ETL. It rejected both the
incomplete compiler-failure run and the already-cleaned prior run; its
automatic deletion path then passed on the fresh run below.

The unchanged build recipe succeeded on retry (`OverlaySteady-c9918f6bcaa1`).
CK3 PID 43144 showed a paused map before the run; this is a separate scene
from the Military Lifestyle panel. All six arms met the existing counter
gate (38 rows each, 9.73-9.96 seconds). None of the four or five compiler
observations inside each window saw `cl` or `link`. The two A/A host rates
were 65.83 and 60.33 CPU-ms/s. In A/B, B used 43.94 vs 78.26 CPU-ms/s
(44% lower) and 23% fewer cycles per second. In B/A, B used 25.62 vs
53.79 CPU-ms/s (52% lower) and 43% fewer cycles per second. The roughly
one-second machine CPU peaks were not lower for B in either pair
(0.372% to 0.401% in A/B; 0.325% for B vs 0.311% for A in B/A).
This repeats a steady host rate reduction, not a peak reduction. Replay
reported zero lost events in all arms and the sampled envelopes contained
the respective counter windows. The automatic cleanup verified and removed
all six raw ETLs (169,082,880 bytes) and retained their compact reports.
The original EXE and seal were restored and YMCC restarted; CK3 stayed up.

For a separate startup comparison, `Measure-OverlaySettings0045Startup.ps1`
uses the ordinary-user launch path and the elevated five-second scheduler
recorder with the same sealed A/A, A/B, B/A slot transaction.
`Complete-OverlaySettings0045Startup.ps1` binds each arm, launch, foreground
receipt and ETL before schedule replay, reports direct WebView2 births and
WebView2 CPU at each whole-tree peak, then removes the raw traces by default
only after the comparison succeeds. The existing comparator passed its
fixtures and reproduced the historical 27.9465 CPU-ms 25 ms A/A spread.

The first startup attempt (`OverlayStartup-aac30e61b854`) finished both
builds but CK3 PID 43144 exited during the build. The pre-swap check
rejected the run, leaving the original YMCC processes and installed hashes
unchanged and WPR idle. No startup arm or ETL was created. The next attempt
must bind the new CK3 birth; the build now also rechecks identity before
each compile arm. An injected pre-arm refusal skipped the compiler and
removed its owned scratch. Startup capture and finalization remain unproven
end to end until a full field run is collected.

The startup finalizer now requires the captured EXE hash to match its
declared arm, and keeps each arm's seal and the game session fixed across
captures. The strict comparator accepted the retained installed A/A pair
and refused a fixture with valid receipt hashes but the wrong image.
The next live preflight found CK3 minimized and unable to retain foreground
after restoration; no fresh build or recording began.
Steam-relaunched CK3 PID 21456 passed the normal-user and WPR-idle preflight,
and both frozen overlay builds completed (`OverlayStartup-cb7b64bada5e`).
The same CK3 process was alive, but no longer owned the foreground at the
pre-swap check. No installed process was stopped; the original EXE and seal
hashes still matched, WPR was idle and no ETL was created. Build scratch was
removed; only the worker log and compact campaign receipt remain. The
startup coordinator now invokes finalization automatically after a successful
campaign, so validated raw ETLs are removed without a separate command.
That combined live success path remains untested; no peak result is claimed.
The next read-only scene probe found the same CK3 process minimized.
Restoring its PID/birth/path-bound window before requesting foreground
succeeded and retained that exact window across four checks. Pre-swap and
pre-arm focus recovery now restore only that verified window when iconic,
then recheck the owner and minimized state. Check-only remains read-only;
foreground loss during a recorded window still rejects the arm.

`OverlayStartup-e859c4abe017` passed pre-swap, launched A, and recorded its
five-second trace. CK3 did not satisfy the post-launch foreground gate, so
no arm or comparison was accepted. Both original installation hashes matched
after rollback, YMCC restarted, and the named recording was idle. The owned
59,244,544-byte ETL was hash-checked and removed; the cleanup receipt and
small launch records remain. Future post-launch scene rejections report the
first observed foreground mismatch and final window state without adding
periodic disk writes. The rejected arm does not identify who took focus.
The frozen source confirms that an ordinary visible startup can activate
the YMCC main window at first show. The existing `--minimized` launch hides
it and is a separate scene; it does not replace the ordinary launch or
justify weakening the continuous-foreground gate.

The coordinator now has an explicit `-TrayStartup` option. It passes the
existing `--minimized` argument, binds its normal-user launch to a ready
recorder and seals, and preserves the same five-second and foreground
checks. Finalization rejects mixed launch modes. A mocked handoff exercised
one launch and refusal of expired, occupied and duplicate requests; it did
not start YMCC. Compiler observations at campaign start and measurement
boundaries reject overlapping `cl` or `link` activity there; they do not
prove continuous compiler absence.

The first live tray campaign (`OverlayStartup-1394b7e9b457`) completed all
six AAABBA arms on CK3 PID 21456 (birth 134410573419326484). All 41 to 45
foreground checks per arm matched, with zero reported replay event loss.
Tree CPU-ms (candidate B minus baseline A for the matched comparisons):

| Comparison | 10 ms peak | 25 ms peak | 100 ms peak | Total 5 s |
| --- | ---: | ---: | ---: | ---: |
| A/A absolute spread | 1.847 | 0.239 | 4.744 | 120.905 |
| A/B | +5.726 | +4.407 | +26.760 | +642.613 |
| B/A | -5.871 | +3.634 | +11.744 | +171.558 |

This does not qualify the overlay settings deduplication as a tray startup
peak win. All six arms had one direct WebView2 browser birth. WebView2
accounted for over 96% of each 100 ms peak, and the candidate's browser
births were earlier than those of their paired baselines. Those schedule
observations do not explain causality or imply a general regression. Keep
the separately verified steady CPU reduction distinct from the startup
result. Finalization removed all six raw ETLs (350,224,384 bytes), leaving
the summaries and receipts. Both original install hashes matched after
rollback, YMCC restarted, and WPR was idle.

Joining each retained 100 ms peak part to the direct WebView2 process by
PID, birth QPC and process key shows that its CPU-ms changed from 220.04
to 219.78 (A/B) and from 225.71 to 224.83 (B/A, shown as A to B). Other
WebView2 processes increased from 260.17 to 287.08 and from 283.12 to
295.16 CPU-ms. These are the respective winning windows, not fixed-time
comparisons. The retained tray summaries cannot distinguish child roles.

New startup finalizations opt into `Read-StartupSchedule.ps1
-WebViewPeakRoles` before ETL deletion. This adds only grouped CPU ticks
for existing winning windows, joining by process identity and labeling
unclassified WebView2 work as unknown. On the retained installed ordinary
CK3 recording `StartupTrace-95df2e854226`, all three widths reconciled;
removing the role field reproduced the default output. Its 25 ms peak
included 120.6754 CPU-ms of direct browser work. Its separate 100 ms peak
included 189.1602 renderer, 129.1821 GPU and 117.1614 direct browser
CPU-ms. Those role counts cannot be assigned to the tray recordings.
No new ETL or product build was generated for this replay.

The next tray campaign (`OverlayStartup-4fce9f30fcc8`) completed all six
AAABBA arms on the same CK3 PID and birth. Every arm matched all 45
foreground checks, and each replay reported zero lost events and reconciled
the WebView2 roles. Candidate B minus baseline A, in scheduled CPU-ms:

| Comparison | 10 ms peak | 25 ms peak | 100 ms peak | Total 5 s |
| --- | ---: | ---: | ---: | ---: |
| A/A absolute spread | 3.376 | 0.809 | 8.105 | 180.262 |
| A/B | -5.115 | -10.867 | -8.277 | +23.435 |
| B/A | +0.603 | +2.632 | +14.666 | +66.444 |

No startup peak improvement replicated in both orders. All arms again had
one direct WebView2 browser birth. At the 25 ms peaks the direct browser
contributed 106.33 to 114.44 CPU-ms. At the 100 ms peaks it contributed
216.78 to 223.84, GPU 98.32 to 98.99, and renderer 81.11 to 91.66 CPU-ms.
Renderer work fell 7.38 CPU-ms in A/B and rose 7.60 in B/A (both B minus
A); GPU changed by less than 0.5 in either pair. These are differences
between winning windows, not the cost of a specific SDK call or evidence
of duplicate initialization. Next bind SDK request and completion markers
to role peaks in the same startup recording before changing factory logic.
The finalizer retained all role summaries and removed six ETLs totaling
315,621,376 bytes. Original install hashes matched, YMCC restarted, and
WPR was idle; CK3 stayed running.

`-WebViewPeakRoles` also works with `-FactoryScheduledCpu -RendererBirthPeaks`.
The join checks each peak's width, QPC bounds, and total ticks, then checks
the role buckets against that peak's WebView2 process parts. The overlap
fixture rejects window mismatches, both kinds of tick mismatch, and duplicate
buckets. The ordinary CK3 role replay still reproduced the default report
after removing the added role summaries.

On the retained `StartupFactoryCalibration-b010bd1e9e04` trace, removing
`windows[].webView` reproduced the prior factory report exactly. The 10/25/100
ms tree peaks were 79.2618/167.0449/489.5594 CPU-ms. The 10 and 25 ms peaks
fell entirely between the return and callback of the only accepted composition
controller request; no request overlap was observed. Its 25 ms peak had
85.1296 direct browser CPU-ms. Its 100 ms peak had 211.9406 direct browser,
98.0353 GPU, and 79.0871 renderer CPU-ms. This was an offline replay of the
private calibration, not CK3 SDK attribution or a measured product change.

The CK3 factory recording remains preflight-only. The installed 0.0.45
baseline still matches the known export plus the installed Decky variant,
but the factory recorder expects an older diagnostic EXE and asset set.
The private stage already passed file readback; it still needs runtime
settings/write-path and child-exit qualification, plus verification that
the restored original actually starts. Do not swap just the EXE or relax
the foreground check. This replay created no ETL or product build.

The optimized native runtime fixture also supports `--overlay-settings-cost`
with a disposable synthetic file. Six alternating A/B and B/A pairs used a
256 KiB file and 16,000 route decisions per arm, with a model clock advancing
four milliseconds per decision. Both arms denied every decision and refreshed
the platform 64 times. Real open/size/read/close sequences fell from 16,000
to 64 per arm. Wall time was 242.2191-254.8132 ms for A and 0.9780-1.0306 ms
for B; process cycles fell in all six pairs (A: 1.040-1.085 billion; B:
4.288-4.426 million). Process CPU time was quantized and hit zero on five
B arms, so it is not used as a ratio. This isolates the file-read cost of
the route predicate; it does not include production settings locking or
parsing, encode a measured gameplay polling rate, or prove a field peak
reduction. The generated input and all compiler outputs were removed.

In the retained `1e0b7274997c` game recording, the zero-loss process replay
binds the only owned `powershell.exe` to Steam appearance `Automatic` by PID,
birth QPC, process key and parent. It contributes 9.9980 CPU-ms to the global
10 ms window and zero to the global 25/100 ms windows. No Trainer preparation
process was identified in this replay. This contrasts with `be2b1cafa0d0`,
but the two are not a matched pair; the earlier WebView2 peak still needs its
own same-recording attribution on the new baseline.

`Compare-StartupPeakPairs.mjs <manifest.json | ->` compares the retained
global maxima from the complete five-second replays. Supply one matched
`scene`, `profileSha256`, `baselineBuildSha256`, optional
`candidateBuildSha256`, and chronological `pairs`. Each pair has two
entries with `arm` (`A` or `B`), `buildSha256`, `capture`, `captureSha256`,
`replay`, and `replaySha256`. `capture` is the scheduling capture's
`RESULT.json`; `replay` is its `REPLAY.json`. Both paths are relative to
the manifest, or to the working directory when reading stdin. Use A/A
only for a control-only report; candidates require A/A, AB and BA.

For a 0.0.45 installed game baseline, set `requireInstalled0045Baseline: true`
and add `baselineScene` (the `BASELINE-SCENE.json` path) and
`baselineSceneSha256` to each A arm. Use replays made with
`-Installed0045Baseline`. The analyzer checks the pinned image and named
profile, the scene and sidecar hashes, and a common game image and process instance
across A arms. This does not attest the in-game state or the B arms. A
game restart requires a separate comparison cohort.

Set `compareRendererPhases: true` and use `-RendererBirthPeaks` for every
replay to report the global peak's phase and the signed deltas before,
across, and after the first renderer birth. The analyzer checks the bound
browser and renderer identities, phase bounds, and reconciliation with the
global peak. Global and phase peaks also report scheduled CPU ticks for the
bound main browser versus the rest of the tree. Process parts must bind to
unique live generations, and the same window must have the same full
process split in both views. Comparing those numbers can distinguish a
browser-led peak from a helper-led peak; it does not identify exclusive
operation cost. A phase too short for a full window is reported as null,
not zero. Renderer birth is not first frame or usable input.

The retained C010 scheduling-only desktop traces `77cb86019b1b` and
`f302a618bc06` passed this comparison as A/A controls with TraceEvent 3.2.8.
Both global 25 ms peaks preceded renderer birth: 186.4087 and 187.3600
tree CPU-ms, of which 110.7189 and 107.6687 were the main browser. The separate
historical RDR2 trace `1e0b7274997c` replayed at 102.3195, 191.1685, and
535.1184 global CPU-ms; it was not paired with the desktop traces. The
reader flattens its reader-slice sum to avoid a compiler diagnostic on JSON
stdout. All three decoder scratch directories were removed before reporting.
These are replay checks, not measurements of installed 0.0.45 or a candidate.

The tool binds each replay to its capture receipt and requires the same named
WPR profile selection in addition to the profile file hash. Failed capture
receipts and explicit cleanup failures are refused; older successful receipts
may omit the cleanup flag. It rejects trace reuse and incomplete windows,
and reports signed paired deltas, observed A/A spread,
and peak positions. It prints to stdout and creates no capture or cache.
The four retained C010 desktop A/A replays reproduced spreads of 5.8715,
2.6958 and 18.0890 CPU-ms at 10/25/100 ms and 718.5425 CPU-ms for the
five-second total. These are not RDR2 thresholds. The tool neither reruns
the scheduler nor independently proves scenario/build equivalence or
first frame and usable input; it does not issue product acceptance.

Prefer in-memory replay. For new disposable runs, use an owned scratch
directory and the comparison tool's `-DisposableCaptureRoot` for validated
ETL cleanup. Keep compact results and source changes, and remove owned fixture
builds and intermediate traces. Do not mark existing evidence disposable.

`tools/Test-TrainerInventoryRegistration.ps1 -Measure` compares per-entry
catalog scans with the preparation-local lookup index. It runs the product's
JSON parser and registration code with synthetic bytes in memory and checks
the registered IDs. With two 128-row catalogs and 128 inventory entries, the
measured process CPU was 500.0-609.4 ms per scan batch and 15.6-31.3 ms per
indexed batch, lower in all six alternating pairs. The one-entry batches did
not establish a benefit. A catalog only builds its index on the second lookup;
the selected game still reads independently. These are isolated registration
costs, not startup, disk I/O, or whole-tree peak measurements.

`tools/Test-TrainerInventoryRegistration.ps1 -MeasureLocalLookup -ScratchRoot
<workspace-scratch> -LookupBaseline e139653cf1a1beb450fbc752279e31e8ec5dfa2d`
instead exercises `Find-LocalTrainer` on the same disk-backed fixture in both
arms. Only the old function definition comes from Git; both arms use the
current parser and helpers. It verifies the selected file and separately
counts catalog calls before timing four alternating-order pairs without the
counting wrapper. The owned fixture is removed in `finally`.

On December 6, 2026, the 64-folder case selected the same path and reduced
catalog calls from 192 to 3 per scan. Across four pairs of eight scans,
process CPU was 2421.88-4031.25 ms before and 234.38-328.12 ms after; wall
time was 2434.80-2955.46 ms before and 241.68-256.44 ms after. The one-folder
case stayed at three calls and showed no consistent timing benefit. This
measures a warmed, synthetic local lookup in the PowerShell process, not the
installed application, startup latency, or a whole-tree peak.

The Trainer alias conflict scan reuses the English key and does not normalize
empty or ordinal-identical aliases within a row. It still checks every
foreign game/edition scope and preserves the result order. Run
`tools/Test-TrainerSafeAliasCost.ps1 -TranslationCatalog <translations.json> -Measure`
on the retained 3,516-row catalog fixture to compare the old and current
functions with the same helpers. On PowerShell 7.6.9 the outputs matched
for the RDR2 row, a no-match scan, and mixed cross-game/edition conflicts.
All six alternating pairs of three scans used less process CPU, with a
median candidate/baseline ratio of 0.6461. This measures the in-memory scan,
not a cold Trainer process, the game startup peak, or a product latency win.
The local execution policy prevented testing with Windows PowerShell 5.1.
With `-IdentityPaths -Measure`, the real identity callers keep their
exact-title and Steam AppID results and reject an ambiguous title in both
arms. The fixture supplies in-memory catalog rows and an admitted Steam
identity; it does not time manifest or catalog I/O. On the same catalog and
PowerShell 7.6.9, six alternating pairs through the Steam AppID path all
used less process CPU (median candidate/baseline ratio 0.8888, before the
single-read change below).

The Steam manifest identity path now derives its `steam-appid` versus
`steam-manifest` classification from the same catalog view as its aliases,
eliminating a duplicate catalog call and AppID scan. Run
`tools/Test-TrainerIdentityCatalogRead.ps1 -TranslationCatalog <translations.json> -Measure`
to isolate this change with the current alias helpers in both arms. On the
same 3,516 rows in PowerShell 7.6.9, steady cases made one rather than two
catalog calls, retained their results, and rejected the same conflicting
title. A changing catalog test confirms that the method follows the view
used for the alias selection. Six alternating pairs of three calls each
used less process CPU (median candidate/baseline ratio 0.7974). These calls
use an in-memory catalog and admitted Steam identity; storage cost, Windows
PowerShell 5.1 and the whole-tree startup peak were not measured.

Pass `-DiskScratchRoot` to that test to exercise the real bounded file loader,
validated snapshot, and warm parsed cache with an admitted Steam identity
fixture. The 377,904-byte catalog was read twice before and once after per
call, with the same aliases and source digest. The six alternating pairs
had lower process CPU in 5/6 (median ratio 0.7053) and lower wall time in
6/6 on PowerShell 7.6.9. Source-read counting was outside the timed runs.
The owned fixture and snapshot are removed before the report is emitted.
This is not a cold process or a whole-tree peak comparison.

The shared foreground target also reuses one translation catalog for its
AppID lookup and alias verification. A differential fixture with the same
3,516 rows confirmed one rather than two catalog calls, unchanged aliases
and hash, rejection when either the requested title differs or the second
target check revokes the identity, and consistent results when a simulated
second catalog read would have returned different data. Target observations
were injected; this did not measure live foreground input or CPU.

The ordinary `Resolve-TrainerAliases` title lookup loops over rows and the
three languages without per-row pipelines. Run
`tools/Test-TrainerTitleRows.ps1 -TranslationCatalog <translations.json> -Measure`
to compare the selected row objects and their order against the old predicate.
On 3,516 catalog rows plus small synthetic cases, eight checks passed. All
six alternating pairs used less process CPU (candidate/baseline median
0.5653) on PowerShell 7.6.9. The shared foreground target keeps its original
scan predicate: testing the same loop there had three lower and three higher
CPU measurements, despite equivalent row selection. It still reads the
catalog once and retains both identity checks and EXE hashing. These are
in-memory scan measurements, not a full Trainer or startup peak result.
The test reads the retained fixture in place and writes no cache files.

Adding an empty-input fast path to title normalization did not show a
consistent CPU reduction through the shared-target identity caller. Six
alternating pairs on the 3,516-row catalog preserved identity output, but
rounded CPU ratios were 0.84, 1.11, 0.93, 1.00, 0.71 and 1.03. This check
used injected target observations and in-memory rows with real SHA-256
reading fixture bytes. The candidate was removed; the previous ordinary
title optimization remains. The separate historical `TrainerRealWebView-r4`
experiment found lower helper-only CPU with privately staged PowerShell 7
but no consistent lifetime improvement. Its runtime bundle was about 111 MB
compressed and is not a default dependency or an established peak reduction.

When a local Trainer is not found, the public/GCM merge now accumulates
results without copying the growing output array on each append. Run
`tools/Test-TrainerCatalogMerge.ps1 -Measure` in PowerShell 7 for the isolated
comparison. Both arms use the current validation and normalization helpers;
the catalog rows are synthetic and already in memory. The December 6, 2026
run (4096 rows per input, 6144 output rows) preserved all output rows and their
order and allocated 300.3-302.2 MB versus 449.4-453.3 MB in six alternating
pairs. Process CPU and wall time each improved in only four of six pairs.
This demonstrates lower managed allocation, not a qualified CPU or peak win.

The merge also reuses each GCM row's normalized key for the final append
pass, avoiding a second normalization without changing row order or the
duplicate-name policy. Run `tools/Test-TrainerCatalogMerge.ps1 -KeyReuseOnly
-Measure` to keep the list optimization in both arms. In the same 4096-row
fixture, ordering and content matched, and managed allocation was about
14% lower in every pair. CPU was lower in three of six pairs (one tie),
and wall time was lower in five. This does not establish a stable CPU or
whole-tree peak benefit.

The Steam appearance manifest experiment used one bounded byte snapshot for
hashing and decoding instead of rewinding the locked stream on a cache miss.
On the same bundled manifest, the two functions produced the same 43 entries.
In six alternating pairs of 200 forced parsed-cache misses, process CPU was
lower in three pairs and wall time in one. In six pairs of 1000 cache hits,
each metric was lower in only two pairs. The candidate was withdrawn; this
was not a cold process or a whole-tree startup comparison. The render-plan
fixture retains coverage for BOM handling and rejection of oversized indexes.

For a bounded filesystem diagnosis, explicitly select `-ProfileMode FileIO
-FileMode`. `YmccCpuFileIo.wprp` records CPU samples, scheduling and file
operations with selected operation stacks in a 128MiB collector pool. The
profile is file-only; the capture refuses this mode without `-FileMode` and
passes the same logging mode to WPR's profile-details query. This mode has
greater observation cost and is for attribution only. Check lost events,
actual retained windows, process/thread identity, filename resolution and
stack availability separately. Operation counts are not CPU durations; an
old executable still requires its own source/symbol evidence. The default
Samples/Scheduling/Rog recording selections, identity checks, duration limits
and owned-instance stop behavior remain unchanged. This adds no application
entry point, startup integration or shipping payload.

To correlate file operations with covered host peaks, capture with
`-PeakSweep -ProfileMode FileIO -FileMode` and replay with
`--peak-sweep <capture-root> <fresh-output-root> --file-io`. This opt-in
requires the FileIO capture receipt; default replay rejects it. The reader
groups create, read/write and information events on the leading scheduled
thread by trace-reported path and operation, keeping unknown paths empty.
Counts represent joined initiation events, not completed operations, disk
accesses, or CPU durations. Default Scheduling bounds were reproduced on
an existing complete CK3 arm after adding the FileIO option.

Append `--host-all-stacks` after `--file-io` to also write
`HOST-STACKS.json` with `hostStacks.fileIoThreads`. Each row groups joined
file initiation events and independently sampled stacks by host thread
instance over the held interval. The two sets are not paired event by event.
Use a fresh scratch output and remove it after extracting the compact
findings; no ETL copy is needed. On the saved CK3 FileIO trace, `PEAKS.json`
was byte-identical with and without this addition. A saved Scheduling trace
also produced identical peaks in default and standalone host-stack mode.

CK3 checkpoint (`CK3-FileIo-0d7374a6`, original YMCC PID 36184): the
matching 0.0.45 export resolved 212/212 distinct YMCC RVAs from FileIO
threads. Thread `44812#1` had 23 each of Create, QueryInfo and Read for
`yeman-settings.json`. Six sample weights contained the full chain
`gamepadEvalImpl` -> `nativeKeyboardShortcutsEvaluate` ->
`nativeKeyboardShortcutsRefresh` -> `ymSettingsSectionView` ->
`ymSettingsReadRawInto`. That verifies one sampled caller, not ownership of
all 23 reads or a per-call cost. It is not an EXE lookup from simulated
mouse. The current refresh shares a 400 ms throttle and intentionally reads
current bytes under the settings guard before primary/backup selection; the
cache reuses the parsed document, not stale bytes. No redundant fresh read
within one refresh was established, so do not skip those checks based on
these counts. This replay does not establish an installed peak reduction.

The installed v0.0.46 checkpoint (`V46FileIo-3c046d08.json` in the
YmccPeakIndex evidence directory) captured 10.013 s without a qualified
foreground game. Four held host thread instances recorded 33 settings
file read initiations (23, 5, 3 and 2), with the same totals for Create
and QueryInfo. The replay lost no events but marked the interval partial
(0.105 CPU-ms unbound). The 25 ms observed host peak was 2.8001 CPU-ms.
The release image lacks the exact private symbol binding: the 23-read
thread is not attributed to the old shortcut caller just because its
count matches. No rate, per-read cost or redundancy verdict transfers
from the old CK3 run. The single trace and replay outputs were disposed
after checking the compact receipt.

The monitor's valve reconciles the policy epoch before reading fresh
recognition files. Matching metadata alone cannot replace those reads, and
the target file has a separate heartbeat for legacy readers. A narrower
ASCII UTF-8 validation shortcut matched the original verdict and expected
API-call counts in 155,594 Windows tests. It was reverted: on the three
local rule files (6,398, 71 and 205 bytes; only the 71-byte file was all
ASCII), validator-only thread cycles rose in 7 of 8 alternating pairs,
with a median candidate/baseline ratio of 1.1164. Each arm validated the
three files 20,000 times in memory. No install change or peak run; the
temporary test and benchmark files were deleted.
<!-- /SCHEDULING-METHOD-UPGRADE-20261102 -->


<!-- HELD-HANDLE-LIVENESS-20261103 -->
External collectors open QUERY_LIMITED_INFORMATION | SYNCHRONIZE and use zero-time WaitForSingleObject on the held process handle after reading counters. WAIT_TIMEOUT is live, WAIT_OBJECT_0 is exited, any other result is rejected. GetProcessTimes exit FILETIME is a diagnostic only: Microsoft defines it as undefined while the process is alive. New numeric summaries and trace finalTargetIdentity record explicit wait evidence. Offline readers retain legacy raw counters but do not promote exitTime=0 alone into confirmed liveness. The manual PreciseCpu --self-test-liveness mode covers this boundary without repeating the original20 scheduling cases. This source-only developer-tool repair does not ship, start a monitor or change historical measured CPU peaks.
<!-- /HELD-HANDLE-LIVENESS-20261103 -->


<!-- CYCLE-WITNESS-20261103 -->
External stack captures also record optional QueryProcessCycleTime cumulative process cycles as decimal strings, success/error state, and QPC bounds around the sequential counter reads. This adds no process enumeration, thread sampling or product runtime entry. Cycle counts include kernel and user work but are never converted into milliseconds or CPU percentage; CPU timer behavior can vary with hardware/frequency. A failed optional cycle query remains unknown/null and does not become zero work. Existing GetProcessTimes trigger arithmetic and old captures stay unchanged. A new capture can only support its own selected window, never retrospectively explain another run peak.
<!-- /CYCLE-WITNESS-20261103 -->


### Simulated mouse foreground EXE work (2026-12-07)

Explorer, Windows shell and Start11 path checks now compare an exact root
and suffix without constructing temporary joined paths. Case, empty roots,
full-path admission and the Windows Start-menu suffix rule are unchanged.
MSVC x64: 7,698 desktop mapper/policy checks passed, including comparison
against the original joined strings and both Start11 variants. The direct and
queued foreground fixtures passed 771 and 13 checks. The direct fake-WinAPI
fixture's 120 stable observations used one process open and one image query;
that is a fixture call count, not a live CK3 rate. The owned OBJ, EXE and
build scripts were removed. No mouse candidate was deployed or CPU-timed.

The observer now derives the desktop and Explorer flags from one path
classification. Explorer previously repeated its exact path check after
the desktop match; other Windows shell matches repeated a failed Explorer
check. The updated desktop fixture passed 8,193 checks, including 495 new
flag comparisons against the joined-path reference. The foreground fixtures
again passed 771 and 13 checks with the same fake read counts. Compiler
outputs were removed. This removes comparisons, not Windows image reads.

The Start11 foreground check now identifies its executable suffix once and
compares the remaining exact prefix with the two Program Files roots.
Windows Start still requires the shell verdict and short-circuits before
root resolution. The mapper passed 13,152 checks, including old-result
equivalence and lazy-root admission; the extracted production wrapper
passed MSVC syntax checking. No process query, detection interval, or
input route changed. This local check does not measure installed peaks.

Auto mouse now looks up the static game-library executable names in a
compile-time index instead of running the wildcard matcher across every
literal on a miss. Wildcard rules still use the original matcher, and the
first exact match (Steam) retains a direct fast path. Manual mode, game
and emulator precedence, and the public catalog order are unchanged.
The native desktop mapper passed 14,018 checks, including every catalog
entry, near misses, and a mixed literal/wildcard control. An isolated
MSVC `/O2` leaf benchmark (11 alternating pairs per input group, same
results checked) showed median paired thread-cycle ratios about 0.23
for ordinary misses, 0.24 for a mixed set, and 0.40 for a first-entry
Steam hit. The first draft without the Steam shortcut regressed that
hit (about 1.79). These are local matcher cycles, not any change to OS
image-query counts or installed CPU peaks. Compiler scratch was removed.

Manual On was evaluated separately: folding the whole basename once and
sharing the literal part of the Auto index (with exact matches in the
wildcard tail) passed the frozen-main application boundary fixture
(473 checks each in Checked and Optimized). The live worktree fixture
compile was blocked by its missing port for a parallel UI setting;
the selected foreground consumer was byte-equivalent after newline
normalization. A local MSVC `/O2` leaf comparison used 11 A/B/B/A blocks
per group and checked matching results. Median candidate/original thread
cycles were 1.88 for ordinary misses, 1.21 for a Steam hit, 1.19 for other
library hits and 2.42 for mixed-case names (wall ratios 1.88, 1.16, 1.19,
2.46). Folding all characters up front is not a safe cost win over the
old short-circuiting comparisons. The Manual candidate was discarded;
Auto remains indexed. This comparison did not measure foreground Win32
queries, installed exposure, or CPU peaks.

`-Candidate AutoLibraryIndex0046` isolates this index in the controlled
Auto foreground campaign. The initial build used
`20261208-020406-mainline-fast` as A and replaced only two headers in B
with the exact `88137b9` blobs. The ordered include sequence was identical (1,818
entries); the catalog input and EXE/PDB layout were verified in each arm.
Both arms were built, but the first receipt callback had a PowerShell
variable collision. The repeated build recorded the seals and cleaned
its scratch. Only the compact receipt was kept:
`G:\YeManCC-Work\Testing\YMCC\Evidence\YmccPeakIndex-20261201\AutoLibraryIndex0046-Build.json`.

The private rollback drill passed all four cases without touching the
installation. The live runner's read-only preflight reached the scene
check and refused minimized CK3; no arm was installed or captured. Use
this selector with the same `-PeakSweep`, replay, focus plan and native
log options as `SharedForeground0046`, once CK3 stays restored when the
comparison window is in front. This test isolates the index, not the
Start11 or earlier name-processing changes.

The Auto campaign also checks persisted controller ownership before it
builds or swaps. The installed v0.0.46 host (PID 25780, birth
134411408747217460) had published `steamdeck_managed` with provider Steam
and no foreground identity. Its saved input target was SteamDeck with
both mapping and gyro enabled. The check-only run rejected this saved
profile without changing settings or starting WPR. A test profile must
leave the mouse to YMCC; a saved `auto` / `ymcc` pair alone is not enough.
The offline exposure reader also rejects explicit Steam ownership from
the held writer inside an arm, even on an unclassified or cached row.
Other writers and out-of-window rows remain excluded. Seven saved-owner
controls and 45 foreground-receipt checks passed. No live A/B was run.

The held-process image identity also retains one UTF-8 round-trip decode.
Start-menu, manual, and Auto policy readers reuse that decoded path instead
of decoding it on every cache hit. UTF-8 diagnostics, Auto's subsequent
lowercasing, and focus and birth checks stay unchanged. The direct (772)
and queued (14) foreground checks passed. The queued fixture observed two
conversion calls (size and fill) across two windows of one birth, then two
new calls after PID reuse, and covered a Unicode replacement character.
Mainline main.cpp passed MSVC syntax checking; no product link, deployment,
or live CPU measurement was performed. Temporary fixture files were removed.

Auto now normalizes the shared game target's path only when its PID and
birth match the foreground identity. Both consumers already require that
identity before comparing the full path. The target PID, current rules,
and final proof checks are unchanged; no process read is removed. The
desktop mouse fixture passed 8,193 checks and main.cpp passed MSVC `/Zs`.
No build was deployed and the live CPU effect has not been measured.

The matching-identity branch now borrows the immutable target path and folds
characters during one full-path comparison, without copying the path.
Classification and the final game proof share that match result; the final
live publication check is unchanged. The existing desktop mouse fixture
passed 8,199 checks, including mixed-case targets, distinct path separators,
and zero birth times. No additional fixture files or ETL were created.

Auto rule classification now copies only the executable basename, not the
directory prefix, before applying the original CRT case and suffix rules.
The desktop fixture passed 8,202 checks, including a long path and mixed or
trailing separators. Mainline main.cpp passed MSVC `/Zs`; the fixture OBJ,
EXE and scratch directory were removed. No installed peak was measured.

The two non-inspecting branches in `mouseModeObserveForeground` do not
query the EXE. The inspecting branch queues the foreground read and reuses
its result within the window/PID/focus epoch/boundary/mode key. A prior
image fact can survive a key change only after a held process matches the
prior birth. The game-discovery snapshot acts as an Auto retry hint, not a
substitute for that proof. Game inventory still reads candidate paths for its own
qualification and can inspect the same CK3 process; no live overlap rate
was measured. Steam wallpaper shares the foreground wake hook
but has a separate image proof behind enabled, known Big Picture and matching
window-surface gates. This is a potential overlap on qualifying Steam
windows, not evidence of frequent reads while CK3 stays in front. No such
consumers, polling intervals, retries or acceptance rules were changed.

An installed 0.0.45 counter baseline used YMCC PID 12476, birth
`134410609819261551`, and the unchanged on-disk EXE hash `9C919BEF...945E`.
CK3 PID 21456, birth `134410573419326484`, owned all checked foreground
boundaries. Over 12.046 s, the collector read 36 held initial threads in
108 complete buckets with no admission or CPU timer read failures. The
highest reported timer bucket was 15.625 CPU-ms. TID 51824, birth
`134410609830037985`, led several high-cycle buckets, including 31,850,530
of 37,062,130 cycles in a 108.244 ms bucket whose CPU timers read zero.
The later YMCC `MainWindowHandle` lookup returned TID 48644, not 51824.
The thread's work remains unattributed: these are quantized host counters,
not process-tree ETW peaks, EXE call counts, or a mouse candidate comparison.
No new trace, installation change, or runtime setting change was made.

A separate 12.096 s Samples trace on the same installed host and CK3
generations passed all 45 periodic foreground checks and the final check.
The replay reported zero lost events and matched 145 host samples, 39 on
TID 51824. `Read-OverlaySteadyStacks.ps1 -ThreadId` limits the native RVA
ranking to that thread without changing the host counts. The default report
was unchanged and a TID with no matched samples was refused.

The exact 0.0.45 export EXE and adjacent PDB resolved all 100 selected
addresses. The Steam GameLink worker entry appeared in 36 of the 39 samples;
`SleepSteamRecovery::liveRequest` appeared in 18, and
`nativeSteamGameTrackerReadFresh` in 10. These counts overlap and are not
request rates. They direct the next deduplication check toward Steam GameLink
status requests and tracker reads, not toward changing mouse EXE polling.
The temporary trace was 23,592,960 bytes, SHA-256
`13eb57e048ce1351b105252010b475b8242042c546c96d0a8586d6d0468a5ded`.
Only this summary is retained. WPR returned to idle; neither application
was restarted or replaced.

Within one fresh Tracker log parse, the running-list and process-lifetime
projections now share the incoming row's normalized executable path. An
eligible binding also reuses the selected path key within that parse. The
original source read, limits, identity conflict rules and Steam status
request cadence are unchanged. The MSVC observer fixture passed 101 source
projection checks (including equivalent and conflicting repeated paths) and
20 fresh GameLink checks. No real Steam operations or installed CPU
comparison were run.

The generic Steam Live request builder now reserves the full expression size
before appending the embedded script and serialized arguments. The dedicated
mode-read fast path, packet serialization, deadline check and endpoint checks
are unchanged. The MSVC transport fixture matched the original outgoing bytes
in 15 cases (62 reported checks, no real Steam operations). This verifies the
wire format, not installed CPU savings.

Tracker inventory updates now reuse the first map lookup for insert or
replacement. Final projection moves completed rows instead of copying them.
The separate scope limits and conflict rules remain unchanged. The MSVC
fixture passed 102 projection and 20 fresh-read checks, including a
running-list remove/re-add whose conflict differs from the lifetime view.
No real Steam operations or installed CPU comparison were run.

An isolated MSVC `/O2` comparison built the Git baseline parser (blob
`dd99b1f0`) and the two Tracker deduplication changes into one executable.
Both scopes matched field-for-field on two synthetic inputs. Each input
used six alternating A/B and B/A pairs. With 3,601 add rows plus remove
rows (80 parses per arm), candidate/baseline ratios were 0.843-0.858 wall
and 0.839-0.857 process cycles. With 22,000 unrelated rows and 23 add rows
(160 parses per arm), ratios were 0.884-0.892 wall and 0.884-0.893 cycles.
This measures only parsing and result disposal, excludes I/O and Steam
transport, and does not establish an installed CK3 CPU peak reduction.

The existing 0.0.45 steady-state builder and recorder admit an explicit
`-Candidate GameLinkTracker` selection. The Tracker build copies the frozen
Native and capabilities sources to one private tree; the selected tracker
header is the only product source replaced in arm B. The first mirror
attempt failed on duplicate headers through capabilities; after copying
that sibling tree both arms linked and sealed with the same 1,810 include
events. The loaded-header path was private in both arms and frozen Native
includes were absent. The scratch tree and both test binaries were removed.
Tracker is admitted only for the existing steady `AAABBA` flow, not
startup. On December 7, `TrackerSteady-47cb1d691f64` stopped after the
first A launch failed the CK3 foreground check; no ETL was saved and the
actual foreground PID was not recorded. The original install was restored.

`TrackerSteady-6b07fb9c0da2` used the existing `--minimized` flag for
both arms and captured all six windows with the same foreground CK3
instance (PID 21456, birth 134410573419326484). The foreground and image
gates stayed unchanged. The native lifecycle log, joined by each YMCC
PID and birth and the same CK3 identity, reported one Tracker result per
arm before its measured window: `ambiguous`, with `trackerExact=false`.
This confirms a read in each arm's lifetime, not a successful association
or the number of reads inside the counter window.

The host-only counter comparison did not pass. Right/left CPU-time and
cycle-rate ratios were 2.932/1.263 for A/A; A/B was rejected because arm 3
had a 648.29 ms counter gap (limit 600 ms); B/A ratios were 1.246/0.943
and disagreed in direction. These counters and approximate one-second
host peaks do not establish a whole-tree peak reduction. Keep the isolated
parser result separate. For a follow-up, first qualify an unambiguous
Steam association, then compare both directions against A/A variance.

Both original install hashes matched after rollback, the original YMCC
restarted, and WPR was idle. Stack replay verified and deleted all six
ETLs (159,383,552 bytes); the build scratch tree was removed. Keep the
small `STEADY.json`, `STACKS.json`, and `ETL-CLEANUP.json` receipts, along
with the rejected first launch receipt. Two existing legacy overlay
counter reports still read back byte-for-byte apart from trailing newlines.

The December 7 follow-up replayed the 506,847-byte Steam GameProcess log
(SHA-256 `2badf519ed3472990f636035930c0b02e79e03276a4e71697d3a7d9aa25c11d5`).
For the same CK3 PID, line 6929 adds AppID 1158310; lines 6931-6932 remove
it from the running list and report `Game ... going away`, not the
explicit `AppID ... no longer tracking PID` record. Line 6933 adds AppID
480 within the same birth window. The original parser and current parser
both return running-list `tracked:480` and process-lifetime `ambiguous`.
This identifies the source of the refusal, not why Steam changed the ID.

The separate `trackScopes` binding scan used with precomputed inventories
now reads row and timestamp views and lazily normalizes the selected path
once per call. It does not change source reads, byte limits or recognition
rules. Against baseline blob `b3c1fc81`, MSVC `/O2` matched all five binding
fields in both scopes across 3,004 comparisons (the live log replay,
3,000 deterministic row sequences and three byte-budget boundaries).
On the live log's 6,936 lines, twelve alternating pairs of 1,200 scans
each gave candidate/baseline ratios of 0.365-0.427 wall and 0.366-0.427
process cycles. This measures only the binding scan and result disposal;
it excludes I/O, the inventory and whole-process CPU peaks.

The combined binding/inventory parser now moves the decoded row into the
last active scope and copies it only when both scopes need a row. Each
scope still computes its own sticky conflict. Byte-identical row paths
skip normalization in that comparison; differing spellings still use the
original normalized comparison. The existing source-projection and fresh
GameLink selectors passed, including divergent scope conflicts and the
fresh source-read checks. The first Fresh launch reused the prior selector's
directory and failed before its assertions; the same EXE passed in a fresh
directory. The test tree and copied log were removed.

With the same 6,936-line CK3 log, both bindings and all inventory fields
matched the frozen 0.0.45 parser, including the one running-list row and
three lifetime rows. Current string and string-view inputs both matched.
Ten alternating pairs of 360 combined scans each gave current/frozen
ratios of 0.836-0.940 wall and 0.836-0.943 process cycles. These ratios
cover all combined-parser changes since the frozen version, not the row
move in isolation. This replay does not qualify the ambiguous live scene
or establish a peak reduction.

The updated build-only pair pins both Tracker headers in each arm and
changes only those two product headers in B. Both arms linked and sealed
with the same 1,810 include events in order. The private tree contained
both selected headers; neither arm included frozen Native headers. The
build outputs were removed. No candidate was launched or deployed.

The foreground-qualified scheduler A/A in `CK3-ForegroundPeakAA-20261207-02`
used the same installed host (45312) and CK3 (21456) for two ten-second
windows. Wrong foreground birth was refused before output creation. Both
windows kept 42 matching foreground samples; maximum gaps were 273.26
and 264.45 ms. Replay found zero lost events and zero unobserved CPU-ms,
but 83.62 and 58.40 unbound CPU-ms, respectively. These are partial
observed peaks, not complete tree baselines. The disposable comparison
refused both traces; they remain for the ownership-gap investigation.

Offline follow-up: the original gap was entirely process-lifetime joins,
not missing PID observations. The reader now binds a run crossing a
process-stop event only when the model closed it with the same thread/PID
on the actual switch-out and the index contains one matching lifetime.
It does not extend the indexed lifetime or bind a new switch-in after
stop. Replaying the same ETLs restored 18/15 runs (52.2107/52.9490 CPU-ms).
The remaining 10/1 runs (31.4124/5.4493 CPU-ms) still fail the lifetime
join, so neither trace qualifies for complete comparison or disposal.
All four leading host peaks in each trace stayed unchanged. See the small
`PROCESS-STOP-REPLAY.json` receipt in the same evidence directory.

The replay also reports `hostPeakBounds`. For each width the lower bound
maximizes only bound host residency, including known portions of partial
windows. The upper bound separately maximizes host residency plus all
unobserved and unbound residency, conservatively assigning every such
interval to the host. Overlapping runs on a CPU suppress these bounds.
These are bounds on the held host under the replay's ownership model, not
on the process tree or on repeat-to-repeat variance. The original peak
ranking, incomplete status, and disposal requirements are unchanged.

On the same two ETLs, the A1 host bounds at 10/25/100 ms were
7.8867-16.5341, 9.4110-18.0584, and 10.4131-25.3573 scheduled CPU-ms.
A2's bounds
coincided at 8.67, 9.93, and 10.99 CPU-ms (rounded). A1's uncertainty
overlaps A2 at each width; this A/A is not a complete or stable acceptance
baseline. The compact `HOST-PEAK-BOUNDS.json` records exact values and
trace digests. No new ETL was produced.

`TrackerPeak-b6008d1b4720` completed the six-arm `AAABBA` swap with
the same foreground CK3 instance and restored the original installation.
All arms replayed with zero lost events and zero unobserved CPU-ms, but
each still had unbound scheduling (0.45 to 59.32 CPU-ms). The candidate
was lower in the A/B order at all four widths. In reverse order, the
candidate was higher at 10/25 ms and the 100/250 ms difference bounds
included zero. The A/A control itself differed by 4.09 CPU-ms at 100 ms.
This is not a repeatable installed peak improvement. Exact writer and
game identities matched one ambiguous, unlinked Tracker publication per
arm before sampling; no same-game Tracker publication appeared inside the
windows. Those logs do not count in-window reads. The partial traces stay
out of disposal; temporary builds and replay output are disposable after
the compact `PEAK-COMPARISON.json` receipt is verified. Do not repeat this
swap just to obtain a favorable order; isolate a confirmed hot operation
before recording another candidate.

In the highest observed 10/25/100 ms host windows, scheduled host CPU-ms
were 7.69/8.48/10.01 and 8.67/9.93/10.99. The same host thread (53924)
led all six. Exact export symbols mapped its matching samples to Steam
GameLink in every window, including Tracker fresh reads and Steam status
requests; no simulated-mouse foreground reader was identified in those
samples. Window samples overlap and are not invocation counts. No candidate
was run in these windows, so no installed improvement is claimed.

For an offline host-wide stack check, append `--host-all-stacks` to
`--peak-sweep <capture-directory> <fresh-output-directory>`. It writes an
optional `HOST-STACKS.json` for the held YMCC host, using the same
instance and running-thread join as peak stacks. Keep this output in
scratch; the default `PEAKS.json` was byte-identical with and without the
option on both saved CK3 A/A traces.

Replaying those two ten-second windows found 136 and 126 host sample
events, with four and one unjoined, one missing stack each, and three and
four truncated stacks. The exact 0.0.45 export resolved 269/269 and
263/263 native RVAs. One sample in the second trace reached
`desktopMouseObserveIdentity` on the cached `Context` return (export
`main.cpp:73877`), with string copy/allocation on top. Neither replay
identified a foreground EXE query or JoyXoff state-readback stack.
GameLink appeared in 33 and 34 samples, and `gamepadReadStateUnlocked`
was the first native frame in 17 and 11. These are sample counts in this
scene, not invocation counts, and missing, inlined or unsampled work is
not excluded. A sampled cache copy does not justify changing EXE cadence.
The next attribution should separate the controller read callers and
their actual API work before changing their already shared scan schedule.

The same windows resolve 24 and 21 stacks containing
`gamepadReadStateUnlocked`. The BUS timer accounts for 17 in each window;
the 50 ms `GP_STATE_FALLBACK_TIMER_ID` UI path accounts for 7 and 4.
The frozen `ymccXInputGetState14` call site with an `xinput1_4` frame
accounts for 13 and 8 BUS samples, and 2 and 1 UI samples. The UI virtual
snapshot and publication comparison together account for 5 and 1 samples.
These are sampled paths, not counts of reads, repeated packets, or input
edges. The current code already shares empty-slot discovery across callers,
but both still read connected slots. Do not skip the UI read based on the
timer alone: the UI currently reads and evaluates edges under one lock.
Use the existing caller/slot counters to qualify a matched run; a packet
overlap check must additionally distinguish slot identity, API result, and
button edges. No new trace was recorded for this attribution.

The current canonical XInput success branch was compiled in an isolated
MSVC `/O2 /W4 /WX` probe. With a stand-in API holding packet number 7,
the second read supplied a different button state; a packet-only skip
failed that assertion. The same probe refused stale bytes on a failed
call and admitted a successful neutral frame. This is a counterexample
to a packet-only rule under the tested inputs, not evidence that the
installed driver emitted those inputs. The older R122 runner no longer
binds its original function signature; widening its anchor exposed
missing newer desktop-mouse and Win5 fixture dependencies. That partial
runner change was withdrawn. No product sampling rule was changed.

The UI gamepad publication guard now tests its existing scalar and pad
conditions before comparing the virtual-output JSON. Snapshot collection,
protection edges, and publication rules are unchanged. MSVC Release and
Checked each matched all 32,768 old/new predicate decisions using live
and disconnected rows, locked and unlocked protection, and unchanged,
expiry-only, type-changed, and state-changed JSON. The synthetic matrix
entered the JSON comparison 512 times before and 24 times after; this
is a path count, not a field frequency or CPU improvement. The existing
transition-status runner located the moved expression but its broader
fixture did not compile against current desktop-mouse/lifecycle ports.
The existing runner then passed after fixing its function extraction (the
forward declaration's `={}` is not a function body) and updating its
configuration and no-device desktop-mouse stubs. Release and Checked each
passed 2 selected cases and 1,067 assertions: expiry-only changes under a
valid lock and steady status without extra Host blocking or publication.
Both profiles rejected the `raw-publication-equality` mutation in the
expiry-only case. Source inputs did not change during the run. The full
matrix, frontend, hardware, and live CPU measurement were not run. These
results are not a whole-product build or evidence of a field CPU reduction.

An isolated MSVC Release comparison compiled the HEAD and working-tree
guards into one executable with the current JSON comparator. The condition
terms matched apart from order. Using synthetic prebuilt snapshots, fixed
non-pad fields, and 15 alternating ABA/BAB triples of 30,000 calls per
arm, median candidate/baseline thread-cycle ratios were 0.991 for unlocked
steady input, 0.309 for an unlocked button change, 0.998 for locked
expiry-only change, and 0.073 for a locked expiry-plus-axis change. Both
orderings agreed on the two changed-pad paths (15/15 wins each); both
guards returned the expected decision in every timed arm. Steady and
expiry-only costs were close to baseline. This measures the isolated guard
with constant stand-in fields, not snapshot construction, publication,
or input cadence. The two existing CK3 windows aggregate snapshot and
comparison at only 5 and 1 samples, not an isolated comparison share.
Keep the source change; defer a standalone build and field trace for it.
Generated probe SHA-256: `551dcd26a44437610e5522657b701f1eec710b5462a39df459133ed47e8bc53e`.

GameLink fresh and original tracking now pass the existing Tracker member
list directly into the native-primary join. This removes a transient row
vector and one full copy pass at each join while retaining every AppID/PID,
the completeness flag, and the shared verdict logic. Legacy callers still
use the original inventory wrapper. Source requests and freshness checks
are unchanged. The existing observer fixture compiled the production join
and original tracking body; its focused fresh GameLink run passed all 20
checks with 15 game-log and 15 console-log reads, including distinct scopes,
single-member fallback, multi-member rejection, and cancellation during
read. Original tracking was compiled but was not run by this selector.
No real Steam request, installed build, or field CPU test was performed.

The two GameLink joins also now borrow the already-owned native-primary
inventory instead of cloning its console-derived map into a temporary
`NativePrimaryRead`. The result still owns its log metadata and the legacy
wrapper still produces the same verdict. One `-TemporaryGameLinkJoin` run
compiled both paths, passed the 20 fresh checks (15 game-log and 15 console-log
reads) and ran the 6 original native-observation cases (33 assertions).
Those cases include exact GameID and primary admission during suspend,
revocation, held game exit, and missing console. The first runner attempt
only executed fresh because private-directory setup was misplaced; the
corrected run executed both groups and removed its private directory on
success. No real Steam request or field CPU measurement was performed.

An isolated MSVC `/O2` comparison used the baseline verdict from
`e139653cf1a1beb450fbc752279e31e8ec5dfa2d` with the fresh route's old
copy-and-reserve pattern, and the current borrowed-input verdict. The
prebuilt inputs had 1, 32, or 512 distinct rows in each inventory. Baseline
and candidate JSON matched for the tested app/PID combinations. Across 15
alternating ABA/BAB triples per size, median candidate/baseline thread
cycle ratios were 0.991, 0.503, and 0.066 respectively. Median cycles per
join went from 12,696 to 12,574; 22,588 to 11,354; and 183,247 to 12,159.
The first probe aborted on its own incorrect JSON field-count assertion;
only the corrected, completed run is timed here. Probe source SHA-256:
`d678682ee4fa5ce979dee884102f71cb0b1d079ed504d082f18cbf3e095201ff`.
This measures projection, verdict JSON and disposal, excluding source
collection and parsing. The existing CK3 A/A traces do not identify the
inventory sizes or isolate join cost, and have partial interval coverage.
Small-inventory savings alone do not establish a measurable peak change.
The console parser marks the inventory incomplete above 32 distinct rows,
so the symmetric 512-row case is synthetic stress only. A separate read-only
projection of the local CK3/Steam logs on 2026-12-07 at local 06:28:13 used
Steam PID 48812/birth 134410534464585602 and CK3 PID 21456/birth
134410573419326484. The same production parsers reported complete inputs:
506,847 game-log bytes, 4,007,467 console bytes, 1 running-list row, 3
lifetime rows and 2 native-primary rows. Running-list binding was tracked;
lifetime binding was ambiguous. File size, mtime and identity metadata were
unchanged across this read, but it was not a production transaction or a
sample of the previous peak windows. No raw logs were retained. These
small inventories do not justify a standalone installed A/B for the join;
prioritize the already-sampled source collection/parsing or Steam transport.

The native-primary console parser now counts physical line breaks only
when an accepted row needs a line number. It still scans the same bytes
for markers and validates malformed records and limits in the same order.
An isolated MSVC `/O2` comparison matched complete results and physical
line numbers in 147 synthetic cases, plus two windows on a read-only
4,007,467-byte local console snapshot. With the Steam-birth window and
two accepted rows, the median thread-cycle ratio was 0.998. With a
later cutoff excluding all records, it was 0.859 (15 alternating ABA/BAB
triples of 64 parses per arm per window). This is an isolated parser result,
not installed peak data. The existing disposable fixture passed 21 fresh
checks, including a new physical-line regression, and all 6 original
observation cases (33 assertions); fresh game and console reads stayed
15 each. The wake-admission source check passed 85 checks. Temporary
build outputs were removed and raw console logs were not retained.

Combined Tracker parsing now reuses the unsigned value from AppID decoding
when projecting the same token as a full GameID. This removes one decimal
scan per admitted inventory add. Raw spelling, normalization, the full-ID
type test, overflow rejection and source scopes are unchanged. The existing
disposable GameLink run passed 22 fresh checks, including leading zeros,
signed aliases, exact shortcut IDs and overflow, plus 6 original observation
cases (33 assertions). Fresh reads stayed at 15 per log and generated files
were removed. This is a removed-work count, not an installed CPU metric.

Original-target GameLink observation now builds the selected binding and
both source inventories in one pass over the same game-log lines. The
source view still owns the lines and both inventories; public source reads
without an original target still use the previous path. No read, cache,
scope, console boundary, or process admission was added or removed. The
combined projection is computed before the existing post-read current check
and discarded if that check refuses it. The existing disposable fixture
passed 23 fresh checks, including seven direct comparisons against the
previous two-pass path (empty, tracked, ambiguous, remove/re-add, drop,
reset, and capacity overflow), plus all 6 original observation cases
(33 assertions). Both fresh read counts remained 15; the private output
was removed. No full-product build or installed CK3 peak test was run.

A read-only MSVC `/O2` comparison used the same local Tracker snapshot
for both original-target projection paths: 506,847 bytes, 6,936 lines,
1 running-list row and 3 process-lifetime rows. Inventories and selected
bindings matched, including tracked versus ambiguous across the scopes.
Across 15 alternating ABA/BAB triples of 128 projections per arm, median
candidate/baseline thread cycles were 0.697 (15/15 wins), approximately
2.60M to 1.81M cycles per projection. This excludes file I/O, line splitting,
and console processing. The existing steady CK3 stack evidence identifies
fresh reads, not this original-target path. The frozen GameLinkTracker A/B
builder also does not select `steam_game_tracker_facts.h`; do not use it
unchanged to claim an installed effect for this change. The probe artifacts
were removed and no copy of the input log was retained.

Fresh Tracker projection now iterates the held log bytes directly instead
of creating a vector of line views and then scanning it for the byte budget.
The selected binding carries the raw ID's byte offset and parsed value;
startup handoff still materializes the original line list on ParserUnknown.
The existing disposable fixture passed 23 fresh checks and 6 original
observation cases (33 assertions). The projection comparison covered ten
inputs, including CRLF, blank lines and both sides of the byte limit.
Game and console reads stayed at 15 each. An MSVC `/O2` comparison of fresh
projection including line splitting on the same 506,847-byte, 6,936-line
local snapshot matched both bound scopes and inventories, with median
thread cycles of 1.90M versus 1.79M (ratio 0.942, 15/15 alternating triples
of 128 projections per arm). This excludes file I/O, console processing,
and startup handoff. Temporary output was removed; no log copy or ETL was
retained. Installed CK3 peak impact remains unmeasured.

The GameLink discovery and pre-bind Tracker calls intentionally do not
share a result: the second `RunningListAndProcess` request happens after
the client/game pins, and can refuse a change between checkpoints. The
active round separately requests `ProcessLifetime` evidence before the
Steam UI transaction. The existing fresh fixture requires a second
physical game/console pair even for an otherwise equivalent post-pin
call. Do not collapse those requests or substitute cached authority.
Within each admitted read, `observeImpl` now consumes the immutable
binding projection directly rather than copying its status and timestamp
into a temporary `Binding`. The sealed snapshot still owns its original
fields. `-TemporaryGameLinkJoin` passed 23 fresh checks (15 game and 15
console reads) and 6 original-scope cases (33 assertions), then removed
its private outputs. This eliminates a source-level copy, not a file read;
installed peak impact was not measured.

The frozen native pair builder now supports the build-only selection
`GameLinkFreshProjection`. Both arms share the same two pinned Tracker
parser headers. A reverses only the three fresh route expressions in the
pinned `steam_game_tracker_facts.h`; B uses the current header. The
original-target route and the remaining frozen inputs are shared. The
12-pin preflight passed. Both complete native builds linked, embedded the
manifest and passed the EXE seal with the same 1,810-entry include order.
A/B EXE SHA-256: `bbab20f583b4e31b9c46e4b9f30adbc5e4ea346fc080058ab03f0fb57a987a6f`
and `00efcf3e433448b340c978d21ebe9baf7f08713324b25d9d54c68fc3ff4ecc08`.
The build directories were disposable. The installed slot was not changed:
the current shell is not elevated, and the existing recorder/replay
contracts still admit only their earlier candidates. This is a complete
native build check, not a runtime or field acceptance.

`Measure-OverlaySettings0045Steady.ps1 -Candidate GameLinkFreshProjection
-PeakSweep` now uses the same minimized scheduling and slot rollback flow
with a separate `TrackerFreshPeak-` directory. Its arm receipt records the
fresh route header and both shared parser headers. The peak reader requires
the shared hashes to match across arms and the route hashes to differ.
Read-only preflight passed the sealed install, CK3 process generation,
idle WPR and all 12 build pins, but reported `Admin=false`. A synthetic
six-arm receipt test accepted the matched inputs and rejected shared-header
drift, identical A/B route headers and a missing digest. The old reader's
output fields matched its existing six-arm archive (excluding the archive's
additional annotations). No real capture or installation change was made.

### CK3 installed-slot fresh projection result (2026-12-07)

Standard RunAs passed the administrator preflight. `TrackerFreshPeak-ee15d46d9b9b`
completed `AAABBA` with the same foreground CK3 process (21456, birth
134410573419326484). The sealed original installation was restored and the
original YMCC restarted; WPR ended idle. This supersedes the earlier
non-elevated, no-capture status above.

| Window (ms) | A/A drift | A/B delta (B − A) | B/A delta (B − A) |
| --- | --- | --- | --- |
| 10 | +1.342 | −0.033 | −0.059 |
| 25 | +1.179 | −4.148 | −0.060 |
| 100 | +3.377 | −1.851 | [−2.800, −0.061] |
| 250 | +1.541 | −3.575 | [−5.422, +0.853] |

Values are scheduled host CPU-ms, not CPU percentage. All six replays had
zero lost events and zero unobserved CPU-ms, but five had unbound scheduling
(0.66–18.02 CPU-ms). No window shows a reduction larger than the observed
A/A drift in both orders; the reverse 250 ms bound includes zero. The peak
acceptance is inconclusive. This does not establish in-window Tracker
linkage or a whole-tree reduction, or invalidate the earlier local parser
cost result. No product promotion or persistent deployment from this run.

`Testing/YMCC/Evidence/YmccPeakIndex-20261201/TrackerFreshPeak-ee15d46d9b9b`
holds `CAMPAIGN.json`, the verified `PEAK-COMPARISON.json` and six primary
ETLs (320.25 MiB total) for the inconclusive result. The sealed builds and
replay scratch were removed; no trace copies, archives or new fixtures.
Do not repeat the swap just to obtain a favorable result. The next useful
check is same-window path attribution using existing traces, without
changing EXE recognition cadence based on host peak bounds.

Offline attribution of the same six ETLs (no new capture) is in the compact
`PEAK-THREAD-MODULES.json` in that directory. It binds the first covered
host peak per width to the leading scheduled thread and its joined samples.
File-system/filter/volume modules appear on that thread in 19 of 24 windows:
all four widths in each A arm, three in 04-B and none in 05-B. Windows can
overlap; the module is a sampled stack frame, not a count of log reads or
proof that Tracker caused the peak. No exact symbols for these temporary
A/B images were used; the reader records their trace PDB GUIDs and ages.
Do not apply symbols from the restored export. For any future justified
swap, resolve only peak native RVAs while the sealed EXE/PDB still exist,
then keep the small symbol receipt instead of retaining the builds.

### Steam library local-program filter deduplication

`libraryLocalProgramExecutable` only uses the emulator outcome of the
shared catalog. It now normalizes the basename once, matches the same
emulator patterns, and reuses the name for exact tool rules. It no longer
scans the platform catalog for a result it discards. The special SAK
Squirrel path check and every outer enumeration/PE-read call are unchanged.
This is not a change to the foreground EXE observer or simulated mouse.

MSVC x64 `/O2` compared the actual header against the original function:
8,588 matching results under C and UTF-8, including ordinary games,
platforms, emulator patterns, exact tools, and SAK path lookalikes. Nine
alternating pairs of 120,000 calls on the same generated corpus had median
wall times 50.233 ms before and 19.873 ms after, with equal result checksums.
This is only the local filter, not library scan or installed peak acceptance.
The temporary source and binaries were removed; no new fixture or capture.

The worker now also reuses that pure path result within one
`scoreLibraryExecutable` assessment. If the initial classifier returned on
an exact helper/crash filename before evaluating the filter, the original
post-PE filter call still runs. The reuse holds both positive and negative
results and does not cross candidates, change PE reads or change priority.
Standalone classifier callers keep the same call contract.

A linked native comparison compiled the full worker translation unit and
compared all 12 candidate fields against the pre-change scoring logic:
63 matched comparisons across 21 paths and three depths, including six
with real PE version metadata. Sixteen paths supplied a filter result on
the first pass; five helper/crash early returns retained the fallback.
Temporary inputs and binaries were removed. This verifies per-candidate
scoring equivalence, not a timed full scan or CK3 peak acceptance.

### Simulated-mouse Auto classification: remove the second Context copy

`mouseModeObserveForeground` computes the same application flags without
making a by-value copy of the foreground context. The original foreground,
mode, rules, desktop safety and shared-game checks still run before the
flags and rule metadata are applied to the existing context. Rejection
still returns the original context with the same identity revocation.
No EXE query, retry, focus check, classification rule or input edge was
removed or rescheduled. This does not change the separate cached-context
return copy in `desktopMouseObserveIdentity`.

The Auto consumer now also borrows the decoded image while holding its
identity, rather than allocating a second full path when the current CRT
fold leaves it unchanged. Changed folds and the no-identity fallback use
local storage. The focused production-consumer fixture passes 11 checks
per build (Checked and Optimized), including cache/fallback context equality
and stale focus. The MSVC `/O2` fold-only comparison used the live CK3 and
Explorer paths after their normal initial fold: 10 alternating pairs of
440,000 calls per arm, with a median candidate/baseline thread-cycle ratio
of 0.7429. No sampling cadence or EXE identity check changed. No installed
peak result; temporary fixture and benchmark outputs were removed.

The existing native fixture's memory stub was brought up to the current
foreground-observer signature. Its focused `application-copy-boundary`
selection passed seven checks in each of Checked and Optimized on both
pre-change caller and candidate: shared game, ordinary app, wildcard,
platform, emulator, rejected foreground replacement and empty image. The
full fixture still stopped on `same-top-game-instance-foreground-disables`
after 123 checks in both candidate and pre-change caller; no full pass is
claimed. Temporary build/fixture outputs were removed. No installed CPU
capture or deployment was performed for this change.

A separate MSVC x64 `/O2` comparison extracted the actual foreground consumer
and reversed only the copy/publication hunks for the baseline. Both used
identical memory-backed inputs and compared complete `Context` values for
ordinary, focused game, platform, emulator, wildcard and stale focus. Per
48,000 calls, C++ `operator new` requests inside the consumer fell from
528,000 to 336,000 (four requests per call in this long-string fixture),
and requested bytes fell from 68,096,000 to 53,888,000. With counting off,
nine alternating wall-time pairs had median 59.140 ms before and 54.185 ms
after, 9/9 in the same direction. The wall loop includes identical input
setup and result consumption; no Win32 EXE reads, provider or installed
peak were measured. The first run was not qualified because the whole
`main.cpp` hash changed during the run; the result above is from the
follow-up that pinned the extracted function, fixture prefix and relevant
headers before and after. All temporary benchmark files were removed.

The installed-slot preflight found saved `mouseMode=on`, backend `ymcc`.
Do not use that scene to accept an Auto-only candidate. An observation of
the unchanged installed EXE (49168) and same CK3 instance (21456) matched
all 38 periodic foreground samples and the final check. `CK3-MouseManual-20261207.json`
under the peak evidence root records 121 joined samples, all 260 native
RVAs resolved with the matching export symbols, and zero reported event
loss. Steam GameLink, the input timer, and gamepad evaluation recur in
those samples; mouse samples include Deck proof and input offer but no
foreground image-query frame was identified. Counts overlap; this is not
negative proof of a call or a complete scheduling peak, and the saved
settings were checked at the endpoints, not an in-memory mode trace.

The first wrapper rejected a valid recorder field shape by reading the
foreground PID at the wrong JSON level; the corrected observation above
is separate. No setting, game process or installed binary was changed.
WPR returned idle; temporary ETLs and analysis outputs were removed, with
only the compact receipt for the corrected observation retained. No
Auto A/B was run. Next separate a reproducible manual-mode hot operation
from the recurring GameLink/input work before changing either cadence.

Shortcut context construction now borrows the effective input document and
copies only `outputTarget` and `gyroMotion`, as the returned context owns
those sections after removing their `revision` keys. This removes the full
input tree copy from the active temporary-override Deck check without
changing the saved-settings read, owner checks, or validation cadence.
The focused baseline comparison matched serialized context, Deck verdict
and runtime active state in 60 cases. The existing full override fixture
still fails `changed motion context retires temporary ownership` at the
same point in both arms (18 earlier passes). On the local input document,
eight alternating pairs of 10,000 in-memory active checks all improved;
the median thread-cycle ratio was 0.6346. Temporary outputs were removed.
The installed manual-mode scene does not prove an active temporary override
or a peak reduction. No settings or installed binaries were changed.

The read-only Steam Deck guard now compares the existing target/motion
objects to the saved shortcut context without cloning either object or
constructing JSON for the comparison. Only each section's top-level
`revision` is ignored, as before; session, owner, nested fields, saved
fallback and the separate state-retirement path are unchanged. The old
full verification stopped after 19 checks in both arms when it expected
the const guard to clear state. The corrected fixture verifies denial by
the guard and retirement by `effective()` separately. Both arms passed
645 checks, including the same 148 canonical-context differential cases.
On read-only local settings loaded outside the timed interval, eight
alternating pairs of 200,000 active guard checks (matching, revision-only,
target-changed and motion-changed) gave a median B/A thread-cycle ratio of
0.0788, eight wins. This excludes settings I/O and other host work. No
installed binaries, user settings or CK3 CPU acceptance changed.

Effective-input revalidation also shares the borrowed comparison. It
still copies the input for its owned result and invokes the retirement
hook before clearing; it no longer builds a second canonical JSON just
to test equality. Against `f6ed9ba`, both `/O2 /W4 /WX` arms passed 646
checks, including 148 effective-output, owner and retirement comparisons.
The first fixture run surfaced the baseline type error for a matching
non-object array; the test then verified that both arms preserve it.
Eight alternating 30,000-call pairs gave a median thread-cycle ratio of
0.5135 for an active override (8/8 wins), 1.0014 for inactive (4/8).
The timed calls include output creation/destruction but not settings
file reads. This is not an installed-host CPU peak result.

Native effective-input settings now keep the existing immutable section
view (or borrow the already supplied input) through output construction
and diagnostics, instead of copying a whole extra input tree. The
ordinary reader still takes its file guard, reads current bytes, and
selects primary/backup; supplying input still skips the read. An extracted
native-body fixture matched read counts, snapshot replacement, diagnostics,
active overlay, retirement and empty-input behavior. The startup observer
passed 58 checks; its standalone invocation needed the JSON include path
and suppression of the existing unused helper warning (C4505).
In eight alternating 25,000-call pairs using in-memory snapshots of local
settings, median cycle ratios were 0.3306 for supplied input and 0.3319
for the view path (both 8/8 wins). No actual reader I/O, installation,
or CK3 peak comparison was timed in that benchmark.

Auto mouse foreground classification now borrows the already CRT-folded
image basename and strips exactly one `.exe` in a view. The general
mixed-case classifier still uses the original normalization. Catalog and
custom-rule ordering, PID/birth/full-path game proof, and foreground
fences stay unchanged; no process-query cadence is changed.
`node tools/mouse_mode_policy_selftest.mjs <temp> --selected application-copy-boundary`
passed 253 checks each in Checked and Optimized against the isolated
mainline change, including 240 differential cases. The concurrent dirty
`main.cpp` checkout could not build the fixture because an unrelated
extracted slider shortcut references an unstubbed global.
The default full suite stops at check 123 (`same-top-game-instance-foreground-disables`)
on both the untouched baseline and candidate; this is not a full-suite pass.
In a local MSVC `/O2` classifier-only microbenchmark, eleven old/new/old
triplets of 160,000 calls per arm gave median thread-cycle ratios of
0.6376 on a mixed basename workload and 0.8079 for short names (both
11/11 wins). Unknown identity was also checked and still returns before
classification. This timed already-folded input, not process queries,
whole-app CPU, or a live CK3 workload. No installation or settings changed.

Follow-up repaired only the mouse-policy fixture: it now publishes a
qualified exact game identity, distinguishes a pending/retired observation
from a current game-name rule, and checks that unknown focus does not
issue an unauthorized provider command. Both unmutated full fixture
variants passed 759 checks against the committed native source; five
negative variants failed at their intended assertions. The runner rejects
missing mutation anchors and removes each owned compiler directory on
success or exception, keeping the logs and result JSON. This is fixture
qualification, not an installed peak measurement.

For the separate host-level foreground-classification comparison, use
`Build-OverlaySettings0045Pair.ps1 -CheckOnly -Candidate FoldedForeground0046`.

The live Auto consumer now also shares the extracted, suffix-stripped
basename between explicit mouse overrides and game/application matching.
The target proof still consumes the full folded path and exact PID/birth;
override precedence, the empty-image metadata case, and case folding are
unchanged. This removes a second basename/suffix pass, not a Win32 process
query. Use `-Candidate SharedForeground0046` for the v0.0.46 stock A vs
combined Auto changes (`5402c6c` and `fd27c02`) B comparison. The older
`FoldedForeground0046` selector still measures `5402c6c` alone. Both read
pinned committed header bytes, not the mutable worktree. The build callback
must use the private arm EXEs and PDBs before returning; the builder then
removes both arms and compiler scratch. A build-only receipt is not CPU
measurement evidence.

Manual On also now borrows a single extracted basename for its literal
library check and YMCC override check. It keeps the original case-insensitive
comparisons, rule precedence, and backend admission, without entering Auto
game classification. This follow-up is not in the two pinned Auto test arms.
On the admitted async focus path, a matching known identity returns without
another process image query; retry and post-probe freshness guards remain.
That source property is not a measurement of field query frequency.
The updated native handoff fixture passed 1,333 checks in each of Checked
and Optimized. The manual-classifier-only `/O2` test (11 alternating pairs,
96,000 calls per arm, same-result checks) recorded median cycle ratios of
0.677 with empty overrides and 0.826 with sparse overrides (11/11 lower in
each). The test overlapped compilation of the unrelated handoff test, so
report the paired thread cycles as a local result, not an idle-host or
installed CPU claim. Compact receipt:
`G:\YeManCC-Work\Testing\YMCC\Evidence\ManualMouseNameCost-0a64e06229bd.json`.

For the separate alternating Auto workload, pass `-AlternatingForegroundPlan`
to `Capture-YmccCpuStacks.ps1 -Mode Capture -PeakSweep`. The JSON plan
contains `exeSha256`, `backend`, `game` and `desktop` (each with `pid`,
string `birth` FILETIME and string decimal `hwnd`), and an odd-length
`sequence` alternating `game`, `desktop`, ..., `game`. The collector holds
both process identities and passively samples foreground PID + HWND at
roughly 100 ms intervals; the caller arranges the focus changes.
Alternatively add `focusOffsetsMs` to opt into bounded Win32 foreground
requests: e.g. `[0,4000,8000,12000,16000]` for a 20-second sweep. Start
from the exact planned ordinary window; the first game activation is then
inside the measured window, rather than relying on the change-only log to
republish an already stable game. Both windows must be visible and not
minimized at activation. The collector verifies actual PID/HWND after each
request, cancels its own trace on missed deadlines or unexpected focus,
and does not inject keys or restore/minimize any window.
Use `Read-MouseForegroundExposure.mjs --require-trajectory` on the sweep
window, plan and native logs. It requires the sampled sequence and native
Auto publications to agree. This cannot prove focus between samples or
qualify ETL coverage, cross-arm workload equivalence or CPU savings. The
legacy steady comparison explicitly rejects alternating-focus sweeps.

After `PreciseCpu --peak-sweep`, join one arm with
`Read-AutoMousePeakArm.mjs <capture> <PEAKS.json> <plan> <native-log...>`
while the private ETL exists. The reader rehashes the ETL and checks the
save owner, replay PID/window, scheduler coverage, host peak bounds, and
native Auto publications against sampled focus. It emits a compact receipt
without retaining trace contents or promoting a partial interval to a
complete peak. It does not delete inputs or claim a CPU win; the private
campaign owner handles cleanup and cross-arm comparison.

The `Measure-OverlaySettings0045Steady.ps1 -Candidate SharedForeground0046
-PeakSweep` campaign takes `-GamePid`, `-GameBirth`, the pinned
`-PeakReplayExe`, `-AutoFocusPlan`, and `-AutoNativeLog` (one to four full
paths, oldest to newest). The input plan uses the shape above with control
offsets; the campaign supplies each sealed EXE hash. Start with `-CheckOnly`
(no focus or install changes). A live run needs an elevated interactive
shell, a responsive CK3 scene with non-minimizing foreground transitions,
and persisted Auto mode with the chosen backend. It does not edit settings.
For the installed CK3 preflight, Native Auto had published `game` with the
exact game PID/birth plus `game_foreground`/`complete`. The campaign was
not started: the CK3 window was minimized and its saved display mode was
`fullscreen`. Use borderless/windowed mode so CK3 stays restored when the
ordinary window owns the foreground.

A separate fixed-foreground Auto/ymcc diagnostic on installed 0.0.46 used
42 matched CK3 foreground polls, zero lost events and exact export symbols
(83/83 selected RVAs). Scheduler coverage was partial (112.15 CPU-ms
unbound). The observed 10/25 ms host windows had 9.6599/10.9189 scheduled
CPU-ms; one Steam GameLink worker led both at 7.8944/8.4718 scheduled
CPU-ms, with fresh Tracker and recovery request frames in sampled stacks.
The input BUS appeared in the 100/250 ms window samples. Separate regular
CPU samples favored the BUS timer, so the common path and shortest peak
leader need not be the same. These are not exclusive attribution, query
cadence, or A/B acceptance; do not extrapolate the peak bounds or claim
foreground EXE queries are absent. No install swap or settings change;
ETL and replay scratch were removed. Compact peak receipt:
`G:\YeManCC-Work\Testing\YMCC\Evidence\YmccPeakIndex-20261201\V46-CK3AutoPeakStacks-c70bc2e79f.json`.

### Virtual-input BUS peak with Steam-managed mouse (December 8, 2026)

A ten-second installed v0.0.46 diagnostic held YMCC PID 25780 and the
actual Escape from Tarkov foreground PID 39696 (42 matching checks).
CK3 was absent; this was not a desktop-idle or Auto mouse A/B workload.
The same YMCC writer's latest mouse receipt remained `steamdeck_managed`,
with no foreground EXE identity in that receipt. No focus was changed.

The same BUS timer thread led all four observed host peaks. At 10/25/100/250
ms, it ran for 3.8993/9.1611/26.5563/66.8930 CPU-ms. The host bounds were
[6.3418,13.5837], [11.7511,18.0607], [30.5045,34.3603], and
[71.8787,71.8787] scheduled CPU-ms. The interval had 40.5171 unbound CPU-ms
and zero unobserved CPU-ms. All 81 selected native RVAs resolved against
the matching export. The leader's samples repeatedly included
`inputHostSubmitPad`, `sgVirtualWriterAllowedNow`, and
`sgPlatformIsAlwaysOnAlwaysConnected`. These overlapping samples are not
exclusive cost or counts of OS calls.

Source inspection identifies a candidate: the writer gate evaluates
`sgShouldKeepInputDuringStandby()` before reading power, although Ready
admission does not depend on that flag. The flag is necessary in Resuming;
notification-pending, Unknown and final transport checks must still fail
closed. Do not cache a power capability across notifications or move the
actual issue check as part of this investigation. No BUS product edit was
accepted from this diagnostic.

Install/settings hashes matched after capture, WPR was idle, and the
99,352,576-byte ETL and its private replay were removed. Compact receipt:
`G:\YeManCC-Work\Testing\YMCC\Evidence\YmccPeakIndex-20261201\V46-DesktopSteamManagedPeak-56aa7ec1.json`.

The writer gate now omits the standby capability call when one coherent
observation already admits Ready or denies a non-resume state. Active
Resuming reads the live capability and then captures power again, so a
pending notification or an unavailable reader during that call still
rejects. No capability cache, input cadence change or transport issue
check change. The production-function fixture passed 88 cases and 388
assertions in each of four Checked/Release and diagnostic variants. It
counts zero capability reads in Ready, sleep and pending states and
checks revocation and loss of the reader during a resume capability call.
Only the compact fixture receipt remains:
`G:\YeManCC-Work\Testing\YMCC\Evidence\YmccPeakIndex-20261201\WriterStandbyGate-f00ce383.json`.
The hot path was qualified locally, not deployed or CPU-accepted.

A separate local benchmark executed the two extracted gate bodies with
an identical controlled snapshot provider and the real read-only
`GetPwrCapabilities` call (11 alternating pairs per phase, 6,000 calls
per arm). Ready gave identical admission and one snapshot per call; the
candidate invoked the capability API zero times vs 6,000 per arm. It won
11/11 leaf-cycle pairs. The Resuming control (non-AoAc result on this
machine) kept the 6,000 capability reads, added one snapshot per call,
and had a median paired cycle ratio of 1.029 (2/11 lower). A concurrent
build was running. These intentionally isolated loops are not installed
rates, peak reductions, or a live power transition. Compact receipt:
`G:\YeManCC-Work\Testing\YMCC\Evidence\YmccPeakIndex-20261201\WriterGateLeaf-3ca50afb.json`.

`Build-OverlaySettings0045Pair.ps1 -Candidate WriterStandbyGate0046`
originally constructed the isolated native A/B pair on
`20261208-020406-mainline-fast`, changing only `sgVirtualWriterAllowedNow`
from the exact `0f5c151` preimage to its postimage. Both complete arms
passed with an identical ordered 1,818-entry include sequence. The
EXEs, PDBs and build directory were removed after seal readback. Receipt:
`G:\YeManCC-Work\Testing\YMCC\Evidence\YmccPeakIndex-20261201\WriterStandbyGate0046-Build.json`.

The installed pair has since moved to `20261208-025613-mainline-fast`,
which already includes both optimizations. Both selectors now pin that
same exported EXE/identity pair (independent of the arm EXE hashes). The
frozen source now supplies B; A restores the original single writer gate
or the original two Auto headers, respectively. Each arm re-stages its
own inputs into the shared private compile directory. `-CheckOnly` matched
the current installation for both selectors and both private rollback
profiles passed four cases without touching the install. The current
saved controller profile still delegates Auto mouse to Steam; no setting
was changed to force exposure.

On the rebased writer pair, the first build reached B and failed its
pre-compile hash check because A's main was still staged. Explicit
re-staging fixed the failure; both new arms sealed with the same ordered
1,818-entry include sequence and exactly one selected shared-power header.
Writer A/B EXE SHA-256 prefixes: `1f4110264a7d` / `0983ba9c37da`; PDB
prefixes: `c60e949117bd` / `673ad410388f`. Both build scratch directories
were removed. The rebased Auto pair has passed pin checks only.

The corresponding `Measure-OverlaySettings0045Steady.ps1 -Candidate
WriterStandbyGate0046 -PeakSweep` uses the same export/slot pair, fixed
CK3 PID/birth, unchanged saved settings and six `AAABBA` arms. This
selector does not force foreground: put CK3 in front and keep it there.
It refuses to proceed while Escape from Tarkov is running. It rechecks
before each arm swap, after launch and after capture, and keeps the
original slot rollback. The reader requires matching held-host and
trace identities, preserves scheduling uncertainty, and records samples
containing both BUS and pad-submit frames on the same held-host stack.
A missing stack match is not evidence of absent work. Even six positive
arms do not prove matched input cadence or whole-tree improvement.
Synthetic comparison and stack controls passed, and the private rollback
drill passed four cases. Installed check-only refused the concurrent
Tarkov scene before build or recording; no live arm was run.

The first elevated run on the rebased writer pair reached arm A launch
but rejected the changed raw settings hash before recording; original
EXE/identity hashes were restored and the original host restarted. The
installed restart's adjacent backup and primary differ only in
`input.revision` and `input.startupAppliedSession`. The writer runner
now admits exactly one such launch transition for the held PID, with
its session time between process birth and observation. Every other
settings byte must match. Before launch and again from the accepted
post-launch snapshot through capture, the raw hash must match exactly.
The runner never writes the settings itself. It records both raw hashes
and the byte-projection hash in the per-arm startup receipt. Private
controls cover foreign sessions, clock bounds, repeated revisions,
policy changes, nested fields, and malformed or ambiguous markers.

A later elevated retry stopped before quiescing: the slot had been
replaced by the RTSS field pack and the adjacent settings copy showed
real FPS policy changes, not just startup lease metadata. The new pair
was left untouched. Writer and Auto now check the slot before each
private arm build and before testing settings at pre-swap; the campaign
receipt distinguishes pre-quiesce install drift from an attempted
rollback without verified original hashes. Runtime peak evidence remains
unavailable for both selectors.

The existing guarded slot transaction restores the original EXE/identity
before replay. If the slot also contains the same-image Decky binding
worker, only the exact held child of the verified main process is admitted;
it must exit with that owner before any swap. An unrelated duplicate is
still a hard stop. The owning compiler scratch contains the ETLs and replay
intermediates for automatic disposal. Only compact arm and campaign receipts
are retained in the evidence directory.

For `SharedForeground0046`, compare the compact receipts in chronological
`AAABBA` order with `Compare-AutoMousePeaks.mjs <seals.json> <six receipts>`.
The seals JSON maps `A` and `B` to the actual callback EXE SHA-256 values.
The comparison requires distinct traces and YMCC instances, the same
recording profile and exact foreground scene identities, and sampled
transition/dwell timing within 250 ms of the first run. It reports B-minus-A
intervals for both orderings and the A/A control envelope separately at
10/25/100/250 ms. A lower observed peak on B is not a win if its upper
bound includes A or the A/A control variation. These are host-only
observations. Keep build/rollback provenance and settings parity outside
this comparison; it does not declare a CPU acceptance or whole-tree win.
A is the pinned v0.0.46 source; B projects only `5402c6c` (the exact
classifier header and one caller replacement). Both retain the released
same-frame mouse sample commit. `-UsePair` builds two sealed images,
checks common includes and exact adjacent PDBs, and deletes the owned
tree after the callback. `FoldedForegroundPdbProof` verifies the local
PDB match, not execution of the optimized classifier. There is no
`Measure-OverlaySettings0045Steady.ps1` mode for this pair: producer-frame
exposure from the mouse sample-commit test cannot establish Auto focus
classification. Admit a live run only with Auto enabled, qualified
foreground identities, and the same focus transitions in each arm. A
steady already-focused game alone does not exercise that sequence. Do
not change persisted settings or deploy the pair during build-only checks.

In the build-only run both arms compiled and linked, with the same 1,814
include events in the same order. EXE/PDB SHA-256 prefixes were
`b2a179fa309b`/`0eb1a88a5719` (A) and `fb81eab4a974`/`1d861b8ffdba` (B).
The callback returned compact receipts; the build directory was verified
absent after it returned. Neither image was launched or installed.

After each scheduling arm, the read-only `Read-MouseForegroundExposure.mjs`
checks ordinary `mouse-mode-context` receipts inside the already qualified
`PEAK-SWEEP-WINDOW.json`. Invoke with that window, a JSON plan, and up to
four distinct native-lifecycle streams (oldest rotation first). The plan
contains the sealed `exeSha256`, `backend`, two exact `game`/`desktop`
identities (`pid` number, `birth` and `hwnd` decimal strings), and an
alternating `sequence` such as `["game","desktop","game","desktop","game"]`.
The reader requires matching writer PID/birth, Auto mode, unchanged power
and rules generation, and a resolved native classification for each role
in order. Cached and unresolved rows cannot satisfy a transition. The
compact receipt includes the first publication offset and sequence numbers;
it does not prove continuous foreground, EXE query count, matched input,
ETL completeness or CPU acceptance. Run scene qualification and the peak
comparison independently. The reader introduces no logging or sampling in
the native application. Its fixtures cover positive and negative receipt
inputs, and the actual installed `on` record was rejected (no trace run).

The mouse focus reader shares a single `ListenerExecutor` slot. Posting
now delays owning callback construction until the existing try-lock, ready
state and busy checks have passed. Only this mouse caller uses the concrete
callable path; existing Steam observation callers still use `post`.
Pending/settled results, retry timing, wake-on-completion, and window,
PID, birth and image proof remain unchanged. This removes allocations on
rejected submissions; it does not remove a process image query.
`Test-MouseFocusQueueCost.cpp` passed 37 checks in each of three MSVC
`/O2 /W4 /WX` runs with the real Windows thread pool. Suspend/resume,
completion and permanent retirement behavior matched; an admitted large
closure still allocates once. For a held busy slot, allocation fell from
one to zero per rejection and median new/old posting-thread cycle ratios
were 0.430, 0.414 and 0.412 (9/9 paired wins each). That controlled busy-slot
load does not measure how often the installed mouse encounters it or prove
an installed CPU peak improvement. The frozen v0.0.46 whole native TU
with the exact isolated mouse-caller edit and header passed MSVC `/Zs`
(1,814 include events); the first invocation missed the frozen native
include root and failed before reaching the consumer. This was compile
checking, not linking, deployment or live sampling. Both scratch runs
and the cost fixture outputs were removed.

The simulated-mouse sampler now commits the digital and stick masks already
computed for the same queued frame. It keeps the sample clock, edge/repeat
admission, feed-session checks, and mailbox lock in place. The native mouse
selftest passed 8,202 checks and 100,000 modeled frames matched the prior
admissions and motion-clock observations. In an `/O2` cadence-only comparison
(eight alternating pairs, one million frames per arm), median thread-cycle
ratios were 0.9596 idle and 0.8067 with continuous stick movement. The separate
production extractor still cannot find `desktopMousePauseForFocus` in the
current source; it did not run. No field capture or deploy; the temporary
fixture and cost outputs were removed.

`Build-OverlaySettings0045Pair.ps1 -CheckOnly -Candidate MouseSampleCommit`
verifies the two projected source inputs for the sealed 0.0.45 A/B build.
Reversing the five approved substitutions in the selected mainline blocks
must reproduce the frozen blocks exactly after newline normalization. The
forward projection preserves the frozen line endings. Both arms compiled,
linked and sealed with the same 1,810-entry include sequence; the source and
EXE hashes were checked and build scratch was removed. This was build-only.
In CK3 foreground, the saved manual mouse mode alone does not qualify the
scene. Each measured arm needs contemporaneous evidence that the changed
queue/commit path actually ran, with comparable controller input across
arms. The current sealed-pair recorder has not been wired for that gate.

PeakSweep window receipts now include conservative inner `beginQpc` and
`endQpc` bounds and their `qpcFrequency`. `MouseSampleExposure.ps1` reads
two producer counter receipts, each pairing a schema-2 `route` snapshot
with the same machine's QPC `beginQpc`, `endQpc` and `qpcFrequency` for the
actual read. Both reads must lie wholly inside the window and match its
YMCC PID and birth. The helper rejects stale, saturated or non-increasing
enqueue evidence and returns frame deltas and conservative rate bounds.
This proves enqueue exposure between the reads, not input equivalence
across arms, whole-window frame counts or CPU improvement. One valid and
12 rejection cases passed in memory. A low-overhead live counter collector
and integration with the sealed campaign are still required; do not run the
full log archive export during the measured interval.

`Read-StockMouseSampleCounters.ps1` is a stock-only preflight. The exact
stock PDB supplied the two symbol RVAs and the `RouteFacts` counter member
offset. The elevated probe uses a read-only process handle, verifies PID,
birth, path, disk hash and mapped PE headers, and brackets the counter
reads with QPC. Only a mapped ImageBase matching the actual module address
may differ from the disk header. The initial read of PID 21416 confirmed
the virtual detail gate was off and rejected a wrong birth, but used slots
28/29. The exact PDB and frozen declaration give producer slots 26/27.
The initial zero values were not producer counts. Even corrected counts
with the gate off cannot establish inactivity. Run this preflight outside the
measured interval: symbol/layout qualification and file hashing must not
be repeated inside each timed window. The stock probe can hold one qualified
read-only handle and return two samples (`-SecondSampleDelayMs 250`). With
stock PID 21416, the data-read QPC spans were 5.2 and 12.0 microseconds;
these exclude file and symbol work and are not YMCC CPU measurements.
Reading after disposal was rejected. The corrected elevated read also
reported zero with detail off; that still does not establish inactivity.

`MouseSampleCommit` steady scheduling uses the exact EXE/PDB layout for
each arm. The installed stock preflight rejects detail-off before the
slot swap or recording. Each launched arm binds the read-only handle and
checks detail outside the timed window; two reads inside the window are
required before WPR can save a qualified arm. Replay uses the sealed
builder's temporary tree, so traces, PDBs and large replay output are
removed with that tree. Compact exposure and peak receipts remain. These
receipts do not automatically accept the candidate: activity must be
comparable across arms, and detail-on is not the default detail-off scene.

After the v0.0.46 release, the published main already contains the sample
commit deduplication. The v0.0.45 projection check still passes, but its
stock hash and RVAs must not be used on v0.0.46. The installed v0.0.46
image inspected on December 7, 2026 had no CodeView debug-directory entry.
A new causal comparison needs two sealed v0.0.46-source builds with their
own matching PDBs, differing only in the five sample-commit replacements.
The v0.0.46 desktop mouse self-test passed 8,202 checks with MSVC `/W4 /WX`;
the broader production extractor still rejects the retired
`desktopMousePauseForFocus` symbol. Neither is a CK3 peak measurement.

Use `Build-OverlaySettings0045Pair.ps1 -CheckOnly -Candidate
MouseSampleCommit0046` to qualify the pinned v0.0.46 export. The script
name is retained for the older candidate. In this pair, A reverses the
five replacements in the release export and B restores the original
release bytes; they share the remaining source, link inputs and SDK.
`-UsePair` builds both arms with adjacent PDBs and passes the sealed pair
to its callback before deleting the owned build directory.
The December 7 build-only run compiled and sealed both arms with the
same 1,814 include events. Both adjacent PDBs independently resolved the
detail/counter RVAs to `30417505`/`29028468`; the EXE SHA-256 prefixes
were `bc98b38e` (A) and `d3f46f40` (B). The build scratch was removed.

For the field run use `Measure-OverlaySettings0045Steady.ps1 -Candidate
MouseSampleCommit0046 -PeakSweep` with the verified replay tool and a
responding CK3 PID and birth. The release slot requires the exact installed
EXE and native seal. Before any swap, the v0.0.46 preflight requires an
explicit Boolean `domainLogs.virtual=true` in the default settings file;
it never writes settings. Each arm must also show detail on from its own
PDB-bound reader and prove in-window enqueue exposure. In replay, the
compact exposure receipt binds the trace hash, foreground, and writer
identity; the raw traces and PDBs remain disposable. The private v0.0.46
rollback drill covers normal restoration, a mixed image/seal, a failed
capture callback, and a busy slot, without touching the install.

### GameLink running observation: transfer the consumed Steam UI reply

The existing `sleep.inspect` call and its timing receipt stay in place.
Running admission, focus/lifetime comparison and both overlay summaries
still see the original read-only view. Once those synchronous consumers
finish, the owned reply drops the same two raw diagnostic fields and moves
into `detail.steamUI`. Later recovery readers still borrow the same
sanitized data. No new RPC, cache, throttle or change to authority.

A pinned MSVC x64 `/O2` block comparison used the actual native diagnostic
helpers and replaced only transport/clock leaves. The published JSON and
running evidence matched for 180 cases; 40 malformed cases preserved the
same JSON exception IDs. On 4,000 generated replies, consumer allocation
requests fell from 2,988,000 to 2,176,000. Seven alternating wall pairs
had median 159.378 ms before and 130.006 ms after, 7/7 same direction.
Timing includes the same prepared-input copy and result consumption in
both arms. This is not RPC, complete GameLink CPU, or an installed peak.
The existing native wait/directory suite passed 511 checks including its
separate negative controls; the state suite passed 43 tests. No product
build or deployment and no new trace. All temporary test output removed.

The subsequent CK3 field check (`GameLinkReplyPeak-9bf56811972b`) captured
all six minimized `AAABBA` arms on the same foreground game instance,
with the ownership change isolated in a pinned 0.0.45 export. The original
installation hashes were restored, YMCC restarted and WPR returned idle.

| Window (ms) | A/A drift | A/B (B minus A) | B/A (B minus A) |
| --- | ---: | ---: | ---: |
| 10 | -1.875 | +1.377 | -0.449 |
| 25 | +0.030 | [-0.242, +13.224] | +2.671 |
| 100 | -6.678 | [-2.410, +25.382] | [-3.242, +2.761] |
| 250 | [-7.454, -6.540] | [-8.619, +17.617] | [-4.628, +2.274] |

Values are scheduled host CPU-ms, not CPU percentages. Five arms have
partial interval coverage, despite zero reported lost events; 04-B alone
has 39.528 unobserved CPU-ms. No installed peak reduction passed: the 10 ms
result changes sign with order, and the 100/250 ms bounds include zero in
both orders. No whole-tree, symbol attribution or product promotion claim.

`CAMPAIGN.json` preserves the post-capture symbol binding failure. The
resolver and build seal formatted the EXE hash with different hex casing;
the comparison now ignores casing but still requires the same digest.
The sealed build and PDBs were already removed; no exact symbols were
recovered. `PEAK-COMPARISON.json` and the six compact `PEAKS.json` files
come from offline replay of the original ETLs. `-RecoverReplyScheduling`
allows only this recorded analysis-stage failure and preserves existing
arm, identity, scene, trace hash and window checks. The default reader
still rejects incomplete campaigns. Retained six original ETLs (324.75
MiB total) and about 106 KiB of JSON; no trace copy, package, new fixture,
build or full replay remains from this run. Do not re-record to recover
symbols or use this outcome to change EXE polling.

### GameLink running observation: transfer Tracker diagnostics

The running observation now transfers the Tracker log and native-primary
diagnostics into the snapshot after computing the same verdicts. The fresh
read, group association, revocation hint, and identity validation still
execute once in the same order. No change to request cadence or input.

MSVC x64 `/O2 /W4 /WX` compared the live source block against the copy path:
1,296 matching serialized snapshots and Tracker/primary verdicts, including
incomplete, removed, ambiguous and malformed diagnostic shapes. Object and
array addresses confirm both trees transfer without cloning. The existing
wait/directory suite passed 511 checks (and rejected all eight negative
controls), and the state suite passed 43 tests. Temporary sources and build
outputs were removed. The two retained CK3 A/A traces identify Tracker and
Steam request frames in the leading observed host peaks, not the cost of
these copies. This change is verified at the local consumer boundary only;
no new field trace, product build, deployment or peak reduction is claimed.

The GameLink worker also reads the deadline, configuration epoch and link
serial directly from its local state at ten existing scalar-only call sites.
This avoids constructing a full snapshot and copying its strings on those
paths, including wait arming and wake checks. Detached snapshots still serve
publication, and the short-circuit order and all checks stay in place. The
same wait/directory suite passed 511 checks and all eight negative controls;
the 43 state tests compared the new reads against the detached snapshot
across all 41,472 status combinations. No new fixture or trace was created,
and the temporary test output was removed. Installed peak effect is unmeasured.

### GameLink listener inventory: reuse the within-read memo insertion point

Each endpoint inventory remembers eligible and rejected PIDs locally. The
first encounter now uses its ordered lookup position to insert that PID's
verdict, with no second tree search. Subsequent TCP rows reuse the same
verdict as before. The memo is never shared across inventories; both address
families, fresh topology and the original image checks stay in place.

Old and new `endpoint-parent-prefilter` receipts were byte-identical (14
cases, 82 checks), including ownership, stale PID and dual-family cases.
The wider listener inventory fixture still fails the existing Basic
shared-owner generation assertion on both inputs; that is not a pass.
Build and fixture files were disposed. No real Steam request, install
change or measured CPU reduction from this check.

### GameLink deduplication pair for 0.0.46

`Build-OverlaySettings0045Pair.ps1 -Candidate GameLinkDedup0046` keeps all
native sources and link inputs shared except the two exact Git changes
`404db19` (immutable Tracker binding) and `8ac7b98` (listener memo insert).
The original sampled 0.0.46 export completed both native arms with the same
1,818-entry compiler include sequence, individual EXE/PDB hashes and
automatic scratch disposal. The compact build receipt is
`G:\YeManCC-Work\Testing\YMCC\Evidence\YmccPeakIndex-20261201\GameLinkDedup0046-Build.json`.

The installed slot moved independently to the other 0.0.46 export with
native SHA `48c12b0d…`. Both slot files were verified byte-for-byte against
`20261208-014209-mainline-fast`; its two selected headers are unchanged
relative to the original arm A. The explicit `-Current0046` build and slot
checks bind this second export/slot tuple without widening the historical
profiles. The completed build-only run used the earlier source export.

`Measure-OverlaySettings0045Steady.ps1 -Candidate GameLinkDedup0046
-PeakSweep` uses the current tuple and fixes CK3 in the foreground. Its
six `AAABBA` arms bind the held game and YMCC instance to each replay,
compare both B/A orders against A/A noise and scheduling bounds, and
resolve symbols while the arm PDBs remain available. Only diagnostic
and comparison receipts survive the private build/capture directory.
This is a held-host test, not a whole-tree or alternating mouse test.
Read-only preflight passed on PowerShell 7.4.6; the bounds reducer passed
both orders and rejected profile, scene, trace reuse and clock drift.

The first current-tuple live attempt on December 8, 2026 completed both
arm builds but stopped at the first arm's pre-launch scene check after
quiescing the installed host. Foreground ownership was observed on PID
8840 (Edge), not the held CK3 PID 40980; the guarded focus attempt did not
qualify. No arm was launched or captured, so there is no peak comparison.
The slot was restored to the original EXE and native identity hashes, the
original YMCC was relaunched, WPR was idle and both campaign build scratch
and slot backup were gone. The compact failure receipt is
`G:\YeManCC-Work\Testing\YMCC\Evidence\YmccPeakIndex-20261201\GameLinkDedup0046Peak-a45654b54342\CAMPAIGN.json`.
For the next run, prefer a restored, responsive borderless/windowed CK3;
do not relax the foreground check or treat this attempt as a CPU result.

### GameLink read packet: reuse the JSON-escaped fixed script

Exact export symbols in the existing CK3 A/A host peaks show a GameLink
read inside the CDP packet's JSON string serializer. The two trace hashes,
EXE/PDB hashes and the EXE CodeView GUID and age were checked against the
retained reports; this is a sampled call path, not a cost attribution.

For the already classified running-link reads, the packet builder encodes
the fixed 352,798-byte script once and reuses that prefix. Dynamic arguments
use the same JSON encoder; the operation, wire bytes for a given timeout,
request gates and transport are unchanged. No script or generated file was
duplicated. The one-time encoding still happens on the first matching read.

A temporary MSVC x64 `/O2 /W4 /WX` harness built the actual CDP header.
All 48 packet comparisons matched byte for byte across both read operation
shapes, control bytes, UTF-8, a long argument and timeout endpoints. In nine
alternating warm pairs, median packet construction for 200 prepared inputs
was 279.775 ms before and 8.071 ms after (9/9 in the same direction). This
does not measure cold start, Steam transport, or installed CPU peaks. No
new capture or deployment; the temporary test and build output were removed.

The subsequent `GameLinkPacketPeak-614fd7e7d285` field check ran all six
minimized `AAABBA` arms on the same foreground CK3 instance. It ported only
the packet helper and call branch onto the pinned 0.0.45 export, not the
other mainline changes. The original installation was restored and restarted.

| Window (ms) | A/A drift | A/B (B minus A) | B/A (B minus A) |
| --- | ---: | ---: | ---: |
| 10 | +1.040 | [+3.524, +9.484] | -3.345 |
| 25 | +1.059 | [+1.343, +23.307] | -0.353 |
| 100 | +1.365 | [-0.405, +96.728] | -0.548 |
| 250 | +2.690 | [+0.544, +248.037] | [+0.187, +1.036] |

These are scheduled host CPU-ms. Five arms were partial; 04-B had 773.08
unobserved CPU-ms despite zero reported lost events. The first covered host
peak per width contained GameLink frames in five of sixteen baseline
windows and zero of eight candidate windows. The arm-specific symbols were
resolved before cleanup. Windows overlap; absent frames are not proof of
absent work, and the sampled peaks do not show a repeatable decrease. No
installed or whole-tree peak win, and no persistent candidate deployment.

Kept six original ETLs (329.25 MiB) and 114 KiB of JSON, including the
read-back verified `PEAK-COMPARISON.json` and six `PEAK-SYMBOLS.json`
receipts. Temporary builds, full replay and launcher log were removed.
Use the existing traces to identify the candidate's leading threads before
considering another capture; do not re-record just to obtain a favorable order.

Offline replay of these same six ETLs retained `PEAK-LEADERS.json` (18 KiB).
At all four widths, the first covered host peak had the same leading thread
within each candidate arm: TID 51888 (6.9472 scheduled CPU-ms) in 04-B and
TID 39000 (8.1709 CPU-ms) in 05-B. Their joined samples contained file
system or filter frames at all eight widths, as did 12 of 16 baseline
windows. Windows within an arm overlap. The profile did not collect file
operations and the private arm symbols are gone; these modules do not
identify the file, native caller, or whether any I/O was redundant. This
replay does not repair partial coverage. No raw trace was copied or added.

Separately, the installed-export exact-symbol baseline sampled game-rule
parsing. The current `sgNormalizeGameRule` now shares one UTF-8 decoding
between the literal checks and ordinary basename path. It still passes the
original-cased decoded string to the basename logic and does not alter
file reads, rule precedence, normalization or validation. The existing
native storage suite passed all 99 cases and the shared game-exclusions
suite passed all six cases. This verifies the local change, not that rule
parsing owned the candidate peaks or that an installed peak decreased.
Temporary test and replay output were removed.

The separate `CK3-FileIo-0d7374a6` diagnosis recorded ten seconds of the
unchanged installed export with CK3 in the foreground (42 matching
samples). The first preflight rejected the native seal's field shape before
starting WPR; the recording used the same verified EXE digest in the
collector's expected shape. Replay reported zero lost events and zero
unobserved CPU-ms, with 46.7144 unbound CPU-ms. In the highest covered
25 ms host window, TID 4392 led with 9.4319 scheduled CPU-ms. This thread's
joined file events included three opens apiece for `game-whitelist.txt`
and `game-custom.json`, two each for the system/player blacklists, and a
read each of `gameprocess_log.txt` and `console_log.txt`. Exact export
stacks on the same thread include the shared-candidate rules stamp, fresh
Tracker and Steam request. This does not tie individual operations to CPU
samples or authorize removing independent freshness checks. The result is
in `HOST-FILEIO-PEAKS.json` (15 KiB); kept one original ETL, no replay
or build outputs. No product change, deployment, or peak acceptance.

### CK3 rule deduplication pair

`GameRulesDedup` projects four reviewed changes onto the same frozen export:
fixed-size metadata stamps, reuse of the held file guard, shared immutable
rule snapshots, and reuse of the live EXE whitelist result. It verifies the
three projected files, matches the native include order, and binds each arm
receipt to its source and binary hashes. Existing waiting, I/O freshness,
identity and working-set checks remain in place.

The unprivileged build-only pair linked and sealed both images with 1,810
include events per arm. The elevated field preflight passed, but the field
build hit MSVC C1001 (exit -1073741819) in B before the install was quiesced.
See `GameRulesDedupPeak-02bc91852f54/CAMPAIGN.json` in the peak evidence
root. Original hashes, YMCC and CK3 process identities remained unchanged;
WPR was idle and no ETL was written. Build scratch was removed. No CPU
comparison or field acceptance is available from this attempt.

`-BuildBeforeElevation` built the pair in the ordinary shell and handed the
sealed outputs to an elevated recorder. `GameRulesDedupPeak-f3a3441e2ad3`
completed all six `AAABBA` runs on the same CK3 instance. At 25 ms the
candidate changed the observed host peak by -1.0787 CPU-ms in AB and
+1.8975 to +1.9240 CPU-ms in BA (both B minus A). AB was lower at 100 and
250 ms, but BA included zero at both widths; 10 ms was higher in both.
All arms had some unbound CPU and no unobserved CPU. This does not establish
a repeatable installed peak reduction. The original image and seal were
restored, and YMCC restarted without restarting CK3. See
`PEAK-COMPARISON.json` in that campaign for the source-bound comparison.

Offline replay of the same six recordings matched all 24 first covered
host windows and their joined sample weights. In 04-B, TID 43884 led all
four widths (7.0833 scheduled CPU-ms); in 05-B, TID 38464 led the 10, 25,
and 100 ms windows (7.9469 CPU-ms). The leader had file-system or filter
frames in both candidates and all four baseline arms. The short-window
symbol receipts had no GameLink sample; 05-B had GameLink samples at
250 ms. This neither identifies the short-window native caller nor rules
out GameLink work between samples. See `PEAK-LEADERS.json` for the compact
replay result. No new recording was made. Future inline symbol receipts
keep the leading thread instance and up to 12 distinct native function
names ranked by joined sample weight, before discarding build scratch.

## Portable ROG field capture (explicit user request, 2026-11-04)

See `rog-field/README.zh-CN.md`. This manual external kit reuses `Capture-YmccCpuStacks.ps1`. Its existing default native/threshold behavior remains unchanged; optional `-TargetImageName YeManInputHost.exe` requires the matching full EXE identity and supports explicit PID/birth/image binding. `-FullDuration` records the complete bounded interval without threshold stopping or a first-threshold selection. `-ProfileMode Rog` selects the bundled system scheduling profile plus limited CLR JIT/loader/GC, method-map and WaitHandle events (`0x40000020019`, CPU1-confirmed WaitHandle keyword), with a 64MiB system buffer pool plus 16MiB CLR pool. Field traces use explicitly bounded File mode. Event loss and retention still require offline verification; profile acceptance is not successful trace capture.

`rog-field/Observe-RogCpu.ps1` independently binds an exact full-path native root and initially discovered `YeManInputHost.exe` descendants using held query/synchronize handles. It records raw timers/cycles, its own CPU and unknowns; it never uses counter failure as zero. Only one process discovery occurs per observation. Later Host starts/replacements remain UNKNOWN and need a separate user-initiated run. It does not enumerate all threads; the optional ETL supplies thread scheduling evidence. Product UI, drivers, settings and device lifetimes remain controlled by the human. The new scripts are source-only development tooling, not an automatic fixture or shipping feature.

## ROG 计数离线分析（2026-11-04）

复用 `analyze-candidate-cpu.mjs`。输入目录须恰好存在 `CPU.jsonl`（ROG）或 `SAMPLES.jsonl`（旧计数）之一；混合格式拒绝。`IDENTITY.json`、计数文件、`SUMMARY.json` 只读，输出独占新建在显式 development evidenceRoot 中。可选 `--candidateIdentity <CANDIDATE-IDENTITY.json>` 只适用于 ROG，并纳入输入 SHA256 与二次读取一致性核对。

```powershell
node tools/cpu-optimization/analyze-candidate-cpu.mjs --runDirectory '<已回传的ROG运行目录>' --evidenceRoot 'G:/YeManCC-Work/Testing/YMCC/Evidence/RogCpu-20261104' --outputDirectory 'G:/YeManCC-Work/Testing/YMCC/Evidence/RogCpu-20261104/Returned-S2-Analysis' --candidateIdentity 'G:/YeManCC-Work/Testing/YMCC/Evidence/RogCpu-20261104/Delivery/CANDIDATE-IDENTITY.json'
```

每个初始绑定进程及采样器分别复算原始整数 CPU/QPC/cycles、区间均值和 875–1125ms 滑窗；用 BigInt 求差后换算，cycles 不换 CPU 时间。漏槽字段按累计增量断开滑窗，累计倒退拒绝；超出请求周期1.5倍的间隔、无效身份/读取、坏行等也断链。未知root/Host祖先保留原始计数，可比覆盖/峰值为UNKNOWN，缺失不填0；非原子读取的各进程不合并总 CPU，不把采样器 CPU 从目标扣除。每个窗口保留 PID/birth、原始行号、精确 QPC/频率、读操作边界、UTC 范围和进程年龄，供同 ETL 窗口审查。

进程年龄120秒为 startup/stable 分界；这不代表陀螺仪开启时间。场景名 S2、磁盘文件端点匹配和有限窗口数值均不能证明静止/日志模式、已加载模块、PDB、功能或 CPU 达标。`candidateCpuAcceptance` 恒为 false；后起/替换 Host 仍 UNKNOWN。当前 `PreciseCpu` 的 capture loader 仍消费原栈采集格式，不能把本报告直接冒充其旧五样本输入；ROG 窗口与 ETL 的 TID、调度覆盖/丢失、模块/PDB、JIT/GC/WaitHandle 必须独立同窗核对。

本次验证复用已有 owned fake root+Host 计数和旧 R19，只测离线解析、数学、身份边界与 CLI。证据在 `Testing/YMCC/Evidence/RogCpu-20261104/OfflineAnalysis`；软件 smoke 不是掌机、真实虚拟手柄或 CPU 收益证据。现场包保持冻结；离线分析使用当前主线工具身份。

<!-- EXPLICIT-ROOT-NATIVE-PATH-20261104 -->
## 显式进程实例与CIM隐藏路径

Observe-RogCpu.ps1可选ExpectedRootProcessId与ExpectedRootBirthFileTime100ns，两者必须一起指定，并继续要求ExpectedImagePath。发现阶段只选该PID，随后用持有的原生查询/同步句柄核验完整路径与精确birth；不匹配时在首样本前拒绝。默认未指定的匹配/歧义拒绝不变。已证明祖先关系的Host/中间节点在CIM不返回ExecutablePath时，可从同一原生句柄读取路径并核验snapshot名称，原始CIM缺失和path authority保留。每轮仍只有一次进程发现，采样不换PID、不逐拍枚举线程/全机进程。

离线analyzer同样核验参数中的显式root PID/birth；仅一项、错误PID或错误birth都取消root/Host可比资格，原始计数保留。PS5.1解析/默认参数绑定、真实错误birth首样本前拒绝，以及33项离线边界+6CLI有界检查均已执行。真实本机样本在Testing/YMCC/Evidence/RogCpu-20261104/LocalLiveHost。新增参数与本轮采集源均属于主线外部开发工具；已交付ROG ZIP仍保持冻结身份，不把不同工具SHA混作同一采样版本。
<!-- /EXPLICIT-ROOT-NATIVE-PATH-20261104 -->


## 开发期固定缓冲计数

`rog-field/Observe-BufferedCpu.ps1` 要求 PowerShell 7，是显式 PID、出生 FILETIME、完整路径和 EXE SHA 绑定的只读入口。用新的外部 PowerShell 进程手动执行；不发现或重绑目标，不启动或控制应用、设备与睡眠，也不进入产品入口、安装或自启。原 ROG cohort/追踪入口和冻结采样包不随之重写。`ReadOnlyCounters.cs` 保持原字节；仅此新入口把该基底和 `BufferedCounterSource.json` 的三个精确片段组合成内存中的开发类型，记录基底、片段与实际编译文本的独立哈希，缺锚点/重复锚点或反向还原失败就拒绝。旧版 PowerShell 5.1 入口继续只编译原基底。

计数循环只向预先分配的数值数组写入真实 QPC/CPU/cycles/等待阶段数据；结束并归还查询句柄后才转换 JSON、写文件。迟到后从实际读取结束重新计时，不补齐短窗。末段不足一个采样周期的区间单列；间隔异常、退出、错误出生/路径/SHA和原生句柄关闭错误保持失败或未知。`COUNTERS_COLLECTED` 只说明采集结束，不能当成长期 CPU 峰值、Host 祖先关系、设备静止或具体函数热点验收。

示例参数需取自当前已验证的实例；不要套用旧 PID 或旧哈希：

```powershell
pwsh.exe -NoProfile -File .\rog-field\Observe-BufferedCpu.ps1 -ExpectedProcessId <PID> -ExpectedBirthFileTime100ns <FILETIME> -ExpectedImagePath <完整EXE路径> -ExpectedExeSha256 <SHA256> -EvidenceRoot <全新证据目录> -DurationSeconds 90 -IntervalMs 1000
```


<!-- PASSIVE-WINDOW-SCENE-20261110 -->
## 被动窗口场景证据（2026-11-10）

`rog-field/Observe-WindowScene.ps1` 是明确手动调用的外部开发观察器。它绑定指定PID、精确birth FILETIME、镜像路径/SHA及同进程HWND，只读取前台PID、选定窗口的存在/可见/最小化状态，以及显示、隐藏、销毁和前台变化事件；不读取窗口标题、按键内容或进程内存，不调用目标UI或设备接口。单次10–600秒，固定32768条数值容量，循环无JSON/文件IO；进程退出、窗口身份变化、溢出、hook失败或资源归还失败均保留未完成。三条OUTOFCONTEXT hook与查询句柄在退出前释放，无产品启动/打包入口。

```powershell
pwsh -NoProfile -File tools/cpu-optimization/rog-field/Observe-WindowScene.ps1 -ExpectedProcessId <PID> -ExpectedBirthFileTime100ns <FILETIME> -ExpectedImagePath <EXE绝对路径> -ExpectedExeSha256 <SHA256> -ExpectedWindowHandle <十进制HWND> -DurationSeconds 300 -EvidenceRoot <新的绝对证据目录>
```

可显式添加 `-RequireHiddenBackground`：在写入采样就绪的 `IDENTITY.json` 前，额外读取一次指定 HWND，窗口必须仍属当前 PID、不可见且该进程未占前台；不符便保留 `INITIAL-SCENE.json` 并拒绝。这只核初始场景，后续仍须核对完整 `SCENE.jsonl`，不能把中途唤起的 CPU 峰值算作静态隐藏后台。该选项不操作窗口、不给程序新增线程或定时器；省略时沿用原默认行为。

与CPU原始计数按准确PID/birth及实际QPC重叠区间配对；不得把上一轮的窗口状态移记到新进程或窗口。`SCENE.jsonl`中的eventTimeMs32是系统事件时间，beforeQpc/afterQpc是延迟回调的实际观察时间，二者不能混用。事件回调可延迟，未观察到变化不证明没有丢失，也不证明物理手柄静止；此工具不自动授予“全程后台”或CPU验收。它只补场景证据，不能代替调用栈。

`-SelfTest -EvidenceRoot <新目录>`只使用本观察器自有的不可见message-only测试窗口和NotifyWinEvent，检查真实hook回调、窗口/对象过滤、错误birth、未知窗口、容量耗尽与资源归还；不会操作YMCC。自测窗口相关写接口只在显式SELFTEST编译条件内，普通观察源码不含这些执行分支。该自测没有新增永久fixture ID，也不是默认发布门。
<!-- /PASSIVE-WINDOW-SCENE-20261110 -->


<!-- SELECTED-WINDOW-IDENTITY-20261110 -->
选择HWND时先核对同一PID的原生窗口类、线程及普通生命周期日志中的主窗句柄；不要将Process.MainWindowHandle自动当成YMCC主窗。桌面HUD开启时，本机曾返回YMCC_MonitorDragInput；主程序主窗与YMCC_DesktopMonitorHUD、屏幕按钮是同进程中的不同窗口。观察参数只证明指定HWND的状态；记录HUD窗口不能替代主窗状态，也不能把迟开的主窗补录回填到更早的CPU区间。HUD显示、拖动或切模板应保留为实际场景，和主窗是否隐藏分别记录。
<!-- /SELECTED-WINDOW-IDENTITY-20261110 -->

<!-- CPU-SCHEDULING-RETENTION-20261112 -->
The 2026-11-12 retention follow-up recovered complete coverage on all 32 CPUs with the same product build, a 256 MiB Scheduling ring and a one-second tail. The preceding 64 MiB / five-second-tail trace retained incomplete peak history despite EventsLost=0; that rejected evidence remains preserved. The larger ring is a developer capture setting, not a guarantee of retention or a product CPU optimization. Mainline profile and collector match the actually used follow-up bytes after UTF-8 BOM and line-ending normalization. See Testing/YMCC/Evidence/RogCpu-20261104/WindowOwnedPropertyNames-20261112/PeakRetentionFollowup/INTAKE.json. No runtime entry, publishing inclusion, autostart, target control, new fixture ID or default release check is added.
<!-- /CPU-SCHEDULING-RETENTION-20261112 -->

<!-- CPU-COUNTER-PARTS-20261112 -->
External stack capture additionally preserves kernelCpu100ns and userCpu100ns as decimal strings from the same already-required GetProcessTimes read. The existing cpu100ns sum, rolling-window trigger, sampling interval, cycles, read QPC bounds and target-identity/exit checks are unchanged. No additional native query is made. Existing reports can ignore these additive fields; future reconciliation must keep missing fields UNKNOWN and must not infer accurate CPU time merely from the 100-ns unit or convert cycles with an assumed clock frequency.
This is development-only evidence, not a product CPU optimization or completed reconciliation. The installed c20508c7 package, its frozen source/tools and original traces remain unchanged; the added fields have not yet been measured in a new Windows trace. The refusal and partial association from the game-background sample remain preserved under RegistryPropertySingleRead/InstalledValidation-20261112.
<!-- /CPU-COUNTER-PARTS-20261112 -->
