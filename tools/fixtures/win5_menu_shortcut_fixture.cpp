#include "win5_menu_shortcut_policy.h"

#include <cstdlib>
#include <iostream>

using namespace ymcc::win5Menu;

static int checks = 0;
static void require(bool ok, const char* name) {
    ++checks;
    if (!ok) { std::cerr << name << '\n'; std::exit(1); }
}

int main() {
    const Session base{{11, 22, 33, 44, 55, 0}, 6, 7, true};
    for (unsigned slot=0; slot<4; ++slot) {
        const auto other=(slot+1)%4;
        require(rogGuideReadEligible("xinput",false,0,false,slot,slot),"native single pad");
        require(rogGuideReadEligible("xinput-any-connected",false,0,false,slot,slot),"native selected pad");
        require(rogGuideReadEligible("xinput-hid",true,13,false,slot,slot),"same-pad HID keeps XInput Guide");
        require(!rogGuideReadEligible("xinput-hid",true,0,false,slot,slot),"HID requires live receipt");
        require(!rogGuideReadEligible("xinput-hid",false,13,false,slot,slot),"no unselected HID receipt");
        require(!rogGuideReadEligible("xinput-hid",true,13,false,slot,other),"HID must match native pad");
        require(rogGuideReadEligible("rog-medium-xinput",false,0,true,slot,slot),"helper uses verified native slot");
        require(!rogGuideReadEligible("rog-medium-xinput",false,0,true,slot,other),"reject changed native slot");
        require(!rogGuideReadEligible("rog-medium-xinput",false,0,false,slot,slot),"no unverified helper");
        require(!rogGuideReadEligible("xinput-hid",true,13,true,slot,slot),"conflicting sources rejected");
        require(!rogGuideReadEligible("neptune-hid",false,0,false,slot,slot),"no cross-device HID");
    }
    require(!rogGuideReadEligible("xinput",false,0,false,4,4),"invalid native slot");
    const auto verified = base.source;
    require(ownsRogGuide(Route::XboxAlly,true,verified,verified), "same embedded source owns physical Guide");
    require(!ownsRogGuide(Route::XboxAlly,false,verified,verified), "unbound physical Guide stays available");
    require(!ownsRogGuide(Route::XboxAlly,true,{},{}), "no proof cannot claim a controller");
    for (auto other : {Route::None,Route::OneX2,Route::Gpd})
        require(!ownsRogGuide(other,true,verified,verified), "no cross-board virtual suppression");
    for (unsigned i=0;i<8;++i) {
        auto next=verified;
        switch(i){
        case 0: ++next.power; break;
        case 1: ++next.topology; break;
        case 2: ++next.identity; break;
        case 3: ++next.intent; break;
        case 4: ++next.episode; break;
        case 5: ++next.slot; break;
        case 6: ++next.suspendSerial; break;
        case 7: ++next.notificationSequence; break;
        }
        require(!ownsRogGuide(Route::XboxAlly,true,verified,next), "old proof cannot consume new read");
    }
    for (auto mask : {0u,0x0400u,0x9030u,0xffffu}) for (bool special : {false,true}) {
        const auto pad=static_cast<std::uint16_t>(mask);
        require(physicalButtons(pad,special,false,true)==(mask & ~0x0400u), "consume ordinal and inline copies only");
        require(physicalButtons(pad,special,false,false)==(mask | (special?0x0400u:0u)), "unbound passthrough");
        require(physicalButtons(pad,special,true,false)==mask, "neutral never synthesizes Guide");
    }
    ShortPress press;
    auto sample = [&](Reading state, std::uint64_t at) { return press.observe(base, state, at); };
    require(qualifies(true, true, true, true, false, false, 0), "current internal source");
    require(!qualifies(false, true, true, true, false, false, 0), "other board");
    require(!qualifies(true, false, true, true, false, false, 0), "unbound path");
    require(!qualifies(true, true, false, true, false, false, 0), "retired source");
    require(!qualifies(true, true, true, false, false, false, 0), "unadmitted source");
    require(!qualifies(true, true, true, true, true, false, 0), "virtual target");
    require(!qualifies(true, true, true, true, false, true, 0), "unknown identity");
    require(!qualifies(true, true, true, true, false, false, 1), "external port");
    require(!qualifies(true, true, true, true, false, false, -1), "unknown port");

    require(!sample(Reading::Down, 100), "held at capture start");
    require(!sample(Reading::Up, 120), "initial held release is not a gesture");
    require(!sample(Reading::Down, 150), "wait for release");
    require(!sample(Reading::Down, 165), "held sample does not repeat");
    require(sample(Reading::Up, 190), "one confirmed short press");
    require(!sample(Reading::Up, 205), "duplicate release does not repeat");
    require(!sample(Reading::Down, 240) && sample(Reading::Up, 270), "next press is independent");
    require(!sample(Reading::Down, 300), "long hold starts");
    for (std::uint64_t at = 400; at <= 800; at += 100) require(!sample(Reading::Down, at), "long hold remains quiet");
    require(!sample(Reading::Up, 810), "long hold rejected on release");

    require(!sample(Reading::Down, 850), "start before read failure");
    require(!sample(Reading::Unavailable, 860), "failed read isn't up");
    require(!sample(Reading::Down, 870) && !sample(Reading::Up, 880), "read recovery waits actual neutral");
    require(!sample(Reading::Down, 900) && !sample(Reading::Up, 1030), "sample gap invalidates press");
    require(!sample(Reading::Down, 1040) && !sample(Reading::Up, 1035), "clock reversal invalidates press");

    for (int kind = 0; kind < 11; ++kind) {
        press.reset();
        require(!sample(Reading::Up, 100) && !sample(Reading::Down, 105), "prepare boundary case");
        auto changed = base;
        switch (kind) {
        case 0: ++changed.source.power; break;
        case 1: ++changed.source.topology; break;
        case 2: ++changed.source.identity; break;
        case 3: ++changed.source.intent; break;
        case 4: ++changed.source.episode; break;
        case 5: ++changed.source.slot; break;
        case 6: ++changed.ruleEpoch; break;
        case 7: ++changed.foreground; break;
        case 8: changed.recording = false; break;
        case 9: ++changed.source.suspendSerial; break;
        case 10: ++changed.source.notificationSequence; break;
        }
        require(!press.observe(changed, Reading::Up, 110), "changed scope discards old down");
        require(!press.observe(changed, Reading::Down, 120) && press.observe(changed, Reading::Up, 140),
            "current scope may act after neutral");
    }

    for (bool fse : {false,true}) for (bool virt : {false,true}) {
        auto s = base;
        s.recording = false;
        s.fse = fse;
        s.source.intent = virt ? 22 : 26;
        MenuGesture menu;
        GuideEdges edges;
        auto read = [&](Reading value, uint64_t tick) { return menu.observe(s,value,edges,tick); };
        require(!read(Reading::Up,100),"arm physical source");
        require(!read(fse ? Reading::Up : Reading::Down,150),"first observation");
        if (fse) edges.edge(s,true,155);
        require(!read(fse ? Reading::Up : Reading::Down,200),"Guide hold without repeated notification");
        if (fse) edges.edge(s,false,260);
        require(read(Reading::Up,270),"four-way Menu short press");
        edges = {};
        require(!read(Reading::Up,280),"exactly one action");
        require(!read(Reading::Down,300) && read(Reading::Up,390),"ordinal alone survives missing callback");
        if (!fse) continue;
        edges.edge(s,true,410);
        require(!read(Reading::Down,420) && !read(Reading::Up,480),"one path still held");
        edges.edge(s,false,493);
        require(read(Reading::Up,510),"two routes one release");
        edges = {};
        edges.edge(s,true,520);edges.edge(s,false,537);
        require(read(Reading::Up,550),"both physical edges between UI reads");
        edges = {};
        require(!read(Reading::Down,570)&&read(Reading::Up,620),"ordinal release before late callback");
        edges.edge(s,true,567);
        require(!read(Reading::Up,635),"late down");
        edges.edge(s,false,617);
        require(!read(Reading::Up,645),"late callback must not duplicate an ordinal press");
        edges = {};
        edges.edge(s,true,647);edges.edge(s,false,669);
        require(read(Reading::Up,675),"a new short tap is not time-debounced away");
        edges = {};
        require(!read(Reading::Up,680),"neutral");
        edges.edge(s,true,700);
        require(!read(Reading::Up,710),"before loss");
        edges = {};
        require(!read(Reading::Up,780),"callback loss is not a release");
        require(!read(Reading::Up,800),"rearm after loss");
        edges.edge(s,true,810);
        require(!read(Reading::Up,830),"before release delivered late");
        edges.edge(s,false,855);
        require(!read(Reading::Up,1000),"no replay after gap");
        edges = {};
        for(int boundary=0;boundary<8;++boundary){
            menu.reset();edges={};
            require(!read(Reading::Up,1100),"rearm after invalidation");
            edges.edge(s,true,1120);
            require(!read(Reading::Up,1140),"callback press across transition");
            edges.edge(s,false,1190);
            auto changed=s;
            switch(boundary){
            case 0: changed.foreground++;break;
            case 1: changed.source.suspendSerial++;break;
            case 2: changed.source.intent++;break;
            case 3: changed.ruleEpoch++;break;
            case 4: changed.source.episode++;break;
            case 5: changed.recording=true;break;
            case 6: changed.fse=false;break;
            case 7: changed.source.notificationSequence++;break;
            }
            require(!menu.observe(changed,Reading::Up,edges,1200),"no cross-session action");
        }
        menu.reset();edges={};
        require(!read(Reading::Up,1500),"arm long hold");
        edges.edge(s,true,1510);
        for(uint64_t at=1550;at<=2050;at+=100)require(!read(Reading::Up,at),"long hold quiet");
        edges.edge(s,false,2060);
        require(!read(Reading::Up,2070),"callback long press rejected");
    }
    for (auto route : {Route::Gpd,Route::OneX2,Route::XboxAlly}) {
        require(guideCode(codeFor(route)),"separate supported code");
        for (auto vid : {R"(USB\VID_045E&PID_028E\A)",R"(USB\VID_0B05&PID_1B4C\B)",R"(USB\VID_0B05&PID_1ABE\C)"}) {
            auto id = usbId(route,vid);
            bool rog = std::string_view(vid).find("0B05") != std::string_view::npos;
            require(bool(id.vid)==(rog==(route==Route::XboxAlly)),"exact physical product for family");
            require(!id.matches(0,0) && !id.matches(id.vid,id.pid+1),"different GameInput PID rejected");
        }
        for (auto root : {R"(USB\VID_045E&PID_028E0\A)",R"(USB\VID_0B05&PID_1B4C&MI_05\D)",R"(ROOT\VID_045E&PID_028E\A)",""})
            require(!usbId(route,root).vid,"reject lookalike, interface and virtual root");
    }
    for (auto code : {"guide","home","gkey","lib","special","special2","keyboard",""})
        require(!guideCode(code),"other capture routes are distinct");
    for (bool virt : {false,true}) for (bool fse : {false,true}) {
        Session s=base;s.source.intent=virt?7:4;s.fse=fse;
        MenuGesture menu;GuideEdges e;
        auto probeMissing=[&](uint64_t at){return menu.observe(s,Reading::Unavailable,e,at);};
        require(!probeMissing(100),"no ordinal is not a press");
        e.edge(s,true,115);require(!probeMissing(150),"only callback down");
        require(!probeMissing(225),"missing samples never release");
        e.edge(s,false,230);require(probeMissing(240)==fse,"callback-only complete pair requires FSE");
        require(!probeMissing(250),"replayed pair suppressed");
        e={};e.edge(s,true,270);e.edge(s,false,310);
        require(probeMissing(320)==fse,"second callback-only tap");
        e={};e.edge(s,true,330);require(!probeMissing(340),"press before focus loss");
        ++s.foreground;e.edge(s,false,355);require(!probeMissing(360),"no cross-focus release");
        e={};e.edge(s,true,370);e.edge(s,false,401);require(!probeMissing(580),"sample gap invalidates callback");
        e={};e.edge(s,true,605);
        for(uint64_t t=630;t<1120;t+=100)require(!probeMissing(t),"held callback");
        e.edge(s,false,1120);require(!probeMissing(1130),"callback-only long hold");
        e={};require(!menu.observe(s,Reading::Up,e,1150),"switch route");
        require(!menu.observe(s,Reading::Down,e,1170),"ordinal press");
        require(!probeMissing(1200),"ordinal failure does not release");
        require(!menu.observe(s,Reading::Up,e,1230),"no borrowed release after loss");
    }
    std::cout << checks << " embedded Guide policy checks passed\n";
}
