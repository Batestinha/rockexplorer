// The geographic dataset catalogue: regions as configuration, sources registered step by step, and immutable editions
// that later processing binds to. Nothing here knows about a particular country.
import {createHash,randomUUID} from 'node:crypto';
import {lstat,mkdir,open,readdir,realpath,rename,rm,writeFile} from 'node:fs/promises';
import {join,sep} from 'node:path';
import type {PoolClient} from 'pg';
import {z} from 'zod';
import {DATASET_CATALOGUE_CONTRACT,DATASET_FORMATS,DETECTORS,DatasetAccessSchema,DatasetDeclarationSchema,DatasetEditionSchema,DatasetFormatSchema,DatasetInspectionSchema,DatasetKindSchema,
  RegionalConfigurationSchema,canonicalJson,cellKey,cellOf,cellWindow,cellsCovering,datasetCapabilities,detector,detectorEligibility,parseCellKey,processingEligibility,projector,resolveCoordinateSystem,verticalMetres,
  type DatasetAccess,type DatasetCapability,type DatasetDeclaration,type DatasetEdition,type DatasetFormat,type DatasetInspection,type RegionalConfiguration} from '@topomare/geography-contracts';
import type {DatabasePool} from './database.js';
import {ProjectionError} from './errors.js';
import {InspectionError} from './datasets/byte-source.js';
import type {CatalogueFeature,IngestSummary} from './datasets/ingest.js';
import {recordGeographicArtifact} from './artifact-inventory.js';
import {formatOf,geographicExtent,inspectRemote,type Footprint} from './datasets/inspect.js';
import {readRemote,type RemoteRead} from './datasets/remote.js';
import {hashFile,type DatasetTasks,type StoredFile} from './datasets/tasks.js';
import {publicSourceUrl} from './scanning-source-adapters.js';

type Box=[number,number,number,number];
/** A refusal the administrator can act on: a stable code and a sentence saying what to change. */
export class CatalogueError extends ProjectionError{constructor(code:string,status:number,readonly detail:string){super(code,status);}}
const fail=(code:string,status:number,detail:string):never=>{throw new CatalogueError(code,status,detail);};
const explain=async<T>(work:()=>Promise<T>):Promise<T>=>{
  try{return await work();}catch(error){
    if(error instanceof InspectionError)fail('dataset_'+error.code,error.code==='too_large'?413:422,error.message);
    throw error;
  }
};
export interface CatalogueStorage{
  /** Where uploaded files are kept. Owned by the catalogue; nothing else writes here. */
  uploadRoot:string;
  /** Directories an administrator of the host has made available, by identifier. Read-only to the catalogue. */
  mounts:Readonly<Record<string,string>>;
  uploadBytes:number;groupBytes:number;featureLimit:number;
}
const Uuid=z.string().uuid(),Revision=z.number().int().positive().safe();
const StartSchema=z.object({requestId:Uuid,regionId:z.string().max(64),kind:DatasetKindSchema,format:DatasetFormatSchema.optional(),access:DatasetAccessSchema}).strict();
const SIDECARS=['dbf','prj','shx','cpg'],KNOWN=/\.(las|laz|tiff?|asc|grd|gpkg|shp|dbf|prj|shx|cpg|geojson|json|kml|pbf|csv|tsv|txt|gpx)$/iu;
const VECTOR=new Set<DatasetFormat>(['GEOPACKAGE','SHAPEFILE','GEOJSON','KML','OSM_PBF','CSV','GPX','WFS']);
const sha256=(text:string)=>createHash('sha256').update(text).digest('hex');
/** A stable identifier derived from another, for the parts of one request that each need their own. */
const derived=(mutationId:string,part:string)=>{const hex=sha256(mutationId+'\n'+part);return `${hex.slice(0,8)}-${hex.slice(8,12)}-5${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`;};
const boundsOf=(configuration:RegionalConfiguration):Box=>{
  let box:Box=[Infinity,Infinity,-Infinity,-Infinity];
  for(const polygon of configuration.coverage.coordinates as number[][][][])for(const [x,y] of polygon[0]!)box=[Math.min(box[0],x!),Math.min(box[1],y!),Math.max(box[2],x!),Math.max(box[3],y!)];
  return box;
};
const overlaps=(a:Box,b:Box)=>!(a[2]<b[0]||a[0]>b[2]||a[3]<b[1]||a[1]>b[3]);
const rectangle=([w,s,e,n]:Box)=>[[[w,s],[e,s],[e,n],[w,n],[w,s]]];
interface Region{id:string;revision:string;configuration:RegionalConfiguration;bounds:Box}
interface RegistrationRow{id:string;region_id:string;state:string;kind:DatasetDeclaration['kind'];format:DatasetFormat;access:DatasetAccess;inspection:DatasetInspection;
  declaration:DatasetDeclaration|null;edition_id:string|null;revision:string;created_by:string;updated_at:Date}
interface Issue{severity:'ERROR'|'WARNING';code:string;detail:string}
interface Source{files:(StoredFile&{storage:'UPLOAD'|'MOUNT'|'REMOTE';location:string;uploadId?:string})[];identity:string;version:string|null}

export class DatasetCatalogueService{
  constructor(private readonly pool:DatabasePool,private readonly storage:CatalogueStorage,private readonly tasks:DatasetTasks,private readonly remote:RemoteRead=readRemote){}

