import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {reduceAccessCommand} from '../src/climbing/access-state.js';
import {accessRecord,projectAccess,accessOwnerContext} from '../src/climbing/access-projection.js';
import {assertClimbingGraph,type ClimbingRecord} from '../src/climbing/model.js';
import type {AccessCommand} from '../src/climbing/access-command.js';
import {ClimbingExplorerIndex} from '../src/climbing/explorer.js';
import {ClimbingEditorPlacesIndex} from '../src/climbing/editor-places.js';

const now='2026-11-06T12:00:00Z',actor=randomUUID(),mutation=()=>({mutationId:randomUUID(),observedAt:now});
function fixture(){
  const region=accessRecord(randomUUID(),'REGION','Region','MEMBERS'),area={...accessRecord(randomUUID(),'AREA','Area','MEMBERS'),parentId:region.id};
  const sector=(name:string)=>({...accessRecord(randomUUID(),'SECTOR',name,'MEMBERS'),parentId:area.id,
    spatial:{point:{type:'Point' as const,coordinates:[-8,40] as [number,number]},footprint:{type:'Polygon' as const,
      coordinates:[[[-8.001,39.999],[-7.999,39.999],[-7.999,40.001],[-8.001,40.001],[-8.001,39.999]]] as [number,number][][]},
      precision:'UNKNOWN' as const,horizontalUncertaintyMetres:null,evidenceIds:[]}});
  const a=sector('A'),b=sector('B'),records=new Map<string,ClimbingRecord>([region,area,a,b].map(r=>[r.id,r]));
  const apply=(command:AccessCommand)=>{const result=reduceAccessCommand(records,command,actor,now);
    for(const [id,r] of result.changed)records.set(id,r);assertClimbingGraph([...records.values()]);return result;};
  const parking=randomUUID(),group=randomUUID(),segment=randomUUID(),pathA=randomUUID(),pathB=randomUUID();
  apply({operation:'CREATE_PARKING',request:{...mutation(),parkingId:parking,name:'Parking',placeIds:[area.id],
    location:{type:'Point',coordinates:[-8.01,40]},provenance:{source:'MANUAL'}}});
  const create={operation:'CREATE' as const,request:{...mutation(),approachId:group,name:'Walk',parkingId:parking,
    segments:[{segmentId:segment,sections:[{mode:'FREE' as const,coordinates:[[-8.01,40],[-8,40]] as [number,number][]}]}],
    paths:[pathA,pathB].map(pathId=>({pathId,segmentIds:[segment],notes:'',characteristics:[]})),
    owners:[{sectorId:a.id,pathId:pathA},{sectorId:b.id,pathId:pathB}]}};
  apply(create);
  const view=()=>projectAccess([...records.values()]);
  return {records,apply,view,a,b,parking,group,segment,pathA,pathB,create};
}
describe('owner access commands',()=>{
  it('edits notes without moving a retained source path to its parking, while new geometry must connect',()=>{
    const f=fixture(),parking=f.records.get(f.parking)!;
    f.records.set(parking.id,{...parking,spatial:{...parking.spatial,point:{type:'Point',coordinates:[-8.0101,40]}}});
    const before=f.view().approaches[0]!,coordinates=structuredClone(before.paths[0]!.coordinates);
    f.apply({operation:'PATH',id:f.group,pathId:f.pathA,request:{...mutation(),selectedSectorIds:[f.a.id],
      ownerContext:f.view().ownerContext,notes:{expectedRevision:1,value:'Retain the source route'}}});
    expect(f.view().approaches[0]!.paths.find(p=>p.pathId===f.pathA)!.coordinates).toEqual(coordinates);
    expect(f.records.get(parking.id)).toEqual({...parking,spatial:{...parking.spatial,point:{type:'Point',coordinates:[-8.0101,40]}}});
    expect(()=>f.apply({operation:'SEGMENT',id:f.group,segmentId:f.segment,request:{...mutation(),expectedSegmentRevision:1,
      selectedOwners:[{sectorId:f.a.id,pathId:f.pathA}],ownerContext:f.view().ownerContext,
      sections:[{mode:'FREE',coordinates:[[-8.01,40],[-8.005,40.0001],[-8,40]]}]}})).toThrow(/start at its parking/);
  });
  it('keeps source access descriptions without a traced path readable without blocking parking or mapped routes',()=>{
    const f=fixture(),description={...accessRecord(randomUUID(),'APPROACH','Source access','MEMBERS'),
      parentId:f.records.get(f.a.id)!.parentId,sectorId:f.a.id,description:'Walk through the gate; the source gives no traced route.'};
    f.records.set(description.id,description);assertClimbingGraph([...f.records.values()]);
    expect(f.view().approaches).toHaveLength(1);
    expect(f.view().unmapped.approaches).toContainEqual(expect.objectContaining({id:description.id,notes:description.description,sectorId:f.a.id}));
    const index=new ClimbingExplorerIndex([...f.records.values()].map(record=>({record,updatedAt:now})),new Map(),'source-access');
    expect(index.item(description.id)?.description).toBe(description.description);
    expect(new ClimbingEditorPlacesIndex(index).workspace().access).toContainEqual(description);
    const parking=randomUUID();f.apply({operation:'CREATE_PARKING',request:{...mutation(),parkingId:parking,
      name:'Another parking',placeIds:[f.a.id],location:{type:'Point',coordinates:[-8.02,40]},provenance:{source:'MANUAL'}}});
    expect(f.view().parkings.some(p=>p.parkingId===parking)).toBe(true);
    expect(f.records.get(description.id)).toEqual(description);
  });
  it('creates one canonical path per Sector and shared segments, with parking expanded to its Sectors',()=>{
    const f=fixture();expect(f.records.get(f.parking)?.sectorIds.sort()).toEqual([f.a.id,f.b.id].sort());
    expect(f.view().approaches).toHaveLength(1);
    // Each complete approach lives beside its sector, under the sector's area.
    for(const id of [f.pathA,f.pathB]){const path=f.records.get(id)!;
      expect(path.parentId).toBe(f.records.get(path.sectorId!)!.parentId);expect(path.parentId).not.toBe(path.sectorId);}
    expect(f.view().approaches[0]?.paths.every(p=>p.sectorBindings?.[0]?.status==='BOUND')).toBe(true);
  });
  it('accepts a shared complete path and gives each Sector a stable association without duplicating its geometry',()=>{
    const f=fixture(),pathId=randomUUID(),segmentId=randomUUID(),group=randomUUID();
    const result=f.apply({operation:'CREATE',request:{...mutation(),approachId:group,name:'Shared walk',parkingId:f.parking,
      segments:[{segmentId,sections:[{mode:'FREE',coordinates:[[-8.01,40],[-8,40]]}]}],
      paths:[{pathId,segmentIds:[segmentId],notes:'Both Sectors',characteristics:[]}],
      owners:[{sectorId:f.a.id,pathId},{sectorId:f.b.id,pathId}]}});
    const created=f.view().approaches.find(a=>a.approachId===group)!;
    expect(created.paths).toHaveLength(2);expect(new Set(created.owners.map(o=>o.pathId)).size).toBe(2);
    expect(created.paths.every(p=>p.segmentIds[0]===segmentId)).toBe(true);
    expect(result.result.forkedPathIds).toEqual([created.paths.find(p=>p.pathId!==pathId)!.pathId]);
  });
  it('reports an unchanged parking save without inventing a revision and rebinds against changed Sector borders',()=>{
    const f=fixture(),before=f.records.get(f.parking)!;
    const result=f.apply({operation:'UPDATE_PARKING',id:f.parking,request:{...mutation(),expectedRevision:before.revision,
      name:before.name,notes:before.description,placeIds:before.sectorIds,location:before.spatial.point!,provenance:{source:'MANUAL'},ownerContext:[]}});
    expect(result.changed.size).toBe(0);expect(result.result.revisions.parking).toBe(before.revision);
    f.records.set(f.a.id,{...f.a,revision:f.a.revision+1,spatial:{...f.a.spatial,footprint:null}});
    const bound=f.view().approaches[0]!.paths.find(p=>p.pathId===f.pathA)!.sectorBindings![0]!;
    expect(bound).toMatchObject({sectorId:f.a.id,geometryRevision:f.a.revision+1,status:'NEEDS_REVIEW'});
  });
  it('forks a segment for selected owners and preserves the other complete path and shared source geometry',()=>{
    const f=fixture(),before=f.view().approaches[0]!,other=structuredClone(f.records.get(f.pathB));
    const result=f.apply({operation:'SEGMENT',id:f.group,segmentId:f.segment,request:{...mutation(),expectedSegmentRevision:1,
      selectedOwners:[{sectorId:f.a.id,pathId:f.pathA}],ownerContext:accessOwnerContext([before]),
      sections:[{mode:'FREE',coordinates:[[-8.01,40],[-8.005,40.0005],[-8,40]]}]}});
    expect(result.result.forkedSegmentId).toBeTruthy();
    expect(f.records.get(f.pathA)?.segmentIds).toEqual([result.result.forkedSegmentId]);
    expect(f.records.get(f.pathB)).toEqual(other);expect(f.records.get(f.segment)?.line?.coordinates).toEqual([[-8.01,40],[-8,40]]);
  });
  it('checks saved bases, keeps component edits independent, and retains explicit exposure observations',()=>{
    const f=fixture(),context=f.view().ownerContext;
    f.apply({operation:'PATH',id:f.group,pathId:f.pathA,request:{...mutation(),selectedSectorIds:[f.a.id],ownerContext:context,
      notes:{expectedRevision:1,value:'Use the gate'},exposure:{expectedRevision:1,expectedGeometryRevision:1,value:'HIGH'}}});
    const path=f.view().approaches[0]!.paths.find(p=>p.pathId===f.pathA)!;
    expect(path.geometryRevision).toBe(1);expect(path.notesRevision).toBe(2);expect(path.exposure?.actorUserId).toBe(actor);
    expect(()=>f.apply({operation:'PATH',id:f.group,pathId:f.pathA,request:{...mutation(),selectedSectorIds:[f.a.id],ownerContext:context,
      notes:{expectedRevision:1,value:'Stale draft'}}})).toThrow(/changed/);
    expect(f.records.get(f.pathA)?.description).toBe('Use the gate');
  });
  it('keeps every path readable when a canonical correction changes one grouped identity',()=>{
    const f=fixture(),before=f.records.get(f.pathA)!;
    f.records.set(before.id,{...before,revision:before.revision+1,name:'Corrected walk'});
    const view=f.view();expect(view.approaches).toHaveLength(2);
    expect(view.approaches.flatMap(a=>a.paths.map(p=>p.pathId)).sort()).toEqual([f.pathA,f.pathB].sort());
    const changed=view.approaches.find(a=>a.paths.some(p=>p.pathId===f.pathA))!;
    expect(changed.name).toBe('Corrected walk');expect(changed.identityRevision).toBe(before.revision+1);
    const unchanged=view.approaches.find(a=>a.paths.some(p=>p.pathId===f.pathB))!;
    expect(unchanged.name).toBe('Walk');expect(unchanged.approachId).toBe(f.group);
  });
  it('moves parking with exact owner context and retains existing path geometry through explicit connectors',()=>{
    const f=fixture(),old=f.records.get(f.parking)!;
    const request={...mutation(),expectedRevision:old.revision,name:'Parking',placeIds:[f.a.id,f.b.id],provenance:{source:'MANUAL' as const},
      location:{type:'Point' as const,coordinates:[-8.02,40] as [number,number]},ownerContext:f.view().ownerContext};
    expect(()=>f.apply({operation:'UPDATE_PARKING',id:f.parking,request:{...request,ownerContext:[]}})).toThrow(/context/);
    f.apply({operation:'UPDATE_PARKING',id:f.parking,request});
    for(const path of f.view().approaches[0]!.paths){expect(path.coordinates[0]).toEqual([-8.02,40]);expect(path.geometryRevision).toBe(2);}
    expect(f.records.get(f.segment)?.line?.coordinates).toEqual([[-8.01,40],[-8,40]]);
  });
  it('requires complete preferences and keeps dependencies valid when retiring access',()=>{
    const f=fixture();expect(()=>f.apply({operation:'PREFERENCES',id:f.a.id,request:{...mutation(),expectedRevision:1,preferences:[]}})).toThrow(/every/);
    f.apply({operation:'PREFERENCES',id:f.a.id,request:{...mutation(),expectedRevision:1,preferences:[{approachId:f.group,pathId:f.pathA,tier:1}]}});
    expect(f.records.get(f.pathA)?.approachPreference).toEqual({preferred:true,tier:1,revision:2});
    expect(()=>f.apply({operation:'RETIRE_PARKING',id:f.parking,request:{...mutation(),expectedRevision:1,ownerContext:f.view().ownerContext,reason:'Closed'}})).toThrow(/active approaches/);
    const a=f.view().approaches[0]!;
    f.apply({operation:'RETIRE',id:f.group,request:{...mutation(),expectedIdentityRevision:a.identityRevision,
      expectedMembershipRevision:a.membershipRevision,ownerContext:accessOwnerContext([a]),reason:'Closed'}});
    expect(f.view().approaches).toEqual([]);
    f.apply({operation:'RETIRE_PARKING',id:f.parking,request:{...mutation(),expectedRevision:1,ownerContext:[],reason:'Closed'}});
    expect(f.records.get(f.parking)?.stage).toBe('ARCHIVED');
  });
  it('rejects a new route ending outside its Sector without inventing an endpoint binding',()=>{
    const f=fixture();expect(()=>f.apply({operation:'SEGMENT',id:f.group,segmentId:f.segment,request:{...mutation(),expectedSegmentRevision:1,
      selectedOwners:[{sectorId:f.a.id,pathId:f.pathA}],ownerContext:f.view().ownerContext,
      sections:[{mode:'FREE',coordinates:[[-8.01,40],[-8.005,40]]}]}})).toThrow(/inside/);
    expect(f.records.get(f.pathA)?.segmentIds).toEqual([f.segment]);
  });
});
