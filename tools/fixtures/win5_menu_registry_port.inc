    const auto writeRegistryValue=[](const json& request,bool owned,const PowerPolicyWriteScope* p,bool exact,bool settle)->json{
 if(!p||!p->publicationCurrent())throw std::runtime_error("expired");
 check(!owned&&exact&&settle&&request["root"]=="HKCU"&&request["path"]=="Software\\Microsoft\\GameBar");
 const auto name=request["name"].get<std::string>();check(name==fixture_nexus||name==fixture_legacy);
 ++writes;data[name]=request["value"].get<DWORD>();if(retire)fixture_power.live=false;return true;
 };
