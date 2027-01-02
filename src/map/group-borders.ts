import type {FilterSpecification,FillLayerSpecification} from 'maplibre-gl';
import type {HierarchyPlace} from './hierarchy.js';

/** The border of a sector, an area or a region is what its members cover: rocks make a sector's, sectors an area's,
 * areas a region's (user, 2027-01-01). It is computed here for display and nowhere else: it is never stored, never
 * record geography, and nothing but the map reads it. A container's own stored point or outline is not an input.
 *
 * This is the owner's decision, not an engineering choice: automatic only (no drawn or stored outline is shown for
 * these three kinds), every rock with a position of its own counts, a soft tint with no line, a shape that hugs
 * the group. Showing stored outlines again, or adding a line, needs the owner. */
export type GroupKind='REGION'|'AREA'|'SECTOR';
export type GroupBorder=GeoJSON.Polygon|GeoJSON.MultiPolygon;
type XY=[number,number];
type Ring=XY[];

/** How far, in metres, a border stands off its members. */
export const GROUP_BORDER_MARGINS:Readonly<Record<GroupKind,number>>=Object.freeze({SECTOR:12,AREA:25,REGION:60});
const isGroup=(kind:string):kind is GroupKind=>kind==='REGION'||kind==='AREA'||kind==='SECTOR';
const isRock=(kind:string)=>kind==='BOULDER'||kind==='CLIFF';
const LINK_WIDTH=.18,NEAR_LINK=2,NEAR_LINKS_EACH=5,OUTLINE_POINTS=28,MAX_POINTS=1400,GRID=300;
/** The wash does not end at the border: it thins out across it, in steps this far (in margins) outside and inside. */
export const GROUP_BORDER_FADE:readonly number[]=Object.freeze([.45,.15,-.15,-.45]);

const distance=(a:XY,b:XY)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const signedArea=(ring:Ring)=>{let sum=0;for(let i=0;i+1<ring.length;i++)sum+=ring[i]![0]*ring[i+1]![1]-ring[i+1]![0]*ring[i]![1];return sum/2;};
type Band={a:XY;b:XY;r:number};

/** The outline of everything within each band's width of its line, read off a grid of distances. Counter-clockwise
 * outer rings, largest first; what the bands enclose is ground too, so there are no holes. */
