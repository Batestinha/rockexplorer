import type {AdministrativeCountryRecord,AdministrativeRegionRecord} from '@topomare/administrative-areas';
import type {RegionLabel} from './administrative-directory.js';

/** Plans/marker-collapse-pipeline.md, step 5 (user decision, 2026-11-12): at far zooms every marker collapses into its
 * first statistical region (NUTS 2 in Europe, the first-level division elsewhere), and further out into its country.
 * An area opens by fit, per area: once it spans ADMINISTRATIVE_OPEN_PIXELS on screen, never at a fixed zoom. */
export const ADMINISTRATIVE_OPEN_PIXELS=300;
/** A sea cliff just off a simplified coast still belongs to the nearest region within this distance. */
export const COASTAL_REACH_METRES=10_000;
/** Required by the NUTS licence wherever its boundaries shape the map; Natural Earth is public domain and credited anyway. */
export const ADMINISTRATIVE_ATTRIBUTION='Boundaries © EuroGeographics · Natural Earth';
const MAX_ZOOM=22,SCALE=1e4;

export type AdministrativeAreaRef={id:string;level:0|1;name:string;label:[number,number];
  /** The bounds that decide when the area opens: a country's largest landmass, a region's whole extent. */
  openBounds:[number,number,number,number]};
export type AdministrativeAssignment={country:AdministrativeAreaRef;region:AdministrativeAreaRef|null};
type Point=[number,number];
type Region={record:AdministrativeRegionRecord;polygons:Point[][][]};
type Data={countries:Map<string,AdministrativeCountryRecord>;grid:Readonly<Record<string,readonly string[]>>;gridDegrees:number;
  loaders:Readonly<Record<string,()=>Promise<readonly AdministrativeRegionRecord[]>>>;attribution:string};

let data:Promise<Data>|undefined;
const regions=new Map<string,Promise<Region[]>>();
function loadData():Promise<Data>{
  return data??=import('@topomare/administrative-areas').then(module=>({countries:new Map(module.COUNTRIES.map(country=>[country.id,country])),
    grid:module.GRID,gridDegrees:module.GRID_DEGREES,loaders:module.REGION_LOADERS,attribution:module.ATTRIBUTION}));
}
function decode(rings:readonly (readonly number[])[]):Point[][]{
  return rings.map(ring=>{const points:Point[]=[];let x=0,y=0;for(let i=0;i+1<ring.length;i+=2){x+=ring[i]!;y+=ring[i+1]!;points.push([x/SCALE,y/SCALE]);}return points;});
}
function loadRegions(source:Data,country:string):Promise<Region[]>{
  let loaded=regions.get(country);
  if(!loaded){const loader=source.loaders[country];
    loaded=loader?loader().then(records=>records.map(record=>({record,polygons:record.rings.map(decode)}))):Promise.resolve([]);
    regions.set(country,loaded);}
  return loaded;
}
const within=([x,y]:Point,b:readonly number[])=>x>=b[0]!&&x<=b[2]!&&y>=b[1]!&&y<=b[3]!;
function inside(point:Point,polygon:readonly Point[][]):boolean{
  const [x,y]=point;let hit=false;
  for(const ring of polygon)for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const [xi,yi]=ring[i]!,[xj,yj]=ring[j]!;if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)hit=!hit;}
  return hit;
}
/** Metres from a point to a polygon's outline, on a local equirectangular plane (enough within the coastal reach). */
function distanceMetres(point:Point,polygon:readonly Point[][]):number{
  const metres=111_320,cos=Math.cos(point[1]*Math.PI/180);let best=Infinity;
  for(const ring of polygon)for(let i=1;i<ring.length;i++){
    const ax=(ring[i-1]![0]-point[0])*metres*cos,ay=(ring[i-1]![1]-point[1])*metres,bx=(ring[i]![0]-point[0])*metres*cos,by=(ring[i]![1]-point[1])*metres;
    const dx=bx-ax,dy=by-ay,length=dx*dx+dy*dy,t=length?Math.max(0,Math.min(1,-(ax*dx+ay*dy)/length)):0;
    best=Math.min(best,Math.hypot(ax+t*dx,ay+t*dy));
  }
  return best;
}
const named=(record:{name:string;names?:{en?:string|null;pt?:string|null}|undefined},language:string)=>
  (language.startsWith('pt')?record.names?.pt:record.names?.en)||record.name;
function countryRef(country:AdministrativeCountryRecord,language:string):AdministrativeAreaRef{
  return {id:'country:'+country.id,level:0,name:named(country,language),label:country.label,openBounds:country.mainBounds};
}
function regionRef(region:RegionLabel,language:string):AdministrativeAreaRef{
  return {id:'region:'+region.id,level:1,name:named(region,language),label:region.label,openBounds:region.bounds};
}

