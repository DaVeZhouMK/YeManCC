import { computed, ref, shallowRef, watch } from 'vue';
import type { BackgroundState } from './background';
import { powerSourceMode } from './powerSource';
import { captureSharedPowerPublicationPermit, onSharedPowerLifecycle } from './powerLifecycleState';
import { subscribeGameStatus, isCurrentGameTarget } from './gamedetect';
import { libraryBanner } from './libraryBanner';
import bundledGrid from '@/assets/steam-library-grid.jpg';

// The native mapping exposes only the local Steam images directory. Decode once
// per WebView and keep the bundled image until the local copy is usable.
export const steamGrid=ref(bundledGrid);
let gridChecked=false;
export function resolveSteamGrid() {
  if(gridChecked || !('chrome' in window && (window as any).chrome?.webview))return;
  gridChecked=true;
  const local=new Image();
  local.src='https://steam-grid.localhost/client_login_bg_grid.jpg';
  void local.decode().then(()=>{
    if(local.naturalWidth>0 && local.naturalHeight>0)steamGrid.value=local.src;
  }).catch(()=>{ /* stay on the bundled copy */ });
}
export function fallbackGrid(){steamGrid.value=bundledGrid;}

export const modes = ['steam','video','image'] as const;
export type Mode = typeof modes[number];
const key = 'ymcc.wallpaper.modes.v1';
const defaultShades = { veil:80, railShade:90, cardShade:95 };
export type ShadeKey = keyof typeof defaultShades;
function shadeValue(value:unknown,key:ShadeKey) {
  return typeof value==='number' && Number.isInteger(value) && value>=0 && value<=100 ? value : defaultShades[key];
}
type Profile = typeof defaultShades & {mode:Mode; steam:number; image:number; steamPause:boolean; imagePause:boolean; follow:boolean};
function read():Profile|null {
  try {
    const p = JSON.parse(localStorage.getItem(key)||'null');
    if (!p || !modes.includes(p.mode)) return null;
    const valid=(n:number)=>[0,10,15,30].includes(n);
    return {mode:p.mode, veil:shadeValue(p.veil,'veil'), railShade:shadeValue(p.railShade,'railShade'),
      cardShade:shadeValue(p.cardShade,'cardShade'), steam:valid(p.steam)?p.steam:15, image:valid(p.image)?p.image:15,
      steamPause:p.steamPause!==false, imagePause:p.imagePause!==false, follow:p.follow===true};
  } catch { return null; }
}
const saved=read();
export const profile=ref<Profile>(saved??{...defaultShades,mode:'steam',steam:15,image:15,steamPause:true,imagePause:true,follow:false});
// Only the draft is transient. Commit through the existing wallpaper profile.
export const shadeDraft=shallowRef<{key:ShadeKey;value:number}|null>(null);
export function wallpaperShade(key:ShadeKey) {
  return shadeDraft.value?.key===key ? shadeDraft.value.value : profile.value[key];
}
if(typeof document!=='undefined') {
  for(const key of Object.keys(defaultShades) as ShadeKey[]) {
    watch(()=>wallpaperShade(key), n=>document.documentElement.style.setProperty('--wall-'+key,String(n/100)),{immediate:true});
  }
}
export const wallMode=computed(()=>profile.value.mode);
export const fixed=shallowRef<BackgroundState|null>(null);
let chosen=!!saved;
export function receiveFixed(state:BackgroundState|null,legacyFollow:boolean) {
  resolveSteamGrid();
  fixed.value=state;
  if(!chosen && state) {
    chosen=true;
    profile.value.mode=legacyFollow?'video':state.kind==='image'&&state.enabled&&!state.factory?'image':
      state.enabled&&state.kind==='video'&&!state.url.includes('default-background.localhost')?'video':'steam';
  }
}
export function updateProfile(change:Partial<Profile>) {
  const next={...profile.value,...change};
  try { localStorage.setItem(key,JSON.stringify(next)); } catch {return false;}
  chosen=true;
  profile.value=next;
  return true;
}
export const previewOpen=ref(false);
export const gameImage=ref('');
export const customMedia=computed(()=>{
  const item=fixed.value;
  return [item,item?.alternate].find(a=>a?.enabled && !a.factory && a.url && a.kind===wallMode.value && !a.url.startsWith('https://default-background.localhost/'));
});
export const useGrid=computed(()=>wallMode.value==='steam'||(!customMedia.value && !(wallMode.value==='image'&&profile.value.follow&&gameImage.value)));
export const wallSeconds=computed(()=>wallMode.value==='video'?(useGrid.value?15:0):profile.value[wallMode.value]);
export const pauseImage=computed(()=>wallMode.value==='image'?profile.value.imagePause:profile.value.steamPause);
export const panAllowed=computed(()=>!pauseImage.value || powerSourceMode.value==='ac');
export const fixedMedia=computed<BackgroundState>(()=>{
  if(useGrid.value)return {enabled:true,kind:'image',url:steamGrid.value};
  if(wallMode.value==='image'&&profile.value.follow&&gameImage.value)return {enabled:true,kind:'image',url:gameImage.value};
  return customMedia.value!;
});
export function watchGameWallpaper(visible:()=>boolean) {
  const revision=ref(0);
  const invalidate=()=>{revision.value++};
  return watch(()=>visible()&&wallMode.value==='image'&&profile.value.follow,(enabled,_,cleanup)=>{
    gameImage.value='';
    if(!enabled)return;
    let serial=0, identity='';
    const stop=watch(revision,(_,__,dispose)=>{
      identity='';
      const off=subscribeGameStatus(game=>{
        const id=game?.path&&game.processCreated?[game.pid,game.processCreated,game.path].join('|'):'';
        if(id===identity)return;
        identity=id;
        const ticket=++serial;
        gameImage.value='';
        if(!game||!id)return;
        const permit=captureSharedPowerPublicationPermit();
        if(!permit){identity='';return}
        const current=()=>serial===ticket&&permit.current()&&isCurrentGameTarget(game);
        void libraryBanner(game.path!,current,permit).then(url=>{
          if(current())gameImage.value=url||'';
        }).catch(()=>{});
      });
      dispose(()=>{++serial;off();gameImage.value=''});
    },{immediate:true});
    const offPower=onSharedPowerLifecycle(invalidate);
    window.addEventListener('customSteamLibrary:closed',invalidate);
    cleanup(()=>{stop();offPower();window.removeEventListener('customSteamLibrary:closed',invalidate)});
  },{immediate:true});
}