function outline(bands:readonly Band[],fills:readonly [XY,XY,XY][],margin:number,levels:readonly number[]):Ring[][]{
  if(!bands.length)return levels.map(()=>[]);
  const widest=Math.max(0,...levels),deepest=Math.max(0,...levels.map(level=>-level));
  let west=Infinity,south=Infinity,east=-Infinity,north=-Infinity;
  for(const {a,b,r} of bands){west=Math.min(west,a[0]-r,b[0]-r);south=Math.min(south,a[1]-r,b[1]-r);east=Math.max(east,a[0]+r,b[0]+r);north=Math.max(north,a[1]+r,b[1]+r);}
  // Fine enough for the margin; a region tens of kilometres wide gets a coarser grid and bands no thinner than it.
  const cell=Math.max(margin/3,Math.max(east-west,north-south)/GRID),least=.75*cell,pad=widest+3*cell;
  const x0=west-least-pad,y0=south-least-pad,nx=Math.ceil((east-west+2*(least+pad))/cell)+1,ny=Math.ceil((north-south+2*(least+pad))/cell)+1;
  const far=widest+2*cell,field=new Float64Array(nx*ny).fill(far);
  for(const {a,b,r:given} of bands){
    const r=Math.max(given,least),reach=r+widest+2*cell,dx=b[0]-a[0],dy=b[1]-a[1],length2=dx*dx+dy*dy;
    const i0=Math.max(0,Math.floor((Math.min(a[0],b[0])-reach-x0)/cell)),i1=Math.min(nx-1,Math.ceil((Math.max(a[0],b[0])+reach-x0)/cell));
    const j0=Math.max(0,Math.floor((Math.min(a[1],b[1])-reach-y0)/cell)),j1=Math.min(ny-1,Math.ceil((Math.max(a[1],b[1])+reach-y0)/cell));
    for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
      const x=x0+i*cell,y=y0+j*cell,t=length2?Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/length2)):0;
      const d=Math.hypot(x-a[0]-t*dx,y-a[1]-t*dy)-r;
      if(d<field[j*nx+i]!)field[j*nx+i]=d;
    }
  }
  const deep=deepest+cell;
  for(const [a,b,c] of fills){
    const i0=Math.max(0,Math.floor((Math.min(a[0],b[0],c[0])-x0)/cell)),i1=Math.min(nx-1,Math.ceil((Math.max(a[0],b[0],c[0])-x0)/cell));
    const j0=Math.max(0,Math.floor((Math.min(a[1],b[1],c[1])-y0)/cell)),j1=Math.min(ny-1,Math.ceil((Math.max(a[1],b[1],c[1])-y0)/cell));
    const side=(p:XY,q:XY,x:number,y:number)=>(q[0]-p[0])*(y-p[1])-(q[1]-p[1])*(x-p[0]);
    for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
      const x=x0+i*cell,y=y0+j*cell,u=side(a,b,x,y),v=side(b,c,x,y),w=side(c,a,x,y);
      if((u>=0&&v>=0&&w>=0||u<=0&&v<=0&&w<=0)&&field[j*nx+i]!>-deep)field[j*nx+i]=-deep;
    }
  }
  // Round the kinks where two bands meet: one pass of a 3 by 3 weighted mean over the distances.
  const smooth=new Float64Array(field);
  for(let j=1;j+1<ny;j++)for(let i=1;i+1<nx;i++){const k=j*nx+i;
    smooth[k]=(4*field[k]!+2*(field[k-1]!+field[k+1]!+field[k-nx]!+field[k+nx]!)+field[k-nx-1]!+field[k-nx+1]!+field[k+nx-1]!+field[k+nx+1]!)/16;}
  // Marching squares. A crossing is named by the grid edge it lies on: 2·node for the edge to the east of a node,
  // 2·node+1 for the edge to its north. Every piece runs with the ground on its left.
  return levels.map(level=>{
    const value=(k:number)=>smooth[k]!-level,next=new Map<number,number>(),inside=(i:number,j:number)=>value(j*nx+i)<0;
    for(let j=0;j+1<ny;j++)for(let i=0;i+1<nx;i++){
      const kind=(inside(i,j)?1:0)|(inside(i+1,j)?2:0)|(inside(i+1,j+1)?4:0)|(inside(i,j+1)?8:0);
      if(kind===0||kind===15)continue;
      const B=2*(j*nx+i),R=2*(j*nx+i+1)+1,T=2*((j+1)*nx+i),L=2*(j*nx+i)+1;
      const middle=()=>value(j*nx+i)+value(j*nx+i+1)+value((j+1)*nx+i+1)+value((j+1)*nx+i)<0;
      const pieces:[number,number][]=kind===1?[[B,L]]:kind===2?[[R,B]]:kind===3?[[R,L]]:kind===4?[[T,R]]:kind===5?(middle()?[[B,R],[T,L]]:[[B,L],[T,R]]):
        kind===6?[[T,B]]:kind===7?[[T,L]]:kind===8?[[L,T]]:kind===9?[[B,T]]:kind===10?(middle()?[[L,B],[R,T]]:[[R,B],[L,T]]):
        kind===11?[[R,T]]:kind===12?[[L,R]]:kind===13?[[B,R]]:[[L,B]];
      for(const [from,to] of pieces)next.set(from,to);
    }
    const at=(edge:number):XY=>{
      const node=edge>>1,i=node%nx,j=(node-i)/nx,north=edge&1,f=value(node),g=value(north?node+nx:node+1),t=f/(f-g);
      return north?[x0+i*cell,y0+(j+t)*cell]:[x0+(i+t)*cell,y0+j*cell];
    };
    const rings:Ring[]=[];
    for(const start of [...next.keys()].sort((a,b)=>a-b)){
      if(!next.has(start))continue;
      const ring:Ring=[];
      for(let edge:number|undefined=start;edge!==undefined&&next.has(edge);){const to:number=next.get(edge)!;ring.push(at(edge));next.delete(edge);edge=to;}
      if(ring.length<3)continue;
      // Drop the corners a straight run does not need.
      const kept:Ring=[ring[0]!],slack=.1*cell;
      for(let i=1;i<ring.length;i++){
        const a=kept[kept.length-1]!,b=ring[i]!,c=ring[(i+1)%ring.length]!,span=distance(a,c);
        if(span&&Math.abs((c[0]-a[0])*(a[1]-b[1])-(a[0]-b[0])*(c[1]-a[1]))/span<slack&&distance(a,b)<8*cell)continue;
        kept.push(b);
      }
      kept.push(kept[0]!);
      // Clockwise rings are what the bands enclose: ground as well, so they are left out and the ring round them stands.
      if(kept.length>3&&signedArea(kept)>0)rings.push(kept.map(([x,y]):XY=>[Math.round(x*100)/100,Math.round(y*100)/100]));
    }
    return rings.sort((a,b)=>signedArea(b)-signedArea(a));
  });
}

