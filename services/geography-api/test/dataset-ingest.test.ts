import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterAll,describe,expect,it} from 'vitest';
import {CoordinateSystemSchema,DatasetDeclarationSchema,projector,resolveCoordinateSystem} from '@topomare/geography-contracts';
import {bufferSource,fileSource} from '../src/datasets/byte-source.js';
import {ingestFeatures,type CatalogueFeature} from '../src/datasets/ingest.js';
import {inspectFiles} from '../src/datasets/inspect.js';
import {readFeatures} from '../src/datasets/read-features.js';
import {geopackage,osmPbf,shapefile,text} from './dataset-fixtures.js';

const work=mkdtempSync(join(tmpdir(),'rx-ingest-'));
afterAll(()=>rmSync(work,{recursive:true,force:true}));
const rights={licence:'Fixture',attribution:'Fixture',processingAllowed:true,offlineAllowed:true,redistributionAllowed:true};
const declare=(change:object)=>DatasetDeclarationSchema.parse({key:'rock',title:'Rock',kind:'FEATURES',format:'GEOJSON',crs:'EPSG:4326',
  access:{type:'MOUNT',mountId:'fixtures',path:'rock.geojson'},rights,...change});
const SPAIN:[number,number,number,number]=[-4,39,-3,40],AUSTRAL:[number,number,number,number]=[146,-42.5,147,-41.5];
async function ingest(declaration:ReturnType<typeof declare>,files:Parameters<typeof ingestFeatures>[1],region=SPAIN,systems:Parameters<typeof ingestFeatures>[2]['systems']=[],limit=1000){
  const features:CatalogueFeature[]=[];
  const summary=await ingestFeatures(declaration,files,{systems,region,limit,sink:feature=>{features.push(feature);}});
  return {features,summary};
}
const collect=async<T>(source:AsyncIterable<T>)=>{const out:T[]=[];for await(const item of source)out.push(item);return out;};

