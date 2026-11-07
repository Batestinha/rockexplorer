import {describe,it,expect} from 'vitest';
import {sectorAccess} from '../src/map/access-visibility.js';
describe('sector-owned access presentation',()=>{
 it('shows explicitly area-owned parking without opening that area’s sector approaches',()=>{
  const data={parkings:[{id:'area-parking',ownerSectorIds:['a']}],lines:[{id:'route',ownerSectorIds:['s']}]};
  expect(sectorAccess(data,undefined,[],['a'])).toEqual({parkings:data.parkings,lines:[]});
  expect(sectorAccess(data,undefined)).toEqual({parkings:[],lines:[]});
 });
 const parking={id:'shared',ownerSectorIds:['s1','s2']},other={id:'other',ownerSectorIds:['s3']};
 const data={parkings:[parking,other,{id:'unlinked',ownerSectorIds:[]}],lines:[{id:'path',ownerSectorIds:['s1']}]};
 it('keeps access inside containers until their sector is opened',()=>{
  for(const selection of [undefined,{id:'r',kind:'REGION'},{id:'a',kind:'AREA'},{id:'b',kind:'BOULDER'}])
   expect(sectorAccess(data,selection)).toEqual({parkings:[],lines:[]});
 });
 it('opens only the selected sector and clears on back, close, and another selection',()=>{
  expect(sectorAccess(data,{id:'s1',kind:'SECTOR'})).toEqual({parkings:[parking],lines:data.lines});
  expect(sectorAccess(data,{id:'s2',kind:'SECTOR'})).toEqual({parkings:[parking],lines:[]});
  expect(sectorAccess(data,{id:'s3',kind:'SECTOR'})).toEqual({parkings:[other],lines:[]});
  expect(sectorAccess(data,null)).toEqual({parkings:[],lines:[]});
 });
});
