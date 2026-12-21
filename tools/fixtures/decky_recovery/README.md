# Decky 4.0 综合恢复夹具

登记：`plugins.decky-reconnect`，仅显式运行。沿用 decky 模块最小入口
`plugins.decky-owned-runtime-lifecycle`，不加到发布、导出、persistent 或默认模块门。
在产品仓运行（Python 3、Node 22.14+、已安装项目依赖）：

```powershell
python tools/decky_recovery_suite.py --plan --profile full
python tools/decky_recovery_suite.py
python tools/decky_recovery_suite.py --profile full
```

也可用 `pnpm run test:decky-recovery`。默认 quick；单选用 `--profile`。
计划不执行，不读取上次 PASS。运行入口与计划共用 steps()，串行派发、
首个异常停后续。每项有独立上限，整次默认 900 秒，可用 `--budget` 指定 1 至 1800 秒。

| 选择 | 子项 | 范围 |
| --- | ---: | --- |
| quick | 10 | 原客户端、断流、Y 标签、三点可见性、探针、HUD、映射、Steam 派发和交接；storm 复用 decky_wake_chain 的共享电源、Host、Client 及内存设置。 |
| wake | 19 | 先检查 Steam 本机两个 DLL，随后覆盖重连后掉卡、ROG 首次绑定与唤醒分类顺序、原包判定的内存 ZIP 对照、UI 电源、风扇交接、三点回执、晚到唤醒、超时及故障注入、广播、分类结果传入游戏恢复、公开调度、重复唤醒、Steam 双路恢复父入口及终态。需原生工具链。 |
| wallpaper | 12 | 原 Edge 首帧、焦点、挂起、选中项切换、回复超时和撤销用例，单视口 1280×800。 |
| browser | 3 | 隔离 Edge 与本机测试服务，加载锁定的官方 WSRouter 和生产 MirrorClient。外网请求拦截、浏览器离线、双断、脚本暂停和繁忙。CPU 压力约占用一个渲染线程，不测整机功耗。 |
| controls | 23 | 控件、调节、焦点、Steam 菜单源码、插件构建和独立校验、类型检查。console22 只跑 speed-only。 |

steam-first-binding 复用原生身份回报夹具，覆盖 ROG 12 月 20 日 19:52 的顺序。首次读原游戏时系统仍在分类，原游戏的运行回报早于分类完成 765 毫秒。检查分类完成后原唤醒优先、首次绑定只补一次，并注入 PID 复用、规则或电源代次变更。夹具执行生产回调和队列，未运行真实 Steam。

full 为以上五组合并。win5.json 只保留 2026-12-13、12-18 两组日志的相对代次、
广播顺序和时间跨度。重放 8+6 轮换连接和 24 轮同连接，不还原全部原始进程行为。
负例要求注入错误被原消费者拒绝；出错退出本身不代表负例成功。

启动 wake 前，使用 --steam-sp 指向已归档的 Steam 1797451042 的 chunk~5ad53110ba.js 或匹配的本机副本。
relogin 先核对完整文件 SHA256，再执行原始 UpdateAppOverview、ScopeRunningApps 和 YMCC 生产脚本。夹具模拟操作系统、客户端回包、协议解码和可观察对象。
Win5 2026-12-20 16:10 的用例覆盖纯界面丢失、登录后一直停止、较晚恢复、恢复后再次丢失、停在启动中、启动中断和启动完成。每次重放都经过分段更新和完整更新。另有六个大屏游戏库动作对照，复用同一份脚本判断按钮、模拟调用并重算运行列表。检查状态 11 时“开始”的启动请求，以及另有游戏时强行“继续”造成的临时入列。没有真实启动或输入。
复用三次实际人工补卡的相对时间，并在窗口重新出现后进行五次只读验证。持续停止属于故障检出用例，测试通过仍需真机验收。

## 打断与回读

