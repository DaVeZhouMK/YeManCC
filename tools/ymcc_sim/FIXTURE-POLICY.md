# YMCC 测试夹具执行与新增规范

本规范来自 2026-10-23 用户要求，适用于现有夹具维护及后续 AI 协作。当前旧扩建与自动整轮重跑已暂停。产品修复、测试扩建、导出分别按用户明确任务执行。时间预算按 2026-11-19 用户重申的“耗时、覆盖及协作”执行；该条优先于本文及历史任务记录中要求逐次确认追加时间、仅能使用原余量的旧要求。

## 本机运行目录与容量

用 `Testing/YMCC/Run.ps1 -StorageStatus` 查看 capacity.smallRuns。每种入口分别显示条目和字节上限、条目余额及启动受阻原因。独立写入另预留锁文件。实际启动时重新核验。轻量计划仅限无额外参数、不要求留证、无 BugPlan、未指定重跑或全验的 `-Optimized -Mode plan`，上限 128 项及 64 MiB。计划没有执行测试。常规执行与全验保留原额度。

独立运行 sleep_steam_only_selftest.py 默认使用 native-scratch 额度。临时构建在下一次 reset 时回收前一个 case 目录，最后由父进程核验和回收本轮目录。显式 --output 使用 standalone-output 额度，保留模拟数据。两种模式均先申请写锁和检查额度。

共用 withCalibrationRun 的独立临时构建使用 native-scratch 额度，最多 2048 项、512 MiB。结束时核对目录身份并回收本轮文件。独立调用 withHwinfoFixtureOutput 写入显式路径时，普通输出使用 standalone-output 额度，最多 4096 项、2 GiB。HUD 主机及附加载体使用 hud-module 额度，最多 8 项、24 MiB。单份模块上限 16 MiB，单份报告上限 1 MiB。共享写锁、目录核对和收尾检查保留。

小型监控原生测试使用 monitor-native 额度，限 128 项和 128 MiB。适用游戏生命周期、连续性原生模式、帧率上限发布、1% Low 证明及快照时间边界的独立临时运行。会话清理、日志容量、进程筛选和快照封装的定向原生测试也使用这一额度。从已核验的唤醒 CPP 或固定恢复包单独运行睡眠恢复 API、身份兼容检查时，临时构建也使用 monitor-native 的 128 项和 128 MiB 额度。完整唤醒链仍使用原预算。缓存、GPU 数据、回调及快照日志回放默认在内存导入模型。浏览器使用单独预算。帧率上限浏览器加 `--native-current` 可使用当轮编译产生的 10 组输入，回放固定历史输入可设 `YMCC_SIM_RECOVERY_ONLY=1`。

Run.ps1 -SnapshotSources 按单个目录和一个 16 MiB 以内的 ZIP 预留 2 个条目，额外保留原来的目录开销。临时文件在同一目录内改名发布，内容相同的复用已有包并清理本轮空目录。

通过 withBrowserFixtureOutput 运行的浏览器夹具独立临时运行预留 2048 个条目。同一父目录下的 boot-file-ui 随机目录和 browser-failures 内的压缩包合计达到 64 个、内部条目超过 2048、已有文件超过 112 MiB 或遇链接时拒绝临时运行。browser-failures 中的单个压缩包及 boot-file-ui、hwinfo-boot 临时目录直属的 failure.zip 必须非空且不超过 16 MiB；启动检查与详细容量扫描均按文件长度判定，不展开或删除异常包。使用 -StorageStatus 查看 usage.browserRetention 和 capacity.smallRuns.browser.remainingFailureSlots。这是启动检查，不限制单轮实际写入峰值。临时浏览器配置和报告同属本轮目录，浏览器关闭后核对总量再回收配置。独立临时运行结束且无未关闭会话时，对 ERR_ASSERTION 的非空现场尝试写入 Sim/Temp/browser-failures/<SHA256>.zip，限制 128 项、64 MiB 输入、16 MiB 压缩包。核对归档和原文件后回收本轮副本。浏览器断言失败的归档包含命令和错误摘要，同一父目录已有逐字节相同的包时复用原件。相同断言的新内容和不同断言的相同内容各自保留。未关闭、超时、超限或核验失败时保留原件。显式留证或受管轮次仍使用原有预算。monitor_hud_scaling_browser_selftest.mjs --local-edge 可使用工作区 Playwright 和本机无头 Edge 验证当前源码的浏览器布局与模拟窗口回执。历史回放和安装版本检查仍只接受原来的工作区浏览器路径。

独立临时运行 committed-delivery.mjs 和 boot_modes_selftest.mjs 时分别按 256 和 512 个条目预留整轮，另计写锁及原有额外开销。归档前和结束时核对上限。容量报告中的 capacity.standaloneScratchMargins 提供两种入口的剩余条目，实际能否启动还要检查字节、磁盘和互斥锁。上述启动和恢复入口保持 2 GiB 字节上限。

SD 与虚拟手柄启动复查：工作区 Node 执行 `tools/boot_modes_selftest.mjs --sd-input-stdout-only`。固定 8 项原有内存用例，覆盖四模式虚拟输出默认关闭、旧配置迁移及 SteamDeck 鼠标归属。只输出 JSON，不接收额外参数，不创建 Boot 归档，不代表真机验证。

启动模式定向复查可在主线运行工作区 Node，参数为 `tools/boot_modes_selftest.mjs --runtime-stdout-only --case "global mouse defaults to automatic YMCC and explicit scene overrides remain independent"`。支持 canRunInMemory 清单内的精确用例，可以重复传入不同的 --case，结果 JSON 输出到控制台。无需创建运行目录。此模式不接受 --out-dir、--filter、历史源码替换或磁盘设置用例。需要磁盘证据时使用原有 --out-dir。

手柄快捷键创建向导 controller_creation_layout_browser_selftest.mjs 使用内存页面。设置 YMCC_UI_BROWSER_MODULE_DIR 指向工作区 Playwright 所在的 node_modules。默认成功后不保留文件；指定全新受管目录作为首个参数或设置 YMCC_UI_BROWSER_OUT 后，布局回放保留 24 张截图和报告，--output-step-focus 仅保留焦点报告。

手柄输出动作回放 controller_output_actions_browser_selftest.mjs 使用内存设置和页面。YMCC_UI_BROWSER_MODULE_DIR 指向工作区 Playwright 所在的 node_modules。默认成功后不留文件；指定 YMCC_UI_BROWSER_OUT 为受管区域内全新目录时保存 8 张截图、来源清单、序列输入及验收报告，不再生成 editor.html 和 memory-settings.json。

手柄编辑器预览回放 controller_preview_retention_browser_selftest.mjs 使用模拟设置和内存页面，默认成功后自动回收。设置 YMCC_UI_BROWSER_MODULE_DIR 指向工作区 Playwright 所在的 node_modules。需留证时通过首个参数或 YMCC_UI_BROWSER_OUT 指定受管区域内的全新目录，成功时只保留 ACCEPTANCE.json 和 source-manifest.json。

手柄快捷卡片预览 controller_shortcuts_preview_browser_selftest.mjs 使用内存页面，成功后默认不留文件。设置 YMCC_UI_BROWSER_MODULE_DIR 指向工作区 Playwright 所在的 node_modules。需要保留六张截图和 ACCEPTANCE.json 时，指定受管区域内全新目录 YMCC_CARD_PREVIEW_OUT 或 YMCC_UI_BROWSER_OUT，前者优先。

手柄快捷键保存和修复模型（controller_shortcut_save_model_selftest.mjs、controller_shortcut_repair_model_selftest.mjs）默认只输出终端摘要。需要 JSON 时将 Sim 下允许的全新输出目录作为首个参数，受管任务只写当前轮次内。修复模型的定义检查使用 --case definitions --native-catalog-report <已验证报告>。

连续性能页面夹具 continuous_performance_browser_selftest.mjs 使用本机回环与模拟供电状态。设置 YMCC_UI_BROWSER_MODULE_DIR 指向工作区 Playwright 所在的 node_modules；默认成功后回收，显式设置 YMCC_UI_BROWSER_OUT 为全新受管子目录可保留截图和 verification.json。旧 Build/Tasks 目录不再写入。

启动夹具在独立运行时可按需重建 Sim\Temp。若已指定 YMCC_SIM_MANAGED_RUN，轮次目录必须已由外层创建；目录被手动删除后，后续入口拒绝写入，不自动重建该轮次或改写其他位置。

非用户唤醒原生回放出现 YMCC_NATIVE_WAKE_BUILD_COMPLETE 后若运行失败，默认先写 linked-artifacts.json 再回收对象文件，保留程序、原始日志和退出码。--retain-native-build 保留两份编译产物。native-build-artifacts.json 中的 buildCleanupError 表示回收异常，不代表业务通过。

启动手柄压缩模式在场景执行中捕获异常且已有完成项时，将已完成场景的元数据和设置写入 startup-controller.incomplete.json.gz（status=INCOMPLETE，pass=false），原错误仍记入回放报告。该文件不能作为完整通过证据。强制终止进程可能来不及写入。

启动手柄选择回放默认将 28 份设置写入 startup-controller.jsonl.gz。EXPLICIT-STARTUP-NATIVE-WIRES.json 中的 archive 是同目录压缩包文件名，line 从 1 开始。boot_modes_fixture/startupWires.mjs 兼容旧版同目录绝对路径。需要原有 file 字段和逐份 JSON 时使用 --keep-startup-wires。--ordinary-preferences-native-files 自动保留逐份文件。用 boot_modes_output_directory_selftest.mjs --startup-wire-storage 对照两种格式。

启动模式全模块原生设置测试默认将每次写入的主文件和备份内容保存在 persisted.jsonl.gz。fileEvidence.archive 指向压缩包，line 从 1 开始。每行 JSON 的 main 和 backup 保存原文件文本。需要逐份文件时加 --keep-all-module-copies。运行 node tools/boot_modes_output_directory_selftest.mjs --all-module-storage 可以核对两种格式。

共享浏览器入口在测试失败时也复核目录身份，独立运行时同时检查容量和磁盘余量。空的临时目录自动回收。独立断言失败按上文归档。显式留证和会话未关闭时保留原件；强制结束进程可能跳过清理。

非用户唤醒联合回放整轮通过时，JOIN-RESULT.json 的 processes 中 stderrBytes=0 且 emptyStderrOmitted=true 表示对应空错误日志有意省略。非空错误流仍按原字节保存；失败或超时仍保留对应日志。不要从缺少日志文件单独推断成功。

快照写入或改名失败时，只在目录与文件创建时间匹配、已写内容与本轮压缩数据前缀一致时回收临时文件。目标冲突时不覆盖原包。进程被强制终止可能跳过清理；残留的 .partial 不参与复用。

日常快照统一从 Testing/YMCC 下的 `Run.ps1 -SnapshotSources @('native/main.cpp','native/sleep_kernel_cycle.h')` 进入，自动分配新轮次名称，不能和其他模式混用。下方主线脚本为同一个实现。

