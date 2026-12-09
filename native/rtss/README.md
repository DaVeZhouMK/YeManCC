# YMCC / RTSS 模板桥与自动安装

## 随 YMCC 保留的文件

完整程序包必须将以下文件放在 `YeManCC.exe` 同目录，不要只把 DLL 放进 RTSS 后删除原文件：

- `YMCCOverlayBridge.dll`：x86 RTSS Client 插件，RTSS 自己加载。
- `YMCCRtssProfileHelper.exe`：独立 x64 配置助手；第三方 RTSSHooks 不加载到 YMCC 主进程。

正式目录示例：

- 原始桥文件：`C:\SOFT\YeMan\YeManCC\YMCCOverlayBridge.dll`
- RTSS 中的副本：`C:\Program Files (x86)\RivaTuner Statistics Server\Plugins\Client\YMCCOverlayBridge.dll`

RTSS 实际安装路径由进程路径、标准目录和卸载注册表探测，不只支持上述默认目录。

## 自动安装入口

1. **启动 YMCC**：主窗口 renderer 在 `app.powerControlDir()` 解析完成后，后台调用 `ensureRtssOverlayInstalled()`。未安装 RTSS 则跳过；实际复制/权限/配置失败写入调试日志 `rtss.startup-install`，不阻塞主界面。
2. **开启监控或切换模板**：仍调用 `rtss.prepareOverlay`，可修复 YMCC 启动后被删除的文件。与模板、FPS、缩放配置共用串行队列。
3. **正常启动与开机启动 RTSS**：YMCC 的常规启动与计划任务 `YeManCC.exe --rtss-logon` 共用 Native 启动器。确认选定的 RTSS 未运行后，以当前 YMCC 程序目录为准更新 DLL，校验复制结果、Native 锚点和两项插件启用配置，再启动 RTSS。兼容入口 `PowerControl\RTSS-start.ps1` 同样先检查宿主、更新并验证插件；`-InstallOnly` 不启动任何 RTSS 实例。
4. **独立安装器**：以同一个 `YeManCC.zip` 内的桥为准，不从 RTSS 依赖树安装旧 YMCC 桥或其它机器的信任锚点。RTSS 与其辅助进程仍运行或退出无法确认时，保留当前 RTSS 目录，完成 YMCC 更新并提示待处理；不强制结束 RTSS。

实际安装由 `native\rtss_client.h` 的 `nativeRtssPrepareOverlay()` 执行：

- 从 YMCC 程序目录原始 DLL 复制，使用临时文件加原子替换。
- **已加载且协议兼容的桥优先使用**：对路径匹配的 RTSS 检查 200ms 有界 Ping 和 scoped V2 能力。兼容时不替换 DLL、不重写插件启用项；若同一插件目录缺少正确的 `YMCCOverlayBridge.native`，按部署权限原子补齐 YMCC 实际程序路径。同一锚点不反复写入。旧桥不接受新的实时操作，DLL 维护等到 RTSS 下次正常启动。
- 只有确认 RTSS 进程已退出才安装/更新 DLL；桥窗口未出现不代表 RTSS 已退出。相同内容不重复替换。
- 真正安装失败返回错误码和目标路径；桥不响应或协议不兼容有独立错误，不会当成文件占用。
- 为四种布局补齐缺失的 `.ovl`，不覆盖已存在的用户编辑模板。
- 通过 INI API 写入 `Profiles\Config` 的 `[Plugins]`：
  - `OverlayEditor.dll=1`
  - `YMCCOverlayBridge.dll=1`
- 不改变 `OverlayEditor.cfg` 当前 Layout、Global 锁帧/缩放或其他插件设置。
- 原始 DLL 始终保留在 YMCC 目录，RTSS 重装或插件删除后可再次安装。

## 加载与安全边界

