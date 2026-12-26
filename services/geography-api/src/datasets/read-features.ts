// Feature readers for every vector format: each yields features one at a time, in the source's own coordinates, so a
// large file is never held as a whole. Geometry is GeoJSON; properties are the source's own fields.
import {inflateSync} from 'node:zlib';
import {InspectionError,readExactly,readText,view,type ByteSource} from './byte-source.js';
import {csvDelimiter,csvRecords} from './inspect-vector.js';

type Position=[number,number];
export type SourceGeometry={type:'Point';coordinates:Position}|{type:'MultiPoint';coordinates:Position[]}|{type:'LineString';coordinates:Position[]}
  |{type:'MultiLineString';coordinates:Position[][]}|{type:'Polygon';coordinates:Position[][]}|{type:'MultiPolygon';coordinates:Position[][][]};
export interface SourceFeature{id?:string;layer?:string;properties:Record<string,unknown>;geometry:SourceGeometry}
export interface ReadOptions{layer?:string|null;longitude?:string|null;latitude?:string|null;
  /** For sources too large to import whole (OSM): which tagged objects to keep. */
  wanted?:(properties:Record<string,unknown>)=>boolean}
const MOST_VERTICES=200_000;

const pair=(value:unknown):Position|null=>Array.isArray(value)&&typeof value[0]==='number'&&typeof value[1]==='number'&&Number.isFinite(value[0])&&Number.isFinite(value[1])?[value[0],value[1]]:null;
function line(value:unknown,closed:boolean):Position[]|null{
  if(!Array.isArray(value)||value.length>MOST_VERTICES)return null;
  const out:Position[]=[];
  for(const item of value){const position=pair(item);if(!position)return null;out.push(position);}
  if(closed)return out.length>=4&&out[0]![0]===out.at(-1)![0]&&out[0]![1]===out.at(-1)![1]?out:null;
  return out.length>=2?out:null;
}
/** A GeoJSON geometry reduced to the kinds the catalogue stores, or null when it is not usable. Collections are flattened by kind. */
export function cleanGeometry(geometry:unknown):SourceGeometry|null{
  const item=geometry as {type?:string;coordinates?:unknown;geometries?:unknown[]}|null;
  if(!item||typeof item!=='object')return null;
  const many=<T>(value:unknown,each:(part:unknown)=>T|null):T[]|null=>{
    if(!Array.isArray(value)||!value.length)return null;
    const out:T[]=[];for(const part of value){const read=each(part);if(read===null)return null;out.push(read);}return out;
  };
  const polygon=(value:unknown)=>many(value,ring=>line(ring,true));
  switch(item.type){
    case 'Point':{const position=pair(item.coordinates);return position&&{type:'Point',coordinates:position};}
    case 'MultiPoint':{const points=many(item.coordinates,pair);return points&&(points.length===1?{type:'Point',coordinates:points[0]!}:{type:'MultiPoint',coordinates:points});}
    case 'LineString':{const points=line(item.coordinates,false);return points&&{type:'LineString',coordinates:points};}
    case 'MultiLineString':{const lines=many(item.coordinates,part=>line(part,false));return lines&&(lines.length===1?{type:'LineString',coordinates:lines[0]!}:{type:'MultiLineString',coordinates:lines});}
    case 'Polygon':{const rings=polygon(item.coordinates);return rings&&{type:'Polygon',coordinates:rings};}
    case 'MultiPolygon':{const polygons=many(item.coordinates,polygon);return polygons&&(polygons.length===1?{type:'Polygon',coordinates:polygons[0]!}:{type:'MultiPolygon',coordinates:polygons});}
    case 'GeometryCollection':{
      const parts=(item.geometries??[]).map(cleanGeometry);
      if(!parts.length||parts.some(part=>!part))return null;
      // A collection of one kind becomes that kind's multi-geometry; mixed collections keep their largest-dimension parts.
      const areas=parts.flatMap(part=>part!.type==='Polygon'?[part!.coordinates]:part!.type==='MultiPolygon'?part!.coordinates:[]);
      if(areas.length)return areas.length===1?{type:'Polygon',coordinates:areas[0]!}:{type:'MultiPolygon',coordinates:areas};
      const lines=parts.flatMap(part=>part!.type==='LineString'?[part!.coordinates]:part!.type==='MultiLineString'?part!.coordinates:[]);
      if(lines.length)return lines.length===1?{type:'LineString',coordinates:lines[0]!}:{type:'MultiLineString',coordinates:lines};
      const points=parts.flatMap(part=>part!.type==='Point'?[part!.coordinates]:part!.type==='MultiPoint'?part!.coordinates:[]);
      return points.length===1?{type:'Point',coordinates:points[0]!}:{type:'MultiPoint',coordinates:points};
    }
    default:return null;
  }
}
const identifier=(value:unknown)=>typeof value==='string'&&value?value.slice(0,200):typeof value==='number'&&Number.isFinite(value)?String(value):undefined;