源码快照以磁盘上实际的目录名和文件名生成 ZIP 和清单，统一斜杠，按路径排序并固定包内时间。同一组源码不会因调用者改变路径大小写、输入顺序或轮次名产生重复包。相同 ZIP 经 SHA-256 复核后返回原包位置和 reused=true，不保留重复目录。源码变化仍保存独立完整包。调用方须使用返回的 archive 路径，不要按新轮次名猜测位置。删除原包会影响所有引用者。新包写入 sources.zip.partial，校验后才改名为 sources.zip；中断残留的 partial 不算有效快照。

仅需保存主线源码证据时，使用 [save-source-snapshot.ps1](optimization/save-source-snapshot.ps1) 直接生成 Sim\Runs\Snapshot-名称\sources.zip，不再逐项复制目录。PowerShell 7.4 示例：`& ./tools/ymcc_sim/optimization/save-source-snapshot.ps1 -RunName Snapshot-Example -RelativePath @('native/main.cpp','native/sleep_kernel_cycle.h')`。用全新轮次名；输入为当前主线 native、deps、capabilities 下的相对源码路径，最多 2,048 项、单项 16 MiB、合计 128 MiB、压缩包 16 MiB。包内 inputs.json 记录实际来源 SHA-256。借用旧清单路径时读取的仍是当前主线，不代表历史版本，也不是编译通过证明。需要展开编译或已有脚本引用的目录不自动替换。

`usage.browserShaderCache` 只统计 Temp 下 boot-browser 临时目录中 Playwright 配置的 GrShaderCache、ShaderCache 两类目录及直接子文件 index、data_0 至 data_3。roots 为目录数，files 为普通文件数，entries 为两者合计，bytes 为这些文件的逻辑字节数。该统计已计入总量，扫描截断时不完整，不判断进程是否退出，也不授权删除。

只读容量诊断的 `usage.webViewProfiles` 汇总 Runs、Temp 各任务目录内最外层 EBWebView 目录数、含根条目数和普通文件字节数，topOwners 按条目数列前五。统计已包含在总量内，不另加；truncated 时只代表已扫描部分。目录名仅用于定位，不证明可以删除。新建 WebView2 夹具应将独占的临时用户数据与结果分开；成功后由创建方确认浏览器进程退出和目录身份未变，再回收本轮临时数据。保留失败现场、显式留证和共享引用。

用 `Run.ps1 -StorageStatus` 查看 `capacity.entryMargin`：剩余条目扣除下一轮预留（单轮上限加 3）后的数量。零表示刚好够，负数表示缺口，扫描截断时为空。能否开跑还要看 `canStartWriter`。按文件和目录总数排名的前五项见 `usage.mostEntriesRuns` 和 `usage.mostEntriesTemp`，条目多不代表可以删除。

离线 HUD 性能夹具 `monitor_hud_cpu_benchmark.mjs` 要求 YMCC_MONITOR_CPU_OUT 指向 Sim\Runs 或 Sim\Temp 下的全新目录（父目录须存在，受管时限定当前轮次），YMCC_UI_BROWSER_MODULE_DIR 指向工作区 Playwright 所在的 node_modules。只写性能报告和截图，网页与模型从内存加载。原采样时长、轮数和性能门槛不变；构建预检不能作为性能验收。

监控设置浏览器夹具 `monitor_hwinfo_settings_browser_selftest.mjs` 默认只输出回执。指定 YMCC_MONITOR_HW_UI_OUT 为受管区域内的全新目录时，默认只保存 custom-monitor.png 和 rtss-monitor.png；需要同时保留 fixture.html 时加 --keep-html。--receipt-only 不留截图，不与 --keep-html 合用。

睡眠驻留和静态唤醒调度默认在链接后写 linked-artifacts.json 并立即回收 selftest.obj 或 static_schedule.obj。执行结束后按原判定决定是否回收程序，删除前复核文件身份和 SHA-256，程序被替换、丢失或对象文件重新出现时拒绝清理并报告失败。显式 --keep-build-files 保留程序及对象文件。静态调度 --prepare-only 不编译，也不生成链接记录。

睡眠请求回退夹具 `sleep_request_fallback_selftest.py` 在本机使用共享写锁和容量检查。显式输出必须是 Sim\Runs 或 Sim\Temp 下的全新目录，受管时只能写当前轮次内。链接后先写 linked-artifacts.json 再回收 selftest.obj；成功及预期故障命中后核对身份和哈希再回收 selftest.exe。未预期的运行失败保留程序和日志。链接记录不代表运行通过。

非用户唤醒夹具 `sleep_non_user_wake_selftest.py` 的显式输出限 Sim\Runs 或 Sim\Temp 子目录，受管时仅限当前轮次内。本机直调与睡眠驻留共用写锁和容量检查，广播分组和归档子进程继承同一锁句柄。仍按原规则独占全新或空目录，classic capability 只允许全新目录。联合回放生成的 joined.cpp 按 UTF-8 限制为 16 MiB，超限拒写；该文件参与编译复用验证，不按文件名批量清理。

监控目标选择和生产时间回放在所有选中侧的断言、源码校验通过后，默认回收 target.exe 和 producer-time.exe。显式指定结果目录并设置 YMCC_MONITOR_KEEP_EXE=1 可保留程序。TARGET-BINDING.json 的 results[侧名].executable 或各侧 RESULT.json 的 executable 记录大小、SHA-256 和 retained。断言失败时保留程序及原始结果。

睡眠驻留 Node 入口 `global/sleep-fixtures/residency-entry.mjs` 和本机直调 `tools/sleep_residency_evidence_selftest.py` 共用独立写锁，容量检查通过后才创建全新结果目录。Python 子进程核对继承的写锁句柄，临时环境指向本轮目录。退出时复核目录身份、容量和剩余空间，直调请以最终退出码为准。运行中峰值监控仍须使用 Run.ps1。

本机通过 `preparePerformanceEvidence` 发布的 JSON 报告只允许放在 Sim\Temp 或 Sim\Runs 子目录，受管时限定当前轮次的子目录。每份报告包括末尾换行在内最多 16 MiB（UTF-8），超限时不创建目录或写文件。该限制不代替整轮容量守护。只输出到终端的模式无需创建报告目录。

启动模式和独立性能偏好回放默认将 application、partial、lifecycle 三份观察日志直接写为 `*-observations.jsonl.gz`，不同时生成明文副本。每行是独立 gzip 成员，读取时需解压全部成员（如 Node 的 `gunzipSync`）。需要明文时运行 `continuous_performance_selftest.mjs <目录> --boot-preferences-only --plain-observations`。原 `--gzip-observations` 仍有效，两个格式参数不能同时指定。每份日志按压缩前 UTF-8 字节累计，超过 16 MiB 时拒绝写入该行并报错，已写记录保留。

`-StorageStatus` 的 `usage.repeatedTempNames` 列出 Temp 下出现至少两次、累计字节数最大的五组文件名（不区分大小写）。仅在详细查询时汇总，不读取文件内容。同名不表示内容相同，统计结果不能作为批量删除依据。

统一用 `G:\YeManCC-Work\Testing\YMCC\Run.ps1`，新运行文件唯一管理根为 `G:\YeManCC-Work\Testing\YMCC\Evidence\Build\Sim`。用 `-StorageStatus` 只读查看；阈值只在 [fixture-storage.ps1](optimization/fixture-storage.ps1) 调整。该政策优先于下文的旧默认路径示例。

- 总预算 8 GiB、40,000 个条目；单轮 2 GiB、10,000 个条目，文件和目录都计数。启动须预留整轮及 G 盘 20 GiB 余量。一个写任务占用互斥锁；超额、目录异常或并发时停止，不转写其他位置。统计为文件逻辑长度，硬链接按名称计，不跟随目录链接。达到枚举上限后用量为下界。
- 守护进程每约 1.5 秒及退出时复核本轮目录和剩余空间，外层启动及结束时检查总量。采样可能短时超出预算，并非文件系统硬配额。
- 只读 `-StorageStatus` 的 capacity 按 MiB 显示总用量、预算和余额，按 GiB 显示盘上余量和保留量。能否预留完整一轮看 canReserveRun 和 blockedBy。usage.byArea 按 Runs、Cache、Temp 和其他条目分组；largestRuns 和 largestFiles 分别最多列出 5 个目录和 5 个文件，文件路径相对 Sim。truncated 为真时只代表已扫描部分，不估剩余 MiB。并行写入时总量变化不等于某一轮的新增量。
- usage.byType 按末尾扩展名汇总 Objects、Programs、Symbols、Sources、Scripts、Reports、Logs、Media、Archives、Other 十类文件，各列 bytes、files、tempBytes、runBytes。总字节含 Cache 和其他位置，因此未必等于临时区和运行区之和。沿用同一次有界目录扫描，不读取内容；只在 -StorageStatus 提供，日常轮询不分类。类型和文件名均不证明归属、内容重复或可以删除。
- `canReserveRun` 只判断容量，`canStartWriter` 还要求 `writerMutex`（受管互斥对象）和 `standaloneWriter`（独立监控留证锁）均为 absent。任一为 present 或 unknown 均应暂缓清理。该状态仅代表查询时刻，不保证没有其他独立脚本或后续写入。大文件榜不是删除名单，尤其不要仅凭 .obj、.exe 等后缀清理 Runs。
- 监控传感器语义、跨机型、C-State、PD、RTSS 镜像和磁盘等价回放默认在本轮或 Sim\Temp 独占目录生成并回收中间件。独立显式输出只能使用 Sim\Runs 或 Sim\Temp 的子目录；受管调用还须在本轮内。每个入口最多输出 4 个文件，每份上限 1 MiB，日志超限标记后保留末尾，结果超限报错，不覆盖旧件。跨机型历史行通过 YMCC_MONITOR_MACHINE_ROWS 只读指定（最多 1 MiB、4096 行）；缺失不回写旧地址。
- nativeToolchain.selected 是默认本地编译工具目录，仅检查关键路径，不证明编译或工具版本通过。优先 Environment\Toolchains\SleepSdk6，仅在该目录不存在时兼容 Temp\SleepSdk6。两者均为只读共享依赖，不在 Sim 配额内，不得作为普通临时文件清理。原路径仍被脚本和历史证据引用时，不自动迁移或复制。监控、手柄状态与径向触控的日常编译输出使用本轮目录或 Sim\Temp 下的独占子目录。
- 本机固定 Node 22.14.0 / libuv 1.49.2 的受管索引锁随句柄关闭自动释放，已存在的锁仍拒绝覆盖。其他运行时沿用原有身份校验清理。索引发布前在本轮受管临时目录暂存；中断后不能确定归属的文件不按年龄自动删除。
- 本机主线直接调用 ymcc_sim.ps1、global/cli.mjs 或 optimization/cli.mjs 时，无显式输出的普通默认写入也经 Run.ps1 管理。默认全局计划与清单只回摘要。独立调用明确指定的输出、已有隔离或发布环境、另有固定路径的深层工具、历史、共享依赖及 CPU 专项不在此配额内。
- Runs 保存正式结果、失败和无法确认归还的现场；禁止整目录清空。显式 `-EvidenceDir` 只收 Runs 的全新直接子目录。日常 global inventory/plan 仅输出摘要，显式 -StdoutOnly 仍提供完整 JSON。普通优化计划仅在成功、无待核问题且已观察到子进程归零时回收；要留证须指定新目录。Cache 为按用例复用的索引，不代替原件。
- 默认优化运行若全部命中经核验的成功原件、未启动用例、Job 自然退出且仅有预期的查询文件，回收本轮查询目录，终端返回原件路径和 SHA。引用的实际执行及通过数均为 0。显式留证、实际执行、失败或混合结果仍保存。只有属于本轮的受管随机目录名不参与环境指纹，其他配置、来源与证据校验仍生效。
- Temp 是可再生临时区。手动清理前停止全部相关任务，确认不是目录链接，仅清理已确认属于临时任务的内容。下次受管写入会补建缺失目录，不会复原已删除的证据。不要删除 Workspace/NodeTools、历史 Evidence、State、主线、备份、交付物或工具链。保留内容占满时先核对归属和引用再处理，不自动按日期清空。
- 本机共享睡眠夹具临时目录及 Win5 Guide 写入回放使用 Sim\Temp，受管时改用当前轮次。Guide 默认独占 ymcc-guide-writer-scratch，超时或中断保留，已有目录拒绝覆盖。Guide 和静态唤醒调度显式留证限 Sim\Runs 或 Sim\Temp 的子目录，受管时只准当前轮次内。静态调度实跑只读主线 json.hpp 并核验编译依赖，--prepare-only 仍生成可独立使用的副本。直接调用 Python 的路径检查不替代 Run.ps1 的容量守护。

