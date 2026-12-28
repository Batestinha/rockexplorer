import assert from 'node:assert/strict'
import {inspectPrinted} from './check-printed.mjs'
import {inspectPlacement,assess} from './placement.mjs'

export function batchScope(manifest, images, owners) {
  assert.equal(manifest.contract,'rockexplorer.chapter-batch.v1')
  const ids=new Map(owners.map(r=>[r.id,r]))
  const sectors=new Map()
  const photos=[]
  for(const g of manifest.groups){
    const s=ids.get(g.sector),r=ids.get(g.id)
    assert(s.kind==='SECTOR' && s.point && r.kind==='BOULDER' && r.parent===s.id && r.name===g.name)
    if(!sectors.has(s.id))sectors.set(s.id,{sectorId:s.id,name:s.name,centre:s.point,rocks:[]})
    sectors.get(s.id).rocks.push({id:g.id,point:r.point})
    assert.deepEqual(r.media,g.photos)
    for(const [slot,p] of g.photos.entries()){
      const match=Object.values(images).filter(a=>a.sha256===p.sha256)
      assert.equal(match.length,1)
      const legend=p.problemIds.map(id=>{
        const l=g.lines.find(x=>x.id===id)
        const owner=ids.get(id)
        assert(owner.parent===r.id && owner.rock===r.id && owner.sector===s.id)
        assert.deepEqual(owner.media,[p])
        assert.deepEqual([owner.label,owner.name,owner.grade],[l.printed,l.name,l.grade])
        return [l.printed,l.name||'Unnamed climb · '+l.printed,l.grade]
      })
      photos.push({sector:s.id,sectorName:s.name,title:g.name,rock:g.id,slot,legend,
        sha256:p.sha256,size:[match[0].width,match[0].height]})
    }
  }
  return {photos,sectors:[...sectors.values()]}
}

export async function inspectBatch(page,origin,scope,save){
  const report={photos:[],maps:[]}
  for(const photo of scope.photos){
    const index=report.photos.length
    await inspectPrinted(page,origin,photo,async rows=>{
      report.photos[index]={rock:photo.rock,slot:photo.slot,rows}
      await save(report)
    })
  }
  for(const sector of scope.sectors){
    const index=report.maps.length
    try{
      await inspectPlacement(page,origin,sector,async result=>{
        report.maps[index]=result
        await save(report)
      })
    }catch(error){
      report.maps[index]={sectorId:sector.sectorId,error:error.name+' '+error.message.slice(0,120)}
      await save(report)
    }
  }
  return report
}

function unique(items,key) {
  const found=items.filter(key)
  assert.equal(found.length,1,'Missing or ambiguous observation')
  return found[0]
}

// Caller authenticates cohort receipts and checks the owner signature and sealed packet hashes.
// Use full replacement observations for retried photos, never splice individual assertions.
export function verifyBatch({manifest,images,owners,before,readback,published,repeat,offline,
                             observations,plan,reconciliation,visits}){
  assert(published.live && !repeat.liveWrites && repeat.replayed && repeat.liveWrites===0)
  assert.equal(repeat.batch,published.batch)
  assert.deepEqual(repeat.targets,published.targets)
  const scope=batchScope(manifest,images,owners)
  assert.equal(manifest.stage,'DEVELOPMENT_ADVANCED')
  assert.equal(published.authority.create.manifest,published.batch)
  assert.equal(published.authority.create.recordsHash,manifest.recordsSha256)
  assert.equal(owners.length,before.length+offline.created)
  assert.deepEqual(offline.records.map(r=>r.id).sort(),published.targets)
  const unchanged=before.filter(r=>!published.targets.includes(r.id))
  assert.equal(unchanged.length,before.length-offline.amended)
  for(const r of unchanged)assert.deepEqual(unique(owners,x=>x.id===r.id),r)
  for(const r of offline.records){
    const row=unique(readback,x=>x.record.id===r.id)
    assert(row.same && row.actor==='service:rockingest' && r.stage===manifest.stage)
    assert.deepEqual(row.record,r)
    const previous=before.find(x=>x.id===r.id)
    const grant=published.authority[previous?previous.sector:'create']
    assert.equal(grant.operation,previous?'AMEND':'CREATE')
    if(previous)assert.equal(grant.manifest,manifest.amendments[previous.sector])
    assert.equal(row.grant,grant.id)
    assert.equal(row.mutation,grant.request)
    assert.equal(row.record.revision,(previous?.revision??0)+1)
  }
  for(const p of scope.photos){
    const last=observations.findLast(x=>x.batch.photos.some(f=>f.rock===p.rock&&f.slot===p.slot))
    assert(last && !last.fail)
    const photo=unique(last.batch.photos,f=>f.rock===p.rock&&f.slot===p.slot)
    assert.equal(photo.rows.length,4)
    for(const width of [412,1440])for(const id of [p.sector,p.rock]){
      const row=unique(photo.rows,x=>x.width===width&&x.id===id)
      assert(row.visible && !row.error && row.sha256===p.sha256 && row.rock===p.rock && row.slot===p.slot)
      assert.deepEqual(row.legend,p.legend)
      assert.deepEqual(row.size,p.size)
    }
  }
  const maps=[]
  for(const sector of scope.sectors){
    const last=observations.findLast(x=>x.batch.maps.some(m=>m.sectorId===sector.sectorId))
    assert(last && !last.fail)
    const map=unique(last.batch.maps,m=>m.sectorId===sector.sectorId)
    assert(!map.error)
    for(const width of [412,1440]){
      const check=unique(map.checks,c=>c.width===width)
      const seen=assess(sector,check.views)
      assert((seen.sectorSeen || seen.outlineSeen) && !seen.unexpected.length && !seen.missing.length)
      assert(!check.views.some(v=>v.rendered.some(id=>seen.unplaced.includes(id))))
      maps.push({sector:map.sectorId,width,marker:seen.sectorSeen,outline:seen.outlineSeen,
        opening:seen.openingVisible || seen.openingOutline,unplaced:seen.unplaced})
    }
  }
  const written=[]
  assert.equal(reconciliation.approaches.length,plan.approaches.length)
  for(const w of reconciliation.approaches){
    const p=unique(plan.approaches,x=>x.parkingId===w.parking&&x.sectorId===w.sector)
    const {record:r,same}=unique(readback,x=>x.record.id===w.id)
    assert(same && w.written==='retain' && w.currentNetwork && !w.navigation)
    assert(r.kind==='APPROACH' && r.sectorId===w.sector && r.parkingId===w.parking)
    assert(!r.line && !r.segmentIds.length && r.approachPreference.basis==='NOT_CANDIDATE')
    assert.deepEqual(r.sourceAccess,{metres:p.metres,minutes:p.minutes,lineOrigin:null})
    assert.equal(r.description,p.description+'\n\n'+p.gaps)
    for(const width of [412,1440]){
      const v=unique(visits,x=>x.width===width&&x.id===w.id)
      assert(v.link && v.count===1 && v.actual===w.id && v.description && v.steps===0 && !v.problem && !v.error)
      const normal=s=>s.replace(/\s+/gu,' ').trim()
      assert(normal(v.text).includes(normal(r.description)))
    }
    written.push(w.id)
  }
  return {unchanged:unchanged.length,photos:scope.photos.length,views:scope.photos.length*4,
    problems:scope.photos.reduce((n,p)=>n+p.legend.length,0),maps,written,navigation:false,complete:false}
}
