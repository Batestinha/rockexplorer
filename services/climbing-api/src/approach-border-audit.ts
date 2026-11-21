import {approachPresentation} from '../../../dist/climbing/access-presentation.js';
import {approachBorderCheck,type ApproachBorderProblem} from '../../../dist/climbing/approach-terminal.js';
import type {RecordState} from '../../../dist/climbing/record-state.js';
import {rockTargetOutline,sectorHasOwnBorder,type PublishedOutline} from './approach-terminals.js';

/** The border audit (2.4.6, the user via e7 on Ponta Atlântica: approaches end at the sector border). Read-only: every
 * active approach of an active sector, drawn exactly as core presents it, is checked against the sector's CURRENT
 * published outline. A failure is loud (`ok: false`):
 * - a drawn walk that starts inside, enters the sector before its end, or ends off the outline;
 * - a stored cut that no longer lands on the drawn walk (core then draws nothing rather than the whole walk);
 * - a stored end computed against an older outline.
 * A walk that starts inside is not drawn by design, and one that stops short (UNREACHED) is drawn as delivered and marked
 * "ends N m short": both are listed, not failed; the producer has their findings. */
export type BorderAuditEntry={approachId:string;sectorId:string;name:string;outcome:string|null;drawn:boolean;
  problem:ApproachBorderProblem|'CUT_MISSED'|'OUTLINE_STALE'|null;metres:number|null};
export type BorderAudit={ok:boolean;approaches:number;drawn:number;notDrawn:Record<string,number>;failures:BorderAuditEntry[];
  /** Drawn as delivered, marked "ends N m short", with a finding for the producer: known, not failed. */
  endsShort:BorderAuditEntry[];outcomes:Record<string,number>};

const active=(s:RecordState|undefined):s is RecordState=>Boolean(s&&s.record.stage!=='ARCHIVED');
/** A drawn walk whose first arrival is followed by less than this is on the border: the owner's terminal stores ends to
 * 2 cm, and a walk may keep a near-duplicate last vertex (Outão-Mar 89819ceb, 11-20 preview: 0.0 m past its arrival). */
export const BORDER_TOLERANCE_METRES=0.05;

export function auditApproachBorders(graph:ReadonlyMap<string,RecordState>,outlines:ReadonlyMap<string,PublishedOutline>):BorderAudit{
  const records=new Map([...graph].map(([id,s])=>[id,s.record]));
  const failures:BorderAuditEntry[]=[],endsShort:BorderAuditEntry[]=[],notDrawn:Record<string,number>={},outcomes:Record<string,number>={};
  let approaches=0,drawn=0;
  for(const state of [...graph.values()].sort((a,b)=>a.record.id.localeCompare(b.record.id))){
    const r=state.record;if(r.kind!=='APPROACH'||!active(state)||!r.sectorId||!active(graph.get(r.sectorId)))continue;
    approaches++;const terminal=r.approachTerminal,rockTarget=rockTargetOutline(r,graph),outline=rockTarget??outlines.get(r.sectorId),outcome=terminal?.outcome??null;
    outcomes[outcome??'NONE']=(outcomes[outcome??'NONE']??0)+1;
    const entry=(problem:BorderAuditEntry['problem'],metres:number|null,isDrawn:boolean):BorderAuditEntry=>({approachId:r.id,sectorId:r.sectorId!,
      name:r.name,outcome,drawn:isDrawn,problem,metres:metres===null?null:Math.round(metres*10)/10});
    let presented;try{presented=approachPresentation(r,records);}catch{presented=null;}
    if(!presented){
      const reason=!r.segmentIds.length?'NO_WALK':outcome==='STARTS_INSIDE'?'STARTS_INSIDE':terminal?.cut?'CUT_MISSED':'NOT_PRESENTABLE';
      notDrawn[reason]=(notDrawn[reason]??0)+1;
      if(reason==='CUT_MISSED')failures.push(entry('CUT_MISSED',null,false));
      continue;
    }
    drawn++;
    if(!outline)continue;
    // 2.9.0: on a sector with no border of its own a delivered walk keeps its own end (no stored end): nothing to check it
    // against. Stored cuts and short ends there are still checked.
    if(!terminal&&!rockTarget&&!sectorHasOwnBorder(graph.get(r.sectorId)!.record))continue;
    if(terminal&&terminal.outlineSha256!==outline.sha256){failures.push(entry('OUTLINE_STALE',null,true));continue;}
    const check=approachBorderCheck(presented.coordinates,outline.footprint);
    if(check.ok||check.problem==='ENTERS_BEFORE_END'&&check.metres!==null&&check.metres<=BORDER_TOLERANCE_METRES)continue;
    // The stored end says the walk stops short by this much, and core marks it so: listed, the producer has the finding.
    if(check.problem==='ENDS_OFF_BORDER'&&outcome==='UNREACHED'&&terminal!.gapMetres!==null&&check.metres!==null&&Math.abs(check.metres-terminal!.gapMetres)<=1){
      endsShort.push(entry(check.problem,check.metres,true));continue;}
    failures.push(entry(check.problem,check.metres,true));
  }
  return {ok:failures.length===0,approaches,drawn,notDrawn,failures,endsShort,outcomes};
}
