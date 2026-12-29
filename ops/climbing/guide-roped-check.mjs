// Run only in a credential-free owner image with /packet on disposable tmpfs.
// Synthetic requests exercise the mounted index entry point in validate mode.
import {createHash,randomUUID} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import * as core from '/workspace/dist/climbing/record-state.js'
import {assertClimbingGraph} from '/workspace/dist/climbing/model.js'
import {emptyRopedClimb,emptyRouteStructure} from '/workspace/dist/climbing/roped-model.js'
import {packet,revise} from './guide-revision.mjs'

const sorted=v=>Array.isArray(v)?v.map(sorted):v&&typeof v==='object'?
  Object.fromEntries(Object.keys(v).sort().map(k=>[k,sorted(v[k])])):v
const encode=v=>JSON.stringify(sorted(v))
const hash=s=>createHash('sha256').update(s).digest('hex')
const importer=hash(readFileSync(new URL('./guide-revision.mjs',import.meta.url)))
const [sectorId,areaId,regionId,sourceId,id,first,last]=Array.from({length:7},()=>randomUUID())
const book='Fixture',original=hash(book),assessment=hash('test')
const places=[['REGION',regionId,null],['AREA',areaId,regionId],['SECTOR',sectorId,areaId]].map(
  ([kind,id,parent])=>({id,kind,rev:1,parent,name:kind}))
const reading={id:'table',kind:'TABLE',sourceId,evidenceIds:[assessment],text:'6a? / A0'}
const information={schemaVersion:1,gradeReadings:[reading],classifications:[
  {id:'type',kind:'TYPE',sourceId,evidenceIds:[assessment],text:'Multipitch'}]}
const roped={...emptyRopedClimb(),protectionStyle:'MIXED',lengthMetres:21,boltCount:0}
const route={...emptyRouteStructure(),pitchIds:[last,first],statedPitchCount:2,pitchSequenceComplete:true}
const climbs=[],records=[]
function add(uid,kind,label,grade,extra){
  const sourceKey=hash(uid)
  climbs.push({key:'source/fixture/'+sourceKey,edition:'fixture',sourceKey,sheet:1,id:uid,kind,name:label,
    sector:sectorId,rock:null,book,url:null,grade,label,sha256:original,page:original.slice(0,16)+'-1',
    evidence:assessment,...(kind==='PITCH'?{routeId:id,routeRevision:0}:{})})
  const fields={kind,name:label,parentId:sectorId,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',
    generated:false,printedLabel:label,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sectorId:null,sectorIds:[],parkingId:null,segmentIds:[],line:null,media:[],characteristics:[],establishment:[],
    sources:[{kind:'file',guide:book,title:book,sourceId,subjectId:uid,url:null}],
    grade:grade?{system:grade[0],value:grade[1]}:null,...extra,
    climb:{schemaVersion:1,sectorId,areaId,regionId,ownership:'SECTOR',rockId:null,routeId:kind==='PITCH'?id:null,
      omissions:[],drawings:[],locationHint:{description:'Fixture',evidenceIds:[assessment]},
      processing:['location','photograph','line','access','container_maps'].map(element=>({element,status:'PENDING',key:element,reason:'fixture'}))}}
  records.push({id:uid,aliases:[],contribution:{key:'guide_index:'+uid,revision:1,withdrawn:false,claimIds:[assessment],fields}})
}
add(id,'ROUTE','1',null,{information,route,roped})
add(first,'PITCH','P1',['French','6a?'],{roped})
add(last,'PITCH','P2',['French','6b'],{roped})
function validate(change,success){
  const data=structuredClone({climbs,records,places})
  change(data)
  const raw=encode(data.records),draft=encode({reader:'atlas-listings-v2',contract:'rocksuite.reviewed-guide-index.v1',
    climbs:data.climbs,places:data.places,inventory:data.climbs.length,held:0,idempotencyKey:randomUUID(),recordsSha256:hash(raw)})
  writeFileSync('/packet/records.json',raw)
  writeFileSync('/packet/draft.json',draft)
  const result=spawnSync(process.execPath,['/workspace/guide-index.mjs'],{timeout:10000,encoding:'utf8',
    env:{GUIDE_ACTION:'validate',EXPECTED_MANIFEST:hash(draft)}})
  assert.equal(result.signal,null)
  assert.equal(result.status===0,success,result.stderr)
}
validate(()=>{},true)
validate(d=>{d.climbs.shift();d.records.shift();d.places.push({id,kind:'ROUTE',rev:2,name:'1',parent:sectorId})
  for(const x of d.climbs)x.routeRevision=2},true)
validate(d=>{d.climbs[1].routeId=first},false)
validate(d=>{d.records[0].contribution.fields.information.gradeReadings[0].sourceId=last},false)
validate(d=>{d.records[0].contribution.fields.roped.boltCount=-1},false)
validate(d=>{d.records[0].contribution.fields.grade={system:'French',value:'6a'}},false)
const states=records.map(x=>core.newSourceRecord(x.id,x.contribution))
const graph=new Map(states.map(s=>[s.record.id,s]))
for(const x of places){
  const {climb,information,route,roped,printedLabel,...base}=records[0].contribution.fields
  graph.set(x.id,{record:{...base,id:x.id,name:x.name,kind:x.kind,revision:1,parentId:x.parent}})
}
const [before,pitch,confirmed]=states
assert.equal(before.record.grade,null)
assert.equal(pitch.record.grade,null)
assert.equal(pitch.record.gradeConversion.source.value,'6a?')
assert.equal(confirmed.record.grade.value,'6b')
const sequence={pitches:[first,last].map(id=>({id,revision:1})),pitchSequenceComplete:true,statedPitchCount:2}
function amend(value,recordId=id,rev=1){
  const finding=hash(encode([assessment,value]))
  const plan={subject:'climbing',sectorId,comparison:assessment,job:assessment,actions:[{recordId,revision:rev,decision:'correct',finding}]}
  const p={contract:'rockingest.guide-revision.v1',importer,original,plan,review:hash(encode(plan)),request:randomUUID(),scope:randomUUID(),
    operation:'AMEND',guide:book,sourceId,edits:[{field:'ropedFacts',value,assessment,finding}]}
  return revise(graph,packet(Buffer.from(encode(p))),core).get(recordId)
}
const next=amend({grade:{system:'French',value:'5c'},sequence,roped:{...roped,boltCount:2}})
assert.equal(next.record.grade.value,'5c')
assert.equal(next.record.revision,2)
assert.equal(next.contributions[0].revision,2)
assert.equal(before.contributions[0].fields.roped.boltCount,0)
assert.deepEqual(next.record.route.pitchIds,[first,last])
assertClimbingGraph([...graph.values()].map(s=>s===before?next.record:s.record))
assert.equal(amend({grade:null,gradeReadings:[reading]},last).record.grade,null)
assert.throws(()=>amend({grade:null},last,2))
for(const v of [{grade:null},{media:[]},{roped:{...roped,boltCount:-1}},{sequence:{...sequence,pitches:[{id:first,revision:3}]}},
  {sequence:{...sequence,pitches:[sequence.pitches[0],sequence.pitches[0]]}},{gradeReadings:[{...reading,sourceId:id}]}])
  assert.throws(()=>amend(v))
for(const delta of [{reviewHold:{}},{pendingCorrections:{}},{corrections:{route}},{confirmations:[{}]},{createdByHuman:true}]){
  graph.set(id,{...before,...delta})
  assert.throws(()=>amend({sequence}))
}
console.log('PASS synthetic index, graph, source resolution, revisions, sequence, holds, corrections')
