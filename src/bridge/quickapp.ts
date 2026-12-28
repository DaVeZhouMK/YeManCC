// quickapp.ts — 快捷应用桥层（Lossless Scaling 一键启动）
//
// 设计要点：
//  - 复用原配置业务，原生入口仅负责精确实例复用与不激活启动。
//  - 游戏识别统一走 `bridge/gamedetect`（原 quickapp 内的逻辑已迁出，RTSS 等共用）。
//  - 启动 LS：复用运行实例；自动模式比较安装版本，不复制安装文件。

import { app, fs, shell, paths, steamInformation, proc, optiClient, losslessRuntime, type LosslessRuntimeReceipt, type LosslessActivation } from './api';
import { syncOptiClientGame, flushOptiClientGames } from './optiscalerClientSync';
import { parseLsProfiles, matchLsProfile, normalizeLsPath, lsExeKey, type LsProfile } from './losslessProfiles';
import {readLosslessRuntime, invalidateLosslessRuntime, losslessRuntimeRevision, subscribeLosslessRuntime} from './losslessRuntimeState';
import {captureSharedPowerPublicationPermit, getSharedPowerLifecycle, onSharedPowerLifecycle, sharedPowerOperationKey, sharedPowerWriteScope, type SharedPowerWriteScope} from './powerLifecycleState';
import { captureTaskBatchPower, executePowerScoped, type TaskPower } from './yeman';

export type LosslessPermit = NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>;
// Only the Y menu supplies settings. Other launchers retain their existing defaults.
export interface YLosslessOptions {
  frame: 'NONE'|'LSFG3'|'LSFG4';
  multiplier: 2|3|4;
  flow: number;
  scaling: 'OFF'|'LS1'|'SGSR';
  hdr: 'auto'|'on'|'off';
  // Older saved templates without this field default to WGC on creation.
  captureApi?: 'WGC'|'DXGI';
}
type LosslessCheckpoint = (() => void) & { yOptions?: YLosslessOptions; signal?: AbortSignal; permit?: LosslessPermit };

function bindLosslessCheckpoint(original: LosslessCheckpoint): LosslessCheckpoint & { permit: LosslessPermit } {
  const permit = original.permit ?? captureSharedPowerPublicationPermit();
  if (!permit?.current()) throw new Error('系统电源状态尚未就绪，请在恢复后重试小黄鸭操作');
  return Object.assign(() => {
    original();
    if (!permit.current()) throw new Error('电源状态已变化，小黄鸭操作已结束，请重试');
  }, { signal: original.signal, permit, yOptions:original.yOptions });
}

// Only read-only waits can retire early. A submitted write or control keeps
// the queue slot until the original call settles.
async function waitForLosslessRead<T>(checkpoint: LosslessCheckpoint, read: () => Promise<T>): Promise<T> {
  checkpoint();
  const signal = checkpoint.signal;
  if (!signal) return read();
  let retire!: () => void;
  const retired = new Promise<never>((_, reject) => { retire = () => reject(signal.reason); });
  signal.addEventListener('abort', retire, { once: true });
  try {
    const value = await Promise.race([retired, Promise.resolve().then(() => { checkpoint(); return read(); })]);
    checkpoint();
    return value;
  } finally { signal.removeEventListener('abort', retire); }
}

export const LS_PRIMARY = 'C:\\SOFT\\Lossless.Scaling\\LosslessScaling.exe';
const LS_APPID = 993090;
const MIN_WORKINGSET = 500 * 1024 * 1024; // 对齐 native SG_MIN_WS = 500MB

function joinPath(...parts: string[]): string {
  return parts.join('\\').replace(/\//g, '\\');
}
function basename(p: string): string {
  const m = p.match(/[^\\\/]+$/);
  return m ? m[0] : p;
}

// 游戏识别统一在 bridge/gamedetect，本文件保留向后兼容的别名导出。
export { detectGame as detectForegroundGame } from './gamedetect';
export type { DetectedGame as GameProc } from './gamedetect';

// ───────────────────────── LS 路径解析 ─────────────────────────

async function getSteamPath(): Promise<string> {
  const roots = await steamInformation.installationRoots();
  if (roots === null) throw new Error('Steam 安装信息尚未确认');
  return roots[0] ?? '';
}

async function parseLibraryFolders(steamPath: string, check: () => void): Promise<string[]> {
  const vdf = joinPath(steamPath, 'steamapps', 'libraryfolders.vdf');
  const roots: string[] = [steamPath];
  const exists = await fs.exists(vdf);
  check();
  if (exists) {
    try {
      const text = await fs.readTextFile(vdf,1024*1024,{bounded:true});
      const re = /"path"\s+"([^"]+)"/g;
      let m: RegExpExecArray | null;
      while (roots.length<128 && (m = re.exec(text))) {
        if (m[1] && !roots.includes(m[1])) roots.push(m[1]);
      }
    } catch {
      /* 解析失败则用基础库 */
    }
  }
  check();
  return roots;
}

async function findSteamLs(steamPath: string, check: () => void): Promise<string> {
  const libs = await parseLibraryFolders(steamPath, check);
  check();
  for (const lib of libs) {
    const cand = joinPath(
      lib,
      'steamapps',
      'common',
      'Lossless Scaling',
      'LosslessScaling.exe'
    );
    const exists = await fs.exists(cand);
    check();
    if (exists) return cand;
  }
  return '';
}

export interface LsResolve {
  exe: string;
  source: 'primary' | 'steam' | 'runtime' | 'none';
  version?: number[];
  activation?: LosslessActivation;
  usedLocalFallback?: boolean;
  alreadyHadProfile?: boolean; // 已有此 exe 的启用配置，允许原位升级 LSFG3
}

// Automatic HDR for creation and explicit Y requests only.
async function initialLsHdr(check: LosslessCheckpoint, gamePath?: string, target?: LosslessReturnTarget): Promise<boolean> {
  check();
  if (gamePath !== undefined && (!target || !gamePath || !Number.isSafeInteger(target.pid) ||
      target.pid <= 0 || target.pid > 0xffffffff || !/^[1-9]\d{0,19}$/.test(target.processCreated) ||
      normalizeLsPath(target.path) !== normalizeLsPath(gamePath))) return false;
  try {
    const value = await waitForLosslessRead(check, () => losslessRuntime.initialHdr(target));
    check();
    return value === true;
  } catch {
    check();
    return false;
  }
}

// Probe the selected LS executable when creating or upgrading a profile. Older or
// unreadable installations retain the compatible LSFG3 template.
async function initialFrameGeneration(exe: string, check: LosslessCheckpoint): Promise<'LSFG3'|'LSFG4'> {
  check();
  if (!exe) return 'LSFG3';
  try {
    const supported = await waitForLosslessRead(check, () => losslessRuntime.supportsLsfg4(exe));
    check();
    return supported === true ? 'LSFG4' : 'LSFG3';
  } catch {
    check();
    return 'LSFG3';
  }
}

// Apply 3.3 defaults only to newly generated XML, never a user's saved document.
function applyLsCreationDefaults(template: string, generation: 'LSFG3'|'LSFG4'): string {
  if (generation !== 'LSFG4') return template;
  return template
    .replace(/<FrameGeneration>LSFG3<\/FrameGeneration>/g, '<FrameGeneration>LSFG4</FrameGeneration>')
    .replace(/<QueueTarget>2<\/QueueTarget>/g, '<QueueTarget>0</QueueTarget>');
}

function validateYOptions(options: YLosslessOptions): void {
  const { frame, multiplier, flow, scaling, captureApi } = options;
  if (!['NONE','LSFG3','LSFG4'].includes(frame) || ![2,3,4].includes(multiplier) ||
      !Number.isInteger(flow) || flow < 25 || flow > 100 || flow % 5 ||
      !['OFF','LS1','SGSR'].includes(scaling) || !['auto','on','off'].includes(options.hdr) ||
      (captureApi !== undefined && captureApi !== 'WGC' && captureApi !== 'DXGI') ||
      (frame === 'NONE' && scaling === 'OFF')) throw new Error('小黄鸭设置无效');
}

async function initializeLsSettings(file: string, check: LosslessCheckpoint, exe: string, gamePath?: string, target?: LosslessReturnTarget) {
  const {default: template} = await import('../assets/apps/lossless-default.xml?raw');
  const generation = await initialFrameGeneration(exe, check);
  const seed = applyLsCreationDefaults(template, generation);
  check();
  // Only the unbound default may be initialized; named presets are user choices.
  const [first] = validateLsSettingsText(seed);
  const field = '<HdrSupport>false</HdrSupport>';
  if (!first || first.path || first.title !== '默认' || first.block.split(field).length !== 2)
    throw new Error('小黄鸭内置默认配置未确认');
  if (await waitForLosslessRead(check, () => fs.exists(file + '.ymccbak')))
    throw new Error('发现小黄鸭配置备份，请先确认原配置');
  const hdr = await initialLsHdr(check, gamePath, target);
  const defaults = hdr ? seed.slice(0, first.start) + first.block.replace(field, '<HdrSupport>true</HdrSupport>') +
    seed.slice(first.end) : seed;
  const xml = gamePath ? defaults.replace('</GameProfiles>', () =>
    buildProfileXml(basename(gamePath), gamePath, hdr, generation, check.yOptions) + '\n  </GameProfiles>') : defaults;
  const profiles = validateLsSettingsText(xml);
  if (gamePath && !matchLsProfile(profiles, gamePath)?.enabled) throw new Error('小黄鸭初始游戏配置未确认');
  const runtime = await waitForLosslessRead(check, readLosslessRuntime);
  if (!runtime.known || runtime.running) throw new Error('小黄鸭运行状态已变化，未初始化配置');
  check();
  const powerScope = sharedPowerWriteScope(getSharedPowerLifecycle());
  if (!powerScope || !await fs.mkdir(dirnameOf(file), lsWriteTimeoutMs, {powerScope}))
    throw new Error('无法创建小黄鸭配置目录');
  check();
  await writeLsSettingsFile(file, xml, check, true);
  const saved = await waitForLosslessRead(check, () => readLsSettingsText(file));
  if (saved !== xml) throw new Error('小黄鸭配置回读不一致');
}

async function initialLsExe(file: string, check: LosslessCheckpoint): Promise<string> {
  if (await waitForLosslessRead(check, () => fs.exists(file + '.ymccbak'))) return '';
  const ls = await waitForLosslessRead(check, () => resolveLs(check,'observe'));
  return ls.source==='steam'||ls.source==='primary'?ls.exe:'';
}

export function launchStandaloneLossless(original: LosslessCheckpoint): Promise<string> {
  const check = bindLosslessCheckpoint(original);
  return withLsSettingsLock(async () => {
    check();
    const runtime = await waitForLosslessRead(check, readLosslessRuntime);
    if (!runtime.known) throw new Error('无法确认小黄鸭运行状态');
    if (runtime.running) return '小黄鸭已在运行，已保留当前配置';
    const root = await waitForLosslessRead(check, getSteamPath);
    const exe = root ? await findSteamLs(root, check) : '';
    if (!exe) throw new Error('未找到 Steam 版小黄鸭，请先在 Steam 安装');
    await prepareLsSettingsAccess(check);
    const file = await waitForLosslessRead(check, getLsSettingsPath);
    const seed = !await waitForLosslessRead(check, () => fs.exists(file));
    if (seed) await initializeLsSettings(file, check, exe);
    else await ensureLsCompatibility(exe,check);
    check();
    if (!await shell.open('steam://run/' + LS_APPID, check.permit)) throw new Error('Steam 启动请求失败');
    return (seed ? '已初始化内置配置' : '已保留本地配置') + '，已请求 Steam 启动小黄鸭';
  });
}

