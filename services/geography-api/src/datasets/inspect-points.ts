// LAS, LAZ and COPC point clouds: the public header, the projection records and — where the points are not
// compressed — a spread sample of classifications. Compressed points are described from their header alone.
import {coordinateSystemIdentity} from '@topomare/geography-contracts';
import {ascii,InspectionError,readExactly,view,type ByteSource} from './byte-source.js';
import {readGeoKeys,systemOf,unitOfMeasure,wktVerticalUnit} from './geokeys.js';

export interface PointCloudFacts{
  format:'LAS'|'LAZ'|'COPC';version:string;pointFormat:number;count:number;compressed:boolean;copc:boolean;
  bounds:[number,number,number,number];heights:[number,number];scale:[number,number,number];
  crs:string|null;crsDescription:string|null;verticalUnit:'metre'|'foot'|'us-survey-foot'|null;
  classes:{code:number;count:number}[];classesSampled:boolean;
  software:string;created:string|null;spacing:number|null;
}
const SAMPLE_BLOCKS=64,BLOCK_POINTS=256;

export async function inspectPointCloud(source:ByteSource,sample=true):Promise<PointCloudFacts>{
  const head=await source.read(0,375);
  if(head.byteLength<227||ascii(head.subarray(0,4))!=='LASF')throw new InspectionError('not_this_format',`${source.name} is not a LAS file`);
  const header=view(head),major=head[24]!,minor=head[25]!;
  if(major!==1||minor>4)throw new InspectionError('unsupported',`LAS ${major}.${minor} is not supported`);
  const headerSize=header.getUint16(94,true),pointsAt=header.getUint32(96,true),records=header.getUint32(100,true);
  const rawFormat=head[104]!,pointFormat=rawFormat&0x3f,recordLength=header.getUint16(105,true);
  if(pointFormat>10)throw new InspectionError('unsupported',`Point format ${pointFormat} is not supported`);
  const legacy=header.getUint32(107,true);
  const count=minor>=4&&head.byteLength>=255?Number(header.getBigUint64(247,true)):legacy;
  const scale:[number,number,number]=[header.getFloat64(131,true),header.getFloat64(139,true),header.getFloat64(147,true)];
  const bounds:[number,number,number,number]=[header.getFloat64(187,true),header.getFloat64(203,true),header.getFloat64(179,true),header.getFloat64(195,true)];
  const heights:[number,number]=[header.getFloat64(219,true),header.getFloat64(211,true)];
  if(![...bounds,...heights,...scale].every(Number.isFinite)||bounds[0]>bounds[2]||bounds[1]>bounds[3]||scale.some(value=>value<=0))
    throw new InspectionError('invalid',`${source.name} has an invalid extent or scale`);
  const day=header.getUint16(90,true),year=header.getUint16(92,true);
  const created=year>=1990&&day>=1&&day<=366?new Date(Date.UTC(year,0,day)).toISOString().slice(0,10):null;

  // Variable-length records: projection, compression and the COPC layout.
  let at=headerSize,compressed=(rawFormat&0x80)!==0,copc=false,spacing:number|null=null,wkt:string|null=null,asciiParameters='';
  let directory:Uint16Array|null=null;
  for(let index=0;index<Math.min(records,64)&&at+54<=pointsAt;index++){
    const record=await readExactly(source,at,54),user=ascii(record.subarray(2,18)),id=view(record).getUint16(18,true),length=view(record).getUint16(20,true);
    const body=at+54;
    if(user==='laszip encoded'&&id===22204)compressed=true;
    else if(user==='copc'&&id===1&&length>=160){copc=true;spacing=view(await readExactly(source,body,160)).getFloat64(32,true);}
    else if(user==='LASF_Projection'&&length<=1024*1024){
      const bytes=await readExactly(source,body,length);
      if(id===34735&&length>=8)directory=new Uint16Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+(length&~1)));
      else if(id===34737)asciiParameters=new TextDecoder('latin1').decode(bytes);
      else if(id===2112)wkt=ascii(bytes);
    }
    at=body+length;
  }
  const keys=directory?readGeoKeys(directory,asciiParameters):null;
  const crs=(wkt?coordinateSystemIdentity(wkt):undefined)??(keys?systemOf(keys):null)??null;
  const verticalUnit=(wkt?wktVerticalUnit(wkt):null)??unitOfMeasure(keys?.verticalUnit??null);

  // Classifications: only uncompressed points can be read here. Blocks are spread evenly through the file.
  const tally=new Map<number,number>();
  let sampled=false;
  if(sample&&!compressed&&count>0&&recordLength>=20){
    const classAt=pointFormat>=6?16:15,mask=pointFormat>=6?0xff:0x1f;
    // A small file is read whole; a large one in blocks spread evenly from its first point to its last.
    const everything=count<=SAMPLE_BLOCKS*BLOCK_POINTS,blocks=everything?Math.ceil(count/BLOCK_POINTS):SAMPLE_BLOCKS;
    for(let block=0;block<blocks;block++){
      const first=everything?block*BLOCK_POINTS:Math.floor(block*(count-BLOCK_POINTS)/(blocks-1)),points=Math.min(BLOCK_POINTS,count-first);
      const bytes=await source.read(pointsAt+first*recordLength,points*recordLength);
      for(let point=0;point+recordLength<=bytes.byteLength;point+=recordLength){
        const code=bytes[point+classAt]!&mask;tally.set(code,(tally.get(code)??0)+1);
      }
    }
    sampled=!everything;
  }
  return {format:copc?'COPC':compressed?'LAZ':'LAS',version:`${major}.${minor}`,pointFormat,count,compressed,copc,bounds,heights,scale,crs,
    crsDescription:wkt?wkt.slice(0,2000):keys?.citation??null,verticalUnit,
    classes:[...tally].map(([code,count])=>({code,count})).sort((a,b)=>a.code-b.code),classesSampled:sampled,
    software:ascii(head.subarray(58,90)),created,spacing};
}
