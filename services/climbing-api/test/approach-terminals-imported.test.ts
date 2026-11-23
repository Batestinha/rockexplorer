import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {describe,it,expect} from 'vitest';
import {newSourceRecord,resolveRecordState,type RecordState} from '../../../src/climbing/record-state.js';
import {nearestOnOutline} from '../../../src/climbing/approach-terminal.js';
import {approachPresentation} from '../../../src/climbing/access-presentation.js';
import type {ClimbingRecord} from '../../../src/climbing/model.js';
import {emptySourceFields} from '../src/source-record.js';
import {planApproachTerminals,rockTargetOutline,IMPORTED_ESTIMATED_CONNECTOR_METRES,type PublishedOutline} from '../src/approach-terminals.js';
import {ApproachNetworkUnavailable} from '../src/approach-network-client.js';

// User 2026-11-19 (Arribas Direitas): "approaches are supposed to end at the sector's border, even as the sector's border
// changes over time". Imported (Rockingest) walks keep their delivered segments; the owner stores only their end.
const SOURCE='4f643465-c4a3-40e7-9366-c5afbcea65b8',Y=38.70025;
type Point=[number,number];
const SQUARE:Point[]=[[-9.0005,38.7],[-9,38.7],[-9,38.7005],[-9.0005,38.7005],[-9.0005,38.7]];
const outline:PublishedOutline={footprint:{type:'Polygon',coordinates:[SQUARE]},sha256:'a'.repeat(64)};
// Live imported approaches carry Rockingest's classification; the owner's end must reach their resolved record too.
const EVIDENCE='5d1c2a7e-3b4f-4e6a-8c9d-0e1f2a3b4c5d',CLASSIFICATION={schemaVersion:1,owner:'ROCKINGEST',recipe:'approach-classification-v1',assessmentId:'0b5e0c39-6f0e-4a2a-9f7e-2b8f0c0a1d11',
  distance:{metres:null,stars:null,basis:'UNKNOWN',evidenceIds:[EVIDENCE]},steepness:{rating:'UNKNOWN',reason:'Not stated.',evidenceIds:[EVIDENCE]},
  exposure:{rating:'UNKNOWN',reason:'Not stated.',evidenceIds:[EVIDENCE]},
  preference:{policy:'exposure-steepness-distance-v1',candidateIds:[EVIDENCE],rank:1,preferred:true,uncertain:true}};
function imported(kind:ClimbingRecord['kind'],name:string,extra:Record<string,unknown>={}):RecordState{
  if(kind==='APPROACH')extra={approachClassification:CLASSIFICATION,...extra};
  const id=randomUUID(),fields=emptySourceFields(kind,name) as Record<string,unknown>;
  Object.assign(fields,{stage:'DEVELOPMENT_ADVANCED',sources:[{sourceId:SOURCE,subjectId:id}],...extra});
  return newSourceRecord(id,{key:`rocksuite:${SOURCE}:${id}`,revision:1,withdrawn:false,fields:fields as never,claimIds:[]});
}
// The sector states its own outline (the square), so its walks end on it; 2.9.0's borderless rule is tested on its own.
const OWN_BORDER={spatial:{point:null,footprint:{type:'Polygon',coordinates:[SQUARE]},precision:'APPROXIMATE',horizontalUncertaintyMetres:null,evidenceIds:[EVIDENCE]}};
const sectorWith=(...walks:Point[][])=>build(true,...walks),borderlessWith=(...walks:Point[][])=>build(false,...walks);
function build(border:boolean,...walks:Point[][]){
  const sector=imported('SECTOR','Arribas',border?OWN_BORDER:{}),parking=imported('PARKING','Parking',{spatial:{point:{type:'Point',coordinates:walks[0]![0]},
    footprint:null,horizontalUncertaintyMetres:null,precision:'UNKNOWN',evidenceIds:[EVIDENCE]},sectorIds:[sector.record.id]});
  const graph=new Map<string,RecordState>([[sector.record.id,sector],[parking.record.id,parking]]),approaches:string[]=[];
  for(const walk of walks){
    const segment=imported('PATH_SEGMENT','Delivered walk',{line:{type:'LineString',coordinates:walk}});
    const approach=imported('APPROACH','Acesso',{sectorId:sector.record.id,parkingId:parking.record.id,segmentIds:[segment.record.id]});
    graph.set(segment.record.id,segment);graph.set(approach.record.id,approach);approaches.push(approach.record.id);
  }
  return {graph,sector:sector.record.id,approaches,outlines:new Map([[sector.record.id,outline]])};
}
const shortWalk=(endX:number):Point[]=>[[-9.003,Y],[endX,Y]];
const borderOf=(end:Point)=>nearestOnOutline(outline.footprint,end)!.coordinate as Point;
function valhalla(answer:'ROUTED'|'NO_ROUTE'|'OUTSIDE'|'DOWN'){
  const calls:{from:Point;to:Point}[]=[];
  return {calls,router:{forLines:async()=>undefined,evidence:async(_source:string,request:{route:{from:Point;to:Point}})=>{
    calls.push(request.route);
    if(answer==='DOWN')throw new ApproachNetworkUnavailable('approach_route_unavailable',503);
    const {from,to}=request.route,mid:Point=[(from[0]+to[0])/2,(from[1]+to[1])/2+0.00002];
    return {proofSha256:'b'.repeat(64),graphSha256:answer==='OUTSIDE'?null:'c'.repeat(64),coverage:answer==='OUTSIDE'?'OUTSIDE':'INSIDE',
      route:answer==='OUTSIDE'?{status:'OUTSIDE_COVERAGE'}:answer==='ROUTED'?{status:'ROUTED',coordinates:[from,mid,to],distanceMetres:90,graphSha256:'c'.repeat(64)}
        :{status:'NO_ROUTE',valhallaErrorCode:171,graphSha256:'c'.repeat(64)}};
  }} as never};
}
const records=(graph:ReadonlyMap<string,RecordState>)=>new Map([...graph].map(([id,s])=>[id,s.record]));
const apply=(graph:Map<string,RecordState>,changed:ReadonlyMap<string,RecordState>)=>{for(const [id,s] of changed)graph.set(id,s);return graph;};

