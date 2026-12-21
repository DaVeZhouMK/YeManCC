#pragma once
#include <array>
#include <cstdint>
#include <cstring>
#include <memory>
#include <string>
#include <string_view>
#include "json.hpp"
#include "sleep_power_state.h"

// Owned gyro.telemetry transport between the BUS and UI threads.
// Each record owns its strings/trees or retains an immutable complete Host value.
namespace ymcc::gyro_telemetry {
using json = nlohmann::json;

// Construct a default only when absent; every result still owns its subtree.
inline json valueOrEmptyObject(const json& object, const char* key) {
    if (object.is_object()) {
        const auto found = object.find(key);
        if (found != object.end()) return *found;
        return json::object();
    }
    return object.value(key, json::object());
}

struct Record {
    std::uint64_t sequence = 0;
    sleeppower::SharedPowerV1 sourcePower{}; // Original BUS sample, never restamped by delivery.
    auto wirePowerScope() const noexcept {
        return std::array{sourcePower.generation,sourcePower.suspendSerial,sourcePower.observedNotificationSequence};
    }
    std::string timestampUtc;
    bool sensorPresent = false;
    bool neptuneBuiltIn = false;
    bool neptuneRawCurrent = false;
    std::array<double, 3> gyro{}, accel{}, rawAccel{}, gravity{}, processedAcceleration{};
    std::array<double, 2> playerSpace{}, worldSpace{};
    std::array<double, 4> orientation{}; // w,x,y,z, including the captured w value.
    json gamepadMotionPlane;
    json output;
    std::string targetStick;
    json leftStick, rightStick;
    std::string motionAdmission;
    bool motionTriggerResolved = false, aimingSightsTriggerResolved = false;
    json motionContribution, layoutContribution, motionManager, layoutManager, latency;
    json hostFrame;
    std::shared_ptr<const json> immutableHostFrame;
    const json& hostFrameValue() const noexcept { return immutableHostFrame ? *immutableHostFrame : hostFrame; }
private:
    bool immutableHostFields_ = false, ownedHostFields_ = false, hostOutputLeft_ = false;
    struct HostDefaults { json axes = {{"x", 0.0}, {"y", 0.0}}; json object = json::object(); };
    static const HostDefaults& hostDefaults() { static const HostDefaults defaults; return defaults; }
    const json& hostFieldValue(const char* name, const json& fallback) const {
        const json& host = hostFrameValue();
        if (!host.is_object()) (void)host.value(name, fallback); // preserve value() type errors
        const auto& fields = host.get_ref<const json::object_t&>();
        const auto found = fields.find(std::string_view(name));
        return found != fields.end() ? found->second : fallback;
    }
public:
    // Only the producer of the known complete immutable inactive Host enables
    // these views. Initialize literal defaults at the original construction
    // point, so no first-use allocation is deferred onto UI delivery.
    void retainImmutableHostFields(bool outputLeft) {
        if (!immutableHostFrame) return;
        (void)hostDefaults();
        hostOutputLeft_ = outputLeft;
        immutableHostFields_ = true;
    }
    bool hasImmutableHostFields() const noexcept { return immutableHostFields_ && static_cast<bool>(immutableHostFrame); }
    bool hasHostFieldViews() const noexcept { return ownedHostFields_ || hasImmutableHostFields(); }
    // The queued record owns the active frame. Keep no pointers into a movable record.
    void retainOwnedHostFields(const json& frame, bool outputLeft) {
        (void)hostDefaults();
        if (!frame.is_object()) (void)frame.value(outputLeft ? "leftStick" : "rightStick", hostDefaults().axes);
        hostOutputLeft_ = outputLeft;
        ownedHostFields_ = true;
    }
    const json& outputValue() const { return hasHostFieldViews() ? hostFieldValue(hostOutputLeft_ ? "leftStick" : "rightStick", hostDefaults().axes) : output; }
    const json& leftStickValue() const { return hasHostFieldViews() ? hostFieldValue("leftStick", hostDefaults().axes) : leftStick; }
    const json& rightStickValue() const { return hasHostFieldViews() ? hostFieldValue("rightStick", hostDefaults().axes) : rightStick; }
    const json& motionContributionValue() const { return hasHostFieldViews() ? hostFieldValue("motionContribution", hostDefaults().axes) : motionContribution; }
    const json& layoutContributionValue() const { return hasHostFieldViews() ? hostFieldValue("layoutContribution", hostDefaults().axes) : layoutContribution; }
    const json& motionManagerValue() const { return hasHostFieldViews() ? hostFieldValue("motionManager", hostDefaults().object) : motionManager; }
    const json& layoutManagerValue() const { return hasHostFieldViews() ? hostFieldValue("layoutManager", hostDefaults().object) : layoutManager; }
    const json& latencyValue() const { return hasHostFieldViews() ? hostFieldValue("latency", hostDefaults().object) : latency; }


private:
    // Bind the fixed coordinate names once. Every component is overwritten
    // on every frame, including signed zeros and non-finite readings.
    template<std::size_t N> struct DiagnosticAxes {
        std::array<json*, N> fields{};
        explicit DiagnosticAxes(json& object) {
            static_assert(N >= 2 && N <= 4);
            object = json::object();
            constexpr const char* names[] = {"w", "x", "y", "z"};
            for (std::size_t i = 0; i < N; ++i)
                fields[i] = &object[names[i + (N == 4 ? 0 : 1)]];
        }
        void set(const std::array<double, N>& values) const {
            for (std::size_t i = 0; i < N; ++i) *fields[i] = values[i];
        }
    };

