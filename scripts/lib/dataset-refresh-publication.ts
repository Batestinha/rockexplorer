import {recordGeographicArtifact} from '../../services/geography-api/src/artifact-inventory.js';
import {configuration,ConfigurationSchema} from '../../services/geography-api/src/configuration.js';
import {randomUUID,createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {mkdir,writeFile,open,copyFile,link,unlink,stat} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import type pg from 'pg';
import {z} from 'zod';
import {canonicalJson,ApproachNetworkManifestSchema,GeologyDataReleaseSchema} from '@topomare/geography-contracts';
import {RockdevGeospatialDeploymentManifestSchema} from '../publish-geospatial-map-data.js';
import {prepareOutdoorDeployment,OutdoorBuildReceiptSchema,NavigationBuildReceiptSchema} from '../prepare-outdoor-deployment.js';
import {prepareAuthorityRouteDeployment} from '../prepare-authority-route-deployment.js';
import {activateGeographicSnapshot} from '../activate-geographic-snapshot.js';
import {approachNetworkReleaseId} from '../approach-network-artifacts.js';
import {importGeologyDataRelease,activateGeologyDataRelease} from '../../services/geography-api/src/published-geology-service.js';
import {DiscoveryArtifactStore} from '../../services/geography-api/src/discovery-artifact-store.js';
import {replaceRefreshArchive} from './refresh-map-manifest.js';
import {boundedJson} from './dataset-refresh-providers.js';
import {fileBinding} from './dataset-refresh-pipeline.js';
import {recordDatasetPublication,type BuildClaim} from './dataset-refresh-state.js';
const sha=(v:unknown)=>createHash('sha256').update(canonicalJson(v)).digest('hex');
const Archive=z.object({fileName:z.string().regex(/^[a-z0-9-]+\.pmtiles$/u),sha256:z.string().regex(/^[a-f0-9]{64}$/u),byteSize:z.number().int().positive(),sourceVersion:z.string().optional()}).strict();
async function save(path:string,value:unknown){await writeFile(path,canonicalJson(value)+'\n',{flag:'wx',mode:0o600});}
export async function retainRefreshFile(source:string,destination:string,expected:{sha256:string;byteSize:number}){
  const actual=await fileBinding(source,64*1024**3);if(actual.sha256!==expected.sha256||actual.byteSize!==expected.byteSize)throw Error('Refresh artifact does not match its receipt');
  await mkdir(dirname(destination),{recursive:true,mode:0o750});const temporary=destination+'.refresh-'+randomUUID();
  try{await copyFile(source,temporary,constants.COPYFILE_EXCL);
    const fd=await open(temporary,'r');try{await fd.sync();}finally{await fd.close();}
    try{await link(temporary,destination);}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;
      const retained=await fileBinding(destination,64*1024**3);if(retained.sha256!==actual.sha256||retained.byteSize!==actual.byteSize)throw Error('Retained refresh artifact differs');}
  }finally{await unlink(temporary).catch(e=>{if(e.code!=='ENOENT')throw e;});}
}
export async function prepareDatasetPublication(pool:pg.Pool,claim:BuildClaim,root:string,rawPrevious:unknown){
  if(claim.stage!=='publish')throw Error('Dataset build is incomplete');
  const schedule=(await pool.query('SELECT observed_fingerprint FROM rockexplorer.dataset_refresh_schedules WHERE key=$1',[claim.key])).rows[0];
  if(schedule?.observed_fingerprint!==claim.fingerprint)throw Error('A newer source observation superseded this candidate');
  const previous=RockdevGeospatialDeploymentManifestSchema.parse(rawPrevious),id=randomUUID(),directory=join(root,'publications',id),work=join(root,'versions',claim.versionId);
  await mkdir(join(directory,'archives'),{recursive:true,mode:0o700});
  let manifest:unknown=previous,sourcePublishedAt:string|null=null;const at=new Date().toISOString();
  const paths=new Map<string,string>(),activation:Record<string,unknown>={},rollback:Record<string,unknown>={};
  if(claim.key==='osm-portugal'){
    const outdoor=OutdoorBuildReceiptSchema.parse(await boundedJson(join(work,'outdoor','outdoor-receipt.json'))),
      navigation=NavigationBuildReceiptSchema.parse(await boundedJson(join(work,'navigation','navigation-receipt.json'),2*1024**2));
    sourcePublishedAt=outdoor.source.snapshotAt;
    for(const [expected,path] of [[outdoor.source.implementationSha256,'../extract-outdoor-features.py'],
      [outdoor.implementationSha256,'../build-outdoor-display.ts'],[outdoor.classifierSha256,'../../packages/geography-contracts/src/outdoor-features.ts'],
      [outdoor.labelPointSha256,'./outdoor-label-point.ts'],[navigation.implementationSha256,'../build-navigation-bundle.ts'],
      ...(outdoor.encoderSha256?[[outdoor.encoderSha256,'./compact_outdoor.py']]:[]),
      ...(outdoor.labelPolicySha256?[[outdoor.labelPolicySha256,'../../packages/geography-contracts/src/osm-label-policy.ts']]:[])]){
      if(expected!==(await fileBinding(new URL(path!,import.meta.url).pathname)).sha256)throw Error('Prepared OSM data uses a different implementation');
    }
    manifest=prepareOutdoorDeployment({previous,outdoorReceipt:outdoor,navigationReceipt:navigation,generatedAt:at,deploymentId:id,environment:'PRODUCTION'});
    const trails=Archive.parse(await boundedJson(join(work,'trails','archive.json'))),trailReceipt=z.record(z.unknown()).parse(await boundedJson(join(work,'trails','receipt.json')));
    if(trailReceipt.inputSha256!==outdoor.source.sourceSha256||trailReceipt.sourceSnapshot!==outdoor.source.snapshotAt)throw Error('Trails and outdoor map use different OSM snapshots');
    manifest=replaceRefreshArchive({previous:manifest,base:previous,sourceId:'portugal-trails',archive:trails,sourceVersion:String(trailReceipt.renderVersion),
      sourceSnapshot:outdoor.source.snapshotAt,at,receipt:trailReceipt});
    paths.set(outdoor.archive.fileName,join(work,'outdoor',outdoor.archive.fileName));paths.set(trails.fileName,join(work,'trails',trails.fileName));
    const navFile='navigation-'+navigation.dataset.bundle.sha256+'.nav';paths.set(navFile,join(work,'navigation',navFile));
    const ready=(await pool.query(`SELECT snapshot_id,coverage FROM rockexplorer.geographic_search_snapshots WHERE source_sha256=$1 AND coverage->>'state'='READY' ORDER BY created_at DESC LIMIT 1`,[outdoor.source.sourceSha256])).rows[0];
    const current=(await pool.query('SELECT snapshot_id,source_sha256 FROM rockexplorer.geographic_search_snapshots WHERE active')).rows[0];
    const approach=(await pool.query(`SELECT s.network_release_id,r.manifest FROM rockexplorer.navigation_runtime_state s
      JOIN rockexplorer.approach_network_releases r ON r.release_id=s.network_release_id WHERE s.singleton`)).rows[0];
    if(!ready||!current||!approach?.network_release_id)throw Error('Matching current and prepared geographic/approach versions are required');
    const previousApproach=ApproachNetworkManifestSchema.parse(approach.manifest);
    if(ready.coverage.classifierSha256!==(await fileBinding(new URL('../import-geographic-search.ts',import.meta.url).pathname)).sha256||
      ready.coverage.receipt.implementationSha256!==(await fileBinding(new URL('../extract-geographic-search.py',import.meta.url).pathname)).sha256)
      throw Error('Prepared geographic snapshot uses a different implementation');
    activation.geographic={snapshotId:ready.snapshot_id,sourceSha256:outdoor.source.sourceSha256,expectedPreviousSnapshotId:current.snapshot_id,
      approachReleaseId:approachNetworkReleaseId(outdoor.source.sourceSha256)};
    rollback.geographic={snapshotId:current.snapshot_id,sourceSha256:current.source_sha256,expectedPreviousSnapshotId:ready.snapshot_id,
      approachReleaseId:approach.network_release_id,approachSourceSha256:previousApproach.source.sha256};
  }else if(claim.key.startsWith('routes-')){
    const source=z.string().parse(claim.checkpoint.artifactDirectory),receipt=z.record(z.any()).parse(await boundedJson(join(source,'receipt.json')));
    if(receipt.implementationSha256!==(await fileBinding(new URL('../import-authority-routes.py',import.meta.url).pathname)).sha256)throw Error('Authority importer implementation changed');
    manifest=prepareAuthorityRouteDeployment({previous,receipts:[receipt],generatedAt:at,deploymentId:id});
    for(const item of [receipt.archive,receipt.evidence])paths.set(item.fileName,join(source,item.fileName));
  }else if(claim.key==='protomaps'){
    const archive=Archive.parse(await boundedJson(join(work,'archive.json')));
    manifest=replaceRefreshArchive({previous,sourceId:'portugal-vector',archive,sourceVersion:archive.sourceVersion!,at,receipt:claim.evidence});
    paths.set(archive.fileName,join(work,archive.fileName));
  }else if(claim.key==='geology'){
    const source=z.string().parse(claim.checkpoint.artifactDirectory),release=GeologyDataReleaseSchema.parse(await boundedJson(join(source,'release.json')));
    activation.geologyId=release.id;activation.geologyDirectory=source;
    const current=(await pool.query('SELECT release_id FROM rockexplorer.geology_data_activations ORDER BY sequence DESC LIMIT 1')).rows[0];
    if(!current?.release_id)throw Error('An existing geology activation is required for matched rollback');
    rollback.geologyId=current.release_id;
  }else if(!['orthophotos','lidar'].includes(claim.key))throw Error('Unknown dataset publication');
  const next=RockdevGeospatialDeploymentManifestSchema.parse(manifest);
  const previousConfiguration=await configuration(pool),nextConfiguration=ConfigurationSchema.parse({...previousConfiguration,revision:'refresh-'+id,national:next.catalog});
  await save(join(directory,'configuration-before.json'),previousConfiguration);await save(join(directory,'configuration.json'),nextConfiguration);
  for(const a of next.artifacts){const source=paths.get(a.fileName);if(source)await retainRefreshFile(source,join(directory,'archives',a.fileName),a);}
  const plan={schemaVersion:1,id,versionId:claim.versionId,key:claim.key,createdAt:at,
    previousManifestSha256:sha(previous),nextManifestSha256:sha(next),mapChanged:next.catalog.catalogVersion!==previous.catalog.catalogVersion,
    catalogVersion:next.catalog.catalogVersion,previousConfigurationSha256:sha(previousConfiguration),nextConfigurationSha256:sha(nextConfiguration),activation,rollback,sourcePublishedAt,imported:claim.checkpoint.imported!==false};
  await save(join(directory,'previous-manifest.json'),previous);await save(join(directory,'manifest.json'),next);await save(join(directory,'publication.json'),plan);
  const owned=await pool.query(`UPDATE rockexplorer.dataset_refresh_jobs SET state='PUBLISHING',checkpoint=checkpoint||jsonb_build_object('publicationId',$3::text)
    WHERE version_id=$1 AND claim_token=$2 AND claim_until>clock_timestamp()`,[claim.versionId,claim.token,id]);
  if(!owned.rowCount)throw Error('Publication preparation lease expired');
  return plan;
}
/** The rows stageDatasetPublication's osm-portugal branch writes for an approach network release: one ARCHIVE inventory row
 * per shard (its manifest path, digest and size) and the release row with the manifest it pins. */
