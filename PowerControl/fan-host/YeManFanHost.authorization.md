candidateOnly: true
releaseApproved: false
installed: false
sourceBatch: candidate-fan-thermal-20261227
sourceSnapshotManifestSha256: 9ed6886de3b5422244f5a1ed31b34cf61d279674883d802637253a64ae9d3dad

# YeManFanHost 正式授权记录

```text
authorizationScope: YeManCC-mainline-fan-api
hardwareWriteAuthorizationGranted: true
hardwareWritesAuthorized: true
allMappedFanRoutesAuthorized: true
authorizationMode: production-gated
approvedHostExeSha256: AE22A21E83F3199D36BFF67CFDC1656A866F31E219B039A8EBB70C30C2453526
approvedHostDllSha256: 973058BEEB5C05BBFC2D593FFBB9A2F68E4769BA08F5EEFE295BADEE3B8DBF65
approvedHcSha256: 08A386607A0E5E72C5FCAA98D3A6C0B3B256EB0FCA7D6547F6F124C1F1F33583
baselineId: YMCC-DEVICECORE-20261018-v1
previousBaseline: FAN-V6-mainline
implementationState: hc-candidate-0.32.4.0-fan-host-cp07-acceptance-binding-ui-free-single-owner-recovery
rebaselineBasis: 2026-09-23 FAN-204 s31 addendum ruling - /api/resume accept separated from the background rebuild (resumeAccepted/resumePhase/generation/retryAfterMs, bounded 15 s state observation, no permanent 409, no second lifecycle owner) + snapshot truth for callers (resumePhase/retryAfterMs/controlAccepting/lastControlWriteEvidence) + sandbox-only slow-rebuild injection for the 10.2 s real-machine window + P-3 read-only HC controller loop-stop evidence; supersedes the prior basis (per-channel receipts + CPU/log reduction + T0 bounded host exit), which remains in force
rebaselineScope: MAINLINE (FanHost source + payload + export refreshed as one generation)
fan926Rebaseline: 2026-09-26 operator FAN-926 ruling - CP-07 (parent-exit acceptance binds the accepting host instance and the real recovery cycle BEFORE the acknowledgement; the worker and the terminal state use that same responsibility) + P2 (UI-independent single-owner recovery: exactly one same-process attempt gated on the formal HC lifecycle receipt, then at most one controlled Host replacement whose predecessor-exit proof is the OS lifetime mutex, inheriting the same recovery cycle and remaining budget, restoring the original control intent). Re-frozen from the W3 final post-image native/main.cpp 08EE6E52...; the HC runtime closure is reused byte-for-byte.
fan926Repin: 2026-09-26 FAN-926R tools/rebaseline-fan-host-payload.ps1 - Fan Host payload rebaselined from the current approved FanLab/real-host source build; approvedHostDllSha256/approvedHostExeSha256 recomputed from the actual built artifacts and approvedHcSha256 recomputed from the frozen HC closure (HC reused byte-for-byte); payload manifest regenerated after this authorization update and the manifests pins in native/main.cpp and tools/verify-r5v9-fan-host-payload.ps1 re-anchored to the recomputed manifest
fan936R1Repin: 2026-10-02 FAN-936-R1 MSI targeted-fix re-pin via tools/rebaseline-fan-host-payload.ps1 - the HC runtime closure HandheldCompanion.dll was REPLACED (e8f0fbdb... superseded by the FAN-936-R1 candidate), NOT reused byte-for-byte, so approvedHcSha256 now equals the staged runtime DLL; approvedHostDllSha256/approvedHostExeSha256 recomputed from the rebuilt Host and the Host ExpectedHcSha256 pin (FanLab/real-host/Program.cs), the native/main.cpp HC pin and the tools/verify-r5v9-fan-host-payload.ps1 HC marker were re-anchored to the same identity; payload manifest regenerated after this authorization update and the manifest pins re-anchored to the recomputed manifest
fan936R1FirmwareKnownRepin: 2026-10-02 FAN-936-R1 section 5.2 follow-up re-pin via tools/rebaseline-fan-host-payload.ps1 - the HC runtime closure HandheldCompanion.dll was REBUILT and REPLACED again (96158883... superseded by 5b39e42f...) so the CLI read-only sample and the release result no longer render an UNOBSERVED firmware as a measured 0x0000 (MsiFanStateSnapshot/MsiFanReleaseResult gain FirmwareKnown; Firmware is "unknown" until Open() reads the controller version), NOT reused byte-for-byte, so approvedHcSha256 now equals the staged runtime DLL; approvedHostDllSha256/approvedHostExeSha256 recomputed from the rebuilt Host and the Host ExpectedHcSha256 pin (FanLab/real-host/Program.cs), the native/main.cpp HC pin and the tools/verify-r5v9-fan-host-payload.ps1 HC marker were re-anchored to the same identity; payload manifest regenerated after this authorization update and the manifest pins re-anchored to the recomputed manifest
fan936R2MsiCloseShiftReadonlyRepin: 2026-10-02 FAN-936-R2 targeted-fix re-pin via tools/rebaseline-fan-host-payload.ps1 - the HC runtime closure HandheldCompanion.dll was REBUILT and REPLACED again (5b39e42f... superseded by 58aebb01...) so the MSI family carries the R2 fixes: Close settles the release on the LATEST release operation token with a tri-state ok/failed/unknown result instead of letting a late success mask a newer failure; the fan handover takes the narrow release route and no longer rewrites the MSI scenario (the Set_Data(210) shift side effect is zero-write on shift); and the read-only CLI sample reports success only when the CoreReadsEffective completeness criterion holds (a sample that could not actually read the controller is no longer reported as measured); the default 32-byte request boundary is restored (the byte[33] widening was withdrawn); NOT reused byte-for-byte, so approvedHcSha256 now equals the staged runtime DLL; approvedHostDllSha256/approvedHostExeSha256 recomputed from the rebuilt Host and the Host ExpectedHcSha256 pin (FanLab/real-host/Program.cs), the native/main.cpp HC pin and the tools/verify-r5v9-fan-host-payload.ps1 HC marker were re-anchored to the same identity; payload manifest regenerated after this authorization update and the manifest pins re-anchored to the recomputed manifest
fan936R3MsiCloseReleaseSettlementRepin: 2026-10-02 FAN-936-R3 MSI Close settlement targeted-fix re-pin via tools/rebaseline-fan-host-payload.ps1 - the HC runtime closure HandheldCompanion.dll is REUSED byte-for-byte (still 58aebb01..., no HC recompile this round); the Host MSI Close settlement now distinguishes a release that was never attempted from a release boundary that was entered without a current receipt: when the MSI route carried a write responsibility and Close actually entered the HC handback boundary (the device LastMsiFanRelease reference changed) but the structured release receipt is missing, stale or bound to a different operation token, the settlement is recorded as unknown and the prior verified/proven evidence is cleared with UnknownState/RecoveryReadbackRequired set, instead of letting the last success stand; when Close did not enter the handback boundary the prior not-attempted normal-close semantics are preserved so a no-write normal exit is not turned into a fault; if the handback throws, the old proven evidence is cleared and HcCloseCleanupPending plus the existing bounded retry/recovery responsibility are retained, while a valid current bound ok receipt followed by a later handle/Manager cleanup failure still keeps this round release proven and only marks cleanup pending; the engine CloseHcSessionForLifecycle catch path mirrors the backend settlement so backend and engine stay same-source; approvedHostDllSha256/approvedHostExeSha256 recomputed from the rebuilt Host and the Host ExpectedHcSha256 pin (FanLab/real-host/Program.cs); the native/main.cpp manifest pins and the tools/verify-r5v9-fan-host-payload.ps1 manifest/dll/hc markers were re-anchored; payload manifest regenerated after this authorization update and the manifest pins re-anchored to the recomputed manifest
fan936R4MsiWireContractRepin: 2026-10-02 FAN-936-R4 MSI fan-table wire contract targeted-fix re-pin via tools/rebaseline-fan-host-payload.ps1 - the HC runtime closure HandheldCompanion.dll was REBUILT and REPLACED (58aebb01... superseded by 5f3eea17...) so the MSI family accepts the REAL 31-byte fan-table payload form returned by the EC after the single status/flag byte is stripped: the R2/R3 candidate wrongly required Data.Length >= 32 before any write, but the actual fan data is 31 bytes (the written packet is 32 bytes total with a 1-byte block index), so on a real 258V every write was refused as read truncated 31/32 and the enable never took effect; the fix keeps the unknown-tail protection (only payload bytes 1..6 - the six duty values - are rewritten, and payload[0], payload[7], payload[8..30] are carried through byte-for-byte) while a genuinely short read (under 31), a flag failure, or a read-back mismatch is still treated as a failure instead of a reported success; the CTW short-table zero-fill and its continue-after-failure behavior are NOT adopted; NOT reused byte-for-byte, so approvedHcSha256 now equals the staged runtime DLL; approvedHostDllSha256/approvedHostExeSha256 recomputed from the rebuilt Host and the Host ExpectedHcSha256 pin (FanLab/real-host/Program.cs), the native/main.cpp HC pin and the tools/verify-r5v9-fan-host-payload.ps1 HC marker were re-anchored to the same identity; payload manifest regenerated after this authorization update and the manifest pins re-anchored to the recomputed manifest
hcSlim01R3AsusFanBackendRepin: 2026-10-06 HC-SLIM-01 R3 ASUS fan extraction re-pin via tools/rebaseline-fan-host-payload.ps1 - the HC runtime closure HandheldCompanion.dll is REUSED byte-for-byte (no HC recompile this round); the ASUS fan curve/transport/receipt leaf component is extracted into FanLab/fan-backend (YeManFanBackend.dll) and the Host (FanLab/real-host) now carries an explicit project reference to it, so the authenticated payload gains YeManFanBackend.dll as a ninth file; approvedHostDllSha256/approvedHostExeSha256 recomputed from the rebuilt Host and the native/main.cpp manifest pins and the tools/verify-r5v9-fan-host-payload.ps1 manifest/dll markers were re-anchored to the recomputed manifest; the two loose Resources/xinput1_x64.dll and Resources/xinput1_x86.dll wrappers are excluded from the HC delivery tree by tools/package-release.ps1 (the shared HC runtime closure itself is unchanged)
```

