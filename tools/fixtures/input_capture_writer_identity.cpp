#include <windows.h>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <mutex>
#include "sleep_fact_log_record.h"
#include "input_capture_log_evidence.h"
#include "log_frequency_policy.h"
#include "log_jsonl_boundary.h"

namespace fspath = std::filesystem;
using json = nlohmann::json;
static std::mutex g_inputCaptureMx;
static std::wstring g_inputCapturePath;
static std::ofstream g_inputCaptureLog;
static unsigned long long g_inputCaptureBytes=0, g_inputCaptureSampleWrites=0;
static constexpr auto kLogMaxBytes = 5*1024*1024ull;
static ymcc::logging::BasicCaptureLogFailureEvidence<> g_inputCaptureLogFailureEvidence;
#include "input-capture-writer-extracted.h"

int wmain(int argc, wchar_t** argv) {
    if (argc!=2) return 1;
    g_inputCapturePath=argv[1];
    if (fspath::exists(g_inputCapturePath)) return 2;
    FILETIME start{}, end{}, kernel{}, user{};
    if (!GetProcessTimes(GetCurrentProcess(),&start,&end,&kernel,&user)) return 3;
    const auto pid=GetCurrentProcessId();
    const auto birth=std::to_string((static_cast<uint64_t>(start.dwHighDateTime)<<32)|start.dwLowDateTime);
    const json sample={{"kind","sample"},{"pid",1234},{"writerPid",42},{"writerProcessCreation100ns","1"},
        {"busTick",6789},{"buttons",32800},{"connected",true},{"inputSource","xinput"},{"slot",0}};
    for (unsigned i=0;i<16;++i) {
        auto owned=sample;
        owned["t"]=100+i*50;
        inputCaptureAppendOwned(std::move(owned));
    }
    if (g_inputCaptureSampleWrites!=16) return 4;
    {
        std::ifstream in(g_inputCapturePath);
        std::string line;
        for (unsigned i=0;i<16;++i) {
            if (!std::getline(in,line)) return 5;
            auto expected=sample;
            expected["writerPid"]=pid;
            expected["writerProcessCreation100ns"]=birth;
            expected["t"]=100+i*50;
            if (json::parse(line)!=expected) return 6;
        }
        if (std::getline(in,line)) return 7;
    }
    const json stop={{"kind","stop"},{"t",999}};
    inputCaptureAppend(stop);
    {
        std::ifstream in(g_inputCapturePath);
        std::string line,last;
        while (std::getline(in,line)) last=line;
        if (json::parse(last)!=json{{"kind","stop"},{"t",999},{"writerPid",pid},
            {"writerProcessCreation100ns",birth}}) return 8;
    }
    std::cout << json{{"writerPid",pid},{"writerProcessCreation100ns",birth}}.dump() << '\n';
}
