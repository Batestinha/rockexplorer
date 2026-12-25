import {randomUUID,createHash} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {gzipSync} from 'node:zlib';
import {join,resolve} from 'node:path';
import pg from 'pg';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {RegionalConfigurationSchema,cellKey,cellOf,projector,resolveCoordinateSystem} from '@topomare/geography-contracts';
import {ConfigurationSchema} from '../src/configuration.js';
import {CatalogueError,DatasetCatalogueService} from '../src/dataset-catalogue-service.js';
import {inProcessTasks,isolatedTasks} from '../src/datasets/tasks.js';
import type {RemoteRead} from '../src/datasets/remote.js';
import {migrate} from '../src/migrate.js';
import {buildServer} from '../src/server.js';
import {las,shapefile,text} from './dataset-fixtures.js';
import {AUSTRAL_ZONE,terrain,writeRegionFixtures} from './region-fixtures.js';

const url=process.env.GEOGRAPHY_TEST_DATABASE_URL;
const regionFile=(name:string)=>JSON.parse(readFileSync(resolve(import.meta.dirname,'../../../data/regions',name+'.json'),'utf8')) as Record<string,unknown>;
const actor='7b0e1f0a-3c1d-4a56-9d6c-0d2a5c1f9e10';
const rights={licence:'Fixture',attribution:'Fixture',sourceUrl:null,processingAllowed:true,offlineAllowed:true,redistributionAllowed:true};
const refusal=async(work:Promise<unknown>)=>{try{await work;}catch(error){if(error instanceof CatalogueError)return {code:error.code,status:error.status,detail:error.detail};throw error;}throw Error('Expected a refusal');};

