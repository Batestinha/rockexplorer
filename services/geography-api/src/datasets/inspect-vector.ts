// Vector datasets: GeoJSON, KML, GPX, CSV, Shapefile, GeoPackage and OSM PBF. Each inspector reports layers, geometry
// kinds, fields with samples, the declared coordinate system and the extent in the source's own coordinates.
import {inflateSync} from 'node:zlib';
import {coordinateSystemIdentity} from '@topomare/geography-contracts';
import {ascii,InspectionError,readExactly,readText,view,type ByteSource} from './byte-source.js';

export type Shape='POINT'|'LINE'|'AREA'|'NONE';
export interface FieldFacts{name:string;type:'TEXT'|'INTEGER'|'REAL'|'BOOLEAN'|'DATE'|'GEOMETRY'|'OTHER';samples:string[];distinct:number|null}
export interface LayerFacts{name:string;geometry:Shape[];features:number|null;fields:FieldFacts[]}
export interface VectorFacts{
  format:'GEOJSON'|'KML'|'GPX'|'CSV'|'SHAPEFILE'|'GEOPACKAGE'|'OSM_PBF';layers:LayerFacts[];
  crs:string|null;crsOrigin:'FILE'|'SIDECAR'|'FORMAT_STANDARD'|'NONE';crsDescription:string|null;
  bounds:[number,number,number,number]|null;multipart:boolean;invalid:number;truncated:boolean;metadata:Record<string,string>;
}
type Position=readonly number[];
class Extent{
  box:[number,number,number,number]|null=null;
  add(x:number,y:number){
    if(!Number.isFinite(x)||!Number.isFinite(y))return false;
    this.box=this.box?[Math.min(this.box[0],x),Math.min(this.box[1],y),Math.max(this.box[2],x),Math.max(this.box[3],y)]:[x,y,x,y];
    return true;
  }
}
/** Collects field names, types and a few distinct sample values without keeping the data. */
class Fields{
  private readonly seen=new Map<string,{types:Set<string>;values:Set<string>;overflow:boolean}>();
  add(properties:Record<string,unknown>){
    for(const [name,value] of Object.entries(properties)){
      if(this.seen.size>=200&&!this.seen.has(name))continue;
      let entry=this.seen.get(name);
      if(!entry)this.seen.set(name,entry={types:new Set(),values:new Set(),overflow:false});
      if(value===null||value===undefined||value==='')continue;
      entry.types.add(typeof value==='number'?Number.isInteger(value)?'INTEGER':'REAL':typeof value==='boolean'?'BOOLEAN':typeof value==='string'?kindOfText(value):'OTHER');
      if(entry.values.size<500)entry.values.add((typeof value==='object'?JSON.stringify(value):String(value)).slice(0,200));else entry.overflow=true;
    }
  }
  list():FieldFacts[]{
    return [...this.seen].map(([name,entry])=>{
      const types=[...entry.types],type=types.length===1?types[0]!:types.every(kind=>kind==='INTEGER'||kind==='REAL')&&types.length?'REAL':types.length?'TEXT':'TEXT';
      return {name:name.slice(0,120),type:type as FieldFacts['type'],samples:[...entry.values].slice(0,8),distinct:entry.overflow?null:entry.values.size};
    });
  }
}
function kindOfText(value:string){
  if(/^-?[0-9]+$/u.test(value))return 'INTEGER';
  if(/^-?(?:[0-9]+\.[0-9]*|\.[0-9]+|[0-9]+)(?:[eE][+-]?[0-9]+)?$/u.test(value))return 'REAL';
  if(/^[0-9]{4}-[0-9]{2}-[0-9]{2}(?:[T ][0-9:.]+(?:Z|[+-][0-9:]+)?)?$/u.test(value))return 'DATE';
  return 'TEXT';
}
const shapes=(set:Set<Shape>)=>(['POINT','LINE','AREA','NONE'] as const).filter(shape=>set.has(shape));

