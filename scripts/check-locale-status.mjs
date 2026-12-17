import {buildSync} from 'esbuild'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const {outputFiles}=buildSync({stdin:{contents:`
export * from './src/locale/render'
export {controllerFeatureStatuses} from './src/bridge/controllerFeatureStatus'
export {continuousPerformanceDataNotice} from './src/bridge/performanceControls'
`,resolveDir:process.cwd()},bundle:true,platform:'node',write:false,format:'cjs',alias:{'@':process.cwd()+'/src'}})
const fixture={exports:{}}
new Function('module','exports','require',outputFiles[0].text)(fixture,fixture.exports,()=>{throw Error('unexpected runtime dependency')})
const {prefs,uiText,controllerFeatureStatuses,continuousPerformanceDataNotice}=fixture.exports
let count=0
function verify(input,...tokens){
 prefs.lang='en'
 const out=uiText(input)
 assert.ok(out && !/[一-龥]/.test(out),input+' => '+out)
 for(const token of tokens)assert.ok(out.includes(token),out+' missing '+token)
 prefs.lang='zh-CN'
 assert.equal(uiText(input),input)
 count++
}
for(const watts of [2,15,35,150]){
 verify('最大 '+watts+' W',watts+' W')
 for(const runtime of [null,{mode:'ac',watts:watts+1}])
 for(const actualSide of ['ac','dc'])for(const tdpValid of [true,false])
 verify(continuousPerformanceDataNotice({configured:true,bank:{tdp:watts,tdpValid,cpuValid:false, mode:'auto'},side:'ac',actualSide},runtime),watts+' W',!tdpValid?'Invalid':actualSide==='dc'?'DC':runtime?(watts+1)+' W':'unconfirmed')
}
for(const [level,n] of [['小幅',20],['中幅',30],['大幅',40],['激进',50]])verify(level+' · 允许下探 '+n+'%',n+'%')
for(const familyId of ['gpd','msi-claw'])for(const persona of ['disabled','elite','steamdeck'])
for(const officialFrontend of [{},{applied:true},{failed:true},{pending:true}])
for(const observedKeys of [[],['R4']]){
 const keys=['R4','L4','qs'].map((keyId,i)=>({keyId,label:keyId,backIndex:i<2?i:null}))
 const usage={supported:true,familyId,keys,officialFrontend,runtime:{keyboardActive:true,msiWmiState:3,nativeRearAutomaticMapping:'held'}}
 for(const row of controllerFeatureStatuses({usage,observedKeys,virtualEnabled:persona!=='disabled',persona,gyroEnabled:true,gyroSupported:true})){
 verify(row.value);verify(row.hint);verify(row.detail,...(row.id==='back'?['R4','L4']:[]))
 }
}
const sleep=readFileSync('src/views/SleepGuardView.vue','utf8')
const modes=[...sleep.matchAll(/(?:status = |\? |: )'(系统(?:报告支持|未报告支持|未确认 S0)[^']+。)'/g)].map(m=>m[1])
assert.ok(modes.length>=7)
for(const supply of ['插电（AC）和电池（DC）','插电（AC）','电池（DC）']){
 for(const mode of modes)verify(supply+'配置为「睡眠」，由 Windows 决定。'+mode+'这不是本次已入睡的证明。','Windows','does not confirm')
 verify(supply+'配置为「休眠」。完整 S4 休眠可用；这不是本次已进入 S4 的证明。','S4')
 verify(supply+'配置为「关闭屏幕」。这不是睡眠或休眠设置；实际表现以系统为准。')
 verify(supply+'配置为「不操作」。此项不配置按键发起睡眠或休眠。')
}
for(const s of ['S0 现代待机','S3 传统睡眠','完整 S4 休眠可用','物理内存','预计占用 11.8 GB','帧率锁定需要，推荐开启','开机为软件启用节能标识，推荐开启','开机执行一次内存清理，推荐开启','后台运行 Steam 网络加速，可能影响其他网络加速软件'])verify(s)
for(const state of ['开启','关闭'])verify('当前设置：'+state+'；通常建议开启，AMD Ryzen AI Max 385 / Max+ 388、395 建议关闭','385','388','395',state==='开启'?'on':'off')
for(const name of ['问题和反馈QQ群','PC掌机大乱斗一群','PC掌机大乱斗二群','PC掌机大乱斗三群']) verify(name,'QQ')
for(const s of ['游戏开启显示','游戏对焦显示','等待后台检查更新','不支持（未检测到内置电池）','电池健康','尚未检测','开始检测','检测中…','已安装：','配套目标：','上次请求：','尚无本次应用回执']) verify(s)
verify('CCD · 全部','All')
verify('CCD · 2（已保存）','2','Saved')
verify('CCD全部 待确认','All','Pending')
verify('当前设置：80%（已接受）','80%','accepted')
verify('USB/IP 产品版本与 UDE 驱动文件均匹配 HIDM 配套；这不代表内核已加载该文件或虚拟手柄已经可用。','UDE','HIDM','does not confirm')
for(const [,title,description] of readFileSync('src/bridge/usbipUpgradeStatus.ts','utf8').matchAll(/title: '([^']+)', description: '([^']+)'/g)){
 verify(title,'USB/IP')
 verify(description)
}
console.log('Bilingual checks:',count)
