import {describe,it,expect} from 'vitest';
import {createExpression,latest} from '@maplibre/maplibre-gl-style-spec';
import {lineDashFragments} from '../src/map/line-dashes.js';
import {outdoorMapLayers} from '../src/map/outdoor-map-style.js';
import {DEFAULT_MAP_ANNOTATIONS} from '../src/map/map-annotations.js';
import {OUTDOOR_DIFFICULTIES,OUTDOOR_WATER,outdoorWayFacts} from '../src/map/outdoor-presentation.js';
import type {MapCatalog} from '../src/map/vocabulary.js';

const catalog={sources:[{sourceId:'fixture',outdoorContract:'ROCKDEV_OUTDOOR_V1'}]} as unknown as MapCatalog;
const evaluate=(value:unknown,properties:Record<string,unknown>,zoom=14,property?:keyof typeof latest.paint_line)=>{
  if(!Array.isArray(value)||typeof value[0]==='number')return value;
  const expression=createExpression(value,property?latest.paint_line[property]:undefined);if(expression.result==='error')throw Error(JSON.stringify(expression.value));
  return expression.value.evaluate({zoom},{type:'LineString',properties});
};
describe('readable ways in flat and terrain maps',()=>{
  it('keeps blue exclusive to water and road classes visibly different in width and ink',()=>{
    expect(new Set(OUTDOOR_DIFFICULTIES.map(d=>d.color)).size).toBe(6);
    expect(OUTDOOR_DIFFICULTIES.map(d=>d.color)).not.toContain(OUTDOOR_WATER.color);
    const roads=['motorway','primary','secondary','residential'].map(highway=>outdoorWayFacts({highway}));
    expect(new Set(roads.map(r=>r.color)).size).toBe(4);
    expect(roads.map(r=>r.width)).toEqual([...roads.map(r=>r.width)].sort((a,b)=>b-a));
    expect(roads[0]!.width).toBeGreaterThan(roads[3]!.width*2);
  });
  it('leaves real gaps through every trail stroke at every zoom, including restricted trails',()=>{
    const layers=outdoorMapLayers(catalog,DEFAULT_MAP_ANNOTATIONS,true,true);
    for(const zoom of [10,12,14,18])for(const visibility of ['good','bad',undefined]){
      const props={highway:'path',trail_visibility:visibility,surface:'asphalt',access:'private'};
      const strokes=layers.filter(l=>l.type==='line'&&/:trails(?:-clear|-faint)?(?:-halo|-surface)?$/.test(l.id)&&evaluate(l.filter,props,18));
      expect(strokes).toHaveLength(3);
      const physical=strokes.map(layer=>{
        const paint=(layer as {paint:Record<string,unknown>}).paint;
        expect((paint['line-dasharray'] as unknown[]).every(n=>typeof n==='number')).toBe(true);
        const width=evaluate(paint['line-width'],props,zoom) as number;
        return (evaluate(paint['line-dasharray'],props,zoom,'line-dasharray') as number[]).map(n=>n*width);
      });
      for(const pattern of physical){expect(pattern.some((n,i)=>i%2===1&&n>0)).toBe(true);pattern.forEach((n,i)=>expect(n).toBeCloseTo(physical[0]![i]!,6));}
    }
  });
  it('gives paved, unpaved, unknown and restricted roads different edge patterns',()=>{
    const layer=outdoorMapLayers(catalog,{...DEFAULT_MAP_ANNOTATIONS,roadsEnabled:true},true,true).find(l=>l.id.endsWith(':roads-surface'))!;
    const paint=(layer as {paint:Record<string,unknown>}).paint;
    const examples=[{surface:'asphalt'},{surface:'gravel'},{},{access:'private'}];
    expect(new Set(examples.map(p=>JSON.stringify(evaluate(paint['line-dasharray'],p)))).size).toBe(4);
    expect(new Set(examples.map(p=>evaluate(paint['line-color'],p))).size).toBe(4);
  });
});
describe('bounded native dash geometry',()=>{
  it('preserves every bend inside visible pieces and never spans an omitted interval',()=>{
    const line=[[0,0],[.00001,0],[.00001,.00001],[.00002,.00001],[.001,.00001]];
    const pieces=lineDashFragments(line,[5,2],3,8);
    expect(pieces.length).toBeGreaterThan(1);expect(pieces.length).toBeLessThanOrEqual(8);
    expect(pieces[0]!.slice(0,4)).toEqual(line.slice(0,4));
    for(let i=1;i<pieces.length;i++)expect(pieces[i]![0]![0]).toBeGreaterThan(pieces[i-1]!.at(-1)![0]!);
    expect(lineDashFragments(line,[1,0])).toEqual([line]);
  });
  it('handles duplicate vertices, long lines, degenerate lines and invalid budgets',()=>{
    const line=[[0,0],[0,0],[10,0]];
    const pieces=lineDashFragments(line,[4,2,1,2],3,48);
    expect(pieces.length).toBeLessThanOrEqual(48);
    expect(pieces.flat(2).every(Number.isFinite)).toBe(true);
    expect(pieces.at(-1)!.at(-1)![0]).toBeGreaterThan(9.5);
    expect(lineDashFragments([[0,0],[0,0]],[1,2])).toEqual([]);
    expect(()=>lineDashFragments(line,[0,0])).toThrow();
    expect(()=>lineDashFragments(line,[1,2],3,0)).toThrow();
  });
});
