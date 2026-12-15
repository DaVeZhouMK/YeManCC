#pragma once
#include "shared_game_media_playback30_job.h"
#include "shared_game_media_playback30_deadline.h"
#include "power_source_channel.h"
#include "sleep_power_native_task.h"
#include "steam_source_lease_transfer.h"
#include "shared_game_media_download_queue.h"
#include "shared_game_media_video_hosts.h"
#include "shared_game_media_identity_worker.h"
#include "custom-steam-library/custom_steam_library_network_policy.h"
#include "custom-steam-library/custom_steam_library_console_video.h"
#include <regex>
#include <cmath>
#include <memory>
#include <condition_variable>
#include <atomic>
#include <shellapi.h>
#if defined(_WS2DEF_)
#include <ws2tcpip.h>
#endif
#include <winhttp.h>
#include <windns.h>
#pragma comment(lib, "winhttp.lib")
#pragma comment(lib, "dnsapi.lib")

namespace ymcc::media::downloads {
struct InternetHandle {
  HINTERNET value = nullptr;
  explicit InternetHandle(HINTERNET h) : value(h) {
    if (!h)
      throw std::runtime_error("media-network-open-failed");
  }
  ~InternetHandle() {
    if (value)
      WinHttpCloseHandle(value);
  }
  InternetHandle(const InternetHandle &) = delete;
};
inline std::wstring sourceUrl(const std::string &raw) {
  auto url = wide(raw);
  if (raw.size() > 8192 || raw.find_first_of("\r\n\\") != std::string::npos)
    throw std::runtime_error("media-source-denied");
  URL_COMPONENTS p{};
  p.dwStructSize = sizeof p;
  p.dwHostNameLength = p.dwUserNameLength = p.dwPasswordLength = DWORD(-1);
  if (!WinHttpCrackUrl(url.c_str(), 0, 0, &p) ||
      p.nScheme != INTERNET_SCHEME_HTTPS || p.nPort != 443 ||
      p.dwUserNameLength || p.dwPasswordLength)
    throw std::runtime_error("media-source-denied");
  std::wstring host(p.lpszHostName, p.dwHostNameLength);
  for (auto &c : host)
    c = static_cast<wchar_t>(towlower(c));
  bool good = host == L"shared.cdn.queniuqe.com";
  for (const auto *domain :
       {L"steamstatic.com", L"steampowered.com", L"steamusercontent.com",
        L"akamaihd.net", L"eccdnx.com"}) {
    std::wstring d = domain;
    good = good || host == d ||
           (host.size() > d.size() && host.ends_with(L"." + d));
  }
  if (!good)
    throw std::runtime_error("media-source-denied");
  return url;
}
// Modern Valve trailer paths include the owning AppID. Check before every
// request/redirect, including HLS child playlists and segments. Legacy movie-ID
// paths keep their original metadata validation because they do not encode AppID.
inline bool sourceGameMatches(std::wstring path,const std::string &key,bool artwork=false) {
  if(!key.starts_with("steam-")) return true;
  std::wstring decoded;decoded.reserve(path.size());
  const auto hex=[](wchar_t c)->int {if(c>=L'0'&&c<=L'9')return c-L'0';if(c>=L'a'&&c<=L'f')return c-L'a'+10;if(c>=L'A'&&c<=L'F')return c-L'A'+10;return -1;};
  for(size_t n=0;n<path.size();++n) {
    auto c=path[n];if(c==L'%'&&n+2<path.size()) {const auto a=hex(path[n+1]),b=hex(path[n+2]);if(a>=0&&b>=0){c=wchar_t(a*16+b);n+=2;}}
    decoded.push_back(c==L'\\'?L'/':c);
  }
  std::vector<std::wstring> pieces;std::wistringstream stream(decoded);std::wstring piece;
  while(std::getline(stream,piece,L'/')) {
    if(piece.empty()||piece==L".")continue;
    if(piece==L"..") {if(!pieces.empty())pieces.pop_back();} else pieces.push_back(piece);
  }
  if(pieces.empty())return true;
  for(size_t i=0;i<pieces.size()&&i<3;++i)
    for(auto &c:pieces[i])c=static_cast<wchar_t>(towlower(c));
  const auto owns=[&](size_t i){return i<pieces.size()&&utf8(pieces[i])==key.substr(6);};
  if(pieces[0]==L"store_trailers")return owns(1);
  if(!artwork)return true; // /steam/apps/<movie ID>/ is valid for legacy videos.
  if(pieces.size()>=3&&pieces[0]==L"images"&&pieces[1]==L"storepagebackground"&&pieces[2]==L"app")return owns(3);
  const size_t start=pieces[0]==L"store_item_assets"?1:0;
  if(pieces.size()>=start+2&&pieces[start]==L"steam"&&pieces[start+1]==L"apps")return owns(start+2);
  return true;
}
inline std::string combineUrl(const std::string &base,
                              const std::string &relative) {
  if (relative.starts_with("https://")) {
    sourceUrl(relative);
    return relative;
  }
  if (relative.starts_with("//")) {
    auto result = "https:" + relative;
    sourceUrl(result);
    return result;
  }
  const auto scheme = base.find("://"),
             authorityEnd = base.find('/', scheme + 3);
  const auto origin =
      authorityEnd == std::string::npos ? base : base.substr(0, authorityEnd);
  auto clean = base.substr(0, base.find_first_of("?#"));
  auto result = relative.starts_with('/')
                    ? origin + relative
                    : clean.substr(0, clean.rfind('/') + 1) + relative;
  sourceUrl(result);
  return result;
}
inline std::string decodeMediaUrl(std::string url) {
  for (const auto &pair : {std::pair{std::string{"\\/"}, std::string{"/"}},
                           {std::string{"\\u0026"}, std::string{"&"}},
                           {std::string{"&amp;"}, std::string{"&"}},
                           {std::string{"&quot;"}, std::string{"\""}},
                           {std::string{"&#39;"}, std::string{"'"}}}) {
    size_t p = 0;
    while ((p = url.find(pair.first, p)) != std::string::npos) {
      url.replace(p, pair.first.size(), pair.second);
      p += pair.second.size();
    }
  }
  return url;
}
// Whole-page fallbacks can contain recommendations or short description loops.
// Only a formal video path explicitly bound to this AppID is admissible here;
// metadata-provided legacy movie IDs keep the original trusted metadata path.
inline bool fallbackVideoMatches(const std::string& raw,int64_t appId) {
  if(appId<=0||appId>INT32_MAX)return false;
  try {
    const auto url=sourceUrl(raw);URL_COMPONENTS parts{};parts.dwStructSize=sizeof parts;parts.dwUrlPathLength=DWORD(-1);
    if(!WinHttpCrackUrl(url.c_str(),0,0,&parts)||!parts.lpszUrlPath)return false;
    std::wstring path(parts.lpszUrlPath,parts.dwUrlPathLength),decoded;
    const auto hex=[](wchar_t c)->int{if(c>=L'0'&&c<=L'9')return c-L'0';if(c>=L'a'&&c<=L'f')return c-L'a'+10;if(c>=L'A'&&c<=L'F')return c-L'A'+10;return -1;};
    for(size_t n=0;n<path.size();++n){auto c=path[n];if(c==L'%'&&n+2<path.size()){const auto a=hex(path[n+1]),b=hex(path[n+2]);if(a>=0&&b>=0){c=wchar_t(a*16+b);n+=2;}}decoded.push_back(static_cast<wchar_t>(towlower(c)));}
    if(decoded.find(L"\\")!=std::wstring::npos||decoded.find(L"/../")!=std::wstring::npos||decoded.find(L"/./")!=std::wstring::npos||decoded.find(L"/extras/")!=std::wstring::npos||decoded.find(L"microtrailer")!=std::wstring::npos)return false;
    const auto owner=std::to_wstring(appId)+L"/";
    for(const auto*prefix:{L"/store_trailers/",L"/store_item_assets/steam/apps/",L"/steam/apps/"})if(decoded.starts_with(std::wstring(prefix)+owner))return true;
  }catch(const std::exception&){}
  return false;
}
inline std::vector<std::string> fallbackPageVideos(const std::string& html,int64_t appId) {
  const auto page=decodeMediaUrl(html);std::vector<std::string> result;
  static const std::regex pattern(R"(https://[^\s"'<>\\]+\.(?:webm|mp4|m3u8)(?:\?[^\s"'<>\\]*)?)");
  for(std::sregex_iterator i(page.begin(),page.end(),pattern),end;i!=end&&result.size()<16;++i){const auto url=i->str();if(fallbackVideoMatches(url,appId)&&std::find(result.begin(),result.end(),url)==result.end())result.push_back(url);}
  return result;
}
struct HlsVariant {
  std::string url;
  int height=0;
  uint64_t bandwidth=0;
  double frameRate=0; // Manifest declaration; zero means unknown, not unusable.
};
struct HlsPlan {
  std::string variant;
  std::vector<std::string> segments;
  int height=0;
  uint64_t bandwidth=0;
  double duration=0;
  double frameRate=0; // Selected variant metadata; no decoder measurement.
};
// A zero ceiling preserves the preferred official source, including a lone
// higher-resolution source. Explicit ceilings are used only after a size failure.
inline HlsPlan hlsPlan(const std::string &text, const std::string &base, int ceiling=0,int preferredHeight=720) {
  if (text.size() > 1024 * 1024 ||
      text.find("#EXTM3U") != text.find_first_not_of(" \r\n\t"))
    throw std::runtime_error("media-playlist-invalid");
  std::vector<std::string> lines;
  std::istringstream stream(text);
  for (std::string line; std::getline(stream, line);) {
    const auto a = line.find_first_not_of(" \t\r"),
               b = line.find_last_not_of(" \t\r");
    if (a != std::string::npos)
      lines.push_back(line.substr(a, b - a + 1));
  }
  std::vector<HlsVariant> variants;
  std::smatch match;
  for (size_t i = 0; i + 1 < lines.size(); ++i)
    if (lines[i].starts_with("#EXT-X-STREAM-INF:") &&
        !lines[i + 1].starts_with('#')) {
      HlsVariant v;
      v.url = combineUrl(base, lines[i + 1]);
      if (std::regex_search(lines[i], match,
                            std::regex("RESOLUTION=[0-9]+x([0-9]+)")))
        v.height = std::stoi(match[1]);
      if (std::regex_search(lines[i], match, std::regex("(?:[:,])BANDWIDTH=([0-9]+)")))
        v.bandwidth = std::stoull(match[1]);
      if (std::regex_search(lines[i], match,
                            std::regex(R"((?:[:,])[ \t]*FRAME-RATE=([0-9]+(?:\.[0-9]+)?)(?:,|[ \t]*$))"))) {
        try {const auto rate=std::stod(match[1]);if(std::isfinite(rate)&&rate>0)v.frameRate=rate;}
        catch(const std::exception&) {} // Malformed optional metadata keeps the source available.
      }
      variants.push_back(v);
    }
  if (!variants.empty()) {
    if(ceiling>0) {
      std::erase_if(variants,[&](const auto &v){return v.height<=0||v.height>ceiling;});
      if(variants.empty()) throw std::runtime_error("media-size-invalid");
    }
    std::stable_sort(variants.begin(),variants.end(),[preferredHeight](const auto& a,const auto& b){
      const auto rank=[preferredHeight](const auto& v){const int group=v.height==preferredHeight?0:preferredHeight>=1080&&v.height==720?1:preferredHeight>=720&&v.height==480?2:v.height>0&&v.height<preferredHeight?3:v.height>0?4:5;
        // Default 720/480 form one band: prefer declared <=30fps before height.
        // Explicit manual heights and other fallbacks retain their resolution order.
        const bool defaultBand=preferredHeight==720&&(v.height==720||v.height==480);
        const int fpsRank=v.frameRate>0&&v.frameRate<=30?0:1;
        return std::tuple{defaultBand?0:group,defaultBand?fpsRank:0,group,group==3?-v.height:v.height,defaultBand?0:fpsRank,-static_cast<int64_t>((std::min)(v.bandwidth,uint64_t{INT64_MAX}))};};return rank(a)<rank(b);
    });
    return {variants.front().url, {},variants.front().height,variants.front().bandwidth,0,variants.front().frameRate};
  }
  std::string init;
  std::vector<std::string> fragments;
  bool ended = false;
  double duration=0;
  for (const auto &line : lines) {
    if(line.starts_with("#EXTINF:")) {
      const auto seconds=std::stod(line.substr(8));
      if(!std::isfinite(seconds)||seconds<=0||seconds>86400) throw std::runtime_error("media-playlist-invalid");
      duration+=seconds;
    }
    if (line == "#EXT-X-ENDLIST")
      ended = true;
    if (line == "#EXT-X-DISCONTINUITY" ||
        line.starts_with("#EXT-X-BYTERANGE:") ||
        (line.starts_with("#EXT-X-KEY:") &&
         !std::regex_search(line, std::regex("METHOD=NONE(,|$)"))))
      throw std::runtime_error("media-playlist-unsupported");
    if (line.starts_with("#EXT-X-MAP:")) {
      if (line.find("BYTERANGE=") != std::string::npos ||
          !std::regex_search(line, match, std::regex("URI=\"([^\"]+)\"")))
        throw std::runtime_error("media-playlist-unsupported");
      const auto next = combineUrl(base, match[1]);
      if (!init.empty() && init != next)
        throw std::runtime_error("media-playlist-unsupported");
      init = next;
    }
    if (!line.starts_with('#'))
      fragments.push_back(combineUrl(base, line));
  }
  if (!ended || init.empty() || fragments.empty() || fragments.size() > 600)
    throw std::runtime_error("media-playlist-incomplete");
  fragments.insert(fragments.begin(), init);
  return {{}, fragments,0,0,duration};
}
// BANDWIDTH is the official peak bitrate, so this conservatively avoids a
// large transfer before falling back. Unknown duration/bitrate keeps byte checks.
inline bool hlsExceedsLimit(const HlsPlan &plan,uint64_t bandwidth,uint64_t limit) {
  return plan.duration>0&&bandwidth>0&&
    static_cast<long double>(plan.duration)*bandwidth/8*1.02L+1024*1024>limit;
}
inline int lowerHlsHeight(int height) { return height>720?720:height>480?480:0; }
// Structural checks only: seek across declared boxes/elements without decoding
// frames or reading the full payload. HTTP close-delimited success alone cannot
// establish that the last MP4 box or WebM block arrived in full.
inline void validateDownloadedVideo(const fs::path &path) {
  const auto kind = mediaKind(path);
  if (kind != "mp4" && kind != "webm")
    throw std::runtime_error("media-slot-container-mismatch");
  std::error_code storageError;const auto size = fs::file_size(custom_steam_library::ioPath(path),storageError);
  if(storageError)throw std::runtime_error("media-storage-unavailable");
  std::ifstream input(custom_steam_library::ioPath(path), std::ios::binary);
  if(!input)throw std::runtime_error("media-storage-unavailable");
  auto readAt = [&](uint64_t offset, unsigned char *data, size_t count) {
    if (offset > size || count > size - offset)
      throw std::runtime_error("media-video-truncated");
    input.seekg(static_cast<std::streamoff>(offset));
    input.read(reinterpret_cast<char *>(data), count);
    if (!input) {
      if(input.bad()||!input.eof())throw std::runtime_error("media-storage-unavailable");
      throw std::runtime_error("media-video-truncated");
    }
  };
  if (kind == "mp4") {
    bool metadata = false, payload = false;
    uint64_t offset = 0;
    size_t boxes = 0;
    while (offset < size) {
      if (++boxes > 16384) throw std::runtime_error("media-video-structure-limit");
      unsigned char bytes[16]{};
      readAt(offset, bytes, 8);
      uint64_t length = (uint64_t(bytes[0]) << 24) | (uint64_t(bytes[1]) << 16) |
                        (uint64_t(bytes[2]) << 8) | bytes[3];
      uint64_t header = 8;
      if (length == 1) {
        readAt(offset + 8, bytes + 8, 8);
        header = 16; length = 0;
        for (size_t n = 8; n < 16; ++n) length = (length << 8) | bytes[n];
      } else if (length == 0) length = size - offset;
      if (length < header || length > size - offset)
        throw std::runtime_error("media-video-truncated");
      const std::string type(reinterpret_cast<char *>(bytes + 4), 4);
      metadata = metadata || type == "moov";
      payload = payload || type == "mdat" && length > header;
      offset += length;
    }
    if (!metadata || !payload) throw std::runtime_error("media-video-incomplete");
    return;
  }
  struct Element { uint64_t id, body, end; bool unknown; };
  size_t elements = 0;
  auto element = [&](uint64_t offset, uint64_t limit) -> Element {
    if (++elements > 65536) throw std::runtime_error("media-video-structure-limit");
    auto vint = [&](bool id) {
      unsigned char first{}; readAt(offset++, &first, 1);
      unsigned char mask = 0x80; size_t count = 1;
      while (mask && !(first & mask)) { mask >>= 1; ++count; }
      if (!mask || count > (id ? 4u : 8u))
        throw std::runtime_error("media-video-structure-invalid");
      uint64_t value = id ? first : first & (mask - 1);
      for (size_t n = 1; n < count; ++n) {
        unsigned char byte{}; readAt(offset++, &byte, 1); value = (value << 8) | byte;
      }
      return std::pair{value, !id && value == ((uint64_t{1} << (count * 7)) - 1)};
    };
    const auto id = vint(true).first;
    const auto length = vint(false);
    if (offset > limit || !length.second && length.first > limit - offset)
      throw std::runtime_error("media-video-truncated");
    return {id, offset, length.second ? limit : offset + length.first, length.second};
  };
  auto header = element(0, size);
  if (header.id != 0x1a45dfa3 || header.unknown)
    throw std::runtime_error("media-video-structure-invalid");
  auto segment = element(header.end, size);
  // Void/CRC before Segment are legal; keep the search bounded.
  for (size_t n = 0; segment.id != 0x18538067 && n < 8; ++n) {
    if (segment.unknown || (segment.id != 0xec && segment.id != 0xbf))
      throw std::runtime_error("media-video-structure-invalid");
    segment = element(segment.end, size);
  }
  if (segment.id != 0x18538067 || segment.end != size)
    throw std::runtime_error("media-video-incomplete");
  bool info = false, tracks = false, cluster = false;
  uint64_t offset = segment.body;
  auto segmentLevel = [](uint64_t id) {
    return id == 0x1f43b675 || id == 0x114d9b74 || id == 0x1549a966 ||
           id == 0x1654ae6b || id == 0x1c53bb6b || id == 0x1941a469 ||
           id == 0x1043a770 || id == 0x1254c367;
  };
  while (offset < segment.end) {
    auto child = element(offset, segment.end);
    info = info || child.id == 0x1549a966;
    tracks = tracks || child.id == 0x1654ae6b;
    cluster = cluster || child.id == 0x1f43b675;
    if (!child.unknown) { offset = child.end; continue; }
    if (child.id != 0x1f43b675)
      throw std::runtime_error("media-video-structure-unsupported");
    offset = child.body;
    while (offset < segment.end) {
      auto block = element(offset, segment.end);
      if (segmentLevel(block.id)) break;
      if (block.unknown) throw std::runtime_error("media-video-structure-unsupported");
      offset = block.end;
    }
  }
  if (!info || !tracks || !cluster) throw std::runtime_error("media-video-incomplete");
}

