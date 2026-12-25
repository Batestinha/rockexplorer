// Private owner operator, mounted under /workspace/ops in the climbing runtime.
// Publish a reviewed set of exact Catalog photo references on the owner.
import {readFileSync as read} from 'node:fs'
import {randomUUID,createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import pg from 'pg'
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
const uuid=randomUUID(),actor={id:'service:rockexplorer:guide-photos',decisionId:'guide-photos:'+digest(bytes),scope:['PUBLIC']}
const db=new pg.Pool({connectionString:read('/run/secrets/api-database-url','utf8').trim(),max:1,
  options:'-c statement_timeout=42000 -c lock_timeout=4000 -c jit=off'})
const store=new ClimbingStore(db)
const c=await db.connect()
try{
 const write=mode!=='preview'
 await c.query(write?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
 if(write)await c.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))")

 const {panels,book}=plan
 assert.equal(plan.contract,'rockexplorer.guide-photos.v1')
 const hex=v=>/^[a-f0-9]{64}$/.test(v)
 check(book.trim()&&hex(plan.review)&&hex(plan.assets),'missing reviewed evidence')
 const readJson=(name,sha)=>{
   const data=read('/review/'+name+'.json')
   assert.equal(digest(data),sha)
   return JSON.parse(data)
 }
 const crops=readJson('panels',plan.review).panels
 const assets=readJson('assets',plan.assets)
 const group=plan.verifiedLabels?readJson('request',plan.verifiedLabels).group:null
 const ids=panels.flatMap(p=>p.children.map(c=>c.id)).sort()
 const keys=[...new Set([...ids,...panels.flatMap(p=>[p.rock,p.sector])])].sort()
 check(ids.length>0&&ids.length<=1500&&new Set(ids).size===ids.length,'size')
 const logged=await c.query("SELECT 1 FROM climbing.climb_heads WHERE operation='UPSERT' AND climb_id=ANY($1::text[]) LIMIT 1",[ids])
 check(!logged.rowCount,'logbook reference')
 const snapshot=async()=>new Map((await c.query('SELECT id,state FROM climbing.records WHERE id=ANY($1::text[])',[keys])).rows.map(r=>[r.id,RecordStateSchema.parse(r.state)]))
 const before=await snapshot(),changed=new Map()
 const proof=g=>Object.fromEntries(keys.map(k=>[k,canonicalHash(g.get(k))]))
 const seen=new Set()
 const active=r=>r.stage!=='ARCHIVED'&&r.visibility==='PUBLIC'&&r.review!=='PENDING'
 for(const {rock,sector,rockRevision,sectorRevision,asset:a,children,chapter} of panels){
   const b=before.get(rock).record,s=before.get(sector).record
   check(b.kind==='BOULDER'&&b.parentId===sector&&b.revision===rockRevision&&s.revision===sectorRevision&&s.kind==='SECTOR','placement')
   check(active(b)&&active(s)&&!b.obsolete&&!s.obsolete,'inactive parent')
   const panel=crops.filter(p=>p.proof===a.proof)
   check(panel.length===1&&panel[0].status==='complete'&&!panel[0].missing.length&&panel[0].rock===rock,'unverified panel')
   const [original]=panel
   assert.deepEqual(assets.filter(v=>v.asset===a.asset),[a])
   for(const [k,v] of Object.entries(original.crop))assert.deepEqual(a[k],v)
   check(hex(a.sha)&&a.sha===a.verifiedSha&&hex(a.receipt)&&hex(a.proof)&&hex(a.source)&&['photo','topo'].includes(a.kind),'crop')
   check(a.passes.length===2&&new Set(a.passes).size===2&&a.passes.every(hex)&&original.page===a.source.slice(0,16)+'-'+a.page,'page')
   check(a.mime==='image/jpeg'&&a.size>0&&a.size<=32*1024**2&&!seen.has(a.sha),'asset')
   seen.add(a.sha)
   check(children.length>0&&children.length<=32&&new Set(children.map(c=>c.label)).size===children.length,'labels')
   const sort=(a,b)=>a.problem.localeCompare(b.problem)
   assert.deepEqual(children.map(c=>({label:c.label,problem:c.id})).sort(sort),[...original.links].sort(sort))
   const media={id:'guide-photo:'+a.sha,kind:'PHOTO',sha256:a.sha,revision:1,provider:'CATALOG',assetId:a.asset,
     byteSize:a.size,mimeType:a.mime,status:'READY',attribution:[book,chapter,'PDF p. '+a.page].join(' · '),
     problemIds:children.map(c=>c.id)}
   for(const child of children){
     const {id,revision,label,grade,name,claim}=child
     const state=before.get(id),r=state.record
     check(active(r)&&!r.obsolete&&r.kind==='PROBLEM'&&r.revision===revision&&r.parentId===rock&&r.climb.rockId===rock&&r.climb.sectorId===sector,'current placement '+id)
     const restoreLabel=group&&!r.printedLabel
     if(restoreLabel){
       check(!Object.hasOwn(state.corrections,'printedLabel')&&revision===1&&group.title===b.name,'protected label')
       const [p,...extra]=group.panels.filter(v=>v.children.some(child=>child.id===id))
       check(p&&!extra.length&&p.observations.length===2&&group.page===original.page,'ambiguous citation')
       const index=p.children.findIndex(x=>x.id===id)
       assert.deepEqual(p.children[index],child)
       const listing=p.listings[index]
       check(listing.paired&&listing.marked&&listing.key===child.listing&&listing.label===label&&
             listing.name===name&&listing.kind==='PROBLEM'&&listing.sector===s.name,'missing printed label')
       for(const obs of p.observations)check(obs.labels[index]===label&&obs.place===b.name,'inconsistent label')
     }
     check(r.name===name&&r.grade.value===grade&&(restoreLabel||label===r.printedLabel)&&/^[0-9]+[a-z'’′]?$/iu.test(label),'printed facts')
     check(r.sources.length===1&&r.sources[0].guide===book&&hex(claim)&&hex(child.listing),'citation')
     const [contribution]=state.contributions
     check(state.contributions.length===1&&contribution.key==='guide_index:'+id&&!contribution.withdrawn&&contribution.claimIds.includes(claim),'claim')
     check(!state.createdByHuman&&!state.pendingUpdate&&!state.pendingCorrections&&!state.pendingCompletion&&!state.reviewHold&&!state.confirmations?.length,'protected '+id)
     check(!r.media.length&&!state.suppressedMediaIds?.length&&Object.keys(state.corrections).every(k=>['climb','parentId','printedLabel'].includes(k)),'existing edits')
     const work=r.climb.processing??[]
     const pending=work.filter(x=>x.element==='photograph')
     check(pending.length===1&&pending[0].status==='PENDING'&&!pending[0].source&&!pending[0].sourceAssessment,'protected processing')
     const patch={...(restoreLabel?{printedLabel:label}:{}),media:[media],climb:{...r.climb,processing:work.filter(x=>x.element!=='photograph')}}
     const next=editRecord(state,{expectedRevision:revision,mutationId:uuid,patch,reset:[]},[media])
     assert.deepEqual(next.record,{...r,...patch,revision:revision+1})
     assert.deepEqual(next.contributions,state.contributions)
     changed.set(id,next)
   }
 }
 const after=new Map([...before,...changed])
 const request={operation:'PUBLISH_VERIFIED_GUIDE_PHOTOS',plan,before:proof(before),after:proof(after)}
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