async function* geoJson(source:ByteSource):AsyncGenerator<SourceFeature|null>{
  const document=JSON.parse(await readText(source)) as {type?:string;features?:unknown[]};
  const features=document.type==='FeatureCollection'&&Array.isArray(document.features)?document.features:document.type==='Feature'?[document]:[{type:'Feature',properties:{},geometry:document}];
  for(const entry of features){
    const feature=entry as {id?:unknown;geometry?:unknown;properties?:Record<string,unknown>|null};
    const geometry=cleanGeometry(feature.geometry),id=identifier(feature.id);
    yield geometry?{...(id?{id}:{}),properties:feature.properties&&typeof feature.properties==='object'?feature.properties:{},geometry}:null;
  }
}

const decodeXml=(text:string)=>text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gu,'$1').replace(/&(lt|gt|amp|quot|apos|#[0-9]+|#x[0-9a-fA-F]+);/gu,(_,code:string)=>
  code==='lt'?'<':code==='gt'?'>':code==='amp'?'&':code==='quot'?'"':code==='apos'?"'":String.fromCodePoint(code[1]==='x'?parseInt(code.slice(2),16):Number(code.slice(1)))).trim();
const element=(xml:string,name:string)=>{const match=new RegExp(`<(?:[A-Za-z0-9]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[A-Za-z0-9]+:)?${name}>`,'u').exec(xml);return match?decodeXml(match[1]!):undefined;};
const noDocumentType=(xml:string,name:string)=>{if(/<!DOCTYPE|<!ENTITY/iu.test(xml.slice(0,65536)))throw new InspectionError('unsupported',`${name} declares a document type, which is not accepted`);};
const kmlPositions=(text:string):Position[]=>text.trim().split(/\s+/u).filter(Boolean).map(tuple=>{const [lon,lat]=tuple.split(',').map(Number);return [lon!,lat!] as Position;});

async function* kml(source:ByteSource):AsyncGenerator<SourceFeature|null>{
  const xml=await readText(source);
  noDocumentType(xml,source.name);
  for(const match of xml.matchAll(/<Placemark(?:\s[^>]*)?>([\s\S]*?)<\/Placemark>/gu)){
    const body=match[1]!,properties:Record<string,unknown>={},id=/^<Placemark[^>]*\bid="([^"]{1,200})"/u.exec(match[0])?.[1];
    const name=element(body,'name'),description=element(body,'description');
    if(name!==undefined)properties.name=name;
    if(description!==undefined)properties.description=description;
    for(const data of body.matchAll(/<(?:Data|SimpleData)\s+name="([^"]{1,120})"[^>]*>([\s\S]*?)<\/(?:Data|SimpleData)>/gu))
      properties[decodeXml(data[1]!)]=decodeXml((/<value>([\s\S]*?)<\/value>/u.exec(data[2]!)?.[1])??data[2]!);
    const parts:unknown[]=[];
    for(const point of body.matchAll(/<Point(?:\s[^>]*)?>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>[\s\S]*?<\/Point>/gu))parts.push({type:'Point',coordinates:kmlPositions(point[1]!)[0]});
    for(const path of body.matchAll(/<LineString(?:\s[^>]*)?>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>[\s\S]*?<\/LineString>/gu))parts.push({type:'LineString',coordinates:kmlPositions(path[1]!)});
    for(const area of body.matchAll(/<Polygon(?:\s[^>]*)?>([\s\S]*?)<\/Polygon>/gu)){
      const rings:Position[][]=[];
      const outer=/<outerBoundaryIs>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/u.exec(area[1]!);
      if(outer)rings.push(kmlPositions(outer[1]!));
      for(const inner of area[1]!.matchAll(/<innerBoundaryIs>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/gu))rings.push(kmlPositions(inner[1]!));
      parts.push({type:'Polygon',coordinates:rings});
    }
    const geometry=parts.length===1?cleanGeometry(parts[0]):parts.length?cleanGeometry({type:'GeometryCollection',geometries:parts}):null;
    yield geometry?{...(id?{id}:{}),properties,geometry}:null;
  }
}

