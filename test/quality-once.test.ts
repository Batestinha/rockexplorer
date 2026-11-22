import {describe,expect,it} from 'vitest';
import {withoutRatedQuality} from '../src/RecordDetails.js';

// e7 for the user (2026-11-22): Diedrito's Details showed one source quality twice, as the ratings' "5 · escala
// desconhecida" and again as the QUALITY characteristic "★★★★★ · qualidade". A climb shows it once, in its ratings.
describe('a climb shows its quality once',()=>{
  it('drops only the QUALITY characteristic, and leaves anything that is not a list as it is',()=>{
    const values=[{key:'QUALITY',valueSchemaVersion:1,value:{stars:5}},{key:'ROCK_TYPE',valueSchemaVersion:1,value:{type:'GRANITE'}}];
    expect(withoutRatedQuality(values)).toEqual([values[1]]);
    expect(withoutRatedQuality([])).toEqual([]);
    expect(withoutRatedQuality(undefined)).toBeUndefined();
    expect(withoutRatedQuality(values)).not.toBe(values);
  });
});
