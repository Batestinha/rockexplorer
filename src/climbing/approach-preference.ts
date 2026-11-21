import {TOBLER_EXPOSURE_PENALTY,type ApproachExposureRating} from './approach-metrics.js';
import type {ApproachPreferenceBasisSchema} from './model.js';
import type {z} from 'zod';

/** A sector's preferred approach, decided by the owner (approach derivations, 2026-11-19).
 *
 * The user: "a prefered approach should be calculated as well ... When a sector is mono approach, it is automatically the
 * prefered. the preferd approach calculation reruns when new aproaches are added." Praia da Aroeira (11-19): "the prefered
 * approach being used completely errouneously" — a fixed exposure → steepness → distance ranking chose the walk to the
 * Espigão cliff by 18 m with every rating UNKNOWN.
 *
 * 1. Candidates are destination-aware: only an approach that ENDS on this sector's border (its terminal) can be preferred.
 * 2. A sector with ONE walk prefers it automatically, whatever its end ("When a sector is mono approach, it is
 *    automatically the prefered"); otherwise a single reaching candidate is preferred. Only a walk counts: a text-only
 *    approach (a description without a line) can neither be drawn nor end on the border (Praia da Ursa, 11-19: one walk
 *    and four text-only producer approaches).
 * 3. Otherwise a source-stated preference wins (a person's choice is a correction, kept by resolution and never touched here).
 * 4. Otherwise the lowest Tobler walking time on the terrain, with an exposure penalty; candidates with known exposure are
 *    compared among themselves; if exposure is unknown for all, the lowest time still wins (basis COMPUTED_EXPOSURE_UNKNOWN,
 *    e7 2026-11-19: the DEM gives a real time). Ties: shorter distance, then id.
 * 5. With no time for any candidate, nothing is preferred: no ranking on UNKNOWN alone. */
export type PreferenceBasis=z.infer<typeof ApproachPreferenceBasisSchema>;
export type PreferenceCandidate={approachId:string;
  /** The approach has a walk (a line to draw and measure); a text-only approach does not. */
  drawable:boolean;
  /** The approach's stored end is on this sector's border (terminal ON_BORDER, CROSSED or EXTENDED). */
  endsOnSector:boolean;
  /** A preference this pass must respect: a person's (correction or legacy) or the source's. */
  fixed:{preferred:boolean;tier:number|null}|null;sourceStated:boolean;
  toblerSeconds:number|null;exposure:ApproachExposureRating;distanceMetres:number|null};
export type PreferenceDecision={approachId:string;preferred:boolean;tier:number|null;basis:PreferenceBasis};

const TIE_SECONDS=1;
/** `unknownRanksModerate` (exposure v2, e7 Q4): every timed candidate is compared, an UNKNOWN exposure costing as MODERATE
 * (×1.15) in the ranking only; it is never shown as moderate. Off, only known exposures compete (2.4.4). */
export function decideSectorPreference(candidates:readonly PreferenceCandidate[],options:{unknownRanksModerate?:boolean}={}):PreferenceDecision[]{
  const byTime=(list:readonly PreferenceCandidate[])=>rankByTime(list,options.unknownRanksModerate===true);
  const sorted=[...candidates].sort((a,b)=>a.approachId.localeCompare(b.approachId));
  const reaching=sorted.filter(c=>c.endsOnSector);
  const out=new Map<string,PreferenceDecision>(sorted.map(c=>[c.approachId,{approachId:c.approachId,preferred:false,tier:null,basis:'NOT_CANDIDATE'}]));
  // A person's or the source's choice stands: the derivation only ranks the remaining approaches behind it.
  const fixedPreferred=reaching.find(c=>c.fixed?.preferred);
  const ranked=(order:readonly PreferenceCandidate[],basis:PreferenceBasis,first:PreferenceCandidate|undefined,taken=0)=>{
    let tier=Math.max(taken,...sorted.map(c=>c.fixed?.tier??0))+1;
    for(const c of order){if(c.fixed)continue;
      out.set(c.approachId,{approachId:c.approachId,preferred:c===first,tier:tier++,basis:c===first?basis:'COMPUTED'});}
  };
  if(fixedPreferred){ranked(byTime(reaching.filter(c=>!c.fixed)),'COMPUTED',undefined);return [...out.values()];}
  const walks=sorted.filter(c=>c.drawable);
  if(walks.length===1&&!walks[0]!.fixed){out.set(walks[0]!.approachId,{approachId:walks[0]!.approachId,preferred:true,tier:1,basis:'SINGLE_CANDIDATE'});return [...out.values()];}
  // A person's ranking of an approach as not preferred stands too: only the free reaching approaches are decided here.
  const free=reaching.filter(c=>!c.fixed);
  if(reaching.length===1&&free.length===1){out.set(free[0]!.approachId,{approachId:free[0]!.approachId,preferred:true,tier:1,basis:'SINGLE_CANDIDATE'});return [...out.values()];}
  if(!free.length)return [...out.values()];
  const stated=free.find(c=>c.sourceStated);
  if(stated){out.set(stated.approachId,{approachId:stated.approachId,preferred:true,tier:1,basis:'SOURCE_STATED'});
    ranked(byTime(free.filter(c=>c!==stated)),'COMPUTED',undefined,1);return [...out.values()];}
  const timed=free.filter(c=>c.toblerSeconds!==null);
  if(!timed.length){for(const c of free)out.set(c.approachId,{approachId:c.approachId,preferred:false,tier:null,basis:'NO_TERRAIN'});return [...out.values()];}
  const known=timed.filter(c=>c.exposure!=='UNKNOWN');
  const pool=known.length&&!options.unknownRanksModerate?known:timed,order=byTime(pool),best=order[0]!;
  ranked([...order,...byTime(free.filter(c=>!pool.includes(c)))],known.length?'COMPUTED':'COMPUTED_EXPOSURE_UNKNOWN',best);
  return [...out.values()];
}
const score=(c:PreferenceCandidate,unknownRanksModerate=false)=>c.toblerSeconds===null?Infinity:
  c.toblerSeconds*TOBLER_EXPOSURE_PENALTY[unknownRanksModerate&&c.exposure==='UNKNOWN'?'MODERATE':c.exposure];
function rankByTime(candidates:readonly PreferenceCandidate[],unknownRanksModerate:boolean){
  return [...candidates].sort((a,b)=>{const d=score(a,unknownRanksModerate)-score(b,unknownRanksModerate);if(Math.abs(d)>TIE_SECONDS)return d;
    return (a.distanceMetres??Infinity)-(b.distanceMetres??Infinity)||a.approachId.localeCompare(b.approachId);});
}
