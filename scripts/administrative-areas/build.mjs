// Builds the administrative areas the map collapses into at far zooms (plans/marker-collapse-pipeline.md, step 5).
// A country, then its first statistical region: NUTS 2 in Europe, the first-level division elsewhere.
//
// Run in a throwaway container, with mapshaper installed beside the pinned downloads:
//   node scripts/administrative-areas/build.mjs --data <dir> --mapshaper <dir>/tool/node_modules/mapshaper --out src/map/administrative-areas/data
// Inputs are pinned by SHA-256 below; the generated modules are committed with the recipe that made them.
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join,resolve} from 'node:path';

const SOURCES={
  'NUTS_RG_03M_2024_4326_LEVL_2.geojson':{sha256:'e6e552a0cf6a966cde2241485e26c5f8641ce15c98169d10ca5a4a761468e3b9',
    url:'https://gisco-services.ec.europa.eu/distribution/v2/nuts/geojson/NUTS_RG_03M_2024_4326_LEVL_2.geojson',
    attribution:'© EuroGeographics for the administrative boundaries'},
  'ne_10m_admin_0_countries.zip':{sha256:'ce1ac7036499a0edd641fbc093cd209a98f96a49d2eca8480aaacad35138a7f6',
    url:'https://naciscdn.org/naturalearth/10m/cultural/ne_10m_admin_0_countries.zip',attribution:'Natural Earth (public domain)'},
  'ne_10m_admin_1_states_provinces.zip':{sha256:'efc59726337323058f9446210adc96673179cd344e053666ee3d28cb58ba2b05',
    url:'https://naciscdn.org/naturalearth/10m/cultural/ne_10m_admin_1_states_provinces.zip',attribution:'Natural Earth (public domain)'},
};
const MAPSHAPER_VERSION='0.6.121';
// Simplification keeps every shape and stays within these distances of the source line.
const COUNTRY_INTERVAL_METRES=1500,REGION_INTERVAL_METRES=500;
// A country with more first-level divisions than this uses the source's own grouping of them (the UK's 232 counties
// and unitary authorities become its 16 statistical regions); the United States keeps its 51 states.
const MAX_DIVISIONS=60;
// Coordinates are stored at 1e-4 degree (about 11 m), delta-encoded per ring.
const SCALE=1e4;

const args=Object.fromEntries(process.argv.slice(2).reduce((pairs,value,index,all)=>index%2?pairs:[...pairs,[value.replace(/^--/u,''),all[index+1]]],[]));
const data=resolve(args.data),out=resolve(args.out);
for(const [file,source] of Object.entries(SOURCES)){
  const sha=createHash('sha256').update(readFileSync(join(data,file))).digest('hex');
  if(sha!==source.sha256)throw Error(`${file}: expected ${source.sha256}, found ${sha}`);
}
const require=createRequire(join(resolve(args.mapshaper),'package.json'));
const mapshaper=require('./mapshaper.js');
if(require('./package.json').version!==MAPSHAPER_VERSION)throw Error('mapshaper '+MAPSHAPER_VERSION+' is required');

async function run(command,inputs){
  const output=await mapshaper.applyCommands(command,inputs);
  return JSON.parse(Object.values(output)[0]);
}
// The Natural Earth archives are extracted beside them (python3 -I -m zipfile -e <zip> ne0|ne1) after their check above.
const unzip=(file,name)=>{
  const directory=join(data,file.includes('admin_0')?'ne0':'ne1'),parts={};
  for(const extension of ['shp','shx','dbf','prj','cpg'])parts[`${name}.${extension}`]=readFileSync(join(directory,`${name}.${extension}`));
  return parts;
};

const NUTS_TO_ISO={EL:'GR',UK:'GB'};
const cleanName=name=>String(name??'').replace(/\s+\([A-Z]{2}\)$/u,'').trim();

const countries=await run(`-i ne_10m_admin_0_countries.shp -filter "ISO_A2_EH!=='-99'" -simplify interval=${COUNTRY_INTERVAL_METRES} keep-shapes `+
  `-each "code=ISO_A2_EH,lx=LABEL_X,ly=LABEL_Y,en=NAME_EN,pt=NAME_PT,local=NAME" -filter-fields code,lx,ly,en,pt,local -o format=geojson out.json`,
  unzip('ne_10m_admin_0_countries.zip','ne_10m_admin_0_countries'));
const nuts=await run(`-i nuts.json -simplify interval=${REGION_INTERVAL_METRES} keep-shapes `+
  `-each "id=NUTS_ID,country=CNTR_CODE,local=NAME_LATN,lx=this.innerX,ly=this.innerY" -filter-fields id,country,local,lx,ly -o format=geojson out.json`,
  {'nuts.json':readFileSync(join(data,'NUTS_RG_03M_2024_4326_LEVL_2.geojson'))});
