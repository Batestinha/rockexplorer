import {describe,expect,it} from 'vitest';
import {withoutRatedQuality} from '../src/RecordDetails.js';
import {characteristicLabel} from '../src/CharacteristicTags.js';
import {portuguese} from '../src/portuguese.js';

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
  it('never draws stars on a scale the source did not state: Diedrito\'s "Quality 5" reads "5 · escala desconhecida"',()=>{
    const t=(key:string)=>portuguese[key]??key;
    expect(characteristicLabel({key:'QUALITY',value:{stars:5}},t)).toBe('qualidade 5 · escala desconhecida');
    expect(characteristicLabel({key:'QUALITY',value:{stars:5}},t)).not.toContain('★');
    // A stated scale still draws its stars and its top.
    expect(characteristicLabel({key:'QUALITY',value:{stars:2,outOf:3}},t)).toBe('★★☆ · qualidade · 2/3');
  });
});
