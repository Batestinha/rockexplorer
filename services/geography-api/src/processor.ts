import pg from 'pg';
import {privateFile} from './private-file.js';
import {runSourcePass} from './source-worker.js';
import {refreshIcnfComposite} from './icnf-overlay-service.js';
import {refreshOverlayDisplays} from './overlay-display-builder.js';
const pool=new pg.Pool({connectionString:(await privateFile(process.env.ROCKEXPLORER_DATABASE_URL_FILE,4096)).trim(),max:3});
// An idle connection the database ends (a restart, an administrator command) is dropped from the pool and logged;
// without a listener the pool's 'error' event ends the whole process.
pool.on('error',error=>console.error(JSON.stringify({event:'rockexplorer-processor-database-idle-connection-lost',reason:error.message.slice(0,200)})));
if(process.getuid?.()===0){process.setgroups!([]);process.setgid!(62014);process.setuid!(62014);}
const controller=new AbortController();process.once('SIGTERM',()=>controller.abort());process.once('SIGINT',()=>controller.abort());
try{
 const action=process.argv[2],signal=AbortSignal.any([controller.signal,AbortSignal.timeout(action==='sources'?6*60000:2*3600000)]);
 if(action==='sources')console.info(JSON.stringify({action,processed:await runSourcePass(pool,signal)}));
 else if(action==='overlays'){await refreshIcnfComposite(pool,signal);console.info(JSON.stringify({action,releases:await refreshOverlayDisplays(pool,signal)}));}
 else throw Error('Choose sources or overlays');
}catch{console.error(JSON.stringify({event:'geography-processing-failed',action:process.argv[2]}));process.exitCode=1;}
finally{controller.abort();await pool.end();}
