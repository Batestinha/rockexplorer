import {ClimbingExplorerQuerySchema,type ClimbingExplorerIndex} from './explorer.js';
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

/**
 * One explorer page. `within` also takes an administrative area, by the identities the map gives them: `country:PT` or
 * `region:nuts:PT1A`. Membership follows the map's own rule (outline, then the coastal reach), so a list and the map
 * never disagree. A record or alias with that identity always wins; an unknown area holds nothing.
 */
export async function explorerPage(index:ClimbingExplorerIndex,raw:unknown):Promise<Page>{
  const query=raw&&typeof raw==='object'?raw as Record<string,unknown>:{},area=query.within;
  // The index parses the whole query either way, so an invalid one is refused as before.
  const asked=index.page(raw);
  if(typeof area!=='string'||!DISTRICT.test(area)||index.item(area))return asked;
  const {within:_within,group,outline:_outline,...rest}=query,items:Item[]=[];
  const parsed=ClimbingExplorerQuerySchema.parse(raw);
  for(let offset=0;;offset+=PAGE){
    const page=index.page({...rest,...(parsed.outline?{mode:'FLAT',parent:undefined}:{}),offset,limit:PAGE});items.push(...page.items);
    if(offset+page.items.length>=page.total||!page.items.length)break;
  }
  let known=located.get(index);if(!known)located.set(index,known=new Map());
  const points=new Map<string,[number,number]>();
  for(const item of items)if(!known.has(item.id)){const point=pointOf(index,item);if(point)points.set(item.id,point);else known.set(item.id,null);}
  if(points.size){const found=await locateAdministrativeAreas(points);for(const id of points.keys())known.set(id,found.get(id)??null);}
  const inside=items.filter(item=>{const at=known.get(item.id);return at?.country.id===area||at?.region?.id===area;});
  // Climbs are counted by sector once the area has been applied.
  if(parsed.outline)return index.treePage(inside,parsed);
  if(group)return index.sectorPage(inside,parsed);
  return {...asked,items:inside.slice(asked.offset,asked.offset+asked.limit),total:inside.length,unlocated:inside.filter(i=>!i.geometry).length};
}
