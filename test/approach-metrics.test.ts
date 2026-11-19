import {describe,it,expect} from 'vitest';
import {approachElevationPoints,approachElevationSummary,approachSteepnessStars,approachExposure,approachSafetyStars,toblerSeconds,
  STEEPNESS_GENTLE_PERCENT,STEEPNESS_MODERATE_PERCENT} from '../src/climbing/approach-metrics.js';

// A straight 1 km walk east at 38.7° N, sampled every 10 m.
const walk=approachElevationPoints([[-9,38.7],[-9+1000/(111_320*Math.cos(38.7*Math.PI/180)),38.7]],10);
const heights=(grade:number)=>walk.map(p=>p.distanceMetres*grade/100);
describe('approach metrics from terrain (user 2026-11-19)',()=>{
  it('keeps the prior code\'s steepness stars: ≤8% gentle, ≤15% moderate, steeper is steep',()=>{
    expect([STEEPNESS_GENTLE_PERCENT,STEEPNESS_MODERATE_PERCENT]).toEqual([8,15]);
    expect(approachSteepnessStars(approachElevationSummary(walk,heights(5)))).toBe(3);
    expect(approachSteepnessStars(approachElevationSummary(walk,heights(12)))).toBe(2);
    expect(approachSteepnessStars(approachElevationSummary(walk,heights(30)))).toBe(1);
    // A profile with a gap is not complete, so steepness stays unknown rather than guessed.
    expect(approachSteepnessStars(approachElevationSummary(walk,heights(5).map((h,i)=>i===40?null:h)))).toBeUndefined();
  });
  it('rates exposure by the steep ground beside the walk, over more than 20 m',()=>{
    const beside=(steep:number,from:number,to:number)=>walk.map(p=>p.distanceMetres>=from&&p.distanceMetres<=to?[steep,10]:[10,10]);
    expect(approachExposure(walk,beside(50,100,110)).rating).toBe('LOW');      // 10–20 m beside a cliff edge: under the run
    expect(approachExposure(walk,beside(50,100,150)).rating).toBe('HIGH');
    expect(approachExposure(walk,beside(35,100,150)).rating).toBe('MODERATE');
    expect(approachExposure(walk,walk.map(()=>[null,null])).rating).toBe('UNKNOWN');
    expect([approachSafetyStars('LOW'),approachSafetyStars('MODERATE'),approachSafetyStars('HIGH'),approachSafetyStars('UNKNOWN')]).toEqual([3,2,1,undefined]);
  });
  it('estimates walking time with Tobler\'s function: flat ≈ 5 km/h, uphill slower, and no time without terrain',()=>{
    const flat=toblerSeconds(walk,heights(0))!;expect(flat/60).toBeCloseTo(1/(6*Math.exp(-3.5*0.05))*60,0);
    expect(toblerSeconds(walk,heights(15))!).toBeGreaterThan(flat);
    expect(toblerSeconds(walk,heights(0).map((h,i)=>i===3?null:h))).toBeNull();
  });
});
