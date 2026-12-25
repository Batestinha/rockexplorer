import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterAll,describe,expect,it} from 'vitest';
import {CoordinateSystemSchema,projector,resolveCoordinateSystem} from '@topomare/geography-contracts';
import {bufferSource,fileSource,InspectionError} from '../src/datasets/byte-source.js';
import {formatOf,geographicExtent,inspectFiles,inspectRemote} from '../src/datasets/inspect.js';
import {csvRecords} from '../src/datasets/inspect-vector.js';
import type {RemoteRead} from '../src/datasets/remote.js';
import {asciiGrid,geopackage,geotiff,las,osmPbfHeader,shapefile,text} from './dataset-fixtures.js';

const work=mkdtempSync(join(tmpdir(),'rx-inspect-'));
afterAll(()=>rmSync(work,{recursive:true,force:true}));
const file=(name:string,bytes:Uint8Array)=>bufferSource(name,bytes);
const codes=(inspection:{warnings:{code:string}[]})=>inspection.warnings.map(warning=>warning.code).sort();
const spain=projector(resolveCoordinateSystem('EPSG:25830')!);
const SPAIN:[number,number,number,number]=[-4,39,-3,40];
const [easting,northing]=spain.forward([-3.5,39.5]);
const cloud=(count:number,classOf:(index:number)=>number)=>Array.from({length:count},(_,index)=>({x:easting+index%50,y:northing+Math.floor(index/50),z:600+index%7,class:classOf(index)}));

