// Mount both modules at /workspace/ops in the pinned climbing API image.
// preview > /review/preview.json (private recovery material), then run
// rehearse HASH, apply HASH > /review/apply.json. For the sector manifests
// follow with preview - unlink > /review/unlink-preview.json, rehearse HASH2
// unlink, apply HASH2 unlink, then verify HASH. Store files privately, readable
// by the operator. Reject changes to the source states between passes.
import {readFileSync as read} from 'node:fs'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import pg from 'pg'
import {ClimbingStore} from '../services/climbing-api/dist/store.js'
import {canonicalHash} from '../services/climbing-api/dist/canonical-hash.js'
import {editRecord,previewPendingUpdate,resolveRecordState,RecordStateSchema} from '../dist/climbing/record-state.js'
import {selectAccess,manual,remnants} from './guide-access-selection.mjs'

const [mode,expected,action]=process.argv.slice(2)
assert.ok(['preview','rehearse','apply','verify'].includes(mode))
assert.ok(action===undefined||action==='unlink'&&mode!=='verify')
const unlink=action==='unlink'
const write=['rehearse','apply'].includes(mode)
const uuid=randomUUID(),actor={id:'service:rockexplorer:guide-access-retirement',decisionId:'user:guide-access-1225',scope:['PUBLIC']}
const db=new pg.Pool({connectionString:read('/run/secrets/api-database-url','utf8').trim(),max:mode==='verify'?2:1,
 options:'-c statement_timeout=42000 -c lock_timeout=4000 -c jit=off'})
