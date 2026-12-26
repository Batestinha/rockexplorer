import pg from 'pg';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {mkdir,open,readFile,lstat,realpath} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {z} from 'zod';
import {canonicalJson} from '@topomare/geography-contracts';
import {verifyFile} from './publication-import.js';
const File=z.object({file:z.string().regex(/^[a-z-]+\.(dump|jsonl)$/u),sha256:z.string().regex(/^[a-f0-9]{64}$/u),byteSize:z.number().int().positive().safe()}).strict();
const Asset=z.object({kind:z.enum(['ARCHIVE','GLOBAL_ARCHIVE','ARTIFACT','NAVIGATION','CATALOGUE_SOURCE']),key:z.string().min(1).max(1000),sha256:z.string().regex(/^[a-f0-9]{64}$/u),byteSize:z.number().int().positive().safe()}).strict();
const Manifest=z.object({schemaVersion:z.literal(1),contract:z.literal('topomare.geography-recovery.v1'),createdAt:z.string().datetime(),dump:File,inventory:File,artifactCount:z.number().int().nonnegative(),artifactBytes:z.number().int().nonnegative().safe(),configuration:z.object({id:z.string(),revision:z.string(),sha256:z.string().regex(/^[a-f0-9]{64}$/u)}).strict()}).strict();
export type RecoveryTools={pgDump?:string;pgRestore?:string};
/** Where each kind of retained file lives. The catalogue's root is needed only when the capture lists uploaded dataset sources. */
export type RecoveryRoots=Record<Exclude<z.infer<typeof Asset>['kind'],'CATALOGUE_SOURCE'>,string>&{CATALOGUE_SOURCE?:string};
async function digest(file:string){const info=await lstat(file);if(!info.isFile()||info.isSymbolicLink())throw Error('Recovery member must be a regular file');const hash=createHash('sha256');for await(const bytes of createReadStream(file))hash.update(bytes);return {sha256:hash.digest('hex'),byteSize:info.size};}
async function postgres(command:'pg_dump'|'pg_restore',connection:string,args:string[],tools:RecoveryTools){
  const url=new URL(connection);if(url.protocol!=='postgresql:'||!url.hostname||!/^\/[A-Za-z_][A-Za-z0-9_]*$/u.test(url.pathname))throw Error('Private owned database URL required');
  const env={...process.env,PGHOST:url.hostname,PGPORT:url.port||'5432',PGUSER:decodeURIComponent(url.username),PGPASSWORD:decodeURIComponent(url.password),PGDATABASE:decodeURIComponent(url.pathname.slice(1)),PGCONNECT_TIMEOUT:'10'};
  await new Promise<void>((done,fail)=>{const executable=(command==='pg_dump'?tools.pgDump:tools.pgRestore)??command;const child=spawn(executable,args,{env,stdio:['ignore','ignore','pipe'],shell:false});child.stderr.resume();
    const timer=setTimeout(()=>child.kill('SIGTERM'),60*60_000),force=setTimeout(()=>child.kill('SIGKILL'),60*60_000+10000);
    const clear=()=>{clearTimeout(timer);clearTimeout(force);};child.once('error',()=>{clear();fail(Error('Owned database recovery command unavailable'));});child.once('close',code=>{clear();code===0?done():fail(Error('Owned database recovery command failed: '+command));});
  });
}
export async function captureGeographyRecovery(connection:string,directory:string,tools:RecoveryTools={}){
  if(!isAbsolute(directory))throw Error('An absolute new capture directory is required');await mkdir(directory,{mode:0o700});
  const pool=new pg.Pool({connectionString:connection,max:1}),client=await pool.connect();
  try{await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const snapshot=(await client.query('SELECT pg_export_snapshot() snapshot')).rows[0].snapshot;
    const configuration=(await client.query('SELECT c.id,c.revision,c.sha256 FROM rockexplorer.active_configuration a JOIN rockexplorer.dataset_configuration c USING(id,revision) WHERE a.singleton')).rows[0];if(!configuration)throw Error('No active owned configuration to capture');
    const inventoryFile=join(directory,'artifacts.jsonl'),file=await open(inventoryFile,'wx',0o600);let count=0,bytes=0,size=0;
    try{await client.query('DECLARE recovery_assets NO SCROLL CURSOR FOR SELECT kind,key,sha256,byte_size FROM rockexplorer.artifact_inventory ORDER BY kind,key');
      for(;;){const batch=await client.query('FETCH 500 FROM recovery_assets');if(!batch.rowCount)break;
        for(const row of batch.rows){const asset=Asset.parse({kind:row.kind,key:row.key,sha256:row.sha256,byteSize:Number(row.byte_size)}),line=canonicalJson(asset)+'\n';count++;bytes+=asset.byteSize;size+=Buffer.byteLength(line);
          if(count>200000||size>128*1024**2||!Number.isSafeInteger(bytes))throw Error('Recovery inventory exceeds its bound');await file.write(line);}
      }
      // Empty inventories remain a valid, hashed JSON-lines member.
      if(!count)await file.write('\n');await file.sync();
    }finally{await file.close();}
    await postgres('pg_dump',connection,['--format=custom','--schema=rockexplorer','--no-owner','--no-acl','--snapshot='+snapshot,'--file='+join(directory,'geography.dump')],tools);
    await client.query('COMMIT');
    const manifest=Manifest.parse({schemaVersion:1,contract:'topomare.geography-recovery.v1',createdAt:new Date().toISOString(),dump:{file:'geography.dump',...await digest(join(directory,'geography.dump'))},inventory:{file:'artifacts.jsonl',...await digest(inventoryFile)},artifactCount:count,artifactBytes:bytes,configuration});
    const output=await open(join(directory,'recovery.json'),'wx',0o600);try{await output.writeFile(canonicalJson(manifest)+'\n');await output.sync();}finally{await output.close();}
    return manifest;
  }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();await pool.end();}
}
export async function restoreGeographyRecovery(connection:string,directory:string,roots:RecoveryRoots,tools:RecoveryTools={}){
  const base=await realpath(directory),metadata=await lstat(join(base,'recovery.json'));if(!metadata.isFile()||metadata.isSymbolicLink()||metadata.size>16384)throw Error('Recovery manifest is not a bounded regular file');
  const manifest=Manifest.parse(JSON.parse(await readFile(join(base,'recovery.json'),'utf8')));
  await verifyFile(base,manifest.dump.file,manifest.dump.sha256,manifest.dump.byteSize);await verifyFile(base,manifest.inventory.file,manifest.inventory.sha256,manifest.inventory.byteSize);
  if(manifest.inventory.byteSize>128*1024**2)throw Error('Recovery inventory exceeds its bound');
  let count=0,bytes=0;const seen=new Set<string>();
  for(const line of (await readFile(join(base,manifest.inventory.file),'utf8')).split('\n').filter(Boolean)){
    const asset=Asset.parse(JSON.parse(line)),id=asset.kind+':'+asset.key;if(seen.has(id))throw Error('Duplicate recovery artifact');seen.add(id);
    const owned=roots[asset.kind];if(!owned)throw Error('This capture holds uploaded dataset sources: the owned catalogue root is required to restore it');
    await verifyFile(owned,asset.key,asset.sha256,asset.byteSize);count++;bytes+=asset.byteSize;
  }
  if(count!==manifest.artifactCount||bytes!==manifest.artifactBytes)throw Error('Recovery inventory totals differ');
  const pool=new pg.Pool({connectionString:connection,max:1});
  try{
    // Restore is deliberately restricted to a fresh owned database. It cannot
    // erase or replace an existing runtime, including a partially restored one.
    if((await pool.query("SELECT 1 FROM pg_namespace WHERE nspname='rockexplorer'")).rowCount)throw Error('Restore target already contains geographic state');
    await pool.query('CREATE EXTENSION IF NOT EXISTS postgis; CREATE EXTENSION IF NOT EXISTS pg_trgm');
    await postgres('pg_restore',connection,['--single-transaction','--exit-on-error','--no-owner','--no-acl','--dbname='+new URL(connection).pathname.slice(1),join(base,manifest.dump.file)],tools);
    const configuration=(await pool.query('SELECT c.id,c.revision,c.sha256 FROM rockexplorer.active_configuration a JOIN rockexplorer.dataset_configuration c USING(id,revision) WHERE a.singleton')).rows[0];
    if(canonicalJson(configuration)!==canonicalJson(manifest.configuration))throw Error('Restored configuration differs');
    return {restored:true,configuration,artifactCount:count};
  }finally{await pool.end();}
}
