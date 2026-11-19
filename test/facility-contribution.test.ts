import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {FACILITY_RULES_VERSION,FACILITY_EXTERNAL_ID_FORMS,FacilityRulesRefusal,RockSuiteFacilityReceiptSchema,RockSuiteFacilitySealSchema,
  FacilitySnapshotSchema,facilityContributionKey,publishedFacility,validateFacilityContribution,
  type RockSuiteFacilityContribution} from '../src/climbing/facility-contribution.js';
import {FacilityImportSchema,planFacilityImport} from '../src/climbing/facility-import.js';
import {emptyFacility,facilityAliases,type FacilityDetails} from '../src/climbing/facility.js';
import {contribute,editRecord,newHumanRecord,newSourceRecord,type Contribution,type RecordState} from '../src/climbing/record-state.js';
import {facilityCreationRecord} from '../src/climbing/facility-command.js';
import type {RecordFields} from '../src/climbing/model.js';
import {facilityContribution,facilityFields,facilityWithdrawal,nextFacilityRevision,READING} from './fixtures/facility-contribution.js';

const reason=(payload:unknown)=>{
  try{validateFacilityContribution(payload);return 'accepted';}
  catch(error){if(error instanceof FacilityRulesRefusal)return error.reason;return 'schema';}
};
const withFacility=(facility:Partial<FacilityDetails>,edit?:(p:RockSuiteFacilityContribution)=>void)=>{
  const payload=facilityContribution({fields:facilityFields(facility)});edit?.(payload);return payload;
};
const seed=()=>FacilityImportSchema.parse(JSON.parse(readFileSync(new URL('../data/facilities/portugal-2026-11-12.json',import.meta.url),'utf8')));

