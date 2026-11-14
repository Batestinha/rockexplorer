import {randomUUID} from 'node:crypto';
import {describe,it,expect,vi} from 'vitest';
import {SourceIntake} from '../src/source-intake.js';
import {SourceAuthorizationFailure} from '../src/source-authorization.js';
import type {SourceFactLedger,DeliveryAuthority} from '../src/source-ledger.js';
import type {PlatformSourceApproval} from '../src/source-authorization.js';
import type {ReviewedFactsEnvelope} from '../../../src/climbing/spatial-observations.js';
import {sourcePayload} from './source-fixtures.js';
import {canonicalHash} from '../src/canonical-hash.js';

function fixture(rockdev=false){
  const payload=sourcePayload(rockdev),authorizationId=randomUUID(),events:string[]=[];
  const delivery=rockdev?{schemaVersion:1,contract:'catalog.reviewed-delivery.v1',authorizationId,payload}:
    {schemaVersion:2,contract:'catalog.approved-delivery.v2',authorizationId,payload};
  const approvals:Pick<PlatformSourceApproval,'verify'>={verify:vi.fn(async()=>{events.push('platform');return {
    producer:rockdev?'rockdev':'rockingest',authorizationId,actorId:payload.submittedByUserId,payloadSha256:canonicalHash(payload)};})};
  const proofs={verify:vi.fn(async()=>{events.push('proof');return {evidenceSha256:'a'.repeat(64),sources:[{sourceDocumentId:payload.sourceDocumentId,sha256:payload.sourceSha256}]};})};
  const ledger:Pick<SourceFactLedger,'receive'>={receive:vi.fn(async(p:ReviewedFactsEnvelope,a:DeliveryAuthority)=>{
    events.push('locked');await a.recheck();events.push('commit');return {schemaVersion:2 as const,contract:'catalog.approved-delivery.receipt.v2' as const,
      id:randomUUID(),payloadSha256:canonicalHash(p),idempotencyKey:p.idempotencyKey,receivedAt:new Date().toISOString(),revisionIds:p.facts.map(f=>f.revisionId),through:1};})};
  return {payload,delivery,events,approvals,proofs,ledger,intake:new SourceIntake(ledger,approvals,proofs)};
}
describe('source intake authority',()=>{
  it('retains RockDev reviewed envelopes and rechecks after writer queueing',async()=>{
    const f=fixture(true);await f.intake.receive('rockdev','HUMAN',f.delivery);
    expect(f.events).toEqual(['platform','proof','locked','proof','platform','commit']);
    expect(f.ledger.receive).toHaveBeenCalledWith(f.payload,expect.objectContaining({actor:{id:f.payload.submittedByUserId,decisionId:f.delivery.authorizationId}}));
  });
  it('does not commit when an approval is revoked during source verification',async()=>{
    const f=fixture(true);vi.mocked(f.approvals.verify).mockImplementationOnce(async()=>({producer:'rockdev',authorizationId:f.delivery.authorizationId,
      actorId:f.payload.submittedByUserId,payloadSha256:canonicalHash(f.payload)})).mockRejectedValue(new SourceAuthorizationFailure(403));
    await expect(f.intake.receive('rockdev','HUMAN',f.delivery)).rejects.toMatchObject({status:403});expect(f.events).not.toContain('commit');
  });
  it.each(['HUMAN','SYSTEM'] as const)('fences Rockingest Raw Facts under %s authority before any side effect',async mode=>{
    const f=fixture();await expect(f.intake.receive('rockingest',mode,f.delivery)).rejects.toMatchObject({status:410,code:'raw_fact_delivery_retired'});
    expect(f.events).toEqual([]);expect(f.ledger.receive).not.toHaveBeenCalled();
  });
  it('rejects a changed source digest and malformed fact hash before committing',async()=>{
    const f=fixture(true);vi.mocked(f.proofs.verify).mockResolvedValueOnce({evidenceSha256:'a'.repeat(64),sources:[{sourceDocumentId:f.payload.sourceDocumentId,sha256:'b'.repeat(64)}]});
    await expect(f.intake.receive('rockdev','HUMAN',f.delivery)).rejects.toMatchObject({status:503});expect(f.events).not.toContain('commit');
    const invalid=fixture(true);invalid.payload.facts[0]!.value='Changed without a new hash';
    await expect(invalid.intake.receive('rockdev','HUMAN',invalid.delivery)).rejects.toMatchObject({code:'fact_hash_mismatch'});
    expect(invalid.approvals.verify).not.toHaveBeenCalled();
  });
});
