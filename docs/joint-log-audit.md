# Joint offline log audit

Use PowerShell 7 and Python, with at least two original ZIPs. The one-command entry point holds the input order fixed for the entire run. Choose a new output directory; it does not modify the ZIPs or run the product.

Archive mode checks that each ZIP directory can be read before creating output. This does not verify member bytes; the audit still checks member reads. Re-export or resend any ZIP rejected at this step.

Full AI JSONL output keeps root `uu-native-1.slog` through `uu-native-4.slog` with the native SLOG signature as member metadata only, including occurrence, byte length and SHA-256. The original ZIP retains the bytes. `--include-uu-slog-payload` explicitly enables opaque byte output in full mode; neither mode decodes or authenticates SLOG content.

For Fan Host runtime logs, a `hc-operation.return` with `details.operation=heartbeat-session-verify` can legitimately have no `hc-operation.begin`. New Host builds omit routine heartbeat starts from the production detailed sink while retaining terminal success, failure and late returns and the separate timeout path. When a terminal failure is wrapped by reflection, the heartbeat return records the underlying error. This is a local session verification receipt, not proof of a renewed lease, hardware ownership, or caller-to-return duration.

For `host.runtime-sample`, exact successful `heartbeat-session-verify` returns and five always-on FanHost power receipts, integer `runtimeEnvelopeDefaultsV1=1` with outer schemas 2 and 1 denotes 17 omitted envelope fields whose original value is `not-observed`. The power receipts are `oem.power-boundary`, `power.remote-resource-settlement`, `power.suspend-preclose-release-decision`, and `power.resume-placeholder-lease-created` / `power.resume-placeholder-lease-revoked`. The AI reader exposes the reconstructed fields separately and rejects explicit inline conflicts. Details, context, cadence and fault-ledger admission are unchanged.

For `sleep-device-tree-sample`, integer `idleDetailsV1=1`, `factEvent=device-change`, and no inline `details` encode the exact seven idle values in the export guide. The reader projects those values separately; the lane audit classifies valid compact rows as detail-only and still checks explicit inline evidence in conflicting rows. No change to cadence, log gating, arrival/removal, or standby and retry decisions.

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

Include `virtual-gamepad.log` and `virtual-gamepad-samples.log` to distinguish periodic samples, explicit failures, and known transitions. An explicit Boolean `ok:false` or `success:false` takes priority over a periodic event name. `virtualSampleWrongLaneV1` flags known wrong-lane rows and includes verifiable examples. An empty finding list only covers classifiable rows in the measured bytes; it cannot certify the entire export or compensate for a missing member.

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
- A high-frequency row with `neptuneCopiesV1` represents 2–16 consecutive
  identical pending diagnostics, including the stored row. Omission means one.
  Queue, eviction and retained-row counts describe physical slots/rows. For
  validated export-writer rows add each member's optional `additionalCopies`
  to `rows` in `reports.adjacentCaptureBytesV1.members` for represented offers.
  Do not multiply matched report keys or infer the device's sample rate.
  In a drop notice, `dropped` counts evicted slots; `neptuneExtraCopiesDroppedV1`
  counts only the additional copies in those slots (capped at 2^53−1).
  The same field in the queue snapshot covers pending evictions since the last
  drain/reset. Never sum snapshots and notices or treat legacy absence as zero.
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
missing `buffer` or `separator` is unknown, not a zero count. Use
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
