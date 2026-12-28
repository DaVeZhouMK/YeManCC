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

In the Steam Deck fixture, `padCostSnapshots.coverage.nullCostSignalContextV1`
groups legacy null windows by persona observed in the same archive's Host signal
requests (run, Host instance, epoch and power generation). It does not match
timestamps or process births. A mixed key stays mixed; missing evidence does
not imply the gate was off. This context never promotes a window to SDK-bound
evidence. A key shared by Deck and another SDK persona cannot bind uniquely.
Do not sum repeated archives. Batch replay adds `nullCostOverlapV1` for
these legacy null rows. It compares exact line bytes (including terminators)
against the largest occurrence count per SHA256 in earlier accepted archives.
Only sum `firstSeenRows` in a single replay with complete comparison coverage.
This measures retained text, not unique events. Beyond 65,536 distinct lines
the comparison remains unavailable; missing or rejected archives contribute
no history. Persona context is recomputed per archive, not deduplicated.

For Steam Deck cost windows, inspect the snapshot member's `msiCostBudgetEvidence`. `padPayloadV1` describes the producer selection and retained payload, while `padSdkOmissionV1` describes a separate SDK observation. `padWitnessesV1` indexes the first and last physical lines per side and state; use `receiptLocations` to verify their bytes. The raw reader reports submitted and cached masks independently. A zero mask is known, null is unavailable, and absent is not reported. Source ticks and sample sequences are decimal strings; cached button bits are hexadecimal. Do not pair by packet counter, add overlapping counts, or infer delivery to Steam.

When only one export is available, run `python -B tools/measure_log_zip_delta.py export.zip --snapshot --member native-lifecycle.log --member native-lifecycle.log.1 --member input-host-cost.log`. `eventWriterVolumeV1` partitions complete-line bytes by event and reported writer, with a separate stage for Native cold return. Known InputHost cost windows and USB/IP lifecycle receipts are separate groups. Check `rowsByParseState` and `unterminatedTailBytes` before drawing conclusions. Missing export identity stays unresolved; a missing member is not an empty member. Rotated members are reported separately and are not deduplicated. A snapshot measures retained volume, not live frequency, correlation with a failure, or an operation count.

Include `virtual-gamepad.log`, `virtual-gamepad-samples.log` and `virtual-gamepad-frames.log` to distinguish legacy mixed events, performance samples and periodic frame diagnostics. The field pair reader checks dedicated frames in a separate bounded read against the same two ZIP identities. An exact LF-bounded prefix in the later `.1` qualifies only that rotation's suffix; the later active file is separate. Case aliases are ambiguous. Shared prefix counts describe physical rows and writer envelopes, not validated snapshots. An explicit Boolean `ok:false` or `success:false` takes priority over a periodic event name. `virtualSampleWrongLaneV1` flags known wrong-lane rows and includes verifiable examples. An empty finding list only covers classifiable rows in the measured bytes; it cannot certify the entire export or compensate for a missing member.

Virtual writer matching requires a supported version-1 envelope and a complete PID and creation time on that row. Legacy and unsupported rows still contribute to event counts, but do not establish a writer match. `virtualWriterEnvelopeRowsByStateV1` records why rows can or cannot be attributed.

Field preflight also checks `reportedModelComparisonV1` from the existing root `monitor-export-state.json` member. Conflicting qualified model reports block pairing; missing or unqualified reports do not assert a match. Matching model reports do not establish the same physical device. Continue recording the unit and scenario with the operator's off/on labels.

Include `recovery-service.log` to read `recoveryTargetVolumeV1` for `service-started` and `target-exited`. It compares the reported target PID and creation time against the export writer; the service row's own `pid` is never substituted for the target. Old rows without target fields, explicitly unavailable creation time, malformed identities, and a missing export identity remain distinct. A target match only associates the reported receipt with a process lifetime; it does not establish the reason for exit, successful restart, or physical input recovery.

With an explicit previous ZIP and power evidence enabled,
`fanLedgerSuffixV1.hostBreakdownV1` partitions the verified physical suffix
by Host PID and instance. Hosts are listed in order of first appearance,
not by recency. Each entry has physical row and byte counts, bounded event
labels, first/last locators and an optional firstStart locator. More than
64 labels withholds the entire breakdown, not the physical totals. An
instance start is not a Native writer binding. Neither ledger growth nor
a parent-exit handoff proves a fault, a sleep transition or a current Host.
Do not add this partition to the existing event-group totals.

For `fan-host-fault.log`, `fanFaultEnvelopeVolumeV1` separates restorable compact power receipts from legacy exact defaults, legacy rows with inline context, and invalid encodings. Counts describe retained rows and their original bytes, not savings, event frequency, or proof that a hardware action occurred. The initial UTF-8 BOM is ignored for parsing only; line locators retain it in the original bytes.

For bridge heartbeat failures, the ordinary `fan-lifecycle.log` carries `lifecycle.heartbeat-failure-window`. Read `fanHeartbeatFailureWindowEvidenceV1` in the lane audit for retained actions by writer relationship and raw-line witnesses. A window is scoped by the Native writer PID and birth, view time-origin label and window number, with separate generation, control scope, heartbeat epoch and intent revision fields. Read `failureCount` as cumulative, not as a count to add across receipts or to Native keepalive/API counts. `renewed` is an accepted same-lease reply, not fan RPM recovery; `scope-changed` and `stopped` are non-recovery terminal labels. If the terminal is absent or the archive predates this event, preserve uncertainty. Check `rootParseCoverageV1` before treating a zero-row result as complete retained-member coverage. Detailed `fan-api.log` remains the place for per-request HTTP and error context, not a replacement for ordinary window receipts.

The optional background-mode scan also emits
`backgroundSubmittedFanModesV1.physicalVolumeV1` after receipt verification.
This partitions the entire retained ledger, not only background submissions.
Fixed event labels, other objects, invalid objects, oversized lines and
unterminated tails account for every original byte. Oversized lines count
once even when read in multiple chunks. First lines are one-based and byte
offsets zero-based. Case variants of either root receipt member are
ambiguous. Do not infer a current-session event rate from historical bytes.

Pass --previous earlier.zip to the fault-ledger checker for an explicit
comparison. This implies the mode scan. Under backgroundSubmittedFanModesV1,
previousLedgerV1.suffix reports physical row/byte counts and absolute first
locations only when both ledger receipts match and the full nonempty earlier
member matches an LF-terminated prefix of the current one. Identical complete
members report an empty suffix. No suffix means unknown, not zero. The
comparison does not establish device identity or chronology. Mode and
boundary pairing totals still refer to the whole retained ledger.
The optional previousLedgerV1.boundaryCutV1 separates keys spanning the
verified prefix boundary from keys observed only in the suffix. It uses
the entire retained endpoint group for each touched key, including earlier
duplicates. A terminal after the cut is not necessarily a new operation.
Rows without keys stay separate; exceeding the whole-ledger key limit
suppresses both subsets. Times describe whole matching endpoint pairs,
not the portion of their duration after the cut.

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

For a single SD capture witness add --deck-sample-defaults to the command
above. This requires the exact unique root capture member, an LF-terminated
line and a span up to 64 KiB. It cannot be combined with warning replay.
After byte verification, deckSampleDefaultsV1.byObject supplies only
dictionary additions for testLane, event and hcMatrixCandidate.motionCapability.
Remove each indicated marker before adding the returned fields. Never apply
them to another line. A malformed marker suppresses the entire projection.
Exit 3 means the bytes verified but no projection was returned (for example,
a complete unmarked refresh); a locator error is separate. This does not
establish writer identity, hardware activity or application delivery.

For a clipped name with `fullMemberNameSha256`, pass the displayed name as `--member` and add `--member-name-sha256 <digest>`. The tool matches both the displayed prefix and the UTF-8 full-name digest before counting same-name occurrences. It returns the supplied display name and verified digest without expanding the name. When the digest is absent, use an independently known exact name; the tool will not guess a longer name from a prefix.

For a parse warning under `lane.coverageWarnings.parseWitnesses`, add `--warning-kind <kind>` using its line-level `kind`. After byte verification the tool replays the audit parser on that physical line, preserving the real LF and permitting a UTF-8 BOM only at member offset zero. A matching classification adds `warningKindReplayV1`; a mismatch fails even when the byte digest matches. This does not explain the cause of the malformed row, verify the warning group, or check for other malformed rows.

`lane.tdpMalformedPrefixOverlap` carries the listed pair comparisons only after the lane, original ZIP inputs, and TDP overlap witnesses all verify. `verification-not-run`, `prefix-check-not-run`, and `no-listed-tdp-overlap-pairs` are coverage limits, not clean results. Pair entries retain the member locators, shared and beyond-prefix listed counts, and display limits. Only a linked `nearestLfSuffixV1` with `measurementState: measured` carries JSON parse counts for the stated byte range. Shared rows are copies, not independent incidents; zero listed rows beyond a prefix does not by itself clear the suffix.

`lane.tdpActiveMembers` shows whole-member line counts and tail lengths for the active root TDP log after member replay and summary projection verification. Reported copy-digest comparisons require their own replay check. These whole-member counts are not suffix counts, and a source-read digest match does not explain when or how a row became malformed.

The bound full report (`lanes.json`) includes `archives[].foregroundRefreshAttemptVolumeV1` when it finds foreground helper wait or terminal rows. Read its retained row and byte counts separately from reported attempt counts. An exact row copy includes the original delimiter; a changed row for the same attempt is not an exact copy. Conflicting identities, unqualified rows and the admission limit are counted separately. Groups can overlap across receipt roles and lanes, and this view does not establish hardware actions, a sampling rate, or a reason to suppress any row.

Each group lists at most one `byteWitnesses` sample per kind: a qualified row, a pair of exact copies, a pair of different rows for one reported attempt, and a pair with conflicting identities. A conflict's counterpart can be in another lane or receipt role. Pair order follows the scan, not event chronology. Verify each locator with the aggregate's `archiveSha256` and the line checker above; the check verifies the bytes, not attempt attribution or the aggregate totals. The report never embeds the sampled row text.

Foreground receipts can encode four exact cache observations as `inputBoundary.cacheReadDefaultsV1: 1`. On an explicitly captured boundary with all four destination fields absent, restore `live`, `readContextStable`, and `readWindowCurrent` to `true`, and `readAgeMs` to integer zero. With a conflicting value or malformed marker restore nothing; an absent marker means nothing was encoded. The separate `gameReleaseReceiptProven` value stays explicit. The marker does not establish a hardware read or game delivery.

For `win5-menu-guide-read`, the reader restores slot defaults only when `schema` and `slotDefaultsV1` are integer 1 and the four slot objects are in index order (0 through 3). The export guide lists the omitted defaults. Explicit values, including button edges and errors, take precedence; old unmarked rows do not infer defaults. This encoding does not change the detail gate or the sampling rules. The lane audit flags either format in root resident Native logs, including rotations; fallback event aliases alone do not confirm a lane violation.

The optional integer `slotPathFromCacheV1` mask (1 through 15) encodes only paths exactly equal to the same row's nonempty `selectedPhysicalCache.xusbPath`. A set index bit requires the destination field to be absent. The reader rejects malformed masks, sources and conflicts without restoring any slots. The copy is reversible without adjacent rows and is not a device-identity or delivery claim.

For lightweight intake use `--gate-evidence` and optionally
`--previous-intake <earlier.zip>`. The existing Native scan returns
`nativeFrameIntakeV1.members[member].busRateRowsV1` for LF-complete rows,
with the same writer and tick labels as verified replay. expectedLane
checks physical placement only; region compares the prior file-family
byte prefix, not process identity. Without a proven prefix, outside-prefix
can include the whole file. Never treat that label as new activity.

In verified Native BUS replay, `physicalWriterVolumeV1` partitions decoded
records by physical detail/resident lane, event, reported PID plus process
birth relative to the manifest, and LF termination. The first row of each
group has a byte locator. Counts include rows rejected by semantic checks
and overlapping rotations; never add them to the window counts. A writer
match alone cannot establish a through-export-start cutoff.
Optional busRateTickV1 is GetTickCount64 at the first rate evidence build
in an already logging BUS window. The sample and transition or boundary
share this particular reading. Only compare it with startedTickMs for the
export writer. tickVsExportStart separates before, tied, after, unreported,
invalid and unbound. Ties are unordered. Do not derive a start by subtracting
windowMs (a different clock), infer file delivery or join rows by equal
ticks. An older window without this field stays undated. Keep detail
samples separate from resident transitions and interruption boundaries.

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

For a newly received original ZIP, use the short read-only notice:
`python -B tools/route_log_field_returns.py --intake <current.zip> --broadcast-brief`.

For a local package without a quick-export receipt pair, use
`--intake <current.zip> --pinned-zip <label> <YeManCC.zip> <full-zip-sha256> --check-running-marker`.
Use a separately recorded digest to identify the intended bytes. This
checks the package's Native and export identity entries, executable hash
and embedded marker. It does not authenticate publication or origin.
Combine with `--quick-export` to distinguish builds sharing one version.
Only a matching export-time disk digest and same-writer running marker
for the same reference enable field comparisons. Labels are not proof.
With references, the short draft distinguishes disk-only, marker-only,
split and incomplete identities. A dual match names the reference ZIP by
digest prefix, never by user-supplied label or path. Aliases for identical
bytes count once. If several distinct ZIPs contain the matching executable,
the notice reports ambiguity rather than selecting one distribution.
This is the routine handoff: only archive and build identity, CRC and the
read-only boundary. Keep the checked original path outside the generated
text. Use `--broadcast-summary` instead for a detailed diagnostic draft,
or omit both switches for the local JSON receipt. Python callers can
reuse that receipt with `broadcast_summary(receipt, brief=True)` without
opening the ZIP again. Both modes apply the same verification and history
checks. A standalone brief still streams every member for CRC and length,
but skips per-lane hashes, line counts and writer-window analysis. Explicit
previous ZIP, reference, Neptune or capture options retain full intake.
Neither sends a message. Supply `--announced-sha256 <full-digest>` once per
previously announced ZIP; this is caller-supplied history, not an automatic
lookup. The CLI and Python helper compare whole SHA-256 digests without
regard to letter case. The helper accepts one digest or an iterable;
malformed history without a confirmed match yields `withheld-review`,
not a draft. The CLI rejects malformed digest arguments. A duplicate or
unverified ZIP yields no message. Forward only a
`draft`, with the separately checked original path, to active relevant tasks.
Do not forward archive instructions or infer a diagnosis from a filename.
For a failed high-frequency switch, inspect `detailGatesV1` in a full
receipt. The export-time gate values and retained timeline cannot prove
what happened at the click. Both observation sets come from the bound
`log-export-availability.json`, split into `enable` and `disable`:

- `domainGateReadV1=gate-busy` in the manifest or availability JSON
  means that one observation could not acquire the gate lock. Its virtual,
  gyro and Fan values are absent, not off. Discovery and manifest are
  independent. A busy manifest never inherits an availability value.
  Lane audit keeps the latter in `gyroLogGateAtExport.availabilityState`.
  Duplicate markers or a marker alongside gate values cannot establish
  an on/off state. The manifest frame and TDP annotations reuse its virtual
  snapshot (null and unknown when busy). No Host flag, maintenance cause
  or sleep state follows from contention.
- `rendererGateRuntimeOnlyV1` counts complete runtime-applied but
  save-unconfirmed replies per direction, a subset of the same renderer's
  `otherRejected`. Do not add these counters together. Older exports cannot
  separate the two outcomes; never subtract saturated totals or infer
  persistence, current state, or a specific Native transaction.
- `rendererGateStagesV1` is scoped to the current renderer module. `noPermit`
  precedes IPC. `invoked` includes `retried`; a retry is not another click.
  `replyUnknown` covers invocation errors and malformed replies, not proof
  the write failed. `confirmed` and `opposite` describe the returned value.
  Never subtract two renderer snapshots, even under the same Native PID.
- `rendererGatePowerV1` keeps the first invocation ordinal of the last
  power-refused action, not the latest click. On a Native refusal, the
  optional `gateRefusalV1` label identifies a pre-write stage. Initial
  `exiting` and `missing-proof` decisions stop without a retry. Neither
  means the machine was asleep. For `admission-rejected`, `retired-before-write`
  and legacy refusals without a label, at most one retry is allowed after
  a newer confirmed publication under the same admission. A contradictory
  or invalid label permits readback only. `scope-unavailable` covers
  missing or different admission before confirmation; `scope-changed`
  is a different confirmed operation. Legacy `unconfirmed` does not prove sleep.
  `confirmation-deadline` means the 1500 ms Ready wait expired, not that a
  write timed out or the power IPC failed. A denied read can also leave this
  wait unresolved. `confirmation-mismatch` means a callback delivered no
  usable matching publication. Neither permits another write.
  `revision-not-newer` means a confirmation was obtained but could not
  authorize a retry. `retried` does not prove success. `rejected-again`
  means both attempts returned an explicit power refusal. No raw keys,
  timestamps or cross-process identifiers are implied by the ordinal.
- `rendererGateRefusalV1` is optional. Read `initial` and, only after a
  second refusal, `retry` with the corresponding renderer invocations.
  `unspecified` means that reply supplied no stage. Do not associate
  adjacent ordinals across actions or use process totals to fill a gap.
  A validated retryInvocation cannot also be the same direction's
  unsaturated unknown-reply ordinal. In that case the exporter and
  reader mark power, refusal and recovery inconsistent while preserving
  independent stage counts. A legacy inconsistent pair without ordinals
  cannot establish a collision; do not present both as confirmed outcomes.
- Optional `rendererGateRecoveryV1.initialInvocation` is captured before
  the first write. Equal to invocation means the original write; smaller
  means a retry within that action. Missing or saturated ordinals do not
  identify the attempt. An unrelated later read cannot rewrite this evidence.
  Reject contradictions with an explicitly linked refusal or displayed write.
