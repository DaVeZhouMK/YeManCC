# Offline key-feedback log audit

Begin with the original ZIPs in a fixed order. Run from the repository root in PowerShell. Set `out` to a new evidence directory; keep the original ZIPs unchanged. Use two or more inputs.

```powershell
$zips = @('G:/path/to/first.zip', 'G:/path/to/second.zip')
$out = 'G:/path/to/new-evidence-directory'
New-Item -ItemType Directory -Path $out -ErrorAction Stop | Out-Null
$report = Join-Path $out 'comparison.json'
$verification = Join-Path $out 'verifier.json'
$rest = $zips[1..($zips.Count - 1)]

python -B tools/ai_log_reader.py $zips[0] --compare-key-feedback @rest |
    Set-Content -LiteralPath $report -Encoding utf8
if ($LASTEXITCODE -notin @(0, 3)) { throw "Comparison failed: $LASTEXITCODE" }

python -B tools/ai_log_reader.py $zips[0] --compare-key-feedback @rest --verify-key-feedback-comparison $report |
    Set-Content -LiteralPath $verification -Encoding utf8
if ($LASTEXITCODE -notin @(0, 3)) { throw "Verification failed: $LASTEXITCODE" }
(Get-Content -LiteralPath $verification -Raw -Encoding utf8 | ConvertFrom-Json).state
```

`comparison.json` records `inputs[].path` in supplied order. Use the same ordered ZIPs on replay. `verifier.json` is the recomputed assessment. A verifier exit of `3` can mean `verified-incomplete` or a rejected comparison; inspect `state`. Treat `verified-incomplete` findings as evidence about the rows actually retained and inspected, not as exhaustive. A rejected comparison does not supply the verified diagnosis below. `verified` means the comparison reproduced; it does not certify source authenticity, playback, or a reported symptom.

## Reading the v14 verifier result

| Question | Read | Boundary |
| --- | --- | --- |
| Did the logs retain a failure receipt from the export process? | `verifiedKeyFeedbackDiagnosticCoverageV1.inputs[].byKind` | `asset-read` and `output` are separate. Read each state with `searchCoverage`. Other writers, unresolved writer identity, and duplicate ZIPs are not attributable to the selected export writer. |
| Which cue and reason can be checked? | `exportWriterAssetContextV1.assetNameIndexV1`, `exportWriterOutputContextV1` | Missing reasons and index overflow are reported separately. Shared-stream failures do not identify a cue. Read member name, same-name occurrence (zero-based), line (one-based), and member-relative byte offset, length, and SHA-256 together. |
| Did both failure types name the same cue? | `namedAssetFailureCooccurrenceV1` | `not-comparable` identifies the missing evidence; `no-match-in-indexed-names` is limited to indexed names. `same-name-witnessed` provides independent receipts, not a shared request, chronology, or causal link. |
| Are copies repeated across inputs? | `exportWriterListedMemberOverlapV1`, `exportWriterLfPrefixOverlapV1` | Whole-member grouping uses exact bytes and exact writer PID and creation time. Prefix edges are separate, non-additive evidence. Neither is a count of distinct playback attempts or failures. |
| Can the time be interpreted? | `exportWriterTimingV1`, `exportWriterLocalWallTimeV1` | Monotonic observation ticks use export start as the reference. Local wall time has no timezone or monotonic guarantee. Neither aligns a receipt to a symptom without separate evidence. |

Supply the verifier JSON to the diagnostic consumer, with comparison JSON retained for replay. Do not infer audibility or output health from missing failure receipts. Do not add per-input copies across ZIPs when member overlap is present.

To run the same replay alongside the lane decision summary checks, add `--key-feedback-comparison $report` to `tools/verify_log_decision_summary.py` and pass the original ZIPs as repeated `--zip` arguments in comparison order. This is opt-in even with `--verify-all-evidence`. Read `keyFeedbackComparisonVerification.state` separately from the top-level lane verification `state`. With the option enabled, exit `0` requires both states to be `verified`. Exit `1` can still carry useful verified partial evidence under `verified-incomplete`; a rejected comparison does not carry verified diagnostics. The nested object is a fresh replay, not a check of a previously saved verifier JSON.
