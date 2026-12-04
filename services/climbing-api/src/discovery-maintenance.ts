import {constants} from 'node:fs';
import {open} from 'node:fs/promises';
import {parseArgs} from 'node:util';
import {createHash} from 'node:crypto';
import pg from 'pg';
import {exportDiscoveryCreations,verifyDiscoveryOrigins} from './discovery-creations.js';

async function privateFile(path:string,maximum:number){
  const fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{const st=await fd.stat();if(!st.isFile()||st.size>maximum||(st.mode&0o077))throw Error('Invalid private input');
    return await fd.readFile('utf8');}finally{await fd.close();}
}
const {values}=parseArgs({options:{mode:{type:'string'},before:{type:'string'},input:{type:'string'},sha256:{type:'string'}}});
if(!['export-creations','verify-origins'].includes(values.mode??''))throw Error('--mode export-creations|verify-origins required');
const pool=new pg.Pool({connectionString:(await privateFile(process.env.CLIMBING_DATABASE_URL_FILE!,4096)).trim(),
  max:1,connectionTimeoutMillis:5000,options:'-c default_transaction_read_only=on -c jit=off',application_name:'discovery-maintenance'});
const c=await pool.connect();
try{
  await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await c.query("SET LOCAL statement_timeout='10s'");
  await c.query("SET LOCAL lock_timeout='1s'");
  let result;
  if(values.mode==='export-creations')result=await exportDiscoveryCreations(c,values.before!);
  else{
    const bytes=await privateFile(values.input!,32*1024*1024);
    if(createHash('sha256').update(bytes).digest('hex')!==values.sha256)throw Error('Provenance input digest mismatch');
    result=await verifyDiscoveryOrigins(c,JSON.parse(bytes));
    if(!result.verified)process.exitCode=2;
  }
  await c.query('COMMIT');console.info(JSON.stringify(result));
}catch(error){await c.query('ROLLBACK');throw error;}
finally{c.release();await pool.end();}
