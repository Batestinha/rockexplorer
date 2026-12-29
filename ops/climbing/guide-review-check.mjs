// Run in the credential-free, networkless climbing owner image.
import {createHash,generateKeyPairSync,randomUUID,sign} from 'node:crypto'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import * as core from '/workspace/dist/climbing/record-state.js'
import {packet,revise,authenticate,evidenceMap,reviewEvidence} from './guide-revision.mjs'

const sorted=v=>Array.isArray(v)?v.map(sorted):v&&typeof v==='object'?
  Object.fromEntries(Object.keys(v).sort().map(k=>[k,sorted(v[k])])):v
const encode=v=>JSON.stringify(sorted(v))
const hash=s=>createHash('sha256').update(s).digest('hex')
const importer=hash(readFileSync(new URL('./guide-revision.mjs',import.meta.url)))
const [sectorId,areaId,regionId,sourceId,id,decision,mutation,doc]=Array.from({length:8},()=>randomUUID())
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
const pending=core.withReviewHold(core.newSourceRecord(id,claim),{requestId:decision})
pending.record.revision=1
graph.set(id,pending)
const delivery={climbId:id,revision:1,revisionId:randomUUID(),schemaVersion:2,contract:'rocksuite.source-contribution.v2',operation:'UPSERT',sourceId,
  idempotencyKey:mutation,sourceSha256:original,sourceDocumentId:doc,sources:[{sha256:original,sourceDocumentId:doc}],
  assembly:{id:decision,humanReview:'REQUIRED',recipe:'rocksuite-climb-assembly-v5-complete-only',rulesVersion:6,
    assessmentIds:[assessment],dependencySha256:assessment},approvals:[{kind:'SYSTEM'}],
  records:[{id,revision:1,evidenceIds:[assessment],fields}]}
const digest=hash(encode(delivery))
const proof={contract:'rocksuite.climb-seal.v1',assemblyId:decision,idempotencyKey:mutation,
  payloadSha256:digest,evidenceSha256:assessment,dependencySha256:assessment}
const row={id,head:digest,origin:1,intact:true,held:true,decision,mutation,source:sourceId,claim,digest,proof,payload:delivery}
const {value}=reviewEvidence(graph,id,sectorId,original,row,core)
const finding=hash(encode([assessment,value]))
const plan={job:assessment,comparison:assessment,sectorId,subject:'editorialReview',actions:[{recordId:id,revision:1,decision:'accept',finding}]}
const p={contract:'rockingest.guide-revision.v1',request:randomUUID(),scope:randomUUID(),original,operation:'AMEND',
  importer,sourceId,guide,plan,review:hash(encode(plan)),edits:[{field:'acceptReview',value,assessment,finding}]}
const bytes=Buffer.from(encode(p)),manifest=hash(bytes),origins=evidenceMap([row])
const next=revise(graph,packet(bytes),core,origins).get(id)
assert.equal(next.record.revision,2)
assert.equal(next.reviewHold,undefined)
assert.equal(pending.reviewHold.requestId,decision)
for(const delta of [{intact:false},{decision:randomUUID()},{proof:{...proof,payloadSha256:assessment}},
  {payload:{...delivery,approvals:[{kind:'HUMAN'}]}},{payload:{...delivery,sourceSha256:assessment}},
  {payload:{...delivery,assembly:{...delivery.assembly,humanReview:'SETTLED'}}}]){
  assert.throws(()=>revise(graph,p,core,evidenceMap([{...row,...delta}])))
}
for(const delta of [{record:{...pending.record,revision:2}},{pendingCorrections:{}},{pendingCompletion:{}},
  {createdByHuman:true},{confirmations:[]},{corrections:{description:'Protected'}}]){
  assert.throws(()=>revise(new Map(graph).set(id,{...pending,...delta}),p,core,origins))
}
assert.throws(()=>revise(graph,p,core,evidenceMap([row,row])))
assert.throws(()=>revise(graph,{...p,plan:{...plan,sectorId:areaId}},core,origins))
const update={...claim,revision:2,fields:{...fields,description:'Updated'}}
const previous={...next,corrections:{name:'Protected'},record:{...next.record,name:'Protected'}}
const overlay=core.stashPendingUpdate(previous,update,decision)
const accepted=reviewEvidence(new Map(graph).set(id,overlay),id,sectorId,original,{...row,held:false,claim:update,
  payload:{...delivery,records:[{...delivery.records[0],revision:2,fields:update.fields}]}},core)
assert.equal(accepted.next.record.name,'Protected')
assert.equal(accepted.next.record.description,'Updated')
assert.equal(accepted.next.pendingUpdate,undefined)
const climb={schemaVersion:1,sectorId,areaId,regionId,ownership:'SECTOR',rockId:null,routeId:null,omissions:[],drawings:[],
  locationHint:{description:'Fixture',evidenceIds:[assessment]},processing:[]}
