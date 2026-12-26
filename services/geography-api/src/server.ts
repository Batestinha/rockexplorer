import type {WalkingRegion} from './walking-region.js';
import {join} from 'node:path';
import {GeographicApproachNetwork} from './approach-network.js';
import {archiveMapCatalog} from './map-catalog.js';
import {registerRetainedAssets} from './retained-assets.js';
import {ConfigurationSchema} from './configuration.js';
import {freezeGeographicPack} from './offline-freeze.js';
import {loadGeographicRegion} from '@topomare/geography-map-delivery';
import {GeographicSearchSnapshotSchema} from '@topomare/geography-contracts';
import {datasetRefreshStatus,requestDatasetCheck} from './dataset-refresh-service.js';
import {registerArchives} from './archives.js';
import Fastify,{type FastifyServerOptions} from 'fastify';
import {z} from 'zod';
import {createHash} from 'node:crypto';
import {GeographicSearchQuerySchema,GlobalGeographicResultSchema,publicGeography,CoordinateContextRequestSchema,IcnfIdentifyRequestSchema} from '@topomare/geography-contracts';
import {MapWaterReader,NationalTileCache,NationalTileService} from '@topomare/geography-map-delivery';
import type {DatabasePool} from './database.js';
import type {Configuration} from './configuration.js';
import {providerAuthorization,type ProviderCredentials} from './provider-auth.js';
import {registerMapProvider} from './map-provider.js';
import {MapLayerService} from './map-layer-service.js';
import {GeographyService} from './geography-service.js';
import {GeographicSearchService} from './geographic-search-service.js';
import {NavigationService} from './navigation-service.js';
import {LandContextService,landDatasetStatus,requestLandRefresh} from './land-context-service.js';
import {CADASTRAL_OVERLAY_ID,CadastralContextService} from './cadastral-context-service.js';
import {RockdevMapAppearanceService} from './map-appearance-service.js';
import {icnfCatalog,icnfTile,identifyIcnf} from './icnf-overlay-service.js';
import {overlayDisplayCatalog,overlayDisplayTile,overlayDisplayTileCache} from './overlay-display-service.js';
import {overlayCatalog,searchOverlayFeatures,identifyOverlayObjects,resolveOverlayObject,overlayTile} from './overlay-service.js';
import {landOverlayCatalog,LandOverlayService,isLandOverlay} from './land-overlay-service.js';
import {budgetMapRead,budgetOverlayTileRead} from './map-read-budget.js';
import {ImageryLandClip,imageryOtherTerritories} from './imagery-land-clip.js';
import {ProjectionError} from './errors.js';
import {ImageryWarmer} from './imagery-warmer.js';
import type {PoolClient} from 'pg';
import {CatalogueError,DatasetCatalogueService,type CatalogueStorage} from './dataset-catalogue-service.js';
import type {DatasetTasks} from './datasets/tasks.js';
import type {RemoteRead} from './datasets/remote.js';

/** The most one part of an uploaded dataset file may hold. */
export const UPLOAD_PART_BYTES=16*1024*1024;
export type ServerInput={regional?:WalkingRegion;pool:DatabasePool;configuration:Configuration;credentials:ProviderCredentials;archiveRoot:string;globalMapRoot:string;cacheRoot:string;geoapifyKey?:string;navigationOrigin?:string;serverOptions?:FastifyServerOptions;tls?:{key:string;cert:string};
  /** The dataset catalogue runs where its storage and worker are configured. */
  catalogue?:{storage:CatalogueStorage;tasks:DatasetTasks;remote?:RemoteRead}};
