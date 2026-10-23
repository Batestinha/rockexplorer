export type Coordinate=[number,number];
export type ContextAvailability='READY'|'STALE'|'NO_MATCH'|'UNAVAILABLE';
export type LandRecord={source:string;featureId:string;releaseId:string;acquiredAt:string;sourceUrl:string;properties:Record<string,unknown>};
export type Ownership='COMMUNAL'|'STATE'|'MUNICIPAL'|'OTHER_INSTITUTIONAL'|'PRIVATE_VERIFIED'|'UNKNOWN'|'CONFLICTING';
export type LandContext={schemaVersion:1;classification:{status:ContextAvailability;records:LandRecord[];estimate:'LIKELY'|'NOT_INDICATED'|'UNCERTAIN';ruleVersion:1;message:string|null};
  ownership:{status:ContextAvailability;category:Ownership;evidence:(LandRecord&{category:Ownership;rawValue:string|null})[];message:string|null}};
export type IcnfIdentifyResponse={schemaVersion:1;releaseId:string|null;status:'READY'|'STALE'|'UNAVAILABLE';
  sources:{sourceId:string;title:string;sourceUrl:string;acquiredAt:string;sourceDate:string|null}[];expectedSources:number;
  items:{ref:{kind:string;sourceId?:string;featureId?:string};name:string;layerTitle:string;designation?:string|null;sourceUrl:string|null;acquiredAt:string;properties:Record<string,unknown>}[];nextCursor:string|null};
export type CadastralContext={schemaVersion:1;status:ContextAvailability;observedAt:string;sourceUrl:string;viewerUrl:string;message:string|null;parcels:{reference:string;properties:Record<string,unknown>}[]};
export interface InspectionProvider {
  icnf:(input:{coordinate:Coordinate;releaseId?:string|null;cursor?:string},signal:AbortSignal)=>Promise<IcnfIdentifyResponse>;
  land:(input:{coordinate:Coordinate;section:'classification'|'ownership'},signal:AbortSignal)=>Promise<LandContext>;
  cadastral:(input:{coordinate:Coordinate},signal:AbortSignal)=>Promise<CadastralContext>;
}
