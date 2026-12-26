// Builders for small, valid sample datasets in every supported file format. Tests inspect and ingest these, and the
// fixture regions (Spain, and the synthetic southern region) are written with them.
import {deflateSync} from 'node:zlib';
import {DatabaseSync} from 'node:sqlite';

const bytesOf=(text:string)=>new TextEncoder().encode(text);
const concat=(parts:Uint8Array[])=>{const out=new Uint8Array(parts.reduce((sum,part)=>sum+part.byteLength,0));let at=0;for(const part of parts){out.set(part,at);at+=part.byteLength;}return out;};

export interface LasOptions{version?:3|4;epsg?:number;wkt?:string;verticalUnit?:number;compressed?:boolean;copc?:boolean;points:{x:number;y:number;z:number;class:number}[];scale?:number}
/** An uncompressed LAS 1.3 (point format 1) or 1.4 (point format 6) file; `compressed` adds the LASzip marker only. */
export function las(options:LasOptions):Uint8Array{
  const minor=options.version??4,format=minor===4?6:1,recordLength=minor===4?30:28,headerSize=minor===4?375:235,scale=options.scale??0.01;
  const records:Uint8Array[]=[];
  const record=(user:string,id:number,body:Uint8Array)=>{
    const head=new Uint8Array(54),data=new DataView(head.buffer);
    head.set(bytesOf(user),2);data.setUint16(18,id,true);data.setUint16(20,body.byteLength,true);
    records.push(concat([head,body]));
  };
  if(options.copc){const info=new Uint8Array(160);new DataView(info.buffer).setFloat64(32,0.5,true);record('copc',1,info);}
  if(options.wkt)record('LASF_Projection',2112,bytesOf(options.wkt+'\0'));
  else if(options.epsg){
    const keys=[[1024,0,1,1],[3072,0,1,options.epsg]];
    if(options.verticalUnit)keys.push([4099,0,1,options.verticalUnit]);
    const directory=new Uint16Array([1,1,0,keys.length,...keys.flat()]);
    record('LASF_Projection',34735,new Uint8Array(directory.buffer));
  }
  if(options.compressed||options.copc)record('laszip encoded',22204,new Uint8Array(34));
  const variable=concat(records),header=new Uint8Array(headerSize),data=new DataView(header.buffer),points=options.points;
  header.set(bytesOf('LASF'),0);header[24]=1;header[25]=minor;header.set(bytesOf('RockSuite fixtures'),58);
  data.setUint16(90,120,true);data.setUint16(92,2026,true);data.setUint16(94,headerSize,true);
  data.setUint32(96,headerSize+variable.byteLength,true);data.setUint32(100,records.length,true);
  header[104]=format|(options.compressed||options.copc?0x80:0);data.setUint16(105,recordLength,true);data.setUint32(107,minor===4?0:points.length,true);
  const xs=points.map(point=>point.x),ys=points.map(point=>point.y),zs=points.map(point=>point.z);
  const originX=Math.floor(Math.min(...xs)),originY=Math.floor(Math.min(...ys));
  [scale,scale,scale,originX,originY,0,Math.max(...xs),Math.min(...xs),Math.max(...ys),Math.min(...ys),Math.max(...zs),Math.min(...zs)].forEach((value,index)=>data.setFloat64(131+index*8,value,true));
  if(minor===4)data.setBigUint64(247,BigInt(points.length),true);
  const body=new Uint8Array(options.compressed||options.copc?0:points.length*recordLength),view=new DataView(body.buffer);
  if(body.byteLength)points.forEach((point,index)=>{
    const at=index*recordLength;
    view.setInt32(at,Math.round((point.x-originX)/scale),true);view.setInt32(at+4,Math.round((point.y-originY)/scale),true);view.setInt32(at+8,Math.round(point.z/scale),true);
    body[at+(minor===4?16:15)]=point.class;
  });
  return concat([header,variable,body]);
}

export interface TiffOptions{width:number;height:number;origin:[number,number];pixel:[number,number];epsg?:number;geographic?:boolean;noData?:number;
  tiled?:boolean;overview?:boolean;big?:boolean;bigEndian?:boolean;unitType?:string;value?:(column:number,row:number)=>number}
