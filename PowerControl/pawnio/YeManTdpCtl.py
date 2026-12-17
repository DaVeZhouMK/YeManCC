#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
YeManTdpCtl v2 - 贴近 Newko(KO助手) 原生逻辑的 TDP 控制器
============================================================================
硬规则（维护/发布不可例外）:
  AMD/Intel 的实际调度协议必须先与 UXTU 官方源码逐项对照：
  https://github.com/JamesCJ60/Universal-x86-Tuning-Utility
  AMD 依 Family.cs + RyzenSmu.cs 选择 family、封装地址、transport、命令和编码；
  Intel 依 Intel_Management.cs + IntelPawnIO.cs 使用 IntelMSR.bin 与 MSR 0x606/0x610。
  未知 AMD 的只读 mailbox 结果只能用于诊断，不能据此选择写协议；无明确映射必须拒绝写入。
  上层性能调度提供目标值，本内核只执行目标值，不得自行重制或覆盖调度。
  历史回归禁止: family 配置更新后，实际下发路径必须同步更新，不能出现配置与执行逻辑分叉。
AMD  : PawnIO + RyzenSMU.bin (Newko 同款) -> ioctl_send_smu_command 高层 API
       命令号: 20=STAPM 21=FAST 22=SLOW (单位 mW), 邮箱交互在内核驱动内完成,
       用户态只发 3 个 ioctl, 不再轮询 PCI 寄存器 (v1 裸 MP1 已废弃)。
Intel: PawnIO + IntelMSR.bin (UXTU 同款常驻后端):
       1) daemon 启动时加载 IntelMSR.bin 并保持 PawnIO 句柄
       2) MSR: ioctl_write_msr/ioctl_read_msr 直接访问 0x610/0x150
       3) 每次 set 不再启动 KX.exe，不再重载 WinIo 驱动；当前版本先走 MSR 直写，MCHBAR 模块待有 IntelMCHBAR.bin 后再启用
冲突治理 (与 HWiNFO 等监控共存):
  - 每次写入 = 极短硬件占用窗口 (AMD 3 个 ioctl / Intel 1 个 PawnIO MSR ioctl)
  - 门忙 HRESULT 0x8007054F -> 10/25/50/100/200ms 递增退避, 最多 5 次 (并发抢门可恢复)
  - 无任何"读当前 TDP / 早退 / 调度"逻辑, 需要写就直接写

用法 (需管理员; PawnIO 驱动已装):
  YeManTdpCtl set 65                    # 自动识别厂商 (AMD stapm/fast/slow=W*1000mW; Intel PL1=W-1,PL2=W, PL2=PL1+1, UXTU 同款)
  YeManTdpCtl set 65 --intel-delta 10   # Intel: PL2=PL1+10
  YeManTdpCtl set 65 --vendor intel     # 强制走 Intel 路径
  YeManTdpCtl set-amd 65000 70000 65000 # 显式 stapm/fast/slow (mW)
  YeManTdpCtl set-intel 45 55           # 显式 PL1 PL2 (W)
  YeManTdpCtl get                       # AMD: SMU 版本(通道自检) / Intel: 读 MSR 0x610
  YeManTdpCtl restore [W]               # 恢复（Intel: 重新编码 PL1/PL2）
  YeManTdpCtl restore --raw <hex> --vendor intel # 精确恢复 MSR 0x610 完整 64 位快照
  YeManTdpCtl info                      # 厂商 / 路径 / 通道信息
  YeManTdpCtl set 65 --dry-run          # 只算不写

退出码: 0 成功 / 2 参数错 / 3 驱动打开失败 / 4 模块加载失败 / 5 厂商未识别 / 6 命令被拒
(--no-check / --on-wake 为 v1 遗留参数, 接受但忽略, 仅打印废弃提示)
"""
import sys, os, re, time, json, ctypes, shutil, subprocess, hashlib, tempfile
import ntpath, struct, configparser
from contextlib import contextmanager

try:
    import winreg
except Exception:
    winreg = None


def _kernel32_handles():
    """配置 Win32 HANDLE API 的 64-bit ctypes 签名，避免默认 c_int 截断句柄。"""
    k32 = ctypes.windll.kernel32
    try:
        k32.CreateMutexW.argtypes = [ctypes.c_void_p, ctypes.c_bool, ctypes.c_wchar_p]
        k32.CreateMutexW.restype = ctypes.c_void_p
        k32.WaitForSingleObject.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
        k32.WaitForSingleObject.restype = ctypes.c_uint32
        k32.ReleaseMutex.argtypes = [ctypes.c_void_p]
        k32.ReleaseMutex.restype = ctypes.c_bool
        k32.CloseHandle.argtypes = [ctypes.c_void_p]
        k32.CloseHandle.restype = ctypes.c_bool
    except Exception:
        pass
    return k32


# ---------- 跨进程互斥：确保 PawnIO 安装/卸载只并发执行一次，避免重复弹窗 ----------
_ENSURE_MUTEX_NAME = "Global\\YeManCC_PawnIO_Ensure"
_ensure_mutex = None

def _ensure_lock(timeout_ms=60000):
    global _ensure_mutex
    k32 = _kernel32_handles()
    if _ensure_mutex is None:
        _ensure_mutex = k32.CreateMutexW(None, False, _ENSURE_MUTEX_NAME)
    if not _ensure_mutex:
        log("PawnIO ensure mutex 创建失败，拒绝无锁安装/卸载")
        return False
    r = k32.WaitForSingleObject(_ensure_mutex, timeout_ms)
    return r == 0 or r == 128  # WAIT_OBJECT_0 / WAIT_ABANDONED_0


def _ensure_unlock():
    if _ensure_mutex:
        _kernel32_handles().ReleaseMutex(_ensure_mutex)

# ---------- 管理员权限自检 / 自提权 ----------
NEEDS_DRIVER = ("set", "get", "restore", "info", "set-amd", "set-intel", "uv", "pbo", "intel-cap")

def is_admin():
    try:
        return ctypes.windll.shell32.IsUserAnAdmin() != 0
    except Exception:
        return False

def relaunch_elevated():
    try:
        exe = sys.executable
        params = " ".join('"%s"' % a for a in sys.argv[1:])
        rc = ctypes.windll.shell32.ShellExecuteW(None, "runas", exe, params, None, 1)
        return rc > 32
    except Exception:
        return False

# ---------- 路径解析 (兼容 pyinstaller 冻结) ----------
if getattr(sys, "frozen", False):
    BASE = os.path.dirname(sys.executable)
else:
    BASE = os.path.dirname(os.path.abspath(__file__))

def _first(paths):
    for p in paths:
        if p and os.path.exists(p):
            return p
    return paths[0]

DLL = os.environ.get("PAWNIO_DLL", r"C:\Program Files\PawnIO\PawnIOLib.dll")
# RyzenSMU.bin = Newko 同款模块 (支持 ioctl_send_smu_command 高层 API)
RYZEN_SMU = _first([os.path.join(BASE, "RyzenSMU.bin"),
                    os.path.join(BASE, "_internal", "RyzenSMU.bin"),
                    r"C:\SOFT\YeMan\PowerControl\pawnio\RyzenSMU.bin"])
# Intel PawnIO module (UXTU Intel backend 同款). `IntelMSR.bin` 提供 ioctl_read_msr/ioctl_write_msr；
# `IntelMCHBAR.bin` 若后续带入可启用 MMIO 读写。当前先移除 KX，优先验证稳定的 MSR 0x610 路径。
INTEL_MSR_BIN = _first([os.path.join(BASE, "IntelMSR.bin"),
                        os.path.join(BASE, "_internal", "IntelMSR.bin"),
                        r"C:\SOFT\YeMan\PowerControl\pawnio\IntelMSR.bin"])
INTEL_MCHBAR_BIN = _first([os.path.join(BASE, "IntelMCHBAR.bin"),
                           os.path.join(BASE, "_internal", "IntelMCHBAR.bin"),
                           r"C:\SOFT\YeMan\PowerControl\pawnio\IntelMCHBAR.bin"])
SETUP = _first([os.path.join(BASE, "PawnIO_setup.exe"),
                os.path.join(BASE, "_internal", "PawnIO_setup.exe"),
                r"C:\SOFT\YeMan\PowerControl\pawnio\PawnIO_setup.exe"])

# ---------- AMD: 完全采用 UXTU / ryzenadj 的 MP1 邮箱直写逻辑 (per-family) ----------
# 之前的 ioctl_send_smu_command([20/21/22]) 在 Strix Halo 上返回 OK 但是空操作(no-op),
# 因为 Strix Halo 的 STAPM 限制只能走 MP1 邮箱命令(0x14/0x15/0x16)写入,
# 与 UXTU SendMp1 / ryzenadj set_stapm_limit 完全一致。
# 参考: UXTU RyzenSmu.cs Socket_FT6_FP7_FP8 (stapm=0x14 fast=0x15 slow=0x16,
#       MP1=0x3b10928/0x3b10978/0x3b10998); ryzenadj api.c FAM_STRIXHALO
#       set_stapm_limit -> smu_service_req(mp1, 0x14, mW)。
SMU_SET_STAPM_LIMIT = 20   # Newko 高层 API (APU 旧路径, 仅作兜底)
SMU_SET_FAST_LIMIT  = 21
SMU_SET_SLOW_LIMIT  = 22
AMD_DEFAULT_MW = 170000

# 各家族配置同时声明 feature + transport + 是否允许 legacy fallback；未知路径默认拒绝。
# 字段: name(显示名) / msg,rsp,arg(MP1 邮箱) / stapm,fast,slow(TDP 命令) /
#       coall,coper(CO 命令) / co_enc(CO 参数编码: u32=32位补码 / u20=20位补码) /
#       co_supported(是否支持 CO) / pm_readback(是否支持 PM 表实测回读)
# 关键事实(查证 ryzenadj lib/api.c + lib/cpuid.c):
#   - Raphael 桌面(7950X)与 DragonRange(7945HX) 同 CPUID 19h/61h; Granite Ridge(9950X)与
#     FireRange(9955HX) 同 CPUID 1Ah/44h → 必须用型号名区分, 纯 CPUID 会误判(历史回归教训)
#   - Dragon/Fire Range 的 TDP 命令与桌面相同(0x4F/0x3E/0x5F), CO 走 PSMU(0x7/0x6, 未实现通道)
# BEGIN GENERATED UXTU CAPABILITY DATA
# Source: capabilities/uxtu-tdp-policy.json; semantic SHA256 fb581e1f436976978f7f93ad62d4655b9d4e726c448ea0d65cbe8f4559e06d08
UXTU_CAPABILITY_LIBRARY_ID = "ymcc.uxtu.tdp"
UXTU_CAPABILITY_LIBRARY_VERSION = "26.3.2"
UXTU_CAPABILITY_POLICY_SHA256 = "fb581e1f436976978f7f93ad62d4655b9d4e726c448ea0d65cbe8f4559e06d08"
YMCC_TDP_COMPATIBILITY = {
    "revision": 1,
    "amdStrixHalo": {
    "id": "ymcc-strix-halo-pm-388-r1",
    "ownership": "YMCC extension on existing unified capability bus; fixed UXTU 26.3.2 remains the write recipe source",
    "cpu": {
    "family": 26,
    "models": [112],
},
    "familyRecipe": "FAM_APU_FT6_NEW",
    "familyTag": "apu_ft6_new",
    "writeRoute": "reuse-existing-395-StrixHalo-recipe",
    "readback": {
    "tableVersions": [6553868, 6554124],
    "tableBytes": 3664,
    "unit": "w",
    "offsets": {
    "stapm": 0,
    "fast": 8,
    "slow": 16,
},
    "toleranceW": 0.05,
    "minimumLimitW": 0,
    "maximumPlausibleLimitW": 1000,
    "mode": "explicit-static-request-only",
    "unknownTable": "retain-write-receipt-and-unknown-readback",
    "mismatch": "report-not-reflected-without-write-replay",
},
    "sources": [{
    "path": "capabilities/upstream/ymcc-strix-halo-pm/ryzenadj-api.c",
    "url": "https://raw.githubusercontent.com/FlyGoat/RyzenAdj/5775fc3e6dbb25c7030ee2d100a1bdd6e8bf2d0a/lib/api.c",
    "bytes": 59609,
    "sha256": "0dafa84f39caa06309c713e0011a436dfbe187dc67d49866a954fb7fa0443860",
}, {
    "path": "capabilities/upstream/ymcc-strix-halo-pm/ryzen_smu.c",
    "url": "https://raw.githubusercontent.com/amkillam/ryzen_smu/e39db04cd0056e00b9cd47e7140e4137eaa47464/smu.c",
    "bytes": 36239,
    "sha256": "181d69adb7893a90d57836e817c72dac1dd97e08eb122f4504b70495993aee8e",
}, {
    "path": "capabilities/upstream/ymcc-strix-halo-pm/RyzenSMU.p",
    "url": "https://raw.githubusercontent.com/namazso/PawnIO.Modules/24425a5299e84410751da882c121f322fb030b82/RyzenSMU.p",
    "bytes": 27722,
    "sha256": "1aed03fe369afc49cf154a83bde104920a34bc37872c68190d686b99f34de7b5",
}],
    "hardwareAcceptanceFromDeclaration": False,
    "scopeEvidence": "0x64010C was hardware-tested on ONEXPLAYER X2Mini PRO AI MAX+ 388; 0x64020C on Strix Halo 395. GPD WIN5 actual table version and effect remain unverified.",
    "upstreamReplacement": "Remove extension only after a later pinned UXTU supplies equivalent CPU/table/ABI declarations and existing consumers pass; do not auto-switch based on version label.",
},
}
CCD_POLICY = {
    "operation": "process_affinity",
    "effectScope": "global_process_affinity_by_l3_domain",
    "mechanism": "SetProcessAffinityMask",
    "topologySource": "windows_relation_cache_l3",
    "minimumDomains": 2,
    "physicalCcdPowerOff": False,
    "activation": True,
    "semantics": "OS process affinity grouped by Windows L3 cache domains; not a firmware or physical CCD power-off.",
}
UV_POLICY = {
    "operation": "static_offset",
    "activation": True,
    "amd": {
    "unit": "co_step",
    "minimum": -60,
    "maximum": 0,
    "step": 1,
    "scope": "all_core",
    "readback": False,
    "encodingSource": "familyRecipes.co_enc",
    "semantics": "Signed all-core Curve Optimizer steps; no verified current-value readback.",
    "encodingProducer": {
    "nonHsmp": "u20",
    "hsmp": "u16",
    "source": "Services/PresetCommandBuilder.cs",
    "staticAllCoreSource": "Services/PresetCommandBuilder.cs",
    "translatorSource": "Scripts/RyzenAdj_To_UXTU.cs",
    "scope": "YMCC static all-core CPU offset only",
},
    "candidateSelection": {
    "recipeField": "co_commands",
    "primaryFields": ["co_transport", "coall"],
    "order": "existing-primary-then-upstream",
    "retryOnly": {
    "origin": "firmware_response",
    "mailboxStatuses": [254, 255],
},
    "stopOnSuccess": True,
    "retryOnTransportFailure": False,
    "retryOnUnknownResult": False,
    "eachCandidateAtMostOnce": True,
    "originalArgumentsPerAttempt": True,
    "hardwareAcceptanceFromDeclaration": False,
},
},
    "intel": {
    "unit": "mv",
    "minimum": -150,
    "maximum": 0,
    "step": 1,
    "scope": "fivr_plane",
    "planes": ["core", "cache"],
    "readback": True,
    "encoding": "msr_0x150_offset_bits_31_21_signed11_scale1.024",
    "command": "set_vf_direct",
    "semantics": "Signed FIVR offset per verified plane; direct write has no mailbox readback.",
    "protocol": {
    "msr": 336,
    "planeDomains": {
    "core": 0,
    "cache": 2,
},
    "setCommand": 17,
    "offsetScale": 1.024,
    "offsetBits": 11,
    "offsetShift": 21,
    "settleMs": 100,
},
},
    "requestDomainSemantics": "YMCC bounded signed user request domain, not a manufacturer silicon safety limit or automatic tuning range.",
}
AMD_CPU_IDENTITIES = [{
    "family": 23,
    "models": [1],
    "upstreamFamily": "SummitRidge",
    "recipe": "FAM_DESKTOP_AM4_V1",
}, {
    "family": 23,
    "models": [8],
    "upstreamFamily": "PinnacleRidge",
    "recipe": "FAM_DESKTOP_AM4_V1",
}, {
    "family": 23,
    "models": [17, 18],
    "upstreamFamily": "RavenRidge",
    "recipe": "FAM_APU_FT5_FP5",
}, {
    "family": 23,
    "models": [24],
    "upstreamFamily": "Picasso",
    "recipe": "FAM_APU_FT5_FP5",
}, {
    "family": 23,
    "models": [32],
    "upstreamFamily": "Pollock",
    "recipe": "FAM_APU_FT5_FP5",
    "nameContainsAny": ["15e", "15Ce", "20e"],
}, {
    "family": 23,
    "models": [32],
    "upstreamFamily": "Dali",
    "recipe": "FAM_APU_FT5_FP5",
}, {
    "family": 23,
    "models": [80],
    "upstreamFamily": "FireFlight",
    "recipe": "FAM_APU_FT5_FP5",
}, {
    "family": 23,
    "models": [96],
    "upstreamFamily": "Renoir",
    "recipe": "FAM_APU_FP6",
}, {
    "family": 23,
    "models": [104],
    "upstreamFamily": "Lucienne",
    "recipe": "FAM_APU_FP6",
}, {
    "family": 23,
    "models": [113],
    "upstreamFamily": "Matisse",
    "recipe": "FAM_DESKTOP_AM4_V2",
}, {
    "family": 23,
    "models": [144, 145],
    "upstreamFamily": "VanGogh",
    "recipe": "FAM_APU_VANGOGH",
}, {
    "family": 23,
    "models": [160],
    "upstreamFamily": "Mendocino",
    "recipe": "FAM_APU_FT6_OLD",
}, {
    "family": 25,
    "models": [33],
    "upstreamFamily": "Vermeer",
    "recipe": "FAM_DESKTOP_AM4_V2",
}, {
    "family": 25,
    "models": [63, 68],
    "upstreamFamily": "Rembrandt",
    "recipe": "FAM_APU_FT6_OLD",
}, {
    "family": 25,
    "models": [80],
    "upstreamFamily": "Cezanne_Barcelo",
    "recipe": "FAM_APU_FP6",
}, {
    "family": 25,
    "models": [97],
    "upstreamFamily": "DragonRange",
    "recipe": "FAM_DRAGON_FIRE",
    "nameContainsAny": ["HX"],
}, {
    "family": 25,
    "models": [97],
    "upstreamFamily": "Raphael",
    "recipe": "FAM_DESKTOP_AM5",
}, {
    "family": 25,
    "models": [116],
    "upstreamFamily": "PhoenixPoint",
    "recipe": "FAM_APU_FT6_OLD",
}, {
    "family": 25,
    "models": [120],
    "upstreamFamily": "PhoenixPoint2",
    "recipe": "FAM_APU_FT6_OLD",
}, {
    "family": 25,
    "models": [117],
    "upstreamFamily": "HawkPoint",
    "recipe": "FAM_APU_FT6_OLD",
}, {
    "family": 25,
    "models": [124],
    "upstreamFamily": "HawkPoint2",
    "recipe": "FAM_APU_FT6_OLD",
}, {
    "family": 26,
    "models": [68],
    "upstreamFamily": "FireRange",
    "recipe": "FAM_DRAGON_FIRE",
    "nameContainsAny": ["HX"],
}, {
    "family": 26,
    "models": [68],
    "upstreamFamily": "GraniteRidge",
    "recipe": "FAM_DESKTOP_AM5",
}, {
    "family": 26,
    "models": [96],
    "upstreamFamily": "KrackanPoint",
    "recipe": "FAM_APU_FT6_NEW_GENERIC",
}, {
    "family": 26,
    "models": [104],
    "upstreamFamily": "KrackanPoint2",
    "recipe": "FAM_APU_FT6_NEW_GENERIC",
}, {
    "family": 26,
    "models": [32, 36],
    "upstreamFamily": "StrixPoint",
    "recipe": "FAM_APU_FT6_NEW_GENERIC",
}, {
    "family": 26,
    "models": [112],
    "upstreamFamily": "StrixHalo",
    "recipe": "FAM_APU_FT6_NEW",
}, {
    "family": 26,
    "models": [128, 129, 130, 131, 132, 133, 134, 135],
    "upstreamFamily": "Medusa1",
    "recipe": "FAM_HSMP_FP10_AM5",
}, {
    "family": 26,
    "models": [136, 137, 138, 139, 140, 141, 142, 143],
    "upstreamFamily": "OlympicRidge",
    "recipe": "FAM_HSMP_FP10_AM5",
}, {
    "family": 26,
    "models": [224, 225, 226, 227],
    "upstreamFamily": "Medusa2",
    "recipe": "FAM_HSMP_FP10_AM5",
}]
INTEL_CPU_POLICY = {
    "admission": "cpu_identity_and_runtime_channel",
    "vendor": "Intel",
    "familyModelRequired": True,
    "modelNames": "diagnostics_only",
    "tdp": {
    "candidate": True,
    "mechanism": "package_rapl_msr_0x610",
    "runtimeChecks": ["msr_0x606_unit", "msr_0x610_lock", "reject_unrepresentable_encoded_limit_before_write", "original_write_receipt"],
    "rawPowerFieldMaximum": 32767,
},
    "voltage": {
    "candidate": True,
    "planes": ["core", "cache"],
    "mechanism": "fivr_msr_0x150",
    "probe": "readonly_get_mailbox_completion_checked",
    "write": "existing_set_vf_direct_no_mailbox_readback",
},
    "hardwareAcceptance": False,
    "diagnosticModelLabels": [{
    "family": 6,
    "model": 151,
    "name": "AlderLake-S",
}, {
    "family": 6,
    "model": 183,
    "name": "RaptorLake-S",
}, {
    "family": 6,
    "model": 154,
    "name": "AlderLake-P",
}, {
    "family": 6,
    "model": 186,
    "name": "RaptorLake-P",
}, {
    "family": 6,
    "model": 170,
    "name": "MeteorLake-H",
}, {
    "family": 6,
    "model": 189,
    "name": "LunarLake-H",
}, {
    "family": 6,
    "model": 198,
    "name": "ArrowLake-S",
}, {
    "family": 6,
    "model": 205,
    "name": "ArrowLake-H",
}, {
    "family": 6,
    "model": 207,
    "name": "ArrowLake-U",
}],
}
FAM_DESKTOP_AM5 = {
    "name": "Desktop-AM5",
    "tag": "desktop",
    "power_feature": "desktop_ppt",
    "tdp_mode": "stapm",
    "transport": "mp1",
    "allow_legacy_fallback": False,
    "verified_transport": True,
    "tdp_supported": True,
    "msg": 61932848,
    "rsp": 61932924,
    "arg": 61934020,
    "psmu_msg": 61932836,
    "psmu_rsp": 61932912,
    "psmu_arg": 61934144,
    "stapm": 79,
    "fast": 62,
    "slow": 95,
    "pbo_ppt_mp1": 62,
    "pbo_tdc_mp1": 60,
    "pbo_edc_mp1": 61,
    "pbo_ppt_rsmu": 86,
    "pbo_tdc_rsmu": 87,
    "pbo_edc_rsmu": 88,
    "pbo_supported": True,
    "pbo_transport_verified": True,
    "pbo_ops": (("PPT", "mp1", 62), ("PPT", "rsmu", 86), ("TDC", "mp1", 60), ("TDC", "rsmu", 87), ("EDC", "mp1", 61), ("EDC", "rsmu", 88)),
    "coall": 54,
    "coper": 53,
    "co_enc": "u20",
    "co_supported": True,
    "co_scopes": ("all_core",),
    "pm_readback": False,
    "co_transport": "mp1",
    "co_commands": [{
    "transport": "mp1",
    "command": 54,
}, {
    "transport": "rsmu",
    "command": 7,
}],
}
FAM_APU_FT6_NEW = {
    "name": "APU-FT6-New(Strix)",
    "tag": "apu_ft6_new",
    "power_feature": "stapm_ppt",
    "tdp_mode": "stapm",
    "transport": "mp1",
    "allow_legacy_fallback": False,
    "verified_transport": True,
    "tdp_supported": True,
    "msg": 61933864,
    "rsp": 61933944,
    "arg": 61933976,
    "stapm": 20,
    "fast": 21,
    "slow": 22,
    "psmu_msg": 61934112,
    "psmu_rsp": 61934208,
    "psmu_arg": 61934216,
    "mirror_transport": "rsmu",
    "mirror_stapm": 49,
    "mirror_fast": 50,
    "mirror_slow": 51,
    "coall": 76,
    "coper": 75,
    "co_enc": "u20",
    "co_supported": True,
    "co_scopes": ("all_core",),
    "pm_readback": True,
    "co_transport": "mp1",
    "co_commands": [{
    "transport": "mp1",
    "command": 76,
}, {
    "transport": "rsmu",
    "command": 93,
}],
}
FAM_APU_FT6_NEW_GENERIC = {
    "name": "APU-FT6-New(Strix/Krackan)",
    "tag": "apu_ft6_new_generic",
    "power_feature": "stapm_ppt",
    "tdp_mode": "stapm",
    "transport": "mp1",
    "allow_legacy_fallback": False,
    "verified_transport": True,
    "tdp_supported": True,
    "msg": 61933864,
    "rsp": 61933944,
    "arg": 61933976,
    "stapm": 20,
    "fast": 21,
    "slow": 22,
    "psmu_msg": 61934112,
    "psmu_rsp": 61934208,
    "psmu_arg": 61934216,
    "mirror_transport": "rsmu",
    "mirror_stapm": 49,
    "mirror_fast": 50,
    "mirror_slow": 51,
    "coall": 76,
    "coper": 75,
    "co_enc": "u20",
    "co_supported": True,
    "co_scopes": ("all_core",),
    "pm_readback": False,
    "co_transport": "mp1",
    "co_commands": [{
    "transport": "mp1",
    "command": 76,
}, {
    "transport": "rsmu",
    "command": 93,
}],
}
FAM_APU_FT6_OLD = {
    "name": "APU-FT6-Old(Phoenix/Rembrandt)",
    "tag": "apu_ft6_old",
    "power_feature": "stapm_ppt",
    "tdp_mode": "stapm",
    "transport": "mp1",
    "allow_legacy_fallback": False,
    "verified_transport": True,
    "tdp_supported": True,
    "msg": 61932840,
    "rsp": 61932920,
    "arg": 61933976,
    "psmu_msg": 61934112,
    "psmu_rsp": 61934208,
    "psmu_arg": 61934216,
    "stapm": 20,
    "fast": 21,
    "slow": 22,
    "mirror_transport": "rsmu",
    "mirror_stapm": 49,
    "mirror_fast": 50,
    "mirror_slow": 51,
    "coall": 76,
    "coper": 75,
    "co_enc": "u20",
    "co_supported": True,
    "co_scopes": ("all_core",),
    "pm_readback": True,
    "co_transport": "mp1",
    "co_commands": [{
    "transport": "mp1",
    "command": 76,
}, {
    "transport": "rsmu",
    "command": 93,
}],
}
FAM_APU_FP6 = {
    "name": "APU-FP6(Renoir/Cezanne)",
    "tag": "apu_fp6",
    "power_feature": "stapm_ppt",
    "tdp_mode": "stapm",
    "transport": "mp1",
    "allow_legacy_fallback": False,
    "verified_transport": True,
    "tdp_supported": True,
    "msg": 61932840,
    "rsp": 61932900,
    "arg": 61933976,
    "psmu_msg": 61934112,
    "psmu_rsp": 61934208,
    "psmu_arg": 61934216,
    "stapm": 20,
    "fast": 21,
    "slow": 22,
    "mirror_transport": "rsmu",
    "mirror_stapm": 49,
    "mirror_fast": None,
    "mirror_slow": None,
    "coall": 85,
    "coper": 84,
    "co_enc": "u20",
    "co_supported": True,
    "co_scopes": ("all_core",),
    "pm_readback": True,
    "co_transport": "mp1",
    "co_commands": [{
    "transport": "mp1",
    "command": 85,
}],
}
FAM_APU_FT5_FP5 = {
    "name": "APU-FT5/FP5(Raven/Picasso/Dali)",
    "tag": "apu_ft5_fp5",
    "power_feature": "stapm_ppt",
    "tdp_mode": "stapm",
    "transport": "mp1",
    "allow_legacy_fallback": False,
    "verified_transport": True,
    "tdp_supported": True,
    "msg": 61932840,
    "rsp": 61932900,
    "arg": 61933976,
    "psmu_msg": 61934112,
    "psmu_rsp": 61934208,
    "psmu_arg": 61934216,
    "stapm": 26,
    "fast": 27,
    "slow": 28,
    "mirror_transport": "rsmu",
    "mirror_stapm": 46,
    "mirror_fast": None,
    "mirror_slow": None,
    "coall": 89,
    "coper": None,
    "co_enc": "u20",
    "co_supported": True,
    "co_scopes": ("all_core",),
    "pm_readback": True,
    "co_transport": "rsmu",
    "co_commands": [{
    "transport": "rsmu",
    "command": 89,
}],
}
FAM_APU_VANGOGH = {
    "name": "APU-FF3(VanGogh)",
    "tag": "apu_ff3",
    "power_feature": "stapm_ppt",
    "tdp_mode": "stapm",
    "transport": "mp1",
    "allow_legacy_fallback": False,
    "verified_transport": True,
    "tdp_supported": True,
    "msg": 61932840,
    "rsp": 61932920,
    "arg": 61933976,
    "psmu_msg": 61934112,
    "psmu_rsp": 61934208,
    "psmu_arg": 61934216,
    "stapm": 20,
    "fast": 21,
    "slow": 22,
    "mirror_transport": "rsmu",
    "mirror_stapm": 49,
    "mirror_fast": None,
    "mirror_slow": None,
    "coall": 76,
    "coper": 75,
    "co_enc": "u20",
    "co_supported": True,
    "co_scopes": ("all_core",),
    "pm_readback": True,
    "co_transport": "mp1",
    "co_commands": [{
    "transport": "mp1",
    "command": 76,
}],
}
FAM_DESKTOP_AM4_V1 = {
    "name": "Desktop-AM4-V1(Summit/Pinnacle)",
    "tag": "desktop_am4_v1",
    "power_feature": "desktop_ppt",
    "tdp_mode": "ppt",
    "transport": "mp1",
    "allow_legacy_fallback": False,
    "verified_transport": True,
    "tdp_supported": True,
    "msg": 61932840,
    "rsp": 61932900,
    "arg": 61932952,
    "psmu_msg": 61932828,
    "psmu_rsp": 61932904,
    "psmu_arg": 61932944,
    "pbo_supported": True,
    "pbo_transport_verified": True,
    "pbo_ops": (("PPT", "mp1", 49), ("PPT", "rsmu", 100), ("TDC", "rsmu", 101), ("EDC", "rsmu", 102)),
    "stapm": None,
    "fast": None,
    "slow": None,
    "coall": None,
    "coper": None,
    "co_enc": "u32",
    "co_supported": False,
    "co_scopes": (),
    "pm_readback": False,
    "co_commands": [],
}
FAM_DESKTOP_AM4_V2 = {
    "name": "Desktop-AM4-V2(Matisse/Vermeer)",
    "tag": "desktop_am4_v2",
    "power_feature": "desktop_ppt",
    "tdp_mode": "ppt",
    "transport": "mp1",
    "allow_legacy_fallback": False,
    "verified_transport": True,
    "tdp_supported": True,
    "msg": 61932848,
    "rsp": 61932924,
    "arg": 61934020,
    "psmu_msg": 61932836,
    "psmu_rsp": 61932912,
    "psmu_arg": 61934144,
    "pbo_supported": True,
    "pbo_transport_verified": True,
    "pbo_ops": (("PPT", "mp1", 61), ("PPT", "rsmu", 83), ("TDC", "mp1", 59), ("TDC", "rsmu", 84), ("EDC", "mp1", 60), ("EDC", "rsmu", 85)),
    "stapm": None,
    "fast": None,
    "slow": None,
    "coall": 54,
    "coper": 53,
    "co_enc": "u20",
    "co_supported": True,
    "co_scopes": ("all_core",),
    "pm_readback": False,
    "co_transport": "mp1",
    "co_commands": [{
    "transport": "mp1",
    "command": 54,
}, {
    "transport": "rsmu",
    "command": 11,
}],
}
FAM_DRAGON_FIRE = {
    "name": "Dragon/Fire-Range(HX)",
    "tag": "hx",
    "power_feature": "desktop_ppt",
    "tdp_mode": "stapm",
    "transport": "mp1",
    "allow_legacy_fallback": False,
    "verified_transport": True,
    "tdp_supported": True,
    "msg": 61932848,
    "rsp": 61932924,
    "arg": 61934020,
    "psmu_msg": 61932836,
    "psmu_rsp": 61932912,
    "psmu_arg": 61934144,
    "stapm": 79,
    "fast": 62,
    "slow": 95,
    "pbo_ppt_mp1": 62,
    "pbo_tdc_mp1": 60,
    "pbo_edc_mp1": 61,
    "pbo_ppt_rsmu": 86,
    "pbo_tdc_rsmu": 87,
    "pbo_edc_rsmu": 88,
    "pbo_supported": True,
    "pbo_transport_verified": True,
    "pbo_ops": (("PPT", "mp1", 62), ("PPT", "rsmu", 86), ("TDC", "mp1", 60), ("TDC", "rsmu", 87), ("EDC", "mp1", 61), ("EDC", "rsmu", 88)),
    "coall": 7,
    "coper": 53,
    "co_enc": "u20",
    "co_supported": True,
    "co_scopes": ("all_core",),
    "pm_readback": False,
    "co_transport": "rsmu",
    "co_commands": [{
    "transport": "rsmu",
    "command": 7,
}],
}
FAM_ZEN2_DESKTOP = {
    "name": "Desktop-17h(Zen~Zen2)",
    "tag": "zen2_desktop",
    "power_feature": "pbo_ppt_tdc_edc",
    "transport": "unsupported",
    "allow_legacy_fallback": False,
    "verified_transport": False,
    "tdp_supported": False,
    "msg": None,
    "rsp": None,
    "arg": None,
    "stapm": None,
    "fast": None,
    "slow": None,
    "coall": None,
    "coper": None,
    "co_enc": "u32",
    "co_supported": False,
    "co_scopes": (),
    "pm_readback": False,
    "co_commands": [],
}
FAM_NO_CO = {
    "name": "APU-NoCO(Raven/Dali)",
    "tag": "no_co",
    "power_feature": "unsupported",
    "transport": "unsupported",
    "allow_legacy_fallback": False,
    "verified_transport": False,
    "tdp_supported": False,
    "msg": None,
    "rsp": None,
    "arg": None,
    "stapm": None,
    "fast": None,
    "slow": None,
    "co_supported": False,
    "co_scopes": (),
    "pm_readback": False,
    "co_commands": [],
}
FAM_UNKNOWN = {
    "name": "Unknown",
    "tag": "unknown",
    "power_feature": "unknown",
    "transport": "unsupported",
    "allow_legacy_fallback": False,
    "verified_transport": False,
    "tdp_supported": False,
    "msg": None,
    "rsp": None,
    "arg": None,
    "stapm": None,
    "fast": None,
    "slow": None,
    "coall": None,
    "coper": None,
    "co_enc": "u20",
    "co_supported": False,
    "co_scopes": (),
    "pm_readback": False,
    "co_commands": [],
}
FAM_HSMP_FP10_AM5 = {
    "name": "FP10-AM5(Medusa/OlympicRidge)",
    "tag": "hsmp_fp10_am5",
    "power_feature": "stapm_ppt",
    "tdp_mode": "stapm",
    "transport": "hsmp",
    "allow_legacy_fallback": False,
    "verified_transport": True,
    "tdp_supported": True,
    "hsmp_msg": 61934220,
    "hsmp_rsp": 61934224,
    "hsmp_arg": 61934228,
    "stapm": 21,
    "fast": 9,
    "slow": 22,
    "coall": 8,
    "coper": 7,
    "co_enc": "u16",
    "co_transport": "hsmp",
    "co_supported": True,
    "co_scopes": ("all_core",),
    "pbo_supported": False,
    "pbo_transport_verified": False,
    "capabilityEvidence": "Fixed UXTU26.3.2 Socket_FP10_AM5 and ConvertHsmpPsmMargin; source verified, actual runtime readiness requires module/channel, no hardware acceptance inferred",
    "co_commands": [{
    "transport": "hsmp",
    "command": 8,
}],
}
FAM_APU = FAM_APU_FT6_NEW
FAM_APU_GENERIC = FAM_APU_FT6_NEW_GENERIC
FAM_APU_OLD = FAM_APU_FP6
_AMD_FAMILIES = [FAM_DESKTOP_AM5, FAM_DESKTOP_AM4_V1, FAM_DESKTOP_AM4_V2, FAM_APU_FT6_NEW, FAM_APU_FT6_NEW_GENERIC, FAM_APU_FT6_OLD, FAM_APU_FP6, FAM_APU_FT5_FP5, FAM_APU_VANGOGH, FAM_DRAGON_FIRE, FAM_ZEN2_DESKTOP, FAM_NO_CO, FAM_HSMP_FP10_AM5, FAM_UNKNOWN]
# END GENERATED UXTU CAPABILITY DATA


def _read_cpu_info():
    """读注册表 ProcessorNameString + Identifier('AMD64 Family 26 Model 68 Stepping 0')。"""
    name, ident = "", ""
    try:
        k = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE,
                           r"HARDWARE\DESCRIPTION\System\CentralProcessor\0")
        try:
            name, _ = winreg.QueryValueEx(k, "ProcessorNameString")
        except Exception:
            pass
        try:
            ident, _ = winreg.QueryValueEx(k, "Identifier")
        except Exception:
            pass
        winreg.CloseKey(k)
    except Exception:
        pass
    return (name or "").strip(), (ident or "").strip()


def _parse_identifier(ident):
    """'AMD64 Family 26 Model 68 Stepping 0' -> (0x1A, 0x44); 失败返回 None。"""
    m = re.search(r"Family\s+(\d+)\s+Model\s+(\d+)", ident, re.I)
    if not m:
        return None
    try:
        return int(m.group(1)), int(m.group(2))
    except Exception:
        return None


def _has_battery_device():
    """Return the Windows hardware-class signal for shared AMD CPUIDs."""
    if os.name != "nt":
        return False
    try:
        class SYSTEM_POWER_STATUS(ctypes.Structure):
            _fields_ = [
                ("ACLineStatus", ctypes.c_ubyte),
                ("BatteryFlag", ctypes.c_ubyte),
                ("BatteryLifePercent", ctypes.c_ubyte),
                ("Reserved", ctypes.c_ubyte),
                ("BatteryLifeTime", ctypes.c_uint32),
                ("BatteryFullLifeTime", ctypes.c_uint32),
            ]
        status = SYSTEM_POWER_STATUS()
        if not ctypes.windll.kernel32.GetSystemPowerStatus(ctypes.byref(status)):
            return False
        return status.BatteryFlag != 128 and status.BatteryLifePercent != 255
    except Exception:
        return False


def detect_amd_family():
    """Resolve fixed UXTU CPU rules only; no battery/DMI/model registration gate."""
    name, identifier = _read_cpu_info()
    fm = _parse_identifier(identifier)
    if not fm:
        return FAM_UNKNOWN
    for identity in AMD_CPU_IDENTITIES:
        if fm[0] != identity["family"] or fm[1] not in identity["models"]:
            continue
        names = identity.get("nameContainsAny", ())
        if names and not any(token in name for token in names):
            continue
        return globals()[identity["recipe"]]
    # Retain explicit unsupported Threadripper diagnostics; no guessed writes.
    if fm[0] == 0x17 and "THREADRIPPER" in name.upper():
        return FAM_ZEN2_DESKTOP
    return FAM_UNKNOWN


def resolve_amd_tdp_config(p=None):
    """Resolve only an explicit UXTU family mapping (plus validated local exceptions).

    Several AMD families share readable response registers while using different
    commands. A non-zero mailbox response therefore cannot identify a protocol.
    Unknown models remain fail-closed until UXTU or a validated mapping names them.
    """
    cfg = detect_amd_family()
    if cfg is FAM_UNKNOWN:
        log("  [family] Unknown AMD -> 共享 mailbox 无法只读区分协议, 拒绝猜测写入")
    return cfg

# ---------- Intel: PawnIO 常驻后端 ----------
MCHBAR_CANDIDATES = ["0xfedc0000", "0xfed10000"]  # 兼容旧探测记录；新后端优先用 IntelMCHBAR.bin
INTEL_MAX_W = 300
MSR_RAPL_POWER_UNIT = 0x606  # RAPL 功率单位 (bits[3:0] exponent)
MSR_PKG_POWER_LIMIT = 0x610  # PL1/PL2 功率限制
MSR_PKG_POWER_LOCK  = 1 << 63  # bit63: 锁定位, 置位后无法写入 (直至 reset)
MSR_CORE_RATIO = 0x1AD
INTEL_MSR_READ = "ioctl_read_msr"
INTEL_MSR_WRITE = "ioctl_write_msr"
INTEL_MCHBAR_GET = "ioctl_get_mchbar_addr"
INTEL_MCHBAR_READ_DWORD = "ioctl_read_dword"
# Intel MSR 互斥体名称 (与 UXTU 26.2.0 IntelPawnIO.cs 一致: Global\Access_MSR)
INTEL_MSR_MUTEX = "Global\\Access_MSR"

# 门忙 HRESULT (Newko cI: 0x8007054F / 2147943759)
# 递增退避重试: 10/25/50/100/200ms, 最多 5 次 (并发抢门实测 1/12 会触发, 单次 25ms 不够)
GATE_BUSY_HR = 0x8007054F
GATE_RETRY_DELAYS = (0.010, 0.025, 0.050, 0.100, 0.200)
GATE_RETRY_DELAY = GATE_RETRY_DELAYS[1]  # 兼容旧引用 (25ms)

# 跨进程命名互斥体: 多个 YeManTdpCtl 进程/UXTU/HWiNFO 并发调 SMU 时排队串行,
# 直接消除"并发抢门"导致的 0x8007054F / RyzenSMU 加载竞争。
# 互斥体名称与 UXTU 26.2.0 保持一致 (Global\Access_PCI), 确保跨工具互斥。
SMU_GATE_MUTEX = "Global\\Access_PCI"


class _SmuGate:
    """上下文管理器: 获取命名互斥体。
    - WAIT_OBJECT_0 / WAIT_ABANDONED → 成功持有, 允许硬件操作
    - WAIT_TIMEOUT / 其他错误 → 拒绝硬件操作 (不再无锁降级)
    - __exit__ 只在成功持有时调用 ReleaseMutex
    """

    def __init__(self, timeout_ms=10000):
        self._k32 = _kernel32_handles()
        self._h = self._k32.CreateMutexW(None, False, SMU_GATE_MUTEX)
        self._held = False
        self._closed = False
        if self._h:
            r = self._k32.WaitForSingleObject(self._h, timeout_ms)
            if r in (0, 128):  # WAIT_OBJECT_0 / WAIT_ABANDONED_0
                self._held = True
            elif r == 0x00000102:  # WAIT_TIMEOUT
                log("  [gate] SMU 互斥等待超时, 拒绝无锁硬件访问")
                self.close()
            else:
                log("  [gate] SMU 互斥等待失败 result=0x%X, 拒绝硬件访问" % r)
                self.close()

    @property
    def acquired(self):
        return self._held

    def close(self):
        if self._closed:
            return
        self._closed = True
        try:
            if self._h:
                if self._held:
                    self._k32.ReleaseMutex(self._h)
                    self._held = False
                self._k32.CloseHandle(self._h)
        except Exception:
            pass
        self._h = None

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

CREATE_NO_WINDOW = 0x08000000

LOG_FILE = os.path.join(
    os.environ.get("TEMP", os.environ.get("TMP", r"C:\Windows\Temp")),
    "yeman_pawnio_install.log",
)

# One file write/stdout flush per daemon operation; no idle flush timer.
_DAEMON_LOG_BATCH = None

def _write_log_lines(lines):
    text = "\n".join(lines) + "\n"
    try:
        with open(LOG_FILE, "a", encoding="utf-8", errors="ignore") as f:
            f.write(text)
    except Exception:
        pass
    try:
        print(text, end="", flush=True)
    except Exception:
        pass

def log(*msg):
    line = f"{time.strftime('%Y-%m-%d %H:%M:%S')} " + " ".join(str(m) for m in msg)
    if _DAEMON_LOG_BATCH is not None:
        _DAEMON_LOG_BATCH.append(line)
    else:
        _write_log_lines([line])

def _run_logged(cmd, timeout=120, shell=False):
    log(f"RUN: {' '.join(str(c) for c in cmd)}")
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, errors="ignore",
                           timeout=timeout, shell=shell, creationflags=CREATE_NO_WINDOW)
        log(f"RC: {r.returncode}")
        if r.stdout:
            for l in r.stdout.splitlines():
                log(f"OUT: {l}")
        if r.stderr:
            for l in r.stderr.splitlines():
                log(f"ERR: {l}")
        return r
    except Exception as e:
        log(f"EXCEPTION: {e}")
        return None

# ---------- CPU 厂商识别 (Newko: ProcessorNameString 按 Intel/AMD 判定) ----------
def detect_vendor():
    # 手动覆盖文件优先 (与 HTA 约定一致)
    if os.path.exists(r"C:\SOFT\YeMan\PowerControl\AMD.txt"):   return "amd"
    if os.path.exists(r"C:\SOFT\YeMan\PowerControl\intel.txt"): return "intel"
    try:
        k = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE,
                           r"HARDWARE\DESCRIPTION\System\CentralProcessor\0")
        try:
            name, _ = winreg.QueryValueEx(k, "ProcessorNameString")
        except Exception:
            name = ""
        try:
            vid, _ = winreg.QueryValueEx(k, "VendorIdentifier")
        except Exception:
            vid = ""
        winreg.CloseKey(k)
        blob = f"{name} {vid}"
        if "Intel" in blob: return "intel"
        if "AMD" in blob:   return "amd"
    except Exception:
        pass
    return "unknown"

# ---------- PawnIO 封装 ----------
class Pawn:
    def __init__(self, dll):
        self.lib = ctypes.WinDLL(dll)
        L = self.lib
        L.pawnio_open.argtypes = [ctypes.POINTER(ctypes.c_void_p)]; L.pawnio_open.restype = ctypes.c_long
        L.pawnio_load.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t]; L.pawnio_load.restype = ctypes.c_long
        L.pawnio_execute.argtypes = [ctypes.c_void_p, ctypes.c_char_p,
                                     ctypes.POINTER(ctypes.c_uint64), ctypes.c_size_t,
                                     ctypes.POINTER(ctypes.c_uint64), ctypes.c_size_t,
                                     ctypes.POINTER(ctypes.c_size_t)]; L.pawnio_execute.restype = ctypes.c_long
        L.pawnio_close.argtypes = [ctypes.c_void_p]; L.pawnio_close.restype = ctypes.c_long
        self.h = ctypes.c_void_p()

    def open(self):
        return self.lib.pawnio_open(ctypes.byref(self.h))

    def load(self, binpath):
        blob = open(binpath, "rb").read()
        buf = (ctypes.c_ubyte * len(blob)).from_buffer_copy(blob)
        return self.lib.pawnio_load(self.h, buf, len(blob))

    def execute(self, name, inp_list, out_count):
        n = len(inp_list)
        inp = (ctypes.c_uint64 * (n if n else 1))(*inp_list)
        out = (ctypes.c_uint64 * (out_count if out_count else 1))()
        ret = ctypes.c_size_t(0)
        hr = self.lib.pawnio_execute(self.h, name.encode("ascii"),
                                     inp, n, out, out_count, ctypes.byref(ret))
        # PawnIO 返回实际输出项数；不能把未写入的 ctypes 零初始化缓冲区当成有效零值。
        actual = min(int(ret.value), int(out_count)) if out_count else 0
        return hr, list(out[:actual])

    def close(self):
        try: self.lib.pawnio_close(self.h)
        except Exception: pass

# ==========================================================================
# AMD: Newko 原生路径 — ioctl_send_smu_command (高层 API, 内核侧完成邮箱交互)
# ==========================================================================
def _smu_exec(p, name, args, out_count):
    """Newko O2 同款: 执行失败且 HRESULT=0x8007054F(门忙) -> 按 10/25/50/100/200ms 递增退避重试。"""
    hr, out = p.execute(name, args, out_count)
    for delay in GATE_RETRY_DELAYS:
        if (hr & 0xFFFFFFFF) != GATE_BUSY_HR:
            break
        log("  [gate] 硬件门忙(0x8007054F), %dms 后重试" % int(delay * 1000))
        time.sleep(delay)
        hr, out = p.execute(name, args, out_count)
    return hr, out

def smu_send(p, cmd, value_mw=0):
    """Newko Zh 同款: 参数 [cmd, value, 0...] 补齐 7 项, out_count=6。"""
    args = [cmd, value_mw]
    while len(args) < 7:
        args.append(0)
    return _smu_exec(p, "ioctl_send_smu_command", args, 6)

def _amd_open():
    """打开 PawnIO 并加载 Newko 同款 RyzenSMU.bin, 返回 (Pawn, rc)。rc: 0/3/4。"""
    p = Pawn(DLL)
    rc = p.open()
    if rc != 0:
        log("FATAL: pawnio_open 0x%08X" % (rc & 0xFFFFFFFF)); p.close(); return None, 3
    if p.load(RYZEN_SMU) != 0:
        log("FATAL: 加载 RyzenSMU.bin 失败:", RYZEN_SMU); p.close(); return None, 4
    return p, 0

# --- MP1 邮箱直写 (仅桌面端回退路径; 与 v1 相同, 用户态轮询响应寄存器) ---
def _smu_rd(p, reg):
    """读取 SMU 寄存器；任何非零 HRESULT 都必须失败，不能消费未定义输出。"""
    hr, out = p.execute("ioctl_read_smu_register", [reg], 1)
    for delay in GATE_RETRY_DELAYS:
        if (hr & 0xFFFFFFFF) != GATE_BUSY_HR:
            break
        log("  [gate] 读寄存器门忙(0x%X), %dms 后重试" % (reg, int(delay * 1000)))
        time.sleep(delay)
        hr, out = p.execute("ioctl_read_smu_register", [reg], 1)
    if (hr & 0xFFFFFFFF) != 0 or not out:
        log("  [SMU] 读寄存器失败 reg=0x%X HRESULT=0x%08X" % (reg, hr & 0xFFFFFFFF))
        return None
    return out[0]


def _smu_wr(p, reg, val):
    """写 SMU 寄存器；失败记录日志并返回 False，不抛出异常。"""
    hr, out = p.execute("ioctl_write_smu_register", [reg, val & 0xFFFFFFFF], 0)
    for delay in GATE_RETRY_DELAYS:
        if (hr & 0xFFFFFFFF) != GATE_BUSY_HR:
            break
        log("  [gate] 写寄存器门忙(0x%X), %dms 后重试" % (reg, int(delay * 1000)))
        time.sleep(delay)
        hr, out = p.execute("ioctl_write_smu_register", [reg, val & 0xFFFFFFFF], 0)
    if (hr & 0xFFFFFFFF) != 0:
        log("  [SMU] 写寄存器失败 reg=0x%X HRESULT=0x%08X" % (reg, hr & 0xFFFFFFFF))
        return False
    return True

def _resolve_mailbox_addr(cfg, transport):
    """根据 transport 解析 cfg 中的邮箱地址。
    transport: 'mp1' → msg/rsp/arg; 'psmu' → psmu_msg/psmu_rsp/psmu_arg;
               'rsmu' → rsmu_msg/rsmu_rsp/rsmu_arg。
    返回 (msg_addr, rsp_addr, arg_addr) 或 (None, None, None)。
    """
    if transport == "hsmp":
        return cfg.get("hsmp_msg"), cfg.get("hsmp_rsp"), cfg.get("hsmp_arg")
    if transport == "mp1":
        return cfg.get("msg"), cfg.get("rsp"), cfg.get("arg")
    elif transport in ("psmu", "rsmu"):
        # UXTU 高层称 RSMU，底层 Socket 配置字段称 PSMU；两者使用同一组地址。
        # 优先显式 rsmu_*，不存在时兼容 psmu_*。
        if transport == "rsmu" and cfg.get("rsmu_msg"):
            return cfg.get("rsmu_msg"), cfg.get("rsmu_rsp"), cfg.get("rsmu_arg")
        return cfg.get("psmu_msg"), cfg.get("psmu_rsp"), cfg.get("psmu_arg")
    return None, None, None


def _amd_uv_failure(diagnostics, origin, stage, helper_exit_code=6, mailbox_status=None):
    """Record only this request's failure; helper rc and firmware status are separate."""
    if diagnostics is not None:
        diagnostics["failure"] = {
            "origin": origin,
            "stage": stage,
            "helperExitCode": int(helper_exit_code),
            "mailboxStatus": mailbox_status,
        }


