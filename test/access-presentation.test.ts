import {describe,it,expect} from 'vitest';
import {accessLineFeatures,readConnectorRanges} from '../src/map/access-presentation.js';
describe('diagrammatic parking connections',()=>{
 it('keeps one route identity while rendering the connector, transition and mapped path separately',()=>{
  const coordinates:[number,number][]=[[-9,38],[-8.999,38],[-8.998,38],[-8.997,38]];
  const features=accessLineFeatures({id:'route',name:'Approach',coordinates,connectorRanges:[[0,1]]});
  expect(features.map(f=>f.geometry.type)).toEqual(['LineString','Point','LineString']);
  expect(features.map(f=>f.properties?.lineId)).toEqual(['route','route','route']);
  expect(features[0]!.properties?.connector).toBe(true);expect(features[2]!.properties?.connector).toBe(false);
  expect((features[0]!.geometry as GeoJSON.LineString).coordinates).toEqual(coordinates.slice(0,2));
  expect((features[2]!.geometry as GeoJSON.LineString).coordinates).toEqual(coordinates.slice(1));
  expect(features[1]!.properties?.connectorEnd).toBe(true);
 });
 it('does not alter geometry when optional connector metadata is malformed',()=>{
  for(const value of [[[0,10]],[[1,0]],[[0,2],[1,3]],[[0,1.2]],'invalid'])expect(readConnectorRanges(value,4)).toEqual([]);
 });
});
