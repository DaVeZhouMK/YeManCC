#define NOMINMAX
#include <windows.h>
#include <atomic>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <new>
#include <stdexcept>
#include "log_export_evidence.h"
using json=nlohmann::json;namespace fs=std::filesystem;
static std::atomic<long long> heapObjects{0};
static unsigned selectedPoint=0,exceptionKind=0;static bool armed=false,triggered=false;
static size_t failedRequestBytes=0;
void* operator new(size_t size){
    if(armed){armed=false;triggered=true;failedRequestBytes=size;
        if(exceptionKind==1)throw std::runtime_error("fixture non-JSON standard exception");
        if(exceptionKind==2)throw 17;
        throw std::bad_alloc();}
    if(auto p=std::malloc(size?size:1)){++heapObjects;return p;}throw std::bad_alloc();
}
void* operator new[](size_t n){return ::operator new(n);}
void operator delete(void* p)noexcept{if(p)--heapObjects;std::free(p);}
void operator delete[](void* p)noexcept{::operator delete(p);}
void operator delete(void* p,size_t)noexcept{::operator delete(p);}
void operator delete[](void* p,size_t)noexcept{::operator delete(p);}
static void stagedFixturePoint(unsigned point){if(point==selectedPoint){selectedPoint=0;armed=true;}}
static const fs::path* shortReadFile=nullptr;
static void stagedFixtureBeforeRead(){if(shortReadFile)fs::resize_file(*shortReadFile,3);}
#include "staged-observed.inc"
#ifdef YMCC_STAGED_BEFORE_CONTROL
#include "staged-before.inc"
#endif
static json checks=json::array(),reports=json::array();
static void check(const char* name,bool pass){checks.push_back({{"name",name},{"pass",pass}});std::cerr<<name<<"="<<pass<<'\n';}
static void put(const fs::path& path,const std::string& data){std::ofstream out(path,std::ios::binary);out.write(data.data(),static_cast<std::streamsize>(data.size()));}
static std::string bytes(const fs::path& path){std::ifstream in(path,std::ios::binary);return {std::istreambuf_iterator<char>(in),{}};}
static int finish(){unsigned failures=0;for(const auto& row:checks)failures+=!row["pass"].get<bool>();
    std::cout<<json{{"checks",checks},{"failures",failures},{"reports",reports},{"scope","original staged inspector with reversible read and allocation probes;private files only"},
        {"realKernelExhaustionOrPermanentHeapProven",false}}.dump(2)<<'\n';return failures?3:0;}
