#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <cfgmgr32.h>
#include <initguid.h>
#include <devpkey.h>
#include <hidusage.h>

#include <array>
#include <cstddef>
#include <cstdio>
#include <cstring>
#include <cwchar>
#include <vector>

namespace {
using Counter = unsigned long long;
constexpr UINT kPacketCapacity = 64 * 1024;
constexpr size_t kHidOffset = offsetof(RAWINPUT, data);
constexpr size_t kPayloadOffset = kHidOffset + offsetof(RAWHID, bRawData);
constexpr wchar_t kWindowClass[] = L"YMCCRawInputProbeWindow";
using InterfaceName = std::array<wchar_t, 1024>;
using InstanceName = std::array<wchar_t, MAX_DEVICE_ID_LEN>;

bool read_identity(HANDLE device, InterfaceName& path, InstanceName& instance) {
    UINT chars = static_cast<UINT>(path.size());
    const UINT used = GetRawInputDeviceInfoW(device, RIDI_DEVICENAME, path.data(), &chars);
    if (!used || used == static_cast<UINT>(-1) || used > path.size() || !path[0] ||
        !std::wmemchr(path.data(), L'\0', path.size())) return false;

    DEVPROPTYPE type = 0;
    ULONG bytes = static_cast<ULONG>(sizeof instance);
    return CM_Get_Device_Interface_PropertyW(path.data(), &DEVPKEY_Device_InstanceId, &type,
               reinterpret_cast<PBYTE>(instance.data()), &bytes, 0) == CR_SUCCESS &&
        type == DEVPROP_TYPE_STRING && bytes >= 2 * sizeof(wchar_t) && bytes <= sizeof instance &&
        bytes % sizeof(wchar_t) == 0 && instance[0] &&
        instance[bytes / sizeof(wchar_t) - 1] == L'\0';
}

void write_json_string(std::FILE* log, const wchar_t* text) {
    std::fputc('"', log);
    for (; *text; ++text) {
        const auto ch = static_cast<unsigned>(*text);
        if (ch == '"' || ch == '\\') std::fputc('\\', log);
        if (ch >= 0x20 && ch < 0x7f) std::fputc(static_cast<int>(ch), log);
        else std::fprintf(log, "\\u%04x", ch);
    }
    std::fputc('"', log);
}

struct Batch {
    HANDLE device;
    const BYTE* reports;
    DWORD size, count;
};

enum class Packet { hid, ignored, invalid };

Packet decode(const BYTE* bytes, size_t length, Batch& batch) {
    RAWINPUTHEADER header{};
    if (length < sizeof header) return Packet::invalid;
    std::memcpy(&header, bytes, sizeof header);
    if (header.dwSize < sizeof header || header.dwSize > length) return Packet::invalid;
    if (header.dwType != RIM_TYPEHID) return Packet::ignored;
    if (!header.hDevice || header.dwSize < kPayloadOffset) return Packet::invalid;

    DWORD size = 0, count = 0;
    std::memcpy(&size, bytes + kHidOffset + offsetof(RAWHID, dwSizeHid), sizeof size);
    std::memcpy(&count, bytes + kHidOffset + offsetof(RAWHID, dwCount), sizeof count);
    if (!size || !count || count > (header.dwSize - kPayloadOffset) / size) return Packet::invalid;
    batch = {header.hDevice, bytes + kPayloadOffset, size, count};
    return Packet::hid;
}

struct Counts {
    Counter reports = 0, comparisons = 0, changes = 0;
    void add(Counts delta) {
        reports += delta.reports;
        comparisons += delta.comparisons;
        changes += delta.changes;
    }
    const char* status() const {
        if (!reports) return "no_events";
        if (!comparisons) return "no_baseline";
        return changes ? "changed" : "no_changes";
    }
};

struct Device {
    HANDLE handle;
    std::vector<BYTE> previous;
    Counts counts;

    Counts observe(const Batch& batch) {
        Counts delta{batch.count, 0, 0};
        const BYTE* report = batch.reports;
        for (DWORD i = 0; i < batch.count; ++i, report += batch.size) {
            if (previous.size() == batch.size) {
                ++delta.comparisons;
                if (std::memcmp(previous.data(), report, batch.size) == 0) continue;
                ++delta.changes;
            }
            previous.assign(report, report + batch.size);
        }
        counts.add(delta);
        return delta;
    }
};

struct Probe {
    std::FILE* log;
    DWORD durationMs;
    Counter start = 0;
    bool armed = false, failed = false;
    Counter messages = 0;
    Counts counts;
    std::vector<Device> devices;
    alignas(RAWINPUT) std::array<BYTE, kPacketCapacity> raw;

