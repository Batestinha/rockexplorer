import {NavigationRequestSchema,valhallaRequest,areaContains,type RockdevGeoJsonArea} from '@topomare/geography-contracts';
import {z} from 'zod';

const RouteResponseSchema=z.object({code:z.literal('Ok'),routes:z.array(z.object({
  geometry:z.string().min(2).max(2*1024**2),distance:z.number().finite().nonnegative(),duration:z.number().finite().nonnegative(),
  legs:z.array(z.object({steps:z.array(z.object({geometry:z.string().max(2*1024**2),
    distance:z.number().finite().nonnegative(),duration:z.number().finite().nonnegative(),
    maneuver:z.object({location:z.tuple([z.number().min(-180).max(180),z.number().min(-90).max(90)]),type:z.string().max(100)}).passthrough(),
  }).passthrough()).max(20000)}).passthrough()).max(1024),
}).passthrough()).min(1).max(4)}).passthrough();

export class NavigationError extends Error {
  constructor(readonly status:number,readonly code:string,message:string){super(message);}
}
export class NavigationService {
  private active=0;
  constructor(private readonly origin:string,private readonly request:typeof fetch=fetch,private readonly coverage?:RockdevGeoJsonArea){}
  async route(input:unknown){
    const command=NavigationRequestSchema.parse(input);
    if(this.coverage&&![command.origin,command.destination].every(point=>areaContains(this.coverage!,point)))
      throw new NavigationError(422,'outside_routing_coverage','Both points must be inside Rockdev routing coverage');
    const value=await this.call('/route',valhallaRequest(command));
    const parsed=RouteResponseSchema.safeParse(value);
    if(!parsed.success)throw new NavigationError(502,'routing_invalid_response','Routing returned an invalid route');
    return parsed.data;
  }

  async compareTrace(raw:unknown,graphSha256:string){
    const coordinates=z.array(z.tuple([z.number().min(-180).max(180),z.number().min(-85).max(85)])).min(2).max(512).parse(raw);
    if(this.coverage&&coordinates.some(p=>!areaContains(this.coverage!,p)))return null;
    const match=z.object({edges:z.array(z.object({way_id:z.number().int().positive().safe()})).max(8192),
      matched_points:z.array(z.object({type:z.string(),edge_index:z.number().int().nonnegative().optional(),
        distance_from_trace_point:z.number().finite().nonnegative().optional(),begin_route_discontinuity:z.boolean().optional(),
        end_route_discontinuity:z.boolean().optional()})).max(512)});
    let result;
    try{result=match.parse(await this.call('/trace_attributes',{costing:'pedestrian',shape_match:'map_snap',
      costing_options:{pedestrian:{max_hiking_difficulty:1}},shape:coordinates.map(([lon,lat])=>({lon,lat})),
      filters:{action:'include',attributes:['edge.way_id','matched.point','matched.type','matched.edge_index',
        'matched.distance_from_trace_point','matched.begin_route_discontinuity','matched.end_route_discontinuity']}}));}
    catch(error){if(error instanceof NavigationError&&error.status===422)return {graphSha256,points:coordinates.map(()=>null)};throw error;}
    if(result.matched_points.length!==coordinates.length)throw new NavigationError(502,'invalid_trace','Trace point count changed');
    return {graphSha256,points:result.matched_points.map(p=>{
      const edge=p.edge_index===undefined?undefined:result.edges[p.edge_index];
      return p.type==='matched'&&!p.begin_route_discontinuity&&!p.end_route_discontinuity&&edge&&p.distance_from_trace_point!==undefined?
        {wayId:String(edge.way_id),distance:p.distance_from_trace_point}:null;
    })};
  }

  private async call(action:string,body:unknown){
    if(this.active>=4)throw new NavigationError(429,'routing_busy','Routing is busy; try again shortly');
    this.active++;
    try{
      const response=await this.request(new URL(action,this.origin),{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify(body),signal:AbortSignal.timeout(15_000),redirect:'error'});
      if(!response.body)throw new NavigationError(502,'routing_unavailable','Routing returned no response');
      const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0;
      try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;
        if(size>4*1024**2)throw new NavigationError(502,'routing_response_too_large','Route exceeds the response limit');chunks.push(part.value);}}
      catch(error){await reader.cancel().catch(()=>undefined);throw error;}finally{reader.releaseLock();}
      const value:unknown=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if(!response.ok)throw new NavigationError(response.status===400?422:502,'route_unavailable','No route is available for these points and travel mode');
      return value;
    }catch(error){if(error instanceof NavigationError)throw error;
      throw new NavigationError(503,'routing_unavailable','Routing is temporarily unavailable');}
    finally{this.active--;}
  }
}
