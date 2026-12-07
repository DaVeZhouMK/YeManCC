<!-- DECKY-CURRENT-RECOVERY-SCOPE-20261112 -->
## 当前规则与历史回归的边界（2026-11-12）

本文件后面的日期段落保留各自当时的策略和验收范围，不能用旧段落覆盖用户后续批准的分级自愈。当前实现以主线 `AGENTS.md` 的 Decky 全局恢复/新构建恢复例外、`native/decky_sidebar_recovery.h`、`native/decky_sidebar_manual_repair.h` 和 `main.cpp` 的 `connectionHealth`/`connectionStep` 为准。

普通 `Origin::Automatic` 仍不能借用手动修复接口重建界面，原 `repair-auto-ui-negative` 有效且必须保留。用户后来获准的高阶恢复使用独立的 `FinalCleanup`（页面重建）与 `ReopenBigPicture`（关闭/重开大屏）入口：Decky ON、当前已验证大屏确实不可用时，原工作线程按阶段失败/回执和持久额度升阶；该例外不扩大 CSS、普通 Steam 启动或整个 Steam 进程重启权限。

镜像接通不能单独结束恢复。当前健康同时核对认证镜像、官方后端、菜单挂钩与当前插件客户端；已提交的新共享健康结果唤醒原线程，三个点打开时复用有限状态检查。源调用接线、原生线程组件、完整原生构建、配套包和实机画面各有独立证据，不能相互代签。

新实际构建仅在原额度不足、构建来源已验证且原主备记录一致时补页面/大屏各一次；同构建重开、睡眠、重装和已观察版本回滚不退款。当前官方 Windows Loader 的 `restart_webhelper` 返回成功占位值，不能用它的“正在重启”文本或 RPC 成功当成实际恢复。

本次仅订正文档索引，不改变原测试 ID、断言、负例、预算、默认选择或产品代码。持续项目仍是 `Docs/Research/Sleep/SteamNonSteamRecovery-20261011/STEAM-SLEEP-EXECUTION-BASELINE.md` 及同名 JSON；完整配套包和真实 S3/S0、离线/换号、额外次数实际派发与可见界面仍按各自原件验收。
<!-- /DECKY-CURRENT-RECOVERY-SCOPE-20261112 -->

### OFF 与退出单项

2026-12-02 当前来源定向复测：`native.exit-and-ready-batch` 实跑 4/4，外层 22.361 秒，含一次原生编译 14.062 秒、原生执行 1.596 秒、桥接消费者 0.618 秒。147 项源码与 1,458 项工具绑定前后相同，外层 Job 自然归零。原件为核心 `Evidence/DeckyParentMigration-20261023/exit-ready-current-KQ0fy9/n/result.json`；其余时间为准备、守卫及证据处理，不与子阶段重复累计。结果不覆盖完整父组或真实睡眠，输入身份不变时不为刷新时间重复跑。

同时复测退出和当前代恢复时，使用 `--native-case native.exit-and-ready-batch`：共用一次原生编译，保留 OFF、迟到回调、原生 Ready 和桥接 Ready 四条原用例。单独复测仍使用原入口。编译上限 60 秒，原生与桥接执行各 45 秒，组合外层 165 秒；不加入最小集或发布门。2026-12-01 组合实跑 4/4 通过，外层 25.085 秒；此前分别运行两个定向入口合计 46.870 秒。原件见核心 `Evidence/DeckyParentMigration-20261023/exit-ready-batch-1796132794877/n/result.json`。不替代完整父组或实机验收。

当 OFF 与迟到回调都需要复测时，使用同一入口的 `--native-case native.exit-off-and-late-callback-pair`。它共用一次编译，只执行下面两个原场景，按原 ID 分别记录结果；原编译上限 60 秒、原生执行上限 45 秒不变。不替代任一独立入口或完整父组。2026-12-01 实跑 2/2 通过，编译与执行合计 15.633 秒，对比分开运行的 34.108 秒。原件见核心 `Evidence/DeckyParentMigration-20261023/exit-pair-20261201-200241034/result.json`。

沿用 `current-parent-native.mjs` 的有界定向入口：传入 `--native-case native.explicit-off-and-fatal-off-veto-late-wakes`，并指定 `--evidence-dir`（核心 `Evidence/DeckyParentMigration-20261023` 下的新目录）及 `--workspace-dir`（对应 `Workspace/DeckyParentMigration-20261023` 下的已有空目录）。编译上限 60 秒，原生执行上限 45 秒，外层可按本轮 130 秒安排。只运行原 OFF 用例，不调用消费者或父组，不加入 minimum、普通导出或发布门。

