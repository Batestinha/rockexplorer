/** The one tree of places from guidebook sources. It is built once, from the reviewed facts, and
 * every application reads the result, so they cannot disagree about what exists, what it is called,
 * what it belongs to, where it is or how it is drawn. Applications add their own layers on top. */
import {sourceSubjectPlace,type SourceSubjectFact} from './source-subject.js';

export interface SourcePlaceRef {sourceId:string;subjectId:string}
export interface SourceSubjectFacts extends SourcePlaceRef {facts:readonly SourceSubjectFact[];
  /** Organizational context a caller made up (never source evidence): it is never merged by name with anything. */
  auto?:boolean}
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
  /** Its position is only roughly known, so a person should not walk to it expecting to find it there. */
  approximate:boolean;
  /** Its position is only the arrangement of a guide's sketch around an anchor: the drawing is right, the scale and direction are guesses. */
  sketch:boolean;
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
/** A position good to within this is trusted to shape a place. Rougher ones say which place, not where in it. */
export const TRUSTED_POSITION_METRES=100;
const BORDER_GRID_CELLS=320;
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

const inRing=(ring:readonly number[][],x:number,y:number)=>{let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){const a=ring[i]!,b=ring[j]!;
    if((a[1]!>y)!==(b[1]!>y)&&x<(b[0]!-a[0]!)*(y-a[1]!)/(b[1]!-a[1]!)+a[0]!)inside=!inside;}
  return inside;};
const ringOf=(place:SourcePlace)=>(place.footprint as SourcePlacePolygon|null)?.coordinates?.[0]??[];
const boxOf=(ring:readonly number[][])=>[Math.min(...ring.map(p=>p[0]!)),Math.min(...ring.map(p=>p[1]!)),Math.max(...ring.map(p=>p[0]!)),Math.max(...ring.map(p=>p[1]!))] as const;
const boxesMeet=(a:readonly number[],b:readonly number[])=>a[0]!<=b[2]!&&b[0]!<=a[2]!&&a[1]!<=b[3]!&&b[1]!<=a[3]!;
function simplified(ring:readonly [number,number][],tolerance:number):[number,number][]{
  if(ring.length<4)return [...ring];
  const keep=new Array(ring.length).fill(false);keep[0]=keep[ring.length-1]=true;
  const stack:[number,number][]=[[0,ring.length-1]];
  while(stack.length){const [from,to]=stack.pop()!,a=ring[from]!,b=ring[to]!,length=Math.hypot(b[0]-a[0],b[1]-a[1])||1;let worst=-1,at=-1;
    for(let i=from+1;i<to;i++){const p=ring[i]!,d=Math.abs((b[0]-a[0])*(a[1]-p[1])-(a[0]-p[0])*(b[1]-a[1]))/length;if(d>worst){worst=d;at=i;}}
    if(worst>tolerance){keep[at]=true;stack.push([from,at],[at,to]);}}
  return ring.filter((_,i)=>keep[i]);
}
const crosses=(ring:readonly [number,number][])=>{
  const side=(a:number[],b:number[],c:number[])=>Math.sign((b[0]!-a[0]!)*(c[1]!-a[1]!)-(b[1]!-a[1]!)*(c[0]!-a[0]!));
  for(let i=0;i<ring.length-1;i++)for(let j=i+2;j<ring.length-1;j++){if(i===0&&j===ring.length-2)continue;
    const a=ring[i]!,b=ring[i+1]!,c=ring[j]!,d=ring[j+1]!;
    if(side(a,b,c)!==side(a,b,d)&&side(c,d,a)!==side(c,d,b))return true;}
  return false;};
/** Places a source states never merge, so where their outlines overlap the outlines give way: the ground goes to whichever
 * has the nearest boulder. Only the drawing changes, never what belongs to what, and an outline with no neighbour stays as it is. */
