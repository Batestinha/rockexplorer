import {constants} from 'node:fs';
import {open,realpath} from 'node:fs/promises';
import {resolve,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import type {ServerInput} from './server.js';
export function registerRetainedAssets(server:FastifyInstance,input:ServerInput,authorize:(request:FastifyRequest)=>Promise<void>){
  server.get('/v1/assets/:sha256',{onRequest:authorize},async(request,reply)=>{
    const sha=z.string().regex(/^[a-f0-9]{64}$/u).parse((request.params as {sha256:string}).sha256);
    const asset=(await input.pool.query<{kind:string;key:string;byte_size:string}>('SELECT kind,key,byte_size FROM rockexplorer.artifact_inventory WHERE sha256=$1 ORDER BY kind,key LIMIT 1',[sha])).rows[0];
    if(!asset)return reply.code(404).send({error:'retained_geography_asset_unavailable'});
    const root=await realpath(asset.kind==='GLOBAL_ARCHIVE'?input.globalMapRoot:asset.kind==='ARTIFACT'?process.env.ROCKEXPLORER_ARTIFACT_ROOT!:input.archiveRoot),path=resolve(root,asset.key),size=Number(asset.byte_size);
    if(!path.startsWith(root+sep)||await realpath(path)!==path)throw Error('Retained artifact escaped its namespace');
    reply.header('etag','"'+sha+'"').header('x-artifact-sha256',sha).header('accept-ranges','bytes').header('cache-control','private, max-age=86400, immutable');
    if(request.method==='HEAD')return reply.header('content-length',size).send();
    const range=/^bytes=(\d+)-(\d+)$/u.exec(request.headers.range??'');
    const start=Number(range?.[1]),end=Number(range?.[2]),length=end-start+1;
    if(!range||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end>=size||length<1||length>16*1024**2)return reply.code(416).header('content-range','bytes */'+size).send({error:'bounded_range_required'});
    const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
    try{const stat=await handle.stat();if(!stat.isFile()||stat.size!==size)throw Error('Retained artifact size changed');const bytes=Buffer.alloc(length);
      if((await handle.read(bytes,0,length,start)).bytesRead!==length)throw Error('Incomplete retained artifact read');
      return reply.code(206).type('application/octet-stream').header('content-range',`bytes ${start}-${end}/${size}`).header('content-length',length).header('x-content-sha256',createHash('sha256').update(bytes).digest('hex')).send(bytes);
    }finally{await handle.close();}
  });
}
