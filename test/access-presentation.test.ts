import {describe,it,expect} from 'vitest';
import {accessLineDashArray,accessLineFeatures,readConnectorRanges} from '../src/map/access-presentation.js';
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
  const evaluate=(value:unknown,properties:{connector:boolean;preferred:boolean}):unknown=>{
   if(!Array.isArray(value))return value;
   if(value[0]==='literal')return value[1];
   if(value[0]==='get')return properties[value[1] as keyof typeof properties];
   if(value[0]==='boolean')return evaluate(value[1],properties);
   if(value[0]==='case')return evaluate(value[evaluate(value[1],properties)?2:3],properties);
   throw Error('Unexpected paint expression');
  };
  for(const preferred of [false,true])for(const [normal,selected] of [[4,5],[8,9],[7,7],[13,13]]){
   const width=preferred?selected!:normal!,expression=accessLineDashArray(normal!,selected!);
   const dash=evaluate(expression,{connector:true,preferred}) as number[];
   expect(dash.map(value=>value*width)).toEqual(preferred?[5,10]:[4,8]);
   expect(evaluate(expression,{connector:false,preferred})).toEqual([1,0]);
  }
 });
});
