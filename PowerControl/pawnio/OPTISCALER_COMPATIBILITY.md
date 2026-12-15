# OptiScaler 自动导入：固定版本与兼容策略

## 入口与范围

顶部游戏快捷菜单、快捷应用页均使用 **FSR4.1.2/XeSS-OPT自动导入**。
弹窗的三个主要选项为 **FSR4 → XeSS → OPT 客户端**；维护区上方新增并排的“反作弊离线说明”和“还原”，仍保留“卸载并还原游戏文件”。

- FSR4 / XeSS：调用随 YMCC 打包的 `PowerControl/pawnio/YeManTdpCtl.exe`，将本地运行库和模板套用到所选游戏 EXE 的目录；不依赖客户端运行。
- OPT 客户端：只发送打开 `C:\SOFT\OptiscalerClient\OptiscalerClient.exe` 的请求；不检查运行状态、不结束客户端进程，也不需要游戏目标。
- 真正安装/卸载时仍要求运行中的目标游戏先退出，以免文件锁定；此确认与客户端打开快捷方式无关。
- 这是 x64 Windows 文件部署功能，不是无输入要求的万能游戏插帧器。

## 固定支持列表

| 组件 | 优先使用 | 可回退的旧版本 |
| --- | --- | --- |
| OptiScaler | `0.9.5` 正式版（内置 FSR 4.1.2） | `0.9.5-pre4`、`0.9.4` |
| FSR DX12 Extras | `FSR_4.1.2.4555_SDK_INT8`（仅 FSR 模式、识别为 DX12、`0.9.5`） | 不完整或不匹配时使用基础包 |
| OptiPatcher | 按 OPT 设置选择 `Auto` / 指定版本 / 不装；支持已校验的 `rolling`、`0.42`、`0.41` | 无匹配或不在缓存时跳过 |

只读取当前用户 OPT 缓存；基础包缺失/校验不通过才尝试上述旧版本。
不自动选用未知基础包、Nightly、其它 Extras 或无版本目录，不联网下载。
DLL/ASI 必须通过 x64 PE/DLL 特征、Optional Header 和 section 文件边界检查；OptiScaler 基础包还必须有可解析的 INI 和核心运行库。
任一已知可选 DLL 损坏、同名 DLL 内容冲突或缓存无法完整读取时，拒绝该候选版本并尝试固定旧版。
这不是官方签名验证，也不能识别所有内容损坏。

旧版基础包不读取 Extras，且不读取第三方掌机性能包。
`Auto` OptiPatcher 需要 OPT 游戏卡片、唯一的兼容列表肯定匹配及对应缓存。`rolling` 同标签换字节时拒用未经核对的新附件。
使用旧基础包时，FSR 选项回退到基础包 FSR3.1 并显示警告；
如果基础 OptiScaler 包缺失/不完整，则停止安装，不改游戏文件。

本次不把新的缓存 DLL 放进 YMCC 更新包，也不增加运行时联网下载。
使用者保留旧缓存时，升级 YMCC 后仍可使用旧版模板与旧库。
已用旧版导入的游戏须先在 YMCC 中「还原」，再重新选择 FSR4；不会自动覆盖现有安装或改写原件备份。

## 本地缓存布局

只使用当前用户的 OPT 缓存，例如：

```text
Cache\
  OptiScaler\
    0.9.5\OptiScaler.dll, OptiScaler.ini, 其余完整解压文件...
    0.9.5-pre4\OptiScaler.dll, OptiScaler.ini, 其余完整解压文件...
    0.9.4\OptiScaler.dll, OptiScaler.ini, 其余完整解压文件...
  OptiPatcher\
    0.41\OptiPatcher.asi
```

