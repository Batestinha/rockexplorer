// Private owner operator, separate from the creation and trail importers.
import assert from 'node:assert/strict'
import {createHash,createPublicKey,randomBytes,verify} from 'node:crypto'
import {readFileSync as read} from 'node:fs'
import {get} from 'node:http'
import {pathToFileURL} from 'node:url'

const sha=b=>createHash('sha256').update(b).digest('hex')
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s)
const actor='service:rockingest'
const importer=sha(read(new URL(import.meta.url)))
const sorted=v=>Array.isArray(v)?v.map(sorted):v&&typeof v==='object'?
  Object.fromEntries(Object.keys(v).sort().map(k=>[k,sorted(v[k])])):v

export function packet(bytes){
  assert(bytes.length<=2**20)
  const p=JSON.parse(bytes)
  const {request,scope,original,operation,plan,review,edits,guide,sourceId}=p
  assert.deepEqual(p,{contract:'rockingest.guide-revision.v1',request,scope,original,operation,plan,review,edits,guide,sourceId,importer})
  const {job,subject,comparison,sectorId,actions}=plan
  assert.deepEqual(plan,{job,subject,comparison,sectorId,actions})
  assert(['AMEND','SUPERSEDE'].includes(operation)&&[request,scope,sectorId,sourceId].every(uuid))
  assert(typeof guide==='string'&&guide.trim()&&[job,comparison,original].every(hex))
  assert(review===sha(JSON.stringify(sorted(plan))))
  assert(Array.isArray(actions)&&actions.length>0&&actions.length<=128&&Array.isArray(edits)&&edits.length===actions.length)
  assert(new Set(actions.map(x=>x.recordId)).size===actions.length&&new Set(actions.map(x=>x.finding)).size===actions.length)
  for(const a of actions){
    const {recordId,revision,decision,finding}=a
    assert.deepEqual(a,{recordId,revision,decision,finding})
    assert(uuid(recordId)&&Number.isSafeInteger(revision)&&revision>=1&&hex(finding)&&(operation==='SUPERSEDE'?decision==='merge':['correct','enrich'].includes(decision)))
  }
  return p
}

export function authenticate(p,hash,nonce,bytes,signature,pin){
  assert(pin.length===32&&bytes.length<=4096)
  const key=createPublicKey({format:'jwk',key:{kty:'OKP',crv:'Ed25519',x:pin.toString('base64url')}})
  assert(verify(null,bytes,key,signature))
  const result=JSON.parse(bytes),{id,actor,expires}=result.grant
  const now=Date.now()/1000
  assert(uuid(id)&&uuid(actor)&&Number.isSafeInteger(expires)&&now<expires&&expires<=now+3600)
  assert.deepEqual(result,{nonce,grant:{contract:'platform.guide-revision.v1',destination:'rockdb',kind:'SERVICE',
    actor,id,expires,operation:p.operation,request:p.request,sector:p.plan.sectorId,original:p.original,
    scope:p.scope,manifest:hash,importer,actions:p.plan.actions.length}})
  return result.grant
}

async function authorize(p,hash){
  const nonce=randomBytes(32).toString('hex')
  const [body,sig]=await new Promise((resolve,reject)=>{
    const req=get({socketPath:'/authority/verify.sock',path:'/verify/'+nonce,agent:false,signal:AbortSignal.timeout(5000)},res=>{
      if(res.statusCode!==200){res.resume();reject(Error('Revision grant unavailable'));return}
      let size=0
      const chunks=[]
      res.on('error',reject)
      res.on('data',b=>{if((size+=b.length)>4096)res.destroy(Error('Oversize grant'));else chunks.push(b)})
      res.on('end',()=>resolve([Buffer.concat(chunks),res.headers['x-topomare-grant-signature']]))
    })
    req.on('error',reject)
  })
  return authenticate(p,hash,nonce,body,Buffer.from(sig,'base64'),Buffer.from(read('/run/secrets/guide-authority.pub','utf8').trim(),'base64'))
}

function targetRecord(state,p,revision){
  const r=state.record
  assert.equal(r.revision,revision)
  // The signed packet binds an exact canonical record and revision. Neither
  // its creator nor an older producer's contribution determines editability.
  assert(r.stage!=='ARCHIVED'&&r.visibility==='PUBLIC')
  if(p.plan.subject==='access'){
    assert(r.kind==='SECTOR'&&r.id===p.plan.sectorId)
  }else{
    assert(['PROBLEM','ROUTE','CLIFF','BOULDER'].includes(r.kind))
    assert.equal(r.climb?.sectorId??r.parentId,p.plan.sectorId)
  }
  return r
}

