# Monitor output consumers

The parent registers `sensor.monitor-output-signals` once. For a temporary, offline model and routing check from the mainline, run:

```powershell
node tools/monitor_output_templates_selftest.mjs
```

The offline command creates an owned workspace scratch directory and removes it on success or failure. To keep the bundle, report and documents, set `YMCC_MONITOR_MODEL_OUT` to a fresh workspace Temp, Build or Evidence subdirectory. Existing output names are rejected before building. This offline command does not run the browser, the retained template adapter or the full UI tool checks.

For the registered adapter, supply a fresh evidence directory and retain its receipts:

```powershell
node tools/ymcc_sim/global/monitor-output-signals/index.mjs --evidence-dir G:/YeManCC-Work/Testing/YMCC/Evidence/MonitorOutput-Fresh
```

The adapter requires all declared Node and UI tools, including the exact Edge runtime. A missing or changed file blocks verification even when the offline model succeeds.

The adapter executes a reviewed existing control-clock self-test plus actual dedicated HUD/notice entry pages with the real Vue renderer. It does not execute the native application, a real Host, devices, installed resources, user settings, live game identity, OS input or native desktop windows. Browser pages live only on their own random loopback port; all product network/IPC/settings/Steam/RTSS/native calls are explicit memory ports. Other browser requests are rejected. No historical Build directory is needed.

The continuous fixture uses actual monitorOutput, coordinator, desktopHudOwner, createHudSampleSource, createHudClock, monitorHudOutputEntry, renderer and layout lane. Native create/ready/frame/layout/painted/close replies are injected, while the product consumers and lease/state logic remain unchanged. It confirms shown/one source/one clock reference and zero source/clock references after close. Separate pages check wrong identities, stale or repeated frames, hide and disposal, exact-owner close on transport expiry, pending layout ACK/next-sequence resubmission, late duplicate ACK after disposal, layout refusal, multiple windows and fresh-nonce reconnection. The actual notice entry checks admitted confirmed values, expiry, replay after hide and disposed callbacks. Layout tests call the real monitorLayout functions only; no claim about the entire App layout is made.

The retained worker runs the existing clock and template suites. It binds their output to the caller's evidence directory and redirects the reviewed compiler entry. It also verifies the OVL file identity and its owned copy. Template cases, including any failures, are assembled before a single exclusive report write. Use the actual receipt for case counts; static Host and OVL checks do not count as live application behavior.

The legacy label assertion may be corrected only in the owned evidence copy after the exact historical failure. An already-current assertion must be preserved without changes. Four negative controls check ID/label mismatch, visual order, default preset and a field swap with unchanged count. An unrelated exception cannot satisfy a negative control.

The preset guard compiles the actual Vue preset button loop and executes the component's choice and reset handlers against the model with in-memory settings, lifecycle and feedback ports. It checks the four field vectors against the independent reference in `tools/fixtures/monitor_hud_presets.mjs`, bank isolation, A/simple and B/minimal defaults, repeated clicks and retirement before saving. This is not a full component or browser mount. Historical selections in the October 14 document are not the current field contract.

The report separates source associations, exact compiled inputs and named consumer operations. sourceHashes bind current product and tooling bytes, checked again before success. Missing result, nonzero retained execution, a browser case failure or source drift fails the selected adapter. Each browser case has a five-second deadline; the retained worker and global adapter also have bounded deadlines. No CPU/FPS pressure or physical monitoring claim follows from virtual clock counts.

No product changes were needed. Browser bundles deliberately use Vue production mode: development devtools fallback timers are a fixture effect and are not classified as a product lease leak. Original failure artifacts are retained in this chat's evidence.

Known remaining gaps: real native publisher/window and visibility receipts, installed runtime, Steam/Decky and RTSS behavior, full App navigation/dragging, physical monitoring and performance measurement. The historical template label mismatch is resolved by the guarded metadata-only migration; no product expectation remains excluded.
