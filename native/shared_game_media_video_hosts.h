#pragma once
#include <windows.h>
#include <algorithm>
#include <cctype>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <string>

namespace ymcc::media::downloads::videoHosts {
inline constexpr char alias[]="video.st.dl.eccdnx.com";
inline constexpr char storeAlias[]="steamstore-a.akamaihd.net";
inline constexpr char storeHost[]="store.steampowered.com";
inline std::filesystem::path directory() {
  wchar_t system[32768]{};
  const auto n=GetSystemDirectoryW(system,32768);
  if(!n||n>=32768)return {};
  return std::filesystem::path(system)/L"drivers"/L"etc";
}
template<class Visit> bool readMappings(const std::filesystem::path& dir,Visit visit) {
  if(dir.empty())return false;
  std::ifstream hosts(dir/L"hosts");
  std::string line;
  while(std::getline(hosts,line)){
    if(auto comment=line.find('#');comment!=std::string::npos)line.resize(comment);
    std::istringstream fields(line);
    std::string address,host;
    fields>>address;
    while(fields>>host){
      std::transform(host.begin(),host.end(),host.begin(),[](unsigned char c){return char(std::tolower(c));});
      visit(host,address);
    }
  }
  return hosts.eof()&&!hosts.bad();
}
} // namespace ymcc::media::downloads::videoHosts
