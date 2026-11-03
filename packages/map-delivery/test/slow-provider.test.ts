import sharp from 'sharp';
import {describe,expect,it,vi} from 'vitest';
import {NationalTileService,PROVIDER_REQUEST_MS,RENDER_QUEUE_WAIT_MS} from '../src/index.js';

const source={sourceId:'dgt',sourceVersion:'v1',title:'DGT',kind:'XYZ_RASTER',product:'ORTHOPHOTO',state:'READY',minimumZoom:14,maximumZoom:19,coverage:{type:'MultiPolygon',coordinates:[[[[-10,36],[-6,36],[-6,43],[-10,43],[-10,36]]]]},
  rights:{viewAllowed:true,offlineAllowed:false,redistributionAllowed:false},hosted:[],resolutionMetres:0.25,captureDate:'2025-01-01',
  online:{baseUrl:'https://cartografia.dgterritorio.gov.pt/wms/ortos2025',version:'1.3.0',spatialReference:'EPSG:3857',layers:'Ortos2025-RGB',styles:'',format:'image/png',minimumZoom:14,maximumZoom:19,tileSize:256}};
const catalog={sources:[],coverage:[source]} as never;
const z=14,x=7780,y=6293;
const png=()=>sharp({create:{width:256,height:256,channels:4,background:{r:90,g:120,b:60,alpha:1}}}).png().toBuffer();
const answer=async()=>new Response(new Uint8Array(await png()),{headers:{'content-type':'image/png'}});
const refused=()=>Object.assign(new TypeError('fetch failed'),{cause:{code:'UND_ERR_CONNECT_TIMEOUT'}});
const service=(fetcher:typeof fetch,connectCooldownMs=60000)=>{
  const put=vi.fn(async()=>undefined);
  return {put,tiles:new NationalTileService(catalog,{get:async()=>undefined,put} as never,{fetch:fetcher,connectRetryMs:1,connectCooldownMs})};
};

describe('slow and unreachable imagery providers',()=>{
  it('waits longer than the slowest measured provider answer',()=>{
    expect(PROVIDER_REQUEST_MS).toBeGreaterThan(31000);
    expect(RENDER_QUEUE_WAIT_MS).toBeGreaterThan(10000);
  });
  it('retries a failed connection once and saves the tile',async()=>{
    const fetcher=vi.fn().mockRejectedValueOnce(refused()).mockImplementationOnce(answer);
    const {tiles,put}=service(fetcher as never);
    const tile=await tiles.browserTile('dgt','v1',z,x,y);
    expect(tile.complete).toBe(true);expect(fetcher).toHaveBeenCalledTimes(2);
    await vi.waitFor(()=>expect(put).toHaveBeenCalledTimes(1));
  });
  it('stops after one retry and reports the connection failure',async()=>{
    const fetcher=vi.fn().mockRejectedValue(refused());
    const {tiles,put}=service(fetcher as never);
    await expect(tiles.browserTile('dgt','v1',z,x,y)).rejects.toMatchObject({code:'provider_connect_timeout',status:503});
    expect(fetcher).toHaveBeenCalledTimes(2);expect(put).not.toHaveBeenCalled();
  });
  it('skips a host that stopped accepting connections, so other tiles fail at once',async()=>{
    const fetcher=vi.fn().mockRejectedValue(refused());
    const {tiles}=service(fetcher as never);
    await expect(tiles.browserTile('dgt','v1',z,x,y)).rejects.toMatchObject({code:'provider_connect_timeout'});
    await expect(tiles.browserTile('dgt','v1',z,x+1,y)).rejects.toMatchObject({code:'provider_connect_timeout'});
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('tries the host again once the cooldown ends',async()=>{
    const fetcher=vi.fn().mockRejectedValueOnce(refused()).mockRejectedValueOnce(refused()).mockImplementationOnce(answer);
    const {tiles}=service(fetcher as never,1);
    await expect(tiles.browserTile('dgt','v1',z,x,y)).rejects.toMatchObject({code:'provider_connect_timeout'});
    await new Promise(resolve=>setTimeout(resolve,5));
    expect((await tiles.browserTile('dgt','v1',z,x+1,y)).complete).toBe(true);
  });
  it('does not retry an answered request',async()=>{
    const fetcher=vi.fn(async()=>new Response('no',{status:500}));
    const {tiles}=service(fetcher as never);
    await expect(tiles.browserTile('dgt','v1',z,x,y)).rejects.toMatchObject({code:'provider_http_500'});
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
