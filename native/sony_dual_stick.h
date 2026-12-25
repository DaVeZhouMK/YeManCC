#pragma once
// Only the existing BUS owns this processor. Never borrow the chassis or
// another controller's calibration/orientation. No HID or Host I/O here.
namespace ymcc::sonydual::stick {
namespace gm=ymcc::controller_motion;
inline constexpr const char* proof="sony-dual-stick-same-report-v1";
struct Processor {
    gm::Session session;
    gm::Key key;
    uint64_t target{},intent{},tick{},attempt{};
    unsigned topology{},identity{};
    uint32_t clock{};
    double at{};
    bool player{},world{},failed{},mapped{};
    gm::MotionVector3 calibrated{};
};
inline std::unique_ptr<Processor> active;
inline void clearVelocity() {
    g_realStickTest.velocityAccumulatedX=0;
    g_realStickTest.velocityAccumulatedY=0;
}
inline void retire() {
    if(active){active.reset();clearVelocity();}
}
inline bool current(const InputFrameSubmission& f,const InputCaptureGamepadSnapshot* src,uint64_t now) {
    return motion::mappingRequested() && motion::bound(f,now) && motion::sameRead(f,src) &&
        src->readTopologyGeneration==g_xinputTopologyEpoch &&
        src->readIdentityGeneration==g_xinputSlotIdentityEpoch &&
        src->sonySurface.full && src->sonySurface.motion.present();
}
inline bool owns(const Processor& p,const InputFrameSubmission& f) {
    return p.target==f.ticket.host && p.key.power==f.ticket.power && p.intent==f.ticket.intent &&
        p.key.rawGeneration==g_hidResolveCacheGeneration && p.key.captureEpoch==f.sample.sonyRevision &&
        p.topology==f.sample.window.readTopologyGeneration && p.identity==f.sample.identity;
}
inline bool consumed(const InputFrameSubmission& f,const InputCaptureGamepadSnapshot* src,uint64_t now) {
    return active && active->mapped && owns(*active,f) && current(f,src,now) &&
        active->attempt==src->readAttemptSequence && active->tick==src->readStartedTick &&
        active->clock==src->sonySurface.motion.clock;
}
// Same per-frame trigger verdict and existing YMCC stick math. The caller
// never passes a Windows or handheld motion sample into this lane.
inline MotionContribution map(const InputFrameSubmission& f,const InputCaptureGamepadSnapshot* src,
        bool triggered,double seconds,uint64_t now,const gm::Ops& ops,const gm::ReadOps& reads) {
    if(!current(f,src,now) || !std::isfinite(seconds) || !ops.complete() || !reads.complete()) {
        retire();return {};
    }
    const auto& m=src->sonySurface.motion;
    const bool player=g_realStickTest.motionInput=="player-space";
    const bool world=g_realStickTest.motionInput=="world-space";
    if((player && !reads.getPlayer) || (world && !reads.getWorld)){retire();return {};}
    if(active && active->failed && owns(*active,f) && active->player==player && active->world==world)return {};
    if(!active || !owns(*active,f) || active->player!=player || active->world!=world ||
       src->readStartedTick<active->tick || src->readStartedTick-active->tick>50 ||
       seconds<=active->at || seconds-active->at>0.05) {
        // Baseline first. The fixed local key has no persistence and never
        // grants device identity: the verified raw incarnation owns it.
        clearVelocity();
        active=std::make_unique<Processor>();
        auto& p=*active;
        p.key={"sony-dual-hid",f.ticket.power,g_hidResolveCacheGeneration.load(),src->sonyRevision,0};
        p.target=f.ticket.host;p.intent=f.ticket.intent;p.topology=src->readTopologyGeneration;
        p.identity=src->readIdentityGeneration;p.player=player;p.world=world;
        p.at=seconds;p.tick=src->readStartedTick;p.clock=m.clock;p.attempt=src->readAttemptSequence;
        p.failed=!p.session.select(p.key,ops,reads,gm::Calibration{},seconds);
        return {};
    }
    auto& p=*active;
    p.mapped=false;
    const auto delta=static_cast<uint32_t>(m.clock-p.clock);
    if(p.failed || !delta || delta>=0x80000000u || src->readAttemptSequence<=p.attempt) {
        clearVelocity();return {};
    }
    p.clock=m.clock;p.tick=src->readStartedTick;p.attempt=src->readAttemptSequence;p.at=seconds;
    if(!p.session.reconcileCalibrationMode(p.key,g_controllerAutoCalibrationRequested.load())) {
        retire();return {};
    }
    const auto result=p.session.process(p.key,
        {m.gyro[0]/16.f,m.gyro[1]/16.f,m.gyro[2]/16.f,m.accel[0]/8192.f,m.accel[1]/8192.f,m.accel[2]/8192.f},
        seconds,{player,world});
    const auto finite=[](const auto& v){return std::isfinite(v.x) && std::isfinite(v.y);};
    if(!result || !finite(result->calibrated) || !std::isfinite(result->calibrated.z) ||
       !finite(result->gravity) || !std::isfinite(result->gravity.z) ||
       (player && (!result->player || !finite(*result->player))) ||
       (world && (!result->world || !finite(*result->world))) ||
       !current(f,src,GetTickCount64()) || !owns(p,f)) {
        retire();return {};
    }
    const auto& g=result->gravity;
    const float scale=static_cast<float>(g_realStickTest.accelerometerMultiplier);
    const bool yaw=inputCaptureHcSteeringAxisResolvesYaw(true,g.y*scale,g.z*scale);
    MotionSensorFrame sensor{};
    p.calibrated=result->calibrated;
    sensor.calibratedGyroX=p.calibrated.x;sensor.calibratedGyroY=p.calibrated.y;sensor.calibratedGyroZ=p.calibrated.z;
    sensor.defaultAccelX=g.x*scale;
    sensor.defaultAccelY=(yaw?-g.z:g.y)*scale;sensor.defaultAccelZ=(yaw?-g.y:g.z)*scale;
    if(player){sensor.playerSpaceX=result->player->x;sensor.playerSpaceY=result->player->y;}
    if(world){sensor.worldSpaceX=result->world->x;sensor.worldSpaceY=result->world->y;}
    const auto value=inputCaptureProcessMotionContribution(sensor,result->deltaSeconds,true,triggered,true,src->pad,yaw);
    p.mapped=value.mapped;
    return value;
}
inline MotionContribution fromBus(const InputCaptureGamepadSnapshot* src,bool live,bool paused,bool triggered,
                                  uint64_t intent,double seconds) {
    if(!live || paused || !src || !src->sonyRevision || !motion::mappingRequested()) {
        retire();return {};
    }
    InputFrameSubmission input;
    input.ticket={host.load(),src->readPowerGeneration,intent,false};
    input.sample=inputHostFrameSubmissionSample(src);
    input.physicalSourceAdmitted=true;
    return map(input,src,triggered,seconds,GetTickCount64(),
        {g_controllerGmCreate,g_controllerGmDelete,g_gmSetMode,g_gmSetOffset,g_gmProcess},
        {g_gmGetCal,g_gmGetGravity,g_gmPlayer,g_gmWorld});
}
}
