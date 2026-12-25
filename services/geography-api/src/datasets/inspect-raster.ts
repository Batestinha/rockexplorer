// Rasters: GeoTIFF and Cloud Optimized GeoTIFF (classic and BigTIFF) and ESRI ASCII grids. Only the image directory
// and its georeferencing tags are read.
import {InspectionError,readExactly,view,type ByteSource} from './byte-source.js';
import {readGeoKeys,systemOf,unitOfMeasure} from './geokeys.js';

export interface RasterFacts{
  format:'GEOTIFF'|'COG'|'ASCII_GRID';width:number;height:number;bands:number;sampleType:string;tiled:boolean;overviews:number;
  noData:number|null;pixelSize:[number,number]|null;bounds:[number,number,number,number]|null;
  crs:string|null;crsDescription:string|null;verticalUnit:'metre'|'foot'|'us-survey-foot'|null;cloudOptimised:boolean;metadata:Record<string,string>;
}
const SIZES=[0,1,1,2,4,8,1,1,2,4,8,4,8,4,0,0,8,8,8];
interface Entry{tag:number;type:number;count:number;inline:Uint8Array;offset:number}

async function directory(source:ByteSource,at:number,little:boolean,big:boolean){
  const countBytes=await readExactly(source,at,big?8:2),count=big?Number(view(countBytes).getBigUint64(0,little)):view(countBytes).getUint16(0,little);
  if(count>4096)throw new InspectionError('invalid','The image directory is implausibly large');
  const width=big?20:12,bytes=await readExactly(source,at+(big?8:2),count*width+(big?8:4)),data=view(bytes),entries=new Map<number,Entry>();
  for(let index=0;index<count;index++){
    const start=index*width,tag=data.getUint16(start,little),type=data.getUint16(start+2,little);
    const items=big?Number(data.getBigUint64(start+4,little)):data.getUint32(start+4,little),valueAt=start+(big?12:8),room=big?8:4;
    entries.set(tag,{tag,type,count:items,inline:bytes.subarray(valueAt,valueAt+room),offset:big?Number(data.getBigUint64(valueAt,little)):data.getUint32(valueAt,little)});
  }
  const next=big?Number(data.getBigUint64(count*width,little)):data.getUint32(count*width,little);
  return {entries,next};
}
async function values(source:ByteSource,entry:Entry|undefined,little:boolean,limit=65536):Promise<number[]>{
  if(!entry)return [];
  const size=SIZES[entry.type]??0,total=size*entry.count;
  if(!size||total>limit*8)return [];
  const bytes=total<=entry.inline.byteLength?entry.inline:await readExactly(source,entry.offset,total),data=view(bytes),out:number[]=[];
  for(let index=0;index<entry.count;index++){
    const at=index*size;
    out.push(entry.type===3?data.getUint16(at,little):entry.type===4?data.getUint32(at,little):entry.type===12?data.getFloat64(at,little)
      :entry.type===11?data.getFloat32(at,little):entry.type===16?Number(data.getBigUint64(at,little)):entry.type===8?data.getInt16(at,little)
      :entry.type===9?data.getInt32(at,little):bytes[at]!);
  }
  return out;
}
async function text(source:ByteSource,entry:Entry|undefined,limit=65536){
  if(!entry||entry.type!==2||entry.count>limit)return '';
  const bytes=entry.count<=entry.inline.byteLength?entry.inline.subarray(0,entry.count):await readExactly(source,entry.offset,entry.count);
  return new TextDecoder('latin1').decode(bytes).replace(/\0+$/u,'');
}

export async function inspectGeoTiff(source:ByteSource):Promise<RasterFacts>{
  const head=await source.read(0,512);
  const order=head.byteLength>=8?String.fromCharCode(head[0]!,head[1]!):'';
  if(order!=='II'&&order!=='MM')throw new InspectionError('not_this_format',`${source.name} is not a TIFF file`);
  const little=order==='II',magic=view(head).getUint16(2,little);
  if(magic!==42&&magic!==43)throw new InspectionError('not_this_format',`${source.name} is not a TIFF file`);
  const big=magic===43,first=big?Number(view(head).getBigUint64(8,little)):view(head).getUint32(4,little);
  const main=await directory(source,first,little,big),tag=(id:number)=>main.entries.get(id);
  const one=async(id:number)=>(await values(source,tag(id),little))[0];
  const width=await one(256),height=await one(257);
  if(!width||!height)throw new InspectionError('invalid',`${source.name} has no image size`);
  const bits=await one(258)??1,sampleFormat=await one(339)??1,bands=await one(277)??1,tiled=tag(322)!==undefined;
  // Reduced-resolution directories that follow are overviews.
  let overviews=0,next=main.next;
  for(let guard=0;next&&guard<32;guard++){
    const sub=await directory(source,next,little,big),kind=(await values(source,sub.entries.get(254),little))[0]??0;
    if(kind&1)overviews++;
    next=sub.next;
  }
  const scale=await values(source,tag(33550),little),tie=await values(source,tag(33922),little),matrix=await values(source,tag(34264),little);
  let pixelSize:[number,number]|null=null,bounds:[number,number,number,number]|null=null;
  if(scale.length>=2&&tie.length>=6&&scale[0]!>0&&scale[1]!>0){
    pixelSize=[scale[0]!,scale[1]!];
    const west=tie[3]!-tie[0]!*scale[0]!,north=tie[4]!+tie[1]!*scale[1]!;
    bounds=[west,north-height*scale[1]!,west+width*scale[0]!,north];
  }else if(matrix.length===16&&matrix[1]===0&&matrix[4]===0&&matrix[0]!>0&&matrix[5]!<0){
    pixelSize=[matrix[0]!,-matrix[5]!];
    bounds=[matrix[3]!,matrix[7]!+height*matrix[5]!,matrix[3]!+width*matrix[0]!,matrix[7]!];
  }
  const keys=readGeoKeys(await values(source,tag(34735),little),await text(source,tag(34737)));
  const noDataText=(await text(source,tag(42113))).trim(),noData=noDataText&&Number.isFinite(Number(noDataText))?Number(noDataText):null;
  const gdal=await text(source,tag(42112),262144),metadata:Record<string,string>={};
  for(const item of gdal.matchAll(/<Item\s+name="([^"]{1,80})"[^>]*>([^<]{0,400})<\/Item>/gu))metadata[item[1]!]=item[2]!;
  const unitName=(metadata.UNITTYPE??'').toLowerCase();
  const verticalUnit=unitOfMeasure(keys.verticalUnit)??(unitName==='m'||unitName==='metre'||unitName==='meter'?'metre' as const:unitName==='ft'||unitName==='foot'?'foot' as const
    :unitName==='sft'||unitName==='us survey foot'?'us-survey-foot' as const:null);
  // GDAL marks a cloud-optimised layout right after the header; without the mark, internal tiling with overviews is the practical test.
  const cloudOptimised=tiled&&(new TextDecoder('latin1').decode(head).includes('LAYOUT=IFDS_BEFORE_DATA')||overviews>0||Math.max(width,height)<=1024);
  const sampleType=(sampleFormat===3?'float':sampleFormat===2?'int':'uint')+bits;
  return {format:cloudOptimised?'COG':'GEOTIFF',width,height,bands,sampleType,tiled,overviews,noData,pixelSize,bounds,crs:systemOf(keys),
    crsDescription:keys.citation,verticalUnit,cloudOptimised,metadata};
}