inline fs::path resumeMetadata(const fs::path &part) {
    auto path=part;path.replace_extension(L".resume.json");return path;
  }
inline bool usableValidator(const std::string &value) {
    return !value.empty()&&value.size()<=512&&std::none_of(value.begin(),value.end(),[](unsigned char c){return c<32||c==127;});
  }
inline bool strongModifiedDate(const std::string &modified,const std::string &date) {
    if(!usableValidator(modified)||!usableValidator(date)) return false;
    SYSTEMTIME m{},d{};FILETIME mf{},df{};
    if(!WinHttpTimeToSystemTime(wide(modified).c_str(),&m)||!WinHttpTimeToSystemTime(wide(date).c_str(),&d)||
        !SystemTimeToFileTime(&m,&mf)||!SystemTimeToFileTime(&d,&df)) return false;
    ULARGE_INTEGER mt{},dt{};mt.LowPart=mf.dwLowDateTime;mt.HighPart=mf.dwHighDateTime;
    dt.LowPart=df.dwLowDateTime;dt.HighPart=df.dwHighDateTime;
    // RFC 9110: a cached Last-Modified needs at least a 60-second Date gap.
    return dt.QuadPart>=mt.QuadPart&&dt.QuadPart-mt.QuadPart>=600000000ull;
  }
inline bool strongEtag(const std::string& tag) {
    return usableValidator(tag)&&tag.size()>=2&&tag.front()=='"'&&tag.back()=='"'&&
      tag.substr(1,tag.size()-2).find('"')==std::string::npos;
  }
inline constexpr int64_t segmentFreshnessLimitMs = 30 * 60 * 1000;
inline int64_t segmentFreshUntil(std::string_view control, std::string_view age,
                                 const std::string& date, int64_t started, int64_t received) {
    if (control.size() > 512 || received < started || started <= 0) return 0;
    const auto seconds = [](std::string_view text) -> std::optional<int64_t> {
      if (text.empty() || text.size() > 10 || text.find_first_not_of("0123456789") != text.npos) return {};
      int64_t value = 0;
      for (char digit : text) value = value * 10 + (digit - '0');
      return value;
    };
    bool publicCache = false;
    std::optional<int64_t> maxAge;
    while (!control.empty()) {
      const auto end = control.find(',');
      auto directive = control.substr(0, end);
      const auto first = directive.find_first_not_of(" \t");
      if (first == directive.npos) return 0;
      directive = directive.substr(first, directive.find_last_not_of(" \t") - first + 1);
      if (directive == "public") publicCache = true;
      else if (directive.starts_with("max-age=") && !maxAge) {
        maxAge = seconds(directive.substr(8));
        if (!maxAge) return 0;
      } else if (directive != "immutable") return 0;
      if (end == control.npos) break;
      control.remove_prefix(end + 1);
    }
    if (!publicCache || !maxAge || !usableValidator(date)) return 0;
    const auto ageSeconds = age.empty() ? std::optional<int64_t>(0) : seconds(age);
    SYSTEMTIME dateTime{};
    FILETIME dateFile{};
    if (!ageSeconds || !WinHttpTimeToSystemTime(wide(date).c_str(), &dateTime) ||
        !SystemTimeToFileTime(&dateTime, &dateFile)) return 0;
    ULARGE_INTEGER dateTicks{};
    dateTicks.LowPart = dateFile.dwLowDateTime;
    dateTicks.HighPart = dateFile.dwHighDateTime;
    constexpr uint64_t epochMs = 11644473600000ull;
    const auto windowsMs = dateTicks.QuadPart / 10000;
    if (windowsMs < epochMs || windowsMs - epochMs > static_cast<uint64_t>(received)) return 0;
    const auto apparentAge = received - static_cast<int64_t>(windowsMs - epochMs);
    const auto correctedAge = *ageSeconds * 1000 + received - started;
    const auto remaining = *maxAge * 1000 - (std::max)(apparentAge, correctedAge);
    return remaining > 0 ? received + (std::min)(remaining, segmentFreshnessLimitMs) : 0;
}
inline bool freshSegmentCheckpoint(const Json& metadata, uint64_t size, int64_t time) {
    const auto issued = metadata.find("freshReceivedAt");
    const auto expires = metadata.find("freshUntil");
    if (issued == metadata.end() || expires == metadata.end() ||
        !issued->is_number_integer() || !expires->is_number_integer()) return false;
    const auto received = issued->get<int64_t>(), until = expires->get<int64_t>();
    return received > 0 && received <= time && time < until && until - received <= segmentFreshnessLimitMs &&
        metadata.value("complete", false) && metadata.value("expectedSize", uint64_t{0}) == size &&
        stringField(metadata, "validatorType") == "etag" && strongEtag(stringField(metadata, "validator"));
}
inline bool retainedResume(const fs::path &part,const std::string &identity,const std::string& key,bool* storageUnavailable=nullptr) {
    if(storageUnavailable)*storageUnavailable=false;
    try {
      const auto metadata=checkpoint::read(resumeMetadata(part),64*1024,1,"resumeProtocol");std::error_code ec;
      const auto hex=[](std::string v){return std::string(16-v.size(),'0')+v;};
      if(part.filename()!=wide(hex(digestKey(identity))+hex(digestKey("resume:"+identity))+".part"))return false;
      const auto status=fs::symlink_status(custom_steam_library::ioPath(part),ec);if(ec||!fs::is_regular_file(status)||fs::is_symlink(status))return false;
      const auto bytes=fs::file_size(custom_steam_library::ioPath(part),ec);const auto expected=metadata.find("expectedSize");
      const auto type=stringField(metadata,"validatorType"),tag=stringField(metadata,"validator"),source=stringField(metadata,"finalSource");
      if(expected==metadata.end()||!expected->is_number_integer()||
          (!expected->is_number_unsigned()&&expected->get<int64_t>()<0)||expected->get<uint64_t>()>capacity::maxAssetBytes||
          !metadata.contains("complete")||!metadata["complete"].is_boolean()||!metadata.contains("resumeProtocol")||metadata["resumeProtocol"]!=1) return false;
      if(type!="etag"&&type!="last-modified") return false;
      if(type=="etag"&&!strongEtag(tag)) return false;
      if(type=="last-modified"&&!strongModifiedDate(tag,stringField(metadata,"validatorDate"))) return false;
      sourceUrl(source);
      URL_COMPONENTS url{};url.dwStructSize=sizeof url;url.dwUrlPathLength=url.dwExtraInfoLength=DWORD(-1);const auto wideSource=wide(source);
      const bool artwork=identity.starts_with(key+"\nstatic\n");
      if(!WinHttpCrackUrl(wideSource.c_str(),0,0,&url)||!sourceGameMatches(std::wstring(url.lpszUrlPath,url.dwUrlPathLength),key,artwork))return false;
      const auto total=expected->get<uint64_t>();const bool complete=metadata["complete"].get<bool>();
      if(complete?(!total||bytes!=total):(total&&bytes>=total))return false;
      return !ec&&bytes>0&&bytes<=capacity::maxAssetBytes&&stringField(metadata,"identity")==identity&&usableValidator(tag);
    }catch(const checkpoint::UpgradeRequired&){throw;}catch(const checkpoint::ReadUnavailable&){if(storageUnavailable)*storageUnavailable=true;return false;}catch(...){return false;}
  }

struct WorkerContext {
  // All lanes retain the receipt that admitted this worker; a later AC cannot
  // revive work that crossed an unobserved DC/unknown transition.
  const powerPolicy::Ticket powerTicket=powerPolicy::ticket();
  std::mutex gate, budget,waitGate;std::condition_variable changed;uint64_t revision=0;
  std::atomic<int> requestedLanes{1};
  std::atomic<unsigned> activeClaims{0};
  bool retiring=false;
  void wakeLanes(){std::lock_guard lock(waitGate);++revision;changed.notify_all();}
  uint64_t checkedAt=0, diskAt=0, sinceDisk=0, used=0, available=0;
  std::atomic<bool> cancelled{false};
  std::string failure;
  static constexpr uint64_t stagingLimit=6ull*1024*1024*1024;
  explicit WorkerContext(const fs::path &root) {
    std::error_code ec;size_t count=0;
    fs::directory_iterator it(custom_steam_library::ioPath(root/L"cache"/L"jobs"/L"game-media"),ec),end;
    // A fresh absent staging directory is empty. Failed observation of an
    // existing directory is not permission to spend an unknown cache budget.
    if(ec){if(ec!=std::errc::no_such_file_or_directory)failure="media-storage-unavailable";return;}
    for(;!ec&&it!=end&&count<8192;it.increment(ec),++count) {
      const auto name=it->path().filename().wstring();
      if(it->path().extension()!=L".part"&&name.find(L".part.corrupt.")==std::wstring::npos)continue;
      const bool link=it->is_symlink(ec);if(ec)break;if(link)continue;
      const bool regular=it->is_regular_file(ec);if(ec)break;if(!regular)continue;
      const auto bytes=it->file_size(ec);if(ec)break;used+=bytes;
    }
    if(ec)failure="media-storage-unavailable";
  }
  void trim(const fs::path &root) {
    struct Item {fs::path file;uint64_t bytes;fs::file_time_type at;};std::vector<Item> old;
    std::error_code ec;size_t count=0;const auto folder=root/L"cache"/L"jobs"/L"game-media";
    const auto target=stagingLimit-2*capacity::maxAssetBytes;
    if(used<=target) return;
    for(fs::directory_iterator it(custom_steam_library::ioPath(folder),ec),end;!ec&&it!=end&&count<8192;it.increment(ec),++count) {
      const auto name=it->path().filename().wstring();
      if(name.size()!=37||name.substr(32)!=L".part"||name.substr(0,32).find_first_not_of(L"0123456789abcdef")!=std::wstring::npos||
          it->is_symlink(ec)||!it->is_regular_file(ec)) continue;
      try {
        auto metadata=it->path();metadata.replace_extension(L".resume.json");
        const auto info=checkpoint::read(metadata,64*1024,1,"resumeProtocol");const auto identity=stringField(info,"identity");
        if(identity.empty()||!retainedResume(it->path(),identity,identity.substr(0,identity.find('\n'))))continue;
        old.push_back({it->path(),it->file_size(),it->last_write_time()});
      }catch(...){}
    }
    std::sort(old.begin(),old.end(),[](const auto&a,const auto&b){return a.at<b.at;});
    for(const auto &item:old) {
      if(used<=target) break;ec.clear();
      if(fs::remove(custom_steam_library::ioPath(item.file),ec)&&!ec) {used=item.bytes>used?0:used-item.bytes;auto metadata=item.file;metadata.replace_extension(L".resume.json");fs::remove(custom_steam_library::ioPath(metadata),ec);}
    }
  }
  void collectAbandoned(const fs::path& root) {
    const auto folder=root/L"cache"/L"jobs"/L"game-media";std::error_code ec;size_t count=0;
    bool ownershipReadable=false;const auto records=Queue(root).temporaryRecords(&ownershipReadable);
    // Failed observation is not evidence that old files have no owner. Keep
    // ordinary tracking repair unchanged; only skip this destructive collector.
    if(!ownershipReadable)return;
    for(fs::directory_iterator it(custom_steam_library::ioPath(folder),ec),end;!ec&&it!=end&&count<8192;it.increment(ec),++count) {
      const auto name=it->path().filename().wstring();
      if(name.size()!=37||name.substr(32)!=L".part"||name.substr(0,32).find_first_not_of(L"0123456789abcdef")!=std::wstring::npos||
          records.contains(utf8(name))||it->is_symlink(ec)||!it->is_regular_file(ec))continue;
      auto metadata=it->path();metadata.replace_extension(L".resume.json");
      const bool checkpoint=fs::exists(custom_steam_library::ioPath(metadata),ec);if(ec||checkpoint){ec.clear();continue;}
      const auto stamp=it->last_write_time(ec);if(ec||fs::file_time_type::clock::now()-stamp<std::chrono::hours(24)){ec.clear();continue;}
      const auto bytes=it->file_size(ec);if(ec){ec.clear();continue;}
      if(fs::remove(custom_steam_library::ioPath(it->path()),ec)&&!ec)release(bytes);ec.clear();
    }
  }
  void reserve(const fs::path &root,uint64_t bytes) {
    std::lock_guard lock(budget);
    if(bytes>stagingLimit||used>stagingLimit-bytes) throw std::runtime_error("media-staging-budget-full");
    const auto tick=GetTickCount64();
    if(!diskAt||tick-diskAt>=1000) {
      std::error_code ec;const auto space=fs::space(custom_steam_library::ioPath(root),ec);
      if(ec) throw std::runtime_error("media-storage-unavailable");
      available=space.available;sinceDisk=0;diskAt=tick;
    }
    if(available<capacity::diskReserveBytes||sinceDisk>available-capacity::diskReserveBytes||
        bytes>available-capacity::diskReserveBytes-sinceDisk) throw std::runtime_error("media-disk-space-low");
    used+=bytes;sinceDisk+=bytes;
  }
  void release(uint64_t bytes) {std::lock_guard lock(budget);used=bytes>used?0:used-bytes;}
};

class Worker {
  Queue queue_;
  IdentityPorts identity_;
  Limits limits_;
  std::string token_;
  HANDLE parent_;
  std::shared_ptr<WorkerContext> context_;
  std::shared_ptr<sleeppower::task::Permit> sharedPower_;
  int64_t taskSessionDeadline_=0;
  std::string key_;
  std::unique_ptr<InternetHandle> session_;
  std::map<std::string,std::wstring> localAliases_;
  bool routesLoaded_=false,hostsReadable_=false;
  enum class VideoRoute { loopbackAlias, loopbackOriginal, directOriginal, directAlternate };
  VideoRoute videoRoute_ = VideoRoute::loopbackAlias;
  MediaNetworkObservation network_;
  enum class NetworkStage { store, artwork, video };
  NetworkStage networkStage_=NetworkStage::store;
  bool retriedFinalVideoRoute_ = false;
  bool reconsideredSlowVideoRoutes_ = false;
  uint64_t videoWindowMs_ = 0, videoWindowBytes_ = 0;

  void resetVideoWindow() {
    videoWindowMs_ = videoWindowBytes_ = 0;
  }

