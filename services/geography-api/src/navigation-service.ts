import {NavigationRequestSchema,valhallaRequest,areaContains,approachMetres,type RockdevGeoJsonArea} from '@topomare/geography-contracts';
import {z} from 'zod';

const RouteResponseSchema=z.object({code:z.literal('Ok'),routes:z.array(z.object({
  geometry:z.string().min(2).max(2*1024**2),distance:z.number().finite().nonnegative(),duration:z.number().finite().nonnegative(),
  legs:z.array(z.object({steps:z.array(z.object({geometry:z.string().max(2*1024**2),
    distance:z.number().finite().nonnegative(),duration:z.number().finite().nonnegative(),
    maneuver:z.object({location:z.tuple([z.number().min(-180).max(180),z.number().min(-90).max(90)]),type:z.string().max(100)}).passthrough(),
  }).passthrough()).max(20000)}).passthrough()).max(1024),
}).passthrough()).min(1).max(4)}).passthrough();

export class NavigationError extends Error {
  constructor(readonly status:number,readonly code:string,message:string,readonly valhallaErrorCode?:number){super(message);}
}
/** Valhalla's definite "no answer in this graph" codes (HTTP 400). Observed on the pinned navigation image
 * (docs/rocksuite-v2.md, "Valhalla answers"): 171 and 444; 154 and 110 are limits and parse errors, never definite. */
export const VALHALLA_NO_ROUTE_CODES:readonly number[]=[170,171,442];
export const VALHALLA_NO_MATCH_CODES:readonly number[]=[171,443,444];
/** An approach endpoint must lie within this many metres of a mapped pedestrian edge (the guide alignment radius). */
export const ROUTE_ENDPOINT_RADIUS_METRES=10;
/** Route stubs (2.11.0; identical to core src/climbing/approach-evidence.ts ROUTE_STUB_*): asked for, a 171 at the
 * alignment radius is retried with each endpoint snapped to its NEAREST walkable way within ROUTE_STUB_MAX_METRES;
 * the off-network remainder is a stub, accepted only while the network carries the walk. */