### 启动模式与浏览器输出

启动模式独立临时归档使用固定 ZIP 时间，成员注释绑定命令摘要。仅当同类旧包逐字节一致且读回复核通过时复用原件并回收本次空目录，仍报告失败。受管轮次不跨目录复用。保留数达到 16 时仍拒绝新临时运行。

启动模式运行时、浏览器、文件 UI、原生启动、输入启动兼容页和陀螺仪启动这六个入口的独立留证共用 withBootFixtureOutput。先校验参数和输出边界，再获取与监控夹具相同的独立写锁，检查受管任务占用和整轮容量，最后才创建结果目录。指定目录的父目录须已存在。执行前后检查该目录的条目和字节，退出时复核目录身份及盘上余量。兼容页的两份报告在同一次锁内写入；异步报错时保留现场，并恢复临时环境、释放写锁。

独立检查不采样过程峰值；通过 Run.ps1 执行时沿用本轮的目录和预算守护，不再获取第二把锁。纯终端选项不要求结果目录。陀螺仪启动场景共用内存编译结果，各自重新加载独立实例，仅保留 report.json，同名文件拒绝覆盖。

启动模式浏览器 boot_modes_browser_selftest.mjs 和文件 UI boot_modes_file_ui_selftest.mjs 的页面回放，设置 YMCC_UI_BROWSER_EXE 指向 G 工作区的无头浏览器；Playwright 不在主线时，设置 YMCC_UI_BROWSER_MODULE_DIR 指向工作区中的 node_modules。两者使用本机回环和独占临时配置，不连接远程浏览器。

默认在内存构建并提供页面，报告 generated 按文件记录 HTML、JS、CSS 的字节数、SHA-256 和保留状态。显式加 --keep-bundles 才额外保存页面及启动种子脚本。原始断言、截图、文件操作轨迹和磁盘回放所需的独立模块不因省略页面而取消。GPU 调度等单独要求完整产物的入口不由此开关改变。工作区 Node 运行 tools/boot_modes_output_directory_selftest.mjs --boot-page-storage 可核对本地页面响应、媒体读取和两种输出的一致性。

旧输入引用、旧全局来源、全局鼠标默认值、延迟重连、未来配置草稿、Ready 恢复和并发鼠标事件七条精确用例支持 --runtime-receipt-only。用 tools/boot_modes_output_directory_selftest.mjs --mouse-runtime-storage 比对默认、显式精简和保留脚本三种模式的回执，不改变原运行时父组选择。

启动模式运行时、原生启动、浏览器和文件 UI、陀螺仪启动、输入启动页面以及触控板、USBIP、虚拟输出状态的显式输出，必须指向 Sim\Runs 或 Sim\Temp 下的独立子目录。受管运行只能写进当前轮次的子目录；禁止把分区根、Cache、旧工作区 Temp、主线或备份用作输出目录。原只读输入路径不受此变更影响。手动指定的结果仍由调用者保管，不能把 Temp 下的所有内容都当作本轮可删文件。

共享 [harness.mjs](../boot_modes_fixture/harness.mjs) 中的回执占位和原子写入（包括脚本、JSON 和截图）每份最多 16 MiB，按实际字节数计算。超过上限在写入前报 FIXTURE_STORAGE_FILE_BYTES，保留已有内容，不截断结果、不拆分重试。此限制不覆盖独立工具直接写出的原生文件或逐行日志；整体配额和并发控制应通过 Run.ps1 使用。

启动模式 boot_modes_selftest.mjs 的普通 --out-dir 配合已支持的精确 --case（包括旧性能计划继承）时默认内存加载，也可加 --collect-failures。显式 --runtime-receipt-only 仍严格检查用例和参数，不兼容 --keep-bundles 或历史源码输入。内存模式与普通磁盘模式同轮可复用编译，每个场景重新导入独立实例，复用前重核输入和磁盘产物哈希。显示平台与监控保存场景在内存加载，堆栈保留模块名、编译字节 SHA-256 和行列号。

其他普通组合回放共用本轮根目录的一份 boot-runtime.mjs。全部选中断言通过后，仅回收本次独占创建、身份与内容均未变的脚本。运行失败不删除已生成的脚本，指定历史源码或 --keep-bundles 时保留根脚本。磁盘设置回放独立模块和原生启动输入仍按原接口留证。专项验证用工作区 Node 运行 tools/boot_modes_output_directory_selftest.mjs --boot-runtime-storage；不带参数检查输出路径、单文件上限及清理。

手柄显示、输出动作、快捷编辑器响应式、快捷 UI 合并、OEM 预览、音乐布局、快捷应用七个旧浏览器入口通过 [browser_fixture_output.mjs](../fixtures/browser_fixture_output.mjs) 运行。默认使用本轮或 Sim\Temp 下的新独占目录，正常完成并关闭资源后回收。失败会在终端指出保留位置。需要保留截图或构建报告时用 YMCC_UI_BROWSER_OUT 指定全新子目录（父目录须存在），手柄显示也支持原有输出参数。旧带日期的默认目录不再写入，历史只读输入不迁移。单独调用也使用同一写锁和启动容量检查，成功退出前检查本轮容量，过程峰值仍需 Run.ps1 守护；脚本直接写入的文件不享有上述 16 MiB 单文件限制。用 tools/boot_modes_output_directory_selftest.mjs --browser-storage 只验路径和清理，不启动浏览器。

### 原生设置文件助手

独立设置基线 settings_baseline_native_selftest.mjs 和准备入口 settings_baseline_native_prepare.mjs 的 YMCC_BASELINE_EVIDENCE 只能指向 Sim\Runs 或 Sim\Temp 子目录，受管任务必须在本轮内。使用空目录，父目录须存在。执行入口有显式输出时统一检查写锁和容量，优先使用工作区离线 MSVC、SDK；准备入口单独使用只生成输入，不能代替执行。监控编辑器仅保留精简回执。

settings-baseline-native.obj 在成功链接并核验两个产物后立即回收。linked-artifacts.json 记录当时的大小和 SHA-256，不表示用例通过。程序留到最后一次调用、断言和来源复核通过才删除；result.json 或对应专项回执的 executable.retained 表明程序是否留存。需要长期保留程序时，在完整显式留证入口单次设置 YMCC_BASELINE_KEEP_EXE=1，不支持精简编辑器回执。输出目录里原有失败不会清空。主线变动时报 NATIVE_BASELINE_INPUT_CHANGED，不放宽身份检查；可使用原有 --source-main 和 --source-main-sha256 对指定快照单独验证，不代表之后的版本。

启动模式、HUD 编辑、摇杆校准和设置基线共用 [diskSettings.mjs](../boot_modes_fixture/diskSettings.mjs)。构建、临时目录、场景文件和模块目录限定在 Sim\Runs 或 Sim\Temp 的子目录，受管运行再限定到本轮。校准 --ephemeral 成功后回收独占目录。基线 --native-files 和 YMCC_BASELINE_REPORT 分别使用新目录和受控子目录中的新报告，不复用旧输出。

本轮 file-settings.obj 和 file-settings.exe 在独占编译子目录内生成。native-build.json 的 binaries 记录名称、字节和 SHA-256；native-request-count.json 分列请求、回复、待办、退出码和 binariesRemoved。助手正常退出、请求全部回包且两份文件身份与内容均未变时，关闭助手才回收这两份中间件。异常退出、篡改或出现额外文件时拒绝清理。编译失败保留原日志；生成源码、编译命令、依赖和请求轨迹随留证目录保存。清理成功不等于具体业务场景或设备验证通过。专项检查使用工作区 Node 运行 tools/boot_modes_output_directory_selftest.mjs --monitor-generation-storage。

### 日志快照回放

已有 tools/fixtures/log_snapshot_power.cpp 的合成文件场景（ModeLog）使用工作区 Node 执行 tools/log_snapshot_power_selftest.mjs。沿用 33 项原检查，其中索引 6 项；仅创建合成日志，不接收用户日志。编译限时 90 秒，执行限时 15 秒，不新增默认父组或发布前置。

需要交叉核对启动日志时使用 tools/log_snapshot_power_selftest.mjs --boot-evidence。四种原始模式各检查运行中、许可失效、同一启动已领取、激活完成。先在内存运行启动逻辑和设置页实际导出处理函数，捕获发给模拟 IPC 的 16 条请求（采集上限 20 秒），再由同轮同一 EXE 的 --boot-evidence-stdin 读取校验（单次上限 15 秒）。显式留证另存 cross-boot-evidence.json，不留生成的网页、媒体副本或整个请求。此选测不代替真实网页构建、日志归档或设备验收。

默认只输出结果，回收本次独占的程序、对象和合成目录。需要留证时加 --out-dir 指向 Sim\Runs 或 Sim\Temp 下的空子目录，父目录须存在，受管调用限本轮内。成功保留 result.json 和 binding.json，过程报错时记录 failure.json，每份最多 1 MiB。绑定只记录所选源码、工具与产物摘要，不是完整依赖闭包。原先手动编译的 ModeLog 目录及其文件不自动删除。

### 性能夹具留证

启动模式的性能偏好回放在内存加载 boot-model，仍执行原仓库读写模拟和场景校验。完整组保留 performance-preferences.json 和 application、partial、lifecycle 三份原始观察记录。不要按历史 boot-model/boot-runtime.mjs 是否存在判断本轮是否执行。

使用工作区 Node 运行 `tools/retired_power_pages_selftest.mjs --scope ccd` 可做不留存的离线回放。显式留证用 `--evidence-dir <绝对路径>`，限定在 Sim 下的新运行位置，不再写旧 _scratch。统一入口的 `performance.dormant-cpu-capability` 保留原 bridge 范围与 30 秒用例限制；使用工作区 MSVC 和 SDK，拒绝旧 vcvars/SDK 重定向。两组原生程序先在独占目录校验对象、可执行文件与运行日志，结束后回收对象与可执行文件。显式输出保留生成源码、日志和结果，build 记录字节数、SHA-256 与 retained 状态。实际设备、设置、驱动及安装均不在该验证范围。未证明完整依赖闭包时不允许自动缓存签过。

