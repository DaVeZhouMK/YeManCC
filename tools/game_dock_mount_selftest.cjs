const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const fs=require('node:fs')
;(async()=>{
const browser=await chromium.launch({channel:'msedge'})
try{
const source=fs.readFileSync('src/components/GameRecognitionControl.vue','utf8')
assert.match(source,/<Teleport defer to="#ymcc-game-dock"/)
for(const defer of [false,true]){
 const p=await browser.newPage()
 await p.setContent('<div id="app"></div>')
 await p.addScriptTag({path:require.resolve('vue/dist/vue.global.prod.js')})
 const result=await p.evaluate(async defer=>{
  const {h,ref,createApp,Teleport,nextTick}=Vue
  const shown=ref(false),wide=ref(false),err=[]
  const Menu={render:()=>h(Teleport,{to:'#ymcc-game-dock',disabled:!wide.value,defer},shown.value?[h('button','Y')]:[])}
  const app=createApp({render:()=>h('main',[h('div',{id:'ymcc-game-dock'}),h(Menu)])})
  app.config.errorHandler=e=>err.push(e.message)
  app.mount('#app')
  for(let i=0;i<10;i++){
   shown.value=true;await nextTick();wide.value=true;await nextTick()
   if(!document.querySelector('#ymcc-game-dock button'))break
   shown.value=false;wide.value=false;await nextTick()
  }
  return {err,left:document.querySelectorAll('button').length}
 },defer)
 console.log(defer,result)
 if(defer)assert.deepEqual(result,{err:[],left:0})
 else assert.match(result.err.join(' '),/insertBefore/)
 await p.close()
}
}finally{await browser.close()}
})()
