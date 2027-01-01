// Synthetic formation-only requests, no live data or service access.
import {createHash,randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import * as core from '/workspace/dist/climbing/record-state.js'
import {emptyRopedClimb,emptyRouteStructure} from '/workspace/dist/climbing/roped-model.js'
import {packet,revise} from './guide-revision.mjs'

const hash=s=>createHash('sha256').update(s).digest('hex')
const digest=v=>hash(core.canonicalValue(v))
const importer=hash(readFileSync(new URL('./guide-revision.mjs',import.meta.url)))
const [sectorId,areaId,regionId,id,sourceId]=Array.from({length:5},()=>randomUUID())
const guide='Fixture',original=hash(guide),assessment=hash('assessment')
const fields={name:'Fixture',parentId:sectorId,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',
  generated:false,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
  sectorId:null,sectorIds:[],parkingId:null,segmentIds:[],line:null,media:[],characteristics:[],establishment:[],
  sources:[{kind:'file',guide,title:guide,sourceId,subjectId:randomUUID(),url:null}],grade:null}
const graph=new Map()
function add(uid,kind,extra){
  const next=core.newSourceRecord(uid,{key:'guide_index:'+uid,revision:1,withdrawn:false,claimIds:[hash(uid)],fields:{...fields,kind,...extra}})
  graph.set(uid,next)
  return next
}
for(const [uid,kind,parentId] of [[regionId,'REGION',null],[areaId,'AREA',regionId],[sectorId,'SECTOR',areaId]])add(uid,kind,{name:kind,parentId})
function witness(n,kind='ROUTE'){
  const child=randomUUID(),name='Fixture '+n
  const climb={schemaVersion:1,sectorId,areaId,regionId,ownership:'SECTOR',rockId:null,routeId:null,omissions:[],drawings:[],
    locationHint:{description:'Fixture',evidenceIds:[hash(child)]},processing:[]}
  const state=add(child,kind,{climb,name,...(kind==='ROUTE'?{route:emptyRouteStructure(),roped:emptyRopedClimb()}:{})})
  state.corrections={stage:fields.stage,description:'Preserve'}
  state.record={...core.resolveRecordState(state),revision:2}
  return {id:child,revision:2,kind,name,label:String(n),page:original.slice(0,16)+'-2',beforeEvidence:hash(child),evidence:hash('reading'+n)}
}
const members=Array.from({length:9},(_,i)=>witness(i+1))
const problem=witness(10,'PROBLEM')
const context={revision:1,area:{id:areaId,revision:1},region:{id:regionId,revision:1}}
const base={name:'Fixture wall',kind:'CLIFF',stage:fields.stage,members}
function request(value=base,ctx=context,uid=id){
  const finding=digest([assessment,value])
  const plan={job:hash('job'),comparison:hash('comparison'),sectorId,context:ctx,subject:'physicalParent',
    actions:[{recordId:uid,revision:0,decision:'enrich',finding}]}
  return packet(Buffer.from(core.canonicalValue({contract:'rockingest.guide-revision.v1',request:randomUUID(),scope:randomUUID(),
    original,operation:'AMEND',importer,sourceId,guide,plan,review:digest(plan),edits:[{field:'physicalParent',value,assessment,finding}]})))
}
const p=request(),before=structuredClone(graph)
const changes=revise(graph,p,core)
assert.deepEqual([...changes.keys()],[id])
assert.deepEqual(graph,before)
const created=changes.get(id)
assert.equal(created.record.revision,1)
assert.equal(created.record.kind,'CLIFF')
assert.equal(created.record.parentId,sectorId)
assert.equal(created.record.sources[0].subjectId,id)
assert.equal(created.record.spatial.precision,'UNKNOWN')
assert.deepEqual(created.record.media,[])
const rock=revise(graph,request({...base,kind:'BOULDER',members:[problem]}),core).get(id)
assert.equal(rock.record.kind,'BOULDER')
const first=members[0],state=graph.get(first.id)
const run=(v=base,g=graph)=>revise(g,request(v),core)
for(const v of [{...base,members:[]},{...base,kind:'BOULDER'},{...base,kind:'SECTOR'},{...base,media:[]},
  {...base,members:[first,first]},{...base,members:[first,{...members[1],label:first.label}]}])assert.throws(()=>run(v))
for(const delta of [{page:'other-1'},{name:'wrong'},{kind:'PROBLEM'},{beforeEvidence:assessment},{revision:1},{label:''},
  {evidence:first.beforeEvidence},{id:areaId}])assert.throws(()=>run({...base,members:[{...first,...delta}]}))
for(const delta of [{reviewHold:{}},{pendingUpdate:{}},{pendingCompletion:{}},{pendingCorrections:{}},{confirmations:[{}]},
  {createdByHuman:true},{routeHistory:{}},{corrections:{printedLabel:null}},{corrections:{climb:{}}},
  {record:{...state.record,stage:'ARCHIVED'}},{record:{...state.record,printedLabel:'other'}},
  {record:{...state.record,parentId:id}},{contributions:[{...state.contributions[0],withdrawn:true}]}])
  assert.throws(()=>run(base,new Map(graph).set(first.id,{...state,...delta})))
for(const key of [sectorId,areaId,regionId])
  assert.throws(()=>run(base,new Map(graph).set(key,{...graph.get(key),pendingCorrections:{}})))
assert.throws(()=>revise(graph,request(base,{...context,revision:2}),core))
assert.throws(()=>revise(graph,{...p,sourceId:areaId},core))
assert.throws(()=>revise(graph,{...p,original:hash('other')},core))
assert.throws(()=>revise(graph,request(base,context,first.id),core))
const after=new Map([...graph,...changes])
assert.throws(()=>revise(after,request({...base,name:'Other'},context,randomUUID()),core),/previously witnessed/)
const archived=new Map(graph).set(id,{...created,record:{...created.record,stage:'ARCHIVED'}})
assert.throws(()=>revise(archived,request({...base,name:'ＦIXTURE WALL'},context,randomUUID()),core),/history/)
// A later move still checks every witness independently.
const moveValue={mode:'move',from:{id:sectorId,revision:1},to:{id,revision:1}}
const finding=digest([assessment,moveValue])
const plan={...p.plan,subject:'hierarchy',actions:[{recordId:first.id,revision:2,decision:'correct',finding}]}
const move=packet(Buffer.from(core.canonicalValue({...p,request:randomUUID(),scope:randomUUID(),plan,review:digest(plan),
  edits:[{field:'hierarchy',value:moveValue,finding,assessment}]})))
assert.equal(revise(after,move,core).get(first.id).record.climb.rockId,id)
assert.throws(()=>revise(new Map(after).set(first.id,{...state,pendingUpdate:{}}),move,core))
const grant={contract:'platform.guide-revision.v1',kind:'SERVICE',actor:randomUUID(),id:randomUUID(),
  destination:'rockdb',request:p.request,scope:p.scope,original,importer,operation:'AMEND',sector:sectorId,actions:1}
export {graph,id,p,grant,created}
console.log('PASS existing-only cliff and boulder, untouched children, archive conflicts, scope, holds and separate move')

// An archived web page and a file sharing a title are distinct originals.
{
  const web=structuredClone(graph),s=web.get(first.id),capture='https://example.test/guide/1'
  const source={...s.record.sources[0],kind:'web',url:capture}
  s.record.sources=s.contributions[0].fields.sources=[source]
  const member={...first,label:null,subjectId:source.subjectId}
  const choice={...base,members:[member],webOrigin:{capture}}
  const wall=run(choice,web).get(id)
  assert.equal(wall.record.sources[0].url,capture)
  assert.equal(wall.record.sources[0].kind,'web')
  assert.equal(wall.record.spatial.precision,'UNKNOWN')
  assert.throws(()=>run(choice,graph))
  assert.throws(()=>run({...choice,members:[{...member,subjectId:randomUUID()}]},web))
  assert.throws(()=>run({...choice,webOrigin:{capture:capture+'/other'}},web))
  assert.throws(()=>run(choice,new Map(web).set(id,wall)))
  assert.throws(()=>run({...choice,name:'Another wall'},new Map(web).set(randomUUID(),wall)))
  console.log('PASS explicit new web cliff, exact subject, unmarked named witness and reuse protection')
}
