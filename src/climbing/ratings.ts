import {z} from 'zod';
import {FRENCH_ROUTE_GRADES,StatedGradeSchema} from './route-grades.js';

/** The owner and every consumer use this exact version of the voting policy. */
export const RATING_POLICY='rocksuite.ratings.v2' as const;
export const CONSENSUS_VOTERS=5;
export const FONT_GRADES=['1','2','3','3+','4','4+','5','5+',...['6','7','8','9'].flatMap(n=>['A','A+','B','B+','C','C+'].map(l=>n+l))] as const;
export const GradeScaleSchema=z.enum(['FONT','FRENCH']);
export type GradeScale=z.infer<typeof GradeScaleSchema>;
export const gradeScaleValues=(scale:GradeScale):readonly string[]=>scale==='FONT'?FONT_GRADES:FRENCH_ROUTE_GRADES;
export function voteGradeRank(value:string,scale:GradeScale):number|null{
  const normalized=scale==='FONT'?value.trim().toUpperCase():value.trim().toLowerCase();
  const rank=gradeScaleValues(scale).indexOf(normalized);return rank<0?null:rank;
}
const Id=z.string().min(1).max(512).regex(/^[^\s\x00-\x1f\x7f]+$/u);
/** No comments, visibility, date of ascent, names or other private logbook data cross this boundary.
 * RockDB authenticates eligibility and explicit consent. WITHDRAW is a durable tombstone. */
export const CommunityVoteEventV1Schema=z.object({
  contract:z.literal('rocksuite.community-vote.v1'),eventId:z.string().uuid(),
  climbId:Id,voterId:z.string().uuid(),revision:z.number().int().positive().safe(),
  operation:z.enum(['UPSERT','WITHDRAW']),eligibleCompletedAscent:z.boolean(),consented:z.boolean(),
  scale:GradeScaleSchema,grade:z.string().max(20).nullable(),quality:z.number().finite().min(0).max(3).nullable(),
}).strict().superRefine((event,ctx)=>{
  if(event.operation==='UPSERT'&&(!event.eligibleCompletedAscent||!event.consented))
    ctx.addIssue({code:'custom',message:'A vote requires an eligible completed ascent and consent'});
  if(event.operation==='WITHDRAW'&&(event.grade!==null||event.quality!==null))
    ctx.addIssue({code:'custom',message:'A withdrawal cannot contain votes'});
  if(event.grade!==null&&voteGradeRank(event.grade,event.scale)===null)
    ctx.addIssue({code:'custom',message:'A vote is one grade on the climb scale, never a range'});
});
export type CommunityVoteEventV1=z.infer<typeof CommunityVoteEventV1Schema>;
/** A retained consensus decision establishes the permanent lock, never votes
 * or a current grade. This separate event cannot manufacture voter identities. */
export const ConsensusHistoryEventV1Schema=z.object({contract:z.literal('rocksuite.consensus-history.v1'),
  eventId:z.string().uuid(),climbId:Id,gradeEverEstablished:z.boolean(),qualityEverEstablished:z.boolean(),
  evidenceReferences:z.array(Id).min(1).max(1000)}).strict()
  .refine(e=>e.gradeEverEstablished||e.qualityEverEstablished,'History can only establish a lock');
