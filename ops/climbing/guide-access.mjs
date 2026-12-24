// Private owner operator, mounted under /workspace/ops in the climbing runtime.
// Replace legacy access records only where the reviewed guide identifies a live successor.
import {readFileSync as read} from 'node:fs'
import {randomUUID,createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import pg from 'pg'
import {ClimbingStore} from '../services/climbing-api/dist/store.js'
import {canonicalHash} from '../services/climbing-api/dist/canonical-hash.js'
import {editRecord,resolveRecordState,RecordStateSchema} from '../dist/climbing/record-state.js'
import {isLegacyContribution} from '../dist/climbing/obsolete.js'

const check=(condition,message)=>assert.ok(condition,message)
const digest=b=>createHash('sha256').update(b).digest('hex')
const bytes=read('/review/packet.json')
assert.equal(digest(bytes),process.argv[2])
const plan=JSON.parse(bytes)
const [mode,expected]=process.argv.slice(3)
check(['preview','rehearse','apply'].includes(mode),'mode')
const uuid=randomUUID(),actor={id:'service:rockexplorer:guide-access-review',decisionId:'user:guide-replacement-20261224',scope:['PUBLIC']}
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
 const used=await c.query("SELECT DISTINCT x FROM climbing.climb_heads h CROSS JOIN LATERAL unnest(h.context_ids) x WHERE h.operation='UPSERT' AND x=ANY($1::text[])",[ids.filter(id=>plan.rows[id].retire)])
 check(!used.rows.length,'current delivery dependency')
 for(const id of ids){
  const item=plan.rows[id],s=before.get(id),r=s.record
  // Some migrated duplicate parking labels carry an explicit UNKNOWN
  // position. Only accept that exact original, with a matching same-source
  // successor and a reviewed manifest. Keep the correction in the archive.
  if(item.migratedUnknown){
   check(item.retire&&r.kind==='PARKING'&&!r.description&&!r.establishment.length&&!r.parkingRoad,'parking label only')
   assert.deepEqual(s.corrections,{spatial:item.migratedUnknown})
   assert.deepEqual(r.spatial,item.migratedUnknown)
   check(r.spatial.precision==='UNKNOWN'&&!r.spatial.point&&!r.spatial.footprint&&!r.spatial.measurement&&
     r.spatial.horizontalUncertaintyMetres===null&&r.spatial.evidenceIds.length>0,'unlocated only')
   const original=await c.query("SELECT state->'corrections' AS corrections FROM climbing.changes WHERE record_id=$1 AND actor='migration:climbing-core' AND operation='CREATE'",[id])
   assert.deepEqual(original.rows,[{corrections:s.corrections}])
   const located=before.get(item.retire).record
   check(r.name===located.name&&r.parentId===located.parentId&&r.sources.length===1&&
     located.sources.some(x=>x.sourceId===r.sources[0].sourceId),'different original parking')
  }
  check(['PARKING','APPROACH'].includes(r.kind)&&!s.createdByHuman&&!s.pendingUpdate&&!s.pendingCorrections&&!s.reviewHold&&!s.pendingCompletion&&!s.confirmations?.length&&!r.media.length&&!r.segmentIds.length&&r.review!=='PENDING'&&(!Object.keys(s.corrections).length||item.migratedUnknown),'protected '+id)
  const active=s.contributions.filter(x=>!x.withdrawn)
  check(active.length&&item.evidence.length&&item.evidence.every(e=>/^[0-9a-f]{64}$/.test(e.source)&&Number.isSafeInteger(e.page)&&e.page>0&&/^[0-9a-f]{64}$/.test(e.job)),'source')
  const patch=item.retire?{stage:'ARCHIVED'}:item.patch
  if(item.retire||r.kind==='APPROACH'){
   check(r.obsolete?.reason==='LEGACY_PIPELINE'&&active.every(x=>isLegacyContribution(x.key)),'non-legacy '+id)
  }
  if(!item.retire&&r.kind==='APPROACH'){
   assert.deepEqual(Object.keys(patch),['parkingId'])
   check(patch.parkingId!==r.parkingId&&!r.line,'parking only')
  }
  if(!item.retire&&r.kind==='PARKING'){
   assert.deepEqual(Object.keys(patch),['sectorIds'])
   check(!r.obsolete&&r.spatial.point&&patch.sectorIds.length>r.sectorIds.length&&r.sectorIds.every(k=>patch.sectorIds.includes(k)),'add sectors only')
  }
  const next=editRecord(s,{expectedRevision:r.revision,mutationId:uuid,patch,reset:[]})
  if(item.migratedUnknown)assert.deepEqual(next.corrections.spatial,s.corrections.spatial)
  next.record.revision=r.revision+1
  const want={...r,...patch,revision:r.revision+1}
  if(item.retire)delete want.obsolete
  const drift=Object.keys({...want,...next.record}).filter(k=>canonicalHash(want[k]??null)!==canonicalHash(next.record[k]??null))
  assert.deepEqual(drift,[],id+' drift '+drift)
  assert.deepEqual(next.contributions,s.contributions)
  assert.deepEqual({...resolveRecordState(next),revision:next.record.revision},next.record)
  changed.set(id,next)
 }
 const after=new Map([...before,...changed])
 const live=id=>{
  const r=after.get(id).record
  check(r.stage!=='ARCHIVED'&&r.review!=='PENDING','inactive '+id)
  return r
 }
 for(const id of ids){
  const item=plan.rows[id],r=before.get(id).record
  const t=live(item.retire||id)
  assert.equal(t.kind,r.kind)
  if(r.kind==='PARKING'){
   check(!t.obsolete&&t.spatial.point&&r.sectorIds.length&&r.sectorIds.every(k=>t.sectorIds.includes(k)),'missing sector')
   for(const k of t.sectorIds)check(live(k).kind==='SECTOR'&&live(k).parentId===t.parentId,'sector scope')
  }else{
   check(t.sectorId===r.sectorId&&t.parentId===r.parentId&&t.description.includes(r.description)&&r.description.length>=20,'different approach')
   check(r.sources.some(x=>t.sources.some(y=>x.sourceId===y.sourceId)),'different chapter')
   const p=live(t.parkingId)
   check(p.kind==='PARKING'&&!p.obsolete&&p.spatial.point&&p.sectorIds.includes(t.sectorId)&&p.parentId===t.parentId,'missing parking')
  }
 }
 const retired=ids.filter(id=>plan.rows[id].retire)
 const refs=await c.query("SELECT id FROM climbing.records WHERE state#>>'{record,stage}'<>'ARCHIVED' AND state#>>'{record,parkingId}'=ANY($1::text[])",[retired])
 for(const {id} of refs.rows)check(changed.has(id)&&(changed.get(id).record.stage==='ARCHIVED'||!retired.includes(changed.get(id).record.parkingId)),'live reference '+id)
 const request={operation:'REPLACE_LEGACY_GUIDE_ACCESS',plan,before:proof(before),after:proof(after)}
 const hash=canonicalHash(request)
 const summary={hash,mode,retired:retired.length,revised:ids.length-retired.length}
 if(write){
  assert.equal(hash,expected)
  const graph=await store.loadGraph(c)
  assert.deepEqual(proof(graph),request.before)
  await store.persistGraph(c,actor,uuid,graph,changed,new Map(),'SOURCE_WITHDRAWAL')
  assert.deepEqual([...changed.keys()].sort(),ids)
  const response={mutationId:uuid,hash,records:ids}
  await c.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',[actor.id,uuid,hash,JSON.stringify(response),JSON.stringify(request)])
  assert.deepEqual(proof(await snapshot()),request.after)
  const changes=(await c.query('SELECT record_id FROM climbing.changes WHERE mutation_id=$1',[uuid])).rows.map(row=>row.record_id).sort()
  assert.deepEqual(changes,ids)
  summary.mutationId=uuid
 }
 await c.query(mode==='apply'?'COMMIT':'ROLLBACK')
 assert.deepEqual(proof(await snapshot()),mode==='apply'?request.after:request.before)
 console.log(JSON.stringify(summary))
} catch(e){await c.query('ROLLBACK');console.error(String(e).slice(0,490),e.stack?.split('\n').slice(-4));process.exitCode=1}
finally{c.release();await db.end()}
