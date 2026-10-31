import {describe,expect,it} from 'vitest';
import {referenceTileKey,TileKeyCache} from '../src/index.js';

const polygon=(w:number)=>({type:'MultiPolygon',coordinates:[[[[w,36.9],[w+3.5,36.9],[w+3.5,42.2],[w,42.2],[w,36.9]]]]});
const a={sourceId:'dgt-ortofotos-2025',sourceVersion:'v1',coverage:polygon(-9.6),rights:{viewAllowed:true,offlineAllowed:false},online:{minimumZoom:14,maximumZoom:null},resolutionMetres:0.25};
const b={sourceId:'madeira-ortofotos-2023',sourceVersion:'v2',coverage:polygon(-17.5),rights:{viewAllowed:true},hosted:[{minimumZoom:0,maximumZoom:16}],resolutionMetres:-0};
const base={deliveryVersion:5,policy:'NATIVE_RESOLUTION_THEN_DATE_V1',revision:'refresh-b6d4',sourceId:'ortofotos'};

describe('TileKeyCache',()=>{
  it('matches the reference cache key for every combination',()=>{
    const keys=new TileKeyCache(2);
    const cases=[
      {fields:{...base,localPublicationRevision:null,sources:[a,b]},tiles:[[15,15569,12582],[17,62656,50293],[0,0,0]]},
      {fields:{...base,localPublicationRevision:'614',sources:[a,b]},tiles:[[15,15569,12582],[19,250624,201172]]},
      {fields:{...base,localPublicationRevision:null,sources:[b,a]},tiles:[[14,7785,6288]]},
      {fields:{...base,localPublicationRevision:null,sources:[]},tiles:[[3,1,2]]},
      {fields:{...base,localPublicationRevision:'7',sources:[a],extent:{west:-9.1,south:38.4,east:-8.8,north:38.6}},tiles:[[16,31143,25155]]},
    ];
    // Twice, so the second pass exercises cached prefixes and eviction (capacity 2).
    for(let pass=0;pass<2;pass++)for(const {fields,tiles} of cases)for(const [z,x,y] of tiles)
      expect(keys.key(fields,z!,x!,y!)).toBe(referenceTileKey(fields,z!,x!,y!));
  });
  it('distinguishes field sets that share sources',()=>{
    const keys=new TileKeyCache();
    const plain=keys.key({...base,localPublicationRevision:null,sources:[a]},15,1,1);
    expect(keys.key({...base,localPublicationRevision:'614',sources:[a]},15,1,1)).not.toBe(plain);
    expect(keys.key({...base,localPublicationRevision:null,sources:[a,b]},15,1,1)).not.toBe(plain);
  });
  it('rejects fields that would sort after the coordinates',()=>{
    expect(()=>new TileKeyCache().key({...base,zoom:1,sources:[]} as never,1,1,1)).toThrow('sort before');
  });
});