export const ROUTE_STUB_MAX_METRES=150,ROUTE_STUB_SHARE=.5,ROUTE_STUB_DETOUR_FACTOR=2,ROUTE_STUB_DETOUR_SLACK_METRES=200;
/** Approach walks use mountain paths: allow every SAC scale rather than Valhalla's T1-only pedestrian default. */
const PEDESTRIAN={pedestrian:{max_hiking_difficulty:6}};
const Coordinates=z.array(z.tuple([z.number().min(-180).max(180),z.number().min(-85).max(85)]));
/** Decode a Valhalla polyline6 shape. */
export function decodePolyline6(encoded:string):[number,number][]{
  const points:[number,number][]=[];let index=0,lat=0,lon=0;
  const next=()=>{let result=0,shift=0,byte:number;do{if(index>=encoded.length)throw new NavigationError(502,'routing_invalid_response','Truncated route shape');
    byte=encoded.charCodeAt(index++)-63;result|=(byte&0x1f)<<shift;shift+=5;}while(byte>=0x20);return result&1?~(result>>1):result>>1;};
  while(index<encoded.length){lat+=next();lon+=next();points.push([lon/1e6,lat/1e6]);}
  return points;
}
const same=(a:readonly number[],b:readonly number[])=>a[0]===b[0]&&a[1]===b[1];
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

  /** Map-match one source stretch on the pinned pedestrian graph. Only allow-listed 400s are a definite NO_MATCH. */
  async traceComparison(raw:unknown,graphSha256:string){
    const coordinates=Coordinates.min(2).max(512).parse(raw);
    if(this.coverage&&coordinates.some(p=>!areaContains(this.coverage!,p)))return {status:'OUTSIDE_COVERAGE' as const};
    const match=z.object({edges:z.array(z.object({way_id:z.number().int().positive().safe()})).max(8192),
      matched_points:z.array(z.object({type:z.string(),edge_index:z.number().int().nonnegative().optional(),
        distance_from_trace_point:z.number().finite().nonnegative().optional(),begin_route_discontinuity:z.boolean().optional(),
        end_route_discontinuity:z.boolean().optional()})).max(512)});
    let result;
    try{result=match.parse(await this.call('/trace_attributes',{costing:'pedestrian',shape_match:'map_snap',costing_options:PEDESTRIAN,
      shape:coordinates.map(([lon,lat])=>({lon,lat})),
      filters:{action:'include',attributes:['edge.way_id','matched.point','matched.type','matched.edge_index',
        'matched.distance_from_trace_point','matched.begin_route_discontinuity','matched.end_route_discontinuity']}}));}
    catch(error){
      if(error instanceof NavigationError&&error.valhallaErrorCode!==undefined&&VALHALLA_NO_MATCH_CODES.includes(error.valhallaErrorCode))
        return {status:'NO_MATCH' as const,valhallaErrorCode:error.valhallaErrorCode,graphSha256};
      throw unavailable(error,'trace_unavailable');
    }
    if(result.matched_points.length!==coordinates.length)throw new NavigationError(503,'trace_unavailable','Trace point count changed');
    return {status:'MATCHED' as const,graphSha256,points:result.matched_points.map(p=>{
      const edge=p.edge_index===undefined?undefined:result.edges[p.edge_index];
      return p.type==='matched'&&!p.begin_route_discontinuity&&!p.end_route_discontinuity&&edge&&p.distance_from_trace_point!==undefined?
        {wayId:String(edge.way_id),distance:p.distance_from_trace_point}:null;
    })};
  }

  /** A pedestrian route between two known endpoints. The coordinates start and end exactly on them: Valhalla's
   * shape plus each endpoint's snap leg, bounded by ROUTE_ENDPOINT_RADIUS_METRES. Only allow-listed 400s are NO_ROUTE. */
  async routeBetween(raw:unknown,graphSha256:string,options:unknown={}){
    const [from,to]=Coordinates.length(2).parse(raw) as [[number,number],[number,number]];
    const {stubs}=z.object({stubs:z.boolean().optional()}).strict().parse(options??{});
    if(this.coverage&&![from,to].every(p=>areaContains(this.coverage!,p)))return {status:'OUTSIDE_COVERAGE' as const};
    let value;
    // radius alone does not bound snapping (the pinned graph routed from 2 km at sea); search_cutoff does: a farther
    // endpoint is a definite 171 "No suitable edges near location".
    try{value=await this.trip(from,to,{radius:ROUTE_ENDPOINT_RADIUS_METRES,search_cutoff:ROUTE_ENDPOINT_RADIUS_METRES});}
    catch(error){
      if(error instanceof NavigationError&&error.valhallaErrorCode!==undefined&&VALHALLA_NO_ROUTE_CODES.includes(error.valhallaErrorCode)){
        if(stubs&&error.valhallaErrorCode===171){const stubbed=await this.stubbedRoute(from,to,graphSha256);if(stubbed)return stubbed;}
        return {status:'NO_ROUTE' as const,valhallaErrorCode:error.valhallaErrorCode,graphSha256};
      }
      throw unavailable(error,'route_unavailable');
    }
    const coordinates=[...(same(value.shape[0]!,from)?[]:[from]),...value.shape,...(same(value.shape.at(-1)!,to)?[]:[to])];
    return {status:'ROUTED' as const,graphSha256,coordinates,distanceMetres:value.metres};
  }
  /** One pedestrian trip: the decoded shape (Valhalla's snapped ends included) and its length. */
  private async trip(from:[number,number],to:[number,number],bound:{radius?:number;search_cutoff:number}){
    const reply=z.object({trip:z.object({legs:z.array(z.object({shape:z.string().min(1).max(2*1024**2),
      summary:z.object({length:z.number().finite().nonnegative()}).passthrough()}).passthrough()).min(1).max(4)}).passthrough()}).passthrough();
    const value=reply.parse(await this.call('/route',{costing:'pedestrian',costing_options:PEDESTRIAN,units:'kilometers',directions_type:'none',
      locations:[from,to].map(([lon,lat])=>({lon,lat,...bound}))}));
    const shape=value.trip.legs.flatMap((leg,i)=>decodePolyline6(leg.shape).slice(i?1:0));
    if(shape.length<2)throw new NavigationError(503,'route_unavailable','Route shape is empty');
    return {shape,metres:value.trip.legs.reduce((sum,leg)=>sum+leg.summary.length*1000,0)};
  }
  /** The second pass after a 171: each endpoint snaps to its nearest walkable way (radius 0) within the stub bound.
   * Definite answers only: no route even then, or a route the guards refuse, is undefined (the 171 stands); a call
   * that fails is unavailable, never a result. */
  private async stubbedRoute(from:[number,number],to:[number,number],graphSha256:string){
    let value;
    try{value=await this.trip(from,to,{search_cutoff:ROUTE_STUB_MAX_METRES});}
    catch(error){
      if(error instanceof NavigationError&&error.valhallaErrorCode!==undefined&&VALHALLA_NO_ROUTE_CODES.includes(error.valhallaErrorCode))return undefined;
      throw unavailable(error,'route_unavailable');
    }
    const first=value.shape[0]!,last=value.shape.at(-1)!,legFrom=approachMetres(from,first),legTo=approachMetres(last,to);
    if(legFrom>ROUTE_STUB_MAX_METRES+.5||legTo>ROUTE_STUB_MAX_METRES+.5)return undefined;
    const stubs={from:legFrom>ROUTE_ENDPOINT_RADIUS_METRES?legFrom:0,to:legTo>ROUTE_ENDPOINT_RADIUS_METRES?legTo:0};
    const coordinates=[...(same(first,from)?[]:[from]),...value.shape,...(same(last,to)?[]:[to])];
    const straight=approachMetres(from,to),routeMetres=value.metres+legFrom+legTo;
    if(!(stubs.from+stubs.to<ROUTE_STUB_SHARE*straight)||routeMetres>ROUTE_STUB_DETOUR_FACTOR*straight+ROUTE_STUB_DETOUR_SLACK_METRES)return undefined;
    return {status:'ROUTED' as const,graphSha256,coordinates,distanceMetres:value.metres,...(stubs.from>0||stubs.to>0?{stubs}:{})};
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
      if(!response.ok){
        const code=response.status===400?z.object({error_code:z.number().int()}).passthrough().safeParse(value):undefined;
        throw new NavigationError(response.status===400?422:502,'route_unavailable','No route is available for these points and travel mode',
          code?.success?code.data.error_code:undefined);
      }
      return value;
    }catch(error){if(error instanceof NavigationError)throw error;
      throw new NavigationError(503,'routing_unavailable','Routing is temporarily unavailable');}
    finally{this.active--;}
  }
}

/** Anything other than a definite graph answer is unavailable: retried by the caller, never a result. */
function unavailable(error:unknown,code:'trace_unavailable'|'route_unavailable'){
  return error instanceof NavigationError&&error.status===429?error:new NavigationError(503,code,'Valhalla gave no definite answer');
}
