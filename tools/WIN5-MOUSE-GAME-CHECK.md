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

新版采集器在每个 Raw Input 设备首次出现时记录 Windows 接口路径和 PnP 实例 ID。`rawCollections` 比较各阶段是否观察到同一个 Windows 输入集合。`leaseReturn` 只有在同一个 YMCC 进程的隔离记录匹配该实例、HidHide 配置已读回归还，且之后采集器收到变动报告时才给出匹配结果。它不验证 XInput 槽号对应的设备、游戏是否收到了输入，也不计算精确归还延迟。旧采集仍可读取，但没有这项身份记录。原始 JSONL 含设备标识，请勿公开上传。

用 `-Backend joyxoff` 可复测 JoyXoff 的同一套焦点切换；JoyXoff 不使用 HidHide，不要求其桌面段外部手柄样本为零。Start11 和正常退出使用原有复测步骤，不能用本场景替代。