function giveWayAtBorders(places:SourcePlace[],points:ReadonlyMap<string,readonly [number,number][]>){
  const shapes=places.filter(place=>ringOf(place).length>3&&(points.get(place.id)?.length??0)>0).map(place=>({place,ring:ringOf(place),box:boxOf(ringOf(place))}));
  const seen=new Set<number>();
  for(let start=0;start<shapes.length;start++){
    if(seen.has(start))continue;
    const cluster=[start],pending=[start];seen.add(start);
    while(pending.length){const a=shapes[pending.pop()!]!;
      shapes.forEach((b,index)=>{if(!seen.has(index)&&boxesMeet(a.box,b.box)&&(a.ring.some(p=>inRing(b.ring,p[0]!,p[1]!))||b.ring.some(p=>inRing(a.ring,p[0]!,p[1]!)))){seen.add(index);cluster.push(index);pending.push(index);}});}
    if(cluster.length<2)continue;
    const members=cluster.map(index=>shapes[index]!),west=Math.min(...members.map(m=>m.box[0])),south=Math.min(...members.map(m=>m.box[1])),east=Math.max(...members.map(m=>m.box[2])),north=Math.max(...members.map(m=>m.box[3]));
    const lat=(south+north)/2,mx=111_320*Math.cos(lat*Math.PI/180),my=110_540,span=Math.max((east-west)*mx,(north-south)*my),cell=Math.max(1,span/BORDER_GRID_CELLS);
    const columns=Math.ceil((east-west)*mx/cell)+3,rows=Math.ceil((north-south)*my/cell)+3,owner=new Int32Array(columns*rows).fill(-1);
    for(let row=0;row<rows;row++)for(let column=0;column<columns;column++){
      const x=west+(column-1)*cell/mx,y=south+(row-1)*cell/my;let best=-1,bestMetres=Infinity;
      members.forEach((m,index)=>{if(x<m.box[0]||x>m.box[2]||y<m.box[1]||y>m.box[3]||!inRing(m.ring,x,y))return;
        for(const p of points.get(m.place.id)!){const metres=Math.hypot((p[0]-x)*mx,(p[1]-y)*my);if(metres<bestMetres){bestMetres=metres;best=index;}}});
      owner[row*columns+column]=best;}
    members.forEach((m,index)=>{
      // The largest piece it keeps, traced around its edge.
      const label=new Int32Array(columns*rows).fill(0);let next=0,largest=0,largestSize=0;
      for(let at=0;at<owner.length;at++)if(owner[at]===index&&!label[at]){next++;let size=0;const todo=[at];label[at]=next;
        while(todo.length){const here=todo.pop()!,r=Math.floor(here/columns),c=here%columns;size++;
          for(const [dr,dc] of [[1,0],[-1,0],[0,1],[0,-1]] as const){const nr=r+dr,nc=c+dc,there=nr*columns+nc;if(nr>=0&&nr<rows&&nc>=0&&nc<columns&&owner[there]===index&&!label[there]){label[there]=next;todo.push(there);}}}
        if(size>largestSize){largestSize=size;largest=next;}}
      if(!largest)return;
      const inside=(r:number,c:number)=>r>=0&&r<rows&&c>=0&&c<columns&&label[r*columns+c]===largest;
      // Every cell side with outside beyond it, each pointing so the piece lies on its left, then followed round from the lowest corner.
      const leaving=new Map<number,number[]>(),key=(r:number,c:number)=>r*(columns+2)+c;
      const addSide=(r1:number,c1:number,r2:number,c2:number)=>{const from=key(r1,c1);leaving.set(from,[...(leaving.get(from)??[]),key(r2,c2)]);};
      let lowest=Infinity;
      for(let r=0;r<rows;r++)for(let c=0;c<columns;c++){if(!inside(r,c))continue;
        if(!inside(r-1,c)){addSide(r,c,r,c+1);lowest=Math.min(lowest,key(r,c));}
        if(!inside(r,c+1))addSide(r,c+1,r+1,c+1);
        if(!inside(r+1,c))addSide(r+1,c+1,r+1,c);
        if(!inside(r,c-1))addSide(r+1,c,r,c);}
      const corners:[number,number][]=[];let at=lowest,previous=lowest-1;
      do{corners.push([Math.floor(at/(columns+2)),at%(columns+2)]);
        const options=leaving.get(at)??[];if(!options.length)break;
        // Where two corners touch, keep turning left so the walk stays on one piece's edge.
        const heading=[Math.floor(at/(columns+2))-Math.floor(previous/(columns+2)),at%(columns+2)-previous%(columns+2)];
        const chosen=options.length===1?options[0]!:options.slice().sort((a,b)=>{const turn=(t:number)=>{const dr=Math.floor(t/(columns+2))-Math.floor(at/(columns+2)),dc=t%(columns+2)-at%(columns+2);return heading[1]!*dr-heading[0]!*dc;};return turn(b)-turn(a);})[0]!;
        leaving.set(at,options.filter(o=>o!==chosen));previous=at;at=chosen;
      }while(at!==lowest&&corners.length<columns*rows*4);
      const walked=corners.map(([r,c])=>[west+(c-1.5)*cell/mx,south+(r-1.5)*cell/my] as [number,number]);walked.push(walked[0]!);
      // A loop has no ends to simplify between, so it is cut at its far side.
      const far=walked.reduce((best,p,i)=>Math.hypot(p[0]-walked[0]![0],p[1]-walked[0]![1])>Math.hypot(walked[best]![0]-walked[0]![0],walked[best]![1]-walked[0]![1])?i:best,0);
      const ring=[...simplified(walked.slice(0,far+1),cell*1.5/mx).slice(0,-1),...simplified(walked.slice(far),cell*1.5/mx)].map(p=>[Number(p[0].toFixed(8)),Number(p[1].toFixed(8))] as [number,number]);
      if(ring.length<4||crosses(ring))return;
      m.place.footprint={type:'Polygon',coordinates:[ring]};
      // A marker always sits inside its own outline: at the middle if that is still its own ground, otherwise at its nearest boulder there.
      const middle=m.place.position?.coordinates;
      if(middle&&!inRing(ring,middle[0],middle[1])){
        const own=points.get(m.place.id)!.filter(p=>inRing(ring,p[0],p[1])).sort((a,b)=>Math.hypot(a[0]-middle[0],a[1]-middle[1])-Math.hypot(b[0]-middle[0],b[1]-middle[1]))[0];
        if(own)m.place.position={type:'Point',coordinates:own};else m.place.footprint={type:'Polygon',coordinates:[m.ring as [number,number][]]};
      }
    });
  }
}