该用例同时检查用户 OFF 与故障 OFF，要求迟到请求不能新增启动，且自有进程、句柄及待处理 I/O 在退出前归零。2026-12-01 定向运行耗时 23.733 秒，两个分支各拒绝 80 次迟到请求、额外启动均为 0，自有资源和外层 Job 均归零。原始回执见核心 `Evidence/DeckyParentMigration-20261023/directed-off-20261201/n/result.json`。这是软件模拟，不替代可见 UI 恢复、真实睡眠或实机验收。

同一入口改传 `--native-case native.late-actual-recovery-callback-after-exit`，只运行退出后在途回调场景。2026-12-01 定向运行耗时 27.819 秒：8 次迟到回调交付，40 次迟到请求被拒绝，额外启动 0，自有句柄、待处理 I/O 和 Job 进程归零。见核心 `Evidence/DeckyParentMigration-20261023/directed-late-exit-20261201/n/result.json`。本项不替代 OFF 分支或完整生命周期验收。

同一入口可用 `--native-case native.crash-budget-cannot-renew-on-recovery-or-unknown` 只核崩溃预算。2026-12-01 外层 36.412 秒，编译 14.345 秒，原生 16.167 秒；恢复/未知状态未续预算，明确重启授权与会话切换复位仍通过。证据在核心 `Evidence/DeckyParentMigration-20261023/directed-crash-budget-20261201/n/result.json`。不触发消费者、完整父组与发布门。

<!-- DECKY-HEALTH-REVERSE-20261031 -->

## 2026-10-31 Decky 反推复测：监视成本、漏检与重连接续

本节是下方离线修复记录的后续，历史回执保持原样。本轮修复自有 health observer 与 bootstrap watch，官方Loader原字节不改，无新运行时EXE、无部署或Steam重启。

真实Chromium中，1200个游戏子树、160次祖先主题样式更新，使旧observer额外向下查询160次。改为保留原上限4个官方错误页引用，普通属性变化只检查自身/包含关系；仅新插入子树做发现搜索，相同压力下查询0次。移除旧错误节点也会刷新缓存，补上“仅删除事件使可见错误页进入前4范围”的漏检。原21项及新增3项DOM回归24/24，网络/单插件/隐藏错误仍不能全局关闭。

同一run的health保持一次性报告。旧通知若随CDP连接丢失，重新接入时原watch只等新事件，会漏掉已经存在的致命错误。现在每次已验证上下文接入后只读一次现状，复用原owner/run核验与terminal正常关闭；健康时零轮询。读回之后发生注销或新bootstrap时，关闭表达式会在实际页面内再次核对run/revoked；明确返回false不发送故障OFF，账号变化继续走原非致命传输恢复。原停止预算/退避/崩溃保护不变，不自动重建Steam界面。

当前原生真实回环CDP69断言、精确原生注入/关闭表达式15项、原typed Runtime42项及原源码门通过，均有修前失败。原测试ID与发布消费者复用，无新增父门。未跑整包FullAcceptance、未链接完整产品EXE，上一轮完整main对象回执属于旧快照；本轮是当前原生消费者编译及功能回归。实际掌机CPU降幅、断网冷启动与睡眠唤醒仍未实测，不能将受控复现认定为某份历史日志的唯一根因。

证据：Testing/YMCC/Evidence/Decky-Health-Reverse-20261031/REPORT.md、RESULT.json、SOURCE-CONFORMANCE.json。

<!-- /DECKY-HEALTH-REVERSE-20261031 -->

<!-- DECKY-OFFLINE-IDENTITY-20261031 -->

## 2026-10-31 Decky 离线会话准入与社区问题的当前修复

本节续接下方 DECKY-ROG-INCIDENTS-20261031 的历史快照，离线账号缺口已完成当前源码修复与定向消费者验证；下方“尚未修复”描述保留为当时结论，不代表当前源码。未部署、未链接完整安装 EXE，ROG 实机断网冷启动、睡眠唤醒仍待现场验证。

群友包已证明 Steam Start offline/Success 后 YMCC 仍以 steam-session-unconfirmed 拒绝；联网才启动 Loader。当前 native/decky_sidebar_session.h 只在注册表 ActiveUser 为 0 时，从已验证 PID/birth 的共享 ui.mode.get 消费当前 Steam UI 账号，并要求原生 CurrentUser 回调与同一 UI SteamID 两次读取一致。账号仍必须是非零 uint32；没有从历史登录/目录猜账号。异步回调尚未到达时，复用原合并共享读取接续，不增加独立轮询。