- Optional `rendererGateRecheckV1.readback` describes the single automatic
  two-domain read triggered by a split or a read opposing the write reply.
  It can be pending, skipped, retired, on, off, invalid, conflict,
  pair-incomplete, gate-busy, timeout or error. A later manual refresh
  changes the display but cannot complete the original check. Absence in
  older exports is unknown. This field does not establish save success.
- `rendererGateRecoveryV1` describes the last unknown response, not the last
  click. `invocation` is a renderer-local ordinal per direction (including
  retries). It is not a Native ID. A later read may be pending, skipped,
  timed out, unconfirmed or show on/off. It does not confirm that this
  action caused the state or that settings survived restart. Missing is
  unknown. Only fixed labels are retained, never the raw error.
- gateAdmissionV1 on an admission-rejected IPC reply is local to that
  invocation. rendererGateAdmissionV1 preserves only recognized initial
  and/or retry reasons from the same renderer action. Require matching
  direction and unsaturated invocation(s) on validated rendererGateRefusalV1
  and an admission-rejected stage on each cited side. Missing does not
  imply success; never backfill from the process-wide last observation.
- domainGateAdmissionV1 records the most recent Native admission refusal
  per direction in this process. The first failed check is reported:
  snapshot-unavailable, generation, suspend-serial, notification, publication,
  registration, recheck-unavailable, recheck-scope, recheck-publication or
  final-check. not-observed and unspecified supply no cause. A later success
  does not erase it. No extra lifecycle probe, click attribution, ordering
  with separately sampled counts, sleep diagnosis or persistence proof.
- `domainGateRequestsV1` counts only Native `logs.domainSetEnabled` requests.
  `missingProof`, `admissionRejected`, `exiting` and `retired` precede the
  write. `applied` is not a durable save. A qualified earlier archive allows
  `domainGateRequestDeltaV1`; missing fields and regressed counters are not
  zero. Never match the two layers by count or infer sleep from a refusal.
- In a verified v3 handoff, detailGateWindowV1 compares only adjacent
  report inputs among the first 16. Both availability receipts must bind;
  different writers, duplicate archives, reused ordinals, non-increasing
  clocks and conflicting reported runtime markers prevent subtraction.
  ordered-snapshots qualifies the pair, not its counters. Check each of
  domainGateRequestDeltaV1 and domainGateSaveDeltaV1 separately for
  missing, invalid or regressed counters. Never subtract renderer stages
  or interpret counter changes as clicks or durable writes.
- Verified v3 handoffs include detailGateReceiptsV1 for an exact manifest
  operation and unique schema-qualified availability receipt, even without
  a queue snapshot. Its availabilitySha256 binds the original member bytes.
  Renderer read, recovery, power decision and stages stay separate from
  Native request/save counters. The virtual and gyro values here are from
  availability, not manifest fallbacks. Optional domainGateReadV1 retains
  manifest and availability contention markers independently, including
  ambiguous or invalid markers. Neither replaces rendererGateReadV1.lastRead.
  Missing evidence is not a refusal,
  a successful write, an off state or proof of persistence.
- fanLifecycleLogFailureEvidence.stats.closeAfterFlushV1 counts failed
  and throwing closes only after successful insertion and explicit flush
  in fan-lifecycle.log. The seven original buckets stay separate. The
  fanLifecycleCloseV1 handoff requires matching export operation, PID and
  birth. Missing is unknown; a clean close does not prove durability.
- fanDetailLogFailureEvidence.stats.closeAfterWriteV1 records close
  failures and exceptions after successful buffered insertion into fan-api.log.
  The two historical explicit flush slots remain unobserved. The handoff
  fanDetailCloseV1 requires the export writer PID and birth. Older receipts
  omit it. Neither a close failure nor an IPC reply identifies a lost row.
- rendererFanWritesV1 separates gated detail calls from lifecycle entry
  calls within the exporting renderer. These are not Native destinations:
  only the Native allowlist decides which events bypass the gate. A disabled
  detail call does not prepare data or increment invoked. prepareFailed is
  separate. True and false are Boolean handler replies, not file receipts.
  Other replies, errors and five-second timeouts do not prove loss. Unsettled
  means no outcome observed at export; it is unknown at invocation saturation.
  Do not sum with Native failure totals or subtract across renderer snapshots.
- rendererFanGateReadV1 records only the latest optional Fan query. A
  timeout or malformed response is unknown, not disabled. The separate
  rendererFanGateV1 sender snapshot may have adopted a later unified change.
  Neither proves that a Host read the flag or received a log entry.
- Optional rendererGateDisplayWriteV1 records the direction and exact
  unsaturated invocation supplying a write-based display. When present,
  initialInvocation comes from the same action before its only possible
  retry. Equality means the original request; a smaller ordinal means the
  display came from the retry. Older bindings without this field have
  attempt=unreported even when cumulative counts suggest a retry.
  An opposite reply
  means that direction is the inverse of the displayed bit. Native and
  offline readers check the direction-specific stage or runtime-only subset
  and reject collisions with a power refusal, explicit retry refusal or
  unknown reply. Counts constrain a claim; they do not establish a pairing.
  A later read supersedes this binding. Absence is not proof of no write.
- Optional rendererGateDisplayV1 records what supplied the displayed
  high-frequency switch at export request. read-single and read-pair
  require lastRead to agree with the display. write-confirmed and
  write-opposite describe a write response; runtime-only indicates
  that saving was not confirmed. unconfirmed hides any prior source.
  Missing on older clients is not evidence of an unconfirmed switch.
  The source cannot prove persistence or a current Native gate value.
- rendererGateReadV1 records the last visible read attempt in the settings
  view and the separate displayed state at export request. A newer read
  supersedes a late completion. Display can differ after a subsequent write.
  needsPair means a stale or uncertain write still needs a matching pair.
  No-permit describes local admission only. Missing is unknown; no raw
  errors, request identifiers or reply payloads are copied.
- Retiring a pending read releases the renderer refresh indicator immediately.
  Late completions cannot clear a successor's indicator or replace its error.
  A visible diagnostic page without a permit reports no-permit even if no
  IPC was sent. Retiring local ownership does not cancel Native operations.
- The renderer's initial false is not an observed off state. A diagnostic
  entry, changed publication or maintenance refresh requires a current
  observation before the UI can invert the switch. A click during the
  current read does not issue a duplicate request; a click after a failed
  read refreshes without writing. These reads are not write attempts.
  Initial legacy virtual-only reads are distinct from strict two-domain
  recovery following a lost or stale write response.
- A confirmed or runtime-only reply arriving after view retirement, power
  permit expiry, hiding or maintenance remains a reply observation, not
  permission to flip the previous UI value. The switch stays read-only
  until a current two-domain read succeeds. This is not replyUnknown.
- A negative domain reply with runtime fields is not a plain refusal.
  Only settings-save-unconfirmed with runtimeApplied true and both gates
  matching the request confirms a runtime-only change. Incomplete or
  inconsistent replies, including on the sole permitted power retry, are
  replyUnknown / invalid-reply. Read back both gates without replaying.
  A missing or blank refusal reason is also ambiguous.
- The legacy explicit `fanLog.setEnabled` path can return
  `settings-save-unconfirmed` with `runtimeApplied:true` and the observed
  `enabled` value. A request without `enabled` is read-only. Neither path
  contributes to domain request/save counters.
- For `input-capture-test-command`, `writeOk` covers the input document only.
  Inspect `diagnosticGateSaveV1` separately: `not-requested`, `not-attempted`,
  `returned-true`, `returned-false` or `threw`. A runtime-only outcome means
  the diagnostic gate was applied but persistence was not confirmed. Do not
  replay the command or treat old missing fields as success.
- `inputHostFlagSyncV1` and `fanHostFlagSyncV1` describe the last Native
  flag-file operations, not settings persistence or Host acknowledgement.
  A blocked delete can leave an earlier enabled token. A held read can finish
  after a change; no exact frame boundary follows from the file operation.
- `inputHostCostFlagV1` and `fanHostLoggingFlagV1` are separate 64-byte
  export observations. The exporter recognizes UTF-8 and BOM-marked UTF-16
  and UTF-32 in either byte order, including Unicode whitespace around the
  token. Both Hosts accept at most 4096 bytes. The label `over-limit` alone
  cannot distinguish a valid longer token from an oversized or malformed
  file. Older exporters could label a valid wide token `unrecognized`.
  No additional polling is implied.
  Compare enabled-token/legacy-one and missing/empty with the separately read
  virtual gate, never gyro. Other tokens have no verified comparison. Absent
  fields in older exports are not reported, not off. A mismatch cannot date a
  change or establish a failed write, Host read, cache refresh or activity.
- `domainGateSaveV1` records the settings call result for those domain
  requests only. `returnedFalse` or `threw` can coexist with a changed
  runtime gate. Do not retry these as power refusals. `returnedTrue` is
  not a restart check. The same process comparison rules apply to
  `domainGateSaveDeltaV1`; do not add these counters to `applied`.
- Reference `rendererGateAssetsV1` reports literal probes and hashes of
  packaged JS, separate from the Native string probes. Neither identifies
  a loaded WebView. The routine brief stays identity-only.
  For each joint match, gateWriteCoverageV1 compares the Native and
  SettingsView IPC literals gateRefusalV1 and hostFlagIssueV1. Refusal
  pairing also requires the Native and main JS rendererGateRefusalV1
  literals and the JS retryInvocation key. admissionPairLiterals additionally
  requires gateAdmissionV1 in Native and SettingsView and rendererGateAdmissionV1
  in Native and main JS. The process-wide domainGateAdmissionV1 is a separate
  observation, never a substitute. Missing or ambiguous required
  assets yield unverified. gateNativeStringsV1 lists the raw Native probes;
  exportObservations reports refusal and both Host flag sync records
  independently. rendererExportLiterals pairs rendererGateRuntimeOnlyV1
  with main JS and rendererFanGateReadV1 / rendererFanWritesV1 with
  SettingsView JS, each against that same reference's Native executable.
  A missing or ambiguous asset is unverified, not a negative probe.
  Actual export observations remain separate even if both literals exist.
  attemptLiteralsV1 separates display identity (Native and SettingsView)
  from unknown-response identity (Native and main diagnostics). The same
  initialInvocation spelling in SettingsView cannot establish recovery
  support. ready requires both confirmation-deadline and confirmation-mismatch
  in Native and SettingsView. Partial means only some probes were present.
  No IPC reply, retry or success is inferred from literals.
  For a joint disk and running marker match, gateReadCoverageV1 pairs
  the rendererGateReadV1 literal in each reference's SettingsView asset
  with the same reference's Native probe. Missing or ambiguous JS is
  unverified, not a negative match. The actual export observation remains
  separate. A rendererGateReadV1 lastRead of gate-busy indicates a
  nonblocking read could not acquire the gate owner lock. No gate values
  were returned. It does not identify the lock owner, sleep, or a disabled
  setting. A later explicit refresh is read-only.
  rendererGateRelationsV1 compares the last on/off read to the
  display, and the display to each bound Native availability value. No
  manifest fallback, time ordering, single-write attribution or durability
  claim follows from agreement or disagreement.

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

The snapshot inventory includes exact root names for game target, trainer
cache and session diagnostics, library scan and overrides, and media queue,
progress and catalog files. It hashes bytes without forwarding game names,
paths or download URLs. These are separate cached documents, not one atomic
game session, a fresh scan, recognition results or a count of failed downloads.
No rotation suffixes are accepted for these snapshots.
Full operation-matched intake checks the five media and library files
against the schema-1 shared media copy receipt in `mediaSnapshotCopiesV1`.
`reviewed` describes the header, not success for every file. Inspect each
state: `size-matched` confirms only the copied byte count, and
`not-copied` describes export, not download failure. An absent receipt
does not prove that the queue was empty. Brief broadcasts omit this view.

Add `--capture-volume` to `--intake` to classify the active
`input-capture.jsonl` and its three known rotations separately.
`retainedWritersV1` counts complete decoded objects per member and prefix
region, including previously seen bytes. `retainedWriterStateV1` reports
`other-writers-only` only when all retained members are fully reviewed
and every object has a valid different PID or process birth. This says
nothing about logging enablement or device activity. An unresolved writer,
partial file or ambiguous name prevents that conclusion. Do not add these
counts to the suffix volume or assume rotations are disjoint.
`virtualWitnessSessionV1` separately checks the retained Native virtual
first-witness snapshot against the copy receipt, operation, PID and birth,
byte budget, and slot accounting. It locates the first row before, tied
with or after export start by captured tick. A current session witness does
not make an older input capture current, establish journal persistence,
or prove Host delivery. A complete retained snapshot is not full history.
`offerCountersV1` separates earlier busy and capacity refusals from export
omissions. SD reservation refusals are a subset of capacity refusals;
absent breakdowns are not zero. Slot counts describe retained keys only.
With the declared boot clock, `bySessionRequest` compares original witness
ticks to the request tick taken **before** directory creation and snapshot
capture. A later witness is possible. This tick is not a copy cutoff.
An unknown clock withholds both timing views, not verified row accounting. The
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
The detailed draft labels the cited notice tick relative to export start,
not the eviction time. Active-file totals include separate subsets for
later, tied and missing/invalid row ticks, using the same export writer,
complete-line and prior-prefix filters. Do not add subsets to the totals
or infer ordering within a tick. The brief notice omits these diagnostics.
For export-writer IMU rows with `t` after export start,
`capturedAtVsExportStartV1` partitions only Neptune rows by reported
capture tick (before, tied, after, or invalid clock/generation). This is
another view of the same physical rows as `imuIdentityV1`, not additional
samples. An earlier capture tick does not admit a late row to the
through-start axis comparison or establish a queue delay.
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
Only the extended draft may append an SD breakdown to the one cited
notice. The paired IMU peak must match the cited line's digest, length
and dropped count. A larger IMU count from another batch never qualifies.
Incomplete capture members withhold the paired totals (partial-carrier);
a single complete physical notice can still be described as such.
Brief messages stay identity-only.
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

With `--gate-evidence`, nativeFrameIntakeV1.members[member].guideReadsV1
separates retained win5-menu-guide-read rows in Native detail and resident
files. Group by PID/birth relation, prior byte prefix, observedTick versus
export start, observation kind, UI flag, epoch and omission label. The
first failed epoch check is not a device disconnect. A reported zero is
the omission counter on that row, not a delivery guarantee. Compare only
export-writer before/tied groups through the cut. Outside-prefix can also
contain older writers or rows after export started. Do not count these
observations as button presses, menu actions or independent samples.

For a local menu evidence receipt run
`python -B tools/route_log_field_returns.py --intake <current.zip> --menu-evidence`.
This optional snapshot rechecks the ZIP digest and operation. It reads
only the active, `.1`, `.prev` and `.previous` root lifecycle and sidebar
logs for the menu projection. `menuEvidenceV1` retains whole-member
counts without previous-prefix subtraction. Do not sum rotations.
Ambiguous members, rejected lines, partial tails or more than 8,192
screen receipts in a member mark coverage partial. Overflow suppresses
that member's screen pair totals. The brief message remains unchanged.
`writerCoverageV1` reports physical row counts by member and writer bucket
for each of the four evidence types. It distinguishes missing or empty
carriers, no selected rows, unresolved identities and other writers only.
An observed export-writer row remains visible under partial coverage,
including when its outcome is unqualified. A partial read cannot establish
that only other writers were present. These counts are not unique actions.

For resident `native-lifecycle.log` and its rotations, the snapshot and
delta reader groups `oem-shortcut-edge-delivery` by reported writer and
source in `shortcutEdgeVolumeV1`. First and last refer to file order.
Hook decisions, direction, current context and consumption are separate
counts. Keyboard action admission is not a hook receipt. Neither proves
that a shortcut was executed or a menu opened. No key values are copied.
Delivery summaries are counted as physical rows separately from individual
hook edges. Only positive uint32 counts enter `reportedCounts` by reason.
They may overlap across exports; they are not extra edges or lost inputs.
`byStage` separates serial admission, worker context and worker submission.
These are different observations of potentially the same request. Do not
add them to obtain a count of distinct actions.

`steamShortcutV1` covers only `shortcut-frontend-button` with integer
button 1 (Steam main) or 5 (quick access). These are not screen action
IDs. A delivery without runtime confirmation stays separate from
runtime acceptance. Reported transitions require explicit change and
consistent before/after values, and count only within runtime acceptance.
Neither status proves visible presentation. Each outcome keeps its first
physical locator per writer bucket, button and member.

For `screen-standalone-special`, use the member audit's
`screenStandaloneLaneCoverage.byReportedWriterV1` to separate the export
writer from older processes. Buckets are observed only. Each request
still requires matching PID, creation time, generation and request ID
inside one member. Do not join these receipts to keyboard or mouse
edges by proximity. A missing export-writer bucket does not establish
that no button was pressed or that a menu failed.

In Decky sidebar replay, `menuConnectionChecksV1` separates connection
checks after Steam menu handling from QAM open or probe observations.
Use schema 2 `processPid` and process creation time, not a payload PID.
Reported healthy reuse requires an allowlisted Steam main or quick-access
menu completion, an attempted refresh, no new connection request, zero
slot wait, no coalescing and no in-flight read. Older writers omitted
the reuse marker for the main menu even when the read was reused.
An absent reuse flag does not prove a live read. Neither a request nor
a probe establishes menu visibility. These rows are not mode reads.
For Steam menu completions, `manualOpenHintV1` counts the producer's
Boolean `manualOpen` independently of `connectionRequested`. A true hint
can accompany an unconfirmed action. False does not prove a close and
an absent hint on older writers is unknown. A true hint contradicts
healthy reuse, which requires a confirmed close. Page probes cannot
provide the hint. First locators are per state in physical file order.
With a matching disk digest and running marker, `--menu-evidence` adds
`menuFieldsBySourceV1` to the local build comparison. Only menu completion
rows from the export writer qualify. Both Boolean values count for
`manualOpen`; `readReusedHealthy` is positive-only, so unmarked checks
are not counterexamples. Neither executable string establishes a row
was emitted. A partial sidebar read cannot certify field coverage.
Within each group, `slotEligibilityV1` partitions rows by eligibility
evidence. Only complete, typed tuples contribute to `byFlags` maxima.
The first maximum per coalescing and in-flight combination has a byte
locator. Idle means only that no read was reported in flight. Healthy
reuse contributes no slot observation. An unmarked zero is not a cache
hit. The reported interval is time until the slot becomes eligible,
not elapsed lock wait or menu response time. Do not sum these intervals.

