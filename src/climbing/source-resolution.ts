import type {RecordFields} from './model.js';
import {z} from 'zod';

/** Publication precision stays intact; an edition year never invents a day. */
export const PublicationDateSchema=z.string().regex(/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/u).refine(value=>{
  const [year,month='01',day='01']=value.split('-');
  const date=new Date(`${year}-${month}-${day}T00:00:00Z`);
  return Number(year)>0&&Number.isFinite(date.valueOf())&&date.toISOString().startsWith(`${year}-${month}-${day}`);
},'Invalid publication date');
const bounds=(value:string)=>[value.length===4?value+'-01-01':value.length===7?value+'-01':value,
  value.length===4?value+'-12-31':value.length===7?value+'-31':value] as const;

type Claim={key:string;fields:RecordFields;publicationDate?:string|null|undefined;assertedFields?:readonly (keyof RecordFields)[]|undefined};
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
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
        const choice=select(entries,prior?.[property],c=>(c.fields[key] as Record<string,unknown>)[property]);
        if(choice.conflict&&!unresolved.includes(key))unresolved.push(key);
        result[property]=entries.length?choice.value:(candidates[0]!.fields[key] as Record<string,unknown>)[property];
      }
      (fields as Record<string,unknown>)[key]=result;
    }else{
      const choice=select(candidates,previous[key],c=>c.fields[key]);
      if(choice.conflict)unresolved.push(key);
      (fields as Record<string,unknown>)[key]=choice.value;
      if(key==='line'){
        const paired=select(candidates,previous.line,c=>c.fields.line).selected;
        if(paired?.fields.pathSections)fields.pathSections=paired.fields.pathSections;
        else delete fields.pathSections;
      }
    }
  }
  // Characteristics are independently stated fields. A newer rock type cannot
  // erase an older source's quality merely by replacing the array container.
  const characteristicKeys=new Set(claims.flatMap(c=>c.fields.characteristics.map(value=>value.key)));
  fields.characteristics=[...characteristicKeys].flatMap(characteristic=>{
    const relevant=claims.filter(c=>c.fields.characteristics.some(v=>v.key===characteristic));
    const prior=previous.characteristics.find(v=>v.key===characteristic);
    const choice=select(relevant,prior,c=>c.fields.characteristics.find(v=>v.key===characteristic));
    if(choice.conflict&&!unresolved.includes('characteristics'))unresolved.push('characteristics');
    return choice.value?[choice.value]:[];
  });
  return {fields,unresolved};
}
function select<T>(candidates:readonly Claim[],prior:T|undefined,value:(c:Claim)=>T){
  if(!candidates.length)return {value:undefined,conflict:false,selected:undefined};
  const latest=candidates.flatMap(c=>c.publicationDate?[bounds(c.publicationDate)[0]]:[]).sort().at(-1);
  const preferred=latest?candidates.filter(c=>!c.publicationDate||bounds(c.publicationDate)[1]>=latest):candidates;
  const conflict=preferred.some(c=>!same(value(c),value(preferred[0]!)));
  const retained=conflict?candidates.find(c=>same(value(c),prior)):undefined;
  const selected=retained??[...preferred].sort((a,b)=>a.key.localeCompare(b.key))[0]!;
  return {value:value(selected),conflict,selected};
}
