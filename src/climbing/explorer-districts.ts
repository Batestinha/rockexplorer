import {reviewedDistrict} from './explorer-administration.js';
import {ClimbingExplorerBoundError,ClimbingExplorerQuerySchema,type ClimbingExplorerIndex} from './explorer.js';
import {locateAdministrativeAreas,type AdministrativeAssignment} from '../map/administrative-areas.js';

type Page=ReturnType<ClimbingExplorerIndex['page']>;
type Item=Page['items'][number];
const DISTRICT=/^(?:country|region):[^\s]+$/u;
const PAGE=5000;
/** Where each record of one authorized snapshot lies. The index is replaced with its snapshot, and this with it. */
const located=new WeakMap<ClimbingExplorerIndex,Map<string,AdministrativeAssignment|null>>();

/** A record's own point, else its nearest placed ancestor's: a climb is in the district of its boulder or cliff. */
function pointOf(index:ClimbingExplorerIndex,item:Item):[number,number]|null{
  for(const geometry of [item.geometry,...item.path.filter(p=>p.id!==item.id).reverse().map(p=>index.item(p.id)?.geometry)])
    if(geometry?.type==='Point')return [geometry.coordinates[0]!,geometry.coordinates[1]!];
  return null;
}

// The owner has already projected the nearest validated decision down each
// authorized path. An empty set is an explicit UNKNOWN, never a cache miss.
type Query=ReturnType<typeof ClimbingExplorerQuerySchema.parse>;
async function districtRows(index:ClimbingExplorerIndex,query:Query,maximum=Infinity){
  const {within:area,group:_group,outline,...rest}=query;
  if(!area||!DISTRICT.test(area)||index.resolve(area))return;
  let known=located.get(index);
  if(!known)located.set(index,known=new Map());
  const inside:Item[]=[];
  for(let offset=0;;offset+=PAGE){
    const page=index.page({...rest,...(outline?{mode:'FLAT',parent:undefined}:{}),offset,limit:PAGE});
    const points=new Map<string,[number,number]>();
    const reviews=page.items.map(item=>reviewedDistrict(item,area));
    page.items.forEach((item,i)=>{
      if(reviews[i]!==undefined||known.has(item.id))return;
      const point=pointOf(index,item);
      if(point)points.set(item.id,point);else known.set(item.id,null);
    });
    if(points.size){
      const found=await locateAdministrativeAreas(points);
      for(const id of points.keys())known.set(id,found.get(id)??null);
    }
    page.items.forEach((item,i)=>{
      const at=known.get(item.id);
      if(reviews[i]??(at?.country.id===area||at?.region?.id===area))inside.push(item);
    });
    if(inside.length>maximum)throw new ClimbingExplorerBoundError('Explorer snapshot exceeds its bound');
    if(offset+page.items.length>=page.total||!page.items.length)break;
  }
  return inside;
}

/** Apply district membership before counts, ordering into branches and pagination. */
export async function explorerPage(index:ClimbingExplorerIndex,raw:unknown):Promise<Page>{
  const parsed=ClimbingExplorerQuerySchema.parse(raw);
  const inside=await districtRows(index,parsed);
  if(!inside)return index.page(parsed);
  if(parsed.outline)return index.treePage(inside,parsed);
  if(parsed.group)return index.sectorPage(inside,parsed);
  const {offset,limit}=parsed;
  return {schemaVersion:1,contract:'rockexplorer.explorer-page.v1',revision:index.revision,offset,limit,
    items:inside.slice(offset,offset+limit),total:inside.length,unlocated:inside.filter(i=>!i.geometry&&!i.extent).length};
}

// Match the flat download scope. Only the normal owner closure may add
// ancestors and required relations. Never seed it with folded tree results.
async function districtSelection(index:ClimbingExplorerIndex,q:Query,maximum:number){
  const rows=await districtRows(index,{...q,mode:'FLAT',outline:false,hideEmptyBoulders:false},maximum);
  return rows?.map(row=>row.id);
}
export async function explorerSnapshot(index:ClimbingExplorerIndex,raw:unknown){
  const q=ClimbingExplorerQuerySchema.parse(raw);
  return index.snapshot(q,await districtSelection(index,q,5000));
}
export async function explorerExportPage(index:ClimbingExplorerIndex,raw:unknown){
  const q=ClimbingExplorerQuerySchema.parse(raw);
  return index.exportPage(q,await districtSelection(index,q,50000));
}
