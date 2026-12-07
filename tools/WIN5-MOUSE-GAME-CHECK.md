# Win5 自动鼠标：游戏前台让位复测

用匹配的核心包和工具包，不覆盖现有安装。只连接一只手柄，关闭虚拟手柄，不并行运行两种鼠标后端。准备一个 YMCC 能识别的游戏，让它在后台运行。在工具包根目录运行：

```powershell
./Offline/Crossing/Win5MouseIsolationSession.ps1 -Backend ymcc -GameCheck -Duration 150
```

1. 按提示依次操作：关闭鼠标、在 Explorer 使用自动、把游戏切到前台、保留游戏并切回 Explorer、再关闭鼠标。每段持续推左摇杆并短按 A/X，提示的时间到后松手。中间两次只换焦点，不切鼠标模式。
2. 记录自动模式的桌面段是否能移动鼠标、游戏段是否让位、回到 Explorer 后是否立即恢复。采集结束后从同一 YMCC 进程导出日志 ZIP，再退出。
3. 将整个 `ymcc-session-*` 目录和日志 ZIP 发回。也可以在工具包根目录读取它们：

```powershell
./Offline/Crossing/Win5MouseIsolationSession.ps1 -SessionDirectory '<采集目录>' -LogZip '<日志 ZIP>'
```

读取器分开报告 `gameForeground` 的外部手柄样本和 `game_foreground` 关闭记录，以及 `desktopReturn` 的外部手柄样本和再次独占的记录。阶段名称由操作者标记，不证明窗口一直在前台。请保留原始记录以便核对。

`gameForeground.yieldAndReturn` 将 `leaseReturn` 的同一 Windows 输入集合变动报告与报告前最近一条鼠标状态记录对齐。`MATCHED_GAME_YIELD_AND_RETURN_BEFORE_RAW_REPORT` 要求归还配置和「YMCC 自动、因游戏前台关闭」都可靠地早于该报告。未匹配、后续更换模式或后端、时钟顺序不明确时，不算匹配。请另外确认游戏实际响应了手柄输入。

`leaseRoundTrip` 核对首次独占、游戏前台归还、切回资源管理器后重新独占、最后关闭归还。`MATCHED_CONFIG_ROUND_TRIP_WITH_RAW_REPORTS` 要求两次归还之后都观察到与同一隔离设备匹配的变动报告。它本身不代表桌面段无泄漏。

`desktopExternalInput` 单独报告首次进入桌面自动和切回桌面两段。`EXTERNAL_RECORD_AFTER_CLAIM` 表示接管记录之后仍收到外部 XInput 活动记录或 Raw Input 报告；该记录不绑定到具体 XInput 槽的物理身份，也不证明接管在整个阶段连续有效。`ACTIVITY_WITHOUT_ORDERED_POST_CLAIM_RECORD` 表示只看到较早的、无法和接管可靠排序的记录，或沿用的 XInput 状态。`NO_EXTERNAL_ACTIVITY_IN_SAMPLED_WINDOW` 要求前后对照匹配、手势开始前最近的状态为 YMCC 自动独占，且手势段未观察到外部活动或与独占矛盾的记录。`DESKTOP_PROVIDER_STATE_UNQUALIFIED` 表示该状态无法可靠排序，或有可能覆盖手势段的换档、换后端、未知或未独占记录。采样静默不是连续隔离的证明，仍需记录实际鼠标移动和游戏响应。

`lastRawReportPriorProvider` 和 `lastActiveXInputPriorProvider` 分别给出最后一条外部样本前的最近鼠标状态记录。`OFF_OBSERVED` 表示之前已记录关闭；`EXCLUSIVE_ON_OBSERVED` 表示之前已记录独占开启；`OTHER_BACKEND_OBSERVED` 表示最近记录来自其他后端；`ORDER_UNQUALIFIED` 表示日志与采样无法可靠排序。这些字段不改变原有告警，不把单条状态当作连续隔离，也不证明 HidHide 已归还；归还继续看 `leaseReturn` 和 `leaseRoundTrip`。

新版采集器在每个 Raw Input 设备首次出现时记录 Windows 接口路径和 PnP 实例 ID。`rawCollections` 比较各阶段是否观察到同一个 Windows 输入集合。`leaseReturn` 只有在同一个 YMCC 进程的隔离记录匹配该实例、HidHide 配置已读回归还，且之后采集器收到变动报告时才给出匹配结果。它不验证 XInput 槽号对应的设备、游戏是否收到了输入，也不计算精确归还延迟。旧采集仍可读取，但没有这项身份记录。原始 JSONL 含设备标识，请勿公开上传。

用 `-Backend joyxoff` 可复测 JoyXoff 的同一套焦点切换；JoyXoff 不使用 HidHide，不要求其桌面段外部手柄样本为零。Start11 和正常退出使用原有复测步骤，不能用本场景替代。

## YMCC 自动切到 JoyXoff 自动

仍只连接一只物理手柄，虚拟手柄保持关闭。在匹配的工具包根目录运行：

```powershell
./Offline/Crossing/Win5MouseIsolationSession.ps1 -Backend ymcc -HandoffCheck -Duration 120
```

按提示依次测试「YMCC 关闭 → YMCC 自动 → JoyXoff 自动」。每段在资源管理器推摇杆并短按 A/X；切换后不要点触屏、重新插拔手柄或再切一次模式。记录指针有没有动、是否延迟。完成后从同一个 YMCC 进程导出日志 ZIP，把它和整个 `ymcc-session-*` 目录一并发回。

`afterHandoff` 单独报告 JoyXoff 的已知状态和切换后的外部输入；`leaseReturn` 只有在配置归还之后收到与关闭对照匹配的同一 Windows 输入集合的变动报告时才报告匹配。该结果不证明 JoyXoff 实际消费了这些报告，也不用于断言 XInput 槽位或精确切换延迟。