/** Waypoints only. A recorded track is a path someone walked, not a claim about rock: it is never imported as features or leads. */
async function* gpx(source:ByteSource):AsyncGenerator<SourceFeature|null>{
  const xml=await readText(source);
  noDocumentType(xml,source.name);
  for(const match of xml.matchAll(/<wpt\s([^>]*?)(?:\/>|>([\s\S]*?)<\/wpt>)/gu)){
    const lat=Number(/\blat="([^"]+)"/u.exec(match[1]!)?.[1]),lon=Number(/\blon="([^"]+)"/u.exec(match[1]!)?.[1]),properties:Record<string,unknown>={};
    for(const name of ['name','desc','cmt','sym','type','ele','time']){const value=element(match[2]??'',name);if(value!==undefined)properties[name]=value;}
    yield Number.isFinite(lat)&&Number.isFinite(lon)?{layer:'waypoints',properties,geometry:{type:'Point',coordinates:[lon,lat]}}:null;
  }
}

async function* csv(source:ByteSource,options:ReadOptions):AsyncGenerator<SourceFeature|null>{
  const text=await readText(source),end=text.search(/\r?\n/u),delimiter=csvDelimiter(text.slice(0,end<0?text.length:end));
  const records=csvRecords(text,delimiter),header=(records.next().value as string[]|undefined)?.map(name=>name.trim());
  if(!header)return;
  const lonAt=header.indexOf(options.longitude??''),latAt=header.indexOf(options.latitude??'');
  if(lonAt<0||latAt<0)throw new InspectionError('invalid','Choose the longitude and latitude columns before importing this table');
  for(const record of records){
    const properties:Record<string,unknown>={};
    header.forEach((name,index)=>{if(name&&record[index]!==undefined&&record[index]!=='')properties[name]=record[index];});
    const x=Number((record[lonAt]??'').replace(',','.')),y=Number((record[latAt]??'').replace(',','.'));
    yield record[lonAt]&&record[latAt]&&Number.isFinite(x)&&Number.isFinite(y)?{properties,geometry:{type:'Point',coordinates:[x,y]}}:null;
  }
}

