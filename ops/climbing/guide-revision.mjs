// Private owner operator, separate from the creation and trail importers.
import assert from 'node:assert/strict'
import {isDeepStrictEqual} from 'node:util'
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

// The first member uses the ordinary grant. Every other sector needs
// its own Platform identity, explicitly supplied in the reviewed plan.
export function parkingScopes(p){
  const {plan,edits}=p,ctx=plan.context
  if(plan.subject!=='placeAccess'||!ctx)return []
  const {parkingScopes:refs}=ctx
  assert.deepEqual(ctx,{parkingScopes:refs})
  const v=edits[0].value
  assert(p.operation==='AMEND'&&edits.length===1&&edits[0].field==='independentAccess'&&
    Array.isArray(refs)&&refs.length>=1&&refs.length<=31&&Array.isArray(v.members)&&
    v.members.length===refs.length+1&&v.members[0].id===plan.sectorId,'Expected a complete shared parking scope')
  const ids=[p.request,p.scope,plan.sectorId]
  for(const [i,ref] of refs.entries()){
    const {sectorId,request,scope}=ref
    assert.deepEqual(ref,{sectorId,request,scope})
    assert(sectorId===v.members[i+1].id,'Wrong parking member order')
    ids.push(request,scope,sectorId)
  }
  assert(ids.every(uuid)&&new Set(ids).size===ids.length,'Use distinct parking sectors, requests and scopes')
  return refs
}

export function packet(bytes){
  assert(bytes.length<=2**20)
  const p=JSON.parse(bytes)
  const {request,scope,original,operation,plan,review,edits,guide,sourceId}=p
  assert.deepEqual(p,{contract:'rockingest.guide-revision.v1',request,scope,original,operation,plan,review,edits,guide,sourceId,importer})
  const {job,subject,comparison,sectorId,actions}=plan
  const {context}=plan
  assert.deepEqual(plan,{job,subject,comparison,sectorId,actions,...(['hierarchy','placeTree','physicalParent'].includes(subject)||subject==='placeAccess'&&context?{context}:{})})
  if(['hierarchy','placeTree'].includes(subject)){
    assert(operation==='AMEND'&&context,'Missing hierarchy scope')
    const d=context.destination
    if(d){
      const {sectorId:other,request:second,scope:delegation,revision,area,region}=d
      assert.deepEqual(d,{sectorId:other,request:second,scope:delegation,revision,area,region})
      assert([other,second,delegation].every(uuid)&&other!==sectorId&&
        new Set([scope,request,second,delegation]).size===4,'Distinct destination scope required')
    }
  }
  assert(['AMEND','SUPERSEDE'].includes(operation)&&[request,scope,sectorId,sourceId].every(uuid))
  assert(typeof guide==='string'&&guide.trim()&&[job,comparison,original].every(hex))
  assert(review===sha(JSON.stringify(sorted(plan))))
  assert(Array.isArray(actions)&&actions.length>0&&actions.length<=128&&Array.isArray(edits)&&edits.length===actions.length)
  assert(new Set(actions.map(x=>x.recordId)).size===actions.length&&new Set(actions.map(x=>x.finding)).size===actions.length)
  for(const a of actions){
    const {recordId,revision,decision,finding}=a
    assert.deepEqual(a,{recordId,revision,decision,finding})
    assert(uuid(recordId)&&Number.isSafeInteger(revision)&&(revision>=1||revision===0&&['walkingNetwork','placeTree','physicalParent'].includes(subject)&&operation==='AMEND'&&decision==='enrich')&&hex(finding))
    if(subject==='editorialReview')assert(operation==='AMEND'&&(decision==='accept'||decision==='decline'&&actions.length===1))
    else assert(operation==='SUPERSEDE'?decision==='merge':['correct','enrich'].includes(decision))
  }
  parkingScopes(p)
  return p
}

export function authenticate(p,hash,nonce,bytes,signature,pin){
  assert(pin.length===32&&bytes.length<=32768)
  const key=createPublicKey({format:'jwk',key:{kty:'OKP',crv:'Ed25519',x:pin.toString('base64url')}})
  assert(verify(null,bytes,key,signature))
  const result=JSON.parse(bytes),{id,actor,expires}=result.grant
  const now=Date.now()/1000
  assert(uuid(id)&&uuid(actor)&&Number.isSafeInteger(expires)&&now<expires&&expires<=now+3600)
  const d=p.plan.context?.destination
  if(d){
    assert(uuid(result.destination?.id)&&result.destination.id!==id,'Missing distinct destination grant')
    assert.deepEqual(result.destination,{...result.grant,id:result.destination.id,
      request:d.request,scope:d.scope,sector:d.sectorId},'Wrong destination authority')
  }
  const permission=p.plan.subject==='fixtureRetirement'?{permission:fixturePermission}:p.plan.subject==='editorialReview'?{permission:declining(p)?declinePermission:reviewPermission}:{}
  const refs=parkingScopes(p),grants=result.parkingGrants
  if(refs.length){
    assert(Array.isArray(grants)&&grants.length===refs.length,'Missing parking grants')
    const seen=new Set([id])
    for(const [i,{request,scope,sectorId}] of refs.entries()){
      const g=grants[i]
      assert(uuid(g?.id)&&!seen.has(g.id),'Duplicate parking grant')
      assert.deepEqual(g,{...result.grant,id:g.id,request,scope,sector:sectorId},'Wrong parking grant')
      seen.add(g.id)
    }
  }
  const parking=refs.length?{parkingGrants:grants}:{}
  assert.deepEqual(result,{nonce,...permission,...parking,...(d?{destination:result.destination}:{}),grant:{contract:'platform.guide-revision.v1',destination:'rockdb',kind:'SERVICE',
    actor,id,expires,operation:p.operation,request:p.request,sector:p.plan.sectorId,original:p.original,
    scope:p.scope,manifest:hash,importer,actions:p.plan.actions.length}})
  return d?{...result.grant,destinationGrant:result.destination}:{...result.grant,...permission,...parking}
}

async function authorize(p,hash,retain){
  const nonce=randomBytes(32).toString('hex')
  const [body,sig]=await new Promise((resolve,reject)=>{
    const req=get({socketPath:'/authority/verify.sock',path:'/verify/'+nonce,agent:false,signal:AbortSignal.timeout(5000)},res=>{
      if(res.statusCode!==200){res.resume();reject(Error('Revision grant unavailable'));return}
      let size=0
      const chunks=[]
      res.on('error',reject)
      res.on('data',b=>{if((size+=b.length)>32768)res.destroy(Error('Oversize grant'));else chunks.push(b)})
      res.on('end',()=>resolve([Buffer.concat(chunks),res.headers['x-topomare-grant-signature']]))
    })
    req.on('error',reject)
  })
  const pin=Buffer.from(read('/run/secrets/guide-authority.pub','utf8').trim(),'base64')
  const grant=authenticate(p,hash,nonce,body,Buffer.from(sig,'base64'),pin)
  // Retain the verified, nonce-bound public decision only in owner history.
  // Never send the verifier response or principal details to the resident.
  if(retain)retain({body:body.toString('base64'),signature:sig,keySha256:sha(pin)})
  return grant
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
  assert(r&&r.visibility==='PUBLIC'&&r.stage!=='ARCHIVED'&&!r.obsolete,'Missing or inactive record')
  assert(!state.reviewHold&&!state.pendingUpdate&&!state.pendingCorrections&&!state.pendingCompletion&&
    (!r.review||r.review==='ACCEPTED'),'Pending review or hold')
  return r
}

// Both the isolated preview and the locked owner use this exact query.
// Never return payloads, private claim ids or actor identities to the reader.
export const gradeDeliverySQL=`SELECT r.id,r.revision::integer head,d.payload_sha256 delivery,
 d.payload->>'sourceDocumentId' document,d.payload->>'sourceSha256' digest,d.source_id source,
 x.entry,EXISTS (
   SELECT 1 FROM climbing.changes e JOIN climbing.mutations m
    ON m.actor=e.actor AND m.mutation_id=e.mutation_id
   CROSS JOIN LATERAL jsonb_array_elements(m.request#>'{p,plan,actions}') WITH ORDINALITY a(action,n)
   WHERE e.record_id=r.id AND e.revision<=r.revision AND e.actor='service:rockingest' AND e.operation='EDIT'
    AND m.request#>>'{grant,id}'=e.decision_id AND m.request#>>'{grant,kind}'='SERVICE'
    AND m.request#>>'{grant,manifest}'=m.request_sha256
    AND m.request#>>'{p,contract}'='rockingest.guide-revision.v1'
    AND m.request#>>'{p,sourceId}'=h.source_id::text AND m.request#>>'{p,original}'=d.payload->>'sourceSha256'
    AND action->>'recordId'=r.id AND action->>'revision'=(e.revision-1)::text
    AND m.request#>>ARRAY['p','edits',(n-1)::text,'field']='boulderGrades'
    AND m.request#>>ARRAY['p','edits',(n-1)::text,'value','legacy','delivery']=d.payload_sha256
    AND e.state->'contributions'=r.state->'contributions'
 ) amended
 FROM climbing.records r JOIN climbing.climb_heads h ON h.climb_id=r.id
 JOIN climbing.climb_deliveries d USING (revision_id,source_id,climb_id)
 CROSS JOIN LATERAL jsonb_array_elements(d.payload->'records') x(entry)
 WHERE h.source_id=$1 AND r.id=ANY($2::text[]) AND h.operation='UPSERT'
 AND r.state#>>'{record,visibility}'='PUBLIC' AND x.entry->>'id'=r.id
 AND d.payload->>'contract'='rocksuite.source-contribution.v2' AND d.payload->>'operation'='UPSERT'
 AND d.payload->>'revisionId'=h.revision_id::text AND d.payload->>'revision'=h.revision::text
 AND d.payload->>'climbId'=r.id AND d.payload->>'sourceId'=h.source_id::text
 AND d.payload->>'idempotencyKey'=d.idempotency_key::text
 AND d.proof->>'contract'='rocksuite.climb-seal.v1' AND d.proof->>'payloadSha256'=d.payload_sha256
 AND d.proof->>'idempotencyKey'=d.idempotency_key::text AND d.proof->>'assemblyId'=d.payload#>>'{assembly,id}'
 AND d.proof->>'evidenceSha256' ~ '^[0-9a-f]{64}$' AND d.proof->>'dependencySha256' ~ '^[0-9a-f]{64}$'
 AND d.proof->>'dependencySha256'=d.payload#>>'{assembly,dependencySha256}'
 AND jsonb_array_length(d.payload->'sources')=1
 AND d.payload#>>'{sources,0,sha256}'=d.payload->>'sourceSha256'
 AND d.payload#>>'{sources,0,sourceDocumentId}'=d.payload->>'sourceDocumentId'`

// Separate from the single-document problem and access witness. Bind every
// document of a composite route delivery, including the original primary.
export const routeGradeSQL=`SELECT r.id,r.revision::integer head,d.payload_sha256 delivery,
 d.payload->>'sourceDocumentId' document,d.payload->>'sourceSha256' digest,d.source_id source,
 d.payload->'sources' documents,
 ARRAY(SELECT s.state#>>'{record,printedLabel}' FROM climbing.records s
   WHERE s.id<>r.id AND s.state#>>'{record,parentId}'=r.state#>>'{record,parentId}'
   AND s.state#>>'{record,kind}'='ROUTE' AND s.state#>>'{record,stage}'<>'ARCHIVED'
   AND s.state#>>'{record,printedLabel}' IS NOT NULL LIMIT 4097) labels,
 x.entry,EXISTS (
   SELECT 1 FROM climbing.changes e JOIN climbing.mutations m
    ON m.actor=e.actor AND m.mutation_id=e.mutation_id
   CROSS JOIN LATERAL jsonb_array_elements(m.request#>'{p,plan,actions}') WITH ORDINALITY a(action,n)
   WHERE e.record_id=r.id AND e.revision<=r.revision AND e.actor='service:rockingest' AND e.operation='EDIT'
    AND m.request#>>'{grant,id}'=e.decision_id AND m.request#>>'{grant,kind}'='SERVICE'
    AND m.request#>>'{grant,manifest}'=m.request_sha256
    AND m.request#>>'{p,contract}'='rockingest.guide-revision.v1'
    AND m.request#>>'{p,sourceId}'=h.source_id::text AND m.request#>>'{p,request}'=e.mutation_id::text AND m.response->'complete'='true'::jsonb
    AND action->>'recordId'=r.id AND action->>'revision'=(e.revision-1)::text
    AND m.request#>>ARRAY['p','edits',(n-1)::text,'field']='ropedFacts'
    AND m.request#>>ARRAY['p','edits',(n-1)::text,'value','legacy','delivery']=d.payload_sha256
    AND e.state->'contributions'=r.state->'contributions'
 ) amended
 FROM climbing.records r JOIN climbing.climb_heads h ON h.climb_id=r.id
 JOIN climbing.climb_deliveries d USING (revision_id,source_id,climb_id)
 CROSS JOIN LATERAL jsonb_array_elements(d.payload->'records') x(entry)
 WHERE h.source_id=$1 AND r.id=ANY($2::text[]) AND h.operation='UPSERT'
 AND r.state#>>'{record,visibility}'='PUBLIC' AND x.entry->>'id'=r.id
 AND d.payload->>'contract'='rocksuite.source-contribution.v2' AND d.payload->>'operation'='UPSERT'
 AND d.payload->>'revisionId'=h.revision_id::text AND d.payload->>'revision'=h.revision::text
 AND d.payload->>'climbId'=r.id AND d.payload->>'sourceId'=h.source_id::text
 AND d.payload->>'idempotencyKey'=d.idempotency_key::text
 AND d.proof->>'contract'='rocksuite.climb-seal.v1' AND d.proof->>'payloadSha256'=d.payload_sha256
 AND d.proof->>'idempotencyKey'=d.idempotency_key::text AND d.proof->>'assemblyId'=d.payload#>>'{assembly,id}'
 AND d.proof->>'evidenceSha256' ~ '^[0-9a-f]{64}$' AND d.proof->>'dependencySha256' ~ '^[0-9a-f]{64}$'
 AND d.proof->>'dependencySha256'=d.payload#>>'{assembly,dependencySha256}'
 AND x.entry#>>'{fields,kind}'='ROUTE' AND jsonb_array_length(d.payload->'sources') BETWEEN 1 AND 64
 AND d.payload#>>'{sources,0,sha256}'=d.payload->>'sourceSha256'
 AND d.payload#>>'{sources,0,sourceDocumentId}'=d.payload->>'sourceDocumentId'`

export function gradeBinding(graph,id,revision,sourceId,original,row){
  const state=graph.get(id),r=available(state),route=r.kind==='ROUTE'
  assert(r.id===id&&(route||r.kind==='PROBLEM')&&r.revision===revision&&r.climb,'Stale or ineligible climb')
  assert(!state.createdByHuman&&!state.confirmations?.length&&!state.priorEditions?.length&&
    !state.beforeArchiveStage&&!state.routeHistory&&!state.producerMarks?.length&&
    !['grade','information','sources'].some(k=>Object.hasOwn(state.corrections,k)),'Protected grade claim')
  const active=state.contributions.filter(c=>!c.withdrawn),claim=active[0]
  assert(active.length===1&&claim.key==='rocksuite:'+sourceId+':'+id&&!claim.unverified&&!claim.markedReview&&
    !claim.assertedFields&&claim.claimIds.length,'Expected one active RockSuite climb')
  const source=claim.fields.sources[0]
  assert(claim.fields.sources.length===1&&source.sourceId===sourceId&&(source.kind==='file'||route&&source.kind==='web')&&
    uuid(source.subjectId)&&(source.guide??(route?source.title:null))?.trim()&&r.sources.length===1&&
    digestValue(r.sources)===digestValue(claim.fields.sources),'Wrong climb source')
  assert(row?.id===id&&row.head===revision&&row.source===sourceId&&hex(row.delivery)&&uuid(row.document)&&
    hex(original)&&hex(row.digest),'No current sealed delivery for this source')
  const web=route&&source.kind==='web'
  if(route){
    const docs=row.documents
    assert(Array.isArray(docs)&&docs.length&&docs.every(d=>uuid(d.sourceDocumentId)&&hex(d.sha256))&&
      docs[0].sha256===row.digest&&docs[0].sourceDocumentId===row.document&&
      new Set(docs.map(d=>d.sourceDocumentId)).size===docs.length,'Unresolved route documents')
  }
  if(web){
    const cited=new URL(source.url),capture=new URL(row.capture)
    const host=u=>u.hostname.replace(/^www[.]/,'')
    assert([cited,capture].every(u=>u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash)&&
      host(cited)===host(capture)&&(cited.pathname==='/'||cited.pathname===capture.pathname),
      'Capture outside the sealed publisher or page')
  }else assert.equal(row.digest,original,'Wrong sealed document')
  const x=row.entry
  assert(x.id===id&&x.fields.kind===r.kind&&!x.unverified&&!x.assertedFields&&x.evidenceIds.length&&
    x.publicationDate===claim.publicationDate&&x.fields.climb.sectorId===r.climb.sectorId&&
    digestValue(x.evidenceIds)===digestValue(claim.claimIds.slice(0,x.evidenceIds.length)),'Unbound source claim')
  if(claim.revision===x.revision){
    assert(claim.claimIds.length===x.evidenceIds.length&&digestValue(x.fields)===digestValue(claim.fields),
      'Delivery differs from current claim')
  }else{
    // Only a prior signed decision on this very delivery can extend the claim.
    const stable=({grade,information,...fields})=>{
      const {schemaVersion,gradeReadings,...rest}=information??{}
      if(route){
        delete fields.printedLabel
        // The signed amendment proof above covers the entire current claim.
        // Match all structural fields outside the two variant decisions too.
        const {variantOfId,variantStatus,...structure}=fields.route??{}
        fields.route={schemaVersion:1,pitchIds:[],pitchSequenceComplete:false,statedPitchCount:null,
          belays:[],startDirections:'',startSegmentIds:[],descents:[],...structure}
        delete rest.gradeApplications
        delete rest.disciplines
      }
      return digestValue([fields,rest])
    }
    assert(row.amended===true&&claim.revision>x.revision&&stable(x.fields)===stable(claim.fields)&&
      claim.claimIds.includes(row.delivery),'Missing previous signed grade amendment')
  }
  const {rockId,sectorId,areaId,regionId,ownership}=r.climb
  const lineage=[]
  let parent=r.parentId
  for(const [key,kind] of [...(rockId?[[rockId,route?'CLIFF':'BOULDER']]:[]),[sectorId,'SECTOR'],[areaId,'AREA'],[regionId,'REGION']]){
    const v=available(graph.get(key))
    assert(v.id===key&&key===parent&&v.kind===kind,'Unverified climb ancestry')
    lineage.push([key,v.revision])
    parent=v.parentId
  }
  assert(ownership===(rockId?'ROCK':'SECTOR'),'Unverified climb placement')
  return {subjectId:source.subjectId,document:row.document,delivery:row.delivery,claimRevision:claim.revision,
    ancestry:digestValue(lineage),...(route?{documents:row.documents,original,...(web?{capture:row.capture}:{})}:{})}
}


// Amend the cited guide contribution through owner resolution. editRecord would
// create a human override and cannot change an imported grade baseline.
function climbFacts(graph,p,a,item,core,histories){
  const state=graph.get(a.recordId),r=available(state)
  const problem=item.field==='boulderGrades'
  assert(p.operation==='AMEND'&&p.plan.subject==='climbing'&&(problem?r.kind==='PROBLEM':['ROUTE','PITCH'].includes(r.kind)),
    'Wrong amendment subject or climb kind')
  assert.equal(r.id,a.recordId)
  assert.equal(r.revision,a.revision,'Stale climb revision')
  assert.equal(r.climb?.sectorId,p.plan.sectorId,'Wrong sector')
  const decisions=['gradeApplications','disciplines'].some(k=>Object.hasOwn(item.value,k))
  if(decisions||problem||Object.hasOwn(item.value,'grade')||Object.hasOwn(item.value,'gradeReadings'))available(graph.get(p.plan.sectorId))
  const parent=available(graph.get(r.parentId))
  assert(r.climb.ownership==='SECTOR'?parent.id===p.plan.sectorId&&!r.climb.rockId:
    (parent.kind==='CLIFF'||problem&&parent.kind==='BOULDER')&&parent.id===r.climb.rockId&&parent.parentId===p.plan.sectorId,'Wrong physical parent')
  assert(!state.createdByHuman&&!state.confirmations?.length,'Human record or confirmed readings')
  const active=state.contributions.filter(c=>!c.withdrawn)
  const claim=active[0]
  const legacy=Object.hasOwn(item.value,'legacy')
  if(legacy){
    const row=histories.get(r.id)
    const binding=gradeBinding(graph,r.id,a.revision,p.sourceId,p.original,
      problem?row:{...row,capture:item.value.legacy?.capture})
    assert.deepEqual(item.value.legacy,binding,'Stale legacy binding. Refresh inspection')
    assert(a.decision==='correct'&&![p.original,binding.delivery,binding.ancestry].includes(item.assessment)&&
      !claim.claimIds.includes(item.assessment),'Supply a fresh independent grade assessment')
  }else assert(active.length===1&&claim.key==='guide_index:'+r.id&&!claim.unverified&&!claim.markedReview&&
    !state.priorEditions?.length,'Expected one active guide index contribution')
  const cited=s=>(s.guide??(legacy&&!problem?s.title:null))===p.guide&&s.sourceId===p.sourceId
  assert(claim.fields.sources.length===1&&cited(claim.fields.sources[0])&&r.sources.some(cited),'Wrong guide source')
  const {value,assessment}=item
  assert.deepEqual(item,{field:item.field,value,assessment,finding:a.finding})
  assert(hex(assessment)&&a.finding===sha(JSON.stringify(sorted([assessment,value]))),'Wrong assessment digest')
  const linking=Object.hasOwn(value,'variant')
  if(linking){
    assert(!problem&&r.kind==='ROUTE'&&a.decision==='correct'&&p.edits.length===1&&
      value.variant?.sourceId===p.sourceId&&value.previousBase===(r.route?.variantOfId??null),
      'Use one correct action with previousBase and an exact source-bound variant')
  }
  const allowed=problem?['grade','gradeReadings','legacy']:legacy?
    ['grade','gradeReadings','legacy','printedLabel','witnesses','gradeApplications','disciplines']:['grade','roped','gradeReadings','classifications','sequence','gradeApplications','disciplines']
  if(linking){
    assert(!Object.hasOwn(value,'sequence'),'Amend pitch membership separately from a route link')
    allowed.push('variant','previousBase','printedLabel')
  }
  assert(value&&Object.keys(value).every(k=>allowed.includes(k)),'Unsupported climb field')
  if(problem)assert(value.gradeReadings?.length,'Cite at least one problem grade reading')
  if(decisions){
    assert(claim.fields.sources[0].subjectId===(legacy?value.legacy.subjectId:r.id),'Expected this exact listing source subject')
    assert(!state.priorEditions?.length&&!r.sourceResolution?.unresolved?.length&&!r.verification?.unverified?.length,
      'Resolve outstanding provenance or verification before route decisions')
    assert(!Object.hasOwn(state.corrections,'roped'),'Protected protection facts')
    assert(!claim.claimIds.includes(assessment)&&assessment!==p.original,'Supply a fresh route assessment')
  }
  if(decisions||Object.hasOwn(value,'grade')||Object.hasOwn(value,'gradeReadings')){
    assert(!['grade','information','sources'].some(k=>Object.hasOwn(state.corrections,k)),'Protected grade, information or source')
  }
  const f=claim.fields,patch={}
  if((legacy||linking)&&!problem){
    const label=Object.hasOwn(value,'printedLabel')
    assert(linking||label||value.gradeReadings?.length||decisions,'Supply a printed mark, readings or route decisions')
    assert(!Object.hasOwn(value,'grade')||value.gradeReadings?.length,'Baseline changes require readings')
    if(label){
      const mark=value.printedLabel,labels=legacy?histories.get(r.id).labels:[]
      assert(r.printedLabel==null&&f.printedLabel==null&&!Object.hasOwn(state.corrections,'printedLabel')&&
        !r.verification?.unverified.some(m=>m.field==='printedLabel'),'Existing or protected printed mark')
      assert(typeof mark==='string'&&mark.trim()===mark&&mark.length>0&&mark.length<=24&&
        !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(mark),'Invalid printed mark')
      assert(labels.length<=4096&&!labels.some(l=>normalize(l)===normalize(mark))&&
        !p.edits.some((e,i)=>e!==item&&e.value.printedLabel&&
          graph.get(p.plan.actions[i].recordId)?.record.parentId===r.parentId&&
          normalize(e.value.printedLabel)===normalize(mark)),'Conflicting printed mark')
      patch.printedLabel=mark
    }
    if(value.legacy?.capture){
      const keys=[...(linking?['variant']:[]),...(label?['printedLabel']:[]),...(value.gradeReadings??[]).map(row=>'reading:'+row.id),
        ...['gradeApplications','disciplines'].filter(k=>Object.hasOwn(value,k))]
      assert(Array.isArray(value.witnesses)&&value.witnesses.length===keys.length,'One archive locator per decision')
      for(const [i,w] of value.witnesses.entries()){
        assert.deepEqual(w,{key:keys[i],path:w.path,sha256:w.sha256})
        assert(hex(w.sha256)&&Array.isArray(w.path)&&w.path.length>=2&&w.path.length<=8&&
          ['tables','galleries','prose','headings'].includes(w.path[0])&&w.path.slice(1).every(k=>
            (Number.isSafeInteger(k)&&k>=0)||['pages','title','description','headers'].includes(k)),'Invalid archive locator')
      }
    }else assert(!Object.hasOwn(value,'witnesses'),'Web witnesses require an archived page')
  }
  if(Object.hasOwn(value,'grade'))patch.grade=value.grade
  if(Object.hasOwn(value,'roped'))patch.roped=value.roped
  for(const key of ['gradeReadings','classifications','gradeApplications','disciplines'])if(Object.hasOwn(value,key)){
    const rows=value[key]
    assert(Array.isArray(rows)&&rows.every(row=>row.sourceId===p.sourceId&&
      row.evidenceIds?.length===1&&row.evidenceIds[0]===assessment),'Bind each observation to the source and assessment')
    // Keep earlier assessments on untouched readings. Reject duplicate incoming IDs
    // in the owner schema, including two replacements of the same previous reading.
    const retained=[]
    if(key==='gradeReadings'){
      assert(rows.length,'Supply at least one grade reading')
      for(const old of f.information?.gradeReadings??[]){
        if(!rows.some(row=>row.id===old.id))retained.push(old)
        else assert.equal(old.sourceId,p.sourceId,'Cannot replace a reading from another source')
      }
    }
    patch.information={schemaVersion:1,...f.information,...patch.information,[key]:[...retained,...rows]}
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
  if(linking){
    const v=core.GuideVariantSchema.parse(value.variant)
    patch.route={schemaVersion:1,pitchIds:[],pitchSequenceComplete:false,statedPitchCount:null,belays:[],
      startDirections:'',startSegmentIds:[],descents:[],...f.route,...patch.route,
      variantOfId:v.base.id,variantStatus:v.status}
    if(v.status==='PROJECT')assert(value.grade===null&&value.gradeReadings?.length,
      'A project variant needs verbatim readings and a null baseline')
  }
  for(const key of Object.keys(patch)){
    assert(!Object.hasOwn(state.corrections,key),'Protected correction on '+key)
    assert(a.decision==='correct'||f[key]==null,'Use correct for an existing '+key)
  }
  const fields={...f,...patch}
  if(fields.route?.variantStatus==='PROJECT')assert(fields.grade===null&&fields.information?.gradeReadings?.length,
    'Revise the project decision explicitly before assigning a baseline')
  if(fields.information?.gradeApplications)
    assert.deepEqual(fields.information.gradeApplications[0]?.baseline,fields.grade,
      'Grade application must match the stated grade. Reassess it when changing the baseline')
  assert.notDeepEqual(fields,f,'No changed climb facts')
  const extra=legacy?[item.value.legacy.delivery,assessment]:[assessment]
  if(linking)extra.push(value.variant.faceEvidence)
  const revised={...claim,fields,revision:claim.revision+1,claimIds:[...new Set([...claim.claimIds,...extra])]}
  // Rebind only an already current owner placement. Grade edits cannot
  // invalidate it, revive stale derivations or move a climb.
  const basis=c=>core.canonicalValue([[c.key,c.revision]])
  const next=core.contribute(legacy&&state.hierarchyBasis===basis(claim)?
    {...state,hierarchyBasis:basis(revised)}:state,revised)
  assert.deepEqual(next.contributions.at(-1),revised,'Source projection changed the input')
  if(legacy)assert.deepEqual(next.contributions.slice(0,-1),state.contributions.filter(c=>c!==claim))
  assert.deepEqual(next.corrections,state.corrections)
  assert.deepEqual(next.ratingAuthority,state.ratingAuthority)
  const expected={...r,revision:r.revision+1,...patch}
  if(Object.hasOwn(patch,'grade')||value.gradeApplications){
    const conditional=fields.information?.gradeApplications?.[0]?.unconditional===null
    const resolved=core.resolveClimbingGrade(fields)
    assert.deepEqual(next.record.ratings.grade.baseline,conditional?null:resolved.grade)
    expected.grade=conditional?null:next.record.ratings.grade.value
    expected.ratings={...r.ratings,grade:next.record.ratings.grade}
    if(resolved.gradeConversion)expected.gradeConversion=resolved.gradeConversion
    else delete expected.gradeConversion
  }
  assert.deepEqual(next.record,expected,'Unexpected change outside requested facts')
  if(linking){
    core.checkGuideVariant(new Map(graph).set(r.id,next),r.id,value.variant,p.guide,p.original,assessment)
  }
  return next
}

// Match the exact sector transition, not just an actor string or today's
// correction. The raw before/after states stay inside the private projector.
export const sectorProofSQL=`WITH events AS (
 SELECT c.*,lag(state) OVER w prior,lag(revision) OVER w previous
 FROM unnest($1::text[]) ids(id) CROSS JOIN LATERAL
 (SELECT record_id,revision,actor,operation,decision_id,mutation_id,state FROM climbing.changes
  WHERE record_id=ids.id ORDER BY revision DESC LIMIT 128) c
 WINDOW w AS (PARTITION BY record_id ORDER BY revision)
)
SELECT h.record_id,h.revision::integer,
 CASE WHEN h.actor='service:rockexplorer:retire-guide-remnants'
  AND h.operation='SOURCE_WITHDRAWAL' AND h.decision_id ~ '^guide-remnants:[a-f0-9]{64}$'
  AND m.request->>'operation'='RETIRE_GUIDE_REMNANTS'
  AND m.request#>>'{plan,contract}'='rockexplorer.retire-guide-remnants.v1'
  AND m.response->>'mutationId'=h.mutation_id::text AND m.response->>'hash'=m.request_sha256
  AND m.response->'records' ? h.record_id AND h.previous=h.revision-1
  AND m.request->'plan'->'items'->h.record_id=jsonb_build_object(
   'kind','SECTOR','reason','retired-source','rev',h.previous,'parent',h.state#>>'{record,parentId}','name',h.state#>>'{record,name}')
  THEN jsonb_build_object('receipt',m.request_sha256,'before',m.request->'before'->>h.record_id,
   'after',m.request->'after'->>h.record_id,'prior',h.prior,'archived',h.state) END proof,
 h.actor='service:rockexplorer:obsolete-records' AND h.operation='SOURCE_WITHDRAWAL'
  AND h.decision_id='rockexplorer.obsolete-records.v1' AND m.request->>'operation'='OBSOLETE_RECORDS'
  AND m.response->>'mutationId'=h.mutation_id::text AND m.request->'records' ? h.record_id
  AND m.response->'entries' @> jsonb_build_array(jsonb_build_object('id',h.record_id,'kind','SECTOR','change','CLEARED'))
  AND h.prior#>>'{derivations,obsolete,reason}'='LEGACY_PIPELINE'
  AND h.state#>'{derivations,obsolete}' IS NULL
  AND (h.state #- '{record,revision}')=(h.prior #- '{record,revision}' #- '{derivations,obsolete}') cleared,
 h.state=r.state current_head
FROM events h JOIN climbing.records r ON r.id=h.record_id
LEFT JOIN climbing.mutations m ON m.actor=h.actor AND m.mutation_id=h.mutation_id
 AND h.operation='SOURCE_WITHDRAWAL'
WHERE h.state#>>'{record,kind}'='SECTOR' AND h.state#>>'{record,stage}'='ARCHIVED'
ORDER BY h.record_id,h.revision`

// A separate PUBLIC projection. Never return private state, principal IDs,
// request payloads or decisions. A missing predecessor is not attribution.
export const protectionSQL=`WITH events AS (
 SELECT c.*,lag(c.state) OVER w prior,lag(c.revision) OVER w previous,r.revision head
 FROM climbing.records r CROSS JOIN LATERAL
 (SELECT record_id,revision,actor,operation,decision_id,mutation_id,state FROM climbing.changes
  WHERE record_id=r.id AND revision<=r.revision ORDER BY revision DESC LIMIT 129) c
 WHERE r.id=ANY($1::text[]) AND r.state#>>'{record,visibility}'='PUBLIC'
 WINDOW w AS (PARTITION BY c.record_id ORDER BY c.revision)
)
SELECT h.record_id,h.head::integer,h.revision::integer,field,
 CASE WHEN previous IS DISTINCT FROM h.revision-1 THEN 'UNKNOWN'
 WHEN h.actor IN ('service:rockexplorer:retire-guide-remnants','service:rockexplorer:retire-unverified-imports',
 'service:rockexplorer:obsolete-records','service:rockexplorer:source-integrity-repair','service:rockingest',
 'service:media:ROCKDEV','service:media:CATALOG') THEN h.actor
 WHEN h.actor LIKE 'service:%' THEN 'OTHER_SERVICE'
 WHEN h.actor ~ '^(user:)?[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN 'USER'
 ELSE 'UNKNOWN' END origin,
 CASE WHEN previous=h.revision-1 AND h.actor LIKE 'service:%' AND m.response->>'mutationId'=h.mutation_id::text
 AND m.request_sha256 ~ '^[a-f0-9]{64}$' THEN m.request_sha256 END receipt,
 CASE WHEN previous=h.revision-1 THEN h.operation END operation
FROM events h CROSS JOIN LATERAL (VALUES
 ('stage',state#>'{corrections,stage}',prior#>'{corrections,stage}'),
 ('presentation',state#>'{corrections,presentation}',prior#>'{corrections,presentation}'),
 ('completion',state->'pendingCompletion',prior->'pendingCompletion'),
 ('review',state->'reviewHold',prior->'reviewHold'),
 ('draft',state->'pendingCorrections',prior->'pendingCorrections')) flags(field,val,old)
LEFT JOIN climbing.mutations m ON m.actor=h.actor AND m.mutation_id=h.mutation_id
WHERE val IS DISTINCT FROM old AND h.revision>head-128
ORDER BY h.record_id,h.revision,field`

function restoreSector(state,p,value,assessment,history,core){
  const r=state.record,first=history[0],proof=first?.proof
  assert(proof&&hex(value.retirement)&&proof.receipt===value.retirement&&history.at(-1).current_head&&
    history.at(-1).revision===r.revision,'Missing sector retirement receipt or stale head')
  assert(history.slice(1).every((e,i)=>e.cleared===true&&e.revision===first.revision+i+1),
    'Intervening sector decision')
  const {prior,archived}=proof
  assert(sha(core.canonicalValue(prior))===proof.before&&sha(core.canonicalValue(archived))===proof.after,
    'Sector retirement snapshots differ')
  assert(prior.record.id===r.id&&prior.record.kind==='SECTOR'&&prior.record.revision===first.revision-1&&
    prior.record.visibility==='PUBLIC'&&prior.record.stage===value.stage&&prior.record.name===value.name&&
    ['DEVELOPMENT_STARTED','DEVELOPMENT_ADVANCED'].includes(value.stage)&&!Object.hasOwn(prior.corrections,'stage')&&
    !prior.pendingCompletion&&!prior.beforeArchiveStage&&!prior.derivations?.stage&&!state.derivations?.obsolete,
    'Protected sector lifecycle')
  const {obsolete,...active}=prior.record
  if(obsolete||prior.derivations?.obsolete){
    assert(obsolete?.reason==='LEGACY_PIPELINE'&&history.length===2&&
      core.canonicalValue(obsolete)===core.canonicalValue(prior.derivations?.obsolete),'Unverified legacy clearance')
  }
  assert(core.canonicalValue(archived)===core.canonicalValue({...prior,record:{...active,stage:'ARCHIVED',revision:first.revision},
    corrections:{...prior.corrections,stage:'ARCHIVED'}}),'Retirement changed other state')
  assert(state.corrections.stage==='ARCHIVED'&&!state.pendingCompletion&&!state.beforeArchiveStage&&
    !state.routeHistory&&!state.derivations?.stage&&!state.corrections.sources&&
    state.contributions.length===1&&!state.contributions[0].withdrawn&&
    state.contributions[0].key.startsWith('climbing_ingest:')&&!state.contributions[0].markedReview&&
    !state.contributions[0].unverified?.length&&!r.review&&!r.verification&&!r.sourceResolution?.unresolved.length,
    'Unresolved or protected sector')
  const {stage,...corrections}=state.corrections
  const fields={kind:r.kind,name:r.name,parentId:r.parentId,visibility:'PUBLIC',stage:value.stage,generated:false,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sectorId:null,sectorIds:[],parkingId:null,segmentIds:[],line:null,media:[],characteristics:[],establishment:[],
    description:'',grade:null,sources:[{kind:'file',guide:p.guide,title:p.guide,sourceId:p.sourceId,subjectId:r.id,url:null}]}
  const claim={fields,key:'guide_index:'+r.id,revision:1,claimIds:[assessment,p.original],withdrawn:false,
    assertedFields:['stage']}
  const next=core.contribute({...state,corrections},claim)
  const sources=[...r.sources,...fields.sources.filter(s=>!r.sources.some(t=>t.sourceId===s.sourceId&&t.subjectId===s.subjectId))]
  assert(core.canonicalValue(next)===core.canonicalValue({...state,corrections,contributions:[...state.contributions,claim],
    record:{...r,stage:value.stage,revision:r.revision+1,sources}}),'Sector restoration would change other fields')
  return next
}

const retirement='2e0c20a4-2dc0-4075-a4fd-e1c18a21ca86'
const physical=r=>['BOULDER','CLIFF'].includes(r.kind)
const normalize=s=>s.normalize('NFKC').trim().toLowerCase().replace(/[’′]/gu,"'")

// The resident projection runs this same query. Outline reconciliation can
// bump a dependent without editing it. Verify the writer, receipt and full
// state equality apart from revision before treating that event as inert.
export const withdrawalSQL=`SELECT h.record_id,h.revision::integer,h.actor,h.operation,h.mutation_id AS mutation,
 s=head.state AS current_head,
 NOT (s ?| ARRAY['routeHistory','producerMarks','priorEditions','confirmations']
   OR s->'corrections' ?| ARRAY['parentId','climb','grouping','visibility']
   OR coalesce(s->'derivations' ? 'stage',false) OR s->'record' ?| ARRAY['obsolete','verification'])
   AND s#>>'{record,visibility}'='PUBLIC'
   AND coalesce(s#>'{record,sourceResolution,unresolved}','[]')='[]' AS clear_path,
 (s - 'providerMedia' #- '{record,revision}')=
   (lag(s) OVER w - 'providerMedia' #- '{record,revision}') AS provider_only,
 CASE WHEN h.operation='SOURCE_WITHDRAWAL' THEN
   ((s#>'{contributions,0}') - 'revision' - 'withdrawn')=
     (((lag(s) OVER w)#>'{contributions,0}') - 'revision' - 'withdrawn')
   AND (s#>>'{contributions,0,revision}')::bigint=((lag(s) OVER w)#>>'{contributions,0,revision}')::bigint+1
   AND s->'corrections'=(lag(s) OVER w)->'corrections' END AS exact_withdrawal,
 CASE WHEN h.operation='SOURCE_WITHDRAWAL' AND h.actor='service:rockexplorer:retire-unverified-imports'
   THEN (SELECT jsonb_build_object('receipt',m.request_sha256,'request',m.request)
    FROM climbing.mutations m WHERE m.actor=h.actor AND m.mutation_id=h.mutation_id
    AND jsonb_typeof(m.response->'protectedHumanEdited')='array'
    AND m.response->'entries' @> jsonb_build_array(jsonb_build_object('id',h.record_id,'name',s#>'{record,name}')))
   END AS retirement_proof,
 CASE WHEN h.actor='service:rockexplorer:retire-guide-remnants' AND h.operation='SOURCE_WITHDRAWAL'
   AND h.decision_id ~ '^guide-remnants:[a-f0-9]{64}$'
   AND EXISTS (SELECT 1 FROM climbing.mutations m WHERE m.actor=h.actor AND m.mutation_id=h.mutation_id
    AND m.request->>'operation'='RETIRE_GUIDE_REMNANTS' AND m.request#>>'{plan,contract}'='rockexplorer.retire-guide-remnants.v1'
    AND m.response->>'mutationId'=h.mutation_id::text AND m.response->>'hash'=m.request_sha256
    AND m.response->'records' ? (s#>>'{record,climb,sectorId}') AND NOT m.response->'records' ? h.record_id
    AND m.request->'plan'->'items'->(s#>>'{record,climb,sectorId}')->>'reason'='retired-source') THEN
   (s #- '{record,revision}')=(lag(s) OVER (PARTITION BY h.record_id ORDER BY h.revision) #- '{record,revision}')
   ELSE false END AS branch_refresh,
 CASE WHEN h.actor='service:rockexplorer:retire-unverified-imports' AND h.operation='SOURCE_WITHDRAWAL'
   AND h.decision_id='user:complete-climbs-only-20261118' THEN EXISTS (
    SELECT 1 FROM climbing.mutations m WHERE m.actor=h.actor AND m.mutation_id=h.mutation_id
    AND m.request->>'operation'='RETIRE_UNVERIFIED_IMPORTS' AND m.response->>'mutationId'=h.mutation_id::text
    AND m.response->>'applied'='true' AND m.response->>'planSha256'=m.request->>'planSha256'
    AND NOT coalesce(m.response->'protectedHumanEdited' ? h.record_id,true)
    AND m.response->'entries' @> jsonb_build_array(jsonb_build_object('id',h.record_id,'kind',s#>>'{record,kind}',
       'category',CASE WHEN s ? 'pendingCompletion' THEN 'climbsHeld' ELSE 'containersReleased' END)))
    ELSE false END AS collective,
 CASE WHEN h.operation='EDIT' AND (h.actor='service:rockingest' OR
   (h.actor='service:rockexplorer:outline-reconciler' AND h.decision_id='outline-reconciler:v1'
    AND EXISTS (SELECT 1 FROM climbing.mutations m WHERE m.actor=h.actor AND m.mutation_id=h.mutation_id
      AND m.request->>'operation'='RECONCILE_OUTLINES' AND m.request->'records' ? h.record_id
      AND m.response->>'mutationId'=h.mutation_id::text))) THEN
   (s #- '{record,revision}')=(lag(s) OVER (PARTITION BY h.record_id ORDER BY h.revision) #- '{record,revision}')
   ELSE false END AS unchanged,
 s#>>'{record,kind}' AS kind,s#>>'{record,parentId}' AS parent,s#>>'{record,name}' AS name,
 s#>>'{record,stage}' AS stage,s#>>'{pendingCompletion,requestId}' AS completion,
 (s->>'createdByHuman')::boolean AS human,
 (s ?| ARRAY['reviewHold','pendingCorrections','pendingUpdate','beforeArchiveStage']
   OR s->'corrections' ? 'stage' OR s#>>'{record,review}' IS NOT NULL) AS hold,
 jsonb_array_length(s->'contributions') AS count,s#>>'{contributions,0,key}' AS key,
 (s#>>'{contributions,0,withdrawn}')::boolean AS withdrawn
FROM unnest($1::text[]) AS ids(id) CROSS JOIN LATERAL
 (SELECT record_id,revision,actor,operation,decision_id,mutation_id,state AS s
  FROM climbing.changes WHERE record_id=ids.id ORDER BY revision DESC LIMIT 128) h
JOIN climbing.records head ON head.id=h.record_id
WINDOW w AS (PARTITION BY h.record_id ORDER BY h.revision)
ORDER BY h.record_id,h.revision`

// A status flag on today's row cannot establish who archived it. Require
// consecutive source revisions and account for every later change. The public
// visibility migration did not cause the retirement.
export function checkWithdrawal(state,history,receipt){
  const r=state.record
  const i=history.findLastIndex(h=>h.stage!=='ARCHIVED')
  const before=history[i],after=history[i+1]
  assert(before&&after&&history.at(-1).revision===r.revision,'Missing archive transition')
  if(state.pendingCompletion)assert(state.pendingCompletion.requestId===retirement,'Separate completion hold')
  const bulk=after.actor==='service:rockexplorer:retire-unverified-imports'&&
    after.operation==='SOURCE_WITHDRAWAL'&&after.mutation===retirement&&after.collective===true
  assert(bulk||after.actor===actor&&after.operation==='CONTRIBUTE','Not a machine source withdrawal')
  assert(before.hold===false&&before.human===false&&!before.completion&&before.count===1&&before.withdrawn===false&&
    (before.key?.startsWith('climbing_ingest:')||receipt&&r.kind==='SECTOR'&&before.key?.startsWith('source_topology:'))&&
    before.key===state.contributions[0].key,'Unproven legacy identity')
  if(receipt){
    const proof=after.retirement_proof
    assert(bulk&&after.exact_withdrawal&&proof?.receipt===receipt&&hex(proof.request.planSha256)&&
      digestValue(proof.request)===receipt&&history.at(-1).current_head&&
      history.slice(i).every(h=>h.clear_path===true&&h.record_id===r.id),
      'Unverified collective withdrawal or protected archive path')
    assert.deepEqual(proof.request,{operation:'RETIRE_UNVERIFIED_IMPORTS',planSha256:proof.request.planSha256})
    for(const h of history.slice(i+2))assert(h.provider_only&&h.operation==='MEDIA'&&
      ['service:media:ROCKDEV','service:media:CATALOG'].includes(h.actor),'Changed archived dependency')
  }
  for(const [offset,h] of history.slice(i+1).entries()){
    assert(h.revision===before.revision+offset+1&&h.count===1&&h.withdrawn&&h.key===before.key&&
      h.kind===r.kind&&h.parent===r.parentId&&h.name===r.name&&h.human===false&&h.hold===false&&
      (h.completion??null)===(state.pendingCompletion?.requestId??null),'Archive history changed')
    if(offset)assert(h.branch_refresh===true&&bulk||h.unchanged===true&&h.operation==='EDIT'&&
      [actor,'service:rockexplorer:outline-reconciler'].includes(h.actor)||
      h.actor==='service:rockexplorer:public-records'&&h.operation==='EDIT'||
      h.actor?.startsWith('service:media:')&&h.operation==='MEDIA','Intervening archive decision')
  }
  assert(before.kind===r.kind&&before.parent===r.parentId&&before.name===r.name,'Identity changed at withdrawal')
  if(state.pendingCompletion)assert(bulk&&after.completion===retirement,
    'Separate completion hold')
}

function referenced(graph,ref){
  const {id,revision}=ref
  assert.deepEqual(ref,{id,revision})
  const r=graph.get(id)?.record
  assert(uuid(id)&&Number.isSafeInteger(revision)&&revision>0&&r?.id===id&&r.revision===revision,
    'Missing or stale hierarchy dependency '+id)
  return r
}

function ancestry(graph,id,context,restoring=false){
  const {revision,area,region}=context
  const sector=referenced(graph,{id,revision}),a=referenced(graph,area),b=referenced(graph,region)
  for(const r of restoring?[a,b]:[sector,a,b])available(graph.get(r.id))
  assert(sector.kind==='SECTOR'&&sector.parentId===a.id&&a.kind==='AREA'&&a.parentId===b.id&&
    b.kind==='REGION'&&!b.parentId,'Disconnected sector ancestry')
  return {sectorId:id,areaId:a.id,regionId:b.id}
}

// Restore by contributing the newly reviewed listing. Never unwithdraw the
// old import, replay old source fields or write an editor correction.
function restore(state,p,value,assessment,placement,core){
  const r=state.record,{stage,listing}=value
  assert(r.stage==='ARCHIVED'&&!state.beforeArchiveStage&&state.contributions.length===1&&
    state.contributions[0].withdrawn&&state.contributions[0].key.startsWith('climbing_ingest:'),
    'Expected one withdrawn legacy identity')
  assert(['DEVELOPMENT_STARTED','DEVELOPMENT_ADVANCED'].includes(stage)&&r.name===value.name,
    'Specify the source stage and exact retained identity')
  assert(!state.corrections.stage&&!state.corrections.sources&&!state.corrections.grade&&
    !Object.hasOwn(state.corrections,'printedLabel')&&!state.corrections.name&&!state.derivations?.stage,
    'Protected lifecycle or listing fields')
  const fields={kind:r.kind,name:r.name,parentId:value.to.id,visibility:'PUBLIC',stage,generated:false,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sectorId:null,sectorIds:[],parkingId:null,segmentIds:[],line:null,media:[],characteristics:[],establishment:[],
    description:'',grade:null,sources:[{kind:'file',guide:p.guide,title:p.guide,sourceId:p.sourceId,subjectId:r.id,url:null}]}
  if(value.webOrigin){
    const {capture,subjectId}=value.webOrigin
    const sources=state.contributions[0].fields.sources
    assert.deepEqual(value.webOrigin,{capture,subjectId})
    assert(r.kind==='CLIFF'&&uuid(subjectId)&&new URL(capture).protocol==='https:'&&sources.length===1&&
      sources[0].kind==='web'&&sources[0].url===capture&&sources[0].subjectId===subjectId&&
      sources[0].sourceId===p.sourceId&&sources[0].guide===p.guide,'Unproven original web formation')
    fields.sources=structuredClone(sources)
  }
  if(physical(r)){
    assert(!state.pendingCompletion&&listing===undefined&&value.to.id===r.parentId,'Restore a formation in place')
  }else{
    assert(['PROBLEM','ROUTE'].includes(r.kind)&&listing,'Expected a fresh route or problem listing')
    const {printedLabel,grade,locationHint,processing}=listing
    assert.deepEqual(listing,{printedLabel,grade,locationHint,processing})
    assert(typeof locationHint==='string'&&locationHint.trim()&&printedLabel?.trim(),'Missing source location or label')
    assert.deepEqual(processing.map(x=>[x.element,x.status]),
      ['location','photograph','line','access','container_maps'].map(k=>[k,'PENDING']))
    for(const x of processing)assert(!x.source&&!x.sourceAssessment,'Reserved owner assessment')
    assert(!state.pendingCompletion||state.pendingCompletion.requestId===retirement,'Separate completion hold')
    Object.assign(fields,{printedLabel,grade,climb:{schemaVersion:1,...placement,routeId:null,omissions:[],
      drawings:[],locationHint:{description:locationHint,evidenceIds:[assessment]},processing}})
    assert(!r.climb?.drawings?.length&&!r.climb?.processing?.some(x=>x.source||x.sourceAssessment),
      'Retained source geometry or assessment requires separate review')
  }
  const claim={fields,key:'guide_index:'+r.id,revision:1,claimIds:[assessment,p.original],withdrawn:false}
  assert.deepEqual(core.ContributionSchema.parse(claim),claim,'Invalid restore contribution')
  // Only an authenticated replacement delivery for the exact automatic
  // retirement may satisfy its producer completion marker.
  const next=core.applyDeliveredClaim(state,r.id,claim,undefined,undefined,!physical(r))
  assert.deepEqual(next.contributions,[...state.contributions,claim])
  assert(next.record.stage===stage&&next.record.name===r.name&&next.record.parentId===fields.parentId&&
    next.record.kind===r.kind&&!next.record.obsolete&&next.record.visibility==='PUBLIC','Unexpected restoration')
  assert.deepEqual(next.record.sources,fields.sources)
  if(listing){
    assert.deepEqual(next.record.climb,fields.climb)
    assert.equal(next.record.printedLabel,fields.printedLabel)
  }
  // The delivery resolver can resolve twice when replacing its automatic
  // completion marker. Persist one owner revision, as projectClimb does.
  return {...next,record:{...next.record,revision:r.revision+1}}
}

export function omitRefresh(changes,p){
  for(const [i,e] of p.edits.entries())if(e.value.mode==='refresh')changes.delete(p.plan.actions[i].recordId)
}

// Private evidence shared with formation_index.py. Match a dependent climb
// to the actual parent edit in the same committed transaction. No caller
// supplies the history, the parent transition or the old decision.
export const formationHistorySQL=`SELECT r.id,r.revision::integer,c.mutation_id mutation,c.decision_id decision,
 c.state#>'{contributions,0}' claim,
 json_build_object('sector',json_build_object('id',s.id,'revision',s.revision),
 'area',json_build_object('id',a.id,'revision',a.revision),
 'region',json_build_object('id',b.id,'revision',b.revision)) ancestry,
 (SELECT coalesce(json_agg(json_build_object(
   'revision',h.revision,'actor',h.actor,'operation',h.operation,'state',h.state,
   'decision',h.decision_id,'mutation',h.mutation_id,
   'machineStage',m.request->>'operation'='GUIDE_STAGE'
      AND m.request->>'mutation'=h.mutation_id::text AND m.request->>'planHash' ~ '^[0-9a-f]{64}$'
      AND h.decision_id='guide-stage:'||(m.request->>'planHash'),
   'reparent',h.actor='service:rockingest' AND h.revision>1 AND EXISTS (
     SELECT FROM climbing.changes parent
     JOIN climbing.changes old ON old.record_id=parent.record_id AND old.revision=parent.revision-1
     WHERE parent.actor=h.actor AND parent.mutation_id=h.mutation_id AND parent.decision_id=h.decision_id
       AND parent.operation='EDIT' AND parent.record_id IN (s.id,prev.state#>>'{record,climb,areaId}')
       AND parent.state#>>'{record,parentId}'<>old.state#>>'{record,parentId}'
       AND ((parent.record_id=s.id AND parent.state#>>'{record,kind}'='SECTOR'
         AND old.state#>>'{record,parentId}'=prev.state#>>'{record,climb,areaId}'
         AND parent.state#>>'{record,parentId}'=h.state#>>'{record,climb,areaId}')
        OR (parent.record_id=prev.state#>>'{record,climb,areaId}' AND parent.state#>>'{record,kind}'='AREA'
         AND parent.record_id=h.state#>>'{record,climb,areaId}'
         AND old.state#>>'{record,parentId}'=prev.state#>>'{record,climb,regionId}'
         AND parent.state#>>'{record,parentId}'=h.state#>>'{record,climb,regionId}'))
       AND EXISTS (SELECT FROM jsonb_array_elements(m.request#>'{p,plan,actions}') WITH ORDINALITY t(act,n)
         WHERE act->>'recordId'=parent.record_id AND act->>'decision'='correct'
           AND act->'revision'=to_jsonb(old.revision)
           AND m.request->'p'->'edits'->(n::int-1) @> jsonb_build_object('field','placeTree','finding',act->>'finding',
             'value',jsonb_build_object('mode','move','kind',parent.state#>>'{record,kind}',
               'to',jsonb_build_object('id',parent.state#>>'{record,parentId}'))))
   )) ORDER BY h.revision),'[]')
  FROM climbing.changes h
  LEFT JOIN climbing.changes prev ON prev.record_id=h.record_id AND prev.revision=h.revision-1
  LEFT JOIN climbing.mutations m ON m.actor=h.actor AND m.mutation_id=h.mutation_id AND h.revision>1
  WHERE h.record_id=r.id AND h.revision BETWEEN 1 AND r.revision AND (h.revision<>r.revision OR h.state=r.state)
 ) changes
 FROM climbing.records r JOIN climbing.changes c ON c.record_id=r.id AND c.revision=1
 JOIN climbing.records s ON s.id=r.state#>>'{record,parentId}'
 JOIN climbing.records a ON a.id=s.state#>>'{record,parentId}'
 JOIN climbing.records b ON b.id=a.state#>>'{record,parentId}'
 WHERE r.id=ANY($1::text[]) AND r.revision BETWEEN 1 AND 128
 AND c.actor='service:rockingest' AND c.operation='CREATE'
 AND s.state#>>'{record,kind}'='SECTOR' AND a.state#>>'{record,kind}'='AREA'
 AND b.state#>>'{record,kind}'='REGION' AND b.state#>>'{record,parentId}' IS NULL
 AND NOT EXISTS (SELECT FROM (VALUES (r.state),(s.state),(a.state),(b.state)) refs(v)
   WHERE v#>>'{record,visibility}' IS DISTINCT FROM 'PUBLIC' OR v#>>'{record,stage}'='ARCHIVED'
    OR v#>'{record,obsolete}' IS NOT NULL OR coalesce(v#>>'{record,review}','ACCEPTED')<>'ACCEPTED'
    OR v ?| ARRAY['reviewHold','pendingCorrections','pendingUpdate','pendingCompletion'])
 AND r.state#>>'{record,climb,sectorId}'=s.id AND r.state#>>'{record,climb,areaId}'=a.id
 AND r.state#>>'{record,climb,regionId}'=b.id AND r.state#>>'{record,climb,ownership}'='SECTOR'
 AND r.state#>>'{record,climb,rockId}' IS NULL AND r.state#>>'{record,climb,routeId}' IS NULL
 AND c.state#>>'{record,kind}'=c.state#>>'{contributions,0,fields,kind}'
 AND c.state#>>'{record,parentId}'=s.id AND c.state#>>'{contributions,0,fields,parentId}'=s.id
 AND c.state#>'{record,climb}'=c.state#>'{contributions,0,fields,climb}'
 AND c.state#>'{record,sources}'=c.state#>'{contributions,0,fields,sources}'
 AND jsonb_array_length(c.state->'contributions')=1`

export const formationPacketsSQL=`SELECT mutation_id id,request_sha256 digest,request->'grant' AS "grant",request->'p' packet
 FROM climbing.mutations WHERE actor='service:rockingest' AND mutation_id=ANY($1::uuid[])
 AND response->'complete'='true'::jsonb AND response->>'payloadSha256'=request_sha256
 AND response->>'id'=mutation_id::text AND response->'actions'=request#>'{p,plan,actions}'
 AND request#>>'{grant,actor}' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
 AND request#>>'{grant,id}' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
 AND request#>>'{p,importer}' ~ '^[0-9a-f]{64}$'
 AND response->>'idempotencyKey'=mutation_id::text AND response->'review'=request#>'{p,review}'
 AND response->'sectorId'=request#>'{p,plan,sectorId}' AND request->>'after' ~ '^[0-9a-f]{64}$'`

async function loadFormationHistory(query,graph,p,histories){
  const plate=p.plan.subject==='climbPlate'
  const targets=plate?p.plan.actions.map(a=>a.recordId):p.plan.subject==='physicalParent'?p.edits.flatMap(e=>e.value.members.map(m=>m.id)):
    p.plan.actions.filter((a,i)=>p.edits[i].value.mode==='move').map(a=>a.recordId)
  assert(targets.length<=128,'Too many formation dependencies')
  const ids=targets.filter(id=>plate||graph.get(id)?.corrections.climb)
  if(!ids.length)return
  const rows=(await query(formationHistorySQL,[ids])).rows
  const keys=[...new Set(rows.flatMap(r=>r.changes.filter(e=>e.revision>1&&e.actor===actor).map(e=>e.mutation)))]
  assert(keys.length<=128,'Too many formation amendments')
  const packets={}
  for(let i=0;i<keys.length;i+=8)
    for(const item of (await query(formationPacketsSQL,[keys.slice(i,i+8)])).rows)packets[item.id]=item
  histories.set('formation',{rows,packets})
}

// The signer pins CREATE to the original PDF. Independently replay the
// private owner history at the write lock before using a copied ancestry.
function directAncestry(graph,state,p,core,histories){
  const {record:r}=state
  const {rows,packets}=histories.get('formation')??{}
  const row=rows?.find(x=>x.id===r.id)
  assert(row?.revision===r.revision&&row.changes.length===r.revision,'Incomplete formation history '+r.id)
  const plate=p.plan.subject==='climbPlate'
  const {revision,area,region}=plate?p.edits[0].value.context:p.plan.context
  assert.deepEqual(row.ancestry,{sector:{id:p.plan.sectorId,revision},area,region},'Stale formation ancestry '+r.id)
  let current=row.changes[0].state
  const claim=row.claim
  assert.deepEqual(current,{record:current.record,createdByHuman:false,corrections:{},contributions:[claim]})
  assert(current.record.revision===1&&current.record.id===r.id&&!current.record.review&&
    claim.revision===1&&claim.withdrawn===false&&!claim.unverified&&!claim.markedReview&&
    claim.key==='guide_index:'+r.id&&claim.claimIds.length===1,'Protected origin '+r.id)
  available(current)
  for(const [i,e] of row.changes.slice(1).entries()){
    const revision=i+2,prev=current.record
    assert(e.operation==='EDIT'&&e.revision===revision,'Broken formation history '+r.id)
    if(e.actor==='service:rockexplorer:guide-stage'){
      const stage=e.state.record.stage
      assert(e.machineStage&&stage!=='ARCHIVED','Unverified stage change')
      current={...current,record:{...prev,revision,stage},corrections:{...current.corrections,stage}}
    }else{
      const item=packets[e.mutation]
      assert(e.actor===actor&&item&&item.id===e.mutation,'Missing service amendment '+r.id)
      const {packet:q,grant:g,digest}=item
      assert(q.contract==='rockingest.guide-revision.v1'&&q.operation==='AMEND'&&
        q.request===e.mutation&&q.sourceId===p.sourceId&&q.guide===p.guide&&q.original===p.original&&
        q.plan.sectorId===p.plan.sectorId&&q.review===digestValue(q.plan)&&digest===digestValue(q)&&
        g.id===e.decision&&g.contract==='platform.guide-revision.v1'&&g.kind==='SERVICE'&&
        g.operation===q.operation&&g.destination==='rockdb'&&g.manifest===digest&&g.importer===q.importer&&
        g.request===q.request&&g.scope===q.scope&&g.original===q.original&&g.sector===q.plan.sectorId&&
        g.actions===q.plan.actions.length&&g.actions===q.edits.length,'Unbound formation amendment '+r.id)
      if(q.plan.subject==='climbPlate'){
        current=appendPlate(current,q,claim.claimIds[0],core)
      }else if(q.plan.subject==='placeTree'){
        const {areaId,regionId}=e.state.record.climb
        assert(e.reparent&&hex(q.plan.context.seal)&&!q.plan.actions.some(a=>a.recordId===r.id)&&
          (prev.climb.areaId!==areaId||prev.climb.regionId!==regionId),'Unproven parent edit '+r.id)
        const climb={...prev.climb,areaId,regionId}
        current={...current,record:{...prev,climb,revision},corrections:{...current.corrections,climb}}
      }else{
        const at=q.plan.actions.findIndex(a=>a.recordId===r.id)
        const edit=q.edits[at],old=current.contributions[0].fields.information?.gradeReadings??[]
        assert(edit?.field===(r.kind==='PROBLEM'?'boulderGrades':'ropedFacts')&&
          edit.value.gradeReadings?.length&&Object.keys(edit.value).length===1&&
          !current.contributions[0].claimIds.includes(edit.assessment)&&
          !edit.value.gradeReadings.some(x=>old.some(y=>y.id===x.id)),'Expected additive readings only')
        current=climbFacts(new Map([[r.id,current],[r.parentId,graph.get(r.parentId)]]),
          q,q.plan.actions[at],edit,core,new Map())
      }
    }
    assert(isDeepStrictEqual(current,e.state),'Unexpected formation change '+r.id+' r'+revision)
  }
  assert(isDeepStrictEqual(current,state),'Stale formation proof '+r.id)
  if(!plate||Object.hasOwn(state.corrections,'climb'))assert.deepEqual(state.corrections.climb,r.climb,'Unbound ancestry correction')
  assert.deepEqual({...claim.fields.climb,areaId:r.climb.areaId,regionId:r.climb.regionId},r.climb,
    'Physical ownership changed')
  return claim.claimIds[0]
}

// A plate belongs only to the assessed listing. The dedicated identity
// keeps it out of formation albums, tracing intake and tone derivatives.
// Replay the same narrow transition when checking later ancestry changes.
function appendPlate(state,p,evidence,core){
  assert(p.operation==='AMEND'&&p.plan.actions.length===1&&p.edits.length===1,'One listing per plate decision')
  const [a]=p.plan.actions,[e]=p.edits,{assessment,value}=e
  assert.deepEqual(e,{field:'climbPlate',assessment,value,finding:a.finding})
  assert(a.decision==='enrich'&&hex(assessment)&&a.finding===digestValue([assessment,value]),'Unbound plate assessment')
  const {context,subjectId,listing,panels}=value
  assert.deepEqual(value,{context,subjectId,listing,panels})
  const {area,region,revision}=context
  assert.deepEqual(context,{area,region,revision})
  const r=available(state),c=r.climb
  assert(a.recordId===r.id&&a.revision===r.revision&&!r.generated&&['ROUTE','PROBLEM'].includes(r.kind)&&
    c?.ownership==='SECTOR'&&!c.rockId&&!c.routeId&&c.sectorId===p.plan.sectorId&&r.parentId===c.sectorId&&
    c.areaId===area.id&&c.regionId===region.id,'Stale or misplaced direct listing')
  const [source]=r.sources
  assert(hex(evidence)&&hex(listing.manifest)&&typeof listing.page==='string'&&listing.page.startsWith(p.original.slice(0,16)+'-')&&
    uuid(subjectId)&&r.sources.length===1&&source.kind==='file'&&!source.url&&source.guide===p.guide&&
    source.sourceId===p.sourceId&&source.subjectId===subjectId,'Expected exact file, subject and signed listing')
  assert.deepEqual(listing,{beforeEvidence:evidence,manifest:listing.manifest,page:listing.page})
  assert(!state.createdByHuman&&!state.confirmations?.length&&!state.routeHistory&&!state.suppressedMediaIds&&
    !state.providerMedia&&!state.priorEditions&&!r.verification&&!r.sourceResolution?.unresolved.length&&
    !c.drawings.length&&!r.presentation,'Protected or unresolved listing')
  assert.deepEqual(state.corrections.media??[],r.media,'Existing media is not a reviewed plate')
  assert(Array.isArray(panels)&&panels.length>=1&&panels.length<=32,'Use 1–32 ordered marked originals')
  const seen=new Set(r.media.map(m=>m.assetId))
  const media=[...r.media]
  for(const panel of panels){
    const {hash,page,crop,receipt,assetId,byteSize,caption}=panel
    assert.deepEqual(panel,{hash,page,crop,receipt,assetId,byteSize,caption})
    assert(hex(hash)&&hex(crop)&&hex(receipt)&&Number.isSafeInteger(byteSize)&&byteSize>0&&
      Number.isSafeInteger(page)&&page>0&&typeof caption==='string'&&caption&&caption===caption.trim()&&
      !seen.has(assetId),'Invalid or duplicate marked plate')
    assert.equal(assetId,[hash.slice(0,8),hash.slice(8,12),'5'+hash.slice(13,16),
      'a'+hash.slice(17,20),hash.slice(20,32)].join('-'),'Plate identity differs from staged digest')
    seen.add(assetId)
    media.push({id:'climb-plate:'+hash,assetId,kind:'PHOTO',provider:'CATALOG',status:'READY',
      revision:1,problemIds:[r.id],sha256:hash,byteSize,mimeType:'image/jpeg',
      attribution:caption+' · '+p.guide+' · PDF p. '+page})
  }
  const next={...state,corrections:{...state.corrections,media}}
  next.record=core.resolveRecordState(next)
  assert.deepEqual(next.record,{...r,revision:r.revision+1,media},'Climb plate changed unrelated fields')
  assert.deepEqual(core.RecordStateSchema.parse(next),next)
  return next
}

function climbPlate(graph,p,core,histories){
  const [a]=p.plan.actions,state=graph.get(a.recordId)
  const sector=available(graph.get(p.plan.sectorId))
  assert(sector.kind==='SECTOR'&&sector.revision===p.edits[0].value.context.revision,'Stale plate sector')
  const evidence=directAncestry(graph,state,p,core,histories)
  return new Map([[a.recordId,appendPlate(state,p,evidence,core)]])
}

// A physical parent is a sector amendment. Witnesses are read dependencies,
// never implicit moves or new child records. Use hierarchy for the later move.
function physicalParents(graph,p,core,histories){
  const {sectorId,context,actions}=p.plan
  const {revision,area,region}=context
  assert.deepEqual(context,{revision,area,region})
  assert(p.operation==='AMEND'&&p.plan.subject==='physicalParent')
  const origin=ancestry(graph,sectorId,context)
  const normalize=s=>s.normalize('NFKC').trim().toLowerCase()
  const names=new Set(),used=new Set(),changed=new Map()
  for(const s of graph.values()){
    const r=s.record
    if(!physical(r)||r.parentId!==sectorId)continue
    // Include archived identities and source names obscured by a correction.
    names.add(normalize(r.name))
    for(const c of [...s.contributions,...s.priorEditions??[]]){
      if(c.fields.parentId===sectorId&&c.fields.name)names.add(normalize(c.fields.name))
      if(c.key==='guide_index:'+r.id)for(const key of c.claimIds)
        if(key.startsWith('formation-child:'))used.add(key.slice('formation-child:'.length))
    }
  }
  let count=0
  for(const [i,a] of actions.entries()){
    const id=a.recordId,e=p.edits[i],{value,assessment}=e
    assert(a.decision==='enrich'&&a.revision===0&&!graph.has(id)&&!changed.has(id),'Expected a fresh formation identity')
    assert.deepEqual(e,{field:'physicalParent',assessment,value,finding:a.finding})
    assert(hex(assessment)&&assessment!==p.original&&a.finding===digestValue([assessment,value]),'Unbound formation assessment')
    const {name,kind,stage,members,webOrigin}=value
    if(webOrigin){
      assert.deepEqual(webOrigin,{capture:webOrigin.capture})
      assert(kind==='CLIFF'&&new URL(webOrigin.capture).protocol==='https:','Expected an exact web cliff capture')
    }
    assert.deepEqual(value,{name,kind,stage,members,...(webOrigin?{webOrigin}:{})})
    assert(['CLIFF','BOULDER'].includes(kind)&&['DEVELOPMENT_STARTED','DEVELOPMENT_ADVANCED'].includes(stage),
      'Use a typed physical formation and supported stage')
    assert(typeof name==='string'&&name===name.trim()&&normalize(name)&&!/[\p{Cc}\p{Zl}\p{Zp}]/u.test(name),'Invalid formation name')
    assert(!names.has(normalize(name)),'Formation name already present in sector history')
    names.add(normalize(name))
    assert(Array.isArray(members)&&members.length&&(count+=members.length)<=128,'Use 1–128 existing witnesses per packet')
    const slots=new Set(),claimIds=[assessment,p.original]
    for(const m of members){
      const {id:child,revision,kind:type,name:current,label,page,beforeEvidence,evidence}=m
      assert.deepEqual(m,{id:child,revision,kind:type,name:current,label,page,beforeEvidence,evidence,...(webOrigin?{subjectId:m.subjectId}:{})})
      const r=referenced(graph,{id:child,revision}),state=graph.get(child)
      assert(!used.has(child),'Repeated or previously witnessed child '+child)
      used.add(child)
      available(state)
      assert(!state.createdByHuman&&!state.confirmations?.length&&!state.priorEditions?.length&&
        !state.producerMarks?.length&&!state.beforeArchiveStage&&!state.routeHistory&&!r.review&&
        !['parentId','sources'].some(k=>Object.hasOwn(state.corrections,k)),'Protected child '+child)
      const c=r.climb
      assert(type===r.kind&&(type==='PROBLEM'||type==='ROUTE'&&kind==='CLIFF')&&r.name===current&&
        r.parentId===sectorId&&c?.ownership==='SECTOR'&&!c.rockId&&!c.routeId&&c.sectorId===sectorId&&
        c.areaId===origin.areaId&&c.regionId===origin.regionId,'Wrong witness type, identity or ancestry '+child)
      const inherited=Object.hasOwn(state.corrections,'climb')
      if(inherited)assert.equal(directAncestry(graph,state,p,core,histories),beforeEvidence,
        'Expected original listing evidence '+child)
      const active=state.contributions.filter(x=>!x.withdrawn),claim=active[0]
      assert(active.length===1&&claim.key==='guide_index:'+child&&!claim.unverified&&!claim.markedReview&&
        claim.fields.kind===type&&claim.fields.parentId===sectorId&&(inherited||digestValue(claim.fields.climb)===digestValue(c))&&
        claim.fields.sources.length===1&&r.sources.length===1,'Expected one current guide index witness '+child)
      const source=claim.fields.sources[0]
      assert((webOrigin?type==='ROUTE'&&source.kind==='web'&&source.url===webOrigin.capture&&
        uuid(m.subjectId)&&source.subjectId===m.subjectId:source.kind==='file'&&!source.url)&&source.sourceId===p.sourceId&&source.guide===p.guide&&
        digestValue(claim.fields.sources)===digestValue(r.sources)&&hex(beforeEvidence)&&beforeEvidence!==p.original&&
        claim.claimIds.includes(beforeEvidence),'Child source or evidence changed '+child)
      assert(hex(evidence)&&evidence!==p.original&&!claim.claimIds.includes(evidence)&&
        typeof page==='string'&&page.startsWith(p.original.slice(0,16)+'-')&&page.slice(17).trim()&&page.length<=512,
        'Bind a fresh witness assessment to an original page')
      if(webOrigin&&label===null){
        assert(current.trim()&&r.printedLabel==null&&claim.fields.printedLabel==null&&
          !Object.hasOwn(state.corrections,'printedLabel'),'Expected an unmarked named route')
        claimIds.push('formation-child:'+child,beforeEvidence,evidence)
        continue
      }
      assert(typeof label==='string'&&label===label.trim()&&label.length&&label.length<=24&&
        !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(label)&&(!r.printedLabel||r.printedLabel===label)&&
        (!claim.fields.printedLabel||claim.fields.printedLabel===label)&&
        (!Object.hasOwn(state.corrections,'printedLabel')||r.printedLabel===label),'Protected or invalid printed label')
      const slot=normalize(label).replace(/[’′]/gu,"'")
      assert(!slots.has(slot),'Repeated printed label on formation')
      slots.add(slot)
      claimIds.push('formation-child:'+child,beforeEvidence,evidence)
    }
    const fields={kind,name,stage,parentId:sectorId,description:'',visibility:'PUBLIC',generated:false,
      spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
      sectorId:null,sectorIds:[],parkingId:null,segmentIds:[],line:null,media:[],characteristics:[],establishment:[],
      sources:[{kind:webOrigin?'web':'file',guide:p.guide,title:p.guide,sourceId:p.sourceId,subjectId:id,url:webOrigin?.capture??null}],grade:null}
    const next=core.newSourceRecord(id,{key:'guide_index:'+id,revision:1,withdrawn:false,fields,claimIds})
    assert(next.record.name===name&&next.record.revision===1&&next.record.parentId===sectorId)
    changed.set(id,next)
  }
  return changed
}

export function hierarchy(graph,p,core,histories){
  const {sectorId,context,actions}=p.plan
  assert(p.operation==='AMEND'&&p.plan.subject==='hierarchy'&&context,'Use a dedicated hierarchy packet')
  const {revision,area,region,destination,withdrawal}=context
  assert.deepEqual(context,{revision,area,region,...(destination?{destination}:{}),...(withdrawal?{withdrawal}:{})})
  const restoring=actions.some((a,i)=>a.recordId===sectorId&&p.edits[i].value.mode==='restore')
  if(restoring)assert(!destination,'Restore a sector in place')
  if(withdrawal)assert(hex(withdrawal)&&destination&&destination.sectorId!==sectorId&&!restoring&&
    actions.length===1&&p.edits[0].value.mode==='restore','Expected a single restore to a separate live sector')
  const origin=ancestry(graph,sectorId,context,restoring||!!withdrawal)
  const target=destination?ancestry(graph,destination.sectorId,destination):origin
  const changed=new Map(),restored=new Set(),labelsOnly=new Set()
  const entries=actions.map((a,i)=>{
    const state=graph.get(a.recordId),r=state?.record
    assert(r?.id===a.recordId&&r.revision===a.revision&&r.visibility==='PUBLIC'&&!r.obsolete,
      'Missing, stale or unavailable hierarchy target '+a.recordId)
    const inherited=Object.hasOwn(state.corrections,'climb')
    if(inherited){
      assert(!destination&&!restoring&&p.edits[i].value.mode==='move'&&r.parentId===sectorId&&
        r.climb?.ownership==='SECTOR'&&!r.climb.rockId&&!r.climb.routeId,'Protected physical placement')
      directAncestry(graph,state,p,core,histories)
    }
    assert(!state.createdByHuman&&!state.confirmations?.length&&!state.reviewHold&&!state.pendingUpdate&&
      !state.pendingCorrections&&!r.review&&!Object.hasOwn(state.corrections,'parentId')&&
      !state.priorEditions?.length&&!state.producerMarks?.length,'Protected hierarchy or pending record '+r.id)
    const item=p.edits[i],{value,assessment}=item
    assert.deepEqual(item,{field:'hierarchy',value,assessment,finding:a.finding})
    assert(a.decision==='correct'&&hex(assessment)&&a.finding===sha(JSON.stringify(sorted([assessment,value]))),
      'Unbound hierarchy assessment')
    const {mode,from,to,name,stage,listing,label}=value
    if(restoring)assert(mode==='restore'||mode==='refresh','Restore or refresh only in a retired sector')
    if(r.kind==='SECTOR'){
      assert(restoring&&r.id===sectorId&&r.stage==='ARCHIVED'&&mode==='restore'&&value.name===r.name,
        'Expected the named retired origin sector')
      assert.deepEqual(value,{mode,from:area,to:area,name,stage,retirement:value.retirement})
      restored.add(r.id)
      return {state,r,value,assessment}
    }
    if(mode==='refresh'){
      assert.deepEqual(value,{mode,target:value.target})
      const dependency=referenced(graph,value.target)
      assert([sectorId,target.sectorId].includes(r.climb?.sectorId??r.parentId)&&
        ((restoring&&r.stage==='ARCHIVED'&&r.climb?.sectorId===dependency.id&&dependency.id===sectorId)||
          r.climb?.rockId===dependency.id||r.climb?.routeId===dependency.id||
          r.media.some(m=>m.problemIds?.includes(dependency.id))),'Unrelated projection dependency')
      return {state,r,value,dependency}
    }
    if(value.webOrigin)assert(mode==='restore'&&r.kind==='CLIFF'&&!destination&&!restoring&&
      histories.get(r.id)?.findLast(e=>e.stage!=='ARCHIVED')?.stage===stage,
      'Restore the proven original cliff in place at its retained stage')
    assert.deepEqual(value,{mode,from,to,...(value.webOrigin?{webOrigin:value.webOrigin}:{}),...(mode==='restore'?{name,stage,...(listing?{listing}:{})}:label!==undefined?{label}:{})})
    const old=referenced(graph,from),parent=referenced(graph,to)
    assert(old.id===r.parentId,'Source parent changed')
    if(withdrawal){
      assert(['PROBLEM','ROUTE'].includes(r.kind)&&physical(old)&&old.parentId===sectorId&&
        r.climb?.ownership==='ROCK'&&r.climb.rockId===old.id&&!r.climb.routeId&&
        r.climb.sectorId===sectorId&&r.climb.areaId===origin.areaId&&r.climb.regionId===origin.regionId,
        'Expected a connected legacy rock and withdrawn climb')
      assert.deepEqual(state.pendingCompletion,{requestId:retirement},'Expected the producer completion marker')
      assert(!r.printedLabel||listing?.printedLabel===r.printedLabel,'Retain the archived printed label')
      for(const id of [sectorId,old.id]){
        const container=graph.get(id)
        assert(container.record.stage==='ARCHIVED'&&!container.pendingCompletion&&
          container.contributions.length===1&&container.contributions[0].withdrawn,
          'Expected two archived producer containers')
        checkWithdrawal(container,histories.get(id)??[],withdrawal)
      }
      assert(parent.sources.some(s=>s.guide===p.guide&&s.sourceId===p.sourceId),
        'Destination must cite the reviewed source')
    }
    if(mode==='restore'){
      checkWithdrawal(state,histories.get(r.id)??[],withdrawal)
      restored.add(r.id)
    }else{
      assert(!physical(r)&&r.stage!=='ARCHIVED'&&!state.pendingCompletion,'Expected an active climb')
      if(mode==='label'){
        assert(label&&!destination&&old.id===parent.id&&physical(old)&&r.climb?.ownership==='ROCK'&&
          r.climb.rockId===parent.id,'Label requires the current physical parent')
        labelsOnly.add(r.id)
      }else assert(mode==='move'&&old.id!==parent.id,'Expected a changed physical parent')
    }
    return {state,r,value,assessment,old,parent,inherited}
  })
  for(const {state,r,value,assessment,old,parent,dependency,inherited} of entries){
    if(value.mode==='refresh'){
      assert(restored.has(dependency.id),'Refresh requires a restored dependency')
      changed.set(r.id,{...state,record:{...r,revision:r.revision+1}})
      continue
    }
    if(r.kind==='SECTOR'){
      changed.set(r.id,restoreSector(state,p,value,assessment,histories.get(r.id)??[],core))
      continue
    }
    if(physical(r)){
      assert(old.id===target.sectorId&&parent.id===old.id,'Formation outside target sector')
    }else{
      assert(['PROBLEM','ROUTE','PITCH'].includes(r.kind)&&
        (old.id===sectorId||physical(old)&&old.parentId===sectorId)&&
        (!r.climb||r.climb.sectorId===sectorId),'Climb outside source sector')
      if(value.mode==='move')available(graph.get(old.id))
      assert(parent.parentId===target.sectorId&&(parent.kind==='CLIFF'||parent.kind==='BOULDER'&&r.kind==='PROBLEM'),
        'Wrong destination or incompatible physical type')
      if(!restored.has(parent.id))available(graph.get(parent.id))
      if(old.id!==parent.id&&old.id!==target.sectorId)assert(!old.media.some(m=>m.problemIds?.includes(r.id)||
        m.presentation?.routes?.some(x=>x.problemId===r.id||x.climb?.id===r.id)),
        'Prior gallery still cites this climb, review the relationship first')
    }
    const placement={...target,ownership:'ROCK',rockId:parent.id}
    let next,protectedState=state
    if(value.mode==='restore')next=restore(state,p,value,assessment,placement,core)
    else{
      const current=state.contributions.filter(c=>!c.withdrawn),claim=current[0]
      assert(current.length===1&&claim.key==='guide_index:'+r.id&&!claim.unverified&&!claim.markedReview&&
        claim.fields.sources.length===1&&claim.fields.sources[0].guide===p.guide&&
        claim.fields.sources[0].sourceId===p.sourceId,'Expected a single matching guide contribution')
      assert(r.climb&&r.climb.areaId===origin.areaId&&r.climb.regionId===origin.regionId&&
        !r.climb.processing?.some(x=>x.sourceAssessment),'Owner placement assessment required')
      if(!inherited)assert.deepEqual(claim.fields.climb,r.climb,'Source and displayed placement differ')
      const climb={...r.climb,...placement}
      const addition={}
      if(Object.hasOwn(value,'label')){
        assert(value.label&&typeof value.label==='object','Missing label evidence')
        const {printedLabel,page,beforeEvidence}=value.label
        assert.deepEqual(value.label,{printedLabel,page,beforeEvidence})
        assert(r.printedLabel==null&&claim.fields.printedLabel==null&&!Object.hasOwn(state.corrections,'printedLabel'),
          'An existing or corrected printed label is protected')
        assert(typeof printedLabel==='string'&&printedLabel===printedLabel.trim()&&printedLabel.length>0&&
          printedLabel.length<=24&&!/[\p{Cc}\p{Zl}\p{Zp}]/u.test(printedLabel),'Invalid printed label')
        assert(hex(beforeEvidence)&&beforeEvidence!==p.original&&claim.claimIds.includes(beforeEvidence)&&typeof page==='string'&&
          page.startsWith(p.original.slice(0,16)+'-')&&page.slice(17).trim()&&page.length<=512,
          'Label requires current guide evidence and an original page reference')
        addition.printedLabel=printedLabel
      }
      const revised={...claim,revision:claim.revision+1,fields:{...claim.fields,parentId:parent.id,climb,...addition},
        claimIds:[...new Set([...claim.claimIds,assessment,p.original])]}
      // The authorized move incorporates the proven copied ancestry into
      // the new claim. Only that machine overlay is superseded.
      if(inherited){
        protectedState={...state,corrections:{...state.corrections}}
        delete protectedState.corrections.climb
      }
      next=core.contribute(protectedState,revised)
      assert.deepEqual(next.contributions.at(-1),revised)
      assert.deepEqual(next.record,{...r,parentId:parent.id,climb,...addition,revision:r.revision+1},'Unexpected change outside placement or label')
    }
    assert.equal(next.record.revision,r.revision+1)
    for(const k of ['corrections','ratingAuthority','providerMedia','suppressedMediaIds','confirmations'])
      assert.deepEqual(next[k],protectedState[k],'Protected '+k)
    assert.deepEqual(next.record.media,r.media,'Gallery would change')
    if(r.presentation)assert.deepEqual(next.record.presentation,r.presentation,'Presentation would change')
    changed.set(r.id,next)
  }
  if(destination)assert(entries.some(({r,value})=>!physical(r)&&value.mode!=='refresh'),'Unused destination scope')
  const projected=new Map([...graph,...changed])
  const placementChanged=id=>changed.has(id)&&!labelsOnly.has(id)
  const byParent=new Map()
  for(const {record:r} of changed.values()){
    // A revision-only refresh still participates in the exact write set.
    // Only active projections can occupy a sibling name or printed label.
    if(r.stage==='ARCHIVED')continue
    const siblings=byParent.get(r.parentId)??[]
    siblings.push(r)
    byParent.set(r.parentId,siblings)
  }
  for(const {record:r} of projected.values()){
    if(restoring&&r.climb?.sectorId===sectorId)
      assert(changed.has(r.id),'Missing sector projection event, inspect the complete dependency list')
    if(r.stage==='ARCHIVED')continue
    if(restored.has(r.parentId))assert(changed.has(r.id),'Unreviewed child of restored formation '+r.id)
    if(r.kind==='PITCH'&&placementChanged(r.climb?.routeId))assert(placementChanged(r.id),'Include all owned pitches '+r.id)
    if(placementChanged(r.id)&&r.kind==='PITCH')assert(placementChanged(r.climb.routeId),'Include owning route')
    for(const t of byParent.get(r.parentId)??[]){
      if(t.id===r.id)continue
      if(t.kind==='SECTOR'&&r.kind==='SECTOR')assert(normalize(t.name)!==normalize(r.name),'Duplicate active sector')
      if(physical(t)&&physical(r))assert(normalize(t.name)!==normalize(r.name),'Duplicate active formation')
      if(restored.has(t.id)&&t.climb&&r.climb&&t.name?.trim()&&r.name?.trim()&&t.kind===r.kind)
        assert(normalize(t.name)!==normalize(r.name),'Duplicate active listing at destination')
      if(t.climb&&r.climb&&(t.climb.routeId??null)===(r.climb.routeId??null)&&t.printedLabel&&r.printedLabel)
        assert(normalize(t.printedLabel)!==normalize(r.printedLabel),'Duplicate printed label at destination')
    }
  }
  return changed
}

const digestValue=value=>sha(JSON.stringify(sorted(value)))
const declinePermission='rockingest.delivery-review.decline.v1'
const declining=p=>p.plan.subject==='editorialReview'&&p.plan.actions[0].decision==='decline'
const reviewPermission='rockingest.delivery-review.accept.v1'

// The offline projector and the locked owner use this same bounded query.
// A matching decision UUID alone never proves that a hold came from delivery.
export const reviewSQL=`WITH wanted AS (
 SELECT id,revision,state,coalesce(state#>>'{reviewHold,requestId}',state#>>'{pendingUpdate,requestId}') request
 FROM climbing.records WHERE id=ANY($1::text[]) AND state#>>'{record,visibility}'='PUBLIC'
)
SELECT w.id,c.revision::integer origin,c.mutation_id mutation,c.decision_id decision,
 d.source_id source,d.payload_sha256 digest,d.payload,d.proof,current_delivery.payload_sha256 head,
 audit.complete AND audit.blocked IS NULL intact,w.revision::integer inspected,
 CASE WHEN NOT audit.complete THEN jsonb_build_object('status','INCOMPLETE')
 WHEN audit.blocked IS NULL THEN jsonb_build_object('status','INTACT')
 ELSE jsonb_build_object('status','INTERVENING','revision',event.revision,
   'actor',CASE WHEN event.actor IN ('service:rockingest','service:media:ROCKDEV')
     THEN event.actor ELSE 'OTHER_OR_UNKNOWN' END,
   'delta',CASE WHEN prev_event.revision IS NOT NULL THEN jsonb_build_object(
     'revisionOnly',event.state#-'{record,revision}'=prev_event.state#-'{record,revision}',
     'providerRefreshOnly',event.state->'providerMedia' IS DISTINCT FROM prev_event.state->'providerMedia'
       AND (event.state-'providerMedia')#-'{record,revision}'=(prev_event.state-'providerMedia')#-'{record,revision}',
     'media',event.state#>'{record,media}' IS DISTINCT FROM prev_event.state#>'{record,media}',
     'presentation',event.state#>'{record,presentation}' IS DISTINCT FROM prev_event.state#>'{record,presentation}',
     'corrections',event.state->'corrections' IS DISTINCT FROM prev_event.state->'corrections',
     'overlay',event.state->'pendingUpdate' IS DISTINCT FROM prev_event.state->'pendingUpdate',
     'draft',event.state->'pendingCorrections' IS DISTINCT FROM prev_event.state->'pendingCorrections',
     'hold',event.state->'reviewHold' IS DISTINCT FROM prev_event.state->'reviewHold'
   ) END) END AS audit,
 renewal.evidence renewal,
 -- Decline has a separate history predicate. Never promote a failure
 -- of the ordinary approval audit to a permission.
 (c.operation='CLIMB_DELIVERY' AND c.revision>1 AND d.revision_id=head.revision_id AND d.revision=head.revision
  AND w.state ? 'pendingUpdate' AND c.decision_id=w.state#>>'{pendingUpdate,requestId}'
  AND (old.state-'pendingUpdate')#-'{record,revision}'=(c.state-'pendingUpdate')#-'{record,revision}'
  AND (SELECT count(*)=1 FROM climbing.changes h WHERE h.record_id=w.id AND h.decision_id=c.decision_id)
  AND NOT EXISTS (SELECT FROM climbing.review_receipts r WHERE r.record_id=w.id AND r.request_id::text=c.decision_id)
  AND (SELECT count(*)=w.revision-c.revision+1 AND bool_and(coalesce(
    h.state->'pendingUpdate'=c.state->'pendingUpdate'
    AND (h.revision<>w.revision OR h.state=w.state)
    AND NOT h.state ?| ARRAY['reviewHold','pendingCorrections','pendingCompletion','beforeArchiveStage','confirmations','producerMarks']
    AND h.state#>>'{record,review}' IS NULL
    AND (h.revision=c.revision OR (
      (h.state->'record')-ARRAY['revision','media','presentation']=
        (prev.state->'record')-ARRAY['revision','media','presentation']
      AND ((h.actor='service:media:ROCKDEV' AND h.operation='MEDIA' AND h.decision_id ~ '^provider:[0-9a-f]{64}$'
        AND m.response->'record'=h.state->'record'
        AND h.state-ARRAY['record','providerMedia']=prev.state-ARRAY['record','providerMedia'])
      OR (h.actor='service:rockingest' AND h.operation='EDIT'
        AND m.request#>>'{grant,contract}'='platform.guide-revision.v1'
        AND m.request#>>'{grant,kind}'='SERVICE' AND m.request#>>'{grant,destination}'='rockdb'
        AND m.request#>>'{grant,operation}'='AMEND' AND m.request#>>'{grant,id}'=h.decision_id
        AND m.request#>>'{grant,request}'=h.mutation_id::text
        AND m.request#>>'{grant,manifest}'=m.request_sha256 AND m.response->>'payloadSha256'=m.request_sha256
        AND m.request#>'{p,plan,actions}'=m.response->'actions'
        AND m.response->'actions' @> jsonb_build_array(jsonb_build_object('recordId',h.record_id,'revision',h.revision-1))
        AND (h.state-ARRAY['record','suppressedMediaIds'])#-'{corrections,media}'=
            (prev.state-ARRAY['record','suppressedMediaIds'])#-'{corrections,media}')))),false))
    FROM climbing.changes h JOIN climbing.changes prev ON prev.record_id=h.record_id AND prev.revision=h.revision-1
    LEFT JOIN climbing.mutations m ON m.actor=h.actor AND m.mutation_id=h.mutation_id
    WHERE h.record_id=w.id AND h.revision BETWEEN c.revision AND w.revision)) separable,
 c.state#>>'{record,review}'='PENDING' held,
 coalesce(c.state#>'{pendingUpdate,contribution}',
   (SELECT v FROM jsonb_array_elements(c.state->'contributions') v
    WHERE v->>'key'='rocksuite:'||d.source_id::text||':'||w.id LIMIT 1)) claim
 FROM wanted w JOIN climbing.changes c ON c.record_id=w.id AND c.decision_id=w.request
 JOIN climbing.climb_deliveries d ON d.idempotency_key=c.mutation_id
 JOIN climbing.climb_heads head ON head.source_id=d.source_id AND head.climb_id=d.climb_id AND head.operation='UPSERT'
 JOIN climbing.climb_deliveries current_delivery ON current_delivery.revision_id=head.revision_id
 -- Use one predicate for admission and the first failed event. A later
 -- provider sync cannot erase an earlier interruption in the chain.
 CROSS JOIN LATERAL (
   SELECT count(*)=w.revision-c.revision+1 complete,
     min(h.revision) FILTER (WHERE NOT coalesce(
   ((h.actor='service:rockingest' AND (h.revision=c.revision OR h.operation='EDIT'))
    OR (h.actor='service:media:ROCKDEV' AND h.operation='MEDIA' AND h.decision_id ~ '^provider:[0-9a-f]{64}$'
      AND (h.state-'providerMedia')#-'{record,revision}'=(c.state-'providerMedia')#-'{record,revision}'
      AND EXISTS (SELECT 1 FROM climbing.mutations m WHERE m.actor=h.actor AND m.mutation_id=h.mutation_id
        AND m.response->'record'=h.state->'record')))
   AND h.state->'reviewHold' IS NOT DISTINCT FROM w.state->'reviewHold'
   AND h.state->'pendingUpdate' IS NOT DISTINCT FROM w.state->'pendingUpdate'
   AND NOT h.state ?| ARRAY['pendingCorrections','pendingCompletion','beforeArchiveStage','confirmations']
   AND (h.revision<>w.revision OR h.state=w.state),false)) blocked
   FROM climbing.changes h WHERE h.record_id=c.record_id AND h.revision BETWEEN c.revision AND w.revision
 ) audit
 LEFT JOIN climbing.changes event ON event.record_id=w.id AND event.revision=audit.blocked
 LEFT JOIN climbing.changes prev_event ON prev_event.record_id=w.id AND prev_event.revision=audit.blocked-1
 LEFT JOIN climbing.changes old ON old.record_id=c.record_id AND old.revision=c.revision-1
 -- One replacement of a machine overlay. Verify the preceding assembly back
 -- to a clean boundary and every intervening owner event, including media.
 LEFT JOIN LATERAL (
   SELECT jsonb_build_object('origin',first.revision,'decision',first.decision_id,
     'mutation',first.mutation_id,'digest',prior.payload_sha256,'source',prior.source_id,
     'payload',prior.payload,'proof',prior.proof,'claim',first.state#>'{pendingUpdate,contribution}') evidence
   FROM climbing.changes first
   JOIN climbing.changes boundary ON boundary.record_id=first.record_id AND boundary.revision=first.revision-1
   JOIN climbing.climb_deliveries prior ON prior.idempotency_key=first.mutation_id
   WHERE old.state ? 'pendingUpdate' AND c.state ? 'pendingUpdate'
    AND c.state#>>'{record,kind}'='BOULDER' AND c.operation='CLIMB_DELIVERY'
    AND (c.state-'pendingUpdate')#-'{record,revision}'=(old.state-'pendingUpdate')#-'{record,revision}'
    AND c.state#>'{pendingUpdate,contribution,fields}'=(SELECT e->'fields' FROM jsonb_array_elements(d.payload->'records') e WHERE e->>'id'=w.id)
    AND first.record_id=c.record_id AND first.revision BETWEEN w.revision-127 AND old.revision
    AND first.actor='service:rockingest' AND first.operation='CLIMB_DELIVERY'
    AND first.decision_id=old.state#>>'{pendingUpdate,requestId}'
    AND prior.source_id=d.source_id AND prior.climb_id=d.climb_id
    AND NOT boundary.state ?| ARRAY['reviewHold','pendingCorrections','pendingUpdate','pendingCompletion','confirmations','beforeArchiveStage']
    AND boundary.state#>>'{record,review}' IS NULL
    AND boundary.state->'corrections'=first.state->'corrections'
    AND (SELECT count(*)=c.revision-first.revision AND bool_and(coalesce(
      h.state->'pendingUpdate'=first.state->'pendingUpdate' AND h.state->'corrections'=first.state->'corrections'
      AND h.state#>>'{record,review}' IS NULL
      AND NOT h.state ?| ARRAY['reviewHold','pendingCorrections','pendingCompletion','beforeArchiveStage','confirmations']
      AND (h.revision=first.revision OR
        (h.actor='service:media:ROCKDEV' AND h.operation='MEDIA' AND h.decision_id ~ '^provider:[0-9a-f]{64}$'
         AND h.state-ARRAY['record','providerMedia']=prev.state-ARRAY['record','providerMedia']
         AND (h.state->'record')-ARRAY['revision','stage','sources','grouping','obsolete','establishment']
           =(prev.state->'record')-ARRAY['revision','stage','sources','grouping','obsolete','establishment']
         AND m.response->'record'=h.state->'record') OR
        (h.actor='service:rockexplorer:obsolete-records' AND h.operation='SOURCE_WITHDRAWAL'
         AND h.decision_id='rockexplorer.obsolete-records.v1' AND m.request->>'operation'='OBSOLETE_RECORDS'
         AND h.state#-'{record,revision}'=prev.state#-'{record,revision}'#-'{derivations,obsolete}')),false))
      FROM climbing.changes h JOIN climbing.changes prev ON prev.record_id=h.record_id AND prev.revision=h.revision-1
      LEFT JOIN climbing.mutations m ON m.actor=h.actor AND m.mutation_id=h.mutation_id
      WHERE h.record_id=first.record_id AND h.revision BETWEEN first.revision AND old.revision)
 ) renewal ON true
 WHERE c.actor='service:rockingest' AND c.operation IN ('CLIMB_DELIVERY','CREATE')
 AND current_delivery.source_id=d.source_id AND current_delivery.climb_id=d.climb_id
 AND current_delivery.payload->>'sourceSha256'=d.payload->>'sourceSha256'
 AND current_delivery.payload#>>'{assembly,humanReview}'='REQUIRED'
 AND jsonb_array_length(current_delivery.payload->'approvals')>0
 AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(current_delivery.payload->'approvals') a
   WHERE a->>'kind' IS DISTINCT FROM 'SYSTEM')
 AND (SELECT e-'revision' FROM jsonb_array_elements(current_delivery.payload->'records') e WHERE e->>'id'=w.id)
    =(SELECT e-'revision' FROM jsonb_array_elements(d.payload->'records') e WHERE e->>'id'=w.id)
 AND c.revision BETWEEN w.revision-127 AND w.revision
 AND (c.revision=1 OR renewal.evidence IS NOT NULL OR (
     NOT old.state ?| ARRAY['reviewHold','pendingCorrections','pendingUpdate','confirmations','beforeArchiveStage']
     AND old.state#>>'{record,review}' IS NULL))`

// The same fingerprint must survive the transaction. Exclude exactly the two
// intended deltas on the target. Include the whole sector (even siblings with
// drafts), ancestors and transitive reader dependencies. Return no draft data.
// Immutable deliveries are identified by their revision IDs and sealed hashes.
export const declineScopeSQL=`WITH RECURSIVE parents(id,parent,kind) AS (
 SELECT id,state#>>'{record,parentId}',state#>>'{record,kind}' FROM climbing.records WHERE id=$1
 UNION SELECT r.id,r.state#>>'{record,parentId}',r.state#>>'{record,kind}'
 FROM climbing.records r JOIN parents p ON p.parent=r.id
), family(id) AS (
 SELECT id FROM parents WHERE kind='SECTOR'
 UNION SELECT r.id FROM climbing.records r JOIN family f ON r.state#>>'{record,parentId}'=f.id
), affected(id) AS (
 SELECT $1::text UNION SELECT d.record_id FROM climbing.read_dependencies d JOIN affected a ON d.target_id=a.id
), ids AS (
 SELECT id FROM parents UNION SELECT id FROM family UNION SELECT id FROM affected
), scoped AS MATERIALIZED (
 SELECT r.id,r.revision,r.state FROM ids JOIN climbing.records r USING(id) LIMIT 2049
), heads AS (
 SELECT h.* FROM climbing.climb_heads h
 WHERE h.climb_id IN (SELECT id FROM scoped) OR h.context_ids && ARRAY(SELECT id FROM scoped)
), history AS (
 SELECT d.source_id,d.climb_id,d.revision,d.revision_id,d.payload_sha256
 FROM climbing.climb_deliveries d JOIN heads h USING(source_id,climb_id)
), fingerprints AS (
 SELECT id,encode(sha256(convert_to((CASE WHEN id=$1 THEN (state-'pendingUpdate')#-'{record,revision}'
   ELSE state END)::text,'UTF8')),'hex') hash FROM scoped
)
SELECT jsonb_build_object('id',$1::text,'sector',(SELECT id FROM parents WHERE kind='SECTOR'),
 'members',(SELECT jsonb_agg(jsonb_build_object('id',id,'revision',revision,
   'status',CASE WHEN state ? 'pendingCorrections' THEN 'PROTECTED_DRAFT'
    WHEN state ?| ARRAY['reviewHold','pendingCompletion'] THEN 'HOLD'
    WHEN state ? 'pendingUpdate' THEN 'PENDING_OVERLAY' ELSE 'UNCHANGED' END) ORDER BY id)
    FROM scoped WHERE id<>$1 AND state#>>'{record,visibility}'='PUBLIC'),
 'count',(SELECT count(*) FROM scoped),'deliveries',(SELECT count(*) FROM history),
 'seal',encode(sha256(convert_to(jsonb_build_array(
   (SELECT jsonb_agg(f ORDER BY id) FROM fingerprints f),
   (SELECT jsonb_agg(a ORDER BY alias) FROM (SELECT alias,record_id FROM climbing.aliases
     WHERE record_id IN (SELECT id FROM scoped) OR alias IN (SELECT id FROM scoped)) a),
   (SELECT jsonb_agg(d ORDER BY record_id,target_id) FROM climbing.read_dependencies d
     WHERE record_id IN (SELECT id FROM scoped) OR target_id IN (SELECT id FROM scoped)),
   (SELECT jsonb_agg(h ORDER BY source_id,climb_id) FROM heads h),
   (SELECT jsonb_agg(d ORDER BY revision_id) FROM history d),
   (SELECT jsonb_agg(jsonb_build_array(record_id,revision,request_id) ORDER BY record_id,revision)
     FROM climbing.review_receipts WHERE record_id IN (SELECT id FROM scoped))
 )::text,'UTF8')),'hex')) scope
WHERE (SELECT count(*) FROM scoped) BETWEEN 1 AND 2048
 AND (SELECT count(*) FROM parents WHERE kind='SECTOR')=1
 AND (SELECT count(*) FROM history)<=32768`

function exactOverlay(id,original,row,r){
  const entry=verifiedClaim(id,original,row)
  assert(digestValue(row.payload)===row.digest,'Delivery payload differs from the original seal')
  assert(row.payload.schemaVersion===2&&row.payload.assembly.publication!=='MARKED_PENDING'&&
    entry.referenceRevision===undefined&&entry.fields.kind===r.kind&&entry.fields.parentId===r.parentId&&
    entry.fields.visibility==='PUBLIC'&&!entry.unverified&&!entry.assertedFields,'Ambiguous delivery type or placement')
  assert(isDeepStrictEqual(row.claim,{key:'rocksuite:'+row.source+':'+id,revision:entry.revision,
    fields:entry.fields,claimIds:entry.evidenceIds,withdrawn:false,
    ...(entry.publicationDate===undefined?{}:{publicationDate:entry.publicationDate})}),'Overlay differs from sealed proposal')
  return entry
}

export function declineEvidence(graph,id,sector,original,row){
  const state=graph.get(id),{record:r,pendingUpdate,...retained}=state
  assert(row?.separable===true&&row.id===id&&row.inspected===r.revision&&!row.held&&
    row.origin>1&&row.origin<=r.revision&&row.head===row.digest,'Missing clean overlay origin, current head or disjoint audit')
  assert(!state.createdByHuman&&!state.pendingCorrections&&!state.pendingCompletion&&!state.beforeArchiveStage&&
    !state.confirmations&&!state.reviewHold&&!state.routeHistory&&!state.producerMarks&&!r.review&&
    pendingUpdate?.requestId===row.decision&&isDeepStrictEqual(pendingUpdate.contribution,row.claim),
    'Protected or changed pending contribution')
  const path=reviewPath(graph,r,sector)
  const entry=exactOverlay(id,original,row,r)
  assert(entry.replaces===undefined||Array.isArray(entry.replaces)&&!entry.replaces.length,'Separate source replacement required')
  const {renewal,scope}=row
  if(renewal){
    const prior=exactOverlay(id,original,renewal,r)
    // An earlier replacement is already final. Never reapply it or revive
    // its source. Its exact withdrawn revision must still be accounted for.
    for(const replaced of prior.replaces??[]){
      const matches=state.contributions.filter(c=>c.key===replaced.key)
      assert(matches.length===1&&matches[0].withdrawn&&matches[0].revision===replaced.revision+1,
        'Unresolved predecessor source replacement')
    }
    assert(r.kind==='BOULDER'&&renewal.source===row.source&&renewal.origin<row.origin&&
      renewal.decision!==row.decision&&renewal.mutation!==row.mutation&&renewal.payload.climbId===row.payload.climbId&&
      prior.revision<entry.revision&&isDeepStrictEqual(prior.evidenceIds,entry.evidenceIds)&&
      isDeepStrictEqual(prior.fields,entry.fields),'Unresolved predecessor contribution')
  }
  const previous=state.contributions.filter(c=>c.key===row.claim.key)
  assert(previous.length<=1&&(!previous.length||!previous[0].withdrawn&&previous[0].revision<row.claim.revision),
    'Conflicting active or withdrawn source revision')
  const sources=entry.fields.sources.filter(x=>x.sourceId===row.source)
  assert(sources.length&&sources[0].guide&&sources.every(x=>x.kind==='file'&&x.guide===sources[0].guide),'Ambiguous original attribution')
  assert(scope?.id===id&&scope.sector===sector&&hex(scope.seal)&&scope.count<=2048&&
    path.slice(1).every(([key,revision])=>scope.members.some(m=>m.id===key&&m.revision===revision)),
    'Missing or stale sector dependency proof')
  const next={...retained,record:{...r,revision:r.revision+1}}
  const value={id,delivery:row.mutation,requestId:row.decision,origin:row.origin,payloadSha256:row.digest,
    head:row.head,before:digestValue(state),after:digestValue(next),ancestry:digestValue(path),
    scopeSha256:scope.seal,proposalSha256:digestValue(pendingUpdate)}
  return {value,next,sourceId:row.source,guide:sources[0].guide,path,scope,sourceDocumentId:row.payload.sourceDocumentId,
    ...(renewal?{predecessor:{origin:renewal.origin,delivery:renewal.mutation,payloadSha256:renewal.digest}}:{}),
    proposal:entry.fields,current:r,claimIds:entry.evidenceIds,assessmentIds:row.payload.assembly.assessmentIds,
    evidenceSha256:row.proof.evidenceSha256}
}

function inspectDecline(graph,id,sector,original,row){
  try{
    const {next,...proof}=declineEvidence(graph,id,sector,original,row)
    return {eligible:true,...proof}
  }catch(error){
    return {eligible:false,reason:error.code==='ERR_ASSERTION'?error.message.split('\n')[0].slice(0,128):'Unresolved contribution'}
  }
}

export function evidenceMap(rows){
  const map=new Map()
  for(const row of rows)map.set(row.id,map.has(row.id)?null:row)
  return map
}

// An overlay on an already published parent is independent. Never accept it
// implicitly, or expose an unpublished ancestor through a child decision.
function reviewPath(graph,r,sector){
  const path=[]
  let found=false
  for(let id=r.id;id;){
    const s=graph.get(id),v=s?.record
    assert(path.length<9&&v&&v.visibility==='PUBLIC'&&!v.obsolete&&
      !['ARCHIVED','BUSTED'].includes(v.stage),'Unavailable review ancestry')
    if(id!==r.id)assert(!s.reviewHold&&!s.pendingCompletion&&!s.beforeArchiveStage&&
      (!v.review||v.review==='ACCEPTED')&&(!s.pendingCorrections||s.pendingUpdate),'Protected or unpublished parent')
    if(v.kind==='SECTOR'){assert(id===sector,'Different sector');found=true}
    path.push([id,v.revision])
    id=v.parentId
  }
  assert(found,'Missing sector ancestry')
  return path
}

function verifiedClaim(id,original,row){
  const {payload:d,proof,claim,source,decision,mutation,digest}=row
  assert(uuid(source)&&uuid(decision)&&uuid(mutation)&&hex(digest))
  assert(d.contract==='rocksuite.source-contribution.v2'&&d.operation==='UPSERT'&&d.sourceId===source&&
    d.idempotencyKey===mutation&&d.sourceSha256===original&&d.sources.length===1&&
    d.sources[0].sha256===original&&d.sources[0].sourceDocumentId===d.sourceDocumentId,'Unverified source delivery')
  assert(d.assembly.id===decision&&d.assembly.humanReview==='REQUIRED'&&
    d.assembly.recipe==='rocksuite-climb-assembly-v5-complete-only'&&d.assembly.rulesVersion===6&&
    d.approvals.length&&d.approvals.every(a=>a.kind==='SYSTEM'),'No machine-only review origin')
  assert(proof.contract==='rocksuite.climb-seal.v1'&&proof.assemblyId===decision&&proof.idempotencyKey===mutation&&
    proof.payloadSha256===digest&&hex(proof.evidenceSha256)&&hex(proof.dependencySha256)&&
    proof.dependencySha256===d.assembly.dependencySha256,'Delivery seal mismatch')
  const matches=d.records.filter(x=>x.id===id)
  assert(matches.length===1&&claim&&!claim.withdrawn&&!claim.markedReview&&
    claim.key==='rocksuite:'+source+':'+id&&claim.revision===matches[0].revision&&claim.claimIds.length&&
    digestValue(claim.claimIds)===digestValue(matches[0].evidenceIds),'Unbound delivery claim')
  return matches[0]
}

// Preview only. No draft values or acceptance binding on refusal. Source,
// target, sector and graph head must match before disclosing the audit.
export function inspectReview(graph,{id,revision},sector,original,row,core){
  const state=graph.get(id)
  const ref={id,revision}
  if(state?.record.revision!==revision||row&&row.inspected!==revision)
    return {...ref,eligible:false,reason:'Stale review revision'}
  const option=row?.scope!==undefined&&state.pendingUpdate?{decline:inspectDecline(graph,id,sector,original,row)}:{}
  try{
    const {next,receipt,...evidence}=reviewEvidence(graph,id,sector,original,row,core)
    return {...ref,...option,eligible:true,...evidence,audit:row.audit,corrected:Object.keys(state.corrections),
      fields:receipt.fields.map(({field,delivered,accepted,changed})=>({field,delivered,accepted,changed,current:state.record[field]}))}
  }catch(error){
    const reason=['ERR_ASSERTION','REVIEW_HISTORY'].includes(error.code)?error.message.split('\n')[0].slice(0,128):'Unresolved review evidence'
    const denied={...ref,...option,eligible:false,reason}
    if(!row||row.id!==id||row.intact||!row.audit||error.code!=='REVIEW_HISTORY')return denied
    try{
      verifiedClaim(id,original,row)
      reviewPath(graph,state.record,sector)
      const pending=state.reviewHold??state.pendingUpdate
      if(pending.requestId!==row.decision||Boolean(state.reviewHold)!==Boolean(row.held))return denied
    }catch{return denied}
    const audit=row.audit
    return {...denied,origin:row.origin,audit,reason:audit.status==='INTERVENING'?
      'Review history blocked at revision '+audit.revision:'Incomplete review history'}
  }
}

export function reviewEvidence(graph,id,sector,original,row,core){
  const state=graph.get(id),r=state.record
  assert(!state.pendingCorrections,'Protected human draft')
  assert(!state.pendingCompletion&&!state.beforeArchiveStage&&!state.confirmations&&!state.createdByHuman&&!state.routeHistory,'Protected record')
  assert(Boolean(state.reviewHold)!==Boolean(state.pendingUpdate)&&r.review!=='MARKED_PENDING','Not an ordinary pending delivery')
  if(!row?.intact||row.id!==id||Boolean(row.held)!==Boolean(state.reviewHold))
    throw Object.assign(new Error('Unresolved or intervening review history'),{code:'REVIEW_HISTORY'})
  const {payload:d,proof,claim,source,decision,mutation,digest,renewal}=row
  assert(hex(row.head)&&decision===(state.reviewHold??state.pendingUpdate).requestId)
  const matched=verifiedClaim(id,original,row)
  if(renewal){
    const prior=verifiedClaim(id,original,renewal)
    assert(r.kind==='BOULDER'&&state.pendingUpdate&&renewal.source===source&&renewal.origin<row.origin&&
      renewal.decision!==decision&&renewal.mutation!==mutation&&renewal.payload.climbId===d.climbId&&
      prior.revision<matched.revision&&digestValue(prior.evidenceIds)===digestValue(matched.evidenceIds)&&
      digestValue(prior.fields)===digestValue(matched.fields)&&digestValue(prior.fields)===digestValue(renewal.claim.fields)&&
      digestValue(matched.fields)===digestValue(claim.fields),'Different or unresolved predecessor delivery')
  }
  const current=state.pendingUpdate?.contribution??state.contributions.filter(c=>!c.withdrawn).at(-1)
  assert(current&&digestValue(current)===digestValue(claim),'Changed claim')
  const guide=matched.fields.sources?.find(x=>x.sourceId===source)?.guide
  assert(guide,'Missing source attribution')
  const path=reviewPath(graph,r,sector)
  const next=core.acceptReview(state,r.revision),after=next.record
  assert(after.revision===r.revision+1&&!next.pendingUpdate&&!next.reviewHold&&!after.review,'Unresolved decision')
  // A published shell with only withdrawn contributions can have a computed
  // fallback stage. Only its sealed replacement can supply a real stage.
  if(after.stage!==r.stage)assert(renewal&&state.contributions.every(c=>c.withdrawn)&&
    r.stage==='DEVELOPMENT_STARTED'&&after.stage==='DEVELOPMENT_ADVANCED'&&
    matched.fields.stage===after.stage&&!state.corrections.stage,'Review changes protected stage')
  for(const k of ['id','kind','parentId','visibility','obsolete','media','presentation','ratings']){
    assert.deepEqual(after[k],r[k],'Review changes protected '+k)
  }
  // A location hint is source testimony. Ownership, geometry relationships,
  // processing marks, drawings and every other link must remain unchanged.
  const structure=climb=>climb&&{...climb,locationHint:undefined}
  assert.deepEqual(structure(after.climb),structure(r.climb),'Review changes protected climb relationships')
  assert.deepEqual(next.corrections,state.corrections,'Corrections changed')
  for(const k of Object.keys(state.corrections))assert.deepEqual(after[k],r[k],'Corrected field changed')
  const receipt=core.reviewReceipt(state,next)
  assert(receipt?.requestId===decision&&receipt.contributionKey===claim.key,'Unbound review receipt')
  const ancestors=path.slice(1).map(([id,revision])=>{
    const a=graph.get(id)
    return {id,revision,status:a.pendingCorrections?'PROTECTED_DRAFT':a.pendingUpdate?'PENDING_OVERLAY':'PUBLISHED'}
  })
  const changedFields=Object.keys({...r,...after}).filter(k=>core.canonicalValue(r[k])!==core.canonicalValue(after[k])).sort()
  const value={id,delivery:mutation,requestId:decision,payloadSha256:digest,head:row.head,before:digestValue(state),
    after:digestValue(next),ancestry:digestValue({path,ancestors,predecessor:renewal?.digest??null})}
  return {next,receipt,value,path,ancestors,changedFields,sourceId:source,guide,origin:row.origin,claimIds:claim.claimIds,
    ...(renewal?{predecessor:{origin:renewal.origin,delivery:renewal.mutation,payloadSha256:renewal.digest}}:{}),
    assessmentIds:d.assembly.assessmentIds,evidenceSha256:proof.evidenceSha256}
}

function resolveReviews(graph,p,core,history){
  assert(p.operation==='AMEND'&&p.plan.actions.length<=32,'Dedicated review packet required')
  const changes=new Map()
  for(const [i,a] of p.plan.actions.entries()){
    const id=a.recordId,e=p.edits[i]
    if(declining(p)){
      assert(p.plan.actions.length===1&&graph.get(id)?.record.revision===a.revision&&hex(e.assessment),'One current overlay required')
      const {value,next,guide,sourceId}=declineEvidence(graph,id,p.plan.sectorId,p.original,history.get(id))
      assert(sourceId===p.sourceId&&guide===p.guide,'Decline source mismatch')
      assert(isDeepStrictEqual(e,{field:'declineReview',value,assessment:e.assessment,finding:a.finding})&&
        a.finding===digestValue([e.assessment,value]),'Decline evidence changed. Inspect the complete sector again')
      changes.set(id,next)
      continue
    }
    assert(a.decision==='accept'&&graph.get(id)?.record.revision===a.revision&&hex(e.assessment),'Stale review')
    const {value,next,guide,sourceId}=reviewEvidence(graph,id,p.plan.sectorId,p.original,history.get(id),core)
    assert(sourceId===p.sourceId&&guide===p.guide,'Review source mismatch')
    assert.deepEqual(e,{field:'acceptReview',value,assessment:e.assessment,finding:a.finding},'Review binding changed')
    assert(a.finding===digestValue([e.assessment,value]),'Review finding mismatch')
    changes.set(id,next)
  }
  return changes
}

// Look up only the provenance of corrections this packet could replace. Never
// treat missing history, unknown writers or an unrelated service as authority.
export const accessSQL=`WITH wanted AS (
 SELECT id,revision,state->'corrections' AS corrections FROM climbing.records WHERE id=ANY($1::text[])
), audit AS (
 SELECT w.id,w.revision AS head,c.revision,c.actor,c.operation,c.decision_id,c.mutation_id,
 c.state->'corrections' AS fields
 FROM wanted w JOIN climbing.changes c ON c.record_id=w.id
 WHERE w.corrections ?| ARRAY['description','information','climb','name','spatial'] AND c.revision>w.revision-512
), transitions AS (
 SELECT *,lag(fields) OVER (PARTITION BY id ORDER BY revision) AS prior,
 min(revision) OVER (PARTITION BY id) AS first,
 count(*) OVER (PARTITION BY id) AS total FROM audit
)
SELECT t.id AS record_id,t.head::integer AS head,t.revision,k.field,coalesce((t.revision>t.first OR t.first=1) AND (
 (t.operation='EDIT' AND t.actor='service:rockingest'
  AND m.request#>>'{p,contract}'='rockingest.guide-revision.v1'
  AND m.request#>>'{p,request}'=t.mutation_id::text
  AND m.request#>>'{grant,id}'=t.decision_id AND m.request#>>'{grant,kind}'='SERVICE'
  AND m.request#>>'{grant,manifest}'=m.request_sha256)
 OR (t.operation='MEDIA' AND k.field='description' AND
  ((t.actor='service:rockexplorer:guide-maps' AND m.request->>'operation'='GUIDE_MAPS')
   OR (t.actor='service:rockexplorer:guide-photos' AND m.request->>'operation'='PUBLISH_VERIFIED_GUIDE_PHOTOS'))
  AND m.request->>'planDigest' ~ '^[0-9a-f]{64}$'
  AND t.decision_id=split_part(t.actor,':',3)||':'||(m.request->>'planDigest'))
),false) AS machine,
 CASE WHEN k.field='climb' AND m.request#>>'{p,plan,subject}'='placeAccess' AND EXISTS (
   SELECT 1 FROM jsonb_array_elements(m.request#>'{p,plan,actions}') WITH ORDINALITY a(action,n)
   WHERE action->>'recordId'=t.id AND action->>'revision'=(t.revision-1)::text
   AND m.request#>>ARRAY['p','edits',(n-1)::text,'field']='locationHint'
 ) THEN m.request#>>'{p,sourceId}'||':'||(m.request#>>'{p,original}') END AS binding
FROM transitions t CROSS JOIN (VALUES ('description'),('information'),('climb'),('name'),('spatial')) k(field)
LEFT JOIN climbing.mutations m ON m.actor=t.actor AND m.mutation_id=t.mutation_id
WHERE t.total=t.head-t.first+1 AND t.fields ? k.field AND t.fields->k.field IS DISTINCT FROM t.prior->k.field`

// A proposed rule cannot attest its own PDF. The isolated projection gets
// the registered edition from operator preflight. Under the write lock use
// only the independently authenticated grant for the same manifest.
// A legacy contribution can contain several subjects from the same PDF.
// Require the exact delivery, the still-current sealed source and a signed
// access edit on the same unchanged claim. Never resolve a chapter by title.
export const noticeDeliverySQL=`WITH target AS (
 SELECT id,revision,state FROM climbing.records WHERE id=$1 AND state#>>'{record,visibility}'='PUBLIC'
), origin AS (
 SELECT r.id,r.revision,r.state,c.revision AS first,d.payload_sha256 AS delivery,
 d.source_id::text AS source,d.payload->>'sourceSha256' AS original,live.payload_sha256 AS current_delivery
 FROM target r JOIN climbing.changes c ON c.record_id=r.id AND c.revision>r.revision-512
 JOIN climbing.climb_deliveries d ON d.idempotency_key=c.mutation_id
 JOIN climbing.climb_heads h ON h.climb_id=d.climb_id AND h.source_id=d.source_id
 JOIN climbing.climb_deliveries live ON live.revision_id=h.revision_id AND live.source_id=h.source_id AND live.climb_id=h.climb_id
 CROSS JOIN LATERAL jsonb_array_elements(r.state->'contributions') claim
 CROSS JOIN LATERAL jsonb_array_elements(d.payload->'records') f
 CROSS JOIN LATERAL jsonb_array_elements(live.payload->'records') active
 WHERE c.operation='CLIMB_DELIVERY' AND c.actor='service:rockingest'
 AND c.state->'contributions'=r.state->'contributions'
 AND claim->>'key'='rocksuite:'||d.source_id||':'||r.id AND claim->>'withdrawn'='false'
 AND claim#>'{fields,sources}'=r.state#>'{record,sources}'
 AND f->>'id'=r.id AND f->'fields'=claim->'fields' AND f->'revision'=claim->'revision'
 AND f->'evidenceIds'=claim->'claimIds' AND jsonb_array_length(f->'evidenceIds')>0
 AND h.operation='UPSERT' AND r.id=ANY(h.context_ids) AND active->>'id'=r.id
 AND active->'fields'=claim->'fields' AND active->'revision'=claim->'revision'
 AND active->'evidenceIds'=claim->'claimIds'
 AND live.payload->>'sourceDocumentId'=d.payload->>'sourceDocumentId'
 AND live.payload->>'sourceSha256'=d.payload->>'sourceSha256'
 AND live.payload->>'revision'=h.revision::text AND d.proof->>'assemblyId'=c.decision_id
 AND NOT EXISTS (SELECT FROM (VALUES (d.payload,d.proof,d.idempotency_key,d.revision_id,d.payload_sha256),
   (live.payload,live.proof,live.idempotency_key,live.revision_id,live.payload_sha256)) v(p,seal,k,rev,hash)
   WHERE (p->>'contract'='rocksuite.source-contribution.v2' AND p->>'operation'='UPSERT'
     AND p->>'revisionId'=rev::text AND p->>'sourceId'=d.source_id::text AND p->>'climbId'=d.climb_id::text
     AND p->>'idempotencyKey'=k::text AND jsonb_array_length(p->'sources')=1
     AND p#>>'{sources,0,sha256}'=p->>'sourceSha256' AND p#>>'{sources,0,sourceDocumentId}'=p->>'sourceDocumentId'
     AND seal->>'contract'='rocksuite.climb-seal.v1' AND seal->>'payloadSha256'=hash
     AND seal->>'idempotencyKey'=k::text AND seal->>'assemblyId'=p#>>'{assembly,id}'
     AND seal->>'dependencySha256'=p#>>'{assembly,dependencySha256}'
     AND seal->>'evidenceSha256' ~ '^[0-9a-f]{64}$') IS NOT TRUE)
)
SELECT o.id,o.revision::integer AS head,o.delivery,o.current_delivery,o.source,o.original,
 m.request#>>'{p,guide}' AS guide,m.request#>>'{p,plan,sectorId}' AS sector,
 m.request#>>ARRAY['p','edits',(n-1)::text,'assessment'] AS assessment
 FROM origin o JOIN climbing.changes e ON e.record_id=o.id AND e.revision>o.first AND e.revision<=o.revision
 JOIN climbing.mutations m ON m.actor=e.actor AND m.mutation_id=e.mutation_id
 CROSS JOIN LATERAL jsonb_array_elements(m.request#>'{p,plan,actions}') WITH ORDINALITY a(action,n)
 WHERE e.operation='EDIT' AND e.actor='service:rockingest' AND m.request#>>'{grant,id}'=e.decision_id
 AND m.request#>>'{grant,contract}'='platform.guide-revision.v1' AND m.request#>>'{grant,kind}'='SERVICE'
 AND m.request#>>'{grant,manifest}'=m.request_sha256 AND m.request#>>'{grant,original}'=o.original
 AND m.request#>>'{grant,operation}'='AMEND' AND m.request#>>'{grant,scope}'=m.request#>>'{p,scope}'
 AND m.request#>>'{grant,importer}'=m.request#>>'{p,importer}'
 AND m.request#>>'{grant,request}'=e.mutation_id::text AND m.request#>>'{grant,sector}'=m.request#>>'{p,plan,sectorId}'
 AND m.request#>>'{p,contract}'='rockingest.guide-revision.v1' AND m.request#>>'{p,request}'=e.mutation_id::text
 AND m.request#>>'{p,operation}'='AMEND' AND m.request#>>'{p,plan,subject}'='placeAccess'
 AND m.request#>>'{p,sourceId}'=o.source AND m.request#>>'{p,original}'=o.original
 AND action->>'recordId'=o.id AND action->>'revision'=(e.revision-1)::text
 AND m.request#>>ARRAY['p','edits',(n-1)::text,'field']='placeAccess'
 AND m.request#>ARRAY['p','edits',(n-1)::text,'value'] ?| ARRAY['navigation','accessRules']
 AND action->>'finding'=m.request#>>ARRAY['p','edits',(n-1)::text,'finding']
 AND e.state#>'{record,information,accessRules}'=o.state#>'{record,information,accessRules}'
 AND (SELECT count(*)=o.revision-o.first+1 AND bool_and(
   (z.state->'contributions'=o.state->'contributions' AND z.state#>'{record,sources}'=o.state#>'{record,sources}'
    AND (z.revision<e.revision OR z.state#>'{record,information,accessRules}'=o.state#>'{record,information,accessRules}')) IS TRUE)
   FROM climbing.changes z WHERE z.record_id=o.id AND z.revision BETWEEN o.first AND o.revision)`

function deliveredNotice(state,p,value,rows){
  const r=state.record,refs=r.sources,active=state.contributions.filter(c=>!c.withdrawn)
  // The signer resolves noticeEdition against its own registry. The sealed
  // delivery and signed access history must still use the original filename.
  const legacy=Object.hasOwn(value,'noticeEdition')
  if(legacy)assert(typeof value.noticeEdition==='string'&&value.noticeEdition.trim()&&value.noticeEdition!==p.guide&&
    /^[^/\\\x00-\x1f]+\.[pP][dD][fF]$/.test(p.guide)&&refs.every(s=>s.guide===null&&s.title===p.guide),
    'Expected the exact legacy filename on every null-guide subject and a distinct noticeEdition')
  assert.deepEqual(value,{sectorRevision:value.sectorRevision,noticeBasis:'delivery',noticeCitation:value.noticeCitation,
    ...(legacy?{noticeEdition:value.noticeEdition}:{})},
    'Use a citation-only delivery amendment')
  assert(p.edits.length===1&&['AREA','SECTOR'].includes(r.kind)&&value.noticeCitation&&
    active.length===1&&active[0].key==='rocksuite:'+p.sourceId+':'+r.id&&!active[0].markedReview&&!active[0].unverified&&
    isDeepStrictEqual(active[0].fields.sources,refs)&&refs.length&&new Set(refs.map(s=>s.subjectId)).size===refs.length&&
    refs.every(s=>uuid(s.subjectId)&&s.sourceId===p.sourceId&&s.kind==='file'&&!s.url&&(legacy||s.guide===p.guide)),
    'Expected one active delivered file with unchanged distinct subjects')
  const rules=r.information?.accessRules??[],rule=rules.find(x=>x.id===value.noticeCitation.ruleId)
  assert(rule&&rules.filter(x=>x.sourceId===p.sourceId).every(x=>x.evidenceIds?.length===2&&x.evidenceIds[1]===p.original),
    'Existing notice evidence differs from the approved original')
  const matches=rows?.filter(x=>x.id===r.id&&x.head===r.revision&&x.source===p.sourceId&&x.original===p.original&&
    hex(x.delivery)&&hex(x.current_delivery)&&x.guide===p.guide&&x.sector===p.plan.sectorId&&x.assessment===rule.evidenceIds?.[0])
  assert(matches?.length===1,'Missing or ambiguous sealed delivery or signed access assessment for this chapter and anchor')
}

function noticeDocument(state,p,value,document,rows){
  const r=state.record
  assert(document===p.original&&hex(document),'Missing or different authorized notice original')
  if(value.noticeBasis==='delivery')return deliveredNotice(state,p,value,rows)
  const matches=s=>s.sourceId===p.sourceId
  const refs=r.sources.filter(matches)
  const claims=state.contributions.filter(c=>!c.withdrawn&&c.fields.sources?.some(matches))
  const claim=claims[0],ref=refs[0]
  assert(refs.length===1&&ref.kind==='file'&&!ref.url&&ref.guide===p.guide&&uuid(ref.subjectId)&&
    (['AREA','SECTOR'].includes(r.kind)||ref.subjectId===value.subjectId)&&claims.length===1&&
    !claim.markedReview&&!claim.unverified&&isDeepStrictEqual(claim.fields.sources.filter(matches),refs),
    'Expected one active notice file contribution and exact subject')
  const ids=claim.claimIds
  assert(hex(ids[0])&&(
    claim.key==='guide_index:'+r.id&&(ids.length===1||ids.length===2&&ids[1]===document)||
    ids.length===4&&claim.key==='rockingest:edition:'+p.sourceId+':'+ids[2]&&ids[1]===document),
    'Missing or conflicting notice file contribution')
  for(const old of r.information?.accessRules??[])if(old.sourceId===p.sourceId)
    assert(old.evidenceIds?.length===2&&old.evidenceIds[1]===document,
      'Existing notice evidence differs from the approved original')
}

// Typed environmental testimony uses the owner's existing site-practice
// storage. Only the signed condition tag carries semantics, never the prose.
const environmentPrefix='rockingest:environment:'
function conditionRule(environment,basis){
  const {condition,text,sourceDate}=environment
  assert(['LOW_TIDE_ONLY','TIDE_DEPENDENT','OTHER'].includes(condition),'Unknown environmental condition')
  const id=environmentPrefix+basis.sourceId+':'+condition
  if(environment.remove===true){
    assert.deepEqual(environment,{condition,remove:true})
    return {id}
  }
  assert.deepEqual(environment,{condition,text,...(sourceDate!==undefined?{sourceDate}:{})})
  assert(typeof text==='string'&&text.trim()&&text===text.trim(),'Expected exact trimmed condition wording')
  return {id,rule:{id,kind:'SITE_PRACTICE',text,...basis,...(sourceDate!==undefined?{sourceDate}:{})}}
}

const passagePrefix='rockingest:passages:v1:'
function accessInformation(r,value,p,assessment,rock){
  const navIds=['rockingest:directions','rockingest:withheld']
  const before=r.information?.accessRules??[]
  const nav=before.filter(x=>navIds.includes(x.id))
  const basis={sourceId:p.sourceId,evidenceIds:[assessment,p.original]}
  if(Object.hasOwn(value,'accessRules')||Object.hasOwn(value,'navigation')||Object.hasOwn(value,'environment')){
    const reserved=id=>id.startsWith(environmentPrefix)
    const conditions=before.filter(x=>reserved(x.id))
    const rules=Object.hasOwn(value,'accessRules')?value.accessRules:before.filter(x=>!navIds.includes(x.id)&&!reserved(x.id))
    assert(Array.isArray(rules),'Expected complete access rule list')
    if(Object.hasOwn(value,'accessRules')){
      const passages=list=>list.filter(x=>x.id?.startsWith(passagePrefix))
      assert.deepEqual(passages(rules),passages(before),'Preserve passage decisions through independentAccess')
    }
    for(const rule of rules){
      assert(typeof rule.id==='string'&&rule.id===rule.id.trim()&&!navIds.includes(rule.id)&&!reserved(rule.id),
        'Use dedicated navigation and environment fields')
      const old=before.find(x=>x.id===rule.id)
      if(old&&JSON.stringify(sorted(old))===JSON.stringify(sorted(rule)))continue
      assert.equal(rule.sourceId,p.sourceId,'Wrong access source')
      assert.deepEqual(rule.evidenceIds,basis.evidenceIds,'Missing assessment and original')
      assert(rule.kind!=='CAPACITY_LIMIT'||rule.capacity,'Missing typed capacity')
    }
    if(rock)for(const old of before){
      if(!reserved(old.id)&&!navIds.includes(old.id)&&old.sourceId!==p.sourceId)
        assert(rules.some(x=>x.id===old.id&&digestValue(x)===digestValue(old)),'Preserve other access sources')
    }
    const accessRules=[...rules]
    if(Object.hasOwn(value,'environment')){
      const {id,rule}=conditionRule(value.environment,basis)
      const index=conditions.findIndex(x=>x.id===id)
      if(index!==-1){
        assert(conditions[index].kind==='SITE_PRACTICE'&&conditions[index].sourceId===p.sourceId&&
          conditions[index].evidenceIds?.[1]===p.original,'Conflicting condition provenance')
        conditions.splice(index,1,...(rule?[rule]:[]))
      }else{
        assert(rule,'No matching condition to remove')
        conditions.push(rule)
      }
    }
    accessRules.push(...conditions)
    if(Object.hasOwn(value,'navigation')){
      const {status,text}=value.navigation
      if(status==='clear')assert.deepEqual(value.navigation,{status})
      else{
        assert.deepEqual(value.navigation,{status,text})
        assert(['directions','withheld'].includes(status)&&typeof text==='string'&&text.trim(),'Expected directions or reason')
        accessRules.push({id:'rockingest:'+status,kind:'SITE_PRACTICE',text,...basis})
      }
    }else accessRules.push(...nav)
    if(JSON.stringify(sorted(before))!==JSON.stringify(sorted(accessRules)))
      return {schemaVersion:1,...r.information,accessRules}
  }
}

// The original contribution and its seal stay immutable. The role is an
// evidence reference to this signed decision, never parsed from source prose.
function hintPatch(graph,state,p,value,assessment,sector,rows){
  const r=state.record,{role,text,subjectId,sectorRevision,parentRevision}=value
  assert(['PROBLEM','ROUTE','PITCH'].includes(r.kind)&&!r.generated&&!state.routeHistory&&
    !state.createdByHuman&&!r.verification&&!r.sourceResolution?.unresolved.length&&
    !state.corrections.sources&&!state.corrections.parentId,'Protected climb')
  const parent=available(graph.get(r.parentId))
  assert(parent.revision===parentRevision&&r.climb?.sectorId===sector.id&&
    (parent.id===sector.id&&!r.climb.rockId||
    ['CLIFF','BOULDER'].includes(parent.kind)&&parent.id===r.climb.rockId&&parent.parentId===sector.id),
    'Stale or mismatched physical parent')
  const active=state.contributions.filter(c=>!c.withdrawn),claim=active[0]
  assert(active.length===1&&claim.key==='rocksuite:'+p.sourceId+':'+r.id&&!claim.unverified&&
    !claim.markedReview&&!claim.assertedFields&&claim.fields.climb?.locationHint&&
    !claim.fields.climb.locationHint.inheritedFrom,'Expected one original climb note')
  const source=claim.fields.sources[0]
  assert(uuid(subjectId)&&claim.fields.sources.length===1&&source.kind==='file'&&source.subjectId===subjectId&&
    source.guide===p.guide&&source.sourceId===p.sourceId&&digestValue(r.sources)===digestValue(claim.fields.sources),
    'Wrong hint source or subject')
  const witnesses=rows.filter(x=>x.field==='hintSource'),w=witnesses[0],x=w?.entry
  assert(witnesses.length===1&&w.id===r.id&&w.head===r.revision&&w.source===p.sourceId&&
    hex(w.delivery)&&uuid(w.document)&&w.digest===p.original&&x?.id===r.id&&x.revision===claim.revision&&
    !x.unverified&&!x.assertedFields&&x.evidenceIds?.length&&digestValue(x.evidenceIds)===digestValue(claim.claimIds)&&
    digestValue(x.fields)===digestValue(claim.fields),'No matching current sealed climb delivery')
  assert.deepEqual(r.climb,state.corrections.climb??claim.fields.climb,'Unresolved location testimony')
  assert(rows.filter(x=>x.field==='climb').every(x=>x.binding===p.sourceId+':'+p.original),'Protected climb correction')
  assert(['HISTORICAL_APPROACH','APPROXIMATE_LOCATION','VERIFIED_NAVIGATION','CLEAR'].includes(role),'Unknown hint role')
  assert.deepEqual(value,{sectorRevision,parentRevision,subjectId,role,...(role==='CLEAR'?{}:{text})})
  const climb={...r.climb}
  if(role==='CLEAR'){
    assert(climb.locationHint,'Already cleared')
    delete climb.locationHint
  }else{
    assert(typeof text==='string'&&text.trim()===text&&text.length>0&&text.length<=4000,'Expected trimmed hint text')
    climb.locationHint={description:text,evidenceIds:[assessment,p.original,
      ['rockingest','hint','v1',role,p.sourceId,subjectId,p.request].join(':')]}
  }
  return {climb}
}

// A service may add a notice to the accepted area or annotate an existing
// parking without acting on a delivery. Bind the same read set at inspection,
// projection, rehearsal and commit. No draft values or actor identities leave SQL.
export const accessScopeSQL=`WITH RECURSIVE target AS (
 SELECT id,revision,state,state#>>'{record,kind}' kind,state#>>'{record,parentId}' parent
 FROM climbing.records WHERE id=$1 AND state#>>'{record,visibility}'='PUBLIC'
 AND state#>>'{record,kind}' IN ('AREA','PARKING')
), affected(id) AS (
 SELECT record_id FROM climbing.read_dependencies WHERE target_id=$1
 UNION SELECT d.record_id FROM climbing.read_dependencies d JOIN affected a ON d.target_id=a.id
), needed(id) AS (
 SELECT id FROM target UNION SELECT id FROM affected UNION SELECT $2::text UNION SELECT parent FROM target
 UNION SELECT jsonb_array_elements_text(state#>'{record,sectorIds}') FROM target
 UNION SELECT a.state#>>'{record,parentId}' FROM target t JOIN climbing.records a ON a.id=t.parent
   WHERE t.kind='PARKING' AND a.state#>>'{record,parentId}' IS NOT NULL
), places AS (
 SELECT r.id,r.revision,r.state#>>'{record,kind}' kind,r.state#>>'{record,parentId}' parent,
 r.state#>>'{record,stage}' stage,r.state#>>'{record,visibility}' visibility,
 CASE WHEN ((r.id=$1 AND r.state#>>'{record,kind}'='AREA')
         OR (r.state#>>'{record,kind}'='SECTOR' AND r.state#>>'{record,parentId}'=$1))
   AND r.state#>>'{record,visibility}'='PUBLIC' AND r.state#>>'{record,stage}' NOT IN ('ARCHIVED','BUSTED')
   AND NOT (r.state->'record') ? 'obsolete'
   THEN jsonb_build_object(
     'descriptionSha256',encode(sha256(convert_to(r.state#>>'{record,description}','UTF8')),'hex'),
     'paragraphs',cardinality(regexp_split_to_array(r.state#>>'{record,description}',
       chr(10)||'[ '||chr(9)||chr(13)||chr(10)||']*'||chr(10))),
     'cited',EXISTS(SELECT FROM jsonb_array_elements(r.state#>'{record,sources}') s
       JOIN origin o ON o.source::text=s->>'sourceId'),
     'directions',EXISTS(SELECT FROM jsonb_array_elements(r.state#>'{record,information,accessRules}') a
       WHERE a->>'id'='rockingest:directions')) END legacy,
 CASE WHEN r.state ?| ARRAY['reviewHold','pendingCompletion'] OR r.state#>>'{record,review}' IN ('PENDING','MARKED_PENDING')
   OR r.state->'record' ? 'obsolete' THEN 'HOLD' WHEN r.state ? 'pendingCorrections' THEN 'PROTECTED_DRAFT'
   WHEN r.state ? 'pendingUpdate' THEN 'PENDING_OVERLAY' ELSE 'UNCHANGED' END status
 FROM needed n JOIN climbing.records r ON r.id=n.id
), context AS (
 SELECT * FROM places WHERE id<>$1
), origin AS (
 SELECT c.revision,d.payload_sha256 digest,d.source_id source,d.payload->>'sourceSha256' original,
 d.payload#>>'{assembly,id}' assembly,
 t.kind='PARKING' AND (NOT (d.payload->'assembly') ? 'humanReview' OR EXISTS (
   SELECT FROM climbing.changes z WHERE z.record_id=t.id AND z.revision BETWEEN c.revision AND t.revision
   AND z.operation='MEDIA')) AS "sharedOnly"
 FROM target t JOIN climbing.changes c ON c.record_id=t.id AND c.revision>t.revision-512
 JOIN climbing.climb_deliveries d ON d.idempotency_key=c.mutation_id
 JOIN climbing.climb_heads h ON h.revision_id=d.revision_id AND h.climb_id=d.climb_id
   AND h.source_id=d.source_id AND h.operation='UPSERT'
 CROSS JOIN LATERAL jsonb_array_elements(d.payload->'records') f
 CROSS JOIN LATERAL (SELECT CASE WHEN t.kind='AREA' THEN t.state#>'{pendingUpdate,contribution}'
   ELSE (SELECT v FROM jsonb_array_elements(t.state->'contributions') v
     WHERE v->>'key'='rocksuite:'||d.source_id||':'||t.id AND v->>'withdrawn'='false' LIMIT 1) END claim) x
 WHERE c.actor='service:rockingest' AND c.operation='CLIMB_DELIVERY'
 AND d.payload->>'contract'='rocksuite.source-contribution.v2' AND d.payload->>'operation'='UPSERT'
 AND d.payload->>'sourceId'=d.source_id::text AND d.payload->>'idempotencyKey'=c.mutation_id::text
 AND jsonb_array_length(d.payload->'sources')=1 AND d.payload#>>'{sources,0,sha256}'=d.payload->>'sourceSha256'
 AND d.payload#>>'{sources,0,sourceDocumentId}'=d.payload->>'sourceDocumentId'
 AND d.proof->>'contract'='rocksuite.climb-seal.v1' AND d.proof->>'assemblyId'=c.decision_id
 AND d.proof->>'idempotencyKey'=c.mutation_id::text AND d.proof->>'payloadSha256'=d.payload_sha256
 AND d.proof->>'dependencySha256'=d.payload#>>'{assembly,dependencySha256}'
 AND d.proof->>'evidenceSha256' ~ '^[0-9a-f]{64}$'
 AND d.payload#>>'{assembly,id}'=c.decision_id AND (d.payload#>>'{assembly,humanReview}'='REQUIRED'
      OR (t.kind='PARKING' AND NOT (d.payload->'assembly') ? 'humanReview'
          AND f->'revision'=claim->'revision' AND jsonb_array_length(t.state#>'{record,sectorIds}')>1))
 AND d.payload#>>'{assembly,recipe}'='rocksuite-climb-assembly-v5-complete-only'
 AND d.payload#>>'{assembly,rulesVersion}'='6' AND jsonb_array_length(d.payload->'approvals')>0
 AND NOT EXISTS (SELECT FROM jsonb_array_elements(d.payload->'approvals') a WHERE a->>'kind' IS DISTINCT FROM 'SYSTEM')
 AND f->>'id'=t.id AND f->'fields'=claim->'fields' AND f#>>'{fields,kind}'=t.kind
 AND claim->>'key'='rocksuite:'||d.source_id||':'||t.id AND claim->>'withdrawn'='false'
 AND NOT claim ? 'markedReview' AND claim->'claimIds'=f->'evidenceIds' AND jsonb_array_length(f->'evidenceIds')>0
 AND ((t.kind='AREA' AND t.state#>>'{pendingUpdate,requestId}'=c.decision_id AND claim->'revision'=f->'revision'
       AND NOT (claim->'fields') ? 'information')
   OR (t.kind='PARKING' AND NOT t.state ? 'pendingUpdate' AND c.state->'contributions' @> jsonb_build_array(claim)))
 AND (SELECT count(*)=t.revision-c.revision+1 AND bool_and(coalesce(
    (e.revision<>t.revision OR e.state=t.state)
    AND NOT e.state ?| ARRAY['pendingCorrections','reviewHold','confirmations','pendingCompletion','beforeArchiveStage']
    AND e.state->'pendingUpdate' IS NOT DISTINCT FROM t.state->'pendingUpdate'
    AND (e.revision=c.revision OR
      -- A provider refresh can materialize the identical membership as a
      -- derivation. Prove the entire transition, including the previous set.
      (t.kind='PARKING' AND e.actor='service:media:ROCKDEV' AND e.operation='MEDIA'
       AND e.decision_id ~ '^provider:[0-9a-f]{64}$' AND EXISTS (
         SELECT FROM climbing.changes prev WHERE prev.record_id=t.id AND prev.revision=e.revision-1
         AND prev.state#>'{corrections,sectorIds}'=prev.state#>'{record,sectorIds}'
         AND e.state#>'{derivations,sectorIds}'=e.state#>'{record,sectorIds}'
         AND NOT (e.state->'corrections') ? 'sectorIds'
         AND ARRAY(SELECT jsonb_array_elements_text(prev.state#>'{record,sectorIds}') ORDER BY 1)
            =ARRAY(SELECT jsonb_array_elements_text(e.state#>'{record,sectorIds}') ORDER BY 1)
         AND (prev.state #- '{record,revision}' #- '{record,sectorIds}' #- '{corrections,sectorIds}')
            =(e.state #- '{record,revision}' #- '{record,sectorIds}' #- '{derivations,sectorIds}')))
      OR (e.actor,e.operation,m.request->>'operation') IN (
       ('service:rockexplorer:outline-reconciler','EDIT','RECONCILE_OUTLINES'),
       ('service:rockexplorer:guide-map-scope','SOURCE_WITHDRAWAL','REPAIR_GUIDE_MAP_SCOPE'),
       ('service:rockexplorer:retire-legacy-inputs','SOURCE_WITHDRAWAL','RETIRE_LEGACY_INPUTS'),
       ('service:rockexplorer:guide-access-review','SOURCE_WITHDRAWAL','REPLACE_LEGACY_GUIDE_ACCESS'),
       ('service:rockexplorer:guide-parking-reset','EDIT','RESTORE_PRINTED_PARKING_POINTS'))
      OR (e.actor='service:rockingest' AND e.operation='EDIT' AND m.request#>>'{grant,kind}'='SERVICE'
          AND m.request#>>'{grant,id}'=e.decision_id AND m.request#>>'{grant,manifest}'=m.request_sha256
          AND m.request#>>'{p,plan,actions,0,recordId}'=t.id
          AND ((m.request#>>'{p,plan,subject}'='placeAccess' AND m.request#>>'{p,edits,0,field}'='independentAccess')
            OR (t.kind='AREA' AND m.request#>>'{p,plan,subject}'='cartography'
              AND m.request#>>'{p,edits,0,field}'='cartography'
              AND m.request#>>'{p,edits,0,value,independentArea,id}'=t.id
              AND m.request#>>'{p,edits,0,value,independentArea,revision}'=(e.revision-1)::text
              AND m.request#>>'{p,original}'=d.payload->>'sourceSha256'
              AND m.request#>>'{p,sourceId}'=d.source_id::text
              AND m.request#>>'{p,request}'=e.mutation_id::text
              AND m.request#>>'{p,contract}'='rockingest.guide-revision.v1'
              AND jsonb_array_length(m.request#>'{p,edits}')=1)))),false))
   FROM climbing.changes e LEFT JOIN climbing.mutations m ON m.actor=e.actor AND m.mutation_id=e.mutation_id
   WHERE e.record_id=t.id AND e.revision BETWEEN c.revision AND t.revision)
)
SELECT jsonb_build_object('id',t.id,'revision',t.revision,'kind',t.kind,'parent',t.parent,'anchor',$2::text,
 'legacy',(SELECT legacy FROM places WHERE id=t.id),
 'links',t.state#>'{record,sectorIds}','pending',t.state ? 'pendingUpdate',
 'origin',(SELECT CASE WHEN count(*)=1 THEN jsonb_agg(CASE WHEN o."sharedOnly" THEN to_jsonb(o)
    ELSE to_jsonb(o)-'sharedOnly' END)->0 END FROM origin o),
 'dependencies',(SELECT jsonb_agg(to_jsonb(c)-'visibility' ORDER BY id) FROM context c)) scope
 FROM target t WHERE (SELECT count(*) FROM context) BETWEEN 1 AND 2048
 AND NOT EXISTS(SELECT FROM context WHERE visibility IS DISTINCT FROM 'PUBLIC')
 AND NOT EXISTS(SELECT FROM needed n LEFT JOIN climbing.records r ON r.id=n.id WHERE r.id IS NULL)`

// A registered capture is a second witness, not a document from the delivery.
// Trace the entire uninterrupted run of this text, including superseded
// publications. Only the latest delivery must still be the active head.
export const webPassageSQL=`WITH target AS (
 SELECT id,revision,state,state#>>'{record,description}' prose FROM climbing.records
 WHERE id=$1 AND state#>>'{record,kind}'='AREA' AND 'PUBLIC'=ANY(climbing.record_audiences(id))
), events AS (
 SELECT c.*,t.revision head,t.prose,lag(c.state) OVER (ORDER BY c.revision) prior
 FROM target t JOIN climbing.changes c ON c.record_id=t.id AND c.revision BETWEEN t.revision-511 AND t.revision
), run AS (
 SELECT * FROM events WHERE revision>coalesce((SELECT max(revision) FROM events
   WHERE state#>>'{record,description}' IS DISTINCT FROM prose),0)
), deliveries AS (
 SELECT e.revision,d.source_id source,(h.operation='UPSERT' AND h.revision=d.revision AND e.record_id=ANY(h.context_ids)) active,
 jsonb_build_object('revision',e.revision,'assembly',e.decision_id,'digest',d.payload_sha256,
   'documents',d.payload->'sources','revisionId',d.revision_id,'evidence',d.proof->>'evidenceSha256') publication
 FROM run e JOIN climbing.climb_deliveries d ON d.idempotency_key=e.mutation_id
 LEFT JOIN climbing.climb_heads h ON h.climb_id=d.climb_id AND h.revision_id=d.revision_id AND h.source_id=d.source_id
 CROSS JOIN LATERAL jsonb_array_elements(d.payload->'records') f
 CROSS JOIN LATERAL jsonb_array_elements(e.state->'contributions') claim
 WHERE e.actor='service:rockingest' AND e.operation IN ('CREATE','CLIMB_DELIVERY')
 AND d.payload->>'contract'='rocksuite.source-contribution.v2' AND d.payload->>'operation'='UPSERT'
 AND d.payload->>'sourceId'=d.source_id::text AND d.payload->>'idempotencyKey'=e.mutation_id::text
 AND d.payload->>'revision'=d.revision::text AND d.payload->>'revisionId'=d.revision_id::text AND d.payload->>'climbId'=d.climb_id
 AND d.receipt->>'contract'='rocksuite.climb-receipt.v1' AND d.receipt->>'payloadSha256'=d.payload_sha256
 AND d.receipt->>'idempotencyKey'=e.mutation_id::text AND d.receipt->>'revisionId'=d.revision_id::text
 AND d.receipt->>'operation'='UPSERT' AND d.receipt->>'climbId'=d.climb_id
 AND d.payload#>>'{sources,0,sha256}'=d.payload->>'sourceSha256'
 AND d.payload#>>'{sources,0,sourceDocumentId}'=d.payload->>'sourceDocumentId'
 AND d.proof->>'contract'='rocksuite.climb-seal.v1' AND d.proof->>'payloadSha256'=d.payload_sha256
 AND d.proof->>'assemblyId'=e.decision_id AND d.payload#>>'{assembly,id}'=e.decision_id
 AND d.proof->>'idempotencyKey'=e.mutation_id::text AND d.proof->>'evidenceSha256' ~ '^[0-9a-f]{64}$'
 AND d.proof->>'dependencySha256'=d.payload#>>'{assembly,dependencySha256}'
 AND coalesce(d.payload#>>'{assembly,humanReview}','NONE')='NONE'
 AND jsonb_array_length(d.payload->'approvals')>0
 AND NOT EXISTS (SELECT FROM jsonb_array_elements(d.payload->'approvals') a WHERE a->>'kind' IS DISTINCT FROM 'SYSTEM')
 AND claim->>'key'='rocksuite:'||d.source_id||':'||e.record_id AND claim->>'withdrawn'='false'
 AND NOT claim ?| ARRAY['markedReview','unverified','assertedFields'] AND claim->'fields'=f->'fields'
 AND claim->'claimIds'=f->'evidenceIds' AND jsonb_array_length(f->'evidenceIds')>0 AND claim->'revision'=f->'revision'
 AND claim->'publicationDate' IS NOT DISTINCT FROM f->'publicationDate'
 AND f->>'id'=e.record_id AND NOT f ?| ARRAY['referenceRevision','assertedFields','unverified']
 AND f#>>'{fields,kind}'='AREA' AND f#>>'{fields,description}'=e.prose
 AND f#>'{fields,sources}'=e.state#>'{record,sources}' AND jsonb_array_length(f#>'{fields,sources}')>0
 AND NOT EXISTS (SELECT FROM jsonb_array_elements(f#>'{fields,sources}') s
   WHERE s->>'kind' IS DISTINCT FROM 'web' OR s->>'sourceId' IS DISTINCT FROM d.source_id::text)
 AND (SELECT count(*)=1 FROM jsonb_array_elements(e.state->'contributions') v WHERE v->>'withdrawn'='false')
), audit AS (
 SELECT count(*)=max(e.head)-min(e.revision)+1
 AND count(*)=count(DISTINCT e.revision)
 AND min(e.revision)=coalesce((SELECT max(revision) FROM events WHERE state#>>'{record,description}' IS DISTINCT FROM prose),0)+1
 AND min(e.revision)=min(d.revision) AND count(DISTINCT d.source)=1
 AND count(*) FILTER(WHERE d.active)=1 AND max(d.revision) FILTER(WHERE d.active)=max(d.revision)
 AND bool_and(coalesce(
   e.state#>>'{record,revision}'=e.revision::text AND (e.revision<>e.head OR e.state=t.state)
   AND e.state#>>'{record,kind}'='AREA' AND e.state#>>'{record,visibility}'='PUBLIC'
   AND e.state#>>'{record,stage}' NOT IN ('ARCHIVED','BUSTED') AND NOT (e.state->'record') ? 'obsolete'
   AND coalesce(e.state#>>'{record,review}','ACCEPTED')='ACCEPTED'
   AND e.state->'createdByHuman'='false'::jsonb AND NOT e.state ?| ARRAY['pendingUpdate','pendingCorrections',
     'reviewHold','confirmations','pendingCompletion','beforeArchiveStage']
   AND NOT (e.state->'corrections') ?| ARRAY['description','sources']
   AND coalesce(e.state#>'{record,sourceResolution,unresolved}','[]')='[]'::jsonb
   AND coalesce(e.state#>'{record,verification,unverified}','[]')='[]'::jsonb
   AND (d.revision IS NOT NULL OR (e.state->'contributions'=e.prior->'contributions'
     AND e.state#>'{record,sources}'=e.prior#>'{record,sources}' AND (
       (e.actor='service:rockexplorer:outline-reconciler' AND e.operation='EDIT'
         AND e.decision_id='outline-reconciler:v1' AND m.request->>'operation'='RECONCILE_OUTLINES'
         AND m.response->>'mutationId'=e.mutation_id::text AND (m.request->'records') ? e.record_id
         AND e.state->'corrections'=e.prior->'corrections')
       OR (e.actor='service:rockingest' AND e.operation='EDIT' AND m.request#>>'{grant,id}'=e.decision_id
         AND m.request#>>'{grant,kind}'='SERVICE' AND m.request#>>'{grant,manifest}'=m.request_sha256
         AND m.request#>>'{grant,original}'=m.request#>>'{p,original}'
         AND m.response->>'payloadSha256'=m.request_sha256 AND m.response->>'complete'='true'
         AND m.request#>>'{p,contract}'='rockingest.guide-revision.v1' AND m.request#>>'{p,request}'=e.mutation_id::text
         AND m.request#>>'{p,plan,subject}'='placeAccess' AND m.request#>>'{p,edits,0,field}'='independentAccess'
         AND m.request#>>'{p,plan,actions,0,recordId}'=e.record_id
         AND m.request#>>'{p,plan,actions,0,revision}'=(e.revision-1)::text
         AND m.request#>>'{p,edits,0,value,webPassage,delivery,source}'=m.request#>>'{p,sourceId}'
         AND m.request#>>'{p,edits,0,value,withholdPassages,areaId}'=e.record_id
         AND m.request#>>'{p,edits,0,value,webPassage,document}'=m.request#>>'{p,original}')))),false)) ok
 FROM run e CROSS JOIN target t LEFT JOIN deliveries d ON d.revision=e.revision
 LEFT JOIN climbing.mutations m ON m.actor=e.actor AND m.mutation_id=e.mutation_id
)
SELECT jsonb_build_object('source',d.source,'digest',d.publication->>'digest',
 'publications',(SELECT jsonb_agg(publication ORDER BY revision) FROM deliveries),
 'subjects',t.state#>'{record,sources}','revision',t.revision,
 'descriptionSha256',encode(sha256(convert_to(t.prose,'UTF8')),'hex')) origin,t.prose
 FROM target t CROSS JOIN deliveries d CROSS JOIN audit WHERE d.active AND audit.ok`

// Optional, single public child only. A retired contribution identifies a
// subject, never the prose. The audited correction supplies the exact words.
// The private hash inputs below stay inside projection and the locked owner.
export const passageSourceSQL=`WITH child AS (
 SELECT id,revision,state,state#>>'{record,description}' prose FROM climbing.records
 WHERE id=$1 AND state#>>'{record,parentId}'=$2 AND state#>>'{record,kind}'='SECTOR'
 AND state#>>'{record,visibility}'='PUBLIC' AND state#>>'{record,stage}' NOT IN ('ARCHIVED','BUSTED')
 AND 'PUBLIC'=ANY(climbing.record_audiences(id))
), events AS (
 SELECT r.id,r.revision head,r.prose,c.revision,c.state,c.actor,c.operation,c.mutation_id,c.decision_id,
 lag(c.state) OVER (ORDER BY c.revision) prior
 FROM child r JOIN climbing.changes c ON c.record_id=r.id AND c.revision BETWEEN r.revision-511 AND r.revision
), descriptions AS (
 SELECT e.*,m.request,m.request_sha256,x,x#>>'{paired,source}' original
 FROM events e JOIN climbing.mutations m USING(actor,mutation_id)
 CROSS JOIN LATERAL jsonb_array_elements(m.request->'sources') x
 WHERE e.actor='service:rockexplorer:guide-description' AND e.operation='EDIT'
 AND m.request->>'operation'='GUIDE_DESCRIPTION' AND e.decision_id='guide-description:'||(m.request->>'planDigest')
 AND m.request->>'planDigest' ~ '^[0-9a-f]{64}$' AND m.response->>'hash'=m.request_sha256
 AND m.response->>'mutationId'=e.mutation_id::text AND m.response->'records' ? e.id
 AND x->>'id'=e.id AND (SELECT count(*)=1 FROM jsonb_array_elements(m.request->'sources') s WHERE s->>'id'=e.id)
 AND x->>'kind'='SECTOR' AND x->>'revision'=(e.revision-1)::text AND x->>'description'=e.prose
 AND x->>'source' ~ '^[0-9a-f]{64}$' AND x#>>'{paired,source}' ~ '^[0-9a-f]{64}$'
 AND x#>>'{paired,job}' ~ '^[0-9a-f]{64}$' AND length(x#>>'{paired,chapter}') BETWEEN 1 AND 500
 AND jsonb_array_length(x#>'{paired,readings}')=2 AND x#>>'{paired,readings,0}' ~ '^[0-9a-f]{64}$'
 AND x#>>'{paired,readings,1}' ~ '^[0-9a-f]{64}$' AND x#>>'{paired,readings,0}'<>x#>>'{paired,readings,1}'
 AND e.prior#>>'{record,revision}'=(e.revision-1)::text AND e.prior#>>'{record,description}'=''
 AND NOT (e.prior->'corrections') ? 'description' AND e.state#>>'{corrections,description}'=e.prose
 AND e.prior#-'{record,revision}'#-'{record,description}'=e.state#-'{record,revision}'#-'{record,description}'#-'{corrections,description}'
), subjects AS (
 SELECT e.*,claim,ref FROM descriptions e CROSS JOIN LATERAL jsonb_array_elements(e.state->'contributions') claim
 CROSS JOIN LATERAL jsonb_array_elements(claim#>'{fields,sources}') ref
 WHERE claim->>'key'='climbing_ingest:'||(ref->>'sourceId')||':'||(ref->>'subjectId')
 AND claim#>>'{fields,kind}'='SECTOR' AND jsonb_array_length(claim#>'{fields,sources}')=1
 AND NOT claim ?| ARRAY['markedReview','unverified'] AND jsonb_array_length(claim->'claimIds') BETWEEN 1 AND 1024
), legacy AS (
 SELECT e.revision,e.id,e.original,ref->>'sourceId' source,ref->>'subjectId' subject,
 d.document,d.deliveries,e.request_sha256 evidence,e.x#>>'{paired,chapter}' chapter,
 jsonb_build_object('request',e.request,'before',e.prior,'after',e.state) inputs
 FROM subjects e CROSS JOIN LATERAL (
   SELECT f.fact#>>'{citation,sourceDocumentId}' document,
     jsonb_agg(DISTINCT d.payload_sha256 ORDER BY d.payload_sha256) deliveries
   FROM climbing.current_source_facts f JOIN climbing.source_deliveries d ON d.id=f.delivery_id
   WHERE f.source_system='CLIMBING_INGEST' AND f.source_id=CASE WHEN ref->>'sourceId'
     ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN (ref->>'sourceId')::uuid END
   AND f.source_subject_id=ref->>'subjectId' AND claim->'claimIds' ? f.revision_id::text
   AND f.fact->>'operation'='upsert' AND f.fact->'uncertain'='false'::jsonb AND f.fact->>'subjectKind'='sector'
   AND f.fact->>'sourceSubjectId'=ref->>'subjectId' AND f.fact->>'revisionId'=f.revision_id::text
   AND d.actor='service:rockingest' AND d.authority='SYSTEM' AND d.source_system=f.source_system AND d.source_id=f.source_id
   AND d.payload->>'contract'='rockingest.approved-facts.v2' AND d.payload->>'sourceId'=d.source_id::text
   AND d.payload->>'sourceSystem'=d.source_system AND d.payload->>'sourceSha256'=e.original
   AND d.payload->>'sourceDocumentId'=f.fact#>>'{citation,sourceDocumentId}'
   AND d.payload->>'idempotencyKey'=d.idempotency_key::text AND d.payload->'facts' @> jsonb_build_array(f.fact)
   AND d.receipt->>'contract'='catalog.approved-delivery.receipt.v2' AND d.receipt->>'id'=d.id::text
   AND d.receipt->>'payloadSha256'=d.payload_sha256 AND d.receipt->>'idempotencyKey'=d.idempotency_key::text
   AND d.receipt->'revisionIds' ? f.revision_id::text AND d.proof->>'evidenceSha256' ~ '^[0-9a-f]{64}$'
   AND d.proof->'sources'=jsonb_build_array(jsonb_build_object('sourceDocumentId',d.payload->>'sourceDocumentId','sha256',e.original))
   GROUP BY 1
 ) d
), delivered AS (
 SELECT e.revision,e.id,d.payload->>'sourceSha256' original,d.source_id::text source,ref->>'subjectId' subject,
 d.payload->>'sourceDocumentId' document,jsonb_build_array(d.payload_sha256) deliveries,d.payload_sha256 evidence,
 ref->>'guide' chapter,NULL::jsonb inputs
 FROM events e JOIN climbing.climb_deliveries d ON d.idempotency_key=e.mutation_id
 JOIN climbing.climb_heads h ON h.revision_id=d.revision_id AND h.climb_id=d.climb_id AND h.source_id=d.source_id
 CROSS JOIN LATERAL jsonb_array_elements(d.payload->'records') f
 CROSS JOIN LATERAL jsonb_array_elements(e.state->'contributions') claim
 CROSS JOIN LATERAL jsonb_array_elements(claim#>'{fields,sources}') ref
 WHERE e.actor='service:rockingest' AND e.operation='CLIMB_DELIVERY' AND h.operation='UPSERT' AND e.id=ANY(h.context_ids)
 AND (e.revision=1 OR (e.prior#>>'{record,revision}'=(e.revision-1)::text
   AND e.prior#>>'{record,description}'<>e.prose
   AND NOT (e.prior->'corrections') ?| ARRAY['sources','description']))
 AND NOT (e.state->'corrections') ? 'description'
 AND d.payload->>'contract'='rocksuite.source-contribution.v2' AND d.payload->>'operation'='UPSERT'
 AND d.payload->>'idempotencyKey'=e.mutation_id::text AND d.payload->>'revisionId'=h.revision_id::text
 AND d.payload->>'revision'=h.revision::text AND d.payload->>'sourceId'=d.source_id::text
 AND d.payload->>'climbId'=d.climb_id::text AND jsonb_array_length(d.payload->'sources')=1
 AND d.receipt->>'contract'='rocksuite.climb-receipt.v1' AND d.receipt->>'payloadSha256'=d.payload_sha256
 AND d.receipt->>'idempotencyKey'=e.mutation_id::text AND d.receipt->>'revisionId'=h.revision_id::text
 AND d.receipt->>'operation'='UPSERT' AND d.receipt->>'climbId'=h.climb_id
 AND d.payload#>>'{sources,0,sha256}'=d.payload->>'sourceSha256'
 AND d.payload#>>'{sources,0,sourceDocumentId}'=d.payload->>'sourceDocumentId'
 AND d.proof->>'contract'='rocksuite.climb-seal.v1' AND d.proof->>'payloadSha256'=d.payload_sha256
 AND d.proof->>'assemblyId'=e.decision_id AND d.payload#>>'{assembly,id}'=e.decision_id
 AND d.proof->>'idempotencyKey'=e.mutation_id::text AND d.proof->>'evidenceSha256' ~ '^[0-9a-f]{64}$'
 AND d.proof->>'dependencySha256'=d.payload#>>'{assembly,dependencySha256}'
 AND jsonb_array_length(d.payload->'approvals')>0
 AND NOT EXISTS (SELECT FROM jsonb_array_elements(d.payload->'approvals') a WHERE a->>'kind' IS DISTINCT FROM 'SYSTEM')
 AND claim->>'key'='rocksuite:'||d.source_id||':'||e.id AND claim->>'withdrawn'='false'
 AND NOT claim ?| ARRAY['markedReview','unverified'] AND claim->'fields'=f->'fields'
 AND claim->'claimIds'=f->'evidenceIds' AND jsonb_array_length(f->'evidenceIds')>0 AND claim->'revision'=f->'revision'
 AND f->>'id'=e.id AND NOT f ? 'referenceRevision' AND f#>>'{fields,kind}'='SECTOR' AND f#>>'{fields,description}'=e.prose
 AND (NOT claim ? 'assertedFields' OR claim->'assertedFields' ? 'description')
 AND claim->'assertedFields' IS NOT DISTINCT FROM f->'assertedFields'
 AND ref->>'sourceId'=d.source_id::text AND ref->>'kind'='file' AND ref->>'url' IS NULL
 AND claim#>'{fields,sources}'=e.state#>'{record,sources}' AND jsonb_array_length(claim#>'{fields,sources}')=1
 AND NOT EXISTS (SELECT FROM jsonb_array_elements(e.state->'contributions') other
   WHERE other->>'withdrawn'='false' AND other->>'key'<>claim->>'key')
), candidates AS (
 SELECT * FROM legacy UNION ALL SELECT * FROM delivered
), proof AS (
 SELECT c.*,r.revision head,r.prose,r.state#>'{record,sources}' refs,
 EXISTS (SELECT FROM (
    SELECT payload->>'sourceDocumentId' doc,payload->>'sourceSha256' digest FROM climbing.source_deliveries
      WHERE source_system='CLIMBING_INGEST' AND source_id=c.source::uuid
    UNION ALL SELECT payload->>'sourceDocumentId',payload->>'sourceSha256' FROM climbing.climb_deliveries
      WHERE source_id=c.source::uuid
   ) docs WHERE (doc=c.document AND digest IS DISTINCT FROM c.original)
     OR (digest=c.original AND doc IS DISTINCT FROM c.document)) conflict,
 (SELECT count(*)=r.revision-c.revision+1 AND bool_and((
    e.state#>>'{record,description}'=r.prose AND e.state#>>'{record,parentId}'=$2
    AND e.state#>>'{record,visibility}'='PUBLIC' AND e.state#>>'{record,kind}'='SECTOR'
    AND e.state#>>'{record,revision}'=e.revision::text AND (e.revision<>r.revision OR e.state=r.state)
    AND e.state#>>'{record,stage}' NOT IN ('ARCHIVED','BUSTED') AND NOT (e.state->'record') ? 'obsolete'
    AND coalesce(e.state#>>'{record,review}','ACCEPTED')='ACCEPTED'
    AND e.state->'createdByHuman'='false'::jsonb AND NOT e.state ?| ARRAY['pendingUpdate','pendingCorrections',
      'reviewHold','confirmations','pendingCompletion','beforeArchiveStage']
    AND NOT (e.state->'corrections') ? 'sources'
    AND coalesce(e.state#>'{record,sourceResolution,unresolved}','[]')='[]'::jsonb
    AND coalesce(e.state#>'{record,verification,unverified}','[]')='[]'::jsonb
    AND (e.revision=c.revision OR (
      e.state#>'{record,description}'=e.prior#>'{record,description}'
      AND e.state#>'{corrections,description}' IS NOT DISTINCT FROM e.prior#>'{corrections,description}'
      AND ((e.actor='service:rockexplorer:outline-reconciler' AND e.operation='EDIT'
        AND e.decision_id='outline-reconciler:v1' AND m.request->>'operation'='RECONCILE_OUTLINES'
        AND e.state->'contributions'=e.prior->'contributions' AND e.state#>'{record,sources}'=e.prior#>'{record,sources}')
       OR (e.actor='service:rockingest' AND e.operation='EDIT' AND m.request#>>'{grant,id}'=e.decision_id
         AND m.request#>>'{grant,kind}'='SERVICE' AND m.request#>>'{grant,manifest}'=m.request_sha256
         AND m.request#>>'{p,request}'=e.mutation_id::text AND m.request#>>'{p,plan,subject}'='placeAccess'
         AND m.request#>>'{p,edits,0,field}'='independentAccess'
         AND m.request#>'{p,edits,0,value,repairSource}'='true'::jsonb
         AND m.request#>>'{p,plan,actions,0,recordId}'=e.id AND m.request#>>'{p,plan,sectorId}'=e.id
         AND m.request#>'{p,edits,0,value,passageSource}' @> jsonb_build_object(
           'areaId',$2::text,'sectorId',e.id,'revision',e.revision-1,'missing',true,
           'basis','GUIDE_DESCRIPTION','evidence',c.evidence,'original',c.original,
           'sourceId',c.source,'subjectId',c.subject,'sourceDocumentId',c.document,'chapter',c.chapter)
         AND (e.prior-'contributions')#-'{record,revision}'#-'{record,sources}' =
             (e.state-'contributions')#-'{record,revision}'#-'{record,sources}'
         AND (e.state#-'{contributions,-1}')->'contributions'=e.prior->'contributions'
         AND e.state#>'{contributions,-1,assertedFields}'='[]'::jsonb
         AND e.state#>'{contributions,-1,fields,sources}'=e.state#>'{record,sources}'
         AND e.prior#>'{record,sources}'='[]'::jsonb AND e.state#>>'{record,sources,0,sourceId}'=c.source
         AND e.state#>>'{record,sources,0,subjectId}'=c.subject))))
   ) IS TRUE) FROM events e LEFT JOIN climbing.mutations m USING(actor,mutation_id)
   WHERE e.revision>=c.revision) safe
 FROM candidates c JOIN child r ON r.id=c.id
)
SELECT CASE WHEN NOT EXISTS(SELECT FROM child) THEN 'Inactive or unrelated public child'
 WHEN NOT EXISTS(SELECT FROM descriptions) AND NOT EXISTS(SELECT FROM delivered)
 THEN 'Missing exact published machine description or sealed delivery'
 WHEN NOT EXISTS(SELECT FROM proof) THEN 'No authenticated subject delivery for the paired original'
 WHEN (SELECT count(*) FROM proof)<>1 THEN 'Ambiguous description, chapter or source subject'
 WHEN conflict THEN 'Conflicting document or original in source delivery history'
 WHEN NOT safe THEN 'Discontinuous or protected description, source or correction history'
 WHEN refs<>'[]'::jsonb AND (jsonb_array_length(refs)<>1 OR refs#>>'{0,sourceId}' IS DISTINCT FROM source
   OR refs#>>'{0,subjectId}' IS DISTINCT FROM subject OR refs#>>'{0,kind}' IS DISTINCT FROM 'file'
   OR refs#>>'{0,url}' IS NOT NULL OR refs#>>'{0,guide}' IS DISTINCT FROM chapter)
 THEN 'Published citation conflicts with historical source'
 END refusal,inputs,jsonb_build_object('areaId',$2::text,'sectorId',id,'revision',head,
 'descriptionSha256',encode(sha256(convert_to(prose,'UTF8')),'hex'),'original',original,
 'sourceId',source,'subjectId',subject,'sourceDocumentId',document,'chapter',chapter,
 'descriptionRevision',revision,'evidence',evidence,'deliveries',deliveries,'missing',refs='[]'::jsonb,
 'basis',CASE WHEN inputs IS NULL THEN 'CLIMB_DELIVERY' ELSE 'GUIDE_DESCRIPTION' END) binding
 FROM (SELECT 1) seed LEFT JOIN proof ON true LIMIT 1`

export function verifiedPassageSource(row){
  assert(row?.binding&&!row.refusal,row?.refusal??'Missing passage provenance')
  const {binding:b,inputs}=row
  if(b.basis==='GUIDE_DESCRIPTION'){
    const {request,before,after}=inputs
    assert(digestValue(request)===b.evidence&&request.before[b.sectorId]===digestValue(before)&&
      request.after[b.sectorId]===digestValue(after),'Guide description request or state digest mismatch')
  }else assert(b.basis==='CLIMB_DELIVERY'&&!inputs,'Unknown passage provenance')
  return b
}

function passageChild(graph,scope,binding){
  assert.deepEqual(binding,scope.passageSource,'Refresh the exact child passage inspection')
  const b=binding,child=graph.get(b.sectorId),r=available(child)
  const ref=scope.dependencies.find(d=>d.id===r.id)
  assert([b.areaId,b.sectorId,b.sourceId,b.sourceDocumentId].every(uuid)&&
    typeof b.subjectId==='string'&&b.subjectId.length>0&&b.subjectId.length<=512&&
    !/[\s\x00-\x1f\x7f]/u.test(b.subjectId)&&
    [b.original,b.descriptionSha256,b.evidence].every(hex)&&b.deliveries.length&&b.deliveries.every(hex)&&
    b.chapter?.trim()&&b.areaId===scope.id&&ref?.parent===scope.id&&ref.status==='UNCHANGED'&&
    ref.revision===r.revision&&r.revision===b.revision&&r.kind==='SECTOR'&&r.parentId===b.areaId&&
    r.stage!=='BUSTED'&&ref.legacy?.directions===false&&ref.legacy.descriptionSha256===b.descriptionSha256&&
    sha(r.description)===b.descriptionSha256&&r.description.trim()&&
    !r.information?.accessRules?.some(x=>x.id==='rockingest:directions')&&
    !child.createdByHuman&&!child.beforeArchiveStage&&!child.confirmations&&!Object.hasOwn(child.corrections,'sources')&&
    !r.sourceResolution?.unresolved.length&&!r.verification?.unverified.length,'Protected or stale historical child')
  assert(b.missing?r.sources.length===0:r.sources.length===1&&r.sources[0].sourceId===b.sourceId&&
    r.sources[0].subjectId===b.subjectId&&r.sources[0].kind==='file'&&r.sources[0].guide===b.chapter&&!r.sources[0].url,
    'Child citation changed')
  return child
}

// A separate reviewed citation, never an update to a retired contribution.
// Empty assertedFields keeps the citation out of place-field resolution.
function repairPassageSource(child,b,assessment,core){
  const r=child.record
  assert(b.missing&&b.basis==='GUIDE_DESCRIPTION'&&child.corrections.description===r.description&&
    child.contributions.every(c=>c.withdrawn&&!c.markedReview&&!c.unverified)&&
    child.contributions.filter(c=>c.key==='climbing_ingest:'+b.sourceId+':'+b.subjectId).length===1,
    'Repair requires a missing citation and only retired, unambiguous original claims')
  const key='rockingest:passage:'+b.sourceId+':'+b.sourceDocumentId
  assert(!child.contributions.some(c=>c.key===key),'Prior passage citation already exists')
  const sources=[{sourceId:b.sourceId,subjectId:b.subjectId,kind:'file',title:b.chapter,guide:b.chapter,url:null}]
  const fields={kind:r.kind,name:r.name,parentId:r.parentId,visibility:r.visibility,stage:r.stage,generated:r.generated,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sectorId:null,sectorIds:[],parkingId:null,segmentIds:[],line:null,media:[],characteristics:[],establishment:[],
    description:'',grade:null,sources}
  const claim={key,fields,revision:1,withdrawn:false,assertedFields:[],
    claimIds:[assessment,b.original,b.sourceDocumentId,b.evidence,b.descriptionSha256]}
  const next={...child,record:{...r,revision:r.revision+1,sources},contributions:[...child.contributions,claim]}
  assert.deepEqual(core.RecordStateSchema.parse(next),next,'Unexpected child source repair delta')
  const resolved=core.resolveRecordState(next)
  assert(isDeepStrictEqual(resolved,{...core.resolveRecordState(child),sources,revision:resolved.revision}),
    'Source repair would alter other resolved child fields')
  return new Map([[r.id,next]])
}

function passageRules(area,before,refs,scope,p,assessment,decision,binding){
  const {areaId,sectorId,revision,descriptionSha256,paragraphs,text,replaces}=decision
  const own=Object.hasOwn(decision,'areaId')
  assert.deepEqual(decision,{...(own?{areaId}:{sectorId}),revision,descriptionSha256,paragraphs,text,replaces})
  const target=own?scope:refs.get(sectorId)
  if(own){
    assert(uuid(areaId)&&areaId===area.id&&target.legacy?.cited===true&&
      area.sources.some(s=>s.sourceId===p.sourceId),'Expected the published AREA itself citing the sealed source')
    assert(descriptionSha256===sha(area.description),'Refresh the exact published AREA description')
  }else{
    assert(uuid(area.id)&&uuid(sectorId)&&target?.kind==='SECTOR'&&target.parent===area.id&&
      ['UNCHANGED','PROTECTED_DRAFT'].includes(target.status)&&
      (binding?binding.sectorId===sectorId:target.legacy?.cited===true),
      'Expected a current public child sector citing the sealed source, without holds or unresolved overlay')
  }
  assert(target.legacy.directions===false,'Explicit directions require separate review')
  assert(target.revision===revision&&hex(descriptionSha256)&&descriptionSha256===target.legacy.descriptionSha256,
    'Refresh passage target revision and exact public description digest')
  assert(Array.isArray(paragraphs)&&paragraphs.length&&paragraphs.every((n,i)=>Number.isSafeInteger(n)&&
    n>=0&&n<target.legacy.paragraphs&&(!i||n>paragraphs[i-1])),'Use ascending distinct zero-based paragraph indices')
  assert(typeof text==='string'&&text&&text.trim()===text,'Supply exact scoped notice wording')
  const prefix=passagePrefix+area.id+':'+target.id+':'
  const prior=before.filter(r=>r.id.startsWith(prefix))
  assert(prior.length<=1&&replaces===(prior[0]?.id??null),'Conflict: supply the exact previous passage rule ID or null')
  const id=prefix+revision+':'+descriptionSha256+':'+paragraphs.join(',')
  assert(id.length<=512,'Passage selector exceeds the owner rule ID limit')
  const {sourceId,original}=binding??p
  const rule={id,kind:'SITE_PRACTICE',text,sourceId,evidenceIds:[assessment,original]}
  if(!prior.length)return [...before,rule]
  const [old]=prior
  assert(old.kind===rule.kind&&old.sourceId===sourceId&&old.evidenceIds?.length===2&&
    old.evidenceIds[1]===original&&hex(old.evidenceIds[0])&&
    Object.keys(old).every(k=>Object.hasOwn(rule,k))&&!isDeepStrictEqual(old,rule),
    'Protected, conflicting or unchanged passage rule')
  return before.map(r=>r===old?rule:r)
}

// The signer verifies the indexed archive bytes and the two exact text
// hashes. The transaction reconstructs the delivery under the owner lock.
export function bindWebPassage(scope,proof,webPassage,original){
  assert(scope?.kind==='AREA'&&scope.legacy&&!scope.origin&&!scope.pending&&proof?.origin,
    'Missing continuous published web AREA delivery or conflicting overlay')
  const {origin}=proof
  assert(origin.revision===scope.revision&&origin.descriptionSha256===scope.legacy.descriptionSha256,
    'Web AREA changed during inspection')
  scope.origin={source:origin.source,digest:origin.digest,original}
  scope.webPassage={...webPassage,delivery:origin}
  scope.legacy.cited=true
}

function checkWebPassage(scope,p,r,value){
  const {webPassage,withholdPassages}=value
  assert.deepEqual(webPassage,scope.webPassage,'Reinspect the exact archive and AREA delivery')
  const {document,url,prose,paragraph,archiveSha256,paragraphSha256,delivery}=webPassage
  assert.deepEqual(webPassage,{document,url,prose,paragraph,archiveSha256,paragraphSha256,delivery})
  assert(document===p.original&&url===p.guide&&hex(archiveSha256)&&hex(paragraphSha256)&&
    Number.isSafeInteger(prose)&&prose>=0&&Number.isSafeInteger(paragraph)&&paragraph>=0&&
    withholdPassages?.areaId===r.id,'Use one authenticated AREA paragraph')
  assert.deepEqual(withholdPassages.paragraphs,[paragraph],'Select only the inspected AREA paragraph')
  const part=r.description.split(/\r?\n[ \t\r\n]*\n/u)[paragraph]
  assert(part&&sha(part)===paragraphSha256&&delivery.descriptionSha256===sha(r.description)&&
    delivery.source===p.sourceId&&delivery.revision===r.revision&&
    delivery.digest===scope.origin.digest&&delivery.publications.at(-1)?.digest===delivery.digest,
    'Changed published AREA passage or source')
  assert.deepEqual(delivery.subjects,r.sources,'Changed AREA subjects')
  const capture=new URL(url)
  const host=u=>u.hostname.replace(/^www[.]/,'')
  const secure=u=>u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash
  assert(secure(capture)&&r.sources.length&&r.sources.every(s=>{
    if(s.kind!=='web'||s.sourceId!==p.sourceId||!s.subjectId)return false
    const site=new URL(s.url)
    return secure(site)&&host(site)===host(capture)&&(site.pathname==='/'||site.pathname===capture.pathname)
  }),'Archive outside the delivered web source')
  const documents=new Map()
  for(const entry of delivery.publications){
    assert(hex(entry.digest)&&hex(entry.evidence)&&uuid(entry.revisionId)&&uuid(entry.assembly)&&
      entry.documents.length,'Incomplete AREA publication')
    for(const doc of entry.documents){
      assert(uuid(doc.sourceDocumentId)&&hex(doc.sha256)&&
        (!documents.has(doc.sourceDocumentId)||documents.get(doc.sourceDocumentId)===doc.sha256),
        'Conflicting AREA delivery documents')
      documents.set(doc.sourceDocumentId,doc.sha256)
    }
  }
}

function sharedParking(graph,p,state,refs,assessment){
  const r=state.record,v=p.edits[0].value
  const {seal,sectorRevision,subjectId,members,name,description,status}=v
  assert.deepEqual(v,{seal,sectorRevision,subjectId,members,name,description,status})
  assert(parkingScopes(p).length&&members.length===r.sectorIds.length&&
    !r.sourceResolution?.unresolved.length&&!Object.hasOwn(state.corrections,'sources')&&
    !Object.hasOwn(state.corrections,'parentId')&&
    !r.access&&!r.parkingEstimate&&r.spatial.point&&!r.spatial.measurement&&!r.computedApproach,
    'Expected a source-owned shared parking point without separate geometry management')
  const linked=new Set(r.sectorIds)
  const parent=available(graph.get(r.parentId)),region=available(graph.get(parent.parentId))
  assert(parent.kind==='AREA'&&region.kind==='REGION'&&!region.parentId&&region.stage!=='BUSTED'&&
    refs.get(region.id)?.status==='UNCHANGED'&&region.revision===refs.get(region.id).revision&&
    refs.get(parent.id)?.status==='UNCHANGED'&&parent.revision===refs.get(parent.id).revision,
    'Missing, changed or protected parking ancestry')
  for(const {id,revision} of members){
    const ref=refs.get(id)
    const member=available(graph.get(id))
    assert(member.kind==='SECTOR'&&member.parentId===parent.id&&member.revision===revision&&
      linked.delete(id)&&ref?.revision===revision&&ref.status==='UNCHANGED',
      'Missing, stale or protected parking sector '+id)
  }
  assert.deepEqual(members,members.map(({id,revision})=>({id,revision})))
  assert(!linked.size,'Review every linked sector')
  const active=state.contributions.filter(c=>!c.withdrawn),[claim]=active
  const source=r.sources[0]
  assert(uuid(subjectId)&&active.length===1&&claim.key==='rocksuite:'+p.sourceId+':'+r.id&&
    !claim.markedReview&&!claim.unverified&&!claim.assertedFields&&claim.claimIds.length&&r.sources.length===1&&
    source.sourceId===p.sourceId&&source.subjectId===subjectId&&(source.kind===undefined||source.kind==='file')&&
    (source.guide===undefined||source.guide===p.guide)&&claim.fields.kind==='PARKING'&&
    isDeepStrictEqual(claim.fields.sources,r.sources),'Expected the exact current parking source and subject')
  const original=claim.fields.spatial,tags=original.evidenceIds
  assert(tags.length&&!tags.some(t=>t.startsWith('access:')||t.startsWith('rockingest:'))&&
    isDeepStrictEqual({...r.spatial,evidenceIds:tags},original),'Parking geometry or original evidence drift')
  const marker='rockingest:parking:v1'
  if(state.corrections.spatial){
    const history=r.spatial.evidenceIds.slice(tags.length)
    assert(isDeepStrictEqual(state.corrections.spatial,r.spatial)&&history.length===4&&
      isDeepStrictEqual(r.spatial.evidenceIds.slice(0,tags.length),tags)&&history[0]===marker&&
      history[1]===p.original&&hex(history[2])&&/^access:(OPEN|UNKNOWN|WITHHELD|CLOSED)$/.test(history[3]),
      'Protected parking evidence')
  }else assert.deepEqual(r.spatial,original,'Unresolved parking evidence')
  assert(['OPEN','UNKNOWN','CLOSED','WITHHELD'].includes(status),'Supply explicit parking access status')
  return {...original,evidenceIds:[...tags,marker,p.original,assessment,'access:'+status]}
}

function independentAccess(graph,p,core,histories){
  assert(p.operation==='AMEND'&&p.edits.length===1,'One independent access decision required')
  const [a]=p.plan.actions,[e]=p.edits,{assessment,value}=e
  const {seal,sectorRevision}=value
  assert.deepEqual(e,{field:'independentAccess',assessment,value,finding:a.finding})
  assert(a.decision==='correct'&&hex(assessment)&&a.finding===digestValue([assessment,value]),'Invalid access assessment')
  const {passageSource,repairSource}=value
  assert(!repairSource||passageSource,'A citation repair requires an inspected historical source')
  const state=graph.get(repairSource?passageSource.areaId:a.recordId),r=state.record,sector=available(graph.get(p.plan.sectorId))
  const scope=histories.get('accessScope')
  assert(scope&&hex(seal)&&seal===digestValue(scope),'Refresh independent access inspection and seal')
  assert(scope.origin?.original===p.original&&scope.origin.source===p.sourceId&&hex(scope.origin.digest),
    'No unique active sealed machine delivery or intervening access history')
  assert(scope.id===r.id&&scope.kind===r.kind&&scope.parent===r.parentId&&scope.anchor===sector.id&&
    scope.revision===r.revision&&(repairSource?sector.revision:r.revision)===a.revision&&
    sector.kind==='SECTOR'&&sector.revision===sectorRevision,
    'Stale independent target or anchor')
  assert(!state.createdByHuman&&!state.pendingCorrections&&!state.confirmations&&!state.beforeArchiveStage&&
    (r.kind==='AREA'||!r.generated)&&r.stage!=='BUSTED','Protected access target')
  const {pendingUpdate,...published}=state
  available(published)
  assert(!scope.dependencies.some(d=>d.stage!=='ARCHIVED'&&d.status==='HOLD'),'Active access dependency is held')
  const refs=new Map(scope.dependencies.map(d=>[d.id,d]))
  const parent=refs.get(r.parentId)
  assert(parent&&!['ARCHIVED','BUSTED'].includes(parent.stage)&&parent.status!=='HOLD'&&
    refs.get(sector.id)?.revision===sectorRevision,'Missing or held access context')
  const protectedFields=[]
  let patch
  if(r.kind==='AREA'){
    assert(!p.plan.context,'Unexpected parking scopes')
    const web=Object.hasOwn(value,'webPassage')
    assert(web===Object.hasOwn(scope,'webPassage')&&sector.parentId===r.id&&parent.kind==='REGION',
      'Independent AREA scope or anchor mismatch')
    if(web){
      assert(!pendingUpdate&&!scope.pending&&!passageSource&&!repairSource,'Use a published web AREA only')
      checkWebPassage(scope,p,r,value)
    }else assert(pendingUpdate&&scope.pending&&
      pendingUpdate.requestId===scope.origin.assembly&&!Object.hasOwn(pendingUpdate.contribution.fields,'information'),
      'Independent notice requires a disjoint machine overlay')
    const {notice,withholdPassages}=value
    const before=r.information?.accessRules??[]
    if(passageSource){
      const child=passageChild(graph,scope,passageSource)
      if(repairSource){
        assert.deepEqual(value,{seal,sectorRevision,passageSource,repairSource:true,areaRevision:r.revision})
        assert(a.recordId===sector.id&&sector.id===passageSource.sectorId,'Repair only the inspected child anchor')
        return repairPassageSource(child,passageSource,assessment,core)
      }
      assert(withholdPassages?.sectorId===passageSource.sectorId&&!Object.hasOwn(withholdPassages,'areaId'),
        'Use the exact historical child only')
    }
    let accessRules
    if(withholdPassages){
      assert.deepEqual(value,{seal,sectorRevision,withholdPassages,...(web?{webPassage:value.webPassage}:{}),...(passageSource?{passageSource}:{})})
      if(withholdPassages.replaces!=null)
        assert(state.corrections.information&&isDeepStrictEqual(state.corrections.information,r.information),
          'Protected or unresolved passage provenance')
      if(Object.hasOwn(withholdPassages,'areaId')){
        // Changing the current reading must not override a human description
        // or use an unresolved citation, even though neither field is written.
        assert(!Object.hasOwn(state.corrections,'sources'),'Protected AREA source correction')
        protectedFields.push('description','sources')
      }
      accessRules=passageRules(r,before,refs,scope,p,assessment,withholdPassages,passageSource)
    }else{
      assert.deepEqual(value,{seal,sectorRevision,notice})
      assert(!before.some(rule=>rule.id===notice.id),'Use a new notice identity')
      accessRules=[...before,notice]
      accessInformation({},{accessRules:[notice]},p,assessment,false)
    }
    patch={information:{schemaVersion:1,...r.information,accessRules}}
  }else{
    assert(r.kind==='PARKING'&&!pendingUpdate&&parent.kind==='AREA'&&r.parentId===sector.parentId&&
      r.sectorIds.includes(sector.id),'Expected a linked parking in this area')
    assert.deepEqual(scope.links,r.sectorIds)
    for(const id of r.sectorIds){
      const link=refs.get(id)
      assert(link?.kind==='SECTOR'&&link.parent===r.parentId&&link.status!=='HOLD'&&
        !['ARCHIVED','BUSTED'].includes(link.stage),'Unresolved or held parking link')
    }
    const {name,description}=value
    if(!p.plan.context){
      assert(!scope.origin.sharedOnly&&!r.spatial.evidenceIds.includes('rockingest:parking:v1'),
        'Explicit parking scopes required for inherited history')
      assert.deepEqual(value,{seal,sectorRevision,name,description})
    }
    assert(typeof name==='string'&&name&&name.trim()===name&&typeof description==='string'&&
      description.trim()===description,'Use exact trimmed parking text')
    patch=Object.fromEntries(Object.entries({name,description}).filter(([k,v])=>v!==r[k]))
    if(p.plan.context){
      const spatial=sharedParking(graph,p,state,refs,assessment)
      assert(!isDeepStrictEqual(spatial,r.spatial)||Object.keys(patch).length,'No parking change')
      patch.spatial=spatial
    }
    assert(Object.keys(patch).length,'No parking change')
  }
  for(const field of [...Object.keys(patch),...protectedFields]){
    assert(!r.sourceResolution?.unresolved.includes(field),'Unresolved access source field: '+field)
    if(!Object.hasOwn(state.corrections,field))continue
    const rows=histories.get(r.id)?.filter(x=>x.field===field)
    assert(rows?.length&&rows.every(x=>x.head===r.revision&&x.machine===true),'Protected '+field+' history')
  }
  // Re-resolution of a legacy record can derive unrelated grouping, positions
  // or media. Validate the exact public delta and its correction together.
  const expected={...state,corrections:{...state.corrections,...patch},record:{...r,...patch,revision:r.revision+1}}
  const next=core.RecordStateSchema.parse(expected)
  assert.deepEqual(next,expected,'Unexpected dependent or protected change')
  return new Map([[r.id,next]])
}

// Migrated manual points are not deliveries. Only fill the missing parent
// and append a separate resident reading. Never rewrite the field observation.
export const regionalParkingSQL=`WITH RECURSIVE lot AS (
 SELECT id,revision,state,state#>'{record,sectorIds}' links
 FROM climbing.records WHERE id=$1 AND state#>>'{record,kind}'='PARKING'
 AND state#>>'{record,visibility}'='PUBLIC'
), audit AS (
 SELECT c.*,l.revision head,l.state current_state,
 first_value(c.state) OVER (ORDER BY c.revision) initial,
 min(c.revision) OVER () first_revision
 FROM lot l JOIN climbing.changes c ON c.record_id=l.id
 WHERE c.revision>l.revision-512
), birth AS (
 SELECT a.revision,i.payload_sha256 digest
 FROM audit a JOIN climbing.backfills b ON a.mutation_id=b.snapshot_id AND a.decision_id=b.snapshot_sha256
 JOIN climbing.imported_records i ON i.snapshot_id=b.snapshot_id AND i.record_id=a.record_id
 AND i.origin='rockdev' AND i.legacy_id='parkings:'||a.record_id
 WHERE a.revision=a.first_revision AND a.actor='migration:climbing-core' AND a.operation='CREATE'
 AND a.initial#>'{record,parentId}'='null' AND NOT a.initial ? 'regionalParking'
 AND i.payload#>>'{data,id}'=a.record_id AND i.payload#>>'{data,tombstoned_at}' IS NULL
 AND i.payload#>>'{data,provenance,source}'='MANUAL'
 AND i.payload#>'{data,location}'=a.initial#>'{record,spatial,point}'
 AND ARRAY(SELECT x.payload#>>'{data,place_id}' FROM climbing.imported_records x
   WHERE x.record_id=a.record_id AND x.snapshot_id=b.snapshot_id AND x.origin='rockdev'
   AND x.legacy_id LIKE 'parkingLinks:%' AND x.payload#>>'{data,parking_id}'=a.record_id ORDER BY 1)
   =ARRAY(SELECT jsonb_array_elements_text(a.initial#>'{record,sectorIds}') ORDER BY 1)
), lineage AS (
 SELECT count(*)=max(head)-min(revision)+1 AND bool_and(coalesce(
  (a.revision<>a.head OR a.state=a.current_state)
  AND NOT a.state ?| ARRAY['confirmations','pendingCorrections','pendingUpdate','reviewHold','pendingCompletion','beforeArchiveStage']
  AND (a.state->'corrections')-ARRAY['visibility','parentId']=(a.initial->'corrections')-ARRAY['visibility','parentId']
  AND a.state#>'{record,sectorIds}'=a.initial#>'{record,sectorIds}'
  AND a.state#>'{record,spatial}'=a.initial#>'{record,spatial}'
  AND (a.revision=a.first_revision OR a.operation='EDIT' AND (
   (a.actor IN ('service:rockexplorer:access-migration','service:rockexplorer:approach-terminals',
      'service:rockexplorer:public-records','service:contract-v2')
    AND (a.state#>'{record,parentId}'='null' AND NOT a.state ? 'regionalParking'
     OR (a.actor='service:rockexplorer:approach-terminals' AND EXISTS (
       SELECT FROM audit prior WHERE prior.revision=a.revision-1 AND prior.state->'regionalParking'=a.state->'regionalParking'
       AND (prior.state #- '{record,revision}' #- '{record,parkingRoad}' #- '{derivations,parkingRoad}')=
           (a.state #- '{record,revision}' #- '{record,parkingRoad}' #- '{derivations,parkingRoad}')))))
   OR (a.actor='service:rockingest' AND m.request#>>'{grant,id}'=a.decision_id
    AND m.request#>>'{grant,kind}'='SERVICE' AND m.request#>>'{grant,manifest}'=m.request_sha256
    AND m.request#>>'{p,request}'=a.mutation_id::text AND m.request#>>'{p,contract}'='rockingest.guide-revision.v1'
    AND m.request#>>'{p,plan,actions,0,recordId}'=a.record_id
    AND m.request#>>'{p,edits,0,value,regionalParking,targetId}'=a.state#>>'{regionalParking,targetId}'
    AND a.state#>>'{regionalParking,request}'=a.mutation_id::text))),false)) ok
 FROM audit a LEFT JOIN climbing.mutations m USING(actor,mutation_id)
), affected(id) AS (
 SELECT record_id FROM climbing.read_dependencies WHERE target_id=$1
 UNION SELECT d.record_id FROM climbing.read_dependencies d JOIN affected a ON d.target_id=a.id
), needed(id) AS (
 SELECT jsonb_array_elements_text(links) FROM lot UNION SELECT $3::text
 UNION SELECT r.state#>>'{record,parentId}' FROM needed n JOIN climbing.records r ON r.id=n.id
 WHERE r.state#>>'{record,parentId}' IS NOT NULL
), deps AS (
 SELECT r.id,r.revision,r.state#>>'{record,kind}' kind,r.state#>>'{record,parentId}' parent,
 r.id IN (SELECT id FROM needed) member,
 CASE WHEN r.state ?| ARRAY['reviewHold','pendingCorrections','pendingUpdate','pendingCompletion','beforeArchiveStage']
  OR r.state#>>'{record,stage}' IN ('ARCHIVED','BUSTED') OR (r.state->'record') ? 'obsolete'
  OR coalesce(r.state#>>'{record,review}','ACCEPTED')<>'ACCEPTED' THEN 'PROTECTED' ELSE 'UNCHANGED' END status
 FROM climbing.records r WHERE r.id IN (SELECT id FROM needed UNION SELECT id FROM affected)
 AND r.state#>>'{record,visibility}'='PUBLIC'
)
SELECT jsonb_build_object('id',l.id,'revision',l.revision,'parent',l.state#>'{record,parentId}',
 'links',l.links,'anchor',$2::text,'target',$3::text,'previous',l.state->'regionalParking',
 'origin',CASE WHEN (SELECT ok FROM lineage) THEN (SELECT to_jsonb(b) FROM birth b) END,
 'dependencies',(SELECT jsonb_agg(d ORDER BY id) FROM deps d),
 'inUse',EXISTS(SELECT FROM climbing.records r WHERE r.state#>>'{record,parkingId}'=l.id
   AND r.state#>>'{record,stage}'<>'ARCHIVED') OR EXISTS(
   SELECT FROM climbing.projection_references d JOIN climbing.records r ON r.id=d.record_id
   WHERE d.target_id=l.id AND r.state#>>'{record,stage}'<>'ARCHIVED'),
 'aliased',EXISTS(SELECT FROM climbing.aliases a WHERE a.alias<>a.record_id AND a.alias IN (SELECT id FROM needed UNION SELECT l.id))) scope
 FROM lot l WHERE l.links ? $2::text AND (SELECT count(*) FROM deps) BETWEEN 1 AND 2048
 AND (SELECT count(*) FROM deps)=(SELECT count(*) FROM (SELECT id FROM needed UNION SELECT id FROM affected) x)`

function regionalParking(graph,p,core,histories){
  const [a]=p.plan.actions,[e]=p.edits,{assessment,value:v}=e
  const {seal,sectorRevision,members,regionalParking:reading}=v
  const {regionId,targetId,witnessId,identity,history,visiting}=reading
  assert.deepEqual(e,{field:'independentAccess',assessment,value:v,finding:a.finding})
  assert.deepEqual(v,{seal,sectorRevision,members,regionalParking:{regionId,targetId,witnessId,identity,history,visiting}})
  assert(p.operation==='AMEND'&&a.decision==='correct'&&p.edits.length===1&&hex(assessment)&&
    a.finding===digestValue([assessment,v])&&hex(identity)&&[targetId,regionId,witnessId].every(uuid),
    'Expected one reviewed same-facility decision')
  // Supplied by the shared parking grant release. No single-anchor fallback.
  assert(typeof parkingScopes==='function'&&parkingScopes(p).length,'Shared parking grants required')
  const s=graph.get(a.recordId),r=available(s),scope=histories.get('accessScope')
  assert(scope?.id===r.id&&scope.revision===r.revision&&r.revision===a.revision&&scope.anchor===p.plan.sectorId&&
    scope.target===targetId&&scope.parent===r.parentId&&hex(scope.origin?.digest)&&digestValue(scope)===seal,
    'Refresh regional parking inspection. Missing migration proof, changed head or scope')
  assert.deepEqual(scope.links,r.sectorIds)
  assert.deepEqual(scope.previous,s.regionalParking??null)
  assert(!scope.inUse&&!scope.aliased&&r.kind==='PARKING'&&s.createdByHuman&&!r.generated&&!s.confirmations&&
    !s.beforeArchiveStage&&!s.contributions.length&&!r.sources.length&&!r.sourceResolution?.unresolved.length&&
    !r.verification?.unverified?.length&&r.spatial.point&&!r.spatial.footprint&&!r.parkingEstimate&&
    r.access?.parking?.provenance.source==='MANUAL'&&!r.access.retiredAt&&
    !r.parkingId&&!r.sectorId&&!r.segmentIds.length&&r.sectorIds.length&&
    s.corrections.parentId===r.parentId&&isDeepStrictEqual(s.corrections.spatial,r.spatial)&&
    isDeepStrictEqual(s.corrections.sectorIds,r.sectorIds),'Protected, referenced or unresolved manual parking')
  assert(s.regionalParking?r.parentId===regionId&&s.regionalParking.targetId===targetId&&
    s.regionalParking.regionId===regionId&&s.regionalParking.basis===digestValue([r.spatial,r.sectorIds]):r.parentId===null,
    'Keep the original regional owner and additional association')
  assert(scope.dependencies.every(x=>x.status==='UNCHANGED'),'Protected parking dependency')
  const refs=new Map(scope.dependencies.filter(d=>d.member).map(d=>[d.id,d]))
  const scoped=new Set()
  function get(id,kind){
    const ref=refs.get(id),item=available(graph.get(id))
    assert(item.kind===kind&&item.stage!=='BUSTED'&&ref?.kind===kind&&item.parentId===ref.parent&&
      item.revision===ref.revision&&!graph.get(id).beforeArchiveStage,'Stale or protected '+kind+' '+id)
    scoped.add(id)
    return item
  }
  assert(!get(regionId,'REGION').parentId,'Expected a root region')
  function area(id){
    assert(get(id,'AREA').parentId===regionId,'Expected common regional owner')
    return id
  }
  assert(r.sectorIds.includes(p.plan.sectorId)&&!r.sectorIds.includes(targetId),'Select one retained anchor and a new facility target')
  for(const id of r.sectorIds)area(get(id,'SECTOR').parentId)
  assert(refs.get(p.plan.sectorId).revision===sectorRevision,'Stale parking anchor')
  const kind=refs.get(targetId)?.kind
  const targetArea=area(kind==='AREA'?targetId:get(targetId,'SECTOR').parentId)
  assert([targetId,targetArea].includes(witnessId),'Use the exact target or its area citation')
  assert.equal(scoped.size,refs.size)
  assert.deepEqual(members,members.map(({id})=>{
    assert(scoped.delete(id),'Unexpected facility grant')
    return {id,revision:refs.get(id).revision}
  }))
  assert(!scoped.size,'Include every retained sector, area, target and region grant')
  const witness=graph.get(witnessId)
  assert(!witness.corrections.sources&&!witness.record.sourceResolution?.unresolved.length&&
    witness.record.sources.some(x=>x.sourceId===p.sourceId&&x.guide===p.guide),'Missing exact facility citation')
  const document=mapDocument(witness,refs.get(witnessId).revision,p.sourceId,p.guide,p.original,histories.get('arrivalDocuments'))
  assert.deepEqual(visiting,{text:visiting.text,assessment:visiting.assessment,status:'UNKNOWN'})
  assert.deepEqual(history,{text:history.text,assessment:history.assessment,
    ...(history.original?{original:history.original,guide:history.guide}:{})})
  assert(!history.original||hex(history.original)&&history.guide?.trim(),'Use exact historical document')
  assert(history.assessment!==visiting.assessment&&[history,visiting].every(x=>hex(x.assessment)&&
    typeof x.text==='string'&&x.text.trim()===x.text&&x.text.length>0&&x.text.length<=4000),
    'Attribute historical evidence separately from current visiting uncertainty')
  const revision=r.revision+1
  const regionalParking={...reading,kind,recordId:r.id,revision,request:p.request,assessment,
    origin:scope.origin,basis:digestValue([r.spatial,r.sectorIds]),original:p.original,guide:p.guide,
    sourceId:p.sourceId,documentId:document.sourceDocumentId}
  const next=core.RecordStateSchema.parse({...s,regionalParking,corrections:{...s.corrections,parentId:regionId},
    record:{...r,revision,parentId:regionId}})
  assert.deepEqual(next.regionalParking,regionalParking,'Regional parking reader required')
  assert.deepEqual({...core.resolveRecordState(next),revision},next.record,'Unrelated manual parking drift')
  return new Map([[r.id,next]])
}

function placeAccess(graph,p,core,histories){
  if(p.edits[0].field==='independentAccess'&&p.edits[0].value.regionalParking)
    return regionalParking(graph,p,core,histories)
  if(p.edits[0].field==='independentAccess')return independentAccess(graph,p,core,histories)
  const changed=new Map(),sector=available(graph.get(p.plan.sectorId))
  assert(p.operation==='AMEND'&&sector.kind==='SECTOR'&&p.plan.actions.length<=2,'Expected one or two targets in one sector scope')
  for(const [i,a] of p.plan.actions.entries()){
    const state=graph.get(a.recordId),r=available(state)
    const {value,assessment}=p.edits[i]
    const hint=p.edits[0].field==='locationHint'
    assert.deepEqual(p.edits[i],{field:hint?'locationHint':'placeAccess',finding:a.finding,assessment,value})
    assert(hex(assessment)&&a.decision==='correct'&&a.finding===sha(JSON.stringify(sorted([assessment,value]))),'Access finding mismatch')
    assert(r.id===a.recordId&&r.revision===a.revision&&sector.revision===value.sectorRevision,'Stale access target or anchor')
    let patch
    if(hint)patch=hintPatch(graph,state,p,value,assessment,sector,histories.get(r.id)??[])
    else{
      const rock=['BOULDER','CLIFF'].includes(r.kind)
      if(rock){
        assert(r.parentId===sector.id&&!r.generated&&r.stage!=='BUSTED','Expected a physical formation in the signed sector')
        const matches=s=>s.kind==='file'&&s.sourceId===p.sourceId&&s.guide===p.guide&&s.subjectId===value.subjectId
        assert(uuid(value.subjectId)&&r.sources.filter(matches).length===1&&
          state.contributions.some(c=>!c.withdrawn&&c.fields.sources?.some(matches)),'Missing active formation source subject')
      }else assert(r.id===sector.id||(r.kind==='AREA'&&r.id===sector.parentId),'Outside the verified sector and area')
      const allowed=rock?['sectorRevision','subjectId','environment','accessRules']:['sectorRevision','description','navigation','accessRules']
      if(!rock&&value.noticeCitation&&!value.webCapture&&value.noticeBasis==='delivery')allowed.push('noticeBasis','noticeEdition')
      assert(Object.keys(value).every(k=>allowed.includes(k)||k==='noticeCitation'),'Unexpected access field')
      patch={}
      if(Object.hasOwn(value,'description')){
        assert(typeof value.description==='string'&&value.description===value.description.trim(),'Send complete trimmed description')
        if(value.description!==r.description)patch.description=value.description
      }
      const information=accessInformation(r,value,p,assessment,rock)
      if(information)patch.information=information
      assert(Object.keys(patch).length||value.noticeCitation,'No access change')
    }
    const citing=!hint&&Object.hasOwn(value,'noticeCitation')
    if(p.edits.some(e=>Object.hasOwn(e.value,'noticeCitation'))&&!p.edits[i].value.webCapture)
      noticeDocument(state,p,value,histories.get('noticeDocument'),histories.get('noticeDelivery'))
    const protectedFields=new Set(Object.keys(patch))
    if(citing){
      protectedFields.add('information')
      assert(!state.createdByHuman&&!state.corrections.sources&&!r.sourceResolution?.unresolved?.length&&
        !r.verification?.unverified?.some(x=>x.field==='information'&&(!x.key||x.key==='accessRules')),
        'Protected owner or unresolved notice')
    }
    for(const field of protectedFields){
      assert(!state.confirmations?.some(c=>c.field===field),'Human confirmation')
      if(!Object.hasOwn(state.corrections,field))continue
      const rows=histories.get(r.id)?.filter(x=>x.field===field)
      assert(rows?.length&&rows.every(x=>x.head===r.revision&&x.machine===true),'Human correction or unresolved '+field+' history')
    }
    // A reference-only amendment must never rewrite the rule, its approval
    // or an unrelated derivation. It still gets a real version and journal.
    const next=Object.keys(patch).length?core.editRecord(state,{expectedRevision:r.revision,mutationId:p.request,patch,reset:[]}):
      {...state,record:{...r,revision:r.revision+1}}
    const expected={...r,...patch,revision:r.revision+1}
    if(!r.grouping&&next.record.grouping)expected.grouping={membership:'AUTOMATIC',nameComponents:[]}
    assert.deepEqual(next.record,expected,'Unexpected change outside signed access fields')
    assert.deepEqual(next.contributions,state.contributions)
    assert.deepEqual(next.corrections,{...state.corrections,...patch},'Unexpected correction change')
    if(citing||state.noticeCitations&&patch.information){
      const rules=next.record.information?.accessRules??[]
      for(const old of r.information?.accessRules??[]){
        if(old.sourceId!==p.sourceId&&(citing||state.noticeCitations?.some(c=>c.ruleId===old.id)))
          assert(rules.some(rule=>isDeepStrictEqual(rule,old)),'Preserve other notice sources')
      }
      const retained=(state.noticeCitations??[]).filter(c=>rules.some(rule=>
        rule.id===c.ruleId&&digestValue(rule)===c.ruleSha256))
      if(citing){
        const citation=core.NoticeCitationSchema.parse(value.noticeCitation)
        assert.deepEqual(citation,value.noticeCitation)
        const rule=rules.find(rule=>rule.id===citation.ruleId)
        assert(citation.recordId===r.id&&rule&&rule.id!=='rockingest:directions'&&
          rule.sourceId===p.sourceId&&rule.evidenceIds?.length===2&&hex(rule.evidenceIds[0])&&
          rule.evidenceIds[1]===p.original&&citation.ruleSha256===digestValue(rule)&&
          r.sources.some(s=>s.kind==='file'&&s.sourceId===p.sourceId&&(s.guide??s.title)===p.guide),
          'Notice owner, exact rule or approved source changed')
        const index=retained.findIndex(c=>c.ruleId===rule.id)
        assert(!isDeepStrictEqual(retained[index],citation),'Notice citation already present')
        if(index<0)retained.push(citation)
        else retained[index]=citation
      }
      if(retained.length)next.noticeCitations=retained
      else delete next.noticeCitations
      assert.deepEqual(core.RecordStateSchema.parse(next),next)
    }
    changed.set(r.id,next)
  }
  return changed
}

// A correction is a new presentation in the signed mutation journal. Never
// rewrite a provider snapshot, its renderer ordinals, or a human media patch.
// This evidence comes from the authenticated delivery ledger, never the packet.
export const panelDeliverySQL=`SELECT h.climb_id AS id,d.payload->>'sourceDocumentId' AS document,
 d.payload->>'sourceSha256' AS digest,d.payload_sha256 AS delivery
 FROM climbing.climb_heads h JOIN climbing.climb_deliveries d
 ON (d.revision_id,d.source_id,d.climb_id)=(h.revision_id,h.source_id,h.climb_id)
 WHERE h.source_id=$1 AND h.climb_id=ANY($2::text[]) AND h.operation='UPSERT'`

// Report only the requested public members. A delivery for another document
// is not evidence for this one, even if both belong to the same guide.
function panelDocument(graph,p,paths,sourceDocumentId,origins){
  const members=paths.map(({climbId,revision})=>{
    const witnesses=graph.get(climbId).contributions
      .filter(c=>!c.withdrawn&&c.fields.sources?.some(s=>s.sourceId===p.sourceId))
      .flatMap(c=>c.fields.climb?.omissions??[])
      .filter(o=>o.sourceDocumentId===sourceDocumentId)
    const row=origins.get(climbId)
    const head=!row?'ABSENT':row.document!==sourceDocumentId?'OTHER_DOCUMENT':
      row.digest!==p.original?'CONFLICT':!hex(row.delivery)?'INCOMPLETE':'MATCH'
    return {climbId,revision,omissions:witnesses.length,
      conflictingOmissions:witnesses.filter(o=>o.sourceSha256!==p.original).length,
      head,...(head==='MATCH'?{delivery:row.delivery}:{})}
  })
  const status=members.some(m=>m.conflictingOmissions||m.head==='CONFLICT')?'CONFLICT':
    members.some(m=>m.omissions)?'OMISSION_WITNESS':
    members.every(m=>m.head==='MATCH')?'CURRENT_DELIVERIES':'MISSING'
  return {sourceDocumentId,status,members}
}

export function inspectTopo(graph,p,id,revision,legacyId,sheetId,mediaCore,origins=new Map()){
  return resolveTopo(graph,p,id,revision,legacyId,sheetId,mediaCore,origins)
}

// Only the read-only projector calls this entry point. The signed mutation
// always takes the strict path and recomputes the binding under the lock.
export function diagnoseTopo(graph,p,mediaCore,origins){
  const {id,revision,legacyId,sheetId,inspectionId}=p.inspectTopo
  assert(uuid(inspectionId)&&typeof sheetId==='string'&&!p.plan&&!p.edits)
  const result={readOnly:true,inspectionId}
  const view=resolveTopo(graph,{...p,plan:{sectorId:p.sectorId}},id,revision,legacyId,sheetId,mediaCore,origins,result)
  return view?{...result,evidence:view}:result
}

function resolveTopo(graph,p,id,revision,legacyId,sheetId,mediaCore,origins,report){
  const one=(list,what)=>{assert.equal(list.length,1,'Missing or ambiguous '+what);return list[0]}
  const current=id=>{
    const state=graph.get(id),r=available(state)
    assert(r.id===id&&r.sources.some(s=>s.sourceId===p.sourceId&&(s.guide??s.title)===p.guide),'Wrong guide source')
    return r
  }
  const holder=current(id),sector=current(p.plan.sectorId)
  assert(holder.revision===revision&&holder.parentId===sector.id&&sector.kind==='SECTOR'&&
    ['BOULDER','CLIFF'].includes(holder.kind),'Stale or misplaced holder')
  const ready=(r,provider,kind)=>r.media.filter(m=>m.provider===provider&&m.kind===kind&&m.status==='READY'&&!m.documentaryPhoto&&(!m.visibility||m.visibility==='PUBLIC'))
  const topo=(r,id)=>{
    const m=one(ready(r,'ROCKDEV','TOPO').filter(m=>m.id===id),'publication')
    assert(m.publication&&m.versionId===m.publication.revisionId&&m.sha256===m.publication.imageSha256,'Stale publication')
    return m
  }
  const old=topo(holder,legacyId),legacy=old.publication
  const background=one(ready(holder,'ROCKDEV','PHOTO').filter(m=>m.id===legacy.viewId&&m.sha256===legacy.photoSha256),'legacy background')
  const asset=m=>({id:m.id,assetId:m.assetId,revision:m.revision,sha256:m.sha256,byteSize:m.byteSize})
  const witness=(climbId,document)=>{
    const row=origins.get(climbId)
    assert(row&&row.document===document&&hex(row.delivery),'Missing current delivery for this source document')
    assert.equal(row.digest,p.original,'Current delivery conflicts with authorized document')
    return row.delivery
  }
  if(sheetId===null){
    const ids=legacy.expectedClimbIds
    assert(!old.preparation&&!background.documentaryPhoto&&legacy.preparationEvidenceId===null&&
      legacy.originalSha256===legacy.photoSha256&&ids.length&&ids.length<=128&&
      new Set(ids).size===ids.length&&legacy.routes.length===ids.length,'Expected an exact legacy publication')
    const paths=ids.map(climbId=>{
      const r=current(climbId),state=graph.get(climbId)
      assert(r.parentId===id&&r.climb?.sectorId===sector.id&&r.printedLabel&&
        legacy.routes.some(t=>t.climbId===climbId&&t.kind===r.kind),'Wrong legacy member or missing printed label')
      const photos=ready(r,'CATALOG','PHOTO')
      const clean=one(photos.filter(m=>m.preparation?.sourceId===p.sourceId&&
        m.preparation.outputSha256===m.sha256&&r.climb.drawings.some(d=>d.photoId===m.id&&d.photoSha256===m.sha256)),'traced guide view')
      const proof=clean.preparation
      const marked=one(photos.filter(m=>m.sha256===proof.originalSha256&&m.imageView?.role==='ORIGINAL'),'source original')
      assert(proof.outcome==='CLEANED'&&clean.sha256!==marked.sha256&&clean.imageView?.originalSha256===marked.sha256,
        'Inconsistent guide view')
      const drawing=one(r.climb.drawings.filter(d=>d.photoId===clean.id&&d.photoSha256===clean.sha256),'guide tracing')
      const claims=state.contributions.filter(c=>!c.withdrawn&&c.fields.sources?.some(s=>s.sourceId===p.sourceId))
      assert(claims.some(c=>c.fields.climb?.drawings?.some(d=>d.photoSha256===clean.sha256&&
        JSON.stringify(sorted(d.points))===JSON.stringify(sorted(drawing.points)))),'Tracing differs from active source')
      assert(claims.every(c=>(c.fields.climb?.omissions??[]).every(o=>o.sourceDocumentId!==proof.sourceDocumentId||
        o.sourceSha256===p.original)),'Conflicting guide document digest')
      const delivery=witness(climbId,proof.sourceDocumentId)
      return {climbId,revision:r.revision,printedLabel:r.printedLabel,delivery,proof,clean:asset(clean),marked:asset(marked),
        sameBackground:clean.sha256===background.sha256,points:drawing.points,pathSha256:sha(JSON.stringify(sorted(drawing.points)))}
    })
    const evidence={sectorRevision:sector.revision,legacy:asset(old),background:asset(background),render:legacy,paths}
    return {...evidence,basis:sha(JSON.stringify(sorted(evidence)))}
  }
  const sheet=topo(sector,sheetId),pub=sheet.publication
  assert(legacy.preparationEvidenceId===null&&legacy.photoSha256===legacy.originalSha256&&
    legacy.photoSha256!==pub.photoSha256,'Expected a legacy unprepared view')
  const expected=legacy.expectedClimbIds
  assert(expected.length>0&&expected.length<=128&&new Set(expected).size===expected.length)
  for(const key of pub.expectedClimbIds){
    const c=available(graph.get(key))
    assert(c.climb?.sectorId===sector.id,'Sheet crosses sector scope')
  }
  const records=new Map([...graph].map(([key,state])=>[key,state.record]))
  const approved=one(mediaCore.publishedMedia([sheet],records),'approved guide sheet')
  const proof=approved.preparation
  assert(proof.outcome==='CLEANED'&&proof.sourceId===p.sourceId&&proof.originalSha256!==proof.outputSha256,
    'Unverified source cleanup')
  const paths=expected.map(climbId=>{
    const r=current(climbId)
    assert(r.parentId===id&&r.climb?.sectorId===sector.id&&pub.routes.some(x=>x.climbId===climbId&&x.kind===r.kind)&&
      legacy.routes.some(x=>x.climbId===climbId&&x.kind===r.kind),'Wrong panel membership')
    const photos=ready(r,'CATALOG','PHOTO')
    const clean=one(photos.filter(m=>m.sha256===proof.outputSha256),'clean photo')
    assert.deepEqual(clean.preparation,proof,'Cleanup evidence changed')
    const marked=one(photos.filter(m=>m.sha256===proof.originalSha256&&m.imageView?.role==='ORIGINAL'),'marked photo')
    assert(clean.imageView?.originalSha256===marked.sha256,'Unrelated source images')
    const drawing=one(r.climb.drawings.filter(d=>d.photoSha256===clean.sha256),'guide tracing')
    assert(drawing.photoId===clean.id&&drawing.points.length>=2,'Unbound coordinates')
    return {climbId,revision:r.revision,printedLabel:r.printedLabel,marked:asset(marked),clean:asset(clean),
      pathSha256:sha(JSON.stringify(sorted(drawing.points))),points:drawing.points}
  })
  // The preparation names the source document, while the grant names
  // its file digest. Require their joint witness on a live guide claim.
  const document=panelDocument(graph,p,paths,proof.sourceDocumentId,origins)
  if(report){
    report.document=document
    if(['MISSING','CONFLICT'].includes(document.status))return
  }
  assert(document.status!=='CONFLICT','Conflicting document digest witness')
  assert(document.status!=='MISSING','Missing current delivery for this source document')
  const deliveries=document.status==='CURRENT_DELIVERIES'?document.members.map(m=>m.delivery):undefined
  const evidence={sectorRevision:sector.revision,legacy:asset(old),background:asset(background),render:legacy,
    sheet:asset(sheet),publication:approved.publication,proof,paths,...(deliveries?{deliveries}:{})}
  return {...evidence,basis:sha(JSON.stringify(sorted(evidence)))}
}

function topoRevision(graph,p,mediaCore,origins){
  assert(p.operation==='AMEND'&&p.edits.length===1,'One panel per transaction')
  const [a]=p.plan.actions,[e]=p.edits,{assessment,value}=e
  assert.deepEqual(e,{assessment,value,field:'topoPanel',finding:a.finding})
  assert(a.decision==='correct'&&hex(assessment)&&a.finding===sha(JSON.stringify(sorted([assessment,value]))),'Unsigned panel assessment')
  const {legacyId,sheetId,basis,panel,lines}=value
  assert.deepEqual(value,{legacyId,sheetId,basis,panel,lines})
  const {recordId:id,revision}=a
  assert(typeof sheetId==='string','Use guideGallery for a direct panel')
  const view=inspectTopo(graph,p,id,revision,legacyId,sheetId,mediaCore,origins)
  assert.equal(view.basis,basis,'Inspect the current topo again')
  const {receipt,box,imageSize,imageSha256,backgroundSha256,markedSha256,legacySha256,revisionId}=panel
  assert.deepEqual(panel,{receipt,box,imageSize,imageSha256:view.sheet.sha256,backgroundSha256:view.proof.outputSha256,
    markedSha256:view.proof.originalSha256,legacyRevision:view.render.revisionId,legacySha256:view.background.sha256,revisionId:view.publication.revisionId})
  const [x,y,right,bottom]=box,[w,h]=imageSize
  assert(hex(receipt)&&box.length===4&&imageSize.length===2&&[...box,...imageSize].every(Number.isSafeInteger)&&
    x>=0&&y>=0&&x<right&&right<=w&&y<bottom&&bottom<=h,'Invalid reviewed bounds')
  assert(Array.isArray(lines)&&lines.length===view.paths.length&&new Set(lines.map(l=>l.climbId)).size===lines.length&&
    new Set(lines.map(l=>l.label)).size===lines.length,'Expected an exact ordered permutation')
  const records=new Map([...graph].map(([key,s])=>[key,s.record]))
  const holder=records.get(id)
  const layers=mediaCore.guideLayers(holder,mediaCore.mediaForRecord(holder,records),records)
  const layer=layers.find(l=>l.imageSha256===imageSha256&&l.revisionId===revisionId)
  for(const l of lines){
    const path=view.paths.find(v=>v.climbId===l.climbId)
    assert(path&&layer?.lines.some(row=>row.climbId===l.climbId&&row.label===l.label),'Unverified label or path')
    const placement=l.placement===undefined?undefined:mediaCore.GuidePlacement.parse(l.placement)
    if(placement?.point!==undefined)assert(placement.point<path.points.length,'Leader must reference the reviewed tracing')
    assert.deepEqual(l,{climbId:path.climbId,revision:path.revision,label:path.printedLabel,pathSha256:path.pathSha256,
      ...(placement?{placement}:{})},
      'Mismatched climb, revision, printed label or tracing')
    assert(path.points.every(pt=>pt.x*w>=x&&pt.x*w<=right&&pt.y*h>=y&&pt.y*h<=bottom),'Tracing leaves crop')
  }
  return new Map([[id,{...graph.get(id),record:{...holder,revision:revision+1}}]])
}

// Printed ink is evidence, never geometry. A single reviewed cliff and all
// related route additions form one write set. Repeated routes accumulate the
// ordered subsequence of panels on which they appear.
function cliffPanels(graph,p,sector,cliff,value,pending){
  assert(p.operation==='AMEND'&&p.plan.subject==='geography'&&p.plan.actions[0].recordId===cliff.id)
  assert(p.edits.slice(1).every(e=>e.field==='markedPanel'),'Use one cliff and only its route links')
  const {sectorRevision,panels}=value
  assert.deepEqual(value,{sectorRevision,panels,estimate:null,remove:[]},'Only additive cliff plates are supported')
  assert(sectorRevision===sector.revision&&available(graph.get(sector.id))===sector,'Stale sector')
  assert(Array.isArray(panels)&&panels.length>0&&panels.length<=32,'Expected 1–32 ordered plates')
  const cited=r=>r.sources.some(s=>s.guide===p.guide&&s.sourceId===p.sourceId)
  assert(available(graph.get(cliff.id))===cliff&&cited(cliff),'Wrong cliff source')
  const seen=new Set()
  const additions=panels.map(panel=>{
    const {hash,members,original}=panel
    assert.deepEqual(panel,{hash,members,original})
    assert(hex(hash)&&!seen.has(hash)&&!cliff.media.some(m=>m.sha256===hash),'Duplicate or existing cliff plate')
    seen.add(hash)
    assert(Array.isArray(members)&&members.length>0&&members.length<=64,'Expected 1–64 route bindings')
    const {page,crop,receipt,assetId,byteSize}=original
    assert.deepEqual(original,{page,crop,receipt,assetId,byteSize})
    assert(hex(crop)&&hex(receipt)&&Number.isSafeInteger(page)&&page>0&&Number.isSafeInteger(byteSize)&&byteSize>0)
    assert.equal(assetId,[hash.slice(0,8),hash.slice(8,12),'5'+hash.slice(13,16),
      'a'+hash.slice(17,20),hash.slice(20,32)].join('-'),'Asset identity mismatch')
    const ids=members.map(m=>m.id)
    assert.equal(new Set(ids).size,ids.length,'Duplicate route on one plate')
    const marks=new Set()
    const image={id:'guide-plate:'+hash,assetId,kind:'PHOTO',provider:'CATALOG',status:'READY',
      revision:1,problemIds:ids,sha256:hash,byteSize,mimeType:'image/jpeg',attribution:p.guide+' · PDF p. '+page}
    for(const member of members){
      const {id,revision,number}=member
      assert.deepEqual(member,{id,revision,number})
      const route=available(graph.get(id))
      assert(uuid(id)&&route.id===id&&route.kind==='ROUTE'&&route.revision===revision&&
        route.parentId===cliff.id&&route.climb?.ownership==='ROCK'&&route.climb.rockId===cliff.id&&
        route.climb.sectorId===sector.id&&cited(route),'Stale, misplaced or uncited route '+id)
      assert(number&&number===route.printedLabel&&!route.verification?.unverified.some(m=>m.field==='printedLabel')&&
        !marks.has(normalize(number)),'Missing, duplicate or unverified mark on '+id)
      marks.add(normalize(number))
      if(!pending.has(id))pending.set(id,[])
      pending.get(id).push(image)
    }
    return image
  })
  assert.equal(pending.size,p.edits.length-1,'Include one markedPanel action per distinct route')
  return [...additions,...cliff.media]
}

// A stage correction is protected unless its last actual transition was the
// verified owner guide-stage projection. An incomplete history fails closed.
export const stageSQL=`WITH audit AS (
 SELECT c.record_id,r.revision AS head,c.revision,c.actor,c.operation,c.decision_id,c.mutation_id,
 c.state#>>'{corrections,stage}' AS stage,
 lag(c.state#>>'{corrections,stage}') OVER (PARTITION BY c.record_id ORDER BY c.revision) AS prior,
 count(*) OVER (PARTITION BY c.record_id) AS total
 FROM climbing.records r JOIN climbing.changes c ON c.record_id=r.id
 WHERE r.id=ANY($1::text[]) AND r.state->'corrections' ? 'stage' AND c.revision>r.revision-512
)
SELECT a.record_id,a.head::integer AS head,coalesce(a.operation='EDIT' AND
 a.actor='service:rockexplorer:guide-stage' AND m.request->>'operation'='GUIDE_STAGE'
 AND m.request->>'planHash' ~ '^[0-9a-f]{64}$'
 AND a.decision_id='guide-stage:'||(m.request->>'planHash'),false) AS machine
FROM audit a LEFT JOIN climbing.mutations m ON m.actor=a.actor AND m.mutation_id=a.mutation_id
WHERE a.total=a.head AND a.stage IS DISTINCT FROM a.prior`

function historicalRoutes(graph,p,core,histories){
  const sector=available(graph.get(p.plan.sectorId)),changes=new Map()
  assert(p.operation==='AMEND'&&sector.kind==='SECTOR','Expected a sector amendment')
  for(const [i,a] of p.plan.actions.entries()){
    const state=graph.get(a.recordId),r=available(state)
    assert(r.kind==='ROUTE'&&r.id===a.recordId&&r.revision===a.revision&&r.climb?.sectorId===sector.id,
      'Stale or misplaced route')
    assert(!state.createdByHuman&&!state.beforeArchiveStage&&!state.routeHistory,'Protected or already historical route')
    const {value,assessment}=p.edits[i],{status,reason,subjectId,sectorRevision,parent}=value
    assert.deepEqual(p.edits[i],{field:'routeHistory',value,assessment,finding:a.finding})
    assert.deepEqual(value,{status,reason,subjectId,sectorRevision,parent})
    assert(a.decision==='correct'&&hex(assessment)&&a.finding===digestValue([assessment,value]),'Wrong historical finding')
    const holder=referenced(graph,parent)
    assert(available(graph.get(parent.id))===holder&&holder.id===r.parentId&&sectorRevision===sector.revision&&
      (r.climb.ownership==='SECTOR'?holder.id===sector.id:
       r.climb.ownership==='ROCK'&&holder.kind==='CLIFF'&&holder.parentId===sector.id&&holder.id===r.climb.rockId),
      'Stale route placement')
    assert(!r.route?.pitchIds?.length,'Pitch relationships require separate lifecycle review')
    for(const {record:t} of graph.values())assert(t.stage==='ARCHIVED'||
      (t.climb?.routeId!==r.id&&!(t.kind==='PITCH'&&t.parentId===r.id)),'Linked pitch requires review')
    const matches=s=>s.sourceId===p.sourceId&&s.subjectId===subjectId&&s.guide===p.guide
    assert(!state.corrections.sources&&r.sources.some(matches)&&state.contributions.some(c=>
      !c.withdrawn&&!c.unverified&&!c.markedReview&&c.fields.sources.some(matches)),
      'Expected the active guide and exact source subject')
    if(Object.hasOwn(state.corrections,'stage')){
      const rows=histories.get(r.id)
      assert(rows?.length&&rows.every(h=>h.machine===true&&h.head===r.revision),'Protected or unresolved stage correction')
    }
    const routeHistory=core.RouteHistorySchema.parse({status,reason,subjectId,sourceId:p.sourceId,guide:p.guide,
      original:p.original,request:p.request,assessment})
    assert.equal(routeHistory.reason,reason,'Use a trimmed public reason')
    const next={...state,routeHistory,record:{...r,revision:r.revision+1}}
    core.RecordStateSchema.parse(next)
    changes.set(r.id,next)
  }
  return changes
}

// A capture is authenticated by the private signer. Bind the exact staged bytes,
// delivery receipt and page witnesses again under the owner write lock.
function webImage(p,asset,caption,ids){
  const {web,receipt,...item}=asset
  const {source,index,url,gallery,entry,variant,original,image}=web
  const {assetId,sha256:h,byteSize,width,height,mimeType}=item
  assert.deepEqual(web,{source:p.original,index,url,gallery,entry,variant,original,image})
  assert.deepEqual(item,{assetId,sha256:h,byteSize,width,height,mimeType:'image/jpeg'})
  const u=new URL(url)
  assert(typeof url==='string'&&u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&
    typeof caption==='string'&&caption.trim()===caption&&caption.length>0&&caption.length<=1800,'Use a public page and caption')
  assert([source,index,original,image].every(hex)&&['original','image'].includes(variant)&&h===web[variant]&&
    [gallery,entry,width,height,byteSize].every(n=>Number.isSafeInteger(n)&&n>0)&&
    width<=20000&&height<=20000&&width*height<=80000000&&byteSize<=32*1024**2,'Invalid gallery asset')
  assert.equal(assetId,[h.slice(0,8),h.slice(8,12),'5'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20,32)].join('-'))
  assert.equal(receipt,digestValue({schemaVersion:1,contract:'rocksuite.photo-asset.receipt.v1',...item}),'Asset receipt mismatch')
  const attribution=[caption,p.guide,url,'Gallery '+gallery,'Entry '+entry,variant==='original'?'Original':'Indexed JPEG'].join(' · ')
  assert(attribution.length<=2000,'Attribution exceeds owner limit')
  return {id:(ids.length?'guide-plate:':'guide-photo:')+h,assetId,kind:'PHOTO',provider:'CATALOG',status:'READY',
    revision:1,problemIds:ids,sha256:h,byteSize,mimeType,attribution}
}

// A digest alone cannot distinguish an independently managed image from our
// own standalone capture. Follow the exact service decision and require an
// unbroken history with no changes to the local photo or media correction.
export const webPhotoSQL=`SELECT r.id,r.revision::integer head,c.revision::integer introduced,
 m.request->'p' prior,m.request_sha256 manifest
FROM climbing.records r JOIN climbing.changes c ON c.record_id=r.id
 JOIN climbing.mutations m ON m.actor=c.actor AND m.mutation_id=c.mutation_id
WHERE r.id=ANY($1::text[]) AND c.mutation_id::text=ANY($2::text[])
 AND c.actor='service:rockingest' AND c.operation='EDIT'
 AND m.request#>>'{p,contract}'='rockingest.guide-revision.v1'
 AND m.request#>>'{p,plan,subject}'='webGallery' AND m.request#>>'{p,edits,0,field}'='webPhoto'
 AND m.request#>>'{p,request}'=c.mutation_id::text AND m.request#>>'{grant,id}'=c.decision_id
 AND m.request#>>'{grant,kind}'='SERVICE' AND m.request#>>'{grant,manifest}'=m.request_sha256
 AND m.response->'complete'='true'::jsonb
 AND EXISTS (SELECT 1 FROM climbing.changes b WHERE b.record_id=r.id AND b.revision=c.revision-1
   AND NOT EXISTS (SELECT FROM jsonb_array_elements(b.state#>'{record,media}') photo
    WHERE photo->>'sha256'=m.request#>>'{p,edits,0,value,asset,sha256}'))
 AND (SELECT count(*)=r.revision-c.revision+1 AND bool_and(
   h.state#>'{corrections,media}' IS NOT DISTINCT FROM r.state#>'{corrections,media}' AND
   h.state#>'{record,media}' IS NOT DISTINCT FROM r.state#>'{record,media}')
   FROM climbing.changes h WHERE h.record_id=r.id AND h.revision BETWEEN c.revision AND r.revision)`

function standalonePhoto(p,state,member,link,witness){
  const r=state.record
  const {asset,caption,parent}=p.edits[0].value
  const {prior,manifest,head,introduced}=witness??{}
  assert(prior&&head===r.revision&&prior.request===link.request&&manifest===digestValue(prior)&&
    prior.operation==='AMEND'&&prior.original===p.original&&prior.sourceId===p.sourceId&&prior.guide===p.guide&&
    prior.plan.sectorId===p.plan.sectorId&&prior.plan.actions.length===1&&prior.edits.length===1&&
    prior.plan.actions[0].recordId===r.id&&prior.plan.actions[0].revision===introduced-1&&
    prior.edits[0].field==='webPhoto','Missing matching signed standalone webPhoto history')
  const old=prior.edits[0].value
  assert(old.parent.id===parent.id&&old.caption===caption&&digestValue(old.asset)===digestValue(asset),
    'Different capture, parent, staged receipt or caption')
  assert.deepEqual(old.members,[{...member,revision:introduced-1}],'Different original route or mark')
  const photo=webImage(p,asset,caption,[])
  const refs=new Set([photo.id,photo.assetId])
  assert(link.mediaRevision===photo.revision&&!r.presentation?.mediaOrder.some(id=>refs.has(id))&&
    !refs.has(r.presentation?.photoId)&&!state.suppressedMediaIds?.includes(photo.id)&&
    !state.providerMedia?.some(s=>s.assetIds.some(id=>refs.has(id)))&&
    !r.climb.drawings.some(d=>refs.has(d.photoId)||d.photoSha256===photo.sha256)&&
    !r.media.some(m=>refs.has(m.presentation?.photoId)||refs.has(m.publication?.viewId)||
      m.publication?.photoSha256===photo.sha256||m.publication?.originalSha256===photo.sha256||
      m.imageView?.originalSha256===photo.sha256||m.preparation?.originalSha256===photo.sha256),
    'Protected or stale photo reference')
  for(const list of [r.media,state.corrections.media??[]])
    assert.deepEqual(list.filter(m=>m.id===photo.id),[photo],'Standalone webPhoto changed')
  return photo
}

// rock record exposes the exact citation, never private contribution keys.
// Resolve it by source AND subject before comparing all its public fields.
// A retired delivery with the same subject cannot vouch for a live route.
function webSourceMember(state,member,assessment,subjects){
  const {record:r}=state
  const {number,source,sourceAssessment,panelAssessment}=member
  const reason=message=>message+' on route '+r.id
  assert(typeof source?.sourceId==='string'&&source.sourceId&&typeof source.subjectId==='string'&&source.subjectId&&hex(sourceAssessment)&&
    panelAssessment===assessment,reason('Expected exact citation and both assessments'))
  assert.deepEqual(member,{id:r.id,revision:r.revision,number,source,sourceAssessment,panelAssessment},
    reason('Wrong panel order, route revision or witness fields'))
  const key=JSON.stringify([source.sourceId,source.subjectId])
  assert(!subjects.has(key),reason('Duplicate source subject'))
  subjects.add(key)
  const same=s=>s.sourceId===source.sourceId&&s.subjectId===source.subjectId
  assert(!r.generated&&!Object.hasOwn(state.corrections,'sources')&&
    isDeepStrictEqual(r.sources.filter(same),[source]),reason('Missing, protected or ambiguous route citation'))
  const claims=state.contributions.filter(c=>!c.withdrawn&&c.fields.sources.some(same))
  const [claim]=claims
  assert(claims.length===1&&claim.fields.kind==='ROUTE'&&!claim.unverified&&!claim.markedReview&&
    isDeepStrictEqual(claim.fields.sources.filter(same),[source]),
    reason('Expected one verified active contribution for the exact citation'))
  assert(typeof number==='string'&&number&&number===number.trim()&&!/\p{Cc}/u.test(number)&&
    r.printedLabel===number&&claim.fields.printedLabel===number&&
    (!claim.assertedFields||claim.assertedFields.includes('printedLabel')),reason('Printed mark differs from route or contribution'))
}

// Compare only signed, committed decisions for this holder. Each exposure
// has its own predecessor even when several were reviewed together.
export const segmentHeadsSQL=`SELECT DISTINCT ON (f->>'source') f->>'source' photo,
 c.mutation_id version,m.request#>>'{p,original}' original,m.request#>>'{p,sourceId}' source_id,
 m.request#>>'{p,plan,sectorId}' sector_id,m.request#>>'{p,guide}' guide,
 m.request#>'{p,edits,0,value,sources}' sources,m.request#>>'{p,edits,0,value,capture}' capture,f frame
 FROM climbing.changes c JOIN climbing.mutations m USING(actor,mutation_id)
 CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN m.request#>>'{p,plan,subject}'='segmentTopo'
 THEN m.request#>'{p,edits,0,value,frames}' END) f
 WHERE c.record_id=$1 AND c.operation='EDIT' AND c.actor='service:rockingest'
 AND m.request#>>'{grant,id}'=c.decision_id AND m.request#>>'{grant,manifest}'=m.request_sha256
 AND m.request#>>'{grant,kind}'='SERVICE' AND m.request#>>'{grant,operation}'='AMEND'
 AND m.request#>>'{p,contract}'='rockingest.guide-revision.v1'
 AND m.request#>>'{p,request}'=c.mutation_id::text AND m.request#>>'{p,plan,actions,0,recordId}'=c.record_id
 AND m.request#>>'{p,edits,0,field}'='segmentTopo'
 ORDER BY f->>'source',c.revision DESC`

export function segmentReview(graph,p,core,histories){
  const [a]=p.plan.actions,[e]=p.edits
  assert(p.operation==='AMEND'&&p.plan.actions.length===1&&p.edits.length===1&&a.decision==='correct',
    'One segment review per cliff')
  const {assessment,value}=e
  assert.deepEqual(e,{assessment,value,field:'segmentTopo',finding:a.finding})
  assert(hex(assessment)&&digestValue([assessment,value])===a.finding,'Unsigned segment review')
  const {sectorRevision,capture,sources,frames}=core.SegmentTopo.parse(value)
  const {sectorId}=p.plan,{recordId:holder}=a
  const records=new Map(),history=histories.get('segments')
  assert(Array.isArray(history),'Missing current exposure history')
  function subject(id,pin){
    const state=graph.get(id),r=available(state)
    assert(!state.createdByHuman&&!state.routeHistory&&!state.beforeArchiveStage,'Protected segment subject '+id)
    if(pin){
      const citation=s=>s.kind==='web'&&s.url===capture&&s.guide===p.guide&&s.sourceId===p.sourceId&&s.subjectId===pin.subjectId
      assert(!state.corrections?.sources&&!Object.hasOwn(state.corrections??{},'printedLabel')&&
        state.contributions?.some(c=>!c.withdrawn&&!c.unverified&&!c.markedReview&&c.fields.sources?.some(citation)),
        'Protected mark or missing active contribution '+id)
    }
    records.set(id,r)
    return r
  }
  assert(subject(holder).revision===a.revision&&subject(sectorId).revision===sectorRevision,'Stale cliff or sector')
  // Check the whole transaction scope for restricted copies, irrespective of frame order.
  for(const frame of frames){
    for(const ref of frame.routes)subject(ref.id,ref)
    for(const s of frame.segments)for(const b of s.bindings)if(b.pitch)subject(b.pitch.id,b.pitch)
  }
  const layers=[]
  for(const frame of frames){
    const prior=history.find(row=>row.photo===frame.source)
    assert((prior?.version??null)===frame.previous&&(!prior||prior.original===p.original&&prior.source_id===p.sourceId&&
      prior.guide===p.guide&&prior.sector_id===sectorId&&prior.capture===capture),
      'Stale or conflicting exposure. Inspect the current segment decision')
    // Dropping a binding must not evade a hold or correction on its prior target.
    if(prior){
      for(const pin of prior.frame.routes)subject(pin.id,pin)
      for(const line of prior.frame.segments)for(const {pitch} of line.bindings)if(pitch)subject(pitch.id,pitch)
    }
    const {layer,photo}=core.projectSegments(records,holder,{frame,capture,sources,version:p.request,
      guide:p.guide,sourceId:p.sourceId,original:p.original,sectorId})
    for(const id of records.keys()){
      const state=graph.get(id)
      const protectedIds=new Set(state.suppressedMediaIds)
      assert(![photo.id,photo.assetId,frame.source].some(k=>protectedIds.has(k)),'Suppressed exposure')
      for(const m of [...state.record.media,...(state.corrections?.media??[]),...(state.providerMedia??[]).flatMap(v=>v.media)]){
        if(m.id===photo.id||m.assetId===photo.assetId||m.sha256===frame.source)
          assert(!protectedIds.has(m.id)&&(!m.visibility||m.visibility==='PUBLIC')&&m.status==='READY'&&
            m.sha256===frame.source&&!m.documentaryPhoto,'Restricted or conflicting exposure')
      }
    }
    layers.push(layer)
  }
  return layers
}

function webGallery(graph,p,core,histories){
  const {actions,sectorId}=p.plan
  const {field,value}=p.edits[0],mixed=field==='webSourcePanel',panel=mixed||field==='webPanel'
  const past=field==='webHistoryPanel'
  assert(p.operation==='AMEND'&&(panel||past||field==='webPhoto'),'Expected webPanel, webSourcePanel, webHistoryPanel or webPhoto')
  const {asset,caption,sectorRevision,parent,members}=value
  assert.deepEqual(value,{asset,caption,sectorRevision,parent,members})
  const sector=available(graph.get(sectorId)),holder=referenced(graph,parent)
  assert(sector.kind==='SECTOR'&&sector.revision===sectorRevision&&available(graph.get(parent.id))===holder&&
    ((past&&holder===sector)||(holder.kind==='CLIFF'&&holder.parentId===sectorId)),'Stale cliff or sector')
  assert(Array.isArray(members)&&members.length>=1&&members.length<=64&&
    (panel?actions.length===members.length+1:past?actions.length===members.length:members.length===1&&actions.length===1),'Missing gallery actions')
  const ids=panel||past?members.map(m=>m.id):[]
  const shared=webImage(p,asset,caption,ids)
  if(mixed){
    assert(asset.web.variant==='original','Use the exact indexed original for a source panel')
    assert(!sector.sourceResolution?.unresolved.includes('parentId'),'Unresolved sector parent')
    // This immutable association revision is distinct from the JPEG digest.
    // Every link signs the complete ordered panel, including both assessments.
    shared.versionId='web-panel:'+actions[0].finding
  }
  const marks=new Set(),subjects=new Set(),changes=new Map()
  for(const [i,a] of actions.entries()){
    const state=graph.get(a.recordId),r=available(state)
    assert(r.id===a.recordId&&r.revision===a.revision&&Boolean(state.routeHistory)===past&&!state.beforeArchiveStage&&!state.createdByHuman,
      'Stale or protected gallery target '+a.recordId)
    const {assessment,value:link}=p.edits[i]
    const bind=field==='webPanel'&&i>0&&p.edits[i].field==='webBind'
    const input=i?{parent:holder.id,hash:shared.sha256,id:r.id,
      ...(mixed?{panel:actions[0].finding}:{}),
      ...(bind?{request:link.request,mediaRevision:link.mediaRevision}:{})}:value
    assert.deepEqual(p.edits[i],{field:i?(bind?'webBind':'webLink'):field,assessment,value:input,finding:a.finding},
      'Wrong gallery edit or panel binding for '+r.id)
    assert(a.decision==='enrich'&&hex(assessment)&&a.finding===digestValue([assessment,input]),'Wrong gallery finding')
    let image=shared
    if(panel&&!i)assert.equal(r.id,holder.id,'First action must bind the cliff')
    else{
      const member=members[panel?i-1:i],{number,subjectId}=member
      assert(r.kind==='ROUTE'&&r.parentId===holder.id&&r.climb?.sectorId===sectorId&&
        (holder===sector?r.climb.ownership==='SECTOR'&&r.climb.rockId===null:
          r.climb.ownership==='ROCK'&&r.climb.rockId===holder.id),'Wrong route placement on '+r.id)
      if(mixed)webSourceMember(state,member,assessment,subjects)
      else{
        assert.deepEqual(member,{id:r.id,revision:r.revision,number,subjectId})
        const matches=s=>s.guide===p.guide&&s.sourceId===p.sourceId&&s.subjectId===subjectId&&s.url===asset.web.url
        assert(subjectId&&!state.corrections.sources&&r.sources.filter(matches).length===1&&
          state.contributions.some(c=>!c.withdrawn&&!c.unverified&&!c.markedReview&&c.fields.sources.some(matches)),
          'Expected matching active route source, subject and captured URL')
      }
      if(past){
        // A historical reference changes only the named routes. Its marks belong
        // to this capture, never to the digital numbering or a new rock.
        const h=core.RouteHistorySchema.parse(state.routeHistory)
        assert(!r.generated&&h.original===p.original&&h.guide===p.guide&&h.sourceId===p.sourceId&&
          h.subjectId===subjectId,'Historical source or subject changed')
        assert(typeof number==='string'&&number.trim()===number&&number.length<=80&&!/\p{Cc}/u.test(number)&&
          !Object.hasOwn(state.corrections,'printedLabel')&&!state.suppressedMediaIds?.includes(shared.sha256),
          'Invalid or protected historical mark')
        image=webImage(p,asset,caption+' · Mark '+number,ids)
      }
      assert(number&&(r.printedLabel===number||past&&r.printedLabel==null)&&!marks.has(normalize(number))&&
        !r.verification?.unverified.some(m=>['printedLabel','sources'].includes(m.field)),'Missing, duplicate or unverified mark on '+r.id)
      marks.add(normalize(number))
    }
    const old=bind?standalonePhoto(p,state,members[i-1],link,histories.get(r.id)):null
    const other=m=>!old||m.id!==old.id
    const prior=[...r.media.filter(other),...(state.providerMedia??[]).flatMap(s=>s.media),
      ...(state.corrections.media??[]).filter(other)]
    if(mixed){
      const refs=[image.id,image.assetId,image.sha256,'guide-photo:'+image.sha256]
      assert(!r.sourceResolution?.unresolved.some(key=>['parentId','climb','sources','printedLabel','media'].includes(key)),
        'Unresolved gallery placement, source, mark or media on '+r.id)
      assert(!state.suppressedMediaIds?.some(id=>refs.includes(id))&&
        !state.contributions.some(c=>c.fields.media?.some(m=>refs.includes(m.id)||refs.includes(m.assetId)||m.sha256===image.sha256))&&
        !prior.some(m=>[m.publication?.photoSha256,m.publication?.originalSha256,m.imageView?.originalSha256,
          m.preparation?.originalSha256].includes(image.sha256))&&
        !r.climb?.drawings.some(d=>refs.includes(d.photoId)||d.photoSha256===image.sha256),
        'Protected, previously contributed or drawn original on '+r.id)
    }
    assert(!prior.some(m=>m.id===image.id||m.assetId===image.assetId||m.sha256===image.sha256)&&
      !state.suppressedMediaIds?.some(id=>[image.id,image.assetId].includes(id)),'Existing or suppressed gallery asset')
    const local=state.corrections.media??r.media
    const patch={media:bind?local.map(m=>other(m)?m:image):[...local,image]}
    // Without a saved order the provider resolver puts local photos first.
    // Keep the existing lead view and append the new plate after all of them.
    const append=!bind&&state.providerMedia?.length&&r.presentation
    if(append&&!state.corrections.presentation)
      patch.presentation={...r.presentation,mediaOrder:[...r.presentation.mediaOrder,image.id]}
    const next=core.editRecord(state,{expectedRevision:r.revision,mutationId:p.request,patch,reset:[]})
    if(past){
      assert.deepEqual(next.routeHistory,state.routeHistory)
      core.RecordStateSchema.parse(next)
    }
    // Provider views can be projected after local ones. Keep their relative
    // order, visibility, content and every explicit presentation choice.
    const expected={...r,revision:r.revision+1}
    if(!r.grouping&&next.record.grouping)expected.grouping={membership:'AUTOMATIC',nameComponents:[]}
    const record=structuredClone(next.record)
    assert.deepEqual(record.media.filter(m=>m.id===image.id),[image])
    record.media=bind?record.media.map(m=>m.id===image.id?old:m):record.media.filter(m=>m.id!==image.id)
    if(append)expected.presentation={...r.presentation,mediaOrder:[...r.presentation.mediaOrder,image.id]}
    assert.deepEqual(record,expected)
    assert.deepEqual(next.suppressedMediaIds??[],state.suppressedMediaIds??[])
    assert.deepEqual(next.providerMedia,state.providerMedia)
    assert.deepEqual(next.corrections,{...state.corrections,...patch})
    assert.deepEqual(next.contributions,state.contributions)
    changes.set(r.id,next)
  }
  // The signer authenticates the page and index. Keep the public credit
  // grounded in an exact, active page citation, never a publisher-root guess.
  if(mixed)assert(members.some(({source:s})=>s.sourceId===p.sourceId&&(s.guide??s.title)===p.guide&&s.url===asset.web.url),
    'No reviewed member cites the exact capture URL, guide and source')
  return changes
}

const spatialSubject=s=>s==='cartography'||s==='walkingNetwork'
// Some retained machine-generated shapes entered as corrections at backfill,
// sometimes starting after revision one. Require a contiguous history, the
// sealed backfill or a recognised owner mutation, and the actual field delta.
// A snapshot attests the migration, not who selected a border. Inspect
// immutable originals by primary key, never by geometry similarity or name.
// Share both templates with the read-only projector and the locked owner.
export const spatialGateSQL=`WITH history AS (__HISTORY__), seeds AS (
 SELECT r.id,c.revision,c.state,c.mutation_id,c.decision_id,c.state#>'{record,spatial}' s,
        c.actor='migration:climbing-core' AND c.operation='CREATE' migrated
 FROM climbing.records r CROSS JOIN LATERAL (
   SELECT revision,state,mutation_id,decision_id,actor,operation FROM climbing.changes
   WHERE record_id=r.id ORDER BY revision LIMIT 1
 ) c WHERE r.id=ANY($1::text[]) AND r.state#>>'{record,kind}' IN ('REGION','AREA','SECTOR')
), originals AS (
 SELECT t.*,b.snapshot_id IS NOT NULL sealed,
   dev.payload->'data' native,dev.legacy_id IS NOT NULL has_native,
   provider.members,provider.same,provider.same_point,provider.same_shape,
   EXISTS(SELECT FROM jsonb_array_elements(t.state->'contributions') claim
     WHERE claim->>'withdrawn'='false' AND
     claim#>'{fields,spatial,point}'=s->'point' AND claim#>'{fields,spatial,footprint}'=s->'footprint') same_claim
 FROM seeds t
 LEFT JOIN climbing.backfills b ON b.snapshot_id=t.mutation_id AND b.snapshot_sha256=t.decision_id
 LEFT JOIN climbing.imported_records dev ON dev.origin='rockdev' AND dev.legacy_id='containers:'||t.id
 LEFT JOIN LATERAL (
   SELECT bool_or(point_match) same_point,bool_or(shape_match) same_shape,
     bool_or(point_match AND shape_match) same,
     max(n) FILTER (WHERE point_match AND shape_match) members
   FROM (
     SELECT d->'position'=s->'point' point_match,d->'footprint'=s->'footprint' shape_match,
       CASE WHEN d->>'boulder_count' ~ '^[0-9]{1,8}$' THEN (d->>'boulder_count')::int END n
     FROM (SELECT item->>'key' ref FROM jsonb_array_elements(t.state->'contributions') item
           WHERE left(item->>'key',16)='climbing_ingest:' LIMIT 128) claims
     CROSS JOIN (VALUES ('MEMBERS'),('PUBLIC')) audiences(audience)
     JOIN climbing.imported_records i ON i.origin='rockdb'
       AND i.legacy_id='places:'||audience||':'||substr(ref,17)
       AND i.snapshot_id=b.snapshot_id AND i.record_id=t.id AND i.payload->>'type'='places'
     CROSS JOIN LATERAL (SELECT i.payload->'data' d) place
   ) tests
 ) provider ON true
 WHERE t.migrated
), evidence AS (
 SELECT o.*,
   coalesce(sealed AND state->>'createdByHuman'='false' AND s=state#>'{corrections,spatial}'
    AND NOT (s ? 'measurement') AND (same OR same_claim)
    AND (NOT has_native OR (
      native->>'id'=id AND native->>'source_kind'='CATALOG' AND native->>'footprint_mode'='AUTOMATIC'
      AND native->>'last_human_editor_id' IS NULL AND native->>'created_by' IS NULL
      AND native->>'projection_actor_user_id' IS NULL AND native->>'created_by_service' IS NOT NULL
      AND (native->>'last_human_edit_at' IS NULL OR native->>'last_human_edit_at'=native->>'created_at')
      AND EXISTS(SELECT FROM climbing.imported_records i WHERE i.origin='rockdev' AND
         i.legacy_id='containers:'||o.id AND i.snapshot_id=o.mutation_id AND i.record_id=o.id
         AND i.payload->>'type'='containers')
    )),false) proven
 FROM originals o
)
SELECT h.record_id,h.head,h.revision,h.field,h.machine AND coalesce(e.proven,true) machine,
 CASE WHEN e.id IS NOT NULL THEN jsonb_build_object(
   'sealed',e.sealed,'providerPointMatch',coalesce(e.same_point,false),'providerOutlineMatch',coalesce(e.same_shape,false),
   'sameProviderRow',coalesce(e.same,false),'sameContributionGeometry',e.same_claim,
   'memberDerived',coalesce(e.members>0,false),'catalogAutomatic',coalesce(e.native->>'source_kind'='CATALOG'
     AND e.native->>'footprint_mode'='AUTOMATIC',false),
   'curated',coalesce(e.native->>'footprint_mode'='CURATED',false),
   'nativeEditor',e.native->>'last_human_editor_id' IS NOT NULL OR e.native->>'created_by' IS NOT NULL
     OR e.native->>'projection_actor_user_id' IS NOT NULL,
   'verifiedProviderCopy',e.proven) END migration
FROM history h LEFT JOIN evidence e ON h.record_id=e.id AND h.revision=e.revision AND h.field='spatial'`

export const spatialInspectionSQL=`WITH audit AS (__GATED__), target AS (
 SELECT id,revision,state,state#>'{record,spatial}' s FROM climbing.records
 WHERE id=ANY($1::text[]) AND state#>>'{record,visibility}'='PUBLIC'
 AND state#>>'{record,stage}'<>'ARCHIVED' AND state#>>'{record,kind}' IN ('REGION','AREA','SECTOR','CLIFF','BOULDER')
), events AS (
 SELECT r.id,c.*,lag(c.state) OVER w previous,lag(c.revision) OVER w prior
 FROM target r CROSS JOIN LATERAL (
  SELECT revision,state,actor,operation,mutation_id,decision_id FROM climbing.changes
  WHERE record_id=r.id AND revision<=r.revision ORDER BY revision DESC LIMIT 512
 ) c WINDOW w AS (PARTITION BY r.id ORDER BY c.revision)
), transitions AS (
 SELECT e.id,e.revision,e.operation,a.machine,a.migration,
   e.state#>'{corrections,spatial}' IS DISTINCT FROM previous#>'{corrections,spatial}' correction_changed,
   e.state#>'{record,spatial}' IS DISTINCT FROM previous#>'{record,spatial}' geometry_changed,
   -- A legacy import may have preceded public visibility. Reveal only
   -- classifications about geometry still identical on the public head.
   CASE WHEN a.migration IS NOT NULL AND e.state#>'{record,spatial}'=r.s
     AND e.state#>'{corrections,spatial}'=r.s THEN 'MIGRATION'
    WHEN e.state#>>'{record,visibility}' IS DISTINCT FROM 'PUBLIC' THEN 'RESTRICTED'
    WHEN e.prior IS NOT NULL AND e.prior<>e.revision-1 THEN 'GAP'
    WHEN a.migration IS NOT NULL THEN 'MIGRATION'
    WHEN e.prior IS NULL AND e.revision<>1 THEN 'UNRESOLVED_START'
    WHEN e.state#>>'{record,spatial,measurement,method}'='MANUAL' THEN 'MANUAL'
    WHEN e.actor='service:rockingest' AND a.machine AND e.state#>'{record,spatial,evidenceIds}' ? 'rockingest:cartography:v1' THEN 'SIGNED_RESIDENT'
    WHEN e.actor='service:rockexplorer:guide-photos' AND a.machine THEN 'PROVIDER_MEDIA'
    WHEN e.actor='service:rockexplorer:retire-legacy-inputs' AND a.machine THEN 'PROVIDER_RETIREMENT'
    WHEN e.actor ~ '^(user:)?[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN 'USER'
    WHEN e.state#>'{derivations,spatial}'=e.state#>'{record,spatial}' THEN 'DERIVATION'
    WHEN e.actor LIKE 'service:%' THEN 'SERVICE'
    ELSE 'UNKNOWN' END origin
 FROM events e JOIN target r ON r.id=e.id LEFT JOIN audit a ON a.record_id=e.id AND a.revision=e.revision AND a.field='spatial'
), changes AS (
 SELECT * FROM transitions WHERE correction_changed OR geometry_changed
)
SELECT jsonb_build_object('head',r.revision,'firstObserved',min(e.revision),'continuous',count(*)=r.revision-min(e.revision)+1,
 'correctionMatchesStored',r.s=r.state#>'{corrections,spatial}',
 'measured',r.s ? 'measurement','manual',coalesce(r.s#>>'{measurement,method}'='MANUAL',false),
 'residentMarker',r.s->'evidenceIds' ? 'rockingest:cartography:v1',
 'spatialConfirmation',EXISTS(SELECT FROM jsonb_array_elements(r.state->'confirmations') x WHERE x->>'field'='spatial'),
 'historyCheck',CASE WHEN NOT (r.state->'corrections' ? 'spatial') THEN 'NO_CORRECTION'
    WHEN (SELECT bool_and(machine) FROM audit WHERE record_id=r.id AND field='spatial') THEN 'MACHINE_CHAIN'
    ELSE 'PROTECTED_OR_UNRESOLVED' END,
 'providerRetirement',(SELECT jsonb_build_object('revision',c.revision,'receipt',m.request_sha256)
    FROM climbing.changes c JOIN climbing.mutations m USING(actor,mutation_id)
    WHERE c.record_id=r.id AND c.revision BETWEEN r.revision-511 AND r.revision
    AND r.state#>>'{record,kind}' IN ('CLIFF','BOULDER')
    AND c.actor='service:rockexplorer:retire-legacy-inputs' AND c.operation='SOURCE_WITHDRAWAL'
    AND m.request->>'operation'='RETIRE_LEGACY_INPUTS' AND m.response->'records' ? r.id
    AND m.response->>'hash'=m.request_sha256 AND c.state#>>'{record,visibility}'='PUBLIC'
    ORDER BY c.revision DESC LIMIT 1),
 'migration',(SELECT migration FROM changes WHERE id=r.id AND origin='MIGRATION'),
 'changeCount',(SELECT count(*) FROM changes WHERE id=r.id),
 'events',(SELECT jsonb_agg(CASE WHEN origin='RESTRICTED' THEN jsonb_build_object('origin',origin)
   ELSE jsonb_build_object('revision',revision,'origin',origin,'correctionChanged',correction_changed,
    'storedChanged',geometry_changed,'verifiedTransition',machine) END ORDER BY revision)
   FROM (SELECT * FROM changes WHERE id=r.id ORDER BY revision DESC LIMIT 16) recent)
) result FROM target r JOIN events e ON e.id=r.id
GROUP BY r.id,r.revision,r.state,r.s HAVING bool_or(e.revision=r.revision AND e.state=r.state)`

export const spatialSQL=spatialGateSQL.replace('__HISTORY__',()=>fieldHistorySQL(['spatial','line','pathSections','traceComparisons','segmentIds',
  'parkingId','rockIds','name','description','approachTerminal'],['spatial']))
export const inspectSpatialSQL=spatialInspectionSQL.replace('__GATED__',()=>spatialSQL)
function fieldHistorySQL(fields,migration){
  const quote=k=>"'"+k+"'"
  return `WITH wanted AS (
 SELECT id,revision FROM climbing.records WHERE id=ANY($1::text[]) AND
 (state->'corrections') ?| ARRAY[${fields.map(quote).join(',')}]
), audit AS (
 SELECT w.id,w.revision AS head,c.revision,c.actor,c.operation,c.decision_id,c.mutation_id,
 c.state->'corrections' AS fields,c.state->>'createdByHuman' AS human
 FROM wanted w JOIN climbing.changes c ON c.record_id=w.id WHERE c.revision>w.revision-512
), transitions AS (
 SELECT *,lag(fields) OVER (PARTITION BY id ORDER BY revision) AS prior,
 min(revision) OVER (PARTITION BY id) AS first,count(*) OVER (PARTITION BY id) AS total FROM audit
)
SELECT t.id AS record_id,t.head::integer AS head,t.revision,k.field,coalesce(
 (t.revision=t.first AND t.actor='migration:climbing-core' AND t.operation='CREATE'
  AND t.human='false' AND k.field IN (${migration.map(quote).join(',')}) AND EXISTS (SELECT 1 FROM climbing.backfills b
   WHERE b.snapshot_id=t.mutation_id AND b.snapshot_sha256=t.decision_id))
 OR ((t.revision>t.first OR t.first=1) AND (
  ((t.operation='EDIT' OR (t.operation='CREATE' AND t.revision=1 AND t.human='false'
     AND k.field='spatial' AND m.request#>>'{p,plan,subject}'='placeTree'
     AND t.fields#>'{spatial,evidenceIds}' ? 'rockingest:cartography:v1'))
   AND t.actor='service:rockingest'
   AND m.request#>>'{p,contract}'='rockingest.guide-revision.v1'
   AND m.request#>>'{p,request}'=t.mutation_id::text
   AND m.request#>>'{grant,id}'=t.decision_id AND m.request#>>'{grant,kind}'='SERVICE'
   AND m.request#>>'{grant,manifest}'=m.request_sha256)
  OR (k.field='spatial' AND t.operation='CREATE' AND t.revision=1 AND t.human='false'
   AND t.actor='service:rockingest' AND m.request->>'contract'='rockingest.guide-branch.v1'
   AND m.request#>>'{grant,id}'=t.decision_id AND m.request#>>'{grant,manifest}'=m.request_sha256
   AND m.request->'positions'->(t.id::text)=t.fields->'spatial'
   AND t.fields#>>'{spatial,evidenceIds,0}'='rockingest:cartography:v1'
   AND t.fields#>>'{spatial,evidenceIds,3}'=m.request->>'original')
  OR (k.field='spatial' AND t.operation='MEDIA' AND t.actor='service:rockexplorer:guide-photos'
   AND m.request->>'operation' IN ('PUBLISH_VERIFIED_GUIDE_PHOTOS','REVIEW_GUIDE_PLACEMENT_AND_MEDIA')
   AND t.decision_id ~ '^guide-photos:[a-f0-9]{64}$' AND
    (t.decision_id='guide-photos:'||(m.request->>'planDigest') OR m.request ?& ARRAY['plan','before','after']
     OR (t.decision_id='guide-photos:'||m.request_sha256 AND m.request ?& ARRAY['changes','manifest','after'])))
  OR (k.field='spatial' AND t.operation='SOURCE_WITHDRAWAL' AND t.actor='service:rockexplorer:retire-legacy-inputs'
   AND m.request->>'operation'='RETIRE_LEGACY_INPUTS' AND t.decision_id ~ '^owner-cutover:[a-f0-9]{64}$'
   AND m.request ?& ARRAY['plan','before','after'])
 )),false) AS machine
FROM transitions t CROSS JOIN (VALUES ${fields.map(k=>'('+quote(k)+')').join(',')}) k(field)
LEFT JOIN climbing.mutations m ON m.actor=t.actor AND m.mutation_id=t.mutation_id
WHERE t.total=t.head-t.first+1 AND t.fields ? k.field AND t.fields->k.field IS DISTINCT FROM t.prior->k.field`
}

// The editor chooses the places, names and membership. Project only the
// consequences of those choices. A seal binds the full write set, including
// unchanged physical owners whose climbs repeat the old ancestry.
const placeKinds=['REGION','AREA','SECTOR']
const treeFields=['parentId','climb','grouping','stage','name','sectorId','sectorIds','rockIds']
export const treeSQL=fieldHistorySQL(treeFields,['parentId','climb','grouping','sectorId','sectorIds'])

// Supplement only the unresolved climb transitions. Keep full snapshots in
// the private projector. Never turn a MEDIA receipt into general edit rights.
export const treePhotoSQL=`WITH events AS (
 SELECT c.record_id,c.revision,c.mutation_id,c.actor,c.decision_id,c.operation,c.state,
 lag(c.state) OVER w previous,r.revision head,count(*) OVER (PARTITION BY r.id) total
 FROM climbing.records r JOIN climbing.changes c ON c.record_id=r.id
 WHERE r.id=ANY($1::text[]) AND c.revision>r.revision-512
 WINDOW w AS (PARTITION BY r.id ORDER BY c.revision)
)
SELECT e.record_id,e.revision,e.head::integer,'treePhoto' AS field,
 m.request->'after'->>e.record_id AS digest,e.state AS snapshot,
 ARRAY(SELECT key FROM jsonb_object_keys(e.state#>'{record,climb}') key
       WHERE e.state#>'{record,climb}'->key IS DISTINCT FROM e.previous#>'{record,climb}'->key
       ORDER BY key) AS changed
FROM events e JOIN climbing.mutations m ON m.actor=e.actor AND m.mutation_id=e.mutation_id
WHERE e.total=e.head AND e.revision>1 AND e.actor='service:rockexplorer:guide-photos'
 AND e.operation='MEDIA' AND e.state->>'createdByHuman'='false'
 AND e.state#>'{corrections,climb}'=e.state#>'{record,climb}'
 AND (e.state#>'{record,climb}') - ARRAY['processing','rockId','ownership'] =
     (e.previous#>'{record,climb}') - ARRAY['processing','rockId','ownership']
 AND e.decision_id ~ '^guide-photos:[a-f0-9]{64}$' AND (
  (m.request->>'operation'='PUBLISH_VERIFIED_GUIDE_PHOTOS'
    AND e.decision_id='guide-photos:'||(m.request->>'planDigest')
    AND m.request->'before' ? e.record_id)
  OR (m.request->>'operation'='REVIEW_GUIDE_PLACEMENT_AND_MEDIA'
    AND e.decision_id='guide-photos:'||m.request_sha256
    AND m.request ?& ARRAY['changes','manifest','after']))
UNION ALL
-- Diagnostic evidence only. Compare the public climb on both sides of
-- the correction, including removed keys. Never classify a window edge.
SELECT e.record_id,e.revision,e.head::integer,
 CASE WHEN e.actor ~ '^(user:)?[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      THEN 'treeUserDelta' ELSE 'treeUnknownDelta' END,NULL,NULL,
 ARRAY(SELECT key FROM unnest(ARRAY['areaId','regionId','sectorId','routeId','rockId',
        'ownership','omissions','processing','drawings','locationHint','schemaVersion']) key
       WHERE e.state#>'{record,climb}'->key IS DISTINCT FROM e.previous#>'{record,climb}'->key
       ORDER BY key)
FROM events e
WHERE e.total=e.head AND e.revision>1 AND e.state#>'{corrections,climb}' IS NOT NULL
 AND e.state#>'{corrections,climb}' IS DISTINCT FROM e.previous#>'{corrections,climb}'`

// A rejection never produces a projection or a seal. Only the offline,
// unsealed preview can collect more than the first failing dependency.
class TreeBlock extends Error {
  constructor(r,fields,reason,code,details={}){
    const changed=Object.keys(fields).sort().flatMap(k=>k!=='climb'?[k]:
      ['areaId','regionId','sectorId','omissions'].filter(key=>!isDeepStrictEqual(r.climb[key],fields.climb[key]))
        .map(key=>'climb.'+key))
    const id=uuid(r.id)?r.id:null
    super('Tree '+r.kind+' '+(id??'dependency')+' r'+r.revision+' '+changed.join(',')+'. '+reason)
    this.row={id,kind:r.kind,revision:r.revision,changed,code,...details}
  }
}

function treeProtection(state,fields,histories,graph,core){
  const {record:r}=state,c=r.climb
  const events=histories.get(r.id)??[]
  const block=(reason,code,details)=>{throw new TreeBlock(r,fields,reason,code,details)}
  if(state.createdByHuman)block('Human-owned place or dependency','HUMAN_OWNED')
  if(fields.stage==='ARCHIVED'&&state.confirmations?.length)block('Confirmed place','CONFIRMED')
  // The only exception to the shared protection check is the existing
  // verified photo path. A user delta can only explain a refusal.
  if(fields.climb&&state.corrections.climb&&!state.confirmations?.some(x=>x.field==='climb')){
    const history=events.filter(e=>e.field==='climb')
    const unresolved=history.filter(e=>e.machine!==true)
    if(unresolved.length&&history.every(e=>e.head===r.revision)){
      const same=(a,b)=>core.canonicalValue(a)===core.canonicalValue(b)
      const deltas=new Map(events.filter(e=>['treeUserDelta','treeUnknownDelta'].includes(e.field)&&
        e.head===r.revision).map(e=>[e.revision,e]))
      const user=e=>deltas.get(e.revision)?.field==='treeUserDelta'
      unresolved.sort((a,b)=>Number(user(b))-Number(user(a))||Number(a.revision)-Number(b.revision))
      const witnesses=unresolved.map(e=>{
        const proof=events.find(x=>x.field==='treePhoto'&&x.revision===e.revision&&x.head===r.revision)
        if(!(proof&&proof.snapshot.record.id===r.id&&proof.snapshot.record.revision===Number(e.revision)&&
            hex(proof.digest)&&sha(core.canonicalValue(proof.snapshot))===proof.digest)){
          const delta=deltas.get(e.revision)
          block((user(e)?'Human climb correction':'Human or unresolved climb correction')+' at r'+Number(e.revision)+
            '. No matching verified photo receipt',user(e)?'HUMAN_CORRECTION':'MACHINE_PROOF_UNAVAILABLE',
            {field:'climb',eventRevision:Number(e.revision),...(delta?{keys:delta.changed}:{})})
        }
        return {revision:Number(e.revision),fields:proof.changed}
      }).sort((a,b)=>a.revision-b.revision)
      const oldSector=graph.get(c.sectorId)?.record,oldArea=graph.get(c.areaId)?.record
      if(!(oldSector?.kind==='SECTOR'&&oldSector.parentId===c.areaId&&oldArea?.kind==='AREA'&&
          oldArea.parentId===c.regionId&&same(c,state.corrections.climb)&&
          Object.keys(fields).length===1&&same({...c,areaId:fields.climb.areaId,regionId:fields.climb.regionId},fields.climb)))
        block('Photo correction protects physical ownership. Only copied areaId and regionId may follow a move',
          'PHOTO_SCOPE',{field:'climb'})
      return witnesses
    }
  }
  protect(state,Object.keys(fields).sort(),histories,fields)
}

// Only consult correction history for the selected branches. Walking
// references can cross the parent chain and are checked separately.
function treeAuditIds(graph,p){
  const roots=new Set(p.plan.actions.map(a=>a.recordId))
  return [...graph.values()].filter(({record:r,corrections})=>{
    if(r.stage==='ARCHIVED'||!treeFields.some(k=>Object.hasOwn(corrections,k)))return false
    if(['PARKING','PATH_SEGMENT','APPROACH'].includes(r.kind))return true
    if([r.climb?.sectorId,r.climb?.areaId,r.climb?.regionId,r.climb?.rockId,r.climb?.routeId].some(id=>roots.has(id)))return true
    for(let node=r;node;node=graph.get(node.parentId)?.record)if(roots.has(node.id))return true
    return false
  }).map(s=>s.record.id)
}

// A new source reference cannot redirect a current or retired catalogue ID.
export function treeAlias(sourceId,key){
  const h=sha(JSON.stringify(['rockingest.place-alias.v1',sourceId,key]))
  return [h.slice(0,8),h.slice(8,12),'8'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20,32)].join('-')
}

// The signer separately verifies the original bytes and the retained signed
// index entry. Recompute the private journal proof under the owner write lock.
// Pair each holder with its nominated child, never with an arbitrary sibling.
export const retiredPositionSQL=`WITH pairs AS (
 SELECT * FROM unnest($1::text[],$2::text[]) AS p(holder,child)
), targets AS (
 SELECT p.*,r.revision head,r.state current_state,d.revision child_head,d.state child_state
 FROM pairs p JOIN climbing.records r ON r.id=holder JOIN climbing.records d ON d.id=child
 WHERE r.state#>>'{record,visibility}'='PUBLIC' AND d.state#>>'{record,visibility}'='PUBLIC'
 AND d.state#>>'{record,parentId}'=holder AND d.revision BETWEEN 1 AND 128
), retirements AS (
 SELECT t.*,c.revision retired,c.state withdrawn,b.state prior,m.request_sha256 receipt,
 m.request->'before'->>holder before_hash,m.request->'after'->>holder after_hash
 FROM targets t JOIN climbing.changes c ON c.record_id=holder AND c.revision BETWEEN head-511 AND head
 JOIN climbing.changes b ON b.record_id=holder AND b.revision=c.revision-1
 JOIN climbing.mutations m ON m.actor=c.actor AND m.mutation_id=c.mutation_id
 CROSS JOIN LATERAL (SELECT m.request#>'{plan,items}'->holder item) i
 WHERE c.operation='SOURCE_WITHDRAWAL' AND c.actor='service:rockexplorer:retire-legacy-inputs'
 AND c.decision_id ~ '^owner-cutover:[a-f0-9]{64}$'
 AND m.request->>'operation'='RETIRE_LEGACY_INPUTS'
 AND m.request#>>'{plan,contract}'='rockexplorer.retire-legacy-inputs.v1'
 AND m.response->>'mutationId'=c.mutation_id::text AND m.response->>'hash'=m.request_sha256
 AND m.response->'records' ? holder AND item->'children' ? child AND item->>'rev'=b.revision::text
 AND item->>'kind'=current_state#>>'{record,kind}' AND item->>'parent'=current_state#>>'{record,parentId}'
 AND c.state#>>'{record,visibility}'='PUBLIC' AND b.state#>>'{record,visibility}'='PUBLIC'
 AND c.state->'contributions'=current_state->'contributions'
), journals AS (
 SELECT t.holder,c.*,lag(c.state#>>'{contributions,0,fields,visibility}') OVER
   (PARTITION BY t.holder ORDER BY c.revision) previous_visibility,min(c.revision) OVER (PARTITION BY t.holder) first
 FROM targets t JOIN climbing.changes c ON c.record_id=t.holder AND c.revision>t.head-512 AND c.revision<=t.head
)
SELECT holder,head::integer,child,child_head::integer,retired::integer,receipt,prior,withdrawn,before_hash,after_hash,
 birth.mutation_id creation,birth.decision_id decision,birth.state#>'{contributions,0}' claim,
 (SELECT count(*)=head-min(j.revision)+1 AND bool_and(coalesce(
    (j.revision<>j.first OR (j.actor='migration:climbing-core' AND j.operation='CREATE'
       AND EXISTS(SELECT FROM climbing.backfills f WHERE f.snapshot_id=j.mutation_id AND f.snapshot_sha256=j.decision_id)))
    AND (j.revision<>head OR j.state=current_state)
    AND j.state->>'createdByHuman'='false'
    AND NOT (j.state ?| ARRAY['confirmations','pendingCorrections','reviewHold','pendingUpdate','pendingCompletion'])
    AND j.state#>'{record,spatial}'=current_state#>'{record,spatial}'
    AND j.state#>'{contributions,0,fields,spatial}'=current_state#>'{record,spatial}'
    AND j.state#>>'{record,parentId}'=current_state#>>'{record,parentId}'
    AND j.state#>>'{record,kind}'=current_state#>>'{record,kind}'
    AND (j.state#-'{contributions,0,fields,visibility}')->'contributions'=
       (CASE WHEN j.revision<retired THEN prior ELSE withdrawn END#-'{contributions,0,fields,visibility}')->'contributions'
    AND (j.revision=j.first OR j.previous_visibility=j.state#>>'{contributions,0,fields,visibility}'
      OR (j.actor='service:rockexplorer:public-records' AND j.operation='EDIT'
       AND j.previous_visibility='MEMBERS' AND j.state#>>'{contributions,0,fields,visibility}'='PUBLIC'))
    AND CASE WHEN j.revision<retired THEN NOT (j.state->'corrections' ? 'spatial')
        ELSE j.state#>'{corrections,spatial}'=current_state#>'{record,spatial}' END,false))
  FROM journals j WHERE j.holder=t.holder) continuous,
 (SELECT count(*)=child_head AND bool_or(h.actor='service:rockexplorer:guide-photos'
    AND h.state#>'{record,media}'=child_state#>'{record,media}')
    AND bool_and(coalesce(
    (h.revision<>child_head OR h.state=child_state)
    AND h.state->>'createdByHuman'='false'
    AND NOT (h.state ?| ARRAY['confirmations','pendingCorrections','reviewHold','pendingUpdate','pendingCompletion'])
    AND h.state->'contributions'=child_state->'contributions'
    AND h.state#>'{record,sources}'=child_state#>'{record,sources}'
    AND h.state#>>'{record,visibility}'='PUBLIC' AND h.state#>>'{record,stage}'<>'ARCHIVED'
    AND h.state#>>'{record,climb,sectorId}'=current_state#>>'{record,parentId}'
    AND (h.revision=1 OR (h.state#>>'{record,parentId}'=holder AND h.state#>>'{record,climb,rockId}'=holder
      AND h.state#>>'{record,climb,ownership}'='ROCK' AND (
       (h.revision=2 AND h.actor='service:rockexplorer:guide-problem-rebuild' AND h.operation='SOURCE_WITHDRAWAL'
        AND m.request->>'operation'='RESOLVE_GUIDE_PROBLEM_ROCKS' AND m.response->'records' ? child
        AND m.request->'before' ? child AND m.request->'after' ? child AND m.response->>'hash'=m.request_sha256
        AND m.response->>'mutationId'=h.mutation_id::text)
       OR (h.revision>2 AND h.actor='service:rockexplorer:guide-photos' AND h.operation='MEDIA'
        AND m.request->>'operation'='PUBLISH_VERIFIED_GUIDE_PHOTOS' AND m.response->'records' ? child
        AND m.request->'before' ? child AND m.request->'after' ? child AND m.response->>'hash'=m.request_sha256
        AND m.response->>'mutationId'=h.mutation_id::text AND h.decision_id ~ '^guide-photos:[a-f0-9]{64}$')
       OR (h.revision>2 AND h.actor='service:rockexplorer:guide-stage' AND h.operation='EDIT' AND m.request->>'operation'='GUIDE_STAGE'
        AND m.request->>'mutation'=h.mutation_id::text AND h.decision_id='guide-stage:'||(m.request->>'planHash'))
    ))),false))
  FROM climbing.changes h LEFT JOIN climbing.mutations m ON m.actor=h.actor AND m.mutation_id=h.mutation_id
  WHERE h.record_id=child AND h.revision BETWEEN 1 AND child_head) child_verified
FROM retirements t JOIN climbing.changes birth ON birth.record_id=child AND birth.revision=1
WHERE birth.actor='service:rockingest' AND birth.operation='CREATE'
 AND birth.state#>>'{record,climb,ownership}'='SECTOR'
 AND birth.state#>>'{record,parentId}'=current_state#>>'{record,parentId}'`

function retiredPosition(graph,p,state,retired,histories,reads){
  const {record:r}=state
  const {revision,receipt,child,photo}=retired
  const {id,revision:childHead,subjectId,evidence}=child
  assert.deepEqual(retired,{revision,receipt,child:{id,revision:childHead,subjectId,evidence},photo})
  assert(uuid(id)&&uuid(subjectId)&&[receipt,evidence,photo].every(hex)&&Number.isSafeInteger(revision)&&revision>1,
    'Expected exact retirement, child, index evidence and shared photo')
  assert(p.plan.subject==='placeTree'&&!p.plan.context.destination&&p.edits.every(e=>
    e.value.mode==='locate'&&(placeKinds.includes(e.value.kind)||e.value.geometry?.withdraw?.retired)),
    'Use a single branch with explicit retired withdrawals and optional container locations')
  const rows=histories.get('retiredPositions')?.filter(x=>x.holder===r.id),proof=rows?.[0]
  assert(rows?.length===1&&proof.head===r.revision&&proof.child===id&&proof.child_head===childHead&&
    proof.retired===revision&&proof.receipt===receipt,'Missing or stale provider retirement and child pair')
  assert(proof.continuous===true&&proof.child_verified===true,'Incomplete, changed or protected provider or child history')
  const {prior,withdrawn}=proof
  assert(digestValue(prior)===proof.before_hash&&digestValue(withdrawn)===proof.after_hash,
    'Retirement snapshots differ from the committed receipt')
  const legacy=prior.contributions[0]
  assert(prior.contributions.length===1&&legacy.key.startsWith('climbing_ingest:')&&legacy.withdrawn===false&&
    !legacy.unverified&&!legacy.markedReview&&prior.record.id===r.id&&prior.record.revision===revision-1&&
    withdrawn.record.id===r.id&&withdrawn.record.revision===revision&&
    isDeepStrictEqual(state.contributions,[{...legacy,withdrawn:true,revision:legacy.revision+1}])&&
    isDeepStrictEqual(withdrawn.contributions,state.contributions)&&!prior.corrections.spatial&&
    [legacy.fields.spatial,prior.record.spatial,withdrawn.record.spatial,withdrawn.corrections.spatial,
      state.corrections.spatial].every(x=>isDeepStrictEqual(x,r.spatial))&&
    !r.spatial.evidenceIds.includes('rockingest:cartography:v1')&&!r.sources.length&&!state.corrections.sources,
    'Expected unchanged provider observation and one exact withdrawn claim')
  const events=histories.get(r.id)?.filter(x=>x.field==='spatial')
  assert(events?.length===1&&Number(events[0].revision)===revision&&events[0].machine===true&&events[0].head===r.revision,
    'Expected only the verified retirement correction')
  const witness=graph.get(id),c=available(witness)
  const sector=available(graph.get(r.parentId)),area=available(graph.get(sector.parentId)),region=available(graph.get(area.parentId))
  for(const node of [r,c,sector,area,region]){
    const s=graph.get(node.id)
    const relevant=k=>node===r||node===c||['parentId','stage','visibility','kind'].includes(k)
    assert(!s.beforeArchiveStage&&!s.routeHistory&&!s.producerMarks?.length&&
      !node.sourceResolution?.unresolved?.some(relevant)&&!node.verification?.unverified?.some(x=>relevant(x.field)),
      'Unresolved placement, ancestry or source')
    reads.add(node.id)
  }
  assert(!r.generated&&!state.confirmations?.length&&!state.corrections.parentId&&!state.priorEditions?.length&&
    sector.kind==='SECTOR'&&sector.id===p.plan.sectorId&&area.kind==='AREA'&&region.kind==='REGION'&&
    c.id===id&&c.revision===childHead&&['PROBLEM','ROUTE'].includes(c.kind)&&c.parentId===r.id&&
    c.climb?.ownership==='ROCK'&&c.climb.rockId===r.id&&!c.climb.routeId&&c.climb.sectorId===sector.id&&
    c.climb.areaId===area.id&&c.climb.regionId===region.id,'Stale or unrelated child or ancestry')
  const claim=witness.contributions[0],source=c.sources[0]
  assert(!witness.createdByHuman&&!witness.confirmations?.length&&!witness.corrections.sources&&
    !witness.priorEditions?.length&&witness.contributions.length===1&&claim.key==='guide_index:'+id&&
    claim.revision===1&&claim.withdrawn===false&&!claim.unverified&&!claim.markedReview&&
    isDeepStrictEqual(claim,proof.claim)&&isDeepStrictEqual(claim.claimIds,[evidence])&&
    isDeepStrictEqual(c.sources,claim.fields.sources)&&c.sources.length===1&&source.kind==='file'&&!source.url&&
    source.guide===p.guide&&source.subjectId===subjectId&&source.sourceId===p.sourceId&&
    claim.fields.kind===c.kind&&claim.fields.parentId===sector.id&&claim.fields.climb?.ownership==='SECTOR'&&
    claim.fields.climb.sectorId===sector.id&&claim.fields.climb.areaId===area.id&&claim.fields.climb.regionId===region.id,
    'Missing unchanged active child index claim')
  const shared=node=>node.media.filter(m=>m.id==='guide-photo:'+photo&&m.sha256===photo&&m.kind==='PHOTO'&&
    m.provider==='CATALOG'&&m.status==='READY'&&(!m.visibility||m.visibility==='PUBLIC')&&m.problemIds?.includes(id))
  const a=shared(r),b=shared(c)
  assert(a.length===1&&b.length===1&&a[0].assetId===b[0].assetId&&a[0].revision===b[0].revision,
    'Expected the same current indexed child photo on both records')
}

// A retired contribution is never a citation. This query proves only that
// the current correction retained an unchanged catalogue observation at
// machine retirement. The live document and PAGE are checked separately.
// The preview and locked owner consume the same bounded history.
export const retainedRockSQL=`WITH events AS (
 SELECT r.id,r.revision head,r.state current_state,c.*,
   r.state#>'{record,spatial}' pos,r.state#>>'{record,parentId}' sector,
   r.state#>>'{contributions,0,key}' claim
 FROM climbing.records r CROSS JOIN LATERAL (
   SELECT revision,state,actor,operation,decision_id,mutation_id FROM climbing.changes
   WHERE record_id=r.id AND revision<=r.revision ORDER BY revision DESC LIMIT 512
 ) c WHERE r.id=$1 AND r.state#>>'{record,kind}' IN ('CLIFF','BOULDER')
), seed AS (
 SELECT * FROM events ORDER BY revision LIMIT 1
), origin AS (
 SELECT e.id FROM seed e
 JOIN climbing.backfills b ON b.snapshot_id=e.mutation_id AND b.snapshot_sha256=e.decision_id
 WHERE e.actor='migration:climbing-core' AND e.operation='CREATE'
   AND e.state#>'{corrections,spatial}' IS NULL AND e.state#>>'{contributions,0,withdrawn}'='false'
   AND (SELECT bool_and(coalesce(i.snapshot_id=b.snapshot_id AND i.record_id=e.id
          AND i.payload->>'type'='places' AND i.payload#>'{data,position}'=e.pos->'point'
          AND i.payload#>'{data,footprint}'=e.pos->'footprint',false))
        FROM climbing.imported_records i WHERE i.origin='rockdb'
        AND i.legacy_id IN ('places:MEMBERS:'||substr(e.claim,17),'places:PUBLIC:'||substr(e.claim,17)))
   AND NOT EXISTS (SELECT FROM climbing.imported_records n WHERE n.origin='rockdb'
     AND n.legacy_id='nodes:'||e.id AND n.payload#>>'{data,provenance,humanEdited}'='true')
   AND NOT EXISTS (
     SELECT FROM climbing.imported_records d WHERE d.origin='rockdev'
       AND d.legacy_id IN ('boulders:'||e.id,'cliffs:'||e.id,'containers:'||e.id) AND NOT coalesce(
          d.record_id=e.id AND d.snapshot_id=b.snapshot_id AND d.payload#>>'{data,id}'=e.id AND
          d.payload->>'type' IN ('boulders','cliffs') AND
          d.payload#>>'{data,position_source}'='CATALOG' AND d.payload#>'{data,location}'=e.pos->'point'
          AND d.payload#>>'{data,created_by}' IS NULL AND d.payload#>>'{data,last_human_editor_id}' IS NULL
          AND (d.payload#>>'{data,last_human_edit_at}' IS NULL OR
               d.payload#>>'{data,last_human_edit_at}'=d.payload#>>'{data,created_at}'),false))
), retirement AS (
 SELECT e.revision::integer retired,m.request_sha256 receipt,b.state prior,e.state withdrawn,
        m.request->'before'->>e.id before_hash,m.request->'after'->>e.id after_hash
 FROM events e JOIN climbing.mutations m USING(actor,mutation_id)
 JOIN events b ON b.revision=e.revision-1
 CROSS JOIN LATERAL (SELECT m.request#>'{plan,items}'->e.id item) i
 WHERE e.actor='service:rockexplorer:retire-legacy-inputs' AND e.operation='SOURCE_WITHDRAWAL'
 AND e.decision_id ~ '^owner-cutover:[a-f0-9]{64}$' AND m.request->>'operation'='RETIRE_LEGACY_INPUTS'
 AND m.request#>>'{plan,contract}'='rockexplorer.retire-legacy-inputs.v1'
 AND m.response->>'mutationId'=e.mutation_id::text AND m.response->>'hash'=m.request_sha256
 AND m.response->'records' ? e.id AND item->>'rev'=b.revision::text
 AND item->>'kind'=e.state#>>'{record,kind}' AND item->>'parent'=e.sector
 AND e.state->'contributions'=e.current_state->'contributions'
 AND e.state#>'{contributions,0}'=jsonb_set(jsonb_set(b.state#>'{contributions,0}','{withdrawn}','true'),
   '{revision}',to_jsonb((b.state#>>'{contributions,0,revision}')::integer+1))
)
SELECT o.id,o.head::integer head,o.sector,o.claim,t.* FROM seed o CROSS JOIN retirement t
WHERE EXISTS (SELECT FROM origin) AND EXISTS (
 SELECT FROM events e GROUP BY e.head
HAVING count(*)=e.head-min(e.revision)+1 AND bool_or(e.revision=e.head AND e.state=e.current_state)
 AND bool_and(coalesce(e.state->>'createdByHuman'='false'
   AND e.state#>>'{record,parentId}'=e.sector AND e.state#>'{record,spatial}'=e.pos
   AND e.state#>>'{record,kind}'=e.current_state#>>'{record,kind}'
   AND jsonb_array_length(e.state->'contributions')=1 AND e.state#>>'{contributions,0,key}'=e.claim
   AND e.state#>'{contributions,0,fields,spatial}'=e.pos
   AND e.state#>'{contributions,0,fields,sources}'=e.current_state#>'{contributions,0,fields,sources}'
   AND NOT (e.state ?| ARRAY['confirmations','pendingCorrections','reviewHold','pendingUpdate','pendingCompletion'])
   AND CASE WHEN e.revision<t.retired THEN e.state#>'{corrections,spatial}' IS NULL
      AND e.state#>>'{contributions,0,withdrawn}'='false'
     ELSE e.state#>'{corrections,spatial}'=e.pos AND e.state#>>'{contributions,0,withdrawn}'='true' END,false)))`

function retainedRock(state,p,withdraw,graph,histories){
  const {record:r,contributions:[claim]}=state
  const {previous,sectorPage,providerRetirement}=withdraw
  const sector=graph.get(p.plan.sectorId),parent=available(sector)
  const area=available(graph.get(parent.parentId)),region=available(graph.get(area.parentId))
  assert(p.plan.subject==='cartography'&&p.edits.length===1&&parent.kind==='SECTOR'&&r.parentId===parent.id&&
    area.kind==='AREA'&&region.kind==='REGION'&&!region.parentId,'Use one current formation and its own sector')
  assert.deepEqual(withdraw,{previous,sectorPage,providerRetirement,area:{id:area.id,revision:area.revision},
    region:{id:region.id,revision:region.revision}},'Refresh withdrawal ancestry')
  const refs=claim?.fields.sources
  assert(!r.generated&&!state.beforeArchiveStage&&!state.corrections.sources&&!state.corrections.parentId&&
    !state.priorEditions?.length&&!state.derivations?.spatial?.measurement&&
    !r.sources.length&&!r.sourceResolution?.unresolved?.length&&state.contributions.length===1&&
    claim.withdrawn&&!claim.unverified&&!claim.markedReview&&refs?.length===1&&
    refs[0].sourceId===p.sourceId&&uuid(refs[0].subjectId)&&
    claim.key==='climbing_ingest:'+p.sourceId+':'+refs[0].subjectId&&
    isDeepStrictEqual(state.corrections.spatial,previous)&&isDeepStrictEqual(claim.fields.spatial,previous),
    'Expected a retained catalogue observation with no active rock citation')
  const rows=histories.get('retainedRock'),proof=rows?.[0]
  assert(rows?.length===1&&proof.id===r.id&&proof.head===r.revision&&proof.sector===parent.id&&
    proof.claim===claim.key&&hex(proof.receipt)&&digestValue(proof.prior)===proof.before_hash&&
    digestValue(proof.withdrawn)===proof.after_hash,'Missing sealed catalogue origin or protected position history')
  assert.deepEqual(providerRetirement,{revision:proof.retired,receipt:proof.receipt},'Refresh spatialHistory.providerRetirement')
  const events=histories.get(r.id)?.filter(x=>x.field==='spatial')
  assert(events?.length===1&&Number(events[0].revision)===proof.retired&&events[0].machine===true&&
    events[0].head===r.revision,'Expected only the verified retirement correction')
  const page=parent.media.find(m=>m.id===sectorPage.id)
  assert(page?.kind==='SOURCE_MAP'&&page.source.role==='PAGE'&&uuid(page.source.sourceDocumentId)&&
    !sector.corrections.sources&&!sector.beforeArchiveStage&&!parent.sourceResolution?.unresolved?.length,
    'Use a current original sector PAGE')
  assert.deepEqual(sectorPage,{id:page.id,assetId:page.assetId,revision:page.revision,hash:page.sha256,source:page.source},
    'Refresh the exact sector PAGE')
  verifyAssemblyInputs(sector,p,histories.get('rockDocuments'),page.source.sourceDocumentId,[page])
}

// A missing point alone never revokes a physical observation. The signed
// finding binds both the original source subject and the exact prior state.
// Keep claims in the owner history, never in the public replacement geometry.
function rockWithdrawal(state,p,value,context){
  if(!['BOULDER','CLIFF'].includes(state?.record.kind)||value.point)return {}
  const r=available(state)
  const {withdraw}=value
  assert(value.basis==='unknown'&&value.precision==='UNKNOWN'&&value.point===null&&
    value.footprint===null&&value.horizontalUncertaintyMetres===null&&withdraw,
    'Physical rock needs a point or an explicit reviewed withdrawal')
  assert(r.spatial.point&&!r.spatial.measurement&&!state.createdByHuman,'Protected or absent rock position')
  const {subjectId,previous}=withdraw
  assert.deepEqual(previous,r.spatial,'Refresh the exact former rock observation')
  if(withdraw.retired){
    assert.deepEqual(withdraw,{previous,retired:withdraw.retired})
    assert(p.plan.subject==='placeTree'&&context?.reads,'Retired sources require a sealed placeTree')
    retiredPosition(context.graph,p,state,withdraw.retired,context.histories,context.reads)
    return {withdraw}
  }
  // A correction masks the resolver's conflict on that field. Check the
  // current record before either projection can replace the observation.
  for(const field of ['spatial','sources','parentId']){
    assert(!r.sourceResolution?.unresolved.includes(field)&&
      !r.verification?.unverified?.some(x=>x.field===field),
      'Unresolved rock '+field+' on '+r.id+' at revision '+r.revision)
  }
  if(withdraw.sectorPage){
    assert(p.plan.subject==='cartography'&&context?.histories,'Sector PAGE withdrawal requires a separate cartography correction')
    retainedRock(state,p,withdraw,context.graph,context.histories)
    return {withdraw}
  }
  assert.deepEqual(withdraw,{subjectId,previous})
  const matches=s=>s.sourceId===p.sourceId&&s.subjectId===subjectId&&(s.guide??s.title)===p.guide
  assert(uuid(subjectId)&&!state.corrections.sources&&r.sources.some(matches)&&
    state.contributions.some(c=>!c.withdrawn&&!c.unverified&&!c.markedReview&&c.fields.sources?.some(matches)),
    'Expected the active guide and source subject for this rock')
  return {withdraw}
}

// The signed mutation retains each verbatim observation and alias. The public
// record gets only the reviewed fields and attributable source readings.
// Name claims are scoped collision keys, never canonical ID redirects.
const listingHash=value=>sha(JSON.stringify(sorted(value)))
const nameClaim=name=>'rockingest:name:'+sha(name.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' '))
function listingMember(p,id,v,scope,core){
  const {kind,name,aliases,description,stage,observations,geometry}=v
  const assessment=listingHash([p.original,id])
  const cliff=kind==='CLIFF',route=kind==='ROUTE'
  const {cliffId,lengthMetres,status,permission,routeId,pitchIds,pitchSequenceComplete,statedPitchCount,variantOfId}=v
  assert(cliff||route||kind==='PITCH','Unsupported roster member')
  assert.deepEqual(v,{mode:'member',kind,name,aliases,description,stage,observations,
    ...(cliff?(geometry?{geometry}:{}):{cliffId,lengthMetres,status,permission,
      ...(route?{pitchIds,pitchSequenceComplete,statedPitchCount,variantOfId}:{routeId})})})
  assert(['SCOUTED','DEVELOPMENT_STARTED','DEVELOPMENT_ADVANCED'].includes(stage)&&
    Array.isArray(aliases)&&aliases.length<=32&&[name,...aliases].every(n=>typeof n==='string'&&n&&n.trim()===n&&n.length<=240),
    'Supply exact member names and aliases')
  const sources=new Map(),gradeReadings=[]
  assert(Array.isArray(observations)&&observations.length&&observations.length<=64,'Expected dated member observations')
  for(const [index,row] of observations.entries()){
    const {url,grade}=row,source=scope.origins.get(url)
    assert(source&&Object.keys(row).length>1&&Object.keys(row).every(k=>
      ['url','grade','name','length','pitches','status','permission','access','variant'].includes(k)&&
      (k==='grade'||row[k]===null||typeof row[k]==='string')),'Unbound or unsupported observation')
    sources.set(url,{...source,subjectId:id})
    if(grade!=null){
      assert.deepEqual(grade,{kind:grade.kind,system:grade.system,value:grade.value})
      assert(!cliff&&(grade.system===null||typeof grade.system==='string'&&grade.system.trim())&&
        grade.value.trim()===grade.value,'Invalid raw grade observation')
      // A raw observation without a supported presentation kind stays in
      // the signed evidence. Never call prose a table or a caption.
      if(grade.kind===null)continue
      gradeReadings.push({id:'rockingest:reading:'+listingHash([assessment,index,row]),kind:grade.kind,
        text:grade.value,sourceId:source.sourceId,evidenceIds:[assessment,p.original,listingHash(row)]})
    }
  }
  let spatial={point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]}
  if(geometry){
    const {point,footprint,precision,basis,horizontalUncertaintyMetres}=geometry
    assert.deepEqual(geometry,{point,footprint,precision,basis,horizontalUncertaintyMetres})
    assert(['documented','inferred','field-verified','unknown'].includes(basis)&&
      (precision==='UNKNOWN')===(!point&&!footprint)&&(basis==='unknown')===(precision==='UNKNOWN')&&
      (precision!=='UNKNOWN'||horizontalUncertaintyMetres===null),'Inconsistent formation uncertainty')
    spatial={point,footprint,precision,horizontalUncertaintyMetres,
      evidenceIds:['rockingest:cartography:v1','basis:'+basis,assessment,p.original]}
  }
  const fields={kind,name,description,stage,parentId:cliff?scope.sectorId:cliffId,visibility:'PUBLIC',generated:false,
    spatial,sources:[...sources.values()],characteristics:[],media:[],establishment:[],grade:null,
    sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null}
  if(cliff)fields.grouping={membership:'EXPLICIT',nameComponents:[]}
  else{
    fields.climb={schemaVersion:1,sectorId:scope.sectorId,areaId:scope.areaId,regionId:scope.regionId,
      ownership:'ROCK',rockId:cliffId,routeId:route?null:routeId,omissions:[],drawings:[]}
    fields.roped={schemaVersion:1,protectionStyle:'UNKNOWN',lengthMetres,boltCount:null,gearNotes:'',firstAscent:'',
      obligatoryGrade:null,aidGrade:null,seriousness:null,equipmentObservations:[]}
    if(route)fields.route={schemaVersion:1,pitchIds,pitchSequenceComplete,statedPitchCount,variantOfId,
      belays:[],startDirections:'',startSegmentIds:[],descents:[]}
    else fields.pitch={schemaVersion:1,startBelayId:null,endBelayId:null}
    if(gradeReadings.length)fields.information={schemaVersion:1,gradeReadings}
  }
  const claimIds=[assessment,p.original,listingHash(v),...new Set([name,...aliases].map(nameClaim))]
  const next=core.RecordStateSchema.parse({record:{id,revision:1,...fields},createdByHuman:false,
    corrections:geometry?{spatial}:{},contributions:[{key:'rockingest:listing:'+id,revision:1,withdrawn:false,fields,claimIds}]})
  next.record={...core.resolveRecordState(next),revision:1}
  for(const k of ['name','description','stage','spatial','sources','information','route','roped','pitch','climb','grade'])
    assert.deepEqual(next.record[k],fields[k],'Owner changed reviewed '+k+' for '+id)
  return next
}

function projectListing(graph,p,core,histories){
  const {sectorId,actions,context}=p.plan,{revision,seal,listing}=context
  const {anchor,origins,notice,retire}=listing
  assert.deepEqual(context,{revision,seal,listing})
  assert.deepEqual(listing,retire?{anchor,retire}:{anchor,origins,notice})
  assert(p.operation==='AMEND'&&p.plan.comparison===p.original&&(seal===null||hex(seal))&&
    revision===(anchor?anchor.parents[0].revision:retire?1:0),'Invalid factual scope')
  const entries=new Map(),changes=new Map(),reads=new Map()
  for(const [i,a] of actions.entries()){
    const id=a.recordId,e=p.edits[i],assessment=listingHash([p.original,id]),value=e.value
    assert.deepEqual(e,{field:'placeTree',assessment,value,finding:listingHash([assessment,value])})
    assert(a.finding===e.finding&&a.revision===(retire?1:0)&&a.decision===(retire?'correct':'enrich'),
      'Unbound listing decision')
    if(!retire)assert(!graph.has(id),'Member or historical identity already exists '+id)
    entries.set(id,value)
  }
  const containers=p.edits.filter(e=>e.value.mode==='create').length
  if(!anchor&&!retire){
    assert(containers&&containers<actions.length&&actions[0].recordId===sectorId,'Provide container chain before members')
    const tree=projectTree(graph,{...p,plan:{...p.plan,actions:actions.slice(0,containers),
      context:{revision:0,seal:null}},edits:p.edits.slice(0,containers)},core,histories)
    for(const [id,next] of tree.changes)changes.set(id,next)
  }else assert(!containers,'No new containers under an existing anchor')
  const path=[]
  let key=sectorId
  for(const kind of ['SECTOR','AREA','REGION']){
    const state=changes.get(key)??graph.get(key),r=available(state)
    assert(r.kind===kind&&!r.sourceResolution?.unresolved?.length,'Unresolved or incorrect listing ancestry')
    if(!changes.has(key))reads.set(key,listingHash(state))
    path.push(r)
    key=r.parentId
  }
  const [sector,area,region]=path
  if(anchor){
    const s=graph.get(sectorId)
    assert.deepEqual(anchor.parents,path.map(({id,revision})=>({id,revision})),'Stale factual sector or ancestor')
    assert(!s.createdByHuman&&!s.corrections.sources&&hex(anchor.creation)&&
      s.contributions.length===1&&s.contributions.some(c=>!c.withdrawn&&!c.unverified&&!c.markedReview&&
        c.key==='rockingest:tree:'+sectorId&&isDeepStrictEqual(c.claimIds,[anchor.assessment,anchor.creation])&&
        isDeepStrictEqual(c.fields.sources,sector.sources)),'Missing active factual sector contribution')
    assert.deepEqual(sector.sources,[{sourceId:anchor.sourceId,subjectId:sectorId,guide:anchor.guide}])
  }
  if(retire){
    assert(hex(retire))
    for(const [id,v] of entries){
      const state=graph.get(id),r=available(state)
      assert.deepEqual(v,{mode:'retireListing',kind:r.kind,previous:listingHash(state)},'Changed listing '+id)
      assert(r.revision===1&&!state.createdByHuman&&!state.confirmations?.length&&state.contributions.length===1&&
        !state.contributions[0].withdrawn&&state.contributions[0].claimIds[1]===retire&&
        (path.includes(r)&&!anchor||r.kind==='CLIFF'&&r.parentId===sectorId||
          ['ROUTE','PITCH'].includes(r.kind)&&r.climb?.sectorId===sectorId),'Protected listing '+id)
      changes.set(id,core.RecordStateSchema.parse({...state,beforeArchiveStage:r.stage,
        corrections:{...state.corrections,stage:'ARCHIVED'},record:{...r,stage:'ARCHIVED',revision:2}}))
    }
    for(const {record:r} of graph.values()){
      if(entries.has(r.id)||r.stage==='ARCHIVED')continue
      assert(![r.parentId,r.sectorId,...r.sectorIds,...r.rockIds??[],r.climb?.rockId,r.climb?.routeId,r.climb?.sectorId,
        r.climb?.areaId,r.climb?.regionId,r.route?.variantOfId,...r.route?.pitchIds??[],
        ...r.media.flatMap(m=>m.problemIds??[])].some(id=>entries.has(id)),'Active dependency on listing '+r.id)
    }
  }else{
    const sources=new Map()
    for(const {url,observed} of origins){
      assert(!sources.has(url)&&url.startsWith('https://')&&/^\d{4}-\d{2}-\d{2}$/.test(observed),'Invalid origin')
      sources.set(url,{kind:'PUBLIC_FACTS',sourceId:'rockingest:observation:'+listingHash([p.original,url,observed]),url,guide:observed+' '+url})
    }
    if(notice!==null){
      const state=changes.get(sectorId)
      assert(state&&!anchor&&sources.has(notice.url),'Use a dated notice on the new sector')
      const {url,text,sourceDate,validFrom,validUntil}=notice
      const rule={id:'rockingest:advisory:'+p.original,kind:'SITE_PRACTICE',mandatory:false,text,sourceDate,
        sourceId:p.sourceId,reason:sources.get(url).guide,evidenceIds:[p.edits[0].assessment,p.original],
        ...(validFrom===undefined?{}:{validFrom}),...(validUntil===undefined?{}:{validUntil})}
      const information={schemaVersion:1,accessRules:[rule]}
      state.contributions[0].fields.information=information
      state.record={...core.resolveRecordState(state),revision:1}
      assert.deepEqual(state.record.information,information,'Advisory changed')
      path[0]=state.record
    }
    const names=new Set()
    const reserve=(kind,parent,claim,prior=false)=>{
      const label=JSON.stringify([kind,parent,claim])
      assert(prior||!names.has(label),'Duplicate name or alias in branch history under '+parent)
      names.add(label)
    }
    for(const s of graph.values()){
      const r=s.record
      if(r.parentId!==sectorId)continue
      reserve(r.kind,sectorId,nameClaim(r.name),true)
      for(const c of s.contributions)for(const k of c.claimIds)
        if(k.startsWith('rockingest:name:'))reserve(r.kind,sectorId,k,true)
    }
    for(const [id,v] of entries){
      if(changes.has(id))continue
      if(v.kind!=='CLIFF'){
        assert(entries.get(v.cliffId)?.kind==='CLIFF','Pin a new cliff in this listing')
        const sameRoute=rid=>entries.get(rid)?.kind==='ROUTE'&&entries.get(rid).cliffId===v.cliffId
        if(v.kind==='PITCH')assert(sameRoute(v.routeId)&&entries.get(v.routeId).pitchIds.includes(id),
          'Pitch must occur on its declared owning route')
        else{
          assert(v.kind==='ROUTE'&&v.pitchIds.every(pid=>entries.get(pid)?.kind==='PITCH'&&entries.get(pid).cliffId===v.cliffId),
            'Every pitch must be in this listing on the same cliff')
          assert(v.variantOfId===null||sameRoute(v.variantOfId)&&entries.get(v.variantOfId).variantOfId===null,
            'Variant must name a main route on this cliff')
        }
      }
      const labels=[v.name,...v.aliases]
      assert(new Set(labels).size===labels.length,'Repeated member name or alias')
      for(const claim of new Set(labels.map(nameClaim)))reserve(v.kind,v.routeId??v.cliffId??sectorId,claim)
      const next=listingMember(p,id,v,{sectorId,areaId:area.id,regionId:region.id,origins:sources},core)
      changes.set(id,next)
    }
  }
  const effects=[...changes.keys()].sort().map(id=>{
    const state=changes.get(id),record=state.record
    return {id,kind:record.kind,revision:record.revision,parentId:record.parentId,record,
      before:graph.get(id)?.record??null,afterRecord:listingHash(record),afterState:listingHash(state)}
  })
  const accessPath=path.map(({id,kind,revision,information,media})=>({id,kind,revision,accessRules:information?.accessRules??[],
    maps:media.filter(m=>m.kind==='SOURCE_MAP'&&m.source).map(({assetId,sha256,source})=>
      ({assetId,sha256,mapId:source.mapId,role:source.role,page:source.page,printedPage:source.printedPage??null}))}))
  const accessScopes=[{before:anchor||retire?accessPath:[],after:retire&&!anchor?[]:accessPath}]
  const stamp=listingHash([p.original,listing,[...reads],effects])
  assert(seal===null||seal===stamp,'Listing changed since preview. Inspect the new projection.')
  return {changes,tree:{seal:stamp,effects,dependencies:reads.size,accessScopes}}
}

export function projectTree(graph,p,core,histories=new Map()){
  const {context,actions,sectorId}=p.plan
  if(Object.hasOwn(context,'listing'))return projectListing(graph,p,core,histories)
  const {revision,seal,destination}=context
  const selfArea=graph.get(sectorId)?.record.kind==='AREA'&&revision>0
  assert.deepEqual(context,{revision,seal,...(destination?{destination}:{}),
    ...(selfArea?{creation:context.creation,parent:context.parent}:{})})
  assert(p.operation==='AMEND'&&p.plan.subject==='placeTree'&&(seal===null||hex(seal)))
  const original=id=>graph.get(id)?.record
  const first=revision===0
  const anchor=first?null:available(graph.get(sectorId))
  if(first)assert(!destination&&!graph.has(sectorId)&&actions.length<=3&&
    actions.every((a,i)=>a.revision===0&&p.edits[i].value.mode==='create'),'Expected only fresh containers')
  else if(selfArea){
    // Bind direct placement or compensation to the exact original tree
    // contribution. Never give the area grant a sector's branch powers.
    const state=graph.get(sectorId),[claim]=state.contributions
    const mode=p.edits[0].value.mode
    assert(!destination&&actions.length===1&&actions[0].recordId===sectorId&&
      ['archive','locate'].includes(mode)&&anchor.revision===revision&&anchor.parentId&&
      !state.beforeArchiveStage&&!state.createdByHuman&&!anchor.sourceResolution?.unresolved?.length&&
      !state.corrections.sources&&!state.corrections.parentId&&hex(context.creation)&&
      state.contributions.length===1&&claim.key==='rockingest:tree:'+sectorId&&
      claim.revision===1&&!claim.withdrawn&&!claim.unverified&&!claim.markedReview,
      'Expected one directly scoped area with its original tree contribution')
    if(mode==='archive'){
      assert(revision===1&&!anchor.media.length&&!anchor.information&&
        Object.keys(state.corrections).every(k=>k==='spatial'&&isDeepStrictEqual(state.corrections[k],claim.fields[k])),
        'Expected an unchanged empty area creation at revision one')
      protect(state,['spatial'],histories)
    }else for(const {record:r} of graph.values())if(r.parentId===sectorId&&r.stage!=='ARCHIVED')
      assert(!['AREA','SECTOR'].includes(r.kind),'Use an active child branch')
    assert.deepEqual(claim.claimIds,[sha(core.canonicalValue([context.creation,sectorId])),context.creation],
      'Area creation evidence changed')
    assert.deepEqual(anchor.sources,[{sourceId:p.sourceId,subjectId:sectorId,guide:p.guide}])
    assert.deepEqual(claim.fields.sources,anchor.sources)
    const parent=available(graph.get(anchor.parentId))
    assert(parent.kind==='REGION'&&!parent.parentId,'Expected a root region')
    assert.deepEqual(context.parent,{id:parent.id,revision:parent.revision},'Stale area parent')
  }else assert(anchor.kind==='SECTOR'&&anchor.revision===revision,'Stale origin sector')
  const area=original(anchor?.parentId),region=original(area?.parentId)
  const branch=new Set([sectorId,area?.id,region?.id].filter(Boolean))
  const changes=new Map(),patches=new Map(),merges=new Map(),used=new Set(),refs=new Map()
  const current=id=>changes.get(id)?.record??original(id)
  const get=(id,key)=>patches.get(id)?.[key]??current(id)?.[key]
  const patch=(id,fields)=>{
    const data=patches.get(id)??{}
    for(const [k,v] of Object.entries(fields)){
      if(Object.hasOwn(data,k))assert.deepEqual(data[k],v,'Conflicting decisions for '+id)
      if(core.canonicalValue(v)!==core.canonicalValue(current(id)[k]))data[k]=v
    }
    if(Object.keys(data).length)patches.set(id,data)
  }
  const ref=(target,kinds)=>{
    const {id,revision}=target
    assert.deepEqual(target,{id,revision})
    assert(uuid(id)&&revision===(original(id)?.revision??0),'Stale destination '+id)
    const r=available(changes.get(id)??graph.get(id))
    assert(kinds.includes(r.kind)&&!merges.has(id),'Wrong or retired destination '+id)
    if(r.kind==='SECTOR'&&id!==sectorId){
      assert(destination?.sectorId===id&&destination.revision===revision,'Supply the second signed sector scope')
      if(revision){
        const a=available(graph.get(r.parentId)),g=available(graph.get(a.parentId))
        assert.deepEqual(destination.area,{id:a.id,revision:a.revision})
        assert.deepEqual(destination.region,{id:g.id,revision:g.revision})
      }else assert(destination.area===null&&destination.region===null)
    }
    refs.set(id,revision)
    return id
  }
  const nameOK=n=>typeof n==='string'&&n.length>0&&n.trim()===n
  const grouping={membership:'EXPLICIT',nameComponents:[]}
  const positionReads=new Set()
  const create=[],walks=[],located=new Set(),retired=new Set()
  for(const [i,a] of actions.entries()){
    const id=a.recordId,e=p.edits[i],{value,assessment}=e
    assert.deepEqual(e,{field:'placeTree',assessment,value,finding:a.finding})
    assert(hex(assessment)&&a.finding===sha(JSON.stringify(sorted([assessment,value]))),'Unbound tree decision')
    const {mode,kind,name,description,stage,to,geometry}=value
    if(mode==='walk'){
      const {mode:_,...walk}=value
      assert(['PARKING','PATH_SEGMENT','APPROACH'].includes(kind)&&walk.sectorRevision===revision)
      const finding=sha(JSON.stringify(sorted([assessment,walk])))
      walks.push([{...a,finding},{field:'walkingNetwork',value:walk,assessment,finding}])
      continue
    }
    const position=geometry===undefined?{}:{geometry}
    let spatial
    if(geometry!==undefined){
      assert(placeKinds.includes(kind)||['BOULDER','CLIFF'].includes(kind))
      assert(['create','move','rename','locate'].includes(mode),'Unsupported geography target')
      const {point,footprint,basis,precision,horizontalUncertaintyMetres}=geometry
      const withdrawal=rockWithdrawal(graph.get(id),p,geometry,{graph,histories,reads:positionReads})
      assert.deepEqual(geometry,{point,footprint,basis,precision,horizontalUncertaintyMetres,...withdrawal})
      assert(['documented','inferred','field-verified','unknown'].includes(basis))
      assert((precision==='UNKNOWN')===(!point&&!footprint)&&(basis==='unknown')===(precision==='UNKNOWN')&&
        (precision!=='UNKNOWN'||horizontalUncertaintyMetres===null),'Inconsistent uncertainty')
      // The signed group decision concerns only the point. Null in the wire
      // footprint slot never clears the owner's historical geometry.
      const group=placeKinds.includes(kind)
      if(group)assert(footprint===null,'Use footprint null for a region, area or sector')
      else assert(point||withdrawal.withdraw,'Missing rock observation')
      assert(!original(id)?.spatial.measurement,'Preserve measured geometry')
      spatial={point,footprint:group?(original(id)?.spatial.footprint??null):footprint,precision,horizontalUncertaintyMetres,
        evidenceIds:['rockingest:cartography:v1','basis:'+basis,assessment,p.original]}
      located.add(id)
    }
    if(mode==='create'){
      const {access}=value
      assert.deepEqual(value,{mode,kind,name,description,stage,to,...position,...(access===undefined?{}:{access})})
      assert(!graph.has(id)&&a.revision===0&&a.decision==='enrich'&&placeKinds.includes(kind),'Invalid new place '+id)
      assert(nameOK(name)&&typeof description==='string'&&['SCOUTED','DEVELOPMENT_STARTED','DEVELOPMENT_ADVANCED'].includes(stage))
      assert(kind==='REGION'?to===null:uuid(to?.id),'Missing parent')
      const fields={kind,name,description,stage,parentId:to?.id??null,visibility:'PUBLIC',generated:false,grouping,
        spatial:spatial??{precision:'UNKNOWN',horizontalUncertaintyMetres:null,point:null,footprint:null,evidenceIds:[]},
        sources:[{sourceId:p.sourceId,subjectId:id,guide:p.guide}],characteristics:[],media:[],establishment:[],
        grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null}
      if(access!==undefined){
        assert(kind==='AREA'&&access&&typeof access==='object'&&!Array.isArray(access)&&
          Object.keys(access).every(k=>['accessRules','navigation'].includes(k)),'Expected new area access')
        fields.information=accessInformation(fields,access,p,assessment,false)
        assert(fields.information,'Empty area access')
      }
      const next=core.RecordStateSchema.parse({record:{id,revision:1,...fields},createdByHuman:false,corrections:spatial?{spatial}:{},
        contributions:[{key:'rockingest:tree:'+id,revision:1,withdrawn:false,fields,claimIds:[assessment,p.original]}]})
      next.record={...core.resolveRecordState(next),revision:1}
      changes.set(id,next)
      create.push([id,value])
      continue
    }
    const r=available(graph.get(id))
    assert(r.kind===kind&&r.revision===a.revision&&a.decision==='correct','Stale place '+id)
    const physical=['BOULDER','CLIFF'].includes(kind)
    const direct=r.climb?.ownership==='SECTOR'&&!r.climb.rockId&&!r.climb.routeId
    const access=['PARKING','PATH_SEGMENT','APPROACH'].includes(kind)
    assert(branch.has(id)||((physical||direct)&&r.parentId===sectorId)||
      (access&&branch.has(r.parentId)),'Choose a sector within the source branch for '+id)
    if(spatial)patch(id,{spatial})
    if(mode==='alias'){
      const {alias,key}=value
      assert.deepEqual(value,{mode,kind,key,alias})
      assert(actions.length===1&&placeKinds.includes(kind)&&branch.has(id)&&!graph.get(id).createdByHuman&&
        hex(key)&&alias===treeAlias(p.sourceId,key)&&!graph.has(alias)&&
        r.sources.some(s=>s.sourceId===p.sourceId),'Expected one unused source-bound place alias')
      changes.set(id,{...graph.get(id),record:{...r,revision:r.revision+1}})
    }else if(mode==='locate'){
      assert(spatial,'Specify a location or explicit absence')
      assert.deepEqual(value,{mode,kind,geometry})
    }else if(mode==='rename'){
      assert.deepEqual(value,{mode,kind,name,...position})
      assert(placeKinds.includes(kind)&&nameOK(name)&&r.name!==name)
      patch(id,{name,grouping})
    }else if(mode==='archive'){
      const {retirement}=value
      assert.deepEqual(value,{mode,kind,retirement})
      assert(placeKinds.includes(kind)&&hex(retirement),'Review the empty place and its content')
      retired.add(id)
      patch(id,{stage:'ARCHIVED'})
    }else if(mode==='merge'){
      const {retirement}=value
      assert.deepEqual(value,{mode,kind,to,retirement})
      assert(placeKinds.includes(kind)&&to.id!==id&&hex(retirement),'Review the retiring place and its content')
      merges.set(id,to.id)
      patch(id,{stage:'ARCHIVED'})
    }else{
      assert.deepEqual(value,{mode,kind,to,...position})
      assert(mode==='move'&&to.id!==r.parentId&&(physical||direct||access||['AREA','SECTOR'].includes(kind)))
      patch(id,{parentId:to.id,...(physical||placeKinds.includes(kind)?{grouping}:{})})
    }
  }
  for(const [,v] of create)if(v.to)ref(v.to,[v.kind==='AREA'?'REGION':'AREA'])
  if(first){
    const kind=changes.get(sectorId)?.record.kind
    assert(kind==='SECTOR'||(kind==='AREA'&&actions.length===1),
      'Anchor a new sector or one new area under an existing region')
    used.add(sectorId)
    const normalize=s=>s.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ')
    for(const [id] of create){
      const r=current(id)
      for(const {record:old} of graph.values())assert(old.kind!==r.kind||old.parentId!==r.parentId||
        normalize(old.name)!==normalize(r.name),'Place already present in branch history')
    }
  }
  for(const [i,{value:v}] of p.edits.entries()){
    if(!['move','merge'].includes(v.mode))continue
    const id=actions[i].recordId
    const target=ref(v.to,v.mode==='merge'?[v.kind]:v.kind==='AREA'?['REGION']:v.kind==='SECTOR'?['AREA']:
      ['PARKING','APPROACH','PATH_SEGMENT'].includes(v.kind)?['REGION','AREA']:['SECTOR'])
    used.add(target)
    assert(!merges.has(target)&&id!==target)
  }
  // Creating a missing branch must connect it to the authorized work.
  for(const id of [...used])for(let key=id;changes.has(key);key=current(key).parentId)used.add(key)
  for(const [id,v] of create){
    assert(used.has(id),'Connect the new place to a move or merge')
    if(v.access)assert(get(sectorId,'parentId')===id&&!merges.has(sectorId),'Move the anchor sector under the new area')
  }
  if(destination)assert(refs.has(destination.sectorId),'Unused destination grant')
  const active=[...graph.values()].map(s=>s.record).filter(r=>r.stage!=='ARCHIVED')
  const parent=id=>get(id,'parentId')
  const newSector=id=>merges.get(id)??id
  for(const r of active){
    if(merges.has(r.parentId)&&!patches.get(r.id)?.parentId&&!merges.has(r.id)){
      const membership=placeKinds.includes(r.kind)||['BOULDER','CLIFF'].includes(r.kind)
      patch(r.id,{parentId:merges.get(r.parentId),...(membership?{grouping}:{})})
    }
  }
  // A climb can be owned by a sector while still naming a physical rock.
  // Routes and their pitches follow the same decision regardless of order.
  for(const pitches of [false,true])for(const r of active){
    const c=r.climb
    if(!c||Boolean(c.routeId)!==pitches)continue
    if(![c.routeId,c.rockId,c.sectorId,c.areaId,c.regionId,r.id].some(k=>patches.has(k)))continue
    const sid=c.rockId?parent(c.rockId):c.routeId?(get(c.routeId,'climb')?.sectorId??parent(r.id)):parent(r.id)
    const aid=parent(sid),rid=parent(aid)
    assert(current(sid)?.kind==='SECTOR'&&current(aid)?.kind==='AREA'&&current(rid)?.kind==='REGION','Missing climb ancestry '+r.id)
    if(sid===c.sectorId&&aid===c.areaId&&rid===c.regionId)continue
    if(sid===c.sectorId){
      patch(r.id,{climb:{...c,areaId:aid,regionId:rid}})
      continue
    }
    const climb={...c,sectorId:sid,areaId:aid,regionId:rid,
      omissions:c.omissions.filter(x=>!['sector','area','region'].includes(x.element))}
    patch(r.id,{climb,parentId:c.ownership==='ROCK'?c.rockId:sid})
  }
  const links=new Map(),newParkingLinks=new Map()
  const link=(key,sid)=>{
    if(!key||!sid)return
    if(!links.has(key))links.set(key,new Set())
    links.get(key).add(sid)
  }
  for(const r of active){
    if(r.kind==='APPROACH'){
      const targets=new Set((r.rockIds??[]).filter(id=>current(id)?.stage!=='ARCHIVED').map(parent).filter(Boolean))
      const concerned=merges.has(r.sectorId)||patches.has(r.sectorId)||r.rockIds?.some(id=>patches.has(id))
      if(concerned)assert(targets.size<=1,'Review the multi-sector approach '+r.id)
      const sid=concerned&&targets.size?[...targets][0]:newSector(r.sectorId)
      if(sid!==r.sectorId){
        patch(r.id,{sectorId:sid})
        if(r.parkingId){
          if(!newParkingLinks.has(r.parkingId))newParkingLinks.set(r.parkingId,new Set())
          newParkingLinks.get(r.parkingId).add(sid)
        }
      }
      for(const key of [r.id,r.parkingId,...r.segmentIds])link(key,sid)
    }
  }
  for(const r of active){
    if(r.kind==='PARKING'&&(newParkingLinks.has(r.id)||r.sectorIds.some(id=>merges.has(id)))){
      const ids=[...new Set([...r.sectorIds.map(newSector),...(newParkingLinks.get(r.id)??[])])]
      patch(r.id,{sectorIds:ids})
    }
    if(r.kind==='PARKING')for(const id of get(r.id,'sectorIds'))link(r.id,id)
  }
  for(const [id,sectors] of links){
    const r=original(id)
    if(!r||r.stage==='ARCHIVED'||actions.some((a,i)=>a.recordId===id&&p.edits[i].value.mode!=='walk'))continue
    if(![...sectors].some(s=>patches.has(s)||changes.has(s)||patches.get(parent(s))?.parentId)&&!patches.has(id))continue
    const areas=new Set([...sectors].map(parent))
    const kind=current(parent(id))?.kind
    const owners=kind==='REGION'?new Set([...areas].map(parent)):areas
    if(owners.size===1&&[...owners][0]&&!patches.get(id)?.parentId)
      patch(id,{parentId:[...owners][0]})
  }
  const photoHistory=new Map(),blocked=[]
  let total=0
  for(const id of [...patches.keys()].sort()){
    const state=graph.get(id)
    available(state)
    try{
      const receipts=treeProtection(state,patches.get(id),histories,graph,core)
      if(receipts)photoHistory.set(id,receipts)
    }catch(error){
      if(seal!==null||!(error instanceof TreeBlock))throw error
      total++
      if(blocked.length<128)blocked.push(error)
    }
  }
  if(total){
    const error=new Error(blocked[0].message+' Blocked dependencies: '+total+'. Inspect the preview receipt.')
    error.treeConstraints={review:p.review,total,rows:blocked.map(e=>e.row)}
    throw error
  }
  for(const [id,fields] of patches){
    const state=graph.get(id),r=state.record
    const record={...r,...fields,revision:r.revision+1}
    const corrections={...state.corrections,...fields}
    if(fields.parentId){delete record.parentOmission;delete corrections.parentOmission}
    const next=core.RecordStateSchema.parse({...state,record,corrections,
      ...(fields.stage==='ARCHIVED'?{beforeArchiveStage:r.stage}:{})})
    changes.set(id,next)
  }
  if(walks.length){
    // Use the amended parents but the original reference revisions. A moved
    // path and its replacement geometry receive just one owner revision.
    assert(!merges.has(sectorId),'Select the surviving walking sector')
    const joined=new Map(graph)
    for(const [id,next] of changes)joined.set(id,{...next,record:{...next.record,revision:original(id)?.revision??1}})
    for(const [a] of walks)if(original(a.recordId))assert(!graph.get(a.recordId).createdByHuman,'Human walk')
    const network=geographyAmendment(joined,{...p,plan:{...p.plan,subject:'walkingNetwork',
      actions:walks.map(([a])=>a)},edits:walks.map(([,e])=>e)},core,histories)
    for(const [id,next] of network){changes.set(id,next);located.add(id)}
  }
  for(const a of actions)assert(changes.has(a.recordId),'Empty tree decision')
  // Non-arrivals are not rockIds. A tree move must not strand their
  // public links or automatically redirect a partial trace to another site.
  for(const {record:r} of new Map([...graph,...changes]).values()){
    if(r.stage==='ARCHIVED'||r.kind!=='APPROACH'||!r.spatial.evidenceIds.includes('rockingest:walk:v1'))continue
    for(const key of r.spatial.evidenceIds)if(key.startsWith('toward:')){
      const id=key.split(':')[1]
      if(!changes.has(id)&&!changes.has(r.id)&&!changes.has(r.sectorId))continue
      const target=current(id)
      assert(target&&target.stage!=='ARCHIVED'&&target.parentId===r.sectorId,
        'Review partial destination before changing membership of walk '+r.id)
    }
  }
  // Archival without a successor never cascades. Check the resulting graph,
  // including new containers, shared parking and a walk in this transaction.
  if(retired.size)for(const {record:r} of new Map([...graph,...changes]).values()){
    if(r.stage==='ARCHIVED')continue
    assert(![r.parentId,r.sectorId,...r.sectorIds,r.climb?.sectorId,r.climb?.areaId,r.climb?.regionId]
      .some(id=>retired.has(id)),'Active dependency on retiring place. Review membership and walking links')
  }
  const digest=v=>sha(JSON.stringify(sorted(v)))
  const effects=[...changes.keys()].sort().map(id=>{
    const next=changes.get(id),r=next.record
    return {id,revision:r.revision,kind:r.kind,afterRecord:digest(r),
      ...(located.has(id)?{spatial:r.spatial,line:r.line,parkingId:r.parkingId,segmentIds:r.segmentIds}:{}),
      previousParentId:original(id)?.parentId??null,
      ...(p.edits[0].value.mode==='alias'?{alias:p.edits[0].value.alias}:{}),
      ...(photoHistory.has(id)?{preservedPhotoCorrections:photoHistory.get(id)}:{}),
      ...(placeKinds.includes(r.kind)?{name:r.name,stage:r.stage,media:r.media.length}:{}),
      fields:Object.keys(patches.get(id)??{}).sort(),parentId:r.parentId,
      ...(r.climb?{ancestry:[r.climb.sectorId,r.climb.areaId,r.climb.regionId]}:{})}
  })
  // A move or rename also changes browse paths for records whose own
  // fields stay the same. Bind their preimages without emitting no-op edits.
  const roots=new Set(actions.flatMap(({recordId},i)=>{
    const {mode,kind,geometry}=p.edits[i].value
    // Withdrawal changes map discovery even when membership stays put.
    if(geometry?.withdraw)return [recordId]
    return placeKinds.includes(kind)&&['move','merge','rename','alias','archive'].includes(mode)?[recordId]:[]
  }))
  const {reads,accessScopes}=treeDependencies(roots,active,links,graph,changes,refs,sectorId,newSector,first)
  if(positionReads.size){
    assert(changes.size===actions.length&&effects.every(x=>isDeepStrictEqual(x.fields,['spatial'])),
      'Unexpected dependency or non-spatial change during withdrawal')
    for(const id of positionReads)if(!changes.has(id))reads.add(id)
    for(const [i,e] of p.edits.entries()){
      const binding=e.value.geometry.withdraw?.retired
      if(binding)effects.find(x=>x.id===actions[i].recordId).retiredPosition=binding
    }
  }
  const dependencies=[...reads].sort().map(id=>[id,digest(graph.get(id))])
  const stamp=digest([dependencies,effects.map(({id})=>[id,digest(graph.get(id)??null),digest(changes.get(id))])])
  assert(seal===null||seal===stamp,'Tree changed since preview. Inspect the new projection.')
  // A second digest lets the signer compare two complete projections across
  // a proven revision-only bump. The owner still verifies the exact seal.
  const contentOf=s=>s?digest({...s,record:{...s.record,revision:0}}):null
  // The reader can prove administrative bumps only for the write set.
  const content=digest([dependencies,effects.map(({id})=>[id,contentOf(graph.get(id)),contentOf(changes.get(id))])])
  return {changes,tree:{seal:stamp,content,effects,dependencies:dependencies.length,accessScopes}}
}

function treeDependencies(roots,active,links,graph,changes,refs,sectorId,newSector,first){
  const reads=new Set(),accessScopes=[]
  const selfArea=!first&&graph.get(sectorId).record.kind==='AREA'
  if(!roots.size&&!first&&!selfArea)return {reads,accessScopes}
  const watch=id=>{
    if(changes.has(id))return
    const state=graph.get(id)
    assert(state&&!state.reviewHold,'Missing or held hierarchy dependency'+
      (state?.record.visibility==='PUBLIC'?' '+id:''))
    reads.add(id)
  }
  // The scoped preview includes the descendants of each direct decision
  // and all containers and walks. Do not bind unrelated sibling branches.
  const children=new Map()
  const affected=new Set(roots),sectors=new Set()
  for(const r of active){
    if(!children.has(r.parentId))children.set(r.parentId,[])
    children.get(r.parentId).push(r.id)
    // Sector-owned climbs can still name a rock. Also seal the exact walk
    // and legs for arrivals and partial approaches toward a withdrawn rock.
    if(roots.has(r.climb?.rockId))affected.add(r.id)
    if(r.kind==='APPROACH'&&(r.rockIds?.some(id=>roots.has(id))||
        r.spatial.evidenceIds.some(k=>k.startsWith('toward:')&&roots.has(k.split(':')[1])))){
      for(const id of [r.id,r.parkingId,...r.segmentIds])if(id)watch(id)
    }
  }
  for(const id of affected){
    watch(id)
    const r=graph.get(id).record
    if(r.kind==='SECTOR')sectors.add(id)
    for(const child of children.get(id)??[])affected.add(child)
  }
  for(const [id,sids] of links)if([...sids].some(s=>sectors.has(s)))watch(id)
  const scope=(id,after)=>{
    const seen=new Set(),path=[]
    while(id){
      assert(!seen.has(id),'Cyclic place hierarchy')
      seen.add(id)
      const r=available(after&&changes.has(id)?changes.get(id):graph.get(id))
      watch(id)
      const maps=r.media.filter(m=>m.kind==='SOURCE_MAP'&&m.source).map(({assetId,sha256,source})=>
        ({assetId,sha256,mapId:source.mapId,role:source.role,page:source.page,printedPage:source.printedPage??null}))
      path.push({id,kind:r.kind,revision:r.revision,accessRules:r.information?.accessRules??[],maps})
      id=r.parentId
    }
    return path
  }
  if(first){
    const after=scope(sectorId,true)
    const kinds=after[0].kind==='AREA'?['AREA','REGION']:['SECTOR','AREA','REGION']
    assert.deepEqual(after.map(x=>x.kind),kinds,'Incomplete branch')
    return {reads,accessScopes:[{before:[],after}]}
  }
  for(const id of [sectorId,...roots])scope(id,false)
  if(selfArea)accessScopes.push({before:scope(sectorId,false),
    after:changes.get(sectorId).record.stage==='ARCHIVED'?[]:scope(sectorId,true)})
  for(const id of refs.keys())scope(id,true)
  for(const sid of [...sectors].sort()){
    const target=newSector(sid)
    const before=scope(sid,false),after=changes.get(target)?.record.stage==='ARCHIVED'?[]:scope(target,true)
    if(before.length!==after.length||before.some((r,i)=>r.id!==after[i].id))
      accessScopes.push({before,after})
  }
  return {reads,accessScopes}
}

function protect(state,fields,histories,treePatch){
  const r=state.record
  const block=(reason,code,details)=>{
    if(treePatch)throw new TreeBlock(r,treePatch,reason,code,details)
    assert.fail(reason)
  }
  for(const field of fields){
    const confirmed=state.confirmations?.filter(c=>c.field===field)
    if(confirmed?.length){
      const keys=['locationHint','rockId'].filter(key=>field==='climb'&&confirmed.some(x=>x.key===key))
      block('Human confirmation','CONFIRMED',{field,keys})
    }
    if(!Object.hasOwn(state.corrections,field))continue
    const history=histories.get(r.id)?.filter(x=>x.field===field)
    const reason='Human or unresolved '+field+' correction'
    if(!history?.length||history.some(x=>x.head!==r.revision))
      block(reason+'. Missing current history','HISTORY_UNAVAILABLE',{field})
    if(history.some(x=>x.machine!==true))block(reason,'MACHINE_PROOF_UNAVAILABLE',{field})
  }
}

export function checkTrace(value,sourceId,row){
  assert(hex(value.proofSha256)&&row?.proof_sha256===value.proofSha256&&row.source_id===sourceId,'Missing source-bound trace proof')
  assert(['MATCHED','NO_MATCH'].includes(row.trace?.status)&&row.graph_sha256===value.graphSha256&&
    (row.coverage==='INSIDE'&&hex(value.graphSha256)),'Wrong comparison graph')
  assert.deepEqual(row.request.trace,value.line.coordinates,'Comparison is for another line')
}

// Whether a printed position belongs to the climb is a reviewed decision.
// Never infer it from equality, precision or distance to a formation.
function climbPlacement(graph,p,state,value,rows){
  const {record:r}=state,{placement,subjectId,rock,previous}=value
  assert(!r.generated&&!state.routeHistory&&!state.createdByHuman&&!state.beforeArchiveStage&&
    !state.corrections.sources&&!r.spatial.footprint&&!r.verification?.unverified?.some(x=>
      ['spatial','sources','parentId','climb'].includes(x.field))&&
    !r.sourceResolution?.unresolved?.length,'Protected or unresolved climb placement')
  const host=available(graph.get(r.parentId))
  assert(r.climb?.ownership==='ROCK'&&r.climb.rockId===host.id&&r.climb.sectorId===p.plan.sectorId&&
    host.parentId===p.plan.sectorId&&['BOULDER','CLIFF'].includes(host.kind)&&
    isDeepStrictEqual(rock,{id:host.id,revision:host.revision})&&
    !p.plan.actions.some(a=>a.recordId===host.id||a.recordId===host.parentId),
    'Stale or mismatched rock. Review the current formation separately')
  assert(isDeepStrictEqual(previous,r.spatial),'Refresh the exact previous climb spatial object')
  const active=state.contributions.filter(c=>!c.withdrawn),claim=active[0]
  assert(active.length===1&&claim.key==='rocksuite:'+p.sourceId+':'+r.id&&!claim.unverified&&
    !claim.markedReview&&!claim.assertedFields,'Expected one active verified climb contribution')
  const [source]=claim.fields.sources
  assert(uuid(subjectId)&&claim.fields.sources.length===1&&source.sourceId===p.sourceId&&
    source.subjectId===subjectId&&source.guide===p.guide&&isDeepStrictEqual(r.sources,claim.fields.sources),
    'Wrong placement source or subject')
  const witnesses=rows.filter(x=>x.field==='placementSource'),w=witnesses[0],x=w?.entry
  assert(witnesses.length===1&&w.id===r.id&&w.head===r.revision&&w.source===p.sourceId&&
    hex(w.delivery)&&uuid(w.document)&&w.digest===p.original&&x?.id===r.id&&x.revision===claim.revision&&
    !x.unverified&&!x.assertedFields&&x.evidenceIds?.length&&isDeepStrictEqual(x.evidenceIds,claim.claimIds)&&
    digestValue(x.fields)===digestValue(claim.fields),'No matching current sealed placement delivery')
  const old=state.corrections.spatial
  assert(isDeepStrictEqual(r.spatial,old??claim.fields.spatial)&&
    (!old||old.evidenceIds[0]==='rockingest:cartography:v1'&&old.evidenceIds[3]===p.original),
    'Protected or unrelated position')
  assert(value.footprint===null&&(placement==='ROCK'?value.point===null:
    placement==='INDEPENDENT'&&value.point?.type==='Point'&&value.horizontalUncertaintyMetres!==null),
    'Use ROCK without a climb point or INDEPENDENT with a point and uncertainty')
  return {placement,subjectId,rock,previous}
}

// The public preview must also see dependencies it cannot disclose. Return
// only the existence of a live reference, never a private record or its ID.
export const arrivalUseSQL=`SELECT EXISTS(
 SELECT FROM climbing.projection_references d JOIN climbing.records r ON r.id=d.record_id
 WHERE d.target_id=ANY($1::text[]) AND r.state#>>'{record,stage}'<>'ARCHIVED'
 UNION ALL SELECT FROM climbing.records r WHERE r.state#>>'{record,kind}'='APPROACH'
 AND r.state#>>'{record,stage}'<>'ARCHIVED' AND (r.state#>'{record,segmentIds}') ?| $1::text[]
)`

// The public parent and the pending contribution are different records of
// evidence. Only this entry point can supply the audited parent to the normal
// geography validator. Never project or accept the pending contribution.
function independentGeography(graph,p,core,histories){
  const {subject,sectorId,actions}=p.plan,walk=subject==='walkingNetwork'
  const scope=histories.get('accessScope'),binding=p.edits[0].value.independentArea
  assert(scope?.pending&&scope.kind==='AREA'&&scope.anchor===sectorId&&hex(scope.origin?.digest)&&
    hex(scope.origin.original)&&uuid(scope.origin.source),'Missing authenticated machine overlay')
  assert.deepEqual(binding,{id:scope.id,revision:scope.revision,original:scope.origin.original,seal:digestValue(scope)},
    'Refresh independentAccess inspection for this exact AREA and sector')
  const state=graph.get(scope.id),sector=available(graph.get(sectorId))
  const {pendingUpdate,...published}=state
  const area=available(published),origin=scope.origin
  const anchor=scope.dependencies.find(d=>d.id===sectorId),region=scope.dependencies.find(d=>d.id===area.parentId)
  assert(area.id===scope.id&&area.kind==='AREA'&&area.revision===scope.revision&&area.parentId===scope.parent&&
    area.stage!=='BUSTED'&&!state.createdByHuman&&!state.confirmations&&!state.beforeArchiveStage&&
    pendingUpdate?.requestId===origin.assembly&&pendingUpdate.contribution.key==='rocksuite:'+origin.source+':'+area.id&&
    // Producer uncertainty on private text stays private and unchanged.
    !pendingUpdate.contribution.withdrawn&&!pendingUpdate.contribution.markedReview,
    'Protected or stale AREA overlay')
  assert(sector.kind==='SECTOR'&&sector.parentId===area.id&&sector.stage!=='BUSTED'&&
    anchor?.status==='UNCHANGED'&&anchor.revision===sector.revision&&anchor.parent===area.id&&
    region?.kind==='REGION'&&region.status==='UNCHANGED'&&!['ARCHIVED','BUSTED'].includes(region.stage)&&
    !scope.dependencies.some(d=>d.stage!=='ARCHIVED'&&d.status==='HOLD'),'Held or stale branch')
  for(const [i,{value:v}] of p.edits.entries()){
    const a=actions[i]
    assert.deepEqual(v.independentArea,binding,'Use one sealed parent throughout')
    assert(!Object.hasOwn(v,'anchor')&&v.sectorRevision===sector.revision,'Use the inspected sector')
    if(!walk){
      assert(actions.length===1&&a.recordId===area.id&&v.kind==='AREA'&&p.original===origin.original&&
        p.sourceId===origin.source&&!area.sourceResolution?.unresolved?.includes('spatial'),
        'Use the authenticated AREA original for one spatial decision')
      assert.deepEqual(v.previous,area.spatial,'Review exact prior stored geometry')
    }else{
      assert(a.revision===0&&a.decision==='enrich'&&v.status==='UNKNOWN'&&
        (v.kind==='PATH_SEGMENT'||v.kind==='APPROACH'),'Only new partial evidence with unknown access')
      if(v.kind==='PATH_SEGMENT'){
        assert(hex(v.comparisonDelivery)&&!v.splitFrom,'Bind the original comparison delivery')
      }else{
        assert(v.parking===null&&v.journey?.scope==='PARTIAL'&&v.journey.start==='GAP'&&v.journey.end==='GAP'&&
          !v.destinations&&!v.toward&&v.segments.every(ref=>ref.revision===0&&!ref.shared),
          'Use only new segments, no parking or destination link and explicit gaps')
      }
    }
  }
  if(walk)assert(p.edits.some(e=>e.value.kind==='PATH_SEGMENT'),'Supply new compared geometry')
  return geographyAmendment(graph,p,core,histories,area)
}

// The signer verifies the indexed page bytes and excerpt paths. The locked
// owner independently checks the exact subject the resident attributed them to.
// A publisher root alone supplies no page or place identity.
function arrivalWebSource(state,p,witness){
  const r=state.record,{webCapture:c}=witness
  assert(r.id===witness.id&&r.revision===witness.revision,'Stale web walking witness')
  assert(!state.createdByHuman&&!state.beforeArchiveStage&&!state.confirmations?.some(x=>x.field==='sources')&&
    !r.verification?.unverified?.some(x=>['sources','parentId'].includes(x.field)),'Protected web walking witness')
  assert(c&&uuid(c.subjectId)&&c.document===p.original&&hex(c.document),'Pin the web document and source subject')
  const {subjectId,document,url,citationUrl,binding,excerpts}=c
  assert.deepEqual(c,{subjectId,document,url,citationUrl,binding,excerpts})
  assert(Array.isArray(excerpts)&&excerpts.length>0&&excerpts.length<=65&&excerpts.every(e=>
    hex(e.sha256)&&Array.isArray(e.path)&&e.path.length>=2&&e.path.length<=8&&
    isDeepStrictEqual(e,{path:e.path,sha256:e.sha256})),'Missing checked walking excerpts')
  const matches=s=>s.sourceId===p.sourceId&&s.subjectId===subjectId
  const refs=r.sources.filter(matches),ref=refs[0]
  assert(refs.length===1&&ref.kind==='web'&&ref.url===citationUrl&&(ref.guide??ref.title)===p.guide,
    'Expected one current web walking citation for this exact subject')
  const claims=state.contributions.filter(x=>!x.withdrawn&&x.fields.sources?.some(matches)),claim=claims[0]
  assert(claims.length===1&&!claim.unverified&&!claim.markedReview&&claim.claimIds.length&&
    (!claim.key.startsWith('rocksuite:')||claim.key==='rocksuite:'+p.sourceId+':'+r.id)&&
    (!claim.assertedFields||claim.assertedFields.includes('sources'))&&
    isDeepStrictEqual(claim.fields.sources.filter(matches),refs),'Missing or conflicting active web walking contribution')
  const [site,page]=[citationUrl,url].map(value=>{
    assert(typeof value==='string'&&URL.canParse(value),'Missing walking capture URL')
    const u=new URL(value)
    assert(u.href===value&&u.protocol==='https:'&&!u.username&&!u.password&&!u.hash,'Invalid walking capture URL')
    return u
  })
  if(citationUrl===url)assert.equal(binding,'EXACT_PAGE','Confirm the exact cited walking page')
  else assert(binding==='REVIEWED_ROOT'&&site.pathname==='/'&&!site.search&&page.pathname!=='/'&&
    site.host.replace(/^www[.]/,'')===page.host.replace(/^www[.]/,''),
    'A different page cannot replace a citation. Explicitly assess a publisher root against the checked page')
  return {...ref,url}
}

function geographyAmendment(graph,p,core,histories,independent){
  const {subject,actions,sectorId}=p.plan,walk=subject==='walkingNetwork'
  const arrival=walk&&p.edits[0].value.anchor==='AREA'
  const anchorRecord=available(graph.get(sectorId))
  const ancestor=independent??(anchorRecord.parentId&&available(graph.get(anchorRecord.parentId)))
  const parent=arrival?anchorRecord:ancestor
  let scope,webSource
  if(arrival){
    assert(anchorRecord.kind==='AREA'&&ancestor?.kind==='REGION'&&!ancestor.parentId,'Expected AREA in a root REGION')
    const {witness}=p.edits[0].value
    assert(uuid(witness?.id),'Use a pinned source witness')
    const state=graph.get(witness.id),r=available(state)
    assert((r.id===sectorId||r.parentId===sectorId&&r.kind==='SECTOR')&&!state.corrections.sources&&
      !r.sourceResolution?.unresolved?.length,
      'Use an active area or direct sector citation')
    if(Object.hasOwn(witness,'webCapture')){
      assert(!Object.hasOwn(witness,'chapter'),'Choose either a chapter or a web walking witness')
      webSource=arrivalWebSource(state,p,witness)
    }else{
      assert(r.sources.some(s=>s.sourceId===p.sourceId&&s.guide===p.guide),'Use an active area or direct sector citation')
      if(Object.hasOwn(witness,'chapter')){
        assert(witness.revision===r.revision&&actions.length===1&&p.edits[0].value.kind==='PARKING'&&
          p.edits[0].value.association==='UNLINKED'&&!p.edits[0].value.previousAnchor,
          'Use one unlinked area parking with its exact chapter')
        checkChapter(state,p,witness.chapter,histories,true)
      }else mapDocument(state,witness.revision,p.sourceId,p.guide,p.original,histories.get('arrivalDocuments'))
    }
    assert(histories.get('arrivalInUse')===false,'Record already referenced by a walk or route, or missing dependency check')
    scope={anchor:'AREA',areaRevision:anchorRecord.revision,region:{id:ancestor.id,revision:ancestor.revision},
      witness:{id:r.id,revision:r.revision,...(witness.chapter?{chapter:witness.chapter}:{}),
        ...(webSource?{webCapture:witness.webCapture}:{})},association:'UNLINKED'}
  }
  // The v1 grant binds one anchor UUID and the complete manifest. A place
  // without a sector must never borrow a neighbouring sector's grant.
  const self=!walk&&p.edits[0].value.anchor==='SELF'
  assert(p.operation==='AMEND'&&(arrival||self||anchorRecord.kind==='SECTOR'),'Expected a sector amendment')
  if(self){
    assert(actions.length===1&&actions[0].recordId===sectorId&&['AREA','REGION'].includes(anchorRecord.kind),
      'Expected one directly scoped area or region')
    assert(!parent||anchorRecord.kind==='AREA'&&parent.kind==='REGION','Invalid container parent')
    for(const {record:r} of graph.values())if(r.parentId===sectorId&&r.stage!=='ARCHIVED')
      assert(!['AREA','SECTOR'].includes(r.kind),'Use an active child branch')
  }
  function comparedSegment(s){
    const path=available(s),matches=x=>x.sourceId===p.sourceId&&x.guide===p.guide
    assert(path.kind==='PATH_SEGMENT'&&path.parentId===parent.id&&!path.pathSections&&
      path.spatial.evidenceIds.includes(p.original)&&!s.corrections.sources&&path.sources.some(matches)&&
      s.contributions.some(c=>!c.withdrawn&&!c.unverified&&!c.markedReview&&c.fields.sources.some(matches)),
      'Unresolved segment source')
    return path
  }
  // A junction is a point observation on the walk, never another traversal.
  // External networks may have no catalogue line. When one is cited, pin
  // its stored orientation and revision independently of the walked legs.
  function junctionEvidence(side,journey,segments){
    const ref=journey[side+'Junction']
    if(journey[side]!=='NETWORK_JUNCTION'){
      assert(ref===undefined,'Unexpected '+side+' junction evidence')
      return
    }
    assert(journey.scope==='PARTIAL'&&hex(ref?.assessment),'Use a partial walk and assessed '+side+' junction')
    const {assessment,segment}=ref
    assert.deepEqual(ref,{assessment,...(segment!==undefined?{segment}:{})})
    const tags=['junction',side,assessment]
    if(segment!==undefined){
      assert(uuid(segment?.id),'Expected a junction segment UUID')
      const {id,revision,vertex,shared}=segment
      assert.deepEqual(segment,{id,revision,vertex,...(shared===true?{shared}:{})})
      assert(!actions.some(a=>a.recordId===id)&&!segments.some(s=>s.id===id),
        'Junction must reference a separate unchanged path')
      const state=graph.get(id),path=comparedSegment(state),e=path.spatial.evidenceIds
      assert(path.revision===revision,'Stale junction segment '+id)
      assert(!path.generated&&!state.createdByHuman&&!path.sourceResolution?.unresolved?.length&&
        e.includes('rockingest:walk:v1')&&e.some(k=>k.startsWith('valhalla:')&&hex(k.slice(9)))&&
        e.some(k=>k.startsWith('graph:')&&hex(k.slice(6)))&&
        (shared?!e.includes('sector:'+sectorId):e.includes('sector:'+sectorId)),
        'Use a reviewed comparison and explicit sharing for a junction outside this sector')
      const points=path.line.coordinates
      assert(Number.isSafeInteger(vertex)&&vertex>=0&&vertex<points.length,'Invalid junction vertex on '+id)
      assert.deepEqual(points[vertex],side==='start'?journey.from:journey.to,
        'The '+side+' junction differs from vertex '+vertex+' on '+id)
      tags.push(id,revision,vertex)
      if(shared)tags.push('shared')
    }
    return tags.join(':')
  }
  const changes=new Map()
  for(const [i,a] of actions.entries()){
    const item=p.edits[i],{assessment,value}=item,id=a.recordId,state=graph.get(id)
    assert.deepEqual(item,{field:subject,assessment,value,finding:a.finding})
    assert(hex(assessment)&&a.finding===sha(JSON.stringify(sorted([assessment,value]))),'Spatial finding mismatch')
    const {sectorRevision,kind,basis,precision,horizontalUncertaintyMetres,point,footprint}=value
    if(!self&&!arrival)assert(anchorRecord.revision===sectorRevision,'Stale sector')
    if(arrival){
      if(webSource){
        assert(kind==='PATH_SEGMENT'&&value.association==='UNLINKED'&&!value.previousAnchor&&
          isDeepStrictEqual(value.witness,scope.witness),'Use one web witness for standalone unlinked lines only')
        // A web citation keeps the holder's subject. It cannot certify a
        // description role whose readers require the line as source subject.
        assert(value.descriptionRole===undefined,'Omit descriptionRole for a web walking witness')
      }
      assert(kind==='PARKING'||kind==='PATH_SEGMENT','An area arrival has no approach')
      assert(value.areaRevision===scope.areaRevision&&isDeepStrictEqual(value.region,scope.region),'Stale arrival ancestry')
      if(value.association==='LINK'){
        const {sector,previousRevision}=value,r=available(state)
        assert(uuid(sector?.id),'Use a pinned destination sector')
        const target=available(graph.get(sector.id))
        assert.deepEqual(value,{...scope,association:'LINK',kind,previousRevision:r.revision,
          sector:{id:target.id,revision:target.revision}})
        assert(actions.length===1&&target.kind==='SECTOR'&&target.parentId===sectorId&&
          a.decision==='correct'&&a.revision===previousRevision&&r.parentId===sectorId&&kind==='PARKING'&&r.kind===kind&&
          !r.sectorIds.length&&!r.generated&&!state.createdByHuman&&!state.beforeArchiveStage&&
          !state.corrections.sources&&!state.corrections.parentId&&r.spatial.point&&
          r.spatial.evidenceIds.includes('arrival:'+sectorId)&&r.spatial.evidenceIds.includes('origin:UNLINKED')&&
          !r.sourceResolution?.unresolved?.length&&r.spatial.evidenceIds.includes(p.original)&&
          state.contributions.some(c=>c.key==='rockingest:walk:'+id&&!c.markedReview&&!c.withdrawn&&!c.unverified&&
            c.claimIds[1]===p.original&&c.fields.sources.some(s=>s.sourceId===p.sourceId&&s.guide===p.guide)),
          'Expected one unchanged area parking and a confirmed child sector')
        protect(state,['sectorIds','spatial'],histories)
        const next=core.RecordStateSchema.parse({...state,corrections:{...state.corrections,sectorIds:[target.id]}})
        next.record={...core.resolveRecordState(next),revision:r.revision+1}
        assert.deepEqual(next.record,{...r,revision:r.revision+1,sectorIds:[target.id]},'Link changed unrelated parking data')
        changes.set(id,next)
        continue
      }
      if(value.previousAnchor){
        const {previousAnchor,previousRevision,line,proofSha256,graphSha256}=value
        const original=available(state),from=available(graph.get(previousAnchor.id))
        assert.deepEqual(value,{...scope,kind,previousRevision:original.revision,previousAnchor:{id:from.id,revision:from.revision},
          line:original.line,proofSha256,graphSha256})
        assert(actions.length===1&&kind==='PATH_SEGMENT'&&a.decision==='correct'&&a.revision===previousRevision&&
          from.kind==='SECTOR'&&from.parentId===sectorId&&original.parentId===sectorId&&
          !original.generated&&!original.spatial.measurement&&!state.createdByHuman&&!state.beforeArchiveStage&&
          !state.corrections.parentId&&!original.sourceResolution?.unresolved?.length&&
          state.contributions.some(c=>c.key==='rockingest:walk:'+id&&c.claimIds[1]===p.original&&!c.withdrawn),
          'Use one existing compared line and its original child anchor')
        comparedSegment(state)
        checkTrace(value,p.sourceId,histories.get(proofSha256))
        const tags=original.spatial.evidenceIds
        assert(tags.includes('rockingest:walk:v1')&&tags.includes('sector:'+from.id)&&
          tags.includes('valhalla:'+proofSha256)&&tags.includes('graph:'+graphSha256)&&
          tags.filter(k=>k.startsWith('access:')).every(k=>k==='access:UNKNOWN')&&
          !tags.some(k=>k.startsWith('split:')||k.startsWith('arrival:')),'Changed comparison, access decision or previous anchor')
        protect(state,['spatial','line','pathSections'],histories)
        const evidenceIds=tags.map(k=>k==='sector:'+from.id?'arrival:'+sectorId:k)
        evidenceIds.push('previousAnchor:'+from.id,'associationAssessment:'+assessment)
        const spatial={...original.spatial,evidenceIds}
        const next=core.RecordStateSchema.parse({...state,corrections:{...state.corrections,spatial}})
        next.record={...core.resolveRecordState(next),revision:original.revision+1}
        assert.deepEqual(next.record,{...original,revision:original.revision+1,spatial},'Source path changed')
        changes.set(id,next)
        continue
      }
      assert(value.association==='UNLINKED'&&value.status===undefined&&value.direction===undefined&&
        value.splitFrom===undefined,'Area evidence has no access, travel or sharing claim')
    }
    assert(['documented','inferred','field-verified','unknown'].includes(basis),'Missing evidence basis')
    const anchor=arrival?scope:self?{anchor:'SELF',parent:parent?{id:parent.id,revision:parent.revision}:null}:{sectorRevision}
    const base={...anchor,kind,basis,precision,horizontalUncertaintyMetres}
    if(independent){
      base.independentArea=value.independentArea
      if(!walk)base.previous=independent.spatial
      if(kind==='PATH_SEGMENT')base.comparisonDelivery=value.comparisonDelivery
    }
    const evidenceIds=[walk?'rockingest:walk:v1':'rockingest:cartography:v1','basis:'+basis,assessment,p.original]
    const patch={spatial:{precision,horizontalUncertaintyMetres,evidenceIds,point:null,footprint:null}}
    const spatial=patch.spatial
    const r=independent?.id===id?independent:state&&available(state)
    if(a.revision===0)assert(walk&&a.decision==='enrich'&&!state,'Expected a new walking identity')
    else assert(r&&r.id===id&&r.revision===a.revision&&r.kind===kind&&a.decision==='correct','Stale or incompatible target')
    if(!walk){
      const leaf=['PROBLEM','ROUTE'].includes(kind)
      const binding=leaf?climbPlacement(graph,p,state,value,histories.get(id)??[]):rockWithdrawal(state,p,value,{graph,histories})
      assert.deepEqual(value,{...base,point,footprint,...binding})
      const rock=['BOULDER','CLIFF'].includes(kind)
      assert(leaf||id===sectorId||id===parent?.id||(kind==='REGION'&&parent?.kind==='AREA'&&parent.parentId===id)||
        (rock&&r.parentId===sectorId),'Outside the verified branch')
      assert((precision==='UNKNOWN')===(!point&&!footprint)&&(basis==='unknown')===(precision==='UNKNOWN')&&
        (precision!=='UNKNOWN'||horizontalUncertaintyMetres===null),'Inconsistent uncertainty')
      if(rock)assert(point||binding.withdraw,'Missing rock observation')
      assert(!r.spatial.measurement,'Preserve measured geometry')
      Object.assign(spatial,{point,footprint})
      if(independent){
        protect(state,['spatial'],histories)
        // Re-resolution of a migrated parent can also rewrite grouping or
        // access. Persist only this correction and its public projection.
        const expected={...state,corrections:{...state.corrections,spatial},
          record:{...r,spatial,revision:r.revision+1}}
        const next=core.RecordStateSchema.parse(expected)
        assert.deepEqual(next,expected,'Unexpected change outside AREA position')
        changes.set(id,next)
        continue
      }
    }else{
      assert(parent&&['AREA','REGION'].includes(parent.kind)&&basis!=='unknown'&&precision!=='UNKNOWN','Missing walk context')
      assert(!r||r.parentId===parent.id&&(!r.spatial.measurement&&!r.computedApproach),'Wrong parent or protected walk')
      const {name,description,stage}=value
      assert(typeof description==='string'&&description.trim()&&typeof name==='string'&&name===name.trim(),'Describe the walk and its uncertainty')
      if(r)assert(stage===r.stage,'Unrelated stage change')
      else assert(['SCOUTED','DEVELOPMENT_STARTED','DEVELOPMENT_ADVANCED'].includes(stage),'Missing active stage')
      const common={...base,name,description,stage}
      const {status,direction,journey}=value
      if(status!==undefined){
        assert(['OPEN','UNKNOWN','CLOSED','WITHHELD'].includes(status),'Invalid access status')
        assert(horizontalUncertaintyMetres!==null,'Specify walking uncertainty')
        common.status=status
        evidenceIds.push('access:'+status)
      }else assert(!r?.spatial.evidenceIds.some(k=>k.startsWith('access:')),'Retain explicit walking status')
      if(r){
        const matches=s=>webSource?isDeepStrictEqual(s,webSource):s.sourceId===p.sourceId&&s.guide===p.guide
        if(webSource){
          const claim=state.contributions.find(c=>c.key==='rockingest:walk:'+id)
          assert(r.spatial.evidenceIds.includes('webWitness:'+scope.witness.id)&&
            isDeepStrictEqual(r.sources,[webSource])&&claim&&!claim.withdrawn&&!claim.unverified&&!claim.markedReview&&
            claim.claimIds[1]===p.original&&isDeepStrictEqual(claim.fields.sources,r.sources),'Keep the original web walking witness')
        }
        assert(!state.createdByHuman&&!r.generated&&!state.beforeArchiveStage&&!state.corrections.sources,
          'Protected walking record')
        assert(r.sources.some(matches)&&state.contributions.some(c=>!c.withdrawn&&!c.unverified&&!c.markedReview&&
          c.fields.sources.some(matches))&&(!r.spatial.evidenceIds.includes('rockingest:walk:v1')||
          r.spatial.evidenceIds.includes(p.original)),'Missing active walking source')
      }
      if(!r||r.name!==name)patch.name=name
      if(!r||r.description!==description)patch.description=description
      evidenceIds.push((arrival?'arrival:':'sector:')+sectorId)
      if(arrival){
        assert(!r||!r.sectorIds.length&&!r.sectorId&&!r.pathSections&&
          !state.corrections.parentId&&!state.corrections.sectorIds&&!r.sourceResolution?.unresolved?.length&&
          r.spatial.evidenceIds.includes('arrival:'+sectorId)&&r.spatial.evidenceIds.includes('origin:UNLINKED')&&
          r.spatial.evidenceIds.includes('rockingest:walk:v1'),
          'Only unlinked area evidence may be revised here')
        if(webSource)evidenceIds.push('webWitness:'+scope.witness.id)
        evidenceIds.push('origin:UNLINKED')
      }
      if(kind==='PARKING'){
        assert.deepEqual(value,{...common,point})
        assert(point&&(!r||arrival||r.sectorIds.length===1&&r.sectorIds[0]===sectorId),'Expected one scoped parking')
        spatial.point=point
      }else if(kind==='PATH_SEGMENT'){
        const {line,proofSha256,graphSha256}=value
        if(direction!==undefined){
          assert(status&&['FORWARD','BOTH'].includes(direction),'Use FORWARD or BOTH')
          common.direction=direction
          evidenceIds.push('direction:'+direction)
        }else assert(!status,'Specify segment direction')
        // Cut a new edge from a pinned, immutable sequence. Existing walks
        // continue to reference the full edge until separately reviewed.
        const previous=r?.spatial.evidenceIds.find(x=>x.startsWith('split:'))
        if(value.splitFrom!==undefined){
          const {id:source,revision,first,last}=value.splitFrom
          assert.deepEqual(value.splitFrom,{id:source,revision,first,last})
          assert(!r&&status&&uuid(source)&&!actions.some(a=>a.recordId===source),'Use a new edge and an unchanged split source')
          const state=graph.get(source),original=comparedSegment(state),tags=original.spatial.evidenceIds
          assert(original.revision===revision&&!state.createdByHuman&&!original.generated&&!original.spatial.measurement&&
            tags.includes('rockingest:walk:v1')&&tags.includes('sector:'+sectorId)&&tags.some(x=>x.startsWith('valhalla:')),
            'Stale or unrelated split source')
          // Older compared edges predate both fields. The new assessment
          // supplies them explicitly, never by inferring travel from vertex order.
          const permits=(key,test)=>tags.filter(t=>t.startsWith(key+':')).every(t=>test(t.slice(key.length+1)))
          assert(permits('direction',old=>old===direction||direction==='FORWARD'&&old==='BOTH'),
            'Preserve split direction')
          assert(permits('access',old=>old===status||old==='OPEN'||old==='UNKNOWN'&&
            ['CLOSED','WITHHELD'].includes(status)),'Preserve split restrictions')
          const points=original.line.coordinates
          assert(Number.isSafeInteger(first)&&Number.isSafeInteger(last)&&first>=0&&first<last&&last<points.length&&
            last-first+1<points.length,'Expected an inclusive proper vertex interval')
          assert.deepEqual(line.coordinates,points.slice(first,last+1),'Changed split vertices')
          common.splitFrom=value.splitFrom
          evidenceIds.push(['split',source,revision,first,last].join(':'))
        }else if(previous){
          assert.deepEqual(line,r.line,'A split retains the original vertices')
          evidenceIds.push(previous)
        }
        assert.deepEqual(value,{...common,line,proofSha256,graphSha256})
        assert(!r||arrival||r.spatial.evidenceIds.includes('sector:'+sectorId)&&r.spatial.evidenceIds.includes('rockingest:walk:v1'),
          'Create a new segment to replace shared source geometry')
        checkTrace(value,p.sourceId,histories.get(proofSha256))
        patch.line=line
        evidenceIds.push('valhalla:'+proofSha256,'graph:'+graphSha256)
      }else{
        const {parking,segments}=value
        assert(kind==='APPROACH'&&(!r||r.sectorId===sectorId),'Outside the walking sector')
        assert(Array.isArray(segments)&&segments.length&&new Set(segments.map(s=>s.id)).size===segments.length,'Expected an ordered walk')
        if(value.toward!==undefined){
          const refs=value.toward
          assert(journey?.scope==='PARTIAL'&&journey.end==='GAP'&&value.destinations===undefined&&
            Array.isArray(refs)&&refs.length&&refs.length<=32&&new Set(refs.map(r=>r.id)).size===refs.length,
            'Use distinct partial targets with a remaining gap')
          for(const ref of refs){
            const {id,revision}=ref
            assert.deepEqual(ref,{id,revision})
            const target=available(graph.get(id))
            assert(uuid(id)&&target.revision===revision&&target.parentId===sectorId&&
              ['BOULDER','CLIFF'].includes(target.kind),'Stale or unrelated partial target')
            evidenceIds.push('toward:'+id+':'+revision)
          }
          common.toward=refs
        }else assert(!r?.spatial.evidenceIds.some(k=>k.startsWith('toward:')),'Bind existing partial targets')
        if(journey!==undefined){
          const {scope,start,end,from,to}=journey
          const junctions={}
          for(const side of ['start','end']){
            const tag=junctionEvidence(side,journey,segments)
            if(tag){
              junctions[side+'Junction']=journey[side+'Junction']
              evidenceIds.push(tag)
            }
          }
          assert.deepEqual(journey,{scope,start,end,from,to,...junctions})
          assert(status&&['COMPLETE','PARTIAL','UNKNOWN'].includes(scope)&&
            ['PARKING','TRAILHEAD','GAP','UNKNOWN','NETWORK_JUNCTION'].includes(start)&&
            ['DESTINATION','GAP','UNKNOWN','NETWORK_JUNCTION'].includes(end)&&
            (start==='PARKING')===(parking!==null),'Invalid walking scope or endpoint type')
          assert(scope!=='COMPLETE'||end==='DESTINATION'&&['PARKING','TRAILHEAD'].includes(start),
            'A complete walk requires a known start and destination')
          assert(!r?.approachTerminal?.extensionId&&!r?.approachTerminal?.adoptedIds?.length,
            'Preserve existing terminal links')
          if(value.destinations!==undefined){
            const refs=value.destinations
            assert(Array.isArray(refs)&&refs.length&&refs.length<=32&&end==='DESTINATION','Expected named destinations')
            patch.rockIds=refs.map(ref=>{
              const {id,revision}=ref
              assert.deepEqual(ref,{id,revision})
              const target=available(graph.get(id))
              assert(uuid(id)&&target.revision===revision&&target.parentId===sectorId&&
                ['BOULDER','CLIFF'].includes(target.kind),'Stale or unrelated destination')
              return id
            })
            assert(!r?.rockIds?.length||r.rockIds.every(id=>patch.rockIds.includes(id)),'Preserve existing destinations')
            common.destinations=refs
          }else assert(!r?.rockIds?.length,'Bind existing destinations')
          common.journey=journey
          evidenceIds.push('scope:'+scope,'start:'+start,'end:'+end)
          for(const ref of segments){
            if(ref.reverse===true)evidenceIds.push('reverse:'+ref.id)
            if(ref.shared===true)evidenceIds.push('shared:'+ref.id)
          }
        }else assert(!status,'Specify walking scope and endpoints')
        assert.deepEqual(value,{...common,parking,segments})
        patch.parkingId=parking?.id??null
        patch.segmentIds=segments.map(s=>s.id)
      }
    }
    let next
    if(!r){
      const fields={kind,name:value.name,description:value.description,parentId:parent.id,stage:value.stage,visibility:'PUBLIC',
        generated:false,sources:[webSource??{sourceId:p.sourceId,subjectId:id,guide:p.guide}],characteristics:[],media:[],establishment:[],
        grade:null,sectorIds:kind==='PARKING'&&!arrival?[sectorId]:[],sectorId:kind==='APPROACH'?sectorId:null,
        parkingId:null,segmentIds:[],line:null,...patch}
      next=core.RecordStateSchema.parse({record:{id,revision:1,...fields},createdByHuman:false,corrections:{},
        contributions:[{key:'rockingest:walk:'+id,revision:1,withdrawn:false,fields,claimIds:[assessment,p.original]}]})
    }else{
      protect(state,[...Object.keys(patch),...(kind==='PATH_SEGMENT'?['pathSections']:kind==='APPROACH'?['approachTerminal']:[])],histories)
      next=core.RecordStateSchema.parse({...state,corrections:{...state.corrections,...patch}})
      if(kind==='APPROACH'&&next.derivations){
        delete next.derivations.approachTerminal
        delete next.derivations.approachMetrics
        delete next.derivations.approachPreference
      }
      if(kind==='PARKING'&&next.derivations)delete next.derivations.parkingRoad
    }
    next.record={...core.resolveRecordState(next),revision:a.revision+1}
    for(const [k,v] of Object.entries(patch))assert.deepEqual(next.record[k],v,'Owner changed '+k)
    if(r){
      const ignored=new Set(['revision','verification','sourceResolution',...Object.keys(patch),
        ...(kind==='APPROACH'?['approachTerminal','approachMetrics',...(r.approachPreference?.basis&&
          r.approachPreference.basis!=='SOURCE_STATED'&&!state.corrections.approachPreference?['approachPreference']:[])]:kind==='PARKING'?['parkingRoad','parkingEstimate']:[])])
      const rest=x=>Object.fromEntries(Object.entries(x).filter(([k])=>!ignored.has(k)))
      // If every active source omits grouping, source resolution can mask
      // an automatic derivation with undefined only when the old record had
      // the key. Preserve its exact presence across repeated spatial edits.
      const legacy={membership:'AUTOMATIC',nameComponents:[]}
      const materialized=x=>isDeepStrictEqual(x.grouping,legacy)
      if(!walk&&isDeepStrictEqual(state.derivations?.grouping,legacy)&&
          !Object.hasOwn(state.corrections,'grouping')&&!state.confirmations?.some(c=>c.field==='grouping')&&
          state.contributions.every(c=>c.withdrawn||!Object.hasOwn(c.fields,'grouping'))&&
          ((!Object.hasOwn(r,'grouping')&&materialized(next.record))||
           (materialized(r)&&next.record.grouping===undefined))&&
          isDeepStrictEqual(core.resolveRecordState(state).grouping,next.record.grouping)){
        if(materialized(r))next.record.grouping=r.grouping
        else delete next.record.grouping
      }
      const expected=rest(r),actual=rest(next.record)
      if(!isDeepStrictEqual(actual,expected)){
        const fields=[...new Set([...Object.keys(expected),...Object.keys(actual)])].filter(k=>
          Object.hasOwn(actual,k)!==Object.hasOwn(expected,k)||!isDeepStrictEqual(actual[k],expected[k]))
        throw Error('Unexpected change outside spatial amendment for '+id+' r'+r.revision+': '+fields.sort().join(', '))
      }
    }
    changes.set(id,core.RecordStateSchema.parse(next))
  }
  if(walk){
    function resolve(ref,kind){
      const {id,revision}=ref
      assert.deepEqual(ref,{id,revision})
      assert(uuid(id)&&revision===(graph.get(id)?.record.revision??0),'Stale walking reference')
      const r=available(changes.get(id)??graph.get(id))
      assert(r.kind===kind&&r.parentId===parent.id,'Wrong walking reference')
      return r
    }
    for(const {value:v} of p.edits)if(v.kind==='APPROACH'){
      let end
      if(v.parking!==null){
        const lot=resolve(v.parking,'PARKING')
        assert(lot.sectorIds.includes(sectorId)&&lot.spatial.point,'Unlinked parking')
        end=lot.spatial.point.coordinates
      }
      for(const [i,ref] of v.segments.entries()){
        const {id,revision,reverse,shared}=ref
        assert.deepEqual(ref,{id,revision,...(v.journey&&reverse===true?{reverse}:{}),...(v.journey&&shared===true?{shared}:{})})
        const path=resolve({id,revision},'PATH_SEGMENT'),e=path.spatial.evidenceIds
        assert(e.includes('rockingest:walk:v1')&&e.some(k=>k.startsWith('valhalla:'))&&
          (shared?!changes.has(id)&&!e.includes('sector:'+sectorId):e.includes('sector:'+sectorId)),
          'Expected a compared segment and explicit sharing across sectors')
        if(shared||v.journey)comparedSegment(changes.get(id)??graph.get(id))
        assert(!reverse||e.includes('direction:BOTH'),'Reverse travel requires a bidirectional segment')
        const points=path.line.coordinates,first=points.at(reverse?-1:0)
        if(!i&&v.journey)assert.deepEqual(first,v.journey.from,'Changed start')
        if(end)assert.deepEqual(first,end,'Disconnected walk')
        end=points.at(reverse?0:-1)
      }
      if(v.journey)assert.deepEqual(end,v.journey.to,'Changed endpoint')
    }
    // Editing a shared edge must include every existing dependent walk, even
    // if its references did not change. Check the full graph again under lock.
    for(const {record:r} of graph.values())if(r.kind==='APPROACH'&&r.stage!=='ARCHIVED'&&
      (changes.has(r.parkingId)||r.segmentIds.some(id=>changes.has(id))))
      assert(changes.has(r.id),'Include all walks affected by the changed edge or parking')
  }
  return changes
}

// A new photographic edition of an existing traced sheet. Every choice of
// viewpoint, membership and path comes from one signed resident decision.
// Store the immutable inputs on the holder. Only the matching journal entry
// can make them visible, and they never change a provider drawing.
function galleryMedia(graph,p,holder,value,origins){
  const {sectorRevision,sheetId,imageSha256,revisionId,backgroundSha256,frames,direct}=value
  assert.deepEqual(value,{sectorRevision,sheetId,imageSha256,revisionId,backgroundSha256,frames,...(direct?{direct}:{})})
  const sector=available(graph.get(p.plan.sectorId))
  assert(p.operation==='AMEND'&&p.plan.subject==='geography'&&p.edits.length===1&&
    p.plan.actions[0].decision==='correct'&&sector.kind==='SECTOR'&&sector.revision===sectorRevision&&
    ['BOULDER','CLIFF'].includes(holder.kind)&&holder.parentId===sector.id)
  const sheets=[...holder.media,...sector.media].filter(m=>m.id===sheetId&&m.kind==='TOPO'&&m.provider==='ROCKDEV'&&
    m.status==='READY'&&m.versionId===revisionId&&m.sha256===imageSha256&&m.publication)
  assert.equal(sheets.length,1,'Missing current guide publication')
  const pub=sheets[0].publication
  assert(pub.revisionId===revisionId&&pub.imageSha256===imageSha256&&pub.photoSha256===backgroundSha256)
  const media=[...holder.media],covered=new Set(),views=new Set()
  const fraction=n=>Number.isFinite(n)&&n>=0&&n<=1
  const point=pt=>pt&&fraction(pt.x)&&fraction(pt.y)&&Object.keys(pt).length===2
  if(direct){
    const view=inspectTopo(graph,p,holder.id,holder.revision,sheetId,null,null,origins)
    const {basis,sourceBox}=direct
    assert.deepEqual(direct,{basis:view.basis,sourceBox},'Inspect the current legacy tracing again')
    assert(hex(basis)&&Array.isArray(sourceBox)&&sourceBox.length===4&&sourceBox.every(fraction)&&
      sourceBox[0]<sourceBox[2]&&sourceBox[1]<sourceBox[3],'Use normalized PDF page bounds')
    assert(frames.length===1,'One exposure per legacy publication')
    const [{clean,original,page,lines}]=frames
    assert(clean.width===original.width&&clean.height===original.height,'Use matching original and clean dimensions')
    assert(lines.length===view.paths.length&&lines.every(l=>!l.original)&&
      view.paths.every(path=>path.proof.sourcePages.includes(page)&&lines.some(l=>l.climbId===path.climbId)),
      'Match the entire exposure and verified PDF page')
  }
  const add=(input,page)=>{
    const {crop,assetId,sha256,receipt,width,height,byteSize}=input
    assert.deepEqual(input,{crop,assetId,sha256,receipt,width,height,byteSize})
    assert([crop,sha256,receipt].every(hex)&&[width,height,byteSize].every(n=>Number.isSafeInteger(n)&&n>0))
    assert.equal(assetId,[sha256.slice(0,8),sha256.slice(8,12),'5'+sha256.slice(13,16),
      'a'+sha256.slice(17,20),sha256.slice(20,32)].join('-'))
    const id='guide-frame:'+sha256
    const existing=media.find(m=>m.id===id)
    if(existing){
      assert(existing.provider==='CATALOG'&&existing.status==='READY'&&existing.sha256===sha256&&
        existing.kind==='PHOTO'&&existing.assetId===assetId&&existing.byteSize===byteSize&&!existing.documentaryPhoto)
      return
    }
    assert(!media.some(m=>m.assetId===assetId||m.sha256===sha256),'Conflicting gallery asset')
    assert(!graph.get(holder.id).suppressedMediaIds?.some(v=>v===id||v===assetId))
    media.push({id,assetId,kind:'PHOTO',provider:'CATALOG',revision:1,status:'READY',problemIds:[],
      sha256,byteSize,mimeType:'image/jpeg',attribution:p.guide+' · PDF p. '+page})
  }
  assert(Array.isArray(frames)&&frames.length&&frames.length<=64)
  for(const frame of frames){
    const {clean,original,page,lines,verification}=frame
    assert.deepEqual(frame,{clean,original,page,lines,verification})
    assert(typeof verification==='string'&&verification.trim()&&verification.length<=4000,'Record the visual review')
    assert(Number.isSafeInteger(page)&&page>0&&clean.sha256!==original.sha256&&!views.has(clean.sha256))
    views.add(clean.sha256)
    add(clean,page);add(original,page)
    const members=new Set(),labels=new Set()
    assert(Array.isArray(lines)&&lines.length&&lines.length<=128)
    assert(lines.some(l=>!l.original||l.original.sha256===original.sha256),'Identify the members of the default original')
    for(const l of lines){
      const {climbId,revision,label,points,placement,original:marked}=l
      assert.deepEqual(l,{climbId,revision,label,points,...(placement?{placement}:{}),...(marked?{original:marked}:{})})
      if(marked){
        assert(marked.sha256!==clean.sha256,'An original cannot be the clean background')
        add(marked,page)
      }
      assert(!members.has(climbId)&&label&&!labels.has(label))
      members.add(climbId);labels.add(label);covered.add(climbId)
      const c=available(graph.get(climbId))
      assert(c.parentId===holder.id&&c.climb?.sectorId===sector.id&&c.revision===revision&&c.printedLabel===label&&
        pub.routes.some(r=>r.climbId===climbId&&r.kind===c.kind),'Stale gallery member')
      const prepared=c.media.find(m=>m.kind==='PHOTO'&&m.provider==='CATALOG'&&m.status==='READY'&&
        !m.documentaryPhoto&&m.sha256===backgroundSha256&&m.preparation?.outputSha256===backgroundSha256)
      const proof=prepared?.preparation
      assert(direct||proof&&proof.sourceId===p.sourceId&&proof.sourcePages.includes(page)&&
        c.climb.drawings.some(d=>d.photoId===prepared.id&&d.photoSha256===backgroundSha256)&&
        c.sources.some(s=>(s.guide??s.title)===p.guide&&s.sourceId===p.sourceId),'Wrong source or tracing')
      assert(Array.isArray(points)&&points.length>=2&&points.length<=4096&&points.every(point)&&
        points.some(pt=>pt.x!==points[0].x||pt.y!==points[0].y),'Invalid tracing')
      if(placement){
        const {x,y,point:index,via}=placement
        assert.deepEqual(placement,{x,y,...(index!==undefined?{point:index}:{}),...(via?{via}:{})})
        assert(fraction(x)&&fraction(y)&&(index===undefined?!via:Number.isInteger(index)&&index>=0&&index<points.length))
        if(via)assert(Array.isArray(via)&&via.length<=32&&via.every(point))
      }
    }
  }
  for(const id of pub.expectedClimbIds){
    const c=graph.get(id)?.record
    assert(c&&c.climb?.sectorId===sector.id,'Missing source member')
    if(c.parentId===holder.id)assert(covered.has(id),'Include every local line of the source sheet')
  }
  return media
}

// Assemble a reviewed map on the granted sector or its current ancestors.
// Preserve original page assets, including those already carried by a provider.
// The same source can have more than one edition. A title, a sibling
// picture or an arbitrary UUID cannot select one. Use the complete history
// for conflicts but require a live delivery for a delivered document.
export const mapDocumentSQL=`WITH live AS (
 SELECT delivery_id,fact#>>'{citation,sourceDocumentId}' document,revision_id
 FROM climbing.current_source_facts
 WHERE source_system='CLIMBING_INGEST' AND source_id=$1 AND delivery_id IS NOT NULL
 AND fact->>'operation'='upsert' AND fact->'uncertain'='false'::jsonb
)
SELECT d.payload->>'sourceDocumentId' document,d.payload->>'sourceSha256' digest,
 bool_or(h.operation='UPSERT' AND h.revision_id=d.revision_id) AS active,false AS legacy
 FROM climbing.climb_deliveries d LEFT JOIN climbing.climb_heads h
 ON (h.source_id,h.climb_id)=(d.source_id,d.climb_id)
 WHERE d.source_id=$1 GROUP BY 1,2
UNION ALL
SELECT d.payload->>'sourceDocumentId',d.payload->>'sourceSha256',
 bool_or(d.actor='service:rockingest' AND d.payload->>'contract'='rockingest.approved-facts.v2'
   AND d.payload->>'sourceSystem'=d.source_system AND d.payload->>'sourceId'=d.source_id::text
   AND d.receipt->>'contract'='catalog.approved-delivery.receipt.v2'
   AND d.receipt->>'id'=d.id::text AND d.receipt->>'payloadSha256'=d.payload_sha256
   AND d.proof->'sources' @> jsonb_build_array(jsonb_build_object(
     'sourceDocumentId',d.payload->>'sourceDocumentId','sha256',d.payload->>'sourceSha256'))
   AND EXISTS(SELECT FROM live l WHERE l.delivery_id=d.id AND l.document=d.payload->>'sourceDocumentId'
     AND d.receipt->'revisionIds' ? l.revision_id::text)),true
 FROM climbing.source_deliveries d WHERE d.source_system='CLIMBING_INGEST' AND d.source_id=$1
 GROUP BY 1,2 LIMIT 257`

// A provider page establishes the local association. Only an independent
// current ledger head can attest the document bytes. Never use a caption.
function pageDocument(state,sourceId,original,documents){
  const r=available(state)
  assert(!state.createdByHuman&&!state.beforeArchiveStage&&!state.corrections?.sources&&
    !state.corrections?.media&&!state.corrections?.presentation&&!state.corrections?.container?.guideMaps&&
    !state.confirmations?.some(c=>['sources','media','presentation','container'].includes(c.field))&&
    (!r.container||r.container.guideMaps.status==='PRESENT'),'Protected map witness')
  assert(Array.isArray(documents)&&documents.length<=256,'Missing or excessive document history')
  const hits=documents.filter(d=>d.digest===original)
  const document=hits[0]?.document
  assert(uuid(document)&&hits.every(d=>d.document===document&&d.active===true)&&
    !documents.some(d=>d.document===document&&d.digest!==original),'Missing, retired or conflicting document witness')
  const documentPages=[]
  for(const m of r.media){
    if(m.kind!=='SOURCE_MAP'||m.source.role!=='PAGE'||m.source.sourceId!==sourceId||
      m.source.sourceDocumentId!==document||m.provider!=='CATALOG'||m.status!=='READY'||
      m.visibility&&m.visibility!=='PUBLIC'||m.mimeType!=='image/jpeg'||!hex(m.sha256)||
      m.imageView||m.preparation||m.publication||state.suppressedMediaIds?.includes(m.id)||
      r.container&&!r.container.guideMaps.mapIds.includes(m.source.mapId))continue
    const owners=(state.providerMedia??[]).filter(s=>s.assetIds.includes(m.id))
    if(owners.length!==1||owners[0].provider!=='CATALOG'||!owners[0].placeId.startsWith(sourceId+':')||
      !owners[0].media.some(page=>isDeepStrictEqual(page,m)))continue
    // RockDB sourceMapAssetId binds the place alias, group, role and original bytes.
    const h=sha(JSON.stringify(['rockdb.source-map.v1',owners[0].placeId,m.source.mapId,'PAGE',m.sha256]))
    if(m.id===m.assetId&&m.id===[h.slice(0,8),h.slice(8,12),'5'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20,32)].join('-'))
      documentPages.push({id:m.id,assetId:m.assetId,revision:m.revision,hash:m.sha256,source:m.source})
  }
  assert(documentPages.length,'Missing exact active provider PAGE on this place')
  return {sourceDocumentId:document,basis:'PROVIDER_PAGE',documentPages}
}

// Attest only the PDF namespace. No place, media or attribution is taken
// from a different branch. Old tree imports have no delivery UUID.
export const mapEditionSQL=`SELECT DISTINCT m.request#>>'{p,guide}' guide
 FROM climbing.mutations m JOIN climbing.changes c USING(actor,mutation_id)
 JOIN climbing.records r ON r.id=c.record_id
 WHERE m.actor='service:rockingest' AND c.operation='CREATE' AND c.revision=1
 AND m.request#>>'{grant,id}'=c.decision_id AND m.request#>>'{grant,kind}'='SERVICE'
 AND m.request#>>'{grant,manifest}'=m.request_sha256 AND m.request#>>'{p,request}'=c.mutation_id::text
 AND m.request#>>'{p,contract}'='rockingest.guide-revision.v1'
 AND m.request#>>'{p,plan,subject}'='placeTree' AND m.request#>>'{p,sourceId}'=$1
 AND c.state#>>'{contributions,0,fields,sources,0,subjectId}'=r.id::text
 AND m.request#>>'{p,original}'=$2 AND c.state#>>'{contributions,0,claimIds,1}'=$2
 AND c.state#>>'{contributions,0,key}'='rockingest:tree:'||r.id::text
 AND c.state#>>'{contributions,0,fields,sources,0,sourceId}'=$1
 AND c.state#>>'{contributions,0,fields,sources,0,guide}'=m.request#>>'{p,guide}'
 AND c.state#>'{contributions,0,withdrawn}'='false'::jsonb
 AND (r.state->'contributions') @> jsonb_build_array(c.state#>'{contributions,0}')
 AND (r.state#>'{record,sources}') @> (c.state#>'{contributions,0,fields,sources}')
 AND r.state#>>'{record,visibility}'='PUBLIC' AND r.state#>>'{record,stage}'<>'ARCHIVED'
 AND NOT (r.state ?| ARRAY['reviewHold','pendingCorrections','pendingUpdate','pendingCompletion'])
 LIMIT 2`

function editionIdentity(guide,original,documents,namespace){
  assert(Array.isArray(documents)&&documents.length<=256,'Missing or excessive document history')
  if(!documents.length){
    assert(namespace?.length===1&&namespace[0].guide===guide,'No signed PDF namespace for this edition')
    return {basis:'TREE_NAMESPACE',sourceDocumentId:documentKey(original)}
  }
  const hits=documents.filter(d=>d.digest===original)
  const document=hits[0]?.document
  assert(uuid(document)&&hits.every(d=>d.active===true&&d.document===document)&&
    !documents.some(d=>d.document===document&&d.digest!==original),'Missing, retired or conflicting edition delivery')
  return {basis:'EDITION_DELIVERY',sourceDocumentId:document}
}

export function mapDocument(state,revision,sourceId,guide,original,documents,namespace){
  const r=available(state)
  assert(['SECTOR','AREA','REGION'].includes(r.kind)&&r.revision===revision,'Stale map witness')
  assert(uuid(sourceId)&&hex(original)&&typeof guide==='string'&&guide.trim(),'Invalid map source')
  assert(Array.isArray(documents)&&documents.length<=256,'Missing or excessive document history')
  const refs=r.sources.filter(s=>s.sourceId===sourceId&&s.guide===guide)
  if(!refs.length&&namespace){
    const binding=editionIdentity(guide,original,documents,namespace)
    if(!r.media.some(m=>m.kind==='SOURCE_MAP'&&m.source.sourceId===sourceId&&
      m.source.sourceDocumentId===binding.sourceDocumentId))return {...binding,requiresAssessment:true}
  }
  if(!refs.length)return pageDocument(state,sourceId,original,documents)
  const tree=refs.length===1&&refs[0].kind===undefined&&refs[0].subjectId===r.id
  assert(refs.length===1&&!refs[0].url&&(tree||refs[0].kind==='file'),'Expected one current PDF citation')
  const claims=state.contributions.filter(c=>!c.withdrawn&&c.fields.sources?.some(s=>
    s.sourceId===sourceId&&s.guide===guide&&s.kind===refs[0].kind&&!s.url&&s.subjectId===refs[0].subjectId))
  assert(claims.length===1&&!claims[0].markedReview&&!claims[0].unverified,'Missing active map source claim')
  if(claims[0].key.startsWith('rockingest:edition:')){
    const [assessment,digest,sourceDocumentId,basis]=claims[0].claimIds
    assert(hex(assessment)&&digest===original&&uuid(sourceDocumentId)&&
      claims[0].key==='rockingest:edition:'+sourceId+':'+sourceDocumentId,'Different signed edition')
    if(basis==='TREE_NAMESPACE'){
      assert(!documents.length&&documentKey(original)===sourceDocumentId,'Changed edition namespace')
    }else{
      assert(documents.length&&editionIdentity(guide,original,documents).sourceDocumentId===sourceDocumentId,
        'Changed edition delivery')
    }
    return {basis,sourceDocumentId}
  }
  if(tree){
    const [claim]=claims
    assert(!state.createdByHuman&&!state.corrections?.sources&&claim.key==='rockingest:tree:'+r.id&&
      claim.claimIds.length===2&&hex(claim.claimIds[0])&&claim.claimIds[1]===original&&
      isDeepStrictEqual(claim.fields.sources,refs),'Missing exact signed tree document')
  }
  // Legacy fact deliveries may authenticate a provider page only.
  const legacy=documents.filter(d=>d.legacy)
  documents=documents.filter(d=>!d.legacy)
  if(tree&&!documents.length){
    assert(!legacy.length,'Conflicting tree document history')
    return {sourceDocumentId:documentKey(original),basis:'TREE_PDF'}
  }
  if(documents.length){
    const hits=documents.filter(d=>d.digest===original)
    assert(hits.length===1&&hits[0].active&&uuid(hits[0].document)&&
      documents.filter(d=>d.document===hits[0].document).length===1,'Missing, retired or conflicting document witness')
    return {sourceDocumentId:hits[0].document,basis:'DELIVERY'}
  }
  // Old guide_index imports did not allocate a document UUID. The signer
  // verifies the one permitted PDF against the registered edition first.
  const [claim]=claims
  assert(claim.key==='guide_index:'+r.id&&claim.claimIds.every(hex)&&
    (claim.claimIds.length===1||claim.claimIds.length===2&&claim.claimIds[1]===original),
    'No exact index document witness')
  return {sourceDocumentId:documentKey(original),basis:'INDEX_PDF'}
}

// Reproduce the two deployed UUIDv5 registries. A computed UUID is only
// an expectation. Require the exact signed index subject or an original
// page introduced by an authenticated owner mutation as well.
function chapterId(atlas,...parts){
  const json=JSON.stringify(parts)
  const name=atlas?'rockingest:atlas:v1:'+sha(json):'rockingest:guide-index:v1:'+json
  const h=createHash('sha1').update(Buffer.from('6ba7b8119dad11d180b400c04fd430c8','hex')).update(name).digest()
  h[6]=(h[6]&15)|80
  h[8]=(h[8]&63)|128
  return h.subarray(0,16).toString('hex').replace(/^(........)(....)(....)(....)/,'$1-$2-$3-$4-')
}

// A single, explicitly nominated public witness. Return only the original
// active index references and still-visible pages from owner imports.
export const mapChapterSQL=`WITH witness AS (
 SELECT r.id,r.revision,r.state,c.state#>'{contributions,0}' claim
 FROM climbing.records r JOIN climbing.changes c ON c.record_id=r.id AND c.revision=1
 WHERE r.id=$1 AND r.revision BETWEEN 1 AND 512 AND c.actor='service:rockingest'
 AND c.operation='CREATE' AND c.decision_id IS NOT NULL
 AND c.state#>>'{contributions,0,key}'='guide_index:'||r.id
 AND c.state#>>'{contributions,0,revision}'='1'
 AND c.state#>>'{contributions,0,withdrawn}'='false'
 AND NOT ((c.state#>'{contributions,0}') ?| ARRAY['unverified','markedReview'])
 AND r.state#>>'{record,visibility}'='PUBLIC' AND r.state#>>'{record,stage}' NOT IN ('ARCHIVED','BUSTED')
 AND r.state#>>'{record,kind}' IN ('AREA','REGION','SECTOR')
 AND r.state->>'createdByHuman'='false'
 AND NOT (r.state ?| ARRAY['reviewHold','pendingCorrections','pendingUpdate','pendingCompletion','beforeArchiveStage'])
 AND NOT (r.state->'record' ? 'obsolete')
 AND NOT EXISTS(SELECT FROM jsonb_array_elements(r.state->'contributions') v
   WHERE v ?| ARRAY['unverified','markedReview'])
 AND NOT (r.state->'corrections' ?| ARRAY['sources','presentation'])
 AND coalesce(r.state#>>'{record,review}','ACCEPTED')='ACCEPTED'
 AND coalesce(r.state#>'{record,sourceResolution,unresolved}','[]')='[]'
 AND NOT EXISTS(SELECT FROM jsonb_array_elements(r.state->'confirmations') x
   WHERE x->>'field' IN ('sources','media','container','presentation'))
 AND (SELECT count(*) FROM climbing.changes h WHERE h.record_id=r.id AND h.revision BETWEEN 1 AND r.revision
   AND (h.state->'contributions') @> jsonb_build_array(c.state#>'{contributions,0}')
   AND (h.state#>'{record,sources}') @> (c.state#>'{contributions,0,fields,sources}')
   AND (h.revision<>r.revision OR h.state=r.state))=r.revision
)
SELECT w.id,w.revision::integer,w.claim#>'{fields,sources}' sources,
 ARRAY(SELECT jsonb_build_object('id',a->>'id','assetId',a->>'assetId','hash',a->>'sha256','source',a->'source')
  FROM jsonb_array_elements(w.state#>'{record,media}') a
  WHERE a->>'kind'='SOURCE_MAP' AND a#>>'{source,role}'='PAGE' AND a->>'provider'='CATALOG'
  AND a->>'status'='READY' AND coalesce(a->>'visibility','PUBLIC')='PUBLIC'
  AND a->>'mimeType'='image/jpeg'
  AND NOT coalesce((w.state->'suppressedMediaIds') ? (a->>'id'),false)
  AND (w.state#>'{record,container}' IS NULL OR (w.state#>'{record,container,guideMaps,mapIds}') ? (a#>>'{source,mapId}'))
  AND EXISTS(SELECT FROM climbing.changes h JOIN climbing.mutations m USING(actor,mutation_id)
    JOIN climbing.changes prior ON prior.record_id=h.record_id AND prior.revision=h.revision-1
    WHERE h.record_id=w.id AND h.revision<=w.revision AND h.operation='MEDIA'
    AND h.actor='service:rockexplorer:guide-photos'
    AND h.state#>'{record,media}' @> jsonb_build_array(a)
    AND NOT (prior.state#>'{record,media}' @> jsonb_build_array(a))
    AND ((m.request->>'operation'='REVIEW_GUIDE_PLACEMENT_AND_MEDIA'
      AND m.request->>'manifest' ~ '^[0-9a-f]{64}$' AND h.decision_id='guide-photos:'||m.request_sha256
      AND m.request->'changes'->w.id->'media' @> jsonb_build_array(a))
     OR (m.request->>'operation'='PUBLISH_VERIFIED_GUIDE_PHOTOS'
      AND m.request->>'planDigest' ~ '^[0-9a-f]{64}$' AND h.decision_id='guide-photos:'||(m.request->>'planDigest')
      AND (m.request->'sources') @> jsonb_build_array(jsonb_build_object('id',w.id,
        'patch',jsonb_build_object('media',jsonb_build_array(a)))))))
  ORDER BY a->>'id' LIMIT 65) pages
FROM witness w`

function chapterGuards(state,events){
  const r=available(state)
  assert(!state.createdByHuman&&!state.beforeArchiveStage&&!state.corrections.sources&&!state.corrections.presentation&&
    !state.corrections.container?.guideMaps&&!state.suppressedMediaIds?.length&&
    (!r.container||r.container.guideMaps.status==='PRESENT')&&
    !state.confirmations?.some(c=>['sources','media','presentation','container'].includes(c.field))&&
    !r.sourceResolution?.unresolved?.length&&!state.contributions.some(c=>c.unverified||c.markedReview)&&
    events?.at(-1)?.revision===r.revision&&events.every(e=>e.head===r.revision&&
      (!e.fields.length||e.automated===true||e.imported===true||e.reviewed===true))&&
    (!state.corrections.media||events.some(e=>e.fields.includes('media'))),'Protected or unresolved chapter history')
}

export function inspectChapter(state,{id,revision,guide,mapSourceId:sourceId},original,registration,history,arrival=false){
  const r=available(state)
  assert(r.id===id&&r.revision===revision&&r.stage!=='BUSTED'&&['REGION','AREA','SECTOR'].includes(r.kind),
    'Stale or unavailable chapter target')
  const {file,number,total,editionId,witnessId}=registration
  assert(typeof file==='string'&&file.trim()&&typeof guide==='string'&&guide.trim()&&hex(original)&&
    Number.isSafeInteger(number)&&number>0&&Number.isSafeInteger(total)&&total>=number&&
    (editionId===null||hex(editionId))&&uuid(witnessId),'Invalid chapter registration')
  const atlas=sourceId===chapterId(true,'guide',guide)
  assert(atlas||sourceId===chapterId(false,'guide',guide),'Wrong registered guide namespace')
  const sourceDocumentId=chapterId(atlas,'document',original)
  const docs=history.get(arrival?'arrivalDocuments':sourceId)
  assert(Array.isArray(docs)&&docs.length<=256&&docs.every(d=>
    (d.document!==sourceDocumentId&&d.digest!==original)||
    (d.document===sourceDocumentId&&d.digest===original&&d.active===true)),'Conflicting or retired chapter delivery')
  const rows=history.get('mapChapter'),w=rows?.[0]
  assert(rows?.length===1&&w.id===witnessId&&w.pages.length<=64&&
    (w.id!==id||w.revision===revision),'Missing or stale active chapter witness')
  const index=chapterId(false,'guide',guide)
  const subject=chapterId(false,'subject',w.id,original)
  const cited=w.sources.filter(s=>s.sourceId===index&&s.guide===guide&&s.kind==='file'&&!s.url)
  assert(cited.length,'Missing active index credit for this title')
  const exact=cited.filter(s=>s.subjectId===subject)
  const pages=w.pages.filter(m=>m.source.sourceId===sourceId&&m.source.sourceDocumentId===sourceDocumentId)
  const alternate=chapterId(!atlas,'document',original)
  const native=r.media.filter(m=>m.kind==='SOURCE_MAP'&&
    [sourceDocumentId,alternate].includes(m.source.sourceDocumentId))
  assert(native.length<=64&&native.every(m=>m.status==='READY'&&(!m.visibility||m.visibility==='PUBLIC')&&
    m.source.sourceId===chapterId(m.source.sourceDocumentId===sourceDocumentId?atlas:!atlas,'guide',guide)),
    'Conflicting or unavailable map identity on this target')
  // Commit the full source, including joins and fractional crops. Keep the
  // signed cross-language representation bounded and free of floats.
  const existingViews=native.map(({id,assetId,sha256,source})=>{
    const {sourceId,sourceDocumentId,mapId,role,order,page,printedPage=null}=source
    return {id,assetId,hash:sha256,sourceHash:sha(JSON.stringify(sorted(source))),
      sourceId,sourceDocumentId,mapId,role,order,page,printedPage}
  })
  assert(pages.every(m=>uuid(m.assetId)&&hex(m.hash)&&m.source.role==='PAGE'&&m.source.crop===null),
    'Invalid chapter page identity')
  const local=!atlas&&w.id===id&&exact.length===1
  assert(local||pages.length&&(!atlas||exact.length===1),'Require the exact indexed chapter or an authenticated original PAGE witness')
  if(arrival)assert(local&&!state.createdByHuman,'Area arrival requires the exact local indexed chapter')
  else chapterGuards(state,history.get('mapRepair'))
  const subjectId=chapterId(atlas,'subject',id,original)
  const same=s=>s.sourceId===sourceId&&s.subjectId===subjectId
  const existing=r.sources.filter(same)
  const claims=state.contributions.filter(c=>c.fields.sources.some(same))
  const key='rockingest:edition:'+sourceId+':'+sourceDocumentId
  const addCitation=!existing.length
  assert(!state.contributions.some(c=>c.withdrawn&&c.fields.sources.some(s=>
    s.sourceId===sourceId&&s.guide===guide)),'Withdrawn chapter source')
  if(addCitation){
    assert(!local&&!claims.length&&!state.contributions.some(c=>c.key===key),'Withdrawn chapter citation')
  }else{
    const [claim]=claims
    assert(existing.length===1&&existing[0].guide===guide&&existing[0].kind==='file'&&!existing[0].url&&
      claims.length===1&&!claim.withdrawn&&!claim.unverified&&!claim.markedReview&&
      (local&&claim.key==='guide_index:'+id||claim.key===key&&claim.claimIds[1]===original&&
        claim.claimIds[2]===sourceDocumentId),'Conflicting chapter citation')
  }
  return {id,revision,sourceId,sourceDocumentId,subjectId,guide,original,file,number,total,editionId,
    witnessId,witnessRevision:w.revision,pages,existingViews,addCitation,basis:atlas?'ATLAS_PAGE':local?'INDEX_SUBJECT':'INDEX_PAGE'}
}

// The private authority pins the verification key to the retained preview.
// The locked owner independently reproduces all database evidence.
function checkChapter(state,p,proof,history,arrival=false){
  const {binding,inspectionId,delivery,verifier,signature}=proof
  assert.deepEqual(proof,{binding,inspectionId,delivery,verifier,signature})
  assert(uuid(inspectionId)&&hex(delivery)&&hex(verifier)&&/^[a-f0-9]{128}$/.test(signature),'Invalid chapter receipt')
  const key=createPublicKey({format:'jwk',key:{kty:'OKP',crv:'Ed25519',x:Buffer.from(verifier,'hex').toString('base64url')}})
  assert(verify(null,Buffer.from(JSON.stringify(sorted(['rockingest.map-chapter.v1',delivery,inspectionId,binding]))),
    key,Buffer.from(signature,'hex')),'Invalid chapter signature')
  const {id,revision}=state.record
  assert.deepEqual(binding,inspectChapter(state,{id,revision,guide:p.guide,mapSourceId:p.sourceId},
    p.original,binding,history,arrival),'Refresh the exact signed chapter witness')
  return binding
}

// Audit copied corrections, including those created by earlier scope transfers.
// Report correction categories, retained IDs and exact service spread additions.
export const mapRepairSQL=`WITH events AS (
 SELECT r.id,c.*,lag(c.state) OVER w prior,lag(c.revision) OVER w previous,r.revision head,
        c.state=r.state current_state
 FROM climbing.records r CROSS JOIN LATERAL (
   SELECT revision,actor,operation,state,mutation_id,decision_id FROM climbing.changes
   WHERE record_id=r.id AND revision<=r.revision ORDER BY revision DESC LIMIT 512
 ) c WHERE r.id=$1 WINDOW w AS (ORDER BY c.revision)
), transitions AS (
 SELECT *,ARRAY(SELECT k FROM unnest(ARRAY['media','presentation','suppressedMediaIds','container']) k
  WHERE CASE k WHEN 'suppressedMediaIds' THEN state->k IS DISTINCT FROM prior->k
    WHEN 'container' THEN state#>'{corrections,container,guideMaps}' IS DISTINCT FROM prior#>'{corrections,container,guideMaps}'
    ELSE state->'corrections'->k IS DISTINCT FROM prior->'corrections'->k END) fields FROM events
)
SELECT t.head::integer,t.revision::integer,t.fields,
 CASE WHEN t.previous=t.revision-1 AND t.actor='service:rockingest' AND t.operation='EDIT'
   AND m.request#>>'{p,plan,subject}'='sourceMapSpread' AND m.request#>>'{grant,id}'=t.decision_id
   AND m.request#>>'{grant,kind}'='SERVICE' AND m.request#>>'{grant,manifest}'=m.request_sha256
   AND m.request#>>'{p,request}'=t.mutation_id::text AND m.request#>>'{p,plan,actions,0,recordId}'=t.id::text
   AND m.request#>>'{p,plan,actions,0,revision}'=t.previous::text
   AND m.request#>>'{p,original}'=m.request#>>'{grant,original}'
 THEN jsonb_build_object('original',m.request#>>'{p,original}','ids',ARRAY(
   SELECT a->>'id' FROM jsonb_array_elements(t.state#>'{record,media}') a
   WHERE a->>'kind'='SOURCE_MAP' AND a->>'id'=a->>'assetId'
    AND a#>>'{source,sourceId}'=m.request#>>'{p,sourceId}'
    AND EXISTS(SELECT FROM events head CROSS JOIN LATERAL jsonb_array_elements(head.state#>'{record,media}') shown
      WHERE head.current_state AND shown=a)
    AND NOT EXISTS(SELECT FROM jsonb_array_elements(t.prior#>'{record,media}') b WHERE b->>'id'=a->>'id')
    AND EXISTS(SELECT FROM jsonb_array_elements(m.request#>'{p,edits,0,value,views}') v
      WHERE v->>'assetId'=a->>'id' AND v->>'hash'=a->>'sha256' AND v->'source'=a->'source')))
 END introduced,
 coalesce(t.previous=t.revision-1 AND t.actor='service:rockexplorer:guide-photos'
   AND t.operation='MEDIA' AND t.fields=ARRAY['media']
   AND m.request->>'operation'='REVIEW_GUIDE_PLACEMENT_AND_MEDIA'
   AND m.request->>'manifest' ~ '^[0-9a-f]{64}$' AND t.decision_id='guide-photos:'||m.request_sha256
   AND m.request->'changes'->t.id->'media'=t.state#>'{record,media}'
   AND t.state#>'{corrections,media}'=t.state#>'{record,media}'
   AND (t.state#>'{record,media}') @> (t.prior#>'{record,media}'),false) reviewed,
 -- Older approved spreads used the geography subject. Attest the
 -- individual staged references, never the subject name on its own.
 CASE WHEN t.previous=t.revision-1 AND t.actor='service:rockingest' AND t.operation='EDIT'
   AND m.request#>>'{p,contract}'='rockingest.guide-revision.v1'
   AND m.request#>>'{p,operation}'='AMEND'
   AND m.request#>>'{p,plan,subject}' IN ('geography','sourceMapSpread')
   AND m.request#>>'{p,edits,0,field}'='sourceMapSpread'
   AND m.request#>'{p,edits,1}' IS NULL AND m.request#>'{p,plan,actions,1}' IS NULL
   AND m.request#>>'{p,plan,actions,0,recordId}'=t.id::text
   AND m.request#>>'{p,plan,actions,0,revision}'=t.previous::text
   AND m.request#>>'{p,plan,actions,0,finding}'=m.request#>>'{p,edits,0,finding}'
   AND m.request#>>'{grant,id}'=t.decision_id AND m.request#>>'{grant,kind}'='SERVICE'
   AND m.request#>>'{grant,manifest}'=m.request_sha256 AND m.request#>>'{p,request}'=t.mutation_id::text
   AND m.request#>>'{grant,original}'=m.request#>>'{p,original}'
   AND (t.fields <@ ARRAY['media','container'] OR
     (m.request#>>'{p,plan,subject}'='sourceMapSpread' AND
      t.fields <@ ARRAY['media','container','suppressedMediaIds']))
 THEN jsonb_build_object('original',m.request#>>'{p,original}','sourceId',m.request#>>'{p,sourceId}',
   'guide',m.request#>>'{p,guide}','ids',ARRAY(
     SELECT a->>'id' FROM jsonb_array_elements(t.state#>'{record,media}') a
     WHERE a->>'kind'='SOURCE_MAP' AND t.state#>'{corrections,media}' @> jsonb_build_array(a) AND (
       (a->>'id'=a->>'assetId'
         AND NOT EXISTS(SELECT FROM jsonb_array_elements(t.prior#>'{record,media}') b WHERE b->>'id'=a->>'id')
         AND EXISTS(SELECT FROM jsonb_array_elements(m.request#>'{p,edits,0,value,views}') v
           WHERE a->>'assetId'=v->>'assetId' AND a->>'sha256'=v->>'hash'
             AND a->'source'=v->'source' AND a->'byteSize'=v->'byteSize'))
       -- Signed shared leaves and reclassified originals keep existing pixels.
       OR (m.request#>>'{p,plan,subject}'='sourceMapSpread'
         AND a#>>'{source,mapId}'=m.request#>>'{p,edits,0,value,mapId}'
         AND EXISTS(SELECT FROM jsonb_array_elements(t.prior#>'{record,media}') b
           WHERE b#>>'{source,role}'='PAGE' AND b#>>'{source,mapId}'<>a#>>'{source,mapId}'
             AND (a-'source'-'id')=(b-'source'-'id') AND (
               ((a->'source')-ARRAY['mapId','order']=(b->'source')-ARRAY['mapId','order'] AND
                 (m.request#>'{p,edits,0,value,adjoin}' ? (b#>>'{source,mapId}') OR
                  EXISTS(SELECT FROM jsonb_array_elements(m.request#>'{p,edits,0,value,assembly,leaves}') leaf
                    WHERE leaf->'page'=jsonb_build_object('id',b->'id','assetId',b->'assetId',
                      'revision',b->'revision','hash',b->'sha256','source',b->'source')) OR
                  EXISTS(SELECT FROM jsonb_array_elements(m.request#>'{p,edits,0,value,sharePages}') ref
                    WHERE ref->>'id'=b->>'id' AND ref->'source'=b->'source' AND ref->>'hash'=b->>'sha256')))
               OR (m.request#>>'{p,edits,0,value,replacePage,id}'=b->>'id'
                 AND m.request#>'{p,edits,0,value,retainAsFigure}'=a->'source')))))
       AND NOT EXISTS(SELECT FROM events e WHERE e.revision>t.revision
         AND NOT EXISTS(SELECT FROM jsonb_array_elements(e.state#>'{record,media}') live WHERE live=a))
   )) END publication,
 coalesce(t.previous=t.revision-1 AND (
   (t.actor='service:rockexplorer:guide-map-scope' AND
     (t.operation,m.request->>'operation') IN (('SOURCE_WITHDRAWAL','REPAIR_GUIDE_MAP_SCOPE'),('EDIT','TRANSFER_GUIDE_MAP_SCOPE')))
   OR (t.actor='service:rockexplorer:guide-access-retirement' AND t.operation='SOURCE_WITHDRAWAL'
     AND t.fields=ARRAY['container'] AND t.state#>'{record,container,guideMaps}'=t.prior#>'{record,container,guideMaps}')
   OR (t.actor='service:rockexplorer:guide-maps' AND t.operation='MEDIA'
     AND m.request->>'operation'='GUIDE_MAPS' AND m.request->>'planDigest' ~ '^[0-9a-f]{64}$'
     AND t.decision_id='guide-maps:'||(m.request->>'planDigest')
     AND t.fields <@ ARRAY['media','container']
     AND (t.state#>'{record,media}') @> (t.prior#>'{record,media}'))
   OR (t.actor='service:rockingest' AND t.operation='EDIT' AND m.request#>>'{p,plan,subject}'='sourceMapSpread'
     AND m.request#>>'{grant,id}'=t.decision_id AND m.request#>>'{grant,kind}'='SERVICE'
     AND m.request#>>'{grant,manifest}'=m.request_sha256 AND m.request#>>'{p,request}'=t.mutation_id::text)
 ),false) automated,
 coalesce(t.previous=t.revision-1 AND t.actor='service:rockexplorer:guide-photos'
   AND t.operation='MEDIA' AND t.fields=ARRAY['media']
   AND m.request->>'operation'='PUBLISH_VERIFIED_GUIDE_PHOTOS' AND m.request->>'planDigest' ~ '^[0-9a-f]{64}$'
   AND t.decision_id='guide-photos:'||(m.request->>'planDigest')
   AND (t.state#>'{record,media}') @> (t.prior#>'{record,media}')
   AND t.state#>'{corrections,media}'=t.state#>'{record,media}',false) imported,
 ARRAY(SELECT a->>'id' FROM jsonb_array_elements(t.state#>'{record,media}') a
       WHERE a->>'kind'='SOURCE_MAP' AND EXISTS (
         SELECT FROM jsonb_array_elements(t.prior#>'{record,media}') b WHERE a=b)) retained,
 CASE WHEN t.previous=t.revision-1 AND t.actor='service:rockingest' AND t.operation='EDIT'
   AND t.fields <@ ARRAY['media','container','suppressedMediaIds'] AND 'media'=ANY(t.fields)
   AND coalesce(t.state->'suppressedMediaIds','[]')=coalesce(t.prior->'suppressedMediaIds','[]')
   AND m.request#>>'{grant,operation}'='AMEND'
   AND m.request#>>'{p,contract}'='rockingest.guide-revision.v1'
   AND m.request#>>'{p,operation}'='AMEND' AND m.request#>>'{p,plan,subject}' IN ('climbing','sourceMapSpread')
   AND m.request#>>'{grant,contract}'='platform.guide-revision.v1' AND m.request#>>'{grant,destination}'='rockdb'
   AND m.request#>>'{grant,id}'=t.decision_id AND m.request#>>'{grant,kind}'='SERVICE'
   AND m.request#>>'{grant,manifest}'=m.request_sha256 AND m.request#>>'{grant,actions}'='1'
   AND m.request#>>'{grant,request}'=t.mutation_id::text AND m.request#>>'{p,request}'=t.mutation_id::text
   AND m.request#>>'{grant,sector}'=m.request#>>'{p,plan,sectorId}'
   AND m.request#>>'{grant,scope}'=m.request#>>'{p,scope}'
   AND m.request#>>'{grant,original}'=m.request#>>'{p,original}'
   AND m.request#>>'{grant,importer}'=m.request#>>'{p,importer}'
   AND m.request#>>'{p,edits,0,field}'='sourceMapSpread' AND m.request#>'{p,edits,1}' IS NULL
   AND jsonb_typeof(m.request#>'{p,edits,0,value,views}')='array'
   AND m.request#>>'{p,plan,actions,0,recordId}'=t.id::text AND m.request#>'{p,plan,actions,1}' IS NULL
   AND m.request#>>'{p,plan,actions,0,revision}'=t.previous::text
   AND m.request#>>'{p,plan,actions,0,finding}'=m.request#>>'{p,edits,0,finding}'
   AND t.state#>'{record,media}' @> (t.prior#>'{record,media}')
 THEN jsonb_build_object('original',m.request#>>'{p,original}','sourceId',m.request#>>'{p,sourceId}',
   'guide',m.request#>>'{p,guide}','edit',m.request#>'{p,edits,0}',
   'added',ARRAY(SELECT a->>'id' FROM jsonb_array_elements(t.state#>'{record,media}') a
     WHERE a->>'kind'='SOURCE_MAP' AND NOT EXISTS (
       SELECT FROM jsonb_array_elements(t.prior#>'{record,media}') b WHERE a->>'id'=b->>'id')
     AND NOT EXISTS (SELECT FROM events e WHERE e.revision>t.revision
       AND NOT EXISTS (SELECT FROM jsonb_array_elements(e.state#>'{record,media}') v WHERE v=a))))
 END spread
FROM transitions t LEFT JOIN climbing.mutations m ON m.actor=t.actor AND m.mutation_id=t.mutation_id
WHERE (cardinality(t.fields)>0 OR t.revision=t.head)
 AND EXISTS(SELECT FROM events WHERE revision=head AND current_state)
 AND (SELECT count(*)=max(head)-min(revision)+1 FROM events) ORDER BY t.revision`

// Place citations may have been retired independently of a still-live
// provider map. Bind both halves of the proof without reviving that claim.
function verifyAssemblyInputs(state,p,documents,doc,inputs){
  const r=state.record
  assert(documents?.length&&documents.length<=256&&documents.some(d=>d.active===true&&
    d.document===doc&&d.digest===p.original)&&!documents.some(d=>(d.document===doc)!==(d.digest===p.original)),
    'Missing or conflicting active map document')
  assert(r.sources.filter(s=>s.sourceId===p.sourceId).every(s=>!s.url&&s.guide===p.guide)&&
    !state.contributions.some(c=>!c.withdrawn&&(c.unverified||c.markedReview)&&
      c.fields.sources?.some(s=>s.sourceId===p.sourceId)),'Conflicting or unresolved source')
  for(const m of inputs){
    assert(m.provider==='CATALOG'&&m.status==='READY'&&(!m.visibility||m.visibility==='PUBLIC')&&
      m.mimeType==='image/jpeg'&&hex(m.sha256)&&m.source.sourceId===p.sourceId&&m.source.sourceDocumentId===doc&&
      !m.imageView&&!m.preparation&&!m.publication&&!state.suppressedMediaIds?.includes(m.id)&&
      (!r.container||r.container.guideMaps.mapIds.includes(m.source.mapId)),'Unavailable or mixed map inputs')
    const holders=(state.providerMedia??[]).filter(s=>s.assetIds.includes(m.id))
    assert(holders.length===1&&holders[0].provider==='CATALOG'&&holders[0].placeId.startsWith(p.sourceId+':')&&
      holders[0].media.some(t=>isDeepStrictEqual(m,t)),'Missing exact map snapshot')
    const h=sha(JSON.stringify(['rockdb.source-map.v1',holders[0].placeId,m.source.mapId,m.source.role,m.sha256]))
    assert(m.id===m.assetId&&m.id===[h.slice(0,8),h.slice(8,12),'5'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20,32)].join('-'),
      'Unverified map role or bytes')
  }
}

function replacementPage(state,p,documents,events){
  const {record:r}=state,{replacePage:ref,mapId,adjoin=[],views}=p.edits[0].value
  assert(p.plan.actions[0].decision==='correct'&&uuid(mapId)&&ref&&uuid(ref.id)&&
    !state.beforeArchiveStage&&!state.corrections.sources&&!state.corrections.presentation&&
    !state.confirmations?.some(c=>['media','presentation','container','sources'].includes(c.field))&&
    (!r.container||r.container.guideMaps.status==='PRESENT'),'Protected map repair')
  const value=p.edits[0].value
  const web=value.webMap
  if(!web)assert(Object.keys(value).every(k=>['areaId','areaRevision','sectorRevision','replacePage','adjoin','views','mapId','retainAsFigure'].includes(k)),
    'Unexpected map replacement field')
  const prior=r.media.filter(m=>m.kind==='SOURCE_MAP'&&m.source.mapId===ref.source.mapId)
  const page=prior[0]
  assert(prior.length===1&&page.provider==='CATALOG'&&page.source.role==='PAGE'&&page.status==='READY'&&
    (!page.visibility||page.visibility==='PUBLIC')&&page.mimeType==='image/jpeg'&&hex(page.sha256)&&
    page.source.sourceId===p.sourceId&&!page.imageView&&!page.preparation&&!page.publication,
    'Expected one active catalog JPEG page')
  assert.deepEqual(ref,{id:page.id,assetId:page.assetId,revision:page.revision,hash:page.sha256,source:page.source},
    'Changed legacy page reference')
  const snapshots=state.providerMedia??[]
  const holders=snapshots.filter(s=>s.assetIds.includes(page.id))
  const delivered=web&&!holders.length&&state.contributions.some(c=>!c.withdrawn&&!c.unverified&&!c.markedReview&&
    c.key==='rocksuite:'+p.sourceId+':'+r.id&&c.fields.media.some(m=>isDeepStrictEqual(m,page))&&
    c.fields.sources.some(s=>s.kind==='web'&&s.sourceId===p.sourceId&&s.subjectId===web.subjectId))
  assert(delivered||holders.length===1&&holders[0].provider==='CATALOG'&&holders[0].media.some(m=>isDeepStrictEqual(m,page)),
    'Missing exact provider snapshot')
  assert(!snapshots.some(s=>s.media.some(m=>m.source?.mapId===mapId))&&
    !r.media.some(m=>m.source?.mapId===mapId)&&!adjoin.includes(ref.source.mapId),'Use a fresh replacement group')
  if(web){
    assert(web.order===page.source.order,'Retain the original web map order')
  }else if(value.retainAsFigure){
    verifyAssemblyInputs(state,p,documents,page.source.sourceDocumentId,
      [page,...r.media.filter(m=>m.kind==='SOURCE_MAP'&&adjoin.includes(m.source.mapId))])
  }else{
    documents=documents?.filter(d=>!d.legacy)
    assert(Array.isArray(documents)&&documents.length<=256&&documents.some(d=>d.active===true&&
      d.document===page.source.sourceDocumentId&&d.digest===p.original)&&
      !documents.some(d=>(d.document===page.source.sourceDocumentId)!==(d.digest===p.original))&&
      r.sources.some(s=>s.sourceId===p.sourceId&&s.kind==='file'&&!s.url&&s.guide===p.guide),
      'Missing or conflicting active map document')
    const claims=state.contributions.filter(c=>!c.withdrawn&&c.fields.sources?.some(s=>
      s.sourceId===p.sourceId&&s.kind==='file'&&!s.url&&s.guide===p.guide&&
      r.sources.some(current=>isDeepStrictEqual(s,current))))
    assert(claims.length&&claims.every(c=>!c.markedReview&&!c.unverified),'Missing or unresolved active page citation')
  }
  const selected=[page.id,...adjoin.map(id=>r.media.find(m=>m.kind==='SOURCE_MAP'&&m.source.mapId===id)?.id)]
  assert(events?.length&&events.at(-1).revision===r.revision&&events.every(e=>e.head===r.revision&&
    (!e.fields.length||e.automated===true&&selected.every(id=>e.retained.includes(id)))),
    'Protected or unresolved map correction history')
  assert(![r.presentation?.photoId,r.presentation?.documentId].some(id=>selected.includes(id)),
    'Preserve selected presentation media')
  const used=r.media.concat(snapshots.flatMap(s=>s.media))
  for(const view of views??[]){
    assert(!used.some(m=>m.id===view.assetId||m.assetId===view.assetId||m.sha256===view.hash)&&
      !state.suppressedMediaIds?.includes(view.assetId),'Use distinct staged images or explicitly adjoin an existing page')
    assert(view.source.order===page.source.order&&view.source.crop===null,'Retain map order and use full images')
  }
  return page
}

// A legacy WEB citation may point to a publisher root shared by several
// captures. The archive proof identifies the page, the explicit subject
// identifies the place claim. Never use a composite's PDF index as either.
function webMap(state,p,events,core){
  const r=state.record,[a]=p.plan.actions
  const {webMap:selection,areaId,areaRevision,sectorRevision,mapId,replacePage}=p.edits[0].value
  const {asset,caption,purpose,order,subjectId}=selection
  assert.deepEqual(selection,{asset,caption,purpose,order,subjectId})
  const repair=Object.hasOwn(p.edits[0].value,'replacePage')
  assert.deepEqual(p.edits[0].value,{areaId,areaRevision,sectorRevision,mapId,webMap:selection,...(repair?{replacePage}:{})})
  assert(uuid(mapId)&&uuid(subjectId)&&a.decision===(repair?'correct':'enrich')&&
    !state.beforeArchiveStage&&!state.corrections.sources&&!state.corrections.presentation&&
    !state.confirmations?.some(c=>['media','container','presentation','sources'].includes(c.field))&&
    state.corrections.container?.guideMaps?.status!=='ABSENT','Protected map or wrong action')
  const photo=webImage(p,asset,caption,[])
  const capture=new URL(asset.web.url)
  const claims=r.sources.filter(s=>s.kind==='web'&&s.sourceId===p.sourceId&&s.subjectId===subjectId&&
    (s.guide??s.title)===p.guide&&s.url)
  assert.equal(claims.length,1,'Use one current web source subject and its guide or title')
  const site=new URL(claims[0].url)
  assert(site.protocol==='https:'&&!site.username&&!site.password&&!site.search&&!site.hash&&
    (site.href===capture.href||site.pathname==='/'&&site.host.replace(/^www[.]/,'')===capture.host.replace(/^www[.]/,'')),
    'Expected the cited archive page or its publisher root')
  const contributions=state.contributions.filter(c=>!c.withdrawn&&c.fields.sources.some(s=>isDeepStrictEqual(s,claims[0])))
  assert(contributions.length&&contributions.every(c=>!c.unverified&&!c.markedReview),'Unresolved web source claim')
  assert(events?.length&&events.at(-1).revision===r.revision&&events.every(e=>e.head===r.revision&&
    (!e.fields.length||e.automated===true)),'Protected or unresolved web map history')
  const old=repair?replacementPage(state,p,null,events):null
  const used=r.media.concat((state.providerMedia??[]).flatMap(s=>s.media))
  assert(!used.some(m=>m.source?.mapId===mapId||m.id===asset.assetId||m.assetId===asset.assetId||
    m.sha256===asset.sha256||m.source?.web?.original===asset.web.original)&&
    !state.suppressedMediaIds?.includes(asset.assetId),'Use a fresh map group and an unassigned web original')
  const source={role:'WEB',mapId,sourceId:p.sourceId,subjectId,order,purpose,caption,receipt:asset.receipt,web:asset.web}
  const image={...photo,id:asset.assetId,kind:'SOURCE_MAP',source}
  const media=old?r.media.map(m=>m.id===old.id?image:m):[...r.media,image]
  const ids=r.container?.guideMaps.mapIds??[]
  assert(!ids.includes(mapId)&&(!old||!r.container||ids.includes(old.source.mapId)),'Map association changed')
  const mapIds=old?ids.map(id=>id===old.source.mapId?mapId:id):[...ids,mapId]
  const container=r.container&&{...r.container,guideMaps:{status:'PRESENT',mapIds}}
  const next=core.RecordStateSchema.parse(core.editRecord(state,{expectedRevision:r.revision,mutationId:p.request,
    patch:{media,...(container?{container}:{})},reset:[]},[image]))
  const stable=({revision,media,presentation,container,...rest})=>rest
  assert.deepEqual(stable(next.record),stable(r),'Unexpected web map collateral change')
  assert.deepEqual(next.record.container,container)
  assert.deepEqual(next.contributions,state.contributions)
  assert.deepEqual(next.providerMedia,state.providerMedia)
  const managed=old&&state.providerMedia?.some(s=>s.assetIds.includes(old.id))
  assert.deepEqual(new Set(next.suppressedMediaIds),new Set([...(state.suppressedMediaIds??[]),...(managed?[old.id]:[])]))
  const ordered=list=>[...list].sort((a,b)=>a.id.localeCompare(b.id))
  assert.deepEqual(ordered(next.record.media),ordered(media))
  const stableView=({mediaOrder=[],...rest}={})=>({...rest,mediaOrder:mediaOrder.filter(id=>id!==old?.id&&id!==image.id)})
  assert.deepEqual(stableView(next.record.presentation),stableView(r.presentation),'Preserve other presentation choices')
  return new Map([[r.id,next]])
}

function citeEdition(state,p,documents,events,namespace){
  const r=state.record,[item]=p.edits,{edition,mapId,views}=item.value
  assert(p.plan.actions[0].decision==='correct'&&uuid(mapId)&&
    Object.keys(item.value).every(k=>['areaId','areaRevision','sectorRevision','mapId','views','edition'].includes(k))&&
    ['HISTORICAL','OVERVIEW','ACCESS_DRAWING'].includes(edition?.purpose),'Use a separate reviewed PDF edition group')
  const binding=editionIdentity(p.guide,p.original,documents,namespace)
  assert.deepEqual(edition,{...binding,purpose:edition.purpose},'Refresh the exact edition binding')
  assert(!state.beforeArchiveStage&&!state.corrections.sources&&!state.corrections.presentation&&
    !state.suppressedMediaIds?.length&&(!r.container||r.container.guideMaps.status==='PRESENT')&&
    !state.confirmations?.some(c=>['sources','media','presentation','container'].includes(c.field))&&
    !r.sourceResolution?.unresolved?.length&&!state.contributions.some(c=>c.unverified||c.markedReview)&&
    events?.at(-1)?.revision===r.revision&&events.every(e=>e.head===r.revision&&
      (!e.fields.length||e.automated===true||e.imported===true))&&
    (!state.corrections.media||events.some(e=>e.fields.includes('media'))),'Protected or unresolved edition history')
  const same=s=>s.sourceId===p.sourceId&&s.guide===p.guide
  const key='rockingest:edition:'+p.sourceId+':'+binding.sourceDocumentId
  assert(!r.sources.some(same)&&!state.contributions.some(c=>c.key===key||c.fields.sources.some(same)),
    'Existing or withdrawn edition citation')
  const inventory=r.media.concat((state.providerMedia??[]).flatMap(s=>s.media))
  assert(!inventory.some(m=>m.kind==='SOURCE_MAP'&&(m.source.mapId===mapId||
    m.source.sourceDocumentId===binding.sourceDocumentId||views.some(v=>v.hash===m.sha256)))&&
    views.every(v=>v.source.sourceDocumentId===binding.sourceDocumentId&&['PAGE','FIGURE'].includes(v.source.role))&&
    views.some(v=>v.source.role==='PAGE')&&new Set(views.map(v=>v.hash)).size===views.length,
    'Use a fresh group and distinct full originals for the inspected edition')
  return editionClaim(r,p,item,binding,key,r.id)
}

function editionClaim(r,p,item,binding,key,subjectId){
  // Only the explicit citation participates in the source union. Do not
  // assert a second opinion on any resolved place field.
  const source={kind:'file',sourceId:p.sourceId,subjectId,title:p.guide,guide:p.guide,url:null}
  assert(!r.sources.some(s=>s.sourceId===p.sourceId&&s.subjectId===subjectId),'Source subject already occupied')
  const fields={kind:r.kind,name:r.name,parentId:r.parentId,visibility:'PUBLIC',stage:r.stage,generated:false,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sectorId:null,sectorIds:[],parkingId:null,segmentIds:[],line:null,media:[],characteristics:[],establishment:[],
    description:'',grade:null,sources:[source]}
  return {key,fields,revision:1,withdrawn:false,assertedFields:[],
    claimIds:[item.assessment,p.original,binding.sourceDocumentId,binding.basis]}
}

// Keep each inset's original PAGE association intact. Only the exact leaf
// gets a second reference, scoped to this assembly, never a second upload.
function sharedMapLeaves(state,p,documents,events,base){
  const {record:r}=state,value=p.edits[0].value
  const {sharePages,adjoin=[],views,mapId}=value
  assert(Object.keys(value).every(k=>['areaId','areaRevision','sectorRevision','sharePages','views','mapId','adjoin'].includes(k))&&
    p.plan.actions[0].decision==='correct'&&uuid(mapId)&&Array.isArray(sharePages)&&sharePages.length&&
    !state.beforeArchiveStage&&!state.corrections.sources&&!state.corrections.presentation&&
    !state.confirmations?.some(c=>['sources','media','presentation','container'].includes(c.field))&&
    (!r.container||r.container.guideMaps.status==='PRESENT'),'Protected map assembly')
  const inventory=r.media.concat((state.providerMedia??[]).flatMap(s=>s.media))
  assert(!inventory.some(m=>m.source?.mapId===mapId),'Use a fresh assembly ID')
  const doc=base.sourceDocumentId
  const selected=new Set()
  const leaves=sharePages.map(ref=>{
    const group=ref.source.mapId
    const pair=r.media.filter(m=>m.kind==='SOURCE_MAP'&&m.source.mapId===group)
    const page=pair.find(m=>m.source.role==='PAGE')
    assert(uuid(group)&&!adjoin.includes(group)&&pair.length===2&&page&&
      pair.some(m=>m.source.role==='FIGURE'&&m.source.crop)&&!selected.has(page.id)&&
      !inventory.some(m=>m.id.startsWith('guide-leaf:'+group+':')),'Select each inset group once')
    assert.deepEqual(ref,{id:page.id,assetId:page.assetId,revision:page.revision,hash:page.sha256,source:page.source},
      'Changed shared page reference')
    for(const m of pair)selected.add(m.id)
    return {...page,id:'guide-leaf:'+group+':'+mapId,source:{...page.source,mapId,order:base.order}}
  })
  for(const m of r.media)if(m.kind==='SOURCE_MAP'&&adjoin.includes(m.source.mapId))selected.add(m.id)
  verifyAssemblyInputs(state,p,documents,doc,r.media.filter(m=>selected.has(m.id)))
  assert(events?.length&&events.at(-1).revision===r.revision&&events.every(e=>e.head===r.revision&&
    (!e.fields.length||e.automated===true&&[...selected].every(id=>e.retained.includes(id))))&&
    ![r.presentation?.photoId,r.presentation?.documentId].some(id=>selected.has(id)),'Protected map history')
  assert(views.every(v=>!state.suppressedMediaIds?.includes(v.assetId)&&
    !inventory.some(m=>m.id===v.assetId||m.assetId===v.assetId||m.sha256===v.hash)),'Stage distinct new views')
  return leaves
}

// An earlier signed spread can use different full-sheet JPEG renders.
// Neither a page number nor a matching filename authorizes retiring a card.
function signedSpread(events,p,members){
  const origins=events.filter(e=>e.spread?.added.some(id=>members.some(m=>m.id===id)))
  assert.equal(origins.length,1,'Missing unique signed joined map addition')
  const [origin]=origins,{original,sourceId,guide,edit,added}=origin.spread
  const views=edit.value.views
  assert(original===p.original&&sourceId===p.sourceId&&guide===p.guide&&hex(edit.assessment)&&
    edit.finding===sha(JSON.stringify(sorted([edit.assessment,edit.value])))&&
    Array.isArray(views)&&views.length===members.length&&added.length===members.length&&
    members.every(m=>added.includes(m.id)&&m.id===m.assetId&&m.revision===1&&m.status==='READY'&&
      (!m.visibility||m.visibility==='PUBLIC')&&!m.publication&&!m.preparation&&!m.imageView&&
      views.some(v=>v.assetId===m.id&&v.hash===m.sha256&&v.byteSize===m.byteSize&&
        hex(v.crop)&&hex(v.receipt)&&isDeepStrictEqual(v.source,m.source))),
    'Joined map does not match the signed original views and evidence')
  return origin
}

function assembleMap(state,p,documents,events,prior){
  const r=state.record,value=p.edits[0].value
  const {mapId,views,assembly}=value
  const {leaves,reuseFigure}=assembly
  const reuse=Object.hasOwn(assembly,'reuseFigure')
  assert.deepEqual(assembly,{leaves,...(reuse?{reuseFigure}:{})})
  assert(p.plan.actions[0].decision==='correct'&&uuid(mapId)&&Array.isArray(leaves)&&leaves.length>=2&&
    !state.beforeArchiveStage&&!state.corrections.sources&&!state.corrections.presentation&&
    !state.confirmations?.some(c=>['sources','media','presentation','container'].includes(c.field))&&
    (!r.container||r.container.guideMaps.status==='PRESENT'),'Protected or incomplete map assembly')
  const inventory=r.media.concat((state.providerMedia??[]).flatMap(s=>s.media))
  const pin=(m,ref,role)=>{
    assert(m&&m.source.role===role&&!m.problemIds.length&&!m.versionId&&
      !state.suppressedMediaIds?.includes(m.id),'Missing or protected '+role)
    assert.deepEqual(ref,{id:m.id,assetId:m.assetId,revision:m.revision,hash:m.sha256,source:m.source},
      'Refresh the exact '+role+' reference')
  }
  assert(events?.length&&events.at(-1).revision===r.revision,'Missing current map history')
  let origin
  if(reuse){
    assert(views.length===0&&prior.length===leaves.length+1&&
      !state.providerMedia?.some(s=>s.media.some(m=>m.source?.mapId===mapId)),
      'Reuse one complete signed group without staging')
    pin(prior.find(m=>m.source.role==='FIGURE'),reuseFigure,'FIGURE')
    origin=signedSpread(events,p,prior)
  }else{
    assert(views.length===1&&views[0].source.role==='FIGURE'&&
      !r.container?.guideMaps.mapIds.includes(mapId)&&!state.suppressedMediaIds?.includes(views[0].assetId)&&
      !inventory.some(m=>m.source?.mapId===mapId||m.id===views[0].assetId||
        m.assetId===views[0].assetId||m.sha256===views[0].hash),'Stage one new figure in a fresh map group')
  }
  assert(leaves.every(l=>l?.page?.source&&l.retireFigure?.source&&(!reuse||l.retireDisplay?.source)),
    'Name the retained PAGE, cropped FIGURE and any redundant PAGE display for each leaf')
  const figure=reuse?reuseFigure.source:views[0].source
  assert(figure.crop===null&&figure.sourceId===p.sourceId&&uuid(figure.sourceDocumentId),'Expected a joined PDF figure')
  assert.deepEqual(figure.joinedPages,leaves.map(l=>l.page.source.page),'Bind every joined page in PDF order')
  const retired=new Set(),groups=new Set(),inputs=[],moved=new Map()
  for(const leaf of leaves){
    const {page,retireFigure,retireDisplay,evidence}=leaf
    assert.deepEqual(leaf,{page,retireFigure,...(reuse?{retireDisplay,evidence}:{})})
    const group=retireFigure.source.mapId
    const pair=r.media.filter(m=>m.kind==='SOURCE_MAP'&&m.source.mapId===group)
    const sheet=pair.find(m=>m.source.role==='PAGE'),crop=pair.find(m=>m.source.role==='FIGURE')
    assert(uuid(group)&&group!==mapId&&!groups.has(group)&&pair.length===2&&crop?.source.crop&&
      !crop.source.joinedPages&&!inventory.some(m=>m.id.startsWith('guide-leaf:'+group+':')),
      'Select each independent PAGE and cropped FIGURE together once')
    pin(crop,retireFigure,'FIGURE')
    pin(sheet,reuse?retireDisplay:page,'PAGE')
    if(reuse){
      pin(prior.find(m=>m.id===page.id),page,'PAGE')
      assert(hex(evidence)&&page.source.page===sheet.source.page&&
        page.source.printedPage===sheet.source.printedPage,
        'Bind the retained and redundant full-sheet renders with exact comparison evidence')
    }else{
      const id='guide-page:'+sha(JSON.stringify([sheet.id,mapId]))
      assert(!inventory.some(m=>m.id===id)&&!state.suppressedMediaIds?.includes(id),'Unavailable page reference')
      moved.set(sheet.id,{...sheet,id,source:{...sheet.source,mapId,order:figure.order}})
    }
    inputs.push(sheet,crop)
    retired.add(sheet.id)
    retired.add(crop.id)
    groups.add(group)
  }
  verifyAssemblyInputs(state,p,documents,figure.sourceDocumentId,inputs)
  assert(events.every(e=>e.head===r.revision&&(!e.fields.length||
    (e.automated===true||e===origin)&&inputs.every(m=>e.retained.includes(m.id))))&&
    ![r.presentation?.photoId,r.presentation?.documentId].some(id=>retired.has(id)),
    'Protected selection or unresolved mixed map history')
  return {groups,retired,moved}
}

// Presentation is an exact, replaceable decision over the retained group.
// No bytes, claims, provider snapshots or selection fields are rewritten.
function presentMap(state,p,core,histories){
  const [a]=p.plan.actions,[item]=p.edits,r=state.record
  const {areaId,areaRevision,sectorRevision,mapId,mapPresentation}=item.value
  const {references,display}=mapPresentation
  const entries=new Map((state.mapPresentations??[]).map(n=>[n.mapId,n]))
  const prior=entries.get(mapId)
  assert.deepEqual(item,{field:'sourceMapSpread',assessment:item.assessment,finding:a.finding,
    value:{areaId,areaRevision,sectorRevision,mapId,views:[],mapPresentation:{
      references,display,previous:prior?.finding??null}}},
    'Use the previous finding and no staging, replacement or other map edits')
  const events=histories.get('mapRepair'),documents=histories.get(p.sourceId)
  assert(a.decision==='correct'&&!state.beforeArchiveStage&&!state.corrections.sources&&!state.corrections.presentation&&
    !state.confirmations?.some(c=>['sources','media','presentation','container'].includes(c.field))&&
    !r.sourceResolution?.unresolved?.length&&!state.contributions.some(c=>!c.withdrawn&&(c.markedReview||c.unverified))&&
    events?.at(-1)?.revision===r.revision&&events.every(e=>e.head===r.revision&&
      (!e.fields.length||e.automated===true||e.imported===true||e.reviewed===true))&&
    (!state.corrections.media||events.some(e=>e.fields.includes('media')))&&
    (!state.corrections.container?.guideMaps||events.some(e=>e.fields.includes('container'))),
    'Protected or unresolved map history')
  const group=r.media.filter(m=>m.kind==='SOURCE_MAP'&&m.source.mapId===mapId)
  assert(group.length&&group.every(m=>m.status==='READY'&&m.provider==='CATALOG'&&m.mimeType==='image/jpeg'&&
    (!m.visibility||m.visibility==='PUBLIC')&&m.source.sourceId===p.sourceId&&m.source.role!=='WEB'&&
    !m.imageView&&!m.preparation&&!m.publication&&!state.suppressedMediaIds?.includes(m.id))&&
    (!r.container||r.container.guideMaps.status==='PRESENT'&&r.container.guideMaps.mapIds.includes(mapId)),
    'Expected a public PDF map group')
  assert.deepEqual(references,group.map(m=>({id:m.id,assetId:m.assetId,revision:m.revision,hash:m.sha256,source:m.source})),
    'Refresh every map reference in owner order')
  const doc=group[0].source.sourceDocumentId
  assert(Array.isArray(documents)&&documents.length<=256,'Missing or excessive document history')
  const matches=documents.filter(d=>d.document===doc||d.digest===p.original)
  assert(matches.every(d=>d.document===doc&&d.digest===p.original)&&(!matches.length||matches.some(d=>d.active===true)),
    'Conflicting or retired map document')
  for(const m of group){
    const origin=events.findLast(e=>e.introduced?.ids.includes(m.id))
    if(origin){
      assert(origin.automated&&origin.introduced.original===p.original&&
        events.every(e=>e.revision<=origin.revision||!e.fields.includes('media')||e.retained.includes(m.id)),
        'Changed original or signed map history')
    }else verifyAssemblyInputs(state,p,documents,doc,[m])
  }
  assert(!prior||prior.original===p.original&&isDeepStrictEqual(prior.references,references),'Previous map binding changed')
  if(display===null){
    assert(prior,'No presentation to withdraw')
    entries.delete(mapId)
  }else{
    const {preferredFigure,folios,rendition}=display
    // A label can carry its own verified folios. Never silently give
    // another decision precedence over that source of printed numbers.
    assert(!state.mapMetadata?.some(n=>n.mapId===mapId)&&
      !state.mapLabels?.some(n=>n.mapId===mapId&&n.caption.folios.length&&folios.length),
      'Existing map metadata or printed pages require reconciliation')
    const figure=group.find(m=>m.source.role==='FIGURE')
    assert((preferredFigure===null||figure&&preferredFigure===figure.id)&&
      (preferredFigure||folios.length)&&!isDeepStrictEqual(prior?.display,display),'Select a changed figure or folio')
    assert(!preferredFigure||![...entries.values()].some(n=>n.mapId!==mapId&&n.display.preferredFigure),
      'Withdraw the prior preferred figure first')
    const pageFor=id=>group.find(m=>m.id===id&&m.source.role==='PAGE')
    assert(new Set(folios.map(f=>f.pageId)).size===folios.length&&folios.every(({pageId,printedPage})=>{
      const page=pageFor(pageId)
      return page&&!page.source.printedPage&&!group.some(m=>m.source.page===page.source.page&&
        m.source.printedPage&&m.source.printedPage!==printedPage)
    }),'Supply distinct PAGEs with missing folios and no conflicting citation')
    if(rendition!==null){
      const page=pageFor(rendition.pageId)
      assert(preferredFigure&&page&&figure.source.crop&&!figure.source.joinedPages&&
        r.media.filter(m=>m.kind==='SOURCE_MAP'&&m.sha256===page.sha256).length===1&&
        !r.media.some(m=>m.id===rendition.assetId||m.assetId===rendition.assetId||m.sha256===rendition.hash),
        'Use the exact catalogue derivative of a unique page and selected single-sheet figure')
    }
    entries.set(mapId,{recordId:r.id,revision:r.revision+1,mapId,original:p.original,
      assessment:item.assessment,finding:a.finding,references,display})
  }
  const next={...state,record:{...r,revision:r.revision+1}}
  if(entries.size)next.mapPresentations=[...entries.values()]
  else delete next.mapPresentations
  assert.deepEqual(core.RecordStateSchema.parse(next),next)
  return new Map([[r.id,next]])
}

// A presentation decision never rewrites a source, a media reference,
// an association or an earlier decision in the revision log.
function artworkPurpose(state,p,core,documents,events,attached){
  const r=state.record,[edit]=p.edits,[action]=p.plan.actions
  const {areaId,areaRevision,sectorRevision,mapId,artwork}=edit.value
  const members=(attached?.record??r).media.filter(m=>m.kind==='SOURCE_MAP'&&m.source.mapId===mapId)
  const prior=state.artworkPurposes??[],old=prior.find(a=>a.mapId===mapId)
  const references=members.map(({id,assetId,revision,sha256:hash,source})=>({id,assetId,revision,hash,source}))
  assert(action.decision==='correct'&&members.length&&
    !state.beforeArchiveStage&&!state.corrections.sources&&!state.corrections.presentation&&
    !state.confirmations?.some(c=>['sources','media','presentation','container'].includes(c.field))&&
    (attached||!r.container||r.container.guideMaps.status==='PRESENT'&&r.container.guideMaps.mapIds.includes(mapId)),'Protected or missing artwork group')
  const purpose=attached?edit.value.initialPurpose:artwork?.purpose
  assert(['ROUTE_DIAGRAM','OVERVIEW','ACCESS_DRAWING','HISTORICAL','UNCLASSIFIED'].includes(purpose),
    'Unknown PDF artwork purpose')
  if(!attached)assert.deepEqual(edit,{field:'sourceMapSpread',assessment:edit.assessment,finding:action.finding,
    value:{areaId,areaRevision,sectorRevision,mapId,views:[],artwork:{purpose,previous:old?.finding??null,references}}},
    'Refresh the complete group, previous finding and owner order. Stage no images')
  assert((old?.purpose??'UNCLASSIFIED')!==purpose||old&&!isDeepStrictEqual(old.references,references),
    'No artwork change')
  const doc=members[0].source.sourceDocumentId
  assert(uuid(doc)&&members.every(m=>m.source.sourceId===p.sourceId&&m.source.sourceDocumentId===doc&&
    m.status==='READY'&&m.provider==='CATALOG'&&(!m.visibility||m.visibility==='PUBLIC')&&
    m.mimeType==='image/jpeg'&&hex(m.sha256)&&!m.publication&&!m.preparation&&!m.imageView&&
    !state.suppressedMediaIds?.includes(m.id)),'Expected public PDF originals from one document')
  assert(Array.isArray(documents)&&documents.length<=256&&
    !documents.some(d=>(d.document===doc)!==(d.digest===p.original))&&
    (!documents.some(d=>d.document===doc)||documents.some(d=>d.document===doc&&d.active===true))&&
    !r.sourceResolution?.unresolved?.length&&
    !state.contributions.some(c=>!c.withdrawn&&(c.unverified||c.markedReview)&&
      c.fields.sources?.some(s=>s.sourceId===p.sourceId)),'Conflicting or unresolved PDF history')
  // An older signed climb amendment may have supplied the retained
  // spread. Revalidate all its original views, including the seam evidence.
  const origin=!attached&&events?.some(e=>!e.automated&&e.spread?.added.some(id=>members.some(m=>m.id===id)))
    ?signedSpread(events,p,members):null
  assert(events?.length&&events.at(-1).revision===r.revision&&events.every(e=>e.head===r.revision&&
    (!e.fields.length||e===origin||e.automated===true||e.imported===true||e.reviewed===true||e.publication?.ids?.length)),
    'Protected or unresolved artwork history')
  const provider=[]
  for(const m of members){
    const signed=events.some(({publication:v})=>v?.original===p.original&&v.sourceId===p.sourceId&&
      v.guide===p.guide&&v.ids.includes(m.id))
    if(!attached&&!signed&&!origin)provider.push(m)
  }
  if(provider.length)verifyAssemblyInputs(state,p,documents,doc,provider)
  const decision={recordId:r.id,mapId,revision:r.revision+1,sourceId:p.sourceId,original:p.original,
    purpose,references,assessment:edit.assessment,finding:edit.finding}
  const next={...(attached??state),record:attached?.record??{...r,revision:decision.revision},
    artworkPurposes:[...prior.filter(a=>a!==old),decision]}
  assert.deepEqual(core.RecordStateSchema.parse(next),next)
  return new Map([[r.id,next]])
}

function originalMaps(graph,p,core,histories){
  const documents=histories.get(p.sourceId),events=histories.get('mapRepair'),namespace=histories.get('mapEdition')
  assert(p.operation==='AMEND'&&p.edits.length===1)
  const [a]=p.plan.actions,[item]=p.edits
  assert(item.field==='sourceMapSpread'&&hex(item.assessment)&&a.finding===item.finding&&
    item.finding===sha(JSON.stringify(sorted([item.assessment,item.value]))))
  const {areaId,areaRevision,sectorRevision,mapId,views,adjoin=[]}=item.value
  const sector=available(graph.get(p.plan.sectorId)),area=available(graph.get(areaId))
  assert(sector.kind==='SECTOR'&&sector.parentId===areaId&&area.kind==='AREA'&&
    sector.revision===sectorRevision&&area.revision===areaRevision,'Changed map ancestry')
  const state=core.RecordStateSchema.parse(graph.get(a.recordId)),r=available(state)
  assert(!state.createdByHuman&&r.revision===a.revision&&r.id===a.recordId&&
    ({SECTOR:sector.id,AREA:areaId,REGION:area.parentId})[r.kind]===r.id,'Wrong map owner')
  const assembling=Object.hasOwn(item.value,'assembly')
  if(assembling){
    assert(item.value.assembly&&Array.isArray(views),'Supply assembly and views')
    assert.deepEqual(item.value,{areaId,areaRevision,sectorRevision,mapId,views,assembly:item.value.assembly},
      'Use a separate mixed map assembly')
  }
  if(Object.hasOwn(item.value,'mapPresentation'))return presentMap(state,p,core,histories)
  if(Object.hasOwn(item.value,'artwork'))return artworkPurpose(state,p,core,documents,events)
  const initial=Object.hasOwn(item.value,'initialPurpose')
  if(initial){
    // A cited PDF may need qualification from its first public revision.
    // No repair, citation change, reuse or reassignment can ride along.
    assert.deepEqual(item.value,{areaId,areaRevision,sectorRevision,mapId,views,initialPurpose:item.value.initialPurpose},
      'Use a separate new cited group for an initial artwork purpose')
    const inventory=r.media.concat((state.providerMedia??[]).flatMap(s=>s.media))
    assert(uuid(mapId)&&Array.isArray(views)&&views.some(v=>v.source.role==='PAGE')&&
      views.every(v=>['PAGE','FIGURE'].includes(v.source.role))&&
      !state.artworkPurposes?.some(d=>d.mapId===mapId)&&
      !inventory.some(m=>m.source?.mapId===mapId||views.some(v=>m.assetId===v.assetId||m.sha256===v.hash))&&
      (!r.container||r.container.guideMaps.status==='PRESENT'&&!r.container.guideMaps.mapIds.includes(mapId)),'Use a fresh PDF group and distinct staged originals')
  }
  const chapter=Object.hasOwn(item.value,'chapter')?checkChapter(state,p,item.value.chapter,histories):null
  if(chapter){
    assert.deepEqual(item.value,{areaId,areaRevision,sectorRevision,mapId,views,chapter:item.value.chapter},
      'Use a separate new group for an exact chapter')
    const inventory=r.media.concat((state.providerMedia??[]).flatMap(s=>s.media))
    assert(chapter.existingViews.every(m=>m.sourceId===p.sourceId),
      'Keep the original map namespace already present on the target')
    assert(a.decision==='correct'&&uuid(mapId)&&views.some(v=>v.source.role==='PAGE')&&
      views.every(v=>v.source.sourceDocumentId===chapter.sourceDocumentId&&['PAGE','FIGURE'].includes(v.source.role))&&
      new Set(views.map(v=>v.hash)).size===views.length&&
      !inventory.some(m=>m.kind==='SOURCE_MAP'&&(m.source.mapId===mapId||
        views.some(v=>m.sha256===v.hash||m.source.sourceDocumentId===chapter.sourceDocumentId&&
          m.source.role==='PAGE'&&v.source.role==='PAGE'&&m.source.page===v.source.page))),
      'Require a fresh group and distinct full pages from the inspected document')
  }
  let claim=null
  if(chapter?.addCitation){
    const key='rockingest:edition:'+p.sourceId+':'+chapter.sourceDocumentId
    claim=editionClaim(r,p,item,chapter,key,chapter.subjectId)
  }else if(Object.hasOwn(item.value,'edition')){
    claim=citeEdition(state,p,documents,events,namespace)
  }
  const witnessed=Object.hasOwn(item.value,'documentPage')
  if(witnessed)assert(Object.keys(item.value).every(k=>
    ['areaId','areaRevision','sectorRevision','mapId','views','documentPage'].includes(k))&&uuid(mapId),
    'A document witness is only for a separate new PDF map')
  const retain=Object.hasOwn(item.value,'retainAsFigure'),share=Object.hasOwn(item.value,'sharePages')
  if(retain)assert(item.value.replacePage&&item.value.retainAsFigure,'Select the exact legacy page to reclassify')
  if(share)assert(!item.value.webMap&&!item.value.replacePage&&!claim&&!witnessed,'Use a separate shared assembly')
  if(Object.hasOwn(item.value,'webMap'))return webMap(state,p,events,core)
  assert(typeof mapId==='string'&&mapId.trim()&&Array.isArray(views)&&(views.length>0||retain||assembling)&&Array.isArray(adjoin))
  const group=id=>r.media.filter(m=>m.kind==='SOURCE_MAP'&&m.source.mapId===id)
  const replaced=Object.hasOwn(item.value,'replacePage')?replacementPage(state,p,documents,events):null
  const prior=group(mapId)
  const assembly=assembling?assembleMap(state,p,documents,events,prior):null
  const base=replaced?.source??prior[0]?.source??views[0].source
  assert(base.sourceId===p.sourceId&&uuid(base.sourceDocumentId),'Wrong PDF source or document')
  const leaves=share?sharedMapLeaves(state,p,documents,events,base):[]
  if(witnessed){
    assert(!prior.length&&!state.providerMedia?.some(s=>s.media.some(m=>m.source?.mapId===mapId)),
      'Use a fresh map group for the witnessed document')
    const binding=pageDocument(state,p.sourceId,p.original,documents)
    assert(binding.sourceDocumentId===base.sourceDocumentId&&binding.documentPages.some(page=>
      isDeepStrictEqual(page,item.value.documentPage)),'Refresh the exact documentPage on the target')
    const inventory=r.media.concat(state.providerMedia.flatMap(s=>s.media))
    assert(views.every(v=>!inventory.some(m=>m.kind==='SOURCE_MAP'&&m.source.sourceId===p.sourceId&&
      m.source.sourceDocumentId===base.sourceDocumentId&&(m.sha256===v.hash||
      m.source.role==='PAGE'&&v.source.role==='PAGE'&&m.source.page===v.source.page))),
      'Keep existing pages in their original groups')
  }else if(!chapter&&!claim&&!share&&!assembly&&!retain)assert(
    (prior.length||[sector,area,r].some(t=>t.sources.some(s=>s.guide===p.guide&&s.sourceId===p.sourceId))),'Uncited map')
  if(!prior.length&&!replaced&&!witnessed&&!chapter&&!claim&&!share&&!assembly){
    const witness=[r,area,sector].find(t=>t.sources.some(s=>s.guide===p.guide&&s.sourceId===p.sourceId))
    const binding=mapDocument(graph.get(witness.id),witness.revision,p.sourceId,p.guide,p.original,documents)
    assert.equal(base.sourceDocumentId,binding.sourceDocumentId,'Inspect the current map document before attaching')
    assert(state.corrections.container?.guideMaps?.status!=='ABSENT','Protected map absence')
  }
  assert(new Set([mapId,...adjoin]).size===1+adjoin.length)
  const moved=new Map()
  for(const id of adjoin){
    const pages=group(id)
    assert(pages.length===1&&pages[0].source.role==='PAGE'&&pages[0].status==='READY'&&
      (!pages[0].visibility||pages[0].visibility==='PUBLIC'),'Expected a separate original page')
    const [page]=pages
    // The provider owns its original card id. Use a distinct reference to
    // the same asset in the assembled group, leaving the snapshot intact.
    const managed=state.providerMedia?.some(snapshot=>snapshot.assetIds.includes(page.id))
    const ref=managed?'guide-page:'+sha(JSON.stringify([page.id,mapId])):page.id
    moved.set(page.id,{...page,id:ref,source:{...page.source,mapId,order:base.order}})
  }
  const media=r.media.filter(m=>m.id!==replaced?.id&&!assembly?.retired.has(m.id)).map(m=>moved.get(m.id)??m)
  if(assembly)media.push(...assembly.moved.values())
  media.push(...leaves)
  if(retain){
    const source=item.value.retainAsFigure
    const {role,page,printedPage,joinedPages,joins}=source
    assert.deepEqual(source,{sourceId:p.sourceId,sourceDocumentId:base.sourceDocumentId,mapId,order:base.order,
      role:'FIGURE',page,crop:null,joinedPages,joins,...(printedPage===undefined?{}:{printedPage})})
    assert(role==='FIGURE'&&Array.isArray(joinedPages)&&joinedPages[0]===page&&
      Array.isArray(joins)&&views.every(v=>v.source.role==='PAGE'),'Supply full leaves and exact joins')
    const id='guide-figure:'+sha(JSON.stringify([replaced.id,mapId]))
    assert(!state.suppressedMediaIds?.includes(id)&&!media.some(m=>m.id===id||m.assetId===replaced.assetId)&&
      !replaced.problemIds.length&&!replaced.versionId,'Ambiguous figure reference')
    media.push({...replaced,id,source})
  }
  for(const {hash,source,crop,receipt,assetId,byteSize} of views){
    assert(hex(hash)&&hex(crop)&&hex(receipt)&&uuid(assetId)&&Number.isSafeInteger(byteSize)&&byteSize>0)
    assert(source.mapId===mapId&&source.sourceId===p.sourceId&&source.sourceDocumentId===base.sourceDocumentId)
    assert(!media.some(m=>m.id===assetId||m.assetId===assetId))
    media.push({id:assetId,assetId,kind:'SOURCE_MAP',provider:'CATALOG',status:'READY',
      revision:1,problemIds:[],sha256:hash,byteSize,mimeType:'image/jpeg',source,
      attribution:p.guide+(chapter?' · '+chapter.file:claim?' · '+item.value.edition.purpose:'')+' · PDF p. '+(source.joinedPages?.join('–')??source.page)})
  }
  const members=media.filter(m=>m.kind==='SOURCE_MAP'&&m.source.mapId===mapId)
  const pages=members.filter(m=>m.source.role==='PAGE').map(m=>m.source.page).sort((a,b)=>a-b)
  const figure=members.find(m=>m.source.role==='FIGURE')?.source
  if(replaced||share||assembly){
    assert(pages.length>=2&&members.length===pages.length+1&&
      new Set(members.map(m=>m.sha256)).size===members.length&&new Set(views.map(v=>v.crop)).size===views.length,
      'Bind distinct originals and one joined figure')
    assert(members.every(m=>m.source.sourceId===base.sourceId&&m.source.sourceDocumentId===base.sourceDocumentId&&
      m.provider==='CATALOG'&&m.mimeType==='image/jpeg'&&hex(m.sha256)),'Expected catalog pages from one document')
  }
  if(pages.length>1){
    assert.deepEqual(figure?.joinedPages,pages)
    assert(figure.joins?.length===pages.length-1&&figure.joins.every(j=>j.reason.trim()&&j.evidence.trim()),'Supply seam evidence')
  }
  const patch={media}
  if(r.container&&assembly){
    const ids=r.container.guideMaps.mapIds.filter(id=>!assembly.groups.has(id))
    if(!ids.includes(mapId))ids.push(mapId)
    patch.container={...r.container,guideMaps:{status:'PRESENT',mapIds:ids}}
  }else if(r.container&&replaced){
    const retired=new Set([replaced.source.mapId,...adjoin])
    const mapIds=r.container.guideMaps.mapIds
    assert(mapIds.some(id=>retired.has(id))&&!mapIds.includes(mapId),'Missing original map association')
    patch.container={...r.container,guideMaps:{status:'PRESENT',
      mapIds:[...new Set(mapIds.map(id=>retired.has(id)?mapId:id))]}}
  }else if(r.container&&(!prior.length||adjoin.length)){
    const mapIds=[...new Set(media.filter(m=>m.kind==='SOURCE_MAP').map(m=>m.source.mapId))]
    patch.container={...r.container,guideMaps:{status:'PRESENT',mapIds}}
  }
  const working=claim?{...state,contributions:[...state.contributions,claim]}:state
  if((claim||chapter||initial)&&patch.container){
    assert(!r.container.guideMaps.mapIds.includes(mapId),'Map identity already in use')
    patch.container.guideMaps.mapIds=[...r.container.guideMaps.mapIds,mapId]
  }
  const next=core.RecordStateSchema.parse(core.editRecord(working,{expectedRevision:r.revision,mutationId:p.request,patch,reset:[]}))
  const ordered=list=>[...list].sort((a,b)=>a.id.localeCompare(b.id))
  assert.deepEqual(ordered(next.record.media),ordered(media))
  assert.deepEqual(next.contributions,working.contributions)
  if(claim){
    const [citation]=claim.fields.sources
    assert(next.record.sources.some(s=>isDeepStrictEqual(s,citation)),'Missing edition citation')
    assert.deepEqual(next.record.sources.filter(s=>!isDeepStrictEqual(s,citation)),r.sources)
    if(!patch.container)assert.deepEqual(next.record.container,r.container)
    const other=({media,container,...rest})=>rest
    assert.deepEqual(other(next.corrections),other(state.corrections))
  }
  if(claim||chapter||initial)assert.deepEqual(next.record.media.filter(m=>m.source?.mapId!==mapId),r.media)
  if(witnessed||claim||chapter||initial){
    assert.deepEqual(next.providerMedia,state.providerMedia)
    assert.deepEqual(next.suppressedMediaIds??[],state.suppressedMediaIds??[])
    const added=new Set(members.map(m=>m.id))
    const retained=p=>p&&({...p,mediaOrder:p.mediaOrder.filter(id=>!added.has(id))})
    assert.deepEqual(retained(next.record.presentation),retained(r.presentation),'Preserve existing presentation')
    const stable=({revision,media,presentation,container,...rest})=>rest
    assert.deepEqual(stable(next.record),stable(claim?{...r,sources:next.record.sources}:r),'Unexpected record change during map addition')
  }
  if(replaced||share||assembly){
    assert.deepEqual(next.providerMedia,state.providerMedia)
    const suppressed=new Set(state.suppressedMediaIds)
    if(replaced)suppressed.add(replaced.id)
    for(const id of assembly?.retired??[])suppressed.add(id)
    for(const id of moved.keys())if(state.providerMedia.some(s=>s.assetIds.includes(id)))suppressed.add(id)
    assert.deepEqual(new Set(next.suppressedMediaIds),suppressed)
    const stable=({revision,media,presentation,container,...rest})=>rest
    assert.deepEqual(stable(next.record),stable(r),'Unexpected record change during map repair')
    const presentation=({mediaOrder,...rest}={})=>rest
    assert.deepEqual(presentation(next.record.presentation),presentation(r.presentation))
    const kept=order=>order.filter(id=>!assembly?.retired.has(id)&&id!==replaced?.id&&
      !moved.has(id)&&!members.some(m=>m.id===id))
    assert.deepEqual(kept(next.record.presentation?.mediaOrder??[]),kept(r.presentation?.mediaOrder??[]))
  }
  if(patch.container)assert.deepEqual(next.record.container,patch.container)
  if(initial)return artworkPurpose(state,p,core,documents,events,next)
  return new Map([[r.id,next]])
}

// Reuse requires the exact signed import and an uninterrupted, unchanged
// asset through the current head. Never turn a later human edit into a proof.
export const documentarySQL=`WITH events AS (
 SELECT r.id,r.revision head,h.revision,h.actor,h.operation,h.decision_id,h.mutation_id,
 (SELECT photo FROM jsonb_array_elements(h.state#>'{record,media}') photo
    WHERE photo->>'id'=$2) photo
 FROM climbing.records r JOIN climbing.changes h ON h.record_id=r.id
 WHERE r.id=$1 AND h.revision>r.revision-512
), audit AS (
 SELECT *,lag(photo) OVER (ORDER BY revision) previous FROM events
)
SELECT a.id,a.head::integer head,a.revision::integer introduced,a.photo,
 m.request#>>'{p,original}' original,m.request#>>'{p,sourceId}' source,m.request#>>'{p,guide}' guide,
 e.edit->'value' AS asset
FROM audit a JOIN climbing.mutations m ON m.actor=a.actor AND m.mutation_id=a.mutation_id
CROSS JOIN LATERAL jsonb_array_elements(m.request#>'{p,edits}') WITH ORDINALITY AS e(edit,n)
WHERE a.actor='service:rockingest' AND a.operation='EDIT'
 AND m.request#>>'{p,contract}'='rockingest.guide-revision.v1'
 AND m.request#>>'{p,request}'=a.mutation_id::text AND m.request#>>'{grant,id}'=a.decision_id
 AND m.request#>>'{grant,kind}'='SERVICE' AND m.request#>>'{grant,manifest}'=m.request_sha256
 AND m.request#>'{p,plan,actions}'->(e.n::int-1)->>'recordId'=a.id
 AND e.edit->>'field'='sourcePhoto' AND e.edit#>>'{value,hash}'=a.photo->>'sha256'
 AND a.previous IS NULL AND EXISTS (SELECT 1 FROM events b WHERE b.revision=a.revision-1)
 AND (SELECT count(*)=a.head-a.revision+1 AND bool_and(b.photo IS NOT DISTINCT FROM a.photo)
      FROM events b WHERE b.revision>=a.revision)`

// Content-addressed UUIDv8 in the signed PDF namespace. The mutation retains
// the complete document digest, assessment and catalogue receipt.
function documentKey(original){
  const h=sha('rockingest:pdf:'+original)
  return [h.slice(0,8),h.slice(8,12),'8'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20,32)].join('-')
}

function documentary(graph,p,core,history){
  assert(p.operation==='AMEND'&&p.edits.length===1,'One documentary decision per signed request')
  const [a]=p.plan.actions,[e]=p.edits
  const {field,assessment,value}=e
  assert.deepEqual(e,{field,assessment,value,finding:a.finding})
  assert(hex(assessment)&&a.finding===sha(JSON.stringify(sorted([assessment,value]))),'Photo assessment mismatch')
  const sector=available(graph.get(p.plan.sectorId))
  const state=graph.get(a.recordId),r=available(state)
  const {hash,page,assetId,byteSize,caption,subjectId,sectorRevision,mediaRevision,crop,receipt}=value
  const reuse=field==='classifyPhoto'
  assert(reuse?a.decision==='correct':field==='sourcePhoto'&&a.decision==='enrich','Wrong documentary action')
  assert.deepEqual(value,{role:'DOCUMENTARY',hash,page,assetId,byteSize,caption,subjectId,sectorRevision,
    ...(reuse?{mediaRevision}:{crop,receipt})})
  assert(r.id===a.recordId&&r.revision===a.revision&&sector.kind==='SECTOR'&&sectorRevision===sector.revision,'Stale photo scope')
  assert(!r.generated&&!state.routeHistory&&['SECTOR','BOULDER','CLIFF','PROBLEM','ROUTE','PITCH'].includes(r.kind))
  if(r.climb){
    assert(r.climb.sectorId===sector.id&&r.parentId===(r.climb.rockId??sector.id),'Wrong climb scope')
    if(r.climb.rockId)assert(available(graph.get(r.parentId)).parentId===sector.id,'Wrong formation')
  }else assert(r.kind==='SECTOR'?r.id===sector.id:r.parentId===sector.id,'Outside signed sector')
  const matches=s=>s.kind==='file'&&s.guide===p.guide&&s.sourceId===p.sourceId&&s.subjectId===subjectId
  assert(uuid(subjectId)&&r.sources.filter(matches).length===1&&state.contributions.some(c=>!c.withdrawn&&!c.markedReview&&
    !c.unverified?.some(m=>['media','sources'].includes(m.field))&&c.fields.sources?.some(matches)),
    'Expected current file source and subject')
  assert(!state.confirmations?.some(c=>c.field==='media')&&!r.sourceResolution?.unresolved?.includes('media')&&
    !r.verification?.unverified?.some(m=>m.field==='media'),'Protected or unresolved media')
  assert(hex(hash)&&uuid(assetId)&&Number.isSafeInteger(byteSize)&&byteSize>0&&Number.isSafeInteger(page)&&page>0)
  assert(typeof caption==='string'&&caption.trim()===caption&&caption&&caption.length<=1800)
  const id='guide-photo:'+hash
  const old=r.media.find(m=>m.id===id)
  const base={id,assetId,kind:'PHOTO',provider:'CATALOG',status:'READY',revision:1,problemIds:[],
    sha256:hash,byteSize,mimeType:'image/jpeg'}
  const credit=text=>text+' · '+p.guide+' · PDF p. '+page
  if(reuse){
    const proof=history.get(r.id)
    assert(old&&mediaRevision===old.revision&&proof?.head===r.revision&&proof.original===p.original&&
      proof.source===p.sourceId&&proof.guide===p.guide,'Missing unchanged signed sourcePhoto history')
    const v=proof.asset
    assert(hex(v.crop)&&hex(v.receipt)&&v.page===page&&v.hash===hash&&v.assetId===assetId&&v.byteSize===byteSize,
      'Prior sourcePhoto receipt mismatch')
    assert.deepEqual(old,proof.photo)
    assert.deepEqual(old,{...base,attribution:credit(v.caption)},'Expected the unchanged, unlinked original')
    assert.deepEqual(state.corrections.media?.find(m=>m.id===id),old,'Not a resident photo')
  }else assert(!old&&hex(crop)&&hex(receipt),'Use the existing photo or a verified new crop')
  assert(!state.suppressedMediaIds?.includes(id)&&!state.providerMedia?.some(s=>s.assetIds.includes(id)),'Managed or hidden photo')
  // An alias of the bytes may be a digital background on another record.
  for(const {record:t} of graph.values()){
    const bound=x=>x===id||x===assetId
    assert(!bound(t.presentation?.photoId)&&!t.climb?.drawings.some(d=>bound(d.photoId)||d.photoSha256===hash)&&
      !t.media.some(m=>m!==old&&(bound(m.presentation?.photoId)||m.publication?.photoSha256===hash||
        m.publication?.originalSha256===hash||m.preparation?.originalSha256===hash||m.imageView?.originalSha256===hash||
        ((m.sha256===hash||m.assetId===assetId||m.id===id)&&!m.documentaryPhoto))),
      'Asset already serves a gallery, drawing or topo')
  }
  assert(!state.documentaryPhotos?.some(m=>m.id===id),'Already classified')
  const entry={...base,revision:reuse?mediaRevision+1:1,attribution:credit(caption),documentaryPhoto:{
    sourceId:p.sourceId,sourceDocumentId:documentKey(p.original),sourceSubjectId:subjectId,
    evidenceId:p.request,evidenceSha256:assessment,originalSha256:hash}}
  // Keep visibility choices, suppressed items and historical corrections
  // separate from the current provider projection.
  const {documentaryPhoto:_,...image}=entry
  const prior=state.corrections.media??r.media
  assert(reuse||!prior.some(m=>m.id===id||m.assetId===assetId||m.sha256===hash),'Already in the media correction')
  const media=old?prior.map(m=>m.id===id?image:m):[...prior,image]
  const next={...state,documentaryPhotos:[...state.documentaryPhotos??[],entry],corrections:{...state.corrections,media}}
  next.record=core.resolveRecordState(next)
  assert.deepEqual(next.record.media.filter(m=>m.id===id),[image])
  const expected={...r,revision:r.revision+1}
  if(old)expected.media=r.media.map(m=>m===old?image:m)
  else {
    assert.deepEqual(next.record.media.filter(m=>m.id!==id),r.media,'Other media changed')
    expected.media=next.record.media
  }
  if(!r.grouping&&next.record.grouping)expected.grouping={membership:'AUTOMATIC',nameComponents:[]}
  if(state.providerMedia?.length&&!old&&r.presentation)
    expected.presentation={...r.presentation,mediaOrder:[...r.presentation.mediaOrder,id]}
  assert.deepEqual(next.record,expected,'Unexpected change outside the reviewed photo')
  core.RecordStateSchema.parse(next)
  return new Map([[r.id,next]])
}

// The broker checks creator fingerprints against Platform lease intervals.
// Keep those fingerprints and exact timestamps inside the privileged check.
// Bind the same immutable originals and complete owner journal under the write lock.
export const fixtureSQL=`WITH wanted AS (
 SELECT id,revision,state, state->'record' r FROM climbing.records
 WHERE id=ANY($1::text[]) AND state#>>'{record,visibility}'='PUBLIC'
), originals AS (
 SELECT w.*,i.payload->'data' d,i.payload_sha256,i.snapshot_id,b.snapshot_sha256
 FROM wanted w JOIN climbing.imported_records i ON i.record_id=w.id
 JOIN climbing.backfills b USING(snapshot_id)
 WHERE i.origin='rockdev' AND i.payload->>'type'=CASE w.r->>'kind'
   WHEN 'BOULDER' THEN 'boulders' WHEN 'PROBLEM' THEN 'topoLines' END
)
SELECT o.id,o.revision::integer,o.r->>'kind' kind,o.r->>'parentId' parent,
 o.snapshot_id snapshot,o.payload_sha256 legacy,
 encode(sha256(convert_to(o.state::text,'UTF8')),'hex') head,
 encode(sha256(convert_to(o.d->>'created_by','UTF8')),'hex') creator,
 o.d->>'created_at' born,
 (o.d->>'id'=o.id AND o.d->>'archived_at' IS NULL AND CASE o.r->>'kind'
  WHEN 'BOULDER' THEN o.d->>'source_kind'='DIRECT' AND o.d->>'creation_origin'='DIRECT'
   AND o.d->>'tombstoned_at' IS NULL AND o.d->>'parent_place_id'=o.r->>'parentId'
   AND o.d->>'last_human_editor_id'=o.d->>'created_by' AND o.d->>'last_human_edit_at'=o.d->>'created_at'
  ELSE o.d->>'state'='ACTIVE' AND o.d->>'metadata_revision'='1' AND o.d->>'lifecycle_revision'='1'
   AND o.d->>'withdrawn_at' IS NULL AND o.d->>'archived_by_topo'='false' END) pristine,
 audit.ok, audit.journal,
 NOT EXISTS(SELECT FROM climbing.read_dependencies dep WHERE dep.target_id=o.id AND NOT dep.record_id=ANY($1::text[])) closed,
 NOT EXISTS(SELECT FROM climbing.community_vote_events WHERE climb_id=o.id) unvoted
FROM originals o CROSS JOIN LATERAL (
 SELECT count(*)=max(c.revision)-min(c.revision)+1 AND max(c.revision)=o.revision
   AND bool_or(c.revision=o.revision AND c.state=o.state)
   AND count(*) FILTER(WHERE c.operation='CREATE')=1
   AND min(c.revision) FILTER(WHERE c.operation='CREATE')=min(c.revision)
   AND bool_and(CASE c.operation
     WHEN 'CREATE' THEN c.actor='migration:climbing-core' AND c.mutation_id=o.snapshot_id
       AND c.decision_id=o.snapshot_sha256 AND c.state#>>'{record,visibility}'='PRIVATE'
     WHEN 'MEDIA' THEN c.actor='service:media:ROCKDEV'
     WHEN 'EDIT' THEN c.actor IN ('service:contract-v2','service:rockexplorer:public-records')
     ELSE false END IS TRUE AND c.state#>>'{record,stage}' IS NOT DISTINCT FROM o.r->>'stage'
     AND c.state#>>'{corrections,stage}' IS NOT DISTINCT FROM o.r->>'stage'
     AND c.state#>>'{record,parentId}' IS NOT DISTINCT FROM o.r->>'parentId'
     AND NOT c.state ?| ARRAY['confirmations','pendingCorrections','reviewHold','pendingCompletion','pendingUpdate','beforeArchiveStage'])
   AS ok,encode(sha256(convert_to(string_agg(c.mutation_id::text||':'||c.revision,',' ORDER BY c.revision),'UTF8')),'hex') journal
 FROM climbing.changes c WHERE c.record_id=o.id
) audit ORDER BY o.id`

const fixturePermission='rockingest.fixture-retirement.v1'
export function fixtureScope(p){
  assert(p.operation==='AMEND'&&p.guide===fixturePermission&&p.edits.length<=32)
  const targets=p.edits.map(({field,value,assessment,finding},i)=>{
    const a=p.plan.actions[i]
    assert.deepEqual(p.edits[i],{field,value,assessment,finding})
    assert(field==='archiveFixture'&&a.decision==='correct'&&hex(assessment)&&
      finding===a.finding&&finding===digestValue([assessment,value]),'Unbound fixture finding')
    const {id,revision,parent,kind,head,journal,legacy,sectorRevision}=value
    assert.deepEqual(value,{id,revision,parent,kind,head,journal,legacy,sectorRevision})
    assert(id===a.recordId&&revision===a.revision&&uuid(parent)&&[head,journal,legacy].every(hex))
    assert(Number.isSafeInteger(sectorRevision)&&sectorRevision>0&&['BOULDER','PROBLEM'].includes(kind))
    return value
  })
  assert.equal(p.original,digestValue({contract:fixturePermission,sectorId:p.plan.sectorId,snapshot:p.sourceId,targets}))
  return targets
}

function retireFixtures(graph,p,core,history){
  const targets=fixtureScope(p),sector=graph.get(p.plan.sectorId),out=new Map()
  const clear=s=>s&&!s.confirmations&&!s.pendingCorrections&&!s.reviewHold&&!s.pendingUpdate&&
    !s.pendingCompletion&&!s.record.review&&s.record.visibility==='PUBLIC'
  assert(clear(sector)&&sector.record.kind==='SECTOR','Protected fixture scope')
  for(const t of targets){
    const s=graph.get(t.id),r=s?.record
    assert(clear(s)&&s.createdByHuman&&!s.contributions.length&&!s.priorEditions&&!s.producerMarks&&
      !s.beforeArchiveStage&&!s.routeHistory&&!s.documentaryPhotos&&!s.suppressedMediaIds&&
      !s.ratingAuthority?.gradeEverEstablished&&!s.ratingAuthority?.qualityEverEstablished&&
      !r.generated&&!r.sources.length&&r.stage!=='ARCHIVED'&&s.corrections.stage===r.stage&&
      r.kind===t.kind&&r.parentId===t.parent&&r.revision===t.revision&&
      sector.record.revision===t.sectorRevision,'Protected or stale fixture')
    if(t.kind==='BOULDER')assert.equal(t.parent,sector.record.id)
    else assert(targets.some(b=>b.id===t.parent&&b.kind==='BOULDER')&&
      r.climb?.sectorId===sector.record.id&&r.climb.rockId===t.parent,'Include the exact fixture formation')
    assert.deepEqual(history.get(t.id),t,'Missing fixture evidence')
    // Archive changes only lifecycle. Keep provider receipts, lines, aliases,
    // correction fields and the entire previous stage in immutable history.
    const next=core.RecordStateSchema.parse({...s,beforeArchiveStage:r.stage,
      corrections:{...s.corrections,stage:'ARCHIVED'},record:{...r,stage:'ARCHIVED',revision:r.revision+1}})
    assert.deepEqual({...next.record,revision:r.revision,stage:r.stage},r)
    out.set(t.id,next)
  }
  return out
}

// A source that omits grouping can shadow the owner's empty derivation
// with undefined precisely when the previous projection contains that key.
// Prove both sides on the untouched inputs before preserving the stored key.
function preservePanelGrouping(state,next,core,patch){
  const r=state.record,automatic={membership:'AUTOMATIC',nameComponents:[]}
  if(next.record.grouping!==undefined||!isDeepStrictEqual(r.grouping,automatic)||
    !isDeepStrictEqual(state.derivations?.grouping,automatic)||
    state.createdByHuman||state.reviewHold||state.pendingUpdate||state.pendingCorrections||state.pendingCompletion||
    Object.hasOwn(state.corrections,'grouping')||state.confirmations?.some(c=>c.field==='grouping')||
    !state.contributions.some(c=>!c.withdrawn)||
    state.contributions.some(c=>!c.withdrawn&&(Object.hasOwn(c.fields,'grouping')||c.assertedFields?.includes('grouping'))))return
  const {grouping,...without}=r
  if(core.resolveRecordState(state).grouping!==undefined||
    !isDeepStrictEqual(core.resolveRecordState({...state,record:without}).grouping,automatic))return
  assert.deepEqual(next.derivations,state.derivations)
  assert.deepEqual(next.corrections,{...state.corrections,media:patch.media},'Unexpected formation correction drift')
  next.record={...next.record,grouping}
}

// Confirm catalogue membership in the same pinned owner as the locked edit.
// use module paths relative to core, since this importer also runs from /proof
export async function checkAdministrative(p,core){
  if(p.plan.subject!=='administrative')return
  assert(p.operation==='AMEND'&&p.edits.length===1&&p.plan.actions.length===1,'One administrative subject per request')
  const {members}=p.edits[0].value
  assert(Array.isArray(members)&&members.length<=32)
  for(const {country,region} of members)
    assert(await core.administrativeMember(country,region),'Unknown country or mismatched subdivision')
}

function administrative(graph,p,core){
  const {sectorId,actions}=p.plan,a=actions[0],{assessment,value}=p.edits[0]
  assert(p.operation==='AMEND'&&actions.length===1&&p.edits.length===1&&a.recordId===sectorId&&a.decision==='correct',
    'Bind the administrative grant to the container itself')
  const s=graph.get(sectorId),r=available(s)
  assert(!s.createdByHuman&&['REGION','AREA','SECTOR'].includes(r.kind)&&r.id===sectorId&&r.revision===a.revision,
    'Stale or protected administrative target')
  const {kind,previous,status,members,citation}=value
  assert.deepEqual(p.edits[0],{field:'administrative',finding:a.finding,assessment,
    value:{kind:r.kind,previous:s.administrative?.request??null,status,members,citation}},'Wrong subject or superseded administrative evidence')
  assert(hex(assessment)&&a.finding===digestValue([assessment,value]),'Changed administrative finding')
  assert(typeof citation==='string'&&citation===citation.trim()&&!/[\x00-\x1f\x7f]/u.test(citation))
  const decision=core.AdministrativeDecisionSchema.parse({version:1,recordId:r.id,revision:r.revision+1,
    original:p.original,request:p.request,sourceId:p.sourceId,assessment,status,members,citation})
  if(s.administrative){
    const old=s.administrative
    assert(old.sourceId===p.sourceId||old.assessment!==assessment,'Reassess competing evidence')
    assert(!isDeepStrictEqual({...old,request:decision.request,revision:decision.revision},decision),'No administrative change')
  }
  const next={...s,administrative:decision,record:{...r,revision:r.revision+1}}
  assert.deepEqual(core.RecordStateSchema.parse(next),next)
  return new Map([[r.id,next]])
}

export function revise(graph,p,core,histories=new Map()){
  if(p.plan.subject==='climbPlate')return climbPlate(graph,p,core,histories)
  assert(!p.edits.some(e=>e.field==='climbPlate'),'Use the dedicated climbPlate subject')
  if(p.plan.subject==='administrative')return administrative(graph,p,core)
  assert(!p.edits.some(e=>e.field==='administrative'),'Use the administrative subject')
  if(p.plan.subject==='fixtureRetirement')return retireFixtures(graph,p,core,histories)
  assert(!p.edits.some(e=>e.field==='archiveFixture'),'Use a dedicated fixture packet')
  if(p.plan.subject==='documentaryPhoto')return documentary(graph,p,core,histories)
  if(p.plan.subject==='sourceMapSpread')return originalMaps(graph,p,core,histories)
  assert(!p.edits.some(e=>e.field==='sourceMapSpread'),'Use the dedicated sourceMapSpread subject')
  if(spatialSubject(p.plan.subject)){
    if(p.edits.some(e=>Object.hasOwn(e.value,'independentArea')))return independentGeography(graph,p,core,histories)
    return geographyAmendment(graph,p,core,histories)
  }
  if(p.plan.subject==='segmentTopo'){
    segmentReview(graph,p,core,histories)
    const id=p.plan.actions[0].recordId,state=graph.get(id)
    return new Map([[id,{...state,record:{...state.record,revision:state.record.revision+1}}]])
  }
  assert(!p.edits.some(e=>e.field==='segmentTopo'),'Dedicated segmentTopo subject required')
  if(p.plan.subject==='webGallery')return webGallery(graph,p,core,histories)
  if(p.plan.subject==='routeHistory')return historicalRoutes(graph,p,core,histories)
  if(p.plan.subject==='topoRevision')return topoRevision(graph,p,core,histories)
  if(p.plan.subject==='placeAccess')return placeAccess(graph,p,core,histories)
  if(p.plan.subject==='editorialReview')return resolveReviews(graph,p,core,histories)
  if(p.plan.subject==='placeTree'){
    assert(hex(p.plan.context.seal),'Preview the complete tree before signing')
    return projectTree(graph,p,core,histories).changes
  }
  if(p.plan.subject==='physicalParent')return physicalParents(graph,p,core,histories)
  if(p.plan.subject==='hierarchy')return hierarchy(graph,p,core,histories)
  const changed=new Map(),sector=graph.get(p.plan.sectorId).record
  assert(sector.kind==='SECTOR'&&sector.stage!=='ARCHIVED'&&!sector.obsolete&&sector.visibility==='PUBLIC')
  const pendingPhotos=new Map()
  const targets=new Set(p.plan.actions.map(a=>a.recordId))
  for(const [i,a] of p.plan.actions.entries()){
    const item=p.edits[i]
    if(item.field==='ropedFacts'||item.field==='boulderGrades'){
      changed.set(a.recordId,climbFacts(graph,p,a,item,core,histories))
      continue
    }
    const state=graph.get(a.recordId),r=targetRecord(state,p,a.revision)
    if((item.field==='formation'&&r.kind==='CLIFF')||(item.field==='markedPanel'&&r.kind==='ROUTE'))
      assert(a.finding===sha(JSON.stringify(sorted([item.assessment,item.value]))),'Wrong plate assessment')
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
      if(field==='guideGallery'){
        available(state)
        assert.equal(a.finding,sha(JSON.stringify(sorted([item.assessment,value]))))
        patch={media:galleryMedia(graph,p,r,value,histories)}
      }else if(field==='access'){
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
      }else if(field==='formation'&&r.kind==='CLIFF'){
        assert(a.decision==='enrich'&&!item.citation)
        patch={media:cliffPanels(graph,p,sector,r,value,pendingPhotos)}
      }else if(field==='markedPanel'&&r.kind==='ROUTE'){
        const additions=pendingPhotos.get(r.id)
        assert(additions?.length&&a.decision==='enrich'&&!item.citation&&p.edits[0].field==='formation'&&
          p.plan.actions[0].recordId===r.parentId&&graph.get(r.parentId).record.kind==='CLIFF','Missing cliff plate')
        assert.deepEqual(value,{parent:r.parentId,hashes:additions.map(m=>m.sha256)},'Wrong route plate order')
        assert(!r.media.some(m=>additions.some(n=>n.sha256===m.sha256||n.id===m.id)),'Existing route image')
        patch={media:[...additions,...r.media]}
        pendingPhotos.delete(r.id)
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
          const {hash,members,original,witness}=panel
          assert.deepEqual(panel,{hash,members,...(original?{original}:{}),...(witness?{witness}:{})})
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
          // An existing marked plate can gain a member without replacing the
          // holder photograph or adopting the sibling's presentation.
          if(witness){
            assert.deepEqual(witness,{id:witness.id,revision:witness.revision})
            available(state)
            assert(!original&&!remove.length&&!estimate&&uuid(witness.id)&&
              members.some(m=>m.id===witness.id&&m.revision===witness.revision))
            const from=available(graph.get(witness.id))
            assert.equal(from.revision,witness.revision)
            const copies=from.media.filter(m=>m.sha256===hash)
            assert.equal(copies.length,1)
            const m=copies[0]
            assert(m.kind==='PHOTO'&&m.provider==='CATALOG'&&m.status==='READY'&&
              m.id==='guide-photo:'+hash&&!m.presentation&&!m.publication&&!m.documentaryPhoto&&!m.imageView&&!m.preparation)
            image={...m,problemIds:members.map(x=>x.id)}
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
            if(original||(witness&&!matches.length)){
              if(witness)available(line)
              assert(!matches.length&&!c.obsolete&&targets.has(id))
              if(!pendingPhotos.has(id))pendingPhotos.set(id,[])
              pendingPhotos.get(id).push(image)
              continue
            }
            assert.equal(matches.length,1)
            const [m]=matches
            assert(m.kind==='PHOTO'&&m.provider==='CATALOG'&&m.status==='READY'&&m.sha256===hash&&
              m.id==='guide-photo:'+hash&&!m.presentation&&!m.publication&&!m.documentaryPhoto&&!m.imageView&&!m.preparation)
            if(witness){
              assert(m.assetId===image.assetId&&m.byteSize===image.byteSize)
              continue
            }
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
        const fresh=[]
        for(const [i,image] of additions.entries()){
          const matches=keep.filter(m=>m.sha256===image.sha256||m.id===image.id)
          if(!panels[i].witness){
            assert(!matches.length)
            fresh.push(image)
            continue
          }
          assert.equal(matches.length,1)
          const old=matches[0]
          assert(old.id===image.id&&old.sha256===image.sha256&&old.assetId===image.assetId&&old.byteSize===image.byteSize&&
            old.kind==='PHOTO'&&old.provider==='CATALOG'&&old.status==='READY'&&
            !old.publication&&!old.documentaryPhoto&&!old.imageView&&!old.preparation)
          keep[keep.indexOf(old)]={...old,problemIds:image.problemIds}
        }
        patch={media:[...fresh,...keep]}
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
          assert(!r.climb||!state.contributions.some(c=>!c.withdrawn&&c.key==='guide_index:'+r.id),
            'Use an evidence-bound hierarchy label for guide index children')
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
    if(item.field==='formation'&&r.kind==='BOULDER'&&patch.media&&!patch.spatial&&!item.value.remove?.length)
      preservePanelGrouping(state,next,core,patch)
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
      const automatic=chosen===undefined&&['formation','markedPanel','guideGallery'].includes(item.field)&&!item.value.remove?.length&&
        !state.contributions.some(c=>c.fields?.presentation?.mediaOrder?.length)&&
        !state.derivations?.presentation?.mediaOrder?.length&&
        presentation.mediaOrder.length===r.media.length&&
        r.media.every((m,i)=>presentation.mediaOrder[i]===m.id)
      const first=next.record.presentation?.mediaOrder?.[0]
      expected.presentation={...presentation,mediaOrder:automatic&&first===ids[0]?ids:retained}
    }
    if(['formation','markedPanel'].includes(item.field)){
      assert.deepEqual(next.corrections?.presentation,state.corrections?.presentation,'Unexpected panel presentation correction drift')
    }
    if(['formation','markedPanel'].includes(item.field)&&!isDeepStrictEqual(next.record,expected)){
      const fields=[...new Set([...Object.keys(expected),...Object.keys(next.record)])].filter(k=>
        Object.hasOwn(next.record,k)!==Object.hasOwn(expected,k)||!isDeepStrictEqual(next.record[k],expected[k]))
      throw Error('Unexpected '+item.field+' projection for '+r.id+' r'+r.revision+': '+fields.sort().join(', '))
    }
    assert.deepEqual(next.record,expected)
    assert.deepEqual(next.contributions,state.contributions)
    changed.set(r.id,next)
  }
  assert.equal(pendingPhotos.size,0)
  return changed
}

// Stored with the immutable signed manifest, independent of acceptance
// receipts consumed as training evidence. Never record a decline as approval.
function disposition(p){
  if(!declining(p))return {}
  const {value,assessment}=p.edits[0]
  return {declined:{...value,assessment,permission:declinePermission}}
}

export function receipt(p,hash,row){
  const expected={id:p.request,idempotencyKey:p.request,complete:true,payloadSha256:hash,
    actions:p.plan.actions,review:p.review,sectorId:p.plan.sectorId,...disposition(p)}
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
    let dispositionProof
    const grant=await authorize(p,hash,declining(p)?proof=>{dispositionProof=proof}:undefined)
    if(p.plan.subject==='walkingNetwork'&&p.edits.some(e=>e.value.destinations)){
      const {applyApproachRocks}=await import('../services/climbing-api/dist/approach-rocks-gate.js')
      assert(applyApproachRocks(process.env),'Formation destination reader gate is off')
    }
    const tree=p.plan.subject==='placeTree'
    let ids=p.plan.actions.map(a=>a.recordId).sort()
    // Ordinary amendments preserve IDs, aliases and live ledger references.
    // Archiving a duplicate must not leave a dangling reference.
    if(p.operation==='SUPERSEDE'){
      const refs=await query(`SELECT 1 FROM climbing.climb_heads WHERE operation='UPSERT'
        AND (climb_id=ANY($1::text[]) OR context_ids && $1::text[]) LIMIT 1`,[ids])
      assert.equal(refs.rowCount,0,'Dependent climb')
    }
    const graph=await store.loadGraph(client),histories=new Map()
    const repair=p.plan.subject==='hierarchy',formation=p.plan.subject==='physicalParent'
    const aliases=async()=> (await query(`SELECT alias,record_id FROM climbing.aliases
      WHERE alias=ANY($1::text[]) OR record_id=ANY($1::text[]) ORDER BY alias,record_id`,[ids])).rows
    if(tree){
      const fresh=new Set(p.plan.actions.filter(a=>a.revision===0).map(a=>a.recordId))
      if(fresh.size)assert(!(await aliases()).some(x=>fresh.has(x.alias)||fresh.has(x.record_id)),'Place identity is aliased')
      if(p.plan.context.listing?.retire)assert(!(await aliases()).length,'Aliased listing requires review')
      const pairs=p.edits.flatMap((e,i)=>{
        const proof=e.value.geometry?.withdraw?.retired
        return proof?[[p.plan.actions[i].recordId,proof.child.id]]:[]
      })
      if(pairs.length){
        assert(pairs.every(([,id])=>uuid(id)),'Expected a child identity')
        histories.set('retiredPositions',(await query(retiredPositionSQL,[pairs.map(x=>x[0]),pairs.map(x=>x[1])])).rows)
      }
      const audited=treeAuditIds(graph,p)
      if(audited.length)for(const row of (await query(treeSQL,[audited])).rows){
        if(!histories.has(row.record_id))histories.set(row.record_id,[])
        histories.get(row.record_id).push(row)
      }
      const photos=audited.filter(id=>histories.get(id)?.some(e=>e.field==='climb'&&!e.machine))
      if(photos.length)for(const row of (await query(treePhotoSQL,[photos])).rows)histories.get(row.record_id).push(row)
    }
    if(formation||repair||p.plan.subject==='climbPlate')await loadFormationHistory(query,graph,p,histories)
    const beforeAliasesForFormation=formation?await aliases():[]
    assert(!beforeAliasesForFormation.length,'Formation identity already aliased')
    let beforeAliases=repair?await aliases():[]
    if(repair){
      const withdrawn=p.plan.actions.flatMap((a,i)=>p.edits[i].value.mode==='restore'?[a.recordId]:[])
      if(withdrawn.includes(p.plan.sectorId)){
        histories.set(p.plan.sectorId,(await query(sectorProofSQL,[[p.plan.sectorId]])).rows)
        withdrawn.splice(withdrawn.indexOf(p.plan.sectorId),1)
      }
      if(p.plan.context.withdrawal){
        assert(p.edits.length===1&&uuid(p.edits[0].value.from?.id),'Missing archived origin')
        withdrawn.push(p.plan.sectorId,p.edits[0].value.from.id)
      }
      if(withdrawn.length){
        const history=await query(withdrawalSQL,[withdrawn])
        for(const row of history.rows){
          if(!histories.has(row.record_id))histories.set(row.record_id,[])
          histories.get(row.record_id).push(row)
        }
      }
    }
    const spatial=spatialSubject(p.plan.subject),proofs=[]
    if(spatial||tree){
      const fresh=new Set(p.plan.actions.filter(a=>a.revision===0).map(a=>a.recordId))
      if(fresh.size)assert(!(await aliases()).some(x=>fresh.has(x.alias)||fresh.has(x.record_id)),'Walking identity is aliased')
      for(const {value} of p.edits){
        if(value.kind==='PATH_SEGMENT'&&hex(value.proofSha256))proofs.push(value.proofSha256)
        if(tree&&value.geometry?.footprint)assert((await query('SELECT ST_IsValid(ST_GeomFromGeoJSON($1::jsonb)) ok',
          [JSON.stringify(value.geometry.footprint)])).rows[0].ok,'Invalid tree footprint')
        if(value.footprint)assert((await query('SELECT ST_IsValid(ST_GeomFromGeoJSON($1::jsonb)) ok',
          [JSON.stringify(value.footprint)])).rows[0].ok,'Invalid footprint')
      }
      if(proofs.length)for(const row of (await query(`SELECT proof_sha256,source_id,request,coverage,graph_sha256,trace
        FROM climbing.approach_evidence_receipts WHERE proof_sha256=ANY($1::text[]) FOR UPDATE`,[proofs])).rows)
        histories.set(row.proof_sha256,row)
    }
    if(p.plan.subject==='cartography'&&p.edits[0].value.withdraw?.sectorPage){
      assert(ids.length===1,'Use one retained rock')
      histories.set('retainedRock',(await query(retainedRockSQL,[ids[0]])).rows)
      histories.set('rockDocuments',(await query(mapDocumentSQL,[p.sourceId])).rows)
    }
    if(p.plan.subject==='cartography'&&p.edits.some(e=>['PROBLEM','ROUTE'].includes(e.value.kind))){
      for(const row of (await query(gradeDeliverySQL,[p.sourceId,ids])).rows){
        assert(!histories.has(row.id),'Ambiguous climb placement delivery')
        histories.set(row.id,[{...row,field:'placementSource'}])
      }
    }
    if(p.plan.subject==='placeAccess'&&p.edits.some(e=>Object.hasOwn(e.value,'noticeCitation')))
      histories.set('noticeDocument',grant.original)
    if(p.plan.subject==='placeAccess'&&p.edits[0].value.noticeBasis==='delivery')
      histories.set('noticeDelivery',(await query(noticeDeliverySQL,[p.plan.actions[0].recordId])).rows)
    const independent=p.plan.subject==='placeAccess'&&p.edits[0]?.field==='independentAccess'
    const overlay=spatial&&p.edits[0].value.independentArea
    if(independent&&p.edits[0].value.regionalParking){
      const {targetId}=p.edits[0].value.regionalParking
      assert(uuid(targetId),'Expected exact facility target')
      histories.set('accessScope',(await query(regionalParkingSQL,[ids[0],p.plan.sectorId,targetId])).rows[0]?.scope)
      histories.set('arrivalDocuments',(await query(mapDocumentSQL,[p.sourceId])).rows)
    }else if(independent||overlay){
      if(overlay)assert(uuid(overlay.id),'Expected AREA identity')
      const binding=independent&&p.edits[0].value.passageSource
      const area=overlay?overlay.id:binding?binding.areaId:ids[0]
      const {rows}=await query(accessScopeSQL,[area,p.plan.sectorId])
      const scope=rows[0]?.scope
      if(independent&&Object.hasOwn(p.edits[0].value,'webPassage')){
        const proof=await query(webPassageSQL,[area])
        assert(proof.rows.length===1&&grant.original===p.original,'Missing unique authenticated web AREA')
        bindWebPassage(scope,proof.rows[0],p.edits[0].value.webPassage,grant.original)
      }
      if(binding){
        assert(scope?.kind==='AREA'&&uuid(binding.sectorId)&&uuid(area),'Missing inspected AREA or child')
        const proof=await query(passageSourceSQL,[binding.sectorId,area])
        scope.passageSource=verifiedPassageSource(proof.rows[0])
      }
      histories.set('accessScope',scope)
    }
    if(p.plan.subject==='placeAccess'&&p.edits[0]?.field==='locationHint'){
      for(const row of (await query(gradeDeliverySQL,[p.sourceId,ids])).rows){
        assert(!histories.has(row.id),'Ambiguous hint delivery')
        histories.set(row.id,[{...row,field:'hintSource'}])
      }
    }
    if(spatial||tree||['placeAccess','routeHistory'].includes(p.plan.subject)){
      for(const row of (await query(spatial||tree?spatialSQL:p.plan.subject==='routeHistory'?stageSQL:accessSQL,[ids])).rows){
        if(!histories.has(row.record_id))histories.set(row.record_id,[])
        histories.get(row.record_id).push(row)
      }
    }
    if(p.edits.some(e=>['boulderGrades','ropedFacts'].includes(e.field)&&Object.hasOwn(e.value,'legacy'))){
      const field=p.edits[0].field
      assert(p.plan.subject==='climbing'&&p.edits.every(e=>e.field===field&&e.value.legacy),
        'Use a dedicated legacy grade packet')
      for(const row of (await query(field==='ropedFacts'?routeGradeSQL:gradeDeliverySQL,[p.sourceId,ids])).rows){
        assert(!histories.has(row.id),'Ambiguous grade delivery')
        histories.set(row.id,row)
      }
    }
    if(p.plan.subject==='webGallery'&&p.edits.some(e=>e.field==='webBind')){
      const requests=p.edits.filter(e=>e.field==='webBind').map(e=>e.value.request)
      assert(requests.every(uuid),'Expected standalone publication request UUID')
      for(const row of (await query(webPhotoSQL,[ids,requests])).rows){
        assert(!histories.has(row.id),'Ambiguous webPhoto history')
        histories.set(row.id,row)
      }
    }
    if(p.plan.subject==='documentaryPhoto'&&p.edits[0].field==='classifyPhoto'){
      const rows=(await query(documentarySQL,[ids[0],'guide-photo:'+p.edits[0].value.hash])).rows
      assert.equal(rows.length,1,'Missing unique signed photo history')
      histories.set(ids[0],rows[0])
    }
    const chapter=p.plan.subject==='sourceMapSpread'?p.edits[0].value.chapter:
      p.plan.subject==='walkingNetwork'&&p.edits[0].value.anchor==='AREA'?p.edits[0].value.witness?.chapter:null
    if(chapter){
      assert(uuid(chapter.binding.witnessId),'Use an exact chapter witness')
      histories.set('mapChapter',(await query(mapChapterSQL,[chapter.binding.witnessId])).rows)
    }
    if(p.plan.subject==='sourceMapSpread'&&p.edits[0].value.edition)
      histories.set('mapEdition',(await query(mapEditionSQL,[p.sourceId,p.original])).rows)
    if(p.plan.subject==='sourceMapSpread'&&['assembly','replacePage','sharePages','webMap','edition','chapter','mapPresentation','artwork','initialPurpose']
      .some(key=>Object.hasOwn(p.edits[0].value,key)))
      histories.set('mapRepair',(await query(mapRepairSQL,[ids[0]])).rows)
    if(p.plan.subject==='walkingNetwork'&&p.edits[0].value.anchor==='AREA'){
      if(!p.edits[0].value.witness?.webCapture)
        histories.set('arrivalDocuments',(await query(mapDocumentSQL,[p.sourceId])).rows)
      histories.set('arrivalInUse',(await query(arrivalUseSQL,[ids])).rows[0].exists)
    }
    if(p.plan.subject==='sourceMapSpread')
      histories.set(p.sourceId,(await query(mapDocumentSQL,[p.sourceId])).rows)
    const fixture=p.plan.subject==='fixtureRetirement'
    if(fixture){
      assert.equal(grant.permission,fixturePermission)
      const targets=fixtureScope(p)
      const rows=(await query(fixtureSQL,[ids])).rows
      assert.equal(rows.length,ids.length,'Missing or ambiguous RockDev original')
      const sectorRevision=graph.get(p.plan.sectorId)?.record.revision
      for(const {creator,born,pristine,ok,closed,unvoted,snapshot,...ref} of rows){
        assert(pristine&&ok&&closed&&unvoted&&snapshot===p.sourceId&&hex(creator)&&born,'Protected fixture history or dependency')
        assert(!histories.has(ref.id),'Duplicate fixture origin')
        histories.set(ref.id,{...ref,sectorRevision})
      }
      assert.deepEqual(targets,targets.map(t=>histories.get(t.id)),'Fixture proof drift')
    }
    const decline=declining(p),reviewing=p.plan.subject==='editorialReview'&&!decline
    const declineScope=async()=> (await query(declineScopeSQL,[ids[0]])).rows[0]?.scope
    if(p.plan.subject==='topoRevision'||(p.edits[0].field==='guideGallery'&&p.edits[0].value.direct)){
      const owner=graph.get(p.plan.actions[0].recordId)?.record
      const v=p.edits[0].value
      const members=owner?.media.find(m=>m.id===(v.legacyId??v.sheetId))?.publication?.expectedClimbIds
      assert(members?.length&&members.length<=128,'No bounded current publication')
      for(const row of (await query(panelDeliverySQL,[p.sourceId,members])).rows)histories.set(row.id,row)
    }
    const evidence=reviewing||decline?evidenceMap((await query(reviewSQL,[ids])).rows):histories
    if(decline){
      assert(grant.permission===declinePermission&&ids.length===1&&evidence.get(ids[0]),'Missing dedicated overlay authority or unique origin')
      evidence.get(ids[0]).scope=await declineScope()
    }
    const segments=p.plan.subject==='segmentTopo'
    if(segments)histories.set('segments',(await query(segmentHeadsSQL,[ids[0]])).rows)
    const model=segments?await import('../dist/climbing/segment-topo.js'):p.plan.subject==='topoRevision'?await import('../dist/climbing/published-media.js'):core
    await checkAdministrative(p,core)
    const changes=revise(graph,p,model,evidence)
    if(segments){
      const [stored]=(await query('SELECT state FROM climbing.records WHERE id=$1',[ids[0]])).rows
      assert.equal(stored.state.record.revision,p.plan.actions[0].revision)
      changes.set(ids[0],{...stored.state,record:{...stored.state.record,revision:stored.state.record.revision+1}})
    }
    const accepted=[]
    const protectedIds=new Set()
    if(reviewing)for(const [id,next] of changes){
      assert.deepEqual(await store.normalizeAliases(client,next),next,'Alias resolution changed')
      accepted.push([id,next.record.revision,core.reviewReceipt(graph.get(id),next)])
      for(const [key] of reviewPath(graph,graph.get(id).record,p.plan.sectorId))
        if(!changes.has(key))protectedIds.add(key)
    }
    // Compare the stored JSON, including private drafts, without returning it
    // to the requester. The owner write lock spans both reads and persistence.
    const ancestors=async()=> (await query('SELECT id,revision,state FROM climbing.records WHERE id=ANY($1::text[]) ORDER BY id',
      [[...protectedIds]])).rows
    if(independent){
      // Check the installed reader for a status decision. The list of
      // authorized sectors alone says nothing about navigation.
      if(p.plan.context?.parkingScopes&&Object.hasOwn(p.edits[0].value,'status')){
        const {parkingStartBlocked}=await import('../dist/climbing/walk-state.js')
        const tags=changes.get(ids[0]).record.spatial.evidenceIds
        assert(typeof parkingStartBlocked==='function'&&
          parkingStartBlocked(tags)===(p.edits[0].value.status!=='OPEN'),
          'Shared parking reader release missing or status projection mismatch')
      }
      const decision=p.edits[0].value.withholdPassages
      if(decision?.areaId||decision?.sectorId&&p.edits[0].value.passageSource){
        // A newly pinned importer must never write through a pre-AREA owner.
        // Verify the installed reader against the actual candidate in both
        // rehearsal and publication, before persisting any changes.
        const {projectPassages}=await import('../dist/climbing/access-text.js')
        const r=changes.get(ids[0]).record
        const target=decision.areaId?r:graph.get(decision.sectorId).record
        const reading=projectPassages(r.id,target.id,target.description,r.information.accessRules,sha)
        const hidden=new Set(decision.paragraphs)
        const current=target.description.split(/\r?\n[ \t\r\n]*\n/u).filter((_,i)=>!hidden.has(i)).join('\n\n')
        assert.deepEqual(reading,{[decision.areaId?'area':'sector']:target.id,conflict:false,current},
          'Passage reader release missing or projection mismatch')
      }
      for(const ref of histories.get('accessScope').dependencies)protectedIds.add(ref.id)
      protectedIds.add(histories.get('accessScope').id)
      protectedIds.delete(ids[0])
      assert.deepEqual(await store.normalizeAliases(client,changes.get(ids[0])),changes.get(ids[0]),'Alias drift')
    }
    if(overlay){
      for(const ref of histories.get('accessScope').dependencies)protectedIds.add(ref.id)
      if(!changes.has(overlay.id))protectedIds.add(overlay.id)
      for(const next of changes.values())assert.deepEqual(await store.normalizeAliases(client,next),next,'Alias drift')
    }
    const protectedBefore=reviewing||independent||overlay?await ancestors():[]
    assert.equal(protectedBefore.length,protectedIds.size,'Missing review ancestor')
    if(tree||formation){
      ids=[...changes.keys()].sort()
      beforeAliases=await aliases()
      for(const next of changes.values())assert.deepEqual(await store.normalizeAliases(client,next),next,'Alias resolution changed')
    }
    const adopted=new Map()
    if(tree&&p.edits[0].value.mode==='alias'){
      const {alias}=p.edits[0].value
      assert.equal((await query('SELECT 1 FROM climbing.aliases WHERE alias=$1 OR record_id=$1',[alias])).rowCount,0,
        'Place alias already in use')
      adopted.set(alias,ids[0])
    }
    const expected=ids.map(id=>JSON.parse(JSON.stringify(changes.get(id))))
    // Refresh actions describe the store's own dependency events. Never
    // manufacture one. The complete result must match the signed projection.
    if(repair)omitRefresh(changes,p)
    // Alias-only requests use the store's normal identity adoption path.
    // No geometry or membership decision can accompany one. Reject any
    // additional grouping, adoption or dependent write in the same transaction.
    const aliasOnly=adopted.size===1
    await store.persistGraph(client,{id:actor,decisionId:grant.id},p.request,graph,changes,adopted,reviewing?'ACCEPT_REVIEW':'EDIT',p.request,
      decline||p.plan.subject==='climbPlate'||independent||segments||spatial||p.plan.subject==='administrative'||(p.plan.subject==='sourceMapSpread'&&['mapPresentation','artwork','initialPurpose'].some(key=>Object.hasOwn(p.edits[0].value,key)))||
      (tree&&!aliasOnly)||formation||fixture)
    if(proofs.length){
      const {ApproachEvidenceLedger}=await import('../services/climbing-api/dist/approach-ledger.js')
      await ApproachEvidenceLedger.markReferenced(client,proofs,p.request)
    }
    if(reviewing){
      assert.deepEqual([...changes.keys()].sort(),ids,'Unexpected dependent review write')
      assert(core.canonicalValue(await ancestors())===core.canonicalValue(protectedBefore),'Protected ancestor changed')
    }
    if(independent||overlay){
      assert.deepEqual([...changes.keys()].sort(),ids,'Unexpected dependent write')
      assert.deepEqual(await ancestors(),protectedBefore,'Access dependency changed')
    }
    for(const [id,revision,r] of accepted){
      assert(r&&grant.permission===reviewPermission,'Missing signed review authority')
      await query(`INSERT INTO climbing.review_receipts(record_id,revision,request_id,actor_id,contribution_key,fields)
        VALUES($1,$2,$3,$4,$5,$6::jsonb)`,[id,revision,r.requestId,actor,r.contributionKey,JSON.stringify(r.fields)])
    }
    if(repair||tree||formation){
      const actualAliases=await aliases()
      if(aliasOnly){
        const {alias}=p.edits[0].value
        assert.deepEqual([...adopted],[[alias,ids[0]]],'Unexpected alias adoption')
        assert.deepEqual(actualAliases.filter(a=>a.alias===alias),[{alias,record_id:ids[0]}])
        assert.deepEqual(actualAliases.filter(a=>a.alias!==alias),beforeAliases,'Unexpected alias change')
      }else assert.deepEqual(actualAliases,beforeAliases,'Unexpected alias change')
      assert.deepEqual([...changes.keys()].sort(),ids,'Unexpected dependent write, include the full closure')
    }
    if(fixture){
      assert.deepEqual([...changes.keys()].sort(),ids,'Unexpected fixture dependent write')
      assert.equal((await query("SELECT 1 FROM climbing.records WHERE id=ANY($1::text[]) AND (state#>>'{record,stage}'<>'ARCHIVED' OR cardinality(climbing.record_audiences(id))<>0)",[ids])).rowCount,0)
    }
    const actual=(await query('SELECT record_id,state,actor,decision_id FROM climbing.changes WHERE mutation_id=$1 ORDER BY record_id',[p.request])).rows
    assert.deepEqual(actual,ids.map((record_id,i)=>({record_id,state:expected[i],actor,decision_id:grant.id})))
    const after=sha(JSON.stringify(sorted(expected)))
    const response={id:p.request,idempotencyKey:p.request,complete:true,payloadSha256:hash,actions:p.plan.actions,
      review:p.review,sectorId:p.plan.sectorId,...disposition(p)}
    await query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
      [actor,p.request,hash,JSON.stringify(response),JSON.stringify({grant,p,after,dispositionProof})])
    await query('SET CONSTRAINTS ALL IMMEDIATE')
    if(decline){
      const id=ids[0],value=p.edits[0].value
      assert.deepEqual([...changes.keys()],[id],'Unexpected dependent disposition write')
      assert(isDeepStrictEqual(await declineScope(),evidence.get(id).scope),'Protected dependency or active state changed')
      const stored=await query('SELECT state FROM climbing.records WHERE id=$1',[id])
      assert(stored.rowCount===1&&isDeepStrictEqual(stored.rows[0].state,expected[0])&&
        digestValue(stored.rows[0].state)===value.after,'Unexpected stored disposition')
    }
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
