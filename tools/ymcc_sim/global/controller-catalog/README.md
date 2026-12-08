# Unified controller standard-input consumers

Run `node tools/hc_controller_input_consumer_selftest.mjs` for a local run with a temporary output tree and child SDK caches that are removed on exit. Validated phases release their local build trees immediately unless a later phase needs them; the frame source stays available for the fault builds. Set `DOTNET_ROOT` to the reviewed .NET 10.0.400 installation when it is not installed at the default system path. Orchestrated runs can request `--out <fresh-workspace-directory>` to retain the complete `result.json` and its referenced evidence; temporary caches are still removed. In the workbench layout, this output must be outside the source checkout but inside the workbench, and must not traverse a junction or symbolic link.

2026-10-20 cancellation regression: the exact current final-frame consumer now executes 177 scenarios/2962 assertions in each Release/Checked and diagnostic off/on configuration, retaining the original 169 cases and adding eight post-assembly/Connect target/capture-disable checks. Current feedback SourceToken/receipt headers and the exact dispatch-scope type are included; serial feedback methods remain explicit inert terminals and motor forwarding is outside this acceptance. The full Coordinator/managed case separately exercises ordinary input after actual settings OFF, with and without capture TLS. The four original classifier consumers and five compiled metadata faults remain required.

2026-10-20 requested-type ownership: exact final-frame scenarios increase to 181/2982 per configuration with four post-assembly/Connect requested-vs-bound type mismatch cases. The frame read uses a derived atomic pair fact updated under the existing settings/bind/clear persona lock, without a new per-frame mutex or string copy. Fragment fixtures supply that fact explicitly; the full Coordinator tests execute its real producers and verify subsequent current-type input resumes.

The original `controller.unified-standard-input` also supports the explicit
`--common-hid-runtime-only --common-hid-runtime-case source-binding` selection
through the existing optimizer with `--test controller.unified-standard-input`.
Use `--MainFile` and `--HeaderRoot` to bind a frozen baseline or private candidate;
`--rerun` requests its actual software execution. This selection compiles the
unchanged production `sameXusbSource`, `interfaceNode`, `propertyString`, inspect,
capture and read functions with typed CFG/HID memory ports. It does not replace
the binding function with a boolean port. Its exact 25 scenarios cover devnode
and full-ID agreement, original XUSB ancestry, strict refusals, later admission
and sample-generation checks, and one ROG-shaped press/release/read sequence.
The descriptor is synthetic; passing does not establish a field device repair.

For Win5 with the original virtual SD Host retained across two wakes and an
Xbox fullscreen exit/re-entry, use the same original ID with the explicit
`win5-kept-wake` projection:

```powershell
$case = @('--common-hid-runtime-only', '--common-hid-runtime-case', 'win5-kept-wake')
& 'G:\YeManCC-Work\Testing\YMCC\Run.ps1' -Optimized -Mode run `
  -Tests controller.unified-standard-input -Rerun -BudgetSeconds 120 -ExtraArgs $case
```

One compile and one native selector exercise the original isolation reader,
shared power dispatch and Raw queue fence with simulated HID, permit and
power inputs. This case does not read `main.cpp`; an explicit `--MainFile`
is rejected. An optional `--HeaderRoot` supplies every required header from
one source directory, without fallback to the live tree. The projection
does not run by default, does not grant an automatic cached pass, and does
not verify immediate enable failures, hardware, or game consumption.
The selected public case passes its actual deadline to both child processes.
Tool preparation and the children draw from the same remaining time, with
cleanup reserved and the original stage limits kept as caps. An insufficient
remainder fails before launching the next stage; it is not a skipped pass.

Other runtime selections retain their existing projection. The historical
observation suite does not cover this binding function. No new test ID, module
minimum or default release gate is added. Keep the owned evidence path short
enough for the native compiler; this selection rejects generated include paths
longer than 259 characters before compilation.