describe('imported approaches end on the current sector border (user 2026-11-19)',()=>{
  it('cuts a walk that runs into the sector at its first crossing, and never edits the delivered segment',async()=>{
    const {graph,approaches,outlines}=sectorWith([[-9.003,Y],[-9.0002,Y],[-9.0001,38.7004]]);
    const segment=graph.get(approaches[0]!)!.record.segmentIds[0]!;
    const plan=await planApproachTerminals(graph,outlines,undefined);
    expect(plan.entries).toEqual([expect.objectContaining({approachId:approaches[0],outcome:'CROSSED',imported:true,finding:null,before:null,changed:true})]);
    expect(plan.changed.has(segment)).toBe(false);expect(plan.created.size).toBe(0);
    const stored=plan.changed.get(approaches[0]!)!;
    expect(stored.derivations?.approachTerminal?.cut?.at[0]).toBeCloseTo(-9.0005,9);
    expect(stored.record.approachClassification?.owner).toBe('ROCKINGEST');
    expect(stored.record.approachTerminal?.cut?.at[0]).toBeCloseTo(-9.0005,9);
    expect(stored.record.segmentIds).toEqual([segment]);
    // The presentation draws the delivered walk up to the border, not into the sector.
    const drawn=approachPresentation(stored.record,records(apply(graph,plan.changed)))!.coordinates;
    expect(drawn.at(-1)![0]).toBeCloseTo(-9.0005,9);expect(drawn.every(p=>p[0]<=-9.0005+1e-9)).toBe(true);
  });
  it('keeps the cut following the border when the outline moves, and does nothing while it stands still',async()=>{
    const {graph,approaches,outlines,sector}=sectorWith([[-9.003,Y],[-9.0002,Y]]);
    apply(graph,(await planApproachTerminals(graph,outlines,undefined)).changed);
    expect((await planApproachTerminals(graph,outlines,undefined)).changed.size).toBe(0);
    const grown:Point[]=[[-9.001,38.7],[-9,38.7],[-9,38.7005],[-9.001,38.7005],[-9.001,38.7]];
    const moved=await planApproachTerminals(graph,new Map([[sector,{footprint:{type:'Polygon',coordinates:[grown]},sha256:'d'.repeat(64)}]]),undefined);
    expect(moved.changed.get(approaches[0]!)!.derivations?.approachTerminal?.cut?.at[0]).toBeCloseTo(-9.001,9);
    expect(moved.entries[0]).toMatchObject({before:{outcome:'CROSSED',cut:[expect.closeTo(-9.0005,9),expect.closeTo(Y,9)]}});
  });
  it('reaches the border over a Valhalla route when the walk stops short, drawn as a routed path',async()=>{
    const {graph,approaches,outlines}=sectorWith(shortWalk(-9.0015)),{router,calls}=valhalla('ROUTED');
    const plan=await planApproachTerminals(graph,outlines,router);
    expect(calls).toEqual([{from:[-9.0015,Y],to:borderOf([-9.0015,Y])}]);
    expect(plan.entries[0]).toMatchObject({outcome:'EXTENDED',route:'OSM',imported:true,finding:null});
    const extension=[...plan.created][0]!,segment=plan.changed.get(extension)!.record;
    expect(segment.traceComparisons).toEqual([expect.objectContaining({mode:'ROUTE',outcome:'ROUTED',proofSha256:'b'.repeat(64),first:0,last:segment.line!.coordinates.length-1})]);
    const presented=approachPresentation(plan.changed.get(approaches[0]!)!.record,records(apply(graph,plan.changed)))!;
    expect(presented.routedRanges?.length).toBe(1);expect(presented.unverifiedRanges).toBeUndefined();
    // The next pass sees the same outline and gap: no new Valhalla call, no rewrite.
    const again=await planApproachTerminals(graph,outlines,router);
    expect(again.changed.size).toBe(0);expect(calls).toHaveLength(1);expect(again.entries[0]).toMatchObject({outcome:'EXTENDED',changed:false});
  });
  it('retires its own end when the producer re-delivers the approach with no walk (r2111, Monte da Cruz)',async()=>{
    const near=sectorWith(shortWalk(-9.0015)),{router}=valhalla('NO_ROUTE'),id=near.approaches[0]!;
    const first=await planApproachTerminals(near.graph,near.outlines,router),extension=[...first.created][0]!;
    const graph=apply(near.graph,first.changed),state=graph.get(id)!,c=state.contributions[0]!;
    // 19h withholds a whole-walk straight line: the approach comes back with segmentIds [] and the extension dangles.
    const redelivered:RecordState={...state,contributions:[{...c,revision:2,fields:{...c.fields,segmentIds:[]}}]};
    graph.set(id,{...redelivered,record:resolveRecordState(redelivered)});
    expect(graph.get(id)!.record.segmentIds).toEqual([extension]);
    const plan=await planApproachTerminals(graph,near.outlines,router);
    expect(plan.entries).toEqual([expect.objectContaining({approachId:id,outcome:'NO_WALK',changed:true,extensionId:null,
      before:expect.objectContaining({outcome:'EXTENDED',extension:true})})]);
    expect(plan.changed.get(extension)!.record.stage).toBe('ARCHIVED');expect(plan.created.size).toBe(0);
    expect(plan.changed.get(id)!.record).toMatchObject({segmentIds:[]});expect(plan.changed.get(id)!.record.approachTerminal).toBeUndefined();
    // Settled: the next pass finds nothing to do.
    expect((await planApproachTerminals(apply(graph,plan.changed),near.outlines,router)).entries).toEqual([]);
  });
  it('bridges a definite NO_ROUTE with a dashed estimated connector up to the plausibility bound only',async()=>{
    const near=sectorWith(shortWalk(-9.0015)),{router}=valhalla('NO_ROUTE');
    const plan=await planApproachTerminals(near.graph,near.outlines,router);
    expect(plan.entries[0]).toMatchObject({outcome:'EXTENDED',route:'FREE',finding:null});
    const segment=plan.changed.get([...plan.created][0]!)!.record;
    expect(segment.line!.coordinates).toHaveLength(2);
    expect(segment.pathSections?.[0]).toMatchObject({mode:'FREE',path:{classification:'ESTIMATED_CONNECTOR'}});
    expect(segment.traceComparisons).toEqual([expect.objectContaining({mode:'ROUTE',outcome:'NO_ROUTE',first:0,last:1})]);
    const presented=approachPresentation(plan.changed.get(near.approaches[0]!)!.record,records(apply(near.graph,plan.changed)))!;
    expect(presented.unverifiedRanges?.length).toBe(1);
    // Beyond 150 m (the end ~170 m out): no line, a finding.
    const far=sectorWith(shortWalk(-9.0025)),beyond=await planApproachTerminals(far.graph,far.outlines,valhalla('NO_ROUTE').router);
    expect(beyond.entries[0]!.gapMetres!).toBeGreaterThan(IMPORTED_ESTIMATED_CONNECTOR_METRES);
    expect(beyond.entries[0]).toMatchObject({outcome:'UNREACHED',finding:'NO_ROUTE_BEYOND_BOUND',extensionId:null});expect(beyond.created.size).toBe(0);
  });
  it('draws nothing outside Valhalla coverage, and defers (changing nothing) while Valhalla is down',async()=>{
    const outside=sectorWith(shortWalk(-9.0015)),plan=await planApproachTerminals(outside.graph,outside.outlines,valhalla('OUTSIDE').router);
    expect(plan.entries[0]).toMatchObject({outcome:'UNREACHED',finding:'OUTSIDE_COVERAGE'});expect(plan.created.size).toBe(0);
    const down=sectorWith(shortWalk(-9.0015)),deferred=await planApproachTerminals(down.graph,down.outlines,valhalla('DOWN').router);
    expect(deferred.deferred).toEqual(down.approaches);expect(deferred.changed.size).toBe(0);expect(deferred.entries).toEqual([]);
  });
  it('never routes an imported end over a Rockdev trail or the free search (Valhalla only, rule v4)',async()=>{
    const {graph,outlines}=sectorWith(shortWalk(-9.0015)),searched:unknown[]=[];
    // forLines also measures parkings against roads; it must never be asked to route from the walk's end.
    const plan=await planApproachTerminals(graph,outlines,{forLines:async(lines:unknown)=>{searched.push(lines);return undefined;},
      authoredTrails:async()=>{throw Error('Rockdev trails must not extend an imported end');}} as never);
    expect(plan.deferred).toHaveLength(1);
    expect(searched.some(lines=>JSON.stringify(lines)===JSON.stringify([[[-9.0015,Y],[-9.0015,Y]]]))).toBe(false);
  });
});

