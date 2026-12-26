import pg from 'pg';
import {captureGeographyRecovery,restoreGeographyRecovery} from './recovery.js';
import {importQuotaHandoff} from './quota-handoff.js';
import {readFile,open,mkdir} from 'node:fs/promises';
import {constants} from 'node:fs';
import {resolve,isAbsolute} from 'node:path';
import {privateFile} from './private-file.js';
import {migrate} from './migrate.js';
import {importPublication} from './publication-import.js';
import {z} from 'zod';
const action=process.argv[2],pool=new pg.Pool({connectionString:(await privateFile(process.env.ROCKEXPLORER_DATABASE_URL_FILE,4096)).trim(),max:2});
try{
  if(action==='migrate'){
    await migrate(pool,resolve(import.meta.dirname,'../../../db/migrations'));
    // The dataset catalogue keeps uploaded sources inside the geographic data namespace. The service mounts only this
    // directory writable, so it has to exist before the catalogue is switched on.
    const catalogue=process.env.ROCKEXPLORER_CATALOGUE_UPLOAD_ROOT;
    if(catalogue){if(!isAbsolute(catalogue))throw Error('The catalogue root must be an absolute path');await mkdir(catalogue,{recursive:true,mode:0o750});}
    console.info(JSON.stringify({action,status:'complete',...(catalogue?{catalogueRoot:catalogue}:{})}));
  }
  else if(action==='capture'||action==='restore'){
    const directory=process.argv[3];if(!directory||!isAbsolute(directory))throw Error('An absolute recovery directory is required');
    const connection=(await privateFile(process.env.ROCKEXPLORER_DATABASE_URL_FILE,4096)).trim();
    if(action==='capture')console.info(JSON.stringify(await captureGeographyRecovery(connection,directory)));
    else {const root=(name:string)=>{const path=process.env[name];if(!path||!isAbsolute(path))throw Error('Owned recovery root required');return path;};
      console.info(JSON.stringify(await restoreGeographyRecovery(connection,directory,{ARCHIVE:root('ROCKEXPLORER_ARCHIVE_ROOT'),GLOBAL_ARCHIVE:root('ROCKEXPLORER_GLOBAL_MAP_ROOT'),ARTIFACT:root('ROCKEXPLORER_ARTIFACT_ROOT'),NAVIGATION:root('ROCKEXPLORER_ARCHIVE_ROOT'),
        ...(process.env.ROCKEXPLORER_CATALOGUE_UPLOAD_ROOT?{CATALOGUE_SOURCE:root('ROCKEXPLORER_CATALOGUE_UPLOAD_ROOT')}:{})})));}
  }
  else if(action==='import'){
    const directory=process.argv[3];if(!directory||!isAbsolute(directory))throw Error('An absolute publication directory is required');
    const handle=await open(resolve(directory,'manifest.json'),constants.O_RDONLY|constants.O_NOFOLLOW);let manifest:unknown;
    try{const stat=await handle.stat();if(!stat.isFile()||stat.size>128*1024**2)throw Error('Publication manifest exceeds its bound');manifest=JSON.parse(await handle.readFile('utf8'));}finally{await handle.close();}
    const root=(name:string)=>{const path=process.env[name];if(!path||!isAbsolute(path))throw Error('Missing owned artifact root');return path;};
    console.info(JSON.stringify(await importPublication(pool,manifest,directory,{ARCHIVE:root('ROCKEXPLORER_ARCHIVE_ROOT'),GLOBAL_ARCHIVE:root('ROCKEXPLORER_GLOBAL_MAP_ROOT'),ARTIFACT:root('ROCKEXPLORER_ARTIFACT_ROOT'),NAVIGATION:root('ROCKEXPLORER_ARCHIVE_ROOT')})));
  }else if(action==='quota-handoff'){
    console.info(JSON.stringify(await importQuotaHandoff(pool,JSON.parse(await privateFile(process.argv[3],1024*1024)))));
  }else if(action==='roles'){
    const definitions=z.array(z.object({role:z.enum(['rockexplorer_api','rockexplorer_worker']),passwordFile:z.string()}).strict()).length(2).refine(entries=>new Set(entries.map(e=>e.role)).size===2).parse(JSON.parse(await privateFile(process.argv[3])));
    const client=await pool.connect();try{await client.query('BEGIN');
      await client.query('REVOKE ALL ON SCHEMA rockexplorer FROM PUBLIC');
      for(const entry of definitions){const password=(await privateFile(entry.passwordFile,4096)).trim();if(!/^[A-Za-z0-9_-]{43,256}$/u.test(password))throw Error('Role password must be a private high-entropy generated value');
        const exists=(await client.query('SELECT 1 FROM pg_roles WHERE rolname=$1',[entry.role])).rowCount;
        // Bootstrap new service roles only; this command never rotates an existing credential.
        if(!exists){const quoted=(await client.query<{quoted:string}>('SELECT quote_literal($1) quoted',[password])).rows[0]!.quoted;await client.query(`CREATE ROLE ${entry.role} LOGIN PASSWORD ${quoted} NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION`);}
        await client.query(`GRANT USAGE ON SCHEMA rockexplorer TO ${entry.role}; GRANT SELECT ON ALL TABLES IN SCHEMA rockexplorer TO ${entry.role}; GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA rockexplorer TO ${entry.role}`);
        if(entry.role==='rockexplorer_api')await client.query(`GRANT INSERT ON rockexplorer.map_appearance_revisions,rockexplorer.storage_retention_events,rockexplorer.dataset_refresh_requests,rockexplorer.audit_events TO rockexplorer_api;
          GRANT INSERT,UPDATE ON rockexplorer.geographic_search_usage,rockexplorer.jobs,rockexplorer.land_data_sources,rockexplorer.dataset_refresh_schedules TO rockexplorer_api;
          GRANT INSERT,UPDATE,DELETE ON rockexplorer.national_tile_cache TO rockexplorer_api;
          GRANT INSERT ON rockexplorer.regional_configurations,rockexplorer.regional_activations,rockexplorer.catalogue_editions,rockexplorer.catalogue_edition_files,
            rockexplorer.catalogue_features,rockexplorer.catalogue_dataset_events TO rockexplorer_api;
          GRANT INSERT,UPDATE ON rockexplorer.catalogue_datasets,rockexplorer.catalogue_uploads,rockexplorer.catalogue_registrations TO rockexplorer_api`);
        else await client.query('GRANT INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA rockexplorer TO rockexplorer_worker');
      }
      await client.query('GRANT UPDATE(next_refresh_at) ON rockexplorer.geographic_sources TO rockexplorer_api');
      await client.query('COMMIT');console.info(JSON.stringify({action,status:'complete'}));
    }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
  }else throw Error('Use migrate, import, quota-handoff, roles, capture, or restore');
}catch(error){console.error(JSON.stringify({action,status:'failed',error:error instanceof Error?error.message:'operator_failed'}));process.exitCode=1;}
finally{await pool.end();}
