#pragma once
#include "json.hpp"
#include <array>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <string_view>

namespace custom_steam_library::console_video {
using Json = nlohmann::json;
struct Game {
    std::string_view title, platform;
    std::array<std::string_view, 6> aliases;
    std::array<std::string_view, 2> launcherAliases{};
    bool requireSavedDirectory = false;
};
inline constexpr Game totk{"The Legend of Zelda: Tears of the Kingdom", "switch",
    {"Zelda: Tears of the Kingdom", "Tears of the Kingdom", "\u585e\u5c14\u8fbe\u4f20\u8bf4\uff1a\u738b\u56fd\u4e4b\u6cea",
     "\u738b\u56fd\u4e4b\u6cea", "\u56fd\u738b\u4e4b\u6cea", "\u585e\u5c14\u8fbe\u56fd\u738b\u4e4b\u6cea"}, {"totk", "zeldatotk"}};
inline constexpr Game granTurismo7{"Gran Turismo 7", "ps4-or-ps5",
    {"GT7", "\u8dd1\u8f66\u6d6a\u6f2b\u65c5\u73ed\u5c177", "\u8dd1\u8eca\u6d6a\u6f2b\u65c5\u73ed\u5c177"}, {"gt7"}};
inline constexpr Game botw{"The Legend of Zelda: Breath of the Wild", "switch-or-wii-u",
    {"Zelda: Breath of the Wild", "Breath of the Wild", "\u585e\u5c14\u8fbe\u4f20\u8bf4\uff1a\u65f7\u91ce\u4e4b\u606f"}, {"botw", "zeldabotw"}};
inline constexpr Game sentinels{"13 Sentinels: Aegis Rim", "switch-or-ps4",
    {"\u5341\u4e09\u673a\u5175\u9632\u536b\u5708", "\u5341\u4e09\u6a5f\u5175\u9632\u885b\u570f", "\u5341\u4e09\u6a5f\u5175\u9632\u885b\u5708", "13\u673a\u5175", "\u5341\u4e09\u673a\u5175"}};
inline constexpr Game unicornOverlord{"Unicorn Overlord", "switch-or-playstation-or-xbox",
    {"Unicorn Overlord PC", "\u5723\u517d\u4e4b\u738b", "\u8056\u7378\u4e4b\u738b"}};
inline constexpr Game animalCrossing{"Animal Crossing: New Horizons", "switch",
    {"\u96c6\u5408\u5566\uff01\u52a8\u7269\u68ee\u53cb\u4f1a", "\u96c6\u5408\u5566\uff01\u52d5\u7269\u68ee\u53cb\u6703",
     "\u52a8\u7269\u68ee\u53cb\u4f1a", "\u52d5\u7269\u68ee\u53cb\u6703"}, {"acnh"}};
inline constexpr Game pokopia{"Pok\u00e9mon Pokopia", "switch2",
    {"Pokemon Pokopia", "Pok\u00e9mon Pokopia PC", "Pokemon Pokopia PC",
     "\u5b9d\u53ef\u68a6 Pokopia", "\u5bf6\u53ef\u5922 Pokopia", "Pok\u00e9mon\u2122 Pokopia"}, {"pkp"}, true};
inline constexpr Game origamiKing{"Paper Mario: The Origami King", "switch",
    {"Paper Mario\u2122: The Origami King", "\u7eb8\u7247\u9a6c\u529b\u6b27\uff1a\u6298\u7eb8\u56fd\u738b",
     "\u7d19\u7247\u746a\u5229\u6b50\uff1a\u647a\u7d19\u570b\u738b"}, {"origamirecomp"}, true};
// LetsGoRecomp is shared across editions. Require the saved edition-specific
// directory as well as the launcher, even for a manually entered video query.
inline constexpr Game letsGoEevee{"Pok\u00e9mon: Let's Go, Eevee!", "switch",
    {"Pokemon Lets Go Eevee", "Pok\u00e9mon Lets Go Eevee", "Pokemon: Let's Go, Eevee!",
     "Pok\u00e9mon\u2122: Let\u2019s Go, Eevee!", "Pokemon Lets Go Eevee PC", "精灵宝可梦 Let's Go! 伊布"},
    {"letsgorecomp"}, true};
// PS Store UP0700-PPSA04215_00-GBOCFNAPS5000000. Never match Battle Operation 2 or a shared PS4 runtime.
inline constexpr Game codeFairy{"Mobile Suit Gundam Battle Operation Code Fairy", "ps4-or-ps5",
    {"机动战士高达：激战任务 代号妖精", "机动战士高达激战任务代号妖精", "机动战士高达 激战任务代号妖精",
     "Mobile Suit Gundam Battle Operation Code Fairy Vol. 1", "機動戰士鋼彈 激戰任務 代號妖精",
     "机动战士高达 激战任务 代号妖精 PC"}, {"msgbocf","gbocf"}, true};
inline constexpr std::array games{&totk,&botw,&sentinels,&unicornOverlord,&animalCrossing,&granTurismo7,&pokopia,&origamiKing,&letsGoEevee,&codeFairy};
struct Offer {
    const Game& game;
    std::string_view id, provider, url, poster, quality, sha256;
    size_t bytes;
    bool segmented = false;
};
inline constexpr std::string_view sentinelsPreviewUrl =
    "https://vulcan.dl.playstation.net/img/rnd/202009/1819/ZfD9JioLLk1ncUtSFDTFSwqV.mp4";
inline constexpr std::string_view botwPreviewUrl =
    "https://www.nintendo.com/jp/zelda/botw/assets/movie/top_trailer.mp4";
inline constexpr std::string_view totkPreviewUrl =
    "https://assets.nintendo.com/video/upload/f_mp4/Microsites/zelda-tears-of-the-kingdom/videos/totk_microsite_officialtrailer3.mp4";
inline constexpr std::string_view gt7PreviewUrl =
    "https://vulcan.dl.playstation.net/img/rnd/202203/1405/bKIlh2vFlKiXkj8jGT1YRgZM.mp4";
inline constexpr std::string_view unicornOverlordPreviewUrl =
    "https://vulcan.dl.playstation.net/img/rnd/202402/0903/058a4bbca6b5b7dd92b5c9ea434a34a65e8516a4124935cb.mp4";
inline constexpr std::string_view acnhNintendoPreviewUrl =
    "https://assets.nintendo.com/video/upload/f_mp4,fps_30-30/store/software/switch/70010000027619/Video/61277935eaf84edf6f241126d0130dd3b0c0838bf83765bbba54aa09b3d3f9d2.mp4";
// Verified public MP4s, official first. Do not bundle the videos or infer media from a franchise tag.
inline constexpr std::array offers{
    Offer{codeFairy, "gundam-code-fairy-playstation-vol1", "playstation-store",
          "https://vulcan.dl.playstation.net/img/rnd/202111/0820/CaqVhIdKBUW17GEP4HhdiZyW.mp4", "", "720p / 30 FPS MP4",
          "fed70ef253b619d6df1b712a52e102180b78befbaf1089b62ee582705c9f5c3d", 83955005, true},
    Offer{letsGoEevee, "pokemon-lets-go-eevee-nintendo-gallery-1", "nintendo",
          "https://assets.nintendo.com/video/upload/f_mp4,fps_30-30/store/software/switch/70010000000450/Video/e200cb031ae199c59b058f029a76402beeca85676e075a41621af682071ed9df.mp4", "", "720p / 30 FPS MP4",
          "0a3d54f89d3871c46c9dd41f9272ff18bed2242f0d19b1395b849e5808a48e6a", 6337450, true},
    Offer{pokopia, "pokemon-pokopia-nintendo-gallery-1", "nintendo",
          "https://assets.nintendo.com/video/upload/f_mp4,fps_30-30/store/software/switch2/70010000107421/Video/c2929e372108f7d78233bd91069b82e9356225081e9006c90ebe04267b95c0a6.mp4", "", "720p MP4",
          "081b9be18e6c4b8ffb596c8245e9842fcb48d3e5c2edcdd1be8c0af33c87339e", 29592020, true},
    Offer{origamiKing, "paper-mario-origami-king-nintendo-gallery-1", "nintendo",
          "https://assets.nintendo.com/video/upload/f_mp4,fps_30-30/store/software/switch/70010000029726/Video/cd518526c1955ac06a899a9bf3fbb2279c7a0f0936b5dafd67ed5d1a064039d5.mp4", "", "720p MP4",
          "17ffe80d83cdfabf2055e9bbdd69c82ffb8eafe0f604528bdeff0b0aca6ed70e", 72948499, true},
    Offer{totk, "zelda-totk-nintendo-trailer-3", "nintendo",
          totkPreviewUrl, "", "720p / 30 FPS MP4",
          "f35429088f7fa0580589e4c5d9adf694bda36c95997d5026b8430a5f6c7f5a34", 79548420, true},
    Offer{granTurismo7, "gran-turismo-7-playstation-racing-preview", "playstation-store",
          gt7PreviewUrl, "", "720p MP4", "7643e56726682ddcbf14c21b7e620b2b8667f81322b4d7bf4293efc5c5459a69", 17382302, true},
    Offer{sentinels, "13-sentinels", "playstation-store",
          sentinelsPreviewUrl, "https://image.api.playstation.com/vulcan/ap/rnd/202007/0917/41X8AtKHHfjwnvg0j4Lx1mb6.png", "MP4",
          "fcf9740d3de5f9a0aa504c53e865f5553427d4f72685ade509171237c21f61c2", 13826506, true},
    Offer{botw, "zelda-botw-nintendo", "nintendo",
          botwPreviewUrl, "https://www.nintendo.com/jp/zelda/botw/assets/movie/top_trailer.jpg", "MP4",
          "c79f11c06c274e93f6b5aa3ed5da01d5ba069a4f8284e4f7b9fcae9ab9fe0cbe", 6406940, true},
    Offer{unicornOverlord, "unicorn-overlord-playstation-preview", "playstation-store",
          unicornOverlordPreviewUrl, "", "1080p / 30 FPS MP4",
          "6fb3266b21e898ce2e866bf78608916e9d2d487f746db7ac70233eea6df30116", 53447858, true},
    Offer{unicornOverlord, "unicorn-overlord-atlus", "atlus",
          "https://unicornoverlord.atlus.com/media/video/hero_loop.mp4",
          "https://unicornoverlord.atlus.com/media/img/og_img.jpg", "MP4",
          "4977ff843f5080e58af4505acb22b40632f357be26259f9a200b41113a7bb502", 5238500},
    Offer{animalCrossing, "animal-crossing-new-horizons-nintendo-gallery-1", "nintendo",
          acnhNintendoPreviewUrl, "", "720p / 30 FPS MP4",
          "02d97649287c52894772f7831a85c26bd17a064ea836f12bbd253666320d0c43", 35598305, true},
    Offer{animalCrossing, "animal-crossing-new-horizons-island-tour", "nookipedia",
          "https://dodo.ac/np/images/0/02/Island_Tour_Creator_Trailer.mp4", "", "MP4",
          "58837e3cda940238cc0cb93ef544e2819f3d883300351abd7a9b07de827fd7d0", 4074926},
    Offer{totk, "zelda-totk", "motionbgs",
          "https://motionbgs.com/dl/hd/6361/", "https://motionbgs.com/media/6361/zelda-tears-of-the-kingdom.jpg", "1080p MP4",
          "ca0761667d3f386d914b5784d85e416b3ce5df2a77216c2afbb750360b97ee1e", 3237371},
    Offer{botw, "zelda-botw", "motionbgs",
          "https://motionbgs.com/dl/hd/502/", "https://motionbgs.com/media/502/the-legend-of-zelda-breath-of-the-wild.jpg", "1080p MP4",
          "be7153806d536322ee25d017c24add2134b84d10b0793f8ddd16243e9be9f953", 6686679},
};
inline const Offer* byId(std::string_view id) {
    for (const auto& offer : offers) if (offer.id == id) return &offer;
    return nullptr;
}
inline std::string titleKey(std::string_view title) {
    if (title.size() > 256) return {};
    std::string key;
    bool space = false;
    while (!title.empty()) {
        const auto ch = static_cast<unsigned char>(title.front());
        if (title.starts_with("\xEF\xBC\x9A")) { space = !key.empty(); title.remove_prefix(3); continue; }
        title.remove_prefix(1);
        if (ch == ':' || ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n') { space = !key.empty(); continue; }
        if (space) key += ' ';
        space = false;
        key += ch >= 'A' && ch <= 'Z' ? char(ch + ('a' - 'A')) : char(ch);
    }
    return key;
}
inline const Game* match(std::string_view title) {
    const auto key = titleKey(title);
    if (key.empty()) return nullptr;
    for (const auto* game : games) {
        if (key == titleKey(game->title)) return game;
        for (const auto alias : game->aliases) if (key == titleKey(alias)) return game;
    }
    return nullptr;
}
inline bool gameLauncher(const Game& game, std::string_view stem) {
    // A shared emulator EXE is not a per-game identity. Only accept explicit
    // per-title launcher names until ROM/Title ID is available.
    const auto compact = [](const std::string_view title) {
        std::string result;
        for (const auto ch : titleKey(title)) if (ch != ' ' && ch != '-' && ch != '_' && ch != '.') result += ch;
        return result;
    };
    auto launcher = titleKey(stem);
    for (const auto suffix : {std::string_view("_xlate"),std::string_view("_translator")})
        if (launcher.ends_with(suffix)) { launcher.resize(launcher.size() - suffix.size()); break; }
    const auto key = compact(launcher);
    if (key.empty()) return false;
    if (key == compact(game.title)) return true;
    for (const auto alias : game.aliases) if (key == compact(alias)) return true;
    for (const auto alias : game.launcherAliases) if (key == alias) return true;
    return false;
}
inline const Game* matchLocalGame(std::string_view directory, std::string_view launcherStem) {
    const auto* game = match(directory);
    return game && gameLauncher(*game, launcherStem) ? game : nullptr;
}
inline Json candidates(std::string_view query) {
    Json result{{"appId", 0}, {"query", std::string(query)}, {"candidates", Json::array()}};
    if (const auto* game = match(query)) for (const auto& offer : offers) {
        if (&offer.game != game) continue;
        result["candidates"].push_back({{"id", offer.id}, {"title", game->title},
            {"platform", game->platform}, {"provider", offer.provider}, {"quality", offer.quality}, {"previewUrl", offer.poster}});
    }
    return result;
}
inline const Offer& select(const Json& entry, const Json& catalog, const Json& request, int64_t admittedAt) {
    const auto created = catalog.value("createdAt", int64_t{});
    const auto revision = entry.value("bindingRevision", uint64_t{});
    const auto token = request.value("searchToken", std::string{});
    const auto* game = match(catalog.value("query", std::string{}));
    const auto* offer = byId(request.value("candidateId", std::string{}));
    if (!offer || &offer->game != game || !revision || catalog.value("source", std::string{}) != "console" ||
        entry.value("appId", int64_t{}) != 0 || token.empty() || token != catalog.value("searchToken", std::string{}) ||
        entry.value("key", std::string{}) != catalog.value("entryKey", std::string{}) ||
        request.value("bindingRevision", uint64_t{}) != revision || catalog.value("bindingRevision", uint64_t{}) != revision ||
        created <= 0 || created > admittedAt || admittedAt - created > 600000)
        throw std::runtime_error("Console video candidate expired or no longer belongs to this game");
    return *offer;
}
} // namespace custom_steam_library::console_video