/** One piece of ground round a set of points, in a flat plane of metres: the group's minimum spanning tree keeps it
 * whole, links between near neighbours fill its clusters, and a long link is proportionally wide, so far-apart
 * members are joined by ground rather than by a thread. `held` are outlines the ground must contain whole (an
 * area's sectors). Outer rings only; the same for any order of the points. */
export function hugPlane(input:readonly XY[],margin:number,held:readonly Ring[]=[]):Ring[]{return hugLevels(input,margin,held,[0])[0]!;}
/** The same ground read at several distances from the border: `levels` are metres outside (positive) or inside it. */
export function hugLevels(input:readonly XY[],margin:number,held:readonly Ring[],levels:readonly number[]):Ring[][]{
  if(!(margin>0)||!Number.isFinite(margin))return levels.map(()=>[]);
  // One point per half margin: nearer ones hardly change the shape (every rock stays well inside), and the order of
  // the input must not change it at all.
  const cell=margin/2,unique=new Map<string,XY>();
  for(const [x,y] of input)if(Number.isFinite(x)&&Number.isFinite(y)){const p:XY=[Math.round(x/cell)*cell,Math.round(y/cell)*cell];unique.set(p[0]+','+p[1],p);}
  let points=[...unique.values()].sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  if(points.length>MAX_POINTS){const step=points.length/MAX_POINTS;points=Array.from({length:MAX_POINTS},(_,i)=>points[Math.floor(i*step)]!);}
  const n=points.length,bands:Band[]=[],fills:[XY,XY,XY][]=[];
  for(const ring of held)for(let i=0;i+1<ring.length;i++)bands.push({a:ring[i]!,b:ring[i+1]!,r:margin});
  if(n===1)bands.push({a:points[0]!,b:points[0]!,r:margin});
  if(n>1){
    // Prim's tree over the complete graph.
    const inTree=new Uint8Array(n),best=new Float64Array(n).fill(Infinity),from=new Int32Array(n).fill(-1),tree:[number,number,number][]=[];
    best[0]=0;
    for(let added=0;added<n;added++){
      let next=-1;for(let i=0;i<n;i++)if(!inTree[i]&&(next<0||best[i]!<best[next]!))next=i;
      inTree[next]=1;if(from[next]!>=0)tree.push([from[next]!,next,best[next]!]);
      for(let i=0;i<n;i++)if(!inTree[i]){const d=distance(points[next]!,points[i]!);if(d<best[i]!){best[i]=d;from[i]=next;}}
    }
    const lengths=tree.map(link=>link[2]).sort((a,b)=>a-b),near=NEAR_LINK*lengths[lengths.length>>1]!;
    const links=new Map<string,[number,number,number]>(),linked:Set<number>[]=points.map(()=>new Set<number>());
    const join=(a:number,b:number,d:number)=>{const [i,j]=a<b?[a,b]:[b,a];if(links.has(i+':'+j))return;links.set(i+':'+j,[i,j,d]);linked[i]!.add(j);linked[j]!.add(i);};
    for(const [a,b,d] of tree)join(a,b,d);
    for(let i=0;i<n;i++){
      const close:[number,number][]=[];
      for(let j=0;j<n;j++)if(j!==i){const d=distance(points[i]!,points[j]!);if(d<=near)close.push([d,j]);}
      close.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
      for(const [d,j] of close.slice(0,NEAR_LINKS_EACH))join(i,j,d);
    }
    for(const [a,b,d] of links.values())bands.push({a:points[a]!,b:points[b]!,r:Math.max(margin,LINK_WIDTH*d)});
    for(const [a,b] of links.values())for(const c of linked[a]!)if(c>b&&linked[b]!.has(c))fills.push([points[a]!,points[b]!,points[c]!]);
  }
  return outline(bands,fills,margin,levels);
}

