import {describe,it,expect} from 'vitest';
import {gapFeatures,referenceTrace} from '../src/map/walk-display.js';
import {accessConnectorDash,accessLineFeatures,readConnectorRanges} from '../src/map/access-presentation.js';
describe('diagrammatic parking connections',()=>{
 it('keeps one route identity while rendering the connector and mapped path without editing handles',()=>{
  const coordinates:[number,number][]=[[-9,38],[-8.999,38],[-8.998,38],[-8.997,38]];
  const features=accessLineFeatures({id:'route',name:'Approach',coordinates,connectorRanges:[[0,1]]});
  expect(features.map(f=>f.geometry.type)).toEqual(['LineString','LineString']);
  expect(features.map(f=>f.properties?.lineId)).toEqual(['route','route']);
  expect(features[0]!.properties?.connector).toBe(true);expect(features[1]!.properties?.connector).toBe(false);
  expect((features[0]!.geometry as GeoJSON.LineString).coordinates).toEqual(coordinates.slice(0,2));
  expect((features[1]!.geometry as GeoJSON.LineString).coordinates).toEqual(coordinates.slice(1));
  expect(features.every(f=>f.geometry.type==='LineString')).toBe(true);
 });
 it('does not alter geometry when optional connector metadata is malformed',()=>{
  for(const value of [[[0,10]],[[1,0]],[[0,2],[1,3]],[[0,1.2]],'invalid'])expect(readConnectorRanges(value,4)).toEqual([]);
 });
 it('retains every valid connector beyond the old 128-range limit',()=>{
  const coordinates:[number,number][]=Array.from({length:258},(_,i)=>[-9+i*.00001,38]),
   connectorRanges:[number,number][]=Array.from({length:129},(_,i)=>[i*2,i*2+1]);
  expect(readConnectorRanges(connectorRanges,coordinates.length)).toEqual(connectorRanges);
  const features=accessLineFeatures({id:'long-walk',name:'Long walk',coordinates,connectorRanges});
  expect(features.filter(feature=>feature.properties?.connector)).toHaveLength(129);
  const rebuilt=features.flatMap((feature,i)=>(feature.geometry as GeoJSON.LineString).coordinates.slice(i?1:0));
  expect(rebuilt).toEqual(coordinates);
  // Adjacent legacy ranges stay valid, even though canonical output merges them.
  const adjacent:[number,number][]=Array.from({length:129},(_,i)=>[i,i+1]);
  expect(readConnectorRanges(adjacent,130)).toEqual(adjacent);
 });
 it('keeps physical connector dash periods aligned across path, casing and hover widths',()=>{
  for(const preferred of [false,true])for(const width of [1.2,4,5,7,8,9,13]){
   const dash=accessConnectorDash(width,preferred);
   dash.map(value=>value*width).forEach((value,i)=>expect(value).toBeCloseTo((preferred?[5,10]:[4,8])[i]!));
  }
 });
});

describe('reviewed walking sections',()=>{
 const coordinates:[number,number][]=[[1,2],[3,4],[5,6]];
 const journey={reviewed:true,scope:'PARTIAL',start:'GAP',end:'GAP',status:'WITHHELD',blocked:true,navigation:false};
 const trace={id:'a',name:'Recorded line',coordinates,properties:{journey},preferred:true};
 it('keeps a legacy walk from a restricted arrival as a reference without inferring a start',()=>{
   const line={...trace,name:'Approach',parkingName:'Lot',arrival:coordinates[1],properties:{parkingStartBlocked:true}};
   const [feature]=accessLineFeatures(line);
   expect(feature!.geometry).toEqual({type:'LineString',coordinates});
   expect(feature!.properties).toMatchObject({referenceTrace:true,preferred:false,label:'Approach'});
   expect(gapFeatures(line)).toEqual([]);
 });
 it('keeps the complete recorded geometry and both gaps, independent of clipping hints',()=>{
   const [feature]=accessLineFeatures({...trace,arrival:coordinates[1]});
   expect(feature!.geometry).toEqual({type:'LineString',coordinates});
   expect(feature!.properties).toMatchObject({referenceTrace:true,preferred:false,lineId:'a'});
   expect(gapFeatures(trace).map(f=>f.geometry.coordinates)).toEqual([[1,2],[5,6]]);
 });
 it('uses the owner order on a reversed shared leg and never adds missing connections',()=>{
   const reversed={...trace,id:'b',coordinates:[...coordinates].reverse(),properties:{journey:{...journey,end:'DESTINATION'}}};
   expect(gapFeatures(reversed).map(f=>f.geometry.coordinates)).toEqual([[5,6]]);
   expect(gapFeatures({...trace,properties:{journey:{...journey,start:'TRAILHEAD'}}}).map(f=>f.geometry.coordinates)).toEqual([[5,6]]);
   expect(gapFeatures(trace)).toHaveLength(2);
 });
 it('preserves legacy and navigable walks and separates unknown or closed passage',()=>{
   const complete={...journey,scope:'COMPLETE',start:'TRAILHEAD',end:'DESTINATION',status:'OPEN',blocked:false,navigation:true};
   expect(referenceTrace(complete)).toBeUndefined();
   const connected={...trace,properties:{journey:complete},arrival:coordinates[1]};
   const [feature]=accessLineFeatures(connected);
   expect(feature!.geometry).toEqual({type:'LineString',coordinates});
   expect(feature!.properties).toMatchObject({referenceTrace:false,preferred:true});
   expect(gapFeatures(connected)).toEqual([]);
   expect(accessLineFeatures({...connected,properties:{}})[0]!.geometry)
     .toEqual({type:'LineString',coordinates:coordinates.slice(0,2)});
   expect(referenceTrace(undefined)).toBeUndefined();
   for(const status of ['CLOSED','UNKNOWN','WITHHELD'])expect(referenceTrace({...complete,status})).toEqual({start:false,end:false});
 });
 it('never draws rings for unknown endpoints, obsolete walks or incomplete geometry',()=>{
   expect(gapFeatures({...trace,properties:{journey:{...journey,start:'UNKNOWN',end:'UNKNOWN'}}})).toEqual([]);
   expect(gapFeatures({...trace,obsolete:true})).toEqual([]);
   expect(gapFeatures({...trace,coordinates:coordinates.slice(0,1)})).toEqual([]);
   expect(referenceTrace({...journey,navigation:true,blocked:false,status:'OPEN'})).toEqual({start:true,end:true});
 });
});
