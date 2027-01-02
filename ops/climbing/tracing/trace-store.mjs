// The private owner writes only the media delta produced by editRecord.
// Keep the stored source, author and hierarchy snapshots byte-for-value,
// even if parsing an older record would normalize unrelated fields.
import assert from 'node:assert/strict'

// Build the exclusion set before any comparison images leave the owner.
// A provider may expose a suppressed asset only in its immutable snapshot.
// Use all versions of restricted identities, including retained corrections.
export function protectedMedia(states){
  const ids=new Set(),hashes=new Set(),media=[]
  for(const s of states){
    for(const id of s.suppressedMediaIds??[])ids.add(id)
    media.push(...s.record.media,...(s.corrections.media??[]))
    for(const provider of s.providerMedia??[])media.push(...provider.media)
  }
  for(const m of media)if(m.visibility&&m.visibility!=='PUBLIC')ids.add(m.id)
  for(const m of media)if(ids.has(m.id)){
    if(m.assetId)ids.add(m.assetId)
    if(m.sha256)hashes.add(m.sha256)
  }
  return (id,asset,sha)=>ids.has(id)||ids.has(asset)||hashes.has(sha)
}

// Keep the diagnostic and publication predicates identical. Only a fixed
// code and public binding identity leave this adapter, never a draft.
function unavailable(state){
  if(!state)return 'missing'
  const r=state.record
  if(r.visibility!=='PUBLIC')return 'notPublic'
  if(r.stage==='ARCHIVED')return 'archived'
  if(state.reviewHold)return 'reviewHold'
  if(r.review==='PENDING')return 'pendingReview'
  if(r.obsolete)return 'obsolete'
  for(const field of ['pendingUpdate','pendingCorrections','pendingCompletion','routeHistory']){
    if(state[field])return field
  }
  return null
}
export const publicRecord=state=>!unavailable(state)
export const original=m=>m.provider==='CATALOG'&&m.kind==='PHOTO'&&m.status==='READY'&&!m.documentaryPhoto&&!m.preparation&&
  !m.publication&&!m.imageView&&(!m.visibility||m.visibility==='PUBLIC')&&m.problemIds.length&&
  ['guide-photo:'+m.sha256,'guide-plate:'+m.sha256].includes(m.id)
export const published=(r,sha)=>r.media.some(m=>m.status==='READY'&&m.publication?.originalSha256===sha)

export function sourceBlocker(source,states,protectedAsset,edition,hash){
  const {parent,climbs,photo,asset,origin}=source
  const ids=climbs.map(m=>m.id)
  const stop=(error,code,subject,state)=>{
    const blocker={code,subject}
    if(state?.record.visibility==='PUBLIC'){
      blocker.id=state.record.id
      blocker.revision=state.record.revision
    }
    return {error,blocker}
  }
  if(protectedAsset(origin,asset,photo))return stop('protected source','protectedSource','source')
  if(edition&&protectedAsset('guide-frame:'+edition.trace.clean,edition.receipt.assetId,edition.trace.clean))
    return stop('protected frame','protectedFrame','frame')
  for(const key of new Set([parent,...climbs.map(m=>m.parent??parent)])){
    const holder=states.get(key),reason=unavailable(holder)
    if(reason)return stop('inactive formation',reason,'holder',holder)
    if(!['CLIFF','BOULDER','SECTOR'].includes(holder.record.kind))
      return stop('inactive formation','holderKind','holder',holder)
    if(holder.createdByHuman)return stop('protected holder','humanCreated','holder',holder)
    if(published(holder.record,photo))return stop('source already published','published','holder',holder)
  }
  for(const claim of climbs){
    const state=states.get(claim.id),r=state?.record
    const reason=unavailable(state)
    if(reason)return stop('stale climb binding',reason,'climb',state)
    if(r.parentId!==(claim.parent??parent)||!['PROBLEM','ROUTE','PITCH'].includes(r.kind)||r.kind!==claim.kind||
      r.revision!==claim.revision||r.name!==claim.name||r.printedLabel!==claim.label||!claim.label||published(r,photo))
      return stop('stale climb binding','climbBinding','climb',state)
    const m=r.media.find(m=>original(m)&&m.id===origin&&m.sha256===photo&&m.assetId===asset)
    if(!m||hash(m.problemIds)!==hash(claim.members??ids))return stop('stale photograph binding','photoBinding','climb',state)
    if(state.createdByHuman||state.suppressedMediaIds?.includes(origin))
      return stop('protected source',state.createdByHuman?'humanCreated':'protectedSource','climb',state)
  }
  return null
}

