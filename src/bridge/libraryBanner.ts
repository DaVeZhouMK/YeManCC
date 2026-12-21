import { sharedGameMedia } from './sharedGameMedia';
import { invoke as readMenuArt } from './ipc';
import { captureSharedPowerPublicationPermit } from './powerLifecycleState';

export async function libraryBanner(path:string, current:()=>boolean,
  power:NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>) {
  const art=await readMenuArt<{bannerSlot:string;image:string}|null>('customSteamLibrary.gameLogo',
    {executable:path,bannerSlot:'banner',...power.wire},{timeoutMs:10000}).catch(()=>null);
  for(const slot of ['wide','static','tall']){
    if(!current())return;
    try{
      let url:string|undefined;
      if(slot==='static'){
        const item=await sharedGameMedia.lookup({executable:path,currentGameWallpaper:true,localWallpaperDelivery:true});
        url=item?.staticReady?item.staticLocalUrl:undefined;
        if(!url&&item?.ready&&item.asset?.kind==='image')url=item.localUrl;
      }else if(art && (slot==='wide' ? ['long','hero'].includes(art.bannerSlot) : art.bannerSlot==='tall'))url=art.image;
      if(!url||!current())continue;
      const image=new Image();
      image.src=url;
      await image.decode();
      if(current())return url;
    }catch{ /* Missing or unreadable artwork: try the next library slot. */ }
  }
}