// ── GeoJSON ────────────────────────────────────────────────────────────────────────────────────────────────────
const GEOJSON_SHAPE:Record<string,Shape>={Point:'POINT',MultiPoint:'POINT',LineString:'LINE',MultiLineString:'LINE',Polygon:'AREA',MultiPolygon:'AREA'};
export async function inspectGeoJson(source:ByteSource):Promise<VectorFacts>{
  let root:unknown;
  try{root=JSON.parse(await readText(source));}catch(error){
    if(error instanceof InspectionError)throw error;
    throw new InspectionError('not_this_format',`${source.name} is not valid JSON`);
  }
  const document=root as {type?:string;features?:unknown[];crs?:{properties?:{name?:string}};name?:string};
  const features=document.type==='FeatureCollection'&&Array.isArray(document.features)?document.features
    :document.type==='Feature'?[document]:document.type&&document.type in GEOJSON_SHAPE||document.type==='GeometryCollection'?[{type:'Feature',properties:{},geometry:document}]:null;
  if(!features)throw new InspectionError('not_this_format',`${source.name} is not GeoJSON`);
  const extent=new Extent(),fields=new Fields(),kinds=new Set<Shape>();
  let multipart=false,invalid=0;
  const walk=(geometry:unknown):boolean=>{
    const item=geometry as {type?:string;coordinates?:unknown;geometries?:unknown[]}|null;
    if(!item||typeof item!=='object'||!item.type)return false;
    if(item.type==='GeometryCollection'){multipart=true;return Array.isArray(item.geometries)&&item.geometries.length>0&&item.geometries.every(walk);}
    const shape=GEOJSON_SHAPE[item.type];
    if(!shape)return false;
    if(item.type.startsWith('Multi'))multipart=true;
    kinds.add(shape);
    let good=true,any=false;
    const visit=(value:unknown,depth:number)=>{
      if(!Array.isArray(value)||depth>5){good=false;return;}
      if(typeof value[0]==='number'){any=true;if(!extent.add(value[0],value[1] as number))good=false;}
      else for(const part of value)visit(part,depth+1);
    };
    visit(item.coordinates,0);
    if(shape==='AREA'&&good)for(const ring of (item.type==='Polygon'?[item.coordinates]:item.coordinates as unknown[]) as Position[][][])
      for(const line of ring)if(line.length<4||line[0]![0]!==line.at(-1)![0]||line[0]![1]!==line.at(-1)![1])good=false;
    return good&&any;
  };
  for(const entry of features){
    const feature=entry as {geometry?:unknown;properties?:Record<string,unknown>|null};
    if(feature.geometry===null||feature.geometry===undefined)kinds.add('NONE');else if(!walk(feature.geometry))invalid++;
    if(feature.properties&&typeof feature.properties==='object')fields.add(feature.properties);
  }
  // RFC 7946 fixes GeoJSON to WGS 84 longitude and latitude; the older named member is honoured where a file has one.
  const named=document.crs?.properties?.name,declared=named?coordinateSystemIdentity(named)??null:null;
  return {format:'GEOJSON',layers:[{name:(document.name??source.name).slice(0,240),geometry:shapes(kinds),features:features.length,fields:fields.list()}],
    crs:named?declared:'EPSG:4326',crsOrigin:named?'FILE':'FORMAT_STANDARD',crsDescription:named??null,bounds:extent.box,multipart,invalid,truncated:false,metadata:{}};
}

