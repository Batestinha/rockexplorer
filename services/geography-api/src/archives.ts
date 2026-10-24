import type {MapLayerService} from './map-layer-service.js';
import {constants} from 'node:fs';
import {open} from 'node:fs/promises';
import {basename,join} from 'node:path';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import type {ServerInput} from './server.js';
export function registerArchives(server:FastifyInstance,input:ServerInput,authenticate:(request:FastifyRequest)=>Promise<void>,layers:MapLayerService){
  const files=new Map<string,{path:string;size:number;sha256:string}>();
  for(const source of input.configuration.national.sources)if(source.rights.viewAllowed&&'archiveUrl' in source){const name=basename(new URL(source.archiveUrl).pathname);files.set(name,{path:join(input.archiveRoot,name),size:source.archiveByteSize,sha256:source.archiveSha256});}
  for(const source of input.configuration.geography.maps)files.set(source.file,{path:join(input.globalMapRoot,source.file),size:source.byteSize,sha256:source.sha256});
  server.get('/v1/archives/:file',{onRequest:authenticate},async(request,reply)=>{
    const name=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\.pmtiles$/u).parse((request.params as {file:string}).file),file=files.get(name);
    if(!file)return reply.code(404).send({error:'map_archive_unavailable'});
    reply.header('accept-ranges','bytes').header('etag','"'+file.sha256+'"').header('cache-control','private, max-age=86400, immutable');
    if(request.method==='HEAD')return reply.header('content-length',file.size).send();
    const range=/^bytes=(\d+)-(\d+)$/u.exec(request.headers.range??'');if(!range)return reply.code(416).header('content-range','bytes */'+file.size).send({error:'bounded_range_required'});
    const start=Number(range[1]),end=Number(range[2]),length=end-start+1;
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end>=file.size||length<1||length>16*1024**2)return reply.code(416).header('content-range','bytes */'+file.size).send({error:'invalid_archive_range'});
    const handle=await open(file.path,constants.O_RDONLY|constants.O_NOFOLLOW);
    try{const info=await handle.stat();if(!info.isFile()||info.size!==file.size)throw Error('map_archive_integrity');const bytes=Buffer.alloc(length);if((await handle.read(bytes,0,length,start)).bytesRead!==length)throw Error('incomplete_map_read');
      return reply.code(206).type('application/octet-stream').header('content-range',`bytes ${start}-${end}/${file.size}`).header('content-length',length).header('x-content-sha256',createHash('sha256').update(bytes).digest('hex')).send(bytes);
    }finally{await handle.close();}
  });
  server.post('/v1/rpc/lneg.artifact',{onRequest:authenticate},async(request,reply)=>{
    // Kept outside the JSON RPC switch so large retained documents stream with backpressure.
    const {args}=z.object({args:z.tuple([z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/u),z.string().regex(/^[0-9]{1,18}$/u),z.string().regex(/^[a-f0-9]{64}$/u)])}).strict().parse(request.body);
    const {artifact,stream}=await layers.lneg.artifact(...args);
    return reply.header('content-length',artifact.byteSize).header('x-content-sha256',artifact.sha256).header('cache-control','private, no-store').type(artifact.mediaType).send(stream);
  });
}
