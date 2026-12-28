/** Read the stacked sector galleries in a signed-in viewer. Only record observed
 * media and legends. A URL or a visible caption alone never proves source membership. */
import {createHash} from 'node:crypto'
import {inspectPlacement} from './placement.mjs'

export async function inspectChapter(page,base,scopes,save){
  const origin=new URL(base).origin
  const report={views:[],placement:[],errors:[],complete:false}
  const cache=new Map()
  async function galleries(root,selector='figure.rx-gallery'){
    const cards=[]
    for(const fig of await root.locator(selector).all()){
      await fig.scrollIntoViewIfNeeded({timeout:2600})
      const media=[]
      for(const img of await fig.locator('img').all()){
        const picture=await img.evaluate(async i=>{
          await Promise.race([i.decode().catch(()=>{}),new Promise(r=>setTimeout(r,3000))])
          return {url:i.currentSrc||i.src,width:i.naturalWidth,height:i.naturalHeight}
        })
        const url=new URL(picture.url)
        if(url.origin!==origin||url.protocol!=='https:'||!picture.width||!picture.height){
          media.push({unconfirmed:true});continue
        }
        if(!cache.has(url.href)){
          const response=await page.request.get(url.href,{maxRedirects:0,timeout:12000})
          try{
            if(!response.ok())throw Error('Missing media response')
            const hash=createHash('sha256').update(await response.body()).digest('hex')
            cache.set(url.href,hash)
          }finally{await response.dispose()}
        }
        media.push({sha:cache.get(url.href),width:picture.width,height:picture.height})
      }
      const legend=await fig.locator('.rx-legend-row').evaluateAll(rows=>rows.map(r=>[
        r.querySelector('.rx-num')?.innerText,r.querySelector('.rx-legend-title strong')?.innerText]))
      cards.push({caption:await fig.locator('.rx-caption').first().innerText({timeout:1500}),media,legend,
        links:await fig.locator('.rx-map-key button').count()})
    }
    return cards
  }
  for(const scope of scopes){
    for(const width of [1440,412]){
      if(new URL(page.url()).origin!==origin)throw Error('Wrong origin')
      await page.setViewportSize({width,height:900})
      await page.evaluate(id=>{
        history.pushState({},'','/?view=list&selected='+encodeURIComponent(id))
        dispatchEvent(new PopStateEvent('popstate'))
      },scope.sectorId)
      const d=page.locator('.rx-detail:visible').first()
      await d.locator('h2').filter({hasText:scope.name}).waitFor()
      await d.locator('.rx-guide').waitFor()
      const v={width,id:scope.sectorId,rocks:[]}
      report.views.push(v)
      const access=await d.locator('.rx-there').first().innerText()
      v.written=access.includes('Written directions')
      v.empty=access.includes('No parking or approach recorded yet')
      v.steps=await d.locator('.rx-steps').count()
      v.maps=await galleries(d,'.rx-guide > figure.rx-gallery')
      for(const rock of await d.locator('.rx-rock').all()){
        const id=await rock.getAttribute('data-rock')
        const observed={id}
        v.rocks.push(observed)
        try{
          await rock.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}))
          // Intersection only mounts the detail request. Wait for its response.
          await rock.locator('figure.rx-gallery, .rx-group, .rx-missing, button:text-is("Retry boulder")')
            .first().waitFor({state:'attached',timeout:4200})
          await rock.locator('[role=status]').first().waitFor({state:'detached',timeout:3500})
          if(await rock.getAttribute('data-near')!=='true'||await rock.getAttribute('data-rock')!==id)
            throw Error('Rock out of view')
          observed.images=await galleries(rock)
          observed.other=await rock.locator(':scope > section .rx-legend-row').count()
          if(!observed.images.length||await rock.locator('.rx-missing').count())observed.failed='Media unavailable'
        }catch(e){observed.failed=e.name}
      }
      if(new URL(page.url()).searchParams.get('selected')!==scope.sectorId)throw Error('Selection changed')
      await save(report)
    }
    try{report.placement.push(await inspectPlacement(page,base,scope))}
    catch(e){report.errors.push({id:scope.sectorId,step:'map',message:e.message.slice(0,100)})}
    await save(report)
  }
  return report
}
