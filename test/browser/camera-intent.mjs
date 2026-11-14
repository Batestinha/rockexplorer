import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import {chromium} from 'playwright-core';
const server=await createServer({root:fileURLToPath(new URL('.',import.meta.url)),configFile:false,cacheDir:process.env.VITE_CACHE_DIR??'node_modules/.vite',server:{host:'127.0.0.1',port:0,fs:{allow:[fileURLToPath(new URL('../..',import.meta.url))]}}});
let browser;
try{
 await server.listen();browser=await chromium.launch({headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 for(const viewport of [{width:1440,height:900},{width:390,height:844}]){
  const page=await browser.newPage({viewport}),errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0]+'camera-intent.html');await page.waitForFunction(()=>window.intentMap?.isStyleLoaded());
  await page.evaluate(()=>{const map=window.intentMap;window.intentMoves=[];const ease=map.easeTo;map.easeTo=function(options,...rest){window.intentMoves.push({from:this.getZoom(),zoom:options.zoom??this.getZoom()});return ease.call(this,options,...rest);};});
  const moves=()=>page.evaluate(()=>window.intentMoves);
  const camera=()=>page.evaluate(()=>({zoom:window.intentMap.getZoom(),center:window.intentMap.getCenter().toArray()}));
  const settled=()=>page.waitForFunction(()=>!window.intentMap.isMoving());
  await page.getByRole('button',{name:'Select cached container'}).click();await page.waitForFunction(()=>window.intentMoves.length===1);await settled();
  assert.equal(await page.getByLabel('Detail state').innerText(),'pending','Opening must not depend on a detail response');
  await page.getByRole('button',{name:'Deliver detail'}).click();await page.waitForTimeout(450);assert.equal((await moves()).length,1,'Detail arrival must not cause another opening move');
  await page.evaluate(()=>{window.intentMoves=[];});
  await page.getByRole('button',{name:'Open container',exact:true}).click();await page.waitForFunction(()=>window.intentMoves.length===1);await settled();
  assert((await moves())[0].zoom>=12);const opened=await camera();
  await page.getByRole('button',{name:'Enrich geometry'}).click();await page.waitForTimeout(450);assert.equal((await moves()).length,1);assert.deepEqual(await camera(),opened);
  await page.getByRole('button',{name:'Change style'}).click();await page.waitForFunction(()=>window.intentMap.isStyleLoaded());await page.waitForTimeout(100);assert.equal((await moves()).length,1);
  await page.setViewportSize({width:viewport.width+40,height:viewport.height+20});await page.waitForTimeout(200);assert.equal((await moves()).length,1);
  await page.getByRole('button',{name:'Select pending'}).click();
  await page.mouse.move(120,180);await page.mouse.down();await page.mouse.move(210,215,{steps:8});await page.mouse.up();await settled();const panned=await camera();
  await page.evaluate(()=>{window.intentMoves=[];});await page.getByRole('button',{name:'Deliver detail'}).click();await page.waitForTimeout(450);
  assert.equal((await moves()).length,0);assert.deepEqual(await camera(),panned,'Late geometry must not undo the drag');
  await page.getByRole('button',{name:'Dismiss'}).click();await page.getByRole('button',{name:'Select pending'}).click();await page.getByRole('button',{name:'Select newer'}).click();
  await page.waitForFunction(()=>window.intentMoves.length===1);await settled();const newer=await camera();
  await page.getByRole('button',{name:'Deliver detail'}).click();await page.waitForTimeout(450);assert.equal((await moves()).length,1);assert.deepEqual(await camera(),newer);
  assert.deepEqual(errors,[]);await page.close();console.log(`Camera loading, enrichment, style, resize, drag cancellation and rapid selection passed at ${viewport.width}px.`);
 }
}finally{await browser?.close();await server.close();}