本记录仅由正式 Host 启动参数引用。Host 仍要求独立的
`--allow-hardware-writes`，以及与本次随机 loopback 会话令牌一致的确认值；
主程序任一 Gate 关闭时不会启动 Host。未被 HC 风扇矩阵识别的设备、载荷哈希
或安装 ACL 失败、身份 Gate 失败、lease 失效或 OEM restore 失败均保持
fail-closed，不执行风扇写入。

gateBBasis: 202 / R-201-REPAIR GATE B development-mainline write-back and target-tree rebuild (2026-09-22); run-id=202-GATEB-20260922-091500; script sha256=b83a8e254c02487c8a2a5b7c731360de511ce9228498d2f49c771d2a5258c750
gateBScope: DEVELOPMENT MAINLINE ONLY (in-tree FanHost/payload/HC updated per the 2026-09-22 supplementary ruling; installed directory NOT replaced; no release published; no frozen archive rewritten)

capabilityRepair20261019: User-directed HC slimming repair; real ManagerFactory audio failure reproduced and ABI owners restored; HC initialization diagnostics and heartbeat gate/diagnostic timing compiled from the recorded 28-file Host source snapshot. Native/frontend executable build lineage is inherited. No new firmware protocol or hardware-write authorization is introduced. Software simulation is separate from handheld EC/physical RPM acceptance.

