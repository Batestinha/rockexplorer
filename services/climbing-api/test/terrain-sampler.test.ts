import {deflateSync,crc32} from 'node:zlib';
import {describe,it,expect} from 'vitest';
import {decodePng,terrariumHeights,PmtilesTerrainSampler,terrainPinFromEnvironment,GeographyArchiveSource} from '../src/terrain-sampler.js';
import {approachElevationPoints} from '../../../src/climbing/approach-metrics.js';

const chunk=(type:string,data:Buffer)=>{const head=Buffer.alloc(8);head.writeUInt32BE(data.length,0);head.write(type,4,'ascii');
  const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type,'ascii'),data])),0);return Buffer.concat([head,data,crc]);};
/** An RGB(A) PNG whose rows use filters 0..4 in turn, so every filter path is decoded. */
function png(width:number,height:number,channels:3|4,pixel:(x:number,y:number)=>number[]){
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=channels===4?6:2;
  const stride=width*channels,rows:Buffer[]=[],raw:number[][]=[];
  for(let y=0;y<height;y++){const line=Array.from({length:width},(_,x)=>pixel(x,y)).flat();raw.push(line);
    const filter=y%5,up=raw[y-1],out=Buffer.alloc(stride+1);out[0]=filter;
    for(let i=0;i<stride;i++){const a=i>=channels?line[i-channels]!:0,b=up?up[i]!:0,c=up&&i>=channels?up[i-channels]!:0;
      const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c),paeth=pa<=pb&&pa<=pc?a:pb<=pc?b:c;
      const predict=[0,a,b,(a+b)>>1,paeth][filter]!;out[i+1]=(line[i]!-predict)&255;}
    rows.push(out);}
  return Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(Buffer.concat(rows))),chunk('IEND',Buffer.alloc(0))]);
}
const terrarium=(h:number)=>{const v=h+32768;return [Math.floor(v/256),Math.floor(v)%256,Math.round((v%1)*256)];};

describe('terrain sampling from the pinned DTM (approach derivations 2026-11-19)',()=>{
  it('decodes terrarium PNG heights through every row filter, and alpha 0 as no value',()=>{
    const image=png(7,10,4,(x,y)=>[...terrarium(100+x*3.5+y*0.25),x===6&&y===9?0:255]);
    const heights=terrariumHeights(decodePng(image));
    expect(heights[0]).toBeCloseTo(100,2);expect(heights[9*7+5]).toBeCloseTo(100+5*3.5+9*0.25,2);expect(heights[9*7+6]).toBeNaN();
    expect(terrariumHeights(decodePng(png(3,3,3,(x,y)=>terrarium(-12.5+x+y)))) [8]).toBeCloseTo(-8.5,2);
  });
  it('samples heights bilinearly at the finest zoom, reading each tile once within its budget',async()=>{
    // One z14 tile around Cabo da Roca, heights rising 1 m per pixel eastward.
    const z=14,size=256,tx=Math.floor((-9.495+180)/360*2**z),ty=Math.floor((1-Math.log(Math.tan(38.78*Math.PI/180)+1/Math.cos(38.78*Math.PI/180))/Math.PI)/2*2**z);
    const tile=png(size,size,3,x=>terrarium(50+x));let reads=0;
    const archive={getHeader:async()=>({maxZoom:z}),getZxy:async(zz:number,x:number,y:number)=>{reads++;return zz===z&&x===tx&&y===ty?{data:tile.buffer.slice(tile.byteOffset,tile.byteOffset+tile.byteLength)}:undefined;}};
    const pin={sourceId:'dgt-mainland-topographic-terrain',file:'mainland-terrain-'+'e'.repeat(64)+'.pmtiles',sha256:'e'.repeat(64),slopeMethod:'DTM_DERIVED_10M' as const};
    const sampler=new PmtilesTerrainSampler(pin,archive as never);
    const lon=(px:number)=>(tx*size+px+0.5)/(size*2**z)*360-180,lat=(py:number)=>{const n=Math.PI-2*Math.PI*(ty*size+py+0.5)/(size*2**z);return Math.atan(Math.sinh(n))*180/Math.PI;};
    const walk=approachElevationPoints([[lon(20),lat(100)],[lon(120),lat(100)]],10);
    const heights=await sampler.heights(walk);
    expect(heights[0]).toBeCloseTo(70,1);expect(heights.at(-1)).toBeCloseTo(170,1);expect(reads).toBe(1);
    expect(sampler.failures()).toBe(0);
    // Out of read budget: the points are null and the sampler reports it, so the measurement is retried, not stored.
    const tight=new PmtilesTerrainSampler(pin,archive as never,0);expect((await tight.heights(walk))[0]).toBeNull();expect(tight.failures()).toBeGreaterThan(0);
    // Beside slope: 1 m per pixel, a z14 pixel being ≈7.44 m on the ground here, is atan(1/7.44) ≈ 7.7°; off the tile
    // there is no value, never a guess.
    const metresPerPixel=40_075_016.7/(size*2**z)*Math.cos(lat(100)*Math.PI/180),slopes=await sampler.besideSlopes(walk,5);
    for(const v of slopes[3]!)expect(v).toBeCloseTo(Math.atan(1/metresPerPixel)*180/Math.PI,0);
    expect(await sampler.heights(approachElevationPoints([[lon(-300),lat(100)],[lon(-200),lat(100)]],10))).toEqual(expect.arrayContaining([null]));
  });
  it('pins only a content-addressed archive and reads it in bounded ranges with the owner credential',async()=>{
    process.env.CLIMBING_TERRAIN_ARCHIVE='mainland-terrain-'+'6d1ba036'.repeat(8)+'.pmtiles';process.env.CLIMBING_TERRAIN_SOURCE_ID='dgt-mainland-topographic-terrain';
    expect(terrainPinFromEnvironment()).toMatchObject({sha256:'6d1ba036'.repeat(8),slopeMethod:'DTM_DERIVED_10M'});
    process.env.CLIMBING_TERRAIN_ARCHIVE='mainland-terrain.pmtiles';expect(()=>terrainPinFromEnvironment()).toThrow();
    delete process.env.CLIMBING_TERRAIN_ARCHIVE;delete process.env.CLIMBING_TERRAIN_SOURCE_ID;
    const seen:{url:string;range:string|null;auth:string|null}[]=[];
    const source=new GeographyArchiveSource('https://geography.internal:8443','tok','a.pmtiles',(async(url:URL,init:RequestInit)=>{
      const headers=new Headers(init.headers);seen.push({url:String(url),range:headers.get('range'),auth:headers.get('authorization')});
      return new Response(new Uint8Array(4),{status:206,headers:{etag:'"x"'}});}) as never);
    await source.getBytes(0,64*1024**2);
    expect(seen).toEqual([{url:'https://geography.internal:8443/v1/archives/a.pmtiles',range:'bytes=0-16777215',auth:'Bearer tok'}]);
  });
});