可选组件还可位于 `OptiPatcher/rolling`、`OptiPatcher/0.42` 和 `Extras/FSR_4.1.2.4555_SDK_INT8`。
其它安装目录或 YMCC 随包缓存不再参与选择。
基础包保持完整解压结构；不要把 `OptiScaler.dll` 单独放到版本目录。
Extras 全部通过固定摘要校验后，仅供与基础包内容相同的两个 DX12 超分/插帧文件使用。
不会用 Extras 额外添加 loader、降噪、光照缓存组件，也不直接替换游戏原生 FSR。
YMCC 按官方 OptiScaler v0.9.5 final 发行包内 AMD 4.1.2.4555 的 SHA-256 校验 `amd_fidelityfx_upscaler_dx12.dll`。
遇到同名改版则跳过该版本。若只找到旧基础包，沿原兼容路线并显示实际回退版本。
写入事务在修改游戏文件前复核源哈希。汉化界面可继续与官方 AMD 超分 DLL 配合。
两个模式都部署完整 FSR / XeSS SR+FG 依赖，插帧输出不受超分模式的文件裁剪影响。

不把 `amdxcffx64.dll` 改名成 legacy DLL，也不把任意脚本、未知插件、`amdxc64.dll` 复制进游戏。
`amdxc64.dll` 是自定义 RDNA2 辅助驱动；排除它不等于禁用系统 AMD 驱动自身的同名库。
因此保留已验证的 `Fsr4DoNotLoadAmdxc64=auto`，不随意设为 `true` 破坏普通 AMD 驱动升级路径。

## 固定人工下载地址

这些地址用于人工维护缓存，不是运行时自动下载接口：

```text
OptiScaler 0.9.5 正式版：
https://github.com/optiscaler/OptiScaler/releases/download/v0.9.5/Optiscaler_0.9.5-final.20261116.7z

OptiScaler 0.9.5-pre4:
https://github.com/Optiscaler-Client/Optiscaler-Betas/releases/download/0.9.5-pre4/Optiscaler_0.9.5-pre4.20260905.7z

OPT 客户端发布页:
https://github.com/Optiscaler-Client/Optiscaler-Client/releases
```

## 两个模式与 Auto x2

- FSR 模式：DX12 用 `fsr31`；DX11/Vulkan 用 `fsr31_12` 转译路径。
  正式版设置 `Fsr4Update=true`，`Fsr4ForceEnableInt8=auto` 交给 OptiScaler 自己按设备选择模型。
  新导入默认 `Fsr4EnableWatermark=false`，不修改已导入游戏的配置。需要诊断时可手动开启水印：`FSR4L-i8` 表示 INT8 Lite，`FSR3` 表示回退。
- XeSS 模式：DX12/Vulkan 用 `xess`；DX11 用 `xess_12`，避免把 Arc 专用原生 DX11 路径强套给普通核显。
  保留基础包的 FSR 运行库供兼容路线使用，但不启用 FSR4 超分更新。
- 两模式均保持游戏控制质量/比例，伪装项为 `auto`，不强改厂商/设备 ID。
- XeFG `InterpolationCount=1`，即一张插帧、x2；初始化检查不绕过。
  FSR FG 使用 `FGIndex=1` 的 FSR3.1 路径，不强启 FSR4 原生 FP8 插帧。

Auto 路由优先级：

1. 游戏原生 DLSS-G 且旧版 Nukem 依赖完整：`nukems` 输入/输出。
2. 原生 FSR3.0：`fsrfg30` 输入；原生 FSR3.1 分离 FG 库：`fsrfg` 输入。
3. 识别到 DX12 且没有已知原生 FG：实验性 `upscaler`（OptiFG）输入。
4. FSR 模式优先 `fsrfg` 输出；XeSS 模式优先 `xefg` 输出；依赖缺失时尝试另一种。
5. DX11/Vulkan/未知 API 或 FG 依赖缺失：关闭 FG，保留所选超分并告知安全降级。

