import tailwindcss from '@tailwindcss/vite';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import {chromium} from 'playwright-core';
const server=await createServer({root:fileURLToPath(new URL('.',import.meta.url)),configFile:false,plugins:[tailwindcss()],
 resolve:{alias:{'@topomare/rockexplorer':fileURLToPath(new URL('../../src',import.meta.url))}},
 cacheDir:process.env.VITE_CACHE_DIR??'node_modules/.vite',server:{host:'127.0.0.1',port:0,fs:{allow:[fileURLToPath(new URL('../..',import.meta.url))]}}});
let browser;
try{
 await server.listen();browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:1000,height:800}}),errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto(server.resolvedUrls.local[0]+'gym-groups.html');
 await page.locator('canvas.maplibregl-canvas').waitFor();
 await page.waitForFunction(()=>window.gymMap?.getLayer('rockexplorer-gym-groups'));
 const map=await page.evaluateHandle(()=>window.gymMap);
 await map.evaluate(map=>new Promise(resolve=>map.loaded()?resolve():map.once('idle',resolve)));
 const group=await map.evaluate(map=>map.queryRenderedFeatures({layers:['rockexplorer-gym-groups']}).map(feature=>({properties:feature.properties,geometry:feature.geometry})));
 assert.equal(group.length,1);assert.equal(group[0].properties.count,2);
 const pins=page.locator('svg[data-map-markers="vector"]');
 await pins.locator('[data-pin] [data-badge=count]').waitFor({state:'attached'});
 assert.equal(await pins.locator('[data-pin] [data-ring]').getAttribute('data-ring'),'12/12/0/0');
 assert.equal(await pins.evaluate(el=>getComputedStyle(el).pointerEvents),'none');
 // The same group crosses native tile zooms. Its SVG must stay centered
 // on the projected group coordinate, including at fractional scales.
 for(const zoom of [16.75,15.95,16.05,17]){
   await map.evaluate((map,zoom)=>new Promise(resolve=>{
     map.once('idle',()=>resolve(true));map.jumpTo({zoom});
   }),zoom);
   const drift=await pins.locator('[data-pin]').evaluate(pin=>{
     const {x,y}=window.gymMap.project([-9.000015,38]);
     const {e,f}=pin.transform.baseVal.getItem(0).matrix;
     return Math.hypot(e-x,f-y);
   });
   assert.ok(drift<0.01,'group drifted '+drift+'px at zoom '+zoom);
 }
 const click=async (coordinate,dx=0,dy=0)=>{
   const p=await map.evaluate((map,{coordinate,dx,dy})=>{
     const point=map.project(coordinate),b=map.getCanvas().getBoundingClientRect();
     const x=point.x+dx,y=point.y+dy,layers=['rx-area-paths-stroke'];
     return {x:b.left+x,y:b.top+y,exact:map.queryRenderedFeatures([x,y],{layers}).length,
       nearby:map.queryRenderedFeatures([[x-5,y-5],[x+5,y+5]],{layers}).length};
   },{coordinate,dx,dy});
   assert.ok(p.nearby,'walking stroke must compete for the click');
   assert.equal(Boolean(p.exact),dy===0);
   await page.mouse.click(p.x,p.y);
 };
 await click(group[0].geometry.coordinates);
 await page.waitForFunction(()=>window.gymMap.getZoom()>16&&!window.gymMap.isMoving()&&window.gymMap.queryRenderedFeatures({layers:['rockexplorer-gym-groups']}).length===0);
 const openedZoom=await map.evaluate(map=>map.getZoom());assert(openedZoom>16);
 assert.equal(await map.evaluate(map=>map.queryRenderedFeatures({layers:['rockexplorer-gym-groups']}).length),0);
 await pins.locator('[data-pin] [data-badge=count]').waitFor({state:'detached'});
 await page.waitForFunction(()=>document.querySelectorAll('[data-map-markers] [data-pin]').length===2);
 await click([-9,38]);
 await page.getByLabel('Selected gym').filter({hasText:/^a$/}).waitFor();
 await page.waitForTimeout(500);assert.equal(await map.evaluate(map=>map.getZoom()),openedZoom,'Selecting a member must not undo cluster expansion');
 assert.equal(await map.evaluate(map=>map.queryRenderedFeatures({layers:['rockexplorer-gym-groups']}).length),0);
 // The stroke wins outside the artwork, even with only its touch tolerance.
 await click([-9,38],90,5);
 await page.getByLabel('Selected gym').filter({hasText:/^walk$/}).waitFor();
 await click([-9,38],0,5);
 await page.getByLabel('Selected gym').filter({hasText:/^a$/}).waitFor();
 console.log('Group and individual pins retain direct hits over a walking stroke. Exposed stroke remains selectable.');
 const artwork=await page.evaluate(async root=>{
  // Gym groups keep the wall visible around a clear count and a full discipline ring.
  const {groupMarkerImage}=await import(root+'/map/group-artwork.ts');const {DISCIPLINE_COLORS}=await import(root+'/map/discipline-mix.ts');
  await (await import(root+'/map/place-artwork.ts')).loadPlaceArtwork();
  const group=groupMarkerImage(22,0,{BOULDERING:12,SPORT:12,TRAD:0,UNKNOWN:0},true);
  const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
  const count=hex=>{const [r,g,b]=rgb(hex);let n=0;for(let i=0;i<group.data.length;i+=4)if(Math.abs(group.data[i]-r)<8&&Math.abs(group.data[i+1]-g)<8&&Math.abs(group.data[i+2]-b)<8&&group.data[i+3]>240)n++;return n;};
  return {wall:count('#004e65'),yellow:count('#ffe02b'),pink:count('#ff498c'),ink:count('#142e3d'),bouldering:count(DISCIPLINE_COLORS.BOULDERING),sport:count(DISCIPLINE_COLORS.SPORT),trad:count(DISCIPLINE_COLORS.TRAD)};
 },'/@fs'+fileURLToPath(new URL('../../src',import.meta.url)));
 assert(artwork.wall>500&&artwork.yellow>100&&artwork.pink>100&&artwork.ink>150,JSON.stringify(artwork));
 assert(artwork.bouldering>500&&artwork.sport>500,JSON.stringify(artwork));assert.equal(artwork.trad,0);
 const results=await page.evaluate(async root=>{
  const {detailedImageId,groupImageFactory,groupMarkerImage}=await import(root+'/map/group-artwork.ts')
  const {loadPlaceArtwork}=await import(root+'/map/place-artwork.ts')
  const {hitsPin}=await import(root+'/map/marker-layout.ts')
  await loadPlaceArtwork()
  const mix={BOULDERING:12,SPORT:8,TRAD:4,UNKNOWN:0}
  const pixels=(image,x,y)=>4*((image.height/2+y)*image.width+image.width/2+x)
  const results=[]
  for(const kind of ['CLIFF','BOULDER','REGION','AREA','SECTOR','CLIMBING_FACILITY']){
    const make=zoom=>groupImageFactory(detailedImageId(kind,'DEVELOPMENT_ADVANCED',zoom,false,mix))()
    const base=make(9),detail=make(16),group=groupMarkerImage(1234,0,mix,kind)
    for(const badged of [detail,group]){
      let changed=0
      for(let y=-120;y<120;y++)for(let x=-120;x<120;x++){
        if((x+.5)**2+(y+.5)**2>120**2)continue
        const a=pixels(base,x,y),b=pixels(badged,x,y)
        for(let i=0;i<4;i++)if(base.data[a+i]!==badged.data[b+i])changed++
      }
      if(changed)results.push([kind,changed])
    }
    if(!group.data[pixels(group,138,-132)+3])results.push([kind,'count missing'])
    if(kind!=='CLIMBING_FACILITY'&&!detail.data[pixels(detail,-132,132)+3])results.push([kind,'stage missing'])
  }
  const map={getZoom:()=>12,project:()=>({x:100,y:100})}
  const feature={geometry:{type:'Point',coordinates:[0,0]},properties:{nodeKind:'COUNT_GROUP',count:1234,groupOffset:'[0,0]'}}
  if(hitsPin(map,[58,124],feature)||!hitsPin(map,[142,78],feature))results.push('incorrect hit')
  return results
 },'/@fs'+fileURLToPath(new URL('../../src',import.meta.url)))
 assert.deepEqual(results,[])
 const discovery=await page.evaluate(async root=>{
  // Both discovery groups keep their counts outside the face.
  const {discoveryGroupImage,groupMarkerImage}=await import(root+'/map/group-artwork.ts');const {leadKeys,leadPalette}=await import(root+'/map/lead-artwork.ts');const {OPPORTUNITY_COLOR,SEARCH_LENS_COLOR,placeMarkerImage,loadPlaceArtwork,markerGeometry,MARKER_IMAGE_SCALE}=await import(root+'/map/place-artwork.ts');
  const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
  const count=(image,hex,faceOnly=false)=>{const [r,g,b]=rgb(hex);let n=0;for(let i=0;i<image.data.length;i+=4)if((!faceOnly||Math.hypot(i/4%image.width-image.width/2,Math.floor(i/4/image.width)-image.height/2)<120)&&Math.abs(image.data[i]-r)<10&&Math.abs(image.data[i+1]-g)<10&&Math.abs(image.data[i+2]-b)<10&&image.data[i+3]>240)n++;return n;};
  const search=discoveryGroupImage('SEARCH_AREA','24',false),opportunity=discoveryGroupImage('OPPORTUNITY','86',false),selected=discoveryGroupImage('OPPORTUNITY','86',true);
  const small=discoveryGroupImage('OPPORTUNITY','1.2k',false,120),legacy=groupMarkerImage(0,86,{BOULDERING:0,SPORT:0,TRAD:0,UNKNOWN:24});
  await loadPlaceArtwork();
  const cliff=placeMarkerImage('CLIFF'),lead=placeMarkerImage('MACHINE_CLIFF');
  const inside=(markerGeometry.disc.r-2)*MARKER_IMAGE_SCALE;
  const bleed=(lead.width-cliff.width)/2;
  for(let i=0;i<cliff.data.length;i+=4){
    const offset=i+4*(bleed*lead.width+bleed+Math.floor(i/(4*cliff.width))*(lead.width-cliff.width));
    const x=i/4%cliff.width+.5-cliff.width/2,y=Math.floor(i/4/cliff.width)+.5-cliff.height/2;
    if(Math.hypot(x,y)<inside&&cliff.data.subarray(i,i+4).some((v,j)=>v!==lead.data[offset+j]))throw Error('Cliff lead must keep the confirmed cliff landscape');
  }
  if(!count(lead,OPPORTUNITY_COLOR))throw Error('Cliff lead lost its amber rim');
  for(const key of leadKeys){
    const pin=placeMarkerImage(key),group=discoveryGroupImage('OPPORTUNITY','123',false,cliff.width,key);
    if(key!=='LEAD'){
      const limit=(pin.width-cliff.width)/2;
      if(!limit||!pin.data.some((v,i)=>i%4===0&&i/4%pin.width<limit&&Math.floor(i/4/pin.width)<limit&&v===255&&pin.data[i+1]===191&&pin.data[i+2]===49))throw Error('Missing lead badge for '+key);
    }
    const dx=(group.width-pin.width)/2,dy=(group.height-pin.height)/2;
    // Compare the face exactly. Subpixel rounding on the outer badge halo
    // can vary when the bitmap grows to accommodate a wider count.
    for(let i=0;i<pin.data.length;i+=4){
      if(!pin.data[i+3])continue;
      const x=i/4%pin.width,y=Math.floor(i/(4*pin.width)),j=4*((y+dy)*group.width+x+dx);
      const halo=(x<(pin.width-cliff.width)/2||y<(pin.height-cliff.height)/2)&&pin.data[i+3]<255;
      if(pin.data.subarray(i,i+4).some((v,k)=>Math.abs(v-group.data[j+k])>(halo?5:0)))throw Error('Count changed the '+key+' face');
    }
  }
  return {searchLens:count(search,SEARCH_LENS_COLOR),searchAmber:count(search,OPPORTUNITY_COLOR),opportunityAmber:count(opportunity,leadPalette.fill),
    opportunityLens:count(opportunity,SEARCH_LENS_COLOR,true),navy:count(selected,'#102a43')-count(opportunity,'#102a43'),small:[small.width,small.height],
    legacySame:legacy.data.every((value,i)=>value===opportunity.data[i])};
 },'/@fs'+fileURLToPath(new URL('../../src',import.meta.url)));
 assert(discovery.searchLens>2000&&discovery.searchAmber===0,JSON.stringify(discovery));
 assert(discovery.opportunityAmber>2000&&discovery.opportunityLens===0,JSON.stringify(discovery));
 assert(discovery.navy>500,JSON.stringify(discovery));assert.deepEqual(discovery.small,[324,198]);assert(discovery.legacySame,JSON.stringify(discovery));
 assert.deepEqual(errors,[]);
 console.log('Gym group discipline ring, group expansion, individual pin selection and discovery group markers passed in the browser.');
}finally{await browser?.close();await server.close();}