worker 严格解析可选 accountSource=verified-steam-ui；原五字段在线身份继续兼容。进程/出生时间/根目录/用户/Windows 会话的原校验保留。注册表为 0 的特例只接受该类型化来源；子进程在写入 mirror 凭据前独立核对当前页账号。切换账号或退出登录即时移除旧凭据，旧请求不重放，走原传输恢复重新核验；相同账号离线转在线保持连接。用户 OFF、已核实致命 OFF、五次崩溃保护、3200ms 归还和45秒原进程预算不变。

社区 #615 的离线冷启动反馈仅作为交叉线索，Windows 当前账号准入缺口有独立日志与修前失败，不能声称所有 Linux 无网卡触发点已修复。#976 更新后旧 activePlugin 的当前消费者缺口已复现并修复：仅用户正在看 YMCC 时，在唯一正确新构建就绪后调用官方公开 setter 一次刷新该面板。#975/#983 Python 后台 EOF 自旋仍属于官方上游；YMCC 插件为 passive、无 main.py，不创建该后台。#985 先删旧版的风险复测了现有 YMCC 包暂存/哈希/备份/回滚；#984 第三方商店下载计数卡住仍未修补上游。官方公开 v3.3.1 原字节保留，只走 YMCC 整包更新，不新增运行时 EXE。

当前原 Runtime 42/42 含精确提取 main.cpp 的离线准入、计划和诊断接线，原验收器及漏掉必需用例的反例有效；当前 main.cpp 完整优化对象编译通过。原生产 JS 116 项、实际 Chromium DOM 21 项、原生 bootstrap 表达式12项和前端更新37断言通过。禁外部 HTTP 的真实 Windows 回环 broker + 原生产 Client/Host/Relay 完成两次监控意图、回执与状态回传、同包重传去重和资源归还，业务 IO 为内存替身，不能当真实 Steam 断网验收。

保留历史 FAIL/UNKNOWN：旧商店自测调用已移除的独立 Loader 更新 API，53/63；旧完整 Host 夹具仍断言已删除的大功耗核心/旧配置字段，未改断言以放行。它们不计全量通过，FullAcceptance=NOT_RUN。详细执行范围、当前源码哈希、社区处置及交付缺口见 Testing/YMCC/Evidence/Decky-Offline-Identity-20261031/REPORT.md、RESULT.json、COMPLETION-AUDIT.json。

<!-- /DECKY-OFFLINE-IDENTITY-20261031 -->

# Decky 持续能力生命周期候选（2026-10-22）

独立 adapter ID：`plugins.decky-persistent-lifecycle`。导出函数是 `getDeckyPersistentLifecycleAdapters(repoRoot)`；不修改 runner、catalog、registry 或原 `decky-update-recovery` 目录。公共门依赖为同级 `../capability-lifecycle/index.mjs`，由主代理维护。

本候选执行真实产品消费者，边界上的 Steam/电源/IPC/socket/设备信号采用内存回放。原生只启动本次编译的测试镜像自身；生产 Runtime 实际创建 Job、子进程和 worker event，并执行关闭。正式 Loader 仅校验字节，不执行。

## 分类与实际证据

| 子链 | 分类理由 | 实测资源和事件 |
| --- | --- | --- |
| `native/decky_sidebar_runtime.h` | 用户 ON 后跨 Steam/transport/Ready 事件保有所有权 | 真实自有 process、Job、worker event；退出调用返回后的 worker join 和句柄关闭；崩溃/关闭后请求消费 |
| `src/bridge/deckyMirrorHost.ts` / `deckyMirrorRelay.ts` | 订阅跨多次业务状态变化存活 | 原 fixture 的 IPC、game、fan、schedule、watcher 计数；`power.pending` / `power.resumed` 的实际快照推送 |
| `decky-plugin/src/mirrorClient.ts` | 显示/被动需求期间保有传输及恢复状态 | 内存 socket 边界上的实际 client，虚拟时钟恢复 timer、关闭后的保存回调投递 |
| 各次 performance 写请求 | 单次动作，属于持续父能力的写入边界 | 睡眠态由正式 client 和正式 relay 拒绝；未发生内存 owner 更新或重放 |

父能力 `plugins.decky` 因实际持续资源和跨事件行为声明为 `persistent`。这不是对全部设置按钮分别宣布持久性。

