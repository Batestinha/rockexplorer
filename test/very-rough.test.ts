import {describe,it,expect} from 'vitest';
import {spatialCertainty,isVeryRough,VERY_ROUGH_METRES} from '../src/climbing/very-rough.js';
describe('very rough positions',()=>{
  it('can have any provenance',()=>{
    expect(VERY_ROUGH_METRES).toBe(500);
    expect(isVeryRough({precision:'SKETCH',horizontalUncertaintyMetres:3000})).toBe(true);
    expect(isVeryRough({precision:'SKETCH',horizontalUncertaintyMetres:500})).toBe(false);
    expect(isVeryRough({precision:'APPROXIMATE',horizontalUncertaintyMetres:3000})).toBe(true);
    expect(isVeryRough({precision:'SKETCH',horizontalUncertaintyMetres:null})).toBe(false);
  });
});
it('classifies unplaced and estimated records separately',()=>{
  expect(spatialCertainty({precision:'UNKNOWN',horizontalUncertaintyMetres:null})).toBe('UNKNOWN');
  expect(spatialCertainty({precision:'SKETCH',horizontalUncertaintyMetres:null})).toBe('ESTIMATED');
});