describe('point clouds',()=>{
  it('reads a LAS 1.4 header, its projection, units and a sample of classifications',async()=>{
    const bytes=las({epsg:25830,verticalUnit:9001,points:cloud(2500,index=>index%5===0?2:index%5===1?5:1)});
    const inspection=await inspectFiles([file('tile.las',bytes)],{region:SPAIN});
    expect(inspection.format).toBe('LAS');
    expect(inspection.crs).toMatchObject({declared:'EPSG:25830',origin:'FILE',resolved:true});
    expect(inspection.vertical).toMatchObject({unit:'metre'});
    expect(inspection.structure.points).toMatchObject({count:2500,version:'1.4',pointFormat:6,compressed:false,copc:false,classesSampled:false});
    expect(inspection.structure.points!.classes).toEqual([{code:1,count:1500},{code:2,count:500},{code:5,count:500}]);
    expect(inspection.structure.points!.densityPerSquareMetre).toBeGreaterThan(0.5);
    const [west,south,east,north]=inspection.extent.geographic!;
    expect(west).toBeCloseTo(-3.5,3);expect(south).toBeCloseTo(39.5,3);expect(east-west).toBeLessThan(0.001);expect(north-south).toBeLessThan(0.001);
    expect(codes(inspection)).toEqual([]);
  });
  it('samples a large file instead of reading it, and says so',async()=>{
    const inspection=await inspectFiles([file('big.las',las({version:3,epsg:25830,verticalUnit:9001,points:cloud(40000,index=>index<20000?2:1)}))]);
    const points=inspection.structure.points!;
    expect(points).toMatchObject({count:40000,version:'1.3',pointFormat:1,classesSampled:true});
    expect(points.classes.reduce((sum,entry)=>sum+entry.count,0)).toBe(64*256);
    expect(points.classes.map(entry=>entry.code)).toEqual([1,2]);
  });
  it('describes compressed and COPC clouds from their headers and names what it could not read',async()=>{
    const laz=await inspectFiles([file('tile.laz',las({epsg:25830,compressed:true,points:cloud(100,()=>2)}))]);
    expect(laz.format).toBe('LAZ');expect(laz.structure.points).toMatchObject({compressed:true,classes:[]});
    expect(codes(laz)).toEqual(['COMPRESSED_POINTS','NO_VERTICAL_UNIT']);
    const copc=await inspectFiles([file('tile.copc.laz',las({epsg:25830,verticalUnit:9001,copc:true,points:cloud(100,()=>2)}))]);
    expect(copc.format).toBe('COPC');expect(copc.structure.points!.copc).toBe(true);
  });
  it('reads a WKT projection, including the unit of its heights',async()=>{
    const wkt='COMPD_CS["NAD83 / California zone 5 (ftUS) + NAVD88 height (ftUS)",PROJCS["NAD83 / California zone 5 (ftUS)",GEOGCS["NAD83",DATUM["North_American_Datum_1983",SPHEROID["GRS 1980",6378137,298.257222101]],AUTHORITY["EPSG","4269"]],PROJECTION["Lambert_Conformal_Conic_2SP"],UNIT["US survey foot",0.3048006096012192],AUTHORITY["EPSG","2229"]],VERT_CS["NAVD88 height (ftUS)",VERT_DATUM["North American Vertical Datum 1988",2005],UNIT["US survey foot",0.3048006096012192],AUTHORITY["EPSG","6360"]]]';
    const california=projector(resolveCoordinateSystem('EPSG:2229')!),[x,y]=california.toNative(california.forward([-118.5,34.3]));
    const inspection=await inspectFiles([file('ca.las',las({wkt,points:[{x,y,z:1200,class:2},{x:x+300,y:y+300,z:1260,class:2}]}))]);
    expect(inspection.crs).toMatchObject({declared:'EPSG:2229',resolved:true});
    expect(inspection.vertical!.unit).toBe('us-survey-foot');
    // 300 survey feet is 91.4 m: the extent is converted through the system's own unit. (The grid is turned a little
    // from north here, so the box of a 91 m square is a fraction taller; read as metres it would be 300 m.)
    expect(inspection.extent.geographic![0]).toBeCloseTo(-118.5,3);
    const tall=(inspection.extent.geographic![3]-inspection.extent.geographic![1])*110_930;
    expect(tall).toBeGreaterThan(91.4);expect(tall).toBeLessThan(92.5);
  });
  it('never guesses a missing or unknown coordinate system, and flags clouds without ground',async()=>{
    const none=await inspectFiles([file('bare.las',las({points:cloud(300,()=>1)}))]);
    expect(none.crs).toMatchObject({declared:null,resolved:false});expect(none.extent.geographic).toBeNull();
    expect(codes(none)).toEqual(['NO_VERTICAL_UNIT','UNCLASSIFIED_POINTS','UNKNOWN_CRS']);
    const odd=await inspectFiles([file('odd.las',las({epsg:31370,verticalUnit:9001,points:cloud(300,()=>2)}))]);
    expect(odd.crs).toMatchObject({declared:'EPSG:31370',resolved:false});expect(codes(odd)).toEqual(['UNRESOLVED_CRS']);
  });
  it('treats many tiles as one dataset and refuses tiles in different systems as one',async()=>{
    const a=las({epsg:25830,verticalUnit:9001,points:cloud(500,()=>2)}),b=las({epsg:25830,verticalUnit:9001,points:cloud(500,()=>2).map(point=>({...point,x:point.x+1000}))});
    const both=await inspectFiles([file('a.las',a),file('b.las',b)]);
    expect(both.structure.points!.count).toBe(1000);expect(both.extent.native![2]-both.extent.native![0]).toBeCloseTo(1049,0);
    const mixed=await inspectFiles([file('a.las',a),file('c.las',las({epsg:25829,verticalUnit:9001,points:cloud(10,()=>2)}))]);
    expect(mixed.crs.declared).toBeNull();expect(mixed.extent.geographic).toBeNull();expect(codes(mixed)).toContain('UNKNOWN_CRS');
  });
  it('rejects what is not a point cloud, or is cut short',async()=>{
    await expect(inspectFiles([file('x.las',text('not a point cloud at all, just some words that are long enough to pass a length check'.repeat(4)))])).rejects.toMatchObject({code:'not_this_format'});
    await expect(inspectFiles([file('x.las',las({epsg:25830,points:cloud(10,()=>2)}).subarray(0,300))])).rejects.toBeInstanceOf(InspectionError);
  });
});

