#define NOMINMAX
#include "steam_listener_executor.h"
#include <algorithm>
#include <array>
#include <atomic>
#include <cstdlib>
#include <iostream>
#include <memory>
#include <new>
#include <stdexcept>

// Count C++ allocations only on the posting thread, never inside the pool.
thread_local bool countAllocations=false;
thread_local unsigned allocations=0;
void* operator new(std::size_t size){
    if(auto* p=std::malloc(size?size:1)){if(countAllocations)++allocations;return p;}
    throw std::bad_alloc();
}
void operator delete(void* p) noexcept {std::free(p);}
void operator delete(void* p,std::size_t) noexcept {std::free(p);}

namespace {
using ymcc::steamsession::ListenerExecutor;
struct Event {
    HANDLE value=CreateEventW(nullptr,TRUE,FALSE,nullptr);
    Event(){if(!value)throw std::runtime_error("CreateEvent");}
    ~Event(){CloseHandle(value);}
    void set() const {if(!SetEvent(value))std::abort();}
    void wait() const {if(WaitForSingleObject(value,5000)!=WAIT_OBJECT_0)throw std::runtime_error("wait timeout");}
};
unsigned checks=0;
void require(bool ok,const char* message){if(!ok)throw std::runtime_error(message);++checks;}

__declspec(noinline) bool attempt(ListenerExecutor& queue,bool lazy,const std::shared_ptr<int>& state){
    const std::array<std::uint64_t,6> coordinates{1,2,3,4,5,6};
    auto read=[state,coordinates]{*state+=static_cast<int>(coordinates[0]);};
    const auto done=[]{};
    return lazy?queue.postCallable(std::move(read),done):queue.post(std::move(read),done);
}
void lifecycle(bool lazy){
    Event readStarted,releaseRead,published,secondDone;
    std::atomic<unsigned> readCount=0,doneCount=0;
    auto state=std::make_shared<int>(0);
    ListenerExecutor queue;
    require(!attempt(queue,lazy,state),"not accepting before resume");
    require(queue.resume(),"initial resume");
    const auto read=[&]{++readCount;readStarted.set();releaseRead.wait();};
    const auto done=[&]{++doneCount;published.set();};
    require(lazy?queue.postCallable(read,done):queue.post(read,done),"admitted first task");
    readStarted.wait();
    require(!attempt(queue,lazy,state),"busy rejects duplicate");
    queue.suspend();
    require(!attempt(queue,lazy,state),"suspended rejects duplicate");
    require(queue.resume(),"resume while previous generation is in flight");
    require(!attempt(queue,lazy,state),"resume cannot create a second acquisition");
    releaseRead.set();
    const auto nextRead=[&]{++readCount;};const auto nextDone=[&]{++doneCount;secondDone.set();};
    const auto started=GetTickCount64();
    while(!(lazy?queue.postCallable(nextRead,nextDone):queue.post(nextRead,nextDone))){
        if(GetTickCount64()-started>5000)throw std::runtime_error("no reacquisition");
        Sleep(1);
    }
    secondDone.wait();
    queue.finishForExit();
    require(readCount==2&&doneCount==1&&*state==0,"one current completion only");
    require(WaitForSingleObject(published.value,0)==WAIT_TIMEOUT,"retired generation did not publish");
    require(!queue.resume()&&!attempt(queue,lazy,state),"permanent retirement");
}
void admittedAllocation(bool lazy){
    Event done;auto state=std::make_shared<int>(0);
    ListenerExecutor queue;
    require(queue.resume(),"enable idle comparison slot");
    auto read=[state,coordinates=std::array<std::uint64_t,6>{1,2,3,4,5,6}]{
        *state+=static_cast<int>(coordinates[0]);
    };
    const auto complete=[&]{done.set();};
    allocations=0;countAllocations=true;
    const auto posted=lazy?queue.postCallable(std::move(read),complete):queue.post(std::move(read),complete);
    countAllocations=false;
    require(posted&&allocations==1,"one allocation when large closure is admitted");
    done.wait();queue.finishForExit();
    require(*state==1,"idle task and completion ran exactly once");
}
struct Measurement {double cycles;unsigned allocationCount;};
Measurement rejected(ListenerExecutor& queue,bool lazy,const std::shared_ptr<int>& state){
    constexpr unsigned count=100000;
    ULONG64 begin=0,end=0;
    allocations=0;countAllocations=true;
    if(!QueryThreadCycleTime(GetCurrentThread(),&begin))std::abort();
    for(unsigned i=0;i<count;++i)if(attempt(queue,lazy,state))std::abort();
    if(!QueryThreadCycleTime(GetCurrentThread(),&end))std::abort();
    countAllocations=false;
    return {double(end-begin)/count,allocations};
}
}
int main() try {
    lifecycle(false);lifecycle(true);
    admittedAllocation(false);admittedAllocation(true);
    Event started,release,completed;auto state=std::make_shared<int>(0);
    ListenerExecutor queue;
    require(queue.resume()&&queue.postCallable([&]{started.set();release.wait();},[&]{completed.set();}),"occupied comparison slot");
    started.wait();
    std::array<double,9> ratios{};unsigned wins=0;
    for(auto& ratio:ratios){
        const auto a=rejected(queue,false,state), b=rejected(queue,true,state), c=rejected(queue,false,state);
        require(a.allocationCount==100000&&b.allocationCount==0&&c.allocationCount==100000,"one eliminated allocation per busy rejection");
        ratio=b.cycles/((a.cycles+c.cycles)/2);wins+=ratio<1;
    }
    release.set();completed.wait();queue.finishForExit();
    require(*state==0,"rejected callbacks never ran");
    std::sort(ratios.begin(),ratios.end());
    std::cout<<"PASS checks="<<checks<<" rejectedAllocationsBefore=1 rejectedAllocationsAfter=0 pairs="<<ratios.size()
             <<" wins="<<wins<<" medianCycleRatio="<<ratios[4]<<'\n';
    return 0;
}catch(const std::exception& error){std::cerr<<error.what()<<'\n';return 1;}
