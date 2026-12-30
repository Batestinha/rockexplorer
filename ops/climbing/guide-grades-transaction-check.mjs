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
import {gradeDeliverySQL,routeGradeSQL,gradeBinding} from './guide-revision.mjs'
const route=process.env.TEST_ROUTE==='1'
const {graph,row,p,grant,proof,payload,mutation,decision,clear}=await import(
  route?'./guide-route-grades-check.mjs':'./guide-grades-check.mjs')

const connectionString='postgresql://postgres@127.0.0.1/review_fixture'
const hash=v=>createHash('sha256').update(core.canonicalValue(v)).digest('hex')
const db=new pg.Client({connectionString})
await db.connect()
const {publicKey,privateKey}=generateKeyPairSync('ed25519')
const write=(file,bytes)=>writeFileSync(file,bytes,{flag:'wx'})
const id=row.id,sector=p.plan.sectorId
const actor='service:rockingest'
const query=async(sql,args)=>(await db.query(sql,args)).rows
const snapshot=async()=>query('SELECT id,revision,state FROM climbing.records ORDER BY id')
let server
try{
  await query('CREATE EXTENSION IF NOT EXISTS postgis')
  for(const name of readdirSync('/schema').filter(n=>/^\d+_.*\.sql$/.test(n)).sort())
    await query(readFileSync('/schema/'+name,'utf8'))
  await query('UPDATE climbing.contract_activation SET active=true WHERE version=2')
  for(const [key,state] of graph){
    await query('INSERT INTO climbing.records(id,revision,state) VALUES($1,$2,$3)',[key,state.record.revision,state])
    await query("INSERT INTO climbing.changes(record_id,revision,state,operation,actor,decision_id,mutation_id) VALUES($1,$2,$3,'CREATE',$4,$5,$6)",
      [key,state.record.revision,state,actor,key===id?decision:randomUUID(),key===id?mutation:randomUUID()])
  }
  const {source,delivery:digest}=row
  await query('INSERT INTO climbing.climb_deliveries(id,idempotency_key,source_id,climb_id,revision,revision_id,payload_sha256,payload,proof,receipt) VALUES($1,$2,$3,$4,1,$5,$6,$7,$8,$9)',
    [randomUUID(),mutation,source,id,payload.revisionId,digest,payload,proof,{contract:'rocksuite.climb-receipt.v1',payloadSha256:digest,idempotencyKey:mutation,revisionId:payload.revisionId}])
  await query("INSERT INTO climbing.climb_heads VALUES($1,$2,1,$3,'UPSERT',$4)",[source,id,payload.revisionId,[sector]])
  const before=await snapshot()
  const scope=new Map(before.map(x=>[x.id,core.RecordStateSchema.parse(x.state)]))
  const delivery=async()=>(await query(route?routeGradeSQL:gradeDeliverySQL,[source,[id]])).map(
    v=>route?{...v,capture:row.capture}:v)
  const [head]=await delivery()
  assert.deepEqual(gradeBinding(scope,id,1,source,p.original,head),p.edits[0].value.legacy)
  await query("UPDATE climbing.climb_heads SET operation='WITHDRAW' WHERE climb_id=$1",[id])
  assert.deepEqual(await delivery(),[])
  await query("UPDATE climbing.climb_heads SET operation='UPSERT' WHERE climb_id=$1",[id])
  if(route&&process.env.CHECK_RESIDENT_PROJECTOR){
    const project=doc=>JSON.parse(execFileSync(process.execPath,['/proof/project.mjs'],{
      input:core.canonicalValue([[doc],before.map(r=>r.state),false,[],{[id]:head}])}))
    const inspected=project({original:p.original,inspect:[{id,revision:1,inspectionId:randomUUID(),gradeSourceId:source}]})
    assert.equal(inspected.readOnly,true)
    assert.deepEqual(inspected.targets[0].legacy,p.edits[0].value.legacy)
    const result=project(p).rows[0]
    assert.equal(result.after,hash(clear))
    assert.equal(result.ropedFacts.printedLabel,clear.record.printedLabel)
    assert.deepEqual(result.ropedFacts.gradeReadings,clear.record.information.gradeReadings)
    console.log('PASS read-only grade inspection, projector, label and readings readback')
  }
  const packet=p
  write('/review/revision.json',core.canonicalValue(packet))
  write('/run/secrets/api-database-url',connectionString)
  write('/run/secrets/guide-authority.pub',Buffer.from(publicKey.export({format:'jwk'}).x,'base64url').toString('base64'))
  const exact={...grant,manifest:hash(packet),expires:Math.floor(Date.now()/1000)+180}
  server=createServer((req,res)=>{
    const match=/^\/verify\/([0-9a-f]{64})$/.exec(req.url)
    if(!match){res.writeHead(403);res.end();return}
    const body=Buffer.from(core.canonicalValue({nonce:match[1],grant:exact}))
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
  assert.deepEqual(result.actions,p.plan.actions)
  const after=await snapshot()
  assert.deepEqual(after.filter(x=>x.id!==id),before.filter(x=>x.id!==id))
  const actual=after.find(x=>x.id===id).state
  assert.deepEqual(actual,clear)
  const [again]=await delivery()
  assert.equal(again.amended,true)
  assert.equal(gradeBinding(scope.set(id,actual),id,2,source,p.original,again).claimRevision,2)
  assert.equal((await query('SELECT 1 FROM climbing.changes WHERE record_id=$1',[id])).length,2)
  assert.deepEqual((await query('SELECT payload FROM climbing.climb_deliveries'))[0].payload,payload)
  console.log('PASS locked grade rehearsal, late rollback, isolated commit, unchanged ancestors and delivery, receipt and follow-up')
}finally{server?.close();await db.end()}
