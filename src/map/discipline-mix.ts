import {facilityCapabilities} from '../climbing/facility.js';
import type {HierarchyPlace} from './hierarchy.js';
import {z} from 'zod';

/**
 * How much of each kind of climbing a marker stands for (user, 2026-11-12): group, region, area and sector markers,
 * and the province and country groups, are ringed in these colours by share. Physical rock form never determines discipline. The owner supplies climb totals;
 * retained cliff protection can describe sport, trad or both; a gym counts towards bouldering, sport climbing or both by what it
 * offers. Roped climbing whose protection is not recorded stays its own grey share rather than being guessed.
 */
export type Discipline='BOULDERING'|'SPORT'|'TRAD'|'UNKNOWN'|'DWS';
export const DISCIPLINES:readonly Discipline[]=['BOULDERING','SPORT','TRAD','UNKNOWN','DWS'];
export const DISCIPLINE_COLORS:Readonly<Record<Discipline,string>>={BOULDERING:'#4dabf7',SPORT:'#e03131',TRAD:'#7c3aed',UNKNOWN:'#9aa5b1',DWS:'#008c95'};
export const DISCIPLINE_LABELS:Readonly<Record<Discipline,string>>={BOULDERING:'Bouldering',SPORT:'Sport climbing',TRAD:'Traditional climbing',UNKNOWN:'Protection not recorded',DWS:'Deep-water solo'};
export type DisciplineMix=Readonly<Record<Exclude<Discipline,'DWS'>,number>&{DWS?:number|undefined}>;
const Count=z.number().int().nonnegative().safe();
export const DisciplineMixSchema=z.object({BOULDERING:Count,SPORT:Count,TRAD:Count,UNKNOWN:Count,DWS:Count.optional()}).strict();
export const EMPTY_MIX:DisciplineMix={BOULDERING:0,SPORT:0,TRAD:0,UNKNOWN:0};

type MixPlace=Pick<HierarchyPlace,'placeId'|'parentPlaceId'|'kind'|'protectionStyle'|'facility'|'disciplineMix'>;

/** What one place itself contributes; containers contribute through what they hold. */
export function placeDisciplines(place:Pick<HierarchyPlace,'kind'|'protectionStyle'|'facility'>):Discipline[]{
  if(place.kind==='BOULDER')return ['UNKNOWN'];
  if(place.kind==='CLIFF')return place.protectionStyle==='SPORT'?['SPORT']:place.protectionStyle==='TRAD'?['TRAD']
    :place.protectionStyle==='MIXED'?['SPORT','TRAD']:['UNKNOWN'];
  if(place.kind==='CLIMBING_FACILITY'){
    const {bouldering,roped}=facilityCapabilities(place.facility),offered:Discipline[]=[...(bouldering?['BOULDERING' as const]:[]),...(roped?['SPORT' as const]:[])];
    return offered.length?offered:['UNKNOWN'];
  }
  return [];
}

const add=(a:DisciplineMix,b:DisciplineMix):DisciplineMix=>({BOULDERING:a.BOULDERING+b.BOULDERING,SPORT:a.SPORT+b.SPORT,TRAD:a.TRAD+b.TRAD,UNKNOWN:a.UNKNOWN+b.UNKNOWN,...(a.DWS||b.DWS?{DWS:(a.DWS??0)+(b.DWS??0)}:{})});
export const mixTotal=(mix:DisciplineMix)=>mix.BOULDERING+mix.SPORT+mix.TRAD+mix.UNKNOWN+(mix.DWS??0);

/**
 * Each place's own contribution plus everything nested under it, as the map nests it: boulders and cliffs inside
 * their sector, sectors inside their area, areas inside their region. Gyms stand on their own on the map and count
 * only for themselves and for the groups they join.
 */
