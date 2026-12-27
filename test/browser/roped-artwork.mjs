import tailwindcss from '@tailwindcss/vite';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import {chromium} from 'playwright-core';
const root=fileURLToPath(new URL('.',import.meta.url));
const server=await createServer({root,configFile:false,plugins:[tailwindcss()],...(process.env.VITE_CACHE_DIR?{cacheDir:process.env.VITE_CACHE_DIR}:{}),server:{host:'127.0.0.1',port:0,fs:{allow:[fileURLToPath(new URL('../..',import.meta.url))]}}});
let browser;
try{
 await server.listen();browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),headless:true,args:['--no-sandbox']});
 const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.goto(server.resolvedUrls.local[0]+'roped-artwork.html');
 const artwork=await page.evaluate(async moduleRoot=>{
  const {loadPlaceArtwork,placeArtworkPresentation,placeMarkerImage}=await import(moduleRoot+'/map/place-artwork.ts');
  await loadPlaceArtwork();
  const results={};
  for(const [base,variants] of [['CLIFF',['SPORT_ROUTE','TRAD_ROUTE','MIXED_ROUTE']],['CLIMBING_FACILITY',['GYM_BOULDERING','GYM_ROPED','GYM_MIXED']]]){
   const original=placeMarkerImage(base).data;
   if(!original.some(v=>v))throw Error('Empty '+base);
   for(const key of variants)results[key]=placeMarkerImage(key).data.every((v,i)=>v===original[i]);
  }
  return results;
 },'/@fs'+fileURLToPath(new URL('../../src',import.meta.url)));
 for(const [key,equal] of Object.entries(artwork))assert(equal,'Unexpected overlay on '+key);
 for(const style of ['SPORT','TRAD','MIXED','BOULDERING']){
  const icons=page.locator(`[data-discipline-icon="${style}"]`);
  assert.equal(await icons.count(),3);
  assert(await icons.evaluateAll(async nodes=>Promise.all(nodes.map(async n=>{
   const image=new Image();image.src=n.querySelector('image').href.baseVal;await image.decode();return image.naturalWidth>0;
  })).then(results=>results.every(Boolean))));
 }
 assert.equal(await page.locator('[data-protection="UNKNOWN"] svg').count(),0);
 assert.equal(await page.locator('[data-protection="BOULDER"] [data-artwork="BOULDER"]').count(),3);
 assert.equal(await page.locator('[data-artwork] [data-discipline-icon]').count(),0);
 for(const key of ['CLIMBING_FACILITY','GYM_BOULDERING','GYM_ROPED','GYM_MIXED'])assert.equal(await page.locator(`[data-gym="${key}"] [data-artwork="${key}"]`).count(),3);
 if(process.env.ROPED_ARTWORK_SCREENSHOT)await page.getByRole('region',{name:'Protection artwork',exact:true}).screenshot({path:process.env.ROPED_ARTWORK_SCREENSHOT});
 console.log(JSON.stringify({artwork}));
 console.log('Discipline icons decoded separately. Cliff and gym bitmaps match the unbadged originals.');
 const busted=await page.evaluate(async moduleRoot=>{
  const {bustedStrike,MARKER_IMAGE_SCALE,loadPlaceArtwork,placeArtworkPresentation,placeMarkerImage}=await import(moduleRoot+'/map/place-artwork.ts');
  const {discoveryMarkerImage}=await import(moduleRoot+'/map/discovery-marker.ts');
  const {markerImage,mapMarkerImageId}=await import(moduleRoot+'/map/presentation-registry.ts');
  const {installPlaceImages}=await import(moduleRoot+'/map/place-layers.ts');
  await loadPlaceArtwork();
  // Exercise the actual demand-image registration: BUSTED is no longer an enumerable place lifecycle.
  const handlers=new Map(),images=new Map();
  const map={on:(name,handler)=>handlers.set(name,handler),off:()=>{},hasImage:id=>images.has(id),addImage:(id,image)=>images.set(id,image)};
  installPlaceImages(map);
  const results=[];
  for(const key of ['BOULDER_SEARCH_AREA','CLIFF_SEARCH_AREA','MACHINE_BOULDER','MACHINE_CLIFF','COMPLEX_CLUSTER','ROCKFALL_RECEIVING','EXPOSED_BEDROCK','UNCLASSIFIED','LEAD']){
   const role=placeArtworkPresentation[key].role,base=placeMarkerImage(key),crossed=role==='SEARCH'?markerImage(key,'BUSTED'):discoveryMarkerImage(key,'BUSTED');
   if(role==='SEARCH'){
    const id=mapMarkerImageId(key,'BUSTED');handlers.get('styleimagemissing')({id});
    if(!images.has(id))throw Error('Busted search icon was not registered: '+key);
   }
   const line=bustedStrike[role],dx=line.x2-line.x1,dy=line.y2-line.y1;let red=0,changedOutside=0;
   for(let i=0;i<base.data.length;i+=4){
    const x=(i/4%base.width+.5-base.width/2)/MARKER_IMAGE_SCALE+20,y=(Math.floor(i/4/base.width)+.5-base.height/2)/MARKER_IMAGE_SCALE+20;
    const t=Math.max(0,Math.min(1,((x-line.x1)*dx+(y-line.y1)*dy)/(dx*dx+dy*dy)));
    const distance=Math.hypot(x-line.x1-t*dx,y-line.y1-t*dy);
    if(distance>bustedStrike.edgeWidth/2+1&&crossed.data.slice(i,i+4).some((v,c)=>v!==base.data[i+c]))changedOutside++;
    if(crossed.data[i]===185&&crossed.data[i+1]===28&&crossed.data[i+2]===28&&crossed.data[i+3]===255)red++;
   }
   const row=document.querySelector(`[data-discovery-artwork="${key}"]`),canvas=document.createElement('canvas');canvas.width=crossed.width;canvas.height=crossed.height;canvas.style.width=44*crossed.width/(40*MARKER_IMAGE_SCALE)+'px';canvas.style.height=44*crossed.height/(40*MARKER_IMAGE_SCALE)+'px';canvas.getContext('2d').putImageData(crossed,0,0);row.insertBefore(canvas,row.lastChild);
   results.push({key,red,changedOutside});
  }
  return results;
 },'/@fs'+fileURLToPath(new URL('../../src',import.meta.url)));
 for(const result of busted){assert(result.red>100,result.key+' must have a visible strike');assert.equal(result.changedOutside,0,result.key+' must preserve original artwork outside the strike');}
 assert.equal(await page.locator('[data-discovery-artwork] [data-busted-strike]').count(),busted.length);
 if(process.env.BUSTED_ARTWORK_SCREENSHOT)await page.getByRole('region',{name:'Busted discovery artwork',exact:true}).screenshot({path:process.env.BUSTED_ARTWORK_SCREENSHOT});
 console.log(JSON.stringify({busted}));
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:900});
  const region=page.getByRole('region',{name:'Protection artwork',exact:true});
  assert(await region.isVisible());
  assert(await region.evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Artwork rows must fit a phone');
  assert(await page.getByRole('region',{name:'Busted discovery artwork',exact:true}).evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Busted artwork rows must fit a phone');
 }
 assert.deepEqual(errors,[]);
 console.log('Protection artwork passed desktop/mobile layouts and vector decoding.');
}finally{await browser?.close();await server.close();}
