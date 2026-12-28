"""Offline default-off/high-frequency buffering gate. Never runs YMCC or hardware.

Compile extracted real startup/IPC/domain-writer functions with fake settings and
fixture-only paths. Uses the existing MSVC compiler; no install or policy change.
"""
from __future__ import annotations
import argparse, datetime, hashlib, json, os, pathlib, subprocess
from log_frequency_selftest import ROOT, extract

SIGNATURES = [
    'static auto& domainGateRequests(bool enable) noexcept {',
    'static unsigned long long& domainGateLastPublished() noexcept {',
    'static json domainGateRequestEvidence() {',
    'static json domainGateSaveEvidence() {',
    'static json domainGateAppliedEvidence() {',
    'static bool domainLogEnabled(const char* domain) {',
    'static bool sensorDetailLoggingGate() {',
    'static bool logGateShouldRecover(bool sectionHasVirtual, bool sectionVirtual, bool flagPresent) {',
    'static bool logSettingExplicitlyEnabled(const json& section, const char* key) {',
    'static bool detailedLogFlagEnabled(const std::wstring& path) {',
    'static std::atomic<const char*>& domainGateStartupOrigin() noexcept {',
    'static const char* syncDiagnosticHostFlag(const std::wstring& flag, bool enabled) noexcept {',
    'static std::atomic<const char*>& inputHostFlagSyncOutcome() noexcept {',
    'static std::atomic<const char*>& fanHostFlagSyncOutcome() noexcept {',
    'static void fanDiagnosticsApplyEnabled(bool enabled) {',
    'static void domainLogsLoadConfig() {',
    'static bool domainLogsSaveConfig() {',
    'static std::string exportGateTimelineSection() {',
    'static void domainLogGateRecord(const char* source, bool enabled) {',
    'static void inputHostCostFlagSync() {',
    'static void rotateOneLogFile(const std::wstring& path, unsigned long long maxBytes) {',
    'static std::wstring domainLogPath(const char* domain) {',
    'static int domainLogStreamIndex(const char* domain) {',
    'static void flushDomainLogs(bool closeStreams) {',
    'static void decorateDomainLogWriter(json& line) {',
    'template<class Detail>\nstatic void appendDomainLogRecord(',
    'static void appendDomainLog(const char* domain, const char* event, const json& detail) {',
]
HANDLERS = ['logs.domainSetEnabled', 'logs.domainClear', 'logs.domainExport', 'fanLog.setEnabled']