// One installation policy across games and both settings surfaces. Never part
// of Settings.xml: disabling a game or deleting its profile must not reset it.
export const lsFileChoices = [
  {value:'auto',label:'自动'}, {value:'ymcc',label:'YMCC'}, {value:'steam',label:'Steam'}
] as const;
type LsFileChoice = typeof lsFileChoices[number]['value'];
const lsFileKey='ymcc.lossless.fileChoice.v1';
export function captureLsFileChoice() {
  const read=()=>localStorage.getItem(lsFileKey) ??
    (localStorage.getItem('ymcc.lossless.autoUpgrade.v1')==='0'?'ymcc':'auto');
  let original:string;
  try { original=read(); }
  catch { return {value:'auto' as const,current:()=>false,save:()=>{throw new Error('小黄鸭设置不可用')}}; }
  const value=lsFileChoices.find(item=>item.value===original)?.value??'auto';
  return {value,current:()=>read()===original,save(next:LsFileChoice) {
    if(read()!==original || !lsFileChoices.some(item=>item.value===next))
      throw new Error('小黄鸭设置已变化，请重新打开设置');
    if(next!==original){
      localStorage.setItem(lsFileKey,next);
      notifyLosslessScalingChanged();
    }
  }};
}
async function lsVersion(exe:string,check:()=>void) {
  if(!exe)return null;
  let parts;
  try { parts=await losslessRuntime.fileVersion(exe); }
  catch { check();return null; }
  check();
  return Array.isArray(parts)&&parts.length===4&&parts.every(n=>Number.isInteger(n)&&n>=0&&n<=65535)&&parts[0]>0 ? parts : null;
}
function newerLs(a:number[],b:number[]){
  const index=a.findIndex((n,i)=>n!==b[i]);
  return index>=0&&a[index]>b[index];
}
async function selectSteamLs(check:()=>void,legacyFallback:boolean,observe:boolean,expectedExe?:string):Promise<LsResolve|undefined>{
  const roots=await steamInformation.installationRoots();check();
  if(!roots)throw new Error('Steam 安装信息尚未确认');
  const seen=new Set<string>();
  let best:LsResolve|undefined,legacy:LsResolve|undefined;
  for(const root of roots){
    if(!/^[a-z]:[\\/]/i.test(root))continue;
    const libraries=await parseLibraryFolders(root,check).catch(()=>[root]);
    check();
    for(const lib of libraries){
      const base=lib.replace(/[\\/]+/g,'\\').replace(/\\$/,'');
      if(!/^[a-z]:\\/i.test(base)||base.split('\\').some(part=>/[. ]$/.test(part)))continue;
      const key=base.toLowerCase();
      if(seen.has(key))continue;
      seen.add(key);
      const exe=joinPath(base,'steamapps','common','Lossless Scaling','LosslessScaling.exe');
      if(expectedExe&&normalizeLsPath(exe)!==normalizeLsPath(expectedExe))continue;
      const manifest=joinPath(base,'steamapps','appmanifest_'+LS_APPID+'.acf');
      try {
        const exists=await fs.exists(exe);check();
        if(!exists)continue;
        const installed=await fs.exists(manifest);check();
        if(!installed){
          // Preserve the original Steam-only route on older installations.
          if(legacyFallback)legacy??={exe,source:'steam'};
          continue;
        }
        const acf=await fs.readTextFile(manifest,256*1024,{bounded:true});check();
        if(!/"appid"\s+"993090"/i.test(acf)||!/"StateFlags"\s+"4"/i.test(acf)||
           !/"installdir"\s+"Lossless Scaling"/i.test(acf))continue;
      } catch { check();continue; }
      if(observe)return {exe,source:'steam'};
      const version=await lsVersion(exe,check);
      if(!best || (version&&(!best.version||newerLs(version,best.version))))
        best={exe,source:'steam',version:version??undefined};
    }
  }
  return best??legacy;
}
export async function losslessVersionLabel(check:()=>void,choice=captureLsFileChoice().value) {
  const selected=await resolveLs(check,'settings',choice);
  if(!selected.exe)return '启动版本 · 未找到';
  const version=selected.version??await lsVersion(selected.exe,check);
  check();
  const prefix=selected.source==='runtime'?'运行版本':'启动版本';
  const origin=selected.source==='steam'?'Steam':normalizeLsPath(selected.exe)===normalizeLsPath(LS_PRIMARY)?'YMCC':'';
  return prefix+' · '+(origin?origin+' ':'')+(version?version.join('.'):'未识别');
}

export async function resolveLs(check: () => void = () => {},mode:'launch'|'settings'|'observe'='launch',
  choice:LsFileChoice=captureLsFileChoice().value): Promise<LsResolve> {
  check();
  const runtime=await readLosslessRuntime();
  check();
  if(!runtime.known)throw new Error('小黄鸭运行实例未确认：'+runtime.reason);
  if(runtime.running)return {exe:runtime.path,source:'runtime'};
  const none:LsResolve={exe:'',source:'none'};
  const primary=choice!=='steam'&&await fs.exists(LS_PRIMARY);
  check();
  if(choice==='ymcc'&&!primary)return none;
  if(!primary)return await selectSteamLs(check,choice==='auto',mode==='observe')??none;
  const local:LsResolve={exe:LS_PRIMARY,source:'primary'};
  if(choice==='ymcc'||mode==='observe')return local;
  const version=await lsVersion(LS_PRIMARY,check);
  if(!version)return local;
  const steam=await selectSteamLs(check,false,false).catch(()=>undefined);
  check();
  return steam?.version&&newerLs(steam.version,version)?steam:{...local,version};
}

// ───────────────────────── Settings.xml 写入 ─────────────────────────
// 路径固定为 %LOCALAPPDATA%\Lossless Scaling\Settings.xml（与 LS exe 位置无关）

let localAppDataCache: string | null = null;
let localAppDataRead: { scope: string | undefined; task: Promise<string> } | null = null;
async function getLocalAppData(): Promise<string> {
  if (localAppDataCache !== null) return localAppDataCache;
  const scope = sharedPowerOperationKey(getSharedPowerLifecycle());
  if (localAppDataRead?.scope === scope && localAppDataRead) return localAppDataRead.task;
  // Only a confirmed path can outlive the power scope that started the read.
  const task = (async () => {
    // Match the environment inherited by shell.run, including path overrides.
    const reply = await paths.localAppDataEnvironment();
    const p = typeof reply === 'string' ? reply.trim() : '';
    if (!p) throw new Error('无法获取 LOCALAPPDATA 路径');
    return p;
  })();
  const read = { scope, task };
  localAppDataRead = read;
  try {
    const p = await task;
    if (localAppDataRead === read && sharedPowerOperationKey(getSharedPowerLifecycle()) === scope) localAppDataCache = p;
    return p;
  } finally {
    if (localAppDataRead === read) localAppDataRead = null;
  }
}

export async function getLsSettingsPath(): Promise<string> {
  return joinPath(await getLocalAppData(), 'Lossless Scaling', 'Settings.xml');
}

export function withLsSettingsLock<T>(action: () => Promise<T>): Promise<T> {
  const run = lsSettingsQueue.then(action);
  lsSettingsQueue = run.then(() => {}, () => {});
  return run;
}

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Configuration receipts must describe the complete file, not a truncated prefix.
const lsSettingsMaxBytes = 2 * 1024 * 1024;
interface LsSettingsXmlNode {
  name: string; start: number; end: number; text: string;
  attributes: string[]; children: LsSettingsXmlNode[];
}
function validateLsSettingsText(xml: string, legacyEdits?: number[]): LsProfile[] {
  const invalid = () => { throw new Error('小黄鸭 Settings.xml 格式或字段身份不明确，已保留原文件和备份'); };
  if (typeof xml !== 'string') invalid();
  let bytes = 0;
  for (const character of xml) {
    const n = character.codePointAt(0)!;
    bytes += n < 0x80 ? 1 : n < 0x800 ? 2 : n < 0x10000 ? 3 : 4;
    if (bytes > lsSettingsMaxBytes) throw new Error('小黄鸭 Settings.xml 超出读取上限，已保留原文件和备份');
  }
  const validCharacters = (value: string, references = true) => {
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) invalid();
    if (!references) return;
    if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/i.test(value)) invalid();
    for (const match of value.matchAll(/&#(x[\da-f]+|\d+);/gi)) {
      const n = parseInt(match[1].replace(/^x/i, ''), /^x/i.test(match[1]) ? 16 : 10);
      if (!(n === 9 || n === 10 || n === 13 || (n >= 32 && n <= 0xd7ff) ||
          (n >= 0xe000 && n <= 0xfffd) || (n >= 0x10000 && n <= 0x10ffff))) invalid();
    }
  };
  const roots: LsSettingsXmlNode[] = [], stack: LsSettingsXmlNode[] = [];
  let cursor = 0;
  while (cursor < xml.length) {
    const next = xml.indexOf('<', cursor), start = next < 0 ? xml.length : next;
    const text = xml.slice(cursor, start); validCharacters(text);
    if (text.includes(']]>') || (!stack.length && text.replace(/^\ufeff/, '').trim())) invalid();
    if (stack.length) stack[stack.length - 1].text += text;
    if (next < 0) break;
    if (xml.startsWith('<!--', start)) {
      const end = xml.indexOf('-->', start + 4);
      if (end < 0 || xml.slice(start + 4, end).includes('--')) invalid();
      cursor = end + 3; continue;
    }
    if (xml.startsWith('<![CDATA[', start)) {
      const end = xml.indexOf(']]>', start + 9);
      if (end < 0 || !stack.length) invalid();
      const content = xml.slice(start + 9, end); validCharacters(content, false);
      stack[stack.length - 1].text += content; cursor = end + 3; continue;
    }
    if (xml.startsWith('<?', start)) {
      const end = xml.indexOf('?>', start + 2); if (end < 0) invalid();
      cursor = end + 2; continue;
    }
    if (xml.startsWith('<!', start)) invalid();
    let end = start + 1, quote = '';
    for (; end < xml.length; end++) {
      const c = xml[end];
      if (quote) { if (c === quote) quote = ''; }
      else if (c === '"' || c === "'") quote = c;
      else if (c === '>') break;
    }
    if (end === xml.length || quote) invalid();
    const token = xml.slice(start + 1, end);
    if (token.startsWith('/')) {
      if (!/^\/[\p{L}_][\p{L}\p{N}\p{M}_.:-]*\s*$/u.test(token)) invalid();
      const node = stack.pop(); if (!node || node.name !== token.slice(1).trim()) invalid();
      node!.end = end + 1;
    } else {
      const name = /^[\p{L}_][\p{L}\p{N}\p{M}_.:-]*/u.exec(token); if (!name) invalid();
      const selfClosing = token.endsWith('/'), attributes: string[] = [];
      let rest = token.slice(name![0].length, selfClosing ? -1 : undefined);
      while (rest.trim()) {
        const attr = /^\s+([\p{L}_][\p{L}\p{N}\p{M}_.:-]*)\s*=\s*(["'])(.*?)\2/su.exec(rest);
        if (!attr || attributes.includes(attr[1]) || attr[3].includes('<')) invalid();
        validCharacters(attr![3]); attributes.push(attr![1]); rest = rest.slice(attr![0].length);
      }
      const node: LsSettingsXmlNode = {name:name![0],start,end:selfClosing ? end + 1 : 0,text:'',attributes,children:[]};
      if (stack.length) stack[stack.length - 1].children.push(node); else roots.push(node);
      if (!selfClosing) stack.push(node);
      if (stack.length > 128) invalid();
    }
    cursor = end + 1;
  }
  if (stack.length || roots.length !== 1 || roots[0].name !== 'Settings') invalid();
  const root = roots[0], version = /^(?:schema(?:[-_]?version)?|format[-_]?version|version)$/i;
  if (root.text.trim()) invalid();
  // No format-version migration is documented by this owner. Keep an explicit
  // unknown/future declaration untouched instead of guessing a supported version.
  if (root.attributes.some(name => version.test(name.split(':').pop()!)) || root.children.some(node => version.test(node.name)))
    throw new Error('小黄鸭 Settings.xml 版本未确认，已保留原文件和备份');
  const lists = root.children.filter(node => node.name === 'GameProfiles');
  if (lists.length !== 1 || lists[0].text.trim()) invalid();
  const nodes = lists[0].children.filter(node => node.name === 'Profile'), profiles = parseLsProfiles(xml);
  if (nodes.length !== profiles.length) invalid();
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]; if (node.text.trim()) invalid();
    if (node.start !== profiles[i].start || node.end !== profiles[i].end) invalid();
    if(legacyEdits){
      const frames=node.children.filter(field=>field.name==='FrameGeneration');
      if(frames.length>1)invalid();
      const frame=frames[0];
      if(frame?.text.trim()==='LSFG4'){
        const raw=xml.slice(frame.start,frame.end);
        if(!/^<FrameGeneration>\s*LSFG4\s*<\/FrameGeneration>$/.test(raw))invalid();
        legacyEdits.push(frame.start+raw.indexOf('LSFG4')+4);
      }
    }
    for (const name of ['Title','Path','AutoScale']) {
      const fields = node.children.filter(field => field.name === name);
      if (fields.length > 1 || (name === 'AutoScale' && fields.length !== 1) || fields.some(field => field.children.length || field.attributes.length || xml.slice(field.start, field.end).includes('<![CDATA['))) invalid();
    }
  }
  if (typeof DOMParser !== 'undefined' && new DOMParser().parseFromString(xml, 'application/xml').querySelector('parsererror')) invalid();
  return profiles;
}
async function readLsSettingsDocument(file: string): Promise<{xml: string; profiles: LsProfile[]}> {
  const xml = await fs.readTextFile(file, lsSettingsMaxBytes, {bounded:true});
  return {xml, profiles: validateLsSettingsText(xml)};
}
async function readLsSettingsText(file: string): Promise<string> {
  return (await readLsSettingsDocument(file)).xml;
}
const lsWriteTimeoutMs = 2000;
const lsWriteRecheckMs = [250, 500, 1000] as const;
let pendingLsWrite = 0;
async function waitForLsDelay(checkpoint: LosslessCheckpoint, delay: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { await waitForLosslessRead(checkpoint, () => new Promise<void>(resolve => { timer = setTimeout(resolve, delay); })); }
  finally { if (timer !== undefined) clearTimeout(timer); }
}
async function settleLsWrite(checkpoint: LosslessCheckpoint, ticket: number): Promise<string> {
  for(let attempt=0;;++attempt){
    const status=await waitForLosslessRead(checkpoint,()=>fs.losslessSettingsWriteStatus(ticket,lsWriteTimeoutMs,checkpoint.signal));
    if(status?.ticket===ticket&&['committed','failed','retired','superseded'].includes(status.state)){
      if(pendingLsWrite===ticket)pendingLsWrite=0;
      return status.state;
    }
    const delay=lsWriteRecheckMs[attempt];
    if(status?.ticket!==ticket||status.state!=='running'||delay===undefined)
      throw new Error('小黄鸭配置仍有未确认写入，请稍后重试');
    await waitForLsDelay(checkpoint, delay);
  }
}
async function prepareLsSettingsAccess(checkpoint: LosslessCheckpoint): Promise<void> {
  if (pendingLsWrite) await settleLsWrite(checkpoint, pendingLsWrite);
  const scope = sharedPowerWriteScope(getSharedPowerLifecycle());
  if (!scope) throw new Error('小黄鸭配置写入尚未获准');
  // A rebuilt page has no local ticket. Inspect without retiring a queued
  // request owned by another page; only Native decides when that ticket expires.
  for (let attempt = 0; ; ++attempt) {
    const current = await waitForLosslessRead(checkpoint, () => fs.losslessSettingsWriteCurrent(scope, lsWriteTimeoutMs, checkpoint.signal));
    if (matchesLosslessScope(scope, sharedPowerWriteScope(getSharedPowerLifecycle())) &&
        Number.isSafeInteger(current?.ticket)) {
      if (current.ticket === 0 && current.state === 'unknown') return;
      if (current.ticket > 0) {
        if (['committed', 'failed', 'retired'].includes(current.state)) return;
        const delay = lsWriteRecheckMs[attempt];
        if (delay !== undefined && current.state === 'running') {
          await waitForLsDelay(checkpoint, delay);
          continue;
        }
        if (delay !== undefined && current.state === 'reserved' &&
            Number.isSafeInteger(current.remainingMs) && current.remainingMs > 0 && current.remainingMs <= 8000) {
          await waitForLsDelay(checkpoint, attempt === lsWriteRecheckMs.length - 1 ? Math.max(delay, current.remainingMs) : delay);
          continue;
        }
      }
    }
    throw new Error('小黄鸭配置仍有未确认写入，请稍后重试');
  }
}
async function writeLsSettingsFile(file:string,content:string,checkpoint:LosslessCheckpoint,createOnly=false): Promise<void>{
  checkpoint();
  const scope=sharedPowerWriteScope(getSharedPowerLifecycle());
  if(!scope||pendingLsWrite)throw new Error('小黄鸭配置写入尚未获准');
  const ticket=await waitForLosslessRead(checkpoint,()=>fs.losslessSettingsWriteTicket(scope,lsWriteTimeoutMs,checkpoint.signal));
  if(!Number.isSafeInteger(ticket)||ticket<=0||!matchesLosslessScope(scope,sharedPowerWriteScope(getSharedPowerLifecycle())))
    throw new Error('小黄鸭配置写入尚未获准');
  pendingLsWrite=ticket;
  try{
    await fs.writeTextFileAtomic(file,content,lsWriteTimeoutMs,{losslessSettingsWriteTicket:ticket,powerScope:scope,losslessCreateOnly:createOnly});
    if(pendingLsWrite===ticket)pendingLsWrite=0;
  }catch(error){
    // A rejected local reply can leave Native still holding the write.
    checkpoint();
    if(await settleLsWrite(checkpoint,ticket)!=='committed')throw error;
  }
  checkpoint();
}
async function writeLsSettingsTransaction(file: string, original: string, next: string, checkpoint: LosslessCheckpoint, beforeReplace?:()=>Promise<void>): Promise<void> {
  validateLsSettingsText(next);
  const backup = file + '.ymccbak';
  if (await waitForLosslessRead(checkpoint, () => fs.exists(backup))) {
    await waitForLosslessRead(checkpoint, () => readLsSettingsText(backup));
  }
  await writeLsSettingsFile(backup,original,checkpoint);
  if (await waitForLosslessRead(checkpoint, () => readLsSettingsText(backup)) !== original) throw new Error('小黄鸭配置备份回读不一致，未覆盖原文件');
  checkpoint();
  if (await waitForLosslessRead(checkpoint, () => readLsSettingsText(file)) !== original) throw new Error('小黄鸭配置已变化，未覆盖；请重试');
  if(beforeReplace){
    await beforeReplace();
    if(await waitForLosslessRead(checkpoint,()=>readLsSettingsText(file))!==original)
      throw new Error('小黄鸭配置已变化，未覆盖；请重试');
  }
  await writeLsSettingsFile(file,next,checkpoint);
  if (await waitForLosslessRead(checkpoint, () => readLsSettingsText(file)) !== next) throw new Error('小黄鸭配置写入后的回读不一致，未宣称保存成功');
}