function available(state){
  const r=state?.record
  assert(r&&r.visibility==='PUBLIC'&&r.stage!=='ARCHIVED'&&!r.obsolete,'Missing or inactive roped record')
  assert(!state.reviewHold&&!state.pendingUpdate&&!state.pendingCorrections&&!state.pendingCompletion&&
    (!r.review||r.review==='ACCEPTED'),'Pending review or hold')
  return r
}

// Amend the cited guide contribution through owner resolution. editRecord would
// create a human override and cannot change an imported grade baseline.
function ropedFacts(graph,p,a,item,core){
  const state=graph.get(a.recordId),r=available(state)
  assert(p.operation==='AMEND'&&p.plan.subject==='climbing'&&['ROUTE','PITCH'].includes(r.kind))
  assert.equal(r.id,a.recordId)
  assert.equal(r.revision,a.revision,'Stale roped record')
  assert.equal(r.climb?.sectorId,p.plan.sectorId,'Wrong sector')
  const parent=available(graph.get(r.parentId))
  assert(r.climb.ownership==='SECTOR'?parent.id===p.plan.sectorId&&!r.climb.rockId:
    parent.kind==='CLIFF'&&parent.id===r.climb.rockId&&parent.parentId===p.plan.sectorId,'Wrong physical parent')
  assert(!state.createdByHuman&&!state.confirmations?.length,'Human record or confirmed readings')
  const active=state.contributions.filter(c=>!c.withdrawn)
  const claim=active[0]
  assert(active.length===1&&claim.key==='guide_index:'+r.id&&!claim.unverified&&!claim.markedReview&&
    !state.priorEditions?.length,'Expected one active guide index contribution')
  const cited=s=>s.guide===p.guide&&s.sourceId===p.sourceId
  assert(claim.fields.sources.length===1&&cited(claim.fields.sources[0])&&r.sources.some(cited),'Wrong guide source')
  const {value,assessment}=item
  assert.deepEqual(item,{field:'ropedFacts',value,assessment,finding:a.finding})
  assert(hex(assessment)&&a.finding===sha(JSON.stringify(sorted([assessment,value]))),'Wrong assessment digest')
  assert(value&&Object.keys(value).every(k=>['grade','roped','gradeReadings','classifications','sequence'].includes(k)),
    'Unsupported roped field')
  const f=claim.fields,patch={}
  if(Object.hasOwn(value,'grade'))patch.grade=value.grade
  if(Object.hasOwn(value,'roped'))patch.roped=value.roped
  for(const key of ['gradeReadings','classifications'])if(Object.hasOwn(value,key)){
    const rows=value[key]
    assert(Array.isArray(rows)&&rows.every(row=>row.sourceId===p.sourceId&&
      row.evidenceIds?.length===1&&row.evidenceIds[0]===assessment),'Bind each observation to the source and assessment')
    patch.information={schemaVersion:1,...f.information,...patch.information,[key]:rows}
  }
  if(Object.hasOwn(value,'sequence')){
    const {pitches,pitchSequenceComplete,statedPitchCount}=value.sequence
    assert.deepEqual(value.sequence,{pitches,pitchSequenceComplete,statedPitchCount})
    assert(r.kind==='ROUTE'&&Array.isArray(pitches)&&pitches.length<=100)
    const pitchIds=pitches.map(ref=>{
      const {id,revision}=ref
      assert.deepEqual(ref,{id,revision})
      assert(uuid(id)&&Number.isSafeInteger(revision)&&revision>0)
      const child=available(graph.get(id))
      assert(child.id===id&&child.kind==='PITCH'&&child.revision===revision&&child.climb?.routeId===r.id&&
        child.parentId===r.parentId&&child.climb.sectorId===p.plan.sectorId&&child.sources.some(cited),
        'Stale or unrelated pitch')
      return id
    })
    assert(!pitchSequenceComplete||pitchIds.length||statedPitchCount===1,'Missing pitch sequence')
    assert(statedPitchCount===null||pitchIds.length<=statedPitchCount,'Pitch count below supplied sequence')
    patch.route={schemaVersion:1,variantOfId:null,belays:[],startDirections:'',startSegmentIds:[],descents:[],
      ...f.route,pitchIds,pitchSequenceComplete,statedPitchCount}
  }
  for(const key of Object.keys(patch)){
    assert(!Object.hasOwn(state.corrections,key),'Protected correction on '+key)
    assert(a.decision==='correct'||f[key]==null,'Use correct for an existing '+key)
  }
  const fields={...f,...patch}
  assert.notDeepEqual(fields,f,'No changed roped facts')
  const revised={...claim,fields,revision:claim.revision+1,claimIds:[...new Set([...claim.claimIds,assessment])]}
  const next=core.contribute(state,revised)
  assert.deepEqual(next.contributions.at(-1),revised,'Source projection changed the input')
  assert.deepEqual(next.corrections,state.corrections)
  const expected={...r,revision:r.revision+1,...patch}
  if(Object.hasOwn(patch,'grade')){
    const resolved=core.resolveClimbingGrade(fields)
    assert.deepEqual(next.record.ratings.grade.baseline,resolved.grade)
    expected.grade=next.record.ratings.grade.value
    expected.ratings={...r.ratings,grade:next.record.ratings.grade}
    if(resolved.gradeConversion)expected.gradeConversion=resolved.gradeConversion
    else delete expected.gradeConversion
  }
  assert.deepEqual(next.record,expected,'Unexpected change outside requested facts')
  return next
}

