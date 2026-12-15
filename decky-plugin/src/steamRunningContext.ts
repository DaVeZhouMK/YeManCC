// Ephemeral observation of the official @decky/ui Router getters; no AppID->PID claim.
// Source reference is pinned in Archives (decky-frontend-lib 4b68ef7287d8).
export interface SteamRunningObservation {
  availability: 'observed' | 'none' | 'unavailable' | 'ambiguous';
  appId?: string;
  gameId?: string;
  runningCount?: number;
}
function decimalId(value: unknown, maximum: bigint): string | undefined {
  if(typeof value==='number' && (!Number.isSafeInteger(value)||value<=0))return;
  if(typeof value!=='string'&&typeof value!=='number')return;
  const text=String(value);
  if(text.length>20||!/^\d+$/.test(text))return;
  const number=BigInt(text);if(number<=0n||number>maximum)return;
  return number.toString();
}
export function validSteamObservation(value:unknown):value is SteamRunningObservation {
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const observation=value as SteamRunningObservation;
  if(!['observed','none','unavailable','ambiguous'].includes(observation.availability))return false;
  if(Object.keys(value).some(key=>!['availability','appId','gameId','runningCount'].includes(key)))return false;
  if(observation.appId!==undefined && (typeof observation.appId!=='string'||decimalId(observation.appId,4294967295n)!==observation.appId))return false;
  if(observation.gameId!==undefined && (typeof observation.gameId!=='string'||decimalId(observation.gameId,18446744073709551615n)!==observation.gameId))return false;
  if(observation.runningCount!==undefined && (!Number.isSafeInteger(observation.runningCount)||observation.runningCount<0||observation.runningCount>256))return false;
  if(observation.availability==='none')return observation.appId===undefined&&observation.gameId===undefined&&observation.runningCount===0;
  if(observation.availability==='unavailable')return observation.appId===undefined&&observation.gameId===undefined&&observation.runningCount===undefined;
  return !!observation.appId;
}
export function observeSteamRunning(router:unknown):SteamRunningObservation {
  try {
    if(!router||typeof router!=='object'||!('MainRunningApp' in router))return {availability:'unavailable'};
    type Card={appid?:unknown;gameid?:unknown};
    const source=router as {MainRunningApp?:Card;RunningApps?:Card[]};
    const app=source.MainRunningApp;
    const apps=source.RunningApps;
    const length=Array.isArray(apps)?apps.length:undefined;
    const count=length!==undefined&&length<=256?length:undefined;
    if(!app)return count===0?{availability:'none',runningCount:0}:{availability:'unavailable'};
    const appId=decimalId(app.appid,4294967295n);if(!appId)return {availability:'unavailable'};
    const gameId=decimalId(app.gameid,18446744073709551615n);
    // During a handoff the two Router getters can describe different games.
    // Only compare exact IDs; the list is never a replacement target.
    let ambiguous=length!==undefined&&length!==1;
    const sole=count===1?apps?.[0]:undefined;
    if(sole&&sole!==app){
      const listedApp=decimalId(sole.appid,4294967295n);
      ambiguous=listedApp!==undefined&&listedApp!==appId;
      if(!ambiguous&&gameId){
        const listedGame=decimalId(sole.gameid,18446744073709551615n);
        ambiguous=listedGame!==undefined&&listedGame!==gameId;
      }
    }
    return {availability:ambiguous?'ambiguous':'observed',appId,...(gameId?{gameId}:{}),...(count!==undefined?{runningCount:count}:{})};
  }catch{return {availability:'unavailable'};}
}
