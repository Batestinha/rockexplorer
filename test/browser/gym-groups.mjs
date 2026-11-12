import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import {chromium} from 'playwright-core';
const server=await createServer({root:fileURLToPath(new URL('.',import.meta.url)),configFile:false,server:{host:'127.0.0.1',port:0,fs:{allow:[fileURLToPath(new URL('../..',import.meta.url))]}}});
let browser;
try{
 await server.listen();browser=await chromium.launch({headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:1000,height:800}}),errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto(server.resolvedUrls.local[0]+'gym-groups.html');
 await page.locator('canvas.maplibregl-canvas').waitFor();
 await page.waitForFunction(()=>window.gymMap?.getLayer('rockexplorer-gym-groups'));
 const map=await page.evaluateHandle(()=>window.gymMap);
 await map.evaluate(map=>new Promise(resolve=>map.loaded()?resolve():map.once('idle',resolve)));
 const group=await map.evaluate(map=>map.queryRenderedFeatures({layers:['rockexplorer-gym-groups']}).map(feature=>({properties:feature.properties,geometry:feature.geometry})));
 assert.equal(group.length,1);assert.equal(group[0].properties.count,2);
 const click=async coordinate=>{const p=await map.evaluate((map,coordinate)=>{const p=map.project(coordinate),b=map.getCanvas().getBoundingClientRect();return {x:b.left+p.x,y:b.top+p.y};},coordinate);await page.mouse.click(p.x,p.y);};
 await click(group[0].geometry.coordinates);
 await page.waitForFunction(()=>window.gymMap.getZoom()>=13&&!window.gymMap.isMoving()&&window.gymMap.queryRenderedFeatures({layers:['rockexplorer-gym-groups']}).length===0);
 assert.equal(await map.evaluate(map=>map.getZoom()),13);
 assert.equal(await map.evaluate(map=>map.queryRenderedFeatures({layers:['rockexplorer-gym-groups']}).length),0);
 await click([-9,38]);await page.getByLabel('Selected gym').filter({hasText:'a'}).waitFor();
 const artwork=await page.evaluate(async root=>{
  const {loadPlaceArtwork,placeMarkerImage}=await import(root+'/map/place-artwork.ts');const {gymGroupMarkerImage}=await import(root+'/map/gym-group-artwork.ts');
  const {protectionGearGeometry:g}=await import(root+'/map/protection-gear.ts');await loadPlaceArtwork();
  const base=placeMarkerImage('CLIMBING_FACILITY'),group=gymGroupMarkerImage(22);let changed=0,outside=0;
  for(let i=0;i<base.data.length;i+=4)if(group.data.slice(i,i+4).some((v,c)=>v!==base.data[i+c])){
    changed++;const x=(i/4%base.width)/6,y=Math.floor(i/4/base.width)/6;if(Math.abs(x-g.cx)>g.width/2+.5||Math.abs(y-g.cy)>g.height/2+.5)outside++;
  }const sample=4*(27*6*group.width+4*6);return {changed,outside,badgePixel:Array.from(group.data.slice(sample,sample+4))};
 },'/@fs'+fileURLToPath(new URL('../../src',import.meta.url)));
 assert(artwork.changed>1000);assert.equal(artwork.outside,0);assert.deepEqual(artwork.badgePixel,[255,255,255,255]);assert.deepEqual(errors,[]);
 console.log('Gym count artwork, group expansion, and individual pin selection passed in the browser.');
}finally{await browser?.close();await server.close();}
