export interface GameMediaPlayback {start:number;end:number;fit?:'cover'|'contain';startMode?:'random'|'from-start';}
export const DEFAULT_GAME_MEDIA_PLAYBACK:Readonly<GameMediaPlayback>={start:8,end:38,fit:'cover'};
export function effectiveGameMediaRange(duration:number,playback:GameMediaPlayback){
  if(!Number.isFinite(duration)||duration<=0)return {start:0,end:0};
  const requested=Math.max(0,Number(playback.start)||0),end=Number(playback.end);
  const length=end>requested?end-requested:0;
  // Do not let the default intro trim discard half or more of a short clip.
  const shortDefault=requested===DEFAULT_GAME_MEDIA_PLAYBACK.start&&end===DEFAULT_GAME_MEDIA_PLAYBACK.end&&duration<=requested*2;
  const start=playback.startMode!=='from-start'&&!shortDefault&&requested<duration-1?requested:0;return {start,end:length?Math.min(duration,start+length):duration};
}
export function applyGameMediaRange(video:HTMLVideoElement,playback:GameMediaPlayback){
  if(video.readyState<1)return;
  const range=effectiveGameMediaRange(video.duration,playback),position=video.currentTime;
  if((position<range.start||range.end>range.start&&position>=range.end)&&!video.seeking)video.currentTime=range.start;
}

// Steam samples the whole playable clip. Intro skip remains the loop boundary;
// editor segment length is not a Steam playback cap. Keep the initial seek
// separate so a loop returns to the intro boundary rather than rerolling.
export function randomGameMediaRange(duration:number,playback:GameMediaPlayback,random:()=>number=Math.random){
  const range=effectiveGameMediaRange(duration,playback);
  const base={start:range.start,end:range.end>range.start?duration:0};
  if(playback.startMode==='from-start'||base.end<=base.start)return {...base,initialStart:base.start};
  const last=Math.max(base.start,duration-Math.min(1,duration-base.start));
  const sampled=random(),unit=Number.isFinite(sampled)?Math.max(0,Math.min(1,sampled)):0;
  return {...base,initialStart:base.start+(last-base.start)*unit};
}