const nutsCountries=new Set(nuts.features.map(f=>NUTS_TO_ISO[f.properties.country]??f.properties.country));
const admin1Files=unzip('ne_10m_admin_1_states_provinces.zip','ne_10m_admin_1_states_provinces');
const divisions=await run(`-i ne_10m_admin_1_states_provinces.shp -simplify interval=${REGION_INTERVAL_METRES} keep-shapes `+
  `-each "id=adm1_code,country=iso_a2,local=name,en=name_en,pt=name_pt,group=region,lx=longitude,ly=latitude" `+
  `-filter-fields id,country,local,en,pt,group,lx,ly -o format=geojson out.json`,admin1Files);
const grouped=await run(`-i ne_10m_admin_1_states_provinces.shp -each "country=iso_a2,group=region" -dissolve fields=country,group `+
  `-simplify interval=${REGION_INTERVAL_METRES} keep-shapes -each "lx=this.innerX,ly=this.innerY" -o format=geojson out.json`,admin1Files);

// Rings as delta-encoded integers; bounds and a label point per area.
function encode(geometry){
  const polygons=geometry.type==='Polygon'?[geometry.coordinates]:geometry.type==='MultiPolygon'?geometry.coordinates:[];
  let west=180,south=90,east=-180,north=-90;
  const rings=polygons.map(polygon=>polygon.map(ring=>{
    const flat=[];let px=0,py=0;
    for(const [lon,lat] of ring){
      west=Math.min(west,lon);east=Math.max(east,lon);south=Math.min(south,lat);north=Math.max(north,lat);
      const x=Math.round(lon*SCALE),y=Math.round(lat*SCALE);flat.push(x-px,y-py);px=x;py=y;
    }
    return flat;
  }));
  return {rings,bounds:[west,south,east,north].map(v=>Math.round(v*SCALE)/SCALE)};
}
const point=(x,y)=>[Math.round(Number(x)*SCALE)/SCALE,Math.round(Number(y)*SCALE)/SCALE];

const countryRecords=[];
for(const feature of countries.features){
  const p=feature.properties;if(!feature.geometry||!/^[A-Z]{2}$/u.test(p.code))continue;
  const {rings,bounds}=encode(feature.geometry);
  countryRecords.push({id:p.code,level:0,country:p.code,name:p.local||p.en,names:{en:p.en,pt:p.pt},label:point(p.lx,p.ly),bounds,rings});
}
countryRecords.sort((a,b)=>a.id.localeCompare(b.id));

const regionsByCountry=new Map();
const add=(country,record)=>{const list=regionsByCountry.get(country)??[];list.push(record);regionsByCountry.set(country,list);};
for(const feature of nuts.features){
  const p=feature.properties,country=NUTS_TO_ISO[p.country]??p.country;if(!feature.geometry)continue;
  const {rings,bounds}=encode(feature.geometry);
  add(country,{id:'nuts:'+p.id,level:1,country,name:cleanName(p.local),label:point(p.lx,p.ly),bounds,rings,source:'nuts'});
}
const byCountry=new Map();
for(const feature of divisions.features){const c=feature.properties.country;if(!nutsCountries.has(c)&&/^[A-Z]{2}$/u.test(c)){const list=byCountry.get(c)??[];list.push(feature);byCountry.set(c,list);}}
for(const [country,features] of byCountry){
  const groups=new Set(features.map(f=>f.properties.group).filter(Boolean));
  const useGroups=features.length>MAX_DIVISIONS&&groups.size>=2&&groups.size<=MAX_DIVISIONS&&
    features.filter(f=>f.properties.group).length>=0.9*features.length;
  if(useGroups){
    for(const feature of grouped.features.filter(f=>f.properties.country===country&&f.properties.group)){
      const {rings,bounds}=encode(feature.geometry);const name=String(feature.properties.group);
      add(country,{id:`ne1g:${country}:${name}`,level:1,country,name,label:point(feature.properties.lx,feature.properties.ly),bounds,rings,source:'ne-admin1-group'});
    }
  }else{
    for(const feature of features){
      const p=feature.properties;if(!feature.geometry)continue;const {rings,bounds}=encode(feature.geometry);
      add(country,{id:'ne1:'+p.id,level:1,country,name:p.local||p.en,names:{en:p.en,pt:p.pt},label:point(p.lx,p.ly),bounds,rings,source:'ne-admin1'});
    }
  }
}

// Which countries a point may lie in: 2-degree cells touched by a country's outline or one of its regions (with a
// 0.1-degree margin, so a sea cliff just off a simplified coast still finds its country) or lying inside it.
const GRID_DEGREES=2,MARGIN=0.1,grid=new Map();
const polygonsOf=geometry=>geometry?.type==='Polygon'?[geometry.coordinates]:geometry?.type==='MultiPolygon'?geometry.coordinates:[];
const inside=([x,y],polygon)=>{let hit=false;for(const ring of polygon)for(let i=0,j=ring.length-1;i<ring.length;j=i++){
  const [xi,yi]=ring[i],[xj,yj]=ring[j];if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)hit=!hit;}return hit;};
const mark=(lon,lat,country)=>{for(const dx of [-MARGIN,0,MARGIN])for(const dy of [-MARGIN,0,MARGIN]){
  const key=`${Math.floor((lon+dx)/GRID_DEGREES)},${Math.floor((lat+dy)/GRID_DEGREES)}`;(grid.get(key)??grid.set(key,new Set()).get(key)).add(country);}};