// Settings.xml is shared by every installation. Even one disabled profile
// with an unknown enum prevents the older XmlSerializer from loading any game.
async function ensureLsCompatibility(exe:string,check:LosslessCheckpoint){
  check();
  const version=await lsVersion(exe,check);
  if(version&&(version[0]>3||version[0]===3&&version[1]>=3))return;
  const file=await waitForLosslessRead(check,getLsSettingsPath);
  if(!await waitForLosslessRead(check,()=>fs.exists(file)))return;
  const xml=await waitForLosslessRead(check,()=>fs.readTextFile(file,lsSettingsMaxBytes,{bounded:true}));
  check();
  if(!xml.includes('LSFG4'))return;
  const edits:number[]=[];
  validateLsSettingsText(xml,edits);
  if(!edits.length)return;
  if(!version||version[0]!==3)
    throw new Error('小黄鸭版本未确认，配置包含 LSFG4，已保留配置并暂停启动');
  const verify=async()=>{
    check();
    const live=await lsVersion(exe,check);
    if(!live||live.some((n,i)=>n!==version[i]))throw new Error('小黄鸭版本已变化，未修改配置');
    invalidateLosslessRuntime();
    const state=await waitForLosslessRead(check,readLosslessRuntime);
    check();
    if(!state.known||state.running)throw new Error('小黄鸭未确认退出，未修改配置');
  };
  await prepareLsSettingsAccess(check);
  await verify();
  // Replace only the final digit of exact, direct Profile fields. Preserve
  // whitespace, comments, HDR, queue values and every unrelated user setting.
  const parts:string[]=[];
  let start=0;
  for(const offset of edits){
    parts.push(xml.slice(start,offset),'3');
    start=offset+1;
  }
  parts.push(xml.slice(start));
  await writeLsSettingsTransaction(file,xml,parts.join(''),check,verify);
  notifyLosslessScalingChanged();
}

export function prepareLosslessLaunch(exe:string,check:LosslessCheckpoint){
  return withLsSettingsLock(()=>ensureLsCompatibility(exe,check));
}

// 用户提供的 LS 优质模板（LSFG3 或 LSFG4 / 1.5x / FIXED 等），精确缩进对齐 LS 原生 Settings.xml
// 新建 EXE 档默认 WGC，帧生成和队列沿用小黄鸭版本对应的默认值。
function buildProfileXml(title: string, path: string, hdr: boolean, generation: 'LSFG3'|'LSFG4', options?: YLosslessOptions): string {
  if (options) validateYOptions(options);
  const frame = options && options.frame !== 'LSFG4' ? options.frame : generation;
  const fg = frame === 'NONE' ? undefined : options;
  const enableHdr = options && options.hdr !== 'auto' ? options.hdr === 'on' : hdr;
  const t = xmlEscape(title);
  const p = xmlEscape(path);
  return `    <Profile>
      <Title>${t}</Title>
      <Path>${p}</Path>
      <AutoScale>true</AutoScale>
      <AutoScaleDelay>5</AutoScaleDelay>
      <ScalingMode>Auto</ScalingMode>
      <ScalingFitMode>AspectRatio</ScalingFitMode>
      <ScaleFactor>1.5</ScaleFactor>
      <ResizeBeforeScaling>false</ResizeBeforeScaling>
      <WindowedMode>false</WindowedMode>
      <ScalingType>${options?.scaling ?? 'SGSR'}</ScalingType>
      <FSRType>ORIGINAL</FSRType>
      <LS1Type>PERFORMANCE</LS1Type>
      <LSFG2Mode>X2</LSFG2Mode>
      <LSFG3Mode1>FIXED</LSFG3Mode1>
      <LSFG3Multiplier>${fg?.multiplier ?? 2}</LSFG3Multiplier>
      <LSFG3Target>60</LSFG3Target>
      <LSFGFlowScale>${fg?.flow ?? 75}</LSFGFlowScale>
      <LSFGSize>PERFORMANCE</LSFGSize>
      <Anime4kType>VL</Anime4kType>
      <Sharpness>10</Sharpness>
      <LS1Sharpness>0</LS1Sharpness>
      <VRS>false</VRS>
      <FrameGeneration>${frame}</FrameGeneration>
      <ClipCursor>true</ClipCursor>
      <AdjustCursorSpeed>false</AdjustCursorSpeed>
      <HideCursor>false</HideCursor>
      <ScaleCursor>false</ScaleCursor>
      <SyncMode>DEFAULT</SyncMode>
      <MaxFrameLatency>5</MaxFrameLatency>
      <GsyncSupport>true</GsyncSupport>
      <HdrSupport>${enableHdr}</HdrSupport>
      <DrawFps>true</DrawFps>
      <CaptureApi>${options?.captureApi ?? 'WGC'}</CaptureApi>
      <QueueTarget>${generation === 'LSFG4' ? 0 : 2}</QueueTarget>
      <PreferredGpuId>0</PreferredGpuId>
      <OutputDisplayId>0</OutputDisplayId>
      <CropInput>false</CropInput>
      <CropInputLeft>0</CropInputLeft>
      <CropInputTop>0</CropInputTop>
      <CropInputRight>0</CropInputRight>
      <CropInputBottom>0</CropInputBottom>
      <MultiDisplayMode>false</MultiDisplayMode>
    </Profile>`;
}