/** Builds the tree. The result depends only on the facts, never on what was read before or in which order subjects are given. */
export function sourcePlaceTree(input:readonly SourceSubjectFacts[],options:{autoNames?:ReadonlyMap<string,string>}={}):SourcePlace[]{
  const subjects=input.flatMap(subject=>{const place=sourceSubjectPlace(subject.facts);
    if(!place.subjectKind)return [];
    const first=Math.min(...subject.facts.map(fact=>fact.sequence));
    return [{sourceId:subject.sourceId,subjectId:subject.subjectId,key:sourcePlaceId(subject),first,place,kind:place.subjectKind as string,auto:subject.auto===true}];
  }).sort((a,b)=>a.first-b.first||a.key.localeCompare(b.key));
  const byKey=new Map(subjects.map(subject=>[subject.key,subject]));
  const statedParent=(subject:typeof subjects[number])=>subject.place.parentId?byKey.get(`${subject.sourceId}:${subject.place.parentId}`):undefined;

  // Source headings can nest or skip levels. Only the immediate canonical
  // level is a parent; missing levels are completed below without new evidence.
  const parentOf=new Map<string,string|null>();
  for(const subject of subjects){
    let up=statedParent(subject);
    if(subject.kind==='region')up=undefined;
    else if(subject.kind==='area'||subject.kind==='sector'){
      const allowed=subject.kind==='area'?['region']:['area','region'];
      const seen=new Set([subject.key]);
      while(up&&!allowed.includes(up.kind)){
        if(seen.has(up.key)){up=undefined;break;}seen.add(up.key);up=statedParent(up);
      }
    }
    parentOf.set(subject.key,up?up.key:null);
  }

  const centreOf=(points:readonly [number,number][]):[number,number]=>[points.reduce((sum,p)=>sum+p[0],0)/points.length,points.reduce((sum,p)=>sum+p[1],0)/points.length];
  const collectPoints=(trustedOnly=false)=>{
    const under=new Map<string,[number,number][]>();
    for(const subject of subjects)if(subject.kind==='boulder'&&mentionsPoint(subject.place.position)&&(!trustedOnly||!subject.place.positionSketch)){
      let at=parentOf.get(subject.key)??null;
      for(let hops=0;at&&hops<MAX_HOPS;hops++){under.set(at,[...(under.get(at)??[]),subject.place.position.coordinates]);at=parentOf.get(at)??null;}
    }
    return under;
  };
  let pointsUnder=collectPoints(),decided=collectPoints(true);
  // Where a subject's boulders are decides whether two sources mean one place, and what is nearest. A sketch's
  // arrangement around an anchor says nothing about nearness, so only positions the source fixes decide.
  const ownPoint=(key:string)=>{const place=byKey.get(key)?.place;return place&&mentionsPoint(place.position)&&!(place.subjectKind==='boulder'&&place.positionSketch)?place.position.coordinates:null;};
  const whereIs=(key:string)=>{const points=decided.get(key);
    if(points?.length)return centreOf(points);
    return ownPoint(key);};
  const reach=(key:string):[number,number][]=>{const points=decided.get(key);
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
    pointsUnder=collectPoints();decided=collectPoints(true);
  };
  gatherLevel('boulder','sector',key=>key);

  // Regions first, because an area's own place does not depend on which region it joined.
  const standsFor=new Map<string,string>(),groups=new Map<string,string[]>();
  for(const kind of ['region','area'] as const){
    const kept:typeof subjects=[];
    for(const subject of subjects.filter(item=>item.kind===kind&&!item.auto)){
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
  const holdsBoulders=(key:string)=>(groups.get(key)??[key]).some(member=>decided.get(member)?.length);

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
    pointsUnder=collectPoints();decided=collectPoints(true);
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

  // Markers and outlines come from every boulder of every subject that became one place, and where a place
  // has boulders located well, only from those: a rough one must not stretch it across its neighbours.
  pointsUnder=collectPoints();decided=collectPoints(true);
  const trustedOf=new Map<string,[number,number][]>();
  for(const subject of subjects)if(subject.kind==='boulder'&&mentionsPoint(subject.place.position)&&!subject.place.positionSketch&&(subject.place.positionMetres??Infinity)<=TRUSTED_POSITION_METRES){
    let at=parentOf.get(subject.key)??null;
    for(let hops=0;at&&hops<MAX_HOPS;hops++){const target=resolve(at)!;trustedOf.set(target,[...(trustedOf.get(target)??[]),subject.place.position.coordinates]);at=parentOf.get(at)??null;}
  }
  const pointsOf=new Map<string,[number,number][]>();
  for(const [key,points] of pointsUnder){const target=resolve(key)!;pointsOf.set(target,[...(pointsOf.get(target)??[]),...points]);}
  const result:SourcePlace[]=subjects.filter(subject=>!standsFor.has(subject.key)).map(subject=>{
    const every=CONTAINERS.has(subject.kind)?pointsOf.get(subject.key)??[]:[];
    const trusted=trustedOf.get(subject.key)??[],points=trusted.length?trusted:every;
    const own=subject.place.position,members=groups.get(subject.key)??[subject.key];
    const stated=members.map(key=>byKey.get(key)!.place).find(place=>mentionsPoint(place.position)) ;
    const statedShape=members.map(key=>byKey.get(key)!.place.footprint).find(shape=>(shape as SourcePlacePolygon|null)?.type==='Polygon'&&closedRing((shape as SourcePlacePolygon).coordinates?.[0]??[]))??null;
    const position:SourcePlacePoint|null=points.length?{type:'Point',coordinates:centreOf(points)}:mentionsPoint(own)?own:mentionsPoint(stated?.position)?stated.position:null;
    // The subject holding the boulders says where the place belongs, and a printed heading in capitals gives way to a written name.
    const holder=members.find(key=>pointsUnder.get(key)?.length)??subject.key;
    const name=members.map(key=>byKey.get(key)!.place.name).find(text=>!shout(text))??subject.place.name;
    return {sourceId:subject.sourceId,subjectId:subject.subjectId,id:subject.key,kind:subject.kind,stage:(STAGED.has(subject.kind)?SOURCE_PLACE_STAGE:null) as SourcePlace['stage'],auto:subject.auto,name,parentId:resolve(parentOf.get(holder)??null),
      position,
      footprint:points.length?outlineAround(points):statedShape??(CONTAINERS.has(subject.kind)&&mentionsPoint(position)?outlineAround([position.coordinates],UNPLACED_OUTLINE_METRES):null),boulderCount:every.length,
      approximate:subject.kind==='boulder'?subject.place.positionSketch||(subject.place.positionMetres??Infinity)>TRUSTED_POSITION_METRES:CONTAINERS.has(subject.kind)&&every.length>0&&!trusted.length,
      sketch:subject.kind==='boulder'?subject.place.positionSketch:CONTAINERS.has(subject.kind)&&every.length>0&&!trusted.length&&members.every(key=>!decided.get(key)?.length),
      subjects:members.map(key=>({sourceId:byKey.get(key)!.sourceId,subjectId:byKey.get(key)!.subjectId}))};
  }).sort((a,b)=>a.id.localeCompare(b.id));
  const shaped=new Map(result.filter(place=>place.boulderCount>0).map(place=>[place.id,trustedOf.get(place.id)?.length?trustedOf.get(place.id)!:pointsOf.get(place.id)??[]]));
  giveWayAtBorders(result.filter(place=>place.kind==='sector'&&shaped.has(place.id)),shaped);
  giveWayAtBorders(result.filter(place=>place.kind==='area'&&shaped.has(place.id)),shaped);
  return result;
}