## 执行

从已包含本候选、公共门和原产品源码的固定副本根运行，证据目录须全新且在源码树之外。Windows 路径应尽量短，原 native no-IO 测试会自行派生较深的路径。

```powershell
node tools/ymcc_sim/global/decky-persistent-lifecycle/run.mjs --evidence-dir D:/owned-evidence/r1/decky-persistent-lifecycle
```

当前候选尚未登记到共享 catalog，因此不能把 global `-Tests plugins.decky-persistent-lifecycle` 宣称为已可用。主代理可决定如何引入返回的 adapter；此任务没有做登记。默认执行会保留原 `plugins.decky-update-recovery` 的整套场景及其 240000ms 原预算，然后执行原 sidebar 自测和本候选探针。原场景的行为负例仍由原生产者原断言判定，缺 terminal 回执不会算检出。原场景失败会继续运行本次具名探针，且总体保持失败。

`--baseline-result <已有原场景result.json>` 仅供复用同源码的原场景原件：必须原件 passed=true，且逐项重新核对原件全部 sourceInputs SHA；来源和原件 SHA 记录在结果中。正式交付的默认整套命令没有使用此参数。此参数不复用新增生命周期结果。

## 新证据及拒绝条件

结果包含原始 `cases`、`sourceHashes` 字典和带公共门 `contractFingerprint` 的 `lifecycleEvidence`。每项 observation 只指向一个实际执行/聚合 case，聚合 case 明列 componentCaseIds。源代码、输入故障及实际测量分别保留。

- `destroyOnExit`：真实自有子进程退出被 Win32 wait 观察；Runtime 持有的 process/Job/event 关闭且 worker 已返回；JS 实际 timer 和 observer 归零。
- `destroyWhenStopStalls`：分别注入 owned `TerminateJobObject` 失败和不响应取消的 binding 回调。前者真实 `KILL_ON_JOB_CLOSE` 兜底不得伤及同镜像的独立 sentinel；后者必须在测量期限内完成撤销并清理，否则 FAIL。夹具最终释放回调只为结束本次测试，不算产品兜底。
- `preventResurrectionAfterExit`：实际保存的 client timer、socket 事件、延迟 attach Promise 及 native recovery API 在退出后投递；新建进程/socket/资源不能增加。
- `explicitOffStaysOff`：原生用户 OFF 与正式 fatal policy + fault OFF 都投递迟到事件；OFF 不要求控制器监听销毁。其余资源清理证据是额外测量，不扩大公共门对 OFF 的要求。
- `recoverAfterSleep`：执行原 main.cpp committed-Ready 消费段；Sleeping/Resuming 不触发绑定，Ready 只接受一个 generation rebind。正式 host → relay → client 在内存电源事件后自动推送当前 runId / generation 的新 ready 快照；期间写入零、Ready 后显式读取请求零。`maxAttempts=1` 指每个提交 generation 的 rebind 上限，不替换通用连接退避预算。
- `recoverAfterTransientFailure`：一次实际 relay read 异常后，后续 read 边界已可返回同轮正式 host 产生的健康快照。只有自动重试实际执行并消费当前健康结果才能 PASS。另测 source-churn 的原两次恢复预算，不能把该路径的成功替代读取异常恢复。
- `respectRecoveryLimits`：生产 Runtime 实际启动五个快速退出的自有测试子进程；达到原上限后，recovery、unknown 状态和重复事件不能续命，用户 OFF 继续优先。原崩溃自测保留明确重新开启/已验证新会话的合法预算刷新检查。

具名负例包含 `negative.connected-without-ready-snapshot-is-not-health`、`negative.recorded-pre-sleep-ready-is-not-current-generation-health`、`negative.relay-source-churn-exhausts-original-two-retry-budget`。前两项分别实际观察 connected 但未 ready，和回放此前真实生成的旧代 ready 快照；不能计为当前健康。

## 原发布门关联及覆盖边界

既有 `tools/decky_update_release_gate.ps1` 的 Build 阶段通过 `Invoke-Required decky_update_recovery_selftest` 进入 `tools/decky_update_recovery_selftest.mjs`，后者 import 原 `global/decky-update-recovery/run.mjs`。本候选默认执行同一原 producer 字节，并额外执行原 official-loader、safety、client、host、hang、stability matrix 及 native runtime/recovery/health/health_close/crash_breaker 消费者。本候选不等于完整 release Build，也没有执行或修改该 Build 门。

