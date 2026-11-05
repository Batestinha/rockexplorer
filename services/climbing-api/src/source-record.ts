import {ClimbingKindSchema,RecordFieldsSchema,PolygonSchema,type ClimbingKind,type RecordFields} from '../../../dist/climbing/model.js';
import {SourceSpatialObservationV1Schema,type ReviewedFactRevisionV1} from '../../../dist/climbing/spatial-observations.js';
import {CharacteristicMutationValueSchema} from '../../../dist/climbing/characteristics.js';
import {SourceCharacteristicClaimSchema} from '../../../dist/climbing/source-claims.js';
import {sourceSubjectPlace} from '../../../dist/source-subject.js';
import {canonicalValue,type Contribution} from '../../../dist/climbing/record-state.js';

export type CurrentSourceFact={sequence:number;receivedAt:string;fact:ReviewedFactRevisionV1};
export const sourceRecordKind=(value:string):ClimbingKind=>ClimbingKindSchema.parse(
  ({crag:'SECTOR',wall:'SECTOR',route:'PROBLEM',pitch:'PROBLEM'} as Record<string,string>)[value.toLowerCase()]??value.toUpperCase());
export function emptySourceFields(kind:ClimbingKind,name:string):RecordFields{
  return {kind,name,description:'',parentId:null,visibility:'PRIVATE',stage:'POTENTIAL_UNVISITED',generated:false,
    spatial:{point:null,footprint:null,horizontalUncertaintyMetres:null,precision:'UNKNOWN',evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null};
}

/** Resolution of one retained source subject. Topology may supply a display
 * outline, but only its source-stated measurements enter establishment evidence.
 * Native media, topo ink and editor corrections are never copied into a claim. */
export function sourceRecordContribution(input:{key:string;sourceId:string;subjectId:string;kind:ClimbingKind;parentId:string|null;
  rows:readonly CurrentSourceFact[];established:boolean;generated?:boolean;
  display?:Pick<RecordFields['spatial'],'point'|'footprint'>}):Contribution{
  const rows=[...input.rows].sort((a,b)=>a.sequence-b.sequence),active=rows.filter(r=>r.fact.operation==='upsert');
  const resolved=sourceSubjectPlace(rows.map(r=>({sequence:r.sequence,subjectKind:r.fact.subjectKind,field:r.fact.field,value:r.fact.value,operation:r.fact.operation})));
  const fields=emptySourceFields(input.kind,resolved.name);
  fields.parentId=input.parentId;fields.generated=input.generated??false;
  fields.sources=[{sourceId:input.sourceId,subjectId:input.subjectId}];
  const point=input.display?input.display.point:resolved.position,footprint=input.display?input.display.footprint:PolygonSchema.nullable().parse(resolved.footprint);
  const uncertainty=canonicalValue(point)===canonicalValue(resolved.position)?resolved.positionUncertaintyMetres:null;
  fields.spatial={point,footprint,horizontalUncertaintyMetres:uncertainty,
    precision:point?uncertainty!==null&&uncertainty<=10?'PRECISE':'APPROXIMATE':'UNKNOWN',
    evidenceIds:active.filter(r=>r.fact.field==='spatial_observation').map(r=>r.fact.revisionId).sort()};
  fields.stage=active.length?(input.established?'DEVELOPMENT_ADVANCED':'POTENTIAL_UNVISITED'):'ARCHIVED';
  fields.visibility=input.established?(active.some(r=>r.fact.visibility==='PRIVATE')?'PRIVATE':active.some(r=>r.fact.visibility==='MEMBERS')?'MEMBERS':'PUBLIC'):'PRIVATE';
  fields.description=resolved.description;
  fields.grade=fields.kind==='PROBLEM'&&resolved.grade?{system:'UNSPECIFIED',value:resolved.grade}:null;
  const characteristics=new Map<string,RecordFields['characteristics'][number]>();
  for(const {fact} of active){
    if(fact.field==='characteristic'){
      const {schemaVersion:_version,evidence:_evidence,...claim}=SourceCharacteristicClaimSchema.parse(fact.value);
      characteristics.set(claim.key,claim);
    }else if(fact.field.startsWith('characteristic:')){
      // The old reviewed-development envelope retained the editor row. It is a
      // compatibility transport for the same shared value, not a second rule.
      const row=fact.value as Record<string,unknown>;
      const claim=CharacteristicMutationValueSchema.parse({key:row.key,valueSchemaVersion:row.valueSchemaVersion,value:row.payload});
      if(fact.field!=='characteristic:'+claim.key)throw Error('Reviewed characteristic identity mismatch');
      characteristics.set(claim.key,claim);
    }
  }
  fields.characteristics=[...characteristics.values()].sort((a,b)=>a.key.localeCompare(b.key));
  fields.establishment=active.filter(r=>r.fact.field==='spatial_observation').map(({fact,receivedAt})=>{
    const spatial=SourceSpatialObservationV1Schema.parse(fact.value),geometry=spatial.normalized?.geometry;
    return {id:fact.revisionId,origin:fact.derivation.origin==='SCANNER'?'SCANNER' as const:fact.derivation.origin==='FIELD'?'FIELD' as const:'SOURCE' as const,
      independent:['subject_position','area_reference','boundary'].includes(spatial.role)&&fact.derivation.origin!=='SCANNER'&&!fact.derivation.scannerDerived,
      scannerDerived:fact.derivation.scannerDerived,uncertain:fact.uncertain,withdrawn:false,presence:'PRESENT' as const,
      position:geometry?.type==='Point'?geometry:null,horizontalUncertaintyMetres:spatial.positionalUncertainty?.horizontalMetres??null,
      containingArea:spatial.extent??(geometry?.type==='Polygon'?geometry:null),confidenceLevel:spatial.positionalUncertainty?.confidenceLevel??null,
      citationId:fact.observationId,revision:new Date(receivedAt).getTime()};
  }).sort((a,b)=>a.id.localeCompare(b.id));
  return {key:input.key,revision:Math.max(1,...rows.map(r=>r.sequence)),withdrawn:!active.length,
    fields:RecordFieldsSchema.parse(fields),claimIds:rows.map(r=>r.fact.revisionId)};
}
