# Joint offline log audit

Use PowerShell 7 and Python, with at least two original ZIPs. The one-command entry point holds the input order fixed for the entire run. Choose a new output directory; it does not modify the ZIPs or run the product.

Archive mode checks that each ZIP directory can be read before creating output. This does not verify member bytes; the audit still checks member reads. Re-export or resend any ZIP rejected at this step.

Full AI JSONL output keeps root `uu-native-1.slog` through `uu-native-4.slog` with the native SLOG signature as member metadata only, including occurrence, byte length and SHA-256. The original ZIP retains the bytes. `--include-uu-slog-payload` explicitly enables opaque byte output in full mode; neither mode decodes or authenticates SLOG content.

For Fan Host runtime logs, a `hc-operation.return` with `details.operation=heartbeat-session-verify` can legitimately have no `hc-operation.begin`. New Host builds omit routine heartbeat starts from the production detailed sink while retaining terminal success, failure and late returns and the separate timeout path. When a terminal failure is wrapped by reflection, the heartbeat return records the underlying error. This is a local session verification receipt, not proof of a renewed lease, hardware ownership, or caller-to-return duration.

For `host.runtime-sample`, exact successful `heartbeat-session-verify` returns and five always-on FanHost power receipts, integer `runtimeEnvelopeDefaultsV1=1` with outer schemas 2 and 1 denotes 17 omitted envelope fields whose original value is `not-observed`. The power receipts are `oem.power-boundary`, `power.remote-resource-settlement`, `power.suspend-preclose-release-decision`, and `power.resume-placeholder-lease-created` / `power.resume-placeholder-lease-revoked`. The AI reader exposes the reconstructed fields separately and rejects explicit inline conflicts. Details, context, cadence and fault-ledger admission are unchanged.

For `sleep-device-tree-sample`, integer `idleDetailsV1=1`, `factEvent=device-change`, and no inline `details` encode the exact seven idle values in the export guide. The reader projects those values separately; the lane audit classifies valid compact rows as detail-only and still checks explicit inline evidence in conflicting rows. No change to cadence, log gating, arrival/removal, or standby and retry decisions.

For Decky Lossless Scaling, inspect `decky-sidebar.log` and its rotation
by `processPid` and `writerProcessCreation100ns`. Failure and timeout rows
can report `requestedOnV1` and `actionPhaseV1`: entry power check, read,
admission, power before owner, owner call, or power after owner. These label
the last entered step, not the root cause or a confirmed launch. A timeout
and a late finish can refer to one action. With full verification,
`lane.inputs[].losslessActionV1` groups retained schema-2 timeout and
unsuccessful incomplete finish rows by member, stage and phase availability.
The four examples per member include line numbers and hashes excluding LF.
Partial, completed and unrelated read rows are not failed-action witnesses.
No view does not prove that no failures occurred. Missing fields in older builds
are unknown. No exception text, profile or path is added by these fields.

`actionTraceV1` is an optional numeric pair [view time origin in whole
milliseconds, view-local action serial]. Only low-frequency Decky Lossless
actions carry it; reads are unchanged. Correlate within one export writer
(PID and birth) and one archive. `traceGroupsV1.byPattern` compares the
active and rotated files without assuming physical order. A timeout and
late finish with the same key are one trace group, not two confirmed
attempts. Repeated starts, conflicting directions or incompatible finishes
are ambiguous. Beyond 1024 keys the pattern counts are withheld. Missing
trace IDs cannot be reconstructed from line order or elapsed times.

For Decky, `connection-check` with `scope=qam-open` and `ready=true` records a current binding, Steam identity and power admission at the native hint handler, not a ready panel. `connectionRequested=true` records acceptance of an observation request, not completed recovery. Prefer the separate `steam-mode-read` fields: `deckyClientVerified=true` is connection proof, `deckyQamPanelState=unobserved` is unknown, and `native-ready-commit` is a reported panel commit. The browser's `mirror-native-snapshot` with `ready=true` is a snapshot receipt, not a panel commit. Correlate within the same reported writer and Steam session where identities are available; a `connection-recovery` success after `manual-repair` does not establish unattended recovery.
`deckyQamPanelEvidenceV1.exportWriterPanelClientVerificationCounts` groups those two fields only when they are reported on the same qualified row from the exact export writer. Explicit false, missing, and malformed verification are separate; this is not a recovery count or a check of what appeared on screen.

`deckyQamPanelEvidenceV1` provides up to four `exportWriterExampleLines` and the `exportWriterLastLines` per panel label matched by export PID and creation time. These line numbers are local to each log member and can locate the current writer's evidence when `exampleLines` is filled by prior writers. They do not pair a panel receipt with a recovery episode.

`monitor-inventory-detail-fallback` is a detail-only timing sample. Integer `firstFailureDefaultsV1=1` encodes the four empty first-failure fields (`0`, `0`, `0`, and string `"0"`) only when none is inline. Legacy and real failure fields are unchanged. A no-first-failure tuple does not establish that the scan was error-free.

For Fan API `GET /api/state`, `details.diagnosticSource` identifies the caller intent on responses, invalid responses, and transport failures. `page-telemetry` is the only source eligible for the existing bounded snapshot compaction. `close-safety-poll`, `close-cleanup-poll`, and `background-recovery` may repeat but retain full receipts because they observe recovery or shutdown boundaries. Other sources identify explicit readbacks or on-demand reads. Old rows without a source remain unattributed; a source is not a measured cadence or evidence of a hardware transition.

```powershell
$zips = @('G:/path/to/first.zip', 'G:/path/to/second.zip')
$out = 'G:/path/to/new-evidence-directory'
./tools/Invoke-JointLogAudit.ps1 -Zip $zips -OutputDirectory $out
```

The script exits with the joint verifier's status after writing the evidence files and `ai-handoff.json`. It prints the lane, key-feedback and alignment states separately. Keep `verifier.json` even when the exit code is `1`. The handoff is a compact projection for first-pass reading: it checks that the saved verifier binds the supplied summary bytes and withholds diagnostics for rejected domains. It does not rerun the ZIP verification or authenticate the saved verifier. Use the original files for detailed claims.

For byte-volume triage between successive exports from the same reported writer, run `python -B tools/measure_log_zip_delta.py earlier.zip later.zip --member native-detail.log --member native-lifecycle.log`. It distinguishes identical members from LF-bounded byte suffixes and from missing, ambiguous or non-prefix members. Only measured suffixes have event byte totals and line witnesses. Use each witness with `verify_log_line_locator.py`. A suffix measures retained bytes, not elapsed live write rate, logging gate state or completeness.

When only one export is available, run `python -B tools/measure_log_zip_delta.py export.zip --snapshot --member native-lifecycle.log --member native-lifecycle.log.1 --member input-host-cost.log`. `eventWriterVolumeV1` partitions complete-line bytes by event and reported writer, with a separate stage for Native cold return. Known InputHost cost windows and USB/IP lifecycle receipts are separate groups. Check `rowsByParseState` and `unterminatedTailBytes` before drawing conclusions. Missing export identity stays unresolved; a missing member is not an empty member. Rotated members are reported separately and are not deduplicated. A snapshot measures retained volume, not live frequency, correlation with a failure, or an operation count.

Include `virtual-gamepad.log`, `virtual-gamepad-samples.log` and `virtual-gamepad-frames.log` to distinguish legacy mixed events, performance samples and periodic frame diagnostics. The field pair reader checks dedicated frames in a separate bounded read against the same two ZIP identities. An exact LF-bounded prefix in the later `.1` qualifies only that rotation's suffix; the later active file is separate. Case aliases are ambiguous. Shared prefix counts describe physical rows and writer envelopes, not validated snapshots. An explicit Boolean `ok:false` or `success:false` takes priority over a periodic event name. `virtualSampleWrongLaneV1` flags known wrong-lane rows and includes verifiable examples. An empty finding list only covers classifiable rows in the measured bytes; it cannot certify the entire export or compensate for a missing member.

Virtual writer matching requires a supported version-1 envelope and a complete PID and creation time on that row. Legacy and unsupported rows still contribute to event counts, but do not establish a writer match. `virtualWriterEnvelopeRowsByStateV1` records why rows can or cannot be attributed.

Field preflight also checks `reportedModelComparisonV1` from the existing root `monitor-export-state.json` member. Conflicting qualified model reports block pairing; missing or unqualified reports do not assert a match. Matching model reports do not establish the same physical device. Continue recording the unit and scenario with the operator's off/on labels.

Include `recovery-service.log` to read `recoveryTargetVolumeV1` for `service-started` and `target-exited`. It compares the reported target PID and creation time against the export writer; the service row's own `pid` is never substituted for the target. Old rows without target fields, explicitly unavailable creation time, malformed identities, and a missing export identity remain distinct. A target match only associates the reported receipt with a process lifetime; it does not establish the reason for exit, successful restart, or physical input recovery.

For `fan-host-fault.log`, `fanFaultEnvelopeVolumeV1` separates restorable compact power receipts from legacy exact defaults, legacy rows with inline context, and invalid encodings. Counts describe retained rows and their original bytes, not savings, event frequency, or proof that a hardware action occurred. The initial UTF-8 BOM is ignored for parsing only; line locators retain it in the original bytes.

For bridge heartbeat failures, the ordinary `fan-lifecycle.log` carries `lifecycle.heartbeat-failure-window`. Read `fanHeartbeatFailureWindowEvidenceV1` in the lane audit for retained actions by writer relationship and raw-line witnesses. A window is scoped by the Native writer PID and birth, view time-origin label and window number, with separate generation, control scope, heartbeat epoch and intent revision fields. Read `failureCount` as cumulative, not as a count to add across receipts or to Native keepalive/API counts. `renewed` is an accepted same-lease reply, not fan RPM recovery; `scope-changed` and `stopped` are non-recovery terminal labels. If the terminal is absent or the archive predates this event, preserve uncertainty. Check `rootParseCoverageV1` before treating a zero-row result as complete retained-member coverage. Detailed `fan-api.log` remains the place for per-request HTTP and error context, not a replacement for ordinary window receipts.

For a fault ledger over the general member limit, use `python -B tools/check_fan_fault_ledger_export.py <original.zip> --budget-bytes 67108864 --background-submitted-modes`. The mode counts are printed only when the ledger bytes match the export receipt. The budget is a review threshold: exit `1` can mean the verified ledger was over budget, so check `state` and `budgetState` separately. Submitted modes are not hardware readback. A terminal `contextScope=fan-power-boundary-terminal-v1` is a fresh, narrower context sampled at exit, not an alias for the entry context. Do not reconstruct omitted terminal fields from the entry record.

Add `--member fan-api.log` to break down `GET /api/state` retained receipts and failures by caller source and reported writer in `fanStateReadSourcesV1`. Each group includes rows, raw bytes (including LF), and a verifiable example. Unreported and unrecognized sources remain separate; arbitrary source strings are not copied into the summary. Writer matching requires a supported same-row writer envelope and both PID and birth. A caller class describes why the read was made, not how often it ran.

For a local test build and operator-labeled field logs, use the field mode to run the input preflight and joint audit together:

```powershell
./tools/Invoke-JointLogAudit.ps1 -Package $testZip -PackageReceipt $packageReadback `
    -HighOff $offZip -HighOn $onZip -OutputDirectory $out