def _send_mailbox(p, cmd, arg0, cfg, transport="mp1", tries=300, diagnostics=None):
    """泛化 SMU 邮箱写入: 支持 MP1/PSMU/RSMU transport。
    根据 transport 选取正确的 msg/rsp/arg 地址对, 执行标准 SMU mailbox 协议。
    保留原整型状态；diagnostics 区分固件响应与本地 I/O/等待失败。
    """
    if diagnostics is not None:
        diagnostics.pop("failure", None)
    msg_addr, rsp_addr, arg_addr = _resolve_mailbox_addr(cfg, transport)
    if not msg_addr or not rsp_addr or not arg_addr:
        log("  [family] %s transport=%s 缺邮箱地址 (msg=%s rsp=%s arg=%s) → 跳过本命令"
            % (cfg.get("name", "unknown"), transport, msg_addr, rsp_addr, arg_addr))
        _amd_uv_failure(diagnostics, "capability", "mailbox_addresses")
        return 0xFE
    MP1_MSG, MP1_RSP, MP1_ARG = msg_addr, rsp_addr, arg_addr
    ready = False
    for _ in range(tries):
        rsp = _smu_rd(p, MP1_RSP)
        if rsp is None:
            _amd_uv_failure(diagnostics, "transport", "ready_read")
            return 0xFE
        if rsp != 0:
            ready = True
            break
        time.sleep(0.001)
    if not ready:
        log("  [SMU] %s mailbox ready 等待超时 rsp持续为0, 拒绝覆盖在途事务" % transport)
        _amd_uv_failure(diagnostics, "ready_wait", "mailbox_ready")
        return 0xFC
    if not _smu_wr(p, MP1_RSP, 0):
        _amd_uv_failure(diagnostics, "transport", "clear_response")
        return 0xFE
    if not _smu_wr(p, MP1_ARG, arg0 & 0xFFFFFFFF):
        _amd_uv_failure(diagnostics, "transport", "argument_write")
        return 0xFE
    for i in range(1, 6):
        if not _smu_wr(p, MP1_ARG + i * 4, 0):
            _amd_uv_failure(diagnostics, "transport", "argument_write")
            return 0xFE
    if not _smu_wr(p, MP1_MSG, cmd & 0xFFFFFFFF):
        _amd_uv_failure(diagnostics, "transport", "command_write")
        return 0xFE
    r = 0
    completed = False
    for _ in range(tries):
        r = _smu_rd(p, MP1_RSP)
        if r is None:
            _amd_uv_failure(diagnostics, "transport", "response_read")
            return 0xFE
        if r != 0:
            completed = True
            break
        time.sleep(0.001)
    if not completed:
        log("  [SMU] %s mailbox 命令响应超时 cmd=0x%X" % (transport, cmd))
        _amd_uv_failure(diagnostics, "response_wait", "mailbox_response")
        return 0xFC
    if r > 0xFF:
        log("  [SMU] %s mailbox 异常响应超出状态字节 cmd=0x%X rsp=0x%X → 拒绝" %
            (transport, cmd, r))
        _amd_uv_failure(diagnostics, "transport", "invalid_response")
        return 0xFE
    if r != 1:
        _amd_uv_failure(diagnostics, "firmware_response", "response", mailbox_status=int(r))
    return int(r)


def _send_mp1(p, cmd, arg0, cfg, tries=300):
    """MP1 邮箱快捷入口 (向后兼容)。内部调用 _send_mailbox(transport='mp1')。"""
    return _send_mailbox(p, cmd, arg0, cfg, "mp1", tries)

def _vangogh_limits(p, cfg, limits):
    # RyzenAdj set_stapm_limit uses the secondary mailbox as an alternative.
    # Only an explicit unknown-command response can authorize that retry.
    global _TDP_OBSERVATION_LAST
    steps = []
    def issue(window, transport, cmd, mw):
        diag = {}
        status = _send_mailbox(p, cmd, int(mw), cfg, transport, diagnostics=diag)
        failure = diag.get("failure", {})
        steps.append(dict(window=window, transport=transport, command=cmd,
                          requestedMw=int(mw), status=status, failure=failure))
        return status, failure.get("origin") == "firmware_response"

    accepted = []
    for window, mw in zip(("stapm", "fast", "slow"), limits):
        status, answered = issue(window, "mp1", cfg[window], mw)
        if window == "stapm" and answered and status == 0xFE:
            status, answered = issue(window, cfg["mirror_transport"], cfg["mirror_stapm"], mw)
        if status == 1:
            accepted.append(window)
    observation = dict(vendor="amd", family=cfg["tag"], steps=steps, acceptedWindows=accepted,
                       hardwareCommandReturned=all(s["status"] == 1 or s["failure"].get("origin") == "firmware_response" for s in steps),
                       verificationScope="mailbox-status-only", readbackState="unavailable",
                       readbackMatched="not-observed")
    _TDP_OBSERVATION_LAST = observation
    log("YMCC_TDP_OBSERVATION", json.dumps(observation, separators=(",", ":")))
    return 0 if len(accepted) == 3 else 6


def _amd_set_mp1(p, cfg, stapm_mw, fast_mw, slow_mw):
    """对明确声明为 MP1/STAPM feature 的家族写入；状态非 1 或 transport 异常均失败。"""
    if cfg.get("power_feature") not in ("stapm_ppt", "desktop_ppt") or cfg.get("transport") != "mp1" or not cfg.get("tdp_supported", False):
        log("  [family] %s 不是已验证的 MP1 power feature, 禁止套用该写入器" % cfg["name"])
        return 6
    fail = 0
    if cfg is FAM_APU_VANGOGH:
        return _vangogh_limits(p, cfg, (stapm_mw, fast_mw, slow_mw))
    for cmd, name, val in ((cfg["stapm"], "stapm", stapm_mw),
                           (cfg["fast"],  "fast",  fast_mw),
                           (cfg["slow"],  "slow",  slow_mw)):
        st = _send_mp1(p, cmd, int(val), cfg)
        log("  AMD-MP1 %-5s (0x%02X) %d mW -> %s" % (name, cmd, val, "OK" if st == 1 else "FAIL(status=%s)" % st))
        if st != 1:
            fail += 1
        mirror_cmd = cfg.get("mirror_" + name)
        mirror_transport = cfg.get("mirror_transport")
        if mirror_cmd is not None and mirror_transport:
            st_mirror = _send_mailbox(p, mirror_cmd, int(val), cfg, mirror_transport)
            log("  AMD-%s %-5s (0x%02X) %d mW -> %s" %
                (mirror_transport.upper(), name, mirror_cmd, val,
                 "OK" if st_mirror == 1 else "FAIL(status=%s)" % st_mirror))
            if st_mirror != 1:
                fail += 1
    return 0 if fail == 0 else 6

def amd_set_ppt_with(p, cfg, ppt_mw):
    """普通单值 set 在 AM4 桌面仅写 UXTU 的全部 PPT 命令。

    单个瓦数没有 TDC/EDC 电流语义，不能把同一个数值复制到这两个参数。
    显式 ``pbo`` 命令仍使用 amd_set_pbo_with 写完整 PPT/TDC/EDC。
    """
    if (cfg.get("tdp_mode") != "ppt" or cfg.get("power_feature") != "desktop_ppt" or
            not cfg.get("verified_transport") or not cfg.get("tdp_supported") or
            not cfg.get("pbo_supported") or not cfg.get("pbo_transport_verified")):
        log("  [PPT] %s capability/transport 未验证 -> 拒绝写入" % cfg.get("name", "unknown"))
        return 6
    ops = tuple((transport, cmd) for label, transport, cmd in cfg.get("pbo_ops", ())
                if label == "PPT")
    if not ops or any(transport not in ("mp1", "rsmu", "psmu") or cmd is None
                      for transport, cmd in ops):
        log("  [PPT] %s 没有有效的 UXTU PPT 命令表 -> 拒绝写入" % cfg.get("name", "unknown"))
        return 6
    fail = 0
    for transport, cmd in ops:
        st = _send_mailbox(p, int(cmd), int(ppt_mw), cfg, transport)
        log("  AMD-PPT %-5s (0x%02X) %d mW -> %s" %
            (transport.upper(), int(cmd), ppt_mw,
             "OK" if st == 1 else "FAIL(status=%s)" % st))
        if st != 1:
            fail += 1
    return 0 if fail == 0 else 6


def amd_set_with(p, cfg, stapm_mw, fast_mw, slow_mw):
    """用已打开的 Pawn 句柄按已识别家族写普通单值功耗（daemon 复用句柄时用）。"""
    # 1) verified_transport binds a reviewed fixed-source mailbox recipe; it is not hardware acceptance.
    if not cfg.get("verified_transport", False) or not cfg.get("tdp_supported", False):
        log("  [family] %s TDP capability 未验证 -> 拒绝写入" % cfg["name"])
        return 6
    if cfg.get("transport") == "hsmp":
        # New socket uses exactly its HSMP triplet; never fall back to MP1/RSMU.
        for key, value in (("stapm", stapm_mw), ("fast", fast_mw), ("slow", slow_mw)):
            if cfg.get(key) is None or _send_mailbox(p, cfg[key], int(value), cfg, "hsmp") != 1:
                return 6
        return 0
    if cfg.get("tdp_mode") == "ppt":
        return amd_set_ppt_with(p, cfg, stapm_mw)
    if cfg.get("tdp_mode") != "stapm":
        log("  [family] %s tdp_mode=%s 未定义普通 set 路由, 拒绝写入" %
            (cfg["name"], cfg.get("tdp_mode")))
        return 6
    # 2) MP1 邮箱完整: msg/rsp/arg 任一缺失即视为不可写, 提前返回 6 (不再让 _send_mp1 抛 RuntimeError)
    for k in ("msg", "rsp", "arg", "stapm", "fast", "slow"):
        if cfg.get(k) is None:
            log("  [family] %s cfg.%s 缺失, 拒绝写入" % (cfg["name"], k))
            return 6
    log("  [family] %-18s MP1 msg=0x%X rsp=0x%X arg=0x%X stapm=0x%02X fast=0x%02X slow=0x%02X"
        % (cfg["name"], cfg["msg"], cfg["rsp"], cfg["arg"],
           cfg["stapm"], cfg["fast"], cfg["slow"]))
    rc2 = _amd_set_mp1(p, cfg, stapm_mw, fast_mw, slow_mw)
    if rc2 != 0 and cfg.get("allow_legacy_fallback", False):
        log("  [fallback] MP1 直写失败, 仅对明确声明兼容的 APU 家族尝试 Newko 高层 API")
        fail = 0
        for cmd, name, val in ((SMU_SET_STAPM_LIMIT, "stapm", stapm_mw),
                               (SMU_SET_FAST_LIMIT, "fast", fast_mw),
                               (SMU_SET_SLOW_LIMIT, "slow", slow_mw)):
            hr, out = smu_send(p, cmd, int(val))
            if hr == 0:
                log("  AMD %-5s (cmd=%d) %d mW -> OK" % (name, cmd, val))
            else:
                log("  AMD %-5s (cmd=%d) %d mW -> FAIL HRESULT=0x%08X" % (name, cmd, val, hr & 0xFFFFFFFF))
                fail += 1
        rc2 = 0 if fail == 0 else 6
    elif rc2 != 0:
        log("  [fallback] family=%s 禁止跨协议回退, 保持失败 rc=6" % cfg["name"])
    return rc2


# --- AM5 PBO PPT/TDC/EDC (P1) ---
# 桌面 AM5 的 PBO 功率限制独立于 STAPM/FAST/SLOW 三窗口。
# UXTU 26.2.0: PPT=0x3E(mp1)/0x56(rsmu), TDC=0x3C(mp1)/0x57(rsmu), EDC=0x3D(mp1)/0x58(rsmu)
# YeMan 串行发送 MP1 和 RSMU 命令, 每条独立检查 status; 不复制 UXTU 的并发双发。
# 未实现 PBO transport 的平台 → 返回 rc=6 并提示, 绝不向 TYPE_CPU2 SMU 发 AM5 命令。

def amd_set_pbo_with(p, cfg, ppt_mw, tdc_ma, edc_ma):
    """用已打开的 Pawn 句柄写入 AM5 PBO PPT/TDC/EDC。
    仅 Desktop-AM5 (power_feature=desktop_ppt, verified_transport=True) 支持。
    串行: MP1 PPT → RSMU PPT → MP1 TDC → RSMU TDC → MP1 EDC → RSMU EDC。
    """
    if (cfg.get("power_feature") != "desktop_ppt" or not cfg.get("verified_transport") or
            not cfg.get("tdp_supported") or not cfg.get("pbo_supported") or
            not cfg.get("pbo_transport_verified")):
        log("  [PBO] %s PBO capability/transport 未完成真机验证 → 拒绝写入" % cfg.get("name", "unknown"))
        return 6
    ops = cfg.get("pbo_ops")
    if not ops:
        legacy = {
            "PPT": (("mp1", cfg.get("pbo_ppt_mp1")), ("rsmu", cfg.get("pbo_ppt_rsmu"))),
            "TDC": (("mp1", cfg.get("pbo_tdc_mp1")), ("rsmu", cfg.get("pbo_tdc_rsmu"))),
            "EDC": (("mp1", cfg.get("pbo_edc_mp1")), ("rsmu", cfg.get("pbo_edc_rsmu"))),
        }
        ops = tuple((label, transport, cmd) for label, pairs in legacy.items()
                    for transport, cmd in pairs if cmd is not None)
    if not ops:
        log("  [PBO] %s 没有 UXTU 对应命令表 → 写入前拒绝" % cfg.get("name", "unknown"))
        return 6
    invalid = ["%s/%s/%s" % (label, transport, cmd) for label, transport, cmd in ops
               if label not in ("PPT", "TDC", "EDC") or transport not in ("mp1", "rsmu", "psmu") or cmd is None]
    if invalid:
        log("  [PBO] %s 命令表无效: %s" % (cfg.get("name", "unknown"), ",".join(invalid)))
        return 6
    fail = 0
    values = {"PPT": (ppt_mw, "mW"), "TDC": (tdc_ma, "mA"), "EDC": (edc_ma, "mA")}
    for label, transport, cmd in ops:
        val, unit = values[label]
        st = _send_mailbox(p, int(cmd), int(val), cfg, transport)
        log("  AMD-PBO %-3s %-5s (0x%02X) %d %s → %s" %
            (label, transport.upper(), int(cmd), val, unit,
             "OK" if st == 1 else "FAIL(status=%s)" % st))
        if st != 1:
            fail += 1
    return 0 if fail == 0 else 6