export function revise(graph,p,core){
  const changed=new Map(),sector=graph.get(p.plan.sectorId).record
  assert(sector.kind==='SECTOR'&&sector.stage!=='ARCHIVED'&&!sector.obsolete&&sector.visibility==='PUBLIC')
  const pendingPhotos=new Map()
  const targets=new Set(p.plan.actions.map(a=>a.recordId))
  for(const [i,a] of p.plan.actions.entries()){
    const item=p.edits[i]
    if(item.field==='ropedFacts'){
      changed.set(a.recordId,ropedFacts(graph,p,a,item,core))
      continue
    }
    const state=graph.get(a.recordId),r=targetRecord(state,p,a.revision)
    assert.equal(r.id,a.recordId)
    assert.equal(item.finding,a.finding)
    assert(hex(item.assessment))
    if(r.climb){
      const rock=graph.get(r.parentId).record
      assert(rock.id===r.climb.rockId&&rock.parentId===sector.id&&rock.stage!=='ARCHIVED'&&!rock.obsolete)
    }
    let next,patch
    if(p.operation==='SUPERSEDE'){
      const {replacement,revision}=item
      assert.deepEqual(item,{replacement,revision,finding:a.finding,assessment:item.assessment})
      assert(p.plan.subject==='climbing'&&a.decision==='merge'&&uuid(replacement)&&Number.isSafeInteger(revision)&&revision>=1&&!targets.has(replacement))
      const other=targetRecord(graph.get(replacement),p,revision)
      assert(r.kind==='PROBLEM'&&r.kind===other.kind&&r.parentId===other.parentId&&!r.media.length)
      assert(r.name.trim()&&r.name===other.name&&r.printedLabel&&r.printedLabel===other.printedLabel)
      assert.deepEqual(r.grade,other.grade)
      for(const [id,value] of graph)if(id!==r.id)assert(!JSON.stringify(value).includes(r.id),'Dependent record')
      next=core.problemLifecycle(state,{id:r.id,expectedRevision:r.revision,operation:'PROBLEM_LIFECYCLE',action:'ARCHIVE'})
      patch={stage:'ARCHIVED'}
    }else{
      const {field,value}=item
      assert.deepEqual(item,{field,value,finding:a.finding,assessment:item.assessment})
      if(field==='access'){
        assert(p.plan.subject==='access'&&r.kind==='SECTOR'&&!r.description.trim())
        assert(!r.container?.access?.approachIds?.length)
        for(const {record:t} of graph.values())assert(t.kind!=='APPROACH'||t.stage==='ARCHIVED'||t.sectorId!==r.id)
        const valid=text=>typeof text==='string'&&text.trim()&&text.length<=10000&&!/\n\s*\n/u.test(text)
        if(value.status==='directions'){
          const {start,destination,directions}=value
          assert.deepEqual(value,{status:'directions',start,destination,directions})
          assert([start,destination,directions].every(valid))
          patch={description:'Access: '+directions}
        }else{
          assert.deepEqual(value,{status:'withheld',reason:value.reason})
          assert(valid(value.reason))
          patch={description:'Access: Restriction — '+value.reason}
        }
      }else if(field==='markedPanel'){
        const additions=pendingPhotos.get(r.id)
        assert(additions?.length&&r.kind==='PROBLEM'&&a.decision==='enrich'&&p.plan.subject==='geography')
        assert.deepEqual(value,{parent:r.parentId,hashes:additions.map(m=>m.sha256)})
        assert(!r.media.some(m=>additions.some(n=>n.sha256===m.sha256||n.id===m.id)))
        patch={media:[...additions,...r.media]}
        pendingPhotos.delete(r.id)
      }else if(field==='formation'){
        assert(p.plan.subject==='geography'&&r.kind==='BOULDER'&&['correct','enrich'].includes(a.decision))
        const {sectorRevision,panels,estimate,remove=[]}=value
        assert.deepEqual(value,{sectorRevision,panels,estimate,...('remove' in value?{remove}:{})})
        assert(Array.isArray(remove)&&remove.every(hex)&&new Set(remove).size===remove.length)
        assert(Number.isSafeInteger(sectorRevision)&&sector.revision===sectorRevision)
        assert(Array.isArray(panels)&&panels.length>0&&panels.length<=32)
        const photos=new Set()
        const additions=panels.map(panel=>{
          const {hash,members,original}=panel
          assert.deepEqual(panel,{hash,members,...(original?{original}:{})})
          assert(hex(hash)&&!photos.has(hash)&&members.length>0&&members.length<=64)
          photos.add(hash)
          const children=new Set()
          let image
          // The asset service has already stored and read back this original.
          // Accept only an additive, source-bound JPEG. Construct the catalogue
          // metadata here so the reader cannot supply arbitrary owner fields.
          if(original){
            const {page,crop,receipt,assetId,byteSize}=original
            assert.deepEqual(original,{page,crop,receipt,assetId,byteSize})
            assert(a.decision==='enrich'&&!remove.length&&hex(crop)&&hex(receipt))
            assert(Number.isSafeInteger(page)&&page>0&&Number.isSafeInteger(byteSize)&&byteSize>0)
            assert.equal(assetId,[hash.slice(0,8),hash.slice(8,12),'5'+hash.slice(13,16),
              'a'+hash.slice(17,20),hash.slice(20,32)].join('-'))
            assert.equal(new Set(members.map(m=>m.number)).size,members.length)
            image={id:'guide-photo:'+hash,assetId,kind:'PHOTO',provider:'CATALOG',status:'READY',
              revision:1,problemIds:members.map(m=>m.id),sha256:hash,byteSize,mimeType:'image/jpeg',
              attribution:p.guide+' · PDF p. '+page}
          }
          for(const member of members){
            const {id,revision,number}=member
            assert.deepEqual(member,{id,revision,number})
            assert(uuid(id)&&Number.isSafeInteger(revision)&&!children.has(id))
            children.add(id)
            const line=graph.get(id),c=line.record
            assert(c.revision===revision&&c.kind==='PROBLEM'&&c.parentId===r.id&&c.climb?.rockId===r.id&&
              c.climb.sectorId===sector.id&&c.printedLabel===number&&number&&c.visibility==='PUBLIC'&&
              c.stage!=='ARCHIVED'&&c.id===id)
            assert(c.sources.some(s=>s.guide===p.guide&&s.sourceId===p.sourceId))
            const matches=c.media.filter(m=>m.sha256===hash)
            if(original){
              assert(!matches.length&&!c.obsolete&&targets.has(id))
              if(!pendingPhotos.has(id))pendingPhotos.set(id,[])
              pendingPhotos.get(id).push(image)
              continue
            }
            assert.equal(matches.length,1)
            const [m]=matches
            assert(m.kind==='PHOTO'&&m.provider==='CATALOG'&&m.status==='READY'&&m.sha256===hash&&
              m.id==='guide-photo:'+hash&&!m.presentation&&!m.publication&&!m.documentaryPhoto&&!m.imageView&&!m.preparation)
            assert.deepEqual(m.problemIds,members.map(x=>x.id))
            if(image)assert.deepEqual(image,m)
            image=m
          }
          return image
        })
        // Keep every other view. An explicit replacement must match exactly
        // one old photograph and must not strand a drawing or cover reference.
        for(const hash of remove){
          const old=r.media.filter(m=>m.kind==='PHOTO'&&m.sha256===hash)
          assert(old.length===1&&!photos.has(hash)&&r.presentation?.photoId!==old[0].id)
          for(const {record:c} of graph.values())if(c.parentId===r.id)
            assert(!c.climb?.drawings?.some(d=>d.photoSha256===hash||d.photoId===old[0].id))
        }
        assert(!remove.length||a.decision==='correct')
        const keep=r.media.filter(m=>m.kind!=='PHOTO'||!remove.includes(m.sha256))
        assert(!keep.some(m=>photos.has(m.sha256)||additions.some(n=>n.id===m.id)))
        patch={media:[...additions,...keep]}
        if(estimate){
          const {point,uncertaintyMetres}=estimate
          assert.deepEqual(estimate,{point,uncertaintyMetres})
          assert(!r.spatial.point&&!r.spatial.footprint&&!r.spatial.measurement&&!r.spatial.evidenceIds.length)
          assert(Array.isArray(point)&&point.length===2&&point.every(Number.isFinite)&&Math.abs(point[0])<=180&&Math.abs(point[1])<=90)
          assert(Number.isFinite(uncertaintyMetres)&&uncertaintyMetres>0)
          patch.spatial={...r.spatial,point:{type:'Point',coordinates:point},precision:'SKETCH',
            horizontalUncertaintyMetres:uncertaintyMetres,evidenceIds:[item.assessment]}
        }
      }else if(field==='spatial'){
        assert(p.plan.subject==='geography'&&['BOULDER','CLIFF'].includes(r.kind))
        assert(!r.spatial.point&&!r.spatial.footprint&&!r.spatial.measurement&&!r.spatial.evidenceIds.length)
        const {point,uncertaintyMetres,sectorRevision}=value
        assert(Number.isSafeInteger(sectorRevision)&&sector.revision===sectorRevision,"Sector changed")
        assert.deepEqual(value,{point,uncertaintyMetres,sectorRevision})
        assert(Array.isArray(point)&&point.length===2&&point.every(Number.isFinite)&&Math.abs(point[0])<=180&&Math.abs(point[1])<=90)
        assert(Number.isFinite(uncertaintyMetres)&&uncertaintyMetres>0)
        patch={spatial:{...r.spatial,point:{type:'Point',coordinates:point},precision:'SKETCH',
          horizontalUncertaintyMetres:uncertaintyMetres,evidenceIds:[item.assessment]}}
      }else{
        assert(p.plan.subject==='climbing'&&r.climb&&['name','printedLabel','description'].includes(field))
        assert(typeof value==='string'&&value.trim()===value&&value.length&&value!==r[field])
        assert(a.decision==='correct'||!r[field])
        if(field==='printedLabel'){
          assert(!r.media.length&&!graph.get(r.parentId).record.media.some(m=>m.problemIds?.includes(r.id)))
          for(const {record:t} of graph.values())assert(t.id===r.id||t.parentId!==r.parentId||t.printedLabel!==value)
        }
        patch={[field]:value}
      }
      // A pending delivery has its own draft overlay. Amend the accepted
      // revision without submitting or modifying that draft.
      const {pendingUpdate,pendingCorrections,...accepted}=state
      next=core.editRecord(accepted,{expectedRevision:r.revision,mutationId:p.request,patch,reset:[]})
      if(pendingUpdate)next={...next,pendingUpdate}
      if(pendingCorrections)next={...next,pendingCorrections}
    }
    const expected={...r,...patch,revision:r.revision+1}
    // Projection populates the canonical default on pre-grouping records
    // and reconciles the provider's order with any added or removed views.
    if(!r.grouping&&next.record.grouping)expected.grouping={membership:'AUTOMATIC',nameComponents:[]}
    if(patch.media&&state.providerMedia?.length){
      const presentation=r.presentation??{numberingRevision:0,numberingPending:false,
        stableCode:null,photoId:null,documentId:null,mediaOrder:[]}
      const ids=patch.media.map(m=>m.id)
      const chosen=state.corrections?.presentation?.mediaOrder
      const order=(chosen??presentation.mediaOrder).filter(id=>ids.includes(id))
      const retained=[...order,...ids.filter(id=>!order.includes(id))]
      // A provider can rebuild an automatic order from the new media list
      // when the source has no presentation. Only an addition to an already
      // automatic gallery may put the marked views first. Never move an old
      // view relative to another one or override an explicit order.
      const automatic=chosen===undefined&&['formation','markedPanel'].includes(item.field)&&!item.value.remove?.length&&
        !state.contributions.some(c=>c.fields?.presentation?.mediaOrder?.length)&&
        !state.derivations?.presentation?.mediaOrder?.length&&
        presentation.mediaOrder.length===r.media.length&&
        r.media.every((m,i)=>presentation.mediaOrder[i]===m.id)
      const first=next.record.presentation?.mediaOrder?.[0]
      expected.presentation={...presentation,mediaOrder:automatic&&first===ids[0]?ids:retained}
    }
    assert.deepEqual(next.record,expected)
    assert.deepEqual(next.contributions,state.contributions)
    changed.set(r.id,next)
  }
  assert.equal(pendingPhotos.size,0)
  return changed
}

