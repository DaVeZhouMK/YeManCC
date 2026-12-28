# Decky 4.0 综合恢复夹具

**默认保留策略**：独立运行 quick（含无参数）、browser、wallpaper 时自动启用 --daily。成功后只保留各自的固定 ZIP，失败保留本次目录。需要读取独立 result.json 的调用方请显式加 --keep-run。--keep-copies 也会保留目录。托管运行、controls、wake、full 默认不变。--plan 的 successOutput 给出成功产物路径，不创建目录。

登记：`plugins.decky-reconnect`，仅显式运行。沿用 decky 模块最小入口
`plugins.decky-owned-runtime-lifecycle`，不加到发布、导出、persistent 或默认模块门。
在产品仓运行（Python 3.11+、工作区固定 Node 22.14.0、已安装项目依赖）：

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

启动 wake 前，使用 --steam-sp 指向已归档的 Steam 1797451042 的 chunk~5ad53110ba.js （默认位于 Testing/YMCC/Workspace/DeckyRecoveryInputs/steamui）。菜单、DLL、对比日志及资源必须位于 G 盘工作区内。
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

运行期间写入 `Testing/YMCC/Evidence/DeckyRecovery/<本次ID>/result.json` 和逐项日志，
原生夹具在 `Testing/YMCC/Evidence/Build/Sim/Temp/<本次ID>` 使用原容量检查。
报告记录命令、选中输入和工具指纹、时间、退出码、结构化回执及未执行项。
适用于软件回归；不操作已安装 Steam、实际睡眠、网卡或硬件，不代替发布验收。

含 wake 的运行通过全部检查后，默认把本轮 Sim/Temp 下的原生工作文件归档到该轮目录中的 `native-cases.zip`。先校验各步骤日志和压缩文件内每个成员的 SHA-256，再回收原文件。总报告和逐项日志留在 DeckyRecovery 中。需要保留散文件时加 `--keep-copies`。原生归档结果在 `nativeArchive` 中。若出现 `nativeArchiveError`，测试状态与归档错误分列，命令退出码为非零。

## Steam 组件与实机结果

运行 wake 或 full 时，首项默认使用工作区 Testing/YMCC/Workspace/DeckyRecoveryInputs/steam 目录，不查询已安装的 Steam，只读检查 steamclient64.dll 和 SteamUI.dll。通过 `--steam-dir` 可以指定已归档的一对组件。两项都复用产品的 qualifyFile 并检查缓存结果。任一组件被拒绝时，报告中 nativeDiskCompatibility 为 REFUSED，后续步骤保留 NOT_RUN。无法取得有效检查结果时记录 UNKNOWN。普通 quick 不检查 DLL。以上选项只影响显式测试，不改启动、导出或发布流程。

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

壁纸回放默认只读 --assets 下已锁定的 React、ReactDOM 和 wake-fixture.mp4；各场景直接使用校验过的字节和内存构建的脚本，同轮各场景共用 wallpaper-tested-source 目录，每个源码路径只写一次。后续构建逐字节比较，内容变化即拒绝；各结果中的 testedSources 记录原路径、快照位置和内容哈希，验收时复核。不同轮次不共用。默认使用 Edge；不支持目标视频编码的浏览器不能作为等价替代。--keep-copies 使用同一受控浏览器入口，逐场景额外保留实际使用的 React、ReactDOM、视频和构建脚本，验收时逐份复核哈希。日常回归无需开启。共享模式只对 wallpaper 的单视口唤醒变体开放，不改变其他独立调用。

套件写入准入：Testing/YMCC/Evidence/DeckyRecovery 累计最多 160 个一级目录、16384 个文件及目录项、2 GiB 文件数据。启动前预留 128 MiB，并要求 G 盘保留 20 GiB；每步开始及归档前复查。超限拒绝继续，不自动删除历史证据。此为步骤边界检查，不是文件系统硬配额；单步写入、并发写入和收尾归档可能越界。--plan 不创建运行目录。

