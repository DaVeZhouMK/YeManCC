#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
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
    constexpr int iterations=6000;
    const auto run=[&](auto f) {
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
    const auto currentPlatform=[](const std::wstring& image){return manualMouseGameLibraryName(autoOverrideName(image));};
    for(const auto& image:images)if(oldPlatform(image)!=currentPlatform(image))return 4;
    const auto measurePlatform=[&](auto match){
        const auto begin=std::chrono::steady_clock::now();
        unsigned n=0;
        for(unsigned i=0;i<60000;++i)n+=match(images[i%images.size()]);
        return std::pair{std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now()-begin).count(),n};
    };
    for(int i=0;i<6;++i){
        std::pair<long long,unsigned> baseline,candidate;
        if(i%2==0){baseline=measurePlatform(oldPlatform);candidate=measurePlatform(currentPlatform);}
        else{candidate=measurePlatform(currentPlatform);baseline=measurePlatform(oldPlatform);}
        if(baseline.second!=candidate.second||!baseline.second)return 5;
        std::cout<<"Platform pair "<<i+1<<": original="<<baseline.first<<"us candidate="<<candidate.first<<"us\n";
    }
    std::cout<<"Literal platform checks: "<<images.size()<<'\n';

    // Isolate the manual-YMCC consumer change, not its Win32 foreground read.
    const auto before=[&](Context c,const std::wstring& image,const AutoOverrides& manualRules){
        c.gameLibrary=currentPlatform(image);
        if(c.gameLibrary)c.applicationCategory="game-library";
        return applyAutoOverrides(std::move(c),image,manualRules);
    };
    const auto after=[](Context c,const std::wstring& image,const AutoOverrides& manualRules){
        const auto executable=autoOverrideName(image);
        c.gameLibrary=manualMouseGameLibraryName(executable);
        if(c.gameLibrary)c.applicationCategory="game-library";
        applyAutoOverrideName(c,executable,!image.empty(),manualRules);
        return c;
    };
    const auto benchmark=[&](auto match,const std::vector<std::wstring>& input,const AutoOverrides& actual){
        ULONG64 begin=0,end=0;
        if(!QueryThreadCycleTime(GetCurrentThread(),&begin))std::exit(8);
        unsigned checksum=0;
        for(unsigned i=0;i<96000;++i){
            Context c;c.identityKnown=true;
            const auto v=match(std::move(c),input[i%input.size()],actual);
            checksum+=2u*static_cast<unsigned>(v.gameLibrary)+static_cast<unsigned>(v.customRule+1);
        }
        if(!QueryThreadCycleTime(GetCurrentThread(),&end)||end<=begin)std::exit(8);
        return std::pair{end-begin,checksum};
    };
    const std::vector<std::wstring> normal={L"C:/Program Files/Steam/Steam.EXE",L"D:\\Game\\CK3\\binaries\\ck3.exe",L"C:/Windows/notepad.exe",L"qq.exe",L".exe",L""};
    for(bool empty:{true,false}){
        AutoOverrides actual{true,17,{}, {}};
        if(!empty){actual.blacklist={L"Steam.exe"};actual.whitelist={L"D:/games/ck3.exe",L".EXE"};}
        for(const auto& image:images){
            Context c;c.identityKnown=true;c.customRule=17;
            if(before(c,image,actual)!=after(c,image,actual))return 6;
        }
        static_cast<void>(benchmark(before,normal,actual));static_cast<void>(benchmark(after,normal,actual));
        for(int pair=0;pair<11;++pair){
            std::pair<ULONG64,unsigned> a,b;
            if(pair%2==0){a=benchmark(before,normal,actual);b=benchmark(after,normal,actual);}
            else{b=benchmark(after,normal,actual);a=benchmark(before,normal,actual);}
            if(a.second!=b.second||!a.second)return 7;
            std::cout<<"Shared manual "<<(empty?"empty":"sparse")<<" pair "<<pair+1<<": "<<a.first<<' '<<b.first<<'\n';
        }
    }

}
