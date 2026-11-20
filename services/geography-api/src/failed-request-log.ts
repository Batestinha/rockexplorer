import type {FastifyInstance} from 'fastify';

/** The geography API runs with Fastify's logger off (no per-request lines). The host monitor (sidecar-b9, 2026-11-20)
 * alerts on silently broken user-facing endpoints, so every FAILED response (status ≥ 400) writes one JSON line: method,
 * the route pattern (never the raw URL, so ids and query strings stay out of the log), status and milliseconds. Successes
 * stay unlogged to keep the log quiet; the monitor alerts on ≥4 errors per route per hour. An unmatched path (404 with
 * no route) is logged as its path without the query, bounded. */
export function logFailedResponses(server:FastifyInstance,write:(line:string)=>void=line=>{process.stdout.write(line+'\n');}){
  server.addHook('onResponse',async(request,reply)=>{
    if(reply.statusCode<400)return;
    const route=request.routeOptions?.url??(request.url.split('?')[0]??'').slice(0,200);
    write(JSON.stringify({event:'geography-request-failed',time:new Date().toISOString(),method:request.method,route,
      status:reply.statusCode,ms:Math.round(reply.elapsedTime)}));
  });
}
