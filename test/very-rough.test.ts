import {describe,it,expect} from 'vitest';
import {isVeryRough,VERY_ROUGH_METRES} from '../src/climbing/very-rough.js';
describe('very rough positions',()=>{
  it('are sketch points more than 500 m in doubt, and only those',()=>{
    expect(VERY_ROUGH_METRES).toBe(500);
    expect(isVeryRough({precision:'SKETCH',horizontalUncertaintyMetres:3000})).toBe(true);
    expect(isVeryRough({precision:'SKETCH',horizontalUncertaintyMetres:500})).toBe(false);
    expect(isVeryRough({precision:'APPROXIMATE',horizontalUncertaintyMetres:3000})).toBe(false);
    expect(isVeryRough({precision:'SKETCH',horizontalUncertaintyMetres:null})).toBe(false);
  });
});