describe('rasters',()=>{
  it('reads a GeoTIFF: size, georeferencing, missing-data value and unit',async()=>{
    const inspection=await inspectFiles([file('dem.tif',geotiff({width:40,height:30,origin:[easting,northing+60],pixel:[2,2],epsg:25830,noData:-9999,unitType:'m',value:(c,r)=>600+c+r}))],{region:SPAIN});
    expect(inspection.format).toBe('GEOTIFF');
    expect(inspection.structure.raster).toEqual({width:40,height:30,bands:1,sampleType:'float32',tiled:false,overviews:0,noData:-9999,pixelSize:[2,2]});
    expect(inspection.extent.native).toEqual([easting,northing,easting+80,northing+60]);
    expect(inspection.crs).toMatchObject({declared:'EPSG:25830',resolved:true});expect(inspection.vertical!.unit).toBe('metre');
    expect(codes(inspection)).toEqual([]);
  });
  it('recognises a cloud-optimised layout, BigTIFF and big-endian files',async()=>{
    const cog=await inspectFiles([file('dem.tif',geotiff({width:2048,height:8,origin:[easting,northing],pixel:[1,1],epsg:25830,noData:0,unitType:'m',tiled:true,overview:true}))]);
    expect(cog.format).toBe('COG');expect(cog.structure.raster).toMatchObject({tiled:true,overviews:1});
    const big=await inspectFiles([file('big.tif',geotiff({width:8,height:8,origin:[easting,northing],pixel:[5,5],epsg:25830,noData:0,unitType:'ft',big:true,bigEndian:true}))]);
    expect(big.structure.raster).toMatchObject({width:8,height:8,pixelSize:[5,5]});expect(big.vertical!.unit).toBe('foot');
    const plain=await inspectFiles([file('plain.tif',geotiff({width:2048,height:8,origin:[easting,northing],pixel:[1,1],epsg:25830,noData:0,unitType:'m'}))],{},'COG');
    expect(codes(plain)).toEqual(['NOT_CLOUD_OPTIMISED']);
  });
  it('marks a coarse geographic raster as context and asks for what it does not state',async()=>{
    const inspection=await inspectFiles([file('srtm.tif',geotiff({width:120,height:120,origin:[146,-41.5],pixel:[1/1200,1/1200],epsg:4326,geographic:true}))],{region:[146,-42.5,147,-41.5]});
    expect(inspection.crs.declared).toBe('EPSG:4326');
    expect(inspection.extent.geographic![1]).toBeCloseTo(-41.6,6);
    expect(codes(inspection)).toEqual(['COARSE_RESOLUTION','NO_NODATA','NO_VERTICAL_UNIT']);
  });
  it('reads an ASCII grid and takes its system only from a projection file beside it',async()=>{
    const grid=asciiGrid({columns:20,rows:10,west:500000,south:5350000,cell:5,noData:-9999,centre:true,value:(c,r)=>3000+c*3+r});
    const alone=await inspectFiles([file('elevation.asc',grid)]);
    expect(alone.format).toBe('ASCII_GRID');expect(alone.extent.native).toEqual([500000,5350000,500100,5350050]);
    expect(alone.structure.raster).toMatchObject({width:20,height:10,noData:-9999,pixelSize:[5,5]});
    expect(codes(alone)).toEqual(['NO_VERTICAL_UNIT','UNKNOWN_CRS']);
    const withPrj=await inspectFiles([file('elevation.asc',grid),file('elevation.prj',text('PROJCS["WGS 84 / UTM zone 55S",GEOGCS["WGS 84",AUTHORITY["EPSG","4326"]],AUTHORITY["EPSG","32755"]]'))]);
    expect(withPrj.crs).toMatchObject({declared:'EPSG:32755',resolved:true});
    expect(withPrj.extent.geographic![1]).toBeLessThan(-41);
    await expect(inspectFiles([file('x.asc',text('1 2 3\n4 5 6\n'))])).rejects.toMatchObject({code:'not_this_format'});
  });
});

