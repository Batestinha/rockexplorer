// Run from the Explorer checkout with the parity browser.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import ts from 'typescript'
import { chromium } from 'playwright-core'

// A single z0 MVT with a vertical line from (2048,512) to (2048,3584)
// in boundaries, boundary=protected_area and name=unreported.
const tile = Buffer.from('GlZ4AgoKYm91bmRhcmllcxITEgQAAAEBGAIiCQmAIIAICgCAMBoIYm91bmRhcnkiEAoOcHJvdGVjdGVkX2FyZWEaBG5hbWUiDAoKdW5yZXBvcnRlZCiAIA==', 'base64')
const source = await readFile(new URL('../../packages/rock-explorer/src/rendered-boundaries.ts', import.meta.url), 'utf8')
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage({ viewport: {width: 620, height: 480}, deviceScaleFactor: 2 })
  await page.route('**/*', route => route.request().url() === 'https://fixture.invalid/0/0/0'
    ? route.fulfill({body: tile, headers:{'Access-Control-Allow-Origin':'*'}}) : route.abort())
  await page.setContent('<div id="map" style="position:absolute;left:40px;top:50px;width:401px;height:301px"></div>')
  await page.addScriptTag({path: createRequire(import.meta.url).resolve('maplibre-gl')})
  const js = ts.transpileModule(source, {compilerOptions:{target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.ESNext}})
  await page.addScriptTag({type:'module', content: js.outputText + '\nwindow.observe = observeBoundaries'})
  await page.waitForFunction(() => window.observe)
  const result = await page.evaluate(async () => {
    const source = 'rockdev-map-fixture', owner = 'rockdev-selected-footprint'
    const map = new maplibregl.Map({ container:'map', center:[0,0], zoom:0, attributionControl:false,
      style:{ version:8, sources:{[source]:{type:'vector', tiles:['https://fixture.invalid/{z}/{x}/{y}'],maxzoom:0}},
        layers:[{id:'rockdev-outdoor:fixture:boundaries',source,'source-layer':'boundaries',type:'line',
          paint:{'line-color':['case',['==',['get','boundary'],'protected_area'],'#7a9470','#9b849b'],
            'line-width':0.8,'line-dasharray':[5,3]}}] } })
    const idle = () => new Promise((resolve,reject) => {
      const timer=setTimeout(()=>reject(Error('Fixture map failed to settle')),8000)
      map.once('idle',()=>{clearTimeout(timer);resolve()})
    })
    await idle()
    const sample = (x=240) => {
      const detail={x,y:200}
      map.getCanvas().dispatchEvent(new CustomEvent('rockexplorer:boundaries',{detail}))
      return detail.result
    }
    const id = '12345678-4321-4321-8321-000000000001'
    let remove = window.observe(map, {id,kind:'REGION',geometry:{type:'Point'},extent:null,
      view:{record:{spatial:{footprint:null}}}})
    const point = sample(), near = sample(242), empty = sample(260)
    remove()
    const extent = {type:'Polygon',coordinates:[[[0,-15],[0,15],[24,15],[24,-15],[0,-15]]]}
    map.addSource(owner,{type:'geojson',data:{type:'Feature',geometry:extent,
      properties:{placeId:id,kind:'AREA',color:'#22d3ee',name:'unreported'}}})
    map.addLayer({id:owner+'-line',type:'line',source:owner,paint:{'line-width':3,'line-color':['get','color']}})
    await idle()
    remove = window.observe(map,{id,kind:'AREA',extent,view:{record:{spatial:{footprint:extent}}}})
    const area = sample()
    remove()
    remove = window.observe(map,undefined)
    const discovery = sample()
    const terrain = 'rockdev-map-terrain'
    map.addSource(terrain,{type:'geojson',data:{type:'Feature',
      geometry:{type:'LineString',coordinates:[[-24,0],[24,0]]},
      properties:{elevation:0,interval:100,name:'unreported',boundary:'unreported'}}})
    map.addLayer({id:'rockdev-overlay:terrain:contours',type:'line',source:terrain,
      paint:{'line-width':1.6,'line-color':'#8b694a','line-opacity':.72}})
    await idle()
    const contour = sample(220)
    const spot = {type:'Point',coordinates:[0,0]}
    const places = 'rockdev-places'
    map.addSource(places,{type:'geojson',data:{type:'Feature',geometry:spot,
      properties:{nodeKind:'PLACE',kind:'AREA',id,name:'unreported',sketch:true}}})
    map.addLayer({id:'rockdev-place-halo',source:places,type:'circle',paint:{'circle-radius':10}})
    const pois = 'rockdev-map-local'
    map.addSource(pois,{type:'geojson',data:{type:'Feature',geometry:spot,
      properties:{symbol:'viewpoint',name:'unreported',id,placeId:id,kind:'AREA'}}})
    map.addImage('sample',{width:16,height:16,data:new Uint8Array(16*16*4).fill(255)})
    map.addLayer({id:'rockdev-outdoor:local:poi-symbols',source:pois,type:'symbol',
      layout:{'icon-image':'sample','icon-allow-overlap':true}})
    await idle()
    const symbols=sample()
    const el=document.createElement('button')
    el.className='rx-unknown-position'
    el.setAttribute('aria-label','unreported')
    el.style.cssText='position:absolute;width:44px;height:44px;left:0;top:0'
    Object.assign(el.dataset,{kind:'SECTOR',anchor:id,unlocatedAction:'select',
      unlocatedId:'12345678-4321-4321-8321-000000000002'})
    const marker=new maplibregl.Marker({element:el}).setLngLat([0,0]).addTo(map)
    await new Promise(requestAnimationFrame)
    const single=sample()
    Object.assign(el.dataset,{kind:'GROUP',count:'4',unlocatedAction:'chooser'})
    const group=sample()
    el.className='rx-waiting-place maplibregl-marker'
    const waiting=sample()
    marker.remove()
    const cover = document.createElement('button')
    cover.style.cssText='position:fixed;left:235px;top:195px;width:20px;height:20px'
    document.body.append(cover)
    const covered = sample()
    remove()
    const detached = sample()
    map.remove()
    return { point, near, empty, area, discovery, contour, symbols, single, group, waiting, covered, detached }
  })
  const { point, near, empty, area, discovery, contour, symbols, single, group, waiting, covered, detached } = result
  assert.equal(point.detail.extent, null)
  assert.equal(point.detail.recordFootprint, null)
  assert.equal(point.hits.length, 1)
  assert.deepEqual(point.hits[0], {role:'basemap',source:'rockdev-map-fixture',sourceLayer:'boundaries',
    layer:'rockdev-outdoor:fixture:boundaries',type:'line',tags:{boundary:'protected_area'},owner:null,
    color:'#7a9470',opacity:null,width:0.8,dash:[5,3],nearby:false})
  assert.equal(near.hits[0].nearby, true)
  assert.deepEqual(empty.hits, [])
  assert.equal(area.detail.extent, 'Polygon')
  assert.equal(area.detail.recordFootprint, 'Polygon')
  assert.equal(area.hits[0].role, 'climbing-footprint')
  assert.equal(area.hits[0].color, '#22d3ee')
  assert.equal(area.hits[0].owner.selected, true)
  assert.equal(area.hits[1].role, 'basemap')
  assert.equal(discovery.hits[0].owner.selected, false)
  assert.equal(discovery.detail, null)
  assert.equal(contour.hits[0].role, 'overlay')
  assert.deepEqual(contour.hits[0].tags, {elevation:0,interval:100})
  assert.equal(contour.hits[0].opacity, .72)
  const poi=symbols.hits.find(hit=>hit.type==='symbol')
  assert.equal(poi.role,'basemap')
  assert.equal(poi.tags.symbol,'viewpoint')
  assert.equal(poi.owner,null)
  const halo=symbols.hits.find(hit=>hit.type==='circle')
  assert.equal(halo.role,'climbing-marker')
  assert.equal(halo.owner.id,area.detail.id)
  assert.equal(single.button.kind,'SECTOR')
  assert.equal(single.button.displayAnchor,area.detail.id)
  assert.equal(single.button.id,'12345678-4321-4321-8321-000000000002')
  assert.equal(single.button.action,'select')
  assert(single.button.named && single.button.focusable)
  assert.equal(single.position,null)
  assert.deepEqual(single.hits,[])
  assert.equal(group.button.id,null)
  assert.equal(group.button.count,4)
  assert.equal(group.button.action,'chooser')
  assert.equal(waiting.error,'obstructed')
  assert.equal(covered.error, 'obstructed')
  assert.equal(detached, undefined)
  assert(!JSON.stringify(result).includes('unreported'))
  console.log('PASS rendered basemap, point only, owner polygon, discovery, contour, glyphs, unlocated buttons, obstruction and detach')
} finally { await browser.close() }