export function buildServer(input:ServerInput){
  const server=Fastify({...input.serverOptions,...(input.tls?{https:input.tls}:{}),logger:false,bodyLimit:256*1024,requestTimeout:65000});
  const authorize=providerAuthorization(input.credentials),authenticate=async(request:Parameters<typeof authorize>[0])=>{await authorize(request);};
  const pool=input.pool,config=input.configuration,layers=new MapLayerService(pool),search=new GeographicSearchService(pool),land=new LandContextService(pool),cadastre=new CadastralContextService(pool),appearance=new RockdevMapAppearanceService(pool);
  const global=new GeographyService(config.geography,input.globalMapRoot,input.geoapifyKey,pool),navigation=input.navigationOrigin?new NavigationService(input.navigationOrigin,fetch,config.national.territory):undefined;
  const mapWaterSources=config.national.sources.flatMap(s=>s.role==='VECTOR_BASEMAP'&&'archiveUrl' in s&&'archiveSha256' in s&&'archiveByteSize' in s?[s]:[]);
  const landClip=new ImageryLandClip(pool,input.archiveRoot&&mapWaterSources.length?new MapWaterReader(mapWaterSources,input.archiveRoot):undefined,imageryOtherTerritories(config.national));
  const tiles=new NationalTileService(config.national,new NationalTileCache(pool,input.cacheRoot),{archiveRoot:input.archiveRoot,finishImagery:(bytes,z,x,y)=>landClip.apply(bytes,z,x,y),publishedImagery:{candidates:(revision,z,x,y)=>layers.imageryCandidates(revision,z,x,y)}});
  const warmer=new ImageryWarmer(tiles,()=>layers.revision());
  const network=new GeographicApproachNetwork(pool,input.archiveRoot);
  const landOverlays=new LandOverlayService(land),overlayCache=overlayDisplayTileCache(pool);
  const budgeted=<T>(budget:typeof budgetMapRead,fn:(client:PoolClient)=>Promise<T>)=>budget(pool,async()=>{const c=await pool.connect();try{await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await c.query('SET LOCAL statement_timeout=15000');const result=await fn(c);await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}},AbortSignal.timeout(20000));
  const read=<T>(fn:(client:PoolClient)=>Promise<T>)=>budgeted(budgetMapRead,fn);
  server.setErrorHandler((error,request,reply)=>{
    const e=error as Error&{code?:string;status?:number;statusCode?:number};const status=error instanceof z.ZodError?400:e.status??e.statusCode??503;
    return reply.code(status>=400&&status<=599?status:503).header('cache-control','no-store').send({error:error instanceof z.ZodError?'invalid_geography_request':e.code??(status<500?e.message:'geography_unavailable'),
      ...(error instanceof CatalogueError?{detail:error.detail}:{})});
  });
  const lowZoomTiles=new AbortController(),lowZoomStart=setTimeout(()=>{void layers.geology.prepareLowZoomTiles(join(input.cacheRoot,'geology-tiles'),lowZoomTiles.signal).catch(()=>{});},60_000);
  void cadastre.prepare(join(input.cacheRoot,'cadastral-tiles')).catch(()=>{});lowZoomStart.unref();
  server.addHook('onClose',async()=>{clearTimeout(lowZoomStart);lowZoomTiles.abort();await layers.geology.close();});
  server.get('/health/live',async()=>({status:'ok',service:'rockexplorer'}));
  server.get('/health/ready',async()=>{if(!(await pool.query('SELECT 1 FROM rockexplorer.active_configuration WHERE singleton AND revision=$1',[config.revision])).rowCount)throw Error('geography_configuration_changed');return {status:'ok',revision:config.revision};});
  registerArchives(server,input,authenticate,layers);
  registerRetainedAssets(server,input,authenticate);
  registerMapProvider({cadastre,server,pool,authenticate,catalog:config.national,archiveRoot:input.archiveRoot,tiles,layers,global,...(navigation?{navigation}:{})});
  server.get('/v1/geography',{onRequest:authenticate},async()=>publicGeography(global.profile));
  server.get('/v1/catalog',{onRequest:authenticate},async()=>archiveMapCatalog(config));
  server.get('/v2/manifest',{onRequest:authenticate},async request=>{
    const local=global.manifest();if(!global.profile.regional?.maps)return local;
    const regional=await server.inject({method:'GET',url:'/v1/manifest',headers:{authorization:request.headers.authorization!}});
    if(regional.statusCode!==200){if(local.sources.length)return local;throw new ProjectionError('regional_manifest_unavailable',503);}
    const sources=regional.json<{sources:Array<{id:string;role:string;outdoorContract?:string}>}>().sources;
    return {...local,sources:[...local.sources,...sources.filter(s=>!global.owns(s.id)&&(s.role!=='VECTOR_BASEMAP'||Boolean(s.outdoorContract)||!local.sources.length))]};
  });
  server.get('/v2/search',{onRequest:authenticate},async request=>{
    const q=GeographicSearchQuerySchema.parse(request.query);if(global.profile.search.provider==='GEOAPIFY')return global.search(q);
    const result=await search.geographic(q);return GlobalGeographicResultSchema.parse({...result,schemaVersion:2,contract:'topomare.geographic-search.v2',coverage:global.profile.search.coverage,
      snapshot:result.snapshot?{attribution:result.snapshot.attribution,snapshotAt:result.snapshot.snapshotAt}:null,
      provider:{id:'local',attribution:result.snapshot?.attribution??'',observedAt:new Date().toISOString(),kind:'SNAPSHOT'},
      entries:result.entries.map(({aliases,importance,sourceSnapshotId,...entry})=>({...entry,regionLabel:global.profile.regions.find(r=>r.id===entry.territory)?.label??entry.territory}))});
  });
  const opts={onRequest:authenticate};
  server.get('/v1/tools/capabilities',opts,async()=>({schemaVersion:1,contract:'topomare.explorer-tools.v1',search:true,route:Boolean(navigation&&global.profile.regional?.routing),inspect:Boolean(global.profile.regional?.inspection)}));
  server.get('/v1/tools/search',opts,async request=>search.geographic(GeographicSearchQuerySchema.parse(request.query)));
  server.get('/v1/tools/search-region',opts,async request=>{if(!global.profile.regional?.searchDownloads)throw new ProjectionError('offline_search_unavailable',422);return search.offlineRegion('geography',request.query);});
  server.post('/v1/tools/route',{...opts,bodyLimit:4096},async request=>{if(!navigation)throw new ProjectionError('navigation_unavailable',503);const body=z.object({origin:z.tuple([z.number(),z.number()]),destination:z.tuple([z.number(),z.number()])}).passthrough().parse(request.body);if(!global.profile.regional?.routing||!global.regionalAt(body.origin)||!global.regionalAt(body.destination))throw new ProjectionError('routing_outside_coverage',422);return navigation.route(request.body);});
  server.post('/v1/tools/inspect/:section',{...opts,bodyLimit:8192},async request=>{
    const section=z.enum(['icnf','classification','ownership','cadastral','geology']).parse((request.params as {section:string}).section),body=section==='icnf'?IcnfIdentifyRequestSchema.parse(request.body):CoordinateContextRequestSchema.parse(request.body);
    if(!global.profile.regional?.inspection||!global.regionalAt(body.coordinate))throw new ProjectionError('inspection_outside_coverage',422);
    if(section==='cadastral')return cadastre.context(body,AbortSignal.timeout(15000));if(section==='classification'||section==='ownership')return land.context({...body,section});if(section==='geology')return layers.lneg.context({coordinates:[body.coordinate]});return read(c=>identifyIcnf(c,body));
  });
  const catalogue=input.catalogue?new DatasetCatalogueService(pool,input.catalogue.storage,input.catalogue.tasks,input.catalogue.remote):undefined;
  const cataloguing=()=>catalogue??(()=>{throw new ProjectionError('catalogue_unavailable',503);})();
  const manage=async(request:Parameters<typeof authorize>[0])=>{await authorize(request,'datasets.manage');};
  // Dataset files arrive in parts and are appended to storage as they come; this process never parses them.
  server.addContentTypeParser('application/octet-stream',{parseAs:'buffer',bodyLimit:UPLOAD_PART_BYTES},(_request,body,done)=>done(null,body));
  server.put('/v1/catalogue/uploads/:group/:name',{onRequest:manage,bodyLimit:UPLOAD_PART_BYTES},async(request,reply)=>{
    const params=z.object({group:z.string().uuid(),name:z.string().min(1).max(400)}).parse(request.params);
    const query=z.object({actor:z.string().uuid(),offset:z.coerce.number().int().nonnegative().safe(),final:z.enum(['0','1'])}).strict().parse(request.query);
    if(!Buffer.isBuffer(request.body))throw new ProjectionError('upload_content_type',415);
    try{return await cataloguing().storeUpload(params.group,params.name,query.offset,query.final==='1',request.body,query.actor);}
    catch(error){
      if(error instanceof CatalogueError&&error.code==='upload_out_of_order')return reply.code(409).header('cache-control','no-store').send({error:error.code,detail:error.detail,held:(error as CatalogueError&{held:number}).held});
      throw error;
    }
  });
  // A regional configuration carries its coverage outline, which is larger than an ordinary request.
  server.post('/v1/catalogue/regions',{onRequest:manage,bodyLimit:8*1024*1024},async request=>{
    const body=z.object({configuration:z.unknown(),actor:z.string().uuid(),mutationId:z.string().uuid()}).strict().parse(request.body);
    return cataloguing().installRegion(body.configuration,body.actor,body.mutationId);
  });
  const Rpc=z.object({args:z.array(z.unknown()).max(12)}).strict();
  server.post('/v1/rpc/:operation',opts,async(request,reply)=>{
    const operation=z.string().regex(/^[a-z][a-zA-Z.]{0,79}$/u).parse((request.params as {operation:string}).operation),args=Rpc.parse(request.body).args.map(value=>value===null?undefined:value);
    const revision=(i:number)=>args[i]===undefined?undefined:z.string().regex(/^[0-9]{1,18}$/u).parse(args[i]);
    const extra=input.regional;
    let result:unknown;
    switch(operation){
      case 'network.compareTrace':{
        if(await authorize(request)!=='climbing')return reply.code(403).send({error:'provider_permission_denied'});
        const active=extra?.applies(args[0])?extra:undefined;
        const service=active?.navigation??navigation;
        const sha=active?.graphSha256??process.env.ROCKEXPLORER_NAVIGATION_IMAGE?.match(/@sha256:([a-f0-9]{64})$/u)?.[1];
        if(!service||!sha)throw new ProjectionError('trace_graph_unavailable',503);
        result=await service.compareTrace(args[0],sha);break;
      }
      // Approach evidence v2: definite graph answers only; anything else is an error, never a result.
      case 'network.traceComparison':case 'network.routeBetween':{
        if(await authorize(request)!=='climbing')return reply.code(403).send({error:'provider_permission_denied'});
        const active=extra?.applies(args[0])?extra:undefined;
        const service=active?.navigation??navigation;
        const sha=active?.graphSha256??process.env.ROCKEXPLORER_NAVIGATION_IMAGE?.match(/@sha256:([a-f0-9]{64})$/u)?.[1];
        if(!service||!sha)throw new ProjectionError('trace_graph_unavailable',503);
        result=operation==='network.traceComparison'?await service.traceComparison(args[0],sha):await service.routeBetween(args[0],sha,args[1]);break;
      }
      case 'network.current':{
        const active=extra?.applies(args[0])?extra:undefined;
        const binding=active?.binding??await network.current();
        if(args[1]==='walking-v1'){
          if(await authorize(request)!=='climbing')return reply.code(403).send({error:'provider_permission_denied'});
          const graphSha256=active?.graphSha256??process.env.ROCKEXPLORER_NAVIGATION_IMAGE?.match(/@sha256:([a-f0-9]{64})$/u)?.[1];
          if(!graphSha256)throw new ProjectionError('trace_graph_unavailable',503);
          result={binding,graphSha256};
        }else result=binding;
        break;
      }
      case 'network.manifest':result=extra&&args[0]===extra.binding.releaseId?extra.manifest:await network.manifest(args[0]);break;
      case 'network.shard':result=(extra&&args[0]===extra.binding.releaseId?await extra.shard(args[1]):await network.shard(args[0],args[1])).bytes;break;
      case 'packs.freeze':result=await freezeGeographicPack(pool,args[0],z.boolean().parse(args[1]),revision(2)??'0');break;
      case 'packs.search':result=await read(c=>loadGeographicRegion(c,args[0],GeographicSearchSnapshotSchema.parse(args[1])));break;
      case 'packs.imageryTile':{
        const a=z.object({catalogVersion:z.string().max(240),sourceId:z.string().max(240),sourceVersion:z.string().max(240),revision:z.string().regex(/^[0-9]{1,18}$/u),z:z.number().int().min(0).max(24),x:z.number().int().nonnegative(),y:z.number().int().nonnegative(),bounds:z.object({west:z.number().min(-180).max(180),south:z.number().min(-85).max(85),east:z.number().min(-180).max(180),north:z.number().min(-85).max(85)}).strict()}).strict().parse(args[0]);
        if(a.x>=2**a.z||a.y>=2**a.z||a.bounds.west>=a.bounds.east||a.bounds.south>=a.bounds.north)throw new ProjectionError('invalid_tile',400);
        const row=(await pool.query("SELECT body FROM rockexplorer.dataset_configuration WHERE body->'national'->>'catalogVersion'=$1 ORDER BY created_at DESC LIMIT 1",[a.catalogVersion])).rows[0];
        if(!row)throw new ProjectionError('frozen_map_revision_unavailable',404);
        const frozen=ConfigurationSchema.parse(row.body).national;
        const service=new NationalTileService(frozen,{get:async()=>undefined,put:async()=>undefined},{archiveRoot:input.archiveRoot,extent:a.bounds,offlineOnly:true,recordProvenance:true,publishedImagery:{candidates:(r,z,x,y)=>layers.imageryCandidates(r,z,x,y)}});
        const tile=await service.browserTile(a.sourceId,a.sourceVersion,a.z,a.x,a.y,a.revision);
        if(!tile.complete||!tile.resolvedSources)throw new ProjectionError('partial_provider_outage',503);
        const provenance=JSON.stringify(tile.resolvedSources);if(Buffer.byteLength(provenance)>8192)throw new ProjectionError('imagery_provenance_too_large',503);
        reply.header('x-geography-imagery-sources',provenance);result=tile.bytes;break;
      }
      case 'national.warm':result=warmer.enqueue(args[0]);break;
      case 'national.warmStatus':result=warmer.status();break;
      case 'national.tile':{const a=z.tuple([z.string().regex(/^[A-Za-z0-9._-]{1,240}$/u),z.string().regex(/^[A-Za-z0-9._-]{1,240}$/u),z.number().int().min(0).max(24),z.number().int().nonnegative(),z.number().int().nonnegative(),z.string().optional()]).parse(args);if(a[3]>=2**a[2]||a[4]>=2**a[2])throw new ProjectionError('invalid_tile',400);const tile=await tiles.browserTile(...a);reply.header('x-rockdev-imagery',tile.complete?'complete':'partial');if(tile.diagnostics)reply.header('x-rockdev-imagery-diagnostics',JSON.stringify(tile.diagnostics));result=tile.bytes;break;}
      case 'catalogue.regions':result=await cataloguing().regions();break;
      case 'catalogue.coverage':result=await cataloguing().coverage(z.string().max(64).parse(args[0]));break;
      case 'catalogue.datasets':result=await cataloguing().datasets(z.string().max(64).parse(args[0]));break;
      case 'catalogue.edition.cells':result=await cataloguing().editionCells(z.string().uuid().parse(args[0]),z.number().int().optional().parse(args[1]),z.number().int().optional().parse(args[2]));break;
      case 'catalogue.edition.elevation':result=await cataloguing().editionElevation(z.string().uuid().parse(args[0]),z.string().max(24).parse(args[1]),z.number().parse(args[2]));break;
      case 'catalogue.edition.features':result=await cataloguing().editionFeatures(z.string().uuid().parse(args[0]),z.number().int().optional().parse(args[1]),z.number().int().optional().parse(args[2]));break;
      case 'catalogue.dataset':result=await cataloguing().dataset(z.string().uuid().parse(args[0]));break;
      case 'catalogue.region.retire':await manage(request);result=await cataloguing().retireRegion(z.string().max(64).parse(args[0]),z.string().uuid().parse(args[1]),z.string().uuid().parse(args[2]));break;
      case 'catalogue.mount.list':await manage(request);result=await cataloguing().listMount(z.string().max(64).parse(args[0]),z.string().max(1000).optional().parse(args[1]));break;
      case 'catalogue.registrations':await manage(request);result=await cataloguing().openRegistrations(z.string().max(64).parse(args[0]));break;
      case 'catalogue.registration.start':await manage(request);result=await cataloguing().start(args[0],z.string().uuid().parse(args[1]));break;
      case 'catalogue.registration.read':await manage(request);result=await cataloguing().read(z.string().uuid().parse(args[0]));break;
      case 'catalogue.registration.declare':await manage(request);result=await cataloguing().declare(z.string().uuid().parse(args[0]),z.number().parse(args[1]),args[2],z.string().uuid().parse(args[3]));break;
      case 'catalogue.registration.preview':await manage(request);result=await cataloguing().preview(z.string().uuid().parse(args[0]));break;
      case 'catalogue.registration.estimate':await manage(request);result=await cataloguing().estimate(z.string().uuid().parse(args[0]));break;
      case 'catalogue.registration.activate':await manage(request);result=await cataloguing().activate(z.string().uuid().parse(args[0]),z.number().parse(args[1]),z.string().uuid().parse(args[2]),args[3],z.string().uuid().parse(args[4]));break;
      case 'catalogue.registration.abandon':await manage(request);result=await cataloguing().abandon(z.string().uuid().parse(args[0]),z.number().parse(args[1]),z.string().uuid().parse(args[2]));break;
      case 'catalogue.dataset.change':await manage(request);result=await cataloguing().change(z.string().uuid().parse(args[0]),z.number().parse(args[1]),args[2],z.string().uuid().parse(args[3]),z.string().uuid().parse(args[4]));break;
      case 'datasets.status':await authorize(request,'datasets.manage');result=await datasetRefreshStatus(pool);break;
      case 'datasets.request':await authorize(request,'datasets.manage');result=await requestDatasetCheck(pool,args[0],args[1],z.string().uuid().parse(args[2]));break;
      case 'appearance.read':result=await appearance.read();break;
      case 'appearance.update':await authorize(request,'appearance.write');result=await appearance.update(z.string().uuid().parse(args[0]),args[1]);break;
      case 'search.geographic':result=await search.geographic(GeographicSearchQuerySchema.parse(args[0]));break;
      case 'search.nameNear':result={name:await search.nameNear(z.number().parse(args[0]),z.number().parse(args[1]),z.array(z.string().max(40)).max(20).parse(args[2]),z.number().positive().max(100_000).parse(args[3]))};break;
      case 'search.offlineRegion':result=await search.offlineRegion('geography',args[0]);break;
      case 'layers.revision':result=await layers.revision();break;
      case 'layers.catalog':result=await layers.catalog(args[0]);break;
      case 'layers.freezeImagery':{const bounds=z.object({west:z.number(),south:z.number(),east:z.number(),north:z.number()}).strict().parse(args[0]);result=await layers.freezeImagery(bounds,revision(1)!,z.boolean().parse(args[2]));break;}
      case 'layers.tile':{const a=z.tuple([z.string().max(80),z.string().regex(/^[0-9]{1,18}$/u),z.number().int().min(0).max(24),z.number().int().nonnegative(),z.number().int().nonnegative(),z.boolean(),z.string().optional()]).parse(args);result=await layers.tile(...a);break;}
      case 'layers.inspect':{const a=z.tuple([z.string().max(80),z.string().regex(/^[0-9]{1,18}$/u),z.array(z.tuple([z.number().min(-180).max(180),z.number().min(-85).max(85)])).max(64),z.string().optional()]).parse(args);result=await layers.inspect(...a);break;}
      case 'geology.current':result=await layers.geology.current(revision(0));break;
      case 'geology.tile':result=await layers.geology.tile(args[0],revision(1));break;
      case 'geology.vectorTile':result=await layers.geology.vectorTile(args[0],revision(1));break;
      case 'lneg.layer':result=await layers.lneg.layer();break;
      case 'lneg.current':result=await layers.lneg.current();break;
      case 'lneg.context':result=await layers.lneg.context(args[0],revision(1));break;
      case 'lneg.legends':result=await layers.lneg.legends(args[0]);break;
      case 'lneg.map':result=await layers.lneg.map(z.string().max(120).parse(args[0]),revision(1)!);break;
      case 'lneg.outline':result=await layers.lneg.outline(z.string().max(120).parse(args[0]),z.string().max(200).parse(args[1]),revision(2));break;
      case 'land.context':result=await land.context(args[0]);break;
      case 'land.status':result=await landDatasetStatus(pool,z.union([z.literal(1),z.literal(2)]).parse(args[0]));break;
      case 'land.refresh':await authorize(request,'datasets.manage');result=await requestLandRefresh(pool,args[0],z.string().uuid().parse(args[1]),z.union([z.literal(1),z.literal(2)]).parse(args[2]));break;
      case 'cadastre.context':result=await cadastre.context(args[0],AbortSignal.timeout(15000));break;
      case 'icnf.catalog':result=await read(icnfCatalog);break;
      case 'icnf.identify':result=await read(c=>identifyIcnf(c,args[0]));break;
      case 'icnf.tile':result=await read(c=>icnfTile(c,args[0]));break;
      case 'overlays.displayCatalog':{const base=await read(overlayDisplayCatalog),parcels=await cadastre.overlayLayer();result=parcels?{...base,layers:[...base.layers,parcels]}:base;break;}
      case 'overlays.displayTile':{if((args[0] as {sourceId?:string})?.sourceId===CADASTRAL_OVERLAY_ID){result=await cadastre.overlayTile(args[0]);break;}const tile=await budgeted(budgetOverlayTileRead,c=>overlayDisplayTile(c,args[0],args[1],true,overlayCache));reply.header('x-rockdev-map-detail',String(tile.detail));result=tile.bytes;break;}
      case 'overlays.catalog':result=await read(async c=>{const base=await overlayCatalog(c);return {...base,layers:[...await landOverlayCatalog(c),...base.layers]};});break;
      case 'overlays.features':result=await read(c=>searchOverlayFeatures(c,args[0]));break;
      case 'overlays.identify':result=await read(c=>identifyOverlayObjects(c,args[0],layers.geology));break;
      case 'overlays.object':result=await read(async c=>(await resolveOverlayObject(c,args[0],layers.geology)).detail);break;
      case 'overlays.tile':result=await read(c=>isLandOverlay((args[0] as {sourceId?:string})?.sourceId)?landOverlays.tile(c,args[0],AbortSignal.timeout(15000)):overlayTile(c,args[0]));break;
      default:throw new ProjectionError('geography_operation_not_found',404);
    }
    reply.header('cache-control','private, no-store');
    if(Buffer.isBuffer(result))return reply.type('application/octet-stream').header('x-content-sha256',createHash('sha256').update(result).digest('hex')).send(result);
    return reply.send(result??null);
  });
  return server;
}
