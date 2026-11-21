import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {approachElevationPoints,ApproachMetricsV2Schema} from '../src/climbing/approach-metrics.js';
import {approachMetricsV2,sacSummary,verticalSpanSteps,walkedToblerSeconds,type SampleGrade} from '../src/climbing/approach-exposure-v2.js';
import type {ApproachCoordinate} from '../src/climbing/approach-network.js';
import type {ApproachPassage} from '../src/climbing/approach-passages.js';

// A straight 200 m walk east along 38.7°N; x metres east of the start.
const at=(x:number):ApproachCoordinate=>[-9.4+x/86_800,38.7];
const walk=[at(0),at(200)],points=approachElevationPoints(walk,10);
const flat=points.map(()=>10);
const grades=(f:(i:number)=>SampleGrade)=>points.map((_,i)=>f(i));
const passage=(kind:ApproachPassage['kind'],x:number|null,verticalMetres?:number):ApproachPassage=>({passageId:randomUUID(),kind,
  position:{point:x===null?null:at(x),at:x===null?'UNKNOWN':'ALONG',precision:'APPROXIMATE'},...(verticalMetres!==undefined?{verticalMetres}:{}),
  gear:{},committing:null,direction:'DOWN',evidenceIds:['e'],origin:'SOURCE'});
const metrics=(g:SampleGrade[],passages:ApproachPassage[]=[],heights:(number|null)[]=flat)=>approachMetricsV2({walk,points,heights,grades:g,passages,
  distanceMetres:200,walkSha256:'a'.repeat(64),demSourceId:'dgt',demSha256:'b'.repeat(64),graphSha256:null,networkReleaseId:null});

describe('SAC-derived exposure (Q1: LOW needs 80% graded; T2–T3 MODERATE, T4–T6 HIGH from any known stretch)',()=>{
  it('rates the walk from its grades, never guessing an ungraded walk',()=>{
    expect(metrics(grades(()=>'hiking')).exposure).toMatchObject({rating:'LOW',sac:{highest:'hiking',gradedFraction:1}});
    expect(metrics(grades(i=>i===5?'alpine_hiking':'hiking')).exposure.rating).toBe('HIGH');
    expect(metrics(grades(i=>i<3?'mountain_hiking':null)).exposure.rating).toBe('MODERATE');
    expect(metrics(grades(()=>null)).exposure).toMatchObject({rating:'UNKNOWN',sac:{highest:null,gradedFraction:0,distribution:[]}});
    expect(metrics(grades(i=>i<12?'hiking':null)).exposure.rating).toBe('UNKNOWN');   // 60% T1
    expect(sacSummary(points,grades(i=>i<10?'strolling':'hiking')).distribution.map(d=>[d.scale,Math.round(d.metres)])).toEqual([['strolling',100],['hiking',100]]);
  });
  it('lets a known passage decide: a rappel on a T1 walk is HIGH, a ladder on an ungraded walk MODERATE',()=>{
    expect(metrics(grades(()=>'hiking'),[passage('RAPPEL',100,30)]).exposure).toMatchObject({rating:'HIGH',passages:{rating:'HIGH',kinds:['RAPPEL']}});
    expect(metrics(grades(()=>null),[passage('LADDER',null)]).exposure).toMatchObject({rating:'MODERATE',passages:{rating:'MODERATE',kinds:['LADDER']}});
    expect(metrics(grades(()=>'hiking')).safetyStars).toBe(3);
    expect(metrics(grades(()=>'hiking'),[passage('RAPPEL',100,30)]).safetyStars).toBe(1);
  });
});

describe('a vertical passage is a step, not walking (Q3)',()=>{
  // A 30 m drop between 90 and 110 m (a sea-cliff rappel); flat elsewhere.
  const drop=points.map(p=>p.distanceMetres<=90?40:p.distanceMetres>=110?10:40-(p.distanceMetres-90)*1.5);
  it('skips the span in steepness and walking time and adds the allowance',()=>{
    const plain=metrics(grades(()=>'hiking'),[],drop),rappel=metrics(grades(()=>'hiking'),[passage('RAPPEL',100,30)],drop);
    expect(plain.steepnessStars).toBe(1);expect(rappel.steepnessStars).toBe(3);
    expect(rappel.toblerSeconds!).toBeLessThan(plain.toblerSeconds!);
    expect(rappel.passageSeconds).toBe(600+60*3);
    expect(rappel.elevation.descentMetres).toBe(0);
    expect(verticalSpanSteps(walk,points,[passage('RAPPEL',100,30)]).filter(Boolean).length).toBe(6);   // 70–130 m
    expect(verticalSpanSteps(walk,points,[passage('RAPPEL',100,30),passage('FIXED_ROPE',50)]).filter(Boolean).length).toBe(6);
    expect(verticalSpanSteps(walk,points,[{...passage('RAPPEL',100,30),position:{point:[-9.4,38.8],at:'ALONG',precision:'SKETCH'}}]).some(Boolean)).toBe(false);
    expect(walkedToblerSeconds(points,drop.map((h,i)=>i===2?null:h),verticalSpanSteps(walk,points,[passage('RAPPEL',100,30)]))).toBeNull();
  });
  it('produces metrics every reader parses (2.8.0 v2 schema)',()=>{
    for(const m of [metrics(grades(()=>'hiking'),[passage('RAPPEL',100,30)],drop),metrics(grades(()=>null)),metrics(grades(()=>null),[],points.map(()=>null))])
      expect(ApproachMetricsV2Schema.safeParse(m).success).toBe(true);
  });
});
