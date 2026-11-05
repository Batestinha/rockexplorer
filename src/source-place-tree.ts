/** The one tree of places from guidebook sources. It is built once, from the reviewed facts, and
 * every application reads the result, so they cannot disagree about what exists, what it is called,
 * what it belongs to, where it is or how it is drawn. Applications add their own layers on top. */
import {sourceSubjectPlace,type SourceSubjectFact} from './source-subject.js';

export interface SourcePlaceRef {sourceId:string;subjectId:string}
export interface SourceSubjectFacts extends SourcePlaceRef {facts:readonly SourceSubjectFact[]}
export type SourcePlacePoint={type:'Point';coordinates:[number,number]};
export type SourcePlacePolygon={type:'Polygon';coordinates:[number,number][][]};
export interface SourcePlace extends SourcePlaceRef {
  /** Stable while the subject that first stated this place stands. */
  id:string;kind:string;name:string;parentId:string|null;
  /** How far along a place is. A source's places are known ground; what a source does not locate on the ground has none. */
  stage:typeof SOURCE_PLACE_STAGE|null;
  position:SourcePlacePoint|null;footprint:unknown|null;
  /** The boulders the marker and outline were worked out from; none means a source's own statement. */
  boulderCount:number;
  /** Every subject that states this place, the first one first. */
  subjects:SourcePlaceRef[];
}

/** One region or area named by several sources, when they are this close. */
export const SAME_PLACE_METRES:Readonly<Record<string,number>>=Object.freeze({region:100_000,area:5_000});
/** How far an outline stands off the boulders it is drawn around. */
/** What no source places goes to the nearest place of the level above, when one is this close. */
export const NEAREST_PARENT_METRES:Readonly<Record<string,number>>=Object.freeze({area:100_000,sector:5_000,boulder:1_000});
export const OUTLINE_MARGIN_METRES=2;
/** A place with a position but no boulders or stated shape yet is drawn this far around it. */
export const UNPLACED_OUTLINE_METRES=25;
const OUTLINE_POINTS=32,MAX_HOPS=8;
const CONTAINERS=new Set(['region','area','sector']);

/** Every place a source names is known ground, whether or not its boulders are placed yet. */
export const SOURCE_PLACE_STAGE='DEVELOPMENT_ADVANCED';
const STAGED=new Set(['region','area','sector','boulder']);
export const sourcePlaceId=(ref:SourcePlaceRef)=>`${ref.sourceId}:${ref.subjectId}`;
const metresBetween=(a:readonly number[],b:readonly number[])=>{
  const toRadians=Math.PI/180,mid=(a[1]!+b[1]!)/2*toRadians;
  return Math.hypot((a[0]!-b[0]!)*111_320*Math.cos(mid),(a[1]!-b[1]!)*110_540);
};
const closedRing=(ring:readonly unknown[])=>Array.isArray(ring)&&ring.length>=4;
const mentionsPoint=(value:unknown):value is SourcePlacePoint=>{
  const point=value as SourcePlacePoint|null;
  return point?.type==='Point'&&Number.isFinite(point.coordinates?.[0])&&Number.isFinite(point.coordinates?.[1]);
};

/** Andrew's monotone chain, on metres around the first point so a degree of longitude is not a degree of latitude. */
function convexHull(points:readonly [number,number][]):[number,number][]{
  const sorted=[...new Map(points.map(p=>[p.join(),p] as const)).values()].sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  if(sorted.length<3)return sorted;
  const turn=(o:[number,number],a:[number,number],b:[number,number])=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]);
  const half=(list:[number,number][])=>{const out:[number,number][]=[];
    for(const p of list){while(out.length>=2&&turn(out[out.length-2]!,out[out.length-1]!,p)<=0)out.pop();out.push(p);}
    out.pop();return out;};
  return [...half(sorted),...half([...sorted].reverse())];
}
/** Everything within the margin of these points, always a polygon, also for one boulder. */
export function outlineAround(points:readonly [number,number][],margin=OUTLINE_MARGIN_METRES):SourcePlacePolygon|null{
  if(!points.length)return null;
  const lat=points.reduce((sum,p)=>sum+p[1],0)/points.length,mx=111_320*Math.cos(lat*Math.PI/180),my=110_540;
  const local=points.map(p=>[p[0]*mx,p[1]*my] as [number,number]);
  const circled=local.flatMap(p=>Array.from({length:OUTLINE_POINTS},(_,i)=>{const angle=2*Math.PI*i/OUTLINE_POINTS;
    return [p[0]+margin*Math.cos(angle),p[1]+margin*Math.sin(angle)] as [number,number];}));
  const ring=convexHull(circled).map(p=>[Number((p[0]/mx).toFixed(8)),Number((p[1]/my).toFixed(8))] as [number,number]);
  return {type:'Polygon',coordinates:[[...ring,ring[0]!]]};
}

