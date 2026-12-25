import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {describe,expect,it} from 'vitest';
import {RegionalConfigurationSchema,DatasetDeclarationSchema,processingEligibility,datasetCapabilities,classifyFeature,DATASET_FORMATS} from '../src/dataset-catalogue.js';
import {projector,resolveCoordinateSystem} from '../src/coordinate-systems.js';
import {cellAt,cellsCovering} from '../src/processing-grid.js';

const root=join(import.meta.dirname,'../../../data/regions');
const regions=readdirSync(root).filter(name=>name.endsWith('.json')).map(name=>RegionalConfigurationSchema.parse(JSON.parse(readFileSync(join(root,name),'utf8'))));
const region=(id:string)=>regions.find(entry=>entry.id===id)!;

describe('shipped regional configurations',()=>{
  it('ships Portugal, the Spain fixture and a synthetic southern region, each valid on its own',()=>{
    expect(regions.map(entry=>entry.id).sort()).toEqual(['fixture-austral','fixture-spain','portugal']);
    for(const entry of regions){
      const system=resolveCoordinateSystem(entry.grid.crs,entry.coordinateSystems)!;
      expect(['TRANSVERSE_MERCATOR','LAMBERT_CONFORMAL_CONIC_2SP'],entry.id).toContain(system.method);
      // The grid is where the region is: its centre falls in a cell, and the region is a finite number of cells.
      const [[ring]]=entry.coverage.coordinates as [[number,number][][]][];
      const centre:[number,number]=[(ring![0]![0]+ring![2]![0])/2,(ring![0]![1]+ring![2]![1])/2];
      const cell=cellAt(entry.grid,projector(system),centre);
      expect(Number.isInteger(cell.x)&&Number.isInteger(cell.y)).toBe(true);
    }
  });
  it('keeps what used to be written into the code as Portugal configuration',()=>{
    const portugal=region('portugal');
    expect(portugal.grid).toMatchObject({crs:'EPSG:3763',cellSizeMetres:512});
    expect(portugal.providers.map(provider=>provider.key)).toEqual(['dgt-lidar','dgt-orthophotos','lneg-geology','espeleopt-caves','osm-features']);
    expect(portugal.datasets.every(dataset=>dataset.format==='PROVIDER')).toBe(true);
    const osm=portugal.datasets.find(dataset=>dataset.key==='osm-rock-features')!;
    expect(classifyFeature(osm.mapping,{natural:'cliff'})).toEqual({class:'CLIFF'});
    expect(classifyFeature(osm.mapping,{natural:'wood'})).toEqual({class:'CONTEXT'});
    // Imagery is for looking at; nothing detects from it.
    expect(processingEligibility(portugal.datasets.find(dataset=>dataset.kind==='IMAGERY')!)).toEqual({eligible:false,reasons:['VISUAL_ONLY']});
    expect(processingEligibility(portugal.datasets.find(dataset=>dataset.key==='dgt-lidar-points')!).eligible).toBe(true);
  });
  it('uses other projections, units and a region-defined coordinate system outside Portugal',()=>{
    const spain=region('fixture-spain'),austral=region('fixture-austral');
    expect(spain.grid.crs).toBe('EPSG:25830');
    expect(resolveCoordinateSystem(austral.grid.crs)!.method).toBe('LAMBERT_CONFORMAL_CONIC_2SP');
    const feet=austral.datasets.find(dataset=>dataset.key==='austral-elevation')!;
    expect(feet.vertical?.unit).toBe('foot');
    // The dataset's system exists only in this region's configuration.
    expect(resolveCoordinateSystem(feet.crs!)).toBeUndefined();
    expect(processingEligibility(feet).reasons).toEqual(['UNRESOLVED_CRS']);
    expect(processingEligibility(feet,austral.coordinateSystems)).toEqual({eligible:true,reasons:[]});
    // A square kilometre of each region is a handful of its own cells.
    for(const [entry,west,south] of [[spain,-3.5,39.5],[austral,146.5,-42]] as const){
      const system=resolveCoordinateSystem(entry.grid.crs,entry.coordinateSystems)!;
      const area=[[[[west,south],[west+0.0117,south],[west+0.0117,south+0.009],[west,south+0.009],[west,south]]]] as [number,number][][][];
      const count=cellsCovering(entry.grid,projector(system),area).cells.length;
      expect(count,entry.id).toBeGreaterThanOrEqual(4);expect(count,entry.id).toBeLessThanOrEqual(25);
    }
  });
});

