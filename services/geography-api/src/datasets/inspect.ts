// One inspection for every supported input: finds the format, reads its structure, coordinate system and extent, and
// reports what could not be determined instead of guessing it.
import {DATASET_CATALOGUE_CONTRACT,DatasetInspectionSchema,coordinateSystemIdentity,projector,resolveCoordinateSystem,type CoordinateSystem,type DatasetFormat,type DatasetInspection} from '@topomare/geography-contracts';
import {InspectionError,type ByteSource} from './byte-source.js';
import {inspectPointCloud,type PointCloudFacts} from './inspect-points.js';
import {inspectAsciiGrid,inspectGeoTiff,type RasterFacts} from './inspect-raster.js';
import {inspectCsv,inspectGeoJson,inspectGeoPackage,inspectGpx,inspectKml,inspectOsmPbf,inspectShapefile,type VectorFacts} from './inspect-vector.js';
import {inspectWfs,inspectWmts,inspectXyz,remoteSource,type RemoteRead} from './remote.js';

type Box=[number,number,number,number];
type Warning=DatasetInspection['warnings'][number];
export interface InspectableFile extends ByteSource{/** Where the bytes are on disk, for formats opened as a database. */path?:string}
export interface InspectionContext{systems?:readonly CoordinateSystem[];/** The region's bounds in longitude and latitude. */region?:Box}

const EXTENSIONS:Record<string,DatasetFormat>={las:'LAS',laz:'LAZ',tif:'GEOTIFF',tiff:'GEOTIFF',asc:'ASCII_GRID',grd:'ASCII_GRID',gpkg:'GEOPACKAGE',shp:'SHAPEFILE',
  geojson:'GEOJSON',json:'GEOJSON',kml:'KML',pbf:'OSM_PBF',csv:'CSV',tsv:'CSV',txt:'CSV',gpx:'GPX'};
const extension=(name:string)=>/\.([A-Za-z0-9]+)$/u.exec(name)?.[1]?.toLowerCase()??'';
const SIDECARS=new Set(['dbf','prj','shx','cpg','qix','sbn','sbx','xml','tfw','aux']);
/** The format a set of files is in, from their names; a `.copc.laz` is COPC and a `.tif` is GeoTIFF until its layout says otherwise. */
export function formatOf(files:readonly {name:string}[]):DatasetFormat|undefined{
  const main=files.filter(file=>!SIDECARS.has(extension(file.name)));
  const formats=new Set(main.map(file=>/\.copc\.laz$/iu.test(file.name)?'COPC':EXTENSIONS[extension(file.name)]));
  return formats.size===1?[...formats][0]:undefined;
}
const union=(a:Box|null,b:Box|null):Box|null=>!a?b:!b?a:[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])];