function correctionBase(raw){
  if(raw.corrections.media)return raw.corrections.media
  // Provider-owned versions stay in the provider snapshot. The first
  // correction needs only the independent existing media and new frame.
  const managed=new Set(raw.providerMedia?.flatMap(p=>p.assetIds))
  return raw.record.media.filter(m=>!managed.has(m.id))
}

export function frameState(raw,next,frameId){
  const before=raw.record,after=next.record
  assert.equal(after.id,before.id)
  assert.equal(after.revision,before.revision+1)
  const frame=after.media.find(m=>m.id===frameId)
  assert.ok(frame&&frame.id==='guide-frame:'+frame.sha256&&frame.kind==='PHOTO'&&
    frame.provider==='CATALOG'&&frame.status==='READY'&&!frame.visibility&&!frame.documentaryPhoto)
  const others=before.media.filter(m=>m.id!==frameId)
  assert.deepEqual(after.media.filter(m=>m.id!==frameId).map(m=>m.id),others.map(m=>m.id))
  assert.equal(after.media.length,others.length+1)
  let i=0
  const media=after.media.map(m=>m.id===frameId?frame:others[i++])
  const record={...before,revision:after.revision,media}
  if(before.presentation){
    const order=after.presentation.mediaOrder
    assert.deepEqual(order.filter(id=>id!==frameId),before.presentation.mediaOrder.filter(id=>id!==frameId))
    record.presentation={...before.presentation,mediaOrder:order}
  }
  // editRecord resolves the live provider snapshot. Never copy those
  // resolved versions over saved visibility choices or other corrections.
  assert.deepEqual(next.suppressedMediaIds??[],raw.suppressedMediaIds??[])
  const existing=correctionBase(raw)
  const corrected=existing.some(m=>m.id===frameId)?
    existing.map(m=>m.id===frameId?frame:m):[...existing,frame]
  return {...raw,record,corrections:{...raw.corrections,media:corrected}}
}

// Only this operation can request authorization for a single public frame.
// The sealed edit is built from the locked snapshot. It must leave the
// existing gallery and every other correction intact. General edits still
// require authorization for their complete replacement media list.
export async function authorizeFrames(client,store,writer,updates,trace){
  assert.equal(writer.id,'service:rockexplorer:guide-trace')
  assert.deepEqual(writer.scope,['PUBLIC'])
  const id='guide-frame:'+trace.clean
  const subjects=new Set(trace.lines.map(l=>l.climbId))
  const changes=updates.map(({raw,state})=>{
    const {record}=state
    subjects.add(record.id)
    // Reconstruct from the original persisted state, so no additional
    // change can ride along with authorization of the new public frame.
    assert.deepEqual(state,frameState(raw,state,id))
    const frame=record.media.find(m=>m.id===id)
    assert.ok(frame&&frame.versionId===trace.version&&frame.sha256===trace.clean&&!frame.visibility)
    assert.deepEqual(frame.problemIds,trace.lines.map(l=>l.climbId))
    assert.deepEqual(state.corrections.media.filter(m=>m.id===id),[frame])
    return {...record,media:[frame]}
  })
  const visible=await client.query(`SELECT id FROM climbing.records WHERE id=ANY($1::text[])
    AND climbing.record_audiences(id) && ARRAY['PUBLIC']::text[]`,[[...subjects]])
  if(visible.rowCount!==subjects.size)throw Error('Record unavailable')
  await store.authorizeWrite(client,writer,changes)
}

