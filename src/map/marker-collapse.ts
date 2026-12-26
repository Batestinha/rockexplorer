import {footprintAt} from './marker-sizes.js';
import type {HierarchyPlace,MapNodeV1} from './hierarchy.js';
import {administrativeOpenZoom,countryOpenZoom,type AdministrativeAreaRef,type AdministrativeAssignment} from './administrative-areas.js';
import {containerZoomSteps,type ContainerScreen} from './container-zoom.js';

/** Families in the shared collapse pipeline. Named places and gyms retain their own groups; search areas and
 * opportunities each group only with their own family (user, 2026-11-13). Boulders never group inside an opened
 * sector; parking and access belong to the open container and never group. */
export type MarkerFamily='PLACE'|'GYM'|'SEARCH_AREA'|'CANDIDATE';
export const MARKER_FAMILIES:readonly MarkerFamily[]=['PLACE','GYM','SEARCH_AREA','CANDIDATE'];
/** Ring colours of a group marker, matching the markers themselves: green places, teal gyms, slate search areas (the
 * magnifying glass) and amber opportunities (their outline; plans/marker-language.md). */
export const MARKER_FAMILY_COLORS:Readonly<Record<MarkerFamily,string>>={PLACE:'#2f6b3a',GYM:'#0f7f86',SEARCH_AREA:'#334155',CANDIDATE:'#e8930c'};
/** Maximum footprints for administrative fit. Local collisions use the interpolated sizes at each zoom. */
export const MARKER_FOOTPRINT_PIXELS:Readonly<Record<MarkerFamily,number>>={PLACE:44,GYM:44,SEARCH_AREA:44,CANDIDATE:33};
/** Which member is a group's face: a real place before a gym, a gym before discovery context. A candidate is
 * never the face of a group that holds a real place. */
const FACE_PRIORITY:Readonly<Record<MarkerFamily,number>>={PLACE:3,GYM:2,SEARCH_AREA:1,CANDIDATE:0};
const MAX_ZOOM=22;

/** Families that may share a group, as one table. Step 1 (2026-11-12): named places merge with each other
 * (decision 1) and gyms with gyms. A gym stays apart from the natural hierarchy (gyms release, 11-12).
 * User, 2026-11-13: search areas group only with search areas (boulder and cliff searches alike) and opportunities
 * only with opportunities, never with each other or with places; this replaces decision 2. They group in
 * discoveryNodes (same footprints, opening and split rule), so they stay out of this place pass. */
const GROUPS_WITH:Readonly<Record<MarkerFamily,readonly MarkerFamily[]>>={PLACE:['PLACE'],GYM:['GYM'],SEARCH_AREA:['SEARCH_AREA'],CANDIDATE:['CANDIDATE']};
export function groupsWith(a:MarkerFamily,b:MarkerFamily):boolean{return GROUPS_WITH[a].includes(b)&&GROUPS_WITH[b].includes(a);}

export function markerFamily(kind:string):MarkerFamily|null{
  if(kind==='REGION'||kind==='AREA'||kind==='SECTOR')return 'PLACE';
  if(kind==='CLIMBING_FACILITY')return 'GYM';
  if(kind==='SEARCH_AREA')return 'SEARCH_AREA';
  if(kind==='CANDIDATE')return 'CANDIDATE';
  return null;
}

type Point=[number,number];
function mercator(point:Point,zoom:number):Point{
  const size=512*2**zoom,lat=Math.max(-85.05112878,Math.min(85.05112878,point[1]))*Math.PI/180;
  return [(point[0]+180)/360*size,(1-Math.log(Math.tan(lat)+1/Math.cos(lat))/Math.PI)/2*size];
}

