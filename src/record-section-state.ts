import {useCallback,useState} from 'react';
import type {RecordViewV2} from './climbing/record-view.js';
import {normalizeRecordSection,type RecordSection,type RecordSectionOptions} from './climbing/record-sections.js';

/** The section shown for the selected record, the same in every application (2026-11-20):
 * - a newly selected record opens on its own first section;
 * - a section the person chose stays while that record is shown;
 * - Back restores the earlier record's section (restore before selecting it again).
 * The initial value may come from a link ("tab"); a key the record does not show opens its first section.
 * `section` is what the panel shows (undefined until the record's view has loaded); `requested` is what to remember in a
 * link or a Back snapshot (undefined: the record's first section). */
export function useRecordSection(recordId:string|undefined,view:RecordViewV2|undefined,initial?:string|null,options?:RecordSectionOptions){
  const [state,setState]=useState<{id:string|undefined;section:string|undefined}>(()=>({id:recordId,section:initial??undefined}));
  const requested=state.id===recordId?state.section:undefined;
  const section:RecordSection|undefined=view?normalizeRecordSection(requested,view,options):undefined;
  const choose=useCallback((key:string)=>setState({id:recordId,section:key}),[recordId]);
  const restore=useCallback((id:string|undefined,key:string|undefined)=>setState({id,section:key}),[]);
  return {section,requested,choose,restore};
}