/** A native extent in longitude and latitude. Edges are sampled, since a projected rectangle is not a geographic one. */
export function geographicExtent(native:Box,system:CoordinateSystem):Box|null{
  const transform=projector(system),steps=8;
  let box:Box|null=null;
  for(let i=0;i<=steps;i++)for(let j=0;j<=steps;j++){
    if(i>0&&i<steps&&j>0&&j<steps)continue;
    const x=native[0]+(native[2]-native[0])*i/steps,y=native[1]+(native[3]-native[1])*j/steps;
    const [lon,lat]=transform.inverse(transform.fromNative([x,y]));
    if(!Number.isFinite(lon)||!Number.isFinite(lat)||Math.abs(lat)>90.000001||Math.abs(lon)>540)return null;
    box=union(box,[lon,lat,lon,lat]);
  }
  return box;
}
function placement(native:Box|null,declared:string|null,context:InspectionContext,warnings:Warning[]){
  const system=declared?resolveCoordinateSystem(declared,context.systems??[]):undefined;
  if(!declared)warnings.push({code:'UNKNOWN_CRS',detail:'The source does not say which coordinate system it uses. It cannot be processed until that is confirmed.'});
  else if(!system)warnings.push({code:'UNRESOLVED_CRS',detail:`${declared} is not a coordinate system this installation can transform. Define it in the regional configuration.`});
  const geographic=native&&system?geographicExtent(native,system):null;
  if(native&&system&&!geographic)warnings.push({code:'OUTSIDE_REGION',detail:`The extent is not a valid position in ${declared}. The declared coordinate system is probably wrong.`});
  if(geographic&&geographic[2]-geographic[0]>180)warnings.push({code:'CROSSES_ANTIMERIDIAN',detail:'The extent spans more than half the globe, which usually means it crosses the 180° meridian.'});
  if(geographic&&context.region){
    const [w,s,e,n]=context.region,outside=geographic[2]<w||geographic[0]>e||geographic[3]<s||geographic[1]>n;
    const inside=geographic[0]>=w&&geographic[2]<=e&&geographic[1]>=s&&geographic[3]<=n;
    if(outside)warnings.push({code:'OUTSIDE_REGION',detail:'Nothing in this source lies inside the region.'});
    else if(!inside)warnings.push({code:'PARTLY_OUTSIDE_REGION',detail:'Part of this source lies outside the region; only the part inside is used.'});
  }
  return {resolved:Boolean(system),geographic};
}
const finish=(inspection:Omit<DatasetInspection,'schemaVersion'|'contract'>)=>DatasetInspectionSchema.parse({schemaVersion:1,contract:DATASET_CATALOGUE_CONTRACT,...inspection});
const sizes=(files:readonly ByteSource[])=>({byteSize:files.reduce((sum,file)=>sum+file.size,0),files:files.slice(0,64).map(file=>({name:file.name.slice(0,400),byteSize:file.size}))});
const EMPTY_STRUCTURE={layers:[],raster:null,points:null,tiles:null};

