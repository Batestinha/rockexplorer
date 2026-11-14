import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import {chromium} from 'playwright-core';
const root=fileURLToPath(new URL('.',import.meta.url));
const server=await createServer({root,configFile:false,...(process.env.VITE_CACHE_DIR?{cacheDir:process.env.VITE_CACHE_DIR}:{}),server:{host:'127.0.0.1',port:0,fs:{allow:[fileURLToPath(new URL('../..',import.meta.url))]}}});
let browser;
try{
 await server.listen();browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),headless:true,args:['--no-sandbox']});
 const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.goto(server.resolvedUrls.local[0]+'roped-artwork.html');
 const artwork=await page.evaluate(async moduleRoot=>{
  const {loadPlaceArtwork,placeArtworkPresentation,placeMarkerImage}=await import(moduleRoot+'/map/place-artwork.ts');
  const {protectionGearGeometry:gear,protectionGearOutlines}=await import(moduleRoot+'/map/protection-gear.ts');
  // The glyphs are outlined (user, 2026-11-12), so the gear reaches its box plus the outline.
  const reach=Math.max(...protectionGearOutlines.map(outline=>outline.width))+.5;
  await loadPlaceArtwork();
  const results={};
  for(const key of ['CLIFF','SPORT_ROUTE','TRAD_ROUTE','MIXED_ROUTE']){
   const image=new Image();image.src=placeArtworkPresentation[key].url;await image.decode();
   const pixels=placeMarkerImage(key),data=pixels.data,base=placeMarkerImage('CLIFF').data;
   let red=0,purple=0,painted=0,changedOutsideBadge=0;
   for(let i=0;i<data.length;i+=4){
    const [r,g,b,a]=data.slice(i,i+4),x=(i/4%pixels.width)/6,y=Math.floor(i/4/pixels.width)/6;
    if(a)painted++;
    if(Math.abs(x-gear.cx)<=gear.width/2+reach&&Math.abs(y-gear.cy)<=gear.height/2+reach){
      if(r>150&&g<100&&b<100)red++;
      if(b>r*1.12&&r>40&&r>g*1.2)purple++;
    }else if(data.slice(i,i+4).some((v,c)=>v!==base[i+c]))changedOutsideBadge++;
   }
   results[key]={width:image.naturalWidth,height:image.naturalHeight,red,purple,painted,changedOutsideBadge};
  }
  for(const key of ['CLIMBING_FACILITY','GYM_BOULDERING','GYM_ROPED','GYM_MIXED']){const pixels=placeMarkerImage(key);if(!pixels.data.some(v=>v))throw Error('Empty gym marker '+key);}
  return results;
 },'/@fs'+fileURLToPath(new URL('../../src',import.meta.url)));
 for(const result of Object.values(artwork)){
  assert.equal(result.width,40);assert.equal(result.height,40);assert(result.painted>20000);
  assert.equal(result.changedOutsideBadge,0,'Protection must leave the original cliff colors and drawing intact');
 }
 assert(artwork.SPORT_ROUTE.red>150);
 assert(artwork.TRAD_ROUTE.purple>150);
 assert(artwork.MIXED_ROUTE.red>20&&artwork.MIXED_ROUTE.purple>20);
 for(const style of ['SPORT','TRAD','MIXED'])
  assert.equal(await page.locator(`[data-protection="${style}"] [data-protection-gear="${style}"]`).count(),3);
 // Boulders carry no protection chip (user, 2026-11-12): every boulder is climbed over pads.
 assert.equal(await page.locator('[data-protection="BOULDER"] [data-artwork="BOULDER"]').count(),3);
 assert.equal(await page.locator('[data-protection="BOULDER"] [data-protection-gear]').count(),0);
 for(const [style,key] of [['SPORT','SPORT_ROUTE'],['TRAD','TRAD_ROUTE'],['MIXED','MIXED_ROUTE'],['UNKNOWN','CLIFF']])
  assert.equal(await page.locator(`[data-protection="${style}"] [data-artwork="${key}"]`).count(),3);
 for(const key of ['CLIMBING_FACILITY','GYM_BOULDERING','GYM_ROPED','GYM_MIXED'])assert.equal(await page.locator(`[data-gym="${key}"] [data-artwork="${key}"]`).count(),3);
 if(process.env.ROPED_ARTWORK_SCREENSHOT)await page.getByRole('region',{name:'Protection artwork',exact:true}).screenshot({path:process.env.ROPED_ARTWORK_SCREENSHOT});
 console.log(JSON.stringify({artwork}));
 console.log('Protection badges decoded and painted in DOM and 2D/3D bitmaps; original cliff pixels are unchanged outside the badge.');
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:900});
  const region=page.getByRole('region',{name:'Protection artwork',exact:true});
  assert(await region.isVisible());
  assert(await region.evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Artwork rows must fit a phone');
 }
 assert.deepEqual(errors,[]);
 console.log('Protection artwork passed desktop/mobile layouts and vector decoding.');
}finally{await browser?.close();await server.close();}
