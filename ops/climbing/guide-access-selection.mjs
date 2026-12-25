// One-time migration. Preserve every human walk and the transitive set of its
// segments, including the machine-generated terminal connectors.
import assert from 'node:assert/strict'
export const manual=[
 '2575d6be-35d9-44c8-ad97-96bb0ef4a671','89819ceb-d32f-47da-84b8-0b49210f7269',
 'ce310f78-3b96-4232-b7f5-7bae1f99e6e9','27d7c194-922e-4050-a29f-688aefd4d914',
 '7ec621da-f976-4c08-9e1d-bc240fd2e6f1','866fb495-3db4-40fb-a845-37830e029e54'
].sort()
// Individually examined detached segments. Never sweep all unused paths.
export const remnants=[
 '313ba7a6-2a35-5bf7-a942-b048506f6f54','928780fd-7271-5bf0-a1c1-c8f1dc213391',
 '90f0127f-4833-5933-a260-11a8a736a012','e14ed695-76ba-5d5b-9816-78e084ccdcc8',
 '70fc0b7b-4f53-56d1-b131-9665921c0bc9','cc70f0f5-3d20-5f3f-9c62-45d3ff167725'
].sort()
export function selectAccess(states){
 const reasons=new Map(),protectedPaths=new Set(),used=new Set()
 for(const [id,s] of states){
  const r=s.record
  if(r.kind!=='APPROACH')continue
  if(!s.createdByHuman)reasons.set(id,'import')
  for(const seg of r.segmentIds){
   assert.equal(states.get(seg)?.record.kind,'PATH_SEGMENT',id)
   ;(s.createdByHuman?protectedPaths:used).add(seg)
  }
 }
 for(const id of used)if(!protectedPaths.has(id))reasons.set(id,'support')
 for(const id of remnants){
  if(!states.has(id))continue
  assert.equal(states.get(id).record.kind,'PATH_SEGMENT')
  assert.ok(!protectedPaths.has(id)&&!used.has(id),id)
  reasons.set(id,'remnant')
 }
 for(const [id,reason] of reasons){
  const s=states.get(id),r=s.record
  assert.ok(!s.createdByHuman&&!s.pendingUpdate&&!s.pendingCorrections&&!s.reviewHold&&!s.pendingCompletion&&
    !s.confirmations?.length&&r.review!=='PENDING'&&r.visibility==='PUBLIC'&&!r.media.length&&r.stage!=='ARCHIVED',id)
  const [a]=s.contributions
  assert.ok(s.contributions.length===1&&(
    a.key.startsWith('rocksuite:')||reason==='import'&&a.key.startsWith('source_access:'))||
    !s.contributions.length&&reason!=='import'&&s.derivations?.kind==='PATH_SEGMENT'&&r.name.endsWith(': approach end'),id)
 }
 return {reasons,protectedPaths}
}
