import tailwindcss from '@tailwindcss/vite';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import {chromium} from 'playwright-core';

// Small deterministic transport fixtures: real vector polygons, contours and
// elevation PNGs exercise MapLibre's workers and hillshade preparation.
const uint=n=>{const out=[];do{let v=n&127;n>>>=7;out.push(v|(n?128:0));}while(n);return Buffer.from(out);};
const field=(id,value)=>Buffer.concat([uint(id*8+2),uint(value.length),value]);
const scalar=(id,value)=>Buffer.concat([uint(id*8),uint(value)]);
function vector(name,polygon){
 const geometry=[9,1024,1024,polygon?26:10,6144,0,...(polygon?[0,6144,6143,0,15]:[])];
 const feature=Buffer.concat([scalar(1,1),scalar(3,polygon?3:2),field(4,Buffer.concat(geometry.map(uint)))]);
 return field(3,Buffer.concat([field(1,Buffer.from(name)),field(2,feature),scalar(5,4096),scalar(15,2)]));
}
function png(dem){
 const crc=buffer=>{let c=0xffffffff;for(const byte of buffer){c^=byte;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;};
 const chunk=(name,data)=>{const type=Buffer.from(name),size=Buffer.alloc(4),hash=Buffer.alloc(4);size.writeUInt32BE(data.length);hash.writeUInt32BE(crc(Buffer.concat([type,data])));return Buffer.concat([size,type,data,hash]);};
 const header=Buffer.alloc(13);header.writeUInt32BE(256,0);header.writeUInt32BE(256,4);header[8]=8;header[9]=6;
 const raw=Buffer.alloc(256*(256*4+1));
 for(let y=0;y<256;y++)for(let x=0;x<256;x++){const at=y*1025+1+x*4;raw.set(dem?[128+(x>>5),x*8%256,0,255]:[232,228,216,255],at);}
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
const assets={base:png(false),dem:png(true),detail:vector('landcover',true),contours:vector('contours',false)};
const root=fileURLToPath(new URL('.',import.meta.url));
const server=await createServer({root,configFile:false,plugins:[tailwindcss()],...(process.env.VITE_CACHE_DIR?{cacheDir:process.env.VITE_CACHE_DIR}:{}),server:{host:'127.0.0.1',port:0,fs:{allow:[fileURLToPath(new URL('../..',import.meta.url))]}}});
const allowed=new Map(),waiting=new Map(),seen=new Set();
const key=(scene,source)=>scene+'/'+source;
function allow(scene,source,status=200){const k=key(scene,source);allowed.set(k,status);for(const resume of waiting.get(k)??[])resume(status);waiting.delete(k);}
function all(scene){for(const source of Object.keys(assets))allow(scene,source);}
let browser;
try{
 await server.listen();
 browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:800,height:600}}),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/tiles/**',async route=>{
  const [,scene,source]=new URL(route.request().url()).pathname.split('/').slice(1);
  const k=key(scene,source);seen.add(k);
  const status=allowed.has(k)?allowed.get(k):await new Promise(resolve=>waiting.set(k,[...(waiting.get(k)??[]),resolve]));
  await route.fulfill({status,contentType:['base','dem','imagery'].includes(source)?'image/png':'application/x-protobuf',body:status===200?assets[source==='imagery'?'base':source]:Buffer.alloc(0)}).catch(()=>{});
 });
 await page.goto(server.resolvedUrls.local[0]+'composition.html');
 const cover=page.locator('.rockexplorer-map-composition'),frame=page.locator('.rockexplorer-map-composition-frame');
 const ready=()=>page.waitForFunction(()=>document.querySelector('.rockexplorer-map-composition')?.hidden===true);
 const pending=()=>page.waitForFunction(()=>document.querySelector('.rockexplorer-map-composition')?.hidden===false);
 const sourceReady=source=>page.waitForFunction(id=>window.fixture.map.isSourceLoaded(id),source);
 const change=async scene=>{await page.evaluate(name=>window.fixture.scene(name),scene);await pending();};
 await pending();
 await cover.getByRole('status').waitFor({state:'visible',timeout:3500});
 assert.equal(await cover.getByRole('status').innerText(),'Loading map…');
 // Model the portal in VectorMapMarkers. Count real rendered pixels, since
 // an opaque, pointer-transparent cover still allows DOM hits and boxes.
 const glyph=await cover.evaluateHandle(node=>{
   const map=window.fixture.map;
   Object.assign(map.getContainer().style,{width:'390px',height:'316px'});
   map.resize().jumpTo({zoom:8.75});
   node.insertAdjacentHTML('beforebegin','<svg data-map-markers="vector" width="100%" height="100%" style="position:absolute;inset:0;pointer-events:none"><circle cx="80" cy="80" r="20" fill="#ff00ff"/></svg>');
   return node.previousElementSibling;
 });
 const pixel=async()=>{
   const png=await page.screenshot({clip:{x:80,y:80,width:1,height:1}});
   return page.evaluate(async data=>{
     const image=new Image();image.src='data:image/png;base64,'+data;await image.decode();
     const ctx=document.createElement('canvas').getContext('2d');ctx.drawImage(image,0,0);
     return Array.from(ctx.getImageData(0,0,1,1).data);
   },png.toString('base64'));
 };
 assert.deepEqual(await pixel(),[255,0,255,255],'first load exposes projected markers before tiles arrive');
 await glyph.evaluate(el=>{
   el.parentElement.append(el);
   const map=window.fixture.map;
   Object.assign(map.getContainer().style,{width:'800px',height:'600px'});
   map.resize().jumpTo({zoom:2});
 });
 assert.deepEqual(await pixel(),[255,0,255,255],'late marker mounts are also visible');
 assert.equal(await page.locator('#map').getAttribute('aria-busy'),'true');
 allow('first','base');await sourceReady('base');
 allow('first','detail');await sourceReady('detail');
 allow('first','contours');await sourceReady('contours');
 assert.equal(await cover.isVisible(),true,'partial colors, textures and contours must remain covered');
 await page.mouse.click(100,100);assert.equal(await page.evaluate(()=>window.fixture.clicks()),1,'coordinate input remains usable while initial tiles load');
 allow('first','dem');await ready();
 const completed=await page.evaluate(()=>window.fixture.frame());assert.ok(completed.length>1000);
 const colors=await frame.evaluate(canvas=>{const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data,colors=new Set();
  for(let i=0;i<pixels.length;i+=Math.max(4,Math.floor(pixels.length/1024/4)*4))colors.add((pixels[i]<<16)|(pixels[i+1]<<8)|pixels[i+2]);return colors.size;});
 assert.ok(colors>10,'the committed snapshot must contain rendered geography, not the initial clear frame');
 await page.mouse.click(100,100);assert.equal(await page.evaluate(()=>window.fixture.clicks()),2);

 // Updating a ready viewport must never cover it or intercept editing clicks.
 await page.evaluate(()=>window.fixture.map.getSource('base').setTiles([location.origin+'/tiles/pan/base/{z}/{x}/{y}']));
 await page.waitForFunction(()=>!window.fixture.map.isSourceLoaded('base'));
 assert.equal(await cover.isVisible(),false,'ordinary tile loading must not flash a cover');
 const panClicks=await page.evaluate(()=>window.fixture.clicks());await page.mouse.click(140,130);
 assert.equal(await page.evaluate(()=>window.fixture.clicks()),panClicks+1);
 allow('pan','base');await sourceReady('base');
 await change('second');allow('second','base');allow('second','detail');allow('second','contours');
 assert.notDeepEqual(await pixel(),[255,0,255,255],'retained snapshots keep new markers covered');
 assert.equal(await cover.getByRole('status').count(),0,'replacement styles stay quiet');
 await glyph.evaluate(el=>el.remove());await glyph.dispose();
 await sourceReady('detail');assert.equal(await page.evaluate(()=>window.fixture.frame()),completed,'retain the complete frame during partial arrival');
 await page.evaluate(()=>window.fixture.map.panBy([80,0],{duration:0}));
 await page.waitForFunction(()=>document.querySelector('.rockexplorer-map-composition-frame').style.transform!=='matrix(1,0,0,1,0,0)');
 assert.match(await frame.evaluate(el=>el.style.transform),/^matrix\(/);
 allow('second','dem');await ready();

 await change('hidden');allow('hidden','base');allow('hidden','detail');allow('hidden','contours');
 await sourceReady('detail');await page.evaluate(()=>window.fixture.map.setLayoutProperty('hillshade','visibility','none'));await ready();
 assert.equal(allowed.has('hidden/dem'),false,'a disabled layer must not hold the map hostage');
 all('hidden');

 await change('slow');allow('slow','base');allow('slow','detail');allow('slow','contours');
 await page.waitForFunction(()=>document.querySelector('.rockexplorer-map-composition')?.dataset.state==='delayed');
 assert.equal(await page.locator('#map').getAttribute('aria-busy'),'false');
 await cover.getByRole('button',{name:'Retry',exact:true}).click();
 assert.equal(await cover.getAttribute('data-state'),'loading');
 allow('slow','dem');await ready();

 await change('failed');allow('failed','base');allow('failed','detail');allow('failed','contours');allow('failed','dem',503);await ready();
 await change('obsolete');await change('latest');all('latest');await ready();
 const latestFrame=await page.evaluate(()=>window.fixture.frame());all('obsolete');
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 assert.equal(await page.evaluate(()=>window.fixture.frame()),latestFrame,'obsolete requests must not replace the latest view');
 await change('optional');all('optional');await ready();
 assert.equal(await page.evaluate(()=>window.fixture.map.loaded()),false,'optional imagery is still in flight');
 const beforeClicks=await page.evaluate(()=>window.fixture.clicks());await page.mouse.click(100,100);
 assert.equal(await page.evaluate(()=>window.fixture.clicks()),beforeClicks+1,'a complete basemap remains interactive while optional imagery is slow');
 await change('optional-core');allow('optional-core','detail');allow('optional-core','contours');allow('optional-core','dem');await sourceReady('detail');
 assert.equal(await cover.isVisible(),true,'optional imagery must not bypass readiness of the actual basemap');
 allow('optional-core','base');await ready();allow('optional-core','imagery');await sourceReady('imagery');await ready();
 await change('independent');allow('independent','base');await ready();
 assert.equal(await page.evaluate(()=>window.fixture.map.loaded()),false,'detail layers are still loading after the selected basemap is usable');
 const beforeDetails=await page.evaluate(()=>window.fixture.clicks());await page.mouse.click(100,100);
 assert.equal(await page.evaluate(()=>window.fixture.clicks()),beforeDetails+1);
 await change('independent-core');allow('independent-core','detail');allow('independent-core','contours');allow('independent-core','dem');await sourceReady('detail');
 assert.equal(await cover.isVisible(),true,'a selected basemap must still complete before the frame is committed');
 allow('independent-core','base');await ready();all('independent');
 await change('missing');allow('missing','base',204);allow('missing','detail');allow('missing','contours');allow('missing','dem');await ready();
 await page.waitForTimeout(800); // Map health debounces failures for 700ms.
 assert.equal(await page.locator('.rockexplorer-map-health').isVisible(),false,'absent raster coverage is not an image decode failure: '+JSON.stringify(await page.evaluate(()=>window.fixture.resourceErrors)));
 // Keep the basemap usable through a real DEM outage. Only the retry delays
 // are advanced. MapLibre must load the returned tile and clear its own error.
 await page.clock.install();
 await page.evaluate(()=>{window.fixture.resourceErrors.length=0;});
 await change('recovery');
 allow('recovery','base');allow('recovery','detail');allow('recovery','contours');allow('recovery','dem',503);
 const failures=async count=>page.waitForFunction(n=>window.fixture.resourceErrors.filter(e=>e.source==='dem'&&e.status===503).length>=n,count);
 await failures(1);await ready();
 const health=page.locator('.rockexplorer-map-health');
 for(const [index,seconds] of [3,8,15,30,60].entries()){
   await page.clock.fastForward(800);
   assert.equal(await health.isVisible(),false,'temporary failures retry quietly');
   await page.clock.fastForward(seconds*1000);
   await failures(index+2);
 }
 await page.clock.fastForward(800);
 await health.waitFor({state:'visible',timeout:5000});
 assert.match(await health.innerText(),/temporarily unavailable/);
 await page.evaluate(()=>{
   window.fixture.map.on('sourcedata',event=>{
     if(event.sourceId==='dem'&&event.tile?.state==='loaded')window.fixture.demRecovered=true;
   });
 });
 allow('recovery','dem');
 await health.getByRole('button',{name:'Retry'}).click();
 await page.waitForFunction(()=>window.fixture.demRecovered);
 await health.waitFor({state:'hidden',timeout:4000});
 await page.evaluate(()=>window.fixture.map.panBy([10,0],{animate:false}));
 await page.clock.fastForward(61000);
 assert.equal(await health.isVisible(),false,'successful reload stays healthy after camera movement');
 console.log('Passed MapLibre tile outage, retry, recovery and pan');
 await page.evaluate(()=>window.fixture.dispose());
 assert.equal(await cover.count(),0);assert.equal(await page.locator('#map').getAttribute('aria-busy'),null);
 assert.deepEqual(errors,[]);
 console.log('Composition passed staggered vector/DEM/pattern arrival, navigation, hidden layers, delayed retry, failed tiles, replacement styles and teardown.');
}finally{
 for(const resumes of waiting.values())for(const resume of resumes)resume(503);
 await browser?.close();await server.close();
}