/** A single-band 32-bit float GeoTIFF: stripped, or tiled with an optional overview directory; classic or BigTIFF. */
export function geotiff(options:TiffOptions):Uint8Array{
  const little=!options.bigEndian,big=Boolean(options.big),{width,height}=options;
  const pixels=new Uint8Array(width*height*4),pixelView=new DataView(pixels.buffer);
  for(let row=0;row<height;row++)for(let column=0;column<width;column++)pixelView.setFloat32((row*width+column)*4,options.value?.(column,row)??0,little);
  const ascii=(text:string)=>bytesOf(text+'\0'),doubles=(values:number[])=>{const out=new Uint8Array(values.length*8),view=new DataView(out.buffer);values.forEach((value,index)=>view.setFloat64(index*8,value,little));return out;};
  const shorts=(values:number[])=>{const out=new Uint8Array(values.length*2),view=new DataView(out.buffer);values.forEach((value,index)=>view.setUint16(index*2,value,little));return out;};
  const keys=options.epsg?[[1024,0,1,options.geographic?2:1],[options.geographic?2048:3072,0,1,options.epsg]]:[];
  type Tag=[tag:number,type:number,count:number,value:number|Uint8Array];
  const directory=(reduced:boolean):Tag[]=>{
    const tags:Tag[]=[[254,4,1,reduced?1:0],[256,4,1,reduced?Math.ceil(width/2):width],[257,4,1,reduced?Math.ceil(height/2):height],[258,3,1,32],[259,3,1,1],[262,3,1,1],[277,3,1,1],[339,3,1,3]];
    if(options.tiled)tags.push([322,4,1,256],[323,4,1,256],[324,4,1,-1],[325,4,1,pixels.byteLength]);
    else tags.push([273,4,1,-1],[278,4,1,height],[279,4,1,pixels.byteLength]);
    if(!reduced){
      tags.push([33550,12,3,doubles([options.pixel[0],options.pixel[1],0])],[33922,12,6,doubles([0,0,0,options.origin[0],options.origin[1],0])]);
      if(keys.length)tags.push([34735,3,4+keys.length*4,shorts([1,1,0,keys.length,...keys.flat()])]);
      if(options.unitType)tags.push([42112,2,0,ascii(`<GDALMetadata><Item name="UNITTYPE" sample="0" role="unittype">${options.unitType}</Item></GDALMetadata>`)]);
      if(options.noData!==undefined)tags.push([42113,2,0,ascii(String(options.noData))]);
    }
    return tags.sort((a,b)=>a[0]-b[0]);
  };
  const headerSize=big?16:8,entry=big?20:12,room=big?8:4,directories=[directory(false),...(options.overview?[directory(true)]:[])];
  const sizes=directories.map(tags=>(big?8:2)+tags.length*entry+(big?8:4));
  let extraAt=headerSize+sizes.reduce((sum,size)=>sum+size,0);
  const extras:Uint8Array[]=[],place=(bytes:Uint8Array)=>{const at=extraAt;extras.push(bytes);extraAt+=bytes.byteLength;return at;};
  const laid=directories.map(tags=>tags.map(([tag,type,count,value])=>{
    if(value instanceof Uint8Array)return {tag,type,count:type===2?value.byteLength:count,inline:value.byteLength<=room?value:null,at:value.byteLength<=room?0:place(value)};
    return {tag,type,count,number:value};
  }));
  const dataAt=extraAt,out=new Uint8Array(dataAt+pixels.byteLength),view=new DataView(out.buffer);
  out.set(bytesOf(little?'II':'MM'),0);view.setUint16(2,big?43:42,little);
  if(big){view.setUint16(4,8,little);view.setBigUint64(8,BigInt(headerSize),little);}else view.setUint32(4,headerSize,little);
  let at=headerSize;
  laid.forEach((tags,index)=>{
    if(big)view.setBigUint64(at,BigInt(tags.length),little);else view.setUint16(at,tags.length,little);
    at+=big?8:2;
    for(const tag of tags){
      view.setUint16(at,tag.tag,little);view.setUint16(at+2,tag.type,little);
      if(big)view.setBigUint64(at+4,BigInt(tag.count),little);else view.setUint32(at+4,tag.count,little);
      const valueAt=at+(big?12:8);
      if('number' in tag){
        const value=tag.number===-1?dataAt:tag.number!;
        if(tag.type===3)view.setUint16(valueAt,value,little);else view.setUint32(valueAt,value,little);
      }else if(tag.inline)out.set(tag.inline,valueAt);
      else if(big)view.setBigUint64(valueAt,BigInt(tag.at),little);else view.setUint32(valueAt,tag.at,little);
      at+=entry;
    }
    const next=index+1<laid.length?at+(big?8:4):0;
    if(big)view.setBigUint64(at,BigInt(next),little);else view.setUint32(at,next,little);
    at+=big?8:4;
  });
  for(const extra of extras){out.set(extra,at);at+=extra.byteLength;}
  out.set(pixels,dataAt);
  return out;
}

