# Mouse-mode read pending dedup

- Scope: `src/bridge/gameproc.ts`, read-only `mouseMode.get` calls only. No mouse detection, mapping, backend, or input behavior changed.
- Change: concurrent ordinary reads share one pending native request; `includeSavedMode=true` uses a separate key so saved and ordinary state cannot cross-contaminate.
- Cancellation: each caller keeps its own `AbortSignal`; the underlying request is aborted only after the last subscriber leaves. A pre-aborted caller starts no native request.
- Minimal runtime check: PASS. Ordinary pair and saved read used the expected separate requests; first-subscriber cancellation did not abort the shared request; last-subscriber cancellation did; pre-aborted call did not invoke native IPC. A reentrant call during the first IPC post also joined the already-registered pending entry instead of creating a duplicate request.
- Static checks: `pnpm exec vue-tsc --noEmit` PASS; `git diff --check -- src/bridge/gameproc.ts src/bridge/gameSteamContext.ts` PASS. Direct installed Vite CLI production build PASS; its temporary output directory was removed after the build.
- Limits: no Native/installer rebuild and no CPU A/B claim in this evidence. Existing resident CPU observation remains diagnostic only.

## Continuation readback (2026-12-12)

- A fresh Vite production build passed from the current mainline. The generated main bundle was `assets/main-CfaFXixL.js` (1,594,329 bytes) and contained both `mouseMode.get` and the saved-mode branch; the temporary build tree was removed in `finally`.
- The installed tree is still an older generation: `C:\SOFT\YeMan\YeManCC\index.html` points to `assets/main-C4ujicm2.js` and contains no `pendingMouseModeReads`. No manual overlay deployment was performed.
- A second source audit found no additional safe same-command merge: Steam installation reads, Steam settings reads, and USB/IP status reads have distinct scope/ownership or cancellation semantics. CPU A/B and live joystick validation remain unclaimed until a matching complete package is built and deployed.

## 本机测试包及旧版采样

- 使用临时官方 .NET SDK 10.0.400 完成主线 TestExport。`BUILD_OK`、`PACKAGE_OK`、优化继承门和 663 个 ZIP 成员解包复核均通过。构建 ID `e9f8e8599806d2948d84d8439fc675cac1f9606be86a18f2dbd9c03e83fe1d1a`，`Mainline/Release/Packages/YeManCC.zip` SHA-256 `28167F6007CBF7EAEA3BE4D84F5EF5B048F057022D6BC14B06C7EED50AF58034`，入口 `assets/main-1lNtkQXJ.js`。此前磁盘空间不足及并发源码写入拒收均独立保留，临时 SDK 与成功构建的 `main.obj` 已清理。
- 包构建的生成步骤更新了工作树中的 CustomSteamLibrary、PowerControl 载荷。复查当前构建身份及已安装 Fan 载荷通过。增强回滚部署仍缺已安装 build ID `7128b534cd531f4fd78dc498896500a58aeca63ecf82b6da809c577f28763f95` 对应的旧包。检查两组候选路径下 493 和 9 份归档无对应身份，范围可能重叠。
- 旧版 PID 31532 / birth 134415100662575626 仍在运行。桌面 Explorer 前台下采样 10.052 秒，35 个初始宿主线程、90/90 完整桶。最高 20,835,650 cycles / 108.043 ms。此轮未取得调用栈、IPC 命令归因或 WebView 子进程计数，未做部署、CK3 摇杆或 A/B 验收。

## 部署预检与输入只读分诊

- `deploy-installed.ps1` 对实装根通过当前 TestExport、完整包、Decky 和优化继承预检，在运行进程门退出 1。旧 build `7128b534…` 和宿主 PID 31532 / birth `134415100662575626` 仍在。安装器使用的维护退出消息返回 Win32 5，界面工具也报告目标完整性级别更高。当前终端非管理员，WPR 空闲，未录栈。另一次隔离部署与递归清理组合命令被终端策略在启动前拦截，未创建隔离目录。
- 已匹配候选 Native SHA `32eb49d8…`。从同一包目录执行机器身份自检、五项 InputHost 自检及 ControllerVisibilityProbe 合成解码与设备栈 29 例，均退出 0。未产生摇杆输出或运行 CK3。
- 本机四个 XInput 槽均返回 1167，该时点无 CK3 或 YeManInputHost。`XBOX Synthetic Gamepad Bus` 报 `CM_PROB_FAILED_START`（问题码 10）；HidHide 与 ViGEmBus 枚举状态正常。旧宿主启动日志记录三个 HidHide `--app-reg` 子进程退出 31，输出为 `GetWhitelist` 错误 `0x0057`。这些是独立线索，未确认同一根因。Steam 当前库清单仅列 `D:\Game\Steam`，官方 1158310 清单与默认 CK3 游戏目录当时均缺失。
- 同一宿主的一次只读日志截面有 748 条 `mouse-mode-context`，最高单个日志秒 11 条。302 组同 HWND/PID 的相邻发布从无进程出生值变为有出生值。这是状态发布计数。主线鼠标侧在单槽前台读取器中核对 HWND/PID，复用路径还需核对进程出生时间。游戏判定对照共享 Tracker 的已资格化目标，未从日志取得 EXE API 次数或 CPU 峰值归因。保留现有游戏选择和鼠标判定，未改驱动或设置。
- 对当前 `gameSteamContext.ts` 和真实解码器执行内存夹具，确认刷新先发时普通读取复用，普通读取先发时显式刷新仍独立提交，单订阅者取消不影响另一订阅者，最后一个订阅者退出时取消底层读取，换代后重新发起请求。未生成临时文件。原游戏策略夹具本轮退出 0。

## 续测与当前构建身份

- `mouseMode.get` 每个共享 IPC 只挂一组完成回调；取消的订阅者立即移出集合，发出 IPC 前全部取消时跳过提交。内存检查通过普通/保存分流、同步重入、末订阅取消、过期失败隔离和错误后重试；`vue-tsc`、Vite 生产构建通过，临时目录已清除。当前 Native 鼠标首次移动夹具通过 308 项，普通窗口夹具通过 47 项（真实私有桌面 HWND、模拟 provider）。
- 再验上一包时收到 `EXPORT_SOURCE_CHANGED`。在本轮鼠标桥接编辑前已有 6 个记录的输入发生变化（Native 主文件、三个 Native 头和两个 Decky 夹具）。本轮桥接变更也需要新包。实装仍为旧版，当前终端无管理员或系统采样权限，WPR 未开录。
- `nativeValveReadCurrentTarget` 的两次 EXE 查询均读取会话、路径和出生时间，第二次在规则验证返回后复核，再通过目标代际检查。该路径可到达睡眠暂停，现阶段保留这道现场复核；没有高频调用或峰值证据。合成手柄总线的 PnP ProblemStatus 为 `0xC0000182`，仅记录状态值，未改驱动。

## 重建验证

- 首轮 Native 编译在虚拟手柄启动调用处报 C2660。主线启动调用现在向载荷校验传入已有电源作用域的取消回调，直接调用校验的 GPD 回归夹具也同步采用明确的参数。修正后二轮 Native 完成编译和链接，SHA-256 `5900a484ae436d68a598412bcc1f453367c01b90ab232c6e455a6ee5793bffa8`，优化继承构建检查通过。
- 二轮封存拒绝，期间 `native/monitor_hwinfo_manager.h`、`native/monitor_hwinfo_transaction.h`、`native/sleep_kernel_cycle.h` 变化。原拒绝回执 `Build/Validation/ExportIdentity/REJECTED-ee311e490b5f4bf582c74e1d652d565d.json`。ZIP 仍为上一轮产物，临时 SDK 和本轮约 291 MB 的 `main.obj` 已清理。
- USB/IP Native 载荷与重放回归通过 40 项，负例被拒，测试目录已清理。

## 当前实装归档与新版宿主峰值

- 实装已切换为 `8c4659173c7e0f82bde8f636b33960feed56f2ebe5f1676286ed74165fc98e2a`，磁盘 EXE SHA-256 `174b7eaf9e86d1e2f264d7ffa2897ad7ff24230414fa799a1c6b5c485074a06b`。匹配包在 `C:/Codex-Work/ME1212-FinalReadback/Release/Packages/YeManCC.zip`，SHA-256 `7389719fb0ab1d3e15d7563e1a342fe63fe5a00a45d05fc6abeaf3607370941f`。现有部署入口的归档读取与已装前像验证通过，归档 679 项，包含身份账本、Native 和 Fan 载荷的实装对照。该包的两个桥接源码哈希与当前主线不同。
- 主进程 PID 628 / birth 134415234311480428。两次 10 秒只读采样各有 32 个持有的初始宿主线程及 90 个完整桶，前台均为 ChatGPT PID 25052/HWND 67488。第一次所见 BUS 线程 TID 55880 由同代日志绑定。第二次抓到 448,641,790 cycles / 107.425 ms 峰，领先的 TID 27740 和 45856 均按持有句柄核对 PID 和出生时间后读得 `YMCC.IpcPool`，分别贡献 103,536,690 和 95,428,180 cycles。下一桶领先 TID 31016（167,504,780 cycles）同法核实为 `YMCC.SteamRecovery`。这些数据覆盖宿主线程，具体命令、子进程与同场景 A/B 仍待验证。采样无文件输出。

## Steam 上下文读取复核

撤回 `gameSteam.context.get` 加入 `refresh` 的改动。Native `refresh` 排队后可直接返回 `association-refresh-queued`。`get` 读取 Tracker 缓存并调用 `watchPendingCompletion`，负责登记完成通知。同目标同命令继续共享在途请求。内存测试覆盖两种命令到达顺序和各自并发去重。游戏策略夹具 200 项与类型检查通过。当前安装代的生命周期日志缺少 `ipc-worker-peak-span`，峰值桶的命令归属仍待测。

## 主线快照整包与现场调用栈

- 在 `C:/Codex-Work/CPU1212-cb860156` 构建经索引复核的主线快照，使用 SHA-512 校验的 .NET SDK 10.0.400。类型检查、游戏策略 200 项夹具、Native 构建、优化继承门及 TestExport 679 项解包校验均通过。build ID `d0eb0fb9da667595cf2ed260c4149152e181da35ada22b1297a56d2b020492b8`，ZIP SHA-256 `8D38D70ACC89469103E13B5828245AC4A2243ED4AFEE2EA3322F2BE6A887CBF4`。该快照和构建结束时的主线相差四个并行修改的文件，鼠标状态去重仍在主线。
- 现场基线为 build `85bf48b0bed7415f6dde8164286f0946ff5df1f47e813cd1bd35901e2d83d24d`、PID 49088、birth `134415246705227825`。已装前像匹配的 679 项回滚 ZIP 来自 `C:/Codex-Work/ME1212-PendingExit/Release/Packages/YeManCC.zip`，SHA-256 `AD5D4F9FC76305E01F1CBFED3AA1D9EC5FD7ACDDE29A62ED454FDDEFA795CC82`。10 秒宿主线程计数覆盖 33 个初始线程、90 个完整桶，前台 HWiNFO64，峰 `19,159,080 cycles / 106.632 ms`。
- 使用标准 RunAs 获得管理员令牌并完成 10.037 秒 WPR Samples 记录。ETL SHA-256 `B39E50D7E437B5C92CC31D36E4A4552F916486043ADE78E4700DFF83375D7482`，ETW 报告 0 丢失，112 个宿主栈样本与 TID/QPC 匹配。同代角色记录将其中 60 个归到 BUS tick TID 37960、36 个归到 UI 主线程 TID 4080。记录期间有 Native 编译，采样用于定位，实装 PDB 未匹配，热点函数与 CPU 降幅仍待验证。与前一代 IPC 峰分开记录。
- 本机合成手柄总线仍为 `CM_PROB_FAILED_START`，当前 Steam 安装库未找到 CK3 1158310 清单。实机摇杆回归待完成。
- 本机首次部署因提权进程未继承 Node 路径失败。普通前像回滚成功，旧宿主重新启动，使用原包重新核对已装 Native、身份与 Fan 载荷通过。第二次使用显式 Node 目录。
- 重试在任何安装改写前以 `LOCAL_DEPLOY_PREIMAGE_CHANGED` 退出，冲突路径为 `PowerControl/feature-assets/virtual-gamepad/YeManInputHost.dll`。本机并行安装代 `60d8bac5c0125a2624c7447a3847bec022fa3c085b971d5c7dbf7ae8953cb1bd` 已运行，PID 50084，birth `134415262440625505`。候选 ZIP 仍保留，当前实装 Web 入口 `assets/main-C4ujicm2.js`。
- 对当前实装追加只读 10 秒采样。34 个初始宿主线程，89 个完整桶。最大桶 `50,091,560 cycles / 108.303 ms`。同代且同线程出生的 UI 主线程 TID 56116 贡献 `40,281,970 cycles`。采样期间前台有变化，命令归因及同场景 A/B 待测。
- 已清理临时 SDK、Native 对象、前端依赖及重复的封包目录。保留验证 ZIP、短时原始 CPU 栈、源码与封包身份记录，以及部署恢复记录。

## Native IPC 事件字段去重

