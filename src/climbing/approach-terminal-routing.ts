import {approachLength,approachMetres,DEFAULT_APPROACH_SNAP_RADIUS_METRES,type ApproachCoordinate,type ApproachSection,type ApproachNetworkShard,type ApproachFollowSection} from './approach-network.js';
import {computeApproachTerminal,APPROACH_TERMINAL_TRAIL_SNAP_METRES,APPROACH_TERMINAL_ROUTE_METRES,type ComputedTerminal} from './approach-terminal.js';
import {authoredParkingRoute,authoredSectionTrailLines} from './authored-path-routing.js';
import {snapApproachToOutline,followApproachAnchors,ApproachSnapError,type ApproachNetworkPrepared} from './approach-pathfinding.js';
import type {SectorPolygon} from '../map/approach-clip.js';

type Point=ApproachCoordinate;
type Network={binding:ApproachFollowSection['network'];shards:readonly ApproachNetworkShard[]};
type Route={coordinates:Point[];distanceMetres:number;sections?:ApproachSection[]};
export type ApproachTerminalRouter={
  connect?:(from:Point,to:Point,radiusMetres:number)=>Route|undefined;
  toOutline?:(from:Point,polygon:SectorPolygon,radiusMetres:number,maximumMetres:number)=>Route|undefined;
};
const distinct=(points:readonly Point[])=>points.filter((point,i)=>i===0||approachMetres(point,points[i-1]!)>1e-6);
const equivalent=(a:readonly Point[],b:readonly Point[])=>{
  const x=distinct(a),y=distinct(b);return x.length===y.length&&x.every((p,i)=>approachMetres(p,y[i]!)<1e-3);
};

/** The existing OSM outline search with its original edge binding retained. The
 * owner and import producer use this same operation before measuring a walk. */
export function mappedApproachOutlineRoute(network:Network,from:Point,polygon:SectorPolygon,radiusMetres:number,maximumMetres:number,
  options:{prepared?:ApproachNetworkPrepared}={}):Route|undefined{
  try{
    const result=snapApproachToOutline(network.shards,from,polygon,radiusMetres,maximumMetres,options);if(!result)return undefined;
    try{
      const followed=followApproachAnchors(network.shards,network.binding,[from,result.coordinates.at(-1)!],radiusMetres,options);
      if(equivalent(followed.coordinates,result.coordinates))return {coordinates:followed.coordinates,distanceMetres:approachLength(followed.coordinates),sections:[followed]};
    }catch(error){if(!(error instanceof ApproachSnapError))throw error;}
    // Keep the selected graph geometry when a repeated endpoint is ambiguous.
    const sections:ApproachSection[]=result.connectors.length?[...result.connectors,{mode:'FREE',backing:'OSM',coordinates:result.coordinates.slice(1)}]:
      [{mode:'FREE',backing:'OSM',coordinates:result.coordinates}];
    return {...result,sections};
  }catch(error){if(error instanceof ApproachSnapError)return undefined;throw error;}
}

/** One terminal-routing rule for editor creations and producer imports. Full
 * current trail sections supply continuations; saved approach slices do not
 * replace them. This is pure: callers own evidence retrieval and persistence. */
export function computeApproachTerminalWithTrails(segments:readonly (readonly Point[])[],polygon:SectorPolygon,input:{
  authoredSections:readonly ApproachSection[];trails?:readonly (readonly Point[])[];network?:Network;router?:ApproachTerminalRouter;
}):ComputedTerminal&{extensionSections?:ApproachSection[]}{
  const trails=[...input.trails??[],...authoredSectionTrailLines(input.authoredSections)],end=segments.at(-1)?.at(-1);
  let computed=computeApproachTerminal(segments,polygon,{trails}),extensionSections:ApproachSection[]|undefined;
  if(!end||computed.terminal.gapMetres===null)return computed;
  if(computed.terminal.route==='TRAIL'&&computed.extension){
    const followed=authoredParkingRoute(new Map(),end,computed.extension.at(-1)!,'PUBLIC',
      APPROACH_TERMINAL_TRAIL_SNAP_METRES,APPROACH_TERMINAL_ROUTE_METRES,input.authoredSections);
    if(followed&&equivalent(followed.coordinates,computed.extension))return {...computed,extension:followed.coordinates,extensionSections:followed.sections};
    return computed;
  }
  const router=input.router??(input.network?{toOutline:(from:Point,border:SectorPolygon,radius:number,maximum:number)=>
    mappedApproachOutlineRoute(input.network!,from,border,radius,maximum)}:undefined);
  if(router){
    const capture=(route:Route|undefined)=>{extensionSections=route?.sections;return route?.coordinates;};
    computed=computeApproachTerminal(segments,polygon,{trails,
      ...(router.connect?{connect:(from:Point,to:Point)=>capture(router.connect!(from,to,DEFAULT_APPROACH_SNAP_RADIUS_METRES))}:{}),
      ...(router.toOutline?{toOutline:(from:Point,border:SectorPolygon,maximum:number)=>capture(router.toOutline!(from,border,DEFAULT_APPROACH_SNAP_RADIUS_METRES,maximum))}:{})});
  }
  return {...computed,...(computed.terminal.route!=='FREE'&&extensionSections?{extensionSections}:{})};
}
