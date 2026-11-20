import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {ApproachPassageSchema,ApproachPassagesSchema,combinedExposure,passageAllowanceSeconds,passagesRating,sacRating} from '../src/climbing/approach-passages.js';
import {ApproachMetricsSchema} from '../src/climbing/approach-metrics.js';
import {ClimbingRecordSchema} from '../src/climbing/model.js';
import {projectAccess} from '../src/climbing/access-projection.js';
import {emptySourceFields} from '../services/climbing-api/src/source-record.js';

// Approach exposure from SAC grades and passages (2.8.0 readers; plan docs/approach-exposure-sac.md, e7's rulings Q1–Q6).
const base={passageId:randomUUID(),kind:'RAPPEL' as const,position:{point:[-9.4,38.7] as [number,number],at:'ALONG' as const,precision:'APPROXIMATE' as const},
  gear:{},committing:null,direction:'DOWN' as const,evidenceIds:['e'],origin:'SOURCE' as const};
describe('a technical passage',()=>{
  it('may name the climbs it serves, each once (2.8.2)',()=>{
    const climb=randomUUID();
    expect(ApproachPassageSchema.safeParse({...base,climbIds:[climb,randomUUID()]}).success).toBe(true);
    expect(ApproachPassageSchema.safeParse(base).success).toBe(true);
    expect(ApproachPassageSchema.safeParse({...base,climbIds:[climb,climb]}).success).toBe(false);
    expect(ApproachPassageSchema.safeParse({...base,climbIds:['not-a-climb']}).success).toBe(false);
  });
  it('keeps a guide\'s evidence, an OSM way, and a top for any bottom',()=>{
    expect(ApproachPassageSchema.safeParse(base).success).toBe(true);
    expect(ApproachPassageSchema.safeParse({...base,evidenceIds:[]}).success).toBe(false);
    expect(ApproachPassageSchema.safeParse({...base,origin:'OSM',evidenceIds:[]}).success).toBe(false);
    expect(ApproachPassageSchema.safeParse({...base,origin:'OSM',evidenceIds:[],osmWayIds:['123']}).success).toBe(true);
    expect(ApproachPassageSchema.safeParse({...base,position:{...base.position,point:null,bottom:[-9.4,38.7]}}).success).toBe(false);
    expect(ApproachPassagesSchema.safeParse([base,base]).success).toBe(false);
  });
  it('rates HIGH for a rope, a via ferrata or hands on rock, MODERATE for assistance (e7 Q2)',()=>{
    for(const kind of ['RAPPEL','VIA_FERRATA','CLIMB','DOWNCLIMB','SCRAMBLE'] as const)expect(passagesRating([{kind}])).toBe('HIGH');
    for(const kind of ['LADDER','RUNGS','CHAINS','FIXED_ROPE','ASSISTED'] as const)expect(passagesRating([{kind}])).toBe('MODERATE');
    expect(passagesRating([])).toBe('NONE');
  });
  it('takes its allowance instead of walking its span (e7 Q3)',()=>{
    expect(passageAllowanceSeconds({kind:'RAPPEL',verticalMetres:15})).toBe(720);
    expect(passageAllowanceSeconds({kind:'SCRAMBLE',lengthMetres:12})).toBe(480);
    expect(passageAllowanceSeconds({kind:'LADDER',verticalMetres:6})).toBe(0);
  });
});
describe('SAC exposure (user: "keep it sac derived")',()=>{
  it('rates hard grades from any stretch and LOW only with 80% of the walk graded (e7 Q1)',()=>{
    expect(sacRating({highest:'alpine_hiking',gradedFraction:0.1})).toBe('HIGH');
    expect(sacRating({highest:'mountain_hiking',gradedFraction:0.1})).toBe('MODERATE');
    expect(sacRating({highest:'hiking',gradedFraction:0.85})).toBe('LOW');
    expect(sacRating({highest:'strolling',gradedFraction:0.8})).toBe('LOW');
    expect(sacRating({highest:'hiking',gradedFraction:0.6})).toBe('UNKNOWN');
    expect(sacRating({highest:null,gradedFraction:0})).toBe('UNKNOWN');
  });
  it('takes the worse of the SAC rating and the passages',()=>{
    expect(combinedExposure('UNKNOWN','HIGH')).toBe('HIGH');expect(combinedExposure('LOW','MODERATE')).toBe('MODERATE');
    expect(combinedExposure('UNKNOWN','MODERATE')).toBe('MODERATE');expect(combinedExposure('LOW','NONE')).toBe('LOW');
    expect(combinedExposure('UNKNOWN','NONE')).toBe('UNKNOWN');expect(combinedExposure('HIGH','NONE')).toBe('HIGH');
  });
});
describe('readers',()=>{
  const v1={schemaVersion:1,distanceMetres:500,elevation:{status:'COMPLETE',ascentMetres:10,descentMetres:5,sampledFraction:1},steepnessStars:3,
    exposure:{rating:'LOW',highMetres:0,moderateMetres:0,sampledFraction:1},safetyStars:3,toblerSeconds:400,
    basis:{method:'APPROACH_DERIVATIONS_V1',demSourceId:null,demSha256:null,slopeMethod:null,walkSha256:'a'.repeat(64)}};
  const v2={schemaVersion:2,distanceMetres:500,elevation:v1.elevation,steepnessStars:3,
    exposure:{rating:'HIGH',sac:{highest:'hiking',gradedFraction:0.9,distribution:[{scale:'hiking',metres:450}]},passages:{rating:'HIGH',kinds:['RAPPEL']}},
    safetyStars:1,toblerSeconds:380,passageSeconds:720,
    basis:{method:'SAC_PASSAGES_V1',demSourceId:null,demSha256:null,graphSha256:null,networkReleaseId:null,walkSha256:'a'.repeat(64)}};
  it('parse both metrics versions, and no mix of them',()=>{
    expect(ApproachMetricsSchema.safeParse(v1).success).toBe(true);expect(ApproachMetricsSchema.safeParse(v2).success).toBe(true);
    expect(ApproachMetricsSchema.safeParse({...v2,exposure:{...v2.exposure,highMetres:0}}).success).toBe(false);
    expect(ApproachMetricsSchema.safeParse({...v1,schemaVersion:2}).success).toBe(false);
  });
  it('keep passages on approaches only, and carry them to the access projection',()=>{
    const id='0b6f2c1e-1111-4a6b-8c1d-0000000000a1',sector='0b6f2c1e-1111-4a6b-8c1d-0000000000a2';
    const approach={...emptySourceFields('APPROACH','Walk'),id,revision:1,sectorId:sector,approachPassages:[base]};
    expect(ClimbingRecordSchema.safeParse(approach).success).toBe(true);
    expect(ClimbingRecordSchema.safeParse({...emptySourceFields('PARKING','P'),id,revision:1,approachPassages:[base]}).success).toBe(false);
    const segment={...emptySourceFields('PATH_SEGMENT','Walk'),id:'0b6f2c1e-1111-4a6b-8c1d-0000000000a3',revision:1,
      line:{type:'LineString' as const,coordinates:[[-9.4,38.7],[-9.399,38.701]] as [number,number][]}};
    const projected=projectAccess([ClimbingRecordSchema.parse({...approach,segmentIds:[segment.id]}),ClimbingRecordSchema.parse(segment)]);
    expect(projected.approaches.flatMap(a=>a.paths).find(p=>p.pathId===id)?.passages).toEqual([base]);
  });
});
