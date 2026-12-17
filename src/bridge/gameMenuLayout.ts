import {ref} from 'vue'
import {YMCC_SHELL_BASE_WIDTH,YMCC_SHELL_BASE_HEIGHT} from './monitorLayout'

// Only the added client area belongs to the drawer. Capture before asking
// the HWND to grow, and keep the same baseline through its return resize.
export const gameBaseWidth=ref(0)
export const gameContentWidth=ref(0)
let owner='',closing=false
let original:{height:number;base:number;content:number}|undefined
export function pinGameLayout(key:string){
 owner=key
 closing=false
 if(!gameBaseWidth.value){
  gameBaseWidth.value=window.innerWidth
  const content=document.querySelector('.app-stage .app-body > .app-main')
  gameContentWidth.value=Math.min(window.innerWidth,Math.round(content?.getBoundingClientRect().width??0))
  if(window.innerHeight>0)original={height:window.innerHeight,base:gameBaseWidth.value,content:gameContentWidth.value}
 }
 return 1+gameContentWidth.value/gameBaseWidth.value
}
export function releaseGameLayout(key:string){
 if(key!==owner)return
 closing=true
 checkGameLayout()
}
export function checkGameLayout(){
 // Native edge docks derive their unexpanded width from the work-area height.
 // Never measure the already expanded stage or compound rounded resizes.
 if(original && window.innerHeight>0 && window.innerWidth>0){
  const ratio=window.innerHeight/original.height
  const designRatio=YMCC_SHELL_BASE_WIDTH/YMCC_SHELL_BASE_HEIGHT
  const docked=Math.abs(original.base-original.height*designRatio)<=1
  gameBaseWidth.value=ratio===1?original.base:Math.max(1,Math.round(
   docked?window.innerHeight*designRatio:original.base*ratio))
  gameContentWidth.value=Math.round(original.content*ratio)
 }
 if(closing&&window.innerWidth<=gameBaseWidth.value+2){
  original=undefined
  gameBaseWidth.value=0
  gameContentWidth.value=0
  closing=false
  owner=''
 }
}
export function gameClientWidth(w:number){
 return gameBaseWidth.value?Math.min(gameBaseWidth.value,w):w
}
