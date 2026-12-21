import tailwindcss from '@tailwindcss/vite';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import {chromium} from 'playwright-core';
import {choosePlaceSection} from './place-section-controls.mjs';
const server=await createServer({root:fileURLToPath(new URL('.',import.meta.url)),configFile:false,plugins:[tailwindcss()],cacheDir:process.env.VITE_CACHE_DIR??'node_modules/.vite',server:{host:'127.0.0.1',port:0,fs:{allow:[fileURLToPath(new URL('../..',import.meta.url))]}}});
let browser;
try{
 await server.listen();browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),headless:true,args:['--no-sandbox']});
 for(const viewport of [{width:1440,height:900},{width:390,height:844}]){
  const page=await browser.newPage({viewport}),errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0]+'panel-scroll.html');
  const host=page.locator('#workspace-context');await page.getByLabel('Photos',{exact:true}).waitFor();
  const sections=host.locator('.rockexplorer-place-sections');
  assert.deepEqual(await sections.getByRole('button').allTextContents(),['Topos','Details','Sources']);
  assert.equal(await sections.locator('select').count(),0);
  await host.evaluate(e=>{e.scrollTop=e.scrollHeight;});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
  const pinned=await sections.evaluate(e=>{
   const box=e.getBoundingClientRect(),header=e.closest('.explorer-detail-panel').querySelector('.explorer-panel-heading').getBoundingClientRect();
   const host=e.closest('#workspace-context').getBoundingClientRect();
   return {top:box.top,bottom:box.bottom,headerBottom:header.bottom,hostBottom:host.bottom,
    reachable:[...e.querySelectorAll('button')].every(button=>{const r=button.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')===button;})};
  });
  assert(Math.abs(pinned.top-pinned.headerBottom)<2,JSON.stringify(pinned));
  assert(pinned.bottom<=pinned.hostBottom&&pinned.reachable,'Every tab remains visible and clickable at the bottom of a long panel: '+JSON.stringify(pinned));
  await host.evaluate(e=>{e.scrollTop=240;});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await choosePlaceSection(host,'sources');await choosePlaceSection(host,'climbing');
  await page.getByRole('status').waitFor();
  // The old implementation forgot the scroll position while the panel was short.
  await page.waitForTimeout(100);await page.getByRole('button',{name:'Deliver photos'}).click();
  await page.waitForFunction(()=>Math.abs(document.querySelector('#workspace-context').scrollTop-240)<1);
  await page.getByRole('button',{name:'Deliver earlier photo'}).click();
  await page.waitForFunction(()=>document.querySelector('[aria-label="Photos"]').textContent.startsWith('Earlier photo'));
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await host.evaluate(e=>e.scrollTop),240,'Late photos above the restored position must not shift its scroll anchor');
  await choosePlaceSection(host,'sources');await choosePlaceSection(host,'climbing');
  await page.getByRole('status').waitFor();
  await host.dispatchEvent('wheel',{deltaY:100});
  await page.getByRole('button',{name:'Deliver photos'}).click();await page.getByLabel('Photos',{exact:true}).waitFor();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await host.evaluate(e=>e.scrollTop),0,'Manual scrolling cancels a pending restoration');
  assert.deepEqual(errors,[]);await page.close();console.log(`Delayed photo scroll restoration and user cancellation passed at ${viewport.width}px.`);
 }
}finally{await browser?.close();await server.close();}
