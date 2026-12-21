#pragma once

#include <algorithm>
#include <functional>
#include <string_view>
#include <vector>
#include "json.hpp"

namespace ymcc::media::scanProjection {
using Json=nlohmann::json;
// The JSON lexer still visits every value. Only the inventory view is built.
class Sax {
    enum class View { Root, Games, Game, Candidates, Candidate, Keep, Skip };
    struct Frame { View view; View next; };
    Json result;
    nlohmann::detail::json_sax_dom_parser<Json> dom{result};
    std::vector<Frame> frames;
    const std::function<void()>& check_;
    size_t tokens_=0;
    void checkpoint(){if(check_&&!(++tokens_&255))check_();}
    View next() const {return frames.empty()?View::Root:frames.back().next;}
    bool keepScalar() {checkpoint();return next()!=View::Skip;}
    bool start(bool object, size_t size) {
        checkpoint();
        auto view=next();
        if ((view == View::Root || view == View::Game || view == View::Candidate) && !object) view = View::Keep;
        if ((view == View::Games || view == View::Candidates) && object) view = View::Keep;
        const auto child = view == View::Games ? View::Game : view == View::Candidates ? View::Candidate : view;
        frames.push_back({view, child});
        return view==View::Skip||(object?dom.start_object(size):dom.start_array(size));
    }
    bool end(bool object) {
        const auto view=frames.back().view;frames.pop_back();
        return view==View::Skip||(object?dom.end_object():dom.end_array());
    }
public:
    explicit Sax(const std::function<void()>& check):check_(check){}
    bool null(){return !keepScalar()||dom.null();}
    bool boolean(bool v){return !keepScalar()||dom.boolean(v);}
    bool number_integer(Json::number_integer_t v){return !keepScalar()||dom.number_integer(v);}
    bool number_unsigned(Json::number_unsigned_t v){return !keepScalar()||dom.number_unsigned(v);}
    bool number_float(Json::number_float_t v,const Json::string_t& token){return !keepScalar()||dom.number_float(v,token);}
    bool string(Json::string_t& v){return !keepScalar()||dom.string(v);}
    bool binary(Json::binary_t& v){return !keepScalar()||dom.binary(v);}
    bool start_object(size_t n){return start(true,n);}
    bool start_array(size_t n){return start(false,n);}
    bool end_object(){return end(true);}
    bool end_array(){return end(false);}
    bool key(Json::string_t& k){
        checkpoint();
        auto& frame=frames.back();
        if(frame.view==View::Root)frame.next=k=="games"?View::Games:View::Skip;
        else if (frame.view == View::Candidate) {
            // The launcher association only reads these three fields.
            frame.next = k == "path" || k == "role" || k == "selected" ? View::Keep : View::Skip;
        } else if (frame.view == View::Game && k == "candidates") {
            frame.next = View::Candidates;
        } else if(frame.view==View::Game){
            // Keep tool-classification fields, including its nested identity records.
            static constexpr std::string_view fields[]={
                "primaryExecutable","contentType","status","gameDirectory","alternateGameDirectories","primaryProductName","directoryName",
                "primaryRole","scanComplete","uniquePrimaryInvariant",
                "nativeSteamAppId","steamStoreAppId","storefrontAppId","appId","steamAppId","steamId","steam_appid",
                "formalName","displayName","name","manifestName","manualName","query",
                "nativeSteamGameDirectory","nativeSteamExecutable","executable",
                "steamNative","nativeSteam","steamNativeRecord","steam","match","resolvedIdentity"
            };
            frame.next=std::find(std::begin(fields),std::end(fields),k)!=std::end(fields)?View::Keep:View::Skip;
        }
        return frame.next==View::Skip||dom.key(k);
    }
    bool parse_error(size_t at,const std::string& token,const nlohmann::detail::exception& error){return dom.parse_error(at,token,error);}
    Json take(){return std::move(result);}
};

inline Json parse(const std::string& bytes,const std::function<void()>& check={}) {
    Sax sax(check);
    if(!Json::sax_parse(bytes.begin(),bytes.end(),&sax))throw std::runtime_error("media-index-invalid");
    auto doc=sax.take();
    if(!doc.is_object())throw std::runtime_error("media-index-invalid");
    return doc;
}
}

