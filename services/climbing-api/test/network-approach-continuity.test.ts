import {randomUUID,createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {describe,it,expect} from 'vitest';
import {accessRecord,projectAccess} from '../../../src/climbing/access-projection.js';
import {approachPresentation} from '../../../src/climbing/access-presentation.js';
import {contribute,newHumanRecord,newSourceRecord,editRecord,type RecordState} from '../../../src/climbing/record-state.js';
import {assertClimbingGraph,type ClimbingRecord} from '../../../src/climbing/model.js';
import {approachLength,type ApproachCoordinate,type ApproachNetworkManifest,type ApproachNetworkShard} from '../../../src/climbing/approach-network.js';
import {canonicalJson} from '../../../src/map/canonical-json.js';
import {ImportApproachNetwork} from '../src/approach-network-client.js';
import {authoredParkingRoute,authoredTrailLines} from '../src/authored-parking-route.js';
import {planApproachTerminals} from '../src/approach-terminals.js';
import {importedApproachLines,planSourceProjection,type SourceHead} from '../src/source-projection.js';
import {sourcePayload} from './source-fixtures.js';
import type {SectorPolygon} from '../../../src/map/approach-clip.js';
const shard=JSON.parse(readFileSync(new URL('../../../test/fixtures/barco-network-shard.json',import.meta.url),'utf8')) as ApproachNetworkShard;
const fixture=JSON.parse(readFileSync(new URL('../../../test/fixtures/barco-network-route.json',import.meta.url),'utf8')) as {
 source:{line:{coordinates:ApproachCoordinate[]};parking:{point:ApproachCoordinate}};outline:SectorPolygon;expected:{lengthMetres:number}};
const sha=(s:string|Buffer)=>createHash('sha256').update(s).digest('hex');
const human=(record:ClimbingRecord):[string,RecordState]=>[record.id,newHumanRecord(record)];
function network(){const bytes=Buffer.from(JSON.stringify(shard));
 const manifest:ApproachNetworkManifest={schemaVersion:1,contract:'topomare.rockdev.approach-network.v1',releaseId:shard.releaseId,
  createdAt:'2026-11-10T00:00:00Z',source:{kind:'OSM_HIGHWAY',snapshot:'2026-10-22',sha256:'a'.repeat(64),license:'ODbL-1.0',attribution:'OpenStreetMap contributors'},
  shards:[{shardId:shard.shardId,bounds:shard.bounds,sha256:sha(bytes),byteSize:bytes.length,path:'approach-network/fixture.json'}]};
 const binding={releaseId:shard.releaseId,manifestSha256:sha(canonicalJson(manifest))};
 return new ImportApproachNetwork({current:async()=>binding,manifest:async()=>({manifest,sha256:binding.manifestSha256}),shard:async()=>bytes});
}
const apply=(plan:ReturnType<typeof planSourceProjection>,before:ReadonlyMap<string,RecordState>)=>{const graph=new Map(before),aliases=new Map<string,string>();
 for(const item of plan){const old=graph.get(item.id);graph.set(item.id,old?contribute(old,item.contribution):newSourceRecord(item.id,item.contribution));
  for(const alias of item.aliases)aliases.set(alias,item.id);}
 return {graph,aliases};};
const point=(x:number,y=0):ApproachCoordinate=>[-8+x/85_180,40+y/111_195];
function path(coordinates:ApproachCoordinate[],visibility:ClimbingRecord['visibility']='PUBLIC',nodeIds?:string[]){
 const record=accessRecord(randomUUID(),'PATH_SEGMENT','Authored path',visibility);record.line={type:'LineString',coordinates};
 if(nodeIds)record.pathSections=[{mode:'FREE',coordinates,topology:{nodeIds},backing:'ROCKDEV'}];return record;
}

describe('owner imported access routing',()=>{
 it('projects the actual source onto its mapped attachments, and the owner keeps only the imported end on the border',async()=>{
  const region=accessRecord(randomUUID(),'REGION','Region','PUBLIC'),area={...accessRecord(randomUUID(),'AREA','Area','PUBLIC'),parentId:region.id},
   sector={...accessRecord(randomUUID(),'SECTOR','Barco','PUBLIC'),parentId:area.id};
  const base=new Map([region,area,sector].map(human)),aliases=new Map([['climbing_ingest:guide:barco',sector.id]]),
   fact={...sourcePayload().facts[0]!,sourceSubjectId:'barco',subjectKind:'sector' as const,field:'approach_route',value:fixture.source},
   heads:SourceHead[]=[{sourceSystem:'CLIMBING_INGEST',sourceId:'guide',sequence:1,receivedAt:'2026-11-10T00:00:00Z',fact}],
   provider=network(),router=await provider.forLines(importedApproachLines(heads,base)),
   first=apply(planSourceProjection(heads,base,aliases,{approachNetwork:router}),base);
  const approach=[...first.graph.values()].find(s=>s.record.kind==='APPROACH')!.record;
  const imported=approach.segmentIds.map(id=>first.graph.get(id)!.record);
  expect(imported).toHaveLength(2);expect(imported[0]!.name).toBe('Parking connection');
  expect(imported[0]!.pathSections![0]!.mode).toBe('FOLLOW');expect(imported[0]!.description).not.toMatch(/not mapped/);
  const outlines=new Map([[sector.id,{footprint:fixture.outline,sha256:'b'.repeat(64)}]]);
  // 2.9.0: on a sector with no border of its own the delivered walk keeps its own end (nothing stored, no Valhalla question).
  expect((await planApproachTerminals(first.graph,outlines,provider,new Set([approach.id]))).entries)
    .toEqual([expect.objectContaining({approachId:approach.id,outcome:'OWN_END',finding:'SECTOR_WITHOUT_BORDER',changed:false})]);
  // The rest of this test is about a sector that states its border (its outline): there the end waits for Valhalla.
  const stated=first.graph.get(sector.id)!;first.graph.set(sector.id,{...stated,record:{...stated.record,spatial:{...stated.record.spatial,footprint:fixture.outline}}});
  const terminal=await planApproachTerminals(first.graph,outlines,provider,new Set([approach.id]));
  // User 2026-11-19 supersedes the 2026-11-18 skip: the owner stores where an imported walk meets the CURRENT outline
  // (its end), never editing or adding to the producer's delivered segments, and a second pass changes nothing.
  // This fixture's walk stops short of its outline and its network has no Valhalla route service, so the end is
  // deferred: nothing is written until Valhalla answers (approach-terminals-imported.test.ts covers the answers).
  expect(terminal.deferred).toEqual([approach.id]);expect(terminal.entries).toEqual([]);
  expect(terminal.changed.size).toBe(0);expect(terminal.created.size).toBe(0);
  for(const id of approach.segmentIds)expect(terminal.changed.has(id)).toBe(false);
  const after=new Map(first.graph);for(const [id,s] of terminal.changed)after.set(id,s);
  expect((await planApproachTerminals(after,outlines,provider,new Set([approach.id]))).changed.size).toBe(0);
  const records=new Map([...after].map(([id,s])=>[id,s.record]));
  assertClimbingGraph([...records.values()]);
  expect(records.get(approach.id)!.approachTerminal).toBeUndefined();
  expect(records.get(approach.id)!.segmentIds).toEqual(approach.segmentIds);
  // A redelivery's projection does not fight the stored end.
  expect(planSourceProjection(heads,after,new Map([...aliases,...first.aliases]),{approachNetwork:router})).toEqual([]);
  // The raw source claim is immutable; projection never edits its printed/map-linked line.
  expect(heads[0]!.fact.value).toEqual(fixture.source);
 });
 it('uses explicit authored topology and cannot infer a junction at an overlapping coordinate',()=>{
  const shared=randomUUID(),a=path([point(0),point(20),point(20,20)],'PUBLIC',[randomUUID(),randomUUID(),shared]),
   b=path([point(20,20),point(50,20),point(50)],'PUBLIC',[shared,randomUUID(),randomUUID()]),graph=new Map([a,b].map(human));
  const before=structuredClone([...graph.values()]),route=authoredParkingRoute(graph,point(0,-3),point(50),'PUBLIC',100,300)!;
  expect(route.coordinates).toContainEqual(point(20,20));expect(route.coordinates).toContainEqual(point(50,20));
  expect(route.distanceMetres).toBeCloseTo(93,0);expect([...graph.values()]).toEqual(before);
  const independent=structuredClone(b);independent.pathSections![0]={...independent.pathSections![0]!,topology:{nodeIds:[randomUUID(),randomUUID(),randomUUID()]}};
  expect(authoredParkingRoute(new Map([a,independent].map(human)),point(0,-3),point(50),'PUBLIC',100,300)).toBeUndefined();
 });
 it('retains every vertex of a dense authored route without exhausting section limits',()=>{
  const points=Array.from({length:350},(_,i)=>point(i*100/349)),trail=path(points),route=authoredParkingRoute(new Map([human(trail)]),point(0,-3),points.at(-1)!,'PUBLIC',100,300)!;
  expect(route).toBeDefined();expect(route.sections.length).toBeLessThanOrEqual(3);expect(route.coordinates.slice(1)).toEqual(points);
 });
 it('binds merged partial and reverse shared-path spans to their exact existing traversal fractions',()=>{
  const trail=path([point(0),point(25),point(50),point(75),point(100)]),metadata={schemaVersion:1 as const,segmentId:trail.id,revision:3,classification:'PHYSICAL_PATH' as const,
    sources:[{sourceId:'authored-fixture',edition:'original',kind:'GPS' as const,permission:'ALLOWED' as const,recordedAt:'2026-11-10T00:00:00Z'}],
    evidence:{method:'GPS' as const,notes:'Authored fixture',photoIds:[]},attributes:{},derivedFrom:[]};
  trail.pathSections=[{mode:'FREE',coordinates:trail.line!.coordinates,path:metadata}];const graph=new Map([human(trail)]),before=structuredClone(trail);
  for(const [start,end] of [[20,80],[80,20]]){const route=authoredParkingRoute(graph,point(start!,-3),point(end!),'PUBLIC',100,300)!;
    const mapped=route.sections.filter(section=>section.mode==='FREE'&&section.backing==='ROCKDEV');expect(mapped).toHaveLength(1);
    expect(mapped[0]).toMatchObject({path:metadata,traversal:{fromFraction:expect.closeTo(start!/100,8),toFraction:expect.closeTo(end!/100,8)}});
    expect(mapped[0]!.coordinates).toContainEqual(point(50));
  }
  expect(trail).toEqual(before);
 });
 it('terminal candidates exclude coarse imports, restricted and off-path geometry but retain human adoption',()=>{
  const trail=path([point(0),point(30)]),{id,revision:_revision,...fields}=trail,
   source=newSourceRecord(id,{key:'source_access:coarse',revision:1,withdrawn:false,fields,claimIds:[]});
  expect(authoredTrailLines(source,'PUBLIC')).toEqual([]);
  const edited=editRecord(source,{mutationId:randomUUID(),expectedRevision:source.record.revision,reset:[],patch:{line:trail.line}});
  expect(authoredTrailLines(edited,'PUBLIC')).toEqual([trail.line!.coordinates]);
  const shared=path([point(0),point(30)]);expect(authoredTrailLines(newHumanRecord(shared),'PUBLIC')).toEqual([shared.line!.coordinates]);
  const metadata={schemaVersion:1 as const,segmentId:id,revision:1,classification:'OFF_PATH' as const,sources:[{sourceId:'fixture',edition:'original',kind:'UNKNOWN' as const,permission:'UNKNOWN' as const,recordedAt:'2026-11-10T00:00:00Z'}],evidence:{method:'UNKNOWN' as const,notes:'Fixture',photoIds:[]},attributes:{},derivedFrom:[]};
  const off={...trail,pathSections:[{mode:'FREE' as const,coordinates:trail.line!.coordinates,path:metadata}]};
  expect(authoredTrailLines(newHumanRecord(off),'PUBLIC')).toEqual([]);
  const forbidden={...off,pathSections:[{...off.pathSections[0]!,path:{...metadata,classification:'PHYSICAL_PATH' as const,attributes:{foot:'no' as const}}}]};
  expect(authoredTrailLines(newHumanRecord(forbidden),'PUBLIC')).toEqual([]);
  const sidepath={...off,pathSections:[{...off.pathSections[0]!,path:{...metadata,classification:'PHYSICAL_PATH' as const,attributes:{tags:{foot:'use_sidepath'}}}}]};
  expect(authoredTrailLines(newHumanRecord(sidepath),'PUBLIC')).toEqual([]);
  expect(authoredParkingRoute(new Map([human(sidepath)]),point(0,-3),point(30),'PUBLIC',100,300)).toBeUndefined();
 });
 it('shares authored paths while excluding source-generated and owner-generated paths',()=>{
  const trail=path([point(0),point(20,20),point(50)]),graph=new Map([human(trail)]);
  for(const visibility of ['PUBLIC','MEMBERS'] as const)expect(authoredParkingRoute(graph,point(0,-3),point(50),visibility,100,300)).toBeDefined();
  expect(authoredParkingRoute(graph,point(0,-3),point(50),'PRIVATE',100,300)).toBeDefined();
  const state=graph.get(trail.id)!;graph.set(trail.id,{...state,createdByHuman:false,generatedByOwner:true,corrections:{}});
  expect(authoredParkingRoute(graph,point(0,-3),point(50),'PRIVATE',100,300)).toBeUndefined();
  const {id:_id,revision:_revision,...fields}=trail;graph.set(trail.id,newSourceRecord(trail.id,{key:'source_access:fixture',revision:1,withdrawn:false,fields,claimIds:[]}));
  expect(authoredParkingRoute(graph,point(0,-3),point(50),'PRIVATE',100,300)).toBeUndefined();
 });
 it('source projection preserves an explicit human geometry correction',()=>{
  const trail=path([point(0),point(50)],'PUBLIC',[randomUUID(),randomUUID()]),{id,revision:_revision,...fields}=trail,source=newSourceRecord(id,{key:'fixture',revision:1,withdrawn:false,fields,claimIds:[]}),
   edited=editRecord(source,{mutationId:randomUUID(),expectedRevision:source.record.revision,reset:[],patch:{line:{type:'LineString',coordinates:[point(0),point(25,20),point(50)]}}}),
   result=contribute(edited,{key:'fixture',revision:2,withdrawn:false,fields:{...fields,line:{type:'LineString',coordinates:[point(0,2),point(50,2)]},pathSections:[{mode:'FREE',coordinates:[point(0,2),point(50,2)]}]},claimIds:[]});
  expect(result.record.line).toEqual(edited.record.line);expect(result.record.pathSections).toBeUndefined();expect(result.corrections).toEqual(edited.corrections);
  const authored=newHumanRecord(trail),changed=editRecord(authored,{mutationId:randomUUID(),expectedRevision:authored.record.revision,reset:[],patch:{line:edited.record.line}});
  expect(changed.record.line).toEqual(edited.record.line);expect(changed.record.pathSections).toBeUndefined();
 });
});
