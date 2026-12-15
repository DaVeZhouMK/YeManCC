#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include "sleep_wake_password.h"
#include "yeman_pcie_power_savings.h"
#include <objbase.h>
#include <json.hpp>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <string>
#include <vector>
#include <stdexcept>
#pragma comment(lib, "ole32.lib")

using namespace ymcc::sleep_wake_password;
using json = nlohmann::json;
static void check(bool ok, const char* message) { if (!ok) throw std::runtime_error(message); }
static std::string guidText(const GUID& guid) {
    wchar_t text[40]{}; check(StringFromGUID2(guid, text, 40) > 0, "Format GUID");
    std::string result; for (const wchar_t c : std::wstring(text)) result.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(c))));
    return result;
}
struct FakePowerApi {
    DWORD ac = 0, dc = 0;
    bool yemanActive = true;
    int reads = 0, writes = 0, queries = 0, activations = 0;
    int failReadAt = 0, failWriteAt = 0, failActivateAt = 0, switchAwayAtQuery = 0;
    bool ignoreEnabling = false;
    std::vector<std::pair<bool, DWORD>> written;
    DWORD read(bool plugged, DWORD& value) {
        if (++reads == failReadAt) return ERROR_FILE_NOT_FOUND;
        value = plugged ? ac : dc; return ERROR_SUCCESS;
    }
    DWORD write(bool plugged, DWORD value) {
        written.emplace_back(plugged, value);
        if (++writes == failWriteAt) return ERROR_ACCESS_DENIED;
        if (ignoreEnabling && value == 1) return ERROR_SUCCESS;
        if (plugged) ac = value; else dc = value;
        return ERROR_SUCCESS;
    }
    DWORD activeIsYeman(bool& active) {
        ++queries;if(queries==switchAwayAtQuery)yemanActive=false;
        active = yemanActive; return ERROR_SUCCESS;
    }
    DWORD reactivateYeman() {
        check(yemanActive, "Never activate YMCC while another scheme is active");
        if (++activations == failActivateAt) return ERROR_ACCESS_DENIED;
        return ERROR_SUCCESS;
    }
};
int wmain(int argc, wchar_t** argv) {
    try {
        check(argc == 2 || (argc == 3 && std::wstring(argv[2]) == L"--live-read-only"),
            "Expected output directory and optional --live-read-only");
        const bool liveReadOnly = argc == 3;
        const std::filesystem::path out(argv[1]); std::filesystem::create_directories(out);
        std::vector<std::string> cases;
        check(guidText(Scheme) == "{1cb8b882-a900-4b9f-9bac-99d151e64441}", "Fixed YMCC scheme ID");
        check(guidText(Subgroup) == "{fea3413e-7e05-4911-9a71-700331f1c294}", "Subgroup ID");
        check(guidText(Setting) == "{0e796bdb-100d-47d6-a2d5-f7d2daa51f51}", "Wake-password setting ID");
        cases.push_back("Three GUIDs exactly match user-specified IDs; Windows adapter has no caller-selectable scheme");
        {
            FakePowerApi api;
            check(api.reads == 0 && api.writes == 0 && !Snapshot{}.enabled(), "No constructor/default IO");
            cases.push_back("Default state is off and constructing the domain performs zero system reads or writes");
            const auto result = apply(api, true);
            check(result.ok && result.state.ac == 1 && result.state.dc == 1 && result.reactivated && api.queries == 2 && api.activations == 1, "Enable AC/DC=1");
            check(api.written == std::vector<std::pair<bool, DWORD>>{{true, 1}, {false, 1}}, "Exactly AC and DC written");
            cases.push_back("User enable stores AC=DC=1, reads back and reapplies the already active YMCC plan once");
            const auto disabled = apply(api, false);
            check(disabled.ok && !disabled.state.enabled() && api.ac == 0 && api.dc == 0, "Disable AC/DC=0");
            cases.push_back("User disable writes AC=DC=0 (no password)");
        }
        {
            FakePowerApi api; api.yemanActive = false;
            const auto enabled = apply(api, true);
            check(enabled.ok && !enabled.reactivated && api.activations == 0 && !api.yemanActive, "Preserve Balanced active plan");
            const auto disabled = apply(api, false);
            check(disabled.ok && api.activations == 0 && api.ac == 0 && api.dc == 0, "Inactive YMCC edit");
            cases.push_back("When Balanced/another plan is active, only YMCC saved indices change; no plan activation occurs");
        }
        {
            FakePowerApi api; const auto result = apply(api, false);
            check(result.ok && !result.changed && api.writes == 0 && api.queries == 2 && api.activations == 1, "No unnecessary apply");
            cases.push_back("An explicit matching request avoids writes but reapplies the active YMCC plan once");
        }
        {
            FakePowerApi api;api.switchAwayAtQuery=2;
            const auto result=apply(api,true);
            check(result.ok&&result.state.ac==1&&result.state.dc==1&&!result.reactivated&&
                result.reactivationError==ERROR_SUCCESS&&api.queries==2&&api.activations==0&&!api.yemanActive,
                "A plan change during the first active-plan probe must not be reversed by the stale gesture");
            cases.push_back("The final pre-reactivation active-plan probe preserves a newly selected plan");
        }
        {
            FakePowerApi api; api.dc = 1;
            check(read(api).mixed() && read(api).enabled(), "Detect mixed state");
            check(apply(api, false).ok && api.ac == 0 && api.dc == 0, "Unify mixed AC/DC");
            cases.push_back("Previously mixed AC/DC indices become identical on user toggle");
        }
        {
            FakePowerApi api; api.failReadAt = 1;
            const auto result = apply(api, true);
            check(!result.ok && result.error == ERROR_FILE_NOT_FOUND && api.writes == 0 && api.activations == 0, "Missing plan no writes");
            cases.push_back("Missing/unreadable YMCC plan fails without creating a plan or falling back to Balanced");
        }
        {
            FakePowerApi api; api.failWriteAt = 2;
            const auto result = apply(api, true);
            check(!result.ok && std::string(result.stage) == "write-dc" && result.rollbackOk && api.ac == 0 && api.dc == 0, "Partial write rollback");
            cases.push_back("DC write failure restores original AC/DC; no half-enabled success ACK");
        }
        {
            FakePowerApi api; api.failWriteAt = 1;
            const auto result = apply(api, true);
            check(!result.ok && result.error == ERROR_ACCESS_DENIED && result.rollbackOk && api.ac == 0 && api.dc == 0, "Access denied rollback");
            cases.push_back("Access/policy write rejection reports failure and preserves original values");
        }
        {
            FakePowerApi api; api.ignoreEnabling = true;
            const auto result = apply(api, true);
            check(!result.ok && std::string(result.stage) == "readback" && result.rollbackOk && api.ac == 0 && api.dc == 0, "Silent policy readback failure");
            cases.push_back("Silent no-op writes are detected by readback, rather than claiming the setting took effect");
        }
        {
            FakePowerApi api; api.failActivateAt = 1;
            const auto result = apply(api, true);
            check(result.ok && api.ac == 1 && api.dc == 1 && !result.reactivated && result.reactivationError == ERROR_ACCESS_DENIED && api.activations == 1, "Confirmed stored indices are independent of activation refusal");
            cases.push_back("Activation refusal is reported separately; confirmed saved indices are not rolled back or retried");
        }
        {
            FakePowerApi api; api.failReadAt = 5;
            const auto result = apply(api, true);
            check(!result.ok && std::string(result.stage) == "final-readback" && result.rollbackOk && api.ac == 0 && api.dc == 0, "Readback failure rollback");
            cases.push_back("Saved-value readback failure rolls back instead of issuing an unverified success");
        }
        {
            FakePowerApi api; api.failWriteAt = 1;
            const auto result = apply(api, true);
            check(!result.ok && result.rollbackOk && api.writes == 1 && api.ac == 0 && api.dc == 0, "Unchanged rejection needs no rollback writes");
            cases.push_back("Rejected unchanged AC write does not falsely report failed rollback or issue extra writes");
        }
        {
            FakePowerApi api; api.ac = 2;
            check(!apply(api, true).ok && api.writes == 0 && api.activations == 0, "Invalid index rejection");
            cases.push_back("Invalid/unsupported indices are rejected without writes");
        }
        {
            int fallback = 0;
            const auto powerWrite = [&]() -> DWORD { ++fallback; return ERROR_SUCCESS; };
            check(writePlanIndex([] { return ERROR_ACCESS_DENIED; }, powerWrite) == ERROR_SUCCESS && fallback == 1,
                "Access denied falls back once to the power API");
            check(writePlanIndex([] { return ERROR_SUCCESS; }, powerWrite) == ERROR_SUCCESS && fallback == 1,
                "Successful registry write does not repeat");
            check(writePlanIndex([] { return ERROR_FILE_NOT_FOUND; }, powerWrite) == ERROR_FILE_NOT_FOUND && fallback == 1,
                "Missing scheme never reaches the power writer");
            bool revoked = false, stopped = false;
            try {
                writePlanIndex([&] { revoked = true; return ERROR_ACCESS_DENIED; }, powerWrite, [&] { return !revoked; });
            } catch (const std::runtime_error&) { stopped = true; }
            check(stopped && fallback == 1, "Revocation stops before fallback");
            cases.push_back("Only access denial triggers the one-shot fixed-plan API fallback; revocation and missing plans stop it");
        }
        {
            namespace pcie = ymcc::yeman_pcie_power_savings;
            check(guidText(pcie::Subgroup) == "{501a4d13-42af-4429-9fd1-a8218c268e20}" &&
                guidText(pcie::Setting) == "{ee12f906-d277-404b-b6da-e5fa1a576df5}", "PCIe ASPM setting IDs");
            FakePowerApi api;
            check(pcie::DefaultLevel == 2 && pcie::apply(api, pcie::DefaultLevel, false).ok &&
                api.ac == 2 && api.dc == 2 && api.activations == 1, "First startup applies max to AC and DC");
            auto noop = pcie::apply(api, 2, false);
            check(noop.ok && !noop.changed && api.writes == 2 && api.activations == 1, "Matching startup does not reapply");
            check(pcie::apply(api, 0, true).ok && api.ac == 0 && api.dc == 0, "Explicit zero is a valid saved level");
            api.yemanActive = false;
            check(pcie::apply(api, 1, true).ok && api.ac == 1 && api.dc == 1 && api.activations == 2,
                "Inactive YMCC can be edited without switching plans");
            api.failWriteAt = api.writes + 2;
            const auto partial = pcie::apply(api, 2, true);
            check(!partial.ok && partial.rollbackOk && api.ac == 1 && api.dc == 1, "Half-written PCIe setting is restored");
            check(!pcie::apply(api, 3, true).ok && api.ac == 1 && api.dc == 1, "Invalid level rejected");
            cases.push_back("PCIe ASPM: fixed GUIDs, default 2, explicit 0/1, no redundant startup apply, no plan switch, partial rollback, invalid level rejected");
            FakePowerApi restored;
            restored.ac = 2;
            restored.dc = 2;
            restored.yemanActive = false;
            const auto selectedOff = pcie::apply(restored, 0, false);
            check(selectedOff.ok && selectedOff.changed && !selectedOff.reactivated &&
                restored.ac == 0 && restored.dc == 0 && restored.activations == 0, "Saved zero overrides imported values without activating YMCC");
            check(pcie::apply(restored, 0, false).ok && restored.writes == 2 && restored.queries == 1,
                "Matching saved zero performs no write or active-scheme query");
            cases.push_back("PCIe ASPM: saved zero survives startup and restores both indices after plan import");

            FakePowerApi missing;
            missing.failReadAt = 1;
            check(!pcie::apply(missing, 2, false).ok && missing.writes == 0 && missing.queries == 0,
                "Missing plan is not created or activated by the setting");
            FakePowerApi refused;
            refused.failActivateAt = 1;
            const auto unapplied = pcie::apply(refused, 2, true);
            check(unapplied.ok && !unapplied.reactivated && unapplied.reactivationError == ERROR_ACCESS_DENIED &&
                refused.ac == 2 && refused.dc == 2, "Separate retained index and activation error receipts");
            check(pcie::apply(refused, 2, true).reactivated && refused.writes == 2 && refused.activations == 2,
                "Explicit retry reapplies without duplicating writes");
            bool expired = false;
            FakePowerApi stale;
            try { pcie::apply(stale, 2, false, [] { return false; }); }
            catch (const std::runtime_error&) { expired = true; }
            check(expired && stale.reads == 0 && stale.writes == 0 && stale.activations == 0,
                "Expired startup request is denied before touching the plan");
            cases.push_back("PCIe ASPM: missing plan and expired scope are read/write bounded; failed activation is separately retryable");
            FakePowerApi partialRevoked;
            expired = false;
            try { pcie::apply(partialRevoked, 2, true, [&] { return partialRevoked.writes == 0; }); }
            catch (const std::runtime_error&) { expired = true; }
            check(expired && partialRevoked.writes == 1 && partialRevoked.ac == 2 && partialRevoked.dc == 0 &&
                partialRevoked.queries == 0 && partialRevoked.activations == 0,
                "Revocation after PCIe AC commit suppresses DC, reactivation and rollback");
            cases.push_back("PCIe ASPM: revocation after AC commit cannot write DC, reactivate or roll back");
        }
        json live = nullptr;
        json pcieLive = nullptr;
        if (liveReadOnly) {
            // Only opt-in fixed-plan reads; never call either adapter's write or activation methods.
            WindowsPowerApi wakeSystem;
            const auto wake = read(wakeSystem);
            live = {{"known", wake.known}, {"ac", wake.ac}, {"dc", wake.dc}, {"win32Error", wake.error}};
            ymcc::yeman_pcie_power_savings::WindowsPowerApi pcieSystem;
            const auto pcieState = read(pcieSystem, {}, 2);
            pcieLive = {{"known", pcieState.known}, {"ac", pcieState.ac}, {"dc", pcieState.dc}, {"win32Error", pcieState.error}};
        }
        const json report = {{"suite", "Sleep wake password native"}, {"passed", cases.size()}, {"cases", cases},
            {"liveReadOnlyRequested", liveReadOnly}, {"liveReadOnly", live}, {"pcieLiveReadOnly", pcieLive},
            {"scope", "Production fixed-GUID transactions with fake Power APIs; optional fixed-plan reads only; no installed settings writes"}};
        std::ofstream result(out / "native-results.json");
        result << report.dump(2);
        result.close();
        check(static_cast<bool>(result), "Unable to write fixture results");
        std::cout << report.dump(2) << '\n'; return 0;
    } catch (const std::exception& e) {
        std::cerr << "Sleep wake password selftest failed: " << e.what() << '\n'; return 1;
    }
}
