import {FRENCH_ROUTE_GRADES,StatedGradeSchema} from './route-grades.js';
import {z} from 'zod';
import {ObservationBasisSchema} from './characteristic-details.js';

const Id=z.string().trim().min(1).max(512);
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/u).refine(value=>{
  const parsed=new Date(value+'T00:00:00Z');return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
},'A date must be a real calendar date');
const monthDay=z.string().regex(/^\d{2}-\d{2}$/u).refine(v=>date.safeParse('2000-'+v).success,'A recurring date must be a real month and day');
const entry=ObservationBasisSchema.extend({id:Id}).strict();
export const AccessRuleSchema=entry.extend({
  kind:z.enum(['CLOSURE','CAPACITY_LIMIT','PERMISSION','SITE_PRACTICE']),
  mandatory:z.boolean().optional(),
  recurrence:z.object({start:monthDay,end:monthDay}).strict().optional(),
  validFrom:date.optional(),validUntil:date.optional(),
  capacity:z.object({maximum:z.number().int().nonnegative().max(100000),
    unit:z.enum(['CLIMBERS_PER_SECTOR','CLIMBERS_PER_PLACE','PEOPLE_PER_GROUP','VEHICLES'])}).strict().optional(),
  reason:z.string().trim().min(1).max(2000).optional(),
}).strict().superRefine((value,ctx)=>{
  if(value.validFrom&&value.validUntil&&value.validFrom>value.validUntil)ctx.addIssue({code:'custom',message:'The rule end precedes its start'});
  if(value.kind!=='CAPACITY_LIMIT'&&value.capacity)ctx.addIssue({code:'custom',message:'Only a capacity rule has a numeric limit'});
});
export const HistoryEventSchema=entry.extend({
  kind:z.enum(['FIRST_ASCENT','OPENED','EQUIPPED','FIRST_FREE_ASCENT','REBOLTED','DEVELOPMENT']),
  people:z.array(z.string().trim().min(1).max(240)).max(32).optional(),
  dateText:z.string().trim().min(1).max(240).optional(),
  from:date.optional(),until:date.optional(),
  material:z.string().trim().min(1).max(240).optional(),
  belayId:Id.optional(),
}).strict().refine(v=>!v.from||!v.until||v.from<=v.until,'The event end precedes its start');
export const EquipmentConditionSchema=entry.extend({
  component:z.enum(['BOLTS','BELAY','ANCHOR','OTHER']).optional(),
  condition:z.enum(['GOOD','WORN','CORRODED','MISSING','UNSAFE','UNKNOWN']).optional(),
  material:z.string().trim().min(1).max(240).optional(),
  belayId:Id.optional(),
}).strict();
export const DescentInstructionSchema=entry.extend({
  kind:z.enum(['DOWNCLIMB','WALK','RAPPEL','LOWER_OFF']).optional(),
  lengthMetres:z.number().finite().positive().max(100000).optional(),
}).strict();
/** A publisher's category is a source statement, independent of protection and pitch structure. */
export const SourceClassificationSchema=entry.extend({
  kind:z.enum(['STYLE','TYPE']),
  text:z.string().trim().min(1).max(240),
}).strict();
/** A published grade expression is evidence of what was printed, independent of normalized difficulty. */
export const SourceGradeReadingSchema=entry.extend({
  kind:z.enum(['TABLE','PHOTO_CAPTION','SCHEMATIC','HIGHLIGHT']),
  text:z.string().trim().min(1).max(2000),
}).strict();
// The decision is atomic. Retain the source baseline snapshot even if a vote
// later changes the effective grade. An option never normalizes printed prose.
const decision=entry.extend({sourceId:Id,evidenceIds:z.array(Id).min(1).max(64)});
export const DisciplineDecisionSchema=decision.extend({kind:z.enum(['DWS','ROPED'])}).strict();
const ExactGradeSchema=z.object({system:z.literal('French'),value:z.enum(FRENCH_ROUTE_GRADES)}).strict();
export const GradeApplicationSchema=decision.extend({
  baseline:StatedGradeSchema.nullable(),
  unconditional:z.literal('BASELINE').nullable(),
  options:z.array(z.object({condition:z.string().trim().min(1).max(240),
    grade:z.union([z.literal('BASELINE'),ExactGradeSchema])}).strict()).max(64),
}).strict().superRefine((v,ctx)=>{
  const usesBaseline=v.options.some(o=>o.grade==='BASELINE');
  if((usesBaseline||v.unconditional)&&!v.baseline)
    ctx.addIssue({code:'custom',message:'A baseline reference requires a stated baseline'});
  if(usesBaseline&&v.unconditional)
    ctx.addIssue({code:'custom',message:'A conditional baseline cannot also be unconditional'});
});
export const MAX_SOURCE_GRADE_READINGS=64;
const entries=<T extends z.ZodType<{id:string}>>(schema:T,bound=64)=>z.array(schema).max(bound)
  .refine(values=>new Set(values.map(v=>v.id)).size===values.length,'Each entry has a unique stable identity');
