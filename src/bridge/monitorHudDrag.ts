// Strict display placement contract; no input hooks, clocks or device access.
export interface HudDragPlacement {dragLocked:boolean;dragRevision:number;dragX?:number;dragY?:number;}
export function sameHudDragCoordinates(a:HudDragPlacement,b:HudDragPlacement):boolean {
 return a.dragLocked===b.dragLocked&&a.dragX===b.dragX&&a.dragY===b.dragY;
}
export function matchesHudDragPlacement(value:Partial<HudDragPlacement>, prior:Partial<HudDragPlacement>):boolean {
 return (value.dragRevision??0)===(prior.dragRevision??0)&&(value.dragLocked===true)===(prior.dragLocked===true)&&
   value.dragX===prior.dragX&&value.dragY===prior.dragY;
}
export function admitHudDragPlacement(raw:unknown):HudDragPlacement|null {
 if(!raw||typeof raw!=='object')return null;const p=raw as Record<string,unknown>;
 if(typeof p.dragLocked!=='boolean'||typeof p.dragRevision!=='number'||!Number.isSafeInteger(p.dragRevision)||p.dragRevision<0)return null;
 const has=p.dragX!==undefined||p.dragY!==undefined;
 if(has&&!(typeof p.dragX==='number'&&Number.isFinite(p.dragX)&&p.dragX>=0&&p.dragX<=1&&typeof p.dragY==='number'&&Number.isFinite(p.dragY)&&p.dragY>=0&&p.dragY<=1))return null;
 return {dragLocked:p.dragLocked,dragRevision:p.dragRevision,...(has?{dragX:p.dragX as number,dragY:p.dragY as number}:{})};
}

// The controller float has its own coordinates, but uses the active HUD's lock.
export interface GamepadStatusPosition {x:number;y:number;revision:number;}
export function admitGamepadStatusPosition(raw:unknown):GamepadStatusPosition|undefined {
 if(!raw||typeof raw!=='object')return;const p=raw as Record<string,unknown>;
 if(typeof p.x==='number'&&p.x>=0&&p.x<=1&&typeof p.y==='number'&&p.y>=0&&p.y<=1&&
    typeof p.revision==='number'&&Number.isSafeInteger(p.revision)&&p.revision>0)return {x:p.x,y:p.y,revision:p.revision};
}
