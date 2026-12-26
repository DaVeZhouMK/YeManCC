// Pure policy consumer for the EXISTING sleep.residency-evidence-consumer.
// In-memory ports plus extracted actual armed-list helpers; no process launch, registry or device API.
#include "sleep_static_wake_policy.h"
#include "sleep_static_wake_receipt.h"
#include "sleep_static_wake_schedule.h"
#include <atomic>
#include <thread>
#include <map>
#include <mutex>
#include <chrono>
#include <stdexcept>
#ifndef YMCC_STATIC_WAKE_NATIVE_PARSER_BOUND
#include "static_wake_parser_binding.inc"
#endif
namespace static_wake_fixture {
using Json=ymcc::staticwake::Json;
using Policy=ymcc::staticwake::Policy;
namespace status_read {
using json=Json;
#include "static_wake_status_binding.inc"
struct Reader {
    std::string bytes;
    bool denied=false,retired=false,ready=false;
    int reads=0,parses=0,probes=0;
    bool time(std::string& e) const {
        if(!retired)return true;
        e="operation-canceled";return false;
    }
    bool readJournalBytes(std::string& out,std::string& e) {
        ++reads;
        if(denied){e="journal-file-security-rejected";return false;}
        out=bytes;return true;
    }
    bool decodeJournal(std::string& input,Json& out,std::string& e) {
        if(input.empty()){out=nullptr;return true;}
        ++parses;
        out=Json::parse(input,nullptr,false);
        if(!time(e))return false;
        if(out.is_discarded()){e="journal-JSON-invalid";return false;}
        return true;
    }
    ymcc::staticwake::Ports ports() {
        ymcc::staticwake::Ports p;
        p.load=[this](Json& out,std::string& e){
            std::string current;
            return readJournalBytes(current,e)&&decodeJournal(current,out,e);
        };
        p.sourceReady=[this](){++probes;return ready;};
        return p;
    }
};
} // namespace status_read
inline Json item(const std::string& key,const std::string& kind,const Json& expected) {
    return {{"key",key},{"kind",kind},{"name",key},{"target",{{"id",key}}},{"expected",expected}};
}
struct Memory {
    Json disk=nullptr,candidates=Json::array(),protectedItems=Json::array(),collectionErrors=Json::array();
    std::map<std::string,Json> current;
    unsigned saves=0,reads=0,writes=0,failSaveAt=0,failReadAt=0,raceReadAt=0;
    unsigned failWriteCount=0,readStep=0;
    std::uint64_t tick=100,epoch=1792886400;
    bool source=false,loadFails=false,collectComplete=true,effectOnWriteFailure=false,mismatch=false;
    Json raceValue=false;
    std::vector<std::string> order;
    using Values=std::map<std::string,Json>;
    ymcc::staticwake::ObservationCache<Values> softwareCache,deviceCache;
    ymcc::staticwake::SoftwareSnapshotCircuit softwareCircuit;
    unsigned snapshotLoads=0,softwareLoads=0,deviceLoads=0,observations=0;
    ymcc::staticwake::Ports ports() {
        ymcc::staticwake::Ports p;
        p.load=[this](Json& j,std::string& e){if(loadFails){e="injected-load-failure";return false;}j=disk;return true;};
        p.persist=[this](const Json& j,std::string& e){++saves;if(saves==failSaveAt){e="injected-disk-failure";return false;}disk=j;order.push_back("save");return true;};
        p.collect=[this](Json& a,Json& b,Json& c,std::string& e){a=candidates;b=protectedItems;c=collectionErrors;if(!collectComplete)e="injected-collection-failure";return collectComplete;};
        p.read=[this](const Json& a,Json& b,std::string& e){++reads;tick+=readStep;const auto k=a["key"].get<std::string>();if(reads==raceReadAt)current[k]=raceValue;if(reads==failReadAt){e="injected-read-failure";return false;}b=current.at(k);return true;};
        p.write=[this](const Json& a,const Json& v,std::string& e){
            ++writes;order.push_back("write");const auto k=a["key"].get<std::string>();
            bool prepared=false;
            if(!disk.is_null())for(const auto& r:disk["entries"])if(r["key"]==k&&r.value("owned",false)&&r.contains("baseline")&&(r["stage"]=="prepared"||r["stage"]=="restore-prepared"))prepared=true;
            if(!prepared)throw std::runtime_error("write without durable baseline/intent");
            const bool failed=failWriteCount!=0;if(failed)--failWriteCount;
            if(!mismatch&&(!failed||effectOnWriteFailure))current[k]=v;
            if(failed)e="injected-write-failure";return !failed;
        };
        p.monotonicMs=[this](){return tick;};p.epoch=[this](){return epoch;};p.sourceReady=[this](){return source;};return p;
    }
    // Count real injected snapshot loads. This consumes the production cache,
    // not a separate cache model; fresh reads still invoke the original port.
    ymcc::staticwake::Ports snapshotPorts(bool globalCircuit=false) {
        auto p=ports();const auto fresh=p.read;const auto write=p.write;
        const auto sample=[this,fresh,globalCircuit](const Json& a,Json& b,std::string& e,bool observation) {
            const auto kind=a["kind"].get<std::string>();
            if(kind!="software"&&kind!="devices")return fresh(a,b,e);
            auto& cache=kind=="software"?softwareCache:deviceCache;
            ymcc::staticwake::SoftwareSnapshotFailure failure;
            if(globalCircuit&&kind=="software"&&softwareCircuit.failure(failure)){e=failure.error;return false;}
            const auto load=[&](Values& values,std::string& why) {
                const auto actual=[&](std::string& error) {
                    ++snapshotLoads;if(kind=="software")++softwareLoads;else ++deviceLoads;
                    Json requested;if(!fresh(a,requested,error))return false;
                    // A registered override can outlive process/service discovery.
                    if(kind=="software")values[a["key"].get<std::string>()]=requested;
                    for(const auto& candidate:candidates)if(candidate["kind"]==kind)values[candidate["key"].get<std::string>()]=current.at(candidate["key"].get<std::string>());
                    return true;
                };
                return globalCircuit&&kind=="software"?softwareCircuit.query(actual,why):actual(why);
            };
            const bool ok=observation?cache.observe(tick,load,e):cache.refresh(tick,load,e);
            if(!ok)return false;
            b=cache.value().at(a["key"].get<std::string>());return true;
        };
        p.observe=[this,sample](const Json& a,Json& b,std::string& e){++observations;return sample(a,b,e,true);};
        p.read=[sample](const Json& a,Json& b,std::string& e){return sample(a,b,e,false);};
        p.write=[this,write](const Json& a,const Json& b,std::string& e){softwareCache.invalidate();deviceCache.invalidate();return write(a,b,e);};
        p.beginOperation=[this](){softwareCache.invalidate();deviceCache.invalidate();softwareCircuit.reset();};
        if(globalCircuit)p.softwareSnapshotFailure=[this](ymcc::staticwake::SoftwareSnapshotFailure& failure){return softwareCircuit.failure(failure);};
        return p;
    }
    void add(const Json& a,const Json& baseline){candidates.push_back(a);current[a["key"].get<std::string>()]=baseline;}
};
inline unsigned armedParserTests() {
    unsigned checks=0;
    const auto expect=[&](bool ok,const char* name){++checks;if(!ok)throw std::runtime_error(std::string("STATIC_WAKE_CHECK_FAILED: ")+name);};
    using namespace ymcc::staticwake::native;
    {
        InventoryPropertyProbe probe;
        InventoryPropertyProbe::Descriptions cache;
        SP_DEVINFO_DATA data{};data.DevInst=42;
        Node first,second,strict;
        std::string error;
        expect(probe.inventoryDevice(nullptr,data,first,error,&cache)&&
               probe.inventoryDevice(nullptr,data,second,error,&cache)&&
               first.labels==second.labels&&probe.keys==3&&probe.localized==1&&cache.size()==1,
               "one discovery can reuse only a stable indirect description");
        expect(probe.inventoryDevice(nullptr,data,strict,error)&&strict.labels==first.labels&&
               probe.keys==3&&probe.localized==2,"strict reads still localize independently");
        expect(probe.cycleReads==2 && probe.collectionReadPace.recoveries==1,
               "only a discovery cache miss measures and defers later reads");
        probe.rawKey.clear();
        expect(probe.inventoryDevice(nullptr,data,strict,error,&cache)&&probe.localized==3&&cache.size()==1,
               "unavailable indirect key falls back to a fresh label");
        probe.keys=0;probe.rawKey=L"@other";probe.changedKey=L"@changed";
        expect(probe.inventoryDevice(nullptr,data,strict,error,&cache)&&probe.localized==4&&cache.size()==1,
               "changed description during lookup cannot seed reuse");
    }
    for(unsigned fail:{1U,2U}){
        InventoryPropertyProbe probe;
        probe.failCycle=fail;
        InventoryPropertyProbe::Descriptions cache;
        SP_DEVINFO_DATA data{};data.DevInst=42;
        Node node;std::string error;
        expect(probe.inventoryDevice(nullptr,data,node,error,&cache)&&cache.size()==1&&
               probe.collectionReadPace.recoveries==0,"unavailable cycle measurement leaves discovery unchanged");
    }
    for(unsigned stop:{5U,6U,7U}){
        InventoryPropertyProbe probe;
        InventoryPropertyProbe::Descriptions cache;
        SP_DEVINFO_DATA data{};data.DevInst=42;
        Node device;std::string error;
        probe.cancelAfter=stop;
        expect(!probe.inventoryDevice(nullptr,data,device,error,&cache)&&probe.reads==stop&&cache.empty(),
               "discovery cancellation during description lookup cannot seed later reads");
    }
    for(unsigned stop:{0U,1U,2U,3U,4U,5U}) {
        InventoryPropertyProbe probe;
        probe.cancelAfter=stop;
        Node device;
        SP_DEVINFO_DATA data{};
        data.DevInst=42;
        std::string error;
        const bool ok=probe.inventoryDevice(nullptr,data,device,error);
        expect(probe.admissions==1&&probe.reads==(stop?stop:5)&&ok==(stop==0),
               "device identity and properties share one admission and honor cancellation after each read");
        if(!stop)expect(device.dn==42&&device.id==L"fixture-instance"&&
                        device.service==L"service"&&device.hardware==L"hardware"&&
                        device.labels==std::set<std::wstring>{L"friendly",L"description"},
                        "the grouped property reads preserve device identity and protection inputs");
    }
    {
        InventoryPropertyProbe probe;
        probe.instanceUnavailable=true;
        Node device;
        SP_DEVINFO_DATA data{};
        data.DevInst=42;
        std::string error;
        expect(!probe.inventoryDevice(nullptr,data,device,error)&&probe.admissions==1&&probe.reads==1&&
               error=="pnp-instance-id-unavailable"&&device.id.empty(),
               "failed instance query cannot read properties or admit the device");
    }
    using Stop=InventoryPropertyProbe::RevokeAt;
    for(const auto stop:{Stop::None,Stop::CloseDevices,Stop::EnumerateButton,Stop::CloseButtons}) {
        InventoryPropertyProbe probe;
        probe.revokeAt=stop;
        Inventory observed;
        std::string error;
        const bool ok=probe.inventory(observed,error);
        const bool complete=stop==Stop::None, opened=stop!=Stop::CloseDevices;
        expect(ok==complete&&observed.protectionReady==complete&&
               error==(complete?"":"operation-canceled"),"a retired power scope cannot publish usable device inventory");
        expect(probe.deviceCloses==1&&probe.buttonOpens==unsigned(opened)&&probe.buttonCloses==unsigned(opened),
               "each admitted inventory handle is closed and a retired next phase never opens");
        expect(probe.buttonDetailCalls==((complete||stop==Stop::CloseButtons)?2u:0u)&&probe.rootCalls==unsigned(complete),
               "revocation between Windows calls stops the next device observation");
        if(complete)expect(observed.protectedNodes==std::set<DEVINST>{1,42},
                          "uncanceled inventory still protects the button and its ancestor");
    }
    Inventory inv;Node node;node.dn=1;node.id=L"USB\\physical";node.labels={L"known device"};inv.nodes={node};
    {
        std::string error;
        expect(confirmDeviceTarget(inv,"KNOWN DEVICE","usb\\PHYSICAL",error)==&inv.nodes[0]&&error.empty(),"unique case-insensitive original identity is admitted");
        auto duplicate=inv;duplicate.nodes.push_back(node);duplicate.nodes.back().id=L"other";
        for(const auto& test:std::vector<std::pair<const Inventory*,std::pair<const char*,const char*>>>{
            {&inv,{"former name","device-instance-present-original-label-missing"}},
            {&duplicate,{"known device","device-label-not-unique"}}}) {
            error.clear();
            expect(!confirmDeviceTarget(*test.first,test.second.first,"USB\\physical",error)&&error==test.second.second,"missing or duplicate label rejects even when original instance is present");
        }
        for(const std::string id:{"USB\\different",""}) {
            error.clear();
            expect(!confirmDeviceTarget(inv,"known device",id,error)&&error=="device-instance-id-mismatch","unique label does not admit wrong or unconfirmed ID");
        }
    }
    {
        ymcc::staticwake::ObservationCache<DeviceObservation> cache;
        auto current=inv;
        unsigned armedQueries=0;
        std::string error;
        const auto inventory=[&](Inventory& snapshot,std::string&){snapshot=current;return true;};
        const auto armed=[&](const Inventory&,std::set<std::string>& names,std::string&) {
            ++armedQueries;names.insert("known device");return true;
        };
        const auto read=[&](const std::string& name) {
            return refreshDeviceTarget(cache,100,name,"usb\\physical",inventory,armed,error);
        };
        expect(!read("former name")&&error=="device-instance-present-original-label-missing"&&armedQueries==0,
            "strict read rejects a missing name before launching the armed query");
        current.nodes.front().id=L"replacement";
        expect(!read("known device")&&error=="device-instance-id-mismatch"&&armedQueries==0,
            "strict read rejects a same-name replacement before launching the armed query");
        current=inv;
        unsigned planningLoads=0;
        const auto load=[&](DeviceObservation& snapshot,std::string& why) {
            ++planningLoads;return inventory(snapshot.inventory,why)&&armed(snapshot.inventory,snapshot.armedNames,why);
        };
        expect(cache.observe(100,load,error)&&planningLoads==1&&armedQueries==1,
            "target-specific failure does not poison the shared planning snapshot");
        current.nodes.insert(current.nodes.begin(),Node{});
        const auto* confirmed=read("KNOWN DEVICE");
        expect(confirmed==&cache.value().inventory.nodes.back()&&armedQueries==2&&
            cache.value().armedNames.count("known device")==1,
            "fresh armed query retains the exact confirmed node in the committed inventory");
        bool isArmed=false;
        expect(confirmed&&readDeviceArmedState(cache.value(),*confirmed,isArmed,error)&&isArmed,
            "strict read resolves the armed aliases against the confirmed node");
        const auto failedArmed=[](const Inventory&,std::set<std::string>&,std::string& why) {
            why="armed-query-failed";
            return false;
        };
        expect(!refreshDeviceTarget(cache,100,"known device","usb\\physical",inventory,failedArmed,error)&&
            error=="armed-query-failed","a failed armed query never returns a confirmed node");
    }
    {
        const std::string bom="\xEF\xBB\xBF";
        std::string decoded,error;
        std::set<std::string> names;
        expect(decode(bom+"known device\r\n",decoded)&&parseArmed(decoded,inv,names,error)&&
            names==std::set<std::string>{"known device"},"UTF8 signature does not hide first armed device");
        expect(decode(bom+"NONE\r\n",decoded)&&parseArmed(decoded,inv,names,error)&&names.empty(),
            "signed UTF8 empty marker uses the same inventory check");
        expect(decode(bom+bom+"known device",decoded)&&!parseArmed(decoded,inv,names,error),
            "a second signature is still part of the label");
        expect(!decode(bom+"\xFF",decoded),"explicit UTF8 cannot fall back to OEM for invalid bytes");
        expect(!decode(std::string("\0NONE",5),decoded),"leading NUL cannot erase the output");
        expect(decode(std::string("\xFF\0N\0",4),decoded)&&decoded=="\xC3\xBFN",
            "unsigned UTF16LE leading U+00FF is label data");
        expect(decode(std::string("\xFF\xFE" "N\0O\0N\0E\0\0\0",12),decoded)&&decoded=="NONE",
            "signed UTF16LE accepts one terminal NUL");
        expect(!decode(std::string("\xFF\xFE" "A\0\0\0B\0",8),decoded),"UTF16LE refuses embedded NUL");
        expect(!decode(std::string("\xFF\xFE\0\xD8",4),decoded),"UTF16LE refuses unpaired surrogate");
    }
    for(const std::string marker:{std::string("NONE"),std::string("\xE6\x97\xA0")}) {
        std::set<std::string> names={"stale"};std::string error;
        expect(parseArmed(marker,inv,names,error)&&names.empty(),"actual armed parser accepts supported single empty marker without inventory collision");
        expect(emptyArmedList(lines(marker),inv),"collection and readback share actual supported empty-list predicate");
        Inventory collision=inv;Node named=node;named.dn=2;named.labels={lower(U2W(marker))};collision.nodes.push_back(named);
        expect(!emptyArmedList(lines(marker),collision),"inventory real-name collision has priority over empty marker");
        expect(parseArmed(marker,collision,names,error)&&names==std::set<std::string>{keyName(marker)},"actual parser preserves real NONE or Chinese marker-named device as armed");
        expect(parseArmed(marker+"\nknown device\n",collision,names,error)&&names.size()==2,"mixed actual known labels remain a real list when marker is a real device");
    }
    {
        std::set<std::string> names;std::string error;
        expect(parseArmed("\xE6\x97\xA0\r\n",inv,names,error)&&names.empty(),"actual production parser accepts Chinese empty wake list");
        expect(parseArmed("\r\n NONE \r\n\r\n",inv,names,error)&&names.empty(),"only a single nonempty trimmed marker line is empty");
    }
    for(const auto& text:std::vector<std::string>{""," \r\n","none","UNKNOWN","Keine","\xE6\x97\xA0\nknown device","NONE\nknown device","known device\nunknown","\xE6\x97\xA0\n\xE6\x97\xA0",std::string("NONE\0",5),std::string("\xE6\x97\xA0\0",4),std::string("\xff",1)}) {
        std::set<std::string> names={"unchanged"};std::string error;
        expect(!parseArmed(text,inv,names,error),"unknown, mixed, duplicate marker, NUL or empty output fails closed");
        expect(names==std::set<std::string>{"unchanged"},"failed parse cannot publish partially trusted armed names");
    }
    {
        const auto rejection=[&](const std::string& text,const char* reason){
            std::set<std::string> names={"unchanged"};std::string error;
            expect(!parseArmed(text,inv,names,error)&&error==reason&&names==std::set<std::string>{"unchanged"},
                "armed list rejection is specific without disclosing labels or publishing partial data");
        };
        rejection(std::string("NONE\0",5),"wake-armed-embedded-nul");
        rejection("known\tdevice","wake-armed-invalid-label-format");
        rejection(std::string("\xff",1),"wake-armed-invalid-utf8");
        rejection("known device\nprivate device","wake-armed-label-not-in-inventory");
        rejection("known device\nKnown Device (001)","wake-armed-numbered-label-base-known");
        rejection("unknown (001)","wake-armed-label-not-in-inventory");
        rejection("known device ()","wake-armed-label-not-in-inventory");
        rejection("known device (A)","wake-armed-label-not-in-inventory");
        Inventory numbered=inv;
        numbered.nodes.front().labels.insert(L"known device (001)");
        std::set<std::string> names;std::string error;
        expect(parseArmed("Known Device (001)",numbered,names,error)&&
            names==std::set<std::string>{"known device (001)"},"real numbered labels retain their exact identity");
    }
    {
        DeviceObservation snapshot;
        auto& inventory=snapshot.inventory;
        inventory=inv;
        inventory.nodes.front().labels.insert(L"unique alias");
        Node other;other.id=L"USB\\other";other.dn=2;other.labels={L"other"};
        inventory.nodes.push_back(other);
        Node sibling;sibling.id=L"USB\\sibling";sibling.dn=3;sibling.labels={L"known device (002)"};
        inventory.nodes.push_back(sibling);
        std::vector<std::string> ordered;
        std::vector<const Node*> resolved;
        std::string error;
        const auto parse=[&](const std::string& text){
            return parseArmed(text,inventory,snapshot.armedNames,error,&ordered,&resolved,&inventory.unresolvedBases);
        };
        expect(parse("Unique Alias\nOTHER\nKnown Device (001)\nKnown Device\nKnown Device (002)")&&
            resolved==std::vector<const Node*>{nullptr,&inventory.nodes[1],nullptr,nullptr,nullptr}&&
            inventory.unresolvedBases==std::set<std::wstring>{L"known device"},"numbered ambiguity quarantines all aliases in either order");
        bool armed=false;
        expect(readDeviceArmedState(snapshot,"other","USB\\other",armed,error)&&armed,"unrelated unique armed identity survives");
        expect(!readDeviceArmedState(snapshot,"unique alias","USB\\physical",armed,error)&&armed&&
               error=="wake-armed-numbered-label-base-known","alias cannot prove a state or admit a write");
        expect(!parse("Known Device (001)\nunknown")&&ordered.size()==5&&inventory.unresolvedBases.size()==1,
               "unrelated unknown line still rejects atomically");
        expect(parse("Known Device (001)")&&snapshot.armedNames.empty()&&resolved.size()==1&&!resolved.front()&&
               !readDeviceArmedState(snapshot,"known device","USB\\physical",armed,error),
               "numbered-only list cannot become false proof of disarm");
        expect(readDeviceArmedState(snapshot,"other","USB\\other",armed,error)&&!armed,"unrelated disarm can still be confirmed");
        expect(parse("NONE")&&inventory.unresolvedBases.empty()&&ordered.empty(),"next valid empty snapshot clears quarantine");
    }
    {
        Inventory aliases=inv;
        aliases.nodes.front().labels.insert(L"unique alias");
        aliases.nodes.push_back(node);
        std::set<std::string> names;
        std::string error;
        std::vector<std::string> ordered;
        std::vector<const Node*> resolved;
        expect(parseArmed("KNOWN DEVICE\nUnique Alias\nknown device",aliases,names,error,&ordered,&resolved)&&
            ordered==std::vector<std::string>{"KNOWN DEVICE","Unique Alias","known device"}&&
            resolved==std::vector<const Node*>{nullptr,&aliases.nodes.front(),nullptr},
            "collection retains line order and marks ambiguous labels without choosing a device");
        expect(!parseArmed("Unique Alias\nunknown",aliases,names,error,&ordered,&resolved)&&
            ordered.size()==3&&resolved.size()==3&&names.size()==2,
            "failed collection parse keeps all prior outputs");
        expect(parseArmed("NONE",aliases,names,error,&ordered,&resolved)&&
            ordered.empty()&&resolved.empty()&&names.empty(),"empty marker clears all collection outputs");
    }
    {
        DeviceObservation snapshot{inv,{}};
        snapshot.inventory.nodes[0].labels.insert(L"alternate label");
        std::string error;
        bool armed=false;
        const auto read=[&](const std::string& text){
            return parseArmed(text,snapshot.inventory,snapshot.armedNames,error)&&
                readDeviceArmedState(snapshot,"known device","usb\\physical",armed,error);
        };
        expect(read("Alternate Label")&&armed,"unique alternate armed name belongs to the exact original device");
        expect(read("NONE")&&!armed,"verified empty armed list leaves the exact device disabled");
        Node other=node;other.dn=2;other.id=L"usb\\other";other.labels={L"alternate label",L"other device"};
        snapshot.inventory.nodes.push_back(other);
        expect(!read("Alternate Label")&&!armed&&error=="wake-armed-target-alias-ambiguous",
            "shared armed alias cannot authorize a write or confirm readback for the original target");
        expect(read("Alternate Label\nKnown Device")&&armed,"unique original label proves armed despite a shared alias");
        expect(read("Other Device")&&!armed,"a different device's unique armed label leaves the original disabled");
        snapshot.inventory.nodes[0].labels.erase(L"known device");
        expect(!read("Alternate Label")&&error=="device-instance-present-original-label-missing","an armed alias cannot replace the journal's original name");
    }
    const auto device=item("device\nphysical","devices",false);
    for(const std::string marker:{std::string("NONE"),std::string("\xE6\x97\xA0")}) {
        Memory m;m.add(device,true);auto ports=m.ports();const auto fresh=ports.read;
        ports.collect=[&](Json& a,Json& b,Json& c,std::string& e){
            std::set<std::string> names;const auto text=m.current[device["key"]].get<bool>()?std::string("known device"):marker;
            if(!parseArmed(text,inv,names,e))return false;
            a=names.empty()?Json::array():m.candidates;b=Json::array();c=Json::array();return true;
        };
        ports.read=[&](const Json& a,Json& value,std::string& e){
            Json current;if(!fresh(a,current,e))return false;std::set<std::string> names;
            if(!parseArmed(current.get<bool>()?std::string("known device"):marker,inv,names,e))return false;
            value=names.count("known device")!=0;return true;
        };
        Policy on(ports);const auto applied=on.scan();
        expect(applied["ok"]==true&&m.writes==1&&m.reads==3,"actual localized parser drives fresh observe prewrite and readback through production policy");
        expect(m.disk["entries"][0]["baseline"]==true&&m.disk["entries"][0]["owned"]==true&&m.disk["entries"][0]["stage"]=="applied","last disarmed device keeps durable true baseline with confirmed localized empty readback");
        expect(on.scan()["ok"]==true&&m.writes==1&&m.disk["protectedDevices"].empty(),"empty collection is idempotent and never protects a fake marker device");
        Policy off(ports);expect(off.restore()["ok"]==true&&m.writes==2&&m.current[device["key"]]==true,"OFF freshly parses localized empty state and restores only its original true baseline");
        expect(off.restore()["ok"]==true&&m.writes==2,"localized OFF remains idempotent");
    }
    {
        Memory m;m.add(device,true);auto ports=m.ports();const auto fresh=ports.read;bool badReadback=true;
        ports.read=[&](const Json& a,Json& value,std::string& e){
            Json current;if(!fresh(a,current,e))return false;std::set<std::string> names;
            const auto text=current.get<bool>()?std::string("known device"):(badReadback?std::string("\xE6\x97\xA0\nunknown"):std::string("\xE6\x97\xA0"));
            if(!parseArmed(text,inv,names,e))return false;value=names.count("known device")!=0;return true;
        };
        Policy on(ports);const auto failed=on.scan();
        expect(failed["ok"]==false&&m.writes==1&&failed["status"]["restorePending"]==1,"mixed localized readback keeps failure and pending ownership");
        expect(m.disk["entries"][0]["baseline"]==true&&m.disk["entries"][0]["owned"]==true&&m.disk["entries"][0]["stage"]=="retry-pending","invalid readback cannot discard saved restore intent");
        badReadback=false;Policy off(ports);expect(off.restore()["ok"]==true&&m.writes==2,"next independent OFF can recover prior unknown readback with strict localized evidence");
    }
    {
        Memory m;m.add(device,true);auto ports=m.ports();const auto fresh=ports.read;
        ports.read=[&](const Json& a,Json& value,std::string& e){Json current;if(!fresh(a,current,e))return false;std::set<std::string> names;if(!parseArmed(m.reads==2?"known device\nunknown":"known device",inv,names,e))return false;value=names.count("known device")!=0;return true;};
        Policy p(ports);expect(p.scan()["ok"]==false&&m.writes==0,"invalid fresh prewrite list never grants a new device write");
    }
    return checks;
}
inline unsigned run() {
    unsigned checks=armedParserTests();
    const auto expect=[&](bool ok,const char* name){++checks;if(!ok)throw std::runtime_error(std::string("STATIC_WAKE_CHECK_FAILED: ")+name);};
    const auto software=item("PROCESS\nexample.exe","software",Json::array({"AWAYMODE","DISPLAY","SYSTEM"}));
    const auto device=item("device\nusb-id","devices",false);
    {
        Memory m;m.add(device,true);
        ymcc::staticwake::native::ProgressEncoding cached;
        unsigned reused=0;
        auto ports=m.ports();
        const auto write=ports.persist;
        ports.persist=[&](const Json& next,std::string& error){
            cached={};return write(next,error);
        };
        ports.persistScanProgress=[&](const Json& next,std::string& error){
            if(!cached.entries.empty())++reused;
            const auto bytes=cached.dump(next);
            expect(bytes==next.dump(),"progress encoding preserves all recovery entries and history");
            const bool saved=write(Json::parse(bytes),error);
            if(!saved||!next.at("scanInProgress").get<bool>())cached={};
            return saved;
        };
        {
            ymcc::staticwake::native::ProgressEncoding indexed;
            Json probe={{"entries",Json::array({1,"abc",3,4})},{"history",Json::array({"x"})}};
            expect(indexed.dump(probe)==probe.dump(),"initial journal encoding is compact");
            for(const auto row:{1u,0u,2u,1u}){
                probe["entries"][row]=std::string(row*50+1,'\\')+"\"}],\n";
                expect(indexed.dump(probe,false,row)==probe.dump(),"escaped row replacement preserves offsets");
            }
            probe["entries"].back()=false;
            expect(indexed.dump(probe,true)==probe.dump(),"tail after indexed edits uses current offset");
            probe["entries"]=Json::array();
            probe["entries"][decltype(indexed)::maxIndexedRows]=true;
            expect(indexed.dump(probe)==probe.dump()&&indexed.offsets.empty(),"oversize journal omits row index");
            probe["entries"][0]="changed";
            expect(indexed.dump(probe,false,0)==probe.dump(),"unindexed journal falls back to full serialization");
        }
        unsigned edited=0;
        ports.persistScanRow=[&](const Json& next,std::string& error,std::size_t i){
            ++edited;
            auto pending=std::exchange(cached,{});
            const auto bytes=pending.dump(next,false,i);
            expect(bytes==next.dump(),"indexed journal edit preserves every byte of adjacent records");
            if(!write(Json::parse(bytes),error))return false;
            cached=std::move(pending);return true;
        };
        unsigned tails=0;
        ports.persistScanTail=[&](const Json& next,std::string& error){
            ++tails;
            auto pending=std::exchange(cached,{});
            const auto bytes=pending.dump(next,true);
            expect(bytes==next.dump(),"tail encoding matches every ownership transition");
            if(!write(Json::parse(bytes),error))return false;
            cached=std::move(pending);return true;
        };
        expect(Policy(ports).scan()["ok"]==true&&m.writes==1&&tails>=2,"initial encoded scan applies once");
        m.disk["extra\"\nfield"]="value\\\n";
        expect(Policy(ports).scan()["ok"]==true&&m.writes==1,"retained encoded scan avoids duplicate mutation");
        expect(Policy(ports).restore()["ok"]==true&&m.current.at("device\nusb-id")==true,"encoded scan restores original baseline");
        expect(Policy(ports).scan()["ok"]==true&&!m.disk["history"].empty()&&reused>=3,
               "reopening preserves closed ownership history across progress saves");
        const auto baseline=m.disk["entries"];
        const auto history=m.disk["history"];
        m.failSaveAt=m.saves+2;
        expect(Policy(ports).scan()["ok"]==false&&m.disk["scanInProgress"]==true&&
               m.disk["entries"]==baseline&&m.disk["history"]==history&&cached.entries.empty(),
               "failed progress replacement retains prior durable ownership and drops cached bytes");
        const auto writes=m.writes;
        expect(Policy(ports).restore()["ok"]==true&&m.writes==writes+1&&m.current.at("device\nusb-id")==true,
               "restart after failed progress replacement restores the device exactly once");
        expect(Policy(ports).restore()["ok"]==true&&m.writes==writes+1,
               "a second OFF after restart cannot replay the device write");
        m.add(software,Json::array());
        const auto prior=tails;
        expect(Policy(ports).scan()["ok"]==true&&tails>=prior+4,"reopened scan appends and commits multiple entries");
        m.current[device.at("key").get<std::string>()]=true;
        const auto beforeExternal=m.writes;
        const auto previousEntries=m.disk.at("entries");
        const auto commitRow=ports.persistScanRow;
        ports.persistScanRow=[&](const Json& next,std::string& error,std::size_t i){
            m.failSaveAt=m.saves+1;
            return commitRow(next,error,i);
        };
        const auto interrupted=Policy(ports).scan();
        expect(!interrupted.at("ok").get<bool>()&&cached.entries.empty()&&edited==1&&
               m.disk.at("entries")==previousEntries&&m.writes==beforeExternal,
               "failed middle-row commit drops encoding and leaves the durable entries intact");
        ports.persistScanRow=commitRow;
        edited=0;
        const auto external=Policy(ports).scan();
        expect(external["ok"]==false&&m.disk["entries"][0]["stage"]=="external-change"&&
               edited>0&&m.writes==beforeExternal&&m.current.at(device.at("key").get<std::string>())==true,
               "non-tail edits are durable before finishing");
        const auto off=Policy(ports).restore();
        expect(off["status"]["restorePending"]==0&&m.writes==beforeExternal+1&&
               m.current.at(device.at("key").get<std::string>())==true,"OFF after non-tail edit preserves external baseline");
    }
    for(unsigned variant:{0U,1U,2U,3U,4U,5U,6U,7U,8U,9U,10U}) {
        Memory m;
        auto original=device;
        original["target"]={{"name","USB Hub"},{"instanceId","USB-ID"}};
        m.add(original,true);m.failWriteCount=variant==10?0:1;
        expect(Policy(m.ports()).scan()["ok"]==(variant==10)&&m.writes==1&&m.disk["entries"][0]["owned"]==true,
               "device casing: first write must retain the original baseline");
        if(variant==10)m.current.at("device\nusb-id")=true; // External change after verified application.
        auto& target=m.candidates[0]["target"];
        if(variant!=1)target["name"]="usb HUB";
        if(variant!=0)target["instanceId"]="usb-id";
        if(variant==3)target["name"]="USB Dock";
        if(variant==4)target["instanceId"]="USB-OTHER";
        if(variant==5)target["extra"]="unverified";
        auto ports=m.ports();const auto write=ports.write;const auto fresh=ports.read;
        bool exact=true;
        unsigned observed=0,reads=0;
        ports.observe=[&](const Json&,Json& value,std::string&){++observed;value=true;return true;};
        ports.read=[&](const Json& row,Json& value,std::string& error){
            using namespace ymcc::staticwake::native;
            ++reads;exact=exact&&row["target"]==original["target"];
            Inventory live;Node hub;hub.id=variant==9?L"replacement":L"usb-id";hub.labels={L"usb hub"};
            if(variant!=7)live.nodes.push_back(hub);
            if(variant==8){hub.id=L"second";live.nodes.push_back(hub);}
            const auto& t=row["target"];
            if(!confirmDeviceTarget(live,t["name"].get<std::string>(),t["instanceId"].get<std::string>(),error))return false;
            return fresh(row,value,error);
        };
        ports.write=[&](const Json& row,const Json& v,std::string& error){
            exact=exact&&row["target"]==original["target"];
            return write(row,v,error);
        };
        if(variant==6)m.failReadAt=m.reads+1;
        const auto retry=Policy(ports).scan();
        const auto& saved=m.disk["entries"][0];
        expect(saved["target"]==original["target"]&&saved["baseline"]==true&&saved["owned"]==(variant!=10)&&exact,
               "device casing: never replace the journal identity or write through a new name");
        if(variant<3||variant>=6)expect(!observed&&reads==(variant<3?3U:1U),
                     "device casing: original live identity must be checked instead of using the planning cache");
        if(variant<3){
            expect(retry["ok"]==true&&m.writes==2&&m.current.at("device\nusb-id")==false,
                   "device casing: case-only rediscovery lost an unissued wake block");
            expect(Policy(ports).restore()["ok"]==true&&m.writes==3&&exact&&m.current.at("device\nusb-id")==true,
                   "device casing: OFF did not restore the original target");
        }else if(variant==10){
            expect(saved["stage"]=="external-change"&&m.writes==1&&m.current.at("device\nusb-id")==true,
                   "device casing: external edit must not be overridden after a verified block");
        }else expect(retry["ok"]==false&&m.writes==1&&retry["status"]["restorePending"]==1,
                     "device casing: changed or unreadable target must stay pending");
    }
    const auto ac=item("timer\nscheme\nAC","timers",0u),dc=item("timer\nscheme\nDC","timers",0u);
    {
        bool preserved=true;
        for(const auto& target:{software,ac})for(bool restoring:{false,true})for(bool commandFails:{false,true}) {
            const auto key=target.at("key").get<std::string>();
            const Json baseline=target==software?Json::array():Json(1u);
            const Json other=target==software?Json::array({"SYSTEM"}):Json(2u);
            Memory m;m.add(target,baseline);
            if(restoring)expect(Policy(m.ports()).scan()["ok"]==true,"readback: missing original ownership");
            m.failWriteCount=commandFails?1:0;
            auto ports=m.ports();const auto write=ports.write;
            ports.write=[&](const Json& row,const Json& requested,std::string& e){
                const auto ok=write(row,requested,e);
                m.current[key]=other; // Third valid state before the strict readback.
                return ok;
            };
            const auto result=restoring?Policy(ports).restore():Policy(ports).scan();
            expect(!result.at("ok").get<bool>()&&m.current.at(key)==other,
                   "readback: unexpected live change cannot count as successful application");
            const auto writes=m.writes;
            const auto saved=m.disk["entries"][0];
            m.current[key]=restoring?target["expected"]:baseline;
            const auto chosen=m.current.at(key);
            if(restoring)Policy(m.ports()).restore();else Policy(m.ports()).scan();
            const bool safe=m.writes==writes&&m.current.at(key)==chosen&&saved["owned"]==false&&
                saved["stage"]=="external-change"&&result["status"]["restorePending"]==0;
            std::cerr<<"OTHER_STATE "<<Json{{"kind",target["kind"]},{"restore",restoring},{"failed",commandFails},
                {"extraWrites",m.writes-writes},{"safe",safe}}.dump()<<'\n';
            preserved=preserved&&safe;
        }
        expect(preserved,"third state at readback did not end authority to rewrite the setting");
        // A stale or incomplete observation cannot release the durable recovery record.
        for(const auto& target:{software,ac})for(bool restoring:{false,true})for(unsigned fault:{0u,1u,2u,3u}){
            const auto key=target.at("key").get<std::string>();
            const Json baseline=target==software?Json::array():Json(1u);
            const Json other=target==software?Json::array({"SYSTEM"}):Json(2u);
            Memory m;m.add(target,baseline);
            if(restoring)expect(Policy(m.ports()).scan()["ok"]==true,"interrupted readback: prior application");
            auto ports=m.ports();const auto read=ports.read;
            const auto previous=m.writes;
            bool canceled=false,readback=false;
            ports.canceled=[&]{return canceled;};
            ports.read=[&](const Json& row,Json& value,std::string& error){
                if(m.writes==previous)return read(row,value,error);
                readback=true;
                value=other;
                if(fault==0){canceled=true;return true;}
                if(fault==1){error="unavailable";return false;}
                if(fault==2)value=target==software?Json::array({"INVALID"}):Json(2.5);
                if(fault==3)m.failSaveAt=m.saves+1;
                return true;
            };
            const auto outcome=restoring?Policy(ports).restore():Policy(ports).scan();
            expect(readback&&outcome["ok"]==false&&m.writes==previous+1&&
                   m.disk["entries"][0]["owned"]==true&&m.disk["entries"][0]["baseline"]==baseline,
                   "interrupted readback: retain ownership until valid evidence is persisted");
            m.failSaveAt=0;
            expect(Policy(m.ports()).restore()["ok"]==true&&m.current.at(key)==baseline&&
                   m.writes==previous+(restoring?1u:2u),
                   "interrupted readback: resume with a fresh comparison and no repeated restore");
        }
    }
    {
        bool preserved=true;
        for(const auto& target:{device,software,ac}) {
            const auto key=target.at("key").get<std::string>();
            const Json baseline=target==device?Json(true):target==software?Json::array():Json(1u);
            Memory m;m.add(target,baseline);m.failWriteCount=1;m.effectOnWriteFailure=true;
            const auto first=Policy(m.ports()).scan();
            expect(first["ok"]==false&&first["status"]["restorePending"]==1&&
                   m.current.at(key)==target["expected"]&&m.writes==1&&m.reads==3,
                   "failed command: retain failure and observed effect");
            const auto& pending=m.disk["entries"][0];
            expect(pending.at("everApplied")==true&&pending.at("stage")=="retry-pending"&&
                   pending.at("error")=="write: injected-write-failure"&&pending.at("baseline")==baseline,
                   "verified effect must preserve the command error and original recovery state");
            Memory off;off.disk=m.disk;off.current=m.current;
            expect(Policy(off.ports()).restore()["ok"]==true&&off.current.at(key)==baseline&&off.writes==1,
                   "verified effect: OFF must restore once while the setting is still ours");
            if(target==device){
                m.candidates=Json::array();m.failReadAt=m.reads+1;
                expect(Policy(m.ports()).scan()["ok"]==false&&m.writes==1&&
                       m.disk["entries"][0].at("everApplied")==true,
                       "verified effect: offline device lost its last successful verification");
                m.candidates.push_back(device);
            }
            m.current[key]=baseline; // The user changed it back before the next scan.
            const auto again=Policy(m.ports()).scan();
            const auto& saved=m.disk["entries"][0];
            const bool safe=m.current.at(key)==baseline&&m.writes==1&&saved["owned"]==false&&
                saved["stage"]=="external-change"&&again["status"]["restorePending"]==0;
            std::cerr<<"VERIFIED_EFFECT "<<Json{{"kind",target["kind"]},{"writes",m.writes},{"safe",safe}}.dump()<<'\n';
            preserved=preserved&&safe;
            expect(Policy(m.ports()).restore()["ok"]==true&&m.writes==1&&m.current.at(key)==baseline,
                   "OFF must not rewrite a setting the user already changed back");
        }
        expect(preserved,"failed command with verified effect allowed reapplying over a user change");
        for(unsigned fault:{0u,1u,2u}){
            Memory m;m.add(ac,1u);m.failWriteCount=1;
            auto ports=m.ports();const auto read=ports.read;
            ports.read=[&](const Json& row,Json& value,std::string& error){
                const bool ok=read(row,value,error);
                if(m.reads==3&&fault==1){value=0u;error="unverified";return false;}
                if(m.reads==3&&fault==2)value=0.0; // Numerically equal, not a timer index.
                return ok;
            };
            expect(Policy(ports).scan()["ok"]==false&&!m.disk["entries"][0].value("everApplied",false),
                   "failed command: mismatch, failed read and malformed output are not proof of success");
            expect(Policy(m.ports()).scan()["ok"]==true&&m.writes==2&&m.current.at(ac["key"])==0u,
                   "failed command: a genuine unapplied change remains retryable");
        }
    }
    {
        const auto caller=[](const std::string& key,const std::string& type,const std::string& name) {
            auto value=item(key,"software",Json::array({"AWAYMODE","DISPLAY","SYSTEM"}));
            value["target"]={{"type",type},{"name",name}};return value;
        };
        for(int variant=0;variant<7;++variant){
            const std::string key="PROCESS\nsteam.exe";
            auto originalCaller=caller(key,"PROCESS","Steam.exe");
            originalCaller["name"]="Steam.exe";
            Memory probe;probe.add(originalCaller,Json::array());
            expect(Policy(probe.ports()).scan()["ok"]==true&&probe.writes==1,"original Steam override applied once");
            auto& saved=probe.disk["entries"][0];
            saved["stage"]="retry-pending";saved["error"]="candidate-identity-changed";
            auto& found=probe.candidates[0];
            found["name"]="steam.exe";found["target"]["name"]="steam.exe";
            if(variant==1)found["target"]["type"]="SERVICE";
            if(variant==2)found["target"]["name"]="steam.exe.bak";
            if(variant==3)found["target"]["extra"]=1;
            if(variant==4)found["expected"]=Json::array({"SYSTEM"});
            if(variant==5)probe.current[key]=Json::array({"DISPLAY"});
            if(variant==6)probe.failReadAt=probe.reads+1;
            const auto observed=probe.observations;
            const auto outcome=Policy(probe.snapshotPorts()).scan();
            const auto& after=probe.disk["entries"][0];
            expect(probe.writes==1&&after["target"]==originalCaller["target"]&&after["baseline"]==Json::array(),
                   "rescan preserves original Steam target and baseline without rewriting");
            if(variant==0){
                expect(outcome["ok"]==true&&after["stage"]=="applied"&&after["owned"]==true&&
                       after["error"]==""&&probe.observations==observed,"case-only recovery requires fresh original read");
                expect(Policy(probe.ports()).restore()["ok"]==true&&probe.current[key]==Json::array()&&probe.writes==2,
                       "OFF restores original empty baseline once");
            }else if(variant==5){
                expect(after["owned"]==false&&after["stage"]=="external-change"&&probe.observations==observed,
                       "case changes never override a user's edit");
            }else expect(outcome["ok"]==false&&after["stage"]=="retry-pending","identity or fresh read failure stays blocked");
        }
        const auto ordinary=caller("ordinary-a","PROCESS","system-worker.exe"),ordinary2=caller("ordinary-b","PROCESS","other.exe");
        const auto steam=caller("steam-process","PROCESS","StEaM.ExE"),web=caller("steam-web","PROCESS","steamwebhelper.exe");
        const auto service=caller("steam-service","SERVICE","STEAM CLIENT SERVICE");
        Json candidates=Json::array({ordinary,steam,device,ordinary2,ac,service,dc,web});const auto original=candidates;
        ymcc::staticwake::orderScanCandidates(candidates);
        expect(candidates==Json::array({ac,dc,device,steam,service,web,ordinary,ordinary2}),"scan order retains timers and devices before stable Steam callers and ordinary tail");
        auto repeated=candidates;ymcc::staticwake::orderScanCandidates(repeated);
        expect(repeated==candidates,"scan ordering is idempotent and never creates or removes a caller");
        const auto count=[&](const Json& values,const std::string& key){return std::count_if(values.begin(),values.end(),[&](const Json& value){return value["key"]==key;});};
        expect(std::all_of(original.begin(),original.end(),[&](const Json& value){return count(original,value["key"])==count(candidates,value["key"]);}),"scan ordering preserves every original candidate occurrence");
        expect(ymcc::staticwake::preferredSoftwareCaller(caller("steam-helper","PROCESS","STEAMSERVICE.EXE")),"Steam helper name ordering is case insensitive");
        expect(!ymcc::staticwake::preferredSoftwareCaller(caller("driver","DRIVER","steam.exe"))&&
            !ymcc::staticwake::preferredSoftwareCaller(caller("path","PROCESS","C:\\elsewhere\\steam.exe"))&&
            !ymcc::staticwake::preferredSoftwareCaller(caller("prefix","PROCESS","steam.exe.bak")),"scan ordering does not broaden exact caller name or caller type matching");
        expect(!ymcc::staticwake::preferredSoftwareCaller(caller("fan","PROCESS","YeManFanHost.exe"))&&
            ymcc::staticwake::protectedFanProcess(caller("fan","PROCESS","YeManFanHost.exe")),"scan order leaves the original fan protection unchanged");
        Memory m;m.add(ordinary,ordinary["expected"]);m.add(ordinary2,ordinary2["expected"]);m.add(steam,steam["expected"]);m.add(web,web["expected"]);
        ymcc::staticwake::orderScanCandidates(m.candidates);m.readStep=60000;
        Policy policy(m.ports());const auto result=policy.scan(180000);
        expect(result["ok"]==false&&m.writes==0&&m.reads==3&&m.disk["scanInProgress"]==true,"priority never extends the original scan deadline or writes through expired reads");
        expect(m.disk["entries"].size()==2&&m.disk["entries"][0]["key"]==steam["key"]&&m.disk["entries"][1]["key"]==web["key"],"original budget visits Steam before ordinary software tail without claiming full coverage");
    }
    // A per-user service may disappear before the interrupted scan resumes.
    for(const std::string outcome:{"expected","baseline","external","unreadable","deadline","retry"}) {
        Memory m;
        auto service=item("SERVICE\nnpsmsvc_748e1","software",software["expected"]);
        service["target"]={{"type","SERVICE"},{"name","NPSMSvc_748e1"}};
        m.add(service,Json::array());m.failReadAt=3;
        Policy first(m.ports());first.scan();
        auto& prior=m.disk["entries"][0];
        expect(prior["stage"]=="retry-pending"&&prior["owned"]==true,"interrupted service write keeps its baseline");
        if(outcome!="retry"){prior["stage"]="prepared";prior["error"]="";}
        m.candidates.clear();m.writes=m.reads=0;
        m.failReadAt=outcome=="unreadable"?1:0;
        if(outcome=="deadline")m.readStep=180000;
        if(outcome=="baseline")m.current[service["key"]]=Json::array();
        if(outcome=="external")m.current[service["key"]]=Json::array({"SYSTEM"});
        Policy next(m.snapshotPorts(true));const auto result=next.scan();
        const auto saved=m.disk["entries"][0];
        expect(m.reads==1&&m.observations==0&&!m.writes,"absent service requires a fresh read without rewrite");
        if(outcome=="unreadable"||outcome=="deadline"){
            expect(result["ok"]==false&&saved["owned"]==true&&saved["stage"]=="prepared",
                "failed or expired retained service read cannot clear pending ownership");
        }else if(outcome=="expected"||outcome=="retry"){
            expect(result["ok"]==true&&saved["stage"]=="applied"&&saved["owned"]==true,
                "confirmed service write settles while preserving OFF ownership");
            Policy off(m.ports());
            expect(off.restore()["ok"]==true&&m.writes==1&&m.current[service["key"]]==Json::array(),
                "OFF restores original service baseline after read-only reconciliation");
        }else{
            expect(saved["owned"]==false&&saved["stage"]==(outcome=="baseline"?"restored":"external-change"),
                "absent service outside expected state cannot retain write authority");
            m.candidates.push_back(service);
            Policy returned(m.ports());returned.scan();
            expect(!m.writes,"returning service cannot reacquire a relinquished setting in the same generation");
            Policy off(m.ports());off.restore();expect(!m.writes,"OFF preserves independent service changes");
        }
    }
    {
        Memory m;
        for(unsigned i=0;i<3;++i)m.add(item("missing"+std::to_string(i),"software",software["expected"]),Json::array());
        Policy initial(m.ports());initial.scan();
        for(auto& saved:m.disk["entries"])saved["stage"]="prepared";
        m.candidates.clear();m.writes=m.reads=0;m.failReadAt=1;
        Policy stopped(m.snapshotPorts(true));const auto r=stopped.scan();
        expect(m.reads==1&&!m.writes&&r["status"]["restorePending"]==3&&m.disk["scanErrors"].size()==1&&
            m.disk["scanErrors"][0]["affected"]==3&&m.disk["scanErrors"][0]["phase"]=="scan-retained-software",
            "one unavailable override snapshot preserves all absent service intents");
    }
    // Continue old uncertain device results even when successful disabling
    // removes the device from the next wake_armed candidate snapshot.
    const auto absentPending=[&](Memory& m) {
        m.add(device,true);m.failReadAt=3;Policy first(m.ports());first.scan();
        expect(m.disk["entries"][0]["stage"]=="retry-pending"&&m.disk["entries"][0]["owned"]==true&&m.current[device["key"]]==false,"absent recheck starts from an actual uncertain completed device write");
        m.candidates=Json::array();m.failReadAt=0;m.reads=0;m.writes=0;m.saves=0;
    };
    {
        Memory m;absentPending(m);Policy p(m.ports());const auto result=p.scan();
        expect(result["ok"]==true&&m.reads==1&&m.writes==0,"absent old pending device receives one fresh read and no write");
        expect(m.disk["entries"][0]["stage"]=="applied"&&m.disk["entries"][0]["error"]==""&&m.disk["entries"][0]["owned"]==true&&m.disk["entries"][0]["baseline"]==true,"fresh expected state clears stale error while preserving OFF recovery originals");
        Policy reloaded(m.ports());expect(m.disk["entries"][0]["lastVerificationEpoch"]==m.epoch&&m.disk["entries"][0]["lastVerificationResult"]=="verified"&&reloaded.status()["devices"]==1,"absent verification epoch and result are durable and reloadable");
        expect(p.restore()["ok"]==true&&m.writes==1&&m.current[device["key"]]==true,"OFF after absent recheck restores exactly the original true baseline");
    }
    {
        Memory m;absentPending(m);m.disk["entries"][0]["stage"]="prepared";m.disk["entries"][0]["error"]="";Policy p(m.ports());
        expect(p.scan()["ok"]==true&&m.reads==1&&m.writes==0,"absent durable prepared intent is confirmed by read only");
    }
    {
        Memory m;absentPending(m);m.current[device["key"]]=true;Policy p(m.ports());
        expect(p.scan()["ok"]==false&&m.reads==1&&m.writes==0&&m.disk["entries"][0]["stage"]=="retry-pending"&&m.disk["entries"][0]["owned"]==true,"absent device at baseline remains uncertain and is never silently disabled or released");
        expect(m.disk["entries"][0]["lastVerificationEpoch"]==m.epoch&&m.disk["entries"][0]["lastVerificationResult"]=="mismatch","fresh true records a failed verification without relinquishing ownership");
        expect(p.restore()["ok"]==true&&m.writes==0,"OFF can settle preserved debt at baseline without rewriting it");
    }
    {
        Memory m;absentPending(m);m.failReadAt=1;Policy p(m.ports());
        expect(p.scan()["ok"]==false&&m.reads==1&&m.writes==0&&m.disk["entries"][0]["owned"]==true&&m.disk["entries"][0]["stage"]=="retry-pending","failed absent fresh read keeps original ownership and pending state");
        expect(m.disk["entries"][0]["lastVerificationEpoch"]==m.epoch&&m.disk["entries"][0]["lastVerificationResult"]=="read-failed","failed fresh read also durably records its attempted verification epoch");
    }
    {
        Memory m;absentPending(m);auto ports=m.ports();bool canceled=false;ports.canceled=[&](){return canceled;};const auto read=ports.read;
        ports.read=[&](const Json& a,Json& value,std::string& error){const bool ok=read(a,value,error);canceled=true;return ok;};Policy p(ports);p.scan();
        expect(m.reads==1&&m.writes==0&&m.saves==2&&m.disk["entries"][0]["stage"]=="retry-pending"&&m.disk["scanInProgress"]==true,"cancel after absent read prevents result persistence and retains incomplete ownership");
    }
    {
        Memory m;absentPending(m);m.readStep=180000;Policy p(m.ports());p.scan();
        expect(m.reads==1&&m.writes==0&&m.saves==2&&m.disk["entries"][0]["stage"]=="retry-pending"&&m.disk["scanInProgress"]==true,"absent read cannot renew operation deadline or confirm after expiry");
    }
    {
        Memory m;absentPending(m);m.failSaveAt=3;Policy p(m.ports());p.scan();
        expect(m.reads==1&&m.writes==0&&m.disk["entries"][0]["stage"]=="retry-pending","failed absent-result journal persist never loses original recovery debt");
    }
    {
        Memory m;absentPending(m);m.candidates.push_back(device);Policy p(m.ports());
        expect(p.scan()["ok"]==true&&m.reads==1&&m.writes==0,"existing candidate handles old pending once without duplicate recheck");
    }
    {
        Memory m;absentPending(m);m.disk["entries"][0]["stage"]="applied";m.disk["entries"][0]["error"]="";Policy p(m.ports());
        expect(p.scan()["ok"]==true&&m.reads==0&&m.writes==0,"already-applied absent records do not add repeat inventory work");
    }

    // Required boundaries for the same absent-pending consumer, no new build.
    for(bool owned:{true,false}){
        Memory m;
        if(owned){
            m.add(software,Json::array());
            Policy setup(m.ports());
            expect(setup.scan()["ok"]==true,"setup owns a software change");
        }
        const auto reads=m.reads,writes=m.writes;
        auto ports=m.ports();const auto persist=ports.persist;
        bool revoked=false;
        ports.canceled=[&]{return revoked;};
        ports.persist=[&](const Json& doc,std::string& error){
            const bool saved=persist(doc,error);
            revoked=saved;return saved;
        };
        Policy off(ports);const auto result=off.restore();
        expect(revoked&&m.disk["enabled"]==false&&m.reads==reads&&m.writes==writes,
            "OFF commit survives cancellation without further device access");
        expect(result["ok"]==false&&result["restoreFailureStages"]["stop"]=="canceled-or-deadline",
            "revocation during OFF commit is reported even without owned rows");
        Policy resumed(m.ports());
        expect(resumed.restore()["ok"]==true&&m.writes==writes+(owned?1u:0u),
            "fresh restore only settles previously owned changes");
    }
    for(const std::string stage:{"restore-prepared","external-change"}) {
        Memory m;absentPending(m);m.disk["entries"][0]["stage"]=stage;const auto saved=m.disk["entries"][0];Policy p(m.ports());p.scan();
        expect(m.reads==0&&m.writes==0&&m.disk["entries"][0]==saved,"absent recheck cannot hijack restore preparation or external change");
    }
    {
        Memory m;absentPending(m);m.disk["enabled"]=false;const auto saved=m.disk;Policy p(m.ports());
        expect(p.scan()["ok"]==false&&m.reads==0&&m.writes==0&&m.saves==0&&m.disk==saved,"OFF ownership blocks absent verification and a new ON generation");
    }
    {
        Memory m;absentPending(m);m.disk["entries"][0]["owned"]=false;const auto saved=m.disk["entries"][0];Policy p(m.ports());p.scan();
        expect(m.reads==0&&m.writes==0&&m.disk["entries"][0]==saved,"unowned absent record cannot acquire verification or ownership");
    }
    {
        Memory m;absentPending(m);const Json target={{"name","known device"},{"instanceId","USB\\owned-instance"}};m.disk["entries"][0]["target"]=target;
        auto ports=m.ports();const auto read=ports.read;Json requested;
        ports.observe=[&](const Json&,Json& value,std::string&){++m.observations;value=false;return true;};
        ports.read=[&](const Json& a,Json& value,std::string& error){requested=a["target"];read(a,value,error);value=false;error="device-name-or-instance-identity-changed";return false;};
        Policy p(ports);const auto result=p.scan();const auto saved=m.disk["entries"][0];
        expect(result["ok"]==false&&requested==target&&m.reads==1&&m.observations==0&&m.writes==0&&saved["owned"]==true&&saved["stage"]=="retry-pending"&&saved["lastVerificationResult"]=="read-failed"&&saved["error"].get<std::string>().find("identity-changed")!=std::string::npos,"identity failure with false output cannot use cached observation or claim verification");
    }
    for(const auto& unknown:std::vector<Json>{nullptr,"false",0u}) {
        Memory m;absentPending(m);m.current[device["key"]]=unknown;Policy p(m.ports());const auto result=p.scan();
        expect(result["ok"]==false&&m.reads==1&&m.writes==0&&m.disk["entries"][0]["owned"]==true&&m.disk["entries"][0]["stage"]=="retry-pending"&&m.disk["entries"][0]["lastVerificationResult"]=="invalid-state","unknown or nonboolean fresh value retains recovery ownership");
    }
    {
        Memory m;absentPending(m);const auto saved=m.disk;auto ports=m.ports();ports.canceled=[](){return true;};Policy p(ports);
        expect(p.scan()["ok"]==false&&m.reads==0&&m.writes==0&&m.saves==0&&m.disk==saved,"canceled prior-pending operation records no verification or hardware write");
    }
    {
        Memory m;absentPending(m);m.protectedItems.push_back({{"name",device["name"]},{"reason","human-power-button-or-ancestor"}});Policy p(m.ports());const auto result=p.scan();
        expect(result["ok"]==true&&result["status"]["protectedDevices"]==1&&m.reads==1&&m.writes==0&&m.disk["entries"][0]["owned"]==true&&m.disk["entries"][0]["stage"]=="applied","new device protection permits only fresh verification and preserves original ownership");
    }
    {
        Memory m;absentPending(m);m.collectComplete=false;m.collectionErrors.push_back({{"error","device enumeration incomplete"}});Policy p(m.ports());const auto result=p.scan();
        expect(result["ok"]==false&&result["status"]["failed"]==2&&result["status"]["devices"]==1&&m.reads==1&&m.writes==0&&m.disk["entries"][0]["lastVerificationResult"]=="verified","verified old device never clears actual collection failures");
    }
    for(const std::string kind:{"software","timers"}) {
        Memory m;absentPending(m);auto& saved=m.disk["entries"][0];saved["kind"]=kind;
        saved["expected"]=kind=="software"?software["expected"]:ac["expected"];saved["baseline"]=kind=="software"?Json::array():Json(2u);
        if(kind=="software")saved["target"]={{"type","PROCESS"},{"name","YeManFanHost.exe"}};
        const auto before=saved;Policy p(m.ports());p.scan();
        expect(m.reads==0&&m.writes==0&&m.disk["entries"][0]==before,"absent software fan and timer debt remain outside DEVICE verification");
    }
    for(const bool invalidExpected:{false,true}) {
        Memory m;absentPending(m);m.disk["entries"][0][invalidExpected?"expected":"baseline"]=invalidExpected;const auto before=m.disk["entries"][0];Policy p(m.ports());p.scan();
        expect(m.reads==0&&m.writes==0&&m.disk["entries"][0]==before,"absent verification requires the original true baseline and false device intent");
    }

    {
        Memory m;m.add(software,Json::array({"DISPLAY"}));m.add(device,true);m.add(ac,1u);m.add(dc,2u);
        m.protectedItems.push_back({{"name","physical power button"},{"reason","human-power-button-or-ancestor"}});
        Policy p(m.ports());const auto status=p.status();
        expect(m.saves==0&&m.reads==0&&m.writes==0,"get status never enumerates or mutates");
        expect(status["failed"]==0&&status["restorePending"]==0,"summary uses numeric zero counters");
        const auto result=p.scan();
        expect(result["ok"]==true,"successful scan ok numeric comparison");
        expect(result["status"]["phase"]=="applied"&&result["status"]["enabled"]==true,"scan applied state");
        expect(result["status"]["software"]==1&&result["status"]["devices"]==1&&result["status"]["timers"]==2,"independent confirmed category counts");
        expect(result["status"]["protectedDevices"]==1,"protected devices counted separately");
        expect(result["status"]["lastScanEpoch"]==m.epoch,"scan records epoch");
        {
            status_read::Reader reader;
            status_read::StaticWakeStatusMemo memo;
            const auto checkStatus=[&](const std::string& bytes,int parses){
                reader.bytes=bytes;
                const auto control=status_read::swStatusSummary(Policy::loadStatus(reader.ports()));
                const auto reads=reader.reads,before=reader.parses,probes=reader.probes;
                const auto actual=memo.read(reader);
                expect(actual==control,"UI summary matches the freshly loaded status");
                expect(reader.reads==reads+1&&reader.probes==probes+1&&reader.parses==before+parses,
                       "UI memo always rechecks bytes and diagnostics, only skips identical validated parsing");
            };
            const auto first=m.disk.dump();
            checkStatus(first,1);
            reader.ready=true;checkStatus(first,0);
            reader.denied=true;checkStatus(first,0);reader.denied=false;
            reader.retired=true;checkStatus(first,0);reader.retired=false;
            Json changed=m.disk;changed["lastScanEpoch"]=m.epoch+1;
            const auto second=changed.dump();
            expect(first.size()==second.size(),"status memo exercises a same-size change");
            checkStatus(second,1);checkStatus(second,0);
            for(const auto* bad:{"{","{}","null"}){checkStatus(bad,1);checkStatus(bad,1);}
            checkStatus("",0);
            const auto duplicate=changed["entries"].at(0);changed["entries"].push_back(duplicate);
            checkStatus(changed.dump(),1);checkStatus(changed.dump(),1);
        }
        {
            Memory copy;copy.disk=m.disk;
            auto compare=[&](bool valid) {
                Json document;
                const auto summary=Policy::loadStatus(copy.ports(),&document);
                expect(summary==Policy(copy.ports()).status(false),"one-pass summary matches independent status");
                expect(valid?document==copy.disk:document.is_null(),"only a fully validated document can be handed to scan");
            };
            compare(true);
            auto& rows=copy.disk["entries"];
            const auto first=rows.front();
            auto& row=rows.front();
            row.erase("everApplied");
            for(const auto field:{"","before","error2","everApplied2","key2","kind2","target2"})row[field]=42;
            compare(true);
            row["everApplied"]=1;compare(false);
            row["everApplied"]=false;compare(true);
            while(row.size()<33)row["extension"+std::to_string(row.size())]=true;
            compare(true);
            row.erase("expected");compare(false);
            row=first;
            rows[0]["error"]="earlier";rows[1]["error"]="latest";
            rows[1]["owned"]=true;rows[1]["stage"]="retry-pending";
            compare(true);
            copy.disk["scanInProgress"]=true;compare(true);
            rows.back()["key"]=rows.front()["key"];compare(false);
            expect(copy.reads==0&&copy.writes==0&&copy.saves==0,"status summaries never perform device IO or persist");
        }
        expect(m.disk["entries"][0]["baseline"]==Json::array({"DISPLAY"}),"preexisting software baseline preserved");
        expect(m.disk["entries"][1]["baseline"]==true,"device baseline persisted");
        expect(m.disk["entries"][2]["baseline"]==1&&m.disk["entries"][3]["baseline"]==2,"distinct AC DC baselines");
        expect(m.writes==4,"only four planned writes");
        const auto priorSaves=m.saves;
        const auto count=m.writes;expect(p.scan()["ok"]==true&&m.writes==count,"rescan idempotent no repeated writes");
        expect(m.saves-priorSaves<=3,"rescan avoids unchanged per-item journal flushes");
        expect(m.disk["entries"][0]["baseline"]==Json::array({"DISPLAY"}),"rescan does not replace original baseline");
        m.source=true;expect(p.status()["diagnosticSourceReady"]==true,"diagnostic readiness read-only injectable");
        expect(p.restore()["ok"]==true,"OFF restores successfully");
        expect(m.current[software["key"]]==Json::array({"DISPLAY"})&&m.current[device["key"]]==true,"OFF restores exact caller and wake baseline");
        expect(m.current[ac["key"]]==1&&m.current[dc["key"]]==2,"OFF restores original AC DC independently");
        expect(p.status()["phase"]=="idle"&&p.status()["enabled"]==false,"OFF idle after all owned values settled");
        const auto offWrites=m.writes;expect(p.restore()["ok"]==true&&m.writes==offWrites,"repeated OFF is idempotent");
        expect(p.scan()["ok"]==true&&m.disk["history"].size()==1,"new ON archives closed generation");
    }
    {
        Memory m;m.add(device,false);Policy p(m.ports());expect(p.scan()["ok"]==true&&m.writes==0,"preexisting desired value is never claimed");
        expect(m.disk["entries"][0]["owned"]==false,"no ownership without own change");
        m.current[device["key"]]=true;p.restore();expect(m.current[device["key"]]==true&&m.writes==0,"OFF preserves external change of preexisting item");
    }
    {
        Memory m;m.add(ac,2u);Policy p(m.ports());p.scan();m.current[ac["key"]]=1u;
        expect(p.restore()["ok"]==true,"external timer modification is not a restore error");
        expect(m.writes==1&&m.current[ac["key"]]==1&&p.status()["externalChanges"].size()==1,"external timer is preserved and released");
    }
    {
        Memory m;m.add(software,Json::array());Policy p(m.ports());p.scan();m.current[software["key"]]=Json::array({"SYSTEM"});
        p.scan();expect(m.writes==1&&m.current[software["key"]]==Json::array({"SYSTEM"}),"rescan never overwrites external software edits");
        p.scan();expect(m.writes==1&&m.disk["entries"][0]["baseline"].empty(),"rescan cannot reacquire abandoned generation");
        p.restore();expect(m.writes==1,"OFF skips abandoned ownership");
    }
    {
        Memory m;const auto original=Json::array({"DISPLAY"});m.add(software,original);
        auto ports=m.ports();const auto save=ports.persist;
        std::vector<std::string> stages;
        ports.persist=[&](const Json& doc,std::string& error){
            if(!doc["entries"].empty()){
                const auto& r=doc["entries"][0];
                expect(r["baseline"]==original&&r["owned"]==true,"first software save includes the recoverable original value");
                stages.push_back(r["stage"].get<std::string>());
            }
            return save(doc,error);
        };
        Policy p(ports);const auto result=p.scan();
        expect(result["ok"]==true&&m.writes==1&&m.reads==3,"software still observes, compares before writing and verifies afterwards");
        expect(stages==std::vector<std::string>{"prepared","applied","applied"},"first software baseline and prepared intent share one save");
        Policy restart(m.ports());
        expect(restart.restore()["ok"]==true&&m.current[software["key"]]==original&&m.writes==2,"software OFF after restart restores the original nonempty baseline");
    }
    {
        Memory m;m.add(software,software["expected"]);Policy p(m.ports());
        expect(p.scan()["ok"]==true&&m.saves==5&&!m.writes&&m.disk["entries"][0]["stage"]=="preexisting"&&
            m.disk["entries"][0]["owned"]==false,"matching software is recorded once without acquiring ownership");
        expect(p.restore()["ok"]==true&&!m.writes,"OFF does not undo a preexisting software override");
    }
    for(const bool resumeScan:{false,true}){
        Memory m;const auto original=Json::array({"DISPLAY"});m.add(software,original);
        auto ports=m.ports();bool revoked=false;
        ports.canceled=[&]{return revoked;};
        const auto save=ports.persist;
        ports.persist=[&](const Json& doc,std::string& error){
            const bool saved=save(doc,error);
            if(saved&&!doc["entries"].empty())revoked=true;
            return saved;
        };
        Policy p(ports);
        expect(p.scan()["ok"]==false&&revoked&&m.reads==1&&!m.writes&&m.disk["scanInProgress"]==true&&
            m.disk["entries"][0]["stage"]=="prepared","revocation after first software save stops before prewrite");
        Policy restart(m.ports());
        expect(restart.status()["restorePending"]==1,"interrupted software preparation remains visible after restart");
        if(resumeScan)expect(restart.scan()["ok"]==true&&m.writes==1&&m.disk["entries"][0]["baseline"]==original,
            "a new software scan finishes the retained item once with its original baseline");
        Policy off(m.ports());
        expect(off.restore()["ok"]==true&&m.current[software["key"]]==original&&m.writes==(resumeScan?2u:0u),
            "OFF after revocation does not write an unchanged baseline");
    }
    for(const bool afterWrite:{false,true}){
        Memory m;const auto original=Json::array({"DISPLAY"});m.add(software,original);
        m.failSaveAt=afterWrite?5:4;
        Policy p(m.ports());
        expect(p.scan()["ok"]==false&&m.writes==(afterWrite?1u:0u)&&m.disk["scanInProgress"]==true,
            "failed software save never advances beyond its durable boundary");
        if(afterWrite)expect(m.disk["entries"][0]["baseline"]==original&&m.disk["entries"][0]["owned"]==true&&
            m.disk["entries"][0]["stage"]=="prepared","failed confirmation retains software intent and baseline");
        else expect(m.disk["entries"].empty()&&m.reads==1,"failed initial software commit leaves no ownership or writes");
        Policy restart(m.ports());
        expect(restart.restore()["ok"]==true&&m.current[software["key"]]==original&&m.writes==(afterWrite?2u:0u),
            "restart only restores software changes covered by the committed intent");
    }
    {
        Memory m;m.add(software,Json::array());m.raceReadAt=2;m.raceValue=Json::array({"DISPLAY"});
        Policy p(m.ports());
        expect(p.scan()["ok"]==false&&!m.writes&&m.disk["entries"][0]["stage"]=="external-change"&&
            m.disk["entries"][0]["owned"]==false,"prewrite race after combined software commit relinquishes ownership");
        const auto prior=m.disk["entries"][0];
        const auto reads=m.reads;
        Policy rescan(m.snapshotPorts(true));
        const auto repeated=rescan.scan();
        expect(!m.softwareLoads&&m.reads==reads&&!m.writes,"relinquished software needs no new snapshot");
        expect(repeated["ok"]==false&&m.disk["entries"][0]==prior,"rescan preserves the external change and its diagnostic");
        p.restore();
        expect(m.reads==reads&&!m.softwareLoads,"OFF never queries relinquished software");
        expect(!m.writes&&m.current[software["key"]]==m.raceValue,"OFF preserves software changes made before the first write");
    }
    {
        Memory m;m.add(device,true);m.failSaveAt=5;Policy p(m.ports());const auto r=p.scan();
        expect(r["ok"]==false&&m.writes==0,"failed durable intent blocks mutation");
        expect(m.disk["entries"][0]["baseline"]==true,"baseline survived intent commit failure");
        expect(r["status"]["lastError"].get<std::string>().find("journal-persist")!=std::string::npos,"persistence error is visible");
    }
    {
        Memory m;m.add(device,true);m.failSaveAt=4;Policy p(m.ports());expect(p.scan()["ok"]==false&&m.writes==0,"failed baseline commit blocks mutation");
    }
    {
        Memory m;m.add(device,true);m.failSaveAt=6;Policy p(m.ports());expect(p.scan()["ok"]==false&&m.current[device["key"]]==false,"post-write commit failure remains visible");
        expect(m.disk["entries"][0]["stage"]=="prepared"&&m.disk["entries"][0]["owned"]==true,"durable intent survives crash window");
        Policy restarted(m.ports());expect(restarted.restore()["ok"]==true&&m.current[device["key"]]==true,"restart restores pending write intent by expected comparison");
    }
    {
        Memory m;m.add(device,true);m.failWriteCount=1;Policy p(m.ports());const auto r=p.scan();
        expect(r["ok"]==false&&r["status"]["phase"]=="partial"&&r["status"]["restorePending"]==1,"write failure is partial pending");
        expect(p.scan()["ok"]==true&&m.current[device["key"]]==false,"explicit retry completes failed write");
        expect(m.disk["entries"][0]["baseline"]==true,"retry retains first baseline");
        m.failWriteCount=1;const auto off=p.restore();expect(off["ok"]==false&&off["status"]["phase"]=="restore-pending","failed OFF retains ownership");
        const auto blocked=p.scan();expect(blocked["ok"]==false&&m.current[device["key"]]==false,"pending OFF cannot start new generation");
        expect(!blocked.contains("restoreFailureStages"),"blocked scan does not report an attempted restore");
        Policy again(m.ports());expect(again.restore()["ok"]==true&&m.current[device["key"]]==true,"failed OFF retryable after restart");
    }
    {
        Memory m;m.disk=ymcc::staticwake::emptyJournal();
        auto stale=item("retired", "devices", false);
        stale.update(Json{{"owned",false},{"stage","external-change"},{"baseline",true},{"error","old-error"}});
        auto pending=item("pending", "devices", false);
        pending.update(Json{{"owned",true},{"stage","applied"},{"baseline",true},{"error",""}});
        m.disk["entries"]={stale,pending};m.current["pending"]=false;
        m.failSaveAt=1;
        Policy blocked(m.ports());
        expect(blocked.restore()["ok"]==false&&m.reads==0&&m.writes==0&&m.disk["entries"][0]["error"]=="old-error",
               "failed initial restore journal commit touches neither stale diagnostic nor owned target");
        const auto before=m.saves;
        Policy retry(m.ports());const auto result=retry.restore();
        expect(result["ok"]==true&&m.reads==3&&m.writes==1&&m.current["pending"]==true,
               "retry only observes and restores the still-owned target");
        expect(m.saves-before==3&&m.disk["entries"][0]["error"]==""&&m.disk["entries"][0]["stage"]=="external-change",
               "retired diagnostics clear in the initial commit without extra full-journal writes");
    }
    {
        const Json zero={{"observeRead",0},{"prewriteRead",0},{"write",0},{"readback",0},
            {"readbackMismatch",0},{"softwareSkippedAfterSnapshotFailure",0},{"stop","none"}};
        for(unsigned mode=0;mode<11;++mode) {
            Memory m;m.add(device,true);Policy on(m.ports());
            expect(on.scan()["ok"]==true,"restore stage evidence starts from durable applied state");
            auto expected=zero;
            switch(mode) {
            case 0: m.failReadAt=m.reads+1;expected["observeRead"]=1;break;
            case 1: m.failReadAt=m.reads+2;expected["prewriteRead"]=1;break;
            case 2: m.failWriteCount=1;expected["write"]=1;break;
            case 3: m.failReadAt=m.reads+3;expected["readback"]=1;break;
            case 4: m.mismatch=true;expected["readbackMismatch"]=1;break;
            case 5: m.failSaveAt=m.saves+1;expected["stop"]="journal-update-stopped";break;
            case 6: expected["stop"]="canceled-or-deadline";break;
            case 7: m.loadFails=true;expected["stop"]="journal-unavailable";break;
            case 8: m.readStep=90000;m.failReadAt=m.reads+2;expected["stop"]="canceled-or-deadline";break;
            case 9: case 10: expected["stop"]="canceled-or-deadline";break;
            }
            auto ports=m.ports();
            if(mode==9||mode==10)ports.persist=[mode](const Json&,std::string& e){
                e=mode==9?"operation-deadline-180s":"operation-canceled";return false;
            };
            const auto writes=m.writes;
            Policy off(std::move(ports));const auto r=off.restore(mode==6?0:180000,false);
            expect(r["ok"]==false&&r.at("restoreFailureStages")==expected,"compact restore result classifies only observed stages");
            if(mode>=8)expect(m.writes==writes&&m.disk["entries"][0]["owned"]==true&&m.current[device["key"]]==false,
                "deadline and cancellation issue no write and preserve owned restore debt");
            m.mismatch=false;m.loadFails=false;m.readStep=0;
            Policy retry(m.ports());const auto recovered=retry.restore(180000,false);
            expect(recovered["ok"]==true&&recovered.at("restoreFailureStages")==zero,"successful retry does not carry previous failure counters");
        }
    }
    {
        // Win5 2026-12-11: the restore prerequisite cannot find the original label.
        namespace nw=ymcc::staticwake::native;
        Memory m;auto original=device;
        original["target"]={{"name","original label"},{"instanceId","USB\\original"}};
        m.add(original,true);Policy scan(m.ports());
        expect(scan.scan()["ok"]==true&&m.writes==1,"field restore starts with one owned device change");
        nw::Inventory inventory;
        auto ports=m.ports();const auto read=ports.read;
        ports.read=[&](const Json& row,Json& value,std::string& error){
            const auto& target=row.at("target");
            if(!nw::confirmDeviceTarget(inventory,target.at("name").get<std::string>(),target.at("instanceId").get<std::string>(),error))return false;
            return read(row,value,error);
        };
        Policy restore(ports);
        for(const bool replacement:{false,true}) {
            if(replacement){nw::Node other;other.id=L"USB\\replacement";other.labels.insert(L"original label");inventory.nodes={other};}
            const auto result=restore.restore(180000,false);
            const std::string reason=replacement?"device-instance-id-mismatch":"device-label-not-found";
            expect(result["ok"]==false&&result["status"]["restorePending"]==1&&
                result["status"]["lastError"]=="restore-read: "+reason&&result["restoreFailureStages"]["observeRead"]==1&&
                m.writes==1&&m.disk["entries"][0]["owned"]==true,"missing or replacement device keeps restore debt without a write");
            const auto saves=m.saves;
            const auto persisted=m.disk;
            Policy retry(ports);
            const auto repeated=retry.restore(180000,false);
            expect(repeated["ok"]==false&&repeated["restoreFailureStages"]["observeRead"]==1&&
                repeated["status"]["restorePending"]==1&&m.saves==saves&&m.disk==persisted&&m.writes==1,
                "unchanged missing device is checked again without rewriting the durable OFF journal");
        }
        inventory.nodes.front().id=L"USB\\original";
        m.failSaveAt=m.saves+1;
        Policy noCommit(ports);
        const auto stopped=noCommit.restore(180000,false);
        expect(stopped["ok"]==false&&stopped["restoreFailureStages"]["stop"]=="journal-update-stopped"&&
            m.writes==1&&m.disk["entries"][0]["stage"]=="retry-pending",
            "returning device cannot be written when restore preparation fails");
        m.failSaveAt=0;
        expect(restore.restore(180000,false)["ok"]==true&&m.writes==2&&m.current[device["key"]]==true,
            "a later authorized restore writes the original baseline once after exact identity returns");
        expect(restore.restore(180000,false)["ok"]==true&&m.writes==2,"settled device restore is idempotent");
    }
    {
        Memory m;
        const auto other=item("device\nreturning","devices",false);
        m.add(device,true);m.add(other,true);
        Policy scan(m.ports());
        expect(scan.scan()["ok"]==true&&m.writes==2,"two independently owned devices start enabled");
        auto ports=m.ports();const auto read=ports.read;
        bool present=false;
        ports.read=[&](const Json& row,Json& value,std::string& error){
            if(!present||row["key"]==device["key"]){error="device-label-not-found";return false;}
            return read(row,value,error);
        };
        Policy absent(ports);
        expect(absent.restore(180000,false)["status"]["restorePending"]==2&&m.writes==2,
            "two absent devices remain pending");
        present=true;
        Policy retry(ports);
        const auto result=retry.restore(180000,false);
        expect(result["ok"]==false&&result["status"]["restorePending"]==1&&
            result["restoreFailureStages"]["observeRead"]==1&&m.writes==3&&
            m.current.at(device["key"])==false&&m.current.at(other["key"])==true,
            "one absent device preserves its own debt while its returning peer restores once");
    }
    for(const unsigned invalidRead:{1u,2u,3u}) {
        Memory m;m.add(device,true);Policy apply(m.ports());
        expect(apply.scan()["ok"]==true&&m.writes==1,"invalid restore sample starts with owned device");
        auto ports=m.ports();const auto originalRead=ports.read;unsigned ordinal=0;
        ports.read=[&](const Json& item,Json& value,std::string& error){
            if(!originalRead(item,value,error))return false;
            if(++ordinal==invalidRead)value=nullptr;
            return true;
        };
        Policy off(ports);const auto failed=off.restore();
        const auto* stage=invalidRead==1?"observeRead":invalidRead==2?"prewriteRead":"readback";
        expect(failed["ok"]==false&&failed["status"]["restorePending"]==1&&m.disk["entries"][0]["owned"]==true,
            "invalid restore sample must retain ownership");
        expect(failed["restoreFailureStages"][stage]==1&&m.writes==(invalidRead==3?2u:1u),
            "invalid restore sample is reported at its own read stage and grants no new write");
        Policy retry(m.ports());expect(retry.restore()["ok"]==true&&m.writes==2&&m.current[device["key"]]==true,
            "a later valid restore settles the recorded baseline without duplicate writes");
    }
    for(const bool readbackKnown:{true,false}) {
        Memory m;m.add(device,true);Policy p(m.ports());
        expect(p.scan()["ok"]==true&&m.writes==1,"restore acknowledgement fixture owns one device change");
        m.failWriteCount=1;m.effectOnWriteFailure=true;
        if(!readbackKnown)m.failReadAt=m.reads+3;
        const auto restored=p.restore();
        expect(m.writes==2&&m.current[device["key"]]==true&&restored["restoreFailureStages"]["write"]==1,
            "restore failure counter survives a command that changed the device");
        expect(restored["ok"]==readbackKnown&&restored["status"]["restorePending"]==(readbackKnown?0:1)&&
            m.disk["entries"][0]["owned"]==!readbackKnown,
            "failed restore command settles only when exact readback confirms baseline");
    }
    {
        Memory m;m.add(ac,2u);m.failWriteCount=1;m.effectOnWriteFailure=true;Policy p(m.ports());
        expect(p.scan()["ok"]==false&&m.current[ac["key"]]==0,"failed command with side effect not claimed successful");
        expect(p.restore()["ok"]==true&&m.current[ac["key"]]==2,"failed command side effect can be restored");
    }
    {
        Memory m;m.add(device,true);m.mismatch=true;Policy p(m.ports());const auto r=p.scan();
        expect(r["ok"]==false&&r["status"]["devices"]==0,"exit success without matching readback fails");
        expect(r["status"]["lastError"]=="readback-mismatch","readback mismatch reason retained");
        m.mismatch=false;expect(p.scan()["ok"]==true,"readback mismatch retryable");
    }
    {
        Memory m;m.add(device,true);m.failReadAt=3;Policy p(m.ports());const auto r=p.scan();
        expect(r["ok"]==false&&m.current[device["key"]]==false,"readback unavailable leaves recovery intent");
        Policy again(m.ports());expect(again.restore()["ok"]==true,"unreadable post-write result retryable on OFF");
    }
    {
        Memory m;m.add(device,true);m.raceReadAt=2;m.raceValue=false;Policy p(m.ports());p.scan();
        expect(m.writes==0&&m.disk["entries"][0]["owned"]==false,"prewrite race preserves external state and relinquishes claim");
    }
    {
        Memory m;m.add(device,true);
        auto ports=m.ports();const auto read=ports.read;
        ports.read=[&](const Json& item,Json& value,std::string& error){
            if(!read(item,value,error))return false;
            if(m.reads==2)value=nullptr;
            return true;
        };
        Policy p(ports);const auto scan=p.scan();
        expect(scan["ok"]==false&&m.writes==0&&m.disk["entries"][0]["owned"]==true&&
            scan["status"]["lastError"]=="prewrite-read: invalid-state",
            "invalid prewrite state preserves durable ownership without writing");
        Policy retry(m.ports());
        expect(retry.restore()["ok"]==true&&m.writes==0&&m.current[device["key"]]==true,
            "fresh OFF settles the uncertain prewrite state using the original baseline");
    }
    {
        Memory m;m.add(ac,2u);Policy p(m.ports());p.scan();m.raceReadAt=m.reads+2;m.raceValue=1u;
        p.restore();expect(m.writes==1&&m.current[ac["key"]]==1,"restore rechecks ownership after journal preparation");
    }
    for(const bool isDevice:{true,false}) {
        const auto& target=isDevice?device:ac;
        const Json baseline=isDevice?Json(true):Json(2u);
        Memory m;m.add(target,baseline);Policy p(m.ports());
        expect(p.scan()["ok"]==true&&m.writes==1,"prewrite baseline fixture owns one change");
        m.raceReadAt=m.reads+2;m.raceValue=baseline;
        const auto restored=p.restore();
        expect(restored["ok"]==true&&restored["status"]["restorePending"]==0&&m.writes==1&&
            restored["status"]["externalChanges"].empty()&&m.disk["entries"][0]["stage"]=="restored"&&
            m.disk["entries"][0]["owned"]==false,"baseline observed at final restore read settles without an external conflict or write");
    }
    {
        Memory m;m.add(device,true);m.readStep=180000;Policy p(m.ports());const auto r=p.scan();
        expect(r["ok"]==false&&m.writes==0,"shared deadline prevents late write");
    }
    {
        Memory m;m.add(ac,2u);m.collectComplete=false;m.collectionErrors.push_back({{"error","service enumeration denied"}});Policy p(m.ports());const auto r=p.scan();
        expect(r["ok"]==false&&m.current[ac["key"]]==0&&r["status"]["timers"]==1,"partial enumeration still applies independent safe subset");
        expect(r["status"]["failed"]==2,"collection failure and missing subset reported numerically");
    }
    {
        Memory m;m.protectedItems.push_back({{"name","ambiguous power ancestor"},{"reason","fail-safe"}});Policy p(m.ports());const auto r=p.scan();
        expect(r["status"]["protectedDevices"]==1&&m.writes==0,"protected-only discovery creates no mutation");
    }
    {
        Memory m;m.loadFails=true;m.add(device,true);Policy p(m.ports());expect(p.scan()["ok"]==false&&m.writes==0&&m.saves==0,"unreadable journal fails closed");
        m.loadFails=false;m.disk={{"schema",99}};Policy corrupt(m.ports());expect(corrupt.restore()["ok"]==false&&m.saves==0,"unsupported journal schema never overwritten");
    }
    {
        Memory m;m.add(device,true);m.candidates.push_back(device);Policy p(m.ports());const auto r=p.scan();
        expect(r["ok"]==false&&m.writes==1,"duplicate candidate rejected without duplicate write");
    }
    {
        Memory m;m.add(device,true);bool canceled=true;auto ports=m.ports();ports.canceled=[&](){return canceled;};Policy p(ports);
        expect(p.scan()["ok"]==false&&m.saves==0&&m.reads==0&&m.writes==0,"already canceled scan performs no port writes or reads");
    }
    {
        Memory m;auto ports=m.ports();bool revoked=false,entered=false;
        ports.canceled=[&]{return revoked;};
        ports.persistScanProgress=[&](const Json& next,std::string& error){
            const bool saved=ports.persist(next,error);
            revoked=saved;return saved;
        };
        ports.collect=[&](Json&,Json&,Json&,std::string&){entered=true;return true;};
        Policy p(ports);const auto result=p.scan();
        expect(revoked&&result["ok"]==false&&m.disk["scanInProgress"]==true,"revoked scan keeps its durable interruption marker");
        expect(!entered&&!m.reads&&!m.writes,"revocation during scan marker commit prevents collection");
    }
    {
        Memory m;m.add(device,true);bool canceled=false;auto ports=m.ports();ports.canceled=[&](){return canceled;};const auto persist=ports.persist;
        ports.persist=[&](const Json& j,std::string& e){const bool ok=persist(j,e);if(ok&&!j["entries"].empty()&&j["entries"][0]["stage"]=="prepared")canceled=true;return ok;};
        Policy p(ports);expect(p.scan()["ok"]==false&&m.writes==0&&m.reads==1,"cancellation after durable intent blocks prewrite read and write");
        expect(m.disk["entries"][0]["baseline"]==true&&m.disk["entries"][0]["owned"]==true,"canceled intent preserves original baseline");
        Policy restarted(m.ports());
        expect(restarted.status()["phase"]=="partial"&&restarted.status()["failed"].get<unsigned>()>0,"interrupted scan marker survives restart without false applied status");
        expect(restarted.restore()["ok"]==true&&m.writes==0,"unexecuted canceled intent releases on baseline equality");
    }
    {
        Memory m;m.add(device,true);bool canceled=false;auto ports=m.ports();ports.canceled=[&](){return canceled;};const auto write=ports.write;
        ports.write=[&](const Json& j,const Json& v,std::string& e){const bool ok=write(j,v,e);canceled=true;return ok;};
        Policy p(ports);const auto r=p.scan();
        expect(r["ok"]==false&&m.writes==1&&m.reads==2,"cancellation after mutation stops readback and further work");
        expect(m.disk["entries"][0]["stage"]=="prepared"&&r["status"]["restorePending"]==1,"cancellation retains uncertain side effect as recovery intent");
        Policy restarted(m.ports());expect(restarted.restore()["ok"]==true&&m.current[device["key"]]==true,"next authorized OFF restores canceled side effect");
    }
    {
        Memory m;
        m.add(device,true);
        Policy initial(m.ports());
        expect(initial.scan()["ok"]==true,"revoked restore fixture starts with an owned change");
        bool canceled=false;
        auto ports=m.ports();
        const auto read=ports.read;
        const auto readback=m.reads+3;
        ports.canceled=[&] {return canceled;};
        ports.read=[&](const Json& item,Json& value,std::string& error) {
            const bool ok=read(item,value,error);
            if(m.reads!=readback)return ok;
            canceled=true;
            error="operation-canceled";
            return false;
        };
        Policy restore(ports);
        const auto result=restore.restore();
        expect(result["ok"]==false&&result["restoreFailureStages"]["stop"]=="canceled-or-deadline"&&
            result["restoreFailureStages"]["readback"]==0&&result["status"]["lastError"]=="restore-canceled-or-deadline",
            "revoked readback ends restore without charging a target readback failure");
        expect(m.writes==2&&m.reads==readback&&m.disk["entries"][0]["stage"]=="restore-prepared"&&
            result["status"]["restorePending"]==1,"revoked readback leaves uncertain restore debt intact");
        Policy restarted(m.ports());
        expect(restarted.restore()["ok"]==true&&m.writes==2,"fresh read settles already restored debt without a repeated write");
    }
    {
        Memory m;m.add(ac,static_cast<std::uint64_t>(~std::uint64_t{0}));Policy p(m.ports());
        expect(p.scan()["ok"]==false&&m.writes==0,"out-of-DWORD timer baseline rejected without truncation");
    }
    {
        Memory m;const auto fan=item("PROCESS\nYeManFanHost.exe","software",Json::array({"AWAYMODE","DISPLAY","SYSTEM"}));
        auto target=fan;target["target"]={{"type","PROCESS"},{"name","YeManFanHost.exe"}};m.add(target,Json::array());Policy p(m.ports());const auto r=p.scan();
        expect(r["ok"]==true&&m.writes==0&&m.reads==0,"exact YMCC fan process excluded before any request snapshot or write");
        expect(r["status"]["protectedDevices"]==0&&r["status"]["software"]==0&&r["status"]["protectedSoftwareDetails"].size()==1,"fan software skip never inflates device protection counts");
        expect(m.disk["protectedSoftware"][0]["reason"]=="ymcc-fanhost-owner","fan skip preserved in required journal");
        expect(ymcc::staticwake::fanHostProcessName("YEMANFANHOST.EXE")&&!ymcc::staticwake::fanHostProcessName("OtherFan.exe")&&!ymcc::staticwake::fanHostProcessName("YeManFanHost.exe.bak"),"fan exclusion is exact case-insensitive basename only");
    }
    // Reverse-check parameterization of the original ownership scenario:
    // a transient read failure must not erase proof of prior successful apply.
    for(const auto& candidate:std::vector<Json>{device,ac,software}) {
        const auto kind=candidate["kind"].get<std::string>();
        const Json baseline=kind=="devices"?Json(true):(kind=="timers"?Json(2u):Json::array());
        Memory m;m.add(candidate,baseline);Policy p(m.ports());expect(p.scan()["ok"]==true,"reverse prior successful application");
        const auto writes=m.writes;m.failReadAt=m.reads+1;
        expect(p.scan()["ok"]==false,"reverse transient read failure remains visible");
        m.current[candidate["key"]]=baseline; // External edit after that failed observation.
        Policy restarted(m.ports());const auto r=restarted.scan();
        expect(m.writes==writes&&m.current[candidate["key"]]==baseline,"prior successful apply survives read failure and never overwrites external baseline");
        expect(r["ok"]==false&&m.disk["entries"][0]["owned"]==false&&m.disk["entries"][0]["stage"]=="external-change","reverse external edit relinquishes ownership and reports conflict");
        expect(restarted.restore()["ok"]==true&&m.writes==writes,"reverse OFF preserves externally edited baseline");
    }
    // CPU-cost checks use actual snapshot-load counters, with the existing
    // ownership/readback/cancellation assertions above unchanged.
    for(const auto& kind:std::vector<std::string>{"software","devices"}) {
        const Json expected=kind=="software"?Json::array({"AWAYMODE","DISPLAY","SYSTEM"}):Json(false);
        Memory m;for(unsigned i=0;i<64;++i)m.add(item(kind+std::to_string(i),kind,expected),expected);
        Memory uncached;for(const auto& candidate:m.candidates)uncached.add(candidate,expected);
        Policy baselinePolicy(uncached.ports());const auto baselineResult=baselinePolicy.scan();
        Policy p(m.snapshotPorts());const auto r=p.scan();
        expect(baselineResult["ok"]==true&&uncached.reads==64&&uncached.writes==0,"same-input uncached 64-item baseline executes 64 reads");
        expect(r["ok"]==true&&m.writes==0,"snapshot unchanged batch never mutates");
        expect(m.snapshotLoads==1&&m.reads==1&&m.observations==64,"64 unchanged observations use one actual snapshot load");
        const auto saves=m.saves;expect(p.scan()["ok"]==true&&m.snapshotLoads==2,"new scan invalidates observations even with unchanged epoch");
        expect(m.saves-saves<=3,"snapshot scan retains no-per-item unchanged journal flush optimization");
    }
    for(const auto& kind:std::vector<std::string>{"software","devices"}) {
        const Json expected=kind=="software"?Json::array({"AWAYMODE","DISPLAY","SYSTEM"}):Json(false);
        const Json baseline=kind=="software"?Json::array():Json(true);
        Memory m;for(unsigned i=0;i<32;++i)m.add(item(kind+std::to_string(i),kind,expected),baseline);
        Memory uncached;for(const auto& candidate:m.candidates)uncached.add(candidate,baseline);
        Policy baselinePolicy(uncached.ports());const auto baselineResult=baselinePolicy.scan();
        Policy p(m.snapshotPorts());const auto r=p.scan();
        expect(baselineResult["ok"]==true&&uncached.reads==96&&uncached.writes==32,"same-input uncached 32-item mutation baseline executes 96 reads");
        expect(r["ok"]==true&&m.writes==32,"snapshot mutation batch still applies each item once");
        expect(m.snapshotLoads==65&&m.reads==65,"32 writes retain 64 fresh prewrite/readback loads plus first observation");
        const auto loads=m.snapshotLoads;
        expect(p.restore()["ok"]==true&&m.writes==64,"snapshot-enabled ports restore exact baselines");
        expect(m.snapshotLoads-loads==(kind=="software"?64u:96u),
            "OFF uses two fresh reads per software item and retains three per device");
    }
    {
        Memory m;const auto first=item("first","software",software["expected"]),second=item("second","software",software["expected"]);
        m.add(first,first["expected"]);m.add(second,Json::array());auto ports=m.snapshotPorts();const auto persist=ports.persist;
        ports.persist=[&](const Json& j,std::string& e){const bool ok=persist(j,e);if(ok)for(const auto& record:j["entries"])if(record["key"]=="second"&&record["stage"]=="prepared")m.current["second"]=Json::array({"SYSTEM"});return ok;};
        Policy p(ports);const auto r=p.scan();
        expect(r["ok"]==false&&m.writes==0&&m.current["second"]==Json::array({"SYSTEM"}),"cached baseline never authorizes overwriting fresh external change");
        expect(m.snapshotLoads==2&&m.disk["entries"][1]["owned"]==false,"mandatory fresh prewrite load detects race after durable intent");
    }
    {
        Memory m;m.add(software,Json::array());bool canceled=false;auto ports=m.snapshotPorts();const auto write=ports.write;
        ports.canceled=[&](){return canceled;};ports.write=[&](const Json& a,const Json& b,std::string& e){const bool ok=write(a,b,e);canceled=true;return ok;};
        Policy p(ports);const auto r=p.scan();
        expect(r["ok"]==false&&m.writes==1&&m.snapshotLoads==2,"snapshot caching never reads back or continues after write-side cancellation");
        expect(m.disk["entries"][0]["stage"]=="prepared"&&m.disk["entries"][0]["owned"]==true,"snapshot cancellation retains original durable recovery intent");
        Policy restarted(m.snapshotPorts());expect(restarted.restore()["ok"]==true&&m.current[software["key"]].empty(),"canceled cached scan remains recoverable by fresh OFF");
    }
    {
        Memory m;for(unsigned i=0;i<64;++i)m.add(item("sw"+std::to_string(i),"software",software["expected"]),software["expected"]);
        m.failReadAt=1;Policy p(m.snapshotPorts());const auto r=p.scan();
        expect(r["ok"]==false&&r["status"]["failed"]==64&&m.snapshotLoads==1&&m.writes==0,"one failed snapshot is reported for all affected items without 64 command attempts");
        expect(p.scan()["ok"]==true&&m.snapshotLoads==2,"next explicit operation retries failed snapshot instead of retaining failure cache");
    }
    {
        using Cache=ymcc::staticwake::ObservationCache<unsigned>;Cache cache;unsigned loads=0;std::string error;
        const auto load=[&](unsigned& value,std::string&){value=++loads;return true;};
        for(unsigned i=0;i<64;++i)if(!cache.observe(100,load,error))throw std::runtime_error("snapshot cache failed");
        expect(loads==1&&cache.value()==1,"production cache serves at most 64 bounded observations");
        expect(cache.observe(100,load,error)&&loads==2,"65th observation must reload");
        expect(cache.observe(1100,load,error)&&loads==3,"1000ms age limit must reload");
        expect(cache.observe(50,load,error)&&loads==4,"clock regression cannot reuse observation");
        expect(cache.refresh(50,load,error)&&loads==5,"fresh prewrite/readback API never hits observation cache");
        cache.invalidate();expect(cache.observe(50,load,error)&&loads==6,"write or operation invalidation always forces reload");
    }
    {
        Memory m;m.add(software,Json::array());m.readStep=180000;Policy p(m.snapshotPorts());
        expect(p.scan()["ok"]==false&&m.writes==0&&m.snapshotLoads==1,"observation load still shares original 180-second budget");
    }
    {
        using Receipts=ymcc::staticwake::OperationReceipts;Receipts receipts;
        const auto unknown=receipts.get("missing");
        expect(unknown==Json({{"requestId","missing"},{"action",""},{"state","unknown"}}),"missing receipt has explicit unknown state without ok");
        for(const auto& id:std::vector<std::string>{"",std::string(97,'a'),std::string(4096,'a'),"a b","a/b","a.b","a\nb",std::string("a\0b",3),std::string(1,static_cast<char>(0x80)),std::string("\xc3\xa9",2)}) {
            expect(!Receipts::validRequestId(id)&&!receipts.begin(id,"scan"),"invalid or empty receipt ID explicitly rejects admission");
            expect(!receipts.complete(id,"scan",true)&&receipts.get(id)==Json({{"requestId",""},{"action",""},{"state","unknown"}}),"invalid receipt ID cannot complete or produce success evidence");
        }
        for(const auto& action:std::vector<std::string>{"","Scan","restore ","status"})
            expect(!Receipts::validAction(action)&&!receipts.begin("valid",action)&&!receipts.complete("valid",action,true),"only exact scan and restore actions are accepted");
        expect(receipts.get("valid")["state"]=="unknown","rejected action reserves no ID");
        const std::string maxId=std::string(90,'a')+"AZ09-_";
        expect(Receipts::validRequestId(maxId)&&receipts.begin(maxId,"scan"),"96-byte ASCII ID including uppercase digits dash underscore is accepted");
        expect(!receipts.begin(maxId,"scan")&&!receipts.begin(maxId,"restore"),"running ID rejects replay across both actions");
        expect(receipts.get(maxId)==Json({{"requestId",maxId},{"action","scan"},{"state","running"}}),"running receipt never exposes ok");
        expect(!receipts.complete(maxId,"restore",true)&&!receipts.complete("missing","scan",true),"wrong action or unknown ID cannot finish a running request");
        const auto& view=receipts;
        for(unsigned i=0;i<32;++i)expect(view.get(maxId)["state"]=="running"&&!view.get(maxId).contains("ok"),"repeated status reads never unlock an unfinished request");
        expect(receipts.complete(maxId,"scan",false),"explicit failed operation still completes");
        const auto failed=receipts.get(maxId);
        expect(failed==Json({{"requestId",maxId},{"action","scan"},{"state","completed"},{"ok",false}}),"failed completion retains boolean false");
        expect(!receipts.complete(maxId,"scan",true)&&!receipts.complete(maxId,"restore",true)&&receipts.get(maxId)==failed,"duplicate or mismatched completion cannot overwrite failure");
        expect(!receipts.begin(maxId,"scan")&&!receipts.begin(maxId,"restore"),"completed ID remains protected from replay");
        auto detached=receipts.get(maxId);detached["ok"]=true;
        expect(receipts.get(maxId)==failed,"returned JSON is an independent snapshot");
        expect(receipts.begin("a","restore")&&receipts.begin("A","scan")&&receipts.complete("a","restore",true),"IDs remain case-sensitive and restore completes");
        expect(receipts.get("a")==Json({{"requestId","a"},{"action","restore"},{"state","completed"},{"ok",true}})&&receipts.get("A")["state"]=="running","matching completion leaves other request running");
    }
    {
        ymcc::staticwake::OperationReceipts receipts;
        for(unsigned i=0;i<16;++i)expect(receipts.begin("running-"+std::to_string(i),"scan"),"all sixteen running receipt slots admit");
        expect(!receipts.begin("overflow","restore")&&receipts.get("overflow")["state"]=="unknown","sixteen running records reject overflow without admitting it");
        expect(!receipts.complete("running-7","restore",true)&&!receipts.begin("overflow","scan"),"wrong action cannot free capacity or unlock a running request");
        for(unsigned i=0;i<16;++i)expect(receipts.get("running-"+std::to_string(i))["state"]=="running","capacity pressure never evicts running requests");
        expect(receipts.complete("running-9","scan",false)&&receipts.complete("running-2","scan",true),"completion order differs from admission order");
        expect(receipts.get("running-9")["ok"]==false&&!receipts.begin("running-9","restore"),"completed failure lookup and replay leave oldest completion unchanged");
        expect(receipts.begin("overflow","restore")&&receipts.get("running-9")["state"]=="unknown"&&!receipts.get("running-9").contains("ok"),"full table evicts oldest completed record even when it failed");
        expect(receipts.get("running-2")["state"]=="completed"&&receipts.get("running-0")["state"]=="running","newer completed and oldest running records survive eviction");
        expect(!receipts.complete("running-9","scan",true)&&!receipts.complete("running-2","scan",false),"evicted and already completed IDs cannot be completed again");
        expect(receipts.begin("next","scan")&&receipts.get("running-2")["state"]=="unknown","next admission evicts the next oldest completion");
        expect(!receipts.begin("extra","scan")&&receipts.get("overflow")["state"]=="running","table returns to sixteen running records without false unlock");
    }
    {
        ymcc::staticwake::OperationReceipts receipts;std::atomic<unsigned> ready{0},admitted{0};std::atomic<bool> start{false};
        const auto race=[&](){++ready;while(!start.load())std::this_thread::yield();if(receipts.begin("shared","scan"))++admitted;};
        std::thread first(race),second(race);while(ready.load()!=2)std::this_thread::yield();start=true;first.join();second.join();
        expect(admitted.load()==1&&receipts.get("shared")["state"]=="running","concurrent duplicate admission has exactly one owner");
        bool completed=false;Json observed;
        std::thread worker([&](){completed=receipts.complete("shared","scan",false);}),reader([&](){observed=receipts.get("shared");});worker.join();reader.join();
        expect(completed&&((observed["state"]=="running"&&!observed.contains("ok"))||(observed["state"]=="completed"&&observed["ok"]==false)),"concurrent status sees a complete running or completed snapshot");
        expect(receipts.get("shared")["state"]=="completed"&&receipts.get("shared")["ok"]==false,"worker completion becomes visible after join");
    }
    // Same production circuit/cache consumed by explicit global-failure ports.
    // Slow loads advance the clock inside the loader, including >= original TTL.
    for(const unsigned delay:std::vector<unsigned>{0,999,1000,2500}) {
        Memory m;for(unsigned i=0;i<68;++i)m.add(item("slow"+std::to_string(i),"software",software["expected"]),Json::array());
        m.readStep=delay;m.failReadAt=1;auto ports=m.snapshotPorts(true);
        const Json mismatch={{"reason","duplicate-caller"},{"line",3},{"section","PROCESS"},
            {"nonAscii",false},{"registryNames",1},{"matchedRows",1}};
        if(delay==999)ports.softwareSnapshotFailure=[&](ymcc::staticwake::SoftwareSnapshotFailure& failure){
            if(!m.softwareCircuit.failure(failure))return false;
            failure.error="override-name-evidence-ambiguous-or-mismatched";
            failure.nameMismatch=mismatch;
            return true;
        };
        Policy p(ports);const auto r=p.scan();
        expect(r["ok"]==false&&r["status"]["phase"]=="partial"&&m.writes==0,"global snapshot failure cannot be reported as applied or authorize writes");
        expect(m.softwareLoads==1&&m.reads==1&&m.observations==1,"one slow global failure stops all remaining software reads in this operation");
        expect(m.disk["scanErrors"].size()==1&&m.saves==5,"one global failure is aggregated once without per-caller journal flushes");
        const auto& error=m.disk["scanErrors"][0];
        expect(delay==999?error.at("nameMismatchV1")==mismatch:!error.contains("nameMismatchV1"),
            "only the failing override snapshot retains its classification in the existing journal");
        expect(error["scope"]=="global-software-snapshot"&&error["queryAttempts"]==1&&error["planned"]==68,"global snapshot scope and actual query attempts are distinct from candidate failures");
        expect(error["affected"]==68&&error["visited"]==1&&error["unvisited"]==67&&error["coverage"]=="UNKNOWN"&&!error["writeFailuresClaimed"].get<bool>(),"global aggregate truthfully labels affected and unvisited coverage UNKNOWN");
        expect(r["status"]["failed"]==1&&r["status"]["software"]==0&&!m.disk["scanInProgress"].get<bool>(),"completed partial has one failure record and no fictional successful software entries");
        m.tick+=100000;Json value;std::string why;auto stillSameOperation=m.snapshotPorts(true);
        expect(!stillSameOperation.read(m.candidates[0],value,why)&&m.softwareLoads==1,"TTL expiration does not reopen a tripped global circuit inside the operation");
        // Fresh new Policy calls beginOperation; old partial journal is preserved.
        m.readStep=0;Policy retry(m.snapshotPorts(true));
        expect(retry.scan()["ok"]==true&&m.writes==68&&m.disk["scanErrors"].empty(),"next independent scan retries global snapshot and can recover normally");
    }
    {
        Memory m;
        m.add(item("shared","devices",false),false);
        m.candidates.push_back(item("shared","software",software["expected"]));
        auto malformed=item("second","software",software["expected"]);
        malformed.erase("target");
        m.candidates.push_back(malformed);
        m.add(item("second","software",software["expected"]),Json::array());
        m.candidates.push_back(item("second","software",software["expected"]));
        m.failReadAt=2;
        Policy p(m.snapshotPorts(true));const auto r=p.scan();
        const auto& errors=m.disk["scanErrors"];
        expect(!r.at("ok").get<bool>()&&m.reads==2&&m.writes==0&&errors.size()==4,
               "invalid rows do not consume a key and duplicate rows never reach a read");
        expect(errors[0]["error"]=="invalid-or-duplicate-candidate"&&errors[1]["error"]=="invalid-or-duplicate-candidate"&&
               errors[3]["error"]=="invalid-or-duplicate-candidate","duplicate errors stay in candidate order across circuit stop");
        expect(errors[2]["firstAffectedKey"]=="second"&&errors[2]["planned"]==2&&errors[2]["visited"]==1&&errors[2]["unvisited"]==1,
               "distinct software coverage counts a key also held by a device");
    }
    for(const unsigned delay:std::vector<unsigned>{0,999,1000,2500}) {
        Memory m;for(unsigned i=0;i<68;++i)m.add(item("success"+std::to_string(i),"software",software["expected"]),software["expected"]);
        m.readStep=delay;Policy p(m.snapshotPorts(true));const auto r=p.scan();
        expect(r["ok"]==true&&m.writes==0,"successful snapshot circuit adds no mutation");
        expect(m.softwareLoads==(delay<1000?2u:68u),"successful data still expires at original 1000ms or 64-use limit");
    }
    {
        Memory m;for(unsigned i=0;i<3;++i)m.add(item("ordinary"+std::to_string(i),"software",software["expected"]),Json::array());
        m.failReadAt=1;Policy p(m.ports());const auto r=p.scan();
        expect(r["ok"]==false&&m.writes==2&&m.reads==7,"unclassified per-item read failure does not suppress unrelated software items");
        expect(m.disk["scanErrors"].size()==1&&!m.disk["scanErrors"][0].contains("scope"),"ordinary item failure is not mislabeled global snapshot failure");
    }
    {
        Memory m;for(unsigned i=0;i<3;++i)m.add(item("write-fail"+std::to_string(i),"software",software["expected"]),Json::array());
        m.failWriteCount=1;Policy p(m.snapshotPorts(true));const auto r=p.scan();
        expect(r["ok"]==false&&m.writes==3&&m.current["write-fail1"]==software["expected"],"ordinary setting-command failure does not trip global read circuit");
        ymcc::staticwake::SoftwareSnapshotFailure failure;expect(!m.softwareCircuit.failure(failure),"only actual snapshot load failure closes the software category");
    }
    for(const unsigned failureRead:std::vector<unsigned>{2,3}) {
        Memory m;const auto a=item("pending-a","software",software["expected"]),b=item("pending-b","software",software["expected"]);
        m.add(a,Json::array());m.add(b,Json::array());m.failReadAt=failureRead;m.readStep=1000;
        Policy p(m.snapshotPorts(true));const auto r=p.scan();
        expect(r["ok"]==false&&m.writes==(failureRead==3?1u:0u)&&m.softwareLoads==failureRead,"fresh prewrite or readback failure stops subsequent software writes");
        expect(m.disk["entries"].size()==1&&m.disk["entries"][0]["owned"]==true&&m.disk["entries"][0]["stage"]=="prepared"&&r["status"]["restorePending"]==1,"global fresh-read failure retains durable intent and ownership");
        expect(m.disk["scanErrors"][0]["phase"]==(failureRead==2?"scan-prewrite":"scan-readback"),"global failure receipt preserves exact prewrite/readback phase");
        Policy off(m.snapshotPorts(true));expect(off.restore()["ok"]==true&&m.current["pending-a"].empty()&&m.current["pending-b"].empty(),"fresh independent OFF settles uncertain intent without touching unvisited item");
    }
    {
        Memory m;for(unsigned i=0;i<3;++i)m.add(item("owned"+std::to_string(i),"software",software["expected"]),Json::array());
        Policy on(m.snapshotPorts(true));expect(on.scan()["ok"]==true,"restore circuit scenario first applies normally");
        const auto writes=m.writes,loads=m.softwareLoads;m.failReadAt=m.reads+1;m.readStep=2500;
        Policy off(m.snapshotPorts(true));const auto r=off.restore();
        expect(r["ok"]==false&&r["status"]["phase"]=="restore-pending"&&r["status"]["restorePending"]==3,"global OFF read failure never relinquishes owned records");
        expect(m.writes==writes&&m.softwareLoads-loads==1&&m.disk["scanErrors"].size()==1,"OFF global failure is one fresh query and one aggregate, without repeated commands");
        expect(r.at("restoreFailureStages").at("observeRead")==0&&r.at("restoreFailureStages").at("prewriteRead")==1&&
            m.disk["scanErrors"][0]["phase"]=="restore-prewrite"&&r.at("restoreFailureStages").at("softwareSkippedAfterSnapshotFailure")==2&&
            r.at("restoreFailureStages").at("write")==0,"snapshot failure counts one attempted prewrite read, two skipped items and no failed writes");
        m.current["owned1"]=Json::array({"SYSTEM"});m.readStep=0;Policy retry(m.snapshotPorts(true));
        expect(retry.restore()["ok"]==true&&m.current["owned1"]==Json::array({"SYSTEM"})&&m.current["owned0"].empty()&&m.current["owned2"].empty(),"next OFF retries freshly and preserves independent external edit");
    }
    {
        Memory m;
        for(unsigned i=0;i<70;++i)m.add(item("bulk-off-"+std::to_string(i),"software",software["expected"]),Json::array());
        Policy on(m.snapshotPorts(true));expect(on.scan()["ok"]==true,"large restore fixture establishes owned changes");
        const auto loads=m.softwareLoads,writes=m.writes;
        const auto started=m.tick;
        m.readStep=1000;
        Policy off(m.snapshotPorts(true));const auto result=off.restore(180000,false);
        expect(result["ok"]==true&&result["status"]["restorePending"]==0&&m.softwareLoads-loads==140&&m.writes-writes==70&&
            m.tick-started==140000,"seventy owned overrides require exactly one live guard and one readback each within the original modeled deadline");
    }
    for(const Json& external: {Json::array({"SYSTEM"}),Json::array()}){
        Memory m;m.add(software,Json::array());Policy on(m.snapshotPorts(true));
        expect(on.scan()["ok"]==true,"post-prepare edit fixture establishes owned change");
        auto ports=m.snapshotPorts(true);const auto persist=ports.persist;
        ports.persist=[&](const Json& next,std::string& e){
            const bool ok=persist(next,e);
            if(ok&&next["entries"][0]["stage"]=="restore-prepared")m.current[software["key"]]=external;
            return ok;
        };
        const auto writes=m.writes,loads=m.softwareLoads;
        Policy off(std::move(ports));const auto result=off.restore();
        expect(result["ok"]==true&&m.writes==writes&&m.softwareLoads-loads==1&&m.current[software["key"]]==external&&
            m.disk["entries"][0]["stage"]==(external.empty()?"restored":"external-change"),
            "fresh compare after preparation preserves external edit and distinguishes external baseline restoration without writing");
    }
    {
        Memory m;const auto a=item("global","software",software["expected"]);m.add(a,Json::array());m.add(ac,2u);m.add(device,true);m.failReadAt=1;m.readStep=2500;
        Policy p(m.snapshotPorts(true));const auto r=p.scan();
        expect(r["ok"]==false&&m.current["global"].empty()&&m.current[ac["key"]]==0&&m.current[device["key"]]==false,"software global failure leaves independent timer/device subset eligible");
    }
    {
        Memory m;m.add(software,Json::array());m.failReadAt=1;m.readStep=2500;bool canceled=false;
        auto ports=m.snapshotPorts(true);const auto observe=ports.observe;ports.canceled=[&](){return canceled;};
        ports.observe=[&](const Json& a,Json& b,std::string& e){const bool ok=observe(a,b,e);canceled=true;return ok;};
        Policy p(ports);const auto r=p.scan();
        expect(r["ok"]==false&&m.writes==0&&m.softwareLoads==1&&m.disk["scanInProgress"]==true&&r["status"]["lastError"]=="scan-canceled-or-deadline","cancel after slow global failure stops further access and keeps incomplete marker");
    }
    {
        Memory m;m.add(software,Json::array());m.failReadAt=1;m.readStep=180000;Policy p(m.snapshotPorts(true));const auto r=p.scan();
        expect(r["ok"]==false&&m.writes==0&&m.softwareLoads==1&&m.tick==180100,"slow global failure never extends original operation budget or writes after expiry");
    }
    return checks;
}
inline unsigned circuitEvidenceTests() {
    unsigned checks=0;
    const auto expect=[&](bool ok,const char* name){++checks;if(!ok)throw std::runtime_error(std::string("STATIC_WAKE_CHECK_FAILED: ")+name);};
    {
        using ymcc::staticwake::native::parseOverrides;
        std::unordered_set<std::string> callers;
        std::string output="\r\n [PROCESS]\r\n",error;
        for(unsigned i=0;i<1263;++i){
            const auto name="game "+std::to_string(i)+".exe";
            callers.insert("PROCESS\n"+name);
            output+="  "+name+" SYSTEM DISPLAY AWAYMODE\t\r\n";
        }
        output+="[SERVICE]\n[DRIVER]";
        std::map<std::string,Json> result;
        unsigned checksMade=0;
        const auto allowed=[&](std::string&){++checksMade;return true;};
        expect(parseOverrides(output,result,error,&callers,allowed)&&result.size()==callers.size()&&
            result.at("PROCESS\ngame 1262.exe")==Json::array({"AWAYMODE","DISPLAY","SYSTEM"}),
            "full override snapshot keeps all names and normalized flags");
        const auto completeChecks=checksMade;
        expect(completeChecks==41,"1267 raw lines use bounded checks and a final commit check");
        for(unsigned stopAt:{1u,2u,completeChecks}){
            checksMade=0;result.clear();
            const auto current=[&](std::string& why){
                if(++checksMade<stopAt)return true;
                why="operation-canceled";return false;
            };
            expect(!parseOverrides(output,result,error,&callers,current)&&error=="operation-canceled"&&
                checksMade==stopAt&&result.empty(),"canceled parser cannot commit partial software targets");
        }
        checksMade=0;
        expect(!parseOverrides(output+"\n[DRIVER]",result,error,&callers,allowed)&&
               error=="override-sections-unsupported-or-duplicate"&&result.empty(),
               "late invalid override section cannot publish a prefix");
        expect(!parseOverrides("[PROCESS]\nunknown SYSTEM\n[SERVICE]\n[DRIVER]",result,error,&callers,allowed)&&
               error=="override-name-evidence-ambiguous-or-mismatched"&&result.empty(),
               "CLI callers still require independent name evidence");
        callers={"PROCESS\nmixed case.exe","SERVICE\nagent system","DRIVER\n驱动abc"};
        const std::string mixed="[PROCESS]\nMiXeD Case.EXE  SYSTEM\tDISPLAY AWAYMODE\n"
                                "[SERVICE]\nAgent SYSTEM DISPLAY\n[DRIVER]\n驱动ABC SYSTEM";
        expect(parseOverrides(mixed,result,error,&callers,allowed)&&result.size()==3&&
            result.at("PROCESS\nmixed case.exe")==Json::array({"AWAYMODE","DISPLAY","SYSTEM"})&&
            result.at("SERVICE\nagent system")==Json::array({"DISPLAY"})&&
            result.at("DRIVER\n驱动abc")==Json::array({"SYSTEM"}),
            "mixed-case aliases and Unicode preserve flag-like suffixes in confirmed names");
        const auto previous=result;
        Json mismatch;
        callers.insert("SERVICE\nagent");
        expect(!parseOverrides(mixed,result,error,&callers,allowed,&mismatch)&&
            mismatch.at("reason")=="multiple-prefixes"&&mismatch.at("section")=="SERVICE"&&
            error=="override-name-evidence-ambiguous-or-mismatched"&&result==previous,
            "two legal prefix lengths must reject the whole snapshot without replacing prior results");
        callers={"PROCESS\nmixed.exe"};
        expect(!parseOverrides("[PROCESS]\nMixed.exe SYSTEM\nMIXED.EXE DISPLAY\n[SERVICE]\n[DRIVER]",
            result,error,&callers,allowed,&mismatch)&&mismatch.at("reason")=="duplicate-caller"&&
            error=="override-name-evidence-ambiguous-or-mismatched"&&result==previous,
            "case-equivalent duplicates cannot overwrite the first caller");
        expect(!parseOverrides("[PROCESS]\n未知.exe SYSTEM",result,error,&callers,allowed,&mismatch)&&
            mismatch==Json{{"reason","no-registry-match"},{"section","PROCESS"},{"line",2},
                {"registryNames",1},{"matchedRows",0},{"nonAscii",true}}&&result==previous,
            "name mismatch emits only bounded evidence, never a caller path");
        expect(!parseOverrides("[PROCESS]\nMixed.exe OTHER",result,error,&callers,allowed,&mismatch)&&
            mismatch.at("reason")=="no-recognized-flag"&&result==previous,
            "unknown override flag cannot authorize mutation");
        expect(parseOverrides("[PROCESS]\nMixed.exe SYSTEM\n[SERVICE]\n[DRIVER]",result,error,&callers,allowed,&mismatch)&&
            mismatch.is_null()&&result.size()==1,"new valid snapshot clears stale mismatch evidence");
    }
    // Same compiled consumer: evidence counts loader invocations, including
    // caller validation, never powercfg child processes or verified coverage.
    {
        ymcc::staticwake::SoftwareSnapshotCircuit circuit;
        unsigned loads=0,blockedLoads=0;std::string error="prior-caller-error";
        const Json empty={{"loadAttempts",0},{"stoppedOnGlobalFailure",false},
            {"attemptScope","loader-invocations-including-caller-validation;not-powercfg-process-count"}};
        const auto initial=circuit.evidence();
        expect(initial==empty&&loads==0&&error=="prior-caller-error","initial circuit evidence is read-only zero with no fabricated first failure");
        const auto success=[&](std::string& why){++loads;why="loader-success-note";return true;};
        expect(circuit.query(success,error)&&loads==1&&error.empty(),"first successful snapshot loader runs and clears old caller error");
        expect(circuit.query(success,error)&&loads==2&&error.empty(),"second successful query invokes loader again instead of caching success");
        auto twoExpected=empty;twoExpected["loadAttempts"]=2;
        const auto twice=circuit.evidence();
        expect(twice==twoExpected,"two successful loader invocations report exactly two attempts without a firstFailure");
        expect(circuit.evidence()==twice&&circuit.evidence()==twice&&loads==2,"repeated successful evidence reads do not load reset or mutate state");
        const auto firstFailure=[&](std::string& why){++loads;why="operation-one-global-failure";return false;};
        expect(!circuit.query(firstFailure,error)&&loads==3&&error=="operation-one-global-failure","first global failure is the third actual loader invocation");
        auto stoppedExpected=empty;stoppedExpected["loadAttempts"]=3;stoppedExpected["stoppedOnGlobalFailure"]=true;
        stoppedExpected["firstFailure"]="operation-one-global-failure";
        const auto stopped=circuit.evidence();
        expect(stopped==stoppedExpected,"stopped evidence retains exact attempt count scope and first global failure");
        error="new-caller-error";
        expect(!circuit.query([&](std::string& why){++blockedLoads;why="must-not-run";return true;},error)&&
            blockedLoads==0&&loads==3&&error=="operation-one-global-failure","query after global stop never executes loader or replaces first failure");
        auto localCopy=stopped;localCopy["firstFailure"]="caller-edited-copy";
        expect(circuit.evidence()==stopped&&circuit.evidence()==stopped&&loads==3&&blockedLoads==0,
            "repeated failure evidence and caller edits to a returned copy do not mutate circuit or increment attempts");
        expect(!twice.contains("ok")&&!twice.contains("success")&&!twice.contains("coverage")&&
            !stopped.contains("ok")&&!stopped.contains("success")&&!stopped.contains("coverage"),
            "loader evidence never claims operation success or verified software coverage");
        circuit.reset();
        expect(circuit.evidence()==empty&&loads==3&&!circuit.evidence().contains("firstFailure"),
            "operation reset restores zero evidence removes first failure and performs no load");
        error="operation-one-global-failure";
        const bool loaded=circuit.query(success,error);auto freshExpected=empty;freshExpected["loadAttempts"]=1;
        expect(loaded&&loads==4&&error.empty()&&circuit.evidence()==freshExpected,
            "new operation loads afresh and neither caches nor leaks previous operation error");
        const auto nextFailure=[&](std::string& why){++loads;why="operation-two-global-failure";return false;};
        expect(!circuit.query(nextFailure,error)&&loads==5&&error=="operation-two-global-failure",
            "next operation records its own first failure after its successful load");
        freshExpected["loadAttempts"]=2;freshExpected["stoppedOnGlobalFailure"]=true;freshExpected["firstFailure"]="operation-two-global-failure";
        expect(circuit.evidence()==freshExpected&&stopped["firstFailure"]=="operation-one-global-failure"&&initial==empty,
            "new operation evidence is isolated while earlier evidence snapshots retain original identity");
        for(const auto* reason:{"operation-canceled","operation-deadline-180s"}){
            circuit.reset();
            const auto stop=[&](std::string& why){why=reason;return false;};
            expect(!circuit.query(stop,error)&&error==reason,"retired snapshot must stop immediately");
            const auto retired=circuit.evidence();
            expect(retired.at("loadAttempts")==1&&retired.at("stoppedOnGlobalFailure")==false&&
                   !retired.contains("firstFailure")&&retired.at("operationStop")==reason,
                   "retirement was recorded as a global software snapshot failure");
            expect(!circuit.query(success,error)&&error==reason&&loads==5&&circuit.evidence()==retired,
                   "retired operation launched a second snapshot");
        }
    }
    return checks;
}
// Same production run body and Policy, with fake uptime and machine ownership.
// The process-local mutex is uncontended; no recursive-lock scenario is used.
namespace native_run_evidence_fixture {
static Memory* operationMemory=nullptr;
static bool allowMachine=true;
static DWORD machineWait=0;
static bool simulateMachineContention=false;
static std::timed_mutex inProcess;
static ULONGLONG runTick(){return operationMemory->tick;}
struct MachineLock {
    bool acquired=false;
    DWORD wait(DWORD waitMs){
        machineWait=waitMs;
        if(simulateMachineContention){operationMemory->tick+=waitMs;return WAIT_TIMEOUT;}
        acquired=allowMachine;
        return acquired?WAIT_OBJECT_0:WAIT_FAILED;
    }
};
struct SwScanJournal {};
struct Native {
    SwScanJournal* scanJournal=nullptr;
    ymcc::staticwake::CollectionReadPace collectionReadPace;
    Memory& memory;
    ymcc::staticwake::SoftwareSnapshotCircuit& softwareCircuit;
    std::uint64_t deadline;
    std::function<bool()> canceled;
    HANDLE revocationEvent=nullptr;
    Native():memory(*operationMemory),softwareCircuit(memory.softwareCircuit),deadline(memory.tick+180000){}
    ymcc::staticwake::Ports ports(){auto p=memory.snapshotPorts(true);p.canceled=canceled;return p;}
    bool time(std::string& error) const {
        if(canceled&&canceled()){error="operation-canceled";return false;}
        if(memory.tick<deadline)return true;
        error="operation-deadline-180s";
        return false;
    }
    Json operationWorkTiming() const {return {{"fixture",true}};}
};
#define GetTickCount64 runTick
struct SnapshotTimingProbe {
    bool failCommand=false;
    bool overrideCallerNames(std::unordered_set<std::string>&,std::string&){operationMemory->tick+=2;return true;}
    bool command(std::initializer_list<const wchar_t*>,std::string&,std::string&){operationMemory->tick+=7;return !failCommand;}
    bool time(std::string&) const {return true;}
    template<class Check> bool parseOverrides(const std::string&,std::map<std::string,Json>&,std::string&,
                                             std::unordered_set<std::string>*,Check,Json*){
        operationMemory->tick+=3;return true;
    }
#include "static_wake_timing_binding.inc"
};
// The operation timing fixture has no filesystem wake-list backup.
static bool exportWakeList(const Json&){return true;}
static std::size_t preferWakeList(Json&){return 0;}
#include "static_wake_run_binding.inc"
#undef GetTickCount64
inline unsigned tests() {
    unsigned checks=0;
    const auto expect=[&](bool ok,const char* name){++checks;if(!ok)throw std::runtime_error(std::string("STATIC_WAKE_CHECK_FAILED: ")+name);};
    const auto software=item("native-evidence-a","software",Json::array({"AWAYMODE","DISPLAY","SYSTEM"}));
    const auto second=item("native-evidence-b","software",software["expected"]);
    {
        Memory m;operationMemory=&m;SnapshotTimingProbe probe;
        std::map<std::string,Json> values;std::string error;
        expect(probe.overrides(values,error,true),"planning snapshot succeeds");
        probe.failCommand=true;
        expect(!probe.overrides(values,error,false),"strict snapshot command fails");
        const auto snapshot=probe.operationWorkTiming().at("softwareSnapshot");
        expect(snapshot.at("calls")==2&&snapshot.at("elapsedMs")==21,"failed command still counts once");
        expect(snapshot.at("byPurpose").at("planning")==Json{{"calls",1},{"elapsedMs",12}}&&
               snapshot.at("byPurpose").at("strict")==Json{{"calls",1},{"elapsedMs",9}},"snapshot purpose partition");
        expect(snapshot.at("phases").at("command").at("elapsedMs")==14&&
               snapshot.at("phases").at("parse").at("calls")==1,"failed command does not parse");
    }
    {
        Memory m;operationMemory=&m;allowMachine=false;simulateMachineContention=true;
        const auto revokeAt=m.tick+50;
        const auto result=run(true,[&](){return m.tick>=revokeAt;});
        simulateMachineContention=false;allowMachine=true;
        expect(result["ok"]==false&&result["status"]["lastError"]=="operation-canceled"&&
            m.tick==revokeAt&&m.softwareLoads==0&&m.writes==0&&m.saves==0,
            "restore stops waiting for the machine lock when its power scope is revoked");
    }
    {
        Memory m;m.add(software,software["expected"]);m.add(second,second["expected"]);m.readStep=4;
        operationMemory=&m;allowMachine=true;const auto result=run(false,[](){return false;});const auto evidence=result["operationEvidence"];
        expect(result["ok"]==true&&evidence["action"]=="scan"&&evidence["elapsedMs"]==4&&
            evidence["elapsedScope"]=="operation-uptime;may-include-suspension;not-CPU-time"&&
            evidence["diagnosticOnly"]==true&&evidence["mandatoryEvidence"]==true&&evidence["detailLogsRequired"]==false,
            "exact native scan returns required uptime-scoped ordinary operation evidence");
        expect(evidence["workTimingV1"]==Json{{"fixture",true}},"exact native terminal includes the timing port receipt");
        expect(evidence["softwareSnapshot"]["loadAttempts"]==m.softwareLoads&&m.softwareLoads==1&&m.reads==1&&m.observations==2&&m.writes==0,
            "exact native scan reports actual shared snapshot loads rather than candidate or process counts");
        const auto snapshot=m.softwareCircuit.evidence();
        expect(snapshot==evidence["softwareSnapshot"]&&m.softwareCircuit.evidence()==snapshot&&m.reads==1&&m.softwareLoads==1&&m.writes==0,
            "reading completed native receipt and circuit evidence performs no extra loader or write");
    }
    {
        Memory m;m.add(software,Json::array());m.readStep=7;operationMemory=&m;allowMachine=true;
        const auto result=run(false,[&](){return m.softwareLoads!=0;});const auto evidence=result["operationEvidence"];
        expect(result["ok"]==false&&evidence["action"]=="scan"&&evidence["elapsedMs"]==7&&
            evidence["softwareSnapshot"]["loadAttempts"]==1&&m.softwareLoads==1&&m.reads==1&&m.writes==0&&m.disk["scanInProgress"]==true,
            "exact native cancellation after first load retains one attempt and performs no extra query or write");
        expect(evidence["softwareSnapshot"]==m.softwareCircuit.evidence()&&evidence["softwareSnapshot"]["stoppedOnGlobalFailure"]==false&&
            !evidence["softwareSnapshot"].contains("firstFailure")&&m.softwareLoads==1&&m.reads==1,
            "canceled native receipt preserves loader counters without inventing a global query failure");
    }
    {
        Memory m;m.add(software,Json::array());m.readStep=180000;operationMemory=&m;allowMachine=true;
        const auto result=run(false,[](){return false;});const auto evidence=result["operationEvidence"];
        expect(result["ok"]==false&&evidence["elapsedMs"]==180000&&m.tick==180100&&
            evidence["softwareSnapshot"]["loadAttempts"]==1&&m.softwareLoads==1&&m.reads==1&&m.writes==0,
            "exact native180s exhaustion records original uptime and one load without renewing budget");
        expect(result["status"]["lastError"].get<std::string>().find("deadline")!=std::string::npos&&m.disk["scanInProgress"]==true&&
            evidence["softwareSnapshot"]==m.softwareCircuit.evidence()&&m.tick==180100&&m.reads==1,
            "deadline failure and incomplete ownership survive read-only native terminal evidence");
    }
    {
        Memory m;m.add(software,Json::array());operationMemory=&m;allowMachine=false;
        const auto result=run(false,[](){return false;});const auto evidence=result["operationEvidence"];
        expect(result["ok"]==false&&result["status"]["lastError"]=="machine-journal-owner-lock-unavailable"&&
            evidence["action"]=="scan"&&evidence["softwareSnapshot"]["loadAttempts"]==0&&m.softwareLoads==0&&m.reads==0&&m.writes==0&&m.saves==0,
            "machine lock refusal retains original busy error and reports zero loader invocations");
        expect(evidence["elapsedMs"]==0&&evidence["mandatoryEvidence"]==true&&evidence["detailLogsRequired"]==false&&
            !evidence["softwareSnapshot"].contains("firstFailure")&&machineWait==1,
            "machine lock early return carries required ordinary evidence without query or invented failure");
    }
    {
        Memory m;m.add(software,Json::array());m.add(second,Json::array());operationMemory=&m;allowMachine=true;
        const auto applied=run(false,[](){return false;});
        expect(applied["ok"]==true&&applied["operationEvidence"]["softwareSnapshot"]["loadAttempts"]==m.softwareLoads&&m.softwareLoads>0,
            "exact native restore scenario begins with verified owned software changes");
        const auto priorLoads=m.softwareLoads,priorWrites=m.writes;const auto priorReceipt=applied["operationEvidence"];
        std::string previousError;m.softwareCircuit.query([](std::string& why){why="previous-operation-error";return false;},previousError);
        m.current[second["key"]]=Json::array({"SYSTEM"});
        const auto restored=run(true,[](){return false;});const auto evidence=restored["operationEvidence"];
        expect(restored["ok"]==true&&evidence["action"]=="restore"&&evidence["softwareSnapshot"]["loadAttempts"]==m.softwareLoads-priorLoads&&
            m.softwareLoads-priorLoads==3&&evidence["softwareSnapshot"]["stoppedOnGlobalFailure"]==false&&
            !evidence["softwareSnapshot"].contains("firstFailure")&&machineWait==50&&priorReceipt==applied["operationEvidence"],
            "exact native restore resets per-operation load evidence and cannot leak previous operation error");
        expect(m.writes==priorWrites+1&&m.current[software["key"]].empty()&&m.current[second["key"]]==Json::array({"SYSTEM"})&&
            m.disk["enabled"]==false&&restored["status"]["restorePending"]==0,
            "native restore evidence preserves baseline recovery and independent external-edit rule");
        // Native run returns summary status; detailed ownership lives in the journal.
        const auto& entries=m.disk.at("entries");
        const auto external=std::find_if(entries.begin(),entries.end(),[&](const auto& record){return record.at("key")==second.at("key");});
        expect(restored["status"].at("externalChanges")==Json::array()&&external!=entries.end()&&
            external->at("stage")=="external-change"&&external->at("owned")==false,
            "restore summary omits details while the journal retires the externally edited item without ownership");
    }
    operationMemory=nullptr;allowMachine=true;return checks;
}
} // namespace native_run_evidence_fixture
} // namespace static_wake_fixture
static unsigned staticWakePolicyTests() {
    // Keep original negative controls first with explicit execution order.
    auto checks=static_wake_fixture::run();
    checks+=static_wake_fixture::circuitEvidenceTests();
    checks+=static_wake_fixture::native_run_evidence_fixture::tests();
    return checks;
}
