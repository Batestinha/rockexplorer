// Synthetic, direct index listing. No physical placement or digitizer.
import {createHash,randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import * as core from '/workspace/dist/climbing/record-state.js'
import {mediaForRecord} from '/workspace/dist/climbing/published-media.js'
import {graph as fixture,p as base,grant as seed} from './guide-parent-check.mjs'
import {packet,revise} from './guide-revision.mjs'
import {original as traceInput} from './tracing/trace-store.mjs'

const digest=v=>createHash('sha256').update(core.canonicalValue(v)).digest('hex')
const graph=new Map([...fixture].map(([key,s])=>[key,core.newSourceRecord(key,s.contributions[0])]))
const {id}=Array.from(graph.values()).find(s=>s.record.kind==='ROUTE').record
const initial=graph.get(id)
const {context,sectorId,comparison,job}=base.plan
const listing={manifest:digest('manifest'),beforeEvidence:initial.contributions[0].claimIds[0],page:base.original.slice(0,16)+'-2'}
function panel(page){
  const hash=digest(page)
  const assetId=[hash.slice(0,8),hash.slice(8,12),'5'+hash.slice(13,16),'a'+hash.slice(17,20),hash.slice(20,32)].join('-')
  return {page,hash,assetId,byteSize:90,crop:digest(['png',page]),receipt:digest(['receipt',page]),caption:'Fixture'}
}
const selection={context,subjectId:initial.record.sources[0].subjectId,listing,panels:[panel(3),panel(4)]}
function request(value=selection,revision=1){
  const assessment=digest('reading'),finding=digest([assessment,value])
  const plan={subject:'climbPlate',sectorId,comparison,job,actions:[{recordId:id,revision,decision:'enrich',finding}]}
  return packet(Buffer.from(core.canonicalValue({...base,plan,request:randomUUID(),review:digest(plan),
    edits:[{field:'climbPlate',value,assessment,finding}]})))
}
const row={id,claim:initial.contributions[0],revision:1,changes:[{state:initial,revision:1}],
  ancestry:{sector:{id:sectorId,revision:1},area:context.area,region:context.region}}
const history=new Map([['formation',{rows:[row],packets:{}}]])
const p=request(),grant={...seed,request:p.request}
const before=structuredClone(graph)
const created=revise(graph,p,core,history).get(id)
assert.deepEqual(graph,before)
assert.deepEqual(created.record.climb,initial.record.climb)
assert.deepEqual(created.record.media.map(m=>m.sha256),selection.panels.map(m=>m.hash))
for(const media of created.record.media){
  assert.deepEqual(media.problemIds,[id])
  assert(!traceInput(media))
}
const records=new Map([...graph].map(([key,s])=>[key,s.record])).set(id,created.record)
for(const r of records.values())assert.deepEqual(mediaForRecord(r,records),r.id===id?created.record.media:[])
// A child with a separately published drawing must never inherit the
// parent's marked plate, even if a background digest happens to match.
const plate=created.record.media[0],pitchId=randomUUID()
const pitch={...created.record,id:pitchId,kind:'PITCH',parentId:id,climb:{...created.record.climb,routeId:id},media:[]}
const drawing={id:'render',kind:'TOPO',publication:{expectedClimbIds:[pitchId],photoSha256:plate.sha256}}
const related=new Map(records).set(pitchId,pitch).set(id,{...created.record,media:[plate,drawing]})
assert.deepEqual(mediaForRecord(pitch,related),[])
assert.throws(()=>revise(graph,p,core),/Incomplete formation/)
for(const delta of [{subjectId:id},{listing:{...listing,beforeEvidence:digest('changed')}},
  {context:{...context,revision:2}},{panels:[]},{panels:[panel(2),panel(2)]},{rockId:randomUUID()},
  ...[{hash:digest('substituted')},{receipt:null},{page:0},{drawing:[]},{problemIds:[id]}].map(d=>({panels:[{...panel(2),...d}]}))]){
  assert.throws(()=>revise(graph,request({...selection,...delta}),core,history))
}
for(const delta of [{reviewHold:{}},{pendingUpdate:{}},{pendingCorrections:{}},{pendingCompletion:{}},
  {confirmations:[{field:'media'}]},{createdByHuman:true},{suppressedMediaIds:['hidden']}])
  assert.throws(()=>revise(new Map(graph).set(id,{...initial,...delta}),p,core,history))
const audit=structuredClone(history),entry=audit.get('formation'),prior=entry.rows[0]
const decision=randomUUID()
entry.packets[p.request]={packet:p,id:p.request,digest:digest(p),grant:{...grant,id:decision,manifest:digest(p)}}
prior.revision=2
prior.changes.push({revision:2,actor:'service:rockingest',operation:'EDIT',decision,mutation:p.request,state:created})
const more=request({...selection,panels:[panel(5)]},2)
const current=new Map(graph).set(id,created)
assert.equal(revise(current,more,core,audit).get(id).record.media.length,3)
entry.packets[p.request].grant.manifest=digest('changed')
assert.throws(()=>revise(current,more,core,audit),/Unbound/)
console.log('PASS direct listing, explicit ink, independent sheets, history replay, holds, no trace or inheritance')
export {graph,id,p,grant,created}
