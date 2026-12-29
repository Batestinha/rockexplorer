import {listenForWork} from './durable-pass.js';
import {constants} from 'node:fs';
import {open,readFile} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import pg from 'pg';
import {z} from 'zod';
import {PlatformAuthorization} from './authorization.js';
import {ClientsSchema,ProducerClientsSchema,MaintenanceClientsSchema,createClimbingServer} from './server.js';
import {ClimbingStore} from './store.js';
import {PlatformSourceApproval} from './source-authorization.js';
import {HttpSourceProof} from './source-proof.js';
import {SourceFactLedger} from './source-ledger.js';
import {SourceProjector} from './source-projection.js';
import {SourceIntake} from './source-intake.js';
import {ClimbLedger} from './climb-ledger.js';
import {HttpClimbProof} from './climb-proof.js';
import {heldProviderMedia} from './held-provider-media.js';
import {FacilityLedger} from './facility-ledger.js';
import {HttpFacilityProof} from './facility-proof.js';
import {HttpMediaProof} from './media-proof.js';
import {ApproachEvidenceLedger} from './approach-ledger.js';
import {ApproachLedgerVerification} from './approach-verification.js';
import {HttpMediaSnapshots,MediaSynchronization,startMediaSynchronization} from './media-sync.js';
import {approachNetworkFromEnvironment} from './approach-network-client.js';
import {startOutlineReconciler} from './outline-reconciler.js';
import {startApproachTerminals,startApproachDerivations} from './approach-terminal-schedule.js';
import {terrainFromEnvironment} from './terrain-sampler.js';
import {approachDerivationsEnabled} from './approach-derivations.js';
import {setRecordViewNameVerification} from '../../../dist/climbing/explorer.js';

const Provider=z.object({origin:z.string().url(),token:z.string().min(32).max(4096)}).strict();
const SourceConfiguration=z.object({clients:ProducerClientsSchema,providers:z.object({rockingest:Provider,rockdev:Provider,archive:Provider}).strict()}).strict();