describe('facility contribution rules v1',()=>{
  it('accepts a checked reading of a public venue',()=>{
    expect(FACILITY_RULES_VERSION).toBe(1);
    const payload=facilityContribution();
    expect(validateFacilityContribution(payload)).toEqual(payload);
    expect(facilityContributionKey(payload.facilityId)).toBe('rocksuite-facility:'+payload.facilityId);
  });
  it('refuses each broken rule with its stable reason',()=>{
    const cases:[string,RockSuiteFacilityContribution][]=[
      ['facility_rules_version_required',withFacility({},p=>{p.assembly.rulesVersion=2;})],
      ['facility_copied_content_not_allowed',withFacility({},p=>{p.record.fields.description='Copied from the operator site';})],
      ['facility_record_shape',withFacility({},p=>{p.record.fields.stage='SCOUTED';})],
      ['facility_record_shape',withFacility({},p=>{p.record.fields.generated=true;})],
      ['facility_record_shape',withFacility({},p=>{p.record.fields.sources=[{sourceId:'s',subjectId:'x'}];})],
      ['facility_position_required',withFacility({},p=>{p.record.fields.spatial={...p.record.fields.spatial,precision:'SKETCH'};})],
      ['facility_position_required',withFacility({},p=>{p.record.fields.spatial={...p.record.fields.spatial,horizontalUncertaintyMetres:null};})],
      ['facility_position_evidence_required',withFacility({},p=>{p.record.fields.spatial={...p.record.fields.spatial,evidenceIds:[]};})],
      ['facility_position_evidence_required',withFacility({},p=>{p.record.fields.spatial={...p.record.fields.spatial,evidenceIds:['unlisted']};})],
      ['facility_reference_required',withFacility({references:[],verifiedAt:null})],
      ['facility_reference_time_invalid',withFacility({references:[{url:'https://climbhub.example.pt/',checkedAt:'2026-11-19T12:00:00Z',note:''}],verifiedAt:null})],
      ['facility_external_id_required',withFacility({externalIds:[]})],
      ['facility_external_id_format',withFacility({externalIds:[{source:'OSM',id:'n123456'}]})],
      ['facility_external_id_format',withFacility({externalIds:[{source:'OPERATOR',id:'www.climbhub.example.pt'}]})],
      ['facility_external_id_format',withFacility({externalIds:[{source:'OPERATOR',id:'https://climbhub.example.pt'}]})],
      ['facility_external_id_format',withFacility({externalIds:[{source:'ROCK_CLIMBING_PORTUGAL',id:'Climb Hub'}]})],
      ['facility_alias_not_explicit',withFacility({},p=>{p.record.aliases=[...p.record.aliases,'facility:OSM:node%2F999'];})],
      ['facility_alias_not_explicit',withFacility({},p=>{p.record.aliases=p.record.aliases.slice(1);})],
      ['facility_evidence_unbound',withFacility({},p=>{p.record.factEvidence.website=['unlisted'];})],
      ['facility_status_evidence_required',withFacility({},p=>{delete p.record.factEvidence.status;})],
      ['facility_access_evidence_required',withFacility({},p=>{delete p.record.factEvidence.access;})],
      ['facility_verification_unsupported',withFacility({access:'UNKNOWN'},p=>{delete p.record.factEvidence.access;})],
      ['facility_verification_unsupported',withFacility({verifiedAt:'2026-11-18T09:00:00Z'})],
    ];
    for(const [expected,payload] of cases)expect([expected,reason(payload)]).toEqual([expected,expected]);
  });
  it('allows unknown status and access without evidence; the venue then stays unlisted',()=>{
    const payload=withFacility({status:'UNKNOWN',access:'UNKNOWN',verifiedAt:null},p=>{delete p.record.factEvidence.status;delete p.record.factEvidence.access;});
    expect(reason(payload)).toBe('accepted');
    expect(publishedFacility({stage:'DEVELOPMENT_STARTED',facility:payload.record.fields.facility})).toBe(false);
    expect(publishedFacility({stage:'DEVELOPMENT_STARTED',facility:facilityFields().facility})).toBe(true);
    expect(publishedFacility({stage:'ARCHIVED',facility:facilityFields().facility})).toBe(false);
  });
  it('refuses malformed envelopes at the schema',()=>{
    const cases:((p:RockSuiteFacilityContribution)=>void)[]=[
      p=>{p.previousRevisionId=p.revisionId;},p=>{p.record.revision=2;},p=>{p.operation='WITHDRAW';},
      p=>{p.sources=[p.sources[0]!,{...p.sources[0]!}];},p=>{const {facility:_facility,...rest}=p.record.fields;p.record.fields={...rest,kind:'BOULDER'};},
      p=>{(p.record as Record<string,unknown>).replaces=[];},p=>{p.record.fields={...p.record.fields,name:''};},
    ];
    for(const edit of cases){const payload=facilityContribution();edit(payload);expect(reason(payload)).toBe('schema');}
    const first=facilityContribution(),withdrawal=facilityWithdrawal(first);
    expect(reason({...withdrawal,revision:1,previousRevisionId:null,record:{...withdrawal.record,revision:1}})).toBe('schema');
  });
  it('checks no facility rule for a withdrawal of an accepted revision',()=>{
    const first=facilityContribution(),withdrawal=facilityWithdrawal(first);
    withdrawal.record.fields={...withdrawal.record.fields,facility:{...withdrawal.record.fields.facility!,references:[]}};
    expect(reason(withdrawal)).toBe('accepted');
  });
  it('accepts every explicit identity of the reviewed seed in its canonical form',()=>{
    const ids=seed().entries.flatMap(entry=>entry.record.facility!.externalIds);
    expect(ids.length).toBeGreaterThanOrEqual(39);
    for(const ref of ids)expect([ref.source,ref.id,FACILITY_EXTERNAL_ID_FORMS[ref.source](ref.id)]).toEqual([ref.source,ref.id,true]);
    expect(FACILITY_EXTERNAL_ID_FORMS.OSM('way/42')).toBe(true);expect(FACILITY_EXTERNAL_ID_FORMS.OSM('node/0')).toBe(false);
    expect(FACILITY_EXTERNAL_ID_FORMS.OPERATOR('instagram:trama_plural')).toBe(true);
    expect(FACILITY_EXTERNAL_ID_FORMS.OPERATOR('Climbhub.pt')).toBe(false);
  });
  it('describes receipts, seals and snapshots strictly',()=>{
    const payload=facilityContribution(),uuid=payload.revisionId;
    expect(RockSuiteFacilityReceiptSchema.parse({schemaVersion:1,contract:'rocksuite.facility-receipt.v1',id:uuid,idempotencyKey:payload.idempotencyKey,
      payloadSha256:'a'.repeat(64),facilityId:payload.facilityId,recordId:payload.record.id,revision:1,revisionId:uuid,operation:'UPSERT',
      outcome:'CREATED',recordRevision:1,published:true,receivedAt:'2026-11-19T11:00:01Z',through:'12'}).outcome).toBe('CREATED');
    expect(()=>RockSuiteFacilitySealSchema.parse({schemaVersion:1,contract:'rocksuite.climb-seal.v1',idempotencyKey:uuid,payloadSha256:'a'.repeat(64),
      assemblyId:uuid,dependencySha256:'a'.repeat(64),generatedAt:'2026-11-19T11:00:00Z',expiresAt:'2026-11-19T11:02:00Z',evidenceSha256:'a'.repeat(64)})).toThrow();
    const {id:_id,revision:_revision,...record}=facilityCreationRecord('venue','Venue');
    expect(FacilitySnapshotSchema.parse({schemaVersion:1,contract:'rocksuite.facility-snapshot.v1',rulesVersion:1,through:'0',
      facilities:[{id:'venue',revision:1,record:{...record,id:'venue',revision:1},aliases:['venue'],contributions:[],createdByHuman:true,
        corrected:{fields:['facility'],facility:['status']}}],heads:[]}).facilities).toHaveLength(1);
  });
});

