import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import {chromium} from 'playwright-core';
const root=fileURLToPath(new URL('.',import.meta.url));
const server=await createServer({root,configFile:false,server:{host:'127.0.0.1',port:0,fs:{allow:[fileURLToPath(new URL('../..',import.meta.url))]}}});
let browser;
try{
 await server.listen();browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.goto(server.resolvedUrls.local[0]+'roped-artwork.html');
 const artwork=await page.evaluate(async moduleRoot=>{
  const {loadPlaceArtwork,placeArtworkPresentation,placeMarkerImage}=await import(moduleRoot+'/map/place-artwork.ts');
  await loadPlaceArtwork();
  const results={};
  for(const key of ['CLIFF','SPORT_ROUTE','TRAD_ROUTE','MIXED_ROUTE']){
   const image=new Image();image.src=placeArtworkPresentation[key].url;await image.decode();
   const svg=await (await fetch(image.src)).text();
   const pixels=placeMarkerImage(key),data=pixels.data;let red=0,purple=0,painted=0,edge=0,whiteEdge=0;
   for(let i=0;i<data.length;i+=4){const [r,g,b,a]=data.slice(i,i+4);const x=(i/4%pixels.width)/6-19,y=Math.floor(i/4/pixels.width)/6-18,radial=Math.hypot(x,y);if(radial>12.8&&radial<13.8){edge++;if(r>246&&g>246&&b>246)whiteEdge++;if(a<=250)throw Error('The cliff must fill the circle to its edge');}if(a){painted++;if(r>150&&g<100&&b<100)red++;if(b>r*1.12&&r>40&&r>g*1.2)purple++;}}
   results[key]={width:image.naturalWidth,height:image.naturalHeight,red,purple,painted,edge,whiteEdge,gearAfterCliff:svg.indexOf('carabiner')>svg.indexOf('Simplified cliff')||svg.indexOf('Purple spring-loaded')>svg.indexOf('Simplified cliff')};
  }
  return results;
 },'/@fs'+fileURLToPath(new URL('../../src',import.meta.url)));
 for(const result of Object.values(artwork)){assert.equal(result.width,40);assert.equal(result.height,40);assert(result.painted>20000);assert(result.whiteEdge/result.edge<.1,'No white letterboxing inside the cliff circle: '+JSON.stringify(result));}
 assert(artwork.SPORT_ROUTE.red>artwork.CLIFF.red+1200&&artwork.SPORT_ROUTE.gearAfterCliff);
 assert(artwork.TRAD_ROUTE.purple>artwork.CLIFF.purple+1000&&artwork.TRAD_ROUTE.gearAfterCliff);
 assert(artwork.MIXED_ROUTE.red>artwork.CLIFF.red+20&&artwork.MIXED_ROUTE.purple>artwork.CLIFF.purple+20);
 for(const [style,key] of [['SPORT','SPORT_ROUTE'],['TRAD','TRAD_ROUTE'],['MIXED','MIXED_ROUTE'],['UNKNOWN','CLIFF']])
  assert.equal(await page.locator(`[data-protection="${style}"] [data-artwork="${key}"]`).count(),3);
 if(process.env.ROPED_ARTWORK_SCREENSHOT)await page.getByRole('region',{name:'Protection artwork',exact:true}).screenshot({path:process.env.ROPED_ARTWORK_SCREENSHOT});
 console.log(JSON.stringify({artwork}));
 console.log('Cliff, quickdraw and cam vectors decoded and painted correctly in DOM and shared 2D/3D marker bitmaps.');
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:900});
  const region=page.getByRole('region',{name:'Protection artwork',exact:true});
  assert(await region.isVisible());
  assert(await region.evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Artwork rows must fit a phone');
 }
 assert.deepEqual(errors,[]);
 console.log('Protection artwork passed desktop/mobile layouts and vector decoding.');
}finally{await browser?.close();await server.close();}