describe('a pass survives one approach whose planned records fail validation',()=>{
  it('reports INVALID_PLAN for it and still plans every other approach',async()=>{
    const {graph,approaches,outlines}=sectorWith([[-9.003,Y],[-9.0002,Y]],[[-9.003,38.7003],[-9.0002,38.7003]]);
    // Corrupt the first approach's delivered fields so its resolved record cannot validate (an approach never stores a line).
    const first=graph.get(approaches[0]!)!,c=first.contributions[0]!;
    const bad={...first,contributions:[{...c,fields:{...c.fields,line:{type:'LineString',coordinates:[[0,0],[1,1]]}}}]} as never;
    graph.set(approaches[0]!,bad);
    const plan=await planApproachTerminals(graph,outlines,undefined);
    expect(plan.entries.find(e=>e.approachId===approaches[0])).toMatchObject({finding:'INVALID_PLAN',changed:false});
    expect(plan.changed.has(approaches[0]!)).toBe(false);
    expect(plan.entries.find(e=>e.approachId===approaches[1])).toMatchObject({outcome:'CROSSED',changed:true});
    expect(plan.changed.has(approaches[1]!)).toBe(true);
  });
});

// 2.9.0 (e7 2026-11-21, Espinhaço 24b6f5b3): a sector with no border of its own is drawn round whatever of it has been
// delivered (one cliff: a 15 m circle). A delivered walk is never EXTENDED to that hull; it keeps its own end.
describe('a sector with no border of its own',()=>{
  const withoutBorder=(graph:Map<string,RecordState>,sector:string)=>{const s=graph.get(sector)!;
    const next={...s,contributions:s.contributions.map(c=>({...c,fields:{...c.fields,spatial:{...c.fields.spatial,footprint:null}}}))};
    graph.set(sector,{...next,record:resolveRecordState(next)});return graph;};
  it('keeps a short delivered walk\'s own end: no extension, no stored end, no Valhalla question',async()=>{
    const {graph,approaches,outlines}=borderlessWith(shortWalk(-9.0015)),{router,calls}=valhalla('ROUTED');
    const plan=await planApproachTerminals(graph,outlines,router);
    expect(plan.entries).toEqual([expect.objectContaining({approachId:approaches[0],outcome:'OWN_END',finding:'SECTOR_WITHOUT_BORDER',changed:false,extensionId:null})]);
    expect(plan.changed.size).toBe(0);expect(plan.created.size).toBe(0);expect(calls).toHaveLength(0);
  });
  it('retires an earlier owner extension and the stored end, once, and then leaves the walk alone',async()=>{
    const {graph,approaches,outlines,sector}=sectorWith(shortWalk(-9.0015)),{router}=valhalla('NO_ROUTE');
    const first=await planApproachTerminals(graph,outlines,router);apply(graph,first.changed);
    const extension=[...first.created][0]!;expect(graph.get(approaches[0]!)!.record.approachTerminal?.outcome).toBe('EXTENDED');
    withoutBorder(graph,sector);
    const plan=await planApproachTerminals(graph,outlines,router);
    expect(plan.entries[0]).toMatchObject({outcome:'OWN_END',changed:true,before:{outcome:'EXTENDED',extension:true}});
    expect(plan.changed.get(extension)!.record.stage).toBe('ARCHIVED');
    const walk=plan.changed.get(approaches[0]!)!;
    expect(walk.derivations?.approachTerminal).toBeUndefined();expect(walk.record.approachTerminal).toBeUndefined();
    expect(walk.record.segmentIds).toEqual(graph.get(approaches[0]!)!.record.segmentIds.filter(id=>id!==extension));
    apply(graph,plan.changed);
    expect((await planApproachTerminals(graph,outlines,router)).changed.size).toBe(0);
  });
  it('keeps a cut where the walk crosses the hull; an end marked short keeps its own end instead',async()=>{
    const crossing=borderlessWith([[-9.003,Y],[-9.0002,Y],[-9.0001,38.7004]]);
    expect((await planApproachTerminals(crossing.graph,crossing.outlines,undefined)).entries[0]).toMatchObject({outcome:'CROSSED'});
    const short=sectorWith(shortWalk(-9.0015)),outside=valhalla('OUTSIDE');
    apply(short.graph,(await planApproachTerminals(short.graph,short.outlines,outside.router)).changed);
    withoutBorder(short.graph,short.sector);
    const again=await planApproachTerminals(short.graph,short.outlines,outside.router);
    expect(again.entries[0]).toMatchObject({outcome:'OWN_END',changed:true,before:{outcome:'UNREACHED',extension:false}});
    expect(again.changed.get(short.approaches[0]!)!.record.approachTerminal).toBeUndefined();expect(outside.calls).toHaveLength(1);
  });
});

