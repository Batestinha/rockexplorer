import assert from 'node:assert/strict';
import {findMountedAccessMap} from './mounted-access-map.mjs';
import {choosePlaceSection} from './place-section-controls.mjs';

async function mounted(page){
  await page.locator('canvas.maplibregl-canvas').waitFor();
  for(let attempt=0;attempt<80;attempt++){
    try{const map=await page.evaluateHandle(findMountedAccessMap);await map.evaluate(map=>{window.cameraJourneyMap=map;});return map;}
    catch(error){if(attempt===79)throw error;await page.waitForTimeout(100);}
  }
}
async function trace(map){await map.evaluate(map=>{
  window.cameraJourneyTrace=[];
  if(map.__cameraJourneyTraced)return;map.__cameraJourneyTraced=true;
  const ease=map.easeTo;
  map.easeTo=function(options,...rest){window.cameraJourneyTrace.push({from:this.getZoom(),zoom:options.zoom??this.getZoom(),center:options.center});return ease.call(this,options,...rest);};
});}
const settle=page=>page.waitForFunction(()=>!window.cameraJourneyMap.isMoving());
const snapshot=map=>map.evaluate(map=>({zoom:map.getZoom(),center:map.getCenter().toArray()}));
const calls=page=>page.evaluate(()=>window.cameraJourneyTrace);
function sameCamera(actual,expected,message){assert(Math.abs(actual.zoom-expected.zoom)<1e-8&&actual.center.every((value,index)=>Math.abs(value-expected.center[index])<1e-8),message);}
async function drag(page,map){
  const box=await map.evaluate(map=>{const b=map.getCanvas().getBoundingClientRect();return {x:b.x+Math.min(200,b.width*.3),y:b.y+Math.min(200,b.height*.3)};});
  await page.mouse.move(box.x,box.y);await page.mouse.down();await page.mouse.move(box.x+85,box.y+40,{steps:8});await page.mouse.up();await settle(page);
}
/** Real compiled applications, real MapLibre, synthetic HTTP only. */
export async function cameraJourneys({page,app,base,sectorId,areaId,boulderId,mobile,areaDetail,accessPoints}){
  const url=(id,zoom)=>app==='rockdev'?`${base}/?view=map&place=${id}&map=-9.091%2C38.441%2C${zoom}%2C0`:`${base}/?view=map&selected=${encodeURIComponent(id)}&lng=-9.091&lat=38.441&zoom=${zoom}`;
  const evidence=[];
  if(app==='rockdb'){
    let release,requested=false;const gate=new Promise(resolve=>{release=resolve;});
    const pattern='**/api/v1/explorer/detail?**';
    await page.route(pattern,async route=>{
      if(new URL(route.request().url()).searchParams.get('id')!==sectorId)return route.fallback();
      requested=true;const response=await route.fetch();await gate;await route.fulfill({response});
    });
    let map;
    try{
      await page.goto(url(sectorId,12),{waitUntil:'domcontentloaded'});map=await mounted(page);
      await page.waitForFunction(()=>window.cameraJourneyMap.getZoom()>12&&!window.cameraJourneyMap.isMoving(),undefined,{timeout:10000});
      assert(requested,'The detail request must be held during opening');
      await page.locator('.explorer-panel-host:visible').getByRole('status').filter({hasText:'Loading…'}).waitFor({timeout:2000});
      const opened=await snapshot(map);await trace(map);release();await page.waitForLoadState('networkidle');await page.waitForTimeout(500);
      sameCamera(await snapshot(map),opened,'Detail arrival must not reframe the opened container');assert.equal((await calls(page)).length,0);
      evidence.push({journey:'open-before-detail-response',camera:opened,movesAfterDetail:await calls(page)});
    }finally{release();await page.unroute(pattern);await map?.dispose();}
  }
  await page.goto(url(sectorId,21),{waitUntil:'networkidle'});
  let map=await mounted(page);await settle(page);
  const selectedSector=await snapshot(map);
  assert(selectedSector.zoom<20,'Opening a sector uses its shared fit step even from a closer view');
  evidence.push({journey:'open-container-close-up',camera:await snapshot(map)});
  await trace(map);await choosePlaceSection(page.locator('.explorer-panel-host:visible'),'access');
  await page.waitForFunction(()=>window.cameraJourneyMap.getZoom()<20);await settle(page);await page.waitForTimeout(250);
  const approach=await map.evaluate((map,{points,app,mobile})=>{
    const west=Math.min(...points.map(p=>p[0])),east=Math.max(...points.map(p=>p[0])),south=Math.min(...points.map(p=>p[1])),north=Math.max(...points.map(p=>p[1]));
    const inset=app==='rockdev'&&mobile?document.querySelector('.explorer-panel-host:not([hidden])').getBoundingClientRect().height:0;
    const fit=map.cameraForBounds([[west,south],[east,north]],{padding:{top:0,left:0,right:0,bottom:inset},maxZoom:22}).zoom;
    const canvas=map.getCanvas();return {zoom:map.getZoom(),expected:Math.floor((fit+1e-7)*4)/4-.5,inset,
      fits:points.every(point=>{const p=map.project(point);return p.x>=0&&p.x<=canvas.clientWidth&&p.y>=0&&p.y<=canvas.clientHeight-inset;})};
  },{points:accessPoints,app,mobile});
  assert(Math.abs(approach.zoom-approach.expected)<1e-6,JSON.stringify(approach));assert(approach.fits,JSON.stringify(approach));
  assert(Math.abs(selectedSector.zoom-approach.expected)<1e-6,'Sector opening and Approaches must use the same step');
  assert.equal((await calls(page)).length,1,'Approach click must own exactly one camera move');
  await page.locator('.rockexplorer-parking-marker').first().waitFor();
  evidence.push({journey:'approach-tab-fit-minus-two',...approach,moves:await calls(page)});


  await page.locator('.explorer-panel-host:visible').getByRole('button',{name:'Close selection',exact:true}).click();
  const coordinate=app==='rockdev'?[-9.09116,38.44043]:[-9.09036,38.44043];
  await map.evaluate((map,center)=>map.jumpTo({center,zoom:20}),coordinate);
  await page.waitForFunction(({coordinate,id})=>{const map=window.cameraJourneyMap,point=map.project(coordinate);return map.queryRenderedFeatures(point,{layers:['rockdev-places']}).some(feature=>feature.properties.id===id);},{coordinate,id:boulderId});
  await trace(map);
  const pixel=await map.evaluate((map,coordinate)=>{const p=map.project(coordinate),b=map.getCanvas().getBoundingClientRect();return {x:b.x+p.x,y:b.y+p.y,localX:p.x,localY:p.y};},coordinate);
  if(mobile)await page.touchscreen.tap(pixel.x,pixel.y);else await page.locator('canvas.maplibregl-canvas').click({position:{x:pixel.localX,y:pixel.localY}});
  await page.waitForURL(url=>url.searchParams.get(app==='rockdev'?'place':'selected')===boulderId);
  await page.locator('.explorer-panel-host:visible').waitFor();await page.waitForTimeout(900);await settle(page);
  assert.equal((await snapshot(map)).zoom,20,'Clicking the individual object must retain the current zoom');
  assert((await calls(page)).length<=1,'One click must not produce multiple camera moves');
  evidence.push({journey:'click-object',camera:await snapshot(map),moves:await calls(page)});
  await trace(map);await page.setViewportSize(mobile?{width:430,height:900}:{width:1300,height:900});await page.waitForTimeout(600);
  assert.equal((await snapshot(map)).zoom,20,'A panel/viewport resize must not refit a selection');
  assert.equal((await calls(page)).length,0,'Resize must not create another selection camera move');
  evidence.push({journey:'resize-selected-object',camera:await snapshot(map)});
  await map.dispose();

  // Hold the requested identity's detail until after a genuine map gesture.
  // The selected id must reach MapView before this response arrives.
  const pattern=app==='rockdev'?`**/api/v5/rockdev/places/${areaId}?**`:'**/api/v1/explorer/detail?**';
  let release,requested=false;const gate=new Promise(resolve=>{release=resolve;});
  await page.route(pattern,async route=>{
    if(app==='rockdb'&&new URL(route.request().url()).searchParams.get('id')!==areaId)return route.fallback();
    requested=true;const response=areaDetail?undefined:await route.fetch();await gate;await route.fulfill(areaDetail?{json:areaDetail}:{response});
  });
  try{
    await page.goto(url(areaId,12),{waitUntil:'domcontentloaded'});map=await mounted(page);
    for(let i=0;!requested&&i<80;i++)await page.waitForTimeout(100);
    assert(requested,'The detail request must actually be delayed');
    await page.locator('.explorer-panel-host:visible').getByRole('status').filter({hasText:'Loading…'}).waitFor({timeout:2000});
    await drag(page,map);const afterPan=await snapshot(map);await trace(map);release();
    await page.waitForLoadState('networkidle');await page.waitForTimeout(600);await settle(page);
    sameCamera(await snapshot(map),afterPan,'Late detail must not undo manual navigation');
    assert.equal((await calls(page)).length,0,'Cancelled pending selection must not move after loading');
    evidence.push({journey:'pan-while-detail-pending',camera:afterPan,moves:await calls(page)});
  }finally{release();await page.unroute(pattern);await map?.dispose();}
  return evidence;
}
