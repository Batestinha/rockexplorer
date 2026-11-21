import {describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {newSourceRecord,contribute,type RecordState} from '../../../dist/climbing/record-state.js';
import {ClimbRulesRefusal} from '../../../dist/climbing/climb-delivery.js';
import {emptySourceFields} from '../src/source-record.js';
import {aliasCollisionIsRace,duplicateContainerSameSource,placeNameKey,placeholderPlaceName,refuseDelivery,DUPLICATE_PARKING_METRES,DUPLICATE_ROCK_METRES} from '../src/duplicate-containers.js';
import {planArchivedTwins} from '../src/archived-twins.js';
import {retainedSourceAliases,snapshotRetainedAliasesEnabled} from '../src/retained-aliases.js';

const SRC=randomUUID(),OTHER=randomUUID();
type Kind='REGION'|'AREA'|'SECTOR'|'PARKING'|'CLIFF'|'BOULDER';
const place=(kind:Kind,name:string,parentId:string|null,o:{source?:string;key?:string;point?:[number,number];id?:string}={})=>{
  const id=o.id??randomUUID(),source=o.source??SRC;
  return newSourceRecord(id,{key:o.key??`rocksuite:${source}:${id}`,revision:1,withdrawn:false,claimIds:[],fields:{...emptySourceFields(kind,name),parentId,
    sources:[{sourceId:source,subjectId:randomUUID()}],
    ...(o.point?{spatial:{point:{type:'Point',coordinates:o.point},footprint:null,horizontalUncertaintyMetres:null,precision:'APPROXIMATE',evidenceIds:[]}}:{})}});
};
const graph=(...states:RecordState[])=>new Map(states.map(s=>[s.record.id,s]));

describe('a delivery never creates a second copy of a place its source has (e7 2026-11-21)',()=>{
  const region=place('REGION','Serra da Freita',null),area=place('AREA','Serra da Freita',region.record.id),sector=place('SECTOR','Delta Idóia',area.record.id);
  const current=graph(region,area,sector);
  it('refuses a re-identified chain at its topmost new container, and a same-named sector under the same parent',()=>{
    // Serra da Freita rev 3: a new region, area and sector beside the live ones.
    const r2=place('REGION','Serra da Freita',null),a2=place('AREA','Serra da Freita',r2.record.id),s2=place('SECTOR','Delta Idoia',a2.record.id);
    expect(duplicateContainerSameSource(current,graph(r2,a2,s2),SRC)).toMatchObject({id:r2.record.id,existingId:region.record.id,kind:'REGION'});
    // Only the sector re-identified: caught under the existing area, accents and case ignored.
    const twin=place('SECTOR','delta IDOIA',area.record.id);
    expect(duplicateContainerSameSource(current,graph(twin),SRC)).toMatchObject({id:twin.record.id,existingId:sector.record.id,existingName:'Delta Idóia'});
  });
  it('allows a different name, another parent, another source, an archived or a retired original, and updates',()=>{
    expect(duplicateContainerSameSource(current,graph(place('SECTOR','Delta Solaris',area.record.id)),SRC)).toBeUndefined();
    const elsewhere=place('AREA','Outra',region.record.id);
    expect(duplicateContainerSameSource(graph(region,area,sector,elsewhere),graph(place('SECTOR','Delta Idoia',elsewhere.record.id)),SRC)).toBeUndefined();
    expect(duplicateContainerSameSource(current,graph(place('SECTOR','Delta Idoia',area.record.id,{source:OTHER})),OTHER)).toBeUndefined();
    // This delivery retires the original (its contribution withdrawn): a replacement, not a duplicate.
    const retired=contribute(sector,{...sector.contributions[0]!,revision:2,withdrawn:true});
    expect(duplicateContainerSameSource(current,graph(retired,place('SECTOR','Delta Idoia',area.record.id)),SRC)).toBeUndefined();
    // Re-delivering the existing sector is an update, never a duplicate of itself.
    expect(duplicateContainerSameSource(current,graph(contribute(sector,{...sector.contributions[0]!,revision:2})),SRC)).toBeUndefined();
    // Unnamed containers are not compared.
    expect(placeNameKey(' — ')).toBe('');
  });
  it('compares parkings by name and position',()=>{
    const parking=place('PARKING','Delta Idoia (Parking)',null,{point:[-8.3,40.9],key:`source_access:${'7'.repeat(64)}`});
    const near=place('PARKING','Delta Idóia (parking)',null,{point:[-8.3005,40.9003]});
    const far=place('PARKING','Delta Idoia (Parking)',null,{point:[-8.31,40.9]});
    expect(DUPLICATE_PARKING_METRES).toBe(100);
    expect(duplicateContainerSameSource(graph(parking),graph(near),SRC)).toMatchObject({existingId:parking.record.id,kind:'PARKING'});
    expect(duplicateContainerSameSource(graph(parking),graph(far),SRC)).toBeUndefined();
  });
  it('refuses with a named, logged rule that Rockingest holds (422), not a conflict it re-assembles',()=>{
    const log=vi.spyOn(console,'error').mockImplementation(()=>{});
    try{
      expect(()=>refuseDelivery({sourceId:SRC,climbId:'c',revision:3},'duplicate_container_same_source',{id:'n',existingId:'e'})).toThrow(ClimbRulesRefusal);
      expect(JSON.parse(String(log.mock.calls[0]![0]))).toMatchObject({event:'climbing-delivery-refused',reason:'duplicate_container_same_source',climbId:'c',revision:3,existingId:'e'});
    }finally{log.mockRestore();}
  });
});

describe('rocks and archived twins (Cabo Placa Deitada, e7 2026-11-21)',()=>{
  const sector=randomUUID(),at=(dx:number):[number,number]=>[-9.4921311+dx,38.7919436];
  it('refuses a same-named cliff or boulder under the same parent within 50 m, never by a placeholder name or a prime',()=>{
    const live=place('CLIFF','Placa Deitada',sector,{point:at(0)});
    expect(DUPLICATE_ROCK_METRES).toBe(50);
    expect(duplicateContainerSameSource(graph(live),graph(place('CLIFF','Placa deitada',sector,{point:at(0.0003)})),SRC)).toMatchObject({existingId:live.record.id});
    expect(duplicateContainerSameSource(graph(live),graph(place('CLIFF','Placa Deitada',sector,{point:at(0.002)})),SRC)).toBeUndefined();
    expect(duplicateContainerSameSource(graph(live),graph(place('CLIFF','Placa Deitada',sector)),SRC)).toBeUndefined();
    const unnamed=place('BOULDER','Unnamed boulder',sector,{point:at(0)});
    expect(placeholderPlaceName(placeNameKey('Unnamed boulder'))).toBe(true);
    expect(duplicateContainerSameSource(graph(unnamed),graph(place('BOULDER','Unnamed boulder',sector,{point:at(0.0001)})),SRC)).toBeUndefined();
    expect(placeNameKey("Boulder I'")).not.toBe(placeNameKey('Boulder I'));
    const one=place('BOULDER','Boulder I',sector,{point:at(0)});
    expect(duplicateContainerSameSource(graph(one),graph(place('BOULDER',"Boulder I′",sector,{point:at(0.0001)})),SRC)).toBeUndefined();
  });
  it('refuses bringing an archived twin back beside its live twin',()=>{
    const archived=place('CLIFF','Placa Deitada',sector,{point:at(0)}),live=place('CLIFF','Placa Deitada',sector,{point:at(0.0001)});
    const gone=contribute(archived,{...archived.contributions[0]!,revision:2,withdrawn:true});
    expect(gone.record.stage).toBe('ARCHIVED');
    const revived=contribute(gone,{...archived.contributions[0]!,revision:3});
    expect(duplicateContainerSameSource(graph(gone,live),graph(revived),SRC)).toMatchObject({id:archived.record.id,existingId:live.record.id});
  });
  it('plans each archived twin into its single live twin; placeholders, person work, primes and ambiguity are left',()=>{
    const archive=(state:RecordState)=>contribute(state,{...state.contributions[0]!,revision:2,withdrawn:true});
    const live=place('CLIFF','Placa Deitada',sector),gone=archive(place('CLIFF','Placa Deitada',sector));
    const unnamedLive=place('BOULDER','Unnamed boulder',sector),unnamedGone=archive(place('BOULDER','Unnamed boulder',sector));
    const prime=archive(place('BOULDER',"Boulder I'",sector)),plain=place('BOULDER','Boulder I',sector);
    const corrected:RecordState={...archive(place('SECTOR','Praia',null)),corrections:{description:'x'}},praia=place('SECTOR','Praia',null);
    const photos=(n:number)=>[{provider:'ROCKDEV',placeId:'p',revision:'1',assetIds:['a'],
      media:Array.from({length:n},(_,i)=>({id:`photo-${i}`,kind:'PHOTO'}))}] as unknown as NonNullable<RecordState['providerMedia']>;
    // BLOCO 6: people's photos on the archived twin of the same rock (4 m apart) move to the live one.
    const photographed:RecordState={...archive(place('BOULDER','BLOCO 6',sector,{point:at(0)})),providerMedia:photos(2)};
    const bloco=place('BOULDER','BLOCO 6',sector,{point:at(0.00005)});
    // BLOCO 4: the live twin carries a person's correction, so its photos wait. BLOCO 9: 26 m apart, not the same rock.
    const photographed4:RecordState={...archive(place('BOULDER','BLOCO 4',sector,{point:at(0)})),providerMedia:photos(1)};
    const bloco4:RecordState={...place('BOULDER','BLOCO 4',sector,{point:at(0)}),corrections:{description:'Bloco alto.'}};
    const photographed9:RecordState={...archive(place('BOULDER','BLOCO 9',sector,{point:at(0)})),providerMedia:photos(1)};
    const bloco9=place('BOULDER','BLOCO 9',sector,{point:at(0.0003)});
    const twinA=place('AREA','Ursa',null),twinB=place('AREA','Ursa',null),goneArea=archive(place('AREA','Ursa',null));
    const states=graph(live,gone,unnamedLive,unnamedGone,prime,plain,corrected,praia,twinA,twinB,goneArea,photographed,bloco,
      photographed4,bloco4,photographed9,bloco9);
    const plan=planArchivedTwins(states,new Map([[`climbing_ingest:${SRC}:legacy`,gone.record.id],[gone.record.id,gone.record.id]]));
    expect(plan.pairs).toEqual([
      expect.objectContaining({sourceId:photographed.record.id,targetId:bloco.record.id,kind:'BOULDER',photos:2,metres:4.3}),
      expect.objectContaining({sourceId:gone.record.id,targetId:live.record.id,kind:'CLIFF',source:SRC,aliases:2,photos:0,metres:null})]);
    expect(plan.excluded).toEqual({placeholder:1,personWork:2,ambiguous:1,apart:1});
  });
});

describe('an alias another record owns: held unless it moved after the assembly read the owner (e7 2026-11-21)',()=>{
  const completed='2026-11-21T01:26:00Z';
  it('is a producer error (422) when the owner held it long before, a race (409) when it arrived after',()=>{
    expect(aliasCollisionIsRace({assemblyCompletedAt:completed,aliasCreatedAt:'2026-11-08T16:33:18Z',ownerMergedAt:null})).toBe(false);
    expect(aliasCollisionIsRace({assemblyCompletedAt:completed,aliasCreatedAt:'2026-11-21T01:20:00Z',ownerMergedAt:null})).toBe(true);
    // Moved by a merge: the row keeps its old created_at, the merge's change says when.
    expect(aliasCollisionIsRace({assemblyCompletedAt:completed,aliasCreatedAt:new Date('2026-11-06T11:29:17Z'),ownerMergedAt:new Date('2026-11-21T01:30:00Z')})).toBe(true);
    expect(aliasCollisionIsRace({assemblyCompletedAt:'not a time',aliasCreatedAt:'2026-11-21T01:20:00Z',ownerMergedAt:null})).toBe(false);
  });
});

describe('snapshot aliases of records a source no longer holds (CLIMBING_SNAPSHOT_RETAINED_ALIASES)',()=>{
  it('lists the content-keyed aliases of a withdrawn record, sorted, and nothing for records already listed',()=>{
    const live=place('SECTOR','Delta Idoia',null);
    const parking=place('PARKING','Delta Idoia (Parking)',null,{key:`source_access:${'7'.repeat(64)}`,point:[-8.3,40.9]});
    const withdrawn=contribute(parking,{...parking.contributions[0]!,revision:2,withdrawn:true});
    const foreign=place('PARKING','Elsewhere',null,{source:OTHER,key:`source_access:${'8'.repeat(64)}`});
    const states=graph(live,withdrawn,foreign);
    const aliases=new Map([[`source_access:${'7'.repeat(64)}`,parking.record.id],[`a-${parking.record.id}`,parking.record.id],
      [`${SRC}:subject`,live.record.id],[`source_access:${'8'.repeat(64)}`,foreign.record.id]]);
    expect(retainedSourceAliases(states,aliases,new Set([live.record.id]),SRC))
      .toEqual([[`a-${parking.record.id}`,parking.record.id],[`source_access:${'7'.repeat(64)}`,parking.record.id]]);
    expect(retainedSourceAliases(states,aliases,new Set([live.record.id,parking.record.id]),SRC)).toEqual([]);
  });
  it('is off unless the readers were checked',()=>{
    expect(snapshotRetainedAliasesEnabled({})).toBe(false);
    expect(snapshotRetainedAliasesEnabled({CLIMBING_SNAPSHOT_RETAINED_ALIASES:'on:readers-checked:e7@2026-11-21T03:00Z'})).toBe(true);
    expect(()=>snapshotRetainedAliasesEnabled({CLIMBING_SNAPSHOT_RETAINED_ALIASES:'on'})).toThrow();
  });
});