/** Optional additions preserve old serialized records. These are assembled
 * records, not a bag of source fields. Every statement retains its own context. */
export const RecordInformationSchema=z.object({schemaVersion:z.literal(1),
  accessRules:entries(AccessRuleSchema).optional(),history:entries(HistoryEventSchema).optional(),
  equipment:entries(EquipmentConditionSchema).optional(),descents:entries(DescentInstructionSchema).optional(),
  disciplines:z.array(DisciplineDecisionSchema).length(1).optional(),
  gradeApplications:z.array(GradeApplicationSchema).length(1).optional(),
  classifications:entries(SourceClassificationSchema).optional(),
  gradeReadings:entries(SourceGradeReadingSchema,MAX_SOURCE_GRADE_READINGS).optional(),
}).strict();
export type RecordInformation=z.infer<typeof RecordInformationSchema>;
export type RecordInformationField=Exclude<keyof RecordInformation,'schemaVersion'>;
export const INFORMATION_FIELDS=['accessRules','history','equipment','descents','classifications','gradeReadings','disciplines','gradeApplications'] as const;
export const STRUCTURED_EQUIPMENT_FIELDS=['component','condition','material','belayId'] as const;
export const INFORMATION_SUBJECTS={
  accessRules:['REGION','AREA','SECTOR','BOULDER','CLIFF','PROBLEM','ROUTE','PITCH','PARKING','APPROACH','PATH_SEGMENT','CLIMBING_FACILITY'],
  history:['PROBLEM','ROUTE','PITCH'],equipment:['PROBLEM','ROUTE','PITCH'],descents:['BOULDER','CLIFF','PROBLEM','ROUTE','PITCH'],
  disciplines:['ROUTE','PITCH'],gradeApplications:['ROUTE','PITCH'],
  classifications:['PROBLEM','ROUTE','PITCH'],gradeReadings:['PROBLEM','ROUTE','PITCH'],
} as const;
export function informationAppliesTo(field:RecordInformationField,kind:string):boolean{
  return (INFORMATION_SUBJECTS[field] as readonly string[]).includes(kind);
}
export function recordInformationIssues(kind:string,value:RecordInformation|undefined):string[]{
  const issues:string[]=[];
  for(const key of INFORMATION_FIELDS)if(value?.[key]?.length&&!informationAppliesTo(key,kind))
    issues.push(`${key} does not apply to ${kind}`);
  // A boulder problem can retain an equipment observation without taking on the roped equipment model.
  if(kind==='PROBLEM'&&value?.equipment?.some(entry=>STRUCTURED_EQUIPMENT_FIELDS.some(field=>entry[field]!==undefined)))
    issues.push('Structured equipment belongs to a route or pitch');
  return issues;
}
export function assertRecordInformation(kind:string,value:RecordInformation|undefined):void{
  const [issue]=recordInformationIssues(kind,value);
  if(issue)throw new Error(issue);
}

export function sourceStatesMultipitch(information:RecordInformation|undefined):boolean{
  return information?.classifications?.some(entry=>entry.kind==='TYPE'&&/^multi[ -]?pitch$/iu.test(entry.text))??false;
}