单独保留界面缓存被清除的对照组。需要重现真实客户端掉卡时，使用独立测试程序和独立快捷方式，记录进程出生时间、完整 GameID、原始启动路径和参数。先确认本机状态为 4 且在运行列表。随后执行已授权的睡眠或网络中断，保留原进程和 Steam。复现时用已有的日志导出，不在产品里添加采样。检查以下时间顺序。

1. 用 Steam 断线原因记录确定实际断开，单独记录唤醒通知，确认 CM 完成登录。gameprocess_log 出现同一次 SSGL 登录事件。仅发起重连、暂停应用或清空网页缓存均不够。
2. 原进程继续存活，卡片从 4 变成 11 并退出运行列表。分开记录三点和 Steam 主菜单。保持菜单可用的反例也必须检出掉卡。
3. 记录是否有新增进程、原进程解除跟踪或第二次掉卡。启动中状态 1 不能单独确认恢复。禁止用真实游戏做重复启动实验。
4. 同一个原始进程的最后五次观测应持续为 4 且在列表中，并与唤醒报告和独立 Steam 游戏关联一致。另行确认“继续”按钮和控制器。

relogin-evidence 使用内存 ZIP 覆盖上述判定，不会断开网络。menu-native 同时测三点和 Steam 主菜单在没有接收窗口时的补卡、唤醒接管、超时与身份漂移。ROG 另测无睡眠快照时用本次按键持有的原游戏进程和账户核对概览。启动中、仍为停止、换账户或主进程不匹配均不能确认恢复。

真机验收可运行 `python -B tools/steam_wake_relogin_readback.py <原始日志ZIP>`。只读核对构建、导出进程、同代唤醒、游戏及 Steam 的 PID 和出生、原始快捷方式 ID、登录和 SSGL 记录、最后五次观测、独立游戏关联。
退出码 0 表示确认先掉卡后持续回到本机运行列表，1 表示发生掉卡且未稳定恢复，或同一 GameID 有新增进程、同一 AppID 有启动动作或主进程冲突。2 表示没有命中目标场景或证据不足。窗口存在、菜单可用和界面重刷完成均不计入成功。按钮显示和手柄操作仍需分别确认。

可在原包目录上运行 `python -B tools/fixtures/decky_recovery/relogin.py --win5-archive-dir <目录>`。程序读取 win5_relogin.json 中六份原始 ZIP 的 SHA256、构建、唤醒代次和预期判定。12 月 13、14、15 日三份应判为已恢复，12 月 20 日三份应判为未恢复。默认 wake 不依赖这些私人原包。

### 独立网络重连观测

Windows 上可用独立测试快捷方式，先从 Steam 正常启动测试程序。用快捷方式的无符号 32 位 AppID 和对应进程 PID 执行下面的命令。示例变量需要来自当轮实例。

```powershell
python -B tools/fixtures/decky_recovery/watch_relogin.py --game-pid $GamePid --appid $ShortcutAppId --control
python -B tools/fixtures/decky_recovery/watch_relogin.py --game-pid $GamePid --appid $ShortcutAppId --seconds 90
```

脚本会在独立目录编译传输夹具并检查原生 PID、出生时间、路径和跟踪记录。看到 BASELINE_RUNNING 后，可以在已授权的测试机上短暂中断再恢复网络。脚本本身只读，不修改防火墙或启动项，不发送按键。支持 60、90、120 秒，读完后间隔 2 秒再取样。只在显式运行时生效。常规 wake 只执行 10 个离线对照。

--control 的退出码 0 只表示基线可读。限时观测返回 0 要求启动前已在运行列表、断线期间原卡仍在、CM 重登与 SSGL 记录匹配、重登后六秒内变为 11、最后五次连续观测恢复为 4 且在列表中。新增启动、主进程冲突、原 PID 解除跟踪或未恢复返回 1。未命中、多个连接周期、游戏切换或证据不足返回 2。观测结果在 Testing/YMCC/Evidence/DeckyRecovery/Watch-*/result.json。网络观测独立于真实睡眠验收。

