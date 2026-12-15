import {readGameInputEditor,saveGameInputEditor,type GameInputEditor} from './gameInputEditor';
import type {SettingsCasResult} from './settingsRepository';
import {equalSettingsDocuments} from './settingsBaseline';
import {confirmSharedPowerPublication} from './powerLifecycleState';
interface SavePort {read:()=>Promise<GameInputEditor>;save:typeof saveGameInputEditor;confirmPower?:typeof confirmSharedPowerPublication}
const sameOwner=(a:GameInputEditor,b:GameInputEditor)=>a.ownerEpoch===b.ownerEpoch&&a.target.exe===b.target.exe&&a.target.pid===b.target.pid&&a.target.processCreated===b.target.processCreated&&a.target.generation===b.target.generation&&!!a.profile===!!b.profile;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
function retainsPatchBase(patch: unknown, before: unknown, now: unknown): boolean {
 if (before === now) return true;
 if (record(patch) && record(before) && record(now))
  return Object.keys(patch).every(key => retainsPatchBase(patch[key], before[key], now[key]));
 return equalSettingsDocuments(before, now);
}
/** A native revision advance must not leave the gyro page permanently saving
 * against its original revision. Rebase an explicit edit once, within the
 * identical global owner. Unknown writes, protected starts and per-game edits
 * retain their normal rejection; no retry crosses a game/profile boundary.
 */
export async function saveGyroEditorPatch(editor:GameInputEditor,patch:Record<string,any>,isCurrent:()=>boolean,port:SavePort={read:readGameInputEditor,save:saveGameInputEditor},permit?:Parameters<SavePort['save']>[3]):Promise<{editor:GameInputEditor;result:SettingsCasResult}>{
 const currentScope=()=>isCurrent()&&(!permit||permit.current());
 const confirmPower = async () => {
  if (!currentScope()) throw new Error('当前编辑对象已变化，请重新调整');
  if (permit && !await (port.confirmPower ?? confirmSharedPowerPublication)({ wire: permit.wire, current: currentScope }))
   throw new Error('电源状态已变化，保存回执未确认');
  if (!currentScope()) throw new Error('当前编辑对象已变化，请重新调整');
 };
 if(!currentScope())throw new Error('当前编辑对象已变化，请重新调整');
 let current=editor;
 let result=await port.save(current,patch,currentScope,permit);
 await confirmPower();
 if(result.ok===false&&result.reason==='revision-conflict'&&!editor.profile&&currentScope()){
  const next=await port.read();
  if(!sameOwner(editor,next)||!currentScope())throw new Error('当前编辑对象已变化，请重新调整');
  if (!retainsPatchBase(patch, editor.input, next.input)) throw new Error('陀螺仪配置已被其他操作更改，请重新进入页面后调整');
  await confirmPower();
  current=next;result=await port.save(current,patch,currentScope,permit);
  await confirmPower();
 }
 if (result.ok === false && result.reason === 'revision-conflict' && !retainsPatchBase(patch, editor.input, result.value))
  throw new Error('陀螺仪配置已被其他操作更改，请重新进入页面后调整');
 // Keep a confirmed conflict snapshot for the next explicit attempt as well.
 // A refused/unknown write never supplies permission to advance the editor.
 if(result.ok||result.ok===false&&result.reason==='revision-conflict')current={...current,input:result.value};
 return {editor:current,result};
}