async function privateFile(name:string,maximum=65536){
  const path=process.env[name];if(!path||!isAbsolute(path))throw Error('Missing private configuration');
  const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{const st=await file.stat();if(!st.isFile()||st.size<1||st.size>maximum||(st.mode&0o077)!==0)throw Error('Invalid private configuration');
    return (await file.readFile('utf8')).trim();}finally{await file.close();}
}
let pool:pg.Pool|undefined;
try{
  // Drawn parkings (2.6.7): resolution issues GUIDE_SKETCH only with the flag on; set before anything is resolved.
  const sketchParkings=applySketchParkings(process.env);
  // Technical passages (2.8.0): no write carries them until the readers do; set before anything is written.
  const approachPassages=applyApproachPassages(process.env);
  // Climb rows' details in record views (2.7.0): only once every reader accepts them.
  applyViewChildDetails(process.env);
  // Record views say whether each record is placed on the map only once every reader runs 2.9.0 (view-location.ts).
  applyViewLocation(process.env);
  const markedPublicReview=partialPublicationEnabled(process.env,'CLIMBING_MARKED_PUBLIC_REVIEW');
  setRecordViewNameVerification(markedPublicReview);
  // Approaches name the rocks they reach only once every reader runs 2.10.0 (approach-rocks-gate.ts).
  const approachRocks=applyApproachRocks(process.env);
  // Route stubs are answered only once every reader runs 2.11.0 (route-stubs-gate.ts).
  applyRouteStubs(process.env);
  pool=new pg.Pool({connectionString:await privateFile('CLIMBING_DATABASE_URL_FILE',4096),max:8,options:'-c jit=off',
    connectionTimeoutMillis:5000,query_timeout:30000,idleTimeoutMillis:30000});
  // An idle connection the database ends (a restart, an administrator command) is dropped from the pool and logged;
  // without a listener the pool's 'error' event ends the whole process (11-09, owner DB recreation).
  pool.on('error',error=>console.error(JSON.stringify({event:'climbing-database-idle-connection-lost',reason:error.message.slice(0,200)})));
  const ready=async()=>{const version=(await pool!.query('SELECT max(version)::int version FROM climbing.migrations')).rows[0]?.version;
    if(version!==26)throw Error('Climbing migration mismatch');
    await pool!.query('SELECT postgis_version()');};await ready();
  const certPath=process.env.CLIMBING_TLS_CERT_FILE;if(!certPath||!isAbsolute(certPath))throw Error('Missing TLS certificate');
  const tls={key:await privateFile('CLIMBING_TLS_KEY_FILE'),cert:await readFile(certPath,'utf8')};
  const platformOrigin=z.string().url().parse(process.env.CLIMBING_PLATFORM_ORIGIN),platformToken=await privateFile('CLIMBING_PLATFORM_TOKEN_FILE',256);
  const mediaProviders=z.object({ROCKDEV:Provider,ROCKINGEST:Provider.optional(),CATALOG:Provider.optional()}).strict()
    .parse(JSON.parse(await privateFile('CLIMBING_MEDIA_PROVIDERS_FILE')));
  const snapshots=new HttpMediaSnapshots(mediaProviders);
  const sources=SourceConfiguration.parse(JSON.parse(await privateFile('CLIMBING_SOURCES_FILE'))),progressiveSearchAreas=partialPublicationEnabled(process.env,'CLIMBING_PROGRESSIVE_SEARCH_AREAS'),
    store=new ClimbingStore(pool,{progressiveSearchAreas,originalPhotos:ids=>snapshots.originalPhotos(ids)});
  // Areas a first find closed before the switch are opened again, a bounded batch at a time. Nothing to do on a later start.
  if(progressiveSearchAreas)for(let turn=0;turn<50;turn++){
    const {reopened,remaining}=await store.reopenFirstFindSearchAreas();
    if(reopened.length)console.log(JSON.stringify({event:'progressive_search_areas_reopened',reopened:reopened.length,remaining}));
    if(!remaining||!reopened.length)break;
  }
  // CLIMBING_GEOGRAPHY_ORIGIN + CLIMBING_GEOGRAPHY_TOKEN_FILE: the geography service and the owner's own `climbing` credential there.
  // Every approach proof the owner issues is recorded first; intake verifies delivered geometry against it.
  const evidenceLedger=new ApproachEvidenceLedger(pool);
  const approachNetwork=await approachNetworkFromEnvironment(privateFile,undefined,evidenceLedger),projector=new SourceProjector(store,approachNetwork);
  // Approach exposure v2 (off by default): before any derivation, with the network its SAC grades are read from.
  applyApproachExposureV2(process.env,approachNetwork);
  // The owner writes unnamed approaches as '' only once every reader runs 2.8.2 (#145); off, the old placeholder.
  applyUnnamedApproaches(process.env);
  // Assembly snapshots name the aliases of records a source no longer holds only once Rockingest accepts them (2.8.4).
  applySnapshotRetainedAliases(process.env);
  const intake=new SourceIntake(new SourceFactLedger(pool,(client,input)=>projector.project(client,input)),
    new PlatformSourceApproval(platformOrigin,platformToken),new HttpSourceProof(sources.providers));
  // Obsolete records: the writers stay off until every reader accepts `record.obsolete` (the flip check).
  const obsolete=obsoleteRecordsEnabled(process.env);
  // Every serialized-response cache shares one byte budget (byte-cache.ts); the memory line below reports it.
  const budget=responseCacheBudget(process.env),responseCache=new ByteBudgetCache(budget.bytes,budget.entryBytes);
  const server=createClimbingServer({store,ready,tls,responseCache,...(obsolete?{climbObsolete:store}:{}),
    ...(approachNetwork?{approachEvidence:approachNetwork}:{}),
    mediaProof:new HttpMediaProof(mediaProviders),
    clients:ClientsSchema.parse(JSON.parse(await privateFile('CLIMBING_CLIENTS_FILE'))),
    ...(process.env.CLIMBING_MAINTENANCE_CLIENTS_FILE?{maintenanceClients:MaintenanceClientsSchema.parse(JSON.parse(await privateFile('CLIMBING_MAINTENANCE_CLIENTS_FILE')))}:{}),
    authorization:new PlatformAuthorization(platformOrigin,platformToken),sourceIntake:{clients:sources.clients,service:intake},
    climbIntake:new ClimbLedger(pool,store,new HttpClimbProof({...sources.providers,catalog:mediaProviders.CATALOG},new PlatformSourceApproval(platformOrigin,platformToken),
      fetch,heldProviderMedia(pool)),
      new ApproachLedgerVerification(evidenceLedger,approachNetwork),{unverifiedReadings:unverifiedReadingsEnabled(process.env),sketchParkings,guideDrawings:guideDrawingsEnabled(process.env),documentaryPhotos:documentaryPhotosEnabled(process.env),approachPassages,approachRocks,
        pendingSourceLines:partialPublicationEnabled(process.env,'CLIMBING_PENDING_SOURCE_LINES'),
        pendingSourceAssessments:partialPublicationEnabled(process.env,'CLIMBING_PENDING_SOURCE_ASSESSMENTS'),
        markedCliffPlacement:partialPublicationEnabled(process.env,'CLIMBING_MARKED_CLIFF_PLACEMENT'),
        markedPublicReview}),
    // Rockingest-fed gyms: the producer seals each venue on its climb seal endpoint; sources are retained archive copies.
    facilityIntake:new FacilityLedger(pool,store,new HttpFacilityProof({rockingest:sources.providers.rockingest,archive:sources.providers.archive},
      new PlatformSourceApproval(platformOrigin,platformToken)))});
  await server.listen({host:'0.0.0.0',port:z.coerce.number().int().min(1).max(65535).parse(process.env.CLIMBING_PORT??8443)});
  const stopMedia=startMediaSynchronization(new MediaSynchronization(pool,store,snapshots),
    error=>console.error(JSON.stringify({event:'climbing-media-sync-retained-for-retry',
      reason:error instanceof Error?error.constructor.name+': '+error.message.slice(0,200):'unknown'})));
  // Snapshots people use are brought up to date after a change, before the next request needs them.
  const stopWarm=startWarmExplorer(store,error=>console.error(JSON.stringify({event:'climbing-explorer-refresh-retained-for-retry',
    reason:error instanceof Error?error.constructor.name+': '+error.message.slice(0,200):'unknown'})));
  // Neighbouring outlines moved by a write get their revisions here, after the write, outside its lock.
  const stopOutlines=startOutlineReconciler(pool);
  // Approaches whose sector outline, path or segments changed get their stored end recomputed after the write.
  // Approach derivations and the owner's computed walks: their writers stay off until every reader accepts the new fields.
  const derivations=approachDerivationsEnabled(process.env);
  const stopTerminals=startApproachTerminals(pool,store,approachNetwork,{computed:derivations});
  const obsoleteRecords=obsolete?startObsoleteRecords(pool,store):undefined;
  // Each approach's distance, steepness and exposure, and each sector's preferred approach, after the ends are stored.
  const stopDerivations=derivations?startApproachDerivations(pool,store,await terrainFromEnvironment(privateFile)):async()=>undefined;
  const stopIdentities=startIdentityMatching(store,()=>console.error(JSON.stringify({event:'climbing-identity-match-retained-for-retry'})));
  // Memory trend for leak checks (11-20): one line a minute (e7/b9), with the response caches' bytes, so a full cache is
  // told apart from growth.
  const mib=(bytes:number)=>Math.round(bytes/1048576);
  listenForWork();
  const memory=setInterval(()=>{const m=process.memoryUsage(),c=responseCache.stats();console.log(JSON.stringify({event:'climbing-memory',uptimeMin:Math.round(process.uptime()/60),
    rssMiB:mib(m.rss),heapUsedMiB:mib(m.heapUsed),heapTotalMiB:mib(m.heapTotal),externalMiB:mib(m.external),heldGraphs:store.heldSnapshotGraphs(),
    responseCacheMiB:mib(c.bytes),responseCacheEntries:c.entries,responseCacheByKind:Object.fromEntries(Object.entries(c.byKind).map(([k,v])=>[k,{entries:v.entries,MiB:mib(v.bytes)}]))}));},60_000);memory.unref();
  let closing:Promise<void>|undefined;const close=()=>closing??=(async()=>{clearInterval(memory);await stopWarm();await stopMedia();await stopOutlines();await stopTerminals();await stopDerivations();await obsoleteRecords?.stop();await stopIdentities();await server.close();await pool!.end();})();
  process.once('SIGTERM',()=>void close());process.once('SIGINT',()=>void close());
}catch{await pool?.end();console.error(JSON.stringify({event:'climbing-startup-failed'}));process.exitCode=1;}
import {startIdentityMatching} from './identity-schedule.js';
import {startWarmExplorer} from './warm-explorer.js';
import {obsoleteRecordsEnabled,startObsoleteRecords} from './obsolete-records.js';
import {unverifiedReadingsEnabled} from './unverified-readings.js';
import {partialPublicationEnabled} from './partial-publication.js';
import {applySketchParkings} from './sketch-parkings.js';
import {guideDrawingsEnabled} from './guide-drawings.js';
import {documentaryPhotosEnabled} from './documentary-photos.js';
import {applyApproachPassages} from './approach-passages-gate.js';
import {applyViewChildDetails} from './view-child-details.js';
import {applyViewLocation} from './view-location.js';
import {applyApproachRocks} from './approach-rocks-gate.js';
import {applyRouteStubs} from './route-stubs-gate.js';
import {ByteBudgetCache,responseCacheBudget} from './byte-cache.js';
import {applyApproachExposureV2} from './approach-exposure-gate.js';
import {applyUnnamedApproaches} from './unnamed-approaches.js';
import {applySnapshotRetainedAliases} from './retained-aliases.js';
