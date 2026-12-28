// A guide photograph and each line's detail load independently. A decoded
// image or a mounted gallery alone does not mean that the legend is ready.
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'

export async function inspectPrinted(page, origin, scope, save) {
  const report = []
  const {rock, sector, title, legend, sha256, size} = scope
  assert(legend.length > 0 && new Set(legend.map(x=>x[0])).size === legend.length)
  assert.match(rock,/^[0-9a-f-]{36}$/)
  assert.match(sector,/^[0-9a-f-]{36}$/)
  for(const width of [412,1440]) {
    await page.setViewportSize({width,height:900})
    for(const id of [sector,rock]) {
      const row = {width,id,rock,slot:scope.slot}
      report.push(row)
      try {
        assert.equal(new URL(page.url()).origin, origin)
        await page.evaluate(id=>{
          history.pushState({},'', '/?view=list&selected='+encodeURIComponent(id))
          dispatchEvent(new PopStateEvent('popstate'))
        },id)
        const detail = page.locator('.rx-detail:visible').first()
        await detail.locator('h2').filter({hasText:id===sector?scope.sectorName:title}).waitFor()
        const holder = id===rock ? detail : detail.locator('[data-rock="'+rock+'"]')
        await holder.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
        const figure = holder.locator('figure.rx-gallery').nth(scope.slot)
        const img = figure.locator('img').first()
        // Galleries outside the viewport unmount as adjacent photos decode.
        // Re-centre the rock while the requested slot is loading.
        for(let i=0;i<32 && !await img.isVisible();i++){
          if(i%3===0)await holder.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
          await page.waitForTimeout(300)
        }
        await img.waitFor({timeout:4000})
        const picture = await img.evaluate(async el=>{
          await el.decode()
          return {url:el.currentSrc||el.src,size:[el.naturalWidth,el.naturalHeight]}
        })
        assert.equal(new URL(picture.url).origin,origin)
        const res = await page.request.get(picture.url,{maxRedirects:0,timeout:12000})
        try {
          assert(res.ok())
          row.sha256 = createHash('sha256').update(await res.body()).digest('hex')
        } finally {await res.dispose()}
        assert.equal(row.sha256,sha256)
        row.size=picture.size
        assert.deepEqual(row.size,size)
        const rows=figure.locator('.rx-legend-row')
        // Earlier photos can finish loading and displace the target enough to
        // unmount it. Keep the requested card in the scroll window until stable.
        const last=rows.nth(legend.length-1)
        let stable=0
        for(let attempt=0;attempt<36 && stable<3;attempt++){
          const mounted=await holder.evaluate(el=>{
            const pane=el.closest('.rx-scroll')?.getBoundingClientRect()
            const box=el.getBoundingClientRect()
            if(pane && (box.bottom<=pane.top || box.top>=pane.bottom)){
              el.scrollIntoView({block:'center',behavior:'instant'})
              return false
            }
            return el.dataset.near!=='false'
          })
          if(!mounted)row.displacements=(row.displacements??0)+1
          stable=mounted && await last.isVisible()?stable+1:0
          await page.waitForTimeout(500)
        }
        assert.equal(stable,3,'Printed legend did not settle')
        assert.deepEqual(await img.evaluate(el=>[el.currentSrc||el.src,el.naturalWidth,el.naturalHeight]),
          [picture.url,...size])
        await figure.scrollIntoViewIfNeeded()
        row.legend=await rows.evaluateAll(items=>items.map(el=>[
          el.querySelector('.rx-num')?.innerText,
          el.querySelector('.rx-legend-title strong')?.innerText,
          el.querySelector('.rx-grade')?.innerText
        ]))
        assert.deepEqual(row.legend,legend)
        assert.equal(new URL(page.url()).searchParams.get('selected'),id)
        await figure.screenshot({path:'/out/printed-'+width+'-'+id+'-'+rock+'-'+scope.slot+'.png',timeout:7000})
        row.visible=true
      }catch(error){row.error=error.name+' '+error.message.slice(0,120)}
      await save(report)
    }
  }
  return report
}