describe('vector files',()=>{
  it('reads GeoJSON: fields with samples, multipart and invalid geometry, and its standard system',async()=>{
    const collection={type:'FeatureCollection',name:'geology',features:[
      {type:'Feature',properties:{unit_id:1,lithology:'granite',age:'Variscan'},geometry:{type:'MultiPolygon',coordinates:[[[[-3.6,39.4],[-3.5,39.4],[-3.5,39.5],[-3.6,39.5],[-3.6,39.4]]],[[[-3.4,39.4],[-3.3,39.4],[-3.3,39.5],[-3.4,39.4]]]]}},
      {type:'Feature',properties:{unit_id:2,lithology:'clay',age:null},geometry:{type:'Polygon',coordinates:[[[-3.2,39.4],[-3.1,39.4],[-3.1,39.5]]]}},
      {type:'Feature',properties:{unit_id:3,lithology:'granite'},geometry:null}]};
    const inspection=await inspectFiles([file('geology.geojson',text(JSON.stringify(collection)))],{region:SPAIN});
    expect(inspection.crs).toMatchObject({declared:'EPSG:4326',origin:'FORMAT_STANDARD',resolved:true});
    const layer=inspection.structure.layers[0]!;
    expect(layer).toMatchObject({name:'geology',geometry:['AREA','NONE'],features:3});
    expect(layer.fields.find(field=>field.name==='lithology')).toEqual({name:'lithology',type:'TEXT',samples:['granite','clay'],distinct:2});
    expect(layer.fields.find(field=>field.name==='unit_id')!.type).toBe('INTEGER');
    expect(codes(inspection)).toEqual(['INVALID_GEOMETRY','MULTIPART_GEOMETRY']);
    // An older file that names a projected system is read in that system.
    const projected=await inspectFiles([file('p.geojson',text(JSON.stringify({type:'FeatureCollection',crs:{type:'name',properties:{name:'urn:ogc:def:crs:EPSG::3112'}},
      features:[{type:'Feature',properties:{},geometry:{type:'Point',coordinates:[1100000,-4700000]}}]})))]);
    expect(projected.crs).toMatchObject({declared:'EPSG:3112',origin:'FILE',resolved:true});
    expect(projected.extent.geographic![1]).toBeLessThan(-40);
    await expect(inspectFiles([file('x.geojson',text('{"hello":1}'))])).rejects.toMatchObject({code:'not_this_format'});
  });
  it('reads KML placemarks with extended data, and refuses document types',async()=>{
    const kml=`<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Mapped rock</name>
      <Placemark><name>Cueva del Agua</name><ExtendedData><Data name="depth"><value>40</value></Data></ExtendedData><Point><coordinates>-3.51,39.52,640</coordinates></Point></Placemark>
      <Placemark><name>Pared &amp; cortado</name><LineString><coordinates>-3.50,39.50,0 -3.49,39.51,0</coordinates></LineString></Placemark>
      <Placemark><name>Canchal</name><MultiGeometry><Polygon><outerBoundaryIs><LinearRing><coordinates>-3.6,39.4 -3.5,39.4 -3.5,39.5 -3.6,39.4</coordinates></LinearRing></outerBoundaryIs></Polygon></MultiGeometry></Placemark>
      </Document></kml>`;
    const inspection=await inspectFiles([file('features.kml',text(kml))]);
    const layer=inspection.structure.layers[0]!;
    expect(layer).toMatchObject({name:'Mapped rock',geometry:['POINT','LINE','AREA'],features:3});
    expect(layer.fields.map(field=>field.name)).toEqual(['name','depth']);
    expect(layer.fields[0]!.samples).toContain('Pared & cortado');
    expect(inspection.extent.native).toEqual([-3.6,39.4,-3.49,39.52]);
    await expect(inspectFiles([file('bad.kml',text('<?xml version="1.0"?><!DOCTYPE kml [<!ENTITY x SYSTEM "file:///etc/passwd">]><kml><Placemark><name>&x;</name></Placemark></kml>'))])).rejects.toMatchObject({code:'unsupported'});
  });
  it('reads GPX waypoints, tracks and routes as separate layers',async()=>{
    const gpx=`<?xml version="1.0"?><gpx version="1.1" creator="handheld"><wpt lat="-42.01" lon="146.52"><name>Tor</name><ele>812</ele></wpt><wpt lat="-42.02" lon="146.55"/>
      <trk><name>Walk in</name><trkseg><trkpt lat="-42.00" lon="146.50"><ele>700</ele></trkpt><trkpt lat="-42.03" lon="146.56"/></trkseg></trk></gpx>`;
    const inspection=await inspectFiles([file('leads.gpx',text(gpx))],{region:[146,-42.5,147,-41.5]});
    expect(inspection.structure.layers.map(layer=>[layer.name,layer.geometry,layer.features])).toEqual([['waypoints',['POINT'],2],['tracks',['LINE'],1]]);
    expect(inspection.extent.geographic).toEqual([146.5,-42.03,146.56,-42]);
    expect(inspection.metadata.creator).toBe('handheld');expect(codes(inspection)).toEqual([]);
  });
  it('reads CSV with quoted values and other delimiters, and leaves its coordinate system to be stated',async()=>{
    const csv='ref;nombre;lon;lat;nota\n1;"Bloque ""El Yunque""";-3,512;39,501;"dos\nlíneas"\n2;Sin sitio;;;\n3;Bloque sur;-3.498;39.489;\n';
    const inspection=await inspectFiles([file('leads.csv',text(csv))]);
    const layer=inspection.structure.layers[0]!;
    expect(layer).toMatchObject({geometry:['POINT'],features:3});
    expect(layer.fields.find(field=>field.name==='nombre')!.samples[0]).toBe('Bloque "El Yunque"');
    expect(inspection.metadata).toMatchObject({delimiter:';',longitudeColumn:'lon',latitudeColumn:'lat'});
    expect(inspection.extent.native).toEqual([-3.512,39.489,-3.498,39.501]);
    expect(inspection.crs).toMatchObject({declared:null,origin:'NONE'});
    expect(codes(inspection)).toEqual(['MISSING_COORDINATES','UNKNOWN_CRS']);
    expect([...csvRecords('a,b\r\n"x,1",2\r\n',',')]).toEqual([['a','b'],['x,1','2']]);
    const plain=await inspectFiles([file('notes.csv',text('name,comment\nA,first\n'))]);
    expect(codes(plain)).toEqual(['MISSING_COORDINATES','UNKNOWN_CRS']);
  });
  it('reads a shapefile with its attribute table and projection file, in either naming style',async()=>{
    const parts=shapefile(5,[{parts:[[[easting,northing],[easting+400,northing],[easting+400,northing+300],[easting,northing]]],attributes:{CODE:'GR',NAME:'Granito',AREA_HA:12.5}},
      {parts:[[[easting+500,northing],[easting+900,northing],[easting+900,northing+300],[easting+500,northing]]],attributes:{CODE:'AR',NAME:'Arcilla',AREA_HA:8}}],
      [{name:'CODE',type:'C',length:4},{name:'NAME',type:'C',length:20},{name:'AREA_HA',type:'N',length:8,decimals:2}],'PROJCS["ETRS_1989_UTM_Zone_30N",GEOGCS["GCS_ETRS_1989",DATUM["D_ETRS_1989",SPHEROID["GRS_1980",6378137.0,298.257222101]]],PROJECTION["Transverse_Mercator"]]');
    const inspection=await inspectFiles([file('geologia.shp',parts.shp),file('geologia.dbf',parts.dbf),file('geologia.prj',parts.prj!)],{region:SPAIN});
    expect(inspection.crs).toMatchObject({declared:'EPSG:25830',origin:'SIDECAR',resolved:true});
    const layer=inspection.structure.layers[0]!;
    expect(layer).toMatchObject({name:'geologia',geometry:['AREA'],features:2});
    expect(layer.fields).toEqual([{name:'CODE',type:'TEXT',samples:['GR','AR'],distinct:2},{name:'NAME',type:'TEXT',samples:['Granito','Arcilla'],distinct:2},{name:'AREA_HA',type:'REAL',samples:['12.5','8'],distinct:2}]);
    expect(inspection.extent.native).toEqual([easting,northing,easting+900,northing+300]);
    const bare=await inspectFiles([file('geologia.shp',parts.shp)]);
    expect(bare.crs.declared).toBeNull();expect(codes(bare)).toEqual(['UNKNOWN_CRS']);
  });
  it('reads a GeoPackage: layers, fields, counts and each layer\'s system',async()=>{
    const path=join(work,'features.gpkg');
    geopackage(path,[{name:'rock_points',type:'POINT',srid:3112,columns:{label:'TEXT',type:'TEXT',height_m:'REAL'},
      rows:[{geometry:{point:[1100000,-4700000]},values:{label:'Tor A',type:'tor',height_m:6.5}},{geometry:{point:[1100400,-4700300]},values:{label:'Tor B',type:'tor',height_m:null}}]},
      {name:'escarpments',type:'POLYGON',srid:3112,columns:{label:'TEXT'},rows:[{geometry:{ring:[[1100000,-4700000],[1100900,-4700000],[1100900,-4699000],[1100000,-4700000]]},values:{label:'East face'}}]}]);
    const source=await fileSource(path,'features.gpkg');
    try{
      const inspection=await inspectFiles([{...source,path}]);
      expect(inspection.crs).toMatchObject({declared:'EPSG:3112',origin:'FILE',resolved:true});
      expect(inspection.structure.layers.map(layer=>[layer.name,layer.geometry,layer.features])).toEqual([['escarpments',['AREA'],1],['rock_points',['POINT'],2]]);
      expect(inspection.structure.layers[1]!.fields.find(field=>field.name==='height_m')).toMatchObject({type:'REAL',samples:['6.5']});
      expect(inspection.extent.native).toEqual([1100000,-4700300,1100900,-4699000]);
      expect(inspection.extent.geographic![1]).toBeLessThan(-40);
    }finally{await source.close();}
    const junk=join(work,'junk.gpkg');writeFileSync(junk,'this is not a database');
    const bad=await fileSource(junk,'junk.gpkg');
    try{await expect(inspectFiles([{...bad,path:junk}])).rejects.toMatchObject({code:'not_this_format'});}finally{await bad.close();}
  });
  it('reads an OSM PBF extract header: bounds and required features, compressed or not',async()=>{
    for(const compressed of [true,false]){
      const inspection=await inspectFiles([file('extract.osm.pbf',osmPbfHeader({bounds:[-3.9,39.1,-3.1,39.9],compressed}))],{region:SPAIN});
      expect(inspection.format).toBe('OSM_PBF');expect(inspection.extent.geographic).toEqual([-3.9,39.1,-3.1,39.9]);
      expect(inspection.metadata).toMatchObject({writingProgram:'rocksuite-fixtures',requiredFeatures:'OsmSchema-V0.6, DenseNodes'});
      expect(codes(inspection)).toEqual(['MULTIPART_GEOMETRY']);
    }
    await expect(inspectFiles([file('x.osm.pbf',osmPbfHeader({bounds:[0,0,1,1],required:['OsmSchema-V0.6','LocationsOnWays']}))])).rejects.toMatchObject({code:'unsupported'});
  });
});

