import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {newSourceRecord,resolveRecordState,type RecordState} from '../../../src/climbing/record-state.js';
import {shownPreferred} from '../../../src/climbing/access-presentation.js';
import type {ClimbingRecord} from '../../../src/climbing/model.js';
import type {ApproachElevationPoint} from '../../../src/climbing/approach-metrics.js';
import {emptySourceFields} from '../src/source-record.js';
import {planApproachTerminals,type PublishedOutline} from '../src/approach-terminals.js';
import {planApproachDerivations,approachDerivationsEnabled} from '../src/approach-derivations.js';
import type {TerrainSampler} from '../src/terrain-sampler.js';

// User 2026-11-19: "all approaches need to have their steepness, distance and exposure calculated automatically and a
// prefered approach should be calculated as well ... When a sector is mono approach, it is automatically the prefered."
const SOURCE='4f643465-c4a3-40e7-9366-c5afbcea65b8',EVIDENCE='5d1c2a7e-3b4f-4e6a-8c9d-0e1f2a3b4c5d',Y=38.70025;
type Point=[number,number];
const SQUARE:Point[]=[[-9.0005,38.7],[-9,38.7],[-9,38.7005],[-9.0005,38.7005],[-9.0005,38.7]];
const outline:PublishedOutline={footprint:{type:'Polygon',coordinates:[SQUARE]},sha256:'a'.repeat(64)};
// Rockingest's rules-5 classification: every rating UNKNOWN and a mandated (uncertain) ranking.
const CLASSIFICATION={schemaVersion:1,owner:'ROCKINGEST',recipe:'approach-classification-v1',assessmentId:'0b5e0c39-6f0e-4a2a-9f7e-2b8f0c0a1d11',
  distance:{metres:null,stars:null,basis:'UNKNOWN',evidenceIds:[EVIDENCE]},steepness:{rating:'UNKNOWN',reason:'Not stated.',evidenceIds:[EVIDENCE]},
  exposure:{rating:'UNKNOWN',reason:'Not stated.',evidenceIds:[EVIDENCE]},
  preference:{policy:'exposure-steepness-distance-v1',candidateIds:[EVIDENCE],rank:1,preferred:true,uncertain:true}};
function imported(kind:ClimbingRecord['kind'],name:string,extra:Record<string,unknown>={}):RecordState{
  const id=randomUUID(),fields=emptySourceFields(kind,name) as Record<string,unknown>;
  Object.assign(fields,{stage:'DEVELOPMENT_ADVANCED',sources:[{sourceId:SOURCE,subjectId:id}],...extra});
  return newSourceRecord(id,{key:`rocksuite:${SOURCE}:${id}`,revision:1,withdrawn:false,fields:fields as never,claimIds:[]});
}
type Walk={line:Point[];preference?:{preferred:boolean;tier:number}};
function sectorWith(...walks:Walk[]){
  const sector=imported('SECTOR','Arribas'),parking=imported('PARKING','Parking',{spatial:{point:{type:'Point',coordinates:walks[0]!.line[0]},
    footprint:null,horizontalUncertaintyMetres:null,precision:'UNKNOWN',evidenceIds:[EVIDENCE]},sectorIds:[sector.record.id]});
  const graph=new Map<string,RecordState>([[sector.record.id,sector],[parking.record.id,parking]]),approaches:string[]=[];
  for(const walk of walks){
    const segment=imported('PATH_SEGMENT','Delivered walk',{line:{type:'LineString',coordinates:walk.line}});
    const approach=imported('APPROACH','Acesso',{sectorId:sector.record.id,parkingId:parking.record.id,segmentIds:[segment.record.id],
      approachClassification:CLASSIFICATION,...(walk.preference?{approachPreference:{...walk.preference,revision:1}}:{})});
    graph.set(segment.record.id,segment);graph.set(approach.record.id,approach);approaches.push(approach.record.id);
  }
  return {graph,sector:sector.record.id,approaches,outlines:new Map([[sector.record.id,outline]])};
}
const apply=(graph:Map<string,RecordState>,changed:ReadonlyMap<string,RecordState>)=>{for(const [id,s] of changed)graph.set(id,s);return graph;};
async function withTerminals(...walks:Walk[]){
  const fixture=sectorWith(...walks);apply(fixture.graph,(await planApproachTerminals(fixture.graph,fixture.outlines,undefined)).changed);return fixture;
}
/** Terrain rising eastward at `grade`, with steep ground (`steep`°) beside the walk north of `cliffY`. Counts its reads. */
function terrain(grade=0.05,steep=10,cliffY=Infinity,failures=0){
  const reads={heights:0,slopes:0};
  const sampler:TerrainSampler={pin:{sourceId:'dgt-mainland-topographic-terrain',file:'mainland-terrain-'+'e'.repeat(64)+'.pmtiles',sha256:'e'.repeat(64),slopeMethod:'DTM_DERIVED_10M'},
    failures:()=>failures,
    heights:async(points:readonly ApproachElevationPoint[])=>{reads.heights++;return points.map(p=>(p.coordinate[0]+9.003)*111_320*Math.cos(Y*Math.PI/180)*grade);},
    besideSlopes:async(points:readonly ApproachElevationPoint[])=>{reads.slopes++;return points.map(p=>[p.coordinate[1]>cliffY?steep:10,10]);}};
  return {sampler,reads};
}
const derived=(graph:ReadonlyMap<string,RecordState>,id:string)=>graph.get(id)!.record;