function fromVector(facts:VectorFacts,files:readonly ByteSource[],context:InspectionContext):DatasetInspection{
  const warnings:Warning[]=[];
  const {resolved,geographic}=placement(facts.bounds,facts.crs,context,warnings);
  if(facts.multipart)warnings.push({code:'MULTIPART_GEOMETRY',detail:'Some features have several parts. Each part is kept with its feature.'});
  if(facts.invalid)warnings.push({code:facts.format==='CSV'?'MISSING_COORDINATES':'INVALID_GEOMETRY',detail:`${facts.invalid} record${facts.invalid===1?' has':'s have'} no usable position and will be left out.`});
  if(facts.layers.some(layer=>layer.geometry.filter(shape=>shape!=='NONE').length>1)&&facts.format!=='OSM_PBF')warnings.push({code:'MIXED_GEOMETRY',detail:'A layer mixes points, lines and areas.'});
  if(facts.format==='CSV'&&!facts.metadata.longitudeColumn)warnings.push({code:'MISSING_COORDINATES',detail:'No longitude and latitude columns were recognised. Choose them when mapping fields.'});
  if(facts.layers.every(layer=>layer.features===0))warnings.push({code:'EMPTY',detail:'The source has no features.'});
  return finish({format:facts.format,...sizes(files),crs:{declared:facts.crs,origin:facts.crsOrigin,resolved,description:facts.crsDescription},vertical:null,
    extent:{native:facts.bounds,geographic},structure:{...EMPTY_STRUCTURE,layers:facts.layers},metadata:facts.metadata,warnings});
}
function fromRasters(all:RasterFacts[],files:readonly ByteSource[],wanted:DatasetFormat,context:InspectionContext):DatasetInspection{
  const first=all[0]!,warnings:Warning[]=[],systems=new Set(all.map(facts=>facts.crs));
  let bounds:Box|null=null;for(const facts of all)bounds=union(bounds,facts.bounds);
  const declared=systems.size===1?first.crs:null;
  if(systems.size>1)warnings.push({code:'UNKNOWN_CRS',detail:'The files use different coordinate systems. Register each system as its own dataset.'});
  const {resolved,geographic}=systems.size>1?{resolved:false,geographic:null}:placement(bounds,declared,context,warnings);
  if(!bounds)warnings.push({code:'UNKNOWN_CRS',detail:'The raster is not georeferenced: it has no pixel size or position.'});
  if(first.bands===1&&first.noData===null)warnings.push({code:'NO_NODATA',detail:'No value is marked as missing data. If the source uses one, state it when mapping.'});
  if(first.bands===1&&!first.verticalUnit)warnings.push({code:'NO_VERTICAL_UNIT',detail:'The source does not say what unit its values are in. Confirm it before using this as elevation.'});
  if(wanted==='COG'&&all.some(facts=>!facts.cloudOptimised))warnings.push({code:'NOT_CLOUD_OPTIMISED',detail:'The file is not internally tiled with overviews, so it cannot be read in parts.'});
  const system=declared?resolveCoordinateSystem(declared,context.systems??[]):undefined;
  if(first.pixelSize&&system&&first.bands===1){
    const metres=system.method==='GEOGRAPHIC'?first.pixelSize[0]*111_320:first.pixelSize[0]*(projector(system).fromNative([1,0])[0]-projector(system).fromNative([0,0])[0]);
    if(metres>10)warnings.push({code:'COARSE_RESOLUTION',detail:`Cells are about ${Math.round(metres)} m. This is context for terrain, not a source for finding individual objects.`});
  }
  return finish({format:all.every(facts=>facts.cloudOptimised)&&first.format!=='ASCII_GRID'?'COG':first.format==='ASCII_GRID'?'ASCII_GRID':'GEOTIFF',...sizes(files),
    crs:{declared,origin:declared?'FILE':'NONE',resolved,description:first.crsDescription},
    vertical:first.bands===1?{unit:first.verticalUnit??'UNKNOWN',datum:null,system:null}:null,extent:{native:bounds,geographic},
    structure:{...EMPTY_STRUCTURE,raster:{width:first.width,height:first.height,bands:first.bands,sampleType:first.sampleType,tiled:first.tiled,overviews:first.overviews,
      noData:first.noData,pixelSize:first.pixelSize}},metadata:{...first.metadata,...(all.length>1?{files:String(all.length)}:{})},warnings});
}
function fromPoints(all:PointCloudFacts[],files:readonly ByteSource[],context:InspectionContext):DatasetInspection{
  const first=all[0]!,warnings:Warning[]=[],systems=new Set(all.map(facts=>facts.crs));
  let bounds:Box|null=null,count=0;const classes=new Map<number,number>();
  for(const facts of all){bounds=union(bounds,facts.bounds);count+=facts.count;for(const entry of facts.classes)classes.set(entry.code,(classes.get(entry.code)??0)+entry.count);}
  const declared=systems.size===1?first.crs:null;
  if(systems.size>1)warnings.push({code:'UNKNOWN_CRS',detail:'The files use different coordinate systems. Register each system as its own dataset.'});
  const {resolved,geographic}=systems.size>1?{resolved:false,geographic:null}:placement(bounds,declared,context,warnings);
  const compressed=all.some(facts=>facts.compressed);
  if(compressed&&!classes.size)warnings.push({code:'COMPRESSED_POINTS',detail:'The points are compressed, so their classifications were not sampled here. They are read when the dataset is processed.'});
  else if(classes.size&&!classes.has(2))warnings.push({code:'UNCLASSIFIED_POINTS',detail:'No points are classified as ground (class 2). Terrain detectors need ground points or a different ground class.'});
  if(!first.verticalUnit)warnings.push({code:'NO_VERTICAL_UNIT',detail:'The source does not say what unit its heights are in. Confirm it before processing.'});
  if(!count)warnings.push({code:'EMPTY',detail:'The source has no points.'});
  const system=declared?resolveCoordinateSystem(declared,context.systems??[]):undefined;
  let density:number|null=null;
  if(bounds&&system&&system.method!=='GEOGRAPHIC'&&count){
    const transform=projector(system),[x0,y0]=transform.fromNative([bounds[0],bounds[1]]),[x1,y1]=transform.fromNative([bounds[2],bounds[3]]),area=(x1-x0)*(y1-y0);
    if(area>0)density=Math.round(count/area*100)/100;
  }
  const metadata:Record<string,string>={software:first.software,...(first.created?{created:first.created}:{}),...(all.length>1?{files:String(all.length)}:{}),
    heights:`${Math.min(...all.map(facts=>facts.heights[0]))} to ${Math.max(...all.map(facts=>facts.heights[1]))}`};
  return finish({format:all.every(facts=>facts.copc)?'COPC':compressed?'LAZ':'LAS',...sizes(files),crs:{declared,origin:declared?'FILE':'NONE',resolved,description:first.crsDescription},
    vertical:{unit:first.verticalUnit??'UNKNOWN',datum:null,system:null},extent:{native:bounds,geographic},
    structure:{...EMPTY_STRUCTURE,points:{count,version:first.version,pointFormat:first.pointFormat,compressed,copc:all.every(facts=>facts.copc),
      classes:[...classes].map(([code,count])=>({code,count})).sort((a,b)=>a.code-b.code),classesSampled:all.some(facts=>facts.classesSampled)||all.length>4,densityPerSquareMetre:density}},metadata,warnings});
}