### Steam 商店游戏只读对照

可为当前已运行的普通游戏显式传入 `--native-reference`。选取 Steam 已更新到的实际游戏 PID，检查跟踪记录中的程序路径、进程出生时间、最终本地主进程、游戏类型 1、完整 GameID 和当前运行列表。启动器可能先退出，控制台的名称仍可能保留启动器文件名。按对应的 ProcID 判断主进程。空窗口列表仍能得到有效的运行回读。

```powershell
python -B tools/fixtures/decky_recovery/watch_relogin.py --native-reference --game-pid $GamePid --appid $SteamAppId --control
```

`NATIVE_BASELINE_ONLY` 只代表一次健康回读。改用 `--seconds 60` 可限时观察，正常参考结果记为 `NATIVE_REFERENCE_ONLY`，退出码 2，详情在 observation。换进程、重新启动或原 PID 解除跟踪会中止有效对照。观察器记录相同 PID 的更新事件 primary-updated 和客户端全局列表变化 global-list-change。后者没有 AppID。两种事件都没有确认原卡恢复的效力。默认快捷方式验收仍要求类型 0x40000000 和原完整 GameID。此模式仅手动测试，不改变产品的游戏绑定和补卡资格。

## 环境与输出

仅运行在标准 G 盘工作区。原三点测试依赖工作区 Steam-QAM 归档；controls 可用
`--steam-sp` 指定匹配的本机菜单源码，只提取菜单类。浏览器组需 Edge 和
Playwright（本轮 1.66.0，含 playwright-core 的 wsServer），从 Node 模块路径或
素材目录的 node_modules 解析。controls 还需要 React 18、ReactDOM 18 的 UMD 版本。
素材默认位于
`Testing/YMCC/Workspace/DeckyRecoveryInputs/v4.0.0`，可传 `--assets`；
inputs.json 记录官方 v4.0.0 的 frontend/src/{logger,wsrouter}.ts 及
React、ReactDOM、测试 MP4 的 SHA-256。缺少或版本不符即停，不在线下载。

结果写入 `Testing/YMCC/Evidence/DeckyRecovery/<本次ID>/result.json` 和逐项日志，
原生夹具在 `Testing/YMCC/Evidence/Build/Sim/Temp/<本次ID>` 使用原容量检查。
报告记录命令、选中输入和工具指纹、时间、退出码、结构化回执及未执行项。
适用于软件回归；不操作已安装 Steam、实际睡眠、网卡或硬件，不代替发布验收。

含 wake 的运行通过全部检查后，默认把本轮 Sim/Temp 下的原生工作文件归档到该轮目录中的 `native-cases.zip`。先校验各步骤日志和压缩文件内每个成员的 SHA-256，再回收原文件。总报告和逐项日志留在 DeckyRecovery 中。需要保留散文件时加 `--keep-copies`。原生归档结果在 `nativeArchive` 中。若出现 `nativeArchiveError`，测试状态与归档错误分列，命令退出码为非零。

## Steam 组件与实机结果

运行 wake 或 full 时，首项默认从当前用户的 SteamPath 找到 Steam 安装目录，只读检查 steamclient64.dll 和 SteamUI.dll。通过 `--steam-dir` 可以指定已归档的一对组件。两项都复用产品的 qualifyFile 并检查缓存结果。任一组件被拒绝时，报告中 nativeDiskCompatibility 为 REFUSED，后续步骤保留 NOT_RUN。无法取得有效检查结果时记录 UNKNOWN。普通 quick 不检查 DLL。以上选项只影响显式测试，不改启动、导出或发布流程。

```powershell
python -B tools/decky_recovery_suite.py --profile wake --compare-relogin "$archive"
python -B tools/decky_recovery_suite.py --profile wake --simulation-only
```

