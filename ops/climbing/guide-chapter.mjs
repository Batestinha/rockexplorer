// Sealed chapter CREATE only. No human fallback and no corrections, aliases or trail generation.
import {readFileSync as read} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import pg from 'pg'
import {ClimbingStore} from '../services/climbing-api/dist/store.js'
import {ClimbingRecordSchema,assertClimbingGraph} from '../dist/climbing/model.js'
import {ContributionSchema} from '../dist/climbing/record-state.js'
import {z} from 'zod'
const sha=value=>createHash("sha256").update(value).digest("hex")
const bytes=read('/packet/draft.json'),raw=read('/packet/records.json')
const plan=JSON.parse(bytes),inputs=JSON.parse(raw),hash=sha(bytes)
const uuid=z.string().uuid(),hex=z.string().regex(/^[0-9a-f]{64}$/)
const mutation=uuid.parse(plan.idempotencyKey),sel=plan.selection
assert.equal(plan.contract,'rockexplorer.chapter-create.v1')
assert.equal(plan.stage,'DEVELOPMENT_ADVANCED')
assert.equal(plan.navigation,false)
assert.equal(process.env.EXPECTED_MANIFEST,hash)
assert.equal(plan.recordsSha256,sha(raw))
assert.equal(sel.chapter,hex.parse(plan.chapter))
assert.match(sel.reader,/^[0-9a-f]{40}$/)
for(const name of ['plan','decisions','review','owners','asset','selection'])
  assert.equal(sha(read('/packet/'+name+'.json')),plan.checksums[name])