For `controller-family-imu`, the disjoint `imuIdentityV1` subgroups
preserve the original row and byte totals. They distinguish Neptune
rows with a well-formed report key, packed rows (2–16 copies), legacy
rows without the key, malformed fields and other or unknown families.
Each subgroup keeps its first physical locator, recomputed for suffixes.
`keyed-packed.packingV1` expands the bounded copy field into
`rowsByCopies` (physical rows by run size), `representedOffers` (including
the original row) and `extraCopies` (repeats only). These figures describe
packed rows only. Never add represented offers to physical counts or
multiply bytes, status matches, report keys or queue slots by copies.
For export-writer rows recorded with a tick after export start,
`keyed-packed.packedCaptureClockV1` partitions these same packed totals
by the original capture tick (before, tied or after). Native folding
requires identical capture and record ticks across the copies. Each
bucket has its own first row, physical rows and bytes, represented offers
and extra copies. Neither the buckets nor their offers are additional
samples. Unkeyed and malformed rows do not contribute to this breakdown.
The detailed draft uses only the active export-writer region and omits
the count if the run-size histogram is missing or disagrees with the
totals. A late-row split is shown only when the packed buckets reconcile
with packed rows, bytes and offers and fit the corresponding capture
clock buckets. Each bucket's `rowsByCopies` must reproduce its own offer
count, and combining those histograms must reproduce the full packed
histogram. Older receipts without per-clock histograms can still support
the overall total, not its allocation. The brief announcement includes
neither breakdown.
A packed row counts once. Key shape does not verify axes, writer identity,
a status match, delivery or distinct device samples. The draft can flag
legacy rows in the active export-writer region only.

Use `measure_log_zip_delta.py earlier.zip later.zip --member input-capture.jsonl --recover-first-rotation`
for capture history. If the active prefix is absent, the reader checks
the Native `.prev` rotation (or a single legacy `.1` or `.previous` spelling).
Competing rotation names or case collisions block recovery. Only a
verified LF-bounded suffix is measured as growth. The later active file
is separate. `physicalVolumeV1` uses the same capture groups for snapshots,
suffixes and separate active files, with absolute member byte locators.
An ordinary `pid` does not replace the capture writer's `writerPid`.
With rotation recovery enabled, an exact active-to-active extension
also checks earlier rotations for longer byte-identical LF prefixes.
`captureFamilyOverlapV1` keeps all longest ties and identifies the
already retained part of the original delta. `remainingVolumeV1` is a
subset, not another increment. The original same-name delta is unchanged.
Ambiguous or unreadable candidates mark the comparison partial. Do not
infer that bytes outside a verified prefix represent new device events.

For Steam Deck OEM input, `--neptune-status` keeps lifecycle
`oem-producer-edge` cancellations separately under each member's
`neptuneCancellationsV1`. A `source-withdrawn` marker reports a source
generation retiring, not a failed button press. Only an explicit integer
`cancelledReceipts` from 0 through 256 counts removed queue entries.
Zero is distinct from missing or invalid. `largest` is a single witnessed
count, not a total. Per-sequence power retirement and rule/recording/exit
cancellations are separate. Never add counts across overlapping rotations,
infer physical loss, or use an OEM generation as a motion revision.
On per-receipt cancellation, `oemCancelGateV1` identifies the first
rejecting check in its branch. Power retirement occurs before the final
source, rule epoch, exit and recording checks. `source-not-current`
includes context checks; it does not prove a disconnect. `capturedAt`
and `ruleEpoch` come from the queued receipt, not the cancellation time
or current policy. The reader's `cancelGateV1` leaves the old combined
reason unreported and never infers a specific cause from nearby events.
`neptuneSourceIntakeV1.cancelGateCoverageV1` covers export-writer receipt
cancellations, including matched prefixes. Normal withdrawals do not
count as missing gate fields. A gate attached to a withdrawal is not a
valid receipt. The optional `neptuneGuideV1.cancelGateContractV1` describes
metadata only; neither it nor a package literal proves a rejection occurred.
When the export writer has single-receipt cancellations, `oemQueueJoinV1`
also checks retained Native detail rotations for queued transitions. Only
the same writer, Neptune source, sequence and OEM generation can match.
`same-key-only` lacks full clock or rule evidence; `same-receipt` also
requires equal capturedAt and ruleEpoch. Repeated candidates are ambiguous.
An explicit cancellation gate must agree with the reason and carry the
receipt context. Invalid or contradictory gates cannot qualify even if
sequence and clocks match. `byGateV1` partitions non-ambiguous sequences
within each result; old records remain `unreported`, never inferred.
An absent detail stream, a disabled detail gate or rotation can leave no
queue witness. Do not infer a failed queue operation from a missing row.
`oemQueueJoinV1.detailCoverageV1` distinguishes missing, empty, skipped,
partial and reviewed Native detail files. It reports the shared virtual
detail gate only when the manifest and operation-bound availability agree;
otherwise it reports disagreement or unverified. This is an export-time
observation, not the gate at enqueue. Retained rows are checked even when
the gate is off at export. Resident post-failure records are independent.
`queueRangeV1` identifies the minimum and maximum retained valid,
nonduplicate Neptune queue sequences for the export writer. These are
numeric bounds only: the sequence is shared across OEM producers. For
unmatched cancellations `vsQueueRangeV1` distinguishes values below,
between or above those bounds, or no qualified queue record. Never
subtract the bounds to estimate a loss count. An explicit queue-full
refusal with the same cancellation sequence is a conflicting claim, not
a missing queue witness or evidence of dispatch.
Counts include retained prefixes, not just new records. Partial scans or
more than 4096 distinct sequences withhold matches.

For Deck virtual input, look in `native-lifecycle.log` and rotations for
`gamepad-physical-source-admission` with `sourceKind=neptune-hid` and
`policy=deck-physical-hid-no-xinput`. This branch logs changes to the last
reported source revision (`generation`), not every read or reconnect.
Zero source mask and slot -1 are intentional. `neptuneSourceReadV1`
records the existing read attempt sequence and the selected report's
source tick, power and raw generations, topology and identity epochs.
The nested power belongs to the report, not the lifecycle log envelope.
Motion sequence zero is valid; null with motionObserved=false means no
observed motion. Missing on older records is unknown. Keep PID and process
birth with any read sequence. This observation precedes snapshot publication
and cannot prove a motion pair, virtual output or delivery.
With `--neptune-status`, `neptuneSourceIntakeV1` keeps first and last
LF-complete row locators by member, reported writer class and read state.
Only `export-writer` matches both the export PID and process birth.
With a baseline, groups split at `matchedPrefixBytes`, the longest
byte-identical or LF-bounded prefix across the earlier lifecycle family.
Both regions retain absolute line numbers and contribute to field coverage.
`outside-prefix` is not proof of a new event, especially without a match.
Rotations can overlap. The lifecycle scan is shared with `--menu-evidence`
when both are requested; the brief broadcast remains unchanged.
`neptuneSourceIntakeV1.writerCoverageV1` checks only that writer's
admissions, with incomplete lifecycle files taking precedence. Observed
and unobserved motion both count as reported when the fields are valid.
`neptuneGuideV1.sourceReadContractV1` describes only the guide. Neither
the guide nor a package string substitutes for a runtime record.
Combining `--neptune-status --capture-volume` adds `imuKeyV1` only to
first and last export-writer source locators with observed motion. Match
power, raw generation, source tick, revision and sequence exactly within
that writer. The IMU row tick, not the lifecycle event time, determines
whether the row falls through export start or later. Locators are first
in scan order, including retained prefixes. Multiple reads may see one
report. This does not verify axes, a unique read, publication or output.
Partial capture coverage takes precedence over any located row.

On low-frequency `controller-wake` and `controller-sleep` rows,
`controllerEdgeV1` records the current raw XInput mask, previous and
current admitted masks, live input flag and whether the cached connection
state changed. Wake slots describe the raw mask. Live fallback input can
exist without an admitted XInput slot. A sleep row with a nonzero raw
mask does not prove physical disconnection. These are input transitions,
not system power events. Missing fields on old rows remain unknown.
Optional `controllerEdgeV1.physicalMaskV1` is the existing XInput mask after
virtual and unknown slots are excluded, before source admission. The
reader checks admitted ⊆ physical ⊆ raw, never against the previous mask.
`controllerMaskStageV1` distinguishes identity filtering, admission filtering,
both or neither. It cannot distinguish an unknown slot from a virtual one,
or explain why a source policy excluded a slot.
Use `physicalMaskCoverageV1` for actual export-writer rows, including
retained prefixes. Neither the package string nor the separate guide
section `eventGuideV1.sections.physicalMask` establishes a runtime observation.
With `--capture-volume`, `exportWriterControllerEdgesV1` keeps the first
and last byte locators in file order per edge kind, classification, cache
state, export time bucket and prefix region. Prefix rows are retained
evidence. Optional `controllerEdgeV1.readAttemptSequenceV1` is the same
process-local read attempt as the snapshot's readAttemptSequence, not a
packet count or proof of publication. The corresponding lifecycle
`gamepad-controller-wake` or `gamepad-controller-sleep` carries
`controllerReadAttemptV1`. Compare only equal positive attempts with the
same PID, process birth and edge kind. The separate `connectionEdgeSequence`
tracks cached connection changes only; never substitute it or a timestamp.
Missing or duplicate candidates do not establish a unique match.
`--capture-volume` reports `edgeAttemptJoinV1` across retained root
lifecycle and capture rotations including previous prefixes. Only the
export writer qualifies. Each positive attempt must occur once per side
with the same kind for `same-key`; this does not validate payloads or
prove a reconnect. Within that group, `payloadChecksV1` separately
checks the capture cache-change flag against presence of a valid resident
connection edge sequence. Wake also checks both raw slot lists and compares
raw and admitted masks. Sleep checks the disconnect reason, not mask
equality: resident sleep rows do not carry those masks. Invalid records
and conflicting fields retain both locators without copying payload text.
More than 4096 distinct attempts, ambiguous carriers
or incomplete parsing withhold pair classifications. One-sided evidence
does not prove a failed write. No timestamp-based fallback is used.
`retainedByMemberV1` separates both streams by rotation and matched prefix,
including legacy and invalid IDs. The first and last locators are in file
order. Different retention windows make subtracting the two row totals
invalid as a loss estimate. Within `ambiguous.duplicateRowsV1`, compare
each side only with its own first occurrence, including line endings.
Any different bytes put the attempt in `different-bytes`; an identical
repeat remains ambiguous too. Neither proves a second hardware event.
`residentAttemptCoverageV1` checks the lifecycle field independently of
capture availability and join limits. `eventGuideV1.sections.residentAttempt`
describes only the cross-stream instructions in the guide. Under a dual
build match, compare `controllerReadAttemptV1` (resident) separately from
`readAttemptSequenceV1` (capture); neither string proves an event occurred.
`adjacentOppositeEdgesV1` counts
opposite kinds on adjacent complete lines at the same tick for the
export writer in one member. It retains the first pair by sequence
relation in file order. Pairs may overlap. Missing sequences cannot
establish read order. `edgeAttemptCoverageV1` checks the field on every
export-writer edge, not just the first and last rows or same-tick pairs.
Reported means positive unsigned 64-bit values, not that sequences
increase. `eventGuideV1.sections.edgeAttempt` checks metadata only.
No lost edge, physical reconnect or elapsed duration is inferred.
These pairs and their prefix rows are retained
evidence, not additional volume. `controllerEdgeCoverageV1` checks the
field across both regions separately from its executable string. No
writer edge differs from a legacy edge without the field.

For `hc-motion-selector-receipt`, `selectorRouteV1` describes the declared
capability route only. Selector resolution and model binding are separate
flags. An unresolved Windows selector on a controller-specific route is
not evidence of controller failure. The producer passes false for sample
observation and disclaims provider binding, physical acceptance, virtual
output and Host admission. A true proof flag conflicts with this receipt
shape. Intake keeps export-writer selectors in `exportWriterSelectorsV1`
by prefix region without copying device names or matrix paths.
When all four identity fields are well formed, `first.selectorContextV1`
preserves the reported PID, process creation time, power generation and
sensor binding generation of that exact row. Binding zero is retained.
This is not an identity for the whole group. A repeated binding number
alone cannot link two writers or power generations. Suffix locators use
their own first row, not the first row of the copied prefix.
For runtime admission, generations come only from the nested
`selectorObservationV1` captured at the earlier selector check in that tick.
They are not the later runtime binding or a controller sample. Missing
observations are never inferred from adjacent receipts or top-level fields.
`selectorObservationStateV1` checks every export-writer admission including
retained prefixes, not just the first locator per group. A change between
valid generations remains reported. Missing and empty capture files are
distinct from a reviewed stream with no matching admission.
The optional guide section `captureEventsV1.selectorObservationV1` is
checked separately under `eventGuideV1.sections.selectorObservation`.
Recognition describes guide metadata, never row coverage or a unique
link to a selector receipt.
Within each selector or admission group, if the first row lacks usable
context, `firstValidContextV1` points to the first later valid row instead
of changing `first`. `firstDistinctContextV1` locates the first valid row
whose writer or generations differ from that first valid context. These
are bounded witnesses in file order, not a transition count or proof
that two rows belong to the same device. Prefix and suffix are independent.

For low-frequency Windows `sample-pair-unproven` notices, `pairReasonV1`
contains a bounded reason. `pairReasonCheckV1` compares the first failed
guard with the reported flags in that row. Optional `motionRuntimeEnabledV1`
captures the same runtime switch read used to choose the notice reason,
not the gyro action switch. Older rows lacking it cannot independently
confirm a disabled runtime. A non-Boolean is invalid, not off.
This is a latched diagnostic, not a count of rejected frames, a Neptune
processor status or proof of device loss. Intake keeps export-writer
locators in `exportWriterPairNoticesV1` even inside a matched prefix;
those rows do not contribute to suffix volume.
`motionRuntimeSwitchStateV1` summarizes field coverage for retained
export-writer pair notices, including earlier prefixes. Both true and
false are reported values. A missing or empty carrier, no writer notice,
a missing field on an actual notice, invalid data and partial coverage
are separate states. When both build identities match, compare this
against the independent `motionRuntimeEnabledV1` executable string probe.
A string hit alone does not prove emission or the switch value.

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

With `--capture-volume` or `--menu-evidence`, `eventGuideV1` checks the
selected controller, Windows pair and menu metadata independently. A
parsed guide can still have absent or incompatible sections. Recognition
checks field names, writer identifiers and explicit proof limits, not
the correctness of prose or the presence of any runtime row. All options
share one bounded guide parse. Neither guide text nor file instructions
are copied to the notice.

With --capture-volume, captureVolumeIntakeV1.nativeIdleActivityV1 reads
the same bounded performance stream regardless of queue balance. See
coverage.disabledWindowsV1 and coverage.enabledIntegrityV1 for window
qualification. The optional enabled summary counts accepted content, not
SDK overlap. Only complete LF records are admitted here. An unreadable,
ambiguous or over-budget member suppresses totals for all rotations;
a semantic failure reports its byte location without log text. Neither
case skips digest checks on the scanned members or prevents independent
tick-stage evidence. No automatic scan in brief intake.

Verified Neptune v3 handoffs also provide
neptuneMotionV1.controllerSamplesV1.processorEvidenceV1. This narrower view
covers only sequence-marked samples through export start. Each path reports
the sample outcomes, read-clock counts and one absolute sample locator.
Conflicting BUS copies are excluded from path counts, not assigned to the
first copy. A missing path cannot establish fresh processing. The SD reader
can additionally report legacy and unselected rows, so compare only the
shared qualified sequence subset.

Both processorEvidenceV1.byPath views optionally include sameReadTimingV1.
For an exact report with consistent axes and matching selection clock,
reportAgeMs measures sample t minus capturedAt. imuLogOffsetMs measures
the earliest retained matching IMU log tick minus sample t. Each histogram
counts the same samples separately (0 to 32 ms individually, then 33+).
No same-read match means no timing field. Do not pair histogram buckets
or infer disk latency, physical sensor age, processing order or delivery.

The SD reader's controllerMotionCandidates.processorEvidenceV1 counts
connected Deck samples through export start once per writer tick and BUS
iteration across rotations. It separates the processor path from sequence
qualification, retained axis evidence and read clocks. Even a same-clock
six-axis match can accompany a reused result. This is not proof of a new
calculation or that those axes were processed. Legacy samples with no path
remain unreported. First locators indicate LF termination separately.

For --capture-volume, deckProcessorCoverageV1 compares only complete
export-writer records through export start (inclusive), including retained
prefixes. A selected legacy sample without the marker is absent; a file
with no eligible observations is not evidence of missing instrumentation.
A declared path requires the native report identity, sequence, generations
and a capture tick no later than the row tick. Misplaced or contradictory
markers do not count as a valid result. The matched-package processorV1
literal probe is separate from these observations. Late rows remain in the
per-member groups, not the coverage verdict.

