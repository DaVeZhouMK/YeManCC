// Ordered VM inputs reviewed against the reconcile producer. Source spans are
// rebuilt from the owned app copy, including the two isolated fault variants.
export function currentVm(source, legacy, add, need) {
  const span=(name,first,last,{skip=first.length,tail=0}={})=>{
    const start=source.indexOf(first), end=source.indexOf(last,start+skip);
    need(start>=0 && end>start,'VM_SOURCE_SPAN_MISSING:'+name);
    return add(name,start,end+tail);
  };
  const line=name=>{
    const code=source.split(/\r?\n/).find(row=>row.startsWith('function '+name+'('));
    need(code,'VM_HELPER_MISSING:'+name);
    return add(name,source.indexOf(code),source.indexOf(code)+code.length);
  };
  const literal=(name,code)=>({name,sha256:null,code});
  const [snapshot,normalized,escape,initials,markup,artwork]=legacy;
  const event="window.chrome.webview.addEventListener('message', event => {";
  const repeat=(count,rows)=>Array.from({length:count},()=>rows).flat();
  return [normalized,
    span('media-display','function selectMediaDownloadDisplay(','let mediaManualBusy='),
    span('media-revision','function preserveNewerEditorMedia(','\nfunction ',{skip:15}),snapshot,
    ...repeat(7,[normalized,span('manual-identity','function manualIdentifyEventMatches(','async function searchGame('),span('identity-event',event,'\n});',{tail:5})]),
    normalized,escape,initials,markup,artwork,
    span('artwork-draft','function artworkDraftFromGame(','\nfunction ',{skip:1}),
    span('merge','function defaultSelectedDirectories(','const WAITING_KEEP_STATUSES'),
    line('formalSteamAppId'),line('confirmedMediaAppId'),line('pageSelectable'),
    span('pageSelectionKeys','function pageSelectionKeys(','\nfunction defaultPageKeys('),line('isPageSelected'),
    literal('path-counter','var pathWork=0;var actualPath=normalizedUiPath;normalizedUiPath=(value)=>{++pathWork;return actualPath(value);};'),
    literal('merge-counter','var actualMerged=mergedGames;var selectionMergeReads=0;mergedGames=()=>{++selectionMergeReads;return actualMerged();};'),
    ...repeat(7,[normalized,span('refresh-control','function renderArtworkRefreshControl(','\nfunction '),
      span('progress-text','function scrapeProgressText(','\nfunction '),
      span('refresh-start','async function startNonBlockingRefresh(','\nasync function openLibraryView('),
      span('refresh-context','function captureSteamActionContext(','\nfunction closeSteamCommit('),span('refresh-event',event,'\n});',{tail:4})]),
    ...repeat(3,[normalized,span('run-busy','async function runBusy(','\nasync function startNonBlockingRefresh('),
      span('reconcile-context','function captureSteamActionContext(','\nfunction admitWorkspaceActionReply('),
      span('reconcile','function scheduleSilentRefresh(','\nfunction resumeSilentRefresh(')])];
}
