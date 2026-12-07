// One bounded field read through the existing Steam transport; never starts or modifies Steam.
#define NOMINMAX
#include "steam_live_cdp.h"
#include "steam_native_focus_feedback.h"
#include "steam_native_record_identity.h"
#include <iostream>

namespace {
using Json = nlohmann::json;
namespace session = ymcc::steamsession;
namespace record = ymcc::steamrecordidentity;
constexpr wchar_t activeKey[] = L"Software\\Valve\\Steam\\ActiveProcess";

DWORD activeValue(const wchar_t* key) {
    DWORD value = 0, size = sizeof(value);
    if (RegGetValueW(HKEY_CURRENT_USER, activeKey, key, RRF_RT_REG_DWORD, nullptr, &value, &size) != ERROR_SUCCESS)
        return 0;
    return value;
}

std::uint64_t parseId(std::wstring_view s) {
    std::uint64_t value = 0;
    if (s.empty() || s.front() == L'0') return 0;
    for (auto c : s) {
        if (c < L'0' || c > L'9') return 0;
        const auto digit = static_cast<unsigned>(c - L'0');
        if (value > (UINT64_MAX - digit) / 10) return 0;
        value = value * 10 + digit;
    }
    return value;
}

Json classify(Json reply, DWORD account, DWORD appid, std::uint64_t gameId) {
    Json out = {{"appid", appid}, {"gameId", std::to_string(gameId)}, {"state", "unknown"}};
    const auto proof = record::consume(reply);
    const auto unknown = [&](const std::string& why) { out["status"] = why; return out; };
    if (reply.value("ok", Json{}) != true || reply.value("mutated", Json{}) != false)
        return unknown(reply.value("reason", std::string("read-failed")));
    const auto rows = reply.value("overviews", Json{});
    if (!rows.is_array() || rows.size() != 1 || !rows[0].is_object()) return unknown("overview-unavailable");
    const auto& row = rows[0];
    if (row.value("overviewAvailable", Json{}) != true || row.value("appid", Json{}) != appid ||
        row.value("gameidString", Json{}) != std::to_string(gameId)) return unknown("overview-identity-mismatch");
    out["exactOverview"] = true;
    out["localDisplayStatus"] = row.value("localDisplayStatus", Json{});
    out["rawInRunningList"] = row.value("inRunningList", Json{});
    out["canonicalInRunningList"] = row.value("canonicalInRunningList", Json{});
    if (!proof.available) return unknown(proof.reason);
    if (static_cast<DWORD>(proof.account64) != account || proof.appid != appid || proof.gameId64 != gameId)
        return unknown("exact-identity-mismatch");
    out["exactIdentityBracketed"] = true;
    if (reply.value("runningTruncated", Json{}) != false || reply.value("invalidRunningCount", Json{}) != 0)
        return unknown("running-list-incomplete");
    const auto status = out["localDisplayStatus"], raw = out["rawInRunningList"], canonical = out["canonicalInRunningList"];
    if (!status.is_number_integer() || !raw.is_boolean() || !canonical.is_boolean()) return unknown("local-state-unavailable");
    const bool local = status == 1 || status == 4;
    if (raw != canonical || raw != local || row.value("localRunning", Json{}) != local)
        return unknown("local-state-disagrees");
    out["status"] = "read";
    out["state"] = local ? "running" : "stopped";
    return out;
}

Json presentation(const Json& reply, DWORD appid, DWORD pid) {
    Json out = {{"gamePid",pid}, {"windowIdCount",nullptr}, {"popupCount",nullptr},
        {"popupContainsGamePid",nullptr}, {"popupReadStatus","diagnostic-unavailable"},
        {"nativeFocusedRelation","unknown"},
        {"nativeFocusableRelation","unknown"}, {"authority","diagnostic-only"}};
    const auto& windows = reply.at("overviews").at(0).value("windowIDs", Json{});
    if (windows.is_array() && windows.size() <= 16 && std::all_of(windows.begin(), windows.end(), [](const Json& id) {
            return id.is_string() && !id.get_ref<const std::string&>().empty() && id.get_ref<const std::string&>().size() <= 64;
        })) out["windowIdCount"] = windows.size();
    const auto popup = reply.value("overlayPopupCacheDiagnostic", Json{});
    if (popup.is_object() && popup.value("implementation",Json{}) == "steam-overlay-popup-cache-v1" &&
        popup.value("readOnly",Json{}) == true) {
        const auto rows = popup.value("rows", Json{});
        if (rows.is_array() && rows.size() == 1 && rows.front().is_object()) {
            const auto& row = rows.front();
            const auto keys = row.value("pidCandidates",Json{});
            const auto reason = row.value("reason",Json{});
            if (row.value("appid",Json{}) == appid && reason.is_string() &&
                reason.get_ref<const std::string&>().size() <= 48) out["popupReadStatus"] = reason;
            if (popup.value("sourceMatched",Json{}) == true && row.value("appid",Json{}) == appid &&
                row.value("available",Json{}) == true &&
                keys.is_array() && keys.size() <= 64 && row.value("popupCount",Json{}) == keys.size() &&
                std::all_of(keys.begin(),keys.end(),[](const Json& key) {
                    return key.is_number_unsigned() && key.get<std::uint64_t>() <= MAXDWORD;
                })) {
                out["popupCount"] = keys.size();
                out["popupContainsGamePid"] = std::find(keys.begin(),keys.end(),Json(pid)) != keys.end();
                out["popupReadStatus"] = "read";
            }
        }
    }
    const auto focus = ymcc::steamlink::compareNativeFocus(reply,appid,pid);
    out["nativeFocusedRelation"] = focus.at("focusedRelation");
    out["nativeFocusableRelation"] = focus.at("focusableRelation");
    return out;
}

int selftest() {
    constexpr DWORD account = 302, appid = 0xfedcba98u;
    constexpr std::uint64_t gameId = (static_cast<std::uint64_t>(appid) << 32) | 0x02000000u;
    const Json proof = {{"status","observed"}, {"source","steam-ui-exact-native-record-identity"},
        {"steamid64",std::to_string(0x0110000100000000ull | account)}, {"appid",appid}, {"gameid64",std::to_string(gameId)}};
    const Json baseline = {{"ok",true}, {"mutated",false}, {"runningTruncated",false}, {"invalidRunningCount",0},
        {"_ymccPrivateNativeRecord",proof}, {"overviews",Json::array({{{"overviewAvailable",true}, {"appid",appid},
          {"gameidString",std::to_string(gameId)}, {"localDisplayStatus",11}, {"inRunningList",false},
          {"canonicalInRunningList",false}, {"localRunning",false}, {"mostAvailableDisplayStatus",4}}})}};
    const auto check = [&](const Json& reply, const char* state, const char* label) {
        const auto output = classify(reply, account, appid, gameId);
        if (output.value("state", std::string{}) != state || output.dump().find("steamid64") != std::string::npos)
            throw std::runtime_error(label);
        std::cout << "PASS " << label << '\n';
    };
    check(baseline,"stopped","remote-available-does-not-count-as-local-running");
    auto r = baseline;
    auto& row = r["overviews"][0];
    row["localDisplayStatus"] = 4; row["localRunning"] = true;
    check(r,"unknown","running-local-status-alone-not-enough");
    row["inRunningList"] = true; row["canonicalInRunningList"] = true;
    check(r,"running","exact-id-and-local-running-list-agree");
    r["runningTruncated"] = true;
    check(r,"unknown","truncated-list-not-proof");
    r = baseline; r["overviews"][0]["gameidString"] = "42";
    check(r,"unknown","another-gameid-not-proof");
    r = baseline; r["_ymccPrivateNativeRecord"]["steamid64"] = "42";
    check(r,"unknown","different-account-not-proof");
    r = baseline; r["overviews"][0]["localDisplayStatus"] = nullptr;
    check(r,"unknown","missing-local-status-not-stopped");
    r = baseline; r.erase("_ymccPrivateNativeRecord");
    check(r,"unknown","missing-identity-bracket-not-proof");
    constexpr DWORD gamePid = 40, entryPid = 80;
    const auto checkPresentation = [&](const Json& reply,Json windows,Json popup,const char* focus,const char* label) {
        const auto result = presentation(reply,appid,gamePid);
        if (result.at("windowIdCount") != windows || result.at("popupContainsGamePid") != popup ||
            result.at("nativeFocusableRelation") != focus) throw std::runtime_error(label);
        std::cout << "PASS " << label << '\n';
    };
    checkPresentation(baseline,nullptr,nullptr,"unknown","missing-presentation-is-unknown");
    r = baseline;
    r["overviews"][0]["windowIDs"] = Json::array();
    r["overlayPopupCacheDiagnostic"] = {{"implementation","steam-overlay-popup-cache-v1"},{"sourceMatched",true},
        {"readOnly",true},{"rows",Json::array({{{"appid",appid},{"available",true},{"popupCount",1},
            {"pidCandidates",Json::array({entryPid})}}})}};
    const Json entry = {{"appid",appid},{"pid",entryPid},{"windowid",2}};
    r["nativeFocusFeedback"] = {{"available",true},{"callbackReceived",true},{"ownSubscriptionUnregistered",true},
        {"implementation","steam-native-focus-feedback-v1"},{"source","steam-native-focus-subscription"},
        {"focused",entry},{"focusable",Json::array({entry})}};
    checkPresentation(r,0,false,"same-app-different-pid","entry-focus-and-popup-are-not-game-presentation");
    r["overviews"][0]["windowIDs"] = Json::array({"1"});
    r["overlayPopupCacheDiagnostic"]["rows"][0]["pidCandidates"] = Json::array({gamePid});
    r["nativeFocusFeedback"]["focusable"][0]["pid"] = gamePid;
    checkPresentation(r,1,true,"contains-original-pid-and-appid","exact-game-diagnostics-stay-separate-from-card-state");
    r["overlayPopupCacheDiagnostic"]["rows"][0]["appid"] = appid - 1;
    checkPresentation(r,1,nullptr,"contains-original-pid-and-appid","foreign-popup-is-not-valid-negative");
    return 0;
}
} // namespace

