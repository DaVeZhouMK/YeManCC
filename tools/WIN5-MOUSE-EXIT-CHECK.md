# Win5 鼠标退出复测

用同目录 PACKAGE-READBACK.json 标明的 YMCC 测试包。启动该版本后，只留一只实体手柄，关闭虚拟手柄，不要同时启用 JoyXoff。此测试只读外部输入，不替你退出程序，也不会改驱动或设置。

在工具解压目录打开 PowerShell，运行：

~~~powershell
./Offline/Crossing/Win5MouseIsolationSession.ps1 -Backend ymcc -ExitCheck -Duration 120
~~~

按提示做「关闭 → 桌面自动 → 退出 YMCC」。每个采样段做相同动作：推左摇杆并反复按 A/X。到退出段时保持自动档，不先切关闭；正常退出 YMCC 后不用按 Enter，工具会等待同一个进程的退出信号。看到 `after-exit` 提示后立即重复动作，不要重新打开 YMCC。请注明自动段指针是否移动、Start11 或 Windows 是否也收到手柄动作。

把输出的整个 ymcc-session-* 目录发回。可用以下命令查看结果：

~~~powershell
./Offline/Crossing/Win5MouseIsolationSession.ps1 -SessionDirectory '<采集目录>'
~~~

退出测试不需要日志 ZIP。`SAME_PROCESS_EXIT_CAPTURE` 只表示对同一已核对 EXE 的进程观察到了正常退出，且退出后有有效的输入采样窗口。采样中的首次动作仍受人的反应时间影响，不能当成驱动归还延迟。XInput 槽号和 Raw Input 设备编号不证明是同一实体手柄；未观察到输入返回也不能判为成功。原来的「关闭 → 自动 → 关闭」联测保持不变，仍需同进程的日志 ZIP。
