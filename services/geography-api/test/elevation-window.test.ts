// Elevation windows are read from rasters as administrators supply them: any supported projection, pixel size,
// vertical unit, compression and layout must give the same metres on the region's grid.
import {deflateSync} from 'node:zlib';
import {describe,expect,it} from 'vitest';
import {CoordinateSystemSchema,projector,resolveCoordinateSystem} from '@topomare/geography-contracts';
import {bufferSource} from '../src/datasets/byte-source.js';
import {elevationWindow,openAsciiGrid,openGeoTiff,unLzw} from '../src/datasets/read-raster.js';
import {asciiGrid,geotiff} from './dataset-fixtures.js';

/** TIFF's LZW, written independently of the reader: most significant bit first, one code early. */
function lzw(data:Uint8Array):Uint8Array{
  const out:number[]=[];let buffer=0,bits=0,width=9,next=258,prefix=-1,table=new Map<number,number>();
  const put=(code:number)=>{buffer=(buffer<<width)|code;bits+=width;while(bits>=8){out.push((buffer>>>(bits-8))&255);bits-=8;}buffer&=(1<<bits)-1;};
  put(256);
  for(const byte of data){
    if(prefix===-1){prefix=byte;continue;}
    const key=prefix*256+byte,found=table.get(key);
    if(found!==undefined){prefix=found;continue;}
    put(prefix);table.set(key,next++);
    if(next>=4094){put(256);table=new Map();next=258;width=9;}else if(next===(1<<width))width++;
    prefix=byte;
  }
  if(prefix!==-1){put(prefix);next++;if(next===(1<<width))width++;}
  put(257);if(bits)out.push((buffer<<(8-bits))&255);
  return Uint8Array.from(out);
}
interface Options{width:number;height:number;value:(column:number,row:number)=>number;kind:'float32'|'int16';compression:1|5|8;predictor:1|2|3;origin:[number,number];pixel:number;epsg:number;rows:number;noData?:number;/** Square tiles of this size instead of strips. */tile?:number}
function tiff(o:Options):Uint8Array{
  const bytesPer=o.kind==='float32'?4:2,strips:Uint8Array[]=[];
  const block=(left:number,top:number,columns:number,rows:number)=>{
    const raw=new Uint8Array(rows*columns*bytesPer),view=new DataView(raw.buffer);
    // Past the image a tile is padding.
    const value=(x:number,y:number)=>left+x<o.width&&top+y<o.height?o.value(left+x,top+y):0;
    for(let row=0;row<rows;row++){
      const at=row*columns*bytesPer;
      if(o.predictor===3){
        const big=new Uint8Array(columns*4),bigView=new DataView(big.buffer),line=raw.subarray(at,at+columns*4);
        for(let x=0;x<columns;x++)bigView.setFloat32(x*4,value(x,row),false);
        for(let x=0;x<columns;x++)for(let byte=0;byte<4;byte++)line[byte*columns+x]=big[x*4+byte]!;
        for(let index=line.length-1;index>0;index--)line[index]=(line[index]!-line[index-1]!)&255;
      }else{
        for(let x=0;x<columns;x++)o.kind==='float32'?view.setFloat32(at+x*4,value(x,row),true):view.setInt16(at+x*2,value(x,row),true);
        if(o.predictor===2)for(let x=columns-1;x>0;x--)view.setUint16(at+x*2,(view.getUint16(at+x*2,true)-view.getUint16(at+(x-1)*2,true))&65535,true);
      }
    }
    strips.push(o.compression===1?raw:o.compression===8?deflateSync(raw):lzw(raw));
  };
  if(o.tile)for(let top=0;top<o.height;top+=o.tile)for(let left=0;left<o.width;left+=o.tile)block(left,top,o.tile,o.tile);
  else for(let top=0;top<o.height;top+=o.rows)block(0,top,o.width,Math.min(o.rows,o.height-top));
  const doubles=(values:number[])=>{const out=new Uint8Array(values.length*8),view=new DataView(out.buffer);values.forEach((value,index)=>view.setFloat64(index*8,value,true));return out;};
  const longs=(values:number[])=>{const out=new Uint8Array(values.length*4),view=new DataView(out.buffer);values.forEach((value,index)=>view.setUint32(index*4,value,true));return out;};
  const shorts=(values:number[])=>{const out=new Uint8Array(values.length*2),view=new DataView(out.buffer);values.forEach((value,index)=>view.setUint16(index*2,value,true));return out;};
  const text=(value:string)=>new TextEncoder().encode(value+'\0');
  type Tag=[tag:number,type:number,count:number,data:Uint8Array];
  const tags:Tag[]=[[256,4,1,longs([o.width])],[257,4,1,longs([o.height])],[258,3,1,shorts([bytesPer*8])],[259,3,1,shorts([o.compression])],[262,3,1,shorts([1])],
    ...(o.tile?[]:[[273,4,strips.length,new Uint8Array(strips.length*4)] as Tag]),[277,3,1,shorts([1])],
    ...(o.tile?[]:[[278,4,1,longs([o.rows])] as Tag,[279,4,strips.length,longs(strips.map(strip=>strip.byteLength))] as Tag]),
    [317,3,1,shorts([o.predictor])],
    ...(o.tile?[[322,4,1,longs([o.tile])] as Tag,[323,4,1,longs([o.tile])] as Tag,[324,4,strips.length,new Uint8Array(strips.length*4)] as Tag,[325,4,strips.length,longs(strips.map(strip=>strip.byteLength))] as Tag]:[]),
    [339,3,1,shorts([o.kind==='float32'?3:2])],[33550,12,3,doubles([o.pixel,o.pixel,0])],[33922,12,6,doubles([0,0,0,o.origin[0],o.origin[1],0])],
    [34735,3,12,shorts([1,1,0,2,1024,0,1,1,3072,0,1,o.epsg])],...(o.noData===undefined?[]:[[42113,2,String(o.noData).length+1,text(String(o.noData))] as Tag])];
  const directory=8,extraStart=directory+2+tags.length*12+4;
  let extra=extraStart;
  const placed=tags.map(tag=>{const inline=tag[3].byteLength<=4,at=inline?0:extra;if(!inline)extra+=tag[3].byteLength+(tag[3].byteLength%2);return {tag,inline,at};});
  let data=extra;const offsets=strips.map(strip=>{const at=data;data+=strip.byteLength;return at;});
  placed.find(entry=>entry.tag[0]===(o.tile?324:273))!.tag[3]=longs(offsets);
  const out=new Uint8Array(data),view=new DataView(out.buffer);
  out.set([0x49,0x49]);view.setUint16(2,42,true);view.setUint32(4,directory,true);view.setUint16(directory,tags.length,true);
  placed.forEach(({tag,inline,at},index)=>{
    const entry=directory+2+index*12;view.setUint16(entry,tag[0],true);view.setUint16(entry+2,tag[1],true);view.setUint32(entry+4,tag[2],true);
    if(inline)out.set(tag[3],entry+8);else{view.setUint32(entry+8,at,true);out.set(tag[3],at);}
  });
  strips.forEach((strip,index)=>out.set(strip,offsets[index]!));
  return out;
}
const utm30=resolveCoordinateSystem('EPSG:25830')!,wgs84=resolveCoordinateSystem('EPSG:4326')!;
const height=(x:number,y:number)=>600+0.08*(x-500_000)+0.03*(y-4_400_000);
const request=(bounds:[number,number,number,number],resolutionMetres:number,extra:object={})=>({source:utm30,grid:utm30,bounds,resolutionMetres,scale:1,offset:0,unitMetres:1,noData:null,...extra});

