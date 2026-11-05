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
  /** No source states this place: the tree created it so that a boulder has somewhere to belong. */
  auto:boolean;
  /** Every subject that states this place, the first one first. */
  subjects:SourcePlaceRef[];
}

/** One region or area named by several sources, when they are this close. */
export const SAME_PLACE_METRES:Readonly<Record<string,number>>=Object.freeze({region:100_000,area:5_000});
/** How far an outline stands off the boulders it is drawn around. */
/** How close something with no parent must be to join a place of the level above, or to group with others like it. */
export const GROUPING_METRES:Readonly<Record<'boulder'|'sector'|'area',number>>=Object.freeze({boulder:100,sector:2_000,area:5_000});
/** Where a created area or region looks for its name on a general map. */
export const AUTO_NAME_SEARCH:Readonly<Record<'area'|'region',{categories:readonly string[];metres:number}>>=Object.freeze({
  area:{categories:['bay','beach','cape','cliff','peak','locality','hamlet','village','neighbourhood'],metres:1_500},
  region:{categories:['city','town'],metres:30_000},
});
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
const autoName=(kind:string,key:string)=>{let hash=2166136261;
  for(const char of key){hash^=char.charCodeAt(0);hash=Math.imul(hash,16777619);}
  return `${kind.charAt(0).toUpperCase()}${kind.slice(1)} ${(hash>>>0).toString(16).padStart(8,'0')}`;};
