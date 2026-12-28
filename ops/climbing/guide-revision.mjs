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

function machine(state,p,revision){
  const r=state.record
  assert.equal(r.revision,revision)
  assert(state.createdByHuman===false&&!state.pendingUpdate&&!state.pendingCompletion&&!state.pendingCorrections&&
    !state.reviewHold&&!state.suppressedMediaIds?.length&&!state.confirmations?.length&&!r.obsolete&&
    r.stage==='DEVELOPMENT_ADVANCED'&&r.visibility==='PUBLIC'&&r.review!=='PENDING','Protected record')
  for(const vote of [r.ratings?.quality,r.ratings?.grade])assert(!vote?.voters&&!vote?.everEstablished)
  assert(r.sources.length===1&&r.sources[0].guide===p.guide&&r.sources[0].sourceId===p.sourceId)
  assert(state.contributions.length===1&&state.contributions[0].key==='guide_index:'+r.id&&!state.contributions[0].withdrawn)
  if(p.plan.subject==='access'){
    assert(r.kind==='SECTOR'&&r.id===p.plan.sectorId)
  }else{
    assert(['PROBLEM','ROUTE','CLIFF','BOULDER'].includes(r.kind))
    assert.equal(r.climb?.sectorId??r.parentId,p.plan.sectorId)
  }
  return r
}

export function revise(graph,p,core){
  const changed=new Map(),sector=graph.get(p.plan.sectorId).record
  assert(sector.kind==='SECTOR'&&sector.stage!=='ARCHIVED'&&!sector.obsolete&&sector.visibility==='PUBLIC')
  const targets=new Set(p.plan.actions.map(a=>a.recordId))
  for(const [i,a] of p.plan.actions.entries()){
    const item=p.edits[i],state=graph.get(a.recordId),r=machine(state,p,a.revision)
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
      const other=machine(graph.get(replacement),p,revision)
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
      }else if(field==='formation'){
        assert(p.plan.subject==='geography'&&r.kind==='BOULDER'&&a.decision==='enrich')
        assert(!r.media.length&&!state.providerMedia?.length&&!state.corrections?.media)
        const {sectorRevision,panels,estimate}=value
        assert.deepEqual(value,{sectorRevision,panels,estimate})
        assert(Number.isSafeInteger(sectorRevision)&&sector.revision===sectorRevision)
        assert(Array.isArray(panels)&&panels.length>0&&panels.length<=32)
        const children=new Set(),photos=new Set()
        const media=panels.map(({hash,members})=>{
          assert(hex(hash)&&!photos.has(hash)&&members.length>0&&members.length<=64)
          photos.add(hash)
          let image
          for(const {id,revision,number} of members){
            assert(uuid(id)&&Number.isSafeInteger(revision)&&!children.has(id))
            children.add(id)
            const line=graph.get(id),c=line.record
            assert(c.revision===revision&&c.kind==='PROBLEM'&&c.parentId===r.id&&c.climb?.rockId===r.id&&
              c.climb.sectorId===sector.id&&c.printedLabel===number&&number&&c.visibility==='PUBLIC'&&
              c.review!=='PENDING'&&c.stage==='DEVELOPMENT_ADVANCED'&&!c.obsolete&&!line.pendingUpdate&&
              !line.reviewHold&&!line.pendingCorrections&&!line.suppressedMediaIds?.length&&!c.climb.drawings?.length)
            assert(c.sources.some(s=>s.guide===p.guide&&s.sourceId===p.sourceId))
            assert.equal(c.media.length,1)
            const m=c.media[0]
            assert(m.kind==='PHOTO'&&m.provider==='CATALOG'&&m.status==='READY'&&m.sha256===hash&&
              m.id==='guide-photo:'+hash&&!m.presentation&&!m.publication&&!m.documentaryPhoto&&!m.imageView&&!m.preparation)
            assert.deepEqual(m.problemIds,members.map(x=>x.id))
            if(image)assert.deepEqual(image,m)
            image=m
          }
          return image
        })
        for(const {record:t} of graph.values())if(t.parentId===r.id&&t.kind==='PROBLEM'&&t.stage!=='ARCHIVED')assert(children.has(t.id))
        patch={media}
        if(estimate){
          const {point,uncertaintyMetres}=estimate
          assert.deepEqual(estimate,{point,uncertaintyMetres})
          assert(!r.spatial.point&&!r.spatial.footprint&&!r.spatial.measurement&&!r.spatial.evidenceIds.length&&!state.corrections?.spatial)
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
      next=core.editRecord(state,{expectedRevision:r.revision,mutationId:p.request,patch,reset:[]})
    }
    assert.deepEqual(next.record,{...r,...patch,revision:r.revision+1})
    assert.deepEqual(next.contributions,state.contributions)
    changed.set(r.id,next)
  }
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
    const guard=ids.concat(p.edits.flatMap(x=>x.replacement?[x.replacement]:[]))
    const blocked=await query(`SELECT 1 FROM climbing.records r WHERE r.id=ANY($1::text[]) AND (
      EXISTS(SELECT FROM climbing.changes c WHERE c.record_id=r.id AND c.actor NOT LIKE 'service:%')
      OR EXISTS(SELECT FROM climbing.climb_heads h WHERE h.operation='UPSERT' AND
        (h.climb_id=r.id OR h.context_ids @> ARRAY[r.id]::text[]))
      OR EXISTS(SELECT FROM climbing.aliases a WHERE a.alias<>a.record_id AND (a.record_id=r.id OR a.alias=r.id))) LIMIT 1`,[guard])
    assert(!blocked.rowCount,'Protected history')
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
