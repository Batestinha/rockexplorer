// Elevation windows: the part of an elevation raster that one processing cell needs, resampled onto the region's
// metric grid and expressed in metres. Whatever projection, pixel size, vertical unit or tiling a source has, a
// detector always receives the same thing: a square-pixel grid in the region's own coordinates.
import {inflateSync} from 'node:zlib';
import {LINEAR_UNITS,projector,type CoordinateSystem} from '@topomare/geography-contracts';
import {InspectionError,readExactly,readText,type ByteSource} from './byte-source.js';
import {inspectAsciiGrid,inspectGeoTiff,tiffLayout,type TiffLayout} from './inspect-raster.js';

type Box=[number,number,number,number];
/** A raster opened for reading: its place in its own coordinates and a way to read a block of pixels (row 0 is north). */
export interface OpenRaster{width:number;height:number;bounds:Box;noData:number|null;
  /** Samples of the pixel rectangle [x0,x1)×[y0,y1), row by row; values that are not data are NaN. */
  read(x0:number,y0:number,x1:number,y1:number):Promise<Float32Array>}
const MOST_PIXELS=24_000_000;

/** TIFF's variant of LZW: codes most significant bit first, widening one code early. */
export function unLzw(input:Uint8Array,expected:number):Uint8Array{
  const out=new Uint8Array(expected),prefix=new Int32Array(4096),suffix=new Uint8Array(4096),lengths=new Int32Array(4096);
  let next=258,width=9,buffer=0,bits=0,at=0,previous=-1,written=0;
  const lengthOf=(code:number)=>code<256?1:lengths[code]!;
  while(written<expected){
    while(bits<width){if(at>=input.length)return out;buffer=(buffer<<8)|input[at++]!;bits+=8;}
    const code=(buffer>>>(bits-width))&((1<<width)-1);bits-=width;buffer&=(1<<bits)-1;
    if(code===257)break;
    if(code===256){next=258;width=9;previous=-1;continue;}
    if(previous===-1){if(code>255)throw new InspectionError('invalid','The compressed data is damaged');out[written++]=code;previous=code;continue;}
    if(code>next)throw new InspectionError('invalid','The compressed data is damaged');
    const fresh=code===next,length=fresh?lengthOf(previous)+1:lengthOf(code);
    let position=written+length-1,walk=fresh?previous:code;
    // A code not yet in the table is the previous string followed by its own first byte, filled in below.
    const last=fresh?position--:-1;
    while(walk>=256){if(position<expected)out[position]=suffix[walk]!;position--;walk=prefix[walk]!;}
    if(position<expected)out[position]=walk;
    if(last>=0&&last<expected)out[last]=walk;
    written+=length;
    if(next<4096){prefix[next]=previous;suffix[next]=walk;lengths[next]=lengthOf(previous)+1;next++;}
    if(next===(1<<width)-1&&width<12)width++;
    previous=code;
  }
  return out;
}

function decodeBlock(layout:TiffLayout,packed:Uint8Array,columns:number,rows:number,name:string):Float32Array{
  const bytesPer=layout.bits/8,samples=layout.planar===2?1:layout.samples,stride=samples*bytesPer,rowBytes=columns*stride,expected=rows*rowBytes;
  let bytes:Uint8Array;
  if(layout.compression===1)bytes=packed;
  else if(layout.compression===5)bytes=unLzw(packed,expected);
  else if(layout.compression===8||layout.compression===32946)bytes=inflateSync(packed,{maxOutputLength:expected+1024});
  else throw new InspectionError('unsupported',`${name} is compressed in a way this release cannot read (TIFF compression ${layout.compression}). Uncompressed, LZW and Deflate are supported.`);
  if(bytes.byteLength<expected)throw new InspectionError('truncated',`${name} has a block shorter than its size says`);
  if(layout.predictor===2){
    // Horizontal differencing: each sample is stored as its difference from the one before it in the row.
    const little=layout.little;
    if(bytes===packed)bytes=bytes.slice();
    const own=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    for(let row=0;row<rows;row++)for(let at=row*rowBytes+stride;at<(row+1)*rowBytes;at+=bytesPer){
      if(bytesPer===1)bytes[at]=(bytes[at]!+bytes[at-stride]!)&255;
      else if(bytesPer===2)own.setUint16(at,(own.getUint16(at,little)+own.getUint16(at-stride,little))&65535,little);
      else if(bytesPer===4)own.setUint32(at,(own.getUint32(at,little)+own.getUint32(at-stride,little))>>>0,little);
      else throw new InspectionError('unsupported',`${name} uses a predictor on ${layout.bits}-bit samples, which this release cannot read`);
    }
  }
  const out=new Float32Array(columns*rows);
  if(layout.predictor===3){
    // Floating-point predictor: bytes of a row are differenced, then grouped by significance, most significant first.
    if(layout.sampleFormat!==3)throw new InspectionError('invalid',`${name} uses the floating-point predictor on samples that are not floating point`);
    const row=new Uint8Array(rowBytes),value=new DataView(new ArrayBuffer(8));
    for(let y=0;y<rows;y++){
      row.set(bytes.subarray(y*rowBytes,(y+1)*rowBytes));
      for(let at=samples;at<rowBytes;at++)row[at]=(row[at]!+row[at-samples]!)&255;
      for(let x=0;x<columns;x++){
        for(let byte=0;byte<bytesPer;byte++)value.setUint8(byte,row[byte*columns*samples+x*samples]!);
        out[y*columns+x]=bytesPer===4?value.getFloat32(0,false):value.getFloat64(0,false);
      }
    }
    return out;
  }
  if(layout.predictor!==1&&layout.predictor!==2)throw new InspectionError('unsupported',`${name} uses a predictor this release cannot read`);
  const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),little=layout.little,kind=layout.sampleFormat*100+layout.bits;
  for(let index=0,at=0;index<out.length;index++,at+=stride){
    out[index]=kind===332?data.getFloat32(at,little):kind===364?data.getFloat64(at,little):kind===216?data.getInt16(at,little):kind===232?data.getInt32(at,little)
      :kind===116?data.getUint16(at,little):kind===132?data.getUint32(at,little):kind===108?data.getUint8(at):kind===208?data.getInt8(at)
      :(()=>{throw new InspectionError('unsupported',`${name} stores ${layout.bits}-bit samples of a kind this release cannot read`);})();
  }
  return out;
}

