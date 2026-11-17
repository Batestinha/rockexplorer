import {readFile,readdir} from 'node:fs/promises';
import type {Pool} from 'pg';

/** Complete historical fixture schemas before exercising the current owner. */
export async function currentTestSchema(pool:Pool,activate=true){
  const directory=new URL('../../../db/climbing/',import.meta.url);
  const applied=new Set((await pool.query('SELECT version FROM climbing.migrations')).rows.map(r=>r.version));
  for(const name of (await readdir(directory)).filter(n=>/^\d+_.*\.sql$/u.test(n)).sort())
    if(!applied.has(Number(name.split('_')[0])))await pool.query(await readFile(new URL(name,directory),'utf8'));
  if(activate)await pool.query('UPDATE climbing.contract_activation SET active=true WHERE version=2');
}
