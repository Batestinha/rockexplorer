/** Compare a signed owner's exact readback with both member layouts.
 * Original photo coverage is independent of geometry, digital ink and navigation.
 * The caller checks grant authenticity and the provenance of each input.
 */
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'

export function verifyPrinted(manifest, recordBytes, grant, readback, member, printed) {
  assert.equal(manifest.contract,'rockexplorer.chapter-create.v1')
  assert.equal(manifest.recordsSha256,createHash('sha256').update(recordBytes).digest('hex'))
  assert(!member.fail && !printed.fail && member.chapter.errors.length===0)
  const inputs=JSON.parse(recordBytes)
  assert.equal(readback.length,inputs.length)
  const lookup=new Map(readback.map(x=>[x.id,x]))
  assert.equal(lookup.size,inputs.length)
  for(const {id,contribution:{fields}} of inputs){
    const row=lookup.get(id)
    assert(row.same && row.actor==='service:rockingest' && row.grant===grant)
    assert(row.record.id===id && row.record.stage==='DEVELOPMENT_ADVANCED' && row.record.revision===1)
    for(const [key,value] of Object.entries(fields))assert.deepEqual(row.record[key],value)
  }
  const rock=lookup.get(inputs[0].id).record
  const lines=readback.map(x=>x.record).filter(r=>r.kind==='PROBLEM')
  const walks=readback.map(x=>x.record).filter(r=>r.kind==='APPROACH')
  assert.equal(lines.length,manifest.climbs)
  assert.equal(walks.length,manifest.walks.length)
  assert.equal(rock.kind,'BOULDER')
  assert.equal(rock.parentId,manifest.selection.sector)
  const [image]=rock.media
  assert.equal(image.sha256,manifest.asset.sha256)
  assert.equal(image.kind,'PHOTO')
  assert(!image.presentation && image.problemIds.length===lines.length)
  assert.deepEqual(new Set(image.problemIds),new Set(lines.map(x=>x.id)))
  const legend=image.problemIds.map(id=>{
    const r=lookup.get(id).record
    assert(r.kind==='PROBLEM' && r.parentId===rock.id && r.climb.rockId===rock.id && r.climb.sectorId===rock.parentId)
    assert.deepEqual(r.media,[image])
    return [r.printedLabel,r.name,r.grade.value]
  })
  assert.deepEqual(legend,manifest.selection.lines)
  assert.equal(printed.rows.length,4)
  assert.equal(member.visits.length,walks.length*2)
  for(const width of [412,1440]){
    for(const id of [rock.parentId,rock.id]){
      const row=printed.rows.find(x=>x.id===id && x.width===width)
      assert(row?.visible && !row.error && row.sha256===image.sha256,'missing printed image')
      assert.deepEqual(row.size,[manifest.asset.width,manifest.asset.height])
      assert.deepEqual(row.legend,legend)
    }
    for(const walk of walks){
      assert(!walk.line && !walk.segmentIds.length && !walk.sourceAccess.lineOrigin)
      const row=member.visits.find(x=>x.id===walk.id && x.width===width)
      assert(row?.link && row.count===1 && row.actual===walk.id && row.description && row.steps===0)
      assert(row.card.includes('Written directions') && row.text.includes('No mapped path or turn-by-turn directions.'))
      const norm=x=>x.replace(/\s+/gu,' ').trim()
      assert(norm(row.text).includes(norm(walk.description)))
      assert(row.card.includes('about '+walk.sourceAccess.minutes+' min'))
      if(walk.sourceAccess.metres)assert(row.card.includes(walk.sourceAccess.metres+' m'))
    }
  }
  return {rock:rock.id,original:image.sha256,legend,written:walks.map(r=>r.id),navigation:false,complete:false}
}