新增生命周期只有在新 adapter 被实际执行、原 case 通过、相同源/候选/公共门 hash 一致且新观测满足合同后才可通过。旧 `BUILD.json` 或原 `plugins.decky-update-recovery` PASS 不能补齐本合同。当前产品缺口必须保留 FAIL；不得为放行而重标分类、伪造 ready JSON 或删除负例。

这是原生 Runtime 与正式 TS 消费者的分组件软件回放，包含真实的自建子进程销毁；不是实际 Steam/Loader/安装版 YMCC 的端到端恢复。host 的 native provenance 来自明确的内存 peer 边界，PID 不是现场进程健康证明。未执行真正电源广播、OS 睡眠、设备操作、官方 Loader/Steam 页面恢复、实物手柄、整包 Build/Package/Verify 或线上最新版本核验。未覆盖的上下文 lease/实际 CDP socket 全进程销毁不能由本探针的资源零推断。暂存目录在 owned Job 故障时可按产品策略保留；报告的资源类别是持有中的 process/handle/worker/timer/subscription，不把保留文件当活资源或当安装产物。


<!-- DECKY-BINDING-GENERATION-CANCEL-20261022 -->
2026-10-22 补入native.binding-cancel-network，直接编译tools/decky_binding_cancel_selftest.cpp：真实Runtime、正式AsyncRequest/CancelSignal、无响应HTTP/WS回环对端，以及仅本轮源码构建的惰性自有子进程，确认1500ms内退出、callback owner释放和晚到恢复不复活。测试代次替换取消由原bootstrap回归覆盖，未改无合作回调原场景或公共acceptance组合；新增具体网络PASS仍不能替代原stalled-stop失败。本轮49项46通过3相关FAIL、公开门INCOMPLETE。主程序取消实现现明确signal旧代token，不新增轮询。
<!-- /DECKY-BINDING-GENERATION-CANCEL-20261022 -->

## 当前生产独立绑定进程补充门（2026-10-23）

`plugins.decky-owned-runtime-lifecycle` 使用未修改的 `tools/decky_binding_runtime_selftest.mjs/cpp`，直接执行当前生产 Runtime、Client、Owner，以及本轮源码构建的惰性 Loader、CEF 和协议对端。原 3200ms 卡死退出界限、测量后才释放阻塞、严格进程句柄相等、无额外读取线程、子孙进程退出和当前 OFF 拒绝条件保留。它是现有持续类 Decky 功能的原生组件，不独立归类为一次性能力，也不替代原全局生命周期、TS 健康恢复或旧回调回归。

`owned-run.mjs` 校验原三项完整 case 身份、原失败、源码冻结成员与哈希、真实编译依赖图、工具声明、自然返回、生成镜像及运行前后源码/工具身份。补充 SDK/MSVC 输入只精确登记于 `owned-tools.json`；原 NoIO 工具门不变。原始 `typed-runtime-result.json` 和 `RESULT.json` 原样保留；公开聚合只可在全部原断言通过且身份完整时 PASS，不能把 owner 资源零、部分 case 或重复诊断成功提升为整体通过。

需要定向复测“致命关闭期间仍有在途绑定结果”时，在原 `decky_binding_runtime_selftest.mjs` 的独占输出目录后传 `native.typed-healing-off --healing-off=fatal-held`，沿原有拥有进程守卫执行。只运行这一项，不增加默认或发布覆盖。省略这个变体参数仍按原路径；只传 `--healing-off`、错值、错场景或混入额外参数均在编译前拒绝。通过仅证明实际 Runtime 对受控 fatal 原因的关闭与晚到结果隔离，不证明 fatal 事件生成、主窗口分发或设置持久化。编译器工具回收与业务进程退出分列。

首次实际当前源码执行为三项中 1 PASS、2 FAIL：所有 owner 资源已归零，但两个场景的进程总句柄计数增加。独立重复诊断在同一进程保留原断言执行四轮共 12 项，首次仍有两个失败，后三轮九项通过；这只能定位首次初始化成本，尚未证明新增句柄归属，不能放宽计数或清除失败。原始与诊断证据保留在核心层 `Evidence/DeckyRuntimeResume-20261023`。本组件未验证安装版、实际 Steam/Loader、真实睡眠、现场恢复、功耗或整包发布。