describe('dataset declarations',()=>{
  const base={key:'local-dem',title:'Local elevation',kind:'ELEVATION',format:'GEOTIFF',access:{type:'UPLOAD',uploadId:'6f1d2a6e-0f1c-4d0e-9a3b-2f8b8f4f7a11'},
    crs:'EPSG:25830',vertical:{unit:'metre',datum:null},resolutionMetres:2,
    rights:{licence:'CC BY 4.0',attribution:'Survey office',processingAllowed:true,offlineAllowed:true,redistributionAllowed:true}};
  it('accepts every format the plan lists for each kind and nothing else',()=>{
    expect(DATASET_FORMATS).toMatchObject({POINT_CLOUD:['LAS','LAZ','COPC','PROVIDER'],ELEVATION:['GEOTIFF','COG','ASCII_GRID','PROVIDER'],
      IMAGERY:['GEOTIFF','COG','XYZ','WMTS','PROVIDER'],GEOLOGY:['GEOPACKAGE','SHAPEFILE','GEOJSON','WFS','PROVIDER'],
      FEATURES:['GEOJSON','KML','GEOPACKAGE','OSM_PBF','PROVIDER'],LEADS:['CSV','GPX','GEOJSON','PROVIDER']});
    expect(DatasetDeclarationSchema.safeParse(base).success).toBe(true);
    expect(DatasetDeclarationSchema.safeParse({...base,format:'LAS'}).success).toBe(false);
    expect(DatasetDeclarationSchema.safeParse({...base,kind:'IMAGERY',format:'WMTS'}).success).toBe(false);
    expect(DatasetDeclarationSchema.safeParse({...base,kind:'IMAGERY',format:'WMTS',access:{type:'REMOTE',url:'https://tiles.example/wmts'}}).success).toBe(true);
    expect(DatasetDeclarationSchema.safeParse({...base,access:{type:'REMOTE',url:'http://tiles.example/dem.tif'}}).success).toBe(false);
    for(const path of ['../secret.tif','/etc/passwd','a/../../b.tif','a\\b.tif'])
      expect(DatasetDeclarationSchema.safeParse({...base,access:{type:'MOUNT',mountId:'survey',path}}).success,path).toBe(false);
    expect(DatasetDeclarationSchema.safeParse({...base,access:{type:'MOUNT',mountId:'survey',path:'2024/north/dem.tif'}}).success).toBe(true);
  });
  it('never processes what it cannot place, measure or lawfully use',()=>{
    const parsed=(change:object)=>DatasetDeclarationSchema.parse({...base,...change});
    expect(processingEligibility(parsed({}))).toEqual({eligible:true,reasons:[]});
    expect(processingEligibility(parsed({crs:null})).reasons).toEqual(['UNRESOLVED_CRS']);
    expect(processingEligibility(parsed({crs:'EPSG:999999'})).reasons).toEqual(['UNRESOLVED_CRS']);
    expect(processingEligibility(parsed({vertical:{unit:'UNKNOWN',datum:null}})).reasons).toEqual(['UNKNOWN_VERTICAL_UNIT']);
    expect(processingEligibility(parsed({vertical:null,resolutionMetres:null})).reasons).toEqual(['UNKNOWN_VERTICAL_UNIT','NO_RESOLUTION']);
    expect(processingEligibility(parsed({rights:{...base.rights,processingAllowed:false}})).reasons).toEqual(['PROCESSING_NOT_LICENSED']);
  });
  it('derives capabilities from what is actually inside',()=>{
    const cloud=DatasetDeclarationSchema.parse({...base,kind:'POINT_CLOUD',format:'LAZ'});
    const points=(classes:{code:number;count:number}[])=>({structure:{layers:[],raster:null,tiles:null,points:{count:10,version:'1.4',pointFormat:6,compressed:true,copc:false,classes,classesSampled:true,densityPerSquareMetre:4}}});
    expect(datasetCapabilities(cloud,points([{code:2,count:6},{code:5,count:4}]))).toEqual(['POINT_CLOUD','GROUND_CLASSIFICATION']);
    expect(datasetCapabilities(cloud,points([{code:1,count:10}]))).toEqual(['POINT_CLOUD']);
    const features=DatasetDeclarationSchema.parse({...base,kind:'FEATURES',format:'GEOJSON',crs:'EPSG:4326',vertical:null});
    expect(datasetCapabilities(features,{structure:{layers:[{name:'rock',geometry:['POINT','AREA'],features:3,fields:[]}],raster:null,points:null,tiles:null}})).toEqual(['POINT_FEATURES','AREA_FEATURES']);
  });
});
