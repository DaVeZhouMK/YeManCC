import { powerLifecycle } from '@/bridge/api';
import { beginSharedPowerLifecycleReadback, isSharedPowerLifecycleAdmitted, type captureSharedPowerPublicationPermit } from '@/bridge/powerLifecycleState';
import { loadScopedSettings, loadSettings, updateSettingsWithReceipt, getSettingsGeneration, assertSettingsGeneration } from '@/bridge/settingsRepository';
import { normalizeRadialSettings, type RadialSettings } from './model';
export async function loadRadialSettings(options?: {
  afterPendingRead?: boolean;
  scope?: NonNullable<Parameters<typeof loadScopedSettings>[0]>;
}): Promise<RadialSettings> {
  const settings = await (options?.scope ? loadScopedSettings(options.scope) : loadSettings(options));
  return normalizeRadialSettings(settings.radialMenu);
}
type RadialSettingsPermit=NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>;
export async function saveRadialSettings(expectedRevision:number,value:RadialSettings,permit?:RadialSettingsPermit):Promise<RadialSettings>{
  // Normalization rebuilds every persisted field, including nested menu items.
  // It accepts Vue proxies and produces a detached snapshot without cloning one.
  const generation=getSettingsGeneration(),draft=normalizeRadialSettings(value);
  const check=()=>{if(!permit?.current())throw Error('电源状态已变化，请重新操作。');};
  const confirm=async()=>{
    check();
    const accept=beginSharedPowerLifecycleReadback({confirmReady:true});
    const fact=await powerLifecycle.get();accept(fact);check();
    const [generation,serial,sequence]=permit!.wire.powerScope;
    if(fact.known!==true||!isSharedPowerLifecycleAdmitted(fact)||fact.generation!==generation||fact.suspendSerial!==serial||
       fact.observedNotificationSequence!==sequence||fact.publicationRevision!==permit!.wire.powerPublicationRevision)
      throw Error('电源状态已变化，请重新操作。');
  };
  const hintSettingsChanged = () => window.dispatchEvent(new CustomEvent('ymcc:radial-settings-changed'));
  let passedPreflight = false;
  let saved: RadialSettings;
  try {
    saved = await updateSettingsWithReceipt(settings => {
      assertSettingsGeneration(generation);
      const current = normalizeRadialSettings(settings.radialMenu);
      if (current.revision !== expectedRevision) throw Error('轮盘设置已在其他窗口修改，请重新载入。');
      draft.revision = current.revision + 1;
      settings.radialMenu = { ...settings.radialMenu, ...draft };
    }, settings => normalizeRadialSettings(settings.radialMenu), permit ? {
      ...permit.wire, check,
      async confirm() {
        await confirm();
        passedPreflight = true;
      },
    } : undefined);
  } catch (error) {
    // The repository can reject publication after Native has committed the write.
    // The host owns the fresh read and receives no data from this receipt.
    if (passedPreflight && permit && !permit.current() && getSettingsGeneration() === generation) hintSettingsChanged();
    throw error;
  }
  hintSettingsChanged();
  if(permit)try{await confirm();}catch{throw Error('配置已写入，但本次操作的电源许可已失效。请重新载入。');}
  return saved;
}
