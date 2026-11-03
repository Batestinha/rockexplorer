export interface ThematicLayer {
 id:string;key:string;title:string;color:string;snapshotId:string|null;displayReleaseId:string|null;
 status:string;featureCount:number;tiles:string|null;sourceUrl:string|null;metadataUrl:string|null;
 attribution:string;license:string;acquiredAt:string|null;sourceDate:string|null;
}
export type ThematicLayerState={id:string;visible:boolean;opacity:number};
export type ThematicLayerStatus='LOADING'|'READY'|'EMPTY'|'ERROR'|'ZOOM_IN';
export function thematicStack(key:string){return key==='geology.rock-types'?0:key==='land.classification'?1:key==='land.ownership'?2:key==='land.cadastre'?2.5:3;}