  private readonly running=new Map<string,{promise:Promise<unknown>;settled?:{value?:unknown;error?:unknown;at:number}}>();
  /**
   * Work that may outlast one request. The first call starts it; a call that would wait too long is answered with
   * RUNNING instead, and repeating the same request picks the same work up again and receives its result or its
   * refusal. If the service stops meanwhile, the work's transaction is undone and the request can simply be repeated.
   */
  private async patient<T>(key:string,work:()=>Promise<T>,waitMilliseconds=20_000):Promise<T|{status:'RUNNING'}>{
    for(const [other,entry] of this.running)if(entry.settled&&Date.now()-entry.settled.at>600_000)this.running.delete(other);
    let entry=this.running.get(key);
    if(!entry){
      const started:{promise:Promise<unknown>;settled?:{value?:unknown;error?:unknown;at:number}}={promise:Promise.resolve()};
      started.promise=work().then(value=>{started.settled={value,at:Date.now()};},error=>{started.settled={error,at:Date.now()};});
      this.running.set(key,entry=started);
    }
    let timer:NodeJS.Timeout|undefined;
    await Promise.race([entry.promise,new Promise(done=>{timer=setTimeout(done,waitMilliseconds);timer.unref();})]);
    clearTimeout(timer);
    if(!entry.settled)return {status:'RUNNING'};
    this.running.delete(key);
    if('error' in entry.settled)throw entry.settled.error;
    return entry.settled.value as T;
  }
  private async transaction<T>(work:(client:PoolClient)=>Promise<T>):Promise<T>{
    const client=await this.pool.connect();
    try{await client.query('BEGIN');const value=await work(client);await client.query('COMMIT');return value;}
    catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  private audit(client:Pick<PoolClient,'query'>,actor:string,action:string,type:string,id:string,detail:object){
    return client.query(`INSERT INTO rockexplorer.audit_events(actor_user_id,actor_service,action,target_type,target_id,detail) VALUES($1,'rockexplorer-api',$2,$3,$4,$5::jsonb)`,
      [actor,'rockexplorer.catalogue.'+action,type,id,JSON.stringify(detail)]);
  }

  // ── Regions ───────────────────────────────────────────────────────────────────────────────────────────────────
  private async region(id:string,client:Pick<PoolClient,'query'>=this.pool):Promise<Region>{
    const row=(await client.query<{revision:string;configuration:unknown;state:string}>('SELECT revision,configuration,state FROM rockexplorer.active_regions WHERE region_id=$1',[id])).rows[0];
    if(!row||row.state!=='ACTIVE')fail('region_unknown',404,'This installation has no active region with that identifier.');
    const configuration=RegionalConfigurationSchema.parse(row!.configuration);
    return {id,revision:row!.revision,configuration,bounds:boundsOf(configuration)};
  }
  async regions(){
    const rows=(await this.pool.query<{region_id:string;revision:string;configuration:unknown;state:string;activated_at:Date;datasets:string;editions:string}>(`
      SELECT region.region_id,region.revision,region.configuration,region.state,region.activated_at,
        (SELECT count(*) FROM rockexplorer.catalogue_datasets dataset WHERE dataset.region_id=region.region_id AND dataset.state<>'RETIRED') datasets,
        (SELECT count(*) FROM rockexplorer.catalogue_editions edition JOIN rockexplorer.catalogue_datasets dataset ON dataset.id=edition.dataset_id WHERE dataset.region_id=region.region_id) editions
      FROM rockexplorer.active_regions region ORDER BY region.region_id`)).rows;
    return {schemaVersion:1,contract:DATASET_CATALOGUE_CONTRACT,detectors:DETECTORS,mounts:Object.keys(this.storage.mounts).sort(),
      limits:{uploadBytes:this.storage.uploadBytes,features:this.storage.featureLimit},
      regions:rows.map(row=>{
        const configuration=RegionalConfigurationSchema.parse(row.configuration);
        return {id:row.region_id,revision:row.revision,state:row.state,title:configuration.title,countryCodes:configuration.countryCodes,coverage:configuration.coverage,bounds:boundsOf(configuration),
          grid:configuration.grid,coordinateSystems:configuration.coordinateSystems.map(system=>({id:system.id,name:system.name})),vertical:configuration.transformation.vertical,
          detectors:configuration.detectors.map(entry=>({key:entry.key,enabled:entry.enabled})),providers:configuration.providers.map(provider=>({key:provider.key,title:provider.title,kind:provider.kind,integration:provider.integration,configuration:provider.configuration})),
          attribution:configuration.attribution,datasets:Number(row.datasets),editions:Number(row.editions),activatedAt:row.activated_at.toISOString()};
      })};
  }
  /**
   * Install a regional configuration and make it the one its region runs on. The datasets it declares are registered
   * in the same step; one that cannot be read is reported and does not hold back the rest.
   */
  installRegion(input:unknown,actor:string,mutationId:string,waitMilliseconds?:number){
    const configuration=RegionalConfigurationSchema.parse(input);
    return this.patient('region:'+actor+':'+Uuid.parse(mutationId),()=>this.installRegionNow(configuration,actor,mutationId),waitMilliseconds);
  }
  private async installRegionNow(configuration:RegionalConfiguration,actor:string,mutationId:string){
    const hash=sha256(canonicalJson(configuration));
    for(const entry of configuration.detectors)if(!detector(entry.key))fail('detector_unknown',422,`This release has no detector called ${entry.key}.`);
    const activated=await this.transaction(async client=>{
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('rockexplorer:region:'||$1,0))",[configuration.id]);
      const existing=(await client.query<{sha256:string}>('SELECT sha256 FROM rockexplorer.regional_configurations WHERE region_id=$1 AND revision=$2',[configuration.id,configuration.revision])).rows[0];
      if(existing&&existing.sha256!==hash)fail('region_revision_reused',409,'A revision never changes once installed. Give the changed configuration a new revision.');
      if(!existing)await client.query(`INSERT INTO rockexplorer.regional_configurations(region_id,revision,sha256,configuration,coverage,grid_crs,grid_cell_metres,installed_by)
        VALUES($1,$2,$3,$4::jsonb,ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON($5),4326)),3)),$6,$7,$8)`,
        [configuration.id,configuration.revision,hash,JSON.stringify(configuration),JSON.stringify(configuration.coverage),configuration.grid.crs,configuration.grid.cellSizeMetres,actor]);
      const current=(await client.query<{revision:string;state:string}>('SELECT revision,state FROM rockexplorer.active_regions WHERE region_id=$1',[configuration.id])).rows[0];
      if(current?.revision===configuration.revision&&current.state==='ACTIVE')return false;
      const inserted=await client.query(`INSERT INTO rockexplorer.regional_activations(region_id,revision,state,actor_user_id,mutation_id) VALUES($1,$2,'ACTIVE',$3,$4)
        ON CONFLICT(actor_user_id,mutation_id) DO NOTHING`,[configuration.id,configuration.revision,actor,mutationId]);
      if(inserted.rowCount)await this.audit(client,actor,'region.activated','region',configuration.id,{revision:configuration.revision,sha256:hash,previous:current?.revision??null});
      return Boolean(inserted.rowCount);
    });
    const region:Region={id:configuration.id,revision:configuration.revision,configuration,bounds:boundsOf(configuration)},datasets:{key:string;status:'CREATED'|'UNCHANGED'|'FAILED';editionId?:string;reason?:string}[]=[];
    for(const declaration of configuration.datasets){
      try{
        if(declaration.access.type==='UPLOAD')fail('upload_in_configuration',422,'A configuration cannot name an upload. Use a mounted directory, a remote service or a provider.');
        const source=await this.source(declaration.access,declaration.format),remoteCheck=declaration.access.type==='REMOTE';
        const inspected=source.files.length?await explain(()=>this.tasks.inspect({files:source.files,format:declaration.format,systems:configuration.coordinateSystems,region:region.bounds}))
          :remoteCheck?{inspection:await explain(()=>inspectRemote(declaration.format,(declaration.access as {url:string}).url,(declaration.access as {layer?:string}).layer,this.remote,AbortSignal.timeout(60_000),
            {systems:configuration.coordinateSystems,region:region.bounds})),footprints:[]}:undefined;
        const blocking=inspected?this.validate(region,inspected.inspection,declaration).issues.find(issue=>issue.severity==='ERROR'):undefined;
        if(blocking)fail('dataset_invalid',422,blocking.detail);
        const result=await this.createEdition(region,declaration,source,inspected,actor,derived(mutationId,'dataset:'+declaration.key));
        datasets.push({key:declaration.key,status:result.created?'CREATED':'UNCHANGED',editionId:result.edition.editionId});
      }catch(error){
        if(!(error instanceof CatalogueError)&&!(error instanceof z.ZodError))throw error;
        datasets.push({key:declaration.key,status:'FAILED',reason:error instanceof CatalogueError?error.detail:'The declaration is not valid.'});
      }
    }
    return {regionId:configuration.id,revision:configuration.revision,sha256:hash,activated,datasets};
  }
  async retireRegion(regionId:string,actor:string,mutationId:string){
    return this.transaction(async client=>{
      const region=await this.region(regionId,client);
      const inserted=await client.query(`INSERT INTO rockexplorer.regional_activations(region_id,revision,state,actor_user_id,mutation_id) VALUES($1,$2,'RETIRED',$3,$4) ON CONFLICT(actor_user_id,mutation_id) DO NOTHING`,
        [regionId,region.revision,actor,mutationId]);
      if(inserted.rowCount)await this.audit(client,actor,'region.retired','region',regionId,{revision:region.revision});
      return {regionId,retired:true};
    });
  }

