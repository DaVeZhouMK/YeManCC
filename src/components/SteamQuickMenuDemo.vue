<script setup lang="ts">
import InlineIcon from './InlineIcon.vue';
import railImage from '@/assets/steam-decky-rail.png';
import panelImage from '@/assets/steam-decky-panel.png';
import englishPanelImage from '@/assets/steam-decky-panel-en.png';
import japanesePanelImage from '@/assets/steam-decky-panel-ja.png';
import { prefs } from '@/locale/render';
</script>

<!-- Cropped Decky artwork. Only the two tracks cleared in the screenshot are animated.
     No simulated controls, input dispatch, live telemetry or additional timers. -->
<template>
  <div class="tap-story" role="img" aria-label="轻点三点键，呼出 SteamOS 快捷菜单">
    <div class="tap-brand"><div><InlineIcon name="steam" size="42px"/><b>STEAM</b></div>
     <span><span>点按三点键</span><br/><span>呼出 SteamOS 快捷菜单</span></span></div>
    <div class="tap-target">
      <div class="touch-pill"><i/><i/><i/></div><div class="tap-wave"></div>
      <svg class="finger" viewBox="0 0 50 59" fill="white" stroke="#10243a" stroke-width="2" stroke-linejoin="round">
       <path d="M17 53C14 49 10 44 6 37L2 30C0 25 5 22 9 25L15 31V6C15 0 23 0 23 6V21C23 16 31 16 31 22C32 18 39 19 39 25C42 22 47 24 47 29V39C47 44 43 49 42 53V56H18Z"/>
       <path d="M23 20v7m8-6v7m8-4v6" stroke-linecap="round"/>
      </svg>
    </div>
    <div class="quick-sheet" aria-hidden="true">
      <div class="mini-rail">
        <span class="mini-y"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M4.5 4H8L12 10.5L16 4H19.5L13.5 13.25V20H10.5V13.25Z"/></svg></span>
        <img alt="" width="64" height="195" draggable="false" :src="railImage"/>
      </div>
      <div class="mini-window">
        <div class="mini-page">
          <img class="panel-source" alt="" draggable="false" :src="prefs.lang === 'en' ? englishPanelImage : prefs.lang === 'ja' ? japanesePanelImage : panelImage"/>
          <svg class="panel-drag" viewBox="0 0 423 672" preserveAspectRatio="none" fill="none">
              <g transform="translate(40 63)">
                <rect x="-3" y="-4" width="355" height="8" rx="4" fill="#333b44"/>
                <path d="M0 17v8 M87.25 17v8 M174.5 17v8 M261.75 17v8 M349 17v8" stroke="#59636d" stroke-width="2"/>
                <rect class="progress-tdp" x="0" y="-4" width="262" height="8" fill="#1a9fff"/>
                <g class="knob-tdp">
                 <circle r="17" cy="1.5" fill="#000" opacity=".24"/>
                 <circle r="17" fill="white"/>
                </g>
              </g>
              <g transform="translate(40 154)">
                <rect x="-3" y="-4" width="355" height="8" rx="4" fill="#333b44"/>
                <path d="M0 17v8 M87.25 17v8 M174.5 17v8 M261.75 17v8 M349 17v8" stroke="#59636d" stroke-width="2"/>
                <rect class="progress-cpu" x="0" y="-4" width="174.5" height="8" fill="#1a9fff"/>
                <g class="knob-cpu">
                 <circle r="17" cy="1.5" fill="#000" opacity=".24"/>
                 <circle r="17" fill="white"/>
                </g>
              </g>
            <g class="drag-hand">
              <circle r="24" stroke="#7edfff" stroke-width="3" fill="#42baff" fill-opacity=".18"/>
              <g transform="rotate(-19) scale(1.22) translate(-19 -4)" fill="#fff" stroke-width="2.2" stroke="#0e2336" stroke-linejoin="round">
       <path d="M17 53C14 49 10 44 6 37L2 30C0 25 5 22 9 25L15 31V6C15 0 23 0 23 6V21C23 16 31 16 31 22C32 18 39 19 39 25C42 22 47 24 47 29V39C47 44 43 49 42 53V56H18Z"/>
       <path d="M23 20v7m8-6v7m8-4v6" stroke-linecap="round"/>
      </g>
            </g>
          </svg>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tap-story{--period:10s;position:relative;flex:1;min-height:131px;color:white;overflow:hidden;pointer-events:none;margin:0;border-radius:14px;border:1px solid #43566a;background:linear-gradient(100deg,#080f1bcb,#0b16251a 70%,#0a172855);isolation:isolate}
.tap-brand{position:absolute;width:calc(44% - 19px);left:15px;top:50%;transform:translateY(-50%);display:grid;gap:8px;text-shadow:0 1px 6px #07101c}
.tap-brand>div{display:flex;gap:10px;align-items:center}
.tap-brand b{font:700 23px Arial;letter-spacing:3px}
.tap-brand span{font-size:13.5px;font-weight:400;color:#e0efff;line-height:1.55;white-space:normal}
.tap-brand :deep(path){opacity:1}
.tap-target{position:absolute;top:44%;left:74%;animation:tap-hide var(--period) infinite both}
.touch-pill{position:absolute;left:-40px;top:-20px;border-radius:24px;width:80px;height:40px;display:flex;align-items:center;justify-content:center;gap:7px;background:#0e1c2ecc;border:2px solid #e9f4ff;animation:tap-push var(--period) infinite}
.touch-pill i{width:7px;height:7px;background:#fff;border-radius:100%}
.tap-wave{position:absolute;left:-19px;top:-19px;width:38px;height:38px;border:2px solid #86dcff;border-radius:50%;animation:tap-ripple var(--period) infinite}
.finger{position:absolute;width:40px;height:48px;left:-15px;top:-3px;transform-origin:16px 4px;animation:tap-press var(--period) infinite}
.quick-sheet{position:absolute;right:0;top:0;bottom:0;width:56%;display:flex;overflow:hidden;background:#10171f;border-left:1px solid #4b5966;box-shadow:-10px 0 24px #050d1780;animation:tap-slide var(--period) infinite both}
.mini-rail{flex:0 0 13.142%;background:#0e141b;display:flex;flex-direction:column}
.mini-rail img{width:100%;height:auto;flex:none;display:block}
.mini-y{background:#232830;display:grid;place-items:center;flex:1;color:#d9e0e7;min-height:0}
.mini-y svg{width:68%;height:auto;display:block}
.mini-window{flex:1;overflow:hidden;min-width:0;background:#0e141b}
.mini-page{display:block;width:100%;height:240%;animation:panel-scroll var(--period) infinite both;pointer-events:none}

.mini-page{position:relative}
.panel-source,.panel-drag{position:absolute;inset:0;width:100%;height:100%;display:block}
.panel-drag{--swipe:cubic-bezier(.32,.05,.23,.99)}
.knob-tdp{animation:move-tdp var(--period) var(--swipe) infinite both}
.knob-cpu{animation:move-cpu var(--period) var(--swipe) infinite both}
.progress-tdp{animation:fill-tdp var(--period) var(--swipe) infinite both}
.progress-cpu{animation:fill-cpu var(--period) var(--swipe) infinite both}
.drag-hand{animation:swipe-demo var(--period) var(--swipe) infinite both}
@keyframes move-tdp{0%,35%,98%,100%{transform:translateX(0)}45%,94%{transform:translateX(262px)}}
@keyframes move-cpu{0%,53%,98%,100%{transform:translateX(0)}63%,94%{transform:translateX(174.5px)}}
@keyframes fill-tdp{0%,35%,98%,100%{transform:scaleX(0)}45%,94%{transform:scaleX(1)}}
@keyframes fill-cpu{0%,53%,98%,100%{transform:scaleX(0)}63%,94%{transform:scaleX(1)}}
@keyframes swipe-demo{
 0%,29%{opacity:0;transform:translate(58px,93px) scale(1.08)}
 34%,35%{opacity:1;transform:translate(40px,63px) scale(1)}
 45%,46%{opacity:1;transform:translate(302px,63px) scale(1)}
 48%{opacity:0;transform:translate(310px,83px) scale(1.1)}
 49%{opacity:0;transform:translate(56px,178px) scale(1.08)}
 52%,53%{opacity:1;transform:translate(40px,154px) scale(1)}
 63%,64%{opacity:1;transform:translate(214.5px,154px) scale(1)}
 67%,100%{opacity:0;transform:translate(229px,180px) scale(1.12)}
}
@keyframes tap-hide{0%,21%,98%,100%{opacity:1}27%,93%{opacity:0}}
@keyframes tap-press{0%,6%,28%,100%{opacity:0;transform:translate(22px,30px) rotate(-16deg)}13%{opacity:1;transform:translate(8px,14px) rotate(-16deg)}18%,20%{opacity:1;transform:rotate(-16deg) scale(.9)}24%{opacity:1;transform:translate(6px,8px) rotate(-16deg)}}
@keyframes tap-push{0%,15%,24%,100%{transform:scale(1)}18%,20%{transform:scale(.92);background:#1289d2;border-color:#a4e8ff}}
@keyframes tap-ripple{0%,17%,27%,100%{opacity:0;transform:scale(.3)}18%{opacity:.95;transform:scale(.45)}26%{opacity:0;transform:scale(2.5)}}
@keyframes tap-slide{0%,21%{transform:translateX(120%);animation-timing-function:cubic-bezier(.19,.78,.2,1)}28%,87%{transform:translateX(0);animation-timing-function:ease-in}93%,100%{transform:translateX(120%)}}
@keyframes panel-scroll{0%,71%{transform:translateY(0);animation-timing-function:cubic-bezier(.3,.1,.17,1)}78%,94%{transform:translateY(-55.5%)}95%,100%{transform:translateY(0)}}
.tap-story.still *{animation:none!important}.tap-story.still .quick-sheet,.tap-story.still .finger,.tap-story.still .tap-wave{display:none}
@media(prefers-reduced-motion:reduce){.tap-story *{animation:none!important}.tap-target{display:none}}
</style>
