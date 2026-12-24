// Private owner operator, mounted under /workspace/ops in the climbing runtime.
// Retire reviewed unlocated labels and isolated, withdrawn placeholder hierarchies.
import {readFileSync as read} from 'node:fs'
import {randomUUID,createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import pg from 'pg'
import {ClimbingStore} from '../services/climbing-api/dist/store.js'
import {canonicalHash} from '../services/climbing-api/dist/canonical-hash.js'
import {editRecord,problemLifecycle,resolveRecordState,RecordStateSchema} from '../dist/climbing/record-state.js'
import {isLegacyContribution} from '../dist/climbing/obsolete.js'

const check=(condition,message)=>assert.ok(condition,message)
const digest=b=>createHash('sha256').update(b).digest('hex')
const bytes=read('/review/plan.json')
assert.equal(digest(bytes),process.argv[2])
const plan=JSON.parse(bytes)
const [mode,expected]=process.argv.slice(3)
check(['preview','rehearse','apply'].includes(mode),'mode')
const uuid=randomUUID(),actor={id:'service:rockexplorer:retire-guide-remnants',decisionId:'guide-remnants:'+digest(bytes),scope:['PUBLIC']}
const db=new pg.Pool({connectionString:read('/run/secrets/api-database-url','utf8').trim(),max:1,
  options:'-c statement_timeout=42000 -c lock_timeout=4000 -c jit=off'})
const store=new ClimbingStore(db)
const c=await db.connect()
try{
 const write=mode!=='preview'
 await c.query(write?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
 if(write)await c.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))")
 const ids=Object.keys(plan.items).sort()
 assert.equal(plan.contract,'rockexplorer.retire-guide-remnants.v1')
 check(ids.length>0&&ids.length<=500,'size')
 const snapshot=async()=>new Map((await c.query('SELECT id,state FROM climbing.records WHERE id=ANY($1::text[])',[ids])).rows.map(r=>[r.id,RecordStateSchema.parse(r.state)]))
 const before=await snapshot(),changed=new Map()
 const proof=g=>Object.fromEntries(ids.map(k=>[k,canonicalHash(g.get(k))]))
 const used=await c.query(`
   WITH ids AS (SELECT unnest($1::text[]) id), refs AS (
     SELECT record_id,target_id FROM climbing.structural_references
     UNION ALL SELECT record_id,target_id FROM climbing.projection_references
     UNION ALL SELECT record_id,target_id FROM climbing.read_dependencies)
   SELECT record_id FROM climbing.changes WHERE record_id IN (SELECT id FROM ids)
     AND actor NOT LIKE 'service:%' AND NOT(actor='migration:climbing-core' AND operation='CREATE')
   UNION ALL SELECT record_id FROM climbing.review_receipts WHERE record_id IN (SELECT id FROM ids)
   UNION ALL SELECT target_id FROM climbing.identity_merges WHERE target_id=ANY($1) OR source_id=ANY($1)
   UNION ALL SELECT climb_id FROM climbing.climb_heads WHERE operation='UPSERT' AND (climb_id=ANY($1) OR context_ids && $1)
   UNION ALL SELECT climb_id FROM climbing.community_vote_events WHERE climb_id=ANY($1)
   UNION ALL SELECT r.target_id FROM refs r JOIN climbing.records src ON src.id=r.record_id
     WHERE r.target_id=ANY($1) AND NOT(r.record_id=ANY($1)) AND src.state#>>'{record,stage}'<>'ARCHIVED'
   LIMIT 1`,[ids])
 check(!used.rows.length,'protected dependency '+used.rows[0]?.record_id)
 const grouped=new Set()
 for(const {path,source} of plan.groups){
   assert.equal(path.length,4)
   const leaf=before.get(path[0]),r=leaf.record
   assert.equal(leaf.contributions.length,1)
   const [old]=leaf.contributions
   check(old.withdrawn&&old.key.startsWith('climbing_ingest:'+source+':')&&r.kind==='PROBLEM'&&!r.grade&&!r.printedLabel&&!r.sources.length&&!r.obsolete,'not withdrawn')
   check(r.climb?.ownership==='SECTOR'&&!r.climb.rockId&&r.climb.sectorId===path[1]&&r.climb.areaId===path[2]&&r.climb.regionId===path[3],'climb')
   for(const vote of [r.ratings?.quality,r.ratings?.grade])check(vote?.voters===0&&!vote.everEstablished,'rating')
   assert.deepEqual(leaf.corrections,{presentation:{photoId:null,documentId:null,mediaOrder:[],stableCode:null,numberingPending:false,numberingRevision:0}})
   check(!leaf.generatedByOwner&&!r.generated,'leaf')
   for(const [i,id] of path.entries()){
     const node=before.get(id),item=node.record
     check(!grouped.has(id)&&item.kind===['PROBLEM','SECTOR','AREA','REGION'][i]&&item.parentId===(path[i+1]??null),'path')
     assert.equal(plan.items[id].reason,i?'empty-parent':'withdrawn')
     if(i) check(node.generatedByOwner&&item.generated&&item.grouping?.membership==='AUTOMATIC'&&!item.sources.length&&!item.obsolete&&!node.contributions.length&&!Object.keys(node.corrections).length,'independent parent')
     grouped.add(id)
   }
 }
 for(const id of ids){
   const item=plan.items[id],s=before.get(id),r=s.record
   check(r.id===id&&r.kind===item.kind&&r.parentId===item.parent&&r.revision===item.rev&&r.name===item.name,'snapshot '+id)
   check(r.visibility==='PUBLIC'&&r.stage!=='ARCHIVED'&&!r.review&&!s.createdByHuman&&!s.pendingUpdate&&!s.pendingCorrections&&!s.pendingCompletion&&!s.reviewHold&&!s.confirmations?.length,'review '+id)
   check(!r.media.length&&!s.providerMedia?.length&&!s.suppressedMediaIds?.length&&!r.description&&!r.spatial.point&&!r.spatial.footprint&&!r.establishment.length&&!r.characteristics.length&&!r.segmentIds.length&&!r.line&&!r.discoveryOrigins?.length&&!r.sectorIds.length&&!r.parkingId&&!r.sourceAccess&&!r.information,'content '+id)
   if(!grouped.has(id)){
     const active=s.contributions.filter(c=>!c.withdrawn)
     check(!r.generated&&!s.generatedByOwner&&active.length&&active.every(c=>isLegacyContribution(c.key))&&r.obsolete?.reason==='LEGACY_PIPELINE','not legacy')
     if(item.reason==='label')check(r.kind==='PLACE'&&!Object.keys(s.corrections).length&&!r.spatial.evidenceIds.length&&!/private|gate \(|restricted|danger|closed|proibid/i.test(r.name),'not just a label')
     else check(item.reason==='empty-parking'&&r.kind==='PARKING'&&!r.parkingRoad&&Object.keys(s.corrections).every(k=>k==='spatial'),'parking')
   }
   const next=r.kind==='PROBLEM'?problemLifecycle(s,{operation:'PROBLEM_LIFECYCLE',id,expectedRevision:r.revision,action:'ARCHIVE'}):
     editRecord(s,{expectedRevision:r.revision,mutationId:uuid,patch:{stage:'ARCHIVED'},reset:[]})
   next.record.revision=r.revision+1
   const want={...r,stage:'ARCHIVED',revision:r.revision+1}
   delete want.obsolete
   const drift=Object.keys({...want,...next.record}).filter(k=>canonicalHash(want[k]??null)!==canonicalHash(next.record[k]??null))
   assert.deepEqual(drift,[],id+' drift '+drift)
   assert.deepEqual(next.contributions,s.contributions)
   assert.deepEqual(next.corrections,{...s.corrections,stage:'ARCHIVED'})
   assert.equal(canonicalHash(next.record),canonicalHash({...resolveRecordState(next),revision:r.revision+1}))
   changed.set(id,next)
 }
 const request={operation:'RETIRE_GUIDE_REMNANTS',plan,before:proof(before),after:proof(changed)}
 const hash=canonicalHash(request)
 const summary={hash,mode,retired:ids.length,groups:plan.groups.length}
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
