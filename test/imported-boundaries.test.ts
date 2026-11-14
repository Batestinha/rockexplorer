import {describe,it,expect} from 'vitest';
import {assertImportedBoundaries} from '../src/climbing/imported-boundaries.js';
import {preparedDelivery} from './fixtures/climb-delivery.js';
import type {ClimbingRecord} from '../src/climbing/model.js';
type Footprint=NonNullable<ClimbingRecord['spatial']['footprint']>;
const polygon=(x:number,y:number,size:number):Footprint=>({type:'Polygon',coordinates:[[[x,y],[x+size,y],[x+size,y+size],[x,y+size],[x,y]]]});
function records(){return preparedDelivery().records.filter(r=>r.fields.container).map((r,i)=>({...r.fields,id:r.id,revision:1,
 spatial:{...r.fields.spatial,footprint:polygon(i,i,10-3*i)},container:{...r.fields.container!,boundary:{basis:'GUIDEBOOK' as const,evidenceIds:r.evidenceIds}}}));}
describe('guidebook boundaries',()=>{
 it('allows strictly nested family polygons and preserves their source vertices',()=>{const r=records(),before=JSON.stringify(r);expect(()=>assertImportedBoundaries(r)).not.toThrow();expect(JSON.stringify(r)).toBe(before);});
 it('rejects child escape, equal size and parent shrink around retained children',()=>{const r=records();r[2]!.spatial.footprint=polygon(8,8,4);expect(()=>assertImportedBoundaries(r)).toThrow('outside_or_equal_parent');
  r[2]!.spatial.footprint=r[1]!.spatial.footprint;expect(()=>assertImportedBoundaries(r)).toThrow('outside_or_equal_parent');
  const fresh=records();fresh[1]!.spatial.footprint=polygon(1,1,2);expect(()=>assertImportedBoundaries(fresh,new Set(['area']))).toThrow('outside_or_equal_parent');});
 it('allows touching siblings and rejects their positive-area overlap',()=>{const r=records(),s={...r[2]!,id:'neighbour',spatial:{...r[2]!.spatial,footprint:polygon(6,2,1)}};expect(()=>assertImportedBoundaries([...r,s])).not.toThrow();
  s.spatial.footprint=polygon(5,2,1);expect(()=>assertImportedBoundaries([...r,s])).toThrow('overlap');});
 it('rejects disconnected pieces, self-intersection and holes outside the shell',()=>{
  const r=records(),sector=r[2]!;sector.spatial.footprint={type:'MultiPolygon',coordinates:[polygon(2,2,1).coordinates,polygon(4,4,1).coordinates] as number[][][][]};
  expect(()=>assertImportedBoundaries(r)).toThrow('continuous');
  sector.spatial.footprint={type:'Polygon',coordinates:[[[2,2],[4,4],[2,4],[4,2],[2,2]]]};expect(()=>assertImportedBoundaries(r)).toThrow('simple');
  sector.spatial.footprint={type:'Polygon',coordinates:[polygon(2,2,1).coordinates[0]!,polygon(4,4,1).coordinates[0]!] as number[][][]};expect(()=>assertImportedBoundaries(r)).toThrow();
 });
 it('keeps absent boundaries absent, while rejecting a false guidebook basis',()=>{const r=preparedDelivery().records.map(r=>({...r.fields,id:r.id,revision:1}));expect(()=>assertImportedBoundaries(r)).not.toThrow();
  r[0]!.container!.boundary.basis='GUIDEBOOK';expect(()=>assertImportedBoundaries(r)).toThrow('basis_mismatch');});
});
