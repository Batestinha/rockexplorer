import {describe,expect,it} from 'vitest';
import {ImageryWarmer,tilesForArea,WARM_REQUEST_TILE_LIMIT} from '../src/imagery-warmer.js';

const catalog={sources:[{sourceId:'ortofotos',kind:'XYZ_RASTER',mosaic:true,sourceVersion:'v1',minimumZoom:10,maximumZoom:19}]} as never;
const instant={idleWaitMs:0,paceMs:0,backoffMs:0,sleep:async()=>{}};
const settle=async(warmer:ImageryWarmer)=>{for(let i=0;i<1000&&warmer.status().running;i++)await new Promise(r=>setTimeout(r,0));};

describe('tilesForArea',()=>{
  it('covers every zoom of a small area, including both corners',()=>{
    const tiles=tilesForArea({west:-8.9255,south:38.5345,east:-8.925,north:38.535,minimumZoom:14,maximumZoom:16});
    expect(new Set(tiles.map(t=>t[0]))).toEqual(new Set([14,15,16]));
    expect(tiles.filter(t=>t[0]===14)).toEqual([[14,7785,6288]]);
    expect(tiles).toHaveLength(3);
  });
  it('rejects requests over the tile budget',()=>{
    expect(()=>tilesForArea({west:-9.5,south:37,east:-6.2,north:42,minimumZoom:17,maximumZoom:17})).toThrow('warm_request_too_large');
    expect(WARM_REQUEST_TILE_LIMIT).toBe(100_000);
  });
});

describe('ImageryWarmer',()=>{
  it('warms both delivery variants once per tile and deduplicates queued tiles',async()=>{
    const calls:string[]=[];
    const warmer=new ImageryWarmer({catalog,busy:()=>false,warmTile:async(_s,_v,z,x,y,local)=>{calls.push(`${z}/${x}/${y}:${local??'-'}`);return 'stored';}},async()=>'42',instant);
    const area={west:-8.9255,south:38.5345,east:-8.925,north:38.535,minimumZoom:14,maximumZoom:14};
    expect(warmer.enqueue({areas:[area,area]})).toEqual({accepted:1,queued:expect.any(Number)});
    await settle(warmer);
    expect(calls).toEqual(['14/7785/6288:-','14/7785/6288:42']);
    expect(warmer.status()).toMatchObject({queued:0,running:false,processed:1,stored:2});
  });
  it('skips zooms the imagery source does not serve',async()=>{
    let warmed=0;
    const warmer=new ImageryWarmer({catalog,busy:()=>false,warmTile:async()=>{warmed++;return 'cached';}},async()=>'1',instant);
    warmer.enqueue({areas:[{west:-8.9255,south:38.5345,east:-8.925,north:38.535,minimumZoom:8,maximumZoom:9}]});
    await settle(warmer);
    expect(warmed).toBe(0);expect(warmer.status()).toMatchObject({processed:2,uncovered:2});
  });
  it('waits while viewers have renders in flight',async()=>{
    let busy=3,waits=0;const done:string[]=[];
    const warmer=new ImageryWarmer({catalog,busy:()=>busy-->0,warmTile:async(_s,_v,z)=>{done.push(String(z));return 'stored';}},async()=>{throw Error('no layers');},
      {...instant,sleep:async()=>{waits++;}});
    warmer.enqueue({areas:[{west:-8.9255,south:38.5345,east:-8.925,north:38.535,minimumZoom:14,maximumZoom:14}]});
    await settle(warmer);
    expect(waits).toBeGreaterThanOrEqual(3);expect(done).toEqual(['14']);
  });
  it('backs off after repeated provider failures and keeps going',async()=>{
    const sleeps:number[]=[];
    const warmer=new ImageryWarmer({catalog,busy:()=>false,warmTile:async()=>{throw Error('provider_unavailable');}},async()=>'7',
      {idleWaitMs:1,paceMs:2,backoffMs:999,sleep:async ms=>{sleeps.push(ms);}});
    warmer.enqueue({areas:[{west:-8.95,south:38.52,east:-8.9,north:38.56,minimumZoom:16,maximumZoom:16}]});
    await settle(warmer);
    expect(sleeps).toContain(999);
    expect(warmer.status()).toMatchObject({queued:0,failed:expect.any(Number),lastError:'provider_unavailable'});
  });
  it('validates request shape',()=>{
    const warmer=new ImageryWarmer({catalog,busy:()=>false,warmTile:async()=>'cached'},async()=>'1',instant);
    expect(()=>warmer.enqueue({areas:[{west:1,south:1,east:0,north:2,minimumZoom:1,maximumZoom:2}]})).toThrow();
    expect(()=>warmer.enqueue({areas:[]})).toThrow();
  });
});
