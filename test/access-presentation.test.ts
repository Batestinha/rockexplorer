import {describe,it,expect} from 'vitest';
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