- `ipc_dispatch` 从解析后的 JSON 中读取一次 `event`。按键反馈、陀螺仪订阅、风扇节点编辑和滑条编辑共用该字段的字符串视图。普通命令的正常收件路径从四次字段查询减到一次。字段类型错误和非对象消息保持原 JSON 异常。
- 对照编译执行了 20 个路由和异常等价用例。现有控制器原生回归 68 项通过，4 个负向变体均被原断言拦截。首次运行暴露自定义 Steam 库发送替身签名滞后，已按当前生产签名同步。两个临时夹具目录均已清理。
- `app.exit` 投影夹具仍待对齐并行改动。改动前的还原源已在旧 renderer 分支哈希处失败，更新本轮两段投影后，当前源前进至旧异步命令准备锚点失败。真实 WebView 收件和 CPU 成本留待整包实装后验证。

## 前台窗口类转换与当前安装代

- `foregroundUtf8` 直接借用输入文本。原生窗口类从栈上的 Win32 字符缓冲转 UTF-8，省去先构造临时 `std::wstring`。路径转换、匹配与重试逻辑保持原样。
- 运行现有鼠标进程边界夹具，906 项通过。120 次稳定观察在模拟 WinAPI 端共计 1 次镜像路径查询、1 次进程创建时间读取和 120 次窗口类读取。夹具覆盖同 HWND 的窗口类、根窗口变化和同进程跨 HWND，临时目录已清理。该计数只描述夹具。源码中游戏 Tracker 的资格化读取和鼠标前台读属于不同的实况验证边界。
- 并行安装代 `9384ee2dc66b0c0d892d192a316db0e31d1db9f93ffc30488ebf6011e342af22` 已运行，PID 50000，birth `134415272182037702`，Native SHA-256 `0555E26413E7430CA8FF489BD28CC4D71B6074E0C839CA722D7AC73D606A225C`。通过现有安装前像校验绑定 679 项回滚归档 `C:/Codex-Work/ME1212-Deadline/Release/Packages/YeManCC.zip`，SHA-256 `8A0DE4D46CD4F9CFB7BD8230AFA7B1F68040A5B8A4DC68251F2FE93341AC1916`。构建输入与三处优化前像匹配。
- 同代 10 秒只读计数覆盖 37 个初始线程和 91 个完整桶，全部观察边界前台为 HWiNFO64 PID 10296。最高 `10,446,420 cycles / 123.116 ms`，领先线程 TID 57120 的角色尚未确认。第二位 BUS tick TID 10496、第三位 UI TID 49648，由同进程与线程出生记录确认。最新代早期截面有 14 条鼠标状态事件和 1 组同 HWND/PID 由待识别到确认的相邻发布。实际 EXE 调用频率与同场景 CPU A/B 仍待测。

## 当前安装代栈采样与符号构建

- 持有 TID 57120 的句柄并复核 PID 50000 和线程出生 `134415272182310764` 后，读取到线程名 `YMCC.IpcPool`。该线程贡献此前 123.116 ms 峰值桶的 6,510,630 cycles。
- 同进程独立的 10 秒 WPR 栈回放匹配 190 个宿主样本，ETW 报告零丢失。UI 主线程 TID 49648 有 108 个，BUS tick TID 10496 有 65 个，TID 57120 在这一段无匹配样本。该安装代缺匹配 PDB，当前栈只支持线程级归因。ETL SHA-256 `B4323C6CD42603FFCF8BA811A10E92B12E9EF63BD535603A8C6566096276E1CA`，在 `Testing/YMCC/Workspace/CPU1212-03252800/StackCapture/20261212T053902925Z-3d4af22e`。
- 同一工程工作目录启动主线快照 TestExport，输入索引 `c706fcd63e65f5eea4e82c7000ec52793e740c6db70bedb9eeac9368e891ecca`，预设生成配套 PDB。前端依赖已离线安装，SDK 下载和编译使用独占目录。

## 符号版实装与壁纸库存解析去重

- 冻结候选通过 Native、TestExport 和整包 679 项校验。实装 PID 18400，birth `134415289572078183`，build `af215f474d9b738bff62d7aa0d04534c2c8db433f04a4d9e4a5c1a7663afbac6`，Native SHA-256 `DB50B46BCA845CC47268102CAB458FE7CECB4C9F5382B3D2EB83D865F408096B`。候选 ZIP SHA-256 `169F0BF9AE6BFC5DCE62E5EC7ABD8ED7FC7D9AFBD9460C6C88BCA3F5D75906E6`。首次部署缺 .NET SDK，回滚后用显式 SDK 环境重试成功。
- 候选的 10 秒 WPR 回放匹配 225 个宿主样本，ETW 报告零丢失。PDB 将 16 个 handler 帧定位到冻结 `native/main.cpp:93788` 的 `gameMedia.inventory`。原始 ETL、匹配 EXE/PDB 和符号报告在 `Testing/YMCC/Workspace/CPU1212-03252800`。旧代与候选窗口尚未配对。
- 主线手动覆盖身份校验现使用 256 KiB 原始字节上限的单槽缓存。每次重新打开并读取，完整字节一致时复用不可变 JSON，随后执行原身份校验。原生媒体 294 项通过，含同内容重复查、同长度同修改时间替换、损坏文件和恢复后的身份读回。
- 基线仅反转该去重段。两臂以 MSVC /O2 分别编译，每个新进程执行 4 次 `Store::inventory()`，共 7 对交替顺序。合成夹具包含 80 个已验证游戏及 700 个无关手动覆盖。结果摘要均为 `79c01a0474bf85b`。调用线程周期基线 `[1503805890,1438965330,1444078030,1412639870,1483358100,1495996230,1494529500]`，候选 `[534796160,539521430,545096380,534526980,543182450,546619010,527984530]`，中位数比值 `0.3637162395`。当前安装为此前符号版，库存改动待整包实测。

## 库存去重实装与后续采样

- 将主线 `compatibleManualIdentity` 的去重改动移入上一套实装冻结源码。两套源码的 `native/shared_game_media.h` 只替换该方法，候选头与本轮主线头 SHA-256 一致。TestExport 退出 0，`PACKAGE_OK`，版本回读 `0.0.49`。候选 ZIP SHA-256 `4F76CA51C6BE88E29F5DE5905C4B74C7372599AF654F77A855FE70F809DD7EA4`，Native SHA-256 `90656DDEA80FB639D6DAF965D42A10FEE53B9F6CDFCC90A006F1C49404B68A36`。
- 本机 `C:\SOFT\YeMan\YeManCC` 的事务回执为 `COMMITTED_VERIFIED_MAINLINE_LOCAL_PACKAGE`。部署脚本启动 PID 56396 后，生命周期日志记录了正常退出和后继启动。现场复核候选进程 PID 57468、创建时间 `134415309014088772`，程序仍响应，磁盘 Native SHA-256 与候选一致。上一轮符号版 ZIP 作为回滚包保留。
- 同一日志口径的启动库存结果均为 25 个目标、11 个已验证身份、6 条 Steam 快捷方式，原因 `ready`。旧进程 PID 18400 的 `elapsedMs` 和 `awakeElapsedMs` 为 16、17，候选 PID 57468 为 16、13。该对照没有控制启动负载，实机峰值降幅未通过验证。
- 对 PID 57468 录制并回放 10 秒 WPR 栈，匹配 286 个宿主样本，ETW 报告零丢失，匹配 PDB 解析全部 386 个不同 Native RVA。`sgStaticScanTimer` 的工作闭包出现在 92 个样本中，调用树涉及 `Native::collect` 及 `Native::sample`，设备属性和软件读回均出现。输入捕获定时器出现在 67 个样本中。栈帧计数可以重叠，未取得鼠标和 Tracker 针对同一前台实例的重复查询计数。库存启动请求早于该窗口。ETL SHA-256 `98CFA306367D2F3B231180AB702BBE11A34C96DC14A9B796644AC1E05D7403C1`。打包日志、部署回执、ETL 与符号报告在 `Testing/YMCC/Workspace/CPU1212-InventoryAB`。

## 静态唤醒设备属性对照

- 复核静态唤醒扫描的读路径。收集负责候选和受保护祖先，计划观察使用有界快照，写前、写后与写入准入分别检查现场。保留这些读取边界。
- 对实机 259 个 PnP 设备调用原 `property` 和仅移除 `REG_MULTI_SZ` 临时字符串的版本。MSVC `/O2 /W4 /WX` 编译成功，计时前后每臂对四种设备属性逐项比较，两次检查共 2072 对输出相同。每组每臂重复 16 次，交替执行先后顺序。11 组中候选仅赢 3 组，线程周期配对中位比 1.066348，候选搁置，主线未写入。
- 第一轮原始周期见 `Testing/YMCC/Workspace/CPU1212-StaticWakeProperty/first-pairs.log`，SHA-256 `80E8310EE2700797A9CCD46C3DBEEB80FC7252CE08FC107926285A9E5224CE93`。夹具源 SHA-256 `09A31CB75C4012C2E51B2092723C5E4094F8580507A54CF73B274AD7BC9AF1AD`。登记后清理临时夹具源、EXE 和 OBJ。测试仅调用设备枚举和属性读取。

## 静态唤醒设备名去重

- `parseArmed` 现在每行只执行一次 UTF-8 解码及宽字符小写转换，将同一个结果用于设备标签匹配和 UTF-8 键生成。匹配、格式校验和结果发布使用原路径。
- 从当前生产源码提取旧、新函数，以 MSVC `/O2` 编译。1050 组对照的返回值、错误值、结果集合逐项一致，涵盖中文、空列表标记与真实同名设备、未知标签、重复标签以及随机损坏数据。259 个节点、29 行已知设备的合成夹具执行 11 组交替对照，候选领先 10 组，线程周期配对中位比 `0.9311141824`。原始数据在 `Testing/YMCC/Workspace/CPU1212-StaticWakeNames/pairs.log`，SHA-256 `283E442A27CD7332DB45D4A379B735A27CBA6A5973B883E17CFBCF8D9F7C89EB`。匹配的改动已写入主线，等待整包实机复验。
- 本机普通 `sleep-facts.log` 的 2026-12-12 14:37:01.985 与 14:45:53.667 两条延迟扫描回执各记录四次软件快照装载、三次日志持久化、零次写入。装载累计 uptime 分别为 1280 ms 和 1203 ms，扫描分别为 59453 ms 和 60328 ms，节流请求分别为 56291 ms 和 56041 ms。两次的候选分类各含 1508 个软件项、2 个定时器、0 个设备，结果都是 `partial`。后续按装载边界对照软件快照刷新条件，这些耗时字段为 uptime。

## 软件快照调用方名称去重

- 静态唤醒的 `overrideCallerNames` 现在每个已通过参数校验的调用方名称只生成一次规范键。注册表仍按原顺序读取，后续 CLI 对照和观察缓存的期限沿用原实现。源码可从通知失效、到期、达到复用上限或强制刷新进入装载。现有实机回执仅报告总装载次数，单次触发原因待定位。
- 从当前主线提取该方法，以 MSVC `/O2 /W4 /WX` 编译旧、新版本。用当前本机只读注册表收集 1511 个名称，比较实际函数输出的完整映射。计时区间内每臂每组执行 24 轮，11 组交替先后顺序，所有映射一致。候选赢 9 组，线程周期配对中位比 `0.9409581119`。计时包含两臂相同的映射比对，取消和截止时钟使用夹具替身。原始计数在 `Testing/YMCC/Workspace/CPU1212-OverrideNames/pairs.log`，SHA-256 `D5EC9330D9F830AAD2F40B0389A4A2A989240361CBFCCA41D196B412D6CDE040`。
- 验证过的方法体已写回主线。包括 `powercfg` 和调度在内的完整扫描 CPU 峰值仍待整包复验。

## 软件候选收集去重

- 同一进程名只编码一次，并复用 FanHost 判断来登记 PID 和保护候选。进程与服务的名称各生成一次规范键。主线实际收集段通过 MSVC 编译。
- 以本机只读采集的进程和服务列表加合成边界回放两版回调，包含 339 个进程行和 752 个服务行。所有轮次的候选、保护项、错误项逐项一致。11 组交替对照中候选领先 9 组，线程周期配对中位比为 `0.9308472059`。该范围包含组装和比对，不含现场枚举或扫描调度。原始计数见 `Testing/YMCC/Workspace/CPU1212-CollectCallers/pairs.log`，SHA-256 `708479831290C8D29F9193C108B15287BFFE868DEDB0C82351488F023E24D018`。

## 静态唤醒去重整包实装

- 在本机基线的冻结源码上合入三处已测去重。TestExport 退出 0，679 项解包检查通过。候选 ZIP SHA-256 `6D034836BF6C02711BE1AB23F40E44D1FE408260A5709BB2DF32460FFA9C0EE5`。Native SHA-256 `9CA18D3348828EE0906DD340482B7F899573DB84F3CDF305E4D0D10F1A60CFF8`。
- 原回滚 ZIP 的内容已变化。按当前安装的清单重建本地回滚包，677 个文件取自已安装树，另一个文件取自现有包，并保留精确的安装清单。原部署验证器读回全部 679 项、安装 EXE 和不可变载荷。回滚 ZIP SHA-256 `D2DF20D123E51D620C60C42256BE7D99C142019E8FD0F785581C9FDB92B8BF9C`。
- 部署回执 `COMMITTED_VERIFIED_MAINLINE_LOCAL_PACKAGE`，运行 PID 25080、创建时间 `134415327692590868`，build ID `975fb6db785ced8dc326645395b323b0acb5bfa8de6f0719c6d4828d9ebb91f5`。
- 15:07:10 启动的实机扫描记录 3544 次节流准入、四次软件快照装载、零次写入，装载总经过时间 1216 ms，整轮 59359 ms。状态 `partial`，末次错误 `candidate-identity-changed`。前一安装代的对照分别为 3522、4、0、1203 ms、60328 ms。实机配对 CPU 峰值仍待验证。
- 使用配套符号回放候选启动后 24 秒采样。ETW 零丢失，匹配 383 个宿主样本，解析全部 419 个 Native RVA。采样在静态扫描启动前结束，主要输入捕获定时器帧有 102 个样本。原始 ETL SHA-256 `97ADE24572D50D4A47F77109C7F7D120797DDEFB6E2DCB8EB33B47C40F9BD659`。回滚包、部署回执、采样和符号均在 `Testing/YMCC/Workspace/CPU1212-StaticWakeAB`。

