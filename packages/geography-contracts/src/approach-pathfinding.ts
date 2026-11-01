// Geographic contract extracted from the published Rockdev wire contract. Legacy identifiers remain compatible.

export class ApproachSnapError extends Error{
  constructor(readonly code:'MISSING_COVERAGE'|'NO_EDGE_WITHIN_RADIUS'|'DISCONNECTED'|'SEARCH_LIMIT',message:string,
    readonly anchorIndex?:number,readonly distanceMetres?:number){super(message);}
}