fanColdWakePreparedCandidate: candidate-coldwake-20261023; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-stop-cancellation-20261024; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-canonical-lhm-20261024; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-x2minipro-20261102-r2; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-onex-family-20261102-r1; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-source-entry-20261102-r1; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-source-entry-20261102-r2; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-profile-protocol-20261102-r1; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-source-recovery-20261103-r1; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-source-recovery-20261103-r2; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-ec-protocol-20261103-r1; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-onex-receipt-20261104; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-onex-input-lighting-20261104; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-onex-superx-uma-20261104; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-onex-wmi-cleanup-20261104; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-onex-lighting-speed-20261104; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-onex-op3-current-test-20261105; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-onex-apex-lighting-test-20261105; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-onex-fixed-speed-test-20261105; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-aya-release-accounting-20261107; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-onex-close-return-20261109; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-public-lifecycle-storm-20261109; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-aok-family-journal-20261109; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-fan-shared-sleep-20261114; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-fan-retirement-20261117; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-fan-parent-finalize-20261117; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-fan-win5-resume-20261118; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-fan-win5-resume-settlement-20261118; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-onex-f1-fan-aliases-20261124; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-fan-public-wake-r35-20261125; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-gpd-winmax3-20261127; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-win5-lease-20261202; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-win5-tierguard-20261215; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-gpd-mini-20261215; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-fan-exit-20261217; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-steamdeck-fan-20261217; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-deck-rpm-20261217; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-legion-go-20261219; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-onex-max-20261223; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-onex-hold-20261223; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-op3-hold-20261223; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-op3-gate-20261224; fan-only initialization and authenticated on-demand handshake; staged-not-promoted

fanColdWakePreparedCandidate: candidate-fan-thermal-20261227; fan-only initialization and authenticated on-demand handshake; staged-not-promoted
