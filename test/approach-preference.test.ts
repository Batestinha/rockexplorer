import {describe,it,expect} from 'vitest';
import {decideSectorPreference,type PreferenceCandidate} from '../src/climbing/approach-preference.js';

const c=(approachId:string,extra:Partial<PreferenceCandidate>={}):PreferenceCandidate=>({approachId,drawable:true,endsOnSector:true,fixed:null,sourceStated:false,
  toblerSeconds:600,exposure:'LOW',distanceMetres:800,...extra});
const pick=(decisions:ReturnType<typeof decideSectorPreference>)=>Object.fromEntries(decisions.map(d=>[d.approachId,[d.preferred,d.tier,d.basis]]));
describe('a sector\'s preferred approach (user 2026-11-19)',()=>{
  it('prefers a single candidate automatically, and a walk that does not reach the sector is never a candidate',()=>{
    // Praia da Aroeira: the walk to the Espigão cliff does not end on the beach sector's border.
    expect(pick(decideSectorPreference([c('aroeira'),c('espigao',{endsOnSector:false,toblerSeconds:500})])))
      .toEqual({aroeira:[true,1,'SINGLE_CANDIDATE'],espigao:[false,null,'NOT_CANDIDATE']});
  });
  it('prefers the only approach of a mono-approach sector even when it does not reach the border',()=>{
    // Praia da Ursa: its one walk reaches the border only over a dashed estimated connector.
    expect(pick(decideSectorPreference([c('ursa',{endsOnSector:false})]))).toEqual({ursa:[true,1,'SINGLE_CANDIDATE']});
  });
  it('counts walks for the mono rule: text-only approaches beside one walk do not stop it (Praia da Ursa)',()=>{
    const text=(id:string)=>c(id,{drawable:false,endsOnSector:false,toblerSeconds:null,distanceMetres:null,exposure:'UNKNOWN'});
    expect(pick(decideSectorPreference([c('ursa',{endsOnSector:false}),text('t1'),text('t2'),text('t3'),text('t4')])))
      .toMatchObject({ursa:[true,1,'SINGLE_CANDIDATE'],t1:[false,null,'NOT_CANDIDATE']});
  });
  it('lets a source-stated preference win, then ranks the rest after it',()=>{
    expect(pick(decideSectorPreference([c('a',{toblerSeconds:300}),c('b',{sourceStated:true,toblerSeconds:900}),c('c',{toblerSeconds:600})])))
      .toEqual({a:[false,2,'COMPUTED'],b:[true,1,'SOURCE_STATED'],c:[false,3,'COMPUTED']});
  });
  it('keeps a person\'s choice and ranks only the others behind it',()=>{
    expect(pick(decideSectorPreference([c('a',{fixed:{preferred:true,tier:1}}),c('b',{toblerSeconds:100}),c('c',{toblerSeconds:200})])))
      .toEqual({a:[false,null,'NOT_CANDIDATE'],b:[false,2,'COMPUTED'],c:[false,3,'COMPUTED']});
  });
  it('keeps a person\'s "not preferred" and decides only among the others',()=>{
    expect(pick(decideSectorPreference([c('a',{fixed:{preferred:false,tier:2},toblerSeconds:100}),c('b',{toblerSeconds:300}),c('c',{toblerSeconds:200})])))
      .toMatchObject({c:[true,3,'COMPUTED'],b:[false,4,'COMPUTED']});
  });
  it('computes the lowest Tobler time with an exposure penalty among candidates whose exposure is known',()=>{
    // 600 s HIGH (×1.5 = 900) loses to 800 s LOW; the UNKNOWN-exposure 500 s walk is not compared while others are known.
    expect(pick(decideSectorPreference([c('exposed',{toblerSeconds:600,exposure:'HIGH'}),c('safe',{toblerSeconds:800}),c('unknown',{toblerSeconds:500,exposure:'UNKNOWN'})])))
      .toEqual({exposed:[false,2,'COMPUTED'],safe:[true,1,'COMPUTED'],unknown:[false,3,'COMPUTED']});
  });
  it('still prefers the lowest time when exposure is unknown for every candidate (e7 2026-11-19)',()=>{
    expect(pick(decideSectorPreference([c('a',{toblerSeconds:700,exposure:'UNKNOWN'}),c('b',{toblerSeconds:650,exposure:'UNKNOWN'})])))
      .toEqual({a:[false,2,'COMPUTED'],b:[true,1,'COMPUTED_EXPOSURE_UNKNOWN']});
  });
  it('prefers nothing without a walking time for any candidate: no ranking on UNKNOWN alone',()=>{
    expect(pick(decideSectorPreference([c('a',{toblerSeconds:null,exposure:'UNKNOWN'}),c('b',{toblerSeconds:null,exposure:'UNKNOWN'})])))
      .toEqual({a:[false,null,'NO_TERRAIN'],b:[false,null,'NO_TERRAIN']});
  });
  it('breaks near-equal times by distance, then by id',()=>{
    expect(pick(decideSectorPreference([c('a',{toblerSeconds:600.4,distanceMetres:900}),c('b',{toblerSeconds:600,distanceMetres:850})]))).toMatchObject({b:[true,1,'COMPUTED']});
  });
});