### 监控与 HUD 留证

monitor_presented_target_selftest.mjs 和 monitor_producer_time_bound_selftest.mjs 使用工作区离线编译器，链接后、运行场景前校验并回收本轮明确指定的对象文件。linked-artifacts.json 只表示链接时的产物信息，不代表业务通过。显式留证时，运行断言失败仍保留程序、编译命令及日志和已有原始结果，不删除历史目录。不要据此清理其他消费者仍需使用的对象（例如 joined.obj）。

目标检查用 YMCC_PRESENTED_TARGET_OUT，生产时间检查用 YMCC_PRODUCER_TIME_OUT。日常当前版本选 YMCC_PRODUCER_TIME_SIDE=after；before 或默认 both 仍需旧版 before/native 与 before-generator 原件，可用 YMCC_PRODUCER_TIME_BASELINE 指定独立只读目录。无原件时不能用当前源码代替。未指定输出只在本轮独占目录运行，显式目录位于 Sim 管理区并要求对应输出未被占用。

monitor_producer_time_consumer_selftest.mjs 用 YMCC_PRODUCER_TIME_INPUT 只读指定含 before/RESULT.json 和 after/RESULT.json 的目录，默认内存回放、仅向终端报告。要留证时设置 YMCC_PRODUCER_TIME_OUT；仅设置 OUT 时兼容从中读取两份结果。保留 TIME-CONSUMER-RESULT.json、输入与脚本哈希，不再写 consumer.mjs 或旧日期目录。

HUD 主机 monitor_hud_host_optional_selftest.mjs 和路由 monitor_optional_steam_carrier_selftest.mjs 默认在内存执行，只向终端报告。分别用 YMCC_HUD_OPTIONAL_OUT 和 YMCC_MONITOR_ROUTING_OUT 指定 Sim\Runs 或 Sim\Temp 下的输出目录（父目录须存在）。每份 JSON 上限 1 MiB，保留原始结果和带 SHA-256 的脚本回执；显式留证再加 --keep-bundle 才保存脚本，单份最多 16 MiB。旧脚本或同名回执存在时拒绝覆盖。

原 sensor.monitor-owned-close-consumer 选测保持 60 秒总预算及每个进程 30 秒上限。两套用例共用同一轮 tools.before.json，每个进程独立核验清单和工具文件。父级根据实际编译追踪核对脚本回执，不把内存执行当缓存，不复用先前结果。

启动模式的监控回执文件测试在同一组多场景中仅生成一份 monitor-generation-runtime/boot-runtime.mjs。每次导入独立模块并复核源码与编译结果，主文件、备份、文件轨迹、观察者和断言仍按场景隔离。MONITOR-GENERATION.json 的 sharedRuntime 记录相对路径、字节数和 SHA-256；单场景与指定旧源码保留原有逐场景文件，不跨组复用。回执、模块或场景目标已存在时拒绝覆盖。专项控制使用工作区 Node 运行 tools/boot_modes_output_directory_selftest.mjs --monitor-generation-storage，显式选测才编译原生助手。

查看临时区时，使用 -StorageStatus 的 usage.tempDirectoryCount 和 usage.largestTemp，后者最多列出五个最大的 Temp 直接子目录，包含嵌套文件用量，不跟随链接。不要将目录排名、锁释放或最后修改时间当成删除许可。

使用 `withHwinfoFixtureOutput` 的脚本统一将显式输出限制在 Sim\Runs 或 Sim\Temp 的子目录。受管调用再限定到本轮内。独立显式输出先独占 `Sim\.monitor-writer.lock`，再核对受管互斥对象和同一份 PowerShell 容量政策；Run.ps1 取得互斥锁后也会检查该文件。竞争或状态不明时报错，不创建本轮结果目录。工作区固定 Node 22.14.0 / libuv 1.49.2 在最后一个句柄关闭时自动释放该锁；其他版本在正常退出路径校验身份后移除，异常退出可能留下锁。不要按时间或文件大小删除锁；先停相关任务并核实归属。

独立显式留证须能预留完整一轮。开始前检查目标树的既有用量，回调完成或抛错时再检查目录身份、输出树大小、条目数和盘上余量。超额会报错并保留现场。独立调用不采样执行中的峰值；未指定输出的独占临时回放不占留证锁，不能代替 Run.ps1 的守护。历史输入仍可从工作区只读加载。

- GPU 与电压端到端回放：`monitor_gpu_publication_selftest.mjs --replay` 或 `monitor_voltage_publication_selftest.mjs --replay` 使用工作区工具链，消费者只读取本轮生成的原生数据，结束回收中间文件。不要搭配显式输出或 live 选项。
- 仅回放旧数据：`monitor_gpu_consumer_selftest.mjs` 用 `YMCC_MONITOR_GPU_INPUT`、`monitor_cpu_robustness_selftest.mjs` 用 `YMCC_MONITOR_CPU_ROBUST_INPUT` 指定只读 JSON 文件，最多 4 MiB。对应 `_OUT` 未设置时只输出到终端；设置后写入一份不超过 1 MiB 的新回执，拒绝输入变化和同名覆盖。只传 `_OUT` 时兼容该受控目录中的原生数据。
- `monitor_sample_projection_deadline_selftest.mjs` 可用 `YMCC_SAMPLE_PROJECTION_BEFORE` 指定历史 TS 文件。设置 `YMCC_SAMPLE_PROJECTION_OUT` 时默认只写 projection 下的结果、来源与两侧脚本哈希；显式加 `--keep-bundles` 才保留两份生成脚本。每份上限 1 MiB。

### HUD 布局与截图

自动隐藏、核心图块、十字标记、数据链路、重点布局、百分比图形六个浏览器入口使用 `replayLayout` 和工作区浏览器。旧 Build/Tasks 路径不再作为输出。默认执行原页面动作与截图，结束回收浏览器配置和临时页面；终端返回通过的场景、截图数量和字节数。设置原入口对应的 `_OUT` 变量时，结果目录必须为空且位于 Sim\Runs 或 Sim\Temp 下；受管运行还要在本轮内。重点布局和百分比图形沿用 focus-browser 和 percent-browser 子目录。

成功默认只写一份 JSON，附 HTML 与每次截图的 SHA-256 和字节数。需要原图和页面时同时指定输出和 `--keep-artifacts`，同名截图按顺序区分。HTML 和截图总量分别不超过 8 MiB，截图最多 32 张，JSON 不超过 1 MiB。显式留证遇到页面断言失败时尝试额外保留一张不超过 1 MiB 的 failure.png。旧回执不被覆盖，失败和未经验证的布局不能计为通过。

### HUD 页面构建与回放

在唯一主线使用工作区 Node，`YMCC_UI_BROWSER_EXE` 指向 G 工作区内的无头浏览器；Playwright 不在主线时用 `YMCC_UI_BROWSER_MODULE_DIR` 指向工作区内的依赖目录。结果目录用 Sim\Runs 下的新目录，受管调用限定本轮内。优先使用下面的构建入口，不另把完整 Vite 目录放在 Runs：

- `node tools/monitor_hud_output_artifact_selftest.mjs --build <新结果目录>`：在本轮独占目录按主线配置构建，实际回放 HUD 页面。目录中的 `hud-page` 只保留回放请求的 HTML、JS、CSS（合计最多 128 个文件、8 MiB）；同级 `HUD-OUTPUT-ARTIFACT.json` 最多 1 MiB，含资源 SHA、页面检查、状态、构建文件数和字节数。临时构建和浏览器临时目录按归属回收，超限或失败不签通过。
- `node tools/monitor_hud_output_artifact_selftest.mjs <已有构建目录或上述 hud-page> <另一新结果目录>`：只读复用输入，不复制、删除或覆盖原构建。模拟 WebView2 传输和时钟，仅验证此次页面业务路径。精简资源不是完整站点、发布包或真机验收。

### HWiNFO 设置回放

在唯一主线用工作区 Node 运行 `tools/monitor_hwinfo_settings_projection_selftest.mjs`。无参数仅运行当前 4 MiB 读取合同的 32 项检查。回读和中断测试按需在同一次调用中选用 `--fixture-policy-final-readback`、`--fixture-policy-write-preimage`、`--fixture-policy-write-boundaries`，共用一次编译；只测回执边界时用 `--fixture-policy-receipt-boundaries`，不要与已包含它的 write-boundaries 同选。只接模拟分支，不传 live 参数。无需手写批处理或将 settings.obj 放入 Runs。

默认用本轮目录或 Sim\Temp 的独占子目录，结束回收编译文件及模拟设置。显式 `YMCC_HWINFO_PROJECTION_OUT` 只接受 Sim\Runs 或 Sim\Temp 下的子目录，受管调用限定本轮；成功写 RESULT.json，执行失败尝试写 FAILURE.json，单份上限 1 MiB，不覆盖原件。历史 `monitor_hwinfo_settings_buffer_selftest.mjs` 的 16 MiB 分配对照单独使用 `YMCC_HWINFO_BUFFER_BEFORE` 指定旧头文件，`YMCC_HWINFO_BUFFER_OUT` 留证另含 ALLOCATION-RESULT.json。原件缺失、正文不匹配或主线已换读取合同，均在建目录前拒绝，不能用现行 32 项替旧 274 项签过。

## 一个入口、一个用例身份

- 项目入口为 `G:\YeManCC-Work\Testing\YMCC\Run.ps1`，正式夹具仍登记在 `tools/ymcc_sim/global`；成本入口复用原登记和原执行器。
- 每个场景只有一个 canonical test ID。追加边界场景优先参数化原用例；不能为同一失败逐轮复制测试器、再包一层父门，或把轮次路径写成正式源码依赖。
- 新增模块或夹具前先查已有 ID、入口、覆盖范围和历史失败。没有新增行为或边界，就复用现有夹具。
- 临时诊断只写核心层 `Evidence/` 或 `Workspace/`，完成后不自动晋升为永久发布门。原失败保留，不批量删除历史。
- 新增或修改的 `*.test.mjs` 若由标准测试发现机制运行，须能在该入口下执行，不依赖本轮 `--before`、必填 `--out` 或历史 Evidence 副本。需要旧源等价比较、注入原件和显式输出参数的临时控制写回核心层证据目录；不得以永久测试文件名混入自动发现，也不因搬移控制或补报告重复已通过的业务生产者。 常规单元测试可重建的合成输入默认使用核心 Workspace 下本次独占临时子根，经父根、独占身份及重定向检查后由 after/finally 归还，不把固定历史 Evidence 作为默认可写临时根。显式调用者根只清本次自有子根，不删除调用者根；真实 raw、编译产物和已 Pin 原件按原保存合同保留，需持久诊断时另行明确登记。沿受影响的原最小入口验证，不据此重跑旧整组或新增默认门。

## 原始结果与交接记录分别保存（2026-11-04）