export function receipt(p,hash,row){
  const expected={id:p.request,idempotencyKey:p.request,complete:true,payloadSha256:hash,
    actions:p.plan.actions,review:p.review,sectorId:p.plan.sectorId}
  assert.equal(row.request_sha256,hash)
  assert.deepEqual(row.response,expected)
  return expected
}

async function run(){
  const mode=process.env.GUIDE_ACTION
  assert(['lookup','rehearse-machine','publish-machine'].includes(mode))
  const bytes=read('/review/revision.json'),hash=sha(bytes),p=packet(bytes)
  const {default:pg}=await import('pg')
  const {ClimbingStore}=await import('../services/climbing-api/dist/store.js')
  const core=await import('../dist/climbing/record-state.js')
  const db=new pg.Pool({connectionString:read('/run/secrets/api-database-url','utf8').trim(),max:1,
    options:'-c statement_timeout=42000 -c lock_timeout=4000 -c jit=off'})
  const store=new ClimbingStore(db)
  const client=await db.connect()
  const query=(sql,args)=>client.query(sql,args)
  try{
    await query(mode==='lookup'?'BEGIN READ ONLY':'BEGIN')
    if(mode!=='lookup')await query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))")
    const row=(await query('SELECT request_sha256,response FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor,p.request])).rows[0]
    if(row||mode==='lookup'){
      assert(row,'No committed revision')
      console.log(JSON.stringify(receipt(p,hash,row)))
      return
    }
    const grant=await authorize(p,hash)
    const ids=p.plan.actions.map(a=>a.recordId).sort()
    // Ordinary amendments preserve IDs, aliases and live ledger references.
    // Archiving a duplicate must not leave a dangling reference.
    if(p.operation==='SUPERSEDE'){
      const refs=await query(`SELECT 1 FROM climbing.climb_heads WHERE operation='UPSERT'
        AND (climb_id=ANY($1::text[]) OR context_ids && $1::text[]) LIMIT 1`,[ids])
      assert.equal(refs.rowCount,0,'Dependent climb')
    }
    const graph=await store.loadGraph(client),changes=revise(graph,p,core)
    const expected=ids.map(id=>JSON.parse(JSON.stringify(changes.get(id))))
    await store.persistGraph(client,{id:actor,decisionId:grant.id},p.request,graph,changes,new Map(),'EDIT')
    const actual=(await query('SELECT record_id,state,actor,decision_id FROM climbing.changes WHERE mutation_id=$1 ORDER BY record_id',[p.request])).rows
    assert.deepEqual(actual,ids.map((record_id,i)=>({record_id,state:expected[i],actor,decision_id:grant.id})))
    const after=sha(JSON.stringify(sorted(expected)))
    const response={id:p.request,idempotencyKey:p.request,complete:true,payloadSha256:hash,actions:p.plan.actions,
      review:p.review,sectorId:p.plan.sectorId}
    await query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
      [actor,p.request,hash,JSON.stringify(response),JSON.stringify({grant,p,after})])
    await query('SET CONSTRAINTS ALL IMMEDIATE')
    if(mode==='publish-machine'){
      assert.equal(after,process.env.GUIDE_REHEARSAL_SHA256)
      assert.deepEqual(await authorize(p,hash),grant)
      await query('COMMIT')
    }
    console.log(JSON.stringify({mode,after,hash}))
  }finally{
    await query('ROLLBACK').catch(()=>{})
    client.release()
    await db.end()
  }
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await run()