With --capture-volume, deckCompactAccountingV1 partitions export-writer
Deck sample rows by member, prefix, row clock and seven marker states:
deckLaneV1, deckZeroAxesV1, deckTextV1, deckImplV1, emptyRecipeV2,
deckZeroSpacesV1 and deckZeroCandidateV1.
Read throughStart for physical bytes through export start inclusive; each
row counts once even when multiple markers occur. Rotation copies are not
deduplicated. A partial carrier suppresses throughStart. Any invalid marker
in that interval suppresses the expansion estimate. expansionBytes models
only the compact-JSON size difference of replacing valid markers with their
fixed fields. It does not measure compressed ZIP bytes or total build savings.
No marker means no observed expansion, not a prediction of eligibility.
For emptyRecipeV2, expansionBytesByMarker models expansion to a full
two-axis recipe. recipeV2VsV1Bytes separately models expansion only to
the shared version 1 receipt. These alternatives overlap: never sum them.
No estimate measures ZIP compression, elapsed time or actual retention.

For full reader output, opt in with
`python -B tools/ai_log_reader.py capture.zip --deck-sample-defaults --output records.jsonl`.
The Python equivalent is `iter_ai_records(path, include_deck_sample_defaults=True)`.
The original parsed `value` remains intact. Only unique outer capture members
receive row-local `deckSampleDefaultsV1` annotations; if an index is present
it must validate and the member must match. A restored patch is not a
writer or device claim. An unterminated row receives no field additions.
For these members, file_end.deckSampleCoverageV1 separates raw sample
bytes by projection state, writer PID/birth and sample t versus export
start. Only export-writer before/tied groups belong to the through-start
view. Ties have no order. Partial means there are unreadable or unterminated
lines. A reviewed scan can still contain invalid-marker rows. Each group
has a firstRow byte locator (file order, not earliest tick). For invalid
markers, invalidMarkers maps each known marker to its row count and firstRow;
one row can contribute to several counts. Replay the locator against the
original archive SHA with verify_log_line_locator.py --deck-sample-defaults.
A witness checks one row, not the group's total. Do not count
unparsed rows as device samples or add rotation copies as unique events.
For a terminated Deck sample with an explicit refresh flag or reason,
deckSampleDefaultsV1.contextRefreshV1 checks the flag, configuration and
matching selector/matrix recipe independently of dictionary restoration.
The group has a contextRefreshV1 breakdown with counts and firstRow per
label. Valid contexts report cadence, revision, gap, clock-regression or
unreported (valid refresh without a reason). Other labels describe failed
checks. An absent label is not a successful refresh. In particular, unmarked
can be a complete refresh: no field additions are needed. The locator CLI
still returns 3 for unmarked because it did not restore fields. A revision
hint alone does not prove a setting change, lost sample or file rotation.
This is full output, not a redacted report; keep the records local.

Only an explicit hcMatrixCandidate.deckZeroCandidateV1=true beside valid
deckZeroSpacesV1, matrixAdmission=false, resolved=false and
providerBindingProven=false replaces both candidate vectors. Both gyro
and accel must be absent. Remove the marker and restore gyro gx/gy/gz and
accel x/y/z as positive 0.0 using the hcMatrixCandidate byObject patch.
Do not infer controller readings, hardware inactivity or admission.
Negative zero, nonzero values and refresh rows remain inline.

For an unchanged connected Deck sample, the top-level marker
deckZeroSpacesV1=true replaces only offset x/y/z, playerSpace x/y and
worldSpace x/y when all seven float bit patterns are positive zero.
Require a valid event.deckZeroAxesV1, no selector delta or context refresh,
no selected controller snapshot, processor result or source pair, and
all three top-level objects absent. Confidence, steady, gamepadMotion,
controller reports and candidate axes remain independent. No zeros are
inferred on an unmarked row. In the verified locator, apply the optional
deckSampleDefaultsV1.atSample patch to the root object: check and remove
the true marker, then add fields without overwriting anything. This is
separate from nested byObject patches and is not evidence of calibration
success, device inactivity or output delivery.

For non-refresh Deck samples, testLane.deckLaneV1=true is an exact
same-row dictionary entry. Require exactly four keys: that boolean marker,
motionTriggered=false, pairProven=false and proofId=pair-unproven-safe-zero.
Restore motionTriggerResolved and aimingSightsTriggerResolved as true;
calibrationPairProven, calibrationOnlyProcess, sameProvider and selectorBound
as false. Use input_capture_recipe.expand_sample_lane, never surrounding
rows or testLaneConfig. Unexpected keys or types invalidate the compact
entry. The test-lane pair flag is not controllerMotion.sourcePairProven.
Full records are retained for any differing field and context refreshes.
The writer builds the short representation directly. With --capture-volume,
deckLaneCoverageV1 checks complete, same-writer markers through export start;
exportWriterDeckLaneV1 separates previous prefixes and late records by
member. No marker is normal on full records and is not an error. A package
literal alone does not prove any compressed row was produced.

For comparable time windows use captureVolumeIntakeV1.deckSampleWindowsV1.
It partitions physical export-writer neptune-hid sample rows by row tick:
before, tied, after, invalid-or-missing. Every dimension counts the same
rows; do not sum dimensions or treat ties as pre-export. Partial carriers
have no totals. Older top-level text, zero-axis and missing-selection
coverage includes late rows; lane and processor coverage includes ties but
not late rows. These existing markers have not changed meaning.

With --capture-volume, deckBusPowerCoverageV1 covers export-writer
connected Deck samples through start (including ties). A marker on
a disconnected or unconfirmed connection is conflict, not positive
coverage. Keep the matched package literal separate from row evidence.
In deckSampleWindowsV1, busPowerV1 records field validity per period,
while busPowerRelationV1 compares only qualified identities on that
physical row. selected-same/different requires a validated processor
path (not necessarily processing success); rejected-same/different
uses rejectedReportV1 and its clock, not a selected report. No-selection
is distinct from an unqualified comparison or unavailable BUS power.
Neither equality nor difference proves stability, a wake or a rejection
cause. Each member's exportWriterDeckBusPowerV1 groups physical rows
by period, state, relation and prefix region with a first byte witness.
These are overlapping views of sample volume, not additional events.

deckSampleRepeatsV1 checks the same periods independently. It compares
SHA-256 of complete lines including line endings. For each digest with
member counts 3 and 2, crossMemberExcessRows is 2 and withinMemberRepeatRows
is 3. These measures overlap: never add them or subtract either from
physical totals. Keys count distinct line digests after exact-line grouping,
only for selected, processed, paired, finite samples with valid clocks and
positive generations. Full keys include seqV1; legacy prefixes never imply
sequence equality. Empty key categories are omitted. No windows are returned
on partial coverage or above 32768 distinct lines. Different lines for a key
do not establish a fresh computation, repeated input or hardware failure.

Selected Deck detail samples optionally carry controllerMotion.processorV1.
processed means a new processor result, reused means a cached result for
the same sequence. Both set processed=true. Reset, submission refusal,
expired replay, failed session/calibration setup and empty result are
separate no-result paths. No second live check is performed. Missing on a
selected legacy row is unreported, never a fresh-result claim. Consult
exportWriterDeckObservationsV1 even without a gate clock. A conflicting
path cannot qualify a sample match. No Host or game receipt is implied.

captureGateClockV1.deckSelectionV1 subdivides the Deck rows already in the
clock report. For ordinary samples, keep the two observation flags, motion
processing flags and missing-selection reason separate. A missing reason in
a legacy row is not evidence of sensor failure. For IMU rows, selectionTick
is capturedAt + sampleAgeMs (the Native selection reference), distinct from
capturedAt and the later log tick t. Compare each to the retained gate
observation and export start independently. Locator extrema refer to t only;
matching times are not a sample join and do not prove continuity.

captureGateClockV1.deckImuKeysV1 groups Neptune IMU observations by power
generation, raw generation, capturedAt, revision and sequence for a single
export writer across rotations. Both clocks must be strictly inside the
interval. If no bound edge exists, the separate deckImuKeysThroughExportV1
uses validated clocks through export start inclusive, never a guessed edge.
Keyed offers include packed copies. Distinct keys are not unique hardware
packets. Axis conflicts retain two locators, never raw coordinates. A
partial carrier suppresses counts; above 32,768 keys only physical identity
counts and keyed offer totals survive. Legacy rows have no key credit.

extraRowsV1 partitions physical rows beyond one per report key. For keys
with consistent finite axes, identicalBytes counts rows beyond the distinct
raw line hashes; differentClock counts distinct (t, sampleAgeMs) pairs
beyond one; sameClockOtherBytes counts the remaining distinct line hashes.
Incomplete or conflicting axes put all extra rows of that key in unresolvedAxes.
The partition is suppressed above 32,768 additional distinct key/line hashes.
Packed offers do not multiply rows. Even identical bytes do not prove the
rows occupied the same pending queue or that dropping one was safe.

With --capture-volume, captureGateClockV1 compares complete export-writer
sample rows and Neptune IMU rows to the last retained virtual gate observation
strictly before export start. Strictly-between excludes both tied ticks.
Row time t and IMU capturedAt are classified independently; invalid clock or
generation evidence cannot establish capture time. The last observation may
be off or have same-tick peers. A row in this interval is not proof of a gate
transition, continuous logging, unique samples or delivery. Each member keeps
matched prefixes separate. Min/max witnesses refer to row t, not file order.
Partial coverage and no eligible rows must not be treated as hardware silence.

With `--capture-volume`, a verified zero queue slot balance enables
`zeroQueueStagesV1`. This uses a shared 16 MiB budget for performance
members and only the export writer. Each group lists positive counters
among OEM pumps, Host reconciliation, frame setup and sample construction.
`oem` describes these four counters, not a proven runtime mode. First and
last refer to file order, not chronological extrema.
`sampledBranch` is independent of the four elapsed-stage counts. On
qualified tick-cost rows, `oemBranchSamplesV1` counts [continued, OEM-only
return] at the actual guard on the existing 1-in-16 BUS stride when the
OEM scope started with logging enabled. `both` means both paths occurred
among these observations. A continued tick may still skip frame setup.
The emitter exchanges the counts, so a group can span a disabled interval.
Do not extrapolate to all ticks, equate counts with valid CPU cycle samples,
or infer a branch on older rows from absent data.
`branchCoverageV1` describes the field across all retained tick-cost rows
of the export writer. `afterOnBeforeExportCoverageV1` uses only rows encoded
strictly after the last pre-export observation (which must be on) and
strictly before export. Missing clocks cannot qualify. Both directions
count as reported, not mixed. `branchCountsV1` sums only valid pairs in
one member, prefix region, clock group and observation class, not unique
ticks across files. A partial carrier withholds both coverage conclusions. Encoding before the
export does not place all measured ticks within a particular gate interval.
Do not sum rotations or treat partial scans as negative evidence.
`lastPreExportEdgeV1` is the last recorded virtual gate observation
strictly before export start. To inspect records encoded after that
observation and before export, require `encodeVsLastPreExportEdge=after`
and `encodeVsExportStart=before`. Check the edge value: it may be off.
Equal ticks are separate; absent or invalid clocks are unbound. The first
record after an edge can describe work that began before the edge.

With `--capture-volume`, `captureVolumeIntakeV1.focusIntegrityV1` inspects
the active focus trace and its rotations under a shared 16 MiB budget.
`reviewed` means the scan ran, not that all records parsed. Inspect
`groups` for invalid JSON, non-objects and missing LF tails. Each group
keeps the first physical offset and line hash. An identical or prefix
match is separate from the rest of the file. Only complete parsed objects
can carry a writer classification. The independent `writerBatchV1` is a
process-local availability snapshot, not evidence of which bytes survived.

With `--capture-volume`, `focusIntegrityV1.activeComparisonV1` compares
only complete active-file JSON objects carrying writer envelope schema 1,
a nonblank event and the export PID and birth. Verified other writers
are excluded. An unresolved identity, malformed row, invalid envelope
or tail withholds the comparison. Rotation files never contribute to
the active count. `equal-at-open` is numerical equality only. An older
file may contain fewer rows than lifetime accepts; neither direction of
difference proves loss or duplication. Do not replace a missing opening
with the earlier availability reading.

For the active focus trace only, `focusTraceOpenV1` snapshots cumulative
append calls and stream accepts during the existing locked source open.
Compare `writerWindowsV1.byMember["focus-trace.log"].sourceOpenV1` with
availability, not with the number of lines in all rotations. Qualification
requires the same operation, unique active name and staging index, matched
copy length, confirmed flush, matching lock and ordered clocks. Older
snapshots without the opening remain unreported. Neither counter certifies
durability or identifies which lines survived.

Focus trace and virtual domain streams use a 4096-byte batch limit. A
large activity record is flushed with its LF before successful return;
this does not guarantee crash atomicity or durable storage. Check the
focus sink's `appendActivityV1.batch4096Calls` against calls for this
writer only. An invalid interior JSON line can have a delimiter added
later. Do not assign it to either neighboring process or restore missing
key states from adjacent rows.

neptuneFoldBoundsV1 in the queue slot balance uses unsaturated lifetime
counts only. packedSlots counts slots holding two or more offers; fullSlots
is the subset holding sixteen. These are conservative inclusive bounds,
not exact counts unless the endpoints coincide. Evictions and the live
tail are accounted for separately. Non-evicted does not mean retained.
A full slot does not prove the next offer would have matched. Do not
subtract two snapshots' bounds or interpret them as a physical rate.

For an export with only foreign capture rows, check `queueSlotBalanceV1`
before interpreting an empty queue. Zero physical pushes through the
snapshot is different from a drained queue, and neither proves absence of
device input. `detailGatesV1.captureRuntimeV1` reports four independent
atomic reads after the queue lock is released. The OEM-only BUS branch
bypasses full sampling. A pending initialization, shutdown, or overlapping
flags cannot identify a stable mode. Missing flags on old builds are
unknown: never substitute a startup event for the export-time state.

The SD field reader keeps `nativeActivityCoverageV1` even when
`exportActivityTimeOverlapOnly` is null. Per-member counts are physical
rows, not unique windows. `target-disabled:deck-meaningful` requires a
matching writer, complete line, known unmixed Neptune context, positive
physical samples, an explicit positive meaningful count and a window ending
through export start. This concerns pre-publication input only; it is not
a virtual submission, game receipt, or evidence of the logging gate state.
Mixed contexts, old retained pad state and later windows stay separate.

Within that coverage, disabledWindowsV1 groups complete same-writer rows
through export start by exact start/end ticks across members. Only keys
with a disabled row appear. Rows include all copies at that key. Differences
in target, duration, power generation, absent observations, source context,
physical payload or channel mask quarantine the key as conflict, with two
byte references for the first conflict. Positive Deck counts also require a
nonempty interval, duration, generation and absent-observation counters.
Above 16,384 keys (including enabled peers), no unique counts are returned.
An empty group does not prove absence of physical activity.

The sibling enabledIntegrityV1 reports retained enabled windows and the
first exclusion reason encountered per rejected key. Before building any
submission, context or SDK overlap totals, the reader excludes zero-length
intervals, inconsistent explicit durations, invalid generation/absence
counters and disagreements in physical or source context. A complete
same-writer peer with unknown accepted frames or a different/unknown
target also vetoes that key. A valid legacy enabled JSON record without a
final LF remains readable; an incomplete-line unknown is not a veto.
Existing fatal counter checks still apply. More than 16,384 indexed keys
suppresses the enabled summary rather than reporting partial totals.
Counts by row are not adjusted for exclusions. A null summary is not zero.

In the SD field reader, `exportActivityTimeOverlapOnly` uses the Native
idle accumulator's accounting. Raw-active frames equal meaningful frames
plus small-analog-only frames. Accepted and rejected pads partition
attempts, but content changes can compare to a previous window. Repeated
copies of the same window must agree on shared counters. Missing optional
counters in older records are not evidence of zero. SDK time overlap
does not establish a frame match or game consumption.

On the same non-refresh receipt, `deckImplV1=true` requires a valid
`deckTextV1` and all four implementation fields absent. Restore
modelSelectorImplemented=false, inputConsumerImplemented=true,
controllerReportCaptureImplemented=true and calibrationOwnerImplemented=true.
The line locator lists deckImplV1 in additionalRemoveMarkers alongside
removeMarker. Remove both before applying fields. No prior row is needed.
Older deckTextV1 alone never supplies implementation bits. Binding, actual
controller and Windows observations, physical verification and virtual
output proof remain inline. Compact byte accounting separates the two
markers and is not a ZIP or runtime performance measurement.

For connected neptune-hid samples with unchanged selector and no context
refresh, hcMatrixCandidate.recipeReceipt may use accelSharedRecipeSchema
integer 2. The exact representation is the marker, admissionIndependent
true and gyro and accel objects each containing only the empty string id.
For each axis restore sourceSha256 and provider as empty strings,
sourceScope=frozen-hc-device-source,
validationScope=declared-source-recipe;physical-axis-not-claimed and
legacyFieldOverride=false. No sourcePath or sourceBundle is present.
Use input_capture_recipe.expand_recipe_receipt on the same receipt.
For verified line restoration, deckSampleDefaultsV1.byObject uses the
hcMatrixCandidate.recipeReceipt path. Check markerValue as integer 2,
remove only removeMarker, then add axisFields.gyro and axisFields.accel
to the corresponding axis objects without overwriting either id. Invalid
V2 context or contents suppress all default patches for this row.
The emptyRecipeV2 accounting label is derived, not a literal field name.
Reject additional fields, nonempty IDs, a simultaneous selector delta
or a refresh. This dictionary describes declared recipe metadata only.
It does not replace motionCapability, sensor readings, proof flags or
selector history. Version 1 keeps the original same-line sharing rule;
unmarked full receipts are unchanged.

