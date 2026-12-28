// Installed as /workspace/ops/chapter-owner.mjs in the pinned climbing owner runtime.
// Replay reads a private snapshot with no network. Publication requires all grants together.
import assert from 'node:assert/strict'
import {readFileSync as read} from 'node:fs'
import {createHash,createPublicKey,verify,randomBytes} from 'node:crypto'
import {get} from 'node:http'
import pg from 'pg'
import {ClimbingStore} from '../services/climbing-api/dist/store.js'
import {ContributionSchema,RecordStateSchema,editRecord,newSourceRecord} from '../dist/climbing/record-state.js'
import {ClimbingRecordSchema,assertClimbingGraph} from '../dist/climbing/model.js'

const sha=b=>createHash('sha256').update(b).digest('hex')
const importer=sha(read(new URL(import.meta.url)))
const uuid=x=>{assert.match(x,/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);return x}
const hex=x=>{assert.match(x,/^[a-f0-9]{64}$/);return x}
const stage='DEVELOPMENT_ADVANCED'
const file=(name,expected)=>{
  const raw=read('/packet/'+name+'.json')
  assert.equal(sha(raw),hex(expected))
  return JSON.parse(raw)
}
const hash=process.env.EXPECTED_MANIFEST
const m=file('manifest',hash)
const mode=process.env.GUIDE_ACTION
assert(['offline','rehearse-machine','publish-machine','lookup'].includes(mode))
assert.equal(m.preview,mode==='offline')
assert.equal(m.importer,importer)
assert.equal(m.contract,'rockexplorer.chapter-batch.v1')
assert.equal(m.stage,stage)
uuid(m.request)
const inputs=file('records',m.recordsSha256)
const policy=file('policy',m.policy)
const assets=file('images',m.images)
assert.equal(m.chapter,hex(policy.chapter))
uuid(policy.retirement)
const inquiry=hex(policy.inquiry)
assert.equal(policy.mode,'linked-formations-v1')
assert.equal(policy.positions.length,0)
function estimate(id,ref,spatial,map){
  const pos=policy.estimates[id]
  assert(inquiry&&pos.basis.trim()&&pos.sources.includes(map.page)&&['estimated','very_uncertain'].includes(pos.certainty))
  const [lng,lat]=pos.point
  assert(Number.isFinite(lng)&&Number.isFinite(lat)&&Math.abs(lng)<=180&&Math.abs(lat)<=90)
  assert(Number.isFinite(pos.horizontalUncertaintyMetres)&&pos.horizontalUncertaintyMetres>0)
  assert.deepEqual(spatial,{point:{type:'Point',coordinates:pos.point},precision:'SKETCH',
    horizontalUncertaintyMetres:pos.horizontalUncertaintyMetres,footprint:null,evidenceIds:[hex(ref)]})
}
const created=new Map(),edits=new Map(),packets=new Map(),groups=new Map()
for(const x of inputs){
  const c=x.contribution,f=c.fields
  assert.deepEqual(x,{id:uuid(x.id),aliases:[],contribution:{key:'guide_index:'+x.id,revision:1,withdrawn:false,
    fields:f,claimIds:[hex(c.claimIds[0])]}})
  assert.deepEqual(ContributionSchema.parse(c),c)
  assert.deepEqual(ClimbingRecordSchema.parse({id:x.id,revision:1,...f}),{id:x.id,revision:1,...f})
  assert(['BOULDER','PROBLEM'].includes(f.kind)&&!f.generated&&f.visibility==='PUBLIC'&&f.stage===stage)
  assert(!f.line&&!f.segmentIds.length&&!f.spatial.footprint)
  if(f.spatial.point){
    assert(inquiry&&f.kind==='BOULDER')
    const group=m.groups.find(g=>g.id===x.id)
    assert.equal(group.ref,c.claimIds[0])
    estimate(x.id,group.ref,f.spatial,group.map)
  }else assert.equal(f.spatial.precision,'UNKNOWN')
  assert.deepEqual(f.sources,[{...policy.source,subjectId:uuid(f.sources[0].subjectId)}])
  assert(!created.has(x.id))
  created.set(x.id,f)
}
for(const [sector,h] of Object.entries(m.amendments)){
  const p=file(uuid(sector)+'/revision',h)
  assert(p.importer===importer&&p.operation==='AMEND'&&p.original===m.chapter&&p.scope===policy.scopes[sector])
  assert(p.sourceId===policy.source.sourceId&&p.guide===policy.source.guide&&p.plan.sectorId===sector)
  assert(p.plan.comparison===m.recordsSha256&&p.plan.actions.length===p.edits.length&&p.edits.length>0&&p.edits.length<=128)
  uuid(p.request);uuid(p.scope)
  for(const [i,e] of p.edits.entries()){
    assert.deepEqual(p.plan.actions[i],{recordId:uuid(e.recordId),revision:e.revision,decision:'enrich',finding:sha(JSON.stringify(e))})
    assert(!created.has(e.recordId)&&!edits.has(e.recordId))
    edits.set(e.recordId,e)
  }
  packets.set(sector,p)
}
const labels=new Set(),problems=new Set()
for(const [i,g] of m.groups.entries()){
  const b=created.get(g.id),check=policy.groups[i]
  assert(b.kind==='BOULDER'&&b.parentId===g.sector&&b.name===g.name&&g.name===check.name&&!groups.has(g.id))
  assert(g.ref===check.ref&&g.key===check.key&&g.sector===check.sector&&g.lines.length)
  assert.deepEqual(g.map,check.map)
  assert.deepEqual(b.media,g.photos)
  assert.deepEqual(g.lines.map(l=>[l.printed,l.name,l.grade]),check.legend)
  groups.set(g.id,g)
  for(const photo of g.photos){
    const asset=Object.values(assets).find(a=>a.sha256===photo.sha256)
    if(!m.preview)hex(asset.receipt)
    assert(photo.assetId===asset.assetId&&photo.byteSize===asset.byteSize&&photo.status==='READY')
    assert(photo.kind==='PHOTO'&&photo.provider==='CATALOG'&&!photo.presentation&&!photo.publication)
    assert(photo.problemIds.length&&new Set(photo.problemIds).size===photo.problemIds.length)
    for(const id of photo.problemIds)assert(g.lines.some(x=>x.id===id))
  }
  for(const [j,l] of g.lines.entries()){
    const k=g.id+'/'+l.printed
    assert(l.rock===g.id&&l.sector===g.sector&&l.printed&&!labels.has(k)&&!problems.has(l.id))
    labels.add(k);problems.add(l.id)
    const photos=g.photos.filter(x=>x.problemIds.includes(l.id))
    assert.equal(photos.length,1)
    if(l.action==='create'){
      const f=created.get(l.id)
      assert(f.kind==='PROBLEM'&&f.parentId===g.id&&f.climb.rockId===g.id&&f.climb.sectorId===g.sector)
      assert(f.name===l.name&&f.printedLabel===l.printed&&(f.grade?.value??null)===l.grade&&f.description===check.text[j])
      assert(f.climb.drawings.length===0&&f.climb.processing.some(w=>w.element==='location'))
      assert.deepEqual(f.media,photos)
    }else{
      const e=edits.get(l.id)
      assert(l.action==='reparent'&&e.name===l.name&&e.grade===l.grade&&e.source===l.source&&e.rock===g.id)
      assert(e.revision===l.ownerRevision&&e.printedLabel===l.printed&&e.description===check.text[j])
      assert(packets.get(g.sector).edits.includes(e)&&e.sectorRevision===g.revision)
      assert.deepEqual(e.media,photos)
    }
  }
}
assert.equal(created.size,groups.size+m.climbs)
const positions=[...edits.values()].filter(e=>e.spatial)
assert.deepEqual(positions.slice().sort((a,b)=>a.recordId.localeCompare(b.recordId)),
  (inquiry?policy.positions.slice():[]).sort((a,b)=>a.recordId.localeCompare(b.recordId)))