export async function inspectAsciiGrid(source:ByteSource):Promise<RasterFacts>{
  const head=new TextDecoder('latin1').decode(await source.read(0,2048)),fields=new Map<string,number>();
  for(const line of head.split(/\r?\n/u).slice(0,8)){
    const match=/^\s*([A-Za-z_]+)\s+(-?[0-9.]+(?:[eE][+-]?[0-9]+)?)\s*$/u.exec(line);
    if(!match)break;
    fields.set(match[1]!.toLowerCase(),Number(match[2]));
  }
  const columns=fields.get('ncols'),rows=fields.get('nrows'),dx=fields.get('cellsize')??fields.get('dx'),dy=fields.get('cellsize')??fields.get('dy');
  if(!columns||!rows||!dx||!dy||dx<=0||dy<=0||!Number.isInteger(columns)||!Number.isInteger(rows))
    throw new InspectionError('not_this_format',`${source.name} is not an ASCII grid`);
  const centreX=fields.get('xllcenter'),centreY=fields.get('yllcenter');
  const west=fields.get('xllcorner')??(centreX===undefined?undefined:centreX-dx/2),south=fields.get('yllcorner')??(centreY===undefined?undefined:centreY-dy/2);
  if(west===undefined||south===undefined)throw new InspectionError('invalid',`${source.name} does not say where its grid is`);
  return {format:'ASCII_GRID',width:columns,height:rows,bands:1,sampleType:'text',tiled:false,overviews:0,noData:fields.get('nodata_value')??null,
    pixelSize:[dx,dy],bounds:[west,south,west+columns*dx,south+rows*dy],crs:null,crsDescription:null,verticalUnit:null,cloudOptimised:false,metadata:{}};
}

/** Where a TIFF keeps the samples of its full-resolution image, for reading part of it. */
export interface TiffLayout{little:boolean;width:number;height:number;bits:number;sampleFormat:number;samples:number;planar:number;compression:number;predictor:number;tiled:boolean;
  blockWidth:number;blockHeight:number;across:number;offsets:number[];counts:number[]}
export async function tiffLayout(source:ByteSource):Promise<TiffLayout>{
  const head=await source.read(0,16),order=head.byteLength>=8?String.fromCharCode(head[0]!,head[1]!):'';
  if(order!=='II'&&order!=='MM')throw new InspectionError('not_this_format',`${source.name} is not a TIFF file`);
  const little=order==='II',big=view(head).getUint16(2,little)===43,first=big?Number(view(head).getBigUint64(8,little)):view(head).getUint32(4,little);
  const main=await directory(source,first,little,big),tag=(id:number)=>main.entries.get(id);
  const one=async(id:number,otherwise:number)=>(await values(source,tag(id),little))[0]??otherwise,many=(id:number)=>values(source,tag(id),little,4_000_000);
  const width=await one(256,0),height=await one(257,0),tiled=tag(322)!==undefined;
  const blockWidth=tiled?await one(322,0):width,blockHeight=tiled?await one(323,0):Math.min(height,await one(278,height));
  const offsets=await many(tiled?324:273),counts=await many(tiled?325:279);
  if(!width||!height||!blockWidth||!blockHeight||!offsets.length||offsets.length!==counts.length)throw new InspectionError('invalid',`${source.name} does not say where its samples are`);
  return {little,width,height,bits:await one(258,1),sampleFormat:await one(339,1),samples:await one(277,1),planar:await one(284,1),compression:await one(259,1),predictor:await one(317,1),tiled,
    blockWidth,blockHeight,across:Math.ceil(width/blockWidth),offsets,counts};
}
