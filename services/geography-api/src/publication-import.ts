import {createReadStream,constants} from 'node:fs';
import {open,realpath,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,sep,basename} from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {from as copyFrom} from 'pg-copy-streams';
import {GeographicPublicationSchema,canonicalJson,type GeographicPublication} from '@topomare/geography-contracts';
import {ConfigurationSchema,type Configuration} from './configuration.js';
import {publicationTables} from './publication-tables.js';
import type {DatabasePool} from './database.js';
const quote=(name:string)=>{if(!/^[a-z][a-z0-9_]{0,80}$/u.test(name))throw Error('Invalid publication identifier');return '"'+name+'"';};
const mutable=new Set(['geographic_search_snapshots','land_data_sources','geographic_sources','lneg_raster_control','icnf_overlay_activation','overlay_display_activation','source_publication_policies','navigation_runtime_state','dataset_refresh_schedules']);
export async function verifyFile(root:string,key:string,sha256:string,byteSize:number){
  const base=await realpath(root),path=resolve(base,key);if(!path.startsWith(base+sep)||await realpath(path)!==path)throw Error('Publication path escaped its namespace');
  const info=await lstat(path);if(!info.isFile()||info.isSymbolicLink()||info.size!==byteSize)throw Error('Publication artifact size differs');
  const hash=createHash('sha256');for await(const chunk of createReadStream(path))hash.update(chunk);if(hash.digest('hex')!==sha256)throw Error('Publication artifact checksum differs');return path;
}
export async function verifyHostedArchives(pool:DatabasePool,hosted:Configuration['national']['coverage'][number]['hosted'],artifacts:GeographicPublication['artifacts'],root:string){
  const declared=new Map(artifacts.filter(a=>a.kind==='ARCHIVE').map(a=>[a.key,a]));
  const checked=new Map<string,string>();
  for(const archive of hosted){
    const key=basename(new URL(archive.archiveUrl).pathname),identity=archive.archiveSha256+':'+archive.archiveByteSize;
    if(checked.has(key)){if(checked.get(key)!==identity)throw Error('Hosted archive identity differs');continue;}
    checked.set(key,identity);
    const entry=declared.get(key),retained=entry?null:(await pool.query("SELECT sha256,byte_size FROM rockexplorer.artifact_inventory WHERE kind='ARCHIVE' AND key=$1",[key])).rows[0];
    if((entry?.sha256??retained?.sha256)!==archive.archiveSha256||Number(entry?.byteSize??retained?.byte_size)!==archive.archiveByteSize)throw Error('Hosted archive is missing from the verified publication inventory: '+key);
    // Declared files are verified below; retained files must still exist with their frozen identity.
    if(!entry)await verifyFile(root,key,archive.archiveSha256,archive.archiveByteSize);
  }
}
export async function importPublication(pool:DatabasePool,raw:unknown,packetRoot:string,roots:Record<GeographicPublication['artifacts'][number]['kind'],string>){
  const publication=GeographicPublicationSchema.parse(raw),manifestSha=createHash('sha256').update(canonicalJson(publication)).digest('hex'),config='configuration' in publication?ConfigurationSchema.parse(publication.configuration):null;
  const seen=(await pool.query('SELECT manifest_sha256 FROM rockexplorer.publication_imports WHERE id=$1',[publication.id])).rows[0];
  if(seen){if(seen.manifest_sha256!==manifestSha)throw Error('Publication ID was reused');return {id:publication.id,sha256:manifestSha,replayed:true};}
  if(config)await verifyHostedArchives(pool,config.national.coverage.flatMap(source=>source.hosted),publication.artifacts,roots.ARCHIVE);
  const paths=new Map<string,string>();
  for(const table of publication.tables){if(!Object.hasOwn(publicationTables,table.table))throw Error('Publication contains an unowned table');for(const file of table.files){if(file.file!==file.sha256+'.part')throw Error('Unbound publication part');if(!paths.has(file.file))paths.set(file.file,await verifyFile(packetRoot,file.file,file.sha256,file.byteSize));}}
  for(const artifact of publication.artifacts)await verifyFile(roots[artifact.kind],artifact.key,artifact.sha256,artifact.byteSize);
  const client=await pool.connect();
  try{await client.query('BEGIN');await client.query("SELECT pg_advisory_xact_lock(hashtextextended('rockexplorer:publication-import',0))");await client.query('SET LOCAL statement_timeout=0');
    const retained=(await client.query('SELECT manifest_sha256 FROM rockexplorer.publication_imports WHERE id=$1',[publication.id])).rows[0];
    if(retained){if(retained.manifest_sha256!==manifestSha)throw Error('Publication ID was reused');await client.query('COMMIT');return {id:publication.id,sha256:manifestSha,replayed:true};}
    for(const table of publication.tables){
      const metadata=(await client.query<{column_name:string;is_identity:string}>(`SELECT column_name,is_identity FROM information_schema.columns WHERE table_schema='rockexplorer' AND table_name=$1`,[table.table])).rows;
      const names=new Set(metadata.map(c=>c.column_name));if(table.columns.some(n=>!names.has(n)))throw Error('Unknown publication column');
      const pk=(await client.query<{name:string}>(`SELECT a.attname name FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey) WHERE i.indrelid=$1::regclass AND i.indisprimary ORDER BY a.attnum`,['rockexplorer.'+table.table])).rows.map(r=>r.name);
      if(!pk.length||pk.some(n=>!table.columns.includes(n)))throw Error('Publication omitted its stable identity');
      const destination='rockexplorer.'+quote(table.table),stage=quote('stage_'+table.table),columns=table.columns.map(quote).join(',');
      await client.query(`CREATE TEMP TABLE ${stage} (LIKE ${destination} INCLUDING DEFAULTS) ON COMMIT DROP`);
      const copy=client.query(copyFrom(`COPY ${stage}(${columns}) FROM STDIN WITH(FORMAT csv)`));
      async function* parts(){for(const file of table.files)for await(const chunk of createReadStream(paths.get(file.file)!))yield chunk;}
      await pipeline(Readable.from(parts()),copy);
      if(publication.contract==='topomare.geography-imagery-publication.v1'){
        if(table.table==='imagery_source_manifests'&&(await client.query(`SELECT 1 FROM ${stage} WHERE modality<>'VISUAL' LIMIT 1`)).rowCount)throw Error('Private analysis imagery cannot be published');
        if(table.table==='imagery_publications'&&(await client.query(`SELECT 1 FROM ${stage} WHERE modality<>'VISUAL' OR receipt->>'status' IS DISTINCT FROM 'COMPLETED' LIMIT 1`)).rowCount)throw Error('Only completed VISUAL imagery can be published');
        if(table.table==='imagery_overview_publications'&&(await client.query(`SELECT 1 FROM ${stage} s WHERE NOT EXISTS(SELECT 1 FROM rockexplorer.imagery_publications p WHERE p.revision=s.parent_revision AND p.modality='VISUAL' AND p.receipt->>'status'='COMPLETED') LIMIT 1`)).rowCount)throw Error('Overview requires its approved display publication');
      }
      const count=Number((await client.query(`SELECT count(*)::text n FROM ${stage}`)).rows[0].n);if(count!==table.rows)throw Error('Publication row count differs');
      const identity=pk.map(n=>`t.${quote(n)}=s.${quote(n)}`).join(' AND '),same=table.columns.map(n=>`t.${quote(n)}::text IS NOT DISTINCT FROM s.${quote(n)}::text`).join(' AND ');
      if(!mutable.has(table.table)&&(await client.query(`SELECT 1 FROM ${destination} t JOIN ${stage} s ON ${identity} WHERE NOT(${same}) LIMIT 1`)).rowCount)throw Error('Published geographic history was changed');
      if(table.table==='geographic_search_snapshots')await client.query('UPDATE rockexplorer.geographic_search_snapshots SET active=false WHERE active');
      const update=table.columns.filter(n=>!pk.includes(n)).map(n=>`${quote(n)}=excluded.${quote(n)}`).join(',');
      await client.query(`INSERT INTO ${destination}(${columns}) OVERRIDING SYSTEM VALUE SELECT ${columns} FROM ${stage} ON CONFLICT(${pk.map(quote).join(',')}) DO ${mutable.has(table.table)&&update?'UPDATE SET '+update:'NOTHING'}`);
      for(const column of metadata.filter(c=>c.is_identity==='YES'))await client.query(`SELECT setval(pg_get_serial_sequence($1,$2),greatest(coalesce((SELECT max(${quote(column.column_name)}) FROM ${destination}),0),1),coalesce((SELECT max(${quote(column.column_name)}) FROM ${destination}),0)>0)`,['rockexplorer.'+table.table,column.column_name]);
    }
    await client.query("SELECT setval(pg_get_serial_sequence('rockexplorer.imagery_publications','revision'),greatest(coalesce((SELECT max(revision) FROM rockexplorer.imagery_publications),0),coalesce((SELECT max(revision) FROM rockexplorer.imagery_overview_publications),0),1),true)");
    for(const artifact of publication.artifacts){
      const prior=(await client.query('SELECT sha256,byte_size FROM rockexplorer.artifact_inventory WHERE kind=$1 AND key=$2',[artifact.kind,artifact.key])).rows[0];
      if(prior&&(prior.sha256!==artifact.sha256||Number(prior.byte_size)!==artifact.byteSize))throw Error('Retained artifact identity was changed');
      await client.query('INSERT INTO rockexplorer.artifact_inventory(kind,key,sha256,byte_size) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[artifact.kind,artifact.key,artifact.sha256,artifact.byteSize]);
    }
    if(config){const json=canonicalJson(config),sha=createHash('sha256').update(json).digest('hex'),previous=(await client.query('SELECT sha256 FROM rockexplorer.dataset_configuration WHERE id=$1 AND revision=$2',[config.id,config.revision])).rows[0];
    if(previous&&previous.sha256!==sha)throw Error('Dataset configuration revision was changed');
    await client.query('INSERT INTO rockexplorer.dataset_configuration(id,revision,sha256,body) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[config.id,config.revision,sha,json]);
    await client.query('INSERT INTO rockexplorer.active_configuration(singleton,id,revision) VALUES(true,$1,$2) ON CONFLICT(singleton) DO UPDATE SET id=excluded.id,revision=excluded.revision',[config.id,config.revision]);}
    await client.query('INSERT INTO rockexplorer.publication_imports(id,producer,manifest_sha256,manifest) VALUES($1,$2,$3,$4)',[publication.id,publication.producer,manifestSha,canonicalJson(publication)]);
    await client.query('COMMIT');return {id:publication.id,sha256:manifestSha,replayed:false};
  }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}
