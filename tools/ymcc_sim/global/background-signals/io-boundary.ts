// Memory settings and the external IPC port only; semantic API wrappers are real.
const control=()=>{const value=(globalThis as any).__backgroundFixture;if(!value)throw Error('BACKGROUND_FIXTURE_BOUNDARY_NOT_INSTALLED');return value;};
export class IpcRemoteError extends Error {}
export async function invoke<T>(op:string,args:unknown={},options?:unknown):Promise<T>{return control().invoke(op,args,options);}
export function on(name:string,listener:(value:unknown)=>void){const fixture=control();fixture.subscriptions++;const stop=fixture.listen?.(name,listener);return()=>{fixture.subscriptions--;stop?.();};}
export function getUiSetting(key:string){return control().settings[key];}
export function getUiSettings(){return {...control().settings};}
export function uiSettingsLoaded(){return true;}
export async function setUiSettings(patch:unknown){await control().writeSettings(patch);}
export async function setUiWallpaperTuning(channel:'opacity'|'blur',expected:number,value:number,current:()=>boolean,power:unknown){
  if(!current())return;
  return control().writeTuning(channel,expected,value,current,power);
}
export async function refreshUiWallpaperTuning(){throw Error('BACKGROUND_FIXTURE_UNEXPECTED_TUNING_REFRESH');}
export async function setUiWallpaperPosition(){throw Error('BACKGROUND_FIXTURE_UNEXPECTED_POSITION_WRITE');}
