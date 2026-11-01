import {readdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import type {DatabasePool} from './database.js';
export async function migrate(pool:DatabasePool,root:string){
  const files=(await readdir(root)).filter(f=>/^\d{3}_[a-z0-9_]+\.sql$/u.test(f)).sort(),client=await pool.connect();
  try{await client.query("SELECT pg_advisory_lock(hashtextextended('rockexplorer:migrations',0))");
    await client.query('CREATE SCHEMA IF NOT EXISTS rockexplorer; CREATE TABLE IF NOT EXISTS rockexplorer.schema_migrations(version text PRIMARY KEY,sha256 text NOT NULL,applied_at timestamptz NOT NULL DEFAULT clock_timestamp())');
    const applied=new Map((await client.query<{version:string;sha256:string}>('SELECT version,sha256 FROM rockexplorer.schema_migrations')).rows.map(r=>[r.version,r.sha256]));
    for(const version of applied.keys())if(!files.includes(version))throw Error('Unknown applied geographic migration');
    for(const file of files){const sql=await readFile(join(root,file),'utf8'),sha=createHash('sha256').update(sql).digest('hex');
      if(applied.has(file)){if(applied.get(file)!==sha)throw Error('Applied geographic migration was changed');continue;}
      await client.query('BEGIN');try{await client.query(sql);await client.query('INSERT INTO rockexplorer.schema_migrations(version,sha256) VALUES($1,$2)',[file,sha]);await client.query('COMMIT');}catch(error){await client.query('ROLLBACK');throw error;}
    }
  }finally{await client.query("SELECT pg_advisory_unlock(hashtextextended('rockexplorer:migrations',0))").catch(()=>{});client.release();}
}