const prior={...claim,fields:{...fields,kind:'PROBLEM',climb}}
const before=core.newSourceRecord(id,prior)
function withLocation(delta){
  const modified={...prior,revision:2,fields:{...prior.fields,climb:{...climb,...delta}}}
  const pending=core.stashPendingUpdate(before,modified,decision)
  return reviewEvidence(new Map(graph).set(id,pending),id,sectorId,original,{...row,held:false,claim:modified,
    payload:{...delivery,records:[{...delivery.records[0],revision:2,fields:modified.fields}]}},core)
}
assert.equal(withLocation({locationHint:{...climb.locationHint,description:'Revised'}}).next.record.climb.locationHint.description,'Revised')
assert.throws(()=>withLocation({sectorId:areaId}),/protected climb relationships/)
const {privateKey,publicKey}=generateKeyPairSync('ed25519')
const pin=Buffer.from(publicKey.export({format:'jwk'}).x,'base64url')
const permission='rockingest.delivery-review.accept.v1'
const grant={contract:'platform.guide-revision.v1',kind:'SERVICE',actor:randomUUID(),id:randomUUID(),
  destination:'rockdb',request:p.request,scope:p.scope,original,importer,operation:'AMEND',sector:sectorId,actions:1,
  manifest,expires:Math.floor(Date.now()/1000)+90}
function authorize(extra){
  const payload=Buffer.from(encode({nonce:assessment,grant,...extra}))
  return authenticate(p,manifest,assessment,payload,sign(null,payload,privateKey),pin)
}
assert.equal(authorize({permission}).permission,permission)
assert.throws(()=>authorize({}))
assert.throws(()=>authorize({permission:'other'}))
console.log('PASS machine holds, overlays, correction retention, stale and protected refusal, scoped owner signature')
export {p,graph,row,bytes,permission,grant,next}

// A published ancestor can have a separate draft, but is never submitted
// implicitly. A real hold or changing the path invalidates the signed value.
{
  const sector=graph.get(sectorId)
  const draft={...sector,pendingUpdate:{contribution:claim,requestId:randomUUID()},pendingCorrections:{name:'Private'}}
  const scope=new Map(graph).set(sectorId,draft)
  const originalDraft=encode(draft)
  const inspect=reviewEvidence(scope,id,sectorId,original,row,core)
  assert.equal(inspect.ancestors[0].status,'PROTECTED_DRAFT')
  assert(!encode(inspect.ancestors).includes('Private'))
  assert.throws(()=>revise(scope,p,core,origins),/binding changed/)
  const finding=hash(encode([assessment,inspect.value]))
  const plan={...p.plan,actions:[{...p.plan.actions[0],finding}]}
  const reviewed=packet(Buffer.from(encode({...p,plan,review:hash(encode(plan)),edits:[{...p.edits[0],finding,value:inspect.value}]})))
  assert.deepEqual([...revise(scope,reviewed,core,origins).keys()],[id])
  assert.equal(encode(scope.get(sectorId)),originalDraft)
  assert.throws(()=>reviewEvidence(scope,sectorId,sectorId,original,row,core),/human draft/)
  for(const delta of [{reviewHold:{requestId:decision}},{pendingCompletion:{}},{record:{...draft.record,review:'PENDING'}},
    {record:{...draft.record,revision:draft.record.revision+1}},{pendingUpdate:undefined}]){
    assert.throws(()=>revise(new Map(scope).set(sectorId,{...draft,...delta}),reviewed,core,origins))
  }
}

{
  const previous={...row,origin:1}
  const decision=randomUUID(),mutation=randomUUID()
  const claim2={...claim,revision:2}
  const replacement={...delivery,idempotencyKey:mutation,assembly:{...delivery.assembly,id:decision},records:[{...delivery.records[0],revision:2}]}
  const digest=hash(encode(replacement))
  const renewed={...row,held:false,decision,mutation,payload:replacement,claim:claim2,digest,head:digest,
    proof:{...proof,assemblyId:decision,idempotencyKey:mutation,payloadSha256:digest},renewal:previous,origin:3}
  const shell=core.stashPendingUpdate({...next,record:{...next.record,stage:'DEVELOPMENT_STARTED'},contributions:[{...claim,withdrawn:true}]},claim2,decision)
  const inspect=(evidence,state=shell)=>reviewEvidence(new Map(graph).set(id,state),id,sectorId,original,evidence,core)
  const result=inspect(renewed)
  assert.equal(result.next.record.stage,'DEVELOPMENT_ADVANCED')
  assert.equal(result.predecessor.delivery,previous.mutation)
  assert(result.changedFields.includes('stage'))
  assert.throws(()=>inspect({...renewed,renewal:null}),/protected stage/)
  for(const patch of [{source:randomUUID()},{decision},{proof:{...proof,payloadSha256:digest}},
    {payload:{...delivery,approvals:[{kind:'HUMAN'}]}},{payload:{...delivery,records:[{...delivery.records[0],fields:{...fields,name:'Other'}}]}}])
    assert.throws(()=>inspect({...renewed,renewal:{...previous,...patch}}))
  assert.throws(()=>inspect(renewed,{...shell,pendingCorrections:{name:'Private'}}))
  const kept=inspect(renewed,{...shell,corrections:{stage:'DEVELOPMENT_STARTED'}})
  assert.equal(kept.next.record.stage,'DEVELOPMENT_STARTED')
  assert.deepEqual(kept.next.corrections,{stage:'DEVELOPMENT_STARTED'})
  assert(!kept.changedFields.includes('stage'))
  assert.throws(()=>inspect(renewed,{...shell,reviewHold:{requestId:decision}}))
}
console.log('PASS isolated ancestor draft, changed scope, explicit holds and sealed overlay succession')
