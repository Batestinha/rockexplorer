// Fixed owner-side entry point. Return only the Valhalla comparison, never
// an authored trail, network shard, provider credential or raw database row.
import assert from 'node:assert/strict'
import {readFileSync as read} from 'node:fs'
import pg from 'pg'
import {approachNetworkFromEnvironment} from '../services/climbing-api/dist/approach-network-client.js'
import {ApproachEvidenceLedger} from '../services/climbing-api/dist/approach-ledger.js'

const pool=new pg.Pool({connectionString:read('/run/secrets/api-database-url','utf8').trim(),max:1,
  options:'-c statement_timeout=6000 -c lock_timeout=1500 -c jit=off'})
try{
  const ledger=new ApproachEvidenceLedger(pool)
  const network=await approachNetworkFromEnvironment(async(name,max)=>{
    const data=read(process.env[name],'utf8').trim()
    assert(Buffer.byteLength(data)<=max)
    return data
  },()=>{},ledger)
  assert(network,'Walking network unavailable')
  const body=read(0)
  assert(body.length<=2**20)
  const input=JSON.parse(body),{sourceId,requestId,trace,proofs}=input
  if(proofs){
    assert.deepEqual(input,{sourceId,proofs})
    assert(Array.isArray(proofs)&&proofs.length>0&&proofs.length<=128&&proofs.every(s=>/^[a-f0-9]{64}$/.test(s)))
    const rows=await ledger.find(proofs)
    for(const key of new Set(proofs)){
      const row=rows.get(key)
      assert(row?.sourceId===sourceId&&row.coverage==='INSIDE'&&row.trace&&row.graphSha256&&
        await network.isCurrent(row.request,row.network?.binding??null,row.graphSha256),'Comparison missing or stale')
    }
    console.log(JSON.stringify({current:true}))
  }else{
    assert.deepEqual(input,{sourceId,requestId,trace})
    const {proofSha256,graphSha256,coverage,trace:result}=await network.evidence(sourceId,
      {requestId,point:trace[0],trace},{record:process.argv[2]!=='--dry-run'})
    console.log(JSON.stringify({proofSha256,graphSha256,coverage,result}))
  }
}catch(e){
  console.error('Comparison failed',/^[a-z_]+$/.test(e.code)?e.code:'invalid_request_or_stale_graph')
  process.exitCode=1
}finally{await pool.end()}