    Probe(std::FILE* file, DWORD duration) : log(file), durationMs(duration) {}
    Counter elapsed() const { return GetTickCount64() - start; }

    template<class Resolve>
    size_t id_for(HANDLE handle, Counter ms, bool removing, Resolve resolve) {
        for (size_t i = 0; i < devices.size(); ++i) {
            if (devices[i].handle == handle) return i + 1;
        }
        devices.push_back({handle, {}, {}});
        const size_t id = devices.size();
        InterfaceName path{};
        InstanceName instance{};
        const bool known = !removing && resolve(handle, path, instance);
        std::fprintf(log, "{\"event\":\"identity\",\"ms\":%llu,\"device\":%zu,\"status\":\"%s\"",
                     ms, id, known ? "resolved" : "unavailable");
        if (known) {
            std::fputs(",\"interfacePath\":", log);
            write_json_string(log, path.data());
            std::fputs(",\"instanceId\":", log);
            write_json_string(log, instance.data());
        }
        std::fputs("}\n", log);
        return id;
    }

    void retire(size_t id) {
        auto& device = devices[id - 1];
        device.handle = nullptr;
        std::vector<BYTE>().swap(device.previous);
    }

    void error(const char* stage, DWORD code, Counter ms) {
        std::fprintf(log, "{\"event\":\"error\",\"ms\":%llu,\"stage\":\"%s\",\"win32\":%lu}\n", ms, stage, code);
        std::fprintf(stderr, "Capture error: %s (Win32 %lu).\n", stage, code);
        failed = true;
    }

    void input(HRAWINPUT input, Counter ms) {
        UINT capacity = kPacketCapacity;
        const UINT bytes = GetRawInputData(input, RID_INPUT, raw.data(), &capacity, sizeof(RAWINPUTHEADER));
        if (bytes == static_cast<UINT>(-1)) {
            error("GetRawInputData", GetLastError(), ms);
            return;
        }
        Batch batch{};
        const auto kind = bytes <= raw.size() ? decode(raw.data(), bytes, batch) : Packet::invalid;
        if (kind == Packet::ignored) return;
        if (kind == Packet::invalid) {
            error("invalid_raw_input", ERROR_INVALID_DATA, ms);
            return;
        }
        const size_t id = id_for(batch.device, ms, false, read_identity);
        const Counts delta = devices[id - 1].observe(batch);
        ++messages;
        counts.add(delta);
        std::fprintf(log, "{\"event\":\"input\",\"ms\":%llu,\"device\":%zu,\"reports\":%llu,"
                          "\"comparisons\":%llu,\"changes\":%llu}\n", ms, id, delta.reports, delta.comparisons, delta.changes);
    }

    void notice(WPARAM kind, HANDLE handle, Counter ms) {
        if (!handle || (kind != GIDC_ARRIVAL && kind != GIDC_REMOVAL)) return;
        const bool removed = kind == GIDC_REMOVAL;
        const size_t id = id_for(handle, ms, removed, read_identity);
        if (removed) retire(id);
        std::fprintf(log, "{\"event\":\"%s\",\"ms\":%llu,\"device\":%zu}\n", removed ? "removal" : "arrival", ms, id);
    }

