// [AI:ENTRY] 功能地图见 ./router.ts 的 [AI:MAP]；模块 [AI:USER:*] 只记“用户动作→应有表现”。
// 用户行为约定始终须保留；内部执行读实现，注释与代码不一致先核实需求，不能据注释另造流程。
// UI最低布局检查：1280×720、1280×800；手柄须可到达、可返回，方向移动自然，入口见 [AI:UI:*]。
// 功能制作考虑自愈及运行开销；不能自愈须记录原因和未恢复状态，不能静默当作成功。
// 模拟按影响与需要选 ../tools/ymcc_sim/ymcc_sim.ps1 的现有夹具；既有专项门禁看对应入口，模拟不等于实机。
// 注释仅留导航与必要提醒；原位精简更新，不追加历史、内部算法或长规范。
import { createApp, nextTick } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import { router } from './router';
import { initialPageWork, settleStartup } from './robust/startupReadiness';
import { useDebugStore } from './stores/debug';
import { bindGyroTelemetryDocument, invoke, isNativeRuntime, on } from './bridge/ipc';
import { getSettingsRecoveryState, readSettingsSection, saveSettingsSection } from './bridge/settingsRepository';
import { bindKeyFeedbackDocument, keyFeedbackOutputSettings, readKeyFeedback } from './bridge/keyFeedback';
import { captureBug, startBugReports } from './bug-report/client';
import { BUG_REPORTING_AVAILABLE } from './bug-report/availability';
import { fields, runtimeRule, virtualRule, webViewRecoveryRule } from './bug-report/classify';
import { reportFrontendError } from './robust/frontendDiagnostics';
import { clearRouteFallback, showRouteFallback } from './robust/routeFallback';
import { APP_VERSION } from './version';
import './styles/tokens.css';
import './styles/gamepad.css';
import '../CustomSteamLibrary/workspace-ui/controller-keys.css';
import './styles/integratedConsole.css';

const app = createApp(App);
app.use(createPinia());
app.use(router);

// Standalone editors share the profile but are not the scheduled upload owner.
if (BUG_REPORTING_AVAILABLE && isNativeRuntime && !/^#\/(?:button-mapping\/shortcuts|monitor\/hud-preview)(?:[?#/]|$)/.test(window.location.hash)) {
  startBugReports(() => router.currentRoute.value.name, {
    async read() {
      const ui = await readSettingsSection('ui');
      if (getSettingsRecoveryState().status !== 'ready') throw new Error('bug-report-settings-unconfirmed');
      return ui.bugReports;
    },
    write: bugReports => saveSettingsSection('ui', { bugReports }),
  });
  on<unknown>('gamepad.state', data => captureBug(virtualRule(fields(data).virtualOutput)));
}

let routeEpoch = 0;
let initialRouteSettled = false;
let resolveInitialRoute: (ready: boolean) => void = () => {};
const initialRouteReady = new Promise<boolean>((resolve) => {
  resolveInitialRoute = resolve;
});
let resolveAppStartupReady: (ready: boolean) => void = () => {};
const appStartupReady = new Promise<boolean>((resolve) => {
  resolveAppStartupReady = resolve;
});
window.addEventListener('app-startup-ready', () => resolveAppStartupReady(true), { once: true });

// 安装桥日志总线：每条原生 API 调用的原始返回都会进入调试面板
useDebugStore().installLogSink();

// ── 全局错误护栏 ──
// JS 错误本身不会让 WebView2 进程崩溃，但未捕获的异常可能让某个异步
// 处理器停在中间状态（例如后续赋值未执行）。这里集中兜住，打印到控制台
// （WebView2 DevTools 可见）并写入调试总线，便于将来定位"静默坏状态"。
let lastSettingsStartupError = '';
function reportError(where: string, err: unknown) {
  if (BUG_REPORTING_AVAILABLE) captureBug(runtimeRule(where), { runtimeRoute: true });
  const msg = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
  if (/配置|settings|schema|JSON|目录/i.test(msg)) lastSettingsStartupError = msg;
  // eslint-disable-next-line no-console
  console.error(`[YeManCC] ${where}:`, msg);
  try {
    useDebugStore().pushLog({ cmd: 'window.error', args: { where }, ok: false, error: msg });
  } catch {
    /* 护栏自身不得再抛错 */
  }
  reportFrontendError(where, err);
}

app.config.errorHandler = (err, _instance, info) => {
  reportError(`vue.${info}`, err);
  showRouteFallback('页面组件发生异常', router.currentRoute.value.fullPath, false, err instanceof Error ? err.message : String(err));
};

// Lazy chunks and async component setup can fail after the shell itself is
// mounted. Retry one time per route/session, then leave a visible degraded
// fallback instead of allowing an empty app-content area.
router.onError((error, to) => {
  const route = to?.fullPath || router.currentRoute.value.fullPath;
  reportError(`router.error:${route}`, error);
  const text = String(error instanceof Error ? error.message : error);
  const isChunkError = /chunk|dynamic import|importing a module|failed to fetch/i.test(text);
  const retryKey = `yemancc.route-retry:${APP_VERSION}:${route}`;
  let retried = false;
  try {
    if (isChunkError && !sessionStorage.getItem(retryKey)) {
      sessionStorage.setItem(retryKey, '1');
      retried = true;
      void router.replace(route).catch((retryError) => reportError(`router.retry:${route}`, retryError));
    }
  } catch (storageError) {
    reportError('router.retry-storage', storageError);
  }
  if (!retried) {
    showRouteFallback('页面资源加载失败', route);
    if (!initialRouteSettled) {
      initialRouteSettled = true;
      resolveInitialRoute(false);
    }
  }
});

