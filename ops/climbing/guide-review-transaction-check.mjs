// Disposable, networkless owner + PostGIS fixture only. All three writable
// mounts are empty tmpfs. The test verifier signs one synthetic manifest.
import {createHash,generateKeyPairSync,randomUUID,sign} from 'node:crypto'
import {createServer} from 'node:http'
import {readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {execFile,execFileSync} from 'node:child_process'
import {promisify} from 'node:util'
import assert from 'node:assert/strict'
import pg from 'pg'
import * as core from '../dist/climbing/record-state.js'
import {reviewSQL,reviewEvidence,inspectReview} from './guide-revision.mjs'
import {graph,row,p,grant,permission} from './guide-review-check.mjs'

const connectionString='postgresql://postgres@127.0.0.1/review_fixture'
const hash=v=>createHash('sha256').update(core.canonicalValue(v)).digest('hex')
const db=new pg.Client({connectionString})
await db.connect()
const {publicKey,privateKey}=generateKeyPairSync('ed25519')
const write=(file,bytes)=>writeFileSync(file,bytes,{flag:'wx'})
const id=row.id,sector=p.plan.sectorId
const fixture=graph.get(sector)
const draft={...fixture,pendingUpdate:{contribution:{...fixture.contributions[0],revision:2},requestId:randomUUID()},pendingCorrections:{name:'Protected draft'}}
graph.set(sector,draft)
// Signed leaf approval with a separate pending formation and protected sector.
const rock=randomUUID(),areaId=fixture.record.parentId,regionId=graph.get(areaId).record.parentId
const base={...row.claim,key:'rocksuite:'+row.source+':'+rock}
const update={...base,revision:2,fields:{...base.fields,description:'Pending parent'}}
const parent=core.stashPendingUpdate(core.newSourceRecord(rock,base),update,row.decision)
parent.providerMedia=[{provider:'ROCKDEV',placeId:rock,revision:'1',assetIds:[],media:[]}]
parent.record={...core.resolveRecordState(parent),revision:1}
graph.delete(id) // Reinsert the leaf after its parent for the ancestry constraint.
graph.set(rock,parent)
const leaf={...row.claim,fields:{...row.claim.fields,kind:'PROBLEM',parentId:rock,climb:{
  schemaVersion:1,sectorId:sector,areaId,regionId,ownership:'ROCK',rockId:rock,routeId:null,omissions:[],drawings:[],processing:[]}}}
const target=core.withReviewHold(core.newSourceRecord(id,leaf),{requestId:row.decision})
target.record.revision=1
graph.set(id,target)
const actor='service:rockingest'
const query=async(sql,args)=>(await db.query(sql,args)).rows
const snapshot=async()=>query('SELECT id,revision,state FROM climbing.records ORDER BY id')
let server
try{
  await query('CREATE EXTENSION postgis')
  for(const name of readdirSync('/schema').filter(n=>/^\d+_.*\.sql$/.test(n)).sort())
    await query(readFileSync('/schema/'+name,'utf8'))
  await query('UPDATE climbing.contract_activation SET active=true WHERE version=2')
  for(const [key,state] of graph){
    await query('INSERT INTO climbing.records(id,revision,state) VALUES($1,$2,$3)',[key,state.record.revision,state])
    await query("INSERT INTO climbing.changes(record_id,revision,state,operation,actor,decision_id,mutation_id) VALUES($1,$2,$3,'CREATE',$4,$5,$6)",
      [key,state.record.revision,state,actor,[id,rock].includes(key)?row.decision:randomUUID(),[id,rock].includes(key)?row.mutation:randomUUID()])
  }
  const {source,mutation}=row
  const payload={...row.payload,records:[{...row.payload.records[0],fields:leaf.fields},
    {id:rock,revision:2,evidenceIds:update.claimIds,fields:update.fields}]}
  const digest=hash(payload),proof={...row.proof,payloadSha256:digest}
  await query('INSERT INTO climbing.climb_deliveries(id,idempotency_key,source_id,climb_id,revision,revision_id,payload_sha256,payload,proof,receipt) VALUES($1,$2,$3,$4,1,$5,$6,$7,$8,$9)',
    [randomUUID(),mutation,source,id,payload.revisionId,digest,payload,proof,{contract:'rocksuite.climb-receipt.v1',payloadSha256:digest,idempotencyKey:mutation,revisionId:payload.revisionId}])
  await query("INSERT INTO climbing.climb_heads VALUES($1,$2,1,$3,'UPSERT',$4)",[source,id,payload.revisionId,[sector]])
  const before=await snapshot()
  const scope=new Map(before.map(x=>[x.id,core.RecordStateSchema.parse(x.state)]))
  const [delivery]=await query(reviewSQL,[[id]])
  const {value}=reviewEvidence(scope,id,sector,p.original,delivery,core)
  const finding=hash([p.edits[0].assessment,value])
  const plan={...p.plan,actions:[{...p.plan.actions[0],finding}]}
  const packet={...p,plan,review:hash(plan),edits:[{...p.edits[0],value,finding}]}
  write('/review/revision.json',core.canonicalValue(packet))
  write('/run/secrets/api-database-url',connectionString)
  write('/run/secrets/guide-authority.pub',Buffer.from(publicKey.export({format:'jwk'}).x,'base64url').toString('base64'))
  const exact={...grant,manifest:hash(packet),expires:Math.floor(Date.now()/1000)+180}
  server=createServer((req,res)=>{
    const match=/^\/verify\/([0-9a-f]{64})$/.exec(req.url)
    if(!match){res.writeHead(403);res.end();return}
    const body=Buffer.from(core.canonicalValue({nonce:match[1],permission,grant:exact}))
    res.setHeader('x-topomare-grant-signature',sign(null,body,privateKey).toString('base64'))
    res.end(body)
  })
  await new Promise(resolve=>server.listen('/authority/verify.sock',resolve))
  const run=async(mode,seal='')=>JSON.parse((await promisify(execFile)(process.execPath,['ops/guide-revision.mjs'],
    {timeout:30000,env:{GUIDE_ACTION:mode,GUIDE_REHEARSAL_SHA256:seal}})).stdout)
  const preview=await run('rehearse-machine')
  assert.deepEqual(await snapshot(),before)
  await assert.rejects(run('publish-machine','0'.repeat(64)))
  assert.deepEqual(await snapshot(),before)
  assert.equal((await query('SELECT 1 FROM climbing.review_receipts')).length,0)
  assert.equal((await run('publish-machine',preview.after)).after,preview.after)
  const result=await run('lookup')
  assert.deepEqual(result.actions,plan.actions)
  const after=await snapshot()
  assert.deepEqual(after.filter(x=>x.id!==id),before.filter(x=>x.id!==id))
  assert.equal(hash(after.find(x=>x.id===id).state),value.after)
  assert.deepEqual(await query('SELECT record_id,actor_id,request_id FROM climbing.review_receipts'),[{record_id:id,actor_id:actor,request_id:row.decision}])
  assert.equal((await query('SELECT 1 FROM climbing.changes WHERE record_id=$1',[id])).length,2)
  // A new connection sees the actual committed state and every later
  // separately committed provider event, independently of the rehearsal.
  const reader=new pg.Client({connectionString})
  await reader.connect()
  try{
    await reader.query('SET default_transaction_read_only=on')
    async function inspect(){
      const states=(await reader.query('SELECT state FROM climbing.records')).rows.map(r=>r.state)
      const current=new Map(states.map(s=>[s.record.id,core.RecordStateSchema.parse(s)]))
      assert.deepEqual(current.get(sector),draft)
      assert.equal(current.get(id).reviewHold,undefined)
      assert.deepEqual(current.get(rock).pendingUpdate,parent.pendingUpdate)
      const rows=(await reader.query(reviewSQL,[[rock]])).rows
      assert.equal(rows.length,1)
      const ref={id:rock,revision:current.get(rock).record.revision}
      const audit=inspectReview(current,ref,sector,p.original,rows[0],core)
      assert.equal(inspectReview(current,{...ref,revision:ref.revision+1},sector,p.original,rows[0],core).eligible,false)
      assert.equal(inspectReview(current,ref,sector,'0'.repeat(64),rows[0],core).audit,undefined)
      assert.equal(inspectReview(current,ref,randomUUID(),p.original,rows[0],core).audit,undefined)
      if(!audit.eligible)assert.throws(()=>reviewEvidence(current,rock,sector,p.original,rows[0],core))
      if(process.env.CHECK_RESIDENT_PROJECTOR){
        const doc={original:p.original,sectorId:sector,inspectionId:randomUUID(),inspectReview:[ref]}
        const result=JSON.parse(execFileSync(process.execPath,['/proof/project.mjs'],{
          input:core.canonicalValue([[doc],states,false,[],{},rows])}))
        assert.deepEqual(result,JSON.parse(JSON.stringify({readOnly:true,targets:[audit]})))
      }
      return audit
    }
    const asset=randomUUID()
    const media={id:asset,kind:'PHOTO',provider:'ROCKDEV',assetId:asset,revision:1,problemIds:[],
      sha256:hash(asset),mimeType:'image/jpeg',byteSize:123,status:'READY'}
    async function refresh(revision,visible=false){
      const images=visible?[media]:[]
      const state={...parent,providerMedia:[{provider:'ROCKDEV',placeId:rock,revision:String(revision),
        assetIds:visible?[asset]:[],media:images}]}
      const record={...core.resolveRecordState(state),revision}
      state.record=record
      const writer='service:media:ROCKDEV',key=randomUUID()
      await query('BEGIN')
      await query("INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response) VALUES($1,$2,$3,$4)",
        [writer,key,hash(key),{record}])
      await query("INSERT INTO climbing.changes(record_id,revision,state,operation,actor,decision_id,mutation_id) VALUES($1,$2,$3,'MEDIA',$4,$5,$6)",
        [rock,revision,state,writer,'provider:'+hash(key),key])
      await query('UPDATE climbing.records SET state=$2,revision=$3 WHERE id=$1',[rock,state,revision])
      await query('COMMIT')
    }
    assert.equal((await inspect()).eligible,true)
    for(const n of [2,3]){
      await refresh(n)
      const refreshed=await inspect()
      assert.equal(refreshed.eligible,true,refreshed.reason)
      assert.equal(refreshed.audit.status,'INTACT')
    }
    for(const n of [4,5]){
      await refresh(n,true)
      const blocked=await inspect()
      assert.equal(blocked.eligible,false)
      assert.equal(blocked.audit.revision,4)
      assert.equal(blocked.audit.delta.media,true)
      assert.equal(blocked.audit.delta.presentation,true)
      assert.equal(blocked.audit.delta.overlay,false)
      assert.equal(blocked.audit.delta.providerRefreshOnly,false)
      assert(!('value' in blocked||'fields' in blocked||JSON.stringify(blocked).includes('Pending parent')))
    }
    await refresh(7,true)
    assert.deepEqual((await inspect()).audit,{status:'INCOMPLETE'})
    assert.equal((await query('SELECT 1 FROM climbing.review_receipts')).length,1)
    console.log('PASS independent readback, provider-only refresh, intervening media, later refresh, gap and withheld draft')
  }finally{await reader.end()}
  console.log('PASS locked projection, late rollback, exact approval, protected draft, immutable receipt and lookup')
}finally{server?.close();await db.end()}