PRELUDE = r"""
#define NOMINMAX
#include <windows.h>
#include <algorithm>
#include <atomic>
#include <cstring>
#include <deque>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <mutex>
#include <sstream>
#include <semaphore>
#include <string>
#include <thread>
#include <vector>
#include "json.hpp"
#include "log_frequency_policy.h"
#include "log_snapshot_state.h"
#include "gamepad_driver_setup.h"
#include "hidhide_snapshot_target_log.h"
#include "oem_key_catalog_log.h"
#include "screen_touchpad_log_scope.h"
#include "buffered_domain_log.h"
#include "tick_log_encoding.h"
#include "model_adaptation_summary.h"
#include "log_export_evidence.h"
#include "sleep_fact_log_record.h"
#include "input_host_diagnostic_dispatch.h"
#include "diagnostic_log_maintenance.h"
#include "oem_shortcut_trace.h"
using json = nlohmann::json;
static const std::string* inputHostCriticalDiagnosticReplayDomainPayload() noexcept;
static const std::string* inputHostCriticalDiagnosticReplayTime() noexcept;
static void inputHostDeferDomainDiagnostic(const char*,const char*,const json&) noexcept;
static void inputHostDeferNativeDiagnostic(const char*,json,bool,bool=false) noexcept;
static int gateFault=0;
static unsigned monitorAttempts=0,flushAttempts=0;
static void failGateObserver(int which) {
    if(gateFault==which){gateFault=0;throw std::bad_alloc();}
}
static void monitorDetailGateChanged(bool){++monitorAttempts;failGateObserver(2);}
static std::mutex g_domainLogGateWriteMx;
static std::atomic<bool> g_exitRequested{false};
static ymcc::oemShortcutTrace::Buffer g_oemShortcutTrace;
struct PowerWriteAdmissionRejected { explicit PowerWriteAdmissionRejected(const char* = nullptr){} };
static std::function<void()> onMaintenanceCheck;
// The extracted writers take std::lock_guard<std::mutex>. Observe the same
// mutex immediately before acquisition, only on the selected replay thread.
struct FixtureWriterMutex {
    std::mutex value;
    inline static thread_local FixtureWriterMutex* target=nullptr;
    inline static thread_local std::binary_semaphore* blocked=nullptr;
    operator std::mutex&() {
        if(this==target){
            target=nullptr;
            if(value.try_lock())value.unlock();
            else blocked->release();
        }
        return value;
    }
    void lock(){value.lock();}
    bool try_lock(){return value.try_lock();}
    void unlock(){value.unlock();}
};
struct PowerPolicyWriteScope {
    explicit PowerPolicyWriteScope(const json& args, const char** = nullptr) {
        if(args.at("powerScope")!=json::array({7,2,11}) || args.at("powerPublicationRevision")!=13)
            throw PowerWriteAdmissionRejected{};
    }
    const char* publicationFailure() const {return publicationCurrent()?nullptr:"revoked";}
    bool publicationCurrent() const {
        if(onMaintenanceCheck)std::exchange(onMaintenanceCheck,{})();
        return !g_exitRequested.load();
    }
};
static json fixturePermit(json args){
    args["powerScope"]=json::array({7,2,11});args["powerPublicationRevision"]=13;
    return args;
}
static void flushTdpObservationLogs(bool = false) {}
namespace fspath = std::filesystem;
static std::wstring g_fixtureRoot, g_exportRoot;
static bool failFanApiRoot=false,failFanPathEncoding=false;
static std::wstring yemancc_data_dir() {
    if(failFanApiRoot)throw std::bad_alloc();
    return g_fixtureRoot;
}
static std::wstring fan_host_state_dir() { return g_fixtureRoot; }
static std::string W2U(const std::wstring& v) {
    if(failFanPathEncoding)throw std::bad_alloc();
    return std::string(v.begin(), v.end());
}
static unsigned long long kLogMaxBytes = 5ull * 1024 * 1024;
static FixtureWriterMutex g_domainLogMx;
static ymcc::logging::BufferedDomainLog g_domainLogStreams[6];
static std::atomic<bool> g_domainLogEnabled[2] = {false, false};
static std::atomic<bool> g_sensorDetailLogging{false}, g_fanLogEnabled{false};
static std::wstring g_fanLogFile;
static std::mutex g_fanLogMtx;
static std::mutex g_domainLogGateTimelineMx;
struct GateTimelineFixture : std::vector<std::pair<std::string, ULONGLONG>> {
    void emplace_back(std::string value,ULONGLONG tick) {
        failGateObserver(5);
        std::vector<std::pair<std::string, ULONGLONG>>::emplace_back(std::move(value),tick);
    }
};
static GateTimelineFixture g_domainLogGateTimeline;
static ULONGLONG g_domainLogGateTrimmed = 0;
static bool g_domainLogGateKnown = false, g_domainLogGateLast = false;
static json fixtureSettings = json::object(), baseRows = json::array();
static unsigned settingsWrites = 0;
static std::string fixtureTime="2000-01-01T00:00:00.000";
static std::string nativeLifecycleTimestamp() { failGateObserver(1);return fixtureTime; }
static bool fixturePrimaryRead = true;
static json ymSettingsFields(const char* name, std::initializer_list<const char*>, bool* primary) {
    *primary=fixturePrimaryRead;
    return fixtureSettings.value(name, json::object());
}
struct SettingsLockTimeout {};
static int saveFault=0;
static bool ymSettingsWriteSection(const char* name, json value) {
    ++settingsWrites;
    if(saveFault==3)throw SettingsLockTimeout{};
    if(saveFault==1)return false;
    if(saveFault==2)throw std::runtime_error("fixture-settings-fault");
    fixtureSettings[name] = std::move(value); return true;
}
static void appendNativeLifecycleLog(const char* event, json detail) { failGateObserver(4);detail["event"] = event; baseRows.push_back(std::move(detail)); }
static bool domainLogsSaveConfig();
static void domainLogGateRecord(const char* source, bool enabled);
static void inputHostCostFlagSync();
static void flushDomainLogs(bool closeStreams = false);
static void flushNativeLifecycleLogs(bool closeDetail = false) { ++flushAttempts;failGateObserver(3);flushDomainLogs(closeDetail); }
static unsigned fixtureFanWriteFailures=0;
static void writeFanDiagnosticLog(const std::string& event,const json&) {
    failGateObserver(6);
    if(event=="logging-flag-write-failed")++fixtureFanWriteFailures;
}
static HRESULT fixtureGetDesktop(int, DWORD, HANDLE, PWSTR* result) {
    *result = new wchar_t[g_exportRoot.size()+1];
    std::copy(g_exportRoot.begin(), g_exportRoot.end(), *result); (*result)[g_exportRoot.size()] = 0;
    return S_OK;
}
static void fixtureFree(void* ptr) { delete[] static_cast<wchar_t*>(ptr); }
#define SHGetKnownFolderPath fixtureGetDesktop
#define FOLDERID_Desktop 0
#define CoTaskMemFree fixtureFree
"""
TESTS = r"""
static json checks = json::array();
static void check(const char* name, bool pass) { checks.push_back({{"name", name}, {"pass", pass}}); }
static std::vector<json> readRows(const fspath::path& path) {
    std::vector<json> rows; std::ifstream f(path);
    for(std::string line; std::getline(f,line);) if(!line.empty()) rows.push_back(json::parse(line));
    return rows;
}
// FOCUS_RESULT_FIXTURE
// SWITCH_SETTLE_FIXTURE
static void reset(const fspath::path& root, const wchar_t* name) {
    flushDomainLogs(true);
    g_fixtureRoot = (root/name).wstring(); fspath::create_directories(g_fixtureRoot);
    g_exportRoot = (root/L"exports").wstring(); fspath::create_directories(g_exportRoot);
    fixtureSettings = json::object(); baseRows = json::array(); settingsWrites=0;
    g_domainLogEnabled[0]=false; g_domainLogEnabled[1]=false; g_sensorDetailLogging=false; g_fanLogEnabled=false;
    g_domainLogGateKnown=false; g_domainLogGateLast=false; g_domainLogGateTimeline.clear(); g_domainLogGateTrimmed=0;
    kLogMaxBytes = 5ull * 1024 * 1024;
}
static void flag(std::string_view content) {
    std::ofstream f(fspath::path(g_fixtureRoot)/L"fan-logging-enabled.flag", std::ios::binary); f.write(content.data(),content.size());
}
static void blockedRotation(const fspath::path& root,bool holdBackup) {
    reset(root,holdBackup?L"held-backup":L"held-active");
    const auto active=domainLogPath("gyro-sampling"), history=active+L".1";
    constexpr unsigned long long limit=2ull*1024*1024;
    const std::string seed=std::string(limit-1,'x')+'\n',old="{\"event\":\"previous-evidence\"}\n";
    {std::ofstream f(active,std::ios::binary);f<<seed;}
    {std::ofstream f(history,std::ios::binary);f<<old;}
    const auto read=[](const std::wstring& path){
        std::ifstream f(path,std::ios::binary);
        return std::string(std::istreambuf_iterator<char>(f),{});
    };
    HANDLE held=CreateFileW((holdBackup?history:active).c_str(),GENERIC_READ,
        FILE_SHARE_READ|FILE_SHARE_WRITE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
    check("rotation-fixture-file-held",held!=INVALID_HANDLE_VALUE);
    if(held==INVALID_HANDLE_VALUE)return;
    ymcc::logging::BufferedDomainLog stream;
    const auto add=[&](const char* row,unsigned long long tick){
        return stream.append(active,row,tick,true,limit,ymcc::logging::rotateLogHistory);
    };
    const bool wrote=add("first",100)&&add("held",1099);
    const auto blocked=stream.evidenceSnapshot();
    const auto prior=read(history);
    const auto before=read(active);
    CloseHandle(held);
    check(holdBackup?"held-backup-preserves-both-files":"held-active-preserves-both-files",
          wrote&&prior==old&&before==seed+"first\nheld\n");
    check("blocked-rotation-records-one-reopen-and-waits-999ms",
          blocked.rotation.attempts==1&&blocked.rotation.reopenedAtOrAboveLimit==1&&
          blocked.failureObservations==1&&blocked.last.stage&&
          std::string_view(blocked.last.stage)=="rotation-size-still-at-limit");
    const bool resumed=add("recovered",1100);
    const auto after=stream.evidenceSnapshot();
    stream.close();
    const auto beforeReceipt=ymcc::logexport::bufferedLogEvidence("gyro-motion-samples.log",blocked);
    const auto afterReceipt=ymcc::logexport::bufferedLogEvidence("gyro-motion-samples.log",after);
    std::ofstream evidence(fspath::path(g_fixtureRoot)/"rotation.json");
    evidence<<json{{"blocked",beforeReceipt},{"recovered",afterReceipt},
        {"oldBackupBytesAtBlock",prior.size()},{"expectedOldBackupBytes",old.size()},{"activeBytesAtBlock",before.size()}};
    evidence.close();
    const auto& outcome=afterReceipt.at("rotationCallsV1");
    check("replacement-error-code-survives-next-success",evidence.good()&&outcome.at("replaced")==1&&
          outcome.at("replaceErrors")==1&&outcome.at("sizeErrors")==0&&outcome.at("belowLimit")==0&&
          outcome.at("lastError")==beforeReceipt.at("rotationCallsV1").at("lastError")&&
          outcome.at("lastError").at("stage")=="replace"&&outcome.at("lastError").at("attemptTickMs")==100&&
          outcome.at("lastError").at("code").is_number_unsigned());
    check("rotation-recovery-at-1000ms-retains-exact-prefix",
          resumed&&after.rotation.attempts==2&&after.rotation.reopenedBelowLimit==1&&
          after.rotation.reopenedAtOrAboveLimit==1&&after.failureObservations==1&&
          read(history)==before&&read(active)=="recovered\n");
}
int wmain(int argc, wchar_t** argv) {
    if(argc!=2)return 2;
    const fspath::path root(argv[1]);
    checkFocusSubmitEvidence(root);
    switchFixture::run(root);
    blockedRotation(root,false);
    blockedRotation(root,true);
    {
        const auto path=(root/L"rotation-wrapper.log").wstring();
        const auto missing=ymcc::logging::rotateLogHistory(path,4);
        {std::ofstream f(path,std::ios::binary);f<<"1234";}
        {std::ofstream f(path+L".1",std::ios::binary);f<<"old";}
        const auto belowLimit=ymcc::logging::rotateLogHistory(path,5);
        check("rotation-query-error-and-below-limit-distinct",
            missing.state==ymcc::logging::LogRotationResult::State::SizeError&&missing.code!=0&&
            belowLimit.state==ymcc::logging::LogRotationResult::State::BelowLimit&&fspath::file_size(path+L".1")==3);
        rotateOneLogFile(path,4);
        check("unbuffered-wrapper-replaces-on-exact-threshold",!fspath::exists(path)&&fspath::file_size(path+L".1")==4);
    }
    const auto priorRequests=domainGateRequestEvidence(); // focus tests share this process
    const auto startup=[] {return std::string(domainGateStartupOrigin().load());};
    check("startup-gate-not-yet-observed",startup()=="not-observed");
    reset(root,L"fresh"); domainLogsLoadConfig();
    check("startup-gate-missing-key",startup()=="primary-key-absent");
    check("unbound-set-clear-export-denied",domainSetHandler({{"domain","virtual"},{"enabled",true}})["ok"]==false &&
          domainClearHandler({{"domain","virtual"}})["ok"]==false && domainExportHandler({{"domain","virtual"}})["ok"]==false &&
          settingsWrites==0 && !g_domainLogEnabled[1]);
    check("fresh-no-config-all-high-frequency-gates-off", !g_domainLogEnabled[0] && !g_domainLogEnabled[1] && !g_sensorDetailLogging && !g_fanLogEnabled);
    check("fresh-no-config-no-cost-flag-no-settings-write", !fspath::exists(fspath::path(g_fixtureRoot)/L"input-host-cost-enabled.flag") && settingsWrites==0);
    for(int i=0;i<1000;++i) appendDomainLog("virtual","fixture-sample",{{"index",i}});
    check("off-1000-samples-no-file-or-open-stream", !fspath::exists(fspath::path(g_fixtureRoot)/L"virtual-gamepad.log") && !g_domainLogStreams[1].isOpen());
    reset(root,L"explicit-off"); fixtureSettings["domainLogs"]={{"virtual",false},{"gyro",true}}; fixtureSettings["fan"]={{"diagnosticLoggingEnabled",true}}; flag("enabled"); domainLogsLoadConfig();
    check("startup-gate-primary-off",startup()=="primary-off");
    check("explicit-off-wins-over-stale-gyro-legacy-and-enabled-flag", !g_domainLogEnabled[0] && !g_domainLogEnabled[1] && settingsWrites==0 && !g_sensorDetailLogging && !g_fanLogEnabled);
    reset(root,L"backup-on"); fixtureSettings["domainLogs"]={{"virtual",true},{"gyro",true}};
    fixturePrimaryRead=false; flag("enabled"); domainLogsLoadConfig(); fixturePrimaryRead=true;
    check("startup-gate-fallback-ignored",startup()=="fallback-on-ignored");
    check("backup-on-is-not-current-opt-in", !g_domainLogEnabled[0] && !g_domainLogEnabled[1] &&
          !g_sensorDetailLogging && !g_fanLogEnabled && settingsWrites==0 &&
          !fspath::exists(fspath::path(g_fixtureRoot)/L"input-host-cost-enabled.flag"));
    reset(root,L"explicit-on"); fixtureSettings["domainLogs"]={{"virtual",true},{"gyro",false}};domainLogsLoadConfig();
    check("startup-gate-primary-on",startup()=="primary-on");
    check("explicit-on-retained-and-unified-after-restart", g_domainLogEnabled[0] && g_domainLogEnabled[1] && g_sensorDetailLogging && g_fanLogEnabled && settingsWrites==0);
    reset(root,L"legacy");fixtureSettings["input"]={{"diagnostics",{{"inputLoggingEnabled",true}}}};domainLogsLoadConfig();
    check("legacy-fields-do-not-enable-unified-detail", !g_domainLogEnabled[0] && !g_domainLogEnabled[1] && settingsWrites==0);
    reset(root,L"legacy-malformed");fixtureSettings["fan"]={{"diagnosticLoggingEnabled","true"}};fixtureSettings["input"]={{"diagnostics",{{"inputLoggingEnabled",1}}}};fixtureSettings["sleep"]={{"factMonitorEnabled",json::array()}};domainLogsLoadConfig();
    check("malformed-legacy-is-not-opt-in", !g_domainLogEnabled[0] && !g_domainLogEnabled[1] && settingsWrites==0);
    reset(root,L"flag-empty");flag("");domainLogsLoadConfig();check("empty-leftover-flag-does-not-enable", !g_domainLogEnabled[1] && settingsWrites==0);
    reset(root,L"flag-disabled");flag("disabled");domainLogsLoadConfig();check("disabled-leftover-flag-does-not-enable", !g_domainLogEnabled[1] && settingsWrites==0);
    reset(root,L"flag-enabled");flag(" \r\nEnAbLeD\t");domainLogsLoadConfig();check("explicit-enabled-flag-does-not-enable-by-itself", !g_domainLogEnabled[0] && !g_domainLogEnabled[1] && settingsWrites==0);
    reset(root,L"flag-one");flag("1");domainLogsLoadConfig();check("explicit-one-flag-does-not-enable-by-itself", !g_domainLogEnabled[1] && settingsWrites==0);
    reset(root,L"flag-large");flag(std::string(200,'x'));domainLogsLoadConfig();check("oversized-flag-is-not-consent", !g_domainLogEnabled[1] && settingsWrites==0);
    reset(root,L"flag-unreadable");flag("enabled");const auto flagPath=fspath::path(g_fixtureRoot)/L"fan-logging-enabled.flag";
    HANDLE heldFlag=CreateFileW(flagPath.c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);domainLogsLoadConfig();
    check("unreadable-flag-is-not-consent", heldFlag!=INVALID_HANDLE_VALUE && !g_domainLogEnabled[1] && settingsWrites==0);if(heldFlag!=INVALID_HANDLE_VALUE)CloseHandle(heldFlag);
    reset(root,L"explicit-malformed");fixtureSettings["domainLogs"]={{"virtual","true"},{"gyro",true}};flag("enabled");domainLogsLoadConfig();check("malformed-authoritative-key-is-fail-closed", !g_domainLogEnabled[0] && !g_domainLogEnabled[1] && settingsWrites==0);
    check("startup-gate-malformed",startup()=="primary-key-invalid");
    reset(root,L"setter");
    fixturePrimaryRead=false; domainLogsLoadConfig(); fixturePrimaryRead=true;
    check("startup-gate-primary-unconfirmed",startup()=="primary-unconfirmed");
    auto missing=domainSet({{"domain","virtual"}});
    check("setter-missing-enabled-rejected-no-side-effects", missing["ok"]==false && missing["reason"]=="enabled-boolean-required" && !g_domainLogEnabled[1] && settingsWrites==0);
    bool badTypeSafe=true;
    for(auto value:json::array({1,"true",nullptr,json::object(),json::array()})) {
        auto result=domainSet({{"domain","virtual"},{"enabled",value}});
        badTypeSafe=badTypeSafe && result["ok"]==false && !g_domainLogEnabled[1] && settingsWrites==0;
    }
    check("setter-nonboolean-enabled-rejected-no-side-effects",badTypeSafe);
    check("setter-unknown-domain-rejected",domainSet({{"domain","unknown"},{"enabled",true}})["ok"]==false && settingsWrites==0);
    check("setter-explicit-on-unifies-derived-gates",domainSet({{"domain","virtual"},{"enabled",true}})["ok"]==true && g_domainLogEnabled[0] && g_domainLogEnabled[1] && g_sensorDetailLogging && g_fanLogEnabled);
    check("setter-explicit-off-unifies-derived-gates",domainSet({{"domain","gyro"},{"enabled",false}})["ok"]==true && !g_domainLogEnabled[0] && !g_domainLogEnabled[1] && !g_sensorDetailLogging && !g_fanLogEnabled && !fspath::exists(fspath::path(g_fixtureRoot)/L"input-host-cost-enabled.flag"));
    check("runtime-toggle-does-not-rewrite-startup",startup()=="primary-unconfirmed");
    const auto saves=settingsWrites;fanSet(json::object());check("fan-getter-missing-enabled-remains-read-only",settingsWrites==saves && !g_domainLogEnabled[1]);
    const auto counters=domainGateRequestEvidence();
    check("domain-requests-distinguish-rejection-and-applied-directions",
        counters["enable"]["missingProof"]==priorRequests["enable"]["missingProof"].get<unsigned long long>()+1 &&
        counters["enable"]["applied"]==priorRequests["enable"]["applied"].get<unsigned long long>()+1 &&
        counters["disable"]["applied"]==priorRequests["disable"]["applied"].get<unsigned long long>()+1 &&
        counters["disable"]["missingProof"]==priorRequests["disable"]["missingProof"]);
    const auto savedBeforeFault=domainGateSaveEvidence();
    const auto writesBeforeFault=settingsWrites;
    saveFault=1;
    const auto runtimeOnly=domainSet({{"domain","virtual"},{"enabled",true}});
    check("same-attempt-save-false",domainGateAppliedEvidence()["enable"]["save"]=="returnedFalse");
    check("domain-save-false-not-success-runtime-on",
        runtimeOnly.value("ok",true)==false && runtimeOnly.value("reason","")=="settings-save-unconfirmed" &&
        runtimeOnly.value("runtimeApplied",false) && runtimeOnly.value("virtual",false) &&
        fixtureSettings["domainLogs"]["virtual"]==false && g_sensorDetailLogging && g_fanLogEnabled &&
        settingsWrites==writesBeforeFault+1);
    saveFault=0;
    const auto explicitOn=domainSet({{"domain","virtual"},{"enabled",true}});
    const auto gateBeforeOff=ymcc::logging::replayEpoch::detail.load();
    saveFault=2;
    const auto notSaved=domainSet({{"domain","virtual"},{"enabled",false}});
    check("domain-save-exception-does-not-skip-off-retirement-or-derived-gates",
        explicitOn["ok"]==true && notSaved["ok"]==false && notSaved["reason"]=="settings-save-unconfirmed" &&
        notSaved["runtimeApplied"]==true && notSaved["virtual"]==false && notSaved["gyro"]==false &&
        fixtureSettings["domainLogs"]["virtual"]==true && !g_sensorDetailLogging && !g_fanLogEnabled &&
        !g_domainLogEnabled[1] && ymcc::logging::replayEpoch::detail.load()==gateBeforeOff+1 &&
        !fspath::exists(fspath::path(g_fixtureRoot)/L"input-host-cost-enabled.flag") &&
        settingsWrites==writesBeforeFault+3);
    const auto observedSaves=domainGateSaveEvidence();
    const auto outcomes=domainGateAppliedEvidence();
    check("outcome-independent-directions",outcomes["disable"]["save"]=="threw" &&
        outcomes["enable"]["save"]=="returnedTrue" &&
        outcomes["enable"]["ordinal"]==domainGateRequestEvidence()["enable"]["applied"]);
    (void)domainSetHandler({{"domain","virtual"},{"enabled",true}});
    check("refusal-preserves-outcome",domainGateAppliedEvidence()==outcomes);
    check("domain-save-evidence-separates-false-exception-and-success",
        observedSaves["enable"]["returnedTrue"]==savedBeforeFault["enable"]["returnedTrue"].get<unsigned long long>()+1 &&
        observedSaves["enable"]["returnedFalse"]==savedBeforeFault["enable"]["returnedFalse"].get<unsigned long long>()+1 &&
        observedSaves["disable"]["threw"]==savedBeforeFault["disable"]["threw"].get<unsigned long long>()+1);
    saveFault=0;
    const auto fanBefore=domainGateRequestEvidence();
    const auto savedFan=fanSet({{"enabled",true}});
    const auto fanEpoch=ymcc::logging::replayEpoch::detail.load();
    const auto beforeFanFailure=settingsWrites;
    saveFault=2;
    const auto fanOff=fanSet({{"enabled",false}});
    check("legacy-fan-save-throw-retires-and-synchronizes-without-success",
        savedFan["enabled"]==true && fanOff["ok"]==false && fanOff["runtimeApplied"]==true &&
        fanOff["reason"]=="settings-save-unconfirmed" && fanOff["enabled"]==false &&
        !g_sensorDetailLogging && !g_fanLogEnabled && !g_domainLogEnabled[0] && !g_domainLogEnabled[1] &&
        ymcc::logging::replayEpoch::detail.load()==fanEpoch+1 && fixtureSettings["domainLogs"]["virtual"]==true &&
        !fspath::exists(fspath::path(g_fixtureRoot)/L"input-host-cost-enabled.flag") &&
        settingsWrites==beforeFanFailure+1);
    saveFault=1;
    const auto failedFanOn=fanSet({{"enabled",true}});
    check("legacy-fan-save-false-keeps-runtime-without-claiming-persistence",
        failedFanOn["ok"]==false && failedFanOn["runtimeApplied"]==true &&
        failedFanOn["reason"]=="settings-save-unconfirmed" && failedFanOn["enabled"]==true &&
        g_sensorDetailLogging && g_fanLogEnabled && g_domainLogEnabled[0] && g_domainLogEnabled[1] &&
        settingsWrites==beforeFanFailure+2 && domainGateRequestEvidence()==fanBefore &&
        domainGateSaveEvidence()==observedSaves);
    saveFault=0;
    reset(root,L"diag-command");
    const auto skipped=commandAfterInputWrite(true,true,false);
    const auto unrelated=commandAfterInputWrite(false,true,true);
    check("diag-command-no-gate-write-on-input-failure-or-no-request",
        skipped["ok"]==false && skipped["reason"]=="write-failed" && skipped["diagnosticGateSaveV1"]=="not-attempted" &&
        unrelated["ok"]==true && unrelated["diagnosticGateSaveV1"]=="not-requested" && !g_fanLogEnabled && settingsWrites==0);
    const auto initial=commandAfterInputWrite(true,false,true);
    check("diag-command-explicit-save-confirmed", initial["ok"]==true && initial["diagnosticGateSaveV1"]=="returned-true" &&
        fixtureSettings["domainLogs"]["virtual"]==false && settingsWrites==1);
    saveFault=1;
    const auto unsaved=commandAfterInputWrite(true,true,true);
    check("diag-command-false-separated-from-first-input-write", unsaved["ok"]==false && unsaved["writeOk"]==true &&
        unsaved["diagnosticGateSaveV1"]=="returned-false" && unsaved["reason"]=="settings-save-unconfirmed" &&
        unsaved["detailLogging"]==true && g_fanLogEnabled && fixtureSettings["domainLogs"]["virtual"]==false &&
        baseRows.back()["action"]=="runtime-only" && baseRows.back()["diagnosticGateSaveV1"]=="returned-false" && settingsWrites==2);
    const auto pendingEpoch=ymcc::logging::replayEpoch::detail.load();
    saveFault=2;
    const auto failed=commandAfterInputWrite(true,false,true);
    check("diag-command-throw-off-retirement-still-reported", failed["ok"]==false && failed["writeOk"]==true &&
        failed["diagnosticGateSaveV1"]=="threw" && failed["reason"]=="settings-save-unconfirmed" &&
        !g_sensorDetailLogging && !g_fanLogEnabled && !g_domainLogEnabled[0] && !g_domainLogEnabled[1] &&
        ymcc::logging::replayEpoch::detail.load()==pendingEpoch+1 && settingsWrites==3 &&
        baseRows.back()["action"]=="runtime-only" && baseRows.back()["diagnosticGateSaveV1"]=="threw" &&
        !fspath::exists(fspath::path(g_fixtureRoot)/L"input-host-cost-enabled.flag"));
    saveFault=0;
    reset(root,L"idle-borrow");domainSet({{"domain","virtual"},{"enabled",true}});
    {
        json idle={{"emptyChannelMaskV1",3},{"keyboardModifiers",{{"mask",5}}},{"samples",json::array({1,2,3})}};
        const auto saved=idle;
        auto marker=idle.find("emptyChannelMaskV1");
        const auto* mods=&idle.at("keyboardModifiers");
        appendDomainLogRecord("virtual","input-idle-window",idle);
        check("idle-writer-restores-borrowed-tree",idle==saved && &idle.at("keyboardModifiers")==mods && marker.value()==3);
        appendDomainLog("virtual","input-idle-window",idle);
        idle["writerPid"]=0;idle["time"]="producer";idle["event"]="foreign";
        const auto collision=idle;
        appendDomainLogRecord("virtual","input-idle-window",idle);
        flushDomainLogs();
        const auto samples=readRows(fspath::path(g_fixtureRoot)/L"virtual-gamepad-samples.log");
        check("idle-same-envelope-and-conflict-fallback",samples.size()==3 && samples[0]==samples[1] &&
            samples[0].at("event")=="input-idle-window" && samples[0].at("keyboardModifiers")==*mods &&
            samples[2].at("producerWriterPid")==0 && samples[2].at("event")=="input-idle-window" && idle==collision);
        idle=saved;
        idle["invalid"]=std::string(1,'\xff');
        const auto invalid=idle;
        appendDomainLogRecord("virtual","input-idle-window",idle);
        check("idle-restored-after-invalid-utf8",idle==invalid);
        idle=saved;
        bool threw=false;
        try {
            ymcc::logging::withIdleEnvelope(idle,[](json& row){
                row["writerPid"]=1;row["writerEnvelopeSchema"]=1;throw 1;
            });
        } catch(int) {threw=true;}
        check("idle-restored-after-partial-decoration",threw && idle==saved);
    }
    reset(root,L"rows");domainSet({{"domain","virtual"},{"enabled",true}});
    for(int i=0;i<1000;++i)appendDomainLog("virtual","fixture-sample",{{"index",i},{"original",{{"value",i*2}}}});
    check("domain-writer-reuses-open-stream",g_domainLogStreams[1].isOpen() && g_domainLogStreams[1].pendingRows()<16);
    flushDomainLogs();const auto rows=readRows(fspath::path(g_fixtureRoot)/L"virtual-gamepad.log");bool order=rows.size()==1000;
    for(size_t i=0;i<rows.size();++i)order=order && rows[i]["index"]==i && rows[i]["original"]["value"]==i*2 && rows[i]["event"]=="fixture-sample";
    check("all-1000-rows-and-fields-retained-in-order",order);
    for(int i=0;i<3;++i)appendDomainLog("gyro","fixture-sample",{{"index",i}});
    for(int i=0;i<3;++i)appendDomainLog("focus","fixture-sample",{{"index",i}});
    flushDomainLogs();check("three-domain-streams-isolated",readRows(fspath::path(g_fixtureRoot)/L"gyro-motion.log").size()==3 && readRows(fspath::path(g_fixtureRoot)/L"focus-trace.log").size()==3 && readRows(fspath::path(g_fixtureRoot)/L"virtual-gamepad.log").size()==1000);
    appendDomainLog("virtual","fixture-sample",{{"tail",true}});domainSet({{"domain","virtual"},{"enabled",false}});
    check("gate-off-flushes-tail-and-closes-all-domains",readRows(fspath::path(g_fixtureRoot)/L"virtual-gamepad.log").size()==1001 && !g_domainLogStreams[0].isOpen() && !g_domainLogStreams[1].isOpen() && !g_domainLogStreams[2].isOpen());
    appendDomainLog("virtual","fixture-sample",{{"afterOff",true}});check("gate-off-never-reopens-or-adds-data",!g_domainLogStreams[1].isOpen() && readRows(fspath::path(g_fixtureRoot)/L"virtual-gamepad.log").size()==1001);
    {
        reset(root,L"focus-spill");
        domainSet({{"domain","virtual"},{"enabled",true}});
        const auto trace=fspath::path(g_fixtureRoot)/L"focus-trace.log";
        const auto prior=g_domainLogStreams[2].evidenceSnapshot();
        appendDomainLog("focus","fixture-anchor",{{"i",0}});
        appendDomainLog("focus","keyboard-modifier-events",{{"i",1},{"body",std::string(2800,'m')}});
        appendDomainLog("focus","input-signal-activity",{{"i",2},{"body",std::string(6600,'a')}});
        const auto after=g_domainLogStreams[2].evidenceSnapshot();
        std::ifstream reader(trace,std::ios::binary);
        const std::string visible((std::istreambuf_iterator<char>(reader)),std::istreambuf_iterator<char>());
        reader.close();
        std::ofstream(fspath::path(g_fixtureRoot)/L"visible-before-close.bin",std::ios::binary)
            .write(visible.data(),static_cast<std::streamsize>(visible.size()));
        check("focus-large-record-visible-with-delimiter-before-close",
            !visible.empty() && visible.back()=='\n' && std::count(visible.begin(),visible.end(),'\n')==3 &&
            !g_domainLogStreams[2].pendingRows());
        check("focus-bounded-batch-counts-all-three-calls",after.batch4096Calls==prior.batch4096Calls+3);
        flushDomainLogs();
        const auto saved=readRows(trace);
        check("focus-large-row-order-and-content",saved.size()==3 && saved[0]["i"]==0 && saved[1]["i"]==1 &&
            saved[2]["i"]==2 && saved[2]["body"]==std::string(6600,'a'));
        domainSet({{"domain","virtual"},{"enabled",false}});
        appendDomainLog("focus","input-signal-activity",{{"i",3}});
        check("focus-gate-off-no-reopen",!g_domainLogStreams[2].isOpen() && readRows(trace).size()==3);
    }
    reset(root,L"failure");domainSet({{"domain","virtual"},{"enabled",true}});appendDomainLog("virtual","fixture-sample",{{"ok",true}});appendDomainLog("virtual","fixture-result",{{"ok",false}});
    check("explicit-failure-flushes-itself-and-prior-tail",readRows(fspath::path(g_fixtureRoot)/L"virtual-gamepad.log").size()==2 && g_domainLogStreams[1].pendingRows()==0);
    appendDomainLog("virtual","pipe-timeout",{{"detail","fixture"}});check("error-event-flushes-immediately",readRows(fspath::path(g_fixtureRoot)/L"virtual-gamepad.log").size()==3 && g_domainLogStreams[1].pendingRows()==0);
    {
        reset(root,L"frame-split");
        const auto framePath=fspath::path(g_fixtureRoot)/L"virtual-gamepad-frames.log";
        const auto eventsPath=fspath::path(g_fixtureRoot)/L"virtual-gamepad.log";
        const char* ev="input-host-frame-evidence";
        json frame={{"formatVersion",2},{"diagnosticOnly",true},{"diagnosticRecoveryReoffer",false},
                    {"snapshotReason","periodic"},{"frameScopeSchema",1}};
        appendDomainLog("virtual",ev,frame);
        check("frame-gate-off",!fspath::exists(framePath));
        domainSet({{"domain","virtual"},{"enabled",true}});
        appendDomainLog("virtual",ev,frame);
        auto single=domainExport({{"domain","virtual"}});
        check("frame-only-export",single["ok"]==true && !fspath::exists(eventsPath) &&
              readRows(fspath::path(single["path"].get<std::string>())).size()==1);
        for(const auto& patch:std::vector<json>{{{"ok",false}},{{"success",false}},{{"frameScopeSchema",true}},
                  {{"snapshotReason","state-change"}},{{"frameTopologyOnlyV1",true}},{{"diagnosticRecoveryReoffer",true}}}){
            auto other=frame;other.update(patch);appendDomainLog("virtual",ev,other);
        }
        appendDomainLog("virtual","input-capture-ui-cost",{{"sample",true}});
        auto all=domainExport({{"domain","virtual"}});
        const auto merged=readRows(fspath::path(all["path"].get<std::string>()));
        check("frame-and-events-and-cost-export",merged.size()==8 && readRows(eventsPath).size()==6 &&
              readRows(framePath).size()==1 && merged[6]["event"]=="input-capture-ui-cost" && merged[7]["event"]==ev);
        ymcc::logging::replayEpoch::Snapshot saved;
        {std::ofstream f(framePath.wstring()+L".1");f<<"old";}
        const auto cleared=domainClear({{"domain","virtual"}});
        {ymcc::logging::replayEpoch::Replay replay(saved);appendDomainLog("virtual",ev,frame);}
        check("frame-retired-before-deferred-replay",cleared["ok"]==true && !fspath::exists(framePath) &&
              !fspath::exists(framePath.wstring()+L".1") && !fspath::exists(eventsPath));
        appendDomainLog("virtual",ev,frame);
        domainSet({{"domain","virtual"},{"enabled",false}});
        check("frame-off-flush-close",readRows(framePath).size()==1 && !g_domainLogStreams[5].isOpen());
    }
    reset(root,L"export");domainSet({{"domain","virtual"},{"enabled",true}});appendDomainLog("virtual","fixture-sample",{{"tail",true}});auto exported=domainExport({{"domain","virtual"}});
    check("single-domain-export-flushes-partial-batch",exported["ok"]==true && readRows(fspath::path(exported["path"].get<std::string>())).size()==1);
    g_exportRoot=(root/L"missing-export-parent"/L"nested").wstring();auto failedExport=domainExport({{"domain","virtual"}});
    check("single-domain-export-copy-failure-not-false-success",failedExport["ok"]==false && failedExport["reason"]=="copy-failed");
    const auto priorDeletes=g_domainLogStreams[1].evidenceSnapshot().activeDeletes;
    reset(root,L"clear");domainSet({{"domain","virtual"},{"enabled",true}});appendDomainLog("virtual","fixture-sample",{{"beforeClear",true}});auto cleared=domainClear({{"domain","virtual"}});
    const auto deleted=g_domainLogStreams[1].evidenceSnapshot();
    check("successful-clear-marks-accepted-boundary",deleted.activeDeletes==priorDeletes+1&&deleted.acceptedAtDelete==deleted.acceptedLines);
    domainClear({{"domain","virtual"}});
    check("missing-is-not-a-deletion",g_domainLogStreams[1].evidenceSnapshot().activeDeletes==deleted.activeDeletes);
    check("clear-closes-handle-before-removing-active-file",cleared["ok"]==true && !g_domainLogStreams[1].isOpen() && !fspath::exists(fspath::path(g_fixtureRoot)/L"virtual-gamepad.log"));
    appendDomainLog("virtual","fixture-sample",{{"afterClear",true}});flushDomainLogs();const auto afterClear=readRows(fspath::path(g_fixtureRoot)/L"virtual-gamepad.log");check("clear-does-not-resurrect-old-buffer",afterClear.size()==1 && afterClear[0]["afterClear"]==true);
    flushDomainLogs(true);const auto clearPath=fspath::path(g_fixtureRoot)/L"virtual-gamepad.log";HANDLE clearHeld=CreateFileW(clearPath.c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);auto blockedClear=domainClear({{"domain","virtual"}});
    check("blocked-clear-reports-failure-and-retains-data",clearHeld!=INVALID_HANDLE_VALUE && blockedClear["ok"]==false && fspath::exists(clearPath));if(clearHeld!=INVALID_HANDLE_VALUE)CloseHandle(clearHeld);
    check("blocked-clear-does-not-move-boundary",g_domainLogStreams[1].evidenceSnapshot().activeDeletes==deleted.activeDeletes &&
          g_domainLogStreams[1].evidenceSnapshot().acceptedAtDelete==deleted.acceptedAtDelete);
    reset(root,L"threshold");kLogMaxBytes=300;domainSet({{"domain","virtual"},{"enabled",true}});for(int i=0;i<5;++i)appendDomainLog("virtual","fixture-sample",{{"index",i},{"padding",std::string(70,'x')}});flushDomainLogs();
    const auto activePath=fspath::path(g_fixtureRoot)/L"virtual-gamepad.log";check("domain-rotation-retains-backup-and-current",fspath::exists(activePath.wstring()+L".1") && !readRows(activePath).empty());
    reset(root,L"writer-batches");ymcc::logging::BufferedDomainLog writer;const auto batchPath=(fspath::path(g_fixtureRoot)/L"direct.log").wstring();unsigned rotations=0;auto rotate=[&](const std::wstring&,unsigned long long){++rotations;};
    writer.append(batchPath,"row",100,false,1000000,rotate);check("first-normal-row-buffered-no-forced-flush",writer.isOpen() && writer.pendingRows()==1);
    for(int i=1;i<16;++i)writer.append(batchPath,"row",100+i,false,1000000,rotate);check("sixteen-row-batch-flushes-without-timer",writer.pendingRows()==0 && fspath::file_size(batchPath)==64 && rotations==0);
    writer.append(batchPath,"late",1200,false,1000000,rotate);check("next-write-after-one-second-flushes-tail",writer.pendingRows()==0 && fspath::file_size(batchPath)==69);
    writer.close();
    reset(root,L"failed-rotation");const auto failedPath=(fspath::path(g_fixtureRoot)/L"direct.log").wstring();{std::ofstream f(failedPath);f<<std::string(50,'x')<<'\n';}
    unsigned attempts=0;ymcc::logging::BufferedDomainLog failWriter;auto cannotRotate=[&](const std::wstring&,unsigned long long){++attempts;};
    for(int i=0;i<100;++i)failWriter.append(failedPath,"retained",2000,false,10,cannotRotate);
    check("failed-rotation-not-retried-per-row",attempts==1);failWriter.append(failedPath,"next",3001,true,10,cannotRotate);check("failed-rotation-retries-once-after-one-second",attempts==2);failWriter.close();
    std::ifstream preserved(failedPath);std::stringstream full;full<<preserved.rdbuf();check("failed-rotation-keeps-active-evidence",full.str().starts_with(std::string(50,'x')) && full.str().find("retained")!=std::string::npos && full.str().find("next")!=std::string::npos);
    reset(root,L"writer-identity");g_domainLogEnabled[1]=true;
    appendDomainLog("virtual","identity-fixture",{{"pid",12345},{"writerPid",0},{"hostRunId","fixture-host"}});
    flushDomainLogs();const auto identity=readRows(fspath::path(g_fixtureRoot)/L"virtual-gamepad.log");
    check("domain-writer-pid-identifies-writer-without-overwriting-business-pid",
        identity.size()==1 && identity[0]["writerPid"]==GetCurrentProcessId() && identity[0]["pid"]==12345 && identity[0]["hostRunId"]=="fixture-host");
    reset(root,L"buffered-tail-reopen");g_domainLogEnabled[1]=true;
    const auto partialPath=fspath::path(g_fixtureRoot)/L"virtual-gamepad.log";
    const std::string oldTail="{\"event\":\"interrupted\",\"data\":";
    {std::ofstream seed(partialPath,std::ios::binary);seed<<oldTail;}
    appendDomainLog("virtual","next-process",{{"value",9}});flushDomainLogs(true);
    std::ifstream tail(partialPath,std::ios::binary);std::string first,second;std::getline(tail,first);std::getline(tail,second);tail.close();
    check("buffered-reopen-preserves-incomplete-tail-and-next-json",first==oldTail && json::parse(second)["value"]==9);
    appendDomainLog("virtual","third-process",{{"value",10}});flushDomainLogs(true);
    std::ifstream third(partialPath);unsigned lineCount=0;for(std::string line;std::getline(third,line);)++lineCount;third.close();
    check("buffered-clean-reopen-adds-no-empty-row",lineCount==3);
    reset(root,L"gyro-mirror");
    focusSink::flushNativeLifecycleLogs(true);
    g_domainLogEnabled[0]=true; g_domainLogEnabled[1]=true;
    for(bool ok : {false,true})
        focusSink::appendNativeLifecycleLog("browser-rtss-exclusion-repair",{{"ok",ok}});
    focusSink::flushNativeLifecycleLogs(true); flushDomainLogs(true);
    const auto mirrorDir=fspath::path(g_fixtureRoot);
    const auto repairRows=readRows(mirrorDir/L"native-lifecycle.log");
    check("browser-repair-retains-resident-failure-and-success",repairRows.size()==2 &&
        repairRows[0].at("event")=="browser-rtss-exclusion-repair" && repairRows[0].at("ok")==false &&
        repairRows[1].at("event")=="browser-rtss-exclusion-repair" && repairRows[1].at("ok")==true);
    check("browser-repair-is-not-a-gyro-pair",!fspath::exists(mirrorDir/L"gyro-motion.log"));
    mirrorLifecycleToDomains("input-source-readback-pair",json::object());
    mirrorLifecycleToDomains("gyro-sleep",json::object());
    flushDomainLogs(true);
    const auto pairRows=readRows(mirrorDir/L"gyro-motion.log");
    check("gyro-real-pair-and-sleep-remain",pairRows.size()==2 &&
          pairRows[0].at("event")=="input-source-readback-pair" && pairRows[1].at("event")=="gyro-sleep");
    // The real flush closes detail only. Release the fixture resident handle
    // before switching its artificial app-data root.
    focusSink::g_nativeLifecycleLog.close();
    reset(root,L"domain-overlap");
    g_domainLogEnabled[0]=true; g_domainLogEnabled[1]=true;
    const auto overlapDir=fspath::path(g_fixtureRoot);
    focusSink::appendNativeLifecycleLog("input-host-xinput-plane",{{"phase","stop"},{"connectedMask",3}});
    focusSink::appendNativeLifecycleLog("fxsound-auto-repair",{{"ok",false}});
    focusSink::appendNativeLifecycleLog("network-acceleration-pair-maintenance",{{"ok",false}});
    focusSink::appendNativeLifecycleLog("hidhide.msi-auxiliary-repair",{{"ok",false}});
    focusSink::flushNativeLifecycleLogs(true); flushDomainLogs(true);
    const auto residentOverlap=readRows(overlapDir/L"native-lifecycle.log");
    const auto virtualOverlap=readRows(overlapDir/L"virtual-gamepad.log");
    const auto detailOverlap=readRows(overlapDir/L"native-detail.log");
    check("xinput-plane-retains-resident-and-virtual",residentOverlap.size()>=2 &&
        residentOverlap[0].at("event")=="input-host-xinput-plane" && virtualOverlap.size()==2 &&
        virtualOverlap[0].at("event")=="input-host-xinput-plane" && virtualOverlap[0].at("connectedMask")==3);
    check("repair-and-network-receipts-keep-own-lanes",residentOverlap.size()>=2 &&
        residentOverlap[1].at("event")=="fxsound-auto-repair" && virtualOverlap.size()==2 &&
        virtualOverlap[1].at("event")=="hidhide.msi-auxiliary-repair" &&
        std::any_of(detailOverlap.begin(),detailOverlap.end(),[](const json& r){
            return r.at("event")=="network-acceleration-pair-maintenance";}));
    check("xinput-plane-and-unrelated-pairs-not-gyro",!fspath::exists(overlapDir/L"gyro-motion.log"));
    for(const char* e : {"lane-change","plane-lane","repair-pair","sensor-repair","paired","unpaired"})
        mirrorLifecycleToDomains(e,json::object());
    flushDomainLogs(true);
    check("real-lane-pair-and-independent-sensor-matches",readRows(overlapDir/L"gyro-motion.log").size()==6);
    focusSink::g_nativeLifecycleLog.close();
    reset(root,L"quarantine-split");
    g_domainLogEnabled[0]=true; g_domainLogEnabled[1]=true;
    const auto splitDir=fspath::path(g_fixtureRoot);
    for(const auto* event:{"input-host-quarantine-endpoint-probe","input-host-quarantine-restore-held"}){
        focusSink::appendNativeLifecycleLog(event,{{"connectedMask",1}});
        for(int i=0;i<32;++i)focusSink::appendNativeLifecycleLog(event,{{"connectedMask",1}});
        focusSink::appendNativeLifecycleLog(event,{{"connectedMask",2}});
    }
    focusSink::flushNativeLifecycleLogs(true);flushDomainLogs(true);
    const auto repeatRows=readRows(splitDir/L"virtual-gamepad-samples.log");
    const auto edgeRows=readRows(splitDir/L"virtual-gamepad.log");
    check("quarantine-mirror-keeps-first-and-change",edgeRows.size()==4 &&
        std::all_of(edgeRows.begin(),edgeRows.end(),[](const json& r){return r.at("quarantineRepeatSample")==false;}));
    check("quarantine-repeats-in-samples-without-periodic-clock",repeatRows.size()==64 &&
        std::all_of(repeatRows.begin(),repeatRows.end(),[](const json& r){
            return r.at("quarantineRepeatSample")==true && !r.contains("domainEncodeTickV1");}));
    check("quarantine-original-lanes-preserved",readRows(splitDir/L"native-lifecycle.log").size()==4 &&
        readRows(splitDir/L"native-detail.log").size()==64);
    for(const auto& row:std::vector<json>{json::object(),{{"quarantineRepeatSample",1}},
        {{"quarantineRepeatSample",true},{"ok",false}},{{"quarantineRepeatSample",true},{"success","true"}}})
        appendDomainLog("virtual","input-host-quarantine-endpoint-probe",row);
    appendDomainLog("virtual","input-host-quarantine-cleared",{{"quarantineRepeatSample",true}});
    flushDomainLogs(true);
    check("quarantine-uncertain-and-failed-stay-events",readRows(splitDir/L"virtual-gamepad.log").size()==9 &&
        readRows(splitDir/L"virtual-gamepad-samples.log").size()==64);
    focusSink::g_nativeLifecycleLog.close();
    reset(root,L"switch-wait-split");
    g_domainLogEnabled[0]=true; g_domainLogEnabled[1]=true;
    const auto switchDir=fspath::path(g_fixtureRoot);
    const char* auditEvent="input-host-switch-audit";
    for(int i=0;i<9;++i){
        focusSink::appendNativeLifecycleLog(auditEvent,{{"beat","dequeue"},{"waitedMs",i},{"deferCount",i}});
        focusSink::appendNativeLifecycleLog("input-host-switch-settle",{{"deferMs",90-i},{"settleMs",100}});
        focusSink::appendNativeLifecycleLog("input-host-player-start-work",{{"action","consuming"}});
    }
    focusSink::appendNativeLifecycleLog(auditEvent,{{"beat","reject"},{"terminal",true}});
    focusSink::appendNativeLifecycleLog(auditEvent,{{"beat","dequeue"},{"waitedMs",10},{"deferCount",10}});
    focusSink::flushNativeLifecycleLogs(true);flushDomainLogs(true);
    const auto waitSamples=readRows(switchDir/L"virtual-gamepad-samples.log");
    const auto waitEvents=readRows(switchDir/L"virtual-gamepad.log");
    check("switch-wait-repeat-split-and-no-periodic-time",waitSamples.size()==24 &&
        std::all_of(waitSamples.begin(),waitSamples.end(),[](const json& r){
            return r.at("switchWaitSample")==true && !r.contains("domainEncodeTickV1");}));
    check("switch-first-reject-and-rearm-resident",waitEvents.size()==5 && waitEvents[3].at("beat")=="reject" &&
        waitEvents[4].at("beat")=="dequeue" && readRows(switchDir/L"native-lifecycle.log").size()==5 &&
        readRows(switchDir/L"native-detail.log").size()==24);
    for(const auto& row:std::vector<json>{
        {{"beat","enqueue"},{"switchWaitSample",true}},{{"beat","throttled"},{"switchWaitSample",true}},
        {{"beat","enqueue"},{"switchWaitSample",1}},{{"beat","enqueue"},{"switchWaitSample",true},{"ok",false}},
        {{"beat","dequeue"},{"switchWaitSample",true},{"waitedMs",-1},{"deferCount",0}},
        {{"beat","throttled"},{"switchWaitSample",true},{"terminal",true}},{{"beat","reject"},{"switchWaitSample",true}}})
        appendDomainLog("virtual",auditEvent,row);
    flushDomainLogs(true);
    check("switch-keep-failure-malformed-and-terminal",readRows(switchDir/L"virtual-gamepad.log").size()==10 &&
        readRows(switchDir/L"virtual-gamepad-samples.log").size()==26);
    focusSink::g_nativeLifecycleLog.close();
    reset(root,L"cli-read-conflicts");
    const auto cliDir=fspath::path(g_fixtureRoot);
    const json cliRead={{"writerReadSettlementV1","dev-list"},{"phase","settled"},
        {"reason","exact-owned-CLI-root-and-subtree-exited"}};
    const auto offerCli=[&](json extra){
        auto row=cliRead;row.update(extra);
        focusSink::appendNativeLifecycleLog("hidhide-cli-writer",row);
    };
    offerCli(json::object());
    offerCli({{"ok",false}});
    offerCli({{"success",1}});
    offerCli({{"writerResidentSettlementV1","normal-nonzero-exit"}});
    offerCli({{"writerNormalCommandV1","dev-list"}});
    focusSink::flushNativeLifecycleLogs(true);
    const auto cliLow=readRows(cliDir/L"native-lifecycle.log");
    check("cli-conflicting-read-retained-with-detail-off",cliLow.size()==4 &&
        cliLow[0].at("ok")==false && cliLow[1].at("success")==1 &&
        cliLow[2].contains("writerResidentSettlementV1") && cliLow[3].contains("writerNormalCommandV1") &&
        !fspath::exists(cliDir/L"native-detail.log") && !fspath::exists(cliDir/L"virtual-gamepad.log"));
    g_domainLogEnabled[1]=true;
    for(const char* cmd:{"dev-list","app-list","cloak-state","inv-state"})
        offerCli({{"writerReadSettlementV1",cmd},{"success",true}});
    offerCli({{"success",false}});
    focusSink::flushNativeLifecycleLogs(true);flushDomainLogs(true);
    check("cli-clean-reads-detail-conflict-resident-and-all-mirrored",
        readRows(cliDir/L"native-detail.log").size()==4 && readRows(cliDir/L"native-lifecycle.log").size()==5 &&
        readRows(cliDir/L"virtual-gamepad.log").size()==5);
    const auto observerMask=[](){
        json availability=json::object();
        ymcc::logging::gateObserver::addEvidence(availability);
        return availability.at("domainGateObserverFaultsV1").get<unsigned>();
    };
    check("gate-observers-clean",observerMask()==0);
    for(int fault=1;fault<=5;++fault){
        reset(root,L"gate-observer");
        monitorAttempts=flushAttempts=0;
        gateFault=fault;
        bool applied=false;
        try {
            const auto result=domainSet({{"domain","virtual"},{"enabled",true}});
            applied=result.at("ok")==true && result.at("virtual")==true && result.contains("appliedOrdinalV1");
        }catch(...){}
        const bool caught=gateFault==0;
        check("gate-observer-sticky-fault-mask",observerMask()==(fault<5?(1u<<fault)-1:15u));
        gateFault=0;
        check("gate-observer-fault-keeps-reply-and-mirrors",caught && applied && settingsWrites==1 &&
              fixtureSettings["domainLogs"]["virtual"]==true && g_sensorDetailLogging && g_fanLogEnabled);
        check("gate-observer-independent-edge-offers",monitorAttempts==1 && flushAttempts==1 &&
              baseRows.size()==(fault==4?0u:1u));
        domainSet({{"domain","virtual"},{"enabled",false}});
        check("gate-observer-next-off-not-lost",!g_sensorDetailLogging && !g_fanLogEnabled &&
              !baseRows.empty() && baseRows.back().at("gateOrdinalV1")==2 && baseRows.back().at("enabled")==false);
        if(fault==1 || fault==5){
            const auto damaged=exportGateTimelineSection();
            check("gate-clock-hole-explicit",damaged.find("(gate observation unavailable)")!=std::string::npos &&
                  damaged.find(" off logs.domainSetEnabled ")!=std::string::npos);
            for(int i=0;i<63;++i)domainLogGateRecord("fixture",i%2==0);
            const auto restored=exportGateTimelineSection();
            check("gate-clock-hole-ages-out",restored.find("(gate observation unavailable)")==std::string::npos &&
                  restored.find("virtualGateTicksV1=1,")!=std::string::npos && baseRows.back().at("gateOrdinalV1")==65);
        }
    }
    reset(root,L"gate-observer-save");
    saveFault=2;gateFault=4;
    const auto unsavedObserver=domainSet({{"domain","virtual"},{"enabled",true}});
    check("gate-observer-preserves-save-failure",unsavedObserver.at("ok")==false &&
          unsavedObserver.at("runtimeApplied")==true && unsavedObserver.at("reason")=="settings-save-unconfirmed" &&
          settingsWrites==1 && g_fanLogEnabled && g_sensorDetailLogging && !gateFault);
    gateFault=1;
    const auto fanObserver=fanSet({{"enabled",false}});
    check("gate-observer-fan-off",fanObserver.at("runtimeApplied")==true &&
          !g_fanLogEnabled && !g_sensorDetailLogging && !gateFault);
    gateFault=3;
    const auto commandObserver=commandAfterInputWrite(true,true,true);
    check("gate-observer-command-on",commandObserver.at("diagnosticGateSaveV1")=="threw" &&
          g_fanLogEnabled && g_sensorDetailLogging && !gateFault);
    saveFault=0;
    check("gate-observer-sticky-after-other-sources",observerMask()==15u);
    reset(root,L"gate-clock");
    check("no-invented-empty-clock",exportGateTimelineSection().find("virtualGateTicksV1=")==std::string::npos);
    for(int i=0;i<65;++i) {
        domainLogGateRecord("fixture",i%2==0);
        domainLogGateRecord("duplicate",i%2==0);
    }
    bool ordinalOk=baseRows.size()==65;
    for(std::size_t i=0;ordinalOk && i<baseRows.size();++i)
        ordinalOk=baseRows[i].value("gateOrdinalV1",0ULL)==i+1;
    check("gate-ordinal-only-on-change-across-trim",ordinalOk);
    const auto section=exportGateTimelineSection();
    const auto marker=section.find("virtualGateTicksV1=1,");
    check("gate-retains-64-distinct-observations",marker!=std::string::npos &&
          g_domainLogGateTimeline.size()==64 && section.find("duplicate")==std::string::npos &&
          section.find(" off fixture")<section.find(" on fixture"));
    check("gate-one-tick-per-retained-row",marker!=std::string::npos &&
          std::count(section.begin()+marker,section.end(),',')==65);
    reset(root,L"unwritable");g_domainLogEnabled[1]=true;g_fixtureRoot=(root/L"missing-writer-parent"/L"nested").wstring();bool survived=true;try{appendDomainLog("virtual","fixture-sample",{{"x",1}});}catch(...){survived=false;}check("writer-io-failure-never-changes-caller-control-flow",survived && !g_domainLogStreams[1].isOpen());
    reset(root,L"gate-lock-reply");
    for(bool enabled:{true,false}){
        saveFault=3;
        const auto locked=domainSet({{"domain","virtual"},{"enabled",enabled}});
        check(enabled?"lock-timeout-on":"lock-timeout-off",locked.value("settingsLockTimeoutV1",false) &&
            locked.at("ok")==false && locked.at("runtimeApplied")==true && locked.at("virtual")==enabled &&
            locked.at("gyro")==enabled && !notSaved.contains("settingsLockTimeoutV1") &&
            !runtimeOnly.contains("settingsLockTimeoutV1") && !explicitOn.contains("settingsLockTimeoutV1"));
    }
    saveFault=0;
    reset(root,L"gate-reply-fault");
    for(int failure:{0,1,2,3}) {
        saveFault=failure;
        const bool enable=failure!=1;
        const auto before=domainGateRequests(enable).applied.load();
        bool interrupted=false;
        try { (void)faultBeforeReply(fixturePermit({{"domain","virtual"},{"enabled",enable}})); }
        catch(const std::bad_alloc&){interrupted=true;}
        const auto applied=domainGateAppliedEvidence()[enable?"enable":"disable"];
        check("gate-publication-survives-reply-allocation",interrupted &&
              applied.contains("settingsLockTimeoutV1")== (failure==3) &&
              applied.at("ordinal")==before+1 && applied.at("save")==
                  (failure==0?"returnedTrue":failure==1?"returnedFalse":"threw") &&
              domainGateLastPublished()==(((before+1)<<1)|static_cast<unsigned long long>(enable)) &&
              g_sensorDetailLogging==enable && g_fanLogEnabled==enable);
    }
    saveFault=0;
    reset(root,L"fan-gate-event");
    const auto fanToken=fspath::path(g_fixtureRoot)/L"fan-logging-enabled.flag";
    for(bool enable:{true,false}){
        gateFault=6;
        const auto response=domainSet({{"domain","virtual"},{"enabled",enable}});
        check(enable?"fan-event-enable-preserves-token":"fan-event-disable-removes-token",
              !gateFault && response.at("ok")==true && !response.contains("hostFlagIssueV1") &&
              g_fanLogEnabled==enable && g_sensorDetailLogging==enable &&
              fspath::exists(fanToken)==enable && detailedLogFlagEnabled(fanToken.wstring())==enable &&
              domainGateAppliedEvidence()[enable?"enable":"disable"]["hostIssue"]=="none");
    }
    check("fan-event-failure-independent-evidence",observerMask()==31u);
    reset(root,L"fan-path-independent");
    const auto cachedToken=fspath::path(g_fixtureRoot)/L"fan-logging-enabled.flag";
    const auto setupFan=fanSet({{"enabled",true}});
    check("fan-path-initial-receipt",setupFan.at("enabled")==true && setupFan.at("path").is_string() &&
          detailedLogFlagEnabled(cachedToken.wstring()));
    failFanApiRoot=true;
    const auto independentOff=domainSet({{"domain","virtual"},{"enabled",false}});
    failFanApiRoot=false;
    check("fan-cached-off-independent-of-api-root",!g_fanLogEnabled && !fspath::exists(cachedToken) &&
          independentOff.value("hostFlagIssueV1","")=="input" &&
          std::string_view(fanHostFlagSyncOutcome().load())=="delete-returned");
    failFanPathEncoding=true;
    for(bool write:{true,false}){
        bool observed=false;
        try {
            const auto result=fanSet(write?json{{"enabled",true}}:json::object());
            observed=result.at("enabled")==true && result.at("path").is_null();
        }catch(...){}
        check(write?"fan-write-path-optional":"fan-read-path-optional",observed && settingsWrites==3);
    }
    failFanPathEncoding=false;
    {
        std::unique_lock<std::mutex> hold(g_domainLogGateWriteMx);
        json readWhileWriting;
        std::thread reader([&]{readWhileWriting=fanSet(json::object());});
        const auto completed=WaitForSingleObject(reader.native_handle(),2000)==WAIT_OBJECT_0;
        hold.unlock();
        reader.join();
        check("fan-read-during-gate-write-does-not-adopt-transient-mirror",
              completed && readWhileWriting.at("ok")==false && readWhileWriting.at("reason")=="gate-busy" &&
              !readWhileWriting.contains("enabled") && settingsWrites==3);
    }
    reset(root,L"fan-blocked-root");
    const auto blocker=fspath::path(g_fixtureRoot)/L"blocker";
    {std::ofstream file(blocker);file<<"not a directory";}
    g_fixtureRoot=blocker.wstring();
    bool returned=false;
    try {
        const auto reply=domainSet({{"domain","virtual"},{"enabled",true}});
        returned=reply.at("ok")==true && reply.at("virtual")==true;
    } catch (...) {}
    check("fan-path-error-cannot-lose-saved-gate-reply",returned && settingsWrites==1 &&
          fixtureSettings["domainLogs"]["virtual"]==true && g_fanLogEnabled && g_sensorDetailLogging);
    bool offReturned=false;
    try {
        const auto reply=domainSet({{"domain","virtual"},{"enabled",false}});
        offReturned=reply.at("ok")==true && reply.at("virtual")==false;
    } catch (...) {}
    check("fan-path-error-cannot-block-disable",offReturned && !g_fanLogEnabled && !g_sensorDetailLogging && settingsWrites==2);
    reset(root,L"fan-blocked-flag");
    flag("disabled");
    const auto locked=fspath::path(g_fixtureRoot)/L"fan-logging-enabled.flag";
    HANDLE busy=CreateFileW(locked.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,0,nullptr);
    fixtureFanWriteFailures=0;
    const auto busyOn=domainSet({{"domain","virtual"},{"enabled",true}});
    check("existing-flag-is-not-write-success",busy!=INVALID_HANDLE_VALUE && busyOn["ok"]==true &&
          fixtureFanWriteFailures==1 && !detailedLogFlagEnabled(locked.wstring()) &&
          detailedLogFlagEnabled((fspath::path(g_fixtureRoot)/L"input-host-cost-enabled.flag").wstring()));
    const auto syncResult=[] {return std::string(fanHostFlagSyncOutcome().load());};
    check("fan-locked-open-not-confirmed",syncResult()=="open-failed");
    check("fan-only-host-issue-reply",busyOn.value("hostFlagIssueV1","")=="fan");
    check("same-attempt-fan",domainGateAppliedEvidence()["enable"]["hostIssue"]=="fan");
    gateFault=6;
    const auto failedEvent=domainSet({{"domain","virtual"},{"enabled",true}});
    check("fan-warning-event-keeps-specific-open-failure",!gateFault && syncResult()=="open-failed" &&
          failedEvent.value("hostFlagIssueV1","")=="fan");
    if(busy!=INVALID_HANDLE_VALUE)CloseHandle(busy);
    const auto retryOn=domainSet({{"domain","virtual"},{"enabled",true}});
    check("recovered-gate-reply-has-no-host-warning",!retryOn.contains("hostFlagIssueV1"));
    check("fan-explicit-reapply-after-release",retryOn["ok"]==true && syncResult()=="write-returned" &&
          detailedLogFlagEnabled(locked.wstring()) && settingsWrites==3);
    busy=CreateFileW(locked.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,0,nullptr);
    const auto busyOff=domainSet({{"domain","virtual"},{"enabled",false}});
    check("fan-locked-delete-keeps-distinct-runtime-and-file",busy!=INVALID_HANDLE_VALUE &&
          busyOff["ok"]==true && !g_fanLogEnabled && !g_sensorDetailLogging &&
          syncResult()=="delete-failed" && detailedLogFlagEnabled(locked.wstring()) &&
          !fspath::exists(fspath::path(g_fixtureRoot)/L"input-host-cost-enabled.flag"));
    if(busy!=INVALID_HANDLE_VALUE)CloseHandle(busy);
    domainSet({{"domain","virtual"},{"enabled",false}});
    check("fan-explicit-off-after-release",syncResult()=="delete-returned" && !fspath::exists(locked));
    domainSet({{"domain","virtual"},{"enabled",false}});
    check("fan-already-absent",syncResult()=="already-absent" && settingsWrites==6);
    fspath::create_directory(locked);
    domainSet({{"domain","virtual"},{"enabled",false}});
    check("fan-flag-cannot-delete-directory",syncResult()=="delete-failed" && fspath::is_directory(locked));
    reset(root,L"input-flag-directory");
    const auto costPath=fspath::path(g_fixtureRoot)/L"input-host-cost-enabled.flag";
    fspath::create_directory(costPath);
    const auto dirOff=domainSet({{"domain","virtual"},{"enabled",false}});
    check("input-flag-off-preserves-same-name-directory",dirOff["ok"]==true && fspath::is_directory(costPath));
    const auto costResult=[] {return std::string(inputHostFlagSyncOutcome().load());};
    check("input-cost-directory-delete-failure-reported",costResult()=="delete-failed");
    reset(root,L"input-flag-sharing");
    const auto cost=fspath::path(g_fixtureRoot)/L"input-host-cost-enabled.flag";
    {std::ofstream stale(cost);stale<<"disabled-stale-long-token";}
    HANDLE reader=CreateFileW(cost.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,0,nullptr);
    const auto lockedOn=domainSet({{"domain","virtual"},{"enabled",true}});
    check("input-only-host-issue-reply",lockedOn.value("hostFlagIssueV1","")=="input");
    check("input-cost-open-denied-separate-from-fan-and-save",reader!=INVALID_HANDLE_VALUE &&
          lockedOn["ok"]==true && settingsWrites==1 && costResult()=="open-failed" &&
          syncResult()=="write-returned" && !detailedLogFlagEnabled(cost.wstring()));
    if(reader!=INVALID_HANDLE_VALUE) CloseHandle(reader);
    domainSet({{"domain","virtual"},{"enabled",true}});
    check("input-cost-reapply-truncates-old-token",costResult()=="write-returned" &&
          fspath::file_size(cost)==7 && detailedLogFlagEnabled(cost.wstring()));
    reader=CreateFileW(cost.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,0,nullptr);
    auto deniedOff=domainSet({{"domain","virtual"},{"enabled",false}});
    check("input-only-off-host-issue-reply",deniedOff.value("hostFlagIssueV1","")=="input");
    check("same-attempt-input",domainGateAppliedEvidence()["disable"]["hostIssue"]=="input");
    check("input-cost-delete-denied-not-current-gate",reader!=INVALID_HANDLE_VALUE &&
          costResult()=="delete-failed" && deniedOff["ok"]==true && !g_domainLogEnabled[1] &&
          !g_sensorDetailLogging && !g_fanLogEnabled && detailedLogFlagEnabled(cost.wstring()));
    if(reader!=INVALID_HANDLE_VALUE) CloseHandle(reader);
    domainSet({{"domain","virtual"},{"enabled",false}});
    check("input-cost-delete-after-release",costResult()=="delete-returned" && !fspath::exists(cost));
    domainSet({{"domain","virtual"},{"enabled",false}});
    check("input-cost-absent-not-delete-failure",costResult()=="already-absent" && settingsWrites==5);
    const auto sentinel=fspath::path(g_fixtureRoot)/L"untouched.txt";
    {std::ofstream owned(sentinel);owned<<"keep";}
    const bool linked=CreateHardLinkW(cost.c_str(),sentinel.c_str(),nullptr)!=FALSE;
    domainSet({{"domain","virtual"},{"enabled",true}});
    check("input-cost-aliased-file-never-truncated",linked && costResult()=="unsupported-file" &&
          fspath::file_size(sentinel)==4 && fspath::file_size(cost)==4);
    reset(root,L"both-host-paths-blocked");
    fspath::create_directory(fspath::path(g_fixtureRoot)/L"fan-logging-enabled.flag");
    fspath::create_directory(fspath::path(g_fixtureRoot)/L"input-host-cost-enabled.flag");
    saveFault=1;
    const auto both=domainSet({{"domain","virtual"},{"enabled",true}});
    saveFault=0;
    const auto combined=domainGateAppliedEvidence()["enable"];
    check("same-attempt-both-and-save-false",combined["hostIssue"]=="both" &&
        combined["save"]=="returnedFalse" && combined["ordinal"]==domainGateRequestEvidence()["enable"]["applied"]);
    check("both-flags-failed-and-save-unconfirmed",both.value("hostFlagIssueV1","")=="both" &&
          both["runtimeApplied"]==true && both["ok"]==false && both["reason"]=="settings-save-unconfirmed" &&
          settingsWrites==1 && g_domainLogEnabled[1] && g_fanLogEnabled);
    flushDomainLogs(true);unsigned failures=0;for(const auto& c:checks)if(!c["pass"].get<bool>())++failures;
    std::cout<<json({{"checks",checks},{"failures",failures},{"scope","EXTRACTED_REAL_LOG_STARTUP_IPC_AND_DOMAIN_WRITER_FIXTURE_SETTINGS_AND_PATHS_ONLY"}}).dump(2)<<std::endl;
    return failures?3:0;
}
"""

