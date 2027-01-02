/** How people find a place: one set of rules for the owner's lists and for a saved area read offline. No schema and no
 * server code here, so the browser can load it alone. */
export type BrowseNode={id:string;kind:string;name:string};
type Browsable=BrowseNode&{parentId?:string|null|undefined;path?:readonly BrowseNode[]|undefined};

const CONTAINERS=['REGION','AREA','SECTOR'];
const CLIMBS=['PROBLEM','ROUTE','PITCH'];
/** Letters without their accents or case: "espinhaco" finds "Espinhaço". */
export const foldText=(text:string)=>text.normalize('NFD').replace(/\p{M}+/gu,'').toLowerCase();
const collator=new Intl.Collator('pt',{numeric:true,sensitivity:'base'});
export const compareNames=(a:string,b:string)=>collator.compare(a,b);

/** Places before the climbs in them, then the ways to reach them. */
function kindOrder(kind:string){return CONTAINERS.includes(kind)?CONTAINERS.indexOf(kind):CLIMBS.includes(kind)?5:['PARKING','APPROACH'].includes(kind)?6:4;}
const normalizedName=(text:string)=>foldText(text).trim().replace(/\s+/gu,' ');
/**
 * Every word must appear, in any order. Parents can supply extra words. Flat browse also finds
 * immediate child places by the exact parent name, even when their descriptions omit it.
 * A sector name alone still cannot match all its climbs. Name matches rank ahead of context.
 */
export function explorerSearch(query:string,{directPlaces=false}={}){
  const phrase=normalizedName(query),words=[...new Set(phrase.split(' ').filter(Boolean))];
  if(!words.length)return null;
  return (item:Pick<BrowseNode,'id'|'name'>&Partial<Browsable>,text:string):number|null=>{
    const name=normalizedName(item.name),own=name+' '+foldText(text);
    const mine=words.filter(word=>own.includes(word));
    if(!mine.length){
      if(!directPlaces||!item.kind||!CONTAINERS.includes(item.kind)||!item.parentId||isMachinePlace({kind:item.kind,name:item.name}))return null;
      const parent=item.path?.find(p=>p.id===item.parentId&&p.id!==item.id);
      return parent&&CONTAINERS.includes(parent.kind)&&!isMachinePlace(parent)&&normalizedName(parent.name)===phrase?4:null;
    }
    if(mine.length<words.length){
      const parents=foldText((item.path??[]).filter(p=>p.id!==item.id&&!isMachinePlace(p)).map(p=>p.name).join(' '));
      if(!words.every(word=>mine.includes(word)||parents.includes(word)))return null;
    }
    if(name===phrase)return 0;if(name.startsWith(phrase))return 1;
    const named=words.filter(word=>name.includes(word)).length;
    return named===words.length?2:named?3:4;
  };
}
export const byRelevance=(a:BrowseNode&{rank:number},b:BrowseNode&{rank:number})=>
  a.rank-b.rank||kindOrder(a.kind)-kindOrder(b.kind)||compareNames(a.name,b.name)||(a.id<b.id?-1:a.id>b.id?1:0);

/** A climb whose place no source states still needs a sector, an area and a region. The owner makes them and names them
 * after the climb ("Arca de Noé · sector · area"). They say nothing about where it is, so browsing leaves them out. */
export function isMachinePlace(place:{kind:string;name:string}){
  return CONTAINERS.includes(place.kind)&&place.name.endsWith(' · '+place.kind.toLowerCase());
}
const above=(item:Browsable)=>(item.path??[]).filter(p=>p.id!==item.id);
/** Nobody has said where this is: every place above it was made by machine. */
export function placeNotKnown(item:Browsable){
  const places=above(item).filter(p=>CONTAINERS.includes(p.kind));
  return !isMachinePlace(item)&&places.length>0&&places.every(isMachinePlace);
}
/** Where a record hangs once machine-made places are left out. */
export function browseParent(item:Browsable):string|null{
  const parent=item.parentId??null,direct=above(item).find(p=>p.id===parent);
  return direct&&isMachinePlace(direct)?above(item).filter(p=>!isMachinePlace(p)).at(-1)?.id??null:parent;
}
export type OpeningGroup='PLACES'|'GYMS'|'SEARCH_AREAS';
export const OPENING_GROUPS:readonly OpeningGroup[]=['PLACES','GYMS','SEARCH_AREAS'];
/** The opening list starts with places to climb outside. */
export function openingGroup(kind:string):OpeningGroup{return kind==='CLIMBING_FACILITY'?'GYMS':kind==='SEARCH_AREA'?'SEARCH_AREAS':'PLACES';}

