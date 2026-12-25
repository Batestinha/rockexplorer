import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import pg from 'pg';
import {randomUUID,createHash} from 'node:crypto';
import {readFile,mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {captureGeographyRecovery,restoreGeographyRecovery} from '../src/recovery.js';
import {GeographicApproachNetwork} from '../src/approach-network.js';
import {importQuotaHandoff} from '../src/quota-handoff.js';
import {migrate} from '../src/migrate.js';
import {importPublication} from '../src/publication-import.js';
import {ConfigurationSchema} from '../src/configuration.js';
import {runSourcePass,pendingSourceWork} from '../src/source-worker.js';
import {acquireScanningSource} from '../src/scanning-source-adapters.js';
import {buildServer} from '../src/server.js';
import {canonicalJson} from '@topomare/geography-contracts';
import {activateDatasetPublication} from '../../../scripts/lib/dataset-refresh-publication.js';
const fixtureText=await readFile(new URL('./configuration.json',import.meta.url),'utf8');
const url=process.env.GEOGRAPHY_TEST_DATABASE_URL;
describe.skipIf(!url)('independent geography publication',()=>{
  const database='geography_it_'+randomUUID().replaceAll('-','');let pool:pg.Pool,admin:pg.Pool,root:string;
  const configuration=ConfigurationSchema.parse(JSON.parse(fixtureText));
  beforeAll(async()=>{admin=new pg.Pool({connectionString:url!});await admin.query(`CREATE DATABASE "${database}"`);console.info(JSON.stringify({testDatabaseCreated:database}));const connection=new URL(url!);connection.pathname='/'+database;pool=new pg.Pool({connectionString:connection.href,max:4});root=await mkdtemp(join(tmpdir(),'geography-publication-'));console.info(JSON.stringify({testDirectoryCreated:root}));await migrate(pool,new URL('../../../db/migrations',import.meta.url).pathname);},30000);
  afterAll(async()=>{await pool?.end();if(admin){await admin.query(`DROP DATABASE IF EXISTS "${database}"`);await admin.end();console.info(JSON.stringify({testDatabaseRemoved:database}));}if(root)await rm(root,{recursive:true,force:true});});
  const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
  async function packet(color='#A855F7'){
    const bytes=Buffer.from(`1,${color},#22D3EE,#F4511E,2026-01-01T00:00:00Z,,,\n`),hash=sha(bytes);await writeFile(join(root,hash+'.part'),bytes);
    return {schemaVersion:1,contract:'topomare.geography-publication.v1',id:randomUUID(),producer:'rockdev',createdAt:'2026-01-01T00:00:00.000Z',configuration,tables:[{table:'map_appearance_revisions',columns:['revision','region_color','area_color','sector_color','updated_at','actor_user_id','mutation_id','request_sha256'],rows:1,files:[{file:hash+'.part',sha256:hash,byteSize:bytes.length}]}],artifacts:[]};
  }
  const roots=()=>({ARCHIVE:root,GLOBAL_ARCHIVE:root,ARTIFACT:root,NAVIGATION:root});
  it('preserves post-cutover quota use across late observations and replays',async()=>{
    const packet={schemaVersion:1,contract:'topomare.geography-quota-handoff.v1',id:randomUUID(),producer:'rockdb',observedAt:'2026-10-24T20:00:00.000Z',usage:[{provider:'geoapify',day:'2026-10-24',requests:120}]};
    await importQuotaHandoff(pool,packet);await pool.query("UPDATE rockexplorer.geographic_search_usage SET requests=requests+7 WHERE day='2026-10-24'");
    await importQuotaHandoff(pool,packet);
    await importQuotaHandoff(pool,{...packet,id:randomUUID(),usage:[{...packet.usage[0],requests:125}]});
    await importQuotaHandoff(pool,{...packet,id:randomUUID(),usage:[{...packet.usage[0],requests:110}]});
    expect(Number((await pool.query("SELECT requests FROM rockexplorer.geographic_search_usage WHERE day='2026-10-24'")).rows[0].requests)).toBe(132);
    await expect(importQuotaHandoff(pool,{...packet,usage:[{...packet.usage[0],requests:121}]})).rejects.toThrow(/identity/u);
  });
  it('resolves the current authoring network only from its owned runtime state',async()=>{expect(await new GeographicApproachNetwork(pool,root).current()).toBeNull();await expect(new GeographicApproachNetwork(pool,root).manifest('../foreign')).rejects.toThrow();});
  it('reports an empty public acquisition queue without private inputs',async()=>{expect(await pendingSourceWork(pool)).toBe(false);});
  it('fails before activation when a checksum differs',async()=>{const p=await packet();await writeFile(join(root,p.tables[0]!.files[0]!.file),'corrupted');await expect(importPublication(pool,p,root,roots())).rejects.toThrow(/size|checksum/u);expect((await pool.query('SELECT 1 FROM rockexplorer.active_configuration')).rowCount).toBe(0);});
  it('atomically imports and replays the frozen edition without changing its history',async()=>{const p=await packet();expect(await importPublication(pool,p,root,roots())).toMatchObject({id:p.id,replayed:false});expect(await importPublication(pool,p,root,roots())).toMatchObject({id:p.id,replayed:true});expect((await pool.query('SELECT region_color FROM rockexplorer.map_appearance_revisions')).rows).toEqual([{region_color:'#A855F7'}]);});
  it('rejects a new packet that attempts to change an existing published revision',async()=>{const p=await packet('#123456');await expect(importPublication(pool,p,root,roots())).rejects.toThrow(/history/u);expect((await pool.query('SELECT region_color FROM rockexplorer.map_appearance_revisions')).rows[0].region_color).toBe('#A855F7');expect((await pool.query('SELECT 1 FROM rockexplorer.publication_imports')).rowCount).toBe(1);});
  it('never accepts foreign application tables',async()=>{const p=await packet();p.tables[0]!.table='users';await expect(importPublication(pool,p,root,roots())).rejects.toThrow(/unowned/u);});
  it('accepts recurring imagery without resetting geographic configuration or appearance',async()=>{
    const before=(await pool.query('SELECT * FROM rockexplorer.active_configuration')).rows;
    const columns={imagery_source_manifests:['manifest_sha256','source_id','source_version','modality','territory','manifest','geography','created_by','created_at'],imagery_publications:['revision','job_id','scan_job_id','source_sha256','modality','native_crs','cell_x','cell_y','native_resolution','valid_core_pixels','total_core_pixels','geography','receipt','created_at'],imagery_overview_publications:['revision','parent_revision','job_id','receipt','created_at']};
    const publication={schemaVersion:1,contract:'topomare.geography-imagery-publication.v1',id:randomUUID(),producer:'rockdev',createdAt:new Date().toISOString(),tables:Object.entries(columns).map(([table,columns])=>({table,columns,rows:0,files:[]})),artifacts:[]};
    expect(await importPublication(pool,publication,root,roots())).toMatchObject({replayed:false});
    expect((await pool.query('SELECT * FROM rockexplorer.active_configuration')).rows).toEqual(before);
    expect((await pool.query('SELECT region_color FROM rockexplorer.map_appearance_revisions')).rows[0].region_color).toBe('#A855F7');
    await expect(importPublication(pool,{...publication,id:randomUUID(),tables:[...publication.tables.slice(0,2),{...publication.tables[2],table:'map_appearance_revisions'}]},root,roots())).rejects.toThrow(/imagery/i);
    const bytes=Buffer.from('"'+['a'.repeat(64),'private-source','v1','LIDAR','MAINLAND','{}','SRID=4326;POLYGON((-9 38,-8 38,-8 39,-9 38))',randomUUID(),'2026-01-01T00:00:00Z'].join('","')+'"\n'),hash=sha(bytes);await writeFile(join(root,hash+'.part'),bytes);
    const malicious={...publication,id:randomUUID(),tables:[{...publication.tables[0],rows:1,files:[{file:hash+'.part',sha256:hash,byteSize:bytes.length}]},...publication.tables.slice(1)]};
    await expect(importPublication(pool,malicious,root,roots())).rejects.toThrow(/Private analysis/);
    expect((await pool.query('SELECT 1 FROM rockexplorer.imagery_source_manifests')).rowCount).toBe(0);
  });
  it('activates and rolls back a frozen configuration atomically, with a fenced lease',async()=>{
    const id=randomUUID(),versionId=randomUUID(),check=randomUUID(),token=randomUUID(),fingerprint='f'.repeat(64);
    const claim={key:'fixture-refresh',versionId,token,fingerprint,stage:'publish',checkpoint:{},evidence:{},state:'PUBLISHING'};
    await pool.query("INSERT INTO rockexplorer.dataset_refresh_schedules(key,title,interval_days,observed_fingerprint) VALUES($1,'Fixture',7,$2)",[claim.key,fingerprint]);
    await pool.query("INSERT INTO rockexplorer.dataset_refresh_checks(id,key,outcome,fingerprint,evidence) VALUES($1,$2,'CHANGED',$3,'{}')",[check,claim.key,fingerprint]);
    await pool.query("INSERT INTO rockexplorer.dataset_refresh_versions(id,key,check_id,fingerprint,evidence) VALUES($1,$2,$3,$4,'{}')",[versionId,claim.key,check,fingerprint]);
    await pool.query("INSERT INTO rockexplorer.dataset_refresh_jobs(version_id,state,claim_token,claim_until) VALUES($1,'PUBLISHING',$2,clock_timestamp()+interval '10 minutes')",[versionId,token]);
    const next={...configuration,revision:'refresh-'+id},directory=join(root,'publications',id);
    await mkdir(directory,{recursive:true});
    await writeFile(join(directory,'configuration-before.json'),canonicalJson(configuration));
    await writeFile(join(directory,'configuration.json'),canonicalJson(next));
    const plan={versionId,previousConfigurationSha256:sha(Buffer.from(canonicalJson(configuration))),nextConfigurationSha256:sha(Buffer.from(canonicalJson(next))),activation:{},rollback:{}};
    await writeFile(join(directory,'publication.json'),JSON.stringify({...plan,activation:{geologyId:randomUUID()},rollback:{geologyId:randomUUID()}}));
    await expect(activateDatasetPublication(pool,claim,root,id)).rejects.toThrow();
    expect((await pool.query('SELECT revision FROM rockexplorer.active_configuration')).rows[0].revision).toBe(configuration.revision);
    await writeFile(join(directory,'publication.json'),JSON.stringify(plan));
    await expect(activateDatasetPublication(pool,{...claim,token:randomUUID()},root,id)).rejects.toThrow(/lease/);
    await activateDatasetPublication(pool,claim,root,id);
    expect((await pool.query('SELECT revision FROM rockexplorer.active_configuration')).rows[0].revision).toBe(next.revision);
    await activateDatasetPublication(pool,claim,root,id,true);
    expect((await pool.query('SELECT revision FROM rockexplorer.active_configuration')).rows[0].revision).toBe(configuration.revision);
    expect((await pool.query("SELECT action FROM rockexplorer.dataset_refresh_publications WHERE version_id=$1",[versionId])).rows).toEqual([{action:'ROLLBACK'}]);
  });
  it('enforces the separate Rockdb read credential before database access and appearance changes',async()=>{
    const rockdb='b'.repeat(48),rockdev='d'.repeat(48),server=buildServer({pool,configuration,credentials:[{client:'rockdb',sha256:sha(Buffer.from(rockdb)),permissions:['read']},{client:'rockdev',sha256:sha256(rockdev),permissions:['read','appearance.write']}],archiveRoot:root,globalMapRoot:root,cacheRoot:root});
    function sha256(v:string){return sha(Buffer.from(v));}
    try{
      expect((await server.inject({url:'/v1/map-appearance'})).statusCode).toBe(401);
      expect((await server.inject({url:'/v1/map-appearance',headers:{authorization:'Bearer '+rockdb,cookie:'session=blocked'}})).statusCode).toBe(401);
      expect((await server.inject({url:'/v1/map-appearance',headers:{authorization:'Bearer '+rockdb}})).json()).toMatchObject({revision:1,containerColors:{REGION:'#A855F7'}});
      const command={expectedRevision:1,mutationId:randomUUID(),containerColors:{REGION:'#123456',AREA:'#654321',SECTOR:'#112233'}},request={method:'POST' as const,url:'/v1/rpc/appearance.update',payload:{args:[randomUUID(),command]}};
      expect((await server.inject({...request,headers:{authorization:'Bearer '+rockdb}})).statusCode).toBe(403);
      expect((await server.inject({...request,headers:{authorization:'Bearer '+rockdev}})).json()).toMatchObject({revision:2,containerColors:command.containerColors});
      expect((await server.inject({url:'/v2/manifest',headers:{authorization:'Bearer '+rockdb}})).json()).toMatchObject({contract:'topomare.maps-2d-provider.v2',sources:[{id:'ortofotos'}]});
    }finally{await server.close();}
  });

  it('restores the owned database and retained inventory without either application',async()=>{
    const recoveryTools={...(process.env.GEOGRAPHY_TEST_PG_DUMP?{pgDump:process.env.GEOGRAPHY_TEST_PG_DUMP}:{}),...(process.env.GEOGRAPHY_TEST_PG_RESTORE?{pgRestore:process.env.GEOGRAPHY_TEST_PG_RESTORE}:{})};
    const destination='geography_restore_'+randomUUID().replaceAll('-',''),target=new URL(url!);target.pathname='/'+destination;
    await admin.query(`CREATE DATABASE "${destination}"`);console.info(JSON.stringify({testDatabaseCreated:destination}));
    try{const source=new URL(url!);source.pathname='/'+database;const directory=join(root,'recovery');
      const asset=Buffer.from('retained geographic evidence'),hash=sha(asset);await writeFile(join(root,'retained-evidence.bin'),asset);
      await pool.query("INSERT INTO rockexplorer.artifact_inventory(kind,key,sha256,byte_size) VALUES('ARCHIVE','retained-evidence.bin',$1,$2)",[hash,asset.length]);
      const capture=await captureGeographyRecovery(source.href,directory,recoveryTools);expect(capture.configuration.revision).toBe(configuration.revision);expect(capture.artifactCount).toBe(1);
      await writeFile(join(root,'retained-evidence.bin'),'corrupted evidence');
      await expect(restoreGeographyRecovery(target.href,directory,roots(),recoveryTools)).rejects.toThrow(/size|checksum/u);
      await writeFile(join(root,'retained-evidence.bin'),asset);
      // An uploaded dataset source is restored from the catalogue's own root, and not without it.
      const sources=join(root,'catalogue-sources'),upload=Buffer.from('an uploaded dataset source'),second=join(root,'recovery-with-sources');await mkdir(sources);await writeFile(join(sources,'9d1f6c1e-0000-4000-8000-000000000001'),upload);
      await pool.query("INSERT INTO rockexplorer.artifact_inventory(kind,key,sha256,byte_size) VALUES('CATALOGUE_SOURCE','9d1f6c1e-0000-4000-8000-000000000001',$1,$2)",[sha(upload),upload.length]);
      expect((await captureGeographyRecovery(source.href,second,recoveryTools)).artifactCount).toBe(2);
      await expect(restoreGeographyRecovery(target.href,second,roots(),recoveryTools)).rejects.toThrow(/uploaded dataset sources/u);
      await expect(restoreGeographyRecovery(target.href,second,{...roots(),CATALOGUE_SOURCE:root},recoveryTools)).rejects.toThrow();
      expect(await restoreGeographyRecovery(target.href,second,{...roots(),CATALOGUE_SOURCE:sources},recoveryTools)).toMatchObject({restored:true,configuration:capture.configuration});
      const restored=new pg.Pool({connectionString:target.href});try{expect((await restored.query('SELECT count(*)::int n FROM rockexplorer.map_appearance_revisions')).rows[0].n).toBeGreaterThan(0);}finally{await restored.end();}
      await expect(restoreGeographyRecovery(target.href,directory,roots(),recoveryTools)).rejects.toThrow(/already contains/);
    }finally{await admin.query(`DROP DATABASE "${destination}"`);console.info(JSON.stringify({testDatabaseRemoved:destination}));}
  },30000);

  it('enforces disabled regional tools centrally for both consumers',async()=>{
    const token='b'.repeat(48),disabled={...configuration,geography:{...configuration.geography,regional:{coverage:'WORLD' as const,maps:false,inspection:false,routing:false,searchDownloads:false,access:false}}};
    const server=buildServer({pool,configuration:disabled,credentials:[{client:'rockdb',sha256:sha(Buffer.from(token)),permissions:['read']},{client:'rockdev',sha256:sha(Buffer.from('d'.repeat(48))),permissions:['read']}],archiveRoot:root,globalMapRoot:root,cacheRoot:root});
    const headers={authorization:'Bearer '+token};
    try{
      expect((await server.inject({url:'/v2/manifest',headers})).json().sources).toEqual([]);
      expect((await server.inject({url:'/v1/tools/capabilities',headers})).json()).toMatchObject({route:false,inspect:false});
      expect((await server.inject({url:'/v1/tools/search-region',headers})).statusCode).toBe(422);
      expect((await server.inject({url:'/v1/tools/inspect/geology',method:'POST',headers,payload:{coordinate:[0,0]}})).statusCode).toBe(422);
    }finally{await server.close();}
  });

  it('publishes public source pages atomically and retains the last complete edition on failure',async()=>{
    const source=randomUUID(),actor=randomUUID();
    await pool.query(`INSERT INTO rockexplorer.geographic_sources(id,key,label,adapter_key,adapter_kind,adapter_config,created_by)
      VALUES($1,'fixture-source','Public fixture','geojson-http','STRUCTURED_FILE','{"url":"https://example.org/places.geojson"}',$2)`,[source,actor]);
    await pool.query("INSERT INTO rockexplorer.source_publication_policies(source_id,definition,manifest_version,publication_allowed) VALUES($1,'{}',1,true)",[source]);
    const document={type:'FeatureCollection',features:[{type:'Feature',id:'one',geometry:{type:'Point',coordinates:[-8,40]},properties:{name:'Original'}}]};
    const acquire:typeof acquireScanningSource=(adapter,signal,_read,sink)=>acquireScanningSource(adapter,signal,async()=>({value:document,sha256:'a'.repeat(64),byteSize:120}),sink);
    expect(await runSourcePass(pool,new AbortController().signal,acquire)).toBe(true);
    const previous=(await pool.query('SELECT active_snapshot_id FROM rockexplorer.geographic_sources WHERE id=$1',[source])).rows[0].active_snapshot_id;
    expect((await pool.query('SELECT name FROM rockexplorer.source_features WHERE snapshot_id=$1',[previous])).rows).toEqual([{name:'Original'}]);
    await pool.query("UPDATE rockexplorer.geographic_sources SET next_refresh_at='epoch' WHERE id=$1",[source]);
    await expect(runSourcePass(pool,new AbortController().signal,async()=>{throw Error('Incomplete upstream page');})).rejects.toThrow('Incomplete');
    expect((await pool.query('SELECT active_snapshot_id FROM rockexplorer.geographic_sources WHERE id=$1',[source])).rows[0].active_snapshot_id).toBe(previous);
    expect((await pool.query('SELECT count(*)::int n FROM rockexplorer.source_staged_features')).rows[0].n).toBe(0);
    await pool.query("UPDATE rockexplorer.geographic_sources SET next_refresh_at='epoch' WHERE id=$1",[source]);
    await pool.query('UPDATE rockexplorer.source_publication_policies SET publication_allowed=false WHERE source_id=$1',[source]);
    expect(await runSourcePass(pool,new AbortController().signal,acquire)).toBe(false);
  });
  it('reports stale appearance mutations as conflicts',async()=>{
    const token='c'.repeat(48),server=buildServer({pool,configuration,credentials:[{client:'rockdev',sha256:sha(Buffer.from(token)),permissions:['read','appearance.write']},{client:'rockdb',sha256:sha(Buffer.from('b'.repeat(48))),permissions:['read']}],archiveRoot:root,globalMapRoot:root,cacheRoot:root});
    try{expect((await server.inject({method:'POST',url:'/v1/rpc/appearance.update',headers:{authorization:'Bearer '+token},payload:{args:[randomUUID(),{expectedRevision:1,mutationId:randomUUID(),containerColors:{REGION:'#123456',AREA:'#654321',SECTOR:'#112233'}}]}})).statusCode).toBe(409);}
    finally{await server.close();}
  });
});