/** Connected overlaps: union-find on a pixel grid, independent of feed order and across the date line. */
export function collisionPartitions<T>(items:readonly T[],zoom:number,at:(item:T)=>{point:Point;footprint:number},
  joins:(a:T,b:T)=>boolean=()=>true):T[][]{
  const placed=items.map(item=>{const {point,footprint}=at(item);return {xy:mercator(point,zoom),footprint};});
  const parents=items.map((_,i)=>i),cells=new Map<string,number[]>(),world=512*2**zoom;
  const size=Math.max(1,...placed.map(p=>p.footprint));
  const root=(i:number):number=>{while(parents[i]!==i){parents[i]=parents[parents[i]!]!;i=parents[i]!;}return i;};
  for(let i=0;i<items.length;i++){
    const [x,y]=placed[i]!.xy,row=Math.floor(y/size);
    for(const wrapped of [x-world,x,x+world]){
      const column=Math.floor(wrapped/size);
      for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(const j of cells.get(`${column+dx}:${row+dy}`)??[]){
        const other=placed[j]!,reach=(placed[i]!.footprint+other.footprint)/2,distance=Math.abs(x-other.xy[0]);
        if(Math.min(distance,world-distance)<reach&&Math.abs(y-other.xy[1])<reach&&joins(items[i]!,items[j]!))parents[root(i)]=root(j);
      }
    }
    const key=`${Math.floor(x/size)}:${row}`,cell=cells.get(key)??[];cell.push(i);cells.set(key,cell);
  }
  const groups=new Map<number,T[]>();
  items.forEach((item,i)=>{const key=root(i),group=groups.get(key)??[];group.push(item);groups.set(key,group);});
  return [...groups.values()];
}

type Member={node:MapNodeV1&{kind:'PLACE'};place:HierarchyPlace;family:MarkerFamily};

/** The second pass over the hierarchy's nodes: overlapping markers of every grouping family join one COUNT_GROUP.
 * A group's key comes from its sorted members, and it opens at the first zoom where its members part or one of
 * them opens as a container. Coincident members stay one group at every zoom, for the chooser. */
export function collapseOverlappingNodes(nodes:readonly MapNodeV1[],places:ReadonlyMap<string,HierarchyPlace>,zoom:number):MapNodeV1[]{
  const members:Member[]=[];
  for(const node of nodes){
    if(node.kind!=='PLACE')continue;
    const place=places.get(node.placeId),family=place?markerFamily(place.kind):null;
    if(place&&family&&(family==='PLACE'||family==='GYM'))members.push({node,place,family});
  }
  if(members.length<2)return [...nodes];
  const level=Math.max(0,Math.min(MAX_ZOOM,zoom)),grouped=new Set<string>(),out:MapNodeV1[]=[];
  const at=(z:number)=>(m:Member)=>({point:m.node.point,footprint:footprintAt(z)*(m.place.veryRough?1.52:m.place.sketch?1.12:1)}),joins=(a:Member,b:Member)=>groupsWith(a.family,b.family);
  for(const partition of collisionPartitions(members,level,at(level),joins)){
    if(partition.length<2)continue;
    partition.sort((a,b)=>a.node.key.localeCompare(b.node.key));
    for(const m of partition)grouped.add(m.node.key);
    const origin=partition[0]!.node.point[0];
    const unwrapped=partition.map(m=>[origin+((m.node.point[0]-origin+540)%360)-180,m.node.point[1]] as Point);
    const bounds=partition.map(m=>m.node.bounds);
    const west=Math.min(...unwrapped.map(p=>p[0]),...bounds.map(b=>b[0][0])),east=Math.max(...unwrapped.map(p=>p[0]),...bounds.map(b=>b[1][0]));
    const south=Math.min(...unwrapped.map(p=>p[1]),...bounds.map(b=>b[0][1])),north=Math.max(...unwrapped.map(p=>p[1]),...bounds.map(b=>b[1][1]));
    const longitude=unwrapped.reduce((sum,p)=>sum+p[0],0)/partition.length;
    let split:number|null=null;
    if(unwrapped.some(p=>p[0]!==unwrapped[0]![0]||p[1]!==unwrapped[0]![1]))for(let next=Math.floor(level)+1;next<=MAX_ZOOM;next++){
      if(collisionPartitions(partition,next,at(next),joins).length>1){split=next;break;}
    }
    const opening=partition.map(m=>m.node.nextExpansionZoom).filter((z):z is number=>z!==null&&z>level);
    const candidates=[...(split===null?[]:[split]),...opening];
    const gymsOnly=partition.every(m=>m.family==='GYM');
    out.push({kind:'COUNT_GROUP',
      key:gymsOnly?`gym-group:${partition.map(m=>m.node.placeId).join(':')}`:`group:${partition.map(m=>m.node.key).join(':')}`,
      point:[((longitude+540)%360)-180,unwrapped.reduce((sum,p)=>sum+p[1],0)/partition.length],bounds:[[west,south],[east,north]],
      immediateMemberCount:partition.length,underlyingPlaceCount:partition.reduce((sum,m)=>sum+m.node.underlyingPlaceCount,0),
      children:partition.map(m=>({key:m.node.key,placeId:m.node.placeId,name:m.place.name,kind:m.place.kind,point:m.node.point,
        underlyingPlaceCount:m.node.underlyingPlaceCount,family:m.family})),
      nextExpansionZoom:candidates.length?Math.min(...candidates):null});
  }
  return [...nodes.filter(node=>!grouped.has(node.key)),...out];
}

