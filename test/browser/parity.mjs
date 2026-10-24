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
  await page.waitForFunction(app=>window.accessMaps[app]?.getLayer('rockdev-access-connector-ends'),app);
  const access=await page.evaluate(async app=>{const map=window.accessMaps[app];return {features:(await map.getSource('rockdev-access-overlay').getData()).features,dash:map.getPaintProperty('rockdev-access-paths','line-dasharray')};},app);
  assert.deepEqual(access.features.map(f=>f.geometry.type),['LineString','Point','LineString']);
  assert.equal(access.features[0].properties.connector,true);assert.equal(access.features[2].properties.connector,false);assert.equal(access.dash[0],'case');
  await section.locator('canvas.maplibregl-canvas').scrollIntoViewIfNeeded();
  const hoverPoint=await page.evaluate(app=>{const map=window.accessMaps[app],p=map.project([-7.9998,39.6]),r=map.getCanvas().getBoundingClientRect();return {x:r.left+p.x,y:r.top+p.y};},app);
  await page.mouse.move(hoverPoint.x,hoverPoint.y+8);
  await page.waitForFunction(app=>JSON.stringify(window.accessMaps[app].getFilter('rockdev-access-hover')).includes('parking-link'),app);
  assert.equal(await page.evaluate(app=>window.accessMaps[app].getPaintProperty('rockdev-access-hover','line-color'),app),'#22d3ee');
  await section.locator('[data-refresh-access]').evaluate(button=>button.click());
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert((await page.evaluate(app=>JSON.stringify(window.accessMaps[app].getFilter('rockdev-access-hover')),app)).includes('parking-link'),'Background refresh must preserve hover under a stationary pointer');
  await page.mouse.move(2,2);
  await page.waitForFunction(app=>!JSON.stringify(window.accessMaps[app].getFilter('rockdev-access-hover')).includes('parking-link'),app);
  assert.equal(await page.evaluate(app=>window.accessMaps[app].getCanvas().classList.contains('rockexplorer-approach-hover'),app),false,'Leaving an approach must release its cursor override');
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
 await page.getByRole('button',{name:'Show long panel heading'}).click();
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:900});
  const panel=page.locator('.explorer-detail-panel:visible');await panel.scrollIntoViewIfNeeded();
  const layout=await panel.evaluate(e=>{
   const heading=e.querySelector('.explorer-panel-heading'),title=heading.querySelector('.explorer-panel-title'),back=heading.querySelector('.explorer-panel-back'),actions=heading.querySelector('.explorer-panel-heading-actions');
   const a=title.getBoundingClientRect(),b=actions.getBoundingClientRect(),c=back.getBoundingClientRect(),h=heading.getBoundingClientRect();
   return {overlap:a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top,titleWidth:a.width,backBelow:c.top>=Math.max(a.bottom,b.bottom),fits:[a,b,c].every(r=>r.left>=h.left-1&&r.right<=h.right+1),overflow:heading.scrollWidth>heading.clientWidth+2};
  });
  assert(!layout.overlap&&!layout.overflow&&layout.fits&&layout.backBelow&&layout.titleWidth>140,'Long panel names and back labels must leave controls visible: '+JSON.stringify(layout));
  await panel.getByRole('button',{name:'Voltar a Praia da Califórnia e Cabo de Ares',exact:true}).click();
 }
 await page.setViewportSize({width:1440,height:900});
 await page.getByRole('button',{name:'Change panel width'}).click();
 await page.waitForFunction(()=>{const host=document.querySelector('.fixture-wide-panel'),tools=document.querySelector('[data-fixture-map-tools]');return tools.getBoundingClientRect().right<=host.getBoundingClientRect().left-8;});
 await page.getByRole('button',{name:'Change panel width'}).click();
 await page.waitForFunction(()=>{const host=document.querySelector('[data-explorer-panel-host]'),tools=document.querySelector('[data-fixture-map-tools]');return tools.getBoundingClientRect().right<=host.getBoundingClientRect().left-8;});
 assert.equal(await page.locator('output').first().innerText(),'2 returns');
 await page.getByRole('button',{name:'Close selection',exact:true}).click();
 assert.equal(await page.locator('.explorer-detail-panel:visible').count(),0);
 const requests=page.getByRole('region',{name:'Access requests'});
 await requests.getByRole('button',{name:'Open sectors',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('[aria-label="Access requests"] output')?.textContent==='a,b,c');
 assert.deepEqual(await page.evaluate(()=>({peak:window.accessProbe.peak,requests:window.accessProbe.requests})),{peak:2,requests:3});
 await requests.getByRole('button',{name:'Close sectors'}).click();await requests.getByRole('button',{name:'Open sectors',exact:true}).click();
 assert.equal(await requests.locator('output').textContent(),'a,b,c');
 await requests.getByRole('button',{name:'Refresh access'}).click();
 await page.waitForFunction(()=>window.accessProbe.active===2);
 // Existing markers remain during refresh, then disappear immediately on collapse.
 assert.equal(await requests.locator('output').textContent(),'a,b,c');
 await requests.getByRole('button',{name:'Close sectors'}).click();
 await page.waitForFunction(()=>window.accessProbe.active===0);
 assert.equal(await requests.locator('output').textContent(),'');
 assert.equal(await page.evaluate(()=>window.accessProbe.aborted),2);
 assert.deepEqual(errors,[]);
 console.log('Both adapters passed desktop/mobile list selection, map lifecycle, independent actions and revision-bound topo legend checks.');
}finally{await browser?.close();await server.close();}
