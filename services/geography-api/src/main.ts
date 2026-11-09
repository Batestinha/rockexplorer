import pg from 'pg';
import Fastify from 'fastify';
import {readFile} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import {z} from 'zod';
import {privateFile} from './private-file.js';
import {configuration} from './configuration.js';
import {ProviderCredentialsSchema} from './provider-auth.js';
import {buildServer} from './server.js';
const required=(name:string)=>{const value=process.env[name];if(!value||!isAbsolute(value))throw Error(name+' must be an absolute path');return value;};
const pool=new pg.Pool({connectionString:(await privateFile(process.env.ROCKEXPLORER_DATABASE_URL_FILE,4096)).trim(),max:12,query_timeout:20000,connectionTimeoutMillis:5000,idleTimeoutMillis:30000});
// An idle connection the database ends (a restart, an administrator command) is dropped from the pool and logged;
// without a listener the pool's 'error' event ends the whole process.
pool.on('error',error=>console.error(JSON.stringify({event:'rockexplorer-database-idle-connection-lost',reason:error.message.slice(0,200)})));
try{
  const config=await configuration(pool),credentials=ProviderCredentialsSchema.parse(JSON.parse(await privateFile(process.env.ROCKEXPLORER_PROVIDER_CREDENTIALS_FILE)));
  const tlsKey=await privateFile(process.env.ROCKEXPLORER_TLS_KEY_FILE),tlsCert=await readFile(required('ROCKEXPLORER_TLS_CERT_FILE'),'utf8');
  const geoapifyKey=process.env.ROCKEXPLORER_GEOAPIFY_KEY_FILE?(await privateFile(process.env.ROCKEXPLORER_GEOAPIFY_KEY_FILE,4096)).trim():undefined;
  const server=buildServer({pool,configuration:config,credentials,archiveRoot:required('ROCKEXPLORER_ARCHIVE_ROOT'),globalMapRoot:required('ROCKEXPLORER_GLOBAL_MAP_ROOT'),cacheRoot:required('ROCKEXPLORER_CACHE_ROOT'),
    ...(geoapifyKey?{geoapifyKey}:{}),...(process.env.ROCKEXPLORER_NAVIGATION_ORIGIN?{navigationOrigin:process.env.ROCKEXPLORER_NAVIGATION_ORIGIN}:{}),tls:{key:tlsKey,cert:tlsCert}});
  const health=Fastify({logger:false,requestTimeout:6000});
  health.get('/health/live',async()=>({status:'ok',service:'rockexplorer'}));
  health.get('/health/ready',async(_request,reply)=>{
    const row=(await pool.query('SELECT revision FROM rockexplorer.active_configuration WHERE singleton')).rows[0];
    if(row?.revision!==config.revision)return reply.code(503).send({status:'reloading'});
    return {status:'ok',service:'rockexplorer',revision:config.revision};
  });
  let closing:Promise<void>|undefined,polling=false;
  const close=()=>closing??=(async()=>{clearInterval(timer);await Promise.all([server.close(),health.close()]);await pool.end();})();
  const timer=setInterval(()=>{if(polling||closing)return;polling=true;
    void pool.query('SELECT revision FROM rockexplorer.active_configuration WHERE singleton')
      .then(async result=>{if(result.rows[0]?.revision!==config.revision){await close();process.exitCode=75;}})
      .catch(()=>{}).finally(()=>{polling=false;});
  },30000);timer.unref();
  process.once('SIGTERM',()=>void close());process.once('SIGINT',()=>void close());
  await health.listen({host:'0.0.0.0',port:z.coerce.number().int().min(1).max(65535).parse(process.env.HEALTH_PORT??8081)});
  await server.listen({host:'0.0.0.0',port:z.coerce.number().int().min(1).max(65535).parse(process.env.PORT??8443)});
  console.info(JSON.stringify({event:'geography-ready',revision:config.revision}));
}catch{await pool.end();console.error(JSON.stringify({event:'geography-startup-failed'}));process.exitCode=1;}
