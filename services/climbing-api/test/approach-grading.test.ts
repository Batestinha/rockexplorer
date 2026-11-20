import {describe,it,expect,vi} from 'vitest';
import {gradedLines,sampleGrades,osmPassageKind,derivedPassages} from '../src/approach-grading.js';
import {approachElevationPoints} from '../../../dist/climbing/approach-metrics.js';
import {decideSectorPreference} from '../../../dist/climbing/approach-preference.js';

const at=(x:number):[number,number]=>[-9.4+x/86_800,38.7];
const binding={releaseId:'osm-2026-11-01',manifestSha256:'c'.repeat(64)};
const edge=(edgeId:string,x0:number,x1:number,tags:Record<string,string>)=>({edgeId,wayId:'9'+edgeId.length+x0,fromNode:'1',toNode:'2',nodeIds:['1','2'],coordinates:[at(x0),at(x1)],direction:'BOTH',tags});
const network=(edges:ReturnType<typeof edge>[])=>({
  manifest:vi.fn(async()=>({releaseId:binding.releaseId,shards:[{shardId:'s1',bounds:[-10,38,-9,39],sha256:'d'.repeat(64),byteSize:1}]})),
  shard:vi.fn(async()=>({edges}))}) as never;
const follow=(steps:{edgeId:string}[])=>({mode:'FOLLOW',network:binding,radiusMetres:25,anchors:[at(0),at(200)],
  steps:steps.map(s=>({...s,fromFraction:0,toFraction:1})),coordinates:[at(0),at(200)],connectors:[]});
const segment=(sections:unknown[])=>({kind:'PATH_SEGMENT',pathSections:sections}) as never;

describe('SAC grades of a stored walk (plan §A)',()=>{
  it('reads FOLLOW edges from the bound release and Rockdev path metadata, and leaves the rest ungraded',async()=>{
    const net=network([edge('e1',0,100,{highway:'path',sac_scale:'hiking'}),edge('e2',100,150,{highway:'path',sac_scale:'demanding_mountain_hiking',safety_rope:'yes'})]);
    const free={mode:'FREE',coordinates:[at(150),at(200)],path:{attributes:{sacScale:'mountain_hiking'}}};
    const {lines,releaseIds,missingEdges}=await gradedLines([segment([follow([{edgeId:'e1'},{edgeId:'e2'},{edgeId:'gone'}]),free])],net);
    expect(releaseIds).toEqual([binding.releaseId]);expect(missingEdges).toBe(1);
    const points=approachElevationPoints([at(0),at(250)],10),grades=sampleGrades(points,lines);
    expect(grades[2]).toBe('hiking');expect(grades[12]).toBe('demanding_mountain_hiking');expect(grades[17]).toBe('mountain_hiking');
    expect(grades[23]).toBeNull();   // beyond every graded line
    const passages=derivedPassages(lines,[]);
    expect(passages).toHaveLength(1);expect(passages[0]).toMatchObject({kind:'FIXED_ROPE',origin:'OSM',osmWayIds:[lines[1]!.wayId]});
    expect(derivedPassages(lines,[])[0]!.passageId).toBe(passages[0]!.passageId);   // stable identity
  });
  it('never grades from an unreachable network: a missing release is ungraded, not easy',async()=>{
    const failing={manifest:vi.fn(async()=>{throw Error('down');}),shard:vi.fn()} as never;
    const {lines,missingEdges}=await gradedLines([segment([follow([{edgeId:'e1'}])])],failing);
    expect(lines).toEqual([]);expect(missingEdges).toBe(1);
    expect((await gradedLines([segment([follow([{edgeId:'e1'}])])],undefined)).lines).toEqual([]);
  });
  it('names the passage kinds OSM tags carry, and counts a stated passage at the same spot once',()=>{
    expect(osmPassageKind({highway:'path',via_ferrata_scale:'3'})).toBe('VIA_FERRATA');expect(osmPassageKind({ladder:'yes'})).toBe('LADDER');
    expect(osmPassageKind({stemples:'yes'})).toBe('RUNGS');expect(osmPassageKind({assisted_trail:'yes'})).toBe('ASSISTED');
    expect(osmPassageKind({handrail:'yes'})).toBeUndefined();
    const line={coordinates:[at(0),at(40)],grade:null,wayId:'77',tags:{ladder:'yes'}};
    const stated={passageId:'p',kind:'LADDER',position:{point:at(22),at:'ALONG',precision:'APPROXIMATE'},gear:{},committing:null,direction:null,evidenceIds:['e'],origin:'SOURCE'} as never;
    expect(derivedPassages([line],[stated])).toEqual([]);expect(derivedPassages([line],[])).toHaveLength(1);
  });
});

describe('Q4: an unknown exposure ranks as moderate under v2',()=>{
  const c=(approachId:string,toblerSeconds:number,exposure:'HIGH'|'UNKNOWN')=>({approachId,drawable:true,endsOnSector:true,fixed:null,sourceStated:false,
    toblerSeconds,exposure,distanceMetres:500});
  it('no longer lets a known HIGH walk beat a likely safer unknown one by default',()=>{
    const candidates=[c('a-high',600,'HIGH'),c('b-unknown',700,'UNKNOWN')];
    expect(decideSectorPreference(candidates).find(d=>d.preferred)?.approachId).toBe('a-high');
    expect(decideSectorPreference(candidates,{unknownRanksModerate:true}).find(d=>d.preferred)?.approachId).toBe('b-unknown');   // 700×1.15 < 600×1.5
    expect(decideSectorPreference([c('a',600,'UNKNOWN'),c('b',700,'UNKNOWN')],{unknownRanksModerate:true}).find(d=>d.preferred)).toMatchObject({approachId:'a',basis:'COMPUTED_EXPOSURE_UNKNOWN'});
  });
});
