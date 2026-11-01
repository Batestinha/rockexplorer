import {describe,it,expect} from 'vitest';
import {createExpression,featureFilter} from '@maplibre/maplibre-gl-style-spec';
import {mapQueryBounds} from '../src/map/primitives.js';
import {buildCatalogStyle} from '../src/map/catalog-style.js';
import {OUTDOOR_LAND_COLORS} from '../src/map/outdoor-presentation.js';
import type {MapCatalog} from '../src/map/presentation-types.js';
const coverage={type:'Polygon' as const,coordinates:[[[-10,36],[-6,36],[-6,43],[-10,43],[-10,36]]]};
const catalog:MapCatalog={sources:[{sourceId:'world',sourceVersion:'1',kind:'VECTOR_PMTILES',role:'VECTOR_BASEMAP',
  minimumZoom:0,maximumZoom:15,vectorSchema:'PROTOMAPS',coverage},
 {sourceId:'outdoor',sourceVersion:'1',kind:'VECTOR_PMTILES',role:'VECTOR_BASEMAP',minimumZoom:0,maximumZoom:16,
  outdoorContract:'topomare.rockdev.outdoor-vector.v1',coverage}]};
describe('world and regional map continuity',()=>{
 it('normalizes full worlds and splits wrapped viewports without losing either side',()=>{
  expect(mapQueryBounds([-224,-89,216,89])).toEqual([[-180,-85.05112878,180,85.05112878]]);
  expect(mapQueryBounds([170,-20,190,30])).toEqual([[170,-20,180,30],[-180,-20,-170,30]]);
  expect(mapQueryBounds([350,30,355,45])).toEqual([[-10,30,-5,45]]);
  expect(mapQueryBounds([170,-20,180,30])).toEqual([[170,-20,180,30]]);
  expect(mapQueryBounds([-200,-89,200,89],85)).toEqual([[-180,-85,180,85]]);
 });
 it('keeps landscape colours when Protomaps changes to landuse at regional zoom',()=>{
  const style=buildCatalogStyle(catalog,'world',[],{source:()=>({type:'vector',tiles:['/tiles/{z}/{x}/{y}']})});
  const land=style.layers.find(l=>l.id==='rockdev-base:world:landuse');
  expect(land?.type).toBe('fill');if(land?.type!=='fill')throw Error('missing landuse');
  const expression=createExpression(land.paint!['fill-color']);expect(expression.result).toBe('success');
  if(expression.result!=='success')throw Error('invalid color expression');
  for(const kind of ['forest','wood','grass','farmland','wetland','park']){
   expect(expression.value.evaluate({zoom:8},{type:3,properties:{kind}})).toBe(OUTDOOR_LAND_COLORS[kind]);
  }
  expect((style.sources['rockdev-map-outdoor'] as {minzoom:number}).minzoom).toBe(10);
  const filter=featureFilter(land.filter);
  expect(filter.filter({zoom:8},{type:3,properties:{kind:'forest'},geometry:[]},{z:8,x:121,y:97})).toBe(true);
 });
});