/** The country and region of each point: the region whose outline holds it, else the nearest within the coastal reach,
 * else the country alone when only one can hold it. Regions load per country, only for countries a point may lie in. */
export async function locateAdministrativeAreas(points:ReadonlyMap<string,Point>,language='en'):Promise<Map<string,AdministrativeAssignment>>{
  const source=await loadData(),result=new Map<string,AdministrativeAssignment>();
  const candidates=new Map<string,readonly string[]>();
  for(const [id,point] of points){
    const key=`${Math.floor(point[0]/source.gridDegrees)},${Math.floor(point[1]/source.gridDegrees)}`;
    candidates.set(id,source.grid[key]??[]);
  }
  const needed=[...new Set([...candidates.values()].flat())];
  const loaded=new Map(await Promise.all(needed.map(async country=>[country,await loadRegions(source,country)] as const)));
  for(const [id,point] of points){
    const countries=candidates.get(id)??[];let found:Region|undefined,nearest:{region:Region;metres:number}|undefined;
    for(const country of countries)for(const region of loaded.get(country)??[]){
      if(!found&&within(point,region.record.bounds)&&region.polygons.some(polygon=>inside(point,polygon)))found=region;
    }
    if(!found)for(const country of countries)for(const region of loaded.get(country)??[]){
      const b=region.record.bounds,pad=0.15;
      if(point[0]<b[0]-pad||point[0]>b[2]+pad||point[1]<b[1]-pad||point[1]>b[3]+pad)continue;
      const metres=Math.min(...region.polygons.map(polygon=>distanceMetres(point,polygon)));
      if(metres<=COASTAL_REACH_METRES&&(!nearest||metres<nearest.metres))nearest={region,metres};
    }
    const region=found??nearest?.region;
    const country=source.countries.get(region?region.record.country:countries.length===1?countries[0]!:'');
    if(country)result.set(id,{country:countryRef(country,language),region:region?regionRef(region.record,language):null});
  }
  return result;
}
export async function administrativeAttribution():Promise<string>{return (await loadData()).attribution;}

// The offline shell installs the label directory. Polygon modules are optional
// and only needed to locate points. Keep the parent in the key so a conflicting
// subdivision can never move a record to another country.
let labels:Promise<Map<string,RegionLabel>>|undefined;
function loadLabels(){
  return labels??=import('./administrative-directory.js').then(({directory})=>
    new Map(directory.map(row=>[row.country+'/region:'+row.id,row])));
}

/** Resolve server-assigned identities without locating aggregate centroids, which can lie outside their region. */
export async function resolveAdministrativeAreas(identities:ReadonlyMap<string,{country:string|null;region:string|null}>,language='en'):Promise<Map<string,AdministrativeAssignment>>{
  const needsLabels=[...identities.values()].some(item=>item.country&&item.region);
  const [source,directory]=await Promise.all([loadData(),needsLabels?loadLabels():undefined]);
  const result=new Map<string,AdministrativeAssignment>();
  for(const [key,item] of identities){
    const id=item.country?.replace(/^country:/u,''),country=id&&source.countries.get(id);if(!country)continue;
    const region=item.region&&directory?.get(country.id+'/'+item.region);
    result.set(key,{country:countryRef(country,language),region:region?regionRef(region,language):null});
  }
  return result;
}

function mercatorY(latitude:number){const r=Math.max(-85.0511,Math.min(85.0511,latitude))*Math.PI/180;return (1-Math.log(Math.tan(r)+1/Math.cos(r))/Math.PI)/2;}
/** The zoom at which an area's bounds first span ADMINISTRATIVE_OPEN_PIXELS in either direction. */
export function administrativeOpenZoom(bounds:readonly number[]):number{
  const width=Math.max(1e-6,(bounds[2]!-bounds[0]!)/360),height=Math.max(1e-6,Math.abs(mercatorY(bounds[1]!)-mercatorY(bounds[3]!)));
  return Math.max(0,Math.min(MAX_ZOOM,Math.log2(ADMINISTRATIVE_OPEN_PIXELS/(512*Math.max(width,height)))));
}
/** A country also stays closed until its regions' markers stop overlapping, so its regions never open as a pile. */
export function countryOpenZoom(country:AdministrativeAreaRef,regionLabels:readonly Point[],footprint:number):number{
  let zoom=administrativeOpenZoom(country.openBounds);
  for(let a=0;a<regionLabels.length;a++)for(let b=a+1;b<regionLabels.length;b++){
    const A=regionLabels[a]!,B=regionLabels[b]!;
    const dx=Math.abs(A[0]-B[0])/360,dy=Math.abs(mercatorY(A[1])-mercatorY(B[1])),apart=Math.max(dx,dy);
    if(apart>0)zoom=Math.max(zoom,Math.log2(footprint/(512*apart)));
  }
  return Math.min(MAX_ZOOM,zoom);
}