// 确保 Settings.xml 中存在该游戏的 Profile（字符串插入，保留原始格式/命名空间/缩进）
let lsSettingsQueue: Promise<void> = Promise.resolve();
export async function ensureLsProfile(gamePath: string, original: LosslessCheckpoint = () => {}, target?: LosslessReturnTarget): Promise<void> {
  await prepareLsProfile(gamePath,original,target);
}
// A retry is a separate explicit ON action, never a timer or automatic replay.
type SteamRestartOffer={key:string;instance:string;at:number};
let steamOffer:SteamRestartOffer|undefined;
const steamActions=new WeakMap<AbortSignal,{key:string;previous?:SteamRestartOffer}>();
const idleLsButton=(button:string)=>['Scale','缩放','開始縮放','开始缩放'].includes(button);
type ProfileApproval=LosslessRuntimeReceipt & {steamRecovery?:'idle'|'confirmed'};
// Native's empty identity serializes creation time as "0". A missing
// button, a failed scan or a partial old identity never proves exit.
function lsAbsent(r:LosslessRuntimeReceipt){
  return r.known===true&&r.running===false&&r.pid===0&&!r.path&&
    (!r.processCreated||r.processCreated==='0')&&!r.readable&&!r.button&&!r.status&&!r.reason;
}
async function requireLsAbsent(check:LosslessCheckpoint){
  check();
  invalidateLosslessRuntime();
  const fresh=await waitForLosslessRead(check,readLosslessRuntime);
  check();
  if(!lsAbsent(fresh))throw new Error('小黄鸭运行实例已变化，未写配置');
  return fresh;
}
async function steamIdleProbe(runtime:LosslessRuntimeReceipt,check:LosslessCheckpoint){
  const state=await waitForLosslessRead(check,()=>losslessRuntime.observe({
    exe:runtime.path,pid:runtime.pid,processCreated:runtime.processCreated,
  }));
  check();
  if(state.ok&&idleLsButton(state.button))return true;
  if(state.ok||state.button||state.status)throw new Error('小黄鸭可能正在插帧或倒计时，未关闭');
  return false;
}
async function recoverSteamProfile(runtime:LosslessRuntimeReceipt,check:LosslessCheckpoint):Promise<ProfileApproval>{
  const action=check.signal&&steamActions.get(check.signal);
  if(runtime.reason==='scaling-state-unavailable'&&!runtime.button&&!runtime.status&&
      /[\\/]steamapps[\\/]common[\\/]Lossless Scaling[\\/]LosslessScaling\.exe$/i.test(runtime.path)){
    const steam=action&&await waitForLosslessRead(check,()=>selectSteamLs(check,false,true,runtime.path)).catch(()=>undefined);
    check();
    const verified=steam&&normalizeLsPath(steam.exe)===normalizeLsPath(runtime.path);
    const idle=verified&&await steamIdleProbe(runtime,check);
    // Recheck AFTER the last window read, even if Steam metadata is missing.
    // Path absence alone cannot exclude a second installation or a late launch.
    const exact=await waitForLosslessRead(check,()=>proc.findExact(runtime.path));
    check();
    if(exact.found===false)return requireLsAbsent(check);
    if(!exact.found||exact.pid!==runtime.pid)throw new Error('小黄鸭运行实例已变化，未写配置');
    if(action&&verified){
      if(idle)return {...runtime,steamRecovery:'idle'};
      const instance=JSON.stringify([runtime.pid,runtime.processCreated,normalizeLsPath(runtime.path),captureLsFileChoice().value]);
      const previous=action.previous;
      action.previous=undefined;
      if(previous?.instance===instance)return {...runtime,steamRecovery:'confirmed'};
      steamOffer={key:action.key,instance,at:Date.now()};
      throw Object.assign(new Error('Steam 小黄鸭状态不可读。确认没有其他游戏插帧后，30 秒内再按启动将重启小黄鸭并补配置'),{code:'LOSSLESS_STEAM_RESTART_CONFIRM'});
    }
  }
  throw Object.assign(new Error('状态不可读，请退出小黄鸭后重试'),{code:'LOSSLESS_PROFILE_UNREADABLE'});
}
// Only an explicit profile change may wait for a transiently missing WPF
// button. Each read re-discovers the unique instance and creates a fresh
// no-focus UIA client. Never retry a write, launch, close or Scale invocation.
async function confirmLsProfileRuntime(gamePath:string,checkpoint:LosslessCheckpoint) {
  const first=await waitForLosslessRead(checkpoint,readLosslessRuntime);
  checkpoint();
  if(!first.known)throw new Error('小黄鸭运行实例未确认，未写配置');
  if(!first.running)return first;
  const owned=losslessSession?.gamePath===normalizeLsPath(gamePath)&&losslessSession.pid===first.pid&&
    losslessSession.processCreated===first.processCreated&&losslessSession.exe===normalizeLsPath(first.path);
  let runtime=first;
  if(!first.readable&&!owned){
    for(const delay of [200,500]){
      await waitForLsDelay(checkpoint,delay);
      checkpoint();
      invalidateLosslessRuntime();
      runtime=await waitForLosslessRead(checkpoint,readLosslessRuntime);
      checkpoint();
      if(lsAbsent(runtime))return requireLsAbsent(checkpoint);
      if(!runtime.known||!runtime.running||runtime.pid!==first.pid||runtime.processCreated!==first.processCreated||
         normalizeLsPath(runtime.path)!==normalizeLsPath(first.path))
        throw new Error('小黄鸭运行实例已变化，未写配置');
      if(runtime.readable)break;
    }
    if(!runtime.readable)return recoverSteamProfile(runtime,checkpoint);
  }
  if(runtime.readable&&!idleLsButton(runtime.button)){
    const current=await waitForLosslessRead(checkpoint,()=>getLosslessGameState(gamePath));
    checkpoint();
    if(current.enabled!==true)throw new Error('小黄鸭正在处理另一 EXE 或倒计时未归属，未关闭其它游戏');
  }
  return runtime;
}
async function prepareLsProfile(gamePath:string,original:LosslessCheckpoint,target?:LosslessReturnTarget):Promise<LsResolve|undefined>{
  const checkpoint = bindLosslessCheckpoint(original);
  return withLsSettingsLock(async () => {
    await prepareLsSettingsAccess(checkpoint);
    checkpoint();
    // Validate first; a malformed document is never a reason to close LS.
    const file = await waitForLosslessRead(checkpoint, getLsSettingsPath);
    if (!await waitForLosslessRead(checkpoint, () => fs.exists(file))) {
      if(await waitForLosslessRead(checkpoint,()=>fs.exists(file+'.ymccbak')))
        throw new Error('未找到小黄鸭配置，发现备份，请先确认原配置');
      const ls=await waitForLosslessRead(checkpoint,()=>resolveLs(checkpoint));
      if (ls.source==='primary'||ls.source==='steam') {
        await initializeLsSettings(file, checkpoint, ls.exe, gamePath, target);
        notifyLosslessScalingChanged();
        return ls;
      }
      throw new Error('未找到所选小黄鸭程序或配置不可用');
    }
    const before = await waitForLosslessRead(checkpoint, () => readLsSettingsDocument(file));
    if (matchLsProfile(before.profiles, gamePath)?.enabled) return;
    const approved:ProfileApproval=await confirmLsProfileRuntime(gamePath,checkpoint);
    const ls = await waitForLosslessRead(checkpoint, () => resolveLs(checkpoint));
    if(!ls.exe)throw new Error('未找到所选小黄鸭程序，请检查文件选择');
    const running = await waitForLosslessRead(checkpoint, () => proc.findExact(ls.exe)); checkpoint();
    if(approved.running!==running.found||(running.found&&
       (approved.pid!==running.pid||normalizeLsPath(approved.path)!==normalizeLsPath(ls.exe))))
      throw new Error('小黄鸭运行实例已变化，未写配置');
    // LS retains Settings.xml in memory (and may hold the file). Close it
    // normally before taking the fresh document, so its later save cannot
    // discard an import or make atomic replacement fail.
    let closedByUs = false;
    try {
      if (running.found) {
        if(approved.steamRecovery&&before.xml!==await waitForLosslessRead(checkpoint,()=>readLsSettingsDocument(file).then(r=>r.xml)))
          throw new Error('小黄鸭配置已变化，未关闭');
        await closeOriginalLossless(ls.exe, running.pid, checkpoint, approved);
        closedByUs = true;
      }
      await ensureLsProfileUnlocked(gamePath, ls.exe, 0, checkpoint, target,
        !approved.running&&ls.source==='steam');
      return ls;
    }
    finally {
      try {
        if (closedByUs && !checkpoint.signal?.aborted &&
            !(await waitForLosslessRead(checkpoint, () => proc.findExact(ls.exe))).found) {
          await ensureLsCompatibility(ls.exe,checkpoint);
          await launchOriginalLossless(ls.exe, checkpoint);
        }
      } finally { notifyLosslessScalingChanged(); }
    }
  });
}
async function ensureLsProfileUnlocked(gamePath: string, exe: string, attempt = 0, checkpoint: LosslessCheckpoint = () => {}, target?: LosslessReturnTarget, verifyAbsent=false): Promise<void> {
  checkpoint();
  const localAppData = await waitForLosslessRead(checkpoint, getLocalAppData);
  const settingsPath = joinPath(
    localAppData,
    'Lossless Scaling',
    'Settings.xml'
  );

  if (!(await waitForLosslessRead(checkpoint, () => fs.exists(settingsPath)))) {
    throw new Error(
      '未找到 Lossless Scaling 配置文件（' +
        settingsPath +
        '），请先手动启动一次 Lossless Scaling。'
    );
  }

  const {xml: original, profiles} = await waitForLosslessRead(checkpoint, () => readLsSettingsDocument(settingsPath)); checkpoint();

  if (!original.includes('</Settings>') || !original.includes('</GameProfiles>'))
    throw new Error('Settings.xml 格式异常，已保留原文件和备份');
  if (typeof DOMParser !== 'undefined') {
    const document = new DOMParser().parseFromString(original, 'application/xml');
    if (document.querySelector('parsererror')) throw new Error('Settings.xml 无效，已保留原文件和备份');
  }

  let xml = original;
  const title = basename(gamePath);
  const existing = matchLsProfile(profiles, gamePath);
  if (existing) {
    // Re-enable only this game's setting. Preserve its custom scaling options
    // and the rest of the document when the switch is turned on again.
    if (existing.enabled) return;
    const block = existing.block.replace(/<AutoScale>\s*(?:true|false)\s*<\/AutoScale>/,
      '<AutoScale>true</AutoScale>').replace(/<Path>[\s\S]*?<\/Path>/,
      () => `<Path>${xmlEscape(gamePath)}</Path>`);
    xml = original.slice(0, existing.start) + block + original.slice(existing.end);
  } else {
    // LS can save compact XML. Match the closing tag, including its existing
    // line indent, so removing the last EXE still allows a later explicit ON.
    const ending = /(?:\r?\n[ \t]*)?<\/GameProfiles>/.exec(xml);
    if (!ending) throw new Error('Settings.xml 格式异常：找不到 </GameProfiles>');
    const newline=xml.includes('\r\n')?'\r\n':'\n';
    const generation = await initialFrameGeneration(exe, checkpoint);
    const hdr = await initialLsHdr(checkpoint, gamePath, target);
    checkpoint();
    xml = xml.slice(0, ending.index) + newline + buildProfileXml(title, gamePath, hdr, generation, checkpoint.yOptions).replace(/\n/g,newline) +
      (ending[0].startsWith('<')?newline:'') + xml.slice(ending.index);
  }
  if (xml === original) return;
  // Steam can start LS independently while we read version/HDR for a new EXE.
  if(verifyAbsent)await requireLsAbsent(checkpoint);
  // LS itself may have saved while we prepared the profile. Retry from its
  // newer document instead of intentionally overwriting an observed change.
  if (await waitForLosslessRead(checkpoint, () => readLsSettingsText(settingsPath)) !== original) {
    if (attempt >= 2) throw new Error('Lossless Scaling 配置正在变化，请稍后重试');
    return ensureLsProfileUnlocked(gamePath, exe, attempt + 1, checkpoint, target, verifyAbsent);
  }
  await writeLsSettingsTransaction(settingsPath, original, xml, checkpoint);
}

// ───────────────────────── 一键插帧（写 XML → 启动 LS） ─────────────────────────

// 检查 Settings.xml 是否已存在此游戏的 Profile（避免重复写）
export async function hasLsProfile(gamePath: string): Promise<boolean> {
  try {
    const localAppData = await getLocalAppData();
    const settingsPath = joinPath(
      localAppData,
      'Lossless Scaling',
      'Settings.xml'
    );
    if (!(await fs.exists(settingsPath))) return false;
    const {profiles} = await readLsSettingsDocument(settingsPath);
    return !!matchLsProfile(profiles, gamePath);
  } catch {
    return false;
  }
}

