import {describe,it,expect,vi} from 'vitest';
import {ClimbLedger} from '../src/climb-ledger.js';
import {canonicalHash} from '../src/canonical-hash.js';
import {partialPublicationEnabled} from '../src/partial-publication.js';
import {preparedDelivery} from '../../../test/fixtures/climb-delivery.js';
import {randomUUID} from 'node:crypto';

describe('owner gates for source-bound partial and public marked writes',()=>{
  it('requires authored toggle values and existing unverified authority for marked capabilities',()=>{
    for(const flag of ['CLIMBING_PENDING_SOURCE_LINES','CLIMBING_PENDING_SOURCE_ASSESSMENTS','CLIMBING_MARKED_CLIFF_PLACEMENT','CLIMBING_MARKED_PUBLIC_REVIEW','CLIMBING_PROGRESSIVE_SEARCH_AREAS'] as const){
      expect(partialPublicationEnabled({},flag)).toBe(false);
      expect(partialPublicationEnabled({[flag]:'on:readers-checked:owner-fixture'},flag)).toBe(true);
      expect(()=>partialPublicationEnabled({[flag]:'on'},flag)).toThrow('readers-checked');
    }
    const proof={verify:vi.fn()};
    const setup=(options:ConstructorParameters<typeof ClimbLedger>[4])=>new ClimbLedger({} as never,{} as never,proof,{} as never,options);
    expect(setup({pendingSourceLines:true,markedPublicReview:true,markedCliffPlacement:true}).capabilities()).toEqual({
      contract:'rocksuite.climb-delivery-capabilities.v1',rulesVersion:8,pendingSourceLines:true,
      markedPublicReview:false,markedCliffPlacement:false});
    expect(setup({pendingSourceAssessments:true}).capabilities()).toMatchObject({rulesVersion:9,pendingSourceAssessments:true});
    expect(setup({unverifiedReadings:true,markedPublicReview:true,markedCliffPlacement:true}).capabilities()).toMatchObject({
      pendingSourceLines:false,markedPublicReview:true,markedCliffPlacement:true});
  });
  it('refuses disabled writes before external proof and replays the exact old acceptance after rollback',async()=>{
    const proof={verify:vi.fn(async()=>{throw Error('Reached ordinary proof');})};
    const store={acceptClimb:vi.fn()},pool={query:vi.fn(async()=>({rows:[] as unknown[]})),connect:vi.fn()};
    const off=new ClimbLedger(pool as never,store,proof,{} as never);
    const payload=preparedDelivery(),main=payload.records.at(-1)!;
    payload.assembly.rulesVersion=8;
    main.fields.climb!.drawings=[];
    main.fields.climb!.processing=[{key:'pending-line',element:'line',status:'PENDING',reason:'Printed fork remains unresolved',
      source:{sourceDocumentId:payload.sourceDocumentId,sourceSha256:payload.sourceSha256,evidenceIds:main.evidenceIds}}];
    await expect(off.receive(payload)).rejects.toMatchObject({reason:'pending_source_lines_disabled'});
    const marked=preparedDelivery();
    marked.assembly={...marked.assembly,rulesVersion:8,humanReview:'REQUIRED',publication:'MARKED_PENDING'};
    marked.records.at(-1)!.unverified=[{field:'description',reason:'DOUBTFUL'}];
    marked.records.at(-1)!.fields.description='Provisional reading';
    await expect(off.receive(marked)).rejects.toMatchObject({reason:'marked_public_review_disabled'});
    const cliff=structuredClone(marked);
    cliff.records.at(-1)!.unverified=[{field:'climb',key:'rockId',reason:'DOUBTFUL',evidenceIds:main.evidenceIds}];
    await expect(off.receive(cliff)).rejects.toMatchObject({reason:'marked_cliff_placement_disabled'});
    expect(proof.verify).not.toHaveBeenCalled();expect(pool.connect).not.toHaveBeenCalled();
    const on=new ClimbLedger(pool as never,store,proof,{} as never,{pendingSourceLines:true});
    await expect(on.receive(payload)).rejects.toThrow('Reached ordinary proof');
    expect(proof.verify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({idempotencyKey:payload.idempotencyKey}));
    const receipt={schemaVersion:1,contract:'rocksuite.climb-receipt.v1',id:randomUUID(),
      idempotencyKey:payload.idempotencyKey,payloadSha256:canonicalHash(payload),climbId:payload.climbId,
      revisionId:payload.revisionId,revision:1,operation:'UPSERT',complete:false,
      receivedAt:new Date().toISOString(),through:'1'};
    pool.query.mockResolvedValueOnce({rows:[{receipt,payload_sha256:receipt.payloadSha256}]});
    expect(await off.receive(payload)).toEqual(receipt);
    expect(proof.verify).toHaveBeenCalledTimes(1);expect(store.acceptClimb).not.toHaveBeenCalled();
  });
  it('blocks new pending source assessments before proof, but returns the exact previously accepted receipt when disabled',async()=>{
    const proof={verify:vi.fn(async()=>{throw Error('Reached ordinary proof');})};
    const store={acceptClimb:vi.fn()},pool={query:vi.fn(async()=>({rows:[] as unknown[]})),connect:vi.fn()};
    const off=new ClimbLedger(pool as never,store,proof,{} as never);
    const p=preparedDelivery(),root=p.records.at(-1)!,sector=p.records.find(r=>r.id==='sector')!;
    p.assembly.rulesVersion=9;const sha='d'.repeat(64),source={sourceDocumentId:p.sourceDocumentId,sourceSha256:p.sourceSha256,
      scopeSha256:sha,questionKey:sha,originalsSha256:sha,evidenceIds:sector.evidenceIds,sectorId:sector.id};
    root.evidenceIds.push(...source.evidenceIds);
    root.fields.climb!.processing=[{key:'map',element:'container_maps',status:'PENDING',reason:'Inspection unfinished',sourceAssessment:source}];
    sector.fields.container!.guideMaps={status:'PENDING',reason:'Inspection unfinished',source};
    await expect(off.receive(p)).rejects.toMatchObject({reason:'pending_source_assessments_disabled'});
    expect(proof.verify).not.toHaveBeenCalled();
    const on=new ClimbLedger(pool as never,store,proof,{} as never,{pendingSourceAssessments:true});
    await expect(on.receive(p)).rejects.toThrow('Reached ordinary proof');
    const receipt={schemaVersion:1,contract:'rocksuite.climb-receipt.v1',id:randomUUID(),idempotencyKey:p.idempotencyKey,
      payloadSha256:canonicalHash(p),climbId:p.climbId,revisionId:p.revisionId,revision:1,operation:'UPSERT',complete:false,
      receivedAt:new Date().toISOString(),through:'1'};
    pool.query.mockResolvedValueOnce({rows:[{receipt,payload_sha256:receipt.payloadSha256}]});
    expect(await off.receive(p)).toEqual(receipt);
    expect(proof.verify).toHaveBeenCalledTimes(1);
  });

});
