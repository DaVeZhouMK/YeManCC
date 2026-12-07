#include "mouse_mode_application_rules.h"
#include <chrono>
#include <clocale>
#include <iostream>
#include <random>

using namespace ymcc::mousePolicy;

static Context original(Context c, const std::wstring& image, const AutoOverrides& rules) {
    c.customRulesKnown=rules.valid;
    c.customRulesEpoch=rules.epoch;
    if (!c.identityKnown || image.empty()) return c;
    const auto match=[&](const std::vector<std::wstring>& list) {
        const auto name=ymcc::gameApplications::base(image);
        return std::any_of(list.begin(),list.end(),[&](const auto& rule) {
            return ymcc::gameApplications::base(rule)==name;
        });
    };
    c.customRule=match(rules.blacklist)?-1:match(rules.whitelist)?1:0;
    return c;
}

int main() {
    std::vector<std::wstring> images={L"",L".exe",L"C:/",L"C:/a/.EXE",L"C:/a/Game.ExE",L"D:\\game",L"Game.exe.exe",
        L"C:/a/G\u00C4me.ExE",L"g\u00E4me",L"Game?",L"Game*",L".eXe ",L"game.exe/",std::wstring(1024,L'a')+L"/Game.exe"};
    std::mt19937 rng(23415);
    const std::wstring alphabet=L"aAeExX./\\?*\u00C4\u00E4";
    for (int i=0;i<64;++i) {
        std::wstring name;
        for (unsigned n=rng()%40;n;--n) name+=alphabet[rng()%alphabet.size()];
        images.push_back(std::move(name));
    }
    unsigned checks=0;
    for (const char* locale:{"C",".UTF-8"}) {
        if (!std::setlocale(LC_CTYPE,locale)) return 3;
        for (const auto& image:images) for (const auto& rule:images) for (int mask=0;mask<8;++mask) {
            Context c;c.identityKnown=(mask&4)!=0;c.customRule=17;c.foregroundImage="unchanged";
            AutoOverrides rules{(mask&2)!=0,25,{}, {rule}};
            if (mask&1) rules.blacklist.push_back(rule);
            if (original(c,image,rules)!=applyAutoOverrides(c,image,rules)) return 1;
            ++checks;
        }
    }
    std::cout << "Same-result checks: " << checks << '\n';
    std::setlocale(LC_CTYPE,"C");
    AutoOverrides rules;
    for (int i=0;i<32;++i) {
        rules.blacklist.push_back(L"C:\\Program Files\\Game library\\NeverMatch"+std::to_wstring(i)+L".EXE");
        rules.whitelist.push_back(L"C:\\Program Files\\Game library\\OtherGame"+std::to_wstring(i)+L".EXE");
    }
    rules.whitelist.push_back(L"Tale of Wuxia.EXE");
    std::vector<std::wstring> paths={L"D:\\Games\\Tale of Wuxia.exe",L"D:\\Games\\Unmatched.exe",L"D:\\Games\\NeverMatch12.exe"};
    using Match=Context(*)(Context,const std::wstring&,const AutoOverrides&);
    constexpr int iterations=6000;
    const auto run=[&](Match f) {
        const auto begin=std::chrono::steady_clock::now();
        int checksum=0;
        for (int i=0;i<iterations;++i) {
            Context c;c.identityKnown=true;
            checksum+=f(std::move(c),paths[static_cast<std::size_t>(i)%paths.size()],rules).customRule;
        }
        if (checksum!=0) std::exit(2);
        return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now()-begin).count();
    };
    for (int i=0;i<6;++i) {
        long long baseline=0, candidate=0;
        if (i%2==0) { baseline=run(original);candidate=run(applyAutoOverrides); }
        else { candidate=run(applyAutoOverrides);baseline=run(original); }
        std::cout << "Pair " << i+1 << ": original=" << baseline << "us candidate=" << candidate << "us\n";
    }
    const auto oldPlatform=[](const std::wstring& image){
        const auto executable=ymcc::gameApplications::base(image);
        const auto& platforms=ymcc::gameApplications::gameLibraries();
        return std::find(platforms.begin(),platforms.end(),executable)!=platforms.end();
    };
    for(const auto& entry:ymcc::gameApplications::gameLibraries()){
        images.push_back(L"C:/Program Files/Platform/"+entry+L".EXE");
        images.push_back(L"C:/Program Files/Platform/"+entry+L"123.EXE");
    }
    for(const auto& image:images)if(oldPlatform(image)!=manualMouseGameLibrary(image))return 4;
    const auto measurePlatform=[&](auto match){
        const auto begin=std::chrono::steady_clock::now();
        unsigned n=0;
        for(unsigned i=0;i<60000;++i)n+=match(images[i%images.size()]);
        return std::pair{std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now()-begin).count(),n};
    };
    for(int i=0;i<6;++i){
        std::pair<long long,unsigned> baseline,candidate;
        if(i%2==0){baseline=measurePlatform(oldPlatform);candidate=measurePlatform(manualMouseGameLibrary);}
        else{candidate=measurePlatform(manualMouseGameLibrary);baseline=measurePlatform(oldPlatform);}
        if(baseline.second!=candidate.second||!baseline.second)return 5;
        std::cout<<"Platform pair "<<i+1<<": original="<<baseline.first<<"us candidate="<<candidate.first<<"us\n";
    }
    std::cout<<"Literal platform checks: "<<images.size()<<'\n';
}
