import type {HierarchyPlace,MapNodeV1} from './hierarchy.js';

/** The marker families that share one on-screen grouping (plans/marker-collapse-pipeline.md, user decisions of
 * 2026-11-12): named natural places merge with each other, and gyms, search areas and detector candidates share
 * groups with them. Boulders keep the tap chooser until the user decides otherwise; parkings and access never
 * group (they belong to an open container and hide instead). */
export type MarkerFamily='PLACE'|'GYM'|'SEARCH_AREA'|'CANDIDATE';
export const MARKER_FAMILIES:readonly MarkerFamily[]=['PLACE','GYM','SEARCH_AREA','CANDIDATE'];
/** Ring colours of a group marker: green places, teal gyms, orange discovery. */
export const MARKER_FAMILY_COLORS:Readonly<Record<MarkerFamily,string>>={PLACE:'#2f6b3a',GYM:'#0f7f86',SEARCH_AREA:'#c46a1b',CANDIDATE:'#e39a2d'};
/** A marker's on-screen size in CSS pixels: two markers group when their footprints overlap. */
export const MARKER_FOOTPRINT_PIXELS:Readonly<Record<MarkerFamily,number>>={PLACE:44,GYM:64,SEARCH_AREA:44,CANDIDATE:44};
/** Which member is a group's face: a real place before a gym, a gym before discovery context. A candidate is
 * never the face of a group that holds a real place. */
const FACE_PRIORITY:Readonly<Record<MarkerFamily,number>>={PLACE:3,GYM:2,SEARCH_AREA:1,CANDIDATE:0};
const MAX_ZOOM=22;

/** Families that may share a group, as one table. Step 1 (2026-11-12): named places merge with each other
 * (decision 1) and gyms with gyms. A gym stays apart from the natural hierarchy (gyms release, 11-12), and search
 * areas and candidates join in step 2, when Rockdev hands them to this pass instead of drawing them itself;
 * until then grouping them here would show them twice. */
const GROUPS_WITH:Readonly<Record<MarkerFamily,readonly MarkerFamily[]>>={PLACE:['PLACE'],GYM:['GYM'],SEARCH_AREA:[],CANDIDATE:[]};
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
    if(place&&family)members.push({node,place,family});
  }
  if(members.length<2)return [...nodes];
  const level=Math.max(0,Math.min(MAX_ZOOM,zoom)),grouped=new Set<string>(),out:MapNodeV1[]=[];
  const at=(m:Member)=>({point:m.node.point,footprint:MARKER_FOOTPRINT_PIXELS[m.family]}),joins=(a:Member,b:Member)=>groupsWith(a.family,b.family);
  for(const partition of collisionPartitions(members,level,at,joins)){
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
      if(collisionPartitions(partition,next,at,joins).length>1){split=next;break;}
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