int wmain(int argc, wchar_t** argv) try {
    if (argc == 2 && std::wstring_view(argv[1]) == L"--selftest") return selftest();
    if (argc != 5 && argc != 6) throw std::runtime_error("expected Steam root, Steam PID, AppID, full GameID and optional game PID");
    const std::wstring root = argv[1];
    const auto pid = parseId(argv[2]), appid = parseId(argv[3]), gameId = parseId(argv[4]);
    if (!pid || pid > MAXDWORD || appid < 0x80000000ull || appid > MAXDWORD ||
        gameId != ((appid << 32) | 0x02000000ull)) throw std::runtime_error("invalid PID or shortcut identity");
    const auto account = activeValue(L"ActiveUser");
    if (!account || activeValue(L"pid") != pid) throw std::runtime_error("Steam registry binding unavailable");
    session::Session expected{root, static_cast<DWORD>(pid), account, 0};
    std::unique_ptr<void, decltype(&CloseHandle)> steam(session::verifiedProcess(expected.pid, root, &expected.created), &CloseHandle);
    DWORD ownerSession = 0, probeSession = 0;
    if (!steam || !ProcessIdToSessionId(expected.pid, &ownerSession) ||
        !ProcessIdToSessionId(GetCurrentProcessId(), &probeSession) || ownerSession != probeSession)
        throw std::runtime_error("Steam process identity unavailable");
    const auto gamePid = argc == 6 ? parseId(argv[5]) : 0;
    std::unique_ptr<void, decltype(&CloseHandle)> game(nullptr, &CloseHandle);
    std::uint64_t gameBirth = 0;
    if (argc == 6) {
        if (!gamePid || gamePid > MAXDWORD || gamePid == pid) throw std::runtime_error("invalid game PID");
        game.reset(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE,FALSE,static_cast<DWORD>(gamePid)));
        FILETIME created{}, exited{}, kernel{}, user{};
        DWORD gameSession = 0;
        if (!game || !ProcessIdToSessionId(static_cast<DWORD>(gamePid),&gameSession) || gameSession != ownerSession ||
            !GetProcessTimes(game.get(),&created,&exited,&kernel,&user)) throw std::runtime_error("game identity unavailable");
        gameBirth = (static_cast<std::uint64_t>(created.dwHighDateTime) << 32) | created.dwLowDateTime;
    }
    const auto current = [&] { return WaitForSingleObject(steam.get(), 0) == WAIT_TIMEOUT &&
        (!game || WaitForSingleObject(game.get(), 0) == WAIT_TIMEOUT) &&
        activeValue(L"pid") == expected.pid && activeValue(L"ActiveUser") == account; };
    Json request = {{"operation","sleep.inspect"}, {"account",account}, {"appids",Json::array({appid})},
        {"runningLinkRead",true}, {"nativeRecordIdentityRead",true}};
    if (game) request["nativeFocusFeedbackRead"] = true;
    if (!current()) throw std::runtime_error("Steam or game process not current before read");
    auto reply = ymcc::steamlive::run(root, request, {}, 3000, current, &expected);
    if (!current()) throw std::runtime_error("Steam process, game process or registry account changed");
    auto output = classify(reply, account, static_cast<DWORD>(appid), gameId);
    if (game && output["state"] != "unknown") {
        output["presentation"] = presentation(reply,static_cast<DWORD>(appid),static_cast<DWORD>(gamePid));
        output["presentation"]["gameBirth100ns"] = std::to_string(gameBirth);
    }
    output["steamPid"] = pid;
    output["steamBirth100ns"] = std::to_string(expected.created);
    std::cout << output.dump(2) << '\n';
    return output["state"] == "unknown" ? 2 : 0;
} catch (const std::exception& error) {
    std::cerr << "card-readback: " << error.what() << '\n';
    return 1;
}