describe('elevation windows',()=>{
  it('reads LZW the way TIFF writes it, through table growth and reset',()=>{
    const data=new Uint8Array(60_000);let seed=7;
    for(let index=0;index<data.length;index++){seed=(seed*1103515245+12345)&0x7fffffff;data[index]=index%97<40?index%7:index%1000<300?65:(seed>>16)&255;}
    expect(Buffer.from(unLzw(lzw(data),data.length)).equals(Buffer.from(data))).toBe(true);
    expect(Buffer.from(unLzw(lzw(new Uint8Array(5000).fill(9)),5000)).equals(Buffer.alloc(5000,9))).toBe(true);
  });
  it('gives the same metres whatever the compression, predictor or strip layout',async()=>{
    const base={width:90,height:70,origin:[500_000,4_400_140] as [number,number],pixel:2,epsg:25830,rows:16};
    const exact=(column:number,row:number)=>height(500_000+(column+0.5)*2,4_400_140-(row+0.5)*2),whole=(column:number,row:number)=>Math.round(exact(column,row));
    const variants:Options[]=[{...base,kind:'float32',compression:1,predictor:1,value:exact},{...base,kind:'float32',compression:8,predictor:1,value:exact},{...base,kind:'float32',compression:5,predictor:1,value:exact},
      {...base,kind:'float32',compression:8,predictor:3,value:exact},{...base,kind:'float32',compression:5,predictor:3,value:exact,rows:70},
      {...base,kind:'float32',compression:8,predictor:3,value:exact,tile:32},{...base,kind:'float32',compression:5,predictor:1,value:exact,tile:64},{...base,kind:'float32',compression:1,predictor:1,value:exact,tile:16}];
    for(const variant of variants){
      const raster=await openGeoTiff(bufferSource('dem.tif',tiff(variant)));
      const window=await elevationWindow([raster],request([500_020,4_400_020,500_120,4_400_100],2));
      expect([window.width,window.height,window.valid]).toEqual([50,40,2000]);
      // Row 0 is the north edge; a pixel's value is the height at its centre.
      expect(window.values[0]).toBeCloseTo(height(500_021,4_400_099),3);
      expect(window.values[39*50+49]).toBeCloseTo(height(500_119,4_400_021),3);
    }
    for(const variant of [{...base,kind:'int16' as const,compression:8 as const,predictor:2 as const,value:whole},{...base,kind:'int16' as const,compression:5 as const,predictor:2 as const,value:whole},
      {...base,kind:'int16' as const,compression:8 as const,predictor:2 as const,value:whole,tile:32}]){
      const window=await elevationWindow([await openGeoTiff(bufferSource('dem.tif',tiff(variant)))],request([500_020,4_400_020,500_120,4_400_100],2));
      expect(window.values[0]).toBe(whole(10,20));expect(window.values[39*50+49]).toBe(whole(59,59));
    }
  });
  it('refuses a compression it cannot read, in words',async()=>{
    const bytes=tiff({width:8,height:8,origin:[500_000,4_400_016],pixel:2,epsg:25830,rows:8,kind:'float32',compression:1,predictor:1,value:()=>1});
    // Compression is the fourth entry of the directory; 50000 is Zstandard.
    new DataView(bytes.buffer).setUint16(8+2+3*12+8,50000,true);
    await expect((await openGeoTiff(bufferSource('dem.tif',bytes))).read(0,0,8,8)).rejects.toThrow(/Uncompressed, LZW and Deflate/u);
  });
  it('leaves ground without data empty rather than inventing it',async()=>{
    const bytes=geotiff({width:300,height:280,origin:[500_000,4_400_560],pixel:[2,2],epsg:25830,noData:-9999,value:(column,row)=>column>250?-9999:height(500_000+(column+0.5)*2,4_400_560-(row+0.5)*2)});
    const window=await elevationWindow([await openGeoTiff(bufferSource('dem.tif',bytes))],request([500_400,4_400_100,500_700,4_400_200],4));
    expect([window.width,window.height]).toEqual([75,25]);
    // Data ends 502 m east of the origin and the raster itself at 600 m: the rest of the window is empty.
    expect(window.values[10*75+10]).toBeCloseTo(height(500_442,4_400_158),1);
    expect(Number.isNaN(window.values[10*75+40]!)).toBe(true);expect(Number.isNaN(window.values[10*75+70]!)).toBe(true);
    expect(window.valid).toBeLessThan(75*25/2);
  });
  it('turns feet into metres and a text grid in another zone into the region’s grid',async()=>{
    const zone=CoordinateSystemSchema.parse({id:'REGION:test-zone',name:'Test zone 55 south',method:'TRANSVERSE_MERCATOR',ellipsoid:'GRS80',datum:{name:'Test',toWgs84:'EQUIVALENT'},
      latitudeOfOrigin:0,centralMeridian:147,scaleFactor:0.9996,falseEasting:500000,falseNorthing:10000000,unit:'metre'});
    const grid=resolveCoordinateSystem('EPSG:3112')!,toZone=projector(zone),toGrid=projector(grid);
    const feet=(x:number,y:number)=>(300+0.05*(x-520_000)+0.02*(y-5_300_000))/0.3048;
    const text=asciiGrid({columns:80,rows:60,west:520_000,south:5_300_000,cell:5,noData:-9999,value:(column,row)=>feet(520_000+(column+0.5)*5,5_300_000+(59-row+0.5)*5)});
    const raster=await openAsciiGrid(bufferSource('dem.asc',text));
    const centre=toGrid.forward(toZone.inverse([520_200,5_300_150])),bounds:[number,number,number,number]=[Math.round(centre[0])-100,Math.round(centre[1])-80,Math.round(centre[0])+100,Math.round(centre[1])+80];
    const window=await elevationWindow([raster],{source:zone,grid,bounds,resolutionMetres:5,scale:1,offset:0,unitMetres:0.3048,noData:null});
    expect([window.width,window.height,window.valid]).toEqual([40,32,1280]);
    // Any pixel: where its centre lies in the source zone decides its height, now in metres.
    for(const [column,row] of [[0,0],[20,16],[39,31]] as const){
      const [x,y]=toZone.forward(toGrid.inverse([bounds[0]+(column+0.5)*5,bounds[3]-(row+0.5)*5]));
      expect(window.values[row*40+column]).toBeCloseTo(feet(x,y)*0.3048,2);
    }
  });
  it('reads a raster in degrees onto a metric grid',async()=>{
    const toGrid=projector(utm30),[lon,lat]=toGrid.inverse([500_500,4_400_500]),step=0.0001;
    const value=(column:number,row:number)=>1000+2000*((lon-0.01+(column+0.5)*step)-lon)+3000*((lat+0.01-(row+0.5)*step)-lat);
    const bytes=geotiff({width:200,height:200,origin:[lon-0.01,lat+0.01],pixel:[step,step],epsg:4326,geographic:true,value});
    const window=await elevationWindow([await openGeoTiff(bufferSource('dem.tif',bytes))],{...request([500_400,4_400_400,500_600,4_400_600],10),source:wgs84});
    expect([window.width,window.height,window.valid]).toEqual([20,20,400]);
    const [x,y]=toGrid.inverse([500_400+10.5*10,4_400_600-7.5*10]);
    expect(window.values[7*20+10]).toBeCloseTo(1000+2000*(x-lon)+3000*(y-lat),2);
  });
  it('bounds what one window may hold',async()=>{
    const raster=await openGeoTiff(bufferSource('dem.tif',geotiff({width:16,height:16,origin:[500_000,4_400_032],pixel:[2,2],epsg:25830,value:()=>1})));
    await expect(elevationWindow([raster],request([500_000,4_400_000,502_000,4_402_000],1))).rejects.toThrow(/1\.2 million/u);
  });
});
