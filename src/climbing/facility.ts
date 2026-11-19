import {z} from 'zod';

const WebUrl=z.string().trim().max(2048).url().refine(value=>/^https?:\/\//u.test(value),'Use an HTTP or HTTPS address');
export const FacilityClimbingFilterSchema=z.enum(['BOULDERING','ROPED','BOTH','BOARDS']);
export const FacilityStatusSchema=z.enum(['OPEN','TEMPORARILY_CLOSED','PLANNED','CLOSED','UNKNOWN']);
export const FacilityAccessSchema=z.enum(['PUBLIC','BOOKING','MEMBERSHIP','PRIVATE','UNKNOWN']);
export const FacilityBoardSchema=z.enum(['KILTER','TENSION','TENSION_2','MOON','QUANTUM','SPRAY','OTHER']);
/** A missing capability stays unknown. Record visibility is independent of
 * whether the public may climb here, and closure never erases the venue. */
export const FacilityDetailsSchema=z.object({
  status:FacilityStatusSchema,access:FacilityAccessSchema,accessNotes:z.string().max(2000),
  address:z.string().max(1000),website:WebUrl.nullable(),openingHours:z.string().max(1000),
  bouldering:z.boolean().nullable(),lead:z.boolean().nullable(),topRope:z.boolean().nullable(),autoBelay:z.boolean().nullable(),
  boards:z.array(FacilityBoardSchema).max(7).refine(v=>new Set(v).size===v.length,'Board types must be unique'),
  verifiedAt:z.string().datetime({offset:true}).nullable(),
  references:z.array(z.object({url:WebUrl,checkedAt:z.string().datetime({offset:true}),note:z.string().max(2000)}).strict()).max(32),
  /** Explicit source identities connect future imports; names and proximity do
   * not create aliases. Multiple boards still belong to the same venue. */
  externalIds:z.array(z.object({source:z.enum(['OSM','ROCK_CLIMBING_PORTUGAL','BOARD_DIRECTORY','OPERATOR','OTHER']),
    id:z.string().trim().min(1).max(512)}).strict()).max(64),
}).strict().superRefine((facility,ctx)=>{
  if(facility.boards.length&&facility.bouldering===false)ctx.addIssue({code:'custom',path:['bouldering'],message:'A climbing board offers bouldering'});
  const ids=facility.externalIds.map(ref=>ref.source+':'+ref.id);
  if(new Set(ids).size!==ids.length)ctx.addIssue({code:'custom',path:['externalIds'],message:'Source identities must be unique'});
});
export type FacilityDetails=z.infer<typeof FacilityDetailsSchema>;
export type FacilityProperty=keyof FacilityDetails;
/** Every facility property, in schema order. */
export const FACILITY_PROPERTIES=FacilityDetailsSchema.innerType().keyof().options as readonly FacilityProperty[];
/** The permanent alias of one explicit outside identity. Only these join imports to a venue. */
export function facilityAlias(ref:{source:string;id:string}):string{return 'facility:'+ref.source+':'+encodeURIComponent(ref.id);}
export function facilityAliases(record:{facility?:{externalIds:readonly {source:string;id:string}[]}|undefined}){
 return record.facility?.externalIds.map(facilityAlias)??[];
}
export const facilityStatusLabels:Record<z.infer<typeof FacilityStatusSchema>,string>={OPEN:'Operating',TEMPORARILY_CLOSED:'Temporarily closed',PLANNED:'Planned',CLOSED:'Closed',UNKNOWN:'Not recorded'};
export const facilityAccessLabels:Record<z.infer<typeof FacilityAccessSchema>,string>={PUBLIC:'Open to the public',BOOKING:'Booking required',MEMBERSHIP:'Public membership',PRIVATE:'Private facility',UNKNOWN:'Not recorded'};
export function emptyFacility():FacilityDetails{return {status:'UNKNOWN',access:'UNKNOWN',accessNotes:'',address:'',website:null,openingHours:'',
  bouldering:null,lead:null,topRope:null,autoBelay:null,boards:[],verifiedAt:null,references:[],externalIds:[]};}
export function facilityCapabilities(facility:FacilityDetails|undefined){
  return {bouldering:facility?.bouldering===true||Boolean(facility?.boards.length),
    roped:facility?.lead===true||facility?.topRope===true||facility?.autoBelay===true};
}
export function publicClimbingFacility(facility:FacilityDetails|undefined):boolean{
  return facility?.status==='OPEN'&&['PUBLIC','BOOKING','MEMBERSHIP'].includes(facility.access);
}
/** Three calendar months, clamped to the last day of the target month. A
 * person's verification or a checked Rockingest reading that established both
 * status and access advances verifiedAt (user decision 2026-11-19); an unchecked
 * source fetch never does. The newest verification counts. */
export function facilityVerification(facility:FacilityDetails|undefined,now=new Date()):{dueAt:string|null;due:boolean}{
  if(!facility?.verifiedAt)return {dueAt:null,due:true};
  const verified=new Date(facility.verifiedAt);
  if(!Number.isFinite(verified.getTime()))return {dueAt:null,due:true};
  const due=new Date(verified),day=due.getUTCDate();
  due.setUTCDate(1);due.setUTCMonth(due.getUTCMonth()+3);
  const last=new Date(Date.UTC(due.getUTCFullYear(),due.getUTCMonth()+1,0)).getUTCDate();
  due.setUTCDate(Math.min(day,last));
  return {dueAt:due.toISOString(),due:now.getTime()>=due.getTime()};
}
/** Search includes the names users know, while the saved values remain stable. */
export const facilityBoardLabels:Record<z.infer<typeof FacilityBoardSchema>,string>={
  KILTER:'Kilter Board',TENSION:'Tension Board',TENSION_2:'Tension Board 2',MOON:'MoonBoard',QUANTUM:'Quantum Board',SPRAY:'Spray wall',OTHER:'Other board',
};
export function facilitySearchText(facility:FacilityDetails|undefined):string{
  return facility?[facility.address,facility.accessNotes,...facility.boards.map(board=>facilityBoardLabels[board])].join(' '):'';
}

export function matchesFacilityFilters(facility:FacilityDetails|undefined,q:{facilityClimbing?:z.infer<typeof FacilityClimbingFilterSchema>|undefined;facilityBoard?:z.infer<typeof FacilityBoardSchema>|undefined}):boolean{
 if(!q.facilityClimbing&&!q.facilityBoard)return true;if(!facility)return false;
 const c=facilityCapabilities(facility);
 return (!q.facilityBoard||facility.boards.includes(q.facilityBoard))&&(!q.facilityClimbing||
  (q.facilityClimbing==='BOULDERING'?c.bouldering:q.facilityClimbing==='ROPED'?c.roped:q.facilityClimbing==='BOTH'?c.bouldering&&c.roped:facility.boards.length>0));
}
