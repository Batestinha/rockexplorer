import type {RecordFields} from './model.js';
import {MAX_SOURCE_GRADE_READINGS,type RecordInformation} from './record-information.js';
import {z} from 'zod';
import {isCliffPlacementMark,pathKey,statesPath,type StoredUnverifiedReading} from './unverified.js';

/** Publication precision stays intact; an edition year never invents a day. */
export const PublicationDateSchema=z.string().regex(/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/u).refine(value=>{
  const [year,month='01',day='01']=value.split('-');
  const date=new Date(`${year}-${month}-${day}T00:00:00Z`);
  return Number(year)>0&&Number.isFinite(date.valueOf())&&date.toISOString().startsWith(`${year}-${month}-${day}`);
},'Invalid publication date');
const bounds=(value:string)=>[value.length===4?value+'-01-01':value.length===7?value+'-01':value,
  value.length===4?value+'-12-31':value.length===7?value+'-31':value] as const;

type Claim={key:string;fields:RecordFields;publicationDate?:string|null|undefined;assertedFields?:readonly (keyof RecordFields)[]|undefined;
  markedReview?:{requestId:string}|undefined;unverified?:readonly StoredUnverifiedReading[]|undefined};
function preference(field:keyof RecordFields,key?:string){
  const path={field,key};
  const match=pathKey(path);
  return (claims:readonly Claim[])=>claims.some(c=>c.markedReview&&c.unverified?.some(mark=>pathKey(mark)===match))?
    claims.filter(c=>!c.unverified?.some(mark=>pathKey(mark)===match)&&statesPath(c.fields,c.assertedFields,path)):undefined;
}
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
/** Owner precedence for climbing facilities (user decision 2026-11-19): the Rockingest-fed contribution
 * (`rocksuite-facility:`) supersedes every other contribution, the reviewed seed included, for each value it states.
 * No other record holds such a contribution, so all other resolution is unchanged. */
const precedence=(claim:Claim)=>claim.key.startsWith('rocksuite-facility:')?1:0;
/** Evidence and identities accumulate across a venue's contributions instead of replacing each other: references by
 * URL (the newest check kept), outside identities by source and id. The highest-precedence contribution comes first. */
const ACCUMULATED_FACILITY_PROPERTIES:Readonly<Record<string,{bound:number;identity:(value:Record<string,unknown>)=>string}>>={
  references:{bound:32,identity:value=>String(value.url)},
  externalIds:{bound:64,identity:value=>String(value.source)+'\0'+String(value.id)},
};
function accumulate(property:string,claims:readonly Claim[]):unknown[]{
  const rule=ACCUMULATED_FACILITY_PROPERTIES[property]!,values=new Map<string,Record<string,unknown>>();
  const ordered=[...claims].sort((a,b)=>precedence(b)-precedence(a)||a.key.localeCompare(b.key));
  for(const claim of ordered)for(const value of ((claim.fields.facility as Record<string,unknown>|undefined)?.[property] as Record<string,unknown>[]|undefined)??[]){
    const key=rule.identity(value),previous=values.get(key);
    if(!previous)values.set(key,value);
    else if(property==='references'&&Date.parse(String(value.checkedAt))>Date.parse(String(previous.checkedAt)))values.set(key,value);
  }
  return [...values.values()].slice(0,rule.bound);
}
function gradeReadings(claims:readonly Claim[]):NonNullable<RecordInformation['gradeReadings']>{
  const readings=new Map<string,NonNullable<RecordInformation['gradeReadings']>[number]>();
  const ordered=[...claims].sort((a,b)=>(b.publicationDate??'').localeCompare(a.publicationDate??'')||a.key.localeCompare(b.key));
  for(const claim of ordered)for(const reading of claim.fields.information?.gradeReadings??[]){
    if(!readings.has(reading.id))readings.set(reading.id,reading);
  }
  return [...readings.values()].slice(0,MAX_SOURCE_GRADE_READINGS);
}
/** A v1 empty value did not assert absence. V2 carries an explicit field mask,
 * including intentional nulls. Ingestion time is never publication precedence. */
