/** Which map sources are mounted from an offline bundle right now. Style builders ask
 * it whether a source can be shown without a connection; imagery mounted from a
 * bundle keeps its own zoom range. One bundle is mounted at a time. */
export type OfflineImageryBinding={url:string;minimumZoom:number;maximumZoom:number};
const imagery=new Map<string,OfflineImageryBinding>();
let mounted:Set<string>|undefined;
const key=(sourceId:string,sourceVersion:string)=>`${sourceId}\0${sourceVersion}`;
export const OFFLINE_SOURCES_CHANGED='rockexplorer-offline-sources-changed';
const changed=()=>{if(typeof window!=='undefined')window.dispatchEvent(new Event(OFFLINE_SOURCES_CHANGED));};
export function replaceOfflineMapSources(sources:readonly {sourceId:string;sourceVersion:string}[]):void{
  mounted=new Set(sources.map(source=>key(source.sourceId,source.sourceVersion)));changed();
}
/** `undefined` until a bundle has been mounted, so online styles stay unaffected. */
export function offlineMapSourceAvailable(sourceId:string,sourceVersion:string):boolean|undefined{
  return mounted?.has(key(sourceId,sourceVersion));
}
export function clearOfflineImagery():void{imagery.clear();}
export function mountOfflineImagery(sourceId:string,sourceVersion:string,binding:OfflineImageryBinding):void{
  imagery.clear();imagery.set(key(sourceId,sourceVersion),binding);
}
export function offlineImagery(sourceId:string,sourceVersion:string):OfflineImageryBinding|undefined{
  return imagery.get(key(sourceId,sourceVersion));
}
