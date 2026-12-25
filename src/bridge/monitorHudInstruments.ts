import { HUD_METRICS, HUD_PERCENT_GRAPHS, hudBaseLayout, hudValue, type HudLanguage, type HudMetricToggles, type HudMetricId, type HudData, type HudLayout } from './monitorHudModel';

// Presentation only: keep saved IDs, selection, precision and native leases intact.
export type InstrumentLanguage = Exclude<HudLanguage, 'follow'>;
export function instrumentSkin(layout: HudLayout) {
  switch (layout) {
    case 'evaWide': case 'evaTall': return 'red';
    case 'cyberWide': case 'cyberTall': return 'gold';
    default: return 'blue';
  }
}
const zh = {
  fps:'帧率', generated:'LS FPS', fps1:'1% 低帧', fpsLimit:'帧率上限', frametime:'帧时间', frametimeGraph:'帧时间曲线',
  cpu:'处理器', gpu:'显卡', cpuCores:'核心负载', tdpLimit:'TDP', cpuUsage:'占用', gpuUsage:'占用',
  cpuTemp:'温度', gpuTemp:'温度', cpuPower:'功耗', gpuPower:'功耗', cpuClock:'频率', gpuClock:'频率',
  cpuVoltage:'电压', gpuVoltage:'电压', fanSpeed:'风扇', ramUsage:'内存', vramUsage:'显存',
  ramUsed:'内存已用', ramTotal:'内存总量', ramAvailable:'内存可用', vramUsed:'显存已用', vramTotal:'显存总量', vramAvailable:'显存可用',
  netDown:'下载', netUp:'上传', diskRead:'读取', diskWrite:'写入', batteryPercent:'电池', batteryPower:'功率',
  charge:'充电', drain:'放电', plugged:'外接电源', batteryTime:'剩余', clock:'时间', unknown:'未知', empty:'所有数据项已关闭',
  unlimited:'不限', hot:'温度超过 90°C'
};
export type InstrumentCopy = typeof zh;
export const instrumentCopy: Record<InstrumentLanguage, InstrumentCopy> = {
  'zh-CN':zh,
  en:{
    fps:'FPS', generated:'LS FPS', fps1:'1% LOW', fpsLimit:'FPS CAP', frametime:'Frame time', frametimeGraph:'Frame time graph',
    cpu:'CPU', gpu:'GPU', cpuCores:'Core load', tdpLimit:'TDP', cpuUsage:'Load', gpuUsage:'Load',
    cpuTemp:'Temp', gpuTemp:'Temp', cpuPower:'Power', gpuPower:'Power', cpuClock:'Clock', gpuClock:'Clock',
    cpuVoltage:'Voltage', gpuVoltage:'Voltage', fanSpeed:'Fan', ramUsage:'RAM', vramUsage:'VRAM',
    ramUsed:'RAM used', ramTotal:'RAM total', ramAvailable:'RAM free', vramUsed:'VRAM used', vramTotal:'VRAM total', vramAvailable:'VRAM free',
    netDown:'Down', netUp:'Up', diskRead:'Read', diskWrite:'Write', batteryPercent:'Battery', batteryPower:'Power',
    charge:'Charge', drain:'Drain', plugged:'AC power', batteryTime:'Left', clock:'Time', unknown:'Unknown', empty:'No metrics selected',
    unlimited:'Off', hot:'Temperature above 90°C'
  },
  ja:{
    fps:'毎秒描画', generated:'補間描画', fps1:'下位1%', fpsLimit:'描画上限', frametime:'描画時間', frametimeGraph:'描画時間推移',
    cpu:'中央処理', gpu:'画像処理', cpuCores:'各核負荷', tdpLimit:'電力枠', cpuUsage:'使用率', gpuUsage:'使用率',
    cpuTemp:'温度', gpuTemp:'温度', cpuPower:'消費電力', gpuPower:'消費電力', cpuClock:'周波数', gpuClock:'周波数',
    cpuVoltage:'電圧', gpuVoltage:'電圧', fanSpeed:'送風機', ramUsage:'主記憶', vramUsage:'画像記憶',
    ramUsed:'主記憶使用量', ramTotal:'主記憶容量', ramAvailable:'主記憶残量', vramUsed:'画像記憶使用量', vramTotal:'画像記憶容量', vramAvailable:'画像記憶残量',
    netDown:'受信', netUp:'送信', diskRead:'読出', diskWrite:'書込', batteryPercent:'電池', batteryPower:'電力',
    charge:'充電', drain:'放電', plugged:'外部電源', batteryTime:'残時間', clock:'時刻', unknown:'不明', empty:'表示項目無',
    unlimited:'無制限', hot:'温度九十度超過'
  },
};
const units = Object.fromEntries(HUD_METRICS.map(m => [m.id,m.unit])) as Record<HudMetricId,string>;
const kanjiUnits: Record<string,string> = {'°C':'度', W:'瓦', V:'伏', GHz:'十億回毎秒', GB:'十億字節', 'MB/s':'百万字節毎秒', ms:'千分秒'};
export function instrumentReading(data: HudData, id: HudMetricId, lang: InstrumentLanguage) {
  const formatted=hudValue(data,id), value=data.values[id];
  if(formatted==='—') return {text:formatted,unit:''};
  if(id==='fpsLimit' && value===0) return {text:instrumentCopy[lang].unlimited,unit:''};
  if(id==='batteryTime' && typeof value==='number'){
    const minutes=Math.round(value);
    return {text:(data.batteryTimeEstimated?'≈':'')+String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0'),unit:''};
  }
  if(lang==='ja' && id==='frametime' && typeof value==='number') return {text:(value/1000).toFixed(4),unit:'秒'};
  const unit=units[id]==='FPS'?'':units[id];
  return {text:formatted,unit:lang==='ja'?kanjiUnits[unit]??unit:unit};
}
export const instrumentPaths = {
  pulse:'M1 13h5l3-9 5 16 3-10 2 3h4',
  cpu:'M7 4h10q3 0 3 3v10q0 3-3 3H7q-3 0-3-3V7q0-3 3-3ZM8 8h8v8H8ZM8 1v3m4-3v3m4-3v3M8 20v3m4-3v3m4-3v3M1 8h3m-3 4h3m-3 4h3m16-8h3m-3 4h3m-3 4h3',
  gpu:'M1 4h2v16M3 6h17q2 0 2 2v8q0 2-2 2H3M7 18v2h8v-2M6.5 12a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0-6.4 0M16 10h3m-3 4h3',
  time:'M9 2h6M12 2v3m6 2 2-2m0 9a8 8 0 1 1-16 0a8 8 0 1 1 16 0Zm-8-5v5l3-1',
  clock:'M21.5 12a9.5 9.5 0 1 1-19 0a9.5 9.5 0 1 1 19 0ZM12 6v6l4 2',
};
export const batteryPlug = {
  color:'#e2e6e8',
  body:'M-9-5Q-10-5-10-4V-3Q-10-2-8-2V0Q-8 7-2 8V13A2 2 0 0 0 2 13V8Q8 7 8 0V-2Q10-2 10-3V-4Q10-5 9-5Z',
  pins:'M-4-5V-13M4-5V-13',
};

// Rows are a projection of the visible switches, not a second data preset.
// In particular a graph can occupy a slot without opting in to its number.
const meters = new Map<HudMetricId,HudMetricId>(HUD_PERCENT_GRAPHS.map(g => [g.value, g.id]));
type InstrumentCell = {
  id: HudMetricId;
  number: boolean;
  meter?: HudMetricId;
};
type InstrumentRow = { kind:string; cells:InstrumentCell[] };
type InstrumentSection = {
  key:'frame'|'cpu'|'gpu'|'memory'|'io'|'battery';
  group:string;
  rows:InstrumentRow[];
};
export function instrumentSections(layout: HudLayout, fields: HudMetricToggles, curve: boolean, acFooter: boolean) {
  const tall = hudBaseLayout(layout)==='verticalLedger';
  const stacked = !tall && instrumentSkin(layout)!=='blue';
  const result:InstrumentSection[] = [];
  function cell(id:HudMetricId): InstrumentCell {
    const bar = meters.get(id);
    return {id, number:fields[id] && !(id==='batteryTime' && acFooter), meter:bar && fields[bar] ? bar : undefined};
  }
  function row(kind:string, ...ids:HudMetricId[]):InstrumentRow {
    return {kind,cells:ids.map(cell).filter(c=>c.number || c.meter)};
  }
  function pairs(...ids:HudMetricId[]):InstrumentRow[] {
    const {cells}=row('extra',...ids);
    const rows:InstrumentRow[]=[];
    for(let i=0;i<cells.length;i+=2) rows.push({kind:'extra',cells:cells.slice(i,i+2)});
    return rows;
  }
  function add(key:InstrumentSection['key'], group:string, ...rows:InstrumentRow[]) {
    const active=rows.filter(r=>r.cells.length || (r.kind==='trend' && curve) || (r.kind==='bottom' && acFooter));
    if(active.length)result.push({key,group,rows:active});
  }
  add('frame','帧率',row('hero','fps'),row('trend','frametime'),row('stats','fps1','fpsLimit'));
  for (const key of ['cpu','gpu'] as const) {
    const usage=cell(`${key}Usage`), temp=cell(`${key}Temp`), power=cell(`${key}Power`);
    const top:InstrumentRow={kind:'head',cells:[]};
    const gauge:InstrumentRow={kind:'gauge',cells:[]};
    const details:InstrumentRow={kind:'details',cells:[]};
    if(usage.meter && (stacked || tall)){
      gauge.cells.push({...usage,number:false});
      usage.meter=undefined;
    }
    if(usage.number || usage.meter)top.cells.push(usage);
    if(temp.number)(tall?details:top).cells.push(temp);
    if(power.number)(tall?details:stacked?gauge:top).cells.push(power);
    const extra=key==='cpu'?pairs('tdpLimit','cpuClock','cpuVoltage','fanSpeed'):pairs('gpuClock','gpuVoltage');
    if(key==='cpu' && fields.cpuCores)extra.push(row('cores','cpuCores'));
    if(top.cells.length || gauge.cells.length || details.cells.length || extra.length){
      // A heading remains even if this device has only a chart or extra fields.
      result.push({key,group:key.toUpperCase(),rows:[top,...[gauge,details].filter(r=>r.cells.length),...extra]});
    }
  }
  add('memory','内存',row('memory','ramUsage','vramUsage'),
    ...pairs('ramUsed','ramTotal','ramAvailable','vramUsed','vramTotal','vramAvailable'));
  add('io','读写',...pairs('netDown','netUp','diskRead','diskWrite'));
  add('battery','电池',stacked?row('charge','batteryPercent'):row('charge','batteryPercent','batteryPower'),
    stacked?row('bottom','batteryTime','batteryPower','clock'):row('bottom','batteryTime','clock'));
  return result;
}
