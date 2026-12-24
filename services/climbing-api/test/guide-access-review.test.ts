import {it} from 'vitest';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {RecordState} from '../../../src/climbing/record-state.js';
import {AccessPages,accessBinding,confirmedGuideAccess,ACCESS_REVIEW_OPERATION} from '../src/guide-access-review.js';
import {canonicalHash} from '../src/canonical-hash.js';

const [area,sector,parking,walk,src,subject]=Array.from({length:6},()=>randomUUID()) as [string,string,string,string,string,string];
const hash='f'.repeat(64),pages=AccessPages.parse([{source:hash,page:6,job:hash,readings:[hash,'b'.repeat(64)],extract:hash}]);
function fixture(id=walk){
  const sources=[{sourceId:src,subjectId:subject}],spatial={point:{coordinates:[-9,38]}};
  const states=new Map<string,RecordState>();
  for(const record of [
    {id:area,kind:'AREA'},{id:sector,kind:'SECTOR',parentId:area},
    {id:parking,kind:'PARKING',parentId:area,sectorIds:[sector],spatial},
    {id:walk,kind:'APPROACH',parentId:area,sectorId:sector,parkingId:parking,spatial:{},sourceAccess:{minutes:12}}
  ]){
    const fields={visibility:'PUBLIC',name:record.kind,description:'From the car park follow the path.',sources,segmentIds:[],...record};
    const key=record.id===parking?'climbing_ingest:'+src+':'+subject:'source_access:old';
    states.set(record.id,{record:structuredClone(fields),contributions:[{key,fields}],corrections:{}} as unknown as RecordState);
  }
  const binding=accessBinding(states,id,src,subject,pages);
  assert.ok(binding);
  const request={operation:ACCESS_REVIEW_OPERATION,reviews:[{id,src,subject,pages:structuredClone(pages),binding}]};
  const digest=canonicalHash(request);
  return {states,request,check:()=>confirmedGuideAccess(states,request,digest)};
}

it('confirms just the reviewed note across warning and revision changes',()=>{
  const {states,check}=fixture();
  assert.deepEqual(check(),new Set([walk]));
  Object.assign(states.get(walk)!.record,{revision:5,obsolete:{reason:'LEGACY_PIPELINE'}});
  assert.deepEqual(check(),new Set([walk]));
  assert.equal(accessBinding(states,walk,src,randomUUID(),pages),null);
});
it('rejects altered receipts, different pages, producer notices and stale links or estimates',()=>{
  const {states,request,check}=fixture();
  request.reviews[0]!.pages[0]!.page++;
  assert.equal(check().size,0);
  assert.equal(confirmedGuideAccess(states,request,canonicalHash(request)).size,0);
  for(const [key,patch] of [[walk,{description:'Elsewhere'}],[walk,{sourceAccess:{minutes:20}}],
    [walk,{line:[[1,2],[3,4]]}],[walk,{obsolete:{reason:'PRODUCER_UPDATE'}}],[sector,{name:'Elsewhere'}],
    [parking,{sectorIds:[]}],[parking,{spatial:{point:null}}],[area,{stage:'ARCHIVED'}]] as const){
    const copy=fixture();
    Object.assign(copy.states.get(key)!.record,patch);
    assert.equal(copy.check().size,0);
  }
  const copy=fixture();
  copy.states.get(walk)!.contributions[0]!.withdrawn=true;
  assert.equal(copy.check().size,0);
});
it('checks parking separately, requiring the original point and all sectors',()=>{
  const {states,check}=fixture(parking);
  assert.deepEqual(check(),new Set([parking]));
  states.get(sector)!.reviewHold={requestId:randomUUID()};
  assert.equal(check().size,0);
  const copy=fixture(parking);
  Object.assign(copy.states.get(parking)!.record,{spatial:{point:{coordinates:[-8,38]}}});
  assert.equal(accessBinding(copy.states,parking,src,subject,pages),null);
});
it('uses only published area identity through a pending description, never a proposed rename',()=>{
  const {states,check}=fixture();
  const a=states.get(area)!;
  const contribution=structuredClone(a.contributions[0]!);
  contribution.fields.description='New unpublished text';
  a.pendingUpdate={requestId:randomUUID(),contribution};
  assert.deepEqual(check(),new Set([walk]));
  contribution.fields.name='Other place';
  assert.equal(check().size,0);
});
