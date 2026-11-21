import {approachLength,approachMetres,joinApproachCoordinates,type ApproachCoordinate,type ApproachSection} from './approach-network.js';
import type {RecordState} from './record-state.js';
import type {Visibility} from './model.js';
import {presentApproachSections} from './access-presentation.js';
import {nearestOnLine} from './approach-snap.js';

type Point=ApproachCoordinate;
type Edge={id:string;from:string;to:string;a:Point;b:Point;section:ApproachSection;fromFraction:number;toFraction:number};
const same=(a:Point,b:Point)=>a[0]===b[0]&&a[1]===b[1];
/** Only genuinely authored geometry may supply an imported connection. A human geometry correction/adoption
 * is authoritative; an untouched imported line or generated connector is not independent trail evidence. */
export function authoredPathParts(state:RecordState,visibility:Visibility){
  const r=state.record,humanGeometry=Object.hasOwn(state.corrections,'line')||Object.hasOwn(state.corrections,'pathSections');
  if(r.kind!=='PATH_SEGMENT'||r.stage==='ARCHIVED'||!r.line||
    state.contributions.length&&!state.createdByHuman&&!humanGeometry||state.generatedByOwner&&!humanGeometry)return [];
  const sections=r.pathSections??[{mode:'FREE' as const,coordinates:r.line.coordinates}];
  return authoredSectionParts(sections);
}
function authoredSectionParts(sections:readonly ApproachSection[]){
  return sections.map(section=>{
    const attributes=section.mode==='FREE'?section.path?.attributes:undefined,tags=attributes?.tags,
      forbidden=section.mode==='FREE'&&(section.path?.classification==='OFF_PATH'||section.path?.classification==='ESTIMATED_CONNECTOR'||
        [attributes?.foot,attributes?.access,tags?.foot,tags?.access].some(value=>value==='no'||value==='private'||value==='use_sidepath')),
      presented=presentApproachSections([[section]]),available=Array<boolean>(section.coordinates.length-1).fill(!forbidden&&Boolean(presented));
    for(const [from,to] of presented?.connectorRanges??[])for(let edge=from;edge<to;edge++)available[edge]=false;
    return {section,available};
  });
}
/** Eligible contiguous portions, never across a Free connector or prohibited section. */
export function authoredTrailLines(state:RecordState,visibility:Visibility):Point[][]{
  return trailLines(authoredPathParts(state,visibility));
}
/** Full sections read through Rockdev's authenticated trail provider use the same eligibility rules. */
export function authoredSectionTrailLines(sections:readonly ApproachSection[]):Point[][]{
  // Guide-drawn sections (import-made trails) are never trail evidence (isTrailEvidence, user 2026-11-21).
  return trailLines(authoredSectionParts(sections.filter(s=>{const origin=(s as {origin?:string}).origin;
    return origin?origin==='PERSON':!(s.mode==='FREE'&&s.path?.sources.some(x=>x.kind==='GUIDEBOOK'));})));
}
function trailLines(parts:ReturnType<typeof authoredSectionParts>):Point[][]{
  const result:Point[][]=[];
  for(const {section,available} of parts){
    const tags=section.mode==='FREE'?section.path?.attributes.tags:undefined;
    // The generic trail continuation has no direction metadata: leave explicitly directional paths to a router.
    if(tags?.['oneway:foot']||tags?.['foot:forward']||tags?.['foot:backward'])continue;
    let line:Point[]=[];
    for(let i=0;i<available.length;i++){
      if(available[i]){if(!line.length)line.push(section.coordinates[i]!);line.push(section.coordinates[i+1]!);}
      else if(line.length){result.push(line);line=[];}
    }
    if(line.length)result.push(line);
  }
  return result;
}
/** Connect over existing authored Rockdev paths. A path's own order and explicit shared topology nodes are
 * junctions; coordinate crossings or near endpoints between independent records never become junctions.
 * Source-generated copies are excluded, as in reusablePathSegments, so import replays cannot adopt each other. */
