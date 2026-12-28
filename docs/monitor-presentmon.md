# YMCC · 独立 PresentMon 与 CPU/GPU 调度证据

这是应用代码和日志的说明，不是对任一机器的性能保证。先确认游戏归属与帧数据质量，再讨论调度。**本次不根据 Busy/Wait 自动写入 TDP、CPU、GPU 频率或风扇。**

## 使用方法

1. 使用含此改动的客户端。YMCC 管理的 HWiNFO 预设应为 SensorsSM=1、SensorAveragingInterval=0、PresentMon=0。使用已有正在运行的 HW 时，旧进程可能尚未重载。若提示采集配置未确认，在监控设置中重新选择一次刷新率（可选原档），让原有受管流程写入、重启并回读。不要在游戏中反复切换，不接管外部 HW 或其他 ETW 会话。
2. 开启监控并使目标游戏处于前台。平时只开启帧率/曲线所需的显示跟踪。需要诊断时开启现有**高频日志**。有顶部硬件或 FPS 监控需求时，诊断也会采集游戏应用帧的 GPU 工作时间，不要求模板展示全部字段。没有有效目标、不需要帧或诊断、失焦宽限结束或进入睡眠时停止本方采集。退回桌面不能把 DWM 当游戏。
3. 在相同画面、分辨率、刷新率及功率限制下做稳定复现。先记录当前设置；若要区分限帧与工作量，可在许可条件下追加一个关闭限帧/同步、关闭 LS 和驱动插帧的对照窗口，之后恢复原设置。不要混合菜单、加载页和游戏过程。结束后关闭高频日志，导出原有诊断归档。
4. 查看 monitor-detail.log 每条记录中的 `presentMon`。没有有效主链时看 `state`、`error` 和 `lsWindowEvidence`。有有效链时看 `presentMon.gameBalance`，先看覆盖率、丢失量和等待，再看差值及持续提示。没有诊断数据不等于没有负载。

## 数据通路