export function asciiGrid(options:{columns:number;rows:number;west:number;south:number;cell:number;noData?:number;centre?:boolean;value:(column:number,row:number)=>number}):Uint8Array{
  const lines=[`ncols ${options.columns}`,`nrows ${options.rows}`,
    options.centre?`xllcenter ${options.west+options.cell/2}`:`xllcorner ${options.west}`,options.centre?`yllcenter ${options.south+options.cell/2}`:`yllcorner ${options.south}`,
    `cellsize ${options.cell}`,...(options.noData===undefined?[]:[`NODATA_value ${options.noData}`])];
  for(let row=0;row<options.rows;row++)lines.push(Array.from({length:options.columns},(_,column)=>String(Math.round(options.value(column,row)*100)/100)).join(' '));
  return bytesOf(lines.join('\n')+'\n');
}

export interface ShapeFeature{parts:[number,number][][];attributes:Record<string,string|number>}
/** A polygon (type 5), polyline (3) or point (1) shapefile with its attribute table and projection file. */
export function shapefile(type:1|3|5,features:ShapeFeature[],columns:{name:string;type:'C'|'N';length:number;decimals?:number}[],wkt?:string){
  const records:Uint8Array[]=[];
  let west=Infinity,south=Infinity,east=-Infinity,north=-Infinity;
  features.forEach((feature,index)=>{
    const points=feature.parts.flat();
    for(const [x,y] of points){west=Math.min(west,x);south=Math.min(south,y);east=Math.max(east,x);north=Math.max(north,y);}
    const contentLength=type===1?20:44+feature.parts.length*4+points.length*16,record=new Uint8Array(8+contentLength),view=new DataView(record.buffer);
    view.setInt32(0,index+1,false);view.setInt32(4,contentLength/2,false);view.setInt32(8,type,true);
    if(type===1){view.setFloat64(12,points[0]![0],true);view.setFloat64(20,points[0]![1],true);}
    else{
      const xs=points.map(point=>point[0]),ys=points.map(point=>point[1]);
      [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)].forEach((value,at)=>view.setFloat64(12+at*8,value,true));
      view.setInt32(44,feature.parts.length,true);view.setInt32(48,points.length,true);
      let start=0;feature.parts.forEach((part,at)=>{view.setInt32(52+at*4,start,true);start+=part.length;});
      points.forEach(([x,y],at)=>{view.setFloat64(52+feature.parts.length*4+at*16,x,true);view.setFloat64(60+feature.parts.length*4+at*16,y,true);});
    }
    records.push(record);
  });
  const body=concat(records),header=new Uint8Array(100),view=new DataView(header.buffer);
  view.setInt32(0,9994,false);view.setInt32(24,(100+body.byteLength)/2,false);view.setInt32(28,1000,true);view.setInt32(32,type,true);
  [west,south,east,north].forEach((value,at)=>view.setFloat64(36+at*8,value,true));
  const recordLength=1+columns.reduce((sum,column)=>sum+column.length,0),dbfHeader=new Uint8Array(32+columns.length*32+1),dbfView=new DataView(dbfHeader.buffer);
  dbfHeader[0]=3;dbfView.setUint32(4,features.length,true);dbfView.setUint16(8,dbfHeader.byteLength,true);dbfView.setUint16(10,recordLength,true);
  columns.forEach((column,index)=>{const at=32+index*32;dbfHeader.set(bytesOf(column.name.slice(0,10)),at);dbfHeader[at+11]=column.type.charCodeAt(0);dbfHeader[at+16]=column.length;dbfHeader[at+17]=column.decimals??0;});
  dbfHeader[dbfHeader.byteLength-1]=0x0d;
  const rows=features.map(feature=>bytesOf(' '+columns.map(column=>{const value=String(feature.attributes[column.name]??'');return column.type==='N'?value.padStart(column.length):value.padEnd(column.length);}).join('')));
  return {shp:concat([header,body]),dbf:concat([dbfHeader,...rows,new Uint8Array([0x1a])]),...(wkt?{prj:bytesOf(wkt)}:{})};
}

