// Same isolated owner fixture layout as guide-review-transaction-check.
// Start with an empty review_fixture database and empty private tmpfs mounts.
import assert from 'node:assert/strict'
import {createHash,generateKeyPairSync,randomUUID,sign,verify} from 'node:crypto'
import {readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {execFile,execFileSync} from 'node:child_process'
import {promisify} from 'node:util'
import pg from 'pg'
import * as core from '../dist/climbing/record-state.js'
import {declineScopeSQL,reviewSQL,declineEvidence,inspectReview,revise,packet} from './guide-revision.mjs'
import {graph,row,p,grant,permission} from './guide-review-check.mjs'

const connectionString='postgresql://postgres@127.0.0.1/review_fixture'
const hash=v=>createHash('sha256').update(core.canonicalValue(v)).digest('hex')
const db=new pg.Client({connectionString})
await db.connect()
const query=async(sql,args)=>(await db.query(sql,args)).rows
const snapshot=()=>query('SELECT id,revision,state FROM climbing.records ORDER BY id')
const {id,mutation,source,decision,claim}=row,sector=p.plan.sectorId,actor='service:rockingest'
const leaf=randomUUID(),sibling=randomUUID(),asset=randomUUID()
const legacy={...claim,key:'climbing_ingest:'+source+':'+randomUUID()}
const retained={...claim,key:'guide_index:'+id}
const base=core.newSourceRecord(id,retained)
base.contributions.push(legacy)
base.record.revision=1
graph.set(id,base)
const areaId=graph.get(sector).record.parentId
const climb={schemaVersion:1,sectorId:sector,areaId,regionId:graph.get(areaId).record.parentId,ownership:'ROCK',
  rockId:id,routeId:null,omissions:[],drawings:[{photoId:asset,photoSha256:hash(asset),points:[{x:0,y:0},{x:1,y:1}]}],processing:[]}
const accepted=core.newSourceRecord(leaf,{...claim,key:'guide_index:'+leaf,fields:{...claim.fields,kind:'PROBLEM',parentId:id,climb}})
graph.set(leaf,accepted)
const other={...claim,key:'guide_index:'+sibling}
const draft=core.stashPendingUpdate(core.newSourceRecord(sibling,other),{...other,revision:2},randomUUID())
draft.pendingCorrections={name:'private draft'}
graph.set(sibling,draft)
const pending={...claim,revision:3,fields:{...claim.fields,description:'synthetic proposal'}}
const first=randomUUID(),priorKey=randomUUID()
const predecessor=core.stashPendingUpdate({...base,contributions:[retained,{...legacy,withdrawn:true,revision:2}]},
  {...pending,revision:2},first)
predecessor.record={...core.resolveRecordState(predecessor),revision:2}
const proposed=core.stashPendingUpdate(predecessor,pending,decision)
proposed.record={...predecessor.record,revision:3}
const photo={id:asset,kind:'PHOTO',provider:'ROCKDEV',assetId:asset,revision:1,problemIds:[leaf],
  sha256:hash(asset),mimeType:'image/jpeg',byteSize:123,status:'READY'}
const shown={...proposed,providerMedia:[{provider:'ROCKDEV',placeId:id,revision:'1',assetIds:[asset],media:[photo]}]}
shown.record={...core.resolveRecordState(shown),revision:4}
const current={...shown,corrections:{media:shown.record.media},record:{...shown.record,revision:5}}
const scope=async()=> (await query(declineScopeSQL,[id]))[0].scope
const origin=async()=> (await query(reviewSQL,[[id]]))[0]
const change=async(state,writer,op,key,request)=>{
  await query('INSERT INTO climbing.changes(record_id,revision,state,operation,actor,decision_id,mutation_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [id,state.record.revision,state,op,writer,key,request])
  await query('UPDATE climbing.records SET state=$2,revision=$3 WHERE id=$1',[id,state,state.record.revision])
}
let server
try{
  await query('CREATE EXTENSION postgis')
  for(const name of readdirSync('/schema').filter(n=>/^\d+_.*\.sql$/.test(n)).sort())
    await query(readFileSync('/schema/'+name,'utf8'))
  await query('UPDATE climbing.contract_activation SET active=true WHERE version=2')
  await query('BEGIN')
  for(const [key,state] of graph){
    state.record.revision=1
    await query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[key,state])
    await query("INSERT INTO climbing.changes(record_id,revision,state,operation,actor,decision_id,mutation_id) VALUES($1,1,$2,'CREATE',$3,$4,$5)",
      [key,state,actor,randomUUID(),randomUUID()])
  }
  await query("INSERT INTO climbing.review_receipts VALUES($1,1,$2,$3,$4,'[]',now())",
    [leaf,randomUUID(),actor,accepted.contributions[0].key])
  const input={id,revision:3,evidenceIds:pending.claimIds,fields:pending.fields,replaces:[]}
  const payload={...row.payload,revision:2,climbId:leaf,records:[input]}
  const prior={...payload,revision:1,revisionId:randomUUID(),idempotencyKey:priorKey,
    assembly:{...payload.assembly,id:first},records:[{...input,revision:2,replaces:[{key:legacy.key,revision:1}]}]}
  const deliveries=[prior,payload].map(payload=>({payload,proof:{...row.proof,payloadSha256:hash(payload),
    idempotencyKey:payload.idempotencyKey,assemblyId:payload.assembly.id}}))
  const {proof}=deliveries[1]
  for(const {payload,proof} of deliveries){
    const {idempotencyKey,revision,revisionId}=payload
    await query('INSERT INTO climbing.climb_deliveries(id,idempotency_key,source_id,climb_id,revision,revision_id,payload_sha256,payload,proof,receipt) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [randomUUID(),idempotencyKey,source,leaf,revision,revisionId,hash(payload),payload,proof,
        {contract:'rocksuite.climb-receipt.v1',payloadSha256:hash(payload),idempotencyKey,revisionId}])
  }
  await query("INSERT INTO climbing.climb_heads VALUES($1,$2,2,$3,'UPSERT',$4)",[source,leaf,payload.revisionId,[sector,id]])
  await change(predecessor,actor,'CLIMB_DELIVERY',first,priorKey)
  await change(proposed,actor,'CLIMB_DELIVERY',decision,mutation)
  const provider='service:media:ROCKDEV',key=randomUUID()
  await query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response) VALUES($1,$2,$3,$4)',
    [provider,key,hash(key),{record:shown.record}])
  await change(shown,provider,'MEDIA','provider:'+hash(key),key)
  const request=randomUUID(),token=randomUUID(),actions=[{recordId:id,revision:4}]
  await query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
    [actor,request,hash(request),{actions,payloadSha256:hash(request)},
      {p:{plan:{actions}},grant:{...grant,request,id:token,manifest:hash(request)}}])
  await change(current,actor,'EDIT',token,request)
  await query('COMMIT')
  const before=await snapshot(),states=new Map(before.map(x=>[x.id,core.RecordStateSchema.parse(x.state)]))
  const history={...await origin(),scope:await scope()}
  const inspect=(h=history,g=states)=>inspectReview(g,{id,revision:5},sector,p.original,h,core)
  const result=inspect()
  assert(!result.eligible&&result.audit?.revision===4,result.reason+' '+result.decline?.reason)
  assert(result.decline?.eligible,result.decline?.reason)
  assert(!JSON.stringify(result).includes('private draft'))
  assert(result.decline.scope.members.some(m=>m.id===sibling&&m.status==='PROTECTED_DRAFT'))
  assert.equal(result.decline.predecessor.delivery,priorKey)
  assert.equal(result.decline.scope.deliveries,2)
  const {value}=result.decline
  const assessment=hash('assessment'),finding=hash([assessment,value])
  const plan={...p.plan,actions:[{recordId:id,revision:5,decision:'decline',finding}]}
  const body={...p,plan,review:hash(plan),edits:[{field:'declineReview',assessment,value,finding}]}
  const bytes=Buffer.from(core.canonicalValue(body))
  const project=(h=history,b=body)=>revise(states,b,core,new Map([[id,h]]))
  assert.equal(hash(project(history,packet(bytes)).get(id)),value.after)
  if(process.env.CHECK_RESIDENT_PROJECTOR){
    const projectSite=doc=>JSON.parse(execFileSync(process.execPath,['/proof/project.mjs'],{
      timeout:30000,input:core.canonicalValue([[doc],[...states.values()],false,[],{},[history]])}))
    const inspected=projectSite({original:p.original,sectorId:sector,inspectionId:randomUUID(),inspectReview:[{id,revision:5}]})
    assert.deepEqual(inspected.targets[0].decline.value,value)
    const [preview]=projectSite(body).rows
    assert.deepEqual(preview.declined,value)
    assert.deepEqual(preview.dependencies,history.scope)
    assert(!preview.acceptedRequest)
  }
  for(const delta of [{separable:false},{source:randomUUID()},{head:hash('new')},{claim:{...pending,markedReview:{}}},
    {proof:{...proof,payloadSha256:hash('bad')}},{payload:{...payload,approvals:[{kind:'HUMAN'}]}},
    {payload:{...payload,records:[{...payload.records[0],replaces:[{key:'old'}]}]}},
    {scope:{...history.scope,seal:hash('drift')}}])
    assert.throws(()=>project({...history,...delta}))
  for(const change of [{replaces:[{key:'old',revision:1}]},{referenceRevision:1},{assertedFields:['name']}]){
    const modified={...payload,records:[{...payload.records[0],...change}]}
    const digest=hash(modified)
    const attempt={...history,payload:modified,digest,head:digest,proof:{...proof,payloadSha256:digest}}
    assert(!inspect(attempt).decline.eligible)
  }
  for(const delta of [{reviewHold:{requestId:decision}},{createdByHuman:true},{pendingCorrections:{}},
    {pendingCompletion:{}},{confirmations:[]},{contributions:[legacy]},{pendingUpdate:{...current.pendingUpdate,requestId:randomUUID()}}]){
    const target=new Map(states).set(id,{...current,...delta})
    assert.throws(()=>declineEvidence(target,id,sector,p.original,history))
    assert(!inspect(history,target).decline?.value)
  }
  // An intervening event cannot disappear behind a later restored overlay.
  for(const delta of [{pendingCorrections:{name:'protected'}},{pendingUpdate:proposed.pendingUpdate,reviewHold:{requestId:decision}},
    {pendingUpdate:{...proposed.pendingUpdate,requestId:randomUUID()}},{corrections:{name:'protected'}}]){
    await query('BEGIN')
    for(const revision of [6,7]){
      const mediaKey=randomUUID(),record={...current.record,revision}
      await query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response) VALUES($1,$2,$3,$4)',
        [provider,mediaKey,hash(mediaKey),{record}])
      await change({...current,...(revision===6?delta:{}),record},provider,'MEDIA','provider:'+hash(mediaKey),mediaKey)
    }
    assert.equal((await origin()).separable,false)
    await query('ROLLBACK')
  }
  const {publicKey,privateKey}=generateKeyPairSync('ed25519')
  const write=(file,data)=>writeFileSync(file,data,{flag:'wx'})
  write('/review/revision.json',bytes)
  write('/run/secrets/api-database-url',connectionString)
  write('/run/secrets/guide-authority.pub',Buffer.from(publicKey.export({format:'jwk'}).x,'base64url').toString('base64'))
  const exact={...grant,manifest:hash(body),expires:Math.floor(Date.now()/1000)+180}
  let authority=permission
  server=createServer((req,res)=>{
    const nonce=/^\/verify\/([0-9a-f]{64})$/.exec(req.url)?.[1]
    if(!nonce){res.writeHead(403);res.end();return}
    const answer=Buffer.from(core.canonicalValue({nonce,permission:authority,grant:exact}))
    res.setHeader('x-topomare-grant-signature',sign(null,answer,privateKey).toString('base64'))
    res.end(answer)
  })
  await new Promise(resolve=>server.listen('/authority/verify.sock',resolve))
  const run=async(mode,seal='')=>JSON.parse((await promisify(execFile)(process.execPath,['ops/guide-revision.mjs'],
    {timeout:30000,env:{GUIDE_ACTION:mode,GUIDE_REHEARSAL_SHA256:seal}})).stdout)
  await assert.rejects(run('rehearse-machine'),/delivery-review/)
  authority='rockingest.delivery-review.decline.v1'
  const rehearsal=await run('rehearse-machine')
  assert.deepEqual(await snapshot(),before)
  await assert.rejects(run('publish-machine','0'.repeat(64)),/AssertionError/)
  assert.deepEqual(await snapshot(),before)
  // Change only a sibling's protected state. An unchanged target is insufficient.
  const replaceDraft=state=>query('UPDATE climbing.records SET state=$2 WHERE id=$1',[sibling,state])
  await replaceDraft({...draft,pendingCorrections:{name:'another'}})
  await assert.rejects(run('publish-machine',rehearsal.after),/Decline evidence changed/)
  await replaceDraft(draft)
  await query(`CREATE FUNCTION climbing.fixture_drift() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN UPDATE climbing.records SET state=state-'pendingCorrections' WHERE id='${sibling}'; RETURN NEW; END $$;
    CREATE TRIGGER drift AFTER INSERT ON climbing.mutations FOR EACH ROW EXECUTE FUNCTION climbing.fixture_drift()`)
  await assert.rejects(run('publish-machine',rehearsal.after),/Protected dependency/)
  await query('DROP TRIGGER drift ON climbing.mutations')
  assert.deepEqual(await snapshot(),before)
  assert.equal((await query('SELECT 1 FROM climbing.mutations WHERE mutation_id=$1',[body.request])).length,0)
  assert.equal((await run('publish-machine',rehearsal.after)).after,rehearsal.after)
  assert.deepEqual((await run('lookup')).declined,{...value,assessment,permission:authority})
  const after=await snapshot()
  assert.deepEqual(after.filter(x=>x.id!==id),before.filter(x=>x.id!==id))
  const {pendingUpdate,...kept}=current
  assert.deepEqual(after.find(x=>x.id===id).state,{...kept,record:{...current.record,revision:6}})
  assert.deepEqual(await scope(),history.scope)
  assert.deepEqual(await query('SELECT record_id FROM climbing.review_receipts'),[{record_id:leaf}])
  assert.deepEqual(await query('SELECT payload,proof FROM climbing.climb_deliveries ORDER BY revision'),deliveries)
  assert.deepEqual((await query('SELECT state FROM climbing.changes WHERE record_id=$1 AND revision=3',[id]))[0].state,proposed)
  const [stored]=await query('SELECT request FROM climbing.mutations WHERE mutation_id=$1',[body.request])
  assert.deepEqual(stored.request.p,body)
  assert.deepEqual(stored.request.grant,{...exact,permission:authority})
  const signed=stored.request.dispositionProof,answer=Buffer.from(signed.body,'base64')
  assert(verify(null,answer,publicKey,Buffer.from(signed.signature,'base64')))
  assert.deepEqual(JSON.parse(answer).grant,exact)
  assert.equal(JSON.parse(answer).permission,authority)
  console.log('PASS signed decline, protected history, draft, accepted leaf, trace, scope drift, late rollback and immutable lookup')
}finally{server?.close();await db.end()}
