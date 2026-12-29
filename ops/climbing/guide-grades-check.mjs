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
const fields={kind:'BOULDER',name:'Fixture',parentId:sectorId,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',
  generated:false,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
  sectorId:null,sectorIds:[],parkingId:null,segmentIds:[],line:null,media:[],characteristics:[],establishment:[],
  sources:[{kind:'file',guide,title:guide,sourceId,subjectId:id,url:null}],grade:null}
const graph=new Map()
for(const [uid,kind,parentId] of [[regionId,'REGION',null],[areaId,'AREA',regionId],[sectorId,'SECTOR',areaId],[rockId,'BOULDER',sectorId]]){
  graph.set(uid,core.newSourceRecord(uid,{key:'guide_index:'+uid,revision:1,withdrawn:false,claimIds:[evidence],fields:{...fields,kind,name:kind,parentId}}))
}
const climb={schemaVersion:1,sectorId,areaId,regionId,ownership:'ROCK',rockId,routeId:null,omissions:[],drawings:[],
  locationHint:{description:'Fixture',evidenceIds:[evidence]},processing:[]}
const claim={key:'rocksuite:'+sourceId+':'+id,revision:1,withdrawn:false,claimIds:[evidence],
  fields:{...fields,kind:'PROBLEM',climb,parentId:rockId,grade:{system:'Font',value:'6A'}}}
const state=core.newSourceRecord(id,claim)
state.contributions.unshift({...claim,key:'climbing_ingest:'+sourceId+':'+id,withdrawn:true})
state.corrections={description:'Retained',presentation:{mediaOrder:[],numberingRevision:1,numberingPending:false,
  stableCode:'old',photoId:null,documentId:null}}
state.ratingAuthority={gradeEverEstablished:true,qualityEverEstablished:false,grade:{lower:'7A',upper:'7A',voters:9},quality:null}
state.record={...core.resolveRecordState(state),revision:1}
graph.set(id,state)
const entry={id,revision:1,evidenceIds:[evidence],fields:claim.fields}
const payload={climbId:id,revision:1,revisionId:randomUUID(),schemaVersion:2,contract:'rocksuite.source-contribution.v2',
  operation:'UPSERT',sourceId,idempotencyKey:mutation,sourceSha256:original,sourceDocumentId:doc,
  sources:[{sha256:original,sourceDocumentId:doc}],assembly:{id:decision,dependencySha256:hash('deps')},records:[entry]}
const proof={contract:'rocksuite.climb-seal.v1',assemblyId:decision,idempotencyKey:mutation,
  payloadSha256:digest(payload),evidenceSha256:hash(evidence),dependencySha256:payload.assembly.dependencySha256}
const row={id,entry,source:sourceId,delivery:digest(payload),digest:original,head:1,document:doc}
const legacy=gradeBinding(graph,id,1,sourceId,original,row)
const reading={id:'fixture',kind:'TABLE',sourceId,evidenceIds:[assessment],text:'raw?'}
const base={legacy,gradeReadings:[reading]}
function request(value,revision=1){
  const finding=digest([assessment,value])
  const plan={job:hash('job'),comparison:hash('comparison'),sectorId,subject:'climbing',actions:[{recordId:id,revision,decision:'correct',finding}]}
  return packet(Buffer.from(core.canonicalValue({contract:'rockingest.guide-revision.v1',request:randomUUID(),scope:randomUUID(),
    original,operation:'AMEND',importer,sourceId,guide,plan,review:digest(plan),edits:[{field:'boulderGrades',value,assessment,finding}]})))
}
const change=(v=base,origin=row,g=graph)=>revise(g,request(v),core,new Map([[id,origin]])).get(id)
const keep=change()
assert.deepEqual(keep.record.information.gradeReadings,[reading])
assert.deepEqual(keep.record.ratings,state.record.ratings)
const clear=change({...base,grade:null})
assert.equal(clear.record.ratings.grade.baseline,null)
assert.equal(clear.record.grade.value,'7A')
assert.deepEqual(clear.corrections,state.corrections)
assert.deepEqual(clear.ratingAuthority,state.ratingAuthority)
assert.deepEqual(clear.contributions[0],state.contributions[0])
assert.deepEqual(clear.contributions[1].claimIds,[evidence,row.delivery,assessment])
assert.deepEqual(change({...base,grade:{system:'Hueco',value:'V3'}}).record.ratings.grade.baseline,{system:'Font',value:'6A'})
const updated=new Map(graph).set(id,keep)
assert.throws(()=>gradeBinding(updated,id,2,sourceId,original,{...row,head:2}))
assert.equal(gradeBinding(updated,id,2,sourceId,original,{...row,head:2,amended:true}).claimRevision,2)
for(const error of [{document:randomUUID()},{digest:hash('other')},{delivery:assessment},{head:2},{source:areaId},
  {entry:{...entry,evidenceIds:[randomUUID()]}},{entry:{...entry,fields:{...entry.fields,grade:null}}}])
  assert.throws(()=>change(base,{...row,...error}))
for(const error of [{reviewHold:{}},{pendingUpdate:{}},{pendingCorrections:{}},{pendingCompletion:{}},{createdByHuman:true},
  {confirmations:[{}]},{corrections:{grade:null}},{corrections:{information:{}}},{corrections:{sources:[]}},
  {contributions:[claim,{...claim,key:'unexpected'}]},{contributions:[{...claim,withdrawn:true}]},
  {contributions:[{...claim,unverified:[{}]}]},{record:{...state.record,revision:2}}])
  assert.throws(()=>change(base,row,new Map(graph).set(id,{...state,...error})))
for(const key of [rockId,sectorId,areaId,regionId]){
  const parent=graph.get(key)
  for(const delta of [{reviewHold:{}},{record:{...parent.record,revision:2}}])
    assert.throws(()=>change(base,row,new Map(graph).set(key,{...parent,...delta})))
}
for(const v of [{gradeReadings:[reading]},{...base,legacy:null},{...base,gradeReadings:[]},{...base,printedLabel:'x'},
  {...base,legacy:{...legacy,subjectId:areaId}},{...base,gradeReadings:[{...reading,evidenceIds:[original]}]}])
  assert.throws(()=>change(v))
const p=request({...base,grade:null})
const grant={contract:'platform.guide-revision.v1',kind:'SERVICE',actor:randomUUID(),id:randomUUID(),
  destination:'rockdb',request:p.request,scope:p.scope,original,importer,operation:'AMEND',sector:sectorId,actions:1}
export {graph,row,p,grant,proof,payload,mutation,decision,clear}
console.log('PASS legacy delivery, signed ancestry, grade tri-state, votes, source history, holds and protected corrections')