旧版真正读取 HUD 修复的是 **`[OptiFG] HUDFix`**，不是客户端新示例中的 `[HUDFix]`。
OptiFG 路径启用 HUD 修复，但实际深度、运动矢量、HUD 捕获仍由游戏决定，可能需要在覆盖层/客户端调节或关闭。
这些是通用模板，不承诺所有 AMD/Intel 核显、驱动或游戏都能运行 FSR4 / XeFG。
上游明确提醒：Unreal 游戏的**原生 XeSS 输入**可能不提供深度，不能据此承诺 OptiFG 可用；
这与 YMCC 选择 **XeSS 超分输出**不是同一个概念。OptiFG 也可能影响 Steam Input/覆盖层，
RTSS 覆盖层可能加剧不稳定；安装结果会提示这些风险，保留用户在 OPT 客户端关闭/调整的入口。
发现已知反作弊文件时，安装默认停止；两个入口均要求用户明确点击“我了解风险，仍然导入”，才为本次指定目标传递 `--acknowledge-anticheat-risk` 并允许文件部署。确认仅针对该次安装，不保存为永久白名单；安装清单记录确认与检测结果。文件名检查不能保证识别所有反作弊，也不代表在线游戏可安全注入。

分析的 `ok` 仅表示目录/缓存及扫描通过，**不表示反作弊已关闭或游戏安全**；`anti_cheat` 始终保留真实检测结果。扫描不完整、损坏文件、路径/备份冲突等仍拒绝操作，风险确认不能跳过这些检查。

“反作弊离线说明”只显示通用指引，不写 `steam_appid.txt`，不修改 EXE、反作弊组件、Steam 启动选项或系统服务。反作弊目标导入成功后不询问/自动启动游戏；用户需自行选择已经确认的离线单人方式。普通目标保留原有可选启动流程。不承诺运行库加载、插帧有效或联机安全。

## OPT 客户端游戏登记（2026-10-10）

- 每次成功安装/还原后同步实际游戏 EXE 和安装状态到 Windows 漫游配置目录下的 `OptiscalerClient\games.json`；不会修改全局 `config.json`。通过 Shell Folders 注册表解析实际 AppData 路径，不向不支持环境展开的文件 IPC 传 `%APPDATA%`。
- 与本机 1.0.7.2 的游戏格式相容：新增未知身份游戏采用 `Platform: 8` 和 `Manual_<8位标识>`；已有对应条目保留平台/AppID、用户设置、收藏及未知字段。已知 Steam 条目没有 EXE 时，可按已有安装根匹配其子目录 EXE，不联网猜 AppID。
- 客户端正在运行时不写它的游戏列表，也不终止它；记录到 `YeManCC\opti_client_pending.json`。关闭客户端后从 YMCC 的“OPT 客户端”入口再打开，会先重试同步，再发送打开请求；无后台轮询。
- 同步前后校验列表，已存在列表先原子备份到 `games.json.ymcc.bak` 再原子写入。损坏 JSON、重复目标、并发变动或写入失败保留原文件/待登记记录并报告；不会把已完成的游戏文件安装误报为失败。
- 登记不表示插帧已生效，也不改变客户端原有反作弊插帧检查。YMCC 文件备份仍由 YMCC 管理，登记不伪造客户端安装清单；与第三方安装冲突仍按原有保护处理。
- “还原”与现有“卸载并还原游戏文件”使用同一份受校验的 OPT 恢复流程；保留游戏条目并更新安装状态。用户手动做过的离线/启动设置不在自动还原范围内。
- 发布时必须成对更新 Web 前端和 `YeManTdpCtl.exe`；仅替换 Web 不能使旧执行器接受新的风险确认参数。PyInstaller 的完整 `_internal` 依赖需要与执行器一起保留。

### 本次隔离回归

```text
python tools/optiscaler_selftest.py
node tools/optiscaler_client_sync_selftest.mjs
node tools/optiscaler_warning_ui_browser_selftest.mjs
node tools/quick_app_ui_browser_selftest.mjs
```

测试仅使用临时游戏夹具或模拟文件/进程接口；浏览器使用真实 Vue 组件与焦点代码，测试夹具暴露快捷应用页已隐藏的操作函数，不改变生产显示开关。未对真实游戏部署 OPT，未启动真实客户端或执行反作弊绕过。


## 备份与恢复

