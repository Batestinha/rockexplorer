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
  // Gyms share the one group marker (user, 2026-11-12): a count on a white disc ringed by discipline.
  const {groupMarkerImage}=await import(root+'/map/group-artwork.ts');const {DISCIPLINE_COLORS}=await import(root+'/map/discipline-mix.ts');
  const group=groupMarkerImage(22,0,{BOULDERING:12,SPORT:12,TRAD:0,UNKNOWN:0});
  const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
  const count=hex=>{const [r,g,b]=rgb(hex);let n=0;for(let i=0;i<group.data.length;i+=4)if(Math.abs(group.data[i]-r)<8&&Math.abs(group.data[i+1]-g)<8&&Math.abs(group.data[i+2]-b)<8&&group.data[i+3]>240)n++;return n;};
  return {bouldering:count(DISCIPLINE_COLORS.BOULDERING),sport:count(DISCIPLINE_COLORS.SPORT),trad:count(DISCIPLINE_COLORS.TRAD)};
 },'/@fs'+fileURLToPath(new URL('../../src',import.meta.url)));
 assert(artwork.bouldering>500&&artwork.sport>500,JSON.stringify(artwork));assert.equal(artwork.trad,0);assert.deepEqual(errors,[]);
 console.log('Gym group discipline ring, group expansion, and individual pin selection passed in the browser.');
}finally{await browser?.close();await server.close();}