/** GeoPackage binary geometry for a point or a single-ring polygon, little-endian, without an envelope. */
function gpkgGeometry(srid:number,geometry:{point:[number,number]}|{ring:[number,number][]}){
  const coordinates='point' in geometry?[geometry.point]:geometry.ring,wkbLength='point' in geometry?21:13+coordinates.length*16;
  const out=new Uint8Array(8+wkbLength),view=new DataView(out.buffer);
  out.set(bytesOf('GP'),0);out[2]=0;out[3]=1;view.setInt32(4,srid,true);
  out[8]=1;view.setUint32(9,'point' in geometry?1:3,true);
  let at=13;
  if('ring' in geometry){view.setUint32(13,1,true);view.setUint32(17,coordinates.length,true);at=21;}
  for(const [x,y] of coordinates){view.setFloat64(at,x,true);view.setFloat64(at+8,y,true);at+=16;}
  return out;
}
export interface GpkgLayer{name:string;type:'POINT'|'POLYGON';srid:number;organization?:string;definition?:string;
  columns:Record<string,'TEXT'|'INTEGER'|'REAL'>;rows:{geometry:{point:[number,number]}|{ring:[number,number][]};values:Record<string,string|number|null>}[]}
export function geopackage(path:string,layers:GpkgLayer[]){
  const database=new DatabaseSync(path);
  try{
    database.exec(`PRAGMA application_id=1196444487;PRAGMA user_version=10300;
      CREATE TABLE gpkg_spatial_ref_sys(srs_name TEXT NOT NULL,srs_id INTEGER PRIMARY KEY,organization TEXT NOT NULL,organization_coordsys_id INTEGER NOT NULL,definition TEXT NOT NULL,description TEXT);
      CREATE TABLE gpkg_contents(table_name TEXT PRIMARY KEY,data_type TEXT NOT NULL,identifier TEXT UNIQUE,description TEXT DEFAULT '',last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),min_x DOUBLE,min_y DOUBLE,max_x DOUBLE,max_y DOUBLE,srs_id INTEGER);
      CREATE TABLE gpkg_geometry_columns(table_name TEXT NOT NULL,column_name TEXT NOT NULL,geometry_type_name TEXT NOT NULL,srs_id INTEGER NOT NULL,z TINYINT NOT NULL,m TINYINT NOT NULL,PRIMARY KEY(table_name,column_name));
      INSERT INTO gpkg_spatial_ref_sys VALUES('Undefined Cartesian',-1,'NONE',-1,'undefined',NULL),('Undefined geographic',0,'NONE',0,'undefined',NULL);`);
    const quote=(name:string)=>'"'+name.replaceAll('"','""')+'"',seen=new Set<number>();
    for(const layer of layers){
      if(!seen.has(layer.srid)){seen.add(layer.srid);database.prepare('INSERT INTO gpkg_spatial_ref_sys VALUES(?,?,?,?,?,NULL)').run('System '+layer.srid,layer.srid,layer.organization??'EPSG',layer.srid,layer.definition??'undefined');}
      const names=Object.keys(layer.columns);
      database.exec(`CREATE TABLE ${quote(layer.name)}(fid INTEGER PRIMARY KEY AUTOINCREMENT,geom BLOB${names.map(name=>`,${quote(name)} ${layer.columns[name]}`).join('')})`);
      const insert=database.prepare(`INSERT INTO ${quote(layer.name)}(geom${names.map(name=>','+quote(name)).join('')}) VALUES(?${names.map(()=>',?').join('')})`);
      let west=Infinity,south=Infinity,east=-Infinity,north=-Infinity;
      for(const row of layer.rows){
        for(const [x,y] of 'point' in row.geometry?[row.geometry.point]:row.geometry.ring){west=Math.min(west,x);south=Math.min(south,y);east=Math.max(east,x);north=Math.max(north,y);}
        insert.run(gpkgGeometry(layer.srid,row.geometry),...names.map(name=>row.values[name]??null));
      }
      database.prepare("INSERT INTO gpkg_contents(table_name,data_type,identifier,min_x,min_y,max_x,max_y,srs_id) VALUES(?,'features',?,?,?,?,?,?)").run(layer.name,layer.name,west,south,east,north,layer.srid);
      database.prepare('INSERT INTO gpkg_geometry_columns VALUES(?,?,?,?,0,0)').run(layer.name,'geom',layer.type,layer.srid);
    }
  }finally{database.close();}
}