const store=new ClimbingStore(db)
const c=await db.connect()
const snapshot=async keys=>new Map((await c.query('SELECT id,state FROM climbing.records WHERE id=ANY($1::text[])',[keys])).rows.map(r=>[r.id,RecordStateSchema.parse(r.state)]))
const active=async()=>(await c.query("SELECT id FROM climbing.records WHERE state#>>'{record,kind}' IN ('APPROACH','PATH_SEGMENT','PARKING') AND state#>>'{record,stage}'<>'ARCHIVED' ORDER BY id")).rows.map(r=>r.id)
const proof=(graph,keys)=>Object.fromEntries(keys.map(id=>[id,canonicalHash(graph.get(id))]))
async function verify(){
 const {request}=JSON.parse(read('/review/preview.json','utf8'))
 assert.equal(canonicalHash(request),expected)
 const ids=Object.keys(request.reasons),keys=Object.keys(request.before)
 const states=await snapshot(keys)
 assert.deepEqual(proof(states,keys),request.after)
 const retained=keys.filter(id=>!ids.includes(id)).sort()
 assert.deepEqual(await active(),retained)
 const index=await store.explorer(['PUBLIC'])
 const sectors=new Set()
 for(const [id,{record:r}] of states){
  const view=index.item(id)?.view
  if(ids.includes(id))assert.ok(!view,id)
  else if(r.kind!=='PATH_SEGMENT')assert.equal(view?.record.revision,r.revision,id)
  if(r.kind==='APPROACH')sectors.add(r.sectorId)
 }
 for(const id of sectors){
  const view=index.item(id)?.view
  assert.ok(view,id)
  assert.deepEqual(view.access.filter(a=>a.kind==='APPROACH').map(a=>a.id).sort(),
    manual.filter(k=>states.get(k).record.sectorId===id))
  assert.ok(!view.access.some(a=>ids.includes(a.id)))
  assert.ok(!view.record.container?.access?.approachIds.some(k=>ids.includes(k)))
 }
 console.log(JSON.stringify({retired:ids.length,retained:retained.length,sectors:sectors.size,manual:manual.length}))
}
// The sector preparation manifest stores a separate list of approach IDs.
// It isn't an edge in the owner's structural or projection reference indexes.
async function detach(){
 const retired=JSON.parse(read('/review/preview.json','utf8'))
 const receipt=JSON.parse(read('/review/apply.json','utf8'))
 assert.equal(canonicalHash(retired.request),receipt.hash)
 const mutation=await c.query('SELECT request_sha256 FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor.id,receipt.mutationId])
 assert.equal(mutation.rows[0].request_sha256,receipt.hash)
 const retiredIds=Object.keys(retired.request.reasons)
 assert.deepEqual(proof(await snapshot(Object.keys(retired.request.after)),Object.keys(retired.request.after)),retired.request.after)
 const ids=retiredIds.filter(k=>retired.request.reasons[k]==='import')
 assert.equal(ids.length,89)
 const keys=(await c.query(`SELECT id FROM climbing.records WHERE state#>>'{record,kind}'='SECTOR'
  AND state#>>'{record,stage}'<>'ARCHIVED' AND (state#>'{record,container,access,approachIds}') ?| $1::text[] ORDER BY id`,[ids])).rows.map(r=>r.id)
 assert.equal(keys.length,26)
 const before=await snapshot(keys),changed=new Map()
 let links=0,pending=0
 function cleared(container){
  const access=container.access
  assert.ok(access.approachIds.length&&access.approachIds.every(k=>ids.includes(k)))
  return {...container,access:{...access,complete:false,approachIds:[],missing:[...new Set([...access.missing,'approach'])]}}
 }
 for(const [id,s] of before){
  const r=s.record,container=cleared(r.container)
  links+=r.container.access.approachIds.length
  assert.ok(!s.pendingCorrections&&!s.reviewHold&&!s.pendingCompletion&&!s.createdByHuman&&r.visibility==='PUBLIC')
  // Only modify the resolved access lists. Never rewrite a signed source contribution
  // or accept a held revision. Keep distinct map preparations in both views.
  const next=structuredClone(s)
  next.corrections.container=container
  if(s.pendingUpdate){
   pending++
   const shown=previewPendingUpdate(s)
   next.pendingCorrections={container:cleared(shown.container)}
  }
  next.record=resolveRecordState(next)
  assert.deepEqual(next.record,{...r,container,revision:r.revision+1},id)
  const parsed=RecordStateSchema.parse(next)
  assert.deepEqual(parsed.contributions,s.contributions)
  assert.deepEqual(parsed.pendingUpdate,s.pendingUpdate)
  if(s.pendingUpdate){
   const shown=previewPendingUpdate(s)
   assert.deepEqual(previewPendingUpdate(parsed),{...shown,container:cleared(shown.container),revision:r.revision+1},id)
  }
  changed.set(id,parsed)
 }
 assert.equal(links,51)
 assert.equal(pending,2)
 return {keys,before,changed,request:{operation:'GUIDE_ACCESS_UNLINK',retirement:receipt.mutationId,links,pending,
  before:proof(before,keys),after:proof(changed,keys)}}
}
async function retire(){
 const keys=await active(),before=await snapshot(keys),changed=new Map()
 const {reasons,protectedPaths}=selectAccess(before)
 const ids=[...reasons.keys()].sort(),group=reason=>ids.filter(id=>reasons.get(id)===reason)
 assert.deepEqual(keys.filter(k=>before.get(k).record.kind==='APPROACH'&&!reasons.has(k)),manual)
 assert.equal(protectedPaths.size,12)
 assert.equal(keys.filter(k=>before.get(k).record.kind==='PARKING').length,36)
 assert.equal(group('import').length,89)
 assert.equal(group('support').length,54)
 assert.deepEqual(group('remnant'),remnants)
 assert.equal(keys.length,203)
 const human=await c.query("SELECT DISTINCT record_id FROM climbing.changes WHERE record_id=ANY($1::text[]) AND actor NOT LIKE 'service:%' AND NOT(actor='migration:climbing-core' AND operation='CREATE')",[ids])
 assert.deepEqual(human.rows,[])
 const refs=await c.query(`SELECT target_id,record_id FROM (SELECT target_id,record_id FROM climbing.structural_references WHERE target_id=ANY($1::text[])
   UNION SELECT target_id,record_id FROM climbing.projection_references WHERE target_id=ANY($1::text[])
   UNION SELECT target_id,record_id FROM climbing.read_dependencies WHERE target_id=ANY($1::text[])) refs
   JOIN climbing.records r ON r.id=refs.record_id WHERE r.state#>>'{record,stage}'<>'ARCHIVED' AND NOT(record_id=ANY($1::text[]))`,[ids])
 assert.deepEqual(refs.rows,[])
 for(const id of ids){
  const s=before.get(id),r=s.record
  const next=editRecord(s,{expectedRevision:r.revision,mutationId:uuid,patch:{stage:'ARCHIVED'},reset:[]})
  const want={...r,stage:'ARCHIVED',revision:r.revision+1}
  // Resolution of old generated connectors materializes the empty default.
  if(!want.sourceResolution&&next.record.sourceResolution&&r.generated)want.sourceResolution={unresolved:[]}
  assert.deepEqual(next.record,want,id)
  assert.deepEqual(next.contributions,s.contributions)
  assert.deepEqual({...resolveRecordState(next),revision:want.revision},want)
  changed.set(id,next)
 }
 const request={operation:'GUIDE_ACCESS_RETIREMENT',reasons:Object.fromEntries(reasons),before:proof(before,keys),after:proof(new Map([...before,...changed]),keys)}
 return {keys,before,changed,request}
}
async function run(){
 await c.query(write?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
 if(write)await c.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))")
 const {keys,before,changed,request}=await (unlink?detach():retire())
 const ids=[...changed.keys()].sort()
 const hash=canonicalHash(request)
 const summary=unlink?{hash,mode,sectors:ids.length,links:request.links,pending:request.pending}:{hash,mode,retired:ids.length,protected:keys.length-ids.length}
 if(write){
  assert.equal(hash,expected)
  const backup=JSON.parse(read(unlink?'/review/unlink-preview.json':'/review/preview.json','utf8'))
  assert.deepEqual(backup.request,request)
  assert.deepEqual(proof(new Map(Object.entries(backup.states)),keys),request.before)
  const graph=await store.loadGraph(c)
  assert.deepEqual(proof(graph,keys),request.before)
  await store.persistGraph(c,actor,uuid,graph,changed,new Map(),'SOURCE_WITHDRAWAL')
  assert.deepEqual([...changed.keys()].sort(),ids)
  const response={mutationId:uuid,hash,records:ids}
  await c.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',[actor.id,uuid,hash,JSON.stringify(response),JSON.stringify(request)])
  assert.deepEqual(proof(await snapshot(keys),keys),request.after)
  const changes=(await c.query('SELECT record_id FROM climbing.changes WHERE mutation_id=$1',[uuid])).rows.map(row=>row.record_id).sort()
  assert.deepEqual(changes,ids)
  summary.mutationId=uuid
 }
 await c.query(mode==='apply'?'COMMIT':'ROLLBACK')
 assert.deepEqual(proof(await snapshot(keys),keys),mode==='apply'?request.after:request.before)
 console.log(JSON.stringify(write?summary:{...summary,request,states:Object.fromEntries(before)}))
}
try{
 if(mode==='verify')await verify()
 else await run()
}catch(e){await c.query('ROLLBACK');console.error(String(e).slice(0,540),e.stack?.split('\n').slice(-5));process.exitCode=1}
finally{c.release();await db.end()}
