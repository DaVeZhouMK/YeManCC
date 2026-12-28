#pragma once
#include <cstdint>

// One automatic repair chain survives suspend confirmations, new power
// generations and canceled/failed requests. Only a confirmed user wake grants
// a new budget. No OS calls, timers or background work live in this policy.
namespace ymcc::sleeprepair {
// UI coordinator-owned only. Never pass the budget itself to a battery
// callback. A worker can only return the immutable ticket for revalidation.
enum class TerminalCause : unsigned char { None, EntryRejected, DrainReached };
struct TerminalTicket {
    std::uint64_t wakeEpoch=0,serial=0,intent=0,generation=0,publication=0;
    bool operator==(const TerminalTicket&) const = default;
};
class Budget {
    std::uint64_t wakeEpoch_=1;
    TerminalCause terminal_=TerminalCause::None;
    const unsigned int limit_;
    unsigned int requests_ = 0;
    std::uint64_t requestSerial_ = 0;
    std::uint64_t lastOriginalWake_ = 0;
    bool recordWake(std::uint64_t fileTime) noexcept {
        if (fileTime <= lastOriginalWake_) return false;
        lastOriginalWake_ = fileTime;
        return true;
    }
public:
    explicit constexpr Budget(unsigned int limit) noexcept : limit_(limit) {}
    bool available() const noexcept { return requests_ < limit_ && terminal_==TerminalCause::None; }
    bool consume() noexcept {
        if (!available()) return false;
        ++requests_;
        ++requestSerial_;
        return true;
    }
    TerminalTicket ticket(std::uint64_t intent,std::uint64_t generation,std::uint64_t publication) const noexcept {
        return {wakeEpoch_,requestSerial_,intent,generation,publication};
    }
    TerminalCause terminalCause() const noexcept {return terminal_;}
    // Only an actual, attributed failed ordinary API call can replace the
    // final ordinary retry. This never reserves a fourth charge. A display
    // request may have charged the first slot; it is not evidence of failure.
    bool failureSlot(const TerminalTicket& t,bool enabled,bool rawRejection) const noexcept {
        return enabled&&rawRejection&&available()&&requests_&&limit_-requests_==1&&
               t.intent&&t.generation&&t.publication&&t.wakeEpoch&&t.wakeEpoch==wakeEpoch_&&
               t.serial==requestSerial_;
    }
    // Charge before the final call, even if the caller subsequently vetoes or
    // Windows rejects it. This arbitrates two independent S4 causes; it does
    // not establish intent, authority, sleep state, or platform capability.
    bool consumeTerminal(TerminalCause cause,const TerminalTicket& original,
                         const TerminalTicket& current) noexcept {
        if((cause!=TerminalCause::EntryRejected&&cause!=TerminalCause::DrainReached)||
           !original.intent||!original.generation||!original.publication||!wakeEpoch_||
           original!=current||original.wakeEpoch!=wakeEpoch_||original.serial!=requestSerial_||
           (cause==TerminalCause::EntryRejected&&!requests_)||!consume())return false;
        terminal_=cause;
        return true;
    }
    void confirmedUserWake() noexcept {
        requests_=0;
        terminal_=TerminalCause::None;
        if(wakeEpoch_)++wakeEpoch_;
    }
    void confirmedOriginalUserWake(std::uint64_t fileTime) noexcept {
        if (recordWake(fileTime)) confirmedUserWake();
    }
    void confirmedRetryWake(std::uint64_t fileTime, std::uint64_t serial) noexcept {
        // Retire the receipt even when a newer charge forbids a reset.
        // Otherwise ordinary classification can refund it on redelivery.
        if (recordWake(fileTime) && serial && serial == requestSerial_) confirmedUserWake();
    }
    unsigned int requests() const noexcept { return requests_; }
    // Unlike the remaining allowance, this identity survives a user wake.
    std::uint64_t requestSerial() const noexcept { return requestSerial_; }
    unsigned int limit() const noexcept { return limit_; }
};

// The UI coordinator supplies current() at every blocking boundary, including
// after the intent journal. No callbacks are made between the charge and send.
// A nested request or user wake during any probe invalidates the original ticket.
enum class TerminalResult : unsigned char {
    NotEligible, Canceled, PrivilegeDenied, NoFullFile, JournalFailed,
    ChargedUnknown, Rejected, AcceptedPending
};
inline constexpr const char* terminalStatus(TerminalResult result) noexcept {
    switch(result){
    case TerminalResult::Canceled:return "canceled";
    case TerminalResult::PrivilegeDenied:return "privilege-denied";
    case TerminalResult::NoFullFile:return "full-s4-not-verified";
    case TerminalResult::JournalFailed:return "journal-unconfirmed";
    case TerminalResult::ChargedUnknown:return "unknown-after-charge";
    case TerminalResult::Rejected:return "rejected";
    case TerminalResult::AcceptedPending:return "accepted-pending-confirmation";
    default:return "not-eligible";
    }
}
// Match the original 100ns dispatch before history converts timestamps to ms.
// Never apply a late result to a neighbouring row or overwrite a prior verdict.
template<class Rows>
bool bindTerminalReceipt(Rows& rows,std::uint64_t request,TerminalResult result) {
    if(!request||result==TerminalResult::NotEligible)return false;
    typename Rows::value_type* match=nullptr;
    for(auto& o:rows){
        if(!o.contains("request")||!o.at("request").is_number_unsigned()||
           o.at("request")!=request)continue;
        if(match||o.contains("terminalStatus")||o.at("status")!="rejected")return false;
        match=&o;
    }
    if(!match)return false;
    (*match)["terminalStatus"]=terminalStatus(result);
    return true;
}
struct TerminalEvidence {
    TerminalTicket ticket{};
    TerminalCause cause=TerminalCause::None;
    bool enabled=false, currentIntent=false, quiet=false, noPendingTransition=false;
    bool attributedRejection=false, confirmedSleep=false;
    bool batteryThreshold=false, verifiedMaintenance=false;
    bool eligible(const Budget& budget) const noexcept {
        if(!enabled||!currentIntent||!quiet||!noPendingTransition||
           !ticket.intent||!ticket.generation||!ticket.publication||!ticket.wakeEpoch||
           !budget.available()||ticket!=budget.ticket(ticket.intent,ticket.generation,ticket.publication))return false;
        if(cause==TerminalCause::EntryRejected)
            return !confirmedSleep&&!batteryThreshold&&!verifiedMaintenance&&
                   budget.failureSlot(ticket,enabled,attributedRejection);
        return cause==TerminalCause::DrainReached&&!attributedRejection&&confirmedSleep&&
               batteryThreshold&&verifiedMaintenance;
    }
};
template<class Current,class Privilege,class FullFile,class Journal,class Send>
TerminalResult tryTerminal(Budget& budget,const TerminalEvidence original,Current&& current,
                           Privilege&& privilege,FullFile&& fullFile,Journal&& journal,Send&& send) noexcept {
    bool charged=false;
    try {
        if(!original.eligible(budget))return TerminalResult::NotEligible;
        const auto valid=[&]{
            const auto now=current();
            return now.ticket==original.ticket&&now.cause==original.cause&&now.eligible(budget);
        };
        if(!valid())return TerminalResult::Canceled;
        if(!fullFile())return TerminalResult::NoFullFile;
        if(!valid())return TerminalResult::Canceled;
        if(!privilege())return TerminalResult::PrivilegeDenied;
        if(!valid())return TerminalResult::Canceled;
        if(!journal(original))return TerminalResult::JournalFailed;
        if(!valid())return TerminalResult::Canceled;
        if(!fullFile())return TerminalResult::NoFullFile;
        const auto final=current();
        if(final.cause!=original.cause||!final.eligible(budget)||
           !budget.consumeTerminal(original.cause,original.ticket,final.ticket))return TerminalResult::Canceled;
        charged=true;
        return send()?TerminalResult::AcceptedPending:TerminalResult::Rejected;
    } catch(...) {
        return charged?TerminalResult::ChargedUnknown:TerminalResult::Canceled;
    }
}
}
