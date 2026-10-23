import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import {chromium} from 'playwright-core';
const root=fileURLToPath(new URL('.',import.meta.url));
const server=await createServer({root,configFile:false,server:{host:'127.0.0.1',port:0,fs:{allow:[fileURLToPath(new URL('../..',import.meta.url))]}}});
let browser;
try{
 await server.listen();
 browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:1500,height:1000}}),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.goto(server.resolvedUrls.local[0]);
 for(const app of ['Rockdev','Rockdb']){
  const section=page.getByRole('region',{name:app,exact:true});
  await section.getByRole('button',{name:'Shared boulder',exact:true}).click();
  await section.locator('[data-selected="true"]').first().waitFor();
  await section.getByText('Flat',{exact:true}).click();
  await section.locator('tr[aria-selected="true"]').waitFor();
  await section.getByText('Tree',{exact:true}).click();
  await section.locator('[data-selected="true"]').first().waitFor();
  assert.equal(await section.locator('.rockexplorer-route-number').innerText(),'7');
  assert.equal(await section.locator('.rockexplorer-map canvas.maplibregl-canvas').count(),1);
  const box=await section.locator('.rockexplorer-map canvas.maplibregl-canvas').boundingBox();assert.ok(box.height>=250&&box.width>250);
  assert.equal(await section.locator('.rock-type-row').first().evaluate(e=>getComputedStyle(e).display),'flex');
  assert.ok((await section.locator('.rock-type-tree').boundingBox()).height<=161);
  assert.equal(await section.getByRole('img',{name:'Numbered topo',exact:true}).evaluate(img=>img.complete&&img.naturalWidth>0),true);
 }
 assert.equal(await page.getByRole('button',{name:'Edit place',exact:true}).count(),1);
 assert.equal(await page.getByRole('button',{name:'Download place',exact:true}).count(),1);
 await page.setViewportSize({width:650,height:900});
 for(const app of ['Rockdev','Rockdb']){
  const section=page.getByRole('region',{name:app,exact:true});
  await section.getByText('Flat',{exact:true}).click();
  await section.locator('.explorer-inventory-mobile-card[data-selected="true"]').waitFor();
  assert.equal(await section.locator('.explorer-inventory-desktop-table').isVisible(),false);
  assert.ok((await section.locator('.rock-type-row').first().boundingBox()).height>=44);
 }
 assert.deepEqual(errors,[]);
 console.log('Both adapters passed desktop/mobile list selection, map lifecycle, independent actions and revision-bound topo legend checks.');
}finally{await browser?.close();await server.close();}