describe('placing a source',()=>{
  it('tells a source inside the region from one partly or wholly outside, and a wrong system from a right one',async()=>{
    const point=(lon:number,lat:number)=>text(JSON.stringify({type:'FeatureCollection',features:[{type:'Feature',properties:{},geometry:{type:'LineString',coordinates:[[lon,lat],[lon+0.4,lat+0.1]]}}]}));
    expect(codes(await inspectFiles([file('in.geojson',point(-3.8,39.2))],{region:SPAIN}))).toEqual([]);
    expect(codes(await inspectFiles([file('edge.geojson',point(-3.2,39.2))],{region:SPAIN}))).toEqual(['PARTLY_OUTSIDE_REGION']);
    expect(codes(await inspectFiles([file('out.geojson',point(2.1,41.3))],{region:SPAIN}))).toEqual(['OUTSIDE_REGION']);
    // Metres declared as degrees are not a place on Earth.
    const wrong=await inspectFiles([file('wrong.tif',geotiff({width:4,height:4,origin:[easting,northing],pixel:[2,2],epsg:4326,geographic:true,noData:0,unitType:'m'}))]);
    expect(wrong.extent.geographic).toBeNull();expect(codes(wrong)).toContain('OUTSIDE_REGION');
  });
  it('uses a coordinate system the region defines, and only when the region supplies it',async()=>{
    const zone=CoordinateSystemSchema.parse({id:'REGION:fixture-zone-55',name:'Fixture grid',method:'TRANSVERSE_MERCATOR',ellipsoid:'GRS80',datum:{name:'GDA94',toWgs84:'EQUIVALENT'},
      latitudeOfOrigin:0,centralMeridian:147,scaleFactor:0.9996,falseEasting:500000,falseNorthing:10000000});
    expect(geographicExtent([500000,5350000,500100,5350050],zone)![0]).toBeCloseTo(147,6);
    expect(formatOf([{name:'a.LAZ'},{name:'b.laz'}])).toBe('LAZ');expect(formatOf([{name:'a.copc.laz'}])).toBe('COPC');
    expect(formatOf([{name:'a.shp'},{name:'a.dbf'},{name:'a.prj'}])).toBe('SHAPEFILE');expect(formatOf([{name:'a.las'},{name:'b.tif'}])).toBeUndefined();
    await expect(inspectFiles([file('a.las',new Uint8Array(400)),file('b.tif',new Uint8Array(10))])).rejects.toMatchObject({code:'unsupported'});
  });
});