assert.equal(problems.size,m.climbs+edits.size-positions.length)
assert(m.climbs>0&&created.size<=500&&m.groups.length===policy.groups.length)

function project(states){
  const retired=new Set(m.retired.map(x=>x.id))
  assert.equal(retired.size,m.retired.length)
  assert.equal(retired.size,groups.size+problems.size)
  for(const old of m.retired){
    const s=states.get(old.id),r=s.record
    assert(r.stage==='ARCHIVED'&&r.revision===old.revision&&r.name===old.name&&r.parentId===old.parent&&r.kind===old.kind)
    assert(!s.createdByHuman&&!s.pendingUpdate&&!s.pendingCorrections&&!s.reviewHold&&!s.confirmations?.length)
    assert(s.contributions.length&&s.contributions.every(c=>c.withdrawn&&c.key.startsWith('climbing_ingest:')))
    if(r.kind==='PROBLEM'){
      assert.equal(r.printedLabel,old.number)
      assert.deepEqual(s.pendingCompletion,{requestId:policy.retirement})
      assert.deepEqual(s.corrections,{presentation:{photoId:null,documentId:null,mediaOrder:[],
        stableCode:null,numberingPending:false,numberingRevision:0}})
    }else{
      assert(!s.pendingCompletion)
      assert.deepEqual(s.corrections,{})
    }
  }
  for(const id of created.keys())assert(!states.has(id),'New ID already used')
  for(const g of groups.values()){
    const sector=states.get(g.sector).record
    assert(sector.kind==='SECTOR'&&sector.revision===g.revision&&sector.stage!=='ARCHIVED'&&!sector.obsolete&&sector.visibility==='PUBLIC')
    const norm=name=>name.normalize('NFC').replace(/[′’]/g,"'").replace(/^boulder\s+/i,'').replace(/\s*\(.*?\)$/,'').toLowerCase()
    assert(m.retired.some(r=>r.id===g.old&&r.parent===g.sector&&(inquiry?norm(r.name)===norm(g.name):r.name===g.name)))
    const prior=m.retired.filter(r=>r.parent===g.old&&r.kind==='PROBLEM')
    assert.equal(prior.length,g.lines.length)
    for(const l of g.lines){
      assert(prior.some(r=>r.id===l.prior&&r.number===l.printed&&r.name===(l.name||'Problem '+l.printed)))
      if(l.grade===null)assert(l.action==='create'&&l.gradeOmitted===true&&l.name)
    }
    for(const {record:r} of states.values()){
      if(retired.has(r.id))continue
      assert.notEqual(r.parentId,g.old,'Unaccounted historical child')
      if(r.kind==='BOULDER'&&r.parentId===g.sector)assert(![norm(g.name),norm(g.key)].includes(norm(r.name)),'Duplicate boulder')
      if(r.kind==='PROBLEM'&&r.climb?.sectorId===g.sector&&r.name)
        assert(!g.lines.some(l=>l.id!==r.id&&l.name.toLowerCase()===r.name.toLowerCase()),'Duplicate climb')
    }
  }
  const changed=new Map()
  for(const [id,e] of edits){
    const s=states.get(id),r=s.record,p=packets.get(e.spatial?e.sector:groups.get(e.rock).sector)
    if(e.spatial){
      estimate(id,e.ref,e.spatial,e.map)
      assert(p.edits.includes(e)&&r.kind==='BOULDER'&&r.parentId===e.sector&&r.revision===e.revision&&r.name===e.name)
      const sector=states.get(e.sector).record
      assert(sector.kind==='SECTOR'&&sector.revision===e.sectorRevision&&sector.stage!=='ARCHIVED'&&!sector.obsolete)
      assert(!r.spatial.point&&!r.spatial.footprint&&!r.spatial.measurement&&!r.spatial.evidenceIds.length)
      assert(r.stage===stage&&r.visibility==='PUBLIC'&&!r.obsolete&&r.review!=='PENDING')
      assert(!s.createdByHuman&&!s.pendingUpdate&&!s.pendingCompletion&&!s.pendingCorrections&&!s.reviewHold&&!s.confirmations?.length)
      assert(Object.keys(s.corrections).every(k=>k==='stage')&&r.sources.length===1&&r.sources[0].sourceId===p.sourceId)
      assert(s.contributions.length===1&&s.contributions[0].key==='guide_index:'+id&&!s.contributions[0].withdrawn)
      const patch={spatial:e.spatial}
      const next=editRecord(s,{expectedRevision:e.revision,mutationId:p.request,patch,reset:[]},[])
      assert.deepEqual(next,{...s,record:{...r,...patch,revision:r.revision+1},corrections:{...s.corrections,...patch}})
      changed.set(id,next)
      continue
    }
    assert(r.kind==='PROBLEM'&&r.parentId===p.plan.sectorId&&r.climb.ownership==='SECTOR'&&!r.climb.rockId)
    assert(r.name===e.name&&r.grade.value===e.grade&&r.revision===e.revision&&!r.description&&!r.media.length)
    assert(!r.printedLabel||r.printedLabel===e.printedLabel)
    assert(r.stage===stage&&r.visibility==='PUBLIC'&&!r.obsolete&&r.review!=='PENDING'&&!r.climb.drawings.length)
    assert(!s.createdByHuman&&!s.pendingUpdate&&!s.pendingCompletion&&!s.pendingCorrections&&!s.reviewHold)
    assert(!r.obsolete&&!s.suppressedMediaIds?.length&&!s.confirmations?.length&&!s.providerMedia?.length)
    assert.deepEqual(s.corrections,{stage})
    for(const vote of [r.ratings?.quality,r.ratings?.grade])assert(!vote?.voters&&!vote?.everEstablished)
    assert(r.sources.length===1&&r.sources[0].sourceId===p.sourceId&&r.sources[0].guide===p.guide)
    assert(s.contributions.length===1&&s.contributions[0].key==='guide_index:'+id&&!s.contributions[0].withdrawn)
    const patch={parentId:e.rock,printedLabel:e.printedLabel,media:e.media,description:e.description,
      climb:{...r.climb,ownership:'ROCK',rockId:e.rock,processing:r.climb.processing.filter(x=>x.element!=='photograph')}}
    const next=editRecord(s,{expectedRevision:e.revision,mutationId:p.request,patch,reset:[]},e.media)
    assert.deepEqual(next,{...s,record:{...r,...patch,revision:r.revision+1},corrections:{...s.corrections,...patch}})
    changed.set(id,next)
  }
  return changed
}
if(mode==='offline'){
  const states=new Map(JSON.parse(read('/snapshot/states.json')).map(x=>{
    const s=RecordStateSchema.parse(x);return [s.record.id,s]
  }))
  const changed=project(states)
  for(const x of inputs)changed.set(x.id,newSourceRecord(x.id,x.contribution))
  for(const [id,s] of changed)assert(s.record.stage===stage&&s.record.id===id)
  console.log(JSON.stringify({offline:true,created:created.size,amended:edits.size,records:[...changed.values()].map(s=>s.record)}))
  await new Promise(resolve=>process.stdout.write("",resolve))
  process.exit(0)
}
const pin=Buffer.from(read('/run/secrets/guide-authority.pub','utf8').trim(),'base64')
assert.equal(pin.length,32)
const publicKey=createPublicKey({format:'jwk',key:{kty:'OKP',crv:'Ed25519',x:pin.toString('base64url')}})
async function authorize(name,expected){
  const nonce=randomBytes(32).toString('hex')
  const {bytes,sig}=await new Promise((resolve,reject)=>{
    const req=get({socketPath:'/authority/'+name+'/verify.sock',path:'/verify/'+nonce,agent:false,
        signal:AbortSignal.timeout(6000)},res=>{
      const chunks=[]
      let size=0
      res.on('error',reject)
      if(res.statusCode!==200){res.resume();reject(Error('Grant unavailable: '+name));return}
      res.on('data',data=>{
        size+=data.length
        if(size>4096)res.destroy(Error('Oversize grant'))
        else chunks.push(data)
      })
      res.on('end',()=>resolve({bytes:Buffer.concat(chunks),sig:res.headers['x-topomare-grant-signature']}))
    })
    req.on('error',reject)
  })
  assert(verify(null,bytes,publicKey,Buffer.from(sig,'base64')))
  const response=JSON.parse(bytes)
  const {id,actor,expires}=response.grant
  const now=Date.now()/1000
  assert(Number.isSafeInteger(expires)&&now<expires&&expires<=now+3601)
  assert.deepEqual(response,{nonce,grant:{kind:'SERVICE',destination:'rockdb',actor:uuid(actor),expires,
    id:uuid(id),importer,...expected}})
  return response.grant
}
async function grants(){
  const create=await authorize('create',{contract:'platform.guide-index.v1',operation:'CREATE',
    id:uuid(process.env.GUIDE_INDEX_ID),request:m.request,manifest:hash,recordsHash:m.recordsSha256,
    climbs:m.climbs,records:inputs.length})
  const result={create}
  for(const [sector,p] of packets){
    const revision=await authorize(sector,{contract:'platform.guide-revision.v1',operation:'AMEND',
      request:p.request,sector,original:m.chapter,scope:p.scope,manifest:m.amendments[sector],actions:p.edits.length})
    assert.equal(revision.actor,create.actor)
    result[sector]=revision
  }
  return result
}
const live=mode==='publish-machine'
const actor='service:rockingest'
const db=new pg.Pool({connectionString:read('/run/secrets/api-database-url','utf8').trim(),max:1,
  connectionTimeoutMillis:5000,options:'-c jit=off -c enable_seqscan=off -c enable_mergejoin=off -c enable_hashjoin=off -c lock_timeout=2000 -c statement_timeout=42000'})
