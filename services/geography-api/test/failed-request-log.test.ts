import {describe,it,expect} from 'vitest';
import Fastify from 'fastify';
import {logFailedResponses} from '../src/failed-request-log.js';

describe('failed geography requests are logged for the host monitor',()=>{
  it('writes one line per response ≥400 with the route pattern, never for successes or with the raw id or query',async()=>{
    const lines:string[]=[],server=Fastify({logger:false});logFailedResponses(server,line=>lines.push(line));
    server.get('/v1/tiles/:z/:x/:y',async(request,reply)=>Number((request.params as {z:string}).z)>20?reply.code(400).send({error:'bad_zoom'}):{ok:true});
    server.get('/v1/fail',async()=>{throw Error('boom');});
    await server.inject('/v1/tiles/3/4/5');
    await server.inject('/v1/tiles/99/4/5?token=secret');
    await server.inject('/v1/fail');
    await server.inject('/v1/missing/3f2a?x=1');
    const parsed=lines.map(line=>JSON.parse(line));
    expect(parsed.map(p=>[p.event,p.method,p.route,p.status])).toEqual([
      ['geography-request-failed','GET','/v1/tiles/:z/:x/:y',400],['geography-request-failed','GET','/v1/fail',500],
      ['geography-request-failed','GET','/v1/missing/3f2a',404]]);
    for(const p of parsed){expect(typeof p.ms).toBe('number');expect(p.time).toMatch(/Z$/u);}
    expect(lines.join('\n')).not.toContain('secret');
    await server.close();
  });
});