后续生产原自测已增至五项：原三项加上正式 Ready 重绑和 retained binding-only 重绑。补充门按五项精确注册顺序和原返回/异常 ID 校验；原三项历史失败不改。全局长证据路径曾令原 LoaderTemporaryRun 的实际 Win32 临时路径达到280字符，原自测因此保留 startup FAIL。现在原自测仍原样执行于项目核心 Workspace/DR/<唯一8字符>，原始产物和回执留在该实存拥有目录，公开 result 记录绝对路径、哈希、参数与来源。此举不改变生产路径/断言/预算，不恢复旧D根目录，不把缺产物当通过。

owned Runtime组件现显式声明持续父功能 plugins.decky 的归属、实际Runtime/Client/Owner源码、驻留子进程/worker/handle/待决IO及case-local结果，并绑定公共生命周期门源码。组件通过不补齐旧完整父夹具缺少的TS恢复或其它七项观测；父合同尚未接入/执行时保留componentIntegrationGaps，不把组件改列一次性或误报为未判断的新功能。

当前原producer新增“最终启动准入拒绝时，OFF之前必须释放绑定watch”的原生回归，已评审并接入第六项。包装器以单一注册名/结果名映射表派生数量，仍拒绝缺场景、错误身份或未评审的新source注册；此前三项、五项与R4版本拒绝回执均保留。生产producer与原断言不改，预算不变。


<!-- DECKY-ASYNC-CLEANUP-CANDIDATE-20261023 -->
2026-10-23：父门增加current.typed-async-cancellation-regression，调用真实原静默HTTP/WS消费者并保留所有原预算/断言。6组取消通过仍不能越过校准或父句柄不相等。Client最多150ms协作取自原stop总预算；Job最后关闭活后代原断言仍失败，候选未放行。原25选定入口、原完整240秒树和旧失败均保留。正式生产参数冻结main优化对象通过不代表当前完整主线/安装验收。证据：G:/YeManCC-Work/Testing/YMCC/Evidence/DeckyAsyncCleanup-20261023-1300/REPORT.md。

## Typed AsyncRequest 所有权 v2（2026-10-23）

`typed-owned-async-contract.json` 明确区分当前产品的 worker 隔离生命周期与 v1 测试父进程直接调用 WinHTTP 的库级自然归零命题。正式父门每次仍运行、解析并保存 v1 的原始 verdict；v1 冷校准或父句柄差异不会被改写为 PASS，也不能被新结果反向覆盖。若 v1 的原 typed callback 场景、直接控制或原历史回归另有失败，父门仍拒绝。

v2 原生入口是 `typed-owned-async-request-regression.cpp`，驱动为同名 `.mjs`，行为重算器是 `typed-owned-async-native.mjs`，完整来源/编译/进程/原件校验器是 `typed-owned-async-parent.mjs`。它逐字生成并复用 v1 的原场景及直接消费者，只对生成副本的 main 改名；不改 v1 正式源码。原 6 行 × 12 顺序谓词、2 个直接控制、4 个负例全部保留。4 个冷 probe 与 2+4 控制共 10 个有限自有 child 使用现有 Owner/ChildChannel、精确镜像/PID/birth/session、随机 nonce、先入 Job 后 Resume、受限继承 pipe/cancel。

每个 child 在仍存活时记录真实 HANDLE_CLOSING 与 weak-owner 释放，父读取该证明后 ACK 才允许自然退出。原 off+1500ms 这一截止同时覆盖自然退出、Job active0、Owner/观察句柄释放和严格父句柄/线程相等；renew 700ms、native 20s、outer 135s、完整父门480s不变。强杀、仅 child exit、reported closed 或零 pid 都不能代替回调释放。私有实际负例分别保留父观察句柄、保留 callback 强引用，必须失败；复制真实回执的篡改控制另验证原件/身份/时钟/预算/资源计数。

测试父的 loopback 服务与公开握手加密初始化单独运行并记录两轮 before/after 句柄表，第二轮严格相等；不启动 Runtime/Client/WinHTTP 来预热，不保留 session/actor，不减任何资源偏移。当前已观察的冷初始化最多是9个 ETW、1个 Event、1个 KsecDD File；未知类型/访问权/计数或基线丢失均拒绝。

v2 仅能证明产品 typed worker 与父资源的所有权合同，不能证明一个仍存活的同进程 WinHTTP 调用会在1.5s内自然销毁所有 Windows 库状态。后一命题继续由 v1 诊断和其实际失败原件表达。独立75秒 WebIO NtClose 来源调查不进入正式预算、不作产品豁免，不允许私有回收 API、隐藏 anchor 或共享 session。实际安装/Steam/物理睡眠仍须另验。