describe('remote services',()=>{
  const signal=new AbortController().signal;
  const serve=(routes:Record<string,{status?:number;type?:string;body:Uint8Array}>):RemoteRead&{seen:string[]}=>{
    const seen:string[]=[];
    const read:RemoteRead=async(url,options)=>{
      seen.push(url.href+(options.range?` [${options.range[0]}-${options.range[1]}]`:''));
      const route=routes[url.origin+url.pathname];
      if(!route)return {status:404,type:'',bytes:new Uint8Array(),total:null};
      if(options.range)return {status:206,type:route.type??'',bytes:route.body.subarray(options.range[0],options.range[1]+1),total:route.body.byteLength};
      return {status:route.status??200,type:route.type??'',bytes:route.body,total:route.body.byteLength};
    };
    return Object.assign(read,{seen});
  };
  it('reads WMTS capabilities: layers, tile matrix sets, formats, extent and tile address',async()=>{
    const xml=`<?xml version="1.0"?><Capabilities xmlns="http://www.opengis.net/wmts/1.0" xmlns:ows="http://www.opengis.net/ows/1.1" version="1.0.0"><Contents>
      <Layer><ows:Title>Orthophoto 2024</ows:Title><ows:WGS84BoundingBox><ows:LowerCorner>-4.1 38.9</ows:LowerCorner><ows:UpperCorner>-2.9 40.1</ows:UpperCorner></ows:WGS84BoundingBox>
        <ows:Identifier>ortho</ows:Identifier><Format>image/jpeg</Format><TileMatrixSetLink><TileMatrixSet>GoogleMapsCompatible</TileMatrixSet></TileMatrixSetLink>
        <ResourceURL format="image/jpeg" resourceType="tile" template="https://tiles.example/ortho/{TileMatrix}/{TileCol}/{TileRow}.jpg"/></Layer>
      <Layer><ows:Title>Relief</ows:Title><ows:Identifier>relief</ows:Identifier><Format>image/png</Format><TileMatrixSetLink><TileMatrixSet>GoogleMapsCompatible</TileMatrixSet></TileMatrixSetLink></Layer>
      <TileMatrixSet><ows:Identifier>GoogleMapsCompatible</ows:Identifier><ows:SupportedCRS>urn:ogc:def:crs:EPSG::3857</ows:SupportedCRS>${'<TileMatrix><ows:Identifier>z</ows:Identifier></TileMatrix>'.repeat(20)}</TileMatrixSet>
      </Contents></Capabilities>`;
    const read=serve({'https://tiles.example/wmts':{body:text(xml)}});
    const inspection=await inspectRemote('WMTS','https://tiles.example/wmts',undefined,read,signal,{region:SPAIN});
    expect(read.seen).toEqual(['https://tiles.example/wmts?SERVICE=WMTS&REQUEST=GetCapabilities']);
    expect(inspection.structure.tiles).toEqual({template:'https://tiles.example/ortho/{TileMatrix}/{TileCol}/{TileRow}.jpg',minZoom:0,maxZoom:19,tileMatrixSets:['GoogleMapsCompatible'],formats:['image/jpeg']});
    expect(inspection.crs).toMatchObject({declared:'EPSG:3857',origin:'SERVICE',resolved:true});
    expect(inspection.extent.geographic).toEqual([-4.1,38.9,-2.9,40.1]);expect(inspection.metadata).toMatchObject({title:'Orthophoto 2024',layers:'ortho, relief'});
    expect((await inspectRemote('WMTS','https://tiles.example/wmts','relief',read,signal)).structure.tiles!.formats).toEqual(['image/png']);
    await expect(inspectRemote('WMTS','https://tiles.example/wmts','missing',read,signal)).rejects.toMatchObject({code:'invalid'});
    await expect(inspectRemote('WMTS','https://tiles.example/elsewhere',undefined,read,signal)).rejects.toMatchObject({code:'invalid'});
  });
  it('checks an XYZ address by fetching its first tile',async()=>{
    const png=new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,0]),read=serve({'https://tiles.example/sat/0/0/0.png':{body:png}});
    const inspection=await inspectRemote('XYZ','https://tiles.example/sat/{z}/{x}/{y}.png',undefined,read,signal);
    expect(inspection.structure.tiles).toMatchObject({template:'https://tiles.example/sat/{z}/{x}/{y}.png',formats:['image/png']});
    await expect(inspectRemote('XYZ','https://tiles.example/sat/{z}/{x}.png',undefined,read,signal)).rejects.toMatchObject({code:'invalid'});
    await expect(inspectRemote('XYZ','http://tiles.example/sat/{z}/{x}/{y}.png',undefined,read,signal)).rejects.toThrow(/HTTPS/u);
    await expect(inspectRemote('XYZ','https://tiles.example/other/{z}/{x}/{y}.png',undefined,read,signal)).rejects.toMatchObject({code:'invalid'});
  });
  it('reads WFS capabilities and the system each feature type is served in',async()=>{
    const xml=`<wfs:WFS_Capabilities version="2.0.0" xmlns:wfs="http://www.opengis.net/wfs/2.0" xmlns:ows="http://www.opengis.net/ows/1.1"><ows:ServiceIdentification><ows:Title>Geology</ows:Title></ows:ServiceIdentification>
      <wfs:FeatureTypeList><wfs:FeatureType><wfs:Name>geo:units</wfs:Name><wfs:DefaultCRS>urn:ogc:def:crs:EPSG::25830</wfs:DefaultCRS>
      <ows:WGS84BoundingBox><ows:LowerCorner>-3.9 39.1</ows:LowerCorner><ows:UpperCorner>-3.1 39.9</ows:UpperCorner></ows:WGS84BoundingBox></wfs:FeatureType>
      <wfs:FeatureType><wfs:Name>geo:faults</wfs:Name><wfs:DefaultCRS>urn:ogc:def:crs:EPSG::31370</wfs:DefaultCRS></wfs:FeatureType></wfs:FeatureTypeList></wfs:WFS_Capabilities>`;
    const read=serve({'https://geo.example/wfs':{body:text(xml)}});
    const units=await inspectRemote('WFS','https://geo.example/wfs','geo:units',read,signal);
    expect(units.crs).toMatchObject({declared:'EPSG:25830',resolved:true});expect(units.extent.geographic).toEqual([-3.9,39.1,-3.1,39.9]);
    expect(units.structure.layers.map(layer=>layer.name)).toEqual(['geo:units','geo:faults']);expect(units.metadata).toEqual({title:'Geology',version:'2.0.0'});
    expect(codes(await inspectRemote('WFS','https://geo.example/wfs','geo:faults',read,signal))).toEqual(['UNRESOLVED_CRS']);
  });
  it('reads a remote cloud-optimised raster by byte range without fetching it whole',async()=>{
    const bytes=geotiff({width:2048,height:256,origin:[easting,northing],pixel:[1,1],epsg:25830,noData:-9999,unitType:'m',tiled:true,overview:true});
    const read=serve({'https://data.example/dem.tif':{body:bytes}});
    const inspection=await inspectRemote('COG','https://data.example/dem.tif',undefined,read,signal);
    expect(inspection.format).toBe('COG');expect(inspection.byteSize).toBe(bytes.byteLength);expect(inspection.crs.declared).toBe('EPSG:25830');
    expect(read.seen).toEqual(['https://data.example/dem.tif [0-262143]']);
    const whole:RemoteRead=async()=>({status:200,type:'image/tiff',bytes:bytes.subarray(0,1000),total:bytes.byteLength});
    await expect(inspectRemote('COG','https://data.example/dem.tif',undefined,whole,signal)).rejects.toMatchObject({code:'unsupported'});
  });
});
