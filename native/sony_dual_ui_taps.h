#pragma once
// Included inside ymcc::sonydual. Only a complete, short, unmodified UI tap
// between two neutral visits can be missed by latest-state sampling. Keep
// one such edge, never a queue of controller reports or a second BUS input.
namespace taps {
inline uint64_t visit{},candidates{}; // UI thread only; candidates are not delivery receipts
struct Visit {
    uint64_t window{},presentation{},rules{};
    bool operator==(const Visit&) const = default;
};
inline bool plain(const XINPUT_GAMEPAD& pad,const Surface& surface) {
    // A digital L2/R2 press makes this a chord even before analog
    // navigation engages. This veto only affects reconstructed taps.
    return surface.controlsReleased() &&
        pad.bLeftTrigger<XINPUT_GAMEPAD_TRIGGER_THRESHOLD && pad.bRightTrigger<XINPUT_GAMEPAD_TRIGGER_THRESHOLD &&
        std::abs(int(pad.sThumbLX))<XINPUT_GAMEPAD_LEFT_THUMB_DEADZONE &&
        std::abs(int(pad.sThumbLY))<XINPUT_GAMEPAD_LEFT_THUMB_DEADZONE &&
        std::abs(int(pad.sThumbRX))<XINPUT_GAMEPAD_RIGHT_THUMB_DEADZONE &&
        std::abs(int(pad.sThumbRY))<XINPUT_GAMEPAD_RIGHT_THUMB_DEADZONE;
}
struct Latch {
    Visit ui{};
    uint64_t pass{},revision{},rawGeneration{},power{},policy{},intent{},epoch{},suspend{},readOnly{},floor{},down{};
    sleeppower::SharedPowerV1 publication{};
    unsigned topology{},identity{};
    HANDLE device{};
    WORD button{};
    bool direct{},up{};
    bool current(const Frame& f) const {
        return revision && f.revision==revision && device==f.device && f.direct==direct && f.readOnly==readOnly &&
            f.tick>=floor && f.generation==rawGeneration && f.power==power &&
            topology==g_xinputTopologyEpoch && identity==g_xinputSlotIdentityEpoch &&
            sleeppower::samePowerObservation(publication,f.publication) &&
            epoch==host && policy==g_externalPriorityRevision && intent==g_inputHostVirtualIntentRevision &&
            suspend==g_sharedPowerSuspendSerial && !g_inputHostVirtualIntentWriters &&
            !g_inputReleaseRequired && !g_shortcutRecordingActive && g_focusIsolationPrepared;
    }
    void observe(const Frame& f,const XINPUT_GAMEPAD& pad,const Surface& surface) {
        if(!revision)return;
        if(!current(f) || !plain(pad,surface)){revision=0;return;}
        floor=f.tick;
        constexpr WORD mask=XINPUT_GAMEPAD_DPAD_UP|XINPUT_GAMEPAD_DPAD_DOWN|XINPUT_GAMEPAD_DPAD_LEFT|
            XINPUT_GAMEPAD_DPAD_RIGHT|XINPUT_GAMEPAD_A|XINPUT_GAMEPAD_B|XINPUT_GAMEPAD_Y;
        const auto w=pad.wButtons;
        if(!w){if(button)up=true;return;}
        if(up || (w&~mask) || (w&(w-1)) || (button && button!=w)){revision=0;return;}
        if(!button){down=f.tick;button=w;}
    }
};
inline Latch pending; // gate; no HWND query or UI dispatch on the reader
inline void raw(const Frame& f,const BYTE* data,unsigned count,unsigned size) {
    if(!pending.revision)return;
    if(count>8){pending.revision=0;return;}
    // Only the last valid report ever becomes the physical state. Earlier
    // reports use the same PID/layout/CRC decoder and can only prove a tap.
    for(unsigned i=0;i+1<count && pending.revision;++i) {
        XINPUT_GAMEPAD pad{};
        Surface surface{};
        if(!decode(f.pid,f.link,data+i*size,size,pad,&surface)){pending.revision=0;return;}
        pending.observe(f,pad,surface);
    }
    pending.observe(f,f.pad,f.surface);
}
inline WORD take(uint64_t revision,uint64_t tick,Visit ui,uint64_t now) {
    std::lock_guard lock(gate);
    const auto old=std::exchange(pending,Latch{});
    if(!revision || !ui.window || !g_focusIsolationPrepared || g_shortcutRecordingActive ||
       g_inputReleaseRequired || g_inputHostVirtualIntentWriters || g_inputHostPowerAdmissionRevoked ||
       !g_inputReady || g_exitRequested || g_sleepPowerDispatch.pendingSuspend() ||
       last.revision!=revision || last.tick!=tick || tick>now || now-tick>50 ||
       !fresh(last,now,g_hidResolveCacheGeneration.load(),currentPowerGeneration()) ||
       last.pad.wButtons || last.readOnlyModified || !plain(last.pad,last.surface))return 0;
    pending.publication=last.publication;
    pending.topology=g_xinputTopologyEpoch.load();pending.identity=g_xinputSlotIdentityEpoch.load();
    pending.ui=ui;pending.pass=visit;pending.revision=revision;pending.floor=tick;
    pending.rawGeneration=last.generation;pending.power=last.power;
    pending.policy=g_externalPriorityRevision.load();pending.intent=g_inputHostVirtualIntentRevision.load();
    pending.epoch=host.load();pending.suspend=g_sharedPowerSuspendSerial.load();
    pending.readOnly=last.readOnly;pending.device=last.device;pending.direct=last.direct;
    if(!old.button || !old.up || !(old.ui==ui) || old.pass+1!=visit || !old.down || old.down>tick ||
       now-old.down>50 || !old.current(last))return 0;
    ++candidates;
    return old.button;
}
}