- 覆盖前完整备份到 `%APPDATA%\YeManCC\optiscaler_backups`，并校验哈希。
- 安装异常尽力回滚；回滚失败时保留 `.pending` 和原件备份，不覆盖未完成事务。
- YMCC 卸载路径先检查清单和全部原件备份，再还原/删除；原件缺失或哈希异常时拒绝操作。
- 已有 YMCC 安装记录的游戏，切换模式/版本应先卸载还原再重新安装。
- 没有可信清单时，即使游戏 DLL 与缓存哈希完全相同也拒绝删除，避免误删游戏自带 FidelityFX/XeSS 运行库。
- 官方客户端清单按 `FilesOverwritten`、`FilesCreated`、`PreInstallKeyFiles` 的真实结构读取：
  路径大小写去重、原件改名映射、pre/post SHA256 和存在性必须一致；缺少原件/安装哈希时保守拒绝。
  还原后保留客户端自己的备份存储，不擅自清理其状态。
- 兼容旧 YMCC committed 清单的 `source_sha256`，允许用户修改 INI 后卸载；DLL 被第三方修改时保留并报错。
- `.pending` 中断事务可经“卸载并还原”恢复，状态接口明确要求恢复；dry-run 也不假装中断状态可再次安装。
- 安装/还原均重新确认目标哈希，读文件失败不视为文件原本不存在。INI/manifest 原子落盘，避免截断写入。
- 目标和备份路径拒绝绝对/穿越/ADS/设备名、junction/link 祖先和 hard-link；系统、控制器、缓存与备份目录禁止作为游戏目标。
- 同一游戏的跨进程锁位于 `%APPDATA%\YeManCC\optiscaler_locks`，避免两个 YMCC 事务并发覆盖。
- 清理只删除清单明确记录为本次新建且仍为空的目录；已有空 `plugins` 等游戏目录保留。
- 缓存校验回退只是文件级容错，不是游戏启动失败后的自动 GPU 兼容回退。

## 维护与验证

离线回归：`python tools/optiscaler_selftest.py`；前端：`pnpm run type-check`、`pnpm exec vite build`。
控制器修改后必须重新用 `PowerControl/pawnio/YeManTdpCtl.spec` 编译 EXE，
同步 `tools/release-assets.lock.json` 中对应 SHA-256，不能只交付 `.py`。
规格保持 `console=True` 以输出 JSON；YMCC 原生启动使用隐藏窗口标志。
`pawnio/_internal` 应与发布锁定清单一起校验，不能随意替换成其它 Python 运行时。

配置依据：OptiScaler 正式版 v0.9.5 的发布说明及随包 INI、v0.9.4 的 `Config.cpp`、本地 0.9.5-pre4 随包 INI、
OptiscalerClient-1.0.7.2 源码与上游 OptiFG 说明。不能把客户端/上游 main 的新键无条件写入这些固定旧版本。

## 本次源码审计与验证记录（2026-10-02）

官方 Release API 核验：`OptiscalerClient-1.0.7.2`，发布时间 `2026-09-23T18:24:28Z`；
源码固定 commit 为 `3f8159ea94ef6170c069b58575c381cadc636c3c`，避免把 main 的后续改动当成固定版本行为。
另外对照 OptiScaler v0.9.4 commit `7534ad00bf9e590eedb99e8dd9fd8c89dae3654f` 与本机 pre4 随包 INI。

```text
客户端 FG 路由源码：
https://github.com/Optiscaler-Client/Optiscaler-Client/blob/3f8159ea94ef6170c069b58575c381cadc636c3c/Services/FrameGenerationConfigurationService.cs
客户端安装/输出模板源码：
https://github.com/Optiscaler-Client/Optiscaler-Client/blob/3f8159ea94ef6170c069b58575c381cadc636c3c/Services/GameInstallationService.cs
客户端 FSR4 文件名：
https://github.com/Optiscaler-Client/Optiscaler-Client/blob/3f8159ea94ef6170c069b58575c381cadc636c3c/Helpers/Fsr4Int8DllHelper.cs
客户端恢复清单：
https://github.com/Optiscaler-Client/Optiscaler-Client/blob/3f8159ea94ef6170c069b58575c381cadc636c3c/Models/InstallationManifest.cs
固定 0.9.4 的实际配置读取：
https://github.com/optiscaler/OptiScaler/blob/7534ad00bf9e590eedb99e8dd9fd8c89dae3654f/OptiScaler/Config.cpp
实验性 OptiFG 限制：
https://github.com/optiscaler/OptiScaler/wiki/OptiFG
```