日常壁纸回归优先用 --profile wallpaper --daily（不能与 --keep-copies 同用）。12 个场景全部通过后，按结果清单复核日志、源码和文件范围，将本轮完整证据压入 Testing/YMCC/Evidence/DeckyRecovery/wallpaper-latest.zip。未压缩合计限 16 MiB，逐文件回读一致后才原子替换同标识的旧成功包，并仅回收本次创建的目录。包内路径相对于本次目录，报告中的绝对路径记录运行时位置。失败、异常文件或归档冲突保留现场供排查；不轮换历史 D4 目录。需要独立目录时使用 --keep-run。

浏览器网络恢复日常回归用 --profile browser --daily，按 dual、offline、cpu 的原有完整验收执行。三个模式都成功、清理回执完整后才更新同目录的 browser-latest.zip（总报告及三份日志），不替换壁纸包。两种日常回归均在各步启动前最多等候共享写入锁 30 秒，计入总预算；不删除锁，不绕过子进程独占检查，不重跑失败步骤。

快速回归用 --profile quick --daily。10 步全部通过后复核 5 份侧栏明细与各步计数，保存总报告、10 份日志、5 份明细及 HUD 测试脚本到 quick-latest.zip。仅替换较早的同类成功包，未识别文件将阻止回收。此模式不包含 controls 全套或真机验收。

所有套件步骤由父进程合并接收标准输出和错误输出，每步日志最多 1 MiB。超出时只保存前 1 MiB 供排查，继续排空管道直至进程退出或原超时，拒绝将截断日志用于通过验收。此限制不覆盖子程序独立生成的报告及构建文件。

总报告 result.json 单独按 UTF-8 编码后的实际字节计量（含末尾换行），上限 1 MiB。紧凑 JSON 不删除字段，超限或出现非有限数字即拒绝写入。仅独占创建同目录 result.tmp，替换失败不截断上一次报告，也不清理他人临时文件。若保存失败，以进程失败退出为准，不把之前的中间报告当作本次成功。

日常 ZIP 的输入合计与实际写盘长度分别限制为 16 MiB，含 ZIP 文件头、中央目录与末尾记录。按已核验的文件长度限量读取；打包时发现输入增长或旧成功包被替换即拒绝发布，保护现场。成功后复核文件身份并最后回收总报告。

套件并发：同一 DeckyRecovery 目录只允许一个套件写入，从容量检查到最后归档均持有 .suite-writer.lock。其他套件启动时拒绝创建新运行目录；--plan 不占锁。锁由 Windows 关闭句柄时自动移除，不手动删除未知来源的锁。父进程意外退出后可能有未完成的子进程，不能仅凭锁消失清理旧现场。

缺少 --steam-sp（controls、wake、full）或浏览器/壁纸固定输入缺失、清单不完整、哈希不符时，在创建 D4 目录之前拒绝运行。此类错误只输出到终端，不生成失败目录。实际启动后的失败仍保留现场。

运行前检查计划中的脚本、工具及模块依赖，再创建 D4 目录。Node 和 menu-native 的 PowerShell 7.4.6 固定取自工作区 Environment/Toolchains，结束时复核工具哈希；--plan 仅列计划，不代表工具检查通过。

浏览器相关套件不继承外部 NODE_PATH。预检从实际调用脚本解析 Playwright、其核心依赖及控件所需 React，要求来自 --assets/node_modules；esbuild 要求来自主线 node_modules。入口文件和清单参与前后哈希核对。缺失或来源不符时在建目录前拒绝。

日常套件创建运行目录前和发布前均核查固定目标。若有同名 .partial、旧 ZIP 的目录项重名、CRC 或步骤日志哈希异常，拒绝执行或替换，不自动清理可疑文件。排查时请区分成功归档与未完成的运行现场。

三个日常模式均按完整文件清单校验旧包和待发布包，拒绝覆盖含额外文件或缺件的成功包。壁纸场景逐项核对变体、共享源码快照路径与内容哈希，不从归档中提取文件。

容量预检按阶段计算替换期间同时存在的文件：步骤日志及报告预留 3 MiB，归档和报告预留 17 MiB，单独更新报告预留 1 MiB。父进程写日志或报告前按实际字节再次检查 G 盘 20 GiB 余量；不足时拒写，旧报告可能停留在上一步，以进程退出结果为准。独立子程序写入不属于此硬限制。

唤醒双包：原生用例与编译产物按清单长度分块读取（每块最多 64 KiB），额外读 1 字节检测增长。写入内存 ZIP 时同步核对哈希，文件变化则拒绝发布，保持两包合计 16 MiB 上限。