### 2026-10-29 ROG historical no-op lease / resource deadline replay

The existing typed Runtime producer now has 31 required cases: the previous 16 plus 9 session-result and 6 resource-preflight boundaries. `typed-binding-gate.mjs` enforces the exact case set, original resource/handle assertions and 3200ms stop deadline. The same-count substitution of any of the 15 new IDs fails validation. No new parent or permanent history fixture runner is introduced; archive inventories/scripts stay in core Evidence.

A strict `mutated=false` session-change result permits a new verified plan using existing connection backoff. Written/unknown/malformed results, OFF and rejected admission do not grant replay. Resource-worker-deadline preflight uses the original finite 1/3/8/20s RetryWindow only for an already admitted unavailable launch. It rechecks admission/resources before binding, retains pending intent across real Ready, and does not retry corrupt hashes or incomplete worker cleanup. A Ready event grants no new launch permission or healthy maintenance polling.

The actual owned worker reports only a named initial session rejection predicate; the existing diagnostics filter accepts the enumerated predicate on bootstrap boundaries and rejects arbitrary values. Historical permission740 remains unproven, and the old 10/23 differing identity field cannot be reconstructed from absent data. Older manual-upgrade and frozen six-case migration receipts remain historical evidence; no full parent or installed acceptance is claimed.

Evidence: `Testing/YMCC/Evidence/Decky-History-ROG-20261029/REPORT.md`. Targeted tests execute inert owned peers, real isolated process/registry boundaries and official resource bytes; no actual Steam or Windows sleep actions.

### 2026-10-29 crossed-history continuation: 39 current typed cases

`resourceAdmissionHandoff` adds four real-clock resource/mode cases: verified mode wake, admission recovery without another event, corrupted-resource refusal, and explicit OFF. Parking the resource schedule must retain its original clock/count; it never refills from a window event. A private compiled refill mutation recovers around2.063s and fails the existing>=2.9s original-clock assertion. Only a real admission/preparation epoch resets that budget.

`finalAdmissionRecovery` adds four late permission cases: automatic recovery, exact retained frontend handoff, OFF, and nonretryable refusal. The final Loader-creation check schedules the original AdmissionWindow instead of leaving a waiting state without a timer. Re-entry rechecks admission and preflight. Retained never starts the Loader; OFF and nonretryable decisions do not restart.

The existing `typed-binding-gate.mjs` requires all39 cases and original zero-resource/handle/3200ms predicates. Eight same-count case substitutions are rejected. Demand-only plan-started/plan-finished diagnostics carry controlled scope and elapsed time, not requests or credentials; no healthy polling is added. Existing original failures and older31/35-case receipts remain stage-specific evidence. Whole parent/package and installed sleep acceptance remain NOT_RUN. Evidence: `Testing/YMCC/Evidence/Decky-History-ROG-20261029/Reverse-Handoff/REPORT.md`.

### 2026-10-31 loaded refusal to pending:40 required typed cases

`native.typed-admission-park-resume-without-budget-refill` extends the existing Runtime producer and existing typed validator. It drives actual declined/loaded/pending admission, then recovers without another event. The same case uses deterministic original-window clock assertions for20,000 refusal/stable notifications, original1/3/8/20s offsets, no catch-up burst, initially terminal slow30s recovery and sticky explicit stop even through a later refusal. The old49-assertion historical admission consumer is also run unchanged; its legacy scope remains distinct.

`AdmissionWindow.blocked` parks a transient nonretryable state without erasing its remaining schedule. Only independently revalidated pending admission resumes it; no attempt/window is replenished. Explicit stop clears parked eligibility, completed/new genuine epoch keeps its previous contract. A private source-built refill mutant must fail the exact original-clock assertion. Raw before failures and current compiled snapshots stay in core Evidence, not a new permanent parent or minimum ID.

The existing real worker/diagnostics producer adds bounded observed/installed Loader-version filtering on steam-mode-signal; malformed values, wrong events and secret fields remain rejected. Whole-main drift is retained as strict current-source validation failure while actual compiled input equality and relevant source excerpts are recorded separately.40 typed cases or a frozen receipt never substitutes for whole release/installed sleep acceptance. Evidence: `Testing/YMCC/Evidence/Decky-Latest-Logs-20261031/REPORT.md`.


<!-- DECKY-ROG-INCIDENTS-20261031 -->

## 2026-10-31 两份独立 ROG 反馈：启动解包隐患修复；离线账号准入仍开放