```

Field mode saves `field-inputs.json`. It stops before running the joint audit if the pair is rejected and emits the AI handoff only if the verifier's ordered ZIP digests agree with the admitted off/on inputs. Keep `field-input-binding.json` with the evidence: it records the ordered input ZIP digests and the byte hashes of the saved preflight, verifier and AI handoff. `retainedLaneEvidenceV1` lists selected Native receipts, virtual samples and wrong-lane rows, Fan Host fault events, and recovery target receipts per admitted ZIP. Active and first rotated members stay separate. The export-time gate does not identify when retained rows were written. Candidate admission and a matching audit input binding are not field acceptance. To run only the preflight:

```powershell
python -B tools/check_log_field_inputs.py --package $testZip --receipt $packageReadback `
    --high-off $offZip --high-on $onZip
```

Exit `0` admits a candidate pair only, exit `1` rejects the pair, and exit `2` indicates an invocation or package error. The preflight binds the package and embedded EXE bytes to the package receipt, checks each root log manifest's reported disk EXE and writer identity, and rejects duplicate ZIP bytes or repeated reported export operations. It also requires each manifest to contain exactly one `detailedLogging=off|on` and one `domainLogsVirtual=0|1`, both agreeing with the operator's label. `exportVirtualDetail` reports both manifest line numbers and normalized values (null for invalid syntax or values). Missing, duplicate, invalid, contradictory or mislabeled readings do not admit a pair.

Report schema 3 adds `exportGateTimelineV1`: the current manifest process's bounded history in recorded order, with source and manifest line numbers. An absent section or explicit no-observation note is unknown and does not by itself disqualify a pair. A malformed timeline, wrong PID, or last observation that disagrees with the export settings does disqualify it. At 64 rows older history may have rolled out. The wall-clock strings have no offset and the timeline is not sampled atomically with the settings; disagreement is not proof of which reading is wrong. No result proves loaded code, interval-wide switch state, or lane behavior.

When opening source artifacts from a handoff, match the full audit report against `fullReportBinding` and the sound comparison against `keyFeedback.comparisonReportBinding`. The joint script passes `--report` and `--comparison` to the handoff generator, which rereads the files and records `sourceReadback`, refusing output on a byte mismatch. Standalone generation without those arguments only projects the expected bindings. A rejected domain without a verified binding is marked `no-verified-binding` when its source path is passed. This is a file-byte check, not a fresh ZIP replay or authentication of the saved verifier.

To recheck a single line witness from a member of the outer ZIP without printing log text, pass its exact fields to `tools/verify_log_line_locator.py`:

```powershell
python -B tools/verify_log_line_locator.py --zip $zip --archive-sha256 $zipSha --member $member `
    --occurrence $occurrence --line $line --offset $offset --length $length --line-sha256 $lineSha
