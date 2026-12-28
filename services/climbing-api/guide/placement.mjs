// Read-only member check. The mounted map helper is the same one as the browser tests.
import {findMountedAccessMap} from '../../../test/browser/mounted-access-map.mjs'

export function assess(scope,views){
  views=views.filter(v=>v.stable)
  const observed=new Set(views.flatMap(v=>v.rendered))
  const missing=scope.rocks.filter(r=>r.point&&!observed.has(r.id)).map(r=>r.id)
  const unexpected=scope.rocks.filter(r=>!r.point&&observed.has(r.id)).map(r=>r.id)
  const sectorSeen=observed.has(scope.sectorId)
  const opening=views.find(v=>v.opening)
  const parent=views.filter(v=>v.rendered.includes(scope.sectorId)).sort((a,b)=>a.zoom-b.zoom)[0]
  const expansion=parent&&views.some(v=>v.zoom>parent.zoom&&scope.rocks.some(r=>r.point&&
      v.rendered.includes(r.id)&&!parent.rendered.includes(r.id)))
  const outlineSeen=views.some(v=>v.activeSector===scope.sectorId)
  return {sectorSeen,outlineSeen,openingOutline:opening?.activeSector===scope.sectorId,openingVisible:!!opening?.rendered.includes(scope.sectorId),missing,unexpected,
    zoomExpansion:!!expansion,unplaced:scope.rocks.filter(r=>!r.point).map(r=>r.id)}
}

export async function inspectPlacement(page,base,scope,save=async()=>{}){
  const origin=new URL(base).origin
  const pause=n=>page.waitForTimeout(n)
  const result={sectorId:scope.sectorId,checks:[]}
  for(const [width,height] of [[1440,940],[412,860]]){
    await page.setViewportSize({width,height})
    if(new URL(page.url()).origin!==origin)throw Error('wrong origin')
    await page.evaluate(id=>{
      history.pushState({},'','/?view=list&selected='+encodeURIComponent(id))
      dispatchEvent(new PopStateEvent('popstate'))
    },scope.sectorId)
    const detail=page.locator('.rx-detail:visible').first()
    await detail.locator('h2').filter({hasText:scope.name}).waitFor()
    const url=new URL(page.url())
    if(url.searchParams.get('selected')!==scope.sectorId)throw Error('wrong selection')
    await detail.getByRole('button',{name:'Show on map',exact:true}).first().click()
    await page.waitForURL(u=>u.origin===origin&&u.searchParams.get('view')==='map')
    await page.locator('canvas.maplibregl-canvas:visible').first().waitFor()
    let handle
    for(let i=0;i<24;i++){
      try{handle=await page.evaluateHandle(findMountedAccessMap,'rockdev-places');break}
      catch{await pause(500)}
    }
    if(!handle)throw Error('No mounted place layer')
    try{
      const views=[]
      const ids=[scope.sectorId,...scope.rocks.map(x=>x.id)]
      for(const zoom of [null,17,18,20]){
        if(zoom!==null)await handle.evaluate((map,opts)=>map.jumpTo(opts)&&null,{zoom,center:scope.centre})
        await pause(zoom===null?3000:1000)
        // The vector source can still reflect the previous camera. Wait for the
        // new source and rendered features to agree across consecutive frames.
        let prior,seen
        for(let attempt=0;attempt<14;attempt++){
          const sample=await handle.evaluate(async(map,ids)=>{
          if(map.isMoving()||!map.getLayer('rockdev-places')||!map.isSourceLoaded('rockdev-places'))return null
          const features=map.queryRenderedFeatures({layers:['rockdev-places']})
          const rendered=[...new Set(features.map(x=>x.properties.id).filter(id=>ids.includes(id)))]
          const data=await map.getSource('rockdev-places').getData()
          const markers=data.features.filter(x=>ids.includes(x.properties.id)).map(x=>({
            id:x.properties.id,point:x.geometry.coordinates,sketch:!!x.properties.sketch}))
          const layers=['rockdev-selected-footprint-line','rockdev-selected-footprint-sketch'].filter(l=>map.getLayer(l))
          const outline=layers.length && map.queryRenderedFeatures({layers}).find(f=>
            f.properties.id===ids[0] && f.properties.kind==='SECTOR' && f.properties.active===true)
          const activeSector=outline?.properties.id??null
          return {zoom:map.getZoom(),rendered,markers,activeSector}
          },ids)
          if(sample){
            seen=sample
            const current=JSON.stringify(sample)
            if((sample.activeSector || (sample.rendered.length&&sample.markers.length)) && current===prior&&
                sample.rendered.every(id=>sample.markers.some(m=>m.id===id))){
              seen.stable=true
              break
            }
            prior=current
          }else prior=null
          await pause(500)
        }
        if(!seen)throw Error('map did not settle')
        views.push({...seen,stable:!!seen.stable,opening:zoom===null})
      }
      const urlMap=new URL(page.url())
      result.checks.push({width,url:url.search,urlMap:urlMap.search,views,...assess(scope,views)})
      await save(result)
    }finally{await handle.dispose()}
  }
  return result
}