/** Builds the tree. The result depends only on the facts, never on what was read before or in which order subjects are given. */
export function sourcePlaceTree(input:readonly SourceSubjectFacts[]):SourcePlace[]{
  const subjects=input.flatMap(subject=>{const place=sourceSubjectPlace(subject.facts);
    if(!place.subjectKind)return [];
    const first=Math.min(...subject.facts.map(fact=>fact.sequence));
    return [{sourceId:subject.sourceId,subjectId:subject.subjectId,key:sourcePlaceId(subject),first,place,kind:place.subjectKind}];
  }).sort((a,b)=>a.first-b.first||a.key.localeCompare(b.key));
  const byKey=new Map(subjects.map(subject=>[subject.key,subject]));
  const statedParent=(subject:typeof subjects[number])=>subject.place.parentId?byKey.get(`${subject.sourceId}:${subject.place.parentId}`):undefined;

  // A sector never sits inside a sector: it belongs to whatever is above the outermost one.
  const parentOf=new Map<string,string|null>();
  for(const subject of subjects){
    let up=statedParent(subject);
    if(subject.kind==='sector')for(let hops=0;up?.kind==='sector'&&hops<MAX_HOPS;hops++)up=statedParent(up);
    parentOf.set(subject.key,up?up.key:null);
  }

  const centreOf=(points:readonly [number,number][]):[number,number]=>[points.reduce((sum,p)=>sum+p[0],0)/points.length,points.reduce((sum,p)=>sum+p[1],0)/points.length];
  const collectPoints=()=>{
    const under=new Map<string,[number,number][]>();
    for(const subject of subjects)if(subject.kind==='boulder'&&mentionsPoint(subject.place.position)){
      let at=parentOf.get(subject.key)??null;
      for(let hops=0;at&&hops<MAX_HOPS;hops++){under.set(at,[...(under.get(at)??[]),subject.place.position.coordinates]);at=parentOf.get(at)??null;}
    }
    return under;
  };
  let pointsUnder=collectPoints();
  // Where a subject's boulders are decides whether two sources mean one place, and what is nearest.
  const whereIs=(key:string)=>{const points=pointsUnder.get(key);
    if(points?.length)return centreOf(points);
    const position=byKey.get(key)?.place.position;return mentionsPoint(position)?position.coordinates:null;};
  /** What no source places goes to the nearest place that can hold it, so nothing is left outside the tree. */
  const adopt=(childKind:string,parentKind:string,resolveKey:(key:string)=>string)=>{
    const candidates=subjects.filter(item=>item.kind===parentKind&&resolveKey(item.key)===item.key);
    for(const subject of subjects.filter(item=>item.kind===childKind&&!parentOf.get(item.key))){
      const here=whereIs(subject.key);if(!here)continue;
      const nearest=candidates.flatMap(item=>{const there=whereIs(item.key);return there?[{key:item.key,metres:metresBetween(here,there)}]:[];})
        .filter(item=>item.metres<=NEAREST_PARENT_METRES[childKind]!).sort((a,b)=>a.metres-b.metres||a.key.localeCompare(b.key))[0];
      if(nearest)parentOf.set(subject.key,nearest.key);
    }
  };
  adopt('boulder','sector',key=>key);adopt('sector','area',key=>key);
  pointsUnder=collectPoints();

  // Regions first, because an area's own place does not depend on which region it joined.
  const standsFor=new Map<string,string>(),groups=new Map<string,string[]>();
  for(const kind of ['region','area'] as const){
    const kept:typeof subjects=[];
    for(const subject of subjects.filter(item=>item.kind===kind)){
      const here=whereIs(subject.key),name=subject.place.name.toLocaleLowerCase();
      const same=kept.find(other=>{
        if(other.place.name.toLocaleLowerCase()!==name)return false;
        if((groups.get(other.key)??[]).some(key=>byKey.get(key)!.sourceId===subject.sourceId))return false;
        const there=whereIs(other.key);
        return !here||!there||metresBetween(here,there)<=SAME_PLACE_METRES[kind]!;
      });
      if(same){standsFor.set(subject.key,same.key);groups.get(same.key)!.push(subject.key);}
      else{kept.push(subject);groups.set(subject.key,[subject.key]);}
    }
  }
  const resolve=(key:string|null)=>key?standsFor.get(key)??key:null;
  adopt('area','region',key=>resolve(key)!);
  const areaOf=(key:string)=>resolve(parentOf.get(key)??null);
  const regionOf=(area:string|null)=>area?resolve(parentOf.get(area)??null):null;
  const holdsBoulders=(key:string)=>(groups.get(key)??[key]).some(member=>pointsUnder.get(member)?.length);

  // Sources print one sector's boulders in one file and only its name in another. The name, in the same
  // area or for a sector nothing is known to be in within the region, is the same sector wherever a
  // sketch happened to put it. Two sectors that both hold boulders in different areas stay two.
  const keptSectors:typeof subjects=[];
  for(const subject of subjects.filter(item=>item.kind==='sector')){
    const name=subject.place.name.toLocaleLowerCase(),area=areaOf(subject.key),region=regionOf(area);
    const same=area?keptSectors.find(other=>{
      if(other.place.name.toLocaleLowerCase()!==name)return false;
      const otherArea=areaOf(other.key);
      if(otherArea===area)return true;
      return region!==null&&regionOf(otherArea)===region&&(!holdsBoulders(other.key)||!holdsBoulders(subject.key));
    }):undefined;
    if(same){standsFor.set(subject.key,same.key);groups.set(same.key,[...(groups.get(same.key)??[same.key]),subject.key]);}
    else{keptSectors.push(subject);groups.set(subject.key,[subject.key]);}
  }
  // An empty sector called what an area in its region is called is that area's heading, not a sector.
  for(const sector of keptSectors){
    if(standsFor.has(sector.key)||holdsBoulders(sector.key))continue;
    const name=sector.place.name.toLocaleLowerCase(),region=regionOf(areaOf(sector.key));
    const area=subjects.find(item=>item.kind==='area'&&!standsFor.has(item.key)&&item.place.name.toLocaleLowerCase()===name&&(region===null||regionOf(item.key)===region));
    if(!area)continue;
    for(const member of groups.get(sector.key)??[sector.key])standsFor.set(member,area.key);
    groups.set(area.key,[...(groups.get(area.key)??[area.key]),...(groups.get(sector.key)??[sector.key])]);
    groups.delete(sector.key);
  }
  const shout=(name:string)=>name===name.toLocaleUpperCase()&&name!==name.toLocaleLowerCase();

  // Markers and outlines come from every boulder of every subject that became one place.
  pointsUnder=collectPoints();
  const pointsOf=new Map<string,[number,number][]>();
  for(const [key,points] of pointsUnder){const target=resolve(key)!;pointsOf.set(target,[...(pointsOf.get(target)??[]),...points]);}
  return subjects.filter(subject=>!standsFor.has(subject.key)).map(subject=>{
    const points=CONTAINERS.has(subject.kind)?pointsOf.get(subject.key)??[]:[];
    const own=subject.place.position,members=groups.get(subject.key)??[subject.key];
    const stated=members.map(key=>byKey.get(key)!.place).find(place=>mentionsPoint(place.position)) ;
    const statedShape=members.map(key=>byKey.get(key)!.place.footprint).find(shape=>(shape as SourcePlacePolygon|null)?.type==='Polygon'&&closedRing((shape as SourcePlacePolygon).coordinates?.[0]??[]))??null;
    const position:SourcePlacePoint|null=points.length?{type:'Point',coordinates:centreOf(points)}:mentionsPoint(own)?own:mentionsPoint(stated?.position)?stated.position:null;
    // The subject holding the boulders says where the place belongs, and a printed heading in capitals gives way to a written name.
    const holder=members.find(key=>pointsUnder.get(key)?.length)??subject.key;
    const name=members.map(key=>byKey.get(key)!.place.name).find(text=>!shout(text))??subject.place.name;
    return {sourceId:subject.sourceId,subjectId:subject.subjectId,id:subject.key,kind:subject.kind,stage:(STAGED.has(subject.kind)?SOURCE_PLACE_STAGE:null) as SourcePlace['stage'],name,parentId:resolve(parentOf.get(holder)??null),
      position,
      footprint:points.length?outlineAround(points):statedShape??(CONTAINERS.has(subject.kind)&&mentionsPoint(position)?outlineAround([position.coordinates],UNPLACED_OUTLINE_METRES):null),boulderCount:points.length,
      subjects:members.map(key=>({sourceId:byKey.get(key)!.sourceId,subjectId:byKey.get(key)!.subjectId}))};
  }).sort((a,b)=>a.id.localeCompare(b.id));
}
