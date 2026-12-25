import {explorerPage} from '../../../dist/climbing/explorer-districts.js';
import type {ClimbingExplorerIndex} from '../../../dist/climbing/explorer.js';

/** Places people pick by country or district; their districts are found once per snapshot. */
const PLACES=['REGION','AREA','SECTOR','CLIMBING_FACILITY'];
export const prepareDistricts=async(index:ClimbingExplorerIndex)=>{
  for(const kind of PLACES)await explorerPage(index,{kind,within:'country:PT',limit:1});
};

/** Keeps recently used snapshots current between requests. Returns a stop that waits for a build in progress. */
export function startWarmExplorer(store:{refreshExplorer(prepare:typeof prepareDistricts):Promise<boolean>},onError:(error:unknown)=>void,everyMs=5_000){
  let running:Promise<unknown>|undefined;
  const timer=setInterval(()=>{running??=store.refreshExplorer(prepareDistricts).catch(onError).finally(()=>{running=undefined;});},everyMs);
  timer.unref();
  return async()=>{clearInterval(timer);await running;};
}
