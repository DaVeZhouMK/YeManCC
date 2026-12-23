import type { YLosslessOptions } from '@/bridge/quickapp';
import { normalizeLsPath } from '@/bridge/losslessProfiles';

export const yDefaults: YLosslessOptions = {frame:'LSFG4', multiplier:2, flow:75, scaling:'SGSR', hdr:'auto', captureApi:'WGC'};
const key = (path:string) => 'ymcc.y.lossless.v1:' + normalizeLsPath(path);

function parseYSettings(raw:string|null): YLosslessOptions | undefined {
  try {
    const value = JSON.parse(raw ?? 'null');
    if (value && ['LSFG3','LSFG4','NONE'].includes(value.frame) && [2,3,4].includes(value.multiplier) &&
        Number.isInteger(value.flow) && value.flow>=25 && value.flow<=100 && !(value.flow%5) &&
        ['OFF','LS1','SGSR'].includes(value.scaling) && ['auto','on','off'].includes(value.hdr) &&
        (value.captureApi===undefined || value.captureApi==='WGC' || value.captureApi==='DXGI') &&
        !(value.frame==='NONE' && value.scaling==='OFF')) {
      const {frame,multiplier,flow,scaling,hdr,captureApi='WGC'}=value;
      return {frame,multiplier,flow,scaling,hdr,captureApi};
    }
  } catch { /* Keep the original quick launch behavior if no valid override was saved. */ }
}
// A stale game override must not mask a valid common preset. Reads never rewrite storage.
export function ySettings(path:string): YLosslessOptions | undefined {
  return captureYSettings(path).value;
}

// Y and Decky can edit the same game without changing the foreground target.
// Pin the actual source, not just the values: an explicit preset can equal
// the inherited one, and a global edit must not retire an independent game.
export function captureYSettings(path:string) {
  try {
    const id=key(path), common=key('');
    const raw=localStorage.getItem(id), own=parseYSettings(raw);
    const inherited=id!==common && !own;
    const fallback=inherited ? localStorage.getItem(common) : null;
    return {
      value: own ?? parseYSettings(fallback),
      current: (target=path) => {
        try { return key(target)===id && localStorage.getItem(id)===raw && (!inherited || localStorage.getItem(common)===fallback); }
        catch { return false; }
      },
    };
  } catch {
    // Preserve the read-only global fallback, but an unreadable game key
    // cannot authorize a replacement or removal.
    let value: YLosslessOptions | undefined;
    try { if (path) value=parseYSettings(localStorage.getItem(key(''))); } catch { /* unavailable */ }
    return {value,current:()=>false};
  }
}
export function saveYSettings(path:string, value:YLosslessOptions | null) {
  if(value) localStorage.setItem(key(path),JSON.stringify(value));
  else localStorage.removeItem(key(path));
}

// Only the matched EXE block, never the first/default profile or the new-game draft.
export function gameFrameSetting(block?:string):string {
  if(!block)return '';
  const frame=block.match(/<FrameGeneration>\s*(LSFG3|LSFG4|NONE)\s*<\/FrameGeneration>/)?.[1];
  if(!frame)return '';
  if(frame==='NONE')return '帧生成已关闭';
  const mode=block.match(/<LSFG3Mode1>\s*(FIXED|ADAPTIVE)\s*<\/LSFG3Mode1>/)?.[1];
  const multiplier=block.match(/<LSFG3Multiplier>\s*([1-9]\d?)\s*<\/LSFG3Multiplier>/)?.[1];
  const detail=mode==='ADAPTIVE'?'自适应':mode==='FIXED'&&multiplier?multiplier+'×':'';
  return (frame==='LSFG4'?'LSFG 4.0':'LSFG 3.1')+(detail?' · '+detail:'');
}

export const yLosslessRows = [
  {key:'frame', name:'帧生成', choices:[['NONE','关'],['LSFG3','LSFG 3.1'],['LSFG4','LSFG 4.0']]},
  {key:'multiplier', name:'插帧倍数', choices:[[2,'2×'],[3,'3×'],[4,'4×']]},
  {key:'scaling', name:'缩放类型', choices:[['OFF','关'],['LS1','LS1'],['SGSR','SGSR']]},
  {key:'hdr', name:'HDR 支持', choices:[['auto','自动'],['on','开'],['off','关']]},
  {key:'captureApi', name:'捕获类型', choices:[['WGC','WGC'],['DXGI','DXGI']]},
] as const;
