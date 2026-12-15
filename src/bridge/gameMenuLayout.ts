import {ref} from 'vue'

// Only the added client area belongs to the drawer. Capture before asking
// the HWND to grow, and keep the same baseline through its return resize.
export const gameBaseWidth=ref(0)
export const gameContentWidth=ref(0)
let owner='',closing=false
export function pinGameLayout(key:string){
 owner=key
 closing=false
 if(!gameBaseWidth.value){
  gameBaseWidth.value=window.innerWidth
  const content=document.querySelector('.app-stage .app-body > .app-main')
  gameContentWidth.value=Math.min(window.innerWidth,Math.round(content?.getBoundingClientRect().width??0))
 }
 return 1+gameContentWidth.value/gameBaseWidth.value
}
export function releaseGameLayout(key:string){
 if(key!==owner)return
 closing=true
 checkGameLayout()
}
export function checkGameLayout(){
 if(closing&&window.innerWidth<=gameBaseWidth.value+2){
  gameBaseWidth.value=0
  gameContentWidth.value=0
  closing=false
  owner=''
 }
}
export function gameClientWidth(w:number){
 return gameBaseWidth.value?Math.min(gameBaseWidth.value,w):w
}