  // ── Where datasets come from ──────────────────────────────────────────────────────────────────────────────────
  /** The real path of something inside a mount. A path that leaves the mount, by any route, is refused. */
  private async confined(mountId:string,path:string){
    const configured=this.storage.mounts[mountId];
    if(!configured)fail('mount_unknown',404,'This installation has no mounted directory with that identifier.');
    const root=await realpath(configured!).catch(()=>fail('mount_unavailable',503,'The mounted directory is not available on the host.'));
    const target=await realpath(join(root,path)).catch(()=>fail('mount_path_missing',404,'There is nothing at that path in the mounted directory.'));
    if(target!==root&&!target.startsWith(root+sep))fail('mount_path_outside',403,'That path leads outside the mounted directory.');
    return {root,target};
  }
  async listMount(mountId:string,path=''){
    const {root,target}=await this.confined(mountId,path||'.'),entries:{name:string;type:'DIRECTORY'|'FILE';byteSize:number|null;supported:boolean}[]=[];
    if(!(await lstat(target)).isDirectory())fail('mount_path_not_directory',422,'That path is a file.');
    for(const entry of (await readdir(target,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
      if(entry.name.startsWith('.')||!(entry.isDirectory()||entry.isFile()))continue;
      if(entries.length>=2000)break;
      entries.push({name:entry.name,type:entry.isDirectory()?'DIRECTORY':'FILE',byteSize:entry.isFile()?(await lstat(join(target,entry.name))).size:null,supported:entry.isFile()&&KNOWN.test(entry.name)});
    }
    return {mountId,path:target===root?'':target.slice(root.length+1).split(sep).join('/'),entries};
  }
  private async source(access:DatasetAccess,format?:DatasetFormat):Promise<Source>{
    if(access.type==='PROVIDER')return {files:[],identity:`provider:${access.provider}`,version:access.version};
    if(access.type==='REMOTE'){publicSourceUrl(access.url.replace(/\{[zxy]\}/gu,'0'));return {files:[],identity:access.url+(access.layer?'#'+access.layer:''),version:null};}
    if(access.type==='UPLOAD'){
      const rows=(await this.pool.query<{id:string;name:string}>("SELECT id,name FROM rockexplorer.catalogue_uploads WHERE group_id=$1 AND state<>'DISCARDED' ORDER BY name LIMIT 5001",[access.uploadId])).rows;
      if(!rows.length)fail('upload_missing',404,'No uploaded files were found for this registration.');
      return {files:rows.map(row=>({name:row.name,path:join(this.storage.uploadRoot,row.id),storage:'UPLOAD' as const,location:row.id,uploadId:row.id})),identity:'upload:'+access.uploadId,version:null};
    }
    const {root,target}=await this.confined(access.mountId,access.path),relative=(path:string)=>path.slice(root.length+1).split(sep).join('/');
    const file=(path:string)=>({name:path.slice(path.lastIndexOf(sep)+1),path,storage:'MOUNT' as const,location:access.mountId+':'+relative(path)});
    const identity=`mount:${access.mountId}/${access.path}`;
    if((await lstat(target)).isDirectory()){
      // A directory is one dataset of many tiles: its own files, not its subdirectories.
      const names=(await readdir(target,{withFileTypes:true})).filter(entry=>entry.isFile()&&KNOWN.test(entry.name)).map(entry=>entry.name).sort();
      const wanted=format?names.filter(name=>formatOf([{name}])===format||SIDECARS.some(kind=>name.toLowerCase().endsWith('.'+kind))):names;
      if(!wanted.length)fail('mount_path_empty',422,'That directory has no files in a supported format.');
      if(wanted.length>5000)fail('mount_path_too_many',413,'That directory has more than 5000 files. Register it in parts.');
      return {files:wanted.map(name=>file(join(target,name))),identity,version:null};
    }
    // A single file, with the sidecar files that belong to it.
    const stem=target.replace(/\.[^.\\/]+$/u,''),files=[file(target)];
    if(/\.(shp|asc|grd)$/iu.test(target))for(const kind of SIDECARS){
      const path=stem+'.'+kind,stat=await lstat(path).catch(()=>undefined);
      if(stat?.isFile())files.push(file(path));
    }
    return {files,identity,version:null};
  }
  /**
   * Keep one part of an uploaded file. A file arrives in order, in parts small enough to send over a poor connection;
   * sending a part again is harmless, and the last part completes the file. Files that belong together share a group,
   * which the registration then names.
   */
  async storeUpload(groupId:string,name:string,offset:number,final:boolean,bytes:Uint8Array,actor:string){
    Uuid.parse(groupId);z.number().int().nonnegative().safe().parse(offset);
    if(!/^[^/\\\u0000-\u001f]{1,400}$/u.test(name)||name.startsWith('.')||!KNOWN.test(name))fail('upload_name',422,'The file name does not end in a supported format.');
    const done=(await this.pool.query<{id:string;byte_size:string;sha256:string}>("SELECT id,byte_size,sha256 FROM rockexplorer.catalogue_uploads WHERE group_id=$1 AND name=$2 AND state<>'DISCARDED'",[groupId,name])).rows[0];
    if(done)return {id:done.id,groupId,name,byteSize:Number(done.byte_size),sha256:done.sha256,complete:true};
    const used=(await this.pool.query<{bytes:string;files:string}>("SELECT COALESCE(sum(byte_size),0) bytes,count(*) files FROM rockexplorer.catalogue_uploads WHERE group_id=$1 AND state<>'DISCARDED'",[groupId])).rows[0]!;
    if(Number(used.files)>=5000)fail('upload_group_full',413,'A registration holds at most 5000 files.');
    await mkdir(this.storage.uploadRoot,{recursive:true,mode:0o700});
    const part=join(this.storage.uploadRoot,'part-'+sha256(groupId+'\n'+name)),held=(await lstat(part).catch(()=>undefined))?.size??0;
    if(offset+bytes.byteLength>Math.min(this.storage.uploadBytes,this.storage.groupBytes-Number(used.bytes))){
      await rm(part,{force:true});fail('upload_too_large',413,'The file is larger than this installation accepts for one upload.');
    }
    // A part that is already there (the answer to it was lost) is not written twice; a gap is reported with where to resume.
    if(held===offset){const handle=await open(part,'a',0o600);try{await handle.write(bytes);}finally{await handle.close();}}
    else if(held!==offset+bytes.byteLength)throw Object.assign(new CatalogueError('upload_out_of_order',409,'Continue this upload from the byte the service holds.'),{held});
    const byteSize=offset+bytes.byteLength;
    if(!final)return {groupId,name,byteSize,complete:false};
    if(!byteSize){await rm(part,{force:true});fail('upload_empty',422,'The file is empty.');}
    const id=randomUUID(),digest=(await hashFile(part)).sha256;
    await rename(part,join(this.storage.uploadRoot,id));
    await this.pool.query('INSERT INTO rockexplorer.catalogue_uploads(id,name,byte_size,sha256,group_id,created_by) VALUES($1,$2,$3,$4,$5,$6)',[id,name,byteSize,digest,groupId,actor]);
    return {id,groupId,name,byteSize,sha256:digest,complete:true};
  }

  // ── Registration: the administration wizard's steps ───────────────────────────────────────────────────────────
  private async registration(id:string,client:Pick<PoolClient,'query'>=this.pool,lock=false){
    const row=(await client.query<RegistrationRow>(`SELECT id,region_id,state,kind,format,access,inspection,declaration,edition_id,revision,created_by,updated_at
      FROM rockexplorer.catalogue_registrations WHERE id=$1${lock?' FOR UPDATE':''}`,[Uuid.parse(id)])).rows[0];
    if(!row)fail('registration_unknown',404,'There is no registration with that identifier.');
    return row!;
  }
  /** Steps 1 and 2: name the source and look inside it. Repeating the request returns the same registration. */
  async start(input:unknown,actor:string){
    const request=StartSchema.parse(input);
    const existing=(await this.pool.query('SELECT 1 FROM rockexplorer.catalogue_registrations WHERE id=$1',[request.requestId])).rowCount;
    if(existing)return this.view(await this.registration(request.requestId));
    const region=await this.region(request.regionId),context={systems:region.configuration.coordinateSystems,region:region.bounds};
    if(request.access.type==='PROVIDER')fail('provider_in_wizard',422,'A provider dataset is registered by the regional configuration, not here.');
    let inspection:DatasetInspection;
    if(request.access.type==='REMOTE'){
      const format=request.format??fail('remote_format',422,'Say which kind of service this address is.');
      inspection=await explain(()=>inspectRemote(format,(request.access as {url:string}).url,(request.access as {layer?:string}).layer,this.remote,AbortSignal.timeout(60_000),context));
    }else{
      const source=await this.source(request.access,request.format);
      inspection=(await explain(()=>this.tasks.inspect({files:source.files,...(request.format?{format:request.format}:{}),...context}))).inspection;
    }
    if(!DATASET_FORMATS[request.kind].includes(inspection.format))
      fail('format_not_for_kind',422,`${inspection.format} does not hold this kind of dataset. Accepted: ${DATASET_FORMATS[request.kind].filter(format=>format!=='PROVIDER').join(', ')}.`);
    await this.pool.query(`INSERT INTO rockexplorer.catalogue_registrations(id,region_id,kind,format,access,inspection,created_by) VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7) ON CONFLICT(id) DO NOTHING`,
      [request.requestId,region.id,request.kind,inspection.format,JSON.stringify(request.access),JSON.stringify(inspection),actor]);
    return this.view(await this.registration(request.requestId));
  }
  /** What the inspection suggests for the decisions the administrator still has to confirm. Never stored as a decision. */
  private suggest(row:RegistrationRow){
    const inspection=row.inspection,layer=inspection.structure.layers[0],names=layer?.fields.map(field=>field.name)??[];
    const pick=(pattern:RegExp)=>names.find(name=>pattern.test(name))??null;
    const raster=inspection.structure.raster,points=inspection.structure.points;
    const system=inspection.crs.declared?resolveCoordinateSystem(inspection.crs.declared):undefined;
    const metresPerUnit=!system?null:system.method==='GEOGRAPHIC'?111_320:(()=>{const transform=projector(system);return transform.fromNative([1,0])[0]-transform.fromNative([0,0])[0];})();
    const resolution=raster?.pixelSize&&metresPerUnit?Math.round(raster.pixelSize[0]*metresPerUnit*1000)/1000:points?.densityPerSquareMetre?Math.round(1000/Math.sqrt(points.densityPerSquareMetre))/1000:null;
    const stem=(inspection.files[0]?.name??inspection.metadata.title??row.kind).replace(/\.[A-Za-z0-9.]+$/u,'');
    const key=stem.toLowerCase().normalize('NFKD').replace(/\p{M}+/gu,'').replace(/[^a-z0-9]+/gu,'-').replace(/^-+|-+$/gu,'').replace(/^([^a-z])/u,'d-$1').slice(0,60)||'dataset';
    return {key:key.length<2?key+'-1':key,title:stem.replace(/[_-]+/gu,' ').slice(0,240),crs:inspection.crs.declared,vertical:inspection.vertical,resolutionMetres:resolution,
      mapping:{layer:inspection.structure.layers.length>1?layer?.name??null:null,
        fields:{id:pick(/^(id|fid|gid|ref|objectid|osm_id|codigo|code)$/iu),name:pick(/^(name|nome|nombre|label|title|designacao)$/iu),
          longitude:inspection.metadata.longitudeColumn??null,latitude:inspection.metadata.latitudeColumn??null,elevation:pick(/^(ele|elev|elevation|z|altitude|cota)$/iu),observedAt:pick(/^(date|time|observed|data|fecha)/iu)},
        raster:{noData:raster?.noData??null}}};
  }
  /**
   * Step 6: what stands between this declaration and a usable dataset. Errors stop activation; warnings are stated on
   * the edition. An unknown coordinate system or unit is never filled in by a guess.
   */
  /** Which detectors may read this data in this region, and for each that may not, why. */
  private eligibility(region:Region,data:{capabilities:readonly DatasetCapability[];processing:DatasetEdition['processing'];declaration:{resolutionMetres:number|null}},chosen:readonly string[]){
    const configured=new Map(region.configuration.detectors.map(entry=>[entry.key,entry.enabled]));
    return DETECTORS.filter(definition=>definition.requires.length).map(definition=>{
      const eligibility=detectorEligibility(definition,data);
      const available=configured.get(definition.key)===true;
      return {key:definition.key,title:definition.title,outputs:definition.outputs,maximumResolutionMetres:definition.maximumResolutionMetres,
        eligible:eligibility.eligible&&available,reason:!available?'NOT_CONFIGURED_FOR_REGION':eligibility.reason??null,selected:chosen.includes(definition.key)};
    });
  }
  private validate(region:Region,inspection:DatasetInspection,declaration:DatasetDeclaration){
    const issues:Issue[]=[],systems=region.configuration.coordinateSystems,add=(severity:Issue['severity'],code:string,detail:string)=>issues.push({severity,code,detail});
    const vector=VECTOR.has(declaration.format),service=declaration.format==='XYZ'||declaration.format==='WMTS'||declaration.format==='PROVIDER';
    const system=declaration.crs?resolveCoordinateSystem(declaration.crs,systems):undefined;
    if(!service&&!system){
      const detail=declaration.crs?`${declaration.crs} is not a coordinate system this region can transform. Add its definition to the regional configuration.`
        :'Confirm which coordinate system this source uses. It is not guessed.';
      add(vector?'ERROR':'WARNING',declaration.crs?'UNRESOLVED_CRS':'UNKNOWN_CRS',vector?detail:detail+' Until then the dataset is listed but not processed.');
    }
    if(system&&inspection.crs.declared&&inspection.crs.declared!==declaration.crs)add('WARNING','CRS_OVERRIDDEN',`The source says ${inspection.crs.declared}; it is being read as ${declaration.crs}.`);
    const geographic=inspection.extent.native&&system?geographicExtent(inspection.extent.native,system):inspection.extent.geographic;
    if(system&&inspection.extent.native&&!geographic)add('ERROR','OUTSIDE_REGION',`Read as ${declaration.crs}, the source is not a place on Earth. The coordinate system is wrong.`);
    else if(geographic&&!overlaps(geographic,region.bounds))add('ERROR','OUTSIDE_REGION',`Read as ${declaration.crs??'declared'}, nothing in this source lies inside ${region.configuration.title}.`);
    else if(geographic&&!(geographic[0]>=region.bounds[0]&&geographic[2]<=region.bounds[2]&&geographic[1]>=region.bounds[1]&&geographic[3]<=region.bounds[3]))
      add('WARNING','PARTLY_OUTSIDE_REGION','Part of this source lies outside the region. Only the part inside is used.');
    for(const warning of inspection.warnings){
      if(warning.code==='EMPTY')add('ERROR','EMPTY',warning.detail);
      else if(!['UNKNOWN_CRS','UNRESOLVED_CRS','OUTSIDE_REGION','PARTLY_OUTSIDE_REGION','NO_VERTICAL_UNIT','NO_NODATA'].includes(warning.code)&&!(warning.code==='MISSING_COORDINATES'&&declaration.mapping.fields.longitude))
        add('WARNING',warning.code,warning.detail);
    }
    if(declaration.format==='CSV'){
      const names=inspection.structure.layers[0]?.fields.map(field=>field.name)??[];
      if(!declaration.mapping.fields.longitude||!declaration.mapping.fields.latitude)add('ERROR','MISSING_COORDINATES','Choose the columns that hold the two coordinates.');
      else if(!names.includes(declaration.mapping.fields.longitude)||!names.includes(declaration.mapping.fields.latitude))add('ERROR','MISSING_COORDINATES','The chosen coordinate columns are not in this table.');
    }
    if(declaration.format==='OSM_PBF'&&!declaration.mapping.rules.length)add('ERROR','NO_RULES','Map at least one tag to a class. An OpenStreetMap extract is never imported whole.');
    if(declaration.mapping.layer&&inspection.structure.layers.length&&!inspection.structure.layers.some(layer=>layer.name===declaration.mapping.layer))
      add('ERROR','LAYER_MISSING',`The source has no layer called ${declaration.mapping.layer}.`);
    const fieldNames=new Set(inspection.structure.layers.filter(layer=>!declaration.mapping.layer||layer.name===declaration.mapping.layer).flatMap(layer=>layer.fields.map(field=>field.name)));
    if(fieldNames.size&&declaration.format!=='OSM_PBF')for(const rule of declaration.mapping.rules)if(!fieldNames.has(rule.field))add('WARNING','RULE_FIELD_MISSING',`No feature has a field called ${rule.field}, so its rule matches nothing.`);
    if(declaration.kind==='ELEVATION'||declaration.kind==='POINT_CLOUD'){
      if(!declaration.vertical||declaration.vertical.unit==='UNKNOWN')add('WARNING','UNKNOWN_VERTICAL_UNIT','Confirm the unit of the heights. Until then the dataset is listed but not processed.');
      if(declaration.resolutionMetres===null&&!service)add('WARNING','NO_RESOLUTION','State the ground resolution. Detectors need it to decide whether the data is fine enough.');
      if(declaration.kind==='ELEVATION'&&inspection.structure.raster&&inspection.structure.raster.noData===null&&declaration.mapping.raster.noData===null)
        add('WARNING','NO_NODATA','No value is marked as missing data. If the source uses one, state it; otherwise its gaps are read as terrain.');
    }
    if(!declaration.rights.processingAllowed)add('WARNING','PROCESSING_NOT_LICENSED','The stated rights do not allow processing. The dataset is listed for reference only.');
    const capabilities=datasetCapabilities(declaration,inspection),processing=processingEligibility(declaration,systems);
    const detectors=this.eligibility(region,{capabilities,processing,declaration},declaration.detectors);
    for(const key of declaration.detectors){
      const entry=detectors.find(item=>item.key===key);
      if(!entry)add('ERROR','DETECTOR_UNKNOWN',`This release has no detector called ${key}.`);
      else if(!entry.eligible)add('ERROR','DETECTOR_INELIGIBLE',`${entry.title} cannot run on this dataset: ${DETECTOR_REASONS[entry.reason??'']??'it does not qualify'}.`);
    }
    return {issues,capabilities,processing,detectors,canActivate:!issues.some(issue=>issue.severity==='ERROR')};
  }
  private async view(row:RegistrationRow){
    const region=row.state==='INSPECTED'?await this.region(row.region_id):undefined;
    return {id:row.id,regionId:row.region_id,state:row.state,kind:row.kind,format:row.format,access:row.access,inspection:row.inspection,declaration:row.declaration,editionId:row.edition_id,
      revision:Number(row.revision),updatedAt:row.updated_at.toISOString(),suggestion:this.suggest(row),
      validation:region&&row.declaration?this.validate(region,row.inspection,row.declaration):null};
  }
  async read(id:string){return this.view(await this.registration(id));}
  async openRegistrations(regionId:string){
    const rows=(await this.pool.query<RegistrationRow>(`SELECT id,region_id,state,kind,format,access,inspection,declaration,edition_id,revision,created_by,updated_at
      FROM rockexplorer.catalogue_registrations WHERE region_id=$1 AND state='INSPECTED' ORDER BY updated_at DESC LIMIT 50`,[regionId])).rows;
    return {registrations:rows.map(row=>({id:row.id,kind:row.kind,format:row.format,title:row.declaration?.title??this.suggest(row).title,revision:Number(row.revision),updatedAt:row.updated_at.toISOString()}))};
  }
  /** Steps 3, 4 and 6: record the mapping, units, extent and rights the administrator confirmed. */
  async declare(id:string,expectedRevision:number,input:unknown,actor:string){
    const row=await this.transaction(async client=>{
      const current=await this.registration(id,client,true);
      if(current.state!=='INSPECTED')fail('registration_closed',409,'This registration is finished.');
      if(Number(current.revision)!==Revision.parse(expectedRevision))fail('registration_changed',409,'Someone else changed this registration. Reload it and apply your change again.');
      // The source and its kind were fixed when it was inspected; a declaration cannot point somewhere else.
      const declaration=DatasetDeclarationSchema.parse({...(input as object),kind:current.kind,format:current.format,access:current.access});
      await client.query('UPDATE rockexplorer.catalogue_registrations SET declaration=$2::jsonb,revision=revision+1,updated_at=clock_timestamp() WHERE id=$1',[current.id,JSON.stringify(declaration)]);
      await this.audit(client,actor,'registration.declared','registration',current.id,{key:declaration.key,crs:declaration.crs,revision:Number(current.revision)+1});
      return this.registration(id,client);
    });
    return this.view(row);
  }
  private async declared(id:string){
    const row=await this.registration(id);
    if(row.state!=='INSPECTED')fail('registration_closed',409,'This registration is finished.');
    const declaration=row.declaration??fail('registration_undeclared',422,'Confirm the mapping, units and rights first.');
    return {row,declaration:declaration as DatasetDeclaration,region:await this.region(row.region_id)};
  }
  /** WFS features are fetched once, under the remote-source controls, into a file the worker then reads like any other. */
  private async fetchWfs(declaration:DatasetDeclaration,most:number):Promise<{file:StoredFile;sha256:string;byteSize:number}>{
    const access=declaration.access as {url:string;layer?:string},layer=access.layer??fail('wfs_layer',422,'Choose which feature type of the service to import.');
    await mkdir(this.storage.uploadRoot,{recursive:true,mode:0o700});
    const path=join(this.storage.uploadRoot,'wfs-'+randomUUID()+'.geojson'),features:unknown[]=[],signal=AbortSignal.timeout(600_000);
    let bytes=0;
    for(let start=0;features.length<most;start+=1000){
      const url=publicSourceUrl(access.url);
      for(const [key,value] of Object.entries({SERVICE:'WFS',VERSION:'2.0.0',REQUEST:'GetFeature',TYPENAMES:layer,OUTPUTFORMAT:'application/json',COUNT:'1000',STARTINDEX:String(start),...(declaration.crs?{SRSNAME:declaration.crs}:{})}))url.searchParams.set(key,value);
      const answer=await explain(()=>this.remote(url,{accept:'application/geo+json, application/json',limit:32*1024*1024},signal));
      if(answer.status!==200)fail('wfs_unavailable',502,`The service answered ${answer.status} when asked for features.`);
      bytes+=answer.bytes.byteLength;
      if(bytes>256*1024*1024)fail('dataset_too_large',413,'The service returned more than this installation imports from one feature type.');
      let page:{features?:unknown[]};
      try{page=JSON.parse(new TextDecoder().decode(answer.bytes));}catch{page=fail('wfs_not_geojson',422,'The service did not answer in GeoJSON. Only WFS services that offer application/json are supported.');}
      if(!Array.isArray(page.features))fail('wfs_not_geojson',422,'The service did not answer with a feature collection.');
      features.push(...page.features!);
      if(page.features!.length<1000)break;
    }
    const text=JSON.stringify({type:'FeatureCollection',features});
    await writeFile(path,text,{flag:'wx',mode:0o600});
    return {file:{name:layer.replace(/[^A-Za-z0-9._-]+/gu,'_')+'.geojson',path},sha256:sha256(text),byteSize:Buffer.byteLength(text)};
  }
  /** Step 5: a sample of what the declaration yields, and where the source lies. Nothing is stored. */
  async preview(id:string){
    const {row,declaration,region}=await this.declared(id),systems=region.configuration.coordinateSystems,system=declaration.crs?resolveCoordinateSystem(declaration.crs,systems):undefined;
    const extent=row.inspection.extent.native&&system?geographicExtent(row.inspection.extent.native,system):row.inspection.extent.geographic;
    const base={regionId:region.id,extent,footprints:[] as Footprint[],features:[] as CatalogueFeature[],summary:null as IngestSummary|null};
    if(row.access.type==='REMOTE'&&declaration.format!=='WFS')return base;
    if(!VECTOR.has(declaration.format)){
      // Each file's ground footprint, where the files state the system the declaration confirms.
      if(!system||row.inspection.crs.declared!==declaration.crs)return base;
      const source=await this.source(row.access,declaration.format);
      const {footprints}=await explain(()=>this.tasks.inspect({files:source.files,format:declaration.format,systems,region:region.bounds}));
      return {...base,footprints:footprints.slice(0,2000)};
    }
    if(!system)fail('dataset_invalid',422,'Confirm the coordinate system first; the features cannot be placed without it.');
    const fetched=declaration.format==='WFS'?await this.fetchWfs(declaration,2000):undefined;
    try{
      const files=fetched?[fetched.file]:(await this.source(row.access,declaration.format)).files,features:CatalogueFeature[]=[];
      const summary=await explain(()=>this.tasks.ingest({files,declaration:fetched?{...declaration,format:'GEOJSON'} as DatasetDeclaration:declaration,systems,region:region.bounds,limit:20_000,sample:20_000},
        async batch=>{for(const feature of batch)if(features.length<300)features.push(feature);}));
      return {...base,features,summary};
    }finally{if(fetched)await rm(fetched.file.path,{force:true});}
  }
  /** Step 7: how much ground, storage and processing this dataset means on the region's grid. */
  async estimate(id:string){
    const {row,declaration,region}=await this.declared(id),validation=this.validate(region,row.inspection,declaration),systems=region.configuration.coordinateSystems;
    const system=declaration.crs?resolveCoordinateSystem(declaration.crs,systems):undefined,grid=region.configuration.grid,gridSystem=resolveCoordinateSystem(grid.crs,systems)!;
    const extent=row.inspection.extent.native&&system?geographicExtent(row.inspection.extent.native,system):row.inspection.extent.geographic;
    const clipped:Box|null=extent&&overlaps(extent,region.bounds)?[Math.max(extent[0],region.bounds[0]),Math.max(extent[1],region.bounds[1]),Math.min(extent[2],region.bounds[2]),Math.min(extent[3],region.bounds[3])]:null;
    let cells=0,approximate=false;
    if(clipped){
      const covering=cellsCovering(grid,projector(gridSystem),[rectangle(clipped) as [number,number][][]],100_000);
      cells=new Set(covering.cells.map(cellKey)).size;
      if(covering.truncated){
        // Too many to enumerate here: the count comes from the area instead and is marked as an approximation.
        const transform=projector(gridSystem),[x0,y0]=transform.forward([clipped[0],clipped[1]]),[x1,y1]=transform.forward([clipped[2],clipped[3]]);
        cells=Math.ceil(Math.abs((x1-x0)*(y1-y0))/grid.cellSizeMetres**2);approximate=true;
      }
    }
    const sourceBytes=row.inspection.byteSize,features=row.inspection.structure.layers.reduce((sum,layer)=>sum+(layer.features??0),0);
    const limits=new Map(region.configuration.detectors.map(entry=>[entry.key,entry.limits]));
    return {regionId:region.id,grid:{crs:grid.crs,cellSizeMetres:grid.cellSizeMetres},cells,approximate,sourceBytes,
      // Uploaded files are kept; mounted and remote sources are read in place. Imported features take roughly this much.
      storageBytes:(row.access.type==='UPLOAD'?sourceBytes??0:0)+(VECTOR.has(declaration.format)?features*900:0),
      detectors:validation.detectors.map(entry=>{
        const definition=detector(entry.key)!,work=definition.extent==='CELL'?cells:1,perDay=limits.get(entry.key)?.cellsPerDay??20_000;
        return {key:entry.key,title:entry.title,eligible:entry.eligible,reason:entry.reason,selected:entry.selected,units:entry.eligible?work:0,
          seconds:entry.eligible?Math.round(work*definition.resources.typicalCellSeconds):0,memoryMegabytes:definition.resources.memoryMegabytes,
          scratchBytes:entry.eligible?Math.round(Math.min(work,limits.get(entry.key)?.concurrent??1)*definition.resources.scratchMegabytesPerCell*1024*1024):0,
          days:entry.eligible&&definition.extent==='CELL'?Math.ceil(work/perDay):0};
      })};
  }
  /** Step 8: make the declaration an edition and the dataset active, with the chosen detectors. Replay-safe. */
  activate(id:string,expectedRevision:number,mutationId:string,detectors:unknown,actor:string,waitMilliseconds?:number){
    return this.patient('activate:'+Uuid.parse(id)+':'+Uuid.parse(mutationId),()=>this.activateNow(id,expectedRevision,mutationId,detectors,actor),waitMilliseconds);
  }
  private async activateNow(id:string,expectedRevision:number,mutationId:string,detectors:unknown,actor:string){
    const chosen=z.array(z.string().max(64)).max(32).parse(detectors);
    const row=await this.registration(id);
    if(row.state==='ACTIVATED'&&row.edition_id)return this.editionResult(row.edition_id,false);
    const {declaration:stored,region}=await this.declared(id);
    if(Number(row.revision)!==Revision.parse(expectedRevision))fail('registration_changed',409,'Someone else changed this registration. Reload it and apply your change again.');
    const declaration=DatasetDeclarationSchema.parse({...stored,detectors:[...new Set(chosen)].sort()}),source=await this.source(row.access,declaration.format);
    // The source is inspected again now: the edition describes the files as they are when it is made.
    const inspected=source.files.length?await explain(()=>this.tasks.inspect({files:source.files,format:declaration.format,systems:region.configuration.coordinateSystems,region:region.bounds}))
      :{inspection:row.inspection,footprints:[] as Footprint[]};
    const validation=this.validate(region,inspected.inspection,declaration),blocking=validation.issues.find(issue=>issue.severity==='ERROR');
    if(blocking)fail('dataset_invalid',422,blocking.detail);
    const result=await this.createEdition(region,declaration,source,inspected,actor,mutationId,async client=>{
      const closed=await client.query("UPDATE rockexplorer.catalogue_registrations SET state='ACTIVATED',declaration=$2::jsonb,revision=revision+1,updated_at=clock_timestamp() WHERE id=$1 AND state='INSPECTED' AND revision=$3",
        [row.id,JSON.stringify(declaration),expectedRevision]);
      if(!closed.rowCount)fail('registration_changed',409,'Someone else changed this registration. Reload it and apply your change again.');
    },row.id);
    return {...result,warnings:validation.issues.filter(issue=>issue.severity==='WARNING')};
  }
  async abandon(id:string,expectedRevision:number,actor:string){
    const discarded=await this.transaction(async client=>{
      const row=await this.registration(id,client,true);
      if(row.state==='ABANDONED')return [];
      if(row.state!=='INSPECTED')fail('registration_closed',409,'This registration became a dataset and cannot be discarded.');
      if(Number(row.revision)!==Revision.parse(expectedRevision))fail('registration_changed',409,'Someone else changed this registration. Reload it first.');
      await client.query("UPDATE rockexplorer.catalogue_registrations SET state='ABANDONED',revision=revision+1,updated_at=clock_timestamp() WHERE id=$1",[row.id]);
      await this.audit(client,actor,'registration.abandoned','registration',row.id,{});
      if(row.access.type!=='UPLOAD')return [];
      // Only files no edition uses are removed, and only if no other open registration names the same group.
      const shared=(await client.query("SELECT 1 FROM rockexplorer.catalogue_registrations WHERE state='INSPECTED' AND access->>'uploadId'=$1 AND id<>$2",[row.access.uploadId,row.id])).rowCount;
      if(shared)return [];
      return (await client.query<{id:string}>("UPDATE rockexplorer.catalogue_uploads SET state='DISCARDED' WHERE group_id=$1 AND state='STORED' RETURNING id",[row.access.uploadId])).rows.map(upload=>upload.id);
    });
    for(const upload of discarded)await rm(join(this.storage.uploadRoot,upload),{force:true});
    return {id,abandoned:true,filesRemoved:discarded.length};
  }

  // ── Editions ──────────────────────────────────────────────────────────────────────────────────────────────────
  private async editionResult(editionId:string,created:boolean){
    const row=(await this.pool.query<{edition:unknown;dataset_id:string;revision:string;state:string}>(`SELECT edition.edition,dataset.id dataset_id,dataset.revision,dataset.state
      FROM rockexplorer.catalogue_editions edition JOIN rockexplorer.catalogue_datasets dataset ON dataset.id=edition.dataset_id WHERE edition.id=$1`,[editionId])).rows[0];
    if(!row)fail('edition_unknown',404,'There is no edition with that identifier.');
    return {created,edition:DatasetEditionSchema.parse(row!.edition),dataset:{id:row!.dataset_id,revision:Number(row!.revision),state:row!.state}};
  }
  private async createEdition(region:Region,declaration:DatasetDeclaration,source:Source,inspected:{inspection:DatasetInspection;footprints:Footprint[]}|undefined,actor:string,mutationId:string,
    within?:(client:PoolClient)=>Promise<void>,registrationId?:string){
    const replay=(await this.pool.query<{id:string}>('SELECT id FROM rockexplorer.catalogue_editions WHERE created_by=$1 AND mutation_id=$2',[actor,mutationId])).rows[0];
    if(replay)return this.editionResult(replay.id,false);
    const systems=region.configuration.coordinateSystems,vector=VECTOR.has(declaration.format),at=()=>new Date().toISOString(),detectors=[...new Set(declaration.detectors)].sort();
    const transformations:DatasetEdition['transformations']=[];
    const step=(name:DatasetEdition['transformations'][number]['step'],detail:string)=>transformations.push({step:name,detail:detail.slice(0,1000),at:at()});
    const hashed:{name:string;byteSize:number;sha256:string;storage:string;location:string;uploadId?:string}[]=[];
    for(const file of source.files)hashed.push({name:file.name,storage:file.storage,location:file.location,...(file.uploadId?{uploadId:file.uploadId}:{}),...await hashFile(file.path)});
    if(inspected)step('INSPECTED',`${inspected.inspection.format}; coordinate system ${inspected.inspection.crs.declared??'not stated by the source'}`);
    const fetched=declaration.format==='WFS'?await this.fetchWfs(declaration,this.storage.featureLimit):undefined;
    if(fetched)hashed.push({name:fetched.file.name,byteSize:fetched.byteSize,sha256:fetched.sha256,storage:'REMOTE',location:(declaration.access as {url:string}).url.replace(/^https:\/\//u,'')});
    const contentSha256=sha256(canonicalJson({declaration,files:hashed.map(({name,byteSize,sha256:digest})=>({name,byteSize,sha256:digest}))})),editionId=randomUUID();
    try{
      const outcome=await this.transaction(async client=>{
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended('rockexplorer:dataset:'||$1||':'||$2,0))",[region.id,declaration.key]);
        await client.query('SET LOCAL statement_timeout=0');
        let dataset=(await client.query<{id:string;kind:string;active_edition_id:string|null;state:string}>('SELECT id,kind,active_edition_id,state FROM rockexplorer.catalogue_datasets WHERE region_id=$1 AND key=$2 FOR UPDATE',
          [region.id,declaration.key])).rows[0];
        if(dataset&&dataset.kind!==declaration.kind)fail('dataset_kind_changed',409,`${declaration.key} is already a ${dataset.kind.toLowerCase().replace('_',' ')} dataset. Use another key.`);
        if(!dataset){
          const id=randomUUID();
          await client.query('INSERT INTO rockexplorer.catalogue_datasets(id,region_id,key,kind,title,created_by) VALUES($1,$2,$3,$4,$5,$6)',[id,region.id,declaration.key,declaration.kind,declaration.title,actor]);
          dataset={id,kind:declaration.kind,active_edition_id:null,state:'ACTIVE'};
        }
        const same=(await client.query<{id:string}>('SELECT id FROM rockexplorer.catalogue_editions WHERE dataset_id=$1 AND content_sha256=$2',[dataset.id,contentSha256])).rows[0];
        if(same){
          // The same content is the same edition. It becomes the active one again if another had replaced it.
          if(dataset.active_edition_id!==same.id){
            await client.query('UPDATE rockexplorer.catalogue_datasets SET active_edition_id=$2,detectors=$3,revision=revision+1,updated_at=clock_timestamp() WHERE id=$1',[dataset.id,same.id,detectors]);
            await client.query(`INSERT INTO rockexplorer.catalogue_dataset_events(dataset_id,edition_id,action,detectors,actor_user_id,mutation_id) VALUES($1,$2,'EDITION_ACTIVATED',$3,$4,$5)`,
              [dataset.id,same.id,detectors,actor,mutationId]);
          }
          if(within)await within(client);
          if(registrationId)await client.query('UPDATE rockexplorer.catalogue_registrations SET edition_id=$2 WHERE id=$1',[registrationId,same.id]);
          return {id:same.id,created:false};
        }
        // Features first: the edition row is written once, complete, after what it describes is known.
        let summary:IngestSummary|undefined,ordinal=0;
        const files=fetched?[fetched.file]:source.files;
        if(vector){
          summary=await explain(()=>this.tasks.ingest({files,declaration:fetched?{...declaration,format:'GEOJSON'} as DatasetDeclaration:declaration,systems,region:region.bounds,limit:this.storage.featureLimit},async batch=>{
            await client.query(`INSERT INTO rockexplorer.catalogue_features(edition_id,ordinal,source_key,class,suitability,name,properties,geometry)
              SELECT $1,item.ordinal,item.source_key,item.class,item.suitability,item.name,item.properties,
                CASE WHEN ST_IsValid(item.shape) THEN item.shape ELSE ST_MakeValid(item.shape) END
              FROM (SELECT ordinal,source_key,class,suitability,name,properties,ST_SetSRID(ST_GeomFromGeoJSON(geometry),4326) shape
                FROM unnest($2::int[],$3::text[],$4::text[],$5::text[],$6::text[],$7::jsonb[],$8::text[]) AS t(ordinal,source_key,class,suitability,name,properties,geometry)) item
              WHERE NOT ST_IsEmpty(item.shape)`,
              [editionId,batch.map(()=>ordinal++),batch.map(feature=>feature.sourceKey),batch.map(feature=>feature.class),batch.map(feature=>feature.suitability),batch.map(feature=>feature.name),
                batch.map(feature=>JSON.stringify(feature.properties)),batch.map(feature=>JSON.stringify(feature.geometry))]);
          }));
          if(!summary.kept)fail('dataset_invalid',422,summary.read?'None of the features in this source can be used: they lie outside the region or have no usable position.':'The source has no features.');
          if(declaration.crs!=='EPSG:4326')step('REPROJECTED',`${declaration.crs} to EPSG:4326`);
          if(summary.outside)step('CLIPPED',`${summary.outside} feature${summary.outside===1?'':'s'} outside the region left out`);
          step('FIELDS_MAPPED',`identifier ${declaration.mapping.fields.id??'from content'}; name ${declaration.mapping.fields.name??'name'}`);
          step('CLASSIFIED',`${declaration.mapping.rules.length} rule${declaration.mapping.rules.length===1?'':'s'}; ${Object.entries(summary.classes).map(([name,count])=>`${name} ${count}`).join(', ')}`);
          step('IMPORTED',`${summary.kept} of ${summary.read} records; ${summary.unusable} unusable, ${summary.duplicates} repeated`);
        }
        if((declaration.kind==='ELEVATION'||declaration.kind==='POINT_CLOUD')&&declaration.vertical&&declaration.vertical.unit!=='metre'&&declaration.vertical.unit!=='UNKNOWN')
          step('UNITS_CONVERTED',`heights are read in ${declaration.vertical.unit} and converted to metres when processed`);
        // Where the edition has data: file footprints, imported features or the service's stated extent, inside the region.
        const system=declaration.crs?resolveCoordinateSystem(declaration.crs,systems):undefined;
        const located=inspected&&system&&inspected.inspection.crs.declared!==declaration.crs&&inspected.inspection.extent.native?[geographicExtent(inspected.inspection.extent.native,system)]
          :inspected?.footprints.length?inspected.footprints.map(footprint=>footprint.geographic):[summary?.bounds??inspected?.inspection.extent.geographic??null];
        const boxes=located.filter((box):box is Box=>Boolean(box)).map(([w,s,e,n]):Box=>w===e||s===n?[w-0.0005,s-0.0005,e+0.0005,n+0.0005]:[w,s,e,n]);
        // A provider with a declared extent has no files to place: the extent itself, inside the region, is its coverage.
        if(!boxes.length&&declaration.extent)boxes.push(region.bounds);
        const coverage=(await client.query<{coverage:string|null}>(`
          WITH region AS (SELECT coverage FROM rockexplorer.regional_configurations WHERE region_id=$1 AND revision=$2),
            data AS (SELECT ST_UnaryUnion(ST_Collect(ST_MakeEnvelope(w,s,e,n,4326))) shape FROM unnest($3::float8[],$4::float8[],$5::float8[],$6::float8[]) AS t(w,s,e,n)),
            limited AS (SELECT CASE WHEN $7::text IS NULL THEN data.shape ELSE ST_Intersection(data.shape,ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON($7),4326))) END shape FROM data)
          SELECT ST_AsGeoJSON(ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_Intersection(limited.shape,region.coverage)),3)),7) coverage FROM limited,region WHERE limited.shape IS NOT NULL`,
          [region.id,region.revision,boxes.map(box=>box[0]),boxes.map(box=>box[1]),boxes.map(box=>box[2]),boxes.map(box=>box[3]),declaration.extent?JSON.stringify(declaration.extent):null])).rows[0]?.coverage;
        const area=coverage?JSON.parse(coverage) as {coordinates:unknown[]}:null,covered=area&&area.coordinates.length?area:null;
        if(declaration.extent)step('CLIPPED','limited to the declared extent');
        const eligibility=processingEligibility(declaration,systems),reasons=[...eligibility.reasons];
        if(boxes.length&&!covered)reasons.push('OUTSIDE_REGION');
        step('VALIDATED',reasons.length?`not processed: ${reasons.join(', ')}`:'eligible for processing');
        const sequence=Number((await client.query<{next:string}>('SELECT COALESCE(max(sequence),0)+1 next FROM rockexplorer.catalogue_editions WHERE dataset_id=$1',[dataset.id])).rows[0]!.next);
        const edition=DatasetEditionSchema.parse({schemaVersion:1,contract:DATASET_CATALOGUE_CONTRACT,editionId,datasetId:dataset.id,regionId:region.id,regionRevision:region.revision,sequence,declaration,
          source:{identity:source.identity,version:source.version,files:hashed.map(({name,byteSize,sha256:digest})=>({name,byteSize,sha256:digest}))},contentSha256,transformations,coverage:covered,
          capabilities:datasetCapabilities(declaration,inspected?.inspection) as DatasetCapability[],features:summary?.kept??null,processing:{eligible:reasons.length===0,reasons},
          createdAt:at(),createdBy:actor,supersedes:dataset.active_edition_id});
        await client.query(`INSERT INTO rockexplorer.catalogue_editions(id,dataset_id,sequence,region_revision,content_sha256,edition,coverage,processing_eligible,feature_count,supersedes,mutation_id,created_by)
          VALUES($1,$2,$3,$4,$5,$6::jsonb,CASE WHEN $7::text IS NULL THEN NULL ELSE ST_SetSRID(ST_GeomFromGeoJSON($7),4326) END,$8,$9,$10,$11,$12)`,
          [editionId,dataset.id,sequence,region.revision,contentSha256,JSON.stringify(edition),covered?JSON.stringify(covered):null,edition.processing.eligible,edition.features,dataset.active_edition_id,mutationId,actor]);
        const footprints=new Map((inspected?.footprints??[]).map(footprint=>[footprint.name,inspected!.inspection.crs.declared===declaration.crs?footprint.geographic:null]));
        if(hashed.length)await client.query(`INSERT INTO rockexplorer.catalogue_edition_files(edition_id,ordinal,name,byte_size,sha256,storage,location,footprint)
          SELECT $1,t.ordinal,t.name,t.byte_size,t.sha256,t.storage,t.location,CASE WHEN t.w IS NULL THEN NULL ELSE ST_MakeEnvelope(t.w,t.s,t.e,t.n,4326) END
          FROM unnest($2::int[],$3::text[],$4::bigint[],$5::text[],$6::text[],$7::text[],$8::float8[],$9::float8[],$10::float8[],$11::float8[]) AS t(ordinal,name,byte_size,sha256,storage,location,w,s,e,n)`,
          [editionId,hashed.map((_,index)=>index),hashed.map(file=>file.name),hashed.map(file=>file.byteSize),hashed.map(file=>file.sha256),hashed.map(file=>file.storage),hashed.map(file=>file.location),
            ...[0,1,2,3].map(index=>hashed.map(file=>footprints.get(file.name)?.[index]??null))]);
        const uploads=hashed.flatMap(file=>file.uploadId?[file.uploadId]:[]);
        if(uploads.length)await client.query("UPDATE rockexplorer.catalogue_uploads SET state='IN_EDITION' WHERE id=ANY($1::uuid[])",[uploads]);
        // Uploaded sources of an edition are retained files: recovery captures list them and restores verify them.
        for(const file of hashed)if(file.uploadId&&file.byteSize>0)await recordGeographicArtifact(client,{kind:'CATALOGUE_SOURCE',key:file.location,sha256:file.sha256,byteSize:file.byteSize});
        await client.query("UPDATE rockexplorer.catalogue_datasets SET active_edition_id=$2,title=$3,detectors=$4,state=CASE WHEN state='RETIRED' THEN 'ACTIVE' ELSE state END,revision=revision+1,updated_at=clock_timestamp() WHERE id=$1",
          [dataset.id,editionId,declaration.title,detectors]);
        await client.query(`INSERT INTO rockexplorer.catalogue_dataset_events(dataset_id,edition_id,action,detectors,actor_user_id,mutation_id) VALUES($1,$2,'EDITION_ACTIVATED',$3,$4,$5)`,
          [dataset.id,editionId,detectors,actor,mutationId]);
        await this.audit(client,actor,'edition.activated','dataset',dataset.id,{editionId,sequence,contentSha256,key:declaration.key,regionId:region.id,features:edition.features,processing:edition.processing,supersedes:dataset.active_edition_id});
        if(within)await within(client);
        if(registrationId)await client.query('UPDATE rockexplorer.catalogue_registrations SET edition_id=$2 WHERE id=$1',[registrationId,editionId]);
        return {id:editionId,created:true};
      });
      return this.editionResult(outcome.id,outcome.created);
    }finally{if(fetched)await rm(fetched.file.path,{force:true});}
  }

  // ── Datasets ──────────────────────────────────────────────────────────────────────────────────────────────────
  async datasets(regionId:string){
    await this.region(regionId);
    const rows=(await this.pool.query<{id:string;key:string;kind:string;title:string;state:string;revision:string;detectors:string[];updated_at:Date;edition:unknown;editions:string}>(`
      SELECT dataset.id,dataset.key,dataset.kind,dataset.title,dataset.state,dataset.revision,dataset.detectors,dataset.updated_at,edition.edition,
        (SELECT count(*) FROM rockexplorer.catalogue_editions other WHERE other.dataset_id=dataset.id) editions
      FROM rockexplorer.catalogue_datasets dataset LEFT JOIN rockexplorer.catalogue_editions edition ON edition.id=dataset.active_edition_id
      WHERE dataset.region_id=$1 ORDER BY dataset.state='RETIRED',dataset.kind,dataset.title`,[regionId])).rows;
    return {regionId,datasets:rows.map(row=>{
      const edition=row.edition?DatasetEditionSchema.parse(row.edition):null;
      return {id:row.id,key:row.key,kind:row.kind,title:row.title,state:row.state,revision:Number(row.revision),detectors:row.detectors,updatedAt:row.updated_at.toISOString(),editions:Number(row.editions),
        edition:edition&&{editionId:edition.editionId,sequence:edition.sequence,format:edition.declaration.format,crs:edition.declaration.crs,vertical:edition.declaration.vertical,
          resolutionMetres:edition.declaration.resolutionMetres,acquired:edition.declaration.acquired,rights:edition.declaration.rights,capabilities:edition.capabilities,features:edition.features,
          processing:edition.processing,files:edition.source.files.length,byteSize:edition.source.files.reduce((sum,file)=>sum+file.byteSize,0),source:edition.source.identity,createdAt:edition.createdAt}};
    })};
  }
  async dataset(id:string){
    const dataset=(await this.pool.query<{id:string;region_id:string;key:string;kind:string;title:string;state:string;revision:string;detectors:string[];active_edition_id:string|null}>(
      'SELECT id,region_id,key,kind,title,state,revision,detectors,active_edition_id FROM rockexplorer.catalogue_datasets WHERE id=$1',[Uuid.parse(id)])).rows[0];
    if(!dataset)fail('dataset_unknown',404,'There is no dataset with that identifier.');
    const editions=(await this.pool.query<{edition:unknown}>('SELECT edition FROM rockexplorer.catalogue_editions WHERE dataset_id=$1 ORDER BY sequence DESC LIMIT 100',[id])).rows.map(row=>DatasetEditionSchema.parse(row.edition));
    const events=(await this.pool.query<{action:string;edition_id:string|null;detectors:string[];actor_user_id:string;occurred_at:Date}>(
      'SELECT action,edition_id,detectors,actor_user_id,occurred_at FROM rockexplorer.catalogue_dataset_events WHERE dataset_id=$1 ORDER BY id DESC LIMIT 100',[id])).rows;
    // What the edition in use allows, so a change of detectors is offered only where it can be accepted.
    const active=editions.find(edition=>edition.editionId===dataset!.active_edition_id);
    // A retired region runs no detectors, so nothing is offered there.
    const region=active?await this.region(dataset!.region_id).catch(error=>{if(error instanceof CatalogueError&&error.code==='region_unknown')return undefined;throw error;}):undefined;
    const eligibility=active&&region?this.eligibility(region,active,dataset!.detectors):[];
    return {id:dataset!.id,regionId:dataset!.region_id,key:dataset!.key,kind:dataset!.kind,title:dataset!.title,state:dataset!.state,revision:Number(dataset!.revision),detectors:dataset!.detectors,
      activeEditionId:dataset!.active_edition_id,eligibility,editions,events:events.map(event=>({action:event.action,editionId:event.edition_id,detectors:event.detectors,actor:event.actor_user_id,at:event.occurred_at.toISOString()}))};
  }
  /** Pause, resume or retire a dataset, or change which detectors run on it. History is kept; nothing is deleted. */
  async change(id:string,expectedRevision:number,input:unknown,mutationId:string,actor:string){
    const request=z.discriminatedUnion('action',[z.object({action:z.enum(['PAUSE','RESUME','RETIRE'])}).strict(),
      z.object({action:z.literal('DETECTORS'),detectors:z.array(z.string().max(64)).max(32)}).strict()]).parse(input);
    Uuid.parse(mutationId);
    await this.transaction(async client=>{
      if((await client.query('SELECT 1 FROM rockexplorer.catalogue_dataset_events WHERE actor_user_id=$1 AND mutation_id=$2',[actor,mutationId])).rowCount)return;
      const row=(await client.query<{region_id:string;state:string;revision:string;active_edition_id:string|null;edition:unknown}>(`SELECT dataset.region_id,dataset.state,dataset.revision,dataset.active_edition_id,edition.edition
        FROM rockexplorer.catalogue_datasets dataset LEFT JOIN rockexplorer.catalogue_editions edition ON edition.id=dataset.active_edition_id WHERE dataset.id=$1 FOR UPDATE OF dataset`,[Uuid.parse(id)])).rows[0];
      if(!row)fail('dataset_unknown',404,'There is no dataset with that identifier.');
      if(Number(row!.revision)!==Revision.parse(expectedRevision))fail('dataset_changed',409,'Someone else changed this dataset. Reload it and apply your change again.');
      if(request.action==='DETECTORS'){
        const region=await this.region(row!.region_id,client),edition=row!.edition?DatasetEditionSchema.parse(row!.edition):fail('dataset_without_edition',409,'This dataset has no edition yet.');
        const chosen=[...new Set(request.detectors)].sort(),configured=new Map(region.configuration.detectors.map(entry=>[entry.key,entry.enabled]));
        for(const key of chosen){
          const definition=detector(key)??fail('detector_unknown',422,`This release has no detector called ${key}.`);
          const eligibility=detectorEligibility(definition,edition);
          if(!configured.get(key))fail('detector_ineligible',422,`${definition.title} is not configured for this region.`);
          if(!eligibility.eligible)fail('detector_ineligible',422,`${definition.title} cannot run on this dataset: ${DETECTOR_REASONS[eligibility.reason??'']??'it does not qualify'}.`);
        }
        await client.query('UPDATE rockexplorer.catalogue_datasets SET detectors=$2,revision=revision+1,updated_at=clock_timestamp() WHERE id=$1',[id,chosen]);
        await client.query(`INSERT INTO rockexplorer.catalogue_dataset_events(dataset_id,edition_id,action,detectors,actor_user_id,mutation_id) VALUES($1,$2,'DETECTORS_CHANGED',$3,$4,$5)`,[id,row!.active_edition_id,chosen,actor,mutationId]);
        await this.audit(client,actor,'dataset.detectors','dataset',id,{detectors:chosen});
        return;
      }
      const next=request.action==='PAUSE'?'PAUSED':request.action==='RESUME'?'ACTIVE':'RETIRED',allowed=request.action==='PAUSE'?['ACTIVE']:request.action==='RESUME'?['PAUSED','RETIRED']:['ACTIVE','PAUSED'];
      if(!allowed.includes(row!.state))fail('dataset_state',409,`A dataset that is ${row!.state.toLowerCase()} cannot be ${request.action==='PAUSE'?'paused':request.action==='RESUME'?'resumed':'retired'}.`);
      await client.query('UPDATE rockexplorer.catalogue_datasets SET state=$2,revision=revision+1,updated_at=clock_timestamp() WHERE id=$1',[id,next]);
      await client.query(`INSERT INTO rockexplorer.catalogue_dataset_events(dataset_id,edition_id,action,actor_user_id,mutation_id) VALUES($1,$2,$3,$4,$5)`,
        [id,row!.active_edition_id,request.action==='PAUSE'?'PAUSED':request.action==='RESUME'?'RESUMED':'RETIRED',actor,mutationId]);
      await this.audit(client,actor,'dataset.'+next.toLowerCase(),'dataset',id,{});
    });
    return this.dataset(id);
  }
  // ── Processing ────────────────────────────────────────────────────────────────────────────────────────────────
  private async editionRow(editionId:string){
    const row=(await this.pool.query<{dataset_id:string;region_id:string;content_sha256:string;edition:unknown;coverage:string|null;processing_eligible:boolean}>(`
      SELECT edition.dataset_id,dataset.region_id,edition.content_sha256,edition.edition,ST_AsGeoJSON(edition.coverage,7) coverage,edition.processing_eligible
      FROM rockexplorer.catalogue_editions edition JOIN rockexplorer.catalogue_datasets dataset ON dataset.id=edition.dataset_id WHERE edition.id=$1`,[Uuid.parse(editionId)])).rows[0];
    if(!row)fail('edition_unknown',404,'There is no edition with that identifier.');
    return {...row!,edition:DatasetEditionSchema.parse(row!.edition)};
  }
  private gridOf(region:Region){
    const grid=region.configuration.grid,system=resolveCoordinateSystem(grid.crs,region.configuration.coordinateSystems);
    if(!system)fail('grid_unresolved',409,"The region's processing grid uses a coordinate system this installation cannot resolve.");
    return {grid,system:system!,project:projector(system!)};
  }
  /**
   * The cells of the region's grid an edition has data in, in a stable order, each with the identity of what a job
   * for it would read. A cell's identity changes only when its own input does, so a new edition that adds or replaces
   * some files leaves every other cell's finished work standing.
   */
  async editionCells(editionId:string,after=0,limit=5000){
    const row=await this.editionRow(editionId),region=await this.region(row.region_id),{grid,project}=this.gridOf(region),declaration=row.edition.declaration;
    const head={contract:'topomare.geography.processing-cells.v1' as const,editionId,datasetId:row.dataset_id,regionId:region.id,regionRevision:region.revision,contentSha256:row.content_sha256,grid};
    if(!row.coverage)return {...head,total:0,truncated:false,cells:[] as {key:string;input:string}[],next:null as number|null};
    const {cells,truncated}=cellsCovering(grid,project,(JSON.parse(row.coverage) as {coordinates:[number,number][][][]}).coordinates,200_000);
    const reading=sha256(canonicalJson({format:declaration.format,crs:declaration.crs,vertical:declaration.vertical,resolutionMetres:declaration.resolutionMetres,mapping:declaration.mapping}));
    const files=(await this.pool.query<{sha256:string;w:number;s:number;e:number;n:number}>(`SELECT sha256,ST_XMin(footprint) w,ST_YMin(footprint) s,ST_XMax(footprint) e,ST_YMax(footprint) n
      FROM rockexplorer.catalogue_edition_files WHERE edition_id=$1 AND footprint IS NOT NULL ORDER BY ordinal`,[editionId])).rows;
    const touching=new Map<string,string[]>();
    if(files.length>1)for(const file of files){
      let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
      for(const u of [0,0.5,1])for(const v of [0,0.5,1]){
        const [x,y]=project.forward([file.w+(file.e-file.w)*u,file.s+(file.n-file.s)*v]);
        minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);
      }
      // A cell reads its margin too, so a file just across its edge is part of its input.
      const from=cellOf(grid,[minX-grid.overlapMetres,minY-grid.overlapMetres]),to=cellOf(grid,[maxX+grid.overlapMetres,maxY+grid.overlapMetres]);
      if((to.x-from.x+1)*(to.y-from.y+1)>2_000_000)continue;
      for(let y=from.y;y<=to.y;y++)for(let x=from.x;x<=to.x;x++){const key=cellKey({x,y}),list=touching.get(key);if(list)list.push(file.sha256);else touching.set(key,[file.sha256]);}
    }
    const start=z.number().int().min(0).max(10_000_000).parse(after),page=cells.slice(start,start+z.number().int().min(1).max(5000).parse(limit)).map(cell=>{
      const key=cellKey(cell),own=touching.get(key);
      return {key,input:sha256(reading+'\n'+(own?own.sort().join('\n'):row.content_sha256)).slice(0,32)};
    });
    return {...head,total:cells.length,truncated,cells:page,next:start+page.length<cells.length?start+page.length:null};
  }
  /** One cell's elevation on the region's grid, in metres: the cell and its overlap margin. */
  async editionElevation(editionId:string,key:string,resolution:number){
    const row=await this.editionRow(editionId),region=await this.region(row.region_id),{grid,system,project}=this.gridOf(region),declaration=row.edition.declaration;
    const resolutionMetres=z.number().min(0.1).max(1000).parse(resolution);
    if(!row.processing_eligible)fail('edition_not_processable',409,'This edition is not eligible for processing.');
    if(!row.edition.capabilities.includes('ELEVATION')||!['GEOTIFF','COG','ASCII_GRID'].includes(declaration.format))fail('edition_without_elevation',422,'This edition is not an elevation raster.');
    const source=declaration.crs?resolveCoordinateSystem(declaration.crs,region.configuration.coordinateSystems):undefined,unitMetres=verticalMetres(declaration.vertical?.unit);
    if(!source||unitMetres===undefined)fail('edition_not_processable',409,'This edition does not state its coordinate system and vertical unit.');
    if(declaration.mapping.raster.band!==1)fail('edition_band_unsupported',422,'Only the first band of an elevation raster can be read cell by cell.');
    const bounds=cellWindow(grid,parseCellKey(z.string().max(24).parse(key))),[minX,minY,maxX,maxY]=bounds,ring:[number,number][]=[];
    for(const [fromX,fromY,toX,toY] of [[minX,minY,maxX,minY],[maxX,minY,maxX,maxY],[maxX,maxY,minX,maxY],[minX,maxY,minX,minY]] as const)
      for(let step=0;step<4;step++)ring.push(project.inverse([fromX+(toX-fromX)*step/4,fromY+(toY-fromY)*step/4]));
    ring.push(ring[0]!);
    const files=(await this.pool.query<{name:string;sha256:string;storage:string;location:string}>(`SELECT name,sha256,storage,location FROM rockexplorer.catalogue_edition_files
      WHERE edition_id=$1 AND name ~* '\\.(tiff?|asc|grd)$' AND (footprint IS NULL OR ST_Intersects(footprint,ST_SetSRID(ST_GeomFromGeoJSON($2),4326))) ORDER BY ordinal LIMIT 17`,
      [editionId,JSON.stringify({type:'Polygon',coordinates:[ring]})])).rows;
    if(files.length>16)fail('edition_too_fragmented',422,'More than sixteen files cover this cell. Register the dataset with larger tiles.');
    const head={contract:'topomare.geography.elevation-window.v1' as const,editionId,contentSha256:row.content_sha256,cell:key,crs:grid.crs,bounds,resolutionMetres,unit:'metre' as const,
      encoding:'float32-le-base64' as const,files:files.map(file=>({name:file.name,sha256:file.sha256}))};
    if(!files.length)return {...head,width:0,height:0,validFraction:0,values:''};
    const stored:StoredFile[]=[];
    for(const file of files){
      if(file.storage==='UPLOAD')stored.push({name:file.name,path:join(this.storage.uploadRoot,file.location)});
      else if(file.storage==='MOUNT'){const at=file.location.indexOf(':');stored.push({name:file.name,path:(await this.confined(file.location.slice(0,at),file.location.slice(at+1))).target});}
      else fail('edition_remote',422,'A remote raster is not read cell by cell. Register its files instead.');
    }
    const raster=declaration.mapping.raster;
    const result=await explain(()=>this.tasks.elevation({files:stored,request:{source:source!,grid:system,bounds,resolutionMetres,scale:raster.scale,offset:raster.offset,unitMetres:unitMetres!,noData:raster.noData}}));
    return {...head,width:result.width,height:result.height,validFraction:result.valid/Math.max(1,result.width*result.height),values:result.values};
  }
  /** The features of a vector edition, a page at a time in their stored order. */
  async editionFeatures(editionId:string,after=-1,limit=500){
    const row=await this.editionRow(editionId),most=z.number().int().min(1).max(1000).parse(limit);
    const rows=(await this.pool.query<{ordinal:number;source_key:string;class:string;suitability:string|null;name:string|null;properties:Record<string,unknown>;geometry:string}>(`
      SELECT ordinal,source_key,class,suitability,name,properties,ST_AsGeoJSON(geometry,7) geometry FROM rockexplorer.catalogue_features WHERE edition_id=$1 AND ordinal>$2 ORDER BY ordinal LIMIT $3`,
      [editionId,z.number().int().min(-1).parse(after),most])).rows;
    return {contract:'topomare.geography.edition-features.v1' as const,editionId,datasetId:row.dataset_id,regionId:row.region_id,contentSha256:row.content_sha256,
      features:rows.map(feature=>({ordinal:feature.ordinal,sourceKey:feature.source_key,class:feature.class,suitability:feature.suitability,name:feature.name,properties:feature.properties,
        geometry:JSON.parse(feature.geometry) as unknown})),next:rows.length===most?rows[rows.length-1]!.ordinal:null};
  }
  /** Where each active dataset of a region has data, for the map. */
  async coverage(regionId:string){
    await this.region(regionId);
    const rows=(await this.pool.query<{id:string;key:string;kind:string;title:string;state:string;eligible:boolean;coverage:string|null}>(`
      SELECT dataset.id,dataset.key,dataset.kind,dataset.title,dataset.state,edition.processing_eligible eligible,ST_AsGeoJSON(ST_SimplifyPreserveTopology(edition.coverage,0.0002),6) coverage
      FROM rockexplorer.catalogue_datasets dataset JOIN rockexplorer.catalogue_editions edition ON edition.id=dataset.active_edition_id
      WHERE dataset.region_id=$1 AND dataset.state<>'RETIRED' AND edition.coverage IS NOT NULL ORDER BY dataset.kind,dataset.key`,[regionId])).rows;
    return {type:'FeatureCollection' as const,features:rows.map(row=>({type:'Feature' as const,id:row.id,
      properties:{datasetId:row.id,key:row.key,kind:row.kind,title:row.title,state:row.state,processingEligible:row.eligible},geometry:JSON.parse(row.coverage!) as unknown}))};
  }
}
const DETECTOR_REASONS:Record<string,string>={NOT_PROCESSABLE:'the dataset is not eligible for processing',MISSING_CAPABILITY:'it does not hold the kind of data this detector needs',
  TOO_COARSE:'its resolution is coarser than this detector accepts',UNKNOWN_RESOLUTION:'its resolution is not stated',NOT_CONFIGURED_FOR_REGION:'the region does not have this detector switched on'};