## 覆盖整轮静态唤醒扫描的现场采样

- 已部署的 Native SHA-256 `9CA18D3348828EE0906DD340482B7F899573DB84F3CDF305E4D0D10F1A60CFF8`，重启 PID 53444，创建 FILETIME `134415330465501223`。同代扫描由线程 52440 发出，UTC 07:11:47.621 至 07:12:46.806，状态 `partial`，四次软件装载，累计经过 1204 ms，写入调用 0 次。缓存刷新原因尚未逐次记录。
- 78 秒 Samples 回放匹配 1019 个宿主样本，ETW 零丢失，匹配 PDB 解析全部 989 个 Native RVA。线程 52440 的 `overrides` 命中集中在相对采样起点的 52、56、60、64 秒桶，计数 8/11/12/11，`overrideCallerNames` 为 4/4/5/5。帧计数存在重叠。四秒间隔同时与 4000 ms 观察期限和 256 次复用上限在 16 ms 节流下的间隔相近。证据位于 `Testing/YMCC/Workspace/CPU1212-StaticWakeAB/ScanCoverage`，ETL SHA-256 `C38DF85F937BE1D26771323C0CCD4CFAE94A1C55D90D20A4A3B4821E2B117939`。

## 软件快照解析去重

- `parseOverrides` 用三位掩码记录支持的标志，确认注册表名称具有唯一匹配后才生成 JSON 数组，保留原排序、拒绝条件、部分结果和错误。现行的刷新期限、使用次数、通知失效和写前读回继续沿用源代码中的原路径。改动已写入唯一主线。
- 用 MSVC `/O2 /std:c++17 /W4 /WX` 编译同一生产函数前后版本。本机 `powercfg /requestsoverride` 字节与只读注册表名称组成 1511 名称的输入。每轮对照分别通过 12002 项，检查返回值、错误和完整输出，包括多候选歧义、重复标志、重复章节、缺少证据及已有部分输出。两轮各 11 组交替计时，每臂 32 次实际解析并比较完整输出。候选分别赢 8/11、11/11，线程周期配对中位比分别为 `0.9293604114598143`、`0.9513024254702546`。
- `Testing/YMCC/Workspace/CPU1212-OverrideFlags` 保留 `pairs.log`（SHA-256 `16A0510A61C9645FE3923D61F6F6A1D7F957FB9EBFC46666954420E6CC54DBCD`）及 `pairs-confirm.log`（SHA-256 `F31DD0868EE7A75EA10EF97608BED17FB3F81349D99854E667B7AEC53A6A17CE`）。计时范围为已取得 CLI 与注册表名称后的解析及对照。整机峰值验收继续使用配对的调度采样。

## 快照解析去重整包与现场复验

- 候选以已实装的冻结源为底，只合入本次 `parseOverrides` 修改。首轮复制过宽排除 `bin`，共享依赖预检失败。恢复同一冻结树的依赖后，TestExport 构建和打包退出 0，通过 679 项解包校验。ZIP SHA-256 `786B9A672C9EAE97F0014FFC6089AC6E3A4718B1A7AEF4BE3711D3E8D0FD4CF9`，Native SHA-256 `9E67015DE7918DA85C091E93AD395F339B61010090DF671685C6AF2231476C24`。部署外层等待 60 秒超时，原部署随后完成并留下 `COMMITTED_VERIFIED_MAINLINE_LOCAL_PACKAGE` 回执。当前 PID 43500，创建 FILETIME `134415346274243971`。回滚包为上一实装的原 ZIP。
- 首轮基线录制在 Windows PowerShell 5.1 编译 `Add-Type` 时失败，切换提权 PowerShell 7 录制成功。候选原 35 秒回放触发 200 万区间容量上限。保留首失败回执，在私有回放器中于原身份和窗口校验后各取原始采样的第 12 至 30 秒（`lo += 12_000 * Ms`，`hi = lo + 18_000 * Ms`，输入窗至少 30 秒）。两侧离线回放均为零丢失及 `PARTIAL_INTERVAL_OBSERVED_PEAKS_ONLY`。
- 两个 18 秒窗口中，10/25/100 ms 宿主峰值从 `10.0671/14.2134/20.5800` 到 `9.3205/10.0623/15.8959` 调度 CPU-ms。250 ms 宿主下界/上界从 `23.7198/30.9882` 到 `22.0313/22.6057`。基线整轮 1508 个软件项、4 次装载、0 次写入调用，候选 1509 个软件项、8 次装载、1 次写入调用。两轮均为 `partial`。相同负载下的峰值收益尚待复验。
- 基线报告 `CPU1212-StaticWakeAB/BaselinePeakPwsh/ReplayShort/PEAKS.json`，候选报告 `CPU1212-FlagsAB/CandidatePeak/ReplayShort/PEAKS.json`。同代扫描原始行在 `CPU1212-FlagsAB/scan-facts.jsonl`，SHA-256 `3BC9480A7694525752AF83901621CCF9164000D14A581BAF33B9EF9A357F3C7E`。相对路径以 `Testing/YMCC/Workspace` 为根，保留 ETL、匹配 EXE/PDB、回滚包和部署回执。

## 软件快照调用方集合去重

- 注册表枚举仍逐项校验类型、大小、名称及规范键。解析只查询规范键是否存在和键总数，因此删除集合中未使用的原始名称副本，用 `std::unordered_set<std::string>` 保存规范键。重复键拒绝、命令读取、缓存刷新及写前写后读回沿用原路径。改动已写入唯一主线，当前已部署的 EXE 仍为上一轮构建。
- 用 MSVC `/O2 /std:c++17 /W4 /WX` 编译两版实际枚举和解析函数。本机注册表只读取得 1512 个规范键，校验键集合、解析输出、错误和失败时的部分输出。在已填充集合上重跑枚举，确认两版均拒绝重复键。两轮各通过 10003 项对照，各计时 11 组、每臂 24 轮。两轮各赢 9 组，线程周期配对中位比分别为 `0.9337188561488761` 和 `0.9417001403770676`。计时包含注册表枚举、解析和结果对照，命令文本在计时前取得，取消时钟由夹具替代。
- 原始计数 `Testing/YMCC/Workspace/CPU1212-OverrideNameSet/pairs-1.log` 与 `pairs-2.log` 的 SHA-256 分别为 `035C24EDDFFFEAD74208EDCE8E97BD0C49C07AAA61D015DA4B851576160F706A` 与 `41BA463F187A4DCDFC6F334E9E3437B038E16DD7B224CE16804D57FA7D273D30`。临时源码、对象、EXE 与输入副本已清理。

## 软件快照解析的缓冲区及查询复用

- `parseOverrides` 原地截短已去除前导空白的行缓冲区，减少每个可行分割点的临时字符串。用 `lower_bound` 判重并将查到的位置作为插入提示。保留歧义与重复键的拒绝顺序、部分输出和标志顺序。已写回主线。
- MSVC `/O2 /std:c++17 /W4 /WX` 编译原函数和候选函数。用本机 1512 个规范键及命令输出测试，并加入空白、Unicode、空行、重复节和预填输出等边界。两轮各 20002 项对照通过。每轮 11 组交替计时，每臂每组 32 次完整解析和结果对照。两轮分别领先 9 和 11 组，线程周期配对中位比为 `0.8813154575246264` 和 `0.8744914753963327`。
- 原始计数位于 `Testing/YMCC/Workspace/CPU1212-OverrideParseCopies` 的 `pairs-1.log` 和 `pairs-2.log`，SHA-256 分别为 `03D572787BD35BB2CF06E048B44ABD347B1D92D86BCF57B874E5CD7566B90094` 与 `2352AD9CB8E0844A915A8A2D4850595A3DDDB64A41F68109219A6B441E032D1C`。临时夹具与本机输出副本已清理。

## 解析去重整包与本机恢复

- `Testing/YMCC/Workspace/CPU1212-ParseCopiesAB` 的候选基于上一已验证实装的冻结树，合入调用方集合与解析缓冲区去重。TestExport 构建及打包退出 0，679 项解包校验通过。候选 ZIP SHA-256 `20AE69ACF4BB32765352DBAF6D7071F311BBB5FFBB98EF5115FA9E48222D27D2`，Native `1E9D80EE1E6589B91BF38EB473F5C922FC5BF3AEABF60E735E822C23C9A4077B`。
- 提权基线重启 PID 28744 并完成 18 秒调度采样，回放零丢失，`PARTIAL_INTERVAL_OBSERVED_PEAKS_ONLY`。基线同代扫描 4 次装载、0 次写入。部署期间 Explorer 提前启动 PID 24768。启动来源尚待确认。同代扫描 8 次装载、1 次写入。原部署子进程退出 0，外层因 `yeman-settings.json` 后续写入报 `REPAIR_REQUIRED`。保护分支保留后续内容。文件占用导致原回退留下候选主 EXE 和恢复助手，9 个候选程序文件已回到上一版。候选侧缺配对 ETL。
- 正常关闭该实例并等恢复助手退出后，从上一实装的固定 ZIP 恢复两份文件。首恢复脚本在 ZIP 目录分隔符预检处退出，第二次按档案实际路径规范化后通过。284 项程序文件及 122 项不可变载荷逐项匹配上一版。旧版重新运行于 PID 28148、创建 FILETIME `134415365837198857`。原失败回执、恢复回执、候选包及 PDB、基线 ETL 和冻结源保留，清理临时脚本和 601027708 字节 Native 对象。

## 本机补测与峰值归因

- 使用同一候选 ZIP 再执行本机部署，`CPU1212-ParseCopiesAB/Testing/YMCC/Evidence/RetryApply/LOCAL-DEPLOYMENT.json` 确认 `COMMITTED_VERIFIED_MAINLINE_LOCAL_PACKAGE`。部署前至候选启动前设置文件哈希一致。候选 PID 15420，创建 FILETIME `134415371651396862`，build ID `93c0e04c565e8723c139691d8df3886184eb5982399f83844e2904566be94261`。上次提前启动的父进程是 Explorer，任务计划、Sysmon 和 Security 现有日志未提供启动触发证据。
- 从进程出生后约 101 秒采样，两轮分别覆盖 18.005 和 18.016 秒。两轮均零丢失且回放状态为 `PARTIAL_INTERVAL_OBSERVED_PEAKS_ONLY`。基线为 1509 个软件项，候选为 1510 个软件项，整轮均 4 次装载、0 次写入。基线 25 ms 宿主峰值为 9.8308 CPU-ms，候选为 20.3631–25.7724 CPU-ms。100 ms 宿主区间从 13.6745–22.3936 CPU-ms 到 26.2966–55.2494 CPU-ms。两次窗口的宿主峰值升高。当前样本量和负载差别留下因果归属缺口，整机降峰验收未通过。
- 候选最大有效 100 ms 窗口内，静态扫描线程 6436 占 19.2669 CPU-ms，线索集中在 `Native::overrideCallerNames` 与 `Native::command`。PDB 解析全部 127 个宿主峰值 RVA。此线程的 11 个同窗栈样本中，10 个含 `Native::overrides`，其中可见 8 个注册表枚举帧和 2 个命令调用帧。该窗有 5.6157 CPU-ms 来自主线程 55884，样本可见 `wWinMain` 和 Win32 窗口路径。峰值现场优先追踪读取成本。两端 ETL、回放、候选符号和扫描原始行位于 `Testing/YMCC/Workspace/CPU1212-ParseCopiesAB`。

## 注册表调用方 ASCII 名称去重

- 现场峰值栈指向 `overrideCallerNames`。主线新增 `overrideNameKey`，在同一次遍历中为 ASCII 名称检查控制字符、转小写并生成带类别的规范键。非 ASCII 名称沿用 UTF-8 验证和 Windows invariant 大小写转换。注册表枚举、值类型校验、歧义拒绝、CLI 交叉核对及写前写后读回仍按原路径执行。
- 用 MSVC `/O2 /std:c++17 /W4 /WX` 编译原函数和候选函数。每轮比较 147222 个名称输入，包括全部单个 UTF-16 码元、嵌入码元、随机混合名称和长度边界，并对照本机注册表的 1513 个规范键及重复键拒绝结果。两轮各执行 11 组交替计时，每组每臂 32 次实际只读枚举及结果比较。候选两轮均领先 11/11，线程周期配对中位比为 `0.8938611955642074` 和 `0.8927144467223769`。
- 原始计数位于 `Testing/YMCC/Workspace/CPU1212-OverrideAscii` 的 `pairs-1.log` 和 `pairs-2.log`，SHA-256 分别为 `F0746E6FBAEAD38318CD4D02AC200423882E198052F5E7FE371C98B3CA94F7C8` 和 `BC9AF919E1F23B3FA4C4339F34FA23BB1FA6F2125233AD95A02600DB79C3837E`。当前运行上一轮的已校验包。本次改动的整包峰值复验待执行。

