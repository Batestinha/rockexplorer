import {randomUUID,createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import * as core from '/workspace/dist/climbing/record-state.js'
import {mediaForRecord} from '/workspace/dist/climbing/published-media.js'
import {graph as fixture,child as id,id as subjectId,sectorId,p as packetFixture,grant} from './guide-access-check.mjs'
import {packet,revise,documentarySQL} from './guide-revision.mjs'

const graph=structuredClone(fixture)
const hash=v=>createHash('sha256').update(core.canonicalValue(v)).digest('hex')
const assessment=hash('assessment')
const asset={hash:hash('jpeg'),assetId:randomUUID(),byteSize:123,page:2,caption:'Caption',crop:hash('crop'),receipt:hash('receipt')}
const fields={role:'DOCUMENTARY',subjectId,sectorRevision:1}
function request(value,field='classifyPhoto',recordId=id,revision=2){
  const finding=hash([assessment,value])
  const action={recordId,finding,revision,decision:field==='sourcePhoto'?'enrich':'correct'}
  const plan={...packetFixture.plan,subject:'documentaryPhoto',actions:[action]}
  return packet(Buffer.from(core.canonicalValue({...packetFixture,plan,review:hash(plan),edits:[{field,finding,assessment,value}]})))
}
for(const uid of [sectorId,subjectId,id]){
  graph.get(uid).record.revision=1
  const projected=revise(graph,request({...asset,...fields},'sourcePhoto',uid,1),core).get(uid)
  assert.equal(projected.documentaryPhotos[0].documentaryPhoto.originalSha256,asset.hash)
  assert.deepEqual(projected.record.media[0].problemIds,[])
}
const photo={id:'guide-photo:'+asset.hash,assetId:asset.assetId,revision:1,kind:'PHOTO',status:'READY',provider:'CATALOG',
  sha256:asset.hash,byteSize:asset.byteSize,attribution:'Caption · Fixture · PDF p. 2',problemIds:[],mimeType:'image/jpeg'}
const first=graph.get(id)
const state={...first,corrections:{...first.corrections,media:[photo]}}
state.record=core.resolveRecordState(state)
graph.set(id,state)
const {crop,receipt,...reuse}=asset
const input={...reuse,...fields,mediaRevision:1,caption:'Cited caption'}
const p=request(input)
const proof={id,head:2,introduced:2,photo,original:p.original,source:p.sourceId,guide:p.guide,asset}
const history=new Map([[id,proof]])
const created=revise(graph,p,core,history).get(id)
assert.equal(created.record.media[0].revision,2)
assert.equal(created.record.media[0].assetId,asset.assetId)
assert.equal(created.record.media[0].attribution,'Cited caption · Fixture · PDF p. 2')
assert.deepEqual(created.contributions,first.contributions)
for(const delta of [{page:1},{hash:hash('x')},{subjectId:id},{role:'TOPO'},{sectorRevision:3},{mediaRevision:2},
  {assetId:randomUUID()},{problemIds:[id]},{receipt}]){
  assert.throws(()=>revise(graph,request({...input,...delta}),core,history))
}
for(const delta of [{reviewHold:{}},{pendingUpdate:{}},{pendingCorrections:{}},{pendingCompletion:{}},
  {confirmations:[{field:'media'}]},{contributions:[]}]){
  assert.throws(()=>revise(new Map(graph).set(id,{...state,...delta}),p,core,history))
}
for(const delta of [{head:1},{original:hash('x')},{source:randomUUID()},{photo:{...photo,problemIds:[id]}}]){
  assert.throws(()=>revise(graph,p,core,new Map([[id,{...proof,...delta}]])))
}
const linked=structuredClone(graph)
linked.get(subjectId).record.media=[{...photo,problemIds:[id]}]
assert.throws(()=>revise(linked,p,core,history),/already serves/)
const records=new Map([...graph].map(([key,s])=>[key,s.record]))
assert.deepEqual(mediaForRecord(state.record,records)[0].problemIds,[])
const plate={...photo,assetId:randomUUID(),sha256:hash('marked'),id:'guide-plate:'+hash('marked'),problemIds:[id]}
const parent={...records.get(subjectId),media:[plate]}
const rows=new Map(records).set(subjectId,parent).set(id,{...created.record,media:created.documentaryPhotos})
assert.throws(()=>core.RecordStateSchema.parse({...created,record:{...created.record,media:[]}}))
assert.throws(()=>core.RecordStateSchema.parse({...created,record:{...created.record,media:[{...created.record.media[0],problemIds:[id]}]}}))
assert.deepEqual(mediaForRecord(created.record,rows).map(m=>m.id),[photo.id,plate.id])
assert.deepEqual(mediaForRecord(parent,rows).map(m=>m.id),[plate.id])

// A later source-note decision must preserve the classified photo, the
// parent's marked plate, the measured uncertainty and unrelated corrections.
{
  const leaf=structuredClone(created)
  const claim=leaf.contributions[0]
  claim.key='rocksuite:'+p.sourceId+':'+id
  claim.fields.spatial={precision:'SKETCH',point:{type:'Point',coordinates:[10,20]},
    footprint:null,horizontalUncertaintyMetres:900,evidenceIds:[assessment]}
  leaf.corrections.description='Retained description'
  leaf.record=core.resolveRecordState(leaf)
  const current=core.RecordStateSchema.parse(leaf)
  const revision=current.record.revision
  const scope=structuredClone(graph).set(id,current)
  scope.get(subjectId).record.media=[plate]
  const original=structuredClone(scope)
  const sealed={field:'hintSource',id,head:revision,source:p.sourceId,digest:p.original,
    document:randomUUID(),delivery:hash(claim),entry:{id,revision:claim.revision,
      fields:claim.fields,evidenceIds:claim.claimIds}}
  const audit=new Map([[id,[sealed]]])
  const value={role:'CLEAR',subjectId,sectorRevision:1,parentRevision:1}
  const finding=hash([assessment,value])
  const plan={...packetFixture.plan,actions:[{recordId:id,revision,decision:'correct',finding}]}
  const clear=packet(Buffer.from(core.canonicalValue({...packetFixture,request:randomUUID(),scope:randomUUID(),
    plan,review:hash(plan),edits:[{field:'locationHint',assessment,value,finding}]})))
  const changes=revise(scope,clear,core,audit)
  assert.deepEqual([...changes.keys()],[id])
  const after=core.RecordStateSchema.parse(changes.get(id))
  const expected=structuredClone(current)
  delete expected.record.climb.locationHint
  expected.corrections.climb=expected.record.climb
  expected.record.revision++
  assert.deepEqual(after,expected)
  const view={...after.record,media:after.documentaryPhotos}
  assert.deepEqual(mediaForRecord(view,new Map(rows).set(id,view)).map(m=>m.id),[photo.id,plate.id])
  assert.deepEqual(scope,original)
  const stale=structuredClone(scope)
  stale.get(id).record.revision++
  assert.throws(()=>revise(stale,clear,core,audit),/Stale access target/)
  console.log('PASS in-place clear after classification retains corrected text, source, geometry and both images')
}

async function seed(query,actor){
  const prior={...request(asset,'sourcePhoto',id,1),request:randomUUID()}
  prior.plan.subject='sourcePhoto'
  prior.review=hash(prior.plan)
  const oldGrant={...grant,id:randomUUID(),manifest:hash(prior),request:prior.request}
  await query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
    [actor,prior.request,oldGrant.manifest,{}, {grant:oldGrant,p:prior}])
  await query("INSERT INTO climbing.changes(record_id,revision,state,operation,actor,decision_id,mutation_id) VALUES($1,1,$2,'CREATE',$3,$4,$5),($1,2,$6,'EDIT',$3,$7,$8)",
    [id,first,actor,randomUUID(),randomUUID(),state,oldGrant.id,prior.request])
  assert.deepEqual(await query(documentarySQL,[id,photo.id]),[proof])
}
export {graph,id,p,grant,created,seed,proof}