/** Two spellings of one name: case, accents and punctuation aside. */
const sameName=(name:string)=>name.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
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
export function sourcePlaceTree(input:readonly SourceSubjectFacts[],options:{autoNames?:ReadonlyMap<string,string>}={}):SourcePlace[]{
  const subjects=input.flatMap(subject=>{const place=sourceSubjectPlace(subject.facts);
    if(!place.subjectKind)return [];
    const first=Math.min(...subject.facts.map(fact=>fact.sequence));
    return [{sourceId:subject.sourceId,subjectId:subject.subjectId,key:sourcePlaceId(subject),first,place,kind:place.subjectKind as string,auto:false}];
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
  const reach=(key:string):[number,number][]=>{const points=pointsUnder.get(key);
    if(points?.length)return points;
    const at=whereIs(key);return at?[at]:[];};
  const gap=(a:readonly [number,number][],b:readonly [number,number][])=>{let least=Infinity;
    for(const p of a)for(const q of b){const metres=metresBetween(p,q);if(metres<least)least=metres;}return least;};
  /** What has no parent joins a nearby place of the level above when within distance. Whatever is left groups with its
   * neighbours under a place created for them. Places a source states never merge by distance: only created ones are
   * worked out here, afresh on every build, so they merge as soon as they come within reach. */
  const gatherLevel=(childKind:'boulder'|'sector'|'area',parentKind:'sector'|'area'|'region',current:(key:string)=>string)=>{
    const isStray=(item:typeof subjects[number])=>{const up=parentOf.get(item.key);return !up||byKey.get(up)?.kind!==parentKind;};
    const children=subjects.filter(item=>item.kind===childKind&&current(item.key)===item.key);
    const strays=children.filter(isStray),placed=children.filter(item=>!isStray(item));
    if(!strays.length)return;
    const seen=new Set<string>(),metres=GROUPING_METRES[childKind];
    for(const stray of strays){
      if(seen.has(stray.key))continue;
      const members=[stray],pending=[stray];seen.add(stray.key);
      while(pending.length){const points=reach(pending.pop()!.key);
        for(const other of strays)if(!seen.has(other.key)&&gap(points,reach(other.key))<=metres){seen.add(other.key);members.push(other);pending.push(other);}}
      // The nearest placed neighbour of any member says where the whole group goes.
      const nearest=placed.flatMap(other=>{const least=Math.min(...members.map(member=>gap(reach(member.key),reach(other.key))));
        return least<=metres?[{key:other.key,least}]:[];}).sort((a,b)=>a.least-b.least||a.key.localeCompare(b.key))[0];
      let parent=nearest?parentOf.get(nearest.key):undefined;
      if(!parent){
        const first=members.reduce((a,b)=>a.first<b.first||(a.first===b.first&&a.key.localeCompare(b.key)<=0)?a:b);
        const subjectId=`auto-${parentKind}:${first.subjectId}`,key=`${first.sourceId}:${subjectId}`;
        const made={sourceId:first.sourceId,subjectId,key,first:first.first,kind:parentKind as string,auto:true,
          place:{...first.place,subjectKind:parentKind,name:options.autoNames?.get(key)??autoName(parentKind,key),parentId:null,position:null,positionUncertaintyMetres:null,positionSequence:null,footprint:null}};
        subjects.push(made);byKey.set(key,made);
        // What a member already belongs to above the missing level still holds: a boulder directly in an area gets its sector in that area.
        parentOf.set(key,members.map(member=>parentOf.get(member.key)).find(Boolean)??null);
        parent=key;
      }
      for(const member of members)parentOf.set(member.key,parent);
    }
    pointsUnder=collectPoints();
  };
  gatherLevel('boulder','sector',key=>key);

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
  const areaOf=(key:string)=>resolve(parentOf.get(key)??null);
  const regionOf=(area:string|null)=>area?resolve(parentOf.get(area)??null):null;
  const holdsBoulders=(key:string)=>(groups.get(key)??[key]).some(member=>pointsUnder.get(member)?.length);

  // Sources print one sector's boulders in one file and only its name in another. The name, in the same
  // area or for a sector nothing is known to be in within the region, is the same sector wherever a
  // sketch happened to put it. Two sectors that both hold boulders in different areas stay two.
  const keptSectors:typeof subjects=[];
  for(const subject of subjects.filter(item=>item.kind==='sector'&&!item.auto)){
    const name=sameName(subject.place.name),area=areaOf(subject.key),region=regionOf(area);
    const same=area?keptSectors.find(other=>{
      if(sameName(other.place.name)!==name)return false;
      const otherArea=areaOf(other.key);
      if(otherArea===area)return true;
      return region!==null&&regionOf(otherArea)===region&&(!holdsBoulders(other.key)||!holdsBoulders(subject.key));
    }):undefined;
    if(same){standsFor.set(subject.key,same.key);groups.set(same.key,[...(groups.get(same.key)??[same.key]),subject.key]);}
    else{keptSectors.push(subject);groups.set(subject.key,[subject.key]);}
  }
  // A heading that only joins the names of other sectors there is not a sector of its own: guides print one over a page
  // showing several. What was filed under it goes to the nearest of them, and the heading goes with the first.
  for(const heading of keptSectors){
    if(standsFor.has(heading.key)||!/[&,;]/.test(heading.place.name))continue;
    const region=regionOf(areaOf(heading.key));
    const parts=heading.place.name.split(/\s*[&,;]\s*/).filter(Boolean).map(part=>keptSectors.find(other=>other!==heading&&!standsFor.has(other.key)&&sameName(other.place.name)===sameName(part)
      &&(areaOf(other.key)===areaOf(heading.key)||(region!==null&&regionOf(areaOf(other.key))===region))));
    if(parts.length<2||parts.some(part=>!part))continue;
    const targets=[...new Set(parts as typeof keptSectors)],members=groups.get(heading.key)??[heading.key];
    for(const child of subjects.filter(item=>{const up=parentOf.get(item.key);return up&&members.includes(up);})){
      const here=reach(child.key),nearest=here.length?targets.map(target=>({key:target.key,metres:gap(here,reach(target.key))})).sort((a,b)=>a.metres-b.metres||a.key.localeCompare(b.key))[0]:undefined;
      parentOf.set(child.key,nearest&&Number.isFinite(nearest.metres)?nearest.key:targets[0]!.key);
    }
    for(const member of members)standsFor.set(member,targets[0]!.key);
    groups.set(targets[0]!.key,[...(groups.get(targets[0]!.key)??[targets[0]!.key]),...members]);
    groups.delete(heading.key);
    pointsUnder=collectPoints();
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
  gatherLevel('sector','area',key=>resolve(key)!);
  gatherLevel('area','region',key=>resolve(key)!);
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
    return {sourceId:subject.sourceId,subjectId:subject.subjectId,id:subject.key,kind:subject.kind,stage:(STAGED.has(subject.kind)?SOURCE_PLACE_STAGE:null) as SourcePlace['stage'],auto:subject.auto,name,parentId:resolve(parentOf.get(holder)??null),
      position,
      footprint:points.length?outlineAround(points):statedShape??(CONTAINERS.has(subject.kind)&&mentionsPoint(position)?outlineAround([position.coordinates],UNPLACED_OUTLINE_METRES):null),boulderCount:points.length,
      subjects:members.map(key=>({sourceId:byKey.get(key)!.sourceId,subjectId:byKey.get(key)!.subjectId}))};
  }).sort((a,b)=>a.id.localeCompare(b.id));
}
