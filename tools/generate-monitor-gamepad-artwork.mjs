// Developer tool: rasterize the exact, existing controller diagrams for the native
// overlay. The product does not launch a browser or reparse SVG to draw input.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const root=path.resolve(import.meta.dirname,'..');
const input=fs.readFileSync(path.join(root,'src/bridge/controllerDiagramData.json'));
const legionInput=fs.readFileSync(path.join(root,'native/monitor_gamepad_legion_go_s.json'));
const models={...JSON.parse(input),legion_go_s:JSON.parse(legionInput)};
const inputHash=createHash('sha256').update(input).digest('hex');
const escapes=s=>String(s).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;');
function artwork(persona){
const model=models[persona], {width,height,nodes,fillColor}=model;
const controls=['a','b','x','y','lb','rb','lt','rt','back','start','leftThumb','rightThumb','dpadUp','dpadDown','dpadLeft','dpadRight',persona==='steamdeck'?'steam':'guide'];
const size=360,scale=size/width,atlasW=512;
const esc=escapes;
function markup(node,patch={},children=node.children.map(x=>markup(x)).join('')){
 if(node.tag==='fragment')return children;
 if(node.tag==='text')return esc(node.text);
 return '<'+node.tag+Object.entries({...node.attrs,...patch}).map(([k,v])=>' '+k+'="'+esc(v)+'"').join('')+'>'+children+'</'+node.tag+'>';
}
const neutral=nodes.filter(node=>node.stick==null&&!node.visibleFor).map(node=>markup(node,node.availabilityFor?{opacity:.22}:{})).join('');
const tiles=[];let col=0,row=Math.ceil(height*scale)+2,rowHeight=0;
function tile(paint,box){
 const [left,top,w,h]=box;
 const x=Math.floor(left*scale)-2,y=Math.floor(top*scale)-2;
 const tw=Math.ceil((left+w)*scale)+2-x,th=Math.ceil((top+h)*scale)+2-y;
 if(col+tw>atlasW){row+=rowHeight+1;col=0;rowHeight=0;}
 const tx=col,ty=row;col+=tw+1;rowHeight=Math.max(rowHeight,th);
 tiles.push({tx,ty,tw,th,x,y,paint});
}
function paintControl(node,code,stroke='none'){
 return markup(node,node.fillFor?.includes(code)?{fill:fillColor,stroke}:{},
   node.children.map(child=>paintControl(child,code,child.stick!=null?'currentColor':(node.stick!=null?child.attrs.stroke??'currentColor':'none'))).join(''));
}
for(const code of controls){
 const stick=code==='leftThumb'?0:code==='rightThumb'?1:null;
 const node=stick===null?nodes.find(n=>n.fillFor?.includes(code)):nodes.find(n=>n.stick===stick);
 if(!node&&code==='guide'&&!model.controls.some(c=>c.code===code)){
  // Keep the fixed sprite indices when the artwork omits the Guide indicator.
  tile('',[0,0,0,0]);continue;
 }
 if(!node)throw Error('Missing geometry: '+persona+' '+code);
 // Shared shapes light for each of their original keys. Keep the original
 // vector bounds and palette, including the Deck's grouped sticks and D-pad.
 const boxes=model.controls.filter(c=>(node.fillFor??[code]).includes(c.code)).map(c=>c.box);
 const left=Math.min(...boxes.map(b=>b[0])),top=Math.min(...boxes.map(b=>b[1]));
 const right=Math.max(...boxes.map(b=>b[0]+b[2])),bottom=Math.max(...boxes.map(b=>b[1]+b[3]));
 tile(paintControl(node,code,stick===null?'none':'currentColor'),[left,top,right-left,bottom-top]);
}
for(const i of [0,1]){
 const node=nodes.find(n=>n.stick===i), control=model.controls.find(c=>c.stick===i);
 tile(markup(node),control.box);
}
const oemControls=model.controls.filter(c=>c.backIndex!=null).sort((a,b)=>a.backIndex-b.backIndex);
for(const {code,box} of oemControls){
 const group=nodes.filter(n=>n.availabilityFor===code);
 if(!group.length)throw Error('Missing existing rear slot: '+persona+' '+code);
 tile(group.map(n=>markup(n,n.fillFor?.includes(code)?{fill:n.activeFill??fillColor}:{},
    n.children.map(c=>markup(c,c.fillFor?.includes(code)?{fill:c.activeFill??fillColor}:{})).join(''))).join(''),box);
}
const extra=['capture','quick','touchpad','microphone'].map(code=>{
 const node=nodes.find(n=>n.fillFor?.includes(code));
 const control=model.controls.find(c=>c.code===code);
 if(!node||!control)return -1;
 const index=tiles.length;
 tile(markup(node,{fill:fillColor}),control.box);
 return index;
});
const padCodes=persona==='steamdeck'?['leftTouchpad','rightTouchpad']:persona==='ps5'?['touchpad']:[];
const pads=padCodes.map(code=>{
 const control=model.controls.find(c=>c.code===code);
 if(!control)throw Error('Missing pad bounds: '+code);
 let sprite=extra[2];
 if(persona==='steamdeck'){
  const group=nodes.find(n=>n.children?.some(child=>child.fillFor?.includes(code)));
  if(!group)throw Error('Missing pad artwork: '+code);
  sprite=tiles.length;
  tile(markup(group,{},group.children.map(child=>markup(child,child.fillFor?.includes(code)?{fill:child.activeFill??fillColor}:{})).join('')),control.box);
 }
 return [sprite,...control.box.map(n=>Math.round(n*scale))];
});
const travel=nodes.find(n=>n.stick===0).travel.map(v=>v*scale);
const layer=(x,y,w,h,view,contents)=>'<svg x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" viewBox="'+view+'" preserveAspectRatio="none">'+contents+'</svg>';
const atlasH=row+rowHeight+1;
const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+atlasW+'" height="'+atlasH+'" fill="none" color="#d1d6dc">'
 +layer(0,0,size,Math.ceil(height*scale),'0 0 '+width+' '+(Math.ceil(height*scale)/scale),neutral)
 +tiles.map(t=>layer(t.tx,t.ty,t.tw,t.th,[t.x,t.y,t.tw,t.th].map(n=>n/scale).join(' '),t.paint)).join('')+'</svg>';
const meta=tiles.map(t=>'    {'+[t.tx,t.ty,t.tw,t.th,t.x,t.y].join(',')+'}').join(',\n');
const body='inline constexpr int width='+size+', height='+Math.ceil(height*scale)+';\ninline constexpr double travelX='+travel[0].toFixed(4)+', travelY='+travel[1].toFixed(4)+';\ninline constexpr int extra[]{'+extra.join(',')+'};\n'+(pads.length?'inline constexpr int touch[][5]{'+pads.map(p=>'{'+p.join(',')+'}').join(',')+'};\n':'')+'inline constexpr Sprite sprites[]{\n'+meta+'\n};\n';
for(const t of tiles)if(t.tx<0||t.ty<Math.ceil(height*scale)||t.tw<=0||t.th<=0||t.tx+t.tw>atlasW||t.ty+t.th>atlasH)
 throw Error('Sprite outside atlas: '+persona);
return {persona,svg,atlasW,atlasH,body,sprites:tiles.length};
}
const outputs=['xbox','steamdeck','ps5','legion_go_s'].map(artwork);
const dest=path.join(root,'native');
const workspace=path.resolve('G:/YeManCC-Work');
const scratchParent=path.join(workspace,'Temp');
const headerPath=path.join(dest,'monitor_gamepad_artwork.generated.h');
const header='#pragma once\n// Generated by tools/generate-monitor-gamepad-artwork.mjs from controllerDiagramData.json and monitor_gamepad_legion_go_s.json.\n// Diagram catalog SHA-256: '+inputHash+'\n// Legion Go S SHA-256: '+createHash('sha256').update(legionInput).digest('hex')+'\nnamespace ymcc::monitorgamepad::artwork {\nstruct Sprite {int tx,ty,w,h,x,y;};\ninline constexpr int guide=16, neutralStick=17, rear=19, capture=23;\n'+outputs.map(({persona,body})=>persona==='xbox'?body:'namespace '+persona+' {\n'+body+'}\n').join('')+'}\n';
function verifyDir(dir){
 const rel=path.relative(workspace,dir);
 if(!rel||path.isAbsolute(rel)||rel==='..'||rel.startsWith('..'+path.sep))throw Error('Artwork paths must stay inside G:/YeManCC-Work');
 for(let cursor=dir;;cursor=path.dirname(cursor)){
  const stat=fs.lstatSync(cursor);
  if(!stat.isDirectory()||stat.isSymbolicLink()||path.relative(cursor,fs.realpathSync.native(cursor)))throw Error('Redirected artwork directory: '+cursor);
  if(!path.relative(workspace,cursor))break;
 }
}
function verifyOutput(file){
 const stat=fs.lstatSync(file,{throwIfNoEntry:false});
 if(stat&&(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||path.relative(file,fs.realpathSync.native(file))))throw Error('Redirected artwork file: '+file);
}
function verifyPng(image,atlasW,atlasH){
 if(image.length<33||image.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||image.readUInt32BE(8)!==13||
    image.toString('ascii',12,16)!=='IHDR'||image.readUInt32BE(16)!==atlasW||image.readUInt32BE(20)!==atlasH||image[24]!==8||image[25]!==6)
  throw Error('Atlas must be 8-bit RGBA at the expected size');
}
verifyDir(dest);
verifyOutput(headerPath);
const args=process.argv.slice(2);
const verifyRaster=args.length===1&&args[0]==='--verify-raster';
const checkOnly=args.length===1&&args[0]==='--check';
const legionOnly=args.length===1&&args[0]==='--legion-go-s-only';
const deckOnly=args.length===1&&args[0]==='--steamdeck-only';
if(args.length&&!checkOnly&&!verifyRaster&&!legionOnly&&!deckOnly)throw Error('Usage: generate-monitor-gamepad-artwork.mjs [--check | --verify-raster | --legion-go-s-only | --steamdeck-only]');
if((checkOnly||verifyRaster)&&fs.readFileSync(headerPath,'utf8').replaceAll('\r\n','\n')!==header)
 throw Error('Generated sprite metadata does not match source geometry');