function states(claim:Claim,key:keyof RecordFields){
  if(claim.assertedFields)return claim.assertedFields.includes(key);
  if(key==='spatial'){
    const spatial=claim.fields.spatial;
    return Boolean(spatial.point||spatial.footprint||spatial.measurement||spatial.evidenceIds.length);
  }
  const value=claim.fields[key];return value!==undefined&&value!==null&&value!==''&&(!Array.isArray(value)||value.length>0);
}
export function resolveSourceFields(claims:readonly Claim[],previous:RecordFields):{fields:RecordFields;unresolved:(keyof RecordFields)[]}{
  const fields={...previous},unresolved:(keyof RecordFields)[]=[];
  if(!claims.length)return {fields,unresolved};
  const keys=new Set([...Object.keys(previous),...claims.flatMap(c=>Object.keys(c.fields))]) as Set<keyof RecordFields>;
  for(const key of keys){
    // Sections and their line are one geometric assertion. Independent source
    // precedence could otherwise attach obsolete sections to a different line.
    if(key==='pathSections')continue;
    const candidates=claims.filter(c=>states(c,key));if(!candidates.length){
      // If every source now omits a field, clear its old assertion using the
      // structurally valid empty value, rather than retaining withdrawn facts.
      (fields as Record<string,unknown>)[key]=claims[0]!.fields[key];continue;
    }
    if(key==='characteristics')continue;
    // Composite facts with inseparable evidence (geometry, grade and lineage)
    // remain atomic. Roped and information fields are separately stated facts.
    const partial=['roped','cliff','facility','information'].includes(key);
    if(partial&&candidates.every(c=>c.fields[key]&&typeof c.fields[key]==='object'&&!Array.isArray(c.fields[key]))){
      const result:Record<string,unknown>={},prior=previous[key] as Record<string,unknown>|undefined;
      const properties=new Set(candidates.flatMap(c=>Object.keys(c.fields[key] as object)));
      for(const property of properties){
        const entries=candidates.filter(c=>{const v=(c.fields[key] as Record<string,unknown>)[property];
          return v!==undefined&&(c.assertedFields?.includes(key)||v!==null&&v!==''&&v!=='UNKNOWN'&&(!Array.isArray(v)||v.length>0));});
        if(key==='facility'&&Object.hasOwn(ACCUMULATED_FACILITY_PROPERTIES,property)&&entries.length>1){result[property]=accumulate(property,entries);continue;}
        if(key==='information'&&property==='gradeReadings'){result[property]=gradeReadings(entries);continue;}
        const choice=select(entries,prior?.[property],c=>(c.fields[key] as Record<string,unknown>)[property],preference(key,property));
        if(choice.conflict&&!unresolved.includes(key))unresolved.push(key);
        result[property]=entries.length?choice.value:(candidates[0]!.fields[key] as Record<string,unknown>)[property];
      }
      (fields as Record<string,unknown>)[key]=result;
    }else{
      const choice=select(candidates,previous[key],c=>c.fields[key],preference(key));
      if(choice.conflict)unresolved.push(key);
      (fields as Record<string,unknown>)[key]=choice.value;
      if(key==='line'){
        const paired=select(candidates,previous.line,c=>c.fields.line).selected;
        if(paired?.fields.pathSections)fields.pathSections=paired.fields.pathSections;
        else delete fields.pathSections;
      }
    }
  }
  // The documented but uncertain relation must never be split across sources. A verified physical relationship
  // takes precedence, while a verified conflict remains visible in source resolution.
  if(claims.some(c=>c.markedReview&&c.unverified?.some(isCliffPlacementMark))){
    const path={field:'climb',key:'rockId'},paired=claims.filter(c=>statesPath(c.fields,c.assertedFields,path));
    const choice=select(paired,previous.parentId,c=>c.fields.parentId,preference('climb','rockId'));
    if(choice.selected){
      fields.parentId=choice.selected.fields.parentId;
      fields.climb=choice.selected.fields.climb;
      if(choice.conflict&&!unresolved.includes('parentId'))unresolved.push('parentId');
    }
  }
  // A container's boundary and the record's footprint are one source assertion (2.8.7, e7 2026-11-21: Serra da Freita's
  // source_boundary_basis_mismatch; ingestion quality's adopted records). A claim that STATES geometry (a GUIDEBOOK block
  // with its footprint) owns both: its boundary and its footprint resolve together, whatever else of the block or of
  // `spatial` another claim wins. An UNKNOWN block asserts no geometry and never displaces one: then the footprint stays
  // with whoever states an outline, apart from the rest of `spatial` (a newer point-only reading keeps it too).
  const blocks=claims.filter(c=>states(c,'container')&&c.fields.container);
  if(blocks.length&&fields.spatial&&fields.container){
    const geometry=blocks.filter(c=>c.fields.container!.boundary.basis==='GUIDEBOOK'&&c.fields.spatial?.footprint);
    if(geometry.length){
      const chosen=select(geometry,previous.spatial?.footprint??undefined,c=>c.fields.spatial.footprint).selected!;
      fields.container={...fields.container,boundary:chosen.fields.container!.boundary};
      fields.spatial={...fields.spatial,footprint:chosen.fields.spatial.footprint};
    }else{
      const outlines=claims.filter(c=>c.fields.spatial?.footprint&&states(c,'spatial')&&
        !(states(c,'container')&&c.fields.container?.boundary.basis==='UNKNOWN'));
      const footprint=outlines.length?select(outlines,previous.spatial?.footprint??undefined,c=>c.fields.spatial.footprint).value??null:null;
      if(!same(fields.spatial.footprint??null,footprint))fields.spatial={...fields.spatial,footprint};
    }
  }
  // Characteristics are independently stated fields. A newer rock type cannot
  // erase an older source's quality merely by replacing the array container.
  const characteristicKeys=new Set(claims.flatMap(c=>c.fields.characteristics.map(value=>value.key)));
  fields.characteristics=[...characteristicKeys].flatMap(characteristic=>{
    const relevant=claims.filter(c=>c.fields.characteristics.some(v=>v.key===characteristic));
    const prior=previous.characteristics.find(v=>v.key===characteristic);
    const choice=select(relevant,prior,c=>c.fields.characteristics.find(v=>v.key===characteristic),preference('characteristics',characteristic));
    if(choice.conflict&&!unresolved.includes('characteristics'))unresolved.push('characteristics');
    return choice.value?[choice.value]:[];
  });
  return {fields,unresolved};
}
function select<T>(claims:readonly Claim[],prior:T|undefined,value:(c:Claim)=>T,
  definitive?:(claims:readonly Claim[])=>Claim[]|undefined){
  if(!claims.length)return {value:undefined,conflict:false,selected:undefined};
  // A higher-precedence statement decides; it is not a conflict with the claims it supersedes.
  const confirmed=definitive?.(claims);
  const contenders=confirmed?.length?confirmed:claims;
  const rank=Math.max(...contenders.map(precedence)),candidates=contenders.filter(c=>precedence(c)===rank);
  const latest=candidates.flatMap(c=>c.publicationDate?[bounds(c.publicationDate)[0]]:[]).sort().at(-1);
  const preferred=latest?candidates.filter(c=>!c.publicationDate||bounds(c.publicationDate)[1]>=latest):candidates;
  const conflict=preferred.some(c=>!same(value(c),value(preferred[0]!)));
  const retained=conflict?candidates.find(c=>same(value(c),prior)):undefined;
  const selected=retained??[...preferred].sort((a,b)=>a.key.localeCompare(b.key))[0]!;
  return {value:value(selected),conflict:conflict||Boolean(confirmed?.length&&claims.some(c=>
    c.markedReview&&!contenders.includes(c)&&!same(value(c),value(selected)))),selected};
}
