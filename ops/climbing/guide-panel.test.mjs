import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {revise} from './guide-revision.mjs'
const {test}=process.env.VITEST?await import('vitest'):await import('node:test')

const [sectorId,rock,sibling,child,sourceId]=Array.from({length:5},()=>randomUUID())
const grouping={membership:'AUTOMATIC',nameComponents:[]}
const guide='Fixture',hash='1'.repeat(64),assessment='2'.repeat(64)
const photograph={id:'guide-photo:'+hash,assetId:randomUUID(),byteSize:100,sha256:hash,
  kind:'PHOTO',status:'READY',provider:'CATALOG',problemIds:[sibling]}
const before={id:'before',kind:'PHOTO'},after={id:'after',kind:'PHOTO'}
function fixture(){
  const graph=new Map()
  for(const [id,kind,extra] of [
    [sectorId,'SECTOR',{}],
    [rock,'BOULDER',{parentId:sectorId,grouping,media:[before,{...photograph,attribution:'Holder'},after],
      presentation:{mediaOrder:['after',photograph.id,'before'],photoId:'before'}}],
    [sibling,'PROBLEM',{parentId:rock,climb:{rockId:rock,sectorId},printedLabel:'A',media:[photograph]}],
    [child,'PROBLEM',{parentId:rock,climb:{rockId:rock,sectorId,drawings:[]},printedLabel:'B',
      presentation:{mediaOrder:[],photoId:null,documentId:null}}]
  ]){
    const record={id,kind,revision:3,stage:'DEVELOPMENT_ADVANCED',visibility:'PUBLIC',sources:[{sourceId,guide}],media:[],...extra}
    graph.set(id,{record,createdByHuman:false,corrections:record.presentation?{presentation:record.presentation}:{},
      contributions:[{fields:{},withdrawn:false}]})
  }
  graph.get(rock).derivations={grouping}
  const panel={hash,members:[{id:sibling,revision:3,number:'A'},{id:child,revision:3,number:'B'}],witness:{id:sibling,revision:3}}
  const actions=[rock,child].map((recordId,i)=>({recordId,revision:3,decision:'enrich',finding:String(i).repeat(64)}))
  const p={operation:'AMEND',guide,sourceId,plan:{sectorId,subject:'geography',actions},edits:[
    {field:'formation',assessment,finding:actions[0].finding,value:{sectorRevision:3,panels:[panel],estimate:null,remove:[]}},
    {field:'markedPanel',assessment,finding:actions[1].finding,value:{parent:rock,hashes:[hash]}}]}
  const core={
    resolveRecordState:s=>({...s.record,grouping:Object.hasOwn(s.record,'grouping')?undefined:s.derivations.grouping}),
    editRecord:(s,{patch})=>({...s,corrections:{...s.corrections,...patch},record:{...s.record,...patch,revision:4,
      ...(s.record.id===rock?{grouping:undefined}:{})}})}
  return {graph,p,core,panel}
}

test('existing plate extension retains exact automatic projection, corrections, assets and old view order',()=>{
  const {graph,p,core}=fixture(),original=structuredClone(graph)
  const out=revise(graph,p,core)
  assert.deepEqual(graph,original)
  assert.deepEqual([...out.keys()],[rock,child])
  for(const id of out.keys()){
    const prior=graph.get(id)
    const image={...photograph,problemIds:[sibling,child]}
    const media=id===rock?[before,{...image,attribution:'Holder'},after]:[image]
    assert.deepEqual(out.get(id),{...prior,record:{...prior.record,media,revision:4},corrections:{...prior.corrections,media}})
  }
})

test('only an unasserted automatic derivation masked by the original projection can be retained',()=>{
  for(const alter of [
    s=>{s.record.grouping={...grouping,membership:'EXPLICIT'}},
    s=>{s.record.grouping={...grouping,nameComponents:['preserve']}},
    s=>{delete s.derivations},s=>{s.corrections.grouping=grouping},
    s=>{s.confirmations=[{field:'grouping'}]},s=>{s.contributions[0].fields.grouping=grouping},
    s=>{s.contributions[0].assertedFields=['grouping']},s=>{s.contributions[0].withdrawn=true},
    s=>{s.createdByHuman=true},s=>{s.reviewHold={}},s=>{s.pendingCorrections={}},
    (_,core)=>{core.resolveRecordState=()=>({grouping})},(_,core)=>{core.resolveRecordState=()=>({})}
  ]){
    const {graph,p,core}=fixture()
    alter(graph.get(rock),core)
    assert.throws(()=>revise(graph,p,core),/projection .*grouping|Pending review or hold/)
  }
})

test('reject stale evidence, missing targets and unrelated projection or correction drift',()=>{
  for(const alter of [
    ({panel})=>{panel.witness.revision++},({graph})=>{graph.get(child).record.revision++},
    ({graph})=>{graph.get(child).record.stage='ARCHIVED'},
    ({graph})=>{graph.get(rock).record.media[1].assetId=randomUUID()},
    ({p})=>{p.plan.actions.pop()}
  ]){
    const fixtureData=fixture()
    alter(fixtureData)
    const {graph,p,core}=fixtureData
    assert.throws(()=>revise(graph,p,core))
  }
  for(const id of [rock,child]){
    const {graph,p,core}=fixture(),edit=core.editRecord
    core.editRecord=(s,args)=>{
      const result=edit(s,args)
      if(s.record.id===id)delete result.corrections.presentation
      return result
    }
    assert.throws(()=>revise(graph,p,core),/correction drift/)
  }
  for(const id of [rock,child])for(const field of ['presentation','media','stage','parentId']){
    const {graph,p,core}=fixture(),edit=core.editRecord
    core.editRecord=(s,args)=>{
      const result=edit(s,args)
      if(s.record.id===id)result.record[field]=null
      return result
    }
    assert.throws(()=>revise(graph,p,core),new RegExp('projection .*: '+field+'$'))
  }
})