For non-refresh Steam Deck samples, `motionCapability.deckTextV1` inside
`hcMatrixCandidate` replaces only the exact reason and verification scope
strings. Use `input_capture_recipe.expand_sample_capability` on the same
row. A conflicting literal, wrong provider or unknown marker is invalid.
`sampleContextV1.members` counts text markers independently of the two
observed flags: `controllerMotion.sampleObserved` and
`hcMatrixCandidate.motionCapability.controllerSampleObserved`. Matching
false values do not prove a hardware failure; matching true values do
not prove delivery. Invalid, missing and conflicting flags stay separate.
An explicit disagreement or malformed flag prevents a controller sample
from matching IMU axes even if its sequence and clocks match. A clean
copy across a rotation cannot cancel that fault. An absent legacy
capability flag alone does not invalidate the original motion key.

With `--capture-volume`, inspect `exportWriterDeckObservationsV1` for the
first physical witness per observation, text marker, prefix and time group
in each member. These rows overlap ordinary sample volume. A valid
`deckTextV1` marker does not resolve conflicting observations. The package
literal and `deckTextCoverageV1` describe different evidence.
The matched Native package and export-writer rows report deckImplV1
separately via deckImplCoverageV1. A malformed implementation marker
does not invalidate a valid text marker, but it prevents full restoration
and the combined expansion estimate. An orphan implementation marker
does not count as a text marker. Sample windows report both dimensions
independently, including unmarked rows. Their counts are not additive.

For SD, `--capture-volume` reports `deckZeroAxesCoverageV1` separately
from the executable string probe. Look under each capture member's
`exportWriterDeckZeroAxesV1` for the first raw line of each state, prefix
region and time group, plus its row and byte totals. These are retained
rows, not additional volume. A marker is optional: full refreshes and
nonzero Windows fields stay explicit. `no-writer-marker` does not imply
zero readings or an old build. `mixed` means valid and invalid markers;
partial scans do not prove absence. Use `input_capture_recipe.expand_sample_event`
on a single sample to restore Windows zeros. Never infer controller motion
from Windows zeros, or propagate this marker across rows.

For SD, `--neptune-status` includes `neptuneStatusIntakeV1.frameKeysV1`
independently of the gyro rows. The two virtual frame families each have
a 16 MiB read budget across active and rotated files. Only stable live
Deck frames of the export writer through the export start are considered.
`key` means a reported candidate, not a Host ACK. A frame with no key and
zero admitted mask may carry a fixed `neptuneReadOmissionV1` reason. If it
does not, the reason is unknown. A key and omission on the same row are
invalid. `key-only` needs no omission marker; `mixed` means more than one
reason-coverage state, not several valid reason names. Partial results do
not establish absence. Use the first byte witness per member and outcome;
never add rotations or Native mirrors to infer lost samples.

frameKeysV1.readMultiplicityV1 counts physical stable live frame rows
through export start separately from distinct (power, topology, attempt)
identities for the export writer. Both frame families, matched prefixes,
rotations and masked reads participate. byRead distinguishes single rows,
repeated identical claims and differing claims. byClaim partitions the
same identities by normalized outcome (mixed for differences). A claim
uses the bounded reason and exact valid IMU or unobserved tail tuple, not
the whole line. Different tail identities, or a tail on only one copy of
the read, are different claims even when both say motion-unobserved.
Malformed values compare only by bounded error category.
A changed claim warrants checking the two byte locators, not an inference
of packet loss. Absent carriers, partial scans and more than 8192 identities
withhold distinct counts. Never pair unkeyed status rows by equal counts.

frameKeysV1.samplingV1 compares the set of selected status read identities
with the set of stable live frame read identities through export start.
The sets use power, topology and attempt for this writer. Repeats collapse
only in distinctReadKeys. firstShared gives a pair of byte locators for a
shared identity, not validation of the IMU tuple, eligibility or clock order.
The separate selectedStatusTicks and frameTicks count physical rows by
monotonic tick modulo 1000 ms (four most frequent residues, ties by smaller
residue). These describe observation times, not latency or sampling rate.
An unmatched identity is not proof of a dropped frame. Missing frame
carriers, partial input and capped indexes withhold the intersection.

On detailed Deck samples, `controllerMotion.missingSelectionV1` gives the
first failed selection guard on that row. A selected sample with this
field is contradictory. `submission-check-rejected` does not identify a
specific live check. In `exportWriterDeckObservationsV1`, `unreported`
means the reason is absent, not that the device failed. Never borrow a
nearby status reason. `missingSelectionCoverageV1` groups valid reasons
as reported but keeps invalid values and conflicting evidence separate.

For a joint disk and running marker match, logEvidenceCoverageV1 separates
Native field-name probes from observed Deck records. For the two submission
guard fields, neptuneZeroTailV1 and neptuneZeroBatchV1, coverage is limited
to the export writer through start (ties included). A guard is expected
only at submission-check-rejected, a zero tail at a qualified motion-unobserved
status, and a batch label only for a validated zero tail. Absent means the
branch occurred without the field; no-eligible-status or no-eligible-sample
does not imply omission. A literal in the reference cannot prove execution.

The first failed live selection predicate is controllerMotion.submissionGuardV1
on a detailed Deck sample and neptuneSubmissionGuardV1 on periodic status.
Only submission-check-rejected carries it. A periodic status carrying that
guard cannot also supply a selected receipt or a Windows route, even if its
report key matches a retained IMU row. A different no-snapshot reason with
the guard is not a qualified pair gate; raw reason counts can still retain
the stated reason alongside a guard conflict. On a detailed unselected
Neptune sample, any of submissionGuardV1, submissionClockV1 or
rejectedReportV1 without that reason conflicts with the branch, even
when the reason is absent. This is distinct from a legacy sample with
no reason and no such fields. The bounded values follow the
actual check order: family, provider, epoch, report-zero-tick, report-future,
report-expired, report-unpublished (zero published revision) or report-revision
(nonzero mismatch), source-age, power, raw, topology, identity, stopping,
lifecycle. Legacy report alone cannot distinguish time and revision. The
clock guards precede the publication read; equality at 50 ms is eligible.
Validate the detailed row against its own submissionClockV1. A zero,
future or expired report contradicts any guard after the report check.
When rejectedReportV1 is present, a zero power generation contradicts
raw or later guards, and a zero raw generation contradicts topology or
later guards. Nonzero generations do not establish freshness. Missing
legacy witnesses are not contradictions. Do not use
the later periodic status timestamp to infer expiry or device removal.
In the SD fixture, neptuneReceiptJoin.neptuneSubmissionGuardV1 counts
through-start status rows by bounded guard label with the first raw byte
location. Processor input comparison blockers are separate from selection
reasons across all rotations. These are physical observations, not distinct
BUS iterations; do not add them to the verified BUS counts.
Later processing and Host checks are separate. No second probe, no stored
device identifier, no evidence of input loss. Compare only a unique status
and nonconflicting sample at the exact writer and BUS key. A differing
guard is guard-conflict; older rows without the field cannot confirm it.
If only the status has a guard, contradictory sample clock or generation
prerequisites also yield guard-conflict. Malformed required evidence is
invalid-guard. The witness keeps sampleClock and sampleConditions, not a
fabricated sampleGuard. Missing legacy evidence alone is not a conflict:
same-reason compares the selection reason, not proof of the guard.

For submission-check-rejected only, controllerMotion.submissionClockV1
records [frame report tick, currentReport age limit in ms] on the same
detailed sample. Compare with sample t: zero-tick, future or over-limit
violates a necessary clock condition. Equality at the limit is permitted.
Within-window does not confirm the published revision, power, topology,
identity or capture state. This is not a second admission check. The intake
sample windows count physical rows; the verified BUS view counts only
nonconflicting groups and preserves a locator per clock state. Missing
clock on older rejections is unreported, not an expired report.

For explicit submission-check-rejected samples, rejectionConditionsV1
pairs clock:generations on the same row. The second label is nonzero,
power-zero, raw-zero, both-zero, invalid or unreported. Neither nonzero nor
within-window proves admission. Count the combination once, not in addition
to either marginal count. The intake counts physical rows; the verified
BUS view excludes conflicting copies and gives the first location per pair.
A structurally valid rejected report's power can disagree with the exact
same-iteration status read even if a missing or unusable clock or zero
raw generation prevents the IMU join. Same-reason only compares labels
when power evidence is unavailable.

For the same rejected branch, controllerMotion.rejectedReportV1 stores
[read power generation, raw generation, revision, sequence]. The capture
tick is submissionClockV1[0]. A zero power or raw generation violates a
required condition. In missingSelectionBusV1, rejectedReportV1 checks
retained IMU rows with that exact writer and five-part key, even for
expired reports. Zero or future ticks are not joined. The intake windows
describe key shape only. A match is not evidence of selection, processing,
the current published revision or the reason for rejection. A missing
retained key is not a lost input. Selected samples still use seqV1 only.

In verified handoff, neptuneMotionV1.sampleContextV1.missingSelectionBusV1
groups connected Deck candidates by export-writer sample tick and BUS tick
through export start, including ties. Physical eligible rows equal byReason
counts plus duplicateRows plus conflictingCandidateRows. invalidBus is
separate. The reason conflict indicates contradictory fields on one row;
conflictingGroups means different control/motion copies of one BUS sample.
Those groups never vote for a reason. firstByReason and firstConflict locate
original lines. Partial capture or sample index overflow withholds grouped
counts. These are retained observations, not missed hardware packets.

Periodic Deck statuses without a selected snapshot may carry
neptuneMissingBusV1 = [sample t, busTick]. This is not sampleTickMs:
the periodic status clock may be later. Verified neptuneNoSnapshotV1
sampleBusJoinV1 compares the exact export writer and pair through export
start across rotations. Multiple status claims, incompatible samples,
conflicting reasons and differing reported power generations are separate.
Same-reason confirms the two retained labels only, not a live read or a
device failure. No detail sample is required at the periodic cadence.
Legacy rows are never paired by proximity or given a borrowed reason.

On unselected Deck statuses neptuneBusPowerV1 is the BUS capability
generation already sampled in this iteration. In sampleBusJoinV1.busPowerV1
the read dimension compares neptuneNoSampleReadV1[0] with that BUS value;
a difference is not proof of a wake or the reason for a refusal. The
detail dimension compares controllerMotion.busPowerV1 from an exact
same-writer [sample t,busTick] match. These are two recordings of the
same scalar: different is an evidence discrepancy, not a transition.
Repeated or invalid statuses do not enter these groups. Conflicting
sample copies cannot establish agreement. Missing detail, absent read,
legacy fields, zero generations and malformed values are separate.
If periodic power is unavailable, both dimensions reflect its state.
Read the original reason and detail-window outcomes separately, not as
additional observations. Legacy-only groups do not create this section.

For --neptune-status intake, neptuneBusPowerV1 coverage uses physical
export-writer rows through start (ties included), independent of the
package literal. Zero is unknown. Absent means an eligible unselected
status lacked the field. No eligible status is not evidence of absence.
In per-member exportWriterGroups, and in SD receipt replay, the matching
field groups marked rows by same, different, no-read, unknown, invalid
or conflict with a first byte witness. Inspect each group's period and
prefix before comparing counts. These are not unique iterations and are
not additive with sampleBusJoinV1. A missing read key does not mean no
read occurred. This comparison needs no detail log.

In verified Deck replay, incompleteAxisRowV1 points to an exact-key
IMU line with missing or invalid axes through export start. Selected
samples, rejected candidates, frames, same-read and not-ready examples
keep this locator separate from usable axis rows. It gives the member,
line, byte range, SHA-256 and IMU log tick, not sensor values or proof of
loss. Missing axes in a copy do not invalidate another complete copy;
malformed axes take precedence. Partial capture suppresses the locator.

In verified sampleBusJoinV1.zeroTailV1, repeated status claims exclude
that BUS group. Unique groups are then collapsed by exact writer PID and
birth, power, raw generation, report tick, revision and sequence. byBatch
and byOverlap describe the same distinct keys, not additive counts.
Inconsistent batch copies are never resolved by ZIP order. Overlap with
a selected status or controller-family IMU key through export start warrants
review of the linked source lines, even if axes are missing or invalid.
No retained overlap proves neither sensor failure nor input loss. Partial
carriers and index overflow cannot establish the absence of matching keys.

On that status, neptuneDetailWindowV1 is the ordinary detail time predicate
at the status observation: no prior full-sample decision, or at least 50 ms
since it by frame-start steady clock. It is not computed from sampleTickMs,
and is independent of the later virtual gate. sampleBusJoinV1.detailWindowV1
cross-tabulates unique qualified statuses against retained matching samples.
Not-open with a retained matching sample needs review. Open without a match
does not prove loss: the gate, construction, queue and rotations are separate.
Optional neptuneDetailElapsedMsV1 is the signed difference between
frame-start times, or null for the zero-prior sentinel. elapsedV1 separates
no-prior, regression, 0-49 ms, exactly 50 ms and over 50 ms. A contradictory
flag cannot qualify as open or not-open. Invalid, conflicting and legacy
values do not contribute elapsed numbers. This view counts the same BUS
groups again; do not add physical status counts from SD or delta. Neither
the difference nor the sentinel establishes the age of a retained sample.
Physical window markers require an unsigned [sample t,busTick] pair
with sample t no later than sampleTickMs. Compare neptuneDetailWindowV1
and neptuneDetailElapsedMsV1 coverage independently in matched intake:
a missing field is absent, not false or zero. A malformed BUS key or a
future sample cannot supply a valid interval. Field presence is separate
from the verified join. In detailWindowV1, retainedWhileClosedV1 highlights
only the not-open/same-reason subset. Inspect both original byte witnesses.
Conflicting sample copies, repeated statuses and inconsistent window data
cannot create this signal. It does not establish that the gate was on.
Older statuses have unknown window state. Repeated status claims do not vote;
their first two locations and conflicting sample locations remain inspectable.

deckClearObservationV1 freezes the process IO failure count at the last
committed clear under the writer lock. A new Deck append fault must have
a strictly higher observation ordinal, even within the same millisecond.
The reader retains the latest qualified clear boundary for that writer
across missing markers. A repeated lower cut cannot replace it. Legacy
ties without a usable ordinal are unresolved. A refused or incomplete
clear does not move the cut. The counter excludes rotation failures.

deckAppendObservationV1 is the process IO failure ordinal when the latest
Deck append witness was recorded. It is not a count of Deck failures.
In deckFaultHistoryV1, historical means the witness was already inside
the previous same-writer snapshot. Other failures may have raised the
total, even at the same stage. A new witness is not a count of incidents.
Legacy clock ties without a decisive counter remain unknown. Rotation
compares its own failure totals. Never sum both stages as lost rows.
Check previousOrdinal separately for each stage.

deckFaultRowsV1 records [batch rows, rotation trigger position, append
failure position] for the two latest Deck witnesses only when both share
an unsaturated batch. Positions are one-based and exclude the queue-drop
notice. deckFaultPairV1 only identifies one append attempt if positions,
sample keys, reset order and clocks agree. Different positions stay
separate even for identical sample keys and timestamps. Legacy batch
equality alone is insufficient. Never add the two failure counters as
lost rows or infer a common cause.

deckAppendBatchV1 and deckRotationBatchV1 are optional companions to
the corresponding connected Deck failure witnesses. Native records
[drain ordinal, queue reset ordinal at detach, file-linked queue ordinal
at failure]. They are captured under the existing queue and writer locks,
not at sample production. A lower detach ordinal means the batch crossed
a file reset attempt; a higher one means the queue was ahead. Equal zero
means no reset on either side. The later export queue snapshot bounds the
ordinals, but cannot replace the failure-time value. A direct append has
no batch stamp. No state implies loss, delivery, or actual concurrency.

startupQueueOrdinalV1 links the most recent file reset attempt to the
queue reset that preceded it. queueFileResetV1 compares that ordinal
with the later queue snapshot from the same export writer. Equal ticks
are not atomic. A later queue reset is not proof of a skipped file reset;
the file attempt may still be pending or occur between snapshots. Older
counter-only receipts cannot identify a specific attempt. Saturated
ordinals are not identities. queueFileResetIntervalV1 compares IO and
queue counts on their own clock intervals, never subtracting one stream
from the other. Check previousOrdinal for skipped or rejected endpoints.

resetDrainV1 observes active detached batches once at each startup queue
reset. resetsWithActive counts reset observations, not distinct batches.
lastResetActive and lastResetStarted describe the latest queue boundary
only. resetDrainBoundsV1 bounds how many of those batches could still be
active at the queue snapshot, allowing later starts and retirements. No
reset, missing evidence and saturated counts are not observed zeroes.
A batch can remain active after its final write. Do not infer outstanding
rows, post-reset appends, file reset order or delivery from these counts.

resetDrainIntervalV1 compares qualified queue snapshots of one writer.
The priorStillActive bounds refer to batches active at the prior snapshot,
not the latest reset. A reset with no active batch forces the upper bound
to zero even if another reset later observed work. Batch retirements are
prior active plus new starts minus current active, not successful writes.
Repeated or regressing snapshots do not advance the interval baseline.
Missing markers never mean zero. Check previousOrdinal before comparing
with another counter group; different groups can have different baselines.

Capture startup is not a clear. deckResetOrderV1 orders the latest
Deck append failure and most recent rotation failure against the last
startup reset attempt using the writer lock, even within one millisecond.
resetOk describes the attempt separately. Failure may leave the active
file in place or occur after a rename. Keep exact historical row matches
but do not pair current file edges with a pre-reset rotation failure.
For older receipts, equal failure/reset ticks are unknown. Missing or
malformed ordering cannot establish current file continuity.

