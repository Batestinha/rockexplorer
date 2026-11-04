import sharp from 'sharp';
import {describe,expect,it,vi} from 'vitest';
import {NationalTileService,coarseFillScores} from '../src/index.js';

const SIZE=256;
const edition=(id:string,acquiredAt:string)=>({sourceId:id,sourceVersion:'v1',title:id,kind:'XYZ_RASTER',product:'ORTHOPHOTO',state:'READY',minimumZoom:14,maximumZoom:19,
  coverage:{type:'MultiPolygon',coordinates:[[[[-10,36],[-6,36],[-6,43],[-10,43],[-10,36]]]]},rights:{viewAllowed:true,offlineAllowed:false,redistributionAllowed:false},hosted:[],resolutionMetres:0.25,acquiredAt,
  online:{baseUrl:`https://cartografia.dgterritorio.gov.pt/wms/${id}`,version:'1.3.0',spatialReference:'EPSG:3857',layers:id,styles:'',format:'image/png',minimumZoom:14,maximumZoom:19,tileSize:256}});
const z=17,x=62138,y=50241;
// Deterministic noise: no two neighbours repeat, like a real photo.
const photo=(red:number)=>{const b=Buffer.alloc(SIZE*SIZE*4);for(let i=0;i<b.length;i+=4){const n=i/4;b[i]=red;b[i+1]=(n*7+(n>>8)*13)%251;b[i+2]=(n*11)%241;b[i+3]=255;}return b;};
const blocks=(red:number,block=25)=>{const b=Buffer.alloc(SIZE*SIZE*4);for(let row=0;row<SIZE;row++)for(let col=0;col<SIZE;col++){const i=(row*SIZE+col)*4,c=Math.floor(col/block)+Math.floor(row/block)*7;b[i]=red;b[i+1]=(c*37)%256;b[i+2]=(c*53)%256;b[i+3]=255;}return b;};
const empty=()=>Buffer.alloc(SIZE*SIZE*4);
const png=(rgba:Buffer)=>sharp(rgba,{raw:{width:SIZE,height:SIZE,channels:4}}).png().toBuffer();
type Answer=Buffer|Error;
const service=(editions:Record<string,Answer>)=>{
  const fetcher=vi.fn(async(url:URL)=>{
    const answer=editions[String(url).match(/\/wms\/([^?]+)/)![1]!]!;
    if(answer instanceof Error)throw answer;
    return new Response(new Uint8Array(await png(answer)),{headers:{'content-type':'image/png'}});
  });
  const put=vi.fn(async()=>undefined);
  const catalog={sources:[{sourceId:'ortofotos',sourceVersion:'r',kind:'XYZ_RASTER',mosaic:true,minimumZoom:14,maximumZoom:19}],
    coverage:[edition('e2025','2025-01-01'),edition('e2021','2021-01-01'),edition('e2018','2018-01-01'),edition('e2005','2005-01-01')].filter(e=>e.sourceId in editions)} as never;
  return {fetcher,put,tiles:new NationalTileService(catalog,{get:async()=>undefined,put} as never,{fetch:fetcher as never,connectRetryMs:1,connectCooldownMs:1})};
};
const reds=async(bytes:Buffer)=>{const {data}=await sharp(bytes).ensureAlpha().raw().toBuffer({resolveWithObject:true});const seen=new Set<number>();for(let i=0;i<data.length;i+=4)if(data[i+3])seen.add(data[i]!);return [...seen].sort((a,b)=>a-b);};
const share=(scores:Float32Array)=>scores.reduce((sum,score)=>sum+(score>0?1:0),0)/scores.length;

