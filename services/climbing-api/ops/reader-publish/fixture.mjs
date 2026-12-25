
// Concatenate after owner.mjs in an isolated, networkless owner container.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
const pool=new pg.Pool({host:'/var/run/postgresql',database:'postgres',user:'postgres',max:2})
const store=new ClimbingStore(pool)
const index=new Map()
const authority={verifyReference:async(_,x)=>({authorizationId:x.authorizationId,actorId:x.approvingUserId})}
const deps={pool,store,authority,index}
const seed=randomUUID()
const wrap=entry=>{
  const payload=JSON.stringify(entry)
  return {payload,grant:{schemaVersion:1,contract:'platform.approved-delivery.v1',
     applicationKey:'climbing-ingest',destination:'rockdb',payloadSha256:sha(payload),
     approvingUserId:randomUUID(),id:randomUUID(),idempotencyKey:entry.idempotencyKey}}
}
try{
  for(const kind of ['PROBLEM','ROUTE']){
    const p={entry:'fixture/'+kind+seed,guide:'Fixture '+seed,kind,
      name:'A test entry',revision:1,operation:'UPSERT',sourceSha256:sha('fixture'),
      evidence:sha('checked draft'),climbId:randomUUID(),revisionId:randomUUID(),idempotencyKey:randomUUID(),
      locationHint:'Fixture location',printedLabel:'15',contract:'rocksuite.reviewed-guide-entry.v1',
      grade:{system:kind==='ROUTE'?'French':'Font',value:kind==='ROUTE'?'6a':'6A'}}
    const raw=wrap(p)
    await assert.rejects(publish({...raw,payload:raw.payload+' '},deps))
    await assert.rejects(publish(raw,{...deps,authority:{verifyReference:async()=>{throw Error('denied')}}}))
    let calls=0
    await assert.rejects(publish(raw,{...deps,authority:{verifyReference:async(...a)=>{
      if(++calls===2) throw Error('revoked')
      return authority.verifyReference(...a)
    }}}),/revoked/)
    assert.equal((await pool.query('select 1 from climbing.records where id=$1',[p.climbId])).rowCount,0)
    const result=await publish(raw,deps)
    assert.deepEqual(result,await publish(raw,deps))
    const updated=wrap({...p,name:'Revised name',revision:3,idempotencyKey:randomUUID(),revisionId:randomUUID()})
    await publish(updated,deps)
    const explorer=await new ClimbingStore(pool).explorer(['PUBLIC'])
    assert.equal(explorer.item(p.climbId)?.name,'Revised name')
    assert.equal((await pool.query('select count(*)::int as n from climbing.changes where record_id=$1',[p.climbId])).rows[0].n,2)
    console.log(kind,'publish, replay, revocation rollback, correction, Explorer readback passed')
  }
} finally {await pool.end()}
