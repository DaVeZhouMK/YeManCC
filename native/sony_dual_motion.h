#pragma once
// Compiled beside sony_dual_virtual.h. The Host transaction owner serializes
// the clock and counters; raw capture owns only the immutable sample.
namespace ymcc::sonydual::motion {
inline constexpr const char* proof="sony-dual-same-report-v1";
inline bool requested() {
    return g_realStickTest.steamControlled && g_realStickTest.targetGyroEnabled &&
        g_realStickTest.motionEnabled && (!g_wakeHoldPhysicalUnhide || sgShouldKeepInputDuringStandby());
}
inline bool mappingRequested() {
    return !g_realStickTest.steamControlled && g_realStickTest.enabled && g_realStickTest.virtualTargetEnabled &&
        g_realStickTest.motionEnabled && g_realStickTest.targetGyroEnabled && g_realStickTest.motionActionEnabled &&
        g_realStickTest.motionTriggerResolved && (!g_wakeHoldPhysicalUnhide || sgShouldKeepInputDuringStandby());
}
inline bool needsFullReport() {return requested() || mappingRequested();}
struct Clock {
    uint64_t epoch{},revision{};
    uint32_t stamp{};
    bool advance(uint64_t owner,uint64_t source,uint32_t next) {
        const bool sameOwner=epoch==owner && revision==source;
        const auto delta=static_cast<uint32_t>(next-stamp);
        // A new owner establishes a baseline, not motion.
        // Ignore regressing packets without moving the baseline backwards.
        if(sameOwner && (!delta || delta>=0x80000000u))return false;
        epoch=owner;revision=source;stamp=next;
        return sameOwner;
    }
};
struct Session {
    Clock clock;
    uint64_t selected{},shortReports{},unproven{},submitted{},accepted{};
    uint64_t stickRequested{},stickShortReports{},stickAccepted{};
};
inline Session session;
inline void retire() noexcept {
    const auto old=std::exchange(session,Session{});
    if(!old.selected && !old.stickRequested && !old.stickAccepted)return;
    try {appendNativeLifecycleLog("sony-dual-virtual",{{"phase","motion-summary"},
        {"epoch",host.load()},{"requestedFrames",old.selected},{"shortReports",old.shortReports},
        {"unprovenSamples",old.unproven},{"composedFrames",old.submitted},
        {"hostAccepted",old.accepted},{"stickRequested",old.stickRequested},
        {"stickShortReports",old.stickShortReports},{"stickAccepted",old.stickAccepted},{"gameConsumedProven",false}});}catch(...) {}
}
inline bool bound(const InputFrameSubmission& f,uint64_t now) {
    return f.sample.sonyRevision && f.sample.live && f.sample.routeKnown && !f.sample.msi &&
        !f.sample.neptuneRevision && !f.ticket.neutral && !f.sourceNeutralized && !f.rejected &&
        f.physicalSourceAdmitted && f.ticket.host && f.ticket.host==host &&
        f.ticket.host==g_inputHostEpochMirror && f.ticket.power==currentPowerGeneration() &&
        f.ticket.intent==g_inputHostVirtualIntentRevision && visibilityVerified && g_inputReady &&
        !g_inputHostPowerAdmissionRevoked && !g_inputHostVirtualIntentWriters && !g_externalPriorityVirtualSuspended &&
        !g_exitRequested && !g_inputCaptureStop && g_inputHostRequestedPersonaMatchesBound &&
        virtualCurrent(f.sample.sonyRevision,f.sample.window.readStartedTick,now);
}
inline bool sameRead(const InputFrameSubmission& f,const InputCaptureGamepadSnapshot* src) {
    const auto& w=f.sample.window;
    return w.readContextStable && w.readPowerGeneration==f.ticket.power &&
        src && src->inputSource=="sony-dual-hid" && src->live && src->readContextStable &&
        !src->connectedMask && src->primarySlot==4 && !src->neptuneRevision && !src->physicalReaderPid &&
        src->sonyRevision==f.sample.sonyRevision && src->readPowerGeneration==f.ticket.power &&
        src->readAttemptSequence && src->readAttemptSequence==w.readAttemptSequence &&
        src->readStartedTick==w.readStartedTick && src->readCompletedTick==w.readCompletedTick &&
        src->readStartedTick==src->readCompletedTick && src->readTopologyGeneration==w.readTopologyGeneration &&
        src->readIdentityGeneration==f.sample.identity;
}
template<class Content>
inline bool compose(Session& state,const InputFrameSubmission& f,const InputCaptureGamepadSnapshot* src,
                    std::string_view persona,bool transport,uint64_t now,Content& out) {
    // Never forward handheld IMU as a Sony sensor. The local mapped stick
    // is separate and its existing motion-source and trigger gates stay intact.
    out.imuAdmitted=false;
    out.gyroX=out.gyroY=out.gyroZ=out.accelX=out.accelY=out.accelZ=0;
    out.qw=1;out.qx=out.qy=out.qz=0;
    const bool steam=requested();
    if(!transport || persona!="dualsense-edge" || (!steam && !mappingRequested()) ||
       !bound(f,now) || !sameRead(f,src)) {
        state.clock={};return false;
    }
    if(!steam) {
        // Include unsuccessful local requests in the single retirement summary.
        // Neither a short report nor a trigger-off frame is a Host success.
        ++state.stickRequested;
        if(!src->sonySurface.full)++state.stickShortReports;
        state.clock={};return false;
    }
    ++state.selected;
    if(!src->sonySurface.full){state.clock={};++state.shortReports;return false;}
    const auto& m=src->sonySurface.motion;
    if(!m.present()){state.clock={};++state.unproven;return false;}
    if(!state.clock.advance(f.ticket.host,src->sonyRevision,m.clock)) {
        ++state.unproven;return false;
    }
    // Inverse of InputHost.WriteSonyImuLe16: identical signed raw counts
    // after Host quantization. Not a factory calibration or orientation estimate.
    out.gyroX=m.gyro[0]/16.0;out.gyroY=m.gyro[1]/16.0;out.gyroZ=m.gyro[2]/16.0;
    out.accelX=m.accel[0]/8192.0;out.accelY=m.accel[1]/8192.0;out.accelZ=m.accel[2]/8192.0;
    out.imuAdmitted=true;++state.submitted;
    return true;
}
}