19:29:54包来自用户明确说明的037早期ROG手柄适配分叉；0.0.36/version.json-fallback不是源码版本证明。native12840/磁盘SHA55742c10…，Steam22288/CEF17340。18:56:27 Loader9404启动，19:25:18退出0xffffffff；自动重启19608、6328、28236、21252均同码退出，19:26:04保护OFF。focus-trace中这5个PID都有#32770/Error，弹窗正文缺失，不能认定Xbox前台限制或某个具体PyInstaller错误。

当前主线按该深目录形状仍可产生264字符官方解包目标（home148、owned run205、最长官方相对名47）。已在原LoaderTemporaryRun补190 UTF-16单元独占run上限，深目录改用TEMP/YMCC-Decky/runtime-temp下128-bit随机run，另留68单元供_MEI和包内文件名；短根不可用/过长/重解析点则明确拒绝。原Job-empty、目录锁、不碰其他run/只读文件/业务配置的清理边界保留。未证明旧分叉实际TEMP规则或LongPathsEnabled状态，故这是当前可复现缺口修复，不能标现场唯一根因已消除。原官方CArchive消费门新增真实文件名长度契约；官方字节不改。

原Runtime新增同一个深目录场景，包含真实creator+协议peer+惰性Loader、诊断接线、短根拒绝和清理负例，当前41/41及原typed验收器通过；worker诊断5/5、官方消费49/49通过。修前路径1/1失败、诊断4/5失败与同数量替换必需用例的拒绝回执保留。新增诊断仅在启动/退出记录路径长度、短根选择、真实uptime/退出码/失败计数，准备错误仅保留自有stage白名单；无原始TEMP或弹窗正文、无新健康timer。原3200ms、45秒进程预算和5次崩溃保护不改。

19:12:25群友包是另一台native10360、0.0.37.0/EXE版本、SHA52eb6f0a…。历史native15356在18:39:50已有Steam Start offline/Success，YMCC仍steam-session-unconfirmed；18:41:56联网LogOnResponse OK后18:41:57.572启动Loader9568，18:41:59 WS Connected。当前主线仍在Decky准入要求session.account非零，账号取ActiveUser；这是尚未修复的离线账号确认兼容项，不能用已补准入定时器或深目录修复覆盖。没有猜测上次账号、忽略account0或改worker账户匹配。末尾native10360另属-silent桌面启动、一直读desktop且无Loader，不能并成崩溃事故或证明Decky所有功能需联网。

未部署/导出/链接完整EXE、未操作真实Steam/游戏或睡眠，完整正式门NOT_RUN。主线只改自有temp消费和低频诊断；账号/Steam核心逻辑保持。证据：Testing/YMCC/Evidence/Decky-ROG-Exit-20261031-192954/REPORT.md；Testing/YMCC/Evidence/Decky-ROG-Intermittent-20261031-191225/REPORT.md。

<!-- /DECKY-ROG-INCIDENTS-20261031 -->



2026-10-31 包维护的同批共享：原 `decky-package-maintenance` 保留为发布要求，由 persistent 父门中原 baseline 执行同一完整生产者一次。普通32项与三个原故障注入负例保留，不以缩小范围替代去重。父门及全局最终通过后，原 `release-baseline-reference.mjs` 一次验证同时供 recovery 与 package-maintenance 两项引用；验证墙钟只记一次，包维护引用不启动第二个生产者、不计新增实际PASS。父门失败时两项保持 `NOT_RUN_DEFERRED_TO_PARENT`。

包维护生产者另记录原 process/result/stdout/stderr、真实cwd、有限声明环境、编译authority文件列表和三份原负例FAIL的路径/大小/SHA256。共享核对精确原参数与30000/25000/5000ms预算、当前时间范围、源码/工具无漂移、完整普通项、三次语义拒绝及子Job回收；不能只凭外层PASS、同名脚本或工具数量共享。WinPS无选择参数的空串与null按同义处理，真正的筛选参数仍拒绝。原嵌套命令的NonInteractive及完整参数必须匹配；与旧外层不同的工作目录/ArtifactRoot只作已审自有输出与无关环境处理，不把旧记录缺失的身份补造成新证据。

旧回执没有新增包绑定，不回填历史；父门INCOMPLETE也不能转PASS。此次去重仅减少一份重复的原包维护调用，不声称完成整链提速或全量30分钟通过。普通导出默认、HC/CPU专项、模块minimum及业务ID保持原规则。