export type SectorMatches={groups:{id:string;matches:number}[];matches:number;unplaced:number};
/** Matching climbs counted by their sector, or by the nearest wider place when no sector is known. A pitch counts with its
 * route unless pitches were asked for. */
export function matchesBySector(items:readonly Browsable[],kind?:string):SectorMatches{
  const groups=new Map<string,number>();let matches=0,unplaced=0;
  for(const item of items){
    if(!CLIMBS.includes(item.kind)||item.kind==='PITCH'&&kind!=='PITCH')continue;
    matches++;
    const places=above(item).filter(p=>CONTAINERS.includes(p.kind)&&!isMachinePlace(p)).reverse(),place=places.find(p=>p.kind==='SECTOR')??places[0];
    if(place)groups.set(place.id,(groups.get(place.id)??0)+1);else unplaced++;
  }
  return {groups:[...groups].map(([id,count])=>({id,matches:count})),matches,unplaced};
}
export const byMatches=(a:{name:string;id:string;matches:number},b:{name:string;id:string;matches:number})=>
  b.matches-a.matches||compareNames(a.name,b.name)||(a.id<b.id?-1:a.id>b.id?1:0);

/** What a place's own page needs to order the climbs on it. */
export type RouteContext={
  discipline?:'DWS'|'ROPED';
  classifications:string[];
  noUnconditionalGrade:boolean;
  options:{condition:string;system:string;value:string;basis:'BASELINE'|'EXACT'}[];
};
export type ChildFacts={order?:number;quality?:number;grade?:number;routeContext?:RouteContext};

export function routeSearchText(context:RouteContext|undefined){
  if(!context)return '';
  return [context.discipline==='DWS'?'DWS deep-water solo deep water solo psicobloc':context.discipline??'',
    ...context.classifications,...context.options.map(o=>[o.condition,o.system,o.value].join(' '))].join(' ');
}

/** One and the same published option must satisfy both bounds. Sorting still
 * uses only an unconditional grade, independent of the current search. */
export function matchesDifficulty(kind:string,details:Record<string,unknown>,q:{
  discipline?:string|null|undefined;protectionStyle?:string|null|undefined;
  minimumGrade?:string|null|undefined;maximumGrade?:string|null|undefined;
},french:(v:string)=>number|undefined,font:(v:string)=>number|undefined){
  const route=kind==='ROUTE'||kind==='PITCH',context=details.routeContext as RouteContext|undefined;
  const dws=route&&context?.discipline==='DWS';
  if(q.discipline==='BOULDERING'&&kind!=='PROBLEM'||q.discipline==='ROPED'&&(!route||dws)||q.discipline==='DWS'&&!dws)return false;
  if(q.protectionStyle&&(dws||(details.protectionStyle??(route?'UNKNOWN':undefined))!==q.protectionStyle))return false;
  if(!q.minimumGrade&&!q.maximumGrade)return true;
  const rank=route?french:font,lo=q.minimumGrade?rank(q.minimumGrade):-Infinity,hi=q.maximumGrade?rank(q.maximumGrade):Infinity;
  if(lo===undefined||hi===undefined)return false;
  const matches=(value:string)=>{const n=rank(value);return n!==undefined&&n>=lo&&n<=hi;};
  return (!context?.noUnconditionalGrade&&typeof details.gradeValue==='string'&&matches(details.gradeValue))||
    !!context?.options.some(o=>o.system==='French'&&matches(o.value));
}
export type ChildSort='ORDER'|'NAME'|'GRADE'|'QUALITY';
/** Printed or topo numbers first, as on the rock, and the unnumbered after them by name. */
export function sortChildren<T extends BrowseNode>(children:readonly T[],facts:Readonly<Record<string,ChildFacts>>,sort:ChildSort):T[]{
  const last=Number.MAX_SAFE_INTEGER,key=(child:T)=>{const f=facts[child.id];
    return sort==='ORDER'?f?.order??last:sort==='GRADE'?f?.grade??last:sort==='QUALITY'?-(f?.quality??-1):0;};
  return [...children].sort((a,b)=>key(a)-key(b)||compareNames(a.name,b.name)||(a.id<b.id?-1:a.id>b.id?1:0));
}
/** The stated quality, in its source's own stars. */
export function statedQuality(characteristics:unknown):number|undefined{
  if(!Array.isArray(characteristics))return undefined;
  const value=(characteristics as {key?:string;value?:{stars?:unknown}}[]).find(c=>c?.key==='QUALITY')?.value?.stars;
  return typeof value==='number'?value:undefined;
}
