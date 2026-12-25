#pragma once
#include <string>
#include <string_view>

namespace ymcc::logging {
// A short write can leave only a prefix. Keep the actual writer (not the
// producer's payload PID) visible there without counting a prefix as a row.
template<class Json>
std::string encodeDomainRow(Json& row, std::string_view event) {
    if (event != "input-capture-tick-cost" || !row.is_object()) return row.dump();
    using Object = typename Json::object_t;
    auto& body = row.template get_ref<Object&>();
    Json envelope = Json::object();
    auto& fields = envelope.template get_ref<Object&>();
    // Look up by view: extract(key) materializes a string for each long writer key.
    for (std::string_view key : {"event", "time", "writerEnvelopeSchema", "writerPid", "writerProcessCreation100ns"}) {
        auto it = body.find(key);
        if (it != body.end()) fields.insert(body.extract(it));
    }
    // Deferred diagnostics still use the structured row after encoding.
    struct Restore {
        Object& body;
        Object& fields;
        ~Restore() { body.merge(fields); }
    } restore{body, fields};
    if (fields.empty()) return row.dump();
    auto prefix = envelope.dump();
    if (body.empty()) return prefix;
    auto payload = row.dump();
    prefix.back() = ',';
    payload.replace(0, 1, prefix);
    return payload;
}

// A colliding producer needs the normal copy path to preserve its metadata.
// std::map insert/erase keeps every untouched node and iterator valid, even
// while the outer modifier and idle-channel scopes have restoration pending.
template<class Json, class Emit>
bool withIdleEnvelope(Json& row, Emit&& emit) {
    using Object = typename Json::object_t;
    auto& fields = row.template get_ref<Object&>();
    static constexpr std::string_view keys[] = {
        "event", "time", "writerEnvelopeSchema", "writerPid", "writerProcessCreation100ns"
    };
    struct Restore {
        Object& fields;
        ~Restore() noexcept {
            for (auto key : keys) {
                auto it = fields.find(key);
                if (it != fields.end()) fields.erase(it);
            }
        }
    };
    for (auto key : keys) if (fields.find(key) != fields.end()) return false;
    Restore restore{fields};
    emit(row);
    return true;
}
}