/** A flat plane of metres round one spot; good to a few parts in ten thousand across a climbing region. */
function plane(origin:XY){
  const k=111_320,c=Math.max(.01,Math.cos(origin[1]*Math.PI/180));
  return {to:([x,y]:XY):XY=>[((((x-origin[0])+540)%360)-180)*c*k,(y-origin[1])*k],
    from:([x,y]:XY):XY=>[Number((origin[0]+x/(c*k)).toFixed(6)),Number((origin[1]+y/k).toFixed(6))]};
}
const finite=(value:unknown):value is XY=>Array.isArray(value)&&value.length>=2&&Number.isFinite(value[0])&&Number.isFinite(value[1]);
/** What a border is read from: the tree, and where each rock stands. A map place fits (its `location`); a catalogue
 * record gives its whole `geometry`, so a cliff recorded as a line or a face counts with every corner. */
export type GroupMember={placeId:string;parentPlaceId:string|null;kind:string;
  geometry?:GeoJSON.Geometry|null|undefined;location?:{coordinates:[number,number]}|null|undefined};
function rockPoints(place:GroupMember):XY[]{
  const out:XY[]=[];
  const visit=(value:unknown,depth:number):void=>{
    if(!Array.isArray(value)||depth>4)return;
    if(typeof value[0]==='number'){if(finite(value))out.push([value[0],value[1]]);return;}
    for(const child of value)visit(child,depth+1);
  };
  if(place.geometry&&'coordinates' in place.geometry)visit(place.geometry.coordinates,0);
  if(!out.length&&finite(place.location?.coordinates))out.push([place.location.coordinates[0],place.location.coordinates[1]]);
  return out;
}
/** A child's outline as a handful of its corners, evenly taken along each ring. */
function outlinePoints(border:GroupBorder):XY[]{
  const rings=(border.type==='Polygon'?[border.coordinates]:border.coordinates).map(polygon=>polygon[0] as XY[]);
  return rings.flatMap(ring=>{const open=ring.slice(0,-1);if(open.length<=OUTLINE_POINTS)return open;
    const step=open.length/OUTLINE_POINTS;return Array.from({length:OUTLINE_POINTS},(_,i)=>open[Math.floor(i*step)]!);});
}

export type GroupBorderIndex={
  /** The group's border, or undefined when nothing in it has a position. Computed on first use. */
  border(id:string):GroupBorder|undefined;
  /** The same ground a little wider and a little narrower (GROUP_BORDER_FADE, widest first): drawn one over the other,
   * the tint thins out across the border instead of ending at it. */
  wash(id:string):readonly GroupBorder[]|undefined;
  /** West, south, east, north of the group's members, without the margin. Cheap: no shape is computed. */
  bounds(id:string):[number,number,number,number]|undefined;
  /** How many rocks with a position of their own the group holds, at any depth. */
  placed(id:string):number;
  /** Whether `border` and `wash` answer at once: the shape is worked out already, or there is none to work out. */
  ready(id:string):boolean;
  /** Work out one shape on the way to this group's (a group needs those of the groups it holds first), and tell
   * whether the group is ready now. One call is one shape, a few milliseconds, so a caller can spread a region over
   * many turns (prepareGroupBorders) instead of holding the page still for all of it. */
  prepare(id:string):boolean;
};
type Shaped={border:GroupBorder;wash:GroupBorder[]};
const shapes=new Map<string,Shaped>(),SHAPE_CACHE=4000;
function remember(key:string,make:()=>Shaped):Shaped{
  const known=shapes.get(key);if(known){shapes.delete(key);shapes.set(key,known);return known;}
  const made=make();shapes.set(key,made);
  if(shapes.size>SHAPE_CACHE)shapes.delete(shapes.keys().next().value!);
  return made;
}

/** Read the groups out of a set of places. The places should be everything known of each group: a border made from
 * the rocks in view alone would end at the edge of the screen. */
