// Private RockExplorer maintenance. No user route accepts these review packets.
// Preview and rehearsal both require the file digest. Writes also require the
// reviewed transaction hash, including all input revisions and final states.
import {readFileSync as read} from 'node:fs'
import {randomUUID,createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import pg from 'pg'
import {ClimbingStore} from '../services/climbing-api/dist/store.js'
import {canonicalHash} from '../services/climbing-api/dist/canonical-hash.js'
import {editRecord,resolveRecordState,RecordStateSchema} from '../dist/climbing/record-state.js'
import {isLegacyContribution} from '../dist/climbing/obsolete.js'
import {planObsoleteRecords} from '../services/climbing-api/dist/obsolete-records.js'
import {ACCESS_REVIEW_ACTOR,ACCESS_REVIEW_OPERATION,accessBinding,AccessPages,confirmedGuideAccess} from '../services/climbing-api/dist/guide-access-review.js'

const check=(condition,message)=>assert.ok(condition,message)
const bytes=read('/review/packet.json')
assert.equal(createHash('sha256').update(bytes).digest('hex'),process.argv[2])
const plan=JSON.parse(bytes)
const [mode,expected]=process.argv.slice(3)
check(['preview','rehearse','apply'].includes(mode),'mode')
const uuid=randomUUID(),actor={id:ACCESS_REVIEW_ACTOR,decisionId:'user:guide-replacement-20261224',scope:['PUBLIC']}
const db=new pg.Pool({connectionString:read('/run/secrets/api-database-url','utf8').trim(),max:1,
  options:'-c statement_timeout=42000 -c lock_timeout=4000 -c jit=off'})
const store=new ClimbingStore(db)
const c=await db.connect()
try{
 const write=mode!=='preview'
 await c.query(write?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
 if(write)await c.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))")
 const ids=Object.keys(plan.rows).sort(),keys=Object.keys(plan.snapshot).sort()
 check(ids.length>0&&ids.length<=150&&keys.length<=400,'size')
 const snapshot=async()=>new Map((await c.query('SELECT id,state FROM climbing.records WHERE id=ANY($1::text[])',[keys])).rows.map(r=>[r.id,RecordStateSchema.parse(r.state)]))
 const before=await snapshot(),changed=new Map()
 const proof=g=>Object.fromEntries(keys.map(k=>[k,canonicalHash(g.get(k))]))
 for(const k of keys){
  const r=before.get(k).record,p=plan.snapshot[k]
  check(r.id===k&&r.kind===p.kind&&r.name===p.name&&r.stage!=='ARCHIVED'&&r.visibility==='PUBLIC'&&r.revision===p.rev&&r.parentId===p.parent,'snapshot '+k)
  if(p.kind==='PARKING')assert.deepEqual(r.spatial.point?.coordinates??null,p.coords)
 }
 const human=await c.query("SELECT DISTINCT record_id FROM climbing.changes WHERE record_id=ANY($1::text[]) AND actor NOT LIKE 'service:%' AND NOT(actor='migration:climbing-core' AND operation='CREATE')",[ids])
 check(!human.rows.length,'human actions '+human.rows.map(x=>x.record_id))
 const used=new Set((await c.query("SELECT DISTINCT x FROM climbing.climb_heads h CROSS JOIN LATERAL unnest(h.context_ids) x WHERE h.operation='UPSERT' AND x=ANY($1::text[])",[ids])).rows.map(r=>r.x))
 const retired=ids.filter(id=>plan.rows[id].retire)
 const refs=await c.query(`SELECT target_id,record_id FROM (SELECT target_id,record_id FROM climbing.structural_references WHERE target_id=ANY($1::text[])
   UNION SELECT target_id,record_id FROM climbing.projection_references WHERE target_id=ANY($1::text[])
   UNION SELECT target_id,record_id FROM climbing.read_dependencies WHERE target_id=ANY($1::text[])
   UNION SELECT state#>>'{record,parkingId}',id FROM climbing.records WHERE state#>>'{record,stage}'<>'ARCHIVED' AND state#>>'{record,parkingId}'=ANY($1::text[])) refs JOIN climbing.records r ON r.id=refs.record_id WHERE r.state#>>'{record,stage}'<>'ARCHIVED'`,[retired])
 for(const {record_id:k,target_id:t} of refs.rows)
  check(ids.includes(k)&&before.get(k).record.parkingId===t&&(plan.rows[k].retire||plan.rows[k].patch.parkingId===plan.rows[t].retire),'dependency '+k)
 for(const id of ids){
  const item=plan.rows[id],s=before.get(id),r=s.record
  check(['PARKING','APPROACH'].includes(r.kind)&&!s.createdByHuman&&!s.pendingUpdate&&!s.pendingCorrections&&!s.reviewHold&&!s.pendingCompletion&&!s.confirmations?.length&&!r.media.length&&!r.segmentIds.length&&r.review!=='PENDING'&&!r.line&&!r.establishment.length&&(!r.characteristics.length||(!item.retire&&r.kind==='APPROACH'&&r.characteristics.every(x=>x.key==='APPROACH_STEEPNESS'))),'protected '+id)
  if(Object.keys(s.corrections).length){
   assert.deepEqual(s.corrections,{parkingId:r.parkingId})
   check(!item.retire&&r.kind==='APPROACH'&&!Object.hasOwn(item.patch,'parkingId'),'previous parking correction')
   const prior=await c.query("SELECT actor FROM climbing.changes WHERE record_id=$1 AND state->'corrections' ? 'parkingId' ORDER BY sequence LIMIT 1",[id])
   assert.equal(prior.rows[0]?.actor,'service:rockexplorer:guide-access-review')
  }
  assert.deepEqual(r.sources,[{sourceId:item.src,subjectId:item.subject}])
  assert.equal(item.original,r.description)
  AccessPages.parse(item.pages)
  const active=s.contributions.filter(x=>!x.withdrawn)
  if(!used.has(id))check(r.obsolete?.reason==='LEGACY_PIPELINE'&&active.length===1&&isLegacyContribution(active[0].key),'non-legacy '+id)
  else check(!item.retire&&r.kind==='PARKING'&&!r.obsolete,'current delivery dependency')
  const patch=item.retire?{stage:'ARCHIVED'}:item.patch
  if(item.retire)check(!Object.keys(item.patch).length&&item.reason?.trim(),'missing retirement reason')
  if(r.kind==='APPROACH'){
   check(active[0].key.startsWith('source_access:')&&!r.spatial.point&&!r.spatial.footprint&&!r.approachClassification&&!r.sourceAccess?.originalLine&&!r.sourceAccess?.lineOrigin&&!r.sourceAccess?.guideEvidence,'unmapped legacy notes only')
   if(!item.retire){
    check(Object.keys(patch).every(k=>['parkingId','description','sourceAccess'].includes(k)),'unexpected field')
    if(patch.sourceAccess){
     const {minutes,metres,...rest}=patch.sourceAccess
     assert.deepEqual(rest,{lineOrigin:null})
     check((r.sourceAccess.minutes===null||r.sourceAccess.minutes===minutes)&&(metres===null||r.sourceAccess.metres===metres),'unsupported estimate')
    }
   }
  }else if(item.retire){
   check(!r.spatial.point&&!r.spatial.footprint&&!r.parkingRoad&&r.spatial.precision==='UNKNOWN'&&r.sectorIds.length>0,'unlocated duplicate only')
  }else{
   const xy=r.spatial.point?.coordinates
   check(xy&&xy.every((x,j)=>Math.abs(x-item.printed[j])<0.000025),'guide coordinates '+id)
   if(used.has(id)||Object.keys(patch).length){
    assert.deepEqual(Object.keys(patch),['sectorIds'])
    check(patch.sectorIds.length>r.sectorIds.length&&r.sectorIds.every(k=>patch.sectorIds.includes(k)),'extend only')
    assert.deepEqual(patch.sectorIds,[...new Set(patch.sectorIds)].sort())
   }
  }
  const next=Object.keys(patch).length?editRecord(s,{expectedRevision:r.revision,mutationId:uuid,patch,reset:[]}):structuredClone(s)
  changed.set(id,next)
 }
 const after=new Map([...before,...changed])
 const live=id=>{
  const r=after.get(id).record
  check(r.stage!=='ARCHIVED'&&r.review!=='PENDING','inactive '+id)
  return r
 }
 const reviews=[]
 for(const id of ids){
  const item=plan.rows[id],r=before.get(id).record
  const t=live(item.retire||id)
  check(t.kind===r.kind&&t.parentId===r.parentId,'scope')
  if(r.kind==='PARKING'){
   check(t.spatial.point&&r.sectorIds.every(k=>t.sectorIds.includes(k)),'missing sector')
   for(const k of t.sectorIds){
    check(live(k).kind==='SECTOR'&&live(k).parentId===t.parentId,'sector scope')
    if(!r.sectorIds.includes(k))check(ids.some(j=>changed.get(j).record.sectorId===k&&changed.get(j).record.parkingId===id&&!plan.rows[j].retire),'unjustified parking extension')
   }
  }else{
   check(t.sectorId===r.sectorId&&t.description.trim()&&t.sources.some(y=>y.sourceId===item.src),'different sector or chapter')
   if(item.retire&&r.sourceAccess.minutes!==null)assert.equal(t.sourceAccess.minutes,r.sourceAccess.minutes)
  }
  if(!item.retire&&!used.has(id)){
   const {src,subject,pages}=item
   const binding=accessBinding(after,id,src,subject,pages)
   check(binding,'invalid proof '+id)
   reviews.push({id,src,subject,pages,binding})
  }
 }
 const confirmed=new Set(reviews.map(p=>p.id))
 const pass=planObsoleteRecords(changed,used,new Date().toISOString(),confirmed)
 // The same pass removes stale derivations on the newly archived fragments.
 assert.deepEqual(new Set(pass.changed.keys()),new Set([...confirmed,...retired]))
 for(const id of ids){
  const original=before.get(id),item=plan.rows[id],next=pass.changed.get(id)??changed.get(id)
  const want={...original.record,...(item.retire?{stage:'ARCHIVED'}:item.patch),revision:original.record.revision+1}
  delete want.obsolete
  next.record.revision=want.revision
  assert.deepEqual(next.record,want,id+' unexpected record change')
  assert.deepEqual(next.contributions,original.contributions)
  assert.deepEqual({...resolveRecordState(next),revision:want.revision},want)
  changed.set(id,next)
  after.set(id,next)
 }
 const request={operation:ACCESS_REVIEW_OPERATION,reviews,plan,before:proof(before),after:proof(after)}
 const hash=canonicalHash(request)
 assert.deepEqual(confirmedGuideAccess(after,request,hash),confirmed)
 const summary={hash,mode,retired:retired.length,revised:ids.length-retired.length,confirmed:reviews.length}
 if(write){
  assert.equal(hash,expected)
  const graph=await store.loadGraph(c)
  assert.deepEqual(proof(graph),request.before)
  await store.persistGraph(c,actor,uuid,graph,changed,new Map(),'SOURCE_WITHDRAWAL')
  assert.deepEqual([...changed.keys()].sort(),ids)
  const response={mutationId:uuid,hash,records:ids}
  await c.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',[actor.id,uuid,hash,JSON.stringify(response),JSON.stringify(request)])
  const reread=await snapshot()
  assert.deepEqual(proof(reread),request.after)
  const saved=await c.query('SELECT request FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor.id,uuid])
  assert.deepEqual(confirmedGuideAccess(reread,saved.rows[0].request,hash),confirmed)
  const changes=(await c.query('SELECT record_id FROM climbing.changes WHERE mutation_id=$1',[uuid])).rows.map(row=>row.record_id).sort()
  assert.deepEqual(changes,ids)
  summary.mutationId=uuid
 }
 await c.query(mode==='apply'?'COMMIT':'ROLLBACK')
 assert.deepEqual(proof(await snapshot()),mode==='apply'?request.after:request.before)
 console.log(JSON.stringify(summary))
} catch(e){await c.query('ROLLBACK');console.error(String(e).slice(0,490),e.stack?.split('\n').slice(-4));process.exitCode=1}
finally{c.release();await db.end()}