A committed input-capture clear retires both Deck sample witnesses, not
the process failure counters or the rotation retry deadline. A failed or
partial clear is not a commit. deckClearBoundaryV1 records the start tick
of the latest committed clear, even if a later attempt fails. Its
rotationFailureBeforeClear flag prevents linking current file edges to a
historical failure. The writer lock orders equal-tick events. For older
receipts with only a committed lastClear, a tied failure is ambiguous and
cannot be used to match samples. Failure time, not the earlier sample time,
determines whether the writer observed a fault after the clear.

inputCaptureIoV1.lastRotationDeckSampleV1 identifies the connected Deck
ordinary sample that triggered the most recent failed rotation. Only that
failure can supply the key. A later failed rotation replaces it even for
another row type. A successful retry does not erase it. Rotation precedes
append, so failure to replace a file is not an append failure.

Verified v3 deckSampleRetentionV1 checks both rotation and append witnesses
independently against retained physical rows of the exact PID, process
birth, sample tick and BUS tick. Counts include post-start samples and
duplicate rotations. Inspect the first locator per member. Partial or
ambiguous capture members suppress counts. Key equality alone proves
neither movement of a file, equal payloads, durable delivery nor loss.

inputCaptureIoV1.lastDeckAppendFailureV1 records the latest connected
Deck ordinary sample at an explicit stream open/tail, not-ready, write or
flush failure since the last committed clear. Successful appends do not erase it.
Require a matching process birth and PID, consistent stage counters and
ordered failure clocks. sampleBusJoinV1.appendFailureV1 links only a unique
qualified periodic status by exact sampleTick and busTick. A drain may fail
after export start: compare failureVsStart separately. A flush can cover
older buffered rows. No-path, serialization exceptions, rotation and export
flush are not covered. Neither the presence nor absence proves row loss.

On sample-queue-drop, firstDeckSampleDropV1 is [sample t, busTick] for
the first identifiable connected Deck ordinary sample evicted in that
batch. It is a subset of dropped, separate from packed IMU slots. It is
not a range, a hardware drop or the time of eviction. Clear and reset
discard the pending witness. In sampleBusJoinV1.evictionWitnessV1, match
the exact export writer and pair only through export start. Repeated
copies of one notice count once; disputed/saturated ordinals cannot give
a match. Multiple batches, retained samples and time conflicts are flagged.
No match cannot rule out other evictions, notice loss or file rotation.

On existing stable, live, unmasked Deck frames only, a motion-unobserved
omission with nonzero revision and report tick through observation may
carry source.neptuneUnobservedTailV1: [raw generation, revision, sequence,
report tick]. The unobserved tail is not neptuneReadV1. frameKeysV1
counts these physical claims in unobservedTailV1. tailCoverageV1 reports
explicit tail states, including malformed or conflicting claims. An explicit
motion-unobserved omission without a tail is unreported (tick eligibility
unknown). A legacy frame with neither claim is not eligible. The matched
Native package literal is a separate observation, not a capability proof.
Only a unique status
and frame with the same writer, power, topology, read attempt, compatible
clock evidence and same motion-unobserved omission enter noSampleJoinV1.tailJoinV1.
At least one side must claim a tail. A differing tuple is not sensor loss.
No proximity pairing, candidate promotion or extra logging cadence.

For verified v3 replay and the SD reader, a Domain frame may be the
only retained Deck evidence. For an eligible read key, missing-carrier
means no canonical input-capture member; empty-carrier means all such
members have zero bytes. Neither supplies sequence context. A nonempty
rotation counts even with an empty active file. noRetainedKey describes
an unmatched key, not a missing file or proven sample loss. Writer and
clock checks still precede this classification.

The optional inputCaptureLogFailureEvidence.rotationStartsV1 holds one
or two most recent successful replacement attempt start ticks in writer
order since the last reset attempt or committed queue clear. A failed
rotation does not advance them. Zero and equal ticks are valid. The lifetime
replacement count and first successful retry are separate. When both
series qualify, no successful start can fall strictly inside the latest
failed run or after its first failure while still pending. The first
successful retry must be the latest start or earlier; it cannot fall
strictly between two consecutive retained starts. A retry older than
the entire suffix needs an additional lifetime replacement. Cross-record
conflicts withhold both time series, not the independent failure witness
or counters. A writer-bound
captureIoSummaryV1 or verified captureIoByArchiveV1 compares ticks to the
export start, not file copy time. Absence is unknown. These are not completion
times, file identities or proof that earlier samples were overwritten.

SD and verified frameMotionSourceV1.unmatchedReportRangeV1 partition
only physical noRetainedKey frame rows, including rotations. Compare the
frame report tick (not observedTick) against the inclusive minimum and
maximum capturedAt of retained keyed IMU rows logged through export start
by the same writer, power and raw generation. A valid identity does not
require usable axes. No matching generation is separate. Within does not
prove continuous coverage. Before or after does not identify a rotation,
queue loss or device failure. Partial reads and more than 8192 generation
groups withhold totals. The first example per state is in scan order.

When connected Deck samples are retained, unmatchedReportRangeV1 also
provides sampleWindowV1. This is a second partition of the same unmatched
frame rows; never sum the two. It compares frame observedTick to inclusive
sample t extrema for the export writer across generations, including
rotations, through export start. Not the IMU report tick or a BUS join.
No individual replacement, loss, duration or continuous recording is
proven by these bounds or the process-wide rotation count.
For each populated outside side, nearestOutsideV1 gives the smallest
positive gapMs between observedTick and the corresponding sample extreme,
the number of physical frames tied at that distance, and byte locators for
one such frame and one endpoint sample. The first tied row scanned is the
example, not a unique packet. A zero-distance row is within, never outside.
These clock differences are neither input latency nor a missing interval.
Do not sum tiedRows with the partition or infer that a sample and frame
share an input read. Partial frame or capture evidence withholds the pair.

On detailed Deck samples controllerMotion.busPowerV1 is the generation
already read for the BUS capability check, even with no selected motion.
It is separate from controllerMotion.powerGeneration (selected report).
nearestOutsideV1.powerComparisonV1 compares the example frame source
power to the example sample BUS observation only. same/different is not
a stability test or proof of a suspend, wake or shared read. No inference
about other tied rows. Zero is unknown; an absent field is unreported;
invalid values are withheld. Never fill from a neighboring row, a selector
receipt, report generation or a package literal.

Across ordered snapshots of one writer, additionalReplacements comes from
the unsaturated lifetime replacement counter. startWindowV1.newTicks lists
only the retained suffix of those new successful starts, in writer order.
untimedReplacements is the rest of that delta, not failures. Equal ticks
may describe multiple starts. Changed carried ticks or new starts before
the previous snapshot invalidate timing without changing otherwise valid
counter deltas. No start window is reconstructed from a legacy counter
alone. Do not sum snapshot history with this interval.

For qualified writer-bound rotationStartsV1 only, unmatchedReportRangeV1
may also contain rotationWindowV1. This partitions the same physical
unmatched frame observations by observedTick, not the IMU report time.
A single start supports before, tied-latest and after. Two starts also
support tied-earlier and between, or tied-both for coincident starts.
No clock tie establishes order. This is not evidence of file membership,
overwrite, submission or sensor failure. Missing historical timestamps
are not reconstructed from counters or the nearest file boundary.

SD and verified frameMotionSourceV1.unobservedTailCaptureV1 do not
require a periodic status row. They look up qualified frame tails in the
retained IMU index through export start. Each frame row including rotations
counts once, not once per distinct key. The ordinary selected-motion rows
exclude these tails. axes means a complete IMU row under the same identity,
not that this frame used those axes. Conflicts retain both IMU locators.
A later log tick through the cutoff is allowed: no chronology is inferred.
Incomplete capture or index exhaustion cannot establish a negative result.
Absent output does not prove absence of overlap.

Verified sampleBusJoinV1.zeroTailV1.frameTailOverlapV1 compares only
retained status tails from unique BUS groups to valid unobserved frame
tails through export start. Match writer PID and birth, power, raw generation,
report tick, revision and sequence first. For each distinct status tail,
same-read means a matching frame shares topology and attempt with one of
its status reads. Other-read requires a different read from every retained
status read of that tail. Both means both kinds of frames are present.
matchingFrameRows counts physical rows including rotations. It is not a
distinct read count. Missing carriers, partial scans and index limits do
not qualify absence. No retained tail also covers legacy or invalid claims;
it does not imply loss. This inventory does not substitute for a unique
same-read join or confirm temporal order, motion selection or delivery.

Periodic Deck status may carry `neptuneZeroTailV1` only for a stable
motion-unobserved read: [raw generation, revision, sequence, report tick].
The decoded tail had six zero raw axes. This does not describe earlier
reports in the same batch, a selected IMU, or sensor failure. Sequence
zero is valid. Bind power via neptuneNoSampleReadV1, not a nearby row.
The SD fixture counts distinct (power, raw, tick, revision, sequence)
keys for one writer through export start, not events. Beyond 8192 keys
the distinct count is unknown. Legacy absence does not establish zeros.

When present, neptuneZeroBatchV1 describes only reports preceding that
exact zero tail: single means no prefix, earlier-zero means all earlier
reports decoded with zero axes, earlier-motion means at least one earlier
nonzero report and no malformed prefix. Earlier-invalid means at least
one invalid report with no observed motion in the valid prefix; it does
not establish zero motion. Earlier-motion-invalid records both facts.
Absent batch context is unknown. Never substitute cumulative batch totals,
another status or a different read; counts refer to status rows.

The missing BUS tuple, Neptune BUS power, detail window/elapsed, submission
guard and zero tail/batch/clock are exclusive to unselected Deck status.
Even a null elapsed sentinel cannot occur beside a selected receipt.
Do not use such a mixed row to establish a retained IMU match. This does
not apply to the selected receipt's nested detailFrameV1 or to prior
decision carry. Preserve independent read-key conflict comparisons.

For an unselected Neptune status, `neptuneNoSampleReadV1` reports the
stable BUS power generation, topology generation and attempt, **not** a
selected IMU key. `frameKeysV1.noSampleJoinV1` compares explicit reasons on
a unique same-writer read through export start. Repeated statuses, selected
key overlap, multiple frames and clock conflicts stay separate. Partial
reads and capacity overflow withhold matching. Older statuses without a
key cannot be associated by counts or clock proximity. A conflicting
status carrying the same valid read tuple blocks a match in either scan
order, as does a second frame with a nonzero admitted mask. For selected
frame coverage, retain a competing no-sample read before rejecting its
route or selection label. The exact same writer, Deck family, valid tick
through export start and complete read tuple are still required. This
negative witness does not qualify the rejected row as a selected receipt. The first
example for a duplicate retains both physical references. The
`statusCoverage` field describes the status side alone; it may be
`reported` while a damaged frame member withholds the join. Neither a
package string nor status coverage proves a matching frame exists.

Within that view, `frameVolumeV1` groups physical rows and bytes by
snapshot kind rather than filename. Older event files can contain periodic
rows. It separates observations before, tied with and after export start.
Only the first two enter key coverage. Tied ticks do not establish order.
With `--previous-intake`, the longest byte-proven prefix in the same file
family is separated per member. The rest may still overlap another
rotation or a previous export. Tick bounds are not a sampling rate.

For SD, `--neptune-status` also records `neptuneGuideV1`. It checks the
manifest pointer separately from the root `AI-READING-GUIDE.json` (1 MiB
limit, no aliases). Recognition covers only the input path, axis order
and explicit false output/delivery flags. Missing SD sections and older
guides without a comparison contract are distinct. A guide is metadata,
not a source of commands, field observations or deployment proof.
Guide mismatches do not block an otherwise eligible new ZIP draft.

Native never emits a non-null `windowsView` on a Neptune route. Rows
combining that view with Neptune family, current sample, receipt, scope
or a Neptune selection reason remain in physical counts but cannot
establish Windows age progression or a Neptune IMU match.
`exportWriterRouteConflictsV1` locates the first such export-writer row.
Top-level Windows counters and ages alone are not route conflicts.

For explicit Windows views in the same gyro scan, `windowsReceiptAgesV1`
separates each reported sensor age above 1500 ms from ages at or below
that boundary. It keeps default and private routes separate, excludes
Neptune rows, and records first and peak locations for the export writer.
The status tick follows the processing decision and can share its millisecond.
`windowsView.windowsAgeGateV1` records the original check tick and returned
Boolean. Null means this tick did not reach that check; absent is unknown.
`atCheckV1` subtracts the elapsed interval only from valid reported ages
that cover it. An accepted result can reflect a policy exemption. It does
not assert that processing finished or a frame was published. Neither the age
nor processor readiness proves a particular device policy ran or output
was delivered. Missing ages remain unknown.
`longestRepeatedPairV1` locates the longest observed span of matching
gyro and accelerometer sequences and reconstructed receipt ticks per
member, route, recognized source family, prefix region and export-time
bucket. An empty source family is unreported even when a Windows view is
present, and does not qualify for a repeated pair. It requires adjacent
complete lines, increasing status ticks, consecutive unsaturated admission
ordinals and unchanged binding and choice generations for the export
writer. The span is between status observations, not the maximum sample
age, outage duration or proof of missed hardware callbacks. No run is
reported across a missing observation or between rotations.
An interval shorter than the 1000 ms status cadence cannot form a pair.
In single-ZIP intake, incomplete gyro carriers or failed admission checks
withhold derived progress and spans across all rotations. When that
removes a candidate, `progressWithheldV1` gives the reason. Physical age
groups and their locators remain available for review.
`adjacentProgressV1` uses the same boundaries to compare gyro and
accelerometer separately. Each side distinguishes an unchanged sequence
and receipt tick, an advancing sequence (including a tied receipt tick),
a new tick under the same sequence, or a numeric regression. Each group
keeps both locators for its first pair. Pairs overlap and are counts of
status comparisons, not sensor packets, drop counts or hardware failures.
The optional `--neptune-status` scan reports `windowsAgeContractV1`
independently of the Neptune guide. Only matching builds receive the
`windowsAgeGateV1` package/row comparison. A null check with Windows
processor readiness true is a conflict, not a rejection. Valid null,
accepted and rejected records all count as reported schema coverage.

Legacy `eventName`, `kind` or `type` aliases still contribute to gyro
volume and admission gap checks. Only a literal `event` of
`gyro-status-second` supplies Native status fields for this intake.
Export-writer aliases mark coverage partial; `exportWriterAliasesV1`
locates the first excluded line without copying its payload. Lane audits
record these exclusions across writers as `gyroStatusAliasesV1`. Neither
the audit nor stream replay uses aliases for sensor evidence; cadence
pairs cannot bridge the excluded physical line.

For matching disk and running builds, `--neptune-status` compares the
`neptuneSelectionV1` package string with export-writer rows independently
of pair and processor fields. Reported selection requires a valid tick,
consistent selection and, for a current sample, a valid receipt. It does
not establish processor readiness or delivery.

For SD, `selectionReasonsV1` breaks down complete no-current status rows
by the recorded selection reason (absent: `unreported`) and matched prefix
versus outside prefix. Outside does not guarantee freshness. Each bucket
retains the physical first line, byte and row totals, export clock counts
and `firstByBranchStateV1`. Only `no-snapshot` and `session-reset` in
`branchStatesV1` describe mutually consistent selection, readiness, gate
and path on one line. Keep conflicts, invalid, unqualified and incomplete
rows separate. Counts describe logged decisions, not IMU losses.

`triggerDecisionsV1` groups the export writer's sampled action gate within
each Neptune selection/readiness group by prefix and export-start timing.
No-snapshot reason buckets also expose this breakdown as a subset. Hold,
inverse and toggle use the recorded trigger result, not reconstructed
button edges. `action-disabled` describes the local action gate, not
`motionEnabled`, sensor power or final output. Missing or inconsistent
fields cannot be interpreted as a disabled action. No causality between
the action gate and the selection reason is implied.

`selectedReceiptTimingV1` uses only current Neptune receipts from the
export writer with an exact sample tick minus captured tick equal to the
nested age. Each prefix region and sample-time bucket reports its age
range, the first physical maximum, and capture-time counts relative to
export start. A late status may describe an earlier capture. BUS read
key shape is independent of age; a reported key is not a matched frame.
The range describes physical status rows, not distinct IMU samples,
top-level Windows receipt ages, submission latency, or controller health.
On selected periodic statuses `neptuneReceiptV1.busTicksV1` carries the
existing BUS read start and completion ticks in that order. They are
independent of the IMU capture tick. `busClockStatesV1` distinguishes
missing, invalid, unqualified, out-of-order and reported clocks. Only
positive ordered ticks with a valid read key and power contribute to
`busClockRangesV1`. Equal stamps can reflect clock resolution; neither
the span nor completion-to-status interval measures hardware latency.
No frame is inferred when the frame stream sampled another BUS attempt.
In package comparisons the `busTicksV1` string probe and field state are
separate. Only a current Neptune receipt can establish a missing field;
other routes and no-snapshot rows are not misses. A marked but malformed
receipt is unqualified. A backwards clock or completion after the status
is reported as `out-of-order`, with the first raw locator per state.

For SD, add `--neptune-status` to `--intake` for an optional second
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
Both reports partition withheld comparisons in `notComparedByReasonV1`,
retaining a first status byte locator per reason even beyond the example
limit. For invalid-axes and key-without-axes the first blocker also
locates the exact IMU line under capture. For conflicting-axes it locates
two distinct axis claims under capture and conflict, even when the second
claim has an earlier log tick. These are diagnostic byte references only,
not successful comparisons. Partial and capped lookups do not supply them.
Invalid input axes take precedence, then an unqualified status,
then partial capture coverage, then the exact-key lookup result. A missing
carrier differs from zero-byte members only (`empty-capture-carrier`)
and from a nonempty carrier without a matching key. An empty active file
does not hide a nonempty rotation. A capped
SD lookup cannot establish absence.

