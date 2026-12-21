import tailwindcss from '@tailwindcss/vite';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium,firefox} from 'playwright-core';
import {fileURLToPath} from 'node:url';
import {mkdir} from 'node:fs/promises';
import {deflateSync} from 'node:zlib';
const evidence=process.env.PARITY_EVIDENCE??'/tmp/dash-alignment';await mkdir(evidence,{recursive:true});
const server=await createServer({root:fileURLToPath(new URL('.',import.meta.url)),configFile:false,plugins:[tailwindcss()],cacheDir:process.env.VITE_CACHE_DIR,server:{host:'127.0.0.1',port:0,fs:{allow:[fileURLToPath(new URL('../..',import.meta.url))]}}});
const crc=bytes=>{let c=0xffffffff;for(const byte of bytes){c^=byte;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;};
const chunk=(name,data)=>{const type=Buffer.from(name),size=Buffer.alloc(4),hash=Buffer.alloc(4);size.writeUInt32BE(data.length);hash.writeUInt32BE(crc(Buffer.concat([type,data])));return Buffer.concat([size,type,data,hash]);};
const header=Buffer.alloc(13);header.writeUInt32BE(256);header.writeUInt32BE(256,4);header[8]=8;header[9]=6;
const raw=Buffer.alloc(256*1025);for(let y=0;y<256;y++)for(let x=0;x<256;x++)raw.set([128,0,0,255],y*1025+1+x*4);
const dem=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
let browser;
try{
 await server.listen();
 const engine=process.env.DASH_BROWSER??'chromium';
 browser=await(engine==='firefox'?firefox.launch({headless:true,firefoxUserPrefs:{'webgl.force-enabled':true,'gfx.webrender.all':true}}):chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']}));
 const page=await browser.newPage({viewport:{width:1000,height:600}}),errors=[];page.setDefaultTimeout(45000);page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/dem/**',route=>route.fulfill({contentType:'image/png',body:dem}));
 await page.goto(server.resolvedUrls.local[0]+'dash-alignment.html');await page.waitForFunction(()=>window.dashTest?.ready&&window.dashTest.map.loaded());
 for(const mode of ['flat','fractional-zoom','terrain','hover','preferred-hover']){
  if(mode==='fractional-zoom')await page.evaluate(()=>window.dashTest.map.jumpTo({zoom:14.5}));
  if(mode==='terrain')await page.evaluate(()=>window.dashTest.terrain());
  if(mode==='hover'||mode==='preferred-hover')await page.evaluate(index=>window.dashTest.hover(index),mode==='hover'?5:6);
  await page.waitForFunction(()=>window.dashTest.map.loaded());await page.waitForTimeout(500);
  const result=await page.evaluate(()=>{
   const f=window.dashTest,map=f.map,canvas=map.getCanvas(),copy=document.createElement('canvas');copy.width=canvas.width;copy.height=canvas.height;
   const ctx=copy.getContext('2d');ctx.drawImage(canvas,0,0);const pixels=ctx.getImageData(0,0,copy.width,copy.height).data;
   const sample=(x,y)=>{const i=(Math.round(y)*canvas.width+Math.round(x))*4;return Array.from(pixels.slice(i,i+3));};
   const rows=f.rows.map((name,i)=>{
    const left=map.project([-.006,f.latitude(i)]),right=map.project([.006,f.latitude(i)]);let gap=0,ink=0,cyan=0;
    // Count actual rasterized pixels along the projected centerline. A correct
    // casing leaves background visible; the broken data-driven arrays filled it.
    const count=Math.floor(right.x-left.x);
    for(let n=0;n<count;n++){const rgb=sample(left.x+n,left.y+(right.y-left.y)*n/count);if([36,61,50].every((v,k)=>Math.abs(rgb[k]-v)<8))gap++;else ink++;if([34,211,238].every((v,k)=>Math.abs(rgb[k]-v)<12))cyan++;}
    return {name,gap,ink,cyan,samples:count};
   });
   const picked=[5,6].map(i=>map.queryRenderedFeatures(map.project([0,f.latitude(i)]),{layers:[f.hitLayer]}).map(f=>f.properties.lineId));
   return {rows,picked,errors:f.errors,terrain:!!map.getTerrain(),pitch:map.getPitch()};
  });
  await page.screenshot({path:evidence+'/'+engine+'-'+mode+'.png'});
  console.log(JSON.stringify({engine,mode,...result}));
  assert.deepEqual(result.errors,[]);
  for(const row of result.rows){assert.ok(row.samples>100);assert.ok(row.gap>row.samples*.10,`${mode} ${row.name}: casing fills dash gaps (${row.gap}/${row.samples})`);assert.ok(row.ink>row.samples*.10,`${mode} ${row.name}: missing stroke`);}
  assert.ok(result.picked[0].includes('connector'));assert.ok(result.picked[1].includes('preferred-connector'));
  if(mode==='terrain')assert.ok(result.terrain&&result.pitch===50);
  if(mode==='hover'||mode==='preferred-hover')assert.ok(result.rows[mode==='hover'?5:6].cyan>10,'hover ink missing');
 }
 assert.deepEqual(errors,[]);
}finally{await browser?.close();await server.close();}
