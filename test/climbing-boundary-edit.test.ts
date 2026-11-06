import {it,expect} from 'vitest';
import {footprintRing,editFootprintRing} from '../src/climbing/boundary-edit.js';
import type {ClimbingRecord} from '../src/climbing/model.js';

it('edits any boundary component while preserving its holes and every other component',()=>{
  const shape:NonNullable<ClimbingRecord['spatial']['footprint']>={type:'MultiPolygon',coordinates:[
    [[[0,0],[4,0],[4,4],[0,4],[0,0]],[[1,1],[1,2],[2,2],[2,1],[1,1]]],
    [[[5,0],[7,0],[7,2],[5,2],[5,0]]]]};
  expect(editFootprintRing(shape,footprintRing(shape,1),1)).toEqual(shape);
  const changed=editFootprintRing(shape,[[1,1],[1,3],[3,3],[3,1]],0,1);
  expect(changed.type).toBe('MultiPolygon');
  if(changed.type!=='MultiPolygon')throw Error('Missing multipart boundary');
  expect(changed.coordinates[1]).toEqual(shape.coordinates[1]);
  expect(changed.coordinates[0]![0]).toEqual(shape.coordinates[0]![0]);
  expect(footprintRing(changed,0,1)).toEqual([[1,1],[1,3],[3,3],[3,1]]);
  expect(shape.coordinates[0]![1]![1]).toEqual([1,2]);
});