## ASCII 名称去重整包与实机配对

- 首包在上一 CPU 候选源码上构建并通过 679 项解包校验。部署时 PID 15420 已由并行 HWiNFO 监控修复部署替换。首包在进程身份检查处退出，现场由 HWiNFO 包接管。其后将同一去重补丁叠加到 HWiNFO 实装所用冻结树。反向应用两段变更逐字节恢复该冻结树的 Native 源文件。
- 叠加包的构建与 TestExport 退出 0，679 项解包校验通过，ZIP SHA-256 `40C24FDDFFC9DD45989C8E25A48DDC185959BBBC17D1306C93B7F1D52063D4F1`。本机回执为 `COMMITTED_VERIFIED_MAINLINE_LOCAL_PACKAGE`，可变文件回读通过。候选 PID 7288，出生 `134415390348736140`，Native `DAC17F3C313F4F7AB6F5F3A9818B5291660133B6F564F2F44DBB9023C299316A`。回滚 ZIP 为监控修复的已验证包。
- 两份 18 秒调度记录均零丢失，回放状态均 `PARTIAL_INTERVAL_OBSERVED_PEAKS_ONLY`。两轮扫描均含 1510 个软件项、4 次装载、0 次写入。基线设置启动前 SHA 与候选设置启动前 SHA 不同，两次都只覆盖扫描末尾约 1 至 2 秒。宿主 25 ms 峰值 `12.2710→9.5614 CPU-ms`，100 ms `13.1046→17.3375 CPU-ms`，250 ms `16.2420→18.6774 CPU-ms`。峰值验收结果混合。
- 私有回放按原调度区间与覆盖规则选取同代日志所示扫描线程。两侧各只有一个绑定线程实例。扫描线程的 25 ms 峰值 `11.8731→9.4011 CPU-ms`，100 ms `12.0950→16.7185 CPU-ms`，18 秒内已观测调度量 `16.5426→20.6688 CPU-ms`。证据位于 `Testing/YMCC/Workspace/CPU1212-AsciiMonitorAB` 的 `BaselinePeak` 和 `CandidatePeak`。保留双侧原始 ETL、扫描日志、回放、配套包与符号。已清理两轮 Native 对象、临时部署脚本和私有回放器。

## 覆盖候选的四次软件装载和扫描收尾

- 正常重启同一已安装候选，PID 58048，出生 `134415393445130147`。30 秒调度记录从 `08:57:00.8449221Z` 到 `08:57:30.8485988Z`，状态 `PARTIAL_INTERVAL_OBSERVED_PEAKS_ONLY`，ETW 零丢失。扫描从 `08:56:45.658Z` 到 `08:57:27.304Z`，报告四次软件快照装载、零写入。ETL SHA-256 `55cc9b9447bce3b799e19631a2c44b762920cc2d8b9e3c4b66eb2ce758be84c1`。
- 基于原调度回放增加同代扫描线程的分桶和逐样本记录。线程 45640 总调度量 182.0858 CPU-ms，匹配 172 个栈样本，180 个 Native RVA 全部解析。`Native::overrides` 栈集中在相对第 11、15、19、23 秒，命中 11/17/8/14，注册表枚举分别为 5/4/4/5，命令读取分别为 2/6/1/5。四个时间桶与操作回执的四次装载对应。单侧记录确认本次覆盖，完整同阶段配对待取得。
- 工作线程 25 ms 峰值为 9.8791 CPU-ms，位于第 15 秒的软件装载附近。工作线程 100 ms 峰值为 15.4417 CPU-ms，位于扫描结束前约 100 ms。该窗口的匹配栈可见 `finishScan`、`persist` 和策略对象析构。对后续读路径和收尾成本分别计时。扫描回执、逐样本回放、符号及分桶见 `Testing/YMCC/Workspace/CPU1212-AsciiMonitorAB/CandidateLoadWindow`。临时脚本和私有回放程序已清理。


## 静态唤醒校验微优化与回归

- `native/sleep_static_wake_policy.h::valueValid` 的软件标志校验从临时 `std::set<std::string>` 改为最多三项的掩码校验；用 `get_ref<const std::string&>()` 借用 JSON 字符串，不复制字符串。只接受唯一的 `AWAYMODE`、`DISPLAY`、`SYSTEM`；设备、计时器和调用位置不变。
- 原函数/候选函数以 MSVC `/O2 /std:c++20 /W4 /WX` 实编。两轮各 64,480 项对照，每轮 11 组、每臂每组 120,800 次；候选各轮领先 11/11，线程周期配对中位比 0.3349557604、0.3383184166。微基准不等价于整机 CPU 降幅。
- 2026-12-12 使用 `python tools/sleep_residency_evidence_selftest.py --ephemeral --component-scope all` 执行完整声明范围：`passed`、compile/run exit 0、38 用例/12,950 检查、`staticWakeStatus=EXECUTED`，源身份稳定。夹具仅使用模拟边界；未触发真实睡眠、ETW、powercfg。构建 EXE/OBJ 按 ephemeral 清理策略删除。
- 原始计时日志：`Testing/YMCC/Workspace/CPU1212-WakeValueValidation/pairs-1.log` SHA-256 `D8321B7ECCE6C3332F1CBF35FFE5E0D0922F32B28295147E611374267A10D67C`；`pairs-2.log` SHA-256 `9B2F699D24B196323C350121F160BD7F56B18310AFCC0A9AC7CAB10D7E3942DA`。

## 日志序列化缓冲区实验结论与清理

- 对 1510 条、508,712 字节的固定 journal、3 次持久化等价执行 3,077 项字节检查。候选每轮均值中位表现不稳定：配对中位比 1.001485、0.977398，候选胜出 5/11、8/11。没有可靠收益，本轮不采纳，不改生产日志路径。
- 保留原始计时：`Testing/YMCC/Workspace/CPU1212-JournalBuffer/pairs-1.log` SHA-256 `B68EB60A8BAA54E2559330FBF6D85B3AD4F1CB22E65DC57AC9E7D8C6DA28A762`；`pairs-2.log` SHA-256 `48001DE7C43138C789383FFCAB9231150A917A840418A64D750D8A088B48287C`。两目录临时源码、构建脚本、EXE/OBJ及快照前后像均已删除，仅保留两份小型原始计时日志。

## 当前验收边界

- 上述静态校验改动在当前主线；本轮未构建完整产品包、未部署，也未声称整机 CPU 峰值改善。运行中的 PID 58048 对应已安装 Native SHA-256 `DAC17F3C313F4F7AB6F5F3A9818B5291660133B6F564F2F44DBB9023C299316A`，不能用于证明此主线变更的现场效果。
- 既有候选扫描观察仍为 partial interval：完整软件扫描/收尾栈覆盖和可比基线不足。需要沿匹配构建、同设置、同扫描工作量的完整 A/B 继续定位 `finishScan`/`persist` 热点；当前三次持久化计数不能单独证明生成了重复文件或重复状态。


## 扫描快照刷新中的注册表重复枚举定位

- 复核同代候选 PID 58048 的 30 秒 ETW 与原扫描回执：扫描覆盖四个软件快照装载桶；线程栈中 `Native::overrides` 四桶分别命中 11/17/8/14 个匹配样本，注册表枚举分别可见 5/4/4/5 个栈，`/requestsoverride` 命令分别可见 2/6/1/5 个栈。该记录为候选单侧、部分窗口，不作为整机 CPU 收益结论。
- 当前 Native 源码显示每次软件快照刷新都经过 `overrides()`：重新枚举 `PowerRequestOverride` 下的注册表调用方名称，然后重新运行 `powercfg /requestsoverride` 并解析完整结果。扫描级 `softwareObservation` 到期/达到用途上限时会触发刷新；改变通知会使观察缓存失效。两个步骤有不同的新鲜度要求：CLI 结果必须重新读取；注册表名称集合在同一操作内、已建立的注册表通知仍确认未变化时存在复用可能。
- 同一调查确认三次 journal 持久化分别对应扫描代际/开始进度、收集后保护及错误摘要、`scanInProgress=false` 完成标记；策略还要求逐项变更在继续前 write-ahead 原子替换并 FlushFileBuffers。它们不是可直接合并的重复文件生成。
- 后续实现边界：仅在同一 Native 操作中且已有注册表 watch 持续未变化时复用只读 caller-name 集合；每次刷新仍执行 `/requestsoverride`、完整解析和核对；watch 失效、无法建立、操作边界、写尝试或不确定状态必须清空并重新枚举。需为通知改变、缺键/无法监听、同名冲突、命令与注册表不一致及写前后新鲜读建立受影响 Native 覆盖，再做完整同设置扫描 A/B。此轮仅完成源码与现场栈定位，未改 Native 实现，未编译/部署，仍无整机降峰验收。


## 软件快照读路径：去掉缓存命中的第二次查找

- 跨刷新复用注册表名称的试验未采纳：通知不变不能替代原有注册表访问与值布局复核。该试验的隔离 Native 全编译退出 0（build `29096c3c…`），但未部署；试验源码已撤掉，仅留构建身份和失败证据。
- 主线 `Native::sample` 仅复用同一次读取中已完成的键查找（含无对应项）。若触发快照刷新，loader 清掉旧结果，成功后重新查询新 map。注册表、CLI、监视器触发条件、年龄/次数阈值、故障断路器、写前/写后新鲜读和 journal 均不变。
- 精确软件分支与生产 `ObservationCache` 以 MSVC `/O2 /W4 /WX` 执行计数夹具：269 项通过；缓存命中只查 1 次，覆盖命中、缺项、不匹配值、到期、256 次限额、通知失效、监视器不可用、独立新鲜读、快照失败及断路。首次夹具编译漏绑 `argValid` 失败；续跑绑定原函数后通过。时钟、监视器和数据源为夹具端口；不证明整机 CPU 改善。临时夹具自动清理，小回执在 `Testing/YMCC/Workspace/CPU1212-RegistryNameReuse/Verification/lookup-probe-r2.json`。
- 当前工作树的全睡眠套件两次在进入静态唤醒组之前退出，诊断复跑原因为 `the same original timestamp cannot inherit a retired generation's display veto`；保留 `Verification/selftest-diagnostic-rerun.log`。这是晚到唤醒用例，不能算本次改动通过或失败。未修改该分组。
- 独立执行原 `staticWakePolicyTests()`（精确生成原 parser/run 绑定）通过 529 项，回执 `Verification/static-group.json`；未运行其他组。最终版本隔离 Native 全编译/链接 `BUILD_OK`，build `62db1af654d2d21224faf87f87c0e9510519e97dd88648a14d184bf2c5592f19`，EXE SHA-256 `7c4b611b5dc327404c89e9836baceb1232819483969d21dd34708eda5b942f7d`。不制作安装包、不部署，保留 `LookupBuild/build.log` 与 Native 构建身份，删除本轮临时对象、可执行文件及辅助产物；两版构建清理合计约 716 MB。真实 CPU 峰值仍需受控同阶段对照。


## `powercfg` 输出分行：移除流和中间字符串复制

- `native/sleep_static_wake_native.inc::lines` 直接在原缓冲区查找换行并修剪，再只构造最终非空行；保留 LF 分隔、原四种 trim 字符、NUL、高字节、非空行顺序以及拥有型返回结果。注册表验证、完整解析与 CLI 调用次数不变。
- MSVC `/O2 /W4 /WX` 比较 141,076 项，其中包括只读 `powercfg /requestsoverride` 的本机输出（61,335 原始字节、1,516 个非空行）、全部双字节短输入、随机混合字节和长行。现场输入两轮线程周期配对中位比 `0.23379 / 0.22035`；短行对照为 `0.20420 / 0.20574`，四组均 11/11 领先。计时仅覆盖分行和释放结果，不代表整个解析、扫描或 YMCC 峰值。现有静态唤醒分组精确绑定 parser/run 后通过 542 项，未跑完整睡眠套件。
- `Testing/YMCC/Workspace/CPU1212-OverrideLines-ced49597` 只留小型计时、初两次测试编译失败及回执；测试源码、对象、EXE 和现场文本副本自动清理。改动在唯一主线，未部署。
- 对旧实装对应冻结树在内存验证了最小 A/B 源码投影：只叠加分行、软件缓存查找、标志校验三项 CPU 更改，排除主线并行设备枚举节奏和诊断变更；逆向投影逐字节恢复原两源文件。`matched-build-projection.json` 只证明源码边界；尚无匹配新包和双侧峰值。


## 三项去重的整包与同阶段基线