export async function oneClickFrameGen(
  gamePath: string,
  checkpoint: LosslessCheckpoint = () => {},
  gameTarget?: LosslessReturnTarget,
): Promise<LsResolve> {
  const choice=captureLsFileChoice().value;
  const deadline=Date.now()+40000;
  const check=bindLosslessCheckpoint(Object.assign(()=>{
    checkpoint();
    if(captureLsFileChoice().value!==choice)throw new Error('文件选择已变化，请重新启用');
    if(Date.now()>=deadline)throw new Error('小黄鸭自愈总预算已到，未追加重试');
  },
    {signal:checkpoint.signal,permit:checkpoint.permit,yOptions:checkpoint.yOptions}));
  let result=await oneClickFrameGenAttempt(gamePath,check,gameTarget,0);check();
  // Exactly one recovery retry, only after exit of the failed exact instance.
  if(result.activation?.ok!==true&&result.activation?.scalingTimedOut===true&&result.activation.failureResetClosed){
    invalidateLosslessRuntime();
    const failedSteam=result.source==='steam'||result.usedLocalFallback;
    const preferLocal=choice==='auto'&&!!failedSteam&&
      await waitForLosslessRead(check,()=>fs.exists(LS_PRIMARY));
    result=await oneClickFrameGenAttempt(gamePath,check,gameTarget,1,preferLocal);check();
    if(preferLocal&&result.source==='primary')result.usedLocalFallback=true;
    if(result.activation)result.activation.retryCount=1;
  }
  return result;
}
async function oneClickFrameGenAttempt(
  gamePath:string,checkpoint:LosslessCheckpoint & {permit:LosslessPermit},gameTarget:LosslessReturnTarget|undefined,retryAttempt:number,preferLocal=false,
):Promise<LsResolve> {
  checkpoint();
  await prepareLsSettingsAccess(checkpoint);
  // Templates only seed new EXEs. A failed read is not a missing profile.
  const file = await waitForLosslessRead(checkpoint, getLsSettingsPath);
  const existing = await waitForLosslessRead(checkpoint, () => fs.exists(file))
    ? matchLsProfile((await waitForLosslessRead(checkpoint, () => readLsSettingsDocument(file))).profiles, gamePath)
    : null;
  const already = existing?.enabled === true;
  let prepared:LsResolve|undefined;
  if (!already) prepared=await prepareLsProfile(gamePath, checkpoint, gameTarget);

  // Never scan twice and launch a different executable than the one used to seed this profile.
  let ls = prepared??await waitForLosslessRead(checkpoint, () => resolveLs(checkpoint,'launch',
    preferLocal?'ymcc':captureLsFileChoice().value)); checkpoint();
  if(prepared){
    const live=await waitForLosslessRead(checkpoint,readLosslessRuntime);
    if(!live.known||(live.running&&normalizeLsPath(live.path)!==normalizeLsPath(ls.exe)))
      throw new Error('小黄鸭运行实例已变化，请重新启用');
  }
  if(!ls.exe)throw new Error('未找到所选小黄鸭程序，请检查文件选择');

  // Only an explicit no-create receipt permits a different executable.
  // Timeout, conflicting instance or lost identity is NOT proof of absence.
  let launchReceipt;
  try {
    if(ls.source!=='runtime')await prepareLosslessLaunch(ls.exe,checkpoint);
    launchReceipt=await launchOriginalLossless(ls.exe,checkpoint);
  } catch(error) {
    checkpoint();
    if(!(error instanceof LosslessNotStarted)||ls.source!=='steam'||captureLsFileChoice().value!=='auto')throw error;
    invalidateLosslessRuntime();
    const fallback=await waitForLosslessRead(checkpoint,()=>resolveLs(checkpoint,'launch','ymcc'));
    if(fallback.source!=='primary')throw error;
    ls={...fallback,usedLocalFallback:true};
    await prepareLosslessLaunch(ls.exe,checkpoint);
    launchReceipt=await launchOriginalLossless(ls.exe,checkpoint);
  }
  let found = await waitForLosslessRead(checkpoint, () => proc.findExact(ls.exe)); checkpoint();
  if (!found.found) {
    const waitScript = `$ErrorActionPreference='Stop'
for($attempt=0;$attempt -lt 20;$attempt++){
 $ready=@(Get-Process -Name 'LosslessScaling' -ErrorAction SilentlyContinue|Where-Object{try{$_.Path -ieq ${psQuoted(ls.exe)}}catch{$false}})
 if($ready.Count -eq 1){exit 0}
 Start-Sleep -Milliseconds 100
}
throw '小黄鸭进程尚未就绪，原开启动作不重发'`;
    const ready = await waitForLosslessRead(checkpoint, () => shell.run('powershell', ['-NoProfile','-NonInteractive','-EncodedCommand',encodeLosslessScript(waitScript)], 3500)); checkpoint();
    if (ready.exitCode !== 0) throw new Error('小黄鸭启动结果未确认，不自动重发');
    found = await waitForLosslessRead(checkpoint, () => proc.findExact(ls.exe)); checkpoint();
  }
  let activation:LosslessActivation|undefined;
  if (found.found) {
    const identity = await waitForLosslessRead(checkpoint, () => proc.identity(found.pid)); checkpoint();
    if (identity.valid && identity.processCreated && normalizeLsPath(identity.path || '') === normalizeLsPath(ls.exe)) {
      const session={gamePath:normalizeLsPath(gamePath),exe:normalizeLsPath(ls.exe),pid:found.pid,processCreated:identity.processCreated};
      const createdHere=launchReceipt.started&&launchReceipt.pid===found.pid&&launchReceipt.processCreated===identity.processCreated;
      // Reusing an unreadable external process does not transfer its ownership.
      if(createdHere)losslessSession=session;
      const file = await waitForLosslessRead(checkpoint, getLsSettingsPath);
      const configured = parseLsProfiles(await waitForLosslessRead(checkpoint, () => fs.readTextFile(file, 2 * 1024 * 1024)));
      checkpoint();
      const target=matchLsProfile(configured,gamePath);
      // The original profile remains the owner. Duplicate profile titles cannot
      // prove which active profile a native receipt belongs to, so do not toggle.
      if(target?.enabled&&configured.filter(item=>item.title===target.title).length===1){
        // PID is optional admission from YMCC's existing target, never a game
        // classification requirement. Path-only callers pin their foreground
        // process/window in native before the first Invoke.
        const supplied=gameTarget!==undefined;
        if(!supplied||(gameTarget.pid&&gameTarget.processCreated&&normalizeLsPath(gameTarget.path)===normalizeLsPath(gamePath))){
          const gameIdentity=supplied?{gamePid:gameTarget.pid,gameProcessCreated:gameTarget.processCreated}:{};
          try { activation=await losslessRuntime.ensureScaling({exe:ls.exe,pid:found.pid,processCreated:identity.processCreated,
            gamePath,...gameIdentity,profileTitle:target.title,reapply:true,refreshWindow:true,resetOnFailure:false,retryAttempt},checkpoint.permit.wire); }
          catch (error) {
            activation={ok:false,enabled:null,invoked:false,pending:true,cancelled:false,reason:'scaling-state-unavailable'};
            // IPC timeout is independent of the blocked UIA owner. Terminate
            // only its original exact identity, then the wrapper can retry once.
            const timeout=error as {code?:unknown;command?:unknown}|null;
            if(timeout?.code==='IPC_TIMEOUT'&&timeout.command==='lossless.ensureScaling'){
              activation.scalingTimedOut=true;activation.reason='scaling-ipc-timeout';
              checkpoint();
              try {const reset=await losslessRuntime.resetFailed({exe:ls.exe,pid:found.pid,processCreated:identity.processCreated,retryAttempt},checkpoint.permit.wire);
                activation={...activation,failureResetRequested:true,failureResetAttempted:reset.failureResetAttempted,failureResetTerminated:reset.failureResetTerminated,failureResetClosed:reset.failureResetClosed,failureResetReason:reset.failureResetReason};}
              catch {activation.failureResetRequested=true;activation.failureResetReason='failure-reset-unavailable';}
            }
          }
          if(activation.failureResetClosed&&losslessSession?.pid===session.pid&&losslessSession.processCreated===session.processCreated)losslessSession=null;
          checkpoint();
          if(activation.ok&&activation.enabled===true)losslessSession=session;
        }else activation={ok:false,enabled:null,invoked:false,pending:false,cancelled:false,reason:'game-identity-unavailable'};
      }
    }
  }
  notifyLosslessScalingChanged();
  return { exe: ls.exe, source: ls.source, usedLocalFallback:ls.usedLocalFallback, alreadyHadProfile: already, activation };
}

// ───────────────────────── OptiScaler 一键安装/卸载 ─────────────────────────
// 复用 detectForegroundGame 识别到的 exe 真实路径 -> dirname 作为游戏目录，
// 调用 YeManTdpCtl.exe optiscaler 命令族（纯文件复制，不依赖 OptiScalerClient.exe）。
// 安装前自动备份被覆盖的原文件到 %APPDATA%/YeManCC/optiscaler_backups/。

const TDPCTL_EXE_OPTI = 'C:\\SOFT\\YeMan\\PowerControl\\pawnio\\YeManTdpCtl.exe';
let optiCtlExeCache: string | null | undefined;

// A complete release/test package keeps PowerControl beside YeManCC. Resolve
// that local copy first so an exported test build does not accidentally call
// the older controller from the installed product. Production still falls
// back to the canonical C:\\SOFT\\YeMan path.
async function resolveOptiCtlExe(): Promise<string> {
  if (optiCtlExeCache) return optiCtlExeCache;
  const candidates = [TDPCTL_EXE_OPTI];
  try {
    const powerControlDir = await app.powerControlDir();
    if (powerControlDir) candidates.unshift(joinPath(powerControlDir, 'pawnio', 'YeManTdpCtl.exe'));
  } catch {
    /* older shells use the canonical production path */
  }
  for (const candidate of candidates) {
    if (await fs.exists(candidate).catch(() => false)) {
      optiCtlExeCache = candidate;
      return candidate;
    }
  }
  return TDPCTL_EXE_OPTI;
}

export function dirnameOf(p: string): string {
  const i = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
  return i <= 0 ? p : p.slice(0, i);
}

// 查询游戏目录是否已注入 OptiScaler（dxgi.dll 哈希匹配缓存 OptiScaler.dll）
export interface OptiStatus {
  ok: boolean;
  installed: boolean;
  reason?: string;
  msgs?: string[];
  source?: string;
  version?: string;
  backend?: OptiBackend | null;
  availableBackends?: OptiBackend[];
}

export type OptiBackend = 'fsr' | 'xess';
export type OptiAction = OptiBackend | 'client' | 'uninstall' | 'help';

export interface OptiAnalysis {
  ok: boolean;
  gameDir?: string;
  api?: 'dx11' | 'dx12' | 'vulkan' | 'unknown' | string;
  engine?: 'unity' | 'unreal' | 're' | 'unknown' | string;
  features?: string[];
  evidence?: string[];
  existing?: string[];
  availableBackends?: OptiBackend[];
  recommendedBackend?: OptiBackend | null;
  reasons?: string[];
  source?: string;
  version?: string;
  missing?: string[];
  warnings?: string[];
  antiCheat?: boolean;
  scanComplete?: boolean;
}

function parseOptiBackend(value: unknown): OptiBackend | null {
  return value === 'fsr' || value === 'xess' ? value : null;
}

type OptiReadPermit = Pick<NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>, 'wire' | 'current'>;

async function runOptiRead(action: 'status' | 'analyze', gameDir: string, permit: OptiReadPermit | null) {
  const retired = '电源或页面状态已变化，本次 OptiScaler 检查已取消';
  if (!permit?.current()) throw new Error(retired);
  const executable = await resolveOptiCtlExe();
  if (!permit.current()) throw new Error(retired);
  const { powerScope: [expectedPowerGeneration, expectedPowerSuspendSerial, expectedPowerNotificationSequence],
    powerPublicationRevision: expectedPowerPublicationRevision } = permit.wire;
  try {
    const result = await shell.run(executable, ['optiscaler', action, gameDir], 20000, undefined, {
      expectedPowerGeneration, expectedPowerSuspendSerial, expectedPowerNotificationSequence, expectedPowerPublicationRevision,
    });
    if (!permit.current()) throw new Error(retired);
    return result;
  } catch (error) {
    if (!permit.current()) throw new Error(retired);
    throw error;
  }
}

export async function optiscalerStatus(gamePath: string, permit: OptiReadPermit | null = captureSharedPowerPublicationPermit()): Promise<OptiStatus> {
  const gameDir = dirnameOf(gamePath);
  try {
    const r = await runOptiRead('status', gameDir, permit);
    const txt = (r.stdout || '').trim();
    if (!txt) return { ok: false, installed: false, msgs: [(r.stderr || 'OptiScaler 状态读取无输出').trim()] };
    const obj = JSON.parse(txt);
    return {
      ok: r.exitCode === 0 && obj?.ok === true,
      installed: !!obj?.installed,
      reason: typeof obj?.reason === 'string' ? obj.reason : undefined,
      msgs: Array.isArray(obj?.msgs) ? obj.msgs.map(String) : undefined,
      source: typeof obj?.source === 'string' ? obj.source : undefined,
      version: typeof obj?.version === 'string' ? obj.version : undefined,
      backend: parseOptiBackend(obj?.backend),
      availableBackends: Array.isArray(obj?.available_backends)
        ? obj.available_backends.map(parseOptiBackend).filter((v): v is OptiBackend => !!v)
        : undefined,
    };
  } catch (error) {
    return { ok: false, installed: false, msgs: [permit?.current() ? '无法启动 YeManTdpCtl.exe 读取 OptiScaler 状态' : (error as Error).message] };
  }
}

export async function optiscalerAnalyze(gamePath: string, permit: OptiReadPermit): Promise<OptiAnalysis> {
  const gameDir = dirnameOf(gamePath);
  try {
    const r = await runOptiRead('analyze', gameDir, permit);
    const txt = (r.stdout || '').trim();
    if (!txt) return { ok: false, missing: [(r.stderr || 'OptiScaler 分析无输出').trim()] };
    const obj = JSON.parse(txt);
    return {
      ok: r.exitCode === 0 && obj?.ok === true,
      gameDir: typeof obj?.game_dir === 'string' ? obj.game_dir : gameDir,
      api: typeof obj?.api === 'string' ? obj.api : 'unknown',
      engine: typeof obj?.engine === 'string' ? obj.engine : 'unknown',
      features: Array.isArray(obj?.features) ? obj.features.map(String) : [],
      evidence: Array.isArray(obj?.evidence) ? obj.evidence.map(String) : [],
      existing: Array.isArray(obj?.existing) ? obj.existing.map(String) : [],
      availableBackends: Array.isArray(obj?.available_backends)
        ? obj.available_backends.map(parseOptiBackend).filter((v): v is OptiBackend => !!v)
        : [],
      recommendedBackend: parseOptiBackend(obj?.recommended_backend),
      reasons: Array.isArray(obj?.reasons) ? obj.reasons.map(String) : [],
      source: typeof obj?.source === 'string' ? obj.source : undefined,
      version: typeof obj?.version === 'string' ? obj.version : undefined,
      missing: [
        ...(Array.isArray(obj?.missing) ? obj.missing.map(String) : []),
        ...(Array.isArray(obj?.msgs) ? obj.msgs.map(String) : []),
        ...((r.exitCode !== 0 || obj?.ok !== true) && !obj?.missing?.length && !obj?.msgs?.length
          ? [(r.stderr || `OptiScaler 分析失败（退出码 ${r.exitCode}）`).trim()] : []),
      ],
      warnings: Array.isArray(obj?.warnings) ? obj.warnings.map(String) : [],
      antiCheat: obj?.anti_cheat === true,
      scanComplete: obj?.scan_complete === true,
    };
  } catch (e) {
    return { ok: false, missing: [(e as Error).message] };
  }
}