- 使用 [Intel PresentMon v2.6.1](https://github.com/GameTechDev/PresentMon/tree/v2.6.1/PresentData) 的 PresentData，静态链接入 YMCC，独立于 HW 的 ETW 实时会话和消费线程。不是独立常驻 EXE、服务、注入式图层或轮询 CSV。源码固定版本、MIT 许可与裁剪见 native/presentmon/README.md。采集冲突走失败回退，按本方句柄停止，不按名字关别人会话。高频开关换代时重建采集并重新预热，常规路径关闭 GPU 工作时长和输入延迟追踪。
- HUD 短暂失焦或目标漏报时，只允许已核对原进程出生和窗口归属的采集会话保留到最后一次前台确认后 5 秒，分别记 focus-grace / target-grace。期间不发布新帧或控制样本，恢复时排除后台积压事件。切换游戏、原进程退出、关监控或电源换代立即撤销。时钟启动和续期应答限 5 秒；原有窗口租约不作为帧有效期。只认现有选中的前台游戏、PID 和进程出生、窗口和绑定后的 QPC 事件。链地址为空或同等级多主链时不混合。LS 需要独立渲染窗口的唯一性、存活和覆盖证明；游戏轨与 LS 轨不互相补数字或 LOW。当前图只对可信 Intel_XEFG / AMD_AFMF 标记上色；LS 输出本身不证明生成类型。无可信标记的插帧可能无法排除，需单独做无插帧对照。
- HUD：`pm-displayed`、`pm-lossless-displayed` 或 `pm-lossless-presented`。至少 4 个不同的有效显示时刻且跨度 ≥100 ms；确认下一次显示才把前一个点提交到显示曲线。数字按近 1 秒有效间隔数/时长计算。已确认显示且同一输出进程、同一链的两路窗口均覆盖至少半秒、首尾分别相差不超过 200 ms、应用提交至少 10 个间隔时，HUD 取显示与提交 FPS 较大值。LS 只比较已确认的 LS 输出链自身，预热不以游戏帧替补。普通游戏晚到包仅用显示轨。hudRateClock 标明胜出时钟，hudDisplayFps 保留实际显示率。曲线使用固定 5 秒时间轴，按每帧实际间隔回推横坐标，纵轴固定 10–150 ms，超出范围仅在绘制时裁剪。额外保留 1 秒屏外滚动数据，最多 1440 个间隔；超限丢最旧点，不合并峰谷。超过 1024 点时生成帧标记按每四点一个十六进制字符传输（低位在前，无生成帧可省略）。曲线随真实新包在浏览器平移，重复观测不重播，切换目标或来源不衔接。HUD 1% LOW 按事件时间取最近 6 秒内结束的完整间隔，满 100 个间隔起算。低帧率时若 6 秒内不足 100 个，只从同一连续历史向前补到最近 100 个，最长 30 秒，不足则不出值。最慢 1% 数量向上取整，取其平均时长的倒数。60 FPS 稳态约 360 个间隔、取最慢 4 个；不对 LOW 再做平滑，不提高采集频率。整段能逐帧对应时用提交间隔，否则整段用显示间隔；LS 用选中输出轨自身的间隔。lowClock、lowSamples、lowTail 记录时钟、样本数与尾部样本数。自动浮动仍独立使用游戏应用轨 10 秒、300 间隔门槛。常规链按 1 秒判新鲜。高压晚到批次只在本轮有新显示事件、链唯一且显示年龄不足 2 秒时补给 HUD（hudLate），仍按原始时间过期，不放宽调度或 Busy 投票。缺数时保留已显示的行和图框。仅在同一硬件会话和游戏进程出生身份下，PM 的 FPS、LOW、帧时间数字与最后一条曲线可静止保留至最后真实观测后 5 秒，超时显示横杠和虚线。原始数据仍在 2.5 秒过期，冻结几何和文字不进入采样、日志或调度。已发回执最多保留到观测后 2.5 秒。新绑定允许一次 250 ms 提前检查，不承诺端到端首显时延。
- 游戏进程内插帧的丢关联恢复：与 LS 共用单一 DXGI 观察器。未启用 HUD 时不采这条提交轨；有 LS 时只观察 LS。无 LS 时只收前台游戏同 PID、同线程、同一选中交换链上配对成功的非 TEST、S_OK 调用。不同线程可以轮流提交，不合并多个链。按 Start QPC 排序，确认窗口归属和近期有效显示；至少 10 个间隔、跨度至少 0.5 秒，最新提交年龄小于 1 秒。PM 的 IsLost 不等于 PresentFailed：前者保留上一个真实显示点等待后继、断开提交配对；两者均重置应用和调度历史。
- 只有同链、同 Start QPC 的成功提交能证明一次有内核事件的关联丢失。该证据在连续 DXGI 历史内最多保留 30 秒，与 HUD LOW 短窗口独立，每次发布仍要求新提交。若有明确生成或重复标记、显示或对齐应用帧率按 HUD 整数比较更高、提交明显落后、当前提交失败、链歧义或断代，拒绝恢复。选中时 state=game-presented，FPS、波形、LOW 分别标记 pm-game-presented、pm-game-present、pm-game-low，时钟 game-dxgi。它是成功提交率，不保证最终屏显或插帧倍率，也不能进入自动浮动。诊断对照 gameDxgiStatus、gameDxgiFps、gameDxgiAccepted、gameDxgiForeign、gameDxgiMatchedLossQpc、displayFps 和 appFps；计数绝不相加。
- 窗口归属（内插帧复核）：PM 的 Hwnd 是临时索引，完成时会清零。游戏事件在移出跟踪表之前保存本条窗口证据，供出队后校验，不用最近窗口或其他通道的计数代填。gameWindowMatched / gameWindowMissing / windowMismatch 为本轮收到的游戏事件分类（含丢关联），不是新鲜度或可用帧数。gameDxgiStatus 为 window-unconfirmed 时检查选中链上最近 1 秒是否有通过校验的窗口，display-unconfirmed 则检查有效待确认显示点；旧版合并为 unconfirmed-output。selected 时应看到 state=game-presented、fpsSource=pm-game-presented。无丢关联时沿用原显示/应用路径，不要求一直 selected。
- LS 输出计数：同一 PM 会话内先按 LS PID、线程和交换链配对 DXGI Start/Stop，只收非 TEST 且返回 S_OK 的提交，不把 IsLost 直接加回，也不按倍率推算。核实渲染进程与链后，提交窗口达到 0.5 秒且至少 10 个间隔时可选。显示轨更高或提交明显过旧则回退显示轨。`ls-presented` / `pm-lossless-presented` 是 LS 成功提交速率，不是屏幕刷新率；`pm-ls-present` 表示波形及 LOW 同取提交间隔，不推断哪个点是生成帧。高频日志对照 `lsDxgiFps`、`lsFps`、`lsDxgiAccepted`、`lsDxgiForeign`、`lsRejectedPresents`；后者是关联诊断，不能用于补帧。自动浮动不接收 LS 输出。
- 帧时间字段独立于 FPS：当整段游戏显示事件均可逐帧对应单个连续提交时，`frameTimeSource=pm-present-start`，`frametime` 和 `frameTimes` 使用相邻 PresentStartTime 差值，`displayIntervalMs` 另记最近一次实际显示间隔。显示轨的 LS、已标记生成帧或配对缺口使用整段 `pm-display-change`，不混算两种时钟。帧时间曲线、HUD 数字及 LOW 的时钟按上述规则分别记录；独立 DXGI 成功提交轨按其各自准入条件整段使用提交时间。自定义图表仅绘制 1 px 无填充折线，容器与 SVG 固定裁剪，不能根据帧率反推样本。
- 既有自动浮动控制只接独立 `pm-game-app` 游戏提交回执，不使用 LS 合成输出或 Busy 指标。仍需控制需求、健康的硬件和现有电源代；时间跨度至少 0.5 秒且有至少 10 个间隔。分辨应用、重复与已标记生成事件，不能靠倍率猜测。新控制输入的实机等效性需要随自动浮动回归验证。
- **事件粒度、日志粒度和 HUD 重绘不是一回事。** PM 按帧跟踪，诊断按事件 QPC 划分约 100 ms 的桶，复用原有约 1 秒的有界日志队列写入。没有新增逐帧落盘、高频全 UI 刷新或 50 ms 绘图定时器。高频关闭时不写这组数据。关闭采集不应停用硬件保护。

## 字段定义

`presentMon` 提供 PID、出生标记、绑定 QPC、主链、当前采集 QPC、频率、原游戏提交和显示帧率、LS 输出帧率、显示数据年龄与会话丢失量。硬件轮询时间、有效封装功率与已选 GPU 时钟是上下文；不能把传感器选择当作 ETW 所在显卡的 LUID 证明。不要把 QPC 与 FILETIME、Unix 时间直接比较。

四个值使用**同一批有完整证据的游戏应用帧**，单位均为 ms/帧，不是占用率。实际算法对照 [PM CPU/GPU 指标计算](https://github.com/GameTechDev/PresentMon/blob/v2.6.1/IntelPresentMon/CommonUtilities/mc/MetricsCalculatorCpuGpu.cpp)。

| gameBalance 字段 | 解读 |
|---|---|
| cpuBusyMsAvg | 上一应用 Present 返回至本次调用的经过时间；可能含游戏等待、休眠或调度延迟，不等于 CPU 真正在核上执行的时长。 |
| cpuWaitMsAvg | 应用在 Present 调用内的时间。限帧、同步与队列背压都会影响它。 |
| gpuBusyMsAvg | PM 归属到本帧的 GPU 工作时长；缺少可信 DMA 工作证据记为缺失。 |
| gpuWaitMsAvg | max(0，GPU 首个工作时刻至完成的跨度 − GPU Busy)。不等同于 GPU 缺电或 CPU 瓶颈。 |
| gpuMinusCpuMs / relativeGap | GPU Busy 均值减 CPU Busy 均值；相对差再除以两者较大值。正值偏 GPU，负值偏 CPU，只描述时间差。 |
| meanAbsGapMs | 先逐帧取差值绝对值再求均值。可识别一会儿 CPU 慢、一会儿 GPU 慢导致均值抵消。 |
| pairs / presents / coverage | 同窗有效配对数、观察到的提交数、配对覆盖率。跨适配器复制、缺少 GPU 工作或无前一帧等不配对，不能补 0。 |
| hint / stableHint | 当前窗口提示 / 连续至少三次同方向的新窗口提示。stableHint 为空表示不下持续性结论，不能当作已平衡。 |
| bins / fields | 每桶按 fields 指定顺序写：起始 QPC 字符串、是否关闭、提交数、配对数、四个均值、同步配对数、生成标记数。最近约 2 秒会重叠。按写入进程代、游戏出生、bindingQpc、gameChain、startQpc 去重，保留关闭后版本；跨桶按配对数加权，不平均各桶平均值。 |

## 如何判断

按近 1 秒的已关闭桶判断。至少 20 个有效配对、6 个有效时间桶、约半秒覆盖、80% 配对率且数据未老化。丢事件、无确认显示、LS/可见生成证据、已知帧率限制、同步、任一侧等待占比超过 25%、未知限帧状态或证据不足均不给调度方向。已读到的限帧配置只是线索，不代表游戏内部或驱动一定没有限帧。

- **gpu-longer / cpu-longer**：至少 75% 的配对同侧更长，并超过逐帧容差 max(0.5 ms, 较大 Busy 的 10%)。表示应优先检查该侧，不等于应该给该侧加功耗。
- **similar-durations**：平均绝对差较小；**mixed**：没有稳定方向。只有第一个或前一组方向性信号能形成 stableHint。连续性认定使用独立窗口结束时间，重复读取不增加票数，状态中断即清空。
- 对照目标是同功率、同场景下更好的帧时间分布、1% LOW 与功耗，而非强求两条 Busy 相等。系统仍可能受内存、温度、驱动或队列限制。先看至少三个一致的有效窗口，再用受控对照验证。
- 诊断采集本身有成本。评估用户常态占用必须单独测高频日志关闭的路径，再单列开启诊断的增量，包括 ETW 与系统开销。

## 集成位置

- native/build_presentmon.bat、native/monitor_presentmon.cpp、native/monitor_pm_analysis.h：会话、事件消费、分轨统计与诊断。
- native/main.cpp：沿用统一快照、详细日志、控制需求和电源代；native/monitor_hwinfo_config.h、PowerControl/YeManHWiNFO.ps1、installer/build.ps1：纯硬件预设和迁移。
- src/bridge/monitorFrameTime.ts、monitorControlFramerate.ts、monitorHudFpsVisibility.ts：来源、时效和控制隔离；MonitorRtssClassic.vue：可信生成标记。

## 实机排查：HW 开关与独立帧源

- HWiNFO 8.70-6150：主设置 → 常规 / 用户界面 → 取消 PresentMon Support，保存后确认 [Settings] PresentMon=0。若原进程仍在，退出游戏后用受管刷新率重选完成重启；勿停止其他会话。单独禁用传感器不等于关闭全局支持。
- 本机同时观察到 HKCU\Software\HWiNFO64\Sensors\F0000FF0_0 组和 23 个 Other 子项的 Enabled=0。两种设置同时改变，不能归因于一个复选框。不要批量覆盖用户的显示偏好。即使禁用，SM2 也可能保留空组。monitorInputsConfirmed 还检查共享内存和平均周期，不是 ETW 运行证明。
- 采集线程在稳态轮次前 270 和 80 ms 请求刷新本方 ETW 会话，首轮只在前 80 ms 刷新。调度证据按最新提交的事件时间统计，deliveryLagMs 超过约 333 ms 时不投票，帧关联延迟上限 200 ms。日志 flushCode=997 表示尚未请求，0 表示请求成功，不代表已有帧。gameEvents、newestSubmitAgeMs、windowMismatch、tooOld、failedOrLost 用于区分交付延迟和过滤，计数可重叠。
- 同一目标和链、无丢失、没有新提交的短空档（LS 同链重新积累显示样本时也适用），允许 HUD 沿用一次原包，原时间戳与到期时间不变。已核实 LS 输出窗口时固定使用该输出，短缺样时不切换为游戏 FPS；ls-held 沿用旧包一次，ls-warmup 等待有效帧，窗口消失即恢复游戏源。lsRejectedPresents 为该轮丢弃的 LS 失败或丢失提交数，不刷新显示时间或撤销已证实的显示点。hudHeld / hudAgeMs 仅供诊断，不能补算调度样本。测试时对比同场景下 game-display 比例、事件年龄、CPU 成本和切回桌面清除情况。

## 无标准交换链时的提交频率（OpenGL 等）

- 正常显示事件优先。仅当没有可用游戏显示值、无 LS 输出窗口、无链歧义和当前断代、无明确 PresentFailed 时，允许在同一 PM 会话使用目标 PID 的 DxgKrnl Present_Info 结束标记。独立于 PM 的 IsLost 关联结果；不以失败或丢失对象的数量计算 FPS。
- 再校验前台进程出生、窗口、绑定时间和单一提交线程。缺窗口、窗口不符、线程冲突、超时、队列溢出等不补数。最近一秒至少六个间隔、跨度至少 250 ms。HUD 显示 ≈，表示提交速率，不能证明最终扫描输出或生成倍率。不生成 LOW、帧时间曲线、调度输入或 Busy 证据。
- 查看 presentMon.state=kernel-submit、snapshot.fps 的 fpsSource=pm-kernel-submit。kernelEvents / kernelMatched / kernelNoWindow / kernelForeign / kernelConflict / kernelOverflow 解释入口；isLost / presentFailed / zeroChain / runtimeOther / hasDisplayPoints / seenDxgkPresent 是原始 PM 关联诊断，可能重叠。没有内核标记时保持未知。
