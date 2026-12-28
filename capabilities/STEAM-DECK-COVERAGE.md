# Steam Deck LCD / OLED

本次按机型分别记录硬件结果。Jupiter 对应 LCD，Galileo 对应 OLED。硬件是否可用不能只看能力表、虚拟设备名称或 USB VID/PID。

| 功能 | 实际入口 | 边界 |
| --- | --- | --- |
| TDP | `SteamDeckCapability.h` → Native `tdpExecutionCapability` → 原 `resolveTdpTarget` 与 AMD helper | HC `Devices/Valve/SteamDeck.cs` 声明 4–15 W。仅首次无配置时 AC/DC 默认选择 16 W。已有配置照常读取，使用通用调度范围（最高可选 150 W），不改 UXTU 路由；软件请求值不代表硬件支持或实际功耗。 |
| 风扇 | `FanCapabilityCatalog.MatchSteamDeckFan` → `SelectLegacyFanFactoryAlias` → 已有 HC SteamDeck RPM 目标路线 | 补系统型号命中、大小写和厂商名首尾空格差异。仅当原厂商名无需去空格且原板号严格匹配 Jupiter 或 Galileo 时调用 HC 原工厂；不改 HC 固件表、设备打开及支持检查。手动模式、目标 RPM、真实转速和归还结果分开。 |
| 手柄 | `neptune_source_runtime.h` → `neptune_gamepad.h` → `neptune-hid` → 原标准帧发布 | 精确 Valve 板号或系统型号、物理 USB 父链、厂商集合和完整报告。虚拟输出时默认使用内置 Neptune，不借用 XInput 槽；已确认的外接优先仍生效。启动、唤醒和输出均按物理报告的 50 ms 时效检查。物理 Deck 仍禁止虚拟成 Deck。 |
| 游戏震动 | `inputCaptureStampFeedbackSourceLocked` → 原反馈队列 → `MotorEndpoint` | 仅向本次来源发双马达反馈与停震，不向触摸板发按压脉冲，不改桌面或触觉配置，不将触摸或压力映射为游戏震动。 |

上游对照：本仓 HC `Controllers/Steam/NeptuneController.cs` 与 `Devices/Valve/SteamDeck.cs`，SDL `release-3.2.0` 的 `SDL_hidapi_steamdeck.c`，Linux `v6.15` 的 `drivers/hid/hid-steam.c`（`steam_haptic_rumble`），hhd `144dd638dc50aa214939fe17c1983895556e0468` 的虚拟 SD 描述符仅作对照。虚拟描述符不能证明 Windows 真机报告布局。后键、快捷面板键、陀螺仪及触摸板到虚拟控制器的映射不属于本次标准手柄帧。

## 验证

软件：能力总库生成校验；TDP 描述符真实切片 216 项，两个故障版本按预期被拒；打包清单 10 项独立执行（原总脚本末步登记的 PowerShell 路径不可用）。风扇两个原有测试用例合计 749 项，使用模拟设备。厂商名带空格且板号为 Jupiter 在修复前复现失败，修复后 Jupiter、Galileo 均通过。虚拟目标选择 12 个场景 217 项；标准帧 4 配置各 341 个场景、5932 项，含 Neptune 到 Elite 与 DualSense Edge 的按下、松开、过期时整帧清零和重新连接。恢复判断开关诊断两组各 49 场景、93 项。震动总库 61 项，Neptune 只接受 Elite 和 DualSense Edge 游戏回传的普通震动。独立离线检查 65,648 项，其中 65,536 项为双马达字节组合，不能据此确认马达实际动作。

### 专项离线回归

- `node tools/virtual_target_policy_native_selftest.mjs`：主线和 C3DDF513 固定工作树分别运行，Release、Checked 各 3,233 项，两个配置均拦下 5 个故意删除准入判断的变体。验证 LCD 和 OLED 的旧配置、快捷切换、禁用回执和启动到首个设备观察入口前的判断；禁止创建同名虚拟设备，旧预设可以关闭，Elite 和 DualSense Edge 不受同名限制。测试使用模拟电源和驱动状态，不证明真实创建、隔离或设备归还。前端另有 12 场景、217 项检查。
- `node tools/neptune_source_runtime_selftest.mjs --out <工作区内全新目录>`：Jupiter、Galileo 合计 108 项。主线与 9590B60F 固定工作树的 8 段受测代码和受测头文件一致。检查启动与唤醒、无实体报告不可跳过隔离、外接优先、虚拟槽排除、截断报告、设备换代、触板接触和按压、叠加普通震动、原句柄停震失败再试。使用模拟系统调用，未驱动完整 Windows 消息循环、实际 HidHide 事务、反馈队列或物理设备。
- `python -B tools/tdp_protocol_selftest.py`：常驻助手在 Family 23 的 Model 144 和 145 下各测试 4、10、15 W。每组正常返回一次，依次注入四个写入步骤各自失败，共 30 种组合。使用内存模拟端口；普通返回成功不代表 Van Gogh 固件功耗已读回。

### 真机验收

LCD 和 OLED 的真机验证均待办：

1. 分别记录主板、系统型号、固件和程序版本；确认未把 Steam 虚拟设备当作输入。
2. 分别尝试 4、10、15 W 与超范围保存意图，核对调度、恢复及 helper 回执。
3. 在受支持固件上观察接管前后转速、退出后自动控制；不支持固件应拒绝写入。
4. 验证实体 Deck 无法选择同名输出。不接外置手柄，分别在 Steam 未运行、运行时启动 Elite 和 DualSense Edge；检查能否完成首次启动、按键按下及松开、无双输入。再验证外接优先、断开外接和恢复。日志中核对 `gamepad-physical-source-admission` 的 `neptune-hid` 与 `physical-controller-identities` 的 `current-interface-path`，隔离是否真正生效另验。
5. 对比启用前、运行中和关闭后左右触摸板的轻触、滑动、按压、抬手及再接触。先无游戏震动，再叠加左右独立震动与停震；确认无额外脉冲、持续震动或触摸板失去原生反馈。
