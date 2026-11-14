import {isClimbSourceContribution,protectedClimbContext} from './climb-delivery.js';
import {canonicalValue,resolveRecordState,type RecordState} from './record-state.js';

/** Withdraw only this source's materialisation. Identities, original claims,
 * media bytes, revisions and independent edits remain recoverable. */
export function planSourceWithdrawal(states:ReadonlyMap<string,RecordState>,sourceId:string,only?:ReadonlySet<string>){
  const selected=[...states].filter(([id,s])=>(!only||only.has(id))&&s.contributions.some(c=>!c.withdrawn&&isClimbSourceContribution(c.key,sourceId,c.fields)));
  const independent=(s:RecordState)=>s.createdByHuman||Object.keys(s.corrections).length>0||
    s.contributions.some(c=>!c.withdrawn&&!isClimbSourceContribution(c.key,sourceId,c.fields));
  const released=selected.filter(([,s])=>!independent(s)).map(([id])=>id);
  const protectedIds=protectedClimbContext(states,sourceId,released),changed=new Map<string,RecordState>();
  // Access references, like ancestry, must not be stranded by a source reset.
  const visited=new Set<string>();
  const visit=(id:string)=>{if(visited.has(id))return;visited.add(id);protectedIds.add(id);const r=states.get(id)?.record;
    if(r)for(const target of [r.parentId,r.sectorId,r.parkingId,...r.sectorIds,...r.segmentIds].filter((v):v is string=>Boolean(v)))visit(target);};
  for(const s of states.values())if(s.record.stage!=='ARCHIVED'&&independent(s))for(const id of
    [s.record.sectorId,s.record.parkingId,...s.record.sectorIds,...s.record.segmentIds].filter((v):v is string=>Boolean(v)))visit(id);
  let contributions=0;
  for(const [id,state] of selected){
    if(protectedIds.has(id)&&!independent(state))continue;
    const next={...state,contributions:state.contributions.map(c=>{
      if(c.withdrawn||!isClimbSourceContribution(c.key,sourceId,c.fields))return c;
      contributions++;return {...c,withdrawn:true,revision:c.revision+1};
    })};
    // Old automatic source topology was tagged owner-generated. Withdrawing
    // its only source must not leave an owner-only empty container behind.
    if(!independent(state)){next.generatedByOwner=false;delete next.derivations;}
    next.record=resolveRecordState(next);
    if(canonicalValue(next)!==canonicalValue(state))changed.set(id,{...next,record:{...next.record,revision:state.record.revision+1}});
  }
  return {changed,contributions,protectedIds:[...protectedIds].filter(id=>selected.some(([s])=>s===id)).sort()};
}
