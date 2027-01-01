// Synthetic owner-only fixture. No catalogue or published editorial data.
import {createHash,randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import * as core from '/workspace/dist/climbing/record-state.js'
import {packet,revise,gradeBinding} from './guide-revision.mjs'

const hash=s=>createHash('sha256').update(s).digest('hex')
const digest=v=>hash(core.canonicalValue(v))
const importer=hash(readFileSync(new URL('./guide-revision.mjs',import.meta.url)))
const [sectorId,areaId,regionId,rockId,sourceId,id,decision,mutation,doc]=Array.from({length:9},()=>randomUUID())
const guide='Fixture',original=hash(guide),assessment=hash('assessment'),evidence=randomUUID()
const fields={kind:'CLIFF',name:'Fixture',parentId:sectorId,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',
  generated:false,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
  sectorId:null,sectorIds:[],parkingId:null,segmentIds:[],line:null,media:[],characteristics:[],establishment:[],
  sources:[{kind:'file',guide,title:guide,sourceId,subjectId:id,url:null}],grade:null}
const graph=new Map()
for(const [uid,kind,parentId] of [[regionId,'REGION',null],[areaId,'AREA',regionId],[sectorId,'SECTOR',areaId],[rockId,'CLIFF',sectorId]]){
  graph.set(uid,core.newSourceRecord(uid,{key:'guide_index:'+uid,revision:1,withdrawn:false,claimIds:[evidence],fields:{...fields,kind,name:kind,parentId}}))
}
const climb={schemaVersion:1,sectorId,areaId,regionId,ownership:'ROCK',rockId,routeId:null,omissions:[],drawings:[],
  locationHint:{description:'Fixture',evidenceIds:[evidence]},processing:[]}
const claim={key:'rocksuite:'+sourceId+':'+id,revision:1,withdrawn:false,claimIds:[evidence],
  fields:{...fields,kind:'ROUTE',sources:[{kind:'web',sourceId,subjectId:randomUUID(),title:guide,guide:null,url:'https://example.test/'}],climb,parentId:rockId,grade:{system:'UNSPECIFIED',value:'6a'}}}
const state=core.newSourceRecord(id,claim)
state.contributions.unshift({...claim,key:'climbing_ingest:'+sourceId+':'+id,withdrawn:true})
state.corrections={description:'Retained',presentation:{mediaOrder:[],numberingRevision:1,numberingPending:false,
  stableCode:'old',photoId:null,documentId:null}}
state.record={...core.resolveRecordState(state),revision:1}
graph.set(id,state)
const entry={id,revision:1,evidenceIds:[evidence],fields:claim.fields}
const payload={climbId:id,revision:1,revisionId:randomUUID(),schemaVersion:2,contract:'rocksuite.source-contribution.v2',
  operation:'UPSERT',sourceId,idempotencyKey:mutation,sourceSha256:hash("primary"),sourceDocumentId:doc,
  sources:[{sha256:hash("primary"),sourceDocumentId:doc},{sha256:hash("second"),sourceDocumentId:randomUUID()}],assembly:{id:decision,dependencySha256:hash('deps')},records:[entry]}
const proof={contract:'rocksuite.climb-seal.v1',assemblyId:decision,idempotencyKey:mutation,
  payloadSha256:digest(payload),evidenceSha256:hash(evidence),dependencySha256:payload.assembly.dependencySha256}
const capture='https://www.example.test/archived'
const row={id,entry,source:sourceId,delivery:digest(payload),digest:payload.sourceSha256,head:1,document:doc,
  capture,documents:payload.sources,labels:['A']}
const legacy=gradeBinding(graph,id,1,sourceId,original,row)
const reading={id:'fixture',kind:'TABLE',sourceId,evidenceIds:[assessment],text:'raw?'}
const highlight={...reading,id:'alternate',kind:'HIGHLIGHT',text:'another reading'}
const witness={key:'printedLabel',path:['tables',0,'pages',0,0,0],sha256:hash('B')}
const base={legacy,printedLabel:'B',gradeReadings:[reading,highlight],witnesses:[witness,
  {...witness,key:'reading:fixture',path:['tables',0,'pages',0,0,1],sha256:hash(reading.text)},
  {key:'reading:alternate',path:['prose',0],sha256:hash(highlight.text)}]}
function request(value,revision=1){
  const finding=digest([assessment,value])
  const plan={job:hash('job'),comparison:hash('comparison'),sectorId,subject:'climbing',actions:[{recordId:id,revision,decision:'correct',finding}]}
  return packet(Buffer.from(core.canonicalValue({contract:'rockingest.guide-revision.v1',request:randomUUID(),scope:randomUUID(),
    original,operation:'AMEND',importer,sourceId,guide,plan,review:digest(plan),edits:[{field:'ropedFacts',value,assessment,finding}]})))
}
const change=(v=base,origin=row,g=graph)=>revise(g,request(v),core,new Map([[id,origin]])).get(id)
const keep=change()
assert.deepEqual(keep.record.information.gradeReadings,[reading,highlight])
assert.equal(keep.record.printedLabel,'B')
assert.deepEqual(keep.record.ratings,state.record.ratings)
assert.deepEqual(keep.corrections,state.corrections)
assert.deepEqual(keep.contributions[0],state.contributions[0])
assert.deepEqual(change({legacy,printedLabel:'B',witnesses:[witness]}).record.ratings,state.record.ratings)
assert.equal(change({...base,grade:null}).record.grade,null)
const value={...base,grade:{system:'French',value:'6a'}}
const clear=change(value)
assert.equal(clear.record.ratings.grade.baseline.value,'6a')
for(const delta of [{printedLabel:'a'},{sequence:{}},{roped:{}},{witnesses:[witness]},
 {legacy:{...legacy,capture:'https://elsewhere.test/'}},{legacy:{...legacy,original:hash('other')}},
 {gradeReadings:[{...reading,evidenceIds:[original]},highlight]}])
  assert.throws(()=>change({...base,...delta}))
for(const delta of [{reviewHold:{}},{pendingUpdate:{}},{pendingCorrections:{}},{corrections:{printedLabel:null}},
  {corrections:{grade:null}},{corrections:{information:{}}},{record:{...state.record,printedLabel:'A'}}])
  assert.throws(()=>change(base,row,new Map(graph).set(id,{...state,...delta})))
for(const delta of [{head:2},{documents:payload.sources.slice(0,1)},{entry:{...entry,evidenceIds:[randomUUID()]}}])
  assert.throws(()=>change(base,{...row,...delta}))
const updated=new Map(graph).set(id,keep)
const second=gradeBinding(updated,id,2,sourceId,original,{...row,head:2,amended:true})
assert.equal(second.claimRevision,2)
assert.throws(()=>revise(updated,request({...value,legacy:second},2),core,new Map([[id,{...row,head:2,amended:true}]])))
const p=request(value)
const grant={contract:'platform.guide-revision.v1',kind:'SERVICE',actor:randomUUID(),id:randomUUID(),
  destination:'rockdb',request:p.request,scope:p.scope,original,importer,operation:'AMEND',sector:sectorId,actions:1}
export {graph,row,p,grant,proof,payload,mutation,decision,clear}
console.log('PASS web grade roles, separate document and capture, mark collisions, retained provider order and holds')

// A legacy grade witness can authorize a reading at the publisher root.
// A variant additionally needs an exact page on each of the two identities.
{
  const face=structuredClone(graph),alt=face.get(id),main=randomUUID()
  const ref={...claim.fields.sources[0],url:capture}
  const delivery={...row,entry:structuredClone(entry)}
  alt.contributions.at(-1).fields.sources=[ref]
  alt.record.sources=[ref]
  delivery.entry.fields.sources=[ref]
  face.set(main,core.newSourceRecord(main,{key:'guide_index:'+main,revision:1,withdrawn:false,claimIds:[hash(main)],
    fields:{...claim.fields,printedLabel:'A',name:'Base',sources:[{...ref,guide,subjectId:main}]}}))
  const variant={base:{id:main,revision:1,subjectId:main},parent:{id:rockId,revision:1},subjectId:ref.subjectId,
    sourceId,original,capture,faceEvidence:hash('entry'),status:'PROJECT'}
  const v={...base,variant,grade:null,previousBase:null,
    witnesses:[{key:'variant',path:['prose',1],sha256:hash('connection')},...base.witnesses]}
  assert.throws(()=>change(v,row,new Map(graph).set(main,face.get(main))))
  assert.throws(()=>change({...v,witnesses:base.witnesses},delivery,face))
  const linked=change(v,delivery,face)
  assert.equal(linked.record.route.variantOfId,main)
  assert.equal(linked.record.printedLabel,'B')
  assert.equal(linked.record.grade,null)
  const updated=new Map(face).set(id,linked)
  assert.equal(gradeBinding(updated,id,2,sourceId,original,{...delivery,head:2,amended:true}).claimRevision,2)
  assert.throws(()=>gradeBinding(updated,id,2,sourceId,original,{...delivery,head:2,amended:false}))
  console.log('PASS sealed legacy variant, exact archive, extra witness, signed amendment lineage')
}