def audit_focus_files(root, *, deferred=False):
    """Use the actual two files without rewriting timestamps or envelopes."""
    from io import BytesIO
    from zipfile import ZipFile
    from audit_focus_export_drain import activity_lanes

    identity = json.loads((root / 'focus-writer.json').read_bytes())
    operation = dict(schema=1, id=f"{identity['pid']}-100-1", writerPid=identity['pid'],
                     writerProcessCreation100ns=identity['birth'], startedTickMs='100', ordinal='1',
                     scope='admitted-ordinary-log-export;diagnostic-correlation-only')
    folder = root / ('focus-deferred' if deferred else 'focus-sinks')
    files = {name: (folder / name).read_bytes()
             for name in ('native-lifecycle.log', 'focus-trace.log' if deferred else 'focus-trace.log.1')}
    buffer = BytesIO()
    with ZipFile(buffer, 'w') as archive:
        archive.writestr('YeManCC-export-manifest.txt',
                         f"processId={identity['pid']}\nexportOperation={json.dumps(operation)}\n")
        for name, data in files.items():
            archive.writestr(name, data)
    with ZipFile(buffer) as archive:
        summary = activity_lanes(archive)['exportWriterSubmitMirrorsV1']
    valid = (summary['state'] == 'retained-scan' and summary['paired'] == (1 if deferred else 5) and
             summary.get('nativeOnlyIds') == (2 if deferred else 1) and
             summary.get('nativeOnlyProducerGateOff') == 1 and
             summary.get('nativeOnlyProducerGateOn', 0) == int(deferred) and
             summary.get('firstPair', {}).get('submitObservationV1') == (7 if deferred else 1))
    if valid:
        for lane in ('native', 'focus'):
            ref = summary['firstPair'][lane]
            start = ref['byteOffset']
            data = files[ref['member']][start:start + ref['byteLength']]
            valid &= hashlib.sha256(data).hexdigest() == ref['rawLineSha256']
    return dict(passed=valid, syntheticManifest=True, summary=summary,
                memberSha256={name: hashlib.sha256(data).hexdigest() for name, data in files.items()})


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output-dir', type=pathlib.Path,
                        default=ROOT.parents[1] / 'Build/Validation/HighFrequencyLogging')
    output = parser.parse_args().output_dir.resolve()
    output.mkdir(parents=True, exist_ok=True)
    run = output / ('run-' + datetime.datetime.now().strftime('%Y%m%d-%H%M%S') + '-' + str(os.getpid()))
    run.mkdir(exist_ok=False)
    source_path = ROOT/'native/main.cpp'; source_bytes = source_path.read_bytes()
    source = source_bytes.decode('utf-8-sig').replace('\r\n','\n')
    # Normal text-file newline normalization, not textual backslash replacement.
    source = source_bytes.decode('utf-8-sig').replace(chr(13)+chr(10),chr(10))
    bound = {rel:(ROOT/rel).read_bytes() for rel in ['native/log_frequency_policy.h','native/buffered_domain_log.h','native/log_jsonl_boundary.h',
        'native/model_adaptation_summary.h','native/tick_log_encoding.h',
        'native/sleep_fact_log_record.h','native/input_host_diagnostic_dispatch.h','native/diagnostic_log_maintenance.h','native/oem_shortcut_trace.h',
        'native/gamepad_driver_setup.h','native/hidhide_snapshot_target_log.h','native/oem_key_catalog_log.h','native/screen_touchpad_log_scope.h',
        'native/log_export_evidence.h','native/log_snapshot_state.h','native/virtual_controller_ui_output_runtime.h','tools/fixtures/focus_submit_log.cpp.in',
        'native/input_host_diagnostic_runtime.h','native/diagnostic_log_epoch.h','tools/audit_focus_export_drain.py','tools/ai_log_reader.py',
        'tools/fixtures/switch_settle_log.cpp.in']}
    (run/'bound-main.cpp').write_bytes(source_bytes)
    for rel,content in bound.items():(run/('bound-'+pathlib.Path(rel).name)).write_bytes(content)
    functions = [extract(source,x) for x in SIGNATURES]
    handlers = {name:extract(source,'ipc_on("'+name+'", [](const json& a) -> json {') for name in HANDLERS}
    names={'logs.domainSetEnabled':'domainSet','logs.domainClear':'domainClear','logs.domainExport':'domainExport','fanLog.setEnabled':'fanSet'}
    handler_code='\n'.join('static json '+names[name]+'Handler(const json& a) '+code[code.index('{'):] for name,code in handlers.items())
    handler_code+='\n'+'\n'.join(f'static json {name}(const json& args) {{ return {name}Handler(fixturePermit(args)); }}' for name in names.values())
    # A second isolated copy faults only at response construction. Keep the
    # ordinary handler above byte-for-byte for all uninstrumented checks.
    domain=handlers['logs.domainSetEnabled']
    body=domain[domain.index('{'):]
    anchor='json reply={{"ok",saved},'
    assert body.count(anchor)==1
    handler_code+='\nstatic json faultBeforeReply(const json& a) '+body.replace(
        anchor,'throw std::bad_alloc(); '+anchor)+'\n'
    def diag_tail(text):
        command=extract(text,'static void inputCaptureConsumeTestCommandFlag() {')
        start=command.index('const char* diagnosticSave =',command.index('inputCaptureRefreshRealStickSettings(true);'))
        return command[start:command.index('sgWriteFileAtomic(',start)]
    diag=diag_tail(source)
    handler_code+=r"""
static json commandAfterInputWrite(bool diagSet,bool diagValue,bool writeOk,bool changed=true){
    struct {bool virtualTargetEnabled=false,motionEnabled=false;} g_realStickTest;
    const auto inputHostConfiguredPersona=[](){return "fixture";};
    std::vector<std::string> applied,unknown;
""" + diag + "return result;}\n"
    focus=bound['native/virtual_controller_ui_output_runtime.h'].decode('utf-8-sig')
    focus_code='\n'.join(extract(focus, sig)+';' for sig in (
        'enum class FocusSubmitOutcome {', 'struct FocusSubmitIdentity {', 'static FocusSubmitOutcome focusIsolationClassifySubmission(',
        'static const char* focusSubmitOutcomeName(', 'static void focusIsolationAttachSubmitEvidence(',
        'static void focusIsolationNoteSubmitResult('))
    sink_signatures=(
        'static void writeLog(const std::string& level, const std::string& msg) {',
        'static bool nativeCalibrationWaitIsStreaming(', 'static bool nativeLateHideOffIsStreaming(',
        'static void mirrorLifecycleToDomains(const char* event, const json& detail) {',
        'static bool nativeLifecycleEventIsBase(const char* event) {',
        'static bool nativeLifecycleRecordIsStreaming(const char* event, const json& detail) {',
        'static void appendNativeLifecyclePrepared(const char* event,const json& detail,bool baseEvent,const std::string* encoded) {',
        'static void appendNativeLifecycleLog(const char* event, const json& observed) {',
        'static void flushNativeLifecycleLogs(bool closeDetail) {')
    sink_code='\n'.join(extract(source,sig) for sig in sink_signatures)
    maintenance={'logs.deleteCurrent':('deleteCurrent','const json& args'), 'log.clear':('clearApp','const json&')}
    maintenance_code={}
    for name,(fn,parameters) in maintenance.items():
        sig='ipc_on("'+name+'", []('+parameters+') -> json {'
        body=extract(source,sig)
        maintenance_code[sig]=body
        sink_code+='\nstatic json '+fn+'('+parameters+') '+body[body.index('{'):]
    focus_test=bound['tools/fixtures/focus_submit_log.cpp.in'].decode('utf-8-sig').replace(
        '// FOCUS_RESULT_FUNCTIONS',focus_code).replace('// FOCUS_WRITERS',sink_code)
    def switch_source(text):
        parts=[extract(text,sig)+';' for sig in ('struct InputHostSwitchAudit {',
            'static bool inputHostSwitchSettleLogFirst(', 'static json inputHostLastSwitchWaitEvidence(',
            'static void inputHostSwitchSettleLogReset(',
            'static bool inputHostSwitchAuditApplies(', 'static void inputHostSwitchAuditDequeued(',
            'static void inputHostSwitchAuditNoteDefer(', 'static bool inputHostSwitchSettleApplies(',
            'static void inputHostStampBuildSettle(')]
        parts.insert(1,'static InputHostSwitchAudit g_switchAudit;')
        branch=extract(text,'if (!reason.empty() && inputHostSwitchSettleApplies(reason) &&')
        return '\n'.join(parts),branch
    switch_parts,branch=switch_source(source)
    switch_test=bound['tools/fixtures/switch_settle_log.cpp.in'].decode('utf-8-sig').replace(
        '// SWITCH_FUNCTIONS',switch_parts).replace('// SWITCH_BRANCH',branch)
    cpp=run/'high-frequency-harness.cpp';cpp.write_text(PRELUDE+'\n\n'.join(functions)+'\n'+handler_code+'\n'+
        TESTS.replace('// FOCUS_RESULT_FIXTURE',focus_test).replace('// SWITCH_SETTLE_FIXTURE',switch_test),encoding='utf-8')
    vcvars=pathlib.Path(r'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat')
    if not vcvars.is_file():raise RuntimeError('Existing compiler unavailable; no installation attempted')
    exe=run/'high-frequency-harness.exe'
    command='call "'+str(vcvars)+'" >nul && cl /nologo /std:c++20 /utf-8 /EHsc /MT /O2 "'+str(cpp)+'" /I"'+str(ROOT/'deps/json')+'" /I"'+str(ROOT/'native')+'" /Fo"'+str(run/'harness.obj')+'" /Fe"'+str(exe)+'"'
    batch=run/'build-harness.cmd'
    batch.write_text('@echo off\n'+command+'\n',encoding='utf-8')
    build=subprocess.run(['cmd.exe','/d','/c',str(batch)],cwd=run,capture_output=True,text=True,errors='replace')
    (run/'compile.log').write_text(build.stdout+build.stderr,encoding='utf-8')
    if build.returncode:print(build.stdout+build.stderr);return build.returncode
    result=subprocess.run([str(exe),str(run/'fixtures')],cwd=run,capture_output=True,text=True,errors='replace')
    (run/'result.json').write_text(result.stdout,encoding='utf-8')
    if result.stderr:(run/'stderr.log').write_text(result.stderr,encoding='utf-8')
    report=json.loads(result.stdout)
    if not result.returncode and not report['failures']:
        report['focusFileAudit']=audit_focus_files(run/'fixtures')
        report['deferredFocusFileAudit']=audit_focus_files(run/'fixtures',deferred=True)
        if not report['focusFileAudit']['passed'] or not report['deferredFocusFileAudit']['passed']:
            report['failures']+=1
    current_bytes=source_path.read_bytes();current=current_bytes.decode('utf-8-sig').replace(chr(13)+chr(10),chr(10))
    signatures_stable=all(extract(current,x)==f for x,f in zip(SIGNATURES,functions))
    handlers_stable=all(extract(current,'ipc_on("'+name+'", [](const json& a) -> json {')==f for name,f in handlers.items())
    export_all=extract(source,'ipc_on("logs.exportAll", [](const json& exportArgs) -> json {')
    native_flush=extract(source,'static void flushNativeLifecycleLogs(bool closeDetail) {')
    default_checks={
        'diagnostic-command-tail-stable':diag_tail(current)==diag,
        'host-flag-attempts-exported':all(('availability["'+key+'"]='+fn+'().load(std::memory_order_relaxed);')
            in export_all for key,fn in [('fanHostFlagSyncV1','fanHostFlagSyncOutcome'),('inputHostFlagSyncV1','inputHostFlagSyncOutcome')]),
        'domain-startup-origin-exported':all('availability["domainGateStartupV1"]=domainGateStartupOrigin().load(std::memory_order_relaxed);'
            in extract(text,'ipc_on("logs.exportAll", [](const json& exportArgs) -> json {') for text in (source,current)),
        'domain-key-at-gate-read':all('g_domainLogGateWriteMx,g_domainLogEnabled,g_fanLogEnabled,&domainGateLastPublished()'
            in extract(text,'ipc_on("logs.exportAll", [](const json& exportArgs) -> json {') for text in (source,current)),
        'gate-observer-exported':all('ymcc::logging::gateObserver::addEvidence(availability);' in s
                                      for s in (source,current)),
        'domain-outcome-exported':all('availability["domainGateAppliedV1"]=domainGateAppliedEvidence();'
            in extract(text,'ipc_on("logs.exportAll", [](const json& exportArgs) -> json {') for text in (source,current)),
        'domain-save-evidence-exported':all('availability["domainGateSaveV1"]=domainGateSaveEvidence();'
            in extract(text,'ipc_on("logs.exportAll", [](const json& exportArgs) -> json {') for text in (source,current)),
        'domain-request-evidence-exported':all('availability["domainGateRequestsV1"]=domainGateRequestEvidence();'
            in extract(text,'ipc_on("logs.exportAll", [](const json& exportArgs) -> json {') for text in (source,current)),
        'switch-settle-functions-stable':switch_source(current)==(switch_parts,branch),
        'switch-wait-summary-ordinary-export':all('implementation.emplace("lastSwitchWaitV1",inputHostLastSwitchWaitEvidence())'
            in extract(text,'ipc_on("logs.exportAll", [](const json& exportArgs) -> json {') for text in (source,current)),
        'focus-native-sinks-stable':all(extract(source,sig)==extract(current,sig) for sig in sink_signatures),
        'maintenance-handlers-stable':all(extract(current,sig)==body for sig,body in maintenance_code.items()),
        'focus-result-both-local-frame-paths-bound':all(text.count('focusIsolationNoteSubmitResult(')==2 and
            'focusPlan.neutralCleanup, hostFrame, false);' in text and 'focusPlan.neutralCleanup, hostFrame, true);' in text
            for text in (source,current)),
        'native-domain-array-default-off':'g_domainLogEnabled[2] = { false, false }' in source,
        'frontend-detail-switch-default-off':'const detailLoggingEnabled = ref(false);' in (ROOT/'src/views/SettingsView.vue').read_text(encoding='utf-8-sig'),
        'off-check-before-path-or-json':functions[-2].index('!domainLogEnabled(domain)')<functions[-2].index('domainLogPath(') and functions[-2].index('!domainLogEnabled(domain)')<functions[-2].index('json line'),
        'writer-rechecks-gate-under-lock':functions[-2].index('std::lock_guard')<functions[-2].index('if (!domainLogEnabled(domain)) return;'),
        'export-all-flushes-before-collecting':export_all.index('flushNativeLifecycleLogs();')<export_all.index('std::vector<std::wstring> files'),
        'native-flush-includes-domain-flush':'flushDomainLogs(closeDetail);' in native_flush,
        'clear-closes-domain-stream-before-remove':handlers['logs.domainClear'].index('.close();')<handlers['logs.domainClear'].index('deleteCurrentDiagnosticLogFile('),
        'bound-log-functions-and-handlers-stable':signatures_stable and handlers_stable,
        'policy-and-buffer-headers-stable':all((ROOT/rel).read_bytes()==b for rel,b in bound.items()),
    }
    report.update(sourceChecks=default_checks,sourceSha256=hashlib.sha256(source_bytes).hexdigest().upper(),currentSourceSha256=hashlib.sha256(current_bytes).hexdigest().upper(),wholeSourceStableDuringSelftest=source_bytes==current_bytes,headers={rel:hashlib.sha256(b).hexdigest().upper() for rel,b in bound.items()},runDirectory=str(run),realProductOrHardwareExecuted=False,realUserSettingsRead=False,executionPolicyChanged=False)
    report['failures']+=sum(not v for v in default_checks.values())
    (output/'report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+chr(10),encoding='utf-8')
    print(json.dumps(report,ensure_ascii=False,indent=2))
    return 3 if report['failures'] else result.returncode

if __name__=='__main__':raise SystemExit(main())