describe('coarse provider filler detection',()=>{
  it('flags stretched blocks and leaves photos and transparency alone',()=>{
    expect(share(coarseFillScores(blocks(10),SIZE))).toBe(1);
    expect(share(coarseFillScores(photo(10),SIZE))).toBe(0);
    expect(share(coarseFillScores(empty(),SIZE))).toBe(0);
  });
  it('does not mistake a photo stretched beyond its native detail for filler',async()=>{
    // Each photo pixel doubled, as the provider does at zoom 20: about 0.5 identical neighbours, plus smooth ground.
    const doubled=Buffer.alloc(SIZE*SIZE*4);for(let row=0;row<SIZE;row++)for(let col=0;col<SIZE;col++){const i=(row*SIZE+col)*4,n=(row>>2)*SIZE+(col>>2);doubled[i]=10;doubled[i+1]=(n*7)%251;doubled[i+2]=(n*11)%241;doubled[i+3]=255;}
    expect(share(coarseFillScores(doubled,SIZE,17))).toBe(1);
    expect(share(coarseFillScores(doubled,SIZE,21))).toBe(0);
    expect(share(coarseFillScores(blocks(10),SIZE,21))).toBe(1);
  });
  it('ignores small flat patches such as a roof',()=>{
    const roof=photo(10);for(let row=32;row<64;row++)blocks(10).copy(roof,(row*SIZE+32)*4,(row*SIZE+32)*4,(row*SIZE+96)*4);
    expect(share(coarseFillScores(roof,SIZE))).toBe(0);
  });
  it('treats a small low-scoring hole inside filler as filler',()=>{
    const holed=blocks(10);for(let row=96;row<112;row++)photo(10).copy(holed,(row*SIZE+96)*4,(row*SIZE+96)*4,(row*SIZE+112)*4);
    expect(share(coarseFillScores(holed,SIZE))).toBe(1);
  });
  it('flags only the filler part of a tile',()=>{
    const mixed=photo(10);blocks(10).copy(mixed,0,0,SIZE*128*4);
    expect(share(coarseFillScores(mixed,SIZE))).toBeCloseTo(.5,1);
  });
});

describe('editions behind coarse filler',()=>{
  it('shows the sharp older edition where the newest is filler',async()=>{
    const {tiles,put}=service({e2025:blocks(10),e2018:photo(20)});
    const tile=await tiles.browserTile('ortofotos','r',z,x,y);
    expect(await reds(tile.bytes)).toEqual([20]);expect(tile.complete).toBe(true);
    await vi.waitFor(()=>expect(put).toHaveBeenCalledTimes(1));
  });
  it('does not ask older editions when the newest is sharp',async()=>{
    const {tiles,fetcher}=service({e2025:photo(10),e2018:photo(20)});
    expect(await reds((await tiles.browserTile('ortofotos','r',z,x,y)).bytes)).toEqual([10]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('replaces only the filler part of a mixed tile',async()=>{
    const mixed=photo(10);blocks(10).copy(mixed,0,0,SIZE*128*4);
    const {tiles}=service({e2025:mixed,e2018:photo(20)});
    expect(await reds((await tiles.browserTile('ortofotos','r',z,x,y)).bytes)).toEqual([10,20]);
  });
  it('keeps the filler when no edition does better, so land is never left empty',async()=>{
    const {tiles,put}=service({e2025:blocks(10),e2021:empty(),e2018:blocks(20)});
    const tile=await tiles.browserTile('ortofotos','r',z,x,y);
    expect(await reds(tile.bytes)).toEqual([10]);expect(tile.complete).toBe(true);
    await vi.waitFor(()=>expect(put).toHaveBeenCalledTimes(1));
  });
  it('prefers the more detailed edition when every edition looks flat',async()=>{
    const {tiles}=service({e2025:blocks(10,25),e2018:blocks(20,5)});
    expect(await reds((await tiles.browserTile('ortofotos','r',z,x,y)).bytes)).toEqual([20]);
  });
  it('stays on the newest clear improvement instead of a more detailed older photo',async()=>{
    const {tiles}=service({e2025:blocks(10,25),e2018:blocks(20,5),e2005:photo(30)});
    expect(await reds((await tiles.browserTile('ortofotos','r',z,x,y)).bytes)).toEqual([20]);
  });
  it('saves the tile when an edition between them has no photo',async()=>{
    const {tiles,put}=service({e2025:blocks(10),e2021:empty(),e2018:photo(20)});
    const tile=await tiles.browserTile('ortofotos','r',z,x,y);
    expect(await reds(tile.bytes)).toEqual([20]);expect(tile.complete).toBe(true);
    await vi.waitFor(()=>expect(put).toHaveBeenCalledTimes(1));
  });
  it('shows the filler without saving it while the older edition is unreachable',async()=>{
    const {tiles,put}=service({e2025:blocks(10),e2018:new Error('down')});
    const tile=await tiles.browserTile('ortofotos','r',z,x,y);
    expect(await reds(tile.bytes)).toEqual([10]);expect(tile.complete).toBe(false);
    await new Promise(resolve=>setTimeout(resolve,20));expect(put).not.toHaveBeenCalled();
  });
});
