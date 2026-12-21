const fs=require('fs'),assert=require('node:assert/strict'),path=require('path');
const {parse,compileStyle}=require(path.resolve('node_modules/vue/compiler-sfc'));
// Production scoped CSS, synthetic mapped SVG. No application startup or input.
const runtime=process.env.CPU_BROWSER_MODULE_DIR;
assert(runtime && process.env.CPU_BROWSER_EXE, 'Set CPU_BROWSER_MODULE_DIR and CPU_BROWSER_EXE');
const {chromium}=require(path.join(runtime,'playwright'));
async function run(test){
 const b=await chromium.launch({headless:true,executablePath:process.env.CPU_BROWSER_EXE});
 try{await test(b)}finally{await b.close()}
}
const cwd=process.cwd();
const compile=(file,scope)=>{
 const filename=path.resolve(file),{descriptor,errors}=parse(fs.readFileSync(filename,'utf8'),{filename});
 assert.deepEqual(errors,[]);
 return descriptor.styles.map(s=>{
 const res=compileStyle({source:s.content,id:scope,filename,scoped:s.scoped});assert.deepEqual(res.errors,[]);return res.code;
 }).join('\n');
};
const css=[compile(path.join(cwd,'src/App.vue'),'data-v-appcheck'),compile('src/components/GamepadVisualizer.vue','data-v-padcheck')];
const shapes=[['pad-shoulder','path'],['pad-trigger','path'],['pad-btn','circle'],['dpad','path'],['dpad','rect'],['stick-dot','circle']];
const html='<div class="app-stage" data-v-appcheck data-ui-visible="true" data-ui-foreground="false"><svg xmlns="http://www.w3.org/2000/svg">'+shapes.flatMap(([cls,tag])=>['',' live'].map(live=>'<g class="'+cls+' mapped'+live+'" data-v-padcheck><'+tag+' class="sample" data-v-padcheck /></g>')).join('')+'</svg></div>';
run(async b=>{
 const evidence=[];
 for(const sheet of [css,css.slice().reverse()]){
 const page=await b.newPage();await page.route('**/*',r=>r.abort());
 await page.setContent('<style>'+sheet.join('\n')+'</style>'+html);
 const rows=await page.evaluate(async()=>{
 const stage=document.querySelector('.app-stage'),nodes=[...document.querySelectorAll('.sample')],out=[];
 const sleep=t=>new Promise(r=>setTimeout(r,t));
 for(const visible of [true,false,true,false]){
  stage.dataset.uiVisible=String(visible);
  await sleep(80);
  const anim=nodes.map(x=>x.getAnimations().find(a=>a.animationName?.includes('gpBlink')));
  if(anim.some(a=>!a))throw Error('expected gpBlink on each mapped shape');
  const begin=anim.map(a=>a.currentTime);
  await sleep(300);
  out.push({visible,state:nodes.map(x=>getComputedStyle(x).animationPlayState),delta:anim.map((a,i)=>a.currentTime-begin[i]),duration:anim.map(a=>a.effect.getTiming().duration)});
 }
 return out;
 });
 evidence.push(rows);await page.close();
 }

 for(const rows of evidence)for(const r of rows){
 assert.equal(r.state.length,12);
 assert(r.state.every(v=>v===(r.visible?'running':'paused')));
 assert(r.duration.every(d=>d===850));assert(r.delta.every(d=>r.visible?d>50:Math.abs(d)<1));
 }
 console.log('PASS: mapped gamepad highlights pause and resume in both CSS orders');
}).catch(e=>{console.error(e);process.exitCode=1});
