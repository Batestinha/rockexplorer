import {constants} from 'node:fs';
import {open,readFile} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import pg from 'pg';
import {z} from 'zod';
import {PlatformAuthorization} from './authorization.js';
import {ClientsSchema,createClimbingServer} from './server.js';
import {ClimbingStore} from './store.js';

async function privateFile(name:string,maximum=65536){
  const path=process.env[name];if(!path||!isAbsolute(path))throw Error('Missing private configuration');
  const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{const st=await file.stat();if(!st.isFile()||st.size<1||st.size>maximum||(st.mode&0o077)!==0)throw Error('Invalid private configuration');
    return (await file.readFile('utf8')).trim();}finally{await file.close();}
}
let pool:pg.Pool|undefined;
try{
  pool=new pg.Pool({connectionString:await privateFile('CLIMBING_DATABASE_URL_FILE',4096),max:8,
    connectionTimeoutMillis:5000,query_timeout:30000,idleTimeoutMillis:30000});
  const ready=async()=>{const version=(await pool!.query('SELECT max(version)::int version FROM climbing.migrations')).rows[0]?.version;
    if(version!==3)throw Error('Climbing migration mismatch');};await ready();
  const certPath=process.env.CLIMBING_TLS_CERT_FILE;if(!certPath||!isAbsolute(certPath))throw Error('Missing TLS certificate');
  const tls={key:await privateFile('CLIMBING_TLS_KEY_FILE'),cert:await readFile(certPath,'utf8')};
  const server=createClimbingServer({store:new ClimbingStore(pool),ready,tls,
    clients:ClientsSchema.parse(JSON.parse(await privateFile('CLIMBING_CLIENTS_FILE'))),
    authorization:new PlatformAuthorization(z.string().url().parse(process.env.CLIMBING_PLATFORM_ORIGIN),await privateFile('CLIMBING_PLATFORM_TOKEN_FILE',256))});
  let closing:Promise<void>|undefined;const close=()=>closing??=(async()=>{await server.close();await pool!.end();})();
  process.once('SIGTERM',()=>void close());process.once('SIGINT',()=>void close());
  await server.listen({host:'0.0.0.0',port:z.coerce.number().int().min(1).max(65535).parse(process.env.CLIMBING_PORT??8443)});
}catch{await pool?.end();console.error(JSON.stringify({event:'climbing-startup-failed'}));process.exitCode=1;}
