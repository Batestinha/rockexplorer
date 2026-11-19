import {describe,it,expect} from 'vitest';
import {shownPreferred} from '../src/climbing/access-presentation.js';

// User 2026-11-19, Praia da Aroeira: Rockingest's mandated exposure → steepness → distance ranking chose the walk to the
// Espigão cliff by 18 m with every rating UNKNOWN. An uncertain producer ranking draws no preferred line.
const ranked=(preferred:boolean,uncertain:boolean)=>({approachPreference:{preferred,tier:1,revision:1},
  approachClassification:{preference:{policy:'exposure-steepness-distance-v1',candidateIds:[],rank:1,preferred,uncertain}}} as never);
describe('interim preferred approach',()=>{
  it('draws a preferred line only for a preference that is not an uncertain producer ranking',()=>{
    expect(shownPreferred(ranked(true,true))).toBe(false);
    expect(shownPreferred(ranked(true,false))).toBe(true);
    expect(shownPreferred(ranked(false,false))).toBe(false);
    expect(shownPreferred({approachPreference:{preferred:true,tier:1,revision:2}} as never)).toBe(true);
    expect(shownPreferred({} as never)).toBe(false);
  });
});
