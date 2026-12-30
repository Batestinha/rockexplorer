// The private owner writes only the media delta produced by editRecord.
// Keep the stored source, author and hierarchy snapshots byte-for-value,
// even if parsing an older record would normalize unrelated fields.
import assert from 'node:assert/strict'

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
  return {...raw,record,corrections:{...raw.corrections,media:next.corrections.media}}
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
  const traces=new Map()
  for(const {mutation_id,request,request_sha256} of decisions.rows){
    assert.equal(hash(request),request_sha256)
    assert.deepEqual(request.edition,editions.get(mutation_id))
    const {trace,receipt,inspection}=request.edition
    assert.ok(trace.version===mutation_id&&inspection.decision==='approve'&&inspection.original===trace.original&&
      inspection.clean===trace.clean&&receipt.sha256===trace.clean&&inspection.render===trace.render)
    for(const id of request.parents)traces.set(id,[...traces.get(id)??[],{...trace,backgroundId:receipt.assetId}])
  }
  return new ClimbingExplorerIndex(projected.map((record,i)=>({record,documentaryPhotos:rows[i].documentary??undefined,
    updatedAt:new Date(rows[i].updated_at).toISOString(),ownerTraces:traces.get(record.id)??[]})),new Map(),'trace')
}
