import {expect,it,vi} from 'vitest';
import {REGION_LOADERS} from '@topomare/administrative-areas';
import {loadLocations,locationsOf} from '../packages/rock-explorer/src/location-pages';
import type {Item,PageData} from '../packages/rock-explorer/src/records';

// Resolve the unified viewer aliases against the same source as the owner tests.
vi.mock('@topomare/rockexplorer/map/administrative-areas',()=>import('../src/map/administrative-areas.js'));
vi.mock('@topomare/rockexplorer/climbing/explorer-tree',()=>import('../src/climbing/explorer-tree.js'));
vi.mock('@topomare/rockexplorer/climbing/explorer-browse',()=>import('../src/climbing/explorer-browse.js'));

it('keeps saved signed scopes filterable when a separate point needs an unavailable polygon',async()=>{
  const members=[{country:'country:ES',region:'region:nuts:ES24'},{country:'country:PT',region:'region:nuts:PT11'}];
  const root={id:'root',kind:'REGION',geometry:null,details:{administrative:{recordId:'root',request:'one',members}}};
  const point={type:'Point',coordinates:[-9,38]};
  const rows=[
    root,{...root,id:'area',kind:'AREA',path:[root]},
    {id:'unknown',kind:'AREA',path:[root],geometry:point,details:{administrative:{recordId:'unknown',request:'two',members:[]}}}
  ] as unknown as Item[];
  const read=async()=>({items:rows,revision:'one',total:rows.length,limit:1000,offset:0,unlocated:2} satisfies PageData);
  const path='/items?'+new URLSearchParams({subdivisions:JSON.stringify(['region:nuts:ES24'])});
  const loader=vi.spyOn(REGION_LOADERS,'PT').mockRejectedValue(new Error('offline'));
  try{
    const first=await loadLocations(path,read);
    expect(first.incomplete).toBe(false);
    expect(first.items.map(row=>row.id)).toEqual(['root','area']);
    expect(loader).not.toHaveBeenCalled();
    const extra={id:'extra',kind:'REGION',geometry:point,details:{}} as Item;
    rows.push(extra);
    const mixed=await loadLocations(path,read);
    expect(loader).toHaveBeenCalled();
    expect(mixed.incomplete).toBe(true);
    expect(mixed.items).toEqual(first.items);
    await expect(locationsOf([extra])).rejects.toThrow('offline');
  }finally{loader.mockRestore();}
});
