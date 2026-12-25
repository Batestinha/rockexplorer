// The files behind the two example installations outside Portugal: the Spain fixture and the synthetic southern
// region. Written into a directory that is then mounted as "fixtures". Everything here is generated; none of it is
// real survey data.
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {CoordinateSystemSchema,projector,resolveCoordinateSystem} from '@topomare/geography-contracts';
import {asciiGrid,geotiff,las,text} from './dataset-fixtures.js';

/** A hillside with a scarp across it and a few boulder-sized bumps: enough relief for terrain detectors to have something to find. */
export const terrain=(x:number,y:number)=>600+0.08*x+(y>180?18:0)+(Math.hypot(x-120,y-90)<4?3:0)+(Math.hypot(x-260,y-140)<3?2.4:0)+(Math.hypot(x-60,y-300)<5?4:0);
export const AUSTRAL_ZONE=CoordinateSystemSchema.parse({id:'REGION:fixture-zone-55',name:'Fixture grid, zone 55 south',method:'TRANSVERSE_MERCATOR',ellipsoid:'GRS80',
  datum:{name:'GDA94',toWgs84:'EQUIVALENT'},latitudeOfOrigin:0,centralMeridian:147,scaleFactor:0.9996,falseEasting:500000,falseNorthing:10000000,unit:'metre'});

export function writeRegionFixtures(root:string){
  const spain=join(root,'fixture-spain'),austral=join(root,'fixture-austral');
  mkdirSync(spain,{recursive:true});mkdirSync(austral,{recursive:true});
  const utm=projector(resolveCoordinateSystem('EPSG:25830')!),[e,n]=utm.forward([-3.5,39.5]).map(Math.round) as [number,number];
  // 400 m by 400 m of ground at two points per metre along each axis is too large for a fixture; half-metre spacing over 60 m is enough.
  const points:{x:number;y:number;z:number;class:number}[]=[];
  for(let row=0;row<120;row++)for(let column=0;column<120;column++){
    const x=column*0.5,y=row*0.5,bump=Math.hypot(x-30,y-30)<2.5?2.2:0;
    points.push({x:e+x,y:n+y,z:terrain(x,y)+bump,class:bump?1:2});
  }
  writeFileSync(join(spain,'tile.las'),las({epsg:25830,verticalUnit:9001,points}));
  writeFileSync(join(spain,'elevation.tif'),geotiff({width:200,height:200,origin:[e,n+400],pixel:[2,2],epsg:25830,noData:-9999,unitType:'m',value:(column,row)=>terrain(column*2,(199-row)*2)}));
  const lonLat=(x:number,y:number)=>utm.inverse([e+x,n+y]).map(value=>Math.round(value*1e7)/1e7);
  const ring=(x0:number,y0:number,x1:number,y1:number)=>[[lonLat(x0,y0),lonLat(x1,y0),lonLat(x1,y1),lonLat(x0,y1),lonLat(x0,y0)]];
  writeFileSync(join(spain,'geology.geojson'),JSON.stringify({type:'FeatureCollection',name:'geology',features:[
    {type:'Feature',properties:{unit_id:'G1',unit:'Granito de la sierra',lithology:'granite'},geometry:{type:'Polygon',coordinates:ring(0,0,400,220)}},
    {type:'Feature',properties:{unit_id:'G2',unit:'Arcillas del valle',lithology:'clay'},geometry:{type:'Polygon',coordinates:ring(0,220,400,400)}},
    {type:'Feature',properties:{unit_id:'G3',unit:'Cuarcitas',lithology:'quartzite'},geometry:{type:'MultiPolygon',coordinates:[ring(400,0,520,120),ring(540,0,600,60)]}}]}));
  const position=(x:number,y:number)=>lonLat(x,y).join(',');
  writeFileSync(join(spain,'features.kml'),`<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Mapped rock</name>
<Placemark id="cueva-1"><name>Cueva del Agua</name><Point><coordinates>${position(80,60)},640</coordinates></Point></Placemark>
<Placemark id="pared-1"><name>Pared del cortado</name><LineString><coordinates>${position(0,182)},0 ${position(200,184)},0 ${position(400,181)},0</coordinates></LineString></Placemark>
<Placemark id="prado-1"><name>Prado</name><Polygon><outerBoundaryIs><LinearRing><coordinates>${position(300,300)} ${position(380,300)} ${position(380,380)} ${position(300,300)}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
</Document></kml>`);
  writeFileSync(join(spain,'leads.csv'),'ref;nombre;lon;lat;nota\n'+[['L1','Bloque del collado',120,90,'visto desde el camino'],['L2','Bloque "El Yunque"',260,140,''],['L3','Sin posición',null,null,'']]
    .map(([ref,name,x,y,note])=>`${ref};"${String(name).replaceAll('"','""')}";${x===null?'':String(lonLat(x as number,y as number)[0]).replace('.',',')};${x===null?'':String(lonLat(x as number,y as number)[1]).replace('.',',')};${note}`).join('\n')+'\n');

  // The southern region: its own grid zone (known only to its configuration), heights in feet, a national Lambert system.
  const zone=projector(AUSTRAL_ZONE),[ze,zn]=zone.forward([146.5,-42]).map(Math.round) as [number,number];
  writeFileSync(join(austral,'elevation.asc'),asciiGrid({columns:120,rows:120,west:ze,south:zn,cell:5,noData:-9999,value:(column,row)=>terrain(column*5/1.5,(119-row)*5/1.5)/0.3048}));
  writeFileSync(join(austral,'coarse.tif'),geotiff({width:120,height:120,origin:[146.45,-41.95],pixel:[1/3600,1/3600],epsg:4326,geographic:true,noData:-32768,unitType:'m',value:(column,row)=>700+column+row}));
  const lambert=projector(resolveCoordinateSystem('EPSG:3112')!),at=(lon:number,lat:number)=>lambert.forward([lon,lat]).map(value=>Math.round(value*100)/100);
  writeFileSync(join(austral,'features.geojson'),JSON.stringify({type:'FeatureCollection',name:'rock',crs:{type:'name',properties:{name:'urn:ogc:def:crs:EPSG::3112'}},features:[
    {type:'Feature',properties:{fid:'T1',label:'Granite tor',type:'tor'},geometry:{type:'Point',coordinates:at(146.502,-41.998)}},
    {type:'Feature',properties:{fid:'T2',label:'Boulder field',type:'boulder_field'},geometry:{type:'Polygon',coordinates:[[at(146.505,-42.002),at(146.508,-42.002),at(146.508,-41.999),at(146.505,-42.002)]]}},
    {type:'Feature',properties:{fid:'E1',label:'Dolerite escarpment',type:'escarpment'},geometry:{type:'LineString',coordinates:[at(146.49,-42.01),at(146.51,-42.012)]}},
    {type:'Feature',properties:{fid:'X1',label:'Far away',type:'tor'},geometry:{type:'Point',coordinates:at(150.2,-35.1)}}]}));
  writeFileSync(join(austral,'leads.gpx'),`<?xml version="1.0"?><gpx version="1.1" creator="fixture"><wpt lat="-42.001" lon="146.503"><name>Tor seen from the road</name><ele>812</ele></wpt>
<wpt lat="-42.004" lon="146.507"><name>Possible boulders</name></wpt><trk><name>Walk in</name><trkseg><trkpt lat="-42.000" lon="146.500"/><trkpt lat="-42.003" lon="146.506"/></trkseg></trk></gpx>`);
  void text;
  return {spain,austral,spainOrigin:[e,n] as [number,number]};
}