describe('feature ingestion',()=>{
  it('classifies by the mapping, keeps the source\'s own identifiers and leaves out what lies outside the region',async()=>{
    const collection={type:'FeatureCollection',features:[
      {type:'Feature',properties:{ref:'A1',name:'Peña Alta',type:'crag'},geometry:{type:'LineString',coordinates:[[-3.50,39.50],[-3.49,39.51]]}},
      {type:'Feature',properties:{ref:'A2',name:'Bloque',type:'boulder'},geometry:{type:'Point',coordinates:[-3.40,39.40]}},
      {type:'Feature',properties:{ref:'A3',type:'boulder'},geometry:{type:'Point',coordinates:[2.1,41.3]}},
      {type:'Feature',properties:{ref:'A2',type:'boulder'},geometry:{type:'Point',coordinates:[-3.41,39.41]}},
      {type:'Feature',properties:{ref:'A5',type:'meadow'},geometry:{type:'Polygon',coordinates:[[[-3.6,39.4],[-3.5,39.4],[-3.5,39.5]]]}},
      {type:'Feature',properties:{ref:'A6',type:'meadow'},geometry:{type:'Polygon',coordinates:[[[-3.6,39.4],[-3.5,39.4],[-3.5,39.5],[-3.6,39.4]]]}}]};
    const {features,summary}=await ingest(declare({mapping:{fields:{id:'ref'},rules:[{field:'type',equals:['crag'],class:'CLIFF'},{field:'type',equals:['boulder'],class:'BOULDER'}]}}),
      [bufferSource('rock.geojson',text(JSON.stringify(collection)))]);
    expect(summary).toMatchObject({read:6,kept:3,unusable:1,outside:1,duplicates:1,classes:{CLIFF:1,BOULDER:1,CONTEXT:1}});
    expect(summary.bounds).toEqual([-3.6,39.4,-3.4,39.51]);
    expect(features.map(feature=>[feature.sourceKey,feature.class,feature.name])).toEqual([['A1','CLIFF','Peña Alta'],['A2','BOULDER','Bloque'],['A6','CONTEXT',null]]);
  });
  it('gives features without an identifier a key from their content, the same on every import',async()=>{
    const file=()=>[bufferSource('rock.geojson',text(JSON.stringify({type:'FeatureCollection',features:[
      {type:'Feature',properties:{name:'One'},geometry:{type:'Point',coordinates:[-3.5,39.5]}},{type:'Feature',properties:{name:'Two'},geometry:{type:'Point',coordinates:[-3.5,39.5]}}]})))];
    const first=await ingest(declare({}),file()),second=await ingest(declare({}),file());
    expect(first.features.map(feature=>feature.sourceKey)).toEqual(second.features.map(feature=>feature.sourceKey));
    expect(new Set(first.features.map(feature=>feature.sourceKey)).size).toBe(2);expect(first.features[0]!.sourceKey).toMatch(/^sha256:[a-f0-9]{40}$/u);
  });
  it('transforms projected coordinates, including a system only the region defines and positions in feet',async()=>{
    const zone=CoordinateSystemSchema.parse({id:'REGION:fixture-zone-55',name:'Fixture grid',method:'TRANSVERSE_MERCATOR',ellipsoid:'GRS80',datum:{name:'GDA94',toWgs84:'EQUIVALENT'},
      latitudeOfOrigin:0,centralMeridian:147,scaleFactor:0.9996,falseEasting:500000,falseNorthing:10000000});
    const [x,y]=projector(zone).forward([146.5,-42]);
    const file=[bufferSource('rock.geojson',text(JSON.stringify({type:'FeatureCollection',features:[{type:'Feature',properties:{},geometry:{type:'Point',coordinates:[x,y]}}]})))];
    await expect(ingest(declare({crs:'REGION:fixture-zone-55'}),file,AUSTRAL)).rejects.toMatchObject({code:'invalid'});
    const {features}=await ingest(declare({crs:'REGION:fixture-zone-55'}),file,AUSTRAL,[zone]);
    expect(features[0]!.geometry).toEqual({type:'Point',coordinates:[146.5,-42]});
    const california=projector(resolveCoordinateSystem('EPSG:2229')!),feet=california.toNative(california.forward([-118.5,34.3]));
    const inFeet=await ingest(declare({crs:'EPSG:2229'}),[bufferSource('rock.geojson',text(JSON.stringify({type:'Feature',properties:{},geometry:{type:'Point',coordinates:feet}})))],[-119,34,-118,35]);
    expect(inFeet.features[0]!.geometry).toEqual({type:'Point',coordinates:[-118.5,34.3]});
  });
  it('stops at its limit instead of importing part of a source',async()=>{
    const many={type:'FeatureCollection',features:Array.from({length:12},(_,index)=>({type:'Feature',properties:{n:index},geometry:{type:'Point',coordinates:[-3.5+index/1000,39.5]}}))};
    await expect(ingest(declare({}),[bufferSource('rock.geojson',text(JSON.stringify(many)))],SPAIN,[],10)).rejects.toMatchObject({code:'too_large'});
  });
  it('reads KML areas with holes, GPX waypoints but never tracks, and CSV with chosen columns',async()=>{
    const kml=`<kml><Document><Placemark id="p1"><name>Canchal</name><Polygon><outerBoundaryIs><LinearRing><coordinates>-3.6,39.4 -3.5,39.4 -3.5,39.5 -3.6,39.5 -3.6,39.4</coordinates></LinearRing></outerBoundaryIs>
      <innerBoundaryIs><LinearRing><coordinates>-3.56,39.44 -3.54,39.44 -3.54,39.46 -3.56,39.44</coordinates></LinearRing></innerBoundaryIs></Polygon></Placemark>
      <Placemark><name>Cueva</name><Point><coordinates>-3.51,39.52,640</coordinates></Point></Placemark><Placemark><name>Nada</name></Placemark></Document></kml>`;
    const fromKml=await ingest(declare({format:'KML',mapping:{rules:[{field:'name',matches:'^cueva',class:'CAVE'}]}}),[bufferSource('f.kml',text(kml))]);
    expect(fromKml.summary).toMatchObject({read:3,kept:2,unusable:1});
    expect(fromKml.features[0]).toMatchObject({sourceKey:'p1',class:'CONTEXT'});expect((fromKml.features[0]!.geometry as {coordinates:unknown[]}).coordinates).toHaveLength(2);
    expect(fromKml.features[1]).toMatchObject({class:'CAVE',geometry:{type:'Point',coordinates:[-3.51,39.52]}});
    const gpx=`<gpx><wpt lat="-42.01" lon="146.52"><name>Tor</name></wpt><trk><trkseg><trkpt lat="-42.00" lon="146.50"/><trkpt lat="-42.03" lon="146.56"/></trkseg></trk></gpx>`;
    const fromGpx=await ingest(declare({kind:'LEADS',format:'GPX',mapping:{defaultClass:'BOULDER'}}),[bufferSource('l.gpx',text(gpx))],AUSTRAL);
    expect(fromGpx.features).toHaveLength(1);expect(fromGpx.features[0]).toMatchObject({class:'BOULDER',name:'Tor',geometry:{type:'Point',coordinates:[146.52,-42.01]}});
    const csv='ref;nombre;lon;lat\n1;"Bloque ""El Yunque""";-3,512;39,501\n2;Sin sitio;;\n';
    const columns={fields:{id:'ref',name:'nombre',longitude:'lon',latitude:'lat'},defaultClass:'BOULDER'};
    const fromCsv=await ingest(declare({kind:'LEADS',format:'CSV',mapping:columns}),[bufferSource('l.csv',text(csv))]);
    expect(fromCsv.summary).toMatchObject({read:2,kept:1,unusable:1});expect(fromCsv.features[0]).toMatchObject({sourceKey:'1',name:'Bloque "El Yunque"',geometry:{coordinates:[-3.512,39.501]}});
    await expect(ingest(declare({kind:'LEADS',format:'CSV'}),[bufferSource('l.csv',text(csv))])).rejects.toMatchObject({code:'invalid'});
  });
  it('reads shapefile polygons with holes and their attributes, in the projection beside them',async()=>{
    const utm=projector(resolveCoordinateSystem('EPSG:25830')!),[e,n]=utm.forward([-3.5,39.5]);
    // Shapefile outlines run clockwise and holes counter-clockwise.
    const outline:[number,number][]=[[e,n],[e,n+400],[e+400,n+400],[e+400,n],[e,n]],hole:[number,number][]=[[e+100,n+100],[e+200,n+100],[e+200,n+200],[e+100,n+100]];
    const parts=shapefile(5,[{parts:[outline,hole],attributes:{CODE:'GR',NAME:'Granito'}}],[{name:'CODE',type:'C',length:4},{name:'NAME',type:'C',length:20}]);
    const files=[bufferSource('geo.shp',parts.shp),bufferSource('geo.dbf',parts.dbf)];
    const {features}=await ingest(declare({kind:'GEOLOGY',format:'SHAPEFILE',crs:'EPSG:25830',mapping:{fields:{id:'CODE',name:'NAME'},rules:[{field:'CODE',equals:['GR'],class:'GEOLOGY_UNIT',suitability:'FAVOURABLE'}]}}),files);
    expect(features[0]).toMatchObject({sourceKey:'GR',class:'GEOLOGY_UNIT',suitability:'FAVOURABLE',name:'Granito'});
    const geometry=features[0]!.geometry as {type:string;coordinates:[number,number][][]};
    expect(geometry.type).toBe('Polygon');expect(geometry.coordinates).toHaveLength(2);
    expect(geometry.coordinates[0]![0]![0]).toBeCloseTo(-3.5,6);expect(geometry.coordinates[0]![0]![1]).toBeCloseTo(39.5,6);
  });
  it('reads GeoPackage geometry from the chosen layer',async()=>{
    const path=join(work,'features.gpkg');
    geopackage(path,[{name:'tors',type:'POINT',srid:3112,columns:{label:'TEXT',type:'TEXT'},rows:[{geometry:{point:[1100000,-4700000]},values:{label:'Tor A',type:'tor'}}]},
      {name:'faces',type:'POLYGON',srid:3112,columns:{label:'TEXT'},rows:[{geometry:{ring:[[1100000,-4700000],[1100900,-4700000],[1100900,-4699000],[1100000,-4700000]]},values:{label:'East face'}}]}]);
    const source=await fileSource(path,'features.gpkg');
    try{
      const inspection=await inspectFiles([{...source,path}]);
      const region=inspection.extent.geographic!;
      const tors=await ingest(declare({format:'GEOPACKAGE',crs:'EPSG:3112',mapping:{layer:'tors',fields:{name:'label'},rules:[{field:'type',equals:['tor'],class:'ROCK_OUTCROP'}]}}),[{...source,path}],region);
      expect(tors.features).toHaveLength(1);expect(tors.features[0]).toMatchObject({sourceKey:'1',class:'ROCK_OUTCROP',name:'Tor A',geometry:{type:'Point'}});
      const faces=await ingest(declare({format:'GEOPACKAGE',crs:'EPSG:3112',mapping:{layer:'faces'}}),[{...source,path}],region);
      expect(faces.features[0]!.geometry.type).toBe('Polygon');
      await expect(ingest(declare({format:'GEOPACKAGE',crs:'EPSG:3112',mapping:{layer:'missing'}}),[{...source,path}],region)).rejects.toMatchObject({code:'invalid'});
    }finally{await source.close();}
  });
  it('takes from an OpenStreetMap extract only what the mapping asks for: nodes, lines, areas and multipolygons',async()=>{
    const bytes=osmPbf([-3.9,39.1,-3.1,39.9],{
      nodes:[{id:1,lon:-3.50,lat:39.50},{id:2,lon:-3.49,lat:39.50},{id:3,lon:-3.49,lat:39.51},{id:4,lon:-3.50,lat:39.51},
        {id:10,lon:-3.40,lat:39.40,tags:{natural:'cave_entrance',name:'Cueva Fría'}},{id:11,lon:-3.30,lat:39.30,tags:{amenity:'cafe'}},
        {id:20,lon:-3.60,lat:39.60},{id:21,lon:-3.59,lat:39.60},{id:22,lon:-3.59,lat:39.61},{id:23,lon:-3.60,lat:39.61},
        {id:30,lon:-3.597,lat:39.603},{id:31,lon:-3.593,lat:39.603},{id:32,lon:-3.593,lat:39.607}],
      ways:[{id:100,refs:[1,2,3],tags:{natural:'cliff',name:'Cortado'}},{id:101,refs:[1,2,3,4,1],tags:{natural:'bare_rock'}},{id:102,refs:[1,2],tags:{highway:'path'}},
        {id:200,refs:[20,21,22]},{id:201,refs:[22,23,20]},{id:202,refs:[30,31,32,30]}],
      relations:[{id:900,tags:{type:'multipolygon',natural:'scree'},members:[{way:200,role:'outer'},{way:201,role:'outer'},{way:202,role:'inner'}]},
        {id:901,tags:{type:'route',natural:'scree'},members:[{way:200,role:'outer'}]}]});
    const mapping={rules:[{field:'natural',equals:['cliff'],class:'CLIFF'},{field:'natural',equals:['bare_rock'],class:'ROCK_AREA'},{field:'natural',equals:['scree'],class:'SCREE'},
      {field:'natural',equals:['cave_entrance'],class:'CAVE'}]};
    const {features,summary}=await ingest(declare({format:'OSM_PBF',mapping}),[bufferSource('extract.osm.pbf',bytes)]);
    expect(summary).toMatchObject({read:4,kept:4,classes:{CAVE:1,CLIFF:1,ROCK_AREA:1,SCREE:1}});
    expect(features.map(feature=>[feature.sourceKey,feature.class,feature.geometry.type])).toEqual([['node/10','CAVE','Point'],['way/100','CLIFF','LineString'],['way/101','ROCK_AREA','Polygon'],['relation/900','SCREE','Polygon']]);
    const scree=features[3]!.geometry as {coordinates:[number,number][][]};
    expect(scree.coordinates).toHaveLength(2);expect(scree.coordinates[0]).toHaveLength(5);expect(scree.coordinates[0]![0]).toEqual(scree.coordinates[0]!.at(-1));
    expect(features[1]!.name).toBe('Cortado');
    await expect(collect(readFeatures('OSM_PBF',[bufferSource('extract.osm.pbf',bytes)]))).rejects.toMatchObject({code:'invalid'});
  });
});