// 2.10.0 (e7 2026-11-21): a walk that names the rock it reaches is judged at its end against that rock, not a sector hull.
describe('a walk that names the rock it reaches',()=>{
  const rockAt=(x:number,precision:'APPROXIMATE'|'SKETCH',sector:string)=>imported('CLIFF','Baieta',{parentId:sector,
    spatial:{point:{type:'Point',coordinates:[x,Y]},footprint:null,precision,horizontalUncertaintyMetres:precision==='SKETCH'?600:20,evidenceIds:[EVIDENCE]}});
  const naming=(rockId:string,setup:ReturnType<typeof borderlessWith>)=>{const id=setup.approaches[0]!,s=setup.graph.get(id)!;
    const next={...s,contributions:s.contributions.map(c=>({...c,fields:{...c.fields,rockIds:[rockId]}}))};
    setup.graph.set(id,{...next,record:resolveRecordState(next)});return setup;};
  it('cuts the walk where it reaches its placed rock, even on a sector with no border of its own',async()=>{
    const setup=borderlessWith(shortWalk(-9.0015)),rock=rockAt(-9.0016,'APPROXIMATE',setup.sector);
    setup.graph.set(rock.record.id,rock);naming(rock.record.id,setup);
    const plan=await planApproachTerminals(setup.graph,setup.outlines,undefined);
    expect(plan.entries[0]).toMatchObject({outcome:'CROSSED'});
    expect(plan.changed.get(setup.approaches[0]!)!.derivations?.approachTerminal?.outlineSha256).toBe(rockTargetOutline({rockIds:[rock.record.id]},setup.graph)!.sha256);
  });
  it('ignores a rock placed only by a sketch (which place, not where): the walk keeps its own end',async()=>{
    const setup=borderlessWith(shortWalk(-9.0015)),rock=rockAt(-9.0016,'SKETCH',setup.sector);
    setup.graph.set(rock.record.id,rock);naming(rock.record.id,setup);
    expect(rockTargetOutline({rockIds:[rock.record.id]},setup.graph)).toBeUndefined();
    expect((await planApproachTerminals(setup.graph,setup.outlines,undefined)).entries[0]).toMatchObject({outcome:'OWN_END'});
  });
  it('draws a placed rock as its outline, or its point with 15 m round it, and skips archived ones',()=>{
    const {graph,sector}=borderlessWith(shortWalk(-9.0015)),point=rockAt(-9.0016,'APPROXIMATE',sector);graph.set(point.record.id,point);
    const ring=rockTargetOutline({rockIds:[point.record.id]},graph)!.footprint;
    expect(ring.type).toBe('Polygon');expect((ring.coordinates[0] as unknown[]).length).toBe(33);
    const outlined=imported('BOULDER','Bloco',{parentId:sector,spatial:{point:null,footprint:{type:'Polygon',coordinates:[SQUARE]},precision:'APPROXIMATE',horizontalUncertaintyMetres:null,evidenceIds:[EVIDENCE]}});
    graph.set(outlined.record.id,outlined);
    expect(rockTargetOutline({rockIds:[outlined.record.id]},graph)!.footprint).toEqual({type:'Polygon',coordinates:[SQUARE]});
    const gone=imported('CLIFF','Gone',{parentId:sector,stage:'ARCHIVED',spatial:point.record.spatial});graph.set(gone.record.id,gone);
    expect(rockTargetOutline({rockIds:[gone.record.id,point.record.id]},graph)!.sha256).toBe(rockTargetOutline({rockIds:[point.record.id]},graph)!.sha256);
  });
  it('judges a walk serving two rocks against both, whichever order it lists them (e7: Força na Verga and Moedinhas)',async()=>{
    const build=(order:'ab'|'ba')=>{const setup=borderlessWith(shortWalk(-9.0015)),a=rockAt(-9.0016,'APPROXIMATE',setup.sector),b=rockAt(-9.0004,'APPROXIMATE',setup.sector);
      setup.graph.set(a.record.id,a);setup.graph.set(b.record.id,b);return {setup,a,b,ids:order==='ab'?[a.record.id,b.record.id]:[b.record.id,a.record.id]};};
    const {setup,a,b}=build('ab');
    const forward=rockTargetOutline({rockIds:[a.record.id,b.record.id]},setup.graph)!,backward=rockTargetOutline({rockIds:[b.record.id,a.record.id]},setup.graph)!;
    expect(forward.footprint.type).toBe('MultiPolygon');expect(backward).toEqual(forward);
    const first=await planApproachTerminals(naming(a.record.id,setup).graph,setup.outlines,undefined);
    const id=setup.approaches[0]!,s0=setup.graph.get(id)!;
    const both=(ids:string[])=>{const next={...s0,contributions:s0.contributions.map(c=>({...c,fields:{...c.fields,rockIds:ids}}))};setup.graph.set(id,{...next,record:resolveRecordState(next)});};
    both([a.record.id,b.record.id]);const ab=(await planApproachTerminals(setup.graph,setup.outlines,undefined)).changed.get(id)!.derivations?.approachTerminal;
    both([b.record.id,a.record.id]);const ba=(await planApproachTerminals(setup.graph,setup.outlines,undefined)).changed.get(id)!.derivations?.approachTerminal;
    expect(ab).toEqual(ba);expect(ab?.outcome).toBe('CROSSED');expect(first.entries[0]).toMatchObject({outcome:'CROSSED'});
  });
});

