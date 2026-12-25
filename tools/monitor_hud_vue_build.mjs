// Reuse production Vue SFCs in the existing Decky plugin; not a second HUD.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {createRequire} from 'node:module';
// Compile the same presentation slots as YMCC without reading Steam's localStorage.
export function deckyHudTemplate(root, req=createRequire(path.join(root,'package.json'))) {
 const compiler={exports:{}};
 const source=fs.readFileSync(path.join(root,'src/locale/compiler.ts'),'utf8');
 const js=req('esbuild').transformSync(source,{loader:'ts',format:'cjs'}).code;
 new Function('require','module',js)(req,compiler);
 return (source,id)=>(compiler.exports.localizedTemplate(source,id)||source)
   .replaceAll("from '@/locale/render'","from '../../decky-plugin/src/language'");
}
export function monitorHudVuePlugin(root) {
 let localize;
 const {parse,compileScript,compileStyle}=createRequire(path.join(root,'package.json'))('vue/compiler-sfc');
 return {name:'ymcc-shared-hud-vue',setup(build){
  const decky=build.initialOptions.entryPoints?.some(entry=>typeof entry==='string'&&entry.replaceAll('\\','/').endsWith('decky-plugin/src/index.tsx'));
  localize ??= decky ? deckyHudTemplate(root) : source=>source;
  // Shared AppIcon assets must use the same inline bytes in every consumer.
  build.onLoad({filter:/\.(?:png|svg)$/},args=>({contents:fs.readFileSync(args.path),loader:'dataurl'}));
  build.onResolve({filter:/^@\//},args=>({path:path.resolve(root,'src',args.path.slice(2)+(/\.[a-z]+$/i.test(args.path)?'':'.ts'))}));
  build.onLoad({filter:/\.vue$/},args=>{
   const {descriptor}=parse(localize(fs.readFileSync(args.path,'utf8'),args.path),{filename:args.path});
   const id='ymcc-hud-'+crypto.createHash('sha256').update(path.relative(root,args.path).replaceAll('\\','/')).digest('hex').slice(0,12);
   const script=compileScript(descriptor,{id,inlineTemplate:true});
   const css=descriptor.styles.map(style=>{const compiled=compileStyle({source:style.content,filename:args.path,id:'data-v-'+id,scoped:style.scoped});if(compiled.errors.length)throw compiled.errors[0];return compiled.code}).join('\n');
   return {loader:'ts',resolveDir:path.dirname(args.path),contents:script.content.replace(/export default /,'const __component = ')+
    '\n__component.__scopeId='+JSON.stringify('data-v-'+id)+';__component.__ymccHudCss='+JSON.stringify(css)+';export default __component;'};
  });
 }};
}