/** Families that collapse into countries and regions here. Search areas and opportunities collapse in
 * discoveryNodes, with the same opening (administrativeOpening), each into its own marker. */
const ADMINISTRATIVE_FAMILIES:readonly MarkerFamily[]=['PLACE','GYM'];
/** Regions keep at least this many zoom levels of their own after their country opens: Portugal stays one marker
 * until Grande Lisboa's and Setúbal's markers part (about z6.7), and its large regions would otherwise already fit,
 * so Norte or Alentejo would never show as regions. */
export const ADMINISTRATIVE_REGION_BAND_ZOOMS=1;

/** One full-screen fit decision for every family. With a renderer screen, countries and regions open just beyond
 * their complete bounds fitting, and close when they fit again. Legacy callers without dimensions retain their
 * previous thresholds; every live renderer supplies a screen. */
export type AdministrativeOpening={
  /** The area a point collapses into at this zoom, or null when its country and region are both open. */
  collapsedInto(assignment:AdministrativeAssignment|undefined):AdministrativeAreaRef|null;
  /** The zoom at which an area opens. */
  opensAt(area:AdministrativeAreaRef):number;
};
export function administrativeOpening(assignments:Iterable<AdministrativeAssignment|undefined>,zoom:number,
  keepOpen:ReadonlySet<string>=new Set(),screen?:ContainerScreen):AdministrativeOpening{
  const level=Math.max(0,Math.min(MAX_ZOOM,zoom));
  const countries=new Map<string,{area:AdministrativeAreaRef;regions:Map<string,AdministrativeAreaRef>}>();
  for(const assignment of assignments){
    if(!assignment)continue;
    const country=countries.get(assignment.country.id)??{area:assignment.country,regions:new Map<string,AdministrativeAreaRef>()};
    countries.set(assignment.country.id,country);
    if(assignment.region)country.regions.set(assignment.region.id,assignment.region);
  }
  const opens=new Map<string,number>();
  const screenOpenings=new Map<string,number>();
  const fit=(area:AdministrativeAreaRef)=>{
    const [w,s,e,n]=area.openBounds,steps=screen&&containerZoomSteps([[w,s],[e,n]],screen);
    if(steps){screenOpenings.set(area.id,steps.open);opens.set(area.id,steps.open);}
    return steps;
  };
  for(const country of countries.values()){
    if(fit(country.area)){
      for(const region of country.regions.values())fit(region);
      continue;
    }
    const countryOpens=countryOpenZoom(country.area,[...country.regions.values()].map(region=>region.label),MARKER_FOOTPRINT_PIXELS.PLACE);
    opens.set(country.area.id,countryOpens);
    for(const region of country.regions.values())
      opens.set(region.id,Math.max(countryOpens+ADMINISTRATIVE_REGION_BAND_ZOOMS,administrativeOpenZoom(region.openBounds)));
  }
  const closed=(area:AdministrativeAreaRef)=>screenOpenings.has(area.id)?Number(level.toFixed(5))<screenOpenings.get(area.id)!:
    level<(opens.get(area.id)??0)&&!keepOpen.has(area.id);
  return {
    collapsedInto:assignment=>!assignment?null:closed(assignment.country)?assignment.country:assignment.region&&closed(assignment.region)?assignment.region:null,
    opensAt:area=>opens.get(area.id)??0,
  };
}
/** Areas holding a place on an explicit browse path: they stay open, so a selection is never hidden inside its country. */
export function administrativeKeepOpen(places:ReadonlyMap<string,HierarchyPlace>,openContainerIds:readonly string[]=[]):Set<string>{
  const keepOpen=new Set<string>();
  for(const id of openContainerIds){const administrative=places.get(id)?.administrative;
    if(administrative){keepOpen.add(administrative.country.id);if(administrative.region)keepOpen.add(administrative.region.id);}}
  return keepOpen;
}
const unionBounds=(bounds:readonly [Point,Point][]):[Point,Point]=>[[Math.min(...bounds.map(b=>b[0][0])),Math.min(...bounds.map(b=>b[0][1]))],
  [Math.max(...bounds.map(b=>b[1][0])),Math.max(...bounds.map(b=>b[1][1]))]];