describe.skipIf(!url)('dataset catalogue',()=>{
  const database='catalogue_it_'+randomUUID().replaceAll('-','');
  let pool:pg.Pool,admin:pg.Pool,root:string,mount:string,uploads:string,service:DatasetCatalogueService,spainOrigin:[number,number];
  const remoteRoutes:Record<string,(url:URL)=>{status?:number;body:string|Uint8Array}>={};
  const remote:RemoteRead=async url=>{
    const route=remoteRoutes[url.origin+url.pathname];
    if(!route)return {status:404,type:'',bytes:new Uint8Array(),total:null};
    const answer=route(url),bytes=typeof answer.body==='string'?text(answer.body):answer.body;
    return {status:answer.status??200,type:'',bytes,total:bytes.byteLength};
  };
  beforeAll(async()=>{
    admin=new pg.Pool({connectionString:url!});await admin.query(`CREATE DATABASE "${database}"`);
    const connection=new URL(url!);connection.pathname='/'+database;pool=new pg.Pool({connectionString:connection.href,max:6});
    await migrate(pool,resolve(import.meta.dirname,'../../../db/migrations'));
    root=mkdtempSync(join(tmpdir(),'rx-catalogue-'));mount=join(root,'mount');uploads=join(root,'uploads');mkdirSync(mount);
    spainOrigin=writeRegionFixtures(mount).spainOrigin;
    service=new DatasetCatalogueService(pool,{uploadRoot:uploads,mounts:{fixtures:mount},uploadBytes:64*1024*1024,groupBytes:128*1024*1024,featureLimit:50_000},inProcessTasks,remote);
  },120_000);
  afterAll(async()=>{await pool?.end();if(admin){await admin.query(`DROP DATABASE IF EXISTS "${database}"`);await admin.end();}if(root)rmSync(root,{recursive:true,force:true});});
  const upload=async(group:string,name:string,bytes:Uint8Array,service_=service)=>service_.storeUpload(group,name,0,true,bytes,actor);
  const count=async(sql:string,values:unknown[]=[])=>Number((await pool.query<{n:string}>(sql,values)).rows[0]!.n);

  it('starts empty and installs Portugal from configuration alone, with its existing integrations as providers',async()=>{
    expect((await service.regions()).regions).toEqual([]);
    const mutation=randomUUID(),installed=await service.installRegion(regionFile('portugal'),actor,mutation);
    expect(installed).toMatchObject({regionId:'portugal',activated:true});
    expect((installed as {datasets:{key:string;status:string}[]}).datasets.map(dataset=>[dataset.key,dataset.status])).toEqual([['dgt-lidar-points','CREATED'],['dgt-orthophotos','CREATED'],
      ['lneg-geology-units','CREATED'],['espeleopt-caves','CREATED'],['osm-rock-features','CREATED']]);
    // The same request again changes nothing, and neither does the same configuration under a new request.
    expect(await service.installRegion(regionFile('portugal'),actor,mutation)).toMatchObject({activated:false,datasets:[{status:'UNCHANGED'},{status:'UNCHANGED'},{status:'UNCHANGED'},{status:'UNCHANGED'},{status:'UNCHANGED'}]});
    expect(await service.installRegion(regionFile('portugal'),actor,randomUUID())).toMatchObject({activated:false});
    expect(await count('SELECT count(*) n FROM rockexplorer.catalogue_editions')).toBe(5);expect(await count('SELECT count(*) n FROM rockexplorer.regional_activations')).toBe(1);
    // A revision is immutable.
    const changed={...regionFile('portugal'),title:'Portugal, edited'};
    expect(await refusal(service.installRegion(changed,actor,randomUUID()))).toMatchObject({code:'region_revision_reused',status:409});
    const {regions,detectors}=await service.regions();
    expect(regions[0]).toMatchObject({id:'portugal',state:'ACTIVE',datasets:5,grid:{crs:'EPSG:3763',cellSizeMetres:512}});
    expect(detectors.map(entry=>entry.key)).toEqual(['lidar-objects','elevation-escarpments','terrain-morphology','exposed-rock','geology-interpretation','feature-import','manual-reports']);
    const listed=(await service.datasets('portugal')).datasets;
    expect(listed.find(dataset=>dataset.key==='dgt-lidar-points')).toMatchObject({kind:'POINT_CLOUD',state:'ACTIVE',detectors:['elevation-escarpments','lidar-objects','terrain-morphology'],
      edition:{sequence:1,processing:{eligible:true,reasons:[]},source:'provider:dgt-lidar'}});
    expect(listed.find(dataset=>dataset.key==='dgt-orthophotos')!.edition!.processing).toEqual({eligible:false,reasons:['VISUAL_ONLY']});
  });

  it('installs the Spain fixture beside it: other projection, real files, features placed and classified',async()=>{
    const installed=await service.installRegion(regionFile('fixture-spain'),actor,randomUUID()) as {datasets:{key:string;status:string;reason?:string}[]};
    expect(installed.datasets).toMatchObject([{key:'spain-points',status:'CREATED'},{key:'spain-elevation',status:'CREATED'},{key:'spain-geology',status:'CREATED'},{key:'spain-features',status:'CREATED'},{key:'spain-leads',status:'CREATED'}]);
    const datasets=(await service.datasets('fixture-spain')).datasets,by=(key:string)=>datasets.find(dataset=>dataset.key===key)!;
    expect(by('spain-points').edition).toMatchObject({format:'LAS',crs:'EPSG:25830',capabilities:['POINT_CLOUD','GROUND_CLASSIFICATION'],processing:{eligible:true},files:1});
    expect(by('spain-elevation').edition).toMatchObject({format:'GEOTIFF',resolutionMetres:2,capabilities:['ELEVATION'],processing:{eligible:true}});
    expect(by('spain-geology').edition).toMatchObject({features:3,capabilities:['GEOLOGY_UNITS','AREA_FEATURES']});
    expect(by('spain-features').edition!.features).toBe(3);expect(by('spain-leads').edition!.features).toBe(2);
    const classes=(await pool.query<{key:string;class:string;suitability:string|null;name:string|null;source_key:string;kind:string}>(`SELECT dataset.key,feature.class,feature.suitability,feature.name,feature.source_key,GeometryType(feature.geometry) kind
      FROM rockexplorer.catalogue_features feature JOIN rockexplorer.catalogue_editions edition ON edition.id=feature.edition_id JOIN rockexplorer.catalogue_datasets dataset ON dataset.id=edition.dataset_id
      WHERE dataset.region_id='fixture-spain' ORDER BY dataset.key,feature.ordinal`)).rows;
    expect(classes.filter(row=>row.key==='spain-geology').map(row=>[row.source_key,row.class,row.suitability,row.kind])).toEqual([['G1','GEOLOGY_UNIT','FAVOURABLE','POLYGON'],['G2','GEOLOGY_UNIT','UNFAVOURABLE','POLYGON'],['G3','GEOLOGY_UNIT','FAVOURABLE','MULTIPOLYGON']]);
    expect(classes.filter(row=>row.key==='spain-features').map(row=>[row.source_key,row.class,row.kind])).toEqual([['cueva-1','CAVE','POINT'],['pared-1','CLIFF','LINESTRING'],['prado-1','CONTEXT','POLYGON']]);
    expect(classes.filter(row=>row.key==='spain-leads').map(row=>[row.source_key,row.class,row.name])).toEqual([['L1','BOULDER','Bloque del collado'],['L2','BOULDER','Bloque "El Yunque"']]);
    // Projected features are where they should be on the ground: the lead at 120 m east, 90 m north of the fixture origin.
    const utm=projector(resolveCoordinateSystem('EPSG:25830')!),expected=utm.inverse([spainOrigin[0]+120,spainOrigin[1]+90]);
    const lead=(await pool.query<{x:number;y:number}>("SELECT ST_X(geometry) x,ST_Y(geometry) y FROM rockexplorer.catalogue_features WHERE source_key='L1'")).rows[0]!;
    expect(lead.x).toBeCloseTo(expected[0],6);expect(lead.y).toBeCloseTo(expected[1],6);
    // Coverage is the ground the files cover, inside the region; each file has a footprint.
    const coverage=await service.coverage('fixture-spain'),elevation=coverage.features.find(feature=>feature.properties.key==='spain-elevation')!;
    expect(coverage.features).toHaveLength(5);
    const area=(await pool.query<{square_metres:number;inside:boolean}>(`SELECT ST_Area(edition.coverage::geography) square_metres,ST_CoveredBy(edition.coverage,region.coverage) inside
      FROM rockexplorer.catalogue_editions edition,rockexplorer.active_regions region WHERE edition.id=$1 AND region.region_id='fixture-spain'`,[by('spain-elevation').edition!.editionId])).rows[0]!;
    expect(area.inside).toBe(true);expect(area.square_metres/160_000).toBeCloseTo(1,1);expect(elevation.properties.processingEligible).toBe(true);
    expect(await count('SELECT count(*) n FROM rockexplorer.catalogue_edition_files WHERE footprint IS NOT NULL')).toBe(2);
    expect((await service.regions()).regions.map(region=>region.id)).toEqual(['fixture-spain','portugal']);
  });

  it('installs a synthetic region in the other hemisphere: its own coordinate system, feet, and coarse data kept away from fine detectors',async()=>{
    const installed=await service.installRegion(regionFile('fixture-austral'),actor,randomUUID()) as {datasets:{key:string;status:string;reason?:string}[]};
    expect(installed.datasets).toMatchObject([{key:'austral-elevation',status:'CREATED'},{key:'austral-coarse-elevation',status:'CREATED'},{key:'austral-features',status:'CREATED'},{key:'austral-tracks',status:'CREATED'}]);
    const datasets=(await service.datasets('fixture-austral')).datasets,by=(key:string)=>datasets.find(dataset=>dataset.key===key)!;
    expect(by('austral-elevation').edition).toMatchObject({format:'ASCII_GRID',crs:'REGION:fixture-zone-55',vertical:{unit:'foot'},processing:{eligible:true,reasons:[]}});
    const detail=await service.dataset(by('austral-elevation').id);
    expect(detail.editions[0]!.transformations.map(step=>step.step)).toEqual(['INSPECTED','UNITS_CONVERTED','VALIDATED']);
    // What may read the edition in use is stated with the dataset. A coarse model is elevation too, and still does not qualify.
    const allowed=(dataset:{eligibility:{key:string;eligible:boolean;reason:string|null}[]})=>Object.fromEntries(dataset.eligibility.map(entry=>[entry.key,entry.eligible?'ELIGIBLE':entry.reason]));
    expect(allowed(detail)).toEqual({'lidar-objects':'NOT_CONFIGURED_FOR_REGION','elevation-escarpments':'ELIGIBLE','terrain-morphology':'TOO_COARSE','exposed-rock':'ELIGIBLE',
      'geology-interpretation':'MISSING_CAPABILITY','feature-import':'MISSING_CAPABILITY'});
    expect(allowed(await service.dataset(by('austral-coarse-elevation').id))).toMatchObject({'elevation-escarpments':'TOO_COARSE','terrain-morphology':'TOO_COARSE','exposed-rock':'TOO_COARSE'});
    expect(detail.eligibility.find(entry=>entry.key==='elevation-escarpments')).toMatchObject({selected:true});
    const where=(await pool.query<{x:number;y:number}>('SELECT ST_X(ST_Centroid(coverage)) x,ST_Y(ST_Centroid(coverage)) y FROM rockexplorer.catalogue_editions WHERE id=$1',[by('austral-elevation').edition!.editionId])).rows[0]!;
    expect(where.x).toBeCloseTo(146.5,1);expect(where.y).toBeCloseTo(-42,1);
    // Three of four features are inside the region; the national Lambert coordinates were transformed, and the GPX track was not imported.
    expect(by('austral-features').edition!.features).toBe(3);expect(by('austral-tracks').edition!.features).toBe(2);
    const tor=(await pool.query<{x:number;y:number;class:string}>("SELECT ST_X(geometry) x,ST_Y(geometry) y,class FROM rockexplorer.catalogue_features WHERE source_key='T1'")).rows[0]!;
    expect(tor.x).toBeCloseTo(146.502,5);expect(tor.y).toBeCloseTo(-41.998,5);expect(tor.class).toBe('ROCK_OUTCROP');
    expect(await count("SELECT count(*) n FROM rockexplorer.catalogue_features feature JOIN rockexplorer.catalogue_editions edition ON edition.id=feature.edition_id WHERE edition.dataset_id=$1 AND GeometryType(feature.geometry)<>'POINT'",[by('austral-tracks').id])).toBe(0);
    // The 30 m model is elevation, and is processable, but no fine-grained detector may be switched on for it.
    const coarse=by('austral-coarse-elevation');
    expect(coarse.edition).toMatchObject({resolutionMetres:30,capabilities:['ELEVATION'],processing:{eligible:true}});
    for(const key of ['elevation-escarpments','terrain-morphology','exposed-rock'])
      expect(await refusal(service.change(coarse.id,coarse.revision,{action:'DETECTORS',detectors:[key]},randomUUID(),actor))).toMatchObject({code:'detector_ineligible',detail:expect.stringContaining('coarser')});
    expect(await refusal(service.change(coarse.id,coarse.revision,{action:'DETECTORS',detectors:['lidar-objects']},randomUUID(),actor))).toMatchObject({code:'detector_ineligible'});
    // This region has no point clouds and does not switch object detection on at all.
    const fine=by('austral-elevation');
    expect(await refusal(service.change(fine.id,fine.revision,{action:'DETECTORS',detectors:['lidar-objects']},randomUUID(),actor))).toMatchObject({code:'detector_ineligible',detail:expect.stringContaining('not configured')});
    // Where it is switched on, a fine elevation model still does not qualify for it: object detection needs a point cloud.
    const spanish=(await service.datasets('fixture-spain')).datasets.find(dataset=>dataset.key==='spain-elevation')!;
    expect(await refusal(service.change(spanish.id,spanish.revision,{action:'DETECTORS',detectors:['lidar-objects']},randomUUID(),actor))).toMatchObject({code:'detector_ineligible',detail:expect.stringContaining('kind of data')});
    expect((await service.change(fine.id,fine.revision,{action:'DETECTORS',detectors:['elevation-escarpments']},randomUUID(),actor)).detectors).toEqual(['elevation-escarpments']);
  });

  it('gives each processing cell its elevation on the region’s own grid, in metres, and a vector edition its features',async()=>{
    const floats=(window:{values:string})=>{const bytes=Buffer.from(window.values,'base64');return Float32Array.from({length:bytes.length/4},(_,index)=>bytes.readFloatLE(index*4));};
    // Spain: the model is already on the grid's projection. The cells are the grid's, in a stable order, each naming what a job would read.
    const spain=(await service.datasets('fixture-spain')).datasets,elevation=spain.find(dataset=>dataset.key==='spain-elevation')!.edition!.editionId;
    const cells=await service.editionCells(elevation);
    expect(cells).toMatchObject({contract:'topomare.geography.processing-cells.v1',regionId:'fixture-spain',grid:{crs:'EPSG:25830',cellSizeMetres:500,overlapMetres:25},truncated:false,next:null});
    expect(cells.total).toBe(cells.cells.length);expect(cells.total).toBeGreaterThanOrEqual(1);expect(cells.total).toBeLessThanOrEqual(4);
    expect(await service.editionCells(elevation)).toEqual(cells);
    const owner=cellOf(cells.grid,[spainOrigin[0]+100,spainOrigin[1]+100]),key=cellKey(owner);
    expect(cells.cells.map(cell=>cell.key)).toContain(key);
    expect((await service.editionCells(elevation,0,1)).cells).toEqual(cells.cells.slice(0,1));
    const window=await service.editionElevation(elevation,key,2),values=floats(window);
    expect(window).toMatchObject({contract:'topomare.geography.elevation-window.v1',crs:'EPSG:25830',width:275,height:275,unit:'metre',resolutionMetres:2,files:[{name:'elevation.tif'}]});
    expect(window.bounds).toEqual([owner.x*500-25,owner.y*500-25,owner.x*500+525,owner.y*500+525]);
    const at=(x:number,y:number)=>values[Math.floor((window.bounds[3]-(spainOrigin[1]+y))/2)*275+Math.floor((spainOrigin[0]+x-window.bounds[0])/2)]!;
    // Pixel centres of the source and of the window coincide here (both 2 m, whole-metre origins), so heights are exact.
    expect(at(101,101)).toBeCloseTo(terrain(101,101),2);expect(at(121,91)).toBeCloseTo(terrain(121,91),2);
    // The 18 m step of the fixture's escarpment, read from whichever cell owns each side of it.
    const heightAt=async(x:number,y:number)=>{
      const cell=cellOf(cells.grid,[spainOrigin[0]+x,spainOrigin[1]+y]),other=await service.editionElevation(elevation,cellKey(cell),2),data=floats(other);
      return data[Math.floor((other.bounds[3]-(spainOrigin[1]+y))/2)*other.width+Math.floor((spainOrigin[0]+x-other.bounds[0])/2)]!;
    };
    expect(await heightAt(101,191)-await heightAt(101,171)).toBeCloseTo(18,1);
    expect(window.validFraction).toBeGreaterThan(0.05);expect(window.validFraction).toBeLessThan(1);
    // The southern region: a text grid in feet, in a zone only its configuration knows, onto a continental Lambert grid.
    const austral=(await service.datasets('fixture-austral')).datasets,southern=austral.find(dataset=>dataset.key==='austral-elevation')!.edition!.editionId;
    const southCells=await service.editionCells(southern);
    expect(southCells.grid).toMatchObject({crs:'EPSG:3112',cellSizeMetres:400});expect(southCells.total).toBeGreaterThanOrEqual(1);
    const zone=projector(AUSTRAL_ZONE),lambert=projector(resolveCoordinateSystem('EPSG:3112')!),[ze,zn]=zone.forward([146.5,-42]).map(Math.round) as [number,number];
    const spot=lambert.forward(zone.inverse([ze+302.5,zn+302.5])),southKey=cellKey(cellOf(southCells.grid,spot));
    const south=await service.editionElevation(southern,southKey,5),southValues=floats(south);
    expect(south).toMatchObject({crs:'EPSG:3112',width:88,height:88,unit:'metre'});
    const pixel=Math.floor((south.bounds[3]-spot[1])/5)*88+Math.floor((spot[0]-south.bounds[0])/5);
    // The fixture stores terrain(x/1.5, y/1.5) in feet; within a pixel of the spot the surface changes by well under a metre.
    expect(Math.abs(southValues[pixel]!-terrain(302.5/1.5,302.5/1.5))).toBeLessThan(0.6);
    expect(Math.abs(southValues[pixel]!-terrain(302.5/1.5,302.5/1.5)/0.3048)).toBeGreaterThan(100);
    // A coarse model can be read too; whether a detector may use it is decided by the detector's own requirement.
    const coarse=austral.find(dataset=>dataset.key==='austral-coarse-elevation')!.edition!.editionId,coarseCells=await service.editionCells(coarse);
    expect((await service.editionElevation(coarse,coarseCells.cells[0]!.key,30)).validFraction).toBeGreaterThan(0);
    // A cell's identity is its own input: registering the same files again changes nothing.
    expect(southCells.cells.every(cell=>/^[a-f0-9]{32}$/u.test(cell.input))).toBe(true);
    // Not elevation, not readable this way.
    const points=spain.find(dataset=>dataset.key==='spain-points')!.edition!.editionId;
    expect(await refusal(service.editionElevation(points,key,1))).toMatchObject({code:'edition_without_elevation',status:422});
    expect(await refusal(service.editionElevation(elevation,key,0.2))).toMatchObject({code:'dataset_too_large',status:413});
    expect(await refusal(service.editionCells(randomUUID()))).toMatchObject({code:'edition_unknown',status:404});
    // Features, a page at a time in stored order.
    const mapped=spain.find(dataset=>dataset.key==='spain-features')!.edition!.editionId,first=await service.editionFeatures(mapped,-1,2);
    expect(first).toMatchObject({contract:'topomare.geography.edition-features.v1',regionId:'fixture-spain',features:[{ordinal:0,sourceKey:'cueva-1',name:'Cueva del Agua',geometry:{type:'Point'}},{ordinal:1,sourceKey:'pared-1'}],next:1});
    const rest=await service.editionFeatures(mapped,first.next!,2);
    expect(rest.features.map(feature=>feature.sourceKey)).toEqual(['prado-1']);expect(rest.next).toBeNull();
  });
  // For the services that schedule detection on this catalogue: the answers of the operations they call, for every
  // installed region, written to a file they replay in their own tests. Made only when a path is given.
  it.skipIf(!process.env.GEOGRAPHY_RECORDING)('records what a detection schedule reads, for the consumers’ tests',async()=>{
    const answers:Record<string,unknown>={},keep=(operation:string,args:unknown[],answer:unknown)=>{answers[JSON.stringify([operation,args])]=answer;return answer;};
    const regions=keep('catalogue.regions',[],await service.regions()) as Awaited<ReturnType<typeof service.regions>>;
    for(const region of regions.regions){
      const {datasets}=keep('catalogue.datasets',[region.id],await service.datasets(region.id)) as Awaited<ReturnType<typeof service.datasets>>;
      for(const dataset of datasets){
        const edition=dataset.edition;
        if(!edition||edition.format==='PROVIDER'||!dataset.detectors.length)continue;
        if(edition.capabilities.includes('ELEVATION')){
          const cells:string[]=[];
          for(let after:number|null=0;after!==null;){
            const page=keep('catalogue.edition.cells',[edition.editionId,after,2000],await service.editionCells(edition.editionId,after,2000)) as Awaited<ReturnType<typeof service.editionCells>>;
            cells.push(...page.cells.map(cell=>cell.key));after=page.next;
          }
          // The resolution a schedule asks for: the data's own, unless a cell would not fit one window at that.
          const side=region.grid.cellSizeMetres+2*region.grid.overlapMetres,resolution=Math.max(edition.resolutionMetres??1,Math.ceil(side/1090*100)/100,0.1);
          for(const key of cells)keep('catalogue.edition.elevation',[edition.editionId,key,resolution],await service.editionElevation(edition.editionId,key,resolution));
        }else if(['POINT_FEATURES','LINE_FEATURES','AREA_FEATURES','LEAD_IMPORT'].some(capability=>edition.capabilities.includes(capability as never))){
          for(let after:number|null=-1;after!==null;){
            const page=keep('catalogue.edition.features',[edition.editionId,after,500],await service.editionFeatures(edition.editionId,after,500)) as Awaited<ReturnType<typeof service.editionFeatures>>;
            after=page.next;
          }
        }
      }
    }
    expect(Object.keys(answers).some(key=>key.includes('catalogue.edition.elevation'))).toBe(true);
    writeFileSync(process.env.GEOGRAPHY_RECORDING!,gzipSync(Buffer.from(JSON.stringify({contract:'topomare.geography.recording.v1',answers}))));
  });

  it('registers an uploaded dataset step by step, refusing a wrong coordinate system and a stale edit',async()=>{
    const group=randomUUID(),[e,n]=spainOrigin;
    const outline=(x:number,y:number,size:number):[number,number][]=>[[e+x,n+y],[e+x,n+y+size],[e+x+size,n+y+size],[e+x+size,n+y],[e+x,n+y]];
    const parts=shapefile(5,[{parts:[outline(0,0,300)],attributes:{COD:'GR',NOMBRE:'Granito'}},{parts:[outline(400,0,200)],attributes:{COD:'AR',NOMBRE:'Arcilla'}}],
      [{name:'COD',type:'C',length:4},{name:'NOMBRE',type:'C',length:20}],'PROJCS["ETRS_1989_UTM_Zone_30N",GEOGCS["GCS_ETRS_1989",DATUM["D_ETRS_1989",SPHEROID["GRS_1980",6378137.0,298.257222101]]],PROJECTION["Transverse_Mercator"]]');
    // A file arrives in parts; a part sent twice is not written twice, and a gap is answered with where to resume.
    const half=Math.floor(parts.shp.byteLength/2);
    expect(await service.storeUpload(group,'geologia.shp',0,false,parts.shp.subarray(0,half),actor)).toMatchObject({complete:false,byteSize:half});
    expect(await service.storeUpload(group,'geologia.shp',0,false,parts.shp.subarray(0,half),actor)).toMatchObject({complete:false,byteSize:half});
    await expect(service.storeUpload(group,'geologia.shp',half+10,true,parts.shp.subarray(half+10),actor)).rejects.toMatchObject({code:'upload_out_of_order',held:half});
    const stored=await service.storeUpload(group,'geologia.shp',half,true,parts.shp.subarray(half),actor);
    expect(stored).toMatchObject({complete:true,byteSize:parts.shp.byteLength,sha256:createHash('sha256').update(parts.shp).digest('hex')});
    expect(await service.storeUpload(group,'geologia.shp',half,true,parts.shp.subarray(half),actor)).toMatchObject({id:(stored as {id:string}).id,complete:true});
    await upload(group,'geologia.dbf',parts.dbf);await upload(group,'geologia.prj',parts.prj!);
    expect(await refusal(upload(group,'notes.exe',text('x')))).toMatchObject({code:'upload_name'});
    expect(await refusal(upload(group,'../escape.shp',text('x')))).toMatchObject({code:'upload_name'});
    expect(readdirSync(uploads).sort()).toHaveLength(3);

    const requestId=randomUUID(),start={requestId,regionId:'fixture-spain',kind:'GEOLOGY',access:{type:'UPLOAD',uploadId:group}};
    const started=await service.start(start,actor);
    expect(started).toMatchObject({state:'INSPECTED',format:'SHAPEFILE',revision:1,declaration:null,validation:null,inspection:{crs:{declared:'EPSG:25830',origin:'SIDECAR',resolved:true}},
      suggestion:{key:'geologia',title:'geologia',crs:'EPSG:25830',mapping:{fields:{id:null,name:'NOMBRE'}}}});
    expect(started.inspection.structure.layers[0]!.fields.map(field=>field.name)).toEqual(['COD','NOMBRE']);
    expect(await service.start(start,actor)).toMatchObject({id:requestId,revision:1});
    expect(await refusal(service.start({...start,requestId:randomUUID(),kind:'POINT_CLOUD'},actor))).toMatchObject({code:'format_not_for_kind',status:422});
    expect(await refusal(service.estimate(requestId))).toMatchObject({code:'registration_undeclared'});

    const declaration={key:'geologia-local',title:'Geología local',crs:'EPSG:25829',rights,
      mapping:{fields:{id:'COD',name:'NOMBRE'},rules:[{field:'COD',equals:['GR'],class:'GEOLOGY_UNIT',suitability:'FAVOURABLE'},{field:'TIPO',equals:['x'],class:'CLIFF'}],defaultClass:'GEOLOGY_UNIT'}};
    // Read in the neighbouring zone the data lands six degrees away: outside the region, and said so.
    const wrong=await service.declare(requestId,1,declaration,actor);
    expect(wrong.revision).toBe(2);expect(wrong.validation!.canActivate).toBe(false);
    expect(wrong.validation!.issues.map(issue=>[issue.severity,issue.code])).toEqual([['WARNING','CRS_OVERRIDDEN'],['ERROR','OUTSIDE_REGION'],['WARNING','RULE_FIELD_MISSING']]);
    expect(await refusal(service.activate(requestId,2,randomUUID(),[],actor,60_000))).toMatchObject({code:'dataset_invalid',detail:expect.stringContaining('EPSG:25829')});
    expect(await refusal(service.declare(requestId,1,{...declaration,crs:'EPSG:25830'},actor))).toMatchObject({code:'registration_changed',status:409});
    const right=await service.declare(requestId,2,{...declaration,crs:'EPSG:25830',detectors:['geology-interpretation']},actor);
    expect(right.validation).toMatchObject({canActivate:true,capabilities:['GEOLOGY_UNITS','AREA_FEATURES'],processing:{eligible:true}});
    expect(right.validation!.detectors.filter(entry=>entry.eligible).map(entry=>entry.key)).toEqual(['geology-interpretation','feature-import']);
    // A declaration cannot move the registration to another source.
    expect((await service.declare(requestId,3,{...declaration,crs:'EPSG:25830',access:{type:'MOUNT',mountId:'fixtures',path:'fixture-spain/geology.geojson'},kind:'FEATURES'},actor)))
      .toMatchObject({kind:'GEOLOGY',access:{type:'UPLOAD',uploadId:group},declaration:{kind:'GEOLOGY',format:'SHAPEFILE',access:{type:'UPLOAD'}}});

    const preview=await service.preview(requestId);
    expect(preview.summary).toMatchObject({read:2,kept:2,classes:{GEOLOGY_UNIT:2},sampled:false});
    expect(preview.features.map(feature=>[feature.sourceKey,feature.name,feature.suitability])).toEqual([['GR','Granito','FAVOURABLE'],['AR','Arcilla',null]]);
    expect(preview.extent![0]).toBeCloseTo(-3.5,3);
    expect(await count('SELECT count(*) n FROM rockexplorer.catalogue_features feature JOIN rockexplorer.catalogue_editions edition ON edition.id=feature.edition_id JOIN rockexplorer.catalogue_datasets dataset ON dataset.id=edition.dataset_id WHERE dataset.key=$1',['geologia-local'])).toBe(0);
    const estimate=await service.estimate(requestId);
    // 600 m by 300 m of ground on a 500 m grid is between two and six cells.
    expect(estimate).toMatchObject({grid:{crs:'EPSG:25830',cellSizeMetres:500},approximate:false});expect(estimate.cells).toBeGreaterThanOrEqual(2);expect(estimate.cells).toBeLessThanOrEqual(6);
    expect(estimate.detectors.find(entry=>entry.key==='geology-interpretation')).toMatchObject({eligible:true,units:1,days:0});
    expect(estimate.detectors.find(entry=>entry.key==='lidar-objects')).toMatchObject({eligible:false,reason:'MISSING_CAPABILITY',units:0,seconds:0});

    const mutation=randomUUID(),activated=await service.activate(requestId,4,mutation,['geology-interpretation'],actor,60_000) as {created:boolean;edition:{editionId:string;sequence:number;features:number;contentSha256:string;supersedes:string|null;source:{files:unknown[]}};dataset:{id:string;revision:number}};
    expect(activated).toMatchObject({created:true,edition:{sequence:1,features:2,supersedes:null,declaration:{detectors:['geology-interpretation']},processing:{eligible:true}},dataset:{state:'ACTIVE'}});
    expect(activated.edition.source.files).toHaveLength(3);
    // The three uploaded files are retained sources now: listed for recovery under the name they are stored by, with the edition's own hashes.
    const retained=(await pool.query<{key:string;sha256:string;byte_size:string}>("SELECT key,sha256,byte_size FROM rockexplorer.artifact_inventory WHERE kind='CATALOGUE_SOURCE' ORDER BY sha256")).rows;
    expect(retained.map(row=>row.sha256)).toEqual((activated.edition.source.files as {sha256:string}[]).map(file=>file.sha256).sort());
    for(const row of retained)expect(createHash('sha256').update(readFileSync(join(uploads,row.key))).digest('hex')).toBe(row.sha256);
    // The same request again returns the same edition; nothing is made twice.
    expect(await service.activate(requestId,4,mutation,['geology-interpretation'],actor,60_000)).toMatchObject({created:false,edition:{editionId:activated.edition.editionId}});
    expect(await service.activate(requestId,4,randomUUID(),['geology-interpretation'],actor,60_000)).toMatchObject({created:false,edition:{editionId:activated.edition.editionId}});
    expect((await service.read(requestId))).toMatchObject({state:'ACTIVATED',editionId:activated.edition.editionId});
    expect(await refusal(service.declare(requestId,5,declaration,actor))).toMatchObject({code:'registration_closed'});
    expect(await count("SELECT count(*) n FROM rockexplorer.catalogue_uploads WHERE group_id=$1 AND state='IN_EDITION'",[group])).toBe(3);

    // A changed file under the same key is a second edition that supersedes the first; the first stays, with its features.
    const group2=randomUUID(),changed=shapefile(5,[{parts:[outline(0,0,300)],attributes:{COD:'GR',NOMBRE:'Granito'}},{parts:[outline(400,0,200)],attributes:{COD:'AR',NOMBRE:'Arcilla'}},
      {parts:[outline(700,0,100)],attributes:{COD:'CU',NOMBRE:'Cuarcita'}}],[{name:'COD',type:'C',length:4},{name:'NOMBRE',type:'C',length:20}]);
    await upload(group2,'geologia.shp',changed.shp);await upload(group2,'geologia.dbf',changed.dbf);
    const second=randomUUID();await service.start({requestId:second,regionId:'fixture-spain',kind:'GEOLOGY',access:{type:'UPLOAD',uploadId:group2}},actor);
    const undeclared=await service.declare(second,1,{...declaration,crs:null},actor);
    // No projection file this time: the system is not guessed, and features cannot be placed without it.
    expect(undeclared.inspection.crs).toMatchObject({declared:null});
    expect(undeclared.validation!.issues.filter(issue=>issue.severity==='ERROR').map(issue=>issue.code)).toEqual(['UNKNOWN_CRS']);
    expect(await refusal(service.preview(second))).toMatchObject({code:'dataset_invalid'});
    await service.declare(second,2,{...declaration,crs:'EPSG:25830'},actor);
    const next=await service.activate(second,3,randomUUID(),[],actor,60_000) as typeof activated;
    expect(next).toMatchObject({created:true,edition:{sequence:2,features:3,supersedes:activated.edition.editionId},dataset:{id:activated.dataset.id}});
    expect(await count('SELECT count(*) n FROM rockexplorer.catalogue_features WHERE edition_id=$1',[activated.edition.editionId])).toBe(2);
    const detail=await service.dataset(activated.dataset.id);
    expect(detail).toMatchObject({activeEditionId:next.edition.editionId,detectors:[]});expect(detail.editions.map(edition=>edition.sequence)).toEqual([2,1]);
    expect(detail.events.map(event=>event.action)).toEqual(['EDITION_ACTIVATED','EDITION_ACTIVATED']);
  },120_000);

  it('lists a point cloud whose coordinate system is unknown without processing it, until the system is confirmed',async()=>{
    const [e,n]=spainOrigin,points=Array.from({length:900},(_,index)=>({x:e+500+index%30,y:n+Math.floor(index/30),z:640+index%5,class:index%4?2:1}));
    const group=randomUUID();await upload(group,'sin-sistema.las',las({verticalUnit:9001,points}));
    const id=randomUUID(),started=await service.start({requestId:id,regionId:'fixture-spain',kind:'POINT_CLOUD',access:{type:'UPLOAD',uploadId:group}},actor);
    expect(started.inspection.crs).toMatchObject({declared:null,resolved:false});expect(started.suggestion.crs).toBeNull();
    const base={key:'nube-local',title:'Nube local',vertical:{unit:'metre',datum:null},resolutionMetres:1,rights};
    const unknown=await service.declare(id,1,{...base,crs:null},actor);
    expect(unknown.validation).toMatchObject({canActivate:true,processing:{eligible:false,reasons:['UNRESOLVED_CRS']}});
    expect(unknown.validation!.detectors.every(entry=>!entry.eligible)).toBe(true);
    expect((await service.declare(id,2,{...base,crs:null,detectors:['lidar-objects']},actor)).validation!.issues.find(issue=>issue.severity==='ERROR')).toMatchObject({code:'DETECTOR_INELIGIBLE'});
    await service.declare(id,3,{...base,crs:null},actor);
    const listed=await service.activate(id,4,randomUUID(),[],actor,60_000) as {edition:{editionId:string;coverage:unknown;processing:unknown};dataset:{id:string;revision:number};warnings:{code:string}[]};
    expect(listed.edition).toMatchObject({coverage:null,processing:{eligible:false,reasons:['UNRESOLVED_CRS']}});expect(listed.warnings.map(warning=>warning.code)).toContain('UNKNOWN_CRS');
    expect(await refusal(service.change(listed.dataset.id,listed.dataset.revision,{action:'DETECTORS',detectors:['lidar-objects']},randomUUID(),actor))).toMatchObject({code:'detector_ineligible',detail:expect.stringContaining('not eligible')});
    // Confirming the system makes a new edition of the same files, now placed and processable.
    const again=randomUUID();await service.start({requestId:again,regionId:'fixture-spain',kind:'POINT_CLOUD',access:{type:'UPLOAD',uploadId:group}},actor);
    await service.declare(again,1,{...base,crs:'EPSG:25830'},actor);
    const resolved=await service.activate(again,2,randomUUID(),['lidar-objects'],actor,60_000) as typeof listed&{edition:{sequence:number;supersedes:string}};
    expect(resolved.edition).toMatchObject({sequence:2,supersedes:listed.edition.editionId,processing:{eligible:true,reasons:[]},capabilities:['POINT_CLOUD','GROUND_CLASSIFICATION']});
    expect(resolved.edition.coverage).not.toBeNull();
    expect((await service.dataset(listed.dataset.id)).detectors).toEqual(['lidar-objects']);
  },120_000);

  it('keeps registrations inside their mount and removes abandoned uploads',async()=>{
    expect((await service.listMount('fixtures')).entries.map(entry=>[entry.name,entry.type])).toEqual([['fixture-austral','DIRECTORY'],['fixture-spain','DIRECTORY']]);
    expect((await service.listMount('fixtures','fixture-spain')).entries.filter(entry=>entry.supported).map(entry=>entry.name)).toEqual(['elevation.tif','features.kml','geology.geojson','leads.csv','tile.las']);
    const outside=join(root,'outside');mkdirSync(outside);writeFileSync(join(outside,'secret.geojson'),'{"type":"FeatureCollection","features":[]}');
    symlinkSync(outside,join(mount,'way-out'));symlinkSync(join(outside,'secret.geojson'),join(mount,'fixture-spain','linked.geojson'));
    expect(await refusal(service.listMount('fixtures','way-out'))).toMatchObject({code:'mount_path_outside',status:403});
    const start=(path:string)=>service.start({requestId:randomUUID(),regionId:'fixture-spain',kind:'FEATURES',access:{type:'MOUNT',mountId:'fixtures',path}},actor);
    expect(await refusal(start('way-out/secret.geojson'))).toMatchObject({code:'mount_path_outside'});
    expect(await refusal(start('fixture-spain/linked.geojson'))).toMatchObject({code:'mount_path_outside'});
    expect(await refusal(start('fixture-spain/missing.geojson'))).toMatchObject({code:'mount_path_missing'});
    expect(await refusal(service.start({requestId:randomUUID(),regionId:'fixture-spain',kind:'FEATURES',access:{type:'MOUNT',mountId:'elsewhere',path:'a.geojson'}},actor))).toMatchObject({code:'mount_unknown'});
    await expect(start('../outside/secret.geojson')).rejects.toThrow();
    // A directory of tiles in a mount is one dataset.
    const tiles=join(mount,'tiles');mkdirSync(tiles);
    for(const [index,offset] of [0,100].entries())writeFileSync(join(tiles,`t${index}.las`),las({epsg:25830,verticalUnit:9001,points:Array.from({length:400},(_,point)=>({x:spainOrigin[0]+offset+point%20,y:spainOrigin[1]+600+Math.floor(point/20),z:650,class:2}))}));
    const directory=await start('tiles').catch(()=>null);expect(directory).toBeNull();
    const cloud=await service.start({requestId:randomUUID(),regionId:'fixture-spain',kind:'POINT_CLOUD',access:{type:'MOUNT',mountId:'fixtures',path:'tiles'}},actor);
    expect(cloud.inspection).toMatchObject({format:'LAS',structure:{points:{count:800}}});expect(cloud.inspection.files).toHaveLength(2);
    // Abandoning removes the uploaded files nothing else uses.
    const group=randomUUID();await upload(group,'borrador.geojson',text(JSON.stringify({type:'FeatureCollection',features:[{type:'Feature',properties:{},geometry:{type:'Point',coordinates:[-3.5,39.5]}}]})));
    const draft=await service.start({requestId:randomUUID(),regionId:'fixture-spain',kind:'FEATURES',access:{type:'UPLOAD',uploadId:group}},actor),before=readdirSync(uploads).length;
    expect((await service.openRegistrations('fixture-spain')).registrations.map(entry=>entry.id)).toContain(draft.id);
    expect(await service.abandon(draft.id,1,actor)).toEqual({id:draft.id,abandoned:true,filesRemoved:1});
    expect(readdirSync(uploads)).toHaveLength(before-1);expect(await refusal(service.preview(draft.id))).toMatchObject({code:'registration_closed'});
  },120_000);

  it('registers remote services under the network controls: imagery for looking, features for importing',async()=>{
    remoteRoutes['https://tiles.example/wmts']=()=>({body:`<Capabilities xmlns:ows="x"><Contents><Layer><ows:Title>Ortofoto</ows:Title><ows:WGS84BoundingBox><ows:LowerCorner>-3.9 39.1</ows:LowerCorner><ows:UpperCorner>-2.5 39.9</ows:UpperCorner></ows:WGS84BoundingBox>
      <ows:Identifier>orto</ows:Identifier><Format>image/jpeg</Format><TileMatrixSetLink><TileMatrixSet>WebMercatorQuad</TileMatrixSet></TileMatrixSetLink></Layer>
      <TileMatrixSet><ows:Identifier>WebMercatorQuad</ows:Identifier><ows:SupportedCRS>urn:ogc:def:crs:EPSG::3857</ows:SupportedCRS>${'<TileMatrix><ows:Identifier>z</ows:Identifier></TileMatrix>'.repeat(19)}</TileMatrixSet></Contents></Capabilities>`});
    const imagery=randomUUID(),started=await service.start({requestId:imagery,regionId:'fixture-spain',kind:'IMAGERY',format:'WMTS',access:{type:'REMOTE',url:'https://tiles.example/wmts',layer:'orto'}},actor);
    expect(started.inspection.structure.tiles).toMatchObject({maxZoom:18,formats:['image/jpeg']});
    const declared=await service.declare(imagery,1,{key:'ortofoto',title:'Ortofoto',crs:null,rights},actor);
    expect(declared.validation).toMatchObject({canActivate:true,processing:{eligible:false,reasons:['VISUAL_ONLY']}});
    expect(declared.validation!.issues.map(issue=>issue.code)).toEqual(['PARTLY_OUTSIDE_REGION']);
    expect(declared.validation!.detectors.every(entry=>!entry.eligible)).toBe(true);
    const tiles=await service.activate(imagery,2,randomUUID(),[],actor,60_000) as {edition:{editionId:string;capabilities:string[]}};
    expect(tiles.edition.capabilities).toEqual(['IMAGERY']);
    // Its coverage is what the service states, cut to the region: the part east of 3° W is gone.
    const east=(await pool.query<{east:number}>('SELECT ST_XMax(coverage) east FROM rockexplorer.catalogue_editions WHERE id=$1',[tiles.edition.editionId])).rows[0]!.east;
    expect(east).toBeCloseTo(-3,6);
    expect(await refusal(service.start({requestId:randomUUID(),regionId:'fixture-spain',kind:'IMAGERY',format:'WMTS',access:{type:'REMOTE',url:'https://tiles.example/none'}},actor))).toMatchObject({code:'dataset_invalid',status:422});
    await expect(service.start({requestId:randomUUID(),regionId:'fixture-spain',kind:'IMAGERY',format:'WMTS',access:{type:'REMOTE',url:'http://tiles.example/wmts'}},actor)).rejects.toThrow();

    const asked:string[]=[];
    remoteRoutes['https://geo.example/wfs']=url=>{
      if(url.searchParams.get('REQUEST')==='GetCapabilities')return {body:`<wfs:WFS_Capabilities version="2.0.0" xmlns:wfs="w" xmlns:ows="o"><wfs:FeatureTypeList><wfs:FeatureType><wfs:Name>geo:escarpes</wfs:Name>
        <wfs:DefaultCRS>urn:ogc:def:crs:EPSG::25830</wfs:DefaultCRS><ows:WGS84BoundingBox><ows:LowerCorner>-3.6 39.4</ows:LowerCorner><ows:UpperCorner>-3.4 39.6</ows:UpperCorner></ows:WGS84BoundingBox></wfs:FeatureType></wfs:FeatureTypeList></wfs:WFS_Capabilities>`};
      asked.push(url.search);
      const start=Number(url.searchParams.get('STARTINDEX')),size=start===0?1000:start===1000?40:0;
      return {body:JSON.stringify({type:'FeatureCollection',features:Array.from({length:size},(_,index)=>({type:'Feature',id:'escarpe.'+(start+index),properties:{tipo:(start+index)%2?'escarpe':'talud'},
        geometry:{type:'LineString',coordinates:[[spainOrigin[0]+(start+index),spainOrigin[1]],[spainOrigin[0]+(start+index),spainOrigin[1]+50]]}}))})};
    };
    const features=randomUUID();await service.start({requestId:features,regionId:'fixture-spain',kind:'GEOLOGY',format:'WFS',access:{type:'REMOTE',url:'https://geo.example/wfs',layer:'geo:escarpes'}},actor);
    await service.declare(features,1,{key:'escarpes',title:'Escarpes',crs:'EPSG:25830',rights,mapping:{rules:[{field:'tipo',equals:['escarpe'],class:'CLIFF'}]}},actor);
    const imported=await service.activate(features,2,randomUUID(),['feature-import'],actor,60_000) as {edition:{editionId:string;features:number;source:{files:{sha256:string}[]}}};
    expect(imported.edition.features).toBe(1040);expect(imported.edition.source.files).toHaveLength(1);
    expect(asked.at(-1)).toContain('STARTINDEX=1000');expect(asked[0]).toContain('SRSNAME=EPSG%3A25830');expect(asked[0]).toContain('TYPENAMES=geo%3Aescarpes');
    expect(await count("SELECT count(*) n FROM rockexplorer.catalogue_features WHERE edition_id=$1 AND class='CLIFF'",[imported.edition.editionId])).toBe(520);
    expect(readdirSync(uploads).filter(name=>name.startsWith('wfs-'))).toEqual([]);
  },120_000);

  it('pauses, resumes and retires a dataset with revision checks, and never rewrites history',async()=>{
    const dataset=(await service.datasets('fixture-spain')).datasets.find(entry=>entry.key==='spain-leads')!,mutation=randomUUID();
    const paused=await service.change(dataset.id,dataset.revision,{action:'PAUSE'},mutation,actor);
    expect(paused).toMatchObject({state:'PAUSED',revision:dataset.revision+1});
    expect(await service.change(dataset.id,dataset.revision,{action:'PAUSE'},mutation,actor)).toMatchObject({state:'PAUSED',revision:dataset.revision+1});
    expect(await refusal(service.change(dataset.id,dataset.revision,{action:'RESUME'},randomUUID(),actor))).toMatchObject({code:'dataset_changed',status:409});
    expect(await refusal(service.change(dataset.id,paused.revision,{action:'PAUSE'},randomUUID(),actor))).toMatchObject({code:'dataset_state'});
    const retired=await service.change(dataset.id,paused.revision,{action:'RETIRE'},randomUUID(),actor);
    expect(retired.state).toBe('RETIRED');expect((await service.coverage('fixture-spain')).features.some(feature=>feature.properties.key==='spain-leads')).toBe(false);
    expect(retired.editions).toHaveLength(1);expect(await count('SELECT count(*) n FROM rockexplorer.catalogue_features WHERE edition_id=$1',[retired.activeEditionId])).toBe(2);
    expect((await service.change(dataset.id,retired.revision,{action:'RESUME'},randomUUID(),actor)).events.map(event=>event.action)).toEqual(['RESUMED','RETIRED','PAUSED','EDITION_ACTIVATED']);
    for(const statement of ["UPDATE rockexplorer.catalogue_editions SET processing_eligible=false","DELETE FROM rockexplorer.catalogue_features","UPDATE rockexplorer.regional_configurations SET revision='x'",
      "DELETE FROM rockexplorer.catalogue_dataset_events","TRUNCATE rockexplorer.catalogue_edition_files","UPDATE rockexplorer.regional_activations SET state='RETIRED'"])
      await expect(pool.query(statement)).rejects.toThrow(/immutable/u);
    // Retiring a region hides it and refuses new registrations; installing it again restores it.
    await service.retireRegion('fixture-austral',actor,randomUUID());
    expect((await service.regions()).regions.find(region=>region.id==='fixture-austral')!.state).toBe('RETIRED');
    expect(await refusal(service.datasets('fixture-austral'))).toMatchObject({code:'region_unknown',status:404});
    expect(await service.installRegion(regionFile('fixture-austral'),actor,randomUUID())).toMatchObject({activated:true,datasets:[{status:'UNCHANGED'},{status:'UNCHANGED'},{status:'UNCHANGED'},{status:'UNCHANGED'}]});
    const audited=(await pool.query<{action:string;n:string}>("SELECT action,count(*) n FROM rockexplorer.audit_events WHERE action LIKE 'rockexplorer.catalogue.%' GROUP BY action")).rows;
    expect(Object.fromEntries(audited.map(row=>[row.action.replace('rockexplorer.catalogue.',''),Number(row.n)]))).toMatchObject({'region.activated':4,'region.retired':1,'dataset.paused':1,'dataset.retired':1});
  },120_000);

  it('answers long work within the request deadline and hands its result to the repeated request',async()=>{
    let release!:()=>void;const gate=new Promise<void>(done=>{release=done;});
    const slow=new DatasetCatalogueService(pool,{uploadRoot:uploads,mounts:{fixtures:mount},uploadBytes:1e8,groupBytes:1e9,featureLimit:50_000},
      {inspect:inProcessTasks.inspect,ingest:async(task,sink)=>{await gate;return inProcessTasks.ingest(task,sink);}},remote);
    const id=randomUUID(),mutation=randomUUID();
    await slow.start({requestId:id,regionId:'fixture-spain',kind:'FEATURES',access:{type:'MOUNT',mountId:'fixtures',path:'fixture-spain/geology.geojson'}},actor);
    await slow.declare(id,1,{key:'lento',title:'Lento',crs:'EPSG:4326',rights},actor);
    expect(await slow.activate(id,2,mutation,[],actor,50)).toEqual({status:'RUNNING'});
    expect(await slow.activate(id,2,mutation,[],actor,50)).toEqual({status:'RUNNING'});
    release();
    expect(await slow.activate(id,2,mutation,[],actor,30_000)).toMatchObject({created:true,edition:{features:3}});
    expect(await count("SELECT count(*) n FROM rockexplorer.catalogue_editions edition JOIN rockexplorer.catalogue_datasets dataset ON dataset.id=edition.dataset_id WHERE dataset.key='lento'")).toBe(1);
  },120_000);

  it('serves the catalogue to RockDev only, with refusals that say what to change',async()=>{
    const rockdev='d'.repeat(48),rockdb='b'.repeat(48),sha=(value:string)=>createHash('sha256').update(value).digest('hex');
    const configuration=ConfigurationSchema.parse(JSON.parse(readFileSync(new URL('./configuration.json',import.meta.url),'utf8')));
    const tasks=existsSync(resolve(import.meta.dirname,'../dist/datasets/worker.js'))?isolatedTasks({entry:resolve(import.meta.dirname,'../dist/datasets/worker.js')}):inProcessTasks;
    const server=buildServer({pool,configuration,credentials:[{client:'rockdev',sha256:sha(rockdev),permissions:['read','datasets.manage']},{client:'rockdb',sha256:sha(rockdb),permissions:['read']}],
      archiveRoot:root,globalMapRoot:root,cacheRoot:root,catalogue:{tasks,remote,storage:{uploadRoot:uploads,mounts:{fixtures:mount},uploadBytes:64*1024*1024,groupBytes:128*1024*1024,featureLimit:50_000}}});
    try{
      const rpc=(operation:string,args:unknown[],token=rockdev)=>server.inject({method:'POST',url:'/v1/rpc/'+operation,headers:{authorization:'Bearer '+token,'content-type':'application/json'},payload:{args}});
      expect((await rpc('catalogue.regions',[],rockdb)).json().regions.map((region:{id:string})=>region.id)).toEqual(['fixture-austral','fixture-spain','portugal']);
      expect((await rpc('catalogue.coverage',['fixture-spain'],rockdb)).json().type).toBe('FeatureCollection');
      expect((await rpc('catalogue.registrations',['fixture-spain'],rockdb)).statusCode).toBe(403);
      expect((await rpc('catalogue.mount.list',['fixtures','fixture-spain'],rockdb)).statusCode).toBe(403);
      expect((await rpc('catalogue.registration.start',[{},actor],rockdb)).statusCode).toBe(403);
      const group=randomUUID(),body=Buffer.from(JSON.stringify({type:'FeatureCollection',features:[{type:'Feature',properties:{tipo:'bloque'},geometry:{type:'Point',coordinates:[-3.45,39.55]}}]}));
      const put=(token:string,query:string,payload=body)=>server.inject({method:'PUT',url:`/v1/catalogue/uploads/${group}/bloques.geojson?${query}`,headers:{authorization:'Bearer '+token,'content-type':'application/octet-stream'},payload});
      expect((await put(rockdb,`actor=${actor}&offset=0&final=1`)).statusCode).toBe(403);
      expect((await put(rockdev,`actor=${actor}&offset=5&final=1`)).json()).toMatchObject({error:'upload_out_of_order',held:0});
      expect((await put(rockdev,`actor=${actor}&offset=0&final=1`)).json()).toMatchObject({complete:true,byteSize:body.byteLength});
      const id=randomUUID(),started=await rpc('catalogue.registration.start',[{requestId:id,regionId:'fixture-spain',kind:'FEATURES',access:{type:'UPLOAD',uploadId:group}},actor]);
      expect(started.json()).toMatchObject({state:'INSPECTED',format:'GEOJSON',inspection:{crs:{declared:'EPSG:4326'}}});
      const declared=await rpc('catalogue.registration.declare',[id,1,{key:'bloques',title:'Bloques',crs:'EPSG:4326',rights,mapping:{rules:[{field:'tipo',equals:['bloque'],class:'BOULDER'}]}},actor]);
      expect(declared.json().validation.canActivate).toBe(true);
      expect((await rpc('catalogue.registration.preview',[id])).json().features[0]).toMatchObject({class:'BOULDER'});
      expect((await rpc('catalogue.registration.activate',[id,2,randomUUID(),['feature-import'],actor])).json()).toMatchObject({created:true,edition:{features:1}});
      const stale=await rpc('catalogue.registration.declare',[id,1,{key:'bloques',title:'Bloques',crs:'EPSG:4326',rights},actor]);
      expect(stale.statusCode).toBe(409);expect(stale.json()).toEqual({error:'registration_closed',detail:'This registration is finished.'});
      const region=await server.inject({method:'POST',url:'/v1/catalogue/regions',headers:{authorization:'Bearer '+rockdb},payload:{configuration:regionFile('fixture-spain'),actor,mutationId:randomUUID()}});
      expect(region.statusCode).toBe(403);
      const again=await server.inject({method:'POST',url:'/v1/catalogue/regions',headers:{authorization:'Bearer '+rockdev},payload:{configuration:regionFile('fixture-spain'),actor,mutationId:randomUUID()}});
      expect(again.json()).toMatchObject({regionId:'fixture-spain',activated:false});
      // Without storage configured the catalogue is unavailable rather than half working.
      const bare=buildServer({pool,configuration,credentials:[{client:'rockdev',sha256:sha(rockdev),permissions:['read','datasets.manage']},{client:'rockdb',sha256:sha(rockdb),permissions:['read']}],archiveRoot:root,globalMapRoot:root,cacheRoot:root});
      try{expect((await bare.inject({method:'POST',url:'/v1/rpc/catalogue.regions',headers:{authorization:'Bearer '+rockdev},payload:{args:[]}})).json()).toEqual({error:'catalogue_unavailable'});}finally{await bare.close();}
    }finally{await server.close();}
  },180_000);

  it('parses every shipped regional configuration against the installed regions',async()=>{
    for(const name of ['portugal','fixture-spain','fixture-austral'])expect(RegionalConfigurationSchema.safeParse(regionFile(name)).success).toBe(true);
  });
});
