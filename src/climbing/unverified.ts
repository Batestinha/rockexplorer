import {z} from 'zod';
import {CharacteristicKeySchema} from './characteristics.js';
import {INFORMATION_FIELDS} from './record-information.js';
import {RopedClimbSchema,CliffDetailsSchema} from './roped-model.js';
import {canonicalValue} from './canonical-value.js';
import type {ClimbingRecord} from './model.js';

/** UNVERIFIED READINGS (user decision 2026-11-20, "hold until marked"; docs/rocksuite-unverified-readings.md).
 *
 * A producer marks the exact fields it delivers unverified: a settled review root it could not decide
 * (SETTLED_UNREVIEWED), or a doubtful fact automatic mode approved (DOUBTFUL). The owner alone writes the record's
 * `verification`, and only while the SHOWN value comes from such a reading and nothing independent confirms it.
 * Geometry, coordinates and identity keep their own rules. A documented provisional cliff relationship has
 * a scoped mark on the atomic physical relationship, not on the rock's latitude or longitude. */

export const UnverifiedReasonSchema=z.enum(['SETTLED_UNREVIEWED','DOUBTFUL']);
export type UnverifiedReason=z.infer<typeof UnverifiedReasonSchema>;
/** The fields a mark can name. Keyed fields need a key, the others take none (frozen after the 2026-11-20 census). */
export const MARKABLE_FIELDS=['name','description','grade','printedLabel','characteristics','information','roped','cliff','climb'] as const;
export type MarkableField=typeof MARKABLE_FIELDS[number];
const without=(keys:readonly string[],drop:string)=>keys.filter(key=>key!==drop);
export const MARKABLE_KEYS:Readonly<Partial<Record<MarkableField,readonly string[]>>>={
  characteristics:CharacteristicKeySchema.options,
  information:INFORMATION_FIELDS,
  roped:without(RopedClimbSchema.keyof().options,'schemaVersion'),
  cliff:without(CliffDetailsSchema.keyof().options,'schemaVersion'),
  climb:['locationHint','rockId'],
};
/** A field and, for keyed fields, the key within it. The wire takes any spelling so a refusal can name the rule. */
export const UnverifiedPathSchema=z.object({field:z.string().regex(/^[A-Za-z]{1,64}$/u),key:z.string().regex(/^[A-Za-z_]{1,64}$/u).optional()}).strict();
export type UnverifiedPath={field:string;key?:string|undefined};
export const isCliffPlacementMark=(path:UnverifiedPath)=>path.field==='climb'&&path.key==='rockId';
const Evidence=z.array(z.string().min(1).max(512).regex(/^[^\s\x00-\x1f\x7f]+$/u)).min(1).max(64)
  .refine(ids=>new Set(ids).size===ids.length,'Each evidence ID once');
const Note=z.string().trim().min(1).max(200).regex(/^[^\r\n]*$/u,'A note is one line');
/** On a delivered RockSuite record, beside `assertedFields`. */
export const UnverifiedReadingSchema=UnverifiedPathSchema.extend({reason:UnverifiedReasonSchema,note:Note.optional(),evidenceIds:Evidence.optional()}).strict();
export const UnverifiedReadingsSchema=z.array(UnverifiedReadingSchema).min(1).max(100);
export type UnverifiedReading=z.infer<typeof UnverifiedReadingSchema>;
/** The owner's copy on the stored contribution: `since` is when the owner first received this path's mark. */
export const StoredUnverifiedReadingSchema=UnverifiedReadingSchema.extend({since:z.string().datetime({offset:true})}).strict();
export type StoredUnverifiedReading=z.infer<typeof StoredUnverifiedReadingSchema>;

export const pathKey=(path:UnverifiedPath)=>path.key===undefined?path.field:`${path.field}[${path.key}]`;
/** Why this path cannot carry a mark, or undefined. */
export function unverifiedPathIssue(path:UnverifiedPath):'unverified_field_not_markable'|undefined{
  if(!(MARKABLE_FIELDS as readonly string[]).includes(path.field))return 'unverified_field_not_markable';
  const keys=MARKABLE_KEYS[path.field as MarkableField];
  if(keys?(path.key===undefined||!keys.includes(path.key)):path.key!==undefined)return 'unverified_field_not_markable';
  return undefined;
}
const EntryBase=z.object({field:z.enum(MARKABLE_FIELDS),key:z.string().min(1).max(64).optional(),reason:UnverifiedReasonSchema,
  sourceIds:z.array(z.string().min(1).max(240)).min(1).max(64),since:z.string().datetime({offset:true}),note:Note.optional(),evidenceIds:Evidence.optional()}).strict();
