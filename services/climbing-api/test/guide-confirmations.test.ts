import {it} from 'vitest';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {confirmedGuidePlaces,GuideProofs,reviewGuideChanges} from '../src/guide-confirmations.js';
import type {RecordState} from '../../../src/climbing/record-state.js';

const src=randomUUID(),subj=randomUUID(),rock=randomUUID(),sector=randomUUID(),climb=randomUUID();
const hash='7'.repeat(64),proofs=GuideProofs.parse([{src,subj,rock,sector,climb,source:hash,doc:randomUUID(),
  run:hash,job:hash,fact:hash,readings:[hash,hash],path:['boulder:a','problem:1'],page:'4',b:'Boulder A',s:'Site',n:'Test',label:'1',grade:'6c'}]);
function fixture(){
  const nodes=[{record:{id:rock,name:'Boulder A',kind:'BOULDER',revision:4,parentId:sector,sources:[{sourceId:src}],
    obsolete:{reason:'LEGACY_PIPELINE'}},contributions:[{key:'climbing_ingest:'+src+':rock'}],corrections:{description:'Local note'}},
    {record:{id:sector,name:'Site',kind:'SECTOR',sources:[{sourceId:src}]}},
    {record:{id:climb,name:'Test',kind:'PROBLEM',stage:'ARCHIVED',printedLabel:'1',parentId:rock},
     contributions:[{key:'climbing_ingest:'+src+':'+subj,withdrawn:true,fields:{name:'Test',parentId:rock,printedLabel:'1',grade:{value:'6c'}}}]}];
  return new Map(nodes.map(s=>[s.record.id,s as unknown as RecordState]));
}
it('binds only the live rock and sector, never its archived evidence or a changed identity',()=>{
  const graph=fixture();
  assert.deepEqual(confirmedGuidePlaces(graph,proofs),new Set([rock,sector]));
  assert.equal(confirmedGuidePlaces(graph,[{...proofs[0]!,grade:'6a'}]).size,0);
  assert.equal(confirmedGuidePlaces(graph,[{...proofs[0]!,subj:randomUUID()}]).size,0);
  graph.get(rock)!.record.parentId=randomUUID();
  assert.equal(confirmedGuidePlaces(graph,proofs).size,0);
});
it('refuses archived places, pending review and withdrawn rock evidence',()=>{
  for(const key of [rock,sector]){
    const graph=fixture(),node=graph.get(key)!;
    node.reviewHold={requestId:randomUUID()};
    assert.equal(confirmedGuidePlaces(graph,proofs).size,0);
    delete node.reviewHold;
    node.record.stage='ARCHIVED';
    assert.equal(confirmedGuidePlaces(graph,proofs).size,0);
  }
  const graph=fixture();
  graph.get(rock)!.contributions[0]!.withdrawn=true;
  assert.equal(confirmedGuidePlaces(graph,proofs).size,0);
});
it('previews a warning clear only and fails closed on edited fields or other changes',()=>{
  const graph=fixture(),before=graph.get(rock)!,after=structuredClone(before);
  delete after.record.obsolete;
  after.record.revision++;
  const changed=new Map([[rock,after]]);
  assert.equal(reviewGuideChanges(graph,proofs,changed).support.length,1);
  assert.throws(()=>reviewGuideChanges(graph,[],changed));
  after.corrections.description='Overwritten';
  assert.throws(()=>reviewGuideChanges(graph,proofs,changed));
  after.corrections=before.corrections;
  after.record.name='Not supported';
  assert.throws(()=>reviewGuideChanges(graph,proofs,changed));
});
