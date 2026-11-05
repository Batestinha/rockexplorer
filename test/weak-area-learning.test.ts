import {describe,it,expect} from 'vitest';
import {areaFitsLearningGroup,weakAreaGradient,type WeakAreaBag} from '../src/climbing/weak-area-learning.js';
const bag:WeakAreaBag={placeId:'place',evidenceKey:'source',evidenceSha256:'a'.repeat(64),kind:'BOULDER',spatialGroup:'EPSG:3763:0:0',
  partition:'TRAIN',confidenceLevel:0.9,scanJobIds:['22222222-2222-4222-8222-222222222222'],candidates:[{id:'11111111-1111-4111-8111-111111111111',sourceSha256:'b'.repeat(64),features:Array(10).fill(0.4)}]};
describe('area evidence contributes without fabricated object labels',()=>{
  it('contributes a bounded positive-bag gradient',()=>{
    const result=weakAreaGradient(Array(11).fill(0),[bag]);expect(result[0]).toBeCloseTo(-0.045);
    expect(result.slice(1).every(value=>Math.abs(value+0.018)<1e-12)).toBe(true);
    expect(bag.candidates[0]).not.toHaveProperty('presence');
  });
  it('does not train on empty, held-out or repeated physical-place bags',()=>{
    expect(weakAreaGradient(Array(11).fill(0),[{...bag,candidates:[]}])).toEqual(Array(11).fill(0));
    expect(weakAreaGradient(Array(11).fill(0),[{...bag,partition:'TEST'}])).toEqual(Array(11).fill(0));
    expect(()=>weakAreaGradient(Array(11).fill(0),[bag,bag])).toThrow(/once/u);
  });
  it('keeps every part of an uncertainty area away from other partitions',()=>{
    expect(areaFitsLearningGroup({west:501,south:501,east:9000,north:9000},0,0)).toBe(true);
    expect(areaFitsLearningGroup({west:499,south:501,east:9000,north:9000},0,0)).toBe(false);
    expect(areaFitsLearningGroup({west:1000,south:1000,east:10100,north:9000},0,0)).toBe(false);
  });
});
