import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {newSourceRecord,resolveRecordState,type RecordState} from '../../../src/climbing/record-state.js';
import {approachPresentation,shownPreferred} from '../../../src/climbing/access-presentation.js';
import type {ClimbingRecord} from '../../../src/climbing/model.js';
import {emptySourceFields} from '../src/source-record.js';
import {planApproachTerminals,type PublishedOutline} from '../src/approach-terminals.js';
import {planComputedApproaches,computedApproachIdentity,COMPUTED_APPROACH_NAME} from '../src/computed-approaches.js';
import {planApproachDerivations} from '../src/approach-derivations.js';
import {ApproachNetworkUnavailable} from '../src/approach-network-client.js';

// Praia da Adraga (2026-11-19): the guide gives the parking and states no walk; the boulders are by the lot.
const SOURCE='4f643465-c4a3-40e7-9366-c5afbcea65b8',EVIDENCE='5d1c2a7e-3b4f-4e6a-8c9d-0e1f2a3b4c5d',Y=38.70025;
type Point=[number,number];
const SQUARE:Point[]=[[-9.0005,38.7],[-9,38.7],[-9,38.7005],[-9.0005,38.7005],[-9.0005,38.7]];
const outline:PublishedOutline={footprint:{type:'Polygon',coordinates:[SQUARE]},sha256:'a'.repeat(64)};
function imported(kind:ClimbingRecord['kind'],name:string,extra:Record<string,unknown>={}):RecordState{
  const id=randomUUID(),fields=emptySourceFields(kind,name) as Record<string,unknown>;
  Object.assign(fields,{stage:'DEVELOPMENT_ADVANCED',sources:[{sourceId:SOURCE,subjectId:id}],...extra});
  return newSourceRecord(id,{key:`rocksuite:${SOURCE}:${id}`,revision:1,withdrawn:false,fields:fields as never,claimIds:[]});
}
function adraga(parkingAt:Point=[-9.0015,Y]){
  const sector=imported('SECTOR','Praia da Adraga',{approachNotStated:{evidenceIds:[EVIDENCE]}});
  const parking=imported('PARKING','Parque da Adraga',{spatial:{point:{type:'Point',coordinates:parkingAt},footprint:null,horizontalUncertaintyMetres:null,
    precision:'UNKNOWN',evidenceIds:[EVIDENCE]},sectorIds:[sector.record.id]});
  return {graph:new Map<string,RecordState>([[sector.record.id,sector],[parking.record.id,parking]]),sector:sector.record.id,parking:parking.record.id,
    outlines:new Map([[sector.record.id,outline]])};
}
function valhalla(answer:'ROUTED'|'NO_ROUTE'|'DOWN'){
  let calls=0;
  return {get calls(){return calls;},router:{evidence:async(_s:string,request:{route:{from:Point;to:Point}})=>{calls++;
    if(answer==='DOWN')throw new ApproachNetworkUnavailable('approach_route_unavailable',503);
    const {from,to}=request.route,mid:Point=[(from[0]+to[0])/2,from[1]+0.00003];
    return {proofSha256:'b'.repeat(64),graphSha256:'c'.repeat(64),coverage:'INSIDE',route:answer==='ROUTED'?
      {status:'ROUTED',coordinates:[from,mid,to],distanceMetres:90,graphSha256:'c'.repeat(64)}:{status:'NO_ROUTE',valhallaErrorCode:171,graphSha256:'c'.repeat(64)}};
  }} as never};
}
const apply=(graph:Map<string,RecordState>,changed:ReadonlyMap<string,RecordState>)=>{for(const [id,s] of changed)graph.set(id,s);return graph;};
const records=(graph:ReadonlyMap<string,RecordState>)=>new Map([...graph].map(([id,s])=>[id,s.record]));