describe('approach derivations (user 2026-11-19)',()=>{
  it('prefers the only approach of a sector automatically and measures it, from the source ranking it replaces',async()=>{
    const {graph,approaches}=await withTerminals({line:[[-9.003,Y],[-9.0002,Y]]});
    const plan=await planApproachDerivations(graph,terrain().sampler);
    expect(plan.entries).toEqual([expect.objectContaining({approachId:approaches[0],preferred:true,tier:1,basis:'SINGLE_CANDIDATE',steepnessStars:3,exposure:'LOW',changed:true})]);
    const record=derived(apply(graph,plan.changed),approaches[0]!);
    expect(record.approachMetrics).toMatchObject({distanceMetres:expect.closeTo(217,-1),steepnessStars:3,safetyStars:3,exposure:{rating:'LOW'},
      basis:{demSourceId:'dgt-mainland-topographic-terrain',slopeMethod:'DTM_DERIVED_10M'}});
    expect(record.approachPreference).toMatchObject({preferred:true,tier:1,basis:'SINGLE_CANDIDATE'});
    // The source's uncertain ranking was hidden; the derived preference is drawn.
    expect(shownPreferred(record)).toBe(true);
  });
  it('reruns only on change: an unchanged walk and terrain write nothing and read no terrain',async()=>{
    const {graph}=await withTerminals({line:[[-9.003,Y],[-9.0002,Y]]});
    apply(graph,(await planApproachDerivations(graph,terrain().sampler)).changed);
    const second=terrain(),again=await planApproachDerivations(graph,second.sampler);
    expect(again.changed.size).toBe(0);expect(second.reads).toEqual({heights:0,slopes:0});expect(again.entries[0]).toMatchObject({reused:true});
  });
  it('measures an approach again when an operator names it, and leaves the others alone',async()=>{
    const {graph,approaches}=await withTerminals({line:[[-9.003,Y],[-9.0002,Y]]},{line:[[-9.002,Y],[-9.0002,Y]]});
    apply(graph,(await planApproachDerivations(graph,terrain().sampler)).changed);
    const again=terrain(0.3),plan=await planApproachDerivations(graph,again.sampler,new Set([approaches[0]!]));
    expect(again.reads.heights).toBe(1);expect([...plan.changed.keys()]).toEqual([approaches[0]]);
    expect(plan.changed.get(approaches[0]!)!.record.approachMetrics!.toblerSeconds!).toBeGreaterThan(derived(graph,approaches[0]!).approachMetrics!.toblerSeconds!);
  });
  it('Praia da Aroeira: the walk that reaches another feature over an estimated connector is no candidate',async()=>{
    // "acesso Espigão" stops 44.8 m short (a dashed NO_ROUTE connector, beyond the 40 m straight step); the source ranked it first.
    const {graph,approaches}=await withTerminals({line:[[-9.003,Y],[-9.0002,Y]],preference:{preferred:false,tier:2}},
      {line:[[-9.003,Y],[-9.00105,Y]],preference:{preferred:true,tier:1}});
    const terminals=approaches.map(id=>derived(graph,id).approachTerminal?.outcome);expect(terminals[0]).toBe('CROSSED');
    expect(derived(graph,approaches[1]!).approachTerminal?.outcome).not.toBe('CROSSED');
    const plan=await planApproachDerivations(graph,terrain().sampler);apply(graph,plan.changed);
    expect(derived(graph,approaches[0]!).approachPreference).toMatchObject({preferred:true,basis:'SINGLE_CANDIDATE'});
    expect(derived(graph,approaches[1]!).approachPreference).toMatchObject({preferred:false,basis:'NOT_CANDIDATE'});
    expect(approaches.map(id=>shownPreferred(derived(graph,id)))).toEqual([true,false]);
  });
  it('Arribas Direitas: two walks that reach the sector, the quicker and safer one preferred',async()=>{
    // The northern walk runs beside a cliff (≥45° within 5 m) for its whole length: HIGH exposure, ×1.5 time.
    const {graph,approaches}=await withTerminals({line:[[-9.003,Y],[-9.0002,Y]]},{line:[[-9.003,38.70045],[-9.0002,38.70045]]});
    const plan=await planApproachDerivations(graph,terrain(0.05,50,38.7004).sampler);apply(graph,plan.changed);
    expect(derived(graph,approaches[1]!).approachMetrics?.exposure.rating).toBe('HIGH');
    expect(derived(graph,approaches[0]!).approachPreference).toMatchObject({preferred:true,tier:1,basis:'COMPUTED'});
    expect(derived(graph,approaches[1]!).approachPreference).toMatchObject({preferred:false,tier:2,basis:'COMPUTED'});
  });
  it('without terrain, metrics stay unknown and several walks get no preference, never a guess',async()=>{
    const {graph,approaches}=await withTerminals({line:[[-9.003,Y],[-9.0002,Y]]},{line:[[-9.003,38.70045],[-9.0002,38.70045]]});
    const plan=await planApproachDerivations(graph,undefined);apply(graph,plan.changed);
    for(const id of approaches){const r=derived(graph,id);
      expect(r.approachMetrics).toMatchObject({steepnessStars:null,safetyStars:null,toblerSeconds:null,exposure:{rating:'UNKNOWN'},basis:{demSha256:null}});
      expect(r.approachPreference).toMatchObject({preferred:false,basis:'NO_TERRAIN'});expect(shownPreferred(r)).toBe(false);}
  });
  it('decides over an editor correction that chooses nothing ({preferred:false, tier:null}, Outão)',async()=>{
    const {graph,approaches}=await withTerminals({line:[[-9.003,Y],[-9.0002,Y]]},{line:[[-9.003,38.70045],[-9.0002,38.70045]]});
    for(const id of approaches){const s=graph.get(id)!,next={...s,corrections:{...s.corrections,approachPreference:{preferred:false,tier:null,revision:1}}};
      graph.set(id,{...next,record:resolveRecordState(next)});}
    apply(graph,(await planApproachDerivations(graph,terrain(0.05,50,38.7004).sampler)).changed);
    expect(derived(graph,approaches[0]!).approachPreference).toMatchObject({preferred:true,tier:1,basis:'COMPUTED'});
    expect(shownPreferred(derived(graph,approaches[0]!))).toBe(true);
    expect(derived(graph,approaches[1]!).approachPreference).toMatchObject({preferred:false,tier:2,basis:'COMPUTED'});
  });
  it('keeps a person\'s preference: the derivation never writes over a correction',async()=>{
    const {graph,approaches}=await withTerminals({line:[[-9.003,Y],[-9.0002,Y]]},{line:[[-9.003,38.70045],[-9.0002,38.70045]]});
    const person=graph.get(approaches[1]!)!;
    const corrected={...person,corrections:{...person.corrections,approachPreference:{preferred:true,tier:1,revision:2}}};
    graph.set(person.record.id,{...corrected,record:resolveRecordState(corrected)});
    const plan=await planApproachDerivations(graph,terrain(0.05,50,38.7004).sampler);apply(graph,plan.changed);
    expect(derived(graph,approaches[1]!).approachPreference).toEqual({preferred:true,tier:1,revision:2});
    expect(derived(graph,approaches[0]!).approachPreference).toMatchObject({preferred:false,tier:2,basis:'COMPUTED'});
  });
  it('defers a sector whose terrain reads did not all complete, storing nothing that would look final',async()=>{
    const {graph,sector}=await withTerminals({line:[[-9.003,Y],[-9.0002,Y]]});
    const flaky=terrain();let failures=0;const sampler={...flaky.sampler,failures:()=>failures,heights:async(p:readonly ApproachElevationPoint[])=>{failures++;return flaky.sampler.heights(p);}};
    const plan=await planApproachDerivations(graph,sampler);
    expect(plan.deferred).toEqual([sector]);expect(plan.changed.size).toBe(0);expect(plan.entries[0]!.error).toMatch(/incomplete/u);
  });
  it('keeps its writers off until the readers are checked',()=>{
    expect(approachDerivationsEnabled({})).toBe(false);expect(approachDerivationsEnabled({CLIMBING_APPROACH_DERIVATIONS:'off'})).toBe(false);
    expect(approachDerivationsEnabled({CLIMBING_APPROACH_DERIVATIONS:'on:readers-checked:e7@2026-11-20'})).toBe(true);
    expect(()=>approachDerivationsEnabled({CLIMBING_APPROACH_DERIVATIONS:'on'})).toThrow();
  });
});