const opensNode=(opens:number,level:number)=>Math.min(MAX_ZOOM,Math.ceil(Math.max(opens,level)*100+1)/100);

/** Step 5 (user decision, 2026-11-12): at far zooms nodes collapse into their region, and further out into their
 * country (administrativeOpening). `otherAssignments` are those of the markers other families draw (search areas,
 * opportunities), so places open together with them. Runs before the collision pass. */
export function collapseAdministrativeAreas(nodes:readonly MapNodeV1[],places:ReadonlyMap<string,HierarchyPlace>,zoom:number,
  keepOpen:ReadonlySet<string>=new Set(),otherAssignments:Iterable<AdministrativeAssignment|undefined>=[],screen?:ContainerScreen):MapNodeV1[]{
  const level=Math.max(0,Math.min(MAX_ZOOM,zoom));
  const members:Member[]=[];
  for(const node of nodes){
    if(node.kind!=='PLACE')continue;
    const place=places.get(node.placeId);if(!place?.administrative)continue;
    const family=markerFamily(place.kind)??(place.kind==='BOULDER'?'PLACE':null);
    if(family&&ADMINISTRATIVE_FAMILIES.includes(family))members.push({node,place,family});
  }
  if(!members.length)return [...nodes];
  const opening=administrativeOpening([...places.values()].map(place=>place.administrative).concat([...otherAssignments]),level,keepOpen,screen);
  const areas=new Map<string,{area:AdministrativeAreaRef;members:Member[]}>();
  for(const member of members){
    const area=opening.collapsedInto(member.place.administrative);if(!area)continue;
    const key=member.family==='GYM'?'gym:'+area.id:area.id;
    const entry=areas.get(key)??{area,members:[]};entry.members.push(member);areas.set(key,entry);
  }
  const grouped=new Set<string>(),out:MapNodeV1[]=[];
  for(const [key,entry] of areas){
    for(const member of entry.members)grouped.add(member.node.key);
    const sorted=[...entry.members].sort((a,b)=>a.node.key.localeCompare(b.node.key));
    const [w,s,e,n]=entry.area.openBounds;
    out.push({kind:'COUNT_GROUP',key:`area:${key}`,point:entry.area.label,bounds:[[w,s],[e,n]],
      immediateMemberCount:sorted.length,underlyingPlaceCount:sorted.reduce((sum,m)=>sum+m.node.underlyingPlaceCount,0),
      children:sorted.map(m=>({key:m.node.key,placeId:m.node.placeId,name:m.place.name,kind:m.place.kind,point:m.node.point,
        underlyingPlaceCount:m.node.underlyingPlaceCount,family:m.family})),
      nextExpansionZoom:screen?opening.opensAt(entry.area):opensNode(opening.opensAt(entry.area),level),
      area:{id:entry.area.id,level:entry.area.level,name:entry.area.name}});
  }
  return grouped.size?[...nodes.filter(node=>!grouped.has(node.key)),...out]:[...nodes];
}