/** The reviewed seed contribution and a Rockingest-fed reading of the same venue. */
function seeded(){
  const entry=seed().entries.find(e=>e.record.name.startsWith('Trama'))!;
  const plan=planFacilityImport({schemaVersion:1,reviewedAt:'2026-11-12T00:00:00Z',entries:[entry]},new Map(),new Map());
  return {state:plan.entries[0]!.after,record:entry.record};
}
const rocksuite=(fields:RecordFields,revision=1,facilityId='5b0f8d3e-6c1a-4c9e-9a63-2f1d8c4b7a10'):Contribution=>
  ({key:facilityContributionKey(facilityId),revision,withdrawn:false,fields,claimIds:[READING]});
const reading=(facility:Partial<FacilityDetails>,name='Trama Plural')=>facilityFields({externalIds:[{source:'OPERATOR',id:'instagram:trama_plural'}],
  bouldering:null,lead:null,topRope:null,autoBelay:null,boards:[],...facility},name);
const edit=(state:RecordState,facility:Partial<FacilityDetails>)=>editRecord(state,{mutationId:'00000000-0000-4000-8000-000000000001',
  expectedRevision:state.record.revision,patch:{facility:{...state.record.facility!,...facility}},reset:[]});

describe('owner precedence for Rockingest-fed venues',()=>{
  it('lets the newest reading supersede the seed for every value it states, while the seed fills what it leaves open',()=>{
    const {state}=seeded(),seedFacility=state.record.facility!;
    const fields=reading({status:'TEMPORARILY_CLOSED',access:'UNKNOWN',verifiedAt:null,openingHours:'Closed for works'});
    const next=contribute(state,rocksuite(fields)),f=next.record.facility!;
    expect(f).toMatchObject({status:'TEMPORARILY_CLOSED',openingHours:'Closed for works',address:'Rua do Exemplo 1, Lisboa'});
    // Unknown, null and empty values state nothing: the seed's access, capabilities, boards and verification remain.
    expect(f).toMatchObject({access:seedFacility.access,bouldering:seedFacility.bouldering,lead:seedFacility.lead,boards:seedFacility.boards,
      verifiedAt:seedFacility.verifiedAt});
    expect(next.record.name).toBe('Trama Plural');
    expect(next.record.spatial.point).toEqual(fields.spatial.point);
    // Evidence and identities accumulate, the reading's first; precedence is not a conflict.
    expect(f.references.map(r=>r.url)).toEqual(['https://climbhub.example.pt/',...seedFacility.references.map(r=>r.url)]);
    expect(new Set(f.externalIds.map(r=>r.source+':'+r.id))).toEqual(new Set(seedFacility.externalIds.map(r=>r.source+':'+r.id)));
    expect(next.record.sourceResolution?.unresolved).toEqual([]);
    expect(publishedFacility(next.record)).toBe(false);
  });
  it('accepts the reading’s verification and returns to the seed when the reading is withdrawn',()=>{
    const {state}=seeded(),first=contribute(state,rocksuite(reading({verifiedAt:'2026-11-19T10:00:00Z'})));
    expect(first.record.facility?.verifiedAt).toBe('2026-11-19T10:00:00Z');
    const withdrawn=contribute(first,{...rocksuite(reading({})),revision:2,withdrawn:true});
    expect(withdrawn.record.facility).toEqual(state.record.facility);
    expect(withdrawn.record.name).toBe(state.record.name);expect(withdrawn.record.stage).toBe('DEVELOPMENT_STARTED');
  });
  it('keeps the properties people corrected, and lets readings keep the others current',()=>{
    const {state}=seeded(),read=contribute(state,rocksuite(reading({})));
    const corrected=edit(read,{openingHours:'By appointment only'});
    expect(corrected.facilityCorrections).toEqual(['openingHours']);
    const later=contribute(corrected,rocksuite(reading({status:'CLOSED',openingHours:'Mon–Sun 09:00–23:00'}),2));
    expect(later.record.facility).toMatchObject({status:'CLOSED',openingHours:'By appointment only'});
    const again=edit(later,{status:'OPEN'});
    expect(again.facilityCorrections).toEqual(['status','openingHours']);
    expect(contribute(again,rocksuite(reading({status:'CLOSED'}),3)).record.facility?.status).toBe('OPEN');
    // Resetting the correction gives every property back to the sources.
    const reset=editRecord(again,{mutationId:'00000000-0000-4000-8000-000000000002',expectedRevision:again.record.revision,patch:{},reset:['facility']});
    expect(reset.facilityCorrections).toBeUndefined();expect(reset.record.facility?.status).toBe('CLOSED');
  });
  it('counts the newest verification, a person’s or a checked reading’s',()=>{
    const {state}=seeded(),verified=edit(contribute(state,rocksuite(reading({verifiedAt:'2026-11-19T10:00:00Z'}))),{verifiedAt:'2026-11-20T12:00:00Z'});
    expect(verified.facilityCorrections).toEqual(['verifiedAt']);
    expect(verified.record.facility?.verifiedAt).toBe('2026-11-20T12:00:00Z');
    const fields=reading({verifiedAt:'2026-12-01T08:00:00Z',references:[{url:'https://climbhub.example.pt/',checkedAt:'2026-12-01T08:00:00Z',note:''}]});
    expect(contribute(verified,rocksuite(fields,2)).record.facility?.verifiedAt).toBe('2026-12-01T08:00:00Z');
    const older=reading({verifiedAt:'2026-11-19T11:00:00Z',references:[{url:'https://climbhub.example.pt/',checkedAt:'2026-11-19T11:00:00Z',note:''}]});
    expect(contribute(verified,rocksuite(older,2)).record.facility?.verifiedAt).toBe('2026-11-20T12:00:00Z');
  });
  it('keeps a person’s whole details when properties would contradict, or the correction predates tracking',()=>{
    const {state}=seeded(),read=contribute(state,rocksuite(reading({boards:['KILTER'],bouldering:true})));
    const person={...read.record.facility!,bouldering:false,boards:[]} as FacilityDetails;
    const contradictory:RecordState={...read,corrections:{facility:person},facilityCorrections:['bouldering']};
    expect(contribute(contradictory,rocksuite(reading({boards:['KILTER'],bouldering:true}),2)).record.facility).toEqual(person);
    const legacy:RecordState={...read,corrections:{facility:{...read.record.facility!,status:'CLOSED'}}};
    expect(contribute(legacy,rocksuite(reading({status:'OPEN',openingHours:'New hours'}),2)).record.facility).toMatchObject({status:'CLOSED',openingHours:read.record.facility!.openingHours});
  });
  it('treats a person-created venue as wholly corrected',()=>{
    const created=newHumanRecord({...facilityCreationRecord('person-venue','Person Gym'),facility:{...emptyFacility(),status:'OPEN',access:'PUBLIC',
      externalIds:[{source:'OSM',id:'node/777'}]}});
    const edited=edit(created,{openingHours:'Weekends'});
    expect(edited.facilityCorrections).toBeUndefined();
    expect(contribute(edited,rocksuite(reading({status:'CLOSED',externalIds:[{source:'OSM',id:'node/777'}]}))).record.facility).toMatchObject({status:'OPEN',openingHours:'Weekends'});
  });
  it('resolves a venue without the seed from the reading alone, and archives it when withdrawn',()=>{
    const fields=reading({}),created=newSourceRecord('new-venue',rocksuite(fields));
    expect(created.record.facility).toEqual(fields.facility);expect(facilityAliases(created.record)).toEqual(facilityAliases(fields));
    expect(contribute(created,{...rocksuite(fields),revision:2,withdrawn:true}).record.stage).toBe('ARCHIVED');
  });
  it('leaves seed-only resolution unchanged',()=>{
    const manifest=seed(),plan=planFacilityImport(manifest,new Map(),new Map());
    for(const [index,entry] of plan.entries.entries()){
      const {id:_id,revision:_revision,...fields}=manifest.entries[index]!.record;
      expect(entry.after.record.facility).toEqual(fields.facility);
    }
  });
  it('builds the next revision and withdrawal fixtures the owner expects',()=>{
    const first=facilityContribution(),next=nextFacilityRevision(first),withdrawal=facilityWithdrawal(next);
    expect([next.revision,next.previousRevisionId,withdrawal.revision,withdrawal.previousRevisionId]).toEqual([2,first.revisionId,3,next.revisionId]);
    expect(reason(next)).toBe('accepted');expect(reason(withdrawal)).toBe('accepted');
  });
});