// A hidden startup document may throttle rAF. The bounded fallback permits
// checking committed DOM only; native still requires both readiness signals.
function waitForRenderFrame(): Promise<void> {
  return new Promise<void>((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; clearTimeout(timer); cancelAnimationFrame(raf); resolve(); } };
    const timer = window.setTimeout(finish, 250);
    const raf = requestAnimationFrame(finish);
  });
}

// A route-ready signal is emitted after Vue has committed the route and a
// browser paint opportunity has passed. Native can distinguish this from its
// older DOM-child-count probe and can accept route-degraded as a visible,
// bounded fallback state.
router.afterEach((to, _from, failure) => {
  if (failure) return;
  const epoch = ++routeEpoch;
  void (async () => {
    await nextTick();
    await waitForRenderFrame();
    if (epoch !== routeEpoch) return;
    const detail = { route: to.fullPath, routeName: String(to.name || ''), epoch, status: 'route-ready' } as const;
    window.dispatchEvent(new CustomEvent('route-ready', { detail }));
    clearRouteFallback();
    if (!initialRouteSettled) {
      initialRouteSettled = true;
      resolveInitialRoute(true);
    }
  })().catch((error) => {
    reportError(`route-ready:${to.fullPath}`, error);
    showRouteFallback('页面绘制未完成', to.fullPath);
    if (!initialRouteSettled) {
      initialRouteSettled = true;
      resolveInitialRoute(false);
    }
  });
});
window.addEventListener('error', (e) => {
  if (BUG_REPORTING_AVAILABLE && e instanceof ErrorEvent) captureBug('runtime.window-error', { runtimeRoute: true });
  reportError('window.error', e.error ?? e.message);
});
window.addEventListener('unhandledrejection', (e) => {
  reportError('unhandledrejection', e.reason);
});

app.mount('#app');

// Acknowledgement is durable in this document as well as sent over IPC.
// Native's lost-message probe checks this exact navigation-bound receipt;
// DOM children alone are never readiness evidence.
async function signalInitialRenderReady(): Promise<void> {
  if (!isNativeRuntime) return;
  try {
    const startupWork = (async () => {
      const [routeReady, appReady] = await Promise.all([
        initialRouteReady,
        appStartupReady,
      ]);
      await nextTick();
      const pageReady = await initialPageWork.settle();
      return routeReady && appReady && pageReady;
    })();
    const ready = await settleStartup(startupWork, 30000);
    if (!ready) {
      showRouteFallback('启动页面未能完成加载', router.currentRoute.value.fullPath, true, lastSettingsStartupError);
      reportError('startup.readiness', new Error('Route, page initialization or app startup failed/timed out'));
    }
    await nextTick();
    await waitForRenderFrame();
    await waitForRenderFrame();
    const content = document.querySelector('.app-content, .standalone-body');
    const contentReady = ready && !!content?.firstElementChild &&
      !document.getElementById('yemancc-route-fallback');
    if (!contentReady) {
      showRouteFallback('启动页面未能完成加载', router.currentRoute.value.fullPath, true, lastSettingsStartupError);
      await nextTick();
      await waitForRenderFrame();
    }
    const context = await invoke<{ generation?: string; navigationId?: string; gyroTelemetryDocument?: string; documentNavigationId?: string; keyFeedbackWindowEpoch?: string; bugReportWebViewFailure?: boolean }>(
      'window.renderContext', {}, { timeoutMs: 1500 },
    );
    if (BUG_REPORTING_AVAILABLE) captureBug(webViewRecoveryRule(context));
    if (!context?.generation || !context?.navigationId || context.navigationId === '0') return;
    const feedbackUi = contentReady ? await readSettingsSection('ui').catch(() => null) : null;
    const keyFeedback = feedbackUi && getSettingsRecoveryState().status === 'ready'
      ? readKeyFeedback(feedbackUi.keyFeedback) : null;
    const startupPolicy = keyFeedback ?? readKeyFeedback({ sound: false });
    const gamepad = feedbackUi ? await readSettingsSection('gamepad').catch(() => null) : null;
    const baseVibration = (gamepad?.feedback as { vibrationStrength?: unknown } | undefined)?.vibrationStrength;
    const receipt = {
      generation: context.generation,
      navigationId: context.navigationId,
      documentNavigationId: context.documentNavigationId,
      routeReady: contentReady,
      routeStatus: contentReady ? 'route-ready' : 'route-degraded',
      fallbackVisible: !!document.getElementById('yemancc-route-fallback'),
      routeEpoch,
      keyFeedback: keyFeedbackOutputSettings(startupPolicy),
      keyFeedbackBaseVibration: baseVibration,
    };
    const startupWindow = window as Window & { __YMCC_STARTUP_READY__?: typeof receipt };
    startupWindow.__YMCC_STARTUP_READY__ = receipt;
    // Fold buffered policy into the first receipt without sending an event.
    // invoke posts synchronously; later settings events follow renderReady on
    // the same WebView without waiting for its reply. Replace the probe copy,
    // not the posted payload, so a later probe can see the current policy.
    if (context.documentNavigationId && context.documentNavigationId !== '0') {
      bindKeyFeedbackDocument(context.documentNavigationId, startupPolicy, context.keyFeedbackWindowEpoch, {
        contentReady, recoverable: contentReady && !keyFeedback,
        updatePolicy: policy => { startupWindow.__YMCC_STARTUP_READY__ = { ...receipt, keyFeedback: policy }; },
      });
    }
    await invoke('window.renderReady', startupWindow.__YMCC_STARTUP_READY__, { timeoutMs: 1500 });
    bindGyroTelemetryDocument(context.generation, context.gyroTelemetryDocument);
  } catch (error) {
    console.warn('[YeManCC] initial render-ready handshake failed', error);
    reportError('startup.handshake', error);
  }
}

void signalInitialRenderReady();
