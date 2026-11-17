import {describe,it,expect} from 'vitest';
import {canOverlaySourcePhoto} from '../src/climbing/topo-display.js';
const id='10000000-0000-4000-8000-000000000001',sha='a'.repeat(64);
const proof={schemaVersion:1,owner:'ROCKINGEST',recipe:'topo-cleanup-v1',sourceId:id,sourceDocumentId:id,
 originalSha256:'b'.repeat(64),outputSha256:sha,sourcePages:[1],cleanupId:id,verificationId:id,
 outcome:'CLEANED',reason:'Verified synthetic cleanup',lineMatchingSha256:'c'.repeat(64)};
describe('source-photo overlay admission',()=>{
 it('requires accepted cleanup for the exact photograph',()=>{
  const photo={kind:'PHOTO',sha256:sha};
  expect(canOverlaySourcePhoto(photo,[proof])).toBe(true);
  expect(canOverlaySourcePhoto({...photo,preparation:{...proof,outcome:'ALREADY_CLEAN'}})).toBe(true);
  for(const preparation of [undefined,{}, {...proof,outcome:'ORIGINAL_PRESERVED'},{...proof,outputSha256:'d'.repeat(64)}])
   expect(canOverlaySourcePhoto({...photo,preparation})).toBe(false);
 });
 it('never overlays an already rendered topo or overrides a rejected direct proof with unrelated metadata',()=>{
  expect(canOverlaySourcePhoto({kind:'TOPO',sha256:sha,preparation:proof})).toBe(false);
  expect(canOverlaySourcePhoto({kind:'PHOTO',sha256:sha,preparation:{...proof,outcome:'ORIGINAL_PRESERVED'}},[proof])).toBe(false);
 });
});