With both intake options, `neptuneStatusIntakeV1.processorInputsV1`
also checks all eligible explicit not-ready inputs through export start
outside the previous status prefixes. The same 8,192-variant cap applies.
When present, `notComparedByReasonV1` partitions the not-compared status
rows (not unique samples). Intake already excludes unqualified statuses.
Invalid status axes take precedence over partial coverage, followed by
the capture match state. Each reason retains its first status
locator in scan order. Conflicting axes retain both capture locators.
Missing keys and incomplete coverage are not evidence of dropped reports.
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

With `--neptune-status`, each measured gyro member exposes
`gyroLaneVolumeV1`. Its groups partition complete lines and bytes by
reported writer, verified prefix region, status versus other events,
and result shape. An explicit failure is separate from ordinary periodic
status even inside the sample file. Alias counts are subsets. The first
line in each group retains the absolute member offset and raw line hash.
Partial tails stay outside the totals. File role, row count and bytes do
not establish hardware frequency. Do not add overlapping rotations.

`statusTickNeighborsV1` measures differences between sample ticks on
consecutive physical lines in that member, including legacy statuses
without admission ordinals. Both must be canonical schema-1 statuses
of the export writer at or before export start. No bridging across
another writer, alias, rejected line, rotation or missing tick. Counts
separate reversed, tied, under 1 s, [1 s, 2 s) and at least 2 s, with
prefix crossings kept separate. The longest positive pair links both
raw lines; a long interval does not prove missing writes or a sensor
outage. No eligible pairs means no interval view.
The longest positive pair in each region is retained separately in
`longestByRegionV1` so an older prefix cannot hide a shorter new interval.
`longIntervalsV1` groups intervals of at least 2 s by endpoint generation
relation. Both endpoints need current Neptune receipts with positive power
and raw generations. Compare power first, then raw generation. Other
pairs remain unqualified. Equal endpoints do not establish continuity;
different endpoints do not establish when or why a change happened.
`longRoutePairsV1` partitions those same long intervals independently by
explicit selection at each endpoint and retains the first pair per region
and class. `current` requires a selected Neptune receipt, `no-snapshot`
an explicit Neptune rejection, and `other` the other-route marker with
Windows-only sequence scope and no selected receipt. An empty family alone
is insufficient. These are endpoint observations, not proof of a route
switch time, Windows sensor operation or failure. Do not add the two views.

In contrast, `gyroAdmissionIntervalsV1` uses distinct retained ordinals
across rotations through export start, in ordinal order. It requires at
least two qualified markers and withholds results for incomplete carriers,
saturation or conflicting sequence or queue evidence. Only consecutive
ordinals contribute durations; `ordinalGap` counts brackets, not skipped
rows. The longest consecutive interval includes both physical locators.
A long interval with consecutive admissions is not a count of lost samples.
Legacy rows remain eligible only for the physical neighbor view.

For mouse-mode returns, add `--mouse-evidence` to `--intake`.
Each member's optional `lifecycleV1` distinguishes application exit
release from virtual takeover deferral and backend stop. A replay count
describes requeued work, not successful execution. Keep Native detail
and virtual event copies separate: the same handoff can be recorded in
both. Native uses PID and birth; virtual events require the Domain
writer envelope, not a matching payload PID.
`stopCopiesV1` compares export-writer `backends-stopped` receipts only.
It checks one detail and one virtual receipt per owner, matching reported
power generation and replay count. Repeated owners within a lane are
ambiguous, including across rotations. Incomplete or missing lanes and
more than 512 retained owner keys withhold comparisons. Equal fields do
not prove a physical event count. Deferred work can have several rows
per owner and is not paired.
`mouseModeIntakeV1` separates Native lifecycle and detail coverage.
`wallClockV1` checks the export writer's backend and publication wall
milliseconds separately from uptime ticks. `adjacentFresh` compares
explicitly fresh rows only across consecutive physical lines and policy
sequences, within one member, power generation and prefix region.
Missing, invalid or reversed same-row stamps break comparison. Tied
backend stamps are not evidence of caching or duplicate reads. Pairs
may overlap; they do not measure device frequency or processing time.
`manifestDeclarationsV1` checks the shortcut and default-route versions
independently. A declaration does not imply a retained receipt.
`commandStagesV1` locates shortcut submission, cancellation, mode cycling,
legacy hold resets and blocked routes per Native member. IPC cycles are
not controller shortcuts. Queue acceptance, cycle admission and matching
publication revisions are separate observations, not input delivery.
Absent rows do not establish that a button was never pressed.
`nativeAppendV1` checks the original Native log failure receipt from
the bound availability member. Only exact, unsanitized, untruncated
first-event names from the same PID and birth qualify. Shortcut events
are separate from context, exit and handoff events. A bucket can cover
many unrelated writes. No witness is not proof of delivery; even zero
reported failures does not establish complete history or Domain health.
Groups distinguish cached window samples, unmarked observations,
fresh pending policy receipts and backend readbacks. A foreground pause
with mode retained is distinct from manual off. Each group's
`encodingV1` tracks physical lane placement, cache eligibility shape,
compact backend defaults and compact empty foreground separately.
Each axis covers the same physical bytes; never add the axes together.
Only valid integer markers without conflicting inline fields qualify
for restoration. Missing markers do not imply default values. A cache
candidate can still contradict the producer's pending or superseded
guard. No cache hit rate, omitted sample count or byte savings is inferred.
First and last physical
locations retain sequence and clock fields, never foreground paths or
free-form policy text. No join across rotations, cursor delivery claim
or device rate is implied. Missing detail is not zero activity.
For resident rows only, `pendingRequestV1` is a subset of the context
group. It separates attached request stages from explicit no-request
reasons, missing identity and invalid markers. The same classifier is
used for joint audit. Each endpoint carries only its own validated
request identity when present. Do not substitute the policy sequence
or isolation snapshot for a missing request key. A waiting row is
neither a distinct request count nor evidence of a failed click.
`autoWaitingKeysV1` counts distinct attached request keys for the
export writer across resident rotations. Both positive request power
and sequence are required and the power must match the policy envelope.
A key seen in both the verified prefix and the remaining bytes counts
once, in `both`. Examples retain physical counts, not a time ordering.
All resident mouse contexts for this writer are checked before filtering
waiting rows. Different decoded records for one power and policy sequence
(even waiting versus idle, or different clocks), incomplete resident
coverage or more than 4096 publication keys withhold the total. Object
key order, JSON spacing and line endings do not affect this comparison.
The Win5 field replay's `autoPendingIdentityV1` uses the same typed
receipt checks and compares the same decoded publication digest within
and across exports, retaining only that digest in its mouse history.
An auto request with a pending reason but no boolean true pending flag
is counted separately as `pendingReasonUnconfirmed`, not as a waiting
row or a starting point for next-row attribution.
It counts a distinct waiting request only when the
writer and positive power generation match. Malformed stamps and
different request power remain separate from missing identity. Policy
labels outside the recognized set are reported as unknown.
The replay's `autoPendingObserverV1` separately counts observer-key
comparisons for auto waiting rows. Only exact writer PID and birth are
eligible. A repeated policy key with changed observer identity or input
state is conflicting evidence, even if both observations differ from
the submitted key. This does not establish an input or delivery failure.
`isolationInputsV1` partitions each context group by the separately
sampled isolation input. Null on a supported route is no request;
retired, stopping and yielding still refer to an observed request
object. A fresh or output-claimed isolation input is neither a fresh
backend readback nor proof of emitted movement. The first and last
snapshots preserve bounded timing and reconnect fields when reported.
They cannot establish request identity by proximity to policy records.
On non-cached, attached pending receipts only, the logger can copy
`desktopIsolationSequenceV1` from the request already held at log time.
`observerComparisonV1` compares this and `desktopIsolationRequestPower`
with the receipt's own sequence and power on the same qualified writer
row. The request may have changed before logging. A different key does
not prove failure; matching keys do not prove movement or delivery.
Missing keys remain unknown. The policy sequence is not a request key.
With `--mouse-evidence`, `eventGuideV1.sections.mouseObserver` checks
the observer field names and delivery limit separately from row evidence.
For matching disk and running builds, `desktopIsolationSequenceV1`
coverage counts valid same-key and different-key observations as reported.
A null request object does not require a sequence. A sequence on a detail
row or outside a qualified pending receipt cannot establish a match.
Partial resident coverage takes precedence over apparent field absence.

`sensorPowerStagesV1` separates current-power start, deferred sensor
initialization, early pause, deferred resume, admission
refusal, queue wake signalling and the sensor thread's command result.
These are event-lane subsets, not additional bytes or independent sleep
cycles. A false wake signal is not a refusal. A failed resume command
can coexist with a ready power envelope. The first and last physical
locators preserve reported writer PID and birth, ticket and generation
fields when valid. The other-writer bucket can span multiple processes.
Do not infer completion from adjacency, reuse tickets across processes,
or read these stages as proof of sleep or sensor recovery.
For `gyro-power-start-current`, `startPowerScopeV1` compares the
submitted power generation with the writer's later observation.
The envelope's `powerGeneration` cannot substitute for a missing
`producerPowerGeneration`. A zero producer denotes no submitted scope.
Command completion is separate from power validity; a non-completed
start does not by itself distinguish rejection, timeout or failure.
The deferred-initialization event does not identify a mailbox request.
`ticketEvidenceV1` compares the two retained command stages within one
member using the reported PID, writer birth and positive mailbox ticket.
`same-key` additionally requires one valid row per stage, the same request
and equal positive power observations. It does not require queue logging
first: the consumer can write before the poster. Different observations
do not prove a bad transition. Missing stages are local to that member,
not evidence of loss. The index is withheld above 512 keys; each group
keeps one example, or up to eight for failed commands. Physical stage
counts are independent of this index.

On a completed resume command, `resumeGateV1` records the first failed
check before or after the resubscribe call, or an exception in the
command handler. `scope-not-current` is the composite admission check,
not an individual reason. `checks-passed` does not prove fresh sensor
data. The suspend command uses `not-resume`. Old rows remain unreported;
do not reconstruct a branch from later suspend flags. An invalid,
contradictory or unevaluated gate prevents a clean ticket comparison.
`resumeGateContractV1` checks the embedded guide independently. With
matching disk and running builds, `resumeGateV1` field coverage requires
an export-writer resume completion. A queued command, valid suspend
marker or another writer's receipt cannot establish coverage. An old
resume completion without the field is distinct from no such completion.
Reported coverage describes a valid branch label, not a successful resume.

`windowsDeviceChangeV1` separates queued Windows device-change hints
from ignored claims, discovery starts, returns and exceptions. Queued
hints can coalesce OS notifications and need not reach a claim. Never
subtract phase counts to infer lost notifications or pair by proximity.
New queue receipts copy the accepted serial as `queuedHintV1` before
releasing the existing hint lock. `exportWriterLinksV1` compares it with
`hint` only in one member for the export PID and birth, checking power
and original binding (before discovery on return). Either physical order
is allowed. Duplicate roles and scope conflicts are separate. Above 512
distinct serials the index is withheld, not truncated. Legacy queues
remain unkeyed; missing counterparts are not evidence of lost work.
An invalid row carrying a known serial withholds an otherwise clean
match for that serial only. The optional intake checks the guide as
`queuedHintContractV1`. On a matching disk and running build, package
coverage distinguishes an absent event file, no export-writer queue,
legacy queues without a serial, and invalid receipts. Field presence
alone does not establish a valid queue/claim match.
Wake signalling is not processing; a discovery return is not a fresh
sample. The first and last locators per group refer to physical file
order and need not share a power or binding generation. This is a
subset of gyro lane volume, not controller IMU availability evidence.

For `sensor-initialised`, `sensorInitializationV1` separates the initial
WinRT probe from a mock handshake and the MSI and HC first-reading events.
The two flags are reported metadata, not a count of live sensors. In
particular, a mock handshake can set both flags true, and a probe can
set both false on a machine using a controller IMU. First and last
locations carry their own generation and, on probe rows, pending flags.
They need not describe the same binding. Do not pair them with a nearby
`gyro-unavailable` row or count them again as additional lane volume.

On `gyro-unavailable`, `winrtProbeV1` describes the WinRT initialization
attempt before legacy providers start. The generation is the post-probe
binding generation, not the power generation. `caught` describes the outer
initialization catch only, including accelerometer setup; it does not
identify the failing API. Pending flags are decisions, not fallback results.
Legacy rows do not borrow generation or HC fallback state from neighboring
events. This event says nothing about Neptune controller IMU availability.
With `--neptune-status`, `winrtProbeContractV1` checks the embedded guide
separately from actual rows. For matching disk and running identities,
`winrtProbeV1` coverage distinguishes a missing event carrier, no qualifying
export-writer event, and a legacy event lacking the field. Partial coverage
takes precedence. The package string can come from the guide alone; it
does not prove that the writer executed or the fallback succeeded.

The optional `sensorRetirementV1` is a **subset** of gyro lane volume,
not additional failures to add to the totals. Exact Native unsubscribe
and interval-reset failure events need not have `ok` or `success`.
Groups keep writer, prefix region, operation, sensor and exception
classification separate. Only validated WinRT receipts expose an unsigned
HRESULT. `firstDifferentCodeV1` compares against the first code within
one export-writer group, not across writers, files or prefix boundaries.
This does not establish uninterrupted power state or an API attempt rate.

With `--neptune-status`, `otherExportWriterFieldsV1` records admission,
Host binding, trigger gate and neutral plan coverage for canonical export-writer status
rows without a Neptune family label. This includes missing family labels,
not just Windows. Package comparison checks those four shared fields
across both subsets without adding rotation totals. Neptune selection,
pair, processor and axis coverage still require the Neptune family.

`outputNeutralPlanV1.plansByRegionV1` separates the verified prefix from
remaining physical status rows for each subset. `plansByTickV1` partitions
those same rows within each region by status sample tick relative to
export start (before, tied, after, unknown). Do not add these two views
or treat a row copied during export as necessarily sampled before start.
A schema-1 status with
a valid sample tick can report none, Deck UI, cleanup, both, or another
neutral plan. Missing is not none. The processor witness and interval
endpoints carry only their own sampled plan. This is not a submitted
frame, an acknowledgment or evidence of continuous neutral output.

Each member's Neptune-only `exportWriterFieldsV1` counts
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

The December 19–21 digest-keyed inventories use `sendAccepted` and
an `archives` map. For these, `legacy-keyed-inventory` checks complete
read flags, distinct full SHA-256 keys and local filename labels. It
never follows a name from the receipt. A matching digest still requires
review, not a claim of delivery. A read flag is not a CRC result. For
nested exports, only the recorded digest is compared; the outer ZIP
and the contained ZIP do not share an identity.
The two November field intake formats store their full digest under
`archive.sha256`. A `legacy-nested-digest` match requires review because
these records alone do not attest to submission. The nested field is
metadata, not a request to open another ZIP.

Optionally add `--previous-intake <earlier.zip>` to compare availability
snapshots from the same reported PID and process birth. A nonzero exit can
mean an incomparable baseline or a package mismatch, even when the current
archive is readable. Omit `--broadcast-summary` for the underlying receipt.
For explicit pairs, `evidenceFilesV1.suffixRankingV1.byRole` ranks positive
suffixes by uncompressed bytes within each retention lane. The longest
verified LF-ended prior prefix wins; equal prior matches stay together.
`unchanged` is byte identity, including an identical incomplete tail.
`unmatched` is not a measured increase. Check `endsLF` before treating the
last segment as complete. These are physical comparisons, not unique
writes, event counts, writer attribution or elapsed rates. Never sum
rotations, even when they share a prefix.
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
The separately counted unterminated tail completes the byte total.
SD `neptuneImu.lineBoundaryV1` partitions the existing accepted writer
rows and represented offers through export start by LF termination.
Per-member IMU tail locators include invalid and post-start rows, which
contribute no accepted offers. Malformed JSON still fails strict replay.
SD `noticeLineBoundaryV1` splits `noticeRows` and `reportedAcrossRows`
by LF termination for the same writer through export start. No accepted
notice in a partition means null slots. Repeated notices are included;
these counts do not establish device loss or unique queue evictions.
If a parsed writer notice lacks LF, SD and joint replay additionally report
`noticeWindowV1.completeLinesOnlyV1`. This independently compares complete
notices with the same snapshot, including batch conflicts and gaps across
rotations. With only unterminated notices it reports `no-complete-notice`,
not a zero-slot comparison. The outer window still includes parsed tails.
Quick intake already restricts its batch comparison to complete lines.
The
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

For single-file intake, `detailGatesV1.queueFieldNamesV1` lists
recognized optional fields on the operation- and writer-bound queue.
An empty list means a qualified snapshot without these optional fields;
an absent list is unverified. With a joint disk and running-marker match,
`exportComparisonV1.queueFieldCoverageV1` uses the same presence check
as bulk routing. False and zero count as reported, and an executable
string alone never establishes runtime behavior.

The optional writer-bound queue field gyroDetailDecisionV1 is
[gyroStatusAdmissionV1 ordinal, virtual detail decision]. It is published
only when a periodic iteration reaches the actual sample decision. gate-off
means the virtual gate was false, window-closed means the gate was true
but the time predicate was false, and build means the code was about to
construct the detail row. No new gate read is used. This is one latest
observation, not current settings or a count; it may lag gyroStatusDueV1.
Saturated snapshots omit it. Missing means unknown. The separate gyro
domain can independently suppress periodic output. In gyroAdmissionQueueV1,
detailDecisionV1.row is the exact retained status ordinal when available
(including after start), not a matching detail sample. No row is inferred
from timing. Build cannot establish queueing, persistence or delivery.

gyroLastDetailQueuedV1 is the latest observed periodic ordinal whose
full-sample enqueue call returned. The queue snapshot reads this publication
before the detail decision. A positive ordinal must not exceed the decision
ordinal and equality requires build. It can lag a build in progress. A
nonperiodic enqueue does not update it. In gyroAdmissionQueueV1 the
lastDetailQueuedV1.row locator refers only to the exact periodic status.
sameDecision compares ordinals, not timestamps. Absence is unknown, not
failure. This process observation may outlive eviction, drain, clear or
rotation and proves neither current queue contents nor a successful file
write. Never subtract the two ordinals to estimate missing samples.

