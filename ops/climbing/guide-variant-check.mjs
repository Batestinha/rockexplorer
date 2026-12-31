// Synthetic owner API fixture. Also used by guide-parent-transaction-check.mjs variant.
import {createHash,randomUUID as uid} from 'node:crypto'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import * as core from '/workspace/dist/climbing/record-state.js'
import {emptyRouteStructure} from '/workspace/dist/climbing/roped-model.js'
import {assertClimbingGraph} from '/workspace/dist/climbing/model.js'
import {ClimbingExplorerIndex} from '/workspace/dist/climbing/explorer.js'
import {packet,revise} from './guide-revision.mjs'

const hash=s=>createHash('sha256').update(s).digest('hex'),digest=v=>hash(core.canonicalValue(v))
const importer=hash(readFileSync(new URL('./guide-revision.mjs',import.meta.url)))
const [sectorId,areaId,regionId,id,main,sourceId]=Array.from({length:6},()=>uid())
const guide='Fixture',original=hash('page'),assessment=hash('decision'),capture='https://example.test/face'
const graph=new Map()
for(const [key,kind,name,parentId] of [[regionId,'REGION','R',null],[areaId,'AREA','A',regionId],
  [sectorId,'SECTOR','S',areaId],[main,'ROUTE','Main',sectorId],[id,'ROUTE','Alternate',sectorId]]){
  const fields={name,kind,parentId,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',
    generated:false,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sectorId:null,sectorIds:[],parkingId:null,segmentIds:[],line:null,media:[],characteristics:[],establishment:[],
    sources:[{kind:'web',guide,title:guide,sourceId,subjectId:key,url:capture}],grade:null}
  if(kind==='ROUTE')Object.assign(fields,{printedLabel:key===main?'7':'6',climb:{schemaVersion:1,
    sectorId,areaId,regionId,ownership:'SECTOR',rockId:null,routeId:null,omissions:[],drawings:[],processing:[]}})
  if(key===main)fields.grade={system:'French',value:'6a'}
  if(key===id)fields.route={...emptyRouteStructure(),startDirections:'Retain this note'}
  graph.set(key,core.newSourceRecord(key,{key:'guide_index:'+key,revision:1,withdrawn:false,claimIds:[hash(key)],fields}))
}
const variant={base:{id:main,revision:1,subjectId:main},parent:{id:sectorId,revision:1},subjectId:id,
  sourceId,original,capture,faceEvidence:hash('face'),status:'PROJECT'}
const value={variant,previousBase:null,grade:null,gradeReadings:[{id:'raw',kind:'TABLE',sourceId,
  evidenceIds:[assessment],text:'Proj. (7?)'}]}
function request(v=value){
  const finding=digest([assessment,v])
  const plan={job:hash('job'),comparison:hash('comparison'),sectorId,subject:'climbing',
    actions:[{recordId:id,revision:1,decision:'correct',finding}]}
  return packet(Buffer.from(core.canonicalValue({contract:'rockingest.guide-revision.v1',request:uid(),scope:uid(),
    original,operation:'AMEND',importer,sourceId,guide,plan,review:digest(plan),
    edits:[{field:'ropedFacts',value:v,assessment,finding}]})))
}
const p=request(),before=structuredClone(graph),changes=revise(graph,p,core),created=changes.get(id)
assert.deepEqual(graph,before)
assert.deepEqual([...changes.keys()],[id])
assert.equal(created.record.revision,2)
assert.equal(created.contributions[0].revision,2)
assert.deepEqual(created.record.route,{...graph.get(id).record.route,variantOfId:main,variantStatus:'PROJECT'})
assert.equal(created.record.grade,null)
assert.equal(created.record.ratings.grade.baseline,null)
assert.equal(created.record.gradeConversion,undefined)
assert.deepEqual(created.record.information.gradeReadings,value.gradeReadings)
assert.deepEqual(created.record.establishment,[])
const projected=new Map(graph).set(id,created)
assertClimbingGraph([...projected.values()].map(s=>s.record))
assert.throws(()=>revise(projected,p,core))
const index=g=>new ClimbingExplorerIndex([...g.values()].map(({record})=>({record,updatedAt:new Date().toISOString()})),new Map(),'1')
const visible=index(projected),item=visible.item(id)
assert.equal(item.details.variantBase.id,main)
assert.equal(item.details.variantBase.printedLabel,'7')
assert.equal(item.details.printedLabel,'6')
assert.equal(item.details.gradeValue,null)
assert.equal(visible.item(main).details.routeVariants[0].id,id)
assert.equal(visible.item(main).details.gradeValue,'6a')
for(const q of ['Alternate','Main']){
  const saved=visible.exportPage({q}).items
  assert.equal(saved.find(row=>row.id===id).details.variantBase.id,main)
  assert.equal(saved.find(row=>row.id===main).details.routeVariants[0].id,id)
}
const hidden=new Map(projected)
hidden.delete(main)
assert.equal(index(hidden).item(id).details.variantBase,undefined)
assert.equal(index(hidden).item(id).details.route.variantOfId,null)
for(const delta of [{base:{...variant.base,revision:2}},{base:{...variant.base,id}},
  {base:{...variant.base,subjectId:uid()}},{parent:{id:sectorId,revision:0}},{status:undefined},
  {sourceId:uid()},{subjectId:main},{faceEvidence:original},{original:hash('other')},{capture:capture+'/other'}])
  assert.throws(()=>revise(graph,request({...value,variant:{...variant,...delta}}),core))
for(const delta of [{grade:{system:'French',value:'6b'}},{gradeReadings:[]},{previousBase:uid()},{printedLabel:'7'},
  {sequence:{pitches:[],pitchSequenceComplete:false,statedPitchCount:null}}])
  assert.throws(()=>revise(graph,request({...value,...delta}),core))
for(const key of [main,id])for(const change of [s=>s.reviewHold={},s=>s.pendingCorrections={},s=>s.routeHistory={},
  s=>s.record.stage='ARCHIVED',s=>s.corrections.route=null,s=>s.createdByHuman=true,
  s=>s.contributions.push({...s.contributions[0],key:'another'}),s=>s.record.parentId=areaId,
  s=>s.record.sources[0].subjectId=uid()]){
  const g=structuredClone(graph)
  change(g.get(key))
  assert.throws(()=>revise(g,p,core))
}
const cycle=structuredClone(graph),base=cycle.get(main)
base.record.route=base.contributions[0].fields.route={...emptyRouteStructure(),variantOfId:id}
assert.throws(()=>revise(cycle,p,core))
const grant={contract:'platform.guide-revision.v1',kind:'SERVICE',actor:uid(),id:uid(),destination:'rockdb',
  request:p.request,scope:p.scope,original,importer,operation:'AMEND',sector:sectorId,actions:1}
export {graph,id,p,grant,created}
console.log('PASS source-bound route variant, status, independent marks, saved closure, protection and cycles')
