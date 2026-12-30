// Run in the credential-free, networkless climbing owner image.
import {createHash,randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import * as core from '/workspace/dist/climbing/record-state.js'
import {packet,revise} from './guide-revision.mjs'

const sorted=v=>Array.isArray(v)?v.map(sorted):v&&typeof v==='object'?
  Object.fromEntries(Object.keys(v).sort().map(k=>[k,sorted(v[k])])):v
const encode=v=>JSON.stringify(sorted(v))
const hash=s=>createHash('sha256').update(s).digest('hex')
const importer=hash(readFileSync(new URL('./guide-revision.mjs',import.meta.url)))
const [sectorId,areaId,regionId,sourceId,id,decision,mutation]=Array.from({length:7},()=>randomUUID())
const guide='Fixture',original=hash(guide),assessment=hash('test')
const fields={kind:'BOULDER',name:'Fixture',parentId:sectorId,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',
  generated:false,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
  sectorId:null,sectorIds:[],parkingId:null,segmentIds:[],line:null,media:[],characteristics:[],establishment:[],
  sources:[{kind:'file',guide,title:guide,sourceId,subjectId:id,url:null}],grade:null}
const claim={key:'rocksuite:'+sourceId+':'+id,revision:1,withdrawn:false,claimIds:[assessment],fields}
const graph=new Map()
for(const [uid,kind,parentId] of [[regionId,'REGION',null],[areaId,'AREA',regionId],[sectorId,'SECTOR',areaId]]){
  graph.set(uid,core.newSourceRecord(uid,{...claim,key:'guide_index:'+uid,fields:{...fields,kind,name:kind,parentId}}))
}
for(const state of graph.values())state.record.revision=1
const rule={id:'a',sourceId,evidenceIds:[assessment,original],text:'Fixture',kind:'CAPACITY_LIMIT',
  capacity:{maximum:3,unit:'CLIMBERS_PER_PLACE'}}
const area={sectorRevision:1,description:'Fixture',navigation:{status:'directions',text:'Fixture'},accessRules:[rule]}
const sector={sectorRevision:1,navigation:{status:'withheld',text:'Fixture'},accessRules:[
  {...rule,id:'b',capacity:{maximum:2,unit:'CLIMBERS_PER_SECTOR'}},
  {id:'c',kind:'CLOSURE',sourceId,evidenceIds:rule.evidenceIds,text:'Fixture',recurrence:{start:'12-01',end:'02-29'}},
  {id:'d',kind:'PERMISSION',mandatory:true,sourceId,evidenceIds:rule.evidenceIds,text:'Fixture'}]}
function request(values=[area,sector],ids=[areaId,sectorId],revision=1){
  const edits=values.map(value=>({field:'placeAccess',value,assessment,finding:hash(encode([assessment,value]))}))
  const actions=edits.map(({finding},i)=>({recordId:ids[i],decision:'correct',finding,revision}))
  const plan={job:assessment,comparison:assessment,subject:'placeAccess',sectorId,actions}
  return packet(Buffer.from(encode({contract:'rockingest.guide-revision.v1',request:mutation,scope:decision,original,plan,
    operation:'AMEND',guide,sourceId,importer,edits,review:hash(encode(plan))})))
}
const before=encode([...graph])
const next=revise(graph,request(),core)
assert.equal(next.size,2)
assert.equal(next.get(areaId).record.information.accessRules[1].id,'rockingest:directions')
assert.equal(next.get(sectorId).record.information.accessRules.length,4)
for(const [id,state] of next){
  assert.deepEqual(state.contributions,graph.get(id).contributions)
  assert.deepEqual(state.record.media,graph.get(id).record.media)
  assert.equal(state.record.revision,2)
}
for(const delta of [{sectorRevision:2},{navigation:{status:'unknown'}},{accessRules:[{...rule,sourceId:id}]},
  {accessRules:[{...rule,evidenceIds:[]}]},{accessRules:[{...rule,capacity:null}]},
  {accessRules:[{...rule,recurrence:{start:'02-30',end:'10-11'}}]},
  {accessRules:[{...rule,validFrom:'2023-02-01',validUntil:'2022-01-01'}]},
  {accessRules:[rule,rule]},{accessRules:[{...rule,capacity:{maximum:-1,unit:'PEOPLE_PER_GROUP'}}]},
  {media:[]}]){
  assert.throws(()=>revise(graph,request([area,{...sector,...delta}]),core))
}
assert.throws(()=>revise(graph,request([area],[regionId]),core))
assert.throws(()=>revise(graph,request([area],[areaId],2),core))
for(const delta of [{reviewHold:{}},{pendingCorrections:{}},{pendingUpdate:{}},{confirmations:[{field:'description'}]}]){
  assert.throws(()=>revise(new Map(graph).set(areaId,{...graph.get(areaId),...delta}),request(),core))
}
const update=request([{sectorRevision:2,navigation:{status:'clear'}}],[areaId],2)
const history=machine=>new Map([[areaId,[{field:'information',machine,head:2}]]])
assert.throws(()=>revise(next,update,core),/unresolved/)
assert.throws(()=>revise(next,update,core,history(false)),/Human correction/)
assert.deepEqual(revise(next,update,core,history(true)).get(areaId).record.information.accessRules,[rule])
assert.equal(encode([...graph]),before)
console.log('Scoped access, immutable originals, revision, review, provenance and typed validation passed')

// A narrow rule on a physical record leaves its sector and siblings untouched.
const cliffId=randomUUID(),subjectId=fields.sources[0].subjectId
for(const [uid,kind] of [[id,'BOULDER'],[cliffId,'CLIFF']]){
  const state=core.newSourceRecord(uid,{...claim,key:'guide_index:'+uid,fields:{...fields,kind,name:kind}})
  state.record.revision=1
  graph.set(uid,state)
}
const child=randomUUID()
const climb={schemaVersion:1,sectorId,areaId,regionId,ownership:'ROCK',rockId:id,routeId:null,omissions:[],drawings:[],
  locationHint:{description:'Fixture',evidenceIds:[hash(child)]},processing:[]}
graph.set(child,core.newSourceRecord(child,{...claim,key:'guide_index:'+child,
  fields:{...fields,kind:'PROBLEM',name:'Child',parentId:id,climb}}))
const environment={condition:'LOW_TIDE_ONLY',text:'Recorded condition',sourceDate:'Fixture edition'}
const rock={sectorRevision:1,subjectId,environment}
const accessPacket=request([rock],[id])
const baseline=encode([...graph])
const result=revise(graph,accessPacket,core)
assert.deepEqual([...result.keys()],[id])
const revised=result.get(id),entry=revised.record.information.accessRules[0]
assert.deepEqual(entry,{id:'rockingest:environment:'+sourceId+':LOW_TIDE_ONLY',text:environment.text,
  kind:'SITE_PRACTICE',sourceDate:environment.sourceDate,sourceId,evidenceIds:[assessment,original]})
assert.deepEqual(revised.record.media,graph.get(id).record.media)
assert.deepEqual(revised.contributions,graph.get(id).contributions)
assert.equal(revised.record.revision,2)
assert.equal(revise(graph,request([rock],[cliffId]),core).size,1)
for(const delta of [{sectorRevision:2},{subjectId:randomUUID()},{environment:{...environment,condition:'OPEN'}},
  {environment:{...environment,open:true}},{environment:{...environment,text:' '}},{navigation:{status:'clear'}},
  {accessRules:[entry]},{accessRules:[{...entry,id:'new',sourceId:randomUUID()}]}]){
  assert.throws(()=>revise(graph,request([{...rock,...delta}],[id]),core))
}
assert.throws(()=>revise(graph,request([rock],[id],2),core))
assert.throws(()=>revise(graph,request([rock],[areaId]),core))
for(const delta of [{reviewHold:{}},{pendingUpdate:{}},{pendingCorrections:{}},{pendingCompletion:{}},
  {confirmations:[{field:'information'}]},{contributions:[]}]){
  assert.throws(()=>revise(new Map(graph).set(id,{...graph.get(id),...delta}),accessPacket,core))
}
for(const delta of [{generated:true},{parentId:areaId},{visibility:'PRIVATE'},{stage:'ARCHIVED'}]){
  const state=structuredClone(graph.get(id))
  Object.assign(state.record,delta)
  assert.throws(()=>revise(new Map(graph).set(id,state),accessPacket,core))
}
const foreign={...rule,sourceId:randomUUID()}
const guarded=structuredClone(graph)
guarded.get(id).record.information={schemaVersion:1,accessRules:[foreign]}
assert.throws(()=>revise(guarded,request([{...rock,accessRules:[]}],[id]),core),/Preserve other/)
const withdrawn=structuredClone(graph)
withdrawn.get(id).contributions[0].withdrawn=true
assert.throws(()=>revise(withdrawn,accessPacket,core),/Missing active/)
const later=new Map(graph).set(id,revised)
const remove=request([{...rock,environment:{condition:'LOW_TIDE_ONLY',remove:true}}],[id],2)
const provenance=machine=>new Map([[id,[{field:'information',machine,head:2}]]])
assert.throws(()=>revise(later,remove,core),/unresolved/)
assert.throws(()=>revise(later,remove,core,provenance(false)),/Human correction/)
assert.deepEqual(revise(later,remove,core,provenance(true)).get(id).record.information.accessRules,[])
assert.equal(encode([...graph]),baseline)
console.log('PASS physical access scope, file subject, typed conditions, preservation, corrections and holds')
const grant={contract:'platform.guide-revision.v1',kind:'SERVICE',actor:randomUUID(),id:randomUUID(),
  destination:'rockdb',request:accessPacket.request,scope:accessPacket.scope,original,importer,operation:'AMEND',sector:sectorId,actions:1}
export {graph,child,sectorId,id,grant,accessPacket as p,revised as created}