- `Testing/YMCC/Workspace/CPU1212-StaticWakeMatched` 从上一实装对应的冻结树叠加三项去重。首两次打包因隔离复制漏掉依赖目录失败，补齐原锁定依赖后 TestExport 和 679 项解包校验通过。候选 ZIP `8E15061C93FBDEEA0118FD6B93537C1A5AA5B5B7DB78CE33D069E2C18E3C36E5`，Native `525921832338F87E8B8C18F2A16342702FDF5ECD2790B236FEDD88345619144B`。整包 18 个成员哈希变化，包含生成的辅助载荷，清单见 `package-delta.json`。
- 基线预检首轮漏传 `-Mode Capture`，补齐后取得 PID 12556、birth `134415432021964112` 的完整扫描窗口，启动前设置哈希 `BB7FC677CA6DAF92FF580B3428BC91800D3C4C3ABDDDF0A8BF0FD5BD905D2E5C`。同代扫描 42.938 秒，四次软件快照、三次账本持久化、零次电源写入。58 秒 ETL 零丢失。原回放拒绝 200 万区间上限，独立回放器只上调至 600 万且通过自检，原 ETL 回放含 2,529,898 次切换，仍有 168.8753 CPU-ms 未归属。宿主 25/100/250 ms 观察峰值为 17.9497/20.9978/22.7495 CPU-ms。第一次启动前设置哈希与后续现场不同。
- 部署预检成功。首个提权应用因缺 Node，报告 `REPAIR_REQUIRED`。普通前像恢复，旧 EXE 与导出身份读回一致并启动，122 项不可变文件逐项匹配旧、新元组。提权 Node 路径预检成功。再应用在 `YeManInputHost.dll` 前像检查拒绝，现场已出现 PID 53704、build `05da48a08dce3313cfeaebd2a5a1041994cea931fd406dcc57ef9ae0bda08e05`、Native `002b170b5b7118a36a8b543ff08d58dd5c7cd6bcd498ccbf9a3c883e7fb539dc`。保留两次失败回执和当前运行版本。候选无 ETL。该基线可单独用于归因，后续成对测试须绑定当前安装对应的冻结源与回滚包。
- 清理 601,615,145 字节 Native 临时对象、私有回放器和提权脚本。保留候选 ZIP/PDB、基线 ETL、回放及部署回执。


## 当前实装的完整扫描对照

- 已定位并验明当前安装来源 `Build/Exports/MonitorHwRecover-20261212/Mainline`。ZIP 中 EXE 和导出身份与安装逐字节一致。构建账本中两份静态唤醒源文件的哈希与主线一致，包含三项去重和设备发现节奏改动。
- 正常重启该版本后用同一 58 秒窗口采集 PID 39664。两份 ETL 均覆盖同代扫描开始和结果，零丢失，均有未归属调度区间。两边各 4 次快照、3 次账本持久化、0 次电源写入。不同设置哈希及不同整包下，扫描从约 42.9 秒到 25.2 秒，宿主 25/100/250 ms 观察峰值分别为 17.9497→24.2979、20.9978→41.7255、22.7495→45.3698 CPU-ms。
- 现版三个宿主峰值窗口均跨过扫描开始。扫描线程 39616 分别贡献 23.7816、40.3370、42.0336 CPU-ms。当前实装对应构建路径缺匹配 PDB，Native RVAs 尚未解名。优先沿扫描进入和开始持久化继续定位。现场对照无法单独归因三项去重。证据在 `CPU1212-StaticWakeMatched/observed-comparison.json`，保留两份原始 ETL 和原回放。

## 静态唤醒状态摘要去重

- 旧实装扫描开始跨入宿主 25 ms 峰值，扫描线程 53680 的 80 个原生 RVA 全部用匹配 EXE/PDB 解析。18 个加权栈样本里，`swGetStatus` 命中 11 次，`Policy::Policy` 命中 13 次，`Native::load` 命中 8 次，`Native::persist` 和 `Policy::scan` 分别命中 1 次。帧可重叠。当前实装的 PE 调试目录仅有 type 13，当前版原生帧仍待匹配符号。
- `swGetStatus` 改用现有 `Policy::status(false)`，跳过仅会被 `swStatusSummary` 丢弃的逐项 JSON 明细。状态查询和扫描操作各自保留原账本加载与锁边界。异常恢复分支保留原调用。
- MSVC `/O2 /W4 /WX` 通过 1,028 组摘要等价检查。对已加载且有 1,510 条记录的账本，摘要生成两轮线程周期配对中位比为 0.0951541 和 0.0879127，两轮各 11/11 领先。定向 `staticWakePolicyTests()` 通过 542 项。现场峰值、全睡眠套件仍待验。
- 唯一主线隔离 Native 构建退出 0，日志确认 `BUILD_OK`。HEAD `2a59fa84d4c0abfb6aa51a4818bdc5e0daeaad09`，状态源 SHA-256 `009c6cbaf18f35cbd6d57b7e8ddbe0e8f4b906d669e3cac5602ceef763dc18be`，Native build `6d7b3e3850278b6a9b875a06a15155009f37d6c25da6e7cf313ff10736f978a1`。已清理 602,031,341 字节编译对象。回执与匹配 EXE/PDB 位于工作区 `Testing/YMCC/Workspace/CPU1212-StaticWakeMatched/StatusSummary`。

## 本机摘要去重观察

- 冻结旧实装源码只投影一行摘要改动。TestExport 和 679 项解包核验通过，ZIP `0fb2f64a4eaa9feca83ff8e43eae73b0c8f3058d94342482991a88de577e1a87`。整包比对发现 18 个成员变化，其中有重建的辅助载荷。部署首次因提权子进程缺少指定 .NET SDK 退出，核对旧版普通前像与 122 条旧新同哈希的不可变文件后重启旧版。补齐 SDK 后重试遇到并行安装，前像保护拒绝覆盖。
- 并行安装来自 `Build/Exports/MonitorProbe-20261212/Mainline`，运行版本已包含相同 SHA-256 的摘要源码。保留同一 58 秒采样配方的两次完整扫描。进程 44096 与 7016 各有 4 次软件快照、3 次账本持久化与 0 次电源设置写入。两份 ETL 零丢失，存在未归属调度区间，启动前设置和整包均不同。
- 较早与较晚实装的 100 ms 宿主观察峰值分别为 46.68、27.84 CPU-ms，250 ms 分别为 54.28、56.06 CPU-ms。100 ms 进程树峰值分别为 113.16、110.43 CPU-ms。下一轮可用现版同设置重放定位 250 ms 宿主峰值及 `powercfg` 进程树峰值。现场数值只支持整包观察，摘要本身的直接收益见定向计时。
- `StatusSummary/observed-installed-comparison.json` 绑定两份 ETL、原回放、设置哈希和扫描事实。合计清理 1,204,196,668 字节 Native 对象以及私有回放器。保留部署回执、原始证据和回滚材料。
- 现版 250 ms 进程树峰值 263.8725 CPU-ms。`powercfg` 子进程 PID 12008 占约 244.13 CPU-ms。回放进程结果含父 PID 和起止时刻，命令行待从原 ETL 确认。现版 250 ms 宿主峰值中，扫描线程 TID 29048 占约 46.59 CPU-ms。临时采集和部署包装脚本已删除。
- 原 ETL 进程启动事件确认，两侧峰值子进程（旧版 6896、现版 12008）均为 `powercfg /devicequery wake_armed`。每侧仅启动一次 `wake_armed`，之后各四次 `/requestsoverride`。扫描初次收集对同一份 `wake_armed` 文本还有 `parseArmed` 和后续候选枚举两次分行，后续优先核对能否共用这份分行结果。原查询次数及读回边界保留。两侧 `powercfg-children.json` 已保存，临时回放器和首次失败打包的源码副本已删除。

## `wake_armed` 扫描分行去重

- `parseArmed` 可把已完整验证的原始顺序行移交给候选收集，移除对同一文本的第二次分行。原始大小写与顺序、重复标签处理、本地化空标记、失败时不提交输出、逐行取消检查、设备唯一身份和保护判定不变；严格读回仍使用原入口，无缓存跨写入或跨扫描。现有静态夹具绑定断言随参数调整，未增加永久测试入口。
- MSVC `/O2 /W4 /WX` 实际绑定旧、新 parser：7,536 组对照匹配；现有 `staticWakePolicyTests()` 通过 543 项。主线 Native `BUILD_OK`，build `38b3928c76c54b6b07a10896f53936bc6b3d268a82b78343296a0094273ba185`，EXE SHA-256 `a6a8c272e142ed49c75c524ccca8fe8fc6c88ea10244385a912fdecc23b470c9`。临时夹具和构建载荷清理 367,527,804 字节。仅保留 `Testing/YMCC/Workspace/WakeArmedDedup-5f7ffb48` 小回执与日志；本轮不部署，不估整机收益。
- 从上一份现版树峰值的保留排名栈看，`powercfg /devicequery wake_armed` 的 264 权重样本里，247 带 `cfgmgr32` 帧。它在该窗占 244.1326 CPU-ms；模块出现不等于成本归因。另一次本机只读查询成功返回 5 个非空行，非 ETL 当时输出。主线旧 `csPowerCfgList` 的空列表补查位于 `#if 0`，不是当前运行的重复启动。减少产品内分行不能移除该子进程的设备枚举峰值，避免为降峰合并必须独立的写入验证。

## `wake_armed` 子进程替代试验与账本校验去重

- 只读 Windows DevicePower 枚举探针与 `powercfg /devicequery wake_armed` 做 11 组 old/API/old 夹测。本机五条名称，两侧顺序及重数 11/11 相同。根进程配对中位比：墙钟 0.99303、进程 CPU 时间 0.96000、进程 CPU 周期 1.00254。未证实更低周期，未接入产品；不代表其他设备的输出等价，也没有改写唤醒设置或替换读回。`WakeArmedApi-70545f36/summary.json` 与 11 组回执保留。
- 同一 `Policy` 账本/候选条目校验改为每字段一次查找，借用原字符串，并用同一已验证 `kind` 检查 expected/baseline；保留原类型、旗标、重名及失败准入。保持两次账本读取的独立所有权和新鲜度。
- 对 1,510 条合成软件记录的已解码账本，用实际两版 Policy 进行 56 组结果对比，另跑 `staticWakePolicyTests()` 543 项。两轮各 11 组、每臂 32 次构造，线程周期中位比 0.84182、0.849218，各 10/11 组胜过两侧旧版。范围只含 Policy 构造与验证，不含磁盘读取、JSON 解析、状态生成与析构，不能推为现场峰值降低。原始 `cost.log` 和 `policy-receipt.json` 保留。
- 主线 Native 构建退出 0、BUILD_OK；实读 EXE SHA 与 Native 身份一致，build 581ff40091540438ad94e472fe6a7bdef4215582fc6a7ca150d6ccb1cd800251。清理临时探针、夹具和本轮构建载荷共 368219672 字节。不部署、不替换当前实装。

## 静态唤醒摘要计数，不生成临时故障列表

- `Policy::status(false)` 直接计数，只复制最终所需的错误文本；完整状态仍生成原有明细。最后错误依次保留操作错误、未完成标记、最后一个有错误的设备条目、最后一个扫描错误的优先级。`owned` 由构造器验证且新条目显式赋值，读取时不走缺字段的默认分支。未更改账本持久化、锁、保护判定、扫描及 powercfg 路径。
- MSVC `/O2 /W4 /WX` 对照两版的详细与摘要输出及异常：1,283 个小账本、3 个大账本状态，外加现有定向回归 543 项。小账本含八种 stage、成功与异常的扫描错误末项、进度标记和空/无效账本；`sourceReady` 调用次数不变。
- 1,510 条已加载合成记录，96 次摘要/臂、每型两轮 11 组 old/new/old：干净状态周期比 0.90605/0.92544（10/11、11/11 快于两侧旧版），少量错误与待恢复 0.89343/0.89734（9/11、11/11），大量待恢复 0.46180/0.45569（11/11、11/11）。只测摘要计算及释放，不含账本 IO/解析/校验，不是现场峰值验收。证据 `Testing/YMCC/Workspace/StaticWakeCounts-697267f1`。
- 主线 Native BUILD_OK，整 EXE SHA 与身份回执相符。清理夹具、对象及临时构建载荷共 367968385 字节。另对现役 MonitorProbe 冻结源码做了分行、账本校验和摘要计数的最小投影，两个文件都可逐字节逆转，排除并行 MachineLock/Native::run 变化。matched-source-projection.json 只证明源码边界，尚未构建或部署配对包。

## 三项去重的本机对照与设备属性栈

- 从对应旧实装的 MonitorProbe 冻结树叠加分行、账本校验和摘要计数三项去重。标准 TestExport 通过，679 个 ZIP 成员解包复核通过。ZIP SHA-256 `E9AFD7477E7D7CB80C027AE687530C6BF9614283EAAE469A7BDAB181ABD0B59E`。整包有 18 个成员哈希变化，含重建的辅助载荷。提权部署事务已提交，实装 PID 57948，导出身份 `0d61f9d3d23026b857d435858d1f6e549a4c7089dc69bf66fd0dd23e91c5ccdb`，Native SHA-256 `56354EB7D98075AE8345A7CD35DD8BB3EB951DD790AC0A803EF9B34559534356`。
- 两侧各完成一轮扫描与 58 秒录制，ETL 零丢失。两侧各有 4 次软件快照、3 次账本持久化、0 次电源设置写入，收集准入次数分别为 1423 和 1422。采样期间设置哈希各自稳定，但两侧不同，且均有未归属调度区间。这是整包现场观察。宿主 25/100/250 ms 峰值依次为 24.9492→26.2485、43.6167→60.1744、52.9640→73.0257 CPU-ms。进程树对应为 27.4056→42.4368、107.1751→102.7386、263.7391→218.0768 CPU-ms。
- 候选 250 ms 宿主峰值中，扫描线程 54828 占 63.6986 CPU-ms。在该线程的 63 个加权样本中，62 个命中 `Native::inventoryDevice` 的名称属性读取，经 `Native::property` 进入 `cfgmgr32`。候选匹配 PDB 将 18 个不同 Native RVA 全部解名。现有栈将范围缩小到 `SPDRP_FRIENDLYNAME`/`SPDRP_DEVICEDESC` 共用调用点，无法区分具体属性。下一候选须具体验证两个标签在匹配及歧义保护中的用途，避免直接丢掉其中一项。
- 原 ETL、回放、EXE/PDB、包成员差异和部署/回滚材料见 `Testing/YMCC/Workspace/StaticWakeCounts-697267f1`。已清理 602,229,745 字节对象及临时回放器、采集脚本。

