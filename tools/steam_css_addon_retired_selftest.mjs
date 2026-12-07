import assert from 'node:assert/strict';import fs from 'node:fs';
const source=fs.readFileSync('src/bridge/yeman.ts','utf8');
const definitions=source.slice(source.indexOf('export const STEAM_ADDONS ='),source.indexOf('export type SteamAddonKey'));
const native=fs.readFileSync('native/main.cpp','utf8');
const appearance=fs.readFileSync('PowerControl/steam-appearance.ps1','utf8');
const store=fs.readFileSync('native/steam_linked_config.h','utf8');
const cases=[
 [/key: 'steamscale'/.test(definitions),'fixed scale'], [/key: 'steamcheat'/.test(definitions),'fixed cheat'],
 [!(/CSS|steamcss/i.test(definitions)),'CSS is not a fixed linked program'],
 [store.includes('L"CssLoader-Standalone-Headless.exe"'),'native CSS identity'],
 [store.includes('!cssBackend(exe)'),'native validation excludes CSS'],
 [store.includes('!validExe(record.exe)')&&store.includes('record.state = Presence::Present'),'read validates before publishing row'],
 [native.includes('cssGuard.linkFile = POWER_CONTROL_DIR + L"\\\\steam-appearance\\\\backend.path";'),'native dedicated state'],
 [!native.includes('L"\\\\YeManSteam\\\\CssLoader-Standalone-Headless.txt"'),'no native legacy CSS launch path'],
 [appearance.includes("$script:LinkFile=Join-Path $PSScriptRoot 'steam-appearance\\backend.path'"),'script dedicated state'],
 [!appearance.includes('YeManSteam\\CssLoader-Standalone-Headless.txt'),'no script legacy CSS launch path'],
];
for(const [pass,label] of cases)assert(pass,label);
console.log(JSON.stringify({ok:true,passed:cases.length,realProcessActions:0,scope:'native store, fixed definitions and appearance path source contracts; actual file behavior is covered by steam_linked_config_selftest.cpp'}));