def amd_set_pbo(ppt_mw, tdc_ma, edc_ma, dry=False):
    """AMD AM5 桌面 PBO PPT/TDC/EDC 一次性 CLI 入口。"""
    log("  AMD PBO ppt=%d mW tdc=%d mA edc=%d mA" % (ppt_mw, tdc_ma, edc_ma))
    cfg = detect_amd_family()
    if (cfg.get("power_feature") != "desktop_ppt" or not cfg.get("pbo_supported") or
            not cfg.get("pbo_transport_verified")):
        log("  [PBO] %s capability 未验证，dry-run/真实写入均拒绝" % cfg.get("name", "unknown"))
        return 6
    if dry:
        log("  [dry-run] PBO capability 已验证，未实际写入"); return 0
    gate = _SmuGate()
    if not gate.acquired:
        log("  [gate] 未获取 SMU 互斥体, 拒绝 PBO 写入")
        return 6
    with gate:
        p, rc = _amd_open()
        if rc != 0:
            return rc
        try:
            cfg = resolve_amd_tdp_config(p)
            log("  [family] %s power_feature=%s" % (cfg["name"], cfg.get("power_feature")))
            return amd_set_pbo_with(p, cfg, ppt_mw, tdc_ma, edc_ma)
        finally:
            p.close()


def _amd_tdp_pm_compatibility(cfg):
    compat = YMCC_TDP_COMPATIBILITY["amdStrixHalo"]
    return compat if cfg is globals().get(compat["familyRecipe"]) else None


def _amd_tdp_readback(p, cfg, requested=None):
    """Observe known Strix Halo PM limits through the existing module, never write/retry TDP."""
    compat = _amd_tdp_pm_compatibility(cfg)
    if compat is None:
        return None
    rb = compat["readback"]
    result = {"schemaVersion": 1, "vendor": "amd", "compatibilityId": compat["id"],
              "hardwareCommandReturned": "not-observed", "readbackMatched": "not-observed",
              "readbackState": "unavailable", "physicalPowerVerified": False,
              "verificationScope": "StrixHalo_PM_table_limit_fields_only", "unit": rb["unit"]}
    if requested is not None:
        result["requestedLimitsW"] = dict(requested)
    try:
        # Existing PawnIO ABI returns version/base as two QWORDs. Resolve alone
        # does not refresh telemetry; update precedes the bounded 24-byte read.
        hr, resolved = p.execute("ioctl_resolve_pm_table", [], 2)
        if hr != 0 or len(resolved) != 2 or not resolved[1]:
            result["reason"] = "pm_table_resolve_unavailable"
            return result
        version = resolved[0]
        result["tableVersion"] = "0x%08X" % version
        if version not in rb["tableVersions"]:
            result["reason"] = "unknown_pm_table_version"
            return result
        hr, _ = p.execute("ioctl_update_pm_table", [], 0)
        if hr != 0:
            result["reason"] = "pm_table_refresh_unavailable"
            return result
        hr, words = p.execute("ioctl_read_pm_table", [], 3)
        if hr != 0 or len(words) != 3:
            result["reason"] = "pm_table_read_unavailable"
            return result
        raw = b"".join(struct.pack("<Q", int(word) & 0xFFFFFFFFFFFFFFFF) for word in words)
        observed = {key: struct.unpack_from("<f", raw, offset)[0] for key, offset in rb["offsets"].items()}
        if any(not (rb["minimumLimitW"] < value <= rb["maximumPlausibleLimitW"]) for value in observed.values()):
            result["reason"] = "invalid_pm_table_limits"
            return result
        result.update(observedLimitsW=observed, readbackState="observed", reason="")
        if requested is not None:
            matched = all(abs(observed[key] - value) <= rb["toleranceW"] for key, value in requested.items())
            result.update(readbackMatched=matched, readbackState="matched" if matched else "mismatch",
                          reason="" if matched else "amd_tdp_readback_mismatch")
        return result
    except Exception as error:
        result["reason"] = "pm_table_channel_unavailable"
        result["detail"] = str(error)[:240]
        return result


def _amd_set_verified_with(p, cfg, stapm_mw, fast_mw, slow_mw):
    global _TDP_OBSERVATION_LAST
    rc = amd_set_with(p, cfg, stapm_mw, fast_mw, slow_mw)
    if rc != 0 or _amd_tdp_pm_compatibility(cfg) is None:
        return rc
    requested = dict(zip(("stapm", "fast", "slow"), (value / 1000.0 for value in (stapm_mw, fast_mw, slow_mw))))
    observed = _amd_tdp_readback(p, cfg, requested)
    observed["hardwareCommandReturned"] = True
    _TDP_OBSERVATION_LAST = observed
    log("YMCC_TDP_OBSERVATION", json.dumps(observed, ensure_ascii=True, separators=(",", ":")))
    # A mismatch is an explicit outcome, never a reason to replay a hardware write.
    if observed["readbackMatched"] is False:
        log("  [AMD TDP] firmware limits did not reflect request: %s" % json.dumps(observed["observedLimitsW"]))
        return 6
    return rc


def amd_set(stapm_mw, fast_mw, slow_mw, dry=False, verify=False):
    """写 AMD STAPM/FAST/SLOW (mW)。
    完全采用 UXTU/ryzenadj 的 MP1 邮箱直写逻辑: 按家族选用正确的 MP1 地址 + 命令号
    (Strix Halo/Phoenix 用 0x14/0x15/0x16 + 0x3b10928/0x3b10978/0x3b10998;
     桌面 AM5 用 0x4f/0x3e/0x5f + 0x3B10530/0x3B1057C/0x3B109C4)。
    MP1 直写失败时兜底回退 Newko 高层 ioctl_send_smu_command(仅旧 APU 兼容)。"""
    log("  AMD stapm=%d fast=%d slow=%d mW" % (stapm_mw, fast_mw, slow_mw))
    if dry:
        log("  [dry-run] 未实际写入"); return 0
    gate = _SmuGate()
    if not gate.acquired:
        log("  [gate] 未获取 SMU 互斥体, 拒绝 TDP 写入")
        return 6
    with gate:
        p, rc = _amd_open()
        if rc != 0:
            return rc
        try:
            cfg = resolve_amd_tdp_config(p)
            log("  [family] %s power_feature=%s transport=%s verified=%s"
                % (cfg["name"], cfg.get("power_feature"), cfg.get("transport"), cfg.get("verified_transport")))
            if cfg is FAM_UNKNOWN:
                log("  [family] Unknown AMD -> 无安全 UXTU 协议, 拒绝写入")
                return 6
            writer = _amd_set_verified_with if verify else amd_set_with
            return writer(p, cfg, stapm_mw, fast_mw, slow_mw)
        finally:
            p.close()

def amd_get():
    """通道自检 + 读当前 STAPM/FAST/SLOW 实测值(PM 表, best-effort)。"""
    gate = _SmuGate()
    if not gate.acquired:
        log("  [gate] 未获取 SMU 互斥体, 拒绝 AMD get")
        return 6
    with gate:
        p, rc = _amd_open()
        if rc != 0:
            return rc
        try:
            hr, out = _smu_exec(p, "ioctl_get_smu_version", [], 1)
            if hr == 0 and out:
                v = out[0]
                log("  AMD SMU version = 0x%08X (%d.%d.%d) 通道正常"
                    % (v, (v >> 16) & 0xFF, (v >> 8) & 0xFF, v & 0xFF))
            else:
                log("  AMD ioctl_get_smu_version FAIL HRESULT=0x%08X" % (hr & 0xFFFFFFFF))
                return 6
            # 实测当前限制值 (PM 表, best-effort); 偏移 0x0/0x8/0x10 = stapm/fast/slow
            # ★仅 APU 家族打印: 该偏移是 ryzenadj 的 APU 表布局, 桌面 AM5 的 PM 表布局不同, 读出数值无意义
            cfg = resolve_amd_tdp_config(p)
            log("  [family] AMD %s" % cfg["name"])
            if cfg.get("stapm") is None:
                log("  [family] 该家族无 STAPM/FAST/SLOW 命令, TDP 调节暂不支持 (桌面 17h 走 PBO PPT/EDC/TDC)")
            if _amd_tdp_pm_compatibility(cfg) is not None:
                observation = _amd_tdp_readback(p, cfg)
                log("YMCC_TDP_OBSERVATION", json.dumps(observation, ensure_ascii=True, separators=(",", ":")))
                if "observedLimitsW" in observation:
                    limits = observation["observedLimitsW"]
                    log("  [observed limits] STAPM=%.3f W FAST=%.3f W SLOW=%.3f W" %
                        (limits["stapm"], limits["fast"], limits["slow"]))
            elif cfg.get("pm_readback"):
                try:
                    import struct as _struct
                    p.execute("ioctl_resolve_pm_table", [], 0)
                    _, tbuf = p.execute("ioctl_read_pm_table", [], 256)
                    raw = b"".join(_struct.pack("<Q", x & 0xFFFFFFFFFFFFFFFF) for x in tbuf)
                    n = len(raw) // 4
                    if n >= 5:
                        fl = _struct.unpack("<%df" % n, raw[:n * 4])
                        log("  [实测] STAPM=%.0f mW  FAST=%.0f mW  SLOW=%.0f mW (PM 表偏移 0x0/0x8/0x10)"
                            % (fl[0], fl[2], fl[4]))
                except Exception as e:
                    log("  [实测] PM 表读取跳过: %s" % e)
            else:
                log("  [实测] 桌面 CPU 跳过 PM 表回读 (表布局不同)")
            return 0
        finally:
            p.close()

# ==========================================================================
# CPU 降压 (Undervolt) — AMD Curve Optimizer + Intel MSR 0x150
# ==========================================================================

# YMCC permits undervolting and explicit zero restoration only, even with an older policy.
UV_AMD_MIN, UV_AMD_MAX = UV_POLICY["amd"]["minimum"], min(0, UV_POLICY["amd"]["maximum"])
UV_INTEL_MIN, UV_INTEL_MAX = UV_POLICY["intel"]["minimum"], min(0, UV_POLICY["intel"]["maximum"])
UV_INTEL_PROTOCOL = UV_POLICY["intel"]["protocol"]

MSR_VOLTAGE_CTL = UV_INTEL_PROTOCOL["msr"]
# Intel OC mailbox: high dword = RUN_BUSY(bit31) | param2/VF point[23:16] |
# domain[15:8] | command[7:0]；low dword为 payload/返回数据。
INTEL_OC_RUN_BUSY = 1 << 31
INTEL_OC_CMD_GET_VF = 0x10
INTEL_OC_CMD_SET_VF = UV_INTEL_PROTOCOL["setCommand"]
INTEL_OC_OFFSET_BITS = UV_INTEL_PROTOCOL["offsetBits"]
INTEL_OC_OFFSET_SHIFT = UV_INTEL_PROTOCOL["offsetShift"]
INTEL_OC_OFFSET_SCALE = UV_INTEL_PROTOCOL["offsetScale"]
INTEL_OC_OFFSET_MASK = (((1 << INTEL_OC_OFFSET_BITS) - 1) << INTEL_OC_OFFSET_SHIFT) & 0xFFFFFFFF
INTEL_OC_TIMEOUT_S = 0.050
INTEL_OC_COMPLETION_REASONS = {
    0x01: "invalid_command",
    0x02: "invalid_domain",
    0x03: "invalid_data",
    0x13: "request_rejected_by_firmware",
}
# Consume only the CPU/cache domains declared by the fixed UXTU library.
# GPU/SA are outside the YMCC CPU-voltage consumer and have no route here.
UV_PLANE_DOMAINS = dict(UV_INTEL_PROTOCOL["planeDomains"])
# 保留旧常量语义供诊断/兼容：这些是 SET 命令高双字。
UV_PLANES = {
    name: INTEL_OC_RUN_BUSY | (domain << 8) | INTEL_OC_CMD_SET_VF
    for name, domain in UV_PLANE_DOMAINS.items()
}
UV_PLANES_SAFE = tuple(UV_POLICY["intel"]["planes"])


def _uv_mv_to_data32(mv):
    """把 mV 编码到 OC mailbox payload bits[31:21]（signed 11-bit, 1/1.024mV）。"""
    raw11 = int(round(mv * INTEL_OC_OFFSET_SCALE)) & ((1 << INTEL_OC_OFFSET_BITS) - 1)
    return (raw11 << INTEL_OC_OFFSET_SHIFT) & INTEL_OC_OFFSET_MASK


def _msr_data_to_mv(v64):
    """从 OC mailbox 64位返回值的 payload bits[31:21] 解析 offset(mV)。"""
    if v64 is None:
        return None
    raw11 = (int(v64) >> INTEL_OC_OFFSET_SHIFT) & ((1 << INTEL_OC_OFFSET_BITS) - 1)
    if raw11 & (1 << (INTEL_OC_OFFSET_BITS - 1)):
        raw11 -= 1 << INTEL_OC_OFFSET_BITS
    return int(round(raw11 / INTEL_OC_OFFSET_SCALE))


def _intel_oc_command_word(domain, command):
    return INTEL_OC_RUN_BUSY | ((int(domain) & 0xFF) << 8) | (int(command) & 0xFF)


def _intel_oc_completion_reason(completion):
    if completion is None:
        return "no_completion"
    code = int(completion) & 0xFF
    return INTEL_OC_COMPLETION_REASONS.get(code, "firmware_rejected_0x%02X" % code)


def _intel_oc_wait_idle_raw(backend, timeout_s=INTEL_OC_TIMEOUT_S):
    """事务锁内轮询 MSR 0x150，直到 RUN_BUSY 清零；返回最终64位值或 None。"""
    deadline = time.monotonic() + max(0.001, float(timeout_s))
    while time.monotonic() < deadline:
        value = backend.read_msr_raw(MSR_VOLTAGE_CTL)
        if value is None:
            return None
        if not ((int(value) >> 63) & 1):
            return int(value)
        time.sleep(0.001)
    log("  [Intel OC] mailbox RUN_BUSY 超时")
    return None


def _intel_oc_mailbox_raw(backend, domain, command, payload=0):
    """在已持有 Global\\Access_MSR 事务锁时执行一次 OC mailbox 命令。
    返回 {ok, value, data, completion, reason}；completion为高双字低8位，0=成功。
    """
    idle = _intel_oc_wait_idle_raw(backend)
    if idle is None:
        return {"ok": False, "reason": "busy_or_read_failed", "completion": None}
    word = _intel_oc_command_word(domain, command)
    request = ((word & 0xFFFFFFFF) << 32) | (int(payload) & 0xFFFFFFFF)
    if not backend.write_msr_raw(MSR_VOLTAGE_CTL, request):
        return {"ok": False, "reason": "write_failed", "completion": None}
    value = _intel_oc_wait_idle_raw(backend)
    if value is None:
        return {"ok": False, "reason": "completion_timeout", "completion": None}
    completion = (int(value) >> 32) & 0xFF
    if completion != 0:
        completion_reason = _intel_oc_completion_reason(completion)
        log("  [Intel OC] domain=%d cmd=0x%02X completion=0x%02X" %
            (domain, command, completion))
        log("  [Intel OC] completion_reason=%s" % completion_reason)
        return {"ok": False, "reason": "firmware_rejected", "completion": completion,
                "completion_reason": completion_reason,
                "value": int(value), "data": int(value) & 0xFFFFFFFF}
    return {"ok": True, "completion": 0, "value": int(value),
            "data": int(value) & 0xFFFFFFFF}


def _intel_oc_get_plane_raw(backend, plane):
    domain = UV_PLANE_DOMAINS.get(plane)
    if domain is None:
        return {"ok": False, "reason": "unknown_plane", "completion": None}
    return _intel_oc_mailbox_raw(backend, domain, INTEL_OC_CMD_GET_VF, 0)


def _intel_oc_direct_write_raw(backend, domain, payload):
    """Write an Intel OC request using the UXTU Intel backend contract.

    UXTU sends the SET request directly through PawnIO and does not issue a
    preceding GET or interpret the mailbox response as an ioctl result. The
    response can contain a firmware completion code even though PawnIO
    accepted the MSR write, so completion is diagnostic only on this path.
    """
    word = _intel_oc_command_word(domain, INTEL_OC_CMD_SET_VF)
    request = ((word & 0xFFFFFFFF) << 32) | (int(payload) & 0xFFFFFFFF)
    if not backend.write_msr_raw(MSR_VOLTAGE_CTL, request):
        return {
            "ok": False,
            "reason": "write_failed",
            "ioctl_written": False,
            "request": request,
        }
    log("  [Intel UV] UXTU direct write domain=%d cmd=0x%08X payload=0x%08X" %
        (domain, word, int(payload) & 0xFFFFFFFF))
    # Match UXTU's post-write settling interval. Do not read 0x150 here:
    # reading the mailbox response is not part of UXTU's write contract and
    # can turn a valid direct write into a false failure on some firmware.
    time.sleep(UV_INTEL_PROTOCOL["settleMs"] / 1000.0)
    return {
        "ok": True,
        "reason": "uxtu_direct_write",
        "ioctl_written": True,
        "firmware_accepted": None,
        "readback": False,
        "verification": "uxtu_direct_write_no_mailbox_readback",
        "request": request,
    }

def _parse_msr_data(stdout):
    """匹配 KX 'Msr Data : 0xHHHHHHHH 0xLLLLLLLL'，返回完整 64 位。"""
    if not stdout:
        return None
    m = re.search(r"Msr Data\s*:\s*0x([0-9a-fA-F]+)\s+0x([0-9a-fA-F]+)", stdout)
    if m:
        return (int(m.group(1), 16) << 32) | int(m.group(2), 16)
    return None

# ----- AMD -----
def _co_arg_encode(offset, cfg):
    """CO 参数编码(按家族表 co_enc):
    - u32: 保留原32位容器兼容工具；已声明的全核CO配方不使用该编码: -20 -> 0xFFFFFFEC,
      0 -> 0x00000000, +20 -> 0x00000014。
    - u20: 固定UXTU手动全核CO命令生产者的20位表示: -20 -> 0xFFFEC,
      0 -> 0x00000, +20 -> 0x00014。

    这与 UXTU/RyzenAdj 的 uint32 参数契约一致：上层语义仍是有符号
    CO offset，负值表示降压、正值表示加压；本层只按目标 SMU 通道宽度截断。
    """
    if cfg.get("co_enc") == "u16":
        return offset & 0xFFFF
    if cfg.get("co_enc") == "u20":
        return offset & 0xFFFFF
    return offset & 0xFFFFFFFF

def _amd_uv_co_commands(cfg):
    """Read declared all-core candidates in one place; retain the legacy primary."""
    primary = {"transport": cfg.get("co_transport", "mp1"), "command": cfg.get("coall")}
    if primary["command"] is None:
        return []
    commands = cfg.get("co_commands", [primary])
    if not isinstance(commands, list) or not commands or len(commands) > 8:
        return []
    routes = []
    for command in commands:
        if (not isinstance(command, dict)
                or command.get("transport") not in ("mp1", "rsmu", "psmu", "hsmp")
                or type(command.get("command")) is not int
                or not (0 < command["command"] <= 0xFF)):
            return []
        route = {"transport": command["transport"], "command": command["command"]}
        if route in routes:
            return []
        routes.append(route)
    return routes if routes[0] == primary else []


def _amd_uv_continue_candidate(status, failure):
    """Consume the generated static-offset rule, with actual-response provenance.

    A local transport failure may use the same integer as a firmware rejection.
    Only this attempt's matching terminal firmware response can advance the
    finite list; missing policy or uncertain completion never authorizes replay.
    """
    selection = UV_POLICY.get("amd", {}).get("candidateSelection", {})
    rule = selection.get("retryOnly", {})
    statuses = rule.get("mailboxStatuses")
    if statuses is None:
        # Read older generated scalar declarations without inventing a rule.
        statuses = [rule.get("mailboxStatus")]
    if (not isinstance(statuses, list) or not statuses or len(statuses) > 8
            or any(type(value) is not int or not (1 < value <= 0xFF) for value in statuses)):
        return False
    return (type(status) is int and isinstance(failure, dict)
            and rule.get("origin") == "firmware_response"
            and failure.get("origin") == "firmware_response"
            and failure.get("stage") == "response"
            and type(failure.get("mailboxStatus")) is int
            and status == failure["mailboxStatus"] and status in statuses)


def amd_uv_set_with(p, cfg, offset, diagnostics=None):
    """Write static all-core CO through source-declared, bounded candidates."""
    if diagnostics is not None:
        for key in ("failure", "attempts", "route"):
            diagnostics.pop(key, None)
    if not (UV_AMD_MIN <= offset <= UV_AMD_MAX):
        log("  CO 超范围(%d~%d): %s" % (UV_AMD_MIN, UV_AMD_MAX, offset))
        _amd_uv_failure(diagnostics, "validation", "offset", 2)
        return 2
    if not cfg.get("verified_transport", False) or not cfg.get("co_supported") or "all_core" not in cfg.get("co_scopes", ()):
        log("  AMD(%s) CO capability 未验证 -> 拒绝写入" % cfg.get("name", "unknown"))
        _amd_uv_failure(diagnostics, "capability", "family")
        return 6
    commands = _amd_uv_co_commands(cfg)
    if not commands:
        log("  AMD(%s) 缺少 CO all-core 命令 -> 拒绝写入" % cfg.get("name", "unknown"))
        _amd_uv_failure(diagnostics, "capability", "all_core_command")
        return 6
    arg = _co_arg_encode(offset, cfg)
    attempts = []
    for route in commands:
        # Always collect this call's typed cause, including callers without receipts.
        attempt_diagnostics = {}
        st = _send_mailbox(p, route["command"], arg, cfg, route["transport"],
                           diagnostics=attempt_diagnostics)
        failure = attempt_diagnostics.get("failure") or {}
        accepted = st == 1
        attempts.append({
            "transport": route["transport"], "command": route["command"],
            "origin": "firmware_response" if accepted else failure.get("origin"),
            "mailboxStatus": 1 if accepted else failure.get("mailboxStatus"),
            "accepted": accepted,
        })
        if diagnostics is not None:
            diagnostics["attempts"] = attempts
            diagnostics["route"] = dict(route)
            diagnostics.pop("failure", None)
            if not accepted and failure:
                diagnostics["failure"] = dict(failure)
        log("  AMD(%s) set-coall(%s:0x%02X) %d -> arg=0x%05X %s" %
            (cfg["name"], route["transport"], route["command"], offset, arg,
             "OK" if accepted else "FAIL(status=%s)" % st))
        if accepted:
            return 0
        if not _amd_uv_continue_candidate(st, failure):
            return 6
    return 6


def amd_uv_set(offset, dry=False, diagnostics=None):
    """全核 Curve Optimizer。仅允许负偏移降压或显式以 0 还原。"""
    if diagnostics is not None:
        for key in ("failure", "attempts", "route"):
            diagnostics.pop(key, None)
    if not (UV_AMD_MIN <= offset <= UV_AMD_MAX):
        log("  CO 超范围(%d~%d):" % (UV_AMD_MIN, UV_AMD_MAX), offset)
        _amd_uv_failure(diagnostics, "validation", "offset", 2)
        return 2
    cfg = detect_amd_family()
    if not cfg.get("co_supported") or "all_core" not in cfg.get("co_scopes", ()):
        log("  AMD(%s) set-coall 不支持: capability 未验证" % cfg["name"])
        _amd_uv_failure(diagnostics, "capability", "family")
        return 6
    if dry:
        arg = _co_arg_encode(offset, cfg)
        log("  [dry-run] AMD(%s) set-coall arg=0x%05X" % (cfg["name"], arg))
        return 0
    gate = _SmuGate()
    if not gate.acquired:
        log("  [gate] 未获取 SMU 互斥体, 拒绝 CO 写入")
        _amd_uv_failure(diagnostics, "gate", "acquire")
        return 6
    with gate:
        p, rc = _amd_open()
        if rc != 0:
            if rc == 3:
                _amd_uv_failure(diagnostics, "driver", "open", rc)
            elif rc == 4:
                _amd_uv_failure(diagnostics, "module", "load", rc)
            else:
                _amd_uv_failure(diagnostics, "transport", "backend_open", rc)
            return rc
        try:
            return amd_uv_set_with(p, cfg, offset, diagnostics=diagnostics)
        finally:
            p.close()


def amd_uv_probe():
    """无破坏探测 AMD CO capability。

    AMD MP1 没有可靠 CO 读回；禁止再用 set-coall(0) 做探测，因为会改变当前 CO。
    本函数只验证家族 capability + SMU 通道可读，不写任何 CO 参数。
    """
    gate = _SmuGate()
    if not gate.acquired:
        return {"vendor": "amd", "supported": False, "reason": "smu_gate_timeout", "current": 0,
                "readback": False, "current_semantics": "unavailable"}
    with gate:
        p, rc = _amd_open()
        if rc != 0:
            return {"vendor": "amd", "supported": False, "reason": "pawnio_open_failed", "current": 0,
                    "readback": False, "current_semantics": "unavailable"}
        try:
            cfg = detect_amd_family()
            if not cfg.get("co_supported") or "all_core" not in cfg.get("co_scopes", ()):
                return {"vendor": "amd", "supported": False,
                        "reason": "family_no_verified_curve_optimizer", "current": 0,
                        "readback": False, "current_semantics": "unavailable"}
            if cfg.get("transport") == "hsmp":
                response = _smu_rd(p, cfg["hsmp_rsp"])
                ready = response is not None and response != 0
                return {"vendor": "amd", "supported": ready, "family": cfg["name"],
                        "current": 0, "readback": False, "current_semantics": "not_readable",
                        "probe_mode": "source_recipe_plus_readonly_hsmp_channel",
                        **({} if ready else {"reason": "hsmp_channel_unavailable_or_busy"})}
            hr, out = _smu_exec(p, "ioctl_get_smu_version", [], 1)
            if (hr & 0xFFFFFFFF) == 0 and out:
                return {"vendor": "amd", "supported": True, "family": cfg["name"], "current": 0,
                        "readback": False, "current_semantics": "not_readable",
                        "probe_mode": "capability_plus_readonly_channel"}
            return {"vendor": "amd", "supported": False, "reason": "smu_channel_read_failed", "current": 0,
                    "readback": False, "current_semantics": "unavailable"}
        finally:
            p.close()

def _uv_cpuid(vendor):
    fm = _read_intel_cpuid() if vendor == "intel" else _parse_identifier(_read_cpu_info()[1])
    return {"family": int(fm[0]), "model": int(fm[1])} if fm else None


def _uv_describe(vendor, result):
    """Attach declared units/ranges/scopes/identity to a probe result.

    This only describes the pinned policy; it never adds hardware access or
    changes the probe evidence already collected.
    """
    if vendor == "amd":
        cfg = detect_amd_family()
        decl = UV_POLICY["amd"]
        identity = {"vendor": "amd", "family": cfg.get("name", ""),
                    "familyTag": cfg.get("tag")}
        cpuid = _uv_cpuid("amd")
        if cpuid:
            identity["cpuid"] = cpuid
        result.update({
            "available": bool(result.get("supported")),
            "operation": UV_POLICY["operation"],
            "unit": decl["unit"],
            "offset": {"min": decl["minimum"], "max": min(0, decl["maximum"]),
                       "step": decl["step"], "signed": True},
            "scope": {"kind": "amd_all_core", "planes": []},
            "encoding": cfg.get("co_enc", ""),
            "command": ("set-coall-%s-0x%02X" % (cfg.get("co_transport", "mp1"), cfg["coall"])) if cfg.get("coall") else "",
            "readbackCapability": False,
            "identity": identity,
        })
    elif vendor == "intel":
        cap = detect_intel_capability()
        decl = UV_POLICY["intel"]
        planes = [p for p in decl["planes"] if cap.get("uv_" + p, False)]
        identity = {"vendor": "intel", "family": cap.get("name", "")}
        cpuid = _uv_cpuid("intel")
        if cpuid:
            identity["cpuid"] = cpuid
        result.update({
            "available": bool(result.get("supported")),
            "operation": UV_POLICY["operation"],
            "unit": decl["unit"],
            "offset": {"min": decl["minimum"], "max": min(0, decl["maximum"]),
                       "step": decl["step"], "signed": True},
            "scope": {"kind": "intel_fivr_plane", "planes": planes},
            "encoding": decl["encoding"],
            "command": decl["command"],
            "readbackCapability": bool(result.get("readback")),
            "identity": identity,
        })
    else:
        result.update({"available": False, "operation": UV_POLICY["operation"],
                       "unit": "", "readbackCapability": False,
                       "identity": {"vendor": ""}})
    return result


def _uv_receipt_common(vendor, value, accepted, reason, planes=None):
    decl = UV_POLICY[vendor]
    return {
        "vendor": vendor,
        "ok": bool(accepted),
        "accepted": bool(accepted),
        "operation": UV_POLICY["operation"],
        "unit": decl["unit"],
        "requested": {
            "value": int(value),
            "scope": "amd_all_core" if vendor == "amd" else "intel_fivr_plane",
            "planes": list(planes or []),
        },
        "applicationState": "unknown" if accepted or reason == "dry_run_no_write" else "failed",
        "applied": None,
        "readback": False,
        "observed": None,
        "reason": reason,
        "verification": "no_readback",
    }


def _amd_uv_receipt(value, rc, dry=False, diagnostics=None):
    cfg = detect_amd_family()
    accepted = (not dry) and rc == 0
    reason = "dry_run_no_write" if dry else (
        "smu_command_accepted_no_readback" if accepted else "smu_write_failed_rc_%d" % rc)
    failure = None
    if not dry and not accepted and diagnostics is not None:
        recorded = diagnostics.get("failure")
        if recorded:
            failure = dict(recorded)
            failure["helperExitCode"] = int(rc)
            if failure.get("origin") == "firmware_response" and isinstance(failure.get("mailboxStatus"), int):
                reason = "amd_uv_firmware_response_0x%02X" % failure["mailboxStatus"]
            elif failure.get("origin") and failure.get("stage"):
                reason = "amd_uv_%s_%s" % (failure["origin"], failure["stage"])
    receipt = _uv_receipt_common("amd", value, accepted, reason)
    receipt["encoding"] = cfg.get("co_enc", "")
    attempts = diagnostics.get("attempts", []) if diagnostics is not None and not dry else []
    route = diagnostics.get("route") if diagnostics is not None and not dry else None
    receipt["attempts"] = [dict(attempt) for attempt in attempts]
    receipt["route"] = dict(route) if route else None
    command_route = route or {"transport": cfg.get("co_transport", "mp1"), "command": cfg.get("coall")}
    receipt["command"] = ("set-coall-%s-0x%02X" % (command_route["transport"], command_route["command"])) if command_route["command"] else ""
    receipt["planes"] = {}
    receipt["failure"] = failure
    if failure and (failure.get("origin") == "response_wait" or (
            failure.get("origin") == "transport" and failure.get("stage") in
            ("command_write", "response_read", "invalid_response"))):
        # A failed command-register write can still have reached the device.
        # Without a terminal response, neither acceptance nor non-application is known.
        receipt["applicationState"] = "unknown"
    return receipt


def intel_uv_set_result(mv, dry=False):
    """Return (detailed result, legacy rc) without discarding per-plane evidence."""
    if dry:
        result = intel_uv_set_pawn(None, mv, None, True)
        return result, int(result.get("rc", 0 if result.get("ok") else 6))
    backend = IntelPawnBackend()
    rc = backend.open()
    if rc != 0:
        return {"ok": False, "error": "backend_open", "rc": rc, "planes": {}}, rc
    try:
        result = intel_uv_set_pawn(backend, mv, None, False)
        return result, int(result.get("rc", 0 if result.get("ok") else 6))
    finally:
        backend.close()


def _intel_uv_receipt(value, result, rc, dry=False):
    accepted = (not dry) and bool(result.get("ok")) and rc == 0
    planes = {}
    for name in ("core", "cache"):
        source = result.get("planes", {}).get(name)
        if not isinstance(source, dict):
            continue
        planes[name] = {
            "ioctl_written": bool(source.get("ioctl_written")),
            "firmware_accepted": None,
            "readback": False,
            "readback_mv": None,
            "reason": source.get("reason"),
        }
    decl = UV_POLICY["intel"]
    reason = "dry_run_no_write" if dry else (
        "uxtu_direct_write" if accepted else result.get("error") or "uxtu_direct_write_failed")
    receipt = _uv_receipt_common("intel", value, accepted, reason, list(planes))
    receipt["encoding"] = decl["encoding"]
    receipt["command"] = decl["command"]
    receipt["planes"] = planes
    if not dry and planes and not accepted:
        # Some domains may already have been written; a partial/failed ioctl
        # cannot prove that every CPU domain retained its previous offset.
        receipt["applicationState"] = "unknown"
    return receipt


def uv_set_dispatch(vendor, value, dry=False, receipt=False):
    if vendor == "amd":
        diagnostics = {}
        rc = amd_uv_set(value, dry, diagnostics=diagnostics)
        if receipt:
            print(json.dumps(_amd_uv_receipt(value, rc, dry, diagnostics)))
        return rc
    if vendor == "intel":
        if receipt:
            result, rc = intel_uv_set_result(value, dry)
            print(json.dumps(_intel_uv_receipt(value, result, rc, dry)))
            return rc
        return intel_uv_set(value, dry)
    log("厂商未识别")
    return 5


def amd_get_with(p, cfg):
    """daemon 使用常驻 AMD PawnIO 句柄读取通道状态，不重新 open/close。"""
    if p is None or not cfg or not cfg.get("verified_transport", False):
        return 6
    try:
        hr, out = _smu_exec(p, "ioctl_get_smu_version", [], 1)
        if (hr & 0xFFFFFFFF) != 0 or not out:
            log("  AMD daemon get: SMU version 读取失败 HRESULT=0x%08X" % (hr & 0xFFFFFFFF))
            return 6
        v = out[0]
        log("  AMD daemon SMU version = 0x%08X (%d.%d.%d)" %
            (v, (v >> 16) & 0xFF, (v >> 8) & 0xFF, v & 0xFF))
        if cfg.get("pm_readback"):
            try:
                import struct as _struct
                hr1, _ = _smu_exec(p, "ioctl_resolve_pm_table", [], 0)
                if (hr1 & 0xFFFFFFFF) == 0:
                    hr2, tbuf = _smu_exec(p, "ioctl_read_pm_table", [], 256)
                    if (hr2 & 0xFFFFFFFF) == 0:
                        raw = b"".join(_struct.pack("<Q", x & 0xFFFFFFFFFFFFFFFF) for x in tbuf)
                        n = len(raw) // 4
                        if n >= 5:
                            fl = _struct.unpack("<%df" % n, raw[:n * 4])
                            log("  AMD daemon 实测 STAPM=%.0f FAST=%.0f SLOW=%.0f mW" %
                                (fl[0], fl[2], fl[4]))
            except Exception as e:
                log("  AMD daemon PM 表读取跳过: %s" % e)
        return 0
    except Exception as e:
        log("  AMD daemon get 失败: %s" % e)
        return 6


