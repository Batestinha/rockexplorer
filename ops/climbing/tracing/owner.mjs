// RockExplorer private adapter. No reader, model or provider can issue an edit through this interface.
import {readFileSync as read} from 'node:fs'
import assert from 'node:assert/strict'
import pg from 'pg'
import {ClimbingExplorerIndex} from '../dist/climbing/explorer.js'
import {ClimbingRecordSchema} from '../dist/climbing/model.js'
import {authorizeFrames,protectedMedia,frameState,persistFrames,traceIndex} from './trace-store.mjs'
import {ClimbingStore} from '../services/climbing-api/dist/store.js'
import {canonicalHash as hash} from '../services/climbing-api/dist/canonical-hash.js'
import {editRecord,RecordStateSchema,resolveRecordState} from '../dist/climbing/record-state.js'

const actor='service:rockexplorer:guide-trace'
const pool=new pg.Pool({connectionString:read('/run/secrets/api-database-url','utf8').trim(),max:2,
  options:'-c statement_timeout=32000 -c lock_timeout=3000 -c jit=off'})
const store=new ClimbingStore(pool)
const input=JSON.parse(read(0,'utf8'))
const {action,cursor,batch}=input
const packets=batch??[input]
if(batch!==undefined){
  assert.ok(['rehearse','apply','verify'].includes(action))
  assert.ok(Array.isArray(batch)&&batch.length>0&&batch.length<=4)
  const occupied=new Set()
  for(const {source} of packets){
    const members=new Set([source.parent,...source.climbs.flatMap(l=>[l.id,l.parent??source.parent])])
    for(const k of members){
      assert.ok(!occupied.has(k),'overlapping publication subjects')
      occupied.add(k)
    }
  }
}
const c=await pool.connect()
const scopedIndex=()=>traceIndex(c,store,packets,actor,{hash,ClimbingExplorerIndex,ClimbingRecordSchema})
const writable=new Set(['apply','rehearse']).has(action)
const snapshot=async ids=>(await c.query('SELECT id,state FROM climbing.records WHERE id=ANY($1::text[])',[ids])).rows
const publicRecord=s=>s.record.visibility==='PUBLIC'&&s.record.stage!=='ARCHIVED'&&s.record.review!=='PENDING'&&
  !s.record.obsolete&&!s.reviewHold&&!s.pendingUpdate&&!s.pendingCorrections&&!s.pendingCompletion&&!s.routeHistory
const original=m=>m.provider==='CATALOG'&&m.kind==='PHOTO'&&m.status==='READY'&&!m.documentaryPhoto&&!m.preparation&&
  !m.publication&&!m.imageView&&(!m.visibility||m.visibility==='PUBLIC')&&m.problemIds.length&&
  ['guide-photo:'+m.sha256,'guide-plate:'+m.sha256].includes(m.id)
const published=(r,sha)=>r.media.some(m=>m.status==='READY'&&m.publication?.originalSha256===sha)

async function inventory(){
  // Initial bootstrap only. Later polls are bounded by the ordered owner log.
  const changes=cursor==null?[]:(await c.query('SELECT sequence,record_id FROM climbing.changes WHERE sequence>$1 ORDER BY sequence LIMIT 1500',[cursor])).rows
  const through=cursor==null?Number((await c.query('SELECT coalesce(max(sequence),0) n FROM climbing.changes')).rows[0].n):
    Number(changes.at(-1)?.sequence??cursor)
  const ids=[...new Set(changes.map(r=>r.record_id))]
  if(cursor!=null&&!ids.length)return {through,ids,rows:[]}
  const rows=(await c.query(`SELECT id,state->'record' r FROM climbing.records
    WHERE ${cursor==null?'':'id=ANY($1::text[]) AND '}state#>>'{record,visibility}'='PUBLIC'
      AND state#>>'{record,stage}'<>'ARCHIVED' AND state#>>'{record,review}' IS DISTINCT FROM 'PENDING'
      AND NOT state ?| array['reviewHold','pendingCorrections','pendingUpdate','pendingCompletion','routeHistory']
      AND state#>>'{record,obsolete,reason}' IS NULL AND state#>>'{record,kind}' IN ('PROBLEM','ROUTE','PITCH')
      AND EXISTS(SELECT FROM jsonb_array_elements(state#>'{record,media}') m
       WHERE m->>'id' IN ('guide-photo:'||(m->>'sha256'),'guide-plate:'||(m->>'sha256')))`,cursor==null?[]:[ids])).rows
  return {through,ids,rows:rows.flatMap(({r})=>r.media.filter(original).filter(m=>!published(r,m.sha256)).map(m=>({
    id:r.id,parent:r.parentId,kind:r.kind,revision:r.revision,name:r.name,label:r.printedLabel,
    sha:m.sha256,origin:m.id,asset:m.assetId,members:m.problemIds,
    compare:r.media.some(v=>v.status==='READY'&&v.provider==='CATALOG'&&v.preparation&&!v.documentaryPhoto)})))}
}