export const VerificationEntrySchema=EntryBase.refine(entry=>!unverifiedPathIssue(entry)&&
  (isCliffPlacementMark(entry)?Boolean(entry.evidenceIds):entry.evidenceIds===undefined),'Not a markable path or missing placement evidence');
export type VerificationEntry=z.infer<typeof VerificationEntrySchema>;
/** Owner-issued, like `ratings`, `sourceResolution` and `obsolete`: never accepted from a source or an editor. Absent when
 * nothing shown is unverified. */
export const VerificationSchema=z.object({unverified:z.array(VerificationEntrySchema).min(1).max(100)
  .refine(entries=>new Set(entries.map(pathKey)).size===entries.length,'Each path once')}).strict();
export type Verification=z.infer<typeof VerificationSchema>;
/** A person's "this shown value is right" (Rockdev CONFIRM). It holds only while the shown value hashes the same. */
export const ConfirmationSchema=z.object({field:z.enum(MARKABLE_FIELDS),key:z.string().min(1).max(64).optional(),
  valueSha256:z.string().regex(/^[a-f0-9]{64}$/u),actorId:z.string().min(1).max(240),at:z.string().datetime({offset:true})}).strict();
export type Confirmation=z.infer<typeof ConfirmationSchema>;

type Fields=Partial<Record<string,unknown>>&{characteristics?:readonly {key:string;value:unknown}[]|undefined};
/** The value a path names in a record's (or a claim's) fields; undefined when the record states none. */
export function pathValue(fields:Fields,path:UnverifiedPath):unknown{
  const value=fields[path.field];
  if(isCliffPlacementMark(path)){
    const climb=value as {rockId?:unknown;ownership?:unknown}|undefined;
    return climb?.ownership==='ROCK'&&climb.rockId===fields.parentId?climb.rockId:undefined;
  }
  if(path.field==='characteristics')return fields.characteristics?.find(c=>c.key===path.key)?.value;
  if(path.key!==undefined)return value&&typeof value==='object'?(value as Record<string,unknown>)[path.key]:undefined;
  return value;
}
const stated=(value:unknown)=>value!==undefined&&value!==null&&value!==''&&value!=='UNKNOWN'&&(!Array.isArray(value)||value.length>0);
/** Whether a delivered record states the path: listed in its field mask, or a non-empty value. */
export function statesPath(fields:Fields,assertedFields:readonly string[]|undefined,path:UnverifiedPath):boolean{
  return (assertedFields?assertedFields.includes(path.field)&&(!isCliffPlacementMark(path)||assertedFields.includes('parentId')):true)
    &&stated(pathValue(fields,path));
}

/** The shown value of a path, or `null` when what is shown is not the source's reading (votes decide it, nothing shown). */
function shownValue(record:Pick<ClimbingRecord,'grade'|'ratings'>&Fields,path:UnverifiedPath):unknown{
  if(path.field==='grade'){
    if(record.ratings)return record.ratings.grade.status==='SOURCE'?record.ratings.grade.baseline:null;
    return record.grade;
  }
  if(path.field==='characteristics'&&path.key==='QUALITY'&&record.ratings)
    return ['SOURCE','UNSCALED'].includes(record.ratings.quality.status)?record.ratings.quality.baseline:null;
  return pathValue(record,path);
}
export type MarkingClaim={key:string;sourceId:string;fields:Fields;assertedFields?:readonly string[]|undefined;
  unverified?:readonly StoredUnverifiedReading[]|undefined};
/** Which shown values are unverified readings (owner rules, see docs/rocksuite-unverified-readings.md):
 * 1. the shown value is the marking claim's own value;
 * 2. no independent contribution (another key) states the same value unmarked;
 * 3. no person corrected the field;
 * 4. no person confirmed exactly this value;
 * 5. grade and quality: the shown value is the source's (not a community consensus). */
