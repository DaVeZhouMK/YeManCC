# PresentMon for the YMCC monitor

Pinned to GameTechDev/PresentMon v2.6.1, commit 95d0312ab564d89f4b98278a3501ba347259f6cb (MIT, see LICENSE.txt). Upstream: https://github.com/GameTechDev/PresentMon/tree/95d0312ab564d89f4b98278a3501ba347259f6cb/PresentData

Only the native PresentData event consumer and CommonUtilities/Hash are linked. The Microsoft event schemas, Intel and NVIDIA event definitions come from this same commit. No stock console, overlay, permanent service, third-party executable or injected DLL. YMCC builds this once as a static library. The license travels in the executable resources.

Local adaptations: omit the optional console/debug printer and logging library, PCL latency decoder, tool-only ETL pacing/retiming, debug event latency statistics and session-by-name stop helper. Keep normal (unpaced) ETL decoding for offline tests. Adjust includes for standalone MSVC compilation. Frame selection, attribution, sample freshness, reduced GPU-tracking mode, diagnostics and lifecycle are owned by ../monitor_pm_analysis.h and ../monitor_presentmon.cpp, not by a modified external installation.

YMCC also exposes an optional, PID-filtered observer for DxgKrnl Present_Info (thread, QPC, window) before the original correlation step. This is a submission estimate only. It does not modify PresentResult or supply scanout timestamps. The observer is configured before starting ProcessTrace and uses no additional ETW session.
