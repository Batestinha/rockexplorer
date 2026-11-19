import {randomUUID} from 'node:crypto';
import {facilityCreationRecord} from '../../src/climbing/facility-command.js';
import {emptyFacility,facilityAliases,type FacilityDetails} from '../../src/climbing/facility.js';
import type {RockSuiteFacilityContribution} from '../../src/climbing/facility-contribution.js';
import type {RecordFields} from '../../src/climbing/model.js';

export const READING='reading-operator-1',MAP_READING='reading-map-1';
/** A checked operator reading of a public gym, delivered as one Rockingest-fed venue. */
export function facilityFields(facility:Partial<FacilityDetails>={},name='Climb Hub Lisboa'):RecordFields{
  const {id:_id,revision:_revision,...base}=facilityCreationRecord('fixture',name);
  return {...base,spatial:{point:{type:'Point',coordinates:[-9.1393,38.7223]},footprint:null,precision:'APPROXIMATE',
    horizontalUncertaintyMetres:30,evidenceIds:[MAP_READING]},
    facility:{...emptyFacility(),status:'OPEN',access:'PUBLIC',address:'Rua do Exemplo 1, Lisboa',website:'https://climbhub.example.pt/',
      openingHours:'Mon–Fri 10:00–22:00',bouldering:true,boards:['KILTER'],verifiedAt:'2026-11-19T10:00:00Z',
      references:[{url:'https://climbhub.example.pt/',checkedAt:'2026-11-19T10:00:00Z',note:'Operator site: day pass and hours.'}],
      externalIds:[{source:'OPERATOR',id:'climbhub.example.pt'},{source:'OSM',id:'node/123456'}],...facility}};
}
export function facilityContribution(input:{facilityId?:string;recordId?:string;fields?:RecordFields}={}):RockSuiteFacilityContribution{
  const fields=input.fields??facilityFields();
  return {schemaVersion:1,contract:'rocksuite.facility-contribution.v1',idempotencyKey:randomUUID(),facilityId:input.facilityId??randomUUID(),
    revision:1,revisionId:randomUUID(),previousRevisionId:null,operation:'UPSERT',
    assembly:{id:randomUUID(),recipe:'facility-reading-v1',rulesVersion:1,dependencySha256:'d'.repeat(64),
      completedAt:'2026-11-19T11:00:00Z',assessmentIds:[randomUUID()]},
    record:{id:input.recordId??randomUUID(),revision:1,fields,aliases:facilityAliases(fields),evidenceIds:[READING,MAP_READING],
      factEvidence:{name:[READING],status:[READING],access:[READING],openingHours:[READING]}},
    sources:[{sourceId:randomUUID(),sourceDocumentId:randomUUID(),sha256:'e'.repeat(64)}],approvals:[]};
}
/** The next revision of a venue (an UPSERT), with new contents. */
export function nextFacilityRevision(previous:RockSuiteFacilityContribution,fields:RecordFields=previous.record.fields):RockSuiteFacilityContribution{
  const revision=previous.revision+1,{withdrawal:_withdrawal,...rest}=structuredClone(previous);
  return {...rest,operation:'UPSERT',idempotencyKey:randomUUID(),revision,revisionId:randomUUID(),previousRevisionId:previous.revisionId,
    assembly:{...previous.assembly,id:randomUUID()},
    record:{...structuredClone(previous.record),revision,fields,aliases:facilityAliases(fields)}};
}
export function facilityWithdrawal(previous:RockSuiteFacilityContribution,kind:'SOURCE_RETIRED'|'IDENTITY_ERROR'='SOURCE_RETIRED'):RockSuiteFacilityContribution{
  return {...nextFacilityRevision(previous),operation:'WITHDRAW',
    withdrawal:{kind,requestId:randomUUID(),actorId:randomUUID(),reason:kind==='SOURCE_RETIRED'?'Every source of the venue is retired':'Wrong venue'}};
}