    // One stable node per fixed diagnostic field. The object uses std::map,
    // so adding or erasing the optional keys leaves these references valid.
    struct DiagnosticTree {
        json message = json::object();
        json& data = (message["data"] = json::object());
        json& sequence = data["sequence"];
        json& timestampUtc = data["timestampUtc"];
        json& sensorPresent = data["sensorPresent"];
        DiagnosticAxes<3> gyro{data["gyro"]};
        DiagnosticAxes<2> playerSpace{data["playerSpace"]};
        DiagnosticAxes<2> worldSpace{data["worldSpace"]};
        DiagnosticAxes<3> accel{data["accel"]};
        DiagnosticAxes<3> rawAccel{data["rawAccel"]};
        DiagnosticAxes<3> gravity{data["gravity"]};
        DiagnosticAxes<3> processedAcceleration{data["processedAcceleration"]};
        DiagnosticAxes<4> orientation{data["orientation"]};
        json& gamepadMotionPlane = data["gamepadMotionPlane"];
        json& output = data["output"];
        json& targetStick = data["targetStick"];
        json& leftStick = data["leftStick"];
        json& rightStick = data["rightStick"];
        json& motionAdmission = data["motionAdmission"];
        json& motionTriggerResolved = data["motionTriggerResolved"];
        json& aimingSightsTriggerResolved = data["aimingSightsTriggerResolved"];
        json& motionContribution = data["motionContribution"];
        json& layoutContribution = data["layoutContribution"];
        json& motionManager = data["motionManager"];
        json& layoutManager = data["layoutManager"];
        json& latency = data["latency"];
        json& hostFrame = data["hostFrame"];

        DiagnosticTree() {
            message["event"] = "gyro.telemetry";
            data["schemaVersion"] = 1;
            data["outputKind"] = "native-canonical-pipe-frame";
        }
        DiagnosticTree(const DiagnosticTree&) = delete;
        DiagnosticTree& operator=(const DiagnosticTree&) = delete;

        // The JSON destructor uses an allocating work stack for nonempty
        // containers. Empty the shallow telemetry values from the leaves up.
        // Deep inputs keep the library's iterative destruction path.
        static void clearContainers(json& field, unsigned depth = 0) noexcept {
            if (!field.is_structured() || depth >= 8) return;
            for (auto& child : field) {
                if (child.is_structured()) clearContainers(child, depth + 1);
            }
            field.clear();
        }

        void releaseValues() {
            if (const auto it = data.find("inputReceiptPowerScope"); it != data.end()) {
                it->clear();
                data.erase(it);
            }
            data.erase("neptuneBuiltIn");
            data.erase("neptuneRawCurrent");
            for (auto* field : {&timestampUtc, &gamepadMotionPlane, &output, &targetStick,
                    &leftStick, &rightStick, &motionAdmission, &motionContribution,
                    &layoutContribution, &motionManager, &layoutManager, &latency, &hostFrame}) {
                clearContainers(*field);
                *field = nullptr;
            }
        }
    };

public:
    json tree() const {
        DiagnosticTree scratch;
        fillDiagnosticTree(scratch);
        return std::move(scratch.data);
    }