async function run({source,edition,expected}){
  if(action==='scan')return inventory()
  const {parent,climbs,photo,asset,origin}=source
  const ids=climbs.map(m=>m.id)
  assert.ok(ids.length&&ids.length<=256&&new Set(ids).size===ids.length&&!ids.includes(parent))
  const parents=[...new Set([parent,...climbs.map(m=>m.parent??parent)])]
  const keys=[...parents,...ids]
  const raw=new Map((await snapshot(keys)).map(({id,state})=>[id,state]))
  const states=new Map([...raw].map(([id,state])=>[id,RecordStateSchema.parse(state)]))
  const protectedAsset=protectedMedia(raw.values())
  if(protectedAsset(origin,asset,photo))throw Error('protected source')
  if(edition&&protectedAsset('guide-frame:'+edition.trace.clean,edition.receipt.assetId,edition.trace.clean))
    throw Error('protected frame')
  for(const key of parents){
    const holder=states.get(key)
    if(!holder||!publicRecord(holder)||!['CLIFF','BOULDER','SECTOR'].includes(holder.record.kind))throw Error('inactive formation')
    if(holder.createdByHuman)throw Error('protected holder')
    if(published(holder.record,photo))throw Error('source already published')
  }
  for(const claim of climbs){
    const state=states.get(claim.id),r=state?.record
    if(!state||!publicRecord(state)||r.parentId!==(claim.parent??parent)||!['PROBLEM','ROUTE','PITCH'].includes(r.kind)||r.kind!==claim.kind||r.revision!==claim.revision||
      r.name!==claim.name||r.printedLabel!==claim.label||!claim.label||published(r,photo))
      throw Error('stale climb binding')
    const m=r.media.find(m=>original(m)&&m.id===origin&&m.sha256===photo&&m.assetId===asset)
    if(!m||hash(m.problemIds)!==hash(claim.members??ids))throw Error('stale photograph binding')
    if(state.createdByHuman||state.suppressedMediaIds?.includes(origin))throw Error('protected source')
  }
  // Shared climb IDs only nominate comparisons. A second photograph can
  // show the exact same climbs. Only a visual decision can consolidate it.
  const media=[...states.values()].flatMap(s=>s.record.media).filter(m=>m.status==='READY'&&
    (!m.visibility||m.visibility==='PUBLIC')&&!m.documentaryPhoto&&!protectedAsset(m.id,m.assetId,m.sha256))
  const photos=media.filter(m=>m.kind==='PHOTO'&&m.provider==='CATALOG')
  const candidates=new Map()
  // Older full-page publications live on the sector, while their
  // marked originals and verified preparations live on member climbs.
  const sectors=[...new Set(parents.map(k=>states.get(k).record.parentId).filter(Boolean))]
  const inherited=(await snapshot(sectors)).flatMap(({state})=>publicRecord(state)?state.record.media:[])
  for(const m of [...media,...inherited]){
    if(m.status!=='READY'||m.visibility&&m.visibility!=='PUBLIC'||protectedAsset(m.id,m.assetId,m.sha256))continue
    const p=m.publication
    if(!p||m.kind!=='TOPO'||p.imageSha256!==m.sha256||p.revisionId!==m.versionId||
      !ids.every(id=>p.routes.some(line=>line.climbId===id)))continue
    for(const base of photos){
      if(base.sha256!==p.photoSha256||!base.preparation)continue
      const prior=photos.find(v=>v.sha256===base.preparation.originalSha256&&v.imageView?.role==='ORIGINAL')
      if(prior&&prior.sha256!==photo)candidates.set(p.imageSha256,{photo:prior.sha256,asset:prior.assetId,
        background:p.photoSha256,render:p.imageSha256,revision:p.revisionId})
    }
  }
  for(const m of photos){
    if(m.sha256!==photo&&original(m)&&climbs.every(c=>states.get(c.id).record.media.some(v=>
      original(v)&&v.assetId===m.assetId&&v.sha256===m.sha256&&v.problemIds.length===ids.length&&
      ids.every(id=>v.problemIds.includes(id)))))candidates.set(m.sha256,{photo:m.sha256,asset:m.assetId,origin:m.id})
  }
  if(action==='current')return {current:true,comparisons:[...candidates.values()]}
  const {receipt,trace,inspection}=edition
  const {receiptSha256,...fields}=receipt
  assert.equal(receiptSha256,hash(fields))
  assert.equal(receipt.contract,'rocksuite.photo-asset.receipt.v1')
  assert.equal(receipt.mimeType,'image/jpeg')
  assert.deepEqual(trace.equivalents??[],inspection.equivalents??[])
  for(const pair of trace.equivalents??[])assert.deepEqual(candidates.get(pair.render??pair.photo),pair)
  assert.equal(trace.parent,parent)
  assert.equal(trace.original,photo)
  assert.equal(trace.origin,origin)
  assert.equal(trace.asset,asset)
  assert.equal(trace.clean,receipt.sha256)
  assert.notEqual(trace.clean,photo)
  assert.deepEqual(trace.size,[receipt.width,receipt.height])
  assert.equal(inspection.decision,'approve')
  assert.equal(inspection.clean,trace.clean)
  assert.equal(inspection.original,photo)
  assert.equal(inspection.render,trace.render)
  assert.equal(trace.contract,'rockexplorer.trace.v2')
  assert.deepEqual(trace.lines.map(l=>[l.climbId,l.revision,l.label]),climbs.map(l=>[l.id,l.revision,l.label]))
  for(const [i,l] of trace.lines.entries()){
    assert.equal(l.parent,climbs[i].parent)
    assert.deepEqual(l.members,climbs[i].members)
  }
  const mutation=trace.version
  const existing=(await c.query('SELECT request,response FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor,mutation])).rows[0]
  if(existing){
    assert.deepEqual(existing.request.edition,edition)
    for(const key of parents)assert.ok(states.get(key).record.media.some(m=>m.id==='guide-frame:'+trace.clean&&m.versionId===mutation&&m.status==='READY'))
    return {committed:true,...existing.response}
  }
  if(action==='lookup')return {committed:false}
  assert.ok(['preview','rehearse','apply'].includes(action))
  const before=[],after=[],updates=[]
  for(const parent of parents){
    const holder=states.get(parent),rock=holder.record
    const id='guide-frame:'+trace.clean
    const media={id,assetId:receipt.assetId,versionId:mutation,kind:'PHOTO',status:'READY',provider:'CATALOG',
      problemIds:ids,revision:1,sha256:trace.clean,byteSize:receipt.byteSize,mimeType:receipt.mimeType,
      attribution:states.get(ids[0]).record.media.find(m=>m.id===origin).attribution??''}
    const previous=rock.media.find(m=>m.id===id)
    if(!previous&&holder.corrections.media?.some(m=>m.id===id))throw Error('protected frame')
    if(holder.providerMedia?.some(p=>p.assetIds.includes(id)))throw Error('protected frame')
    if(previous){
      // Reuse only an earlier version of this owner's exact same binding.
      const prior=(await c.query('SELECT request FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor,previous.versionId])).rows[0]?.request?.edition?.trace
      assert.ok(prior?.original===photo&&(prior.parent===parent||prior.lines.some(l=>l.parent===parent))&&prior.clean===trace.clean&&previous.status==='READY'&&!previous.visibility)
      media.revision=previous.revision+1
    }
    const patch={media:previous?rock.media.map(m=>m===previous?media:m):[...rock.media,media]}
    const next=editRecord(holder,{expectedRevision:rock.revision,mutationId:mutation,patch,reset:[]},[media])
    // Resolving old source contributions can materialize automatic
    // grouping during an unrelated media edit. A trace has no authority
    // over the holder's grouping, including its absence on legacy records.
    if(Object.hasOwn(rock,'grouping'))next.record.grouping=rock.grouping
    else delete next.record.grouping
    // The owner groups contributed media before managed provider media.
    // Prove the existing order and every unrelated field are unchanged.
    const withoutFrame=r=>({...r,media:r.media.filter(m=>m.id!==id),revision:rock.revision,
      ...(r.presentation?{presentation:{...r.presentation,mediaOrder:r.presentation.mediaOrder.filter(k=>k!==id)}}:{})})
    assert.equal(next.record.revision,rock.revision+1)
    assert.deepEqual(next.record.media.filter(m=>m.id===id),[media])
    assert.deepEqual(withoutFrame(next.record),withoutFrame(rock))
    assert.deepEqual(next.contributions,holder.contributions)
    assert.deepEqual(next.confirmations,holder.confirmations)
    const state=frameState(raw.get(parent),next,id)
    const resolved=RecordStateSchema.parse(state)
    assert.equal(hash(resolved.record),hash(next.record))
    // Prove the retained corrections still reproduce this exact gallery
    // when the owner next resolves the provider and source snapshots.
    const replay=resolveRecordState({...resolved,record:rock})
    assert.equal(hash(replay.media),hash(next.record.media))
    assert.deepEqual(replay.presentation,next.record.presentation)
    updates.push({raw:raw.get(parent),state})
    before.push(hash(holder))
    after.push(hash(resolved))
  }
  const request={operation:'PUBLISH_OWNER_TRACE',edition,parents,before,after}
  const seal=hash(request)
  const response={mutation,seal,parents,revisions:updates.map(({state})=>state.record.revision)}
  const writer={id:actor,decisionId:'guide-trace:'+seal,scope:['PUBLIC']}
  await authorizeFrames(c,store,writer,updates,trace)
  if(!writable)return response
  assert.equal(expected,seal)
  await persistFrames(c,writer,mutation,updates)
  await c.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
    [actor,mutation,seal,JSON.stringify(response),JSON.stringify(request)])
  const saved=new Map((await snapshot(parents)).map(r=>[r.id,r.state]))
  for(const [i,key] of parents.entries())assert.equal(hash(RecordStateSchema.parse(saved.get(key))),after[i])
  const changes=(await c.query('SELECT record_id FROM climbing.changes WHERE mutation_id=$1',[mutation])).rows
  assert.deepEqual(changes.map(r=>r.record_id).sort(),[...parents].sort())
  return response
}

function checkPages(index){
  return packets.map(({source,edition})=>{
    const pages=[...new Set([source.parent,...source.climbs.map(l=>l.parent??source.parent),...source.climbs.map(l=>l.id)])].map(k=>{
      const item=index.item(k),trace=edition.trace
      assert.ok(item?.details?.ownerTraces?.some(t=>t.version===trace.version&&t.clean===trace.clean&&t.original===trace.original))
      assert.ok([trace.clean,trace.original].every(h=>item.media.some(m=>m.sha256===h&&m.status==='READY')))
      return action==='view'?item:{id:k,revision:item.revision}
    })
    return {version:edition.trace.version,pages}
  })
}

try{
  if(action==='verify'||action==='view'){
    if(action==='verify')await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const results=checkPages(action==='view'?await store.explorer(['PUBLIC']):await scopedIndex())
    if(action==='verify')await c.query('ROLLBACK')
    console.log(JSON.stringify(batch?results:results[0]))
  }else{
    await c.query(writable?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    if(writable)await c.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))")
    const results=[]
    for(const packet of packets)results.push(await run(packet))
    if(writable){
      assert.ok(results.every(result=>!result.committed),'unexpected replay during publication')
      checkPages(await scopedIndex())
    }
    await c.query(action==='apply'?'COMMIT':'ROLLBACK')
    console.log(JSON.stringify(batch?results:results[0]))
  }
}catch(e){
  await c.query('ROLLBACK').catch(()=>{})
  console.error(String(e).slice(0,320),e.stack?.split('\n').filter(l=>l.includes(' at ')).slice(0,3))
  process.exitCode=1
}finally{c.release();await pool.end()}