export async function openGeoTiff(source:ByteSource):Promise<OpenRaster>{
  const facts=await inspectGeoTiff(source),layout=await tiffLayout(source);
  if(!facts.bounds)throw new InspectionError('invalid',`${source.name} does not say where it is on the ground`);
  if(layout.bits%8||layout.bits>64)throw new InspectionError('unsupported',`${source.name} stores ${layout.bits}-bit samples, which this release cannot read`);
  const {width,height,blockWidth,blockHeight,across}=layout;
  return {width,height,bounds:facts.bounds,noData:facts.noData,async read(x0,y0,x1,y1){
    const columns=x1-x0,rows=y1-y0,out=new Float32Array(columns*rows).fill(Number.NaN);
    if(columns*rows>MOST_PIXELS)throw new InspectionError('too_large','This window needs more of the raster than can be read at once');
    for(let blockY=Math.floor(y0/blockHeight);blockY*blockHeight<y1;blockY++)for(let blockX=Math.floor(x0/blockWidth);blockX*blockWidth<x1;blockX++){
      const index=blockY*across+blockX,offset=layout.offsets[index],count=layout.counts[index];
      if(offset===undefined||count===undefined)throw new InspectionError('truncated',`${source.name} is missing part of its image`);
      // A sparse file leaves out blocks that hold no data.
      if(!count)continue;
      if(count>256*1024*1024/4)throw new InspectionError('too_large',`${source.name} has a block too large to read`);
      // Strips end with the image; tiles are always whole.
      const tall=!layout.tiled?Math.min(blockHeight,height-blockY*blockHeight):blockHeight;
      const block=decodeBlock(layout,await readExactly(source,offset,count),blockWidth,tall,source.name);
      const left=Math.max(x0,blockX*blockWidth),right=Math.min(x1,(blockX+1)*blockWidth,width),top=Math.max(y0,blockY*blockHeight),bottom=Math.min(y1,blockY*blockHeight+tall,height);
      for(let y=top;y<bottom;y++)out.set(block.subarray((y-blockY*blockHeight)*blockWidth+left-blockX*blockWidth,(y-blockY*blockHeight)*blockWidth+right-blockX*blockWidth),(y-y0)*columns+left-x0);
    }
    return out;
  }};
}
export async function openAsciiGrid(source:ByteSource):Promise<OpenRaster>{
  const facts=await inspectAsciiGrid(source),text=await readText(source),{width,height}=facts;
  if(width*height>MOST_PIXELS)throw new InspectionError('too_large',`${source.name} is too large for a text grid; convert it to GeoTIFF`);
  // The header is the leading lines that start with a letter; everything after is numbers in row order from the north.
  let at=0;
  for(;;){const end=text.indexOf('\n',at);if(end<0||!/^\s*[A-Za-z_]/u.test(text.slice(at,end)))break;at=end+1;}
  const grid=new Float32Array(width*height).fill(Number.NaN);
  let index=0;
  for(const match of text.slice(at).matchAll(/[^\s]+/gu)){if(index>=grid.length)break;grid[index++]=Number(match[0]);}
  if(index<grid.length)throw new InspectionError('truncated',`${source.name} has fewer values than its header says`);
  return {width,height,bounds:facts.bounds!,noData:facts.noData,async read(x0,y0,x1,y1){
    const columns=x1-x0,out=new Float32Array(columns*(y1-y0)).fill(Number.NaN);
    for(let y=Math.max(0,y0);y<Math.min(height,y1);y++)for(let x=Math.max(0,x0);x<Math.min(width,x1);x++)out[(y-y0)*columns+x-x0]=grid[y*width+x]!;
    return out;
  }};
}

