import {describe,it,expect,vi} from 'vitest';
import {createHash} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ConfigurationSchema} from '../src/configuration.js';
import type {DatabasePool} from '../src/database.js';
import {buildServer} from '../src/server.js';
import {NavigationService,decodePolyline6,ROUTE_ENDPOINT_RADIUS_METRES,ROUTE_STUB_MAX_METRES} from '../src/navigation-service.js';

const graph='9'.repeat(64);
/** Valhalla's polyline6 encoding, so fixtures state real shapes. */
function encode(points:[number,number][]){
  let out='',lat=0,lon=0;
  const put=(value:number)=>{let v=value<0?~(value<<1):value<<1;while(v>=0x20){out+=String.fromCharCode((0x20|(v&0x1f))+63);v>>=5;}out+=String.fromCharCode(v+63);};
  for(const [x,y] of points){const la=Math.round(y*1e6),lo=Math.round(x*1e6);put(la-lat);put(lo-lon);lat=la;lon=lo;}
  return out;
}
const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
const square={type:'Polygon',coordinates:[[[-10,38],[-8,38],[-8,40],[-10,40],[-10,38]]]} as never;

describe('Valhalla answers for approach evidence',()=>{
  it('decodes polyline6 shapes',()=>{
    const points:[number,number][]=[[-9.4,38.7],[-9.400123,38.700456]];
    expect(decodePolyline6(encode(points))).toEqual(points);
  });
  it('routes between two endpoints, starting and ending exactly on them, with a bounded snap radius',async()=>{
    const from:[number,number]=[-9.4,38.7],to:[number,number]=[-9.39,38.71],shape:[number,number][]=[[-9.40001,38.70001],[-9.395,38.705],[-9.39,38.71]];
    const fetch=vi.fn(async(_url:unknown,init?:RequestInit)=>{
      const body=JSON.parse(String(init!.body));
      const bound={radius:ROUTE_ENDPOINT_RADIUS_METRES,search_cutoff:ROUTE_ENDPOINT_RADIUS_METRES};
      expect(body.locations).toEqual([{lon:from[0],lat:from[1],...bound},{lon:to[0],lat:to[1],...bound}]);
      expect(body.costing).toBe('pedestrian');
      return reply(200,{trip:{legs:[{shape:encode(shape),summary:{length:1.23}}]}});
    });
    const answer=await new NavigationService('http://navigation:8002',fetch as never,square).routeBetween([from,to],graph);
    expect(answer).toEqual({status:'ROUTED',graphSha256:graph,coordinates:[from,...shape],distanceMetres:1230});
  });
  it('is definite only for allow-listed Valhalla codes; everything else is unavailable, never a result',async()=>{
    const ends:[[number,number],[number,number]]=[[-9.4,38.7],[-9.39,38.71]];
    const service=(response:()=>Promise<Response>)=>new NavigationService('http://navigation:8002',vi.fn(response) as never,square);
    expect(await service(async()=>reply(400,{error_code:442,error:'No path could be found for input'})).routeBetween(ends,graph))
      .toEqual({status:'NO_ROUTE',graphSha256:graph,valhallaErrorCode:442});
    for(const code of [154,172,100])
      await expect(service(async()=>reply(400,{error_code:code})).routeBetween(ends,graph)).rejects.toMatchObject({status:503,code:'route_unavailable'});
    await expect(service(async()=>reply(500,{error:'boom'})).routeBetween(ends,graph)).rejects.toMatchObject({status:503});
    await expect(service(async()=>{throw new TypeError('fetch failed');}).routeBetween(ends,graph)).rejects.toMatchObject({status:503});
    expect(await service(async()=>reply(400,{error_code:443})).traceComparison(ends,graph)).toEqual({status:'NO_MATCH',graphSha256:graph,valhallaErrorCode:443});
    await expect(service(async()=>reply(400,{error_code:442})).traceComparison(ends,graph)).rejects.toMatchObject({status:503,code:'trace_unavailable'});
  });
  // 2.11.0 (user 2026-11-21, Altos Picos): the real walk, its guide end 88 m off the network. Asked for stubs, a 171 at the
  // alignment radius is retried with each end snapped to its nearest way; the remainder is a stub.
  describe('route stubs',()=>{
    const altos=JSON.parse(readFileSync(new URL('../../../test/fixtures/approach-altos-picos.json',import.meta.url),'utf8')) as
      {parking:[number,number];to:[number,number];shape:[number,number][]};
    const ends:[[number,number],[number,number]]=[altos.parking,altos.to];
    const twoPass=(second:()=>Response)=>vi.fn(async(_url:unknown,init?:RequestInit)=>{
      const location=JSON.parse(String(init!.body)).locations[0];
      return location.search_cutoff===ROUTE_ENDPOINT_RADIUS_METRES?reply(400,{error_code:171,error:'No suitable edges near location'}):second();
    });
    it('routes as much of the walk as the network allows and states the off-network remainder',async()=>{
      const fetch=twoPass(()=>reply(200,{trip:{legs:[{shape:encode(altos.shape),summary:{length:.368}}]}}));
      const answer=await new NavigationService('http://navigation:8002',fetch as never,square).routeBetween(ends,graph,{stubs:true});
      // The second pass snaps each end to its NEAREST way within the bound: no radius, search_cutoff 150 m.
      expect(JSON.parse(String(fetch.mock.calls[1]![1]!.body)).locations).toEqual(ends.map(([lon,lat])=>({lon,lat,search_cutoff:ROUTE_STUB_MAX_METRES})));
      expect(answer).toMatchObject({status:'ROUTED',graphSha256:graph,distanceMetres:expect.closeTo(368,6),coordinates:[altos.parking,...altos.shape,altos.to]});
      // The parking's 5 m snap stays inside the mapped line; only the ~88 m end is a stub.
      const stubs=(answer as {stubs:{from:number;to:number}}).stubs;
      expect(stubs.from).toBe(0);expect(stubs.to).toBeGreaterThan(80);expect(stubs.to).toBeLessThan(95);
    });
    it('keeps the pinned graph and opt-in across the authenticated geography RPC',async()=>{
      const router=twoPass(()=>reply(200,{trip:{legs:[{shape:encode(altos.shape),summary:{length:.368}}]}}));
      const root=mkdtempSync(join(tmpdir(),'geography-route-rpc-'));
      const token='c'.repeat(48),reader='b'.repeat(48);
      const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
      const configuration=ConfigurationSchema.parse(JSON.parse(readFileSync(new URL('./configuration.json',import.meta.url),'utf8')));
      const pool={query:vi.fn(async()=>({rowCount:0,rows:[]}))} as unknown as DatabasePool;
      vi.stubEnv('ROCKEXPLORER_NAVIGATION_IMAGE',`navigation@sha256:${graph}`);
      vi.stubGlobal('fetch',router);
      const server=buildServer({configuration,pool,archiveRoot:root,globalMapRoot:root,cacheRoot:root,
        navigationOrigin:'http://navigation:8002',credentials:[
          {client:'climbing',sha256:hash(token),permissions:['read']},
          {client:'rockdb',sha256:hash(reader),permissions:['read']},
        ]});
      const request=(key:string,args:unknown[])=>server.inject({method:'POST',url:'/v1/rpc/network.routeBetween',
        headers:{authorization:`Bearer ${key}`},payload:{args}});
      try{
        expect((await request(reader,[ends,{stubs:true}])).statusCode).toBe(403);
        expect((await request(token,[ends,{stubs:'true'}])).statusCode).toBe(400);
        expect(router).not.toHaveBeenCalled();
        const strict=await request(token,[ends]);
        expect(strict.statusCode).toBe(200);
        expect(strict.json()).toEqual({status:'NO_ROUTE',graphSha256:graph,valhallaErrorCode:171});
        expect(router).toHaveBeenCalledTimes(1);

        const routed=await request(token,[ends,{stubs:true}]);
        expect(routed.statusCode).toBe(200);
        expect(routed.json()).toMatchObject({status:'ROUTED',graphSha256:graph,distanceMetres:368,
          coordinates:[altos.parking,...altos.shape,altos.to],stubs:{from:0,to:expect.any(Number)}});
        expect(routed.json().stubs.to).toBeGreaterThan(80);
        expect(routed.json().stubs.to).toBeLessThan(95);
        expect(router).toHaveBeenCalledTimes(3);
      }finally{
        try{await server.close();}finally{vi.unstubAllGlobals();vi.unstubAllEnvs();rmSync(root,{recursive:true,force:true});}
      }
    });
    it('keeps the definite 171 when the network does not carry the walk, and is unavailable when the second call fails',async()=>{
      const service=(second:()=>Response)=>new NavigationService('http://navigation:8002',twoPass(second) as never,square);
      // Both ends snap to one point: the stubs are the whole walk.
      const nowhere=[altos.shape.at(-1)!,altos.shape.at(-1)!];
      expect(await service(()=>reply(200,{trip:{legs:[{shape:encode(nowhere),summary:{length:0}}]}})).routeBetween(ends,graph,{stubs:true}))
        .toEqual({status:'NO_ROUTE',graphSha256:graph,valhallaErrorCode:171});
      expect(await service(()=>reply(400,{error_code:171})).routeBetween(ends,graph,{stubs:true})).toEqual({status:'NO_ROUTE',graphSha256:graph,valhallaErrorCode:171});
      await expect(service(()=>reply(500,{error:'boom'})).routeBetween(ends,graph,{stubs:true})).rejects.toMatchObject({status:503,code:'route_unavailable'});
    });
    it('does not send a snap above the bound accepted by the owner contract',async()=>{
      const justTooFar:[number,number]=[altos.to[0],altos.to[1]-.001352];
      const shape=[...altos.shape.slice(0,-1),justTooFar];
      const fetch=twoPass(()=>reply(200,{trip:{legs:[{shape:encode(shape),summary:{length:.368}}]}}));
      const answer=await new NavigationService('http://navigation:8002',fetch as never,square).routeBetween(ends,graph,{stubs:true});
      expect(answer).toEqual({status:'NO_ROUTE',graphSha256:graph,valhallaErrorCode:171});
    });
    it('asks once, as before, when stubs are not asked for',async()=>{
      const fetch=twoPass(()=>reply(200,{trip:{legs:[{shape:encode(altos.shape),summary:{length:.368}}]}}));
      expect(await new NavigationService('http://navigation:8002',fetch as never,square).routeBetween(ends,graph))
        .toEqual({status:'NO_ROUTE',graphSha256:graph,valhallaErrorCode:171});
      expect(fetch).toHaveBeenCalledTimes(1);
    });
  });
  it('states outside coverage without asking Valhalla',async()=>{
    const fetch=vi.fn();const service=new NavigationService('http://navigation:8002',fetch as never,square);
    expect(await service.routeBetween([[-9.4,38.7],[-7.5,38.7]],graph)).toEqual({status:'OUTSIDE_COVERAGE'});
    expect(await service.traceComparison([[-7.5,38.7],[-7.4,38.7]],graph)).toEqual({status:'OUTSIDE_COVERAGE'});
    expect(fetch).not.toHaveBeenCalled();
  });
  it('matches a trace on the pedestrian graph with every SAC scale allowed',async()=>{
    const fetch=vi.fn(async(_url:unknown,init?:RequestInit)=>{
      expect(JSON.parse(String(init!.body)).costing_options).toEqual({pedestrian:{max_hiking_difficulty:6}});
      return reply(200,{edges:[{way_id:7}],matched_points:[{type:'matched',edge_index:0,distance_from_trace_point:2},{type:'unmatched'}]});
    });
    expect(await new NavigationService('http://navigation:8002',fetch as never,square).traceComparison([[-9.4,38.7],[-9.39,38.71]],graph))
      .toEqual({status:'MATCHED',graphSha256:graph,points:[{wayId:'7',distance:2},null]});
  });
});
