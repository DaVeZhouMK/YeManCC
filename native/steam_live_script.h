// Generated from steam_live.js; do not edit. Adjacent literals avoid MSVC C2026.
#pragma once
namespace ymcc::steamlive {
inline constexpr const char kScript[] =
R"YMSTEAM(// Embedded in steam_live_script.h. Regenerate/check with tools/steam_live_script_embed.mjs.
(async function ymccSteamLive(request) {
  let mutated = false, stage = 'preflight', menuTarget = null, keyDelivered = false, settledNativeReturn = null;
  let retireUnsentQamAlias = null;
  const token = `${Date.now()}-${Math.random()}`;
  const lightGamepadLease = request.operation === 'input.gamepadLease';
  const fail = reason => { throw Object.assign(new Error(reason), { reason }); };
  const bounded = async (promise,remainingMs) => {
    let timer;
    try { return await Promise.race([Promise.resolve(promise), new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('live-timeout'), { reason: 'live-timeout' })), remainingMs?.()??4000);
    })]); } finally { clearTimeout(timer); }
  };
  const waitFor = async test => {
    const end = performance.now() + 3000;
    while (!test()) { if (performance.now() >= end) fail('live-readback-failed'); await new Promise(r => setTimeout(r, 25)); }
  };
  if (!lightGamepadLease && window.__ymccSteamLiveBusy) return { ok: false, reason: 'live-busy', mutated: false, stage };
  if (!lightGamepadLease) window.__ymccSteamLiveBusy = token;
  try {
    // Only the independent, account/process-bound running-link read may own a
    // transient native subscription. This flag never grants a setter authority.
    if (request.nativeFocusFeedbackRead !== undefined &&
        (typeof request.nativeFocusFeedbackRead !== 'boolean' || request.operation !== 'sleep.inspect' || request.runningLinkRead !== true))
      fail('invalid-steam-native-focus-read');
    if (request.nativeAppLifetimeFeedbackRead !== undefined &&
        (typeof request.nativeAppLifetimeFeedbackRead !== 'boolean' || request.operation !== 'sleep.inspect' || request.runningLinkRead !== true))
      fail('invalid-steam-app-lifetime-read');
    if (request.nativeRecordIdentityRead !== undefined &&
        (typeof request.nativeRecordIdentityRead !== 'boolean' || !['sleep.session.inspect','sleep.inspect'].includes(request.operation)))
      fail('invalid-steam-native-record-read');
    // A private native diagnostic identity channel. The native caller strips
    // this reply before logging/export; no SteamID is persisted in JS state.
    const readNativeRecordIdentity = () => {
      const unknown=reason=>({status:'unavailable',reason});
      if(request.nativeRecordIdentityRead!==true)return null;
      try {
        if(!Number.isInteger(request.account)||request.account<=0||request.account>0xffffffff)return unknown('native-record-ui-account-unavailable');
        const ids=request.appids;
        if(!Array.isArray(ids)||ids.length!==1||!Number.isInteger(ids[0])||ids[0]<=0||ids[0]>0xffffffff)return unknown('native-record-ui-game-unavailable');
        const id=window.settingsStore?.m_CMInterface?.steamid;
        if(!id||typeof id.GetAccountID!=='function'||typeof id.ConvertTo64BitString!=='function')return unknown('native-record-ui-account-unavailable');
        if(Function.prototype.toString.call(id.ConvertTo64BitString)!=='ConvertTo64BitString(){return this.m_ulSteamID.toString()}')return unknown('native-record-ui-identity-schema-changed');
        const account=id.GetAccountID();
        if(account!==request.account)return unknown('native-record-ui-account-unavailable');
        const full=id.ConvertTo64BitString();
        if(typeof full!=='string'||!/^[1-9][0-9]{0,19}$/.test(full)||(BigInt(full)>0xffffffffffffffffn||(BigInt(full)&0xffffffffn)!==BigInt(account)))return unknown('native-record-ui-account-unavailable');
        const map=window.appStore?.m_mapApps;
        if(!map||typeof map.get!=='function')return unknown('native-record-ui-game-unavailable');
        const unsigned=map.get(ids[0]),signed=map.get(ids[0]|0);
        if(unsigned&&signed&&unsigned!==signed)return unknown('native-record-ui-game-unavailable');
        const overview=unsigned||signed,appid=overview?.appid,gameid=overview?.gameid,type=overview?.app_type;
        if(typeof appid!=='number'||!Number.isInteger(appid)||appid< -0x80000000||appid>0xffffffff||(appid>>>0)!==ids[0]||
          typeof gameid!=='string'||!/^[1-9][0-9]{0,19}$/.test(gameid)||!Number.isInteger(type)||type<0||type>0xffffffff)return unknown('native-record-ui-game-unavailable');
        const raw=BigInt(gameid),shortcut=(type&0x40000000)!==0;
        if(raw>0xffffffffffffffffn||!((!shortcut&&raw===BigInt(ids[0])&&raw<=0xffffffn)||(shortcut&&raw>>32n===BigInt(ids[0])&&(raw&0xffffffffn)===0x02000000n)))return unknown('native-record-ui-game-unavailable');
        if(window.settingsStore?.m_CMInterface?.steamid!==id||id.GetAccountID()!==account||id.ConvertTo64BitString()!==full||overview.gameid!==gameid)return unknown('native-record-ui-identity-raced');
        return {status:'observed',identity:id,overview,steamid64:full,gameid64:gameid,appid:ids[0]};
      } catch {return unknown('native-record-ui-identity-unavailable');}
    };
    const privateRecordStart=readNativeRecordIdentity();
    const privateNativeRecordReply=()=>{
      if(request.nativeRecordIdentityRead!==true)return {};
      const end=readNativeRecordIdentity();
      if(privateRecordStart?.status!=='observed'||end?.status!=='observed')return {_ymccPrivateNativeRecord:{status:'unavailable',reason:privateRecordStart?.reason||end?.reason||'native-record-ui-identity-unavailable'}};
      if(privateRecordStart.identity!==end.identity||privateRecordStart.overview!==end.overview||privateRecordStart.steamid64!==end.steamid64||privateRecordStart.gameid64!==end.gameid64||privateRecordStart.appid!==end.appid)
        return {_ymccPrivateNativeRecord:{status:'unavailable',reason:'native-record-ui-identity-raced'}};
      return {_ymccPrivateNativeRecord:{status:'observed',source:'steam-ui-exact-native-record-identity',steamid64:end.steamid64,gameid64:end.gameid64,appid:end.appid}};
    };
    // Decky 4 writes its marker BEFORE importing the module. A suspend can
    // interrupt that import, leaving no Loader object for empty-plugin proof.
    // Only the existing final-cleanup path can use this independent witness.
    const interruptedDeckyBuild = () => {
      try {
        if (window.deckyHasLoaded !== true || window.DeckyPluginLoader != null ||
            window.DeckyBackend != null || window.__TABS_HOOK_INSTANCE != null ||
            window.__YMCC_DECKY_FRONTEND__ != null || window !== window.top ||
            location.origin !== 'https://steamloopback.host') return;
        const bridge=window.__YMCC_DECKY_MIRROR__, boot=window.__YMCC_DECKY_FRONTEND_BOOT__;
        if (bridge?.recoverFrontend !== true || bridge.loaderVersion !== 'v4.0.0' || bridge.revoked === true ||
            !/^[a-f0-9]{32}$/.test(bridge.runId) || !/^[a-f0-9]{64}$/.test(bridge.frontendBuildId) ||
            boot?.stamp !== bridge.runId+':'+bridge.frontendBuildId || boot.dispatched !== false ||
            !['waiting-loader','failed'].includes(boot.phase)) return;
        const key='http://localhost:1337/frontend/index.js?v=v4.0.0';
        const entries=performance.getEntriesByName(key,'resource');
        if (entries.length !== 1) return;
        const entry=entries[0], status=entry.responseStatus;
        if (entry.initiatorType === 'script' && entry.name === key &&
            (status === 0 || (Number.isInteger(status) && status >= 400 && status < 600)) &&
            entry.responseEnd > 0 && performance.now()-entry.responseEnd >= 5000)
          return bridge.frontendBuildId;
      } catch {} // No resource history is never evidence of a failed import.
    };
    const checkAccount = () => {
      // Explicit menu keys act on Steam's current UI context, not account data.
      // This fixed operation list grants no settings, game or input-lease access.
      if (['menu.button', 'menu.toggle', 'menu.inspect', 'menu.qam.prepare',
           'menu.qam.observe', 'menu.qam.retry', 'menu.qam.dispose'].includes(request.operation)) return;
      const id = window.settingsStore?.m_CMInterface?.steamid;
      if (!id || typeof id.GetAccountID !== 'function') fail('live-api-unavailable');
      const activeAccount = id.GetAccountID();
      if (!)YMSTEAM"
R"YMSTEAM(Number.isInteger(activeAccount) || activeAccount <= 0) fail('steam-session-starting');
      if (!Number.isInteger(request.account) || activeAccount !== request.account) fail('steam-account-changed');
    };
    // Approved bounded repair: a retained document with a dead old backend must
    // not trap the product behind the no-repeat launch gate. Only an explicit repair
    // click can rebuild UI; automatic callers fail closed before any side effect.
    if (request.operation === 'decky.repairConnection' || request.operation === 'decky.recoverConnection' || request.operation === 'decky.cleanupConnection') {
      stage = 'decky-manual-repair';
      const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
      const automatic = request.operation === 'decky.recoverConnection';
      const cleanup = request.operation === 'decky.cleanupConnection';
      // RestartJSContext recreates the Big Picture window and may steal foreground.
      // Fail before any mode read, timer, marker or UI mutation, including stale native callers.
      if (automatic) fail('steam-ui-refresh-requires-user');
      const emptyBridgePin = Object.prototype.hasOwnProperty.call(request, 'expectedEmptyBridgeBuild');
      const interrupted = Object.prototype.hasOwnProperty.call(request, 'interruptedDeckyImport');
      if (Object.keys(request).length !== (cleanup ? 7 : 5) + (emptyBridgePin || interrupted ? 1 : 0) ||
          (interrupted && (!cleanup || emptyBridgePin || request.interruptedDeckyImport !== true ||
            request.loaderVersion !== 'v4.0.0' || request.expectedFrontendBuild !== null)) ||
          (emptyBridgePin && (request.expectedFrontendBuild !== null || !hex(request.expectedEmptyBridgeBuild))) || (cleanup ? request.cleanupAuthorized !== true : automatic ? request.automatic !== true : request.userInitiated !== true) ||
          !(hex(request.expectedFrontendBuild) || request.expectedFrontendBuild === null) || !hex(request.installedFrontendBuild) ||
          !/^v[0-9]+\.[0-9]+\.[0-9]+$/.test(request.loaderVersion || '')) fail('invalid-decky-repair-request');
      const loader = window.DeckyPluginLoader, frontend = window.__YMCC_DECKY_FRONTEND__;
      // Null is an explicit absence contract, never a fabricated module hash.
      const missing = request.expectedFrontendBuild === null;
      const ownEmpty = () => frontend == null && Array.isArray(loader?.plugins) && loader.plugins.length === 0 &&
        window.__YMCC_DECKY_MIRROR__?.frontendBuildId === (emptyBridgePin ? request.expectedEmptyBridgeBuild : request.installedFrontendBuild) &&
        /^[a-f0-9]{32}$/.test(window.__YMCC_DECKY_MIRROR__?.runId || '') &&
        /^[a-f0-9]{64}$/.test(window.__YMCC_DECKY_MIRROR__?.token || '') &&
        new RegExp('^ws://127[.]0[.]0[.]1:[1-9][0-9]{0,4}/mirror$').test(window.__YMCC_DECKY_MIRROR__?.endpoint || '');
      const cleanupCurrent = () => !cleanup || (typeof request.expectedModeEpoch === 'string' &&
        request.expectedModeEpoch.length <= 96 && Number.isInteger(request.expectedAccount) &&
        request.expectedAccount > 0 && request.expectedAccount <= 0xffffffff &&
        window.__YMCC_DECKY_ACCOUNT_WATCH__?.read?.(request.expectedAccount) === true &&
        window.__ymccSteamUiModeWatch?.mode === 'bigpicture' &&
        (window.__ymccSteamUiModeWatch.lastRaw === 4 || window.__ymccSteamUiModeWatch.lastRaw === 1) &&
        window.__ymccSteamUiModeWatch.id + ':' + window.__ymccSteamUiModeWatch.entries === request.expectedModeEpoch);
      const hasRegisteredFrontend = () => {
        const rows = loader?.plugins;
        // Validate sparse slots too, before a matching row can short-circuit the search.
        return Array.isArray(rows) && rows.findIndex(row => row == null) === -1 &&
          rows.some(row => row.name === 'ymcc-sidebar');
      };
      const initialBridge = interrupted ? window.__YMCC_DECKY_MIRROR__ : null;
      const initialBoot = interrupted ? window.__YMCC_DECKY_FRONTEND_BOOT__ : null;
      const current = () => cleanupCurrent() && window === window.top && location.origin === 'https://steamloopback.host' &&
        window.DeckyPluginLoader === loader && window.__YMCC_DECKY_FRONTEND__ === frontend &&
        (interrupted ? initialBridge === window.__YMCC_DECKY_MIRROR__ && initialBoot === window.__YMCC_DECKY_FRONTEND_BOOT__ &&
          interruptedDeckyBuild() === request.installedFrontendBuild :
          (missing ? ownEmpty() : frontend?.active === true && frontend.buildId === request.expectedFrontendBuild && hasRegisteredFrontend()) &&
          loader.deckyState?.publicState?.()?.versionInfo?.current === request.loaderVersion);
      if (!current() || typeof SteamClient?.UI?.GetUIMode !== 'function' ||
          typeof SteamClient?.Browser?.RestartJSContext !== 'function') fail('decky-repair-context-changed');
      const mode = await bounded(SteamClient.UI.GetUIMode());
      if ((mode !== 1 && mode !== 4) || !current()) fail('decky-repair-context-changed');
      if (window.__ymccDeckyManualRepair) fail('decky-repair-already-requested');
      // Steam's existing export log can now distinguish a queued repair from
      // the actual restart call. Fixed facts only; observation never gates it.
      const traceRepair = phase => {
        try { console.info('[YMCC:DeckyRepair]', JSON.stringify({schema:1,origin:cleanup?'final-cleanup':'manual',phase})); } catch {}
      };
      const repairReservation = {}; let restartEntered = false;
      window.__ymccDeckyManualRepair = repairReservation;
      // A scheduled/uncertain dispatch is not a successful handshake. The native
      // owner and actual snapshot remain the only completion evidence.
      setTimeout(() => {
        if (restartEntered || window.__ymccDeckyManualRepair !== repairReservation) return;
        let stillCurrent = false;
        try { stillCurrent = current(); } catch {} // The restart API has not been entered.
        if (!stillCurrent) {
          traceRepair('cancelled-before-call');
          // A positively cancelled callback may release ONLY its own JS gate,
          // so a fresh explicit repair can proceed. This never refunds native
          // cleanup history or grants ordinary automatic UI-refresh authority.
          if (window.__ymccDeckyManualRepair === repairReservation) delete window.__ymccDeckyManualRepair;
          return;
        }
        // Keep the gate spent even when the call throws: a restart may already
        // have reached Steam. A late/duplicate callback cannot invoke it twice.
        restartEntered = true;
        traceRepair('restart-call-entered');
        SteamClient.Browser.RestartJSContext();
      }, 0);
      traceRepair('scheduled');
      mutated = true;
      return { ok: true, requestDispatched: true, mutated: true, stage, phase: 'requested' };
    }
    // UI mode is process-wide, available before account login. Do not couple it
    // to CSSLoader, controller settings or whichever window currently has focus.
    if (request.operation === 'ui.mode.get') {
      stage = 'ui-mode-read';
      if (typeof globalThis.SteamClient?.UI?.GetUIMode !== 'function') fail('live-api-unavailable');
      // An O(1) mode callback remembers quick leave/re-enter transitions between
      // native window-event reads. No timers, DOM changes or CSS/Steam launches.
      const classify = value => value === 4 || value === 1 ? 'bigpicture' : value === 7 || value === 0 ? 'desktop' : 'unknown';
      let watch = window.__ymccSteamUiModeWatch;
      if (!watch) {
        watch = { version: 1, id: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2), entries: 0, mode: 'unknown', revision: 0, lastRaw: null, active: false };
        window.__ymccSteamUiModeWatch = watch;
        watch.observe = value => { const next = classify(value);
          // A newer numeric mode supersedes a pending read even when unrecognized.
          // Keep the last known mode for counting actual Big Picture transitions.
          if (next === 'unknown') {
            if (Number.isSafeInteger(value)) { watch.mode = next; watch.lastRaw = value; watch.revision++; }
            return;
          }
        )YMSTEAM"
R"YMSTEAM(  if (next === 'bigpicture' && watch.lastKnownMode !== next) watch.entries++;
          watch.lastKnownMode = next;
          watch.mode = next; watch.lastRaw = value; watch.revision++;
        };
        try {
          if (typeof SteamClient.UI.RegisterForUIModeChanged === 'function') {
            watch.subscription = SteamClient.UI.RegisterForUIModeChanged(watch.observe); watch.active = true;
          }
        } catch {} // Older Steam retains the verified current-mode fallback.
      }
      const beforeRead = watch.revision;
      let raw = await bounded(SteamClient.UI.GetUIMode());
      if (watch.revision === beforeRead) {
        watch.observe(raw);
        // Retained v1 callbacks ignore unknown numeric modes. Preserve their
        // transition counter but revoke the stale raw confirmation on readback.
        if (watch.revision === beforeRead && Number.isSafeInteger(raw) && classify(raw) === 'unknown')
          watch.lastRaw = raw;
      }
      else raw = watch.lastRaw; // A real event during the async read wins over its older reply.
      // Valve's current EUIMode: VGUI=0, Tenfoot=1, Gamepad=4, Desktop=7.
      const mode = raw === 4 || raw === 1 ? 'bigpicture' : raw === 7 || raw === 0 ? 'desktop' : 'unknown';
      // Narrow update residue only: no credentials, endpoint, settings or new subscription.
      // A prior active YMCC module differing from the installed module proves an update
      // remains unconsumed in this existing Steam context. An arbitrary Steam page does not.
      let deckyFrontendLoaded;
      try {
        if (window === window.top && location.origin === 'https://steamloopback.host')
          deckyFrontendLoaded = !!window.deckyHasLoaded || !!window.DeckyPluginLoader;
      } catch {} // Unknown is never permission to risk restarting Steam's UI.
      // Share successful version reads within this snapshot only. A failed
      // proof read or a replaced Loader/state must not mask the backend check.
      let versionOwner, versionState, knownLoaderVersion;
      const readDeckyLoaderVersion = loader => {
        const state=loader?.deckyState;
        if(state&&loader===versionOwner&&state===versionState)return knownLoaderVersion;
        const version=state?.publicState?.()?.versionInfo?.current;
        if(typeof version==='string'&&version){versionOwner=loader;versionState=state;knownLoaderVersion=version;}
        return version;
      };
      let deckyUpdateResidue, deckyEmptyFrontend;
      try {
        const prior=window.__YMCC_DECKY_FRONTEND__,bridge=window.__YMCC_DECKY_MIRROR__;
        // Revoked bridge keeps only build/run provenance, never credentials.
        if(window===window.top&&location.origin==='https://steamloopback.host'&&window.DeckyPluginLoader&&prior?.active===true&&/^[a-f0-9]{64}$/.test(prior.buildId||'')&&/^[a-f0-9]{32}$/.test(bridge?.runId||'')&&((bridge?.revoked===true&&Object.keys(bridge).length===3&&bridge.frontendBuildId===prior.buildId)||(/^[a-f0-9]{64}$/.test(bridge?.token||'')&&/^ws:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/mirror$/.test(bridge?.endpoint||''))))
          deckyUpdateResidue={protocol:1,active:true,bridgePresent:true,frontendBuildId:prior.buildId};
        // An existing module cannot supply empty-document proof.
        if(prior==null&&window===window.top&&location.origin==='https://steamloopback.host'){
          const emptyLoader=window.DeckyPluginLoader;
          if(Array.isArray(emptyLoader?.plugins)&&emptyLoader.plugins.length===0&&/^[a-f0-9]{64}$/.test(bridge?.frontendBuildId||'')&&/^[a-f0-9]{32}$/.test(bridge?.runId||'')&&/^[a-f0-9]{64}$/.test(bridge?.token||'')&&new RegExp('^ws://127[.]0[.]0[.]1:[1-9][0-9]{0,4}/mirror$').test(bridge?.endpoint||'')){
            const emptyVersion=readDeckyLoaderVersion(emptyLoader);
            if(/^v[0-9]+\.[0-9]+\.[0-9]+$/.test(emptyVersion||''))
              deckyEmptyFrontend={protocol:1,frontendBuildId:bridge.frontendBuildId,loaderVersion:emptyVersion};
          }
        }
        if(deckyUpdateResidue){try{const loaded=readDeckyLoaderVersion(window.DeckyPluginLoader);if(typeof loaded==='string'&&/^v[0-9]+\.[0-9]+\.[0-9]+$/.test(loaded)&&loaded.length<=32)deckyUpdateResidue.loaderVersion=loaded;}catch{}}
      } catch {} // Recovery evidence is optional; a read failure never grants launch.
      // Reuse sleep.session.inspect's current UI identity read. Account discovery
      // stays read-only and account-independent for mode/CSS; Decky alone may
      // consume this proof when ActiveUser is zero in a logged-in offline session.
      let observedAccount;
      try {
        const id=window.settingsStore?.m_CMInterface?.steamid;
        if(typeof id?.GetAccountID==='function'){
          const account=id.GetAccountID();
          if(Number.isInteger(account)&&account>0&&account<=0xffffffff&&
             window.settingsStore?.m_CMInterface?.steamid===id&&id.GetAccountID()===account)observedAccount=account;
        }
      } catch {} // Missing/racing identity never prevents a process-wide mode read.
      // One optional native registration attempt per document, shared by all
      // rebinds. A missing/throwing hook or delayed initial callback must not
      // permanently block a valid current UI getter after offline/sleep startup.
      // Upgrade contract: read/refresh/subscribe is the stable document-owned
      // interface with readbackPolicy=2. Older complete objects can retain a
      // logout veto forever when the same account returns without a callback;
      // migrate them as notifications-only, without a second native hook set. An older object without this contract supplies
      // notifications only: its cached-account predicate must not veto live UI.
      const hadAccountWatch=Object.prototype.hasOwnProperty.call(window,'__YMCC_DECKY_ACCOUNT_WATCH__');
      let accountWatch=window.__YMCC_DECKY_ACCOUNT_WATCH__;
      if(!accountWatch||accountWatch.version!==1||accountWatch.readbackPolicy!==2||typeof accountWatch.read!=='function'||
         typeof accountWatch.refresh!=='function'||typeof accountWatch.subscribe!=='function'){
        const legacy=accountWatch;
        const listeners=new Set();let loggedOut=false,lastUiAccount=observedAccount||0;
        const read=expected=>{
          if(loggedOut||!Number.isInteger(expected)||expected<=0||expected>0xffffffff)return false;
          try {const id=window.settingsStore?.m_CMInterface?.steamid;
            return typeof id?.GetAccountID==='function'&&id.GetAccountID()===expected&&
              window.settingsStore?.m_CMInterface?.steamid===id&&id.GetAccountID()===expected;
          }catch{return false;}
        };
        const changed=()=>{for(const fn of Array.from(listeners).slice(0,4)){try{fn();}catch{}}};
        // Borrow the existing mode read to catch lost account callbacks. No
        // extra timer/read or native subscription, and no healthy-state events.
        const refresh=account=>{
          if(!Number.isInteger(account)||account<0||account>0xffffffff)return;
          // Logout revokes the old run immediately. A later actual mode read
          // may confirm the SAME current account after a missed login callback;
          // an empty UI still cannot reopen it. Healthy reads stay silent.
          const returned=loggedOut&&account>0;
          if(account===lastUiAccount&&!returned)return;
          lastUiAccount=account;if(account>0)loggedOut=false;changed();
        };
        accountWatch={version:1,readbackPolicy:2,read,refresh,subscribe(fn){listeners.add(fn);return ()=>listeners.delete(fn);}};
        Object.defineProperty(window,'__YMCC_DECKY_ACCOUNT_WATCH__',{value:accountWatch,configurable:true});
        if(hadAccountWatch){
          // One forwarding listener for the lifetime of this Steam document.
          // A broken/opaque legacy observer falls back to existing UI readback;
          // do not call its read() or guess whether native hooks were installed.
          try{legacy?.subscribe?.(changed);}catch{}
        }else{
        try{
          SteamClient.User?.RegisterForCurrentUserChanges?.(user=>{
            let next=0;
            try {const id=user?.strSteamID;
              if(typeof id===)YMSTEAM"
R"YMSTEAM('string'&&/^[1-9][0-9]{0,19}$/.test(id)){
                const full=BigInt(id);if(full<=0xffffffffffffffffn&&((full>>52n)&15n)===1n)next=Number(full&0xffffffffn);
              }
            }catch{}
            // A callback can lag the actual UI after resume/account changes.
            // It wakes validation; its cached account is not a second veto.
            if(next)loggedOut=false;changed();
          });
        }catch{} // No retries/subscription buildup; read still validates the UI.
        try{
          SteamClient.User?.RegisterForLoginStateChange?.(name=>{
            loggedOut=typeof name!=='string'||!name;
            changed();
          });
        }catch{} // Independent hooks: a failed first registration cannot skip this one.
        }
      }
      accountWatch?.refresh?.(observedAccount||0);
      const deckyAccountWatchAvailable=accountWatch?.version===1&&!!observedAccount&&accountWatch.read(observedAccount);
      // Reviewed official v3.3.1 and v4.0.0 fields. Unknown versions remain UNKNOWN;
      // installed hooks are only a structural check, never visual acceptance.
      let deckyBackendConnected,deckyBackendState,deckyHooksInstalled,deckyClientConnected,deckyClientVerified,deckyClientChecking,deckyClientState,deckyQamPanelState;
      let deckyBackendProbeGap;
      try {
        const eligible=window===window.top&&window.location.origin==='https://steamloopback.host';
        const loader=eligible?window.DeckyPluginLoader:null;
        const version=readDeckyLoaderVersion(loader);
        const reviewedLoader=version==='v3.3.1'||version==='v4.0.0';
        if(mode==='bigpicture'&&!reviewedLoader)deckyBackendProbeGap=!eligible?'document-ineligible':!loader?'loader-not-present':
          typeof version==='string'&&version?'version-unreviewed':'version-unavailable';
        if(reviewedLoader){
          const ws=window.DeckyBackend?.ws,readyState=ws?.readyState;
          if(ws&&Number.isInteger(readyState))deckyBackendConnected=readyState===1;
          // Reuse this read only: a closed official socket must not masquerade
          // as a missing YMCC peer, nor trigger an extra probe or UI restart.
          deckyBackendState=!ws?'socket-missing':readyState===0?'socket-connecting':readyState===1?'socket-open':
            readyState===2?'socket-closing':readyState===3?'socket-closed':'socket-unavailable';
          const hooks=window.__TABS_HOOK_INSTANCE,frontend=window.__YMCC_DECKY_FRONTEND__;
          const active=patch=>!!patch&&patch.hasUnpatched===false;
          // v4 moved the tab list to DeckyQAMState. Never trust stale v3 tabs on v4.
          const tabs=version==='v4.0.0'?hooks?.qamState?.publicState?.()?.tabs:hooks?.tabs;
          let homeMissing=false;
          try{homeMissing=version==='v4.0.0'&&mode==='bigpicture'&&frontend?.active===true&&frontend.homeMountMissing===true;}catch{}
          deckyHooksInstalled=!!(hooks&&hooks===window.DeckyPluginLoader.tabsHook&&active(hooks.qamBrowserViewPatch)&&
            (!hooks.qamEmbeddedPatch||active(hooks.qamEmbeddedPatch))&&frontend?.qamReady!==false&&
            !homeMissing&&Array.isArray(tabs)&&tabs.some(tab=>tab?.id===999));
          deckyClientConnected=frontend?.active===true&&frontend.connectionReady===true;
          deckyClientChecking=frontend?.active===true&&frontend.connectionChecking===true;
          // Optional native reply proof is a memory getter, not another request.
          try{const verified=frontend?.active===true&&frontend.connectionVerified;if(typeof verified==='boolean')deckyClientVerified=verified;}catch{}
          // Optional local explanation only; the original booleans remain
          // authoritative. A diagnostic getter failure cannot discard them.
          try{
            if(!frontend)deckyClientState='frontend-absent';
            else if(frontend.active!==true)deckyClientState='frontend-inactive';
            else{const state=frontend.connectionState;if(['disposed','native-run-missing','binding-run-missing','run-mismatch','socket-missing','socket-connecting','socket-closing','socket-closed','socket-unavailable','transport-unconfirmed','opening-reply-missing','connected','module-dismounted','frontend-absent','frontend-inactive','read-failed'].includes(state))deckyClientState=state;}
          }catch{deckyClientState='read-failed';}
          // Optional commit evidence. Missing/hidden and old frontends cannot
          // prove a failed mount, and this value never changes hook health.
          try{
            const state=mode==='bigpicture'&&frontend?.active===true?frontend.qamPanelState:undefined;
            if(state==='unobserved'||state==='committed'||state==='native-ready-commit')deckyQamPanelState=state;
          }catch{}
        }
      }catch{if(mode==='bigpicture'&&!deckyBackendState)deckyBackendProbeGap='probe-read-failed';}
      // Diagnostic only: unknown must not become socket-closed, and no raw
      // version, router URL, external error text or source object is returned.
      const deckyInterruptedBuild = deckyFrontendLoaded === true && deckyBackendProbeGap === 'loader-not-present' &&
        interruptedDeckyBuild();
      return { ok: true, ...(deckyInterruptedBuild?{deckyInterruptedBuild}:{}), ...(deckyBackendProbeGap?{deckyBackendProbeGap}:{}), ...(typeof deckyBackendConnected==='boolean'?{deckyBackendConnected}:{}), ...(typeof deckyBackendState==='string'?{deckyBackendState}:{}), ...(typeof deckyHooksInstalled==='boolean'?{deckyHooksInstalled}:{}), ...(typeof deckyClientConnected==='boolean'?{deckyClientConnected}:{}), ...(typeof deckyClientChecking==='boolean'?{deckyClientChecking}:{}), ...(typeof deckyClientVerified==='boolean'?{deckyClientVerified}:{}), ...(typeof deckyClientState==='string'?{deckyClientState}:{}), ...(deckyQamPanelState?{deckyQamPanelState}:{}), ...(observedAccount?{observedAccount}:{}), deckyAccountWatchAvailable, mode, rawMode: Number.isInteger(raw) ? raw : null, modeEpoch: watch.active ? watch.id + ':' + watch.entries : '', ...(deckyUpdateResidue?{deckyUpdateResidue}:{}), ...(deckyEmptyFrontend?{deckyEmptyFrontend}:{}), ...(typeof deckyFrontendLoaded === 'boolean'?{deckyFrontendLoaded}:{}), mutated: false, via: 'live' };
    }
    // Steam sleep captures bind the account only through this fixed read.
    // Native code pins the verified Steam PID/birth/root and never uses this to
    // adopt a different account after a sleep capture or to mutate settings.
    if (request.operation === 'sleep.session.inspect') {
      stage = 'sleep-session-read';
      const id = window.settingsStore?.m_CMInterface?.steamid;
      if (!id || typeof id.GetAccountID !== 'function') fail('live-api-unavailable');
      const account = id.GetAccountID();
      if (!Number.isInteger(account) || account <= 0 || account > 0xffffffff) fail('steam-session-starting');
      if (window.settingsStore?.m_CMInterface?.steamid !== id || id.GetAccountID() !== account) fail('steam-session-changed');
      // Share the existing identity read. This hint can only suppress a
      // redundant fallback, never confer ownership or approve a repair.
      let alreadyListed=false;
      if(privateRecordStart?.status==='observed')try{
        const app=privateRecordStart.overview;
        alreadyListed=app.local_per_client_data?.display_status===4&&window.SteamUIStore?.m_runningAppIDs?.includes(app.appid)===true;
      }catch{}
      return { ok:true, mutated:false, stage, observedAccount:account, source:'verified-steam-ui-account-read',
        ...(alreadyListed?{originalAlreadyListed:true}:{}),...privateNativeRecordReply() };
    }
    checkAccount();
    if (request.operation === 'input.gamepadLease') {
      stage = 'input-gamepad-lease';
      const dataField = (object, key) => {
        const descriptor = object && Object.getOwnPropertyDescriptor(object, key);
        return descriptor && 'value' in descriptor ? descriptor.value : undefined;
      };
      if (typeof request.owner !== 'string' || !/^[a-f0-9]{32}$/.test(request.owner) ||
          !Number.isSafeInteger(request.serial) || request.serial <= 0 || typeof request.enabled !== 'boolean' ||
          !Number.isSafeInteger(request.expir)YMSTEAM"
R"YMSTEAM(esAt)) fail('invalid-gamepad-lease');
      const monotonicStart = performance.now(), remaining = request.expiresAt - Date.now();
      if (!Number.isFinite(monotonicStart) || remaining <= 0 || remaining > 3000) fail('gamepad-lease-expired-or-too-long');
      const previous = dataField(window, '__ymccLightGamepadLease');
      let carried = null;
      if (previous && (typeof previous.dispose !== 'function' || typeof previous.remainingMs !== 'function' || typeof previous.receipt !== 'function'))
        fail('gamepad-lease-state-unavailable');
      if (previous) {
        const live = previous.remainingMs() > 0;
        if (previous.owner !== request.owner) {
          if (!request.enabled || live) fail('gamepad-lease-owner-mismatch');
        } else {
          if (request.serial < previous.serial) fail('gamepad-lease-stale-serial');
          if (request.serial === previous.serial) {
            if (request.enabled !== previous.requestedEnabled ||
                (request.enabled && (request.expiresAt !== previous.expiresAt || !live))) fail('gamepad-lease-stale-serial');
            const receipt = previous.receipt();
            if (request.enabled && !receipt.enabled) {
              mutated = true;
              if (!previous.dispose()) fail('gamepad-lease-cleanup-failed');
              fail('gamepad-lease-expired');
            }
            if (!live && !previous.dispose()) { mutated = true; fail('gamepad-lease-cleanup-failed'); }
            return { ok: true, mutated, stage, ...previous.receipt() };
          }
          if (live) {
            if (!(previous.priorUp instanceof Set) || !(previous.blockedDown instanceof Set)) {
              mutated = true;
              previous.dispose();
              fail('gamepad-lease-state-unavailable');
            }
            carried = { priorUp: new Set(previous.priorUp), blockedDown: new Set(previous.blockedDown) };
          }
        }
        mutated = Boolean(previous.enabled || previous.releasing || previous.handle || previous.timer !== null || previous.listening);
        if (!previous.dispose()) fail('gamepad-lease-cleanup-failed');
      }
      const document = window.document, ui = dataField(window, 'SteamUIStore');
      const manager = dataField(ui, 'm_GamepadNavigationManager');
      const callbacks = dataField(manager, 'm_rgCatchAllGamepadInput');
      const settings = window.settingsStore, cm = settings?.m_CMInterface, identity = cm?.steamid, account = request.account;
      const lease = { owner: request.owner, serial: request.serial, expiresAt: request.expiresAt,
        requestedEnabled: request.enabled, enabled: false, releasing: false, deadline: monotonicStart + remaining,
        document, pageHidden: previous?.document === document && previous.pageHidden === true,
        priorUp: carried?.priorUp || new Set(), blockedDown: carried?.blockedDown || new Set(),
        timer: null, handle: null, listening: false, wrapper: null, dispatch: null };
      let setter, originalAction, actionDescriptor, actionOwner, inputSources, gamepadType;
      const sourceBindings = [];
      const dispatchKey = (source, controller, button) => `${source}:${controller}:${button}`;
      lease.remainingMs = () => {
        try {
          if (!(lease.enabled || lease.releasing) || lease.pageHidden || window.__ymccLightGamepadLease !== lease ||
              window.closed || !document || window.document !== document || document.defaultView !== window ||
              window.settingsStore !== settings || settings.m_CMInterface !== cm || cm.steamid !== identity ||
              identity.GetAccountID() !== account || dataField(window, 'SteamUIStore') !== ui ||
              dataField(ui, 'm_GamepadNavigationManager') !== manager || manager.SetCatchAllGamepadInput !== setter ||
              dataField(manager, 'm_rgCatchAllGamepadInput') !== callbacks || !callbacks.includes(lease.callback) ||
              manager.OnButtonActionInternal !== lease.wrapper ||
              dataField(manager, 'm_rgGamepadInputSources') !== inputSources || inputSources.length !== sourceBindings.length ||
              sourceBindings.some((binding, index) => inputSources[index] !== binding.source ||
                binding.source.GetSourceType !== binding.getType || binding.getType.call(binding.source) !== binding.type ||
                dataField(binding.source, 'm_rgControllers') !== binding.controllers)) return 0;
          const now = performance.now(), wallRemaining = lease.expiresAt - Date.now();
          return Number.isFinite(now) && Number.isFinite(wallRemaining) ? Math.max(0, Math.min(lease.deadline - now, wallRemaining)) : 0;
        } catch { return 0; }
      };
      lease.receipt = () => {
        const remainingMs = lease.remainingMs();
        return { enabled: remainingMs > 0 && lease.enabled, releasing: remainingMs > 0 && lease.releasing,
          pendingReleaseCount: remainingMs > 0 ? lease.blockedDown.size : 0, serial: lease.serial, remainingMs, scope: 'steam-gamepad-navigation' };
      };
      lease.dispose = () => {
        lease.enabled = false;
        lease.releasing = false;
        let clean = true;
        if (lease.timer !== null) {
          try { clearTimeout(lease.timer); lease.timer = null; } catch { clean = false; }
        }
        if (lease.listening) {
          try { window.removeEventListener('pagehide', lease.pagehide); lease.listening = false; } catch { clean = false; }
        }
        if (lease.handle) {
          try { lease.handle.Unregister(); lease.handle = null; } catch { clean = false; }
        }
        if (Array.isArray(callbacks)) {
          try {
            let index;
            while ((index = callbacks.indexOf(lease.callback)) >= 0) callbacks.splice(index, 1);
          } catch { clean = false; }
        }
        try {
          const currentAction = manager && Object.getOwnPropertyDescriptor(manager, 'OnButtonActionInternal');
          if (lease.wrapper && currentAction && 'value' in currentAction && currentAction.value === lease.wrapper &&
              currentAction.writable === true && currentAction.configurable === true && currentAction.enumerable === actionDescriptor.enumerable) {
            if (actionOwner === manager && actionDescriptor) Object.defineProperty(manager, 'OnButtonActionInternal', actionDescriptor);
            else if (!delete manager.OnButtonActionInternal) clean = false;
          }
        } catch { clean = false; }
        return clean;
      };
      lease.callback = (button, down, repeat) => {
        if (lease.remainingMs() <= 0) { lease.dispose(); return false; }
        const dispatch = lease.dispatch;
        return Boolean(dispatch && dispatch.button === button && dispatch.down === down && dispatch.repeat === repeat && dispatch.block);
      };
      lease.pagehide = () => { lease.pageHidden = true; lease.dispose(); };
      window.__ymccLightGamepadLease = lease;
      mutated = true;
      if (request.enabled || lease.blockedDown.size > 0) {
        try {
          setter = manager?.SetCatchAllGamepadInput;
          for (let cursor = manager; cursor; cursor = Object.getPrototypeOf(cursor)) {
            const descriptor = Object.getOwnPropertyDescriptor(cursor, 'OnButtonActionInternal');
            if (descriptor) { actionDescriptor = descriptor; actionOwner = cursor; break; }
          }
          originalAction = manager?.OnButtonActionInternal;
          inputSources = dataField(manager, 'm_rgGamepadInputSources');
          if (!document || document.defaultView !== window || lease.pageHidden || window.closed ||
              typeof window.addEventListener !== 'function' || typeof window.removeEventListener !== 'function' ||
              !Array.isArray(callbacks) || typeof setter !== 'function' || typeof originalAction !== 'function' ||
              originalAction.length !== 10 || !actionDescriptor || !('value' in actionDescriptor) || actionDescriptor.writable !== true ||
              (actionOwner === manager && actionDescriptor.configurable !== true) || !Array.isArray(inputSources) || inputSources.length === 0)
            fail('gamepad-lease-api-unavailable');
          const controllersSeen = )YMSTEAM"
R"YMSTEAM(new Set();
          for (const source of inputSources) {
            const getType = source?.GetSourceType, controllers = dataField(source, 'm_rgControllers');
            if (typeof getType !== 'function') fail('gamepad-lease-source-unavailable');
            const type = getType.call(source);
            if (!Number.isSafeInteger(type) || type < 0) fail('gamepad-lease-source-unavailable');
            sourceBindings.push({ source, getType, type, controllers });
            if (controllers !== undefined) {
              let entries;
              try { entries = [...Map.prototype.entries.call(controllers)]; } catch { fail('gamepad-lease-source-unavailable'); }
              if (gamepadType !== undefined && gamepadType !== type) fail('gamepad-lease-source-unavailable');
              gamepadType = type;
              for (const [controller, record] of entries) {
                if (!Number.isSafeInteger(controller) || controller < -1 || controllersSeen.has(controller)) fail('gamepad-lease-source-unavailable');
                controllersSeen.add(controller);
                const activeButtons = dataField(record, 'activeButtons');
                if (!activeButtons || typeof activeButtons !== 'object') fail('gamepad-lease-source-unavailable');
                for (const button of Reflect.ownKeys(activeButtons)) {
                  const held = dataField(activeButtons, button), numericButton = Number(button);
                  if (typeof button !== 'string' || !/^[1-9][0-9]*$/.test(button) || !Number.isSafeInteger(numericButton) ||
                      typeof held !== 'boolean') fail('gamepad-lease-source-unavailable');
                  if (!carried && held) lease.priorUp.add(dispatchKey(type, controller, numericButton));
                }
              }
            }
          }
          if (gamepadType === undefined || sourceBindings.some(binding => binding.type === gamepadType && binding.controllers === undefined))
            fail('gamepad-lease-source-unavailable');
          lease.wrapper = function(...dispatchArgs) {
            if (this !== manager) return originalAction.apply(this, dispatchArgs);
            if (lease.remainingMs() <= 0) { lease.dispose(); return originalAction.apply(this, dispatchArgs); }
            const [down, button, source, controller, repeatValue] = dispatchArgs, repeat = repeatValue ?? false;
            let block = false;
            if (source === gamepadType) {
              if (typeof down !== 'boolean' || !Number.isSafeInteger(button) || button <= 0 ||
                  !Number.isSafeInteger(controller) || controller < -1 || typeof repeat !== 'boolean') {
                lease.dispose(); return originalAction.apply(this, dispatchArgs);
              }
              const key = dispatchKey(source, controller, button), prior = lease.priorUp.has(key), blocked = lease.blockedDown.has(key);
              if (lease.enabled) {
                block = true;
                if (down) {
                  if (!prior) lease.blockedDown.add(key);
                } else if (prior) {
                  block = false;
                  lease.priorUp.delete(key);
                } else if (blocked) {
                  block = true;
                  lease.blockedDown.delete(key);
                }
              } else if (lease.releasing) {
                if (down) {
                  block = blocked && repeat;
                  if (!block) {
                    if (!repeat) lease.blockedDown.delete(key);
                    lease.priorUp.add(key);
                  }
                } else {
                  if (blocked) {
                    block = true;
                    lease.blockedDown.delete(key);
                  }
                  lease.priorUp.delete(key);
                }
              }
            }
            const parentDispatch = lease.dispatch;
            lease.dispatch = { down, button, repeat, block };
            try { return originalAction.apply(this, dispatchArgs); }
            finally {
              lease.dispatch = parentDispatch;
              if (lease.releasing && lease.blockedDown.size === 0) lease.dispose();
            }
          };
          const wrapperDescriptor = { ...actionDescriptor, value: lease.wrapper, writable: true, configurable: true };
          Object.defineProperty(manager, 'OnButtonActionInternal', wrapperDescriptor);
          lease.handle = setter.call(manager, lease.callback);
          if (typeof lease.handle?.Unregister !== 'function' || callbacks.filter(callback => callback === lease.callback).length !== 1)
            fail('gamepad-lease-registration-failed');
          lease.listening = true;
          window.addEventListener('pagehide', lease.pagehide);
          lease.enabled = request.enabled;
          lease.releasing = !request.enabled;
          const delay = lease.remainingMs();
          if (delay <= 0 || request.expiresAt <= Date.now()) fail('gamepad-lease-expired');
          lease.timer = setTimeout(() => { lease.timer = null; lease.dispose(); }, delay);
          if (!Number.isSafeInteger(lease.timer) || lease.timer < 0) fail('gamepad-lease-timer-failed');
          if (lease.remainingMs() <= 0) fail('gamepad-lease-expired');
        } catch (error) {
          if (!lease.dispose()) fail('gamepad-lease-cleanup-failed');
          throw error;
        }
      }
      const receipt = lease.receipt();
      if ((request.enabled && !receipt.enabled) || (!request.enabled && lease.blockedDown.size > 0 && !receipt.releasing)) {
        if (!lease.dispose()) fail('gamepad-lease-cleanup-failed');
        fail('gamepad-lease-expired');
      }
      return { ok: true, mutated, stage, ...receipt };
    }
    if (request.operation === 'diagnostics.apps.api.read') {
      stage = 'apps-api-surface-read';
      return readFixedApiDescriptors(false);
    }
    if (request.operation === 'diagnostics.apps.contract.read') {
      stage = 'apps-api-contract-read';
      return readFixedApiDescriptors(true);
    }
    // One fixed diagnostic catalog; no caller names/paths/code or PID payload.
    // Reflection may execute Proxy traps. ownPropertyNames allocates its complete
    // returned list; only our visits/output below are bounded, not that intrinsic.
    function readFixedApiDescriptors(contractOnly) {
      const hasCursor = Object.prototype.hasOwnProperty.call(request, 'cursor');
      if (Object.keys(request).length !== (hasCursor ? 3 : 2) || !Object.prototype.hasOwnProperty.call(request, 'account') ||
          !Object.prototype.hasOwnProperty.call(request, 'operation') || (contractOnly && hasCursor)) fail('invalid-apps-api-diagnostic-request');
      const cursorStart = hasCursor ? request.cursor : 0;
      if (!Number.isInteger(cursorStart) || cursorStart < 0 || cursorStart > 255) fail('invalid-apps-api-diagnostic-cursor');
      const maxVisits = 256, maxRows = 64, maxDepth = 2, maxNamespaceVisits = 64, maxNamespaceRows = 16;
      let visits = 0, rowCount = 0, skippedPositions = 0;
      const fixed = [
        ['Apps', ['LaunchNonSteamApp', 'RunGame', 'RaiseWindowForGame', 'RegisterForAppOverviewChanges']],
        ['User', []], ['GameSessions', ['RegisterForAppLifetimeNotifications']], ['ProcessMonitor', []],
      ];
      const objectLike = value => value !== null && (typeof value === 'object' || typeof value === 'function');
      const descriptor = (object, name) => {
        let cursor = object;
        for (let depth = 0; objectLike(cursor) && depth < maxDepth; depth++) {
          let item;
          try { item = Object.getOwnPropertyDescriptor(cursor, name); }
          catch { return { status: 'uninspectable', reason: 'descriptor-threw', depth }; }
          if (item) return Object.prototype.hasOwnProperty.call(item, 'value')
            ? { status: 'data', descriptor: item, depth }
            : { status: 'uninspectable', reason: 'accessor-not-invoked', depth };
          if (depth + 1 < maxDepth) {
            try { cursor = Object.getPrototypeOf(cursor); }
            catch { return { status: 'uninspectable', reason: 'prototype-threw', depth }; }
          }
        }
        return { status: 'uninspectable', reason: 'not-fou)YMSTEAM"
R"YMSTEAM(nd-within-depth' };
      };
      const root = descriptor(globalThis, 'SteamClient');
      const rootObject = root.status === 'data' && objectLike(root.descriptor.value) ? root.descriptor.value : null;
      const rootReason = root.status !== 'data' ? root.reason : rootObject ? '' : 'namespace-not-object';
      const describe = (label, name, item, depth) => {
        const accessor = !Object.prototype.hasOwnProperty.call(item, 'value');
        const kind = accessor ? 'accessor' : typeof item.value;
        let arity = null, arityReason = 'not-function';
        if (kind === 'function') {
          try {
            const length = Object.getOwnPropertyDescriptor(item.value, 'length');
            if (!length) arityReason = 'length-descriptor-missing';
            else if (!Object.prototype.hasOwnProperty.call(length, 'value')) arityReason = 'length-accessor-not-invoked';
            else if (!Number.isInteger(length.value) || length.value < 0 || length.value > 65535) arityReason = 'length-value-unconfirmed';
            else { arity = length.value; arityReason = 'diagnostic-only'; }
          } catch { arityReason = 'length-descriptor-threw'; }
        }
        return { label, name, present: true, depth, descriptorKind: kind,
          enumerable: item.enumerable === true, configurable: item.configurable === true,
          writable: !accessor && item.writable === true, arity, arityReason,
          nativeSignature: 'unknown', getterInvokedByReader: false };
      };
      const surfaces = [], rows = [];
      for (const [namespace, literalNames] of fixed) {
        const label = 'SteamClient.' + namespace;
        const namespaceField = rootObject ? descriptor(rootObject, namespace) : { status: 'uninspectable', reason: rootReason };
        const object = namespaceField.status === 'data' && objectLike(namespaceField.descriptor.value) ? namespaceField.descriptor.value : null;
        const summary = { label, status: object ? 'inspected' : 'uninspectable',
          reason: namespaceField.status !== 'data' ? namespaceField.reason : object ? '' : 'namespace-not-object',
          rows: [], namesVisited: 0, skippedNamePositions: 0, nextCursor: object && !contractOnly ? cursorStart : null,
          sequenceLimitReached: false, hasMore: object && !contractOnly ? false : null, truncated: false };
        let reflectionUnknown = false;
        const budgetFull = () => visits >= maxVisits || rowCount >= maxRows || summary.namesVisited >= maxNamespaceVisits || summary.rows.length >= maxNamespaceRows || (!contractOnly && cursorStart + summary.namesVisited >= 256);
        const budgetReason = () => !contractOnly && cursorStart + summary.namesVisited >= 256 ? 'sequence-limit' : visits >= maxVisits || rowCount >= maxRows ? 'catalog-budget' : 'namespace-budget';
        if (object && contractOnly) {
          if (literalNames.length === 0) { summary.status = 'uninspectable'; summary.reason = 'no-fixed-contract-methods'; }
          for (const name of literalNames) {
            if (budgetFull()) { summary.truncated = true; summary.hasMore = true; summary.status = 'partial'; summary.reason = budgetReason(); break; }
            visits++; summary.namesVisited++;
            const found = descriptor(object, name);
            const row = found.status === 'data' ? describe(label, name, found.descriptor, found.depth)
              : { label, name, present: null, descriptorKind: 'unknown', nativeSignature: 'unknown', reason: found.reason, getterInvokedByReader: false };
            rowCount++; summary.rows.push(row); rows.push(row);
          }
        } else if (object) {
          const seen = new Set(); let cursor = object, skip = cursorStart;
          for (let depth = 0; objectLike(cursor) && depth < maxDepth; depth++) {
            if (budgetFull()) { summary.truncated = true; summary.hasMore = true; summary.status = 'partial'; summary.reason = budgetReason(); break; }
            let names;
            try { names = Object.getOwnPropertyNames(cursor); }
            catch { summary.status = 'uninspectable'; summary.reason = 'own-names-threw'; break; }
            const skipped = Math.min(skip, names.length);
            skip -= skipped; summary.skippedNamePositions += skipped; skippedPositions += skipped;
            let index = skipped;
            for (; index < names.length && !budgetFull(); index++) {
              const name = names[index]; visits++; summary.namesVisited++;
              if (seen.has(name)) continue; seen.add(name);
              // Names skipped on earlier pages still shadow a prototype method.
              // Do not access their values or replay earlier-page traversal.
              if (depth > 0) {
                try { if (Object.getOwnPropertyDescriptor(object, name)) continue; }
                catch { reflectionUnknown = true; summary.status = 'partial'; summary.reason = 'shadow-descriptor-threw'; continue; }
              }
              if (!/^[A-Za-z_$][A-Za-z0-9_$]{0,95}$/.test(name) || !/attach|register|existing|process|app|game|running|launch|notify/i.test(name)) continue;
              let item;
              try { item = Object.getOwnPropertyDescriptor(cursor, name); }
              catch { reflectionUnknown = true; summary.status = 'partial'; summary.reason = 'descriptor-threw'; continue; }
              if (!item) { reflectionUnknown = true; summary.status = 'partial'; summary.reason = 'descriptor-disappeared'; continue; }
              const row = describe(label, name, item, depth); rowCount++; summary.rows.push(row); rows.push(row);
            }
            if (index < names.length) { summary.truncated = true; summary.hasMore = true; summary.status = 'partial'; summary.reason = budgetReason(); break; }
            if (depth + 1 < maxDepth) {
              try { cursor = Object.getPrototypeOf(cursor); }
              catch { summary.status = 'uninspectable'; summary.reason = 'prototype-threw'; break; }
            }
          }
        }
        if (object && !contractOnly) {
          // namesVisited counts every consumed sequence position, including
          // filtered/shadowed names, so row limits never create continuation gaps.
          const continuationUnknown = reflectionUnknown || summary.status === 'uninspectable' ||
            (summary.status === 'partial' && !['namespace-budget','catalog-budget','sequence-limit'].includes(summary.reason));
          if (continuationUnknown) { summary.nextCursor = null; summary.hasMore = null; summary.sequenceLimitReached = false; }
          else { summary.nextCursor = cursorStart + summary.namesVisited; summary.sequenceLimitReached = summary.nextCursor >= 256; }
        }
        surfaces.push(summary);
      }
      return { ok: true, mutated: false, stage, schema: 'ymcc.steam-fixed-api-descriptors.v1',
        surfaces, ...(contractOnly ? { rows } : {}), rootStatus: rootObject ? 'data-object' : 'uninspectable',
        rootReason, namesVisited: visits, matchedNames: rowCount, maxNamesVisited: maxVisits, maxMatchedNames: maxRows, maxPrototypeLevels: maxDepth,
        namespaceCount: fixed.length, cursor: cursorStart, maxCursor: 255, sequencePositionLimit: 256, cursorApplied: !contractOnly,
        skippedNamePositions: skippedPositions, skipCostProvenZero: false, crossPageAtomic: false,
        hasMore: surfaces.some(value => value.hasMore === true) ? true : surfaces.some(value => value.hasMore === null) ? null : false,
        hasMoreScope: 'current-two-level-sequence-or-budget-not-complete-api',
        continuationScope: 'per-namespace-nextCursor-is-exact-consumed-end-not-an-atomic-snapshot',
        maxNamespaceNamesVisited: maxNamespaceVisits, maxNamespaceMatchedNames: maxNamespaceRows,
        truncationScope: 'budget-only-not-complete-api-inventory', catalogComplete: false, truncated: surfaces.some(value => value.truncated),
        apiValuesNotRead: true, methodsNotCalled: true, discoveredMethodBodiesNotCalled: true,
        namespaceAndLengthGettersNotInvokedByReader: true, proxyTrapEffectsUnknown: true, ownNamesAllocationBounded: false,
        nativeSignaturesKnown: false, registrationAuthority: false,
        accountValidation: 'existing-Get)YMSTEAM"
R"YMSTEAM(AccountID-read-before-diagnostic', wholeRequestFunctionCallsZero: false,
        coordinationMetadata: 'existing-context-busy-marker-retained' };
    }
    if (request.operation === 'sleep.inspect' || request.operation === 'sleep.reconcile' || request.operation === 'sleep.input-resume') {
      const ids=request.appids??[];
      // IPC inputs stay unsigned32; Steam's own stores may use signed32 aliases.
      if(!Array.isArray(ids)||ids.length>16||ids.some(id=>!Number.isInteger(id)||id<=0||id>0xffffffff))fail('invalid-steam-appids');
      stage='sleep-inspect';
      // These four m_ fields are observed data properties, not the aggregate
      // window getters that can construct a simulated VR window.
      const dataField=(object,key)=>{try{const d=object&&Object.getOwnPropertyDescriptor(object,key);return d&&'value' in d?d.value:null}catch{return null}};
      const ui=window.SteamUIStore,store=window.appStore,ws=request.operation==='sleep.inspect'?dataField(ui,'m_WindowStore'):ui?.WindowStore;
      if(!ui?.m_runningAppIDs||!store?.m_mapApps||typeof store.m_mapApps.get!=='function')fail('live-api-unavailable');
      const canonical=id=>typeof id==='number'&&Number.isInteger(id)&&id>=-0x80000000&&id<=0xffffffff&&id!==0?id>>>0:null;
      const num=v=>typeof v==='number'&&Number.isFinite(v)?v:null;
      const text=v=>typeof v==='string'?v:typeof v==='number'&&Number.isSafeInteger(v)?String(v):null;
      const value=(o,k)=>{try{return o?.[k]??null}catch{return null}};
      const lookup=appid=>{
        const keys=[appid,appid|0];let found=null;
        for(const key of new Set(keys)) {
          const overview=store.m_mapApps.get(key);
          if(!overview)continue;
          // A keyed overview may be replaced concurrently; never borrow another app's state.
          if(overview.appid!=null&&canonical(overview.appid)!==appid)continue;
          if(found&&found.overview!==overview)return {conflict:true};
          found={overview,key};
        }
        return found;
      };
      const snapshot=()=>{
        const raw=Array.from(ui.m_runningAppIDs),running=[...new Set(raw.map(canonical).filter(id=>id!==null))];
        const requested=[...new Set(ids.length?ids:running.slice(0,16))];
        const overviews=requested.map(appid=>{
          const found=lookup(appid);if(!found||found.conflict)return {appid,overviewAvailable:false,aliasConflict:found?.conflict===true};
          const {overview:o,key}=found;
          let windowIDs=null;try{windowIDs=ws?.GetAppWindowIDs?.(o.appid??key)?.slice(0,16).map(text)??null}catch{}
          const local=num(value(o,'local_per_client_data')?.display_status);
          const selected=num(value(o,'selected_per_client_data')?.display_status);
          // display_status is most-available-client state, NOT proof this machine is running.
          return {appid,overviewKey:key,overviewAvailable:true,gameidString:typeof o.gameid==='string'?o.gameid:null,gameidValueType:typeof o.gameid,name:typeof o.display_name==='string'?o.display_name.slice(0,192):null,
            localDisplayStatus:local,selectedDisplayStatus:selected,mostAvailableDisplayStatus:num(value(o,'display_status')),
            overviewSource:'steam-ui-native-overview-store',appType:num(o.app_type),windowIDs,
            inRunningList:raw.includes(o.appid??key),canonicalInRunningList:running.includes(appid),
            runningAliasMismatch:running.includes(appid)&&!raw.includes(o.appid??key),localRunning:local===4||local===1};
        });
        return {runningAppIDs:running.slice(0,16),runningTruncated:running.length>16,
          rawRunningCount:raw.length,invalidRunningCount:raw.filter(id=>canonical(id)===null).length,
          signedAliasesNormalized:raw.some(id=>canonical(id)!==null&&id<0),overviews};
      };
      const exactGameId=(target,appid)=>{
        if(!target||target.appid!==appid||typeof target.gameidString!=='string'||!/^[0-9]{1,20}$/.test(target.gameidString))return false;
        let raw;try{raw=BigInt(target.gameidString)}catch{return false;}
        if(raw>0xffffffffffffffffn||raw.toString()!==target.gameidString)return false;
        const type=target.appType,knownType=Number.isInteger(type)&&type>=0&&type<=0xffffffff,shortcut=knownType&&(type&0x40000000)!==0;
        return (knownType&&!shortcut&&raw===BigInt(appid)&&raw<=0xffffffn)||
          (shortcut&&raw>>32n===BigInt(appid)&&(raw&0xffffffffn)===0x02000000n);
      };
      // FocusedAppWindowStore is auxiliary UI state, not active Steam Input.
      // Query interaction guards without registering/replacing Steam callbacks.
      // Valve's active navigation context can fall back to the last context.
      // These read-only cache/DOM details explain a veto; they never grant it.
      const windowActivitySnapshot=(active,existingWindow=false)=>{
        const probe=read=>{try{return read()}catch{return null}};
        const bool=read=>{const result=probe(read);return typeof result==='boolean'?result:null};
        const browser=probe(()=>active?.BrowserWindow),document=probe(()=>browser?.document);
        const manager=probe(()=>existingWindow?dataField(ui,'m_GamepadNavigationManager'):ui.NavigationManager);
        const nav=probe(()=>typeof manager?.GetActiveContext==='function'?manager.GetActiveContext():null);
        const root=probe(()=>nav?.RootWindow),params=probe(()=>active?.params);
        const route=probe(()=>active?.LocationPathName),visibility=probe(()=>document?.visibilityState);
        // Reading DesktopOverlay would lazily construct the store. Observe only
        // an existing store; never create it or register Overlay callbacks.
        const desktop=probe(()=>active?.m_DesktopOverlay);
        const gameid=probe(()=>params?.gameid),pid=probe(()=>params?.browserInfo?.m_unPID);
        return {authority:'diagnostic-only-no-admission',source:'valve-navigation-cache-and-browser-dom',
          navigationContextObserved:nav!=null,rootMatchesBrowser:root!=null&&browser!=null?root===browser:null,
          navigationActive:bool(()=>nav?.BIsActive?.()),browserObserved:browser!=null,browserClosed:bool(()=>browser?.closed),
          documentVisibility:visibility==='visible'||visibility==='hidden'?visibility:'unknown',documentFocused:bool(()=>document?.hasFocus?.()),
          routeKind:route==='/apprunning'?'app-running':typeof route==='string'?'other':'unknown',
          windowAppid:canonical(probe(()=>params?.appid)),browserAppid:canonical(probe(()=>params?.browserInfo?.m_unAppID)),
          browserPid:Number.isInteger(pid)&&pid>0&&pid<=0xffffffff?pid:null,gameidString:typeof gameid==='string'&&/^\d{1,20}$/.test(gameid)?gameid:null,
          desktopOverlayActive:bool(()=>desktop?.overlay_active)};
      };
      const unknownInteraction=reason=>({available:false,idle:false,reason});
      const existingWindowSelection=()=>{
        try {
          const manager=dataField(ui,'m_GamepadNavigationManager');
          if(!ws||dataField(ui,'m_WindowStore')!==ws||typeof manager?.GetActiveContext!=='function')return {reason:'steam-passive-window-cache-unavailable'};
          // Archived/current GetActiveContext only returns the existing context;
          // RootWindow and BrowserWindow only return their existing window fields.
          const context=manager.GetActiveContext(),root=context?.RootWindow;
          if(root===null||!['object','function'].includes(typeof root))return {reason:'steam-passive-window-root-unavailable'};
          const overlay=dataField(ws,'m_mapOverlayPopupByPID'),desired=dataField(ws,'m_mapDesiredWindowInstances');
          const matches=new Set(),mapSize=Object.getOwnPropertyDescriptor(Map.prototype,'size').get;
          for(const cache of [overlay,desired]){
            let data=cache,wrapped=false,size;
            try{size=mapSize.call(data)}catch{
              // Current MobX maps expose an existing native data_ Map of value_
              // wrappers. Read data descriptors, never computed map properties.
              data=dataField(cache,'data_');wrapped=true;
              try{size=mapSize.call(data)}catch{return {reason:'steam-passive-window-cache-unavailable'}}
            }
            if(size>6)YMSTEAM"
R"YMSTEAM(4)return {reason:'steam-passive-window-cache-limit'};
            const iterator=Map.prototype.values.call(data);let count=0;
            if(typeof iterator?.next!=='function')return {reason:'steam-passive-window-cache-invalid'};
            for(;;){
              const item=iterator.next();
              if(!item||typeof item.done!=='boolean')return {reason:'steam-passive-window-cache-invalid'};
              if(item.done)break;
              if(++count>size||count>64)return {reason:'steam-passive-window-cache-changed'};
              const instance=wrapped?dataField(item.value,'value_'):item.value;
              if(!instance||!['object','function'].includes(typeof instance))return {reason:'steam-passive-window-cache-invalid'};
              if(instance.BrowserWindow===root)matches.add(instance);
            }
            if(count!==size||mapSize.call(data)!==size||wrapped&&dataField(cache,'data_')!==data)return {reason:'steam-passive-window-cache-changed'};
          }
          if(matches.size!==1)return {reason:matches.size?'steam-passive-window-cache-ambiguous':'steam-passive-window-cache-no-match'};
          return {active:matches.values().next().value,context,root,manager,overlay,desired};
        } catch {return {reason:'steam-passive-window-cache-read-failed'};}
      };
      const interactiveSnapshot=(existingWindow=null)=>{
        try {
          if((!existingWindow&&typeof ui.GetFocusedWindowInstance!=='function')||typeof ui.GetShowingLockScreen!=='function'||typeof ws?.BHasStandaloneKeyboard!=='function')return existingWindow?unknownInteraction('steam-passive-interactive-api-unavailable'):{available:false,idle:false};
          const active=existingWindow?existingWindow.active:ui.GetFocusedWindowInstance(),lockScreen=ui.GetShowingLockScreen(),keyboard=ws.BHasStandaloneKeyboard(),menu=active?.MenuStore;
          // Diagnostic split of the SAME existing guards, not a cache override.
          const kindProbe=method=>{if(active==null)return false;if(typeof active[method]!=='function')return null;const value=active[method]();return typeof value==='boolean'?value:null;};
          const windowKinds={vr:kindProbe('IsAnyVRWindow'),gamepadOverlay:kindProbe('IsGamepadUIOverlayWindow'),desktopOverlay:kindProbe('IsDesktopOverlayWindow'),controllerConfigurator:kindProbe('IsControllerConfiguratorWindow')};
          const overlayOrVrWindow=Object.values(windowKinds).some(v=>v===true);
          const menuOpen=menu?(typeof menu.GetOpenSideMenu==='function'?menu.GetOpenSideMenu():null):0,menuSuppressed=!!(menu?.m_cSuppressRequests>0);
          const windowKindProbesComplete=Object.values(windowKinds).every(v=>typeof v==='boolean');
          const available=windowKindProbesComplete&&typeof lockScreen==='boolean'&&typeof keyboard==='boolean'&&Number.isInteger(menuOpen)&&menuOpen>=0;
          return {available,idle:available&&!lockScreen&&!keyboard&&!overlayOrVrWindow&&menuOpen===0&&!menuSuppressed,lockScreen,keyboard,overlayOrVrWindow,menuOpen,menuSuppressed,
            windowInstanceObserved:active!=null,windowKinds,windowKindProbesComplete,windowActivity:windowActivitySnapshot(active,!!existingWindow),focusEvidence:'steam-ui-window-instance-cache-not-os-foreground',
            ...(existingWindow&&!available?{reason:'steam-passive-interactive-guard-incomplete'}:{})};
        } catch {return existingWindow?unknownInteraction('steam-passive-interactive-read-failed'):{available:false,idle:false};}
      };
      const passiveInteractiveSnapshot=()=>{
        const selected=existingWindowSelection();
        if(selected.reason)return unknownInteraction(selected.reason);
        const observed=interactiveSnapshot(selected),after=existingWindowSelection();
        if(after.reason||Object.keys(selected).some(key=>selected[key]!==after[key]))return unknownInteraction('steam-passive-window-cache-changed');
        return observed;
      };
      const inputSnapshot=(queryConfigs=true,{passiveInspect=false}={})=>{
        const focus=window.FocusedAppWindowStore, editor=window.controllerConfiguratorStore;
        let controllers=null;try{const list=window.ControllerStore?.GetControllers?.();if(Array.isArray(list))controllers=list.slice(0,16).map(c=>({index:num(c.nControllerIndex),type:num(c.eControllerType)}))}catch{}
        let focusState={available:false,appid:null,windowID:null,overlayAppid:null,overlayPid:null};
        try{const raw=focus?.GetFocusedAppID?.(),overlay=focus?.GetFocusedOverlayAppID?.();focusState={available:raw===0||canonical(raw)!==null,appid:raw===0?0:canonical(raw),windowID:text(focus?.GetFocusedWindowID?.()),overlayAppid:overlay===0?0:canonical(overlay),overlayPid:num(focus?.GetFocusedOverlayPID?.())}}catch{}
        const configQueries=[];
        const controllerListValid=Array.isArray(controllers)&&controllers.every(c=>Number.isInteger(c.index)&&c.index>=0&&Number.isInteger(c.type));
        const readConfigs=async()=>{
          if(queryConfigs&&ids.length===1&&controllerListValid&&controllers.length&&typeof SteamClient.Input?.GetConfigForAppAndController==='function'){
            const found=lookup(ids[0]);if(found&&!found.conflict){
              const queries=controllers.slice(0,2).map(async c=>{
                try{const info=await SteamClient.Input.GetConfigForAppAndController(found.overview.appid??found.key,c.index);
                  const url=typeof info?.URL==='string'?info.URL:null;let hash=null;if(url!==null){hash=2166136261;for(let n=0;n<url.length;n++)hash=Math.imul(hash^url.charCodeAt(n),16777619)>>>0;}
                  return {appid:ids[0],index:c.index,status:info?'available':'unavailable',urlIdentity:hash,urlKind:url===null?'unknown':/(?:^|[\\/])empty\.vdf$/i.test(url)?'empty-or-passthrough':'configured',selectionType:num(info?.eSelectionType)};
                }catch{return {appid:ids[0],index:c.index,status:'unavailable'}}
              });
              try{configQueries.push(...await bounded(Promise.all(queries)))}catch{configQueries.push({appid:ids[0],status:'timeout'})}
            }
          }
        };
        const finish=()=>{
          const editedApp=value(editor,'EditingConfigurationAppId');
          const edit=num(value(editor,'m_nEditNumber')),saved=num(value(editor,'m_nLastSavedEditNumber'));const dirty=edit!==null&&saved!==null?edit!==saved:null;
          // Passive inspect resolves a unique existing cached window without any
          // aggregate window getter; only proven guards may establish idle.
          const interactive=passiveInspect?passiveInteractiveSnapshot():interactiveSnapshot();
          return {focus:focusState,controllers,controllerListValid,configQueries,configQueriesTruncated:controllerListValid&&controllers.length>2,interactive,
            editor:{available:!!editor,editingAvailable:!!editor&&'EditingConfigurationAppId' in editor&&'EditedConfiguration' in editor&&'PreviewedConfiguration' in editor&&typeof value(editor,'IsUpdatingEditingConfiguration')==='boolean'&&(editedApp===null||typeof editedApp==='number'&&Number.isInteger(editedApp)),editingActive:editedApp!==null&&editedApp!==-1&&editedApp!==0||editedApp===null&&!!value(editor,'EditedConfiguration'),editingAppid:editedApp===-1?null:editedApp===0?0:canonical(editedApp),dirty,previewActive:!!value(editor,'PreviewedConfiguration'),updating:!!value(editor,'IsUpdatingEditingConfiguration')},
            gameInput:'not-tested',inputEventsObserved:false};
        };
        // No-config state reads stay synchronous for the final send guard.
        // Config inspection retains its bounded async query and fresh finish.
        return queryConfigs?readConfigs().then(finish):finish();
      };
      // Receives Valve's real native window feedback independently of UI stores.
      // A callback can be an initial cached snapshot: receipt age is NOT state age.
      const nativeFocusFeedbackRead=async()=>{
        const started=performance.now(),accountObject=window.settingsStore?.m_CMInterface?.steamid;
        const result={implementation:'steam-native-focus-feedback-v1',source:'steam-native-focus-subscription',
          available:false,reason:'native-focus-unavailable',registrationAttempted:false,callb)YMSTEAM"
R"YMSTEAM(ackReceived:false,
          ownSubscriptionUnregistered:false,nativeCacheFreshnessKnown:false,fullGameIdCarried:false,processBirthCarried:false,
          gameInputVerified:false,continueVerified:false,focused:null,focusable:null};
        if(window.__ymccNativeFocusReadQuarantine){result.reason='native-focus-subscription-quarantined';return result;}
        const api=SteamClient.System?.UI;
        if(typeof api?.RegisterForFocusChangeEvents!=='function'){result.reason='native-focus-subscription-unavailable';return result;}
        const quarantine=reason=>{window.__ymccNativeFocusReadQuarantine={implementation:result.implementation,reason};};
        const tuple=value=>{
          const uint=x=>typeof x==='number'&&Number.isInteger(x)&&x>=0&&x<=0xffffffff;
          if(!value||typeof value!=='object'||Array.isArray(value)||(value.strExeName!=null&&typeof value.strExeName!=='string')||typeof value.appid!=='number'||!Number.isInteger(value.appid)||
             value.appid < -0x80000000||value.appid>0xffffffff||!uint(value.pid)||!uint(value.windowid))return null;
          return {appid:value.appid>>>0,pid:value.pid,windowid:value.windowid,exeName:typeof value.strExeName==='string'?value.strExeName.slice(0,160):null};
        };
        let subscription=null,unregister=null,timer=null,returned=false,finished=false,receivedAt=null;
        await new Promise(resolve=>{
          const complete=()=>{
            if(finished||!returned)return;
            finished=true;if(timer!==null){clearTimeout(timer);timer=null;}
            try{
              if(typeof unregister!=='function')throw new Error('owned-unregister-unavailable');
              const reply=unregister.call(subscription);
              // The verified Valve contract returns synchronously. Unknown async
              // cleanup must not allow repeated registrations or unhandled rejects.
              if(reply&&typeof reply.then==='function'){Promise.resolve(reply).catch(()=>{});throw new Error('owned-unregister-contract-changed');}
              result.ownSubscriptionUnregistered=true;
            }catch{result.reason='native-focus-unregister-failed';quarantine(result.reason);}
            resolve();
          };
          const observe=payload=>{
            if(result.callbackReceived||finished)return;
            result.callbackReceived=true;receivedAt=performance.now();
            try{
              const object=payload&&typeof payload==='object'&&!Array.isArray(payload);
              const focused=object?tuple(payload.focusedApp):null,raw=object?payload.rgFocusable:null;
              const focusable=Array.isArray(raw)&&raw.length<=128?Array.from(raw,tuple):null;
              if(focused&&focusable&&focusable.every(v=>v!==null)){result.focused=focused;result.focusable=focusable;result.reason='native-focus-snapshot-received';}
              else result.reason='native-focus-schema-invalid';
            }catch{result.reason='native-focus-schema-invalid';}
            complete();
          };
          result.registrationAttempted=true;
          try{subscription=api.RegisterForFocusChangeEvents(observe);returned=true;}
          catch{result.reason='native-focus-registration-failed';quarantine(result.reason);finished=true;resolve();return;}
          try{unregister=subscription?.unregister;}catch{}
          if(typeof unregister!=='function'){
            result.reason='native-focus-unregister-contract-unavailable';quarantine(result.reason);finished=true;resolve();return;
          }
          if(result.callbackReceived)complete();
          else timer=setTimeout(()=>{result.reason='native-focus-callback-timeout';complete();},1000);
        });
        if(window.settingsStore?.m_CMInterface?.steamid!==accountObject)fail('steam-session-changed');
        checkAccount();
        result.available=result.reason==='native-focus-snapshot-received'&&result.ownSubscriptionUnregistered;
        result.readElapsedMs=Math.max(0,performance.now()-started);
        result.callbackAgeAtReadbackMs=receivedAt===null?null:Math.max(0,performance.now()-receivedAt);
        return result;
      };
      // Keep one bounded, account-bound observation subscription in this Steam
      // JS context. The callback is intentionally diagnostic-only: it carries
      // app lifetime events, not PID/birth/path, GameID, input or a Running
      // setter ACK. A fixed ring survives the sleep/wake gap so the native
      // layer can distinguish a real bRunning edge from an overview-only read.
      const overlayPopupCacheDiagnosticRead=()=>{
        const rows=[...new Set(ids)].map(appid=>({appid,available:false,reason:'cache-read-unavailable',popupCount:null,pidCandidates:null}));
        const result={implementation:'steam-overlay-popup-cache-v1',readOnly:true,sourceMatched:false,rows,
          sourceContract:null,normalGetterCalls:0,snapshotAtomic:false,
          steamContactVerified:false,actualInputVerified:false,actualContinueVerified:false,recoveryAdmission:false};
        const unknown=reason=>{for(const row of rows)Object.assign(row,{available:false,reason,popupCount:null,pidCandidates:null});return result;};
        if(!rows.length)return unknown('no-target');
        try{
          // Keep this on the existing data store. Aggregate window getters can
          // create VR windows; neither they nor navigation/native calls belong here.
          if(!ws||dataField(ui,'m_WindowStore')!==ws)return unknown('window-store-unavailable');
          let method=null,owner=ws;
          for(let i=0;i<5&&owner;i++,owner=Object.getPrototypeOf(owner)){
            const d=Object.getOwnPropertyDescriptor(owner,'GetOverlayInstances');
            if(d){if('value' in d&&typeof d.value==='function')method=d.value;break;}
          }
          const body=method&&Function.prototype.toString.call(method).trim();
          // The installed Big Picture bundle renames locals but keeps this same filter.
          if(body==='GetOverlayInstances(Zt){let Nt=Array.from(this.m_mapOverlayPopupByPID.values()).reverse();return Nt=Nt.filter(Er=>Er.params.browserInfo.m_unAppID==Zt),Nt}')
            result.sourceContract='GetOverlayInstances-179-sp5a28';
          else if(body==='GetOverlayInstances(Zt){let sr=Array.from(this.m_mapOverlayPopupByPID.values()).reverse();return sr=sr.filter(lr=>lr.params.browserInfo.m_unAppID==Zt),sr}')
            result.sourceContract='GetOverlayInstances-win64-1794536281-sp';
          else return unknown('getter-source-unverified');
          result.sourceMatched=true;
          const cache=dataField(ws,'m_mapOverlayPopupByPID'),sizeGet=Object.getOwnPropertyDescriptor(Map.prototype,'size').get;
          let data=cache,wrapped=false,size;
          try{size=sizeGet.call(data);}catch{
            data=dataField(cache,'data_');wrapped=true;
            try{size=sizeGet.call(data);}catch{return unknown('map-unavailable');}
          }
          if(!Number.isInteger(size)||size<0||size>64)return unknown('map-budget');
          const entries=[],iterator=Map.prototype.entries.call(data);let count=0;
          for(;;){
            const item=iterator.next();if(item.done)break;
            if(++count>size||count>64)return unknown('cache-changed');
            const [key,cell]=item.value,instance=wrapped?dataField(cell,'value_'):cell;
            if(!instance||typeof instance!=='object')return unknown('map-unavailable');
            entries.push({key,cell,instance});
          }
          if(count!==size)return unknown('cache-changed');
          const stored=new Set(entries.map(entry=>entry.instance));
          for(const row of rows){
            // This exact Valve method only filters the existing popup cache.
            // Its ordinary params accessors are data reads, not window creation.
            result.normalGetterCalls++;const first=Reflect.apply(method,ws,[row.appid]);
            if(!Array.isArray(first)||first.length>64||first.some(instance=>!stored.has(instance)))return unknown('target-entry-unknown');
            const pids=first.map(instance=>instance.params?.browserInfo?.m_unPID);
            if(pids.some(pid=>!Number.isInteger(pid)||pid<0||pid>0xffffffff)||new Set(pids).size!==pids)YMSTEAM"
R"YMSTEAM(.length)return unknown('target-entry-unknown');
            result.normalGetterCalls++;const last=Reflect.apply(method,ws,[row.appid]);
            if(!Array.isArray(last)||last.length!==first.length||last.some((instance,i)=>instance!==first[i]||instance.params?.browserInfo?.m_unPID!==pids[i]))return unknown('cache-changed');
            Object.assign(row,{available:true,reason:'source-qualified-cache-read',popupCount:first.length,pidCandidates:pids});
          }
          if(dataField(ui,'m_WindowStore')!==ws||dataField(ws,'m_mapOverlayPopupByPID')!==cache||
              (wrapped&&dataField(cache,'data_')!==data)||sizeGet.call(data)!==size)return unknown('cache-changed');
          for(const {key,cell,instance} of entries){
            const current=Map.prototype.get.call(data,key);
            if(current!==cell||(wrapped?dataField(current,'value_'):current)!==instance)return unknown('cache-changed');
          }
          return result;
        }catch{return unknown('cache-read-unavailable');}
      };
      const overlayProviderCacheDiagnosticRead=()=>{
        const result={implementation:'steam-overlay-provider-cache-v1',readOnly:true,sourceMatched:false,sourcePathQualified:false,
          available:false,reason:'cache-read-unavailable',mapEntryCount:null,passesComplete:null,rows:null,snapshotAtomic:false,
          originalProviderObjectVerified:false,steamContactVerified:false,actualInputVerified:false,actualContinueVerified:false,recoveryAdmission:false};
        const unknown=reason=>Object.assign(result,{available:false,reason,mapEntryCount:null,passesComplete:null,rows:null});
        if(!ids.length)return unknown('no-target');
        let failureReason='cache-read-unavailable';
        const reject=reason=>{failureReason=reason;throw null;};
        try{
          const started=performance.now(),limit=()=>{if(performance.now()-started>500)reject('read-window-expired');};
          // No provider methods, getters, callbacks or native overlay requests.
          // A matched method qualifies this static path, never the original
          // singleton object or a real game/native connection.
          const own=(object,key)=>{
            const d=object&&Object.getOwnPropertyDescriptor(object,key);
            if(!d||!('value' in d))reject('data-path-unqualified');
            return d.value;
          };
          // This witness is supplied by the existing pinned native caller;
          // it selects the exact tail row without any focus/new-PID fallback.
          const witness=request.overlayProviderCacheTarget;
          if(ids.length!==1||!witness||typeof witness!=='object')return unknown('original-identity-bracket-unqualified');
          const targetPid=own(witness,'pid'),targetGameId=own(witness,'gameid64');
          if(!Number.isInteger(targetPid)||targetPid<=0||targetPid>0xffffffff||typeof targetGameId!=='string'||
              !/^[1-9][0-9]{0,19}$/.test(targetGameId))return unknown('original-identity-bracket-unqualified');
          const full=BigInt(targetGameId);
          if(full>0xffffffffffffffffn||!((full<=0xffffffn&&full===BigInt(ids[0]))||
              (full>>32n===BigInt(ids[0])&&(full&0xffffffffn)===0x02000000n)))return unknown('original-identity-bracket-unqualified');
          const targetKey=targetGameId+':'+targetPid;
          const provider=own(window,'overlayStore');
          if(!provider||typeof provider!=='object')return unknown('provider-store-unavailable');
          const methodOf=(object,name)=>{
            for(let owner=object,depth=0;owner&&depth<5;owner=Object.getPrototypeOf(owner),depth++){
              const d=Object.getOwnPropertyDescriptor(owner,name);
              if(d)return 'value' in d&&typeof d.value==='function'?d.value:null;
            }
            return null;
          };
          // Callback-decorated methods can hide their original bodies.
          // These two already-frozen ordinary methods are inspected only.
          const anchors=[{"name":"RegisterForBrowserCreated","expected":"RegisterForBrowserCreated(C){return this.m_OnBrowserCreatedCallbacks.Register(C)}"},{"name":"OverlayBrowserCreated","expected":"OverlayBrowserCreated(C,P,D,z){j.Debug(`Creating overlay browser window - pid: ${C.m_unPID}, browserid: ${C.m_nBrowserID}, for app ${C.m_unAppID} at ${P}x${D}, ${z} dpi`),this.m_OnBrowserCreatedCallbacks.Dispatch(C,P,D,z)}"}];
          const methods=anchors.map(anchor=>methodOf(provider,anchor.name));
          if(methods.some((method,i)=>!method||Function.prototype.toString.call(method).trim()!==anchors[i].expected))return unknown('provider-source-unverified');
          result.sourceMatched=true;
          const map=own(provider,'m_mapBrowserInfo'),sizeGet=Object.getOwnPropertyDescriptor(Map.prototype,'size').get;
          let size;try{size=sizeGet.call(map);}catch{return unknown('map-brand-unqualified');}
          if(!Number.isInteger(size)||size<0||size>128)return unknown('map-budget');
          result.sourcePathQualified=true;
          const names=['m_unPID','m_nBrowserID','m_eBrowserType','m_unAppID','m_gameID','m_eUIMode'];
          const tag=value=>{
            const rawType=value===null?'null':typeof value;
            if(rawType==='string'){
              if(value.length>64)reject('summary-budget');
              return {rawType,value};
            }
            if(rawType==='bigint'){if(value< -0xffffffffffffffffn||value>0xffffffffffffffffn)reject('summary-budget');return {rawType,value:value.toString(10)};}
            if(rawType==='number')return {rawType,value:Number.isSafeInteger(value)&&!Object.is(value,-0)?value:null};
            return {rawType,value:rawType==='boolean'?value:null};
          };
          const tailCheck=entries=>{
            limit();const target=entries.find(entry=>entry.key===targetKey);
            if(!target){if(Map.prototype.has.call(map,targetKey))reject('cache-changed');return;}
            if(Map.prototype.get.call(map,targetKey)!==target.row)reject('cache-changed');
            for(let i=0;i<names.length;i++){
              const d=Object.getOwnPropertyDescriptor(target.row,names[i]);
              if(!d||!('value' in d)||!Object.is(d.value,target.raw[i]))reject('cache-changed');
            }
          };
          const take=()=>{
            limit();const entries=[],iterator=Map.prototype.entries.call(map);
            const next=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(iterator),'next')?.value;
            if(typeof next!=='function'||!Function.prototype.toString.call(next).includes('[native code]'))reject('map-brand-unqualified');
            for(let count=0;;count++){
              limit();const item=Reflect.apply(next,iterator,[]);
              if(item.done)break;
              if(count>=128)reject('map-budget');
              const [key,row]=item.value;
              if(typeof key!=='string'||key.length>64||!row||typeof row!=='object')reject('field-unavailable');
              const raw=[],fields={};
              for(const name of names){
                const d=Object.getOwnPropertyDescriptor(row,name);
                if(!d||!('value' in d))reject('field-unavailable');
                raw.push(d.value);fields[name]=tag(d.value);
              }
              entries.push({key,row,raw,fields});
            }
            if(entries.length!==size||sizeGet.call(map)!==size)reject('cache-changed');
            tailCheck(entries);
            return entries;
          };
          const first=take(),last=take();limit();
          if(own(window,'overlayStore')!==provider||own(provider,'m_mapBrowserInfo')!==map||methods.some((method,i)=>methodOf(provider,anchors[i].name)!==method)||
              sizeGet.call(map)!==size||first.length!==last.length)return unknown('cache-changed');
          for(let i=0;i<first.length;i++){
            if(first[i].key!==last[i].key||first[i].row!==last[i].row||first[i].raw.some((value,j)=>!Object.is(value,last[i].raw[j])))return unknown('cache-changed');
          }
          for(const entry of last)if(Map.prototype.get.call(map,entry.key)!==entry.row)reject('cache-changed');
          tailCheck(last);
          const rows=last.map(entry=>({entryKey:entry.)YMSTEAM"
R"YMSTEAM(key,fields:entry.fields}));
          // Only locally created scalar tags are serialized, never target
          // objects/toJSON. Raw rows are removed by the native log sanitizer.
          Object.assign(result,{available:true,reason:'source-qualified-cache-read',mapEntryCount:size,passesComplete:[true,true],rows});
          let bytes=0;for(const character of JSON.stringify(result)){const code=character.codePointAt(0);bytes+=code<0x80?1:code<0x800?2:code<0x10000?3:4;}
          if(bytes>8192)return unknown('summary-budget');
          limit();return result;
        }catch{return unknown(failureReason);}
      };
      const nativeAppLifetimeFeedbackRead=()=>{
        const started=performance.now();
        const result={implementation:'steam-app-lifetime-feedback-v1',source:'steam-game-sessions-app-lifetime-subscription',
          authority:'diagnostic-only-no-admission',available:false,reason:'app-lifetime-unavailable',
          registrationAttempted:false,observerInstalled:false,subscriptionUnregisterAvailable:false,subscriptionUnregistered:false,
          observerInstanceId:null,observerCreatedAtUnixMs:null,observerIdentityScope:'local-js-watch-only-not-cef-context-proof',
          registrationEvidenceScope:'local-registration-returned-without-throwing-only',nativeSubscriptionHealth:'unknown',
          diagnosticCountersAvailable:false,rawCallbacksEntered:null,accountUnavailableCallbacks:null,accountMismatchCallbacks:null,
          accountBound:false,callbackReceived:false,events:[],droppedEvents:0,latestEventSequence:0,
          schemaInvalidEvents:null,fullGameIdCarried:false,processBirthCarried:false,gameInputVerified:false,continueVerified:false};
        if(window.__ymccSteamAppLifetimeQuarantine){result.reason='app-lifetime-subscription-quarantined';return result;}
        const api=SteamClient.GameSessions;
        if(typeof api?.RegisterForAppLifetimeNotifications!=='function'){result.reason='app-lifetime-subscription-unavailable';return result;}
        const readAccount=()=>{
          const id=window.settingsStore?.m_CMInterface?.steamid;
          if(!id||typeof id.GetAccountID!=='function')throw Error('steam-session-starting');
          const value=id.GetAccountID();
          if(!Number.isInteger(value)||value<=0)throw Error('steam-session-starting');
          return value;
        };
        let watch=window.__ymccSteamAppLifetimeWatch;
        if(watch){
          let observedAccount;try{observedAccount=readAccount()}catch{result.reason='steam-session-starting';return result;}
          if(watch.account!==request.account||watch.account!==observedAccount){
            result.reason='app-lifetime-watch-account-changed';return result;
          }
        }
        if(!watch){
          const createdAtUnixMs=Date.now();
          watch={version:1,id:createdAtUnixMs.toString(36)+'-'+Math.random().toString(36).slice(2),account:request.account,createdAtUnixMs,
            diagnosticCountersVersion:1,rawCallbacksEntered:0,accountUnavailableCallbacks:0,accountMismatchCallbacks:0,
            events:[],droppedEvents:0,nextEventSequence:0,schemaInvalidEvents:0,active:false,
            registrationAttempted:false,unregisterAvailable:false,subscription:null};
          watch.observe=payload=>{
            // Count entry before the identity gate; rejected callbacks never become events.
            watch.rawCallbacksEntered++;
            let activeAccount;try{activeAccount=readAccount()}catch{watch.accountUnavailableCallbacks++;return;}
            if(watch.account!==request.account||watch.account!==activeAccount){watch.accountMismatchCallbacks++;return;}
            const object=payload&&typeof payload==='object'&&!Array.isArray(payload);
            const appid=object?payload.unAppID:null,running=object?payload.bRunning:null,rawInstance=object?payload.nInstanceID:null;
            const instance=typeof rawInstance==='number'&&Number.isSafeInteger(rawInstance)&&rawInstance>=0?String(rawInstance):typeof rawInstance==='string'&&/^\d{1,20}$/.test(rawInstance)?rawInstance:null;
            if(!Number.isInteger(appid)||appid<0||appid>0xffffffff||typeof running!=='boolean'||instance===null){watch.schemaInvalidEvents++;return;}
            const event={sequence:++watch.nextEventSequence,receivedAtUnixMs:Date.now(),receivedAtPerformanceMs:Math.max(0,performance.now()),unAppID:appid>>>0,nInstanceID:instance,bRunning:running};
            watch.events.push(event);
            if(watch.events.length>64){watch.events.shift();watch.droppedEvents++;}
          };
          window.__ymccSteamAppLifetimeWatch=watch;
          watch.registrationAttempted=true;result.registrationAttempted=true;
          try{
            const subscription=api.RegisterForAppLifetimeNotifications(watch.observe);
            watch.subscription=subscription;
            watch.unregisterAvailable=typeof subscription?.unregister==='function';
            // Valve's own UI discards this return value and retains callbacks in
            // a native vector. Do not require an undocumented disposer: this
            // observer is installed once per JS context and never re-registered.
            watch.active=true;
          }catch{
            window.__ymccSteamAppLifetimeQuarantine={implementation:result.implementation,reason:'app-lifetime-registration-failed'};
            watch.active=false;result.reason='app-lifetime-registration-failed';
          }
        }
        let activeAccount;
        try{activeAccount=readAccount()}catch{result.reason='steam-session-starting';return result;}
        result.registrationAttempted=!!watch.registrationAttempted;
        // This is only the local registration return, never native subscription health.
        result.observerInstalled=!!watch.active;
        result.observerInstanceId=typeof watch.id==='string'?watch.id:null;
        const diagnosticCount=value=>Number.isSafeInteger(value)&&value>=0?value:null;
        result.observerCreatedAtUnixMs=diagnosticCount(watch.createdAtUnixMs);
        result.diagnosticCountersAvailable=watch.diagnosticCountersVersion===1&&
          [watch.rawCallbacksEntered,watch.accountUnavailableCallbacks,watch.accountMismatchCallbacks,watch.schemaInvalidEvents].every(value=>diagnosticCount(value)!==null);
        if(result.diagnosticCountersAvailable){
          result.rawCallbacksEntered=watch.rawCallbacksEntered;
          result.accountUnavailableCallbacks=watch.accountUnavailableCallbacks;
          result.accountMismatchCallbacks=watch.accountMismatchCallbacks;
        }
        result.subscriptionUnregisterAvailable=!!watch.unregisterAvailable;
        result.accountBound=watch.account===request.account&&watch.account===activeAccount;
        result.events=Array.isArray(watch.events)?watch.events.slice(-64):[];
        result.droppedEvents=Number.isInteger(watch.droppedEvents)?watch.droppedEvents:0;
        result.latestEventSequence=Number.isInteger(watch.nextEventSequence)?watch.nextEventSequence:0;
        // Do not backfill legacy watches: their old callback has no raw/account counters.
        result.schemaInvalidEvents=diagnosticCount(watch.schemaInvalidEvents);
        result.callbackReceived=result.events.length>0;
        result.available=result.observerInstalled&&result.accountBound;
        result.reason=result.available?'app-lifetime-observer-installed':result.reason;
        result.readElapsedMs=Math.max(0,performance.now()-started);
        return result;
      };
      const before=snapshot();
      if(request.operation==='sleep.input-resume') {
        if(ids.length!==1)fail('steam-single-target-required');
        const target=before.overviews[0],found=lookup(ids[0]);
        if(!found||found.conflict||!target.overviewAvailable)fail('steam-target-overview-unavailable');
        const proof=request.originalTarget;
        const originalProof=['captured-original-tracker','current-association','captured-original-local-running'].includes(proof?.basis)&&proof.appid===ids[0]&&Number.isInteger(proof.pid)&&proof.pid>0&&proof.pid<=0xffffffff&&
          typeof proof.created==='string'&&/^[1-9]\d{0,19}$/.test(proof.created)&&BigInt(proof.created)<=0xffffffffffffffffn;
     )YMSTEAM"
R"YMSTEAM(   const trackedOriginal=originalProof&&proof.basis==='captured-original-tracker';
        const capturedLocalRunning=originalProof&&proof.basis==='captured-original-local-running';
        if(request.originalWindowReturn!=null&&typeof request.originalWindowReturn!=='boolean')fail('invalid-steam-original-window-return');
        const originalWindowReturn=request.originalWindowReturn===true;
        if(request.preControllerOriginalWindow!=null&&typeof request.preControllerOriginalWindow!=='boolean')fail('invalid-steam-pre-controller-window');
        const windowPreparation=request.preControllerOriginalWindow===true;
        if(windowPreparation&&(!originalProof||proof.basis!=='current-association'||!originalWindowReturn||!target.localRunning||target.localDisplayStatus!==4||!target.inRunningList))fail('steam-pre-controller-window-authority-unavailable');
        if(originalWindowReturn&&!originalProof)fail('steam-original-window-return-authority-unavailable');
        const returnAllowed=row=>!!row?.overviewAvailable&&(windowPreparation?row.localRunning&&row.localDisplayStatus===4&&row.inRunningList:
          row.localRunning&&(row.inRunningList||capturedLocalRunning&&[1,4].includes(row.localDisplayStatus))||trackedOriginal&&!row.localRunning&&row.localDisplayStatus===11);
        if(!returnAllowed(target))fail('steam-original-game-not-running');
        const context=await inputSnapshot(false);
        if(!context.focus.available)fail('steam-input-focus-unavailable');
        if(!context.controllerListValid||!context.controllers.length&&!windowPreparation)fail('steam-controller-not-connected');
        if(context.focus.appid===ids[0]&&!originalWindowReturn)return {ok:true,mutated:false,runtimeAccepted:true,stage,reason:'steam-input-context-current',inputContext:context,gameInput:'not-tested',healthVerified:false};
        // Native game focus must not dismiss a deliberate overlay/configurator,
        // keyboard, side menu, VR session or another running game's context.
        if(context.focus.overlayAppid!==0)fail('steam-overlay-focus-active-or-unknown');
        if(![0,769,413080].includes(context.focus.appid)&&!(originalWindowReturn&&context.focus.appid===ids[0]))fail('steam-other-app-focused');
        // EditingConfigurationAppId is a cached loaded-config identity, not a
        // visible editor proof. A clean cache for THIS game is allowed only
        // after the interactive window/menu guards below; other/dirty edits block.
        if(!context.editor.available||!context.editor.editingAvailable||(context.editor.editingActive&&context.editor.editingAppid!==ids[0])||context.editor.dirty!==false||context.editor.previewActive||context.editor.updating)fail('steam-input-editor-busy-or-unknown');
        if(typeof ui.GetFocusedWindowInstance!=='function'||typeof ui.GetShowingLockScreen!=='function'||typeof ws?.BHasStandaloneKeyboard!=='function')fail('steam-interactive-ui-state-unavailable');
        const assertInteractiveIdle=()=>{
          const observed=interactiveSnapshot();
          if(!observed.available||!observed.idle)fail('steam-interactive-ui-active');
        };
        assertInteractiveIdle();
        // Preserve the exact native GameID string. In particular, never round a
        // 64-bit shortcut GameID through Number or borrow another application's ID.
        const gameid=value(found.overview,'gameid');
        if(typeof gameid!=='string'||!/^\d{1,20}$/.test(gameid))fail('steam-gameid-unavailable');
        const rawGameid=BigInt(gameid),expected=BigInt(ids[0]);
        const type=target.appType,knownType=Number.isInteger(type)&&type>=0&&type<=0xffffffff,shortcut=knownType&&(type&0x40000000)!==0;
        const exactNative=knownType&&!shortcut&&rawGameid===expected&&rawGameid<=0xffffffn;
        const exactShortcut=shortcut&&rawGameid>>32n===expected&&(rawGameid&0xffffffffn)===0x02000000n;
        if(rawGameid>0xffffffffffffffffn||rawGameid.toString()!==gameid||!(exactNative||exactShortcut))fail('steam-gameid-mismatch');
        if(typeof SteamClient.Apps?.RaiseWindowForGame!=='function')fail('steam-native-continue-unavailable');
        const exactGameMenuOpen=()=>{
          try{
            const storeCurrent=()=>window.SteamUIStore===ui&&dataField(ui,'m_WindowStore')===ws;
            if(!storeCurrent())return false;
            const cache=dataField(ws,'m_mapOverlayPopupByPID');
            const sizeOf=Object.getOwnPropertyDescriptor(Map.prototype,'size').get;
            let map=cache,wrapped=false,size;
            try{size=sizeOf.call(map);}catch{map=dataField(cache,'data_');wrapped=true;size=sizeOf.call(map);}
            if(size<1||size>64)return false;
            const appid=ids[0];
            let visited=0,selected;
            for(const [pid,cell] of Map.prototype.entries.call(map)){
              if(++visited>size)return false;
              const w=wrapped?dataField(cell,'value_'):cell,p=w?.params,b=p?.browserInfo;
              if(canonical(p?.appid)!==appid&&canonical(b?.m_unAppID)!==appid)continue;
              if(selected)return false;
              selected={pid,cell,w,p,b};
            }
            if(!selected||visited!==size)return false;
            const {pid,cell,w,p,b}=selected;
            const sameGame=()=>w.params===p&&p.browserInfo===b&&canonical(p.appid)===appid&&p.gameid===gameid&&
              canonical(b?.m_unAppID)===appid&&b.m_gameID===gameid&&Number.isInteger(pid)&&pid>0&&pid<=0xffffffff&&
              b.m_unPID===pid&&Number.isInteger(b.m_nBrowserID)&&b.m_nBrowserID>0&&b.m_nBrowserID<=0xffffffff&&
              b.m_eBrowserType===0&&b.m_eUIMode===4&&canonical(w.MainRunningAppID)===appid&&w.MainRunningApp===found.overview;
            if(!sameGame()||w.IsGamepadUIOverlayWindow?.()!==true||w.IsAnyVRWindow?.()!==false)return false;
            const menu=w.MenuStore,composition=w.CompositionStateStore;
            const open=menu?.GetOpenSideMenu?.();
            if((open!==1&&open!==2)||composition?.GetCompositionState?.()!==2)return false;
            return sameGame()&&w.MenuStore===menu&&w.CompositionStateStore===composition&&storeCurrent()&&
              dataField(ws,'m_mapOverlayPopupByPID')===cache&&(!wrapped||dataField(cache,'data_')===map)&&
              sizeOf.call(map)===size&&Map.prototype.get.call(map,pid)===cell&&(!wrapped||dataField(cell,'value_')===w);
          }catch{return false;}
        };
        const latest=snapshot().overviews[0],latestContext=await inputSnapshot(false);
        // A current exact game popup can veto a stale main-window sample.
        // Any later send still has to pass the original synchronous guards.
        if(exactGameMenuOpen())fail('steam-interactive-ui-active');
        // An await yields even for a resolved read. Re-read all mutable send
        // guards synchronously afterwards; cached samples cannot authorize it.
        const dispatchTarget=snapshot().overviews[0],dispatchContext=inputSnapshot(false);
        const sameInputState=observed=>observed.focus.available&&observed.focus.appid===context.focus.appid&&observed.focus.overlayAppid===0&&
          (windowPreparation||JSON.stringify(observed.controllers)===JSON.stringify(context.controllers))&&observed.controllerListValid&&JSON.stringify(observed.editor)===JSON.stringify(context.editor);
        if(!returnAllowed(latest)||!returnAllowed(dispatchTarget)||lookup(ids[0])?.overview!==found.overview||value(found.overview,'gameid')!==gameid||!sameInputState(latestContext)||!sameInputState(dispatchContext))fail('steam-input-state-changed');
        checkAccount();assertInteractiveIdle();if(windowPreparation&&!returnAllowed(snapshot().overviews[0]))fail('steam-pre-controller-state-changed');
        // The focused-window cache may still report the big-picture root.
        // The existing held overlay can veto a return, never authorize one.
        const heldMenuOpen=dataField(dataField(window,'__ymccMenuGameAlias'),'sideMenuOpen');
        if(typeof heldMenuOpen==='function'&&heldMenuOpen())fail('steam-interactive-ui-active');
        stage='sleep-input-resume';mutated=true;
        // This is Valve's existing Windows "return to running game" operation.
        // No )YMSTEAM"
R"YMSTEAM(launch, console override, config reset, device cycle or fake UI state.
        const nativeValue=await bounded(SteamClient.Apps.RaiseWindowForGame(gameid));
        // Preserve only bounded primitive return evidence. Current native code
        // can return while its own window thread is still running; neither a
        // numeric code nor a settled call proves original-window/input success.
        const nativeNumber=typeof nativeValue==='number'&&Number.isInteger(nativeValue)&&nativeValue>=0&&nativeValue<=0xffffffff;
        const nativeBoolean=typeof nativeValue==='boolean';
        const nativeReturn=settledNativeReturn={source:'SteamClient.Apps.RaiseWindowForGame',kind:nativeNumber?'uint32':nativeBoolean?'boolean':typeof nativeValue==='undefined'?'undefined':'unsupported',
          observed:nativeNumber||nativeBoolean,code:nativeNumber?nativeValue:null,booleanValue:nativeBoolean?nativeValue:null,
          authority:'diagnostic-only-no-admission',nativeMeaningVerified:false,gameInputVerified:false,continueVerified:false};
        // FocusedAppWindowStore is only a UI cache, not active Steam Input or
        // the original-PID contract. Do not delay native OS-PID postflight on
        // its 3s readback loop; take an auxiliary fresh snapshot immediately.
        // Delayed cache catch-up belongs to bounded read-only wake observation.
        checkAccount();assertInteractiveIdle();const after=snapshot(),afterContext=await inputSnapshot(false);
        checkAccount();assertInteractiveIdle();
        const associationCurrent=after.overviews[0]?.localDisplayStatus===4&&after.overviews[0]?.inRunningList===true;
        // A genuine native overview update can replace its JS object during
        // return. Rebind exact GameID/type after the action, not object address;
        // native postflight still verifies the original OS PID + process birth.
        const returnedTarget=after.overviews[0];
        const stateCurrent=returnAllowed(returnedTarget)&&returnedTarget.gameidString===gameid&&returnedTarget.appType===target.appType&&afterContext.focus.available&&afterContext.focus.overlayAppid===0&&afterContext.controllerListValid&&
          (windowPreparation||JSON.stringify(context.controllers)===JSON.stringify(afterContext.controllers))&&JSON.stringify(context.editor)===JSON.stringify(afterContext.editor);
        const uiFocusMatched=afterContext.focus.appid===ids[0],accepted=!windowPreparation&&stateCurrent&&uiFocusMatched;
        // Only native original-instance authority can request pending OS-PID
        // verification; a bare CDP request or another game's focus cannot.
        const windowPreparationPending=!!(windowPreparation&&stateCurrent&&[0,769,413080,ids[0]].includes(afterContext.focus.appid)&&after.overviews[0]?.localDisplayStatus===4&&after.overviews[0]?.inRunningList);
        const verificationPending=windowPreparationPending||!!(originalProof&&stateCurrent&&!uiFocusMatched&&[0,769,413080].includes(afterContext.focus.appid));
        return {ok:!!accepted,mutated,stage,runtimeAccepted:!!accepted,actionAcknowledged:true,nativeReturn,verificationPending,uiFocusMatched,uiFocusReadback:'auxiliary-cache-native-pid-postflight-required',
          reason:windowPreparationPending?'steam-original-window-prepared-input-unverified':accepted?'steam-input-context-refocused':verificationPending?'steam-input-ui-focus-readback-pending':'steam-input-context-not-confirmed',windowPreparation,controllerReconnectPending:windowPreparation&&afterContext.controllers.length===0,returnBasis:trackedOriginal?'captured-original-tracker':capturedLocalRunning?'captured-original-local-running':'current-association',originalWindowReturn,
          associationVerified:associationCurrent,before,inputContextBefore:context,after,inputContext:afterContext,gameInput:'not-tested',healthVerified:false};
      }
      if(request.operation==='sleep.reconcile') {
        // Only Valve's installed production rescope method is admitted. It derives
        // membership from existing backend overviews; no set.push/splice or fake status.
        if(!ids.length)fail('steam-target-required');
        if(before.overviews.some(o=>!o.overviewAvailable))fail('steam-target-overview-unavailable');
        const contactRequested=request.contactRecovery===true;
        const contact=request.contactProof;
        const sessionProof=request.sleepSessionProcess;
        const contactRequestValid=contactRequested&&contact&&typeof contact==='object'&&contact.connected===true&&Number.isInteger(contact.appid)&&contact.appid===ids[0]&&
          Number.isInteger(contact.pid)&&contact.pid>0&&contact.pid<=0xffffffff&&typeof contact.created==='string'&&/^[1-9][0-9]*$/.test(contact.created)&&
          sessionProof&&typeof sessionProof==='object'&&Number.isInteger(sessionProof.pid)&&sessionProof.pid>0&&typeof sessionProof.created==='string'&&/^[1-9][0-9]*$/.test(sessionProof.created)&&typeof sessionProof.root==='string'&&sessionProof.root.length>0;
        const targetBefore=before.overviews.length===1?before.overviews[0]:null;
        // ScopeRunningApps is global: its verified Valve body recomputes all
        // apps and may remove unrelated list members. Never spend it while a
        // different app is currently in Steam's running list.
        const contactGlobalScopeSafe=before.rawRunningCount===0&&before.invalidRunningCount===0&&before.runningTruncated===false&&
          Array.isArray(before.runningAppIDs)&&before.runningAppIDs.length===0;
        // A contact request retains its exact identity contract even if the
        // original naturally becomes Running before this JS starts executing.
        const contactTargetValid=contactRequestValid&&targetBefore&&[11,4,1].includes(targetBefore.localDisplayStatus)&&exactGameId(targetBefore,ids[0]);
        if(contactRequested&&!contactTargetValid)return {ok:false,mutated:false,stage,reason:'steam-contact-proof-rejected',before,contactRecovery:{requested:true,proofAccepted:false,readOnly:true},gameInput:'unknown',healthVerified:false};
        if(before.overviews.some(o=>!o.localRunning)&&!contactTargetValid)return {ok:false,mutated:false,stage,reason:'steam-backend-not-running',before,contactRecovery:{requested:false,proofAccepted:false,readOnly:true},gameInput:'unknown',healthVerified:false};
        const missing=before.overviews.some(o=>!o.inRunningList);
        // Already-current contact needs no global mutation, so unrelated list
        // members cannot veto that read-only result. A real Scope needs raw emptiness.
        if(contactRequested&&missing&&!contactGlobalScopeSafe)return {ok:false,mutated:false,stage,reason:'steam-contact-global-running-unsafe',before,contactRecovery:{requested:true,proofAccepted:true,globalScopeSafe:false,readOnly:true},gameInput:'unknown',healthVerified:false};
        let rescopeContract=null;
        if(missing) {
          // Steam owns the overview callback. A change to the global
          // rescope implementation must not stop this independent refresh.
          rescopeContract={profile:'overview-only'};
          checkAccount();
          // A reconnect can leave the original shortcut at 11 in the local
          // overview. ScopeRunningApps alone only sees that stale snapshot.
          // Ask Steam to replay its overview to the initialized AppStore.
          // No status, list entry, launch or focus change is supplied by YMCC.
          const apps=SteamClient.Apps,accountOwner=window.settingsStore?.m_CMInterface?.steamid;
          const canReplay=contactTargetValid&&targetBefore.localDisplayStatus===11&&
            (targetBefore.appType&0x40000000)!==0&&contactGlobalScopeSafe&&
            typeof contact.power==='string'&&/^[1-9][0-9]{0,19}$/.test(contact.power)&&
            store.m_bIsInitialized===true&&typeof store.UpdateAppOverview==='function'&&
            typeof apps?.RegisterForAppOverviewChanges==='function';
          let needScope=true;
          if(canReplay){
            const ownerCurrent=()=>window.SteamUIStore===ui&&window.appStore===store&&
              window.settingsStore?.m_CMInterface?.steamid===accountOwner&&SteamClient.Apps===apps&&
              ui.GetSh)YMSTEAM"
R"YMSTEAM(owingLockScreen?.()===false;
            const sameCard=o=>exactGameId(o,ids[0])&&o.gameidString===targetBefore.gameidString&&o.appType===targetBefore.appType;
            const fresh=snapshot();
            if(!ownerCurrent()||!sameCard(fresh.overviews[0]))fail('steam-contact-proof-rejected');
            if(fresh.rawRunningCount!==0&&!fresh.overviews[0].inRunningList)fail('steam-contact-global-running-unsafe');
            if(fresh.rawRunningCount===0&&fresh.overviews[0].localDisplayStatus===11){
              checkAccount();
              stage='sleep-overview-refresh';
              const scopeKey=[contact.power,contact.created,contact.pid,ids[0]].join('/');
              rescopeContract.overviewRefresh=await refreshContactOverview(apps,store,scopeKey,request.manualCardRefresh===true,
                request.manualCardRefresh===true&&request.steamButtonRefresh===true,rescopeContract,ids[0],targetBefore.gameidString);
              mutated=rescopeContract.overviewRefresh!=='coalesced';
              checkAccount();
            }
            const live=snapshot(),target=live.overviews[0];
            if(!ownerCurrent()||!sameCard(target))fail('steam-contact-proof-rejected');
            if(live.rawRunningCount!==0&&!target.inRunningList)fail('steam-contact-global-running-unsafe');
            // The native overview consumer normally rescopes on a 11 -> 4/1
            // transition. Never repeat its work or promote a still-stopped app.
            needScope=target.localRunning&&!target.inRunningList;
          }
          if(needScope){
            // Only a direct global call depends on this implementation.
            if(typeof ui.ScopeRunningApps!=='function')fail('steam-rescope-unavailable');
            const scopeMethod=ui.ScopeRunningApps,source=Function.prototype.toString.call(scopeMethod);
            let hash=2166136261;for(let n=0;n<source.length;++n)hash=Math.imul(hash^source.charCodeAt(n),16777619)>>>0;
            // Manifest-verified Valve Windows sources. Unknown bodies stay blocked.
            const knownScopes=[
              [998,2265414143,'valve-win64-1788652215'],
              [1038,4095097876,'valve-win64-1791856936'],
              [1043,3939488289,'valve-win64-1794424036'],
              [932,47543343,'valve-win64-1797451042']
            ];
            const contract=knownScopes.find(([length,fingerprint])=>source.length===length&&hash===fingerprint);
            Object.assign(rescopeContract,{profile:contract?.[2]??'unknown',sourceLength:source.length,sourceFnv1a32:hash});
            if(!contract)return {ok:false,mutated,stage,reason:'steam-rescope-schema-changed',rescopeContract,gameInput:'unknown',healthVerified:false};
            checkAccount();
            if(window.SteamUIStore!==ui||window.appStore!==store||ui.ScopeRunningApps!==scopeMethod)fail('steam-session-changed');
            stage='sleep-rescope';mutated=true;
            await bounded(ui.ScopeRunningApps());
          }
        }
        checkAccount();const after=snapshot();
        const contactIdentityStable=!contactRequested||(contactTargetValid&&after.overviews.length===1&&
          exactGameId(after.overviews[0],ids[0])&&after.overviews[0].gameidString===targetBefore.gameidString&&
          after.overviews[0].appType===targetBefore.appType);
        // Valve includes Launching (1) in its UI list. It is useful for
        // scoping windows, but cannot confirm a lost process association.
        const accepted=contactIdentityStable&&after.overviews.every(o=>o.overviewAvailable&&o.localRunning&&o.inRunningList&&
          (!contactRequested||o.localDisplayStatus===4));
        const contactAccepted=contactRequested&&contactTargetValid&&accepted;
        return {ok:accepted,mutated,stage,reason:accepted?'steam-association-current':contactTargetValid?'steam-contact-rescope-not-confirmed':'steam-rescope-not-confirmed',
          refreshed:mutated,runtimeAccepted:accepted,rescopeContract,contactRecovery:{requested:contactRequested,proofAccepted:contactTargetValid,accepted:contactAccepted,readOnly:true},before,after,gameInput:'unknown',healthVerified:false};
      }
      // Diagnostic only. Observe existing CAppOverview_Change packets during the
      // original wait. No registration, rescope, retry or mutation is driven by this.
      function overviewTargetReader(appid,gameid){
        let remaining=16384,packets=0,seen=null,unknown=false;
        return bytes=>{
          if(unknown)return 'unknown';
          try{
            if(++packets>32)throw 0;
            const b=ArrayBuffer.isView(bytes)?new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength):
              Object.prototype.toString.call(bytes)==='[object ArrayBuffer]'?new Uint8Array(bytes):null;
            if(!b||!b.length)throw 0;
            let pos=0;
            const uint=end=>{
              let v=0,mul=1;
              for(let i=0;i<10&&pos<end;i++,mul*=128){
                const x=b[pos++];
                if(i===9&&x>1)throw 0;
                v+=(x&127)*mul;
                if(x<128)return v;
              }
              throw 0;
            };
            // Skip unrelated rows by their encoded length. Only local client
            // zero is relevant. Keep 64-bit game IDs as exact decimal strings.
            const fields=(end,visit)=>{
              while(pos<end){
                if(--remaining<0)throw 0;
                const tag=uint(end),wire=tag%8;
                if(tag<8||tag>0xffffffff)throw 0;
                let val=null,len=0;
                if(wire===0)val=uint(end);
                else if(wire===2)len=uint(end);
                else if(wire===1)len=8;
                else if(wire===5)len=4;
                else throw 0;
                const next=pos+len;
                if(next>end)throw 0;
                if(visit(tag,val,next)===false){pos=end;return;}
                pos=next;
              }
            };
            const readCard=end=>{
              let id,type,exact=false,local=null;
              fields(end,(tag,v,next)=>{
                if(tag===8){
                  if(id!==undefined)throw 0;
                  id=v;
                  if(v!==appid)return false;
                }else if(tag===56)type=v;
                else if(tag===330){
                  exact=next-pos===gameid.length;
                  for(let j=0;exact&&j<gameid.length;j++)exact=b[pos+j]===gameid.charCodeAt(j);
                }else if(tag===346){
                  let client=0,status=null;
                  fields(next,(key,value)=>{
                    if(key===8)client=value;
                    if(key===24)status=value;
                  });
                  if(client===0){
                    if(local!==null||status===null)throw 0;
                    local=status;
                  }
                }
              });
              if(!id)throw 0;
              if(id===appid){
                if(seen!==null||type!==0x40000000||!exact)throw 0;
                seen=local===null?'no-local':[1,4,11].includes(local)?'local-'+local:'other-status';
              }
            };
            fields(b.length,(tag,v,end)=>{
              if(tag===10)readCard(end);
              else if(tag===16&&v===appid)throw 0;
              else if(tag===18)while(pos<end){if(--remaining<0||uint(end)===appid)throw 0;}
              else if(![16,24,32].includes(tag))throw 0;
            });
            return seen??'no-target-row';
          }catch{unknown=true;return 'unknown';}
        };
      }
      async function refreshContactOverview(apps,appStore,scopeKey,manual,steamButton,report,appid,gameid){
        // This Windows client returns no disposer. Keep just the normal
        // AppStore consumer alive after initialization, never a request,
        // power token, account, or timeout callback. Reuse the same receiver.
        const key=Symbol.for('ymcc.steam.overview.replay.v2');
        let receiver=window[key];
        const now=performance.now();
        // A completed automatic read permits one gesture. A completed
        // QAM read permits one higher-priority Steam button request.
        // Never overlap reads or let alternating keys reset the limit.
    )YMSTEAM"
R"YMSTEAM(    if(receiver?.owner===appStore){
          if(receiver.finish)return 'coalesced';
          if(receiver.scopeKey===scopeKey&&now-receiver.at<5000&&
              !(manual&&receiver.manual===false)&&!(steamButton&&receiver.steamButton===false))return 'coalesced';
        }
        const prior=receiver;
        receiver={owner:appStore,scopeKey,manual,steamButton,at:now,finish:null};
        receiver.note=overviewTargetReader(appid,gameid);
        receiver.accept=bytes=>{
          if(window[key]!==receiver||window.appStore!==appStore)return;
          let complete;
          try{complete=appStore.UpdateAppOverview(bytes)===true;}
          catch{receiver.note=null;receiver.finish?.('update-failed');return;}
          if(receiver.note){
            const observed=receiver.note(bytes);
            if(complete){
              receiver.note=null;
              receiver.observed=observed;
            }
          }
          if(complete)receiver.finish?.('complete');
        };
        window[key]=receiver;
        let timer,handle;
        try{
          return await new Promise(resolve=>{
            receiver.finish=resolve;
            timer=setTimeout(()=>resolve('timeout'),500);
            handle=apps.RegisterForAppOverviewChanges(receiver.accept);
          });
        }catch{if(window[key]===receiver)window[key]=prior;return 'unavailable';}
        finally{
          if(receiver.observed)report.overviewTarget=receiver.observed;
          receiver.note=null;receiver.finish=null;clearTimeout(timer);
          if(typeof handle?.unregister==='function')handle.unregister();
        }
      }
      let overlayEnabled=null;try{const v=window.settingsStore?.GetClientSetting('enable_overlay')?.[0];overlayEnabled=typeof v==='boolean'?v:null}catch{}
      // Persistent association reads do not spend their independent 2s lane on
      // controller configuration RPCs. Sleep/input inspection retains those RPCs.
      const inputContext=await inputSnapshot(request.runningLinkRead!==true,{passiveInspect:request.operation==='sleep.inspect'});const controllers=inputContext.controllers;
      // Install the lifecycle observer before the focus callback can yield; its
      // bounded ring is what preserves edges across later sleep/wake reads.
      const nativeAppLifetimeFeedback=request.nativeAppLifetimeFeedbackRead===true?nativeAppLifetimeFeedbackRead():null;
      const nativeFocusFeedback=request.nativeFocusFeedbackRead===true?await nativeFocusFeedbackRead():null;
      const overlayPopupCacheDiagnostic=request.operation==='sleep.inspect'&&request.runningLinkRead===true?overlayPopupCacheDiagnosticRead():null;
      const overlayProviderCacheDiagnostic=request.operation==='sleep.inspect'&&request.runningLinkRead===true?overlayProviderCacheDiagnosticRead():null;
      checkAccount();
      return {ok:true,mutated:false,stage,...(request.runningLinkRead===true?snapshot():before),overlayEnabled,controllers,inputContext,...privateNativeRecordReply(),
        ...(nativeAppLifetimeFeedback?{nativeAppLifetimeFeedback}:{}),
        ...(overlayPopupCacheDiagnostic?{overlayPopupCacheDiagnostic}:{}),
        ...(overlayProviderCacheDiagnostic?{overlayProviderCacheDiagnostic}:{}),
        ...(nativeFocusFeedback?{nativeFocusFeedback}:{}),gameInput:'unknown',
        appBinding:ids.length?'operator-or-native-tracker-supplied-not-proven-by-js':'no-target-supplied'};
    }
    // The game may own Steam's overlay while navigation still points at the
    // main window. Use Valve's existing focused-overlay cache and exact lookup;
    // never create an overlay, choose an OS HWND, activate or focus a window.
    // Valve uses PID 0 for app-only lookup, including real Windows overlays.
    // Retain only the branch already taken by routing. No diagnostic window
    // property reads or overlay-map inventory on a functional key request.
    // One alias owner while the original Steam menu/overlay is active. The
    // original composition code and API return values remain authoritative.
    // No timers, input synthesis, idle work, params or composition-cache writes.
    // Private candidate: one passive, event-bounded window per qualified alias.
    // Source entry is an observation point, never proof of hardware delivery.
    const createMenuGameInputTrace = (entry, receiver, proof) => {
      const profile={"OnButtonDown":"OnButtonDown(u,B,d,S){B===void 0&&(B=-1),this.SetControllerActive(B),this.m_ButtonRepeatHandler.HandleInputButtonDown(u,()=>this.DispatchButtonDown(u,!1,d,S),()=>this.DispatchButtonDown(u,!0,d,S))}","OnButtonUp":"OnButtonUp(u,B){B===void 0&&(B=-1),this.SetControllerActive(B),this.m_ButtonRepeatHandler.HandleInputButtonUp(u),this.m_ButtonUpCallbacks.Dispatch(u,this.m_eNavigationSourceType,this.m_nLastActiveControllerIndex)}","OnButtonActionInternal":"OnButtonActionInternal(Zt,sr,lr,Rr,Ai,mi,dn,qi,Ji,Gr){for(let Ti=this.m_rgCatchAllGamepadInput.length-1;Ti>=0;Ti--)if(this.m_rgCatchAllGamepadInput[Ti](sr,Zt,Ai??!1)){Zt&&he(\"Ignoring button press - gamepad input is suppressed by parent window\");return}oe(!!mi==!!dn,\"Must set both overrideContext and overrideElement or neither\");let hi=mi,li=dn;if((hi==null||li==null)&&([hi,li]=this.GetEventTarget(sr,lr,Zt)),li?.BIsGamepadInputSuppressed()&&!qi){he(`Suppressing ${n.pR[sr]} input on element ${hi?.className} because tree ${li?.m_LastActiveNavTree?.id} has it disabled`);return}this.ChangeNavigationSource(lr,Rr,Ji,Gr),Zt&&he(`Firing ${n.pR[sr]} in tree ${li?.m_LastActiveNavTree?.id} at `,hi),this.BatchedUpdate(()=>(0,w.AE)(hi,Zt?\"vgp_onbuttondown\":\"vgp_onbuttonup\",{button:sr,source:lr,is_repeat:Ai}))}","GetEventTarget":"GetEventTarget(Zt,sr,lr=!1){let Rr=this.GetActiveContext();if(this.m_nSystemKeyAppIDHint&&!Rr?.FindNavTreeInFocusedWindow()){const mi=this.m_fnSystemKeyContextResolver?.(this.m_nSystemKeyAppIDHint);mi&&mi!=Rr&&this.BCanActivateContext(mi)&&(he(`GetEventTarget: using ${mi.LogName()} for system key AppID ${this.m_nSystemKeyAppIDHint} instead of ${Rr?.LogName()??\"no context\"}`),Rr?.ActiveWindow&&Rr.OnDeactivate(Rr.ActiveWindow),mi.OnActivate(mi.m_LastActiveFocusNavTree?.Window??mi.RootWindow),Rr=mi)}!Rr&&lr&&(Rr=this.FindAnActiveContext());let Ai=Rr?.ActiveWindow?.document.activeElement;if(Rr?.m_LastActiveNavTree){if(sr||(sr=this.m_navigationSource?.Value?.eActivationSourceType),!Rr.m_LastActiveNavTree.GetLastFocusedNode()&&(0,n.UE)(sr)&&(he(`GetEventTarget: Context ${Rr.LogName()} tree ${Rr.m_LastActiveNavTree.id} has no focused node, ${lr?\"finding one\":\"will not find one\"}`),lr&&Rr.m_LastActiveNavTree.TakeFocus(w.D$.GAMEPAD,!0),!this.BGlobalGamepadButton(Zt)))return[void 0,Rr];Rr.m_LastActiveNavTree.GetLastFocusedNode()?Ai=Rr.m_LastActiveNavTree?.GetLastFocusedNode()?.Element:he(`GetEventTarget: Context ${Rr.LogName()} tree ${Rr.m_LastActiveNavTree.id} still has no focused node - will fall back to document.activeElement`)}return[Ai,Rr]}","GetActiveContext":"GetActiveContext(){return this.m_ActiveContext}","GetFocusNavContext":"GetFocusNavContext(){return this.IsVRGamepadUIOverlayWindow()?l.oy.WindowStore.VRGamepadUIMainWindowInstance.GetFocusNavContext():l.oy.NavigationManager.FindContextForRootWindow(this.m_BrowserWindow)}","sourceEnum":{"UNKNOWN":0,"GAMEPAD":1,"KEYBOARD_SIMULATOR":2,"MOUSE":3,"TOUCH":4,"LPAD":5,"RPAD":6}};
      const game=receiver.game,w=receiver.window;
      // Immutable creation-time tuple from the already-verified alias proof.
      // A diagnostic copy never becomes a current identity/admission proof.
      const identity=Object.freeze({source:'verified-install-proof-copy',diagnosticOnly:true,current:false,
        gamePid:proof.gamePid,gameCreated:proof.gameCreated,steamPid:proof.steamPid,steamCreated:proof.steamCreated,
        hostPid:proof.hostPid,hostCreated:proof.hostCreated,browserId:proof.browserId,
        logicalGameid64:proof.gameid64,registeredGameid64:proof.registeredGameid64,registeredAppid:proof.registeredAppid});
      // Original-call lookup records cannot identify their caller. A separate
      // owned passive activation observer reports its own callback primitives
      // without replacing or invoking Valve's original bound action)YMSTEAM"
R"YMSTEAM( callback.
      let nativeAttempted=false,nativeStatus='not-started',nativeReason='no-explicit-action';
      let nativeStart=null,nativeElapsed=null;
      const nativeCalls=[];
      const nativeStop=why=>{
        if(nativeStatus==='observing'){
          nativeStatus='stopped';
          const known=['alias-dispose','next-menu-request','event-limit','window-expired','clock-unavailable',
            'owner-or-menu-ended','observation-unavailable','installation-unavailable','trace-owner','trace-manager',
            'trace-profile','trace-arrays','trace-source','trace-documents','trace-clock'];
          nativeReason=known.includes(why)?why:'external-stop';
        }
        // Original-call and activation callback caps are independent.
        if(why!=='event-limit')activationStop(why);
      };
      const nativeLive=()=>{
        if(nativeStatus!=='observing')return false;
        try{
          const now=performance.now();
          if(!Number.isFinite(now)||now<nativeStart){nativeElapsed=null;nativeStop('clock-unavailable');return false;}
          nativeElapsed=Math.min(now-nativeStart,10000);
          if(now-nativeStart>=10000){nativeStop('window-expired');return false;}
          if(window.__ymccMenuGameAlias!==entry||entry.disposed){nativeStop('owner-or-menu-ended');return false;}
          return true;
        }catch{nativeStop('observation-unavailable');return false;}
      };
      const armNative=()=>{
        if(nativeAttempted||entry.disposed||window.__ymccMenuGameAlias!==entry)return;
        nativeAttempted=true;
        try{
          nativeStart=performance.now();
          if(!Number.isFinite(nativeStart)){nativeReason='clock-unavailable';nativeStatus='stopped';return;}
          nativeElapsed=0;nativeStatus='observing';nativeReason='original-call-window';
          armActivation();
        }catch{nativeStatus='stopped';nativeReason='clock-unavailable';}
      };
      const nativeCall=(kind,path,self,id,value,result,threw=false)=>{
        if(!nativeLive())return;
        const app=Number.isInteger(id)&&id>=-0x80000000&&id<=0xffffffff?id:null;
        const pid=Number.isInteger(value)&&value>=0&&value<=0xffffffff?value:null;
        const full=typeof id==='string'&&/^[1-9][0-9]{0,19}$/.test(id)&&BigInt(id)<=0xffffffffffffffffn?id:null;
        const row={ordinal:nativeCalls.length+1,elapsedMs:nativeElapsed,kind,path,receiverMatches:self,
          appid:kind==='state'?null:app,
          appidRole:kind==='state'?'not-applicable':app===null?'unknown':(app>>>0)===proof.appid?'logical':(app>>>0)===proof.registeredAppid?'registered':'other',
          pid:kind==='lookup'?pid:null,
          pidRole:kind!=='lookup'?'not-applicable':pid===null?'unknown':pid===proof.hostPid?'held-host':pid===proof.gamePid?'game':pid===0?'zero':'other',
          gameid64:kind==='state'?full:null,
          gameidRole:kind!=='state'?'not-applicable':full===null?'unknown':full===proof.gameid64?'logical':full===proof.registeredGameid64?'registered':'other',
          state:kind==='state'&&Number.isInteger(value)&&value>=0&&value<=5?value:null,
          outcome:threw?'threw':'returned',resultKind:threw?'throw':result===w?'held-window':result==null?'none':'other',
          arrayLength:null,heldOccurrences:null};
        // Inspect no getters/thenable or external object. Own array data slots
        // are optional diagnostic facts and never become routing permission.
        if(!threw&&kind==='list')try{
          if(Array.isArray(result)){
            const length=Object.getOwnPropertyDescriptor(result,'length');
            if(length&&'value'in length&&Number.isInteger(length.value)&&length.value>=0&&length.value<=16){
              let held=0,known=true;
              for(let n=0;n<length.value;++n){const item=Object.getOwnPropertyDescriptor(result,String(n));if(!item||!('value'in item)){known=false;break;}if(item.value===w)++held;}
              row.resultKind='array';row.arrayLength=length.value;row.heldOccurrences=known?held:null;
            }
          }
        }catch{} // Original return and original throw remain untouched.
        nativeCalls.push(Object.freeze(row));
        if(nativeCalls.length===16)nativeStop('event-limit');
      };
      const nativeSnapshot=()=>{
        nativeLive();
        return Object.freeze({schema:1,diagnosticOnly:true,scope:'existing-alias-original-calls',
          attempted:nativeAttempted,status:nativeStatus,reason:nativeReason,observedWindowMs:nativeElapsed,
          eventCount:nativeCalls.length,maxEvents:16,windowLimitMs:10000,callerCallback:'UNKNOWN',
          finalWrapperSelectionProven:false,nativeInputAcceptance:'UNKNOWN',physicalInputProven:false,
          calls:Object.freeze([...nativeCalls]),activation:activationSnapshot()});
      };
      const data=(object,key)=>{const d=object&&Object.getOwnPropertyDescriptor(object,key);return d&&'value'in d?d.value:undefined;};
      const method=(object,key)=>{
        for(let n=0;object&&n<8;++n,object=Object.getPrototypeOf(object)){
          const d=Object.getOwnPropertyDescriptor(object,key);
          if(d)return 'value'in d&&typeof d.value==='function'?d.value:null;
        }
        return null;
      };
      // Valve's independent useEffect subscription calls returned.unregister().
      // This observer never replaces/calls the original bound action callback.
      // Collect only exact held-Host events; no input/focus/state permission.
      const activationKey='__ymccMenuNativeActivationObservation';
      let activationAttempted=false,activationStatus='not-started',activationReason='no-explicit-action';
      let activationResource=null,activationSlot=null,activationRegister=null,activationApi=null;
      let activationCallbacks=0,activationIgnored=0,activationInvalid=0,activationCleaning=false;
      let activationElapsed=null;
      let activationCleanupReason='not-required';
      const activationEvents=[];
      const activationSlotIsOurs=()=>{
        try{const d=Object.getOwnPropertyDescriptor(window,activationKey);return !!d&&'value'in d&&d.value===activationSlot&&d.writable===true&&d.configurable===true&&d.enumerable===false;}catch{return false;}
      };
      const releaseActivation=()=>{
        const resource=activationResource;
        if(!resource||!resource.returned||resource.clean||activationCleaning||!resource.retryAllowed)return;
        if(typeof resource.unregister!=='function'){activationCleanupReason='unregister-unavailable';return;}
        activationCleaning=true;++resource.cleanupAttempts;
        try{
          const reply=Reflect.apply(resource.unregister,resource.handle,[]);
          // A changed asynchronous cleanup contract is quarantined, not awaited
          // as successful or used to allow another subscription. Absorb its own
          // rejection, retaining this returned token and its original receiver.
          if(reply&&(typeof reply==='object'||typeof reply==='function')){
            let then;try{then=reply.then;}catch{resource.retryAllowed=false;throw new Error('unregister-result-unavailable');}
            if(typeof then==='function'){
              resource.retryAllowed=false;Promise.resolve(reply).catch(()=>{});
              throw new Error('unregister-async-unconfirmed');
            }
          }
          // Unknown non-void returns cannot certify resource release.
          if(reply!==undefined){resource.retryAllowed=false;throw new Error('unregister-result-unconfirmed');}
          resource.clean=true;activationCleanupReason='returned';
          resource.handle=null;resource.unregister=null;
          if(activationSlotIsOurs())delete window[activationKey];
        }catch{activationCleanupReason=resource.retryAllowed?'unregister-threw':'unregister-contract-unknown';}
        finally{activationCleaning=false;}
      };
      const activationStop=why=>{
        if(activationStatus==='observing'||activationStatus==='registering'){
          activationStatus='stopped';
          const known=['alias-dispose','next-menu-request','event-limit','window-expired','clock-unavailable',
            'owner-or-menu-ended','observation-unavailable','callback-limit','activation-owner-changed')YMSTEAM"
R"YMSTEAM(];
          activationReason=known.includes(why)?why:'external-stop';
        }
        // Retry only this returned resource on existing lifecycle cleanup. A
        // failure retains the slot/token and denies a future registration.
        releaseActivation();
      };
      const activationLive=()=>{
        if(activationStatus!=='observing')return false;
        try{
          const now=performance.now();
          if(!Number.isFinite(now)||now<nativeStart){activationElapsed=null;activationStop('clock-unavailable');return false;}
          activationElapsed=Math.min(now-nativeStart,10000);
          if(now-nativeStart>=10000){activationStop('window-expired');return false;}
          if(window.__ymccMenuGameAlias!==entry||entry.disposed||!entry.current()||!activationSlotIsOurs()||
             SteamClient.Overlay!==activationApi||method(activationApi,'RegisterForOverlayActivated')!==activationRegister){activationStop('activation-owner-changed');return false;}
          return true;
        }catch{activationStop('observation-unavailable');return false;}
      };
      const observeActivation=(pid,appid,active,fourth)=>{
        if(!activationLive())return;
        try{
          ++activationCallbacks;
          const validPid=Number.isInteger(pid)&&pid>=0&&pid<=0xffffffff;
          const validApp=Number.isInteger(appid)&&appid>=-0x80000000&&appid<=0xffffffff;
          const unsigned=validApp?appid>>>0:null;
          if(!validPid||!validApp||pid!==proof.hostPid||unsigned!==proof.appid&&unsigned!==proof.registeredAppid)++activationIgnored;
          else{
            const type=value=>value===null?'null':['undefined','boolean','number','string'].includes(typeof value)?typeof value:'other';
            if(typeof active!=='boolean'||typeof fourth!=='boolean')++activationInvalid;
            activationEvents.push(Object.freeze({ordinal:activationEvents.length+1,elapsedMs:activationElapsed,
              pid,appidRaw:appid,appid:unsigned,appidRole:unsigned===proof.appid?'logical':'registered',
              active:typeof active==='boolean'?active:null,fourth:typeof fourth==='boolean'?fourth:null,
              activeType:type(active),fourthType:type(fourth)}));
          }
          if(activationCallbacks===16)activationStop('callback-limit');
        }catch{try{activationStop('observation-unavailable');}catch{}}
      };
      const armActivation=()=>{
        if(activationAttempted||activationStatus!=='not-started')return;
        try{
          activationApi=SteamClient.Overlay;activationRegister=method(activationApi,'RegisterForOverlayActivated');
          if(!activationRegister){activationStatus='unavailable';activationReason='registration-api-unavailable';return;}
          if(Object.getOwnPropertyDescriptor(window,activationKey)){
            activationStatus='blocked';activationReason='prior-subscription-or-foreign-slot';return;
          }
          activationResource={handle:null,unregister:null,returned:false,clean:false,retryAllowed:true,cleanupAttempts:0};
          activationSlot=Object.freeze({kind:'ymcc-menu-native-activation-v1',resource:activationResource});
          Object.defineProperty(window,activationKey,{value:activationSlot,writable:true,configurable:true});
          if(!activationSlotIsOurs()){activationStatus='unavailable';activationReason='observation-slot-unavailable';return;}
          activationAttempted=true;activationStatus='observing';activationReason='native-event-window';
          try{activationResource.handle=Reflect.apply(activationRegister,activationApi,[observeActivation]);}
          catch{
            activationResource.returned=true;activationResource.retryAllowed=false;
            activationStatus='stopped';activationReason='registration-threw';activationCleanupReason='registration-outcome-unknown';return;
          }
          activationResource.returned=true;
          activationResource.unregister=method(activationResource.handle,'unregister');
          if(!activationResource.unregister){
            activationStatus='stopped';activationReason='unregister-contract-unavailable';
            activationCleanupReason='unregister-unavailable';activationResource.retryAllowed=false;
            // A changed registration may return a promise instead of its owned
            // token. Consume only this API's rejection; keep cleanup UNKNOWN.
            if(activationResource.handle&&(typeof activationResource.handle==='object'||typeof activationResource.handle==='function'))
              Promise.resolve(activationResource.handle).catch(()=>{});
            return;
          }
          if(activationStatus!=='observing')releaseActivation(); // synchronous callbacks may have ended the window
        }catch{
          activationStatus='stopped';activationReason='registration-unavailable';
          if(activationAttempted)activationCleanupReason='registration-outcome-unknown';
          else if(activationSlotIsOurs())try{delete window[activationKey];}catch{}
        }
      };
      const activationSnapshot=()=>{activationLive();return Object.freeze({schema:1,diagnosticOnly:true,
        source:'steam-native-overlay-activation-subscription',attempted:activationAttempted,
        status:activationStatus,reason:activationReason,callbackReceived:activationCallbacks>0,
        matchingCallbackReceived:activationEvents.length>0,
        callbacksObserved:activationCallbacks,ignoredCallbacks:activationIgnored,invalidMatchingPayloads:activationInvalid,
        eventCount:activationEvents.length,maxCallbacks:16,windowLimitMs:10000,
        expiry:'semantic-window-checked-on-callback-or-existing-snapshot',noTimer:true,
        ownSubscriptionUnregistered:activationResource?.clean===true,
        cleanupPending:activationAttempted&&activationResource?.clean!==true,
        cleanupAttempts:activationResource?.cleanupAttempts??0,cleanupReason:activationCleanupReason,
        originalActionCallbackDelivery:'UNKNOWN',callbackStateFreshnessKnown:false,
        fourthArgumentProducerMeaning:'UNKNOWN',inputCapabilityGranted:false,physicalInputProven:false,
        observedWindowMs:activationElapsed,events:Object.freeze([...activationEvents])});};
      const activationMark=()=>{
        // Read the existing observer's primitives without advancing or cleaning it up.
        if(activationStatus!=='observing'||!activationSlotIsOurs())return;
        const elapsed=performance.now()-nativeStart,last=activationEvents[activationEvents.length-1];
        if(!(elapsed>=0&&elapsed<10000)||last&&!(last.elapsedMs>=0&&last.elapsedMs<=elapsed))return;
        return {state:last?(last.active===true?'active':last.active===false?'inactive':'invalid'):'none',
          sampleMs:Math.floor(elapsed),eventMs:last?Math.floor(last.elapsedMs):null};
      };

      const exact=(fn,key)=>typeof fn==='function'&&Function.prototype.toString.call(fn)===profile[key];
      const same=(a,b)=>!!a&&!!b&&a.value===b.value&&a.writable===b.writable&&
        a.enumerable===b.enumerable&&a.configurable===b.configurable&&'value'in a&&'value'in b;
      const counts={sourceDown:0,sourceUp:0,managerAction:0,managerTarget:0,targetReadOutsideAction:0,
        actionSourceGamepad:0,actionSourceKeyboard:0,actionSourceOther:0,actionSourceUnknown:0,
        documentVgpDown:0,documentVgpUp:0,documentTouchStart:0,documentTouchEnd:0,
        documentPointerDown:0,documentPointerUp:0,documentMouseDown:0,
        methodReturned:0,methodThrew:0,foreignThis:0,targetHeldContext:0,
        targetOtherContext:0,targetMenuDocument:0,targetOtherDocument:0,targetUnknown:0};
      let attempted=false,status='not-started',reason='no-explicit-open',events=0,startTime=null;
      let observedWindowMs=null,installationComplete=false;
      let ui=null,manager=null,context=null,source=null,sources=null,sourceItems=null,contexts=null;
      let getActive=null,getContext=null,tree=null,treeWindow=null,browser=null,docs=[];
      const hooks=[],listeners=[];
      let actionFrame=null,actionEpoch=0;
      const receiptOwner=Object.freeze({});let receiptSlot=null,receiptConsumed=false;
      const publishTerminal=()=>{
        if(!attempted||status!=='stopped'||nativeStatus==='obs)YMSTEAM"
R"YMSTEAM(erving'||receiptConsumed)return;
        try{
          const key='__ymccMenuInputTraceReceipt',d=Object.getOwnPropertyDescriptor(window,key);
          if(receiptSlot&&!d)return; // Already consumed; never resurrect an old receipt.
          if(d&&(!('value'in d)||d.value!==receiptSlot||d.writable!==true||d.configurable!==true||d.enumerable!==false))return;
          // One immutable terminal snapshot, with no manager/window/source refs.
          const value=render();Object.freeze(value.counts);Object.freeze(value);
          const next=Object.freeze({kind:'ymcc-menu-input-trace-v1',owner:receiptOwner,snapshot:value});
          Object.defineProperty(window,key,d?{...d,value:next}:{value:next,writable:true,configurable:true});
          receiptSlot=next;
        }catch{}
      };
      const nativeSource=value=>{
        if(!value||data(value,'m_NavController')!==manager)return false;
        const map=data(value,'m_rgControllers');
        // Brand check only: no controller keys, indices or device samples.
        try{Object.getOwnPropertyDescriptor(Map.prototype,'size').get.call(map);}catch{return false;}
        return ['HandleControllerInputMessages','HandleSystemKeyEvents'].every(key=>{
          const d=Object.getOwnPropertyDescriptor(value,key);
          return !!d&&'value'in d&&d.writable===false&&d.configurable===false&&
            typeof d.value==='function'&&Function.prototype.toString.call(d.value)==='function () { [native code] }';
        });
      };
      const cleanup=()=>{
        // Each successful/possibly-partial installation is retried independently.
        for(const item of listeners){
          if(item.done)continue;
          try{Reflect.apply(item.remove,item.doc,[item.type,item.listener,true]);item.done=true;}catch{}
        }
        for(let n=hooks.length-1;n>=0;--n){
          const item=hooks[n];if(item.done)continue;
          try{
            const d=Object.getOwnPropertyDescriptor(item.object,item.key);
            if(item.before?same(d,item.before):d===undefined){
              item.notInstalled=!item.wasInstalled;item.returned=true;item.done=true;continue;
            }
            if(!same(d,item.installed)){
              // A later owner is never overwritten, including its new flags.
              if(d&&'value'in d&&d.value===item.wrapper){item.foreign=true;continue;}
              item.foreign=true;item.done=true;continue;
            }
            item.wasInstalled=true;
            if(item.before)Object.defineProperty(item.object,item.key,item.before);
            else delete item.object[item.key];
            const after=Object.getOwnPropertyDescriptor(item.object,item.key);
            if(item.before?same(after,item.before):after===undefined){item.done=true;item.restored=true;item.returned=true;}
          }catch{} // One failed restoration must not skip the other three.
        }
      };
      const stop=why=>{
        if(['alias-dispose','next-menu-request','event-limit','window-expired','clock-unavailable','owner-or-menu-ended'].includes(why))nativeStop(why);
        if(status==='observing'||status==='installing'){
          if(startTime!==null){
            try{const now=performance.now();observedWindowMs=why!=='clock-unavailable'&&Number.isFinite(now)&&now>=startTime?Math.min(now-startTime,10000):null;}catch{observedWindowMs=null;}
          }
          const allowed=['alias-dispose','next-menu-request','event-limit','window-expired','clock-unavailable',
            'owner-or-menu-ended','observation-unavailable','installation-unavailable','trace-owner','trace-manager',
            'trace-profile','trace-arrays','trace-source','trace-documents','trace-clock'];
          status='stopped';reason=allowed.includes(why)?why:'external-stop';++actionEpoch;actionFrame=null;
        }
        // Never return early merely because already stopped/disposed.
        cleanup();
        publishTerminal();
      };
      const ownerCurrent=()=>{
        if(window.__ymccMenuGameAlias!==entry||entry.disposed||!entry.current()||!game.current()||
          window.SteamUIStore!==ui||ui.NavigationManager!==manager||data(ui,'m_GamepadNavigationManager')!==manager||
          method(w,'GetFocusNavContext')!==getContext||Reflect.apply(getContext,w,[])!==context||
          data(w,'m_FocusNavContext')!==context||data(context,'m_controller')!==manager||data(context,'m_bMounted')!==true||
          method(manager,'GetActiveContext')!==getActive||Reflect.apply(getActive,manager,[])!==context||
          data(manager,'m_rgAllContexts')!==contexts||!Array.isArray(contexts)||contexts.length>32)return false;
        let matches=0;
        for(let n=0;n<contexts.length;++n){const d=Object.getOwnPropertyDescriptor(contexts,String(n));if(!d||!('value'in d))return false;if(d.value===context)++matches;}
        if(matches!==1||data(manager,'m_rgGamepadInputSources')!==sources||!Array.isArray(sources)||
          sources.length!==sourceItems.length||sources.length>64)return false;
        for(let n=0;n<sourceItems.length;++n){const d=Object.getOwnPropertyDescriptor(sources,String(n));if(!d||!('value'in d)||d.value!==sourceItems[n])return false;}
        if(!nativeSource(source)||context.m_LastActiveNavTree!==tree||tree.Window!==treeWindow||
          w.BrowserWindow!==browser||treeWindow.document!==docs[0]||browser.document!==(docs[1]??docs[0]))return false;
        if(![1,2].includes(w.MenuStore.GetOpenSideMenu()))return false;
        return hooks.every(item=>same(Object.getOwnPropertyDescriptor(item.object,item.key),item.installed));
      };
      const live=()=>{
        if(status!=='observing'){cleanup();publishTerminal();return false;}
        try{
          const now=performance.now();
          if(!Number.isFinite(now)||now<startTime){stop('clock-unavailable');return false;}
          observedWindowMs=Math.min(now-startTime,10000);
          if(now-startTime>=10000){stop('window-expired');return false;}
          if(events>=32){stop('event-limit');return false;}
          if(!ownerCurrent()){stop('owner-or-menu-ended');return false;}
          return true;
        }catch{stop('observation-unavailable');return false;}
      };
      const note=(key,foreignThis=false)=>{
        if(!live())return false;
        ++events;if(foreignThis)++counts.foreignThis;else ++counts[key];
        // The final admitted callback still calls its original exactly once.
        if(events===32)stop('event-limit');
        return true;
      };
      const wrap=(object,key,label)=>{
        const before=Object.getOwnPropertyDescriptor(object,key),original=method(object,key);
        if(!exact(original,key)||(before&&(!('value'in before)||before.configurable!==true))||
          (!before&&!Object.isExtensible(object)))throw new Error('trace-profile');
        const item={object,key,before,original,wrapper:null,installed:null,done:false,restored:false,
          returned:false,notInstalled:false,wasInstalled:false,foreign:false};
        item.wrapper=function(...args){
          let observed=false,frame=null;
          let effectiveLabel=label;
          try{
            // A preparatory/read-only target lookup is never an input action.
            if(key==='GetEventTarget'&&!(actionFrame&&actionFrame.epoch===actionEpoch&&this===manager))
              effectiveLabel='targetReadOutsideAction';
            observed=note(effectiveLabel,this!==object);
            if(observed&&key==='OnButtonActionInternal'&&this===manager){
              const kind=args[2];
              if(kind===profile.sourceEnum.GAMEPAD)++counts.actionSourceGamepad;
              else if(kind===profile.sourceEnum.KEYBOARD_SIMULATOR)++counts.actionSourceKeyboard;
              else if([profile.sourceEnum.MOUSE,profile.sourceEnum.TOUCH,profile.sourceEnum.LPAD,profile.sourceEnum.RPAD].includes(kind))++counts.actionSourceOther;
              else ++counts.actionSourceUnknown;
              if(status==='observing'){frame={parent:actionFrame,epoch:actionEpoch};actionFrame=frame;}
            }
          }catch{try{stop('observation-unavailable');}catch{}}
          let value;
          try{
          try{value=Reflect.apply(original,this,args);}
          catch(error){try{i)YMSTEAM"
R"YMSTEAM(f(observed)++counts.methodThrew;live();}catch{}throw error;}
          // Diagnostic result inspection is isolated from the original return.
          // Never await/assimilate it, read then, or replace an original throw.
          try{
            if(observed){
              ++counts.methodReturned;
              if(effectiveLabel==='managerTarget'&&this===manager){
                try{
                  if(!Array.isArray(value))++counts.targetUnknown;
                  else{
                    if(value[1]===context)++counts.targetHeldContext;else ++counts.targetOtherContext;
                    const target=value[0];
                    if(target==null)++counts.targetUnknown;
                    else if(docs.includes(target.ownerDocument))++counts.targetMenuDocument;
                    else ++counts.targetOtherDocument;
                  }
                }catch{++counts.targetUnknown;} // e.g. a throwing result getter.
              }
            }
            live();
          }catch{}
          return value;
          }finally{
            // Nested action returns/throws cannot leak a ticket into a read.
            try{if(frame&&actionFrame===frame)actionFrame=frame.epoch===actionEpoch?frame.parent:null;}catch{}
          }
        };
        item.installed={value:item.wrapper,writable:true,enumerable:before?.enumerable??false,configurable:true};
        hooks.push(item); // Record before defineProperty: even partial throws clean up.
        Object.defineProperty(object,key,item.installed);
        if(!same(Object.getOwnPropertyDescriptor(object,key),item.installed))throw new Error('trace-install');
        item.wasInstalled=true;
      };
      const start=()=>{
        if(attempted)return;
        attempted=true;status='installing';reason='qualifying';
        try{
          if(window.__ymccMenuGameAlias!==entry||!entry.current()||!game.current()||entry.disposed)
            throw new Error('trace-owner');
          ui=window.SteamUIStore;manager=ui?.NavigationManager;
          if(!manager||data(ui,'m_GamepadNavigationManager')!==manager)throw new Error('trace-manager');
          getContext=method(w,'GetFocusNavContext');getActive=method(manager,'GetActiveContext');
          if(!exact(getContext,'GetFocusNavContext')||!exact(getActive,'GetActiveContext'))throw new Error('trace-profile');
          context=Reflect.apply(getContext,w,[]);contexts=data(manager,'m_rgAllContexts');
          sources=data(manager,'m_rgGamepadInputSources');
          if(!context||!Array.isArray(contexts)||contexts.length>32||!Array.isArray(sources)||sources.length>64)
            throw new Error('trace-arrays');
          sourceItems=[];const matches=[];
          for(let n=0;n<sources.length;++n){
            const d=Object.getOwnPropertyDescriptor(sources,String(n));
            if(!d||!('value'in d))throw new Error('trace-arrays');
            sourceItems.push(d.value);if(nativeSource(d.value))matches.push(d.value);
          }
          if(matches.length!==1)throw new Error('trace-source');source=matches[0];
          // Only existing held menu/navigation windows; no popup inventory.
          tree=context.m_LastActiveNavTree;treeWindow=tree?.Window;browser=w.BrowserWindow;
          if(!treeWindow||!browser||!treeWindow.document||!browser.document)throw new Error('trace-documents');
          docs=[treeWindow.document];if(browser.document!==docs[0])docs.push(browser.document);
          if(docs.length>2||docs.some(doc=>!doc||doc.defaultView!==treeWindow&&doc.defaultView!==browser))
            throw new Error('trace-documents');
          if(!ownerCurrent())throw new Error('trace-owner');
          wrap(source,'OnButtonDown','sourceDown');wrap(source,'OnButtonUp','sourceUp');
          wrap(manager,'OnButtonActionInternal','managerAction');wrap(manager,'GetEventTarget','managerTarget');
          const eventsByName=[['vgp_onbuttondown','documentVgpDown'],['vgp_onbuttonup','documentVgpUp'],
            ['touchstart','documentTouchStart'],['touchend','documentTouchEnd'],
            ['pointerdown','documentPointerDown'],['pointerup','documentPointerUp'],['mousedown','documentMouseDown']];
          for(const doc of docs){
            const add=method(doc,'addEventListener'),remove=method(doc,'removeEventListener');
            if(!add||!remove||!Function.prototype.toString.call(add).includes('[native code]')||
              !Function.prototype.toString.call(remove).includes('[native code]'))throw new Error('trace-documents');
            for(const [type,label]of eventsByName){
              const listener=()=>{try{note(label);}catch{try{stop('observation-unavailable');}catch{}}};
              const item={doc,type,listener,remove,done:false};listeners.push(item);
              Reflect.apply(add,doc,[type,listener,{capture:true,passive:true}]);
            }
          }
          if(!ownerCurrent())throw new Error('trace-owner');
          startTime=performance.now();if(!Number.isFinite(startTime)){startTime=null;throw new Error('trace-clock');}
          observedWindowMs=0;installationComplete=true;
          status='observing';reason='passive-window-open';
        }catch(error){
          // Only our fixed locally-created error message selects an enum.
          const known=['trace-owner','trace-manager','trace-profile','trace-arrays','trace-source','trace-documents','trace-clock'];
          let why='installation-unavailable';try{if(known.includes(error?.message))why=error.message;}catch{}
          stop(why);
        }
      };
      const render=()=>{
        const cleanupPending=hooks.some(item=>!item.done)||listeners.some(item=>!item.done);
        const observationState=!attempted?'not-attempted':status==='observing'?'installed-observation':'invalidated';
        return {schema:1,diagnosticOnly:true,scope:'qualified-alias-menu-window',identity,
          status:cleanupPending&&status!=='observing'?'cleanup-pending':observationState,observationState,reason,
          cleanupState:status==='observing'?'owned-observation':cleanupPending?'cleanup-pending':hooks.length||listeners.length?'returned':'not-installed',
          physicalInputProven:false,sourceEntryObserved:counts.sourceDown+counts.sourceUp>0,
          managerEntryObserved:counts.managerAction+counts.managerTarget>0,
          documentEventObserved:counts.documentVgpDown+counts.documentVgpUp+counts.documentTouchStart+
            counts.documentTouchEnd+counts.documentPointerDown+counts.documentPointerUp+counts.documentMouseDown>0,
          // Zero at these observation points never establishes non-delivery.
          deliveryEvidence:'UNKNOWN',hardwareDelivery:'UNKNOWN',zeroCountMeaning:'UNKNOWN',
          attempted,installationComplete,observedWindowMs,eventCount:events,maxEvents:32,windowLimitMs:10000,documentCount:docs.length,
          counts:{...counts},nativeRoute:nativeSnapshot(),methodHookCount:hooks.length,listenerCount:listeners.length,
          restoredMethodCount:hooks.filter(item=>item.restored).length,
          returnedMethodCount:hooks.filter(item=>item.returned).length,
          notInstalledMethodCount:hooks.filter(item=>item.notInstalled).length,
          newerMethodOwnerPreservedCount:hooks.filter(item=>item.foreign).length,
          methodCleanupPending:hooks.some(item=>!item.done),listenerCleanupPending:listeners.some(item=>!item.done)};
      };
      const snapshot=()=>{live();return render();};
      const acknowledge=record=>{if(record===receiptSlot&&record.owner===receiptOwner)receiptConsumed=true;};
      const ownsReceipt=record=>record===receiptSlot&&record.owner===receiptOwner;
      return Object.freeze({start,stop,snapshot,acknowledge,ownsReceipt,armNative,nativeCall,activationMark});
    };
    const projectMenuGameInputTrace = (receiver, target, phase, opened=false) => {
      try{
        const dataTraceField=(object,key)=>{const d=object&&Object.getOwnPropertyDescriptor(object,key);return d&&'value'in d?d.value:undefined;};
        const entry=receiver?.game?.entry,d=entry&&Object.getOwnPropertyDescriptor(entry,'menuInputTrace');
        const trace=d&&'value'in d?d.value:null;
        // End before another request's original method-prof)YMSTEAM"
R"YMSTEAM(ile check. Never
        // misclassify our temporary GetEventTarget wrapper as a Valve update.
        if(phase==='before'){
          if(request.operation!=='menu.inspect'&&entry)delete entry.popupActivationPending;
          trace?.stop('next-menu-request');if(request.operation!=='menu.inspect')trace?.armNative?.();
        }
        if(opened)trace?.start();
        if(trace)target.inputTrace=trace.snapshot();
        // A native close/destroy can retire an alias before the next request.
        // Drain its one terminal primitive snapshot only on an existing receipt.
        const key='__ymccMenuInputTraceReceipt',slot=Object.getOwnPropertyDescriptor(window,key),record=slot&&'value'in slot?slot.value:null;
        if(record&&Object.isFrozen(record)&&Object.keys(record).length===3&&
          dataTraceField(record,'kind')==='ymcc-menu-input-trace-v1'){
          const last=dataTraceField(record,'snapshot');
          if(last&&Object.isFrozen(last)&&dataTraceField(last,'schema')===1&&dataTraceField(last,'physicalInputProven')===false){
            // Separate a previous alias from the current receiver's snapshot.
            if(!trace?.ownsReceipt(record))target.previousInputTrace=Object.freeze({...last,history:true,current:false});
            const currentSlot=Object.getOwnPropertyDescriptor(window,key);
            if(slot.writable===true&&slot.configurable===true&&slot.enumerable===false&&currentSlot&&
              currentSlot.value===record&&currentSlot.writable===true&&currentSlot.configurable===true&&currentSlot.enumerable===false){
              delete window[key];trace?.acknowledge(record);
            }
          }
        }
      }catch{} // No diagnostic failure may gate or replay a functional key.
    };

    const installMenuGameAlias = (receiver, proof, qamDeadline) => {
      const strictQam=qamDeadline!==null;
      const old=window.__ymccMenuGameAlias;
      const retire=()=>{
        if(!old)return;
        if(strictQam&&old.lastState>0&&old.current?.()){
          // Steam may hide the old menu without another SetOverlayState call.
          let hidden=false;
          try{hidden=old.hiddenForHandoff?.()===true;}catch{}
          if(!hidden)fail('steam-qam-other-alias-active');
          if(!receiver.game.current())fail('steam-menu-game-window-changed');
          if(!receiver.game.qamCompositionCurrent())fail('steam-qam-game-composition-unconfirmed');
          if(window.__ymccMenuGameAlias!==old)fail('steam-qam-other-alias-active');
        }
        qamDeadline?.();
        mutated=true;old.dispose?.(!strictQam);
      };
      if(proof.gameid64===proof.registeredGameid64){retire();return null;}
      const w=receiver.window,game=receiver.game,api=SteamClient.Overlay,store=window.overlayStore,map=store?.m_mapBrowserInfo;
      let uniqueHostRequired=strictQam;
      const cacheCurrent=(checkUniqueHost=false)=>{
        if(window.overlayStore!==store||store?.m_mapBrowserInfo!==map||typeof map?.values!=='function'||map.size>16)return false;
        let r,rows=0;
        for(const row of map.values()){
          if(++rows>16)return false;
          if(row?.m_gameID!==proof.registeredGameid64){
            // WindowStore is keyed by PID. A different GameID on this host
            // revokes the strict alias just like a conflicting native row.
            if((uniqueHostRequired||checkUniqueHost)&&row?.m_unPID===proof.hostPid)return false;
            continue;
          }
          if(r)return false;
          r=row;
        }
        if(!r)return false;
        return r.m_unPID===proof.hostPid&&r.m_nBrowserID===proof.browserId&&r.m_unAppID===proof.registeredAppid&&r.m_eBrowserType===0&&r.m_eUIMode===4;
      };
      if(!cacheCurrent())fail('steam-menu-game-native-cache-changed');
      if(old?.inputLookupVersion===2 && old.window===w && old.logical===game.logical && old.registered===game.registered && old.reuse(strictQam))return old;
      retire();
      const own=Object.getOwnPropertyDescriptor(api,'SetOverlayState'),destroyOwn=Object.getOwnPropertyDescriptor(w,'Destroy');
      if(typeof own?.value!=='function'||(!own.writable&&!own.configurable)||typeof w.Destroy!=='function'||
         (destroyOwn&&(!('value' in destroyOwn)||(!destroyOwn.writable&&!destroyOwn.configurable))))
        fail('steam-menu-game-alias-api-immutable');
      const original=api.SetOverlayState,originalDestroy=w.Destroy;
      const windows=window.SteamUIStore?.WindowStore;
      const lookupOwn=Object.getOwnPropertyDescriptor(windows,'GetOverlayInstance');
      const listOwn=Object.getOwnPropertyDescriptor(windows,'GetOverlayInstances');
      const lookup=windows.GetOverlayInstance,list=windows.GetOverlayInstances;
      const replaceable=d=>!d?Object.isExtensible(windows):'value' in d&&(d.writable||d.configurable);
      if(typeof lookup!=='function'||typeof list!=='function'||!replaceable(lookupOwn)||!replaceable(listOwn))
        fail('steam-menu-game-input-lookup-immutable');
      const menuStore=w.MenuStore;
      const entry={window:w,logical:game.logical,registered:game.registered,lastState:null,activated:menuStore.GetOpenSideMenu()!==0,disposed:false,failed:false};
      entry.inputLookupVersion=2;
      // An already-open menu can outlive this alias during re-login. Its
      // bounded close observer may recognize the restored original, no other API.
      if(game.background)entry.restoredOverlay=fn=>entry.disposed&&fn===original;
      entry.current=(checkUniqueHost=false)=>!entry.disposed && SteamClient.Overlay===api && api.SetOverlayState===entry.wrapper &&
        window.SteamUIStore?.WindowStore===windows&&windows.GetOverlayInstance===entry.lookup&&
        windows.GetOverlayInstances===entry.list&&game.current()&&cacheCurrent(checkUniqueHost);
      entry.sideMenuOpen=()=>{
        const owned=()=>window.__ymccMenuGameAlias===entry&&!entry.disposed&&w.MenuStore===menuStore;
        if(!owned())return false;
        const menu=menuStore.GetOpenSideMenu();
        return (menu===1||menu===2)&&entry.current(true)&&owned();
      };
      entry.reuse=locked=>{
        if(!entry.current(locked))return false;
        // A Home alias reused by locked QAM keeps this guard until it retires.
        if(locked)uniqueHostRequired=true;
        return true;
      };
      // The strict successor needs this read even when Home installed the old alias.
      entry.hiddenForHandoff=()=>{
        if(w.MenuStore!==menuStore||menuStore.GetOpenSideMenu()!==0)return false;
        const cs=w.CompositionStateStore;
        return cs?.GetCompositionState?.()===0&&cs.GetOverridingComposition?.()===null&&
          cs.ComputeOverallMinimumRequestedComposition?.()===0&&entry.current(true)&&
          menuStore.GetOpenSideMenu()===0&&w.MenuStore===menuStore&&w.CompositionStateStore===cs&&
          entry.lastState===2&&window.__ymccMenuGameAlias===entry;
      };
      let inputTrace=null;
      try{inputTrace=createMenuGameInputTrace(entry,receiver,proof);entry.menuInputTrace=inputTrace;}catch{}
      const noteNative=(kind,path,self,id,value,result,threw=false)=>{
        try{inputTrace?.nativeCall(kind,path,self,id,value,result,threw);}catch{}
      };
      const logicalApp=id=>Number.isInteger(id)&&id>=-0x80000000&&id<=0xffffffff&&(id>>>0)===proof.appid;
      // Native-focus and system-key consumers use browser AppID/PID, not the
      // composition GameID. Preserve every original result and original throw.
      // Singular aliases only this exact held Host; never gamePID or PID0.
      entry.lookup=function(id,pid,...rest){
        let result;
        try{result=lookup.call(this,id,pid,...rest);}
        catch(error){noteNative('lookup','original',this===windows,id,pid,null,true);throw error;}
        noteNative('lookup','original',this===windows,id,pid,result);
        if(result!=null||this!==windows||!logicalApp(id)||pid!==proof.hostPid)return result;
        try{
          if(!entry.current()){entry.dispose(false);return result;}
          let registered;
          try{registered=lookup.call(this,proof.registeredAppid,pid,...rest);}
          catch(error){noteNative('lookup','registered-fallback',this===windows,proof.registeredA)YMSTEAM"
R"YMSTEAM(ppid,pid,null,true);throw error;}
          noteNative('lookup','registered-fallback',this===windows,proof.registeredAppid,pid,registered);
          if(!entry.current()){entry.dispose(false);return result;}
          return registered===w?w:result;
        }catch{return result;}
      };
      // The plural original registered set must be exactly [w]. Never filter,
      // choose a first Host, cache a returned array or replace a nonempty set.
      entry.list=function(id,...rest){
        let result;
        try{result=list.call(this,id,...rest);}
        catch(error){noteNative('list','original',this===windows,id,null,null,true);throw error;}
        noteNative('list','original',this===windows,id,null,result);
        if(!Array.isArray(result)||result.length!==0||this!==windows||!logicalApp(id))return result;
        try{
          if(!entry.current()){entry.dispose(false);return result;}
          let registered;
          try{registered=list.call(this,proof.registeredAppid,...rest);}
          catch(error){noteNative('list','registered-fallback',this===windows,proof.registeredAppid,null,null,true);throw error;}
          noteNative('list','registered-fallback',this===windows,proof.registeredAppid,null,registered);
          if(!entry.current()){entry.dispose(false);return result;}
          return Array.isArray(registered)&&registered.length===1&&registered[0]===w?registered:result;
        }catch{return result;}
      };
      entry.submit=state=>{
        if(!entry.current()||![0,2].includes(state))return false;
        if(entry.failed||entry.lastState===state)return false;
        try{const result=original.call(api,entry.registered,state);noteNative('state','alias-submit',true,entry.registered,state,result);entry.lastState=state;if(state>0)entry.activated=true;return true;}
        catch{noteNative('state','alias-submit',true,entry.registered,state,null,true);entry.failed=true;return false;}
      };
      entry.dispose=release=>{
        delete entry.popupActivationPending;
        try{inputTrace?.stop('alias-dispose');}catch{} // Also retry cleanup on repeated dispose.
        if(entry.disposed)return;entry.disposed=true;
        // Release only this still-unique registered host. Overview/running may
        // already be retired; a new/duplicate host never inherits this write.
        try{
        if(release&&api.SetOverlayState===entry.wrapper&&entry.lastState!==null&&entry.lastState!==0&&cacheCurrent()&&
           game.registrationUncontested()&&
           window.settingsStore?.m_CMInterface?.steamid?.GetAccountID?.()===proof.account&&
           window.SteamUIStore?.WindowStore?.GetInstanceForPID?.(proof.hostPid)===w){
          try{original.call(api,entry.registered,0);}catch{}
        }
        }catch{} // Release diagnostics cannot prevent ownership cleanup.
        // Each restoration is independent and never replaces a newer owner.
        try{if(windows.GetOverlayInstance===entry.lookup){if(lookupOwn)Object.defineProperty(windows,'GetOverlayInstance',lookupOwn);else delete windows.GetOverlayInstance;}}catch{}
        try{if(windows.GetOverlayInstances===entry.list){if(listOwn)Object.defineProperty(windows,'GetOverlayInstances',listOwn);else delete windows.GetOverlayInstances;}}catch{}
        try{if(api.SetOverlayState===entry.wrapper)Object.defineProperty(api,'SetOverlayState',own);}catch{}
        try{if(w.Destroy===entry.destroy){if(destroyOwn)Object.defineProperty(w,'Destroy',destroyOwn);else delete w.Destroy;}}catch{}
        if(window.__ymccMenuGameAlias===entry)delete window.__ymccMenuGameAlias;
      };
      entry.wrapper=function(id,state,...rest){
        let result;
        try{result=original.call(this,id,state,...rest);}
        catch(error){noteNative('state','original',this===api,id,state,null,true);throw error;}
        noteNative('state','original',this===api,id,state,result);
        try{
          // A lost card may invalidate the alias while its proved
          // foreground menu is still open. Retire the alias, not the menu.
          if(!entry.current()){
            const handled=game.background&&(game.background.protecting(w)||id===entry.registered&&state===0);
            entry.dispose(!handled);return result;
          }
          // Non-separate Steam windows share MainRunningAppID. Another game's
          // composition can therefore use our logical ID. Mirror only the
          // proven window's own current requested composition, never that
          // other window's close/keyboard/screensaver state. These are Valve's
          // pure original reads; no new subscription or composition request.
          if(id!==entry.logical&&id!==w.MainRunningApp?.gameid)return result;
          const menu=w.MenuStore.GetOpenSideMenu();
          // A shared Steam screensaver/opaque request may arrive after this
          // window's side menu has closed. End our menu-only ownership here;
          // never mirror that fullscreen state into the game's registration.
          if(menu===0&&entry.activated){entry.submit(0);entry.dispose(false);return result;}
          if(![1,2].includes(menu)||state!==2)return result;
          const cs=w.CompositionStateStore;
          if(typeof cs?.ComputeOverallMinimumRequestedComposition!=='function'||
             typeof cs.GetOverridingComposition!=='function')return result;
          const desired=cs.GetOverridingComposition()??cs.ComputeOverallMinimumRequestedComposition();
          if(state!==desired)return result;
          entry.submit(state);
        }catch{try{entry.dispose(false);}catch{}} // Alias bookkeeping never changes the original API result.
        return result;
      };
      entry.destroy=function(...args){try{entry.dispose(true);}catch{}return originalDestroy.apply(this,args);};
      qamDeadline?.();
      mutated=true;
      try{
        Object.defineProperty(api,'SetOverlayState',{...own,value:entry.wrapper});
        if(destroyOwn)Object.defineProperty(w,'Destroy',{...destroyOwn,value:entry.destroy});else w.Destroy=entry.destroy;
        Object.defineProperty(windows,'GetOverlayInstance',lookupOwn?{...lookupOwn,value:entry.lookup}:{value:entry.lookup,writable:true,configurable:true});
        Object.defineProperty(windows,'GetOverlayInstances',listOwn?{...listOwn,value:entry.list}:{value:entry.list,writable:true,configurable:true});
        if(w.Destroy!==entry.destroy||!entry.current())throw new Error('alias-installation-changed');
      }catch{entry.dispose(false);fail('steam-menu-game-input-lookup-immutable');}
      window.__ymccMenuGameAlias=entry;
      if(strictQam)retireUnsentQamAlias=()=>{
        const unused=()=>window.__ymccSteamLiveBusy===token&&window.__ymccMenuGameAlias===entry&&
          !entry.disposed&&!entry.activated&&!entry.failed&&entry.lastState===null;
        // Use the original store even if its receiver slot was replaced.
        // A read can run Steam code, so confirm ownership again afterwards.
        if(unused()&&menuStore.GetOpenSideMenu()===0&&unused())entry.dispose(false);
      };
      return entry;
    };

    // The native caller pins the elected foreground game, Steam, and this exact
    // overlay host until the request ends. IDs alone never authorize routing.
    // Two *different* games, not two registrations of the same game. Native
    // proved the foreground host and excluded the older native browser by
    // birth. Neither a remaining Running entry nor the peer can receive a key.
    const backgroundMenuScope=(proof,peer,rows,ui,windows,store,isApp)=>{
      const id=peer.appid,reg=proof.registeredAppid;
      const matches=(r,p,app,game)=>r?.m_unPID===p.hostPid&&r.m_nBrowserID===p.browserId&&
        r.m_unAppID===app&&r.m_gameID===game&&r.m_eBrowserType===0&&r.m_eUIMode===4;
      const held=r=>matches(r,proof,reg,proof.registeredGameid64);
      const excluded=r=>matches(r,peer,id,peer.gameid64);
      if(!Array.isArray(rows)||rows.length!==2||!rows.some(r=>r?.unPID===peer.hostPid&&r.nBrowserID===peer.browserId&&
         r.appID===id&&r.gameID===peer.gameid64&&r.eBrowserType===0&&r.eUIMode===4))fail('steam-menu-game-background-changed');
      const cache=window.overlayStore?.m_ma)YMSTEAM"
R"YMSTEAM(pBrowserInfo,focus=window.FocusedAppWindowStore;
      const registered=()=>{
        if(!cache||window.overlayStore?.m_mapBrowserInfo!==cache||cache.size!==2)return false;
        let first=false,second=false;
        for(const row of cache.values()){if(held(row))first=true;else if(excluded(row))second=true;else return false;}
        return first&&second;
      };
      const remaining=list=>Array.isArray(list)&&list.length===1&&isApp(list[0],id);
      const focused=()=>{
        if(!focus||window.FocusedAppWindowStore!==focus||!isApp(focus.GetFocusedOverlayAppID?.(),reg))return false;
        const pid=focus.GetFocusedOverlayPID?.(),active=focus.GetFocusedAppID?.();
        return (pid===0||pid===proof.hostPid)&&(active===769||isApp(active,reg));
      };
      const idlePeer=prior=>prior&&prior!==windows.GamepadUIMainWindowInstance&&windows.GetInstanceForPID(peer.hostPid)===prior&&
        prior.IsGamepadUIOverlayWindow?.()===true&&prior.IsAnyVRWindow?.()===false&&prior.BrowserWindow?.closed===false&&
        excluded(prior.params?.browserInfo)&&prior.BrowserWindow.browserInfo===prior.params.browserInfo&&
        prior.MenuStore?.GetOpenSideMenu?.()===0&&!prior.GetShowingGlobalModal?.()&&
        !prior.VirtualKeyboardManager?.IsShowingVirtualKeyboard?.Value&&prior.CompositionStateStore?.GetOverridingComposition?.()==null;
      const owner=w=>{
        const active=w.MainRunningAppID,card=w.MainRunningApp;
        if(isApp(active,id))return w.BUseSeparateOverlayWindows?.()===false&&card===store.m_mapApps.get(id)&&
          card?.appid===id&&card.gameid===peer.gameid64;
        // Steam's own per-window getter uses the registered ID. A base
        // registration need not have its own library overview.
        return isApp(active,reg)&&w.BUseSeparateOverlayWindows?.()===true&&
          (card==null||isApp(card.appid,reg)&&card.gameid===proof.registeredGameid64);
      };
      // When the foreground shortcut disappears, the shared getter returns
      // the other game. Use Steam's separate-window branch on this window
      // only, for this opening. No edits to the app store, list or prototype.
      const key=Symbol.for('ymcc.menu.separate.receiver.v1');
      const activeLease=w=>w.BUseSeparateOverlayWindows?.[key];
      const beforeButton=(w,m)=>{
        const name='BUseSeparateOverlayWindows',original=w[name],prior=activeLease(w);
        if(prior)return prior.current(w,m)?()=>{}:null;
        const own=Object.getOwnPropertyDescriptor(w,name);
        if(typeof original!=='function'||(own?!('value' in own)||!own.writable&&!own.configurable:!Object.isExtensible(w)))return null;
        const browser=w.BrowserWindow,doc=browser?.document,info=w.params?.browserInfo;
        const symbol=Object.getOwnPropertySymbols(m).find(k=>k.description==='mobx administration');
        const admin=symbol&&m[symbol],value=admin?.target_===m&&admin.values_?.get('m_eOpenSideMenu');
        if(!doc||typeof value?.observe_!=='function')return null;
        let off,offVisibility,retired=false;
        // A reconnect may replace the SteamID object during this opening.
        // This presentation-only lease still needs the same numeric account.
        // Pre-dispatch ownership separately pins the live account object.
        const current=(win,menu)=>!retired&&win===w&&menu===m&&w.MenuStore===m&&w[name]===separate&&
          w.BrowserWindow===browser&&browser.closed===false&&browser.document===doc&&browser.browserInfo===info&&
          w.params?.browserInfo===info&&held(info)&&window.SteamUIStore===ui&&ui.WindowStore===windows&&
          window.appStore===store&&window.settingsStore?.m_CMInterface?.steamid?.GetAccountID?.()===proof.account&&
          ui.GetShowingLockScreen?.()===false&&registered()&&focused();
        const local=()=>remaining(ui.m_runningAppIDs)&&current(w,m)&&windows.GetInstanceForPID(proof.hostPid)===w&&
          w.LocationPathName==='/apprunning'&&!w.GetShowingGlobalModal?.()&&!w.VirtualKeyboardManager?.IsShowingVirtualKeyboard?.Value;
        function separate(...args){
          if(this===w)try{if(local())return true;}catch{}
          return Reflect.apply(original,this,args);
        }
        const release=()=>{
          if(retired)return;retired=true;
          try{off?.();}catch{}
          try{offVisibility?.();}catch{}
          try{browser.removeEventListener?.('pagehide',release);}catch{}
          try{if(Object.getOwnPropertyDescriptor(w,name)?.value===separate){
            if(own)Object.defineProperty(w,name,own);else Reflect.deleteProperty(w,name);
          }}catch{}
        };
        // The menu flag closes before Valve's exit animation. Its last
        // composition must still belong to this receiver, not the peer.
        // Follow only a live visibility request, never guess its duration.
        const settle=()=>{
          if(retired)return;
          try{
            if([1,2].includes(m.GetOpenSideMenu()))return;
            if(m.m_cSideMenuExtendedVisibilityRequests>0&&current(w,m)){
              offVisibility??=admin.values_.get('m_cSideMenuExtendedVisibilityRequests')?.observe_(onClose,false);
              if(typeof offVisibility==='function')return;
            }
          }catch{}
          release();
        };
        const onClose=change=>{if(change.newValue===0)Promise.resolve().then(settle);};
        try{
          separate[key]={current,local};
          off=value.observe_(onClose,false);
          if(typeof off!=='function')return null;
          browser.addEventListener?.('pagehide',release,{once:true});
          Object.defineProperty(w,name,own?{...own,value:separate}:{value:separate,writable:true,configurable:true});
          if(current(w,m))return invoked=>invoked?settle():release();
        }catch{}
        release();return null;
      };
      const protecting=w=>activeLease(w)?.local()===true&&[1,2].includes(w.MenuStore.GetOpenSideMenu());
      return {registered,remaining,focused,idlePeer,owner,beforeButton,protecting};
    };
    const menuGameReceiver = async (handler, proof, trace, restoreMissing = false, qamDeadline = null, observationOnly = false, existingOnly = false, olderBrowser = undefined) => {
      const strictQam=qamDeadline!==null;
      const uint32 = v => Number.isInteger(v) && v > 0 && v <= 0xffffffff;
      const decimal = v => typeof v === 'string' && /^[1-9][0-9]{0,19}$/.test(v) && BigInt(v) <= 0xffffffffffffffffn;
      if (!proof || proof.version !== 1 ||
          !['appid','account','gamePid','steamPid','hostPid','browserId','registeredAppid'].every(k=>uint32(proof[k])) ||
          !['gameid64','gameCreated','steamCreated','hostCreated','registeredGameid64'].every(k=>decimal(proof[k])) ||
          new Set([proof.gamePid,proof.steamPid,proof.hostPid]).size !== 3)
        fail('steam-menu-game-witness-invalid');
      const full=BigInt(proof.gameid64), appid=proof.appid, registered=BigInt(proof.registeredGameid64);
      const shortcut=full>>32n===BigInt(appid) && (full&0xffffffffn)===0x02000000n;
      const native=appid<=0xffffff && full===BigInt(appid);
      const exact=proof.registeredAppid===appid && registered===full;
      const short=shortcut && registered===BigInt(appid) &&
        (proof.registeredAppid===appid || proof.registeredAppid===(appid&0xffffff));
      const base=shortcut && proof.registeredAppid<=0xffffff && registered===BigInt(proof.registeredAppid);
      // A shortcut may keep a base-game overlay after losing its Running
      // row. Only the tracked, held button route may use the two ID roles.
      const splitBase=strictQam&&base&&appid>0xffffff&&proof.registeredAppid!==769&&
        !existingOnly&&!observationOnly&&request.operation==='menu.button';
      const stoppedHome=strictQam&&request.menu==='main';
      // Two instances can register the same full shortcut. Native verified
      // the foreground host, plus another registration for a different PID.
      // This second tuple is exclusion evidence only, never a key target.
      const background=request.menuGameBackgroundBrowser;
      const other=request.menuGameOtherBrowser;
      if(background!==undefined&&(!strictQam||!shortcut||!(exact||splitBase)||exis)YMSTEAM"
R"YMSTEAM(tingOnly||observationOnly||
         request.operation!=='menu.button'||olderBrowser!==undefined||other!==undefined||!background||
         !uint32(background.appid)||background.appid>0xffffff||[769,413080,413090,appid,proof.registeredAppid].includes(background.appid)||
         background.gameid64!==String(background.appid)||!uint32(background.browserId)||background.browserId===proof.browserId||
         !uint32(background.hostPid)||[proof.gamePid,proof.steamPid,proof.hostPid].includes(background.hostPid)))
        fail('steam-menu-game-witness-invalid');
      if(other!==undefined&&(!strictQam||!shortcut||!exact||existingOnly||observationOnly||
         request.operation!=='menu.button'||olderBrowser!==undefined||!other||typeof other!=='object'||
         !uint32(other.gamePid)||!uint32(other.hostPid)||!uint32(other.browserId)||other.browserId===proof.browserId||
         new Set([proof.hostPid,proof.gamePid,proof.steamPid,other.hostPid,other.gamePid]).size!==5))
        fail('steam-menu-game-witness-invalid');
      if(stoppedHome&&(!shortcut||!(exact||splitBase)||existingOnly||observationOnly))
        fail('steam-menu-game-witness-invalid');
      const heldShortcut=strictQam&&native&&(registered>>32n)===BigInt(proof.registeredAppid)&&
        (registered&0xffffffffn)===0x02000000n;
      if ((!shortcut&&!native)||(!exact&&!short&&!base&&!heldShortcut))fail('steam-menu-gameid-invalid');
      if(existingOnly&&(!strictQam||!exact||('__ymccMenuGameAlias' in window)))
        fail('steam-menu-game-existing-receiver-unconfirmed');
      const olderHasAppid=olderBrowser!=null&&Object.hasOwn(olderBrowser,'registeredAppid');
      const olderAppid=olderHasAppid?olderBrowser.registeredAppid:proof.registeredAppid;
      const nativeHome=olderBrowser!==undefined&&native&&exact&&request.operation==='menu.button'&&
        request.menu==='main'&&handler==='OnHomeButtonPressed'&&request.qamRoute===undefined;
      if(olderBrowser!==undefined&&(!(strictQam||nativeHome)||existingOnly||observationOnly||!(exact||(short&&appid>0xffffff))||
         !olderBrowser||typeof olderBrowser!=='object'||Array.isArray(olderBrowser)||Object.keys(olderBrowser).length!==(olderHasAppid?4:3)||
         (olderHasAppid&&(!short||!uint32(olderAppid)||olderAppid===proof.registeredAppid||
           (olderAppid!==appid&&olderAppid!==(appid&0xffffff))))||
         !uint32(olderBrowser.hostPid)||[proof.gamePid,proof.steamPid,proof.hostPid].includes(olderBrowser.hostPid)||
         !uint32(olderBrowser.browserId)||olderBrowser.browserId===proof.browserId||!decimal(olderBrowser.hostCreated)||
         BigInt(olderBrowser.hostCreated)<BigInt(proof.steamCreated)||BigInt(olderBrowser.hostCreated)>=BigInt(proof.gameCreated)))
        fail('steam-menu-game-older-browser-witness-invalid');
      const ui=window.SteamUIStore,windows=ui?.WindowStore,appStore=window.appStore;
      let apps=appStore?.m_mapApps;
      const mapUnpublished=strictQam&&appStore!=null&&apps==null;
      const account=window.settingsStore?.m_CMInterface?.steamid;
      const lookupOverviewIn=map=>map?.get?.(appid)||map?.get?.(appid|0);
      const lookupOverview=()=>lookupOverviewIn(apps);
      let overview=lookupOverview();
      const isApp=(id,expected=appid)=>Number.isInteger(id)&&id>=-0x80000000&&id<=0xffffffff&&(id>>>0)===expected;
      let registeredAliasBeforeRead=false;
      const aliasUncontested=(allowUnpublished=false)=>{
        if(proof.registeredAppid===appid)return true;
        const running=ui?.m_runningAppIDs;
        return window.SteamUIStore===ui&&((allowUnpublished&&running==null)||
          Array.isArray(running)&&running.length<=32&&!running.some(id=>isApp(id,proof.registeredAppid)));
      };
      // The registered browser ID may be a base app ID. Do not mirror menu
      // state to it if Steam is also running that app independently.
      const registrationUncontested=()=>registeredAliasBeforeRead?aliasUncontested():!base||exact||short||(
        window.SteamUIStore===ui&&Array.isArray(ui?.m_runningAppIDs)&&
        !ui.m_runningAppIDs.some(id=>Number.isInteger(id)&&(id>>>0)===proof.registeredAppid));
      // Record only the first failed, already-evaluated preflight predicate.
      // Later ownership checks use the same reads without changing action stage.
      let contextFailure=null;
      const rejectedContext=(leaf,diagnose)=>{if(diagnose)contextFailure=leaf;return false;};
      let unpublishedIdentityField=null;
      let runningListUnpublished=false;
      const runningListAvailable=diagnose=>{
        const list=ui?.m_runningAppIDs;
        if(Array.isArray(list))return true;
        if(diagnose)runningListUnpublished=list==null;
        return rejectedContext('menu-game-running-list',diagnose);
      };
      const accountCurrent=(diagnose=false)=>(account!=null||rejectedContext('menu-game-account-object',diagnose)) &&
        (window.settingsStore?.m_CMInterface?.steamid===account||rejectedContext('menu-game-account-binding',diagnose)) &&
        (account.GetAccountID?.()===proof.account||rejectedContext('menu-game-account-id',diagnose));
      const recordGamePreflight=preflight=>{
        trace.preflight=preflight;
        menuTarget={routing:trace,buttonDispatch:'not-invoked'};
      };
      let displayStatusUnpublished=false;
      const displayRunning=diagnose=>{
        const value=overview?.local_per_client_data?.display_status;
        if([1,4].includes(value))return true;
        if(diagnose&&value===11&&shortcut&&request.operation==='menu.button'&&request.menu==='main'&&!stoppedHome){
          // Home checks the exact overview before its browser read. Preserve
          // the refusal so Native can correlate it with the original inspect.
          stage='menu-game-display-status';
          recordGamePreflight({afterNativeBrowserRead:false,displayStatus:value});
          fail('steam-menu-game-running-unpublished');
        }
        if(diagnose&&strictQam){
          // Distinguish a missing field from explicit stopped or malformed data.
          displayStatusUnpublished=value==null;
          recordGamePreflight({afterNativeBrowserRead:true,displayStatus:Number.isInteger(value)&&value>=0&&value<=0xffffffff?value:null});
        }
        return rejectedContext('menu-game-display-status',diagnose);
      };
      // Only strict pre-read can tolerate unpublished fields or the already
      // bound registration alias. Neither is identity at the dispatch gate.
      const overviewIdentityCurrent=(diagnose,allowPending)=>{
        if(overview==null&&allowPending){
          // A held route may span publication in its existing read. Unknown
          // stores are not Running proof; the same owner must publish both.
          if(mapUnpublished&&apps==null){
            const running=ui?.m_runningAppIDs;
            return running==null?restoreMissing&&!existingOnly&&!observationOnly:
              Array.isArray(running)&&running.length<=32&&running.some(id=>isApp(id));
          }
          return typeof apps?.get==='function'&&apps.get(appid)==null&&apps.get(appid|0)==null;
        }
        const id=overview?.gameid;
        if(id!==proof.gameid64&&!(allowPending&&id==null)){
          if(allowPending&&strictQam&&!exact&&(short||base)&&id===proof.registeredGameid64&&isApp(overview.appid)){
            const type=overview.app_type;
            // An unpublished list may reach the existing read, but only a
            // published, uncontested list can pass the dispatch check.
            if(Number.isInteger(type)&&type>=-0x80000000&&type<=0xffffffff&&(type&0x40000000)!==0&&aliasUncontested(true)){
              registeredAliasBeforeRead=true;
              return true;
            }
          }
          if(diagnose&&strictQam){
            const overviewFullIdState=overview==null?'overview-unpublished':id==null?'gameid-unpublished':
              id===proof.registeredGameid64?'registered-alias':typeof id==='string'?'other-string':'non-string';
            recordGamePreflight({afterNativeBrowserRead:!allowPending,overviewFullIdState});
          }
          return rejectedContext('menu-game-full-id',diagnose);
        }
        const app=overview?.)YMSTEAM"
R"YMSTEAM(appid;
        if(!(allowPending&&app==null)){
          if(!Number.isInteger(app)){
            if(strictQam&&diagnose&&!allowPending&&app==null)unpublishedIdentityField='appid';
            return rejectedContext('menu-game-appid-type',diagnose);
          }
          if((app>>>0)!==appid)return rejectedContext('menu-game-appid',diagnose);
        }
        const type=overview?.app_type;
        if(allowPending&&type==null)return true;
        if(strictQam&&diagnose&&!allowPending&&type==null)unpublishedIdentityField='app_type';
        return (Number.isInteger(type)||rejectedContext('menu-game-app-type',diagnose))&&
          (((type&0x40000000)!==0)===shortcut||rejectedContext('menu-game-app-kind',diagnose));
      };
      const overviewStoreCurrent=()=>{
        const owner=window.appStore;
        return (!strictQam||owner===appStore)&&owner?.m_mapApps===apps;
      };
      const overviewCurrent=(diagnose=false,requireRunning=true)=>(overviewStoreCurrent()||rejectedContext('menu-game-app-store',diagnose)) &&
        (!mapUnpublished||ui?.GetShowingLockScreen?.()===false||rejectedContext('menu-game-lock-screen',diagnose)) &&
        (lookupOverview()===overview||rejectedContext('menu-game-overview-binding',diagnose)) &&
        (!(apps?.get?.(appid)&&apps?.get?.(appid|0)&&apps.get(appid)!==apps.get(appid|0))||rejectedContext('menu-game-overview-alias',diagnose)) &&
        overviewIdentityCurrent(diagnose,!requireRunning) &&
        (!requireRunning||displayRunning(diagnose) &&
         runningListAvailable(diagnose) &&
         (ui.m_runningAppIDs.some(id=>Number.isInteger(id)&&(id>>>0)===appid)||rejectedContext('menu-game-running-app',diagnose)) &&
         (!existingOnly||ui.m_runningAppIDs.length<=32&&ui.m_runningAppIDs.filter(id=>isApp(id)).length===1||rejectedContext('menu-game-running-ambiguous',diagnose)) &&
         (registrationUncontested()||rejectedContext('menu-game-registered-app-running',diagnose)));
      if(!accountCurrent(true)||!heldShortcut&&!overviewCurrent(true,!strictQam)){
        stage=contextFailure||'menu-game-original-alias';fail('steam-menu-game-context-changed');
      }
      // An expired read must not keep the shared live slot busy for the next gesture.
      qamDeadline?.();
      let rows;
      try{
        rows=await bounded(SteamClient.Overlay.GetOverlayBrowserInfo(),qamDeadline);
      }catch(error){
        if(error?.reason==='live-timeout')qamDeadline?.();
        throw error;
      }
      qamDeadline?.();
      const readRegistration=()=>{
        if(!Array.isArray(rows)||rows.length>16)return {reason:'steam-menu-game-registration-invalid'};
        let same=rows.filter(r=>r?.gameID===proof.registeredGameid64),excludedOlder=false;
        // Native holds the older process for this action. Only its exact row
        // can be excluded; this is not a second permitted receiver.
        if(same.length===2&&olderBrowser!==undefined){
          const remaining=same.filter(r=>!(r.unPID===olderBrowser.hostPid&&r.nBrowserID===olderBrowser.browserId&&
            r.appID===olderAppid&&r.eBrowserType===0&&r.eUIMode===4));
          if(remaining.length===1){same=remaining;excludedOlder=true;}
        }
        if(other!==undefined){
          if(rows.length!==2||same.length!==2)return {reason:'steam-menu-game-registration-changed'};
          same=same.filter(r=>!(r.unPID===other.hostPid&&r.nBrowserID===other.browserId&&
            r.appID===proof.registeredAppid&&r.eBrowserType===0&&r.eUIMode===4));
        }
        if(same.length!==1)return {reason:'steam-menu-game-registration-ambiguous'};
        const row=same[0];
        if(row.unPID!==proof.hostPid || row.nBrowserID!==proof.browserId || row.appID!==proof.registeredAppid || row.eBrowserType!==0 || row.eUIMode!==4)
          return {reason:'steam-menu-game-registration-changed'};
        // WindowStore selects the receiver by host PID, not GameID. A second
        // registration on that host makes this otherwise exact row ambiguous.
        if((strictQam||nativeHome)&&rows.some(other=>other!==row&&other?.unPID===proof.hostPid))
          return {reason:'steam-menu-game-registration-host-conflict'};
        return {row,excludedOlder};
      };
      // If the other game already exited, the single-host route still has
      // to qualify the original row. A replacement peer is not accepted.
      const peer=background&&rows?.length!==1?backgroundMenuScope(proof,background,rows,ui,windows,appStore,isApp):null;
      const listVacant=list=>peer?peer.remaining(list):Array.isArray(list)&&!list.length;
      // The existing read may overlap an original Steam overview publication.
      // Never infer Running from an overlay row, alias, or a display status of 11.
      let mapRepublished=false, heldOverviewReadback=null;
      const refuseGameContext=()=>{
        if(strictQam&&stage==='menu-game-display-status'&&trace.preflight?.displayStatus===11)
          fail('steam-menu-game-running-unpublished');
        fail('steam-menu-game-context-changed');
      };
      const refuseOverviewReadback=()=>{
        stage=heldOverviewReadback.stage;refuseGameContext();
      };
      if(strictQam&&!heldShortcut){
        let currentOverview=false;
        if(window.SteamUIStore===ui&&ui.WindowStore===windows&&accountCurrent(true)){
          if(window.appStore===appStore){
            // Repin once after the original asynchronous read. The store owner,
            // full game identity and original receiver still have to match.
            const published=appStore?.m_mapApps;
            mapRepublished=published!==apps;
            apps=published;
            overview=lookupOverview();
            currentOverview=overviewCurrent(true);
          }else rejectedContext('menu-game-app-store',true);
        }
        if(!currentOverview){
          // A map that published during the browser read already passed the
          // Overview checks above. The same held receiver can confirm its list.
          const unpublishedRunning=(exact||short&&appid>0xffffff)&&restoreMissing&&!observationOnly&&!existingOnly&&
            contextFailure==='menu-game-running-list'&&runningListUnpublished;
          const unpublishedIdentity=unpublishedIdentityField&&restoreMissing&&!observationOnly&&!existingOnly;
          if(unpublishedRunning)recordGamePreflight({afterNativeBrowserRead:true,runningListUnpublished:true});
          if(unpublishedIdentity)recordGamePreflight({afterNativeBrowserRead:true,overviewIdentityField:unpublishedIdentityField});
          // A stale UI can publish the Overview and Running list separately.
          // Do not treat a present but malformed/foreign field as absence.
          let surfaceGap=null;
          if((exact||splitBase)&&!observationOnly&&request.operation==='menu.button'&&
             (request.qamRoute==='game'&&request.menu==='quick-access'||(splitBase||peer)&&stoppedHome)&&
             olderBrowser===undefined&&!other&&Array.isArray(rows)&&(rows.length===1||peer)){
            let card;
            if(contextFailure==='menu-game-running-app')card='list-pending';
            else if(contextFailure==='menu-game-full-id'&&trace.preflight?.overviewFullIdState==='overview-unpublished'&&
                    typeof apps?.get==='function')card='absent';
            else if(contextFailure==='menu-game-display-status'){
              if(displayStatusUnpublished)card='status-pending';
              else if(trace.preflight?.displayStatus===11&&(existingOnly||native||splitBase||peer))card='stopped';
            }
            if(card)try{
              const empty=ui.m_runningAppIDs;
              if(listVacant(empty)&&(!peer||card==='stopped'&&peer.registered()&&peer.focused())){
                // If navigation still names the main window after wake,
                // look up only the registered host, never a fallback window.
                const prior=ui.ActiveWindowInstance;
                const pending=(splitBase||peer)&&card==='stopped'&&
                  (prior==null||prior===windows.GamepadUIMainWindowInstance||peer?.idlePeer(prior)===true);
                const active=pending?windows.GetOverlayInstance?.(proof.registeredAppid,pro)YMSTEAM"
R"YMSTEAM(of.hostPid):prior;
                const info=active?.params?.browserInfo;
                if(active!==windows.GamepadUIMainWindowInstance&&info?.m_unPID===proof.hostPid&&
                   info.m_nBrowserID===proof.browserId&&info.m_gameID===proof.registeredGameid64&&info.m_unAppID===proof.registeredAppid){
                  const browser=active.BrowserWindow,doc=browser?.document;
                  if(doc&&browser.closed===false&&browser.browserInfo===info){
                    surfaceGap={card,empty,active,browser,doc,info,pending,prior};
                    if(card==='list-pending')recordGamePreflight({afterNativeBrowserRead:true,runningListEmpty:true});
                  }
                }
              }
            }catch{} // Optional witness; original publication checks still apply.
            if(splitBase&&card&&!surfaceGap)trace.wakeOverlayRefusal='registered-surface-unconfirmed';
          }
          let observed;
          if(surfaceGap||contextFailure==='menu-game-display-status'||contextFailure==='menu-game-full-id'||unpublishedRunning||unpublishedIdentity){
            try{observed=readRegistration();trace.preflight.browserRegistration=observed.reason??'held-tuple-only';}
            catch{trace.preflight.browserRegistration='unknown';}
          }
          const unpublishedId=contextFailure==='menu-game-full-id'&&
            ['overview-unpublished','gameid-unpublished'].includes(trace.preflight?.overviewFullIdState);
          // A proved old row does not invalidate the selected row. The existing
          // receiver must still witness publication; its presence is not Running.
          const existingStatusPending=existingOnly&&contextFailure==='menu-game-display-status'&&displayStatusUnpublished;
          if(!observationOnly&&observed?.row&&(existingStatusPending||surfaceGap||
             stoppedHome&&contextFailure==='menu-game-display-status'&&trace.preflight?.displayStatus===11||restoreMissing&&
             (contextFailure==='menu-game-display-status'||unpublishedId||unpublishedRunning||unpublishedIdentity)))
            heldOverviewReadback={...observed,stage:contextFailure,surfaceGap,identityField:unpublishedIdentity?unpublishedIdentityField:null};
          else{stage=contextFailure||'menu-game-ui-generation';refuseGameContext();}
        }
      }
      const {row,excludedOlder,reason:registrationFailure}=heldOverviewReadback??readRegistration();
      if(registrationFailure)fail(registrationFailure);
      let stoppedReceiverCurrent=null,heldSurfaceCurrent=null,dormantAlias=null;
      const ownersCurrent=()=>window.SteamUIStore===ui && ui.WindowStore===windows && accountCurrent() &&
        (heldShortcut?ui.GetShowingLockScreen?.()===false:stoppedReceiverCurrent?stoppedReceiverCurrent():overviewCurrent());
      const compositionOverrideCurrent=(override,running)=>override==null||override===0||isApp(override)||
        isApp(override,proof.registeredAppid)&&Array.isArray(running)&&!running.some(id=>isApp(id,proof.registeredAppid));
      const compositionCurrent=w=>{
        const running=w.MainRunningApp,override=running?.shortcut_override_appid;
        return isApp(w.MainRunningAppID)&&running===overview&&running?.gameid===proof.gameid64&&
          compositionOverrideCurrent(override,ui.m_runningAppIDs)&&
          (!existingOnly||override==null||override===0||isApp(override));
      };
      // The native tracker and the exact Type2 host command identify the same
      // game process, not the same library row. Use only the existing shortcut
      // receiver with its own current composition; never synthesize Running.
      const heldShortcutRunning=runs=>{
        if(!Array.isArray(runs)||runs.length>32)return false;
        const count=runs.length;
        if(count<2)return count===0||isApp(runs[0])||isApp(runs[0],proof.registeredAppid);
        // Other games can run without owning this receiver. Require one
        // occurrence of one identity role; do not merge two live roles.
        const seen=new Set();let matches=0;
        for(let i=0;i<count;++i){
          const id=runs[i];
          if(!Number.isInteger(id)||id< -0x80000000||id>0xffffffff||!id)return false;
          const normalized=id>>>0;
          if(seen.has(normalized))return false;
          seen.add(normalized);
          if(normalized===appid||normalized===proof.registeredAppid)++matches;
        }
        return runs.length===count&&matches===1;
      };
      const heldCompositionCurrent=w=>{
        if(stoppedReceiverCurrent)return stoppedReceiverCurrent();
        if(!heldShortcut)return compositionCurrent(w);
        const owner=w.MainRunningApp,running=ui.m_runningAppIDs;
        if(!owner||owner!==shortcutOwner||!isApp(w.MainRunningAppID,proof.registeredAppid)||
           !isApp(owner.appid,proof.registeredAppid)||owner.gameid!==proof.registeredGameid64||
           !Number.isInteger(owner.app_type)||(owner.app_type&0x40000000)===0||
           !(owner.shortcut_override_appid==null||owner.shortcut_override_appid===0||isApp(owner.shortcut_override_appid,proof.registeredAppid)))return false;
        return heldShortcutRunning(running);
      };
      const assertComposition=w=>{
        if((strictQam||nativeHome)&&!heldCompositionCurrent(w)){stage='menu-game-composition-owner';fail('steam-qam-game-composition-unconfirmed');}
      };
      const pinRepublishedOverview=()=>{
        if(window.appStore!==appStore)fail('steam-menu-game-window-changed');
        const published=appStore?.m_mapApps,entry=lookupOverviewIn(published);
        if(published===apps&&entry===overview)return false;
        qamDeadline();
        apps=published;overview=entry;
        return true;
      };
      const lookup=windows?.GetInstanceForPID;
      const sameWindowLookup=()=>window.SteamUIStore===ui&&ui.WindowStore===windows&&windows.GetInstanceForPID===lookup;
      if(heldOverviewReadback){
        // Only the held receiver can witness publication on this edge.
        if(typeof lookup!=='function'||window.appStore!==appStore||!accountCurrent()||
           ui.GetShowingLockScreen?.()!==false||!sameWindowLookup())refuseOverviewReadback();
        qamDeadline();
      }
      let w=lookup==null?undefined:Reflect.apply(lookup,windows,[proof.hostPid]);
      let receiverPublished=false;
      const data=(object,key)=>object&&Object.getOwnPropertyDescriptor(object,key)?.value;
      // Neither handoff may toggle a menu that another input just opened.
      // Pin only for the one queued publication, never across gestures.
      const holdMenuInput=target=>{
        const params=target.params,info=params?.browserInfo,menu=target.MenuStore;
        const side=menu?.GetOpenSideMenu?.(),home=data(target,'m_flLastHomePressMS'),quick=data(target,'m_flLastQuickAccessPressMS');
        if(!info||target.BrowserWindow?.browserInfo!==info||(side!==0&&side!==2))refuseOverviewReadback();
        return ()=>target.params===params&&params.browserInfo===info&&target.BrowserWindow?.browserInfo===info&&
          target.MenuStore===menu&&menu.GetOpenSideMenu()===side&&data(target,'m_flLastHomePressMS')===home&&
          data(target,'m_flLastQuickAccessPressMS')===quick;
      };
      const gap=heldOverviewReadback?.surfaceGap;
      let pendingFocus=gap?.pending;
      if(gap&&w==null){
        // The active gamepad surface may precede its PID index by a queued
        // publication. One microtask, no timer, IPC or constructor. Never
        // accept another window or renew the original gesture deadline.
        const inputCurrent=holdMenuInput(gap.active);
        await Promise.resolve();
        qamDeadline();
        if(!sameWindowLookup()||!accountCurrent()||!overviewStoreCurrent()||ui.GetShowingLockScreen?.()!==false||
           ui.ActiveWindowInstance!==gap.active||ui.m_runningAppIDs!==gap.empty||!listVacant(gap.empty)||
           gap.active===windows.GamepadUIMainWindowInstance||gap.info.m_unPID!==proof.hostPid||
           gap.info.m_nBrowserID!==proof.browserId||gap.active.BrowserWindow!==gap.browser||gap.browser.document!==gap.doc||!inputCurrent())
          refuseOverviewReadback();
        w=Reflect.apply(lookup,windows,[proof.hostPid]);
)YMSTEAM"
R"YMSTEAM(        qamDeadline();
        if(w!==gap.active||!sameWindowLookup()||!inputCurrent())refuseOverviewReadback();
        receiverPublished=true;
      }
      if(gap&&w!==gap.active)refuseOverviewReadback();
      if((excludedOlder||other)&&!w)fail('steam-menu-game-window-changed');
      const lateRunningReceiver=w==null&&exact&&restoreMissing&&!existingOnly&&
        heldOverviewReadback?.stage==='menu-game-display-status'&&trace.preflight?.displayStatus===11;
      if(heldOverviewReadback&&(!sameWindowLookup()||(w==null&&!lateRunningReceiver)))refuseOverviewReadback();
      // Even a lookup that has not found the held host can publish its Overview.
      // New publication without a receiver only permits the existing second lookup.
      const pinLookupOverview=()=>{
        const republished=pinRepublishedOverview();
        if(republished&&!sameWindowLookup())fail('steam-menu-game-window-changed');
        return republished;
      };
      let overviewRepublishedAtLookup=typeof lookup==='function'&&strictQam&&restoreMissing&&!heldShortcut&&!observationOnly&&pinLookupOverview();
      // Steam can publish fields in place, without swapping the map or row.
      // An observable getter returning a different value is not that proof.
      const ownRunningList=()=>Object.getOwnPropertyDescriptor(ui,'m_runningAppIDs')?.value;
      const validHeldRunningList=list=>{
        if(!Array.isArray(list)||list.length>32)return false;
        const count=list.length,ids=new Set();
        for(let i=0;i<count;++i){
          const id=Object.getOwnPropertyDescriptor(list,i)?.value;
          if(!Number.isInteger(id)||id< -0x80000000||id>0xffffffff||!id)return false;
          const normalized=id>>>0;
          if(ids.has(normalized))return false;
          ids.add(normalized);
        }
        return list.length===count&&ids.has(appid)&&(proof.registeredAppid===appid||!ids.has(proof.registeredAppid));
      };
      let heldRunningList=null;
      const publishedDisplayRunning=()=>[1,4].includes(data(data(overview,'local_per_client_data'),'display_status'));
      const existingStatusReadback=existingOnly&&heldOverviewReadback!==null;
      const recoveredIdentityFieldCurrent=()=>{
        const field=heldOverviewReadback?.identityField;
        if(!field)return true;
        // Only actual publication on the held Overview qualifies this edge.
        const value=overview&&Object.getOwnPropertyDescriptor(overview,field)?.value;
        return field==='appid'?isApp(value):Number.isInteger(value)&&value>=-0x80000000&&value<=0xffffffff&&
          (((value&0x40000000)!==0)===shortcut);
      };
      if(heldOverviewReadback?.stage==='menu-game-running-list'){
        heldRunningList=ownRunningList();
        if(!validHeldRunningList(heldRunningList))refuseOverviewReadback();
      }else if(heldOverviewReadback?.identityField){
        if(!recoveredIdentityFieldCurrent())refuseOverviewReadback();
      }else if(heldOverviewReadback&&!overviewRepublishedAtLookup){
        const published=heldOverviewReadback.stage==='menu-game-full-id'?
          data(overview,'gameid')===proof.gameid64:
          publishedDisplayRunning();
        if(!published||(gap&&ui.m_runningAppIDs===gap.empty&&listVacant(gap.empty))){
          // A valid tracked Type2 with status 11 keeps its original wake path.
          // Anything weaker needs the independent active surface proof below.
          const stoppedShortcut=strictQam&&(restoreMissing||stoppedHome)&&!existingOnly&&!observationOnly&&exact&&shortcut&&
            heldOverviewReadback.stage==='menu-game-display-status'&&trace.preflight?.displayStatus===11;
          if(!stoppedShortcut&&!gap)refuseOverviewReadback();
          // Preserve the first failed check on the existing per-gesture receipt.
          const rejectOverlay=reason=>{trace.wakeOverlayRefusal??=reason;return false;};
          const excludedPair=rows.length===2&&(excludedOlder||other);
          if(!w||!excludedPair&&!(peer&&gap)&&(olderBrowser!==undefined||rows.length!==1)){
            rejectOverlay(!w?'receiver-missing':'ambiguous-browser');
            refuseOverviewReadback();
          }
          const empty=ui.m_runningAppIDs,owner=overview,local=owner?.local_per_client_data;
          if(!listVacant(empty)||gap&&gap.empty!==empty){
            rejectOverlay('running-list-not-empty');
            refuseOverviewReadback();
          }
          const menu=w.MenuStore;
          if(!menu||typeof menu.GetOpenSideMenu!=='function'){
            rejectOverlay('menu-missing');
            refuseOverviewReadback();
          }
          // The shared gamepad window derives both owner getters from the
          // empty list. A partial or conflicting owner still vetoes the key.
          const shared=w.MainRunningApp===undefined&&w.MainRunningAppID===undefined;
          const sameOwner=()=>peer?peer.owner(w):shared?w.BUseSeparateOverlayWindows?.()===false&&
            w.MainRunningApp===undefined&&w.MainRunningAppID===undefined:compositionCurrent(w);
          if(gap){
            const {browser,doc,info}=gap;
            const cache=window.overlayStore?.m_mapBrowserInfo,focus=window.FocusedAppWindowStore;
            // A previously opened, now stopped shortcut can still own our
            // Running hooks. Retire only that exact inactive owner, after
            // verifying the entire receiver below, without a display write.
            const old=splitBase&&window.__ymccMenuGameAlias;
            if(old?.window===w&&old.logical===proof.gameid64&&old.registered===proof.registeredGameid64&&
               old.inputLookupVersion===2&&!old.disposed&&!old.popupActivationPending&&
               old.wrapper===SteamClient.Overlay.SetOverlayState&&old.lookup===windows.GetOverlayInstance&&
               old.list===windows.GetOverlayInstances&&old.destroy===w.Destroy&&old.current()===false)dormantAlias=old;
            // No lookup by app alone, no creation, alias, fallback to Big
            // Picture or fabricated Overview. PID zero is normal on Win5:
            // the exact host is independently held and the cache is unique.
            heldSurfaceCurrent=()=>{
              if(w.BrowserWindow!==browser||browser.closed!==false||browser.document!==doc||
                 browser.browserInfo!==info||w.params?.browserInfo!==info||w.LocationPathName!=='/apprunning'||
                 w.GetShowingGlobalModal?.()||w.VirtualKeyboardManager?.IsShowingVirtualKeyboard?.Value||
                 w.CompositionStateStore?.GetOverridingComposition?.()!=null)return false;
              if(!focus||window.FocusedAppWindowStore!==focus||!isApp(focus.GetFocusedOverlayAppID?.(),proof.registeredAppid))return false;
              const pid=focus.GetFocusedOverlayPID?.(),active=focus.GetFocusedAppID?.();
              if((pid!==0&&pid!==proof.hostPid)||(active!=null&&active!==769&&!isApp(active,proof.registeredAppid)))return false;
              if(peer)return peer.registered()&&peer.focused();
              if(!cache||cache!==window.overlayStore?.m_mapBrowserInfo||cache.size!==1)return false;
              const cached=cache.values().next().value;
              return cached?.m_unPID===proof.hostPid&&cached.m_nBrowserID===proof.browserId&&
                cached.m_gameID===proof.registeredGameid64&&cached.m_unAppID===proof.registeredAppid&&
                cached.m_eBrowserType===0&&cached.m_eUIMode===4;
            };
          }
          const cardCurrent=()=>{
            if(gap?.card==='absent')return overviewStoreCurrent()&&apps.get(appid)==null&&apps.get(appid|0)==null;
            if(overview!==owner||!overviewCurrent(false,false)||!overviewIdentityCurrent(false,false)||
               owner.local_per_client_data!==local)return false;
            if(gap&&!compositionOverrideCurrent(owner.shortcut_override_appid,empty))return false;
            const status=local?.display_status;
            return gap?.card==='status-pending'?status==null:gap?.card==='list-pending'?status===1||status===4:status===11;
          };
          stoppedReceiverCurrent=()=>{
            if(!listVacant(empty)||ui.m_runningAppIDs!==empty)return rejectOverlay('running-list-changed');
   )YMSTEAM"
R"YMSTEAM(         if(heldSurfaceCurrent&&!heldSurfaceCurrent())return rejectOverlay('held-surface-changed');
            if(!cardCurrent())return rejectOverlay('card-changed');
            if('__ymccMenuGameAlias' in window&&(!dormantAlias||window.__ymccMenuGameAlias!==dormantAlias))
              return rejectOverlay('alias-present');
            if(w.BHasMenus?.()!==true)return rejectOverlay('menus-disabled');
            if(ui.GetShowingLockScreen?.()!==false)return rejectOverlay('lock-or-unknown');
            if(w.IsAnyVRWindow?.()!==false)return rejectOverlay('vr-or-unknown');
            if(!sameOwner())return rejectOverlay('owner-changed');
            const active=ui.ActiveWindowInstance;
            if(active!==w&&!(pendingFocus&&active===gap.prior))return rejectOverlay('not-active');
            if(w.MenuStore!==menu)return rejectOverlay('menu-changed');
            return listVacant(empty)&&ui.m_runningAppIDs===empty||rejectOverlay('running-list-changed');
          };
          if(!stoppedReceiverCurrent()){
            // A held game can get its navigation context just after the PID
            // lookup. Let Steam finish that queued activation; never select
            // it here, wait for another game, or turn a new opening into a close.
            if(gap||stoppedHome||trace.wakeOverlayRefusal!=='not-active'||rows.length!==1||
               request.qamRoute!=='game'||w.LocationPathName!=='/apprunning')refuseOverviewReadback();
            const active=ui.ActiveWindowInstance,browser=w.BrowserWindow,doc=browser?.document;
            if((active!=null&&active!==windows.GamepadUIMainWindowInstance)||!doc||browser.closed!==false||
               menu.GetOpenSideMenu()!==0)refuseOverviewReadback();
            const inputCurrent=holdMenuInput(w);
            await Promise.resolve();
            qamDeadline();
            if(!sameWindowLookup()||!accountCurrent()||w.BrowserWindow!==browser||browser.closed!==false||
               browser.document!==doc||w.LocationPathName!=='/apprunning'||w.GetShowingGlobalModal?.()||
               w.VirtualKeyboardManager?.IsShowingVirtualKeyboard?.Value||!inputCurrent()||
               !stoppedReceiverCurrent())refuseOverviewReadback();
            delete trace.wakeOverlayRefusal;
            trace.wakeActivationHandoff='same-active-receiver';
          }
          if(gap)trace.overlayFallback={card:gap.card,existingOnly,...(splitBase?{registration:'base'}:{})};
        }
      }
      if(lateRunningReceiver){
        // A wake can publish Running during the first lookup, just before
        // the held host gets its receiver. Never create a window on this path.
        heldRunningList=ownRunningList();
        if(!Array.isArray(heldRunningList)||heldRunningList.length!==1||!isApp(data(heldRunningList,0))||!publishedDisplayRunning()||
           !ownersCurrent()||ui.GetShowingLockScreen?.()!==false||!sameWindowLookup())refuseOverviewReadback();
        qamDeadline();
        w=Reflect.apply(lookup,windows,[proof.hostPid]);
        qamDeadline();
        if(w==null||!sameWindowLookup())refuseOverviewReadback();
        // The same lookup can publish both the receiver and its final card.
        // Keep the original running list and verify the receiver against that card.
        overviewRepublishedAtLookup=pinLookupOverview()||overviewRepublishedAtLookup;
        if(!ownersCurrent()||ownRunningList()!==heldRunningList||!publishedDisplayRunning())refuseOverviewReadback();
        receiverPublished=true;
      }
      if(w==null&&restoreMissing&&heldShortcut){
        // The exact Type2 host is already held. Observe its receiver once
        // more, but never reconstruct its UI from the native tracker ID.
        qamDeadline();
        if(typeof lookup!=='function'||!ownersCurrent()||!sameWindowLookup())fail('steam-menu-game-window-changed');
        qamDeadline();
        w=Reflect.apply(lookup,windows,[proof.hostPid]);
        qamDeadline();
        if(w==null||!ownersCurrent()||!sameWindowLookup())fail('steam-menu-game-window-changed');
        receiverPublished=true;
      }
      const shortcutOwner=heldShortcut?w?.MainRunningApp:null;
      if(w==null&&restoreMissing&&!heldShortcut){
        const assertCreationComposition=()=>{
          if(!strictQam)return;
          const running=ui.m_runningAppIDs;
          // Without a receiver Steam's sole running app must be this game.
          // Its override may use the same verified alias as a live receiver.
          if(!Array.isArray(running)||running.length!==1||!isApp(running[0])||
             !compositionOverrideCurrent(overview.shortcut_override_appid,running)){
            stage='menu-game-composition-owner';fail('steam-qam-game-composition-unconfirmed');
          }
        };
        // Steam can retain a native overlay registration and its cached row
        // without a WindowStore receiver. Use only the original per-browser
        // creation handler, never the global overlay or JS-context rebuild.
        const store=window.overlayStore, cache=store?.m_mapBrowserInfo, create=windows?.OnOverlayBrowserCreated;
        const main=windows?.GamepadUIMainWindowInstance;
        // Valve's constructor uses the live main mode, not the overlay cache's mode.
        if(ui.MainInstanceUIMode!==4||store?.m_eUIMode!==4||store.m_bVRMode!==false||!main||main.IsAnyVRWindow?.()!==false||
           windows.BHasVRMainWindow?.()!==false||ui.GetShowingLockScreen?.()!==false)
          fail('steam-menu-game-overlay-repair-unavailable');
        const cacheReady=Number.isInteger(cache?.size)&&cache.size>=1&&cache.size<=16&&typeof cache.values==='function';
        if(!cacheReady&&(!strictQam||!(cache==null||cache.size===0)))fail('steam-menu-game-overlay-repair-unavailable');
        const canCreate=cacheReady&&typeof create==='function'&&rows.filter(r=>r?.unPID===proof.hostPid).length===1&&
           [row.nScreenWidth,row.nScreenHeight].every(x=>Number.isInteger(x)&&x>0&&x<=32768)&&
           Number.isFinite(row.flDisplayScale)&&row.flDisplayScale>0&&row.flDisplayScale<=8;
        if(!strictQam&&!canCreate)fail('steam-menu-game-overlay-repair-unavailable');
        const cachedRows=cacheReady?Array.from(cache.values()):[];
        const cached=cachedRows.filter(r=>r?.m_unPID===proof.hostPid);
        const matches=r=>r?.m_unPID===proof.hostPid&&r.m_nBrowserID===proof.browserId&&
          r.m_unAppID===proof.registeredAppid&&r.m_gameID===proof.registeredGameid64&&r.m_eBrowserType===0&&r.m_eUIMode===4;
        const repairContextCurrent=()=>ownersCurrent()&&window.overlayStore===store&&store.m_mapBrowserInfo===cache&&
           store.m_eUIMode===4&&store.m_bVRMode===false&&windows.GamepadUIMainWindowInstance===main&&
           windows.OnOverlayBrowserCreated===create&&ui.GetShowingLockScreen?.()===false;
        const needsCache=cacheReady&&(cached.length!==1||!matches(cached[0]));
        // Unrelated rows allow observing a late receiver, never reconstruction.
        // A split identity must also publish its own cache row to use an alias.
        const unrelatedCache=needsCache&&strictQam&&cached.length===0&&cachedRows.length===cache.size&&
           !cachedRows.some(r=>r?.m_gameID===proof.registeredGameid64);
        if((needsCache&&!unrelatedCache)||!repairContextCurrent()||
           (!strictQam&&windows.GetInstanceForPID(proof.hostPid)!=null)||ui.MainInstanceUIMode!==4)
          fail('steam-menu-game-overlay-repair-context-changed');
        if(strictQam){
          // An original receiver does not need YMCC's reconstruction inputs.
          // The same held host and live composition still have to validate below.
          if(typeof lookup!=='function'||!sameWindowLookup())fail('steam-menu-game-window-changed');
          w=Reflect.apply(lookup,windows,[proof.hostPid]);
          if(!sameWindowLookup())fail('steam-menu-game-window-changed');
          receiverPublished=w!=null;
          if(!receiverPublished&&overviewRepublishedAtLookup)fail('steam-menu-game-overlay-repair-context-changed');
          if(receiverPublished)overviewRepublishedAtLookup=pinLookupOverview()||overviewRepublishedAtLookup;
          if(unrelatedCache){
            )YMSTEAM"
R"YMSTEAM(if(!receiverPublished||!repairContextCurrent()||!Number.isInteger(cache.size)||cache.size<0||cache.size>16)
              fail('steam-menu-game-overlay-repair-context-changed');
            // A receiver published by this lookup can also publish its row.
            // Recheck only the relaxed path, rejecting any conflicting row.
            const published=Array.from(cache.values());
            const relevant=published.filter(r=>r?.m_unPID===proof.hostPid||r?.m_gameID===proof.registeredGameid64);
            if(published.length!==cache.size||relevant.length>1||(!exact&&relevant.length!==1)||
               relevant.length===1&&!matches(relevant[0]))
              fail('steam-menu-game-overlay-repair-context-changed');
          }
          if((receiverPublished?ui.GetShowingLockScreen?.()!==false:!repairContextCurrent())||ui.MainInstanceUIMode!==4)
            fail('steam-menu-game-overlay-repair-context-changed');
        }
        if(!receiverPublished){
          const data={m_unPID:row.unPID,m_nBrowserID:row.nBrowserID,m_unAppID:row.appID,
            m_gameID:row.gameID,m_eBrowserType:row.eBrowserType,m_eUIMode:row.eUIMode};
          assertCreationComposition();
          if(!canCreate)fail('steam-menu-game-overlay-repair-unavailable');
          qamDeadline?.();
          stage='menu-game-overlay-create';mutated=true;
          const created=create.call(windows,data,row.nScreenWidth,row.nScreenHeight,row.flDisplayScale);
          if(created!==undefined)fail('steam-menu-game-overlay-repair-uncertain');
          w=windows.GetInstanceForPID(proof.hostPid);
          if(!w)fail('steam-menu-game-overlay-repair-unconfirmed');
          trace.overlayRepair='created-missing-receiver';
        }
      }
      const p=w?.params,info=p?.browserInfo;
      const lookupCurrent=(existingOnly||excludedOlder||other||heldShortcut&&receiverPublished||heldOverviewReadback)?
        ()=>sameWindowLookup()&&Reflect.apply(lookup,windows,[proof.hostPid])===w&&sameWindowLookup():
        ()=>windows.GetInstanceForPID(proof.hostPid)===w;
      const proofCurrent=()=>ownersCurrent() &&
        lookupCurrent() && w?.IsGamepadUIOverlayWindow?.()===true && !w.IsAnyVRWindow?.() && !ui.GetShowingLockScreen?.() &&
        w.params===p && p.appid===proof.registeredAppid && p.gameid===proof.registeredGameid64 && p.browserInfo===info &&
        info?.m_unPID===proof.hostPid && info.m_nBrowserID===proof.browserId && info.m_unAppID===proof.registeredAppid && info.m_gameID===proof.registeredGameid64 &&
        // A stale game registration must not make the Steam main window the
        // receiver for a locked game edge, including at the final recheck.
        (!(strictQam||nativeHome)||w!==windows.GamepadUIMainWindowInstance) &&
        (!heldRunningList||ownRunningList()===heldRunningList) &&
        (!lateRunningReceiver||heldRunningList.length===1&&isApp(data(heldRunningList,0))&&publishedDisplayRunning()) &&
        recoveredIdentityFieldCurrent() &&
        (!existingOnly||!('__ymccMenuGameAlias' in window)) &&
        // A receiver lookup may also stop the game after the initial owner check.
        (!existingStatusReadback||!!heldSurfaceCurrent||ownersCurrent()&&publishedDisplayRunning())&&
        (!stoppedReceiverCurrent||ownersCurrent());
      if(!proofCurrent()||typeof w[handler]!=='function')fail('steam-menu-game-window-changed');
      assertComposition(w);
      if(pendingFocus&&stoppedReceiverCurrent){
        // Reuse Valve's system-key target resolution, not a second button
        // press. An actual focused tree, a modal or a different game wins.
        const inputCurrent=holdMenuInput(w),main=windows.GamepadUIMainWindowInstance;
        const ready=()=>proofCurrent()&&inputCurrent()&&w.MenuStore.GetOpenSideMenu()===0&&
          windows.GamepadUIMainWindowInstance===main&&(!main||main.MenuStore?.GetOpenSideMenu?.()===0&&
            !main.GetShowingGlobalModal?.()&&!main.VirtualKeyboardManager?.IsShowingVirtualKeyboard?.Value);
        await Promise.resolve();
        qamDeadline();
        if(!ready())refuseOverviewReadback();
        if(ui.ActiveWindowInstance===w)trace.wakeActivationHandoff='same-active-receiver';
        else{
          const manager=ui.NavigationManager,context=w.GetFocusNavContext?.(),app=proof.registeredAppid;
          const previous=manager?.GetActiveContext?.(),set=manager?.SetSystemKeyAppIDHint,target=manager?.GetEventTarget;
          const hint=()=>Object.getOwnPropertyDescriptor(manager,'m_nSystemKeyAppIDHint');
          const treeCurrent=()=>{
            const tree=context.m_LastActiveFocusNavTree;
            return !tree?.Window||tree.Window===gap.browser||tree.WindowContext===context&&tree.Window.closed===false;
          };
          // A shared main-game change can leave navigation on the idle
          // background overlay even though Steam focus and the OS foreground
          // still identify this game. Never take an open menu or modal.
          const stalePeer=peer&&gap.prior!=null&&gap.prior!==main;
          const peerIdle=()=>peer.idlePeer(gap.prior)&&peer.focused()&&
            previous?.RootWindow===gap.prior.BrowserWindow&&previous.ActiveWindow===previous.RootWindow&&
            previous.BIsGamepadInputSuppressed?.()!==true&&!(gap.prior.MenuStore.m_cSuppressRequests>0)&&
            gap.prior.GetFocusNavContext?.()===previous&&previous.BIsVR?.()===false&&
            typeof previous.OnDeactivate==='function'&&typeof context.OnActivate==='function'&&typeof manager.BatchedUpdate==='function';
          const idle=(orphan=false)=>manager===ui.NavigationManager&&(orphan?manager.GetActiveContext()==null:manager.GetActiveContext()===previous)&&
            ui.BHomeAndQuickAccessButtonsEnabled?.()!==false&&!windows.BHasStandaloneKeyboard?.()&&
            !(w.MenuStore.m_cSuppressRequests>0)&&treeCurrent()&&
            (stalePeer?peerIdle():previous==null||main?.BrowserWindow&&previous.RootWindow===main.BrowserWindow&&
              previous.BIsVR?.()===false&&typeof previous.FindNavTreeInFocusedWindow==='function'&&!previous.FindNavTreeInFocusedWindow())&&
            context.RootWindow===gap.browser&&context.BIsVR?.()===false&&context.BIsGamepadInputSuppressed?.()===false&&
            manager.BCanActivateContext?.(context)===true&&manager.m_fnSystemKeyContextResolver?.(app)===context&&
            w.GetFocusNavContext()===context&&manager.GetEventTarget===target&&manager.SetSystemKeyAppIDHint===set&&
            !window.__ymccMenuInputPreparation&&ready()&&ui.ActiveWindowInstance===(orphan?w:gap.prior);
          if(!manager||!context||typeof manager.GetActiveContext!=='function'||typeof set!=='function'||typeof target!=='function'||
             !idle()||hint()?.writable!==true||hint().value!==undefined){
            trace.wakeOverlayRefusal='navigation-not-idle';refuseOverviewReadback();
          }
          qamDeadline();
          stage='menu-game-wake-navigation';mutated=true;
          if(stalePeer){
            // A focused tree prevents GetEventTarget from honoring a hint.
            // Use Valve's context lifecycle on the exact registered receiver.
            let synchronous=true;
            try{
              manager.BatchedUpdate(()=>{
                if(!synchronous)return;
                synchronous=false;
                if(!idle()||hint()?.value!==undefined)fail('steam-menu-game-input-context-not-confirmed');
                qamDeadline();
                context.OnActivate(context.RootWindow);
                if(manager.GetActiveContext()===context&&previous.ActiveWindow===previous.RootWindow)
                  previous.OnDeactivate(previous.RootWindow);
              });
            }finally{synchronous=false;}
          }else try{
            set.call(manager,app);
            if(!idle()||hint()?.value!==app)fail('steam-menu-game-input-hint-owner-changed');
            qamDeadline();
            const selected=target.call(manager,stoppedHome?27:28,2,false);
            if(hint()?.value!==app||!Array.isArray(selected)||selected[1]!==context||ui.NavigationManager!==manager)
              fail('steam-menu-game-input-context-not-confirmed');
            // Win5: after a d)YMSTEAM"
R"YMSTEAM(ifferent game exits, OnActivate can no-op on
            // the right root's stale active bit. Reconcile that exact root
            // once, only if the manager has no owner. Never replay a key.
            if(manager.GetActiveContext()==null&&context.BIsActive?.()===true&&
               context.ActiveWindow===gap.browser&&context.m_bMounted===true&&context.m_controller===manager&&
               context.m_activeBrowserView===undefined&&(!previous||previous.BIsActive?.()===false)&&
               typeof context.SetActive==='function'&&idle(true)&&hint()?.value===app&&manager.GetActiveContext()==null){
              qamDeadline();
              context.SetActive(true,gap.browser);
              if(hint()?.value!==app||ui.NavigationManager!==manager||manager.GetActiveContext()!==context||
                 context.ActiveWindow!==gap.browser||context.BIsActive()!==true||!ready())
                fail('steam-menu-game-input-context-not-confirmed');
              trace.wakeActivationHandoff='registered-context-rejoined';
            }
            if(manager.GetActiveContext()!==context)fail('steam-menu-game-input-context-not-confirmed');
          }finally{
            if(hint()?.value===app&&manager.SetSystemKeyAppIDHint===set)set.call(manager,undefined);
          }
          if(hint()?.value!==undefined||ui.NavigationManager!==manager||manager.GetActiveContext()!==context)
            fail('steam-menu-game-input-context-not-confirmed');
          trace.wakeActivationHandoff??=stalePeer?'foreground-game-context':'registered-system-key-target';
        }
        pendingFocus=false;
        qamDeadline();
        if(!ready())refuseOverviewReadback();
      }
      if(dormantAlias){
        qamDeadline();
        if(window.__ymccMenuGameAlias!==dormantAlias||dormantAlias.current())fail('steam-menu-game-window-changed');
        mutated=true;dormantAlias.dispose(false);dormantAlias=null;
        if(!proofCurrent())fail('steam-menu-game-window-changed');
        trace.retiredStoppedAlias=true;
      }
      if(heldOverviewReadback)delete trace.preflight;
      if(registeredAliasBeforeRead)trace.overviewAliasReadback='full-id-confirmed';
      // A short GameID can still use a distinct AppID for input lookup.
      const guardShortAlias=strictQam&&short&&proof.registeredAppid!==appid&&!registeredAliasBeforeRead;
      const current=guardShortAlias?()=>proofCurrent()&&aliasUncontested():proofCurrent;
      trace.version=3;trace.lookup='proven-game-overlay-selected';
      if(excludedOlder)trace.olderRegistration='excluded-proven-older-host';
      if(other)trace.otherRegistration='excluded-other-game-pid';
      if(mapRepublished)trace.overviewPublication='same-store-map-confirmed';
      if(overviewRepublishedAtLookup||heldOverviewReadback)trace.overviewReceiverLookup='same-store-receiver-confirmed';
      if(receiverPublished)trace.receiverPublication='same-registered-receiver-confirmed';
      const overlayOnly=heldShortcut||!!stoppedReceiverCurrent;
      // Keep the normal post-open wake hint on the original shortcut, not
      // the browser's base app. A missing card alone never authorizes it.
      const stoppedShortcutOnly=stoppedReceiverCurrent&&(!heldSurfaceCurrent||(splitBase||peer)&&gap.card==='stopped');
      trace.identity=stoppedShortcutOnly?'active-shortcut-overlay-only':heldSurfaceCurrent?'active-held-overlay-only':
        existingOnly?'existing-exact-host-confirmed':heldShortcut?'native-tracker-shortcut-host':exact?'exact-gameid-confirmed':'native-registration-alias';
      const receiver={window:w,source:'steam-proven-game-overlay',game:{current,registrationUncontested:guardShortAlias?aliasUncontested:registrationUncontested,appid,registeredAppid:proof.registeredAppid,registered:proof.registeredGameid64,logical:proof.gameid64,
        // Steam debounces the window, not its Running row. Keep the close
        // receipt eligible across card/tracker publication on this same host.
        exactQam:strictQam&&exact&&rows.length===1&&!observationOnly&&request.menu==='quick-access'&&request.operation==='menu.button',
        // SetOverlayState addresses a GameID, shared by simultaneous copies.
        // Keep the PID-specific button but never force display for a pair.
        background:peer,
        stoppedOverlay:stoppedReceiverCurrent&&(rows.length===1||peer&&gap)?{overview,heldSurface:!!heldSurfaceCurrent}:null,
        // Win5 can lose Running while the first menu is open. A B/touch
        // close has no second YMCC button request to observe the change.
        runningOverview:!overlayOnly&&strictQam&&shortcut&&(exact&&rows.length===1||peer)&&
          !existingOnly&&!observationOnly&&request.operation==='menu.button'?overview:null,
        overlayOnly,homeHostHeld:nativeHome||stoppedHome,qamCompositionCurrent:strictQam||nativeHome?()=>heldCompositionCurrent(w):null,qamDeadline,
        heldRunningListCurrent:heldRunningList?()=>ownRunningList()===heldRunningList&&validHeldRunningList(heldRunningList):null}};
      // A manual refresh after opening can replace both the empty list and the
      // overview. On close, match the live game and original browser again.
      if(stoppedReceiverCurrent||receiver.game.runningOverview)receiver.game.displayReleaseBlock=(recheck=false)=>{
        if(window.SteamUIStore!==ui||window.appStore!==appStore||ui.WindowStore!==windows)return 'store';
        // Re-login may publish a fresh steamid for the same account. Only
        // the delayed close can accept it, with the original held browser,
        // exact host, matching focus and no intervening menu opening.
        const active=window.settingsStore?.m_CMInterface?.steamid;
        const accountId=active?.GetAccountID?.();
        if(accountId==null||accountId===0)return 'account-pending';
        if(accountId!==proof.account)return 'account';
        if(active!==account&&!recheck)return 'account-republished';
        const runs=ui.m_runningAppIDs;
        if(!Array.isArray(runs))return 'list-pending';
        if(heldSurfaceCurrent){
          // A new card may arrive while the panel owns input. Give Steam
          // first chance to close; the delayed path also requires stranded
          // focus, a visible document and the same sole overlay below.
          const excluded=peer?.remaining(runs)===true;
          if(runs.length&&!excluded&&(!recheck||runs.length!==1||!isApp(runs[0])))return 'running';
          const map=appStore.m_mapApps;
          if(typeof map?.get!=='function')return 'overview-pending';
          const a=map.get(appid),b=map.get(appid|0),live=a??b;
          if(a!=null&&b!=null&&a!==b)return 'game';
          if(live!=null){
            const type=live.app_type,override=live.shortcut_override_appid,status=live.local_per_client_data?.display_status;
            if(!isApp(live.appid)||live.gameid!==proof.gameid64||!Number.isInteger(type)||
               ((type&0x40000000)!==0)!==shortcut||!compositionOverrideCurrent(override,runs))return 'game';
            if(status!=null&&![1,4,11].includes(status))return 'status';
            if(runs.length&&!excluded&&status!==1&&status!==4)return 'running';
          }else if(runs.length||!overviewStoreCurrent())return 'overview-pending';
          if(!heldSurfaceCurrent()||ui.ActiveWindowInstance!==w)return 'surface';
        }else{
          if(runs.length&&!(peer?.remaining(runs)&&peer.registered()&&peer.focused()&&ui.ActiveWindowInstance===w))return 'running';
          const live=lookupOverviewIn(appStore.m_mapApps);
          if(!live)return 'overview-pending';
          if(!isApp(live.appid)||live.gameid!==proof.gameid64)return 'game';
          const status=live.local_per_client_data?.display_status;
          if(status==null)return 'overview-pending';
          if(status!==11)return 'status';
        }
        if(!lookupCurrent()||w.params!==p||p.browserInfo!==info||info.m_unPID!==proof.hostPid||
           info.m_nBrowserID!==proof.browserId||info.m_gameID!==proof.registeredGameid64||
           info.m_unAppID!==proof.registeredAppid)return 'host';
        if(w.IsGamepadUIOverlayWindow?.()!==true||w.IsAnyVRWindow?.()||w===windows.GamepadUIMainWindowInstance)
  )YMSTEAM"
R"YMSTEAM(        return 'window';
        return null;
      };
      if(strictQam&&restoreMissing&&!overlayOnly&&!observationOnly)receiver.game.finishMenuHandoff=()=>{
        // Awaiting this receiver can let Steam republish the logical Overview.
        // Check the same registered host before touching its menu or alias.
        const republished=pinRepublishedOverview();
        if(exact&&!republished)return;
        if(!republished)qamDeadline();
        if(!current())fail('steam-menu-game-window-changed');
        assertComposition(w);
        qamDeadline();
        if(republished)trace.overviewHandoff='same-store-receiver-confirmed';
        if(!exact)receiver.game.entry=installMenuGameAlias(receiver,proof,qamDeadline);
      };
      qamDeadline?.();
      if(!observationOnly&&!overlayOnly&&!existingOnly&&(exact||!receiver.game.finishMenuHandoff))
        receiver.game.entry=installMenuGameAlias(receiver,proof,qamDeadline);
      return receiver;
    };
    // Only an explicit QAM button may retire an exited game library route.
    // A proven unique foreground game/host remains the sole navigation owner.
    // Inspect, followup, sleep and healthy/exact registrations never enter here.
    const returnMenuGameToRunning = (receiver, target) => {
      const game=receiver?.game,w=receiver?.window,ui=window.SteamUIStore;
      if(!game||game.overlayOnly||game.registered===game.logical)return;
      if(!game.current())fail("steam-menu-game-window-changed");
      const running=ui?.m_runningAppIDs,route=w.LocationPathName;
      if(!Array.isArray(running)||running.length!==1||!Number.isInteger(running[0])||
         (running[0]>>>0)!==game.appid||w.MainRunningApp?.gameid!==game.logical)return;
      const match=typeof route==="string"?/^\/library\/app\/([1-9][0-9]{0,9})$/.exec(route):null;
      if(!match)return;const previousId=Number(match[1]);
      if(previousId>0xffffffff||previousId===game.appid)return;
      const apps=window.appStore?.m_mapApps,a=apps?.get?.(previousId),b=apps?.get?.(previousId|0),previous=a||b;
      if((a&&b&&a!==b)||!previous||!Number.isInteger(previous.appid)||
         (previous.appid>>>0)!==previousId||previous.local_per_client_data?.display_status!==11)return;
      const cs=w.CompositionStateStore,navigate=w.NavigateToRunningApp;
      if(w.MenuStore?.GetOpenSideMenu?.()!==0||cs?.GetCompositionState?.()!==3||
         cs.GetOverridingComposition?.()!==null||w.GetShowingGlobalModal?.()!==false||
         w.m_VirtualKeyboardManager?.IsShowingVirtualKeyboard?.Value!==false||
         w.HeaderStore?.GetForceHeaderAfterResume?.()!==false||w.BCanNavigate?.()!==true||
         typeof navigate!=="function")return;
      if(!game.current()||w.LocationPathName!==route||window.appStore?.m_mapApps!==apps||
         (apps.get(previousId)||apps.get(previousId|0))!==previous||
         previous.local_per_client_data?.display_status!==11||ui.m_runningAppIDs!==running||
         running.length!==1||(running[0]>>>0)!==game.appid)return;
      const navigation={status:"original-running-route-requested",from:route,previousAppid:previousId};
      target.navigation=navigation;stage="menu-game-return";mutated=true;
      const result=navigate.call(w,true);
      // A dispatched but uncertain return must never replay navigation or keys.
      if(result&&typeof result.then==="function")fail("steam-menu-game-return-uncertain");
      if(!game.current()||w.LocationPathName!=="/apprunning"||w.MainRunningApp?.gameid!==game.logical)
        fail("steam-menu-game-return-not-confirmed");
      navigation.status="original-running-route-restored";navigation.to=w.LocationPathName;
    };
    // One explicit proven-alias menu may use Valve's original system-key
    // target preparation, without sending another key/down/up or choosing a
    // controller index. Unknown ownership keeps the original receiver path.
    const prepareMenuGameInputContext = (receiver, target) => {
      const game=receiver?.game,w=receiver?.window;
      if(!game||game.overlayOnly||game.logical===game.registered)return;
      const result={schema:1,status:'not-attempted',prepared:false,contextChanged:false,
        source:'original-system-key-target',physicalInputProven:false};
      target.navigationPreparation=result;
      const dataField=(object,key)=>{const d=object&&Object.getOwnPropertyDescriptor(object,key);return d&&'value'in d?d.value:undefined;};
      let attempted=false,manager=null,hintSetter=null,ownedHint=false,operation=null;
      const skip=reason=>{result.reason=reason;};
      try{
        if(!game.current()||!game.entry?.current?.())return skip('menu-owner-unavailable');
        const ui=window.SteamUIStore;
        manager=ui?.NavigationManager;
        if(!manager||manager!==dataField(ui,'m_GamepadNavigationManager'))return skip('manager-unavailable');
        const expected={"GetEventTarget":"GetEventTarget(Zt,sr,lr=!1){let Rr=this.GetActiveContext();if(this.m_nSystemKeyAppIDHint&&!Rr?.FindNavTreeInFocusedWindow()){const mi=this.m_fnSystemKeyContextResolver?.(this.m_nSystemKeyAppIDHint);mi&&mi!=Rr&&this.BCanActivateContext(mi)&&(he(`GetEventTarget: using ${mi.LogName()} for system key AppID ${this.m_nSystemKeyAppIDHint} instead of ${Rr?.LogName()??\"no context\"}`),Rr?.ActiveWindow&&Rr.OnDeactivate(Rr.ActiveWindow),mi.OnActivate(mi.m_LastActiveFocusNavTree?.Window??mi.RootWindow),Rr=mi)}!Rr&&lr&&(Rr=this.FindAnActiveContext());let Ai=Rr?.ActiveWindow?.document.activeElement;if(Rr?.m_LastActiveNavTree){if(sr||(sr=this.m_navigationSource?.Value?.eActivationSourceType),!Rr.m_LastActiveNavTree.GetLastFocusedNode()&&(0,n.UE)(sr)&&(he(`GetEventTarget: Context ${Rr.LogName()} tree ${Rr.m_LastActiveNavTree.id} has no focused node, ${lr?\"finding one\":\"will not find one\"}`),lr&&Rr.m_LastActiveNavTree.TakeFocus(w.D$.GAMEPAD,!0),!this.BGlobalGamepadButton(Zt)))return[void 0,Rr];Rr.m_LastActiveNavTree.GetLastFocusedNode()?Ai=Rr.m_LastActiveNavTree?.GetLastFocusedNode()?.Element:he(`GetEventTarget: Context ${Rr.LogName()} tree ${Rr.m_LastActiveNavTree.id} still has no focused node - will fall back to document.activeElement`)}return[Ai,Rr]}","SetSystemKeyAppIDHint":"SetSystemKeyAppIDHint(Zt){this.m_nSystemKeyAppIDHint=Zt}","GetActiveContext":"GetActiveContext(){return this.m_ActiveContext}","BCanActivateContext":"BCanActivateContext(Zt){return!(!Zt||this.BHasVRGamepadNavigationContext()&&!Zt.BIsVR())}","GetFocusNavContext":"GetFocusNavContext(){return this.IsVRGamepadUIOverlayWindow()?l.oy.WindowStore.VRGamepadUIMainWindowInstance.GetFocusNavContext():l.oy.NavigationManager.FindContextForRootWindow(this.m_BrowserWindow)}","resolver":"sr=>this.WindowStore.GetOverlayInstances(sr).find(lr=>lr.IsGamepadUIOverlayWindow())?.GetFocusNavContext()"};
        for(const key of ['GetEventTarget','SetSystemKeyAppIDHint','GetActiveContext','BCanActivateContext']){
          if(typeof manager[key]!=='function'||Function.prototype.toString.call(manager[key])!==expected[key])
            return skip('manager-source-unverified');
        }
        const calls=Object.fromEntries(['GetEventTarget','SetSystemKeyAppIDHint','GetActiveContext','BCanActivateContext'].map(key=>[key,manager[key]]));
        const resolver=manager.m_fnSystemKeyContextResolver;
        if(typeof resolver!=='function'||Function.prototype.toString.call(resolver)!==expected.resolver||
           typeof w.GetFocusNavContext!=='function'||Function.prototype.toString.call(w.GetFocusNavContext)!==expected.GetFocusNavContext)
          return skip('context-source-unverified');
        const hint=Object.getOwnPropertyDescriptor(manager,'m_nSystemKeyAppIDHint');
        const catches=dataField(manager,'m_rgCatchAllGamepadInput'),contexts=dataField(manager,'m_rgAllContexts');
        const holder=window.__ymccMenuInputPreparation;
        const hintState=!hint?'missing':!('value'in hint)?'accessor':hint.writable!==true?'non-writable':
          hint.value===undefined?'undefined':hint.value===null?'null':'occupied';
        result.inputOwner={hint:hintState,catchAllCount:Array.isArray(catches)?Math.min(catches.length,33):null,
          contextCount:Array.isArray(contexts)?Math.min(contexts.length,33):null,pre)YMSTEAM"
R"YMSTEAM(parationPresent:!!holder};
        if(hintState!=='undefined')return skip(hintState==='null'||hintState==='occupied'?'system-key-hint-in-use':'hint-descriptor-unavailable');
        if(!Array.isArray(catches))return skip('catchall-list-unavailable');
        if(!Array.isArray(contexts)||contexts.length>32)return skip('context-list-unavailable');
        if(holder)return skip('preparation-owner-present');
        const context=w.GetFocusNavContext();
        if(!context||context!==dataField(w,'m_FocusNavContext')||
           dataField(context,'m_controller')!==manager||dataField(context,'m_bMounted')!==true||
           contexts.filter(value=>value===context).length!==1||context.BIsVR?.()!==false||
           context.BIsGamepadInputSuppressed?.()!==false||manager.BCanActivateContext(context)!==true)
          return skip('held-context-unavailable');
        const active=manager.GetActiveContext();
        if(active===context&&context.IsActive?.Value===true){
          if(!game.current()||!game.entry.current())return skip('context-changed-before-prepare');
          result.status='already-current';result.prepared=true;return;
        }
        if(game.qamCompositionCurrent&&(active!=null||!game.qamCompositionCurrent()))
          return skip('other-active-context-preserved');
        // Valve retains a VR catch-all even outside VR. Its presence does not
        // invalidate an already-current context. A context switch still needs
        // the original empty-list guard; never invoke or remove these callbacks.
        if(catches.length!==0)return skip('catchall-input-owner-unverified');
        if(active!=null&&(typeof active.FindNavTreeInFocusedWindow!=='function'||active.FindNavTreeInFocusedWindow()))
          return skip('existing-focused-tree-preserved');
        if(resolver.call(manager,game.appid)!==context)return skip('resolver-does-not-select-held-context');
        const hintCurrent=()=>{
          const d=Object.getOwnPropertyDescriptor(manager,'m_nSystemKeyAppIDHint');
          return !!d&&'value'in d&&d.writable===true&&d.value===(ownedHint?game.appid:undefined);
        };
        const current=()=>hintCurrent()&&(operation?window.__ymccMenuInputPreparation===operation:!window.__ymccMenuInputPreparation)&&
          window.SteamUIStore===ui&&ui.NavigationManager===manager&&
          manager.m_fnSystemKeyContextResolver===resolver&&
          Object.entries(calls).every(([key,value])=>manager[key]===value)&&
          dataField(manager,'m_rgCatchAllGamepadInput')===catches&&catches.length===0&&
          dataField(manager,'m_rgAllContexts')===contexts&&contexts.filter(value=>value===context).length===1&&
          w.GetFocusNavContext()===context&&dataField(w,'m_FocusNavContext')===context&&
          dataField(context,'m_controller')===manager&&dataField(context,'m_bMounted')===true&&context.BIsVR?.()===false&&
          context.BIsGamepadInputSuppressed?.()===false&&manager.BCanActivateContext(context)===true&&game.current()&&game.entry.current()&&
          game.qamCompositionCurrent?.()!==false;
        if(!current()||manager.GetActiveContext()!==active)return skip('context-changed-before-prepare');
        operation={manager,context};
        window.__ymccMenuInputPreparation=operation;
        hintSetter=calls.SetSystemKeyAppIDHint;
        ownedHint=true;
        hintSetter.call(manager,game.appid);
        // No await, event emission or button handler occurs while the hint is
        // borrowed. This original method performs its own activation checks.
        attempted=true;mutated=true;stage='menu-game-input-context';
        const selected=calls.GetEventTarget.call(manager,request.menu==='main'?27:28,2,false);
        const endHint=Object.getOwnPropertyDescriptor(manager,'m_nSystemKeyAppIDHint');
        if(window.__ymccMenuInputPreparation!==operation||!endHint||!('value'in endHint)||endHint.value!==game.appid)
          fail('steam-menu-game-input-hint-owner-changed');
        hintSetter.call(manager,undefined);ownedHint=false;
        if(!current()||!Array.isArray(selected)||selected[1]!==context||
           manager.GetActiveContext()!==context||context.IsActive?.Value!==true)
          fail('steam-menu-game-input-context-not-confirmed');
        result.status='original-target-prepared';result.prepared=true;result.contextChanged=active!==context;
      }catch{
        if(attempted)fail('steam-menu-game-input-context-uncertain');
        skip('input-context-unavailable');
      }finally{
        if(ownedHint&&manager&&hintSetter){
          try{
            const hint=Object.getOwnPropertyDescriptor(manager,'m_nSystemKeyAppIDHint');
            if(window.__ymccMenuInputPreparation===operation&&hint&&'value'in hint&&hint.value===game.appid&&manager.SetSystemKeyAppIDHint===hintSetter)
              hintSetter.call(manager,undefined);
          }catch{}
        }
        if(operation&&window.__ymccMenuInputPreparation===operation)delete window.__ymccMenuInputPreparation;
      }
    };


    // Same explicit key, same held browser. The original store can use another
    // global MainRunningApp or cache a tuple before BrowserWindow is mounted.
    const menuShortFocusAppMatches=game=>game.registeredAppid===(game.appid&0xffffff)||
      (typeof game.qamCompositionCurrent==='function'&&game.registeredAppid===game.appid);

    // Correct only that demonstrated mismatch; never force a healthy tuple,
    // alter Valve's cache, choose an input producer or replay a key.
    // A late original button return cannot renew its optional presentation work.
    const menuGameEdgeCurrent = game => {
      try{game.qamDeadline?.();return true;}catch{return false;}
    };
    const readMenuFocusCache=(s,appOnly=false)=>{
      const integer=(v,min=0,max=0xffffffff)=>Number.isSafeInteger(v)&&v>=min&&v<=max?v:null;
      const ownInteger=(object,key,min=0,max=0xffffffff)=>{
        try{const d=object&&Object.getOwnPropertyDescriptor(object,key);return d&&'value'in d?integer(d.value,min,max):null;}catch{return null;}
      };
      const originalCacheRead=(object,key,expected,getter=false,field=null)=>{
        try{
        const fieldDescriptor=object&&Object.getOwnPropertyDescriptor(object,field);
        if(!fieldDescriptor||'value'in fieldDescriptor||typeof fieldDescriptor.get!=='function'||
           Function.prototype.toString.call(fieldDescriptor.get)!=='function(){return this[W].getObservablePropValue_(g)}')return null;
          let owner=object;
          for(let depth=0;owner&&depth<2;++depth,owner=Object.getPrototypeOf(owner)){
            const d=Object.getOwnPropertyDescriptor(owner,key);if(!d)continue;
            const fn=getter?d.get:'value'in d?d.value:null;
            if(typeof fn!=='function'||Function.prototype.toString.call(fn)!==expected)return null;
            return Reflect.apply(fn,object,[]);
          }
        }catch{}return null;
      };
      let focusSlot;
      try{focusSlot=Object.getOwnPropertyDescriptor(window,'FocusedAppWindowStore');}catch{}
      const focusCache=focusSlot&&'value'in focusSlot?focusSlot.value:null;
      // Observable fields can be accessors. Only these exact shipped pure
      // reads and the exact MobX field getter may observe them; other getters stay unknown.
      const mainMode=appOnly?null:ownInteger(s,'m_mainInstanceUIMode')??integer(originalCacheRead(s,'MainInstanceUIMode','get MainInstanceUIMode(){return this.m_mainInstanceUIMode}',true,'m_mainInstanceUIMode'));
      const cachedAppid=ownInteger(focusCache,'m_unFocusedAppID',-0x80000000)??integer(originalCacheRead(focusCache,'GetFocusedAppID','GetFocusedAppID(){return this.m_unFocusedAppID}',false,'m_unFocusedAppID'),-0x80000000);
      const cachedWindow=appOnly?null:ownInteger(focusCache,'m_nFocusedWindowID',0,Number.MAX_SAFE_INTEGER)??integer(originalCacheRead(focusCache,'GetFocusedWindowID','GetFocusedWindowID(){return this.m_nFocusedWindowID}',false,'m_nFocusedWindowID'),0,Number.MAX_SAFE_INTEGER);
      return {focusCache,mainMode,cachedAppid,cachedWindow};
    };
    // A stopped shortcut can still own a live gamepad overlay. With an empty
    // running list Steam's shared window may only compose 769, )YMSTEAM"
R"YMSTEAM(even after the
    // menu opens. Repair that browser once, without changing Steam's app state.
    const syncStoppedMenuDisplay=(receiver,held,m,menu)=>{
      const {game,window:w}=receiver;
      const result={compositionSubmitted:false,overlaySubmitted:false,documentVisible:null};
      const finish=status=>Object.assign(result,{status});
      let unsubscribe,watch;
      const detach=()=>{
        const off=unsubscribe;unsubscribe=null;
        try{off?.();}catch{}
        if(watch&&window.__ymccStoppedMenuWatch===watch)Reflect.deleteProperty(window,'__ymccStoppedMenuWatch');
      };
      try{
        const {browser,client,api,set,doc}=held;
        const info=w.params.browserInfo,cs=w.CompositionStateStore,overlay=SteamClient.Overlay,show=overlay?.SetOverlayState;
        const sameBrowser=()=>w.BrowserWindow===browser&&browser?.closed===false&&browser.document===doc&&
          browser.browserInfo===info&&browser.SteamClient===client&&client.Window===api&&api.SetComposition===set&&
          SteamClient.Overlay===overlay&&(overlay.SetOverlayState===show||
            game.background&&game.entry?.wrapper===show&&game.entry.restoredOverlay?.(overlay.SetOverlayState)===true)&&
          w.MenuStore===m&&w.CompositionStateStore===cs;
        if(!held.known||!doc||!sameBrowser())return finish('browser-changed');
        const visibility=doc.visibilityState;
        if(visibility!=='visible'&&visibility!=='hidden')return finish('visibility-unknown');
        // Running can disappear *between* an ordinary open and a verified
        // close. Never display an already visible surface again. Observe only
        // and let Steam finish the close before checking for stranded input.
        const openedRunning=!!game.runningOverview;
        result.documentVisible=visibility==='visible';
        const passive=openedRunning||result.documentVisible;
        const previous=window.__ymccStoppedMenuWatch;
        if(previous?.menu.deref()===m&&previous.browser.deref()===browser)return finish('already-visible');
        if(menu===0&&!passive)return finish('already-hidden');
        const card=game.stoppedOverlay?.overview??game.runningOverview;
        // Display, input focus and release belong to the registered browser.
        // Keep the logical shortcut solely for card/ownership checks.
        const app=card?card.appid:game.appid,override=card?.shortcut_override_appid;
        const split=game.registered!==game.logical,displayApp=game.registeredAppid,displayId=game.registered;
        if(typeof show!=='function'||cs?.m_Instance!==w||override!=null&&override!==0&&
           (!Number.isInteger(override)||(override>>>0)!==game.appid&&(override>>>0)!==displayApp))
          return finish('display-unavailable');
        const windows=window.SteamUIStore.WindowStore,focused=windows.GetAppFocusedWindowID?.(split?displayApp:app)??0;
        if(!Number.isSafeInteger(focused)||focused<0)return finish('window-unknown');
        const current=()=>game.current()&&sameBrowser()&&(!card||card.appid===app&&card.shortcut_override_appid===override);
        // The shared /apprunning route asks for Opaque (3) if MainRunningApp
        // is absent. Never push an opaque surface over the actual game.
        const canShow=()=>{
          const mode=cs.ComputeOverallMinimumRequestedComposition();
          result.requestedMode=mode;
          return (mode===2||mode===3&&(w.MainRunningAppID===undefined||game.background?.protecting(w)&&!w.MainRunningApp)&&w.LocationPathName==='/apprunning')&&
            cs.GetOverridingComposition()==null&&!w.GetShowingGlobalModal?.()&&
            !w.VirtualKeyboardManager?.IsShowingVirtualKeyboard?.Value&&current()&&
            m.GetOpenSideMenu()===menu&&menuGameEdgeCurrent(game);
        };
        if(!passive&&!canShow())return finish('display-context-changed');
        // Observe just this opening. Steam's B/back, touch and both hardware
        // keys all close the same observable. No polling and no method patch.
        const symbol=Object.getOwnPropertySymbols(m).find(key=>key.description==='mobx administration');
        const admin=symbol&&m[symbol],value=admin?.target_===m&&admin.values_?.get('m_eOpenSideMenu');
        if(typeof value?.observe_!=='function')return finish('close-signal-unavailable');
        const submit=(fn,owner,...args)=>{
          const reply=Reflect.apply(fn,owner,args);
          if(reply&&typeof reply.then==='function')Promise.resolve(reply).catch(()=>{});
        };
        const queue=()=>[split?displayApp:override||app,769];
        // The side menu can close before the waking shared browser gives
        // input back. Keep ownership only for this display and this close.
        let pending=null;
        const route=w.LocationPathName;
        const ownerBlock=(recheck=false)=>{
          if(w.LocationPathName!==route)return 'route';
          if(!sameBrowser()||cs.m_Instance!==w)return 'browser';
          const issue=game.displayReleaseBlock(recheck);
          if(issue)return issue;
          if(window.SteamUIStore.GetShowingLockScreen?.()!==false)return 'lock';
          if(w.GetShowingGlobalModal?.())return 'modal';
          if(w.VirtualKeyboardManager?.IsShowingVirtualKeyboard?.Value)return 'keyboard';
          return cs.GetOverridingComposition()==null?null:'override';
        };
        const owner=()=>!ownerBlock();
        const uniqueHost=()=>{
          const map=window.overlayStore?.m_mapBrowserInfo;
          if(!map||!map.size)return null;
          if(map.size>16)return false;
          let found=false;
          for(const row of map.values()){
            if(row?.m_gameID!==displayId){if(row?.m_unPID===info.m_unPID)return false;continue;}
            if(found||row.m_unPID!==info.m_unPID||row.m_nBrowserID!==info.m_nBrowserID)return false;
            found=true;
          }
          return found||null;
        };
        const focusState=()=>{
          const input=window.FocusedAppWindowStore,active=input?.GetFocusedAppID?.();
          if(Number.isInteger(active)&&(active>>>0)===displayApp)return 'game';
          if(active!==769)return 'unknown';
          const target=input.GetFocusedOverlayAppID?.(),pid=input.GetFocusedOverlayPID?.();
          return Number.isInteger(target)&&(target>>>0)===displayApp&&(pid===0||pid===info.m_unPID)?'steam':'unknown';
        };
        const stranded=()=>doc.visibilityState==='visible'&&w.LocationPathName==='/apprunning'&&
          window.SteamUIStore.ActiveWindowInstance===w&&focusState()==='steam'&&uniqueHost()===true;
        // A live shortcut owns its own display. Observe just the close, even
        // when the first frame or Steam's focus notification is still pending.
        // The only write allowed later requires a fresh stopped (11) proof.
        const watchRunning=()=>route==='/apprunning'&&sameBrowser()&&
          window.SteamUIStore.ActiveWindowInstance===w&&m.GetOpenSideMenu()===menu&&menuGameEdgeCurrent(game);
        if(openedRunning){
          if(!watchRunning())return finish('display-context-changed');
        }else if(passive&&(!stranded()||!owner()||!current()||m.GetOpenSideMenu()!==menu||!menuGameEdgeCurrent(game)))
          return finish('already-visible');
        const release=close=>{
          if(pending!==close)return;
          const end=status=>{
            if(pending!==close)return;
            close.status=status;pending=null;detach();
          };
          try{
            const delayed=passive||close.attempts>0||!!close.initialBlock;
            const closed=()=>pending===close&&!ownerBlock(delayed)&&m.GetOpenSideMenu()===0&&pending===close;
            if((!passive&&!result.compositionSubmitted)||m.GetOpenSideMenu()!==0)return end('menu-changed');
            const block=ownerBlock(delayed);
            if(pending!==close)return;
            if(block){
              if(openedRunning&&block==='running')return end('steam-managed');
              // ROG: first close after resume can lose the owner before
              // either submit. Give transient publications one chance to
              // settle. This branch used to detach with attempts == 0.
              if(!delayed&&(block==='run)YMSTEAM"
R"YMSTEAM(ning'&&game.stoppedOverlay?.heldSurface||
                 ['account-republished','account-pending','list-pending','overview-pending','modal','keyboard','override'].includes(block))){
                close.initialBlock=block;close.status='checking';
                close.timer=setTimeout(()=>release(close),450);
                return;
              }
              close.block=block;
              return end('owner-changed');
            }
            if(delayed){
              const age=performance.now()-close.start,wall=Date.now()-close.wall;
              if(!(age>=350&&age<=2000&&wall>=0&&wall<=2000))return end('expired');
              // No second request for an unrelated page, modal, other game,
              // uncertain focus or a GameID now shared by multiple browsers.
              if(doc.visibilityState==='hidden'&&focusState()==='game')return end('returned');
              if(close.attempts>=(passive||close.initialBlock?1:2)||!stranded()||!closed())return end('unconfirmed');
            }else if(uniqueHost()===false){
              close.block='ambiguous-host';return end('owner-changed');
            }
            if(pending!==close||m.GetOpenSideMenu()!==0)return end('menu-changed');
            ++close.attempts;
            try{submit(set,api,0,queue(),focused);}catch{}
            if((passive||result.overlaySubmitted)&&closed())try{
              const hide=overlay.SetOverlayState;
              if(hide===show||game.background&&game.entry?.wrapper===show&&game.entry.restoredOverlay?.(hide)===true)
                submit(hide,overlay,displayId,0);
            }catch{}
            if((!passive&&!result.overlaySubmitted)||!closed())return end('owner-changed');
            if(doc.visibilityState==='hidden'){
              const focus=focusState();
              if(focus!=='steam')return end(focus==='game'?'returned':'unconfirmed');
            }
            // A final timeout only reads back the single corrective release.
            close.status=delayed?'retry-submitted':'checking';
            close.timer=setTimeout(()=>release(close),450);
          }catch{end('unknown');}
        };
        const onMenu=change=>{
          try{
            if(change.newValue!==0){
              // A quick reopen cancels even a queued microtask. When our
              // surface is still up, observe the new menu's own close.
              if(pending){
                clearTimeout(pending.timer);pending.status='superseded';pending=null;
                if(!owner()||doc.visibilityState!=='visible'||![1,2].includes(change.newValue))detach();
              }
              return;
            }
            if(pending)return;
            const close=pending={start:performance.now(),wall:Date.now(),attempts:0,status:'pending'};
            if(passive){
              close.status='checking';
              close.timer=setTimeout(()=>release(close),450);
            }else Promise.resolve().then(()=>release(close));
            // Store only the latest receipt weakly. The next manual key can
            // report B/touch closes without a background IPC or focus write.
            if(typeof WeakRef==='function')window.__ymccStoppedMenuRelease={menu:new WeakRef(m),close};
          }catch{if(!pending)detach();}
        };
        unsubscribe=value.observe_(onMenu,false);
        const stillCurrent=openedRunning?watchRunning():passive?owner()&&m.GetOpenSideMenu()===menu:canShow();
        if(typeof unsubscribe!=='function'||!stillCurrent||doc.visibilityState!==visibility){
          detach();return finish('display-context-changed');
        }
        if(typeof WeakRef==='function'){
          watch={menu:new WeakRef(m),browser:new WeakRef(browser)};
          window.__ymccStoppedMenuWatch=watch;
        }
        if(passive){
          if(menu===0)onMenu({newValue:0});
          return finish(openedRunning?'watching-running-close':menu===0?'close-observed':'already-visible');
        }
        result.compositionSubmitted=true;
        submit(set,api,2,queue(),focused);
        if(!canShow()){
          if(!sameBrowser()||game.displayReleaseBlock()||window.SteamUIStore.ActiveWindowInstance!==w)detach();
          return finish('display-changed-during-submit');
        }
        result.overlaySubmitted=true;
        submit(show,overlay,displayId,2);
        result.documentVisible=sameBrowser()?doc.visibilityState==='visible':null;
        return finish(result.documentVisible?'visible-after-submit':'display-submitted-unconfirmed');
      }catch{
        if(!result.compositionSubmitted)detach();
        return finish('display-uncertain');
      }
    };
    const syncMenuGameComposition = (receiver, browserBefore, focusCorrection, lateMenuCurrent=null, menuStoreCurrent=null, openingCurrent=null) => {
      const game=receiver?.game,w=receiver?.window;
      if(!game||game.overlayOnly||game.registered===game.logical)return null;
      const result={schema:1,scope:'same-key-per-browser-composition',diagnosticOnly:false,nativeRequestSubmitted:false,inputCapabilityGranted:false,physicalInputProven:false};
      const skip=reason=>Object.assign(result,{status:reason});
      const appid=value=>Number.isInteger(value)&&value>=-0x80000000&&value<=0xffffffff&&value!==0;
      const windowId=value=>Number.isSafeInteger(value)&&value>=0;
      // Valve constructs this cache as plain own data. Read only primitive
      // descriptors and own array slots; an accessor/unknown tuple is not
      // authority and is never copied into the diagnostic receipt.
      const ownData=(object,key)=>{
        const d=object&&Object.getOwnPropertyDescriptor(object,key);
        return d&&'value'in d?d.value:undefined;
      };
      const cachedTuple=store=>{
        const cache=ownData(store,'m_eLastPushedToWebHelperCompositionState');
        const mode=ownData(cache,'eCompositionMode'),windowID=ownData(cache,'windowID');
        const queue=ownData(cache,'appidCompositionQueue');let values=null;
        if(Array.isArray(queue)){
          const length=ownData(queue,'length');
          if(Number.isInteger(length)&&length>=0&&length<=16){
            const copy=[];let valid=true;
            for(let i=0;i<length;++i){const value=ownData(queue,String(i));if(!appid(value)){valid=false;break;}copy.push(value);}
            if(valid)values=copy;
          }
        }
        return {cache,queue,mode,windowID,values};
      };

      try{
        if(!menuGameEdgeCurrent(game))return skip('composition-origin-edge-expired');
        if(!browserBefore?.known||!game.current()||!game.entry?.current?.())return skip('composition-owner-unavailable');
        const ui=window.SteamUIStore,windows=ui?.WindowStore,cs=w.CompositionStateStore;
        const browser=w.BrowserWindow,info=w.params?.browserInfo,client=browser?.SteamClient,api=client?.Window;
        const set=api?.SetComposition,focus=windows?.GetAppFocusedWindowID;
        if(!browser||browser.browserInfo!==info||typeof set!=='function'||typeof focus!=='function'||
           cs?.m_Instance!==w)return skip('composition-browser-unconfirmed');
        if(browserBefore.browser!=null&&(browserBefore.browser!==browser||browserBefore.client!==client||
           browserBefore.api!==api||browserBefore.set!==set))return skip('composition-browser-owner-changed');
        // This pure original map lookup is not a focus setter or a new source.
        const focusProfile='GetAppFocusedWindowID(Zt){let sr=0;return Zt&&(sr=this.m_mapAppWindows.get(Zt)?.focusedWindowID),sr??0}';
        if(Function.prototype.toString.call(focus).replace(/\s+/g,'')!==focusProfile.replace(/\s+/g,''))
          return skip('composition-window-lookup-unqualified');
        const running=ui.m_runningAppIDs;
        if(!Array.isArray(running)||running.length>32)return skip('composition-running-list-unknown');
        const selected=running.filter(id=>appid(id)&&(id>>>0)===game.appid);
        if(selected.length!==1)return skip('composition-game-representation-ambiguous');
        const sourceId=selected[0],apps=window.appStore?.m_mapApps;
        const a=apps?.get?.(game.appid),b=apps?.get?.(game.appid|0),overview=a||b;
        const overviewAppid=overview?.appid,overvie)YMSTEAM"
R"YMSTEAM(wType=overview?.app_type;
        if(!overview||(a&&b&&a!==b)||!appid(overviewAppid)||(overviewAppid>>>0)!==game.appid||
           overview.gameid!==game.logical||!Number.isInteger(overviewType)||
           (overviewType&0x40000000)===0)return skip('composition-game-overview-unconfirmed');
        const override=overview.shortcut_override_appid;
        if(override!=null&&override!==0&&!appid(override))return skip('composition-shortcut-override-unknown');
        const queue=[override||overviewAppid,769],focusedWindow=focus.call(windows,sourceId);
        if(!windowId(focusedWindow))return skip('composition-focused-window-unknown');
        const observed=cachedTuple(cs),cached=observed.cache,cachedQueue=observed.queue;
        const cachedValues=observed.values,cachedWindowID=observed.windowID;
        result.cachedComposition={scope:'original-js-composition-cache',diagnosticOnly:true,
          snapshot:'before-supplement',atomic:false,maxQueueLength:16,
          mode:Number.isInteger(observed.mode)&&observed.mode>=0&&observed.mode<=5?observed.mode:null,
          windowID:windowId(cachedWindowID)?cachedWindowID:null,
          queue:cachedValues===null?null:[...cachedValues]};
        if(cs.GetCompositionState?.()!==2||
           (cs.GetOverridingComposition?.()??cs.ComputeOverallMinimumRequestedComposition?.())!==2||
           observed.mode!==2||!windowId(cachedWindowID)||cachedValues===null)
          return skip('composition-original-state-unsettled');
        const queueMatches=cachedValues.length===queue.length&&cachedValues.every((id,index)=>id===queue[index]);
        const matches=cachedWindowID===focusedWindow&&queueMatches;
        const lateBrowser=browserBefore.browser==null&&browserBefore.browser!==browser;
        Object.assign(result,{sourceTupleMatchesSelected:matches,browserMountedDuringKey:lateBrowser,
          originalQueueLength:cachedValues.length,selectedQueueLength:queue.length});
        // A matching JS cache does not confirm native input handoff for the
        // short registration form. The strict route may use either browser
        // AppID representation proved by the same host. One opening may reassert
        // this same held browser tuple; exact/base aliases and multiple games
        // retain the original zero-extra path. No queue or cache is rewritten.
        // Reuse the primitive registration already bound to this held owner.
        // Observable params may use an accessor; final game.current() still
        // verifies its live value and the exact same parameter object.
        const shortSingleAlias=()=>running.length===1&&game.appid>0xffffff&&
          game.registered===String(game.appid)&&menuShortFocusAppMatches(game);
        const inputReassert=matches&&!lateBrowser&&shortSingleAlias();
        result.sameTupleInputReassert=inputReassert;
        // A stale window ID in the same game's queue also needs the original
        // focus handoff, but only for the locked QAM and its already-held browser.
        const windowCorrection=!!focusCorrection&&!matches&&queueMatches&&!lateBrowser&&shortSingleAlias();
        if(matches&&!lateBrowser&&!inputReassert)return skip('composition-source-tuple-unchanged');
        const current=()=>{
          // The original focused-window getter is observable. Run it before
          // the ownership/value suffix, then finish with primitive cache slots.
          const currentWindow=focus.call(windows,sourceId);
          if(currentWindow!==focusedWindow||((inputReassert||windowCorrection)&&!shortSingleAlias())||!game.current()||!game.entry?.current?.()||
             window.SteamUIStore!==ui||ui.WindowStore!==windows||ui.m_runningAppIDs!==running||
             running.filter(id=>appid(id)&&(id>>>0)===game.appid).length!==1||
             !running.some(id=>id===sourceId)||window.appStore?.m_mapApps!==apps||
             (apps.get(game.appid)||apps.get(game.appid|0))!==overview||overview.gameid!==game.logical||
             overview.shortcut_override_appid!==override||w.CompositionStateStore!==cs||cs.m_Instance!==w||
             w.BrowserWindow!==browser||browser.browserInfo!==info||w.params.browserInfo!==info||
             browser.SteamClient!==client||client.Window!==api||api.SetComposition!==set||
             windows.GetAppFocusedWindowID!==focus||
              menuStoreCurrent?.()===false||
              !(lateMenuCurrent?lateMenuCurrent():[1,2].includes(w.MenuStore.GetOpenSideMenu()))||
             cs.GetCompositionState()!==2||
             (cs.GetOverridingComposition()??cs.ComputeOverallMinimumRequestedComposition())!==2||
             overview.appid!==overviewAppid||overview.app_type!==overviewType)return false;
          // Composition reads can change the running owner without changing the cache tuple.
          if(game.qamCompositionCurrent?.()===false)return false;
          const settled=cachedTuple(cs);
          if(settled.cache!==cached||settled.queue!==cachedQueue||settled.mode!==2||
             settled.windowID!==cachedWindowID||settled.values===null||settled.values.length!==cachedValues.length)return false;
          for(let i=0;i<cachedValues.length;++i)if(settled.values[i]!==cachedValues[i])return false;
          // An observable composition read can switch the menu in the same store.
          return menuStoreCurrent?.()!==false&&openingCurrent?.()!==false;
        };
        const held=focusCorrection?.heldTuple;
        if(held){
          const latest=readMenuFocusCache(ui,true);
          if(!latest.focusCache||latest.focusCache!==held.focusCache||latest.cachedAppid!==413080)
            return skip('composition-popup-focus-changed');
        }
        if(held&&(!inputReassert||browser!==held.browser||client!==held.client||api!==held.api||set!==held.set||
           cs!==held.cs||cached!==held.cached||cachedQueue!==held.cachedQueue||focusedWindow!==held.focusedWindow||
           sourceId!==held.sourceId||overview!==held.overview||override!==held.override||running!==held.running||
           apps!==held.apps||ui!==held.ui||windows!==held.windows||focus!==held.focus||queue[0]!==held.queueHead||
           !focusCorrection.popupCurrent()))return skip('composition-popup-owner-changed');
        if(!current())return skip('composition-owner-changed-before-submit');
        if(held&&(window.__ymccMenuGameAlias!==game.entry||game.entry.popupActivationPending||
           game.entry.disposed||w.BrowserWindow!==browser||browser.SteamClient!==client||client.Window!==api||
           api.SetComposition!==set||held.sourceId!==running[0]||running.length!==1||!focusCorrection.slotsCurrent()))
          return skip('composition-popup-owner-changed');
        if(!menuGameEdgeCurrent(game))return skip('composition-origin-edge-expired');
        // The desktop cache is a scheduling hint only. Move the *same*
        // supplement behind an already admitted QAM popup, never add a write.
        if(inputReassert&&focusCorrection?.preferPopup){
          focusCorrection.heldTuple=Object.freeze({known:true,browser,client,api,set,cs,cached,cachedQueue,focusedWindow,
            sourceId,overview,override,running,apps,ui,windows,focus,queueHead:queue[0],focusCache:focusCorrection.preferPopup});
          return skip('per-browser-composition-awaiting-popup');
        }
        // A native call can be uncertain. Submit once; no retry, cache commit,
        // listener, continuation or cleanup write is created here.
        mutated=true;result.nativeRequestSubmitted=true;result.status=inputReassert?'per-browser-composition-reassert-submitted':'per-browser-composition-submitted';
        try{
          const reply=set.call(api,2,queue,focusedWindow);
          if(reply&&typeof reply.then==='function'){Promise.resolve(reply).catch(()=>{});result.status='per-browser-composition-uncertain';}
        }catch{result.status='per-browser-composition-uncertain';}
        if(!current())result.status='composition-owner-ended-after-submit';
        else if(windowCorrection&&result.status==='per-browser-composition-submitted'){
          result.sameGameWindowCorrection=true;
          focusCorrection.current=()=>game.qamCompositionCurrent?.()===true&&curr)YMSTEAM"
R"YMSTEAM(ent();
          // The original composition cache may catch up before the popup task.
          // Keep the window binding, not the pre-submit cache identity.
          focusCorrection.windowCurrent=()=>{
            const ownsLookup=()=>window.SteamUIStore===ui&&ui.WindowStore===windows&&
              windows.GetAppFocusedWindowID===focus&&w.BrowserWindow===browser;
            try{return ownsLookup()&&focus.call(windows,sourceId)===focusedWindow&&ownsLookup();}catch{return false;}
          };
        }
        return result;
      }catch{return skip('composition-observation-unavailable');}
    };

    // Independent side menus use their own tree onActivated subscription to
    // focus the BrowserView (Valve module91780). This is a separate lifecycle
    // from the window-focus coordinator; only the held active QAM popup may
    // reassert that original activation after the measured no-registration case.
    // Exact current React/Portal data only binds the observer. No callback or native focus is added.
    const popupNativeFocusProfiles={"ye":"function Ye(nr){const{active:zt,embeddedView:ue,expanded:Qe,visible:mt,vr:Dt}=nr,$t=m.useRef(void 0),vr=(0,C.Dt)(nr.onFocusNavDeactivated),{onFocusNavActivated:Tr}=nr,Jr=m.useCallback(($r,ti)=>{for(let or=ti;!zt&&or;or=or.Parent)if(or===$r)return;Tr?.()},[zt,Tr]),Dr=m.useRef(void 0),Br=m.useRef(void 0),zr=(0,g.q3)(()=>Br.current?.BFocusWithin()??!1),pr=m.useCallback($r=>{zr&&ue&&Br.current.Node()?.GetLastFocusElement()?.scrollIntoView({behavior:\"auto\",inline:\"end\"})},[zr,ue,Br]),Wr=(0,ht.wY)(pr),kr=(0,C.Y$)(c.Ez.QuickAccess),xr=(0,He.fe)();m.useEffect(()=>{Dt||(zt?$t.current.Activate(!0):$t.current?.BIsActive()&&$t.current.Deactivate())},[zt,Dt]);const Ge=m.useCallback(()=>(Br.current.TakeFocus(),!0),[]),ie=m.useCallback(()=>(Dr.current.TakeFocus(),!0),[]),Re=(0,o.ch)(),Vt=(0,g.q3)(()=>Re.BQuickAccessContentFocusRequested());m.useEffect(()=>{if(!zt||!Vt)return;Re.SetQuickAccessContentFocusRequested(!1);const $r=Dr.current?.Node();$r?.Tree.DeferredFocus.RequestFocus($r,{bFocusDescendant:!0})},[zt,Vt,Re]);const Ct=ot(\"quick-access-menu\");let Pt=(0,c.i4)();const wt=(0,ct.Eb)();Pt=(0,g.q3)(()=>Ct.some(ti=>ti.key===Pt&&!jt(ti))?Pt:Ct.length>0?Ct[0].key:void 0);const dr=(0,O.A)(\"BasicUI\",xr,Z().Container,nr.visible&&Z().Open,Dt&&Z().BottomTabs,Dt&&Z().VR,wt&&Z().OOBE,Qe&&\"QAMFriendExpanded\",Qe&&Z().Expanded,nr.showHeaderAndFooter&&Z().HeaderAndFooterVisible);let ir=m.useCallback($r=>{$r.stopPropagation(),$r.preventDefault()},[]);const Kt=m.useCallback(()=>(Ge(),!0),[Ge]),Ir=(0,n.K1)();let Hr=(0,d.Qu)();const pi=(0,h.W6)(),Ei=m.useCallback(()=>{pi.replace(a.BV.GamepadUI.Keyboard())},[pi]),yi=m.useCallback(()=>{Ir(),Ei()},[Ir,Ei]);m.useEffect(()=>{Ge()},[Pt,Ge]);const Qi=(0,C.on)(),Xi=(0,O.A)(Z().QuickAccessMenu,nr.showHeaderAndFooter&&Z().HeaderAndFooterVisible),cn=(0,O.A)(Z().Tabs,nr.showHeaderAndFooter&&Z().TabsWithFooter),ln=(0,Xt.uw)(\"frame\"),Qr=(0,e.jsxs)(K.SR,{children:[(0,e.jsx)(st,{bQuickAccessMenuVisible:mt}),(0,e.jsxs)(M.g,{children:[(0,e.jsxs)(D.Z,{id:\"QuickAccess-Menu\",className:Xi,onClick:ir,children:[(0,e.jsx)(\"div\",{className:Z().HeaderContainer,children:(0,e.jsx)(i.hB,{quickAccessHeader:!0,visible:nr.showHeaderAndFooter})}),(0,e.jsxs)(D.Z,{className:Z().Menu,children:[(0,e.jsxs)(D.Z,{className:cn,ref:Wr,navRef:Br,autoFocus:!0,focusable:!1,onCancel:Dt?void 0:Ir,onActivate:ie,onMoveRight:ie,navEntryPreferPosition:y.iU.PREFERRED_CHILD,children:[(0,e.jsx)(cr,{tabs:Ct,activeTab:Pt,vr:Dt}),Hr&&!Dt&&(0,e.jsx)(D.Z,{className:Z().KeyboardButton,focusable:!0,onActivate:yi,children:(0,e.jsx)(R.ShowKeyboard,{})})]}),(0,e.jsx)(D.Z,{className:Z().PanelOuterNav,onMoveLeft:Dt?void 0:Kt,onMoveDown:Dt?Kt:void 0,onCancelButton:Dt?Ge:void 0,navRef:Dr,children:(0,e.jsx)(tt,{tabs:Ct,activeTab:Pt,bMenuVisible:mt})})]}),nr.showHeaderAndFooter&&(0,e.jsx)(Gt.w,{className:Z().Footer,location:\"quick-access\"})]}),!Dt&&(0,e.jsx)(Je.i,{bQAMVersion:!0})]})]});return Dt?(0,e.jsx)(D.Z,{className:dr,onMoveLeft:E.ru,onMoveRight:E.ru,children:Qr}):(0,e.jsx)(f.B2,{navID:\"QuickAccess-NA\",enabled:zt||kr,navTreeRef:$t,onActivated:Jr,onDeactivated:vr,autoFocus:!0,className:dr,onCancelButton:Ge,onGlobalButtonDown:Qi,...ln,children:nr.refModalManager?(0,e.jsx)(J,{refModalManager:nr.refModalManager,refContextMenuManager:nr.refContextMenuManager,children:Qr}):Qr})}","owner":"class Id{m_viewWindow;m_rootElement;m_renderWhenReady;m_bMounted=!1;m_browserView;m_browserViewName;m_DynamicCSSObserver;constructor(){}CreateView(E,T,L){const{name:R,strVROverlayKey:P,eCreationFlags:O}=T;this.m_browserView&&this.DestroyView();let v=L?.ownerWindow?.SteamClient.Browser.GetBrowserID(),z=\"BrowserViewPopup\";R?.length>0&&(z=R),v&&(z+=\"_uid\"+v),z=Id.GetUniqueBrowserViewName(z);const p={parentPopupBrowserID:v,strVROverlayKey:P,strName:z};let{strCreateURL:C,browserView:k}=SteamClient.BrowserView.CreatePopup(p);O&&(C+=\"&createflags=\"+O);let q=window.open(C,z,\"top=0,left=0,width=540,height=700,resizable=yes,status=0,toolbar=0,menubar=0,location=0\");if(!q){console.error(`Failed to create popup, browser/CEF may be blocking popups for \"${window.location.origin}\"`);return}q.document.write('<!DOCTYPE html><html ><head><title></title></head><body  style=\"overflow: hidden\"><div id=\"browserview_target\"></div></body></html>'),q.document.title=z,q.document.close();let V=q.document.getElementById(\"browserview_target\");q.addEventListener(\"unload\",this.OnUnload),this.m_viewWindow=q,this.m_rootElement=V,this.m_browserView=k,this.m_browserViewName=z,o.Oe(this.m_viewWindow,o.yU()),this.m_renderWhenReady=new n.Q(q.document,V),this.m_renderWhenReady.SetTarget(E)}DestroyView(){this.m_browserView&&(Id.DelayedReleaseBrowserViewName(this.m_browserViewName),SteamClient.BrowserView.Destroy(this.m_browserView),this.m_browserView=void 0),this.m_DynamicCSSObserver&&(this.m_DynamicCSSObserver.disconnect(),this.m_DynamicCSSObserver=void 0)}GetBrowserView(){return this.m_browserView}GetRenderElement(){return this.m_rootElement}GetViewWindow(){return this.m_viewWindow}OnUnload(){}static m_setActiveBrowserViewNames=new Set;static GetUniqueBrowserViewName(E){let T=E,L=0;for(;Id.m_setActiveBrowserViewNames.has(T);)T=`${E}_${L++}`;return Id.m_setActiveBrowserViewNames.add(T),T}static DelayedReleaseBrowserViewName(E){window.setTimeout(()=>Id.m_setActiveBrowserViewNames.delete(E),100)}}","focus":"()=>{j?.GetBrowserView().SetFocus(!0);const T=j?.GetViewWindow();T&&y?.OnActivate(T),I(),f.ToggleSideMenu(F,!0)}","subscriber":"($r,ti)=>{for(let or=ti;!zt&&or;or=or.Parent)if(or===$r)return;Tr?.()}","parent":"function(zt){const{active:ue}=zt,[Qe,mt]=m.useState(ue),Dt=Qe||ue;m.useEffect(()=>mt(ue),[ue]);const $t=(0,z.OU)(a.BV.GamepadUI.AppRunning());(0,i.iW)(Dt&&!$t,\"QuickAccessMenuBrowserView\");const vr=(0,L.Jo)({name:\"QuickAccess\"});(0,re.kV)(vr?.GetRenderElement()?.ownerDocument.defaultView);const Jr=(0,c.i4)()==c.qE.Friends,Dr=(0,g.q3)(()=>s.LN.qamFriendsExpanded)&&Jr,[Br,zr]=m.useState(null),[pr,Wr]=m.useState(null),kr=W(pr??void 0),xr=Dr||kr,{fnOnFocusNavActivated:Ge,fnOnFocusNavDeactivated:ie}=(0,C.k6)(c.Ez.QuickAccess,vr,Br??zt.ModalManager,xr&&pr||void 0);m.useEffect(()=>{ue||(pr?.ActiveMenu?.OnCancel(),Br?.CloseLegacyModals())},[ue,Br,pr]);const Re=(0,n.K1)();(0,s.PG)(vr?.GetViewWindow());const Vt=(0,pe.u6)(),Ct=(0,g.q3)(()=>lt.O.BKeyboardIMEVisible);if((0,C.Vs)(vr,ue),!vr)return null;const Pt={nDuration:300,fnStep:Lt},wt={nDuration:200,fnStep:vt};let dr=$t?\"transparent\":\"darkblur\",ir=(0,O.A)(Z().ViewPlaceholder,$t&&Z().FullHeight,xr&&Z().Expanded,Vt&&Z().OSKActive,Ct&&Z().IMEVisible,$t&&Z().HeaderAndFooterVisible);return(0,e.jsxs)(r.H,{appearance:dr,visible:Dt,onClick:Re,children:[(0,e.jsx)(L.m4,{className:ir,browser:vr.GetBrowserView(),visible:Dt,animateIn:Pt,animateOut:wt}),(0,e.jsx)(b.b5,{ownerWindow:vr.GetViewWindow(),children:w.createPortal((0,e.jsx)(Ye,{active:ue,visible:Dt,expanded:xr,showHeaderAndFooter:$t,onFocusNavActivated:Ge,onFocusNavDeactivated:ie,refModalManager:zr,refContextMenuManager:Wr}),vr.GetRenderElement())})]})}","b2":"function B(w){const{navID:h,onActivated:F,onDeactivated:j,navTreeRef:A,enabled:b=!0,modal:f=!1,)YMSTEAM"
R"YMSTEAM(virtualFocus:M=!1,historyMode:D,children:I,parentEmbeddedNavTree:y,onGlobalButtonDown:x,disableFocusClasses:E=!1,disabledRoot:T=!1,excludeFromScrollRegionSearch:L=!1,\"flow-children\":R,...P}=w,{elemProps:O,navOptions:v,gamepadEvents:z}=(0,i.sl)(P),{refDiv:p,tree:C}=d({navID:h,parentEmbeddedNavTree:y,disabledRoot:T,enabled:b,onGlobalButtonDown:x,navTreeRef:A,virtualFocus:M,modal:f,historyMode:D,excludeFromScrollRegionSearch:L});(0,a.hL)(C.OnActivateCallbacks,F),(0,a.hL)(C.OnDeactivateCallbacks,j),(0,l.KF)(z,p,C),o.useLayoutEffect(()=>{const H=(0,n.O)(R);C.Root.SetProperties({...v,layout:H})});const k=(0,r.Ue)(p,I.props.ref);return(0,e.jsx)(g,{tree:T?null:C,disableFocusClasses:E||T,children:(0,e.jsx)(i.TJ.Provider,{value:T?null:C.Root,children:o.cloneElement(I,{id:h,\"data-react-nav-root\":h,ref:k})})})}","deckyAfter":"function (...args) {\n        let ret = patch.original.call(this, ...args);\n        ret = handler.call(this, args, ret);\n        if (options.singleShot) {\n            patch.unpatch();\n        }\n        return ret;\n    }"};
    const captureCommittedPopupActivation=(element,tree,popup,context,menuStore,callbacks,profiles)=>{
      const note={schema:1,scope:'committed-current-qam-native-focus',status:'unavailable',
        capturedActive:null,currentActive:null,nativeRequestSubmitted:false,
        inputCapabilityGranted:false,physicalInputProven:false};
      let proofStage='committed-fiber',readFault=null,reads=0,registration=null;
      try{
        const stringify=Function.prototype.toString,own=Object.getOwnPropertyDescriptor;
        const text=fn=>typeof fn==='function'?Reflect.apply(stringify,fn,[]):null;
        const rows=[],byObject=new WeakMap(),protos=[];
        const rejectRead=reason=>{readFault=reason;throw Error('popup-focus-data-rejected');};
        const data=(object,key,optional=false)=>{
          if(++reads>4096)return rejectRead('read-limit');
          if(!object||!['object','function'].includes(typeof object))return rejectRead('invalid-owner');
          const d=own(object,key);
          if(!d||!('value'in d)){if(optional&&!d)return undefined;return rejectRead(d?'accessor-slot':'missing-slot');}
          let map=byObject.get(object);if(!map){map=new Map;byObject.set(object,map);}
          const previous=map.get(key);
          if(previous){if(previous.value!==d.value||previous.writable!==d.writable||previous.enumerable!==d.enumerable||previous.configurable!==d.configurable)return rejectRead('slot-changed');}
          else{if(rows.length>=2048)return rejectRead('snapshot-limit');const r={object,key,...d};map.set(key,r);rows.push(r);}
          return d.value;
        };
        const snapshotCurrent=(rowCount=rows.length,protoCount=protos.length)=>{
          try{
            if(Function.prototype.toString!==stringify||Object.getOwnPropertyNames(element).filter(k=>k.startsWith('__reactFiber$')).length!==1)return false;
            for(let i=0;i<protoCount;++i){const [object,proto]=protos[i];if(Object.getPrototypeOf(object)!==proto)return false;}
            for(let i=0;i<rowCount;++i){const r=rows[i],d=own(r.object,r.key);if(!d||!('value'in d)||d.value!==r.value||d.writable!==r.writable||d.enumerable!==r.enumerable||d.configurable!==r.configurable)return false;}
            return true;
          }catch{return false;}
        };
        const fail=status=>{note.status=status;note.reads=reads;return {note,registration};};
        const names=Object.getOwnPropertyNames(element);if(names.length>256)return fail('element-key-budget');
        const keys=names.filter(k=>k.startsWith('__reactFiber$'));if(keys.length!==1)return fail('element-fiber-unconfirmed');
        const leaf=data(element,keys[0]),other=data(leaf,'alternate');
        let sharedParentTransitions=0,sharedReturnTransitions=0;
        const maxFiberDepth=256;
        const rootFrom=start=>{
          const seen=new Set;let at=start;
          note.rootWalkSteps=0;note.rootWalkLimit=maxFiberDepth;note.rootWalkStop='unavailable';
          for(let n=0;at&&n<maxFiberDepth;++n){
            if(seen.has(at)){note.rootWalkStop='cycle';return null;}
            seen.add(at);++note.rootWalkSteps;
            const parent=data(at,'return');
            if(parent===null){
              if(data(at,'tag')!==3){note.rootWalkStop='non-host-root';return null;}
              const owner=data(at,'stateNode'),peer=data(at,'alternate');
              if(peer&&(peer===at||data(peer,'alternate')!==at||data(peer,'tag')!==3||data(peer,'stateNode')!==owner)){
                note.rootWalkStop='root-pair-unconfirmed';return null;
              }
              const elected=data(owner,'current');
              const matched=elected===at||peer&&elected===peer;
              note.rootWalkStop=matched?'host-root-confirmed':'root-current-unconfirmed';
              return matched?owner:null;
            }
            at=parent;
          }
          note.rootWalkStop=at?'depth-budget':'missing-parent';
          return null;
        };
        const heldRoot=rootFrom(leaf);
        if(!heldRoot)return fail('held-react-root-unconfirmed');
        let pathSearchIncomplete=false;
        const pathFrom=start=>{
          if(!start||data(start,'stateNode')!==element)return [];
          const found=[];
          const visit=(at,path,seen)=>{
            if(!at||found.length>1)return;
            if(seen.has(at)||path.length>=maxFiberDepth){pathSearchIncomplete=true;return;}
            const nextPath=[...path,at],nextSeen=new Set(seen);nextSeen.add(at);
            const parent=data(at,'return');
            if(parent===null){
              if(data(at,'tag')===3&&data(at,'stateNode')===heldRoot&&data(heldRoot,'current')===at)found.push(nextPath);
              return;
            }
            const other=data(at,'alternate'),child=data(parent,'child');
            const scan=head=>{
              let item=head,matches=0,otherMatches=0;const siblings=new Set;
              for(let n=0;item&&n<128;++n){
                if(siblings.has(item)){pathSearchIncomplete=true;return null;}siblings.add(item);
                if(item===at)++matches;if(other&&item===other)++otherMatches;
                item=data(item,'sibling');
              }
              if(item){pathSearchIncomplete=true;return null;}
              return {matches,otherMatches};
            };
            const original=scan(child);if(!original)return;
            const parents=original.matches===1?[parent]:[],peer=data(parent,'alternate');
            if(peer&&peer!==parent&&data(peer,'alternate')===parent){
              const peerChild=data(peer,'child');
              // A shared list may leave child.return naming the old parent.
              if(child!==null&&peerChild===child&&original.matches===1){
                parents.push(peer);++sharedParentTransitions;
              }else if(child!==peerChild&&other&&other!==at&&
                       data(other,'alternate')===at&&data(other,'return')===parent){
                // Common-return pairs must have exclusive complementary
                // child lists. Both seed orientations use the same rule.
                const alternate=scan(peerChild);
                if(!alternate)return;
                const originalOwns=original.matches===1&&original.otherMatches===0&&alternate.matches===0&&alternate.otherMatches===1;
                const peerOwns=original.matches===0&&original.otherMatches===1&&alternate.matches===1&&alternate.otherMatches===0;
                if(!originalOwns&&!peerOwns)return;
                if(peerOwns){parents.push(peer);++sharedReturnTransitions;}
              }
            }
            for(const value of parents)visit(value,nextPath,nextSeen);
          };
          visit(start,[],new Set);return found;
        };
        const paths=[];
        for(const value of [leaf,other])for(const path of pathFrom(value)){
          if(!paths.some(previous=>previous.length===path.length&&previous.every((node,i)=>node===path[i])))paths.push(path);
        }
        note.currentPathCount=Math.min(3,paths.length);
        note.currentPathDepth=paths.length===1?paths[0].length:null;
        note.sharedParentTransitions=Math.min(maxFib)YMSTEAM"
R"YMSTEAM(erDepth,sharedParentTransitions);
        note.sharedReturnTransitions=Math.min(maxFiberDepth,sharedReturnTransitions);
        note.pathSearchIncomplete=pathSearchIncomplete;
        if(pathSearchIncomplete||paths.length!==1)return fail('committed-component-unconfirmed');
        // Only a fixed official afterPatch function with a reciprocal own-data
        // Patch record may lead to the exact official component. Never call
        // custom toString, __deckyOrig, a render function or a patch handler.
        const componentDepth=(node,expected)=>{
          let type=data(node,'type');const seen=new Set,head=type;
          for(let depth=0;typeof type==='function'&&depth<=4;++depth){
            if(seen.has(type))return null;seen.add(type);
            const source=text(type);if(source===expected)return depth;
            if(depth===4||source!==profiles.deckyAfter)return null;
            const patch=data(type,'__deckyPatch',true);
            if(!patch||data(patch,'patchedFunction')!==type||data(patch,'hasUnpatched')!==false||
               data(patch,'property')!=='type')return null;
            const object=data(patch,'object'),slot=data(object,'type');
            if(slot!==type&&slot!==head)return null;
            const original=data(patch,'original');
            if(typeof original!=='function'||original===type)return null;
            type=original;
          }
          return null;
        };
        const choices=[];
        for(const path of paths)for(let index=0;index<path.length;++index){
          const depth=componentDepth(path[index],profiles.ye);
          if(depth!==null&&!choices.some(x=>x.fiber===path[index]))choices.push({fiber:path[index],path,index,depth});
        }
        note.componentMatchCount=Math.min(3,choices.length);
        if(choices.length!==1)return fail('committed-component-unconfirmed');
        const {fiber,path,index,depth}=choices[0],props=data(fiber,'memoizedProps');
        note.componentWrapperDepth=depth;
        const active=data(props,'active'),focus=data(props,'onFocusNavActivated');note.currentActive=typeof active==='boolean'?active:null;
        if(active!==true||text(focus)!==profiles.focus)return fail('committed-component-not-active');
        const hookRows=node=>{
          const found=[],seen=new Set;let hook=data(node,'memoizedState');
          for(let n=0;hook&&n<128;++n){
            if(seen.has(hook))return rejectRead('hook-cycle');seen.add(hook);
            const value=data(hook,'memoizedState');
            if(Array.isArray(value)&&data(value,'length')===2){
              // Not every two-element useState/useMemo value is a callback tuple.
              const fn=data(value,'0',true);
              if(typeof fn==='function'){
                const deps=data(value,'1',true);
                if(Array.isArray(deps))found.push({fn,deps});
              }
            }
            hook=data(hook,'next');
          }
          if(hook)return rejectRead('hook-limit');return found;
        };
        proofStage='current-qam-hook';
        const currentHooks=hookRows(fiber).filter(h=>text(h.fn)===profiles.subscriber&&data(h.deps,'length')===2&&data(h.deps,'0')===true&&data(h.deps,'1')===focus);
        if(currentHooks.length!==1)return fail('committed-subscriber-unconfirmed');
        const currentCallback=currentHooks[0].fn;
        proofStage='navigation-component';
        const b2=path.slice(0,index).filter(node=>typeof data(node,'type')==='function'&&text(data(node,'type'))===profiles.b2);
        if(b2.length!==1)return fail('current-navigation-component-unconfirmed');
        const b2Props=data(b2[0],'memoizedProps');
        if(data(b2Props,'onActivated')!==currentCallback||data(b2Props,'navID')!=='QuickAccess-NA'||data(data(b2Props,'navTreeRef'),'current')!==tree)return fail('current-navigation-binding-unconfirmed');
        proofStage='registered-qam-callback';
        const list=data(callbacks,'m_vecCallbacks');
        if(!Array.isArray(list))return fail('registered-list-unconfirmed');
        const length=data(list,'length');if(length>64)return fail('registered-list-unconfirmed');
        const registered=[];for(let i=0;i<length;++i){const fn=data(list,String(i));if(typeof fn!=='function')return fail('registered-entry-unconfirmed');if(text(fn)===profiles.subscriber)registered.push(fn);}
        note.registeredCount=Math.min(3,registered.length);
        note.registeredIsCurrent=registered.length===1&&registered[0]===currentCallback;
        // Known registration conflicts remain actionable even when the
        // independent BrowserView observation cannot be bound.
        const registrationRows=rows.length,registrationProtos=protos.length;
        registration={count:registered.length,matched:note.registeredIsCurrent,
          current:()=>snapshotCurrent(registrationRows,registrationProtos)};
        const portals=path.slice(index+1).filter(node=>data(node,'tag')===4);if(portals.length!==1)return fail('popup-portal-unconfirmed');
        const portal=portals[0],portalState=data(portal,'stateNode'),container=data(portalState,'containerInfo');
        proofStage='parent-focus-hook';
        const bindings=[];
        for(const node of path.slice(path.indexOf(portal)+1)){
          if(componentDepth(node,profiles.parent)===null||![0,15].includes(data(node,'tag')))continue;
          for(const h of hookRows(node))if(h.fn===focus&&data(h.deps,'length')===5)bindings.push(h);
        }
        if(bindings.length!==1)return fail('focus-hook-owner-unconfirmed');
        proofStage='popup-native-holder';
        const deps=bindings[0].deps,store=data(deps,'0'),menu=data(deps,'1'),owner=data(deps,'2'),tail=data(deps,'3'),nav=data(deps,'4');
        if(store!==menuStore||menu!==2||nav!==context||typeof tail!=='function'||!owner)return fail('focus-hook-context-mismatch');
        const proto=Object.getPrototypeOf(owner);protos.push([owner,proto]);
        const ctor=data(proto,'constructor');
        if(typeof ctor!=='function'||text(ctor)!==profiles.owner||data(ctor,'prototype')!==proto)return fail('popup-holder-profile-unconfirmed');
        for(const [name,expected]of [['GetViewWindow','GetViewWindow(){return this.m_viewWindow}'],['GetRenderElement','GetRenderElement(){return this.m_rootElement}'],['GetBrowserView','GetBrowserView(){return this.m_browserView}']]){
          if(own(owner,name)||text(data(proto,name))!==expected)return fail('popup-holder-method-unconfirmed');
        }
        const native=data(owner,'m_browserView'),focusProtoStart=protos.length;
        let nativeFocus,methodOwner=native;
        for(let i=0;methodOwner&&i<4;++i){
          const descriptor=own(methodOwner,'SetFocus');
          if(descriptor){if(!('value'in descriptor))return fail('native-focus-accessor-unconfirmed');nativeFocus=data(methodOwner,'SetFocus');break;}
          const parent=Object.getPrototypeOf(methodOwner);protos.push([methodOwner,parent]);methodOwner=parent;
        }
        if(data(owner,'m_viewWindow')!==popup||data(owner,'m_rootElement')!==container||typeof nativeFocus!=='function'||!text(nativeFocus).includes('[native code]'))return fail('popup-holder-target-unconfirmed');
        const focusProtoEnd=protos.length,focusSlot=byObject.get(methodOwner).get('SetFocus');
        const focusSlotCurrent=()=>{
          try{
            for(let i=focusProtoStart;i<focusProtoEnd;++i){
              const [object,parent]=protos[i];
              if(own(object,'SetFocus')||Object.getPrototypeOf(object)!==parent)return false;
            }
            const d=own(methodOwner,'SetFocus');
            return !!d&&'value'in d&&d.value===focusSlot.value&&d.writable===focusSlot.writable&&
              d.enumerable===focusSlot.enumerable&&d.configurable===focusSlot.configurable;
          }catch{return false;}
        };
        const nodeProto=popup.Node?.prototype,contains=own(nodeProto,'contains')?.value,documentGet=own(nodeProto,'ownerDocument')?.get,connected=own(nodeProto,'isConnected')?.get;
        if([contains,documentGet,connected].some(fn=>typeof fn!=='function'||!text(fn).includes('[native code]')))return fail('native-dom-source-unconfirmed');
        proofStage='popup-do)YMSTEAM"
R"YMSTEAM(m';
        const document=popup.document;
        const dom=()=>Reflect.apply(documentGet,container,[])===document&&Reflect.apply(documentGet,element,[])===document&&Reflect.apply(connected,container,[])===true&&Reflect.apply(connected,element,[])===true&&Reflect.apply(contains,container,[element])===true;
        if(!dom())return fail('popup-dom-unconfirmed');
        const held=(key,value)=>{const d=own(owner,key);return !!d&&'value'in d&&d.value===value;};
        const holderCurrent=()=>held('m_viewWindow',popup)&&held('m_rootElement',container)&&held('m_browserView',native);
        note.status='committed-popup-holder-confirmed';note.reads=reads;
        return {note,registration,current:snapshotCurrent,refresh:dom,holderCurrent,focusSlotCurrent,view:native,methodOwner,nativeFocus,owner,currentCallback};
      }catch{return {note:{...note,status:'source-unconfirmed',proofStage,readFault,reads},registration};}
    };
    
    const observeMenuPopupNativeFocus=binding=>{
      const note={status:'unavailable',calls:0,trueCalls:0,falseCalls:0,foreignCalls:0,returned:0,threw:0,restored:false,
        nativeInputAcceptance:'UNKNOWN',inputCapabilityGranted:false,physicalInputProven:false};
      binding.note.nativeFocus=note;
      try{
        if(typeof binding.current!=='function'||!binding.current())return null;
        const object=binding.view,original=binding.nativeFocus,own=Object.getOwnPropertyDescriptor(object,'SetFocus');
        const descriptor=own??Object.getOwnPropertyDescriptor(binding.methodOwner,'SetFocus');
        if(!descriptor||!('value'in descriptor)||descriptor.value!==original||
           (own?!(own.configurable||own.writable):!Object.isExtensible(object))){note.status='slot-not-reversible';return null;}
        const state={active:true,object,note};
        const observer=function(){
          'use strict';
          const args=arguments;
          if(!state.active)return Reflect.apply(original,this,args);
          const n=state.note,matched=this===state.object&&args.length===1&&typeof args[0]==='boolean';
          if(matched){n.calls=Math.min(16,n.calls+1);const key=args[0]?'trueCalls':'falseCalls';n[key]=Math.min(16,n[key]+1);}
          else n.foreignCalls=Math.min(16,n.foreignCalls+1);
          try{const value=Reflect.apply(original,this,args);if(matched&&state.active)n.returned=Math.min(16,n.returned+1);return value;}
          catch(error){if(matched&&state.active)n.threw=Math.min(16,n.threw+1);throw error;}
        };
        const installed=own?{...own,value:observer}:{value:observer,writable:true,configurable:true,enumerable:false};
        Object.defineProperty(object,'SetFocus',installed);note.status='observing-original-native-focus';
        const descriptorMatches=now=>now?.value===observer&&now.writable===installed.writable&&
          now.enumerable===installed.enumerable&&now.configurable===installed.configurable;
        const current=()=>descriptorMatches(Object.getOwnPropertyDescriptor(object,'SetFocus'));
        const restore=()=>{
          state.active=false;state.object=null;state.note=null;
          try{
            const now=Object.getOwnPropertyDescriptor(object,'SetFocus');
            if(!now||!('value'in now)||now.value!==observer){note.status='slot-replaced-during-callback';return;}
            if(!descriptorMatches(now)){note.status='slot-descriptor-changed-during-callback';return;}
            if(own)Object.defineProperty(object,'SetFocus',own);
            else if(!Reflect.deleteProperty(object,'SetFocus')){note.status='slot-restore-failed';return;}
            note.restored=true;note.status=binding.current()?'original-native-focus-scope-observed':'holder-changed-after-observation';
          }catch{note.status='slot-restore-failed';}
        };
        return {current,restore};
      }catch{note.status='observation-unavailable';return null;}
    };

    const reassertMenuGamePopupActivation = (receiver, target, focusResult, pending=null, correction=null, openingCurrent=null) => {
      const game=receiver?.game,w=receiver?.window;
      if(request.menu!=='quick-access')return;
      const result={schema:1,scope:'held-active-qam-popup-original-activation',
        status:'not-attempted',callbackSubmitted:false,inputCapabilityGranted:false,physicalInputProven:false};
      focusResult.menuTreeActivation=result;
      const skip=reason=>{result.reason=reason;};
      // Initial presentation and a queued continuation share the original edge.
      const originCurrent=()=>menuGameEdgeCurrent(game);
      const heldOpeningCurrent=pending?pending.openingCurrent:openingCurrent;
      const data=(object,key)=>{const d=object&&Object.getOwnPropertyDescriptor(object,key);return d&&'value'in d?d.value:undefined;};
      const text=fn=>typeof fn==='function'?Function.prototype.toString.call(fn):null;
      const methods={"OnActivate":"OnActivate(Zt){this.m_tsLastActivated=performance.now(),this.m_onActivateCallbacks.Dispatch(this,Zt),this.m_onActiveFocusStateChangedCallbacks.Dispatch(!0,this);for(let sr=this.m_lastFocusNode;sr;sr=sr.Parent)sr.SetFocusWithin(!0)}","BIsActive":"BIsActive(){return this.m_valueIsMounted.Value&&(this.m_Controller.IsActiveNavTree(this)||this.m_Controller.IsActiveFocusNavTree(this))}","BIsContextActive":"BIsContextActive(){return this.m_Controller.BIsInActiveContext(this)}","BIsEnabled":"BIsEnabled(){return this.m_bIsEnabled}"};
      try{
        if(!originCurrent())return skip('popup-origin-edge-expired');
        const ui=window.SteamUIStore,manager=ui?.NavigationManager,browser=w.BrowserWindow,info=w.params?.browserInfo;
        const menuStore=w.MenuStore;
        const context=data(w,'m_FocusNavContext'),tree=data(context,'m_LastActiveFocusNavTree');
        const id=data(tree,'m_ID');result.treeId=typeof id==='string'&&id.length<=96?id:null;
        // Valve's original OnActivate updates this slot even on the same tree.
        // Read data only; an accessor is not evidence of the original activation.
        const readTreeActivation=()=>{
          const slot=tree&&Object.getOwnPropertyDescriptor(tree,'m_tsLastActivated');
          if(!slot)return undefined;
          return 'value'in slot&&(slot.value===undefined||Number.isFinite(slot.value))?slot.value:null;
        };
        const treeActivatedAt=pending?pending.treeActivatedAt:readTreeActivation();
        const sameTreeActivation=()=>treeActivatedAt!==null&&readTreeActivation()===treeActivatedAt;
        if(pending){
          result.activationPhase='native-followup';
          const now=performance.now();
          if(!Number.isFinite(now)||!Number.isFinite(pending.startedAt)||now<pending.startedAt||now-pending.startedAt>=4000)
            return skip('popup-task-window-expired');
          if(pending.tree!==tree||pending.context!==context||pending.browser!==browser||pending.popup!==data(tree,'m_window'))
            return skip('popup-ticket-tree-changed');
          if(pending.menuStore!==menuStore)return skip('popup-ticket-menu-store-changed');
          if(!sameTreeActivation())return skip('popup-ticket-tree-activation-changed');
        }
        if(id!=='QuickAccess-NA')return skip('current-tree-is-not-qam-popup');
        const proto=Object.getPrototypeOf(tree),activate=Object.getOwnPropertyDescriptor(proto,'OnActivate')?.value;
        const treeProfile=()=>{
          for(const [name,expected]of Object.entries(methods)){
            const descriptor=Object.getOwnPropertyDescriptor(proto,name);
            if(Object.getOwnPropertyDescriptor(tree,name)||!descriptor||!('value'in descriptor)||text(descriptor.value)!==expected)return false;
          }
          return true;
        };
        if(!treeProfile())return skip('popup-tree-profile-unconfirmed');
        const popup=data(tree,'m_window'),root=data(tree,'m_Root'),element=data(root,'m_element');
        const document=popup?.document,trees=data(context,'m_rgGamepadNavigationTrees');
        const mounted=data(tree,'m_valueIsMounted'),nodeProto=popup?.Node?.prototype;
        const connectedDescriptor=nodeProto&&Object.getOwnPropertyDescriptor(nodeProto,'isConnected');
        const nativeConnected=connectedDescriptor?.get;
       )YMSTEAM"
R"YMSTEAM( const callbacks=data(tree,'m_onActivateCallbacks'),stateCallbacks=data(tree,'m_onActiveFocusStateChangedCallbacks');
        if(!context||!manager||!browser||browser.browserInfo!==info||!popup||popup===browser||
           !document||document.defaultView!==popup||!element||element.ownerDocument!==document||
           data(root,'m_Tree')!==tree||data(element,'__nav_tree')!==tree||
           !Array.isArray(trees)||trees.length>128||trees.filter(value=>value===tree).length!==1||
           !mounted||typeof nativeConnected!=='function'||
           !callbacks||typeof callbacks.Dispatch!=='function'||!stateCallbacks||typeof stateCallbacks.Dispatch!=='function')
          return skip('held-popup-tree-mount-unconfirmed');
        const dispatch=callbacks.Dispatch,stateDispatch=stateCallbacks.Dispatch;
        const activeSlot=data(context,'m_activeWindow');
        const windowRole=value=>value===popup?'held-popup':value===browser?'receiver-root':value==null?'unknown':'other-window';
        if(pending)result.activeWindowRole=windowRole(activeSlot);
        // The button or the one existing continuation may see this same
        // receiver's root instead of its still-selected popup tree window.
        const canUseRoot=typeof game.qamCompositionCurrent==='function';
        let rootHandoff=canUseRoot&&activeSlot===browser;
        const current=(expectedWindow=rootHandoff?browser:popup,selectWindow=false)=>{
          // Complete original observable calls before the held mount/owner
          // suffix. A late composition or game-current read may revoke it.
          const isActive=tree.BIsActive(),contextActive=tree.BIsContextActive(),enabled=tree.BIsEnabled();
          const connected=element.isConnected,activeContext=manager.GetActiveContext();
          const rootWindow=context.RootWindow,activeWindow=selectWindow?undefined:context.ActiveWindow;
           const menu=menuStore.GetOpenSideMenu(),composition=w.CompositionStateStore?.GetCompositionState?.();
          const validGame=game.current()&&game.entry?.current?.(),running=ui.m_runningAppIDs;
          let failed=null;
          const guard=(code,value)=>{if(!value&&failed===null)failed=code;return value;};
          const activeMatches=()=>{
            if(!selectWindow)return activeWindow===expectedWindow;
            const live=context.ActiveWindow;
            if(live===popup||canUseRoot&&live===browser)expectedWindow=live;
            return live===expectedWindow;
          };
          const accepted=guard('game-current',validGame)&&
            guard('tree-active',isActive===true)&&
            guard('context-active',contextActive===true)&&
            guard('tree-enabled',enabled===true)&&
            guard('dom-connected',connected===true)&&
            guard('menu-open',menu===2)&&
            guard('composition-open',composition===2)&&
             // The original composition read can invalidate the pinned game's owner.
             guard('composition-owner',game.qamCompositionCurrent?.()!==false)&&
             guard('menu-store',w.MenuStore===menuStore)&&
            guard('menu-opening',heldOpeningCurrent?.()!==false)&&
            guard('active-context',activeContext===context)&&
            guard('root-window',rootWindow===browser)&&
            guard('active-popup',activeMatches())&&
            guard('tree-profile',treeProfile())&&
            guard('activate-method',tree.OnActivate===activate)&&
            guard('ui-owner',window.SteamUIStore===ui)&&
            guard('manager-owner',ui.NavigationManager===manager)&&
            guard('context-slot',data(w,'m_FocusNavContext')===context)&&
            guard('root-slot',data(context,'m_rootWindow')===browser)&&
            guard('active-slot',data(context,'m_activeWindow')===expectedWindow)&&
            guard('focus-tree-slot',data(context,'m_LastActiveFocusNavTree')===tree)&&
            guard('nav-tree-slot',data(context,'m_LastActiveNavTree')===tree)&&
            guard('tree-list-owner',data(context,'m_rgGamepadNavigationTrees')===trees)&&
            guard('unique-tree',trees.filter(value=>value===tree).length===1)&&
            guard('tree-id',data(tree,'m_ID')===id)&&
            guard('tree-controller',data(tree,'m_Controller')===manager)&&
            guard('tree-context',data(tree,'m_context')===context)&&
            guard('tree-popup',data(tree,'m_window')===popup)&&
            guard('tree-root',data(tree,'m_Root')===root)&&
            guard('root-element',data(root,'m_element')===element)&&
            guard('root-tree',data(root,'m_Tree')===tree)&&
            guard('element-tree',data(element,'__nav_tree')===tree)&&
            guard('element-document',element.ownerDocument===document)&&
            guard('popup-document',popup.document===document)&&
            guard('document-window',document.defaultView===popup)&&
            guard('activation-listeners',data(tree,'m_onActivateCallbacks')===callbacks)&&
            guard('activation-dispatch',callbacks.Dispatch===dispatch)&&
            guard('state-listeners',data(tree,'m_onActiveFocusStateChangedCallbacks')===stateCallbacks)&&
            guard('state-dispatch',stateCallbacks.Dispatch===stateDispatch)&&
            guard('browser-owner',w.BrowserWindow===browser)&&
            guard('browser-info',browser.browserInfo===info)&&
            guard('params-browser-info',w.params.browserInfo===info)&&
            guard('running-list-owner',ui.m_runningAppIDs===running)&&
            guard('running-list-array',Array.isArray(running))&&
            guard('single-game',running.length===1)&&
            guard('running-game',(running[0]>>>0)===game.appid)&&
            guard('registered-game',game.registered===String(game.appid))&&
            guard('registered-app',menuShortFocusAppMatches(game))&&
            guard('enabled-slot',data(tree,'m_bIsEnabled')===true)&&
            guard('mounted-owner',data(tree,'m_valueIsMounted')===mounted)&&
            guard('mounted-value',mounted.Value===true)&&
            guard('node-prototype',popup.Node?.prototype===nodeProto)&&
            guard('connected-getter',Object.getOwnPropertyDescriptor(nodeProto,'isConnected')?.get===nativeConnected)&&
            guard('final-connected',nativeConnected.call(element)===true);
          if(failed!==null)result.currentFailure=failed;
          if(accepted&&selectWindow){rootHandoff=expectedWindow===browser;result.activeWindowRole=windowRole(expectedWindow);}
          return accepted;
        };
        // Select the held popup or its own root once, after the original
        // owner/menu reads. The remaining checks use that same selected role.
        if(!current(undefined,!!pending&&(activeSlot===popup||activeSlot===browser)))return skip('popup-tree-owner-changed-before-activation');
        if(pending?.rootAtAdmission&&!rootHandoff)return skip('popup-window-restored-before-followup');
        const issueTicket=(binding=null)=>{
          const entry=game.entry,startedAt=performance.now();
          if(!entry||entry.disposed||window.__ymccMenuGameAlias!==entry||!Number.isFinite(startedAt))
            return skip('popup-ticket-owner-unavailable');
          if(correction?.current&&(!correction.current()||!current()))return skip('window-correction-owner-ended');
          if(binding&&!binding.current())return skip('popup-registration-owner-changed');
          if(!sameTreeActivation())return skip('popup-ticket-tree-activation-changed');
          if(!originCurrent())return skip('popup-origin-edge-expired');
          const popupSubscription=binding&&Object.freeze({owner:binding.owner,view:binding.view,
            methodOwner:binding.methodOwner,nativeFocus:binding.nativeFocus,currentCallback:binding.currentCallback});
          const heldReceiver=Object.freeze({window:w,source:receiver.source,game:Object.freeze({...game})});
          entry.popupActivationPending=Object.freeze({id:token,receiver:heldReceiver,
             proof:Object.freeze({...request.menuGame}),tree,context,browser,popup,menuStore,startedAt,treeActivatedAt,rootAtAdmission:rootHandoff,
             popupSubscription,correctedWindowCurrent:correction?.windowCurrent,openingCurrent:heldOpeningCur)YMSTEAM"
R"YMSTEAM(rent,
             heldTuple:correction?.heldTuple});
          if(correction?.heldTuple)correction.queued=true;
          result.status='pending-browser-task';result.ticket=token;result.activationPhase='native-pending';
        };
        const nativeBinding=captureCommittedPopupActivation(element,tree,popup,context,menuStore,callbacks,popupNativeFocusProfiles);
        const holderConfirmed=nativeBinding.note.status==='committed-popup-holder-confirmed';
        if(!pending&&!rootHandoff){
          // Pin a committed holder without requiring its subscription to have
          // caught up. If React has not exposed it yet, keep the existing
          // same-popup continuation and qualify the source at consumption.
          if(holderConfirmed&&!current())return skip('popup-tree-owner-changed-before-native-observation');
          return issueTicket(holderConfirmed?nativeBinding:null);
        }
        result.nativeFocusObservation=nativeBinding.note;
        try{if(nativeBinding.refresh&&!nativeBinding.refresh())nativeBinding.current=()=>false;}catch{nativeBinding.current=()=>false;}
        if(!current())return skip('popup-tree-owner-changed-before-native-observation');
        const heldSubscription=pending?.popupSubscription;
        if(heldSubscription&&(!holderConfirmed||
           heldSubscription.owner!==nativeBinding.owner||heldSubscription.view!==nativeBinding.view||
           heldSubscription.methodOwner!==nativeBinding.methodOwner||heldSubscription.nativeFocus!==nativeBinding.nativeFocus||
           heldSubscription.currentCallback!==nativeBinding.currentCallback))
          return skip('popup-ticket-subscription-owner-changed');
        const registration=nativeBinding.registration;
        if(registration){
          if(!(nativeBinding.current??registration.current)())return skip('popup-registration-owner-changed');
          // At admission only, a committed root handoff can have no original
          // subscriber yet. Pin the same holder/callback in the existing ticket;
          // consumption still requires its one exact live subscription.
          const awaitingFirstSubscription=!pending&&rootHandoff&&registration.count===0;
          if(registration.count!==1&&!awaitingFirstSubscription)return skip('popup-registration-not-unique');
          if(!registration.matched&&(pending||!rootHandoff))return skip('popup-registration-stale');
        }
        const ownMethod=(obj,key)=>{
          const d=Object.getOwnPropertyDescriptor(obj,key)??Object.getOwnPropertyDescriptor(Object.getPrototypeOf(obj),key);
          return d&&'value'in d&&typeof d.value==='function'?d.value:null;
        };
        const rootSetActive=rootHandoff?ownMethod(context,'SetActive'):null;
        const rootSlotsCurrent=()=>{
          const viewSlot=Object.getOwnPropertyDescriptor(context,'m_activeBrowserView');
          const catchAll=data(manager,'m_rgCatchAllGamepadInput');
          return data(context,'m_activeWindow')===browser&&data(manager,'m_ActiveContext')===context&&
            data(context,'m_LastActiveFocusNavTree')===tree&&data(context,'m_LastActiveNavTree')===tree&&
            data(tree,'m_window')===popup&&viewSlot&&'value'in viewSlot&&viewSlot.value===undefined&&
            Array.isArray(catchAll)&&catchAll.length===0&&ownMethod(context,'SetActive')===rootSetActive;
        };
        if(rootHandoff){
          const originalSetActive="SetActive(Zt,sr,lr=void 0){this.m_controller.BatchedUpdate(()=>{if(Zt&&!this.m_controller.BCanActivateContext(this)){H(`${this.LogName(sr)} Skipping context activation due to CFocusNavWindowContext`);return}const Rr=this.m_valueIsActive.Value!=Zt;Zt?(this.m_activeWindow=sr,this.m_activeBrowserView=lr,this.m_controller.OnContextActivated(this)):(this.m_activeBrowserView=void 0,this.m_controller.OnContextDeactivated(this,!1)),this.m_valueIsActive.Set(Zt),Rr&&this.m_LastActiveFocusNavTree?.OnContextActiveStateChanged(Zt);const Ai=this.m_LastActiveFocusNavTree;if(Zt&&lr===void 0&&Ai?.Window==(sr??this.m_rootWindow)){const mi=Ai?.GetLastFocusedNode()?.Element,dn=mi?.ownerDocument.activeElement;mi&&Ai?.BIsActiveFocus()&&(!dn||dn==mi.ownerDocument.body)&&queueMicrotask(()=>{const qi=mi.ownerDocument.activeElement;mi.isConnected&&Ai.BIsActiveFocus()&&(!qi||qi==mi.ownerDocument.body)&&mi.focus({preventScroll:!0})})}})}";
          if(nativeBinding.note.status!=='committed-popup-holder-confirmed'||text(rootSetActive)!==originalSetActive||
             !rootSlotsCurrent()||context.BIsGamepadInputSuppressed?.()!==false||manager.BCanActivateContext?.(context)!==true||
             ui.GetShowingLockScreen?.()!==false||ui.WindowStore?.BHasStandaloneKeyboard?.()!==false||
             !game.qamCompositionCurrent()||!current()||!rootSlotsCurrent()||!nativeBinding.current())
            return skip('popup-receiver-root-handoff-unconfirmed');
        }
        if(!pending){
          return issueTicket(nativeBinding);
        }
        if(pending.correctedWindowCurrent&&(!pending.correctedWindowCurrent()||!current()))
          return skip('popup-ticket-window-correction-ended');
        // Observation of the original synchronous suffix is not an
        // acknowledgement of BrowserView focus or physical input.
        const suffix={status:'unknown',calls:0,returned:0,threw:0,foreignCalls:0,restored:false};
        result.contextActivationObservation=suffix;

        suffix.subscriptionStatus='unknown';suffix.callbackCount=null;suffix.originalQamCallbacks=null;
        try{
          const dispatcherPrototype=Object.getPrototypeOf(callbacks),d=Object.getOwnPropertyDescriptor(dispatcherPrototype,'Dispatch');
          const list=data(callbacks,'m_vecCallbacks');
          if(!Object.getOwnPropertyDescriptor(callbacks,'Dispatch')&&d&&'value'in d&&text(d.value)==="Dispatch(...s){for(const c of Array.from(this.m_vecCallbacks))c(...s)}"&&Array.isArray(list)&&list.length<=64){
            let matches=0,known=true;
            for(let index=0;index<list.length;++index){
              const item=Object.getOwnPropertyDescriptor(list,String(index));
              if(!item||!('value'in item)||typeof item.value!=='function'){known=false;break;}
              if(text(item.value)==="($r,ti)=>{for(let or=ti;!zt&&or;or=or.Parent)if(or===$r)return;Tr?.()}")++matches;
            }
            if(known){suffix.subscriptionStatus='profiled-held-list';suffix.callbackCount=list.length;suffix.originalQamCallbacks=matches;}
          }
        }catch{}
        // Phase observation wraps only these held original Dispatch methods.
        // Callback entries and their registration identities stay untouched.
        const phaseState={active:true,phase:'unclassified'};
        suffix.contextCallPhases={'activation-dispatch':0,'active-state-dispatch':0,'outside-dispatch':0,unclassified:0};
        suffix.dispatchScopes={};
        const phaseRestores=[];
        const observeDispatch=(object,label,first,second)=>{
          const note={status:'unknown',calls:0,returned:0,threw:0,foreignCalls:0,restored:false};
          suffix.dispatchScopes[label]=note;
          try{
            const own=Object.getOwnPropertyDescriptor(object,'Dispatch'),owner=own?object:Object.getPrototypeOf(object);
            const descriptor=own??(owner&&Object.getOwnPropertyDescriptor(owner,'Dispatch'));
            if(!descriptor||!('value'in descriptor)||text(descriptor.value)!=="Dispatch(...s){for(const c of Array.from(this.m_vecCallbacks))c(...s)}"){
              note.status='method-profile-unknown';return false;
            }
            if(own?!(own.configurable||own.writable):!Object.isExtensible(object)){
              note.status='slot-not-reversible';return false;
            }
            const original=descriptor.value,state={active:true,object,first,second,note,phaseState,label};
            const observer=function(){
              'use strict';
              const args=arguments;
              if(!state.active||!state.phaseState.active)return Reflect.apply(original,this,args);
              const observation=state.note,phase=state.phaseState,previous=phase.phase;
              const matched=this===state.object&&args.length===2&&args[0]===stat)YMSTEAM"
R"YMSTEAM(e.first&&args[1]===state.second;
              if(matched)observation.calls=Math.min(16,observation.calls+1);
              else observation.foreignCalls=Math.min(16,observation.foreignCalls+1);
              phase.phase=matched?state.label:'unclassified';
              try{
                const value=Reflect.apply(original,this,args);
                if(matched&&state.active)observation.returned=Math.min(16,observation.returned+1);
                return value;
              }catch(error){if(matched&&state.active)observation.threw=Math.min(16,observation.threw+1);throw error;}
              finally{if(phase.active)phase.phase=previous;}
            };
            const installed=own?{...own,value:observer}:{value:observer,writable:true,configurable:true,enumerable:false};
            Object.defineProperty(object,'Dispatch',installed);
            note.status='observing-original-dispatch';
            phaseRestores.push(()=>{
              state.active=false;state.object=null;state.first=null;state.second=null;state.note=null;state.phaseState=null;
              try{
                const now=Object.getOwnPropertyDescriptor(object,'Dispatch');
                if(!now||!('value'in now)||now.value!==observer){note.status='slot-replaced-during-callback';return;}
                if(now.writable!==installed.writable||now.enumerable!==installed.enumerable||now.configurable!==installed.configurable){
                  note.status='slot-descriptor-changed-during-callback';return;
                }
                if(own)Object.defineProperty(object,'Dispatch',own);
                else if(!Reflect.deleteProperty(object,'Dispatch')){note.status='slot-restore-failed';return;}
                note.restored=true;
                note.status=!own&&(Object.getPrototypeOf(object)!==owner||Object.getOwnPropertyDescriptor(owner,'Dispatch')?.value!==original)?
                  'prototype-source-changed-after-observation':'original-dispatch-scope-observed';
              }catch{note.status='slot-restore-failed';}
            });
            return true;
          }catch{note.status='observation-unavailable';return false;}
        };
        const activationObserved=observeDispatch(callbacks,'activation-dispatch',tree,tree);
        const stateObserved=observeDispatch(stateCallbacks,'active-state-dispatch',true,tree);
        if(activationObserved&&stateObserved)phaseState.phase='outside-dispatch';
        let restoreSuffix=()=>{};
        try{
          const expected="OnActivate(Zt){this.BIsActive()&&this.m_activeWindow==Zt&&this.m_activeBrowserView===void 0||(H(`${this.LogName(Zt)} Activating context, there are ${this.m_rgGamepadNavigationTrees.length} trees in this context`),this.SetActive(!0,Zt))}";
          const own=Object.getOwnPropertyDescriptor(context,'OnActivate');
          const owner=own?context:Object.getPrototypeOf(context);
          const descriptor=own??(owner&&Object.getOwnPropertyDescriptor(owner,'OnActivate'));
          if(!descriptor||!('value'in descriptor)||text(descriptor.value)!==expected)suffix.status='method-profile-unknown';
          else if(own?!(own.configurable||own.writable):!Object.isExtensible(context))suffix.status='slot-not-reversible';
          else{
            const original=descriptor.value,state={active:true,context,popup,suffix};
            const observer=function(){
              'use strict';
              const args=arguments;
              if(!state.active)return Reflect.apply(original,this,args);
              const note=state.suffix,matched=this===state.context&&args.length===1&&args[0]===state.popup;
              if(matched){
                note.calls=Math.min(16,note.calls+1);
                const phase=phaseState.active?phaseState.phase:'unclassified';
                if(Object.prototype.hasOwnProperty.call(note.contextCallPhases,phase))note.contextCallPhases[phase]=Math.min(16,note.contextCallPhases[phase]+1);
              }
              else note.foreignCalls=Math.min(16,note.foreignCalls+1);
              try{
                const value=Reflect.apply(original,this,args);
                if(matched&&state.active)note.returned=Math.min(16,note.returned+1);
                return value;
              }catch(error){if(matched&&state.active)note.threw=Math.min(16,note.threw+1);throw error;}
            };
            const installed=own?{...own,value:observer}:{value:observer,writable:true,configurable:true,enumerable:false};
            Object.defineProperty(context,'OnActivate',installed);
            suffix.status='observing-original-context-suffix';
            restoreSuffix=()=>{
              state.active=false;state.context=null;state.popup=null;state.suffix=null;
              try{
                const now=Object.getOwnPropertyDescriptor(context,'OnActivate');
                if(!now||!('value'in now)||now.value!==observer){suffix.status='slot-replaced-during-callback';return;}
                if(now.writable!==installed.writable||now.enumerable!==installed.enumerable||now.configurable!==installed.configurable){suffix.status='slot-descriptor-changed-during-callback';return;}
                if(own)Object.defineProperty(context,'OnActivate',own);
                else if(!Reflect.deleteProperty(context,'OnActivate')){suffix.status='slot-restore-failed';return;}
                suffix.restored=true;suffix.status=!own&&(Object.getPrototypeOf(context)!==owner||Object.getOwnPropertyDescriptor(owner,'OnActivate')?.value!==original)?'prototype-source-changed-after-observation':'original-context-suffix-observed';
              }catch{suffix.status='slot-restore-failed';}
            };
          }
        }catch{suffix.status='observation-unavailable';}
        const nativeFocusObserver=observeMenuPopupNativeFocus(nativeBinding);
        try{
          if(rootHandoff&&(suffix.status!=='observing-original-context-suffix'||!rootSlotsCurrent()))
            return skip('popup-receiver-root-handoff-revoked');
          if(pending.correctedWindowCurrent&&(!pending.correctedWindowCurrent()||w.MenuStore!==menuStore||menuStore.GetOpenSideMenu()!==2))
            return skip('popup-ticket-window-correction-ended');
          let activationBeforeCallback;
          try{activationBeforeCallback=data(game.entry,'menuInputTrace')?.activationMark();}catch{} // Diagnostic only.
          if(heldOpeningCurrent?.(true)===false)
            return skip('popup-ticket-menu-opening-ended');
          if(!originCurrent())return skip('popup-origin-edge-expired');
          // The final menu check can call an unprofiled MenuStore getter.
          // Commit only after it returns and against the original data slots.
          if(registration&&!registration.current())return skip('popup-registration-owner-changed');
          if(!sameTreeActivation())return skip('popup-ticket-tree-activation-changed');
          if(data(w,'m_FocusNavContext')!==context||data(manager,'m_ActiveContext')!==context||
             data(context,'m_activeWindow')!==(rootHandoff?browser:popup)||
             data(context,'m_LastActiveFocusNavTree')!==tree||data(context,'m_LastActiveNavTree')!==tree||
             data(tree,'m_window')!==popup||data(tree,'m_bIsEnabled')!==true||data(tree,'m_Root')!==root||
             data(root,'m_element')!==element||data(root,'m_Tree')!==tree||
             data(tree,'m_onActivateCallbacks')!==callbacks||
             data(tree,'m_onActiveFocusStateChangedCallbacks')!==stateCallbacks||Object.getPrototypeOf(tree)!==proto||
             Object.getOwnPropertyDescriptor(tree,'OnActivate')||data(proto,'OnActivate')!==activate)
            return skip('popup-tree-owner-changed-before-callback');
          if(rootHandoff&&!rootSlotsCurrent())return skip('popup-receiver-root-handoff-revoked');
          // Valve's OnActivate can clear a view even within the same popup.
          const activeView=Object.getOwnPropertyDescriptor(context,'m_activeBrowserView');
          if(activeView&&(!('value'in activeView)||(activeView.value!==undefined&&activeView.value!==nativeBinding.view)))
            return skip('popup-active-view-unconfirmed');
          // The observer intentionally changes SetFocus, so recheck holder
     )YMSTEAM"
R"YMSTEAM(     // identity separately from the original full descriptor snapshot.
          if(nativeBinding.holderCurrent?.()===false)return skip('popup-native-holder-changed');
          const focusSlotCurrent=nativeFocusObserver?.current??nativeBinding.focusSlotCurrent;
          if(focusSlotCurrent?.()===false)return skip('popup-native-focus-slot-changed');
          if(activationBeforeCallback)result.activationBeforeCallback=activationBeforeCallback;
          mutated=true;result.callbackSubmitted=true;result.status='original-popup-tree-activation-submitted';
          // This tree is already the active tree; preserve that previous-tree
          // argument so an inactive React closure keeps its original ancestry filter.
          const reply=activate.call(tree,tree);
          if(reply&&typeof reply.then==='function'){
            Promise.resolve(reply).catch(()=>{});result.status='original-popup-tree-activation-uncertain';
          }
        }catch{result.status='original-popup-tree-activation-uncertain';}
        finally{
          phaseState.active=false;phaseState.phase='ended';
          nativeFocusObserver?.restore();
          restoreSuffix();
          for(let index=phaseRestores.length-1;index>=0;--index)phaseRestores[index]();
        }
        if(!current(popup))result.status='popup-tree-owner-ended-after-activation';
        else if(pending?.heldTuple&&result.status==='original-popup-tree-activation-submitted'){
          // Consume only after the original callback has returned and its
          // observers have been restored. Never adopt a replacement browser.
          const heldTuple=pending.heldTuple;
          const popupCurrent=()=>current(popup);
          const slotsCurrent=()=>heldOpeningCurrent?.(true)!==false&&data(w,'m_FocusNavContext')===context&&
            data(manager,'m_ActiveContext')===context&&data(context,'m_activeWindow')===popup&&
            data(context,'m_LastActiveFocusNavTree')===tree&&data(context,'m_LastActiveNavTree')===tree&&
            data(tree,'m_window')===popup&&data(tree,'m_bIsEnabled')===true;
          const receipt=syncMenuGameComposition(receiver,heldTuple,
            {heldTuple,popupCurrent,slotsCurrent},null,()=>w.MenuStore===menuStore,heldOpeningCurrent);
          result.compositionHandoff=receipt?.status==='per-browser-composition-reassert-submitted'?'submitted':
            receipt?.nativeRequestSubmitted?'uncertain':'skipped';
        }
      }catch{result.reason='popup-tree-observation-unavailable';}
    };

    // Resolve only this explicit action's held root and active tree window.
    // Steam may register a popup tree in a different window's original module
    // singleton. A source profile alone never authorizes another tree or owner.
    const reassertMenuGameWindowFocus = (receiver, target, focusCorrection, openingCurrent=null) => {
      const game=receiver?.game,w=receiver?.window,composition=target.composition;
      const corrected=composition?.sameGameWindowCorrection===true&&composition.status==='per-browser-composition-submitted';
      if(!game||game.registered===game.logical||!(corrected||composition?.sameTupleInputReassert===true&&
         (composition.status==='per-browser-composition-reassert-submitted'||focusCorrection?.heldTuple)))return;
      const result={schema:2,scope:'selected-registered-tree-original-focus',status:'not-attempted',
        callbackSubmitted:false,inputCapabilityGranted:false,physicalInputProven:false};
      target.windowFocus=result;
      const skip=reason=>{result.reason=reason;};
      const correctionCurrent=()=>!corrected||focusCorrection?.current?.()===true;
      const data=(object,key)=>{const d=object&&Object.getOwnPropertyDescriptor(object,key);return d&&'value'in d?d.value:undefined;};
      const text=fn=>typeof fn==='function'?Function.prototype.toString.call(fn):null;
      const expectedCoordinator="class m{m_rgTrees=[];m_mapChildTreeCleanup=new Map;FindTree(M){return this.m_rgTrees.find(D=>D.tree==M)}FindTreeByName(M){return this.m_rgTrees.find(D=>D.name==M)}FindTreeByBrowser(M){return this.m_rgTrees.find(D=>D.browser==M)}RegisterNavTree(M,D,I){(0,n.wT)(!this.FindTreeByName(M),`Duplicate focus nav tree ${M}`),S(`Registering tree ${M}`);const y=new s.e0,x={name:M,tree:D,browserContext:I};return this.m_rgTrees.push(x),y.Push(()=>i.x9(this.m_rgTrees,x)),y.Push(D.OnActivateCallbacks.Register(this.OnTreeActivated).Unregister),y.Push(D.OnDeactivateCallbacks.Register(this.OnTreeDeactivated).Unregister),y.Push(D.OnChildTreesChangedCallbacks.Register((E,T)=>this.OnChildTreesChanged(M,I,E,T)).Unregister),y.Push(()=>D.ChildTrees.forEach(E=>this.UnregisterChildTree(E))),D.BIsActive()&&this.OnTreeActivated(D),y.GetUnregisterFunc()}OnChildTreesChanged(M,D,I,y){I==\"add\"?this.RegisterChildTree(M,D,y):I==\"remove\"&&this.UnregisterChildTree(y)}RegisterChildTree(M,D,I){const y=`${M}/${I.id}`;this.m_mapChildTreeCleanup.set(I,this.RegisterNavTree(y,I,D)),I.ChildTrees.forEach(x=>this.RegisterChildTree(y,D,x))}UnregisterChildTree(M){const D=this.m_mapChildTreeCleanup.get(M);D&&D(),this.m_mapChildTreeCleanup.delete(M)}SetBrowserViewFocus(M,D){const I=this.FindTree(D);g(I?.browserContext,`CBrowserViewWindowFocusCoordinator Focusing browser view in ${I?.name}, ${I?\"blurring main window\":\"not changing main window focus\"}`),I&&(I.browser=M,A(I.browserContext)),M.SetFocus(!0)}SetBrowserViewBlurred(M,D){const I=this.FindTree(D);g(I?.browserContext,`CBrowserViewWindowFocusCoordinator Blurring browser view in ${I?.name}, ${I?\"giving main window focus\":\"not changing main window focus\"}`),M.SetFocus(!1),I&&(delete I.browser,j(I.browserContext))}GetActiveBrowserViewWithinTree(M){return this.FindTree(M)?.browser}OnTreeActivated(M){const D=this.FindTree(M);D.browser?(g(D?.browserContext,`CBrowserViewWindowFocusCoordinator Activating tree ${D?.name} but browser view has focus`),D.browser.SetFocus(!0)):(b(D?.browserContext),M.BIsContextActive()?(g(D?.browserContext,`CBrowserViewWindowFocusCoordinator Activating tree ${D?.name} and giving main window focus`),j(D.browserContext)):g(D?.browserContext,`CBrowserViewWindowFocusCoordinator tree ${D?.name} was activated, but ignoring because the window is not active`))}OnTreeDeactivated(M,D){const I=this.FindTree(M),y=this.FindTree(D);if(y){g(I?.browserContext,`CBrowserViewWindowFocusCoordinator Focus transfer from ${I?.name} to ${y?.name}, both within main window`);return}I.browser?(g(I?.browserContext,\"CBrowserViewWindowFocusCoordinator From tree had browser, blurring the browser\"),I.browser.SetFocus(!1)):(g(I?.browserContext,\"CBrowserViewWindowFocusCoordinator Blurring main window\"),A(I.browserContext))}}";
      const bindGetter='get(){let c=s.value.bind(this);return Object.prototype.hasOwnProperty.call(this,e)||Object.defineProperty(this,e,{value:c}),c}';
      const boundShape=d=>!!d&&'value'in d&&typeof d.value==='function'&&d.writable===false&&
        d.enumerable===false&&d.configurable===false&&d.value.name==='bound OnTreeActivated'&&
        d.value.length===1&&text(d.value)==='function () { [native code] }';
      try{
        if(!menuGameEdgeCurrent(game))return skip('registered-focus-origin-edge-expired');
        if(!correctionCurrent())return skip('window-correction-owner-ended');
        const ui=window.SteamUIStore,manager=ui?.NavigationManager,browser=w.BrowserWindow,info=w.params?.browserInfo;
        const menuStore=w.MenuStore;
        const context=data(w,'m_FocusNavContext'),tree=context?.m_LastActiveFocusNavTree;
        result.heldContextPresent=!!context;result.focusTreePresent=!!tree;
        if(!context||!tree||!manager||!browser||browser.browserInfo!==info||
           context.RootWindow!==browser||manager.GetActiveContext?.()!==context||tree.WindowContext!==context)
          return skip('held-active-context-unavailable');
        const treeWindow=tree.Window;
        const activeWindow=context.ActiveWindow;
        if(!treeWindow||activeWindow!==treeWindow){
          skip('active-tree-window-unconfirmed');
          if(request.menu==='quick-access'&&typeof game.qamCompositionCurrent==='function'&&
             treeWindow&&activeWindow===browser&&data(tree,'m_w)YMSTEAM"
R"YMSTEAM(indow')===treeWindow&&correctionCurrent())
            reassertMenuGamePopupActivation(receiver,target,result,null,focusCorrection,openingCurrent);
          return;
        }
        const windows=[],records=[],observations=[];let incomplete=false;
        result.coordinatorSelection={schema:1,scope:'held-root-active-tree-and-evaluation-windows',
          maximumWindows:3,diagnosticOnly:true,candidates:observations};
        const choices=[[browser,'receiver-root'],[treeWindow,'active-tree-window'],[window,'evaluation-window']];
        for(const [sourceWindow,origin]of choices){
          const seen=windows.find(value=>value.window===sourceWindow);
          if(seen){seen.observation.origins.push(origin);continue;}
          const observation={origins:[origin],present:false,profileVerified:false,registeredTreeCount:null,
            findReturnedRow:null,matchingDataRows:null,rowTreeSlot:null};
          observations.push(observation);
          const slot=Object.getOwnPropertyDescriptor(sourceWindow,'g_WindowFocusCoordinator');
          const coordinator=slot&&'value'in slot?slot.value:undefined;
          const holder={window:sourceWindow,slot,coordinator,observation};windows.push(holder);
          if(!coordinator){observation.status=slot?'coordinator-slot-unverified':'coordinator-unavailable';if(slot)incomplete=true;continue;}
          observation.present=true;
          const duplicate=records.find(value=>value.coordinator===coordinator);
          if(duplicate){observation.status='same-coordinator';observation.sameAsCandidate=observations.indexOf(duplicate.observation);continue;}
          const proto=Object.getPrototypeOf(coordinator),ctor=data(proto,'constructor');
          const rows=data(coordinator,'m_rgTrees'),find=coordinator.FindTree,viewLookup=coordinator.GetActiveBrowserViewWithinTree;
          const descriptor=proto&&Object.getOwnPropertyDescriptor(proto,'OnTreeActivated');
          observation.registeredTreeCount=Array.isArray(rows)?Math.min(rows.length,129):null;
          const record={coordinator,proto,ctor,rows,find,viewLookup,descriptor,holder,observation,qualified:false};records.push(record);
          if(!Array.isArray(rows)||rows.length>128||ctor?.prototype!==proto||text(ctor)!==expectedCoordinator||
             text(find)!=='FindTree(M){return this.m_rgTrees.find(D=>D.tree==M)}'||
             text(viewLookup)!=='GetActiveBrowserViewWithinTree(M){return this.FindTree(M)?.browser}'||
             !descriptor||text(descriptor.get)!==bindGetter){observation.status='coordinator-profile-unverified';incomplete=true;continue;}
          observation.profileVerified=true;
          const unverifiedRows=rows.filter(value=>{const d=value&&Object.getOwnPropertyDescriptor(value,'tree');return !d||!('value'in d);}).length;
          observation.unverifiedRowCount=unverifiedRows;
          if(unverifiedRows){observation.status='registration-tree-slot-unverified';incomplete=true;continue;}
          const row=find.call(coordinator,tree),matches=rows.filter(value=>data(value,'tree')===tree);
          record.row=row;record.matches=matches.length;record.qualified=true;
          observation.findReturnedRow=!!row;observation.matchingDataRows=matches.length;
          const rowSlot=row&&Object.getOwnPropertyDescriptor(row,'tree');
          observation.rowTreeSlot=rowSlot?'value'in rowSlot?'data':'accessor':row?'missing':null;
          observation.status=!row?'tree-not-registered':matches.length!==1||matches[0]!==row?'registered-row-unconfirmed':'registered-tree-matched';
          record.matched=!!row&&matches.length===1&&matches[0]===row;
        }
        result.coordinatorPresent=observations.some(value=>value.present);
        result.coordinatorSelection.complete=!incomplete;
        if(incomplete)return skip('coordinator-scope-incomplete');
        const selected=records.filter(value=>value.matched);
        result.coordinatorSelection.uniqueRegisteredCoordinators=selected.length;
        if(selected.length!==1){
          skip(selected.length?'registered-tree-coordinator-ambiguous':'registered-tree-unconfirmed');
          if(selected.length===0&&correctionCurrent())reassertMenuGamePopupActivation(receiver,target,result,null,focusCorrection,openingCurrent);
          return;
        }
        const selectedRecord=selected[0],{coordinator,proto,ctor,rows,find,viewLookup,descriptor,row,holder}=selectedRecord;
        result.coordinatorSelection.selectedOrigins=[...holder.observation.origins];
        result.registeredTreeCount=rows.length;
        const browserContext=data(row,'browserContext'),owner=data(browserContext,'ownerWindow'),view=data(row,'browser');
        const noView=()=>{const d=Object.getOwnPropertyDescriptor(row,'browser');return d?'value'in d&&d.value==null:!('browser'in row);};
        const treeActive=tree.BIsActive?.(),contextActive=tree.BIsContextActive?.();
        Object.assign(result,{registeredTreeConfirmed:true,ownerWindowPresent:!!owner,
          ownerIsRoot:owner===browser,ownerIsTreeWindow:!!owner&&owner===treeWindow,
          ownerIsActiveWindow:!!owner&&owner===context.ActiveWindow,treeContextIsHeld:tree.WindowContext===context,
          treeIsActive:typeof treeActive==='boolean'?treeActive:null,
          treeContextIsActive:typeof contextActive==='boolean'?contextActive:null,browserViewPresent:view!=null});
        if(!owner||!noView()||owner!==browser||context.ActiveWindow!==treeWindow||tree.WindowContext!==context||
           treeActive!==true||contextActive!==true)return skip('registered-tree-owner-unconfirmed');
        const client=owner.SteamClient,api=client?.Window,mark=api?.MarkLastFocused,key=api?.SetKeyFocus;
        if(typeof mark!=='function'||typeof key!=='function')return skip('registered-owner-native-api-unavailable');
        const own=Object.getOwnPropertyDescriptor(coordinator,'OnTreeActivated');
        result.callbackRepresentation=boundShape(own)?'original-bind-shape':'unknown';
        if(!boundShape(own))return skip('coordinator-bound-method-unverified');
        const callback=own.value,running=ui.m_runningAppIDs;
        const slotCurrent=holder=>{
          const d=Object.getOwnPropertyDescriptor(holder.window,'g_WindowFocusCoordinator'),before=holder.slot;
          return !before?!d:!!d&&('value'in d)===('value'in before)&&
            ('value'in before?d.value===before.value:d.get===before.get&&d.set===before.set);
        };
        const registeredMethod=(record,key)=>
          (Object.getOwnPropertyDescriptor(record.coordinator,key)??Object.getOwnPropertyDescriptor(record.proto,key))?.value;
        const registrationsCurrent=(checkReaders=true)=>{
          if(!windows.every(slotCurrent))return false;
          for(const record of records){
            if(!record.qualified)continue;
            const c=record.coordinator;
            if(Object.getPrototypeOf(c)!==record.proto||data(record.proto,'constructor')!==record.ctor||
               record.ctor.prototype!==record.proto||Object.getOwnPropertyDescriptor(record.proto,'OnTreeActivated')?.get!==record.descriptor.get||
               data(c,'m_rgTrees')!==record.rows||record.rows.length>128)return false;
            if(checkReaders&&(c.FindTree!==record.find||c.GetActiveBrowserViewWithinTree!==record.viewLookup))return false;
            if(!checkReaders&&(registeredMethod(record,'FindTree')!==record.find||
               registeredMethod(record,'GetActiveBrowserViewWithinTree')!==record.viewLookup))return false;
            // Reject changed/accessor rows before invoking original FindTree.
            let matches=0,firstMatch;
            for(let i=0;i<record.rows.length;++i){
              const value=data(record.rows,String(i));
              const d=value&&Object.getOwnPropertyDescriptor(value,'tree');
              if(!d||!('value'in d))return false;
              if(d.value===tree&&++matches===1)firstMatch=value;
            }
            if(matches!==record.matches||(record.matched&&(matches!==1||firstMatch!==record.row)))return false;
            if(checkReaders&&record.find.call(c,tree)!==record.row)return false;
          }
          return true;
        };
        const registeredOw)YMSTEAM"
R"YMSTEAM(nerCurrent=()=>data(row,'browserContext')===browserContext&&
          data(browserContext,'ownerWindow')===owner&&noView()&&data(coordinator,'OnTreeActivated')===callback;
        const current=()=>game.current()&&game.entry?.current?.()&&window.SteamUIStore===ui&&
          ui.NavigationManager===manager&&ui.m_runningAppIDs===running&&Array.isArray(running)&&
          running.length===1&&(running[0]>>>0)===game.appid&&game.registered===String(game.appid)&&
          menuShortFocusAppMatches(game)&&w.BrowserWindow===browser&&browser.browserInfo===info&&
          w.params.browserInfo===info&&w.MenuStore===menuStore&&menuStore.GetOpenSideMenu()===(request.menu==='main'?1:2)&&
          w.CompositionStateStore?.GetCompositionState?.()===2&&data(w,'m_FocusNavContext')===context&&
          context.RootWindow===browser&&manager.GetActiveContext()===context&&context.m_LastActiveFocusNavTree===tree&&
          context.ActiveWindow===treeWindow&&tree.WindowContext===context&&tree.Window===treeWindow&&
          tree.BIsActive()===true&&tree.BIsContextActive()===true&&registrationsCurrent()&&
          registeredOwnerCurrent()&&owner.SteamClient===client&&client.Window===api&&
          api.MarkLastFocused===mark&&api.SetKeyFocus===key&&game.current()&&game.entry?.current?.()&&
          game.qamCompositionCurrent?.()!==false&&
          ui.m_runningAppIDs===running&&running.length===1&&(running[0]>>>0)===game.appid;
        if(!correctionCurrent()||!current())return skip('registered-focus-owner-changed-before-callback');
        if(!menuGameEdgeCurrent(game))return skip('registered-focus-origin-edge-expired');
        // Those public readers can synchronously replace the active target.
        // Finish on the held navigation and registration slots without calling FindTree again.
        if(w.MenuStore!==menuStore||data(w,'m_FocusNavContext')!==context||
           data(manager,'m_ActiveContext')!==context||data(context,'m_rootWindow')!==browser||
           data(context,'m_activeWindow')!==treeWindow||data(context,'m_LastActiveFocusNavTree')!==tree||
           data(tree,'m_context')!==context||data(tree,'m_window')!==treeWindow||openingCurrent?.()===false||
           !registrationsCurrent(false)||!registeredOwnerCurrent())
          return skip('registered-focus-owner-changed-before-callback');
        mutated=true;result.callbackSubmitted=true;result.status='original-focus-callback-submitted';
        try{
          const reply=callback.call(coordinator,tree);
          if(reply&&typeof reply.then==='function'){
            Promise.resolve(reply).catch(()=>{});result.status='original-focus-callback-uncertain';
          }
        }catch{result.status='original-focus-callback-uncertain';}
        if(!current())result.status='registered-focus-owner-ended-after-callback';
      }catch{result.reason='registered-focus-observation-unavailable';}
    };

    const syncMenuGameState = (receiver, menuStoreCurrent=null) => {
      const game=receiver?.game;
      if(!game)return null;
      if(!game.current())fail('steam-menu-game-window-changed');
      if(game.overlayOnly)return {status:'held-overlay-only',stateWritten:false};
      if(game.registered===game.logical)return {status:'exact-identity',stateWritten:false};
      const w=receiver.window;
      let menu,state;
      try{
        if(menuStoreCurrent?.()===false)return {status:'native-registration-menu-owner-ended',stateWritten:false};
        menu=w.MenuStore.GetOpenSideMenu();
        state=w.CompositionStateStore?.GetCompositionState?.();
      }catch(error){
        // The locked QAM key returned already. A failed optional read cannot
        // write alias state, but the original menu readback can still finish.
        if(!game.qamCompositionCurrent)throw error;
        if(!game.current())fail('steam-menu-game-window-changed');
        if(!game.qamCompositionCurrent())fail('steam-qam-game-composition-changed-after-key');
        return {status:'native-registration-observation-unavailable',stateWritten:false};
      }
      const entry=game.entry;
      const ending=menu===0&&entry?.activated&&entry.current?.();
      if(!ending){
        // A screensaver, keyboard, modal or unknown state does not authorize forcing an overlay visible.
        if(!((menu===0&&state===0)||([1,2].includes(menu)&&state===2)))
          return {status:'composition-not-settled',stateWritten:false};
        if(!game.current())fail('steam-menu-game-window-changed');
        const alreadySynchronized=entry?.lastState===state;
        if(alreadySynchronized&&!game.qamCompositionCurrent)return {status:'native-registration-state-synchronized',stateWritten:false,composition:state};
        if(!entry?.current?.())return {status:'native-registration-owner-ended',stateWritten:false};
        if(alreadySynchronized)return {status:'native-registration-state-synchronized',stateWritten:false,composition:state};
      }
      // The optional readback above can outlive the held composition. Skip
      // only the alias write, not the already-delivered button receipt.
      if(game.qamCompositionCurrent){
        let owned=false;
        try{owned=game.qamCompositionCurrent();}catch{}
        if(!owned){
          // Closing still retires our hooks, without publishing to the old host.
          if(ending)entry.dispose(false);
          return {status:'native-registration-composition-owner-ended',stateWritten:false,composition:state};
        }
      }
      if(menuStoreCurrent?.()===false)return {status:'native-registration-menu-owner-ended',stateWritten:false};
      mutated=true;const written=entry.submit(ending?0:state);
      if(ending){
        entry.dispose(false);
        return {status:'native-registration-menu-ended',stateWritten:written,composition:state};
      }
      return {status:written?'native-registration-state-submitted':'native-registration-state-uncertain',stateWritten:written,composition:state};
    };

    const menuReceiver = (handler, trace=null) => {
      const s=window.SteamUIStore, active=s?.ActiveWindowInstance;
      if(trace){trace.version=3;trace.lookup='not-needed-active-overlay';}
      try {
        if(active?.IsGamepadUIOverlayWindow?.()===true && typeof active[handler]==='function')
          return {window:active,source:'steam-active-context'};
        const focus=window.FocusedAppWindowStore, store=s?.WindowStore;
        const app=focus?.GetFocusedOverlayAppID?.(), pid=focus?.GetFocusedOverlayPID?.();
        if(trace){
          trace.lookup=!Number.isInteger(app)||app<=0||app>0xffffffff?'focused-app-invalid':
            !Number.isInteger(pid)||pid<0||pid>0xffffffff?'focused-pid-invalid':
            'lookup-api-unavailable';
          // Classify only the failed lookup's already-read primitive value.
          // Do not export an AppID/PID, scan overlays or add diagnostic reads.
          if(trace.lookup==='focused-app-invalid'||trace.lookup==='focused-pid-invalid'){
            const value=trace.lookup==='focused-app-invalid'?app:pid;
            trace.focusValueKind=value==null?'missing':typeof value!=='number'?'other-type':
              value===0?'zero':Number.isInteger(value)&&value>=-0x80000000&&value<0?'signed':
              'invalid-number';
          }
        }
        if(Number.isInteger(app)&&app>0&&app<=0xffffffff && Number.isInteger(pid)&&pid>=0&&pid<=0xffffffff &&
            typeof store?.GetOverlayInstance==='function') {
          const overlay=store.GetOverlayInstance(app,pid);
          if(trace)trace.lookup=overlay?'not-gamepad-or-handler-unavailable':'overlay-not-found';
          if(overlay?.IsGamepadUIOverlayWindow?.()===true && typeof overlay[handler]==='function')
            {if(trace)trace.lookup='game-overlay-selected';return {window:overlay,source:'steam-focused-game-overlay'};}
        }
      } catch {if(trace)trace.lookup='optional-route-threw';} // Preserve original key fallback.
      return typeof active?.[handler]==='function'?{window:active,source:'steam-active-context'}:
        {window:s?.WindowStore?.GamepadUIMainWindowInstance,source:'steam-big-picture'};
    };
    // Passive receiver bookkeeping only. Native owns the click-only 750ms
 )YMSTEAM"
R"YMSTEAM(   // deadlines; this bridge never sleeps, starts a timer or sends a second toggle
    // from an asynchronous JS callback. A lost receiver edge is not permission.
    const qamFollowup = (w, phase, ticket, game=null, oneShot=false) => {
      const s=window.SteamUIStore, m=w?.MenuStore, now=Date.now();
      const result=(status,terminal=true,extra={})=>({status,terminal,...extra});
      const read=()=>{try{const v=m?.GetOpenSideMenu?.();return [0,1,2].includes(v)?v:null;}catch{return null;}};
      if(!w||!m||typeof w.OnQuickAccessButtonPressed!=='function')return result('receiver-unavailable');
      let state=window.__ymccQamFollowup;
      if(state?.version!==3||state.store!==s){
        state?.dispose?.();
        state={version:3,store:s,entries:[],ticket:null,gameGesture:null};
        state.dispose=()=>{for(const e of state.entries)try{if(e.window.OnQuickAccessButtonPressed===e.wrapper){if(e.own)Object.defineProperty(e.window,'OnQuickAccessButtonPressed',e.own);else delete e.window.OnQuickAccessButtonPressed;}}catch{}state.entries=[];state.ticket=null;state.gameGesture=null;};
        window.__ymccQamFollowup=state;
      }
      const validTicket=()=>ticket&&typeof ticket.id==='string'&&ticket.id.length<=96&&Number.isSafeInteger(ticket.startedAt)&&
        ticket.startedAt<=now&&now-ticket.startedAt<3000;
      const gameKey=game?JSON.stringify(['account','appid','gameid64','gamePid','gameCreated','steamPid','steamCreated',
        'hostPid','hostCreated','browserId','registeredAppid','registeredGameid64'].map(k=>request.menuGame[k])):null;
      const gesture=state.gameGesture;
      let entry=state.entries.find(e=>e.window===w&&e.menu===m);
      if(phase!=='prepare'){
        if(!validTicket())return result('expired');
        // Only the original registration, receiver, and edge can be observed.
        if(game&&(!gesture||gesture.id!==ticket.id||gesture.startedAt!==ticket.startedAt||
                  gesture.key!==gameKey||!entry||gesture.entry!==entry))return result('context-changed');
        if(!game&&gesture?.id===ticket.id)return result('context-changed');
      }
      if(!entry){
        // At most the current main/overlay contexts; restore an evicted wrapper.
        if(state.entries.length===2){const e=state.entries.shift();try{if(e.window.OnQuickAccessButtonPressed===e.wrapper){if(e.own)Object.defineProperty(e.window,'OnQuickAccessButtonPressed',e.own);else delete e.window.OnQuickAccessButtonPressed;}}catch{}}
        const own=Object.getOwnPropertyDescriptor(w,'OnQuickAccessButtonPressed');
        if(own&&(!('value'in own)||!own.configurable&&!own.writable))return result('receiver-not-writable');
        entry={window:w,menu:m,original:w.OnQuickAccessButtonPressed,own,serial:0,event:null,previous:null};
        entry.wrapper=function(...args){
          let event=null;
          try {event={serial:++entry.serial,at:Date.now(),before:read(),pending:false,failed:false,
            history:w.m_history?.location?.pathname,home:w.m_flLastHomePressMS};entry.previous=entry.event;entry.event=event;}catch{entry.event=null;}
          // Bookkeeping failures must never block Steam's original receiver.
          let value;try{value=entry.original.apply(this,args);}catch(error){if(event)event.failed=true;throw error;}
          if(event)try {
            event.opened=read()===2;
            if(value&&typeof value.then==='function'){
              event.pending=true;Promise.resolve(value).then(()=>{event.pending=false;event.opened=event.opened||read()===2;},()=>{event.pending=false;event.failed=true;});
            }
          }catch{event.failed=true;}
          return value;
        };
        try{w.OnQuickAccessButtonPressed=entry.wrapper;}catch{return result('receiver-not-writable');}
        if(w.OnQuickAccessButtonPressed!==entry.wrapper)return result('receiver-not-writable');
        state.entries.push(entry);
      }
      if(phase==='prepare'){
        if(game&&validTicket()&&game.current())
          state.gameGesture={id:ticket.id,startedAt:ticket.startedAt,key:gameKey,entry,serial:entry.serial+1};
        if(oneShot&&validTicket())entry.oneShot={id:ticket.id,startedAt:ticket.startedAt};
        return result('receiver-prepared');
      }
      checkAccount();
      if(window.SteamUIStore!==s||s.GetShowingLockScreen?.()||w.IsAnyVRWindow?.()||
          !(game?game.current():menuReceiver('OnQuickAccessButtonPressed').window===w)||w.MenuStore!==m||
          w.OnQuickAccessButtonPressed!==entry.wrapper)return result('context-changed');
      // An evaluation already sent before cancellation may return late. It
      // cannot replace a newer ticket, even when callbacks share a millisecond.
      if(state.ticket&&state.ticket.id!==ticket.id&&state.ticket.startedAt>=ticket.startedAt)return result('superseded');
      if(!state.ticket||state.ticket.id!==ticket.id){
        state.ticket={id:ticket.id,startedAt:ticket.startedAt,entry,event:null,attempts:0,lastSlot:0,lastAttemptAt:0};
      }
      const t=state.ticket;
      if(t.startedAt!==ticket.startedAt||t.entry!==entry)return result('context-changed');
      if(!t.event){
        // Retain two receiver edges. A delayed first observation must detect
        // a later physical/user press rather than adopt it as the original.
        if(game){
          if(entry.serial<gesture.serial)return result('waiting-receiver',false,{menu:read()});
          if(entry.event?.serial!==gesture.serial)return result('newer-user-input');
          t.event=entry.event;
        }else if(entry.previous?.at>=ticket.startedAt)t.event=entry.previous;
        else if(entry.event?.at>=ticket.startedAt)t.event=entry.event;
        else return result('waiting-receiver',false,{menu:read()});
      }
      if(entry.event!==t.event)return result('newer-user-input');
      // An existing open QAM means this press was a close request. Never reopen it.
      if(t.event.before===2)return result('close-request');
      if(t.event.before!==0&&t.event.before!==1)return result('menu-state-unknown');
      if(t.event.failed||t.handlerFailed)return result('receiver-failed');
      if(t.event.opened)return result('menu-was-opened');
      if(t.event.history!==w.m_history?.location?.pathname||t.event.home!==w.m_flLastHomePressMS)return result('other-navigation');
      const menu=read();
      if(menu===2)return result('menu-open',true,{menu,attempts:t.attempts});
      if(menu===null)return result('menu-state-unknown');
      if(menu!==t.event.before)return result('other-navigation');
      if(phase!=='retry')return result('awaiting-menu',false,{menu});
      if(game||entry.oneShot?.id===ticket.id&&entry.oneShot.startedAt===ticket.startedAt)
        return result('game-replay-disabled',true,{menu});
      const elapsed=now-ticket.startedAt;
      // Native schedules at 750/1500/2250ms. Late workers cannot bunch retries.
      const slot=Math.floor(elapsed/750);
      if(slot<1||slot>3||slot<=t.lastSlot||t.attempts>=3)return result('waiting-slot',false,{menu,attempts:t.attempts});
      t.lastSlot=slot;
      if(m.m_cSuppressRequests>0||t.handlerPending||t.event.pending)return result('steam-suppressed',false,{menu});
      if(t.lastAttemptAt&&now-t.lastAttemptAt<750)return result('waiting-spacing',false,{menu});
      ++t.attempts;t.lastAttemptAt=now;mutated=true;
      const value=entry.original.call(w); // Same receiver, exactly once for this slot.
      if(value&&typeof value.then==='function'){
        t.handlerPending=true;Promise.resolve(value).then(()=>{t.handlerPending=false;},()=>{t.handlerPending=false;t.handlerFailed=true;});
      }
      checkAccount();const after=read();
      return result(after===2?'menu-open':'supplement-sent',after===2||t.attempts===3,{menu:after,attempts:t.attempts,supplementSent:true});
    };
    const passiveQamFollowup=(w,phase,ticket,game,oneShot)=>{
      try{return qamFollowup(w,phase,ticket,game,oneShot);}catch{return {status:'recorder-unavailable',terminal:true};}
    };
    // Second evaluation of the SAME explicit QAM action. Native retains its
    // original power/process/host admission. This branch sends no second key,
    // performs no new discovery and)YMSTEAM"
R"YMSTEAM( consumes only the original alias ticket.
    if(request.menuGamePopupActivation!==undefined){
      const output={schema:1,scope:'held-active-qam-popup-original-activation',status:'not-attempted',
        callbackSubmitted:false,inputCapabilityGranted:false,physicalInputProven:false,activationPhase:'native-followup'};
      const finish=reason=>{if(reason)output.reason=reason;return {ok:true,mutated,menuPopupActivation:output,via:'live'};};
      if(request.operation!=='menu.qam.observe'||request.menu!=='quick-access'||
         typeof request.menuGamePopupActivation!=='string'||!/^[A-Za-z0-9._:-]{1,96}$/.test(request.menuGamePopupActivation)||
         !request.menuGame||typeof request.menuGame!=='object'||Array.isArray(request.menuGame))
        fail('invalid-steam-menu-popup-continuation');
      const entry=window.__ymccMenuGameAlias,descriptor=entry&&Object.getOwnPropertyDescriptor(entry,'popupActivationPending');
      const pending=descriptor&&'value'in descriptor?descriptor.value:null;
      if(!pending||!Object.isFrozen(pending)||pending.id!==request.menuGamePopupActivation||
         pending.receiver?.game?.entry!==entry)return finish('popup-ticket-not-current');
      for(const key of ['version','appid','gameid64','account','gamePid','gameCreated','steamPid','steamCreated',
                       'hostPid','hostCreated','browserId','registeredAppid','registeredGameid64'])
        if(request.menuGame[key]!==pending.proof[key])return finish('popup-ticket-identity-changed');
      // Consume before any observable source read; rejected and uncertain
      // continuations are never retried or made available to a newer request.
      delete entry.popupActivationPending;
      if(entry.disposed||window.__ymccMenuGameAlias!==entry)return finish('popup-ticket-owner-ended');
      if(pending.receiver.game.qamCompositionCurrent?.()===false)return finish('popup-composition-owner-changed');
      const target={},focus={menuTreeActivation:output};
      reassertMenuGamePopupActivation(pending.receiver,target,focus,pending);
      return {ok:true,mutated,menuPopupActivation:focus.menuTreeActivation,via:'live'};
    }
    if(request.operation==='menu.qam.dispose'&&request.menuGameDisposeOnly===true){
      const alias=window.__ymccMenuGameAlias,owned=!!alias,traceTarget={};
      alias?.dispose?.(true);
      projectMenuGameInputTrace({game:{entry:alias}},traceTarget,'dispose');
      return {ok:true,mutated:owned,menuGameState:{status:'disposed',...traceTarget},via:'live'};
    }
    if(request.operation==='menu.inspect'&&request.menuGameRead===true){
      const end=request.menuReadEndMs,budget=request.menuReadBudgetMs??4000;
      // Clock changes during resume must not extend this read past its initial budget.
      let lastWall,lastMono,monoEnd;
      const remaining=end===undefined?null:()=>{
        const wall=Date.now(),mono=performance.now();
        if(!Number.isSafeInteger(end)||!Number.isSafeInteger(wall)||!Number.isFinite(mono)||
           wall>=end||wall<lastWall||mono<lastMono)fail('live-timeout');
        if(monoEnd===undefined){
          if(!Number.isSafeInteger(budget)||budget<=0)fail('live-timeout');
          monoEnd=mono+Math.min(end-wall,budget,4000);
        }
        if(mono>=monoEnd)fail('live-timeout');
        lastWall=wall;lastMono=mono;
        return Math.ceil(Math.min(end-wall,monoEnd-mono));
      };
      remaining?.();
      const accountObject=window.settingsStore?.m_CMInterface?.steamid;
      const account=accountObject?.GetAccountID?.();
      if(!Number.isInteger(account)||account<=0||window.SteamUIStore?.GetShowingLockScreen?.())fail('steam-menu-game-read-unavailable');
      remaining?.();
      const rows=await bounded(SteamClient.Overlay.GetOverlayBrowserInfo(),remaining);
      remaining?.();
      if(!Array.isArray(rows)||rows.length>16)fail('steam-menu-game-registration-invalid');
      // Snapshot browser fields once before sampling the current card's publication state.
      const menuGameBrowsers=rows.map(r=>({hostPid:r?.unPID,browserId:r?.nBrowserID,appid:r?.appID,gameid64:r?.gameID,browserType:r?.eBrowserType,uiMode:r?.eUIMode}));
      const hint=request.menuGamePublicationHint;
      if(hint!==undefined)remaining?.();
      let menuGamePublication,publicationCurrent;
      if(hint!==undefined)try{
        const {appid,gameid64}=hint;
        if(Number.isInteger(appid)&&appid>0&&appid<=0xffffffff&&typeof gameid64==='string'&&/^[1-9][0-9]{0,19}$/.test(gameid64)&&
           window.settingsStore?.m_CMInterface?.steamid===accountObject&&accountObject.GetAccountID()===account){
          const full=BigInt(gameid64),shortcut=(full>>32n)===BigInt(appid)&&(full&0xffffffffn)===0x02000000n;
          const exactIdentity=shortcut||(appid<=0xffffff&&full===BigInt(appid));
          const ui=window.SteamUIStore,appStore=window.appStore,apps=appStore?.m_mapApps;
          const a=apps?.get?.(appid),b=appid===(appid|0)?a:apps?.get?.(appid|0),overview=a??b,source=ui?.m_runningAppIDs;
          const runningCount=Array.isArray(source)?source.length:null;
          const runningKnown=runningCount!==null&&runningCount<=32;
          // The observable may return a fresh array or mutate in place.
          const running=runningKnown?Array.prototype.slice.call(source,0,runningCount):source;
          publicationCurrent=()=>{
            if(window.SteamUIStore!==ui||window.appStore!==appStore||appStore?.m_mapApps!==apps)return false;
            // Shortcuts can be republished under either signed or unsigned
            // keys in the same map. Revalidate references, not display getters.
            if(shortcut&&apps!=null&&(apps.get(appid)!==a||
               (appid!==(appid|0)&&apps.get(appid|0)!==b)))return false;
            const live=ui?.m_runningAppIDs;
            if(!runningKnown)return live===source;
            if(!Array.isArray(live)||live.length!==runningCount)return false;
            for(let i=0;i<runningCount;++i)if(live[i]!==running[i])return false;
            return true;
          };
          // An empty Running list with an incomplete Overview is timing only.
          // Native distinguishes an empty inventory from verified foreign hosts.
          const emptyRunning=appStore!=null&&runningCount===0;
          const isApp=id=>Number.isInteger(id)&&id>=-0x80000000&&id<=0xffffffff&&(id>>>0)===appid;
          const unlocked=ui?.GetShowingLockScreen?.()===false;
          if(exactIdentity&&unlocked&&apps==null&&
             ((runningKnown&&running.some(isApp))||running==null||emptyRunning)){
            // Browser rows can publish before either store. Report visibility
            // only; Native independently owns row/PID attribution and the recheck.
            menuGamePublication={overviewState:'missing',displayStatus:null,runningListed:runningKnown?!emptyRunning:null,pending:true};
          }else if(exactIdentity&&unlocked&&typeof apps?.get==='function'&&
             !(a!=null&&b!=null&&a!==b)&&(runningKnown||running==null)&&
             (overview==null||typeof overview==='object'&&!Array.isArray(overview))){
            const id=overview?.gameid,app=overview?.appid,type=overview?.app_type;
             // A bound shortcut alias and the Running list can both be unpublished.
             // With no list, count every plausible row; no independent app can
             // be excluded yet. This hint grants only the existing native pause.
             const boundAlias=()=>{
               if(!shortcut||typeof id!=='string'||!isApp(app)||!Number.isInteger(type)||(type&0x40000000)===0)return false;
               const u32=n=>Number.isInteger(n)&&n>0&&n<=0xffffffff;
               const candidates=menuGameBrowsers.filter(row=>{
                 if(row.browserType!==0||row.uiMode!==4||!u32(row.hostPid)||!u32(row.browserId)||!u32(row.appid))return false;
                 if((row.appid===appid&&row.gameid64===gameid64)||
                    (row.gameid64===String(appid)&&(row.appid===appid||row.appid===(appid&0xffffff))))return true;
                 if(row.appid>0xffffff||row.gameid64!==String(row.appid))return false;
                 // Ignore a distinct base row only for this timing hint)YMSTEAM"
R"YMSTEAM(, and
                 // only when Steam already publishes it as its own native app.
                 if(row.gameid64===id||!runningKnown||!running.includes(row.appid))return true;
                 const other=apps.get(row.appid),otherType=other?.app_type;
                 return !(other?.appid===row.appid&&other.gameid===row.gameid64&&
                   Number.isInteger(otherType)&&otherType>=-0x80000000&&otherType<=0xffffffff&&
                   (otherType&0x40000000)===0&&[1,4].includes(other.local_per_client_data?.display_status));
               });
               if(candidates.length!==1)return false;
               const row=candidates[0];
               return row.gameid64===id&&menuGameBrowsers.filter(other=>other.hostPid===row.hostPid).length===1&&
                 (row.appid===appid||!runningKnown||!running.some(other=>Number.isInteger(other)&&other>=-0x80000000&&other<=0xffffffff&&(other>>>0)===row.appid));
             };
             const aliasPending=id!=null&&id!==gameid64&&boundAlias();
             if((id==null||id===gameid64||aliasPending)&&(app==null||isApp(app))&&
               (type==null||Number.isInteger(type)&&type>=-0x80000000&&type<=0xffffffff&&(((type&0x40000000)!==0)===shortcut))){
               const overviewState=overview==null?'missing':id==null||aliasPending||app==null||type==null?'partial':'complete';
              const status=overviewState==='complete'?overview.local_per_client_data?.display_status:null;
              // Missing list is not an observed empty list or Running proof.
              const runningListed=runningKnown?running.some(isApp):null;
              if(status==null||Number.isInteger(status)&&status>=0&&status<=0xffffffff)
                menuGamePublication={overviewState,displayStatus:status??null,runningListed,pending:!runningListed||![1,4].includes(status)};
            }
          }
          // The card identity can publish before its per-client display status.
          if(emptyRunning&&menuGamePublication&&menuGamePublication.displayStatus===null)
            menuGamePublication[rows.length===0?'runningListEmpty':'runningListEmptyWithBrowsers']=true;
        }
      }catch{menuGamePublication=undefined;} // Optional cache evidence grants only a pause, never a key or a host.
      const finalAccount=window.settingsStore?.m_CMInterface?.steamid;
      if(finalAccount?.GetAccountID?.()!==account||window.SteamUIStore?.GetShowingLockScreen?.())
        fail('steam-menu-game-read-unavailable');
      // The final account and lock getters may themselves replace a store.
      // Drop only the optional timing hint without repeating the browser read.
      if(menuGamePublication)remaining?.();
      if(menuGamePublication)try{
        if(finalAccount!==accountObject||!publicationCurrent())menuGamePublication=undefined;
      }catch{menuGamePublication=undefined;}
      remaining?.();
      return {ok:true,mutated:false,observedAccount:account,menuGameBrowsers,
        ...(menuGamePublication?{menuGamePublication}:{}),via:'live'};
    }
    if(request.operation==='menu.qam.dispose'){
      checkAccount();window.__ymccQamFollowup?.dispose?.();delete window.__ymccQamFollowup;
      return {ok:true,mutated:false,qamRecovery:{status:'disposed',terminal:true},via:'live'};
    }
    if (['menu.qam.prepare','menu.qam.observe','menu.qam.retry'].includes(request.operation)) {
      if(request.qamRoute!==undefined)fail('invalid-steam-qam-route');
      checkAccount();
      const receiver=request.menuGame?await menuGameReceiver('OnQuickAccessButtonPressed',request.menuGame,{},false,null,true):menuReceiver('OnQuickAccessButtonPressed');
      const w=receiver.window;
      const phase=request.operation.slice('menu.qam.'.length);
      stage='qam-followup';
      const recovery=qamFollowup(w,phase,request.qamFollowup,receiver.game);
      mutated=recovery.supplementSent===true;
      const menuGameState=phase==='prepare'||request.menuGame?null:syncMenuGameState(receiver);
      if(menuGameState)recovery.menuGameState=menuGameState;
      projectMenuGameInputTrace(receiver,recovery,'receipt');
      return {ok:true,mutated,qamRecovery:recovery,via:'live'};
    }
    const existingGameReceiverOnly=Object.hasOwn(request,'menuGameExistingReceiverOnly');
    if(existingGameReceiverOnly&&(request.menuGameExistingReceiverOnly!==true||request.operation!=='menu.button'||
       request.menu!=='quick-access'||request.qamRoute!=='game'||!request.menuGame||request.qamFollowup!=null))
      fail('steam-menu-game-existing-receiver-mode-invalid');
    if (['menu.button', 'menu.toggle', 'menu.inspect'].includes(request.operation)) {
      if (!['main', 'quick-access'].includes(request.menu)) fail('invalid-steam-menu');
      const s = window.SteamUIStore;
      // GLOBAL functional-key semantics. Steam, not an OS HWND/PID chosen by
      // YMCC, supplies its own routing context. Never focus or activate a window.
      const handler = request.menu === 'main' ? 'OnHomeButtonPressed' : 'OnQuickAccessButtonPressed';
      const route=request.qamRoute, strictGame=route==='game', strictMain=route==='steam-main';
      if(route!==undefined&&(request.operation!=='menu.button'||request.menu!=='quick-access'||
          !(strictGame&&request.menuGame||strictMain&&!request.menuGame)))fail('invalid-steam-qam-route');
      let qamDeadline=null;
      const homeEdge=request.homeOverlayEdge!==undefined;
      if(homeEdge&&(request.operation!=='menu.button'||request.menu!=='main'||!request.menuGame||route!==undefined))
        fail('steam-menu-game-witness-invalid');
      if(homeEdge||strictGame||(strictMain&&request.qamEdge!==undefined)){
        menuTarget={buttonDispatch:'not-invoked'};
        const {issuedAt,deadline}=(homeEdge?request.homeOverlayEdge:request.qamEdge)??{};
        if(!Number.isSafeInteger(issuedAt)||issuedAt<=0||!Number.isSafeInteger(deadline)||deadline<issuedAt||deadline-issuedAt>3000)
          fail(strictGame?'steam-qam-game-edge-invalid':'steam-qam-main-edge-invalid');
        // The Windows/CDP clock bridge never grants a fresh gesture at eval
        // start. The local monotonic cap also covers jumps during this eval.
        let lastWall=Date.now(),lastMono=performance.now();
        const entryWall=lastWall,entryMono=lastMono,monoEnd=lastMono+(deadline-lastWall);
        qamDeadline=()=>{
          const wall=Date.now(),mono=performance.now();
          if(!Number.isSafeInteger(wall)||!Number.isFinite(monoEnd)||!Number.isFinite(mono)||
             lastWall<issuedAt||wall<lastWall||wall>deadline||mono<lastMono||mono>monoEnd){
            // Use the existing samples only. Never extend a gesture after wake.
            const delta=value=>Number.isFinite(value)?Math.max(-60000,Math.min(60000,Math.round(value))):null;
            const cause=!Number.isSafeInteger(wall)||!Number.isFinite(monoEnd)||!Number.isFinite(mono)?'clock-invalid':
              lastWall<issuedAt?'before-issue':wall<lastWall?'wall-regressed':wall>deadline?'wall-expired':
              mono<lastMono?'monotonic-regressed':'monotonic-expired';
            menuTarget.gestureClock={cause,budgetMs:deadline-issuedAt,entryOffsetMs:delta(entryWall-issuedAt),
              wallOffsetMs:delta(wall-issuedAt),elapsedMs:delta(mono-entryMono)};
            fail(strictGame?'steam-qam-game-edge-expired':'steam-qam-main-edge-expired');
          }
          lastWall=wall;lastMono=mono;
          return Math.floor(Math.min(deadline-wall,monoEnd-mono))+1;
        };
        qamDeadline();
      }
      const routeTrace={};
      const main=strictMain?s?.WindowStore?.GamepadUIMainWindowInstance:null;
      const mainCurrent=()=>window.SteamUIStore===s&&s?.WindowStore?.GamepadUIMainWindowInstance===main&&
        main?.WindowType===0&&main.IsOverlayWindow?.()===false&&main.BHasMenus?.()===true;
      if(strictMain&&!mainCurrent())fail('steam-qam-main-unavailable');
      const receiver=strictMain?{window:main,source:'steam-confirmed-main'}:request.menuGame?
        await menuGameReceiver(handler,request.menuGame,routeTrace,!existingGameReceiverOnly&&request.operation==='menu.button'&&request.menu==='quick-access',qamDeadline,false,existingGameRec)YMSTEAM"
R"YMSTEAM(eiverOnly,request.menuGameOlderBrowser):
        menuReceiver(handler,routeTrace), w=receiver.window;
      receiver.game?.finishMenuHandoff?.();
      const m = w?.MenuStore;
      const menuStoreBacking = () => {
        const slot=Object.getOwnPropertyDescriptor(w,'m_MenuStore');
        return slot&&Object.hasOwn(slot,'value')?slot.value:undefined;
      };
      const heldRoute=strictGame||strictMain||homeEdge;
      const heldMenuStoreBacking=heldRoute&&m!=null&&menuStoreBacking()===m;
      menuTarget = { source: receiver.source,
        windowType: Number.isInteger(w?.WindowType) ? w.WindowType : null, isGameOverlay: !!w?.IsOverlayWindow?.(),
        handler, keyboardFallback: false, runtimeAccepted: false,
        routing:routeTrace,...(request.menu==='quick-access'||homeEdge?{buttonDispatch:'not-invoked'}:{}) };
      if (!s || !w || typeof w[handler] !== 'function') fail('live-api-unavailable');
      // Keep Steam's lock/VR boundaries, but do not treat keyboard modifiers,
      // OS foreground ownership or a hidden main window as key-admission gates.
      if (s.GetShowingLockScreen?.() || w.IsAnyVRWindow?.()) fail('steam-menu-blocked');
      const readMenu = () => {
        try { const value = m?.GetOpenSideMenu?.(); return [0, 1, 2].includes(value) ? value : null; }
        catch { return null; }
      };
      // Explicit locked-game diagnostics include exact and alias registrations
      // for comparison. Keep the older non-strict observation alias-only. Steam
      // getters read existing navigation caches; no focus/input setter, event,
      // subscription, timer or alternate receiver is installed here.
      let beforeFocusCache=null;
      const observeMenuInputContext = phase => {
        if(!receiver.game||!strictGame&&receiver.game.registered===receiver.game.logical)return;
        try {
          const probe=read=>{try{return read();}catch{return undefined;}};
          const focused=probe(()=>typeof s.GetFocusedWindowInstance==='function'?s.GetFocusedWindowInstance():undefined);
          const active=probe(()=>s.ActiveWindowInstance);
          const navigationActive=probe(()=>w.FocusNavActiveSubscribableValue?.Value);
          const overlayAppid=probe(()=>window.FocusedAppWindowStore?.GetFocusedOverlayAppID?.());
          const overlayPid=probe(()=>window.FocusedAppWindowStore?.GetFocusedOverlayPID?.());
          // Inspect only existing caches. An inherited context may have a
          // different RootWindow; identity and tree ownership stay separate.
          const manager=probe(()=>s.NavigationManager);
          const activeContext=probe(()=>manager?.GetActiveContext?.());
          const receiverContext=probe(()=>w.m_FocusNavContext);
          const browser=probe(()=>w.BrowserWindow);
          const tree=probe(()=>receiverContext?.m_LastActiveNavTree);
          const focusTree=probe(()=>receiverContext?.m_LastActiveFocusNavTree);
          const objectKnown=v=>v!==null&&(typeof v==='object'||typeof v==='function');
          const contextKnown=objectKnown(receiverContext),activeKnown=objectKnown(activeContext);
          const related=read=>{const value=probe(read);return typeof value==='boolean'?value:null;};
          const navigation={
            receiverContextPresent:receiverContext===undefined?null:receiverContext!==null,
            activeContextPresent:activeContext===undefined?null:activeContext!==null,
            receiverContextIsActive:contextKnown&&activeKnown?receiverContext===activeContext:null,
            receiverInputSuppressed:contextKnown?related(()=>receiverContext.BIsGamepadInputSuppressed?.()):null,
            activeInputSuppressed:activeKnown?related(()=>activeContext.BIsGamepadInputSuppressed?.()):null,
            receiverRootIsBrowser:contextKnown&&objectKnown(browser)?related(()=>receiverContext.RootWindow===browser):null,
            receiverActiveWindowIsBrowser:contextKnown&&objectKnown(browser)?related(()=>receiverContext.ActiveWindow===browser):null,
            receiverTreePresent:contextKnown?tree===undefined?null:tree!==null:null,
            receiverTreeWindowIsBrowser:objectKnown(tree)&&objectKnown(browser)?related(()=>tree.Window===browser):null,
            receiverFocusTreePresent:contextKnown?focusTree===undefined?null:focusTree!==null:null,
            receiverFocusTreeWindowIsBrowser:objectKnown(focusTree)&&objectKnown(browser)?related(()=>focusTree.Window===browser):null,
          };
          const appidKnown=Number.isInteger(overlayAppid)&&overlayAppid>=-0x80000000&&overlayAppid<=0xffffffff;
          const pidKnown=Number.isInteger(overlayPid)&&overlayPid>=0&&overlayPid<=0xffffffff;
          const appid=appidKnown?overlayAppid>>>0:null;
          // Bounded reads of existing Steam caches only; never input authority.
          const {focusCache,mainMode,cachedAppid,cachedWindow}=readMenuFocusCache(s);
          if(phase==='before')beforeFocusCache=focusCache;
          const observed={
            steamFocusCache:{scope:'existing-qualified-cache-read',diagnosticOnly:true,cacheFreshnessKnown:false,
              mainInstanceUIMode:mainMode,focusedAppid:cachedAppid,
              focusedAppidUnsigned:cachedAppid===null?null:cachedAppid>>>0,focusedWindowID:cachedWindow,
              activationCallbackDelivery:'UNKNOWN',inputCapabilityGranted:false},
            navigationWindowPresent:focused===undefined?null:focused!==null,
            navigationWindowIsReceiver:focused===undefined?null:focused===w,
            activeWindowPresent:active===undefined?null:active!==null,
            activeWindowIsReceiver:active===undefined?null:active===w,
            receiverNavigationActive:typeof navigationActive==='boolean'?navigationActive:null,
            focusedOverlayAppid:appidKnown?overlayAppid:null,
            focusedOverlayAppidUnsigned:appid,
            focusedOverlayPid:pidKnown?overlayPid:null,
            focusedAppidMatchesRegistered:appidKnown?appid===request.menuGame.registeredAppid:null,
            focusedAppidMatchesLogical:appidKnown?appid===receiver.game.appid:null,
            focusedPidMatchesHeldHost:pidKnown?overlayPid===request.menuGame.hostPid:null,
            navigation,
          };
          (menuTarget.inputContext??={schema:1,scope:'selected-overlay-cached-navigation',diagnosticOnly:true,atomic:false})[phase]=observed;
        } catch {} // Missing/throwing diagnostics never change the original key.
      };
      // Menu observation is optional: a failed read-back is NOT a key gate.
      projectMenuGameInputTrace(receiver,menuTarget,'before');
      const before = readMenu(), menu = request.menu === 'main' ? 1 : 2;
      let panelFront, panelSerial, panelRun;
      if(menu===2&&before!==2)try{
        panelFront=window.__YMCC_DECKY_FRONTEND__;
        panelSerial=panelFront?.qamCommitSerial;
        panelRun=window.__YMCC_DECKY_MIRROR__?.runId;
      }catch{}
      checkAccount();
      observeMenuInputContext('before');
      if (request.operation === 'menu.inspect') {
        const gameState=syncMenuGameState(receiver);if(gameState)menuTarget.gameState=gameState;
        return {ok:true,mutated,before,menuTarget,via:'live'};
      }
      // Steam's current QAM handler drops the next press for 230 ms. Only
      // defer a new opening after our own confirmed close on this same menu.
      // This is a pre-dispatch wait, never a second key or a menu override.
      if(strictMain&&before===0&&qamDeadline&&window.__YMCC_MAIN_QAM_CLOSED__){
        const prior=window.__YMCC_MAIN_QAM_CLOSED__;
        Reflect.deleteProperty(window,'__YMCC_MAIN_QAM_CLOSED__');
        const handlerBefore=w[handler],bridge=window.__YMCC_DECKY_MIRROR__;
        const stillCurrent=()=>mainCurrent()&&s.ActiveWindowInstance===w&&w.MenuStore===m&&
          prior.menu?.deref?.()===m&&prior.stamp===w.m_flLastQuickAccessPressMS&&
          prior.home===w.m_flLastHomePressMS&&prior.route===w.m_locationPathname&&
          bridge?.runId===prior.runId&&bridge.revoked!==true&&window.__YMCC_DECKY_MIRROR__===bridge&&
          window.__YMCC_DECKY_FRONTEND__?.active===true&&w[handler]===handlerBefore&&
          s.GetShowingLockScreen?.()===false&&w.IsAnyV)YMSTEAM"
R"YMSTEAM(RWindow?.()===false&&
          s.BHomeAndQuickAccessButtonsEnabled?.()===true&&s.WindowStore?.BHasStandaloneKeyboard?.()===false&&
          m.m_cSuppressRequests===0&&m.GetQuickAccessTab?.()===prior.tab&&readMenu()===0;
        const elapsed=performance.now()-prior.stamp;
        const delay=Math.ceil(245-elapsed);
        if(elapsed>=0&&elapsed<230&&qamDeadline()>delay&&stillCurrent()&&
           typeof window.addEventListener==='function'&&typeof window.removeEventListener==='function'){
          let timer,retire,retired=false;
          try{
            await new Promise(resolve=>{
              retire=()=>{retired=true;resolve();};
              window.addEventListener('pagehide',retire);
              timer=setTimeout(resolve,delay);
            });
          }finally{
            clearTimeout(timer);window.removeEventListener('pagehide',retire);
          }
          qamDeadline();
          const age=performance.now()-prior.stamp;
          if(retired||age<230||age>460||!stillCurrent())fail('steam-qam-main-unavailable');
          menuTarget.reopenDelayMs=delay;
        }
      }
      // Both stopped and Running shortcuts can hit Steam's per-key debounce.
      // For Running, defer ONLY a fresh opening after our own confirmed close
      // on the same single, exact receiver. Consume even on a short budget:
      // an uncertain result cannot lend its predecessor to another gesture.
      const receiptGame=!!(receiver.game?.runningOverview||receiver.game?.exactQam);
      const gamePress=receiver.game?.stoppedOverlay&&qamDeadline&&(strictGame||homeEdge);
      const stampKey=menu===1?'m_flLastHomePressMS':'m_flLastQuickAccessPressMS';
      const otherKey=menu===1?'m_flLastQuickAccessPressMS':'m_flLastHomePressMS';
      const pressStamp=key=>{try{return Object.getOwnPropertyDescriptor(w,key)?.value;}catch{}};
      let closedGame;
      if(receiptGame)try{
        const prior=window.__YMCC_GAME_MENU_CLOSED__;
        if(prior&&Reflect.deleteProperty(window,'__YMCC_GAME_MENU_CLOSED__')&&!gamePress&&before===0&&
           prior.key===menu&&prior.game===receiver.game.logical&&prior.receiver.deref()===w&&
           prior.menu.deref()===m)closedGame=prior;
      }catch{} // No receipt: keep Steam's original button timing.
      if((gamePress||closedGame)&&before!==null){
        const stamp=pressStamp(stampKey),interval=menu===1?300:230;
        const age=Number.isFinite(stamp)&&stamp>0?performance.now()-stamp:Infinity;
        const delay=Math.ceil(interval+15-age);
        if(age>=0&&age<interval&&qamDeadline()>delay){
          const sibling=pressStamp(otherKey),browser=w.BrowserWindow,doc=browser?.document,fn=w[handler];
          const route=w.LocationPathName;
          const inputFree=()=>!w.GetShowingGlobalModal?.()&&!w.VirtualKeyboardManager?.IsShowingVirtualKeyboard?.Value;
          const canReopen=()=>{
            try{
              return inputFree()&&s.ActiveWindowInstance===w&&closedGame.stamp===stamp&&closedGame.sibling===sibling&&
                closedGame.doc.deref()===doc&&closedGame.route===route&&m.m_cSuppressRequests===0&&
                s.BHomeAndQuickAccessButtonsEnabled?.()===true&&s.WindowStore?.BHasStandaloneKeyboard?.()===false;
            }catch{return false;}
          };
          const symbol=Object.getOwnPropertySymbols(m).find(key=>key.description==='mobx administration');
          const admin=symbol&&m[symbol],value=admin?.target_===m&&admin.values_?.get('m_eOpenSideMenu');
          if(doc&&browser.closed===false&&typeof value?.observe_==='function'&&(!closedGame||canReopen())){
            let changed=false,off,timer;
            const retire=()=>{changed=true;};
            try{
              off=value.observe_(retire,false);
              window.addEventListener?.('pagehide',retire);
              await new Promise(resolve=>{timer=setTimeout(resolve,delay);});
            }finally{
              clearTimeout(timer);window.removeEventListener?.('pagehide',retire);off?.();
            }
            qamDeadline();
            menuTarget.gameKeyDelayMs=delay;
            const elapsed=performance.now()-stamp;
            if(changed||elapsed<interval||elapsed>interval+250||w.MenuStore!==m||w[handler]!==fn||
               w.BrowserWindow!==browser||browser.closed!==false||browser.document!==doc||w.LocationPathName!==route||
               pressStamp(stampKey)!==stamp||pressStamp(otherKey)!==sibling||readMenu()!==before||
               !(closedGame?canReopen():inputFree())||!receiver.game.current())fail('steam-menu-game-window-changed');
          }
        }
      }
      const remainingGesture=qamDeadline?.();
      // Only a fresh main-window opening can race the first plugin registration.
      // Let Decky's first TabsHook render see this gesture. Never replay a key.
      if(strictMain&&before===0&&(remainingGesture===undefined||remainingGesture>450)){
        let bridge,runId,active,pressHandler,stamp,selected,wall,mono;
        try{
          const candidate=window.__YMCC_DECKY_MIRROR__;
          if(candidate?.runId&&candidate.revoked!==true&&!window.__YMCC_DECKY_FRONTEND__?.active&&
             typeof window.addEventListener==='function'&&typeof window.removeEventListener==='function'){
            runId=candidate.runId;active=s.ActiveWindowInstance??null;pressHandler=w[handler];
            stamp=w.m_flLastQuickAccessPressMS;selected=m.GetQuickAccessTab();
            wall=Date.now();mono=performance.now();
            if(Number.isFinite(stamp)&&Number.isSafeInteger(selected))bridge=candidate;
          }
        }catch{}
        if(bridge){
          // Keep pagehide armed until dispatch resumes. The page can retire
          // synchronously after ready/timeout, before the await continuation.
          let timer,ready,retire,outcome,retired=false;
          try{
            outcome=await new Promise(resolve=>{
              ready=()=>resolve('ready');
              retire=()=>{retired=true;resolve('retired');};
              timer=setTimeout(()=>resolve('timeout'),450);
              window.addEventListener('ymcc-decky-frontend-ready',ready);
              window.addEventListener('pagehide',retire);
            });
          }finally{
            clearTimeout(timer);
            window.removeEventListener('ymcc-decky-frontend-ready',ready);
            window.removeEventListener('pagehide',retire);
          }
          const elapsed=performance.now()-mono,delta=Date.now()-wall;
          const currentActive=s.ActiveWindowInstance??null;
          if(retired||!(elapsed>=0&&elapsed<=650&&delta>=0&&delta<=650)||
             !mainCurrent()||w.MenuStore!==m||window.__YMCC_DECKY_MIRROR__!==bridge||bridge.revoked===true||
             s.GetShowingLockScreen?.()!==false||w.IsAnyVRWindow?.()!==false||m.m_cSuppressRequests>0||
             m.GetQuickAccessTab()!==selected||w.m_flLastQuickAccessPressMS!==stamp||readMenu()!==0||
             bridge.runId!==runId||w[handler]!==pressHandler||
             (currentActive!==active&&!(active==null&&currentActive===main)))
            fail('steam-qam-main-unavailable');
          menuTarget.frontendHandoff=outcome;
        }
      }
      if(request.operation==='menu.button'&&request.menu==='quick-access')returnMenuGameToRunning(receiver,menuTarget);
      qamDeadline?.();
      prepareMenuGameInputContext(receiver,menuTarget);
      qamDeadline?.();
       if(request.operation==='menu.button'&&request.menu==='quick-access'&&request.qamFollowup&&!receiver.game?.overlayOnly)
        passiveQamFollowup(w,'prepare',request.qamFollowup,receiver.game,strictGame||strictMain);
      let compositionBrowserBefore={known:false,browser:null};
      if(receiver.game){try{
        const browser=w.BrowserWindow,client=browser?.SteamClient,api=client?.Window,set=api?.SetComposition;
        compositionBrowserBefore={known:browser==null||!!client&&!!api&&typeof set==='function',browser,client,api,set};
        if(receiver.game.stoppedOverlay||receiver.game.runningOverview||receiver.game.exactQam&&before===menu){
          compositionBrowserBefore.doc=browser?.document;
          const watch=window.__ymccStoppedMenuWatch;
          compositionBrowserBefore)YMSTEAM"
R"YMSTEAM(.watched=watch?.menu.deref()===m&&watch.browser.deref()===browser;
        }
      }catch{}}
      // A handler getter is observable; capture it before the last held-owner check.
      const button=heldRoute?w[handler]:null;
      if(heldRoute&&typeof button!=='function'){
        stage=strictMain?'menu-main-handler-before-key':'menu-game-handler-before-key';fail('live-api-unavailable');
      }
      const snapshotMenuPress=()=>{
        try{
          const stamp=pressStamp(stampKey);
          const enabled=Object.getOwnPropertyDescriptor(s,'m_bHomeAndQuickAccessButtonsEnabled')?.value;
          return Number.isFinite(stamp)&&stamp>=0?{stamp,enabled}:null;
        }catch{return null;}
      };
      // A confirmed close needs the original press stamp even on a wrapped
      // handler. Leave the ordinary opening diagnostics source-bound.
      const closingGame=receiptGame&&before===menu;
      let pressBefore=strictMain||gamePress||closingGame?snapshotMenuPress():null;
      if(strictGame&&!gamePress&&!closingGame)try{
        // Source-bound diagnostic only; unknown Steam profiles keep the original behavior.
        if(Function.prototype.toString.call(button)==='OnQuickAccessButtonPressed(){if(!l.oy.BHomeAndQuickAccessButtonsEnabled()||l.oy.WindowStore.BHasStandaloneKeyboard())return;this.m_VirtualKeyboardManager.IsShowingVirtualKeyboard.Value&&this.m_VirtualKeyboardManager.SetVirtualKeyboardHidden();let C=performance.now();C-this.m_flLastQuickAccessPressMS<O||(this.m_flLastQuickAccessPressMS=C,this.m_MenuStore.ToggleSideMenu(u.Ez.QuickAccess))}')
          pressBefore=snapshotMenuPress();
      }catch{}
      // Do not turn a late native open into a close (or vice versa). Read
      // once from the original store before the final ownership checks. An
      // unavailable state read retains the prior original-button behavior.
      const commitMenu=heldRoute&&before!==null?readMenu():null;
      const menuBacking=()=>{
        // Match the shipped menu reader, then read its own data or the
        // shipped MobX value without reporting an observation to MobX.
        const field='m_eOpenSideMenu',descriptor=(o,k)=>o&&Object.getOwnPropertyDescriptor(o,k);
        const method=(o,k)=>(descriptor(o,k)??descriptor(Object.getPrototypeOf(o),k))?.value;
        const sourceIs=(fn,text)=>typeof fn==='function'&&Function.prototype.toString.call(fn)===text;
        try{
          const read=method(m,'GetOpenSideMenu'),d=descriptor(m,field);
          if(!d||!sourceIs(read,'GetOpenSideMenu(){return this.m_eOpenSideMenu}'))return null;
          if('value'in d)return {read,value:d.value};
          if(!sourceIs(d.get,'function(){return this[W].getObservablePropValue_(g)}'))return null;
          const symbols=Object.getOwnPropertySymbols(m);
          if(symbols.length>16)return null;
          const keys=symbols.filter(symbol=>symbol.description==='mobx administration');
          if(keys.length!==1)return null;
          const admin=descriptor(m,keys[0])?.value,map=descriptor(admin,'values_')?.value;
          if(descriptor(admin,'target_')?.value!==m||!map||
             !sourceIs(method(admin,'getObservablePropValue_'),'function(m){return this.values_.get(m).get()}')||
             !sourceIs(method(map,'get'),'function get() { [native code] }'))return null;
          const holder=Map.prototype.get.call(map,field),dehancer=descriptor(holder,'dehancer'),value=descriptor(holder,'value_');
          if(!holder||!dehancer||!('value'in dehancer)||dehancer.value!==undefined||!value||!('value'in value)||
             !sourceIs(method(holder,'get'),'function(){return this.reportObserved(),this.dehanceValue(this.value_)}')||
             !sourceIs(method(holder,'dehanceValue'),'function(j){return this.dehancer!==void 0?this.dehancer(j):j}'))return null;
          return {read,accessor:d.get,admin,map,holder,value:value.value};
        }catch{return null;}
      };
      const commitBacking=commitMenu!==null?menuBacking():null;
      const storeChanged=heldRoute&&w.MenuStore!==m;
      const alias=receiver.game?.entry;
      // An exact registration has no final alias check. Validate its held
      // host after the observable composition read, not before it.
      const checkHostAfterComposition=(strictGame||receiver.game?.homeHostHeld)&&!alias;
      if(receiver.game&&!checkHostAfterComposition&&!receiver.game.current()){
        if(strictGame&&alias)alias.dispose(false);
        fail('steam-menu-game-window-changed');
      }
      if(strictMain&&(!mainCurrent()||w.MenuStore!==m))fail('steam-qam-main-unavailable');
      const compositionChanged=receiver.game?.qamCompositionCurrent?.()===false;
      if(checkHostAfterComposition&&!receiver.game.current())fail('steam-menu-game-window-changed');
      if(compositionChanged)fail('steam-qam-game-composition-unconfirmed');
      if(strictGame&&alias&&!alias.current()){
        stage='menu-game-alias-before-key';alias.dispose(false);
        fail('steam-qam-game-alias-changed-before-key');
      }
      // The original QAM handler can toggle m_MenuStore directly. After the
      // final owner checks, compare its held data slot without another getter.
      if(storeChanged||heldMenuStoreBacking&&menuStoreBacking()!==m){
        if(strictMain)fail('steam-qam-main-unavailable');
        stage='menu-game-store-before-key';fail('steam-qam-menu-store-changed-before-key');
      }
      const finalBacking=commitBacking&&menuBacking();
      const sameMenuBacking=(a,b)=>a&&b&&a.read===b.read&&a.accessor===b.accessor&&a.admin===b.admin&&a.map===b.map&&a.holder===b.holder;
      const backingChanged=commitBacking&&(!sameMenuBacking(commitBacking,finalBacking)||
        commitBacking.value!==commitMenu||finalBacking.value!==commitMenu);
      if(commitMenu!==null&&(commitMenu!==before||backingChanged)){
        const observed=commitMenu!==before?commitMenu:finalBacking?.value;
        menuTarget.menuStateAtCommit={before,observed:[0,1,2].includes(observed)?observed:null};
        if(strictMain)fail('steam-qam-main-unavailable');
        stage='menu-game-state-before-key';fail('steam-qam-menu-state-changed-before-key');
      }
      // A receiver lookup can edit the held array without replacing it.
      if(receiver.game?.heldRunningListCurrent?.()===false){
        stage='menu-game-running-list-before-key';fail('steam-qam-running-list-changed-before-key');
      }
      qamDeadline?.();
      const scope=receiver.game?.background;
      const settleScope=scope?.beforeButton(w,m);
      // Never make an optional presentation guard a new requirement for
      // the ordinary Running path. A stopped two-game route must have it.
      if(scope&&!settleScope&&receiver.game.stoppedOverlay)fail('steam-menu-game-background-changed');
      let dispatched,invoked=false;
      try{
        if(settleScope){
          if(w.MenuStore!==m||readMenu()!==before||!receiver.game.current()||!receiver.game.qamCompositionCurrent()||
             !scope.registered()||!scope.focused()||w[handler]!==button)fail('steam-menu-game-window-changed');
          qamDeadline();
          routeTrace.separateWindow='held-foreground';
        }
        stage = 'button'; mutated = true;
        // These are Steam's actual Guide/QAM key receivers, including its own
        // debounce, suppression and navigation behavior. Do not set menu flags.
        if(menu===2||homeEdge)menuTarget.buttonDispatch='invoked-unconfirmed';
        retireUnsentQamAlias=null;
        invoked=true;
        dispatched=heldRoute?Reflect.apply(button,w,[]):w[handler]();
      }finally{settleScope?.(invoked);}
      const pressAfter=pressBefore&&snapshotMenuPress();
      await bounded(dispatched); keyDelivered = true;
      if(menu===2||homeEdge)menuTarget.buttonDispatch='returned';
      checkAccount();
      if(receiver.game?.qamCompositionCurrent?.()===false)fail('steam-qam-game-composition-changed-after-key');
      // A delivered key belongs to the old receiver even if Steam replaces its
      // menu store. Never use either a retired readback or the replacement.
      let menuStoreRevoked=false;
      const postKeyMenuStoreCurrent=heldRoute?()=>{
        if(menuS)YMSTEAM"
R"YMSTEAM(toreRevoked)return false;
        try{if((!strictMain||mainCurrent())&&w.MenuStore===m&&(!heldMenuStoreBacking||menuStoreBacking()===m))return true;}catch{}
        menuStoreRevoked=true;
        menuTarget.menuReadback='store-changed-after-key';
        return false;
      }:null;
      const readPostKeyMenu=()=>{
        if(postKeyMenuStoreCurrent?.()===false)return null;
        const value=readMenu();
        return postKeyMenuStoreCurrent?.()===false?null:value;
      };
      const compositionMenu=readPostKeyMenu();
      const finishOpening=(lateMenuCurrent=null)=>{
        const openedBacking=strictGame&&alias?menuBacking():null;
        const findMenuStoreGetter=()=>{
          let owner=w;
          for(let depth=0;owner&&depth<8;++depth,owner=Object.getPrototypeOf(owner)){
            const slot=Object.getOwnPropertyDescriptor(owner,'MenuStore');
            if(slot)return slot.get;
          }
        };
        const pureStoreGetter=(()=>{
          if(!openedBacking||!heldMenuStoreBacking)return null;
          try{
            const get=findMenuStoreGetter();
            return typeof get==='function'&&Function.prototype.toString.call(get)==='get MenuStore(){return this.m_MenuStore}'?get:null;
          }catch{return null;}
        })();
        // Navigation readers can close or replace the side menu in place.
        // Compare the held backing after those readers without observing MobX.
        const openingCurrent=openedBacking?(final=false)=>{
          // The original button uses this data slot. Avoid another observable
          // getter after the popup's final ownership checks when it was held.
          if(pureStoreGetter?findMenuStoreGetter()!==pureStoreGetter||menuStoreBacking()!==m:final&&w.MenuStore!==m)return false;
          const latest=menuBacking();
          return openedBacking.value===menu&&sameMenuBacking(openedBacking,latest)&&latest.value===menu;
        }:null;
        const prior=menuTarget.inputContext?.before;
        const focusCorrection=strictGame?{preferPopup:before===0&&!lateMenuCurrent&&
          prior?.steamFocusCache?.focusedAppidUnsigned===413080&&prior.focusedOverlayAppidUnsigned===0&&
          prior.focusedOverlayPid===0&&prior.steamFocusCache.mainInstanceUIMode===4&&beforeFocusCache}:null;
        const composition=syncMenuGameComposition(receiver,compositionBrowserBefore,focusCorrection,lateMenuCurrent,postKeyMenuStoreCurrent,openingCurrent);
        if(composition)menuTarget.composition=composition;
        if(postKeyMenuStoreCurrent?.()!==false&&(!lateMenuCurrent||composition?.nativeRequestSubmitted===true&&lateMenuCurrent()))
          reassertMenuGameWindowFocus(receiver,menuTarget,focusCorrection,openingCurrent);
        // No popup ticket: keep the original single synchronous supplement.
        if(focusCorrection?.heldTuple&&!focusCorrection.queued){
          const {heldTuple}=focusCorrection;
          const stillOpen=()=>postKeyMenuStoreCurrent()&&readPostKeyMenu()===menu;
          menuTarget.composition=syncMenuGameComposition(receiver,heldTuple,
            {heldTuple,popupCurrent:stillOpen,slotsCurrent:()=>openingCurrent?.(true)!==false},
            null,postKeyMenuStoreCurrent,openingCurrent);
        }
      };
      if(before!==null&&before!==menu&&compositionMenu===menu)finishOpening();
      const menuGameState=syncMenuGameState(receiver,postKeyMenuStoreCurrent);
      if(menuGameState)menuTarget.gameState=menuGameState;
      let after=readPostKeyMenu();
      // A stale or unavailable first read can miss an opening the final read
      // confirms. A known different menu is not that same opening.
      if(strictGame&&alias&&before!==null&&before!==menu&&(compositionMenu===before||compositionMenu===null)&&after===menu)try{
        const lateMenuCurrent=()=>{
          try{return postKeyMenuStoreCurrent()&&readMenu()===menu&&receiver.game.qamCompositionCurrent()&&receiver.game.current()&&alias.current()&&
            postKeyMenuStoreCurrent()&&menuGameEdgeCurrent(receiver.game);}
          catch{return false;}
        };
        if(lateMenuCurrent()){
          finishOpening(lateMenuCurrent);
          after=readPostKeyMenu();
        }
      }catch{} // An optional suffix must preserve the original delivered button.
      if(receiver.game?.runningOverview&&before===0&&after===menu){
        menuTarget.runningClose=syncStoppedMenuDisplay(receiver,compositionBrowserBefore,m,menu).status;
      }else if(receiver.game?.stoppedOverlay&&before===0&&after===menu){
        menuTarget.stoppedDisplay=syncStoppedMenuDisplay(receiver,compositionBrowserBefore,m,menu);
        after=readPostKeyMenu();
      }else if(receiver.game?.stoppedOverlay&&before===menu&&after===0&&!compositionBrowserBefore.watched){
        menuTarget.stoppedDisplay=syncStoppedMenuDisplay(receiver,compositionBrowserBefore,m,0);
        after=readPostKeyMenu();
      }
      if(receiver.game?.stoppedOverlay||receiver.game?.runningOverview)try{
        const last=window.__ymccStoppedMenuRelease;
        if(last?.menu.deref()===m){
          const {status,attempts,initialBlock,block}=last.close;
          menuTarget.stoppedRelease={status,attempts,...(initialBlock?{initialBlock}:{}),...(block?{block}:{})};
        }
      }catch{}
      observeMenuInputContext('after');
      if(postKeyMenuStoreCurrent?.()===false)after=null;
      const known = before !== null && after !== null;
      if(known&&after===before&&pressAfter&&pressAfter.stamp>=pressBefore.stamp){
        menuTarget.nativeKeyNoToggle={diagnosticOnly:true,
          stamp:pressAfter.stamp===pressBefore.stamp?'unchanged':'advanced',
          buttonsEnabled:typeof pressBefore.enabled==='boolean'&&pressBefore.enabled===pressAfter.enabled?pressBefore.enabled:null};
      }
      if(strictMain&&known&&before===0&&after===0){
        // Read back only on a missed opening. Unknown facts stay unknown.
        // Never override a lock, virtual keyboard, controller test or debounce.
        const fact=read=>{try{const v=read();return typeof v==='boolean'?v:null;}catch{return null;}};
        const observed=menuTarget.nativeKeyNoToggle??={diagnosticOnly:true};
        observed.buttonsEnabled??=fact(()=>s.BHomeAndQuickAccessButtonsEnabled?.());
        observed.standaloneKeyboard=fact(()=>s.WindowStore?.BHasStandaloneKeyboard?.());
        observed.menuSuppressed=fact(()=>Number.isSafeInteger(m.m_cSuppressRequests)?m.m_cSuppressRequests>0:null);
        observed.mainActive=fact(()=>s.ActiveWindowInstance==null?null:s.ActiveWindowInstance===w);
      }
      const expected = before === menu ? 0 : menu, confirmed = known && after === expected;
      projectMenuGameInputTrace(receiver,menuTarget,'after',confirmed&&after===menu);
      menuTarget.runtimeAccepted = confirmed;
      if(menu===2){
        menuTarget.qamOutcome=confirmed?(after===2?'opened':'closed'):'delivered-unconfirmed';
        if(confirmed&&after===2){
          menuTarget.panelCommit='unobserved';
          try{
            const tab=m.GetQuickAccessTab?.();
            if(Number.isSafeInteger(tab))menuTarget.selectedTab=tab;
            if(tab===100019&&panelRun&&panelRun===window.__YMCC_DECKY_MIRROR__?.runId&&
               panelFront?.active===true&&window.__YMCC_DECKY_FRONTEND__===panelFront&&
               Number.isSafeInteger(panelSerial)&&w.MenuStore===m){
              const state=panelFront.qamCommitAfter?.(panelSerial);
              if(state==='committed'||state==='native-ready-commit')menuTarget.panelCommit=state;
            }
          }catch{} // A slow commit remains unknown until the normal health read.
        }
      }
      if(closingGame&&confirmed&&after===0)try{
        const doc=compositionBrowserBefore.doc;
        if(doc&&w.BrowserWindow?.document===doc&&s.ActiveWindowInstance===w&&
           pressBefore&&pressAfter&&pressAfter.stamp>pressBefore.stamp&&typeof WeakRef==='function')
          window.__YMCC_GAME_MENU_CLOSED__={receiver:new WeakRef(w),menu:new WeakRef(m),doc:new WeakRef(doc),
            key:menu,game:receiver.game.logical,stamp:pressAfter.stamp,sibling:pressStamp(otherKey),route:w.LocationPathName};
      }catch{} // Keep no strong window re)YMSTEAM"
R"YMSTEAM(ference or timer after a close.
      if(strictMain&&qamDeadline&&confirmed&&before===2&&after===0)try{
        const bridge=window.__YMCC_DECKY_MIRROR__,tab=m.GetQuickAccessTab?.();
        if(bridge?.runId&&bridge.revoked!==true&&s.ActiveWindowInstance===w&&Number.isSafeInteger(tab)&&
           pressBefore&&pressAfter&&pressAfter.stamp>pressBefore.stamp&&typeof WeakRef==='function')
          window.__YMCC_MAIN_QAM_CLOSED__={menu:new WeakRef(m),stamp:pressAfter.stamp,tab,runId:bridge.runId,
            route:w.m_locationPathname,home:w.m_flLastHomePressMS};
      }catch{} // Optional evidence never changes a completed close.
      // An explicit main QAM press can land between Loader startup and plugin
      // registration. Keep one weak, document-local observation for that open.
      if(strictMain&&confirmed&&before===0&&after===2)try{
        const bridge=window.__YMCC_DECKY_MIRROR__;
        if(bridge?.runId&&bridge.revoked!==true&&!window.__YMCC_DECKY_FRONTEND__?.active&&
           mainCurrent()&&w.MenuStore===m&&typeof WeakRef==='function'){
          const stamp=w.m_flLastQuickAccessPressMS,tab=m.GetQuickAccessTab(),now=performance.now();
          if(Number.isFinite(stamp)&&stamp>0&&now>=stamp&&now-stamp<=250&&Number.isSafeInteger(tab))
            window.__YMCC_PENDING_MAIN_QAM__={menu:new WeakRef(m),runId:bridge.runId,stamp,tab,wall:Date.now()};
        }
      }catch{/* Optional receipt cannot change Steam's button outcome. */}
       const qamRecovery=request.menu==='quick-access'&&request.qamFollowup&&!menuStoreRevoked&&!receiver.game?.overlayOnly?passiveQamFollowup(w,'observe',request.qamFollowup,receiver.game):undefined;
      return { ok: true, before, menu: after, menuTarget, keyDelivered: true,
        ...(routeTrace.overlayRepair?{mutated:true}:{}), ...(qamRecovery?{qamRecovery}:{}),
        menuStateChanged: known ? before !== after : null, runtimeAccepted: confirmed,
        response: !known ? 'key-delivered-menu-state-unknown' : confirmed ? 'menu-state-confirmed' :
          before !== after ? 'key-delivered-other-menu-response' : 'key-delivered-no-menu-state-change', via: 'live' };
    }
    if (request.operation === 'settings.get' || request.operation === 'settings.set') {
      const s = window.settingsStore;
      if (!s || typeof s.GetClientSetting !== 'function' || typeof SteamClient?.Settings?.SetSetting !== 'function') fail('live-api-unavailable');
      const specs = {
        controllerconnect_notification_toast: ['boolean'],
        enable_overlay: ['boolean'], overlay_fps_counter_corner: ['number',0,6,true],
        overlay_fps_counter_detail_level: ['number',1,4,true], overlay_fps_counter_scale_factor: ['number',.2,1.4],
        overlay_fps_counter_saturation_factor: ['number',0,1], overlay_fps_counter_bgopacity: ['number',0,1],
      };
      const keys = request.operation === 'settings.get' ? request.keys : Object.keys(request.values || {});
      if (!Array.isArray(keys) || !keys.length || keys.length>6 || new Set(keys).size!==keys.length) fail('invalid-steam-settings');
      if(keys.includes('controllerconnect_notification_toast') && keys.length!==1) fail('invalid-steam-settings');
      const before = {}, desired = {};
      for (const key of keys) {
        const spec=specs[key];if(!spec)fail('invalid-steam-settings');
        const pair=s.GetClientSetting(key);
        if(typeof pair?.[0]!==spec[0] || typeof pair?.[1]!=='function')fail('live-api-unavailable');
        before[key]=pair[0];
        if(request.operation==='settings.set'){
          const value=request.values[key];
          if(typeof value!==spec[0] || (spec[0]==='number' && (!Number.isFinite(value) || value<spec[1]-1e-6 || value>spec[2]+1e-6 || (spec[3] ? !Number.isInteger(value) : Math.abs(value*10-Math.round(value*10))>1e-5))))fail('invalid-steam-settings');
          desired[key]=value;
        }
      }
      if(request.operation==='settings.get')return {ok:true,values:before,via:'live'};
      // Preflight every field before the first mutation. One request/one Steam context,
      // setters remain Steam-owned; never write its live VDF from YMCC.
      for(const key of keys){
        checkAccount();const value=desired[key];
        if(before[key]!==value){stage='setting';mutated=true;await bounded(s.GetClientSetting(key)[1](value));}
      }
      await waitFor(()=>keys.every(key=>{const value=s.GetClientSetting(key)[0];return typeof value==='number'?Math.abs(value-desired[key])<1e-5:value===desired[key]}));
      checkAccount();return {ok:true,values:desired,before,runtimeAccepted:true,via:'live'};
    }
    if (request.operation === 'overlay.get' || request.operation === 'overlay.set') {
      const s = window.settingsStore;
      if (!s || typeof s.GetClientSetting !== 'function' || typeof SteamClient?.Settings?.SetSetting !== 'function') fail('live-api-unavailable');
      const pair = s.GetClientSetting('enable_overlay');
      if (typeof pair?.[0] !== 'boolean' || typeof pair?.[1] !== 'function') fail('live-api-unavailable');
      if (request.operation === 'overlay.get') return { ok: true, value: pair[0] ? 1 : 0, via: 'live' };
      if (typeof request.enabled !== 'boolean') fail('invalid-overlay-value');
      const before = pair[0];
      if (before !== request.enabled) {
        stage = 'setting'; mutated = true;
        await bounded(pair[1](request.enabled));
        await waitFor(() => s.GetClientSetting('enable_overlay')[0] === request.enabled);
      }
      checkAccount();
      return { ok: true, value: request.enabled ? 1 : 0, before: before ? 1 : 0, runtimeAccepted: true, via: 'live' };
    }
    // Retired: standard controllers use YMCC's realtime mouse providers.
    if (request.operation === 'desktopMouse.get' || request.operation === 'desktopMouse.set') fail('steam-desktop-mouse-retired');
    if (request.operation !== 'mouse.get' && request.operation !== 'mouse.set') fail('invalid-live-operation');
    if (!['controller_neptune', 'controller_generic'].includes(request.controllerType)) fail('invalid-controller-type');
    const s = window.controllerConfiguratorStore, c = window.ControllerStore;
    if (!s || !c || !['EnsureEditingConfiguration','SetControllerSourceMode','SaveEditingConfiguration'].every(k => typeof s[k] === 'function') || typeof c.GetControllers !== 'function' || typeof c.GetControllerTypeString !== 'function') fail('live-api-unavailable');
    const controllers = c.GetControllers();
    if (!Array.isArray(controllers)) fail('live-controller-not-connected');
    const matches = controllers.filter(x => c.GetControllerTypeString(x.eControllerType) === request.controllerType);
    if (matches.length !== 1) fail(matches.length ? 'live-controller-ambiguous' : 'live-controller-not-connected');
    const controller = matches[0], index = controller.nControllerIndex;
    if (!Number.isInteger(index) || index < 0) fail('live-controller-ambiguous');
    const checkIdle = () => {
      if (typeof s.m_nEditNumber !== 'number' || typeof s.m_nLastSavedEditNumber !== 'number') fail('live-api-unavailable');
      if (s.m_nEditNumber !== s.m_nLastSavedEditNumber || s.IsUpdatingEditingConfiguration || s.PreviewedConfiguration) fail('live-editor-busy');
      if (s.EditingConfigurationAppId != null && s.EditingConfigurationAppId !== -1 && s.EditingConfigurationAppId !== 413080) fail('live-editor-busy');
      if (s.EditingConfigurationAppId === 413080 && s.EditingConfigurationControllerIndex != null && s.EditingConfigurationControllerIndex !== index) fail('live-editor-busy');
    };
    checkIdle();
    stage = 'load';
    s.EnsureEditingConfiguration(413080, index);
    await bounded(s.m_updatingEditingConfigurationPromise);
    checkAccount();
    checkIdle();
    const normalize = x => String(x).replaceAll('\\', '/').toLowerCase();
    const read = (afterSave = false) => {
      const cfg = JSON.parse(JSON.stringify(s.EditedConfiguration));
      const appMatches = s.EditingConfigurationAppId === 413080 || (afterSave && s.EditingConfigurationAppId === -1 && s.StableAppId === 413080);
      if (!appMatches || s.EditingConfigurationControllerIndex !== index || cfg.controller_type !== controller.eCon)YMSTEAM"
R"YMSTEAM(trollerType || normalize(cfg.url) !== normalize('autosave://' + request.path)) fail('live-layout-mismatch');
      if (!Array.isArray(cfg.sets)) fail('live-api-unavailable');
      const sets = cfg.sets.filter(x => x.key === 'Default');
      if (sets.length !== 1 || !Array.isArray(sets[0].source_bindings)) fail('live-binding-mismatch');
      const sources = sets[0].source_bindings.filter(x => x.key === 12);
      const group = sources[0]?.active_group;
      if (sources.length !== 1 || group?.mode !== 7 || group.mode_shift || !Array.isArray(group.settings)) fail('live-binding-mismatch');
      const settings = group.settings.filter(x => x.key === 30);
      if (settings.length !== 1 || !Number.isInteger(settings[0].int_value)) fail('live-binding-mismatch');
      return { group, setting: settings[0] };
    };
    let { group, setting } = read();
    if (request.operation === 'mouse.get') return { ok: true, percent: setting.int_value, controllerIndex: index, via: 'live' };
    if (!Number.isInteger(request.percent) || request.percent < 1 || request.percent > 300) fail('invalid-sensitivity');
    if (setting.int_value !== request.baseline) fail('desktop-sensitivity-changed');
    const before = setting.int_value;
    if (before !== request.percent) {
      stage = 'edit'; mutated = true;
      s.SetControllerSourceMode(413080, { action_set_key: 'Default', source_binding_key: 12,
        modeid: group.modeid, mode_shift: false, new_setting: { key: 30, int_value: request.percent } });
      await bounded(s.m_updatingEditingConfigurationPromise);
      if (read().setting.int_value !== request.percent) fail('live-value-not-accepted');
      // If another UI/native client changed an additional field, do not save its edits for it.
      if (s.m_nEditNumber !== s.m_nLastSavedEditNumber + 1) fail('live-editor-changed');
      stage = 'save';
      await bounded(new Promise(resolve => s.SaveEditingConfiguration(413080, false, resolve)));
      await waitFor(() => s.m_nEditNumber === s.m_nLastSavedEditNumber);
    }
    if (read(true).setting.int_value !== request.percent) fail('live-readback-failed');
    stage = 'verify';
    checkAccount();
    const current = (c.GetControllers() || []).filter(x => c.GetControllerTypeString(x.eControllerType) === request.controllerType);
    if (current.length !== 1 || current[0].nControllerIndex !== index) fail('live-controller-changed');
    return { ok: true, percent: request.percent, before, controllerIndex: index, runtimeAccepted: true, saved: true, via: 'live' };
  } catch (error) {
    try{retireUnsentQamAlias?.();}catch{} // Keep the original refusal and mutation receipt.
    // A later account/interactive veto must retain a settled bounded native
    // return for diagnosis. It grants no acknowledgment, replay or acceptance.
    let leaseFields = {};
    if (request.operation === 'input.gamepadLease') {
      leaseFields = { enabled: false, releasing: false, pendingReleaseCount: 0,
        serial: Number.isSafeInteger(request.serial) && request.serial > 0 ? request.serial : 0, remainingMs: 0, scope: 'steam-gamepad-navigation' };
      try { leaseFields = window.__ymccLightGamepadLease?.receipt() || leaseFields; } catch {}
    }
    // Preserve a caught Steam exception class before the generic business reason
    // erases it. Never inspect/log its message, stack, URL, or request contents.
    let steamFailure;
    try {
      const name = error?.name;
      const known = typeof name === 'string' && ['Error','TypeError','ReferenceError','SyntaxError','RangeError','EvalError','URIError','AggregateError','DOMException'].includes(name);
      steamFailure = { schema: 1, domain: 'javascript', sourceStage: 'evaluate', codeKnown: false,
        exceptionClassKnown: known, ...(known ? { exceptionClass: name } : {}) };
    } catch {} // Diagnostic access cannot replace the original failure.
    return { ok: false, reason: error.reason || 'live-api-error', stage, mutated, ...leaseFields,
      ...(steamFailure ? { steamFailure } : {}),
      ...(settledNativeReturn ? { nativeReturn: settledNativeReturn } : {}), ...(menuTarget ? { menuTarget, keyDelivered } : {}) };
  } finally {
    if (window.__ymccSteamLiveBusy === token) delete window.__ymccSteamLiveBusy;
  }
}))YMSTEAM";
inline constexpr const char kUiModeScript[] =
R"YMSTEAM((async function q(r){let Q=false,O="preflight",G=null,z=false,H=null;let J=null;const V=`${Date.now()}-${Math.random()}`;const W=r.operation==="input.gamepadLease";const N=m=>{throw Object.assign(new Error(m),{reason:m})};const X=async(m,d)=>{let b;try{return await Promise.race([Promise.resolve(m),new Promise((S,t)=>{b=setTimeout(()=>t(Object.assign(new Error("live-timeout"),{reason:"live-timeout"})),d?.()??4e3)})])}finally{clearTimeout(b)}};const ee=async m=>{const d=performance.now()+3e3;while(!m()){if(performance.now()>=d)N("live-readback-failed");await new Promise(b=>setTimeout(b,25))}};if(!W&&window.__ymccSteamLiveBusy)return{ok:false,reason:"live-busy",mutated:false,stage:O};if(!W)window.__ymccSteamLiveBusy=V;try{if(r.nativeFocusFeedbackRead!==void 0&&(typeof r.nativeFocusFeedbackRead!=="boolean"||r.operation!=="sleep.inspect"||r.runningLinkRead!==true))N("invalid-steam-native-focus-read");if(r.nativeAppLifetimeFeedbackRead!==void 0&&(typeof r.nativeAppLifetimeFeedbackRead!=="boolean"||r.operation!=="sleep.inspect"||r.runningLinkRead!==true))N("invalid-steam-app-lifetime-read");if(r.nativeRecordIdentityRead!==void 0&&(typeof r.nativeRecordIdentityRead!=="boolean"||!["sleep.session.inspect","sleep.inspect"].includes(r.operation)))N("invalid-steam-native-record-read");const m=()=>{const t=e=>({status:"unavailable",reason:e});if(r.nativeRecordIdentityRead!==true)return null;try{if(!Number.isInteger(r.account)||r.account<=0||r.account>4294967295)return t("native-record-ui-account-unavailable");const e=r.appids;if(!Array.isArray(e)||e.length!==1||!Number.isInteger(e[0])||e[0]<=0||e[0]>4294967295)return t("native-record-ui-game-unavailable");const f=window.settingsStore?.m_CMInterface?.steamid;if(!f||typeof f.GetAccountID!=="function"||typeof f.ConvertTo64BitString!=="function")return t("native-record-ui-account-unavailable");if(Function.prototype.toString.call(f.ConvertTo64BitString)!=="ConvertTo64BitString(){return this.m_ulSteamID.toString()}")return t("native-record-ui-identity-schema-changed");const s=f.GetAccountID();if(s!==r.account)return t("native-record-ui-account-unavailable");const c=f.ConvertTo64BitString();if(typeof c!=="string"||!/^[1-9][0-9]{0,19}$/.test(c)||(BigInt(c)>0xffffffffffffffffn||(BigInt(c)&0xffffffffn)!==BigInt(s)))return t("native-record-ui-account-unavailable");const u=window.appStore?.m_mapApps;if(!u||typeof u.get!=="function")return t("native-record-ui-game-unavailable");const R=u.get(e[0]),D=u.get(e[0]|0);if(R&&D&&R!==D)return t("native-record-ui-game-unavailable");const h=R||D,_=h?.appid,w=h?.gameid,I=h?.app_type;if(typeof _!=="number"||!Number.isInteger(_)||_<-2147483648||_>4294967295||_>>>0!==e[0]||typeof w!=="string"||!/^[1-9][0-9]{0,19}$/.test(w)||!Number.isInteger(I)||I<0||I>4294967295)return t("native-record-ui-game-unavailable");const p=BigInt(w),T=(I&1073741824)!==0;if(p>0xffffffffffffffffn||!(!T&&p===BigInt(e[0])&&p<=0xffffffn||T&&p>>32n===BigInt(e[0])&&(p&0xffffffffn)===0x02000000n))return t("native-record-ui-game-unavailable");if(window.settingsStore?.m_CMInterface?.steamid!==f||f.GetAccountID()!==s||f.ConvertTo64BitString()!==c||h.gameid!==w)return t("native-record-ui-identity-raced");return{status:"observed",identity:f,overview:h,steamid64:c,gameid64:w,appid:e[0]}}catch{return t("native-record-ui-identity-unavailable")}};const d=m();const b=()=>{if(r.nativeRecordIdentityRead!==true)return{};const t=m();if(d?.status!=="observed"||t?.status!=="observed")return{_ymccPrivateNativeRecord:{status:"unavailable",reason:d?.reason||t?.reason||"native-record-ui-identity-unavailable"}};if(d.identity!==t.identity||d.overview!==t.overview||d.steamid64!==t.steamid64||d.gameid64!==t.gameid64||d.appid!==t.appid)return{_ymccPrivateNativeRecord:{status:"unavailable",reason:"native-record-ui-identity-raced"}};return{_ymccPrivateNativeRecord:{status:"observed",source:"steam-ui-exact-native-record-identity",steamid64:t.steamid64,gameid64:t.gameid64,appid:t.appid}}};const S=()=>{try{if(window.deckyHasLoaded!==true||window.DeckyPluginLoader!=null||window.DeckyBackend!=null||window.__TABS_HOOK_INSTANCE!=null||window.__YMCC_DECKY_FRONTEND__!=null||window!==window.top||location.origin!=="https://steamloopback.host")return;const t=window.__YMCC_DECKY_MIRROR__,e=window.__YMCC_DECKY_FRONTEND_BOOT__;if(t?.recoverFrontend!==true||t.loaderVersion!=="v4.0.0"||t.revoked===true||!/^[a-f0-9]{32}$/.test(t.runId)||!/^[a-f0-9]{64}$/.test(t.frontendBuildId)||e?.stamp!==t.runId+":"+t.frontendBuildId||e.dispatched!==false||!["waiting-loader","failed"].includes(e.phase))return;const f="http://localhost:1337/frontend/index.js?v=v4.0.0";const s=performance.getEntriesByName(f,"resource");if(s.length!==1)return;const c=s[0],u=c.responseStatus;if(c.initiatorType==="script"&&c.name===f&&(u===0||Number.isInteger(u)&&u>=400&&u<600)&&c.responseEnd>0&&performance.now()-c.responseEnd>=5e3)return t.frontendBuildId}catch{}};if(r.operation==="ui.mode.get"){O="ui-mode-read";if(typeof globalThis.SteamClient?.UI?.GetUIMode!=="function")N("live-api-unavailable");const t=o=>o===4||o===1?"bigpicture":o===7||o===0?"desktop":"unknown";let e=window.__ymccSteamUiModeWatch;if(!e){e={version:1,id:Date.now().toString(36)+"-"+Math.random().toString(36).slice(2),entries:0,mode:"unknown",revision:0,lastRaw:null,active:false};window.__ymccSteamUiModeWatch=e;e.observe=o=>{const i=t(o);if(i==="unknown"){if(Number.isSafeInteger(o)){e.mode=i;e.lastRaw=o;e.revision++}return}if(i==="bigpicture"&&e.lastKnownMode!==i)e.entries++;e.lastKnownMode=i;e.mode=i;e.lastRaw=o;e.revision++};try{if(typeof SteamClient.UI.RegisterForUIModeChanged==="function"){e.subscription=SteamClient.UI.RegisterForUIModeChanged(e.observe);e.active=true}}catch{}}const f=e.revision;let s=await X(SteamClient.UI.GetUIMode());if(e.revision===f){e.observe(s);if(e.revision===f&&Number.isSafeInteger(s)&&t(s)==="unknown")e.lastRaw=s}else s=e.lastRaw;const c=s===4||s===1?"bigpicture":s===7||s===0?"desktop":"unknown";let u;try{if(window===window.top&&location.origin==="https://steamloopback.host")u=!!window.deckyHasLoaded||!!window.DeckyPluginLoader}catch{}let R,D,h;const _=o=>{const i=o?.deckyState;if(i&&o===R&&i===D)return h;const a=i?.publicState?.()?.versionInfo?.current;if(typeof a==="string"&&a){R=o;D=i;h=a}return a};let w,I;try{const o=window.__YMCC_DECKY_FRONTEND__,i=window.__YMCC_DECKY_MIRROR__;if(window===window.top&&location.origin==="https://steamloopback.host"&&window.DeckyPluginLoader&&o?.active===true&&/^[a-f0-9]{64}$/.test(o.buildId||"")&&/^[a-f0-9]{32}$/.test(i?.runId||"")&&(i?.revoked===true&&Object.keys(i).length===3&&i.frontendBuildId===o.buildId||/^[a-f0-9]{64}$/.test(i?.token||"")&&/^ws:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/mirror$/.test(i?.endpoint||"")))w={protocol:1,active:true,bridgePresent:true,frontendBuildId:o.buildId};if(o==null&&window===window.top&&location.origin==="https://steamloopback.host"){const a=window.DeckyPluginLoader;if(Array.isArray(a?.plugins)&&a.plugins.length===0&&/^[a-f0-9]{64}$/.test(i?.frontendBuildId||"")&&/^[a-f0-9]{32}$/.test(i?.runId||"")&&/^[a-f0-9]{64}$/.test(i?.token||"")&&new RegExp("^ws://127[.]0[.]0[.]1:[1-9][0-9]{0,4}/mirror$").test(i?.endpoint||"")){const C=_(a);if(/^v[0-9]+\.[0-9]+\.[0-9]+$/.test(C||""))I={protocol:1,frontendBuildId:i.frontendBuildId,loaderVersion:C}}}if(w){try{const a=_(window.DeckyPluginLoader);if(typeof a==="string"&&/^v[0-9]+\.[0-9]+\.[0-9]+$/.test(a)&&a.length<=32)w.loaderVersion=a}catch{}}}catch{}let p;try{const o=window.settingsStore?.m_CMInterface?.steamid;if(typeof o?.GetAccountID==="function"){const i=o.GetAccountID();if(Number.isInteger(i)&&i>0&&i<=4294967295&&window.settingsStore?.m_CMInterface?.steamid===o&&o.GetAccountID()===i)p=i}}catch{}const T=Object.prototype.hasOwnProperty.call(window,"__YMCC_DECKY_ACCOUNT_WATCH__");let y=window.__YMCC_DECKY_ACCOUNT_WATCH__;if(!y||y.version!==1||y.readbackPolicy!==2||typeof y.read!=="function"||typeof y.refresh!=="function"||typeof y.subscribe!=="function"){const o=y;const i=new Set;let a=false,C=p||0;const L=n=>{if(a||!Number.isInteger(n)||n<=0||n>4294967295)return false;try{const g=window.settingsStore?.m_CMInterface?.steamid;return typeof g?.GetAccountID==="function"&&g.GetAccount)YMSTEAM"
R"YMSTEAM(ID()===n&&window.settingsStore?.m_CMInterface?.steamid===g&&g.GetAccountID()===n}catch{return false}};const v=()=>{for(const n of Array.from(i).slice(0,4)){try{n()}catch{}}};const k=n=>{if(!Number.isInteger(n)||n<0||n>4294967295)return;const g=a&&n>0;if(n===C&&!g)return;C=n;if(n>0)a=false;v()};y={version:1,readbackPolicy:2,read:L,refresh:k,subscribe(n){i.add(n);return()=>i.delete(n)}};Object.defineProperty(window,"__YMCC_DECKY_ACCOUNT_WATCH__",{value:y,configurable:true});if(T){try{o?.subscribe?.(v)}catch{}}else{try{SteamClient.User?.RegisterForCurrentUserChanges?.(n=>{let g=0;try{const B=n?.strSteamID;if(typeof B==="string"&&/^[1-9][0-9]{0,19}$/.test(B)){const E=BigInt(B);if(E<=0xffffffffffffffffn&&(E>>52n&15n)===1n)g=Number(E&0xffffffffn)}}catch{}if(g)a=false;v()})}catch{}try{SteamClient.User?.RegisterForLoginStateChange?.(n=>{a=typeof n!=="string"||!n;v()})}catch{}}}y?.refresh?.(p||0);const Z=y?.version===1&&!!p&&y.read(p);let x,P,F,U,Y,$,A,K;let M;try{const o=window===window.top&&window.location.origin==="https://steamloopback.host";const i=o?window.DeckyPluginLoader:null;const a=_(i);const C=a==="v3.3.1"||a==="v4.0.0";if(c==="bigpicture"&&!C)M=!o?"document-ineligible":!i?"loader-not-present":typeof a==="string"&&a?"version-unreviewed":"version-unavailable";if(C){const L=window.DeckyBackend?.ws,v=L?.readyState;if(L&&Number.isInteger(v))x=v===1;P=!L?"socket-missing":v===0?"socket-connecting":v===1?"socket-open":v===2?"socket-closing":v===3?"socket-closed":"socket-unavailable";const k=window.__TABS_HOOK_INSTANCE,n=window.__YMCC_DECKY_FRONTEND__;const g=l=>!!l&&l.hasUnpatched===false;const B=a==="v4.0.0"?k?.qamState?.publicState?.()?.tabs:k?.tabs;let E=false;try{E=a==="v4.0.0"&&c==="bigpicture"&&n?.active===true&&n.homeMountMissing===true}catch{}F=!!(k&&k===window.DeckyPluginLoader.tabsHook&&g(k.qamBrowserViewPatch)&&(!k.qamEmbeddedPatch||g(k.qamEmbeddedPatch))&&n?.qamReady!==false&&!E&&Array.isArray(B)&&B.some(l=>l?.id===999));U=n?.active===true&&n.connectionReady===true;$=n?.active===true&&n.connectionChecking===true;try{const l=n?.active===true&&n.connectionVerified;if(typeof l==="boolean")Y=l}catch{}try{if(!n)A="frontend-absent";else if(n.active!==true)A="frontend-inactive";else{const l=n.connectionState;if(["disposed","native-run-missing","binding-run-missing","run-mismatch","socket-missing","socket-connecting","socket-closing","socket-closed","socket-unavailable","transport-unconfirmed","opening-reply-missing","connected","module-dismounted","frontend-absent","frontend-inactive","read-failed"].includes(l))A=l}}catch{A="read-failed"}try{const l=c==="bigpicture"&&n?.active===true?n.qamPanelState:void 0;if(l==="unobserved"||l==="committed"||l==="native-ready-commit")K=l}catch{}}}catch{if(c==="bigpicture"&&!P)M="probe-read-failed"}const j=u===true&&M==="loader-not-present"&&S();return{ok:true,...j?{deckyInterruptedBuild:j}:{},...M?{deckyBackendProbeGap:M}:{},...typeof x==="boolean"?{deckyBackendConnected:x}:{},...typeof P==="string"?{deckyBackendState:P}:{},...typeof F==="boolean"?{deckyHooksInstalled:F}:{},...typeof U==="boolean"?{deckyClientConnected:U}:{},...typeof $==="boolean"?{deckyClientChecking:$}:{},...typeof Y==="boolean"?{deckyClientVerified:Y}:{},...typeof A==="string"?{deckyClientState:A}:{},...K?{deckyQamPanelState:K}:{},...p?{observedAccount:p}:{},deckyAccountWatchAvailable:Z,mode:c,rawMode:Number.isInteger(s)?s:null,modeEpoch:e.active?e.id+":"+e.entries:"",...w?{deckyUpdateResidue:w}:{},...I?{deckyEmptyFrontend:I}:{},...typeof u==="boolean"?{deckyFrontendLoaded:u}:{},mutated:false,via:"live"}}}catch(m){try{J?.()}catch{}let d={};if(r.operation==="input.gamepadLease"){d={enabled:false,releasing:false,pendingReleaseCount:0,serial:Number.isSafeInteger(r.serial)&&r.serial>0?r.serial:0,remainingMs:0,scope:"steam-gamepad-navigation"};try{d=window.__ymccLightGamepadLease?.receipt()||d}catch{}}let b;try{const S=m?.name;const t=typeof S==="string"&&["Error","TypeError","ReferenceError","SyntaxError","RangeError","EvalError","URIError","AggregateError","DOMException"].includes(S);b={schema:1,domain:"javascript",sourceStage:"evaluate",codeKnown:false,exceptionClassKnown:t,...t?{exceptionClass:S}:{}}}catch{}return{ok:false,reason:m.reason||"live-api-error",stage:O,mutated:Q,...d,...b?{steamFailure:b}:{},...H?{nativeReturn:H}:{},...G?{menuTarget:G,keyDelivered:z}:{}}}finally{if(window.__ymccSteamLiveBusy===V)delete window.__ymccSteamLiveBusy}}))YMSTEAM";
inline constexpr const char kLightGamepadScript[] =
R"YMSTEAM(// Embedded in steam_live_script.h. Regenerate/check with tools/steam_live_script_embed.mjs.
(async function ymccSteamLive(request) {
  let mutated = false, stage = 'preflight', menuTarget = null, keyDelivered = false, settledNativeReturn = null;
  let retireUnsentQamAlias = null;
  const token = `${Date.now()}-${Math.random()}`;
  const lightGamepadLease = request.operation === 'input.gamepadLease';
  const fail = reason => { throw Object.assign(new Error(reason), { reason }); };
  const bounded = async (promise,remainingMs) => {
    let timer;
    try { return await Promise.race([Promise.resolve(promise), new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('live-timeout'), { reason: 'live-timeout' })), remainingMs?.()??4000);
    })]); } finally { clearTimeout(timer); }
  };
  const waitFor = async test => {
    const end = performance.now() + 3000;
    while (!test()) { if (performance.now() >= end) fail('live-readback-failed'); await new Promise(r => setTimeout(r, 25)); }
  };
  if (!lightGamepadLease && window.__ymccSteamLiveBusy) return { ok: false, reason: 'live-busy', mutated: false, stage };
  if (!lightGamepadLease) window.__ymccSteamLiveBusy = token;
  try {
    // Only the independent, account/process-bound running-link read may own a
    // transient native subscription. This flag never grants a setter authority.
    if (request.nativeFocusFeedbackRead !== undefined &&
        (typeof request.nativeFocusFeedbackRead !== 'boolean' || request.operation !== 'sleep.inspect' || request.runningLinkRead !== true))
      fail('invalid-steam-native-focus-read');
    if (request.nativeAppLifetimeFeedbackRead !== undefined &&
        (typeof request.nativeAppLifetimeFeedbackRead !== 'boolean' || request.operation !== 'sleep.inspect' || request.runningLinkRead !== true))
      fail('invalid-steam-app-lifetime-read');
    if (request.nativeRecordIdentityRead !== undefined &&
        (typeof request.nativeRecordIdentityRead !== 'boolean' || !['sleep.session.inspect','sleep.inspect'].includes(request.operation)))
      fail('invalid-steam-native-record-read');
    // A private native diagnostic identity channel. The native caller strips
    // this reply before logging/export; no SteamID is persisted in JS state.
    const readNativeRecordIdentity = () => {
      const unknown=reason=>({status:'unavailable',reason});
      if(request.nativeRecordIdentityRead!==true)return null;
      try {
        if(!Number.isInteger(request.account)||request.account<=0||request.account>0xffffffff)return unknown('native-record-ui-account-unavailable');
        const ids=request.appids;
        if(!Array.isArray(ids)||ids.length!==1||!Number.isInteger(ids[0])||ids[0]<=0||ids[0]>0xffffffff)return unknown('native-record-ui-game-unavailable');
        const id=window.settingsStore?.m_CMInterface?.steamid;
        if(!id||typeof id.GetAccountID!=='function'||typeof id.ConvertTo64BitString!=='function')return unknown('native-record-ui-account-unavailable');
        if(Function.prototype.toString.call(id.ConvertTo64BitString)!=='ConvertTo64BitString(){return this.m_ulSteamID.toString()}')return unknown('native-record-ui-identity-schema-changed');
        const account=id.GetAccountID();
        if(account!==request.account)return unknown('native-record-ui-account-unavailable');
        const full=id.ConvertTo64BitString();
        if(typeof full!=='string'||!/^[1-9][0-9]{0,19}$/.test(full)||(BigInt(full)>0xffffffffffffffffn||(BigInt(full)&0xffffffffn)!==BigInt(account)))return unknown('native-record-ui-account-unavailable');
        const map=window.appStore?.m_mapApps;
        if(!map||typeof map.get!=='function')return unknown('native-record-ui-game-unavailable');
        const unsigned=map.get(ids[0]),signed=map.get(ids[0]|0);
        if(unsigned&&signed&&unsigned!==signed)return unknown('native-record-ui-game-unavailable');
        const overview=unsigned||signed,appid=overview?.appid,gameid=overview?.gameid,type=overview?.app_type;
        if(typeof appid!=='number'||!Number.isInteger(appid)||appid< -0x80000000||appid>0xffffffff||(appid>>>0)!==ids[0]||
          typeof gameid!=='string'||!/^[1-9][0-9]{0,19}$/.test(gameid)||!Number.isInteger(type)||type<0||type>0xffffffff)return unknown('native-record-ui-game-unavailable');
        const raw=BigInt(gameid),shortcut=(type&0x40000000)!==0;
        if(raw>0xffffffffffffffffn||!((!shortcut&&raw===BigInt(ids[0])&&raw<=0xffffffn)||(shortcut&&raw>>32n===BigInt(ids[0])&&(raw&0xffffffffn)===0x02000000n)))return unknown('native-record-ui-game-unavailable');
        if(window.settingsStore?.m_CMInterface?.steamid!==id||id.GetAccountID()!==account||id.ConvertTo64BitString()!==full||overview.gameid!==gameid)return unknown('native-record-ui-identity-raced');
        return {status:'observed',identity:id,overview,steamid64:full,gameid64:gameid,appid:ids[0]};
      } catch {return unknown('native-record-ui-identity-unavailable');}
    };
    const privateRecordStart=readNativeRecordIdentity();
    const privateNativeRecordReply=()=>{
      if(request.nativeRecordIdentityRead!==true)return {};
      const end=readNativeRecordIdentity();
      if(privateRecordStart?.status!=='observed'||end?.status!=='observed')return {_ymccPrivateNativeRecord:{status:'unavailable',reason:privateRecordStart?.reason||end?.reason||'native-record-ui-identity-unavailable'}};
      if(privateRecordStart.identity!==end.identity||privateRecordStart.overview!==end.overview||privateRecordStart.steamid64!==end.steamid64||privateRecordStart.gameid64!==end.gameid64||privateRecordStart.appid!==end.appid)
        return {_ymccPrivateNativeRecord:{status:'unavailable',reason:'native-record-ui-identity-raced'}};
      return {_ymccPrivateNativeRecord:{status:'observed',source:'steam-ui-exact-native-record-identity',steamid64:end.steamid64,gameid64:end.gameid64,appid:end.appid}};
    };
    const checkAccount = () => {
      // Explicit menu keys act on Steam's current UI context, not account data.
      // This fixed operation list grants no settings, game or input-lease access.
      if (['menu.button', 'menu.toggle', 'menu.inspect', 'menu.qam.prepare',
           'menu.qam.observe', 'menu.qam.retry', 'menu.qam.dispose'].includes(request.operation)) return;
      const id = window.settingsStore?.m_CMInterface?.steamid;
      if (!id || typeof id.GetAccountID !== 'function') fail('live-api-unavailable');
      const activeAccount = id.GetAccountID();
      if (!Number.isInteger(activeAccount) || activeAccount <= 0) fail('steam-session-starting');
      if (!Number.isInteger(request.account) || activeAccount !== request.account) fail('steam-account-changed');
    };
    checkAccount();
    if (request.operation === 'input.gamepadLease') {
      stage = 'input-gamepad-lease';
      const dataField = (object, key) => {
        const descriptor = object && Object.getOwnPropertyDescriptor(object, key);
        return descriptor && 'value' in descriptor ? descriptor.value : undefined;
      };
      if (typeof request.owner !== 'string' || !/^[a-f0-9]{32}$/.test(request.owner) ||
          !Number.isSafeInteger(request.serial) || request.serial <= 0 || typeof request.enabled !== 'boolean' ||
          !Number.isSafeInteger(request.expiresAt)) fail('invalid-gamepad-lease');
      const monotonicStart = performance.now(), remaining = request.expiresAt - Date.now();
      if (!Number.isFinite(monotonicStart) || remaining <= 0 || remaining > 3000) fail('gamepad-lease-expired-or-too-long');
      const previous = dataField(window, '__ymccLightGamepadLease');
      let carried = null;
      if (previous && (typeof previous.dispose !== 'function' || typeof previous.remainingMs !== 'function' || typeof previous.receipt !== 'function'))
        fail('gamepad-lease-state-unavailable');
      if (previous) {
        const live = previous.remainingMs() > 0;
        if (previous.owner !== request.owner) {
          if (!request.enabled || live) fail('gamepad-lease-owner-mismatch');
        } else {
          if (request.serial < previous.serial) fail('gamepad-lease-stale-serial');
          if (request.serial === previous.serial) {
     )YMSTEAM"
R"YMSTEAM(       if (request.enabled !== previous.requestedEnabled ||
                (request.enabled && (request.expiresAt !== previous.expiresAt || !live))) fail('gamepad-lease-stale-serial');
            const receipt = previous.receipt();
            if (request.enabled && !receipt.enabled) {
              mutated = true;
              if (!previous.dispose()) fail('gamepad-lease-cleanup-failed');
              fail('gamepad-lease-expired');
            }
            if (!live && !previous.dispose()) { mutated = true; fail('gamepad-lease-cleanup-failed'); }
            return { ok: true, mutated, stage, ...previous.receipt() };
          }
          if (live) {
            if (!(previous.priorUp instanceof Set) || !(previous.blockedDown instanceof Set)) {
              mutated = true;
              previous.dispose();
              fail('gamepad-lease-state-unavailable');
            }
            carried = { priorUp: new Set(previous.priorUp), blockedDown: new Set(previous.blockedDown) };
          }
        }
        mutated = Boolean(previous.enabled || previous.releasing || previous.handle || previous.timer !== null || previous.listening);
        if (!previous.dispose()) fail('gamepad-lease-cleanup-failed');
      }
      const document = window.document, ui = dataField(window, 'SteamUIStore');
      const manager = dataField(ui, 'm_GamepadNavigationManager');
      const callbacks = dataField(manager, 'm_rgCatchAllGamepadInput');
      const settings = window.settingsStore, cm = settings?.m_CMInterface, identity = cm?.steamid, account = request.account;
      const lease = { owner: request.owner, serial: request.serial, expiresAt: request.expiresAt,
        requestedEnabled: request.enabled, enabled: false, releasing: false, deadline: monotonicStart + remaining,
        document, pageHidden: previous?.document === document && previous.pageHidden === true,
        priorUp: carried?.priorUp || new Set(), blockedDown: carried?.blockedDown || new Set(),
        timer: null, handle: null, listening: false, wrapper: null, dispatch: null };
      let setter, originalAction, actionDescriptor, actionOwner, inputSources, gamepadType;
      const sourceBindings = [];
      const dispatchKey = (source, controller, button) => `${source}:${controller}:${button}`;
      lease.remainingMs = () => {
        try {
          if (!(lease.enabled || lease.releasing) || lease.pageHidden || window.__ymccLightGamepadLease !== lease ||
              window.closed || !document || window.document !== document || document.defaultView !== window ||
              window.settingsStore !== settings || settings.m_CMInterface !== cm || cm.steamid !== identity ||
              identity.GetAccountID() !== account || dataField(window, 'SteamUIStore') !== ui ||
              dataField(ui, 'm_GamepadNavigationManager') !== manager || manager.SetCatchAllGamepadInput !== setter ||
              dataField(manager, 'm_rgCatchAllGamepadInput') !== callbacks || !callbacks.includes(lease.callback) ||
              manager.OnButtonActionInternal !== lease.wrapper ||
              dataField(manager, 'm_rgGamepadInputSources') !== inputSources || inputSources.length !== sourceBindings.length ||
              sourceBindings.some((binding, index) => inputSources[index] !== binding.source ||
                binding.source.GetSourceType !== binding.getType || binding.getType.call(binding.source) !== binding.type ||
                dataField(binding.source, 'm_rgControllers') !== binding.controllers)) return 0;
          const now = performance.now(), wallRemaining = lease.expiresAt - Date.now();
          return Number.isFinite(now) && Number.isFinite(wallRemaining) ? Math.max(0, Math.min(lease.deadline - now, wallRemaining)) : 0;
        } catch { return 0; }
      };
      lease.receipt = () => {
        const remainingMs = lease.remainingMs();
        return { enabled: remainingMs > 0 && lease.enabled, releasing: remainingMs > 0 && lease.releasing,
          pendingReleaseCount: remainingMs > 0 ? lease.blockedDown.size : 0, serial: lease.serial, remainingMs, scope: 'steam-gamepad-navigation' };
      };
      lease.dispose = () => {
        lease.enabled = false;
        lease.releasing = false;
        let clean = true;
        if (lease.timer !== null) {
          try { clearTimeout(lease.timer); lease.timer = null; } catch { clean = false; }
        }
        if (lease.listening) {
          try { window.removeEventListener('pagehide', lease.pagehide); lease.listening = false; } catch { clean = false; }
        }
        if (lease.handle) {
          try { lease.handle.Unregister(); lease.handle = null; } catch { clean = false; }
        }
        if (Array.isArray(callbacks)) {
          try {
            let index;
            while ((index = callbacks.indexOf(lease.callback)) >= 0) callbacks.splice(index, 1);
          } catch { clean = false; }
        }
        try {
          const currentAction = manager && Object.getOwnPropertyDescriptor(manager, 'OnButtonActionInternal');
          if (lease.wrapper && currentAction && 'value' in currentAction && currentAction.value === lease.wrapper &&
              currentAction.writable === true && currentAction.configurable === true && currentAction.enumerable === actionDescriptor.enumerable) {
            if (actionOwner === manager && actionDescriptor) Object.defineProperty(manager, 'OnButtonActionInternal', actionDescriptor);
            else if (!delete manager.OnButtonActionInternal) clean = false;
          }
        } catch { clean = false; }
        return clean;
      };
      lease.callback = (button, down, repeat) => {
        if (lease.remainingMs() <= 0) { lease.dispose(); return false; }
        const dispatch = lease.dispatch;
        return Boolean(dispatch && dispatch.button === button && dispatch.down === down && dispatch.repeat === repeat && dispatch.block);
      };
      lease.pagehide = () => { lease.pageHidden = true; lease.dispose(); };
      window.__ymccLightGamepadLease = lease;
      mutated = true;
      if (request.enabled || lease.blockedDown.size > 0) {
        try {
          setter = manager?.SetCatchAllGamepadInput;
          for (let cursor = manager; cursor; cursor = Object.getPrototypeOf(cursor)) {
            const descriptor = Object.getOwnPropertyDescriptor(cursor, 'OnButtonActionInternal');
            if (descriptor) { actionDescriptor = descriptor; actionOwner = cursor; break; }
          }
          originalAction = manager?.OnButtonActionInternal;
          inputSources = dataField(manager, 'm_rgGamepadInputSources');
          if (!document || document.defaultView !== window || lease.pageHidden || window.closed ||
              typeof window.addEventListener !== 'function' || typeof window.removeEventListener !== 'function' ||
              !Array.isArray(callbacks) || typeof setter !== 'function' || typeof originalAction !== 'function' ||
              originalAction.length !== 10 || !actionDescriptor || !('value' in actionDescriptor) || actionDescriptor.writable !== true ||
              (actionOwner === manager && actionDescriptor.configurable !== true) || !Array.isArray(inputSources) || inputSources.length === 0)
            fail('gamepad-lease-api-unavailable');
          const controllersSeen = new Set();
          for (const source of inputSources) {
            const getType = source?.GetSourceType, controllers = dataField(source, 'm_rgControllers');
            if (typeof getType !== 'function') fail('gamepad-lease-source-unavailable');
            const type = getType.call(source);
            if (!Number.isSafeInteger(type) || type < 0) fail('gamepad-lease-source-unavailable');
            sourceBindings.push({ source, getType, type, controllers });
            if (controllers !== undefined) {
              let entries;
              try { entries = [...Map.prototype.entries.call(controllers)]; } catch { fail('gamepad-lease-source-unavailable'); }
              if (gamepadType !== undefined && gamepadType !== type) fail('gamepad-lease-source-unavailable');
              gamepadType = type;
              for (const [controller, record] of entries) {
                if (!Number.is)YMSTEAM"
R"YMSTEAM(SafeInteger(controller) || controller < -1 || controllersSeen.has(controller)) fail('gamepad-lease-source-unavailable');
                controllersSeen.add(controller);
                const activeButtons = dataField(record, 'activeButtons');
                if (!activeButtons || typeof activeButtons !== 'object') fail('gamepad-lease-source-unavailable');
                for (const button of Reflect.ownKeys(activeButtons)) {
                  const held = dataField(activeButtons, button), numericButton = Number(button);
                  if (typeof button !== 'string' || !/^[1-9][0-9]*$/.test(button) || !Number.isSafeInteger(numericButton) ||
                      typeof held !== 'boolean') fail('gamepad-lease-source-unavailable');
                  if (!carried && held) lease.priorUp.add(dispatchKey(type, controller, numericButton));
                }
              }
            }
          }
          if (gamepadType === undefined || sourceBindings.some(binding => binding.type === gamepadType && binding.controllers === undefined))
            fail('gamepad-lease-source-unavailable');
          lease.wrapper = function(...dispatchArgs) {
            if (this !== manager) return originalAction.apply(this, dispatchArgs);
            if (lease.remainingMs() <= 0) { lease.dispose(); return originalAction.apply(this, dispatchArgs); }
            const [down, button, source, controller, repeatValue] = dispatchArgs, repeat = repeatValue ?? false;
            let block = false;
            if (source === gamepadType) {
              if (typeof down !== 'boolean' || !Number.isSafeInteger(button) || button <= 0 ||
                  !Number.isSafeInteger(controller) || controller < -1 || typeof repeat !== 'boolean') {
                lease.dispose(); return originalAction.apply(this, dispatchArgs);
              }
              const key = dispatchKey(source, controller, button), prior = lease.priorUp.has(key), blocked = lease.blockedDown.has(key);
              if (lease.enabled) {
                block = true;
                if (down) {
                  if (!prior) lease.blockedDown.add(key);
                } else if (prior) {
                  block = false;
                  lease.priorUp.delete(key);
                } else if (blocked) {
                  block = true;
                  lease.blockedDown.delete(key);
                }
              } else if (lease.releasing) {
                if (down) {
                  block = blocked && repeat;
                  if (!block) {
                    if (!repeat) lease.blockedDown.delete(key);
                    lease.priorUp.add(key);
                  }
                } else {
                  if (blocked) {
                    block = true;
                    lease.blockedDown.delete(key);
                  }
                  lease.priorUp.delete(key);
                }
              }
            }
            const parentDispatch = lease.dispatch;
            lease.dispatch = { down, button, repeat, block };
            try { return originalAction.apply(this, dispatchArgs); }
            finally {
              lease.dispatch = parentDispatch;
              if (lease.releasing && lease.blockedDown.size === 0) lease.dispose();
            }
          };
          const wrapperDescriptor = { ...actionDescriptor, value: lease.wrapper, writable: true, configurable: true };
          Object.defineProperty(manager, 'OnButtonActionInternal', wrapperDescriptor);
          lease.handle = setter.call(manager, lease.callback);
          if (typeof lease.handle?.Unregister !== 'function' || callbacks.filter(callback => callback === lease.callback).length !== 1)
            fail('gamepad-lease-registration-failed');
          lease.listening = true;
          window.addEventListener('pagehide', lease.pagehide);
          lease.enabled = request.enabled;
          lease.releasing = !request.enabled;
          const delay = lease.remainingMs();
          if (delay <= 0 || request.expiresAt <= Date.now()) fail('gamepad-lease-expired');
          lease.timer = setTimeout(() => { lease.timer = null; lease.dispose(); }, delay);
          if (!Number.isSafeInteger(lease.timer) || lease.timer < 0) fail('gamepad-lease-timer-failed');
          if (lease.remainingMs() <= 0) fail('gamepad-lease-expired');
        } catch (error) {
          if (!lease.dispose()) fail('gamepad-lease-cleanup-failed');
          throw error;
        }
      }
      const receipt = lease.receipt();
      if ((request.enabled && !receipt.enabled) || (!request.enabled && lease.blockedDown.size > 0 && !receipt.releasing)) {
        if (!lease.dispose()) fail('gamepad-lease-cleanup-failed');
        fail('gamepad-lease-expired');
      }
      return { ok: true, mutated, stage, ...receipt };
    }
    fail('unsupported-light-gamepad-operation');
  } catch (error) {
    try{retireUnsentQamAlias?.();}catch{} // Keep the original refusal and mutation receipt.
    // A later account/interactive veto must retain a settled bounded native
    // return for diagnosis. It grants no acknowledgment, replay or acceptance.
    let leaseFields = {};
    if (request.operation === 'input.gamepadLease') {
      leaseFields = { enabled: false, releasing: false, pendingReleaseCount: 0,
        serial: Number.isSafeInteger(request.serial) && request.serial > 0 ? request.serial : 0, remainingMs: 0, scope: 'steam-gamepad-navigation' };
      try { leaseFields = window.__ymccLightGamepadLease?.receipt() || leaseFields; } catch {}
    }
    // Preserve a caught Steam exception class before the generic business reason
    // erases it. Never inspect/log its message, stack, URL, or request contents.
    let steamFailure;
    try {
      const name = error?.name;
      const known = typeof name === 'string' && ['Error','TypeError','ReferenceError','SyntaxError','RangeError','EvalError','URIError','AggregateError','DOMException'].includes(name);
      steamFailure = { schema: 1, domain: 'javascript', sourceStage: 'evaluate', codeKnown: false,
        exceptionClassKnown: known, ...(known ? { exceptionClass: name } : {}) };
    } catch {} // Diagnostic access cannot replace the original failure.
    return { ok: false, reason: error.reason || 'live-api-error', stage, mutated, ...leaseFields,
      ...(steamFailure ? { steamFailure } : {}),
      ...(settledNativeReturn ? { nativeReturn: settledNativeReturn } : {}), ...(menuTarget ? { menuTarget, keyDelivered } : {}) };
  } finally {
    if (window.__ymccSteamLiveBusy === token) delete window.__ymccSteamLiveBusy;
  }
}))YMSTEAM";
inline constexpr const char kUiModePacketPrefix[] =
R"YMSTEAM({"id":1,"method":"Runtime.evaluate","params":{"awaitPromise":true,"expression":"(async function q(r){let Q=false,O=\"preflight\",G=null,z=false,H=null;let J=null;const V=`${Date.now()}-${Math.random()}`;const W=r.operation===\"input.gamepadLease\";const N=m=>{throw Object.assign(new Error(m),{reason:m})};const X=async(m,d)=>{let b;try{return await Promise.race([Promise.resolve(m),new Promise((S,t)=>{b=setTimeout(()=>t(Object.assign(new Error(\"live-timeout\"),{reason:\"live-timeout\"})),d?.()??4e3)})])}finally{clearTimeout(b)}};const ee=async m=>{const d=performance.now()+3e3;while(!m()){if(performance.now()>=d)N(\"live-readback-failed\");await new Promise(b=>setTimeout(b,25))}};if(!W&&window.__ymccSteamLiveBusy)return{ok:false,reason:\"live-busy\",mutated:false,stage:O};if(!W)window.__ymccSteamLiveBusy=V;try{if(r.nativeFocusFeedbackRead!==void 0&&(typeof r.nativeFocusFeedbackRead!==\"boolean\"||r.operation!==\"sleep.inspect\"||r.runningLinkRead!==true))N(\"invalid-steam-native-focus-read\");if(r.nativeAppLifetimeFeedbackRead!==void 0&&(typeof r.nativeAppLifetimeFeedbackRead!==\"boolean\"||r.operation!==\"sleep.inspect\"||r.runningLinkRead!==true))N(\"invalid-steam-app-lifetime-read\");if(r.nativeRecordIdentityRead!==void 0&&(typeof r.nativeRecordIdentityRead!==\"boolean\"||![\"sleep.session.inspect\",\"sleep.inspect\"].includes(r.operation)))N(\"invalid-steam-native-record-read\");const m=()=>{const t=e=>({status:\"unavailable\",reason:e});if(r.nativeRecordIdentityRead!==true)return null;try{if(!Number.isInteger(r.account)||r.account<=0||r.account>4294967295)return t(\"native-record-ui-account-unavailable\");const e=r.appids;if(!Array.isArray(e)||e.length!==1||!Number.isInteger(e[0])||e[0]<=0||e[0]>4294967295)return t(\"native-record-ui-game-unavailable\");const f=window.settingsStore?.m_CMInterface?.steamid;if(!f||typeof f.GetAccountID!==\"function\"||typeof f.ConvertTo64BitString!==\"function\")return t(\"native-record-ui-account-unavailable\");if(Function.prototype.toString.call(f.ConvertTo64BitString)!==\"ConvertTo64BitString(){return this.m_ulSteamID.toString()}\")return t(\"native-record-ui-identity-schema-changed\");const s=f.GetAccountID();if(s!==r.account)return t(\"native-record-ui-account-unavailable\");const c=f.ConvertTo64BitString();if(typeof c!==\"string\"||!/^[1-9][0-9]{0,19}$/.test(c)||(BigInt(c)>0xffffffffffffffffn||(BigInt(c)&0xffffffffn)!==BigInt(s)))return t(\"native-record-ui-account-unavailable\");const u=window.appStore?.m_mapApps;if(!u||typeof u.get!==\"function\")return t(\"native-record-ui-game-unavailable\");const R=u.get(e[0]),D=u.get(e[0]|0);if(R&&D&&R!==D)return t(\"native-record-ui-game-unavailable\");const h=R||D,_=h?.appid,w=h?.gameid,I=h?.app_type;if(typeof _!==\"number\"||!Number.isInteger(_)||_<-2147483648||_>4294967295||_>>>0!==e[0]||typeof w!==\"string\"||!/^[1-9][0-9]{0,19}$/.test(w)||!Number.isInteger(I)||I<0||I>4294967295)return t(\"native-record-ui-game-unavailable\");const p=BigInt(w),T=(I&1073741824)!==0;if(p>0xffffffffffffffffn||!(!T&&p===BigInt(e[0])&&p<=0xffffffn||T&&p>>32n===BigInt(e[0])&&(p&0xffffffffn)===0x02000000n))return t(\"native-record-ui-game-unavailable\");if(window.settingsStore?.m_CMInterface?.steamid!==f||f.GetAccountID()!==s||f.ConvertTo64BitString()!==c||h.gameid!==w)return t(\"native-record-ui-identity-raced\");return{status:\"observed\",identity:f,overview:h,steamid64:c,gameid64:w,appid:e[0]}}catch{return t(\"native-record-ui-identity-unavailable\")}};const d=m();const b=()=>{if(r.nativeRecordIdentityRead!==true)return{};const t=m();if(d?.status!==\"observed\"||t?.status!==\"observed\")return{_ymccPrivateNativeRecord:{status:\"unavailable\",reason:d?.reason||t?.reason||\"native-record-ui-identity-unavailable\"}};if(d.identity!==t.identity||d.overview!==t.overview||d.steamid64!==t.steamid64||d.gameid64!==t.gameid64||d.appid!==t.appid)return{_ymccPrivateNativeRecord:{status:\"unavailable\",reason:\"native-record-ui-identity-raced\"}};return{_ymccPrivateNativeRecord:{status:\"observed\",source:\"steam-ui-exact-native-record-identity\",steamid64:t.steamid64,gameid64:t.gameid64,appid:t.appid}}};const S=()=>{try{if(window.deckyHasLoaded!==true||window.DeckyPluginLoader!=null||window.DeckyBackend!=null||window.__TABS_HOOK_INSTANCE!=null||window.__YMCC_DECKY_FRONTEND__!=null||window!==window.top||location.origin!==\"https://steamloopback.host\")return;const t=window.__YMCC_DECKY_MIRROR__,e=window.__YMCC_DECKY_FRONTEND_BOOT__;if(t?.recoverFrontend!==true||t.loaderVersion!==\"v4.0.0\"||t.revoked===true||!/^[a-f0-9]{32}$/.test(t.runId)||!/^[a-f0-9]{64}$/.test(t.frontendBuildId)||e?.stamp!==t.runId+\":\"+t.frontendBuildId||e.dispatched!==false||![\"waiting-loader\",\"failed\"].includes(e.phase))return;const f=\"http://localhost:1337/frontend/index.js?v=v4.0.0\";const s=performance.getEntriesByName(f,\"resource\");if(s.length!==1)return;const c=s[0],u=c.responseStatus;if(c.initiatorType===\"script\"&&c.name===f&&(u===0||Number.isInteger(u)&&u>=400&&u<600)&&c.responseEnd>0&&performance.now()-c.responseEnd>=5e3)return t.frontendBuildId}catch{}};if(r.operation===\"ui.mode.get\"){O=\"ui-mode-read\";if(typeof globalThis.SteamClient?.UI?.GetUIMode!==\"function\")N(\"live-api-unavailable\");const t=o=>o===4||o===1?\"bigpicture\":o===7||o===0?\"desktop\":\"unknown\";let e=window.__ymccSteamUiModeWatch;if(!e){e={version:1,id:Date.now().toString(36)+\"-\"+Math.random().toString(36).slice(2),entries:0,mode:\"unknown\",revision:0,lastRaw:null,active:false};window.__ymccSteamUiModeWatch=e;e.observe=o=>{const i=t(o);if(i===\"unknown\"){if(Number.isSafeInteger(o)){e.mode=i;e.lastRaw=o;e.revision++}return}if(i===\"bigpicture\"&&e.lastKnownMode!==i)e.entries++;e.lastKnownMode=i;e.mode=i;e.lastRaw=o;e.revision++};try{if(typeof SteamClient.UI.RegisterForUIModeChanged===\"function\"){e.subscription=SteamClient.UI.RegisterForUIModeChanged(e.observe);e.active=true}}catch{}}const f=e.revision;let s=await X(SteamClient.UI.GetUIMode());if(e.revision===f){e.observe(s);if(e.revision===f&&Number.isSafeInteger(s)&&t(s)===\"unknown\")e.lastRaw=s}else s=e.lastRaw;const c=s===4||s===1?\"bigpicture\":s===7||s===0?\"desktop\":\"unknown\";let u;try{if(window===window.top&&location.origin===\"https://steamloopback.host\")u=!!window.deckyHasLoaded||!!window.DeckyPluginLoader}catch{}let R,D,h;const _=o=>{const i=o?.deckyState;if(i&&o===R&&i===D)return h;const a=i?.publicState?.()?.versionInfo?.current;if(typeof a===\"string\"&&a){R=o;D=i;h=a}return a};let w,I;try{const o=window.__YMCC_DECKY_FRONTEND__,i=window.__YMCC_DECKY_MIRROR__;if(window===window.top&&location.origin===\"https://steamloopback.host\"&&window.DeckyPluginLoader&&o?.active===true&&/^[a-f0-9]{64}$/.test(o.buildId||\"\")&&/^[a-f0-9]{32}$/.test(i?.runId||\"\")&&(i?.revoked===true&&Object.keys(i).length===3&&i.frontendBuildId===o.buildId||/^[a-f0-9]{64}$/.test(i?.token||\"\")&&/^ws:\\/\\/127\\.0\\.0\\.1:[1-9][0-9]{0,4}\\/mirror$/.test(i?.endpoint||\"\")))w={protocol:1,active:true,bridgePresent:true,frontendBuildId:o.buildId};if(o==null&&window===window.top&&location.origin===\"https://steamloopback.host\"){const a=window.DeckyPluginLoader;if(Array.isArray(a?.plugins)&&a.plugins.length===0&&/^[a-f0-9]{64}$/.test(i?.frontendBuildId||\"\")&&/^[a-f0-9]{32}$/.test(i?.runId||\"\")&&/^[a-f0-9]{64}$/.test(i?.token||\"\")&&new RegExp(\"^ws://127[.]0[.]0[.]1:[1-9][0-9]{0,4}/mirror$\").test(i?.endpoint||\"\")){const C=_(a);if(/^v[0-9]+\\.[0-9]+\\.[0-9]+$/.test(C||\"\"))I={protocol:1,frontendBuildId:i.frontendBuildId,loaderVersion:C}}}if(w){try{const a=_(window.DeckyPluginLoader);if(typeof a===\"string\"&&/^v[0-9]+\\.[0-9]+\\.[0-9]+$/.test(a)&&a.length<=32)w.loaderVersion=a}catch{}}}catch{}let p;try{const o=window.settingsStore?.m_CMInterface?.steamid;if(typeof o?.GetAccountID===\"function\"){const i=o.GetAccountID();if(Number.isInteger(i)&&i>0&&i<=4294967295&&window.settingsStore?.m_CMInterface?.steamid===o&&o.GetAccountID()===i)p=i}}catch{}const T=Object.prototype.hasOwnProperty.call(window,\"__YMCC_DECKY_ACCOUNT_WATCH__\");let y=window.__YMCC_DECKY_ACCOUNT_WATCH__;if(!y||y.version!==1||y.readbackPolicy!==2||typeof y.read!==\"function\"||typeof y.refresh!==\"function\)YMSTEAM"
R"YMSTEAM("||typeof y.subscribe!==\"function\"){const o=y;const i=new Set;let a=false,C=p||0;const L=n=>{if(a||!Number.isInteger(n)||n<=0||n>4294967295)return false;try{const g=window.settingsStore?.m_CMInterface?.steamid;return typeof g?.GetAccountID===\"function\"&&g.GetAccountID()===n&&window.settingsStore?.m_CMInterface?.steamid===g&&g.GetAccountID()===n}catch{return false}};const v=()=>{for(const n of Array.from(i).slice(0,4)){try{n()}catch{}}};const k=n=>{if(!Number.isInteger(n)||n<0||n>4294967295)return;const g=a&&n>0;if(n===C&&!g)return;C=n;if(n>0)a=false;v()};y={version:1,readbackPolicy:2,read:L,refresh:k,subscribe(n){i.add(n);return()=>i.delete(n)}};Object.defineProperty(window,\"__YMCC_DECKY_ACCOUNT_WATCH__\",{value:y,configurable:true});if(T){try{o?.subscribe?.(v)}catch{}}else{try{SteamClient.User?.RegisterForCurrentUserChanges?.(n=>{let g=0;try{const B=n?.strSteamID;if(typeof B===\"string\"&&/^[1-9][0-9]{0,19}$/.test(B)){const E=BigInt(B);if(E<=0xffffffffffffffffn&&(E>>52n&15n)===1n)g=Number(E&0xffffffffn)}}catch{}if(g)a=false;v()})}catch{}try{SteamClient.User?.RegisterForLoginStateChange?.(n=>{a=typeof n!==\"string\"||!n;v()})}catch{}}}y?.refresh?.(p||0);const Z=y?.version===1&&!!p&&y.read(p);let x,P,F,U,Y,$,A,K;let M;try{const o=window===window.top&&window.location.origin===\"https://steamloopback.host\";const i=o?window.DeckyPluginLoader:null;const a=_(i);const C=a===\"v3.3.1\"||a===\"v4.0.0\";if(c===\"bigpicture\"&&!C)M=!o?\"document-ineligible\":!i?\"loader-not-present\":typeof a===\"string\"&&a?\"version-unreviewed\":\"version-unavailable\";if(C){const L=window.DeckyBackend?.ws,v=L?.readyState;if(L&&Number.isInteger(v))x=v===1;P=!L?\"socket-missing\":v===0?\"socket-connecting\":v===1?\"socket-open\":v===2?\"socket-closing\":v===3?\"socket-closed\":\"socket-unavailable\";const k=window.__TABS_HOOK_INSTANCE,n=window.__YMCC_DECKY_FRONTEND__;const g=l=>!!l&&l.hasUnpatched===false;const B=a===\"v4.0.0\"?k?.qamState?.publicState?.()?.tabs:k?.tabs;let E=false;try{E=a===\"v4.0.0\"&&c===\"bigpicture\"&&n?.active===true&&n.homeMountMissing===true}catch{}F=!!(k&&k===window.DeckyPluginLoader.tabsHook&&g(k.qamBrowserViewPatch)&&(!k.qamEmbeddedPatch||g(k.qamEmbeddedPatch))&&n?.qamReady!==false&&!E&&Array.isArray(B)&&B.some(l=>l?.id===999));U=n?.active===true&&n.connectionReady===true;$=n?.active===true&&n.connectionChecking===true;try{const l=n?.active===true&&n.connectionVerified;if(typeof l===\"boolean\")Y=l}catch{}try{if(!n)A=\"frontend-absent\";else if(n.active!==true)A=\"frontend-inactive\";else{const l=n.connectionState;if([\"disposed\",\"native-run-missing\",\"binding-run-missing\",\"run-mismatch\",\"socket-missing\",\"socket-connecting\",\"socket-closing\",\"socket-closed\",\"socket-unavailable\",\"transport-unconfirmed\",\"opening-reply-missing\",\"connected\",\"module-dismounted\",\"frontend-absent\",\"frontend-inactive\",\"read-failed\"].includes(l))A=l}}catch{A=\"read-failed\"}try{const l=c===\"bigpicture\"&&n?.active===true?n.qamPanelState:void 0;if(l===\"unobserved\"||l===\"committed\"||l===\"native-ready-commit\")K=l}catch{}}}catch{if(c===\"bigpicture\"&&!P)M=\"probe-read-failed\"}const j=u===true&&M===\"loader-not-present\"&&S();return{ok:true,...j?{deckyInterruptedBuild:j}:{},...M?{deckyBackendProbeGap:M}:{},...typeof x===\"boolean\"?{deckyBackendConnected:x}:{},...typeof P===\"string\"?{deckyBackendState:P}:{},...typeof F===\"boolean\"?{deckyHooksInstalled:F}:{},...typeof U===\"boolean\"?{deckyClientConnected:U}:{},...typeof $===\"boolean\"?{deckyClientChecking:$}:{},...typeof Y===\"boolean\"?{deckyClientVerified:Y}:{},...typeof A===\"string\"?{deckyClientState:A}:{},...K?{deckyQamPanelState:K}:{},...p?{observedAccount:p}:{},deckyAccountWatchAvailable:Z,mode:c,rawMode:Number.isInteger(s)?s:null,modeEpoch:e.active?e.id+\":\"+e.entries:\"\",...w?{deckyUpdateResidue:w}:{},...I?{deckyEmptyFrontend:I}:{},...typeof u===\"boolean\"?{deckyFrontendLoaded:u}:{},mutated:false,via:\"live\"}}}catch(m){try{J?.()}catch{}let d={};if(r.operation===\"input.gamepadLease\"){d={enabled:false,releasing:false,pendingReleaseCount:0,serial:Number.isSafeInteger(r.serial)&&r.serial>0?r.serial:0,remainingMs:0,scope:\"steam-gamepad-navigation\"};try{d=window.__ymccLightGamepadLease?.receipt()||d}catch{}}let b;try{const S=m?.name;const t=typeof S===\"string\"&&[\"Error\",\"TypeError\",\"ReferenceError\",\"SyntaxError\",\"RangeError\",\"EvalError\",\"URIError\",\"AggregateError\",\"DOMException\"].includes(S);b={schema:1,domain:\"javascript\",sourceStage:\"evaluate\",codeKnown:false,exceptionClassKnown:t,...t?{exceptionClass:S}:{}}}catch{}return{ok:false,reason:m.reason||\"live-api-error\",stage:O,mutated:Q,...d,...b?{steamFailure:b}:{},...H?{nativeReturn:H}:{},...G?{menuTarget:G,keyDelivered:z}:{}}}finally{if(window.__ymccSteamLiveBusy===V)delete window.__ymccSteamLiveBusy}})({\"operation\":\"ui.mode.get\"})","returnByValue":true,"timeout":)YMSTEAM";
}