/**
 * Search areas and opportunities (user, 2026-11-13): they group exactly like every other marker, but each family only
 * with itself. At far zooms each collapses into its country or region (the same administrativeOpening as places) as
 * its own marker beside the area's place group: search areas to the left, opportunities to the right
 * (DISCOVERY_SLOT_PIXELS). Closer in, markers of one family that overlap at their drawn size join a group that splits
 * at the zoom where they part. An item may stand for several records (`weight`, a server aggregate); such an item is
 * always a group.
 */
export type DiscoveryFamily='SEARCH_AREA'|'CANDIDATE';
export type DiscoveryItem={key:string;family:DiscoveryFamily;point:Point;weight:number;bounds?:[Point,Point]|undefined;
  /** A server cell must open before it can be selected, even when it contains only one record. */
  aggregate?:boolean|undefined;
  administrative?:AdministrativeAssignment|undefined};
export type DiscoveryNode={key:string;family:DiscoveryFamily;kind:'SINGLE'|'GROUP';point:Point;
  /** Screen offset from `point` in CSS pixels: an area's discovery markers sit beside its place group. */
  offset:[number,number];count:number;bounds:[Point,Point];
  /** The items it holds (all of them for a group made from individual records; a single holds itself). */
  itemKeys:string[];nextExpansionZoom:number|null;area?:{id:string;level:0|1;name:string}|undefined};
export const DISCOVERY_SLOT_PIXELS=38;
const DISCOVERY_SLOTS:Readonly<Record<DiscoveryFamily,number>>={SEARCH_AREA:-1,CANDIDATE:1};
/** A short stable key for a group of many members. */
function digest(text:string):string{let a=0x811c9dc5,b=0x01000193;for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);a=Math.imul(a^c,16777619);b=Math.imul(b^c,2246822519);}
  return (a>>>0).toString(36)+(b>>>0).toString(36);}
// A chain of neighbouring leads must not swallow a whole coastline. Use
// stable seeds, with a bounded catchment that tightens as we zoom in.
function overviewPartitions(items:readonly DiscoveryItem[],zoom:number) {
  const reach=40+Math.max(0,Math.min(1,(13-zoom)/3))*38
  const world=512*2**zoom
  const seeds:{x:number;y:number;items:DiscoveryItem[]}[]=[]
  for(const item of [...items].sort((a,b)=>a.key.localeCompare(b.key))){
    const [x,y]=mercator(item.point,zoom)
    let nearest:typeof seeds[number]|undefined, best=reach**2
    for(const seed of seeds){
      const dx=Math.abs(seed.x-x)
      const distance=Math.min(dx,world-dx)**2+(seed.y-y)**2
      if(distance<best){nearest=seed;best=distance}
    }
    if(nearest)nearest.items.push(item)
    else seeds.push({x,y,items:[item]})
  }
  return seeds.map(seed=>seed.items)
}