int wmain(int argc,wchar_t** argv){
    if(argc!=3)return 2;const fs::path root(argv[1]);fs::create_directories(root);const std::wstring_view mode(argv[2]);
    const auto file=root/L"staged.jsonl";const std::string valid=json{{"timestampUtc",std::string(4096,'T')},{"message","valid"}}.dump();
    put(file,valid);(void)ymcc::logexport::stagedFileEvidence(file,"native-lifecycle.log").dump();
    DWORD handlesBefore=0,handlesAfter=0;bool known=GetProcessHandleCount(GetCurrentProcess(),&handlesBefore)!=FALSE;
    if(mode==L"format"){
        const DWORD coldHandles=handlesBefore;
        put(file,"{broken");
        const auto warm=ymcc::logexport::stagedFileEvidence(file,"native-lifecycle.log");
        check("staged-format-first-digest-present",warm.contains("stagedTailSha256"));
        known=GetProcessHandleCount(GetCurrentProcess(),&handlesBefore)!=FALSE&&known;
        reports.push_back({{"scope","process-handle-count-before-and-after-first-digest"},
            {"known",known},{"before",coldHandles},{"after",handlesBefore}});
    }
    if(mode==L"control"||mode==L"faults"){
        const unsigned firstPoint=mode==L"control"?2:1;
        for(unsigned point=firstPoint;point<=2;++point)for(unsigned kind=0;kind<(mode==L"control"?1u:3u);++kind){
            const auto reportFile=root/(L"fault-"+std::to_wstring(point)+L"-"+std::to_wstring(kind)+L".json");
            const auto objectsBefore=heapObjects.load();bool classified=false,misclassified=false,validKnown=false,invalidKnown=false,partial=false;
            unsigned long long validRows=0,invalidRows=0;
            {
                selectedPoint=point;exceptionKind=kind;armed=false;triggered=false;failedRequestBytes=0;
                const auto result=ymcc::logexport::stagedFileEvidenceMeasured(file,"native-lifecycle.log");selectedPoint=0;armed=false;
                const auto* expected=kind==0?"allocation-exception":kind==1?"standard-exception":"unknown-exception";
                classified=result.value("status","")=="staged-inspection-error"&&result.value("inspectionFailureKind","")==expected&&
                    !result.contains("invalidJsonRows")&&!result.contains("partialOrInvalidTrailingRecord")&&result.value("originalBytesRetained",false);
                validKnown=result.contains("validJsonRows");invalidKnown=result.contains("invalidJsonRows");
                validRows=result.value("validJsonRows",0ull);invalidRows=result.value("invalidJsonRows",0ull);partial=result.value("partialOrInvalidTrailingRecord",false);
                misclassified=invalidRows>0||partial;
                put(reportFile,result.dump(2));
            }
            const bool heapReturned=heapObjects.load()==objectsBefore;const auto fileAfter=bytes(file);
            check("staged-resource-exception-is-not-bad-json-or-tail",triggered&&failedRequestBytes>0&&classified&&!misclassified);
            check("staged-inspection-fault-keeps-source-and-cpp-new-objects",heapReturned&&fileAfter==valid);
            reports.push_back({{"point",point},{"kind",kind},{"resultFile",reportFile.string()},{"triggered",triggered},{"failedRequestBytes",failedRequestBytes},
                {"reportedValidKnown",validKnown},{"reportedValid",validRows},{"reportedInvalidKnown",invalidKnown},{"reportedInvalid",invalidRows},{"reportedPartialTail",partial},{"cppNewObjectsReturned",heapReturned}});
            if(mode==L"control")return finish();
        }
        // Losing the optional slot table during preparation must retry the
        // same row through SAX and leave no partially built pattern behind.
        for (bool invalid : {false, true}) {
            using namespace ymcc::logexport;
            bool recovered = false;
            const auto objectsBefore = heapObjects.load();
            {
                StagedJsonLineReader reader;
                const std::string* stamp = nullptr;
                const char* field = nullptr;
                const auto inspect = [&](std::string_view text) {
                    return stagedJsonLineTime(text.data(), text.data() + text.size(), reader, stamp, field);
                };
                const bool seeded = inspect(R"({"time":"a","x":0,"y":"ok"})");
                exceptionKind = 0;
                triggered = false;
                armed = true;
                const bool accepted = inspect(invalid ? R"({"time":"b","x":01,"y":"bad"})"
                                                      : R"({"time":"b","x":1,"y":"ok"})");
                armed = false;
                recovered = seeded && triggered && (accepted != invalid) &&
                    (invalid || (stamp && *stamp == "b" && std::string_view(field) == "time")) &&
                    inspect(R"({"atUtc":"c","x":2,"y":"ok"})") && stamp && *stamp == "c" &&
                    inspect(R"({"atUtc":"d","x":3,"y":"ok"})") && stamp && *stamp == "d" &&
                    std::string_view(field) == "atUtc";
            }
            check(invalid ? "pattern-allocation-failure-rejects-malformed-row"
                          : "pattern-allocation-failure-retries-valid-row", recovered && heapObjects.load() == objectsBefore);
        }
        check("staged-faults-own-handles-return",known&&GetProcessHandleCount(GetCurrentProcess(),&handlesAfter)&&handlesBefore==handlesAfter);
        return finish();
    }
    if(mode==L"format"){
#ifdef YMCC_STAGED_BEFORE_CONTROL
        const std::vector<std::pair<std::string,std::string>> cases={
            {"empty",""},{"valid-tail","{\"time\":\"t\"}"},{"lf","{\"time\":\"t\"}\n"},{"bad-tail","{}\n{broken"},
            {"bad-middle","{broken\n{}\n"},{"bad-utf8",std::string("{\"s\":\"\xff\"}")},
            {"crlf","{}\r\n{}\r\n"},{"nonobject","[]\nnull\n17\n"},{"unicode","{\"s\":\"中文🎮\u2028payload\"}"},
            {"time-fields",R"({"time":"last","atUtc":"second","timestampLocal":"local","timeWithOffset":"offset","timestampUtc":"first"})"},
            {"time-root-only",R"({"nested":{"timestampUtc":"ignored"},"time":"kept"})"},
            {"time-duplicate",R"({"timestampUtc":"old","time":"fallback","timestampUtc":false})"},
            {"time-key-escape",R"({"tim\u0065":"ok","time\u0000":"ignored"})"},
            {"time-parse-reset","{\"time\":\"old\",\"k\":\n{\"atUtc\":\"new\"}\n"},
            {"repeat-object",R"({"time":"a","n":-12.5,"a":["one",2,{"time":"inner"}]}
{"time":"b","n":0,"a":["two",-3.1,{"time":"ignored"}]}
{"time":"c","n":1900,"a":["",22,{"time":"ignored"}]})"},
            {"repeat-duplicate",R"({"time":"x","atUtc":"v","time":"a","atUtc":false}
{"time":"y","atUtc":"w","time":"b","atUtc":false})"},
            {"repeat-priority",R"({"timestampUtc":"start","time":"x","timestampLocal":"v"}
{"timestampUtc":"","time":"y","timestampLocal":"w"}
{"timestampUtc":"end","time":"z","timestampLocal":"q"})"},
            {"repeat-key-change",R"({"other":"a","time":"x"}
{"atUtc":"b","time":"y"})"},
            {"repeat-key-space",R"({"other" :"a","time":"x"}
{"atUtc" :"b","time":"y"})"},
            {"repeat-escaped",R"({"time":"a","n":2}
{"time":"\u0032","n":3}
{"tim\u0065":"last","n":4})"},
            {"repeat-utf8",R"({"time":"a"}
{"time":"中文"}
{"time":"b"})"},
            {"repeat-control","{\"time\":\"a\"}\n{\"time\":\"\x01\"}"},
            {"repeat-invalid-utf8","{\"time\":\"a\"}\n{\"time\":\"\xff\"}"},
            {"repeat-unfinished",R"({"time":"a","n":12}
{"time":"b","n":13}
{"time":"c","n":14)"},
            {"repeat-crlf","{\"time\":\"a\"}\r\n{\"time\":\"b\"}\r\n{\"time\":\"c\"}"},
            {"repeat-invalid-numbers",R"({"n":1}
{"n":01}
{"n":0}
{"n":1.}
{"n":0}
{"n":1e999}
{"n":999}
{"n":-})"},
            {"repeat-late-change",R"({"time":"a","n":1}
{"time":"b","n":2}false
{"time":"c","n":3}
{"time":"d","n":4,})"},
            {"string-escapes",R"({"s":"a","time":"first","x":1}
{"s":"\u0000\u007f\u002B\"\\\/\b\f\n\r\t","time":"last","x":-0.5})"},
            {"string-escaped-key",R"({"time":"first","note":"a"}
{"tim\u0065":"next","note":"b"})"},
            {"string-escaped-time",R"({"time":"start","note":"a"}
{"time":"a\u002Bb","note":"\n"})"},
            {"string-malformed",R"({"s":"a","time":"a"}
{"s":"\u00z1","time":"b"}
{"s":"b","time":"c"}
{"s":"\q","time":"d"})"},
            {"string-escaped-quote",R"({"s":"a","time":"a"}
{"s":"b\"}","time":"last"})"},
            {"string-unpaired",R"({"s":"\uD83D\uDE00","time":"first"}
{"s":"\uD83D","time":"bad"})"},
            {"string-key-boundary",R"({"ts":"a","time":"one"}
{"ts":"\"time\":\"bad\"","time":"two"}
{"ts":"x","time":"three"})"},
            {"string-key-truncation",R"({"s":"0","timestampLocal":"first"}
{"s":"\t","time)"},
            {"interleaved-time-fields",std::string("{\"time\":\"a\",\"x\":1}\n{\"timestampUtc\":\"other\",\"note\":\"")+
                std::string(400,'x')+"\"}\n{\"time\":\"last\",\"x\":-3}"},
            {"interleaved-bad-tail",std::string("{\"time\":\"a\",\"x\":1}\n{\"atUtc\":\"other\",\"note\":\"")+
                std::string(500,'x')+"\"}\n{\"time\":\"last\",\"x\":-3e999}"},
            {"same-size-different-key",R"({"atUtc":"a","time":"low"}
{"other":"z","time":"new"})"},
            {"wrap-slot-identity",std::string("{\"time\":\"a\",\"note\":\"b\"}\n{\"atUtc\":\"other\",\"note\":\"")+
                std::string(4096,'x')+"\"}\n{\"time\":\"c\",\"note\":\"d\"}"},
            {"repeat-time-duplicate-nonstring",R"({"time":"A","atUtc":"a","atUtc":{"time":"nested"}}
{"time":"B","atUtc":"b","atUtc":{"time":"changed"}})"},
            {"repeat-empty-time",R"({"time":"base","timestampUtc":"first"}
{"time":"ignored","timestampUtc":""})"},
            {"repeat-bad-after-good",R"({"s":"abc","time":"one"}
{"s":"def","time":"two"}
{"s":"\u00x0","time":"bad"})"},
            {"repeat-time-escaped-after-hit",R"({"time":"a","n":0}
{"time":"b","n":1}
{"time":"c\u002Bd","n":2})"},
            {"repeat-exact-limit",std::string("{\"s\":\"")+std::string(65528,'z')+"\"}\n{\"s\":\""+
                std::string(65528,'x')+"\"}\n{\"s\":\""+std::string(65528,'y')+"\"}"},
            {"numeric-range","{\"n\":1e999}"},{"large-time",valid},{"line65536","{\"s\":\""+std::string(65528,'x')+"\"}"},
            {"oversize-tail","{\"s\":\""+std::string(65529,'x')+"\"}"},{"tail-window",std::string(8*1024*1024,'x')+"\n{}\n"}};
        unsigned index=0;
        for(const auto& entry:cases){
            const auto caseFile=root/(L"format-"+std::to_wstring(index++)+L".json");put(file,entry.second);
            const auto before=ymcc::logexport::stagedFileEvidenceBefore(file,"native-lifecycle.log");
            const auto actual=ymcc::logexport::stagedFileEvidence(file,"native-lifecycle.log");
            const auto measured=ymcc::logexport::stagedFileEvidenceMeasured(file,"native-lifecycle.log");
            auto withoutDigest=actual;
            withoutDigest.erase("stagedTailSha256");
            const auto digest=actual.value("stagedTailSha256",std::string{});
            const bool partial=actual.value("partialOrInvalidTrailingRecord",false);
            check("staged-format-parity-except-malformed-tail-digest",(before.contains("stagedTailSha256")?actual==before:withoutDigest==before)&&measured==actual&&bytes(file)==entry.second&&
                (partial?digest.size()==64&&digest.find_first_not_of("0123456789abcdef")==std::string::npos:!actual.contains("stagedTailSha256")));
            put(caseFile,actual.dump(2));reports.push_back({{"case",entry.first},{"resultFile",caseFile.string()}});
        }
        put(file,std::string("opaque\0text",11));const auto opaque=ymcc::logexport::stagedFileEvidence(file,"steam-app.log");
        check("staged-opaque-format-remains-exact",opaque==ymcc::logexport::stagedFileEvidenceBefore(file,"steam-app.log")&&!opaque.contains("invalidJsonRows"));
        put(file,"{}\n{broken\n");
        const auto malformedTdp=ymcc::logexport::stagedFileEvidence(file,"tdp-detail.log");
        check("staged-malformed-tdp-digests-exact-full-buffer",malformedTdp.value("stagedMalformedFileSha256",std::string{})==
            "99ac513a8599ac96a687338dd946614bcf72a5f644b47ce518101ea62a273e91"&&!malformedTdp.contains("stagedTailSha256")&&bytes(file)=="{}\n{broken\n");
        check("staged-other-lanes-omit-full-digest",!ymcc::logexport::stagedFileEvidence(file,"tdp-detail.1.log").contains("stagedMalformedFileSha256"));
        put(file,"{}\n");
        check("staged-normal-tdp-omits-full-digest",!ymcc::logexport::stagedFileEvidence(file,"tdp-detail.log").contains("stagedMalformedFileSha256"));
        put(file,std::string(65537,'x')+"\n{broken\n");
        check("staged-oversize-row-omits-full-digest",!ymcc::logexport::stagedFileEvidence(file,"tdp-detail.log").contains("stagedMalformedFileSha256"));
        const auto missing=root/L"missing.jsonl";
        check("staged-read-error-remains-exact",ymcc::logexport::stagedFileEvidence(missing,"native-lifecycle.log")==ymcc::logexport::stagedFileEvidenceBefore(missing,"native-lifecycle.log"));
        put(file,"{}\n{}\n");shortReadFile=&file;
        const auto shortRead=ymcc::logexport::stagedFileEvidenceMeasured(file,"native-lifecycle.log");shortReadFile=nullptr;
        check("short-read-retains-original-size-but-never-parses-the-prefix",bytes(file)=="{}\n"&&
            shortRead.value("status","")=="staged-read-error"&&shortRead.value("bytes",0)==6&&
            !shortRead.contains("validJsonRows")&&!shortRead.contains("partialOrInvalidTrailingRecord"));
        check("staged-format-own-handles-return",known&&GetProcessHandleCount(GetCurrentProcess(),&handlesAfter)&&handlesBefore==handlesAfter);
        return finish();
#else
        return 4;
#endif
    }
    return 2;
}