export function disciplineMixes(places:readonly MixPlace[]):Map<string,DisciplineMix>{
  const byId=new Map(places.map(place=>[place.placeId,place])),children=new Map<string,MixPlace[]>();
  for(const place of places)if(place.kind!=='CLIMBING_FACILITY'&&place.parentPlaceId&&byId.has(place.parentPlaceId)){
    const list=children.get(place.parentPlaceId)??[];list.push(place);children.set(place.parentPlaceId,list);
  }
  const mixes=new Map<string,DisciplineMix>(),visiting=new Set<string>();
  const visit=(place:MixPlace):DisciplineMix=>{
    const known=mixes.get(place.placeId);if(known)return known;
    // Connected feeds carry the owner's complete subtree total. Viewport,
    // pagination and collapsed branches must not redefine what a place holds.
    if(place.disciplineMix){mixes.set(place.placeId,place.disciplineMix);return place.disciplineMix;}
    if(visiting.has(place.placeId))return EMPTY_MIX;
    visiting.add(place.placeId);
    let mix:DisciplineMix=EMPTY_MIX;
    for(const discipline of placeDisciplines(place))mix={...mix,[discipline]:(mix[discipline]??0)+1};
    for(const child of children.get(place.placeId)??[])mix=add(mix,visit(child));
    visiting.delete(place.placeId);mixes.set(place.placeId,mix);return mix;
  };
  for(const place of places)visit(place);
  return mixes;
}
/** The mix of several members, such as a group's. */
export function sumMixes(ids:readonly string[],mixes:ReadonlyMap<string,DisciplineMix>):DisciplineMix{
  return ids.reduce((mix,id)=>add(mix,mixes.get(id)??EMPTY_MIX),EMPTY_MIX);
}

/** Ring shares out of this many steps, so marker sprites stay few while every present discipline shows. */
const STEPS=24;
/** Shares in steps (largest remainder), each present discipline keeping at least one step. */
export function mixSteps(mix:DisciplineMix):DisciplineMix{
  const total=mixTotal(mix),steps={BOULDERING:0,SPORT:0,TRAD:0,UNKNOWN:0} as Record<Discipline,number>;
  if(!total)return steps;
  const present=DISCIPLINES.filter(d=>(mix[d]??0)>0),free=STEPS-present.length;
  const exact=present.map(d=>({d,value:(mix[d]??0)/total*free}));
  for(const {d,value} of exact)steps[d]=1+Math.floor(value);
  let left=STEPS-present.reduce((sum,d)=>sum+(steps[d]??0),0);
  for(const {d} of [...exact].sort((a,b)=>(b.value-Math.floor(b.value))-(a.value-Math.floor(a.value))||DISCIPLINES.indexOf(a.d)-DISCIPLINES.indexOf(b.d))){
    if(left<=0)break;steps[d]++;left--;
  }
  return steps;
}
/** A short, stable sprite key for a mix: "b12s6t6u0", or "none". */
export function mixKey(mix:DisciplineMix):string{
  const s=mixSteps(mix);return mixTotal(mix)?`b${s.BOULDERING}s${s.SPORT}t${s.TRAD}u${s.UNKNOWN}${s.DWS?'w'+s.DWS:''}`:'none';
}
export function parseMixKey(key:string):DisciplineMix|undefined{
  if(key==='none')return {BOULDERING:0,SPORT:0,TRAD:0,UNKNOWN:0};
  const match=/^b(\d+)s(\d+)t(\d+)u(\d+)(?:w(\d+))?$/u.exec(key);
  return match?{BOULDERING:Number(match[1]),SPORT:Number(match[2]),TRAD:Number(match[3]),UNKNOWN:Number(match[4]),...(match[5]?{DWS:Number(match[5])}:{})}:undefined;
}
/** Draw a ring split by discipline shares (in steps, fixed order from the top, clockwise). Nothing is drawn for an
 * empty mix. */
export function drawDisciplineRing(context:CanvasRenderingContext2D,cx:number,cy:number,radius:number,width:number,steps:DisciplineMix){
  const total=DISCIPLINES.reduce((sum,d)=>sum+(steps[d]??0),0);if(!total)return;
  let start=-Math.PI/2;
  for(const discipline of DISCIPLINES){
    if(!steps[discipline])continue;
    const end=start+(steps[discipline]??0)/total*Math.PI*2;
    context.beginPath();context.arc(cx,cy,radius,start,end);context.strokeStyle=DISCIPLINE_COLORS[discipline];context.lineWidth=width;context.stroke();
    start=end;
  }
}