# AMD: CO 当前仅实现 all-core；per-CCD/per-core 暂不暴露为支持。
# Intel: MSR 0x1AD 只做读取诊断；MCHBAR 未提供 IntelMCHBAR.bin 时保持关闭。
def intel_uv_set_pawn(backend, mv, planes=None, dry=False):
    """Set Intel voltage offsets using UXTU's direct PawnIO write path.

    The complete operation holds Global\\Access_MSR and writes each selected
    plane directly to MSR 0x150. PawnIO ioctl success is the write result;
    mailbox completion and readback are intentionally not used as a failure
    gate because UXTU does not use them for this operation.
    """
    if not (UV_INTEL_MIN <= mv <= UV_INTEL_MAX):
        log("  Intel 电压偏移超范围(%d~0mV):" % UV_INTEL_MIN, mv)
        return {"ok": False, "error": "range", "rc": 2, "planes": {}}
    offset_bits = _uv_mv_to_data32(mv)
    target_planes = planes if planes is not None else list(UV_PLANES_SAFE)
    unknown = [name for name in target_planes if name not in UV_PLANE_DOMAINS]
    if unknown:
        return {"ok": False, "error": "unknown_planes", "rc": 2, "planes": {}}
    if dry:
        globally_unverified = [name for name in target_planes if name not in UV_PLANES_SAFE]
        if globally_unverified:
            log("  [Intel UV dry-run] 未验证 plane=%s → 拒绝" % ",".join(globally_unverified))
            return {"ok": False, "error": "unsupported_planes", "rc": 6, "planes": {}}
        cap = detect_intel_capability()
        log("  [dry-run] Intel UV model=%s verified_uv=%s planes=%s offset=0x%08X" %
            (cap["name"], cap.get("uv_core"), target_planes, offset_bits))
        return {"ok": True, "rc": 0, "dry": True, "planes": {}}
    cap = detect_intel_capability()
    unsupported = [name for name in target_planes if not cap.get("uv_" + name, False)]
    if unsupported:
        _intel_cap_log(cap)
        log("  [Intel UV] 未验证 plane=%s → 拒绝写入" % ",".join(unsupported))
        return {"ok": False, "error": "unsupported_planes", "rc": 6, "planes": {}}
    if backend is None or backend.msr is None:
        return {"ok": False, "error": "no_backend", "rc": 3, "planes": {}}
    result = {"ok": True, "rc": 0, "planes": {}}
    if not backend._enter_tx():
        return {"ok": False, "error": "msr_gate_timeout", "rc": 6, "planes": {}}
    try:
        for name in target_planes:
            domain = UV_PLANE_DOMAINS[name]
            written = _intel_oc_direct_write_raw(backend, domain, offset_bits)
            if not written.get("ok"):
                result["planes"][name] = {
                    "ioctl_written": False,
                    "firmware_accepted": None,
                    "readback": False,
                    "readback_mv": None,
                    "reason": written.get("reason"),
                }
                result["ok"] = False
                continue
            result["planes"][name] = {
                "ioctl_written": True,
                "firmware_accepted": None,
                "readback": False,
                "readback_mv": None,
                "matches_requested": None,
                "reason": "uxtu_direct_write",
                "verification": "uxtu_direct_write_no_mailbox_readback",
            }
            log("  Intel UV %s %dmV -> ioctl_written=True firmware_completion=not_checked" %
                (name, mv))
        result["rc"] = 0 if result["ok"] else 6
        return result
    except Exception as e:
        log("  Intel UV OC mailbox 失败: %s" % e)
        return {"ok": False, "error": str(e), "rc": 6, "planes": result.get("planes", {})}
    finally:
        backend._leave_tx()


def intel_uv_set(mv, dry=False):
    """Intel FIVR offset via UXTU-compatible PawnIO MSR 0x150。
    返回 0 成功 / 2 范围错 / 3 驱动错 / 6 写入错 (backward compatible rc)。"""
    if dry:
        result = intel_uv_set_pawn(None, mv, None, True)
        return int(result.get("rc", 0 if result.get("ok") else 6))
    backend = IntelPawnBackend(); rc = backend.open()
    if rc != 0: return rc
    try:
        result = intel_uv_set_pawn(backend, mv, None, False)
        return int(result.get("rc", 0 if result.get("ok") else 6))
    finally:
        backend.close()

def intel_uv_probe():
    """无破坏探测 Intel UV capability：对 core/cache 发送只读 GET mailbox 命令。
    不发送 SET；只有 RUN_BUSY 正常完成且 completion=0 才报告支持，并返回每 plane 当前 offset。
    """
    if not is_admin():
        return {"vendor": "intel", "supported": False, "reason": "need_admin", "current": 0,
                "readback": False}
    cap = detect_intel_capability()
    if not cap.get("uv_core"):
        return {"vendor": "intel", "supported": False, "reason": "model_no_verified_uv",
                "family": cap.get("name"), "current": 0, "readback": False}
    backend = IntelPawnBackend()
    rc = backend.open()
    if rc != 0:
        return {"vendor": "intel", "supported": False, "reason": "pawnio_open_failed",
                "family": cap.get("name"), "current": 0, "readback": False}
    try:
        if not backend._enter_tx():
            return {"vendor": "intel", "supported": False, "reason": "msr_gate_timeout",
                    "family": cap.get("name"), "current": 0, "readback": False}
        try:
            planes = {}
            for name in UV_PLANES_SAFE:
                if not cap.get("uv_" + name, False):
                    continue
                r = _intel_oc_get_plane_raw(backend, name)
                if not r.get("ok"):
                    return {"vendor": "intel", "supported": False,
                            "reason": "oc_mailbox_" + str(r.get("reason")),
                            "completion": r.get("completion"), "family": cap.get("name"),
                            "current": 0, "readback": False}
                planes[name] = _msr_data_to_mv(r.get("value"))
            return {"vendor": "intel", "supported": bool(planes), "family": cap.get("name"),
                    "current": planes.get("core", 0), "planes": planes, "readback": True,
                    "current_semantics": "oc_mailbox_per_plane_offset",
                    "probe_mode": "readonly_get_mailbox_completion_checked"}
        finally:
            backend._leave_tx()
    finally:
        backend.close()

# ---------- Intel: PawnIO 常驻后端（UXTU IntelPawnIO.cs 对等实现） ----------
INTEL_MSR_READ = "ioctl_read_msr"
INTEL_MSR_WRITE = "ioctl_write_msr"

class IntelPawnBackend:
    """daemon 启动时加载 IntelMSR.bin，后续 MSR 操作复用同一 PawnIO 句柄。
    MSR 互斥体与 UXTU 26.2.0 一致 (Global\\Access_MSR)，确保跨工具互斥。
    事务级锁: 整个 RMW(read→modify→write→readback) 持有同一互斥体。"""

    def __init__(self):
        self.msr = None
        self._lock = None
        self._tx_depth = 0          # 事务嵌套计数
        # CPU identity is static for this owned handle; startup/resume creates a new backend.
        self.cpu_capability = detect_intel_capability()

    def open(self):
        if not INTEL_MSR_BIN or not os.path.exists(INTEL_MSR_BIN):
            log("FATAL: IntelMSR.bin 不存在: %s" % INTEL_MSR_BIN)
            return 4
        try:
            self.msr = Pawn(DLL)
            rc = self.msr.open()
            if rc != 0:
                log("FATAL: Intel PawnIO open 0x%08X" % (rc & 0xFFFFFFFF))
                self.msr.close(); self.msr = None
                return 3
            rc = self.msr.load(INTEL_MSR_BIN)
            if rc != 0:
                log("FATAL: 加载 IntelMSR.bin 失败 0x%08X" % (rc & 0xFFFFFFFF))
                self.msr.close(); self.msr = None
                return 4
            self._k32 = _kernel32_handles()
            self._lock = self._k32.CreateMutexW(None, False, INTEL_MSR_MUTEX)
            if not self._lock:
                log("FATAL: 创建 Intel MSR mutex 失败: %s" % INTEL_MSR_MUTEX)
                self.msr.close(); self.msr = None
                return 3
            log("Intel PawnIO 句柄已保持, module=%s mutex=%s" % (INTEL_MSR_BIN, INTEL_MSR_MUTEX))
            return 0
        except Exception as e:
            log("FATAL: Intel PawnIO 初始化异常: %s" % e)
            self.close()
            return 3

    def _enter(self):
        """获取 MSR 互斥体；创建失败必须 fail-closed，禁止无锁访问。"""
        if not self._lock:
            log("  [Intel] Global\\Access_MSR 创建失败, 拒绝无锁 MSR 访问")
            return False
        r = self._k32.WaitForSingleObject(self._lock, 1000)
        if r not in (0, 128):
            log("  [Intel] MSR mutex 等待失败 result=0x%X" % r)
            return False
        return True

    def _leave(self):
        if self._lock:
            try:
                self._k32.ReleaseMutex(self._lock)
            except Exception:
                pass

    def _enter_tx(self):
        """事务级锁: 整个 RMW 操作持有同一个互斥体。
        _tx_depth 支持嵌套 (read/write 可能被 RMW 内部多次调用)。"""
        if self._tx_depth == 0:
            if not self._enter():
                return False
        self._tx_depth += 1
        return True

    def _leave_tx(self):
        self._tx_depth = max(0, self._tx_depth - 1)
        if self._tx_depth == 0:
            self._leave()

    def read_msr_raw(self, msr):
        """直接读 MSR (不获取互斥体, 由调用方保证在事务内)。"""
        hr, out = self.msr.execute(INTEL_MSR_READ, [int(msr)], 1)
        if (hr & 0xFFFFFFFF) != 0 or not out:
            log("  [Intel] 读 MSR 0x%X 失败 HRESULT=0x%08X" % (msr, hr & 0xFFFFFFFF))
            return None
        return int(out[0])

    def write_msr_raw(self, msr, value):
        """直接写 MSR (不获取互斥体, 由调用方保证在事务内)。"""
        hr, _ = self.msr.execute(INTEL_MSR_WRITE,
                                 [int(msr), int(value) & 0xFFFFFFFFFFFFFFFF], 0)
        if (hr & 0xFFFFFFFF) != 0:
            log("  [Intel] 写 MSR 0x%X 失败 HRESULT=0x%08X" % (msr, hr & 0xFFFFFFFF))
            return False
        return True

    def read_msr(self, msr):
        """读单个 MSR (自动获取/释放互斥体)。"""
        if not self._enter():
            return None
        try:
            return self.read_msr_raw(msr)
        finally:
            self._leave()

    def write_msr(self, msr, value):
        """写单个 MSR (自动获取/释放互斥体)。"""
        if not self._enter():
            return False
        try:
            return self.write_msr_raw(msr, value)
        finally:
            self._leave()

    def close(self):
        try:
            if self.msr:
                self.msr.close()
        except Exception:
            pass
        self.msr = None
        if self._lock:
            try:
                self._k32.CloseHandle(self._lock)
            except Exception:
                pass
            self._lock = None


# ---------- Intel CPU source candidates and actual runtime readiness ----------
# Fixed UXTU26.3.1 has a generic Intel MSR path. One shared policy declares
# CPU RAPL and core/cache offset candidates; historical model labels are
# diagnostic only. The original MSR unit/lock and OC mailbox failures remain.
# Ratio scheduling and non-CPU voltage planes stay unavailable.

def _read_intel_cpuid():
    """读注册表 Intel Identifier → (family, model); 失败返回 None。"""
    _, ident = _read_cpu_info()
    fm = _parse_identifier(ident)
    if fm:
        return fm
    return None


def detect_intel_capability():
    """Source-declared Intel CPU candidates; firmware/channel readiness is separate.

    Fixed UXTU uses its generic Intel MSR path, not a model whitelist. Keep model
    labels for diagnostics; actual RAPL unit/lock and OC mailbox probe errors stay
    authoritative. This adds no probing or writes and reads identity only once.
    """
    result = {
        "family": None, "model": None, "name": "Unknown-Intel",
        "rapl_supported": False, "rapl_locked": False,
        "uv_core": False, "uv_cache": False, "uv_igpu": False, "uv_sa": False,
        "ratio": False, "identityVerified": False, "modelAdmission": False,
        "capabilitySource": "fixed_uxtu_generic_intel_runtime_channel",
    }
    cpu_name, identifier = _read_cpu_info()
    fm = _parse_identifier(identifier)
    if not fm:
        return result
    f, model = fm
    result["family"], result["model"] = f, model
    result["name"] = next((row["name"] for row in INTEL_CPU_POLICY["diagnosticModelLabels"]
                           if row["family"] == f and row["model"] == model),
                          "Intel-F%d-M%02X" % (f, model))
    # The CPU identity is not a board/DMI name. Neither a model label nor a
    # historical 356H/358H string may grant a missing/mismatched CPU identity.
    intel_identity = f > 0 and model >= 0 and "INTEL" in (cpu_name + " " + identifier).upper()
    if not intel_identity:
        return result
    result["identityVerified"] = True
    result["rapl_supported"] = INTEL_CPU_POLICY["tdp"]["candidate"] is True
    planes = INTEL_CPU_POLICY["voltage"]["planes"]
    result["uv_core"] = INTEL_CPU_POLICY["voltage"]["candidate"] is True and "core" in planes
    result["uv_cache"] = INTEL_CPU_POLICY["voltage"]["candidate"] is True and "cache" in planes
    return result


def _intel_cap_log(cap):
    log("  [Intel] capability: %s f=%s m=%s rapl=%s uv=%s ratio=%s" %
        (cap["name"], cap.get("family"), cap.get("model"),
         cap["rapl_supported"], cap.get("uv_core"), cap.get("ratio")))


def _rapl_power_unit_w(backend):
    """读取 MSR 0x606 bits[3:0] 获取 RAPL power unit (W/unit)。
    返回 (unit_w, exponent)；读取失败返回 (None, None)，禁止固定 1/8W 降级写入。
    若已在事务内则 raw 读取，否则使用自动互斥读取。"""
    try:
        if backend is None or backend.msr is None:
            return None, None
        if getattr(backend, "_tx_depth", 0) > 0:
            raw = backend.read_msr_raw(MSR_RAPL_POWER_UNIT)
        else:
            raw = backend.read_msr(MSR_RAPL_POWER_UNIT)
        if raw is None:
            log("  [Intel] 无法读取 MSR 0x606, 拒绝使用猜测 power unit")
            return None, None
        exponent = int(raw) & 0xF
        unit_w = 1.0 / (1 << exponent)
        _tdp_observe_update(unitRaw="0x%016X" % int(raw), unitExponent=exponent, unitW=unit_w)
        log("  [Intel] MSR 0x606 power unit exponent=%d (1/%.0f W)" %
            (exponent, (1 << exponent)))
        return unit_w, exponent
    except Exception as e:
        log("  [Intel] MSR 0x606 读取异常: %s, 拒绝使用猜测 power unit" % e)
        return None, None


def _intel_power_limit_value(backend, pl1_w, pl2_w, old_msr=None):
    """计算 Intel PL1/PL2 目标值 (mW→raw), 并维护 OEM 非目标位 (Clamp/Time Window 等)。
    使用动态 RAPL power unit (MSR 0x606 bits[3:0]) 替代固定 *8。
    若提供 old_msr (64-bit), 则走 RMW 只修改目标位; 否则新建。"""
    o = _clamp_w(pl1_w)
    f = _clamp_w(pl2_w)
    if o is None or f is None:
        return None, None, None, None
    if f <= o:
        if f < INTEL_MAX_W:
            f = o + 1
        else:
            o = max(0, f - 1)
    unit_w, exponent = _rapl_power_unit_w(backend)
    if unit_w is None:
        return None, None, None, None
    raw_pl1, raw_pl2 = o << exponent, f << exponent
    # UXTU 26.3.2 rejects an unrepresentable RAPL value before the MSR
    # write. Masking it would wrap the limit, including to 0 W.
    raw_max = INTEL_CPU_POLICY["tdp"]["rawPowerFieldMaximum"]
    if not (0 <= raw_pl1 <= raw_max and 0 <= raw_pl2 <= raw_max):
        return None, o, f, unit_w
    # PL1 bits 0..14, PL2 bits 32..46; enable bits 15/47
    pl1_field = raw_pl1 | 0x8000
    pl2_field = raw_pl2 | 0x8000
    new_value = (pl2_field << 32) | pl1_field
    # RMW: 保留 old_msr 的非目标位 (Clamp/Time Window/Lock/保留字段)
    if old_msr is not None:
        # 目标 mask: PL1 [0:15] + PL2 [32:47]
        rmw_mask = 0xFFFF | (0xFFFF << 32)
        value = (int(old_msr) & ~rmw_mask) | (new_value & rmw_mask)
    else:
        value = new_value
    return value, o, f, unit_w


# Static snapshots of the existing transaction; no new address/read/write.
_TDP_OBSERVATION_CURRENT = None
_TDP_OBSERVATION_LAST = None
_TDP_OBSERVATION_CONTEXT = {}
_TDP_OBSERVATION_FAILURES = 0

def _tdp_observe_update(**values):
    global _TDP_OBSERVATION_FAILURES
    try:
        if _TDP_OBSERVATION_CURRENT is not None:
            _TDP_OBSERVATION_CURRENT.update(values)
    except Exception:
        _TDP_OBSERVATION_FAILURES += 1

def _tdp_observe_raw(name, value, unit_w=None):
    if value is None:
        return
    fields = {name + "Raw": "0x%016X" % (int(value) & 0xFFFFFFFFFFFFFFFF),
              name + "EnablePL1": bool(int(value) & (1 << 15)),
              name + "EnablePL2": bool(int(value) & (1 << 47)),
              name + "Lock": bool(int(value) & (1 << 63))}
    if unit_w is not None:
        fields[name + "PL1W"] = (int(value) & 0x7FFF) * unit_w
        fields[name + "PL2W"] = ((int(value) >> 32) & 0x7FFF) * unit_w
    _tdp_observe_update(**fields)

def intel_set_pawn(backend, pl1_w, pl2_w, dry=False):
    global _TDP_OBSERVATION_CURRENT, _TDP_OBSERVATION_LAST, _TDP_OBSERVATION_FAILURES
    prior = _TDP_OBSERVATION_CURRENT
    started = time.monotonic()
    observation = {"schemaVersion": 1, "requestId": _TDP_OBSERVATION_CONTEXT.get("requestId", "cli:%s:%s" % (os.getpid(), time.monotonic_ns())),
                   "route": _TDP_OBSERVATION_CONTEXT.get("route", "cli"), "helperPid": os.getpid(),
                   "requestedPL1W": pl1_w, "requestedPL2W": pl2_w, "dryRun": dry,
                   "verificationScope": "MSR_0x610_target_fields_only", "stage": "parameters",
                   "hardwareCommandReturned": False, "readbackMatched": "not-observed",
                   "beforeRaw": "not-observed", "intendedRaw": "not-observed", "afterRaw": "not-observed",
                   "oemMode": "not-observed", "physicalPowerVerified": False}
    _TDP_OBSERVATION_CURRENT = observation
    try:
        rc = _intel_set_pawn_observed_core(backend, pl1_w, pl2_w, dry)
        observation["rc"] = rc
        return rc
    finally:
        try:
            observation["durationMs"] = round((time.monotonic() - started) * 1000, 3)
            observation["logFailureCount"] = _TDP_OBSERVATION_FAILURES
            _TDP_OBSERVATION_LAST = dict(observation)
            log("YMCC_TDP_OBSERVATION", json.dumps(observation, ensure_ascii=True, separators=(",", ":")))
        except Exception:
            _TDP_OBSERVATION_FAILURES += 1
        _TDP_OBSERVATION_CURRENT = prior

def _intel_set_pawn_observed_core(backend, pl1_w, pl2_w, dry=False):
    """Intel TDP: capability → read 0x606 → 0x610 RMW → lock → write → readback。"""
    requested_pl1, requested_pl2 = _clamp_w(pl1_w), _clamp_w(pl2_w)
    if requested_pl1 is None or requested_pl2 is None:
        log("  Intel TDP 参数无效")
        return 2
    # Float/set hot path reuses startup identity: no registry or AC/DC probe.
    cap = detect_intel_capability() if dry else getattr(backend, "cpu_capability", {})
    _tdp_observe_update(cpuName=cap.get("name", "not-observed"), staticRaplCapability=cap.get("rapl_supported"), cpuIdentitySource="backend-initialization" if not dry else "dry-run-identity", stage="backend")
    if dry:
        # dry-run 允许跨机预演，不接触硬件；未知平台只警告，不伪装为已支持。
        o, f = requested_pl1, requested_pl2
        if f <= o:
            f = min(INTEL_MAX_W, o + 1)
        log("  [dry-run] Intel(%s, verified_rapl=%s) PL1=%dW PL2=%dW; 实际 raw 需目标机读取 MSR 0x606" %
            (cap["name"], cap.get("rapl_supported"), o, f))
        return 0
    if backend is None or backend.msr is None:
        log("  Intel TDP: backend 无效")
        return 3
    if cap.get("identityVerified") is not True or cap.get("rapl_supported") is not True:
        log("  Intel TDP: 初始化 CPU 身份不可用, 拒绝 MSR 访问")
        return 6
    # 事务级锁: 整个 RMW 持有 Global\Access_MSR
    _tdp_observe_update(stage="mutex")
    if not backend._enter_tx():
        log("  [Intel TDP] 无法获取 MSR 事务锁")
        return 6
    try:
        # 1) 读当前 MSR 0x610
        _tdp_observe_update(stage="read-before")
        old = backend.read_msr_raw(MSR_PKG_POWER_LIMIT)
        _tdp_observe_raw("before", old)
        if old is None:
            log("  [Intel TDP] 无法读取 MSR 0x610")
            return 6
        # UXTU uses the runtime MSR path rather than a model allow-list.
        cap["rapl_supported"] = True
        log("  [Intel TDP] MSR 0x610 可读，按运行时 RAPL 能力继续")
        # 2) 检查 bit63 Lock
        _tdp_observe_update(runtimeMsrAccessible=True, stage="lock")
        if int(old) & MSR_PKG_POWER_LOCK:
            log("  [Intel TDP] MSR 0x610 bit63 Lock 已置位, 拒绝写入 (需 reboot 解锁)")
            return 6
        # 3) 计算目标值 (RMW 保留 OEM 位)
        _tdp_observe_update(stage="unit")
        value, o, f, unit_w = _intel_power_limit_value(backend, requested_pl1, requested_pl2, old)
        if value is None:
            if unit_w is None:
                log("  [Intel TDP] MSR 0x606 power unit 不可用 → 拒绝写入")
            else:
                _tdp_observe_raw("before", old, unit_w)
                _tdp_observe_update(stage="unrepresentable", targetPL1W=o, targetPL2W=f)
                log("  [Intel TDP] PL1=%dW PL2=%dW 超出当前 RAPL 单位的 15-bit 表示范围 → 拒绝写入" % (o, f))
            return 6
        _tdp_observe_raw("before", old, unit_w)
        _tdp_observe_raw("intended", value, unit_w)
        _tdp_observe_update(targetPL1W=o, targetPL2W=f, targetMask="0x0000FFFF0000FFFF", stage="write")
        log("  Intel (PawnIO) PL1=%dW PL2=%dW raw_PL1=0x%04X raw_PL2=0x%04X unit=%.3fW" %
            (o, f, (value & 0x7FFF), ((value >> 32) & 0x7FFF), unit_w))
        log("  [Intel TDP] MSR 0x610 old=0x%016X → new=0x%016X (RMW preserved OEM fields)" %
            (old, value))
        # 4) 写入
        written = backend.write_msr_raw(MSR_PKG_POWER_LIMIT, value)
        _tdp_observe_update(hardwareCommandReturned=True, transportReportedOk=bool(written))
        if not written:
            log("  [Intel TDP] MSR 0x610 写入未成功")
            return 6
        # 5) 读回校验 (按目标 mask)
        _tdp_observe_update(hardwareCommandReturned=True, stage="readback")
        actual = backend.read_msr_raw(MSR_PKG_POWER_LIMIT)
        _tdp_observe_raw("after", actual, unit_w)
        if actual is None:
            log("  [Intel TDP] MSR 0x610 写后读回失败")
            return 6
        rmw_mask = 0xFFFF | (0xFFFF << 32)
        _tdp_observe_update(readbackMatched=(int(actual) & rmw_mask) == (value & rmw_mask))
        if (int(actual) & rmw_mask) != (value & rmw_mask):
            log("  [Intel TDP] MSR 0x610 功耗字段读回不一致: expected=0x%016X actual=0x%016X" %
                (value & rmw_mask, int(actual) & rmw_mask))
            return 6
        log("  [Intel TDP] MSR 0x610 RMW/读回 OK: 0x%016X (OEM fields preserved)" % actual)
        _tdp_observe_update(stage="completed")
        return 0
    except Exception as e:
        log("  [Intel TDP] RMW 失败: %s" % e)
        return 6
    finally:
        backend._leave_tx()


def intel_get_pawn(backend, dry=False):
    if dry:
        log("  [dry-run] Intel PawnIO 跳过读取")
        return 0
    if backend is None or backend.msr is None:
        return 3
    try:
        value = backend.read_msr(MSR_PKG_POWER_LIMIT)
        if value is None:
            log("  Intel PawnIO 读取 MSR 0x610 失败")
            return 6
        unit_w, _ = _rapl_power_unit_w(backend)
        if unit_w is None:
            log("  Intel PawnIO 读取 MSR 0x606 失败")
            return 6
        raw_pl1 = value & 0x7FFF
        raw_pl2 = (value >> 32) & 0x7FFF
        pl1 = raw_pl1 * unit_w
        pl2 = raw_pl2 * unit_w
        locked = "LOCKED" if (int(value) & MSR_PKG_POWER_LOCK) else "unlocked"
        log("  Intel PawnIO MSR 0x610 = 0x%016X PL1=%.1fW PL2=%.1fW (unit=%.3fW) %s" %
            (value, pl1, pl2, unit_w, locked))
        ratio = backend.read_msr(MSR_CORE_RATIO)
        if ratio is not None:
            log("  Intel MSR 0x1AD CORE_RATIO = 0x%016X" % ratio)
        if INTEL_MCHBAR_BIN and os.path.exists(INTEL_MCHBAR_BIN):
            log("  IntelMCHBAR.bin 已发现，但当前未启用未验证 MMIO 写入路径")
        else:
            log("  IntelMCHBAR.bin 未提供，MCHBAR 功能保持关闭")
        return 0
    except Exception as e:
        log("  Intel PawnIO 读取失败: %s" % e)
        return 6

def _parse_msr_raw_value(value):
    """解析 restore --raw 的十六进制/十进制完整 MSR 值。"""
    try:
        text = str(value).strip().lower()
        if text.startswith("0x"):
            return int(text, 16)
        return int(text, 0)
    except Exception:
        return None


def intel_restore_raw(backend, raw_value, dry=False):
    """按 Intel 验证报告要求，精确恢复 MSR 0x610 的完整 64 位快照。

    restore <W> 是 UXTU 风格的 PL1/PL2 重新编码，会丢失原始 time-window/保留字段；
    restore --raw <hex> 才用于恢复验证前保存的完整 MSR 值。
    若 bit63 Lock 置位，报告 locked 并拒绝写入。
    """
    value = _parse_msr_raw_value(raw_value)
    if value is None:
        log("  Intel raw MSR 参数无效: %s" % raw_value)
        return 2
    if not (0 <= value <= 0xFFFFFFFFFFFFFFFF):
        log("  Intel raw MSR 必须是 0..0xFFFFFFFFFFFFFFFF")
        return 2
    if value & MSR_PKG_POWER_LOCK:
        log("  Intel raw restore 目标值含 bit63 Lock，拒绝写入以避免锁死至重启")
        return 6
    log("  Intel raw restore MSR 0x610 <- 0x%016X" % value)
    if dry:
        log("  [dry-run] 未实际写入")
        return 0
    if backend is None or backend.msr is None:
        return 3
    if not backend._enter_tx():
        log("  [Intel raw restore] 无法获取 MSR 事务锁")
        return 6
    try:
        # 先读当前值检查 Lock
        old = backend.read_msr_raw(MSR_PKG_POWER_LIMIT)
        if old is None:
            log("  [Intel raw restore] 无法预读 MSR 0x610/确认 Lock 状态 → 拒绝写入")
            return 6
        if int(old) & MSR_PKG_POWER_LOCK:
            log("  [Intel raw restore] MSR 0x610 bit63 Lock 置位 (当前值=0x%016X), 拒绝写入" % old)
            return 6
        if not backend.write_msr_raw(MSR_PKG_POWER_LIMIT, value):
            log("  [Intel raw restore] 写入未成功")
            return 6
        actual = backend.read_msr_raw(MSR_PKG_POWER_LIMIT)
        if actual is None:
            log("  [Intel raw restore] 写后读回失败")
            return 6
        if actual != value:
            log("  [Intel raw restore] 读回不一致: expected=0x%016X actual=0x%016X" % (value, actual))
            return 6
        log("  [Intel raw restore] 完整 MSR 读回一致: 0x%016X" % actual)
        return 0
    except Exception as e:
        log("  [Intel raw restore] 写入失败: %s" % e)
        return 6
    finally:
        backend._leave_tx()


def intel_restore_raw_once(raw_value, dry=False):
    if dry:
        return intel_restore_raw(None, raw_value, True)
    backend = IntelPawnBackend()
    rc = backend.open()
    if rc != 0:
        return rc
    try:
        return intel_restore_raw(backend, raw_value, False)
    finally:
        backend.close()


# ---------- Intel 兼容计算与一次性 CLI 包装 ----------
def _clamp_w(w):
    """钳制 Intel 功耗到 0..300W 并四舍五入。"""
    try:
        w = float(w)
    except Exception:
        return None
    if w != w:
        return None
    return max(0, min(INTEL_MAX_W, int(round(w))))

def intel_set(pl1_w, pl2_w, dry=False):
    if dry:
        return intel_set_pawn(None, pl1_w, pl2_w, True)
    backend = IntelPawnBackend()
    rc = backend.open()
    if rc != 0:
        return rc
    try:
        return intel_set_pawn(backend, pl1_w, pl2_w, False)
    finally:
        backend.close()

def intel_get(dry=False):
    if dry:
        return intel_get_pawn(None, True)
    backend = IntelPawnBackend()
    rc = backend.open()
    if rc != 0:
        return rc
    try:
        return intel_get_pawn(backend, False)
    finally:
        backend.close()

# ---------- 统一写入入口 (无早退 / 无调度 / 无重试循环) ----------
def _intel_single_target_limits(watts, intel_delta=1):
    """Intel 单值目标表示 PL1；默认 PL2=PL1+1，显式 delta 仍表示额外余量。
    CLI 与 daemon 共用；不改变双值/raw 接口、编码边界或硬件准入。
    """
    pl1 = max(0, int(round(watts)))
    return pl1, pl1 + max(1, int(intel_delta))


def apply_tdp(vendor, watts, intel_delta=1, dry=False, verify=False):
    if vendor == "amd":
        mw = int(round(watts * 1000))
        return amd_set(mw, mw, mw, dry, verify=True) if verify else amd_set(mw, mw, mw, dry)
    if vendor == "intel":
        # YMCC 单值语义：PL1=W，默认 PL2=W+1；不再从持续目标扣除 1W。
        pl1, pl2 = _intel_single_target_limits(watts, intel_delta)
        return intel_set(pl1, pl2, dry)
    return 5

# ---------- 命令解析 ----------
def parse_opt(args, name, default=None, has_val=True):
    if name in args:
        i = args.index(name)
        if has_val and i + 1 < len(args):
            v = args[i + 1]; del args[i:i + 2]; return v
        del args[i:i + 1]; return True
    return default

# ---------- PawnIO 缺失时: 弹窗 + 静默安装 ----------
def msgbox(text, title="YeMan TDP", style=0):
    try:
        ctypes.windll.user32.MessageBoxW(0, str(text), str(title), int(style))
    except Exception:
        pass

MB_INFO, MB_WARN, MB_ERR = 0x40, 0x30, 0x10

def pawnio_present():
    if not os.path.exists(DLL):
        return False
    try:
        p = Pawn(DLL)
        if p.open() != 0:
            return False
        p.close()
        return True
    except Exception:
        return False

def run_setup_silent(setup):
    flagsets = [["-silent", "-install"], ["-silent"], ["/S"]]
    for fs in flagsets:
        log(f"Trying install flags: {fs}")
        r = _run_logged([setup] + fs, timeout=180)
        if r is None:
            continue
        if r.returncode == 0:
            log(f"Install with {fs} succeeded")
            return True
        if r.returncode == 3010:
            log(f"Install with {fs} returned 3010 (success, reboot required)")
            return True
        svc = _run_logged(["sc", "query", "PawnIO"], timeout=30)
        if svc and svc.returncode == 0:
            log(f"Install with {fs} returned {r.returncode}, but service exists -> treat as success")
            return True
    log("All install attempts failed")
    return False

def _delete_reg_key(root, subkey):
    if not winreg:
        return
    try:
        winreg.DeleteKey(root, subkey)
    except FileNotFoundError:
        pass
    except Exception:
        pass

def _enum_pnp_drivers():
    try:
        r = subprocess.run(["pnputil.exe", "/enum-drivers"],
                           capture_output=True, text=True, errors="ignore", timeout=60,
                           creationflags=CREATE_NO_WINDOW)
        return r.stdout.splitlines() if r.stdout else []
    except Exception as e:
        log(f"pnputil /enum-drivers failed: {e}")
        return []

def _pawnio_driver_package_present():
    for line in _enum_pnp_drivers():
        if "pawnio.inf" in line.lower():
            log("DriverStore 仍有 pawnio.inf 残留包")
            return True
    return False

