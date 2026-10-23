/** Applications keep opaque domain snapshots; shared policy owns history. */
export const PANEL_STACK_LIMIT=50;
export function pushPanelSnapshot<T>(stack:readonly T[],current:T,currentKey:string|undefined,nextKey?:string):T[]{
  return !currentKey||currentKey===nextKey?[...stack]:[...stack.slice(-(PANEL_STACK_LIMIT-1)),current];
}
