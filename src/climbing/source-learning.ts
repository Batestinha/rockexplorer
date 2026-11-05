import type {ReviewedFactRevisionV1,SourceSpatialObservationV1} from './spatial-observations.js';
import {learningSupport} from './learning.js';

/** A source can establish a physical place without a redundant editor visit.
 * Technical derivation is allowed when its retained lineage is independent of
 * scanner predictions. Unknown uncertainty is never treated as zero metres. */
export function sourceLearningSupport(kind:string,fact:ReviewedFactRevisionV1,spatial:SourceSpatialObservationV1,sequence:number){
  const geometry=spatial.normalized?.geometry,point=geometry?.type==='Point'?geometry:null;
  const uncertainty=spatial.positionalUncertainty?.horizontalMetres??null;
  const record={kind:kind==='LOW_CLIFF'?'LOW_CLIFF' as const:kind==='BOULDER'?'BOULDER' as const:'AREA' as const,stage:'DEVELOPMENT_ADVANCED' as const,
    spatial:{point,footprint:spatial.extent,horizontalUncertaintyMetres:uncertainty,
      precision:point&&uncertainty!==null&&uncertainty<=10?'PRECISE' as const:'APPROXIMATE' as const,evidenceIds:[fact.revisionId]},
    establishment:[{id:fact.revisionId,revision:sequence,origin:fact.derivation.origin==='SCANNER'?'SCANNER' as const:fact.derivation.origin==='FIELD'?'FIELD' as const:'SOURCE' as const,
      independent:['subject_position','area_reference','boundary'].includes(spatial.role)&&fact.derivation.origin!=='SCANNER'&&!fact.derivation.scannerDerived,
      scannerDerived:fact.derivation.scannerDerived,uncertain:fact.uncertain,withdrawn:fact.operation==='retract',presence:'PRESENT' as const,
      position:point,horizontalUncertaintyMetres:uncertainty,citationId:fact.observationId,
      containingArea:spatial.extent??(geometry?.type==='Polygon'?geometry:null),confidenceLevel:spatial.positionalUncertainty?.confidenceLevel??null}],
  };
  const support=learningSupport(record);
  if(spatial.role!=='subject_position')support.object={eligible:false,reason:'POSITION_UNRESOLVED'};
  return support;
}
export function sourceLearningEligibility(kind:string,fact:ReviewedFactRevisionV1,spatial:SourceSpatialObservationV1,sequence:number){
  return sourceLearningSupport(kind,fact,spatial,sequence).object;
}