复制文件和启用配置 **不等于** 已运行的 RTSS 进程加载了桥。兼容旧桥可继续工作，但不视为已更新；升级前先退出游戏，再从托盘菜单退出 RTSS（关闭主窗口不算退出）。更新后在 YMCC 的 RTSS 页把「RTSS」开关打开即可，使用自定义监控时也不需要切换输出方式。不要先从托盘重新打开旧 RTSS 再点应用。不能通过注入 DLL、合成热键或强制重启游戏/RTSS 来绕过。

上次更新中断或回滚只要留下旧副本，下一次由 YMCC 冷启动 RTSS 时就会重新比较并修复。若目录权限、文件锁或校验仍有问题，保留未被替换的旧文件并拒绝用它发起冷启动；解除问题后重试。不需要重新设置帧率、OSD 或模板。

RTSS 进程存在而模板桥仍未出现时，只在本次显式切换中等待最多约 4 秒，等桥就绪后才发送一次 Load；这用于覆盖 OverlayEditor 启动采集慢于进程出现的时序。单次桥通信最多等待 200ms，完整加载确认另有约 4 秒上限；前端本次 Load IPC 为 10 秒，覆盖准备与加载两个阶段。失败/超时释放 UI busy 状态并恢复串行队列，不自动重发 Load，不增加常驻轮询。超时表示结果未确认，不宣称切换成功。

模板桥仅在自己的隐藏窗口上用 ChangeWindowMessageFilterEx 开放 WM_COPYDATA，使普通权限 YMCC 可以连接管理员 RTSS；消息长度、版本、命令和四个内置模板白名单继续严格校验，其他窗口不受影响。旧桥遇到 Win32 5 时返回 RTSS_BRIDGE_ACCESS_DENIED，明确区分权限阻断和插件未加载。已运行的旧 DLL 不热替换，更新会在 RTSS 下次正常启动后生效。

YMCC Native 直接使用已解析的 RTSS 目录；手工运行兼容脚本时也可用 `-RtssDirectory` 明确指定同一目录。

模板切换通过 RTSS 中的桥调用官方 `PostOverlayMessage("Load", "", layout)`，在插件自身 FIFO 边界后尝试保存 Layout；模板切换本身不重启 YMCC/RTSS。V2 请求由 Native 在原 IPC 入队许可下绑定同会话的目标 RTSS 进程，桥按固定的安装锚点验证实际 Native 进程的同用户、文件身份，并向已有共享电源管道做一次有界导入。此后在阴影、模板、OSD SDK 和配置写入前查同一个不可复活的撤权事件，不再做管道等待。无权的 V1 写操作不会执行。

SDK 调用已返回、配置已写入和实际显示是三件事。撤权后已下发的 SDK 调用不能保证撤回；只用同一次请求的只读回执报告已知事实，不授予下一步权限，不自动重发。

使用自定义监控或关闭监控时，YMCC 先关闭 `Profiles/Global` 的 `[OSD] EnableOSD` 和 `Profiles/Config` 的 `[Shared] Flags` 中的 OSD 显示位，再用 `Empty.ovl` 清理旧布局。RTSS 运行时通过现有插件和 SDK 切换显示位并读回；未启动时只在配置中改这一个位，不启动 RTSS。切回 RTSS 监控时，目标模板确认加载后才开启两层开关。先保存 Global 的 `EnableOSD=1`，再由正在运行的 x86 RTSS 插件通过 SDK 应用并读回 `EnableOSD`；之后用原 `ShowOsd` 开启显示位并通知 RTSS 界面刷新。应用 OSD 支持不调用 `SaveProfile`，不改写锁帧值。不向旧桥降级发送无睡眠许可的 OSD 命令。新版桥无可信 Native 锚点或许可已撤时停止该次操作。RTSS 锁帧、游戏检测配置和 HWiNFO 采集不变。