  bool slowVideoWindow() {
    constexpr uint64_t sampleMs = 8000;
    constexpr uint64_t minimumBytesPerSecond = 384 * 1024;
    if (videoWindowMs_ < sampleMs) return false;
    const bool slow = videoWindowBytes_ * 1000 < videoWindowMs_ * minimumBytesPerSecond;
    resetVideoWindow();
    return slow;
  }
  std::map<std::wstring,std::wstring> directVideoAddresses_;
  std::set<std::string> externalHostsOverrides_;
  void invalidateLocalAliases(){
    localAliases_.clear();
    externalHostsOverrides_.clear();
    routesLoaded_=false;
  }
  void refreshTaskRoutes(){
    directVideoAddresses_.clear();
    if(!routesLoaded_)return;
    auto previousLocal=std::move(localAliases_);
    auto previousOverrides=std::move(externalHostsOverrides_);
    invalidateLocalAliases();
    loadLocalAliases();
    // A pooled connection can outlive a change in the local accelerator.
    if(previousLocal!=localAliases_||previousOverrides!=externalHostsOverrides_)session_.reset();
  }
  void loadLocalAliases(){
    if(!routesLoaded_){
      routesLoaded_=true;
      hostsReadable_=videoHosts::readMappings(videoHosts::directory(),[&](const auto& host,const auto& address){
        if(address=="127.0.0.1")localAliases_.insert_or_assign(host,L"127.0.0.1");
        else if(address=="::1")localAliases_.try_emplace(host,L"::1");
        else externalHostsOverrides_.insert(host);
      });
    }
  }
  std::string requestRoute(const std::string& source){
    loadLocalAliases();
    return custom_steam_library::network_policy::acceleratedUrl(source,[&](const std::string& host){return localAliases_.contains(host);});
  }
  static std::string_view videoHost(std::string_view url) {
    if(!url.starts_with("https://")) return {};
    url.remove_prefix(8);
    return url.substr(0,url.find('/'));
  }
  static bool modernVideo(std::string_view url) {
    const auto host=videoHost(url);
    return (host=="video.akamai.steamstatic.com"||host=="video.fastly.steamstatic.com"||
            host=="video.cloudflare.steamstatic.com"||host=="video.steamstatic.com"||
            host=="video.st.dl.eccdnx.com")&&url.substr(8+host.size()).starts_with("/store_trailers/");
  }
  static bool steamArtwork(std::string_view url) {
    const auto host = videoHost(url);
    if (host != "shared.akamai.steamstatic.com" && host != "shared.fastly.steamstatic.com" &&
        host != "shared.cloudflare.steamstatic.com" && host != "shared.steamstatic.com" &&
        host != "cdn.cloudflare.steamstatic.com" && host != "steamcdn-a.akamaihd.net") return false;
    const auto path = url.substr(8 + host.size());
    return path.starts_with("/store_item_assets/steam/apps/") || path.starts_with("/steam/apps/");
  }
  static bool wallpaperStoreRequest(std::string_view url) {
    return url.starts_with("https://store.steampowered.com/api/appdetails?") ||
           url.starts_with("https://store.steampowered.com/app/");
  }
  std::optional<std::wstring> publicSteamAddress(const std::wstring& host) {
    if(const auto cached=directVideoAddresses_.find(host);cached!=directVideoAddresses_.end()) return cached->second;
    PDNS_RECORD result=nullptr;
    if(DnsQuery_W(host.c_str(),DNS_TYPE_A,DNS_QUERY_NO_HOSTS_FILE|DNS_QUERY_NO_MULTICAST|DNS_QUERY_BYPASS_CACHE,
                  nullptr,&result,nullptr)!=ERROR_SUCCESS) return {};
    std::optional<std::wstring> address;
    for(auto* record=result;record;record=record->pNext) {
      if(record->wType!=DNS_TYPE_A) continue;
      const auto* ip=reinterpret_cast<const unsigned char*>(&record->Data.A.IpAddress);
      if(ip[0]==0||ip[0]==10||ip[0]==127||ip[0]>=224||(ip[0]==169&&ip[1]==254)||
         (ip[0]==172&&ip[1]>=16&&ip[1]<=31)||(ip[0]==192&&ip[1]==168)||
         (ip[0]==100&&ip[1]>=64&&ip[1]<=127)) continue;
      address=std::to_wstring(ip[0])+L"."+std::to_wstring(ip[1])+L"."+
              std::to_wstring(ip[2])+L"."+std::to_wstring(ip[3]);
      break;
    }
    DnsRecordListFree(result,DnsFreeRecordList);
    if(address) directVideoAddresses_.emplace(host,*address);
    return address;
  }
  bool advanceVideoRoute(const std::string& source,bool retryFinal=false) {
    if(!modernVideo(source)) return false;
    if(videoRoute_ != VideoRoute::directAlternate) {
      videoRoute_ = static_cast<VideoRoute>(static_cast<unsigned>(videoRoute_) + 1);
      resetVideoWindow();
      session_.reset();
      return true;
    }
    // One reconnect per task covers a transient failure on the final CDN.
    // Keep the existing byte checkpoint and revalidate it in downloadFileOnce.
    if(!retryFinal||retriedFinalVideoRoute_) return false;
    retriedFinalVideoRoute_=true;
    session_.reset();
    directVideoAddresses_.clear();
    waitRetry(500);
    return true;
  }
  bool switchSlowVideoRoute(const std::string& source) {
    if (videoRoute_ != VideoRoute::directAlternate) return advanceVideoRoute(source);
    if (reconsideredSlowVideoRoutes_ || !modernVideo(source)) return false;
    // An earlier route can recover while the final CDN is trickling. Give
    // the normal 302-first order one more pass without resetting the task budget.
    reconsideredSlowVideoRoutes_ = true;
    videoRoute_ = VideoRoute::loopbackAlias;
    resetVideoWindow();
    session_.reset();
    directVideoAddresses_.clear();
    invalidateLocalAliases();
    return true;
  }
  static bool videoBodyRouteFailure(std::string_view error) {
    return error=="media-network-read-failed"||error=="media-download-truncated"||
           error=="media-download-empty"||error=="media-network-video-route-slow"||error=="media-network-artwork-route-slow";
  }
  void waitRetry(DWORD delay){const auto until=GetTickCount64()+delay;do{check();progress("retrying",bytes_,0,true);const auto tick=GetTickCount64();if(tick>=until)return;WaitForSingleObject(parent_,DWORD((std::min)(uint64_t{100},until-tick)));}while(true);}