const HEADER_FILES=5000;
export interface Footprint{name:string;geographic:Box|null}
/** Inspect local files: one dataset, possibly of many tiles or with sidecar files. */
export async function inspectFiles(files:readonly InspectableFile[],context:InspectionContext={},wanted?:DatasetFormat):Promise<DatasetInspection>{
  return (await inspectWithFootprints(files,context,wanted)).inspection;
}
/** The inspection, and for tiled sources where each file's data lies, so the files a piece of ground needs can be found. */
export async function inspectWithFootprints(files:readonly InspectableFile[],context:InspectionContext={},wanted?:DatasetFormat):Promise<{inspection:DatasetInspection;footprints:Footprint[]}>{
  const footprints:Footprint[]=[];
  const place=(name:string,native:Box|null,declared:string|null)=>{
    const system=declared?resolveCoordinateSystem(declared,context.systems??[]):undefined;
    footprints.push({name,geographic:native&&system?geographicExtent(native,system):null});
  };
  return {inspection:await inspectEach(files,context,wanted,place),footprints};
}
async function inspectEach(files:readonly InspectableFile[],context:InspectionContext,wanted:DatasetFormat|undefined,place:(name:string,native:Box|null,declared:string|null)=>void):Promise<DatasetInspection>{
  if(!files.length)throw new InspectionError('invalid','There is nothing to inspect');
  const format=wanted&&wanted!=='PROVIDER'?wanted:formatOf(files);
  if(!format)throw new InspectionError('unsupported','The files are not in one supported format. Supported: LAS, LAZ, COPC, GeoTIFF, COG, ASCII Grid, GeoPackage, Shapefile, GeoJSON, KML, OSM PBF, CSV and GPX.');
  const main=files.filter(file=>!SIDECARS.has(extension(file.name))),single=()=>{
    if(main.length!==1)throw new InspectionError('invalid',`A ${format} dataset is one file; ${main.length} were given`);return main[0]!;};
  switch(format){
    case 'LAS':case 'LAZ':case 'COPC':{
      const facts:PointCloudFacts[]=[];
      for(const [index,file] of main.slice(0,HEADER_FILES).entries()){const cloud=await inspectPointCloud(file,index<4);facts.push(cloud);place(file.name,cloud.bounds,cloud.crs);}
      const inspection=fromPoints(facts,main,context);
      if(main.length>HEADER_FILES)inspection.warnings.push({code:'TRUNCATED_SAMPLE',detail:`Only the first ${HEADER_FILES} of ${main.length} files were read.`});
      return inspection;
    }
    case 'GEOTIFF':case 'COG':{
      const facts:RasterFacts[]=[];for(const file of main.slice(0,HEADER_FILES)){const raster=await inspectGeoTiff(file);facts.push(raster);place(file.name,raster.bounds,raster.crs);}
      return fromRasters(facts,main,format,context);
    }
    case 'ASCII_GRID':{
      const facts:RasterFacts[]=[];
      for(const file of main.slice(0,HEADER_FILES)){
        const grid=await inspectAsciiGrid(file),prj=files.find(other=>other.name.toLowerCase()===file.name.replace(/\.[^.]+$/u,'.prj').toLowerCase());
        if(prj){const wkt=new TextDecoder().decode(await prj.read(0,65536));grid.crs=coordinateSystemIdentity(wkt)??null;grid.crsDescription=wkt.slice(0,2000);}
        facts.push(grid);place(file.name,grid.bounds,grid.crs);
      }
      return fromRasters(facts,main,format,context);
    }
    case 'GEOJSON':return fromVector(await inspectGeoJson(single()),files,context);
    case 'KML':return fromVector(await inspectKml(single()),files,context);
    case 'GPX':return fromVector(await inspectGpx(single()),files,context);
    case 'CSV':return fromVector(await inspectCsv(single()),files,context);
    case 'OSM_PBF':return fromVector(await inspectOsmPbf(single()),files,context);
    case 'GEOPACKAGE':{const file=single();if(!file.path)throw new InspectionError('unsupported','A GeoPackage is inspected from a stored file');return fromVector(await inspectGeoPackage(file.path,file.name),files,context);}
    case 'SHAPEFILE':{
      const shp=single(),stem=shp.name.replace(/\.shp$/iu,'').toLowerCase(),part=(kind:string)=>files.find(file=>file.name.toLowerCase()===stem+'.'+kind);
      const dbf=part('dbf'),prj=part('prj'),cpg=part('cpg');
      return fromVector(await inspectShapefile(shp,{...(dbf?{dbf}:{}),...(prj?{prj}:{}),...(cpg?{cpg}:{})}),files,context);
    }
    default:throw new InspectionError('unsupported',`${format} is a remote service, not a file`);
  }
}

