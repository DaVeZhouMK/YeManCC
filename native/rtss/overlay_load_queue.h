#pragma once
#include "protocol.h"
#include <limits>
namespace ymcc::rtss {
// Only the window thread owns this queue. Wire IDs belong to clients. Tickets
// identify individual queued actions and do not reset on plugin Stop/Start.
class OverlayLoadQueue final {
    enum class Phase { Idle, Queued, Executing, Posted, Persisting, Terminal };
    Phase phase_=Phase::Idle;
    Packet packet_{};
    std::uint32_t serial_=0;
    Reply terminal_=Reply::UnknownRequest;
    bool dispatched_=false, written_=false;
    bool at(std::uint32_t ticket,Phase phase) const noexcept{return ticket&&ticket==serial_&&phase_==phase;}
public:
    bool active() const noexcept{return phase_!=Phase::Idle&&phase_!=Phase::Terminal;}
    bool matches(std::uint32_t id) const noexcept{return id&&phase_!=Phase::Idle&&packet_.requestId==id;}
    bool sameLayout(const Packet& p) const noexcept{return matches(p.requestId)&&allowedLayout(p.layout)&&!std::strcmp(p.layout,packet_.layout);}
    std::uint32_t enqueue(const Packet& p) noexcept {
        if(active()||matches(p.requestId)||!p.requestId||!allowedLayout(p.layout)||serial_==(std::numeric_limits<std::uint32_t>::max)())return 0;
        packet_=p;terminal_=Reply::UnknownRequest;dispatched_=written_=false;phase_=Phase::Queued;return ++serial_;
    }
    Reply status(std::uint32_t id) const noexcept{return !matches(id)?Reply::UnknownRequest:active()?Reply::Accepted:terminal_;}
    std::uint32_t facts(const Packet& p) const noexcept {
        if(!sameLayout(p))return static_cast<std::uint32_t>(Reply::UnknownRequest);
        return kLoadFactsMarker|(dispatched_?kLoadExportReturned:0u)|(written_?kLoadConfigWritten:0u)|(!active()?kLoadTerminal:0u);
    }
    bool start(std::uint32_t ticket,Packet& copy) noexcept {
        if(!at(ticket,Phase::Queued))return false;
        copy=packet_;phase_=Phase::Executing;return true;
    }
    bool executing(std::uint32_t ticket) const noexcept{return at(ticket,Phase::Executing);}
    bool dispatched(std::uint32_t ticket) noexcept {
        if(!executing(ticket))return false;
        dispatched_=true;phase_=Phase::Posted;return true;
    }
    bool beginPersist(std::uint32_t ticket,Packet& copy) noexcept {
        if(!at(ticket,Phase::Posted))return false;
        copy=packet_;phase_=Phase::Persisting;return true;
    }
    void persisted(std::uint32_t ticket,bool ok) noexcept {
        if(!at(ticket,Phase::Persisting))return;
        written_=ok;terminal_=ok?Reply::Complete:Reply::PersistFailed;phase_=Phase::Terminal;
    }
    void fail(std::uint32_t ticket,Reply reply) noexcept {
        if(!ticket||ticket!=serial_||!active())return;
        terminal_=reply;phase_=Phase::Terminal;
    }
    void reset() noexcept{phase_=Phase::Idle;packet_=Packet{};terminal_=Reply::UnknownRequest;dispatched_=written_=false;}
};
}