const signedArea=(ring:Position[])=>{let sum=0;for(let i=1;i<ring.length;i++)sum+=ring[i-1]![0]*ring[i]![1]-ring[i]![0]*ring[i-1]![1];return sum/2;};
const inside=(ring:Position[],[x,y]:Position)=>{let hit=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const [ax,ay]=ring[i]!,[bx,by]=ring[j]!;if((ay>y)!==(by>y)&&x<(bx-ax)*(y-ay)/(by-ay)+ax)hit=!hit;}return hit;};
/** Shapefile rings to polygons: clockwise rings are outlines, the others are holes of the outline that contains them. */
function polygonsFromRings(rings:Position[][]):Position[][][]{
  const outlines=rings.filter(ring=>signedArea(ring)<=0).map(ring=>[ring]),holes=rings.filter(ring=>signedArea(ring)>0);
  if(!outlines.length)return holes.map(ring=>[ring]);
  for(const hole of holes)(outlines.find(polygon=>inside(polygon[0]!,hole[0]!))??outlines[0]!).push(hole);
  return outlines;
}
async function* shapefile(shp:ByteSource,dbf:ByteSource|undefined,encoding:string):AsyncGenerator<SourceFeature|null>{
  let columns:{name:string;type:string;length:number;at:number}[]=[],headerLength=0,recordLength=0,rows=0;
  const decoder=new TextDecoder(/utf-?8/iu.test(encoding)?'utf-8':'latin1');
  if(dbf){
    const head=view(await readExactly(dbf,0,32));rows=head.getUint32(4,true);headerLength=head.getUint16(8,true);recordLength=head.getUint16(10,true);
    const descriptors=await readExactly(dbf,32,headerLength-33);let at=1;
    for(let offset=0;offset+32<=descriptors.byteLength&&descriptors[offset]!==0x0d;offset+=32){
      const length=descriptors[offset+16]!,raw=descriptors.subarray(offset,offset+11),end=raw.indexOf(0);
      columns.push({name:new TextDecoder('latin1').decode(raw.subarray(0,end<0?11:end)).trim(),type:String.fromCharCode(descriptors[offset+11]!),length,at});at+=length;
    }
  }
  let offset=100,index=0;
  while(offset+8<=shp.size){
    const head=view(await readExactly(shp,offset,8)),length=head.getInt32(4,false)*2;
    if(length<4||length>256*1024*1024)throw new InspectionError('invalid',`${shp.name} has a record of impossible length`);
    const bytes=await readExactly(shp,offset+8,length),data=view(bytes),type=data.getInt32(0,true)%10;
    offset+=8+length;
    const properties:Record<string,unknown>={};
    if(dbf&&index<rows){
      const row=await readExactly(dbf,headerLength+index*recordLength,recordLength);
      for(const column of columns){
        const value=decoder.decode(row.subarray(column.at,column.at+column.length)).trim();
        if(value)properties[column.name]=column.type==='N'||column.type==='F'?(Number.isFinite(Number(value))?Number(value):value):value;
      }
    }
    index++;
    let geometry:unknown=null;
    if(type===1)geometry={type:'Point',coordinates:[data.getFloat64(4,true),data.getFloat64(12,true)]};
    else if(type===8){const count=data.getInt32(36,true);geometry={type:'MultiPoint',coordinates:Array.from({length:count},(_,at)=>[data.getFloat64(40+at*16,true),data.getFloat64(48+at*16,true)])};}
    else if(type===3||type===5){
      const parts=data.getInt32(36,true),points=data.getInt32(40,true);
      if(parts<1||points<1||44+parts*4+points*16>bytes.byteLength)throw new InspectionError('invalid',`${shp.name} has a damaged record`);
      const starts=Array.from({length:parts},(_,at)=>data.getInt32(44+at*4,true)),base=44+parts*4;
      const rings=starts.map((start,at)=>Array.from({length:(starts[at+1]??points)-start},(_,point)=>[data.getFloat64(base+(start+point)*16,true),data.getFloat64(base+(start+point)*16+8,true)] as Position));
      geometry=type===3?{type:'MultiLineString',coordinates:rings}:{type:'MultiPolygon',coordinates:polygonsFromRings(rings)};
    }
    const clean=cleanGeometry(geometry);
    yield clean?{properties,geometry:clean}:null;
  }
}