const result=[];
for(const {persona,svg,atlasW,atlasH,sprites} of outputs){
 const pngPath=path.join(dest,'monitor_gamepad_'+persona+'.png');
 verifyOutput(pngPath);
 if(checkOnly||(legionOnly&&persona!=='legion_go_s')||(deckOnly&&persona!=='steamdeck')){
  const image=fs.readFileSync(pngPath);verifyPng(image,atlasW,atlasH);
  result.push({persona,width:atlasW,height:atlasH,sprites,pngSha256:createHash('sha256').update(image).digest('hex')});
  continue;
 }
 verifyDir(scratchParent);
 const tmp=fs.mkdtempSync(path.join(scratchParent,'ymcc-pad-art-'));
 try{
  const html=path.join(tmp,'render.html');
  const uri='data:image/svg+xml;base64,'+Buffer.from(svg).toString('base64');
  fs.writeFileSync(html,'<!doctype html><body><script>const i=new Image();i.onload=()=>{const c=document.createElement("canvas");c.width=i.width;c.height=i.height;c.getContext("2d").drawImage(i,0,0);document.body.textContent=c.toDataURL()};i.src='+JSON.stringify(uri)+'</script>',{flag:'wx'});
  const edge=process.env.YMCC_EDGE_EXE??'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!['TEMP','TMP','TMPDIR'].includes(key.toUpperCase())));
  Object.assign(env,{TEMP:tmp,TMP:tmp,TMPDIR:tmp});
  const run=spawnSync(edge,['--headless','--disable-gpu','--no-first-run','--disable-background-networking','--disable-crash-reporter','--disable-breakpad','--no-proxy-server','--user-data-dir='+path.join(tmp,'profile'),'--disk-cache-dir='+path.join(tmp,'cache'),'--virtual-time-budget=4000','--dump-dom',pathToFileURL(html).href],{cwd:tmp,env,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:4*1024*1024});
  const encoded=run.stdout?.match(/<body>data:image\/png;base64,([\w+/=]+)<\/body>/)?.[1];
  if(run.error||run.status!==0||!encoded)throw Error(run.error??run.stderr??'No atlas raster');
  const image=Buffer.from(encoded,'base64');verifyPng(image,atlasW,atlasH);
  verifyDir(dest);verifyOutput(pngPath);verifyOutput(headerPath);
  if(verifyRaster){
   const checkedIn=fs.readFileSync(pngPath);verifyPng(checkedIn,atlasW,atlasH);
   if(!image.equals(checkedIn))throw Error('Raster differs from the existing asset: '+persona);
  }else fs.writeFileSync(pngPath,image);
  result.push({persona,width:atlasW,height:atlasH,sprites,pngSha256:createHash('sha256').update(image).digest('hex')});
 }finally{
  verifyDir(tmp);
  if(path.relative(scratchParent,path.dirname(tmp))||!path.basename(tmp).startsWith('ymcc-pad-art-'))throw Error('Unexpected scratch root');
  fs.rmSync(tmp,{recursive:true});
 }
}
if(!checkOnly&&!verifyRaster)fs.writeFileSync(headerPath,header);
console.log(JSON.stringify({ok:true,exactRaster:verifyRaster,scope:checkOnly?'metadata, source and PNG headers':'rasterized existing controller geometry',sourceSha256:inputHash,atlases:result}));