- 运行器生成的 raw、stdout/stderr、进程／Job 回执和固定任务书一旦被路径、大小、SHA 引用，就作为只读原件保存。新建结果用独占创建（`wx`／`CreateNew`），发现同名文件明确拒绝；收尾不能用 `write_text`、普通覆盖写或后处理摘要替换原运行结果。
- 交接、核收、纠正和当前进度写不同文件，例如 `HANDOFF.json`、`INTAKE.json`、`CORRECTION.json` 或共享状态；不要把它们写回原 `RESULT.json`／`TASK.json`。需要新来源修复时保留前一原件，记录新来源和新运行的独立原件，禁止倒填旧证据。
- 消费端核收必须检查每个关键引用的实际路径、字节数与 SHA，并读取对应原结果；摘要中的逐项 PASS、退出 0 或 stdout 汇总不能代替缺失的原 raw。任一关键引用不匹配时登记 `EVIDENCE_INCOMPLETE`，保留已独立观察的有限终态，不授完整覆盖通过。
- 已发生覆盖时保留事故、现存原件与原费用，不从摘要拼造旧 raw，也不为登记自动重跑。只有确实存在且与原记录身份完全相同的副本才能恢复对应原路径。纠正记录前向追加，不覆盖原 FAIL／UNKNOWN 或已封存交付。

## 最小入口与完整验收

- 日常先按模块生成计划，默认最小集；只运行与改动有关的用例。最小集的覆盖说明必须随报告展示，不能宣称整机或完整模块通过。
- 每个模块在 `optimization/modules.json` 登记最小 ID，通常一至两个现有消费者。需要更多时说明额外覆盖和预计成本；不让最小集随历史失败无界膨胀。
- 完整验收独立显式运行。普通导出默认不跑夹具；导出的构建、来源、包内容和产物身份完整性仍需校验，测试字段必须写 `NOT_RUN` 或原证据引用。
- 指定桌面单项且需使用原全局入口（例如传入候选载荷）时，可用核心入口 `-Domain global -Mode run -Tests <ID> -ExtraArgs @('-SingleCase')`。复用原执行、输入校验和生命周期判定；全局覆盖及能力归属写 `NOT_RUN_EXPLICIT_SINGLE_CASE`，缺口数为 `null`。此开关不兼容完整验收、联测或能力选择，不替代 `-Optimized` 的常规模块最小集。
- 冻结联测允许显式 `--joint-triage` 做定向诊断。前置阶段实际 `FAIL` 或 `TIMEOUT` 后，可整组不启动 Decky 共享阶段，两项均记录 `NOT_RUN` 与触发项。原失败保持；即使诊断没有跳过任何项也不得算完整验收。默认联测和 `--require-all` 不使用此策略。
- 禁止删除有效断言/负例、把源合同当实际消费、把缓存/跳过当本轮通过，或虚报预算内完成来节省时间。夹具执行时间可按下文由 AI 评估调整，真实业务时限和性能验收条件仍按原合同验证。


## 精确选择与实际执行范围

- `CaseFilter`、可选宏或定向模式须先确定选中的原场景集合，再执行；未知名称、空选择或不支持的组合沿原入口明确失败。默认整组和显式定向的分支必须互斥，不能先执行默认组再追加所选组。
- 消费端以原始结果核对实际场景名、所属组和数量；存在已声明精确集合时须逐项相等。退出0、`directed`标签、最少数量或汇总PASS都不能证明选择正确。结果混入未选组或漏掉所选项，保存原raw和实际耗时并判失败，停止自动追加执行。
- 复用原回执中的场景列表/计数/选择标记，不创建第二份永久用例表或默认父门；没有精确列表的旧回执保留其原范围，不能补写成当时已经执行了选择核对。新/受影响选择器在本来需要的小入口执行中证明范围即可，不为登记另跑整套。
- 发现夹带重复场景时，原实际执行次数、总墙钟和源码epoch全额保留；误重复不增加唯一覆盖、不退款或重置预算。修正选择器后只执行受影响的最小场景，所需追加时间按下文由 AI 评估登记；原正常组不因封存或收录再次执行。

本条来自输入C040-C01夹具的真实选择偏差：原Apply28在五次不同选择中执行，四次属于误重复；具体raw和源码epoch由原任务封存。规则不表示全库选择器已自动通过此项，也不新增ID、minimum或发布前置。

## 持续开发与普通导出的来源隔离

- 普通导出使用项目既有的固定主线快照入口，记录本次实际源码、依赖和工具身份。快照冻结后的开发改动属于后继来源，不要求为了追齐导航、测试工具或其它未完成能力再产一个包，也不能把后继修正倒填进旧包。
- 能力接入的源码、生成合同、固定程序集 Pin 和对应消费者是同一交付集合。尚未配套的改动保留在私有候选；交回 `SOURCE_READY` 时列齐这组输入与原最小用例证据。不能只把新消费者接入公共构建，却把必需 Pin／合同留给发布任务临时猜测或盲填。
- 构建失败先按原回执区分编译失败、来源或产物身份拒绝，以及测试失败。某组件两次 publish 均成功而固定 SHA 不符时，保留这次 FAIL，由该组件负责人核实并交回配套来源；不跳过原身份门，不把未完成候选发布为已验收能力，也不自动重复整轮 Build。
- 已完成的 Web、Native 或组件产物保留。仅当原实际源码、工具、参数、依赖与环境仍有可核对身份时，才沿原入口复用对应层；部分编译成功不等于完整 Build 成功，也不能直接获得 Package 准入。发生真实输入变化时重建受影响层，并保留旧来源与耗时。
- 本条不增加默认测试、父门、模块 minimum、全局等待锁或新的发布器。若优化失败发现时机，优先复用同一候选的准备结果，并保留原提升、回读及失败副作用边界；不能为前置发现再执行一遍相同组件构建。

本条依据 2026-11-04 的 `LIGHTING_CANDIDATE_CORE_PIN` 实际失败：Web／主原生已成功，helper 与独立 Core 的 publish 均自然退出 0，但新 Core 与旧 Pin 不符，候选未提升。它不表示当前未完成的机型扩展已通过，也不授权新 Full、部署或真实设备操作。

## 生产器成功后的消费端修复

- 生产器已完整执行且原始回执、实际源码/工具/参数闭包仍可核对，而后置消费者仅因来源声明或派生输入登记遗漏拒绝时，先定位**所有实际消费端**，修正同一合同，不逐层重跑生产器碰下一个验证器。
- 编译进来的派生片段必须从已绑定原源码独立重建，校验精确适配、字节和来源元数据后进入原编译图；不得按文件名豁免未知输入，也不接受任意超集。源码清单按真实闭包补齐，严格集合/逐文件哈希要求保持。
- 修正后置验证器优先读取同一份已完成原始回执，执行受影响的正反控制；这属于本轮验证器实跑、对既有业务证据的引用，不是本轮重新执行业务，也不能倒填旧父门为PASS。历史失败、来源epoch与耗时保持，当前整父仍需相应资格证明。
- 把独立诊断误当必需前置之前，先核当前父门真实消费逻辑与最近实际回执。诊断FAIL/UNKNOWN原样保留，不能因此无界追加发布前置；也不能借诊断标签隐藏实际必需断言失败。
- 真实并行必须先证明可写根/peer资源独立、单producer完整子树可取消并有界等待归还、原始日志与真实进程身份不混淆。外层整个Job的最终兜底或杀root进程不是单producer归还证明。原预算包含启动、取消和封存，不以改名重开同范围预算。

编译工具收尾也须与产品退出分列：仅在实际归属证据确认是已声明、完整路径与SHA匹配的工具驻留进程时，才可沿显式策略回收本方Job，并实际等待活动进程为零。原业务根退出码、强制回收、实际工具身份及收尾结果分别保留，不能冒称自然退出，也不能把按名称匹配、未知残留或产品资源作为工具豁免。普通模式保持原残留拒绝；对应反例必须继续拒绝未知子孙、错误身份和伪造自然退出。已有真实回执与工具假设失败不倒填为绿。

## 身份与缓存

- bundled Node 的 runner 可在同次调用内复用首次完整 scope 观察的工具字节，随后仅同步消费已有 completion／structured 证据；公开 `verifyBundledNodeReceipt` 直调的原函数体与即时拒绝时机保留。组合消费不得执行业务、产生外部写入或接受任意异步回调，未完成证明不得外露。
- 组合消费结束必须重新枚举完整现盘工具图并重哈希全部 scope；真实 Receipt／callback 首因和独立 closing 错误分别保留。晚工具漂移可在 closing 报告实际观察到的错误阶段，不能伪造更早首因；closing 失败不得输出 accepted proof／PASS。原 bundle／显式 artifact 检查、最终源码复核、原预算和失败记录保持；不接受 caller skip／verified map、跨调用缓存或用保存的 authority 代替末端观察。
- 成本记录区分包图文件、authority scope 成员和包含 bundle/map 的 candidate artifacts。`readFileSync` 与显式 FD `readSync` 的内容读量应防嵌套重复计数；单 API 计量不是全部校验 I/O，JS 内容读取也不是操作系统物理磁盘传输。单次同原件样本不外推整套提速或平均性能。

- 身份须包含实际源码、声明依赖及执行时发现的依赖、原参数、运行配置、候选载荷、工具实文件 SHA256，以及执行器/验收器身份。不能只看 mtime、文件名或 Git HEAD。
- 未审清的动态依赖、外部命令或候选目录使缓存不适用。缺失、漂移或坏证据不可命中；报告列出原因。改变共享依赖只失效真正使用该依赖的用例。
- 同一轮核验允许复用稳定文件已读字节，但各声明角色仍须校验路径与打开文件的身份。读取中漂移，或不同角色对同一路径／实际文件读到不同字节时，保留拒绝原因，不生成缓存键、不自动重试，不把本次核验记成业务执行。下一次核验必须重新读字节。
- 有效命中写 `CACHED_REFERENCE`、`executedThisRun=false`，保留原回执路径和 SHA256。本轮实际通过数只统计本轮进程真实执行并通过的用例。
- 相同身份的旧 FAIL/UNKNOWN 保留原判定和证据；不自动无限重跑。需要复现时显式要求重跑，修复导致身份变化后再执行对应用例。
- 完整验收需要独立当轮证据时不用日常缓存。缓存不是发布、实机、退出销毁或持续功能恢复的豁免。

显式 `-ReferenceOnly`／`--reference-only` 只允许原引用消费者检查；引用无效、缺证或不匹配时停止在 NOT_RUN，不进入执行器，也不改写缓存索引。有效引用保持 executedThisRun=0、actualPassedThisRun=0；不与 Rerun／Full 组合，不成为默认发布父门。

原 wire 聚合 JSON 的完整原始字节继续固定并核 SHA。仅这三份正反 suite JSON 可在私有读入副本中去除字符串外的 JSON 格式空白后执行原16MiB解析载荷限制；字符串内容、原文件、源码和其他原件限制保持。不能压缩业务字段、删除重复出现的断言/绑定或改写原 raw 取绿。

