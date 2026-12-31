import {randomUUID as uid,createHash} from 'node:crypto'
import {readFileSync as read} from 'node:fs'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import * as core from '../../dist/climbing/record-state.js'
import {packet,revise,accessScopeSQL} from './guide-revision.mjs'

const sha=x=>createHash('sha256').update(x).digest('hex')
const hash=x=>sha(core.canonicalValue(x))
const importer=sha(read(new URL('./guide-revision.mjs',import.meta.url)))
const [region,area,parking,sourceId,assembly,anchor,...others]=Array.from({length:10},()=>uid())
const sectors=[anchor,...others],original=sha('fixture'),assessment=sha('inspection')
const notice={kind:'SITE_PRACTICE',id:'fixture',text:'Fixture',sourceId,evidenceIds:[assessment,original]}
const dependency=(id,kind,parent)=>({id,revision:1,kind,parent,status:'UNCHANGED',stage:'SCOUTED'})
const scope=id=>({id,revision:1,kind:id===area?'AREA':'PARKING',pending:id===area,
  parent:id===area?region:area,anchor,links:id===area?[]:sectors,
  origin:{assembly,source:sourceId,original,digest:sha('fixture')},
  dependencies:[id===area?dependency(region,'REGION',null):dependency(area,'AREA',region),
    ...sectors.map(i=>({...dependency(i,'SECTOR',area),status:i===others[0]?'PROTECTED_DRAFT':'UNCHANGED'}))]})

function sample(id,kind,parentId){
  const fields={kind,name:'Fixture',parentId,stage:'SCOUTED',visibility:'PUBLIC',generated:kind==='AREA',
    spatial:{precision:'UNKNOWN',point:null,footprint:null,horizontalUncertaintyMetres:null,evidenceIds:[]},
    description:'',sources:[],characteristics:[],media:[],establishment:[],grade:null,
    sectorIds:kind==='PARKING'?sectors:[],sectorId:null,parkingId:null,segmentIds:[],line:null}
  if(kind==='PARKING')fields.spatial={...fields.spatial,precision:'PRECISE',horizontalUncertaintyMetres:5,point:{type:'Point',coordinates:[10,20]}}
  const contribution={key:'rocksuite:'+sourceId+':'+id,revision:1,fields,withdrawn:false,claimIds:[assessment]}
  const s=core.RecordStateSchema.parse({record:{id,revision:1,...fields},createdByHuman:false,
    contributions:[contribution],corrections:{}})
  if(id===area||id===others[0])s.pendingUpdate={requestId:assembly,contribution:{...s.contributions[0],revision:2}}
  if(id===others[0])s.pendingCorrections={description:'Private fixture'}
  return [id,s]
}
const graph=new Map([sample(region,'REGION',null),sample(area,'AREA',region),
  ...sectors.map(id=>sample(id,'SECTOR',area)),sample(parking,'PARKING',area)])

function request(id,proof,override={}){
  const value={seal:hash(proof),sectorRevision:1,...(id===area?{notice}:{name:'Fixture B',description:'Fixture C'}),...override}
  const finding=hash([assessment,value])
  const plan={subject:'placeAccess',job:assessment,comparison:assessment,sectorId:anchor,
    actions:[{recordId:id,revision:1,decision:'correct',finding}]}
  return packet(Buffer.from(core.canonicalValue({contract:'rockingest.guide-revision.v1',operation:'AMEND',
    request:uid(),scope:uid(),original,guide:'Fixture',sourceId,importer,plan,review:hash(plan),
    edits:[{field:'independentAccess',assessment,finding,value}]})))
}

