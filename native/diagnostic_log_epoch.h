#pragma once
#include <array>
#include <atomic>
#include <cstdint>

// Deferred diagnostics can outlive a clear or a disable/re-enable cycle.
// A Native record may still own a resident write after its mirror was retired.
namespace ymcc::logging::replayEpoch {
using Serial = std::uint64_t;
inline constexpr unsigned domainCount = 6; // domainLogStreamIndex, including separate sample files
inline std::atomic<Serial> all{0}, detail{0}, app{0};
inline std::array<std::atomic<Serial>,domainCount> domains{};
inline std::atomic<Serial> retiredWrites{0};
// First six slots follow domainLogStreamIndex; the rest are not domains.
inline constexpr unsigned residentLane=domainCount, detailLane=domainCount+1, appLane=domainCount+2;
inline constexpr const char* laneNames[]={"gyro","virtual","focus","gyro-sampling","virtual-sampling","virtual-frames",
                                         "native-resident","native-detail","app"};
inline std::array<std::atomic<Serial>,appLane+1> retiredByLane{};
static_assert(sizeof(laneNames)/sizeof(laneNames[0])==retiredByLane.size());
inline bool reject(unsigned lane) noexcept {
    retiredWrites.fetch_add(1,std::memory_order_relaxed);
    if(lane<retiredByLane.size())retiredByLane[lane].fetch_add(1,std::memory_order_relaxed);
    return false;
}

struct Snapshot {
    Serial generation = all.load(std::memory_order_acquire);
    Serial gate = detail.load(std::memory_order_acquire);
    Serial appFile = app.load(std::memory_order_acquire);
    std::array<Serial,domainCount> files{};
    Snapshot() noexcept {
        for(unsigned i=0;i<domainCount;++i)files[i]=domains[i].load(std::memory_order_acquire);
    }
};
inline thread_local const Snapshot* current = nullptr;
struct Replay {
    const Snapshot* prior;
    explicit Replay(const Snapshot& saved) noexcept : prior(current) { current=&saved; }
    ~Replay() { current=prior; }
};

// Check inside the corresponding writer lock, not just on dequeue.
inline bool permit(bool detailed, int index=-1) noexcept {
    if(!current)return true;
    if(current->generation==all.load(std::memory_order_acquire) &&
       (!detailed || current->gate==detail.load(std::memory_order_acquire)) &&
       (index<0 || (static_cast<unsigned>(index)<domainCount &&
                    current->files[index]==domains[index].load(std::memory_order_acquire))))return true;
    return reject(index<0 ? (detailed ? detailLane : residentLane) :
                  static_cast<unsigned>(index)<domainCount ? static_cast<unsigned>(index) : appLane+1);
}
// Fan API and coordinator writers share one file lock. Capture this serial
// before the fast gate check and compare it again under that lock. Fan-only
// clearing must not retire the other detail streams or resident evidence.
inline std::atomic<Serial> fanDetail{0};
inline void retireFanDetail() noexcept { fanDetail.fetch_add(1,std::memory_order_release); }
inline void retireDetail() noexcept {
    detail.fetch_add(1,std::memory_order_release);
    retireFanDetail();
}
inline void retireDomain(int index) noexcept {
    if(static_cast<unsigned>(index)<domainCount)domains[index].fetch_add(1,std::memory_order_release);
}
inline bool permitApp() noexcept {
    if(!current || current->appFile==app.load(std::memory_order_acquire))return true;
    return reject(appLane);
}
inline void retireApp() noexcept { app.fetch_add(1,std::memory_order_release); }
inline void retireAll(bool standardAppLog) noexcept {
    retireFanDetail();
    all.fetch_add(1,std::memory_order_release);
    if(standardAppLog)retireApp();
}
}