后置只读 verifier 修正允许复用原 wire producer 的同一份实际输出，但必须固定旧 verifier 全部原字节，并证明与当前文件除唯一 `verifyWireProjectionReference` 函数体外逐字相同。当前 verifier 仍进入新缓存身份；缺旧源码 pin、改到常量/producer代码、未知迁移角色或缺少原正反输出均拒绝。此规则只适用于该明确角色，不能推广为任意 Node 白名单或源码身份豁免。

## 父子门去重

多个定向场景确需同轮重跑，且原生编译输入、工具和配置相同时，优先复用同一编译产物。组合选择须明确列出原场景、校验实际成员并逐项记录；保留原断言、负例、必要隔离和有效截止，不扩张默认集合或发布门。若共用运行进程会污染场景状态，只复用编译，仍分进程执行。

- 同一执行计划内，相同用例身份只执行一次，其他引用写 `SHARED_REFERENCE` 并关联唯一实际回执。
- 父门已消费的子门，只有入口、参数、源码/工具/载荷身份、作用域和必需负例完全一致，且父门有实际子回执时才能共享。不能按名称相似或一句“父门已通过”省略子门。
- 子门负责自己的行为断言；父门保留编排、预算、真实消费与资源归属断言。父门不能先独立跑一遍孩子，再让孩子内部完整跑第二遍相同测试。
- 工具构建与测试执行分开登记。同身份编译产物可以复用，实际执行与编译缓存分别计数。
- 原生 health 共用统一的冻结源码、显式 x64/console recipe、固定工具环境和原编译/运行回执。外层仅在同次完整父/global 的源码、工具、时窗及原件证明核验后记 SHARED_REFERENCE，并在 Package 再核；缺证或漂移明确失败，不自动另起一次生产器求绿。当前源码/元数据控制不等同于真实完整父链已运行。
- 先后且不重叠的调用允许操作系统复用 PID；用调用原件、程序 SHA 和时序识别，不用跨调用 PID 必须不同的假设。子进程是否超时服从真实终止回执，写日志/哈希使 elapsedMs 多出的收尾不能伪装为子超时；收尾仍计入外层累计预算。
- 完整父验证已核过的整套工具身份不在 health 叶层重复全扫；叶层继续核自身编译器、链接器和依赖图中实际消费的工具/源码。共享原件、缓存引用和本轮实际执行的计数保持分开。

## 失败后的后续执行（2026-11-03）

必需组发生原消费者判定的非预期异常或实际断言失败，验收路径应停止其后续启动，保存原错误、已执行回执与来源元数据，将未运行部分记为NOT_RUN；完整通过仍需原有全部覆盖。不能仅因原合同允许的非零退出或已正确处理的负例就停止。确需收集其余诊断时使用原显式收集入口，保持失败结果和已发生耗时；诊断所需时间按下文由 AI 评估登记，不静默重试或刷新原执行额度。当前该控制已接原Decky persistent父链；不宣称所有旧父链已自动完成，也不把局部控制通过当完整父链通过。

## 耗时、覆盖及协作

- **默认宽入：任务 AI 按需求给足首跑时间，也可自主加时或分段续测。** 已授权的夹具任务（含协作者）按覆盖范围估算准备、编译、必要观察、证据核对及清理时间，登记后直接执行。默认时长和历史一次性额度（如 135 秒）只是估时参考，不是本次的审批门槛；不必先短跑、等超时、请用户手动确认或等夹具维护 AI 放行。此规则持续适用，直至用户调整。只调整本次夹具执行预算，不扩大已授权范围；当前用户明确指定的硬截止和执行器硬上限仍有效。
- **夹具维护 AI 负责评估成本，顺序优化放在后续，不阻塞本轮。** 估时优先参考同类阶段实耗；缺数据时按规模留合理余量，不为估时额外重跑。按实际阶段耗时、加时原因和覆盖范围评估：优先把能提前发现问题的低成本检查前置，去掉父子重复执行，复用身份一致且证据完整的产物，再调整后续默认估时。评估不是开跑、加时或续测的审批；宽入只放宽时间安排，不缩短必要观察、不删减断言或负例，历史结果也不算本轮实跑。
- **登记只记账，不走审批。** 在原任务记录或执行计划一次写明覆盖、给时理由和截止；需要加时才补记已用时间、追加额度和新截止，保留原额度和实际耗时。可引用现有执行器回执，不另建审批单，不按子项逐条报批，额度内的波动无需另报。准备、失败、重试和清理成本按实累计，父子重叠时间只计一次，不退款、不靠改名清零。
- **单次执行上限不等于任务总预算。** 核心入口用 `Run.ps1 -BudgetSeconds N` 设置单次外层预算（1～1800 秒），子夹具自身超时不会随之自动延长。启动前核对父级预算、子夹具有效超时和清理余量；有现成的本次执行参数就一次配齐，不要只加外层时间却让内层先超时。核心执行器单次、正式发布 Full 同一会话累计仍各最多 1800 秒；不得拆分发布阶段或另开会话规避。不涉及发布 Full 的夹具任务，预计总耗时超过单次上限时，可一开始就按原最小入口安排多个各有截止的定向阶段，无须等超时或手动放行。运行中加时须在原截止前由实际执行器落实，并核对受影响的父子截止；只更新任务记录不算生效。不支持在线加时或已到限时，按本次有效截止收尾并确认资源归还，再定向续测。保留原截止、实耗及 `FAIL`、`TIMEOUT`、`UNKNOWN`，不把分段回执拼成完整父门 `PASS`。文档不改变执行器的硬上限。
- 追加时间须对应明确的覆盖需要、实际修复或有依据的估时不足，不必等到实际超时才评估。失败后优先续测受影响或未到达的部分；相同身份且没有新修复、成本依据或覆盖需要时，不靠反复加时重跑求绿。有效断言、负例、产品恢复期限、真实观察窗口和 CPU/功耗等性能验收条件保持。
- 启动前若必需输入不可读，记录具体输入及失败原因，保持未启动，不进入编译或业务执行。不把缺件当超时加预算；只有输入恢复或有确切的暂态故障证据时，才考虑定向续测。
- 时间自主评估只适用于已授权任务的夹具执行，不自动扩大为完整验收或新增发布前置；已有明确完整验收任务无需为其时间反复确认。普通导出默认 NOT_RUN，HC/CPU 专项仍独立按需选择；部署、设备、Steam 和真实睡眠操作继续按各自授权执行。
- 每轮记录计划、身份检查、构建、用例执行、证据校验和总耗时；父耗时包含子段时不能再相加成“总成本”。优化前后比较必须说明相同/不同源身份和覆盖范围。
- 新夹具提交说明：复用检索、唯一 ID、模块、源码/依赖/工具闭包、最小调用、父子关系、输出原件、超时、实际耗时及新增覆盖。没有这些信息不接入自动门。
- 每个 AI 领有界写集合及明确结束条件；不要派重复诊断，不因一个失败自动创建整套新环境或启动新一轮全局验收。 长准备脚本先保存到核心证据层，再由绝对解释器路径直接执行；取消前端 shell/session 不能代替写者后代或所属 Job 的终态核对。释放写集前重读实际源码身份，接手者先做当前字节 CAS；缺后代或完整耗时证据保留 UNKNOWN，迟到写入追加纠正，不能用缓存的旧 hash 宣称未落盘。
- 广播暂停必须落状态文件并发送给实际协作者；发出消息和已收到停手确认分别记。独立人类授权的现有任务由对应聊天管理。

## 避免过紧与无关重跑（2026-10-30）

- 新增定向入口必须沿实际编译配方估时。只选择一个运行场景并不会缩小完整原生翻译单元；不得把既有300秒完整编译配方未经测量设成60秒，再通过反复超时消耗整份源准备。C01已实测完整三翻译单元编译约98.643秒；恢复原配方上限时先评估本次完整成本，必要时按上述时间授权安排后继续测，单次仍受实际执行器上限约束，不能回改已封存的失败会话。
- 编译进程须保存实际elapsed、有效timeout、exitCode、signal、spawn error及ETIMEDOUT；null退出不能只写泛化“compile failed”，也不能判为业务负例。编译成功与场景通过分别登记，未生成完整EXE的对象不作成功构建复用。
- 冻结源码发现编译缺陷时保留旧FAIL、原时间与清单，只取确切依赖修正形成新源码身份；不要为取一个修正同步当前主线的其它独立改动。新源码身份的准备与失败成本累计报告；不改旧manifest、不退款或重置原Full／原关闭组，登记不再重跑已通过控制。


- 行为结果与来源说明分开登记。来源、覆盖及历史记录按存在、身份、内容关联和原判定核验；不得要求保留历史 FAIL 的说明文件报 PASS，也不得省去这些文件的完整性检查。
- 状态字段按实际生产含义断言，区分待执行、执行中、验证监控和原子发布；不能仅凭字段名中的 `pending`、Ready 等字样判断又发起了动作。先核写入者和当前消费者，再修过时期待，保留原 FAIL；唯一控制者、退出归还、预算和不重放等有效断言继续保留。
- 声称覆盖机型专属 OEM／手柄路径时，正例须使用现行能力库能识别的完整厂商、型号和设备身份，并在实际策略入口确认分类结果。只设置 family 或使用不完整型号不能证明走过该机型路径；不支持机型的拒绝结果另记为负例。按原场景补必要身份输入及断言，保留旧失败与真实覆盖范围，不因此增加 ID、minimum、发布门或重跑无关整组。
- 模拟信号须到达当前实际事实来源。普通快照发布不等于有效意图变更；优先复用原生产 API 及原锁注入相应输入，并注明是边界输入还是完整入口。遗漏原观察节拍时沿原时钟只推进到已安排的观察点，不改生产截止或额度，不循环推进到通过。
- 生成切片按名称、原源文件、位置、字节和实际编译引用校验；新切片接入时同步原父合同，避免沿用过时数量误拦。完整生产者的用例数来自实际登记和原始结果，局部汇总不能隐藏新增用例的失败。
- 提取源与实际编译输入分别登记。只取片段的文件保留原文件身份，依赖闭包覆盖片段实际使用的输入；不得递归未参与编译的整份宿主 include 后要求无关模块重跑。实际编译器发现的未声明输入必须拒绝。
- 正常组完整执行一次；mutation 子进程只执行能证明该负例语义的原断言及必要前置，明确报告选择范围和数量。不得每个负例再跑整套无关正常组，不得把定向负例称为全量通过；原负例的观察窗口和失败条件保持，夹具外层执行预算按“耗时、覆盖及协作”评估。

## 2026-10-30 用户授权的持续优化

用户授权在下次发布前尽量完成夹具整改，非紧急，优先服务当前bug任务；CPU优化与HC升级继续保留专项，不阻塞发布。默认发布不展开优化／HC整轮；必要缺陷回归按具体原ID与实际影响选择。所有新证据仍在G项目核心层，不恢复D根轮次。

当前 `Run.ps1 -Optimized` 的单次统一墙钟上限1800秒，预算在该次父子、变体和重试间不重置。任务初始和追加时间由 AI 按上述授权评估；原业务时限不因夹具预算调整而放宽。源码漂移、超时、缺依赖及未执行分别记录，不能用旧PASS或缓存引用冒充本轮通过。经核心Run.ps1调用的旧域也共享同一预算；绕过核心直接调用底层脚本不能宣称享有该预算。旧域退出码和参数保留，进程退出0不是全部行为验收。