// ── XML helpers (KML and GPX are read without a general XML parser: both are flat enough) ──────────────────────
const decodeXml=(text:string)=>text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gu,'$1').replace(/&(lt|gt|amp|quot|apos|#[0-9]+|#x[0-9a-fA-F]+);/gu,(_,code:string)=>
  code==='lt'?'<':code==='gt'?'>':code==='amp'?'&':code==='quot'?'"':code==='apos'?"'":String.fromCodePoint(code[1]==='x'?parseInt(code.slice(2),16):Number(code.slice(1)))).trim();
const element=(xml:string,name:string)=>{const match=new RegExp(`<(?:[A-Za-z0-9]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[A-Za-z0-9]+:)?${name}>`,'u').exec(xml);return match?decodeXml(match[1]!):undefined;};
function refuseEntities(xml:string,name:string){
  // No dataset needs a document type; refusing it removes entity expansion and external references altogether.
  if(/<!DOCTYPE|<!ENTITY/iu.test(xml.slice(0,65536)))throw new InspectionError('unsupported',`${name} declares a document type, which is not accepted`);
}

export async function inspectKml(source:ByteSource):Promise<VectorFacts>{
  const head=await source.read(0,4);
  if(head[0]===0x50&&head[1]===0x4b)throw new InspectionError('unsupported',`${source.name} is a compressed KMZ; extract its KML first`);
  const xml=await readText(source);
  refuseEntities(xml,source.name);
  if(!/<kml[\s>]/u.test(xml.slice(0,65536))&&!/<Placemark[\s>]/u.test(xml))throw new InspectionError('not_this_format',`${source.name} is not KML`);
  const extent=new Extent(),fields=new Fields(),kinds=new Set<Shape>();
  let count=0,invalid=0,multipart=false;
  for(const match of xml.matchAll(/<Placemark(?:\s[^>]*)?>([\s\S]*?)<\/Placemark>/gu)){
    const body=match[1]!;count++;
    const properties:Record<string,unknown>={};
    const name=element(body,'name'),description=element(body,'description');
    if(name!==undefined)properties.name=name;
    if(description!==undefined)properties.description=description;
    for(const data of body.matchAll(/<(?:Data|SimpleData)\s+name="([^"]{1,120})"[^>]*>([\s\S]*?)<\/(?:Data|SimpleData)>/gu))
      properties[decodeXml(data[1]!)]=decodeXml((/<value>([\s\S]*?)<\/value>/u.exec(data[2]!)?.[1])??data[2]!);
    fields.add(properties);
    if(/<MultiGeometry[\s>]/u.test(body))multipart=true;
    let any=false,good=true;
    for(const [tag,shape] of [['Point','POINT'],['LineString','LINE'],['Polygon','AREA']] as const)
      for(const geometry of body.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`,'gu'))){
        kinds.add(shape);
        for(const list of geometry[1]!.matchAll(/<coordinates>([\s\S]*?)<\/coordinates>/gu))
          for(const tuple of list[1]!.trim().split(/\s+/u)){
            if(!tuple)continue;
            const [lon,lat]=tuple.split(',').map(Number);
            any=true;
            if(lon===undefined||lat===undefined||Math.abs(lon)>180||Math.abs(lat)>90||!extent.add(lon,lat))good=false;
          }
      }
    if(!any)kinds.add('NONE');else if(!good)invalid++;
  }
  return {format:'KML',layers:[{name:(element(xml.slice(0,65536).replace(/<Placemark[\s\S]*$/u,''),'name')??source.name).slice(0,240),geometry:shapes(kinds),features:count,fields:fields.list()}],
    crs:'EPSG:4326',crsOrigin:'FORMAT_STANDARD',crsDescription:'KML coordinates are WGS 84 longitude, latitude',bounds:extent.box,multipart,invalid,truncated:false,metadata:{}};
}

export async function inspectGpx(source:ByteSource):Promise<VectorFacts>{
  const xml=await readText(source);
  refuseEntities(xml,source.name);
  if(!/<gpx[\s>]/u.test(xml.slice(0,65536)))throw new InspectionError('not_this_format',`${source.name} is not GPX`);
  const extent=new Extent(),layers:LayerFacts[]=[];
  let invalid=0;
  const point=(attributes:string)=>{
    const lat=Number(/\blat="([^"]+)"/u.exec(attributes)?.[1]),lon=Number(/\blon="([^"]+)"/u.exec(attributes)?.[1]);
    if(Math.abs(lat)>90||Math.abs(lon)>180||!extent.add(lon,lat))invalid++;
  };
  const waypoints=new Fields();let waypointCount=0;
  for(const match of xml.matchAll(/<wpt\s([^>]*?)(?:\/>|>([\s\S]*?)<\/wpt>)/gu)){
    waypointCount++;point(match[1]!);
    const body=match[2]??'',properties:Record<string,unknown>={};
    for(const name of ['name','desc','cmt','sym','type','ele','time']){const value=element(body,name);if(value!==undefined)properties[name]=value;}
    waypoints.add(properties);
  }
  if(waypointCount)layers.push({name:'waypoints',geometry:['POINT'],features:waypointCount,fields:waypoints.list()});
  for(const [tag,pointTag,label] of [['trk','trkpt','tracks'],['rte','rtept','routes']] as const){
    const fields=new Fields();let count=0;
    for(const match of xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`,'gu'))){
      count++;
      const body=match[1]!,head=body.replace(new RegExp(`<(?:trkseg|${pointTag})[\\s\\S]*$`,'u'),''),properties:Record<string,unknown>={};
      for(const name of ['name','desc','type']){const value=element(head,name);if(value!==undefined)properties[name]=value;}
      fields.add(properties);
      for(const position of body.matchAll(new RegExp(`<${pointTag}\\s([^>]*?)/?>`,'gu')))point(position[1]!);
    }
    if(count)layers.push({name:label,geometry:['LINE'],features:count,fields:fields.list()});
  }
  const metadata:Record<string,string>={},creator=/<gpx[^>]*\bcreator="([^"]{0,200})"/u.exec(xml)?.[1];
  if(creator)metadata.creator=decodeXml(creator);
  return {format:'GPX',layers,crs:'EPSG:4326',crsOrigin:'FORMAT_STANDARD',crsDescription:'GPX positions are WGS 84 latitude and longitude',
    bounds:extent.box,multipart:false,invalid,truncated:false,metadata};
}