assert.deepEqual(sel,JSON.parse(read('/packet/selection.json')))
const ids=new Set(),keys=new Set(),walks=new Set(),refs=new Map(plan.parents.map(r=>[uuid.parse(r.id),r]))
const fields=inputs.map(x=>x.contribution.fields),rock=fields[0],bid=inputs[0].id
const media=rock.media[0]
assert.equal(rock.kind,'BOULDER')
assert.equal(rock.name,sel.name)
assert.equal(rock.parentId,sel.sector)
assert.equal(rock.media.length,1)
assert.equal(media.kind,'PHOTO')
assert.equal(media.status,'READY')
assert.equal(media.provider,'CATALOG')
assert(!media.presentation)
assert.equal(media.sha256,hex.parse(plan.asset.sha256))
assert.equal(media.assetId,uuid.parse(plan.asset.assetId))
assert.equal(media.byteSize,plan.asset.byteSize)
hex.parse(plan.asset.receipt)
assert.deepEqual(media.problemIds,inputs.slice(1,1+plan.climbs).map(x=>x.id))
assert.equal(plan.climbs,sel.lines.length)
assert(plan.climbs>0&&inputs.length===1+plan.climbs+plan.walks.length&&inputs.length<=500)
for(const [i,input] of inputs.entries()){
  const {id,contribution:c}=input,f=c.fields
  ids.add(uuid.parse(id))
  assert.deepEqual(input,{id,aliases:[],contribution:{key:'guide_index:'+id,revision:1,withdrawn:false,
    claimIds:[hex.parse(c.claimIds[0])],fields:f}})
  assert.deepEqual(ContributionSchema.parse(c),c)
  assert.deepEqual(ClimbingRecordSchema.parse({id,revision:1,...f}),{id,revision:1,...f})
  assert(f.visibility==='PUBLIC'&&f.stage==='DEVELOPMENT_ADVANCED'&&!f.generated&&!f.line)
  assert.deepEqual(f.spatial,{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]})
  assert.deepEqual(f.segmentIds,[])
  assert.deepEqual(f.sources,[{...sel.source,subjectId:uuid.parse(f.sources[0].subjectId)}])
  if(!i)continue
  if(i<=plan.climbs){
    assert.equal(f.kind,'PROBLEM')
    const [label,name,grade]=sel.lines[i-1]
    assert.equal(f.printedLabel,label)
    assert.equal(f.name,name)
    assert.deepEqual(f.grade,{system:'Font',value:grade})
    assert(f.parentId===bid&&f.climb.rockId===bid&&f.climb.sectorId===sel.sector&&f.climb.ownership==='ROCK')
    assert(!f.climb.drawings.length&&f.climb.processing.some(p=>p.element==='location'&&p.status==='PENDING'))
    assert.deepEqual(f.media,rock.media)
    keys.add(c.claimIds[0])
  }else{
    const w=plan.walks[i-plan.climbs-1]
    assert.equal(f.kind,'APPROACH')
    assert(!w.line&&!w.segmentIds.length&&!w.holds.length&&w.gaps&&w.description)
    assert.equal(f.description,w.description+'\n\n'+w.gaps)
    for(const k of ['parentId','sectorId','parkingId','name'])assert.equal(f[k],w[k])
    assert.equal(refs.get(f.sectorId).revision,w.sectorRevision)
    assert.equal(refs.get(f.parkingId).revision,w.parkingRevision)
    assert.equal(refs.get(f.sectorId).parent,f.parentId)
    assert.equal(refs.get(f.parkingId).parent,f.parentId)
    assert.deepEqual(f.sourceAccess,{minutes:w.minutes,metres:w.metres,lineOrigin:null})
    assert(!f.computedApproach&&!f.rockIds&&!f.approachMetrics&&!f.approachTerminal&&!f.media.length)
    walks.add(f.sectorId+'/'+f.parkingId)
  }
}
assert.equal(ids.size,inputs.length)
assert.equal(keys.size,plan.climbs)
assert.equal(walks.size,plan.walks.length)
import {createPublicKey,randomBytes,verify as verifySignature} from 'node:crypto'
import {get} from 'node:http'
async function machineGrant(){
  const nonce=randomBytes(32).toString('hex')
  const {bytes,signature}=await new Promise((resolve,reject)=>{
    const req=get({socketPath:'/authority/verify.sock',path:'/verify/'+nonce,agent:false,
        signal:AbortSignal.timeout(5000)},res=>{
      const chunks=[]
      let size=0
      res.on('error',reject)
      if(res.statusCode!==200){res.resume();reject(Error('Guide authorization unavailable'));return}
      res.on('data',data=>{
        size+=data.length
        if(size>4096)res.destroy(Error('Oversize grant'))
        else chunks.push(data)
      })
      res.on('end',()=>resolve({bytes:Buffer.concat(chunks),signature:res.headers['x-topomare-grant-signature']}))
    })
    req.on('error',reject)
  })
  const pin=Buffer.from(read('/run/secrets/guide-authority.pub','utf8').trim(),'base64')
  assert.equal(pin.length,32)
  const publicKey=createPublicKey({format:'jwk',key:{kty:'OKP',crv:'Ed25519',x:pin.toString('base64url')}})
  assert(verifySignature(null,bytes,publicKey,Buffer.from(signature,'base64')))
  const response=JSON.parse(bytes)
  const {actor,expires}=response.grant
  const id=uuid.parse(process.env.GUIDE_INDEX_ID)
  assert(Number.isSafeInteger(expires)&&expires>Date.now()/1000&&expires<=Math.ceil(Date.now()/1000)+3600)
  assert.deepEqual(response,{nonce,grant:{
    contract:'platform.guide-index.v1',kind:'SERVICE',destination:'rockdb',operation:'CREATE',
    actor:uuid.parse(actor),id,expires,request:mutation,manifest:hash,recordsHash:sha(raw),
    importer:sha(read(new URL(import.meta.url))),climbs:keys.size,records:ids.size
  }})
  return {id:'service:rockingest',decisionId:id}
}
const action=process.env.GUIDE_ACTION
assert(['validate','verify-machine','rehearse-machine','publish-machine'].includes(action))
if(action==='validate'){console.log(JSON.stringify({validated:ids.size,climbs:keys.size,walks:walks.size}));process.exit(0)}
const actor=await machineGrant()
if(action==='verify-machine'){console.log('Platform grant verified');process.exit(0)}
const commit=action==='publish-machine'
const pool=new pg.Pool({connectionString:read(process.env.CLIMBING_DATABASE_URL_FILE,'utf8').trim(),
  max:1,connectionTimeoutMillis:5000,options:'-c jit=off -c enable_seqscan=off -c enable_hashjoin=off -c enable_mergejoin=off -c lock_timeout=1500 -c statement_timeout=30000'})