function rasterize(geometry,country){
  for(const polygon of polygonsOf(geometry)){
    let west=180,south=90,east=-180,north=-90;
    for(const ring of polygon)for(let i=0;i<ring.length;i++){
      const [x1,y1]=ring[i],[x0,y0]=ring[Math.max(0,i-1)];
      west=Math.min(west,x1);east=Math.max(east,x1);south=Math.min(south,y1);north=Math.max(north,y1);
      const steps=Math.max(1,Math.ceil(Math.max(Math.abs(x1-x0),Math.abs(y1-y0))/0.25));
      for(let s=0;s<=steps;s++)mark(x0+(x1-x0)*s/steps,y0+(y1-y0)*s/steps,country);
    }
    for(let x=Math.floor(west/GRID_DEGREES);x<=Math.floor(east/GRID_DEGREES);x++)for(let y=Math.floor(south/GRID_DEGREES);y<=Math.floor(north/GRID_DEGREES);y++)
      if(inside([(x+0.5)*GRID_DEGREES,(y+0.5)*GRID_DEGREES],polygon))mark((x+0.5)*GRID_DEGREES,(y+0.5)*GRID_DEGREES,country);
  }
}
// A country opens by the size of its main landmass: France's overseas regions or Portugal's islands would otherwise
// make it open at the first zoom. The main part is the largest polygon.
const area=ring=>{let sum=0;for(let i=0,j=ring.length-1;i<ring.length;j=i++)sum+=(ring[j][0]+ring[i][0])*(ring[j][1]-ring[i][1]);return Math.abs(sum)/2;};
const boundsOf=ring=>[Math.min(...ring.map(p=>p[0])),Math.min(...ring.map(p=>p[1])),Math.max(...ring.map(p=>p[0])),Math.max(...ring.map(p=>p[1]))]
  .map(v=>Math.round(v*SCALE)/SCALE);
const mainBounds=geometry=>{const outer=polygonsOf(geometry).map(polygon=>polygon[0]).sort((a,b)=>area(b)-area(a))[0];return outer?boundsOf(outer):null;};

for(const feature of countries.features)if(/^[A-Z]{2}$/u.test(feature.properties.code))rasterize(feature.geometry,feature.properties.code);
for(const feature of nuts.features)rasterize(feature.geometry,NUTS_TO_ISO[feature.properties.country]??feature.properties.country);
for(const feature of divisions.features)if(/^[A-Z]{2}$/u.test(feature.properties.country)&&!nutsCountries.has(feature.properties.country))
  rasterize(feature.geometry,feature.properties.country);
const mainByCountry=new Map(countries.features.map(f=>[f.properties.code,mainBounds(f.geometry)]));

rmSync(out,{recursive:true,force:true});mkdirSync(join(out,'regions'),{recursive:true});
const header=`// Generated by scripts/administrative-areas/build.mjs from pinned sources; do not edit.\n`;
const json=value=>JSON.stringify(value);
const countryMetadata=countryRecords.filter(c=>regionsByCountry.has(c.id)||[...grid.values()].some(set=>set.has(c.id)))
  .map(({rings,...country})=>({...country,mainBounds:mainByCountry.get(country.id)??country.bounds,hasRegions:regionsByCountry.has(country.id)}));
const cells=Object.fromEntries([...grid].sort((a,b)=>a[0].localeCompare(b[0])).map(([key,set])=>[key,[...set].sort()]));
const loaders=[];
for(const [country,records] of [...regionsByCountry].sort((a,b)=>a[0].localeCompare(b[0]))){
  records.sort((a,b)=>a.id.localeCompare(b.id));
  writeFileSync(join(out,'regions',country+'.js'),header+`export default ${json(records)};\n`);
  loaders.push(`  ${json(country)}:()=>import('./regions/${country}.js').then(module=>module.default),`);
}
writeFileSync(join(out,'index.js'),header+
  `export const GRID_DEGREES=${GRID_DEGREES};\n`+
  `export const COUNTRIES=${json(countryMetadata)};\n`+
  `export const GRID=${json(cells)};\n`+
  `/** Each country's regions load only when a place may lie in it. */\nexport const REGION_LOADERS={\n${loaders.join('\n')}\n};\n`+
  `export const SOURCES=${json(Object.entries(SOURCES).map(([file,s])=>({file,...s})))};\n`+
  `export const ATTRIBUTION=${json([...new Set(Object.values(SOURCES).map(s=>s.attribution))].join(' · '))};\n`);
const sizes={index:readFileSync(join(out,'index.js')).length,...Object.fromEntries(['PT','ES','FR','GB','US','RU','CN','BR','CA','ID']
  .filter(c=>regionsByCountry.has(c)).map(c=>[c,{areas:regionsByCountry.get(c).length,bytes:readFileSync(join(out,'regions',c+'.js')).length}]))};
console.log(JSON.stringify({countries:countryMetadata.length,cells:grid.size,regionCountries:regionsByCountry.size,
  regions:[...regionsByCountry.values()].reduce((n,l)=>n+l.length,0),sizes},null,1));