export function authoredParkingRoute(states:ReadonlyMap<string,RecordState>,from:Point,to:Point,visibility:Visibility,
  radiusMetres:number,maximumMetres:number,additionalSections:readonly ApproachSection[]=[]):{coordinates:Point[];sections:ApproachSection[];distanceMetres:number}|undefined{
  const edges:Edge[]=[],nodes=new Map<string,Point>();
  const put=(id:string,p:Point)=>{const old=nodes.get(id);if(old&&!same(old,p))throw Error('Authored path topology has conflicting coordinates');nodes.set(id,p);return id;};
  try{
    const paths=[...[...states.values()].map(state=>({id:state.record.id,sections:authoredPathParts(state,visibility)})),
      ...additionalSections.map((section,i)=>({id:section.mode==='FREE'&&section.path?section.path.segmentId:`provider:${i}`,sections:authoredSectionParts([section])}))]
      .sort((a,b)=>a.id.localeCompare(b.id));
    for(const r of paths){
      const sections=r.sections;let ordinal=0,previous:{id:string;point:Point}|undefined;
      for(const {section,available} of sections){const points=section.coordinates,lengths=[0];
        for(let i=1;i<points.length;i++)lengths.push(lengths.at(-1)!+approachMetres(points[i-1]!,points[i]!));
        const total=lengths.at(-1)!;
        // A pre-existing node traversal needs its original full topology to express an interior partial range.
        // Without it, do not invent fractional authority relative to an already-truncated shared path.
        if(section.mode==='FREE'&&section.path&&section.traversal&&!('fromFraction' in section.traversal))continue;
        for(let i=0;i<points.length;i++){const p=points[i]!,topology=section.mode==='FREE'?section.topology?.nodeIds[i]:undefined;
          const id=put(topology?'node:'+topology:i===0&&previous&&same(previous.point,p)?previous.id:`${r.id}:${ordinal++}`,p);
          if(i){const a=points[i-1]!,before=previous!;
            if(available[i-1]&&approachMetres(a,p)>1e-6)edges.push({id:`${r.id}:${edges.length}`,from:before.id,to:id,a,b:p,section,fromFraction:lengths[i-1]!/total,toFraction:lengths[i]!/total});
          }
          previous={id,point:p};
        }
        if(edges.length>10_000)return undefined;
      }
    }
  }catch{return undefined;}
  if(!edges.length)return undefined;
  const nearest=(p:Point)=>edges.map(edge=>({edge,...nearestOnLine(p,[edge.a,edge.b])!})).sort((a,b)=>a.distance-b.distance||a.edge.id.localeCompare(b.edge.id))[0]!;
  const start=nearest(from),end=nearest(to);
  // The target is the existing path's actual start; do not bridge to a different nearby authored path.
  if(start.distance>radiusMetres||end.distance>.05)return undefined;
  type Arc={to:string;cost:number;coordinates:Point[];section:ApproachSection;fromFraction:number;toFraction:number};
  const graph=new Map<string,Arc[]>(),add=(a:string,b:string,p:Point,q:Point,section:ApproachSection,fromFraction:number,toFraction:number)=>{
    const arcs=graph.get(a)??[];arcs.push({to:b,cost:approachMetres(p,q),coordinates:[p,q],section,fromFraction,toFraction});graph.set(a,arcs);
  };
  const node=(e:Edge,f:number)=>f===0?e.from:f===1?e.to:`${e.id}:${f.toPrecision(17)}`;
  for(const e of edges){const stops=[0,1];if(e===start.edge)stops.push(start.fraction);if(e===end.edge)stops.push(end.fraction);
    const ordered=[...new Set(stops)].sort((a,b)=>a-b),at=(f:number):Point=>f===0?e.a:f===1?e.b:[e.a[0]+(e.b[0]-e.a[0])*f,e.a[1]+(e.b[1]-e.a[1])*f];
    for(let i=1;i<ordered.length;i++){const a=ordered[i-1]!,b=ordered[i]!,p=at(a),q=at(b),sourceAt=(f:number)=>e.fromFraction+(e.toFraction-e.fromFraction)*f,tags=e.section.mode==='FREE'?e.section.path?.attributes.tags:undefined;
      if(tags?.['oneway:foot']!=='-1'&&!['no','private','use_sidepath'].includes(tags?.['foot:forward']??''))add(node(e,a),node(e,b),p,q,e.section,sourceAt(a),sourceAt(b));
      if(!['yes','1','true'].includes(tags?.['oneway:foot']??'')&&!['no','private','use_sidepath'].includes(tags?.['foot:backward']??''))add(node(e,b),node(e,a),q,p,e.section,sourceAt(b),sourceAt(a));}
  }
  const first=node(start.edge,start.fraction),last=node(end.edge,end.fraction),queue=[{id:first,cost:0}],distance=new Map([[first,0]]),prior=new Map<string,{from:string;arc:Arc}>();
  let visited=0,found=false;
  while(queue.length){queue.sort((a,b)=>b.cost-a.cost||b.id.localeCompare(a.id));const current=queue.pop()!;
    if(current.cost!==distance.get(current.id))continue;
    if(++visited>5000||current.cost+start.distance>maximumMetres)return undefined;
    if(current.id===last){found=true;break;}
    for(const arc of graph.get(current.id)??[]){const cost=current.cost+arc.cost;if(cost<(distance.get(arc.to)??Infinity)-1e-7){distance.set(arc.to,cost);prior.set(arc.to,{from:current.id,arc});queue.push({id:arc.to,cost});}}
  }
  if(!found)return undefined;
  const arcs:Arc[]=[];for(let id=last;id!==first;){const p=prior.get(id)!;arcs.push(p.arc);id=p.from;}arcs.reverse();
  if(!arcs.length)return undefined;
  const sections:ApproachSection[]=[];let previousSource:ApproachSection|undefined,lastFraction:number|undefined;
  const sourceFraction=(section:ApproachSection,fraction:number)=>section.mode==='FREE'&&section.traversal&&'fromFraction' in section.traversal?
    section.traversal.fromFraction+(section.traversal.toFraction-section.traversal.fromFraction)*fraction:fraction;
  for(const arc of arcs){const last=sections.at(-1),fromFraction=sourceFraction(arc.section,arc.fromFraction),toFraction=sourceFraction(arc.section,arc.toFraction),
      metadata=arc.section.mode==='FREE'?arc.section.path:undefined;
    if(last&&previousSource===arc.section&&lastFraction!==undefined&&Math.abs(lastFraction-arc.fromFraction)<=1e-12&&last.coordinates.length<4096&&same(last.coordinates.at(-1)!,arc.coordinates[0]!)){
      last.coordinates.push(arc.coordinates[1]!);
      if(last.mode==='FREE'&&last.traversal&&'fromFraction' in last.traversal)last.traversal.toFraction=toFraction;
    }else sections.push({mode:'FREE',backing:'ROCKDEV',coordinates:[...arc.coordinates],...(metadata?{path:metadata,traversal:{fromFraction,toFraction}}:{})});
    previousSource=arc.section;lastFraction=arc.toFraction;
  }
  const startPoint=sections[0]!.coordinates[0]!,endPoint=sections.at(-1)!.coordinates.at(-1)!;
  if(!same(from,startPoint))sections.unshift({mode:'FREE',coordinates:[from,startPoint]});
  if(!same(endPoint,to))sections.push({mode:'FREE',coordinates:[endPoint,to]});
  const coordinates=joinApproachCoordinates(sections.map(s=>s.coordinates)),distanceMetres=approachLength(coordinates);
  return sections.length<=128&&distanceMetres<=maximumMetres?{coordinates,sections,distanceMetres}:undefined;
}
