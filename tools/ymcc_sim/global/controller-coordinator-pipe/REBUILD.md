# 可再生的 controller coordinator prerequisite 工序

Terminal29 的正式角色记录分别绑定 `buildReceipt`（原 `NATIVE-PREPARATION.json`，与观察器的准备回执一致）和 `compileReceipt`（原 `native/COMPILE-ONLY.json`）。同一角色的准备回执内嵌编译结果须与后者完全一致；`compilerLedger` 同时匹配准备回执、源码清单与实际编译脚本。单角色准备回执及批量暂存回执均只提供编译证据，仍须分别满足真实原观察、当前源码和原时限才可注册。

`deriveTerminal29QualifiedRole` 从上述两份编译原件和同一捕获的观察回执生成单角色记录，并调用正式入口共用的资格校验。管道直接读取观察器的 `rawReport`，生命周期反例从 `qualificationSteps` 取得对应模式和原始结果。该函数只返回记录，不写 profile 或授予执行上下文；发布完整 profile 前仍须核收同源八角色及完整编译闭包。

`stageTerminal29QualifiedProfile` 在已授权构建根下的独占目录生成八份角色记录，要求同一份 Managed 编译产物，并对所有角色执行正式入口的完整校验。`profile-candidate.json` 仅用于验收；全部通过后才出现 `profile-verified.json`。暂存不会改仓库的 `EXTERNAL` 声明，也不会登记执行上下文。

## 从已捕获的 G 盘源码续编托管夹具

### 五角色统一准备

当前版完整验收需要重建整批时，先取得同一份当前 Managed29 `PREPARATION.json`，再用 `r3-terminal22-native-prepare.mjs --role lifecycle-batch --native-optimization O2 --runtime-reuse-policy owned-lifecycle-child-v1`，配原 `--preparation`、已核验 `--toolchain-manifest` 和构建根下新的短路径 `--out`。现有入口分两波准备五个角色，共用一次编译批次的前后完整源码校验；工具链声明在每波重新校验。批次结果失败就保留 `NATIVE-BATCH.json` 及原角色回执，不混用旧正例来补齐。批次准备不执行手柄场景，原正式入口另行验收。

原 `r3-terminal22-prepare.mjs --stage capture` 可先固定源码。若同一主线仍与捕获一致，使用同一 `--workspace`、原合同和原 `PREPARATION.json` 的 SHA256，改用 `--stage resume-managed --capture-sha256 SHA256`。续编只从 `Testing/YMCC/Workspace` 下的原归属目录接续；不复制源码，不重写原准备回执，不重试同一归属下已有的编译。旧来源、失败捕获、身份漂移、目录重定向或已存在的编译输出均拒绝。

续编先只读验证捕获；身份不合格时由外层守卫收集拒绝日志，不创建 `managed-resume`。只有捕获通过读回且原归属仍可用时才占用续编目录；此后的失败仍写入本次续编回执。

续编输出为原 `Build/Validation/CurrentCoordinatorTerminal22/managed-resume/PREPARATION.json`，可直接传给原 `r3-terminal22-native-prepare.mjs --preparation`。它只证明托管构建，原 Native 角色、正负资格、公开入口和实机不自动通过。

只需回收固定历史来源时，可显式选 `--stage resume-frozen-managed`。仍须原捕获完整通过、原回执 SHA256、同一 G 盘独占根、原源码和工具校验、原 managed 构建；允许主线在捕获后改变。回执标记 `frozenSourceOnly: true`，不提供当前主线验收。两个续编阶段占用同一个 `managed-resume`，不会在同一捕获上重复构建；默认和 `resume-managed` 的当前来源门不变。

Terminal29 的严格当前 Native 生命周期准备在编译前后用 `parallel-primary-and-copy`：首遍主线与副本核验并行，均结束后完整重读主线。两次全量核验、漂移拒绝、工具和输出边界不变。原 Native 准备回执的 `open-compile-authority`、`finish-compile-authority` 分列可用于比较成本。Managed、历史冻结及旧合同仍串行；不新增默认用例或发布门。

严格当前 Terminal29 可以在原 `--toolchain-manifest` 的顶层显式声明 `offlineX64: { vcRoot, sdkRoot, sdkVersion }`。两个目录必须是工作区内的绝对真实路径；`vcRoot` 直接包含 `bin/Hostx64/x64`、`include`、`lib/x64`，`sdkRoot` 包含按版本分组的 `Include`、`Lib`。原 `files` / `tools` 路径和 SHA-256 校验仍适用：清单须包含实际用到的外部头文件、所选工具和库，以及 `cmd.exe`、同目录的 `where.exe` 与 `chcp.com`。此模式不继承 `PATH`、`INCLUDE` 或 `LIB` 的查找目录，`cl.exe` / `link.exe` 仍必须与明确的工具钉扎匹配。不声明 `offlineX64` 时继续走原已安装工具链。

多人写入主线时，先与写入方约定稳定窗口，范围包括捕获清单内的源码和实际编译工具。窗口要覆盖 `capture`、`resume-managed`、单个 Native `positive` 的收尾身份检查，而不只是复制阶段；不要求全体任务停止只读工作。各步仍使用既有 Job 守卫、明确上限和清理预留。捕获根据 `capture copy-progress` 与阶段回执评估预算；同一身份的成功产物可接续使用，不重跑已通过阶段。

先检查 `PREPARATION.json`、快照清单及守卫回执，再启动下一阶段。任一步超时或漂移就停止派发，保留差异和原回执；不把 `CREATING` 或仅副本一致视为成功，不把 `resume-frozen-managed` 结果改称当前来源。单个正例仅用于确认编译工序与身份闭合，五角色正式准入仍需现行完整声明和原选组，不能拼接不同批次回执。

