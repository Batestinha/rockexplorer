import type {RecordState} from '../../../dist/climbing/record-state.js';

/** A search area as readers of the record model before 2.17.0 know it: without its exploration details. The guide
 * assembler is such a reader and has no use for them, yet it would refuse a whole snapshot over one field it cannot
 * read. Every other state is returned as it is; the stored state is never changed by presenting it. */
export function withoutExploration<T extends RecordState>(state:T):T{
  const recorded=state.record.searchArea?.exploration,corrected=state.corrections.searchArea?.exploration;
  if(!recorded&&!corrected)return state;
  const plain=<S extends {exploration?:unknown}>(value:S|undefined)=>{if(!value)return value;const {exploration:_exploration,...rest}=value;return rest;};
  return {...state,record:{...state.record,searchArea:plain(state.record.searchArea)},
    corrections:{...state.corrections,...(state.corrections.searchArea?{searchArea:plain(state.corrections.searchArea)}:{})}} as T;
}