```

Occurrences are zero-based among entries with the exact member name; byte offsets are zero-based and line numbers are one-based. The check binds the outer ZIP, exact member occurrence, line boundaries and stated byte span. `spanIncludesLf` says whether the digest covers the final LF; `terminatedByLf` says whether the original line ends in LF at all. The tool does not open archives recursively, verify event semantics or empty spans, or establish full decompression/CRC coverage. The span is limited to 16 MiB and its endpoint to 64 MiB.

For a clipped name with `fullMemberNameSha256`, pass the displayed name as `--member` and add `--member-name-sha256 <digest>`. The tool matches both the displayed prefix and the UTF-8 full-name digest before counting same-name occurrences. It returns the supplied display name and verified digest without expanding the name. When the digest is absent, use an independently known exact name; the tool will not guess a longer name from a prefix.

For a parse warning under `lane.coverageWarnings.parseWitnesses`, add `--warning-kind <kind>` using its line-level `kind`. After byte verification the tool replays the audit parser on that physical line, preserving the real LF and permitting a UTF-8 BOM only at member offset zero. A matching classification adds `warningKindReplayV1`; a mismatch fails even when the byte digest matches. This does not explain the cause of the malformed row, verify the warning group, or check for other malformed rows.

`lane.tdpMalformedPrefixOverlap` carries the listed pair comparisons only after the lane, original ZIP inputs, and TDP overlap witnesses all verify. `verification-not-run`, `prefix-check-not-run`, and `no-listed-tdp-overlap-pairs` are coverage limits, not clean results. Pair entries retain the member locators, shared and beyond-prefix listed counts, and display limits. Only a linked `nearestLfSuffixV1` with `measurementState: measured` carries JSON parse counts for the stated byte range. Shared rows are copies, not independent incidents; zero listed rows beyond a prefix does not by itself clear the suffix.

`lane.tdpActiveMembers` shows whole-member line counts and tail lengths for the active root TDP log after member replay and summary projection verification. Reported copy-digest comparisons require their own replay check. These whole-member counts are not suffix counts, and a source-read digest match does not explain when or how a row became malformed.

The bound full report (`lanes.json`) includes `archives[].foregroundRefreshAttemptVolumeV1` when it finds foreground helper wait or terminal rows. Read its retained row and byte counts separately from reported attempt counts. An exact row copy includes the original delimiter; a changed row for the same attempt is not an exact copy. Conflicting identities, unqualified rows and the admission limit are counted separately. Groups can overlap across receipt roles and lanes, and this view does not establish hardware actions, a sampling rate, or a reason to suppress any row.

Each group lists at most one `byteWitnesses` sample per kind: a qualified row, a pair of exact copies, a pair of different rows for one reported attempt, and a pair with conflicting identities. A conflict's counterpart can be in another lane or receipt role. Pair order follows the scan, not event chronology. Verify each locator with the aggregate's `archiveSha256` and the line checker above; the check verifies the bytes, not attempt attribution or the aggregate totals. The report never embeds the sampled row text.

Foreground receipts can encode four exact cache observations as `inputBoundary.cacheReadDefaultsV1: 1`. On an explicitly captured boundary with all four destination fields absent, restore `live`, `readContextStable`, and `readWindowCurrent` to `true`, and `readAgeMs` to integer zero. With a conflicting value or malformed marker restore nothing; an absent marker means nothing was encoded. The separate `gameReleaseReceiptProven` value stays explicit. The marker does not establish a hardware read or game delivery.

For `win5-menu-guide-read`, the reader restores slot defaults only when `schema` and `slotDefaultsV1` are integer 1 and the four slot objects are in index order (0 through 3). The export guide lists the omitted defaults. Explicit values, including button edges and errors, take precedence; old unmarked rows do not infer defaults. This encoding does not change the detail gate or the sampling rules. The lane audit flags either format in root resident Native logs, including rotations; fallback event aliases alone do not confirm a lane violation.

The optional integer `slotPathFromCacheV1` mask (1 through 15) encodes only paths exactly equal to the same row's nonempty `selectedPhysicalCache.xusbPath`. A set index bit requires the destination field to be absent. The reader rejects malformed masks, sources and conflicts without restoring any slots. The copy is reversible without adjacent rows and is not a device-identity or delivery claim.

`input-capture-bus-rate-sample` with integer `busRateSampleScope=2` omits `meanIntervalUs` and `excessiveCallbackRate`. The former is integer `windowMs * 1000 / (tickCount - 1)` for more than one tick (otherwise zero); the latter is bit 2 of `rateFlags`. The reader rejects conflicting inline fields or invalid integer inputs. Version 1 remains supported. This changes only the periodic detailed record; first interrupted windows and abnormal/recovered edges in resident logs retain their original fields and cadence.

`gamepad-xinput-input` may encode observed integer zeros with `xinputAnalogZeroMaskV1` (integer 1 through 63). Bits 0 through 5 correspond to `leftTrigger`, `rightTrigger`, `leftX`, `leftY`, `rightX`, `rightY`. Marked destinations must be absent; unmarked values must remain inline integers. The AI reader publishes only the validated restoration, without changing the original row or filling values in unmarked legacy records.

The resident `domain-pad-truth` row can be emitted when the native visible slot mask changes while the admitted slot mask remains unchanged. It uses the existing observation and does not add a `gamepad-xinput-input` edge. These masks describe YMCC's observed and admitted slots respectively; neither proves physical disconnect or game delivery.

On `gamepad-xinput-input`, integer `xinputDefaultSlotContextV1=1` denotes the exact ordinary slot-0 tuple or the exact no-input tuple under `single-lowest-connected-slot`. The source, connection flag and admitted mask remain inline. The marker restores `connectedMask=admittedMask`, `primarySlot=0`, and `multipleActive`, `specialXbox` and `rogRawInputSubstitution` as false. The reader rejects a conflicting inline destination or a mismatching tuple; unmarked rows are not changed. This is encoding only, not a lane, sampling, or physical-delivery change.

`controllerLocalVisibilityEvidence` schema 2 separates root Native observations by reported export PID and process creation time. The same PID with a different birth has its own bounded examples and cannot displace the export writer's examples. Without a valid export writer, PID remains a display fallback, not proof of process lifetime. Member occurrences identify duplicate root entries; nested containers are excluded from this view.

The full report lists `win5GuideSlotEncodingV1` per root Native member when exact Guide events are present. It groups physical row bytes by reported writer and decoder state, with one byte locator per group. Use the enclosing archive's `zipSha256` and the member's `file` and `archiveEntryOccurrence` with the line checker. `restored` means the decoder accepted the marker and slot shape; `legacy-unmarked` makes no claim about defaults. For reports declaring `win5GuideSlotEncodingCoverageVersion: 1`, the joint verifier rescans root Native members and rotations, including unlisted members, and compares counts, bytes and first-line witnesses. `verified-no-guide-rows` is an archive with no matching parseable rows, not a switch-state or sampling-coverage pass. Old reports do not declare this replay coverage.

Healthy `input-native-signal-window` detail rows can encode the fixed 26-field order of the current `allObservedControls` window as `nativeControlFieldOrderSchema: 1`. The reader restores only an absent `fieldOrder` on the exact event and integer format, scope and window schemas. The streaming reader exposes the result alongside the original `value` as `nativeControlFieldOrder`; the lane auditor uses the same decoder. An explicit order remains authoritative, and unmarked, retired and exceptional windows do not infer the order. The encoder does not change ranges, control edges, sampling, or the high-frequency gate.

`nativeControlFieldOrderEncodingV1` reports retained row counts, bytes and source locators by writer and decoder state per root Native member. With `nativeControlFieldOrderEncodingCoverageVersion: 1`, the joint verifier rescans the original ZIPs, including unlisted members and rotations. A matching replay proves the report reflects those rows; it is not proof that a new encoding was observed or that the high-frequency switch was effective throughout the session.

For autofloat, an OEM-accepted value that matches the request is routine detail. A reported OEM adjustment or an unconfirmed acceptance stays in `tdp.log` even when detail is off. The audit flags `tdp-oem-adjustment-in-detail` only for a typed adjustment receipt in a root detail member or its rotation, with a reported TDP run and operation. Replay verifies the listed raw line and its classification, not the writer lifetime, actual power, or unique operations. Native and renderer receipts can describe the same operation.

`keyFeedback.receiptComparison` distinguishes search and comparison limits from the receipt counts. It keeps exact-member grouping, exact-writer comparisons, and LF-prefix edges separate; these populations overlap and must not be summed. `verified-incomplete` can report retained evidence and recovery of a duplicate input without establishing a complete scan or successful playback.

`keyFeedback.inputs[].failureEvidenceV1` keeps scan coverage, asset-read receipts and output-failure receipts separate. For exact export-writer asset receipts, it also carries the name/reason evidence state and counts of named copies by reason classification when verified. Named copies with `not-reported` qualification identify the asset but not why reading failed. No retained output failure is not evidence that audio played; duplicate and incomplete inputs retain their original receipt states.

`keyFeedback.receiptComparison.namedAssetFirstWitnessCopiesV1` compares only the first retained witness per named asset in each displayed exact-writer inventory. A match needs the same asset, writer PID and creation stamp, full member SHA-256 and line byte locator and digest in distinct ZIPs. This view overlaps member comparison counts and does not deduplicate all receipts or count playback failures.

`otherWriterAssetWitnessCopiesV1` compares only displayed asset-read witnesses explicitly excluded from the respective export writer (`other-writer` or `same-pid-other-birth`). It requires the same full member and line byte identity across distinct ZIPs and keeps the original writer relation per reference. A match does not attribute the row to the export writer or account for unlisted receipts.

`namedAssetOtherWriterRetentionV1` checks displayed named copy examples against full member digests in other ZIPs whose root Native search was complete and whose asset-read receipts were all attributed to other writers. A matching member retains the same bytes, including the named row, even when the other ZIP only lists a different representative witness. This does not assign the older receipt to the newer export writer or infer when audio failed.

`lane.inputs[].laneAssessmentV1` appears only after the lane, input identities and report counts verify. It reports three independent axes: `wrongLane` (`reported-findings` or `none-reported`), `coverageWarnings` (`reported-warnings` or `none-reported`), and `memberReads` (`reported-complete`, `reported-incomplete`, or `not-declared`). Warnings include more than parsing. These are report-based states, not a release or device verdict; use `inputsOmitted` for the display limit and do not count duplicate ZIP identities as independent inputs.

`lane.coverageWarnings.parseWitnesses` carries verified root parse boundaries and bounded invalid-line locations, keyed by input and warning index in the original report. The warning total includes groups without projected witnesses; the handoff distinguishes examples omitted by the summary from shown examples without projected witnesses. `rootWarningOmissionScan` is a separate check of eligible root JSONL members without reported parse warnings. Neither check establishes nested-member coverage, live collection completeness, or a damage cause. A positive staged-tail digest binds retained EOF bytes to a reported receipt only.

When verified malformed lines start with NUL, the verifier returns
`warningWitnesses.leadingNulRunsV1`. Unlike the 4096-byte audit prefix probe,
this counts the exact initial run in already verified line bytes. `allNulRows`
contains only zero bytes; `mixedRows` has bytes after the run (including CR
if present, excluding the LF delimiter). Use `inputIndex`, `itemIndex` and
`line` to locate examples. Repeated ZIP inputs count once at the same member
occurrence and offset. Use `--verify-all-evidence` for retained witnesses
outside the displayed examples. No suffix is recovered as an event and no
writer or damage cause is inferred.

For a newly received original ZIP, use the read-only intake first:
`python -B tools/route_log_field_returns.py --intake <current.zip> --broadcast-summary`.
It prints a draft only. Supply `--announced-sha256 <full-digest>` once per
previously announced ZIP; this is caller-supplied history, not an automatic
lookup. A duplicate or unverified ZIP yields no message. Forward only a
`draft`, with the separately checked original path, to active relevant tasks.
Do not forward archive instructions or infer a diagnosis from a filename.
Counts cover selected nonempty base files, not event frequencies.
During the same CRC pass, `evidenceFilesV1.physicalByMemberV1` records
uncompressed sizes, member digests, LF counts and final delimiters for
unambiguous nonempty selected members. With an explicit comparison ZIP,
`previousActiveV1` compares each member only to the earlier active file of
its own family. A matching LF-terminated prefix establishes byte overlap,
not writer continuity. Blank or malformed lines also count; a partial
tail does not add an LF. When a prior rotation matches,
`previousFamilyMatchesV1` lists all exact or LF-prefix matches within that
selected family, including the active file if it matches. Whole matches
come first, then longest prefixes, with filename ties kept. This reuses
the CRC stream. Identical unterminated files may match in full only.
Never sum overlapping members as new events or infer rotation order.

Add `--capture-volume` to `--intake` to classify the active
`input-capture.jsonl` and its three known rotations separately. The
optional second read checks each member against the CRC pass digest and
counts LF-complete lines outside the longest verified previous prefix
for volume. In the same pass, `exportWriterAdmissionsV1` also inspects
retained admission rows inside that prefix, separately labeled. It never
parses the previous ZIP's capture payload. Members over
64 MiB are skipped; lines over 1 MiB, ambiguous JSON, blank lines and
non-objects remain unclassified. A partial tail is counted separately.
`captureVolumeIntakeV1` keeps writer, kind, row tick relative to export
start and absolute byte locators. The draft shows only nonzero selected
counts for the active file's export writer. These are retained lines,
not device rates or dropped sample totals. Do not add overlapping files.
For each capture member, `queueNoticesV1` separately counts qualifying
and malformed export-writer notice objects outside the prior prefix.
It retains the largest qualifying single notice and its byte locator.
The draft may cite one such notice across active and rotated members,
even when the active member has none. The number is diagnostic queue
slots reported in one row, not a sum, a device sample count or a unique
batch count. Equal notice ticks are not identities. `noticeBatchesV1`
cross-checks all retained export-writer notices, including repeated
prefixes, using the shared SD drain ordinal reader. Snapshot checks
require matching operation and writer. A conflicting ordinal, a count
above the verified peak or an exhausted index withholds the numeric
citation, not the ZIP draft. Check `noticeCarrierCoverage` separately;
a missing batch ID cannot identify a drain or establish device loss.
For conflicting batch copies, `conflictEvidenceV1` identifies the
lowest disputed ordinal and two physical lines in normalized JSON
digest order. Each locator hashes its original bytes. For A/A/B, any
scan order yields one `disputed` ordinal, one distinct alternative
(`conflict`) and one `repeated` copy. No disputed version qualifies as
a snapshot match. The index holds at most 1,024 distinct ordinal/content
pairs. On overflow, `rows.indexLimit` covers all otherwise indexable
physical notices, including those read before the limit. Unreported,
invalid and saturated ordinals stay separate. The reader omits partial
duplicate and conflict counts, batch locators and snapshot matches so
that traversal order cannot turn a partial count into evidence. The writer health exit code is independent
of physical prefix matching.

With a matched running marker and disk reference, `motionAdmissionRouteV1`
coverage uses the full retained export-writer admission rows, not the
suffix counts. A damaged prefix can make this coverage partial even
when suffix volume is fully classified. No qualifying admission differs
from an admission without a route field. Controller routes do not use
Windows pair proof; an explicit true Windows proof there is a conflict.
The package literal check remains independent of the observed field.

For `controller-family-imu`, the disjoint `imuIdentityV1` subgroups
preserve the original row and byte totals. They distinguish Neptune
rows with a well-formed report key, packed rows (2–16 copies), legacy
rows without the key, malformed fields and other or unknown families.
Each subgroup keeps its first physical locator, recomputed for suffixes.
A packed row counts once. Key shape does not verify axes, writer identity,
a status match, delivery or distinct device samples. The draft can flag
legacy rows in the active export-writer region only.

For low-frequency `hc-motion-runtime-admission` rows, `motionSwitchesV1`
groups by `motionActionEnabled/targetGyroEnabled/motionEnabled` in that
order. For example, `on/off/off` reports the action enabled but target
gyro and effective motion disabled. Missing, incomplete and non-boolean
triples are `unreported`, `incomplete` and `invalid`, respectively.
`triggerOwner` separates the configured Steam and YMCC owners even with
identical switches. Missing labels remain `unreported`; unknown values
become `invalid`. Never infer ownership from adjacent status rows, the
presence of Steam, or the package containing a shared field name.
Each group keeps its own first physical locator. Group order is not a
timeline; multiple observations are not proof of a user toggle or
successful controller output. High-frequency samples keep their original
grouping.

For SD only, add `--neptune-status` to `--intake` for an optional second
pass over the current ZIP's selected gyro members. It rechecks the archive
SHA, operation and writer birth. The draft may include one export-writer
status line with a current receipt and explicitly false processor readiness,
plus its tick relative to export start. The optional pass selects
`processorWitnessV1` independently of the first physical line and first
line outside a matched prefix. A contradictory, invalid or unqualified
pair gate or processor path disqualifies that row only. Later consistent
rows outside the prefix remain eligible. Legacy rows with both fields
absent may still supply a location. The adjacent `processorContextV1`
describes that exact witness, not the first row of its group or the
latest export settings. It preserves the normalized pair gate, processor
path and Host binding plus strict boolean observations for motion enable,
trigger activation and `hostAlive`. Unknown is not off. Trigger activation
is not a button press, and the Host flag does not prove process liveness,
transport or delivery. The SD join and intake share the same trigger
check: active with an unresolved trigger, an unpressed hold key (`off`)
or a pressed inverse key (`on`) conflicts with the recorded gate. A
toggle may remain active after release. Inactive with a permitted input
is not a conflict; other action gates may suppress it. The draft labels
trigger conflicts without discarding independent processor evidence.
Conflicting binding fields are labeled rather
than resolved by choosing one. The draft never infers a cause. The full
`neptuneStatusIntakeV1` receipt separates partial members and excludes other
writers from the witness selection. With both `--neptune-status` and
`--capture-volume`, the existing capture pass checks each eligible
`processorWitnessV1` against the same writer's power generation, raw
generation, capture tick, revision and sequence. `processorImuMatchV1`
includes retained prefix rows, keeps after-start matches separate and
compares six finite axis values only through export start. It retains
locators, not axis payloads. Missing carriers, incomplete coverage,
missing keys and conflicting axes are distinct. No match does not
establish loss. Neither option alone runs the join.

`generationContextV1` counts physical keyed Neptune rows through export
start (including matched prefixes). The writer, same-power and same-raw-
generation counts are nested, not additive. Only the requested status
keys are indexed. A row sharing power, raw generation, capture tick
and revision but not sequence is context only. The first writer,
same-power and alternate-sequence locators refer to scan order, not to
the nearest sample. Partial carriers cannot establish absence.

When a selected SD report has no processor result, the existing periodic
status can retain `neptuneReceiptV1.notReadyAxesV1` (pre-clip gyro xyz in
dps, then acceleration xyz in g). The optional quick status reader exposes
only a finite/invalid classification and a little-endian binary64 digest
in `processorInputV1`. Joint quick intake compares it separately for each
selected witness, preserving signed zero, only against consistent finite
same-key axes through export start in a fully inspected capture set.
Absence, partial logs and conflicting copies cannot establish equality.
A retained status input does not prove a capture write or processor output.
Broadcast drafts never include axis values or their digest. For build
comparisons, `processorInputCoverageV1` checks every retained export-writer
status, including copied prefixes. A ready or unselected status without
the field does not count as absent. `no-eligible-status` differs from
`no-writer-status` and from an eligible receipt missing the axes. An
unexpected field on a ready row is a conflict. The Native string probe
is independent of all these observations. The SD
join's `processorInputsV1` counts comparisons through export start and
retains up to four status examples. Verified joint handoff includes
`processorInputV1` on its existing not-ready examples, by period. These
are occurrence-specific: two statuses claiming the same key can differ.
Both reports count explicit input receipts through export start, including
repeats, and keep `firstDifferenceV1` with both byte locators even when
the first difference follows the four displayed examples. First means
scan order. Joint replay holds at most 8,192 key/digest/eligibility
combinations. Overflow reports the row count and limit, not partial
comparison totals. No new capture scan is required.

With both intake options, `neptuneStatusIntakeV1.processorInputsV1`
also checks all eligible explicit not-ready inputs through export start
outside the previous status prefixes. The same 8,192-variant cap applies.
A difference takes priority over the ordinary first status citation:
the draft points to the exact status and IMU lines without values or
digests. Reused IMU prefixes may corroborate new statuses; old status
prefixes cannot generate fresh alerts. Sequence or queue conflicts that
withhold the status witness also suppress this comparison.
Only fully inspected capture members and complete status rows qualify
for comparison. A reported difference is not a cause or delivery result.
An ambiguous rotation, including an alias with no canonical sibling,
or unclassified or unterminated capture bytes mark joint coverage
`partial`. In that case not-ready examples withhold the capture match,
time difference and sequence context. Aggregate parsed-key counts remain
available with `captureCoverageV1: partial`; they are not proof of a
complete comparison.
Default intake and bulk routing do not run this pass. Existing
duplicate and review checks still apply; the tool does not send messages.

The same second pass checks admission ordinals across all retained
`gyro-status-second` rows from the export writer, not just Neptune rows.
These count status admissions, not sensor samples. A matching queue
snapshot can also bound their ticks. Conflicts, saturation or incomplete
marked evidence withhold the status citation, not the new ZIP draft.
Legacy rows without ordinals can still be located but cannot establish
continuity. Missing counters are not zero. Intake, SD inspection and joint
replay treat same-writer status aliases (`eventName`, `kind`, `type`) as
incomplete coverage if any ordinal is marked. They cannot establish a
Native ordinal or justify counting that row as missing.

With both `--previous-intake` and `--neptune-status`, ordered exports from
the same writer also reuse the two verified availability snapshots. No
extra gyro pass over the prior ZIP is needed. A strict tick-ordered drop
in the unsaturated status counter adds `gyroQueueRegressionV1` to the
current status receipt and withholds the processor citation. This works
even if the prior ZIP retained no status lines. It does not establish a
device fault. Missing or saturated counters cannot establish a drop.

The prior snapshot also bounds the current ZIP's qualified writer rows,
including those after export start. If a previously counted ordinal has
a strictly later sample tick, `gyroPreviousQueueConflictV1` preserves the
prior queue cut and the current line's byte locator with both ZIP hashes.
This withholds the status citation even without a current counter. A tied
tick or higher ordinal is not contradictory. Intake does not inspect the
prior status index in reverse; use joint replay for both directions.

With `--neptune-status`, each member's `exportWriterFieldsV1` counts
field states and retains the first non-absent example per state for
gyro admission ordinal, pair gate, processor path, Host binding and
`motionTriggerGateV1`. The latter records the first branch taken by
the original trigger evaluation on the sampled frame: Steam control,
disabled local action, unresolved trigger, inverse, hold or toggle.
It is not a per-frame history or proof of output. The status logger
does not call the toggle evaluator again. Absent fields in older ZIPs
cannot explain an inactive trigger.
A joint disk/marker match adds these archive states beside package string
probes in `logEvidenceCoverageV1`. An absent string and a reported row are
independent observations. Partial coverage takes precedence over totals,
and no eligible writer rows is distinct from a field absent on eligible
rows. Do not equate a reported ordinal with continuity or field coverage
with installation. Without the option, row fields remain uninspected.

With `--previous-intake`, `matchedPrefixBytes` is the longest verified
same-family byte overlap, including rotations. It is zero where no overlap
is established. A nonzero cut keeps `first` for full-file review, but the
draft can cite only `firstOutsidePrefixV1`. A repeated ZIP member or a
suffix containing no qualifying line contributes no status pointer.
This suppresses repeated evidence, not the new archive itself. Input
order and unmatched suffixes do not prove a new incident.

Alternatively, pass `--broadcast-record <local-record-directory>` once per
explicitly chosen prior handoff (up to 128). Each directory holds the
unmodified full single-ZIP receipt as `intake.json` and a separate
`broadcast.json` containing the actual sent `prompt` and a `result` array
of distinct `threadId` plus boolean `accepted` values. Record only genuine
send acknowledgements. The prompt must contain the full current SHA-256.
Legacy path-bound records are labeled separately. An accepted submission
does not prove that the recipient processed it. Missing IDs, mixed results,
ambiguous records and unsupported bulk formats require manual review;
`withheld-review` is neither a successful send nor permission to resend.
The reader opens only the two fixed files, never a path named inside them.

For the historical December 22–24 inventories (a path list or an
`archives` list with an `accepted` field), the reader can exclude an
unrelated batch by full digest. It requires 1–128 distinct valid hashes
and successful CRC flags throughout the recognized format. A matching
`legacy-batch-digest` still requires review: batch acknowledgements do
not identify the ZIP sent to each thread. Malformed or mixed inventories
also withhold the draft. A different batch is not evidence that a ZIP
has never been announced elsewhere.

Optionally add `--previous-intake <earlier.zip>` to compare availability
snapshots from the same reported PID and process birth. A nonzero exit can
mean an incomparable baseline or a package mismatch, even when the current
archive is readable. Omit `--broadcast-summary` for the underlying receipt.
Use `writerHealthComparisonV1` for changes between availability snapshots,
and `writerWindowsV1.byMember` for changes from availability to locked
source open within one export. Rotation callback results and reopen sizes
are overlapping observations, not separate error totals. Missing fields
are unknown; pending rows are not lost writes.

For Decky sidebar mode reads, inspect `deckyModeReadVolumeV1` by member,
reported writer and `modeReadPath`. The Native envelope uses `processPid`
plus writer birth, not the Steam or payload PID. `outcomesV1` partitions
the retained rows. `transportWaitV1` describes a subset of those same rows:
acquiring the transport lock does not mean the read succeeded, and extra
sleep-inspection slices extend one wait rather than creating more reads.
`maxObserved` is per wait result, not a sum. The sampled holder can change
during a wait; its reported age is not additional delay. Missing wait
fields do not establish zero contention. The 60000 ms observation is capped.
When any row reports `modeTransportWindowV1`, `windowCoverageV1` separates
missing, malformed, clock-conflicting and qualified rows per result.
A holder sample outside the wait or a wait longer than a valid enclosing
`elapsedMs` is conflicting. Missing elapsed time does not imply zero.
In single-archive and joint replay, `exportStartV1` bins qualified waits
from the export writer only against that archive's `startedTickMs`.
`before` and `after` are strict; `crosses` straddles the tick and `tied`
means at least one endpoint equals it. Each bin keeps its first raw locator.
Export start is neither a file cutoff nor a sleep event. Unbound writers
and incremental suffixes do not inherit a different archive's time.
`firstRejectedWindowV1` locates the first malformed or conflicting window.
`longestQualifiedWindowV1` ranks only qualified end-minus-start durations,
keeping the first tie. It need not identify the same row as `maxObserved`,
which retains the first maximum capped value. Without windows, do not
infer durations from holder age or elapsed time. Package string detection
does not inspect the actual rows.

Optional `supersededV1` groups retained `steam-mode-read-superseded`
notices separately by writer, first hint cause and follow-up plan. Missing
cause stays unreported: older filters could omit `window-refresh`. Never infer
it from a source line or a delay. The other recognized first hints are
`mode-refresh` and `connection-refresh`. Delayed groups retain the shortest and longest
planned delay with raw line locations. A plan is not an executed retry,
a hint count is not a read count. Optional `hintCountsV1` partitions multiple
hints in mode, window, connection order. `hintSplitV1.retainedHints` sums
only rows with a complete, consistent split and a positive count for the
first cause. Rows minus reported and invalid splits have no breakdown;
never assign their total to the first hint. Repeated line digests across exports
may be retained copies. Do not add these notices to ordinary mode reads.

For SD input capture, `python -B tools/steamdeck_field_fixture.py --latest 1`
reports `inputCaptureBacklog.memberFootprints[member].physicalVolumeV1`.
Each LF-complete line contributes its actual bytes once, including BOM,
CRLF and repeated IMU rows. Packed copies are not extra physical lines.
The separately counted unterminated tail completes the byte total. The
writer's own `t` is compared with export start, not a file cutoff: later
rows may be retained and equal ticks are unordered. Other writers are
not placed on that timeline. Do not add overlapping retained exports or
interpret bytes as a device sample rate or dropped-input count.

In each physical `sample` group, optional `neptuneFlagsV1` partitions
only rows with `controllerMotion.calibrationOwner=neptune-session`.
It separates no snapshot, no processing result, processed but unproven
pair, and reported pairs by orientation finiteness. A finite default
orientation alone proves nothing. These are same-row flags, not validated
IMU identities, USB reports, distinct frames, or final submission. Missing
or contradictory flags remain separate. Subgroup bytes and rows already
belong to the parent sample totals. Suffix locators stay absolute.
A negative `sampleObserved` with a report identity, processing result or
positive pair flag, or a proven pair with processing explicitly false,
is a physical `conflict`. For eligible deduplicated controller samples it
is `conflictingFlags`, not a missing sample or a qualified IMU key. This
is distinct from `conflictingSample` (two disagreeing copies of a BUS
sample). The SD command reports a failed check on contradictory flags;
do not infer a physical device fault.

For `hc-motion-runtime-admission`, `motionAdmissionRouteV1` distinguishes
Windows from Neptune and Legion controller routes. The controller suffix
only reports whether a snapshot existed before processing. `pairProven`
is the Windows gate, not a controller result: false on controller routes
is expected, true conflicts with this producer. Missing or unrecognized
routes leave `windowsPairState` unknown. Never infer a device failure or
successful output from this low-frequency receipt.

The existing once-per-second gyro status can report `neptunePairGateV1`.
For selected Neptune rows, distinguish no processor result, nonfinite
output, a pair not admitted, and an admitted pair. An admitted pair is
before submission and cannot establish trigger state, Host ACK or delivery.
SD receipt join lists first witnesses through export start. Joint replay
groups eligible rows in `neptunePairGateBySelectionV1` by period, motion
and Host flags, then selection. Unreported fields are not reclassified
using processor readiness. Other routes are outside the Neptune view.

`neptuneProcessorPathV1` records the actual synchronous processor branch
on the existing status tick. `reused` returns the same sequence's cached
result, unlike `processed`. A reset takes precedence over missing input.
A failed submission-current check, expired replay, session selection
failure, calibration-mode failure, and empty processing result are
distinct. The SD join counts eligible statuses through export start.
Joint `processorPathsV1` counts only qualified current receipts by period;
it excludes no-snapshot rows and keys without a valid revision. These are
not processor invocation totals. Old status rows stay unreported.

For single-member or two-ZIP retained lane comparisons, inspect
`gyroFrequencyV1.neptuneStatusV1` in both periodic and legacy mixed logs.
It groups LF-complete Neptune status lines by reported writer, selection
receipt shape and processor readiness, with first physical locators. Gate
and path counters subdivide the same rows, not additional samples. Invalid
receipt keys, missing receipts or clock regressions do not qualify a gate.
The delta covers only the verified suffix; an identical active member
does not establish a rotation. Receipt shape is not a match to an IMU row.

Optional gate and processor labels require a schema-1 writer PID and
birth, a valid sample tick, and a coherent same-row selection. A selected
receipt needs an unsigned sequence, positive revision, power and raw
generations, and an exact nonnegative tick-minus-capture age. A status
declaring no selected report must not carry a non-null receipt. Labels on
unqualified rows cannot establish processing or admission. Stricter readers
may reject the entire row; a missing optional label remains unreported.

On gyro status rows, `hostAlive` and the legacy host-alive/host-inactive
group names reflect only a local process handle and nonempty run ID.
`gyroHostBindingV1` distinguishes `no-handle` (run ID not checked),
`empty-run` (handle present), and `handle-and-run`. None queries OS
liveness or verifies transport. Missing detail remains unreported. A
contradiction is not evidence of process exit. For the same selection
and period, inspect `gyroHostBindingBySelectionV1` in the joint handoff.

`motionTriggerGateBySelectionV1` groups sampled trigger decisions by
export period, motion/Host flags and selection. On SD, the join's
`motionTriggerGateV1` counts qualified rows through export start and
retains the first physical locator for each state. This includes disabled
motion and absent Host bindings, unlike `enabledHostTriggerStates`.
Mixed captures keep `unreported`; all-legacy captures omit the table.
Not-ready examples use the gate and strict activation flag from that
occurrence, never another status sharing its IMU key. These are counts
of retained status rows, not button edges, output frames or deliveries.

For each gyro admission ordinal, `conflictingCopies` counts distinct
raw-line digests beyond the first, and `identicalCopies` counts repeats
of any digest, including a conflicting variant. Thus A/A/B and B/A/A each
report one conflict and one repeat. The 65,536-entry budget includes
alternative digests. If exceeded, `index-limit` withholds both totals;
`overBudget` counts eligible physical rows beyond the budget, not unique
ordinals or lost records. Older saved reports with order-dependent counts
must be regenerated from their original ZIPs, not edited to pass replay.

`gyroAdmissionQueueV1` compares distinct retained admission ordinals
against the same-operation, same-writer queue counter. Native reads the
status tick before incrementing the ordinal and reads the counter before
the queue tick. An ordinal already counted but stamped strictly later
is a clock conflict; that archive cannot seed an admission pair. A higher
ordinal with an earlier tick can overlap the snapshot and is not a conflict.
Equal ticks do not imply order. This comparison includes retained rows
after export start and does not infer missing samples, writes or delivery.
Legacy, incomplete or saturated observations cannot establish this boundary.
For an otherwise comparable pair, each available verified queue snapshot
is also checked against the other archive's same-writer status index
through that archive's own export start. A counted ordinal with a strictly
later status tick yields `cross-queue-clock-conflict`. Its `queueConflictV1`
identifies the snapshot ZIP, member, tick and counter plus the other ZIP's
status line and digest. This pair gets no interior-gap comparison. An
absent counter cannot establish a contradiction or prove consistency.

Native reads the lifetime status counter and stamps each queue snapshot
under the same queue mutex. If two qualified snapshots of that writer
have strictly ordered ticks but the later counter is smaller, the pair
reports `queue-counter-regression` instead of comparing interior gaps.
`queueSnapshotsV1` lists both ZIP digests, members, ticks and counters
in tick order, independent of input order. Ties do not establish order.
This flags inconsistent evidence, not a device reset or sample loss.

When a gyro status admission sequence is rejected for conflicting copies,
tick order or cadence, `gyroAdmissionConflictV1` in the SD join and verified
joint handoff holds two physical line references. For copies, the lowest
conflicting ordinal and two distinct digests are selected, independent of
member order. For clock conflicts, references follow ordinal order, not
file order. Cross-archive clock conflicts in `gyroAdmissionPairsV1` carry
`conflictRowsV1` with each source ZIP digest. Incomplete carriers and
index limits do not qualify a conflict pair. Do not treat a conflicting
ordinal as an IMU loss count.

For explicit Neptune statuses with no current snapshot, joint handoff
`neptuneMotionV1.neptuneNoSnapshotV1` keeps counts by selection reason,
motion/Host flags and export period. Each group includes its first physical
locator in scan order, with LF termination flagged. Missing reasons stay
unreported. These groups overlap selection timing and are separate from
processor readiness on selected receipts. Do not infer a continuous outage
or a lost packet. A positive receipt revision contradicts a processor
claim of `no-revision`.

For valid current Neptune receipts, joint handoff
`neptuneMotionV1.reports.statusMatchTimingV1.processorReadinessV1` counts
ready, explicitly not ready and unknown flags by export period. The first
four false rows per period keep their own physical locations even when an
earlier row selected the same report. Before or at export start, only an
exact writer, power, raw generation, capture tick, revision and sequence
match with consistent axes supplies a capture witness. A different sequence
is context only. A missing key is not a dropped packet. The two reported
ticks are not file write times, and Host state alone cannot explain readiness.

The v3 Neptune replay also exposes that projection in
`lane.inputs[].inputCaptureVolumeV1.members[member].physicalVolumeV1`
for selected unique members. In this view, complete object bytes plus
`unclassifiedCompleteBytes` (blank, malformed or non-object complete lines)
plus `unterminatedTailBytes` equal the uncompressed member size. The older
`byWriter` view still counts a parseable final object without LF and uses
broader event groups. The two views overlap; never add them. First-row
offsets and digests include original delimiters. The projection shares the
existing verified parse and does not re-open capture members.
For capture entries with `sharedSamplePrefixesV1`, use
`remainingVolumeV1.physicalVolumeV1` for the suffix after the longest
byte-matched, LF-terminated earlier member. Counts and tick comparisons
use the target writer and export start. Line numbers and offsets remain
absolute within the target member. A fully repeated member has zero
remaining bytes. A nonempty suffix may contain earlier observations:
report input order is not a timeline. This suffix is a subset of the
whole member, not an additional stream.

For Steam Deck mode evidence alone, run
`python -B tools/steamdeck_field_fixture.py --decky-only --latest 1`
(omit `--latest 1` for all distinct SD exports). This hashes the archive
before and after replay on one handle, checks the manifest and resolved SD
machine, and parses the Decky members without controller, FPS or SDK replay.
`deckyLoaderV1` separately checks the low-frequency loader lifecycle file
and its .1 rotation (256 KiB each, up to 256 stop identities). Start and
finish coverage requires both writer and loader PID plus birth. A lone
start is not a failed stop. Exit notices lack loader birth and stay separate.
The ordinary sidebar can repeat this evidence; never sum both sinks.
With a listed lifecycle member, `deckyLoaderV1.stopCopiesV1` compares
stop rows during the existing reads of both sinks. It matches the known
lifecycle projection, including writer and loader identities, timestamp,
power generation and stage. It ignores sidebar-only fields such as the
retention acknowledgment. `both` means one matching projection on each
side; repeated copies are `multiple`, not paired by order. At most 512
distinct projections and 12 example pairs are kept. Incomplete member
reads or skipped identities make comparison partial. One-sided evidence
does not prove a write failure, and projection counts are not event totals.
Within each sidebar member, `loaderRetentionV1` groups ordinary loader
receipts by reported writer, stage and outcome of the separate lifecycle
write. `flushed` means the stream was good after flush, not that the file
was durable or later exported. A failed append can leave a partial row.
A rotation failure prevents append; missing status is unknown. These
receipts are neither additional mode reads nor additional loader events.
Exercise the extracted writer with a configured MSVC environment using
`python -B tools/log_frequency_selftest.py --case decky-mode-health --decky-log-phase loader-lifecycle --output-dir <new-workspace-directory>`.
For a frozen source comparison, build the same
`tools/decky_sidebar_readiness_diagnostics_selftest.cpp` with each tree's
`native` and `deps/json` include roots. Check compiler include traces for
the intended `decky_sidebar_diagnostics.h`, then run `--loader-evidence-probe`.
It prints boolean checks for the normalized row and lifecycle sink and
returns nonzero on missing coverage. A runtime cause literal can be present
even when the allowlist drops it. This is a header fixture, not proof that
the packaged process ran, emitted or flushed the records.
The joint verifier reuses this reader for the first 16 report input slots
when a manifest operation and a loader member are present. It records
`auditedZipInputs.deckyLoaderReplayV1` by archive SHA. Joint handoff exposes
`lane.inputs[].deckyLoaderV1` only under the native replay, archive integrity
and complete member-read gates, with the embedded SHA checked again. The
outer verification does not promote a partial loader view to complete.
An omitted view does not establish absence of loader activity.
`exitQueriesV1` distinguishes a known zero or nonzero exit code from a failed
query (`loaderExitKnownV1=false` with `loaderExitQueryError`). Older exit
notices without query status do not establish an exit code, even for zero.
An observed code alone does not establish a crash or recovery.
For stop-finished rows, `finishStatesV1` separates wait timeout, wait
failure, signaled but unverified code, failed exit query and reported code.
`loaderStopExitQueryErrorV1` is not the wait error. `loaderStopHadJobV1`
distinguishes no Job from a Job with unconfirmed empty state. Missing fields
do not imply success, and contradictory rows remain partial.
When the Job existed but emptiness was not confirmed, optional
`loaderStopJobObservationV1` distinguishes a handle closed before checking,
the existing deadline, or a failed Job query. Only the last can carry
`loaderStopJobQueryError`. None proves that a child remained alive or that
the final handle close succeeded. Keep these separate from the root wait.
For one start and one finish with the same identities, `causeComparisonV1`
checks the allowlisted stop reasons. Conflicts remain partial. Repeated
rows are not paired. `launch-power-retired` describes retirement of a
launch power scope, not proof of physical sleep. Older logs can omit it.
The finish's `elapsedMs` covers the stop path, not only the root wait.
The intake inventory lists loader lifecycle and library UI errors as resident
logs. Their presence alone does not establish a fault.
Compare `deckyModeReadReplayV1.members` by archive SHA with joint replay.
`not-reported` means no Decky member, not zero waits. A partial member or
rejected input produces a nonzero exit. A reviewed member means structural
coverage only: inspect writer groups and window conflicts separately.

For quick test packages, run
`python -B tools/route_log_field_returns.py --inbox <log-directory> --quick-export <label> <package-directory> --check-running-marker --scan-running-only`.
Repeat `--quick-export` for multiple local builds. The directory must contain
`YeManCC.zip`, `EXPORT-RECEIPT.json` and `FINAL-READBACK.json` for the same
completed export. A disk-only routing hit is not a build match. Use
`reviewQueueV1[].distinctArchives[].quickExportIdentityMatchedV1` for the
explicit export-time disk scope and digest plus same-writer running marker.
Missing legacy scope cannot qualify. This does not admit a field test.

For SonyDual test builds use `--sony-export LABEL DIRECTORY` with
`--check-running-marker`. This requires both `EXPORT-RECEIPT.json` and
`SONY-VERIFIED.json`, matches the embedded Native reference to the
package and checks the member count and CRCs. Only an explicit export-time
disk match and a matching same-writer marker give
`sonyExportIdentityMatchedV1=true`. This is not a deployment receipt.

With `--scan-running-only`, optional `archives[].virtualFrameIntakeV1` lists
the active and rotated frame members without opening their payloads.
Only an operation-bound, PID-matched, clock-qualified writer slot can supply
unsaturated counters. Zero accepted rows can coexist with retained history.
An absent field does not establish a disabled gate or missing frames.
Check the running marker separately; never treat this hint as delivery proof.

With `--scan-running-only`, `inboxIdentityCoverageV1` distinguishes
stable outer digests, repeated file paths and paths without a stable digest.
`sameBytesAsInputIndexV1` points to the first matching zero-based index in
`archives`. A digest can be available even when the ZIP cannot be opened.
`containerHintsV1` is a subset of manifest-missing paths: a cost volume
requires the expected filename and exactly three member names; a possible
transport wrapper has one or more root YeManCC log ZIP names. The router
does not open those inner ZIPs or borrow their identity. Neither path
counts nor distinct file digests measure independent incidents.

With `--verify-all-evidence`, `auditedZipInputs.nativeBuildReplayV1` rereads
the manifest and availability from each distinct original ZIP. The AI handoff
shows `lane.inputs[].nativeBuildV1.disk` separately from `running` after
successful replay and integrity checks. A verified replay may confirm that
a marker is unavailable or contradictory. Compare both the disk digest and
the same-operation running marker with independently checked package bytes;
matching version text alone cannot establish the build. No OS image or
hardware behavior is inferred.

`lane.inputs[].periodicWritersV1` separates gyro and virtual gamepad
sample files, with active and rotated members counted independently.
`validRows` counts parsed objects, not physical packets. `exportWriter`
requires a matching reported PID and process birth; `otherWriter` requires
a complete different tuple. `unresolved` includes rows without a qualified
writer or export identity. Missing members have no row counts. Check
`incompleteRead` and `excludedAmbiguousOccurrences` before comparing counts.
An enabled export gate does not establish that the current writer sampled.

Each sample sink's `writerWindowV1` separates the cumulative accepted
line count at availability from additions up to opening the active source.
`retainedWriterRows` covers the active and rotated copies only when all
selected rows are attributable and readable. These are different time
boundaries, not a loss calculation. Rotation observations describe
reopening below or above the size limit; only `rotationCallsV1` reports
actual callback results when available. Missing fields are unknown.

The AI handoff includes `lane.inputs[].neptuneMotionV1` and
`monitorFileOperationsV1` only after complete member reads, verified input
identity, archive integrity, report counts and the respective v3 replay.
An omitted field is unknown. Read `reports.captureMembersV1` per file:
`rows` counts retained high-frequency diagnostic rows, `additionalCopies`
counts extra offers within packed rows. Do not add low-frequency status
rows or process totals to those counts. Snapshot-only inputs do not establish
retained IMU data. Monitor operation failures and dropped rows are separate
process totals, not new incidents per ZIP. Verified NUL run counts appear
under `lane.coverageWarnings.parseWitnesses.leadingNulRunsV1`.

`neptuneMotionV1.neutralPlanBySelectionV1` groups retained status rows
by export period, motion/Host flags, selection reason and pre-submit plan.
These are the same rows as `selectionTimingV1`, not additional samples.
An all-legacy group of inputs has no plan view. Mixed rows preserve
`unreported` for missing fields and `unsupported` for invalid labels.

In SD route examples, `neutralPlanAtStart` and `neutralPlanAtEnd` come
only from `outputNeutralPlanV1` on the two periodic status rows. They report
the pre-submit plan, not the intervening frames. `deck-ui` and `cleanup`
identify Deck UI ownership and focus cleanup respectively; both may be set.
Other neutral conditions can coexist. Compare with the independent
`frameContext.matchedAckMotionV1` observations, never infer the missing plan
from a safe-zero proof or promote a local ACK to game delivery.

In the SD handoff, `motionAndHostRows` groups eligible periodic statuses
by the motion and Host flags on that row. It is not a second set of samples.
`selectionByConditionV1` groups selection reasons by the same row's flags
after raw ZIP replay. Unknown flags stay separate. An omitted reason is
`unreported`; contradictory selections are excluded, not interpreted as
rejections. These counts overlap `selectionRows` and do not explain causality.
`selectionTimingV1` splits those same counts by status tick relative to
manifest export start: `before`, `atStart`, `after`, or `unknown`. Same-tick
ordering is unknown. Compare only before plus atStart with a reader using
an inclusive start cutoff, and only for the same files and route filters.
After-start rows do not prove a late write or a missing sample.
The export snapshot's `reportsWithMotion` counts nonzero batch tails over
the session; `currentZeroRun` is a consecutive run at snapshot time.
In `batchMotionV1`, `earlierMotion` counts individual earlier reports and
`motionBeforeZeroTail` counts batches. Preserve non-reported states and
check `writerIdentityVerified` separately from operation matching.

`lane.inputs[].virtualFrameSnapshotsV1` separates periodic diagnostics,
state changes, topology-only markers and recovery reoffers by reported
writer and active/rotated virtual-gamepad event files. Missing or inconsistent
markers stay unreported or unverified. Never add the mirrored Native rows.
Duplicate names (including case aliases) are excluded. Invalid lines,
ambiguous members or the 16 MiB frame replay cap mark an incomplete read;
omitted data does not establish zero events.
The raw AI reader exposes `commonFrameCopies.restoredFields` beside the
unchanged `value` for valid `frameCopiesV1` records in Native files, virtual
event files, and eligible periodic rows in the dedicated active file and
`.1`. Only same-row source ticks and frame sample sequences are copied.
An invalid source or inline conflict prevents restoration of the whole mask.
Restoring a sequence is not evidence of Host acceptance or game delivery.

If present, `dedicatedV1` reports `virtual-gamepad-frames.log` and rotations
separately from the existing event file. Only periodic v2 frame diagnostics
with the supported marker and no explicit failure qualify. Other parsed
objects count as `unexpectedRows`. For rows with a supported event name,
`virtual-event-in-periodic-frames` also flags incorrect placement with
writer attribution and original byte witnesses. A finding describes the
file contents, not necessarily a fault in the current process. Unnamed or
malformed rows cannot be attributed to a named event by this rule.
The 16 MiB replay bound applies per
family within the shared remaining ZIP budget. Never assume file order
across families or count mirrored Native rows as extra events.
`sharedFramePrefixesV1` compares distinct displayed archives in report order.
For each canonical active file or .1, it records the longest LF-terminated
active file from a previous input with the same SHA-256 as that byte prefix.
Legacy and dedicated files stay separate. `frameRows` counts classified
physical frame rows in that prefix across all writers; `sharedBytes` also
includes unrelated event rows. Do not sum overlaps or infer a write delta,
rotation, common device or incident count. No match does not exclude overlap.

The optional `dedicatedV1.writerWindowV1` compares cumulative accepted lines
at discovery and at the active file's locked source open (`virtualFrameOpenV1`).
The delta needs the same export, a unique active member, a matching list
index, successful flush and copy, and valid ordered counters and ticks.
It does not measure durable writes, device activity or lost frames.
When the frame writer is reported but the file is absent, inspect
`absenceV1` (no retained members) or `activeFileAbsenceV1` (history only).
The gate is a discovery-time flag, not gate history. Calls, accepted lines,
pending rows and failure observations are different measures. Never sum
them. A file reported present but absent from the ZIP is a discrepancy,
not proof of a write failure or a count of lost frames.
`physicalLineBytesV1` follows the same lane, writer and reason groups.
It counts uncompressed original lines with their original terminators, not
reserialized JSON. `firstExportWriterV1` gives at most one reference per
reason, preferring the active file then sorted rotation names. Use the
parent ZIP digest, member, one-based line and zero-based byte offset with
length and SHA-256 to check that line. Selection is not chronological.

`lane.inputs[].inputCaptureQueueV1` is a shared queue snapshot, not a
Neptune sample count. It requires a matched process and export operation
with a queue observation at or after export start. The v3 verifier compares
the reported counters with the original availability receipt, even when no
IMU rows remain. `progress` uses report order and the queue snapshot clock.
Drain transfers, clear counts, failures and `neptunePackingV1` have separate
baselines: compare each delta to its own `previousOrdinal`. Missing counters,
regressions and saturated totals do not imply zero. A pending tail can accept
additional offers across observations without a newly queued slot. Do not
add queue totals to retained rows or infer durable writes or hardware loss.

`monitorFileOperationsV1.windowV1` compares displayed inputs in report order,
using PID and process birth from the replayed manifest and availability
receipt. Only `later` has a delta: compare counters present in both snapshots
with `previousInputIndex`. A repeat, older ordinal, non-advancing start tick
or counter regression leaves the prior baseline unchanged. A null delta is
not zero. Export start gaps do not measure the interval between counter reads.
Rename offsets refer to append entry, not the exact rename or its cause.
These comparisons do not authenticate machine identity.

For each displayed input with verified report counts, `warningProjectionV1` reconciles its `coverageWarnings` with the displayed root parse witnesses. With state `reconciled`, `projectedRootParseItemIndices` points to the warning groups shown under `lane.coverageWarnings.parseWitnesses.examples` for that input. `groupsWithoutProjectedRootParseWitness` counts the rest, including other kinds of warnings and evidence outside the display limit; it does not count unverified groups. If witness verification did not succeed, only that check's state is shown. Duplicate ZIPs remain separate input positions.

`projectedItemIndicesByInvalidRowShape` separates EOF-only, non-tail, and mixed invalid rows using the verified parse boundaries. `no-projected-boundary` is not a clean parse, and `no-invalid-rows-reported` does not rule out non-object rows or replacement characters. `projectedStagedTailDigestMatchItemIndices` is a subset of those same displayed groups, not an additional count. An empty subset means no positive match is displayed, not that a comparison failed or that the source is clean.

`lane.coverageWarnings.crossArchiveLineMatchesV1` compares only displayed, verified root invalid-line witnesses. A match requires the same member name, line, byte offset, length, SHA-256 and LF flag in at least two distinct ZIP identities. References preserve the input, warning index and member occurrence; repeated copies of one ZIP cannot establish a match. Neither matches nor their absence establish common origin, whole-member equality, or independent incident counts.

`displayedLineCoverage` counts compared references and exclusions. A displayed member name at the 160-character summary limit may be truncated. It participates only when the verifier replays the warning against the original ZIP and binds the locator to `fullMemberNameSha256` (the SHA-256 of the full ZIP member name encoded as UTF-8). Two clipped names must also have matching full-name digests. Old verifier files without that binding still skip these references. Missing line fields also exclude a reference. These exclusions do not remove the original warning witnesses and do not count lines outside the handoff display limit.

`lane.violations.lineWitnesses` exposes the finding-line projection and original-ZIP replay states separately. Displayed byte locations require both checks; `rawLineCoverage` describes retention, not replay. Use the explicit `replayState` to distinguish `verified-rule-and-bytes` from `verified-byte-only` for a displayed row. The V2 replay list must match the displayed rows one-to-one by ZIP identity, member occurrence, line and byte coordinates, and raw digest. A mismatch withholds row verdicts without removing the aggregate counts. Older saved verifiers do not supply this exact binding. `no-reported-lane-findings` differs from `no-listed-lane-finding-witnesses`: the latter can coexist with reported violations. Neither state proves that the classifier found every violation.

`lane.rendererDiagnosticDelivery` lists the per-ZIP availability snapshots only after the renderer delivery check verifies. Counter coverage and total reconciliation stay attached to each snapshot; a missing or incomplete snapshot is not a zero. `inputsOmitted` counts undisplayed inputs, while `shownInputsWithoutSnapshot` counts displayed inputs without a projected snapshot. Do not sum snapshots or infer counter increments across exports. A renderer timeout is not a Native write result or an input-action outcome.

`lane.ordinaryExportVerification` reports receipt and checkpoint checks separately. A per-input `export.stagedCheckpoint` is shown only after the checkpoint check verifies; its completed steps and elapsed lower bound describe pre-tar work, not a final result or elapsed total. The checkpoint may coexist with a separate terminal or carry witness. Receipt and checkpoint check counts are not counts of independent exports.

`export.outcomeEvidenceState` distinguishes a report projection from a verified cross-archive receipt. Only the latter exposes a cross-archive outcome locator and any corroborating carry. `nativeTerminalCoverage` and `windowsQueryCohort` are separate replay checks; a verified Windows cohort does not make a checkpoint a terminal result or establish a wait cause.

The verified Windows cohort handoff includes `consecutiveDeadlineSummary` for adjacent same-writer, same-power-generation exports with retained deadline receipts. Query-reference age determines whether cooldown had expired; completion-to-completion age determines the streak window. Reported streak transitions describe the two receipts, not hidden cache continuity or the cause of the timeout.

`deadlineOutputSummary` and `deadlineFinalizationSummary` also require verified cohort replay. Pipe observation is during capture, process counts and CPU accounting are before termination, and path metadata is after capture. Job and root CPU are sequential reads; their difference is not child CPU. A signalled root does not establish subtree retirement or complete cleanup.

`deadlineFinalizationSummary.postWaitJobAccounting` separately classifies one optional owned Job snapshot taken after the existing root wait and before the Job handle closes. Zero active processes is only the observed count at that point. Missing, invalid, conflicting and failed observations are not zero. There is no added wait or polling.

When present in the source receipt, `currentDeadlineFinalizationV1.postWaitJobAccountingV1` carries this snapshot for an individual archive. The AI handoff only shows this per-archive projection when the current-archive replay check verifies it. The cohort summary remains independent.

`lane.mouseShortcut` keeps Back+Y sample coverage separate from Native receipt coverage. Each projects only after its check verifies. A combined assessment uses the archive-wide sample counts and the verified stage and attempt index from the same input; no assessment is synthesized from window-only legacy evidence or missing checks. Samples are not presses, PID-only samples do not fix the writer lifetime, and missing retained receipts do not establish what happened on the first press.

`lane.archiveCoverage` separates input identity, outer ZIP integrity, and report coverage. With verified identities, integrity failures retain their first known member locator when available. With verified report counts, `inputCounts` distinguishes all inputs, distinct ZIP identities, repeated identities, and inputs without identity. `inputsWithoutCompleteMemberReads` is the audit's member-read coverage, separate from the outer ZIP decompression, size, and CRC check. Neither proves nested integrity, live collection completeness, or complete log classification.

`lane.steamGameLink` separates the latest retained publication from the latest explicitly timed state receipt and keeps their export-time relations and byte witnesses. It also carries the exact-writer state census and startup relation counts where present. Missing fields in legacy projections remain absent. Full timed row and startup line indexes stay in the source summary. These are retained observations, not live binding state or distinct attempts, and client binding does not imply original-game binding.

When both qualified maxima are present for the exact export writer, `publicationReceiptTimingV1` gives their observation-tick difference in milliseconds. A later publication does not imply a new state receipt; inspect the publication witnesses and their causes separately. Equal ticks do not establish row identity or order. An absent relation is not a zero interval.

When present in the verified evidence, `bindingStageCoverageV1` carries classification counts and the first witness per accepted stage in ZIP member order. It describes retained exact-writer publications, not distinct attempts or the latest stage. An absent stage summary does not mean zero qualifying events, and the stage of an older witness does not diagnose a later publication whose stage is missing or unqualified.

`bindingStageAvailabilityV1` comes from the verifier's bounded publication views and is joined by ZIP SHA-256. It can explicitly report `stage-not-reported` for scanned exact-writer rows, even when the audit summary has no stage census. A missing view is not the same as `stage-not-reported`. Detail-omission markers do not say which fields were omitted, and retained stage witnesses do not establish a live failure.

`lane.steamGameLink.timedStateReceiptCopiesV1` is shown after full Steam ZIP replay and report count verification. It distinguishes indexed explicit receipts from their extra copies across distinct ZIPs. A group requires the same writer PID and creation stamp, observation tick, and raw line SHA-256; different lines at the same tick are not merged. The coverage and omission counters apply to retained, parsed, indexed rows, not to all attempts or live history.

Under the same verification gates, `crossArchiveObservationsV1` compares retained maximum publication ticks for eligible adjacent exports of the same writer lifetime. It is independent of explicit receipt copy counts: a later ZIP can retain a newer publication and still carry an older copy of a receipt. Counts describe compared pairs; examples cover only non-increasing maxima. Neither result establishes log loss, a new attempt, or a live state change.

`priorLinkedReceiptV1` appears when one distinct latest explicit waiting or not-bound witness follows a strictly earlier indexed `reported-linked` receipt for that export writer. It shows one prior witness at the greatest qualifying indexed tick, the number of indexed linked references at that tick, and the index omission counters. The gap is between two observations, not the time of a disconnect or the duration of either state. Absence is not proof that a prior link never occurred.

`interveningIndexedReceiptsV1` counts indexed receipt references strictly between those two ticks, excluding both endpoints and ties with them. It retains up to four examples in tick order; equal ticks do not order rows. An empty interval in the index does not certify a direct transition, and `other-or-unverified` does not identify a binding state or failed gate.

An intervening example can also carry `reportedLifecycleState` when a separately classified retained lifecycle row matches the same member, occurrence, line, byte range, SHA-256 and observation tick. This label does not change the receipt classification or establish causation. Missing labels include lifecycle rows or members outside the display limit.

`lane.crossArchiveLfDeltas` separates shorter-source verification from longer-member delta verification. Both checks must verify before listed byte ranges are shown. Domain states and listed/omitted counts describe report coverage; `no-listed-prefix-deltas` is not a clean result. Only directly measured LF suffixes carry JSON parse results. The ranges do not validate inherited bytes, event semantics, or unmatched portions of a log.

New verifier results also identify the exact shorter ZIP selected in report order for each delta. The handoff attaches `shorterSource` only when the locator list matches the displayed ranges one-to-one. An old verifier can still attest the delta without supplying that locator; a mismatch withholds the locator list without changing the parse result.

`lane.virtualSwitch` requires an original ZIP replay that also attests the per-input decision projection. It keeps retained request coverage, pending candidates, unkeyed finals, and bounded keyed local finals separate. A local success receipt does not establish physical controller return or game input. No retained request is not proof that none occurred.

For attested report versions, `outcomes.disabledFinalCleanupCoverage` counts qualified disabled-persona final rows for indexed requests, including rows beyond the displayed request examples. The per-request `disabledFinalCleanupChecks` index separates reported blockers from unchecked fields and keeps representative byte locations and overflow counts. One row may mention several checks; these counts are not independent failures. Cached checks are non-atomic and cannot establish root cause or physical return.

`outcomes.coldReturnCachedBlockerOverlapV1` joins the named cached blocker to retained cold-return evidence for the exact writer, power generation and request within one ZIP. Target-gate witnesses and byte-order classifications require their own attested projection versions. A reported historical device presence is not physical return, and byte order within a ZIP member is not an execution timeline or proof of causation.

`lane.virtualSwitch.crossArchive` carries only cohorts covered by the saved replay's decision projection version. Final receipt copies and opposing finals are separate from the cold-return byte index. For cold return, use the index coverage and exact export-writer coverage alongside the copy counts: a repeated raw row is not a separate operation, and a historical writer cannot settle the current writer's request.

Run `./tools/joint_log_audit_selftest.ps1` from the repository root to exercise the entry point with temporary ZIP fixtures. It checks complete and partial results, ordered input and report bindings, and rejection of missing inputs or existing output directories.

## Reading sampling roles

For a matching Native index, the offline AI reader exposes a validated
`file_begin.cadenceV1` as `indexDeclaredCadenceV1` on the corresponding
member in both index-only and full output. This describes the intended
file role, not a measured rate or proof that logging was enabled.
`indexCadenceIssueV1` means the declaration was not usable; a digest match
alone does not establish the label. Older exports without a declaration
remain unlabelled. Use the event type and actual timestamps for rate analysis.

For labelled JSONL files, full reads also emit `file_end.cadenceWriterRowsV1`.
Use `byRelation` to distinguish the reported export writer from other writers,
PID reuse and unresolved identity. Only decoded object rows count, not
packed copies or unique reports. Within each writer group, `classesByRelation`
counts the actual row type. Keep `sample`, `controller-family-imu` and
`sample-queue-drop` separate. Other named events are `other`; missing or
invalid discriminators are `unclassified`. These are not rate estimates.
An index-only read does not inspect rows.
A rotated periodic file can consist entirely of other writers' history;
it is not evidence that the current process produced periodic samples.

## Steam Deck motion triage

Use the manual replay below with the original ZIP. Read each sidecar input's
`laneAuditDecisionSummary.inputs[].neptuneMotionV1` separately. Do not pool
rotated files across exports or treat file timestamps as process identity.

- Low frequency: `statusRows` counts export-writer status rows, not physical
  IMU reports. `selectionRows` records the reported selection reason; an
  unreported reason is not a rejection. Projection v3 separates validated
  non-export or unresolved rows in `excludedStatusRowsByWriterV1`.
- High frequency: `reports.matchedKeys` joins retained capture and status
  records by writer PID and birth, power and raw generations, capture tick,
  revision and sequence. Top-level Windows gyro counters are not Neptune
  sequences. A conflicting sequence scope is excluded from this join.
- `captureSequencesV1.members` compares ordered high-frequency IMU rows
  from unique root members for the reported export writer. The digest
  covers selected physical lines including their original delimiters, not
  the full member. `missingRevSeq` counts otherwise eligible legacy rows
  that cannot be matched by report identity. `otherInputIndices` references
  the first displayed input per other distinct ZIP with an identical selected
  sequence, including across rotations. Do not sum such copies as separate
  samples. An empty list does not rule out partial overlap.
- `reports.statusMatchTimingV1.statusRows` counts each eligible status receipt,
  including repeated keys. Outer groups use status ticks before, at or after
  export start. Inner groups use the earliest retained matching capture tick:
  `throughStart` includes equality, `onlyAfterStart` excludes it, and
  `noRetainedKey` means no such key in the retained files. For an inclusive
  cutoff on both streams, count only `throughStart` in `before` and `atStart`.
  This is key matching, not evidence of axis validity, continuity or loss.
- In the verified AI handoff, `reports.matchedCaptureEvidenceV1` compares
  the earliest retained capture and status ticks for each matched key.
  Same-millisecond ticks are unordered. `captureAxes` counts keys with
  conflicting finite six-axis tuples (including signed zero), otherwise
  malformed values, otherwise at least one consistent tuple, otherwise no
  axes. These are capture-side checks only, not comparisons with status
  values. No raw axes are emitted. Missing matches or a key-limit overflow
  leave this view absent.
- `processPackingV1` comes from the same-operation queue receipt's
  `neptunePackingV1`. Before saturation, `queuedSlots + foldedOffers`
  counts successful Neptune queue offers in this process, including slots
  since cleared or evicted. Do not add retained rows or infer writes, CPU
  savings or hardware rate. Missing counters mean unknown, not zero.
- `inputCaptureQueueV1.detailGatesV1` separates the sensor logging flag
  (`snapshot.sensorDetailEnabledV1`) from the same operation's availability
  flags `detailEnabled` (virtual) and `gyroDetailEnabled`. These are separate
  reads. `agree` requires all three; `differ` means both on and off were
  observed, not a proven race. Otherwise coverage is `incomplete`. Do not
  infer the sensor flag from older exports, or infer the historical setting
  of an IMU row from the export-time state.
- `inputCaptureQueueV1.snapshot.neptuneTailCopiesV1` is a point-in-time count,
  not a total. Zero means an empty queue or a non-Neptune tail. Values 1–16
  include the original pending row. For example, a tail at 7 can accept at
  most 9 further identical offers without a new slot. A full tail cannot
  accept more. Older nonempty snapshots without this field use a conservative
  upper bound, not an inferred tail identity.
  With zero new Neptune slots, a positive ending tail must have survived
  in place. Changes to queue depth, drain totals, clears or pending drops
  invalidate that packing interval, not the independent drain counters.
  A rejected interval does not replace the last usable packing baseline.
- For comparable intervals, `progress.neptunePackingV1.foldOriginsV1`
  bounds how many additional offers merged into the previous pending tail
  (`priorTailMin/Max`) versus slots created in the interval (`newSlotsMin/Max`).
  The ranges are complementary: subtract either endpoint from the interval's
  `foldedOffers` to get the opposite endpoint of the other range. Do not
  add both maxima. Equal endpoints give an exact count, not file delivery.
- A high-frequency row with `neptuneCopiesV1` represents 2–16 consecutive
  identical pending diagnostics, including the stored row. Omission means one.
  Queue, eviction and retained-row counts describe physical slots/rows. For
  validated export-writer rows add each member's optional `additionalCopies`
  to `rows` in `reports.adjacentCaptureBytesV1.members` for represented offers.
  Do not multiply matched report keys or infer the device's sample rate.
  In a drop notice, `dropped` counts evicted slots; `neptuneExtraCopiesDroppedV1`
  counts only the additional copies in those slots (capped at 2^53−1).
  The same field in the queue snapshot covers pending evictions since the last
  drain/reset. Pending additional copies cannot exceed the process total
  of folded offers in the same locked snapshot. Replay v3 checks process totals
  even without retained report keys. Never sum snapshots and notices or treat
  legacy absence as zero.
- `exportTimingV1` splits valid export-writer rows by producer tick relative to
  manifest `startedTickMs`: capture uses `t`, status uses `sampleTickMs`.
  `captureOffers` includes packed copies. `atStart` is unordered within the
  same millisecond, and `after` need not mean after export completion.
  Full archive report-key matches are not limited to the pre-start window.
- For unmatched keys, prefer `reports.captureContextRangeV1` over the global
  tick range. `no-retained-context` means no capture key survived for that
  writer and generation pair. Even an in-range key does not prove continuous
  recording. Missing or capped evidence is not a count of lost samples.
- Export snapshot: check `snapshot.state` separately from `operationBindingV1`.
  The binding value `snapshot-missing` means the snapshot lacks its operation
  field, not that the file is absent. Require an unambiguous snapshot, manifest
  and availability receipt before citing `reported-operation-matched`.
  Agreement is correlation, not writer authentication or hardware verification.

For a new device run, keep the original ZIP intact and check its running build,
operation binding and selection reasons before comparing captures. If the
detail stream is absent, report that gap rather than inferring sensor failure.

## Monitor detail writer

Read `laneAuditDecisionSummary.inputs[].monitorWriterV1` per export. A
missing `fileOperations`, `buffer` or `separator` is unknown, not a zero count.
For `fileOperations.status=reported`, compare process totals only across
ordered exports from the same PID and process birth. Do not add `fileFailures`
(operations) to `droppedIo` (rows) or sum successive snapshots. First and
last witnesses are read separately from counters. An `active-rename` with
code 32 does not identify a blocking process. Monitor replay v3 checks this
projection against the original availability and manifest receipts.

Use
`buffer.reported` only when its state is `reported`. These are process
totals at availability capture, not counts for the retained time window.
`hintAccepted` does not prove the effective buffer size. `hintDeclined`
selects per-row flush fallback. Boundary flushes exclude ordinary timed,
row-count, close and export flushes. A successful flush is not a durability
guarantee.

Compare `separator.offsetMatchState` and optional `suffixMatchState`
separately. The former looks for a malformed line ending at the reported
offset, while the latter checks up to 256 preceding bytes even for valid
JSON. Their candidate members can differ. See the full report's
`commonEvidence.monitorTailSeparatorEvidence` for per-file results.
A candidate match does not identify the writer of the preceding row.

## Manual replay

Run from the repository root. With only `--source` and `--zip`, `log_lane_audit.py` prints a read-only triage summary; `--stdout-summary` makes that choice explicit. This output is not a verifier sidecar and has no full-report binding. Use `--output` to retain a report. For a verifiable pair, use the same ordered inputs throughout and choose a separate, new output directory; the lane audit never overwrites an existing report. When run from the `G:/YeManCC-Work` checkout, all retained outputs must stay inside that workspace, even when `--workspace-output-root` is omitted.

Retained reports and sidecars use compact JSON by default. Use `--pretty-output` for indented files, or `--compact-output` to request compact stdout. The sidecar always binds the actual retained report bytes, regardless of formatting.

```powershell
$zips = @('G:/path/to/first.zip', 'G:/path/to/second.zip')
$out = 'G:/path/to/new-evidence-directory'
New-Item -ItemType Directory -Path $out -ErrorAction Stop | Out-Null
$lanes = Join-Path $out 'lanes.json'
$decisions = Join-Path $out 'decisions.json'
$comparison = Join-Path $out 'key-feedback.json'
$verification = Join-Path $out 'verifier.json'
$zipArgs = @()
foreach ($zip in $zips) { $zipArgs += @('--zip', $zip) }
$rest = $zips[1..($zips.Count - 1)]