YMCC 自定义监控不启动锁帧后台，HUD 不使用 RTSS FPS 或 RTSS 帧时间兜底；帧率上限设置与实测帧率不同。RTSS 锁帧仍可独立使用。`PowerControl/RTSS-InjectionBlacklist.ps1` 仅管理尼尔两个 EXE 的 RTSS 单游戏检测开关，不进入 YMCC 的游戏识别和黑名单链路，不改 RTSS 全局检测和其他游戏的 profile。排除规则由 RTSS 启动和启用 OSD 的路径维护；锁帧滑块不执行或等待排除维护，不读写这两个游戏配置。禁止注入也会让该游戏失去 RTSS 锁帧。磁盘读回和 SDK 重载回执不证明已运行的进程卸载了钩子；用新启动的游戏验证，不在游戏内重启 RTSS。

排除规则写盘和实时下发分开确认。实时开启监控时，部分写入、脚本超时、离线保存以及 RTSS 同目录同 PID 换代，都不会被当成已下发；必须有该宿主的 SDK 重载回执才跳过额外重载。暖路径只在已有请求中检查两个专属配置，不靠定时轮询；缺失、漂移或格式不明确才重新调用脚本。关闭 OSD 不依赖排除规则写入。脚本 `-InstallOnly` 只准备磁盘；对已在运行的同目录宿主，启动脚本通过有界的 `RTSS-ReloadProfiles.ps1` 调用原 x64 助手，不杀游戏或重启 RTSS。

锁帧仍按 0.0.45 的边界：设置库改动不等于实时下发；已匹配的 Global 可以跳过重写，但生效侧的显式请求仍要走 `LoadProfile("")` → `UpdateProfiles()`，不调用 `SaveProfile`。Global 写入保留 Windows 配置编码，并在发现其他写入者已改过原文时拒绝覆盖。旧 FPS 脚本也只在原子写入／读回和独立下发都完成后返回成功。SDK 回执不等于测得实际游戏帧率。锁帧下发后，针对已实测的 RTSS 7.3.8.28315，独立助手只向同安装目录的 RTSS 宿主发送 SDK `SaveProfile` 路径所用的 Global profile-saved 通知，请它重新读取 Global，不调用 `SaveProfile` 本身，也不依赖 OSD 插件。通知不受支持、窗口不存在或未响应都不撤销已完成的锁帧下发；消息送达不代表已读回界面数字。

已经加载旧桥的 RTSS 不热替换；如果收到插件版本过旧提示，退出游戏后通过 YMCC 重新启动 RTSS，让启动脚本装入新桥。不需要手工复制整套 RTSS 配置。

## 构建与发布保障

- `native\build_native.bat` 构建并保留主程序、配置助手和桥 DLL。
- `tools\build-workspace.ps1` 将 DLL 列入必须存在的构建产物。
- `tools\package-release.ps1` 复制 DLL 到发布程序目录，并作为必需文件和构建新鲜度检查项。
- `tools\deploy-installed.ps1` 部署 DLL 到 YMCC 目录并核对构建哈希。

完整发布/更新必须同时更新主程序、前端和这些依赖；不要只交付前端或 RTSS 副本。

## 回归验证

- `pnpm run test:rtss-overlay`：启动入口、未安装 RTSS、错误恢复、串行切换、发布文件保留。
- `pnpm run test:rtss-overlay-native`：实际 C++ 安装函数、私有空目录首次安装/删除后恢复、保持用户配置、已加载旧桥/随包新版 DLL、协议不兼容、桥不响应、加载超时后恢复、100 次 mock 模板切换；同时调用开机脚本安装/升级/文件锁自测。
- `tools\rtss_overlay_install_selftest.ps1`：调用实际开机脚本 `-RtssDirectory <private-fixture> -InstallOnly`，测试文件/配置准备，不启动任何 RTSS 进程。需已构建桥 DLL。

这些测试只操作指定 Build 验证目录，不删除或替换本机真实 RTSS 插件，不重启真实 YMCC、RTSS 或游戏。