describe('the owner computes a walk where the guide states none (Praia da Adraga)',()=>{
  it('routes the parking to the sector border, labels it computed, ends it on the border and prefers it',async()=>{
    const {graph,sector,parking,outlines}=adraga(),network=valhalla('ROUTED');
    const plan=await planComputedApproaches(graph,outlines,network.router);
    const id=computedApproachIdentity(sector);
    expect(plan.entries).toEqual([expect.objectContaining({sectorId:sector,approachId:id,parkingId:parking,outcome:'CREATED',route:'ROUTED'})]);
    apply(graph,plan.changed);
    const approach=graph.get(id)!;
    expect(approach.generatedByOwner).toBe(true);
    expect(approach.record).toMatchObject({kind:'APPROACH',name:COMPUTED_APPROACH_NAME,sectorId:sector,parkingId:parking,
      computedApproach:{method:'COMPUTED_FROM_PARKING_V1',route:'ROUTED'}});
    const walk=graph.get(approach.record.segmentIds[0]!)!.record;
    expect(walk.traceComparisons).toEqual([expect.objectContaining({mode:'ROUTE',outcome:'ROUTED'})]);
    apply(graph,(await planApproachTerminals(graph,outlines,undefined)).changed);
    expect(graph.get(id)!.record.approachTerminal?.outcome).toMatch(/ON_BORDER|CROSSED/u);
    apply(graph,(await planApproachDerivations(graph,undefined)).changed);
    expect(graph.get(id)!.record.approachPreference).toMatchObject({preferred:true,basis:'SINGLE_CANDIDATE'});
    expect(shownPreferred(graph.get(id)!.record)).toBe(true);
    expect(approachPresentation(graph.get(id)!.record,records(graph))!.coordinates[0]).toEqual([-9.0015,Y]);
    // Unchanged parking and outline: no Valhalla call, no write.
    const again=valhalla('ROUTED'),second=await planComputedApproaches(graph,outlines,again.router);
    expect(second.changed.size).toBe(0);expect(again.calls).toBe(0);expect(second.entries[0]).toMatchObject({outcome:'UNCHANGED'});
  });
  it('bridges a definite NO_ROUTE with a dashed estimated connector only up to 150 m',async()=>{
    const near=adraga([-9.0015,Y]),plan=await planComputedApproaches(near.graph,near.outlines,valhalla('NO_ROUTE').router);
    expect(plan.entries[0]).toMatchObject({outcome:'CREATED',route:'ESTIMATED_CONNECTOR'});
    const walk=[...plan.changed.values()].find(s=>s.record.kind==='PATH_SEGMENT')!.record;
    expect(walk.pathSections?.[0]).toMatchObject({mode:'FREE',path:{classification:'ESTIMATED_CONNECTOR'}});
    const far=adraga([-9.004,Y]),refused=await planComputedApproaches(far.graph,far.outlines,valhalla('NO_ROUTE').router);
    expect(refused.changed.size).toBe(0);expect(refused.entries.at(-1)).toMatchObject({outcome:'NO_ROUTE_BEYOND_BOUND'});
  });
  it('defers while Valhalla is down, and needs no walk when the parking is inside the sector',async()=>{
    const down=adraga(),plan=await planComputedApproaches(down.graph,down.outlines,valhalla('DOWN').router);
    expect(plan.deferred).toEqual([down.sector]);expect(plan.changed.size).toBe(0);
    const inside=adraga([-9.0002,Y]),none=await planComputedApproaches(inside.graph,inside.outlines,valhalla('ROUTED').router);
    expect(none.changed.size).toBe(0);expect(none.entries.at(-1)).toMatchObject({outcome:'PARKING_INSIDE'});
  });
  it('retires the computed walk when a source walk arrives, and keeps one a person adopted',async()=>{
    const {graph,sector,parking,outlines}=adraga(),id=computedApproachIdentity(sector);
    apply(graph,(await planComputedApproaches(graph,outlines,valhalla('ROUTED').router)).changed);
    const walk=imported('APPROACH','Acesso',{sectorId:sector,parkingId:parking,segmentIds:[]});graph.set(walk.record.id,walk);
    const retired=await planComputedApproaches(graph,outlines,valhalla('ROUTED').router);
    expect(retired.entries[0]).toMatchObject({outcome:'RETIRED'});expect([...retired.changed.values()].every(s=>s.record.stage==='ARCHIVED')).toBe(true);
    // Adopted: a person's edit keeps it, whatever arrives later.
    const fresh=adraga(),freshId=computedApproachIdentity(fresh.sector);
    apply(fresh.graph,(await planComputedApproaches(fresh.graph,fresh.outlines,valhalla('ROUTED').router)).changed);
    const mine=fresh.graph.get(freshId)!,edited={...mine,corrections:{description:'Walk down the steps by the café'}};
    fresh.graph.set(freshId,{...edited,record:resolveRecordState(edited)});
    const kept=await planComputedApproaches(fresh.graph,fresh.outlines,valhalla('ROUTED').router);
    expect(kept.changed.size).toBe(0);expect(kept.entries[0]).toMatchObject({outcome:'ADOPTED'});
  });
});
