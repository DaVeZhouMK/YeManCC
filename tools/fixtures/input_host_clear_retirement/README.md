# Clear / pipe retirement composition

This isolated consumer extracts the complete current production functions:
`inputHostPipeCloseOwned`, `inputHostPipeRetirementProvenLocked`,
`inputHostClearLocked`, `inputHostReconcileQuarantine`,
`inputHostReconcileQuarantineOnLifecycleThread`, and Owned/Disabled predicates.
It executes them with the actual pipe Runtime and private Win32 HANDLE leaves.
No production function body is replaced or shortened in the current variant.

Eight scenarios cover the pre-adoption raw slot before first Runtime, failed
original and terminal-event Close, pending I/O with retained issuing duplicate,
terminal cache, unavailable/busy snapshot with the borrowed pointer already
absent, wake hold, endpoint absence, physical restore failure, PS durable
commit/readback failure, and an explicit rearm request. Clear must retain the
old run/epoch/HELLO/PREPARE/creation history and quarantine/start gate until the
same owner is actually retired. The actual BUS consumer queues the source-only
continuation; its external queue is a counted port and the fixture calls the
actual lifecycle consumer afterward. Physical restore/rearm cannot precede pipe
retirement. A repeated lifecycle callback must be inert.

Host process, SDK, physical endpoint and OEM evidence are explicit memory ports.
Read/write/query/cancel/disconnect leaves reuse the controlled memory ports from
the existing pipe fixture; successful event/duplicate/Close leaves use real
private Win32 HANDLEs. Current positives require no owner-external salvage and
all runs compare the independent live-handle oracle and process HANDLE counts
before exit. This does not execute a real named pipe, Host or SDK, prove physical
return, or establish bounded destruction under arbitrary OS/driver blocking.

Run from the product root. Default output uses one exclusive temporary slot
`Testing/YMCC/Evidence/Build/Sim/Temp/ymcc-host-clear-slot` under the workspace.
It is cleaned on return. Only explicit --out retains a matrix for comparison.
If the default historical capture is absent, live-prehashed mode hashes local
MSVC/SDK include and library inputs before compiling and checks actual dependencies
and searched libraries. This is not a historical build. Explicit --toolchain
always requires the requested capture.

```powershell
& '../../../Environment/Toolchains/python-embed/3.13.17/python.exe' -I -B -X utf8 tools/input_host_clear_retirement_selftest.py
```

`--out` selects a fresh absolute private directory outside source/toolchain;
`--toolchain` accepts the existing captured MSVC environment/manifest. Actual
compiler inputs and searched linker libraries must match that capture, tools
are hash checked before/after, and live source drift prevents a current PASS.
No frozen pins or earlier receipts are rewritten.

After a source change, use `--out <fresh absolute directory> --compare-generated
<prior matrix output>` to compare all eight generated translation units without
compiling or running them. The comparison requires the source hash recorded by
each executed matrix row and rechecks the previously observed tool inputs. Old
receipts without those per-row hashes cannot establish equivalence. Exit 0 means
the offline comparison matched; `COMPARISON.json` always reports `pass: false`
and zero newly executed cases. This is not a cache hit or current acceptance.

Release/Checked each execute current plus three compiled semantic controls:
remove both Clear pipe gates; remove the lifecycle early pipe gate; move Clear
after rearm checks. Each control must compile and hit its specified original
assertion. Build errors and unrelated failures cannot satisfy a control.
Global registration and its strict validator remain owned by the parent task.
No product, Steam, driver, service, device or real sleep operation is performed.
