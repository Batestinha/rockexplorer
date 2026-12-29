// Disposable, networkless owner + PostGIS fixture only. All three writable
// mounts are empty tmpfs. The test verifier signs one synthetic manifest.
import {createHash,generateKeyPairSync,randomUUID,sign} from 'node:crypto'
import {createServer} from 'node:http'
import {readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import assert from 'node:assert/strict'
import pg from 'pg'
import * as core from '../dist/climbing/record-state.js'
import {reviewSQL,reviewEvidence} from './guide-revision.mjs'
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
      [key,state.record.revision,state,actor,key===id?row.decision:randomUUID(),key===id?row.mutation:randomUUID()])
  }
  const {source,mutation,digest,payload,proof}=row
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
  console.log('PASS locked projection, late rollback, exact approval, protected draft, immutable receipt and lookup')
}finally{server?.close();await db.end()}