优化只更改原选择、准备和执行机制，复用原有效断言／负例；每项改动用有界定向回归验证，不为测试优化再默认运行完整产品门。模块最小入口必须确实属于所指能力，不能用壁纸覆盖标成Decky生命周期。

必要发布bug采用显式BugPlan（原ID/缺陷理由/purpose），禁止自动填整域或把优化任务标成必要bug。发布器仅在显式FastRelease+ReleaseBugPlan时，于Build后、Package前执行一次原回归；默认快速发布保持完整夹具NOT_RUN。空/纯专项计划单记NOT_RUN_NO_RELEASE_BUGS，不能作为PASS。现场证据与当前真实缺陷清单未交接时，不填虚构条目。

原夹具包含软件与现场来源时，可提供明确的软件范围复用原场景；完整默认范围和有效现场断言必须保留。软件范围须在回执中声明现场NOT_RUN，不得接受该回执作为原完整范围通过。迁移历史输入须绑定显式路径和SHA，缺证不重建；例如sleeptypes默认all与显式TypingScope=software各自计账。

外层退出码必须与失败/超时/未完成结果一致。结果缺失或坏schema不得回退为成功计划；兼容原合法结果形态，不能为格式统一增加误拦。旧域原非零退出与源码漂移分别保留。子进程启动异常、非零或超时须在解析成功日志前拒绝；既有或本次成功样式日志都不能覆盖失败。每次调用的源码、对象（如MSVC `/Fo`）、可执行文件和日志使用可验证的本轮owned路径与工作目录；不凭文件名删除历史或源码根目录产物。源码顺序断言使用完整函数边界，并先确认所需锚点存在，不能用固定字符窗或`-1`位置比较证明消费。

原单项上限、AI 评估后的本次计划上限与本次有效超时分开记录；需要调整夹具执行上限时按上述授权先登记并由实际执行器落实，不倒改历史。有效超时可因共享预算余量缩短，但不得超过本次执行器接受的单项上限或父级剩余额，不要求有效值恒等于计划上限。仅对跨JSON/报告的耗时记账比较采用明确的小精度容差（例如0.0001ms），实际deadline、预算上限、退出码、业务断言和身份哈希不得因此放宽。封存复核自身的误拦应留证并纠正，不为格式或精度重跑已验业务。


缺陷计划列出的每个原ID都必须在所选profile中可用并可解析；不能过滤掉必测项后放行剩余结果。计划的profile=full只扩大所列ID的可用范围，不能暗自扩成完整验收。显式计划候选输入传到原消费者，路径及参数冲突拒绝，沿用原成对／哈希校验；不允许计划指定程序、任意命令、输出目录或预算。空／纯专项计划不准备专项候选环境。

后续优化先给同范围成本证据，再改具体重型家族；正常组、负例定向子集、编译复用、同批共享及跨批缓存分别说明。没有新增行为就不新增永久ID／父门；没有可比整套证据就不宣称完整验收整体提速或30分钟内覆盖完成。退出销毁与持续功能有界自愈断言继续保留，用户OFF／fatal OFF不能被恢复机制复活。

<!-- FAULT_READ_OBSERVATION_AND_ACTION_BUDGET -->
业务派发、写入、进程重建等恢复动作仍受原次数和期限约束；只读观察不能退款、续订或重放这些动作。两次快速读取窗口结束，不等于永久禁止后续故障事实观察。
持续功能在当前可见需求有效、原读取仍有真实partial或临时未Ready故障时，允许复用原唯一readRecovery计时器，按已有退避到封顶低频继续观察；封顶的是退避级别、并发与资源，不是要求两次后永久灰住。对应owner最多保留一个计时器及一个在途快照批次，批次内原独立reader并行保持；重复demand、snapshot请求和通知不能绕过退避或累积任务，不为每控件另建timer。
健康、预期禁用／不支持、隐藏、OFF／fatal OFF、退出和peer或代次结束时取消当前观察。初始化或电源未准入不能借观察越权读写owner；旧epoch／demandEpoch／lease回调不得消费新任务或复活已销毁功能。读回成功只恢复当前事实和原准入合同，不把unknown、last-known显示或连接健康当成硬件写许可，不重放旧点击／写入，也不重启Steam。
夹具应复用原消费者与内存时钟验证超过快速窗口的恢复、持续故障封顶与取消，保留健康零轮询和业务零重放断言；模拟时钟不证明实机时延或CPU收益。确需增加夹具时间时按“耗时、覆盖及协作”由 AI 评估登记，不因观察可持续而增ID／minimum／父门，或重复运行同一正常集合。
<!-- /FAULT_READ_OBSERVATION_AND_ACTION_BUDGET -->


## 新夹具接入的固定约束（2026-10-30持续执行）

- 唯一源码仍是Mainline实际Git根`G:/YeManCC-Work/Mainline/YeManCC-source/YeManCC`中的原登记和执行器。不能从旧Backup整体回灌；先核对新主线、当前源和候选身份，历史PASS不转成新版PASS。
- 优化入口在计划和执行前检查整个声明登记：任何重复原ID均拒绝，不能由Map后写覆盖前写。每模块minimum固定1～2个不同原ID，未知ID、模块内重复、超过2项或空最小集均拒绝；配置不能把上限改大。跨模块可以引用同一原ID，运行计划合并一次实际执行。完整模块和专项仍可按明确需求选择，不通过扩大minimum偷加默认成本。
- 新夹具先交接已有原ID／所属模块、与已有场景的复用检索、确切新增行为、源码／工具／载荷输入、原预算、实际耗时原回执、父子执行关系和未覆盖范围。优先扩展原场景或参数；仅换名字／轮次／机型却无新增行为的复制不接入。没有新覆盖就不建永久夹具，也不把临时诊断升级为发布前置。
- 同批同身份执行一次；共享须引用真实回执，不能只凭父门名称。原负例和退出／恢复断言保留，负例缩小范围需说明必要前置与所选断言；不能每个负例重跑无关正常全套。
- 单次运行沿用核心入口实际共享上限1800秒，包含原准备／编译／子进程，不因新夹具、变体或重试静默重置。初始预算、追加额度和必要后继续测由 AI 按上述授权评估登记；达到本次上限时保留原终态和累计费用。没有可用耗时证据的新增重型场景先独立定向执行，不自动加入minimum或发布。真实功能缺陷的必要回归仍可显式选择；HC升级与CPU优化专项不自动成为普通发布条件。
- 新增交付统一进入原任务／能力索引，保留失败回执；优化入口直接消费同一份更新后的原登记，不维护第二份可执行用例清单。接入检查与语义复用复核是两层：机器拒绝ID/最小集结构错误，AI须核实新增覆盖和实测成本，不能声称机器已证明所有同义实现都不重复。


## 完整发布共用预算（2026-10-31）

显式`tools/publish.ps1 -FullAcceptance -FixtureBudgetSeconds 1800`创建一份发布夹具会话。灯光原消费者、Decky Build／Package／Verify共用累计最多1800秒；GitHub托管FullAcceptance在Build后的七项原pnpm回归及Package后的安装链也必须消费成功BUILD绑定的同一会话，仅允许原八项固定测试名，不得在会话外裸跑、另领预算或因重复请求再次执行。正常产品编译与打包另记，不混成夹具提速。灯光保留原240秒上限，原正负例、payload／源码门和失败不删。直接FullAcceptance Build在未继承会话时初始化；独立Package／Verify从已通过BUILD回执恢复原会话，缺会话证据即明确拒绝，不能另领30分钟。

同会话不重复执行同阶段，失败／超时／未完成锁不自动重试或重置预算。预算只负责限制原测试及拥有的子树并保存原件，进程退出0不证明完整产品验收。原阶段记录各step的实际墙钟和失败；到限未完成保留TIMEOUT／缺证，禁止标整套PASS。普通导出与FastRelease仍默认NOT_RUN；HC、CPU专项不自动加入。完整链当前没有等覆盖前后实测，不把小预算控制通过宣称全量30分钟完成。


## 父门原baseline仅执行一次（2026-10-31）

全局原baseline与persistent父门同时选中且原入口/参数/预算合同匹配时，原runner延后独立baseline，由实际父门先生产一次。当前父门的实际返回对象、时段、源码/工具、原raw及元数据必须先校验；只为已经完成的父门范围写引用上下文，不能把尚未结束的global Full写成通过。引用后仍沿原独立baseline登记检查全部结构化结果（当前18份）。

引用行单独记SHARED_REFERENCE、executedThisRun=false、actualPassedThisRun=false；验证本身的耗时与原生产者耗时分开。父门失败、缺证、时段或SHA不符、引用文件冲突、共享余量耗尽都不得再自动补跑一份baseline。单独选择baseline、明确阻塞或不匹配的原合同保持原行为，不能因名称相同擅自省略。当前19个轻量控制分18+1实际验证，旧循环的惰性失败场景配对证明两个进程启动变为一个；这不构成完整父门正向验收或完整30分钟提速证明。


原完整发布的decky_update_recovery_selftest是纯转发alias。现由persistent父门按原480秒／baseline240秒预算执行完整原生产者，发布required step延后核同批process/raw/source/tool/完整参数/时段/11声明环境/metadata并标SHARED_REFERENCE，新生产者0。alias SHA未审变更、父门FAIL／INCOMPLETE、旧跨轮、参数或负例来源不完整均拒绝共享。owned组件原同批共享保留，Package不重复生命周期。

原需求不能被删除或直接标PASS：父门失败时延后项保持NOT_RUN_DEFERRED_TO_PARENT。单独reference验证有实际耗时，但不是原业务实跑或缓存通过；其日志与原生产者分开计数。已有同源原正常／坏例才可共享，不按名称静态删门。软件固定场景必须接齐当前生产的changed和stable mode回调，原4秒／20秒业务时限保持；必要的夹具父预算调整按上述授权由 AI 评估登记，不能代替实际接线修复。


2026-10-31 包维护的同批共享：原 `decky-package-maintenance` 保留为发布要求，由 persistent 父门中原 baseline 执行同一完整生产者一次。普通32项与三个原故障注入负例保留，不以缩小范围替代去重。父门及全局最终通过后，原 `release-baseline-reference.mjs` 一次验证同时供 recovery 与 package-maintenance 两项引用；验证墙钟只记一次，包维护引用不启动第二个生产者、不计新增实际PASS。父门失败时两项保持 `NOT_RUN_DEFERRED_TO_PARENT`。

包维护生产者另记录原 process/result/stdout/stderr、真实cwd、有限声明环境、编译authority文件列表和三份原负例FAIL的路径/大小/SHA256。共享核对精确原参数与30000/25000/5000ms预算、当前时间范围、源码/工具无漂移、完整普通项、三次语义拒绝及子Job回收；不能只凭外层PASS、同名脚本或工具数量共享。WinPS无选择参数的空串与null按同义处理，真正的筛选参数仍拒绝。原嵌套命令的NonInteractive及完整参数必须匹配；与旧外层不同的工作目录/ArtifactRoot只作已审自有输出与无关环境处理，不把旧记录缺失的身份补造成新证据。

