import {createHash} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {GeographyApproachNetworkClient,ImportApproachNetwork,approachNetworkFromEnvironment} from '../src/approach-network-client.js';

const sha=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
const token='t'.repeat(43),origin='https://geography.internal';
function fakeFetch(handler:(url:URL,init:RequestInit)=>Response|Promise<Response>){
  const calls:{url:URL;init:RequestInit}[]=[];
  const request=(async(input:string|URL|Request,init?:RequestInit)=>{const url=new URL(String(input));calls.push({url,init:init!});return handler(url,init!);}) as typeof fetch;
  return {calls,request};
}
describe('geography approach network client',()=>{
  it('calls the geography RPC as Rockdev does, with the owner credential, and verifies binary digests',async()=>{
    const {calls,request}=fakeFetch(url=>{
      if(url.pathname==='/v1/rpc/network.current')return Response.json({releaseId:'r1',manifestSha256:'a'.repeat(64)});
      if(url.pathname==='/v1/rpc/network.manifest')return Response.json({manifest:{x:1},sha256:'b'.repeat(64)});
      if(url.pathname==='/v1/rpc/network.shard'){const body=Buffer.from('{"shard":true}');return new Response(body,{headers:{'content-type':'application/octet-stream','x-content-sha256':sha(body)}});}
      return new Response('{"error":"geography_operation_not_found"}',{status:404});});
    const client=new GeographyApproachNetworkClient({origin,token},request);
    expect(await client.current()).toEqual({releaseId:'r1',manifestSha256:'a'.repeat(64)});
    expect(await client.manifest('r1')).toEqual({manifest:{x:1},sha256:'b'.repeat(64)});
    expect((await client.shard('r1','s1')).toString()).toBe('{"shard":true}');
    expect(calls.map(c=>c.url.href)).toEqual([origin+'/v1/rpc/network.current',origin+'/v1/rpc/network.manifest',origin+'/v1/rpc/network.shard']);
    for(const call of calls){expect(call.init.method).toBe('POST');expect((call.init.headers as Record<string,string>).authorization).toBe('Bearer '+token);expect(call.init.redirect).toBe('error');}
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({args:[]});
    expect(JSON.parse(String(calls[2]!.init.body))).toEqual({args:['r1','s1']});
  });
  it('checks every batch and refuses a release change across the 2048-point boundary',async()=>{
    const pt={releaseId:'pt',manifestSha256:'a'.repeat(64)},ar={releaseId:'ar',manifestSha256:'b'.repeat(64)};
    const {calls,request}=fakeFetch((_,init)=>Response.json(JSON.parse(String(init.body)).args[0][0][0]<-2?pt:ar));
    const client=new GeographyApproachNetworkClient({origin,token},request);
    const points=Array.from({length:2049},():[number,number]=>[-9,39]);
    expect(await client.current(points)).toEqual(pt);
    expect(calls).toHaveLength(2);
    points[2048]=[-1,40];
    await expect(client.current(points)).rejects.toMatchObject({code:'network_region_changed'});
    await expect(client.selection([[-1,40]])).rejects.toThrow();
  });
  it('rejects a non-HTTPS or shared-path origin, a bad credential, service failures and altered bytes',async()=>{
    expect(()=>new GeographyApproachNetworkClient({origin:'http://geography.internal',token})).toThrow(/HTTPS/);
    expect(()=>new GeographyApproachNetworkClient({origin:origin+'/api',token})).toThrow(/HTTPS/);
    expect(()=>new GeographyApproachNetworkClient({origin,token:'short'})).toThrow(/credential/);
    const failing=new GeographyApproachNetworkClient({origin,token},fakeFetch(()=>new Response('{"error":"geography_unavailable"}',{status:503})).request);
    await expect(failing.current()).rejects.toMatchObject({code:'approach_network_unavailable',status:503});
    const denied=new GeographyApproachNetworkClient({origin,token},fakeFetch(()=>new Response('{"error":"provider_permission_denied"}',{status:403})).request);
    await expect(denied.manifest('r1')).rejects.toMatchObject({code:'approach_network_unavailable',status:403});
    const altered=new GeographyApproachNetworkClient({origin,token},fakeFetch(()=>new Response(Buffer.from('abc'),{headers:{'x-content-sha256':'0'.repeat(64)}})).request);
    await expect(altered.shard('r','s')).rejects.toMatchObject({code:'approach_network_response_integrity'});
    const down=new GeographyApproachNetworkClient({origin,token},(async()=>{throw new TypeError('fetch failed');}) as typeof fetch);
    await expect(down.current()).rejects.toMatchObject({code:'approach_network_unavailable',status:503});
    const huge=new GeographyApproachNetworkClient({origin,token},fakeFetch(()=>new Response('[]',{headers:{'content-length':String(100*1024**2)}})).request);
    await expect(huge.current()).rejects.toMatchObject({code:'approach_network_response_too_large'});
  });
  it('is configured by CLIMBING_GEOGRAPHY_ORIGIN and CLIMBING_GEOGRAPHY_TOKEN_FILE together, or not at all',async()=>{
    const saved={origin:process.env.CLIMBING_GEOGRAPHY_ORIGIN,file:process.env.CLIMBING_GEOGRAPHY_TOKEN_FILE},events:Record<string,unknown>[]=[];
    const read=async(name:string)=>{expect(name).toBe('CLIMBING_GEOGRAPHY_TOKEN_FILE');return token+'\n';};
    try{
      delete process.env.CLIMBING_GEOGRAPHY_ORIGIN;delete process.env.CLIMBING_GEOGRAPHY_TOKEN_FILE;
      expect(await approachNetworkFromEnvironment(read,e=>events.push(e))).toBeUndefined();
      expect(events).toEqual([{event:'climbing-approach-network-unconfigured'}]);
      process.env.CLIMBING_GEOGRAPHY_ORIGIN=origin;
      await expect(approachNetworkFromEnvironment(read)).rejects.toThrow(/both/);
      process.env.CLIMBING_GEOGRAPHY_TOKEN_FILE='relative/token';
      await expect(approachNetworkFromEnvironment(read)).rejects.toThrow(/absolute/);
      process.env.CLIMBING_GEOGRAPHY_TOKEN_FILE='/run/secrets/geography-token';
      expect(await approachNetworkFromEnvironment(read,e=>events.push(e))).toBeInstanceOf(ImportApproachNetwork);
      expect(events).toHaveLength(1);
    }finally{
      if(saved.origin===undefined)delete process.env.CLIMBING_GEOGRAPHY_ORIGIN;else process.env.CLIMBING_GEOGRAPHY_ORIGIN=saved.origin;
      if(saved.file===undefined)delete process.env.CLIMBING_GEOGRAPHY_TOKEN_FILE;else process.env.CLIMBING_GEOGRAPHY_TOKEN_FILE=saved.file;
    }
  });
});