/** Inspect an authorised remote service or remote cloud-optimised file. */
export async function inspectRemote(format:DatasetFormat,url:string,layer:string|undefined,read:RemoteRead,signal:AbortSignal,context:InspectionContext={}):Promise<DatasetInspection>{
  const warnings:Warning[]=[];
  if(format==='COG'){
    const source=await remoteSource(new URL(url),read,signal),inspection=fromRasters([await inspectGeoTiff(source)],[source],'COG',context);
    return inspection;
  }
  if(format==='WMTS'||format==='XYZ'){
    const facts=format==='WMTS'?await inspectWmts(url,layer,read,signal):await inspectXyz(url,read,signal);
    const geographic=facts.bounds;
    if(geographic&&context.region&&(geographic[2]<context.region[0]||geographic[0]>context.region[2]||geographic[3]<context.region[1]||geographic[1]>context.region[3]))
      warnings.push({code:'OUTSIDE_REGION',detail:'The service does not cover the region.'});
    return finish({format,byteSize:null,files:[],crs:{declared:facts.crs,origin:facts.crs?'SERVICE':'NONE',resolved:Boolean(facts.crs&&resolveCoordinateSystem(facts.crs,context.systems??[])),description:facts.tileMatrixSets[0]??null},
      vertical:null,extent:{native:null,geographic},structure:{...EMPTY_STRUCTURE,tiles:{template:facts.template,minZoom:facts.minZoom,maxZoom:facts.maxZoom,tileMatrixSets:facts.tileMatrixSets,formats:facts.formats}},
      metadata:{...(facts.title?{title:facts.title}:{}),...(facts.layers.length?{layers:facts.layers.slice(0,40).join(', ').slice(0,2000)}:{})},warnings});
  }
  if(format==='WFS'){
    const facts=await inspectWfs(url,layer,read,signal);
    if(!facts.crs)warnings.push({code:'UNKNOWN_CRS',detail:'The service does not name a coordinate system this installation recognises.'});
    else if(!resolveCoordinateSystem(facts.crs,context.systems??[]))warnings.push({code:'UNRESOLVED_CRS',detail:`${facts.crs} is not a coordinate system this installation can transform.`});
    return finish({format,byteSize:null,files:[],crs:{declared:facts.crs,origin:facts.crs?'SERVICE':'NONE',resolved:Boolean(facts.crs&&resolveCoordinateSystem(facts.crs,context.systems??[])),description:null},
      vertical:null,extent:{native:null,geographic:facts.bounds},structure:{...EMPTY_STRUCTURE,layers:facts.layers},
      metadata:{...(facts.title?{title:facts.title}:{}),...(facts.version?{version:facts.version}:{})},warnings});
  }
  throw new InspectionError('unsupported',`${format} is installed from a file`);
}
