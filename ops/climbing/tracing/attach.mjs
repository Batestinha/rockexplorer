// Private owner operator, mounted under /workspace/ops in the climbing runtime.
// Attach one reviewed revision to the same set of unchanged original bindings.
import {readFileSync as read} from 'node:fs'
import {randomUUID,createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import pg from 'pg'
import {TopoPublicationV2Schema} from '../dist/climbing/topo-publication.js'
import {ClimbingStore} from '../services/climbing-api/dist/store.js'
import {canonicalHash} from '../services/climbing-api/dist/canonical-hash.js'
import {editRecord,RecordStateSchema} from '../dist/climbing/record-state.js'

const check=(condition,message)=>assert.ok(condition,message)
const digest=b=>createHash('sha256').update(b).digest('hex')
const bytes=read('/review/plan.json')
assert.equal(digest(bytes),process.argv[2])
const plan=JSON.parse(bytes)
const [mode,expected]=process.argv.slice(3)
check(['preview','rehearse','apply'].includes(mode),'mode')
const uuid=randomUUID(),actor={id:'service:rockexplorer:guide-trace',decisionId:'guide-trace:'+digest(bytes),scope:['PUBLIC']}
const db=new pg.Pool({connectionString:read('/run/secrets/api-database-url','utf8').trim(),max:1,
  options:'-c statement_timeout=42000 -c lock_timeout=4000 -c jit=off'})
const store=new ClimbingStore(db)
const c=await db.connect()
try{
 const write=mode!=='preview'
 await c.query(write?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
 if(write)await c.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))")


 assert.equal(plan.contract,'rockexplorer.guide-trace.v1')
 function receipt(name,h){
   const b=read('/review/'+name)
   assert.equal(digest(b),h)
   return JSON.parse(b)
 }
 const catalog=receipt('catalog.json',plan.catalog)
 const {candidate,evidence}=receipt('inspection.json',catalog.expected)
 const {source,review,revisionId,lines}=receipt('revision.json',catalog.revision)
 const p=TopoPublicationV2Schema.parse(candidate)
 assert.equal(p.revisionId,revisionId)
 assert.deepEqual(evidence.review,review)
 assert.deepEqual(evidence.routes,p.routes)
 assert.equal(digest(JSON.stringify(evidence)),p.verificationEvidenceId)
 assert.equal(p.imageSha256,digest(read('/review/render.jpg')))
 assert.equal(digest(read('/review/base.png')),p.photoSha256)
 assert.equal(digest(read('/review/removed.png')),p.preparationEvidenceId)
 assert.equal(source.photo,p.originalSha256)
 assert.equal(source.asset,p.viewId)
 assert.equal(source.provider,'CATALOG')
 assert.equal(source.contract,'rockexplorer.trace-input.v1')
 const {receiptSha256,...asset}=catalog.receipt
 assert.equal(receiptSha256,canonicalHash(asset))
 assert.equal(asset.assetId,catalog.assetId)
 assert.equal(asset.sha256,p.imageSha256)
 assert.equal(asset.mimeType,'image/jpeg')
 assert.equal(asset.byteSize,read('/review/render.jpg').length)
 // A change in stroke style may only supersede this exact approved revision.
 const prior=plan.previous ? receipt('previous.json',plan.previous) : null
 if(prior){
   const old=TopoPublicationV2Schema.parse(prior.candidate)
   assert.equal(old.originalSha256,p.originalSha256)
   assert.equal(old.viewId,p.viewId)
   assert.equal(old.photoSha256,p.photoSha256)
   assert.equal(old.preparationEvidenceId,p.preparationEvidenceId)
   assert.notEqual(old.imageSha256,p.imageSha256)
   assert.notEqual(old.revisionId,p.revisionId)
   assert.deepEqual(old.expectedClimbIds,p.expectedClimbIds)
   assert.deepEqual(prior.evidence.review,review)
   assert.deepEqual(old.routes.map(r=>[r.climbId,r.number,r.kind]),p.routes.map(r=>[r.climbId,r.number,r.kind]))
 }
 const ids=source.climbs.map(c=>c.id)
 assert.deepEqual(p.expectedClimbIds,ids)
 assert.equal(lines.length,ids.length)
 assert.equal(review.lines.length,ids.length)
 const keys=[...ids,source.parent].sort()
 const seen=new Set([p.imageSha256])
 const visible=r=>r.stage!=='ARCHIVED'&&r.visibility==='PUBLIC'&&r.review!=='PENDING'&&!r.obsolete
 const snapshot=async()=>new Map((await c.query('SELECT id,state FROM climbing.records WHERE id=ANY($1::text[])',[keys])).rows.map(r=>[r.id,RecordStateSchema.parse(r.state)]))
 const before=await snapshot(),changed=new Map()
 const proof=g=>Object.fromEntries(keys.map(k=>[k,canonicalHash(g.get(k))]))
 const rock=before.get(source.parent).record
 check(visible(rock)&&rock.kind==='BOULDER','inactive parent')
 for(const claim of source.climbs){
   const state=before.get(claim.id),r=state.record
   check(visible(r)&&r.kind===claim.kind&&r.kind==='PROBLEM'&&r.parentId===rock.id&&
     r.climb.rockId===rock.id&&r.climb.sectorId===rock.parentId,'placement')
   assert.equal(r.name,claim.name)
   assert.equal(r.revision,claim.revision+(prior?1:0))
   assert.equal(r.printedLabel,claim.label)
   assert.equal(lines.find(l=>l.climbId===r.id).printed,claim.label)
   assert.equal(review.lines.find(l=>l.id===r.id).printed,claim.label)
   assert.equal(p.routes.find(l=>l.climbId===r.id).kind,r.kind)
   check(!state.createdByHuman&&!state.pendingUpdate&&!state.pendingCorrections&&!state.pendingCompletion&&
     !state.reviewHold&&!state.suppressedMediaIds?.length&&!state.confirmations?.length,'protected')
   const [origin]=r.media.filter(m=>m.id==='guide-photo:'+source.photo)
   check(origin&&origin.sha256===source.photo&&origin.assetId===source.asset&&origin.kind==='PHOTO'&&
     origin.provider===source.provider&&origin.status==='READY'&&!origin.preparation&&!origin.publication,'source binding')
   const topos=r.media.filter(m=>m.publication||m.kind==='TOPO')
   assert.equal(topos.length,prior?1:0)
   if(prior){
     const old=topos[0]
     assert.equal(old.id,'guide-trace:'+source.photo)
     assert.equal(old.provider,'CATALOG')
     assert.equal(old.status,'READY')
     assert.equal(old.sha256,prior.candidate.imageSha256)
     assert.equal(old.versionId,prior.candidate.revisionId)
     assert.deepEqual(old.publication,prior.candidate)
     assert.deepEqual(old.problemIds,ids)
     check(!old.visibility,'protected visibility')
   }
   assert.deepEqual(origin.problemIds,ids)
   const media={id:'guide-trace:'+source.photo,kind:'TOPO',assetId:asset.assetId,revision:prior?topos[0].revision+1:1,provider:'CATALOG',
     versionId:p.revisionId,sha256:p.imageSha256,status:'READY',byteSize:asset.byteSize,mimeType:asset.mimeType,
     attribution:origin.attribution,problemIds:ids,publication:p}
   const patch={media:prior?r.media.map(m=>m===topos[0]?media:m):[...r.media,media]}
   const next=editRecord(state,{expectedRevision:r.revision,mutationId:uuid,patch,reset:[]},[media])
   assert.deepEqual(next.record,{...r,...patch,revision:r.revision+1})
   assert.deepEqual(next.contributions,state.contributions)
   changed.set(r.id,next)
 }
 ids.sort()
 const after=new Map([...before,...changed])
 const request={operation:'PUBLISH_VERIFIED_GUIDE_TRACE',plan,before:proof(before),after:proof(after)}
 const hash=canonicalHash(request)
 const summary={hash,mode,count:ids.length}
 if(write){
  assert.equal(hash,expected)
  const graph=await store.loadGraph(c)
  assert.deepEqual(proof(graph),request.before)
  for(const {record:r} of graph.values())for(const m of r.media)
    check(!seen.has(m.sha256),'photo already assigned '+r.id)
  await store.persistGraph(c,actor,uuid,graph,changed,new Map(),'MEDIA')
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
