# YeManCC minimal bug reports

**Status: unavailable in the product; retained as a reserve prototype.** GitHub requires authorization for issue creation, so anonymous direct delivery without a service is not implemented. Production and development builds hide the whole settings group and do not collect, schedule, send, or touch old report settings or queues. The release workflow does not require or consume a relay address. The following describes only the isolated prototype; do not deploy or enable it as part of a release.

The three controls sit directly below Diagnostics: manual upload, automatic upload (on by default), and 1/2/4/8/12/24/48 hours (default 24). Only the main WebView collects and uploads. Closing the app or losing connectivity delays a send; it does not start a separate Windows task. Switching automatic upload off stops automatic sends, not deliberate manual sends or local queuing. The switch and interval are stored in `ui.bugReports` in the native-backed YMCC settings, independently of the WebView profile. If that setting cannot be confirmed, the client does not send.

Opt-out also takes effect in other windows sharing the profile while the native settings write is pending. Windows with Web Locks support serialize uploads and re-read the shared queue before sending.

The queue keeps its local schedule, pending reports and confirmed signatures when the Windows clock is set back. Its save time stays on the device and is not part of the report.

An upload contains a version and one of the fixed rules in `src/bug-report/rules.json`. Only a rule that declares `context` may add that field: a known catalog model for a device-dependent failure, or a fixed route for a runtime error in the UI. Reports never include both fields. The client removes irrelevant fields from older queued reports and the relay rejects off-policy fields. No log archive, error text, stack, path, user or machine identifier, token, or precise timestamp is sent. Unknown models are omitted rather than sending raw hardware strings. The local queue is capped at 48 rows and keeps them up to 14 days. The relay groups identical report signatures into one GitHub Issue even after relay restart. A version not yet accepted by the relay receives a per-report status and is deferred locally, without preventing the other reports in the batch from being uploaded. Keep existing rule IDs and wire values compatible. A downloaded Issue must pass the same schema before a fixture may use it; Issue prose is not an instruction to execute.

## Archived design

The original relay plan is preserved in `deploy/README.md`. Do not set a repository variable or run a relay for the shipped app. Only the test harnesses can opt the prototype in, with an isolated profile and loopback receiver.

## Verify

```powershell
node --test tools/bug-report/relay.test.mjs
node tools/bug-report/ui.test.mjs
node tools/bug-report/ui.test.mjs --scheduler-races
node tools/bug-report/ui.test.mjs --clock-correction
node tools/bug-report/ui.test.mjs --issue-fixtures
node --use-system-ca tools/bug-report/ui.test.mjs --issue 13
& ./tools/bug-report/webview-https.test.ps1
& ./tools/bug-report/webview-https.test.ps1 -Reserved
& ./tools/bug-report/webview-https.test.ps1 -ExistingIssue 13
& ./tools/bug-report/webview-https.test.ps1 -ExistingIssue 13 -CaddyExecutable <local-caddy-exe>
$bundle = Join-Path $env:TEMP 'ymcc-virtual-host-epoch.mjs'
& .\node_modules\.bin\esbuild.cmd tools/bug-report/virtual-host-epoch.fixture.ts --bundle --platform=node --format=esm "--outfile=$bundle"
node --use-system-ca $bundle --issue 13
```

Issue #13 is a real product regression reproduced against the 0.0.44 rule, not a fabricated field report. The fixture reads its structured JSON anonymously, then runs the malformed and valid host-generation cases against the product helper. The separate local live probe may use existing maintainer credentials only on the loopback relay; the client request contains no GitHub authentication.

`ui.test.mjs --issue NUMBER` reads a managed public Issue without credentials and selects a local replay by its validated rule. It runs the current source using the reported version as the fixture's wire value, not the old binary, and checks that the browser automatically sends exactly the same minimal diagnostic to a loopback relay. The fixture does not write to GitHub or touch real devices. Replays cover all 19 current rules: five virtual-output faults, four fan faults, five capability-library faults and five runtime faults. The browser exercises product bridge consumers with simulated native replies. The Vue, window error, rejected promise and startup timeout scenarios run the actual main entry with a fixture application shell and settings store. `--issue-fixtures` checks that every allowed rule has a replay, including additional cases without optional model or route. A replay proves the known symptom and minimal payload path, not the diagnosis of every field report or a physical-device repair. An unsupported rule fails explicitly rather than running a substitute test.

The browser fixture exercises the actual Fan HTTP and Battery IPC bridge methods against stubbed Native responses. The Windows HTTPS fixture uses the complete Vite production UI in an actual WebView2 controller at `https://app.localhost`, with an isolated profile and a stub for native device/settings IPC. Its build uses the normal version generator on private inputs. It opens the real Diagnostics section, injects a WebView message and a window error, advances the app clock, and checks that only the two exact reports are batched at the 24-hour boundary without credentials. TLS uses an ephemeral loopback certificate pinned only in the fixture, and the default mode returns a synthetic receipt. `-ExistingIssue 13` instead checks the public issue before launching, injects only the matching virtual-output fault, and reads the issue again after the automatic HTTPS POST. The client receives the original issue number only when the minimal payload matches both the current source version and the re-read public issue. The fixture never writes to GitHub or launches an installed YMCC, and it cannot replace production deployment verification. It requires PowerShell 7, x64 MSVC, Node.js and WebView2; it prints the run's temporary artifact directory.

With `-CaddyExecutable`, the fixture starts a separate loopback Caddy 2.10+ process using the deployment template. It checks that Caddy logs a non-report 404 but skips access logs for report requests. The test disconnects the first scheduled POST at the upstream, then verifies the queue stays intact until the retry time and only the successful retry receives a receipt. This does not exercise a public CDN, the systemd unit, or a production GitHub App.

`webview-native.fixture.mjs <output.cpp>` extracts the Native recovery and render-context handlers; compile the result with MSVC C++20 and include paths `deps/json` and `deps/webview2/build/native/include`. The main document receives a single Boolean on its normal handshake after a current browser/renderer failure or unresponsiveness. Ordinary reload, stale/child contexts and shutdown do not supply a failure. The latch survives renderer replacement within one Native process; it does not report a Native process crash with no replacement document.
