#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include "../native/shared_game_media_video_request.h"
#include <cstdio>

using namespace ymcc::media;
int wmain(int argc,wchar_t** argv){
    if(argc!=2||!fs::create_directory(argv[1]))return 2;
    const fs::path root=argv[1];
    unsigned failures=0;
    const auto check=[&](const char* label,bool ok){std::printf("%s %s\n",ok?"PASS":"FAIL",label);failures+=!ok;};
    Store store(root);
    downloads::Queue queue(root);
    const auto executable=root/L"Owned.exe";
    std::ofstream(executable).put('x');
    const auto exe=utf8(executable.wstring());
    const auto identity=root/L"identity.json";
    atomicWrite(identity,{{"exe",exe},{"match",{{"appId",620},{"primaryProvider","steam"},{"identityStatus","verified"},
        {"steamVerificationStatus","steam-verified"},{"resolverVersion","steam-official-fuzzy-global-v4"},{"formalName","Owned"}}}});
    store.rememberIdentity(exe,identity,0);
    const auto entry=store.registerEntry({{"appId",620},{"verified",true},{"executable",exe},{"name","Owned"}});
    const auto key=entry.at("key").get<std::string>();
    const auto revision=entry.at("bindingRevision").get<uint64_t>();
    const auto path=root/L"cache"/L"jobs"/L"media-video-search"/wide(key+".json");
    const Json catalog={{"appId",620},{"entryKey",key},{"bindingRevision",revision},{"createdAt",now()},
        {"searchToken","owned-token"},{"nativePowerPublication","epoch1"},{"candidates",Json::array({
        {{"id","0"},{"url","https://cdn.steamstatic.com/one.mp4"}},{{"id","1"},{"url","https://cdn.steamstatic.com/two.mp4"}}})}};
    atomicWrite(path,catalog);
    Json request={{"key",key},{"bindingRevision",revision},{"searchToken","owned-token"},{"candidateId","0"}};
    const auto original=store.snapshot(),originalQueue=queue.snapshot();
    const auto reject=[&](const std::function<void()>& f,const std::string& expected){try{f();}catch(const std::exception& e){return expected.empty()||expected==e.what();}return false;};
    const auto ready=[] {return true;};
    check("new Ready rejects old search before durable selection",reject([&]{selectVideoForDownload(root,request,{},ready,"epoch2");},"media-power-superseded"));
    const auto config=root/L"config";
    const auto staged=[&]{for(const auto& file:fs::directory_iterator(config))if(file.path().filename().wstring().starts_with(L"game-media.json.tmp."))return true;return false;};
    bool sawStage=false;
    check("revocation at Store commit rejects old selection",reject([&]{selectVideoForDownload(root,request,{},[&]{sawStage=staged();return !sawStage;},"epoch1");},"media-power-superseded")&&sawStage&&!staged());
    check("denied selection preserves both durable stores",store.snapshot()==original&&queue.snapshot()==originalQueue);
    check("revoked search cannot replace catalog",reject([&]{atomicWrite(path,Json::object(),[]{return false;});},"media-power-superseded")&&read(path)==catalog);
    // Inject cancellation at the first Queue check after Store publication.
    const auto cancelled=[&]{return store.resolve(request).value("bindingRevision",uint64_t{0})>revision;};
    check("interrupted settlement leaves exact durable selection",reject([&]{selectVideoForDownload(root,request,cancelled,ready,"epoch1");},"media-download-cancelled")&&
        store.resolve(request).at("selectedVideo").at("selectionToken")=="owned-token"&&queue.snapshot()==originalQueue);
    auto changed=request;changed["candidateId"]="1";
    check("different candidate cannot borrow the committed receipt",reject([&]{selectVideoForDownload(root,changed,{}, {},"");},"")&&queue.snapshot()==originalQueue);
    const auto settled=selectVideoForDownload(root,request,{}, {},"");
    check("original committed choice settles without a fresh Ready",settled.at("bindingRevision")==revision+1&&
        queue.document().at("manualTargetRevisions").at(key)==revision+1);
    const auto after=queue.snapshot();
    check("lost acknowledgement is idempotent",selectVideoForDownload(root,request,{}, {},"")==settled&&queue.snapshot()==after);
    return failures?1:0;
}
