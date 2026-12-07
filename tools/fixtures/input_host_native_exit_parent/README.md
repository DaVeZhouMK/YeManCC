# Current native exit local-owner regressions

Current execution lives under `Testing/YMCC/Evidence/VC-NativeExitOwned23`.
The original executed parent failure at `VC-NativeExitParent23/r4` is immutable
historical FAIL, including original source/fixture/tool/receipt snapshots. New
scoped success never promotes it or the complete virtual-controller lifecycle.

The parent runner compiles complete actual exitCleanupThreadProc, public Stop,
StopLocked, Clear, primary checked-close, actual pipe wrapper, complete
inputCaptureEnsureExitOwner, capture AwaitStop and predicate, actual current
input_host_exit_retirement.h and input_host_exit_owner_runtime.h. Early identity
and forceSpent globals are extracted from main, respecting production declaration
order. RetireStep, end Await and LocalGetter are the actual header, never a fake
getter. The actual pipe Runtime is compiled with the existing memory API's real
private event/original/duplicate owners. No real SDK/Host/device/driver/service,
Steam instance, sleep or deployment is executed.

Run with a fresh output and explicitly captured main identity:

```powershell
python tools/input_host_native_exit_parent_selftest.py --out G:/YeManCC-Work/Testing/YMCC/Evidence/VC-NativeExitOwned23/parent/next --expected-main-sha256 <sha256>
```

The original three base families below run as fresh private executable instances.
The default selection currently has eleven original scenarios including the R8
retained-budget cases; use explicit `--scenarios` for a bounded directed run:

- Healthy ordinary: explicit successful protocol shutdown releases the child's
  inherited event; actual process/primary exit and production closes are observed
  without force. The protocol is a labeled memory leaf, not managed Host proof.
- Unprotected uncooperative: protocol returns false and the real child remains
  alive through the actual 5000ms Stop wait. Current production performs one
  identity-checked force; WinAPI process and creation-thread signals/exit code
  prove destruction before actual product owner/pipe retirement and READY.
  No fixture kill/event-release backstop makes this case succeed.
- Protected primary/pipe: child is actually ended by production force, but a real
  protected primary Close and explicit Runtime original-handle Close fault remain.
  Observe worker still running at input-local-return, zero READY, actual getter
  false, same primary/pipe/tuple retained. Fixture removes only its own protection
  and Close fault. Same actual worker/Runtime closes the original owners before
  READY/Ensure return. This proves conditional progress, not permanent OS-fault
  destruction. The 30s observation is not awaited or reclassified as success.

Every scenario keeps independent process/primary observation duplicates, joins
both real kernel objects and records exit code. Product closes original process,
primary and pipe owners; Runtime snapshot and independent memory handle oracle
must agree. Only afterward does fixture checked-close observation duplicates and
its test event. Complete capture Stop/worker/resources, business target/physical/
durable return and non-controller features are explicit memory ports. Whole
wWinMain and WM_APP_EXIT_READY branch execution belongs to Sagan's separate
consumers and is not accepted by this runner.

Dedicated helper runner `tools/input_host_exit_retirement_selftest.py` directly
executes the actual header/private child for one real force (capped 2000ms), all
four missing authority gates, PID/creation/unknown identity, real WAIT_FAILED,
unexpected wait, accepted-force-without-exit, failed force, and real protected
process-close failure/retry. Later forceSpent calls have zero new wait budget.
Explicit non-exit/force-failure ports are labeled; their fixture event cleanup is
not product success. Primary/pipe composition is covered by the full parent
scenarios, not inferred from this process-only helper.

All known private owners are joined/closed before test exit; this is not a claim
that every runtime resource or permanently blocked OS operation is destroyed.
Permanent OS Close/pending-IO remains UNKNOWN. Existing 34/95 tools, global and
native production remain read-only in this task.

Optional fixture-owner regression uses `--scenarios coordinator-observer-close`
alone. It compiles the original `fullPipeChildOutcome` from `pipe_cases.inc` into
this existing small fixture and checks a real private process observation HANDLE:
successful close removes its owner, protected close fails with an actual Win32
error and retains the same owner, and retry after removing only test protection
closes that same HANDLE. The child exits as fixture setup before this helper is
called; its tiny receipt is an explicit test input, not managed Host behavior.
This option does not execute native product exit or the default eleven scenarios.
The default selection and global minimum remain unchanged.

`--coordinator-observer-reference ABS_FROZEN_PIPE_CASES_INC` is accepted only with
that single option for a source-bound historical negative. It does not rewrite
current sources or the exit-owner header. Original source, executed function
bytes, private resource facts and expected failure must be recorded separately.

For the shutdown readback order, use the existing parent with
`--fixed-native-build --scenarios healthy-ordinary unprotected-uncooperative shutdown-rejected-readback shutdown-late-retire-control`.
Pin the current `main.cpp` with `--expected-main-sha256` and use a fresh short
core evidence path. Both profiles compile the exact current Stop body and an
isolated variant with only the retirement block moved past the first readback.
The real visibility selector uses inert request/CLI ports. The cases distinguish
SHUTDOWN not sent, acknowledged, and rejected without breaking the transport.
Only the late-retirement control may issue `HIDHIDE_QUERY`; the second audit
readback must not query. The fixture separately checks local owner return and
does not exercise peer EOF or device access. This option leaves the default 11
cases, helper, completion gates and release behavior unchanged.

## In-flight exit regression

Use the existing test ID and the explicit in-flight selection:

```powershell
& 'G:\YeManCC-Work\Testing\YMCC\Run.ps1' -Optimized -Mode run -Tests controller.host-exit-owned -Rerun -BudgetSeconds 150 -ExtraArgs @('--host-exit-inflight')
```

Use `-Mode plan` without `-Rerun` to inspect the selection without running it. The runner supplies the inherited deadline, creates fresh evidence, and binds the current `native/main.cpp` hash. The native child selects the original `exit-inflight-recovery` and `exit-inflight-no-fence-control` pair with `--fixed-native-build`. This explicit route does not reuse cached results or populate the formal parent cache; it does not change the default or full acceptance selection.

### Separate failed-start recovery preparation

The coordinator's `actual-classified-failed-start-off-on-recovery` case is not part of the native exit parent matrix. Its existing entry, `tools/input_coordinator_lifecycle_selftest.mjs`, accepts `--out <fresh-absolute-evidence-path> --suite switch-recovery --case actual-classified-failed-start-off-on-recovery --native-optimization Od --prepare-only`. This emits `PREPARE.json` without compiling or running the case.

For a directed continuation, verify the preparation and generated-input pins, then use the declared build recipe under an owned Job. Use `nativeLaunch` for the compiled fixture's exact arguments, working directory, environment overrides, and timeout. The JavaScript case selector is not a third native argument; the private settings root is fixed in the generated fixture and cannot be renamed for retries. If a failed launch wrote into that root, preserve its evidence instead of clearing it for an unrecorded retry. A verified binary may be reused without compiling again when only launch arguments were wrong and the admitted root is still untouched. Report snapshot execution, live-source drift, and any launch failures separately. None of these results substitute for public PC Ready or complete exit acceptance.

Release and Checked each exercise exit while a pipe operation is in flight. The positive case checks that the exit fence drops queued work and refuses late recovery. The negative control omits the fence, checks that the queue exposes the defect, and restores the fence so the same worker can retire. `assertionsPassed` counts the Job accounting observation once regardless of polling frequency. Inspect `executedThisRun`, the named scenarios and their verdicts, local ownership return, and the outer Job receipt. The scoped receipt remains `parentStatus: INCOMPLETE` until the formal parent requirements are satisfied.
