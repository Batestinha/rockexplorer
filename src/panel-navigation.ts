/** Applications keep opaque domain snapshots; shared policy owns history. */
export const PANEL_STACK_LIMIT=50;
export function pushPanelSnapshot<T>(stack:readonly T[],current:T,currentKey:string|undefined,nextKey?:string):T[]{
  return !currentKey||currentKey===nextKey?[...stack]:[...stack.slice(-(PANEL_STACK_LIMIT-1)),current];
}

/** Where Back leads from a record panel, the same in every application (2026-11-20): only somewhere to go back to gets
 * a Back button. A previous record is named; results and the list say so. Opened straight from the map, the panel has
 * no Back: Close returns to the map. Applications translate the label. */
export type RecordPanelBackTarget={kind:'record';name?:string|undefined}|{kind:'results'}|{kind:'list'};
export function recordPanelBackLabel(target:RecordPanelBackTarget|undefined):{key:string;values?:Record<string,string>}|undefined{
  if(!target)return undefined;
  if(target.kind==='results')return {key:'Back to results'};
  if(target.kind==='list')return {key:'Back to list'};
  return target.name?{key:'Back to {name}',values:{name:target.name}}:{key:'Previous object'};
}
