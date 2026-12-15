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
    for (const char* key : {"event", "time", "writerEnvelopeSchema", "writerPid", "writerProcessCreation100ns"})
        fields.insert(body.extract(key));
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
}