export function groupBorderIndex(places:readonly GroupMember[]):GroupBorderIndex{
  const byId=new Map(places.map(place=>[place.placeId,place]));
  // A rock belongs to the nearest sector, area or region above it; so does a group.
  const groupAbove=(place:GroupMember)=>{
    const seen=new Set([place.placeId]);let parent=place.parentPlaceId?byId.get(place.parentPlaceId):undefined;
    while(parent&&!isGroup(parent.kind)&&!seen.has(parent.placeId)){seen.add(parent.placeId);parent=parent.parentPlaceId?byId.get(parent.parentPlaceId):undefined;}
    return parent&&isGroup(parent.kind)&&!seen.has(parent.placeId)?parent.placeId:undefined;
  };
  const rocks=new Map<string,XY[]>(),groups=new Map<string,string[]>(),rockCounts=new Map<string,number>();
  for(const place of [...places].sort((a,b)=>a.placeId<b.placeId?-1:a.placeId>b.placeId?1:0)){
    if(!isRock(place.kind)&&!isGroup(place.kind))continue;
    const above=groupAbove(place);if(!above)continue;
    if(isGroup(place.kind)){const list=groups.get(above)??[];list.push(place.placeId);groups.set(above,list);continue;}
    const at=rockPoints(place);if(!at.length)continue;
    const list=rocks.get(above)??[];list.push(...at);rocks.set(above,list);rockCounts.set(above,(rockCounts.get(above)??0)+1);
  }
  const boxes=new Map<string,[number,number,number,number]|null>(),counts=new Map<string,number>(),open=new Set<string>();
  const summary=(id:string):{box:[number,number,number,number]|null;count:number}=>{
    if(boxes.has(id))return {box:boxes.get(id)!,count:counts.get(id)!};
    if(open.has(id))return {box:null,count:0};
    open.add(id);
    let box:[number,number,number,number]|null=null,count=0;
    const grow=(w:number,s:number,e:number,n:number)=>{box=box?[Math.min(box[0],w),Math.min(box[1],s),Math.max(box[2],e),Math.max(box[3],n)]:[w,s,e,n];};
    for(const [x,y] of rocks.get(id)??[])grow(x,y,x,y);
    count+=rockCounts.get(id)??0;
    for(const child of groups.get(id)??[]){const inner=summary(child);count+=inner.count;if(inner.box)grow(...inner.box);}
    open.delete(id);boxes.set(id,box);counts.set(id,count);return {box,count};
  };
  const made=new Map<string,Shaped|undefined>(),making=new Set<string>();
  const border=(id:string)=>shaped(id)?.border;
  const shaped=(id:string):Shaped|undefined=>{
    if(made.has(id))return made.get(id);
    const place=byId.get(id);
    if(!place||!isGroup(place.kind)||making.has(id))return undefined;
    making.add(id);
    const inner=(groups.get(id)??[]).flatMap(child=>{const shape=border(child);return shape?[shape]:[];});
    const points=[...(rocks.get(id)??[]),...inner.flatMap(outlinePoints)];
    let result:Shaped|undefined;
    if(points.length){
      const margin=GROUP_BORDER_MARGINS[place.kind];
      const key=place.kind+'|'+points.map(p=>p[0].toFixed(6)+','+p[1].toFixed(6)).sort().join(';');
      result=remember(key,()=>{
        const origin=points.reduce<XY>((a,p)=>[Math.min(a[0],p[0]),Math.min(a[1],p[1])],[Infinity,Infinity]),flat=plane(origin);
        // A group always holds its members' borders whole.
        const held=inner.flatMap(shape=>(shape.type==='Polygon'?[shape.coordinates]:shape.coordinates).map(polygon=>(polygon[0] as XY[]).map(flat.to)));
        const [nominal,...faded]=hugLevels(points.map(flat.to),margin,held,[0,...GROUP_BORDER_FADE.map(step=>step*margin)]);
        const shape=(rings:Ring[]):GroupBorder|undefined=>{
          const polygons=rings.map(ring=>{const back=ring.map(flat.from);back[back.length-1]=back[0]!;return [back];});
          return !polygons.length?undefined:polygons.length===1?{type:'Polygon',coordinates:polygons[0]!}:{type:'MultiPolygon',coordinates:polygons};
        };
        const whole=shape(nominal!)!;
        return {border:whole,wash:faded.map(rings=>shape(rings)??whole)};
      });
    }
    making.delete(id);made.set(id,result);return result;
  };
  const ready=(id:string)=>{const place=byId.get(id);return made.has(id)||!place||!isGroup(place.kind)||summary(id).count===0;};
  const prepare=(id:string)=>{
    if(ready(id))return true;
    // The deepest group below that still lacks its shape: every call completes exactly one.
    let at=id;const seen=new Set([id]);
    for(;;){const next=(groups.get(at)??[]).find(child=>!seen.has(child)&&!ready(child));if(!next)break;seen.add(next);at=next;}
    shaped(at);
    return ready(id);
  };
  return {border,wash:id=>shaped(id)?.wash,bounds:id=>summary(id).box??undefined,placed:id=>summary(id).count,ready,prepare};
}