export interface OptiResult {
  ok: boolean;
  msgs?: string[];
  via?: string;
  source?: string;
  version?: string;
  written?: number;
  removed?: number;
  restored?: number;
  backend?: OptiBackend;
  analysis?: OptiAnalysis;
  warnings?: string[];
  antiCheat?: boolean;
  clientSyncMessage?: string;
  clientSyncStatus?: string;
}

// uninstall=true 卸载（还原原文件），false 安装。安装时 backend 必须由界面
// 明确选择或传入 auto；后端选择会同时写入 OptiScaler.ini。
export async function oneClickOptiScaler(
  gamePath: string,
  uninstall: boolean,
  backend: OptiBackend | 'auto' = 'auto',
  options: { acknowledgeAntiCheatRisk?: boolean; power?: TaskPower; linkClient?: boolean } = {},
): Promise<OptiResult> {
  const gameDir = dirnameOf(gamePath);
  const sub = uninstall ? 'uninstall' : 'install';
  try {
    const power = options.power ?? captureTaskBatchPower();
    power.check();
    if (power.publicationRevision === undefined) throw new Error('电源状态未确认，未提交 OPT 文件操作');
    const args = ['optiscaler', sub, gameDir];
    // Snapshot the UI preference for this transaction. Unlinked installs use the
    // existing local backup path, never a new OPT card. Restore still needs the EXE.
    const linkClient = options.linkClient !== false;
    let sharedBackup = false;
    if (!uninstall && linkClient) {
      // Only the confirmed import reaches this step. The native owner resolves
      // the selected EXE to the same card the custom game library uses.
      const receipt = await optiClient.prepareCatalog(power.powerScope, power.publicationRevision, gamePath);
      power.check();
      if (receipt.status === 'prepared') sharedBackup = true;
      else if (receipt.status !== 'unavailable') {
        const message = receipt.status === 'running' ? '请先退出 OPT 客户端' :
          receipt.status === 'busy' ? 'OPT 游戏列表正忙，请稍后重试' : '未能确认 OPT 游戏卡片，请检查游戏路径或重复卡片';
        return { ok: false, msgs: [message + '；游戏文件未修改。'] };
      }
    }
    if (!uninstall) {
      args.push('--backend', backend);
      if (options.acknowledgeAntiCheatRisk === true) args.push('--acknowledge-anticheat-risk');
    }
    if (sharedBackup || uninstall || !linkClient) {
      const state = await proc.running(['OptiscalerClient']);
      if (state?.OptiscalerClient !== false) return { ok: false, msgs: ['请先确认 OPT 客户端已退出；游戏文件未修改。'] };
      if (sharedBackup || uninstall) args.push('--game-exe', gamePath);
    }
    const controller = await resolveOptiCtlExe();
    power.check();
    const r = await optiClient.mutate(controller, args, power.powerScope, power.publicationRevision);
    power.check();
    const txt = (r.stdout || '').trim();
    const fallbackMessages = (r.stderr || '').trim().split(/\r?\n/).filter(line => line.trim()).slice(0, 3);
    const failureMessages = fallbackMessages.length ? fallbackMessages : [`OptiScaler 操作失败（退出码 ${r.exitCode}）`];
    if (!txt) {
      return { ok: false, msgs: r.exitCode !== 0 ? failureMessages : fallbackMessages.length ? fallbackMessages : ['无输出'] };
    }
    let obj;
    try { obj = JSON.parse(txt); }
    catch (error) {
      if (r.exitCode !== 0) return { ok: false, msgs: failureMessages };
      throw error;
    }
    const ok = r.exitCode === 0 && obj?.ok === true;
    const messages: string[] = Array.isArray(obj?.msgs) ? obj.msgs.map(String).filter((msg: string) => msg.trim()) : [];
    const result: OptiResult = {
      ok,
      msgs: !ok && !messages.length ? failureMessages : messages,
      via: obj.via,
      source: obj.source,
      version: obj.version,
      written: obj.written,
      removed: obj.removed,
      restored: obj.restored,
      backend: parseOptiBackend(obj?.backend) || undefined,
      analysis: obj?.analysis,
      antiCheat: obj?.anti_cheat === true || obj?.analysis?.anti_cheat === true,
      warnings: Array.isArray(obj?.warnings) ? obj.warnings.map(String) : [],
    };
    if (result.ok) {
      if (!linkClient) {
        result.clientSyncMessage = 'OPT 客户端联动已关闭，未同步游戏。';
        return result;
      }
      if (!sharedBackup && !uninstall) {
        result.clientSyncMessage = '未找到 OPT 客户端，本次使用 YMCC 备份。';
        return result;
      }
      // The client also recognizes an INI as an installation marker. On restore,
      // an original OPT install may remain, so do not blindly mark it uninstalled.
      let installed = !uninstall;
      if (uninstall) {
        try { installed = await fs.exists(joinPath(gameDir, "OptiScaler.ini")); }
        catch {
          power.check();
          result.clientSyncMessage = "还原已完成，但无法确认现存 OPT 状态；客户端登记未更新，请重新扫描。";
          result.clientSyncStatus = "error";
          return result;
        }
      }
      const sync = await syncOptiClientGame(gamePath, installed, uninstall ? undefined : result.version,
        'existing', power);
      power.check();
      result.clientSyncMessage = sync.message;
      result.clientSyncStatus = sync.status;
    }
    return result;
  } catch (e) {
    return { ok: false, msgs: [(e as Error).message] };
  }
}

// 打开前沿原低速owner补库，再同步安装登记；运行中的客户端仍避让。
export const OPTISCALER_CLIENT_DIR = 'C:\\SOFT\\OptiscalerClient';
export const OPTISCALER_CLIENT_EXE = 'C:\\SOFT\\OptiscalerClient\\OptiscalerClient.exe';
export const OPTISCALER_CLIENT_URL = 'https://github.com/Optiscaler-Client/Optiscaler-Client/releases';
// Child exit code from runLibraryOptiStartupEntrypoint, forwarded by prepareCatalog.
const OPTI_CATALOG_SCAN_UNAVAILABLE = 22;
const OPTI_CATALOG_STEAM_ONLY = 23;

export async function optiConsoleInstalled(): Promise<boolean> {
  return fs.exists(OPTISCALER_CLIENT_EXE).catch(() => false);
}

// Share repeated clicks within the same admission. Keep catalog preparation
// serial across sleep transitions and retain only the latest waiting click.
interface OptiConsoleOpenRequest {
  power: TaskPower;
  result: Promise<string>;
  resolve: (notice: string) => void;
  reject: (reason: unknown) => void;
}
let optiConsoleOpening: OptiConsoleOpenRequest | undefined;
let optiConsoleWaiting: OptiConsoleOpenRequest | undefined;
const optiOpenRetired = () => new Error('电源状态已变化，未确认打开 OPT 客户端');

function startOptiConsoleOpen(request: OptiConsoleOpenRequest): void {
  optiConsoleOpening = request;
  const { power } = request;
  const task = (async () => {
    power.check();
    let preparationNotice = '';
    let prepared: Awaited<ReturnType<typeof optiClient.prepareCatalog>>;
    try { prepared = await optiClient.prepareCatalog(power.powerScope, power.publicationRevision); }
    catch { prepared = {status:'error'}; }
    power.check();
    if (prepared?.status === 'cancelled') throw new Error('游戏库准备已取消');
    if (prepared?.status === 'busy') throw new Error('游戏库正在补齐，请等待当前打开请求完成');
    if (prepared?.status === 'unavailable') throw new Error('无法确认 OPT 客户端运行状态，请稍后重试');
    const runningNotice = (focused = false) => `${focused ? '已切回 OPT 客户端' : 'OPT 客户端正在运行，可切换到现有窗口'}，游戏库补齐已暂缓；请正常关闭后从 YMCC 再次打开。`;
    if (prepared?.status === 'running') return runningNotice(prepared.focused);
    if (prepared?.status !== 'prepared') preparationNotice = prepared?.exitCode === OPTI_CATALOG_SCAN_UNAVAILABLE
      ? '自定义游戏库尚无可用的扫描结果，本次未补齐游戏。'
      : prepared?.exitCode === OPTI_CATALOG_STEAM_ONLY
        ? '已同步 Steam 原生游戏，其他游戏待游戏库扫描后补齐。'
        : '游戏库补齐未完成，关闭客户端后可从 YMCC 再次打开重试。';
    const sync = await flushOptiClientGames(power);
    power.check();
    // Observe again after the asynchronous flush. Unknown state cannot grant
    // another launch, including when preparation failed against an older host.
    const observed = await proc.running(['OptiscalerClient']);
    power.check();
    const running = observed?.OptiscalerClient;
    if (running === true) return [runningNotice(), sync.message].filter(Boolean).join('\n');
    if (running !== false) throw new Error('无法确认 OPT 客户端运行状态，请稍后重试');
    if (!await executePowerScoped(OPTISCALER_CLIENT_EXE, [], undefined, power)) throw new Error('OPT 客户端启动请求失败');
    return [preparationNotice, sync.message].filter(Boolean).join('\n');
  })();
  const finish = () => {
    optiConsoleOpening = undefined;
    const waiting = optiConsoleWaiting;
    optiConsoleWaiting = undefined;
    if (waiting) startOptiConsoleOpen(waiting);
  };
  void task.then(notice => { finish(); request.resolve(notice); }, error => { finish(); request.reject(error); });
}

export function openOptiConsole(): Promise<string> {
  let power: TaskPower;
  try {
    const captured = captureTaskBatchPower(undefined, optiOpenRetired);
    if (captured.publicationRevision === undefined) throw optiOpenRetired();
    power = { ...captured, check() {
      captured.check();
      if (captureTaskBatchPower(undefined, optiOpenRetired).publicationRevision !== captured.publicationRevision) throw optiOpenRetired();
    } };
  } catch (error) { return Promise.reject(error); }
  const existing = optiConsoleWaiting ?? optiConsoleOpening;
  if (existing?.power.publicationRevision === power.publicationRevision) {
    try { existing.power.check(); return existing.result; } catch { /* the original admission retired */ }
  }
  let resolve!: OptiConsoleOpenRequest['resolve'];
  let reject!: OptiConsoleOpenRequest['reject'];
  const result = new Promise<string>((accept, fail) => { resolve = accept; reject = fail; });
  const request = { power, result, resolve, reject };
  if (optiConsoleOpening) {
    optiConsoleWaiting?.reject(optiOpenRetired());
    optiConsoleWaiting = request;
  } else startOptiConsoleOpen(request);
  return result;
}