// 2.11.0 (rules 7; user 2026-11-21, Altos Picos): "you could take existing trails to much closer and only then is no route
// truthful". The real walk: Valhalla's route from the parking to the network point nearest the guide's end, then a route
// stub (88 m) to that end, which lies 22 m inside the sector's border. The mapped path passes 19 m from the border earlier.
describe('a delivered walk ending in a route stub (Altos Picos)',()=>{
  const altos=JSON.parse(readFileSync(new URL('../../../test/fixtures/approach-altos-picos.json',import.meta.url),'utf8')) as
    {parking:Point;to:Point;shape:Point[];footprint:{type:'Polygon';coordinates:Point[][]}};
  const path=(classification:string,kind:string)=>({schemaVersion:1,segmentId:randomUUID(),revision:1,classification,
    sources:[{sourceId:'valhalla',edition:'c'.repeat(64),kind,permission:'UNKNOWN',recordedAt:'2026-11-21T12:51:47.906Z'}],
    evidence:{method:'UNKNOWN',notes:'',photoIds:[]},attributes:{},derivedFrom:[]});
  function stubbed(border:boolean){
    const mapped:Point[]=[altos.parking,...altos.shape],line:Point[]=[...mapped,altos.to];
    const sector=imported('SECTOR','Altos Picos',border?{spatial:{point:null,footprint:altos.footprint,precision:'APPROXIMATE',horizontalUncertaintyMetres:null,evidenceIds:[EVIDENCE]}}:{});
    const parking=imported('PARKING','Altos Picos',{spatial:{point:{type:'Point',coordinates:altos.parking},footprint:null,horizontalUncertaintyMetres:null,
      precision:'APPROXIMATE',evidenceIds:[EVIDENCE]},sectorIds:[sector.record.id]});
    const segment=imported('PATH_SEGMENT','Approach segment',{line:{type:'LineString',coordinates:line},
      pathSections:[{mode:'FREE',coordinates:mapped,path:path('PHYSICAL_PATH','OSM')},{mode:'FREE',coordinates:[altos.shape.at(-1)!,altos.to],path:path('ESTIMATED_CONNECTOR','OSM')}],
      traceComparisons:[{mode:'ROUTE',proofSha256:'b'.repeat(64),graphSha256:'c'.repeat(64),first:0,last:1,outcome:'ROUTED',chunkId:randomUUID(),traceSha256:'d'.repeat(64)}]});
    const approach=imported('APPROACH','Approach',{sectorId:sector.record.id,parkingId:parking.record.id,segmentIds:[segment.record.id]});
    const graph=new Map<string,RecordState>([[sector.record.id,sector],[parking.record.id,parking],[segment.record.id,segment],[approach.record.id,approach]]);
    return {graph,approach:approach.record.id,segment:segment.record.id,outlines:new Map([[sector.record.id,{footprint:altos.footprint,sha256:'e'.repeat(64)}]])};
  }
  it('is cut at the mapped point nearest the border and finished straight from there, not along its 88 m stub',async()=>{
    const {graph,approach,segment,outlines}=stubbed(true),{router,calls}=valhalla('NO_ROUTE');
    const plan=await planApproachTerminals(graph,outlines,router);
    expect(plan.entries[0]).toMatchObject({approachId:approach,outcome:'EXTENDED',route:'FREE',imported:true,finding:null});
    const terminal=plan.changed.get(approach)!.derivations!.approachTerminal!;
    expect(terminal.cut?.segment).toBe(0);expect(terminal.gapMetres!).toBeLessThan(20);expect(terminal.gapMetres!).toBeGreaterThan(10);
    // The one Valhalla question asked: from that point to the nearest border point (the stub's end is never routed from).
    expect(calls).toEqual([{from:terminal.cut!.at,to:nearestOnOutline(altos.footprint as never,terminal.cut!.at)!.coordinate}]);
    expect(plan.changed.has(segment)).toBe(false);
    const presented=approachPresentation(plan.changed.get(approach)!.record,records(apply(graph,plan.changed)))!;
    // Drawn: the mapped path up to the cut (routed, solid), then the dashed unverified finish to the border.
    expect(presented.coordinates.at(-2)).toEqual(terminal.cut!.at);expect(presented.unverifiedRanges).toEqual([[presented.coordinates.length-2,presented.coordinates.length-1]]);
    expect(presented.coordinates.some(p=>p[0]===altos.to[0]&&p[1]===altos.to[1])).toBe(false);
    // The same outline next pass: unchanged, no new question.
    apply(graph,plan.changed);const again=await planApproachTerminals(graph,outlines,router);
    expect(again.changed.size).toBe(0);expect(calls).toHaveLength(1);
  });
  it('keeps its own end, stub included, on a sector with no border of its own',async()=>{
    const {graph,approach,outlines}=stubbed(false),{router,calls}=valhalla('NO_ROUTE');
    const plan=await planApproachTerminals(graph,outlines,router);
    expect(plan.entries[0]).toMatchObject({approachId:approach,outcome:'OWN_END',finding:'SECTOR_WITHOUT_BORDER'});expect(calls).toHaveLength(0);
  });
});
