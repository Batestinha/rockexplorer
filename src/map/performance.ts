export type ExplorerMilestone='renderer-created'|'first-useful-map'|'selected-layers-ready';
/** Passive, shared marks. They never request pixels, serialize geometry, run a
 * profiler or block the renderer. Events also let optional work wait for a map. */
export function markExplorerMilestone(host:HTMLElement,milestone:ExplorerMilestone){
  const name='rockexplorer:'+milestone;
  performance.mark(name);
  host.dispatchEvent(new CustomEvent(name,{bubbles:true}));
}
export function explorerHasUsefulMap(){return performance.getEntriesByName('rockexplorer:first-useful-map','mark').length>0;}