export function deriveVerification(input:{record:Pick<ClimbingRecord,'grade'|'ratings'|'stage'>&Fields;claims:readonly MarkingClaim[];
  corrections:Readonly<Record<string,unknown>>;confirmations?:readonly Confirmation[]|undefined}):Verification|undefined{
  if(input.record.stage==='ARCHIVED')return undefined;
  const entries=new Map<string,VerificationEntry>();
  for(const claim of input.claims)for(const mark of claim.unverified??[]){
    // Editing another member of the composite climb object cannot confirm the physical parent.
    if(unverifiedPathIssue(mark)||!isCliffPlacementMark(mark)&&Object.hasOwn(input.corrections,mark.field))continue;
    const shown=shownValue(input.record,mark);
    if(!stated(shown)||canonicalValue(shown)!==canonicalValue(pathValue(claim.fields,mark)))continue;
    const key=pathKey(mark);
    const independent=input.claims.some(other=>other.key!==claim.key&&!other.unverified?.some(m=>pathKey(m)===key)&&
      statesPath(other.fields,other.assertedFields,mark)&&canonicalValue(pathValue(other.fields,mark))===canonicalValue(shown));
    if(independent)continue;
    const hash=sha256Hex(canonicalValue(shown));
    if(input.confirmations?.some(c=>pathKey(c)===key&&c.valueSha256===hash))continue;
    const previous=entries.get(key);
    if(previous){
      entries.set(key,{...previous,sourceIds:[...new Set([...previous.sourceIds,claim.sourceId])].slice(0,64),
        since:Date.parse(mark.since)<Date.parse(previous.since)?mark.since:previous.since,
        ...(mark.evidenceIds?{evidenceIds:[...new Set([...previous.evidenceIds??[],...mark.evidenceIds])].sort().slice(0,64)}:{})});
      continue;
    }
    entries.set(key,{field:mark.field as MarkableField,...(mark.key!==undefined?{key:mark.key}:{}),reason:mark.reason,
      sourceIds:[claim.sourceId],since:mark.since,...(mark.note?{note:mark.note}:{}),
      ...(mark.evidenceIds?{evidenceIds:mark.evidenceIds}:{})});
  }
  const unverified=[...entries.values()].sort((a,b)=>pathKey(a).localeCompare(pathKey(b))).slice(0,100);
  return unverified.length?{unverified}:undefined;
}
/** The hash a confirmation binds to: the shown value of the path now. */
export function confirmationValueSha256(record:Pick<ClimbingRecord,'grade'|'ratings'>&Fields,path:UnverifiedPath):string|undefined{
  const shown=shownValue(record,path);
  return stated(shown)?sha256Hex(canonicalValue(shown)):undefined;
}
/** The mark on a shown value, for presentation: `fieldVerification(record,'grade')`, `(record,'characteristics','QUALITY')`. */
export function fieldVerification(record:{verification?:Verification|undefined}|null|undefined,field:MarkableField,key?:string):VerificationEntry|undefined{
  return record?.verification?.unverified.find(entry=>entry.field===field&&entry.key===key);
}

/** The mark for the only source value an ancestry label can display. */
export const DisplayNameVerificationSchema=z.object({unverified:z.array(VerificationEntrySchema.refine(entry=>
  entry.field==='name'||entry.field==='printedLabel','Expected the shown name or printed label mark')).length(1)}).strict();

/** SHA-256 of a string's UTF-8 bytes, as lowercase hex. Synchronous and dependency-free, so the browser and the owner
 * compute the same confirmation hash. */
export function sha256Hex(text:string):string{
  const bytes=new TextEncoder().encode(text),length=Math.ceil((bytes.length+9)/64)*64;
  const padded=new Uint8Array(length);padded.set(bytes);padded[bytes.length]=0x80;
  const view=new DataView(padded.buffer),bits=bytes.length*8;
  view.setUint32(length-8,Math.floor(bits/0x1_0000_0000));view.setUint32(length-4,bits>>>0);
  const h=Uint32Array.from(H0),w=new Uint32Array(64);
  const rotr=(x:number,n:number)=>(x>>>n)|(x<<(32-n));
  for(let offset=0;offset<length;offset+=64){
    for(let i=0;i<16;i++)w[i]=view.getUint32(offset+i*4);
    for(let i=16;i<64;i++){
      const a=w[i-15]!,b=w[i-2]!;
      w[i]=(w[i-16]!+(rotr(a,7)^rotr(a,18)^(a>>>3))+w[i-7]!+(rotr(b,17)^rotr(b,19)^(b>>>10)))>>>0;
    }
    let a=h[0]!,b=h[1]!,c=h[2]!,d=h[3]!,e=h[4]!,f=h[5]!,g=h[6]!,k=h[7]!;
    for(let i=0;i<64;i++){
      const t1=(k+(rotr(e,6)^rotr(e,11)^rotr(e,25))+((e&f)^(~e&g))+K[i]!+w[i]!)>>>0;
      const t2=((rotr(a,2)^rotr(a,13)^rotr(a,22))+((a&b)^(a&c)^(b&c)))>>>0;
      k=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;
    }
    h[0]=(h[0]!+a)>>>0;h[1]=(h[1]!+b)>>>0;h[2]=(h[2]!+c)>>>0;h[3]=(h[3]!+d)>>>0;
    h[4]=(h[4]!+e)>>>0;h[5]=(h[5]!+f)>>>0;h[6]=(h[6]!+g)>>>0;h[7]=(h[7]!+k)>>>0;
  }
  return [...h].map(x=>x.toString(16).padStart(8,'0')).join('');
}
const H0=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
const K=[0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,
  0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,
  0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,
  0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,
  0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,
  0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
