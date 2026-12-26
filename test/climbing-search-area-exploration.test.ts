import {describe,it,expect} from 'vitest';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {newHumanRecord,ClimbingCommandBatchSchema,CoreConflict,type RecordState} from '../src/climbing/record-state.js';
import {applyPlaceCommand} from '../src/climbing/place-command-state.js';
import {consumeSearchAreas} from '../src/climbing/search-area-consumption.js';
import {applyExploration,areaSquareMetres,explorationSummary,recordSearchAreaDiscoveries,reopenFirstFind,searchAreaOpen,searchedCoverage} from '../src/climbing/search-area-exploration.js';
import {withoutExploration} from '../services/climbing-api/src/assembler-reader.js';
import {SearchAreaDetailsSchema,type SearchedGeometry,type SearchedPatch} from '../src/climbing/place-domain.js';

// A square of 0.004 degrees at the equator with a hole in the middle quarter of its width.
const box=(west:number,south:number,east:number,north:number):[number,number][]=>[[west,south],[east,south],[east,north],[west,north],[west,south]];
const shape={type:'Polygon' as const,coordinates:[box(0,0,0.004,0.004),box(0.001,0.001,0.002,0.002)]};
const record=(id:string,kind:ClimbingRecord['kind'],point:[number,number]=[0.003,0.003])=>({id,revision:1,kind,name:id,description:'',stage:'DEVELOPMENT_STARTED',visibility:'PUBLIC',parentId:null,generated:false,
  spatial:{point:{type:'Point',coordinates:point},footprint:kind==='SEARCH_AREA'?shape:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null} as ClimbingRecord);
const time='2026-12-25T10:00:00.000Z',at=Date.parse(time);
const area=(target:'BOULDER'|'CLIFF'='BOULDER')=>newHumanRecord({...record('search','SEARCH_AREA'),searchArea:{target}});
const patch=(id:string,geometry:SearchedGeometry|null):SearchedPatch=>({id,whole:geometry===null,geometry,actorId:'someone',searchedAt:time,recordedAt:time,mutationId:'m-'+id,revision:1});
const polygon=(...ring:[number,number][]):SearchedGeometry=>({type:'Polygon',coordinates:[ring]});
const uuid=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const context=(mutationId=uuid(100))=>({mutationId,actorId:'someone',recordedAt:at,evidenceId:'field:x',records:new Map<string,RecordState>()});
const explore=(state:RecordState,action:Parameters<typeof applyExploration>[1],mutationId?:string)=>
  applyPlaceCommand(state,{operation:'SEARCH_AREA_EXPLORATION',id:state.record.id,expectedRevision:state.record.revision,action},context(mutationId));

describe('progressive exploration of a search area',()=>{
  it('records every find inside the area and leaves the area open',()=>{
    const search=area(),first=newHumanRecord(record('a','BOULDER'));
    const one=recordSearchAreaDiscoveries(new Map([['search',search]]),new Map([['a',first]]),'create-a',time);
    const after=one.get('search')!;
    expect(after.record.stage).toBe('DEVELOPMENT_STARTED');expect(after.record.searchArea?.consumption).toBeUndefined();
    expect(searchAreaOpen(after.record)).toBe(true);expect(after.record.revision).toBe(2);
    expect(after.record.searchArea?.exploration).toMatchObject({revision:1,discoveries:[{placeId:'a',placeKind:'BOULDER',mutationId:'create-a',discoveredAt:time}],searched:[]});
    expect(one.get('a')?.record.discoveryOrigins).toEqual([{leadId:'search',leadKind:'SEARCH_AREA',scope:'AREA',target:'BOULDER',outcome:'SUCCEEDED',consumedAt:time,sourceOwner:'ROCKEXPLORER',title:'search'}]);
    // A second and a third boulder, later and in one batch.
    const current=new Map([['search',after],['a',one.get('a')!]]);
    const two=recordSearchAreaDiscoveries(current,new Map([['b',newHumanRecord(record('b','BOULDER'))],['c',newHumanRecord(record('c','BOULDER',[0.0005,0.0005]))]]),'create-bc','2026-12-26T10:00:00.000Z');
    const later=two.get('search')!;
    expect(later.record.searchArea?.exploration?.discoveries.map(found=>found.placeId)).toEqual(['a','b','c']);
    expect(searchAreaOpen(later.record)).toBe(true);
    for(const id of ['b','c'])expect(two.get(id)?.record.discoveryOrigins?.map(origin=>origin.leadId)).toEqual(['search']);
    expect(explorationSummary(later.record)).toMatchObject({state:'OPEN',discoveries:3,placeIds:['a','b','c'],searched:{share:null,searchedSquareMetres:null,patches:0}});
    // The same creation seen again, or an edit of a known place, records nothing more.
    expect(recordSearchAreaDiscoveries(new Map([...current,...two]),new Map(),'retry',time).size).toBe(0);
    expect(recordSearchAreaDiscoveries(new Map([...current,...two]),new Map([['a',one.get('a')!]]),'edit',time).size).toBe(0);
    expect(ClimbingRecordSchema.safeParse(later.record).success).toBe(true);
  });
  it('counts nothing for another target, a hole of the boundary, an archived place, a busted or a completed area',()=>{
    const cliffs=area('CLIFF');
    for(const place of [record('boulder','BOULDER'),record('hole','CLIFF',[0.0015,0.0015]),record('outside','CLIFF',[0.01,0.01]),{...record('old','CLIFF'),stage:'ARCHIVED' as const}])
      expect(recordSearchAreaDiscoveries(new Map([['search',cliffs]]),new Map([[place.id,newHumanRecord(place)]]),'create',time).size).toBe(0);
    const busted=applyPlaceCommand(area(),{operation:'STAGE',id:'search',expectedRevision:1,stage:'BUSTED',observedAt:null},context());
    expect(recordSearchAreaDiscoveries(new Map([['search',busted]]),new Map([['n',newHumanRecord(record('n','BOULDER'))]]),'create',time).size).toBe(0);
    const completed=explore(area(),{type:'COMPLETE'});
    expect(recordSearchAreaDiscoveries(new Map([['search',completed]]),new Map([['n',newHumanRecord(record('n','BOULDER'))]]),'create',time).size).toBe(0);
    // The previous rule leaves a completed area alone too.
    expect(consumeSearchAreas(new Map([['search',completed]]),new Map([['n',newHumanRecord(record('n','BOULDER'))]]),'create',time).size).toBe(0);
  });
  it('measures searched ground as the union of the patches inside the boundary, holes left out',()=>{
    const total=areaSquareMetres([shape.coordinates as [number,number][][]]);
    // The outline is 16 cells of 0.001 degrees and the hole is one of them.
    const cell=total/15;
    expect(searchedCoverage(shape,[])).toEqual({areaSquareMetres:total,searchedSquareMetres:null,share:null,patches:0});
    const west=patch('west',polygon(...box(0,0,0.002,0.004))),overlap=patch('overlap',polygon(...box(0.001,0,0.003,0.004)));
    // The west half holds 8 cells, one of them the hole.
    expect(searchedCoverage(shape,[west]).share).toBeCloseTo(7/15,6);
    // Overlapping patches count their common ground once: three columns, less the hole.
    const both=searchedCoverage(shape,[west,overlap]);
    expect(both.share).toBeCloseTo(11/15,6);expect(both.searchedSquareMetres).toBeCloseTo(11*cell,-1);
    // The same patch twice changes nothing; ground outside the boundary and inside the hole counts for nothing.
    expect(searchedCoverage(shape,[west,{...west,id:'again'}]).share).toBeCloseTo(7/15,6);
    expect(searchedCoverage(shape,[patch('far',polygon(...box(0.01,0.01,0.02,0.02)))]).share).toBe(0);
    expect(searchedCoverage(shape,[patch('hole',polygon(...box(0.0011,0.0011,0.0019,0.0019)))]).share).toBe(0);
    expect(searchedCoverage(shape,[patch('beyond',polygon(...box(-1,-1,1,1)))]).share).toBe(1);
    expect(searchedCoverage(shape,[west,patch('all',null)])).toMatchObject({share:1,searchedSquareMetres:total});
    // No boundary: nothing can be measured, and nothing is made up.
    expect(searchedCoverage(null,[west])).toEqual({areaSquareMetres:null,searchedSquareMetres:null,share:null,patches:1});
    // A find is not searched ground.
    const found=recordSearchAreaDiscoveries(new Map([['search',area()]]),new Map([['a',newHumanRecord(record('a','BOULDER'))]]),'create',time).get('search')!;
    expect(explorationSummary(found.record).searched.share).toBeNull();
  });
  it('records searched ground with who, when and at which revision, and withdraws it',()=>{
    const first=explore(area(),{type:'SEARCHED',patchId:uuid(1),geometry:polygon(...box(0,0,0.002,0.004)),searchedAt:'2026-12-24T09:00:00.000Z'},'m1');
    expect(first.record.revision).toBe(2);
    expect(first.record.searchArea?.exploration?.searched).toEqual([{id:uuid(1),whole:false,geometry:polygon(...box(0,0,0.002,0.004)),actorId:'someone',
      searchedAt:'2026-12-24T09:00:00.000Z',recordedAt:time,mutationId:'m1',revision:1}]);
    const second=explore(first,{type:'SEARCHED',patchId:uuid(2),geometry:polygon(...box(0.001,0,0.003,0.004)),searchedAt:null},'m2');
    expect(explorationSummary(second.record).searched).toMatchObject({patches:2});
    expect(explorationSummary(second.record).searched.share).toBeCloseTo(11/15,6);
    expect(()=>explore(second,{type:'SEARCHED',patchId:uuid(2),geometry:polygon(...box(0,0,0.001,0.001)),searchedAt:null})).toThrow('already recorded');
    expect(()=>explore(second,{type:'SEARCHED',patchId:uuid(3),geometry:polygon(...box(0.01,0.01,0.02,0.02)),searchedAt:null})).toThrow('outside this search area');
    expect(()=>explore(second,{type:'SEARCHED',patchId:uuid(3),geometry:polygon(...box(0,0,0.001,0.001)),searchedAt:'2027-01-01T00:00:00.000Z'})).toThrow('future');
    const whole=explore(second,{type:'SEARCHED_WHOLE',patchId:uuid(4),searchedAt:null},'m4');
    expect(explorationSummary(whole.record).searched.share).toBe(1);
    const withdrawn=explore(whole,{type:'WITHDRAW_SEARCHED',patchId:uuid(4)});
    expect(explorationSummary(withdrawn.record).searched.share).toBeCloseTo(11/15,6);
    expect(()=>explore(withdrawn,{type:'WITHDRAW_SEARCHED',patchId:uuid(4)})).toThrow('no longer recorded');
    // A stale revision is refused like any other command; a boundary is needed first; other kinds have no searched ground.
    expect(()=>applyPlaceCommand(withdrawn,{operation:'SEARCH_AREA_EXPLORATION',id:'search',expectedRevision:1,action:{type:'COMPLETE'}},context())).toThrow(CoreConflict);
    const unbounded=newHumanRecord({...record('search','SEARCH_AREA'),spatial:{...record('search','SEARCH_AREA').spatial,footprint:null},searchArea:{target:'BOULDER'}});
    expect(()=>explore(unbounded,{type:'SEARCHED_WHOLE',patchId:uuid(5),searchedAt:null})).toThrow('boundary');
    expect(()=>explore(newHumanRecord(record('rock','BOULDER')),{type:'COMPLETE'})).toThrow('belong to a search area');
    expect(ClimbingCommandBatchSchema.safeParse({mutationId:uuid(9),commands:[{operation:'SEARCH_AREA_EXPLORATION',id:'search',expectedRevision:2,action:{type:'SEARCHED_WHOLE',patchId:uuid(6),searchedAt:null}}]}).success).toBe(true);
    expect(ClimbingCommandBatchSchema.safeParse({mutationId:uuid(9),commands:[{operation:'SEARCH_AREA_EXPLORATION',id:'search',expectedRevision:2,action:{type:'SEARCHED',patchId:uuid(6),searchedAt:null,geometry:{type:'Polygon',coordinates:[[[0,0],[1,1],[0,0]]]}}}]}).success).toBe(false);
  });
  it('completes and busts only on request, keeping finds and searched ground, and reopens a completed area as its next exploration',()=>{
    const found=recordSearchAreaDiscoveries(new Map([['search',area()]]),new Map([['a',newHumanRecord(record('a','BOULDER'))]]),'create',time).get('search')!;
    const searched=explore(found,{type:'SEARCHED_WHOLE',patchId:uuid(1),searchedAt:null});
    const completed=explore(searched,{type:'COMPLETE'},'done');
    expect(completed.record.stage).toBe('DEVELOPMENT_STARTED');expect(searchAreaOpen(completed.record)).toBe(false);
    expect(explorationSummary(completed.record)).toMatchObject({state:'COMPLETED',discoveries:1,searched:{share:1}});
    expect(completed.record.searchArea?.exploration?.completion).toEqual({mutationId:'done',actorId:'someone',completedAt:time});
    for(const action of [{type:'COMPLETE'} as const,{type:'SEARCHED_WHOLE',patchId:uuid(2),searchedAt:null} as const])expect(()=>explore(completed,action)).toThrow('reopen it first');
    const reopened=explore(completed,{type:'REOPEN'},'again');
    expect(explorationSummary(reopened.record)).toMatchObject({state:'OPEN',revision:2,discoveries:1,reopened:1,searched:{share:1}});
    expect(reopened.record.searchArea?.exploration?.reopened).toEqual([{basis:'EXPLICIT',mutationId:'again',reopenedAt:time,completion:{mutationId:'done',actorId:'someone',completedAt:time}}]);
    expect(()=>explore(reopened,{type:'REOPEN'})).toThrow('already open');
    // Busting keeps what was found and searched, makes no busted climbing place, and is final.
    const busted=applyPlaceCommand(reopened,{operation:'STAGE',id:'search',expectedRevision:reopened.record.revision,stage:'BUSTED',observedAt:null},context(uuid(77)));
    expect(busted.record.stage).toBe('BUSTED');
    expect(busted.record.searchArea).toMatchObject({target:'BOULDER',consumption:{outcome:'BUSTED',mutationId:uuid(77)},exploration:{revision:2,discoveries:[{placeId:'a'}],searched:[{id:uuid(1)}]}});
    expect(explorationSummary(busted.record)).toMatchObject({state:'BUSTED',discoveries:1});
    for(const action of [{type:'REOPEN'} as const,{type:'COMPLETE'} as const])expect(()=>explore(busted,action)).toThrow(CoreConflict);
    expect(()=>applyPlaceCommand(busted,{operation:'STAGE',id:'search',expectedRevision:busted.record.revision,stage:'DEVELOPMENT_STARTED',observedAt:null},context())).toThrow('stays busted');
  });
  it('reopens an area that only a first find closed, once, with the closure kept as it was',()=>{
    const places=new Map([['a',newHumanRecord(record('a','BOULDER'))],['b',newHumanRecord(record('b','BOULDER'))]]);
    const closed=consumeSearchAreas(new Map([['search',area()]]),places,'first-find','2026-11-14T19:00:00.000Z').get('search')!;
    const consumption=closed.record.searchArea!.consumption!;
    expect(explorationSummary(closed.record)).toMatchObject({state:'CLOSED_BY_FIRST_FIND',discoveries:2});
    const reopened=reopenFirstFind(closed,'progressive-reopen:search',time)!;
    expect(reopened.record.revision).toBe(closed.record.revision+1);expect(reopened.record.stage).toBe('DEVELOPMENT_STARTED');
    expect(reopened.record.searchArea?.consumption).toBeUndefined();expect(searchAreaOpen(reopened.record)).toBe(true);
    expect(reopened.record.searchArea?.exploration).toEqual({revision:2,searched:[],
      discoveries:[{placeId:'a',placeKind:'BOULDER',placeRevision:1,mutationId:'first-find',discoveredAt:'2026-11-14T19:00:00.000Z'},
        {placeId:'b',placeKind:'BOULDER',placeRevision:0,mutationId:'first-find',discoveredAt:'2026-11-14T19:00:00.000Z'}],
      reopened:[{basis:'FIRST_FIND_MIGRATION',mutationId:'progressive-reopen:search',reopenedAt:time,consumption}]});
    // Searched ground stays unknown: a find never says how much was looked at.
    expect(explorationSummary(reopened.record)).toMatchObject({state:'OPEN',revision:2,discoveries:2,reopened:1,searched:{share:null}});
    expect(SearchAreaDetailsSchema.safeParse(reopened.record.searchArea).success).toBe(true);
    // Running it again, or on a busted, archived, completed or never-closed area, does nothing.
    expect(reopenFirstFind(reopened,'progressive-reopen:search',time)).toBeNull();
    expect(reopenFirstFind(area(),'x',time)).toBeNull();
    expect(reopenFirstFind(applyPlaceCommand(area(),{operation:'STAGE',id:'search',expectedRevision:1,stage:'BUSTED',observedAt:null},context()),'x',time)).toBeNull();
    expect(reopenFirstFind({...closed,record:{...closed.record,stage:'ARCHIVED'}},'x',time)).toBeNull();
    expect(reopenFirstFind(explore(area(),{type:'COMPLETE'}),'x',time)).toBeNull();
    // A new find in the reopened area is one more discovery.
    const more=recordSearchAreaDiscoveries(new Map([['search',reopened],...places]),new Map([['c',newHumanRecord(record('c','BOULDER'))]]),'create-c',time).get('search')!;
    expect(explorationSummary(more.record)).toMatchObject({state:'OPEN',discoveries:3});
  });
  it('gives every store the one switch: what it is told, else the environment setting, and refuses a malformed one',async()=>{
    const {ClimbingStore}=await import('../services/climbing-api/src/store.js');
    const idle={query(){throw Error('idle');},connect(){throw Error('idle');}} as never;
    const refusal=(store:InstanceType<typeof ClimbingStore>)=>store.reopenFirstFindSearchAreas().then(()=>'ran',error=>String((error as Error).message));
    const before=process.env.CLIMBING_PROGRESSIVE_SEARCH_AREAS;
    try{
      delete process.env.CLIMBING_PROGRESSIVE_SEARCH_AREAS;
      expect(await refusal(new ClimbingStore(idle))).toBe('Progressive exploration is not switched on');
      process.env.CLIMBING_PROGRESSIVE_SEARCH_AREAS='on:readers-checked:someone@2026-12-25';
      // Switched on by the environment alone: the store goes on to its first query.
      expect(await refusal(new ClimbingStore(idle))).toBe('idle');
      // What the caller says wins over the environment.
      expect(await refusal(new ClimbingStore(idle,{progressiveSearchAreas:false}))).toBe('Progressive exploration is not switched on');
      process.env.CLIMBING_PROGRESSIVE_SEARCH_AREAS='yes';
      expect(()=>new ClimbingStore(idle)).toThrow(/must be off, or on:readers-checked/u);
    }finally{if(before===undefined)delete process.env.CLIMBING_PROGRESSIVE_SEARCH_AREAS;else process.env.CLIMBING_PROGRESSIVE_SEARCH_AREAS=before;}
  });
  it('hands a reader of the earlier record model a search area without exploration details and everything else untouched',()=>{
    const search=area(),place=newHumanRecord(record('a','BOULDER'));
    expect(withoutExploration(search)).toBe(search);expect(withoutExploration(place)).toBe(place);
    const found=recordSearchAreaDiscoveries(new Map([['search',search]]),new Map([['a',place]]),'create-a',time).get('search')!;
    const searched=explore(found,{type:'SEARCHED',patchId:uuid(7),geometry:polygon(...box(0,0,0.001,0.001)),searchedAt:null});
    expect(searched.record.searchArea?.exploration?.searched).toHaveLength(1);
    const plain=withoutExploration(searched);
    expect(plain.record.searchArea).toEqual({target:'BOULDER'});expect(plain.corrections.searchArea).toEqual({target:'BOULDER'});
    expect(JSON.stringify(plain)).not.toContain('exploration');
    expect({...plain,record:{...plain.record,searchArea:undefined},corrections:{...plain.corrections,searchArea:undefined}})
      .toEqual({...searched,record:{...searched.record,searchArea:undefined},corrections:{...searched.corrections,searchArea:undefined}});
    // The stored state is not changed by presenting it.
    expect(searched.record.searchArea?.exploration?.discoveries).toHaveLength(1);
  });
});