// ── CSV ────────────────────────────────────────────────────────────────────────────────────────────────────────
/** One CSV record at a time, honouring quotes, doubled quotes and line breaks inside quoted values. */
export function* csvRecords(text:string,delimiter:string):Generator<string[]>{
  let field='',record:string[]=[],quoted=false,at=0;
  const length=text.length;
  while(at<length){
    const char=text[at]!;
    if(quoted){
      if(char==='"'){if(text[at+1]==='"'){field+='"';at++;}else quoted=false;}else field+=char;
    }else if(char==='"'&&field==='')quoted=true;
    else if(char===delimiter){record.push(field);field='';}
    else if(char==='\n'||char==='\r'){
      if(char==='\r'&&text[at+1]==='\n')at++;
      record.push(field);field='';
      if(record.length>1||record[0]!=='')yield record;
      record=[];
    }else field+=char;
    at++;
  }
  if(field!==''||record.length){record.push(field);yield record;}
}
const LONGITUDE=/^(lon|long|longitude|lng|x|easting|este|coord_?x)$/iu,LATITUDE=/^(lat|latitude|y|northing|norte|coord_?y)$/iu;
export function csvDelimiter(firstLine:string){
  const counts=[',',';','\t','|'].map(delimiter=>[delimiter,firstLine.split(delimiter).length-1] as const).sort((a,b)=>b[1]-a[1]);
  return counts[0]![1]>0?counts[0]![0]:',';
}
export async function inspectCsv(source:ByteSource):Promise<VectorFacts>{
  const text=await readText(source),firstLine=text.slice(0,text.search(/\r?\n/u)<0?text.length:text.search(/\r?\n/u));
  const delimiter=csvDelimiter(firstLine),records=csvRecords(text,delimiter),header=records.next().value as string[]|undefined;
  if(!header||header.length<2||header.some(name=>/[\u0000-\u0008]/u.test(name)))throw new InspectionError('not_this_format',`${source.name} has no header row of column names`);
  const names=header.map(name=>name.trim()),fields=new Fields(),extent=new Extent();
  const lonAt=names.findIndex(name=>LONGITUDE.test(name)),latAt=names.findIndex(name=>LATITUDE.test(name));
  let count=0,invalid=0;
  for(const record of records){
    count++;
    const properties:Record<string,unknown>={};
    names.forEach((name,index)=>{if(name)properties[name]=record[index]??'';});
    fields.add(properties);
    if(lonAt>=0&&latAt>=0){
      const x=Number((record[lonAt]??'').replace(',','.')),y=Number((record[latAt]??'').replace(',','.'));
      if(record[lonAt]===''||record[latAt]===''||!extent.add(x,y))invalid++;
    }
  }
  const metadata:Record<string,string>={delimiter:delimiter==='\t'?'tab':delimiter};
  if(lonAt>=0&&latAt>=0){metadata.longitudeColumn=names[lonAt]!;metadata.latitudeColumn=names[latAt]!;}
  // A table of numbers does not say what its coordinates are measured in: the system is never assumed.
  return {format:'CSV',layers:[{name:source.name.slice(0,240),geometry:lonAt>=0&&latAt>=0?['POINT']:['NONE'],features:count,fields:fields.list()}],
    crs:null,crsOrigin:'NONE',crsDescription:null,bounds:extent.box,multipart:false,invalid,truncated:false,metadata};
}

