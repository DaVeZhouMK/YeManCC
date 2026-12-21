import fs from 'node:fs';
import {transformSync} from 'esbuild';
const js = fs.readFileSync('native/steam_live.js', 'utf8').trimEnd();
// MSVC limits an individual literal to ~16 KiB. Preserve exact script bytes
// with adjacent raw literals; never split a UTF-8 code point or add JS whitespace.
if (js.includes(')YMSTEAM"')) throw Error('Steam script collides with raw-literal delimiter');
function literals(source) {
  const chunks=[];let chunk='',bytes=0;
  for(const character of source){const size=Buffer.byteLength(character);if(bytes+size>8192){chunks.push(chunk);chunk='';bytes=0;}chunk+=character;bytes+=size;}
  if(chunk)chunks.push(chunk);
  return chunks.map(c=>'R"YMSTEAM('+c+')YMSTEAM"').join('\n');
}
// Generate the small mode expression from the SAME source. Frequent read-only
// mode requests must not send/parse the sleep, controller and settings bodies.
const prefixEnd=js.indexOf('    const checkAccount =');
const modeStart=js.indexOf('    // UI mode is process-wide');
const modeEnd=js.indexOf('    // Steam sleep captures',modeStart);
const footerStart=js.lastIndexOf('  } catch (error) {');
if(!(prefixEnd>0&&modeStart>prefixEnd&&modeEnd>modeStart&&footerStart>modeEnd))throw Error('Steam mode source boundaries changed');
const modeSource=js.slice(0,prefixEnd)+js.slice(modeStart,modeEnd)+js.slice(footerStart);
// Keep the expression live during transformation and emit only its value.
const modeAssignment='globalThis.__ymccModeExpression=';
const transformed=transformSync(modeAssignment+modeSource,{
  loader:'js',charset:'utf8',legalComments:'none',minifyWhitespace:true,minifyIdentifiers:true,
}).code.trimEnd();
if(!transformed.startsWith(modeAssignment)||!transformed.endsWith(';'))throw Error('Unexpected Steam mode transform output');
const mode='('+transformed.slice(modeAssignment.length,-1)+')';
if(mode.includes(')YMSTEAM"'))throw Error('Steam mode script collides with raw-literal delimiter');
const modePacket=JSON.stringify({id:1,method:'Runtime.evaluate',params:{awaitPromise:true,
  expression:mode+'('+JSON.stringify({operation:'ui.mode.get'})+')',returnByValue:true}});
const modePacketPrefix=modePacket.slice(0,-2)+',"timeout":';
const accountEnd=js.indexOf('    // Approved bounded repair:',prefixEnd);
const lightStart=js.indexOf("    if (request.operation === 'input.gamepadLease') {",js.indexOf('    checkAccount();',accountEnd));
const lightEnd=js.indexOf("    if (request.operation === 'diagnostics.apps.api.read') {",lightStart);
if(!(accountEnd>prefixEnd&&lightStart>accountEnd&&lightEnd>lightStart&&footerStart>lightEnd))throw Error('Steam light gamepad source boundaries changed');
const repairStart=js.indexOf('    // Decky 4 writes its marker BEFORE');
if(!(repairStart>0&&repairStart<prefixEnd))throw Error('Steam repair source boundary changed');
const light=js.slice(0,repairStart)+js.slice(prefixEnd,accountEnd)+'    checkAccount();\n'+js.slice(lightStart,lightEnd)+"    fail('unsupported-light-gamepad-operation');\n"+js.slice(footerStart);
if(modePacketPrefix.includes(')YMSTEAM"')) throw Error('Steam mode packet collides with raw-literal delimiter');
const output='// Generated from steam_live.js; do not edit. Adjacent literals avoid MSVC C2026.\n#pragma once\nnamespace ymcc::steamlive {\ninline constexpr const char kScript[] =\n'+literals(js)+';\ninline constexpr const char kUiModeScript[] =\n'+literals(mode)+';\ninline constexpr const char kLightGamepadScript[] =\n'+literals(light)+';\ninline constexpr const char kUiModePacketPrefix[] =\n'+literals(modePacketPrefix)+';\n}\n';
const file='native/steam_live_script.h';
if(process.argv.includes('--check')){
  if(!fs.existsSync(file)||fs.readFileSync(file,'utf8')!==output)throw Error('Steam live script embed is stale');
  console.log('Steam live script embed OK (full='+Buffer.byteLength(js)+' mode='+Buffer.byteLength(mode)+' bytes)');
}else fs.writeFileSync(file,output);
