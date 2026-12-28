# PresentMon for the YMCC monitor

Pinned to GameTechDev/PresentMon v2.6.1, commit 95d0312ab564d89f4b98278a3501ba347259f6cb (MIT, see LICENSE.txt). Upstream: https://github.com/GameTechDev/PresentMon/tree/95d0312ab564d89f4b98278a3501ba347259f6cb/PresentData

Only the native PresentData event consumer and CommonUtilities/Hash are linked. The Microsoft event schemas, Intel and NVIDIA event definitions come from this same commit. No stock console, overlay, permanent service, third-party executable or injected DLL. YMCC builds this once as a static library. The license travels in the executable resources.

Local adaptations: omit the optional console/debug printer and logging library, PCL latency decoder, tool-only ETL pacing/retiming, debug event latency statistics and session-by-name stop helper. Keep normal (unpaced) ETL decoding for offline tests. Adjust includes for standalone MSVC compilation. Frame selection, attribution, sample freshness, reduced GPU-tracking mode, diagnostics and lifecycle are owned by ../monitor_pm_analysis.h and ../monitor_presentmon.cpp, not by a modified external installation.

YMCC also exposes an optional, PID-filtered observer for DxgKrnl Present_Info (thread, QPC, window) before the original correlation step. This is a submission estimate only. It does not modify PresentResult or supply scanout timestamps. The observer is configured before starting ProcessTrace and uses no additional ETW session.

For the tracked game PID only, CompletePresent snapshots the event's own HWND in YmccGameWindow before StopTrackingPresent removes the temporary window-map key and zeros Hwnd. The monitor uses that per-event value after dequeue for game window verification. No synthetic window is supplied for untagged events; the LS route and upstream cleanup stay separate.

The optional mHudDxgi observer forwards DXGI start/stop metadata before display correlation for a single HUD route: verified Lossless Scaling output when present, otherwise the foreground game. The game path can only recover an independently observed S_OK call matching a lost association on the selected swap chain. YMCC pairs successful calls separately from physical scanout. It does not change the upstream Present result or add another ETW session.
