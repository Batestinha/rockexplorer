import tailwindcss from '@tailwindcss/vite';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import {chromium} from 'playwright-core';
const server=await createServer({root:fileURLToPath(new URL('.',import.meta.url)),configFile:false,plugins:[tailwindcss()],cacheDir:process.env.VITE_CACHE_DIR??'node_modules/.vite',server:{host:'127.0.0.1',port:0,fs:{allow:[fileURLToPath(new URL('../..',import.meta.url))]}}});
let browser;
try{
 await server.listen();browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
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
 await page.waitForFunction(()=>window.gymMap.getZoom()>16&&!window.gymMap.isMoving()&&window.gymMap.queryRenderedFeatures({layers:['rockexplorer-gym-groups']}).length===0);
 const openedZoom=await map.evaluate(map=>map.getZoom());assert(openedZoom>16);
 assert.equal(await map.evaluate(map=>map.queryRenderedFeatures({layers:['rockexplorer-gym-groups']}).length),0);
 await click([-9,38]);await page.getByLabel('Selected gym').filter({hasText:'a'}).waitFor();
 await page.waitForTimeout(500);assert.equal(await map.evaluate(map=>map.getZoom()),openedZoom,'Selecting a member must not undo cluster expansion');
 assert.equal(await map.evaluate(map=>map.queryRenderedFeatures({layers:['rockexplorer-gym-groups']}).length),0);
 const artwork=await page.evaluate(async root=>{
  // Gym groups keep the wall visible around a clear count and a full discipline ring.
  const {groupMarkerImage}=await import(root+'/map/group-artwork.ts');const {DISCIPLINE_COLORS}=await import(root+'/map/discipline-mix.ts');
  const group=groupMarkerImage(22,0,{BOULDERING:12,SPORT:12,TRAD:0,UNKNOWN:0},true);
  const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
  const count=hex=>{const [r,g,b]=rgb(hex);let n=0;for(let i=0;i<group.data.length;i+=4)if(Math.abs(group.data[i]-r)<8&&Math.abs(group.data[i+1]-g)<8&&Math.abs(group.data[i+2]-b)<8&&group.data[i+3]>240)n++;return n;};
  return {wall:count('#004e65'),yellow:count('#ffe02b'),pink:count('#ff498c'),ink:count('#073447'),bouldering:count(DISCIPLINE_COLORS.BOULDERING),sport:count(DISCIPLINE_COLORS.SPORT),trad:count(DISCIPLINE_COLORS.TRAD)};
 },'/@fs'+fileURLToPath(new URL('../../src',import.meta.url)));
 assert(artwork.wall>500&&artwork.yellow>100&&artwork.pink>100&&artwork.ink>150,JSON.stringify(artwork));
 assert(artwork.bouldering>500&&artwork.sport>500,JSON.stringify(artwork));assert.equal(artwork.trad,0);
 const discovery=await page.evaluate(async root=>{
  // User, 2026-11-13: search areas group as a plain magnifying glass; opportunities as a count ringed in amber with the ? badge.
  const {discoveryGroupImage,groupMarkerImage}=await import(root+'/map/group-artwork.ts');const {OPPORTUNITY_COLOR,SEARCH_LENS_COLOR}=await import(root+'/map/place-artwork.ts');
  const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
  const count=(image,hex)=>{const [r,g,b]=rgb(hex);let n=0;for(let i=0;i<image.data.length;i+=4)if(Math.abs(image.data[i]-r)<10&&Math.abs(image.data[i+1]-g)<10&&Math.abs(image.data[i+2]-b)<10&&image.data[i+3]>240)n++;return n;};
  const search=discoveryGroupImage('SEARCH_AREA','24',false),opportunity=discoveryGroupImage('OPPORTUNITY','86',false),selected=discoveryGroupImage('OPPORTUNITY','86',true);
  const small=discoveryGroupImage('OPPORTUNITY','1.2k',false,120),legacy=groupMarkerImage(0,86,{BOULDERING:0,SPORT:0,TRAD:0,UNKNOWN:24});
  return {searchLens:count(search,SEARCH_LENS_COLOR),searchAmber:count(search,OPPORTUNITY_COLOR),opportunityAmber:count(opportunity,OPPORTUNITY_COLOR),
    opportunityLens:count(opportunity,SEARCH_LENS_COLOR),navy:count(selected,'#102a43')-count(opportunity,'#102a43'),small:[small.width,small.height],
    legacySame:legacy.data.every((value,i)=>value===opportunity.data[i])};
 },'/@fs'+fileURLToPath(new URL('../../src',import.meta.url)));
 assert(discovery.searchLens>2000&&discovery.searchAmber===0,JSON.stringify(discovery));
 assert(discovery.opportunityAmber>2000&&discovery.opportunityLens===0,JSON.stringify(discovery));
 assert(discovery.navy>500,JSON.stringify(discovery));assert.deepEqual(discovery.small,[120,120]);assert(discovery.legacySame,JSON.stringify(discovery));
 assert.deepEqual(errors,[]);
 console.log('Gym group discipline ring, group expansion, individual pin selection and discovery group markers passed in the browser.');
}finally{await browser?.close();await server.close();}