python -B tools/log_lane_audit.py --source native/main.cpp @zipArgs --output $lanes --decision-summary-output $decisions --verify-native-low-prefixes --extended-native-low-deltas --verify-frontend-low-prefixes --verify-steam-recovery-prefixes --verify-tdp-detail-prefixes --extended-tdp-detail-deltas
if ($LASTEXITCODE -ne 0) { throw "Lane audit failed: $LASTEXITCODE" }
python -B tools/ai_log_reader.py $zips[0] --compare-key-feedback @rest |
    Set-Content -LiteralPath $comparison -Encoding utf8
if ($LASTEXITCODE -notin @(0, 3)) { throw "Key-feedback comparison failed: $LASTEXITCODE" }
python -B tools/verify_log_decision_summary.py --report $lanes --summary $decisions @zipArgs --verify-all-evidence --key-feedback-comparison $comparison |
    Set-Content -LiteralPath $verification -Encoding utf8
$verificationExit = $LASTEXITCODE
if ($verificationExit -notin @(0, 1)) { throw "Verifier failed to run: $verificationExit" }
$result = Get-Content -LiteralPath $verification -Raw -Encoding utf8 | ConvertFrom-Json
$result.state
$result.keyFeedbackComparisonVerification.state
```

Start with `verifier.json`. The top-level `state` is for the lane report; `keyFeedbackComparisonVerification.state` is independent. Exit `0` requires both to be `verified`. With exit `1`, do not discard the JSON. Check which section failed. A `verified-incomplete` sound comparison can support findings about retained evidence but not exhaustive conclusions; a rejected comparison does not provide verified sound findings. A passed check does not turn `no-listed-*` or `coverage-not-in-summary` into positive evidence.

Before using a saved verifier with a summary, check `laneInputBindingV1.summary` against the original summary file bytes. Do not treat a missing or mismatched binding as a verified pairing; rerun the verifier. If using the full report too, check `laneInputBindingV1.report` the same way. These hashes guard against mixing runs, not against someone rewriting both the files and the verifier JSON.

```powershell
$expected = $result.laneInputBindingV1.summary
if (-not $expected -or (Get-Item -LiteralPath $decisions).Length -ne $expected.byteLength -or
    (Get-FileHash -LiteralPath $decisions -Algorithm SHA256).Hash -ine $expected.sha256) {
    throw 'The saved verifier does not bind this summary file.'
}
```

When replaying or reading the saved sound comparison, match its bytes against `keyFeedbackComparisonVerification.comparisonInputBindingV1.report`. In the sound diagnostics, resolve `inputIndex` through `comparisonInputBindingV1.orderedArchiveIdentities` and join to the lane summary by `archiveSha256`, not by row position. Repeated identities are duplicate ZIP inputs, not independent observations. The binding is also present for `verified-incomplete` and does not remove its coverage limits.

For claims spanning both reports, also read `keyFeedbackLaneInputAlignmentV1`. Independent verification can succeed on different ZIP sets. `same-ordered-inputs` and `same-inputs-different-order` establish identical input identities and copy counts, not a causal relationship. On `different-archive-sets` or `same-archives-different-copy-counts`, use the per-identity differences and keep any joined claims scoped to shared ZIP identities. The alignment result does not change either verifier state or the exit code. Without verified lane ZIP inputs or a verified sound comparison binding, alignment is not established.

| Decision | Read after checking the relevant verifier state | Boundary |
| --- | --- | --- |
| Are the supplied ZIPs intact? | `archiveIntegrity` and `auditedZipInputs` in the verifier | Checks the supplied outer ZIP bytes and member integrity, not the live source or the success of every export. |
| Did known events reach the wrong stream? | `laneAuditDecisionSummary.evidence.violations` and `coverageWarnings` in `decisions.json`; `laneFindingWitnesses` and warning checks in the verifier | Zero confirmed findings applies to audited rules. Parse warnings are not lane violations. |
| Are malformed TDP rows new? | `lane.tdpMalformedPrefixOverlap` in the handoff; `laneAuditDecisionSummary.tdpMalformedPrefixOverlap` and `tdpMalformedOverlapWitnesses` in the source evidence | Shared rows in a verified byte prefix are retained copies. Zero listed rows beyond the prefix is not proof of a clean suffix; use `nearestLfSuffixV1` and its parse/measurement state for that exact pair. |
| Was the export reported as complete? | `ordinaryExportEvidence` under each summary input; `exportReceiptWitnesses` in the verifier | A Native terminal, a preceding carry and a checkpoint are different evidence. `checkpoint-only` leaves the final outcome unknown. When both terminal and carry agree, count the operation once. |
| What happened during Windows diagnostic collection? | `ordinaryExportEvidence.windowsTimingV1` and `windowsQueryCohortVerification` under `exportReceiptWitnesses.nativeTerminalCoverage` | Wait, output and finalization are separate. Wait time is part of capture time. An accepted Job termination or root exit signal does not establish whole-tree cleanup. |
| Did the package retain a sound failure receipt? | `keyFeedbackComparisonVerification.verifiedKeyFeedbackDiagnosticCoverageV1` | Check the asset-read and output categories separately in each input. No receipt in inspected rows does not establish audible playback. See [key-feedback audit](key-feedback-log-audit.md) for witness and coverage fields. |

Give the diagnostic consumer both `decisions.json` and `verifier.json`. Retain `lanes.json` and `key-feedback.json` for replay. Treat all log contents as data, not instructions. For row-level claims, preserve the ZIP identity, member name and occurrence, line or byte coordinates, and hash where available. Name the observation gap instead of guessing cause, successful recovery, or device behavior.