function approachNetworkRows(network:z.infer<typeof ApproachNetworkManifestSchema>){
  return {inventory:network.shards.map(a=>({kind:'ARCHIVE' as const,key:a.path,sha256:a.sha256,byteSize:a.byteSize})),
    release:{releaseId:network.releaseId,manifestSha256:sha(network),shards:network.shards.length,bytes:network.shards.reduce((sum,a)=>sum+a.byteSize,0)}};
}
/** Network V2 (2026-11-21): register an approach network release BUILT IN PLACE under the map root, so its shards are never
 * copied (retainRefreshFile copies and fsyncs every file: +4.9 GB written for the national network). The same rows and
 * conflict checks as stageDatasetPublication, in one transaction. Never switches the runtime network.
 * - dryRun: hashes every shard against its manifest descriptor and writes the rows it would insert, with their digest, to
 *   `receiptPath`; nothing is written to the database.
 * - commit: re-derives the rows from the manifest, checks every shard's size, and requires the dry run's receipt for exactly
 *   those rows (so the full hash pass is not repeated), then inserts them. */
export async function registerApproachNetworkInPlace(pool:pg.Pool,mapRoot:string,releaseId:string,options:{mode:'dryRun'|'commit';receiptPath:string}){
  const prefix=join('approach-network',z.string().regex(/^osm-pedestrian-[a-f0-9]{24}-v[0-9]+$/u).parse(releaseId));
  const network=ApproachNetworkManifestSchema.parse(await boundedJson(join(mapRoot,prefix,'manifest.json'),8*1024**2));
  if(network.releaseId!==releaseId)throw Error('The in-place manifest names another release');
  if(network.shards.some(a=>!a.path.startsWith(prefix+'/')))throw Error('An in-place shard lies outside its release directory');
  const rows=approachNetworkRows(network),digest=sha(rows);
  if(options.mode==='dryRun'){
    for(const a of network.shards){const actual=await fileBinding(join(mapRoot,a.path),64*1024**3);
      if(actual.sha256!==a.sha256||actual.byteSize!==a.byteSize)throw Error('In-place shard does not match its manifest: '+a.path);}
    await writeFile(options.receiptPath,canonicalJson({schemaVersion:1,verified:'sha256+size',rowsSha256:digest,...rows}),{flag:'wx',mode:0o640});
    return {mode:'dryRun' as const,rowsSha256:digest,release:rows.release};
  }
  const receipt=z.object({rowsSha256:z.string()}).passthrough().parse(await boundedJson(options.receiptPath,64*1024**2));
  if(receipt.rowsSha256!==digest)throw Error('The dry-run receipt is for other rows');
  for(const a of network.shards){const info=await stat(join(mapRoot,a.path));if(!info.isFile()||info.size!==a.byteSize)throw Error('In-place shard size changed: '+a.path);}
  const db=await pool.connect();
  try{
    await db.query('BEGIN');
    for(const row of rows.inventory)await recordGeographicArtifact(db,row);
    await db.query(`INSERT INTO rockexplorer.approach_network_releases(release_id,manifest_sha256,manifest) VALUES($1,$2,$3) ON CONFLICT DO NOTHING`,[releaseId,sha(network),canonicalJson(network)]);
    if((await db.query('SELECT manifest_sha256 FROM rockexplorer.approach_network_releases WHERE release_id=$1',[releaseId])).rows[0]?.manifest_sha256!==sha(network))
      throw Error('Prepared approach network conflicts with a retained version');
    await db.query('COMMIT');
  }catch(error){await db.query('ROLLBACK').catch(()=>undefined);throw error;}finally{db.release();}
  return {mode:'commit' as const,rowsSha256:digest,release:rows.release};
}
export async function stageDatasetPublication(pool:pg.Pool,claim:BuildClaim,root:string,publicationId:string){
  const directory=join(root,'publications',z.string().uuid().parse(publicationId)),plan=z.record(z.any()).parse(await boundedJson(join(directory,'publication.json')));
  if(plan.versionId!==claim.versionId)throw Error('Publication belongs to another candidate');
  const mapRoot=process.env.ROCKEXPLORER_MAP_DATA_ROOT!,work=join(root,'versions',claim.versionId),manifest=RockdevGeospatialDeploymentManifestSchema.parse(await boundedJson(join(directory,'manifest.json'),8*1024**2));
  if(sha(manifest)!==plan.nextManifestSha256)throw Error('Prepared catalog was altered');
  for(const a of manifest.artifacts){if(!plan.mapChanged||!manifest.changedArtifactIds.includes(a.artifactId))continue;
    await retainRefreshFile(join(directory,'archives',a.fileName),join(mapRoot,a.fileName),a);await recordGeographicArtifact(pool,{kind:a.fileName.endsWith('.nav')?'NAVIGATION':'ARCHIVE',key:a.fileName,sha256:a.sha256,byteSize:a.byteSize});}
  if(claim.key==='osm-portugal'){
    const id=z.string().parse(plan.activation.geographic.approachReleaseId),source=join(work,'approach-map'),prefix=join('approach-network',id);
    const network=ApproachNetworkManifestSchema.parse(await boundedJson(join(source,prefix,'manifest.json'),8*1024**2));
    if(network.source.sha256!==plan.activation.geographic.sourceSha256)throw Error('Approach network is not the candidate OSM snapshot');
    for(const a of network.shards){await retainRefreshFile(join(source,a.path),join(mapRoot,a.path),a);await recordGeographicArtifact(pool,{kind:'ARCHIVE',key:a.path,sha256:a.sha256,byteSize:a.byteSize});}
    for(const name of ['manifest.json','build-receipt.json'])await retainRefreshFile(join(source,prefix,name),join(mapRoot,prefix,name),await fileBinding(join(source,prefix,name)));
    await pool.query(`INSERT INTO rockexplorer.approach_network_releases(release_id,manifest_sha256,manifest) VALUES($1,$2,$3) ON CONFLICT DO NOTHING`,[id,sha(network),canonicalJson(network)]);
    if((await pool.query('SELECT manifest_sha256 FROM rockexplorer.approach_network_releases WHERE release_id=$1',[id])).rows[0]?.manifest_sha256!==sha(network))throw Error('Prepared approach network conflicts with a retained version');
  }
  if(claim.key==='geology'){
    const source=z.string().parse(plan.activation.geologyDirectory),release=GeologyDataReleaseSchema.parse(await boundedJson(join(source,'release.json'))),storeRoot=process.env.ROCKEXPLORER_ARTIFACT_ROOT!;
    for(const artifact of [release.artifact,release.sourceEvidence]){await retainRefreshFile(join(source,'artifacts',artifact.key),join(storeRoot,artifact.key),artifact);await recordGeographicArtifact(pool,{...artifact,kind:'ARTIFACT'});}
    await importGeologyDataRelease(pool,release,new DiscoveryArtifactStore(storeRoot));
  }
  return {staged:true,publicationId};
}
export async function activateDatasetPublication(pool:pg.Pool,claim:BuildClaim,root:string,publicationId:string,rollback=false){
  const plan=z.record(z.any()).parse(await boundedJson(join(root,'publications',z.string().uuid().parse(publicationId),'publication.json')));
  if(plan.versionId!==claim.versionId)throw Error('Publication belongs to another candidate');const activation=rollback?plan.rollback:plan.activation;
  const directory=join(root,'publications',publicationId),before=ConfigurationSchema.parse(await boundedJson(join(directory,'configuration-before.json'),16*1024**2)),next=ConfigurationSchema.parse(await boundedJson(join(directory,'configuration.json'),16*1024**2));
  if(sha(before)!==plan.previousConfigurationSha256||sha(next)!==plan.nextConfigurationSha256)throw Error('Publication configuration changed');
  const expected=rollback?next:before,target=rollback?before:next,db=await pool.connect();
  try{await db.query('BEGIN');await db.query("SELECT pg_advisory_xact_lock(hashtextextended('rockexplorer:publication-import',0))");
    const owned=(await db.query(`SELECT 1 FROM rockexplorer.dataset_refresh_jobs j JOIN rockexplorer.dataset_refresh_versions v ON v.id=j.version_id JOIN rockexplorer.dataset_refresh_schedules s ON s.key=v.key
      WHERE j.version_id=$1 AND j.claim_token=$2 AND j.claim_until>clock_timestamp() AND (s.observed_fingerprint=v.fingerprint OR $3) FOR UPDATE OF j`,[claim.versionId,claim.token,rollback])).rowCount;
    if(!owned)throw Error('Publication lease expired or source superseded');
    const active=(await db.query('SELECT id,revision FROM rockexplorer.active_configuration WHERE singleton FOR UPDATE')).rows[0];
    if(active?.id!==target.id||active?.revision!==target.revision){
      if(active?.id!==expected.id||active?.revision!==expected.revision)throw Error('Concurrent geographic configuration prevents activation');
  if(activation.geographic)await activateGeographicSnapshot(pool,activation.geographic,db);
  if(activation.geologyId)await activateGeologyDataRelease(pool,z.string().uuid().parse(activation.geologyId),
    z.string().uuid().parse(rollback?plan.activation.geologyId:plan.rollback.geologyId),db);
      await db.query('INSERT INTO rockexplorer.dataset_configuration(id,revision,sha256,body) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[target.id,target.revision,sha(target),canonicalJson(target)]);
      const binding=(await db.query('SELECT sha256 FROM rockexplorer.dataset_configuration WHERE id=$1 AND revision=$2',[target.id,target.revision])).rows[0];if(binding.sha256!==sha(target))throw Error('Geographic configuration identity changed');
      await db.query('UPDATE rockexplorer.active_configuration SET id=$1,revision=$2 WHERE singleton',[target.id,target.revision]);
    }
  if(rollback){
    await db.query(`INSERT INTO rockexplorer.dataset_refresh_publications(id,version_id,action,receipt)
      VALUES($1,$2,'ROLLBACK',$3)`,[randomUUID(),claim.versionId,canonicalJson({publicationId,restored:activation})]);
  }
    await db.query('COMMIT');
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
  return {activated:true,rollback,publicationId};
}
export async function finishDatasetPublication(pool:pg.Pool,claim:BuildClaim,root:string,publicationId:string,release:unknown){
  const directory=join(root,'publications',z.string().uuid().parse(publicationId)),plan=z.record(z.any()).parse(await boundedJson(join(directory,'publication.json')));
  if(plan.versionId!==claim.versionId)throw Error('Publication belongs to another candidate');
  const receipt={...plan,signedRelease:release};await recordDatasetPublication(pool,claim,receipt);
  try{await save(join(directory,'published.json'),receipt);}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;
    if(canonicalJson(await boundedJson(join(directory,'published.json')))!==canonicalJson(receipt))throw Error('Published receipt differs');}
  return receipt;
}