export const RatingStatusSchema=z.enum(['CONSENSUS','PROVISIONAL','SOURCE','CREATION','UNSCALED','NONE']);
const Summary={status:RatingStatusSchema,voters:z.number().int().nonnegative(),everEstablished:z.boolean()};
export const ResolvedRatingsSchema=z.object({
  policy:z.literal(RATING_POLICY),
  grade:z.object({...Summary,value:StatedGradeSchema.nullable(),lower:z.string().nullable(),upper:z.string().nullable(),
    baseline:StatedGradeSchema.nullable(),editableInRockDev:z.boolean()}).strict(),
  quality:z.object({...Summary,value:z.number().finite().min(0).max(3).nullable(),
    baseline:z.object({stars:z.number().finite().nonnegative(),outOf:z.number().finite().positive().optional()}).strict().nullable()}).strict(),
}).strict();
export type ResolvedRatings=z.infer<typeof ResolvedRatingsSchema>;
/** Aggregates are owner state. Voter identities never enter public records or offline exports. */
export const RatingAuthoritySchema=z.object({
  gradeEverEstablished:z.boolean(),qualityEverEstablished:z.boolean(),
  grade:z.object({lower:z.string(),upper:z.string(),voters:z.number().int().positive()}).strict().nullable(),
  quality:z.object({value:z.number().finite().min(0).max(3),voters:z.number().int().positive()}).strict().nullable(),
}).strict();
export type RatingAuthority=z.infer<typeof RatingAuthoritySchema>;
export const emptyRatingAuthority=():RatingAuthority=>({gradeEverEstablished:false,qualityEverEstablished:false,grade:null,quality:null});
export function aggregateVotes(votes:readonly CommunityVoteEventV1[],scale:GradeScale,previous:RatingAuthority=emptyRatingAuthority()):RatingAuthority{
  const byVoter=new Map<string,CommunityVoteEventV1>();
  for(const raw of votes){const vote=CommunityVoteEventV1Schema.parse(raw),old=byVoter.get(vote.voterId);
    if(!old||vote.revision>old.revision||vote.revision===old.revision&&vote.eventId>old.eventId)byVoter.set(vote.voterId,vote);}
  const active=[...byVoter.values()].filter(v=>v.operation==='UPSERT'&&v.eligibleCompletedAscent&&v.consented);
  const ranks=active.flatMap(v=>v.grade===null||v.scale!==scale?[]:[voteGradeRank(v.grade,scale)!]).sort((a,b)=>a-b);
  const quality=active.flatMap(v=>v.quality===null?[]:[v.quality]);
  const values=gradeScaleValues(scale);
  return {gradeEverEstablished:previous.gradeEverEstablished||ranks.length>=CONSENSUS_VOTERS,
    qualityEverEstablished:previous.qualityEverEstablished||quality.length>=CONSENSUS_VOTERS,
    grade:ranks.length?{lower:values[ranks[Math.floor((ranks.length-1)/2)]!]!,upper:values[ranks[Math.floor(ranks.length/2)]!]!,voters:ranks.length}:null,
    quality:quality.length?{value:quality.reduce((a,b)=>a+b,0)/quality.length,voters:quality.length}:null};
}
export function resolveRatings(input:{kind:string;createdByHuman:boolean;baseline:z.infer<typeof StatedGradeSchema>|null;
  sourceQuality:{stars:number;outOf?:number|undefined}|null;authority?:RatingAuthority|undefined}):ResolvedRatings{
  const a=input.authority??emptyRatingAuthority(),g=a.grade,q=a.quality;
  const communityGrade=a.gradeEverEstablished&&g!==null,communityQuality=a.qualityEverEstablished&&q!==null;
  const gradeValue=communityGrade?{system:input.kind==='PROBLEM'?'Font':'French',value:g.lower===g.upper?g.lower:`${g.lower}–${g.upper}`}:
    a.gradeEverEstablished?null:input.baseline;
  const qualityValue=communityQuality?q.value:a.qualityEverEstablished?null:input.sourceQuality?.outOf===undefined?null:
    input.sourceQuality.stars*3/input.sourceQuality.outOf;
  return ResolvedRatingsSchema.parse({policy:RATING_POLICY,
    grade:{value:gradeValue,lower:communityGrade?g.lower:null,upper:communityGrade?g.upper:null,baseline:input.baseline,
      voters:g?.voters??0,everEstablished:a.gradeEverEstablished,editableInRockDev:input.createdByHuman&&!a.gradeEverEstablished,
      status:communityGrade?(g.voters>=CONSENSUS_VOTERS?'CONSENSUS':'PROVISIONAL'):a.gradeEverEstablished||!input.baseline?'NONE':input.createdByHuman?'CREATION':'SOURCE'},
    quality:{value:qualityValue,baseline:input.sourceQuality,voters:q?.voters??0,everEstablished:a.qualityEverEstablished,
      status:communityQuality?(q.voters>=CONSENSUS_VOTERS?'CONSENSUS':'PROVISIONAL'):a.qualityEverEstablished||!input.sourceQuality?'NONE':qualityValue===null?'UNSCALED':'SOURCE'}});
}