## 设备标签读取对照

- 同一份本机 259 节点设备快照中，87 个节点同时有友好名称和设备描述，其中 78 个节点的两个小写标签不同。171 个节点仅有设备描述，1 个节点两项皆空。按现役匹配函数比较全部 172 个标签，友好名称优先、仅设备描述、仅友好名称分别改变 33、43、121 个解析结果。仅友好名称还将一个重名误判为唯一。
- 首轮 `wake_armed` 解析拒绝保留在 `result.log`。131 字节均可解码，5 条非空行均通过参数检查，只有 1 条命中当时的 `DIGCF_PRESENT` 标签。UTF-8、系统 ANSI、OEM 和控制台输出代码页的计数一致。其余 4 条未知名称的来源待查，实机 armed 状态对照缺失。
- 同一设备集合上用 `CM_Get_DevNode_PropertyW` 和 `SetupDiGetDeviceRegistryPropertyW` 各做 11 组交替顺序的只读设备描述对照，两路在采样快照上字符串一致。线程周期中位比分别为 1.00853 和 1.01320，分别领先 2/11 和 3/11。墙钟中位比分别为 1.01328 和 1.00909，两路均领先 3/11。保留原双标签路径。
- `Testing/YMCC/Workspace/StaticWakeLabelAudit-4101562e` 保留原输出、首次链接失败和通过日志。首次新属性 API 夹具缺 GUID 定义，补 `initguid.h` 后通过 `/O2 /MT /W4 /WX`。现场输出原件和本轮临时源、可执行文件及对象已清理。源提取 SHA-256 `D73185E22AB3A2FA0139454D216E17955794F1C6EAC81960D3F63F8B52C11181`，捕获输出 SHA-256 `B8E6CDECD36B2202E0D75CBF10A4A17162A4052A91524CA8A467305B1EBCA097`。

## 进程树峰值复核

- 复用 `StaticWakeCounts-697267f1/{Baseline,Candidate}/Replay/PEAKS.json`。250 ms 最大进程树窗口分别为 `263.7391` 和 `218.0768 CPU-ms`。首个 `powercfg.exe` 子进程分别占 `248.8285` 和 `179.7686 CPU-ms`。该子进程样本中 `cfgmgr32` 分别命中 234/243 和 140/161 个加权样本。此窗口与设备标签所在的宿主峰值分别计量。
- 两次扫描各观察到五个短命 `powercfg` 子进程。第二到第五个的出生间隔约 4 秒，源码的已知无变化软件条目观察上限为 4 秒。现场回执记录四次软件快照，进程表没有子进程参数，逐 PID 的命令绑定仍待补齐。继续沿软件观察读检查是否存在同一有效快照内的重复启动。保留写入边界的新鲜读、过期及变更通知语义。
- 鼠标现行前台链路复核确认，稳定的窗口和 PID 复用已有观察，窗口变化后只有确认进程出生时间相同才复用 EXE 路径。异步执行器只接受一个待执行或正在执行的读取。游戏检测另外发布自己的观察，鼠标读取该观察用于匹配，当前代码所见不足以确认两条链路在实机对同一进程做了重复 EXE 查询。
- 主线鼠标进程清单新鲜度定向夹具通过 69 项。回执在 `Testing/YMCC/Workspace/MouseCpuForeground-20261212-75590291/mouse-mode-native-result.json`。实机摇杆行为与当前前台查询频率仍待验证。已清理 688922 字节临时构建文件。

## 静态唤醒设备标签查找去重

- 回放两份原始 ETL 的进程启动事件。哈希与原回放一致，各自零丢失。按父 PID、子 PID 和 UTC 启动时刻逐条匹配后，确认两轮各一次 `/devicequery wake_armed` 和四次 `/requestsoverride`。最高 250 ms 进程树峰值均落在 `wake_armed` 子进程。命令回执在 `StaticWakeCounts-697267f1/{Baseline,Candidate}/powercfg-command-starts.json`。
- 主线扫描在同一份设备清单上合并标签存在检查与唯一性匹配。成功后按原行序交付匹配结果。重名仍拒绝选择节点，保留两种名称、真实空列表标记冲突、逐行取消和写入边界的独立读回。
- 实际函数前后对照通过 3,510 组。两轮各 11 组旧/新/旧，261 节点合成清单上 1、5、29 行样本均 11/11 领先。线程周期中位比分别为 0.873/0.872、0.628/0.637、0.595/0.613。此项计时覆盖解析和匹配。
- 静态唤醒定向回归通过 546 项。完整 Native 构建 BUILD_OK，实读 EXE 哈希与身份回执一致。构建与计时回执在 `StaticWakeCounts-697267f1/LabelResolveProbe`。临时夹具、对象和可执行文件已清理。实装同场景 CPU 峰值待验。

## `wake_armed` 名称覆盖与本机配对准备

- 本机两次只读 `wake_armed` 输出 SHA-256 相同。现役 CM 属性路径与 SetupAPI 属性路径对 259 个在场设备产出相同名称集合，前后在场清单相同。扩大为全部 503 个已登记设备后，五条查询结果中仍有四条找不到同名设备。另一条匹配五个在场设备和六个非在场设备。只读结果与哈希保存在 `WakeArmedPresence-20261212`，已清理设备名原始输出与 1.30 MB 临时产物。
- 本机 `DevicePowerEnumDevices` 的 `WAKEENABLED` 模式与加 `DEVICES_PRESENT` 的模式均返回与 CLI 顺序相同的五个名称。扩大设备清单无法补齐缺项，API 返回值在此配置上也没有提供额外的名称或唯一实例证据。保留现有拒绝路径。
- 核对本机 PID 57948、进程出生时间及磁盘 EXE 哈希，与上次现场基线匹配。从该版冻结源码生成仅含标签查找去重的补丁，三段改动可逐字节逆转，`git apply --check` 通过。补丁及哈希见 `StaticWakeCounts-697267f1/LabelResolveProbe/installed-source-label-lookup.*`。待用该补丁生成同源配对包并采样。

## 游戏扫描白名单未命中去重

- 全量回退扫描复用同一候选的白名单未命中结果。发布首选或自定义候选时直接写空规则，命中仍取列表中的首个匹配规则。
- MSVC `/O2 /MT /W4 /WX` 用生产匹配函数完成 24,000 组对照。64 条名单下，未命中且需要发布的分支两轮线程周期中位比为 0.515 和 0.503，均 11/11 领先。无需发布的对照为 1.005 和 1.001。两个尝试保留首个匹配项的候选在无需发布的对照中慢约 5%，最终改动仅跳过已知未命中的二次遍历。保留首次缺少字面规则头文件的编译失败。回执见 `GameScanWhitelist-20261212`。
- 前台识别定向组 `application-copy-boundary` 的 Checked 与 Optimized 各通过 818 项，回执见 `MouseForegroundRules-20261212-b09aa18c`。鼠标窗口 CREATE 路径先由窗口观察器获取镜像，随后异步进行单 PID 工作集和身份复核。另有电源动作读取路径会复核既有游戏目标的会话与镜像。两处均存在第二次进程身份读取，现场调用频率待测。
- 完整 Native 构建通过，磁盘 EXE 的 SHA-256 与构建回执一致。构建 ID 为 `9dc21c8a4aa4d505502c9aab4f18149445a4488125cb9e802b3fd8d6d60f3183`。已清理本轮测试源、临时对象和可执行文件，保留计时、失败和构建回执。安装版本上的峰值待测。

## 模拟鼠标窗口创建提示的镜像查询

- 对照实际单 PID 检测函数，使用可控制的进程 API 输入覆盖进程打开、退出、会话、出生时间、工作集及镜像失败。432 组中直接使用已有镜像改变了 4 组提示判定。采用延后镜像查询的方案，432 组提示判定一致，192 组省去镜像查询。开启采样诊断后，提示判定和查询次数均与原版一致。
- 主线把出生时间和工作集筛选提前到镜像查询之前，仅作用于普通窗口 CREATE 提示。通过筛选的候选仍使用同一句柄的新鲜镜像。完整 Native 构建通过，磁盘哈希与构建回执一致。现场触发频率和峰值待测。回执见 `MouseCreateImage-20261212`，临时测试源、对象及构建载荷已清理。

## 本机手柄兜底定时器归因

- 本机安装版 PID 46020，出生标识 `134415528973263726`，Native SHA-256 `9C161B29F8EC72714F12AB92BB60AED985B8EBE93E018AB66BCC4491465F5990`。GameViewer 在前台。10 秒线程计数的最高桶约 1869 万周期，主窗口线程 49232 占约 1294 万周期。另一次 10 秒 WPR 录制零丢失，在该进程的 76 个匹配样本中，该线程占 24 个。该线程有 10 个样本经过 50 ms 手柄兜底入口，含状态发布与焦点、快捷键和 HID 交接路径。调用栈样本可重叠。
- `Testing/YMCC/Workspace/MouseResident46020-20261212` 保留两次采样、32,768,000 字节 ETL、匹配符号和首轮提权失败。匹配 EXE、PDB 与冻结源码来自 `MonitorHeldExport-20261212-203147`。符号定位到虚拟输出状态计算的拒绝判定调用处。样本未区分该次判定返回值。已清理本轮临时采集脚本。

## 手柄虚拟输出拒绝状态去重

- 主线复用机器策略拒绝路径中内容相同的展示 JSON。每次仍读当前 persona、拒绝原因和保护状态。保护锁定时重算倒计时及精确传输期限，离开拒绝分支时清掉该分支的复用条件。
- 定向夹具执行实际拒绝分支、保护状态机、格式化和策略函数。25,601 次前后对照通过。活跃传输期限按两次真实时钟核对，正常和外部优先路径在夹具中采用替身覆盖分支切换。稳定拒绝每 100 次发布的堆分配从 7,000 次降到 0。两轮各 11 组旧、新、旧测量均为 11/11 领先，线程周期中位比为 0.011728 和 0.011907。
- 原版与候选的既有状态回归夹具均卡在读取窗口的旧源码锚点。定向夹具首次编译为未使用参数失败，修正夹具后通过。完整 Native 构建通过，磁盘 EXE 与身份回执一致。`Testing/YMCC/Workspace/GamepadReject-20261212` 保留两类失败、计时及构建回执，共 12,301 字节。临时源码、夹具和构建载荷已清理。
- 本机注册的 HidHide 驱动文件为 1.4.181.0，拒绝分支触发频率、现场峰值收益和摇杆实机待验。录制中两份帧经过 XInput 的 canonical 读取。UI 和 BUS 共用空槽 100 ms 发现期限，已知槽分别读取当前状态。下一步按调用来源区分常态读取与边界全扫，同时保留输入边沿和断连确认。

### 完整状态回归与 XInput 计数复核

- 主线既有虚拟输出状态夹具已更新读取序号、声明、保护边沿与测试变体的源码定位。完整原矩阵通过。Release 和 Checked 各通过 45 个用例、1,719 项断言。两套配置均检出 8 个故障变体，前端通过 283 项，来源窗口桥接通过 79 项。单独撤掉主线去重后，Release 在稳定拒绝分配断言处按预期失败。保留前几次源码定位及编译失败和最终通过回执。临时产物清理 355,342,543 字节。
- 当前安装 EXE 和 PID 46020 的出生标识与现场采样一致。只读核对现存 `virtual-gamepad.log` 和 `.1`，423 条聚合记录属于 2026-11-27 的 5 个旧进程身份，当前进程 0 条。旧记录的 UI 定时器与 BUS 均有空槽发现，已连接实时调用与 ordinal 调用均为 0。当前已连接槽的调用次数与降峰空间待取证。
- `Testing/YMCC/Workspace/GamepadStatusRegression-20261212/matrix-r2/RESULT.json` 保存完整回执，`control/Release-fixed-results.json` 保存撤去去重的负对照。

### 快捷键发布合并遍历对照

- 本机会话以只读 XInput 调用检查四槽，均返回 1167。已连接槽分来源计数留待对应场景。
- 实际快捷键发布循环的前后摘录通过 5,808 组对照，覆盖 F13–F24、普通键、鼠标键、混合组合键、非法键、来源可用性及归中状态。16 条规则的两轮线程周期中位比为普通手柄规则 0.66136 和 0.65677、单键规则 0.66125 和 0.67045、混合规则 0.91210 和 0.96368。空表中位比为 1.04769 和 1.03534，候选留在试验记录。原版与候选的既有快捷键夹具均遇到接口签名和夹具依赖缺失，原错误保留。
- `Testing/YMCC/Workspace/ShortcutPublishDedup-20261212` 保存对照回执、源码哈希和编译日志，临时源与产物已清理 10,566,389 字节。

### MSI QS 镜像规则去重

- 主线在 MSI QS 镜像资格未成立时跳过规则遍历，资格成立时找到首条有效规则即结束。保留既有录制掩码、WMI 来源代际与策略发布顺序。
- 完整发布函数前后通过 23,040 组对照。Windows 和下游发布以夹具替身执行。两轮各 11 组旧/新/旧线程周期中位比依次为空表 0.97346/0.97389，非 MSI 16 条规则 0.59374/0.76217，MSI 首条命中 0.52672/0.61269，MSI 未命中 0.73117/0.74568。
- 完整 Native 构建通过，实读 EXE 哈希和大小与回执一致。回执见 `Testing/YMCC/Workspace/ShortcutQsDedup-20261212`。已清理 369,264,998 字节临时产物。安装态峰值及 MSI 实机输入待验。