    void summary(Counter ms, bool complete) const {
        for (size_t i = 0; i < devices.size(); ++i) {
            const auto& c = devices[i].counts;
            std::fprintf(log, "{\"event\":\"device_summary\",\"ms\":%llu,\"device\":%zu,\"reports\":%llu,"
                              "\"comparisons\":%llu,\"changes\":%llu,\"status\":\"%s\"}\n",
                         ms, i + 1, c.reports, c.comparisons, c.changes, c.status());
        }
        std::fprintf(log, "{\"event\":\"end\",\"ms\":%llu,\"complete\":%s,\"status\":\"%s\",\"messages\":%llu,"
                          "\"reports\":%llu,\"comparisons\":%llu,\"changes\":%llu,\"devices\":%zu}\n",
                     ms, complete ? "true" : "false", complete ? counts.status() : "capture_error",
                     messages, counts.reports, counts.comparisons, counts.changes, devices.size());
    }
};

LRESULT CALLBACK window_proc(HWND window, UINT msg, WPARAM wparam, LPARAM lparam) {
    if (msg == WM_NCCREATE) {
        const auto* create = reinterpret_cast<const CREATESTRUCTW*>(lparam);
        SetLastError(ERROR_SUCCESS);
        if (!SetWindowLongPtrW(window, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(create->lpCreateParams)) &&
            GetLastError() != ERROR_SUCCESS) return FALSE;
    }
    if (msg == WM_INPUT || msg == WM_INPUT_DEVICE_CHANGE) {
        auto* probe = reinterpret_cast<Probe*>(GetWindowLongPtrW(window, GWLP_USERDATA));
        if (probe && probe->armed && !probe->failed) {
            const auto ms = probe->elapsed();
            if (ms < probe->durationMs) {
                try {
                    if (msg == WM_INPUT) probe->input(reinterpret_cast<HRAWINPUT>(lparam), ms);
                    else probe->notice(wparam, reinterpret_cast<HANDLE>(lparam), ms);
                } catch (...) {
                    probe->error("input_processing", ERROR_NOT_ENOUGH_MEMORY, ms);
                }
            }
        }
        // Foreground WM_INPUT requires default cleanup even if the packet failed to decode.
        if (msg != WM_INPUT || GET_RAWINPUT_CODE_WPARAM(wparam) != RIM_INPUT) return 0;
    }
    return DefWindowProcW(window, msg, wparam, lparam);
}

bool pump(Probe& probe) {
    while (!probe.failed && !std::ferror(probe.log)) {
        const auto ms = probe.elapsed();
        if (ms >= probe.durationMs) return true;
        const DWORD wait = MsgWaitForMultipleObjectsEx(0, nullptr, probe.durationMs - static_cast<DWORD>(ms),
                                                       QS_ALLINPUT, MWMO_INPUTAVAILABLE);
        if (wait == WAIT_TIMEOUT) return true;
        if (wait != WAIT_OBJECT_0) {
            probe.error("message_wait", wait == WAIT_FAILED ? GetLastError() : ERROR_INVALID_DATA, probe.elapsed());
            return false;
        }
        // Check the deadline while draining too, so continuous traffic cannot extend capture.
        MSG msg{};
        while (probe.elapsed() < probe.durationMs && !probe.failed && !std::ferror(probe.log) &&
               PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
            if (msg.message == WM_QUIT) {
                probe.error("unexpected_quit", ERROR_CANCELLED, probe.elapsed());
                return false;
            }
            DispatchMessageW(&msg);
        }
    }
    return false;
}

bool capture(std::FILE* log, DWORD durationMs) {
    Probe probe(log, durationMs);
    std::fprintf(log, "{\"event\":\"start\",\"schema\":2,\"ms\":0,\"durationMs\":%lu,"
                      "\"scope\":\"generic_desktop_joystick_gamepad\"}\n", durationMs);
    if (std::fflush(log) != 0) return false;
    WNDCLASSW wc{};
    wc.lpfnWndProc = window_proc;
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpszClassName = kWindowClass;
    if (!RegisterClassW(&wc)) {
        probe.error("RegisterClassW", GetLastError(), 0);
        probe.summary(0, false);
        return false;
    }
    const HWND window = CreateWindowExW(WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW, kWindowClass, L"", WS_POPUP,
                                         0, 0, 0, 0, nullptr, nullptr, wc.hInstance, &probe);
    if (!window) {
        probe.error("CreateWindowExW", GetLastError(), 0);
        probe.summary(0, false);
        return false;
    }
    constexpr DWORD flags = RIDEV_INPUTSINK | RIDEV_DEVNOTIFY;
    const RAWINPUTDEVICE registrations[]{
        {HID_USAGE_PAGE_GENERIC, HID_USAGE_GENERIC_JOYSTICK, flags, window},
        {HID_USAGE_PAGE_GENERIC, HID_USAGE_GENERIC_GAMEPAD, flags, window},
    };
    probe.start = GetTickCount64();
    probe.armed = true;
    bool complete = false;
    if (!RegisterRawInputDevices(registrations, ARRAYSIZE(registrations), sizeof(RAWINPUTDEVICE))) {
        probe.error("RegisterRawInputDevices", GetLastError(), probe.elapsed());
    } else {
        std::fprintf(log, "{\"event\":\"registered\",\"pid\":%lu,\"tick\":%llu,\"ms\":%llu}\n",
                     GetCurrentProcessId(), probe.start, probe.elapsed());
        std::printf("Capture started (%lu ms). Put focus back on the desktop or Explorer.\n", durationMs);
        std::fflush(stdout);
        complete = std::fflush(log) == 0 && pump(probe);
    }
    probe.armed = false;
    DestroyWindow(window);
    probe.summary(probe.elapsed(), complete);
    return complete && !std::ferror(log);
}

DWORD parse_seconds(const wchar_t* text) {
    DWORD seconds = 0;
    if (!*text || std::wcslen(text) > 3) return 0;
    for (; *text; ++text) {
        if (*text < L'0' || *text > L'9') return 0;
        seconds = seconds * 10 + static_cast<DWORD>(*text - L'0');
    }
    return seconds <= 180 ? seconds : 0;
}

int selftest() {
    unsigned failures = 0, total = 0;
    const auto check = [&](bool ok, const char* name) {
        ++total;
        if (!ok) {
            ++failures;
            std::fprintf(stderr, "FAIL %s\n", name);
        }
    };
    // Synthetic memory only; no window, registration, or input messages.
    const HANDLE a = reinterpret_cast<HANDLE>(UINT_PTR{1});
    const HANDLE b = reinterpret_cast<HANDLE>(UINT_PTR{2});
    std::array<BYTE, kPayloadOffset + 6> packet{};
    RAWINPUTHEADER header{RIM_TYPEHID, static_cast<DWORD>(packet.size()), a, RIM_INPUTSINK};
    const auto write_header = [&] { std::memcpy(packet.data(), &header, sizeof header); };
    const auto write_hid = [&](DWORD size, DWORD count) {
        std::memcpy(packet.data() + kHidOffset + offsetof(RAWHID, dwSizeHid), &size, sizeof size);
        std::memcpy(packet.data() + kHidOffset + offsetof(RAWHID, dwCount), &count, sizeof count);
    };
    write_header();
    write_hid(2, 3);
    packet.back() = 1;
    Batch batch{};
    const bool decoded = decode(packet.data(), packet.size(), batch) == Packet::hid;
    check(decoded && batch.device == a && batch.count == 3 && batch.size == 2 &&
              batch.reports == packet.data() + kPayloadOffset, "decode a multi-report packet");
    if (!decoded) return 3;

    Probe probe(stdout, 75);
    check(std::strcmp(probe.counts.status(), "no_events") == 0, "empty capture");
    unsigned resolved = 0;
    const auto identity = [&](HANDLE handle, InterfaceName& path, InstanceName& instance) {
        ++resolved;
        if (handle != a) return false;
        wcscpy_s(path.data(), path.size(), L"\\\\?\\HID#A");
        wcscpy_s(instance.data(), instance.size(), L"HID\\A\\1");
        return true;
    };
    const size_t aId = probe.id_for(a, 0, false, identity), bId = probe.id_for(b, 0, false, identity);
    check(aId == 1 && bId == 2 && probe.id_for(a, 0, false, identity) == aId &&
              probe.id_for(b, 0, false, identity) == bId && resolved == 2, "one identity attempt per lifetime");
    auto delta = probe.devices[aId - 1].observe(batch);
    check(delta.reports == 3 && delta.comparisons == 2 && delta.changes == 1, "baseline/duplicate/change inside batch");
    const Batch first{b, batch.reports, 2, 1};
    delta = probe.devices[bId - 1].observe(first);
    check(delta.comparisons == 0 && delta.changes == 0 &&
              std::strcmp(probe.devices[bId - 1].counts.status(), "no_baseline") == 0, "no comparison on first report");
    delta = probe.devices[bId - 1].observe(first);
    check(delta.comparisons == 1 && delta.changes == 0 &&
              std::strcmp(probe.devices[bId - 1].counts.status(), "no_changes") == 0, "repeat across batches");
    delta = probe.devices[aId - 1].observe(Batch{a, batch.reports, 2, 1});
    check(delta.comparisons == 1 && delta.changes == 1 && probe.devices[aId - 1].counts.changes == 2 &&
              std::strcmp(probe.devices[aId - 1].counts.status(), "changed") == 0, "change across batches");
    delta = probe.devices[aId - 1].observe(Batch{a, batch.reports, 3, 1});
    check(delta.comparisons == 0 && delta.changes == 0, "report size change resets baseline");
    probe.retire(aId);
    const size_t newId = probe.id_for(a, 0, false, identity);
    check(newId == 3 && probe.devices[newId - 1].previous.empty() && probe.devices[aId - 1].counts.changes == 2,
          "retired handle reuse gets new ID and baseline");
    const size_t removedId = probe.id_for(reinterpret_cast<HANDLE>(3), 0, true, identity);
    check(removedId == 4 && resolved == 3, "unseen removal does not resolve a stale handle");

    check(decode(packet.data(), sizeof(RAWINPUTHEADER) - 1, batch) == Packet::invalid, "short header");
    check(decode(packet.data(), packet.size() - 1, batch) == Packet::invalid, "declared length exceeds read");
    header.dwSize = static_cast<DWORD>(kPayloadOffset - 1);
    write_header();
    check(decode(packet.data(), packet.size(), batch) == Packet::invalid, "short HID prefix");
    header.dwSize = static_cast<DWORD>(packet.size() - 1);
    write_header();
    check(decode(packet.data(), packet.size(), batch) == Packet::invalid, "batch exceeds declared length");
    header.dwSize = static_cast<DWORD>(packet.size());
    write_header();
    write_hid(MAXDWORD, MAXDWORD);
    check(decode(packet.data(), packet.size(), batch) == Packet::invalid, "huge dimensions do not overflow");
    write_hid(0, 1);
    check(decode(packet.data(), packet.size(), batch) == Packet::invalid, "zero report size");
    write_hid(2, 0);
    check(decode(packet.data(), packet.size(), batch) == Packet::invalid, "zero report count");
    write_hid(2, 3);
    header.hDevice = nullptr;
    write_header();
    check(decode(packet.data(), packet.size(), batch) == Packet::invalid, "unattributable HID");
    header.dwType = RIM_TYPEMOUSE;
    write_header();
    check(decode(packet.data(), packet.size(), batch) == Packet::ignored, "non-HID ignored");
    check(parse_seconds(L"1") == 1 && parse_seconds(L"180") == 180 && !parse_seconds(L"0") &&
              !parse_seconds(L"181") && !parse_seconds(L"12x") && !parse_seconds(L""), "duration bounds");

    probe.start = GetTickCount64();
    const bool ended = pump(probe);
    const auto elapsed = probe.elapsed();
    check(ended && elapsed >= 50 && elapsed < 2000, "idle message wait terminates");
    std::printf("RAW_INPUT_PROBE_SELFTEST %s (%u/%u; idle wait %llu ms)\n",
                failures ? "FAIL" : "PASS", total - failures, total, elapsed);
    return failures ? 3 : 0;
}
} // namespace

int wmain(int argc, wchar_t** argv) {
    if (argc == 2 && std::wcscmp(argv[1], L"--selftest") == 0) return selftest();
    const DWORD seconds = argc == 3 ? parse_seconds(argv[2]) : 0;
    if (!seconds || !*argv[1]) {
        std::fputs("Usage: YMCCRawInputProbe.exe <new-output.jsonl> <seconds:1-180>\n"
                   "       YMCCRawInputProbe.exe --selftest\n", stderr);
        return 2;
    }
    std::FILE* log = nullptr;
    const auto openError = _wfopen_s(&log, argv[1], L"wbx");
    if (openError || !log) {
        std::fprintf(stderr, "Cannot create output (CRT %d). Use a new writable file path.\n", openError);
        return 2;
    }
    const bool complete = capture(log, seconds * 1000);
    const bool closed = std::fclose(log) == 0;
    if (!complete || !closed) {
        std::fputs("Incomplete capture or log write failure; do not treat this run as zero input.\n", stderr);
        return 1;
    }
    std::puts("Capture complete. Check the JSONL end status and per-device counts.");
    return 0;
}