def _remove_pawnio_driver_package():
    lines = _enum_pnp_drivers()
    oem = None
    for line in lines:
        m = re.match(r".*Published Name\s*:\s*(oem\d+\.inf).*", line, re.IGNORECASE)
        if m:
            oem = m.group(1)
        if "pawnio.inf" in line.lower() and oem:
            log(f"Removing DriverStore package {oem}")
            _run_logged(["pnputil.exe", "/delete-driver", oem, "/uninstall", "/force"], timeout=120)
            break

def run_setup_remove(setup):
    ok = False
    _run_logged(["sc", "stop", "PawnIO"], timeout=30)
    r = _run_logged([setup, "-silent", "-uninstall"], timeout=120)
    if r and r.returncode == 0:
        ok = True
    un = os.path.join(os.path.dirname(DLL), "uninstall.exe")
    if os.path.exists(un):
        _run_logged([un, "/S"], timeout=120)
        ok = True
    _run_logged(["sc", "delete", "PawnIO"], timeout=30)
    _remove_pawnio_driver_package()
    _delete_reg_key(winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Services\PawnIO")
    _delete_reg_key(winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\ControlSet001\Services\PawnIO")
    try:
        if os.path.exists(os.path.dirname(DLL)):
            shutil.rmtree(os.path.dirname(DLL))
            log(f"Removed {os.path.dirname(DLL)}")
    except Exception as e:
        log(f"Could not remove install dir: {e}")
    return ok

def _check_testsigning():
    r = _run_logged(["bcdedit", "/enum", "{current}"], timeout=30)
    if r and r.stdout:
        for line in r.stdout.splitlines():
            if "testsigning" in line.lower():
                log(f"bcdedit: {line.strip()}")
                if "yes" in line.lower():
                    return True
                elif "no" in line.lower():
                    return False
    return None

def ensure_pawnio():
    """检测失败→看实际文件→有残留则先卸再装；否则直接装。全局互斥防重复弹窗。"""
    log("ensure_pawnio enter")
    if not _ensure_lock(60000):
        log("PawnIO 安装已在其他进程中进行，本次调用跳过等待")
        return False
    try:
        if pawnio_present():
            log("pawnio_present=True, no action needed")
            return True
        if not is_admin():
            log("非管理员，无法执行 PawnIO 安装/修复，请在管理员权限下运行。")
            msgbox("TDP 调节需要管理员权限。\n请右键以管理员身份运行，或在 UAC 提示时点击\"是\"。",
                   "需要管理员权限", MB_ERR)
            return False
        _check_testsigning()
        svc_r = _run_logged(["sc", "query", "PawnIO"], timeout=30)
        if svc_r and svc_r.returncode == 0:
            state = ""
            for line in (svc_r.stdout or "").splitlines():
                if "STATE" in line:
                    state = line.strip()
            if "RUNNING" in state.upper():
                log("服务 RUNNING，视为已安装健康，重试打开驱动句柄: %s" % state)
                if pawnio_present():
                    log("驱动就绪"); return True
                log("服务 RUNNING 但 pawnio_open 失败 (签名/不匹配?)")
                ts = _check_testsigning()
                if ts is False:
                    log("Test signing 关闭，test-signed 驱动无法加载")
                    msgbox("PawnIO 驱动已安装但无法加载：当前系统未开启测试签名 (test-signing)。\n"
                           "请开启测试签名后重试，或重新安装 PawnIO。",
                           "驱动加载失败", MB_ERR)
                return False
            log("服务存在但未 RUNNING，尝试 sc start")
            _run_logged(["sc", "start", "PawnIO"], timeout=30)
            if pawnio_present():
                log("sc start 后驱动就绪"); return True
        if not SETUP or not os.path.exists(SETUP):
            log(f"SETUP not found: {SETUP}")
            msgbox("未找到 PawnIO 安装程序 (PawnIO_setup.exe)。\n请前往 https://pawnio.eu/ 手动安装 PawnIO 驱动后重试。",
                   "缺少 PawnIO 驱动", MB_ERR)
            return False
        pawn_dir = os.path.dirname(DLL)
        util = os.path.join(pawn_dir, "PawnIOUtil.exe")
        residual = os.path.exists(DLL) or os.path.exists(util) or _pawnio_driver_package_present()
        if residual:
            log("检测到 PawnIO 残留，正在静默清理并重新安装...")
            run_setup_remove(SETUP)
        log("正在静默安装 PawnIO 以启用 TDP 调节...")
        if not run_setup_silent(SETUP):
            log("Install step returned failure, attempting fallback: start service and retest")
            _run_logged(["sc", "stop", "PawnIO"], timeout=30)
            _run_logged(["sc", "start", "PawnIO"], timeout=30)
            if pawnio_present():
                log("Fallback succeeded: PawnIO is usable")
                return True
            ts = _check_testsigning()
            if ts is False:
                log("Test signing is OFF; PawnIO test-signed driver cannot load")
            msgbox("PawnIO 自动安装失败。\n请手动运行 PawnIO_setup.exe 或前往 https://pawnio.eu/ 安装。",
                   "PawnIO 安装失败", MB_ERR)
            return False
        _run_logged(["sc", "config", "PawnIO", "start=", "auto"], timeout=30)
        _run_logged(["sc", "stop", "PawnIO"], timeout=30)
        _run_logged(["sc", "start", "PawnIO"], timeout=30)
        if pawnio_present():
            log("PawnIO ready after install/reload")
            return True
        log("PawnIO 已安装，但驱动尚未就绪，可能需要重启系统后才会生效。")
        _check_testsigning()
        return False
    finally:
        _ensure_unlock()

# ============================================================================
# OptiScaler 一键导入（纯文件复制，不依赖 OptiScalerClient.exe 运行）
# ----------------------------------------------------------------------------
# 设计：
#  - 仅复用 OptiScalerClient 的本地缓存(Cache/)作为文件源，直接把文件复制到游戏目录。
#  - 注入 DLL = dxgi.dll（重命名的 OptiScaler.dll，与 OptiScalerClient 默认一致）。
#  - 安装前对将被覆盖的原文件做 YeManCC 自管备份(%APPDATA%/YeManCC/optiscaler_backups/<hash>/)，
#    卸载时优先按该 manifest 还原；若游戏是 OptiScalerClient 装的（无 YeManCC manifest），
#    则回退到 OptiScalerClient 自带 Backups/<dir>/manifest.json 还原原始文件。
#  - 21 个 InstalledFiles 恰好 = 6 个被覆盖原件(还原) + 15 个新建文件(删除)，可完整可逆还原。
# 退出码：0 成功 / 2 参数错 / 7 OptiScaler 源缓存缺失。
# ============================================================================
def _olog(*msg):
    """仅写日志文件，不输出到 stdout（optiscaler 用 JSON 单行走 stdout，避免污染解析）。"""
    line = f"{time.strftime('%Y-%m-%d %H:%M:%S')} " + " ".join(str(m) for m in msg)
    try:
        with open(LOG_FILE, "a", encoding="utf-8", errors="ignore") as f:
            f.write(line + "\n")
    except Exception:
        pass

def _sha256(p):
    if not os.path.isfile(p):
        return None
    h = hashlib.sha256()
    try:
        with open(p, "rb") as f:
            for b in iter(lambda: f.read(1 << 20), b""):
                h.update(b)
        return h.hexdigest()
    except Exception:
        return None

def _optiscaler_cache_roots():
    """Return the current user's OptiScaler Client cache."""
    appdata = os.environ.get("APPDATA") or os.path.expandvars(r"%APPDATA%")
    client_base = os.path.join(appdata, "OptiscalerClient")
    return client_base, [os.path.join(client_base, "Cache")] if os.path.isabs(appdata) else []

# Fixed, tested release ceiling. No GitHub requests, nightly, future or FP8 caches.
# A YMCC update changes this list; older locally supplied releases remain usable.
OPTI_FSR_412_RELEASE = "0.9.5"
# AMD SDK 4.1.2.4555 DX12 SR from the OptiScaler v0.9.5 final release.
# A valid PE or a matching filename cannot identify the official shader build.
OPTI_FSR_412_DX12_SR = "amd_fidelityfx_upscaler_dx12.dll"
OPTI_FSR_412_DX12_SHA256 = "aad4fccccb29084a655f9a4f9f613bd22c8c03fb4a0f8840148cc6543b4ccace"
OPTI_SDK_INT8 = "FSR_4.1.2.4555_SDK_INT8"
OPTI_SDK_INT8_FILES = {
    OPTI_FSR_412_DX12_SR: OPTI_FSR_412_DX12_SHA256,
    "amd_fidelityfx_framegeneration_dx12.dll": "e6843252f58b0341a0d80f6a20bc0d840643ee95bc48c22cac08745344577bb6",
    "amd_fidelityfx_loader_dx12.dll": "e2191d3c0828be45eb8affd4e3ec0378f2293adc345b772a7170edcf3b021ecb",
    "amd_fidelityfx_denoiser_dx12.dll": "4ca5182d5c8a855441e0c82673716e4776f9afcfadfdb4225d2fc6113b0f853c",
    "amd_fidelityfx_radiancecache_dx12.dll": "c87394ebf928e681cd66bea3a3a90e9ce43d0b8682fc8a404ba4512b38d88f50",
}
OPTI_PATCHER_PINS = {
    "rolling": "8b0898b3bf9df26e2267d8ce32f8a6191271124944247c51013cdc0fe531bf00",
    "0.42": "2a6e033aeda72d63281889480b2380da830530cf6e1e448e2056d451ade75f1b",
    "0.41": "fb12735bfcc0d47f534f2206d57ec34129dc3d22b6405a1c2ef86745ab48b2eb",
}
OPTI_SUPPORTED_VERSIONS = {
    "OptiScaler": (OPTI_FSR_412_RELEASE, "0.9.5-pre4", "0.9.4"),
}


def _opti_is_reparse(path):
    try:
        st = os.lstat(path)
        return os.path.islink(path) or bool(getattr(st, "st_file_attributes", 0) & 0x400)
    except FileNotFoundError:
        return False


def _optiscaler_valid_dll(path):
    """Validate complete x64 PE DLL structure/section bounds, not only MZ magic."""
    try:
        if _opti_is_reparse(path) or not os.path.isfile(path):
            return False
        size = os.path.getsize(path)
        with open(path, "rb") as f:
            header = f.read(64)
            if len(header) != 64 or header[:2] != b"MZ":
                return False
            offset = int.from_bytes(header[60:64], "little")
            if not 64 <= offset <= min(size - 24, 1 << 20):
                return False
            f.seek(offset)
            pe = f.read(24)
            machine, sections = struct.unpack_from("<HH", pe, 4)
            opt_size, flags = struct.unpack_from("<HH", pe, 20)
            if pe[:4] != b"PE\0\0" or machine != 0x8664 or not flags & 0x2000:
                return False
            if not 1 <= sections <= 96 or opt_size < 112 or offset + 24 + opt_size + sections * 40 > size:
                return False
            optional = f.read(opt_size)
            if optional[:2] != b"\x0b\x02":
                return False
            for _ in range(sections):
                section = f.read(40)
                raw_size, raw_offset = struct.unpack_from("<II", section, 16)
                if raw_size and (raw_offset < 64 or raw_offset + raw_size > size):
                    return False
        return True
    except (OSError, ValueError, struct.error):
        return False


def _opti_package_file(rel):
    """Only the fixed 0.9.x payload. Never import arbitrary cache scripts/plugins."""
    key = rel.replace("\\", "/").lower()
    roots = {"optiscaler.dll", "optiscaler.ini", "libxell.dll", "fakenvapi.dll", "fakenvapi.ini",
             "dlssg_to_fsr3_amd_is_better.dll", "!! readme_extract all files to game folder !!.txt"}
    roots.update(name for names in OPTI_RUNTIME_NAMES.values() for name in names)
    if key in roots:
        return True
    return key == "d3d12_optiscaler/d3d12core.dll" or (key.startswith("licenses/") and
           key.rsplit("/", 1)[-1].endswith((".txt", ".md")))


def _opti_read_ini(path):
    _opti_plain_path(path)
    if _opti_is_reparse(path):
        raise ValueError("INI linked")
    with open(path, "rb") as f:
        before = os.fstat(f.fileno())
        if before.st_nlink != 1 or before.st_mode & 0o170000 != 0o100000 or before.st_size > 1 << 20:
            raise ValueError("INI invalid/too large")
        raw = f.read((1 << 20) + 1)
        after = os.fstat(f.fileno())
    if (len(raw) > 1 << 20 or len(raw) != before.st_size or
            (before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns) !=
            (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns)):
        raise ValueError("INI incomplete/changed")
    text = raw.decode("utf-8-sig")
    ini = configparser.ConfigParser(interpolation=None, strict=True)
    ini.read_string(text)
    sections = [x.lower() for x in ini.sections()]
    if len(sections) != len(set(sections)):
        raise ValueError("INI contains case-insensitive duplicate sections")
    if not {"upscalers", "framegen"}.issubset(sections):
        raise ValueError("INI required sections missing")
    return text


def _opti_cache_walk(root):
    _opti_plain_path(root)
    def scan_error(error):
        raise error
    for current, dirs, files in os.walk(root, onerror=scan_error):
        dirs[:] = sorted((d for d in dirs if not _opti_is_reparse(os.path.join(current, d))), key=str.lower)
        for name in sorted(files, key=str.lower):
            path = os.path.join(current, name)
            if not _opti_is_reparse(path):
                yield path


def _optiscaler_pick_component(cache_roots, section, validator):
    """Prefer the pinned release across all roots, then known older releases."""
    for version in OPTI_SUPPORTED_VERSIONS.get(section, ()):
        for root in cache_roots:
            path = os.path.join(root, section, version)
            if not os.path.isdir(path) or _opti_is_reparse(path):
                continue
            try:
                if validator(path):
                    return path, version, root
            except (OSError, ValueError, configparser.Error):
                continue
    return None, None, None


def _opti_pinned_cache_file(path, digest):
    try:
        _opti_plain_path(path)
        return _optiscaler_valid_dll(path) and _sha256(path) == digest
    except (OSError, ValueError):
        return False


def _opti_sdk_int8_cache(root):
    base = os.path.join(root, "Extras", OPTI_SDK_INT8)
    files = {name: os.path.join(base, name) for name in OPTI_SDK_INT8_FILES}
    return files if all(_opti_pinned_cache_file(path, OPTI_SDK_INT8_FILES[name])
                        for name, path in files.items()) else {}


def _opti_target_patcher(cfg, executable):
    client = cfg.get("client_base")
    roots = cfg.get("cache_roots") or []
    if not client or not roots:
        return None, None
    try:
        try:
            settings, _ = _opti_json_snapshot(os.path.join(client, "config.json"))
        except FileNotFoundError:
            settings = {}
        version = settings.get("DefaultOptiPatcherVersion") or "auto"
        if not isinstance(version, str):
            return None, None
        version = version.strip().lower()
        if version == "auto":
            if not executable:
                return None, None
            rows, _ = _opti_json_snapshot(os.path.join(client, "games.json"), 16 << 20, list)
            target = _canonical_game_dir(executable)
            names = [row.get("Name") for row in rows if isinstance(row, dict)
                     and isinstance(row.get("ExecutablePath"), str)
                     and _canonical_game_dir(row["ExecutablePath"]) == target]
            if len(names) != 1 or not isinstance(names[0], str) or not names[0].strip():
                return None, None
            entries, _ = _opti_json_snapshot(os.path.join(client, "compatibility_list_cache.json"))
            key = names[0].strip().casefold()
            matches = [row for row in entries.get("Entries", []) if isinstance(row, dict)
                       and isinstance(row.get("GameName"), str) and row["GameName"].strip().casefold() == key]
            if len(matches) != 1 or matches[0].get("OptiPatcherSupported") is not True:
                return None, None
            releases, _ = _opti_json_snapshot(os.path.join(client, "optipatcher_cache.json"))
            latest = [row.get("Version") for row in releases.get("Releases", [])
                      if isinstance(row, dict) and row.get("IsLatest") is True]
            version = latest[0] if len(latest) == 1 and isinstance(latest[0], str) else ""
        digest = OPTI_PATCHER_PINS.get(version)
        if digest:
            folder = os.path.join(roots[0], "OptiPatcher", version)
            if _opti_pinned_cache_file(os.path.join(folder, "OptiPatcher.asi"), digest):
                return folder, version
    except (OSError, ValueError, TypeError):
        pass
    return None, None

OPTI_BACKENDS = ("fsr", "xess")
OPTI_BACKEND_LABELS = {"fsr": "FSR4", "xess": "XeSS"}

# OptiScaler releases have used both the SDK and driver FSR names over time.
# Keep the names exact: the runtime loader resolves these files by filename and
# must not receive a renamed XeSS/FSR binary.
#
# Only the selected base package can supply these files. The optional
# custom driver shim amdxc64.dll is not a deployable game runtime.
OPTI_RUNTIME_NAMES = {
    "fsr": (
        "amd_fidelityfx_dx12.dll",
        "amd_fidelityfx_upscaler_dx12.dll",
        "amd_fidelityfx_radiancecache_dx12.dll",
        "amd_fidelityfx_loader_dx12.dll",
        "amd_fidelityfx_framegeneration_dx12.dll",
        "amd_fidelityfx_denoiser_dx12.dll",
        "amdxcffx64.dll",
        "amd_fidelityfx_vk.dll",
        "amd_fidelityfx_upscaler_vk.dll",
        "amd_fidelityfx_framegeneration_vk.dll",
        "ffx_fsr2_api_dx12_x64.dll",
        "ffx_fsr3_api_dx12_x64.dll",
        "ffx_fsr2_api_vk_x64.dll",
        "ffx_fsr3_api_vk_x64.dll",
    ),
    "xess": ("libxess.dll", "libxess_dx11.dll", "libxess_fg.dll"),
}

# These are the concrete filenames used by the upstream OptiScaler Client's
# game analyzer.  Detection must be filename-based, recursive, and advisory;
# engine/API heuristics are never a substitute for these files.
OPTI_GAME_RUNTIME_NAMES = {
    "fsr": (
        "amd_fidelityfx_dx12.dll",
        "amd_fidelityfx_vk.dll",
        "amd_fidelityfx_radiancecache_dx12.dll",
        "amd_fidelityfx_loader_dx12.dll",
        "amd_fidelityfx_upscaler_dx12.dll",
        "amd_fidelityfx_framegeneration_dx12.dll",
        "amd_fidelityfx_denoiser_dx12.dll",
        "amdxcffx64.dll",
        "ffx_fsr2_api_x64.dll",
        "ffx_fsr2_api_dx12_x64.dll",
        "ffx_fsr2_api_vk_x64.dll",
        "ffx_fsr3_api_x64.dll",
        "ffx_fsr3_api_dx12_x64.dll",
        "ffx_fsr3_api_vk_x64.dll",
    ),
    "xess": ("libxess.dll", "libxess_dx11.dll", "libxess_fg.dll"),
}


def _optiscaler_runtime_files(root, names):
    wanted, found = {str(name).lower() for name in names}, {}
    if not root or not os.path.isdir(root) or _opti_is_reparse(root):
        return found
    for path in _opti_cache_walk(root):
        key = os.path.basename(path).lower()
        if key not in wanted:
            continue
        if not _optiscaler_valid_dll(path):
            raise ValueError("运行库不完整: " + path)
        if key in found and _sha256(found[key]) != _sha256(path):
            raise ValueError("缓存包含不同内容的同名运行库: " + key)
        found.setdefault(key, path)
    return found


def _optiscaler_cfg():
    client_base, cache_roots = _optiscaler_cache_roots()
    rejected_stable_sr = False

    def valid_package(path):
        nonlocal rejected_stable_sr
        _opti_read_ini(os.path.join(path, "OptiScaler.ini"))
        required = ["OptiScaler.dll", "libxess.dll", "amd_fidelityfx_dx12.dll"]
        version = os.path.basename(path)
        if version in (OPTI_FSR_412_RELEASE, "0.9.5-pre4"):
            required.append("amd_fidelityfx_upscaler_dx12.dll")
        if not all(_optiscaler_valid_dll(os.path.join(path, n)) for n in required):
            return False
        for source in _opti_cache_walk(path):
            if _opti_package_file(os.path.relpath(source, path)) and source.lower().endswith((".dll", ".asi")):
                if not _optiscaler_valid_dll(source):
                    return False
        # Reject ambiguous same-name runtimes before selecting a cache root.
        for names in OPTI_RUNTIME_NAMES.values():
            _optiscaler_runtime_files(path, names)
        if version == OPTI_FSR_412_RELEASE:
            if _sha256(os.path.join(path, OPTI_FSR_412_DX12_SR)) != OPTI_FSR_412_DX12_SHA256:
                rejected_stable_sr = True
                return False
        return True

    src_opti, opti_version, opti_root = _optiscaler_pick_component(cache_roots, "OptiScaler", valid_package)
    runtime_files = {backend: _optiscaler_runtime_files(src_opti, names)
                     for backend, names in OPTI_RUNTIME_NAMES.items()}
    available = []
    if src_opti and runtime_files["fsr"]:
        available.append("fsr")
    if src_opti and "libxess.dll" in runtime_files["xess"]:
        available.append("xess")
    missing, warnings = [], []
    if rejected_stable_sr:
        warnings.append("已跳过 DX12 超分 DLL 与官方 FSR 4.1.2 不一致的 0.9.5 缓存")
    if not src_opti:
        missing.append("OptiScaler.dll / OptiScaler.ini（支持 0.9.5、0.9.5-pre4、0.9.4）")
    elif opti_version != OPTI_SUPPORTED_VERSIONS["OptiScaler"][0]:
        warnings.append("正式版 0.9.5 缓存缺失或损坏，已回退到 " + opti_version + "；FSR 模式使用基础包 FSR3.1")
    if not available:
        missing.append("FSR 或 XeSS 运行库（请准备本地受支持缓存，不自动联网下载）")
    return {
        "client_base": client_base, "cache_roots": cache_roots,
        "source_root": opti_root,
        "src_opti": src_opti, "src_patch": None,
        "opti_version": opti_version,
        "runtime_files": runtime_files, "available_backends": available,
        "missing": missing, "warnings": warnings, "inject": "dxgi.dll",
    }

def _optiscaler_normalize_backend(value, cfg=None):
    backend = str(value or "auto").strip().lower()
    if backend in ("fsr", "fsr4", "fsr4.1", "fsr4.1.2", "ffx"):
        backend = "fsr"
    elif backend in ("xess", "xe-ss", "xe_ss"):
        backend = "xess"
    elif backend in ("", "auto", "recommend", "recommended"):
        available = (cfg or {}).get("available_backends") or []
        backend = available[0] if available else ""
    else:
        backend = ""
    if cfg is not None and backend not in (cfg.get("available_backends") or []):
        return ""
    return backend


def _optiscaler_plan(game_dir, cfg, backend="auto", analysis=None):
    """Return a deterministic, de-duplicated copy plan."""
    available = list(cfg.get("available_backends") or [])
    for value in (analysis or {}).get("available_backends") or []:
        if value not in available:
            available.append(value)
    backend = _optiscaler_normalize_backend(backend, {"available_backends": available})
    if not cfg.get("src_opti") or not backend:
        return []
    by_rel = {}
    runtime_names = {name.lower() for names in OPTI_RUNTIME_NAMES.values() for name in names}

    def add(src, rel, role):
        if not os.path.isfile(src) or _opti_is_reparse(src):
            raise ValueError("源文件丢失或重解析: " + src)
        if src.lower().endswith((".dll", ".asi")) and not _optiscaler_valid_dll(src):
            raise ValueError("源 DLL 不完整: " + src)
        dst = _safe_join(game_dir, rel)
        key = rel.replace("/", "\\").lower()
        by_rel[key] = {"src": src, "dst": dst, "rel": rel.replace("/", "\\"), "role": role}

    add(os.path.join(cfg["src_opti"], "OptiScaler.dll"), cfg["inject"], "主DLL->注入")
    for sp in _opti_cache_walk(cfg["src_opti"]):
        fn = os.path.basename(sp)
        rel = os.path.relpath(sp, cfg["src_opti"]).replace("/", "\\")
        if fn.lower() == "optiscaler.dll" or fn.lower() in runtime_names or not _opti_package_file(rel):
            continue
        add(sp, rel, "基础包")

    # Auto FG is independent of the SR choice. Keep the complete cross-vendor
    # XeFG/FSR runtime set, including libxell/fakenvapi and split FSR FG DLLs.
    # Keep the bundled SDK filenames unchanged.
    for runtime_backend in OPTI_BACKENDS:
        for filename, source in sorted((cfg.get("runtime_files", {}).get(runtime_backend) or {}).items()):
            add(source, os.path.basename(source), OPTI_BACKEND_LABELS[runtime_backend] + " Runtime")

    if cfg.get("src_patch"):
        add(os.path.join(cfg["src_patch"], "OptiPatcher.asi"),
            "plugins\\OptiPatcher.asi", "OptiPatcher")
    return list(by_rel.values())


def _opti_target_components(cfg, backend, analysis, executable):
    patch, patch_version = _opti_target_patcher(cfg, executable)
    target = dict(cfg, src_patch=patch, patch_version=patch_version)
    pins = {}
    if patch:
        pins[os.path.join(patch, "OptiPatcher.asi")] = OPTI_PATCHER_PINS[patch_version]
    if backend == "fsr" and analysis.get("api") == "dx12" and cfg.get("opti_version") == OPTI_FSR_412_RELEASE:
        extras = _opti_sdk_int8_cache(cfg["source_root"])
        fsr = dict(cfg["runtime_files"]["fsr"])
        # Only substitute known compatible slots, not the extra effect or loader DLLs.
        selected = (OPTI_FSR_412_DX12_SR, "amd_fidelityfx_framegeneration_dx12.dll")
        if extras and all(name in fsr and _sha256(fsr[name]) == OPTI_SDK_INT8_FILES[name] for name in selected):
            for name in selected:
                fsr[name] = extras[name]
                pins[extras[name]] = OPTI_SDK_INT8_FILES[name]
            target["runtime_files"] = dict(cfg["runtime_files"], fsr=fsr)
            target["fsr_sdk_extras"] = OPTI_SDK_INT8
    target["component_pins"] = pins
    return target


def _optiscaler_game_scan_root(game_dir):
    """Find a likely install root without changing the install target."""
    root = os.path.abspath(game_dir)
    for _ in range(3):
        parent = os.path.dirname(root)
        if not parent or os.path.normcase(parent) == os.path.normcase(root):
            break
        current_name = os.path.basename(root).lower()
        try:
            parent_names = {name.lower() for name in os.listdir(parent)}
        except Exception:
            parent_names = set()
        if current_name in {"x64", "win64", "binaries", "plugins"} or (
                current_name in {"bin", "engine", "binaries", "plugins"}
                and parent_names.intersection(
                    {"archive", "bin", "engine", "binaries", "paks", "content", "red4ext"})):
            root = parent
            continue
        break
    return root


def _optiscaler_game_features(game_dir):
    """Read-only recommendation based on upstream-style recursive DLL discovery.

    The selected executable directory remains the only install/uninstall target.
    Detection may inspect the likely game root recursively, matching the exact
    runtime filenames used by the upstream OptiScaler Client.
    """
    result = {
        "api": "unknown", "engine": "unknown", "features": [],
        "evidence": [], "existing": [], "runtime_backends": [],
        "runtime_paths": {"fsr": [], "xess": []},
        "score": {"fsr": 0, "xess": 0}, "anti_cheat": False,
        "native_fg_input": None, "scan_complete": False,
    }
    if not os.path.isdir(game_dir):
        result["evidence"].append("游戏目录不存在")
        return result
    files = []
    result["scan_complete"] = True
    try:
        scan_root = _optiscaler_game_scan_root(game_dir)
        def scan_error(error):
            result["scan_complete"] = False
            result["evidence"].append("扫描目录受限: " + str(error))
        for current, dirs, entries in os.walk(scan_root, onerror=scan_error):
            rel = os.path.relpath(current, scan_root)
            safe_dirs = []
            for name in sorted(dirs, key=str.lower):
                if _opti_is_reparse(os.path.join(current, name)):
                    result["scan_complete"] = False
                else:
                    safe_dirs.append(name)
            dirs[:] = safe_dirs
            for name in sorted(entries, key=str.lower):
                if _opti_is_reparse(os.path.join(current, name)):
                    result["scan_complete"] = False
                    continue
                files.append(os.path.join(rel, name).replace("/", "\\").lower())
            if len(files) >= 50000:
                result["scan_complete"] = False
                result["evidence"].append("游戏文件扫描达到上限，无法确认安全性")
                break
    except OSError as e:
        result["scan_complete"] = False
        result["evidence"].append("扫描目录受限: " + str(e))
    joined = "\n".join(files)
    names = {v.rsplit("\\", 1)[-1] for v in files}
    anti_files = {"start_protected_game.exe", "easyanticheat_eos.exe", "easyanticheat.exe",
                 "beservice.exe", "beclient_x64.dll", "easyanticheat_x64.dll", "equ8_client.dll",
                 "vgk.sys", "vgc.exe", "ace-base.sys"}
    result["anti_cheat"] = bool(names & anti_files)
    # Prefer native FG when proven by game files; never use a bundled runtime
    # written by YMCC as evidence that a game implements a native FG input.
    managed = set()
    backup = _find_ymcc_backup_dir(game_dir)
    if backup:
        try:
            with open(os.path.join(backup, "manifest.json"), "r", encoding="utf-8") as f:
                prior = json.load(f)
            managed = {os.path.normcase(os.path.abspath(_safe_join(game_dir, str(item["rel"]))))
                       for item in prior.get("items", [])}
            result["native_fg_input"] = prior.get("analysis", {}).get("native_fg_input")
        except (OSError, ValueError, KeyError):
            pass
    native_names = {path.rsplit("\\", 1)[-1] for path in files
                    if os.path.normcase(os.path.abspath(os.path.join(scan_root, path))) not in managed}
    api_names = {path.rsplit("\\", 1)[-1] for path in files
                 if os.path.normcase(os.path.abspath(os.path.join(scan_root, path))) not in managed
                 and "d3d12_optiscaler\\" not in path}
    apis = set()
    if api_names & {"d3d12.dll", "d3d12core.dll"}:
        apis.add("dx12")
    if "d3d11.dll" in api_names:
        apis.add("dx11")
    if api_names & {"vulkan-1.dll", "amd_fidelityfx_vk.dll"}:
        apis.add("vulkan")
    if len(apis) == 1:
        result["api"] = next(iter(apis))
        result["evidence"].append("发现图形 API 文件特征: " + result["api"])
    elif apis:
        result["evidence"].append("发现多种 API，不能确认本次启动使用 DX12")
    if "nvngx_dlssg.dll" in native_names:
        result["native_fg_input"] = "nukems"
        result["api"] = "dx12"
    elif "amd_fidelityfx_framegeneration_dx12.dll" in native_names:
        result["native_fg_input"] = "fsrfg"
        result["api"] = "dx12"
    elif native_names & {"ffx_fsr3_api_x64.dll", "ffx_fsr3_api_dx12_x64.dll"}:
        # The legacy FSR3.0 SDK has a different input hook from FSR3.1.
        result["native_fg_input"] = "fsrfg30"
        result["api"] = "dx12"

    if "unityplayer.dll" in names or "gameassembly.dll" in names:
        result["engine"] = "unity"
        result["evidence"].append("发现 Unity 引擎文件")
    elif any(token in joined for token in ("ue4game", "ue5game", "engine\\binaries\\", "unrealengine")):
        result["engine"] = "unreal"
        result["evidence"].append("发现 Unreal Engine 文件特征")
    elif any(token in joined for token in ("re_chunk_", "reengine", "reframework")):
        result["engine"] = "re"
        result["evidence"].append("发现 RE Engine 文件特征")
    elif any(token in joined for token in ("cyberpunk2077", "redengine", "red4ext")):
        result["engine"] = "redengine"
        result["evidence"].append("发现 Cyberpunk 2077/REDengine 文件特征")

    if any(name.startswith("nvngx") or "dlss" in name for name in names):
        result["existing"].append("dlss")
        result["features"].append("已有 DLSS 输入")
        result["score"]["xess"] += 1
        result["score"]["fsr"] += 1
    for backend, runtime_names in OPTI_GAME_RUNTIME_NAMES.items():
        matches = [path for path in files if path.rsplit("\\", 1)[-1] in
                   {name.lower() for name in runtime_names}]
        if matches:
            result["runtime_backends"].append(backend)
            result["runtime_paths"][backend] = matches[:20]
            display_names = sorted({path.rsplit("\\", 1)[-1] for path in matches})[:4]
            result["evidence"].append("发现 " + OPTI_BACKEND_LABELS[backend]
                                      + " 运行库文件: " + ", ".join(display_names))

    if "xess" in result["runtime_backends"]:
        result["existing"].append("xess")
        result["features"].append("已有 XeSS 输入")
        result["score"]["xess"] += 2
    if "fsr" in result["runtime_backends"]:
        result["existing"].append("fsr")
        result["features"].append("已有 FSR 输入")
        result["score"]["fsr"] += 2

    if result["api"] == "dx12":
        result["score"]["xess"] += 2
        result["score"]["fsr"] += 1
    elif result["api"] == "dx11":
        result["score"]["fsr"] += 1
        result["score"]["xess"] += 1
        result["features"].append("DX11 将通过 D3D11on12/兼容路径选择后端")
    elif result["api"] == "vulkan":
        result["score"]["xess"] += 1
        result["score"]["fsr"] += 1

    if result["engine"] == "unreal":
        result["score"]["xess"] += 1
        result["score"]["fsr"] += 1
    if result["engine"] == "unity":
        result["score"]["fsr"] += 1
    if result["engine"] == "redengine":
        result["score"]["xess"] += 1
        result["score"]["fsr"] += 1

    if not result["features"]:
        result["features"].append("未发现明确的现有超分辨率输入")
    return result


def _optiscaler_source_version(cfg):
    return cfg.get("opti_version") or ""


def _optiscaler_analyze(game_dir, cfg):
    features = _optiscaler_game_features(game_dir)
    available = list(cfg.get("available_backends") or [])
    available = [backend for backend in OPTI_BACKENDS if backend in available]
    ranked = sorted(available, key=lambda b: (-features["score"].get(b, 0), b))
    recommended = ranked[0] if ranked else ""
    reasons = list(features.get("evidence") or [])
    game_runtime = [backend for backend in features.get("runtime_backends") or []
                    if backend in OPTI_BACKENDS]
    if game_runtime:
        reasons.append("游戏目录已发现 " + "、".join(OPTI_BACKEND_LABELS.get(v, v)
                                                    for v in game_runtime) + " 运行库")
    if recommended:
        reasons.append("基于已识别特征推荐 " + OPTI_BACKEND_LABELS.get(recommended, recommended))
    if not available:
        reasons.append("缓存和游戏目录中都没有可用的 FSR/XeSS 运行库")
    missing = list(cfg.get("missing") or [])
    if not features["scan_complete"]:
        missing.append("游戏扫描不完整，已停止自动注入；请使用 OPT 客户端检查目标")
    runtime_missing = [item for item in missing if str(item).startswith("FSR 或 XeSS")]
    if game_runtime and runtime_missing:
        missing = [item for item in missing if item not in runtime_missing]
    return {
        "ok": os.path.isdir(game_dir) and bool(cfg.get("src_opti")) and features["scan_complete"],
        "scan_complete": features["scan_complete"],
        "game_dir": game_dir,
        "api": features["api"],
        "anti_cheat": features["anti_cheat"],
        "requires_anti_cheat_confirmation": features["anti_cheat"],
        "native_fg_input": features["native_fg_input"],
        "warnings": list(cfg.get("warnings") or []),
        "engine": features["engine"],
        "features": features["features"],
        "evidence": features["evidence"],
        "existing": sorted(set(features["existing"])),
        "available_backends": available,
        "recommended_backend": recommended,
        "reasons": reasons,
        "runtime_from_game": game_runtime,
        "runtime_paths": features.get("runtime_paths") or {},
        "source": cfg.get("source_root"),
        "version": _optiscaler_source_version(cfg),
        "missing": missing,
    }


def _ini_set_section_values(text, section, values):
    """Update selected keys while preserving the user's INI formatting."""
    lines = text.splitlines(True)
    section_start = None
    section_end = len(lines)
    for index, line in enumerate(lines):
        m = re.match(r"^\s*\[([^]]+)\]", line)
        if not m:
            continue
        if section_start is not None:
            section_end = index
            break
        if m.group(1).strip().lower() == section.lower():
            section_start = index
    if section_start is None:
        suffix = "" if not text or text.endswith(("\n", "\r")) else "\n"
        block = suffix + "[" + section + "]\n" + "".join(k + "=" + v + "\n" for k, v in values.items())
        return text + block

    remaining = set(values)
    for index in range(section_start + 1, section_end):
        m = re.match(r"^(\s*)([^;#=\s]+)(\s*=\s*)([^\r\n]*)(\r?\n?)$", lines[index])
        if not m:
            continue
        key = m.group(2)
        for wanted, value in values.items():
            if key.lower() == wanted.lower():
                lines[index] = m.group(1) + key + m.group(3) + value + m.group(5)
                remaining.discard(wanted)
                break
    if remaining:
        insert_at = section_end
        newline = "\r\n" if any(line.endswith("\r\n") for line in lines) else "\n"
        if insert_at and not lines[insert_at - 1].endswith(("\n", "\r")):
            lines[insert_at - 1] += newline
        lines[insert_at:insert_at] = [k + "=" + values[k] + newline for k in values if k in remaining]
    return "".join(lines)


def _optiscaler_template(backend, analysis, cfg):
    """Pinned 0.9.x INI vocabulary and conservative Auto x2.

    Keys verified against the shipped INIs and v0.9.4 Config.cpp. In particular,
    ffx/ffx_12 and Fsr4ForceModel are NOT supported keys in these builds.
    Quality/exposure/HDR stay game-controlled; no vendor/device-ID forcing.
    """
    use_fsr4 = cfg.get("opti_version") == OPTI_FSR_412_RELEASE and backend == "fsr"
    sections = {
        "Upscalers": ({"Dx11Upscaler": "xess_12", "Dx12Upscaler": "xess", "VulkanUpscaler": "xess"}
                      if backend == "xess" else
                      {"Dx11Upscaler": "fsr31_12", "Dx12Upscaler": "fsr31", "VulkanUpscaler": "fsr31_12"}),
        "FSR": {"UpscalerIndex": "0" if use_fsr4 else "1",
                "Fsr4Update": "true" if use_fsr4 else "false",
                "Fsr4ForceEnableInt8": "auto",
                # Leave the normal AMD driver-loading policy alone. Excluding
                # custom amdxc64.dll from the copy plan is NOT equivalent to
                # disabling the driver's own amdxc64.dll (needed by some GPUs).
                "Fsr4DoNotLoadAmdxc64": "auto", "FGIndex": "1"},
        "UpscaleRatio": {"UpscaleRatioOverrideEnabled": "false"},
        "QualityOverrides": {"QualityRatioOverrideEnabled": "false"},
        "Spoofing": {"Dxgi": "auto", "StreamlineSpoofing": "auto", "Vulkan": "auto", "VulkanExtensionSpoofing": "auto"},
        "Plugins": {"LoadAsiPlugins": "true" if cfg.get("src_patch") else "false"},
        "Libraries": {"OptiDllPath": "auto", "FfxDx12Path": "auto", "FfxDx12SRPath": "auto", "FfxDx12FGPath": "auto", "FfxVkPath": "auto", "XeSSPath": "auto", "XeFGPath": "auto", "XeLLPath": "auto", "XeSSDx11Path": "auto"},
        "XeFG": {"InterpolationCount": "1", "IgnoreInitChecks": "false"},
    }
    if use_fsr4:
        sections["FSR"]["Fsr4EnableWatermark"] = "false"
    warnings = []
    src = cfg.get("src_opti") or ""
    runtimes = {name: path for files in (cfg.get("runtime_files") or {}).values() for name, path in files.items()}
    exists = lambda name: bool(src) and _optiscaler_valid_dll(runtimes.get(name) or os.path.join(src, name))
    xe_fg = all(exists(name) for name in ("libxess_fg.dll", "libxell.dll", "fakenvapi.dll"))
    # Both 0.9.5 builds use a split-effect loader; 0.9.4's SDK is monolithic.
    fsr_fg = (exists("amd_fidelityfx_dx12.dll") or exists("amd_fidelityfx_loader_dx12.dll")) and (
        cfg.get("opti_version") not in (OPTI_FSR_412_RELEASE, "0.9.5-pre4") or
        exists("amd_fidelityfx_framegeneration_dx12.dll"))
    preferred_output = "xefg" if backend == "xess" else "fsrfg"
    fallback_output = "fsrfg" if preferred_output == "xefg" else "xefg"
    available_outputs = {"xefg": xe_fg, "fsrfg": fsr_fg}
    output = preferred_output if available_outputs[preferred_output] else fallback_output if available_outputs[fallback_output] else "nofg"
    native = analysis.get("native_fg_input")
    if native == "nukems" and exists("dlssg_to_fsr3_amd_is_better.dll") and exists("fakenvapi.dll"):
        fg_input, output = "nukems", "nukems"
        if cfg.get("src_patch"):
            sections["Spoofing"]["Dxgi"] = "true"
            sections["Spoofing"]["StreamlineSpoofing"] = "true"
        warnings.append("Auto x2 使用原生 DLSS-G/Nukem 路径；需在游戏内启用 DLSS 插帧")
    elif native in ("fsrfg", "fsrfg30") and output != "nofg":
        fg_input = native
    elif analysis.get("api") == "dx12" and output != "nofg":
        fg_input = "upscaler"
        warnings.append("Auto x2 使用实验性 OptiFG；需要游戏提供深度/运动矢量，异常时请在 OPT 客户端关闭插帧")
        warnings.append("OptiFG 可能影响 Steam Input/覆盖层；手柄异常时可在 OPT 客户端调整 DisableOverlays，RTSS 覆盖层可能增加不稳定性")
        if analysis.get("engine") == "unreal" and "xess" in (analysis.get("existing") or []):
            warnings.append("Unreal 游戏的原生 XeSS 输入可能不提供深度，OptiFG 无法正常插帧；请选择游戏内 DLSS/FSR 输入或关闭 FG（XeSS 超分输出不是输入）")
    else:
        fg_input, output = "nofg", "nofg"
        warnings.append("未确认可用 DX12 / 原生插帧输入，保留超分但不强开插帧（Auto x2 安全降级）")
    if output == fallback_output and available_outputs[preferred_output] is False and output != "nofg":
        warnings.append("所选模式的首选插帧运行库不可用，Auto x2 已使用兼容回退：" + output)
    sections["FrameGen"] = {"Enabled": "true" if fg_input != "nofg" else "false", "FGInput": fg_input, "FGOutput": output}
    # Legacy 0.9.x reads this key from OptiFG, not the client's newer HUDFix section.
    sections["OptiFG"] = {"HUDFix": "true" if fg_input == "upscaler" else "auto"}
    if not xe_fg and output == "fsrfg":
        warnings.append("XeFG 依赖不完整，Auto x2 已回退 FSR3.1 FG")
    return sections, warnings


def _optiscaler_configure_backend(game_dir, backend, analysis, cfg, power_current=None):
    config_path = _safe_join(game_dir, "OptiScaler.ini")
    try:
        text = _opti_read_ini(config_path)
        sections, warnings = _optiscaler_template(backend, analysis, cfg)
        updated = text
        for section, values in sections.items():
            updated = _ini_set_section_values(updated, section, values)
        if updated != text:
            # A killed process must leave either the copied source INI or a
            # complete configured INI, never a truncated in-place write.
            fd, temp = tempfile.mkstemp(prefix=".YeManCC-ini-", suffix=".tmp", dir=game_dir)
            try:
                with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
                    if f.write(updated) != len(updated):
                        raise OSError("INI short write")
                    f.flush()
                    os.fsync(f.fileno())
                _opti_read_ini(temp)
                if _opti_read_ini(config_path) != text:
                    raise ValueError("INI changed before publish")
                target = _safe_join(game_dir, "OptiScaler.ini")
                _opti_check_power(power_current)
                os.replace(temp, target)
                if _opti_read_ini(config_path) != updated:
                    raise ValueError("INI publish readback mismatch")
            finally:
                if os.path.exists(temp):
                    os.remove(temp)
        return {"ok": True, "changed": updated != text, "path": config_path,
                "values": sections, "warnings": warnings}
    except Exception as e:
        return {"ok": False, "changed": False, "msgs": ["写入 OptiScaler.ini 失败: " + str(e)]}

def _optiscaler_status(game_dir, cfg):
    """Ownership records first, hash match only as advisory untracked evidence."""
    pending = _ymcc_backup_dir(game_dir) + ".pending"
    if os.path.lexists(pending) or os.path.lexists(_opti_shared_pending(game_dir)):
        return {"installed": True, "reason": "pending_transaction", "recovery_required": True,
                "msgs": ["发现中断事务，请选择卸载并还原；不要重复安装"]}
    for ybdir in _ymcc_backup_candidates(game_dir):
        ymanifest = os.path.join(ybdir, "manifest.json")
        if not os.path.isfile(ymanifest):
            continue
        m = _opti_load_json(ymanifest)
        if _canonical_game_dir(m.get("game_dir", "")) != _canonical_game_dir(game_dir):
            raise ValueError("YMCC 备份目录目标不一致")
        if m.get("state") != "committed":
            raise ValueError("YMCC 安装记录未提交，请先恢复")
        return {"installed": True, "reason": "yemancc_manifest", "backend": m.get("backend"),
                "version": m.get("source_version"), "backup": ybdir}
    client_backup = _find_client_backup(game_dir)
    if client_backup:
        m, _ = client_backup
        return {"installed": True, "reason": "optiscalerclient_backup", "backend": m.get("YmccBackend"),
                "version": m.get("OptiscalerVersion")}
    if not cfg.get("src_opti"):
        return {"installed": False, "reason": "source_missing", "msgs": ["缓存缺少 OptiScaler.dll"]}
    inject_dst = os.path.join(game_dir, cfg["inject"])
    src = os.path.join(cfg["src_opti"], "OptiScaler.dll")
    if not os.path.isfile(inject_dst):
        return {"installed": False, "reason": "inject_missing"}
    source_hash = _sha256(src)
    if not source_hash:
        return {"installed": False, "reason": "source_missing", "msgs": ["缓存缺少 OptiScaler.dll，无法安全判断安装状态"]}
    if _sha256(inject_dst) == source_hash:
        return {"installed": True, "reason": "hash_match", "backend": None}
    return {"installed": False, "reason": "inject_present_hash_diff", "backend": None}

def _canonical_game_dir(game_dir):
    if not str(game_dir or "").strip():
        return ""
    return os.path.normcase(os.path.normpath(os.path.abspath(str(game_dir)))).rstrip("\\/")


def _ymcc_backup_root():
    appdata = os.environ.get("APPDATA") or os.path.expanduser(r"~\AppData\Roaming")
    return os.path.join(appdata, "YeManCC", "optiscaler_backups")


def _ymcc_backup_dir(game_dir):
    key = hashlib.md5(_canonical_game_dir(game_dir).encode("utf-8", "ignore")).hexdigest()[:12]
    return os.path.join(_ymcc_backup_root(), key)


def _opti_client_root():
    appdata = os.environ.get("APPDATA") or os.path.expanduser(r"~\AppData\Roaming")
    return os.path.join(appdata, "OptiscalerClient")


def _opti_client_slot(game_root):
    normalized = os.path.abspath(game_root).replace("\\", "/").rstrip("/")
    normalized = "".join(c.lower() if len(c.lower()) == 1 else c for c in normalized)
    suffix = "_".join(re.sub(r"[^\w-]", "_", p) for p in normalized.split("/")[-2:] if p)
    return os.path.join(_opti_client_root(), "Backups", (suffix or "game") + "_" +
                        hashlib.sha256(normalized.encode("utf-8")).hexdigest()[:8])


def _opti_shared_pending(game_dir):
    return os.path.join(_opti_client_root(), ".ymcc-staging", os.path.basename(_ymcc_backup_dir(game_dir)) + ".pending")


def _opti_card_slot(game_dir, executable):
    if (not os.path.isabs(executable) or not executable.lower().endswith(".exe") or
            _canonical_game_dir(os.path.dirname(executable)) != _canonical_game_dir(game_dir)):
        raise ValueError("OPT 卡片的 EXE 与操作目录不一致")
    catalog = os.path.join(_opti_client_root(), "games.json")
    try:
        rows, _ = _opti_json_snapshot(catalog, 16 << 20, list)
    except FileNotFoundError:
        return None
    if len(rows) > 20000 or any(not isinstance(row, dict) for row in rows):
        raise ValueError("OPT 游戏列表格式异常")
    paths = [row.get("InstallPath") for row in rows
             if isinstance(row.get("ExecutablePath"), str) and _canonical_game_dir(row["ExecutablePath"]) == _canonical_game_dir(executable)]
    if not paths:
        return None
    if len(paths) != 1 or not isinstance(paths[0], str) or not os.path.isabs(paths[0]):
        raise ValueError("OPT 游戏卡片的安装根不唯一或无效")
    root = _canonical_game_dir(paths[0])
    if not root or os.path.commonpath((root, _canonical_game_dir(game_dir))) != root:
        raise ValueError("OPT 卡片的安装根不包含操作目录")
    _opti_plain_path(paths[0])
    return _opti_client_slot(paths[0])


def _ymcc_backup_candidates(game_dir):
    """Return current and legacy backup locations for path-format changes."""
    root = _ymcc_backup_root()
    current = _ymcc_backup_dir(game_dir)
    legacy_key = hashlib.md5(str(game_dir).lower().encode("utf-8", "ignore")).hexdigest()[:12]
    candidates = [current, os.path.join(root, legacy_key)]
    target = _canonical_game_dir(game_dir)
    try:
        for entry in os.scandir(root):
            if not entry.is_dir(follow_symlinks=False):
                continue
            manifest_path = os.path.join(entry.path, "manifest.json")
            if not os.path.isfile(manifest_path):
                continue
            try:
                manifest = _opti_load_json(manifest_path)
                if _canonical_game_dir(manifest.get("game_dir", "")) == target:
                    candidates.append(entry.path)
            except Exception:
                continue
    except Exception:
        pass
    result = []
    seen = set()
    for path in candidates:
        key = os.path.normcase(os.path.abspath(path))
        if key not in seen:
            seen.add(key)
            result.append(path)
    return result


def _find_ymcc_backup_dir(game_dir):
    matches = [path for path in _ymcc_backup_candidates(game_dir)
               if os.path.isfile(os.path.join(path, "manifest.json"))]
    if len(matches) > 1:
        raise ValueError("multiple YMCC recovery records; original ownership is unconfirmed")
    return matches[0] if matches else None

def _write_json_file(path, value):
    parent = os.path.dirname(path)
    _opti_plain_path(parent)
    os.makedirs(parent, exist_ok=True)
    destination = _safe_join(parent, os.path.basename(path))
    previous, before = _opti_json_snapshot(destination) if os.path.lexists(destination) else ({}, None)
    _opti_manifest_owner(previous)
    _opti_manifest_owner(value)
    candidate = dict(value)
    for key, item in previous.items():
        candidate.setdefault(key, item)
    if previous.get("game_dir") and previous.get("game_dir") != candidate.get("game_dir"):
        raise ValueError("manifest game identity changed")
    old_items = _opti_manifest_items(parent, previous)
    new_items = _opti_manifest_items(parent, candidate)
    if old_items:
        if set(old_items) - set(new_items):
            raise ValueError("manifest would drop known return debt")
        for rel, old in old_items.items():
            current = new_items[rel]
            for key in ("had_original", "backup", "original_sha256", "source_sha256"):
                if old.get(key) != current.get(key):
                    raise ValueError("manifest original identity changed")
            for key, item in old.items():
                current.setdefault(key, item)
    payload = json.dumps(candidate, ensure_ascii=False, indent=2, allow_nan=False).encode("utf-8")
    if len(payload) > 4 << 20:
        raise ValueError("manifest output too large")
    fd, temp = tempfile.mkstemp(prefix=".YeManCC-manifest-", suffix=".tmp", dir=parent)
    try:
        with os.fdopen(fd, "wb") as f:
            if f.write(payload) != len(payload):
                raise OSError("manifest short write")
            f.flush()
            os.fsync(f.fileno())
        if _opti_json_snapshot(temp)[1] != payload:
            raise ValueError("manifest staging readback mismatch")
        current = _opti_json_snapshot(destination)[1] if os.path.lexists(destination) else None
        if current != before:
            raise ValueError("manifest changed before publish")
        os.replace(temp, destination)
        if _opti_json_snapshot(destination)[1] != payload:
            raise ValueError("manifest publish readback mismatch")
        value.clear()
        value.update(candidate)
    finally:
        if os.path.exists(temp):
            os.remove(temp)


def _opti_plain_path(path):
    """Reject links in *all* ancestors, including a junction above the selected directory."""
    current = os.path.abspath(path)
    while True:
        if _opti_is_reparse(current):
            raise ValueError("link/junction ancestor: " + current)
        parent = os.path.dirname(current)
        if parent == current:
            break
        current = parent


def _opti_validate_backup_cleanup(path, root):
    """Recursive cleanup is restricted to a verified child of the named store."""
    root = os.path.normcase(os.path.realpath(root or _ymcc_backup_root()))
    target = os.path.normcase(os.path.realpath(path))
    _opti_plain_path(path)
    if target == root or os.path.commonpath((root, target)) != root:
        raise ValueError("backup cleanup escapes store")
    # Do not recursively delete an injected junction anywhere in a backup tree.
    for current, dirs, files in os.walk(path):
        if any(_opti_is_reparse(os.path.join(current, n)) for n in dirs + files):
            raise ValueError("backup cleanup contains linked entry")


def _opti_remove_backup(path, root=None, power_current=None):
    _opti_validate_backup_cleanup(path, root)
    _opti_check_power(power_current)
    shutil.rmtree(path)


def _opti_retire_backup(path, root=None, power_current=None):
    root = root or _ymcc_backup_root()
    _opti_validate_backup_cleanup(path, root)
    # Recovery scanners never descend into this directory. Use one slot per
    # active path so interrupted cleanup cannot accumulate unbounded copies.
    staging = _safe_join(root, ".ymcc-retired")
    key = hashlib.sha256(os.path.normcase(os.path.abspath(path)).encode("utf-8")).hexdigest()
    retired = _safe_join(staging, key)
    _opti_check_power(power_current)
    os.makedirs(staging, exist_ok=True)
    if os.path.lexists(retired):
        _opti_remove_backup(retired, staging, power_current)
    _opti_check_power(power_current)
    os.rename(path, retired)
    if os.path.lexists(path) or not os.path.isdir(retired):
        raise ValueError("backup retirement unconfirmed")
    try:
        _opti_remove_backup(retired, staging)
    except (OSError, ValueError) as error:
        _olog("retired backup cleanup incomplete", error)


def _safe_join(base, relative):
    """Reject traversal, absolute/ADS/device paths, links/junctions and hard links."""
    if not isinstance(relative, str) or not relative or ntpath.isabs(relative) or ":" in relative:
        raise ValueError("invalid relative path")
    parts = re.split(r"[\\/]", relative)
    for part in parts:
        if not part or part in (".", "..") or part.rstrip(" .") != part or any(ord(c) < 32 for c in part):
            raise ValueError("invalid path segment")
        if re.match(r"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)", part, re.I):
            raise ValueError("reserved Windows path")
    base_abs = os.path.abspath(base)
    _opti_plain_path(base_abs)
    target = os.path.abspath(os.path.join(base_abs, *parts))
    base_real = os.path.normcase(os.path.realpath(base_abs))
    if os.path.commonpath((base_real, os.path.normcase(os.path.realpath(target)))) != base_real:
        raise ValueError("path escapes root")
    cursor = base_abs
    if _opti_is_reparse(cursor):
        raise ValueError("reparse root")
    for part in parts:
        cursor = os.path.join(cursor, part)
        if _opti_is_reparse(cursor):
            raise ValueError("link/junction path")
    if os.path.isfile(target) and os.stat(target).st_nlink > 1:
        raise ValueError("hard-linked target")
    return target


def _opti_json_snapshot(path, max_size=4 << 20, kind=dict):
    _opti_plain_path(path)
    if _opti_is_reparse(path):
        raise ValueError("manifest link")
    with open(path, "rb") as f:
        before = os.fstat(f.fileno())
        if before.st_mode & 0o170000 != 0o100000 or before.st_nlink != 1 or before.st_size > max_size:
            raise ValueError("manifest invalid/too large/linked")
        raw = f.read(max_size + 1)
        after = os.fstat(f.fileno())
    identity = lambda st: (st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns)
    if len(raw) > max_size or len(raw) != before.st_size or identity(before) != identity(after):
        raise ValueError("manifest incomplete/changed")
    def pairs(items):
        result = {}
        for key, value in items:
            if key in result:
                raise ValueError("manifest duplicate key: " + key)
            result[key] = value
        return result
    def number(value):
        parsed = float(value)
        if not -float("inf") < parsed < float("inf"):
            raise ValueError("manifest nonfinite number")
        return parsed
    def constant(value):
        raise ValueError("manifest invalid constant: " + value)
    try:
        obj = json.loads(raw.decode("utf-8-sig"), object_pairs_hook=pairs, parse_float=number, parse_constant=constant)
    except (UnicodeError, RecursionError) as e:
        raise ValueError("manifest encoding/depth invalid") from e
    if not isinstance(obj, kind):
        raise ValueError("JSON top-level type is invalid")
    stack = [(obj, 0)]
    while stack:
        item, depth = stack.pop()
        if depth > 64:
            raise ValueError("manifest depth exceeded")
        if isinstance(item, dict):
            stack.extend((value, depth + 1) for value in item.values())
        elif isinstance(item, list):
            stack.extend((value, depth + 1) for value in item)
    return obj, raw


def _opti_manifest_owner(manifest):
    if not isinstance(manifest, dict):
        raise ValueError("manifest must be an object")
    if any(key.lower().replace("_", "") in ("owner", "ownership", "ownersession") for key in manifest):
        raise ValueError("manifest ownership extension is unconfirmed")
    for key in ("schema_version", "ManifestVersion"):
        if key in manifest and (type(manifest[key]) is not int or manifest[key] not in (1, 2)):
            raise ValueError("manifest schema is unsupported")


def _opti_manifest_items(parent, manifest):
    if "items" not in manifest:
        return {}
    items = manifest["items"]
    if not isinstance(items, list) or len(items) > 4096:
        raise ValueError("manifest item list is unconfirmed")
    result = {}
    for item in items:
        if not isinstance(item, dict) or type(item.get("had_original")) is not bool:
            raise ValueError("manifest item ownership is unconfirmed")
        rel = item.get("rel")
        identity = os.path.normcase(_safe_join(parent, rel))
        if identity in result:
            raise ValueError("manifest duplicate return debt")
        for field in ("source_sha256", "original_sha256", "installed_sha256"):
            digest = item.get(field)
            if digest is not None and (not isinstance(digest, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", digest)):
                raise ValueError("manifest item hash is unconfirmed")
        if not item.get("source_sha256"):
            raise ValueError("manifest source identity missing")
        if item["had_original"]:
            _safe_join(os.path.join(parent, "files"), item.get("backup"))
            if not item.get("original_sha256"):
                raise ValueError("manifest original identity missing")
        elif item.get("backup") or item.get("original_sha256"):
            raise ValueError("manifest original identity conflicts")
        if "touched" in item and type(item["touched"]) is not bool:
            raise ValueError("manifest intent is unconfirmed")
        result[identity] = item
    return result


def _opti_manifest_target(manifest, fields):
    targets = []
    for key in fields:
        if key not in manifest:
            continue
        value = manifest[key]
        if not isinstance(value, str) or not value.strip() or not os.path.isabs(value):
            raise ValueError("manifest target identity invalid")
        targets.append(_canonical_game_dir(value))
    if not targets or len(set(targets)) != 1:
        raise ValueError("manifest target identities conflict/missing")
    return targets[0]


def _opti_empty_pending(game_dir, pending, cleanup_root=None, power_current=None):
    # Only an explicit install may discard its known empty preparation. There
    # are no original files or touched targets in this narrow state.
    try:
        path = os.path.join(pending, "manifest.pending.json")
        m = _opti_load_json(path)
        _opti_manifest_owner(m)
        allowed = {"schema_version", "game_dir", "installed_at", "started_utc", "backend", "anti_cheat_risk_acknowledged",
                   "analysis", "source_version", "source_root", "inject", "state", "items"}
        if (set(m) - allowed or m.get("schema_version") != 2 or m.get("state") != "pending" or m.get("items") != [] or
                _opti_manifest_target(m, ("game_dir",)) != _canonical_game_dir(game_dir) or
                set(os.listdir(pending)) != {"files", "manifest.pending.json"} or os.listdir(os.path.join(pending, "files"))):
            return False
        _opti_retire_backup(pending, cleanup_root, power_current)
        return not os.path.lexists(pending)
    except (OSError, ValueError):
        return False


def _opti_load_json(path):
    return _opti_json_snapshot(path)[0]


def _opti_target_check(game_dir, cfg=None):
    if not os.path.isabs(game_dir) or not os.path.isdir(game_dir) or _opti_is_reparse(game_dir):
        raise ValueError("游戏目录无效或为重解析路径")
    _opti_plain_path(game_dir)
    game = _canonical_game_dir(game_dir)
    if os.path.dirname(game) == game or game == os.path.splitdrive(game)[0]:
        raise ValueError("不允许在磁盘根目录注入")
    protected = [_ymcc_backup_root(), _opti_client_root(), (cfg or {}).get("src_opti"),
                 (cfg or {}).get("src_patch"), (cfg or {}).get("client_base"), os.environ.get("SystemRoot"),
                 os.path.dirname(os.path.abspath(__file__))]
    protected.extend((cfg or {}).get("cache_roots") or [])
    if getattr(sys, "frozen", False):
        protected.append(os.path.dirname(sys.executable))
    for root in filter(None, protected):
        root = _canonical_game_dir(root)
        try:
            if os.path.commonpath((root, game)) in (root, game):
                raise ValueError("目标与系统、控制器或缓存/备份目录重叠")
        except ValueError as e:
            if "重叠" in str(e):
                raise


@contextmanager
def _opti_lock(game_dir):
    root = os.path.join(os.path.dirname(_ymcc_backup_root()), "optiscaler_locks")
    _opti_plain_path(root)
    os.makedirs(root, exist_ok=True)
    path = _safe_join(root, hashlib.sha256(_canonical_game_dir(game_dir).encode("utf-8")).hexdigest() + ".lock")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "a+b") as lock:
        if os.path.getsize(path) == 0:
            lock.write(b"0")
            lock.flush()
        lock.seek(0)
        acquired = False
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            acquired = True
            yield
        except OSError as e:
            if not acquired:
                raise ValueError("该游戏已有 OPT 事务正在执行，请稍后重试") from e
            raise
        finally:
            if acquired:
                lock.seek(0)
                if os.name == "nt":
                    msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
                else:
                    fcntl.flock(lock.fileno(), fcntl.LOCK_UN)
    # Do not unlink the inode: a waiting process may already have opened it.


def _opti_check_power(power_current):
    if power_current is not None and not power_current():
        raise RuntimeError("OPT_POWER_RETIRED")


def _opti_mutation(game_dir, cfg, dry, fn, *args, power_current=None):
    try:
        _opti_target_check(game_dir, cfg)
        if dry:
            return fn(game_dir, cfg, True, *args)
        _opti_check_power(power_current)
        with _opti_lock(game_dir):
            _opti_check_power(power_current)
            result = fn(game_dir, cfg, False, *args, power_current=power_current)
            if result.get("ok") and power_current is not None and not power_current():
                return {"ok": False, "msgs": ["OPT_POWER_RETIRED: 电源许可已失效，操作可能已提交；请先检查当前状态。"]}
            return result
    except Exception as e:
        return {"ok": False, "msgs": ["OptiScaler 已安全停止: " + str(e)]}


def _opti_atomic_restore(source, destination, expected, power_current=None):
    observed = _opti_restore_hash(destination)
    _opti_check_power(power_current)
    os.makedirs(os.path.dirname(destination), exist_ok=True)
    fd, temp = tempfile.mkstemp(prefix=".YeManCC-restore-", suffix=".tmp", dir=os.path.dirname(destination))
    os.close(fd)
    try:
        shutil.copy2(source, temp)
        if not expected or _sha256(temp) != expected:
            raise ValueError("还原文件校验失败")
        if _opti_restore_hash(destination) != observed:
            raise ValueError("restore target changed during copy")
        _opti_check_power(power_current)
        os.replace(temp, destination)
        if _sha256(destination) != expected:
            raise ValueError("还原后校验失败")
    finally:
        if os.path.exists(temp):
            os.remove(temp)


def _opti_shared_manifest(manifest, cfg):
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    created, overwritten, snapshots = [], [], []
    for item in manifest["items"]:
        rel = item["rel"]
        record = {"RelativePath": rel, "BackupRelativePath": item["backup"],
                  "ExistedBefore": item["had_original"], "PreInstallSha256": item["original_sha256"],
                  "PostInstallSha256": item["installed_sha256"]}
        (overwritten if item["had_original"] else created).append(record)
        snapshots.append({"RelativePath": rel, "Existed": item["had_original"], "Sha256": item["original_sha256"]})
    return {"ManifestVersion": 2, "OperationId": os.urandom(16).hex(), "OperationStatus": "committed",
            "StartedAtUtc": manifest["started_utc"], "FinishedAtUtc": now, "InstallDate": now,
            "InstalledGameDirectory": os.path.abspath(manifest["game_dir"]), "InjectionMethod": cfg["inject"],
            "IncludesOptiscaler": True, "OptiscalerVersion": cfg.get("opti_version"), "YmccBackend": manifest["backend"],
            "InstalledFiles": [r["RelativePath"] for r in created + overwritten],
            "BackedUpFiles": [r["RelativePath"] for r in overwritten], "InstalledDirectories": manifest["created_directories"],
            "FilesCreated": created, "FilesOverwritten": overwritten, "PreInstallKeyFiles": snapshots}


OPTI_RUNTIME_LOG = "OptiScaler.log"
OPTI_LOG_LINE = re.compile(rb"^\[\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?\] \[W\] ")


def _opti_runtime_log_state(path):
    """Recognize the official startup banner, never the file name alone."""
    def identity(s):
        # Windows stat and fstat can report different ctime for the same file.
        return s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_nlink

    initial = os.lstat(path)
    with open(path, "rb") as f:
        before = os.fstat(f.fileno())
        prefix = f.read(8192)
        after = os.fstat(f.fileno())
    observed = identity(before)
    if (observed != identity(initial) or observed != identity(after)
            or observed != identity(os.lstat(path)) or before.st_nlink != 1):
        raise ValueError("运行日志在检查期间变化: " + OPTI_RUNTIME_LOG)
    lines = prefix.splitlines()[:32]
    for first, divider, heading, link in zip(lines, lines[1:], lines[2:], lines[3:]):
        group = [OPTI_LOG_LINE.match(line) for line in (first, divider, heading, link)]
        if not all(group):
            continue
        version, rule, title, source = (m.string[m.end():] for m in group)
        if (re.fullmatch(rb"OptiScaler v\d+\.\d+\.\d+[\w .()+-]* loaded", version)
                and rule.startswith(b"----------") and rule.strip(b"-") == b""
                and title == b"OptiScaler is freely downloadable from"
                and re.fullmatch(rb"GitHub *: https://github\.com/optiscaler/OptiScaler/releases", source, re.I)):
            return observed, hashlib.sha256(prefix).digest()
    return None


def _opti_check_client_cleanup_scope(game_dir, plan):
    # OPT 1.0.8 removes these directories even if they predate its install.
    # Do not expose an existing game/mod directory to that cleanup.
    for rel in ("D3D12_Optiscaler", "Licenses", "plugins", "OptiScaler", "OptiScalerBackup"):
        if os.path.lexists(_safe_join(game_dir, rel)):
            raise ValueError("OPT 客户端卸载可能清理已有目录，请先备份或移走后重试: " + rel)
    deployed = {p["rel"].lower() for p in plan}
    for rel in ("OptiScaler.ini", OPTI_RUNTIME_LOG, "OptiScaler.dll", "setup_linux.sh", "setup_windows.bat",
                "!! README_EXTRACT ALL FILES TO GAME FOLDER !!.txt", "nvapi64.dll", "fakenvapi.ini", "fakenvapi.log",
                "fakenvapi.dll", "dlss-enabler.log", "dlssg_to_fsr3_amd_is_better.dll", "optiscaler_manifest.json"):
        # fakenvapi.ini is also swept after the client's restore pass.
        if rel.lower() in deployed and rel != "fakenvapi.ini":
            continue
        path = _safe_join(game_dir, rel)
        if os.path.lexists(path):
            if rel == OPTI_RUNTIME_LOG and os.path.isfile(path) and _opti_runtime_log_state(path):
                continue  # Do not touch an old runtime log during install or rollback.
            raise ValueError("OPT 客户端卸载可能清理已有文件，请先备份或移走后重试: " + rel)


def _optiscaler_install(game_dir, cfg, dry, backend="auto", acknowledge_anticheat=False, executable=None, *, power_current=None):
    return _opti_mutation(game_dir, cfg, dry, _optiscaler_install_locked, backend, acknowledge_anticheat, executable,
                          power_current=power_current)


def _optiscaler_install_locked(game_dir, cfg, dry, backend="auto", acknowledge_anticheat=False, executable=None, *, power_current=None):
    hard_missing = [item for item in (cfg.get("missing") or [])
                    if str(item).startswith("OptiScaler.dll")]
    if hard_missing:
        return {"ok": False, "msgs": ["缓存缺少: " + "、".join(hard_missing)]}
    if not os.path.isdir(game_dir):
        return {"ok": False, "msgs": ["游戏目录不存在: " + game_dir]}
    analysis = _optiscaler_analyze(game_dir, cfg)
    if not analysis.get("scan_complete", True):
        return {"ok": False, "msgs": analysis.get("missing") or ["游戏扫描不完整，拒绝注入"]}
    # This acknowledgement permits file deployment only. It never changes
    # anti-cheat, Steam launch options, services, or the game executable.
    if analysis.get("anti_cheat") and acknowledge_anticheat is not True:
        return {"ok": False, "anti_cheat": True, "requires_anti_cheat_confirmation": True,
                "msgs": ["检测到反作弊，请明确确认离线使用风险后再导入；游戏文件未修改"]}
    selected_backend = _optiscaler_normalize_backend(
        backend, {"available_backends": analysis.get("available_backends") or []})
    if not selected_backend:
        available = "、".join(OPTI_BACKEND_LABELS.get(v, v)
                              for v in (analysis.get("available_backends") or []))
        return {"ok": False, "msgs": ["未找到可用的 FSR/XeSS 运行库"
                                       + ("，当前可用: " + available if available else "")
                                       + "；游戏文件未修改"]}
    cfg = _opti_target_components(cfg, selected_backend, analysis, executable)
    slot = _opti_card_slot(game_dir, executable) if executable else None
    if executable and not slot:
        raise ValueError("未找到本次 EXE 的 OPT 游戏卡片，游戏文件未修改")
    if _find_client_backup(game_dir, slot):
        return {"ok": False, "msgs": ["该游戏已有 OPT 安装备份，请先选择卸载并还原"]}
    for root in cfg.get("cache_roots") or []:
        for version in OPTI_SUPPORTED_VERSIONS["OptiScaler"]:
            old = os.path.join(root, "OptiScaler", version, "OptiScaler.dll")
            old_hash = _sha256(old)
            if old_hash and old_hash == _sha256(os.path.join(game_dir, "dxgi.dll")):
                return {"ok": False, "msgs": ["发现没有 YMCC 记录的 OptiScaler，拒绝将注入库当原件备份；请先还原"]}
    plan = _optiscaler_plan(game_dir, cfg, selected_backend, analysis)
    missing = [p["src"] for p in plan if not os.path.isfile(p["src"])]
    if missing or not plan:
        return {"ok": False, "msgs": ["OptiScaler 安装计划为空或源文件缺失"] + missing}
    if slot:
        _opti_check_client_cleanup_scope(game_dir, plan)
    bdir = slot or _ymcc_backup_dir(game_dir)
    ymanifest = os.path.join(bdir, "manifest.json")
    if any(os.path.isfile(os.path.join(path, "manifest.json"))
           for path in _ymcc_backup_candidates(game_dir)):
        return {"ok": False, "msgs": ["该游戏已有 YeManCC 安装记录，请先卸载后再安装新版本"]}
    if any(os.path.lexists(path) for path in _ymcc_backup_candidates(game_dir)):
        return {"ok": False, "msgs": ["YeManCC 备份目录存在但清单缺失，已拒绝覆盖以保护原文件"]}
    legacy_pending = _ymcc_backup_dir(game_dir) + ".pending"
    shared_pending = _opti_shared_pending(game_dir)
    pending = shared_pending if slot else legacy_pending
    cleanup_root = os.path.dirname(shared_pending) if slot else None
    other = legacy_pending if slot else shared_pending
    if os.path.lexists(other):
        raise ValueError("发现其它未完成的安装事务，请先选择卸载并还原")
    _opti_plain_path(pending)
    if os.path.lexists(pending) and (dry or not _opti_empty_pending(game_dir, pending, cleanup_root, power_current)):
        return {"ok": False, "msgs": ["发现未完成的安装事务，已保留备份并拒绝覆盖: " + pending]}
    if dry:
        return {"ok": True, "dry": True, "count": len(plan),
                "plan": [p["rel"] for p in plan],
                "backend": selected_backend,
                "components": {"fsr_sdk_extras": cfg.get("fsr_sdk_extras"), "patcher": cfg.get("patch_version")},
                "analysis": analysis,
                "source": cfg.get("source_root"),
                "version": _optiscaler_source_version(cfg)}

    _opti_check_power(power_current)
    pending_confirmed = None
    published = False
    try:
        parent = os.path.dirname(bdir)
        _opti_plain_path(parent)
        _opti_check_power(power_current)
        os.makedirs(parent, exist_ok=True)
        if os.path.exists(pending):
            return {"ok": False, "msgs": ["发现未完成的安装事务，已保留备份并拒绝覆盖: " + pending]}
        files_dir = os.path.join(pending, "files")
        manifest = {"schema_version": 2, "game_dir": game_dir,
                    "installed_at": time.strftime("%Y-%m-%d %H:%M:%S"),
                    "backend": selected_backend,
                    "anti_cheat_risk_acknowledged": bool(analysis.get("anti_cheat")) and acknowledge_anticheat is True,
                    "analysis": analysis,
                    "source_version": _optiscaler_source_version(cfg),
                    "source_root": cfg.get("source_root"),
                    "inject": cfg["inject"], "state": "pending", "items": []}
        if slot:
            manifest["started_utc"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        os.makedirs(os.path.dirname(pending), exist_ok=True)
        os.mkdir(pending)
        os.mkdir(files_dir)
        _write_json_file(os.path.join(pending, "manifest.pending.json"), manifest)
        pending_confirmed = json.loads(json.dumps(manifest))
    except Exception as e:
        _olog("install transaction preparation failed", e)
        try:
            _opti_empty_pending(game_dir, pending, cleanup_root)
        except Exception:
            pass
        return {"ok": False, "msgs": ["准备安装事务失败: " + str(e)]}
    written = 0
    touched = []
    try:
        # Only remove deployment directories absent before this transaction.
        created_dirs = set()
        for p in plan:
            parent = ntpath.dirname(p["rel"])
            while parent:
                if not os.path.isdir(_safe_join(game_dir, parent)):
                    created_dirs.add(parent)
                parent = ntpath.dirname(parent)
        manifest["created_directories"] = sorted(created_dirs, key=lambda rel: (len(rel), rel.lower()))
        # 先完整备份并校验全部原文件，期间不覆盖游戏目录。
        for index, p in enumerate(plan):
            _opti_check_power(power_current)
            dst = _safe_join(game_dir, p["rel"])
            exists = os.path.exists(dst)
            if exists and not os.path.isfile(dst):
                raise RuntimeError("目标不是普通文件: " + p["rel"])
            had_original = bool(exists)
            bak_rel = None
            original_sha256 = None
            if had_original:
                bak_rel = "%04d_%s" % (index, p["rel"].replace("\\", "__").replace("/", "__"))
                bak_path = os.path.join(files_dir, bak_rel)
                shutil.copy2(dst, bak_path)
                original_sha256 = _sha256(dst)
                if not original_sha256 or _sha256(bak_path) != original_sha256:
                    raise RuntimeError("原文件备份校验失败: " + p["rel"])
            source_sha256 = _sha256(p["src"])
            if not source_sha256:
                raise RuntimeError("源文件不可读取: " + p["src"])
            pin = cfg["component_pins"].get(p["src"])
            if pin and source_sha256 != pin:
                raise RuntimeError("可选组件在确认后发生变化: " + p["rel"])
            if (cfg.get("opti_version") == OPTI_FSR_412_RELEASE
                    and p["rel"].lower() == OPTI_FSR_412_DX12_SR
                    and source_sha256 != OPTI_FSR_412_DX12_SHA256):
                raise RuntimeError("正式版 DX12 超分 DLL 在确认后发生变化，拒绝导入: " + p["rel"])
            manifest["items"].append({"rel": p["rel"], "had_original": had_original,
                                       "backup": bak_rel, "original_sha256": original_sha256,
                                       "source_sha256": source_sha256, "touched": False})
        _opti_check_power(power_current)
        _write_json_file(os.path.join(pending, "manifest.pending.json"), manifest)
        pending_confirmed = json.loads(json.dumps(manifest))

        manifest["prepared"] = True
        _opti_check_power(power_current)
        _write_json_file(os.path.join(pending, "manifest.pending.json"), manifest)
        pending_confirmed = json.loads(json.dumps(manifest))
        # Copy through a same-directory temporary file, then atomically replace.
        for index, p in enumerate(plan):
            _opti_check_power(power_current)
            dst = _safe_join(game_dir, p["rel"])
            item = manifest["items"][index]
            current_hash = _sha256(dst)
            if (item["had_original"] and current_hash != item["original_sha256"]) or (not item["had_original"] and os.path.lexists(dst)):
                raise ValueError("目标在备份后被其它程序改动: " + p["rel"])
            # Persist intent BEFORE replacement so a killed process is recoverable.
            item["touched"] = True
            _write_json_file(os.path.join(pending, "manifest.pending.json"), manifest)
            pending_confirmed = json.loads(json.dumps(manifest))
            d = os.path.dirname(dst)
            if d:
                os.makedirs(d, exist_ok=True)
            fd, tmp_dst = tempfile.mkstemp(prefix=".YeManCC-", suffix=".tmp", dir=d or None)
            os.close(fd)
            try:
                shutil.copy2(p["src"], tmp_dst)
                expected = manifest["items"][index]["source_sha256"]
                if _sha256(tmp_dst) != expected:
                    raise RuntimeError("写入前校验失败: " + p["rel"])
                _opti_check_power(power_current)
                os.replace(tmp_dst, dst)
                # Mark the destination before the post-write verification so
                # even a verification failure can restore this file.
                touched.append((dst, manifest["items"][index]))
            finally:
                if os.path.exists(tmp_dst):
                    try:
                        os.remove(tmp_dst)
                    except Exception:
                        pass
            if _sha256(dst) != expected:
                raise RuntimeError("写入后校验失败: " + p["rel"])
            written += 1

        _opti_check_power(power_current)
        configured = _optiscaler_configure_backend(game_dir, selected_backend, analysis, cfg, power_current)
        if not configured.get("ok"):
            raise RuntimeError("后端配置失败: " + "；".join(configured.get("msgs") or []))
        manifest["backend_config"] = configured.get("values") or {}

        for item in manifest["items"]:
            item["installed_sha256"] = _sha256(_safe_join(game_dir, item["rel"]))
            if not item["installed_sha256"]:
                raise ValueError("提交前文件丢失: " + item["rel"])
        manifest["state"] = "committed"
        committed = _opti_shared_manifest(manifest, cfg) if slot else manifest
        _opti_check_power(power_current)
        _write_json_file(os.path.join(pending, "manifest.json"), committed)
        if slot:
            if _opti_card_slot(game_dir, executable) != slot or os.path.lexists(slot):
                raise ValueError("OPT 卡片或备份槽在安装期间变化，停止提交")
            _opti_check_power(power_current)
            os.rename(pending, bdir)  # Windows rename refuses an existing destination.
        else:
            _opti_check_power(power_current)
            os.replace(pending, bdir)
        published = not os.path.lexists(pending)
        if not published or _opti_load_json(ymanifest) != committed:
            raise ValueError("committed directory publication unconfirmed")
    except Exception as e:
        _olog("install transaction failed", e)
        if published:
            return {"ok": False, "msgs": ["安装已提交但备份回读未确认，已保留文件及备份；请勿重复安装: " + str(e)]}
        rollback_errors = []
        for dst, item in reversed(touched):
            try:
                dst = _safe_join(game_dir, item["rel"])
                current = _opti_restore_hash(dst)
                if current and current not in (item.get("original_sha256"), item.get("source_sha256")) and item["rel"].lower() not in ("optiscaler.ini", "fakenvapi.ini"):
                    raise ValueError("回滚目标已被其它程序改变，保留文件和备份")
                if item.get("had_original") and item.get("backup"):
                    _opti_atomic_restore(_safe_join(files_dir, item["backup"]), dst, item["original_sha256"])
                elif os.path.isfile(dst):
                    os.remove(dst)
                    if os.path.lexists(dst):
                        raise ValueError("rollback delete acknowledgement mismatch")
            except Exception as rollback_error:
                rollback_errors.append(item.get("rel", dst) + ": " + str(rollback_error))
        # A partial rollback must retain all original backups for recovery.
        if not rollback_errors:
            try:
                # Keep any corrupt/future/foreign replacement and its originals.
                recorded = _opti_load_json(os.path.join(pending, "manifest.pending.json"))
                if pending_confirmed is not None and recorded == pending_confirmed:
                    _opti_retire_backup(pending, cleanup_root)
            except (OSError, ValueError):
                pass
        msg = "OptiScaler 安装事务失败，" + ("回滚未完成: " if rollback_errors else "已回滚: ") + str(e)
        if rollback_errors:
            manifest["state"] = "rollback_incomplete"
            try:
                _write_json_file(os.path.join(pending, "manifest.pending.json"), manifest)
            except (OSError, ValueError):
                pass
            msg += "；回滚异常（原件备份已保留于 " + pending + "）: " + "、".join(rollback_errors)
        return {"ok": False, "msgs": [msg], "written": written}
    warnings = list(cfg.get("warnings") or []) + configured.get("warnings", [])
    if analysis.get("anti_cheat"):
        warnings.append("检测到反作弊：已按本次风险确认部署 OPT，未执行绕过；不保证加载/插帧或联机安全，请自行使用已确认的离线方式启动。")
    return {"ok": True, "written": written, "anti_cheat": bool(analysis.get("anti_cheat")), "warnings": warnings, "backup": bdir,
            "backend": selected_backend, "analysis": analysis,
            "components": {"fsr_sdk_extras": cfg.get("fsr_sdk_extras"), "patcher": cfg.get("patch_version")},
            "source": cfg.get("source_root"),
            "version": manifest["source_version"]}

def _find_client_backup(game_dir, slot=None):
    """A named target slot remains debt even if its manifest is missing/invalid."""
    bdir = os.path.join(_opti_client_root(), "Backups")
    if not os.path.isdir(bdir):
        return None
    _opti_plain_path(bdir)
    target = _canonical_game_dir(game_dir)
    target_hash = hashlib.sha256(target.encode("utf-8")).hexdigest()[:8]
    official_hash = os.path.basename(_opti_client_slot(game_dir)).rsplit("_", 1)[-1]
    matches = []
    for index, entry in enumerate(os.scandir(bdir)):
        if index >= 20000:
            raise ValueError("OPT 备份目录超过检查上限")
        named_target = (entry.name.lower().endswith(("_" + target_hash, "_" + official_hash)) or
                        (slot and _canonical_game_dir(entry.path) == _canonical_game_dir(slot)))
        if not entry.is_dir(follow_symlinks=False) or _opti_is_reparse(entry.path):
            if named_target:
                raise ValueError("目标客户端备份路径无效，已保留归属未知的账本")
            continue
        mfp = os.path.join(entry.path, "manifest.json")
        if not os.path.isfile(mfp):
            if named_target:
                raise ValueError("目标客户端备份缺少清单，已保留原件并拒绝覆盖")
            continue
        m = None
        try:
            m = _opti_load_json(mfp)
            if m.get("ComponentId"):
                if named_target:
                    raise ValueError("目标备份槽为独立组件")
                continue
            gd = _opti_manifest_target(m, ("InstalledGameDirectory", "GameDirectory", "game_dir"))
        except (OSError, ValueError) as e:
            aliases_target = isinstance(m, dict) and any(
                isinstance(m.get(key), str) and os.path.isabs(m[key]) and _canonical_game_dir(m[key]) == target
                for key in ("InstalledGameDirectory", "GameDirectory", "game_dir"))
            if named_target or aliases_target:
                raise ValueError("目标客户端备份清单损坏/身份未知，请先在客户端恢复") from e
            continue
        if named_target and gd != target:
            raise ValueError("客户端备份槽与目标身份不一致，已保留并拒绝覆盖")
        if gd == target:
            matches.append((m, entry.path))
    if len(matches) > 1:
        raise ValueError("发现多个目标客户端备份，拒绝猜测原件")
    return matches[0] if matches else None


def _optiscaler_uninstall_untracked(game_dir, cfg, dry):
    # Official runtime DLLs can be shipped by the game with IDENTICAL hashes.
    # Without ownership/backup records, never delete them based on cache equality.
    return {"ok": False, "via": "untracked", "removed": 0, "restored": 0,
            "dry": dry, "actions": [], "msgs": ["没有可靠的安装/原件备份记录，未删除任何游戏文件；请使用 OPT 客户端或游戏校验还原"]}


def _opti_restore_hash(path):
    if not os.path.lexists(path):
        return None
    if not os.path.isfile(path):
        raise ValueError("恢复目标/原件不是普通文件: " + path)
    digest = _sha256(path)
    if not digest:
        raise ValueError("无法读取恢复目标/原件，拒绝删除: " + path)
    return digest


def _opti_ymcc_restore_plan(game_dir, bdir, manifest, recovery=False):
    _opti_manifest_owner(manifest)
    schema = manifest.get("schema_version", 1)
    if type(schema) is not int or schema not in (1, 2):
        raise ValueError("unsupported YMCC schema")
    if _opti_is_reparse(bdir) or _opti_manifest_target(manifest, ("game_dir",)) != _canonical_game_dir(game_dir):
        raise ValueError("备份目标不一致或为链接")
    items = manifest.get("items")
    if not isinstance(items, list) or not items or len(items) > 4096:
        raise ValueError("备份清单 items 无效/为空")
    if recovery:
        if manifest.get("schema_version") != 2 or manifest.get("prepared") is not True or manifest.get("state") not in ("pending", "rollback_incomplete"):
            raise ValueError("中断清单不具备完整恢复标记，请保留备份并人工处理")
    elif manifest.get("state") != "committed":
        raise ValueError("安装未提交，请先恢复中断事务")
    seen, prepared = set(), []
    for item in items:
        if not isinstance(item, dict) or type(item.get("had_original")) is not bool:
            raise ValueError("备份条目类型不正确")
        for key in ("original_sha256", "source_sha256", "installed_sha256"):
            value = item.get(key)
            if value is not None and (not isinstance(value, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", value)):
                raise ValueError("manifest hash type/format invalid")
        if not item.get("source_sha256") or (item["had_original"] and not item.get("original_sha256")):
            raise ValueError("manifest original/source hash missing")
        if not item["had_original"] and (item.get("backup") or item.get("original_sha256")):
            raise ValueError("manifest original identity conflicts")
        if recovery and type(item.get("touched")) is not bool:
            raise ValueError("manifest touched is not boolean")
        if "touched" in item and type(item["touched"]) is not bool:
            raise ValueError("manifest touched type invalid")
        if schema == 2 and not recovery and not item.get("installed_sha256"):
            raise ValueError("committed manifest installed hash missing")
        rel = item.get("rel")
        dst = _safe_join(game_dir, rel)
        key = os.path.normcase(dst)
        if key in seen:
            raise ValueError("清单目标重复: " + str(rel))
        seen.add(key)
        if os.path.exists(dst) and not os.path.isfile(dst):
            raise ValueError("目标不是文件: " + rel)
        bak, original = None, None
        if item["had_original"]:
            bak = _safe_join(os.path.join(bdir, "files"), item.get("backup"))
            original = _opti_restore_hash(bak)
            if not original or original != item["original_sha256"].lower():
                raise ValueError("原件备份缺失/校验失败: " + rel)
        if recovery and not item.get("touched"):
            continue
        current = _opti_restore_hash(dst)
        if current and current != original and rel.lower() not in ("optiscaler.ini", "fakenvapi.ini"):
            expected = item.get("installed_sha256") or item.get("source_sha256")
            if not expected or current != expected:
                raise ValueError("安装后文件已被其它程序改变，已保留: " + rel)
        prepared.append({"rel": rel, "dst": dst, "backup": bak, "hash": original, "current_sha256": current})
    return prepared


def _opti_client_restore_plan(game_dir, cdir, m):
    _opti_manifest_owner(m)
    if type(m.get("ManifestVersion")) is not int or m["ManifestVersion"] not in (1, 2):
        raise ValueError("client manifest version unconfirmed")
    status = m.get("OperationStatus")
    target = _opti_manifest_target(m, ("InstalledGameDirectory", "GameDirectory", "game_dir"))
    if (not isinstance(status, str) or status.lower() != "committed" or _opti_is_reparse(cdir)
            or target != _canonical_game_dir(game_dir)):
        raise ValueError("客户端安装记录未提交、目标不一致或路径为链接，请在客户端恢复")
    _opti_plain_path(cdir)
    installed = m.get("InstalledFiles", [])
    backed = m.get("BackedUpFiles", [])
    overwritten = m.get("FilesOverwritten", [])
    created = m.get("FilesCreated", [])
    snapshots = m.get("PreInstallKeyFiles", [])
    if any(not isinstance(x, list) or len(x) > 4096 for x in (installed, backed, overwritten, created, snapshots)):
        raise ValueError("客户端清单列表无效")
    for group in (installed, backed):
        keys = [os.path.normcase(_safe_join(game_dir, rel)) for rel in group]
        if len(keys) != len(set(keys)):
            raise ValueError("client manifest duplicate file identity")
    records, originals, absent, original_hashes, paths = {}, set(), set(), {}, {}

    def key(rel):
        k = os.path.normcase(_safe_join(game_dir, rel))
        paths.setdefault(k, rel)  # Windows paths are case-insensitive in every list.
        return k

    def digest(value):
        if value is None or value == "":
            return None
        if not isinstance(value, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", value):
            raise ValueError("客户端 SHA256 格式无效")
        return value.lower()

    for rel in installed:
        key(rel)
    for group, existed in ((overwritten, True), (created, False)):
        for rec in group:
            if not isinstance(rec, dict) or rec.get("ExistedBefore") is not existed:
                raise ValueError("客户端文件记录无效/分类不一致")
            k = key(rec.get("RelativePath"))
            if k in records:
                raise ValueError("客户端文件记录重复")
            records[k] = rec
            digest(rec.get("PostInstallSha256"))
            original_hashes[k] = digest(rec.get("PreInstallSha256"))
            (originals if existed else absent).add(k)
    originals.update(key(rel) for rel in backed)
    seen_snapshots = set()
    for rec in snapshots:
        if not isinstance(rec, dict) or type(rec.get("Existed")) is not bool:
            raise ValueError("客户端原件快照无效")
        k = key(rec.get("RelativePath"))
        if k in seen_snapshots:
            raise ValueError("客户端原件快照重复")
        seen_snapshots.add(k)
        # Snapshots are evidence for tracked files, not an instruction to
        # restore/delete every key file the client happened to inspect.
        (originals if rec["Existed"] else absent).add(k)
        expected = digest(rec.get("Sha256"))
        if expected and original_hashes.get(k) and original_hashes[k] != expected:
            raise ValueError("客户端原件哈希记录矛盾")
        if expected:
            original_hashes[k] = expected
    if originals & absent:
        raise ValueError("客户端原件存在性记录矛盾")
    # key() added snapshots for normalization; only deploy/backup lists own files.
    tracked = {os.path.normcase(_safe_join(game_dir, rel)) for rel in installed + backed}
    tracked.update(records)
    if not tracked:
        raise ValueError("客户端清单为空，拒绝报告虚假卸载成功")
    prepared = []
    for k, rel in paths.items():
        if k not in tracked:
            continue
        dst = _safe_join(game_dir, rel)
        rec = records.get(k, {})
        bak = _safe_join(os.path.join(cdir, "files"), rec.get("BackupRelativePath") or rel)
        original_hash = _opti_restore_hash(bak)
        if os.path.exists(dst) and not os.path.isfile(dst):
            raise ValueError("客户端目标变为目录: " + rel)
        if original_hash:
            if k in absent:
                raise ValueError("客户端新建文件出现未知原件备份: " + rel)
            expected = original_hashes.get(k)
            if not expected or original_hash != expected:
                raise ValueError("客户端原件校验失败: " + rel)
        elif k in originals or k not in absent:
            raise ValueError("客户端原件缺失/归属不明，停止删除: " + rel)
        current = _opti_restore_hash(dst)
        expected = digest(rec.get("PostInstallSha256"))
        if current and current != original_hash and rel.lower() not in ("optiscaler.ini", "fakenvapi.ini"):
            if not expected or current != expected:
                raise ValueError("客户端安装文件已改变/缺少安装哈希，已保留: " + rel)
        prepared.append({"rel": rel, "dst": dst, "backup": bak if original_hash else None,
                         "hash": original_hash, "current_sha256": current})
    return prepared


def _opti_apply_restore(game_dir, prepared, dry, created_dirs=None, runtime_log=False, power_current=None):
    created_dirs = created_dirs or []
    if not isinstance(created_dirs, list) or len(created_dirs) > 4096:
        raise ValueError("创建目录清单无效")
    # Validate all directory records before restoring any file.
    directories = [_safe_join(game_dir, rel) for rel in created_dirs]
    actions, failures, removed, restored = [], [], 0, 0
    warnings = []
    log_state = None
    names = {item["rel"].lower() for item in prepared}
    if runtime_log and OPTI_RUNTIME_LOG.lower() not in names and "optiscaler.ini" in names:
        try:
            log_path = _safe_join(game_dir, OPTI_RUNTIME_LOG)
            if os.path.lexists(log_path):
                log_state = _opti_runtime_log_state(log_path) if os.path.isfile(log_path) else None
                if log_state is None:
                    warnings.append("已保留来源未确认的运行日志: " + OPTI_RUNTIME_LOG)
        except (OSError, ValueError):
            warnings.append("无法安全检查运行日志，已保留: " + OPTI_RUNTIME_LOG)
    for item in prepared:
        rel = item["rel"]
        try:
            dst = _safe_join(game_dir, rel)
            current = _opti_restore_hash(dst)
            # Keep restore retries idempotent, but never delete/overwrite a new
            # binary written by a game updater after the preflight validation.
            if current != item["current_sha256"] and current != item["hash"]:
                raise ValueError("还原目标在检查后发生变化，已保留")
            if item["backup"]:
                actions.append("restore " + rel)
                if not dry:
                    _opti_atomic_restore(item["backup"], dst, item["hash"], power_current)
                    restored += 1
            elif os.path.isfile(dst):
                actions.append("delete " + rel)
                if not dry:
                    _opti_check_power(power_current)
                    os.remove(dst)
                    if os.path.lexists(dst):
                        raise ValueError("delete acknowledgement mismatch")
                    removed += 1
        except (OSError, ValueError) as e:
            failures.append(rel + ": " + str(e))
    if log_state and not failures:
        try:
            if not dry:
                log_path = _safe_join(game_dir, OPTI_RUNTIME_LOG)
                if os.path.lexists(log_path):
                    if _opti_runtime_log_state(log_path) != log_state:
                        raise ValueError("运行日志在还原期间变化，已保留")
                    _opti_check_power(power_current)
                    os.remove(log_path)
                    if os.path.lexists(log_path):
                        raise ValueError("运行日志删除未确认")
                    removed += 1
            actions.append("delete " + OPTI_RUNTIME_LOG)
        except (OSError, ValueError) as e:
            failures.append(OPTI_RUNTIME_LOG + ": " + str(e))
    if not dry and not failures:
        # Legacy manifests without directory ownership leave empty folders alone.
        # Never recursively remove game directories.
        for dd in sorted(set(directories), key=lambda path: len(path), reverse=True):
            try:
                dd = _safe_join(game_dir, os.path.relpath(dd, game_dir))
                if os.path.isdir(dd) and not os.listdir(dd):
                    _opti_check_power(power_current)
                    os.rmdir(dd)
            except (OSError, ValueError) as e:
                failures.append(dd + ": " + str(e))
    result = {"ok": not failures, "removed": removed, "restored": restored,
              "dry": dry, "actions": actions, "msgs": failures}
    if warnings:
        result["warnings"] = warnings
    return result


def _optiscaler_uninstall(game_dir, cfg, dry, executable=None, *, power_current=None):
    return _opti_mutation(game_dir, cfg, dry, _optiscaler_uninstall_locked, executable, power_current=power_current)


def _opti_client_backup_owned(cdir, prepared):
    if set(os.listdir(cdir)) - {"files", "manifest.json", "manifest.pending.json"}:
        return False
    expected = {os.path.normcase(item["backup"]) for item in prepared if item["backup"]}
    actual = set()
    def raise_walk_error(error):
        raise error
    for current, dirs, files in os.walk(os.path.join(cdir, "files"), onerror=raise_walk_error):
        for name in dirs + files:
            if _opti_is_reparse(os.path.join(current, name)):
                return False
        actual.update(os.path.normcase(os.path.join(current, name)) for name in files)
    return actual == expected


def _optiscaler_uninstall_locked(game_dir, cfg, dry, executable=None, *, power_current=None):
    ybdir = _find_ymcc_backup_dir(game_dir)
    shared = _opti_shared_pending(game_dir)
    pendings = [path for path in (_ymcc_backup_dir(game_dir) + ".pending", shared) if os.path.lexists(path)]
    if len(pendings) > 1 or (pendings and (ybdir or _find_client_backup(game_dir))):
        raise ValueError("发现多个还原记录，已保留文件及备份，拒绝猜测归属")
    if pendings:
        pending = pendings[0]
        # Recover the original state, not another installation, from durable intent.
        manifest_path = os.path.join(pending, "manifest.pending.json")
        if not os.path.isfile(manifest_path):
            raise ValueError("发现中断备份但没有恢复清单，已保留")
        observed = _sha256(manifest_path)
        m = _opti_load_json(manifest_path)
        prepared = _opti_ymcc_restore_plan(game_dir, pending, m, recovery=True)
        if not observed or _sha256(manifest_path) != observed:
            raise ValueError("recovery manifest changed before apply")
        result = _opti_apply_restore(game_dir, prepared, dry, m.get("created_directories", []), power_current=power_current)
        result.update(via="pending_recovery", backend=m.get("backend"))
        if result["ok"] and not dry:
            if _sha256(manifest_path) != observed:
                raise ValueError("recovery manifest changed before clear")
            _opti_retire_backup(pending, os.path.dirname(shared) if pending == shared else None, power_current)
        return result
    if ybdir:
        if _find_client_backup(game_dir):
            raise ValueError("同时发现旧 YMCC 和 OPT 客户端备份，已保留文件及备份，拒绝猜测归属")
        manifest_path = os.path.join(ybdir, "manifest.json")
        observed = _sha256(manifest_path)
        m = _opti_load_json(manifest_path)
        prepared = _opti_ymcc_restore_plan(game_dir, ybdir, m)
        if not observed or _sha256(manifest_path) != observed:
            raise ValueError("manifest changed before apply")
        result = _opti_apply_restore(game_dir, prepared, dry, m.get("created_directories", []), runtime_log=True,
                                     power_current=power_current)
        result.update(via="yemancc", backend=m.get("backend"))
        if result["ok"] and not dry:
            if _sha256(manifest_path) != observed:
                raise ValueError("manifest changed before clear")
            _opti_retire_backup(ybdir, power_current=power_current)
        return result
    slot = _opti_card_slot(game_dir, executable) if executable else None
    found = _find_client_backup(game_dir, slot)
    if found:
        m, cdir = found
        manifest_path = os.path.join(cdir, "manifest.json")
        observed = _sha256(manifest_path)
        if not observed or _opti_load_json(manifest_path) != m:
            raise ValueError("client discovery identity changed")
        prepared = _opti_client_restore_plan(game_dir, cdir, m)
        if _sha256(manifest_path) != observed:
            raise ValueError("client manifest changed before apply")
        log_preexisted = any(r["Existed"] and r["RelativePath"].lower() == OPTI_RUNTIME_LOG.lower()
                             for r in m.get("PreInstallKeyFiles", []))
        result = _opti_apply_restore(game_dir, prepared, dry, m.get("InstalledDirectories", []), runtime_log=not log_preexisted,
                                     power_current=power_current)
        result["via"] = "optiscalerclient"
        # Retire only a slot proven by the card or the official same-directory
        # key, and only after all tracked files were restored and verified.
        known_slots = (_opti_client_slot(game_dir), slot)
        if result["ok"] and not dry and any(s and _canonical_game_dir(s) == _canonical_game_dir(cdir) for s in known_slots):
            if _sha256(manifest_path) != observed or (slot and _opti_card_slot(game_dir, executable) != slot):
                raise ValueError("文件已还原，但 OPT 卡片或备份在清理前发生变化，已保留备份")
            if not _opti_client_backup_owned(cdir, prepared):
                result.setdefault("warnings", []).append("文件已还原；OPT 备份含未知内容，未清理原备份。")
                return result
            staging = os.path.dirname(shared)
            _opti_plain_path(staging)
            _opti_check_power(power_current)
            os.makedirs(staging, exist_ok=True)
            retired = os.path.join(staging, os.path.basename(cdir) + ".restored-" + os.urandom(8).hex())
            _opti_check_power(power_current)
            os.rename(cdir, retired)
            try:
                _opti_remove_backup(retired, staging)
            except (OSError, ValueError) as e:
                _olog("retired backup cleanup incomplete", e)
        elif result["ok"] and not dry:
            result.setdefault("warnings", []).append("文件已还原；备份槽与当前卡片未能匹配，原备份已保留。")
        return result
    return _optiscaler_uninstall_untracked(game_dir, cfg, dry)


def _opti_inherited_power_check(value):
    if os.name != "nt" or not re.fullmatch(r"[1-9][0-9]{0,19}", value):
        raise ValueError("invalid OPT power event")
    handle = int(value)
    if handle >= (1 << (8 * ctypes.sizeof(ctypes.c_void_p))) - 1:
        raise ValueError("invalid OPT power event")
    wait = ctypes.WinDLL("kernel32", use_last_error=True).WaitForSingleObject
    wait.argtypes = (ctypes.c_void_p, ctypes.c_uint32)
    wait.restype = ctypes.c_uint32
    # Borrow the inherited SYNCHRONIZE-only handle until process exit.
    return lambda: wait(handle, 0) == 258


def optiscaler_cmd(argv, dry=False):
    try:
        if len(argv) < 2:
            raise ValueError("usage: optiscaler <analyze|status|install|uninstall> <game_dir> [--game-exe path] [--backend fsr|xess] [--acknowledge-anticheat-risk] [--dry-run]")
        sub, game_dir, backend = str(argv[0]).lower(), argv[1], "auto"
        acknowledge_anticheat = False
        executable = None
        power_current = None
        if sub not in ("analyze", "status", "install", "uninstall"):
            raise ValueError("unknown optiscaler subcommand: " + sub)
        i = 2
        while i < len(argv):
            arg = argv[i]
            if arg == "--dry-run":
                dry = True
            elif arg == "--acknowledge-anticheat-risk" and sub == "install":
                acknowledge_anticheat = True
            elif arg == "--game-exe" and sub in ("install", "uninstall") and i + 1 < len(argv) and executable is None:
                i += 1
                executable = argv[i]
            elif arg == "--backend" and i + 1 < len(argv):
                i += 1
                backend = argv[i]
            elif str(arg).startswith("--backend="):
                backend = str(arg).split("=", 1)[1]
            elif str(arg).startswith("--ymcc-power-event=") and sub in ("install", "uninstall") and power_current is None:
                power_current = _opti_inherited_power_check(str(arg).split("=", 1)[1])
            else:
                raise ValueError("unknown/incomplete optiscaler option: " + str(arg))
            i += 1
        if backend not in ("auto", "fsr", "xess"):
            raise ValueError("unsupported backend: " + backend)
        _opti_check_power(power_current)
        cfg = _optiscaler_cfg()
        if sub == "analyze":
            payload = _optiscaler_analyze(game_dir, cfg)
        elif sub == "status":
            if not os.path.isdir(game_dir):
                raise ValueError("游戏目录不存在: " + game_dir)
            st = _optiscaler_status(game_dir, cfg)
            payload = dict(st, ok=not bool(st.get("msgs")), available_backends=cfg.get("available_backends") or [], source=cfg.get("source_root"))
            payload.setdefault("version", _optiscaler_source_version(cfg))
        elif sub == "install":
            payload = _optiscaler_install(game_dir, cfg, dry, backend, acknowledge_anticheat, executable,
                                          power_current=power_current)
        else:
            payload = _optiscaler_uninstall(game_dir, cfg, dry, executable, power_current=power_current)
    except Exception as e:
        payload = {"ok": False, "msgs": ["OptiScaler 已安全停止: " + str(e)]}
    print(json.dumps(payload, ensure_ascii=True))
    return 0 if payload.get("ok") else 7

# ==========================================================================
# Daemon 常驻模式 — 安全双向命名管道。
# 仅由受信任 YeManCC.exe 客户端请求 ping/set/quit；每次 set 等待真实硬件 rc。
# 单例 mutex 在打开 PawnIO 前获取，禁止并发实例互杀或强杀在途硬件事务。
# ==========================================================================


class _DaemonSecurityAttributes(ctypes.Structure):
    _fields_ = [
        ("nLength", ctypes.c_ulong),
        ("lpSecurityDescriptor", ctypes.c_void_p),
        ("bInheritHandle", ctypes.c_int),
    ]


def _daemon_amd_gate_call(func):
    """daemon AMD 常驻句柄操作也必须持有 Global\\Access_PCI。"""
    gate = _SmuGate()
    if not gate.acquired:
        log("  [daemon gate] 未获取 SMU 互斥体, 拒绝操作")
        return 6
    with gate:
        return func()


DAEMON_PIPE_NAME = r"\\.\pipe\YeManTdpCtl.v1"
DAEMON_MUTEX_NAME = "Global\\YeManTdpCtl_Daemon_v1"
DAEMON_PIPE_MAX = 4096
DAEMON_ALLOWED_CLIENTS = (
    r"C:\SOFT\YeMan\YeManCC\YeManCC.exe",
)
DAEMON_PARENT_CLIENT_IMAGE = ""


def _daemon_pipe_kernel32():
    k32 = _kernel32_handles()
    try:
        k32.CreateNamedPipeW.argtypes = [ctypes.c_wchar_p, ctypes.c_uint32, ctypes.c_uint32,
                                         ctypes.c_uint32, ctypes.c_uint32, ctypes.c_uint32,
                                         ctypes.c_uint32, ctypes.c_void_p]
        k32.CreateNamedPipeW.restype = ctypes.c_void_p
        k32.ConnectNamedPipe.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
        k32.ConnectNamedPipe.restype = ctypes.c_int
        k32.DisconnectNamedPipe.argtypes = [ctypes.c_void_p]
        k32.DisconnectNamedPipe.restype = ctypes.c_int
        k32.FlushFileBuffers.argtypes = [ctypes.c_void_p]
        k32.FlushFileBuffers.restype = ctypes.c_int
        k32.ReadFile.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint32,
                                 ctypes.POINTER(ctypes.c_uint32), ctypes.c_void_p]
        k32.ReadFile.restype = ctypes.c_int
        k32.WriteFile.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint32,
                                  ctypes.POINTER(ctypes.c_uint32), ctypes.c_void_p]
        k32.WriteFile.restype = ctypes.c_int
        k32.GetNamedPipeClientProcessId.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_uint32)]
        k32.GetNamedPipeClientProcessId.restype = ctypes.c_int
        k32.ProcessIdToSessionId.argtypes = [ctypes.c_uint32, ctypes.POINTER(ctypes.c_uint32)]
        k32.ProcessIdToSessionId.restype = ctypes.c_int
        k32.GetLastError.argtypes = []
        k32.GetLastError.restype = ctypes.c_uint32
        k32.LocalFree.argtypes = [ctypes.c_void_p]
        k32.LocalFree.restype = ctypes.c_void_p
    except Exception:
        pass
    return k32


def _daemon_security_attributes():
    """仅 SYSTEM 与管理员组可访问 daemon IPC 对象；返回 (sa, sd)。"""
    adv = ctypes.windll.advapi32
    adv.ConvertStringSecurityDescriptorToSecurityDescriptorW.argtypes = [
        ctypes.c_wchar_p, ctypes.c_ulong, ctypes.POINTER(ctypes.c_void_p), ctypes.c_void_p
    ]
    adv.ConvertStringSecurityDescriptorToSecurityDescriptorW.restype = ctypes.c_int
    sd = ctypes.c_void_p()
    # D:P = protected DACL；SY=SYSTEM，BA=Built-in Administrators。
    if not adv.ConvertStringSecurityDescriptorToSecurityDescriptorW(
            "D:P(A;;GA;;;SY)(A;;GA;;;BA)", 1, ctypes.byref(sd), None):
        return None, None
    sa = _DaemonSecurityAttributes()
    sa.nLength = ctypes.sizeof(sa)
    sa.lpSecurityDescriptor = sd
    sa.bInheritHandle = 0
    return sa, sd


def _daemon_singleton_open():
    """在任何硬件初始化前竞争 daemon 单例。
    返回 (handle, reason)：ok / already_running / security_failed / create_failed。
    """
    k32 = _daemon_pipe_kernel32()
    sa, sd = _daemon_security_attributes()
    if sa is None:
        log("daemon FATAL: 无法创建安全描述符")
        return None, "security_failed"
    try:
        h = k32.CreateMutexW(ctypes.byref(sa), True, DAEMON_MUTEX_NAME)
        err = k32.GetLastError()
    finally:
        _daemon_pipe_kernel32().LocalFree(sd)
    if not h:
        log("daemon FATAL: 单例 mutex 创建失败")
        return None, "create_failed"
    if err == 183:  # ERROR_ALREADY_EXISTS
        k32.CloseHandle(h)
        log("daemon: 已有安全单例运行，本实例退出")
        return None, "already_running"
    return h, "ok"


def _canonical_exe_path(path):
    try:
        return os.path.normcase(os.path.realpath(os.path.abspath(path)))
    except Exception:
        return ""


def _daemon_client_image(pid):
    k32 = _daemon_pipe_kernel32()
    k32.OpenProcess.argtypes = [ctypes.c_uint32, ctypes.c_int, ctypes.c_uint32]
    k32.OpenProcess.restype = ctypes.c_void_p
    k32.QueryFullProcessImageNameW.argtypes = [ctypes.c_void_p, ctypes.c_uint32,
                                               ctypes.c_wchar_p, ctypes.POINTER(ctypes.c_uint32)]
    k32.QueryFullProcessImageNameW.restype = ctypes.c_int
    h = k32.OpenProcess(0x1000, False, int(pid))  # PROCESS_QUERY_LIMITED_INFORMATION
    if not h:
        return ""
    try:
        cap = ctypes.c_uint32(32768)
        buf = ctypes.create_unicode_buffer(cap.value)
        if not k32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(cap)):
            return ""
        return _canonical_exe_path(buf.value)
    finally:
        k32.CloseHandle(h)


def _daemon_parent_image():
    """Return the exact image path of the host that launched this daemon.

    The native test host uses an isolated executable name, so a fixed allowlist
    alone makes legitimate recovery requests look unauthorized.  Capturing the
    parent once at daemon startup keeps the exception narrow: only this daemon's
    immediate parent path is added, never a wildcard or an arbitrary directory.
    """
    return DAEMON_PARENT_CLIENT_IMAGE


def _daemon_capture_parent_image():
    """Capture the immediate host image once, before accepting pipe clients."""
    global DAEMON_PARENT_CLIENT_IMAGE
    try:
        parent_pid = int(os.getppid())
    except Exception:
        parent_pid = 0
    DAEMON_PARENT_CLIENT_IMAGE = _daemon_client_image(parent_pid) if parent_pid > 0 else ""
    return DAEMON_PARENT_CLIENT_IMAGE


def _daemon_allowed_client_paths(parent_image=None):
    allowed = {_canonical_exe_path(p) for p in DAEMON_ALLOWED_CLIENTS}
    if parent_image is None:
        parent_image = _daemon_parent_image()
    if parent_image:
        allowed.add(_canonical_exe_path(parent_image))
    return allowed


def _daemon_verify_pipe_client(pipe_h):
    """连接后、读取命令前验证客户端 PID、会话和最终镜像路径。"""
    k32 = _daemon_pipe_kernel32()
    pid = ctypes.c_uint32(0)
    if not k32.GetNamedPipeClientProcessId(pipe_h, ctypes.byref(pid)) or not pid.value:
        log("daemon pipe: 无法取得客户端 PID，拒绝连接")
        return False
    client_session = ctypes.c_uint32(0)
    self_session = ctypes.c_uint32(0)
    if (not k32.ProcessIdToSessionId(pid.value, ctypes.byref(client_session)) or
            not k32.ProcessIdToSessionId(os.getpid(), ctypes.byref(self_session)) or
            client_session.value != self_session.value):
        log("daemon pipe: 客户端会话不匹配 pid=%d" % pid.value)
        return False
    actual = _daemon_client_image(pid.value)
    allowed = _daemon_allowed_client_paths()
    if not actual or actual not in allowed:
        log("daemon pipe: 客户端路径未授权 pid=%d path=%s" % (pid.value, actual or "<unknown>"))
        return False
    return True


def _daemon_pipe_create():
    k32 = _daemon_pipe_kernel32()
    sa, sd = _daemon_security_attributes()
    if sa is None:
        return None
    try:
        h = k32.CreateNamedPipeW(
            DAEMON_PIPE_NAME,
            0x00000003,  # PIPE_ACCESS_DUPLEX；单连接服务端同步处理，客户端使用可取消 overlapped I/O
            0x00000004 | 0x00000002 | 0x00000008,  # MESSAGE | READMODE_MESSAGE | REJECT_REMOTE
            1, DAEMON_PIPE_MAX, DAEMON_PIPE_MAX, 0, ctypes.byref(sa),
        )
    finally:
        _daemon_pipe_kernel32().LocalFree(sd)
    if not h or h == ctypes.c_void_p(-1).value:
        return None
    return h


def _daemon_pipe_read_json(pipe_h):
    k32 = _daemon_pipe_kernel32()
    buf = ctypes.create_string_buffer(DAEMON_PIPE_MAX)
    got = ctypes.c_uint32(0)
    if not k32.ReadFile(pipe_h, buf, DAEMON_PIPE_MAX, ctypes.byref(got), None):
        return None
    if got.value <= 0 or got.value > DAEMON_PIPE_MAX:
        return None
    try:
        obj = json.loads(bytes(buf.raw[:got.value]).decode("utf-8"))
        return obj if isinstance(obj, dict) else None
    except Exception:
        return None


def _daemon_pipe_write_json(pipe_h, obj):
    k32 = _daemon_pipe_kernel32()
    data = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(data) > DAEMON_PIPE_MAX:
        return False
    sent = ctypes.c_uint32(0)
    buf = ctypes.create_string_buffer(data)
    return bool(k32.WriteFile(pipe_h, buf, len(data), ctypes.byref(sent), None) and sent.value == len(data))


def _daemon_resume_hardware(v, state):
    """睡眠唤醒后重建 PawnIO/MSR 句柄，并用只读通道确认硬件已恢复。"""
    if v == "amd":
        new_p, rc = _amd_open()
        if (rc != 0 or not new_p) and state.get("p"):
            # 某些 PawnIO 版本不允许同一进程并存两个会话；关闭旧句柄后再重试一次。
            try:
                state["p"].close()
            except Exception:
                pass
            new_p, rc = _amd_open()
        if rc != 0 or not new_p:
            log("daemon resume: AMD PawnIO reopen failed rc=%s" % rc)
            return int(rc or 6)
        new_cfg = resolve_amd_tdp_config(new_p)
        if new_cfg is FAM_UNKNOWN:
            new_p.close()
            log("daemon resume: AMD family reprobe failed")
            return 6
        if amd_get_with(new_p, new_cfg) != 0:
            new_p.close()
            log("daemon resume: AMD readonly probe failed")
            return 6
        old_p = state.get("p")
        state["p"] = new_p
        state["cfg"] = new_cfg
        if old_p:
            try:
                old_p.close()
            except Exception:
                pass
        log("daemon resume: AMD PawnIO handle rebuilt family=%s" % new_cfg.get("name"))
        return 0
    if v == "intel":
        new_backend = IntelPawnBackend()
        rc = new_backend.open()
        if rc != 0 and state.get("intel"):
            try:
                state["intel"].close()
            except Exception:
                pass
            new_backend = IntelPawnBackend()
            rc = new_backend.open()
        if rc != 0:
            log("daemon resume: Intel PawnIO reopen failed rc=%s" % rc)
            return int(rc or 6)
        value = new_backend.read_msr(MSR_PKG_POWER_LIMIT)
        unit = _rapl_power_unit_w(new_backend)[0]
        if value is None or unit is None:
            new_backend.close()
            log("daemon resume: Intel MSR readonly probe failed")
            return 6
        old_backend = state.get("intel")
        state["intel"] = new_backend
        if old_backend:
            try:
                old_backend.close()
            except Exception:
                pass
        log("daemon resume: Intel PawnIO/MSR handle rebuilt readback=0x%016X" % int(value))
        return 0
    return 5


def _daemon_dispatch_request(v, state, req):
    global _TDP_OBSERVATION_CONTEXT, _TDP_OBSERVATION_LAST
    prior = _TDP_OBSERVATION_CONTEXT
    _TDP_OBSERVATION_CONTEXT = {"requestId": req.get("requestId"), "route": "daemon"}
    _TDP_OBSERVATION_LAST = None
    try:
        response, stop = _daemon_dispatch_request_observed_core(v, state, req)
        if _TDP_OBSERVATION_LAST is not None:
            try:
                key = "amdObservation" if _TDP_OBSERVATION_LAST.get("vendor") == "amd" else "msrObservation"
                response.setdefault("result", {})[key] = _TDP_OBSERVATION_LAST
            except Exception:
                pass
        return response, stop
    finally:
        _TDP_OBSERVATION_CONTEXT = prior

def _daemon_dispatch_request_observed_core(v, state, req):
    """窄命令集 typed RPC；不接受原始命令行，不暴露 restore-raw/UV/PBO。"""
    request_id = req.get("requestId")
    resp = {"version": 1, "requestId": request_id, "ok": False, "rc": 2, "error": "bad_request"}
    if req.get("version") != 1 or not isinstance(request_id, str) or not request_id or len(request_id) > 80:
        return resp, False
    op = req.get("op")
    args = req.get("args") if isinstance(req.get("args"), dict) else {}
    if op == "ping":
        resp.update({"ok": True, "rc": 0, "error": "", "result": {
            "vendor": v, "reinitialized": state.get("hardware_ready", True),
            "resumeGeneration": state.get("resume_generation"),
            "resumeSuspendSerial": state.get("resume_suspend_serial"),
            "resumeRc": state.get("resume_rc")}})
        return resp, False
    if op == "resume":
        generation = args.get("generation")
        serial = args.get("suspendSerial")
        if generation is not None and (type(generation) is not int or generation < 1):
            resp["error"] = "invalid_resume_generation"
            return resp, False
        if "suspendSerial" in args and (type(serial) is not int or serial < 0 or generation is None):
            resp["error"] = "invalid_resume_suspend_serial"
            return resp, False
        previous = state.get("resume_generation")
        previous_serial = state.get("resume_suspend_serial")
        if ((previous_serial is not None and (serial is None or serial < previous_serial)) or
                (generation is not None and previous is not None and generation < previous)):
            resp["error"] = "stale_resume_generation"
            return resp, False
        reused = generation is not None and generation == previous and serial == previous_serial and state.get("resume_rc") == 0
        if reused:
            rc = 0
        else:
            state["hardware_ready"] = False
            rc = _daemon_resume_hardware(v, state)
            state.update(hardware_ready=rc == 0, resume_generation=generation,
                         resume_suspend_serial=serial, resume_rc=int(rc))
        resp.update({"ok": rc == 0, "rc": int(rc),
                     "error": "" if rc == 0 else "resume_hardware_failed",
                     "result": {"vendor": v, "reinitialized": rc == 0,
                                "resumeGeneration": generation, "resumeSuspendSerial": serial,
                                "reusedCompletion": reused}})
        return resp, False
    if op == "quit":
        resp.update({"ok": True, "rc": 0, "error": "", "result": {"stopping": True}})
        return resp, True
    if op != "set":
        resp["error"] = "operation_not_allowed"
        return resp, False
    try:
        w = float(args.get("watts"))
    except Exception:
        resp["error"] = "invalid_watts"
        return resp, False
    if not (w == w and 2 <= w <= 200):
        resp["error"] = "watts_out_of_range"
        return resp, False
    if state.get("hardware_ready", True) is not True:
        resp["error"] = "hardware_resume_not_ready"
        return resp, False
    if "verifyTdp" in args and type(args["verifyTdp"]) is not bool:
        resp["error"] = "invalid_verification_request"
        return resp, False
    if v == "amd":
        mw = int(round(w * 1000))
        writer = _amd_set_verified_with if args.get("verifyTdp") is True else amd_set_with
        rc = _daemon_amd_gate_call(lambda: writer(state.get("p"), state.get("cfg"), mw, mw, mw))
    elif v == "intel":
        pl1, pl2 = _intel_single_target_limits(w)
        rc = intel_set_pawn(state.get("intel"), pl1, pl2, False)
    else:
        rc = 5
    error = "" if rc == 0 else "hardware_operation_failed"
    if rc != 0 and v == "amd" and args.get("verifyTdp") is True and _TDP_OBSERVATION_LAST and _TDP_OBSERVATION_LAST.get("readbackState") == "mismatch":
        error = "amd_tdp_readback_mismatch: requested=%sW observed=%s" % (w, json.dumps(_TDP_OBSERVATION_LAST["observedLimitsW"]))
    resp.update({"ok": rc == 0, "rc": int(rc),
                 "error": error,
                 "result": {"watts": w, "vendor": v}})
    return resp, False


def _daemon_serve_connection(v, hardware_state, pipe_h):
    """Authenticate once, then block on the same local message connection.

    Legacy clients retain one request per connection. A timed-out native reader
    closes its end; an already running operation may finish, but is never replayed.
    """
    global _DAEMON_LOG_BATCH
    if not _daemon_verify_pipe_client(pipe_h):
        return False
    while True:
        req = _daemon_pipe_read_json(pipe_h)
        if req is None:
            return False
        persistent = type(req.get("sessionVersion")) is int and req["sessionVersion"] == 2
        previous_batch = _DAEMON_LOG_BATCH
        _DAEMON_LOG_BATCH = []
        try:
            resp, stop = _daemon_dispatch_request(v, hardware_state, req)
            if persistent:
                resp["sessionVersion"] = 2
            log("daemon rpc op=%s id=%s rc=%s" % (req.get("op"), req.get("requestId"), resp.get("rc")))
        finally:
            lines = _DAEMON_LOG_BATCH
            _DAEMON_LOG_BATCH = previous_batch
            if lines:
                if previous_batch is not None:
                    previous_batch.extend(lines)
                else:
                    _write_log_lines(lines)
        sent = _daemon_pipe_write_json(pipe_h, resp)
        if sent and (stop or not persistent):
            # Disconnect discards unread pipe data. Drain legacy/quit replies;
            # persistent requests block on the next read instead.
            try:
                _daemon_pipe_kernel32().FlushFileBuffers(pipe_h)
            except Exception:
                pass
        if stop:
            return True
        if not sent or not persistent:
            return False


def daemon_run():
    """安全 daemon：单例 mutex + 身份验证命名管道；不再读取普通命令文件。"""
    if not is_admin():
        log("daemon 需要管理员权限, 自提权重启...")
        if relaunch_elevated():
            return 0
        msgbox("TDP 常驻进程需要管理员权限。\n请右键以管理员身份运行，或在 UAC 提示时点击\"是\"。",
               "需要管理员权限", MB_ERR)
        return 3
    singleton, singleton_reason = _daemon_singleton_open()
    if not singleton:
        return 0 if singleton_reason == "already_running" else 6
    parent_image = _daemon_capture_parent_image()
    v = detect_vendor()
    log("daemon secure pipe start vendor=%s pid=%d parent=%s" %
        (v, os.getpid(), parent_image or "<none>"))
    p = None
    cfg = None
    intel_backend = None
    try:
        if v == "amd":
            if not ensure_pawnio():
                log("daemon FATAL: PawnIO 不可用"); return 3
            startup_gate = _SmuGate()
            if not startup_gate.acquired:
                log("daemon FATAL: 无法获取 Global\\Access_PCI 以加载 AMD 模块")
                return 6
            with startup_gate:
                p, rc = _amd_open()
            if rc != 0:
                log("daemon FATAL: _amd_open rc=%d" % rc); return rc
            cfg = resolve_amd_tdp_config(p)
            if cfg is FAM_UNKNOWN:
                log("daemon FATAL: 未知 AMD 且无明确 UXTU family 映射, 拒绝写入"); return 6
            log("daemon AMD 句柄已保持, family=%s" % cfg["name"])
        elif v == "intel":
            intel_backend = IntelPawnBackend()
            rc = intel_backend.open()
            if rc != 0:
                log("daemon FATAL: Intel PawnIO open rc=%d" % rc)
                return rc
            log("daemon Intel PawnIO 句柄已保持, MSR backend ready")
        else:
            log("daemon FATAL: vendor unknown"); return 5

        hardware_state = {"p": p, "cfg": cfg, "intel": intel_backend}

        stop = False
        while not stop:
            pipe_h = _daemon_pipe_create()
            if not pipe_h:
                log("daemon FATAL: 创建安全命名管道失败")
                return 6
            try:
                k32 = _daemon_pipe_kernel32()
                connected = bool(k32.ConnectNamedPipe(pipe_h, None))
                if not connected and k32.GetLastError() != 535:  # ERROR_PIPE_CONNECTED
                    continue
                stop = _daemon_serve_connection(v, hardware_state, pipe_h)
            finally:
                try:
                    ctypes.windll.kernel32.DisconnectNamedPipe(pipe_h)
                except Exception:
                    pass
                ctypes.windll.kernel32.CloseHandle(pipe_h)
        return 0
    finally:
        try:
            active_p = hardware_state.get("p") if 'hardware_state' in locals() else p
            if active_p:
                active_p.close()
        except Exception:
            pass
        try:
            active_intel = hardware_state.get("intel") if 'hardware_state' in locals() else intel_backend
            if active_intel:
                active_intel.close()
        except Exception:
            pass
        try:
            _kernel32_handles().ReleaseMutex(singleton)
        except Exception:
            pass
        _kernel32_handles().CloseHandle(singleton)



def main():
    argv = sys.argv[1:]
    if not argv:
        log(__doc__); return 2
    dry = bool(parse_opt(argv, "--dry-run", False, has_val=False))
    verify = bool(parse_opt(argv, "--verify-tdp", False, has_val=False))
    vendor_ov = parse_opt(argv, "--vendor", None)
    intel_delta = int(parse_opt(argv, "--intel-delta", 1))
    # v1 遗留参数: 接受但完全忽略 (调度逻辑已按 Newko 原生方案废弃)
    if parse_opt(argv, "--no-check", False, has_val=False):
        log("[deprecated] --no-check 已废弃并忽略 (v2 恒为直接写入, 无检查逻辑)")
    if parse_opt(argv, "--on-wake", False, has_val=False):
        log("[deprecated] --on-wake 已废弃并忽略 (v2 无早退/重试调度)")
    cmd = argv[0].lower(); rest = argv[1:]

    # 需要硬件通道的命令: 非管理员则自提权重启一次 (dry-run 不碰硬件, 无需提权)
    if (cmd in NEEDS_DRIVER or (cmd == "restore" and rest and rest[0].lower() == "--raw")) and not is_admin() and not dry:
        log("当前非管理员，自提权以访问硬件通道...")
        if relaunch_elevated():
            return 0
        msgbox("TDP 调节需要管理员权限。\n请右键以管理员身份运行，或在 UAC 提示时点击\"是\"。",
               "需要管理员权限", MB_ERR)
        return 3
    # AMD 路径依赖 PawnIO；Intel 也已切换为 PawnIO，KX 已移除。
    v_for_ensure = (vendor_ov or detect_vendor())
    need_pawnio = (cmd in ("set", "get", "restore", "restore-raw", "info", "set-amd", "set-intel", "uv") and v_for_ensure in ("amd", "intel"))
    if need_pawnio and not dry:
        if not ensure_pawnio():
            log("FATAL: PawnIO 不可用，且自动安装失败。"); return 3

    if cmd == "daemon":
        if dry:
            log("  [dry-run] daemon 未启动；dry-run 禁止创建可执行真实硬件命令的常驻进程")
            return 0
        return daemon_run()

    if cmd == "info":
        v = vendor_ov or detect_vendor()
        log("vendor =", v)
        log("PawnIOLib =", DLL)
        log("RyzenSMU.bin =", RYZEN_SMU, "(Newko 同款)")
        log("IntelMSR.bin =", INTEL_MSR_BIN, "(UXTU PawnIO backend)")
        if v == "amd":
            cfg = detect_amd_family()
            log("  AMD family:", cfg["name"])
            log("  transport:", cfg.get("transport"), "verified:", cfg.get("verified_transport"))
            log("  tdp:", cfg.get("tdp_supported"), "co:", cfg.get("co_supported"))
            return amd_get()
        if v == "intel":
            cap = detect_intel_capability()
            _intel_cap_log(cap)
            print(json.dumps(cap))
            return intel_get(dry)
        return 0

    if cmd == "get":
        v = vendor_ov or detect_vendor()
        if v == "amd":   return amd_get()
        if v == "intel": return intel_get(dry)
        log("厂商未识别"); return 5

    if cmd == "restore":
        if rest and rest[0].lower() == "--raw":
            if len(rest) < 2:
                log("usage: restore --raw <64-bit-msr-0x610>"); return 2
            v = vendor_ov or detect_vendor()
            if v != "intel":
                log("restore --raw 仅支持 Intel MSR 0x610"); return 2
            return intel_restore_raw_once(rest[1], dry)
        w = int(rest[0]) if rest else None
        v = vendor_ov or detect_vendor()
        if v == "amd":
            mw = (w * 1000) if w else AMD_DEFAULT_MW
            log("[restore] AMD -> %d mW" % mw)
            return apply_tdp("amd", mw / 1000.0, intel_delta, dry)
        if v == "intel":
            pl1 = w or 45
            log("[restore] Intel -> %dW" % pl1)
            return apply_tdp("intel", float(pl1), intel_delta, dry)
        log("厂商未识别"); return 5

    if cmd == "set-amd":
        if not rest: log("usage: set-amd <stapm_mw> [fast_mw] [slow_mw]"); return 2
        st = int(rest[0]); fa = int(rest[1]) if len(rest) > 1 else st
        sl = int(rest[2]) if len(rest) > 2 else st
        return amd_set(st, fa, sl, dry)

    if cmd == "set-intel":
        if len(rest) < 2: log("usage: set-intel <pl1_w> <pl2_w>"); return 2
        return intel_set(float(rest[0]), float(rest[1]), dry)

    if cmd == "pbo":
        # AM5 PBO PPT/TDC/EDC (非 APU STAPM/FAST/SLOW)
        # pbo 65000 95000 150000  → ppt=65W tdc=95A edc=150A
        if len(rest) < 3: log("usage: pbo <ppt_mw> <tdc_ma> <edc_ma>"); return 2
        return amd_set_pbo(int(rest[0]), int(rest[1]), int(rest[2]), dry)

    if cmd == "intel-cap":
        cap = detect_intel_capability()
        _intel_cap_log(cap)
        print(json.dumps(cap))
        return 0

    if cmd == "uv":
        if not rest:
            log("usage: uv set <value> | uv preset <off|safe|balance|risk> | uv probe [--vendor amd|intel] [--dry-run]")
            return 2
        sub = rest[0].lower(); rest2 = rest[1:]
        receipt = "--receipt" in rest2
        args2 = [value for value in rest2 if value != "--receipt"]
        v = vendor_ov or detect_vendor()
        if sub == "set":
            if not args2:
                log("usage: uv set <value> [--receipt]"); return 2
            try:
                val = int(args2[0])
            except Exception:
                log("uv set 参数必须是整数"); return 2
            return uv_set_dispatch(v, val, dry, receipt)
        if sub == "preset":
            if not args2:
                log("usage: uv preset <off|safe|balance|risk> [--receipt]"); return 2
            key = args2[0].lower()
            if v == "amd":
                presets = {"off": 0, "safe": -8, "balance": -14, "risk": -24}
            elif v == "intel":
                presets = {"off": 0, "safe": -25, "balance": -45, "risk": -75}
            else:
                log("厂商未识别"); return 5
            if key not in presets:
                log("未知 preset:", key); return 2
            val = presets[key]
            return uv_set_dispatch(v, val, dry, receipt)
        if sub == "probe":
            if dry:
                if v == "amd":
                    print(json.dumps({"vendor": "amd", "supported": False, "reason": "dry_run_no_hardware_access",
                                      "current": 0, "readback": False, "current_semantics": "probe_skipped"}))
                elif v == "intel":
                    print(json.dumps({"vendor": "intel", "supported": False, "reason": "dry_run_no_hardware_access",
                                      "current": 0, "restored": True}))
                else:
                    print(json.dumps({"vendor": "", "supported": False, "reason": "unknown_vendor", "current": 0}))
                return 0
            if v == "amd":
                print(json.dumps(_uv_describe("amd", amd_uv_probe())))
            elif v == "intel":
                print(json.dumps(_uv_describe("intel", intel_uv_probe())))
            else:
                print(json.dumps({"vendor": "", "supported": False, "available": False,
                                  "reason": "unknown_vendor", "current": 0,
                                  "operation": UV_POLICY["operation"], "unit": "",
                                  "readback": False, "readbackCapability": False,
                                  "identity": {"vendor": ""}}))
            return 0
        log("未知 uv 子命令:", sub); return 2

    if cmd == "optiscaler":
        return optiscaler_cmd(rest, dry)

    if cmd == "set":
        if not rest: log("usage: set <W> [--vendor amd|intel] [--intel-delta N] [--dry-run]"); return 2
        w = float(rest[0])
        v = vendor_ov or detect_vendor()
        log("[set] 目标=%.1fW 厂商=%s (Newko 原生路径, 直接写入)" % (w, v))
        if v not in ("amd", "intel"):
            log("厂商未识别 (可放 AMD.txt / intel.txt 强制指定)"); return 5
        return apply_tdp(v, w, intel_delta, dry, verify=verify)

    log("未知命令:", cmd); return 2

if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, TypeError, IndexError) as e:
        # CLI 参数错误统一走 rc=2，避免 PyInstaller windowed traceback 弹红框。
        log("参数错误: %s" % e)
        sys.exit(2)
    except Exception as e:
        # 硬件控制器禁止未处理异常弹窗；未知运行时错误记录后优雅退出。
        log("未处理运行时错误: %s" % e)
        sys.exit(6)
