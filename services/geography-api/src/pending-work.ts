import pg from 'pg';
import {pendingSourceWork} from './pending-source-work.js';
import {privateFile} from './private-file.js';
const pool=new pg.Pool({connectionString:(await privateFile(process.env.ROCKEXPLORER_DATABASE_URL_FILE,4096)).trim(),max:1,statement_timeout:5000});
try{
  const jobs={'rockexplorer-sources':await pendingSourceWork(pool)};
  process.stdout.write(JSON.stringify({schemaVersion:'topomare.pending-heavy-work.v1',app:'rockexplorer',jobs})+'\n');
}finally{await pool.end();}