const clock=()=>typeof performance==='undefined'?Date.now():performance.now();
type Idle={requestIdleCallback?:(run:()=>void,options?:{timeout:number})=>number;cancelIdleCallback?:(handle:number)=>void};
/** Run when the page has a moment, and soon in any case. Returns how to call it off. */
function whenFree(run:()=>void):()=>void{
  const host=globalThis as typeof globalThis&Idle;
  if(host.requestIdleCallback&&host.cancelIdleCallback){const handle=host.requestIdleCallback(run,{timeout:250});return ()=>host.cancelIdleCallback!(handle);}
  const handle=setTimeout(run,16);return ()=>clearTimeout(handle);
}
/** Work out the shapes of these groups a little at a time, between the page's other work, and call `onReady` when
 * some of them have become ready (at the end, and now and then on the way).
 *
 * Why: the shapes of a region and everything in it take a few hundred milliseconds on a desktop and seconds on a
 * phone. Worked out in one go when a group is chosen, that held the page still right after the camera arrived, so the
 * chosen group's marker stayed and what it holds did not appear until the tints were done (user, 2027-01-01: "the
 * parent remains visible, the drill down is absent"). The markers never wait for a tint: draw only what is `ready`
 * (shownGroupBorders with `readyOnly`) and let this fill in the rest. Returns how to stop. */
export function prepareGroupBorders(index:GroupBorderIndex,ids:readonly string[],onReady:()=>void,
  options:{/** Milliseconds of work a turn; at least one shape is made each turn. */budget?:number;
    /** Milliseconds between two calls of `onReady` while work remains. */every?:number;
    defer?:(run:()=>void)=>()=>void}={}):()=>void{
  const pending=[...new Set(ids)].filter(id=>!index.ready(id));
  if(!pending.length)return ()=>{};
  const budget=options.budget??8,every=options.every??300,defer=options.defer??whenFree;
  let stopped=false,cancel=()=>{},unannounced=false,announced=clock();
  const turn=()=>{
    if(stopped)return;
    const started=clock();
    while(pending.length){
      index.prepare(pending[0]!);
      // A shape made on the way to one group may have been all another one was waiting for.
      for(let i=pending.length-1;i>=0;i--)if(index.ready(pending[i]!)){pending.splice(i,1);unannounced=true;}
      if(clock()-started>=budget)break;
    }
    if(unannounced&&(!pending.length||clock()-announced>=every)){unannounced=false;announced=clock();onReady();}
    if(pending.length&&!stopped)cancel=defer(turn);
  };
  cancel=defer(turn);
  return ()=>{stopped=true;cancel();};
}

type Box=[[number,number],[number,number]];
/** The same places, with every sector, area and region opening and framing by what it holds: the box of its members,
 * padded by the border's margin, joins the owner's opening box. A stored outline of a group is dropped here, because
 * a border is never drawn from one. Rocks, search areas and gyms pass through untouched.
 * Markers, the selection camera and the tints must all read the places this returns: the camera stops exactly where
 * the group opens, so a marker layer that measured the group by another box would leave a chosen group shut. */
export function withGroupExtents<T extends HierarchyPlace>(places:readonly T[],index:GroupBorderIndex):T[]{
  return places.map(place=>{
    if(!isGroup(place.kind))return place;
    const box=index.bounds(place.placeId);
    if(!box)return place.footprint?{...place,footprint:null}:place;
    const dy=GROUP_BORDER_MARGINS[place.kind]/111_320,dx=dy/Math.max(.01,Math.cos((box[1]+box[3])/2*Math.PI/180));
    const own:Box=[[box[0]-dx,box[1]-dy],[box[2]+dx,box[3]+dy]],given=place.openingBounds;
    const openingBounds:Box=given?[[Math.min(given[0][0],own[0][0]),Math.min(given[0][1],own[0][1])],[Math.max(given[1][0],own[1][0]),Math.max(given[1][1],own[1][1])]]:own;
    return {...place,footprint:null,openingBounds,bordered:true};
  });
}