for(const id of [area,parking])test('independent access on '+scope(id).kind+' preserves all other fields and rejects drift',()=>{
  const proof=scope(id),before=structuredClone(graph)
  const apply=(s=graph.get(id),v={},current=proof,bound=proof)=>revise(new Map(graph).set(id,s),
    request(id,bound,v),core,new Map([['accessScope',current]]))
  const changes=apply(),next=changes.get(id),s=graph.get(id)
  const patch=id===area?{information:{schemaVersion:1,accessRules:[notice]}}:{name:'Fixture B',description:'Fixture C'}
  assert.deepEqual([...changes.keys()],[id])
  assert.deepEqual(next,{...s,record:{...s.record,...patch,revision:2},corrections:patch})
  assert.deepEqual(graph,before)
  const drift=structuredClone(proof)
  drift.dependencies.at(-1).revision++
  assert.throws(()=>apply(s,{},drift),/seal/)
  drift.dependencies.at(-1).status='HOLD'
  if(id===parking)assert.throws(()=>apply(s,{},drift,drift),/held/)
  for(const change of [{reviewHold:{}},{pendingCorrections:{}},{pendingCompletion:{}},{createdByHuman:true},
    {confirmations:[{}]},{corrections:patch}])assert.throws(()=>apply({...s,...change}))
  for(const change of [{spatial:{}},{sectorIds:[anchor]},{sectorRevision:9},{navigation:{}},{seal:null}])
    assert.throws(()=>apply(s,change))
  if(id===area){
    assert.throws(()=>apply(s,{notice:{...notice,sourceId:uid()}}))
    assert.throws(()=>apply(s,{notice:{...notice,evidenceIds:[]}}))
    assert.throws(()=>apply({...s,record:{...s.record,...patch}}),/new notice/)
    const conflict=structuredClone(s)
    conflict.pendingUpdate.contribution.fields.information=patch.information
    assert.throws(()=>apply(conflict),/disjoint/)
  }
})

// Add only invented records to the isolated transaction suite.
export async function independentPackets(db,climbId){
  const mutation=uid(),revisionId=uid(),document=uid()
  for(const [id,s] of graph){
    await db.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[id,s])
    await db.query("INSERT INTO climbing.changes(record_id,revision,state,operation,actor,mutation_id,decision_id) VALUES($1,1,$2,'CLIMB_DELIVERY','service:rockingest',$3,$4)",[id,s,mutation,assembly])
  }
  const dependencySha256=sha('dependencies')
  const payload={contract:'rocksuite.source-contribution.v2',schemaVersion:2,operation:'UPSERT',sourceId,
    climbId,revision:1,revisionId,idempotencyKey:mutation,sourceDocumentId:document,sourceSha256:original,
    assembly:{id:assembly,dependencySha256,humanReview:'REQUIRED',rulesVersion:6,recipe:'rocksuite-climb-assembly-v5-complete-only'},
    approvals:[{kind:'SYSTEM'}],sources:[{sourceDocumentId:document,sha256:original}],records:[area,parking].map(id=>{
      const s=graph.get(id),c=s.pendingUpdate?.contribution??s.contributions[0]
      return {id,revision:c.revision,fields:c.fields,evidenceIds:c.claimIds}
    })}
  const payloadSha256=hash(payload)
  const seal={contract:'rocksuite.climb-seal.v1',idempotencyKey:mutation,payloadSha256,assemblyId:assembly,
    evidenceSha256:sha('evidence'),dependencySha256}
  const receipt={contract:'rocksuite.climb-receipt.v1',idempotencyKey:mutation,revisionId,payloadSha256}
  await db.query(`INSERT INTO climbing.climb_deliveries(id,idempotency_key,source_id,climb_id,revision,revision_id,
    payload_sha256,payload,proof,receipt) VALUES($1,$2,$3,$4,1,$5,$6,$7,$8,$9)`,
    [uid(),mutation,sourceId,climbId,revisionId,payloadSha256,payload,seal,receipt])
  await db.query("INSERT INTO climbing.climb_heads VALUES($1,$2,1,$3,'UPSERT','{}')",[sourceId,climbId,revisionId])
  return [parking,area].map(id=>async()=>{
    const result=(await db.query(accessScopeSQL,[id,anchor])).rows[0].scope
    assert.equal(result.origin.original,original)
    assert.equal(result.dependencies.find(d=>d.id===others[0]).status,'PROTECTED_DRAFT')
    return request(id,result)
  })
}