/** Well-known binary, as GeoPackage stores it after its own header. Heights and measures are skipped. */
function wkb(bytes:Uint8Array,start:number):{geometry:unknown;next:number}{
  const data=view(bytes);let at=start;
  const read=():unknown=>{
    const little=bytes[at]===1;at++;
    let code=data.getUint32(at,little);at+=4;
    let dimensions=2;
    if(code&0x80000000){dimensions++;code&=~0x80000000;}
    if(code&0x40000000){dimensions++;code&=~0x40000000;}
    if(code&0x20000000){at+=4;code&=~0x20000000;}
    if(code>=3000){dimensions=4;code-=3000;}else if(code>=2000){dimensions=3;code-=2000;}else if(code>=1000){dimensions=3;code-=1000;}
    const position=():Position=>{const x=data.getFloat64(at,little),y=data.getFloat64(at+8,little);at+=dimensions*8;return [x,y];};
    const count=()=>{const value=data.getUint32(at,little);at+=4;if(value>MOST_VERTICES)throw new InspectionError('too_large','A geometry has more vertices than accepted');return value;};
    const positions=()=>Array.from({length:count()},position);
    switch(code>>>0){
      case 1:return {type:'Point',coordinates:position()};
      case 2:return {type:'LineString',coordinates:positions()};
      case 3:return {type:'Polygon',coordinates:Array.from({length:count()},positions)};
      case 4:case 5:case 6:case 7:{
        const parts=Array.from({length:count()},read) as {coordinates:unknown}[];
        return code===7?{type:'GeometryCollection',geometries:parts}:{type:['MultiPoint','MultiLineString','MultiPolygon'][code-4],coordinates:parts.map(part=>part.coordinates)};
      }
      default:throw new InspectionError('unsupported',`Geometry type ${code} is not supported`);
    }
  };
  return {geometry:read(),next:at};
}
async function* geoPackage(path:string,name:string,options:ReadOptions):AsyncGenerator<SourceFeature|null>{
  const {DatabaseSync}=await import('node:sqlite');
  const database=new DatabaseSync(path,{readOnly:true});
  try{
    const quote=(identifier:string)=>'"'+identifier.replaceAll('"','""')+'"';
    const tables=database.prepare('SELECT table_name,column_name FROM gpkg_geometry_columns ORDER BY table_name').all() as {table_name:string;column_name:string}[];
    const chosen=options.layer?tables.filter(table=>table.table_name===options.layer):tables.slice(0,1);
    if(!chosen.length)throw new InspectionError('invalid',options.layer?`${name} has no layer named ${options.layer}`:`${name} has no feature layers`);
    for(const table of chosen){
      const key=(database.prepare(`PRAGMA table_info(${quote(table.table_name)})`).all() as {name:string;pk:number}[]).find(column=>column.pk===1)?.name;
      for(const row of database.prepare(`SELECT * FROM ${quote(table.table_name)}`).iterate() as Iterable<Record<string,unknown>>){
        const blob=row[table.column_name],properties:Record<string,unknown>={};
        for(const [column,value] of Object.entries(row))if(column!==table.column_name&&!(value instanceof Uint8Array)&&value!==null)properties[column]=typeof value==='bigint'?Number(value):value;
        if(!(blob instanceof Uint8Array)||blob[0]!==0x47||blob[1]!==0x50){yield null;continue;}
        const flags=blob[3]!,envelope=[0,32,48,48,64][(flags>>1)&7];
        if(envelope===undefined||flags&0x10){yield null;continue;}
        let geometry:ReturnType<typeof cleanGeometry>=null;
        try{geometry=cleanGeometry(wkb(blob,8+envelope).geometry);}catch(error){if(!(error instanceof RangeError))throw error;}
        const id=key?identifier(properties[key]):undefined;
        yield geometry?{...(id?{id}:{}),layer:table.table_name,properties,geometry}:null;
      }
    }
  }finally{database.close();}
}