const store=new ClimbingStore(db)
const client=await db.connect()
const query=(sql,args)=>client.query(sql,args)
const targets=[...created.keys(),...edits.keys()].sort()
const mutations=[m.request,...[...packets.values()].map(p=>p.request)]
const changes=async()=> (await query('SELECT record_id,mutation_id,decision_id,actor,revision,state FROM climbing.changes WHERE mutation_id=ANY($1::uuid[]) ORDER BY record_id',[mutations])).rows
try{
  await query(mode==='lookup'?'BEGIN READ ONLY':'BEGIN')
  if(mode!=='lookup')await query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))")
  const prior=await changes()
  if(prior.length||mode==='lookup'){
    assert.deepEqual(prior.map(x=>x.record_id),targets,'Absent or partial commit')
    const receipts=await query('SELECT request_sha256,mutation_id,response FROM climbing.mutations WHERE actor=$1 AND mutation_id=ANY($2::uuid[])',[actor,mutations])
    assert.equal(receipts.rowCount,mutations.length)
    for(const r of receipts.rows){
      assert.equal(r.response.batch,hash)
      assert.equal(r.request_sha256,r.mutation_id===m.request?hash:m.amendments[r.response.sector])
      const saved=prior.filter(x=>x.mutation_id===r.mutation_id)
      assert(saved.length&&saved.every(x=>x.decision_id===r.response.decisionId&&x.actor===actor))
      assert.equal(sha(JSON.stringify(saved)),r.response.digest)
    }
    await query('ROLLBACK')
    console.log(JSON.stringify({batch:hash,replayed:true,liveWrites:0,targets}))
  }else{
    assert((await query('SELECT active FROM climbing.contract_activation WHERE version=2')).rows[0].active)
    const authority=await grants()
    const old=m.retired.map(x=>x.id),guard=[...old,...edits.keys()]
    const history=await query(`SELECT DISTINCT record_id FROM climbing.changes WHERE record_id=ANY($1::text[]) AND actor='service:rockexplorer:retire-unverified-imports' AND mutation_id=$2 AND state#>>'{record,stage}'='ARCHIVED'`,[old,policy.retirement])
    const bulk=new Set(history.rows.map(r=>r.record_id))
    for(const id of old.filter(id=>!bulk.has(id))){
      const archived=m.retired.find(x=>x.id===id)
      assert(inquiry&&archived.kind==='BOULDER')
      // Some source withdrawals predate the bulk retirement. Require a consecutive
      // transition of the same single imported source to its current archived state.
      const audit=await query(`SELECT c.state,s.state previous FROM climbing.changes c
        JOIN climbing.changes s ON s.record_id=c.record_id AND s.revision=c.revision-1
        JOIN climbing.records r ON r.id=c.record_id AND r.state=c.state
        WHERE c.record_id=$1 AND c.revision=$2 AND c.actor='service:rockingest'`,[id,archived.revision])
      assert.equal(audit.rowCount,1,'Missing machine retirement')
      const {state:after,previous:before}=audit.rows[0]
      assert(before.record.stage!=='ARCHIVED'&&after.record.stage==='ARCHIVED')
      assert.equal(before.contributions.length,1)
      assert.equal(after.contributions.length,1)
      const [source]=before.contributions,[withdrawn]=after.contributions
      assert(source.key.startsWith('climbing_ingest:')&&source.key===withdrawn.key)
      assert(source.withdrawn===false&&withdrawn.withdrawn===true)
      for(const s of [before,after]){
        assert(s.createdByHuman===false&&!s.reviewHold&&!s.pendingUpdate&&!s.pendingCorrections&&!s.pendingCompletion)
        assert.deepEqual(s.corrections,{})
        const r=s.record
        assert(r.id===id&&r.kind==='BOULDER'&&r.parentId===archived.parent&&r.name===archived.name)
      }
    }
    const blocks=await query(`SELECT 1 FROM climbing.records r WHERE r.id=ANY($1::text[]) AND (
      EXISTS(SELECT FROM climbing.changes c WHERE c.record_id=r.id AND c.actor NOT LIKE 'service:%'
        AND NOT(c.actor='migration:climbing-core' AND r.id=ANY($2::text[])))
      OR EXISTS(SELECT FROM climbing.climb_heads h WHERE h.operation='UPSERT' AND
        (h.climb_id=r.id OR h.context_ids @> ARRAY[r.id]::text[]))
      ) LIMIT 1`,[guard,old])
    assert.equal(blocks.rowCount,0,'Protected history')
    // Exact withdrawn import aliases stay attached to their archived records.
    // Reject redirects, additional owners, or any alias on a current amendment.
    async function checkAliases(){
      const rows=(await query(`SELECT alias,record_id FROM climbing.aliases
        WHERE alias<>record_id AND (alias=ANY($1::text[]) OR record_id=ANY($1::text[]))`,[guard])).rows
      assert(rows.every(x=>old.includes(x.record_id)&&!guard.includes(x.alias)))
      const actual=rows.map(x=>[x.record_id,x.alias]).sort()
      assert.deepEqual(actual,policy.archivedAliases)
    }
    await checkAliases()
    const snap=await store.sourceSnapshot(client)
    for(const id of created.keys())assert(!snap.aliases.has(id)&&!snap.states.has(id),'Already used')
    const changed=project(snap.states)
    const next=new Map(snap.states)
    for(const x of inputs)next.set(x.id,newSourceRecord(x.id,x.contribution))
    for(const [id,s] of changed)next.set(id,s)
    assertClimbingGraph([...next.values()].map(s=>s.record))
    await store.projectSources(client,{id:actor,decisionId:authority.create.id},m.request,inputs,snap)
    const current=new Map(snap.states)
    for(const x of inputs)current.set(x.id,next.get(x.id))
    for(const [sector,p] of packets){
      const patches=new Map(p.edits.map(e=>[e.recordId,changed.get(e.recordId)]))
      await store.persistGraph(client,{id:actor,decisionId:authority[sector].id},p.request,current,patches,new Map(),'EDIT')
      for(const [id,s] of patches)current.set(id,s)
    }
    await query('SET CONSTRAINTS ALL IMMEDIATE')
    await checkAliases()
    const actual=await changes()
    assert.deepEqual(actual.map(x=>x.record_id),targets)
    for(const r of actual){
      const grant=authority[created.has(r.record_id)?'create':edits.get(r.record_id).sector??groups.get(edits.get(r.record_id).rock).sector]
      assert(r.decision_id===grant.id&&r.actor===actor&&r.mutation_id===grant.request)
      assert.deepEqual(r.state,JSON.parse(JSON.stringify(next.get(r.record_id))))
    }
    const after=sha(JSON.stringify(actual))
    for(const [sector,grant] of Object.entries(authority)){
      const rows=actual.filter(x=>x.mutation_id===grant.request)
      const response={batch:hash,sector,decisionId:grant.id,digest:sha(JSON.stringify(rows)),ids:rows.map(x=>x.record_id)}
      await query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
        [actor,grant.request,grant.manifest,JSON.stringify(response),JSON.stringify({grant,after,operation:grant.operation})])
    }
    if(live)assert.equal(after,process.env.GUIDE_REHEARSAL_SHA256)
    assert.deepEqual(await grants(),authority)
    await query(live?'COMMIT':'ROLLBACK')
    console.log(JSON.stringify({batch:hash,after,live,targets,mutations,authority}))
  }
}finally{
  await query('ROLLBACK').catch(()=>{})
  client.release()
  await db.end()
}