export interface ElevationWindowRequest{
  /** The source's coordinate system and the region's grid system. */
  source:CoordinateSystem;grid:CoordinateSystem;
  /** The window in grid metres and the size of one output pixel. */
  bounds:Box;resolutionMetres:number;
  /** How stored values become metres: value × scale + offset is in the vertical unit, and one unit is this many metres. */
  scale:number;offset:number;unitMetres:number;noData:number|null;
}
export interface ElevationWindow{width:number;height:number;/** Metres above the source's vertical datum, row 0 at the north edge; NaN where there is no data. */values:Float32Array;valid:number}

/** Resample the rasters that cover a window onto the region's grid. Where several cover a pixel, the first with data gives it. */
export async function elevationWindow(rasters:readonly OpenRaster[],request:ElevationWindowRequest):Promise<ElevationWindow>{
  const [minX,minY,maxX,maxY]=request.bounds,size=request.resolutionMetres,width=Math.round((maxX-minX)/size),height=Math.round((maxY-minY)/size);
  if(!(size>0)||width<1||height<1||width*height>1_200_000)throw new InspectionError('too_large','An elevation window holds at most 1.2 million pixels; ask for a coarser resolution');
  const toGrid=projector(request.grid),toSource=projector(request.source);
  // The projection is evaluated on a lattice and interpolated between its nodes; over a few pixels it is as good as linear.
  const step=16,nodesX=Math.ceil(width/step)+1,nodesY=Math.ceil(height/step)+1,lattice=new Float64Array(nodesX*nodesY*2);
  for(let j=0;j<nodesY;j++)for(let i=0;i<nodesX;i++){
    const native=toSource.toNative(toSource.forward(toGrid.inverse([minX+(i*step+0.5)*size,maxY-(j*step+0.5)*size])));
    lattice[(j*nodesX+i)*2]=native[0];lattice[(j*nodesX+i)*2+1]=native[1];
  }
  const values=new Float32Array(width*height).fill(Number.NaN);
  let valid=0;
  for(const raster of rasters){
    const [west,south,east,north]=raster.bounds,dx=(east-west)/raster.width,dy=(north-south)/raster.height;
    // The part of this raster the window touches, with a pixel to spare for interpolation.
    let lowX=Infinity,lowY=Infinity,highX=-Infinity,highY=-Infinity;
    for(let node=0;node<lattice.length;node+=2){
      const column=(lattice[node]!-west)/dx,row=(north-lattice[node+1]!)/dy;
      lowX=Math.min(lowX,column);highX=Math.max(highX,column);lowY=Math.min(lowY,row);highY=Math.max(highY,row);
    }
    const x0=Math.max(0,Math.floor(lowX)-2),y0=Math.max(0,Math.floor(lowY)-2),x1=Math.min(raster.width,Math.ceil(highX)+2),y1=Math.min(raster.height,Math.ceil(highY)+2);
    if(x1<=x0||y1<=y0)continue;
    const block=await raster.read(x0,y0,x1,y1),columns=x1-x0,rows=y1-y0,noData=request.noData??raster.noData;
    const sample=(column:number,row:number)=>{
      if(column<0||row<0||column>=columns||row>=rows)return Number.NaN;
      const value=block[row*columns+column]!;
      return noData!==null&&(value===noData||Math.abs(value-noData)<=Math.abs(noData)*1e-6)?Number.NaN:value;
    };
    for(let y=0;y<height;y++){
      const j=Math.min(nodesY-2,Math.floor(y/step)),v=(y-j*step)/step;
      for(let x=0;x<width;x++){
        const at=y*width+x;
        if(!Number.isNaN(values[at]!))continue;
        const i=Math.min(nodesX-2,Math.floor(x/step)),u=(x-i*step)/step,a=(j*nodesX+i)*2,b=a+2,c=a+nodesX*2,d=c+2;
        const nativeX=(lattice[a]!*(1-u)+lattice[b]!*u)*(1-v)+(lattice[c]!*(1-u)+lattice[d]!*u)*v;
        const nativeY=(lattice[a+1]!*(1-u)+lattice[b+1]!*u)*(1-v)+(lattice[c+1]!*(1-u)+lattice[d+1]!*u)*v;
        // Pixel centres are at half-integer positions.
        const column=(nativeX-west)/dx-0.5-x0,row=(north-nativeY)/dy-0.5-y0,left=Math.floor(column),top=Math.floor(row),fx=column-left,fy=row-top;
        const nw=sample(left,top),ne=sample(left+1,top),sw=sample(left,top+1),se=sample(left+1,top+1);
        let value:number;
        if(!Number.isNaN(nw)&&!Number.isNaN(ne)&&!Number.isNaN(sw)&&!Number.isNaN(se))value=(nw*(1-fx)+ne*fx)*(1-fy)+(sw*(1-fx)+se*fx)*fy;
        // At the edge of the data the nearest pixel stands in; nothing is extrapolated beyond half a pixel.
        else value=sample(Math.round(column),Math.round(row));
        if(Number.isNaN(value))continue;
        values[at]=(value*request.scale+request.offset)*request.unitMetres;valid++;
      }
    }
  }
  return {width,height,values,valid};
}
export const metresPer=(unit:string):number|undefined=>(LINEAR_UNITS as Record<string,number>)[unit];
