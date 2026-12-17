#pragma once
#include <array>
#include <atomic>
#include <cstdint>
#include "json.hpp"

namespace ymcc::win5Home {
// Bounded current-process evidence. No input ownership, hooks, timers or IO.
// Foreground and chord producers may race with export. Drop instead of waiting.
struct Evidence {
    using Tick = std::uint64_t;
    static constexpr unsigned capacity = 128;
    struct Row {
        Tick tick, power;
        const char* kind;
        bool tab;
        std::uintptr_t window;
        unsigned pid, eventTime;
        bool overlay;
        int redirected;
        const char* role;
        const char* decision = nullptr;
        unsigned visibility = 0;
    };
private:
    std::atomic_flag busy = ATOMIC_FLAG_INIT;
    std::atomic<Tick> latest{0}, lost{0};
    std::array<Row,capacity> rows{};
    Tick count = 0;
    void put(Row row) noexcept {
        if (busy.test_and_set(std::memory_order_acquire)) {
            lost.fetch_add(1,std::memory_order_relaxed);
            return;
        }
        rows[count++ % capacity] = row;
        busy.clear(std::memory_order_release);
    }
public:
    std::atomic<bool> observerReady{false};
    bool recent(Tick now) const noexcept {
        const auto t=latest.load(std::memory_order_acquire);
        return t && now>=t && now-t<=15000;
    }
    void chord(Tick now,Tick power,bool down,bool tab) noexcept {
        latest.store(now,std::memory_order_release);
        put({now,power,down?"home-down":"home-up",tab,0,0,0,false,-1,nullptr});
    }
    // Only the event completing/breaking the Home chord or changing Tab
    // during that chord. A hook pass says nothing about downstream delivery.
    void decision(Tick now,Tick power,bool before,bool after,bool tabBefore,bool tab,
                  bool desktopConsumed,bool consumed,unsigned visibility) noexcept {
        if (before==after && (!after || tabBefore==tab)) return;
        const char* kind = before==after ? "tab-during-home" : after ? "home-down-hook" : "home-up-hook";
        put({now,power,kind,tab,0,0,0,false,-1,nullptr,
            desktopConsumed?"desktop-consumed":consumed?"shortcut-consumed":"passed",visibility});
    }
    void foreground(Tick now,Tick power,std::uintptr_t window,unsigned pid,unsigned eventTime,
                    bool overlay,int redirected,const char* role) noexcept {
        if(recent(now))put({now,power,"foreground",false,window,pid,eventTime,overlay,redirected,role});
    }
    nlohmann::json snapshot(Tick now,unsigned pid) {
        using nlohmann::json;
        json result={{"schema",2},{"writerPid",pid},{"snapshotTick",now},{"capacity",capacity},
            {"observerReady",observerReady.load()},{"scope","Win5 canonical Home edges and foreground events within 15s; not device, delivery or chooser visibility proof"}};
        if(busy.test_and_set(std::memory_order_acquire)){
            result["busy"]=true;
            return result;
        }
        const auto data=rows;
        const auto total=count;
        busy.clear(std::memory_order_release);
        result["busy"]=false;
        result["contentionDrops"]=lost.load();
        result["overwritten"]=total>capacity?total-capacity:0;
        auto& events=result["events"]=json::array();
        for(auto i=total>capacity?total-capacity:0;i<total;++i){
            const auto& r=data[i%capacity];
            json e={{"sequence",i+1},{"kind",r.kind},{"tick",r.tick},{"powerGeneration",r.power}};
            if(r.role){
                e["hwnd"]=r.window; e["pid"]=r.pid; e["role"]=r.role;
                e["eventTick32"]=r.eventTime; e["overlayActive"]=r.overlay;
                e["lastGameBarRedirect"]=r.redirected;
            }else {
                e["tabAlsoDown"]=r.tab;
                if (r.decision) {
                    e["hookDecision"]=r.decision;
                    e["visibilityAfter"]=r.visibility;
                }
            }
            events.push_back(std::move(e));
        }
        return result;
    }
};
} // namespace ymcc::win5Home
