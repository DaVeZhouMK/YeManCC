static void unifiedControllerInputCases() {
    namespace library=ymcc::capabilities::controller;
    run("unified/null-source",[]{
        const auto nowSample=inputHostFrameSubmissionSample(nullptr);
        require(!nowSample.live&&!nowSample.routeKnown&&!nowSample.msi,"null source remains unavailable");
    });
    const std::vector<std::string> sources={"xinput","xinput-any-connected","msi-dinput","none","unknown","rog-hid","sdl","XInput","msi-dinput ","xinput-any-connected-other","","virtual-xinput","hc.device.ClawA1M",std::string("xinput\0other",12)};
    for(const auto& source:sources)for(const unsigned mask:{0u,1u,15u})for(const bool live:{false,true}) {
        run("unified/exact-parity/"+source+"/"+std::to_string(mask)+(live?"/live":"/absent"),[&]{
            sample.inputSource=source;sample.connectedMask=mask;sample.live=live;
            const auto before=inputHostFrameSubmissionSampleBeforeUnified(&sample),current=inputHostFrameSubmissionSample(&sample);
            require(before.live==current.live&&before.routeKnown==current.routeKnown&&before.msi==current.msi,"actual adapter retains old live/provider semantics");
            require(before.identity==current.identity&&before.msiRevision==current.msiRevision&&before.msiMode==current.msiMode,"original source identity and MSI mode/revision copied unchanged");
            require(before.window.readAttemptSequence==current.window.readAttemptSequence&&before.window.readStartedTick==current.window.readStartedTick&&before.window.readCompletedTick==current.window.readCompletedTick&&before.window.readPowerGeneration==current.window.readPowerGeneration&&before.window.readTopologyGeneration==current.window.readTopologyGeneration&&before.window.readContextStable==current.window.readContextStable,"entire read-window proof copied unchanged");
            const auto binding=library::bindStandardInput(source,mask);
            require(current.routeKnown==binding.known(),"actual final-frame sample consumes total-library binding");
            const bool xinput=(source=="xinput"||source=="xinput-any-connected")&&mask!=0;
            const bool msi=source=="msi-dinput";
            const std::string_view expected=xinput?"controller.input.xinput.standard":msi?"controller.input.msi-dinput.standard":"";
            require(binding.capabilityId()==expected,"independent exact source-to-total capability assignment");
            require(current.msi==msi,"MSI source never loses its generation/mode fence discriminator");
            if(binding.provider)require(!binding.provider->requiresConnectedMask||mask!=0,"required XInput connected mask is present");
        });
    }
    run("unified/copied-registration-rejected",[]{
        auto copied=library::inputProviders[0];const library::InputBinding invalid{&copied};
        require(!invalid.known()&&invalid.kind()==library::InputKind::None&&invalid.capabilityId().empty(),"matching descriptor copy is not a registered provider");
    });
    run("unified/no-source-cleanup-still-allowed",[]{
        const auto r=submit(nullptr,true,true);
        require(r.accepted&&r.neutral&&pipeWrites==1,"total source binding cannot prevent actual same-target full-neutral return");
    });
    for (const std::string target : {"elite","dualsense-edge"}) {
        run("unified/neptune-standard/"+target,[&]{
            g_inputHostBoundPersona=target;
            g_realStickTest.virtualTargetPersona=target;
            sample.inputSource="neptune-hid";
            sample.specialXbox=false;
            sample.connectedMask=0;
            require(!inputCaptureBindStandardInput(&sample).known(),"a label alone is not a physical Deck read");
            sample.neptuneRevision=17;
            ymcc::neptune_source::publishedRevision=17;
            sample.connectedMask=1;
            require(!inputCaptureBindStandardInput(&sample).known(),"no XInput slot splicing");
            sample.connectedMask=0;
            require(inputCaptureBindStandardInput(&sample).kind()==library::InputKind::Neptune,"Neptune is a separate source");
            sample.pad.wButtons=XINPUT_GAMEPAD_A;
            const auto held=submit(&sample,false,true,{},true);
            require(held.accepted&&!held.neutral&&pipeWrites==1&&wire["buttons"]==XINPUT_GAMEPAD_A,"physical Deck A reaches requested target");
            sample.pad={};++sample.readAttemptSequence;
            const auto release=submit(&sample,false,true,{},true);
            require(release.accepted&&pipeWrites==2&&wire["buttons"]==0,"Deck release reaches same target");
            require(inputHostConfiguredPersona()==target && inputHostBoundOrCurrentPersona()==target,"Deck cannot replace target persona");
            ++sample.readAttemptSequence;
            sample.pad.wButtons=XINPUT_GAMEPAD_B;
            now=151;
            const auto expired=submit(&sample,false,true,{},true);
            require(expired.accepted&&expired.neutral&&pipeWrites==3&&wire==focusIsolationAssembleFrame(focusIsolationNeutralContent()),"stale Deck read must release every control");
            sample.readStartedTick=sample.readCompletedTick=now;
            ymcc::neptune_source::publishedRevision=18;
            const auto retired=submit(&sample,false,true,{},true);
            require(retired.accepted&&retired.neutral&&pipeWrites==4&&wire==focusIsolationAssembleFrame(focusIsolationNeutralContent()),"replacement cannot inherit held input");
            sample.neptuneRevision=18;
            ++sample.readAttemptSequence;
            const auto resumed=submit(&sample,false,true,{},true);
            require(resumed.accepted&&!resumed.neutral&&pipeWrites==5&&wire["buttons"]==XINPUT_GAMEPAD_B,"new Deck session resumes");
            ymcc::neptune_source::publishedRevision=0;
        });
    }
    run("unified/neptune-recovery",[]{
        namespace health=ymcc::input::recoveryHealth;
        ymcc::neptune_source::publishedRevision=17;
        health::Source s{1,100,100,1,1,1,true,true,1,health::Route::Neptune,17};
        require(health::fresh(s,150,1,1)&&!health::fresh(s,151,1,1),"health uses physical timestamp");
        auto next=s;next.started=next.completed=110;++next.sequence;
        require(health::nextContinuity(s,next,110)==1,"current reader retains evidence");
        ymcc::neptune_source::publishedRevision=18;
        require(!health::fresh(s,110,1,1),"old reader retired immediately");
        next.incarnation=18;
        require(health::nextContinuity(s,next,110)==2,"new reader starts independent health");
        ymcc::neptune_source::publishedRevision=0;
        require(!health::fresh(next,110,1,1),"disconnected reader cannot extend health");
    });
}
