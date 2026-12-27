/** Use only with a signed-in machine viewer. No credentials in this module.
 * Read every original and its legend on both viewport sizes. Refuse off-origin images.
 */
import {createHash} from 'node:crypto'

export async function inspectGuide(page,base,scope,save=async()=>{}){
  const origin=new URL(base).origin
  const ensure=(condition,message)=>{if(!condition)throw Error(message)}
  const result={maps:[],marked:[],directions:[],withheld:[],checked:[],mobile:false,ok:false}
  const tick=ms=>page.waitForTimeout(ms)
  const open=async id=>{
    ensure(new URL(page.url()).origin===origin,'wrong origin')
    await page.evaluate(id=>{
      history.pushState({},'','/?view=list&selected='+encodeURIComponent(id))
      dispatchEvent(new PopStateEvent('popstate'))
    },id)
    const detail=page.locator('.rx-detail:visible').first()
    await detail.locator('h2').first().waitFor()
    await tick(950)
    ensure(new URL(page.url()).searchParams.get('selected')===id,'selected ID changed')
    return detail
  }
  for(const [width,height] of [[1440,940],[412,860]]){
    await page.setViewportSize({width,height})
    const sector=await open(scope.sectorId)
    if(scope.mapViews?.length){
      const fig=sector.locator('figure.rx-gallery:visible').first()
      const seen=new Set()
      const img=fig.locator('img').first()
      for(let i=0;i<scope.mapViews.length;i++){
        if(i){
          const prior=await img.getAttribute('src')
          await fig.getByRole('button',{name:'Next image',exact:true}).first().click()
          await page.waitForFunction(([img,prior])=>img.getAttribute('src')!==prior,[await img.elementHandle(),prior])
        }
        await img.waitFor()
        const src=await img.evaluate(async i=>{await i.decode();return i.currentSrc||i.src})
        ensure(new URL(src).origin===origin,'external map')
        const response=await page.request.get(src,{maxRedirects:0})
        try{
          ensure(response.ok(),'could not read guide map')
          const sha=createHash('sha256').update(await response.body()).digest('hex')
          ensure(!seen.has(sha)&&scope.mapViews.some(v=>v.sha===sha),'wrong or duplicate guide map')
          seen.add(sha)
          result.maps.push({width,id:scope.sectorId,sha})
        }finally{await response.dispose()}
      }
    }
    for(const reason of scope.withheld??[]){
      await sector.getByText(reason,{exact:false}).first().waitFor()
      const row=result.withheld.find(x=>x.reason===reason)??{reason,sectorId:scope.sectorId}
      if(!result.withheld.includes(row))result.withheld.push(row)
      row[width===412?'mobile':'desktop']=true
    }
    for(const text of scope.directions){
      await sector.getByText(text,{exact:false}).first().waitFor()
      ensure((await sector.innerText()).replace(/\s+/gu,' ').includes(text.replace(/\s+/gu,' ')),'missing directions')
      const row=result.directions.find(x=>x.text===text)??{text,sectorId:scope.sectorId}
      if(!result.directions.includes(row))result.directions.push(row)
      row[width===412?'mobile':'desktop']=true
    }
    for(const [id,photos] of Object.entries(scope.photos)){
      if(!photos.length)continue
      const detail=await open(id)
      const seen=new Set()
      const fig=detail.locator('figure.rx-gallery:visible').filter({has:page.locator('.rx-legend-row')}).first()
      for(let index=0;index<photos.length;index++){
        const img=fig.locator('img').first()
        if(index){
          const prior=await img.getAttribute('src')
          await fig.getByRole('button',{name:'Next image',exact:true}).first().click()
          await page.waitForFunction(([img,prior])=>img.getAttribute('src')!==prior,[await img.elementHandle(),prior])
        }
        await img.waitFor()
        const src=await img.evaluate(async i=>{await i.decode();return i.currentSrc||i.src})
        ensure(new URL(src).origin===origin,'external photo')
        const response=await page.request.get(src,{maxRedirects:0})
        let sha
        try{
          ensure(response.ok(),'could not read photo')
          sha=createHash('sha256').update(await response.body()).digest('hex')
        }finally{await response.dispose()}
        const entry=photos.find(x=>x.sha===sha)
        ensure(entry&&!seen.has(sha),'wrong or duplicate marked original')
        seen.add(sha)
        const legend=fig.locator('.rx-legend-row')
        let rows
        for(let attempt=0;attempt<15;attempt++){
          rows=await legend.evaluateAll(nodes=>nodes.map(r=>[
            r.querySelector('.rx-num')?.innerText,r.querySelector('.rx-legend-title strong')?.innerText]))
          if(JSON.stringify(rows)===JSON.stringify(entry.legend))break
          await tick(400)
        }
        ensure(JSON.stringify(rows)===JSON.stringify(entry.legend),'mismatched legend')
        result.marked.push({id,width,sha,rows})
        await save(result)
      }
    }
    result.checked.push(width)
  }
  result.mobile=true
  result.ok=true
  await save(result)
  return result
}