const store=new ClimbingStore(pool)
const db=await pool.connect()
const norm=s=>(s??'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
try{
 await db.query("BEGIN")
 await db.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))")
 assert((await db.query('SELECT active FROM climbing.contract_activation WHERE version=2')).rows[0]?.active)
 const changes=async()=> (await db.query("SELECT record_id,revision,actor,decision_id,state->'record' r FROM climbing.changes WHERE mutation_id=$1 ORDER BY record_id",[mutation])).rows
 assert.equal((await changes()).length,0,'Already applied. Verify existing receipt.')
 const snap=await store.sourceSnapshot(db)
 for(const id of ids)assert(!snap.states.has(id)&&!snap.aliases.has(id),'Identity collision')
 for(const [id,p] of refs){
   const s=snap.states.get(id),r=s?.record
   assert(r&&r.name===p.name&&r.kind===p.kind&&r.revision===p.revision&&r.parentId===p.parent)
   assert(r.stage!=='ARCHIVED'&&r.visibility==='PUBLIC'&&!r.obsolete&&!r.approachNotStated&&!s.reviewHold&&!s.pendingUpdate)
   assert.deepEqual(r.spatial.point?.coordinates??null,p.point)
 }
 for(const w of plan.walks){
   const parking=snap.states.get(w.parkingId).record,sector=snap.states.get(w.sectorId).record
   assert(parking.kind==='PARKING'&&parking.spatial.point&&parking.sectorIds.includes(w.sectorId))
   assert(sector.kind==='SECTOR'&&sector.container.access.parkingIds.includes(w.parkingId))
 }
 const retired=sel.archived.map(([id])=>uuid.parse(id))
 const retiredSet=new Set(retired)
 assert.equal(retiredSet.size,1+keys.size)
 for(const [i,[id,name,rev]] of sel.archived.entries()){
   const s=snap.states.get(id),r=s?.record
   assert(r&&r.stage==='ARCHIVED'&&r.revision===rev&&r.kind===fields[i].kind&&r.name===name)
   assert(r.parentId===(i?retired[0]:sel.sector)&&(!i||r.printedLabel===fields[i].printedLabel&&r.name===fields[i].name))
   assert(!s.createdByHuman&&!s.reviewHold&&!s.pendingCorrections&&!s.pendingUpdate&&!s.confirmations?.length)
   // A legacy withdrawal leaves a tombstone on each problem, never on a boulder.
   // No general pending-completion exception. Require the exact automatic
   // withdrawal, no remaining claims and no new work on either problem.
   assert(s.contributions.length>0&&s.contributions.every(c=>c.withdrawn&&c.key.startsWith('climbing_ingest:')))
   assert.deepEqual(s.pendingCompletion,i?{requestId:sel.retirement}:undefined)
   if(i)assert.deepEqual(s.corrections,{presentation:{photoId:null,documentId:null,mediaOrder:[],
     stableCode:null,numberingPending:false,numberingRevision:0}})
   else assert.deepEqual(s.corrections,{})
   assert(!snap.aliases.has(id)||snap.aliases.get(id)===id)
 }
 assert.equal(sel.retirement,'2e0c20a4-2dc0-4075-a4fd-e1c18a21ca86')
 const history=await db.query("SELECT record_id, bool_and(actor LIKE 'service:%' OR actor='migration:climbing-core') safe, bool_or(actor='service:rockexplorer:retire-unverified-imports' AND mutation_id=$2 AND state#>>'{record,stage}'='ARCHIVED') retired FROM climbing.changes WHERE record_id=ANY($1::text[]) GROUP BY record_id",[retired,uuid.parse(sel.retirement)])
 assert(history.rowCount===retired.length&&history.rows.every(x=>x.safe&&x.retired),'Retirement history')
 assert(!(await db.query("SELECT 1 FROM climbing.climb_heads WHERE operation='UPSERT' AND (climb_id=ANY($1::text[]) OR context_ids && $1::text[]) LIMIT 1",[retired])).rowCount,'Logbook reference')
 const all=[...snap.states.values()].map(s=>s.record)
 const names=new Set(sel.lines.map(x=>norm(x[1])))
 for(const r of all){
   if(retiredSet.has(r.id))continue
   if(r.kind==='BOULDER'&&r.parentId===sel.sector)
      assert(![sel.name,sel.archived[0][1],'Boulder '+sel.heading.split(' ')[1]].map(norm).includes(norm(r.name)),'Boulder collision')
   if(r.kind==='PROBLEM'&&r.climb?.sectorId===sel.sector)assert(!names.has(norm(r.name)),'Problem collision')
   if(r.stage!=='ARCHIVED'&&r.kind==='APPROACH')assert(!walks.has(r.sectorId+'/'+r.parkingId),'Walk collision')
   if(r.stage!=='ARCHIVED')assert(!retiredSet.has(r.parentId))
 }
 assertClimbingGraph([...all,...inputs.map(x=>({id:x.id,revision:1,...x.contribution.fields}))])
 await store.projectSources(db,actor,mutation,inputs,snap)
 await db.query('SET CONSTRAINTS ALL IMMEDIATE')
 const rows=await changes()
 assert.deepEqual(rows.map(x=>x.record_id),[...ids].sort())
 for(const row of rows){
   assert(row.actor===actor.id&&row.decision_id===actor.decisionId&&Number(row.revision)===1)
   const f=inputs.find(x=>x.id===row.record_id).contribution.fields
   for(const [k,v] of Object.entries(f))assert.deepEqual(row.r[k],v,k)
 }
 const review=sha(JSON.stringify(rows))
 if(commit)assert.equal(review,process.env.REHEARSED)
 assert.deepEqual(await machineGrant(),actor)
 await db.query(commit?'COMMIT':'ROLLBACK')
 console.log(JSON.stringify({committed:commit,mutation,hash,review,created:[...ids],walks:walks.size,climbs:keys.size}))
} catch(e){await db.query('ROLLBACK');throw e}
finally{db.release();await pool.end()}