// ── Shapefile ──────────────────────────────────────────────────────────────────────────────────────────────────
const SHAPE_TYPES:Record<number,Shape>={0:'NONE',1:'POINT',3:'LINE',5:'AREA',8:'POINT',11:'POINT',13:'LINE',15:'AREA',18:'POINT',21:'POINT',23:'LINE',25:'AREA',28:'POINT'};
export async function inspectShapefile(shp:ByteSource,parts:{dbf?:ByteSource;prj?:ByteSource;cpg?:ByteSource}):Promise<VectorFacts>{
  const head=await source100(shp),data=view(head);
  if(data.getInt32(0,false)!==9994)throw new InspectionError('not_this_format',`${shp.name} is not a shapefile`);
  const type=data.getInt32(32,true),shape=SHAPE_TYPES[type];
  if(shape===undefined)throw new InspectionError('unsupported',`Shape type ${type} is not supported`);
  const bounds:[number,number,number,number]=[data.getFloat64(36,true),data.getFloat64(44,true),data.getFloat64(52,true),data.getFloat64(60,true)];
  let features:number|null=null,fields:FieldFacts[]=[];
  if(parts.dbf){
    const dbfHead=await readExactly(parts.dbf,0,32),dbf=view(dbfHead);
    features=dbf.getUint32(4,true);
    const headerLength=dbf.getUint16(8,true),recordLength=dbf.getUint16(10,true);
    if(headerLength<33||headerLength>65535||recordLength<1)throw new InspectionError('invalid',`${parts.dbf.name} has an invalid header`);
    const descriptors=await readExactly(parts.dbf,32,headerLength-33),columns:{name:string;type:string;length:number;decimals:number;at:number}[]=[];
    let at=1;
    for(let offset=0;offset+32<=descriptors.byteLength&&descriptors[offset]!==0x0d;offset+=32){
      const length=descriptors[offset+16]!;
      columns.push({name:ascii(descriptors.subarray(offset,offset+11)),type:String.fromCharCode(descriptors[offset+11]!),length,decimals:descriptors[offset+17]!,at});
      at+=length;
    }
    const encoding=parts.cpg?(await readText(parts.cpg,64)).trim().toLowerCase():'';
    const decoder=new TextDecoder(/utf-?8/u.test(encoding)?'utf-8':'latin1'),sample=Math.min(features,200);
    const rows=sample?await parts.dbf.read(headerLength,sample*recordLength):new Uint8Array(),values=columns.map(()=>new Set<string>());
    for(let row=0;row+recordLength<=rows.byteLength;row+=recordLength){
      if(rows[row]===0x2a)continue;
      columns.forEach((column,index)=>{const value=decoder.decode(rows.subarray(row+column.at,row+column.at+column.length)).trim();if(value)values[index]!.add(value.slice(0,200));});
    }
    fields=columns.map((column,index)=>({name:column.name,type:column.type==='N'||column.type==='F'?column.decimals?'REAL':'INTEGER':column.type==='D'?'DATE':column.type==='L'?'BOOLEAN':'TEXT',
      samples:[...values[index]!].slice(0,8),distinct:features!<=200?values[index]!.size:null}));
  }
  const wkt=parts.prj?(await readText(parts.prj,65536)).trim():null,crs=wkt?coordinateSystemIdentity(wkt)??identityFromEsriName(wkt):null;
  return {format:'SHAPEFILE',layers:[{name:shp.name.replace(/\.shp$/iu,'').slice(0,240),geometry:[shape],features,fields}],
    crs:crs??null,crsOrigin:wkt?'SIDECAR':'NONE',crsDescription:wkt?wkt.slice(0,2000):null,bounds:shape==='NONE'||bounds[0]>bounds[2]?null:bounds,
    multipart:type===8||type===18||type===28,invalid:0,truncated:false,metadata:encoding(parts)};
}
const source100=(source:ByteSource)=>readExactly(source,0,100);
const encoding=(parts:{cpg?:ByteSource})=>parts.cpg?{codePage:'declared'}:{} as Record<string,string>;
/** Esri projection files name systems without an authority code; the names that occur for supported systems are recognised. */
function identityFromEsriName(wkt:string):string|undefined{
  const name=/^(?:PROJCS|GEOGCS)\["([^"]+)"/u.exec(wkt)?.[1]?.replace(/[\s_/-]+/gu,'').toUpperCase();
  if(!name)return undefined;
  const utm=/^(ETRS(?:19)?89|WGS(?:19)?84)UTMZONE([0-9]{1,2})([NS])$/u.exec(name);
  if(utm){const zone=Number(utm[2]);if(zone>=1&&zone<=60)return 'EPSG:'+(utm[1]!.startsWith('ETRS')?utm[3]==='N'&&zone>=28&&zone<=38?25800+zone:NaN:(utm[3]==='N'?32600:32700)+zone);}
  const known:Record<string,string>={GCSWGS1984:'EPSG:4326',GCSETRS1989:'EPSG:4258',ETRS1989PORTUGALTM06:'EPSG:3763',ETRS89PORTUGALTM06:'EPSG:3763',
    WGS1984WEBMERCATORAUXILIARYSPHERE:'EPSG:3857',NZGD2000NEWZEALANDTRANSVERSEMERCATOR:'EPSG:2193',GDA1994GEOSCIENCEAUSTRALIALAMBERT:'EPSG:3112',
    RGF1993LAMBERT93:'EPSG:2154',BRITISHNATIONALGRID:'EPSG:27700'};
  const found=known[name];
  return found&&!found.endsWith('NaN')?found:undefined;
}