唤醒双包写完后，在两个独占创建的句柄关闭之前复核原生用例、编译产物和完成报告。若此阶段输入变化，保留散件，只将仍能证明为本次写入的归档内容回滚至零字节；零字节占位不是成功包，不能当作验收依据。若归档被其他写入者修改则不截断。

父套件在唤醒归档子进程退出后独立核对两个固定路径的实际大小、合计预算、SHA-256、成员总数、原始字节数、回收计数及原生目录剩余项。不匹配时记录 nativeArchiveError 并返回非零，不删除未知剩余项。

唤醒归档须包含全部 8 个原生步骤目录，以及 menu-native、steam-parent、steam-terminal 三组各自的 EXE 和 OBJ（共 6 个文件）。归档后再次检查上述六个原位置，不允许归档与这些散件并存却报告回收成功。

八个唤醒步骤在打包前、父进程复核时都要求各自的非空证据：late-wake、timeout、negative 的 receipt.json，classifier 的 JOIN-RESULT.json，broadcast 的 broadcast-suite-result.json，其余三个步骤的 wake-recovery-selftest.log。空目录或无关文件不能代替这些证据。

总报告 wakeEvidence 固定记录上述八份证据在步骤验收前后核对过的 SHA-256。归档前按完整路径清单比对，父套件再从 ZIP 内逐份流式复核。缺少该字段的旧报告不自动重打包，也不回收散件。

新增归档范围：成功 wake/full 默认也纳入 steam-first-binding 七个固定变体的 14 个 EXE/OBJ，与原 6 件共 20 件，编译输入合计仍限 288 MiB，两 ZIP 仍合计限 16 MiB。逐件复核 bindingFiles 哈希；--keep-copies 不回收。无这些哈希的旧证据不自动迁移。

执行 steam-disk 且匹配通过的 wake/full 在原 20 件基础上另收 disk-contract/check.exe、disk-contract/steam_disk_contract.obj 共 22 件，逐件核对 diskFiles。不包含 Steam 安装目录文件。纯模拟仍为 20 件，失败不回收。双包合计 16 MiB 和编译输入 288 MiB 限额不变。

编译产物 ZIP 使用 DEFLATE 6，原生用例 ZIP 保持 4。合计预算包括两份中央目录；任何一包导致合计超限均在发布前拒绝，保留原始证据。

### 侧栏夹具输出位置
直接使用 decky_task_paths.mjs 的脚本没有设置输出变量时，共用工作区 Testing/YMCC/Evidence/DeckyRecovery/standalone/sidebar，不再默认写入源码树。已有结果可能触发拒绝覆盖，不能据此删除其他任务的证据。套件仍显式指定隔离目录；仅导入 Lossless 内存适配器不创建目录。指定输出必须位于 G 盘工作区，拒绝跳转路径及符号链接，剩余空间不超过 20 GiB 时拒绝创建目录。

独立槽及其子目录启动前按整个槽统计，已有文件合计达到 64 MiB 或文件和子目录合计达到 2048 项时拒绝继续；链接、非普通文件也拒绝。逐项读取，超限即停止，不自动删除。此检查限制后续启动，不是运行中的写入硬配额；套件显式隔离目录仍走套件自身的容量检查。

接入 writeValidation 的侧栏测试在写入时按 UTF-8 限制每份 JSON/JSONL 为 64 KiB。独立槽还在每次写入前复查总量，计入临时文件和旧报告同时存在的峰值。原有独占创建要求不变，允许替换的报告先在同目录独占创建 .partial 再改名。发现已有临时文件时拒绝覆盖，不清理其他进程的文件。这不是任意子进程的全盘配额。

controls/full 还需保留工作区 Archives/Steam-QAM-YMCC-Wishlist-20261009/downloads/decky--ui--4.12.1.tgz（177808 字节）。套件在创建本轮目录前核对归档，快捷菜单测试再按同一份内存内容分别核对 patcher.ts、Router.ts；只读，不展开到磁盘。该依赖不代替 Steam 菜单原件。直接运行快捷菜单测试时，菜单参数须为 G 盘工作区内的绝对路径。
