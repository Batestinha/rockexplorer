import {describe,it,expect} from 'vitest';
import {normalizeMapBounds,planTiles} from '../src/map/primitives.js';
describe('world map coverage',()=>{
 it('normalizes repeated worlds and wrapped viewports',()=>{
  expect(normalizeMapBounds([160,-20,200,20])).toEqual([160,-20,-160,20]);
  expect(normalizeMapBounds([-300,-90,300,90])).toEqual([-180,-85.05112878,180,85.05112878]);
  expect(normalizeMapBounds([350,-20,380,20])).toEqual([-10,-20,20,20]);
 });
 it('plans dateline downloads without duplicate low zoom tiles',()=>{
  expect(planTiles([170,-10,-170,10],0,0)).toEqual([{z:0,x:0,y:0}]);
  const tiles=planTiles([170,-10,-170,10],3,3);expect(new Set(tiles.map(t=>t.x))).toEqual(new Set([0,7]));
  expect(()=>planTiles([170,-10,-170,10],0,18,50)).toThrow('smaller area');
  expect(()=>planTiles([181,-10,-170,10],0,1)).toThrow('bounds');
 });
});