旧回执没有新增包绑定，不回填历史；父门INCOMPLETE也不能转PASS。此次去重仅减少一份重复的原包维护调用，不声称完成整链提速或全量30分钟通过。普通导出默认、HC/CPU专项、模块minimum及业务ID保持原规则。


## 原 binding_cancel 的同父共享（2026-11-03）

原 persistent 父入口与 V1/V2 同选时，原 legacy 源码由 V1 编译、执行一次。父入口延后核其实际证据，V2 只执行自身 typed 编译和 native；单独运行 V2 保留原四条执行记录。共享行必须标 `SHARED_REFERENCE`、`executedThisRun=false`、`actualPassedThisRun=false`，不得造两条 legacy 进程或把 V1 诊断 FAIL 改成 PASS。

共享只接受当前父调用、已结束的实际 V1 进程、精确参数、源码/工具/编译图/原始结果和完整环境身份；仅自有 TEMP/TMP 路径允许规范化。私有观察 overlay、跨轮引用、缺当前父上下文、任意输入或环境差异均拒绝。V1/V2 各自完整 typed 场景、负例、所有权和原时限保留；原父完整链及 244 项验收必须另有真实成功回执，局部共享通过不能扩大结论。

来源声明须与实际输入闭包一致，不能只更新生产器或让硬编码数量与严格集合冲突。当前 V1 声明已按实际 63 项接齐；清单中的数量变化不授予超集豁免。

计数合同从实际循环判断：V1 第二次冷校准会在句柄仍未归还时继续观察，稳定样本可超过十。消费者核对真实样本尾序与原句柄/1500ms条件，不能把十次最低稳定要求当作上限；校准 FAIL 保留。修正消费者先复读同一原始证据，新源码身份的生产实跑另列，不回填旧原件。


## 实际启动链与私有构建环境（2026-11-04）

编辑/准备脚本与后继运行有依赖时，分成顺序工具调用，或在PowerShell每个原生命令后显式检查 `$LASTEXITCODE` 并在非零时停止；不得只假设 `$ErrorActionPreference=Stop` 能阻止后继原生命令。前置断言/补丁未写入时禁止启动标作候选的控制。已误启动则保存未改源epoch、原失败与实际费用，不退款或覆盖；纠正后先核新源SHA，再按上述时间授权登记预算并有界运行。

工具预检查必须匹配真正入口的解析层。原入口经 cmd 的裸 `where cl.exe` / `where rc.exe` 时，PowerShell Get-Command 或绝对 where.exe 成功不能替代该入口已可运行的证据。先核固定所需工具、SDK include/lib 与编码；明确存在的前置失败只修相应私有配方，不为环境定位重复主程序编译。此次长 PATH 的精确对照与两次 pre-main FAIL 保存在核心层 FormalCandidateBuild-20261104/EnvironmentDiagnosis、Attempt-001/002；后继不得删失败或把准备失败算 C++ 语义拒绝。

构建环境只对拥有的子进程应用，优先使用有限、已验证的必要工具目录，记录实际顺序、工具身份、PATH 字符数/项数及必要环境；不持续追加轮次 dotnet-home 等路径，不改用户全局 PATH、注册表或其它聊天环境。日志默认只输出长度/项数与所需工具 pin，不把完整累积环境反复打印。缺工具必须明确失败，不盲剪当前确需依赖或静默换编译器。

Python/Node 已能直接传程序与 argv 时，夹具编译和运行优先使用独立精确参数，避免把正确参数再拼进 cmd 字符串产生第二层引号问题。若原产品脚本确为 batch，保留它并校验原调用层；不能用惰性测试、私有重写脚本或语法错误替代原产品编译。

受影响步骤恢复须保留第一次退出/语义结果、原源码工具身份和累计费用。失败即停后的 AI 协调续作，须先查明具体失败原因，并有真实配方/源码修正，或经实测确认的估时不足依据；按上述时间授权评估原余量及必要追加额度，登记一次有界 deadline。无须为所需时间另请用户确认；原失败和费用保留，不静默重置原 cap，不在没有新依据时循环重跑。没有进入编译的启动拒绝不能宣称源码不支持；私有源码模型通过不能移交成原注册 case、完整 native 或现场通过。已有同源实际业务结果只作引用，引用检查费用另计，不为封存再生产。

Build-only 的真实 BUILD-IDENTITY、普通 Package、完整 Full 与现场安装分别记录。后续主线变化使旧包与当前来源不符时保留旧包为原 epoch 证据，按原 source gate 拒绝当前安装；不重标身份、不回滚别人的源码、不用 partial core 布局绕原完整安装事务。下一次 native 编译与必要的完整源码批次合并计划；不能把“已保留 native 证明”误写成“正式入口已经具备缓存跳过”。本节不新增默认测试、ID、minimum 或发布等待门。


## 显式发布整次预算（2026-11-04）

正式 `tools/publish.ps1 -FullAcceptance -FixtureBudgetSeconds N` 现在把原完整发布函数放进既有 owned Job 守卫，整次调用与原内部夹具会话各保留自己的账。N 为 1～1800 秒；整次截止时间从入口准备开始，包含正常 Build、全部原夹具、Package 及显式要求的后续阶段，不能把三个子阶段各算一个新的30分钟。嵌套进程和阶段时间不重复扣账，也不得凭剩余夹具时间让外层正常构建无限执行。

原发布正文保持一份，由固定生成脚本导入并执行；无继承 worker 环境标记绕过。请求绑定原源码、固定参数、原 owner PID/启动身份和一次消费文件，已开始或失败请求不重用。原必需检查、负例、阶段顺序、source/tool/payload准入与原内部一份fixture会话保留。原步骤失败停止后继；超时返回124并回收所拥有进程树，不自动再调Build/Package或再建新session。

普通/Fast路径不进入整次Full守卫、默认夹具NOT_RUN不变。完整运行范围须已获用户授权，其所需时间由 AI 按上述授权评估，无须为时间另行确认；工具接线和惰性流程控制通过不等于真实产品Full通过。控制只扩既有publish-control callback，没有新增默认ID/minimum/父门；对应证据在核心层 FullInvocationWallBudget-20261104/LocalImplementation。完整实际成功、设备/现场/部署结果必须分别核原件。最终不可抢占IO尾部的严格截止证明不由惰性3秒样本推断；守卫的实际原件和完整实际回执继续保留。


## 虚拟手柄回收优先（2026-11-05 用户要求）

后续夹具请求积压时，优先分配独立任务处理虚拟手柄的回收与生命周期：OFF/退出、父进程丢失、切换/睡眠取消、部分初始化失败和迟到旧回执，核对自有进程、会话、目标与句柄归还；恢复仍须当前代次准入及单一输出所有者。旧资源尚未确认归还不得用Ready、成功Stop命令或自愈重建冒充回收完成。已有正常接续、关闭不重启与失败记录继续保留。

夹具守卫的 `jobDisposed`／根进程退出与实际归零分列。当前资源证明须绑定真实 Assign 成功、被保护子进程已退出，以及关闭句柄前查询到自有 Job 活动进程为零；空 Job 的零不能替未归属的工作进程签回收。旧 schema／关闭回执不倒填新证明，Job 零也不代表产品句柄、虚拟目标或设备权限已归还。清理沿同一 deadline 剩余量有界执行；未单列 reserve 时只使用真实剩余时间，不能另领截止。根进程原退出码与清理用合法 DWORD、强制回收、查询／关闭错误分别保存。

先收紧原消费者的实际场景集合和原结果一致性，再补有证据的行为缺口。核收按原场景名/唯一性/语义终态，不只看数量或总PASS；合法顺序变化不单独判失败。保留原断言、负例、时限及全部原件；不得新增重复父门、无限扩大全局ID/minimum或自动发布前置。纯回执校验控制只证明消费者拒绝缺项/重复/错名，不能代签原native/managed实跑或设备释放。独立任务明确互不重叠的写集与预算；不重开已封存的执行账。


## 原生消费者缓存准入与证据完整性（2026-11-05）

大型父夹具的源码提取锚点、实际生成include成员及明显接口形态先在首个重型producer前准入，避免跑完已知长子组才发现静态断线。生产者新增生成include时，原编译图、父层消费图与来源证明必须同步补齐，按精确路径/字节核对，不加入任意生成文件白名单。产品已统一入口时，应编译实际统一函数并保留原生命周期断言，不把旧源码布局当能力合同。

失败后优先只续测失败及尚未到达的阶段，复用前核清原正例来源、工具、原件和隔离边界；这类定向续测单独标记，原父FAIL与原时限保留，不能拼写成一次新的完整父PASS。不得为取绿关闭/WX、减真实观察窗口或从头重跑已证且来源未变的长子组。


证据收集只把原测试声明的源码、编译产物、原始结果和回执纳入证明。对明确隔离的子进程USERPROFILE根，未被业务断言消费的Windows AppData临时状态单独记录排除；不得按任意目录的AppData名称全局跳过。源码、回执、编译输出和profile根本身的重定向继续拒绝，排除记录随原输出固定。

原FAIL/UNKNOWN等非成功终态可在完整输入身份不变时引用，不要求失败运行生成成功专用清单；已有输出仍须固定并复核。PASS继续要求原完整成功清单、原断言和负例。使用main来源投影时，失败引用另须原完整main哈希一致，不能借成功投影证明跨来源沿用失败，也不得因缺成功清单而无条件重新编译失败组。


原生夹具不得只填`closureComplete`/`toolClosureComplete`，也不得加入纯Node白名单。先固定实际编译器/SDK选择和子进程有效环境，或将全部动态选择与脚本链纳入可重算身份；继承环境与未声明的默认版本不得改变实际执行。输出路径需在编译前校验原生工具已验证的长度/所有权类别；不把每轮随机目录名塞入身份而令所有缓存失效。

缓存沿用原identity/selection机制与原ID，只为已审阅消费者刷新只读描述符；不唤醒其它延期工厂、不扩张minimum。存在嵌套原始结果的消费者必须声明原输出清单并核对其全部raw、日志、编译产物身份；缺失、改变、越界或未声明输入均拒绝引用。原FAIL和UNKNOWN不可用父层PASS掩盖。

闭包实现变化后，取得一次对应新来源的原正反基线；再次同身份调用须实证`CACHED_REFERENCE`、零producer/编译、`executedThisRun=0`及`actualPassedThisRun=0`。不能把旧来源回执重新盖成本轮执行。普通导出默认NOT_RUN、完整验收原覆盖/生命周期/单份总预算保持。分别记录执行累计与分析/协作的端到端耗时，不以短子进程耗时代替整个任务时长。

涉及多模块单文件（例如`native/main.cpp`）时，先用原消费者的实际提取／生成代码核对受影响范围；正例和原语义负例的完整编译输入、模板及非主源工具／依赖都须比较。逐字相同只登记原覆盖范围的来源等价证据，不冒充本轮实际执行、正式缓存命中或完整新主线通过。尚未接通并验证源码投影合同前，原整文件身份门保持；不能通过忽略main变化、替换旧raw哈希或复制PASS省时间。对移动中的主线限定观测快照次数，达到限额后保留各来源与未验收项，不为整理记录持续重编译追赶。
