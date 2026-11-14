import {describe,it,expect} from 'vitest';
import {emptyFacility} from '../src/climbing/facility.js';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {newHumanRecord,RecordStateSchema} from '../src/climbing/record-state.js';
import {consumeSearchAreas} from '../src/climbing/search-area-consumption.js';
import {opportunityDefinition,isClimbingPlaceKind,allowedPlaceStages} from '../src/climbing/place-domain.js';
const shape={type:'Polygon' as const,coordinates:[[[0,0],[4,0],[4,4],[0,4],[0,0]],[[1,1],[2,1],[2,2],[1,2],[1,1]]]};
const record=(id:string,kind:ClimbingRecord['kind'],point:[number,number]=[3,3])=>({id,revision:1,kind,name:id,description:'',stage:'DEVELOPMENT_STARTED',visibility:'PUBLIC',parentId:null,generated:false,...(kind==='CLIMBING_FACILITY'?{facility:emptyFacility()}:{}),
 spatial:{point:{type:'Point',coordinates:point},footprint:kind==='SEARCH_AREA'?shape:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null} as ClimbingRecord);
const time='2026-11-14T19:00:00Z';
describe('climbing places and discovery consumption',()=>{
 it('officially distinguishes physical climbing places, area opportunities and direct opportunities',()=>{
  expect(['BOULDER','CLIFF','CLIMBING_FACILITY'].every(isClimbingPlaceKind)).toBe(true);expect(isClimbingPlaceKind('SEARCH_AREA')).toBe(false);
  expect(opportunityDefinition('POTENTIAL_CLIFF')).toEqual({scope:'DIRECT',target:'CLIFF'});
  expect(opportunityDefinition('BOULDER')).toEqual({scope:'DIRECT',target:'BOULDER'});
  for(const kind of ['SCOUTING_AREA','CLIFF_TO_APRON'] as const)expect(opportunityDefinition(kind)).toEqual({scope:'AREA',target:'BOULDER'});
 });
 it('rejects busted climbing places, but reads their legacy state as archived without removing evidence',()=>{
  for(const kind of ['BOULDER','CLIFF','CLIMBING_FACILITY','REGION','AREA','SECTOR'] as const){
   expect(allowedPlaceStages(kind)).not.toContain('BUSTED');expect(ClimbingRecordSchema.safeParse({...record('place',kind),stage:'BUSTED'}).success).toBe(false);
  }
  const state=newHumanRecord(record('boulder','BOULDER'));state.record.stage='BUSTED';
  expect(RecordStateSchema.parse(state).record.stage).toBe('ARCHIVED');
  expect(ClimbingRecordSchema.safeParse({...record('search','SEARCH_AREA'),stage:'BUSTED'}).success).toBe(true);
 });
 it.each(['BOULDER','CLIFF'] as const)('consumes only a matching %s search area and retains reciprocal provenance',kind=>{
  const area=newHumanRecord({...record('search','SEARCH_AREA'),searchArea:{target:kind}}),place=newHumanRecord(record('place',kind));
  const current=new Map([[area.record.id,area]]),changed=new Map([[place.record.id,place]]),result=consumeSearchAreas(current,changed,'creation',time);
  expect(result.get('search')?.record).toMatchObject({stage:'DEVELOPMENT_STARTED',searchArea:{target:kind,consumption:{outcome:'SUCCEEDED',placeId:'place'}}});
  expect(result.get('place')?.record.discoveryOrigins?.[0]).toMatchObject({leadId:'search',leadKind:'SEARCH_AREA',target:kind,outcome:'SUCCEEDED'});
  expect(consumeSearchAreas(new Map([...current,...changed,...result]),new Map(),'retry',time).size).toBe(0);
 });
 it('retains successful lineage on every matching place in a single creation batch',()=>{
  const area=newHumanRecord(record('search','SEARCH_AREA')),a=newHumanRecord(record('a','BOULDER')),b=newHumanRecord(record('b','BOULDER'));
  const result=consumeSearchAreas(new Map([['search',area]]),new Map([['a',a],['b',b]]),'batch',time);
  expect(result.get('search')?.record.searchArea?.consumption).toMatchObject({outcome:'SUCCEEDED',placeIds:['a','b']});
  for(const id of ['a','b'])expect(result.get(id)?.record.discoveryOrigins?.map(origin=>origin.leadId)).toEqual(['search']);
 });
 it('does not consume for another target, a polygon hole, an archived place, a revision, or a busted lead',()=>{
  const area=newHumanRecord({...record('search','SEARCH_AREA'),searchArea:{target:'CLIFF'}});
  for(const place of [record('boulder','BOULDER'),record('gym','CLIMBING_FACILITY'),record('hole','CLIFF',[1.5,1.5]),{...record('old','CLIFF'),stage:'ARCHIVED' as const}])
   expect(consumeSearchAreas(new Map([['search',area]]),new Map([[place.id,{...newHumanRecord(place)}]]),'creation',time).size).toBe(0);
  const existing=newHumanRecord(record('old','CLIFF'));expect(consumeSearchAreas(new Map([['search',area],['old',existing]]),new Map([['old',existing]]),'edit',time).size).toBe(0);
  area.record.stage='BUSTED';expect(consumeSearchAreas(new Map([['search',area]]),new Map([['new',newHumanRecord(record('new','CLIFF'))]]),'create',time).size).toBe(0);
 });
});
