import {describe,expect,it} from 'vitest';
import {emptyFacility} from '../src/climbing/facility.js';
import {disciplineMixes,mixKey,mixSteps,parseMixKey,placeDisciplines,sumMixes} from '../src/map/discipline-mix.js';
import {hierarchyFeatures} from '../src/map/hierarchy-features.js';
import {groupImageFactory} from '../src/map/group-artwork.js';

type Kind='REGION'|'AREA'|'SECTOR'|'BOULDER'|'CLIFF'|'CLIMBING_FACILITY';
const place=(placeId:string,kind:Kind,parentPlaceId:string|null,extra:object={})=>({placeId,parentPlaceId,name:placeId,kind,lifecycle:'DEVELOPMENT_ADVANCED',
  labelPoint:{coordinates:[-9,38.7] as [number,number]},location:{coordinates:[-9,38.7] as [number,number]},...extra});

describe('discipline mix (user, 2026-11-12)',()=>{
  it('uses stated disciplines, leaving an unclassified physical boulder unknown',()=>{
    expect(placeDisciplines({kind:'BOULDER'})).toEqual(['UNKNOWN']);
    expect(placeDisciplines({kind:'CLIFF',protectionStyle:'SPORT'})).toEqual(['SPORT']);
    expect(placeDisciplines({kind:'CLIFF',protectionStyle:'MIXED'})).toEqual(['SPORT','TRAD']);
    expect(placeDisciplines({kind:'CLIFF'})).toEqual(['UNKNOWN']);
    expect(placeDisciplines({kind:'CLIMBING_FACILITY',facility:{...emptyFacility(),bouldering:true}})).toEqual(['BOULDERING']);
    expect(placeDisciplines({kind:'CLIMBING_FACILITY',facility:{...emptyFacility(),lead:true}})).toEqual(['SPORT']);
    expect(placeDisciplines({kind:'CLIMBING_FACILITY',facility:{...emptyFacility(),bouldering:true,topRope:true}})).toEqual(['BOULDERING','SPORT']);
    expect(placeDisciplines({kind:'SECTOR'})).toEqual([]);
  });
  it('sums what a container holds, cliffs inside their sector like boulders, gyms on their own',()=>{
    const places=[place('region','REGION',null),place('area','AREA','region'),place('sector','SECTOR','area'),
      place('b1','BOULDER','sector'),place('b2','BOULDER','sector'),place('cliff','CLIFF','sector',{protectionStyle:'TRAD'}),
      place('gym','CLIMBING_FACILITY','region',{facility:{...emptyFacility(),bouldering:true,lead:true}})];
    const mixes=disciplineMixes(places);
    expect(mixes.get('sector')).toEqual({BOULDERING:0,SPORT:0,TRAD:1,UNKNOWN:2});
    expect(mixes.get('region')).toEqual({BOULDERING:0,SPORT:0,TRAD:1,UNKNOWN:2});
    expect(mixes.get('gym')).toEqual({BOULDERING:1,SPORT:1,TRAD:0,UNKNOWN:0});
    expect(sumMixes(['region','gym'],mixes)).toEqual({BOULDERING:1,SPORT:1,TRAD:1,UNKNOWN:2});
  });
  it('keeps every present discipline visible in a fixed number of ring steps',()=>{
    const steps=mixSteps({BOULDERING:500,SPORT:1,TRAD:0,UNKNOWN:2});
    expect(Object.values(steps).reduce((a,b)=>a+b,0)).toBe(24);expect(steps.SPORT).toBeGreaterThanOrEqual(1);expect(steps.TRAD).toBe(0);
    expect(mixKey({BOULDERING:1,SPORT:1,TRAD:0,UNKNOWN:0})).toBe('b12s12t0u0');
    expect(mixKey({BOULDERING:0,SPORT:0,TRAD:0,UNKNOWN:0})).toBe('none');
    expect(parseMixKey('b12s12t0u0')).toEqual({BOULDERING:12,SPORT:12,TRAD:0,UNKNOWN:0});
  });
  it('keeps owner totals across partial feeds without counting loaded children twice',()=>{
    const mix={BOULDERING:12,SPORT:1,TRAD:8,UNKNOWN:0};
    const region=place('region','REGION',null,{disciplineMix:mix});
    for(const rows of [[region],[region,place('b1','BOULDER','region')]]){
      expect(disciplineMixes(rows).get('region')).toEqual(mix);
      expect(hierarchyFeatures(rows,undefined,10,()=>({priority:1,color:'#000',iconId:'app'})).features[0]?.properties?.iconId)
        .toBe('rock-art:REGION:DEVELOPMENT_ADVANCED:identity:'+mixKey(mix));
    }
    expect(disciplineMixes([place('parent','AREA',null),{...region,parentPlaceId:'parent'}]).get('parent')).toEqual(mix);
  });
  it('draws regions, areas and sectors with their discipline ring',()=>{
    const places=[place('sector','SECTOR',null),place('b1','BOULDER','sector'),place('cliff','CLIFF','sector',{protectionStyle:'SPORT'})];
    const feature=hierarchyFeatures(places,undefined,10,()=>({priority:1,color:'#000',iconId:'app-icon'})).features[0]!;
    expect(feature.properties?.iconId).toBe('rock-art:SECTOR:DEVELOPMENT_ADVANCED:identity:b0s12t0u12');
    expect(groupImageFactory(feature.properties!.iconId)).toBeTypeOf('function');
    expect(groupImageFactory('rockdev-marker-BOULDER-DEVELOPMENT_STARTED')).toBeUndefined();
  });
});

it('round trips a separate water share without changing legacy ring keys',()=>{
  const mix={BOULDERING:0,SPORT:1,TRAD:0,UNKNOWN:1,DWS:2}
  const steps=mixSteps(mix)
  expect(steps.DWS).toBeGreaterThan(0)
  expect(parseMixKey(mixKey(mix))).toEqual(steps)
  expect(sumMixes(['a','b'],new Map([['a',mix],['b',mix]])).DWS).toBe(4)
})
