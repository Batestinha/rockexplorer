import {expect,it,vi} from 'vitest';
import type {Map as MapLibreMap} from 'maplibre-gl';
import {updateThematicLayers} from '../src/map/map-thematic-layers.js';
import type {ThematicFeature} from '../src/map/thematic-features.js';

it('keeps unchanged overlay tiles during refreshes, but applies edits, clearing and a replaced source',()=>{
  const setData=vi.fn(),layers=new Map<string,unknown>();let source:unknown;
  const map={getSource:()=>source,addSource:()=>{source={setData};},getStyle:()=>({layers:[]}),
    getLayer:(id:string)=>layers.get(id),addLayer:(layer:{id:string})=>layers.set(layer.id,layer)} as unknown as MapLibreMap;
  const feature:ThematicFeature={key:'trail',name:'Trail',color:'#ed7b1a',opacity:1,highlight:false,
    geometry:{type:'LineString',coordinates:[[-9,38],[-8.99,38.01]]}};
  updateThematicLayers(map,[feature]);updateThematicLayers(map,[feature]);setData.mockClear();
  for(let n=0;n<20;n++)updateThematicLayers(map,[structuredClone(feature)]);
  expect(setData).not.toHaveBeenCalled();
  updateThematicLayers(map,[{...feature,color:'#ff0000'}]);expect(setData).toHaveBeenCalledTimes(1);
  updateThematicLayers(map,[]);updateThematicLayers(map,[]);expect(setData).toHaveBeenCalledTimes(2);
  expect(setData.mock.lastCall?.[0].features).toEqual([]);
  source={setData};updateThematicLayers(map,[feature]);expect(setData).toHaveBeenCalledTimes(3);
});