// ── OpenStreetMap PBF ──────────────────────────────────────────────────────────────────────────────────────────
interface Field{field:number;wire:number;value:number;bytes:Uint8Array}
function* protobuf(bytes:Uint8Array):Generator<Field>{
  let at=0;const end=bytes.byteLength;
  while(at<end){
    let key=0,shift=1,byte:number;
    do{byte=bytes[at++]!;key+=(byte&0x7f)*shift;shift*=128;}while(byte&0x80);
    const field=Math.floor(key/8),wire=key%8;
    if(wire===0){let value=0;shift=1;do{byte=bytes[at++]!;value+=(byte&0x7f)*shift;shift*=128;}while(byte&0x80);yield {field,wire,value,bytes:bytes.subarray(0,0)};}
    else if(wire===2){let length=0;shift=1;do{byte=bytes[at++]!;length+=(byte&0x7f)*shift;shift*=128;}while(byte&0x80);yield {field,wire,value:length,bytes:bytes.subarray(at,at+length)};at+=length;}
    else if(wire===1)at+=8;else if(wire===5)at+=4;else throw new InspectionError('invalid','Unexpected data in an OpenStreetMap block');
  }
}
function packed(bytes:Uint8Array,signed:boolean):number[]{
  const out:number[]=[];let at=0;
  while(at<bytes.byteLength){
    let value=0,shift=1,byte:number;
    do{byte=bytes[at++]!;value+=(byte&0x7f)*shift;shift*=128;}while(byte&0x80);
    out.push(signed?(value%2?-(value+1)/2:value/2):value);
  }
  return out;
}
async function* blocks(source:ByteSource):AsyncGenerator<Uint8Array>{
  let offset=0;
  while(offset+4<=source.size){
    const headerLength=view(await readExactly(source,offset,4)).getUint32(0,false);
    if(!headerLength||headerLength>65536)throw new InspectionError('invalid',`${source.name} is damaged`);
    let type='',size=0;
    for(const item of protobuf(await readExactly(source,offset+4,headerLength))){if(item.field===1)type=new TextDecoder().decode(item.bytes);else if(item.field===3)size=item.value;}
    if(size>64*1024*1024)throw new InspectionError('invalid',`${source.name} has a block larger than the format allows`);
    const at=offset+4+headerLength;offset=at+size;
    if(type!=='OSMData')continue;
    let block:Uint8Array|null=null;
    for(const item of protobuf(await readExactly(source,at,size))){if(item.field===1)block=item.bytes;else if(item.field===3)block=inflateSync(item.bytes,{maxOutputLength:64*1024*1024});}
    if(!block)throw new InspectionError('unsupported',`${source.name} uses a compression this service does not read`);
    yield block;
  }
}
interface Group{strings:string[];granularity:number;latOffset:number;lonOffset:number;groups:Uint8Array[]}
function primitive(block:Uint8Array):Group{
  const out:Group={strings:[],granularity:100,latOffset:0,lonOffset:0,groups:[]},decoder=new TextDecoder();
  for(const item of protobuf(block)){
    if(item.field===1){for(const text of protobuf(item.bytes))if(text.field===1)out.strings.push(decoder.decode(text.bytes));}
    else if(item.field===2)out.groups.push(item.bytes);
    else if(item.field===17)out.granularity=item.value;else if(item.field===19)out.latOffset=item.value;else if(item.field===20)out.lonOffset=item.value;
  }
  return out;
}
const tagsOf=(strings:string[],keys:number[],values:number[])=>{const tags:Record<string,string>={};keys.forEach((key,index)=>{tags[strings[key]!]=strings[values[index]!]!;});return tags;};
const MOST_NODES=8_000_000,MOST_OBJECTS=1_000_000;
/**
 * OpenStreetMap extracts are far larger than what a region wants from them, so only tagged objects the mapping asks
 * for are kept. Three bounded passes: wanted objects, then the ways of wanted relations, then the positions of their nodes.
 */
