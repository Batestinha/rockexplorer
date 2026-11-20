import {resolveRecordState,canonicalValue,type RecordState} from '../../../dist/climbing/record-state.js';
import {pathKey} from '../../../dist/climbing/unverified.js';

/** Read-only check of unverified readings (docs/rocksuite-unverified-readings.md): every stored `verification` is what
 * the owner's rules derive from the record's contributions now, and every mark names a source that still marks it.
 * Counts the marked paths by field, reason and source. */
export type UnverifiedAudit={ok:boolean;records:number;marked:number;paths:number;
  byField:Record<string,number>;byReason:Record<string,number>;bySource:Record<string,number>;contributionsMarking:number;
  failures:{recordId:string;problem:'STALE_VERIFICATION'|'MARK_WITHOUT_SOURCE';path?:string}[]};
export function auditUnverifiedReadings(graph:ReadonlyMap<string,RecordState>):UnverifiedAudit{
  const audit:UnverifiedAudit={ok:true,records:graph.size,marked:0,paths:0,byField:{},byReason:{},bySource:{},contributionsMarking:0,failures:[]};
  const bump=(o:Record<string,number>,key:string)=>{o[key]=(o[key]??0)+1;};
  for(const [id,state] of graph){
    const marking=state.contributions.filter(c=>!c.withdrawn&&c.unverified?.length).length;
    audit.contributionsMarking+=marking;
    const stored=state.record.verification;
    // Only records that hold or carry a mark can differ; the rest are not re-resolved.
    if(!marking&&!stored&&!state.priorEditions?.some(c=>c.unverified?.length))continue;
    const derived=resolveRecordState(state).verification;
    if(canonicalValue(stored??null)!==canonicalValue(derived??null))audit.failures.push({recordId:id,problem:'STALE_VERIFICATION'});
    if(!stored)continue;
    audit.marked++;
    for(const entry of stored.unverified){
      audit.paths++;bump(audit.byField,pathKey(entry));bump(audit.byReason,entry.reason);
      for(const source of entry.sourceIds)bump(audit.bySource,source);
      const held=state.contributions.some(c=>!c.withdrawn&&c.unverified?.some(m=>pathKey(m)===pathKey(entry)));
      if(!held)audit.failures.push({recordId:id,problem:'MARK_WITHOUT_SOURCE',path:pathKey(entry)});
    }
  }
  audit.failures=audit.failures.slice(0,500);audit.ok=audit.failures.length===0;
  return audit;
}