本文件描述可复用代码接口。本批固定源、D 编译目录和 SHA 只存在于各批生成的 JSON/账本；它们不是下批测试代码的永久依赖。无需安装版、掌机或外部节点。使用选定完整固定源码及其已验证的 input bindings，在新的 owned 目录重建。

```powershell
# 均替换为下一批实际绝对路径；runRoot 必须不存在，且不能与 repoRoot 重叠。
$repoRoot = '<选定完整固定源码根>'
$runRoot = '<新的 owned 输出根>'
$bindings = '<对应已验证 input-bindings.json>'
$review = '<本次隔离审查 JSON>'
$refresh = '<已整合工具根>/tools/ymcc_sim/global/controller-coordinator-pipe/refresh-prerequisites.mjs'
node $refresh --stage prepare --repo-root $repoRoot --out-root $runRoot --input-bindings $bindings
# 可在 prepare 额外传 --previous-source-manifest <上一实际编译 source-manifest.json> 生成差异。
# 审阅选定源码 AGENTS、HC-UPGRADE-REGRESSION、原 fixture 和差异后，生成 review。
node $refresh --stage build --repo-root $repoRoot --out-root $runRoot --input-bindings $bindings --safety-review $review
node $refresh --stage bind --repo-root $repoRoot --out-root $runRoot --input-bindings $bindings --safety-review $review
node $refresh --stage verify --repo-root $repoRoot --out-root $runRoot --input-bindings $bindings --safety-review $review
```

prepare 按既有 capture manifest 的明确成员列表校验选定 repoRoot 并复制，不重新建立全库清单。它生成本批 root/profile 声明、选定源码和工具 SHA、PREPARE.json、SOURCE-DELTA.json，不执行编译或子夹具。输入 binding 必须证明 captureComplete、snapshotIntegrityVerified、creationStatus=PASS，manifest 和 native/main.cpp 的身份必须相符。源码成员未知、重定向或与绑定不同即拒绝。

PREPARE.json.reviewRequired 给出 review 必须匹配的 sourceRoot、bindingSha256、nativeBuilderSha256、managedBuilderSha256。review 还必须有 status=REVIEWED_BEFORE_EXECUTION、isolated=true、realSdkLoaded=false、hardwareIo=false、normalProductMainExecuted=false、osSleep=false，并匹配该批数据。这些是先读原夹具并证明边界后的审查事实；prepare 本身不授予执行。实际设备/SDK/SetupAPI/PnP/安装/已有 Host 或 Steam/真实系统睡眠一律不在本接口执行范围。无法证明原 fixture 隔离时保留具体阻塞，不试运行。

build 调用原 r3-managed-builder.mjs 与原 tools/input_coordinator_lifecycle_selftest.mjs，不创建控制器模型。选定 repoRoot 经 prepare 捕获为本批 overlay/repo，原构建器仍从该捕获副本的模块位置选取全部原源码；未修改原 native builder 或 B46 产品/fixture。托管构建根从本批声明读取。TEMP/TMP、dotnet CLI home、NuGet 路径限制在 owned 输出。

原构建顺序为 positive（原 --suite all）、cancellation、psOwnership、psBinding、admission、inheritance、switch-return、switch-owner。正例的原 12 native modes 后运行 full-pipe；三个 pipe negative 复用同一新 SDK-free managed DLL。四个 lifecycle mutations 继续各自的原模式。build 的“原工序执行完”不等于原 negative/public 合同通过。

bind 调用原 bind-r3-fixtures.mjs，并对原 --suite all 收据生成保留 source path/SHA/原第12索引的 full-pipe 精确投影；原完整 RESULT.json 不改。新 manifest 同时绑定该投影、原完整收据、新 EXE、actual source snapshots、generated inputs、compiler /showIncludes 及链接输入。新 pin 只指向本批新构件。没有更改旧二进制 expected SHA 或重签旧收据。

verify 仍依次执行原 positive、cancellation、psOwnership、psBinding、lifecycle 叶入口；失败原样保留。没有调用公共 registry/frontdoor/audit，这些由父端最终整合后负责。原完整 fixture 的新组数不能直接替换旧断言合同；原负例新添失败不能自动列入允许集合。

| 工序 | 原预算 |
|---|---:|
| 单次 managed 编译工具命令 | 60000 ms |
| native 原编译 | 300000 ms |
| native builder 各 native mode / full-pipe | 45000 / 90000 ms |
| pipe 原叶入口外层 / 其实际进程 | 120000 / 60000 ms |
| lifecycle 原叶入口外层 / 各实际进程 | 90000 / 45000 ms |
| inspection / hard cap | 10000 / 30000 ms |
| 每 case 输入限额 | 640 |

核验材料保留 refresh-process-ledger.json、原 stdout/stderr、source-manifest.json、RESULT.json、evaluated-inputs.txt、runtimeArtifacts、actual compiler include/link/tool ledger、managed receipt 的实际 loadedAssemblies 与输出 SHA。编译工具声明/编译观测/实际托管加载分别记账，不把声明当成已加载，也不把全 TU 编译当成全部分支执行。

原未知源与安全前置拒绝、原 case 顺序、断言、negative 与预算保持。若下一批真实源码变化导致原语义失败，交付 failure；不修产品或自动放宽门。本批接口已用实际固定绑定成功 prepare 至另一新 owned 根，并验证未知源、缺隔离审查、输入输出重叠和外部 artifact 均拒绝；未重复整套编译来制造第二套 PASS。