export function discoveryNodes(items:readonly DiscoveryItem[],zoom:number,options:{
  /** The filtered, capped lead feed on the overview map. */
  leadOverview?:boolean;
  /** Assignments of the other markers on the map (the places), so every family opens at the same zoom. */
  otherAssignments?:Iterable<AdministrativeAssignment|undefined>;keepOpen?:ReadonlySet<string>;
  /** Whole-area totals (`${areaId}|${family}`), when the items hold only part of an area (a server summary). */
  areaTotals?:ReadonlyMap<string,number>;
  screen?:ContainerScreen|undefined;
}={}):DiscoveryNode[]{
  const level=Math.max(0,Math.min(MAX_ZOOM,zoom));
  const opening=administrativeOpening([...items.map(item=>item.administrative),...(options.otherAssignments??[])],level,options.keepOpen,options.screen);
  const areas=new Map<string,{area:AdministrativeAreaRef;family:DiscoveryFamily;items:DiscoveryItem[]}>(),loose:DiscoveryItem[]=[];
  for(const item of items){
    const area=opening.collapsedInto(item.administrative);
    if(!area){loose.push(item);continue;}
    const key=`${area.id}|${item.family}`,entry=areas.get(key)??{area,family:item.family,items:[]};entry.items.push(item);areas.set(key,entry);
  }
  const bounds=(item:DiscoveryItem):[Point,Point]=>item.bounds??[[...item.point],[...item.point]];
  const out:DiscoveryNode[]=[];
  for(const [key,entry] of areas){const [w,s,e,n]=entry.area.openBounds;out.push({key:`area:${key}`,family:entry.family,kind:'GROUP',point:entry.area.label,
    offset:[DISCOVERY_SLOTS[entry.family]*DISCOVERY_SLOT_PIXELS,0],
    count:options.areaTotals?.get(key)??entry.items.reduce((sum,item)=>sum+item.weight,0),bounds:[[w,s],[e,n]],
    itemKeys:entry.items.map(item=>item.key).sort(),nextExpansionZoom:options.screen?opening.opensAt(entry.area):opensNode(opening.opensAt(entry.area),level),
    area:{id:entry.area.id,level:entry.area.level,name:entry.area.name}});}

  const at=(z:number)=>(item:DiscoveryItem)=>({point:item.point,footprint:footprintAt(z,item.family==='CANDIDATE',item.weight>1||!!item.aggregate)}),joins=(a:DiscoveryItem,b:DiscoveryItem)=>groupsWith(a.family,b.family);
  const parts=(list:DiscoveryItem[],z:number)=>options.leadOverview&&z<13&&list.every(item=>item.family==='CANDIDATE')
    ?overviewPartitions(list,z):collisionPartitions(list,z,at(z),joins)
  for(const partition of parts(loose,level)){
    partition.sort((a,b)=>a.key.localeCompare(b.key));
    const first=partition[0]!,weight=partition.reduce((sum,item)=>sum+item.weight,0);
    if(partition.length===1&&first.weight<=1&&!first.aggregate){out.push({key:first.key,family:first.family,kind:'SINGLE',point:first.point,offset:[0,0],count:1,
      bounds:bounds(first),itemKeys:[first.key],nextExpansionZoom:null});continue;}
    const origin=first.point[0];
    const unwrapped=partition.map(item=>[origin+((item.point[0]-origin+540)%360)-180,item.point[1]] as Point);
    const longitude=unwrapped.reduce((sum,p,i)=>sum+p[0]*partition[i]!.weight,0)/weight;
    const latitude=unwrapped.reduce((sum,p,i)=>sum+p[1]*partition[i]!.weight,0)/weight;
    let split:number|null=null;
    if(partition.length>1&&unwrapped.some(p=>p[0]!==unwrapped[0]![0]||p[1]!==unwrapped[0]![1]))for(let next=Math.floor(level)+1;next<=MAX_ZOOM;next++){
      if(parts(partition,next).length>1){split=next;break;}
    }
    // An aggregate always has more to show one zoom closer: the server's cells shrink with the zoom.
    if(split===null&&level<MAX_ZOOM&&partition.some(item=>item.weight>1||item.aggregate))split=Math.min(MAX_ZOOM,Math.floor(level)+1);
    const keys=partition.map(item=>item.key);
    out.push({key:`group:${first.family}:${keys.length>8?digest(keys.join(':')):keys.join(':')}`,family:first.family,kind:'GROUP',
      point:[((longitude+540)%360)-180,latitude],offset:[0,0],count:weight,bounds:unionBounds(partition.map(bounds)),itemKeys:keys,nextExpansionZoom:split});
  }
  return out.sort((a,b)=>a.key.localeCompare(b.key));
}

/** Members per family, in the fixed family order, for a group marker's ring. */
export function groupComposition(node:MapNodeV1):Record<MarkerFamily,number>{
  const counts={PLACE:0,GYM:0,SEARCH_AREA:0,CANDIDATE:0} as Record<MarkerFamily,number>;
  for(const child of node.children)counts[child.family??markerFamily(child.kind)??'PLACE']++;
  return counts;
}
/** The member a group shows by name: the most important family, then the most places, then the key. */
export function groupFace(node:MapNodeV1):MapNodeV1['children'][number]|undefined{
  const family=(child:MapNodeV1['children'][number])=>child.family??markerFamily(child.kind)??'PLACE';
  return [...node.children].sort((a,b)=>FACE_PRIORITY[family(b)]-FACE_PRIORITY[family(a)]||
    b.underlyingPlaceCount-a.underlyingPlaceCount||a.key.localeCompare(b.key))[0];
}
