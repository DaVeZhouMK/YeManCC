#define NOMINMAX
#include <windows.h>
#include <wincrypt.h>
#include "../../native/adaptation_process_export.h"
#include "../../native/model_adaptation_summary.h"
#include "../../capabilities/OneXRearRoute.h"
#include <cassert>

int main(){
    using namespace ymcc::capabilities::oem::onex;
    using J=nlohmann::json;
    ymcc::adaptlog::FeedbackWitnesses feedback;
    feedback.observe("gamepad-vibrate-request",{{"ok",true},{"requestedStrength",70},{"unrelated","private"}},100);
    feedback.observe("gamepad-vibrate-request",{{"ok",false},{"reason","power-transition"}},110);
    feedback.observe("gamepad-setLed",{{"ok",true},{"mode","solid"},{"requestedColor","#123456"},{"reason","C:/private"}},120);
    feedback.observe("gamepad.feedbackCaps",{{"ledAvailable",false},{"vibrationAvailable",true}},130);
    feedback.observe("gamepad-setLed",{{"ok",false},{"brightnessApplied",false},{"effectApplied",true},
        {"backendNote","Access to the path 'COM3' is denied."},{"auraReceipt",{{"win32Error",5},{"path","private"}}}},140);
    const J observed=feedback.snapshot().at("observations");
    assert(observed["lighting"]["failed"]["failureClass"]=="serial-access-denied");
    assert(observed["lighting"]["failed"]["aura"]["win32Error"]==5);
    assert(observed["lighting"]["failed"]["effectApplied"]==true&&observed.dump().find("COM3")==std::string::npos);
    {
        namespace fs=std::filesystem;
        const auto root=fs::temp_directory_path()/("ymcc-adapt-"+std::to_string(GetCurrentProcessId()));
        assert(fs::create_directory(root));
        const J writer={{"writerPid",17},{"writerProcessCreation100ns","219"}};
        J row={{"event","request-result"},{"pid",17},{"writerProcessCreation100ns","219"},
            {"detail",{{"operation","set"},{"ok",false},{"currentLimit",nullptr},{"reason","private"}}}};
        const auto charge=root/"battery-charge-client.log";
        std::ofstream(root/"battery-charge-client.log.1")<<row.dump()<<'\n';
        std::ofstream log(charge);
        log<<std::string(70000,' ')<<'\n'<<"bad\n";
        row["detail"]={{"operation","get"},{"ok",true},{"currentLimit",80}};
        log<<row.dump()<<'\n';
        row["writerProcessCreation100ns"]="221";log<<row.dump()<<'\n';
        row.erase("writerProcessCreation100ns");log<<row.dump()<<'\n';
        row["writerProcessCreation100ns"]="219";row["pid"]=18;log<<row.dump()<<'\n';
        row["pid"]=17;row["detail"]["currentLimit"]=90;log<<row.dump();log.close();
        auto gyro=writer;gyro["event"]="gyro-motion-config-changed";gyro["motionEnabled"]=true;
        std::ofstream(root/"gyro-motion.log")<<gyro.dump()<<'\n';
        auto sample=ymcc::adaptlog::exportDomainReceipts(root,writer);
        const auto& b=sample.at("streams").at("battery-charge-client.log");
        assert(b.at("matchedRows")==2&&b.at("unboundOrOtherWriter")==3&&b.at("malformedOrOversize")==1);
        assert(b.at("last").at("set").at("failed").at("currentLimit").is_null());
        assert(b.at("last").at("request-result").at("ok").at("currentLimit")==80);
        assert(sample["streams"]["gyro-motion.log"]["matchedRows"]==1);
        assert(sample["streams"]["fan-api.log"]["matchedRows"]==0&&sample.dump().find("private")==std::string::npos);
        assert(ymcc::adaptlog::exportDomainReceipts(root,J::object()).at("status")=="writer-identity-unavailable");
        fs::remove(charge);fs::remove(root/"battery-charge-client.log.1");fs::remove(root/"gyro-motion.log");fs::remove(root);
    }
    assert(observed["vibration"]["accepted"]["requestedStrength"]==70);
    assert(observed["vibration"]["failed"]["reason"]=="power-transition");
    assert(observed["lighting"]["accepted"]["physicalEffectVerified"]==false);
    assert(observed["capabilities"]["ledAvailable"]==false && observed.dump().find("private")==std::string::npos);
    const auto domains=ymcc::adaptlog::handheldEvidenceIndex(J::array({J{{"name","fan-api.log"},{"present",true}}})).at("domains");
    assert(domains.size()==9 && domains["fan"]["found"].size()==1 && domains["power"]["notConfirmed"].size()==4);
    {
        using namespace ymcc::adaptlog;
        auto root=std::filesystem::temp_directory_path();
        auto facts=std::make_unique<Facts>();
        auto signals=std::make_unique<Signals>();
        const auto& writer=ymcc::sleepfactlog::writerIdentity();
        J first={{"id","first"},{"writerPid",writer.pid},{"writerProcessCreation100ns",std::to_string(writer.creation100ns)}};
        J second=first;
        second["id"]="second";
        auto one=exportRetainedFacts(root,*facts,ProcessExportKind::modelFacts,&first);
        auto two=exportRetainedFacts(root,*facts,ProcessExportKind::modelFacts,&second);
        auto keys=exportRetainedSignals(root,*signals,&second);
        auto pad=exportRetainedFacts(root,*facts,ProcessExportKind::virtualFacts,&second);
        for(auto file:{&one,&two,&keys,&pad}){
            assert(file->receipt.at("saved")==true && file->receipt.at("bytes")==std::filesystem::file_size(file->file));
            std::ifstream in(file->file);
            J head,end;
            in>>head>>end;
            assert(head.at("exportOperation")== (file==&one?first:second));
            assert(head.at("writerPid")==writer.pid && end.at("writtenFacts")==0);
        }
    }
    const J op={{"id","7-345-1"},{"writerPid",7},{"writerProcessCreation100ns","42"}};
    J receipt={{"saved",true},{"snapshotAvailable",true},{"retainedSnapshotRowsComplete",true},
        {"writtenFacts",25},{"omittedFacts",0},{"copiedJournalBudgetOmitted",15}};
    auto index=ymcc::adaptlog::snapshotIndex(op,J{{"saved",false}},J{{"saved",true},{"snapshotAvailable",false}},receipt);
    assert(index["exportOperation"]==op && index["catalogAndFacts"]["status"]=="not-saved");
    assert(index["signals"]["status"]=="unavailable"&&!index["signals"].contains("writtenFacts"));
    assert(index["virtualFacts"]["status"]=="retained-rows-complete"&&index["virtualFacts"]["copiedJournalBudgetOmitted"]==15);
    receipt["writtenFacts"]=0;
    J partial=receipt;
    partial["retainedSnapshotRowsComplete"]=false;
    partial["omittedFacts"]=1;
    index=ymcc::adaptlog::snapshotIndex(op,receipt,partial,receipt);
    assert(index["catalogAndFacts"]["status"]=="empty"&&index["signals"]["status"]=="partial");
    MiniRearEvidence evidence;
    J machine={{"resolved",true},{"deviceClass","HandheldCompanion.Devices.OneXPlayerX2MiniPro"}};
    auto snapshot=[&](bool mini=true){
        return J::parse(ymcc::adaptlog::exportSummary(machine,42,mini,evidence.snapshot(),
            static_cast<unsigned>(MiniRearRoute::Keyboard),static_cast<unsigned>(MiniRearRoute::Vendor)).dump());
    };
    assert(snapshot()["miniRear"]["left"]["observed"].empty());
    evidence.deck(true,0,0,0,true);
    assert(snapshot()["miniRear"]["left"]["hostEvidence"]=="unknown");
    evidence.keyboard(1);
    evidence.vendor(2);
    evidence.deck(true,1,1,1,true);
    evidence.deck(true,2,2,2,false);
    auto rear=snapshot()["miniRear"];
    assert(rear==snapshot()["miniRear"]);
    assert(rear["left"]["routeAtExport"]=="keyboard" && rear["right"]["routeAtExport"]=="vendor");
    assert(rear["left"]["hostEvidence"]=="accepted" && rear["right"]["hostEvidence"]=="rejected");
    assert(rear["left"]["observed"]==J::array({"keyboard","deckMapped","deckFrame","deckAccepted"}));
    evidence.deck(true,3,3,3,true);
    assert(snapshot()["miniRear"]["right"]["hostEvidence"]=="accepted-and-rejected");
    assert(snapshot()["miniRear"]["steamConsumptionProven"]==false);
    assert(snapshot()["miniRear"]["sameFrameSlots"]["mappedAndAccepted"]==3);
    assert(snapshot()["miniRear"]["sameFrameSlots"]["mappedAndRejected"]==2);
    MiniRearEvidence split;
    split.deck(true,1,0,0,true);
    split.deck(true,2,2,0,true);
    split.deck(false,0,3,3,true);
    split.deck(true,0,3,3,true);
    const auto slots=ymcc::adaptlog::exportSummary(machine,42,true,split.snapshot(),0,0)["miniRear"]["sameFrameSlots"];
    assert(slots["mappedMissingFromFrame"]==1 && slots["frameMissingFromEffective"]==2);
    assert(slots["mappedAndAccepted"]==0 && slots["mappedAndRejected"]==0);
    assert(slots["physicalKeyProven"]==false && slots["steamConsumptionProven"]==false);
    assert(snapshot(false)["miniRear"].is_null());
    machine["resolved"]=false;
    assert(snapshot()["miniRear"].is_null());
    machine["resolved"]=true;
    machine["deviceClass"]="AIR";
    assert(snapshot()["miniRear"].is_null());
}