可选的 `--compare-relogin` 接受一份原始 ZIP。结果的 archiveComparison 记录原包恢复判定、两个文件摘要是否相同，以及唤醒与后续掉卡的拒绝原因是否能在本机分别复现。证据不足的字段留空。历史结果不能证明当前构建已恢复。原包和磁盘检查各自保留结论。显式 `--simulation-only` 只跳过 DLL 检查，wake 仍需要 18 项夹具及对应 Steam JS 输入，报告会显示 nativeDiskCompatibility 为 NOT_TESTED。磁盘通过仍需在真实重登后核实原进程、游戏状态和输入。

对同一包先后运行两个游戏的情况，`python -B tools/steam_wake_relogin_readback.py <原包> --prior-loss` 额外检查上一代的掉卡记录。历史报告不能借当前关联证明恢复。原游戏退出后显示“开始游戏”是正常现象，观察按钮要同时记录原进程存活和时间。页面文本、可见画面、实际点击、控制器响应分开验收。即使尚未收到新增进程或启动动作记录，控制台单独报告同一 AppID 改用辅助进程时也判为干扰。

现场和原包共用断线解析。disconnectMs 来自有原因的断线记录，resumeMs 记录恢复通知，两者均相对 YMCC 唤醒起点。暂停自动重连的说明不会多算一次断线。同秒两条真实断线仍按两条处理。长睡眠须有原游戏跟踪后发生的断线和本轮恢复通知。原生参考只有在重登前、断线中和重登后均采到运行且满足尾段采样条件时才输出 NATIVE_NO_LOSS_OBSERVED。采样空白内的状态未知。

原包的 observation 分开记录主进程是否匹配、首次采到停止的时间、导出关联中的三项状态与是否在运行列表。两项 PublisherCalls 只摘录已验证的双路拒绝回执，0 表示对应这次没有执行发布，null 表示没有这类证据。原包结果中的 dualRefusal 对应本次 wake 的双路拒绝。running-lost 的代次字段为 0，须凭同一写入进程、游戏、lifeKey、规则版本、组件摘要和本轮时间范围关联。仅当最后一次正常观测后有一条独立的双路拒绝与唤醒记录匹配时才填入 dualRefusal.runningLost。两个观察器异步执行，完成时间可能略早于首次采到状态 11 的时间。这些诊断不改变恢复判定。

ROG 20:50 的同一事件会分别返回两条结果。原包读取器只拼接同一事件、同一身份且上一条等待命令、下一条为另一条路线的终态，输出 splitReceiptMs。公开调度用例区分了 DLL 布局未知与概览请求，概览只在原游戏仍可核实且本次原生操作未写入时尝试。Steam 界面用例覆盖全局方法变化或缺失时的独立回报，状态 11 继续判为恢复失败。

ROG 23:26 的唤醒从动态路线先返回拒绝，到半静态等待 UI 身份后使用新事件返回。读取器核对两端的当前回执、中间保留的动态终态、同一进程和电源代次，单列 semiStaticEventId 与 uiIdentityWaitCount。保留的历史回执本身不能作为本轮返回。

### 原有概览回包的目标游戏证据

`overviewRefresh=complete` 只记录本轮收到了批次结束信号。对发生补卡的快捷方式，`rescopeContract.overviewTarget` 和原生回退的 `contactFallback.overviewTarget` 记录等待期间的目标行。仅复用原有回调，完成或超时后不再解析，不保存原始包。每次请求最多检查 32 个分包、16384 个字段或打包元素。

- `local-4`、`local-11`、`local-1` 来自同一 AppID、快捷方式类型及完整 GameID 下本机客户端的显示状态。其他本机状态用 `other-status`。
- `no-target-row` 表示这批已读数据里没有收到目标条目。只有其他客户端或没有本机数据时记为 `no-local`。
- 目标重复、移除、身份冲突、格式不支持或超过上限时记为 `unknown`。未完成、合并或旧版本没有该字段时按缺证处理。
- 不将该诊断作为重新启动、恢复或重试的依据。必须分别核对实际关联、原进程及后续回读。模拟回包与真实 Steam 数据分开记录。