  uint64_t started_ = GetTickCount64(), taskStarted_ = 0, taskProgressAt_ = 0, lastReport_ = 0,
           lastCheck_ = 0;
  uint64_t bytes_ = 0, taskBudget_ = automaticAttemptMs;
  TimeoutStage timeoutStage_ = TimeoutStage::unreported;
  std::string lastPhase_;
  void requireSharedPower() const {
    if(!sharedPower_||!sharedPower_->current())throw std::runtime_error(sleeppower::task::paused);
  }
  // Keep one original permit through the Store/Queue commit seams; the
  // canonical pause is not a transfer failure and must not spend retry debt.
  std::function<bool()> commitPower() const {
    return [this]{requireSharedPower();return true;};
  }
  void recordResult(const std::string& key,bool ok,const std::string& reason={},int64_t retryAt=0,
      const std::string& identityStamp={},const Json& shortcutObservation=Json{},
      const Json& identityObservation=Json{},TimeoutStage timeoutStage=TimeoutStage::unreported) {
    network_.elapsedMs=GetTickCount64()-taskStarted_;
    queue_.result(token_,key,ok,reason,retryAt,identityStamp,shortcutObservation,identityObservation,timeoutStage,nullptr,commitPower(),&network_);
  }
  void check(bool force=false) {
    requireSharedPower();
    if(taskSessionDeadline_&&now()>=taskSessionDeadline_)throw std::runtime_error("media-task-timeout");
    const auto tick=GetTickCount64();
    if(context_->cancelled.load()||WaitForSingleObject(parent_,0)!=WAIT_TIMEOUT) throw std::runtime_error("media-download-cancelled");
    if(taskStarted_&&tick-taskStarted_>=taskBudget_)throw std::runtime_error("media-task-time-budget");
    if(tick-started_>=limits_.session||(taskStarted_&&tick-(std::max)(taskStarted_,taskProgressAt_)>=limits_.task)) throw std::runtime_error("media-task-timeout");
    std::lock_guard lock(context_->gate);
    if(!force&&tick-context_->checkedAt<1000) return;
    context_->checkedAt=tick;
    if(!powerPolicy::current(context_->powerTicket))throw std::runtime_error("media-stale-wallpaper-power");
    SYSTEM_POWER_STATUS power{};
    if(!ymcc::powerSource::read(power)||power.ACLineStatus!=1||power.SystemStatusFlag==1) throw std::runtime_error("media-download-power-paused");
    if(!queue_.allowed(token_)) throw std::runtime_error("media-download-cancelled");
  }
  void progress(const std::string &phase, uint64_t bytes, uint64_t total,
                bool force = false) {
    if (GetTickCount64() - lastReport_ < 1000 &&
        (!force || phase == lastPhase_))
      return;
    check();
    lastReport_ = GetTickCount64();
    lastPhase_ = phase;
    int wanted=1;
    if (!queue_.progress(token_, key_, phase, bytes, total,growthLimit_>1?&wanted:nullptr))
      throw std::runtime_error("media-download-cancelled");
    if(wanted>1){
      std::lock_guard lock(context_->waitGate);
      const int count=(std::min)(wanted,growthLimit_);
      if(count>context_->requestedLanes){
        context_->requestedLanes=count;
        if(appendEvent_)SetEvent(appendEvent_);
        ++context_->revision;context_->changed.notify_all();
      }
    }
  }
  struct Reply {
    std::unique_ptr<InternetHandle> connection, request;
    MediaNetworkObservation::Totals* stats=nullptr;
    bool replayedAliasTimeout=false;
    bool read(char* buffer,DWORD size,DWORD& count) {
      const auto start=GetTickCount64();
      const auto success=WinHttpReadData(request->value,buffer,size,&count);
      if(success){
        stats->bytes+=count;
        if(count&&replayedAliasTimeout){
          ++stats->recoveredAliasTimeouts;
          replayedAliasTimeout=false;
        }
      }
      else stats->lastWin32=GetLastError();
      stats->waitMs+=GetTickCount64()-start;
      return success!=FALSE;
    }
    bool confirmedLoopback=false;
    void observePeer() {
#if defined(_WS2DEF_) && defined(WINHTTP_OPTION_CONNECTION_INFO)
      WINHTTP_CONNECTION_INFO info{};
      DWORD bytes=info.cbSize=sizeof info;
      if(!WinHttpQueryOption(request->value,WINHTTP_OPTION_CONNECTION_INFO,&info,&bytes)||bytes<sizeof info)return;
      const auto& remote=info.RemoteAddress;
      bool loopback=false;
      if(remote.ss_family==AF_INET){
        const auto& address=reinterpret_cast<const SOCKADDR_IN&>(remote).sin_addr;
        loopback=address.S_un.S_un_b.s_b1==127;
      }else if(remote.ss_family==AF_INET6){
        const auto& address=reinterpret_cast<const SOCKADDR_IN6&>(remote).sin6_addr;
        loopback=IN6_IS_ADDR_LOOPBACK(&address)||(IN6_IS_ADDR_V4MAPPED(&address)&&address.u.Byte[12]==127);
      }else return;
      confirmedLoopback=loopback;
      if(loopback)++stats->loopbackPeers;else ++stats->otherPeers;
#endif
    }
    std::string source;
    bool directVideo = false, loopback = false, shortHeaderWait = false;
    DWORD status=0;
    uint64_t openedAt = 0;
    std::string header(DWORD field) const {
      wchar_t value[8192]{};DWORD size=sizeof value;
      if(!WinHttpQueryHeaders(request->value,field,WINHTTP_HEADER_NAME_BY_INDEX,value,&size,WINHTTP_NO_HEADER_INDEX)) return {};
      return utf8(value);
    }
    std::optional<std::string> uniqueHeader(DWORD field) const {
      wchar_t value[8192]{};
      DWORD size=sizeof value,index=0;
      if(!WinHttpQueryHeaders(request->value,field,WINHTTP_HEADER_NAME_BY_INDEX,value,&size,&index)) {
        if(GetLastError()==ERROR_WINHTTP_HEADER_NOT_FOUND) return std::string{};
        return {};
      }
      auto result=utf8(value);
      size=sizeof value;
      if(WinHttpQueryHeaders(request->value,field,WINHTTP_HEADER_NAME_BY_INDEX,value,&size,&index)||
         GetLastError()!=ERROR_WINHTTP_HEADER_NOT_FOUND) return {};
      return result;
    }
  };
  std::unique_ptr<Reply> sendRequest(const std::string& source,const std::string& current,
    const std::wstring& headers,bool local,bool bypassHosts,bool probe,DWORD quickHeadersMs=0) {
    check();
    if(!session_) {
      session_=std::make_unique<InternetHandle>(WinHttpOpen(L"YeManCC Shared Wallpaper/1",WINHTTP_ACCESS_TYPE_NO_PROXY,WINHTTP_NO_PROXY_NAME,WINHTTP_NO_PROXY_BYPASS,0));
      if(!WinHttpSetTimeouts(session_->value,custom_steam_library::network_policy::resolveMs,custom_steam_library::network_policy::connectMs,custom_steam_library::network_policy::ioMs,custom_steam_library::network_policy::ioMs)) throw std::runtime_error("media-network-timeouts-unavailable");
    }
    const auto url=sourceUrl(current);URL_COMPONENTS p{};p.dwStructSize=sizeof p;
    p.dwHostNameLength=p.dwUrlPathLength=p.dwExtraInfoLength=DWORD(-1);
    if(!WinHttpCrackUrl(url.c_str(),0,0,&p)) throw std::runtime_error("media-source-denied");
    std::wstring host(p.lpszHostName,p.dwHostNameLength),path(p.lpszUrlPath,p.dwUrlPathLength);
    if(!sourceGameMatches(path,key_,networkStage_==NetworkStage::artwork)) throw std::runtime_error("media-source-identity-mismatch");
    if(p.dwExtraInfoLength) path.append(p.lpszExtraInfo,p.dwExtraInfoLength);
    auto reply=std::make_unique<Reply>();reply->source=current;reply->directVideo=bypassHosts&&modernVideo(current);reply->loopback=local&&!bypassHosts&&localAliases_.contains(utf8(host));
    using Routes=MediaNetworkObservation;
    const auto route=probe?Routes::probe:
        networkStage_==NetworkStage::store?(reply->loopback?Routes::storeLocal:Routes::storeNative):
        networkStage_==NetworkStage::artwork?(reply->loopback?Routes::artLocal:Routes::artNative):
        reply->loopback?Routes::videoLocal:
        modernVideo(source)&&videoRoute_==VideoRoute::directAlternate?Routes::videoAlternate:Routes::videoNative;
    auto& stats=network_.routes[route];
    reply->stats=&stats;
    const auto routeStart=GetTickCount64();
    if(stats.requests==0)stats.firstAtMs=routeStart-taskStarted_;
    ++stats.requests;
    struct HeaderTimer {
      Routes::Totals& stats;
      uint64_t start;
      ~HeaderTimer(){stats.waitMs+=GetTickCount64()-start;}
    } timer{stats,routeStart};
    reply->connection=std::make_unique<InternetHandle>(WinHttpConnect(session_->value,host.c_str(),p.nPort,0));
    reply->request=std::make_unique<InternetHandle>(WinHttpOpenRequest(reply->connection->value,L"GET",path.c_str(),nullptr,WINHTTP_NO_REFERER,WINHTTP_DEFAULT_ACCEPT_TYPES,WINHTTP_FLAG_SECURE));
    namespace policy=custom_steam_library::network_policy;
    const DWORD ioTimeout=probe?1500:local?policy::localIoMs:policy::ioMs;
    DWORD responseTimeout=quickHeadersMs?quickHeadersMs:ioTimeout,redirect=WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
    reply->shortHeaderWait=quickHeadersMs!=0;
    if(!WinHttpSetTimeouts(reply->request->value,probe?1500:local?policy::localResolveMs:policy::resolveMs,probe?1500:local?policy::localConnectMs:policy::connectMs,ioTimeout,responseTimeout)||
        !WinHttpSetOption(reply->request->value,WINHTTP_OPTION_RECEIVE_RESPONSE_TIMEOUT,&responseTimeout,sizeof responseTimeout)) throw std::runtime_error("media-network-timeouts-unavailable");
    if(!WinHttpSetOption(reply->request->value,WINHTTP_OPTION_REDIRECT_POLICY,&redirect,sizeof redirect)) throw std::runtime_error("media-redirect-policy-failed");
    // Keep the original TLS hostname and bypass only this request's Hosts mapping.
    const auto routeHost=utf8(host);
    auto loopback=localAliases_.find(routeHost);
    const bool externalOverride=externalHostsOverrides_.contains(routeHost);
    if(reply->loopback&&externalOverride){
      // A competing Hosts entry must not steal the explicitly selected loopback route.
      auto& address=loopback->second;
      if(!WinHttpSetOption(reply->request->value,WINHTTP_OPTION_RESOLUTION_HOSTNAME,
          address.data(),DWORD((address.size()+1)*sizeof(wchar_t))))
        throw std::runtime_error("media-network-open-failed");
    }
    if(bypassHosts&&(externalOverride||loopback!=localAliases_.end())) {
      if(!modernVideo(current)&&!(wallpaperStoreRequest(source)&&wallpaperStoreRequest(current))&&
         !(steamArtwork(source)&&steamArtwork(current)))
        throw std::runtime_error("media-network-direct-video-route-unavailable");
      auto address=publicSteamAddress(host);
      check();
      if(!address||!WinHttpSetOption(reply->request->value,WINHTTP_OPTION_RESOLUTION_HOSTNAME,
          address->data(),DWORD((address->size()+1)*sizeof(wchar_t))))
        throw std::runtime_error("media-network-direct-video-route-unavailable");
    }
    if(!headers.empty()&&!WinHttpAddRequestHeaders(reply->request->value,headers.c_str(),DWORD(-1),WINHTTP_ADDREQ_FLAG_ADD|WINHTTP_ADDREQ_FLAG_REPLACE)) throw std::runtime_error("media-network-headers-failed");
    requireSharedPower();
    if(!WinHttpSendRequest(reply->request->value,WINHTTP_NO_ADDITIONAL_HEADERS,0,WINHTTP_NO_REQUEST_DATA,0,0,0)){
      stats.lastWin32=GetLastError();
      throw std::runtime_error("media-network-request-failed-"+std::to_string(stats.lastWin32));
    }
    requireSharedPower();
    return reply;
  }
  std::unique_ptr<Reply> openOnce(const std::string &source,const std::wstring &headers,bool local,bool bypassHosts=false,
                                  bool probe=false,std::unique_ptr<Reply> sent={},DWORD quickHeadersMs=0,
                                  bool* aliasTimedOut=nullptr) {
    const auto openingStarted = GetTickCount64();
    std::string current=source;
    for(int redirects=0;redirects<4;++redirects) {
      const bool advanced=bool(sent);
      auto reply=advanced?std::move(sent):sendRequest(source,current,headers,local,bypassHosts,probe,redirects==0?quickHeadersMs:0);
      requireSharedPower();
      auto& stats=*reply->stats;
      const auto receiveStarted=GetTickCount64();
      if(!WinHttpReceiveResponse(reply->request->value,nullptr)){
        stats.lastWin32=GetLastError();
        if(aliasTimedOut&&reply->shortHeaderWait&&reply->loopback&&stats.lastWin32==ERROR_WINHTTP_TIMEOUT)
          *aliasTimedOut=true;
        stats.waitMs+=GetTickCount64()-receiveStarted;
        throw std::runtime_error("media-network-request-failed-"+std::to_string(stats.lastWin32));
      }
      stats.waitMs+=GetTickCount64()-receiveStarted;
      if(reply->shortHeaderWait){
        DWORD bodyTimeout=custom_steam_library::network_policy::localIoMs;
        if(!WinHttpSetOption(reply->request->value,WINHTTP_OPTION_RECEIVE_TIMEOUT,&bodyTimeout,sizeof bodyTimeout))
          throw std::runtime_error("media-network-timeouts-unavailable");
      }
      if(advanced)++stats.aheadReceived;
      requireSharedPower();
      reply->observePeer();
      DWORD size=sizeof reply->status;
      if(!WinHttpQueryHeaders(reply->request->value,WINHTTP_QUERY_STATUS_CODE|WINHTTP_QUERY_FLAG_NUMBER,WINHTTP_HEADER_NAME_BY_INDEX,&reply->status,&size,WINHTTP_NO_HEADER_INDEX)) throw std::runtime_error("media-http-response-invalid");
      stats.lastStatus=reply->status;
      if(reply->status>=300&&reply->status<400) {
        if(probe)return reply;
        const auto location=reply->header(WINHTTP_QUERY_LOCATION);if(location.empty()) throw std::runtime_error("media-redirect-invalid");
        current=combineUrl(current,location);continue;
      }
      reply->openedAt = openingStarted;
      return reply;
    }
    throw std::runtime_error("media-too-many-redirects");
  }
  static uint64_t number(const std::string &value) {
    if(value.empty()||value.size()>20||value.find_first_not_of("0123456789")!=std::string::npos) throw std::runtime_error("media-http-length-invalid");
    try{return std::stoull(value);}catch(...){throw std::runtime_error("media-http-length-invalid");}
  }
  static bool localRoute(VideoRoute route) {
    return route==VideoRoute::loopbackAlias||route==VideoRoute::loopbackOriginal;
  }
  std::string videoEndpoint(const std::string& source,VideoRoute route) const {
    constexpr auto alias="video.st.dl.eccdnx.com";
    const auto host=videoHost(source);
    switch(route) {
    case VideoRoute::loopbackAlias:
      if(!localAliases_.contains(alias))return {};
      return "https://"+std::string(alias)+source.substr(8+host.size());
    case VideoRoute::loopbackOriginal:
      if(host==alias||!localAliases_.contains(std::string(host)))return {};
      return source;
    case VideoRoute::directOriginal:
      return source;
    case VideoRoute::directAlternate:
      return std::string("https://")+(host=="video.fastly.steamstatic.com"?
          "video.akamai.steamstatic.com":"video.fastly.steamstatic.com")+source.substr(8+host.size());
    }
    return {};
  }
  DWORD localHlsHeaderLimit(std::string_view source,bool segment) const {
    // Shorten only the first local header wait when a second 302 route
    // exists. Body reads and the last mapped endpoint keep their full budget.
    if(videoRoute_!=VideoRoute::loopbackAlias||videoHost(source)==videoHosts::alias||
       !localAliases_.contains(std::string(videoHost(source))))return 0;
    return (segment||source.substr(0,source.find_first_of("?#")).ends_with(".m3u8"))?1800:0;
  }
  std::unique_ptr<Reply> openVideo(const std::string& source,const std::wstring& headers,std::unique_ptr<Reply> sent={},bool segment=false) {
    bool aliasTimedOut=false;
    for(;;) {
      loadLocalAliases();
      network_.videoAliasAbsent=hostsReadable_&&!localAliases_.contains(videoHosts::alias);
      const auto url=videoEndpoint(source,videoRoute_);
      const bool local=localRoute(videoRoute_);
      if(url.empty()){advanceVideoRoute(source);continue;}
      try {
        if(sent&&(!local||url!=sent->source))sent.reset();
        auto reply = openOnce(url, headers, local, !local, false, std::move(sent),localHlsHeaderLimit(source,segment),&aliasTimedOut);
        // Rate limits retain the existing queue's backoff instead of hopping CDN.
        const auto code=reply->status;
        reply->replayedAliasTimeout=aliasTimedOut&&videoRoute_==VideoRoute::loopbackOriginal&&
            reply->loopback&&reply->confirmedLoopback&&reply->source==source&&(code==200||code==206);
        if(code!=403&&code!=404&&code!=421&&code!=408&&code!=500&&code!=502&&code!=503&&code!=504)
          return reply;
        reply.reset();
        if(advanceVideoRoute(source,code==408||code>=500)) continue;
        throw std::runtime_error("media-http-"+std::to_string(code));
      } catch(const std::exception& error) {
        const std::string_view reason=error.what();
        const bool retry=reason.starts_with("media-network-request-failed")||
            reason=="media-network-open-failed"||reason=="media-network-direct-video-route-unavailable";
        if(!retry||!advanceVideoRoute(source,true)) throw;
      }
    }
  }
  template<class Consume>
  auto receive(const std::string& source,const std::wstring& headers,bool bypassArtworkHosts,Consume consume){
    if(modernVideo(source)) return consume(openVideo(source,headers));
    namespace policy=custom_steam_library::network_policy;
    const auto route=bypassArtworkHosts?source:requestRoute(source);bool canonical=route==source;
    const std::string sourceHost(videoHost(source));
    const bool sourceLoopback=localAliases_.contains(sourceHost);
    const bool isArtwork=steamArtwork(source);
    const bool mappedArtwork=!bypassArtworkHosts&&isArtwork&&sourceLoopback;
    const bool store=wallpaperStoreRequest(source);
    if(store)network_.storeAliasAbsent=hostsReadable_&&!sourceLoopback&&!localAliases_.contains(videoHosts::storeAlias);
    const bool canBypassStoreHosts=store&&(sourceLoopback||externalHostsOverrides_.contains(sourceHost));
    const bool artworkDirectOverride=isArtwork&&!sourceLoopback&&externalHostsOverrides_.contains(sourceHost);
    bool bypassStoreHosts=canBypassStoreHosts&&!sourceLoopback;
    bool retriedStoreBody=false;
    for(int attempt=0;attempt<policy::maxAttempts;++attempt){
      check();DWORD delay=DWORD(500*(attempt+1));
      if(attempt>0)progress("requesting",bytes_,0,true);
      try{
        auto reply=openOnce(canonical?source:route,headers,
            !canonical||mappedArtwork||(canBypassStoreHosts&&!bypassStoreHosts),
            bypassStoreHosts||bypassArtworkHosts||(canonical&&artworkDirectOverride));
        const bool routeRejected=reply->status==403||reply->status==404||reply->status==421;
        const bool fallback=(!canonical||(canBypassStoreHosts&&!bypassStoreHosts))&&routeRejected;
        if((!fallback&&!policy::retryableHttp(reply->status))||attempt+1==policy::maxAttempts)
          return consume(std::move(reply));
        const auto retry=reply->header(WINHTTP_QUERY_RETRY_AFTER);
        if(!retry.empty()&&retry.size()<=9&&std::all_of(retry.begin(),retry.end(),[](unsigned char c){return c>='0'&&c<='9';}))delay=DWORD((std::min)(uint64_t(policy::maxRetryAfterMs),number(retry)*1000));
        if(canBypassStoreHosts&&reply->status!=429&&
           (fallback||(attempt>=1&&(reply->status==408||reply->status>=500)))) bypassStoreHosts=true;
        if(fallback||attempt>=1)canonical=true;
      }catch(const std::exception& error){
        if(attempt+1==policy::maxAttempts)throw;
        const std::string_view failure=error.what();
        const bool bodyFailure=store&&(failure=="media-network-read-failed"||failure=="media-network-store-metadata-invalid"||
            failure=="media-download-truncated"||failure=="media-download-empty");
        if(bodyFailure){
          // Discard the partial document. Charge one fresh GET to the same attempt
          // budget; canonical alone may still resolve to the failed local route.
          if(retriedStoreBody)throw;
          retriedStoreBody=true;
          if(!canonical||(sourceLoopback&&!bypassStoreHosts))delay=0;
          canonical=true;
          bypassStoreHosts=canBypassStoreHosts;
        }else{
          if(!failure.starts_with("media-network-request-failed")&&failure!="media-network-open-failed")throw;
          if(attempt>=1){canonical=true;bypassStoreHosts=canBypassStoreHosts;}
        }
      }
      // Preserve verified source and Range/If-Range; drop poisoned connections.
      session_.reset();waitRetry(delay);
    }
    throw std::runtime_error("media-network-request-failed");
  }
  std::unique_ptr<Reply> open(const std::string& source,const std::wstring& headers={},bool bypassArtworkHosts=false){
    return receive(source,headers,bypassArtworkHosts,[](std::unique_ptr<Reply> reply){return reply;});
  }
  std::string request(const std::string &source,uint64_t cap=2*1024*1024) {
    for(;;) {
      try {
        return receive(source,{},false,[&](std::unique_ptr<Reply> reply){return requestBody(*reply,cap);});
      }
      catch(const std::exception& error) {
        if(!videoBodyRouteFailure(error.what())||!advanceVideoRoute(source,true)) throw;
      }
    }
  }
  std::string requestBody(Reply& reply,uint64_t cap) {
    if(reply.status!=200) throw std::runtime_error("media-http-"+std::to_string(reply.status));
    const auto length=reply.header(WINHTTP_QUERY_CONTENT_LENGTH);const auto expected=length.empty()?0:number(length);
    if(expected>cap) throw std::runtime_error("media-size-invalid");
    std::string body;char buffer[64*1024];
    for(;;) {
      check();DWORD count=0;
      if(!reply.read(buffer,sizeof buffer,count)) throw std::runtime_error("media-network-read-failed");
      if(!count) break;
      if(!capacity::downloadFits(body.size(),count,cap)) throw std::runtime_error("media-size-invalid");
      body.append(buffer,count);progress("resolving",body.size(),expected);
    }
    if(expected&&body.size()!=expected) throw std::runtime_error("media-download-truncated");
    if(body.empty()) throw std::runtime_error("media-download-empty");return body;
  }
  void discard(const fs::path &part) {
    std::error_code ec;const auto bytes=fs::file_size(custom_steam_library::ioPath(part),ec);ec.clear();
    if(fs::remove(custom_steam_library::ioPath(part),ec)&&!ec) context_->release(bytes);
    ec.clear();fs::remove(custom_steam_library::ioPath(resumeMetadata(part)),ec);
  }
  void quarantineResume(const fs::path& part) {
    // Renaming keeps the exact original bytes without needing a second asset's
    // worth of free space. Refuse the retry if preservation itself fails.
    for(const auto& path:{resumeMetadata(part),part}) {
      std::error_code ec;const auto status=fs::symlink_status(custom_steam_library::ioPath(path),ec);
      if(status.type()==fs::file_type::not_found||ec==std::errc::no_such_file_or_directory)continue;
      if(ec||!fs::is_regular_file(status)||fs::is_symlink(status))throw std::runtime_error("media-cache-file-unsafe");
      auto backup=path;backup+=L".corrupt."+wide(randomId());
      if(!MoveFileExW(custom_steam_library::ioPath(path).c_str(),custom_steam_library::ioPath(backup).c_str(),MOVEFILE_WRITE_THROUGH))throw std::runtime_error("media-cache-resume-preserve-failed");
    }
  }
  bool retained(const fs::path& part,const std::string& identity){bool unavailable=false;const bool valid=retainedResume(part,identity,key_,&unavailable);if(unavailable)throw std::runtime_error("media-storage-unavailable");return valid;}
  void saveResume(const fs::path& path,const Json& metadata) {
    // Check the on-disk version again at the write boundary. A newer owner may
    // have installed a future checkpoint since this transfer began.
    try{checkpoint::read(path,64*1024,1,"resumeProtocol");}
    catch(const checkpoint::UpgradeRequired&){throw;}catch(const checkpoint::ReadUnavailable&){throw std::runtime_error("media-storage-unavailable");}catch(...){checkpoint::preserve(path);}
    checkpoint::write(path,metadata);
  }
  // Keep the slow response open until a faster endpoint proves it can
  // start a matching full response. Never append another origin to its bytes.
  static constexpr size_t videoReadBytes=64*1024;
  std::unique_ptr<Reply> fasterVideoResponse(const std::string& source,uint64_t total,
                                             const fs::path& part,std::string& prefix) {
    reconsideredSlowVideoRoutes_=true;
    invalidateLocalAliases();
    loadLocalAliases();
    const bool revisitLocal=videoRoute_==VideoRoute::directAlternate;
    for(const auto route:{VideoRoute::loopbackAlias,VideoRoute::loopbackOriginal,
                          VideoRoute::directOriginal,VideoRoute::directAlternate}) {
      const bool local=localRoute(route);
      if(revisitLocal?!local:route<=videoRoute_)continue;
      const auto url=videoEndpoint(source,route);
      if(url.empty())continue;
      try {
        auto candidate=openOnce(url,L"Accept-Encoding: identity\r\n",local,!local,true);
        if(candidate->status==429)return {};
        if(acceptVideoProbe(*candidate,local,total,part,prefix)){
          network_.probeAccepted=true;
          videoRoute_=route;
          return candidate;
        }
      }catch(const std::exception& error){
        const std::string_view reason=error.what();
        if(!reason.starts_with("media-network-")&&reason!="media-http-response-invalid")throw;
      }
    }
    return {};
  }
  bool acceptVideoProbe(Reply& candidate,bool local,uint64_t total,const fs::path& part,std::string& prefix) {
      const auto encoding=candidate.header(WINHTTP_QUERY_CONTENT_ENCODING);
      if((local&&(!candidate.loopback||!candidate.confirmedLoopback))||candidate.status!=200||
         (!encoding.empty()&&encoding!="identity")||
         candidate.uniqueHeader(WINHTTP_QUERY_CONTENT_LENGTH)!=std::to_string(total))return false;
      std::string sample(videoReadBytes,'\0');
      size_t used=0;
      const auto start=GetTickCount64();
      while(used<sample.size()){
        check();
        DWORD count=0;
        if(!candidate.read(sample.data()+used,DWORD(sample.size()-used),count)||
           !count||GetTickCount64()-start>250)return false;
        used+=count;
      }
      std::ifstream current(custom_steam_library::ioPath(part),std::ios::binary);
      std::string original(sample.size(),'\0');
      if(!current.read(original.data(),original.size())||original!=sample)return false;
      namespace policy=custom_steam_library::network_policy;
      DWORD io=local?policy::localIoMs:policy::ioMs;
      if(!WinHttpSetTimeouts(candidate.request->value,local?policy::localResolveMs:policy::resolveMs,
                             local?policy::localConnectMs:policy::connectMs,io,io)||
         !WinHttpSetOption(candidate.request->value,WINHTTP_OPTION_RECEIVE_RESPONSE_TIMEOUT,&io,sizeof io))return false;
      prefix=std::move(sample);
      return true;
  }
  static std::string partId(const std::string& identity) {
    const auto hex=[](std::string v){return std::string(16-v.size(),'0')+v;};
    return hex(digestKey(identity))+hex(digestKey("resume:"+identity));
  }
  int growthLimit_=1;
  HANDLE appendEvent_=nullptr; // Borrowed until the owner joins this lane.
  struct HlsAdvance {
    std::unique_ptr<Reply> sent;
    const std::string* next=nullptr;
    const std::function<void()>& validate;
    bool disabled=false;
    std::optional<VideoRoute> completedLocal;
    bool restored=false;
    explicit HlsAdvance(const std::function<void()>& guard):validate(guard){}
    void stop(){sent.reset();disabled=true;}
  };
  bool restoreHlsRoute(HlsAdvance& hls,const std::string& source,std::string_view reason) {
    // A slow but working 302 can be the only route. Keep completed segments
    // and return once, within this rendition and the original task deadline.
    if(!hls.completedLocal||reconsideredSlowVideoRoutes_||videoRoute_!=VideoRoute::directAlternate||
       !modernVideo(source))return false;
    if(!videoBodyRouteFailure(reason)&&!reason.starts_with("media-network-request-failed")&&
       reason!="media-network-open-failed"&&reason!="media-network-direct-video-route-unavailable"&&
       reason!="media-http-408"&&!reason.starts_with("media-http-5"))return false;
    check(true);
    invalidateLocalAliases();
    loadLocalAliases();
    const auto host=*hls.completedLocal==VideoRoute::loopbackAlias?
        std::string("video.st.dl.eccdnx.com"):std::string(videoHost(source));
    if(!localAliases_.contains(host))return false;
    videoRoute_=*hls.completedLocal;
    reconsideredSlowVideoRoutes_=true;
    hls.restored=true;
    resetVideoWindow();
    session_.reset();
    progress("retrying",bytes_,0,true);
    return true;
  }
  // A single outstanding GET overlaps the current body and its checkpoint.
  // The next iteration alone reads it, after repeating the normal slot checks.
  void sendNextSegment(HlsAdvance& ahead,const Reply& active,const std::string& source,
                       const std::string& binding,const fs::path& folder) {
    const auto& next=*ahead.next;
    ahead.next=nullptr;
    // Pool capacity stays high after siblings finish. Only live claims
    // compete for bandwidth, including a new choice joining this batch.
    if(context_->activeClaims.load()!=1)return;
    if(!active.loopback||!active.confirmedLoopback||!modernVideo(source)||!modernVideo(next)||next==source||
       videoHost(next)!=videoHost(source)||reconsideredSlowVideoRoutes_||
       (videoWindowMs_>=3000&&videoWindowBytes_*1000<videoWindowMs_*384*1024))return;
    const auto host=videoHost(active.source);
    if((videoRoute_!=VideoRoute::loopbackAlias||host!="video.st.dl.eccdnx.com")&&
       (videoRoute_!=VideoRoute::loopbackOriginal||host!=videoHost(source)))return;
    const auto part=folder/wide(partId(binding+"\n"+next)+".part");
    for(const auto& path:{part,resumeMetadata(part)}){
      std::error_code ec;
      if(fs::symlink_status(custom_steam_library::ioPath(path),ec).type()!=fs::file_type::not_found)return;
    }
    if(ahead.validate)ahead.validate();
    const auto url="https://"+std::string(host)+next.substr(8+videoHost(next).size());
    try {
      ahead.sent=sendRequest(url,url,L"Accept-Encoding: identity\r\n",true,false,false,localHlsHeaderLimit(next,true));
      ++ahead.sent->stats->aheadSent;
    }catch(const std::exception& e){
      const std::string_view reason=e.what();
      if(!reason.starts_with("media-network-"))throw;
      ahead.stop();
    }
  }
  fs::path downloadFile(const std::string &source,const std::string &binding,uint64_t cap,bool segmented,bool checkFullVideoCapacity=false,
                        std::optional<uint64_t> segmentCacheRoom={},bool artwork=false,HlsAdvance* ahead=nullptr) {
    const auto before=bytes_;
    bool bypassArtworkHosts=false;
    bool artworkLoopback=false;
    std::string artworkAlias;
    if (artwork && steamArtwork(source)) {
      const auto route = requestRoute(source);
      const auto host = videoHost(source);
      constexpr auto alias = "shared.st.dl.eccdnx.com";
      const auto path = source.substr(8 + host.size());
      if (path.starts_with("/store_item_assets/steam/apps/") && localAliases_.contains(alias))
        artworkAlias = std::string("https://") + alias + path;
      artworkLoopback = !artworkAlias.empty() || localAliases_.contains(std::string(videoHost(route))) ||
                        localAliases_.contains(std::string(host));
    }
    for(;;) {
      try {
        return downloadFileOnce(source,binding,cap,segmented,checkFullVideoCapacity,segmentCacheRoom,
                                artworkLoopback,bypassArtworkHosts,artworkAlias,ahead);
      }
      catch(const std::exception& error) {
        if(ahead)ahead->stop();
        const std::string_view reason=error.what();
        const bool bodyFailure=videoBodyRouteFailure(reason);
        const bool artworkFailure=bodyFailure||reason.starts_with("media-network-request-failed")||
            reason=="media-network-open-failed"||reason=="media-http-403"||reason=="media-http-404"||
            reason=="media-http-408"||reason=="media-http-421"||reason.starts_with("media-http-5");
        if (!artworkAlias.empty() && artworkFailure) {
          artworkAlias.clear();
          session_.reset();
        } else if(artworkLoopback&&!bypassArtworkHosts&&artworkFailure){
          bypassArtworkHosts=true;
          session_.reset();
        }else if((!bodyFailure||!advanceVideoRoute(source,true))&&
                 !(ahead&&restoreHlsRoute(*ahead,source,reason)))throw;
        bytes_=before;
      }
    }
  }
  fs::path downloadFileOnce(const std::string &source,const std::string &binding,uint64_t cap,bool segmented,
                            bool checkFullVideoCapacity,std::optional<uint64_t> segmentCacheRoom,
                            bool artworkLoopback,bool bypassArtworkHosts,const std::string& artworkAlias,HlsAdvance* ahead) {
    const auto identity=binding+"\n"+source;
    const auto id=partId(identity);
    const auto folder=queue_.root()/L"cache"/L"jobs"/L"game-media";fs::create_directories(custom_steam_library::ioPath(folder));
    const auto part=folder/wide(id+".part");const auto metadataPath=resumeMetadata(part);
    std::error_code ec;
    if(fs::is_symlink(fs::symlink_status(custom_steam_library::ioPath(part),ec))) throw std::runtime_error("media-cache-file-unsafe");
    Json metadata;try{metadata=checkpoint::read(metadataPath,64*1024,1,"resumeProtocol");}catch(const checkpoint::UpgradeRequired&){throw;}catch(const checkpoint::ReadUnavailable&){throw std::runtime_error("media-storage-unavailable");}catch(...){metadata=Json::object();}
    ec.clear();auto offset=fs::file_size(custom_steam_library::ioPath(part),ec);if(ec) offset=0;
    if(!retained(part,identity)||offset>cap) {quarantineResume(part);metadata=Json::object();offset=0;}
    if(ahead&&offset)ahead->sent.reset();
    queue_.trackTemporary(token_,utf8(part.filename().wstring()),true);
    const auto before=bytes_;bool restarted=false,reported=false;
    try {
      // Freshness only extends an exact, complete segment of the same HLS plan.
      // The fresh public response owns the bytes even when this attempt starts on 302.
      const auto cachedSource=stringField(metadata,"finalSource");
      if(segmented&&offset&&modernVideo(source)&&modernVideo(cachedSource)&&
         std::string_view(source).substr(8+videoHost(source).size())==std::string_view(cachedSource).substr(8+videoHost(cachedSource).size())&&
         freshSegmentCheckpoint(metadata,offset,now())) {
        if(segmentCacheRoom&&offset>*segmentCacheRoom) throw std::runtime_error("media-cache-budget-full");
        queue_.resumed(token_,key_,offset);
        bytes_=before+offset;
        progress("downloading",bytes_,0,true);
        queue_.releaseTemporary(token_,utf8(part.filename().wstring()));
        return part;
      }
      std::unique_ptr<Reply> replacement;
      std::string prefix;
      for(int window=0;window<64;++window) {
        check();std::wstring headers=L"Accept-Encoding: identity\r\n";
        if(offset) headers+=L"Range: bytes="+std::to_wstring(offset)+L"-\r\nIf-Range: "+wide(stringField(metadata,"validator"))+L"\r\n";
        const auto requestedAt=now();
        auto reply = replacement ? std::move(replacement) :
            ahead&&!offset&&modernVideo(source) ? openVideo(source,headers,std::move(ahead->sent),true) :
            artworkAlias.empty() ? open(source,headers,bypassArtworkHosts) : openOnce(artworkAlias,headers,true);
        const auto receivedAt=now();
        const auto etag=reply->header(WINHTTP_QUERY_ETAG),modified=reply->header(WINHTTP_QUERY_LAST_MODIFIED);
        const auto priorType=stringField(metadata,"validatorType");
        const auto sameValidator=usableValidator(stringField(metadata,"validator"))&&
          (priorType=="etag"?etag:modified)==stringField(metadata,"validator")&&
          (priorType!="last-modified"||etag.empty())&&reply->source==stringField(metadata,"finalSource");
        const auto encoded=reply->header(WINHTTP_QUERY_CONTENT_ENCODING);
        if(!encoded.empty()&&encoded!="identity") {
          if(offset&&!restarted){discard(part);metadata=Json::object();offset=0;restarted=true;continue;}
          throw std::runtime_error("media-encoding-unsupported");
        }
        const auto rawLength=reply->header(WINHTTP_QUERY_CONTENT_LENGTH);
        uint64_t expected=rawLength.empty()?0:number(rawLength),total=expected;
        const auto freshUntil=[&]() -> int64_t {
          if(!segmented||!reply->directVideo||!modernVideo(source)||!modernVideo(reply->source)||
             reply->status!=200||!expected||!strongEtag(etag)) return 0;
          const auto control=reply->uniqueHeader(WINHTTP_QUERY_CACHE_CONTROL);
          const auto age=reply->uniqueHeader(WINHTTP_QUERY_AGE);
          const auto date=reply->uniqueHeader(WINHTTP_QUERY_DATE);
          const auto vary=reply->uniqueHeader(WINHTTP_QUERY_VARY);
          if(!control||!age||!date||!vary||!vary->empty()) return 0;
          return segmentFreshUntil(*control,*age,*date,requestedAt,receivedAt);
        };
        const auto markFresh=[&] {
          if(const auto until=freshUntil();until>0) {
            metadata["freshReceivedAt"]=receivedAt;
            metadata["freshUntil"]=until;
          }
        };
        if(offset&&sameValidator&&metadata.value("complete",false)&&
           metadata.value("expectedSize",uint64_t{0})==offset) {
          const bool rangeConfirmsSize=reply->status==416&&
            reply->header(WINHTTP_QUERY_CONTENT_RANGE)=="bytes */"+std::to_string(offset);
          // Some servers ignore a range that starts at EOF and send 200 with
          // the whole object. A strong ETag and exact length on the same URL
          // already establish that we have the complete representation.
          const bool fullResponseConfirmsSize=reply->status==200&&strongEtag(etag)&&expected==offset;
          if(rangeConfirmsSize||fullResponseConfirmsSize) {
            if(segmentCacheRoom&&offset>*segmentCacheRoom)throw std::runtime_error("media-cache-budget-full");
            if(checkFullVideoCapacity)capacity::require(queue_.root(),offset,true,1);
            if(fullResponseConfirmsSize) {markFresh();saveResume(metadataPath,metadata);}
            if(!reported)queue_.resumed(token_,key_,offset);
            bytes_=before+offset;
            progress("downloading",bytes_,segmented?0:offset,true);
            queue_.releaseTemporary(token_,utf8(part.filename().wstring()));
            return part;
          }
        }
        if(reply->status==206) {
          std::smatch match;const auto range=reply->header(WINHTTP_QUERY_CONTENT_RANGE);
          bool valid=offset&&sameValidator&&std::regex_match(range,match,std::regex(R"(^bytes ([0-9]+)-([0-9]+)/([0-9]+)$)"));
          uint64_t first=0,last=0;
          if(valid) {first=number(match[1]);last=number(match[2]);total=number(match[3]);
            valid=first==offset&&last>=first&&last<total&&total<=cap&&
              (!metadata.value("expectedSize",uint64_t{0})||metadata.value("expectedSize",uint64_t{0})==total)&&
              (!expected||expected==last-first+1);expected=last-first+1;}
          if(!valid) {
            if(restarted||!offset) throw std::runtime_error("media-http-range-invalid");
            discard(part);metadata=Json::object();offset=0;restarted=true;continue;
          }
          if(!reported){queue_.resumed(token_,key_,offset);reported=true;}
        } else if(reply->status==200) {
          if(offset) {discard(part);offset=0;metadata=Json::object();}
          total=expected;
        } else if(reply->status==416&&offset&&!restarted) {
          discard(part);metadata=Json::object();offset=0;restarted=true;continue;
        } else throw std::runtime_error("media-http-"+std::to_string(reply->status));
        if(total>cap||expected>cap-offset) throw std::runtime_error("media-size-invalid");
        if(segmentCacheRoom&&(total>*segmentCacheRoom||offset>*segmentCacheRoom))throw std::runtime_error("media-cache-budget-full");
        // A direct automatic video must fit as a whole even when resuming a part.
        // The locked publication check still owns the final decision.
        auto cacheRoom=segmentCacheRoom;
        if(checkFullVideoCapacity){
          if(total)capacity::require(queue_.root(),total,true,(std::max)(uint64_t{1},total-offset));
          else {
            // Without a total, enforce one capacity snapshot as bytes arrive.
            const auto space=capacity::inspect(queue_.root());
            const auto blocked=capacity::reason(space,1,true);
            if(*blocked)throw std::runtime_error(blocked);
            cacheRoom=capacity::automaticCacheBytes-space.owned;
          }
        }
        std::string type,validator;
        if(strongEtag(etag)) {type="etag";validator=etag;}
        else if(etag.empty()&&strongModifiedDate(modified,reply->header(WINHTTP_QUERY_DATE))) {type="last-modified";validator=modified;}
        metadata.erase("freshReceivedAt");
        metadata.erase("freshUntil");
        metadata.update(Json{{"resumeProtocol",1},{"identity",identity},{"finalSource",reply->source},
          {"validatorType",type},{"validator",validator},{"validatorDate",reply->header(WINHTTP_QUERY_DATE)},{"expectedSize",total},{"complete",false},{"updatedAt",now()}});
        saveResume(metadataPath,metadata);
        std::ofstream output(custom_steam_library::ioPath(part),std::ios::binary|(offset?std::ios::app:std::ios::trunc));
        if(!output) throw std::runtime_error("media-write-failed");
        progress("downloading",before+offset,segmented?0:total,true);
        const auto bodyStarted=GetTickCount64();
        const bool observeVideoSpeed = modernVideo(source) && !(ahead&&ahead->restored) &&
            (videoRoute_ != VideoRoute::directAlternate || !reconsideredSlowVideoRoutes_);
        uint64_t received=0;char buffer[videoReadBytes];
        for(;;) {
          check();DWORD count=0;
          if(!prefix.empty()){
            count=DWORD(prefix.size());
            prefix.copy(buffer,count);
            prefix.clear();
          }else if(!reply->read(buffer,sizeof buffer,count)) throw std::runtime_error("media-network-read-failed");
          if(!count) break;
          if(offset>cap||!capacity::downloadFits(offset+received,count,cap)) throw std::runtime_error("media-size-invalid");
          if(cacheRoom&&!capacity::downloadFits(offset+received,count,*cacheRoom))throw std::runtime_error("media-cache-budget-full");
          context_->reserve(queue_.root(),count);output.write(buffer,count);
          if(!output) throw std::runtime_error("media-write-failed");
          received+=count;bytes_=before+offset+received;taskProgressAt_=GetTickCount64();progress("downloading",bytes_,segmented?0:total);
          if(ahead&&ahead->next&&!ahead->disabled&&!offset&&reply->status==200&&received>=videoReadBytes&&
             expected>=received&&cap-expected>=2*1024*1024&&(!cacheRoom||*cacheRoom-expected>=2*1024*1024))
            sendNextSegment(*ahead,*reply,source,binding,folder);
          // Socket idle timeouts do not catch a CDN that keeps trickling data.
          // Leave short or nearly finished responses on the current route.
          const auto elapsed=taskProgressAt_-bodyStarted;
          if (observeVideoSpeed && expected > received) {
            const auto remaining = expected - received;
            // HLS can change CDN between segments. A single file cannot, and
            // changing its origin may require restarting the entire download.
            const bool canSwitch = segmented ? videoRoute_ != VideoRoute::directAlternate
                                             : remaining > offset + received;
            const bool slowLargeResponse = elapsed >= 8000 && remaining >= 512 * 1024 &&
                received * 1000 < elapsed * 128 * 1024;
            const bool trickling = elapsed >= 20000 && remaining >= 128 * 1024 &&
                received * 1000 < elapsed * 24 * 1024;
            if (canSwitch && (slowLargeResponse || trickling)) {
              if(segmented) throw std::runtime_error("media-network-video-route-slow");
              if(!reconsideredSlowVideoRoutes_ && offset+received>=videoReadBytes && window<63){
                output.flush();
                if(!output)throw std::runtime_error("media-write-failed");
                replacement=fasterVideoResponse(source,total,part,prefix);
                if(replacement)break;
              }
            }
          }
          if(artworkLoopback&&reply->loopback&&elapsed>=20000&&expected>received&&expected-received>=128*1024&&
             received*1000<elapsed*24*1024) throw std::runtime_error("media-network-artwork-route-slow");
        }
        output.flush();output.close();if(!output) throw std::runtime_error("media-write-failed");
        offset+=received;
        if(replacement)continue; // The fresh HTTP 200 restarts through the usual size and capacity checks.
        if(expected&&received!=expected) throw std::runtime_error("media-download-truncated");
        if(!offset) throw std::runtime_error("media-download-empty");
        if (observeVideoSpeed) {
          videoWindowMs_ += GetTickCount64() - reply->openedAt;
          videoWindowBytes_ += received;
        }
        metadata["expectedSize"]=total?total:offset;metadata["complete"]=!total||offset==total;metadata["updatedAt"]=now();
        if(metadata["complete"]==true) markFresh();
        saveResume(metadataPath,metadata);
        if(reply->status==206&&offset<total) continue;
        if(ahead&&reply->loopback&&reply->confirmedLoopback&&
           (videoRoute_==VideoRoute::loopbackAlias||videoRoute_==VideoRoute::loopbackOriginal))
          ahead->completedLocal=videoRoute_;
        bytes_=before+offset;progress("downloading",bytes_,segmented?0:total,true);
        queue_.releaseTemporary(token_,utf8(part.filename().wstring()));return part;
      }
      throw std::runtime_error("media-http-range-limit");
    } catch(const std::exception &e) {
      const std::string reason=e.what();
      if(reason=="media-download-checkpoint-upgrade-required")throw;
      // Unreadable authority is neither corrupt nor permission to erase bytes.
      // Preserve the original transfer error if cleanup alone cannot observe it.
      if(reason!="media-storage-unavailable")try{
        if(reason=="media-stale-video-choice")discard(part);
        else if(!retained(part,identity))quarantineResume(part);
        else if(reason=="media-size-invalid"||reason=="media-http-range-invalid")discard(part);
      }catch(const std::exception& error){if(std::string(error.what())!="media-storage-unavailable")throw;}
      try{queue_.releaseTemporary(token_,utf8(part.filename().wstring()));}catch(...){}
      throw;
    }
  }
  Json install(Json lease,const std::string &url,const std::string &slot,const std::function<void()>& requireSelectedDownload={}) {
    check();
    const bool video=slot=="dynamic";
    auto& stages=network_.videoStages;
    const auto offset=[this]{return GetTickCount64()-taskStarted_;};
    if(video){stages={};stages.start=offset();}
    networkStage_=slot=="static"?NetworkStage::artwork:NetworkStage::video;
    if(requireSelectedDownload){requireSelectedDownload();capacity::requireSelectedDownload(queue_.root(),1,capacity::admissionBytes);}
    else capacity::require(queue_.root(),1,true,capacity::admissionBytes);
    bytes_=0;
    const auto binding=lease.value("key",key_)+"\n"+slot;
    std::vector<fs::path> parts;fs::path assembled;int selectedHeight=0;
    auto clearAssembly=[&] {
      if(assembled.empty()) return;
      discard(assembled);
      try{queue_.releaseTemporary(token_,utf8(assembled.filename().wstring()));}catch(...){}
    };
    try {
      const auto isHls=url.substr(0,url.find_first_of("?#")).ends_with(".m3u8");
      fs::path source;
      if(!isHls) {
        timeoutStage_=TimeoutStage::transfer;
        if(video)stages.transfer=offset();
        source=downloadFile(url,binding,capacity::maxAssetBytes,false,slot=="dynamic"&&!requireSelectedDownload,{},slot=="static");parts.push_back(source);
      } else {
        // At most three official quality choices: preferred, <=720, <=480.
        // Keep tiny manifests in this call only; no persistent decoder or timer.
        std::map<std::string,std::string> playlists;
        std::set<std::string> attempted;
        int ceiling=0;
        for(int qualityAttempt=0;qualityAttempt<3;++qualityAttempt) {
          timeoutStage_=TimeoutStage::metadata;
          std::string current=url,playlistIdentity;HlsPlan plan;uint64_t bandwidth=0;
          selectedHeight=0;
          for(int depth=0;depth<3;++depth) {
            check();
            auto saved=playlists.find(current);
            if(saved!=playlists.end()) {
              plan=hlsPlan(saved->second,current,ceiling,preferredVideoHeight(lease));
            } else {
              for(;;) {
                auto text=request(current,1024*1024);
                try {
                  plan=hlsPlan(text,current,ceiling,preferredVideoHeight(lease));
                } catch(const std::runtime_error& error) {
                  // A proxy can send a complete HTTP 200 with an error page,
                  // or an HLS list that stops before its end marker.
                  const std::string_view reason=error.what();
                  if((reason=="media-playlist-invalid"||reason=="media-playlist-incomplete")&&
                     advanceVideoRoute(current)) continue;
                  throw;
                }
                saved=playlists.emplace(current,std::move(text)).first;
                break;
              }
            }
            playlistIdentity+=current+"\n"+saved->second+"\n";
            if(!plan.variant.empty()) {selectedHeight=plan.height;bandwidth=plan.bandwidth;current=plan.variant;continue;}break;
          }
          if(plan.segments.empty()) throw std::runtime_error("media-playlist-depth");
          if(!attempted.insert(current).second)throw std::runtime_error("media-size-invalid");
          try {
            if(hlsExceedsLimit(plan,bandwidth,capacity::maxAssetBytes))throw std::runtime_error("media-size-invalid");
            std::optional<uint64_t> cacheRoom;
            if(slot=="dynamic"&&!requireSelectedDownload){
              // One bounded snapshot for the rendition; publication still checks fresh capacity.
              const auto space=capacity::inspect(queue_.root());
              const auto blocked=capacity::reason(space,1,true,capacity::admissionBytes);
              if(*blocked)throw std::runtime_error(blocked);
              cacheRoom=capacity::automaticCacheBytes-space.owned;
            }
            const auto segmentBinding=binding+"\nhls:"+digestKey(playlistIdentity);
            uint64_t total=0;
            timeoutStage_=TimeoutStage::transfer;
            if(video&&!stages.transfer)stages.transfer=offset();
            resetVideoWindow();
            HlsAdvance ahead(requireSelectedDownload);
            for (size_t index = 0; index < plan.segments.size(); ++index) {
              const auto& segment = plan.segments[index];
              if(total>=capacity::maxAssetBytes)throw std::runtime_error("media-size-invalid");
              if(requireSelectedDownload)requireSelectedDownload();
              if(cacheRoom&&total>=*cacheRoom)throw std::runtime_error("media-cache-budget-full");
              ahead.next=index>=2&&index+1<plan.segments.size()?&plan.segments[index+1]:nullptr;
              const auto file=downloadFile(segment,segmentBinding,capacity::maxAssetBytes-total,true,false,
                cacheRoom?std::optional<uint64_t>(*cacheRoom-total):std::nullopt,false,&ahead);
              parts.push_back(file);total+=fs::file_size(custom_steam_library::ioPath(file));
              // Small HLS segments can each finish within the read timeout while the
              // route stays slow for the whole video. Keep committed segments and
              // change routes only when there is enough of the rendition left.
              if (plan.segments.size() - index > 3 && slowVideoWindow()){
                ahead.stop();
                if(switchSlowVideoRoute(segment))progress("retrying", bytes_, 0, true);
              }
            }
            break;
          } catch(const std::exception &e) {
            if(std::string(e.what())!="media-size-invalid")throw;
            // This quality cannot be published. Do not retain its resumable
            // fragments while repeatedly trying an officially lower variant.
            for(const auto &part:parts)discard(part);parts.clear();bytes_=0;
            ceiling=lowerHlsHeight(selectedHeight);
            if(!ceiling||qualityAttempt==2)throw;
            progress("resolving",0,0,true);
          }
        }
        timeoutStage_=TimeoutStage::assembly;
        if(video)stages.assembly=offset();
        const auto folder=queue_.root()/L"cache"/L"jobs"/L"game-media";
        assembled=folder/wide(randomId()+".part");queue_.trackTemporary(token_,utf8(assembled.filename().wstring()));
        std::ofstream output(custom_steam_library::ioPath(assembled),std::ios::binary|std::ios::trunc);
        char buffer[128*1024];
        for(const auto &part:parts) {
          std::ifstream input(custom_steam_library::ioPath(part),std::ios::binary);if(!input) throw std::runtime_error("media-resume-cache-unreadable");
          while(input) {
            check();input.read(buffer,sizeof buffer);const auto count=input.gcount();if(!count) break;
            context_->reserve(queue_.root(),count);output.write(buffer,count);
            if(!output) throw std::runtime_error("media-write-failed");
          }
          if(!input.eof()) throw std::runtime_error("media-resume-cache-unreadable");
        }
        output.flush();output.close();if(!output) throw std::runtime_error("media-write-failed");source=assembled;
      }
      if(slot=="dynamic") {
        timeoutStage_=TimeoutStage::validation;
        stages.validation=offset();
        validateDownloadedVideo(source);
        check();
      }
      lease["slot"]=slot;lease["verified"]=true;if(slot=="dynamic"){lease["videoQualityPolicy"]=videoQualityPolicy;if(selectedHeight>0)lease["selectedHeight"]=selectedHeight;else lease.erase("selectedHeight");}
      timeoutStage_=TimeoutStage::publication;
      if(video)stages.publication=offset();
      progress("publishing",bytes_,bytes_,true);check(true);
      Json published;
      {
        // Inventory must not observe our new asset revision as a new request
        // before the same owned queue claim records that publication.
        Lock publication(queue_.root());
        published=Store(queue_.root()).publish(lease,source,false,commitPower(),requireSelectedDownload);
        // This is an exact receipt for a durable Store commit, not new work.
        queue_.advancePublishedBinding(token_,key_,lease,published);
      }
      if(video)stages.committed=offset();
      clearAssembly();for(const auto &part:parts) discard(part);return published;
    } catch(const std::exception &e) {
      const std::string reason=e.what();
      if(powerPolicy::blocked()||reason=="media-download-power-paused"||reason==sleeppower::task::paused)throw; // Retain parts/assembly for AC recovery.
      clearAssembly();
      // A local HLS segment read failure belongs to the shared storage backoff.
      if(reason=="media-write-failed"||reason=="media-publish-failed"||reason=="media-resume-cache-unreadable"||reason=="media-storage-unavailable")throw std::runtime_error("media-storage-unavailable");
      const bool invalid=reason=="media-size-invalid"||reason.find("slot-container")!=std::string::npos||reason.find("unsupported-container")!=std::string::npos||
        reason.find("video-structure")!=std::string::npos||reason.find("video-incomplete")!=std::string::npos||
        reason.find("stale")!=std::string::npos;
      for(const auto &part:parts) {
        bool keep=false;
        try{const auto metadata=checkpoint::read(resumeMetadata(part),64*1024,1,"resumeProtocol");
          keep=!invalid&&usableValidator(stringField(metadata,"validator"))&&
            (reason!="media-video-truncated"||metadata.value("expectedSize",uint64_t{0})==0);
        }catch(const checkpoint::UpgradeRequired&){continue;}catch(const checkpoint::ReadUnavailable&){continue;}catch(...){quarantineResume(part);continue;}
        if(!keep) discard(part);
      }
      throw;
    }
  }
  static const custom_steam_library::console_video::Offer* consoleFallbackOffer(const Json& target) {
    return (pendingShortcut(target)||pendingLocalConsole(target))?localConsoleOffer(target):nullptr;
  }
  static bool consoleSlotAvailable(const Json& entry,const std::string& exe) {
    return stringField(entry,"key")=="exe-"+digestKey(normalized(exe))&&entry.value("appId",int64_t{})==0&&
        !entry.value("identityVerified",false)&&!entry.value("deleted",false)&&!entry.value("dynamicReady",false)&&
        !entry.value("manualSlots",Json::object()).value("dynamic",false)&&!entry.value("deletedSlots",Json::object()).value("dynamic",false)&&
        entry.value("selectedVideo",Json::object()).empty()&&!pendingMediaRefresh(entry,"dynamic");
  }
  bool prepareConsoleFallback(const Json& target,Json& observation,int64_t& deferredUntil) {
    const auto* offer=consoleFallbackOffer(target);
    if(!offer)return false;
    observation["consoleOfferId"]=offer->id;
    const auto stage=[&](const char* value){observation["consoleFallbackStage"]=value;};
    stage("steam-search-not-conclusive");
    if(!observation.value("steamFreshSearchNoVerificationCandidates",false))return false;
    const auto exe=stringField(target,"executable"),dir=stringField(target,"gameDirectory");
    const bool local=pendingLocalConsole(target);
    Store store(queue_.root());
    const Json request={{"executable",exe},{"gameDirectory",dir},{"demandConsumer","background"}};
    const auto authorize=[&]{
      if(!queue_.currentIdentityClaim(token_,target))throw std::runtime_error("media-download-cancelled");
      if(!local)identity_.requireCurrent(target,queue_.root());
      if(!store.consoleOwnerCurrent(target)){stage("owner-not-current");return false;}
      bool storageUnavailable=false;
      if(store.identity(exe,&storageUnavailable).value("verified",false)){stage("steam-identity-found");return false;}
      if(storageUnavailable)throw std::runtime_error("media-storage-unavailable");
      if(store.shortcutWallpaperIdentity(exe).value("verified",false)){stage("steam-identity-found");return false;}
      if(!consoleSlotAvailable(store.resolve(request),exe)){stage("slot-protected");return false;}
      return true;
    };
    Json lease;
    stage("checking-owner");
    {Lock guard(queue_.root());if(!authorize())return false;lease=store.begin(request,{},commitPower());}
    stage("slot-not-acquired");
    if(!lease.value("acquired",false)){
      const auto leaseUntil=lease.value("leaseUntil",int64_t{0});
      const auto retryAt=lease.value("retryAt",int64_t{0});
      deferredUntil=(std::max)(retryAt,leaseUntil>now()&&!leaseOwnerGone(lease)?leaseUntil:int64_t{0});
      return false;
    }
    try{
      const auto slots=lease.value("taskSlots",Json::array());
      if(std::find(slots.begin(),slots.end(),"dynamic")==slots.end()){store.cancel(lease);return false;}
      stage("starting-transfer");
      // Publication copies the staged asset before removing it.
      capacity::require(queue_.root(),offer->bytes,true,2*uint64_t{offer->bytes});
      const auto folder=queue_.root()/L"cache"/L"jobs"/L"game-media";
      fs::create_directories(custom_steam_library::ioPath(folder));
      const auto name=randomId()+".part";const auto staged=folder/wide(name);
      queue_.trackTemporary(token_,name);
      struct Cleanup { Queue& queue;const std::string& token;const std::string& name;const fs::path& path;
        ~Cleanup(){try{std::error_code ec;fs::remove(custom_steam_library::ioPath(path),ec);if(!ec)queue.releaseTemporary(token,name);}catch(...){}}
      } cleanup{queue_,token_,name,staged};
      const auto helper=(identity_.appRoot.empty()?identityAppRoot():identity_.appRoot)/L"SteamArtworkLab.exe";
      auto command=identityQuote(helper.wstring())+L" --download-console-wallpaper "+identityQuote(wide(std::string(offer->id)))+L" "+identityQuote(staged.wstring());
      HANDLE job=CreateJobObjectW(nullptr,nullptr);
      if(!job)throw std::runtime_error("media-console-download-launch-failed");
      struct Job { HANDLE h;~Job(){CloseHandle(h);} } jobOwner{job};
      JOBOBJECT_EXTENDED_LIMIT_INFORMATION jobLimits{};
      jobLimits.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
      if(!SetInformationJobObject(job,JobObjectExtendedLimitInformation,&jobLimits,sizeof jobLimits))
        throw std::runtime_error("media-console-download-launch-failed");
      STARTUPINFOW startup{sizeof startup};PROCESS_INFORMATION child{};
      requireSharedPower();
      if(!ymcc::processEfficiency::createProcess(helper.c_str(),command.data(),nullptr,nullptr,FALSE,CREATE_NO_WINDOW|CREATE_SUSPENDED|IDLE_PRIORITY_CLASS,
          nullptr,helper.parent_path().c_str(),&startup,&child))throw std::runtime_error("media-console-download-launch-failed");
      struct Child { PROCESS_INFORMATION p;
        ~Child(){if(WaitForSingleObject(p.hProcess,0)==WAIT_TIMEOUT){TerminateProcess(p.hProcess,16);WaitForSingleObject(p.hProcess,2000);}CloseHandle(p.hThread);CloseHandle(p.hProcess);}
      } owner{child};
      if(!AssignProcessToJobObject(job,child.hProcess))throw std::runtime_error("media-console-download-launch-failed");
      requireSharedPower();
      if(ResumeThread(child.hThread)==DWORD(-1))throw std::runtime_error("media-console-download-launch-failed");
      timeoutStage_=TimeoutStage::transfer;
      stage("transferring");
      for(;;){
        progress("downloading",0,offer->bytes,true);
        const HANDLE waitOwned[]{sharedPower_->event(),child.hProcess};
        auto wait=waitOwned[0]?WaitForMultipleObjects(2,waitOwned,FALSE,1000):WaitForSingleObject(child.hProcess,1000);
        requireSharedPower();
        if(waitOwned[0]&&wait==WAIT_OBJECT_0)throw std::runtime_error(sleeppower::task::paused);
        if(waitOwned[0]&&wait==WAIT_OBJECT_0+1)wait=WAIT_OBJECT_0;
        if(wait==WAIT_OBJECT_0)break;
        if(wait!=WAIT_TIMEOUT)throw std::runtime_error("media-console-download-failed");
        if(!local&&identity_.source&&!identity_.source->current())throw std::runtime_error("media-steam-facts-unavailable");
      }
      DWORD code=1;
      if(!GetExitCodeProcess(child.hProcess,&code)||code!=0){
        stage("transfer-helper-failed");
        throw std::runtime_error("media-console-download-failed");
      }
      std::error_code outputError;
      const auto outputBytes=fs::file_size(custom_steam_library::ioPath(staged),outputError);
      if(outputError||outputBytes!=offer->bytes){
        stage(outputError?"transfer-output-unavailable":"transfer-size-mismatch");
        throw std::runtime_error("media-console-download-failed");
      }
      timeoutStage_=TimeoutStage::validation;
      stage("validating");
      validateDownloadedVideo(staged);timeoutStage_=TimeoutStage::publication;
      progress("publishing",offer->bytes,offer->bytes,true);check(true);
      Lock guard(queue_.root());
      if(!authorize()){store.cancel(lease);return false;}
      stage("publishing");
      lease["slot"]="dynamic";lease["consoleAutomatic"]=true;
      lease=store.publish(lease,staged,false,commitPower());store.finish(lease,commitPower());
      stage("installed");
      return true;
    }catch(...){try{store.cancel(lease);}catch(...){}throw;}
  }
  Json installPoster(const Json& lease,const std::string& url,int64_t appId) {
    try {
      return install(lease,url,"static");
    } catch(const std::runtime_error& e) {
      // Some store pages advertise a removed background in both fields.
      // Only that exact absence warrants a second, same-game library asset.
      const std::string_view reason=e.what();
      if(reason!="media-http-404"&&reason!="media-http-410")throw;
      const auto host=videoHost(url);
      const auto id=std::to_string(appId);
      if(!host.ends_with(".steamstatic.com")||appId<=0||key_!="steam-"+id||
         url.substr(0,url.find_first_of("?#"))!="https://"+std::string(host)+"/images/storepagebackground/app/"+id)throw;
      return install(lease,"https://shared.steamstatic.com/store_item_assets/steam/apps/"+id+"/library_hero.jpg","static");
    }
  }
  void prepare(const Json &target,bool manualVideo=false) {
    timeoutStage_=TimeoutStage::unreported;
    check();
    Store store(queue_.root());
    auto requestTarget = target;
    requestTarget["demandConsumer"] = "background";
    const auto manualRequest=queue_.workerManualRequest(token_,stringField(target,"key"));
    Json lease=Json::object();bool acquired=false,staticUnavailable=false,videoUnavailable=false;
    try {
    lease = store.begin(requestTarget,manualRequest,commitPower(),{},0,
        manualVideo?Store::PreparationSlots::selectedVideo:Store::PreparationSlots::all);acquired=lease.value("acquired",false);
    if (!acquired) {
      const auto resolved = store.resolve(target);
      if (complete(resolved, now()) || resolved.value("deleted", false))
        recordResult( target["key"], true);
      else
        recordResult( target["key"], false, "cache-owned-or-deferred",
                      (std::max)(lease.value("retryAt", int64_t{0}),
                                 lease.value("leaseUntil", int64_t{0})));
      return;
    }
      const auto slots = lease.value("taskSlots", Json::array());
      const bool dynamicNeeded =
               std::find(slots.begin(), slots.end(), "dynamic") != slots.end(),
           staticNeeded =
               std::find(slots.begin(), slots.end(), "static") != slots.end();
      const auto appId = target.value("appId", int64_t{0});
      timeoutStage_=TimeoutStage::metadata;
      networkStage_=NetworkStage::store;
      const auto document=custom_steam_library::network_policy::wallpaperAppDetails(std::to_string(appId),
          [&](const std::string& url){
            return receive(url,{},false,[&](std::unique_ptr<Reply> reply){
              auto parsed=custom_steam_library::network_policy::parseWallpaperDetails<Json>(requestBody(*reply,2*1024*1024));
              if(parsed.is_null())throw std::runtime_error("media-network-store-metadata-invalid");
              return parsed;
            });
          }).first;
      auto entry = document.value(std::to_string(appId), Json::object());
      auto data = entry.value("data", Json::object());
      if(entry.contains("success")&&entry["success"].is_boolean()&&!entry["success"].get<bool>()){
        if(dynamicNeeded&&pendingMediaRefresh(lease,"dynamic")&&!lease.value("selectedVideo",Json::object()).empty())throw std::runtime_error("media-video-selection-expired");
        lease["videoUnavailable"]=dynamicNeeded;lease["staticUnavailable"]=staticNeeded;store.finish(lease,commitPower());recordResult(target["key"],true,"store-unavailable");return;
      }
      if(!entry.value("success",false)||data.value("steam_appid",int64_t{0})!=appId)throw std::runtime_error("media-identity-unconfirmed");
      const auto appType=data.value("type",std::string{});
      if(appType!="game"&&appType!="demo"){
        if(dynamicNeeded&&pendingMediaRefresh(lease,"dynamic")&&!lease.value("selectedVideo",Json::object()).empty())throw std::runtime_error("media-video-selection-expired");
        lease["videoUnavailable"]=dynamicNeeded;lease["staticUnavailable"]=staticNeeded;store.finish(lease,commitPower());recordResult(target["key"],true,"not-game-or-no-video");return;
      }
      lease["name"] = data.value("name", target.value("name", std::string{}));
      if(target.value("catalogSource",std::string{})=="popular")queue_.update(token_,[&](Json &j){
        const auto key=target.value("key",std::string{});if(j["jobs"].contains(key))j["jobs"][key]["name"]=lease["name"];
        if(j["active"].contains(key))j["active"][key]["name"]=lease["name"];
      },commitPower());
      // A video-only metadata/page failure must not withhold a valid poster.
      // Each slot uses only its requested metadata; publication still carries
      // the original lease and queue transaction before later failures settle.
      std::string failure,staticFailure;
      if (staticNeeded) {
        auto poster =
            data.value("background_raw", std::string{});
        if (poster.empty()) poster = data.value("background", std::string{});
        if (poster.empty()) {
          auto screenshots = data.value("screenshots", Json::array());
          if (!screenshots.empty())
            poster = screenshots.front().value("path_full", std::string{});
        }
        staticUnavailable = poster.empty();
        if (!poster.empty())
          try {
            lease = installPoster(lease,decodeMediaUrl(poster),appId);
          } catch (const std::exception &e) {
            staticFailure = failure = e.what();
            if (failure.find("stale") != std::string::npos ||
                failure.find("cancelled") != std::string::npos || sharedFailure(failure) || workerTaskTimeout(failure))
              throw;
          }
      }
      std::vector<std::string> videos;
      const auto selected=lease.value("selectedVideo",Json::object());
      const auto selectedUrl=decodeMediaUrl(selected.value("url",std::string{}));bool selectedOffered=false;
      auto add = [&](const std::string &raw) {
        if (raw.empty()||(selectedUrl.empty()&&videos.size()>=16))
          return;
        auto url = decodeMediaUrl(raw);
        try {
          sourceUrl(url);
        } catch (...) {
          return;
        }
        if(!selectedUrl.empty()&&url==selectedUrl)selectedOffered=true;
        if(videos.size()>=16)return;
        if (std::find(videos.begin(), videos.end(), url) == videos.end())
          videos.push_back(url);
      };
      if (dynamicNeeded) {
        const auto movies=data.value("movies",Json::array());
        for(const auto& movie:movies) {
          add(movie.value("hls_h264",std::string{}));add(movie.value("hlsManifest",std::string{}));
          for(const auto* quality:{"720","480","1080","max"})for(const auto* format:{"mp4","webm"})
            add(movie.value(format,Json::object()).value(quality,std::string{}));
        }
        if (videos.empty()) {
          timeoutStage_=TimeoutStage::metadata;
          networkStage_=NetworkStage::store;
          auto page = request("https://store.steampowered.com/app/" +
                                  std::to_string(appId) + "/?l=english",
                              4 * 1024 * 1024);
          for(const auto& url:fallbackPageVideos(page,appId))add(url);
        }
      }
      // The acquired store lease is authoritative if a newer selection won
      // after this queue item was claimed. Static-only work ignores video expiry.
      if(dynamicNeeded&&!selected.empty()){
        const auto choice=decodeMediaUrl(selected.value("url",std::string{}));
        if(selected.value("appId",int64_t{0})!=appId||!selectedOffered)throw std::runtime_error("media-video-selection-expired");
        videos={choice};
      }
      videoUnavailable = dynamicNeeded && videos.empty();
      bool published = !dynamicNeeded;
      std::function<void()> requireSelectedDownload;
      if(manualVideo&&dynamicNeeded){
        requireSelectedDownload=[&]{
          auto claim=target;claim["requestBindingRevision"]=lease.at("bindingRevision");
          bool cancelled=false;
          if(lease.value("selectedVideo",Json::object())!=target.value("selectedVideo",Json::object())||
             !queue_.currentManualVideoSelection(token_,claim,&cancelled)){
            if(cancelled||!queue_.allowed(token_))throw std::runtime_error("media-download-cancelled");
            throw std::runtime_error("media-stale-video-selection");
          }
        };
      }
      if (dynamicNeeded)
        for (size_t i = 0; i < (std::min)(size_t{16}, videos.size()); ++i) {
          try {
            lease = install(lease, videos[i], "dynamic",requireSelectedDownload);
            published = true;
            break;
          } catch (const std::exception &e) {
            failure = e.what();
            if (failure.find("stale") != std::string::npos ||
                failure.find("cancelled") != std::string::npos || sharedFailure(failure) || workerTaskTimeout(failure))
              throw;
          }
        }
      if (!published && !videos.empty())
        throw std::runtime_error(failure.empty() ? "media-download-failed"
                                                 : failure);
      // A retained image is a fallback, never a receipt for its replacement.
      // Settle the failed slot before finish() clears the owned error/debt.
      if(!staticFailure.empty())throw std::runtime_error(staticFailure);
      lease["videoUnavailable"] = videoUnavailable;
      lease["staticUnavailable"] = staticUnavailable;
      store.finish(lease,commitPower());
      recordResult( target["key"], true,
                    dynamicNeeded && videos.empty() ? "no-dynamic-video" : "");
    } catch (const std::exception &e) {
      auto reason = std::string(e.what());
      if(!sharedPower_||!sharedPower_->current()){
        if(acquired)store.cancel(lease);
        throw std::runtime_error(sleeppower::task::paused);
      }
      if(reason=="media-stale-video-choice"){
        // Retire this claim only. The newer binding keeps its own lease,
        // priority and retry budget; other lanes may still be transferring.
        if(acquired)store.cancel(lease);
        recordResult(target["key"],false,reason);
        return;
      }
      if(reason=="media-write-failed"||reason=="media-publish-failed"||reason=="media-index-unreadable")reason="media-storage-unavailable";
      if (reason == "media-download-cancelled" ||
          reason == "media-download-power-paused"||reason=="wallpaper-on-battery"||
          reason=="wallpaper-power-unknown"||reason=="media-stale-wallpaper-power"||reason==sleeppower::task::paused) {
        if(acquired)store.cancel(lease);
        throw;
      }
      // Even a refusal before Store.begin acquired a lease belongs to this
      // claimed game. It must enter the original retry budget, not abort all
      // lanes and restart the whole worker with unchanged attempts.
      Json failed=Json::object();
      if(acquired){lease["videoUnavailable"]=videoUnavailable;lease["staticUnavailable"]=staticUnavailable;lease["reason"]=reason;try{failed=store.fail(lease,commitPower());}catch(const std::exception& failure){const std::string detail=failure.what();if(detail==sleeppower::task::paused){store.cancel(lease);throw;}if(detail=="media-write-failed"||detail=="media-publish-failed"||detail=="media-index-unreadable")reason="media-storage-unavailable";else throw;}}
      recordResult( target["key"], false, reason,
                    failed.value("retryAt", int64_t{0}), {}, {}, {}, timeoutStage_);
      if(reason.find("media-disk-")==0||reason.find("media-cache-")==0||
          reason.find("media-staging-")==0||reason=="media-storage-unavailable") {
        std::lock_guard lock(context_->gate);context_->cancelled.store(true);
        if(context_->failure.empty())context_->failure=reason;
        throw;
      }
    }
  }

public:
  Worker(fs::path root,std::string token,HANDLE parent,std::shared_ptr<WorkerContext> context={},IdentityPorts identity={},Limits limits={},std::shared_ptr<sleeppower::task::Permit> sharedPower={})
      : queue_(root),identity_(std::move(identity)),limits_(limits),token_(std::move(token)),parent_(parent),
        context_(std::move(context)),sharedPower_(std::move(sharedPower)) {}
  int run() {
    if(!sharedPower_||!sharedPower_->current()){try{queue_.end(token_,"paused",sleeppower::task::paused);}catch(...){return 14;}return 0;}
    const auto mutexName = eventName(queue_.root(), L"worker-lock");
    HANDLE mutex = CreateMutexW(nullptr, FALSE, mutexName.c_str());
    if (!mutex)
      return 12;
    struct Guard {
      HANDLE handle;
      ~Guard() {
        ReleaseMutex(handle);
        CloseHandle(handle);
      }
    } guard{mutex};
    const auto locked = WaitForSingleObject(mutex, 0);
    if (locked != WAIT_OBJECT_0 && locked != WAIT_ABANDONED)
      return 13;
    try {
      if(!sharedPower_->current())throw std::runtime_error(sleeppower::task::paused);
      const auto bound=queue_.document();const auto issued=bound.value("sessionIssuedAt",int64_t{0}),deadline=bound.value("sessionDeadlineAt",int64_t{0});
      if(issued<=0||now()<issued||deadline<=now()||deadline-issued>int64_t(sessionMs))throw std::runtime_error("media-task-timeout");
      limits_.session=(std::min)(limits_.session,static_cast<uint64_t>(deadline-now()));
      if(!context_)context_=std::make_shared<WorkerContext>(queue_.root());
      check(true);
      if(!context_->failure.empty())throw std::runtime_error(context_->failure);
      queue_.cleanupTemporary();
      // The generic age collector does not understand sidecar versions. Keep
      // checkpoint-bearing data until this consumer can validate its protocol.
      context_->collectAbandoned(queue_.root());context_->trim(queue_.root());
      // Listen before publishing workerPid. Earlier additions are included in
      // admission; later ones must not depend on the first HTTP read returning.
      struct AppendEvent {
        HANDLE handle=nullptr;
        ~AppendEvent(){if(handle)CloseHandle(handle);}
      } append;
      if(scopedManual(bound)&&bound.value("ownerProtocol",0)>=2&&stringField(bound,"ownerProtocolSession")==token_){
        append.handle=CreateEventW(nullptr,FALSE,FALSE,appendEventName(queue_.root(),token_).c_str());
        if(append.handle&&GetLastError()==ERROR_ALREADY_EXISTS){CloseHandle(append.handle);append.handle=nullptr;}
      }
      queue_.update(token_, [](Json &j) {
        j["workerPid"] = GetCurrentProcessId();
        j["workerBirth"] = processBirthToken(GetCurrentProcessId());
      },commitPower());
      const auto admission=queue_.snapshot();
      const bool parallelOwner=admission.value("ownerProtocol",0)>=2&&admission.value("ownerProtocolSession",std::string{})==token_;
      const int initial=parallelOwner?permittedDownloadLanes(admission,token_):1;
      int capacityLimit=(std::min)(maximumParallel,int((std::max)(uint64_t{1},
        (WorkerContext::stagingLimit-(std::min)(context_->used,WorkerContext::stagingLimit))/(2*capacity::maxAssetBytes))));
      const auto space=capacity::inspect(queue_.root());
      if(space.diskKnown) {
        const auto spare=space.available>capacity::diskReserveBytes?space.available-capacity::diskReserveBytes:0;
        capacityLimit=(std::min)(capacityLimit,int((std::max)(uint64_t{1},spare/(2*capacity::maxAssetBytes))));
      }
      const int parallel=(std::min)(initial,capacityLimit);
      const int limit=parallelOwner&&scopedManual(admission)&&stringField(admission,"manualSession")==token_&&
          stringField(admission,"manualRequestId")==stringField(admission,"manualSessionRequest")?capacityLimit:parallel;
      context_->requestedLanes=parallel;context_->retiring=false;
      queue_.update(token_,[&](Json &j){j["parallelSlots"]=parallel;},commitPower());
      std::vector<std::thread> lanes;
      struct JoinLanes {
        std::vector<std::thread> &lanes;std::shared_ptr<WorkerContext> context;
        ~JoinLanes(){context->cancelled.store(true);context->wakeLanes();for(auto &lane:lanes)if(lane.joinable())lane.join();}
      } join{lanes,context_};
      const auto runLane=[this,deadline,limit,event=append.handle](int count) {
        SetThreadPriority(GetCurrentThread(),THREAD_MODE_BACKGROUND_BEGIN);
        SetThreadPriority(GetCurrentThread(),THREAD_PRIORITY_IDLE);
        Worker lane(queue_.root(),token_,parent_,context_,identity_,limits_,sharedPower_);
        lane.growthLimit_=limit>count?limit:1;
        lane.appendEvent_=event;
        lane.taskSessionDeadline_=deadline;
        try {
          for (;;) {
            if(GetTickCount64()-lane.started_>=limits_.session) break;
            lane.check();uint64_t observed;{std::lock_guard lock(context_->waitGate);observed=context_->revision;}
            const auto beforeClaim=now();
            auto target=queue_.claim(token_,lane.commitPower());if(target.is_null()){
              const auto state=queue_.snapshot();
              const auto active=state.value("activeCount",size_t{0});
              const auto due=state.value("nextDueAt",int64_t{-1});
              if(!active){if(state.value("remaining",size_t{0})>0&&due>=0&&due<=now())continue;break;}
              // A slow sibling may outlive the retry cooldown. Only schedule a
              // future deadline: an already refused claim must not spin.
              const bool retryPending=due>beforeClaim&&due<state.value("manualUntil",int64_t{0})&&
                  active<size_t(permittedDownloadLanes(state,token_));
              const auto changed=[&]{return context_->cancelled.load()||context_->revision!=observed;};
              std::unique_lock lock(context_->waitGate);
              if(retryPending)context_->changed.wait_for(lock,std::chrono::milliseconds(due-now()),changed);
              else context_->changed.wait(lock,changed);
              continue;
            }
            struct ActiveClaim {
              std::atomic<unsigned>& count;
              explicit ActiveClaim(std::atomic<unsigned>& value):count(value){++count;}
              ~ActiveClaim(){--count;}
            } activeClaim(context_->activeClaims);
            lane.key_=target.value("key",std::string{});
            // Metadata can retry before install() resets the previous transfer.
            lane.bytes_=0;
            lane.lastReport_=0;
            lane.lastPhase_.clear();
            lane.timeoutStage_=TimeoutStage::unreported;
            lane.videoRoute_=VideoRoute::loopbackAlias;
            lane.retriedFinalVideoRoute_=false;
            lane.reconsideredSlowVideoRoutes_=false;
            lane.taskSessionDeadline_=(std::min)(deadline,target.value("sessionDeadlineAt",deadline));
            lane.taskStarted_=GetTickCount64();lane.taskProgressAt_=0;lane.taskBudget_=(std::min)(limits_.attempt,target.value("attemptBudgetMs",uint64_t(automaticAttemptMs)));
            lane.network_={};
            lane.network_.taskStartedAt=target.at("taskStartedAt").get<int64_t>();
            if(target.value("identityPending",false)) {
              std::string identityStamp;try{identityStamp=identityPrerequisites((identity_.appRoot.empty()?identityAppRoot():identity_.appRoot)/L"SteamArtworkLab.exe",stringField(target,"executable")).stamp;}catch(...){}
              try{
                const auto exe=stringField(target,"executable");
                const bool fresh=consoleFallbackOffer(target)&&consoleSlotAvailable(Store(queue_.root()).resolve({{"executable",exe}}),exe);
                auto ports=identity_;
                if(pendingLocalConsole(target)){
                  ports.source.reset();
                  ports.current=[&](const Json& row){
                    if(!queue_.currentIdentityClaim(token_,row))throw std::runtime_error("media-download-cancelled");
                    if(!Store(queue_.root()).consoleOwnerCurrent(row))throw std::runtime_error("media-identity-target-unavailable");
                    return true;
                  };
                }
                ports.commitCurrent=lane.commitPower();
                ports.powerRevoked=lane.sharedPower_->event();
                identifyShortcut(queue_.root(),target,ports,[&]{lane.progress("identifying",0,0,true);},fresh);lane.check();
                ports.requireCurrent(target,queue_.root());
                if(!queue_.promoteIdentity(token_,target,lane.commitPower()))throw std::runtime_error("media-identity-unconfirmed");
              }catch(const ShortcutMembershipRejected& error){lane.recordResult(lane.key_,false,error.what(),0,identityStamp,error.observation);}
              catch(const IdentityLookupRejected& error){
                auto observation=error.observation;
                try{
                  int64_t deferredUntil=0;
                  const bool installed=lane.prepareConsoleFallback(target,observation,deferredUntil);
                  lane.recordResult(lane.key_,installed,installed?"console-video-installed":deferredUntil>now()?"cache-owned-or-deferred":error.what(),deferredUntil,identityStamp,Json{},observation);
                }catch(const ShortcutMembershipRejected& refused){lane.recordResult(lane.key_,false,refused.what(),0,identityStamp,refused.observation,observation);}
                catch(const std::exception& failed){
                  const std::string reason=failed.what();
                  if(reason.find("cancelled")!=std::string::npos||reason.find("power-paused")!=std::string::npos||reason=="wallpaper-on-battery"||reason=="wallpaper-power-unknown"||reason=="media-stale-wallpaper-power"||reason==sleeppower::task::paused)throw;
                  lane.recordResult(lane.key_,false,reason,0,identityStamp,Json{},observation,lane.timeoutStage_);
                }
              }
              catch(const std::exception& error){const std::string reason=error.what();if(reason.find("cancelled")!=std::string::npos||reason.find("power-paused")!=std::string::npos||reason=="wallpaper-on-battery"||reason=="wallpaper-power-unknown"||reason=="media-stale-wallpaper-power"||reason==sleeppower::task::paused)throw;if(reason=="media-identity-helper-unavailable"||reason=="media-identity-target-unavailable")identityStamp=reason;
                lane.recordResult(lane.key_,false,reason,0,identityStamp);}
            } else {
              try{const bool manualVideo=queue_.currentManualVideoSelection(token_,target);
                if(stringField(target,"catalogSource")=="steam-shortcut"&&!manualVideo)identity_.requireCurrent(target);
                lane.refreshTaskRoutes();
                lane.prepare(target,manualVideo);}
              catch(const ShortcutMembershipRejected& error){lane.recordResult(lane.key_,false,error.what(),0,{},error.observation);}
              catch(const std::exception& error){const std::string reason=error.what();if(reason!="media-storage-unavailable"&&reason!="media-steam-facts-unavailable")throw;lane.recordResult(lane.key_,false,reason);}
            }
            // A continuation can expire before this worker's own session.
            lane.taskStarted_=0;lane.taskSessionDeadline_=deadline;context_->wakeLanes();
          }
        } catch(const std::exception &e) {
          std::lock_guard lock(context_->gate);
          if(context_->failure.empty()) context_->failure=e.what();
          context_->cancelled.store(true);context_->wakeLanes();
        }
        {std::lock_guard lock(context_->waitGate);context_->retiring=true;context_->changed.notify_all();}
      };
      for(int n=0;n<parallel;++n)lanes.emplace_back(runLane,parallel);
      // The event is only a hint. A lane exit takes priority over growing
      // the pool, and every additional claim still checks live admission.
      while(int(lanes.size())<limit){
        if(append.handle){
          static_assert(maximumParallel+1<=MAXIMUM_WAIT_OBJECTS);
          std::array<HANDLE,maximumParallel+1> events{};
          DWORD count=0;
          for(auto& thread:lanes)events[count++]=thread.native_handle();
          events[count]=append.handle;
          if(WaitForMultipleObjects(count+1,events.data(),FALSE,INFINITE)!=WAIT_OBJECT_0+count)break;
        }
        {
          std::unique_lock lock(context_->waitGate);
          if(!append.handle)context_->changed.wait(lock,[&]{return context_->retiring||context_->cancelled.load()||
              context_->requestedLanes>int(lanes.size());});
          if(context_->retiring||context_->cancelled.load())break;
        }
        const auto pending=queue_.snapshot();
        const int wanted=(std::min)(limit,permittedDownloadLanes(pending,token_));
        if(wanted<=int(lanes.size())){
          if(!append.handle)break;
          continue;
        }
        int admitted=0;
        queue_.update(token_,[&](Json& j){
          if(!Queue::allowed(j,token_)||j.value("workerPid",DWORD{})!=GetCurrentProcessId()||
             !selectedCacheScope(j,j["jobs"]))return;
          admitted=(std::min)(wanted,permittedDownloadLanes(j,token_));
          if(admitted>int(lanes.size()))j["parallelSlots"]=admitted;
        },commitPower());
        if(admitted<=int(lanes.size()))break;
        context_->requestedLanes=admitted;
        while(int(lanes.size())<admitted)lanes.emplace_back(runLane,admitted);
      }
      for(auto &lane:lanes) lane.join();
      if(!context_->failure.empty()) throw std::runtime_error(context_->failure);
      const auto finished=queue_.document();
      const auto state=queue_.snapshot();
      const bool completed=manualWorkComplete(finished)||(state.value("remaining",size_t{0})==0&&!state.value("catalogPending",false));
      if(!sharedPower_->current())throw std::runtime_error(sleeppower::task::paused);
      queue_.end(token_,completed?"completed":"deferred",{},false,sharedPower_->event());
      return 0;
    } catch (const std::exception &e) {
      const auto reason = sharedPower_&&!sharedPower_->current()?std::string(sleeppower::task::paused):std::string(e.what());
      const bool sharedPaused=reason==sleeppower::task::paused;
      const bool powerPaused=reason=="media-download-power-paused"||reason=="wallpaper-on-battery"||reason=="wallpaper-power-unknown"||reason=="media-stale-wallpaper-power";
      try{queue_.end(token_, (powerPaused||sharedPaused)?"paused":"deferred",powerPaused?"download-paused":reason,reason=="media-stale-wallpaper-power");}catch(...){return 14;}
      return sharedPaused||powerPaused || reason == "media-download-cancelled" ||
             reason.find("media-disk-")==0 || reason.find("media-cache-")==0 ||
             reason.find("media-staging-")==0 || reason=="media-storage-unavailable" ? 0 : 14;
    }
  }
};
// Called before input-owner parsing, the visible single-instance mutex,
// WebView2, window creation, splash, XInput timers or the parent input session.
inline std::optional<int> backgroundEntrypoint(const fs::path &appRoot) {
  int argc = 0;
  auto argv = CommandLineToArgvW(GetCommandLineW(), &argc);
  if (!argv)
    return std::nullopt;
  struct Free {
    wchar_t **p;
    ~Free() { LocalFree(p); }
  } free{argv};
  if(argc<2)return std::nullopt;
  const auto mode=std::wstring_view(argv[1]);
  const bool playback=mode==L"--media-playback30";
  if(!playback&&mode!=L"--media-background")
    return std::nullopt;
  const bool sourceArguments=!playback&&argc==13&&std::wstring_view(argv[5])==ymcc::steaminfo::transfer::argument;
  const int powerSlot=playback?8:sourceArguments?11:5;
  if((playback?argc!=10:argc!=7&&!sourceArguments)||std::wstring_view(argv[powerSlot])!=sleeppower::task::argument)return 10;
  wchar_t *end = nullptr;
  const auto parentPid = wcstoul(argv[2], &end, 10);
  if (!parentPid || !end || *end)
    return 10;
  const auto birth = utf8(argv[3]), token = utf8(argv[4]);
  if (token.size() != 32 || !safeKey(token))
    return 10;
  HANDLE parent = OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION,
                              FALSE, parentPid);
  if (!parent)
    return 11;
  struct Close {
    HANDLE p;
    ~Close() { CloseHandle(p); }
  } close{parent};
  if (processBirthToken(parentPid) != birth)
    return 11;
  try {
    const auto root = custom_steam_library::defaultDataRoot(appRoot);
    // The parent HANDLE and birth are verified above. Bind its physical source
    // before any queue gate; an opted-in cold worker otherwise sees unknown.
    ymcc::powerSource::channel::Consumer parentPower;
    const bool directParentProven=parentPower.attach(parent, std::stoull(birth));
    HANDLE powerMapping=nullptr;if(!ymcc::steaminfo::transfer::parseHandle(argv[powerSlot+1],powerMapping))return 17;
    const bool trustedPair=ymcc::steaminfo::transfer::trustedWallpaperParent(parent,parentPid,std::stoull(birth),appRoot,directParentProven);
    auto sharedPermit=sleeppower::task::import(powerMapping,parent,token,trustedPair);if(!sharedPermit)return 17;
    IdentityPorts identity;
    if(sourceArguments){
      std::array<HANDLE,5> inherited{};
      for(unsigned i=0;i<5;++i)if(!ymcc::steaminfo::transfer::parseHandle(argv[6+i],inherited[i]))return 11;
      identity.source=ymcc::steaminfo::transfer::importWallpaper(inherited,parent,parentPid,std::stoull(birth),appRoot,directParentProven);
      if(!identity.source)return 11;
    }
    ymcc::powerSource::channel::Binding powerBinding(parentPower);
    if (!playback&&!Queue(root).allowed(token))
      return 11;
    // The converter retains Idle CPU and EcoQoS. Process background I/O and
    // memory priorities can starve the Media Foundation MP4 finalizer.
    if(!playback)SetPriorityClass(GetCurrentProcess(), PROCESS_MODE_BACKGROUND_BEGIN);
    // Windows background mode may report/restore Normal for the class.
    // Reassert Idle after entering that mode, preserving its IO/memory hints.
    SetPriorityClass(GetCurrentProcess(), IDLE_PRIORITY_CLASS);
    SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_IDLE);
    if(playback){
      const Json claim={{"key",utf8(argv[5])},{"id",utf8(argv[6])},{"revision",utf8(argv[7])}};
      if(!safeKey(stringField(claim,"key"))||!safeKey(stringField(claim,"id"))||!safeKey(stringField(claim,"revision")))return 10;
      const auto source=ymcc::powerSource::snapshot();
      const auto deadline=GetTickCount64()+playback30::workerHardMs;
      uint64_t checkedAt=0;
      const auto check=[&](bool fresh){
        const auto tick=GetTickCount64();
        if(tick>=deadline)throw std::runtime_error("media-playback30-timeout");
        if(WaitForSingleObject(sharedPermit->event(),0)!=WAIT_TIMEOUT||WaitForSingleObject(parent,0)!=WAIT_TIMEOUT)
          throw std::runtime_error(sleeppower::task::paused);
        if(!fresh&&checkedAt&&tick-checkedAt<100)return;
        checkedAt=tick;
        const auto current=ymcc::powerSource::snapshot();SYSTEM_POWER_STATUS status{};
        if(!sharedPermit->current()||!source.known||source.ac!=1||!current.known||current.ac!=1||
           current.revision!=source.revision||!ymcc::powerSource::read(status)||status.ACLineStatus!=1||status.SystemStatusFlag==1)
          throw std::runtime_error(sleeppower::task::paused);
      };
      Store store(root);
      try{return 20+static_cast<int>(playback30::prepare(store,claim,token,[&]{check(false);},[&]{check(true);}));}
      catch(const std::exception& e){return std::string_view(e.what())==sleeppower::task::paused?17:24;}
    }
    return Worker(root, token, parent,{},std::move(identity),{},std::move(sharedPermit)).run();
  } catch (...) {
    return 15;
  }
}
} // namespace ymcc::media::downloads
