import {randomUUID} from 'node:crypto';
import {canonicalHash} from '../src/canonical-hash.js';
import {ApprovedFactsEnvelopeV2Schema,RockdevReviewedFactsV1Schema,reviewedFactHashInput,type ReviewedFactRevisionV1,type ReviewedFactsEnvelope} from '../../../src/climbing/spatial-observations.js';

export function sourcePayload(rockdev=false):ReviewedFactsEnvelope{
  const user=randomUUID(),document=randomUUID(),hash='a'.repeat(64);
  const fact:ReviewedFactRevisionV1={sourceSubjectId:'boulder',subjectKind:'boulder',observationId:'printed-name',revisionId:randomUUID(),
    revision:1,previousRevisionId:null,sourceVersionId:document,operation:'upsert',field:'name',value:'Named boulder',retractionReason:null,
    visibility:'MEMBERS',uncertain:false,verificationNote:null,derivation:{origin:'SOURCE',recipe:'printed',inputs:[],scannerDerived:false},
    factSha256:hash,citation:{sourceDocumentId:document,pageId:randomUUID(),pageNumber:1,sourceText:'Named boulder',imageUrl:null,locator:{},evidenceSha256:hash},
    approval:{id:randomUUID(),actorUserId:user,documentId:document,factSha256:hash,evidenceSha256:hash,kind:rockdev?'field_review':'fact_decision'}};
  fact.factSha256=canonicalHash(reviewedFactHashInput(fact));fact.approval.factSha256=fact.factSha256;
  const fields={sourceId:randomUUID(),sourceDocumentId:document,ingestionRunId:randomUUID(),sourceSha256:hash,idempotencyKey:randomUUID(),submittedByUserId:user,facts:[fact]};
  return rockdev?RockdevReviewedFactsV1Schema.parse({schemaVersion:1,contract:'rockdev.reviewed-facts.v1',sourceSystem:'ROCKDEV',...fields}):
    ApprovedFactsEnvelopeV2Schema.parse({schemaVersion:2,contract:'rockingest.approved-facts.v2',sourceSystem:'CLIMBING_INGEST',...fields});
}

export function sourcePointValue(subject:string,coordinates:[number,number],uncertainty=80){
  return {schemaVersion:1 as const,contract:'source.spatial-observation.v1' as const,
    subject:{sourceSubjectId:subject,kind:'boulder' as const,parentSourceSubjectId:null},role:'subject_position' as const,
    raw:{basis:'source_geometry' as const,coordinateText:null,geometryText:'retained source point',precisionText:null,uncertaintyText:'stated uncertainty',extentText:null,
      relativeLocation:null,crs:'EPSG:4326',datum:'WGS84',axisOrder:'longitude_latitude' as const},
    normalized:{crs:'EPSG:4326' as const,geometry:{type:'Point' as const,coordinates}},sourcePrecision:null,
    positionalUncertainty:{horizontalMetres:uncertainty,confidenceLevel:0.95,method:'stated by source'},extent:null,
    normalization:{recipeVersion:'test',software:'test',softwareVersion:'1',operation:'identity',grids:[],warnings:[]},
    unknownReasons:{crs:null,datum:null,axisOrder:null,sourcePrecision:'not stated',positionalUncertainty:null,normalization:null,extent:'not stated'}};
}