// Original YMCC owner for LS imports, starts and stops. The console calls this
// owner; it never writes LS settings or creates a second control path.
const losslessListeners = new Set<() => void>();
const losslessDocuments=new Map<string,{revision:number;admission:string;task:Promise<LosslessGameState>}>();
function publishLosslessScalingChanged():void {for(const listener of [...losslessListeners]){try{listener();}catch{}}}
subscribeLosslessRuntime(()=>{losslessDocuments.clear();publishLosslessScalingChanged();});
export function onLosslessScalingChanged(listener: () => void): () => void {
  losslessListeners.add(listener); return () => { losslessListeners.delete(listener); };
}
function notifyLosslessScalingChanged(): void {
  invalidateLosslessRuntime();losslessDocuments.clear();publishLosslessScalingChanged();
}
function psQuoted(value: string): string { return "'" + value.replace(/'/g, "''") + "'"; }
function encodeLosslessScript(script: string): string {
  const bytes = new Uint8Array(script.length * 2);
  for (let i = 0; i < script.length; i++) { const code = script.charCodeAt(i); bytes[2*i] = code & 255; bytes[2*i+1] = code >> 8; }
  return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
}
class LosslessNotStarted extends Error {}
async function launchOriginalLossless(executable: string, checkpoint: LosslessCheckpoint & {permit:LosslessPermit}): Promise<{started:boolean;pid:number;processCreated:string}> {
  checkpoint();
  // The original game Profile/AutoScale remains responsible for scaling.
  // Fixed native arguments replace the old unhandled -path/-auto CLI request.
  const result = await losslessRuntime.ensureRunning(executable,checkpoint.permit.wire); checkpoint();
  if (!result.ok) {
    const message='YMCC 小黄鸭启动请求失败：'+result.reason+
      (result.win32Error?'（Windows '+result.win32Error+'）':'')+'；未自动重发';
    if(result.started===false&&result.reused===false&&result.pid===0&&
       (result.reason==='invalid-executable'||result.reason==='create-process-failed'))
      throw new LosslessNotStarted(message);
    throw new Error(message);
  }
  return result;
}
async function closeOriginalLossless(executable: string, pid: number, original: LosslessCheckpoint, approved?:ProfileApproval): Promise<void> {
  const checkpoint = bindLosslessCheckpoint(original);
  const identity = await waitForLosslessRead(checkpoint, () => proc.identity(pid)); checkpoint();
  if (!identity.valid || !identity.processCreated || (approved && identity.processCreated !== approved.processCreated) ||
      normalizeLsPath(identity.path || '') !== normalizeLsPath(executable)) throw new Error('小黄鸭进程身份已变化，未关闭');
  if (approved) {
    if(approved.steamRecovery){
      const idle=await steamIdleProbe(approved,checkpoint);
      if(!idle&&approved.steamRecovery!=='confirmed')throw new Error('小黄鸭状态已变化，未关闭');
      invalidateLosslessRuntime();
    }
    // A newer observer receipt can revoke the idle proof while findExact or
    // identity is pending. Never use the previous button for the new session.
    const latest = await waitForLosslessRead(checkpoint,readLosslessRuntime);
    checkpoint();
    if (!latest.known || !latest.running || latest.pid !== pid || latest.processCreated !== identity.processCreated ||
        normalizeLsPath(latest.path) !== normalizeLsPath(executable) || (approved.steamRecovery&&latest.readable
          ? !idleLsButton(latest.button)
          : latest.readable !== approved.readable || latest.button !== approved.button || latest.status !== approved.status ||
            (!!approved.steamRecovery&&latest.reason!==approved.reason)))
      throw new Error('小黄鸭状态已变化，未关闭');
  }
  // One asynchronous WM_CLOSE to the exact WPF main window, including hidden
  // and taskbar-less windows. Never show/activate it or force-kill the process.
  const script = `$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)
$OutputEncoding=[Console]::OutputEncoding
# YMCC_LOSSLESS_CLOSE: PID + process creation time + path, held on one handle.
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class YmccLosslessClose {
 delegate bool WindowVisitor(IntPtr window,IntPtr state);
 [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr OpenProcess(uint rights,bool inherit,uint pid);
 [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool QueryFullProcessImageName(IntPtr handle,uint flags,StringBuilder image,ref uint size);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetProcessTimes(IntPtr handle,out long created,out long exited,out long kernel,out long user);
 [DllImport("kernel32.dll",SetLastError=true)] static extern uint WaitForSingleObject(IntPtr handle,uint timeout);
 [DllImport("kernel32.dll")] static extern uint GetCurrentProcessId();
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool ProcessIdToSessionId(uint pid,out uint session);
 [DllImport("user32.dll",SetLastError=true)] static extern bool EnumWindows(WindowVisitor visitor,IntPtr state);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window,out uint pid);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr window,StringBuilder title,int size);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr window,StringBuilder name,int size);
 [DllImport("user32.dll",SetLastError=true)] static extern bool PostMessage(IntPtr window,uint message,IntPtr wparam,IntPtr lparam);
 static bool IsMain(IntPtr window,uint expected) {
  uint pid;GetWindowThreadProcessId(window,out pid);if(pid!=expected)return false;
  var title=new StringBuilder(512);var name=new StringBuilder(512);
  GetWindowText(window,title,title.Capacity);GetClassName(window,name,name.Capacity);
  return title.ToString()=="Lossless Scaling" && name.ToString().StartsWith("HwndWrapper[LosslessScaling;",StringComparison.Ordinal);
 }
 public static void Close(uint pid,string expectedPath,ulong expectedCreated) {
  var handle=OpenProcess(0x00101000,false,pid);
  if(handle==IntPtr.Zero)throw new Win32Exception(Marshal.GetLastWin32Error(),"小黄鸭进程不可读，未关闭");
  try {
   if(WaitForSingleObject(handle,0)==0)return;
   var image=new StringBuilder(32768);uint size=(uint)image.Capacity;long created,exited,kernel,user;uint session,currentSession;
   if(!QueryFullProcessImageName(handle,0,image,ref size) || !GetProcessTimes(handle,out created,out exited,out kernel,out user) ||
      !ProcessIdToSessionId(pid,out session) || !ProcessIdToSessionId(GetCurrentProcessId(),out currentSession) ||
      session!=currentSession || (ulong)created!=expectedCreated || !String.Equals(image.ToString(),expectedPath,StringComparison.OrdinalIgnoreCase))
    throw new InvalidOperationException("小黄鸭进程身份已变化，未关闭");
   IntPtr main=IntPtr.Zero;int count=0;bool output=false;
   WindowVisitor visitor=delegate(IntPtr window,IntPtr state){
    uint owner;GetWindowThreadProcessId(window,out owner);
    if(owner!=pid)return true;
    if(IsMain(window,pid)){main=window;count++;}
    else {
     var cls=new StringBuilder(512);
     if(GetClassName(window,cls,cls.Capacity)==0 || cls.ToString()=="LosslessScaling")output=true;
    }
    return true;
   };
   if(!EnumWindows(visitor,IntPtr.Zero))throw new Win32Exception(Marshal.GetLastWin32Error());
   GC.KeepAlive(visitor);
   if(output && ${approved?.steamRecovery?'true':'false'})throw new InvalidOperationException("小黄鸭输出窗口仍在，未关闭");
   if(count!=1)throw new InvalidOperationException("小黄鸭主窗口未唯一确认；未显示窗口、未重复关闭");
   if(WaitForSingleObject(handle,0)==0)return;
   if(!IsMain(main,pid))throw new InvalidOperationException("小黄鸭窗口已变化，未关闭");
   if(!PostMessage(main,0x0010,IntPtr.Zero,IntPtr.Zero))throw new Win32Exception(Marshal.GetLastWin32Error(),"小黄鸭关闭请求被拒绝");
   // Wait on the original instance, including its final settings save.
   uint wait=WaitForSingleObject(handle,8000);
   if(wait==258)throw new TimeoutException("等待小黄鸭退出超时，请检查是否已缩到托盘。未强制结束进程，未写入配置。");
   if(wait!=0)throw new Win32Exception(Marshal.GetLastWin32Error(),"无法确认小黄鸭退出，未写入配置");
  } finally {CloseHandle(handle);}
 }
}
"@
[YmccLosslessClose]::Close([uint32]${pid},${psQuoted(executable)},[uint64]${psQuoted(identity.processCreated)})`;

  const { powerScope: [expectedPowerGeneration, expectedPowerSuspendSerial, expectedPowerNotificationSequence],
    powerPublicationRevision: expectedPowerPublicationRevision } = checkpoint.permit.wire;
  checkpoint();
  const result = await shell.run('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodeLosslessScript(script)], 12000, undefined, {
    expectedPowerGeneration, expectedPowerSuspendSerial, expectedPowerNotificationSequence, expectedPowerPublicationRevision,
  }); checkpoint();
  if (result.exitCode !== 0) throw new Error((result.stderr || result.stdout || '小黄鸭正常退出失败').trim().slice(0, 600));
  // A signaled process handle proves exit. Its PID and creation time can
  // remain queryable while another observer still holds the process object.
}
// Explicit ownership of a command sent by this YMCC process, bound to the
// exact LS process. It is never restored from a saved preference or a timeout.
let losslessSession: {gamePath:string;exe:string;pid:number;processCreated:string} | null = null;
export interface LosslessGameState {
  settingsPath: string; xml: string; profile: LsProfile | null;
  /** Actual Scale-button receipt only; null is unreadable, not disabled. */
  enabled: boolean | null; running: boolean; reason: string;
  configuredEnabled: boolean; controlAvailable: boolean; pending?:boolean; phase?:'starting'|'stopping'|'removing';
}
// UI observation is optional evidence. The game configuration switch remains
// controllable in Xbox fullscreen even if LS's WPF window is not exposed to UIA.
export async function getLosslessGameState(gamePath:string,waitForEnabled?:boolean):Promise<LosslessGameState>{
  const operationKey = (state = getSharedPowerLifecycle()) => state?.known === true && !state.scopeReadbackPending
    ? sharedPowerOperationKey(state) : undefined;
  const retired = () => new Error('电源状态已变化，小黄鸭状态回读已结束');
  const admission = operationKey();
  if (admission === undefined) throw retired();
  const checkDocument = () => { if (operationKey() !== admission) throw retired(); };
  const reader=new AbortController();
  const revoke=()=>reader.abort(retired());
  const stop=onSharedPowerLifecycle(state=>{
    if(operationKey(state)!==admission)revoke();
  },{observeSuspendSerial:true,observeNotificationSequence:true});
  const checkAdmission:LosslessCheckpoint=()=>{
    if(operationKey()!==admission)revoke();
    reader.signal.throwIfAborted();
  };
  checkAdmission.signal=reader.signal;
  try {
    await waitForLosslessRead(checkAdmission,readLosslessRuntime);
    const document=await waitForLosslessRead(checkAdmission,()=>{
      const key=normalizeLsPath(gamePath),revision=losslessRuntimeRevision();
      const existing=losslessDocuments.get(key);
      if(admission!==undefined&&existing?.admission===admission&&existing.revision===revision)return existing.task;
      const task=readLosslessGameState(gamePath,waitForEnabled,checkDocument);
      if(admission!==undefined){
        losslessDocuments.set(key,{revision,admission,task});
        if(losslessDocuments.size>8)losslessDocuments.delete(losslessDocuments.keys().next().value!);
        void task.catch(()=>{if(losslessDocuments.get(key)?.task===task)losslessDocuments.delete(key);});
      }
      return task;
    });
    checkAdmission();
    return withLosslessAction(document);
  } finally {
    stop();
  }
}
function withLosslessAction(document:LosslessGameState):LosslessGameState{return losslessAction?{...document,pending:true,phase:losslessAction.action==='remove'?'removing':losslessAction.action==='on'?'starting':'stopping'}:{...document,pending:false};}
async function readLosslessGameState(gamePath: string, waitForEnabled: boolean | undefined, check: () => void): Promise<LosslessGameState> {
  check();
  const settingsPath = await getLsSettingsPath();
  check();
  const exists = await fs.exists(settingsPath);
  check();
  if (!exists) {
    const available = !!await initialLsExe(settingsPath, check);
    return {settingsPath,xml:'',profile:null,enabled:false,running:false,configuredEnabled:false,
      controlAvailable:available,reason:available?'':'所选小黄鸭程序或配置不可用'};
  }
  const {xml, profiles} = await readLsSettingsDocument(settingsPath);
  check();
  const profile = matchLsProfile(profiles, gamePath);
  const configuredEnabled = profile?.enabled === true;
  const runtime=await readLosslessRuntime();
  check();
  const base={settingsPath,xml,profile,configuredEnabled,controlAvailable:true};
  if(!runtime.known)return {...base,controlAvailable:false,enabled:null,running:runtime.running,reason:'小黄鸭运行实例未确认：'+runtime.reason};
  if(!runtime.running){
    const ls = await resolveLs(check,'observe');
    check();
    return {...base,controlAvailable:ls.source!=='none',enabled:false,running:false,reason:ls.source==='none'?'未找到所选小黄鸭程序，请检查文件选择':''};
  }
  if(!profile)return {...base,enabled:null,running:true,reason:'当前游戏未配置小黄鸭插帧'};
  // The native reader locates the exact WPF main window, including hidden
  // windows; Process.MainWindowHandle may identify a theme or output window.
  void waitForEnabled;
  try {
    const observed={ok:runtime.readable,button:runtime.button,status:runtime.status};
    if(!observed.ok)throw new Error('小黄鸭状态回读失败');
    const on = ['Unscale', 'Stop scaling', '停止缩放', '停止縮放', '取消缩放', '取消縮放', '无缩放', '無縮放'].includes(observed.button);
    const off = ['Scale', '缩放', '開始縮放', '开始缩放'].includes(observed.button);
    if (!on && !off) throw new Error('小黄鸭正在切换，未把未知状态当作关闭');
    if (!on) return {...base,enabled:false,running:true,reason:''};
    // AutoScale changes ActivatedProfile without selecting ProfileList. Only
    // the actual status receipt's third line names the active Profile. Missing
    // or ambiguous text stays unknown; the selected sidebar row proves nothing.
    const line = typeof observed.status === 'string' ? observed.status.split(/\r?\n/)[2]?.trim() : undefined;
    const separator = line?.search(/[:：]/) ?? -1;
    const receipt = separator >= 0 ? line!.slice(separator + 1).trim() : '';
    const active = receipt ? profiles.filter(item => ['"'+item.title+'"','“'+item.title+'”','«'+item.title+'»'].includes(receipt)) : [];
    if (active.length !== 1 || !active[0].path) throw new Error('小黄鸭实际处理的配置未确认');
    const paused=observed.status.split(/\r?\n/).filter(line=>line.trim()).length>3;
    if(paused)return {...base,enabled:null,running:true,reason:'小黄鸭缩放会话已暂停'};
    const enabled = normalizeLsPath(active[0].path) === normalizeLsPath(profile.path);
    return {...base,enabled,running:true,reason:enabled?'':'小黄鸭正在处理另一 EXE'};
  } catch {
    return {...base,enabled:null,running:true,reason:'当前游戏配置已读取；实际插帧状态暂不可读'};
  }
}
export async function stopLosslessScaling(gamePath: string, checkpoint: LosslessCheckpoint = () => {}): Promise<void> {
  return changeLosslessGameProfile(gamePath, false, checkpoint);
}
// Removing a game means removing its LS Profile/EXE association only. No game
// executable or LS program file is deleted. Stop the exact owned session before
// taking fresh XML, so LS cannot save its old in-memory association back later.
async function changeLosslessGameProfile(gamePath:string,remove:boolean,checkpoint:LosslessCheckpoint):Promise<void> {
  return withLsSettingsLock(async () => {
    await prepareLsSettingsAccess(checkpoint);
    const state = await waitForLosslessRead(checkpoint, () => getLosslessGameState(gamePath)); checkpoint();
    // Already absent means this game's toggle is off. Never close another
    // game's LS process just because it shares the same global settings file.
    const hasOwnedIntent = losslessSession?.gamePath === normalizeLsPath(gamePath);
    if(!remove&&state.profile?.enabled===false&&state.enabled!==true&&!hasOwnedIntent)return;
    if (!state.profile && (!state.running || !hasOwnedIntent)) return;
    if (state.running) {
      const ls = await waitForLosslessRead(checkpoint, () => resolveLs(checkpoint,'observe')); checkpoint();
      const found = await waitForLosslessRead(checkpoint, () => proc.findExact(ls.exe)); checkpoint();
      if (found.found) {
        const identity = await waitForLosslessRead(checkpoint, () => proc.identity(found.pid)); checkpoint();
        const owned = losslessSession && losslessSession.gamePath === normalizeLsPath(gamePath) &&
          losslessSession.exe === normalizeLsPath(ls.exe) && losslessSession.pid === found.pid &&
          losslessSession.processCreated === identity.processCreated;
        if (!state.profile && !owned) return;
        if ((state.enabled === null && !owned) || (state.enabled === false && state.reason.includes('另一 EXE')))
          throw new Error(state.reason || '小黄鸭会话所属游戏未确认，未关闭其它游戏');
        await closeOriginalLossless(ls.exe, found.pid, checkpoint);
      }
    }
    // LS has finished its last in-memory save. Take the fresh document and
    // disable AutoScale (preserving parameters), or remove only this EXE profile.
    const original = await waitForLosslessRead(checkpoint, () => readLsSettingsText(state.settingsPath)); checkpoint();
    const profile = matchLsProfile(parseLsProfiles(original), gamePath);
    if (!profile) { losslessSession = null; notifyLosslessScalingChanged(); return; }
    const disabled=remove?'':profile.block.replace(/(<AutoScale>\s*)true(\s*<\/AutoScale>)/,'$1false$2');
    const next=original.slice(0,profile.start)+disabled+original.slice(profile.end);
    if(next===original){losslessSession=null;notifyLosslessScalingChanged();return;}
    parseLsProfiles(next);
    await writeLsSettingsTransaction(state.settingsPath, original, next, checkpoint);
    losslessSession = null;
    notifyLosslessScalingChanged();
  });
}
export interface LosslessReturnTarget { pid:number; processCreated:string; path:string; }
export interface LosslessToggleResult { confirmed:boolean; runtimeConfirmed:boolean|null; notice:string; pending?:boolean; }
let losslessActionSerial=0;
let losslessActionQueue:Promise<unknown>=Promise.resolve();
type LosslessAction = 'on'|'off'|'remove';
let losslessAction:{key:string;action:LosslessAction;signal:AbortSignal;task:Promise<LosslessToggleResult>}|null=null;
function matchesLosslessScope(expected:SharedPowerWriteScope,current:SharedPowerWriteScope|null):boolean{
  return !!current&&expected.every((value,index)=>value===current[index]);
}
export function setLosslessScalingEnabled(gamePath:string,enabled:boolean,checkpoint:LosslessCheckpoint=()=>{},gameTarget?:LosslessReturnTarget):Promise<LosslessToggleResult>{
  return queueLosslessAction(gamePath,enabled?'on':'off',checkpoint,gameTarget,
    check=>applyLosslessScalingEnabled(gamePath,enabled,check,gameTarget));
}
export function removeLosslessGameProfile(gamePath:string,checkpoint:LosslessCheckpoint=()=>{},gameTarget?:LosslessReturnTarget):Promise<LosslessToggleResult>{
  return queueLosslessAction(gamePath,'remove',checkpoint,gameTarget,async check=>{
    await changeLosslessGameProfile(gamePath,true,check);check();
    const state=await waitForLosslessRead(check,()=>getLosslessGameState(gamePath));check();
    const confirmed=state.profile===null;
    return {confirmed,runtimeConfirmed:!state.running?false:null,notice:confirmed?'已解除此游戏的小黄鸭 EXE 绑定':'解除此游戏结果待确认，未自动重发',pending:false};
  });
}
function queueLosslessAction(gamePath:string,action:LosslessAction,checkpoint:LosslessCheckpoint,gameTarget:LosslessReturnTarget|undefined,
    run:(check:LosslessCheckpoint)=>Promise<LosslessToggleResult>):Promise<LosslessToggleResult>{
  const permit=checkpoint.permit??captureSharedPowerPublicationPermit();
  if(!permit?.current())return Promise.reject(new Error('系统电源状态尚未就绪，请在恢复后重试小黄鸭操作'));
  const key=JSON.stringify([normalizeLsPath(gamePath),action,gameTarget?.pid,gameTarget?.processCreated,checkpoint.yOptions,permit.operationKey,permit.wire.powerPublicationRevision]);
  if(losslessAction?.key===key&&!losslessAction.signal.aborted)return losslessAction.task;
  const offer=steamOffer;
  steamOffer=undefined;
  const serial=++losslessActionSerial;
  const owner=new AbortController();
  const revoke=()=>owner.abort(new Error('电源状态已变化，小黄鸭操作已结束，请重试'));
  const stop=onSharedPowerLifecycle(()=>{
    if(!permit.current())revoke();
  },{observeSuspendSerial:true,observeNotificationSequence:true,observePublicationRevision:true});
  const check:LosslessCheckpoint=()=>{
    if(!permit.current())revoke();
    owner.signal.throwIfAborted();
    if(serial!==losslessActionSerial)throw new Error('小黄鸭操作已被较新的开关请求替代');
    checkpoint();
  };
  if(action==='on'&&gameTarget?.pid&&gameTarget.processCreated&&normalizeLsPath(gameTarget.path)===normalizeLsPath(gamePath)){
    const age=offer?Date.now()-offer.at:-1;
    steamActions.set(owner.signal,{key,previous:offer?.key===key&&age>=1000&&age<=30000?offer:undefined});
  }
  check.signal=owner.signal;
  check.permit=permit;
  check.yOptions=checkpoint.yOptions;
  const task=losslessActionQueue.catch(()=>{}).then(()=>{check();notifyLosslessScalingChanged();return run(check);});
  losslessAction={key,action,signal:owner.signal,task};losslessActionQueue=task;
  void task.finally(()=>{stop();if(losslessAction?.task===task){losslessAction=null;notifyLosslessScalingChanged();}}).catch(()=>{});
  return task;
}
async function applyLosslessScalingEnabled(gamePath: string, enabled: boolean,
    checkpoint: LosslessCheckpoint = () => {}, gameTarget?: LosslessReturnTarget): Promise<LosslessToggleResult> {
  const launched = enabled ? await oneClickFrameGen(gamePath, checkpoint, gameTarget) : undefined;
  if (!enabled) await stopLosslessScaling(gamePath, checkpoint);
  // Normal operation observes once. Xbox fullscreen may hide UIAutomation;
  // Confirmation requires actual current-profile receipt; never infer FPS.
  const state = await waitForLosslessRead(checkpoint, () => getLosslessGameState(gamePath)); checkpoint();
  const confirmed = enabled ? launched?.activation?.ok===true&&launched.activation.enabled===true&&launched.activation.windowRefreshed===true&&state.running&&state.configuredEnabled&&state.enabled!==false : !state.configuredEnabled&&(!state.running||state.enabled===false||!state.profile);
  const runtimeConfirmed = enabled ? confirmed?true:!state.running||state.enabled===false?false:null : confirmed && !state.running ? false : null;
  // One explicit click may refresh the exact original game window once.
  // Native owns that bounded cycle; do not arm the legacy return/focus timer.
  notifyLosslessScalingChanged();
  const activationReason=launched?.activation?.reason||'';
  const reasons:Record<string,string>={
    'target-not-foreground':'游戏未回到前台，请切回游戏后再确认插帧状态',
    'scaling-state-unavailable':'程序已运行，本次缩放未确认；可切换回游戏一次后再试',
    'no-focus-automation-unavailable':'程序已运行，但后台控制通道不可用',
    'scaling-paused':'状态含暂停提示，实际缩放仍待确认；保留小黄鸭运行',
    'scaling-ipc-timeout':'缩放调用未返回，已进入有界自愈',
    'restart-stop-unconfirmed':'原缩放会话停止未获确认；没有继续切换',
    'another-profile-active':'小黄鸭正在处理其它配置；未切换其会话',
    'scaling-busy':'已有缩放请求正在执行',
    'scaling-pending':'缩放结果仍待确认',
    'window-refresh-context-changed':'窗口刷新前运行状态已变化',
    'window-refresh-input-unavailable':'无法确认用户输入状态，未刷新窗口',
    'window-refresh-target-changed':'原游戏已不在前台，未刷新窗口',
    'window-refresh-cancelled':'用户操作或前台已变化，本次窗口刷新已停止',
    'window-refresh-create-failed':'原生窗口刷新通道未创建',
    'window-refresh-activation-denied':'系统未允许窗口刷新，请手动呼出 YMCC 后返回游戏',
    'window-refresh-return-unconfirmed':'返回原游戏未获确认，请手动返回游戏',
    'window-refresh-cleanup-unconfirmed':'窗口刷新清理未获确认',
    'window-foreground-request-denied':'系统未接受游戏前台请求，画面效果待确认',
    'window-frame-request-denied':'系统未接受原生窗口框架刷新请求，画面效果待确认',
    'window-redraw-request-denied':'系统未接受原生重绘请求，画面效果待确认',
    'window-refresh-budget-unavailable':'本次准备耗时过长，未追加窗口刷新',
  };
  const activationNotice='；'+(reasons[activationReason]||'缩放结果未确认')+'；实际插帧状态待确认';
  const reset=launched?.activation;
  const resetNotice=reset?.failureResetRequested
    ? reset.failureResetClosed?'本次缩放未成功，已清理小黄鸭进程；游戏配置已保留，再点一次即可重试'
      :'本次缩放未成功，强制结束小黄鸭未获确认；本次操作已结束，可再次尝试' : '';
  const notice = resetNotice || (!confirmed ? enabled&&state.configuredEnabled&&state.running?`当前游戏配置已开启${activationNotice}`:`小黄鸭${enabled?'开启':'关闭'}结果待确认，不自动重发` : enabled
    ? `当前游戏缩放请求已应用${launched?.activation?.restarted?'（已重建本次会话）':''}${launched?.activation?.windowRefreshed?'；已提交游戏前台请求':''}；画面效果以游戏为准`
    : !state.running ? '当前游戏小黄鸭插帧已关闭，游戏参数已保留' : '当前游戏自动缩放已关闭，游戏参数已保留');
  const retryNotice=reset?.retryCount===1?'（已自动重试 1 次）':'';
  const preservedNotice=enabled&&!confirmed&&state.running&&!reset?.scalingTimedOut?'；已保留小黄鸭运行，本次不自动重试':'';
  const fallbackNotice=launched?.usedLocalFallback?'；本次已改用 YMCC 版':'';
  return {confirmed,runtimeConfirmed,notice:notice+retryNotice+preservedNotice+fallbackNotice,pending:false};
}
