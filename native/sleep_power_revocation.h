#pragma once
#include <windows.h>
#include <atomic>
#include <cstdint>
#include <memory>
#include <mutex>
#include <new>
#include <optional>
#include <utility>
#include <vector>
#include "sleep_power_state.h"
#include "sleep_power_observation.h"

namespace ymcc::sleeppower {
// Only cancellation mirrors of the existing Native owner. This class cannot
// change power generation/phase, permit IO, open a gate or revive an old event.
class RevocationMirrors {
public:
    // One-way borrowed-event mirror. The owned duplicate survives every
    // concurrent signal; its destruction cannot cancel the source registration.
    class CancellationLink final {
        HANDLE event_=nullptr;
    public:
        explicit CancellationLink(HANDLE owned) noexcept:event_(owned){}
        CancellationLink(const CancellationLink&)=delete;
        CancellationLink& operator=(const CancellationLink&)=delete;
        ~CancellationLink(){if(event_)CloseHandle(event_);}
        void signal() const noexcept {if(event_)SetEvent(event_);}
    };
private:
    struct Node {
        HANDLE event=nullptr;
        Node* previous=nullptr;
        Node* next=nullptr;
        std::atomic<bool> revoked{false};
        std::mutex linksMutex;
        std::vector<std::weak_ptr<CancellationLink>> links;
        explicit Node(HANDLE value) noexcept:event(value){}
        ~Node(){if(event)CloseHandle(event);}
    };
    struct State {
        std::mutex mutex;
        Node* first=nullptr;
        // Registration race watermark only; never a second power generation.
        std::atomic<std::uint64_t> revision{0};
        std::atomic<std::uint64_t> lastRevocationTick{0};
        std::atomic<bool> closed{false};
    };
    const std::shared_ptr<State> state_;
    static std::shared_ptr<State> createState() noexcept {
        try{return std::make_shared<State>();}catch(...){return {};}
    }
    static void signal(Node& node) noexcept {
        // A prior revoker can be paused before SetEvent. Every completed
        // cancellation must finish its own idempotent event signal.
        node.revoked.store(true,std::memory_order_release);
        if(node.event)SetEvent(node.event);
        // No callback, allocation or source read. Every completed repeated
        // cancel also finishes signaling links admitted before its traversal.
        try{std::lock_guard<std::mutex> lock(node.linksMutex);
            for(const auto& weak:node.links)if(auto link=weak.lock())link->signal();
        }catch(...){/* Source remains sticky-revoked; current() still refuses. */}
    }
public:
    class Registration {
        friend class RevocationMirrors;
        std::shared_ptr<State> state_;
        std::unique_ptr<Node> node_;
        std::uint64_t revision_=0;
        Registration(std::shared_ptr<State> state,std::unique_ptr<Node> node,std::uint64_t revision) noexcept
            :state_(std::move(state)),node_(std::move(node)),revision_(revision){}
    public:
        Registration() noexcept=default;
        Registration(const Registration&)=delete;
        Registration& operator=(const Registration&)=delete;
        Registration(Registration&& other) noexcept
            :state_(std::move(other.state_)),node_(std::move(other.node_)),revision_(other.revision_){}
        Registration& operator=(Registration&& other) noexcept {
            if(this!=&other){reset();state_=std::move(other.state_);node_=std::move(other.node_);revision_=other.revision_;}
            return *this;
        }
        ~Registration(){reset();}
        // Borrowed handle; do not CloseHandle/ResetEvent. Consumers may duplicate
        // SYNCHRONIZE to an owned child and retain this registration through it.
        HANDLE event() const noexcept{return node_?node_->event:nullptr;}
        explicit operator bool() const noexcept{return node_!=nullptr;}
        // Sticky local cancellation. Keep this registration and its event alive
        // until every borrower/owned child has returned its resources. Like
        // move/reset/destruction, callers serialize changes to this object's
        // lifetime; Native registry revocation can run concurrently.
        void cancel() noexcept {if(node_)signal(*node_);}
        std::shared_ptr<CancellationLink> linkEvent(HANDLE borrowed) const noexcept {
            if(!node_||!state_||!borrowed||borrowed==INVALID_HANDLE_VALUE)return {};
            HANDLE duplicate=nullptr;
            if(!DuplicateHandle(GetCurrentProcess(),borrowed,GetCurrentProcess(),&duplicate,
                    EVENT_MODIFY_STATE|SYNCHRONIZE,FALSE,0))return {};
            std::shared_ptr<CancellationLink> link;
            try{link=std::make_shared<CancellationLink>(duplicate);duplicate=nullptr;
                std::lock_guard<std::mutex> lock(node_->linksMutex);
                // Expired links are progress metadata, never retained handles.
                auto& links=node_->links;
                for(auto i=links.begin();i!=links.end();)if(i->expired())i=links.erase(i);else ++i;
                if(cancelled()){link->signal();return link;}
                if(links.size()>=64)return {}; // Explicit bounded borrowers per original registration.
                links.push_back(link);
                // Source cancel sets its sticky bit before taking linksMutex.
                // Publication alone never gets here and cannot signal a link.
                if(cancelled())link->signal();
                return link;
            }catch(...){if(duplicate)CloseHandle(duplicate);return {};}
        }
        // Identity for deduplication within this registry, never an IO permit.
        // Revision zero is valid before the first revocation.
        std::optional<std::uint64_t> activeRevision() const noexcept {
            if(cancelled())return std::nullopt;
            return revision_;
        }
        bool cancelled() const noexcept {
            return !state_||!node_||state_->closed.load(std::memory_order_acquire)||
                node_->revoked.load(std::memory_order_acquire)||
                state_->revision.load(std::memory_order_acquire)!=revision_;
        }
        void reset() noexcept {
            if(!node_)return;
            {
                std::lock_guard<std::mutex> lock(state_->mutex);
                signal(*node_); // Cancels any exported duplicate before close.
                if(node_->previous)node_->previous->next=node_->next;
                else state_->first=node_->next;
                if(node_->next)node_->next->previous=node_->previous;
            }
            node_.reset(); // Only owned close; outside the registry lock.
            state_.reset();
        }
    };
    RevocationMirrors() noexcept:state_(createState()){}
    RevocationMirrors(const RevocationMirrors&)=delete;
    RevocationMirrors& operator=(const RevocationMirrors&)=delete;
    ~RevocationMirrors(){close();}
    Registration observe(Reader read,const SharedPowerV1& captured) noexcept {
        const auto state=state_;
        if(!state||state->closed.load(std::memory_order_acquire))return {};
        const auto revision=state->revision.load(std::memory_order_acquire);
        // Reader/allocations/handle creation never run under a Dispatch or
        // registry lock. The revision closes both ABA and registration gaps.
        if(!powerCurrent(read,captured))return {};
        const HANDLE event=CreateEventW(nullptr,TRUE,FALSE,nullptr);
        if(!event)return {};
        std::unique_ptr<Node> node(new(std::nothrow) Node(event));
        if(!node){CloseHandle(event);return {};}
        {
            std::lock_guard<std::mutex> lock(state->mutex);
            if(state->closed.load(std::memory_order_acquire)||state->revision.load(std::memory_order_acquire)!=revision){signal(*node);return {};}
            node->next=state->first;
            if(state->first)state->first->previous=node.get();
            state->first=node.get();
        }
        Registration result(state,std::move(node),revision);
        if(!powerCurrent(read,captured)||result.cancelled()){result.reset();return {};}
        return result;
    }
    // Explicit read-only observation registration on this same Native mirror.
    // It grants no Ready/hardware capability; observe() above stays unchanged.
    Registration observeRead(Reader read,const SharedPowerV1& captured) noexcept {
        const auto state=state_;
        if(!state||state->closed.load(std::memory_order_acquire))return {};
        const auto revision=state->revision.load(std::memory_order_acquire);
        // Reader/allocations/handle creation never run under a Dispatch or
        // registry lock. The revision closes both ABA and registration gaps.
        if(!powerObservationCurrent(read,captured))return {};
        const HANDLE event=CreateEventW(nullptr,TRUE,FALSE,nullptr);
        if(!event)return {};
        std::unique_ptr<Node> node(new(std::nothrow) Node(event));
        if(!node){CloseHandle(event);return {};}
        {
            std::lock_guard<std::mutex> lock(state->mutex);
            if(state->closed.load(std::memory_order_acquire)||state->revision.load(std::memory_order_acquire)!=revision){signal(*node);return {};}
            node->next=state->first;
            if(state->first)state->first->previous=node.get();
            state->first=node.get();
        }
        Registration result(state,std::move(node),revision);
        if(!powerObservationCurrent(read,captured)||result.cancelled()){result.reset();return {};}
        return result;
    }
    // Takes ownership even on rejection. The trusted source creates this exact
    // manual-reset event; Registry remains its only cancellation authority.
    Registration observeReadWithEvent(Reader read,const SharedPowerV1& captured,HANDLE ownedEvent) noexcept {
        struct Owned {HANDLE value;~Owned(){if(value&&value!=INVALID_HANDLE_VALUE)CloseHandle(value);}} incoming{ownedEvent};
        if(!ownedEvent||ownedEvent==INVALID_HANDLE_VALUE||WaitForSingleObject(ownedEvent,0)!=WAIT_TIMEOUT)return {};
        const auto state=state_;
        if(!state||state->closed.load(std::memory_order_acquire))return {};
        const auto revision=state->revision.load(std::memory_order_acquire);
        // Reader/allocations/handle creation never run under a Dispatch or
        // registry lock. The revision closes both ABA and registration gaps.
        if(!powerObservationCurrent(read,captured))return {};
        const HANDLE event=incoming.value;incoming.value=nullptr;
        if(!event)return {};
        std::unique_ptr<Node> node(new(std::nothrow) Node(event));
        if(!node){CloseHandle(event);return {};}
        {
            std::lock_guard<std::mutex> lock(state->mutex);
            if(state->closed.load(std::memory_order_acquire)||state->revision.load(std::memory_order_acquire)!=revision){signal(*node);return {};}
            node->next=state->first;
            if(state->first)state->first->previous=node.get();
            state->first=node.get();
        }
        Registration result(state,std::move(node),revision);
        if(!powerObservationCurrent(read,captured)||result.cancelled()){result.reset();return {};}
        return result;
    }
    // Delivery identity only. Never a substitute for checking live admission.
    std::uint64_t revocationRevision() const noexcept {
        return state_ ? state_->revision.load(std::memory_order_acquire) : 0;
    }
    // Reject delayed work that was submitted before an existing revocation.
    std::uint64_t lastRevocationTick() const noexcept {
        return state_ ? state_->lastRevocationTick.load(std::memory_order_acquire) : 0;
    }
    void revoke() noexcept {
        const auto state=state_;
        if(!state)return;
        const auto now=GetTickCount64();
        auto previous=state->lastRevocationTick.load(std::memory_order_relaxed);
        while(previous<now&&!state->lastRevocationTick.compare_exchange_weak(
            previous,now,std::memory_order_release,std::memory_order_relaxed)) {}
        std::lock_guard<std::mutex> lock(state->mutex);
        // Publish and traverse under the same lock used to link registrations.
        // A new revision must not be linked into its own cancellation pass.
        state->revision.fetch_add(1,std::memory_order_acq_rel);
        // Nodes and events stay owned through this short traversal. No Reader,
        // owner callback, allocation, device/Steam action or other lock here.
        for(auto* node=state->first;node;node=node->next)signal(*node);
    }
    void close() noexcept {
        const auto state=state_;
        if(!state)return;
        state->closed.store(true,std::memory_order_release);
        revoke();
    }
};
}