    // The thread owns the nodes, never the Host payload. A nested call has
    // its own tree and an exception discards the incomplete one.
    std::string diagnosticEnvelope() const {
        static thread_local std::unique_ptr<DiagnosticTree> storage;
        auto scratch = std::move(storage);
        if (!scratch) scratch = std::make_unique<DiagnosticTree>();
        fillDiagnosticTree(*scratch);
        std::string out;
        out.reserve(2048);
        nlohmann::detail::serializer<json> writer(
            nlohmann::detail::output_adapter<char, json::string_t>(out), ' ', json::error_handler_t::strict);
        writer.dump(scratch->message, false, false, 0);
        scratch->releaseValues();
        storage = std::move(scratch);
        return out;
    }

private:
    void fillDiagnosticTree(DiagnosticTree& tree) const {
        tree.sequence = static_cast<unsigned long long>(sequence);
        tree.timestampUtc = timestampUtc;
        tree.sensorPresent = sensorPresent;
        tree.gyro.set(gyro);
        tree.playerSpace.set(playerSpace);
        tree.worldSpace.set(worldSpace);
        tree.accel.set(accel);
        tree.rawAccel.set(rawAccel);
        tree.gravity.set(gravity);
        tree.processedAcceleration.set(processedAcceleration);
        tree.orientation.set(orientation);
        tree.gamepadMotionPlane = gamepadMotionPlane;
        tree.output = outputValue();
        tree.targetStick = targetStick;
        tree.leftStick = leftStickValue();
        tree.rightStick = rightStickValue();
        tree.motionAdmission = motionAdmission;
        tree.motionTriggerResolved = motionTriggerResolved;
        tree.aimingSightsTriggerResolved = aimingSightsTriggerResolved;
        tree.motionContribution = motionContributionValue();
        tree.layoutContribution = layoutContributionValue();
        tree.motionManager = motionManagerValue();
        tree.layoutManager = layoutManagerValue();
        tree.latency = latencyValue();
        tree.hostFrame = hostFrameValue();
        if (sleeppower::powerAdmitted(sourcePower)) tree.data["inputReceiptPowerScope"] = wirePowerScope();
        if (neptuneBuiltIn) {
            tree.data["neptuneBuiltIn"] = true;
            tree.data["neptuneRawCurrent"] = neptuneRawCurrent;
        }
    }

public:
    std::string envelope(json::error_handler_t handler = json::error_handler_t::strict) const {
        struct Adapter final : nlohmann::detail::output_adapter_protocol<char> {
            std::string& text;
            explicit Adapter(std::string& value) : text(value) {}
            void write_character(char value) override { text.push_back(value); }
            void write_characters(const char* value, std::size_t length) override { text.append(value, length); }
        };
        std::string text;
        text.reserve(1536);
        auto adapter = std::make_shared<Adapter>(text);
        nlohmann::detail::serializer<json> serializer(
            nlohmann::detail::output_adapter_t<char>(adapter), ' ', handler);
        const auto value = [&](const json& item) { serializer.dump(item, false, false, 0); };
        const auto key = [&](std::string_view literal, bool first = false) {
            if (!first) text.push_back(',');
            text.append(literal); text.push_back(':');
        };
        const auto axes = [&](const auto& values, bool quaternion = false) {
            text.push_back('{');
            std::size_t index = 0;
            if (quaternion) { text.append("\"w\":"); value(json(values[index++])); }
            for (const char axis : {'x', 'y', 'z'}) {
                if (index == values.size()) break;
                if (index) text.push_back(',');
                text.push_back('"'); text.push_back(axis); text.append("\":");
                value(json(values[index++]));
            }
            text.push_back('}');
        };
        // Match the actual ordered-json dump order. Strings, scalars and
        // dynamic trees still use the exact pinned library serializer.
        text.append("{\"data\":{");
        key("\"accel\"", true);
        const auto accelStart = text.size();
        axes(accel);
        const auto accelSize = text.size() - accelStart;
        key("\"aimingSightsTriggerResolved\""); value(json(aimingSightsTriggerResolved));
        key("\"gamepadMotionPlane\""); value(gamepadMotionPlane);
        key("\"gravity\""); axes(gravity);
        key("\"gyro\""); axes(gyro);
        key("\"hostFrame\"");
        if (hasImmutableHostFields()) {
            // Only the inactive producer pins a complete immutable host. One bounded
            // entry per delivery thread, keyed by owner, alias and error policy.
            struct HostWire {
                std::weak_ptr<const json> owner;
                json::error_handler_t policy{};
                std::string bytes;
            };
            static thread_local HostWire cached;
            if (cached.policy == handler && !cached.bytes.empty() &&
                !cached.owner.owner_before(immutableHostFrame) && !immutableHostFrame.owner_before(cached.owner) &&
                cached.owner.lock().get() == immutableHostFrame.get()) {
                text.append(cached.bytes);
            } else {
                const auto begin = text.size();
                value(hostFrameValue());
                const auto size = text.size() - begin;
                if (size <= 2048) {
                    try {
                        cached.bytes.assign(text, begin, size);
                        cached.owner = immutableHostFrame;
                        cached.policy = handler;
                    } catch (const std::bad_alloc&) { cached.bytes.clear(); }
                }
            }
        } else value(hostFrameValue());
        if(sleeppower::powerAdmitted(sourcePower)){
            key("\"inputReceiptPowerScope\"");
            // Serialize the same three unsigned values without allocating a temporary JSON array.
            const auto [generation, serial, notification] = wirePowerScope();
            text.push_back('[');
            value(json(generation)); text.push_back(',');
            value(json(serial)); text.push_back(',');
            value(json(notification)); text.push_back(']');
        }
        key("\"latency\""); value(latencyValue());
        key("\"layoutContribution\""); value(layoutContributionValue());
        key("\"layoutManager\""); value(layoutManagerValue());
        // Only a host-backed output is an exact alias of the selected stick.
        // Keep offsets into this envelope, never a view across string growth.
        const bool hostOutput = hasHostFieldViews();
        key("\"leftStick\"");
        const auto leftStart = text.size();
        value(leftStickValue());
        const auto leftSize = text.size() - leftStart;
        key("\"motionAdmission\""); value(json(motionAdmission));
        key("\"motionContribution\""); value(motionContributionValue());
        key("\"motionManager\""); value(motionManagerValue());
        key("\"motionTriggerResolved\""); value(json(motionTriggerResolved));
        if(neptuneBuiltIn){key("\"neptuneBuiltIn\""); value(json(true));}
        if(neptuneBuiltIn){key("\"neptuneRawCurrent\""); value(json(neptuneRawCurrent));}
        key("\"orientation\""); axes(orientation, true);
        key("\"output\"");
        const auto outputStart = text.size();
        if (hostOutput && hostOutputLeft_) text.append(text, leftStart, leftSize);
        else value(outputValue());
        const auto outputSize = text.size() - outputStart;
        key("\"outputKind\""); text.append("\"native-canonical-pipe-frame\"");
        key("\"playerSpace\""); axes(playerSpace);
        key("\"processedAcceleration\""); axes(processedAcceleration);
        key("\"rawAccel\"");
        // Only reuse bytes from this record. Numeric equality would collapse -0.0 into +0.0.
        if (std::memcmp(accel.data(), rawAccel.data(), accel.size() * sizeof(double)) == 0)
            text.append(text, accelStart, accelSize);
        else axes(rawAccel);
        key("\"rightStick\"");
        if (hostOutput && !hostOutputLeft_) text.append(text, outputStart, outputSize);
        else value(rightStickValue());
        key("\"schemaVersion\""); value(json(1));
        key("\"sensorPresent\""); value(json(sensorPresent));
        key("\"sequence\""); value(json(static_cast<unsigned long long>(sequence)));
        key("\"targetStick\""); value(json(targetStick));
        key("\"timestampUtc\""); value(json(timestampUtc));
        key("\"worldSpace\""); axes(worldSpace);
        text.append("},\"event\":\"gyro.telemetry\"}");
        return text;
    }
};
}