export type GroupBorderColors={REGION:string;AREA:string;SECTOR:string};
export const DEFAULT_GROUP_BORDER_COLORS:GroupBorderColors=Object.freeze({REGION:'#A855F7',AREA:'#22D3EE',SECTOR:'#F4511E'});
export type ShownGroupBorder={placeId:string;name:string;kind:GroupKind;border:GroupBorder;
  /** The border's fading steps, widest first (GroupBorderIndex.wash). Without them the tint ends at the border. */wash?:readonly GroupBorder[]|undefined;
  active:boolean;interactive:boolean;faded?:boolean|undefined;obsolete?:boolean|undefined};
/** A wash of the level's colour and nothing else: no line, no casing, no dashes. The wider the level, the fainter,
 * so that a sector inside its area inside its region still reads as ground, not as paint. Only a group somebody chose
 * is a little stronger; the others step back while a sector is open. */
export function groupBorderStyle(kind:GroupKind,active:boolean,colors:GroupBorderColors=DEFAULT_GROUP_BORDER_COLORS,faded=false){
  // Strong enough to read on dark aerial imagery: at .05 to .10 the owner could hardly see them (2027-01-01).
  const level=kind==='REGION'?0:kind==='AREA'?1:2,wash=[.14,.19,.25][level]!;
  const opacity=faded?wash*.55:active?wash+.11:wash;
  return {color:colors[kind],opacity:Number(opacity.toFixed(3)),order:level*10+(active?2:faded?-1:0)};
}
/** What the map's opening rules chose to show (container-footprints.ts `hierarchyContext`), as borders. While
 * browsing, the rules call every innermost open group active; a border is stronger only for a `chosen` group.
 * With `readyOnly`, a group whose shape is not worked out yet is left out instead of being worked out here: a map
 * that must stay quick draws these and fills in the rest with prepareGroupBorders. */
export function shownGroupBorders(shown:readonly {place:{placeId:string;name:string;kind:string;obsolete?:boolean|undefined};active:boolean;interactive:boolean;faded?:boolean|undefined}[],index:GroupBorderIndex,chosen=true,readyOnly=false):ShownGroupBorder[]{
  return shown.flatMap(({place,active,interactive,faded})=>{
    if(readyOnly&&!index.ready(place.placeId))return [];
    const border=isGroup(place.kind)?index.border(place.placeId):undefined;
    return border?[{placeId:place.placeId,name:place.name,kind:place.kind as GroupKind,border,wash:index.wash(place.placeId),active:chosen&&active,interactive,
      ...(faded?{faded:true}:{}),...(place.obsolete?{obsolete:true}:{})}]:[];
  });
}
/** Map features of the shown borders, widest level first: one per fading step, each a share of the tint, so that where
 * they all overlap the tint is whole. `wash` tells them from a drawn outline; `id` is the group's. */
export function groupBorderFeatures(shown:readonly ShownGroupBorder[],colors?:GroupBorderColors,obsoleteColor?:string):GeoJSON.Feature[]{
  const styled=shown.map(entry=>({entry,style:groupBorderStyle(entry.kind,entry.active,colors,entry.faded)})).sort((a,b)=>a.style.order-b.style.order||(a.entry.placeId<b.entry.placeId?-1:1));
  return styled.flatMap(({entry,style})=>{
    const steps=entry.wash?.length?entry.wash:[entry.border];
    // Shares that add up to the whole tint where every step overlaps: 1-(1-share)^steps = opacity.
    const share=Number((1-(1-style.opacity)**(1/steps.length)).toFixed(4));
    return steps.map((geometry,step):GeoJSON.Feature=>({type:'Feature',id:entry.placeId+':'+step,geometry,
      properties:{id:entry.placeId,placeId:entry.placeId,name:entry.name,kind:entry.kind,active:entry.active,interactive:entry.interactive,wash:true,step,
        ...style,tint:style.opacity,opacity:share,...(entry.obsolete?{obsolete:true,...(obsoleteColor?{color:obsoleteColor}:{})}:{})}}));
  });
}
export const GROUP_BORDER_LAYERS=['-wash'] as const;
const WASHED:FilterSpecification=['==',['get','wash'],true];
/** The layer of the borders over `source`: fills only. */
export function groupBorderLayers(source:string):[FillLayerSpecification]{
  return [{id:source+GROUP_BORDER_LAYERS[0],type:'fill',source,filter:WASHED,layout:{'fill-sort-key':['get','order']},
    paint:{'fill-color':['get','color'],'fill-opacity':['get','opacity'],'fill-antialias':false}}];
}
