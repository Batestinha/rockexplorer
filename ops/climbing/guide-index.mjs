// Operator entry point for an exact, reviewed guide index. Run in the pinned climbing API
// runtime. The QA runner has a separate network, no credentials and no commit option.
import {readFileSync as read} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import pg from 'pg'
import {ClimbingStore} from './services/climbing-api/dist/store.js'
import {PlatformSourceApproval} from './services/climbing-api/dist/source-authorization.js'
import {ClimbingRecordSchema,assertClimbingGraph} from './dist/climbing/model.js'
import {ContributionSchema,resolveClimbingGrade,newSourceRecord,assertNoPendingSourceAssessment,
  RecordStateSchema,resolveRecordState,canonicalValue,GuideVariantSchema,checkGuideVariant} from './dist/climbing/record-state.js'
import {z} from 'zod'
const sha=value=>createHash("sha256").update(value).digest("hex")
const bytes=read('/packet/draft.json'), raw=read('/packet/records.json')
const plan=JSON.parse(bytes), inputs=JSON.parse(raw)
const physical=plan.reader==='atlas-physical-v1'
const listings=plan.reader==='atlas-listings-v2'
const atlas=plan.reader==='atlas-paired-v1'||physical||listings
const branch=Object.hasOwn(plan,'branch')
const container=kind=>['REGION','AREA','SECTOR'].includes(kind)
const freshSector=x=>branch&&x?.kind==='SECTOR'&&!x.rev
const positions=new Map()
if(listings){
  assert(plan.places.every(p=>Number.isSafeInteger(p.rev)&&p.rev>0||
    p.rev===undefined&&!p.retiredPredecessor&&(branch&&container(p.kind)||
      ['CLIFF','BOULDER'].includes(p.kind)&&Array.isArray(p.members))))
  assert(!plan.mapSha256)
}
const slot=(id,n)=>id+'/'+n.normalize('NFKC').trim().toLowerCase().replace(/[’′]/gu,"'")
const slots=new Set()
// These rows are evidence for a new parent only. The CREATE grant never
// changes a current problem. Moving one requires the separate owner review.
const existing=plan.existingChildren??[]
assert(Array.isArray(existing)&&existing.length<=1500&&(!existing.length||physical||listings))
const hash=sha(bytes), uuid=z.string().uuid(), hex=z.string().regex(/^[0-9a-f]{64}$/)
assert.equal(plan.contract,'rocksuite.reviewed-guide-index.v1')
assert.equal(plan.recordsSha256,sha(raw))
assert.equal(hash,process.env.EXPECTED_MANIFEST)
assert.equal(plan.climbs.length+plan.held,plan.inventory)
const mutation=uuid.parse(plan.idempotencyKey)
const expected=new Map([...plan.places,...plan.climbs].map(row=>[uuid.parse(row.id),row]))
assert.equal(expected.size,plan.places.length+plan.climbs.length)
assert(inputs.length>0&&inputs.length<=9000)
const ids=new Set(), parents=new Set(), keys=new Set()
const fieldsById=new Map(inputs.map(x=>[x.id,x.contribution.fields]))
if(branch){
  const {guide,original,sourceId}=plan.branch
  assert.deepEqual(plan.branch,{guide,original:hex.parse(original),sourceId:uuid.parse(sourceId)})
  assert(listings&&typeof guide==='string'&&guide.trim()&&!existing.length&&inputs.length<=4800)
  assert(plan.climbs.length&&plan.climbs.every(x=>freshSector(expected.get(x.sector))&&
    ['PROBLEM','ROUTE','PITCH'].includes(x.kind)&&x.key),'A new sector needs initial listings')
  for(const p of plan.places){
    const parent=expected.get(p.parent)
    if(p.rev)assert(['AREA','REGION'].includes(p.kind)&&!fieldsById.has(p.id))
    else assert(!p.key&&!p.retiredPredecessor)
    if(p.kind==='REGION')assert.equal(p.parent,null)
    else if(p.kind==='AREA')assert(parent?.kind==='REGION'&&(!p.rev||parent.rev))
    else if(p.kind==='SECTOR')assert(parent?.kind==='AREA')
    else assert(!p.rev&&['CLIFF','BOULDER'].includes(p.kind)&&freshSector(parent))
  }
}
const variants=new Map()
const pitchOwners=new Map()
function checkProjection(record,fields){
  const projected=resolveClimbingGrade(fields)
  if(fields.information?.gradeApplications?.[0]?.unconditional===null)projected.grade=null
  assert.equal(record.description,fields.description,'Unexpected projection of listing description')
  for(const k of ['grade','gradeConversion','information','roped','route'])
    assert.deepEqual(record[k],projected[k],'Unexpected projection of '+k)
  assert.equal(record.climb.routeId,fields.climb.routeId)
}
const sourceGrade=x=>x.grade===null?null:{system:x.grade[0],value:x.grade[1]}
for (const input of inputs){
  const {id,contribution:c}=input
  assert.deepEqual(input,{id,contribution:c,aliases:[]})
  const ref=expected.get(id)
  assert(ref&&!ref.rev&&!ids.has(id))
  ids.add(id)
  assert.equal(c.key,'guide_index:'+id)
  assert.deepEqual(Object.keys(c).sort(),['claimIds','fields','key','revision','withdrawn'])
  assert.equal(c.revision,1)
  assert.equal(c.withdrawn,false)
  const f=c.fields
  const place=branch&&container(ref.kind)
  const formation=branch&&['BOULDER','CLIFF'].includes(ref.kind)
  if(branch&&!formation)assert(!Object.hasOwn(ref,'positionEvidence'),'Position assessment requires a new branch formation')
  if(branch){
    assertNoPendingSourceAssessment(f)
    const [s]=f.sources
    assert(f.sources.length===1&&s.subjectId===id&&s.sourceId===plan.branch.sourceId&&
      s.guide===ref.book&&ref.book===plan.branch.guide&&ref.sha256===plan.branch.original&&
      s.kind==='file'&&!s.url&&hex.parse(ref.evidence)!==ref.sha256,'Branch original or source mismatch')
    assert(f.sectorId===null&&!f.sectorIds.length&&f.parkingId===null&&!f.segmentIds.length&&f.line===null)
    if(!ref.key)assert.deepEqual(f.grouping,{membership:'EXPLICIT',nameComponents:[]})
    const {point,footprint,precision,horizontalUncertaintyMetres,evidenceIds}=f.spatial
    if((place||formation)&&Object.hasOwn(ref,'basis')){
      assert(['documented','inferred','field-verified','unknown'].includes(ref.basis))
      assert((precision==='UNKNOWN')===(!point&&!footprint)&&(ref.basis==='unknown')===(precision==='UNKNOWN'))
      if(precision==='UNKNOWN')assert.equal(horizontalUncertaintyMetres,null)
      // A formation's membership digest establishes identity, not location.
      const assessment=formation?hex.parse(ref.positionEvidence):ref.evidence
      if(formation){
        assert(assessment!==ref.evidence&&assessment!==ref.sha256,'Separate formation position assessment required')
        assert(footprint===null&&(precision==='UNKNOWN'||point),'A located formation requires its own point only')
      }
      assert.deepEqual(evidenceIds,['rockingest:cartography:v1','basis:'+ref.basis,assessment,ref.sha256])
      positions.set(id,f.spatial)
    }else{
      assert(!Object.hasOwn(ref,'basis')&&!Object.hasOwn(ref,'positionEvidence'))
      assert.deepEqual(f.spatial,{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]})
    }
  }
  const roped=listings&&['ROUTE','PITCH'].includes(f.kind)
  const problem=listings&&f.kind==='PROBLEM'
  const pitch=roped&&f.kind==='PITCH'
  if(Object.hasOwn(ref,'variant')){
    assert(roped&&!pitch&&f.route,'Variant requires an explicit route structure')
    const v=GuideVariantSchema.parse(ref.variant)
    const base=expected.get(v.base.id),parent=expected.get(v.parent.id)
    assert(base?.kind==='ROUTE'&&base.id!==id&&v.base.revision===(base.rev??0)&&
      parent&&parent.id===f.parentId&&v.parent.revision===(parent.rev??0)&&
      (base.rev?base.parent===parent.id:base.sha256===ref.sha256&&!base.variant&&
        fieldsById.get(base.id)?.parentId===parent.id),'Wrong variant base, original or parent revision')
    assert(v.subjectId===id&&v.sourceId===f.sources[0].sourceId&&v.original===ref.sha256&&
      (ref.url??null)===v.capture&&v.base.subjectId!==id&&ref.evidence!==v.faceEvidence&&
      f.sources[0].subjectId===id,'Unbound variant source')
    if(v.status==='PROJECT')assert(f.grade===null&&f.information?.gradeReadings?.length,
      'A project variant needs verbatim source readings and no grade')
    assert(ref.evidence!==ref.sha256&&ref.label?.trim(),'Bind the alternate mark to independent evidence')
    if(base.rev)parents.add(base.id)
    variants.set(id,v)
  }
  if(roped||problem){
    if(f.information?.gradeApplications||f.information?.disciplines||f.description||f.information?.history?.length||f.information?.equipment?.length||
      problem&&f.information?.classifications?.length){
      assert(f.sources[0]?.subjectId===id&&ref.evidence!==ref.sha256,
        'Listing account requires the exact source subject and separate listing evidence')
    }
    if(problem&&ref.grade===null&&!branch)assert(f.information?.gradeReadings?.length,'An unset problem grade requires source readings')
    if(ref.grade!==null)assert.deepEqual(z.tuple([z.string().trim().min(1),z.string().trim().min(1)]).parse(ref.grade),ref.grade)
    if(f.information){
      if(f.information.gradeApplications)
        assert.deepEqual(f.information.gradeApplications[0]?.baseline,f.grade,'Grade application must match the stated grade')
      // Source observations do not determine the discipline or current protection.
      for(const [key,rows] of Object.entries(f.information)){
        if(key==='schemaVersion')continue
        assert(['gradeReadings','classifications','history','equipment','gradeApplications','disciplines'].includes(key)&&Array.isArray(rows),
          'Unsupported listing observations')
        for(const row of rows){
          assert.equal(row.sourceId,f.sources[0].sourceId,'Wrong '+key+' source')
          assert.deepEqual(row.evidenceIds,[ref.evidence],'Unbound '+key+' observation')
        }
      }
    }
    if(pitch){
      const owner=expected.get(uuid.parse(ref.routeId))
      assert.equal(f.climb.routeId,ref.routeId)
      assert(owner?.kind==='ROUTE'&&ref.routeRevision===(owner.rev??0),'Missing or stale owning route')
      if(owner.rev)parents.add(owner.id)
      else {
        assert(owner.book===ref.book&&owner.sha256===ref.sha256&&owner.sector===ref.sector&&owner.rock===ref.rock)
        assert(fieldsById.get(owner.id)?.route?.pitchIds.includes(id),'New route must list its pitches')
      }
      const labels=pitchOwners.get(owner.id)??new Set()
      const label=slot(owner.id,ref.label)
      assert(!labels.has(label),'Duplicate pitch label on route')
      pitchOwners.set(owner.id,labels.add(label))
    }else if(f.route){
      const {pitchIds,pitchSequenceComplete,statedPitchCount}=f.route
      assert.deepEqual(f.route,{schemaVersion:1,pitchIds,pitchSequenceComplete,statedPitchCount,
        variantOfId:ref.variant?.base.id??null,...(ref.variant?{variantStatus:ref.variant.status}:{}),belays:[],startDirections:'',startSegmentIds:[],descents:[]})
      assert(!pitchSequenceComplete||pitchIds.length||statedPitchCount===1,'Missing pitch sequence')
      assert(statedPitchCount===null||pitchIds.length<=statedPitchCount)
      for(const child of pitchIds){
        const x=expected.get(child)
        assert(x?.kind==='PITCH'&&x.routeId===id&&!x.rev,'Expected new owned pitch')
      }
    }
  }
  assert.deepEqual(ContributionSchema.parse(c),c)
  if(roped||problem)checkProjection(newSourceRecord(id,c).record,f)
  assert.deepEqual(ClimbingRecordSchema.parse({id,revision:1,...f}),{id,revision:1,...f})
  assert.deepEqual(Object.keys(f).sort(),[
    'kind','name','parentId','description','visibility','stage','generated','spatial','sectorId','sectorIds',
    'parkingId','segmentIds','line','sources','media','characteristics','establishment','grade',
    ...(ref.key?['climb']:branch?['grouping']:[]),...(atlas&&ref.key?['printedLabel']:[]),
    ...(problem&&f.information?['information']:[]),
    ...(roped?['information','roped',...(!pitch?['route']:[])].filter(k=>Object.hasOwn(f,k)):[])].sort())
  assert.equal(f.name,ref.name)
  assert.equal(f.kind,ref.kind)
  if(place)assert(['SCOUTED','DEVELOPMENT_STARTED','DEVELOPMENT_ADVANCED'].includes(f.stage))
  else assert.equal(f.stage,'DEVELOPMENT_ADVANCED')
  assert(!f.generated&&f.visibility==='PUBLIC'&&f.sources.length>0&&(f.name||atlas&&f.printedLabel))
  if(place){
    assert(ref.name.trim()&&!ref.members)
    assert.deepEqual(c.claimIds,[ref.evidence,ref.sha256])
  }else if((physical||listings)&&!ref.key){
    // A guide-named rock is searchable under its sector. Never copy a
    // sector's coordinates, or infer a map point from a photograph.
    const sector=expected.get(ref.parent)
    assert((ref.kind==='BOULDER'||listings&&ref.kind==='CLIFF')&&sector?.kind==='SECTOR'&&(sector.rev||branch)&&ref.name.trim())
    if(!positions.has(id))assert(!f.spatial.point&&f.spatial.precision==='UNKNOWN'&&!f.spatial.evidenceIds.length)
    assert.equal(f.sources.length,1)
    assert.equal(f.sources[0].guide,ref.book)
    assert.equal(f.sources[0].kind,'file')
    assert.deepEqual(c.claimIds,[hex.parse(ref.evidence)])
    const children=plan.climbs.filter(x=>x.rock===id)
    const attached=existing.filter(x=>x.rock===id)
    if(ref.members){
      assert.deepEqual(ref.members,[...children,...attached].map(x=>hex.parse(x.evidence)))
      assert.equal(ref.evidence,sha(JSON.stringify(ref.members)))
      if(listings){
        assert(!f.sources[0].url&&f.sources[0].subjectId===id)
        for(const child of children)assert.equal(fieldsById.get(child.id).sources[0].sourceId,f.sources[0].sourceId)
      }
    }else assert(!attached.length&&!ref.retiredPredecessor)
    assert(children.length+attached.length&&[...children,...attached].every(x=>x.sector===ref.parent&&x.book===ref.book&&x.sha256===ref.sha256))
  }else if(listings){
    assert(ref.key==='source/'+ref.edition+'/'+ref.sourceKey)
    assert(/^[a-z0-9-]+$/.test(ref.edition)&&Number.isSafeInteger(ref.sheet)&&ref.sheet>0)
    assert(ref.url ? (variants.has(id)||ref.edition==='cabo-da-roca')&&/^web-\d+$/.test(ref.page) :
      ref.page.startsWith(ref.sha256.slice(0,16)+'-')&&/^[a-f0-9]{64}$/.test(ref.sourceKey))
    assert.equal(f.printedLabel,ref.label)
    if(branch||pitch||ref.kind==='ROUTE')assert(typeof ref.label==='string'&&!/[\p{Cc}]/u.test(ref.label)&&ref.label.trim()&&ref.label===ref.label.trim())
    else assert.match(ref.label,/^(?:[0-9]+(?:[.]\d+)?[a-z'’′]?|[A-Za-z]['’′]?)$/u)
    const sector=expected.get(ref.sector)
    assert(sector?.kind==='SECTOR'&&(sector.rev||branch))
    assert.equal(f.climb.ownership,ref.rock?'ROCK':'SECTOR')
    assert.equal(f.climb.areaId,sector.parent)
    assert.equal(f.climb.regionId,expected.get(sector.parent).parent)
    assert(!f.spatial.point&&f.spatial.precision==='UNKNOWN')
    assert(f.name||pitch||ref.rock&&['PROBLEM','ROUTE'].includes(ref.kind),'An unnamed route needs a labelled cliff placement')
    if(ref.rock){
      const rock=expected.get(ref.rock)
      assert(rock?.parent===ref.sector&&(rock.kind==='CLIFF'||rock.kind==='BOULDER'&&ref.kind==='PROBLEM'))
      const k=slot(pitch?ref.routeId:ref.rock,ref.label)
      assert(!slots.has(k))
      slots.add(k)
    }
  }else if(atlas){
    assert(ref.key&&ref.rock&&ref.kind==='PROBLEM'&&ref.page.startsWith(ref.sha256.slice(0,16)+'-'))
    assert.equal(f.printedLabel,ref.label)
    assert.match(ref.label,/^[0-9]+[a-z'’′]?$/u)
    const position=slot(ref.rock,ref.label)
    assert(!slots.has(position))
    slots.add(position)
  }
  for(const s of f.sources){
    uuid.parse(s.sourceId)
    if(s.url&&variants.has(id)){
      const site=new URL(s.url)
      assert(site.protocol==='https:'&&!site.username&&!site.password&&!site.hash&&s.url===ref.variant.capture)
    }else if(s.url)assert(/^https:\/\/(www\.)?cabodaroca\.pt\//.test(s.url))
  }
  assert(!f.media.length&&!f.line&&!f.establishment.length&&(place||problem||roped||!f.description)&&!f.characteristics.length)
  assert(!f.spatial.measurement)
  if(!positions.has(id)){
    assert(!f.spatial.footprint)
    assert(!f.spatial.point||(['SECTOR','BOULDER'].includes(f.kind)&&f.spatial.precision==='APPROXIMATE'&&c.claimIds.includes(plan.mapSha256)))
    assert.deepEqual(f.spatial.point?.coordinates??null,ref.gps??null)
  }else assert(!Object.hasOwn(ref,'gps'))
  if(ref.key){
    assert((pitch||['PROBLEM','ROUTE'].includes(f.kind))&&!keys.has(ref.key))
    keys.add(ref.key)
    assert.equal(f.parentId,ref.rock??ref.sector)
    const bindOriginal=variants.has(id)||listings&&f.kind==='ROUTE'&&ref.bindOriginal===true
    assert.deepEqual(c.claimIds,[hex.parse(ref.evidence),...(bindOriginal?[hex.parse(ref.sha256)]:[])])
    hex.parse(ref.sha256)
    assert(roped||problem||ref.grade!==null)
    assert.deepEqual(f.grade,sourceGrade(ref))
    assert.equal(f.sources.length,1)
    assert.equal(f.sources[0].guide,ref.book)
    assert.equal(f.sources[0].url,ref.url)
    assert.equal(f.climb.sectorId,ref.sector)
    assert.equal(f.climb.rockId,ref.rock)
    assert(!f.climb.omissions.length&&!f.climb.drawings.length&&(listings||f.climb.locationHint))
    assert.deepEqual(f.climb.processing.map(p=>[p.element,p.status]),
      ['location','photograph','line','access','container_maps'].map(e=>[e,'PENDING']))
    let parent=f.parentId
    while(parent){
      assert(!parents.has(id))
      if(parents.has(parent))break
      parents.add(parent)
      parent=expected.get(parent).parent
    }
  }else{
    assert(['REGION','AREA','SECTOR','BOULDER'].includes(f.kind)||listings&&f.kind==='CLIFF')
    assert.equal(f.parentId,ref.parent)
    assert(!f.grade&&!f.climb)
  }
}
assert.equal(keys.size,plan.climbs.length)
assert.equal(new Set(existing.map(x=>uuid.parse(x.id))).size,existing.length)
for(const x of existing){
  const b=expected.get(x.rock)
  assert(!expected.has(x.id)&&b?.members&&!b.rev&&(b.kind==='BOULDER'||listings&&b.kind==='CLIFF'))
  if(listings||x.revision!==undefined){
    assert(Number.isSafeInteger(x.revision)&&x.revision>0&&['PROBLEM','ROUTE'].includes(x.kind))
    assert(x.kind==='PROBLEM'||b.kind==='CLIFF')
    assert(x.label.trim()&&x.label===x.label.trim())
  }else assert.match(x.label,/^[0-9]+[a-z'’′]?$/u)
  hex.parse(x.beforeEvidence)
  hex.parse(x.sha256)
  assert(x.page.startsWith(x.sha256.slice(0,16)+'-')&&x.name.trim())
  const position=slot(x.rock,x.label)
  assert(!slots.has(position))
  slots.add(position)
  for(let id=x.rock;id;id=expected.get(id).parent){
    if(parents.has(id))break
    parents.add(id)
  }
}
for(const place of plan.places)assert(parents.has(place.id)&&(!!place.rev!==ids.has(place.id)))
// The store projects each chunk as a complete graph. Never split a pitch group.
if(variants.size)assert(inputs.length<=4800&&variants.size<=128,'Keep the bounded variant graph together')
if(pitchOwners.size)assert(inputs.length<=4800,'Keep pitch groups in a single projection')
console.log(JSON.stringify({validated:ids.size,climbs:keys.size,referenced:expected.size-ids.size,sha256:hash}))
// The operator mounts a Platform verification socket and pinned public key separately
// from the packet. Neither a reader nor a cohort session can issue a machine grant.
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
if(branch||variants.size)assert(['validate','verify-machine','publish-machine','rehearse-machine'].includes(action))
assert(['validate','rehearse','publish','verify-machine','publish-machine','rehearse-machine'].includes(action))
if(action==='validate')process.exit(0)
if(action==='verify-machine'){await machineGrant();console.log('Platform grant verified');process.exit(0)}
const commit=action==='publish'||action==='publish-machine'
const live=commit||action==='rehearse-machine'
const secret=name=>read(process.env[name],'utf8').trim()
const config=live?{connectionString:secret('CLIMBING_DATABASE_URL_FILE')}:
 {host:'native-guides-db-1224',user:'postgres',database:'postgres'}
const pool=new pg.Pool({...config,connectionTimeoutMillis:5000,max:1,options:'-c jit=off -c enable_seqscan=off -c enable_hashjoin=off -c enable_mergejoin=off -c lock_timeout=1500 -c statement_timeout=30000'})
const store=new ClimbingStore(pool)
const verify=async()=>{
  if(!live)return {id:'qa:guide-index',decisionId:mutation}
  if(action==='publish-machine'||action==='rehearse-machine')return machineGrant()
  const a=JSON.parse(read('/packet/authorization.json'))
  assert.equal(a.contract,'platform.approved-delivery.v1')
  assert.equal(a.applicationKey,'climbing-ingest')
  assert.equal(a.destination,'rockdb')
  assert.equal(a.payloadSha256,hash)
  assert.equal(a.idempotencyKey,mutation)
  const service=new PlatformSourceApproval(process.env.CLIMBING_PLATFORM_ORIGIN,secret('CLIMBING_PLATFORM_TOKEN_FILE'))
  const check=await service.verifyReference('rockingest',{authorizationId:uuid.parse(a.id),
      approvingUserId:uuid.parse(a.approvingUserId),idempotencyKey:mutation,payloadSha256:hash})
  return {id:'service:rockingest',decisionId:check.authorizationId}
}
const actor=await verify()
// A branch has no existing writes. Reproduce each complete state from the
// granted bytes, independently of grouping, before consulting the live graph.
const exact=new Map()
if(branch)for(const {id,contribution} of inputs){
  const state=newSourceRecord(id,contribution)
  if(positions.has(id))state.corrections.spatial=positions.get(id)
  state.record={...resolveRecordState(state),revision:1}
  exact.set(id,RecordStateSchema.parse(state))
}
const db=await pool.connect()
try{
 await db.query("BEGIN")
 await db.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))")
 const active=await db.query('SELECT active FROM climbing.contract_activation WHERE version=2')
 assert(active.rows[0]?.active)
 const prior=await db.query('SELECT record_id,decision_id,actor FROM climbing.changes WHERE mutation_id=$1',[mutation])
 if(prior.rows.length){
   assert.equal(prior.rows.length,ids.size)
   assert.equal(new Set(prior.rows.map(r=>r.record_id)).size,ids.size)
   for(const row of prior.rows)assert(ids.has(row.record_id)&&row.decision_id===actor.decisionId&&row.actor===actor.id)
   if(branch||variants.size){
     const journal=await db.query('SELECT request_sha256 FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor.id,mutation])
     assert.equal(journal.rows[0]?.request_sha256,hash,branch?'Conflicting branch replay':'Conflicting variant replay')
   }
   console.log(JSON.stringify({replayed:true,mutation,count:prior.rows.length}))
   await db.query("ROLLBACK")
 }else{
   const snap=await store.sourceSnapshot(db)
   for(const id of ids)assert(!snap.states.has(id)&&!snap.aliases.has(id),'New identity collides')
   for(const ref of plan.places.filter(p=>p.rev)){
     const state=snap.states.get(ref.id),r=state?.record
     assert(r&&r.revision===ref.rev&&r.kind===ref.kind&&r.name===ref.name&&r.stage!=='ARCHIVED'&&r.parentId===ref.parent)
     if(branch)assert(r.visibility==='PUBLIC'&&!r.obsolete&&(!r.review||r.review==='ACCEPTED')&&
       !state.reviewHold&&!state.pendingCompletion&&!state.pendingUpdate&&!state.pendingCorrections,'Protected branch ancestor')
     if(listings&&!branch&&plan.places.some(x=>!x.rev&&x.parent===r.id))
       assert(r.visibility==='PUBLIC'&&!r.obsolete&&!r.review&&!state.reviewHold&&!state.pendingCompletion&&
         !state.pendingUpdate&&!state.pendingCorrections,'Sector pending review or unavailable')
     if(listings&&plan.climbs.some(x=>x.kind==='ROUTE'&&!x.name&&(x.rock===r.id||x.sector===r.id))){
       assert(!state.reviewHold&&!state.pendingCompletion&&!state.pendingUpdate&&!state.pendingCorrections&&
         (!r.review||r.review==='ACCEPTED')&&!r.obsolete&&r.visibility==='PUBLIC','Unnamed route parent unavailable')
     }
     if(pitchOwners.has(r.id)){
       assert(!state.reviewHold&&!state.pendingCompletion&&!state.pendingUpdate&&!state.pendingCorrections&&
         (!r.review||r.review==='ACCEPTED')&&!r.obsolete&&r.visibility==='PUBLIC','Owning route unavailable')
       for(const x of plan.climbs.filter(x=>x.kind==='PITCH'&&x.routeId===r.id)){
         assert(r.climb?.sectorId===x.sector&&r.parentId===(x.rock??x.sector),'Pitch outside route')
         assert(r.sources.some(s=>s.guide===x.book&&s.sourceId===fieldsById.get(x.id).sources[0].sourceId),'Wrong route source')
       }
     }
   }
   if(variants.size){
     const graph=new Map(snap.states)
     for(const {id,contribution} of inputs)graph.set(id,newSourceRecord(id,contribution))
     for(const [id,v] of variants){
       const x=expected.get(id)
       checkGuideVariant(graph,id,v,x.book,x.sha256,x.evidence,ids)
       for(const {record:r,contributions} of snap.states.values())if(r.kind==='ROUTE'){
         const same=s=>s.sourceId===v.sourceId&&s.subjectId===v.subjectId
         assert(!r.sources.some(same)&&!contributions.some(c=>c.fields.sources.some(same)),
           'Existing source subject. Inspect the retained identity before amending or restoring')
         if(r.stage==='ARCHIVED'&&r.parentId===v.parent.id&&r.printedLabel&&
            slot(r.parentId,r.printedLabel)===slot(v.parent.id,x.label))
           assert(!contributions.some(c=>c.fields.sources.some(s=>s.sourceId===v.sourceId)),
             'Archived mark on this face. Inspect the retained identity before restoration')
       }
     }
   }
   const all=[...snap.states.values()].map(s=>s.record)
   if(atlas){
     const key=(s,n)=>s+'/'+n.normalize('NFKC').trim().toLowerCase()
     const named=plan.climbs.filter(x=>x.name&&x.kind!=='PITCH')
     const names=new Set(named.map(x=>key(x.sector,x.name)))
     assert.equal(names.size,named.length)
     for(const r of all)if(r.kind==='PITCH'&&r.printedLabel&&r.climb?.routeId)
       assert(!pitchOwners.get(r.climb.routeId)?.has(slot(r.climb.routeId,r.printedLabel)),'Pitch already present on route')
     const rocks=plan.places.filter(p=>!p.rev)
     const rockKeys=new Set(rocks.map(p=>key(p.parent,p.name)))
     assert.equal(rockKeys.size,rocks.length)
     const retired=new Map()
     for(const ref of rocks)if(ref.retiredPredecessor){
       const {id,rev}=ref.retiredPredecessor
       const old=snap.states.get(uuid.parse(id)),r=old?.record
       assert(physical&&ref.members&&r?.kind==='BOULDER'&&r.stage==='ARCHIVED'&&r.revision===rev)
       assert(r.parentId===ref.parent&&key(r.parentId,r.name)===key(ref.parent,ref.name))
       assert(!old.createdByHuman&&!Object.keys(old.corrections).length&&!old.reviewHold&&!old.confirmations?.length)
       assert(!old.pendingUpdate&&!old.pendingCorrections&&!old.pendingCompletion)
       retired.set(id,ref.id)
     }
     if(retired.size){
       // Only the recorded automatic retirement of unverified imports is eligible.
       // The old record, any media and its entire history stay archived.
       const verified=await db.query("SELECT DISTINCT record_id FROM climbing.changes WHERE record_id=ANY($1::text[]) AND mutation_id='2e0c20a4-2dc0-4075-a4fd-e1c18a21ca86' AND actor='service:rockexplorer:retire-unverified-imports' AND state#>>'{record,stage}'='ARCHIVED'",[[...retired.keys()]])
       assert.equal(verified.rowCount,retired.size)
     }
     if(existing.length||retired.size){
       const referenced=await db.query("SELECT 1 FROM climbing.climb_heads WHERE operation='UPSERT' AND (climb_id=ANY($1::text[]) OR context_ids && $2::text[]) LIMIT 1",[existing.filter(x=>x.revision===undefined).map(x=>x.id),[...retired.keys()]])
       assert(!referenced.rowCount,'Logbook reference')
     }
     for(const r of all)if((['BOULDER','CLIFF'].includes(r.kind)||branch&&container(r.kind))&&!retired.has(r.id)){
       assert(!rockKeys.has(key(r.parentId,r.name)),'Rock already present in owner history')
     }
     for(const x of existing){
       const state=snap.states.get(x.id),r=state?.record
       if(x.revision!==undefined){
         assert(r?.kind===x.kind&&r.revision===x.revision&&r.parentId===x.sector&&r.climb?.ownership==='SECTOR'&&
           r.climb.sectorId===x.sector&&!r.climb.rockId,'Stale or misplaced child witness')
         assert(!state.createdByHuman&&!state.reviewHold&&!state.pendingUpdate&&!state.pendingCompletion&&
           !state.pendingCorrections&&!r.obsolete&&!r.review&&r.stage!=='ARCHIVED'&&r.visibility==='PUBLIC')
         const source=fieldsById.get(x.rock).sources[0]
         assert(r.sources.some(s=>s.guide===x.book&&s.sourceId===source.sourceId)&&r.name===x.name&&
           (!r.printedLabel||r.printedLabel===x.label),'Wrong child witness')
         assert(state.contributions.some(c=>!c.withdrawn&&c.key==='guide_index:'+x.id&&
           c.claimIds.includes(x.beforeEvidence)&&c.fields.sources.some(s=>s.sourceId===source.sourceId)),
           'Child evidence mismatch')
         continue
       }
       assert(r?.kind==='PROBLEM'&&r.parentId===x.sector&&r.climb.ownership==='SECTOR'&&r.climb.sectorId===x.sector&&r.climb.rockId===null)
       assert(r.stage!=='ARCHIVED'&&r.visibility==='PUBLIC'&&r.review!=='PENDING'&&r.revision===1&&!r.printedLabel)
       assert(!state.createdByHuman&&!state.pendingUpdate&&!state.pendingCorrections&&!state.reviewHold&&!state.pendingCompletion&&!state.confirmations?.length&&!Object.keys(state.corrections).length)
       const [claim]=state.contributions
       assert(state.contributions.length===1&&claim.key==='guide_index:'+x.id&&!claim.withdrawn&&claim.claimIds.includes(x.beforeEvidence))
       assert(r.sources.length===1&&r.sources[0].guide===x.book&&key(x.sector,r.name)===key(x.sector,x.name))
       assert.deepEqual(r.grade,{system:x.grade[0],value:x.grade[1]})
     }
     for(const r of all)if((r.kind==='PROBLEM'||listings&&r.kind==='ROUTE')&&r.stage!=='ARCHIVED'){
       assert(!r.printedLabel||!slots.has(slot(r.parentId,r.printedLabel)),'Problem number already present on this boulder')
       assert(!names.has(key(r.climb?.sectorId,r.name)),'Problem already present in this sector')
     }
   }
   assertClimbingGraph([...all,...inputs.map(x=>({id:x.id,revision:1,...x.contribution.fields}))])
   console.log('graph validated',all.length)
   // Each chunk carries parents before children and the whole index shares one transaction.
   if(branch){
     for(const spatial of positions.values())if(spatial.footprint)
       assert((await db.query('SELECT ST_IsValid(ST_GeomFromGeoJSON($1::jsonb)) ok',
         [JSON.stringify(spatial.footprint)])).rows[0].ok,'Invalid branch footprint')
     const changes=structuredClone(exact)
     for(const state of changes.values())assert.deepEqual(await store.normalizeAliases(db,state),state,'Aliased reference')
     // Use the same explicit hierarchy persistence as a sealed placeTree.
     await store.persistGraph(db,actor,mutation,snap.states,changes,new Map(),'EDIT',mutation,true)
     assert.deepEqual([...changes.keys()].sort(),[...ids].sort(),'Unexpected dependent changes')
     const request={contract:'rockingest.guide-branch.v1',original:plan.branch.original,
       grant:{id:actor.decisionId,manifest:hash,recordsHash:sha(raw),importer:sha(read(new URL(import.meta.url)))},
       positions:Object.fromEntries(positions),...(variants.size?{variants:Object.fromEntries(variants)}:{})}
     await db.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,request,response) VALUES($1,$2,$3,$4,$5)',
       [actor.id,mutation,hash,request,{complete:true,records:[...ids]}])
     const rows=await db.query(`SELECT c.record_id,c.state FROM climbing.changes c
       JOIN climbing.records r ON r.id=c.record_id AND r.state=c.state AND r.revision=1
       WHERE c.mutation_id=$1 AND c.actor=$2 AND c.decision_id=$3 AND c.operation='CREATE'`,[mutation,actor.id,actor.decisionId])
     assert.equal(rows.rowCount,exact.size)
     for(const row of rows.rows)assert(canonicalValue(row.state)===canonicalValue(exact.get(row.record_id)),'Branch projection drift')
   }else for(let pos=0;pos<inputs.length;pos+=4800){
     await store.projectSources(db,actor,mutation,inputs.slice(pos,pos+4800),pos?undefined:snap)
     console.log('projected',Math.min(pos+4800,inputs.length))
   }
   if(!branch&&variants.size){
     const request={contract:'rockingest.guide-variants.v1',variants:Object.fromEntries(variants),
       grant:{id:actor.decisionId,manifest:hash,recordsHash:sha(raw),importer:sha(read(new URL(import.meta.url)))}}
     await db.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,request,response) VALUES($1,$2,$3,$4,$5)',
       [actor.id,mutation,hash,request,{complete:true,records:[...ids]}])
   }
   await db.query('SET CONSTRAINTS ALL IMMEDIATE')
   const result=await db.query('SELECT record_id,revision,state->\'record\' AS record FROM climbing.changes WHERE mutation_id=$1',[mutation])
   console.log('changed',result.rowCount,'outside',[...result.rows.filter(r=>!ids.has(r.record_id))].length)
   assert.equal(result.rowCount,ids.size)
   assert.equal(new Set(result.rows.map(r=>r.record_id)).size,ids.size)
   for(const {record_id:id,revision,record} of result.rows){
     const x=expected.get(id)
     assert(ids.has(id)&&Number(revision)===1&&record.stage!=='ARCHIVED')
     assert.equal(record.name,x.name)
     assert.equal(record.parentId,x.key?x.rock??x.sector:x.parent)
     if(x.key){
       assert.equal(record.climb.processing.length,5)
       if(listings){
         checkProjection(record,fieldsById.get(id))
       }else assert(record.grade?.value)
     }
     if(atlas&&x.key){
       assert.equal(record.printedLabel,x.label)
       assert.equal(record.climb.rockId,x.rock)
       assert.equal(record.climb.sectorId,x.sector)
       assert.deepEqual(record.grade,fieldsById.get(id)?.information?.gradeApplications?.[0]?.unconditional===null?null:resolveClimbingGrade({kind:x.kind,grade:sourceGrade(x)}).grade)
     }
   }
   assert.deepEqual(await verify(),actor)
   if(variants.size){
     const rows=await db.query(`SELECT r.id,r.state,c.state AS event FROM climbing.records r
       JOIN climbing.changes c ON c.record_id=r.id AND c.revision=r.revision
       WHERE c.mutation_id=$1 AND c.actor=$2 AND c.decision_id=$3 AND r.id=ANY($4::text[])`,
       [mutation,actor.id,actor.decisionId,[...variants.keys()]])
     assert.equal(rows.rowCount,variants.size)
     for(const {id,state,event} of rows.rows){
       assert.deepEqual(event,state,'Variant journal drift')
       assert.deepEqual(state.record,newSourceRecord(id,inputs.find(x=>x.id===id).contribution).record,
         'Unexpected variant readback')
     }
   }
   await db.query(commit?'COMMIT':'ROLLBACK')
   console.log(JSON.stringify({committed:commit,mutation,hash,count:result.rowCount}))
 }
}finally{await db.query('ROLLBACK').catch(()=>{});db.release();await pool.end()}
