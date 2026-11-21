import {createHash} from 'node:crypto';
import {traversePath,type ApproachCoordinate,type ApproachNetworkManifest,type ApproachNetworkShard,
  type ApproachSection} from '../../../dist/climbing/approach-network.js';
import type {ApproachNetworkBinding} from '../../../dist/climbing/approach-pathfinding.js';
import {PATH_SAC_SCALES} from '../../../dist/climbing/path-topology.js';
import {nearestOnLine,cumulativeMetres} from '../../../dist/climbing/approach-snap.js';
import type {ApproachElevationPoint} from '../../../dist/climbing/approach-metrics.js';
import type {ApproachPassage,ApproachPassageKind} from '../../../dist/climbing/approach-passages.js';
import type {SampleGrade} from '../../../dist/climbing/approach-exposure-v2.js';
import type {ClimbingRecord} from '../../../dist/climbing/model.js';
import {ImportApproachNetwork} from './approach-network-client.js';

/** Where a walk's SAC grades come from (docs/approach-exposure-sac.md §A), first answer wins per 10 m sample:
 * 1. a FOLLOW step: the bound network edge's `sac_scale`, read from that release's shard (a missing release or edge is
 *    ungraded, never "easy");
 * 2. a FREE section with Rockdev path metadata: `attributes.sacScale`, else its `sac_scale` tag;
 * 3. map matching (`matchedGrades`): a sample still ungraded takes the way the pinned Valhalla graph matches it to (within
 *    10 m, no discontinuity), graded by that way's `sac_scale` in the current network release;
 * 4. otherwise ungraded: guide-drawn, estimated connectors, untagged edges.
 * FOLLOW edges also give derived passages (§B.2): a via ferrata, ladder, rungs, a safety rope or assisted trail. */
export type GradedLine={coordinates:ApproachCoordinate[];grade:SampleGrade;wayId?:string;tags?:Record<string,string>};
export type NetworkReader=Pick<ImportApproachNetwork,'manifest'|'shard'>&Partial<Pick<ImportApproachNetwork,'matchedWays'>>;
const scale=(value:string|undefined):SampleGrade=>(PATH_SAC_SCALES as readonly string[]).includes(value??'')?value as SampleGrade:null;

export async function gradedLines(segments:readonly ClimbingRecord[],network:NetworkReader|undefined)
  :Promise<{lines:GradedLine[];releaseIds:string[];missingEdges:number}>{
  const lines:GradedLine[]=[],releases=new Set<string>();let missingEdges=0;
  const shardEdges=new Map<string,Map<string,ApproachNetworkShard['edges'][number]>>();
  const edgesFor=async(binding:ApproachNetworkBinding,coordinates:ApproachCoordinate[])=>{
    const key=`${binding.releaseId}:${binding.manifestSha256}`;let edges=shardEdges.get(key);if(!edges){edges=new Map();shardEdges.set(key,edges);}
    if(!network)return edges;
    const manifest:ApproachNetworkManifest=await network.manifest(binding);
    for(const descriptor of ImportApproachNetwork.descriptors(manifest,coordinates))
      for(const edge of (await network.shard(manifest,descriptor.shardId)).edges)edges.set(edge.edgeId,edge);
    return edges;
  };
  const free=(section:Extract<ApproachSection,{mode:'FREE'}>)=>{
    const attributes=section.path?.attributes;lines.push({coordinates:section.coordinates as ApproachCoordinate[],grade:attributes?scale(attributes.sacScale??attributes.tags?.sac_scale):null});
  };
  for(const segment of segments)for(const section of (segment.pathSections??[]) as ApproachSection[]){
    if(section.mode==='FREE'){free(section);continue;}
    releases.add(section.network.releaseId);
    let edges:Map<string,ApproachNetworkShard['edges'][number]>;
    try{edges=await edgesFor(section.network,section.coordinates as ApproachCoordinate[]);}catch{edges=new Map();}
    for(const step of section.steps){const edge=edges.get(step.edgeId);
      if(!edge){missingEdges++;continue;}
      lines.push({coordinates:traversePath(edge.coordinates as ApproachCoordinate[],step),grade:scale(edge.tags.sac_scale),wayId:edge.wayId,tags:edge.tags});
    }
    for(const connector of section.connectors)free(connector);
  }
  return {lines,releaseIds:[...releases].sort(),missingEdges};
}

/** Each sample takes the grade of the nearest graded line within `toleranceMetres` (the walk is built from these lines, so
 * the true one is within centimetres; a looser match would borrow a neighbouring path's grade). */
export function sampleGrades(points:readonly ApproachElevationPoint[],lines:readonly GradedLine[],toleranceMetres=3):SampleGrade[]{
  const graded=lines.filter(l=>l.grade&&l.coordinates.length>=2).map(l=>({line:l,lengths:cumulativeMetres(l.coordinates)}));
  return points.map(p=>{let best:{grade:SampleGrade;distance:number}|undefined;
    for(const {line,lengths} of graded){const hit=nearestOnLine(p.coordinate,line.coordinates,lengths);
      if(hit&&hit.distance<=toleranceMetres&&(!best||hit.distance<best.distance))best={grade:line.grade,distance:hit.distance};}
    return best?.grade??null;});
}

