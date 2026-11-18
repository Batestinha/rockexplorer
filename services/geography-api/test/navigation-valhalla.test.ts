import {describe,it,expect,vi} from 'vitest';
import {NavigationService,decodePolyline6,ROUTE_ENDPOINT_RADIUS_METRES} from '../src/navigation-service.js';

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