// A frame adds projection references to existing climbs, never structural
// references, aliases or audience changes. The owner's triggers update the
// projection links. Only the holders require a change event. The advisory
// write lock and mutation receipt belong to the enclosing transaction.
export async function persistFrames(client,writer,mutation,updates){
  for(const {raw,state} of updates){
    const result=await client.query(`WITH saved AS (
      UPDATE climbing.records SET revision=revision+1,state=$3::jsonb,updated_at=clock_timestamp()
      WHERE id=$1 AND revision=$2 AND state=$4::jsonb RETURNING id,revision,state
    ) INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
      SELECT id,revision,'MEDIA',$5,$6,$7,state FROM saved`,
    [raw.record.id,raw.record.revision,JSON.stringify(state),JSON.stringify(raw),writer.id,writer.decisionId,mutation])
    assert.equal(result.rowCount,1,'stale holder during trace publication')
  }
}

// Use Explorer's public record projection and item resolver for the holders,
// members and their ancestor chains. Only the requested signed traces are
// needed to prove that these exact originals and frames are visible.
export async function traceIndex(client,store,packets,actor,{hash,ClimbingExplorerIndex,ClimbingRecordSchema}){
  const subjects=new Set(),editions=new Map()
  for(const {source,edition} of packets){
    subjects.add(source.parent)
    for(const climb of source.climbs){
      subjects.add(climb.id)
      if(climb.parent)subjects.add(climb.parent)
    }
    editions.set(edition.trace.version,edition)
  }
  assert.equal(editions.size,packets.length)
  const {rows}=await client.query(`WITH RECURSIVE context(id) AS (
    SELECT unnest($1::text[])
    UNION SELECT r.state#>>'{record,parentId}' FROM context c JOIN climbing.records r ON r.id=c.id
      WHERE r.state#>>'{record,parentId}' IS NOT NULL
    ) SELECT r.state->'record' record,r.state->'documentaryPhotos' documentary,r.updated_at
      FROM context c JOIN climbing.records r ON r.id=c.id
      WHERE climbing.record_audiences(r.id) && ARRAY['PUBLIC']::text[] ORDER BY r.id COLLATE "C"`,[[...subjects]])
  const projected=await store.readProjection(rows.map(row=>ClimbingRecordSchema.parse(row.record)),['PUBLIC'],false,client,false)
  const decisions=await client.query(`SELECT mutation_id,request,request_sha256 FROM climbing.mutations
    WHERE actor=$1 AND mutation_id=ANY($2::uuid[]) AND request->>'operation'='PUBLISH_OWNER_TRACE'`,
  [actor,[...editions.keys()]])
  assert.equal(decisions.rows.length,editions.size,'missing owner trace')
  const traces=new Map(),approved=[]
  for(const {mutation_id,request,request_sha256} of decisions.rows){
    assert.equal(hash(request),request_sha256)
    assert.deepEqual(request.edition,editions.get(mutation_id))
    const {trace,receipt,inspection}=request.edition
    assert.ok(trace.version===mutation_id&&inspection.decision==='approve'&&inspection.original===trace.original&&
      inspection.clean===trace.clean&&receipt.sha256===trace.clean&&inspection.render===trace.render)
    approved.push(request)
  }
  const links=await store.traceRevisionLinks(client,projected,approved.map(r=>r.edition.trace))
  for(const {parents,edition:{trace,receipt}} of approved){
    for(const id of parents)traces.set(id,[...traces.get(id)??[],{...trace,backgroundId:receipt.assetId,revisionLinks:links.get(trace.version)}])
  }
  return new ClimbingExplorerIndex(projected.map((record,i)=>({record,documentaryPhotos:rows[i].documentary??undefined,
    updatedAt:new Date(rows[i].updated_at).toISOString(),ownerTraces:traces.get(record.id)??[]})),new Map(),'trace')
}
