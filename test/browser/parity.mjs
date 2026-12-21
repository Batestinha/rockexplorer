import tailwindcss from '@tailwindcss/vite';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import {chromium} from 'playwright-core';
import {findMountedAccessMap} from './mounted-access-map.mjs';
const root=fileURLToPath(new URL('.',import.meta.url));
const server=await createServer({root,configFile:false,plugins:[tailwindcss()],...(process.env.VITE_CACHE_DIR?{cacheDir:process.env.VITE_CACHE_DIR}:{}),server:{host:'127.0.0.1',port:0,fs:{allow:[fileURLToPath(new URL('../..',import.meta.url))]}}});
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
  const imported=section.getByRole('region',{name:'Imported climb',exact:true});
  assert.equal(await imported.getByText('Imported with missing information',{exact:true}).count(),1);
  assert.equal(await imported.locator('li').count(),4);
  await imported.getByRole('img',{name:'Imported Atlantic traverse · Topo',exact:true}).scrollIntoViewIfNeeded();
  await imported.getByRole('img',{name:'Imported Atlantic traverse · Topo',exact:true}).evaluate(img=>img.decode());
  assert.equal(await imported.locator('svg polyline').count(),0,'Printed source ink must not get another line without cleanup proof');
  assert.equal(await imported.getByText('Original topo · processing incomplete',{exact:true}).count(),1);
  await page.waitForFunction(app=>window.accessMaps[app]?.getLayer('rockdev-access-paths'),app);
  const access=await page.evaluate(async app=>{const map=window.accessMaps[app];return {features:(await map.getSource('rockdev-access-overlay').getData()).features,dash:map.getPaintProperty('rockdev-access-paths-stroke-connector','line-dasharray'),hitOpacity:map.getPaintProperty('rockdev-access-paths','line-opacity')};},app);
  assert.deepEqual(access.features.map(f=>f.geometry.type),['LineString','LineString']);
  assert(access.features.every(f=>f.geometry.type==='LineString'),'Normal approaches must not display point handles');assert.equal(access.features[0].properties.connector,true);assert.equal(access.features[1].properties.connector,false);assert.deepEqual(access.dash,[1,2]);assert.equal(access.hitOpacity,0);
  await section.locator('canvas.maplibregl-canvas').scrollIntoViewIfNeeded();
  // Independently discover the React-held production map; the fixture's public
  // reference is used only to verify identity after discovery has succeeded.
  const mounted=await section.evaluateHandle(findMountedAccessMap);
  const inspection=await mounted.evaluate(async(map,app)=>({
    sameMap:map===window.accessMaps[app],sourceType:(await map.getSource('rockdev-access-overlay').getData()).type,
    queryAvailable:Array.isArray(map.queryRenderedFeatures({layers:['rockdev-access-paths']})),
  }),app);
  assert.deepEqual(inspection,{sameMap:true,sourceType:'FeatureCollection',queryAvailable:true});
  const hoverPoint=await page.evaluate(app=>{const map=window.accessMaps[app],p=map.project([-7.9998,39.6]),r=map.getCanvas().getBoundingClientRect();return {x:r.left+p.x,y:r.top+p.y};},app);
  await page.mouse.move(hoverPoint.x,hoverPoint.y+8);
  await page.waitForFunction(app=>JSON.stringify(window.accessMaps[app].getFilter('rockdev-access-hover')).includes('parking-link'),app);
  const rendered=await mounted.evaluate(map=>{const p=map.project([-7.9998,39.6]);
    return map.queryRenderedFeatures([[p.x-10,p.y-10],[p.x+10,p.y+10]],{layers:['rockdev-access-paths']})
      .some(feature=>feature.properties?.lineId==='parking-link');});
  assert(rendered,'Independently discovered mounted source must expose the real rendered route');
  console.log(JSON.stringify({event:'mounted-access-map-qualified',app,...inspection,renderedRoute:true}));
  await mounted.dispose();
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
 // Exercise selection dismissal through the mounted React MapView, after the user has moved away
 // from the opening frame. Clearing selection must neither pan, zoom, nor start a camera animation.
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:844});
  for(const app of ['Rockdev','Rockdb']){
   const section=page.getByRole('region',{name:app,exact:true});
   await section.getByRole('button',{name:'Open container',exact:true}).click();
   await page.waitForFunction(app=>!window.accessMaps[app].isMoving(),app);
   const before=await page.evaluate(app=>{
    const map=window.accessMaps[app];map.jumpTo({center:[-8.005,39.605],zoom:map.getZoom()+1,bearing:31});
    const probe={moves:0,onMove:()=>probe.moves++};window.closeProbe=probe;map.on('movestart',probe.onMove);
    return {center:map.getCenter().toArray(),zoom:map.getZoom(),bearing:map.getBearing(),pitch:map.getPitch()};
   },app);
   await section.getByRole('button',{name:'Close container',exact:true}).click();
   await page.waitForTimeout(500);
   const after=await page.evaluate(app=>{
    const map=window.accessMaps[app],probe=window.closeProbe;map.off('movestart',probe.onMove);
    return {camera:{center:map.getCenter().toArray(),zoom:map.getZoom(),bearing:map.getBearing(),pitch:map.getPitch()},moves:probe.moves};
   },app);
   assert.deepEqual(after.camera,before,JSON.stringify({app,width,before,after}));assert.equal(after.moves,0);
   assert.equal(await section.getByRole('button',{name:'Close container',exact:true}).isDisabled(),true);
   const openingZoom=await page.evaluate(app=>{
    const map=window.accessMaps[app];
    const fit=map.cameraForBounds([[-8.002,39.599],[-7.998,39.601]],{padding:0,bearing:map.getBearing(),maxZoom:22}).zoom;
    return Math.max(0,Math.floor((fit+1e-7)*4)/4-.5);
   },app);
   // Reopening a sector returns to its exact fit-minus-two step, including after zooming closer.
   await section.getByRole('button',{name:'Open container',exact:true}).click();
   await page.waitForFunction(({app,zoom})=>{const map=window.accessMaps[app],center=map.getCenter();return !map.isMoving()&&Math.abs(map.getZoom()-zoom)<1e-7&&Math.abs(center.lng+8)<1e-6&&Math.abs(center.lat-39.6)<1e-6;},{app,zoom:openingZoom})
    .catch(async error=>{console.error('Container reopen camera',JSON.stringify({app,width,before,openingZoom,after:await page.evaluate(app=>{const map=window.accessMaps[app];return {center:map.getCenter().toArray(),zoom:map.getZoom(),moving:map.isMoving()};},app)}));throw error;});
   await section.getByRole('button',{name:'Close container',exact:true}).click();
   const leafCases=[
    {label:'region scale',startZoom:4,endZoom:16,visible:true},
    {label:'visible neighborhood',startZoom:14,endZoom:14,visible:true,nearLeftEdge:true},
    {label:'offscreen close-up',startZoom:21,endZoom:21,visible:false},
   ];
   for(const name of ['Open gym','Open boulder'])for(const scenario of leafCases){
    const before=await page.evaluate(({app,scenario})=>{
     const map=window.accessMaps[app],canvas=map.getCanvas();
     map.jumpTo({center:scenario.nearLeftEdge?[-8,39.6]:[-9,39],zoom:scenario.startZoom,bearing:0});
     if(scenario.nearLeftEdge)map.jumpTo({center:map.unproject([canvas.clientWidth-8,canvas.clientHeight/2])});
     const p=map.project([-8,39.6]);
     return {x:p.x,y:p.y,width:canvas.clientWidth,height:canvas.clientHeight};
    },{app,scenario});
    const context=JSON.stringify({app,width,name,scenario,before});
    assert.equal(before.x>=0&&before.x<=before.width&&before.y>=0&&before.y<=before.height,scenario.visible,context);
    if(scenario.nearLeftEdge)assert.ok(before.x<23,context);
    await section.getByRole('button',{name,exact:true}).click();
    // The point must finish inside the rendered map. An edge hit pans clear of
    // the left controls. At regional scale a pick opens the neighborhood, and
    // a close-up pick keeps its current zoom even when the object was offscreen.
    await page.waitForFunction(({app,scenario})=>{
     const map=window.accessMaps[app],p=map.project([-8,39.6]),canvas=map.getCanvas();
     return !map.isMoving()&&Math.abs(map.getZoom()-scenario.endZoom)<1e-7&&
       p.x>=(scenario.nearLeftEdge?23:0)&&p.x<=canvas.clientWidth&&p.y>=0&&p.y<=canvas.clientHeight;
    },{app,scenario}).catch(async error=>{
     console.error('Leaf selection camera',context,await page.evaluate(app=>{
      const map=window.accessMaps[app],p=map.project([-8,39.6]);
      return {zoom:map.getZoom(),moving:map.isMoving(),x:p.x,y:p.y};
     },app));
     throw error;
    });
    await section.getByRole('button',{name:'Close container',exact:true}).click();
   }
  }
 }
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
 for(const width of [1440,650]){
  await page.setViewportSize({width,height:1000});
  for(const app of ['Rockdev','Rockdb']){
   const result=await page.evaluate(async({app,moduleRoot})=>{
    const {exploreMapNode,mapHierarchyViewport,containerSelection}=await import(moduleRoot+'/map/selection-camera.ts');
    const {hierarchyContext}=await import(moduleRoot+'/map/container-footprints.ts');
    const {buildMapNodesV1}=await import(moduleRoot+'/map/hierarchy.ts');
    const map=window.accessMaps[app];
    // A viewport change queues MapLibre's ResizeObserver; settle it before waiting on the camera's moveend.
    map.stop();map.resize();
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const sector={placeId:'zoom-sector',name:'Sector',kind:'SECTOR',parentPlaceId:null,labelPoint:{coordinates:[-8,39.6]},
      parkingBounds:[[-8.004,39.598],[-8.004,39.598]],footprint:{type:'Polygon',coordinates:[[[-8.002,39.599],[-7.998,39.599],[-7.998,39.601],[-8.002,39.599]]]}};
    const boulder={placeId:'zoom-boulder',name:'Boulder',kind:'BOULDER',parentPlaceId:'zoom-sector',location:{coordinates:[-8,39.6]}};
    const places=[sector,boulder],ids=new Set(places.map(p=>p.placeId));
    const {node,intent}=containerSelection(sector);
    const fits=()=>{const {clientWidth:w,clientHeight:h}=map.getCanvas();
      return [[-8.004,39.598],[-8.002,39.599],[-7.998,39.599],[-7.998,39.601],[-8.002,39.601]].map(p=>map.project(p)).every(p=>p.x>=-.01&&p.x<=w+.01&&p.y>=-.01&&p.y<=h+.01);};
    map.jumpTo({center:[-8,39.6],zoom:15});
    await new Promise(resolve=>{map.once('moveend',resolve);exploreMapNode(map,node,{intent,fitBounds:true,maximumZoom:22});});
    const clicked=map.getZoom(),view=mapHierarchyViewport(map,places),openFits=fits();
    const opened=hierarchyContext(places,undefined,ids,clicked,view);
    const selected=hierarchyContext(places,'zoom-sector',ids,clicked,view);
    const openMarkers=buildMapNodesV1(places,clicked,view).map(n=>n.placeId);
    await new Promise(resolve=>{map.once('moveend',resolve);exploreMapNode(map,node,{direction:'close'});});
    const closedZoom=map.getZoom(),closedView=mapHierarchyViewport(map,places);
    const closed=hierarchyContext(places,undefined,ids,closedZoom,closedView);
    return {clicked,closedZoom,openFits,closedFits:fits(),selected:selected.accessSectorIds,
      opened:opened.accessSectorIds,closed:closed.accessSectorIds,openMarkers,closedMarkers:buildMapNodesV1(places,closedZoom,closedView).map(n=>n.placeId)};
   },{app,moduleRoot:'/@fs'+fileURLToPath(new URL('../../src',import.meta.url))});
   assert.equal(result.openFits,true,JSON.stringify({app,width,...result}));assert.equal(result.closedFits,true);
   assert.equal(result.clicked-result.closedZoom,.25);assert.equal(result.clicked*4,Math.round(result.clicked*4));
   assert.deepEqual(result.selected,['zoom-sector']);assert.deepEqual(result.opened,['zoom-sector']);assert.deepEqual(result.closed,[]);
   assert.deepEqual(result.openMarkers,['zoom-boulder']);assert.deepEqual(result.closedMarkers,['zoom-sector']);
  }
 }
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:844});
  const search=page.getByRole('region',{name:'Search visibility'});await search.scrollIntoViewIfNeeded();
  const position=await search.evaluate(el=>({top:el.getBoundingClientRect().top,poi:el.querySelector('[aria-label="Places & POIs"] [data-ui=list-item] button')?.getBoundingClientRect().bottom}));
  assert(position.poi-position.top<275,'An empty inventory must leave the first POI visible inside a mobile map panel: '+JSON.stringify(position));
  assert.equal(await search.getByLabel('List mode').isVisible(),false);
  await search.getByRole('button',{name:'Town POI',exact:true}).click();assert.equal(await search.locator('output').textContent(),'Town POI');
  await search.getByText('Places & POIs',{exact:true}).first().click();
  assert.equal(await search.locator('.rockexplorer-list').count(),0);
  await search.getByText('All',{exact:true}).click();
 }
 assert.deepEqual(errors,[]);
 console.log('Both adapters passed desktop/mobile list selection, map lifecycle, independent actions and revision-bound topo legend checks.');
}finally{await browser?.close();await server.close();}