// ── GeoPackage ─────────────────────────────────────────────────────────────────────────────────────────────────
/** A GeoPackage is an SQLite database; it is opened read-only from a path inside the service's own storage. */
export async function inspectGeoPackage(path:string,name:string):Promise<VectorFacts>{
  const {DatabaseSync}=await import('node:sqlite');
  let database:InstanceType<typeof DatabaseSync>;
  try{database=new DatabaseSync(path,{readOnly:true});}catch{throw new InspectionError('not_this_format',`${name} is not a GeoPackage`);}
  try{
    const quote=(identifier:string)=>'"'+identifier.replaceAll('"','""')+'"';
    let contents:{table_name:string;data_type:string;min_x:number|null;min_y:number|null;max_x:number|null;max_y:number|null;srs_id:number|null}[];
    try{contents=database.prepare("SELECT table_name,data_type,min_x,min_y,max_x,max_y,srs_id FROM gpkg_contents WHERE data_type IN ('features','attributes') ORDER BY table_name LIMIT 200").all() as never;}
    catch{throw new InspectionError('not_this_format',`${name} is not a GeoPackage`);}
    const systems=new Map<number,{organization:string;organization_coordsys_id:number;definition:string;srs_name:string}>();
    for(const row of database.prepare('SELECT srs_id,organization,organization_coordsys_id,definition,srs_name FROM gpkg_spatial_ref_sys').all() as never[]){
      const system=row as {srs_id:number;organization:string;organization_coordsys_id:number;definition:string;srs_name:string};systems.set(system.srs_id,system);
    }
    const geometryColumns=new Map<string,{column_name:string;geometry_type_name:string;srs_id:number}>();
    for(const row of database.prepare('SELECT table_name,column_name,geometry_type_name,srs_id FROM gpkg_geometry_columns').all() as never[]){
      const column=row as {table_name:string;column_name:string;geometry_type_name:string;srs_id:number};geometryColumns.set(column.table_name,column);
    }
    const extent=new Extent(),layers:LayerFacts[]=[],identities=new Set<string|null>();
    let multipart=false,description:string|null=null;
    for(const table of contents){
      const geometry=geometryColumns.get(table.table_name),kind=(geometry?.geometry_type_name??'').toUpperCase();
      if(kind.startsWith('MULTI')||kind==='GEOMETRYCOLLECTION')multipart=true;
      const shape:Shape[]=!geometry?['NONE']:kind.includes('POINT')?['POINT']:kind.includes('LINE')||kind.includes('CURVE')?['LINE']:kind.includes('POLYGON')||kind.includes('SURFACE')?['AREA']:['POINT','LINE','AREA'];
      const columns=database.prepare(`PRAGMA table_info(${quote(table.table_name)})`).all() as {name:string;type:string}[];
      const count=(database.prepare(`SELECT count(*) AS n FROM ${quote(table.table_name)}`).get() as {n:number}).n,fields=new Fields();
      const plain=columns.filter(column=>column.name!==geometry?.column_name&&!/BLOB/iu.test(column.type)).slice(0,200);
      if(plain.length)for(const row of database.prepare(`SELECT ${plain.map(column=>quote(column.name)).join(',')} FROM ${quote(table.table_name)} LIMIT 200`).all() as Record<string,unknown>[])
        fields.add(Object.fromEntries(Object.entries(row).map(([key,value])=>[key,typeof value==='bigint'?Number(value):value])));
      const listed=fields.list(),byName=new Map(listed.map(field=>[field.name,field]));
      layers.push({name:table.table_name.slice(0,240),geometry:shape,features:count,
        fields:plain.map(column=>byName.get(column.name)??{name:column.name.slice(0,120),type:/INT/iu.test(column.type)?'INTEGER':/REAL|DOUB|FLOA/iu.test(column.type)?'REAL':/DATE|TIME/iu.test(column.type)?'DATE':/BOOL/iu.test(column.type)?'BOOLEAN':'TEXT',samples:[],distinct:null})});
      if(geometry){
        const system=systems.get(geometry.srs_id);
        identities.add(system&&system.organization.toUpperCase()==='EPSG'?'EPSG:'+system.organization_coordsys_id:system?coordinateSystemIdentity(system.definition)??null:null);
        description??=system?.definition&&system.definition!=='undefined'?system.definition.slice(0,2000):system?.srs_name??null;
        if(table.min_x!==null&&table.min_y!==null&&table.max_x!==null&&table.max_y!==null){extent.add(table.min_x,table.min_y);extent.add(table.max_x,table.max_y);}
      }
    }
    if(!layers.length)throw new InspectionError('invalid',`${name} has no feature or attribute tables`);
    // Layers in different systems cannot share one declared system: the layer chosen at mapping decides.
    const single=identities.size===1?[...identities][0]!:null;
    return {format:'GEOPACKAGE',layers,crs:single,crsOrigin:identities.size?'FILE':'NONE',crsDescription:description,bounds:identities.size===1?extent.box:null,multipart,invalid:0,truncated:false,
      metadata:identities.size>1?{coordinateSystems:[...identities].map(identity=>identity??'unknown').join(', ')}:{}};
  }finally{database.close();}
}

