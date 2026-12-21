import tailwindcss from '@tailwindcss/vite';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {mkdir} from 'node:fs/promises';
import {deflateSync} from 'node:zlib';
import {createServer} from 'vite';
import {chromium} from 'playwright-core';
const root=fileURLToPath(new URL('.',import.meta.url));
const evidence=process.env.PARITY_EVIDENCE??'/tmp/line-clarity';await mkdir(evidence,{recursive:true});
const server=await createServer({root,configFile:false,plugins:[tailwindcss()],cacheDir:process.env.VITE_CACHE_DIR??'/tmp/line-vite',server:{host:'127.0.0.1',port:0,fs:{allow:[fileURLToPath(new URL('../..',import.meta.url))]}}});
const crc=bytes=>{let c=0xffffffff;for(const byte of bytes){c^=byte;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;};
const chunk=(name,data)=>{const type=Buffer.from(name),size=Buffer.alloc(4),hash=Buffer.alloc(4);size.writeUInt32BE(data.length);hash.writeUInt32BE(crc(Buffer.concat([type,data])));return Buffer.concat([size,type,data,hash]);};
const header=Buffer.alloc(13);header.writeUInt32BE(256);header.writeUInt32BE(256,4);header[8]=8;header[9]=6;
const raw=Buffer.alloc(256*1025);for(let y=0;y<256;y++)for(let x=0;x<256;x++)raw.set([128,120+Math.round(60*Math.sin(x/255*Math.PI)*Math.sin(y/255*Math.PI)),0,255],y*1025+1+x*4);
const dem=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
let browser;
try{
 await server.listen();browser=await chromium.launch({headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:1600,height:1000}}),errors=[];page.setDefaultTimeout(60000);page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/dem/**',route=>route.fulfill({contentType:'image/png',body:dem}));
 await page.goto(server.resolvedUrls.local[0]+'line-clarity.html');
 await page.waitForFunction(()=>window.lineFixture?.map.loaded());
 for(const mode of ['flat','terrain']){
  if(mode==='terrain')await page.evaluate(()=>window.lineFixture.terrain());
  await page.waitForFunction(()=>window.lineFixture.map.loaded());
  await page.waitForTimeout(800);
  const result=await page.evaluate(()=>{
   const {map,errors}=window.lineFixture,canvas=map.getCanvas(),copy=document.createElement('canvas');copy.width=canvas.width;copy.height=canvas.height;
   const ctx=copy.getContext('2d');ctx.drawImage(canvas,0,0);const pixels=ctx.getImageData(0,0,copy.width,copy.height).data;
   const wanted=['#387c32','#d44138','#ed7b1a','#c02672','#218dcc','#7c3aed','#e58b00','#08734b'],counts={};
   for(const hex of wanted){const rgb=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));let count=0;for(let p=0;p<pixels.length;p+=4)if(hex==='#218dcc'?pixels[p+2]>pixels[p+1]+8&&pixels[p+1]>pixels[p]+25&&pixels[p]<170:rgb.every((v,i)=>Math.abs(pixels[p+i]-v)<12))count++;counts[hex]=count;}
   return {errors,counts,terrain:!!map.getTerrain(),pitch:map.getPitch()};
  });
  await page.screenshot({path:evidence+'/'+mode+'.png',fullPage:true});
  assert.deepEqual(result.errors,[]);for(const [color,count] of Object.entries(result.counts))assert.ok(count>10,`${mode} does not render ${color}: ${JSON.stringify(result)}`);
  if(mode==='terrain'){assert.equal(result.terrain,true);assert.ok(Math.abs(result.pitch-55)<.01);}
  console.log(JSON.stringify({mode,...result}));
 }
 assert.deepEqual(errors,[]);
}finally{await browser?.close();await server.close();}