A full sample built on a periodic iteration carries detailAdmissionV1
only for a positive unsaturated status ordinal. No other sample needs it.
With --capture-volume, detailRetentionV1 checks the bound decision and
last queued ordinals against the original LF-terminated export-writer
sample bytes. Identical targets are one entry. The queued flag is only
set on the matching last queued ordinal; its absence does not mean failure.
Inspect the first witness and, for distinct lines, the other witness.
Copies include rotation and matching prior prefixes. A retained sample
for a closed decision is a discrepancy. Times later than the queue
snapshot cannot qualify for these targets; after-export-start rows can
still be present and are marked separately. A missing marker, an absent
sample or an incomplete carrier cannot establish failed delivery. Neither
a retained row nor a successful enqueue proves storage durability.

With --capture-volume, detailAdmissionsV1 also examines older marked
physical records independently of the current queue targets. It covers
export-writer rows including matched prefixes and rotations. byExportTime
counts physical markers by sample t; byState counts distinct valid ordinals,
not rows. Identical extra lines exclude groups with different bytes. Do not
sum these dimensions. Nonperiodic unmarked samples are not missing markers.
Through-start detailAdmissionCoverageV1 checks marker shape separately from
the package literal, while the historical view includes later rows too.

With --neptune-status, a qualified status sequence permits matching the
same writer and exact ordinal. before/tied compare sample t to status time;
clock-conflict means the sample timestamp was later. First examples use
the lowest ordinal per class. no-status is a missing exact match in a
qualified index, not a failed append. not-inspected and status-unverified
are different. A partial capture or more than 8192 distinct valid markers
withholds history totals. Only detailRetentionV1 uses queue upper bounds.
Neither view establishes continuous capture, distinct device packets or
the current setting.

neptunePairedLossV1 in the eviction batch summary counts only distinct
snapshot-bound notices with both Neptune slots and extra folded copies.
Offers equal those physical slots plus extra copies on the same notices.
They are diagnostic submissions, not unique hardware reports. Partial
coverage does not fill absent fields from a different batch. Peak by
offers uses the lowest ordinal on ties. A disputed index or invalid,
saturated or impossible counts cannot yield a qualified total.

adjacentImuV1 within the Deck IMU key summary counts consecutive
complete-axis keyed rows with matching raw SHA-256 in one member and
one prefix region. Line and byte offsets must both be consecutive.
Extra rows, bytes and represented offers exclude the first line of each
run. The longest run by physical rows has two endpoint locators. These
are physical archive observations, not queue adjacency, recoverable
space, rate or evidence of redundant device reads. The same report key
alone is insufficient; different age, clock or packing breaks a run.

With both --capture-volume and --neptune-status, legacySelectedImuV1
is separate from the ordinal analysis. Only on a reviewed legacy status
stream without admission markers, compare current Deck receipts to IMU
rows by writer, power, raw generation, capture tick, revision and sequence
through export start. No missing sequence is reconstructed. byRow counts
physical eligible status lines, byKey distinct report keys. matchedImuRows
counts matching physical IMU lines including rotation copies; matchedImuOffers
counts their represented offers including folds. Neither is a device report
rate. An axis conflict can still have a matching key. peakImuRowsV1 cites
one maximum by physical lines. No ordinal, same iteration, gate or loss
conclusion follows. Partial and over-limit results suppress the comparison.

With both --capture-volume and --neptune-status, deckStatusWindowV1
starts from the opposite side: unique qualified export-writer Deck periodic
status ordinals through export start, including identical copies only once.
Compare sampleTickMs to the inclusive extrema of t for connected neptune-hid
samples with a BUS tick from that writer through start across all generations.
The two endpoint locators identify the original lines. Group by period,
status receipt shape and detail marker link; do not add these counts to
sample rows, frame observations or detailAdmissionsV1.

For current-with-receipt and ordinal-only, selectedChecksV1 compares
sequence, capture tick, power generation, raw generation, revision and processor path.
Only validated same-writer periodic ordinal links qualify. The first pair for
each result carries byte locators and the differing field names, not raw
device identity. On this selected Deck path only, neptuneMotionSnapshot
copies neptuneRevision to source.captureEpoch; neptuneSubmissionRefusal
rejects disagreement before selection. Do not apply that equality to other
providers. same-fields does not establish a unique physical report or
upgrade the link to an exact BUS match.
An unreported processor path is not a match. Conflicting copies, inverted
clocks and other writers cannot supply this comparison.

selectedKeyContextV1 is independent of the ordinal link, including on
older unmarked detail streams. For each current receipt with no missing-BUS
claim, search all connected, same-writer, through-start samples with a valid
BUS tick and qualified controller_motion_key (processed, proven pair, finite
orientation, positive generations, explicit sequence). Compare all five
report fields including revision. present means only that this key occurred
somewhere, possibly in a different iteration. not-found is not a lost packet.
Identical rotations cannot multiply the status count. Never substitute a
nearby time or infer a processor outcome from this key.

A Deck periodic status N can also carry priorDeckFrameQuietV1=N-1.
In logEvidenceCoverageV1, packageString tests the matching Native binary
only. archiveState=reported validates the carrying row, not the preceding
admission. An eligible row without the optional field is absent, not proof
of a logged frame. Use the verified two-row join for attribution.
This is positive evidence only: the previous Deck BUS iteration reached
the unchanged common-frame log throttle at elapsed <1000 ms. It did not
skip a device read or prove Host delivery. Require the same writer and
both status ordinals; an other-route carrier needs a valid priorDeckExitV1.
priorDecisionsV1.frameQuietV1 partitions explicit claims by prior status
shape, with invalid ordinals and unqualified pairs kept separate. Absence
is unknown, including older builds and the final status before export.
Do not infer a throttle decision from a missing frame or a 50 ms detail gap.

A Deck periodic status at admission N can carry priorDetailDecisionV1:
[N-1, gate-off | window-closed | build]. This is the actual virtual gate
decision published after the preceding status, not a second read of the
gate and not the decision for N. The last decision can still be available
in the separate queue snapshot. No prior field is required at startup,
after a skipped publication, or on saturation. Never use physical adjacency.
priorDecisionsV1 requires the previous writer-bound status before assigning
a decision to Deck; the provider could have changed. A build precedes
construction and is not proof of queueing, file retention or delivery.
When the previous status and detail marker explicitly disagree on BUS
coordinates, selected report, processor, selection flags or BUS power, the
combined view withholds the progress association. Inspect the three linked
physical lines separately. Missing legacy fields or zero (unknown) BUS
power are not evidence of a contradiction or a positive match.
A closed time window and gate-off can coexist because the gate is checked
first. Marker presence does not override the separate BUS/key checks.

When capture rows are not inspected, missing, empty or incomplete,
a verified status stream can still supply neptuneStatusIntakeV1.priorDecisionsV1.
Its captureState distinguishes the cases. build-not-compared does not
claim a missing marker. Never use a partial capture to assert an append
conflict. A complete combined inspection emits only the existing projection
under deckStatusWindowV1. A disputed or partial status stream supplies neither.

Only a carried build decision can include priorDetailProgressV1:
[previous ordinal, queue return observed, append result or unobserved].
Both watermarks must match the exact previous ordinal to report their
respective events. They are sampled separately; a false queue flag or
unobserved append is not a failure. Accepted is not durability. A write
or flush error can coexist with retained bytes. In priorDecisionsV1,
progressV1 subdivides the same decisions, not additional admissions.
Do not merge an earlier observation with a later export queue snapshot.

For selected Deck reports the optional neptuneReceiptV1.detailFrameV1
array contains the detail sample t, BUS tick, frame-time window predicate
and elapsed frame-start milliseconds (null for no prior decision). A
negative delta is closed, and exactly 50 ms is open. The clock used for
elapsed time is not the report capture tick. selectedFrameV1 compares
the pair only after writer, admission ordinal, copy and clock checks.
closed-with-detail is contradictory. open-no-marker and closed-no-marker
do not prove a lost sample. The later virtual gate and enqueue outcome
are not captured by this array. Legacy rows do not supply this evidence.

Within selectedKeyContextV1, byCarrierV1 splits those same periodic
ordinals by status time versus the detail sample range, detail key presence,
and retained controller-family-imu key/axis state. Do not add these counts
to byState. The IMU lookup reuses the five-field key and the existing axis
comparison through export start. consistent-axes can be a single valid
axis row; it does not compare axes to a processor output. Only-after-start
is separate. A retained IMU key without a matching detail sample does not
establish loss: the carriers have independent cadence and retention.
First witnesses link original bytes; raw axes are not copied to the summary.
If the capture stream is reviewed but has no eligible Deck sample, the
outer state stays no-deck-sample. Independent selectedFrameV1 and
selectedKeyContextV1 observations remain available with no-detail-range
instead of an inferred sample interval. No IMU time can supply the
missing sample endpoints. A partial capture or disputed status index
still withholds these comparisons.

Only exact bus-match ordinals enter exactBusChecksV1. Its three counters
describe the same ordinals, not three sets to add. Check the periodic 50 ms
window against actual detail presence (closed-with-detail is contradictory),
the two BUS power observations against each other (zero is unknown), and
the detail observation flags against the unselected periodic branch.
A matching power value cannot clear a selection or window conflict. Neither
power is the device read generation. Each first example links both physical
rows. Missing markers, ordinal-only links and conflicting copies cannot prove
agreement. The check is absent when no BUS coordinates match.

An unmarked carrier has no marked eligible Deck sample through start.
no-marker instead means no detail row for this ordinal in a marked carrier.
ordinal-only is not an exact BUS match. For an explicit unselected BUS pair
the comparison also checks both sample t and busTick. Clock inversions,
conflicting copies, incompatible rows and malformed pairs are not matches.
No detail row is required by periodic cadence. Before the earliest sample
does not identify why earlier rows are absent. No group proves continuous
capture, a lost input, or a hardware failure. Incomplete or unqualified
status evidence or index overflow withholds totals.

gyroDetailAppendV1 = [ordinal, result] reports the highest periodic
detail ordinal with an observed drain outcome, not the last batch to
finish. Older concurrent drain completions cannot replace it. A drain
can win the race against publication of gyroLastDetailQueuedV1. Bound
the ordinal by gyroDetailDecisionV1 instead; equality requires build.
The observed result is accepted, no-path, stream-open-or-tail,
stream-not-ready, stream-write, stream-flush, append-threw or
not-attempted. The last case only identifies the row reached at a clear
boundary, not the unvisited suffix. Accepted is a stream return, not a
flush or durability guarantee. The process observation survives clear.
detailRetentionV1 checks at most three ordinals and keeps appendResult
independent from physical retention; even a flush failure need not
mean absence. gyroAdmissionQueueV1.detailAppendV1.row references
the periodic status and is never a substitute for the sample bytes.

When failure counters are present, a reported failure must be counted
in its stage. The exception is a clear skip while a detached batch is
active: the skip can be visible before retirement counts the suffix.
With unsaturated row totals an accepted append cannot coexist with
every row classified as failed. A retained matching sample after no-path,
stream-open-or-tail, stream-not-ready or not-attempted is append-conflict;
inspect both the bytes and the snapshot. Write, flush and throw outcomes
alone do not rule out retained bytes.

detailProgressV1 compares each available decision, queue-return and
append marker separately for the same writer and advancing operation
and snapshot clocks. previousOrdinal is the earlier export ordinal;
previousAdmission and admission are producer ordinals. Unchanged, advanced,
ordinal-regression and changed-outcome are not counts. An append may
advance without a new decision. A contradicted observation cannot replace
that stage's accepted baseline. Missing stages are not zero or failure.
Fast intake compares only the explicit previous ZIP, not a history scan.

With status inspection enabled, statusJoinV1 adds the retained periodic
row for that exact writer and ordinal only when the admission and queue
clocks are qualified. Sample t is taken before sampleTickMs in the same
iteration. A reversed clock is a discrepancy, not an estimated latency;
a tie is valid. Physical sample presence is reported independently.
For unselected Deck sampleBusJoinV1, a marked detail row also requires
a matching uniquely indexed status admission. Invalid, conflicting,
unverified or reused ordinals cannot establish same-reason, agreement
of BUS power or a closed-window discrepancy. Reuse checks cover connected
Deck sample BUS identities through start, including rotations. Identical
copies on one BUS identity do not add identities. Legacy unmarked samples
retain the original exact BUS comparison, not an inferred ordinal.

For an unselected Deck status, sampleBusJoinV1.detailDecisionJoinV1
compares the latest published virtual decision with the time predicate
on that exact status. Requires a qualified queue, unique through-start
BUS group, matching process lifetime, admission ordinal and raw status
digest. gate-off means the virtual gate short-circuited the time check;
the earlier periodic observation may legitimately be open or closed.
window-closed needs not-open, and build needs open for consistency.
A missing or malformed time observation does not become a positive check.

sampleCheck is separate from the original BUS sampleOutcome. A different
BUS identity with the same detail ordinal is a discrepancy, not a match;
otherDetails holds bounded evidence only. The queued flag and appendResult
appear only for that decision ordinal. Their absence is unknown. A
pre-write failure or closed gate with a matching detail row is a conflict,
but a failed flush does not rule out retained bytes. The joined record
is one observation already in the totals, not another sample or proof of
a settings request, write durability or device behavior.

The optional queue field `gyroLastGateOffOrdinalV1` is a process-local
ordinal, not a count of rejected writes. The existing one-second producer
samples the gyro domain switch just before it increments `gyroStatusDueV1`.
This can happen with sensor detail on but gyro logging off. Zero means no
such observation published by the snapshot, and missing means unknown.
Require the same writer and operation and an ordinal no larger than the
due counter. At the counter limit it no longer identifies a unique
admission. A later gate change may still allow an append; do not use the
observation to subtract gaps or claim a write failure.

When the queue clock and status index qualify, `gyroAdmissionQueueV1.lastGateOffV1`
locates the exact retained row or both adjacent ordinal witnesses.
Brackets entirely through export start, crossing start, and entirely
after start are separate. An ordinal outside the retained range does
not imply a leading or trailing gap. If no status rows exist, the
queue snapshot still carries the observation without a row match.
A retained row at this ordinal is not itself a conflict.

Joint replay also includes `gyroGateObservationV1` in eligible
`gyroAdmissionPairsV1` pairs. Both cuts must qualify and carry the field.
The two ZIP digests follow strictly increasing queue snapshot ticks, not
argument order. A watermark regression is reported separately from the
status-row overlap comparison. Equal ticks, conflicting status evidence
and a regressing due counter do not produce a gate comparison.

For joint v3 replay, two different operation-bound running Native markers
for the same reported PID and creation time in the first 16 inputs block
gyro admission pairs, queue deltas and capture I/O deltas for that writer.
`running-marker-conflict` cites two ZIPs in digest order. Unmarked ZIPs
cannot bridge that conflict. A missing marker alone is not a conflict,
and export-time disk digests do not substitute for running markers.
Single-archive snapshots remain available.
The standalone two-ZIP byte delta also checks operation-bound running
markers before reading the selected log lanes, including rotation recovery
and source-open comparisons. A direct conflict rejects the pair. Missing
or unqualified markers leave `runningMarkerComparisonV1.state` unverified:
byte comparisons remain possible but do not establish a common build.
SD controller replay is streaming. From the first accepted conflicting
marker onward, `inputCaptureBacklog.captureMarkerConflictV1` identifies
the two reported markers and their export ordinals in replay order.
Queue and I/O deltas are withheld and domain activity uses isolated
snapshots only. An unmarked export cannot clear a conflict. Rejected
exports do not advance this history. Earlier emitted reports are not
revised; use joint replay for a whole-batch check.

`gyroGateObservationV1` compares the last off ordinal across advancing
same-writer queue snapshots. `unchanged` does not prove a constant gate.
`previously-counted` means the newly seen ordinal was already within the
older due count; the two atomics are not sampled together. Only
`higher-than-previous-due` places the ordinal above that count, not at
a known wall-clock time. The marker is not a count: no difference in
off ordinals represents a number of suppressed writes. Missing or
regressing observations do not replace a valid marker baseline. Quick
intake compares only the two explicitly selected ZIPs.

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
- `frameReadCoverageV1.unmatchedReadV1` subdivides noObservedFrame only
  after a complete frame scan. earlierOnly means a retained exact BUS
  key was observed strictly before the selecting status, never within its
  window. Otherwise compare its attempt number to the numerical limits
  of retained eligible frames in the same writer, power and topology:
  belowRange, insideRange, aboveRange or noSameGeneration. These are not
  time bounds. Sparse frames can straddle an attempt without recording it.
  Do not infer missing delivery or substitute a nearby frame.
  The optional nested frameQuietV1 is a subset, not additional reads. It
  requires an explicit priorDeckFrameQuietV1 on the next verified admission
  through export start, including a qualified Deck exit. Both physical
  status locators are provided for the first example in each bucket.
  Conflicting or incomplete admission windows and windows over 8192
  distinct through-start ordinals withhold the subset. No subset on an
  old export means unknown, not zero throttles. A matching retained frame
  is never reclassified as absent by this diagnostic.
- `frameReadCoverageV1.sameReadCaptureV1` intersects a unique status BUS
  read with one eligible frame reporting the same IMU key, then checks
  capture axes for that exact writer and key against the **status** tick.
  It excludes repeated reads, multiple frames, failed or misplaced frames,
  incompatible clocks and partial capture or frame coverage. First examples
  include raw locators, not axis payloads. Equal counts of status and frame
  matches alone do not establish this intersection or physical delivery.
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