源码快照哈希：

| 对照文件 | SHA256 |
| --- | --- |
| 客户端 FrameGenerationConfigurationService.cs | `7e392d3768a62384ab55491adfae125a2ce46dd1af245d3a08208e69ffaad9d6` |
| 客户端 GameInstallationService.cs | `05ef5fa02facccf34af449bd6e2b047d0c719ae7c76591c594c6b1cbfd235c92` |
| 0.9.4 Config.cpp | `2a689100b5398060b4951918746799050d5442eb963676b4932433dcd3bf5ed3` |

关键区别：客户端通用逻辑会写 `Fsr4ForceModel`，新版本 HUD 配置也与旧包不同；
固定 0.9.4 `Config.cpp` 不读取 `Fsr4ForceModel` / `LoadCustomAmdxc64OnRdna2`，
因此 YMCC 不照抄未知键，而使用固定包支持的 `UpscalerIndex`、`Fsr4Update`、`Fsr4ForceEnableInt8`。
HUD 修复写在旧包真实读取的 `[OptiFG] HUDFix`；XeFG x2 为 `InterpolationCount=1`。

历史验证（旧 Extras 路线，已退役）：

- `tools/optiscaler_selftest.py`：49 项离线回归通过。
- `tools/tdp_protocol_selftest.py`、Python 编译检查：通过。
- `pnpm run type-check`、`pnpm exec vite build`：通过（Vite 仍有主 chunk 大小提醒）。
- 重新编译的 EXE + **真实缓存只读副本**：
  `0.9.5-pre4 / FSR_4.1.1b` 和损坏新缓存后回退的 `0.9.4 / FSR_4.1.1`，
  FSR / XeSS 共四组 analyze、dry-run、安装、卸载均通过，原游戏夹具逐字节还原。
- EXE SHA256：`C3FC706E966895485308D0410A39D4B5E6810FC14FDF64C9906D0FC8195AC9D1`，
  已同步发布锁定清单；保留原有 `_internal` 发布运行时，未塞入新的 FSR/XeSS 缓存 DLL。

所有游戏写入测试仅限隔离夹具；真实缓存前后哈希未变。未启动真实游戏/OPT 客户端，
未进行 AMD/Intel 掌机实机画质、性能或驱动兼容验证，也不保证反作弊文件识别覆盖所有在线游戏。

## OPT 1.0.8 共享游戏卡片与备份

- 确认导入后，复用自定义游戏库的单 EXE 补卡入口，不启动客户端、不刷新全库。匹配同一 EXE 的现有卡片；只有文件提交成功后才同步已安装状态。没有客户端时仍使用原 YMCC 备份。
- 与客户端固定源码 `1a4135de7fce2ea87b37404b533ba2949e40a173` 对齐：由 `InstallPath` 计算备份槽，`InstalledGameDirectory` 保存实际部署目录。准备和中断日志位于独立暂存目录，提交后只有一份有效 v2 账本。
- 「卸载并还原」按清单核对原件、安装哈希及路径，全部恢复成功才退役已确认的备份。旧 YMCC 账本仍可还原，不迁移；冲突或来源未知时保留。客户端的广泛残留清理不是 YMCC 的回退方案。
- 客户端卸载会递归清理 `plugins`、`Licenses` 等固定目录；共享安装不接受已存在的这些目录。安装后才新增其他模组时，使用 YMCC 的清单还原以避免客户端的额外清理。
- 已验证的 `OptiScaler.log` 运行残留不再阻挡共享重装。只在实际部署目录读取有限长度的启动头；必须匹配 OptiScaler 版本、启动横幅和官方发布地址。重装不改动旧日志；提交过的安装卸载时，先按清单恢复，再清理这种日志。原清单已声明存在、同名未知文件、链接及独立模组目录不会被这条规则删除。源文件或备份校验失败仍保留账本，不退回客户端的宽范围清理。
