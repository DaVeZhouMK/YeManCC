#define NOMINMAX
#include <windows.h>
#include <iostream>
#include <vector>
#include <algorithm>
#include "buffered_domain_log.h"
#include "log_frequency_policy.h"
#include "json.hpp"

// Input: monotonic tick, tab, one original valid JSON object per line.
// Run the same payload through the previous and bounded batch policies.
int wmain(int argc,wchar_t** argv) {
    if(argc!=2 || !std::filesystem::create_directory(argv[1])) return 1;
    const auto root=std::filesystem::path(argv[1]);
    ymcc::logging::BufferedDomainLog writers[2];
    const std::wstring files[]={(root/L"previous.log").wstring(),(root/L"bounded.log").wstring()};
    std::string line, expected;
    std::vector<std::size_t> ends{0};
    std::size_t partial[2]{}, changes[2]{}, previous[2]{};
    std::uint64_t last=0;
    while(std::getline(std::cin,line)) {
        const auto tab=line.find('\t');
        if(tab==std::string::npos) return 2;
        const auto tick=std::stoull(line.substr(0,tab));
        if(tick<last) return 3;
        last=tick;
        line.erase(0,tab+1);
        const auto row=nlohmann::json::parse(line);
        const bool urgent=ymcc::logging::detailNeedsImmediateFlush(
            row.value("event",std::string{}),row.contains("ok")&&row.at("ok")==false ||
            (row.contains("success")&&row.at("success")==false));
        expected+=line;
        expected+='\n';
        ends.push_back(expected.size());
        for(unsigned i=0;i<2;++i) {
            if(!writers[i].append(files[i],line,tick,urgent,1ull<<30,[](const auto&,auto){},i?4096u:0u))return 4;
            const auto visible=std::filesystem::file_size(files[i]);
            if(visible>expected.size() || visible<previous[i])return 5;
            if(!std::binary_search(ends.begin(),ends.end(),visible))++partial[i];
            if(visible!=previous[i])++changes[i];
            previous[i]=visible;
        }
    }
    for(unsigned i=0;i<2;++i) {
        writers[i].close();
        std::ifstream input(std::filesystem::path(files[i]),std::ios::binary);
        std::string actual((std::istreambuf_iterator<char>(input)),{});
        if(actual!=expected || writers[i].evidenceSnapshot().failureObservations)return 6;
        std::cout<<"policy="<<i<<" rows="<<ends.size()-1<<" partial="<<partial[i]
                 <<" sizeChanges="<<changes[i]<<" bytes="<<actual.size()<<'\n';
    }
    return partial[1] || expected.empty() ? 7 : 0;
}