/** OSM tags that make a stretch a technical passage (§B.2; `handrail` on stairs is not one). */
export function osmPassageKind(tags:Record<string,string>):ApproachPassageKind|undefined{
  const yes=(key:string)=>['yes','true','1'].includes(tags[key]??'');
  if(tags.highway==='via_ferrata'||tags.via_ferrata_scale||yes('ferrata'))return 'VIA_FERRATA';
  if(yes('ladder'))return 'LADDER';
  if(yes('rungs')||yes('stemples'))return 'RUNGS';
  if(yes('safety_rope'))return 'FIXED_ROPE';
  if(yes('assisted_trail'))return 'ASSISTED';
  return undefined;
}
const uuidFrom=(value:string)=>{const h=createHash('sha256').update(value).digest('hex');
  return `${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;};
/** One derived passage per (way, kind) the walk traverses, positioned at the traversed stretch's midpoint. A source or
 * person passage of the same kind within 25 m of it stands instead (counted once, the stated one kept). */
export function derivedPassages(lines:readonly GradedLine[],stated:readonly ApproachPassage[]):ApproachPassage[]{
  const out=new Map<string,ApproachPassage>();
  for(const line of lines){if(!line.wayId||!line.tags)continue;const kind=osmPassageKind(line.tags);if(!kind)continue;
    const key=`${line.wayId}:${kind}`,lengths=cumulativeMetres(line.coordinates),half=lengths.at(-1)!/2;
    let mid=line.coordinates[0]!;for(let i=1;i<line.coordinates.length;i++)if(lengths[i]!>=half){
      const a=line.coordinates[i-1]!,b=line.coordinates[i]!,t=(half-lengths[i-1]!)/Math.max(1e-9,lengths[i]!-lengths[i-1]!);
      mid=[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];break;}
    if(out.has(key))continue;
    const near=stated.some(p=>p.kind===kind&&p.position.point&&(nearestOnLine(p.position.point,line.coordinates,lengths)?.distance??Infinity)<=25);
    if(near)continue;
    out.set(key,{passageId:uuidFrom(`osm-passage:${key}`),kind,position:{point:mid,at:'ALONG',precision:'APPROXIMATE'},
      ...(line.tags.via_ferrata_scale?{grade:line.tags.via_ferrata_scale.slice(0,40)}:{}),gear:{},committing:null,direction:null,
      evidenceIds:[],origin:'OSM',osmWayIds:[line.wayId]});
  }
  return [...out.values()].sort((a,b)=>a.passageId.localeCompare(b.passageId));
}

/** The matched ways of a walk, kept per (walk samples, release) for a day: a derivation pass re-grades every approach, and a
 * walk that did not change needs no new Valhalla call. Bounded at 512 walks. */
const MATCHES=new Map<string,{at:number;value:Awaited<ReturnType<NonNullable<NetworkReader['matchedWays']>>>}>();
const MATCH_TTL_MS=24*3600_000,MATCH_ENTRIES=512,MATCH_METRES=10;
export function clearMatchedWays(){MATCHES.clear();}
/** Step 3: grades for samples steps 1–2 left ungraded, and the passages the matched ways carry. A sample matched farther than
 * MATCH_METRES, or not matched, stays ungraded. Returns the graph the answer came from (the metrics' basis). */
export async function matchedGrades(points:readonly ApproachElevationPoint[],grades:readonly SampleGrade[],network:NetworkReader|undefined,
  now:()=>number=Date.now):Promise<{grades:SampleGrade[];lines:GradedLine[];graphSha256:string|null}>{
  if(!network?.matchedWays||!grades.some(g=>g===null))return {grades:[...grades],lines:[],graphSha256:null};
  const coordinates=points.map(p=>p.coordinate);
  const key=createHash('sha256').update(JSON.stringify(coordinates)).digest('hex');
  let hit=MATCHES.get(key);if(hit&&now()-hit.at>MATCH_TTL_MS){MATCHES.delete(key);hit=undefined;}
  const value=hit?hit.value:await network.matchedWays(coordinates);
  if(!hit&&value){while(MATCHES.size>=MATCH_ENTRIES)MATCHES.delete(MATCHES.keys().next().value!);MATCHES.set(key,{at:now(),value});}
  if(!value)return {grades:[...grades],lines:[],graphSha256:null};
  const out=grades.map((g,i)=>{if(g)return g;const w=value.ways[i];return w&&w.distance<=MATCH_METRES?scale(value.tags.get(w.wayId)?.sac_scale):null;});
  // Each run of consecutive samples on one matched way is a line, so its passage tags can make a derived passage.
  const lines:GradedLine[]=[];
  for(let i=0;i<points.length;){const w=value.ways[i];if(!w||w.distance>MATCH_METRES){i++;continue;}
    let j=i;while(j+1<points.length&&value.ways[j+1]?.wayId===w.wayId&&(value.ways[j+1]!.distance<=MATCH_METRES))j++;
    if(j>i)lines.push({coordinates:points.slice(i,j+1).map(p=>p.coordinate),grade:scale(value.tags.get(w.wayId)?.sac_scale),
      wayId:w.wayId,...(value.tags.has(w.wayId)?{tags:value.tags.get(w.wayId)!}:{})});
    i=j+1;}
  return {grades:out,lines,graphSha256:value.graphSha256};
}
