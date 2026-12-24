// Private owner operator, mounted under /workspace/ops in the climbing runtime.
// Bind untouched sector entries to their verified physical boulders.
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
const bytes=read('/review/links.json')
assert.equal(digest(bytes),process.argv[2])
const plan=JSON.parse(bytes)
const [mode,expected]=process.argv.slice(3)
check(['preview','rehearse','apply'].includes(mode),'mode')
const uuid=randomUUID(),actor={id:'service:rockexplorer:guide-problem-rebuild',decisionId:'user:guide-replacement-20261224',scope:['PUBLIC']}
const db=new pg.Pool({connectionString:read('/run/secrets/api-database-url','utf8').trim(),max:1,
  options:'-c statement_timeout=42000 -c lock_timeout=4000 -c jit=off'})
const store=new ClimbingStore(db)
const c=await db.connect()
try{
 const write=mode!=='preview'
 await c.query(write?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
 if(write)await c.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))")
 const ids=plan.map(p=>p.row.owner).sort()
 const keys=[...new Set(plan.flatMap(p=>[p.row.owner,p.row.rock,p.row.sector,...(p.fromRock?[p.fromRock]:[])]))].sort()
 check(ids.length>0&&ids.length<=1500&&new Set(ids).size===ids.length,'size')
 const logged=await c.query("SELECT 1 FROM climbing.climb_heads WHERE operation='UPSERT' AND climb_id=ANY($1::text[]) LIMIT 1",[ids])
 check(!logged.rowCount,'logbook reference')
 const snapshot=async()=>new Map((await c.query('SELECT id,state FROM climbing.records WHERE id=ANY($1::text[])',[keys])).rows.map(r=>[r.id,RecordStateSchema.parse(r.state)]))
 const before=await snapshot(),changed=new Map()
 const proof=g=>Object.fromEntries(keys.map(k=>[k,canonicalHash(g.get(k))]))
 const norm=x=>x.normalize('NFC').trim().toLowerCase().replace(/\s+/gu,' ')
 const labels=new Set()
 const slot=(rock,label)=>rock+'/'+norm(label).replace(/[’′]/gu,"'")
 for(const {row,rev,rockRevision,sectorRevision,beforeEvidence,priorKey,fromRock,priorHeading,printedRock} of plan){
  const {owner:id,rock,sector,source,book}=row
  const state=before.get(id),r=state.record,b=before.get(rock).record,s=before.get(sector).record
  const [printed,name,grade,kind]=row.listing.split('|')
  const label=printed.trim().replace(/^(\d+[A-Za-z]?)\.$/,'$1')
  check(/^[0-9a-f]{64}$/.test(source)&&row.readings.length===2&&row.readings.every(v=>/^[0-9a-f]{64}$/.test(v))&&priorKey.includes(source)&&priorKey.split('/').pop().split('.')[0]==='P'+row.page.split('-').pop(),'chapter or page')
  check(state.contributions.length===1&&state.contributions[0].key==='guide_index:'+id&&!state.contributions[0].withdrawn&&state.contributions[0].claimIds.includes(beforeEvidence),'unverified source')
  check(!state.createdByHuman&&!state.pendingUpdate&&!state.pendingCorrections&&!state.reviewHold&&!state.pendingCompletion&&!state.confirmations?.length&&!Object.keys(state.corrections).length,'protected '+id)
  check([s,b,r].every(x=>x.stage!=='ARCHIVED'&&x.visibility==='PUBLIC'&&x.review!=='PENDING'),'inactive '+id)
  if(!b.spatial.point){
   // The reviewed new parent commits to each individual paired observation.
   // links.json uses sorted keys and integral coordinates. Refuse other encodings.
   const bs=before.get(rock),[claim]=bs.contributions
   check(printedRock&&printedRock.id===rock&&printedRock.parent===sector&&printedRock.name===b.name&&printedRock.sha256===source&&printedRock.book===book,'printed parent')
   check(!fromRock&&rockRevision===1&&row.status==='sector_only'&&row.mapEvidence.source===source&&row.panelProof.source===source,'unlocated assignment')
   check(!bs.createdByHuman&&!bs.pendingUpdate&&!bs.pendingCorrections&&!bs.reviewHold&&!bs.pendingCompletion&&!bs.confirmations?.length&&!Object.keys(bs.corrections).length,'protected rock')
   check(bs.contributions.length===1&&claim.key==='guide_index:'+rock&&!claim.withdrawn&&claim.claimIds.length===1,'parent claim')
   check(printedRock.members.includes(digest(JSON.stringify(row)))&&digest(JSON.stringify(printedRock.members))===claim.claimIds[0]&&printedRock.evidence===claim.claimIds[0],'unverified member')
   check(b.sources.length===1&&b.sources[0].guide===book&&norm(b.name)==='boulder '+norm(row.tag)&&norm(s.name)===norm(row.heading),'different printed group')
  }
  check(b.revision===rockRevision&&s.revision===sectorRevision&&b.kind==='BOULDER'&&b.parentId===sector&&s.kind==='SECTOR','placement '+id)
  check(rev===1&&r.revision===rev&&r.kind==='PROBLEM'&&norm(kind)==='problem'&&r.parentId===(fromRock||sector)&&r.climb.sectorId===sector&&r.climb.ownership===(fromRock?'ROCK':'SECTOR')&&r.climb.rockId===fromRock,'current owner '+id)
  if(fromRock===rock){
   check(priorHeading.length===1&&norm(r.climb.locationHint.description).endsWith(' · '+norm(priorHeading[0])),'changed heading')
   const heading=norm(priorHeading[0]).replace(/^boulder /u,'')
   check(heading===norm(b.name)||heading.endsWith(' ('+norm(b.name)+')'),'wrong rock alias')
  }else if(fromRock){
   const old=before.get(fromRock).record
   check(rock!==fromRock&&old.parentId===sector&&old.kind==='BOULDER'&&old.stage!=='ARCHIVED'&&priorHeading.length===1&&norm(priorHeading[0])===norm(b.name)&&norm(r.climb.locationHint.description).endsWith(' · '+norm(b.name)),'different printed rock')
  }
  check(r.grade.system==='Font'&&r.grade.value===grade.trim().toUpperCase()&&norm(name)===norm(r.name)&&!r.printedLabel&&r.sources.length===1&&r.sources[0].guide===book,'facts '+id)
  check(/^[0-9]+[a-z'’′]?$/iu.test(label)&&!labels.has(slot(rock,label)),'invalid or duplicate label')
  labels.add(slot(rock,label))
  const patch=fromRock===rock?{printedLabel:label}:{parentId:rock,printedLabel:label,climb:{...r.climb,ownership:'ROCK',rockId:rock,locationHint:{...r.climb.locationHint,description:[s.name,b.name,'#'+label].join(' · ')}}}
  const next=editRecord(state,{expectedRevision:rev,mutationId:uuid,patch,reset:[]})
  const want={...r,...patch,revision:rev+1}
  const drift=Object.keys({...want,...next.record}).filter(k=>canonicalHash(want[k]??null)!==canonicalHash(next.record[k]??null))
  assert.deepEqual(drift,[],id+' drift '+drift)
  assert.deepEqual(next.contributions,state.contributions)
  changed.set(id,next)
 }
 const after=new Map([...before,...changed])
 const request={operation:'RESOLVE_GUIDE_PROBLEM_ROCKS',plan,before:proof(before),after:proof(after)}
 const hash=canonicalHash(request)
 const summary={hash,mode,count:ids.length}
 if(write){
  assert.equal(hash,expected)
  const graph=await store.loadGraph(c)
  assert.deepEqual(proof(graph),request.before)
  for(const {record:r} of graph.values())if(r.kind==='PROBLEM'&&r.stage!=='ARCHIVED'&&r.printedLabel)
    check(!labels.has(slot(r.parentId,r.printedLabel)),'occupied label '+r.id)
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