### BUS 与主窗口 XInput 栈归因

- 复用 PID 46020 的 10 秒原始 ETL，76 个匹配样本，零丢失。BUS 定时器线程 38360 有 40 个样本，45 个不同 Native RVA 全部解名。7 个 BUS 样本和 2 个主窗口样本命中同一个 canonical GetState 调用点。9 个样本均经过安装目录中的 `Xinput1_4.dll`，其中 7 个采样指令位于 `ntoskrnl.exe`，2 个位于 `ntdll.dll`。系统目录的 XInput DLL 同时加载。
- `MouseResident46020-20261212` 保留 `worker-38360-symbols.json` 和逐样本 `xinput-canonical-verified.json`。临时回放脚本已删除。现有记录只覆盖采样命中的调用。连接状态、调用数和两条路径在同一状态上的实际重叠仍待测。

### 校准默认机型配方查找去重

- 扩展校准配方路径保存当前默认目录查询结果，并用同一个目录条目执行原机型身份校验。目录未命中时直接过渡到原有后续判断。
- 使用生产目录、DMI 归一化和身份判定通过 3,456 组配方指针对照。两轮各 11 组旧、新、旧线程周期中位比分别为桌面未命中 0.50220 和 0.52953，Win2 命中 0.97227 和 0.96958，Steam Machine 命中 0.96540 和 0.95912，WinMax3 身份不符 1.00200 和 1.00940。
- GPD WinMax3 定向回归通过 152 项，完整 Native 构建通过。已核对构建 EXE 哈希和大小，已清理 369247294 字节临时产物。回执位于 Testing/YMCC/Workspace/MotionRecipeDedup-20261212。安装态 CPU 峰值及实际连接手柄仍待测。

### 校准回退查询候选撤回

- 候选复用默认配方拒绝结果，并在当前目录有匹配时跳过旧目录。生产目录分支以替身模拟通用配方和默认身份，47,040 组判定一致。WinMax3 152 项回归及完整 Native 构建通过。
- 两轮线程周期中位比为通用分支 1.14976 和 1.15294，当前目录命中 0.10636 和 0.10630，目录未命中 1.43760 和 1.40887。基于未命中对照撤回候选。主线文件 SHA-256 与改动前整文件一致。
- 计时、构建和回退回执保存在 Testing/YMCC/Workspace/CalibrationLegacyDedup-20261212。已清理 369353967 字节临时产物。

### 三处去重的安装态桌面对照

- 冻结生产源码与候选仅相差拒绝状态 JSON、QS 镜像规则和默认校准配方三个段落。候选完整构建成功，逆向核对恢复冻结源码原始字节。构建、补丁和身份见 `Testing/YMCC/Workspace/CpuDedupMatched-20261212`。
- GameViewer 前台切换未通过采样准入。桌面对照按原运行基线、候选、回滚后重启基线各录制 15 秒，见 `desktop-20261212-220546`。三份 ETL 均零丢失，调度回放均为 `PARTIAL_INTERVAL_OBSERVED_PEAKS_ONLY`。候选与回滚基线在启动 25 秒后开始采集，两者均多出 CustomSteamLibrary、powercfg 与额外 conhost。三组的游戏前台与摇杆状态均无资格证明。

| 版本 | 宿主 25/100/250 ms 窗口的调度 CPU-ms | 进程树 25/100/250 ms 窗口的调度 CPU-ms |
| --- | --- | --- |
| 原运行基线 | 5.140 / 7.492 / 14.434 | 15.380 / 17.692 / 20.602 |
| 候选 | 16.039 / 28.463 / 33.917 | 47.782 / 60.928 / 71.556 |
| 回滚后基线 | 17.472 / 25.107 / 26.829 | 32.243 / 59.219 / 61.575 |

- 桌面结果未达到峰值改善验收。宿主 100 ms 峰值中两条重启录制均出现 `Store::inventory` 和 `downloads::Queue::enqueue`。前者的线程占候选 11.647 CPU-ms、回滚基线 12.225 CPU-ms，后者分别占 6.273 和 7.104 CPU-ms。样本命中读取及解析扫描状态、身份读取和队列文件处理。ETL CodeView GUID 和 age 与各自 EXE 匹配，峰值内 Native RVA 全部由本地匹配 PDB 解名。现有样本缺少逐请求和文件读取身份，无法据此合并跨阶段身份检查。队列持锁后重读用于拒绝等待期间已变化的身份。
- 原安装 EXE 已恢复且 SHA-256 与原始基线一致，进程 PID 6556，出生 FILETIME 134415580197408674。删除了 18 个临时构建文件和三份已核对有原件的回滚副本，共 701398385 字节。工具策略拒绝对私有复制源码树执行递归删除，保留了该树。原始 ETL、回放、失败日志和 EXE/PDB 保留。
- 已有媒体库存模拟中，共享 Steam 路径通过 69 组、445 项断言。默认库存模拟首轮因 IPC 替身缺少 `isNativeRuntime` 无法打包，补齐替身导出后通过 32 组、39 项断言。上述测试均在内存运行。后续用已存在的诊断字段匹配库存来源、请求代际与队列阶段，优先检查同一阶段内的重复读取。

### 媒体扫描投影的两个候选

- 从本轮桌面峰值命中的 `scanProjection::parse` 取当前主线前像，分别测试用深度计数代替丢弃字段的栈帧，以及按字段长度分组代替线性查找。两个候选各比对 2,078 次生产解析调用的输出、异常和取消回调次数。脚手架末行的常量 2,080 有误，以循环实际计数为准。真实扫描文件 780,484 字节，测量前后的文件哈希一致。
- 每种输入各测 22 组旧、新、旧 MSVC `/O2 /MT` 线程周期，按新值除以两侧旧值均值取中位数。深度计数在真实输入、保留字段密集、丢弃字段密集场景分别为 1.0044、0.9966、0.9944。字段长度分组分别为 1.0028、1.0038、0.9751。两项在真实输入均未观察到改善，主线头文件哈希与测前一致。
- 原始周期、对照源码和构建日志见 `Testing/YMCC/Workspace/MediaProjectionDedup-20261212-221432`。后续继续检查同阶段多次打开手动覆盖文件和进入队列前的身份成本，持锁后的身份复核独立保留。

### 手动覆盖文件的缓冲读取

- 将 `readMediaObserved` 启用现有 64 KiB 读取缓冲的门槛从 64 KiB 降为 16 KiB。完整读取、EOF 检查、文件大小异常回退及解析和取消路径继续沿用原实现。
- 本机 40,120 字节手动覆盖文件的两轮线程周期中位比分别为 0.84119 和 0.90433，每轮 22 组旧、新、旧，分别改善 20 和 14 组。780,484 字节库存文件的比值为 0.98993 和 0.99973。测量的范围为完整读取并返回字节，使用本机原文件，测前测后 SHA-256 一致。
- 105 项对照覆盖缺失文件、缓冲阈值、非法 JSON、NUL 和取消回调。主线媒体 Native 自测通过 294 项，包含同大小同时间的覆盖文件替换。首次链接缺 `shell32.lib`，沿用原对象补依赖后通过。
- 主线已写入。原始证据见 `Testing/YMCC/Workspace/MediaReadBuffer-20261212-221839`。已清理 59,070,787 字节临时构建及媒体文件。全量产品构建与安装态峰值仍待验证。

### 读取缓冲单改动的桌面峰值验证

- 在安装基线的冻结源码上单独应用媒体读取缓冲门槛修改。候选完整 Native 构建通过。构建时复用前次私有复制树，完成后恢复其原内容。EXE、PDB、构建身份和原始证据见 `Testing/YMCC/Workspace/MediaBufferMatched-20261212-222346`。
- 基线、候选及回滚基线均从进程重启约 25 秒后开始 20 秒桌面录制。手动覆盖与库扫描文件的采样前哈希在三段一致。观测到的进程角色计数一致。ETW 均零丢失，三段回放均标为 `PARTIAL_INTERVAL_OBSERVED_PEAKS_ONLY`，未归属调度时间分别为 145.308、30.679 和 150.940 CPU-ms。桌面前台未做逐点验证。

| 运行版本 | 宿主 25/100/250 ms 峰值 CPU-ms | 进程树 25/100/250 ms 峰值 CPU-ms |
| --- | --- | --- |
| 基线 | 30.429 / 32.493 / 48.512 | 42.843 / 80.553 / 98.098 |
| 只改读取缓冲 | 25.283 / 32.603 / 40.003 | 45.475 / 77.277 / 90.825 |
| 回滚基线 | 25.446 / 37.363 / 44.509 | 80.919 / 94.956 / 102.152 |

- 候选的 250 ms 窗口低于两次基线。100 ms 宿主和 25 ms 进程树的结果落在两次基线之间。样本覆盖与基线波动限制了峰值归因。三段的 100 ms 宿主峰值均命中手动身份覆盖读取。各段峰值 Native RVA 分别解名 323、278、266 个，ETL 中的 CodeView GUID 和 age 与对应 EXE 一致。
- 本机恢复原 EXE 并正常运行，PID 52868，出生 FILETIME 134415594643304793。保留原始录制、符号和结果，清理本阶段的临时构建文件和重复回滚副本。

### 手动覆盖身份规则筛选去重

- 缓存仍以每次新读的完整字节校对。字节首次解析时建立指向身份规则的列表，普通身份校验复用该列表。带取消回调的校验继续遍历每一行，并与普通校验共享解析结果。
- 首版按有无取消回调区分缓存，改变了交替调用的取消检查次数，已淘汰。修正版用本机 40,120 字节文件通过 480 项返回结果及回调次数对照。两轮各 22 组旧、新、旧测试，普通校验的线程周期中位比分别为 0.87729、0.87068，混合校验为 0.87356、0.87940，各组均胜出。
- 主线已写入，媒体 Native 自测通过 294 项，包括同大小同时间替换和损坏文件拒绝。清理临时编译产物、私人配置副本及合成视频共 56,534,783 字节。详细对照见 `Testing/YMCC/Workspace/MediaOverrideFilter-20261212-223433`。产品全量构建和安装态峰值待测。

### 身份规则筛选的本机峰值对照

- 已安装的 MonitorConfigRace 构建包含媒体缓冲优化。以该安装的冻结源码为基础，仅替换手动覆盖身份规则校验。重新编译完整主翻译单元，链接基线的两个对象及资源，嵌入权限清单并核对候选 EXE 与 PDB。第一次构建脚本准备时链接命令匹配表达式有误，修正后成功。证据目录为 `Testing/YMCC/Workspace/MediaFilterMatched-20261212-224005`。
- 重启基线、候选和回滚基线各录制约 20 秒，三次采样前的手动覆盖和库扫描文件哈希一致。两条基线的完整回放触发 200 万调度区间上限。使用同一回放器对三份原 ETL 各按原采样区间中点分成两段，独立回放。六段均零事件丢失，均标为 `PARTIAL_INTERVAL_OBSERVED_PEAKS_ONLY`。中点两侧各自排名，跨中点窗口未纳入。桌面前台未逐点核验。
- 三次录制前半段，宿主 100 ms 峰值分别为 26.72、30.72、24.63 CPU-ms，进程树 250 ms 峰值分别为 72.14、99.95、40.99 CPU-ms。匹配符号下的三个 100 ms 宿主峰值分别命中库存 12、14、11 个样本，队列入队 7、6、6 个样本，手动覆盖校验 1、2、3 个样本。第一轮安装态观测未验收到峰值改善。局部线程周期数据继续保留。
- 已恢复 MonitorConfigRace 原 EXE，SHA-256 `88272E0A2EFB95AC3D54C7DA8BFAD96057922127FE78AF9FC0EAB7752A2602F4`，PID 43548，出生 FILETIME 134415603822275964。清理主对象及重复回滚副本共 584,101,890 字节。保留三条原始 ETL、派生区间、回放失败及符号报告。

### 下载队列提交阶段的重复加锁

- `Queue::enqueue` 在准备阶段和提交阶段分别获取共享媒体互斥锁。两个阶段各自读取媒体索引。提交阶段复用已持有的锁，省去一次打开、等待、释放和关闭互斥锁句柄。
- 基线及候选的下载队列 Native 测试均跑完 71 个用例、543 项断言，逐项状态和错误一致。两版各有 69 例通过，包括等待期间切换视频、手动补齐、身份变化等入队用例。两版均在 `launcher-wallpaper-identity-consumers` 的拒绝读取夹具和 `threaded-claims-and-progress-storm` 的十项并发上限检查失败。
- 主线已写入，原始结果见 `Testing/YMCC/Workspace/MediaQueueLockDedup-20261212-225327`。清理编译产物 72,434,002 字节。产品构建和安装态 CPU 峰值待验证。
- 另外清理基线与候选夹具生成的 24 个测试程序副本和合成损坏文件，共 101,408,770 字节。保留结果和失败记录。

### 下载队列完成判断去除 JSON 复制