async function* osmPbf(source:ByteSource,options:ReadOptions):AsyncGenerator<SourceFeature|null>{
  const wanted=options.wanted;
  if(!wanted)throw new InspectionError('invalid','Map at least one tag to a class before importing OpenStreetMap data');
  const ways=new Map<number,{tags:Record<string,string>|null;refs:number[]}>(),relations:{id:number;tags:Record<string,string>;outer:number[];inner:number[]}[]=[];
  const nodes:{id:number;tags:Record<string,string>}[]=[],needWays=new Set<number>();
  for await(const block of blocks(source)){
    const group=primitive(block);
    for(const bytes of group.groups)for(const item of protobuf(bytes)){
      if(item.field===2){
        // Dense nodes: tags are a run of key,value pairs per node, each run ended by a zero.
        let ids:number[]=[],keyValues:number[]=[];
        for(const part of protobuf(item.bytes)){if(part.field===1)ids=packed(part.bytes,true);else if(part.field===10)keyValues=packed(part.bytes,false);}
        if(!keyValues.length)continue;
        let id=0,at=0;
        for(const delta of ids){
          id+=delta;
          if(keyValues[at]===0){at++;continue;}
          const tags:Record<string,string>={};
          while(at<keyValues.length&&keyValues[at]!==0){tags[group.strings[keyValues[at]!]!]=group.strings[keyValues[at+1]!]!;at+=2;}
          at++;
          if(wanted(tags)){if(nodes.length>=MOST_OBJECTS)throw new InspectionError('too_large','The mapping matches more OpenStreetMap objects than can be imported');nodes.push({id,tags});}
        }
      }else if(item.field===1||item.field===3||item.field===4){
        let id=0,keys:number[]=[],values:number[]=[],refs:number[]=[],roles:number[]=[],types:number[]=[];
        for(const part of protobuf(item.bytes)){
          if(part.field===1)id=item.field===1?(part.value%2?-(part.value+1)/2:part.value/2):part.value;
          else if(part.field===2)keys=packed(part.bytes,false);else if(part.field===3)values=packed(part.bytes,false);
          else if(part.field===8)item.field===4?roles=packed(part.bytes,false):refs=packed(part.bytes,true);
          else if(part.field===9&&item.field===4)refs=packed(part.bytes,true);else if(part.field===10&&item.field===4)types=packed(part.bytes,false);
        }
        if(!keys.length)continue;
        const tags=tagsOf(group.strings,keys,values);
        if(item.field===1){if(wanted(tags))nodes.push({id,tags});continue;}
        if(item.field===3){
          if(!wanted(tags))continue;
          if(ways.size>=MOST_OBJECTS)throw new InspectionError('too_large','The mapping matches more OpenStreetMap objects than can be imported');
          let ref=0;ways.set(id,{tags,refs:refs.map(delta=>ref+=delta)});continue;
        }
        if(tags.type!=='multipolygon'||!wanted(tags))continue;
        let member=0;const outer:number[]=[],inner:number[]=[];
        refs.forEach((delta,index)=>{member+=delta;if(types[index]!==1)return;(group.strings[roles[index]!]==='inner'?inner:outer).push(member);});
        if(!outer.length)continue;
        if(relations.length>=MOST_OBJECTS)throw new InspectionError('too_large','The mapping matches more OpenStreetMap objects than can be imported');
        relations.push({id,tags,outer,inner});
        for(const way of [...outer,...inner])if(!ways.has(way))needWays.add(way);
      }
    }
  }
  if(needWays.size)for await(const block of blocks(source)){
    const group=primitive(block);
    for(const bytes of group.groups)for(const item of protobuf(bytes)){
      if(item.field!==3)continue;
      let id=0,refs:number[]=[];
      for(const part of protobuf(item.bytes)){if(part.field===1)id=part.value;else if(part.field===8)refs=packed(part.bytes,true);}
      if(!needWays.has(id))continue;
      let ref=0;ways.set(id,{tags:null,refs:refs.map(delta=>ref+=delta)});
    }
  }
  const positions=new Map<number,number>();
  for(const node of nodes)positions.set(node.id,-1);
  for(const way of ways.values())for(const ref of way.refs)positions.set(ref,-1);
  if(positions.size>MOST_NODES)throw new InspectionError('too_large','The mapped OpenStreetMap objects have more points than can be imported');
  const coordinates=new Float64Array(positions.size*2);let stored=0;
  if(positions.size)for await(const block of blocks(source)){
    const group=primitive(block);
    const keep=(id:number,lat:number,lon:number)=>{
      if(positions.get(id)!==-1)return;
      coordinates[stored*2]=(group.lonOffset+lon*group.granularity)*1e-9;coordinates[stored*2+1]=(group.latOffset+lat*group.granularity)*1e-9;positions.set(id,stored++);
    };
    for(const bytes of group.groups)for(const item of protobuf(bytes)){
      if(item.field===2){
        let ids:number[]=[],lats:number[]=[],lons:number[]=[];
        for(const part of protobuf(item.bytes)){if(part.field===1)ids=packed(part.bytes,true);else if(part.field===8)lats=packed(part.bytes,true);else if(part.field===9)lons=packed(part.bytes,true);}
        let id=0,lat=0,lon=0;
        for(let index=0;index<ids.length;index++){id+=ids[index]!;lat+=lats[index]!;lon+=lons[index]!;keep(id,lat,lon);}
      }else if(item.field===1){
        let id=0,lat=0,lon=0;
        for(const part of protobuf(item.bytes)){const signed=part.value%2?-(part.value+1)/2:part.value/2;if(part.field===1)id=signed;else if(part.field===8)lat=signed;else if(part.field===9)lon=signed;}
        keep(id,lat,lon);
      }
    }
  }
  const at=(id:number):Position|null=>{const index=positions.get(id);return index===undefined||index<0?null:[coordinates[index*2]!,coordinates[index*2+1]!];};
  const path=(refs:number[])=>{const out:Position[]=[];for(const ref of refs){const position=at(ref);if(!position)return null;out.push(position);}return out;};
  for(const node of nodes){const position=at(node.id);yield position?{id:'node/'+node.id,layer:'nodes',properties:node.tags,geometry:{type:'Point',coordinates:position}}:null;}
  // A closed way is an area unless its tags say it is a line (a cliff is a line even when it closes on itself).
  const linear=(tags:Record<string,string>)=>tags.natural==='cliff'||tags.natural==='ridge'||tags.natural==='arete'||tags.area==='no'||Boolean(tags.barrier||tags.highway);
  for(const [id,way] of ways){
    if(!way.tags)continue;
    const points=path(way.refs);
    if(!points||points.length<2){yield null;continue;}
    const closed=points.length>=4&&way.refs[0]===way.refs.at(-1)&&!linear(way.tags);
    yield {id:'way/'+id,layer:'ways',properties:way.tags,geometry:closed?{type:'Polygon',coordinates:[points]}:{type:'LineString',coordinates:points}};
  }
  for(const relation of relations){
    const rings=(ids:number[])=>{
      // Member ways are joined end to end into closed rings.
      const segments=ids.map(id=>ways.get(id)?.refs).filter((refs):refs is number[]=>Boolean(refs&&refs.length>=2)).map(refs=>[...refs]),closedRings:number[][]=[];
      while(segments.length){
        const ring=segments.shift()!;
        for(let progress=true;progress&&ring[0]!==ring.at(-1);){
          progress=false;
          for(let index=0;index<segments.length;index++){
            const segment=segments[index]!;
            if(segment[0]===ring.at(-1))ring.push(...segment.slice(1));else if(segment.at(-1)===ring.at(-1))ring.push(...segment.reverse().slice(1));else continue;
            segments.splice(index,1);progress=true;break;
          }
        }
        if(ring.length>=4&&ring[0]===ring.at(-1))closedRings.push(ring);
      }
      return closedRings.map(path).filter((ring):ring is Position[]=>Boolean(ring));
    };
    const outer=rings(relation.outer),inner=rings(relation.inner);
    if(!outer.length){yield null;continue;}
    const polygons=outer.map(ring=>[ring]);
    for(const hole of inner)(polygons.find(polygon=>inside(polygon[0]!,hole[0]!))??polygons[0]!).push(hole);
    yield {id:'relation/'+relation.id,layer:'relations',properties:relation.tags,geometry:polygons.length===1?{type:'Polygon',coordinates:polygons[0]!}:{type:'MultiPolygon',coordinates:polygons}};
  }
}