const varint=(value:number)=>{const out:number[]=[];let rest=value;do{let byte=rest%128;rest=Math.floor(rest/128);if(rest)byte|=0x80;out.push(byte);}while(rest);return new Uint8Array(out);};
const field=(number:number,wire:number,body:Uint8Array)=>concat([varint(number*8+wire),...(wire===2?[varint(body.byteLength)]:[]),body]);
const zigzag=(value:number)=>varint(value<0?-value*2-1:value*2);
/** The header blob of an OSM PBF extract: bounds, required features and writing program. */
export function osmPbfHeader(options:{bounds:[number,number,number,number];required?:string[];compressed?:boolean}):Uint8Array{
  const [west,south,east,north]=options.bounds,nano=(degrees:number)=>zigzag(Math.round(degrees*1e9));
  const box=concat([field(1,0,nano(west)),field(2,0,nano(east)),field(3,0,nano(north)),field(4,0,nano(south))]);
  const block=concat([field(1,2,box),...(options.required??['OsmSchema-V0.6','DenseNodes']).map(name=>field(4,2,bytesOf(name))),field(16,2,bytesOf('rocksuite-fixtures')),field(32,0,varint(1766620800))]);
  const blob=options.compressed===false?field(1,2,block):concat([field(2,0,varint(block.byteLength)),field(3,2,deflateSync(block))]);
  const blobHeader=concat([field(1,2,bytesOf('OSMHeader')),field(3,0,varint(blob.byteLength))]),length=new Uint8Array(4);
  new DataView(length.buffer).setUint32(0,blobHeader.byteLength,false);
  return concat([length,blobHeader,blob]);
}
export const text=bytesOf;

const packedInts=(values:number[],signed:boolean)=>concat(values.map(value=>signed?zigzag(value):varint(value)));
export interface OsmData{nodes:{id:number;lon:number;lat:number;tags?:Record<string,string>}[];ways?:{id:number;refs:number[];tags?:Record<string,string>}[];
  relations?:{id:number;tags:Record<string,string>;members:{way:number;role:'outer'|'inner'}[]}[]}
/** A complete OSM PBF extract: a header block, then dense nodes, ways and relations in separate compressed blocks. */
export function osmPbf(bounds:[number,number,number,number],data:OsmData):Uint8Array{
  const blob=(type:string,block:Uint8Array)=>{
    const body=concat([field(2,0,varint(block.byteLength)),field(3,2,deflateSync(block))]),header=concat([field(1,2,bytesOf(type)),field(3,0,varint(body.byteLength))]),length=new Uint8Array(4);
    new DataView(length.buffer).setUint32(0,header.byteLength,false);return concat([length,header,body]);
  };
  const block=(build:(string:(text:string)=>number)=>Uint8Array)=>{
    const strings=[''],index=(text:string)=>{let at=strings.indexOf(text);if(at<0){at=strings.length;strings.push(text);}return at;};
    const group=build(index);
    return concat([field(1,2,concat(strings.map(text=>field(1,2,bytesOf(text))))),field(2,2,group)]);
  };
  const delta=(values:number[])=>values.map((value,at)=>value-(values[at-1]??0));
  const nodes=block(string=>{
    const keyValues:number[]=[];
    for(const node of data.nodes){for(const [key,value] of Object.entries(node.tags??{}))keyValues.push(string(key),string(value));keyValues.push(0);}
    return field(2,2,concat([field(1,2,packedInts(delta(data.nodes.map(node=>node.id)),true)),field(8,2,packedInts(delta(data.nodes.map(node=>Math.round(node.lat*1e7))),true)),
      field(9,2,packedInts(delta(data.nodes.map(node=>Math.round(node.lon*1e7))),true)),field(10,2,packedInts(keyValues,false))]));
  });
  const parts=[osmPbfHeader({bounds}),blob('OSMData',nodes)];
  if(data.ways?.length)parts.push(blob('OSMData',block(string=>concat(data.ways!.map(way=>field(3,2,concat([field(1,0,varint(way.id)),
    field(2,2,packedInts(Object.keys(way.tags??{}).map(string),false)),field(3,2,packedInts(Object.values(way.tags??{}).map(string),false)),field(8,2,packedInts(delta(way.refs),true))])))))));
  if(data.relations?.length)parts.push(blob('OSMData',block(string=>concat(data.relations!.map(relation=>field(4,2,concat([field(1,0,varint(relation.id)),
    field(2,2,packedInts(Object.keys(relation.tags).map(string),false)),field(3,2,packedInts(Object.values(relation.tags).map(string),false)),
    field(8,2,packedInts(relation.members.map(member=>string(member.role)),false)),field(9,2,packedInts(delta(relation.members.map(member=>member.way)),true)),
    field(10,2,packedInts(relation.members.map(()=>1),false))])))))));
  return concat(parts);
}