- 完成判断按需读取删除和手动标记，复用固定的状态字段名。每轮通过 20,736 项结果与异常对照，覆盖已有标记、类型异常、刷新请求及调用者提供的就绪状态。
- 第一版提前查找标记使已就绪场景变慢约 5.7%。最终版按需读取，两轮线程周期中位比在已就绪场景为 0.9972 和 0.9879，待补齐场景为 0.2931 和 0.2785，手动标记场景为 0.2811 和 0.2846。原始对照见 `Testing/YMCC/Workspace/MediaQueueComplete-20261212-225916`。
- 主线媒体队列测试编译成功。首个独立身份用例在较长夹具路径下报边界失败，已保留。使用短路径重跑整套后，71 个用例的结果及错误与前一轮逐项相同，69 个通过，原两项失败复现。写回主线并清理 55840393 字节临时产物。安装态峰值待测。

### 已入队任务的来源优先级去重

- 更新已入队任务时，直接比较来源等级和目录来源。复用同一目标的优先级，省去为本地来源构造临时 JSON。初次写回因前像提取统一了混合换行而被拒绝，按各段原有换行重新绑定后写入。
- 两轮各通过 34,992 项队列字段、变更标记和异常对照。三种等级的配对线程周期中位比分别为 0.6144、0.5724、0.5255 和 0.5136、0.4903、0.4487，每种每轮 22 组均低于两侧基线的平均。范围为来源合并夹具，包含种子记录复制。
- 主线 Native 下载队列夹具编译成功，71 个用例和 543 项断言的逐项状态与上一轮一致，69 例通过，原两项失败复现。清理 89477171 字节夹具产物。证据目录为 `Testing/YMCC/Workspace/MediaQueuePriority-20261212-230338`。产品整编和安装态峰值待验证。

### 队列完成判断与来源合并的安装态对照

- 当前安装的 MonitorRecoveryReadback 冻结源码已含队列加锁去重和手动身份优化。候选只叠加完成判断和来源优先级两项。完整主翻译单元编译成功，使用基线其余对象和资源完成链接及权限清单嵌入。
- 原安装、候选和回滚基线均在重启约 25 秒后录制 12 秒。三段手动覆盖文件和库扫描文件采样前哈希一致，ETW 零事件丢失，调度回放均有未归属区间。桌面前台未逐点限定，回滚基线比另两段少观察到一个 conhost。

| 版本 | 宿主 25/100/250 ms，CPU-ms | 进程树 25/100/250 ms，CPU-ms |
| --- | --- | --- |
| 基线 | 15.889 / 21.736 / 24.455 | 59.275 / 66.666 / 69.742 |
| 候选 | 18.546 / 23.746 / 25.753 | 59.063 / 60.971 / 65.163 |
| 回滚基线 | 22.001 / 25.042 / 6.701 | 29.109 / 50.469 / 12.277 |

- 三条 ETL 均回放了原采样区间。表中为回放器覆盖条件下的最大报告窗口。回滚基线的 250 ms 合格窗口少于短窗口，报告值不能作整段峰值。两个 100 ms 指标均落于两次基线之间，本轮未验收峰值下降。
- 匹配 PDB 解析了三个 100 ms 宿主峰值中的 135、91、105 个 Native RVA。首次基线中 10 条栈命中库存，5 条命中入队。候选和回滚基线的 100 ms 峰值中，主导线程均命中 `Queue::snapshot` 和 `Supervisor::loop`。候选命中 `readStatus` 下的队列校验读取，回滚基线命中 `storedQueue` 下的同类处理。
- 本机已恢复原安装，PID 54520，出生 FILETIME 134415621535653821。已清理主编译对象和重复回滚副本共 584,167,576 字节。原始录制与符号保存在 `Testing/YMCC/Workspace/MediaQueueMatched-20261212-231018`。

### 下载队列资源状态提交复用检查点校验

- `Queue::resource` 将本轮已校验的检查点字节传给 `save`。提交阶段仍重新读取队列与进度文件。文件内容完全一致且在原有 64 KiB 范围内时复用校验结果，内容变化时执行原校验。保留最后一次进度文件守卫及原损坏备份路径。
- 32 项队列每次执行 128 次资源状态发布。11 组旧、新、旧对照的进程周期中位比为 0.9109，10 组低于两侧基线均值。耗时中位比 0.9696。256 项队列原夹具的 7 组 CPU 时间中位比为 0.9670，耗时中位比 0.9822，波动较大。两种规模各自组内的读写调用计数及字节数逐项一致。
- 捕捉到主线并行修改了睡眠缓冲计时。在该版本上重新编译基线和候选，71 个用例、543 项断言结果逐项一致，69 例通过，原两例失败复现。主线已写回，回读 SHA-256 `4de8ff817d8ce47f5486ad1393516b6454c03efb0353b8189273d6e9e91b2e6d`。
- 已删除编译产物与测试程序副本共 353,113,571 字节。原测量、回归结果和首次构建命令转义错误保留于 `Testing/YMCC/Workspace/MQP-20261212-2324`。本机安装态 CPU 峰值及 CK3 摇杆验证仍待实测。

### 下载队列快照状态匹配去除 JSON 复制

- `Queue::statusMatches` 按引用比较状态字段和活跃任务，复用活跃任务查找结果。`Queue::liveStatus` 移交已读取的进度对象，避免成功路径再次复制整份 JSON。每次快照仍读取并校验进度文件。
- 5,184 组状态对照的返回值及异常文本一致。0、1、4 个活跃任务的匹配夹具中，线程周期中位比分别为 0.6670、0.4085、0.2636，各规模的 11 组候选均低于两侧基线均值。该计量覆盖字段及任务匹配，安装态 CPU 峰值待测。
- 两版 Native 队列夹具实际执行 71 个用例、543 项断言，69 例通过，原两例失败复现，逐项结果一致。临时对照程序的首编头文件路径已修正。主线已写回，清理编译产物及测试程序副本 143,131,043 字节。证据保留在 `Testing/YMCC/Workspace/MQS-20261212-2336`。

### 四项下载队列去重的安装态峰值对照

- 基于同一冻结源码构建候选，仅叠加队列完成判断、来源合并、资源提交校验和快照状态匹配四项。生成头的 CRLF 导致身份封存失败，改正换行后从已链接并嵌入清单的 EXE 读回编译标记，封存成功。候选 SHA-256 为 `44963D2EB4A0FC49C52FDE5EFFB7F5B37264478615B89679D5867F43F11F5122`。
- 三轮均在重启约 25 秒后采样 12 秒，采样前四个输入文件哈希一致，桌面前台未逐点限定。基线首轮完整回放超过区间上限。三轮各分两段回放，并为首轮补中点前后各一秒的重叠段。文件 I/O 回放会按原规则拒绝调度专用 ETL。原失败均留存。成功回放的事件丢失为零，结果均为部分区间可观测峰值。
- 宿主 25/100/250 ms 窗口的报告峰值依次为首基线 22.54/26.57/35.82、候选 19.99/27.93/29.36、回滚基线 22.02/30.76/37.48 CPU-ms。进程树相应值为 38.18/70.51/83.21、56.82/66.15/67.62、73.94/83.58/117.64 CPU-ms。候选 100 ms 宿主峰值落在两侧基线之间，整体峰值改善待复验。
- 同轮回滚确认 PID 60980 和原 EXE 哈希。随后现场改为 PID 43764 和 SHA-256 `17F9BE3CABC99CA536B9FE2145858655232E2805B4BF83A3DE72958841582FEF`，保留后续安装状态。已确认冻结原件与回滚副本一致并删除冗余副本及主编译对象共 584,179,408 字节。记录存于 `Testing/YMCC/Workspace/MediaQueueReadback-20261212-2340`。

### 媒体库存身份路径去重

- 对四项队列去重候选的 100 ms 宿主峰值解出 113 个 Native RVA。主导线程有 14 条样本，13 条命中 `Store::inventory`，其中 7 条经过扫描投影解析，另 6 条经过 `Store::identity`。另一个线程有 6 条样本命中 `Queue::enqueue`。逐样本归因见 `Testing/YMCC/Workspace/MediaQueueReadback-20261212-2340/B-host100-stack-attribution.json`。
- 库存身份读取复用一次请求路径的规范化结果，用于定位缓存与核对记录。路径段检查改用原路径的视图。实际身份文件打开及记录中的路径、Steam 匹配与时间检查继续执行。
- 1,444 组缓存路径、验证结果及错误输出在两版一致。三个合成路径各 11 组旧、新、旧对照，路径生成与记录核对的线程周期中位比分别为 0.7993、0.7929、0.9205，胜出组数分别为 11、11、10。两版队列回归各执行 71 个用例、543 项断言，69 例通过，原两例失败一致。
- 主线已写回。清理编译产物及测试程序副本 147,133,112 字节。证据保存在 `Testing/YMCC/Workspace/MKI-20261212-2356`。安装态 CPU 峰值待测。

### 媒体库存 EXE 名称转换去重

- `Store::inventory` 复用同一次 UTF-8 解码生成去重键和黑名单所用文件名。文件名保持宽字符，省去中间的编码往返。
- 1,020 组路径键、黑名单所用文件名和异常结果一致。短路径、长路径和含 Unicode 路径的局部线程周期中位比分别为 0.5641、0.7104、0.6507。每种场景 11 组对照均改善。原库存投影夹具两版各通过 14 项检查，输出逐项一致。
- 首次编译缺少原生头文件搜索目录，补齐后编译和测试通过。主线已写回。临时编译产物清理 30,963,668 字节。原始结果见 `Testing/YMCC/Workspace/MIS-20261213-0001`。本机整体 CPU 峰值待实测。

### 媒体库存扫描缩减启动器候选投影

- 扫描投影只为启动器候选对象构造关联判定使用的 `path`、`role`、`selected` 三个字段。原解析器继续校验完整 JSON，取消检查仍在原事件触发。用途包括库存关联、入队身份新鲜度检查和当前本地游戏所有权检查。
- 真实扫描文件为 780,484 字节，测前后哈希一致。49 组投影输出、异常及取消回调对照一致，原库存夹具两版各通过 14 项且输出一致。22 组旧、新、旧生产解析对照中，候选线程周期相对两侧基线平均的中位比为 0.7302，22 组均改善。
- 主线已写回，清理临时编译产物 34,519,418 字节。原始记录见 `Testing/YMCC/Workspace/MCP-20261213-0006`。安装态整体 CPU 峰值待测。

### 三项媒体库存去重的安装态峰值对照

- 冻结基线为 `MonitorSourceReuseExport-20261212-234036`，候选源码只改变媒体身份路径、库存文件名转换和启动器候选投影三个头文件。主翻译单元编译、链接、清单嵌入及原生身份封存均通过。构建准备首试误读批处理末尾空行，从现有准备入口修正后完成。
- 三轮均在重启约 25 秒后录制 12 秒。库扫描、手动覆盖、队列和进度四份输入的采样前哈希相同。三条原始 ETL 均完整回放，事件丢失为零，三轮均为部分区间可观测峰值。此外现场存在独立的 Steam 视频路线夹具进程，安装态操作以 EXE 路径和出生身份限定。
- 100 ms 宿主峰值依次为 26.16、29.95、34.66 CPU-ms。进程树峰值为 80.06、74.66、85.76 CPU-ms。25 ms 与 250 ms 的宿主峰值也落在两侧基线间，250 ms 树峰值同样落在两侧。安装态整体峰值改善待复验。
- 已恢复并核对安装 EXE `17F9BE3CABC99CA536B9FE2145858655232E2805B4BF83A3DE72958841582FEF`，PID 11852，出生 FILETIME 134415655702354821。已清理主对象及重复回滚副本 584,287,027 字节。原始记录见 `Testing/YMCC/Workspace/MediaInventoryMatched-20261213-0008`。

### 媒体身份 JSON 重复键检查复用对象插入

- 三项媒体库存候选的 100 ms 宿主峰值共解出 120 个 Native RVA，两侧基线分别解出 112 和 136 个。候选主导线程的 15 条样本中，14 条命中库存，7 条命中身份读取，其中 5 条经过 `strictJson`。三轮逐栈记录保存在 `Testing/YMCC/Workspace/MediaInventoryMatched-20261213-0008`。
- 身份缓存严格 JSON 解析利用对象插入返回值拒绝重复键，省去单独的键集合。1,063 组结果及异常一致，覆盖重复转义键、深度上限、事件上限、截断和非法输入。三种合成记录的线程周期中位比分别为 0.7780、0.9176、0.9025，各 11 组对照均改善。
- 基线首次整套回归在一例子进程退出间隙发生 `media-index-unreadable`。该例在两版定向复跑均通过。基线整套复跑和候选整套各执行 71 个用例、543 项断言，69 例通过，原两例失败一致。首次结果也保留。
- 主线已写回，清理编译产物和测试程序副本 187,783,499 字节。回归与成本原始记录见 `Testing/YMCC/Workspace/MIJ-20261213-0018`。安装态峰值待测。

### Steam 媒体身份验证复用字段引用

- `verifiedSteamIdentityMatch` 直接比较 JSON 字符串引用，并复用字段查找结果。复核了库存快捷方式的二次缺席探测，该探测保留原调用边界。
- 5,400 组身份字段组合在两版判定一致。三种合成记录两轮的线程周期中位比分别为 0.9365、0.8586、0.7890 和 0.9204、0.8842、0.7975。第一轮快捷方式场景 9/11 组改善，复测为 11/11。两版 Native 队列各执行 71 例、543 项断言，69 例通过，原两例失败逐项一致。
- 主线已写回，已清理 146,400,797 字节编译产物和夹具副本。原始对照见 `Testing/YMCC/Workspace/MediaMatchViews-20261213`。安装态峰值待测。