// ── OSM PBF ────────────────────────────────────────────────────────────────────────────────────────────────────
function* protobuf(bytes:Uint8Array):Generator<{field:number;wire:number;value:number;bytes:Uint8Array}>{
  let at=0;
  const varint=()=>{let result=0,shift=0;for(;;){const byte=bytes[at++];if(byte===undefined)throw new InspectionError('truncated','The header ends unexpectedly');result+=(byte&0x7f)*2**shift;if(!(byte&0x80))return result;shift+=7;}};
  while(at<bytes.byteLength){
    const key=varint(),field=Math.floor(key/8),wire=key&7;
    if(wire===0)yield {field,wire,value:varint(),bytes:bytes.subarray(0,0)};
    else if(wire===2){const length=varint();yield {field,wire,value:length,bytes:bytes.subarray(at,at+length)};at+=length;}
    else if(wire===1)at+=8;else if(wire===5)at+=4;else throw new InspectionError('invalid','Unexpected data in the header');
  }
}
const zigzag=(value:number)=>value%2?-(value+1)/2:value/2;
export async function inspectOsmPbf(source:ByteSource):Promise<VectorFacts>{
  const lengthBytes=await source.read(0,4);
  const headerLength=lengthBytes.byteLength===4?view(lengthBytes).getUint32(0,false):0;
  if(!headerLength||headerLength>65536)throw new InspectionError('not_this_format',`${source.name} is not an OSM PBF file`);
  let type='',size=0;
  for(const item of protobuf(await readExactly(source,4,headerLength))){
    if(item.field===1)type=new TextDecoder().decode(item.bytes);else if(item.field===3)size=item.value;
  }
  if(type!=='OSMHeader'||!size||size>32*1024*1024)throw new InspectionError('not_this_format',`${source.name} is not an OSM PBF file`);
  let block:Uint8Array|null=null;
  for(const item of protobuf(await readExactly(source,4+headerLength,size))){
    if(item.field===1)block=item.bytes;else if(item.field===3)block=inflateSync(item.bytes,{maxOutputLength:64*1024*1024});
  }
  if(!block)throw new InspectionError('unsupported',`${source.name} uses a compression this service does not read`);
  let bounds:[number,number,number,number]|null=null;
  const metadata:Record<string,string>={},required:string[]=[];
  for(const item of protobuf(block)){
    if(item.field===1){
      const box:Record<number,number>={};
      for(const part of protobuf(item.bytes))box[part.field]=zigzag(part.value)/1e9;
      if([1,2,3,4].every(field=>Number.isFinite(box[field])))bounds=[box[1]!,box[4]!,box[2]!,box[3]!];
    }else if(item.field===4)required.push(new TextDecoder().decode(item.bytes));
    else if(item.field===16)metadata.writingProgram=new TextDecoder().decode(item.bytes).slice(0,200);
    else if(item.field===17)metadata.source=new TextDecoder().decode(item.bytes).slice(0,200);
    else if(item.field===32)metadata.replicationTimestamp=new Date(item.value*1000).toISOString();
  }
  const unknown=required.filter(feature=>!['OsmSchema-V0.6','DenseNodes','HistoricalInformation'].includes(feature));
  if(unknown.length)throw new InspectionError('unsupported',`${source.name} requires ${unknown.join(', ')}`);
  metadata.requiredFeatures=required.join(', ');
  const tags:FieldFacts[]=['natural','landuse','geological','sport','name'].map(name=>({name,type:'TEXT',samples:[],distinct:null}));
  return {format:'OSM_PBF',layers:[{name:'nodes',geometry:['POINT'],features:null,fields:tags},{name:'ways',geometry:['LINE','AREA'],features:null,fields:tags},
    {name:'relations',geometry:['AREA'],features:null,fields:tags}],crs:'EPSG:4326',crsOrigin:'FORMAT_STANDARD',crsDescription:'OpenStreetMap positions are WGS 84',
    bounds,multipart:true,invalid:0,truncated:false,metadata};
}
