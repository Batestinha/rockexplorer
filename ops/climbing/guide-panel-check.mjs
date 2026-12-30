// Synthetic owner-only fixture. No catalogue or published editorial data.
import {createHash,randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import * as core from '/workspace/dist/climbing/record-state.js'
import {packet,revise} from './guide-revision.mjs'

const hash=s=>createHash('sha256').update(s).digest('hex')
const digest=v=>hash(core.canonicalValue(v))
const importer=hash(readFileSync(new URL('./guide-revision.mjs',import.meta.url)))
const [sectorId,areaId,regionId,rockId,sourceId,id,sibling]=Array.from({length:7},()=>randomUUID())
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
const sha256=hash('image')
const photo={id:'guide-photo:'+sha256,assetId:randomUUID(),byteSize:4000,sha256,kind:'PHOTO',
  status:'READY',provider:'CATALOG',revision:1,mimeType:'image/jpeg',problemIds:[sibling],attribution:'Fixture'}
const holder=graph.get(rockId)
holder.derivations={grouping:{membership:'AUTOMATIC',nameComponents:[]}}
holder.corrections={media:[photo]}
holder.record=core.resolveRecordState(holder)
assert.deepEqual(holder.record.grouping,holder.derivations.grouping)
assert.equal(core.resolveRecordState(holder).grouping,undefined)
for(const [uid,printedLabel] of [[sibling,'A'],[id,'B']]){
  const state=core.newSourceRecord(uid,{key:'guide_index:'+uid,revision:1,withdrawn:false,claimIds:[evidence],
    fields:{...fields,kind:'PROBLEM',climb,name:printedLabel,printedLabel,parentId:rockId}})
  if(uid===id){
    state.contributions.push({...state.contributions[0],key:'previous:'+uid,withdrawn:true})
    state.corrections={description:'Retained',presentation:{mediaOrder:[],numberingRevision:0,
      numberingPending:false,stableCode:null,photoId:null,documentId:null}}
  }else state.corrections={media:[photo]}
  state.record=core.resolveRecordState(state)
  graph.set(uid,state)
}
const members=[{id:sibling,revision:2,number:'A'},{id,revision:2,number:'B'}]
const panels=[{hash:sha256,members,witness:{id:sibling,revision:2}}]
const edits=[{field:'formation',value:{sectorRevision:1,panels,estimate:null,remove:[]}},
  {field:'markedPanel',value:{parent:rockId,hashes:[sha256]}}].map(e=>({...e,assessment,finding:digest([assessment,e.value])}))
const plan={job:hash('job'),comparison:hash('comparison'),sectorId,subject:'geography',
  actions:edits.map(({finding},i)=>({recordId:i?id:rockId,revision:2,decision:'enrich',finding}))}
const p=packet(Buffer.from(core.canonicalValue({contract:'rockingest.guide-revision.v1',request:randomUUID(),scope:randomUUID(),
  original,operation:'AMEND',importer,sourceId,guide,plan,review:digest(plan),edits})))
const before=structuredClone(graph)
const changes=revise(graph,p,core)
assert.deepEqual(graph,before)
assert.deepEqual([...changes.keys()],[rockId,id])
for(const uid of [rockId,id]){
  const old=graph.get(uid),media=[{...photo,problemIds:[sibling,id]}]
  assert.deepEqual(changes.get(uid),{...old,record:{...old.record,revision:3,media},corrections:{...old.corrections,media}})
}
const created=changes.get(id)
const grant={contract:'platform.guide-revision.v1',kind:'SERVICE',actor:randomUUID(),id:randomUUID(),
  destination:'rockdb',request:p.request,scope:p.scope,original,importer,operation:'AMEND',sector:sectorId,actions:2}
export {graph,id,p,grant,created,changes}
