#pragma once
#include "monitor_frame_time.h"
#include <array>
#include "monitor_freshness.h"
#include <optional>
#include <memory>
#include <string_view>
namespace ymcc::monitorframe {
// Display-only grace. Hardware health/control proofs remain immediate. Both
// carriers consume this state through the existing coherent unified snapshot.
class Output {
    std::uint64_t pid_=0,birth_=0,boundAt_=0,hardwareAt_=0;
    std::array<std::uint64_t,3> losslessOutput_{};
    std::uint64_t losslessRetiredPollAt_=0;
    std::uint64_t unavailablePollAt_=0;
    json hardware_=json::object();
    // Reuse the hardware packet and its history nodes across publications.
    std::uint64_t hardwareRevision_=0,packetHardwareRevision_=0,packetLastNow_=0;
    json packetScratch_=json(nullptr);
    std::optional<json::object_t::node_type> frameTimesNode_;
    std::array<std::optional<json::object_t::node_type>,5> frameMetaNodes_;
    struct PacketTextAdapter final : nlohmann::detail::output_adapter_protocol<char>{
        std::string* target=nullptr;
        void write_character(char c) override {target->push_back(c);}
        void write_characters(const char* value,std::size_t length) override {target->append(value,length);}
    };
    std::unique_ptr<std::string> packetTextScratch_;
    std::shared_ptr<PacketTextAdapter> packetTextAdapter_;
    std::unique_ptr<nlohmann::detail::serializer<json>> packetSerializer_;
    bool packetHadHistory_=false,historySamplesCurrent_=false;
    History hardwareHistory_;
    void touchHardware() noexcept { if (++hardwareRevision_==0) hardwareRevision_=1; }
    // Refresh the same ordered base object instead of rebuilding every JSON
    // node on an ordinary hardware receipt. Reuse unchanged strings and
    // copy other values to preserve exact
    // numeric types, signed zero and any future compound field.
    void copyHardwareToPacket() {
        if (!packetScratch_.is_object() || !hardware_.is_object()) {
            packetScratch_=hardware_;return;
        }
        const auto& source=hardware_.get_ref<const json::object_t&>();
        auto& target=packetScratch_.get_ref<json::object_t&>();
        const auto less=target.key_comp();
        auto position=target.begin();
        for (const auto& [key,value]:source) {
            while (position!=target.end() && less(position->first,key)) position=target.erase(position);
            if (position==target.end() || less(key,position->first)) target.emplace_hint(position,key,value);
            else {
                if (!value.is_string() || position->second!=value) position->second=value;
                ++position;
            }
        }
        target.erase(position,target.end());
    }
    void clearPacketHistory() {
        if (!packetHadHistory_ || !packetScratch_.is_object()) { packetHadHistory_=false; return; }
        if(packetScratch_.is_object()){
            auto& object=packetScratch_.get_ref<json::object_t&>();
            const char* const keys[]={"frametime","frameTimeSource","frameTimeTs","frameTimeValidUntil","frameTimePollPeriodMs"};
            for(std::size_t i=0;i<5;++i){const auto it=object.find(keys[i]);if(it!=object.end())frameMetaNodes_[i]=object.extract(it);}
            const auto it=object.find("frameTimes");
            if(it!=object.end())frameTimesNode_=object.extract(it);
        }
        packetHadHistory_=false;
    }
    // A backwards producer timestamp is a new HWiNFO producer generation. Do
    // not retain a curve or validity proof from the newer timeline; the next
    // accepted receipt establishes a fresh timeline without adding a reader.
    static constexpr std::uint64_t hardwareRollbackGraceMs = 1000;
    void clearLowProof() {
        hardwareLow_=-1;hardwareLowAt_=hardwareLowEnd_=hardwareLowPeriod_=0;
        if (!hardware_.empty()) {
            *hardware_.find("fps1")=-1;*hardware_.find("fps1ObservedAt")=0ULL;
            *hardware_.find("fps1ValidUntil")=0ULL;*hardware_.find("fps1PollPeriodMs")=0ULL;
        }
    }
    void clearCurve() {
        hardwareFrameLifetime_=missingGraceMs;hardwareFramePeriod_=0;hardwareHistory_.reset();
        historySamplesCurrent_=false;
    }
    void clearFrameProof() {
        clearLowProof();
        clearCurve();
        if(!hardware_.empty()){
            *hardware_.find("fpsObservedAt")=0ULL;*hardware_.find("fpsValidUntil")=0ULL;*hardware_.find("fpsPollPeriodMs")=0ULL;
        }
        touchHardware();
    }
    void resetHardwareProofForRollback() {
        hardwareAt_=losslessRetiredPollAt_=0;clearFrameProof();
        if(!hardware_.empty()){
            *hardware_.find("hardwareObservedAt")=0ULL;*hardware_.find("hardwareValidUntil")=0ULL;*hardware_.find("hardwarePollPeriodMs")=0ULL;
            *hardware_.find("gpu")=nullptr;*hardware_.find("packagePower")=-1;
        }
    }
    std::uint64_t hardwareFrameLifetime_=missingGraceMs,hardwareFramePeriod_=0;
    double hardwareLow_=-1;
    const char* hardwareLowSource_="hwinfo-presented-1percent-low";
    std::uint64_t hardwareLowAt_=0,hardwareLowEnd_=0,hardwareLowPeriod_=0;
    bool hardwareFpsFresh(std::uint64_t now)const{
        const auto fps=hardware_.value("fps",-1.0);
        const auto observed=hardware_.value("fpsObservedAt",0ULL),end=hardware_.value("fpsValidUntil",0ULL);
        return observed&&now>=observed&&now<end&&std::isfinite(fps)&&fps>=1;
    }
    void prepareHardware(const std::string& game,std::uint64_t now){
        if(hardware_.empty()){
            hardware_={{"ts",now},{"fps",-1},{"fps1",-1},
                {"fps1Source","hwinfo-presented-1percent-low"},{"fps1ObservedAt",0ULL},
                {"fps1ValidUntil",0ULL},{"fps1PollPeriodMs",0ULL},
                {"gpu",nullptr},{"packagePower",-1},{"game",game},{"pid",pid_},
                {"processCreated",std::to_string(birth_)},{"fpsSource","hwinfo-presented"},
                {"fpsObservedAt",0ULL},{"fpsValidUntil",0ULL},{"fpsPollPeriodMs",0ULL},
                {"hardwareObservedAt",0ULL},{"hardwareValidUntil",0ULL},{"hardwarePollPeriodMs",0ULL}};
        }else hardware_.find("game")->get_ref<json::string_t&>()=game;
    }
public:
    // A rejected reading must not switch sources or invalidate a newer game frame.
    bool acceptsHardwarePoll(std::uint64_t poll, std::uint64_t now) const {
        if(!monitorProducerTimeRepresentable(poll))return false;
        const auto observed=poll*1000ULL;
        if(observed<=boundAt_ || observed>now || observed==unavailablePollAt_)return false;
        return (observed>=hardwareAt_ && observed>unavailablePollAt_) || now-observed<=hardwareRollbackGraceMs;
    }
    // Control is published before bind(). Only compare clocks for the same game instance.
    bool acceptsControlPoll(std::uint64_t pid,std::uint64_t birth,std::uint64_t poll,std::uint64_t now) const {
        return pid!=pid_ || birth!=birth_ || (!hardwareAt_ && !unavailablePollAt_) || acceptsHardwarePoll(poll,now);
    }
    // These metrics come from the same ordinary hardware receipt, independently
    // of Presented FPS, with their own producer observation and deadline.
    bool hardwareMetrics(std::uint64_t poll,double gpu,double power,const std::string& game,std::uint64_t now,std::uint64_t periodMs=0){
        if(!pid_ || !birth_)return false;
        if(!poll){prepareHardware(game,now);invalidateHardwareMetrics();return false;}
        if(!acceptsHardwarePoll(poll,now))return false;
        const auto observed=poll*1000ULL;
        // A metrics-only poll also advances the producer clock. Resolve rollback
        // once, before taking any FPS, Low or curve samples from this receipt.
        if(observed<hardwareAt_)resetHardwareProofForRollback();
        prepareHardware(game,now);
        auto& gpuValue=*hardware_.find("gpu");
        if(std::isfinite(gpu)&&gpu>=0&&gpu<=100)gpuValue=static_cast<int>(std::round(gpu));else gpuValue=nullptr;
        auto& powerValue=*hardware_.find("packagePower");
        if(std::isfinite(power)&&power>=0&&power<2000)powerValue=std::round(power*10)/10;else powerValue=-1;
        // Repeated reads/corrections of one poll retain its original deadline.
        if(observed!=hardwareAt_){
            hardwareAt_=observed;
            *hardware_.find("hardwareObservedAt")=observed;
            *hardware_.find("hardwareValidUntil")=observed+monitorFreshnessThresholdMs(periodMs);
            *hardware_.find("hardwarePollPeriodMs")=boundedHardwarePeriodMs(periodMs);
        }
        touchHardware();
        return true;
    }
    void invalidateHardwareMetrics(){
        if(hardware_.empty())return;
        *hardware_.find("gpu")=nullptr;*hardware_.find("packagePower")=-1;
        touchHardware();
    }
    // A newer poll for another app is a missing game sample, not a correction.
    // bind() already retires changed games. Never renew the previous deadline.
    void frameTargetUnconfirmed(std::uint64_t poll=0, bool paired=true) {
        const auto observed=hardware_.value("fpsObservedAt", std::uint64_t{0});
        if (observed && poll*1000ULL<=observed) clearFrameProof();
        else if (observed && !paired) {
            // A single diverted sensor can bridge the average only.
            clearLowProof();
            clearCurve();
            touchHardware();
        }
    }
    void frameSourcesUnconfirmed(bool presented, bool displayed) {
        if (!hardware_.value("fpsObservedAt", std::uint64_t{0})) return;
        const std::string_view fpsSource = hardware_.find("fpsSource")->get_ref<const json::string_t&>();
        if ((presented && fpsSource == "hwinfo-presented") || (displayed && fpsSource == "hwinfo-displayed")) {
            clearFrameProof();
            return;
        }
        // Frame time is always Presented, even when Displayed wins both FPS values.
        if (presented) clearCurve();
        const std::string_view lowSource = hardwareLowSource_;
        if (hardwareLowAt_ && ((presented && lowSource == "hwinfo-presented-1percent-low") ||
                              (displayed && lowSource == "hwinfo-displayed-1percent-low"))) {
            clearLowProof();
            touchHardware();
        }
    }
    // A failed or stale producer read ends the FPS, LOW and curve proofs.
    // Preserve the game binding and wait for a new producer observation.
    void hardwareUnavailable() {
        if (!hardwareAt_) return;
        unavailablePollAt_ = hardwareAt_;
        const auto retiredOutputPoll = losslessRetiredPollAt_;
        resetHardwareProofForRollback();
        losslessRetiredPollAt_ = retiredOutputPoll;
    }
    void reset(){
        hardwareLow_=-1;hardwareLowAt_=hardwareLowEnd_=hardwareLowPeriod_=0;
        hardwareLowSource_="hwinfo-presented-1percent-low";
        hardwareFrameLifetime_=missingGraceMs;hardwareFramePeriod_=0;
        pid_=birth_=boundAt_=hardwareAt_=0;hardware_=json::object();
        losslessOutput_={};losslessRetiredPollAt_=unavailablePollAt_=0;
        hardwareRevision_=packetHardwareRevision_=packetLastNow_=0;
        packetScratch_=json(nullptr);frameTimesNode_.reset();for(auto& node:frameMetaNodes_)node.reset();packetSerializer_.reset();packetTextAdapter_.reset();packetTextScratch_.reset();packetHadHistory_=false;
        hardwareHistory_.reset();historySamplesCurrent_=false;
    }
    bool setLosslessOutput(std::array<std::uint64_t,3> output,std::uint64_t poll,std::uint64_t now){
        // Do not carry a game's Low/curve into the compositor or vice versa.
        if(losslessOutput_!=output){
            if(losslessOutput_[0]&&!hardware_.empty())
                losslessRetiredPollAt_=(std::max)(losslessRetiredPollAt_,std::uint64_t(hardware_.value("fpsObservedAt",0ULL)));
            // A new HWND cannot reuse the retired poll. Keep a valid direct game instead.
            if(output[0] && (!acceptsHardwarePoll(poll,now) || poll*1000ULL==losslessRetiredPollAt_))output={};
            if(losslessOutput_!=output){losslessOutput_=output;clearFrameProof();}
        }
        return losslessOutput_[0]!=0;
    }
    void bind(std::uint64_t pid,std::uint64_t birth,std::uint64_t selectedAt=0){
        // The first transition to no game already retired every proof.
        if(pid!=pid_ || birth!=birth_){
            reset();pid_=pid;birth_=birth;boundAt_=selectedAt;
            // A cached observation from the previous target cannot acquire a
            // new process identity. FILETIME also bounds PID-reuse admission.
            constexpr std::uint64_t unixEpochFileTime=116444736000000000ULL;
            if(birth>unixEpochFileTime)boundAt_=(std::max)(boundAt_,(birth-unixEpochFileTime)/10000ULL);
        }
    }
    void hardware(std::uint64_t poll,double fps,double fps1,double gpu,double power,const std::string& game,std::uint64_t now,double ms,std::uint64_t periodMs=0,bool displayed=false,bool displayedLow=false){
        if(!poll || !std::isfinite(fps) || fps<0 || fps>1000000)return;
        if(!hardwareMetrics(poll,gpu,power,game,now,periodMs))return;
        const auto observed=hardwareAt_;
        // After the compositor proof breaks, its last poll is no longer
        // evidence for this output (even if the same HWND reappears). Ordinary
        // game FPS and independently observed HW metrics keep their own rules.
        if(losslessOutput_[0]&&observed<=losslessRetiredPollAt_)return;
        // A transient zero/sub-one PresentMon value is unavailable for the HUD.
        // Keep the preceding genuine HW proof only to its original deadline.
        // Metrics retain their independent current receipt. No FPS/LOW/frame
        // proof is refreshed, so sustained loss still expires normally.
        if(fps<1)return;
        // Metrics may recover before a frame arrives. Only a new accepted
        // frame can retire the previous FPS observation's outage fence.
        unavailablePollAt_=0;
        const bool lowValid=std::isfinite(fps1)&&fps1>=0&&fps1<=1000000;
        // Producer timestamps have 1-second resolution; native checks hardware
        // once per second. These are transport/clock bounds, not fabricated
        // observations. Rereading one poll never extends this deadline.
        periodMs=boundedHardwarePeriodMs(periodMs);
        const auto lifetime=hardwareLifetimeMs(periodMs);
        // One observed LOW has one deadline. Invalid observations do not renew
        // it; newer genuine values replace it, including a genuine zero.
        if(lowValid && observed>=hardwareLowAt_){
            if(observed!=hardwareLowAt_){hardwareLowAt_=observed;hardwareLowEnd_=observed+lifetime;hardwareLowPeriod_=periodMs;}
            hardwareLow_=std::round(fps1*10)/10;
            hardwareLowSource_=displayedLow?"hwinfo-displayed-1percent-low":"hwinfo-presented-1percent-low";
        }
        const auto update=[this](const char* key,auto value){*hardware_.find(key)=value;};
        update("ts",now);update("fps",std::round(fps*10)/10);update("fps1",hardwareLow_);
        // Source labels are retained strings; same-source polls need not rebuild them.
        hardware_.find("fpsSource")->get_ref<json::string_t&>()=losslessOutput_[0]
            ? (displayed?"hwinfo-lossless-displayed":"hwinfo-lossless-presented")
            : (displayed?"hwinfo-displayed":"hwinfo-presented");
        hardware_.find("fps1Source")->get_ref<json::string_t&>()=hardwareLowSource_;
        update("fps1ObservedAt",hardwareLowAt_);update("fps1ValidUntil",hardwareLowEnd_);
        update("fps1PollPeriodMs",hardwareLowPeriod_);
        // Corrections to a poll may change the displayed value, not its proof.
        if(observed!=hardware_.value("fpsObservedAt",0ULL)){
            update("fpsObservedAt",observed);update("fpsValidUntil",observed+lifetime);
            update("fpsPollPeriodMs",periodMs);
        }
        const bool newProof=hardwareHistory_.timestamp()!=observed;
        const bool changedSample=newProof||hardwareHistory_.last()!=ms;
        if(hardwareHistory_.observeAt(pid_,birth_,observed,ms,lifetime)){
            if(newProof){hardwareFrameLifetime_=lifetime;hardwareFramePeriod_=periodMs;}
            if(changedSample)historySamplesCurrent_=false;
        }
    }
    const json& packetView(std::uint64_t now){
        clearPacketHistory();
        if(packetLastNow_ && now<packetLastNow_){
            copyHardwareToPacket();packetHardwareRevision_=hardwareRevision_;
        }
        packetLastNow_=now;
        if(!pid_ || !birth_ || !hardwareFpsFresh(now)){
            packetScratch_=nullptr;return packetScratch_;
        }
        // A clock rollback may withdraw the scratch without changing hardware.
        // Restore it when the original proof is usable again; keep its deadline.
        if(packetHardwareRevision_!=hardwareRevision_ || packetScratch_.is_null()){
            copyHardwareToPacket();packetHardwareRevision_=hardwareRevision_;
        }
        const auto metricAt=packetScratch_.value("hardwareObservedAt",0ULL),metricEnd=packetScratch_.value("hardwareValidUntil",0ULL);
        if(!metricAt || now<metricAt || now>=metricEnd){packetScratch_["gpu"]=nullptr;packetScratch_["packagePower"]=-1;}
        const auto lowAt=packetScratch_.value("fps1ObservedAt",0ULL),lowEnd=packetScratch_.value("fps1ValidUntil",0ULL);
        if(!lowAt || now<lowAt || now>=lowEnd)packetScratch_["fps1"]=-1;
        if(hardwareHistory_.retain(pid_,birth_,now,hardwareFrameLifetime_)){
            const auto* history=&hardwareHistory_;
            json::array_t* samples=nullptr;
            auto& object=packetScratch_.get_ref<json::object_t&>();
            if(frameTimesNode_){
                auto inserted=object.insert(std::move(*frameTimesNode_));
                frameTimesNode_.reset();
                samples=&inserted.position->second.get_ref<json::array_t&>();
            }else{
                auto& value=object["frameTimes"];
                if(!value.is_array())value=json::array();
                samples=&value.get_ref<json::array_t&>();
                historySamplesCurrent_=false;
            }
            // The extracted node retains its array even when the packet base changes.
            if(!historySamplesCurrent_){
                samples->clear();samples->reserve(history->size());
                for(std::size_t i=0;i<history->size();++i)samples->push_back(history->at(i));
                historySamplesCurrent_=true;
            }
            auto setMeta=[&](std::size_t index,const char* key,auto value){
                auto it=object.find(key);
                if(frameMetaNodes_[index]){auto inserted=object.insert(std::move(*frameMetaNodes_[index]));frameMetaNodes_[index].reset();it=inserted.position;}
                if(it==object.end())it=object.emplace(key,json(value)).first;else it->second=value;
            };
            setMeta(0,"frametime",history->last());
            const char* const source="hwinfo-presented-avg";
            auto sourceIt=object.find("frameTimeSource");
            if(frameMetaNodes_[1]){auto inserted=object.insert(std::move(*frameMetaNodes_[1]));frameMetaNodes_[1].reset();sourceIt=inserted.position;}
            if(sourceIt==object.end())sourceIt=object.emplace("frameTimeSource",json(source)).first;
            else if(sourceIt->second.get_ref<json::string_t&>()!=source)sourceIt->second=source;
            setMeta(2,"frameTimeTs",history->timestamp());setMeta(3,"frameTimeValidUntil",history->timestamp()+hardwareFrameLifetime_);
            setMeta(4,"frameTimePollPeriodMs",hardwareFramePeriod_);packetHadHistory_=true;
        }
        return packetScratch_;
    }
    json packet(std::uint64_t now){return packetView(now);}
    void writePacketText(std::uint64_t now,std::string& text){
        const json& value=packetView(now);
        text.clear();
        if(value.is_null())return;
        if(!packetSerializer_){
            packetTextAdapter_=std::make_shared<PacketTextAdapter>();
            packetSerializer_=std::make_unique<nlohmann::detail::serializer<json>>(
                nlohmann::detail::output_adapter_t<char>(packetTextAdapter_),' ',nlohmann::detail::error_handler_t::strict);
        }
        packetTextAdapter_->target=&text;
        struct ClearTarget { PacketTextAdapter& adapter; ~ClearTarget(){adapter.target=nullptr;} } clear{*packetTextAdapter_};
        packetSerializer_->dump(value,false,false,0);
    }
    std::string& packetTextView(std::uint64_t now){
        if(!packetTextScratch_)packetTextScratch_=std::make_unique<std::string>();
        writePacketText(now,*packetTextScratch_);
        return *packetTextScratch_;
    }
};
}

