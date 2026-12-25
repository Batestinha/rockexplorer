// Turning a registered vector source into catalogue features: every feature is transformed to longitude and latitude
// through the declared coordinate system, classified by the dataset's mapping, given a stable key and bounded.
import {createHash} from 'node:crypto';
import {classifyFeature,matchingRule,projector,resolveCoordinateSystem,type CoordinateSystem,type DatasetDeclaration} from '@topomare/geography-contracts';
import {InspectionError} from './byte-source.js';
import {readFeatures,type ReadableFile,type SourceGeometry} from './read-features.js';

export interface CatalogueFeature{sourceKey:string;class:string;suitability:string|null;name:string|null;properties:Record<string,unknown>;geometry:SourceGeometry}
export interface IngestSummary{read:number;kept:number;unusable:number;outside:number;duplicates:number;classes:Record<string,number>;bounds:[number,number,number,number]|null;
  /** True when reading stopped early because only a sample was asked for. */sampled:boolean}
export interface IngestOptions{systems:readonly CoordinateSystem[];/** The region's bounds in longitude and latitude; features wholly outside are left out. */region:[number,number,number,number];
  limit:number;/** Stop after this many records: a preview, not an import. */sample?:number;sink:(feature:CatalogueFeature)=>Promise<void>|void}

type Position=[number,number];
function mapPositions(geometry:SourceGeometry,change:(position:Position)=>Position):SourceGeometry{
  const ring=(positions:Position[])=>positions.map(change);
  switch(geometry.type){
    case 'Point':return {type:'Point',coordinates:change(geometry.coordinates)};
    case 'MultiPoint':case 'LineString':return {type:geometry.type,coordinates:ring(geometry.coordinates)};
    case 'MultiLineString':case 'Polygon':return {type:geometry.type,coordinates:geometry.coordinates.map(ring)};
    case 'MultiPolygon':return {type:'MultiPolygon',coordinates:geometry.coordinates.map(polygon=>polygon.map(ring))};
  }
}
function boundsOf(geometry:SourceGeometry){
  let box:[number,number,number,number]=[Infinity,Infinity,-Infinity,-Infinity];
  mapPositions(geometry,position=>{box=[Math.min(box[0],position[0]),Math.min(box[1],position[1]),Math.max(box[2],position[0]),Math.max(box[3],position[1])];return position;});
  return box;
}
const round=(value:number)=>Math.round(value*1e7)/1e7;
/** Properties as stored: a bounded number of plain values, so one odd source cannot bloat the catalogue. */
function plain(properties:Record<string,unknown>){
  const out:Record<string,string|number|boolean>={};
  for(const [key,value] of Object.entries(properties).slice(0,80)){
    if(value===null||value===undefined||value==='')continue;
    out[key.slice(0,120)]=typeof value==='number'||typeof value==='boolean'?value:(typeof value==='string'?value:JSON.stringify(value)).slice(0,1000);
  }
  return out;
}

/**
 * Read, transform, classify and hand on every usable feature. A feature's key is the source's own identifier when the
 * mapping names one (or the format carries one), so a later edition of the same source recognises the same object;
 * otherwise it is a hash of the feature's content.
 */
export async function ingestFeatures(declaration:DatasetDeclaration,files:readonly ReadableFile[],options:IngestOptions):Promise<IngestSummary>{
  const system=declaration.crs?resolveCoordinateSystem(declaration.crs,options.systems):undefined;
  if(!system)throw new InspectionError('invalid','The coordinate system of this dataset is not resolved, so its features cannot be placed');
  const transform=projector(system),mapping=declaration.mapping,[west,south,east,north]=options.region;
  const toGeographic=(position:Position):Position=>{const [lon,lat]=transform.inverse(transform.fromNative(position));return [round(lon),round(lat)];};
  const summary:IngestSummary={read:0,kept:0,unusable:0,outside:0,duplicates:0,classes:{},bounds:null,sampled:false},seen=new Set<string>();
  const reader=readFeatures(declaration.format,files,{layer:mapping.layer,longitude:mapping.fields.longitude,latitude:mapping.fields.latitude,
    wanted:properties=>Boolean(matchingRule(mapping,properties))});
  for await(const feature of reader){
    if(options.sample!==undefined&&summary.read>=options.sample){summary.sampled=true;break;}
    summary.read++;
    if(!feature){summary.unusable++;continue;}
    const geometry=mapPositions(feature.geometry,toGeographic),box=boundsOf(geometry);
    if(!box.every(Number.isFinite)||Math.abs(box[1])>90||Math.abs(box[3])>90){summary.unusable++;continue;}
    if(box[2]<west||box[0]>east||box[3]<south||box[1]>north){summary.outside++;continue;}
    const own=mapping.fields.id?feature.properties[mapping.fields.id]:feature.id;
    const sourceKey=own!==undefined&&own!==null&&own!==''?String(own).slice(0,300)
      :'sha256:'+createHash('sha256').update(JSON.stringify([geometry,plain(feature.properties)])).digest('hex').slice(0,40);
    if(seen.has(sourceKey)){summary.duplicates++;continue;}
    if(summary.kept>=options.limit)throw new InspectionError('too_large',`This source has more than ${options.limit} usable features. Narrow its extent or mapping.`);
    seen.add(sourceKey);
    const {class:featureClass,suitability}=classifyFeature(mapping,feature.properties);
    const named=feature.properties[mapping.fields.name??'name'];
    await options.sink({sourceKey,class:featureClass,suitability:suitability??null,name:typeof named==='string'&&named.trim()?named.trim().slice(0,400):typeof named==='number'?String(named):null,
      properties:plain(feature.properties),geometry});
    summary.kept++;summary.classes[featureClass]=(summary.classes[featureClass]??0)+1;
    summary.bounds=summary.bounds?[Math.min(summary.bounds[0],box[0]),Math.min(summary.bounds[1],box[1]),Math.max(summary.bounds[2],box[2]),Math.max(summary.bounds[3],box[3])]:box;
  }
  return summary;
}