export interface ReadableFile extends ByteSource{path?:string}
const extension=(name:string)=>/\.([A-Za-z0-9]+)$/u.exec(name)?.[1]?.toLowerCase()??'';
/** Every feature of a vector dataset, in the source's own coordinates. Null stands for a record that could not be used. */
export function readFeatures(format:string,files:readonly ReadableFile[],options:ReadOptions={}):AsyncGenerator<SourceFeature|null>{
  const main=files.filter(file=>!['dbf','prj','shx','cpg','qix','sbn','sbx','xml'].includes(extension(file.name)));
  if(main.length!==1)throw new InspectionError('invalid',`A ${format} dataset is one file; ${main.length} were given`);
  const file=main[0]!;
  switch(format){
    case 'GEOJSON':return geoJson(file);
    case 'KML':return kml(file);
    case 'GPX':return gpx(file);
    case 'CSV':return csv(file,options);
    case 'OSM_PBF':return osmPbf(file,options);
    case 'GEOPACKAGE':if(!file.path)throw new InspectionError('unsupported','A GeoPackage is read from a stored file');return geoPackage(file.path,file.name,options);
    case 'SHAPEFILE':{
      const stem=file.name.replace(/\.shp$/iu,'').toLowerCase(),part=(kind:string)=>files.find(other=>other.name.toLowerCase()===stem+'.'+kind);
      const cpg=part('cpg');
      return (async function*(){yield* shapefile(file,part('dbf'),cpg?new TextDecoder().decode(await cpg.read(0,64)):'');})();
    }
    default:throw new InspectionError('unsupported',`${format} does not hold features`);
  }
}
